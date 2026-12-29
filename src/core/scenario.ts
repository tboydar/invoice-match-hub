import { simulated } from '../mock';
import { addReceipt, applyReading, approve, askFor, decide, escalate, fixField, invoiceOf, postInvoice, type Result, replyAsk } from './flow';
import { isDone, statusOf } from './match';
import type { Route } from './router';
import { store } from './store';
import type { AppState, Invoice, RoleId, ScenarioId } from './types';

// 劇本：一串步驟，每一步呼叫的都是頁面按鈕也在用的函式。
// 「做完了沒」看資料，不看是誰按的：使用者自己在頁面上按了同一顆按鈕，劇本一樣會往前走。

export interface Place {
  path: string;
  query: Record<string, string>;
  label: string;
}

export interface Step {
  /** 由哪個角色來做。 */
  role: RoleId;
  title: string;
  /** 在哪一頁做，或去哪一頁看。 */
  at: Place;
  /** 要改資料的步驟；沒有的是「打開那一頁看」。 */
  action?: { run: (draft: AppState) => Result; done: (state: AppState) => boolean };
}

export interface Scenario {
  id: ScenarioId;
  name: string;
  brief: string;
  steps: Step[];
}

const SIM_REASON = '劇本用模擬讀取，每次走的結果才會一樣';

const invoice = (id: string): Place => ({ path: '/invoices', query: { invoice: id }, label: '發票頁' });
const is = (id: string, test: (inv: Invoice) => boolean) => (state: AppState) => {
  const inv = invoiceOf(state, id);
  return !!inv && test(inv);
};
const read = (id: string): Step => ({
  role: 'ap',
  title: `讀取 ${id}`,
  at: invoice(id),
  action: { run: (d) => applyReading(d, 'ap', id, simulated(id, SIM_REASON)), done: is(id, (i) => i.reading !== null) },
});
const post = (id: string, title = '填入 ERP 畫面，然後三方比對'): Step => ({
  role: 'ap',
  title,
  at: invoice(id),
  action: { run: (d) => postInvoice(d, 'ap', id), done: is(id, (i) => i.posting !== null) },
});
const look = (id: string, title: string): Step => ({ role: 'audit', title, at: { path: '/log', query: { q: id }, label: '處理紀錄頁' } });

const [PRICE, BIG, MISREAD, EARLY] = ['IV-2612-043', 'IV-2612-047', 'IV-2612-046', 'IV-2612-045'];

