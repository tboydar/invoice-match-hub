import type { FieldSet } from './fields';
import { halfWidth } from './reading';
import type { AppState, DecisionKind, Invoice, InvoiceStatus, Issue, IssueCode, MatchLine, MatchResult, PoLine, PurchaseOrder, Rules, Supplier } from './types';

// 三方比對：採購單（訂）、驗收單（收）、發票（開）。
// 這裡全部是一般的程式與公開的規則，不呼叫模型；同樣的資料與規則，每次算出來都一樣。

export const DEFAULT_RULES: Rules = { version: 1, pricePct: 1, priceAmt: 300, qtyOver: 0, taxAmt: 1, limit: 5000 };

export const ISSUE_NAME: Record<IssueCode, string> = {
  BUYER: '買方不是我們',
  SUPPLIER: '付款對象不同',
  DUP: '重複請款',
  NO_PO: '沒有採購單號',
  NO_GR: '還沒驗收',
  UNMAPPED: '採購單沒有這一項',
  PRICE: '單價不符',
  QTY: '數量不符',
  TAX: '稅額不符',
};
/** 這些問題不能用「同意付款」蓋過去，只能退回，或先把缺的資料補齊。 */
const BLOCKING: IssueCode[] = ['BUYER', 'SUPPLIER', 'DUP', 'NO_PO', 'NO_GR'];
export const isBlocking = (code: IssueCode): boolean => BLOCKING.includes(code);

const ntd = (n: number) => `NT$${n.toLocaleString('en-US')}`;
/** 以分為單位取整數，避免 0.1 + 0.2 這種誤差。 */
const round2 = (n: number) => Math.round(n * 100) / 100;

type Data = Pick<AppState, 'orders' | 'receipts' | 'invoices' | 'suppliers' | 'rules' | 'clock'>;

export const orderOf = (state: Pick<AppState, 'orders'>, id: string | null | undefined): PurchaseOrder | undefined => state.orders.find((o) => o.id === id);
export const supplierById = (state: Pick<AppState, 'suppliers'>, id: string | undefined): Supplier | undefined => state.suppliers.find((s) => s.id === id);
export const supplierByTax = (state: Pick<AppState, 'suppliers'>, taxId: string | null | undefined): Supplier | undefined =>
  state.suppliers.find((s) => s.taxId === taxId);

export function acceptedQty(state: Pick<AppState, 'receipts'>, poId: string, lineNo: number): number {
  return state.receipts.filter((r) => r.poId === poId).reduce((n, r) => n + (r.lines.find((l) => l.no === lineNo)?.accepted ?? 0), 0);
}

/** 已經同意付款的發票，在這一列用掉的數量。退回的、還沒決定的都不算。 */
export function settledQty(state: Pick<AppState, 'invoices'>, poId: string, lineNo: number, except?: string): number {
  return state.invoices
    .filter((inv) => inv.id !== except && inv.match?.poId === poId && ['cleared', 'approved', 'partial'].includes(statusOf(inv)))
    .flatMap((inv) => (inv.match?.lines ?? []).filter((l) => l.poLine === lineNo).map((l) => (statusOf(inv) === 'partial' ? l.payQty : l.qty)))
    .reduce((n, q) => n + q, 0);
}

/** 發票的一列對到採購單的哪一列：先看料號，再看品名完全相同。對不到就不猜。 */
export function mapLine(po: PurchaseOrder | undefined, name: string): PoLine | null {
  if (!po) return null;
  const text = halfWidth(name).toUpperCase();
  const tight = (s: string) => halfWidth(s).replace(/\s/g, '').toUpperCase();
  return po.lines.find((l) => text.split(/\s+/).includes(l.sku.toUpperCase())) ?? po.lines.find((l) => tight(l.name) === tight(name)) ?? null;
}

