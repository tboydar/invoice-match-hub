import { ORG } from '../mock/org';
import { addMinutes } from './date';
import { readBack, screenCells } from './erp';
import { cleanValue, type FieldPath, type FieldSet, getField, pathName, withField } from './fields';
import { ISSUE_NAME, isBlocking, isDone, matchInvoice, orderOf, STATUS_NAME, statusOf } from './match';
import { CONFLICTS, DEFAULT_MATRIX, isLocked, NEEDS, PERM_NAME, PERMS, type Perm, ROLE_NAME } from './rbac';
import { checkFields } from './reading';
import type { ActorKind, AppState, DecisionKind, Flag, Invoice, InvoiceStatus, LogEntry, Person, ReadSource, Receipt, RoleId, RuleKey, Rules } from './types';

// 流程的每一個動作。畫面按鈕、批次處理、劇本與單元測試呼叫的都是這裡的函式，
// 所以不管從哪裡按，權限、職責分離與紀錄都一樣。
// 每個函式都直接改傳進來的 draft，並且把這一步寫進處理紀錄。

export type Result = { ok: true } | { ok: false; why: string };
const OK: Result = { ok: true };
const no = (why: string): Result => ({ ok: false, why });

export const ACTOR = { reader: '模擬讀取', code: '檢查與比對程式', robot: '模擬登打' } as const;

export function personOf(state: Pick<AppState, 'people'>, role: RoleId): Person {
  const person = state.people.find((p) => p.role === role);
  if (!person) throw new Error(`角色 ${role} 沒有綁定人員`);
  return person;
}
export const personName = (state: Pick<AppState, 'people'>, id: string): string => state.people.find((p) => p.id === id)?.name ?? id;

export const roleCan = (state: Pick<AppState, 'rbac'>, role: RoleId, perm: Perm): boolean => state.rbac[role].includes(perm);
const denied = (role: RoleId, perm: Perm): Result => no(`「${ROLE_NAME[role]}」沒有「${PERM_NAME[perm]}」的權限`);

export const invoiceOf = (state: Pick<AppState, 'invoices'>, id: string | null | undefined): Invoice | undefined => state.invoices.find((i) => i.id === id);

function write(
  draft: AppState,
  kind: ActorKind,
  actor: string,
  role: RoleId | null,
  action: string,
  target: string,
  detail: string,
  data?: LogEntry['data'],
): void {
  draft.clock = addMinutes(draft.clock, kind === 'human' ? 1 : 0);
  draft.seq.log += 1;
  draft.log.unshift({
    id: `LG-${String(draft.seq.log).padStart(4, '0')}`,
    at: draft.clock,
    kind,
    actor,
    role,
    action,
    target,
    detail,
    ...(data ? { data } : {}),
  });
}
const byHuman = (draft: AppState, role: RoleId, action: string, target: string, detail: string, data?: LogEntry['data']) =>
  write(draft, 'human', personOf(draft, role).name, role, action, target, detail, data);
const byCode = (draft: AppState, action: string, target: string, detail: string, data?: LogEntry['data']) =>
  write(draft, 'code', ACTOR.code, null, action, target, detail, data);

const ntd = (n: number) => `NT$${n.toLocaleString('en-US')}`;
const plainData = (value: object): Record<string, unknown> => structuredClone(value) as Record<string, unknown>;

// ── 1 讀取

export interface ReadOutcome {
  source: ReadSource;
  model: string | null;
  reason: string | null;
  ms: number | null;
  fields: FieldSet;
}

/** 目前有哪些欄位要請人看。確認過的就不再列。 */
export function flagsOf(inv: Invoice): Flag[] {
  if (!inv.fields || inv.reading?.confirmedBy) return [];
  return checkFields(inv.text, inv.fields, ORG.taxId);
}

