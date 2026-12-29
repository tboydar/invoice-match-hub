import { type FieldPath, type FieldSet, getField, HEAD_NAME, type HeadKey, LINE_NAME, type LineKey, parsePath, pathName } from './fields';
import type { Flag } from './types';

// 讀取之後的檢查。模型給的值一律不直接相信，由程式做三件事：
//   1. 每個值都要在原文裡找得到（找到的位置也用來在畫面上標出來）
//   2. 數量 × 單價、合計、稅、總計要算得起來
//   3. 賣方不能是我們自己（買賣方讀反）
// 這裡不使用「信心分數」：分數是模型自己說的，沒有辦法核對。

export interface Span {
  start: number;
  end: number;
}

/** 逐字換成半形。長度不變，所以找到的位置可以直接用在原文上。 */
export const halfWidth = (text: string): string =>
  [...text].map((ch) => (ch === '　' ? ' ' : ch >= '！' && ch <= '～' ? String.fromCharCode(ch.charCodeAt(0) - 0xfee0) : ch)).join('');

const EN_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 同一個值在紙上可能有的寫法。 */
function writings(path: FieldPath, value: string | number): string[] {
  if (typeof value === 'number') {
    const grouped = (digits: number) => value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
    return [String(value), String(value.toFixed(2)), value.toLocaleString('en-US'), grouped(2)];
  }
  if (path === 'date') {
    const [y, m, d] = value.split('-').map(Number);
    const pad = (n: number) => String(n).padStart(2, '0');
    const roc = y - 1911;
    const years = [y, roc];
    return [
      ...years.flatMap((yy) => ['-', '/', '.'].flatMap((s) => [`${yy}${s}${pad(m)}${s}${pad(d)}`, `${yy}${s}${m}${s}${d}`])),
      ...years.map((yy) => `${yy}年${m}月${d}日`),
      `${d} ${EN_MONTH[m - 1]} ${y}`,
    ];
  }
  if (path === 'invoiceNo') return [value, `${value.slice(0, 2)}-${value.slice(2)}`];
  return [value];
}

const isPart = (ch: string | undefined) => ch !== undefined && /[0-9A-Za-z]/.test(ch);
/** 12 不能算是在 120 或 1,200 或 3.12 裡找到。 */
function isWhole(text: string, start: number, end: number): boolean {
  const [before, after] = [text[start - 1], text[end]];
  // 中文單位緊接在數字後面（400個）是正常寫法，只有英數字相連才算同一個值
  if ((isPart(before) && isPart(text[start])) || (isPart(after) && isPart(text[end - 1]))) return false;
  if ((before === ',' || before === '.') && /\d/.test(text[start - 2] ?? '')) return false;
  return !((after === ',' || after === '.') && /\d/.test(text[end + 1] ?? ''));
}

function findAll(text: string, forms: string[], from: number, to: number): Span[] {
  const spans: Span[] = [];
  for (const form of new Set(forms)) {
    for (let i = text.indexOf(form, from); i >= 0 && i + form.length <= to; i = text.indexOf(form, i + 1)) {
      if (isWhole(text, i, i + form.length)) spans.push({ start: i, end: i + form.length });
    }
  }
  return spans.sort((a, b) => a.start - b.start || b.end - a.end);
}

/** 這些字後面的數字才是那個欄位；同一個數字出現兩次時，用它挑對位置。 */
const LABEL: Partial<Record<HeadKey, RegExp>> = {
  subtotal: /銷售額|小計|未稅|Subtotal/,
  tax: /營業稅|稅額|稅 |VAT/,
  total: /總計|總額|合計 (?!.*\/)|Total/,
};

/** 明細第 i 列在原文的範圍：從它的品名開始，到下一列的品名之前。 */
function lineRange(text: string, fields: FieldSet, index: number): [number, number] {
  const starts = fields.lines.map((l) => text.indexOf(halfWidth(l.name)));
  const start = starts[index];
  if (start === undefined || start < 0) return [0, text.length];
  const next = starts.filter((s) => s > start).sort((a, b) => a - b)[0];
  return [start, next ?? text.length];
}