export function matchInvoice(state: Data, id: string, fields: FieldSet, ownTaxId: string, rules: Rules = state.rules): MatchResult {
  const issues: Issue[] = [];
  const add = (code: IssueCode, text: string, line: number | null = null) => issues.push({ code, line, text });
  const po = orderOf(state, fields.poNo);
  const receipts = po ? state.receipts.filter((r) => r.poId === po.id) : [];

  if (fields.buyerTaxId !== ownTaxId) add('BUYER', `買方統編 ${fields.buyerTaxId ?? '沒有寫'}，我們是 ${ownTaxId}`);
  const seller = supplierByTax(state, fields.sellerTaxId);
  if (po && po.supplierId !== seller?.id) {
    const expected = supplierById(state, po.supplierId);
    add(
      'SUPPLIER',
      `發票賣方統編 ${fields.sellerTaxId}${seller ? `（${seller.short}）` : '，不在供應商主檔'}；採購單 ${po.id} 的供應商是${expected?.short}（${expected?.taxId}）`,
    );
  } else if (!po && !seller) add('SUPPLIER', `賣方統編 ${fields.sellerTaxId ?? '沒有寫'} 不在供應商主檔`);
  // 先收到的那一張才算數，後到的才是重複
  const receivedAt = state.invoices.find((inv) => inv.id === id)?.receivedAt ?? state.clock;
  const twin = state.invoices.find(
    (inv) =>
      inv.id !== id &&
      inv.receivedAt < receivedAt &&
      inv.match &&
      statusOf(inv) !== 'returned' &&
      inv.fields?.invoiceNo === fields.invoiceNo &&
      inv.fields?.sellerTaxId === fields.sellerTaxId,
  );
  if (twin) add('DUP', `發票號碼 ${fields.invoiceNo} 已經在 ${twin.id} 處理過`);
  if (!po) add('NO_PO', fields.poNo ? `找不到採購單 ${fields.poNo}` : '發票上沒有採購單號，要先指定是哪一張');
  else if (!receipts.length) add('NO_GR', `採購單 ${po.id} 還沒有任何驗收紀錄`);

  const lines = fields.lines.map((l, i): MatchLine => {
    const target = mapLine(po, l.name);
    const base = { name: l.name, unit: l.unit, qty: l.qty, price: l.price, amount: l.amount };
    if (!po || !target) {
      if (po) add('UNMAPPED', `「${l.name}」不在採購單 ${po.id} 上，金額 ${ntd(l.amount)}`, i);
      return { ...base, sku: null, poLine: null, poQty: 0, poPrice: 0, accepted: 0, settled: 0, payQty: 0, payPrice: 0, payAmount: 0, tolerated: false };
    }
    const accepted = acceptedQty(state, po.id, target.no);
    const settled = settledQty(state, po.id, target.no, id);
    const available = Math.max(0, accepted - settled);
    const over = round2(l.price - target.price);
    const pct = target.price ? (over / target.price) * 100 : 100;
    const priceDiff = round2(over * l.qty);
    const priceBad = over > 0 && (pct > rules.pricePct || priceDiff > rules.priceAmt);
    if (priceBad) add('PRICE', `單價 ${l.price}，採購單是 ${target.price}，高 ${pct.toFixed(1)}%，差 ${ntd(Math.round(priceDiff))}`, i);
    // 重複請款時數量一定對不上，那是同一個原因，不重複列
    const qtyBad = receipts.length > 0 && !twin && l.qty - available > rules.qtyOver;
    if (qtyBad)
      add(
        'QTY',
        `發票開 ${l.qty} ${target.unit}，可以付的驗收數量是 ${available} ${target.unit}${settled ? `（驗收 ${accepted}，之前的發票已請 ${settled}）` : ''}`,
        i,
      );
    const payQty = qtyBad || !receipts.length ? Math.min(l.qty, available) : l.qty;
    const payPrice = priceBad ? target.price : l.price;
    return {
      ...base,
      sku: target.sku,
      poLine: target.no,
      poQty: target.qty,
      poPrice: target.price,
      accepted,
      settled,
      payQty,
      payPrice,
      payAmount: payQty === l.qty && payPrice === l.price ? l.amount : Math.round(payQty * payPrice),
      tolerated: over > 0 && !priceBad,
    };
  });

  const subtotal = fields.subtotal ?? 0;
  const tax = fields.tax ?? 0;
  const expectedTax = Math.round(subtotal * 0.05);
  const taxBad = Math.abs(tax - expectedTax) > rules.taxAmt;
  if (taxBad) add('TAX', `營業稅 ${ntd(tax)}，銷售額的 5% 是 ${ntd(expectedTax)}`);

  const invoiced = fields.total ?? 0;
  const paySubtotal = lines.reduce((n, l) => n + l.payAmount, 0);
  // 每一列都照發票付，就沿用發票上的稅；有任何一列要少付，稅按 5% 重算
  const payable = issues.some((i) => isBlocking(i.code)) ? 0 : paySubtotal === subtotal && !taxBad ? invoiced : paySubtotal + Math.round(paySubtotal * 0.05);
  return {
    at: state.clock,
    rulesVersion: rules.version,
    poId: po?.id ?? null,
    receiptIds: receipts.map((r) => r.id),
    lines,
    issues,
    invoiced,
    payable,
    diff: invoiced - payable,
  };
}