function recheck(draft: AppState, inv: Invoice): void {
  const flags = flagsOf(inv);
  inv.openFlags = flags.length;
  byCode(
    draft,
    '核對欄位',
    inv.id,
    flags.length ? `${flags.length} 項要請人確認：${flags.map((f) => f.text).join('；')}` : '每個值都在原文裡找得到，金額也算得起來',
    { 要確認: flags.map((f) => f.text), 欄位: plainData(inv.fields as FieldSet) },
  );
}

export function applyReading(draft: AppState, role: RoleId, id: string, out: ReadOutcome): Result {
  if (!roleCan(draft, role, 'invoice.process')) return denied(role, 'invoice.process');
  const inv = invoiceOf(draft, id);
  if (!inv) return no('找不到這張發票');
  if (inv.posting) return no('已經登打的發票不能重新讀取');
  inv.fields = structuredClone(out.fields);
  write(
    draft,
    out.source === 'workers-ai' ? 'ai' : 'sim-read',
    out.source === 'workers-ai' ? (out.model ?? 'Workers AI') : ACTOR.reader,
    null,
    '讀取發票',
    id,
    out.source === 'workers-ai'
      ? `模型讀出 ${out.fields.lines.length} 列明細，花了 ${((out.ms ?? 0) / 1000).toFixed(1)} 秒`
      : `用預先準備的結果代替模型。${out.reason ?? ''}`,
    { 讀取結果: plainData(out.fields) },
  );
  inv.reading = {
    source: out.source,
    model: out.model,
    reason: out.reason,
    ms: out.ms,
    at: draft.clock,
    raw: structuredClone(out.fields),
    fixes: [],
    confirmedBy: null,
  };
  recheck(draft, inv);
  return OK;
}

export function fixField(draft: AppState, role: RoleId, id: string, path: FieldPath, input: unknown): Result {
  if (!roleCan(draft, role, 'invoice.process')) return denied(role, 'invoice.process');
  const inv = invoiceOf(draft, id);
  if (!inv?.fields || !inv.reading) return no('這張發票還沒讀取');
  if (inv.posting) return no('已經登打，不能再改欄位');
  const value = cleanValue(path, input);
  if (value === null) return no(`${pathName(path)}的格式不對`);
  const from = getField(inv.fields, path);
  if (from === value) return no('和原本的值一樣，沒有改');
  inv.fields = withField(inv.fields, path, value);
  byHuman(draft, role, '更正欄位', id, `${pathName(path)}：${from ?? '空白'} 改成 ${value}`, { 欄位: pathName(path), 讀到的: from, 改成: value });
  inv.reading.fixes.push({ path, from, to: value, by: personOf(draft, role).id, at: draft.clock });
  recheck(draft, inv);
  return OK;
}

/** 檢查沒過，但人看過原文，確認發票上真的就是這樣寫。 */
export function confirmFields(draft: AppState, role: RoleId, id: string): Result {
  if (!roleCan(draft, role, 'invoice.process')) return denied(role, 'invoice.process');
  const inv = invoiceOf(draft, id);
  if (!inv?.fields || !inv.reading || inv.posting) return no('這張發票目前不需要確認欄位');
  const flags = flagsOf(inv);
  if (!flags.length) return no('沒有要確認的欄位');
  const missing = flags.find((f) => f.code === 'missing');
  if (missing) return no(`${missing.text}，要先補上才能往下走`);
  byHuman(draft, role, '確認欄位', id, `對照過原文，${flags.length} 項照發票上寫的為準`, { 確認的項目: flags.map((f) => f.text) });
  inv.reading.confirmedBy = personOf(draft, role).id;
  inv.openFlags = 0;
  return OK;
}

// ── 2 登打與比對

