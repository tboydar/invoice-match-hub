import type { FieldSet } from '../core/fields';
import type { LayoutId, Supplier } from '../core/types';
import { ORG } from './org';

// 把一張虛構發票寫成純文字，就像掃描辨識（OCR）之後得到的樣子。
// 四種供應商版面，日期、數字寫法與欄位名稱都不同；讀取要面對的就是這種不整齊。
// 每一張都印著「虛構樣本」，不是統一發票的格式，也不能拿去用。

const isWide = (ch: string) => /[\u1100-\u115f\u2e80-\u9fff\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe4f\uff01-\uff60\uffe0-\uffe6]/.test(ch);
/** 顯示寬度：全形字算 2。 */
const width = (text: string) => [...text].reduce((n, ch) => n + (isWide(ch) ? 2 : 1), 0);
const left = (text: string, w: number) => text + ' '.repeat(Math.max(0, w - width(text)));
const right = (text: string, w: number) => ' '.repeat(Math.max(0, w - width(text))) + text;

const int = (n: number) => n.toLocaleString('en-US');
const price2 = (n: number) => n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const dashed = (no: string) => `${no.slice(0, 2)}-${no.slice(2)}`;
/** 半形英數與常用標點換成全形。 */
const wide = (text: string) => text.replace(/[!-~]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) + 0xfee0));

const EN_MONTH = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 印在紙上的內容：一定有值，除了採購單號可能沒寫。 */
export type Printed = FieldSet & { invoiceNo: string; date: string; sellerTaxId: string; buyerTaxId: string; subtotal: number; tax: number; total: number };

type Render = (doc: Printed, seller: Pick<Supplier, 'name' | 'nameEn'>) => string[];

const table: Render = (d, seller) => {
  const rule = '-'.repeat(70);
  const row = (cells: string[]) => left(cells[0], 34) + right(cells[1], 8) + right(cells[2], 6) + right(cells[3], 10) + right(cells[4], 12);
  const sum = (label: string, n: number) => right(label, 58) + right(int(n), 12);
  return [
    `${left(seller.name, 46)}發票（虛構樣本）`,
    `統一編號 ${d.sellerTaxId}`,
    '',
    `${left(`發票號碼 ${dashed(d.invoiceNo)}`, 46)}開立日期 ${d.date.replaceAll('-', '/')}`,
    `${left(`買受人 ${ORG.full}`, 46)}統一編號 ${d.buyerTaxId}`,
    `採購單號 ${d.poNo ?? ''}`,
    rule,
    row(['品名', '數量', '單位', '單價', '金額']),
    ...d.lines.map((l) => row([l.name, int(l.qty), l.unit, price2(l.price), int(l.amount)])),
    rule,
    sum('銷售額合計', d.subtotal),
    sum('營業稅 5%', d.tax),
    sum('總計', d.total),
  ];
};

const roc: Render = (d, seller) => {
  const [y, m, day] = d.date.split('-').map(Number);
  return [
    `${seller.name}　發票（虛構樣本）`,
    `發票號碼：${wide(d.invoiceNo)}`,
    `日期：中華民國${wide(String(y - 1911))}年${wide(String(m))}月${wide(String(day))}日`,
    `賣方統一編號：${wide(d.sellerTaxId)}`,
    `買方：${ORG.full}`,
    `買方統一編號：${wide(d.buyerTaxId)}`,
    `貴公司採購案號：${d.poNo ? wide(d.poNo) : '未提供'}`,
    '',
    ...d.lines.flatMap((l, i) => [
      `項次${wide(String(i + 1))}　${l.name}`,
      `　　數量${wide(int(l.qty))}${l.unit}　單價${wide(String(l.price))}元　計${wide(int(l.amount))}元`,
    ]),
    '',
    `合計（未稅）　${wide(int(d.subtotal))}元`,
    `營業稅額　　　${wide(int(d.tax))}元`,
    `應付總額　　　${wide(int(d.total))}元`,
  ];
};

const list: Render = (d, seller) => {
  const [y, m, day] = d.date.split('-');
  return [
    `${seller.name}  請款發票（虛構樣本）`,
    `No. ${d.invoiceNo}    ${Number(y) - 1911}.${m}.${day}`,
    `賣方統編:${d.sellerTaxId}   買方統編:${d.buyerTaxId}`,
    `客戶:${ORG.full}`,
    d.poNo ? `訂單:${d.poNo}` : '訂單:如出貨單',
    '',
    ...d.lines.flatMap((l, i) => [`${i + 1}) ${l.name}`, `   ${int(l.qty)} ${l.unit} @ ${l.price} = ${int(l.amount)}`]),
    '',
    `小計 ${int(d.subtotal)} / 稅 ${int(d.tax)} / 合計 ${int(d.total)}`,
  ];
};

const english: Render = (d, seller) => {
  const [y, m, day] = d.date.split('-').map(Number);
  const row = (cells: string[]) => left(cells[0], 34) + right(cells[1], 6) + right(cells[2], 7) + right(cells[3], 11) + right(cells[4], 12);
  const sum = (label: string, n: number) => right(label, 58) + right(int(n), 12);
  return [
    `${seller.nameEn ?? seller.name}`,
    `${seller.name}`,
    'INVOICE (fictional sample)',
    '',
    `${left(`Invoice No. ${dashed(d.invoiceNo)}`, 40)}Date ${day} ${EN_MONTH[m - 1]} ${y}`,
    `${left(`Seller Tax ID ${d.sellerTaxId}`, 40)}Your PO ${d.poNo ?? '-'}`,
    `Bill to ${ORG.full} (Tax ID ${d.buyerTaxId})`,
    '',
    row(['Description', 'Qty', 'Unit', 'Unit price', 'Amount']),
    ...d.lines.map((l) => row([l.name, int(l.qty), l.unit, price2(l.price), int(l.amount)])),
    '',
    sum('Subtotal', d.subtotal),
    sum('VAT 5%', d.tax),
    sum('Total TWD', d.total),
  ];
};

const RENDER: Record<LayoutId, Render> = { table, roc, list, english };

export const renderDocument = (layout: LayoutId, doc: Printed, seller: Pick<Supplier, 'name' | 'nameEn'>): string => RENDER[layout](doc, seller).join('\n');