/** 發票沒寫採購單號時，列出這家供應商可能的採購單：料號對得上、而且驗收數量還有餘額的排前面。 */
export function suggestOrders(state: Data, id: string, fields: FieldSet): { po: PurchaseOrder; hits: number; exact: boolean }[] {
  const seller = supplierByTax(state, fields.sellerTaxId);
  if (!seller) return [];
  return state.orders
    .filter((o) => o.supplierId === seller.id)
    .map((po) => {
      const open = fields.lines.map((l) => {
        const target = mapLine(po, l.name);
        return target ? acceptedQty(state, po.id, target.no) - settledQty(state, po.id, target.no, id) - l.qty : null;
      });
      return { po, hits: open.filter((n) => n !== null).length, exact: open.every((n) => n === 0) };
    })
    .filter((c) => c.hits > 0)
    .sort((a, b) => Number(b.exact) - Number(a.exact) || b.hits - a.hits || b.po.date.localeCompare(a.po.date));
}

// ── 狀態

/** 還沒過關、也還沒有人確認過的欄位由 flow.ts 傳進來判斷；這裡只看流程走到哪裡。 */
export function statusOf(inv: Invoice): InvoiceStatus {
  if (inv.decision)
    return ({ pay: 'approved', partial: 'partial', return: 'returned' } as const satisfies Record<DecisionKind, InvoiceStatus>)[inv.decision.kind];
  if (!inv.reading || !inv.fields) return 'new';
  if (!inv.posting) return inv.openFlags > 0 ? 'fix' : 'ready';
  if (inv.proposal) return 'escalated';
  if (inv.ask && !inv.ask.reply) return 'waiting';
  return inv.match && inv.match.issues.length === 0 ? 'cleared' : 'review';
}

export const STATUS_NAME: Record<InvoiceStatus, string> = {
  new: '待讀取',
  fix: '欄位待確認',
  ready: '待登打',
  review: '待判斷',
  waiting: '等回覆',
  escalated: '待主管核准',
  cleared: '相符，可付款',
  approved: '差異已同意',
  partial: '付相符部分',
  returned: '已退回',
};
export const DONE: InvoiceStatus[] = ['cleared', 'approved', 'partial', 'returned'];
export const isDone = (inv: Invoice): boolean => DONE.includes(statusOf(inv));

/** 最後要付多少。還沒走完的是 0。 */
export function paidAmount(inv: Invoice): number {
  if (inv.decision) return inv.decision.amount;
  return statusOf(inv) === 'cleared' ? (inv.match?.payable ?? 0) : 0;
}
