import { describe, expect, test } from 'bun:test';
import { batchable, runBatch } from '../../src/core/batch';
import { readBack, screenCells } from '../../src/core/erp';
import * as flow from '../../src/core/flow';
import { DONE, isDone, orderOf, paidAmount, statusOf } from '../../src/core/match';
import { CONFLICTS, DEFAULT_MATRIX, ROLES } from '../../src/core/rbac';
import type { AppState, Invoice, IssueCode, RoleId } from '../../src/core/types';
import { buildInitialState, simulated } from '../../src/mock';
import { INBOX } from '../../src/mock/inbox';

const get = (s: AppState, id: string): Invoice => {
  const inv = flow.invoiceOf(s, id);
  if (!inv) throw new Error(id);
  return inv;
};
const ok = (r: flow.Result) => expect(r).toEqual({ ok: true });
const refused = (r: flow.Result, part: string) => {
  expect(r.ok).toBe(false);
  if (!r.ok) expect(r.why).toContain(part);
};
/** 讀取、必要時改正、登打、比對。 */
function process(s: AppState, id: string): Invoice {
  ok(flow.applyReading(s, 'ap', id, simulated(id, '測試')));
  const inv = get(s, id);
  if (inv.openFlags) ok(flow.fixField(s, 'ap', id, 'lines.0.amount', 7600));
  ok(flow.postInvoice(s, 'ap', id));
  return inv;
}
const all = () => {
  const s = buildInitialState();
  for (const seed of INBOX) process(s, seed.id);
  return s;
};

describe('三方比對', () => {
  const expected: Record<string, IssueCode[]> = {
    'IV-2612-041': [],
    'IV-2612-042': [],
    'IV-2612-043': ['PRICE'],
    'IV-2612-044': ['QTY'],
    'IV-2612-045': ['NO_GR'],
    'IV-2612-046': [],
    'IV-2612-047': ['PRICE'],
    'IV-2612-048': ['DUP'],
    'IV-2612-049': ['NO_PO'],
    'IV-2612-050': [],
    'IV-2612-051': [],
    'IV-2612-052': ['UNMAPPED'],
    'IV-2612-053': ['SUPPLIER'],
  };
  test('今天 13 張的結果都和安排的情況一樣', () => {
    const s = all();
    expect(Object.fromEntries(INBOX.map((i) => [i.id, get(s, i.id).match?.issues.map((x) => x.code)]))).toEqual(expected);
  });

  test('可以付的金額不會超過發票，也不會超過驗收數量乘採購單價加稅', () => {
    const s = all();
    for (const inv of s.invoices) {
      const m = inv.match;
      if (!m) throw new Error(inv.id);
      expect(m.payable).toBeLessThanOrEqual(m.invoiced);
      expect(m.payable).toBeGreaterThanOrEqual(0);
      expect(m.diff).toBe(m.invoiced - m.payable);
      for (const l of m.lines) expect(l.payQty).toBeLessThanOrEqual(l.accepted + s.rules.qtyOver);
    }
  });

  test('同一列分兩次開發票，付款的數量加起來不超過驗收', () => {
    const s = all();
    for (const po of s.orders)
      for (const line of po.lines) {
        const accepted = s.receipts.filter((r) => r.poId === po.id).reduce((n, r) => n + (r.lines.find((l) => l.no === line.no)?.accepted ?? 0), 0);
        const paid = s.invoices
          .filter((i) => isDone(i) && i.match?.poId === po.id)
          .reduce((n, i) => n + (i.match?.lines.filter((l) => l.poLine === line.no).reduce((k, l) => k + l.payQty, 0) ?? 0), 0);
        expect(paid).toBeLessThanOrEqual(accepted);
      }
  });

  test('填進 ERP 畫面再讀回來，每一格都和原本的值一致', () => {
    for (const seed of INBOX) {
      const cells = screenCells(seed.printed);
      expect(readBack(seed.printed, cells).filter((c) => !c.ok)).toEqual([]);
    }
  });

  test('畫面上存進去的值被改掉，讀回來會發現', () => {
    const cells = screenCells(INBOX[0].printed);
    const broken = cells.map((c, i) => (i === cells.length - 1 ? { ...c, typed: '999' } : c));
    expect(readBack(INBOX[0].printed, broken).filter((c) => !c.ok)).toHaveLength(1);
  });
});