function writeVoucher(draft: AppState, inv: Invoice, note: string): void {
  const fields = inv.fields as FieldSet;
  const saved = screenCells(fields).map(({ label, typed }) => ({ label, typed }));
  const cells = readBack(fields, saved);
  const wrong = cells.filter((c) => !c.ok);
  if (!inv.posting) {
    draft.seq.voucher += 1;
    inv.posting = { voucher: `AP-2612-${String(draft.seq.voucher).padStart(3, '0')}`, at: draft.clock, by: ACTOR.robot, cells };
  } else inv.posting = { ...inv.posting, at: draft.clock, cells };
  write(
    draft,
    'sim-post',
    ACTOR.robot,
    null,
    note,
    inv.id,
    wrong.length
      ? `讀回來有 ${wrong.length} 格不一樣：${wrong.map((c) => c.label).join('、')}`
      : `填了 ${cells.length} 格，存成暫存傳票 ${inv.posting.voucher}，讀回來都一致`,
    { 傳票: inv.posting.voucher, 狀態: '暫存，未過帳', 欄位: Object.fromEntries(cells.map((c) => [c.label, `填入 ${c.typed || '（空白）'}，讀回 ${c.back}`])) },
  );
}

function runMatch(draft: AppState, inv: Invoice, why: string): void {
  if (!inv.fields) return;
  inv.match = matchInvoice(draft, inv.id, inv.fields, ORG.taxId);
  const { issues, payable, diff } = inv.match;
  byCode(
    draft,
    '三方比對',
    inv.id,
    `${why}${issues.length ? `${issues.map((i) => ISSUE_NAME[i.code]).join('、')}，差 ${ntd(diff)}，交給人判斷` : `訂、收、開相符，可付款 ${ntd(payable)}`}`,
    {
      規則版本: `v${draft.rules.version}`,
      規則: plainData(draft.rules),
      採購單: inv.match.poId,
      驗收單: inv.match.receiptIds,
      比對: plainData({ lines: inv.match.lines }).lines,
      問題: issues.map((i) => i.text),
    },
  );
}

export function postInvoice(draft: AppState, role: RoleId, id: string): Result {
  if (!roleCan(draft, role, 'invoice.process')) return denied(role, 'invoice.process');
  const inv = invoiceOf(draft, id);
  if (!inv) return no('找不到這張發票');
  const status = statusOf(inv);
  if (status === 'new') return no('要先讀取，才有欄位可以登打');
  if (status === 'fix') return no(`還有 ${inv.openFlags} 項欄位沒有確認`);
  if (status !== 'ready') return no('這張已經登打過了');
  writeVoucher(draft, inv, '填入 ERP 畫面');
  runMatch(draft, inv, '');
  return OK;
}

/** 資料或規則變了，把還沒結案的重新比對一次。已經結案的不動，才查得到當時是用什麼資料決定的。 */
function rematch(draft: AppState, pick: (inv: Invoice) => boolean, why: string): string[] {
  const touched = draft.invoices.filter((inv) => inv.posting && !isDone(inv) && !inv.proposal && pick(inv));
  for (const inv of touched) runMatch(draft, inv, why);
  return touched.map((inv) => inv.id);
}

export function assignOrder(draft: AppState, role: RoleId, id: string, poId: string): Result {
  if (!roleCan(draft, role, 'invoice.decide')) return denied(role, 'invoice.decide');
  const inv = invoiceOf(draft, id);
  const po = orderOf(draft, poId);
  if (!inv?.fields || !po) return no('找不到這張發票或採購單');
  if (statusOf(inv) !== 'review' || !inv.match?.issues.some((i) => i.code === 'NO_PO')) return no('這張發票不需要指定採購單');
  inv.fields = withField(inv.fields, 'poNo', poId);
  byHuman(draft, role, '指定採購單', id, `發票上沒有寫，對照供應商與品項後指定為 ${poId}`, { 採購單: poId });
  writeVoucher(draft, inv, '補填採購單號');
  runMatch(draft, inv, '指定採購單後重新比對：');
  return OK;
}

// ── 3 人的判斷

