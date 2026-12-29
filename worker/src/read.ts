import { type FieldSet, parseFieldSet } from '../../src/core/fields';
import { INBOX_TEXT } from '../../src/mock/inbox';

// 讀取服務的全部規則。和 Cloudflare 有關的只有 Env 這幾個介面，所以單元測試可以直接呼叫 handle()。
//
// 這個服務只做一件事：把網站內建的一張虛構發票，讀成固定格式的欄位。
//   ・外面只能送發票編號。發票內容由這裡自己查，沒有地方可以放別的文字，也就不能拿它來問別的問題。
//   ・檢查的順序由便宜到貴，通過全部檢查才會呼叫模型。
//   ・錯誤只回代碼，給人看的說明寫在 src/core/reader.ts。

export interface Env {
  AI: { run(model: string, input: Record<string, unknown>): Promise<unknown> };
  /** 每個來源 IP 每分鐘的次數上限。 */
  PER_VISITOR: { limit(options: { key: string }): Promise<{ success: boolean }> };
  /** 全站每天的次數上限；拿到 true 才能讀。 */
  takeOne(limit: number): Promise<boolean>;
  ALLOWED_ORIGINS: string;
  DAILY_READS: string;
  MODEL: string;
}

/** {"invoice":"IV-2612-043"} 是 25 個字；留一點餘裕，其餘不收。 */
const MAX_BODY = 64;
const MAX_OUTPUT_TOKENS = 1200;
const MODEL_TIMEOUT_MS = 40_000;

const STATUS = {
  'not-found': 404,
  origin: 403,
  'bad-request': 400,
  'unknown-invoice': 404,
  rate: 429,
  quota: 429,
  busy: 503,
  timeout: 504,
  'bad-output': 502,
  model: 502,
} as const;
type ErrorCode = keyof typeof STATUS;

const PROMPT = `You read one invoice and copy its fields into JSON. Reply with the JSON object only, no explanation.

{"invoiceNo": string, "date": "YYYY-MM-DD", "sellerTaxId": string, "buyerTaxId": string, "poNo": string or null,
 "lines": [{"name": string, "qty": number, "unit": string, "price": number, "amount": number}],
 "subtotal": number, "tax": number, "total": number}

Rules:
- Copy what is printed. Never calculate, correct or guess a value, even if the sums look wrong.
- A field that is not printed is null.
- sellerTaxId belongs to the company that issued the invoice. buyerTaxId belongs to the company it is billed to (買受人, Bill to).
- lines: one item for each row of goods or services. "name" is the whole description, including the part number. Leave out the subtotal, tax and total rows.
- Numbers have no thousands separators. Years counted from 1911 (民國) become the Western year.`;

const allowedOrigins = (env: Env): string[] =>
  env.ALLOWED_ORIGINS.split(',')
    .map((s) => s.trim())
    .filter(Boolean);

function reply(status: number, body: unknown, origin: string | null): Response {
  const headers = new Headers({ 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', vary: 'Origin' });
  if (origin) headers.set('access-control-allow-origin', origin);
  return new Response(JSON.stringify(body), { status, headers });
}

/** 模型的回覆有兩種外形；文字前後可能夾著思考過程或 ```json。只取第一個 { 到最後一個 }。 */
export function parseAnswer(raw: unknown): FieldSet | null {
  const res = raw as { response?: unknown; choices?: { message?: { content?: unknown } }[] } | null;
  const answer = res?.choices?.[0]?.message?.content ?? res?.response;
  if (typeof answer === 'object') return parseFieldSet(answer);
  if (typeof answer !== 'string') return null;
  const text = answer.replace(/^[\s\S]*<\/think>/, '');
  try {
    return parseFieldSet(JSON.parse(text.slice(text.indexOf('{'), text.lastIndexOf('}') + 1)));
  } catch {
    return null;
  }
}

/** Workers AI 的錯誤只有文字訊息；代碼見 https://developers.cloudflare.com/workers-ai/platform/errors/ */
export function errorCode(error: unknown): ErrorCode {
  const message = error instanceof Error ? `${error.name} ${error.message}` : String(error);
  if (/\b3036\b|daily free allocation/i.test(message)) return 'quota';
  if (/\b3040\b|capacity/i.test(message)) return 'busy';
  if (/\b300[78]\b|time(d )?-?out/i.test(message)) return 'timeout';
  return 'model';
}

async function withTimeout<T>(work: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timeout')), ms);
  });
  return Promise.race([work, late]).finally(() => {
    if (timer !== undefined) clearTimeout(timer);
  });
}

/** 只收 {"invoice": "<編號>"}。太長的不讀完就放棄。 */
async function invoiceId(request: Request): Promise<string | null> {
  if (Number(request.headers.get('content-length') ?? 0) > MAX_BODY) return null;
  const text = await request.text();
  if (text.length > MAX_BODY) return null;
  try {
    const id = (JSON.parse(text) as { invoice?: unknown } | null)?.invoice;
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

export async function handle(request: Request, env: Env, timeoutMs = MODEL_TIMEOUT_MS): Promise<Response> {
  const { pathname } = new URL(request.url);
  const asked = request.headers.get('origin');
  const origin = asked && allowedOrigins(env).includes(asked) ? asked : null;
  const fail = (code: ErrorCode) => reply(STATUS[code], { error: code }, origin);

  if (request.method === 'GET' && pathname === '/health') return reply(200, { ok: true, model: env.MODEL }, origin);
  if (pathname !== '/read') return fail('not-found');
  // 這一關擋的是別的網站借用；瀏覽器以外的程式可以自己填 Origin，要靠下面的次數上限。
  if (!origin) return fail('origin');
  if (request.method === 'OPTIONS') {
    const headers = {
      'access-control-allow-origin': origin,
      'access-control-allow-methods': 'POST',
      'access-control-allow-headers': 'content-type',
      'access-control-max-age': '86400',
      vary: 'Origin',
    };
    return new Response(null, { status: 204, headers });
  }
  if (request.method !== 'POST') return fail('not-found');

  const id = await invoiceId(request);
  if (id === null) return fail('bad-request');
  const text = INBOX_TEXT.get(id);
  if (!text) return fail('unknown-invoice');

  const { success } = await env.PER_VISITOR.limit({ key: request.headers.get('cf-connecting-ip') ?? 'unknown' });
  if (!success) return fail('rate');
  if (!(await env.takeOne(Number(env.DAILY_READS)))) return fail('quota');

  const started = Date.now();
  try {
    const answer = await withTimeout(
      env.AI.run(env.MODEL, {
        messages: [
          { role: 'system', content: PROMPT },
          { role: 'user', content: text },
        ],
        temperature: 0,
        max_completion_tokens: MAX_OUTPUT_TOKENS,
        // 這個模型預設會先寫一段思考過程；抄欄位用不到，關掉可以省下大部分的輸出
        chat_template_kwargs: { enable_thinking: false },
      }),
      timeoutMs,
    );
    const fields = parseAnswer(answer);
    if (!fields) return fail('bad-output');
    return reply(200, { model: env.MODEL, ms: Date.now() - started, fields }, origin);
  } catch (error) {
    const code = errorCode(error);
    // 只記代碼和訊息，不記來源 IP
    console.error('read failed', code, error instanceof Error ? error.message : String(error));
    return fail(code);
  }
}