describe('讀錯的攔截', () => {
  test('讀錯的發票不能登打，改正之後才可以，原本讀到的值留著', () => {
    const s = buildInitialState();
    const id = 'IV-2612-046';
    ok(flow.applyReading(s, 'ap', id, simulated(id, '測試')));
    expect(statusOf(get(s, id))).toBe('fix');
    refused(flow.postInvoice(s, 'ap', id), '沒有確認');
    refused(flow.fixField(s, 'ap', id, 'lines.0.amount', '七千'), '格式不對');
    ok(flow.fixField(s, 'ap', id, 'lines.0.amount', 7600));
    ok(flow.postInvoice(s, 'ap', id));
    expect(get(s, id).reading?.raw.lines[0].amount).toBe(1600);
    expect(get(s, id).reading?.fixes).toHaveLength(1);
    expect(statusOf(get(s, id))).toBe('cleared');
  });

  test('缺漏的欄位不能用「確認」跳過', () => {
    const s = buildInitialState();
    const id = 'IV-2612-041';
    const out = simulated(id, '測試');
    out.fields.total = null;
    ok(flow.applyReading(s, 'ap', id, out));
    refused(flow.confirmFields(s, 'ap', id), '要先補上');
  });
});

describe('人的判斷', () => {
  test('差異在上限內由應付會計決定，而且一定要寫理由', () => {
    const s = all();
    refused(flow.decide(s, 'ap', 'IV-2612-043', 'pay', '  '), '理由');
    ok(flow.decide(s, 'ap', 'IV-2612-043', 'pay', '調價'));
    expect(paidAmount(get(s, 'IV-2612-043'))).toBe(get(s, 'IV-2612-043').match?.invoiced ?? -1);
    refused(flow.decide(s, 'ap', 'IV-2612-043', 'return', '反悔'), '不能做這個動作');
  });

  test('超過上限要主管核准，主管不同意就退回來', () => {
    const s = all();
    const id = 'IV-2612-047';
    refused(flow.decide(s, 'ap', id, 'pay', '急'), '超過');
    ok(flow.escalate(s, 'ap', id, '急'));
    refused(flow.approve(s, 'ap', id, true, '自己核'), '權限');
    ok(flow.approve(s, 'lead', id, false, '先問採購'));
    expect(statusOf(get(s, id))).toBe('review');
    ok(flow.escalate(s, 'ap', id, '採購同意'));
    ok(flow.approve(s, 'lead', id, true, '同意'));
    expect(statusOf(get(s, id))).toBe('approved');
  });

  test('重複請款、供應商不符、沒有採購單、沒有驗收，不能同意付款', () => {
    const s = all();
    for (const id of ['IV-2612-045', 'IV-2612-048', 'IV-2612-049', 'IV-2612-053']) {
      expect(flow.optionsFor(s, get(s, id)).some((o) => o.kind === 'pay' || o.kind === 'partial')).toBe(false);
      refused(flow.decide(s, 'ap', id, 'pay', '硬付'), '不能這樣處理');
    }
  });

  test('只付相符的部分：付的是比對算出來的金額', () => {
    const s = all();
    const inv = get(s, 'IV-2612-044');
    ok(flow.decide(s, 'ap', inv.id, 'partial', '退兩桶'));
    expect(paidAmount(inv)).toBe(inv.match?.payable ?? -1);
    expect(paidAmount(inv)).toBeLessThan(inv.match?.invoiced ?? 0);
  });

  test('倉管登錄驗收之後自動重新比對', () => {
    const s = all();
    const id = 'IV-2612-045';
    ok(flow.askFor(s, 'ap', id, 'wh'));
    expect(flow.ownerOf(get(s, id))).toBe('wh');
    const po = orderOf(s, 'PO-2612-035');
    refused(flow.addReceipt(s, 'wh', 'PO-2612-035', [{ no: 1, accepted: 99999, rejected: 0 }]), '超過訂購');
    ok(
      flow.addReceipt(
        s,
        'wh',
        'PO-2612-035',
        (po?.lines ?? []).map((l) => ({ no: l.no, accepted: l.qty, rejected: 0 })),
      ),
    );
    expect(statusOf(get(s, id))).toBe('cleared');
  });

  test('沒寫採購單號的，指定後重新比對；指定錯供應商的單會被擋', () => {
    const s = all();
    ok(flow.assignOrder(s, 'ap', 'IV-2612-049', 'PO-2612-038'));
    expect(statusOf(get(s, 'IV-2612-049'))).toBe('cleared');
    const t = all();
    ok(flow.assignOrder(t, 'ap', 'IV-2612-049', 'PO-2612-041'));
    expect(get(t, 'IV-2612-049').match?.issues.some((i) => i.code === 'SUPPLIER')).toBe(true);
  });
});