/** 這個人和這張發票有沒有利害關係。權限矩陣就算被改過，這一關仍然擋得住。 */
function conflictOn(state: AppState, inv: Invoice, person: Person, approving: boolean): string | null {
  const po = orderOf(state, inv.match?.poId);
  if (po?.buyerId === person.id) return `這張採購單是${person.name}下的，不能由同一個人放行`;
  if (state.receipts.some((r) => r.poId === po?.id && r.byId === person.id)) return `這張採購單的驗收是${person.name}登錄的，不能由同一個人放行`;
  if (approving && inv.proposal?.by === person.id) return '不能核准自己送出的差異';
  return null;
}

export interface Option {
  kind: DecisionKind | 'escalate' | 'ask-buyer' | 'ask-wh' | 'assign';
  label: string;
  /** 不能選的原因；可以選就是 null。 */
  blocked: string | null;
}

/** 這張發票現在有哪些選擇，哪些不能選、為什麼。畫面照這個清單畫按鈕。 */
export function optionsFor(state: AppState, inv: Invoice): Option[] {
  const m = inv.match;
  if (!m || statusOf(inv) !== 'review') return [];
  const codes = new Set(m.issues.map((i) => i.code));
  const blockers = m.issues.filter((i) => isBlocking(i.code)).map((i) => ISSUE_NAME[i.code]);
  const stuck = blockers.length ? `「${blockers.join('、')}」不能用同意付款蓋過去` : null;
  const overLimit = m.diff > state.rules.limit ? `差異 ${ntd(m.diff)} 超過你可以決定的 ${ntd(state.rules.limit)}` : null;
  const list: Option[] = [];
  if (codes.has('NO_PO')) list.push({ kind: 'assign', label: '指定採購單', blocked: null });
  if (codes.has('NO_GR')) list.push({ kind: 'ask-wh', label: '等驗收補齊，通知倉管', blocked: inv.ask?.to === 'wh' ? '已經問過倉管' : null });
  if (!stuck) {
    if (codes.has('PRICE') || codes.has('UNMAPPED'))
      list.push({ kind: 'ask-buyer', label: '請採購確認', blocked: inv.ask?.to === 'buyer' ? '採購已經回覆' : null });
    list.push({ kind: 'pay', label: `照發票付 ${ntd(m.invoiced)}`, blocked: overLimit });
    if (m.payable > 0) list.push({ kind: 'partial', label: `只付相符的 ${ntd(m.payable)}，其餘請供應商開折讓`, blocked: null });
    if (overLimit) list.push({ kind: 'escalate', label: `送會計主管核准付 ${ntd(m.invoiced)}`, blocked: null });
  }
  list.push({ kind: 'return', label: '退回供應商', blocked: null });
  return list;
}

function reviewable(draft: AppState, role: RoleId, id: string): { inv: Invoice } | { fail: Result } {
  if (!roleCan(draft, role, 'invoice.decide')) return { fail: denied(role, 'invoice.decide') };
  const inv = invoiceOf(draft, id);
  if (!inv?.match) return { fail: no('這張發票還沒比對') };
  const status = statusOf(inv);
  if (status !== 'review') return { fail: no(`這張目前是「${STATUS_NAME[status]}」，不能做這個動作`) };
  const conflict = conflictOn(draft, inv, personOf(draft, role), false);
  return conflict ? { fail: no(conflict) } : { inv };
}

const DECISION_NAME: Record<DecisionKind, string> = { pay: '照發票付款', partial: '只付相符部分', return: '退回供應商' };

export function decide(draft: AppState, role: RoleId, id: string, kind: DecisionKind, note: string): Result {
  const got = reviewable(draft, role, id);
  if ('fail' in got) return got.fail;
  const { inv } = got;
  const option = optionsFor(draft, inv).find((o) => o.kind === kind);
  if (!option) return no('這張發票的問題不能這樣處理');
  if (option.blocked) return no(option.blocked);
  if (!note.trim()) return no('要寫下理由，之後才查得到為什麼這樣決定');
  settle(draft, role, inv, kind, note);
  return OK;
}

