// 一張發票要讀出哪些欄位，以及怎麼檢查「這份 JSON 的樣子對不對」。
// 網頁和 worker/ 裡的小程式共用這個檔案：模型回傳的內容，兩邊都用同一套規則驗一次。
// 這個檔案不能碰瀏覽器的東西，Worker 才能直接引用。

export interface FieldLine {
  name: string;
  qty: number;
  unit: string;
  price: number;
  amount: number;
}

export interface FieldSet {
  invoiceNo: string | null;
  /** 一律轉成西元 YYYY-MM-DD。 */
  date: string | null;
  sellerTaxId: string | null;
  buyerTaxId: string | null;
  poNo: string | null;
  lines: FieldLine[];
  subtotal: number | null;
  tax: number | null;
  total: number | null;
}

/** 單一值的欄位；明細列用 lines.0.qty 這種寫法。 */
export type HeadKey = Exclude<keyof FieldSet, 'lines'>;
export type LineKey = 'name' | 'qty' | 'unit' | 'price' | 'amount';
export type FieldPath = HeadKey | `lines.${number}.${LineKey}`;

export const HEAD_NAME: Record<HeadKey, string> = {
  invoiceNo: '發票號碼',
  date: '發票日期',
  sellerTaxId: '賣方統編',
  buyerTaxId: '買方統編',
  poNo: '採購單號',
  subtotal: '銷售額',
  tax: '營業稅',
  total: '總計',
};
export const LINE_NAME: Record<LineKey, string> = { name: '品名', qty: '數量', unit: '單位', price: '單價', amount: '金額' };

const LINE_PATH = /^lines\.(\d+)\.(name|qty|unit|price|amount)$/;

export function parsePath(path: FieldPath): { head: HeadKey } | { line: number; key: LineKey } {
  const m = LINE_PATH.exec(path);
  return m ? { line: Number(m[1]), key: m[2] as LineKey } : { head: path as HeadKey };
}

export function pathName(path: FieldPath): string {
  const p = parsePath(path);
  return 'head' in p ? HEAD_NAME[p.head] : `第 ${p.line + 1} 列${LINE_NAME[p.key]}`;
}

export function getField(fields: FieldSet, path: FieldPath): string | number | null {
  const p = parsePath(path);
  return 'head' in p ? fields[p.head] : (fields.lines[p.line]?.[p.key] ?? null);
}

const TEXT_KEYS = ['invoiceNo', 'date', 'sellerTaxId', 'buyerTaxId', 'poNo'] as const;
const isTextHead = (key: HeadKey): key is (typeof TEXT_KEYS)[number] => (TEXT_KEYS as readonly string[]).includes(key);

export const isNumberPath = (path: FieldPath): boolean => {
  const p = parsePath(path);
  return 'head' in p ? !isTextHead(p.head) : p.key === 'qty' || p.key === 'price' || p.key === 'amount';
};

/** 回傳改好的一份，不動原本的。 */
export function withField(fields: FieldSet, path: FieldPath, value: string | number | null): FieldSet {
  const next: FieldSet = { ...fields, lines: fields.lines.map((l) => ({ ...l })) };
  const p = parsePath(path);
  if ('head' in p) Object.assign(next, { [p.head]: value });
  else if (next.lines[p.line]) Object.assign(next.lines[p.line], { [p.key]: value });
  return next;
}

const LIMITS = { text: 80, lines: 20, number: 100_000_000 };

/** 模型可能把數字寫成 "1,234.5" 這種字串；轉得動就收，轉不動就當作沒有讀到。 */
function toNumber(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value.normalize('NFKC').replace(/[,\s]|NT\$|TWD/g, '') || 'x') : value;
  return typeof n === 'number' && Number.isFinite(n) && Math.abs(n) <= LIMITS.number ? n : null;
}

function toText(value: unknown): string | null {
  if (typeof value !== 'string' && typeof value !== 'number') return null;
  const text = String(value).normalize('NFKC').trim();
  return text && text.length <= LIMITS.text && text.toLowerCase() !== 'null' ? text : null;
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/** 西元、民國、24 Dec 2026 都轉成 YYYY-MM-DD；不是日期就回 null。 */
export function toIsoDate(value: unknown): string | null {
  const text = toText(value)?.replace(/^(中華)?民國/, '');
  if (!text) return null;
  const en = /^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?,?\s+(\d{4})$/.exec(text);
  const parts = en ? `${en[3]}-${MONTHS.indexOf(en[2].toLowerCase()) + 1}-${en[1]}` : text;
  const m = /^(\d{2,4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?$/.exec(parts);
  if (!m) return null;
  const year = Number(m[1]) < 1911 ? Number(m[1]) + 1911 : Number(m[1]);
  const [month, day] = [Number(m[2]), Number(m[3])];
  const made = new Date(Date.UTC(year, month - 1, day));
  return made.getUTCMonth() === month - 1 && made.getUTCDate() === day ? made.toISOString().slice(0, 10) : null;
}

/** 把使用者或模型給的值整理成該欄位的型別。 */
export function cleanValue(path: FieldPath, value: unknown): string | number | null {
  if (isNumberPath(path)) return toNumber(value);
  if (path === 'date') return toIsoDate(value);
  if (path === 'sellerTaxId' || path === 'buyerTaxId') return toText(value)?.replace(/\D/g, '') || null;
  if (path === 'invoiceNo')
    return (
      toText(value)
        ?.toUpperCase()
        .replace(/[^A-Z0-9]/g, '') || null
    );
  if (path === 'poNo') return toText(value)?.toUpperCase().replace(/\s/g, '') || null;
  return toText(value);
}

/**
 * 嚴格檢查一份外來的 JSON：不是物件、沒有明細、明細缺數字，都整份不收。
 * 不認得的欄位直接丟掉，不會跟著存進資料。
 */
export function parseFieldSet(input: unknown): FieldSet | null {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return null;
  const src = input as Record<string, unknown>;
  if (!Array.isArray(src.lines) || src.lines.length === 0 || src.lines.length > LIMITS.lines) return null;
  const lines: FieldLine[] = [];
  for (const item of src.lines) {
    if (typeof item !== 'object' || item === null) return null;
    const row = item as Record<string, unknown>;
    const [name, qty, price, amount] = [toText(row.name), toNumber(row.qty), toNumber(row.price), toNumber(row.amount)];
    if (name === null || qty === null || price === null || amount === null) return null;
    lines.push({ name, qty, unit: toText(row.unit) ?? '', price, amount });
  }
  const text = (key: HeadKey) => cleanValue(key, src[key]) as string | null;
  const number = (key: HeadKey) => cleanValue(key, src[key]) as number | null;
  return {
    invoiceNo: text('invoiceNo'),
    date: text('date'),
    sellerTaxId: text('sellerTaxId'),
    buyerTaxId: text('buyerTaxId'),
    poNo: text('poNo'),
    lines,
    subtotal: number('subtotal'),
    tax: number('tax'),
    total: number('total'),
  };
}