describe('權限與職責分離', () => {
  test('預設矩陣沒有互相衝突的權限', () => {
    for (const role of ROLES) for (const { pair } of CONFLICTS) expect(pair.every((p) => DEFAULT_MATRIX[role].includes(p))).toBe(false);
  });

  test('矩陣改不出衝突；就算資料被硬改，下單的人還是不能放行自己的單', () => {
    const s = all();
    refused(flow.setPermission(s, 'admin', 'ap', 'invoice.approve', true), '衝突');
    refused(flow.setPermission(s, 'ap', 'ap', 'log.export', true), '權限');
    s.rbac.buyer.push('invoice.decide');
    refused(flow.decide(s, 'buyer', 'IV-2612-043', 'pay', '我下的單'), '不能由同一個人放行');
    s.rbac.wh.push('invoice.decide');
    refused(flow.decide(s, 'wh', 'IV-2612-044', 'partial', '我驗的貨'), '不能由同一個人放行');
  });

  test('沒有權限的角色，每個動作都會被拒絕而且不改資料', () => {
    const s = all();
    const before = JSON.stringify(s);
    const tries: [RoleId, () => flow.Result][] = [
      ['audit', () => flow.decide(s, 'audit', 'IV-2612-043', 'pay', 'x')],
      ['wh', () => flow.applyReading(s, 'wh', 'IV-2612-041', simulated('IV-2612-041', 'x'))],
      ['ap', () => flow.addReceipt(s, 'ap', 'PO-2612-035', [{ no: 1, accepted: 1, rejected: 0 }])],
      ['lead', () => flow.saveRules(s, 'lead', { ...s.rules, limit: 1 }, 'x')],
      ['buyer', () => flow.askFor(s, 'buyer', 'IV-2612-043', 'buyer')],
    ];
    for (const [, run] of tries) expect(run().ok).toBe(false);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe('規則', () => {
  test('試算的結果和真的存檔之後一樣，結案的不受影響', () => {
    const s = all();
    ok(flow.decide(s, 'ap', 'IV-2612-044', 'partial', '退兩桶'));
    const patch = { pricePct: 5, priceAmt: 1000, qtyOver: 0, taxAmt: 1, limit: 5000 };
    const plan = flow.previewRules(s, patch);
    expect(plan.before).toContain('IV-2612-043');
    expect(plan.after).not.toContain('IV-2612-043');
    const settled = JSON.stringify(get(s, 'IV-2612-044'));
    ok(flow.saveRules(s, 'admin', patch, '銅價波動'));
    expect(statusOf(get(s, 'IV-2612-043'))).toBe('cleared');
    expect(JSON.stringify(get(s, 'IV-2612-044'))).toBe(settled);
    expect(
      s.invoices
        .filter((i) => !i.decision && i.match?.issues.length)
        .map((i) => i.id)
        .sort(),
    ).toEqual([...plan.after].filter((id) => !isDone(get(s, id)) || get(s, id).match?.issues.length).sort());
  });

  test('不合理的規則存不進去', () => {
    const s = all();
    for (const patch of [{ pricePct: -1 }, { pricePct: 21 }, { limit: 1.5 }, { taxAmt: Number.NaN }])
      expect(flow.saveRules(s, 'admin', { ...s.rules, ...patch }, 'x').ok).toBe(false);
    refused(flow.saveRules(s, 'admin', { ...s.rules, limit: 100 }, ''), '為什麼');
  });
});

describe('批次與紀錄', () => {
  test('批次跑完：正常的自動通過，其餘停在要人處理的那一步，再按沒有事可做', () => {
    const s = buildInitialState();
    expect(batchable(s)).toHaveLength(INBOX.length);
    ok(runBatch(s, 'ap'));
    const today = INBOX.map((i) => statusOf(get(s, i.id)));
    expect(today.filter((x) => x === 'cleared')).toHaveLength(4);
    expect(today.filter((x) => x === 'fix')).toHaveLength(1);
    expect(today.filter((x) => x === 'review')).toHaveLength(8);
    expect(runBatch(s, 'ap').ok).toBe(false);
    expect(runBatch(buildInitialState(), 'audit').ok).toBe(false);
  });

  test('每張結案的發票，紀錄裡都有讀取、核對、登打、比對；人決定的還有人的那一筆', () => {
    const s = all();
    for (const inv of s.invoices.filter(isDone)) {
      const actions = s.log.filter((e) => e.target === inv.id);
      for (const step of ['讀取發票', '核對欄位', '填入 ERP 畫面', '三方比對']) expect(actions.some((e) => e.action === step && e.data)).toBe(true);
      expect(actions.some((e) => e.kind === 'human' && e.role !== null)).toBe(!!inv.decision || (inv.reading?.fixes.length ?? 0) > 0);
    }
    expect(s.log.every((e, i) => i === 0 || e.at <= s.log[i - 1].at)).toBe(true);
    expect(s.log.some((e) => e.kind === 'ai')).toBe(false);
    expect(DONE).toContain('returned');
  });
});