function settle(draft: AppState, role: RoleId, inv: Invoice, kind: DecisionKind, note: string): void {
  const m = inv.match;
  const amount = kind === 'return' || !m ? 0 : kind === 'pay' ? m.invoiced : m.payable;
  byHuman(draft, role, DECISION_NAME[kind], inv.id, `${kind === 'return' ? '' : `同意付 ${ntd(amount)}。`}理由：${note.trim()}`, {
    決定: DECISION_NAME[kind],
    發票金額: m?.invoiced,
    同意付款: amount,
    問題: m?.issues.map((i) => i.text),
    理由: note.trim(),
  });
  inv.decision = { kind, by: personOf(draft, role).id, role, at: draft.clock, note: note.trim(), amount };
  inv.proposal = null;
}

export function askFor(draft: AppState, role: RoleId, id: string, to: 'buyer' | 'wh'): Result {
  const got = reviewable(draft, role, id);
  if ('fail' in got) return got.fail;
  const { inv } = got;
  const option = optionsFor(draft, inv).find((o) => o.kind === (to === 'buyer' ? 'ask-buyer' : 'ask-wh'));
  if (!option) return no('這張發票的問題不用問這個人');
  if (option.blocked) return no(option.blocked);
  const target = personOf(draft, to);
  byHuman(draft, role, to === 'buyer' ? '請採購確認' : '等驗收補齊', id, `交給${target.name}：${inv.match?.issues.map((i) => i.text).join('；')}`);
  inv.ask = { to, by: personOf(draft, role).id, at: draft.clock, reply: null };
  return OK;
}

export function replyAsk(draft: AppState, role: RoleId, id: string, agree: boolean, note: string): Result {
  if (!roleCan(draft, role, 'po.reply')) return denied(role, 'po.reply');
  const inv = invoiceOf(draft, id);
  if (!inv?.ask || inv.ask.reply || inv.ask.to !== 'buyer') return no('這張發票沒有等採購回覆');
  if (!note.trim()) return no('要寫一句說明，應付會計才知道依據是什麼');
  byHuman(draft, role, '採購回覆', id, `${agree ? '同意發票的內容' : '不同意，應該照採購單'}：${note.trim()}`);
  inv.ask = { ...inv.ask, reply: { by: personOf(draft, role).id, at: draft.clock, agree, note: note.trim() } };
  return OK;
}

export function escalate(draft: AppState, role: RoleId, id: string, note: string): Result {
  const got = reviewable(draft, role, id);
  if ('fail' in got) return got.fail;
  const { inv } = got;
  const option = optionsFor(draft, inv).find((o) => o.kind === 'escalate');
  if (!option) return no('這張不需要送主管核准');
  if (!note.trim()) return no('要寫下理由，主管才有依據判斷');
  byHuman(draft, role, '送主管核准', id, `差異 ${ntd(inv.match?.diff ?? 0)} 超過 ${ntd(draft.rules.limit)}。理由：${note.trim()}`);
  inv.proposal = { by: personOf(draft, role).id, at: draft.clock, note: note.trim() };
  return OK;
}

export function approve(draft: AppState, role: RoleId, id: string, agree: boolean, note: string): Result {
  if (!roleCan(draft, role, 'invoice.approve')) return denied(role, 'invoice.approve');
  const inv = invoiceOf(draft, id);
  if (!inv?.proposal) return no('這張目前不在待核准');
  const conflict = conflictOn(draft, inv, personOf(draft, role), true);
  if (conflict) return no(conflict);
  if (!note.trim()) return no('要寫下理由');
  if (agree) settle(draft, role, inv, 'pay', note);
  else {
    byHuman(draft, role, '不同意付款', id, `退給應付會計重新處理。理由：${note.trim()}`);
    inv.proposal = null;
  }
  return OK;
}

// ── 驗收、規則、權限

