import type { FieldSet } from './fields';
import type { PostedCell } from './types';

// 模擬的 ERP 畫面：會計憑證輸入。這裡沒有連到任何 ERP，也沒有使用 RPA 工具；
// 示範的是「由程式照著畫面的格式一格一格填，存檔後讀回來再核對一次」這個步驟。
//
// ERP 畫面有自己的格式：日期是民國七碼、金額不能有逗號、摘要最多 20 個字。
// 所以要先轉成畫面的寫法，存檔後讀回來，再轉回原本的寫法比對，才知道有沒有填錯格子或被截掉。

interface Cell {
  label: string;
  source: (f: FieldSet) => string | null;
  /** 寫進畫面的字。 */
  type: (value: string) => string;
  /** 從畫面讀回來之後，轉回原本的寫法。 */
  back: (shown: string) => string;
}

const same = (s: string) => s;
const rocDate = (iso: string) => {
  const [y, m, d] = iso.split('-');
  return `${String(Number(y) - 1911).padStart(3, '0')}${m}${d}`;
};
const isoDate = (roc: string) => `${Number(roc.slice(0, 3)) + 1911}-${roc.slice(3, 5)}-${roc.slice(5, 7)}`;
const plain = (value: string) => value.replaceAll(',', '');

const HEAD: Cell[] = [
  { label: '廠商統編', source: (f) => f.sellerTaxId, type: same, back: same },
  { label: '發票號碼', source: (f) => f.invoiceNo, type: same, back: same },
  { label: '發票日期', source: (f) => f.date, type: rocDate, back: isoDate },
  { label: '採購單號', source: (f) => f.poNo, type: same, back: same },
  { label: '未稅金額', source: (f) => money(f.subtotal), type: plain, back: (s) => money(Number(s)) ?? '' },
  { label: '稅額', source: (f) => money(f.tax), type: plain, back: (s) => money(Number(s)) ?? '' },
  { label: '含稅金額', source: (f) => money(f.total), type: plain, back: (s) => money(Number(s)) ?? '' },
];

function money(n: number | null): string | null {
  return n === null ? null : n.toLocaleString('en-US');
}

export const MEMO_MAX = 20;

/** 每一格要填什麼，照畫面上的順序。 */
export function screenCells(fields: FieldSet): { label: string; source: string; typed: string }[] {
  const cells = HEAD.map((c) => {
    const source = c.source(fields);
    return { label: c.label, source: source ?? '（空白）', typed: source === null ? '' : c.type(source) };
  });
  const names = fields.lines.map((l) => l.name.split(' ')[0]).join('、');
  cells.push({ label: '摘要', source: names, typed: [...names].slice(0, MEMO_MAX).join('') });
  return cells;
}

/** 存檔後讀回來逐格核對。摘要允許被截短，其他格子要完全一樣。 */
export function readBack(fields: FieldSet, saved: { label: string; typed: string }[]): PostedCell[] {
  return screenCells(fields).map(({ label, source, typed }) => {
    const shown = saved.find((s) => s.label === label)?.typed ?? '';
    const head = HEAD.find((c) => c.label === label);
    const back = shown === '' ? '（空白）' : head ? head.back(shown) : shown;
    return { label, source, typed, back, ok: label === '摘要' ? source.startsWith(back) : back === source };
  });
}
