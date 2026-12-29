import { beforeAll, expect, test } from 'bun:test';
import { store } from '../../src/core/store';
import { simulatedFields } from '../../src/mock';
import { mountShell } from '../../src/ui/shell';
import { type Env, handle } from '../../worker/src/read';

// 建置時有設定讀取服務的網址，畫面應該怎麼變。
// 網址在模組載入時就決定了，所以這個檔案要另外跑：VITE_READER_URL=https://reader.example bun test tests/connected

let daily = true;
const env: Env = {
  AI: { run: async () => ({ response: simulatedFields('IV-2612-041') }) },
  PER_VISITOR: { limit: async () => ({ success: true }) },
  takeOne: async () => daily,
  ALLOWED_ORIGINS: 'http://localhost',
  DAILY_READS: '120',
  MODEL: '@cf/zai-org/glm-4.7-flash',
};
const sent: string[] = [];
const text = (sel: string) => (document.querySelector(sel)?.textContent ?? '').replace(/\s+/g, ' ').trim();
async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await new Promise((r) => setTimeout(r, 5));
  }
  throw new Error(`等不到：${what}`);
}
async function read(id: string): Promise<string> {
  location.hash = `#/invoices?invoice=${id}`;
  await until(() => text('.record-id').includes(id) && document.querySelector('#do-read') !== null, id);
  document.querySelector('#do-read')?.dispatchEvent(new MouseEvent('click', { bubbles: true }));
  await until(() => document.querySelector('#read-source') !== null, '讀取結果');
  return text('#read-source');
}

beforeAll(() => {
  globalThis.fetch = ((url: string, init: RequestInit) => {
    sent.push(`${url} ${init.body}`);
    const headers = new Headers(init.headers);
    headers.set('origin', 'http://localhost');
    return handle(new Request(url, { method: 'POST', body: init.body, headers }), env);
  }) as unknown as typeof fetch;
  const app = document.createElement('div');
  document.body.appendChild(app);
  store.reset();
  mountShell(app);
});

test('讀取走模型，畫面寫出用了哪一個；送出去的只有發票編號', async () => {
  const shown = await read('IV-2612-041');
  expect(shown).toContain('glm-4.7-flash');
  expect(shown).not.toContain('沒有用到模型');
  expect(sent).toEqual(['https://reader.example/read {"invoice":"IV-2612-041"}']);
  expect(store.state.invoices.find((i) => i.id === 'IV-2612-041')?.reading?.source).toBe('workers-ai');
});

test('次數用完時改用模擬，並說明原因', async () => {
  daily = false;
  const shown = await read('IV-2612-042');
  expect(shown).toContain('次數用完');
  expect(shown).toContain('沒有用到模型');
});

test('關於頁說明讀取是真的、登打是模擬的', async () => {
  location.hash = '#/about';
  await until(() => text('#view h1') === '關於', '關於頁');
  expect(text('#view')).toContain('Workers AI');
  expect(text('#view')).toMatch(/登打[^。]*模擬/);
});