export function addReceipt(draft: AppState, role: RoleId, poId: string, input: { no: number; accepted: number; rejected: number }[]): Result {
  if (!roleCan(draft, role, 'receipt.add')) return denied(role, 'receipt.add');
  const po = orderOf(draft, poId);
  if (!po) return no('找不到這張採購單');
  const lines = input.filter((l) => l.accepted > 0 || l.rejected > 0);
  if (!lines.length) return no('至少要有一列填了數量');
  for (const l of lines) {
    const target = po.lines.find((p) => p.no === l.no);
    if (!target || !Number.isInteger(l.accepted) || !Number.isInteger(l.rejected) || l.accepted < 0 || l.rejected < 0) return no('數量要是 0 以上的整數');
    const before = draft.receipts.filter((r) => r.poId === poId).reduce((n, r) => n + (r.lines.find((x) => x.no === l.no)?.accepted ?? 0), 0);
    if (before + l.accepted > target.qty) return no(`${target.name}：驗收 ${before + l.accepted} 會超過訂購的 ${target.qty}`);
  }
  draft.seq.receipt += 1;
  const receipt: Receipt = {
    id: `GR-2612-${String(draft.seq.receipt).padStart(3, '0')}`,
    poId,
    date: draft.clock.slice(0, 10),
    byId: personOf(draft, role).id,
    lines,
  };
  draft.receipts.push(receipt);
  byHuman(
    draft,
    role,
    '登錄驗收',
    poId,
    `${receipt.id}：${lines.map((l) => `${po.lines.find((p) => p.no === l.no)?.name} 合格 ${l.accepted}${l.rejected ? `、退貨 ${l.rejected}` : ''}`).join('；')}`,
    {
      驗收單: receipt.id,
      明細: lines,
    },
  );
  // 倉管補了驗收，等的就到了：先記下回覆，再重新比對
  for (const inv of draft.invoices) {
    if (inv.match?.poId === poId && inv.ask?.to === 'wh' && !inv.ask.reply)
      inv.ask = { ...inv.ask, reply: { by: receipt.byId, at: draft.clock, agree: true, note: `已登錄驗收 ${receipt.id}` } };
  }
  rematch(draft, (inv) => inv.match?.poId === poId, `${receipt.id} 登錄後重新比對：`);
  return OK;
}

export const RULE_NAME: Record<RuleKey, { name: string; unit: string; max: number; step: number }> = {
  pricePct: { name: '單價可以高出', unit: '%', max: 20, step: 0.1 },
  priceAmt: { name: '單價造成的差，一列最多', unit: '元', max: 100_000, step: 1 },
  qtyOver: { name: '數量可以多於驗收', unit: '個', max: 1000, step: 1 },
  taxAmt: { name: '營業稅進位的差，最多', unit: '元', max: 100, step: 1 },
  limit: { name: '應付會計可以決定的差異，最多', unit: '元', max: 1_000_000, step: 1 },
};
export const RULE_KEYS = Object.keys(RULE_NAME) as RuleKey[];

export function checkRules(patch: Record<RuleKey, number>): string | null {
  for (const key of RULE_KEYS) {
    const { name, unit, max, step } = RULE_NAME[key];
    const v = patch[key];
    if (!Number.isFinite(v) || v < 0 || v > max) return `「${name}」要在 0 到 ${max.toLocaleString('en-US')} ${unit}之間`;
    if (step === 1 && !Number.isInteger(v)) return `「${name}」要是整數`;
  }
  return null;
}

/** 換成這組規則，已經比對過、還沒結案或自動通過的發票裡，要人判斷的會從幾張變成幾張。只試算，不改資料。 */
export function previewRules(state: AppState, patch: Record<RuleKey, number>): { total: number; before: string[]; after: string[] } {
  const rules: Rules = { ...patch, version: state.rules.version + 1 };
  const pool = state.invoices.filter((inv) => inv.fields && inv.match && !inv.decision);
  const need = (r: Rules) => pool.filter((inv) => matchInvoice(state, inv.id, inv.fields as FieldSet, ORG.taxId, r).issues.length > 0).map((inv) => inv.id);
  return { total: pool.length, before: need(state.rules), after: need(rules) };
}