export const SCENARIOS: Record<ScenarioId, Scenario> = {
  A: {
    id: 'A',
    name: '單價比採購單高 3.5%',
    brief: '差異不大，由應付會計問過採購後決定。',
    steps: [
      read(PRICE),
      post(PRICE),
      {
        role: 'ap',
        title: '單價對不上，請採購確認',
        at: invoice(PRICE),
        action: { run: (d) => askFor(d, 'ap', PRICE, 'buyer'), done: is(PRICE, (i) => i.ask !== null) },
      },
      {
        role: 'buyer',
        title: '採購回覆：供應商通知過調價',
        at: invoice(PRICE),
        action: { run: (d) => replyAsk(d, 'buyer', PRICE, true, '供應商 12 月初通知銅價調漲，這個單價沒錯'), done: is(PRICE, (i) => !!i.ask?.reply) },
      },
      {
        role: 'ap',
        title: '照發票付款，寫下理由',
        at: invoice(PRICE),
        action: { run: (d) => decide(d, 'ap', PRICE, 'pay', '採購確認過調價，照發票付'), done: is(PRICE, isDone) },
      },
      look(PRICE, '稽核逐步查這張發票的紀錄'),
    ],
  },
  B: {
    id: 'B',
    name: '差異超過應付會計的上限',
    brief: '同樣是單價不符，但金額大，要主管核准。',
    steps: [
      read(BIG),
      post(BIG),
      {
        role: 'ap',
        title: '超過可以決定的金額，送會計主管',
        at: invoice(BIG),
        action: { run: (d) => escalate(d, 'ap', BIG, '供應商表示原料缺貨改報新價，品項急用'), done: is(BIG, (i) => i.proposal !== null || isDone(i)) },
      },
      {
        role: 'lead',
        title: '主管核准，或退給應付會計',
        at: invoice(BIG),
        action: {
          run: (d) => approve(d, 'lead', BIG, true, '同意這一次，下次調價要先更新採購單'),
          done: is(BIG, (i) => isDone(i) || (!i.proposal && statusOf(i) === 'review')),
        },
      },
      look(BIG, '稽核確認送出和核准的不是同一個人'),
    ],
  },
  C: {
    id: 'C',
    name: '讀錯一個數字，被程式擋下來',
    brief: '讀取把 7,600 讀成 1,600，不會一路流到付款。',
    steps: [
      read(MISREAD),
      {
        role: 'ap',
        title: '對照原文，把金額改回 7,600',
        at: invoice(MISREAD),
        action: { run: (d) => fixField(d, 'ap', MISREAD, 'lines.0.amount', 7600), done: is(MISREAD, (i) => i.reading !== null && i.openFlags === 0) },
      },
      post(MISREAD, '檢查都過了，填入 ERP 畫面並比對'),
      look(MISREAD, '讀到的值、改成什麼、誰改的，都查得到'),
    ],
  },
  D: {
    id: 'D',
    name: '發票先到，貨還沒驗收',
    brief: '等倉管登錄驗收後，程式自動重新比對。',
    steps: [
      read(EARLY),
      post(EARLY),
      {
        role: 'ap',
        title: '還沒驗收不能付款，通知倉管',
        at: invoice(EARLY),
        action: { run: (d) => askFor(d, 'ap', EARLY, 'wh'), done: is(EARLY, (i) => i.ask !== null) },
      },
      {
        role: 'wh',
        title: '貨到了，登錄驗收數量',
        at: { path: '/orders', query: { po: 'PO-2612-035' }, label: '採購與驗收頁' },
        action: {
          run: (d) =>
            addReceipt(d, 'wh', 'PO-2612-035', [
              { no: 1, accepted: 150, rejected: 0 },
              { no: 2, accepted: 3000, rejected: 0 },
            ]),
          done: (s) => s.receipts.some((r) => r.poId === 'PO-2612-035'),
        },
      },
      { role: 'ap', title: '驗收一登錄，這張就重新比對過了', at: invoice(EARLY) },
      look(EARLY, '稽核確認驗收在前、付款在後'),
    ],
  },
};

export interface ScenarioStatus {
  def: Scenario;
  /** 已經做完幾步。 */
  step: number;
  /** 下一個要做的；全部做完就是 null。 */
  next: Step | null;
}

export function scenarioStatus(state: AppState): ScenarioStatus | null {
  if (!state.scenario) return null;
  const def = SCENARIOS[state.scenario.id];
  return { def, step: state.scenario.step, next: def.steps[state.scenario.step] ?? null };
}

/** 資料已經到位的步驟就算完成，一次可能往前好幾步。 */
export function syncScenario(draft: AppState): void {
  for (let next = scenarioStatus(draft)?.next; next?.action?.done(draft); next = scenarioStatus(draft)?.next) {
    if (draft.scenario) draft.scenario.step += 1;
  }
}

export function startScenario(id: ScenarioId): void {
  store.reset();
  store.update((draft) => {
    draft.scenario = { id, step: 0 };
  });
}

export function endScenario(): void {
  store.update((draft) => {
    draft.scenario = null;
  });
}

/** 替使用者做這一步。只看的步驟由 visitStep 在頁面打開時完成。 */
export function runStep(): Result {
  const next = scenarioStatus(store.state)?.next;
  return next?.action ? store.run(next.action.run) : { ok: true };
}

/** 用指定的角色打開了要看的那一頁，這一步就完成。 */
export function visitStep(route: Route): void {
  const next = scenarioStatus(store.state)?.next;
  if (!next || next.action || store.prefs.role !== next.role) return;
  if (route.path !== next.at.path || Object.entries(next.at.query).some(([k, v]) => route.query.get(k) !== v)) return;
  store.update((draft) => {
    if (draft.scenario) draft.scenario.step += 1;
  });
}

store.afterMutate(syncScenario);
