import { describe, expect, test } from 'bun:test';
import { getField, parseFieldSet, toIsoDate } from '../../src/core/fields';
import { allPaths, checkFields, halfWidth, locate } from '../../src/core/reading';
import { isValidTaxId } from '../../src/core/taxId';
import { buildInitialState } from '../../src/mock';
import { INBOX, INBOX_TEXT } from '../../src/mock/inbox';
import { ORG, STRANGER, SUPPLIERS } from '../../src/mock/org';

describe('虛構資料', () => {
  test('檢查碼演算法本身是對的（用公開的範例算式驗算）', () => {
    // 04595257：各位乘上 1,2,1,2,1,2,4,1 後的數字和是 0+8+5+9+5+4+(2+0)+7=40，能被 5 整除
    expect(isValidTaxId('04595257')).toBe(true);
    expect(isValidTaxId('04595258')).toBe(false);
  });

  test('畫面上出現的每一個統編，檢查碼都不成立，所以不可能是真的公司', () => {
    const inText = INBOX.flatMap((s) => [...halfWidth(s.text).matchAll(/(?<![\dA-Z-])\d{8}(?!\d)/g)].map((m) => m[0]));
    const all = new Set([ORG.taxId, STRANGER.taxId, ...SUPPLIERS.map((s) => s.taxId), ...inText]);
    for (const id of all) expect(`${id} ${isValidTaxId(id)}`).toBe(`${id} false`);
    expect(new Set([ORG.taxId, STRANGER.taxId, ...SUPPLIERS.map((s) => s.taxId)]).size).toBe(SUPPLIERS.length + 2);
  });

  test('每張發票原文都標示是虛構樣本，Worker 拿到的是同一份原文', () => {
    for (const seed of INBOX) {
      expect(seed.text).toMatch(/虛構樣本|fictional sample/);
      expect(INBOX_TEXT.get(seed.id)).toBe(seed.text);
    }
    expect(INBOX_TEXT.size).toBe(INBOX.length);
  });

  test('編號不重複，採購單、驗收單和發票互相對得到', () => {
    const s = buildInitialState();
    for (const ids of [s.orders, s.receipts, s.invoices, s.log].map((list) => list.map((x) => x.id))) expect(new Set(ids).size).toBe(ids.length);
    for (const r of s.receipts) {
      const po = s.orders.find((o) => o.id === r.poId);
      expect(po).toBeDefined();
      for (const l of r.lines) expect(po?.lines.some((p) => p.no === l.no)).toBe(true);
    }
  });

  test('同一個種子每次重建都一模一樣', () => {
    expect(JSON.stringify(buildInitialState())).toBe(JSON.stringify(buildInitialState()));
  });
});

describe('讀取與欄位檢查', () => {
  test('照發票上印的內容讀，13 張都不會被攔下來', () => {
    for (const seed of INBOX)
      expect({ id: seed.id, flags: checkFields(seed.text, structuredClone(seed.printed), ORG.taxId) }).toEqual({ id: seed.id, flags: [] });
  });

  test('每個讀到的值都能在原文標出位置，標到的字就是那個值', () => {
    for (const seed of INBOX) {
      for (const path of allPaths(seed.printed)) {
        if (getField(seed.printed, path) === null) continue;
        const span = locate(seed.text, seed.printed, path);
        expect(`${seed.id} ${path} ${span ? 'ok' : '找不到'}`).toBe(`${seed.id} ${path} ok`);
        if (span) expect(seed.text.slice(span.start, span.end).trim().length).toBeGreaterThan(0);
      }
    }
  });

  test('任何一個金額讀錯，都會被攔下來', () => {
    for (const seed of INBOX) {
      for (const [path, value] of [
        ['total', (seed.printed.total ?? 0) + 1000],
        ['tax', (seed.printed.tax ?? 0) + 7],
        ['subtotal', (seed.printed.subtotal ?? 0) * 10],
      ] as const) {
        const wrong = { ...structuredClone(seed.printed), [path]: value };
        expect(checkFields(seed.text, wrong, ORG.taxId).length).toBeGreaterThan(0);
      }
      const line = structuredClone(seed.printed);
      line.lines[0].amount += 6000;
      expect(checkFields(seed.text, line, ORG.taxId).length).toBeGreaterThan(0);
    }
  });

  test('日期認得西元、民國和英文寫法，認不得就是空的', () => {
    expect(toIsoDate('2026/12/24')).toBe('2026-12-24');
    expect(toIsoDate('115年12月24日')).toBe('2026-12-24');
    expect(toIsoDate('24 Dec 2026')).toBe('2026-12-24');
    expect(toIsoDate('2026-13-40')).toBeNull();
    expect(toIsoDate('昨天')).toBeNull();
  });

  test('模型回來的內容不合格就整份不採用', () => {
    const good = structuredClone(INBOX[0].printed);
    expect(parseFieldSet(good)).toEqual(good);
    for (const bad of [null, 'text', [], {}, { ...good, lines: [] }, { ...good, lines: 'x' }, { ...good, lines: Array(200).fill(good.lines[0]) }])
      expect(parseFieldSet(bad)).toBeNull();
    // 值不合格的欄位變成空白，交給欄位檢查攔下來
    expect(parseFieldSet({ ...good, total: '<script>' })?.total).toBeNull();
  });
});
