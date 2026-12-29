import { simulated } from '../mock';
import { applyReading, postInvoice, type Result } from './flow';
import { statusOf } from './match';
import type { AppState, RoleId } from './types';

// 一次處理今天收到的發票：讀取 → 檢查 → 登打 → 比對。遇到要人處理的就停在那一步，繼續做下一張。
// 批次一律用模擬讀取：十幾張同時送給模型會碰到每分鐘上限，也會把當天的免費額度用掉。

export const BATCH_REASON = '批次處理一律用模擬讀取';

export const batchable = (state: AppState): string[] => state.invoices.filter((inv) => ['new', 'ready'].includes(statusOf(inv))).map((inv) => inv.id);

export function runBatch(draft: AppState, role: RoleId): Result {
  const ids = batchable(draft);
  if (!ids.length) return { ok: false, why: '沒有等著讀取或登打的發票' };
  for (const id of ids) {
    const inv = draft.invoices.find((i) => i.id === id);
    if (!inv) continue;
    if (statusOf(inv) === 'new') {
      const read = applyReading(draft, role, id, simulated(id, BATCH_REASON));
      if (!read.ok) return read;
    }
    if (statusOf(inv) === 'ready') {
      const posted = postInvoice(draft, role, id);
      if (!posted.ok) return posted;
    }
  }
  return { ok: true };
}
