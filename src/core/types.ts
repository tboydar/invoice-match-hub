import type { FieldPath, FieldSet } from './fields';
import type { Perm } from './rbac';

// 整個 Demo 的資料型別。畫面上的每個數字都從 AppState 算出來，不另外寫死。

export type RoleId = 'ap' | 'buyer' | 'wh' | 'lead' | 'admin' | 'audit';
export type LayoutId = 'table' | 'roc' | 'list' | 'english';

export interface Person {
  id: string;
  name: string;
  title: string;
  role: RoleId;
}

export interface Item {
  sku: string;
  name: string;
  nameEn?: string;
  unit: string;
  price: number;
  /** 產生過去的採購單時，一次大概買多少。 */
  lot: [number, number];
}

export interface Supplier {
  id: string;
  name: string;
  short: string;
  nameEn?: string;
  taxId: string;
  layout: LayoutId;
  items: Item[];
}

export interface PoLine {
  no: number;
  sku: string;
  name: string;
  unit: string;
  qty: number;
  price: number;
}

export interface PurchaseOrder {
  id: string;
  supplierId: string;
  date: string;
  buyerId: string;
  lines: PoLine[];
}

export interface ReceiptLine {
  /** 對應採購單的第幾列。 */
  no: number;
  accepted: number;
  rejected: number;
}

export interface Receipt {
  id: string;
  poId: string;
  date: string;
  byId: string;
  lines: ReceiptLine[];
}

// ── 讀取

export type ReadSource = 'workers-ai' | 'simulated';

export interface Reading {
  source: ReadSource;
  /** 真的呼叫模型時才有。 */
  model: string | null;
  /** 為什麼用模擬讀取；真的呼叫模型時是 null。 */
  reason: string | null;
  ms: number | null;
  at: string;
  /** 讀出來的原始結果，之後不會再改。 */
  raw: FieldSet;
  fixes: Fix[];
  /** 有人對照過原文，確認沒有過關的欄位其實沒讀錯。 */
  confirmedBy: string | null;
}

export interface Fix {
  path: FieldPath;
  from: string | number | null;
  to: string | number | null;
  by: string;
  at: string;
}

export type FlagCode = 'missing' | 'not-in-text' | 'line-math' | 'sum' | 'total' | 'own-tax-id';
export interface Flag {
  path: FieldPath;
  code: FlagCode;
  text: string;
}

// ── 登打

export interface PostedCell {
  label: string;
  /** 照 ERP 畫面的格式寫進去的字。 */
  typed: string;
  /** 存檔後從 ERP 讀回來，再轉回原本格式的值。 */
  back: string;
  source: string;
  ok: boolean;
}

export interface Posting {
  voucher: string;
  at: string;
  by: string;
  cells: PostedCell[];
}

// ── 比對

export type IssueCode = 'BUYER' | 'SUPPLIER' | 'DUP' | 'NO_PO' | 'NO_GR' | 'UNMAPPED' | 'PRICE' | 'QTY' | 'TAX';

export interface Issue {
  code: IssueCode;
  /** 對應發票第幾列（從 0 開始）；整張的問題是 null。 */
  line: number | null;
  text: string;
}

export interface MatchLine {
  name: string;
  unit: string;
  sku: string | null;
  poLine: number | null;
  /** 訂 */
  poQty: number;
  poPrice: number;
  /** 收 */
  accepted: number;
  /** 同一列之前的發票已經請過多少。 */
  settled: number;
  /** 開 */
  qty: number;
  price: number;
  amount: number;
  /** 照規則可以付的。 */
  payQty: number;
  payPrice: number;
  payAmount: number;
  /** 單價有差，但在容許範圍內。 */
  tolerated: boolean;
}

export interface MatchResult {
  at: string;
  rulesVersion: number;
  poId: string | null;
  receiptIds: string[];
  lines: MatchLine[];
  issues: Issue[];
  /** 含稅。 */
  invoiced: number;
  payable: number;
  diff: number;
}

export interface Rules {
  version: number;
  /** 單價可以高出採購單幾個百分點。 */
  pricePct: number;
  /** 單價造成的金額差，一列最多幾元。 */
  priceAmt: number;
  /** 發票數量可以比驗收多幾個。 */
  qtyOver: number;
  /** 營業稅四捨五入的差，最多幾元。 */
  taxAmt: number;
  /** 差異在幾元以內，應付會計可以自己決定。 */
  limit: number;
}
export type RuleKey = Exclude<keyof Rules, 'version'>;

// ── 人的判斷

export interface Ask {
  to: 'buyer' | 'wh';
  by: string;
  at: string;
  reply: { by: string; at: string; agree: boolean; note: string } | null;
}

export interface Proposal {
  by: string;
  at: string;
  note: string;
}

export type DecisionKind = 'pay' | 'partial' | 'return';
export interface Decision {
  kind: DecisionKind;
  by: string;
  role: RoleId;
  at: string;
  note: string;
  /** 最後同意付的含稅金額；退回是 0。 */
  amount: number;
}

export interface Invoice {
  id: string;
  receivedAt: string;
  text: string;
  reading: Reading | null;
  /** 目前採用的欄位：讀取結果加上人的更正。 */
  fields: FieldSet | null;
  /** 還沒過關的檢查有幾項；欄位或確認一變就重算（flow.ts）。 */
  openFlags: number;
  posting: Posting | null;
  match: MatchResult | null;
  ask: Ask | null;
  proposal: Proposal | null;
  decision: Decision | null;
}

/** 由 Invoice 的內容推出來，不另外存一份，才不會對不上。 */
export type InvoiceStatus = 'new' | 'fix' | 'ready' | 'review' | 'waiting' | 'escalated' | 'cleared' | 'approved' | 'partial' | 'returned';

// ── 處理紀錄

export type ActorKind = 'ai' | 'sim-read' | 'code' | 'sim-post' | 'human';

export interface LogEntry {
  id: string;
  at: string;
  kind: ActorKind;
  /** 人名，或程式、模型的名字。 */
  actor: string;
  role: RoleId | null;
  action: string;
  /** 發票、採購單、規則或角色的編號。 */
  target: string;
  detail: string;
  /** 這一步當時的完整資料，點開可以看。 */
  data?: Record<string, unknown>;
}

export type ScenarioId = 'A' | 'B' | 'C' | 'D';

export interface AppState {
  version: number;
  clock: string;
  suppliers: Supplier[];
  people: Person[];
  orders: PurchaseOrder[];
  receipts: Receipt[];
  invoices: Invoice[];
  rules: Rules;
  rbac: Record<RoleId, Perm[]>;
  log: LogEntry[];
  seq: { log: number; voucher: number; receipt: number };
  scenario: { id: ScenarioId; step: number } | null;
}

export interface Prefs {
  role: RoleId;
}
