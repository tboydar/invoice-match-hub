import { beforeEach, describe, expect, test } from 'bun:test';
import { runBatch } from '../../src/core/batch';
import { previewRules } from '../../src/core/flow';
import { isDone } from '../../src/core/match';
import { byDay, byReason, bySupplier, countStations, flowItems, isToday, monthSum, priceGaps } from '../../src/core/stats';
import { store } from '../../src/core/store';

// 圖表用的統計，要和表格、清單、比對規則算出來的一樣。畫面上的檢查在 pages.test.ts。

const batch = () => store.run((d) => runBatch(d, 'ap'));

beforeEach(() => store.reset());

describe('統計', () => {
  test('流動圖每一格的張數，加起來等於流程那一排的數字', () => {
    for (const step of [() => {}, batch]) {
      step();
      const items = flowItems(store.state);
      const at = (...stops: string[]) => items.filter((i) => stops.includes(i.stop)).length;
      const count = countStations(store.state.invoices.filter(isToday));
      expect({ new: at('new'), fix: at('fix'), ready: at('ready'), judge: at('ap', 'buyer', 'wh', 'lead'), done: at('done') }).toEqual(count);
    }
  });

  test('每天的張數加起來是全部發票；顏色和結案的張數一致', () => {
    batch();
    const rows = byDay(store.state);
    const sum = (fn: (r: (typeof rows)[number]) => number) => rows.reduce((n, r) => n + fn(r), 0);
    expect(sum((r) => r.total)).toBe(store.state.invoices.length);
    for (const r of rows) expect(r.by.auto + r.by.human + r.by.wait + r.by.idle).toBe(r.total);
    expect(sum((r) => r.by.auto + r.by.human)).toBe(store.state.invoices.filter(isDone).length);
    expect(sum((r) => r.by.auto)).toBe(monthSum(store.state).free);
  });

  test('本月合計等於供應商表格的合計', () => {
    batch();
    const rows = bySupplier(store.state);
    const month = monthSum(store.state);
    expect(month.count).toBe(rows.reduce((n, r) => n + r.count, 0));
    expect(month.invoiced - month.paid).toBe(rows.reduce((n, r) => n + r.invoiced - r.paid, 0));
  });

  test('停下來的原因：每一條的張數和發票上的問題對得起來', () => {
    batch();
    for (const { code, total, open } of byReason(store.state)) {
      expect(open).toBeLessThanOrEqual(total);
      if (code !== 'READ') expect(total).toBe(store.state.invoices.filter((i) => i.match?.issues.some((x) => x.code === code)).length);
    }
  });

  test('容許範圍圖：現在的規則下，範圍外的就是有單價問題的那幾張；放寬之後和試算一致', () => {
    batch();
    const { state } = store;
    const out = (rules: { pricePct: number; priceAmt: number }) => [
      ...new Set(
        priceGaps(state, rules)
          .filter((g) => g.result === 'out')
          .map((g) => g.id),
      ),
    ];
    const issue = state.invoices.filter((i) => !i.decision && i.match?.issues.some((x) => x.code === 'PRICE')).map((i) => i.id);
    expect(out(state.rules).sort()).toEqual(issue.sort());
    const loose = { ...state.rules, pricePct: 5, priceAmt: 1000 };
    const { before, after } = previewRules(state, loose);
    const freed = before.filter((id) => !after.includes(id));
    expect(freed.length).toBeGreaterThan(0);
    for (const id of freed) expect(out(loose)).not.toContain(id);
  });
});