/** 這個欄位的值寫在原文的哪裡；找不到就是 null。 */
export function locate(original: string, fields: FieldSet, path: FieldPath): Span | null {
  const value = getField(fields, path);
  if (value === null || value === '') return null;
  const text = halfWidth(original);
  const p = parsePath(path);
  const forms = writings(path, typeof value === 'string' ? halfWidth(value) : value);
  if ('line' in p) {
    const [from, to] = lineRange(text, fields, p.line);
    const name = halfWidth(fields.lines[p.line].name);
    // 品名裡可能也有數字，數量和金額要從品名後面開始找
    const spans = findAll(text, forms, p.key === 'name' ? from : from + (text.startsWith(name, from) ? name.length : 0), to);
    if (p.key === 'amount') {
      const qty = locate(original, fields, `lines.${p.line}.price`);
      return spans.find((s) => !qty || s.start >= qty.end) ?? null;
    }
    if (p.key === 'price') {
      const qty = locate(original, fields, `lines.${p.line}.qty`);
      return spans.find((s) => !qty || s.start >= qty.end) ?? null;
    }
    return spans[0] ?? null;
  }
  const spans = findAll(text, forms, 0, text.length);
  const label = LABEL[p.head];
  if (!label) return spans[0] ?? null;
  // 從標籤往後找最近的一個；標籤都對不到就取最後一個（合計寫在下面）
  const hits = [...text.matchAll(new RegExp(label.source, 'g'))].map((m) => m.index + m[0].length);
  for (const from of hits) {
    const near = spans.find((s) => s.start >= from && s.start - from < 60 && !/\n/.test(text.slice(from, s.start)));
    if (near) return near;
  }
  return spans.at(-1) ?? null;
}

const REQUIRED: HeadKey[] = ['invoiceNo', 'date', 'sellerTaxId', 'buyerTaxId', 'subtotal', 'tax', 'total'];
const LINE_KEYS: LineKey[] = ['name', 'qty', 'price', 'amount'];

export function allPaths(fields: FieldSet): FieldPath[] {
  return [
    ...(Object.keys(HEAD_NAME) as HeadKey[]),
    ...fields.lines.flatMap((_, i) => (Object.keys(LINE_NAME) as LineKey[]).map((k) => `lines.${i}.${k}` as const)),
  ];
}

/** 讀取結果有哪些地方要請人看。空陣列代表可以往下走。 */
export function checkFields(original: string, fields: FieldSet, ownTaxId: string): Flag[] {
  const flags: Flag[] = [];
  const add = (path: FieldPath, code: Flag['code'], text: string) => flags.push({ path, code, text });

  for (const key of REQUIRED) if (fields[key] === null) add(key, 'missing', `${HEAD_NAME[key]}沒有讀到`);
  const inText: FieldPath[] = [
    ...(Object.keys(HEAD_NAME) as HeadKey[]).filter((k) => fields[k] !== null),
    ...fields.lines.flatMap((_, i) => LINE_KEYS.map((k) => `lines.${i}.${k}` as const)),
  ];
  for (const path of inText) {
    if (!locate(original, fields, path)) add(path, 'not-in-text', `${pathName(path)}「${getField(fields, path)}」在原文裡找不到`);
  }
  fields.lines.forEach((l, i) => {
    const expected = Math.round(l.qty * l.price);
    if (Math.abs(expected - l.amount) > 1)
      add(
        `lines.${i}.amount`,
        'line-math',
        `第 ${i + 1} 列：${l.qty} × ${l.price} 應該是 ${expected.toLocaleString('en-US')}，讀到的是 ${l.amount.toLocaleString('en-US')}`,
      );
  });
  const sum = fields.lines.reduce((n, l) => n + l.amount, 0);
  if (fields.subtotal !== null && Math.abs(sum - fields.subtotal) > 1)
    add('subtotal', 'sum', `各列金額加起來是 ${sum.toLocaleString('en-US')}，銷售額是 ${fields.subtotal.toLocaleString('en-US')}`);
  if (fields.subtotal !== null && fields.tax !== null && fields.total !== null && Math.abs(fields.subtotal + fields.tax - fields.total) > 1)
    add('total', 'total', `銷售額加稅是 ${(fields.subtotal + fields.tax).toLocaleString('en-US')}，總計是 ${fields.total.toLocaleString('en-US')}`);
  if (fields.sellerTaxId === ownTaxId) add('sellerTaxId', 'own-tax-id', '賣方統編讀成我們自己的統編，買賣方可能讀反了');
  return flags;
}
