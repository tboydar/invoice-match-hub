import { addMinutes, DEMO_NOW } from '../core/date';
import type { FieldSet } from '../core/fields';
import { applyReading, askFor, decide, fixField, postInvoice, type Result, replyAsk } from '../core/flow';
import { DEFAULT_RULES } from '../core/match';
import { DEFAULT_MATRIX } from '../core/rbac';
import type { AppState, Invoice, RoleId } from '../core/types';
import { buildPast, PAST_NOTE, type PastCase } from './history';
import { INBOX, type InvoiceSeed, ORDERS, type OrderSeed, PAID_BEFORE } from './inbox';
import { PEOPLE, SUPPLIERS } from './org';

/** 資料結構或內容改了就加 1，瀏覽器裡的舊資料會自動重建。 */
export const STATE_VERSION = 1;

const SEEDS: InvoiceSeed[] = [...buildPast().map((c) => c.invoice), ...PAID_BEFORE, ...INBOX];

/** 模擬讀取：照印在發票上的內容，再加上事先安排的讀錯。 */
export function simulatedFields(id: string): FieldSet {
  const seed = SEEDS.find((s) => s.id === id);
  if (!seed) throw new Error(`沒有這張發票的模擬結果：${id}`);
  const fields = structuredClone(seed.printed) as FieldSet;
  return seed.misread ? seed.misread(fields) : fields;
}
export const simulated = (id: string, reason: string) => ({ source: 'simulated' as const, model: null, reason, ms: null, fields: simulatedFields(id) });

const blank = (seed: InvoiceSeed): Invoice => ({
  id: seed.id,
  receivedAt: seed.receivedAt,
  text: seed.text,
  reading: null,
  fields: null,
  openFlags: 0,
  posting: null,
  match: null,
  ask: null,
  proposal: null,
  decision: null,
});

const PAST_REASON = '過去的發票一律用模擬讀取';

/** 初始資料裡的每一步都應該成功；失敗代表資料寫錯了，直接丟錯。 */
function must(result: Result): void {
  if (!result.ok) throw new Error(result.why);
}

function replay(state: AppState, seed: InvoiceSeed, story: PastCase['story']): void {
  const [ap, buyer]: RoleId[] = ['ap', 'buyer'];
  const { id } = seed;
  state.clock = addMinutes(seed.receivedAt, 20);
  state.invoices.push(blank(seed));
  must(applyReading(state, ap, id, simulated(id, PAST_REASON)));
  if (story === 'misread') must(fixField(state, ap, id, 'total', seed.printed.total));
  must(postInvoice(state, ap, id));
  if (story === 'price-pay') {
    must(askFor(state, ap, id, 'buyer'));
    state.clock = addMinutes(state.clock, 95);
    must(replyAsk(state, buyer, id, true, '供應商上個月有發調價通知，是我沒有更新採購單'));
    must(decide(state, ap, id, 'pay', PAST_NOTE['price-pay']));
  }
  if (story === 'price-partial' || story === 'qty-partial') must(decide(state, ap, id, 'partial', PAST_NOTE[story]));
  if (story === 'return') must(decide(state, ap, id, 'return', PAST_NOTE.return));
}

export function buildInitialState(): AppState {
  const past = buildPast();
  const orders: OrderSeed[] = [...past.map((c) => c.order), ...ORDERS];
  const buyerId = PEOPLE.find((p) => p.role === 'buyer')?.id ?? '';
  const keeperId = PEOPLE.find((p) => p.role === 'wh')?.id ?? '';
  const receipts = orders.flatMap((o) => o.receipts.map((r) => ({ id: r.id, poId: o.id, date: r.date, byId: keeperId, lines: r.lines })));
  const state: AppState = {
    version: STATE_VERSION,
    clock: DEMO_NOW,
    suppliers: structuredClone(SUPPLIERS),
    people: structuredClone(PEOPLE),
    orders: orders
      .map((o) => ({ id: o.id, supplierId: o.supplierId, date: o.date, buyerId, lines: structuredClone(o.lines) }))
      .sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    receipts: receipts.sort((a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id)),
    invoices: [],
    rules: { ...DEFAULT_RULES },
    rbac: structuredClone(DEFAULT_MATRIX),
    log: [],
    seq: { log: 0, voucher: 0, receipt: 46 },
    scenario: null,
  };
  const finished = [...past.map((c) => ({ seed: c.invoice, story: c.story })), ...PAID_BEFORE.map((seed) => ({ seed, story: 'clean' as const }))];
  for (const { seed, story } of finished.sort((a, b) => a.seed.receivedAt.localeCompare(b.seed.receivedAt))) replay(state, seed, story);
  state.invoices.push(...INBOX.map(blank));
  state.clock = DEMO_NOW;
  return state;
}
