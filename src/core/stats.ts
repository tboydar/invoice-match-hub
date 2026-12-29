import { ORG } from '../mock/org';
import { addDays, TODAY, weekday } from './date';
import { ownerOf } from './flow';
import { ISSUE_NAME, isDone, matchInvoice, paidAmount, statusOf, supplierByTax } from './match';
import type { AppState, Invoice, IssueCode, RoleId, Rules } from './types';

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

// ── 圖表用的數字。和表格、流程的張數來自同一份資料，所以加起來一定對得上。

/**
 * 圖上的顏色只分這四種，每一張圖都一樣。
 * auto 沒有人動手就結案｜human 有人處理後結案｜wait 在等人｜idle 還沒處理
 */
export type Tone = 'auto' | 'human' | 'wait' | 'idle';
export const TONES: { id: Tone; name: string }[] = [
  { id: 'auto', name: '沒有人動手就結案' },
  { id: 'human', name: '有人處理後結案' },
  { id: 'wait', name: '在等人' },
  { id: 'idle', name: '還沒處理' },
];

export function toneOf(inv: Invoice): Tone {
  const at = stationOf(inv);
  if (at === 'done') return handsFree(inv) ? 'auto' : 'human';
  return at === 'fix' || at === 'judge' ? 'wait' : 'idle';
}

/** 流動圖上停發票的位置。「等人判斷」依等誰再分成四格，看得出卡在哪一個人手上。 */
export type Stop = 'new' | 'fix' | 'ready' | 'ap' | 'buyer' | 'wh' | 'lead' | 'done';
export const STOPS: { id: Stop; station: Station; name: string }[] = [
  { id: 'new', station: 'new', name: '還沒讀取' },
  { id: 'fix', station: 'fix', name: '欄位要確認' },
  { id: 'ready', station: 'ready', name: '等登打' },
  { id: 'ap', station: 'judge', name: '等應付會計' },
  { id: 'buyer', station: 'judge', name: '等採購' },
  { id: 'wh', station: 'judge', name: '等倉管' },
  { id: 'lead', station: 'judge', name: '等會計主管' },
  { id: 'done', station: 'done', name: '結案' },
];

export function stopOf(inv: Invoice): Stop {
  const at = stationOf(inv);
  if (at !== 'judge') return at;
  const owner = ownerOf(inv);
  return owner === 'buyer' || owner === 'wh' || owner === 'lead' ? owner : 'ap';
}

export interface FlowItem {
  id: string;
  stop: Stop;
  tone: Tone;
}

/** 今天的每一張發票停在哪裡，依編號排。 */
export const flowItems = (state: AppState): FlowItem[] =>
  state.invoices
    .filter(isToday)
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((inv) => ({ id: inv.id, stop: stopOf(inv), tone: toneOf(inv) }));

export interface DayRow {
  day: string;
  total: number;
  by: Record<Tone, number>;
}

/** 本月每個上班日收到幾張、後來怎麼了。沒有收到發票的週末不列。 */
export function byDay(state: AppState): DayRow[] {
  const rows: DayRow[] = [];
  for (let day = `${TODAY.slice(0, 8)}01`; day <= TODAY; day = addDays(day, 1)) {
    const list = state.invoices.filter((inv) => inv.receivedAt.slice(0, 10) === day);
    if (!list.length && [0, 6].includes(weekday(day))) continue;
    const by: Record<Tone, number> = { auto: 0, human: 0, wait: 0, idle: 0 };
    for (const inv of list) by[toneOf(inv)] += 1;
    rows.push({ day, total: list.length, by });
  }
  return rows;
}

export interface ReasonRow {
  code: IssueCode | 'READ';
  name: string;
  /** 有這個原因的發票。同一張可能有兩個原因，所以各列加起來會比張數多。 */
  total: number;
  open: number;
}

/** 本月有哪些原因讓發票停下來等人，多的在前面。 */
export function byReason(state: AppState): ReasonRow[] {
  const rows = new Map<ReasonRow['code'], ReasonRow>();
  for (const inv of state.invoices) {
    const codes = new Set<ReasonRow['code']>(inv.match?.issues.map((i) => i.code));
    if (statusOf(inv) === 'fix' || inv.reading?.fixes.length || inv.reading?.confirmedBy) codes.add('READ');
    for (const code of codes) {
      const row = rows.get(code) ?? { code, name: code === 'READ' ? '讀到的欄位要確認' : ISSUE_NAME[code], total: 0, open: 0 };
      row.total += 1;
      row.open += isDone(inv) ? 0 : 1;
      rows.set(code, row);
    }
  }
  return [...rows.values()].sort((a, b) => b.total - a.total || a.name.localeCompare(b.name));
}

/** 本月結案的合計，就是 bySupplier 每一列加起來。 */
export function monthSum(state: AppState): Omit<SupplierRow, 'name'> {
  const sum = { count: 0, free: 0, invoiced: 0, paid: 0 };
  for (const r of bySupplier(state)) {
    sum.count += r.count;
    sum.free += r.free;
    sum.invoiced += r.invoiced;
    sum.paid += r.paid;
  }
  return sum;
}

/** 單價比採購單高的一列：高幾 %、差多少錢，以及用某一組規則會怎麼樣。 */
export interface PriceGap {
  id: string;
  name: string;
  pct: number;
  amount: number;
  /** 在範圍內、停下來等人，或已經有人決定過（改規則不會影響）。 */
  result: 'in' | 'out' | 'decided';
}

export function priceGaps(state: AppState, rules: Pick<Rules, 'pricePct' | 'priceAmt'>): PriceGap[] {
  return state.invoices.flatMap((inv) => {
    if (!inv.match || !inv.fields) return [];
    // 結果由比對程式算，這裡不另外寫一份判斷
    const { lines } = inv.decision ? inv.match : matchInvoice(state, inv.id, inv.fields, ORG.taxId, { ...state.rules, ...rules });
    return lines
      .filter((l) => l.poLine !== null && l.price > l.poPrice)
      .map(
        (l): PriceGap => ({
          id: inv.id,
          name: l.name,
          pct: ((l.price - l.poPrice) / l.poPrice) * 100,
          amount: Math.round((l.price - l.poPrice) * l.qty),
          result: inv.decision ? 'decided' : l.tolerated ? 'in' : 'out',
        }),
      );
  });
}