export function saveRules(draft: AppState, role: RoleId, patch: Record<RuleKey, number>, note: string): Result {
  if (!roleCan(draft, role, 'rules.edit')) return denied(role, 'rules.edit');
  const bad = checkRules(patch);
  if (bad) return no(bad);
  const changed = RULE_KEYS.filter((k) => patch[k] !== draft.rules[k]);
  if (!changed.length) return no('規則沒有改變');
  if (!note.trim()) return no('要寫下為什麼改');
  const before = { ...draft.rules };
  const values = Object.fromEntries(RULE_KEYS.map((k) => [k, patch[k]])) as Record<RuleKey, number>;
  draft.rules = { ...values, version: before.version + 1 };
  const text = changed.map((k) => `${RULE_NAME[k].name} ${before[k]} 改成 ${patch[k]} ${RULE_NAME[k].unit}`).join('；');
  byHuman(draft, role, '修改比對規則', `規則 v${draft.rules.version}`, `${text}。理由：${note.trim()}`, {
    改之前: before,
    改之後: { ...draft.rules },
    理由: note.trim(),
  });
  rematch(draft, () => true, `規則改成 v${draft.rules.version} 後重新比對：`);
  return OK;
}

/** 給了這項權限，會和這個角色的哪一項互相衝突。 */
export function conflictWith(state: Pick<AppState, 'rbac'>, role: RoleId, perm: Perm): string | null {
  const hit = CONFLICTS.find(({ pair: [a, b] }) => (a === perm && roleCan(state, role, b)) || (b === perm && roleCan(state, role, a)));
  if (!hit) return null;
  const other = hit.pair[0] === perm ? hit.pair[1] : hit.pair[0];
  return `和「${PERM_NAME[other]}」衝突：${hit.why}`;
}

/** 這一格現在不能改的原因；可以改就是 null。畫面拿它來說明，setPermission 拿它來擋。 */
export function whyNot(state: Pick<AppState, 'rbac'>, target: RoleId, perm: Perm, on: boolean): string | null {
  if (isLocked(target, perm)) return '這一項固定保留，拿掉會有人進不來';
  if (on) {
    const need = NEEDS[perm];
    if (need && !roleCan(state, target, need)) return `要先給「${PERM_NAME[need]}」`;
    return conflictWith(state, target, perm);
  }
  const user = state.rbac[target].find((p) => NEEDS[p] === perm);
  return user ? `「${PERM_NAME[user]}」用得到這一項，要先收回那一項` : null;
}

export function setPermission(draft: AppState, actor: RoleId, target: RoleId, perm: Perm, on: boolean): Result {
  if (!roleCan(draft, actor, 'rbac.edit')) return denied(actor, 'rbac.edit');
  if (roleCan(draft, target, perm) === on) return OK;
  const blocked = whyNot(draft, target, perm, on);
  if (blocked) return no(blocked);
  const next = new Set(draft.rbac[target]);
  if (on) next.add(perm);
  else next.delete(perm);
  draft.rbac[target] = PERMS.filter((p) => next.has(p));
  byHuman(draft, actor, on ? '授予權限' : '收回權限', ROLE_NAME[target], PERM_NAME[perm]);
  return OK;
}

export function resetMatrix(draft: AppState, actor: RoleId): Result {
  if (!roleCan(draft, actor, 'rbac.edit')) return denied(actor, 'rbac.edit');
  draft.rbac = structuredClone(DEFAULT_MATRIX);
  byHuman(draft, actor, '還原預設權限', '權限', '所有角色回到預設');
  return OK;
}

// ── 誰要處理

/** 這個狀態要由哪個角色動手。沒有人要動的是 null。 */
export function ownerOf(inv: Invoice): RoleId | null {
  const status: InvoiceStatus = statusOf(inv);
  if (status === 'waiting') return inv.ask?.to ?? null;
  if (status === 'escalated') return 'lead';
  return isDone(inv) ? null : 'ap';
}
