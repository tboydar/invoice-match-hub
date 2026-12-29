import { simulated } from '../mock';
import { parseFieldSet } from './fields';
import type { ReadOutcome } from './flow';

// 讀取一張發票。有接上 Cloudflare Worker 就請模型讀；沒接、額度用完、逾時或回來的內容不完整，
// 都改用模擬讀取，並且把原因帶回去顯示在畫面上。使用者一定看得到這次用的是哪一種。
//
// 送出去的只有發票編號。原文由 Worker 自己從同一份假資料裡查，所以沒有辦法拿它來問別的問題。

/** 建置時從環境變數帶進來，是公開的網址，不是金鑰。沒設定就是空字串。 */
export const READER_URL: string = (import.meta.env?.VITE_READER_URL ?? '').replace(/\/+$/, '');

export const NOT_CONNECTED = '這個版本沒有接上模型';
const TIMEOUT_MS = 45_000;

/** Worker 回的錯誤代碼 → 給人看的說明。 */
const REASON: Record<string, string> = {
  quota: '模型今天可以讀的次數用完了，台灣時間早上 8 點重新計算',
  busy: '模型現在太忙',
  rate: '一分鐘內讀太多次，請稍等再試',
  'bad-output': '模型回傳的內容不完整，沒有採用',
  timeout: '模型太久沒有回應',
  origin: '這個網址不在讀取服務允許的名單裡',
  'unknown-invoice': '讀取服務沒有這張發票',
};

interface Reply {
  model?: unknown;
  ms?: unknown;
  fields?: unknown;
  error?: unknown;
}

export async function readInvoice(id: string, url: string = READER_URL, fetcher: typeof fetch = fetch): Promise<ReadOutcome> {
  if (!url) return simulated(id, NOT_CONNECTED);
  try {
    const res = await fetcher(`${url}/read`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ invoice: id }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    const body = (await res.json().catch(() => ({}))) as Reply;
    if (!res.ok) return simulated(id, REASON[String(body.error)] ?? `讀取服務回了錯誤（${res.status}）`);
    const fields = parseFieldSet(body.fields);
    if (!fields || typeof body.model !== 'string' || typeof body.ms !== 'number') return simulated(id, REASON['bad-output']);
    return { source: 'workers-ai', model: body.model, reason: null, ms: Math.round(body.ms), fields };
  } catch (error) {
    return simulated(id, error instanceof DOMException && error.name === 'TimeoutError' ? REASON.timeout : '連不到讀取服務');
  }
}
