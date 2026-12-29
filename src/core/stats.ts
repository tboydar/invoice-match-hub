import { TODAY } from './date';
import { ownerOf } from './flow';
import { ISSUE_NAME, isDone, paidAmount, statusOf, supplierByTax } from './match';
import type { AppState, Invoice, RoleId } from './types';

// 各頁要顯示的統計都在這裡算。同一個數字在兩頁出現時，呼叫的是同一個函式。

/** 發票在流程的哪一站。 */
export type Station = 'new' | 'fix' | 'ready' | 'judge' | 'done';
export const STATIONS: { id: Station; name: string; by: string }[] = [
  { id: 'new', name: '還沒讀取', by: '模型或模擬讀取' },
  { id: 'fix', name: '欄位要確認', by: '人對照原文' },
  { id: 'ready', name: '等登打', by: '模擬登打 ERP，再由程式比對' },
  { id: 'judge', name: '等人判斷', by: '人決定怎麼處理' },
  { id: 'done', name: '結案', by: '相符的由程式放行' },
];

export function stationOf(inv: Invoice): Station {
  const status = statusOf(inv);
  if (status === 'new' || status === 'fix' || status === 'ready') return status;
  return isDone(inv) ? 'done' : 'judge';
}

export const isToday = (inv: Invoice): boolean => inv.receivedAt.slice(0, 10) === TODAY;

export function countStations(list: Invoice[]): Record<Station, number> {
  const count: Record<Station, number> = { new: 0, fix: 0, ready: 0, judge: 0, done: 0 };
  for (const inv of list) count[stationOf(inv)] += 1;
  return count;
}

/** 輪到這個角色處理的發票，先收到的排前面。 */
export const queueFor = (state: AppState, role: RoleId): Invoice[] =>
  state.invoices.filter((inv) => ownerOf(inv) === role).sort((a, b) => a.receivedAt.localeCompare(b.receivedAt));

/** 賣方是誰，以讀到的統編查供應商主檔。 */
export function sellerName(state: AppState, inv: Invoice): string {
  if (!inv.fields) return '讀取後才知道';
  const { sellerTaxId } = inv.fields;
  return supplierByTax(state, sellerTaxId)?.short ?? (sellerTaxId ? `統編 ${sellerTaxId}，不在主檔` : '沒有讀到統編');
}

/** 從讀取到放行都沒有人動手。 */
export const handsFree = (inv: Invoice): boolean => statusOf(inv) === 'cleared' && !inv.reading?.fixes.length && !inv.reading?.confirmedBy && !inv.ask;

export interface SupplierRow {
  name: string;
  count: number;
  free: number;
  invoiced: number;
  paid: number;
}

/** 本月已經結案的發票，依供應商加總。 */
export function bySupplier(state: AppState): SupplierRow[] {
  const rows = new Map<string, SupplierRow>();
  for (const inv of state.invoices.filter(isDone)) {
    const name = sellerName(state, inv);
    const row = rows.get(name) ?? { name, count: 0, free: 0, invoiced: 0, paid: 0 };
    row.count += 1;
    row.free += handsFree(inv) ? 1 : 0;
    row.invoiced += inv.match?.invoiced ?? 0;
    row.paid += paidAmount(inv);
    rows.set(name, row);
  }
  return [...rows.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name));
}

/** 這張現在要做什麼，一句話。 */
export function todoText(inv: Invoice): string {
  const issues = inv.match?.issues.map((i) => ISSUE_NAME[i.code]).join('、') ?? '';
  switch (statusOf(inv)) {
    case 'new':
      return '讀取';
    case 'fix':
      return `對照原文，確認 ${inv.openFlags} 項`;
    case 'ready':
      return '填入 ERP 並比對';
    case 'review':
      return `判斷：${issues}${inv.ask?.reply ? '（已回覆）' : ''}`;
    case 'waiting':
      return inv.ask?.to === 'wh' ? `登錄 ${inv.match?.poId} 的驗收` : `回覆：${issues}`;
    case 'escalated':
      return `核准：${issues}`;
    default:
      return '';
  }
}
