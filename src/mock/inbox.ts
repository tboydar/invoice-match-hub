import type { FieldLine, FieldSet } from '../core/fields';
import type { PoLine, Supplier } from '../core/types';
import { type Printed, renderDocument } from './documents';
import { ORG, STRANGER, SUPPLIERS } from './org';

// 今天收到的發票，以及和它們有關的採購單與驗收單。
// 每一張各自示範一種情況，內容全部寫在這裡；worker/ 裡的小程式也讀這個檔案，
// 所以網頁只要送出發票編號，不用（也不能）送任何文字給模型。

export interface OrderSeed {
  id: string;
  supplierId: string;
  date: string;
  lines: PoLine[];
  receipts: { id: string; date: string; lines: { no: number; accepted: number; rejected: number }[] }[];
}

export interface InvoiceSeed {
  id: string;
  receivedAt: string;
  supplierId: string;
  printed: Printed;
  text: string;
  /** 模擬讀取會讀錯的地方；沒有就是全部讀對。 */
  misread?: (fields: FieldSet) => FieldSet;
}

export const supplierOf = (id: string): Supplier => {
  const found = SUPPLIERS.find((s) => s.id === id);
  if (!found) throw new Error(`沒有這家供應商：${id}`);
  return found;
};

/** [料號, 數量, 單價（不寫就用主檔的價格）] */
type Row = [sku: string, qty: number, price?: number];

export function poLines(supplier: Supplier, rows: Row[]): PoLine[] {
  return rows.map(([sku, qty, price], i) => {
    const item = supplier.items.find((it) => it.sku === sku);
    if (!item) throw new Error(`${supplier.short} 沒有 ${sku}`);
    return { no: i + 1, sku, name: item.name, unit: item.unit, qty, price: price ?? item.price };
  });
}

export function invoiceLines(supplier: Supplier, rows: Row[]): FieldLine[] {
  return poLines(supplier, rows).map((l) => {
    const item = supplier.items.find((it) => it.sku === l.sku);
    return { name: `${l.sku} ${item?.nameEn ?? l.name}`, qty: l.qty, unit: l.unit, price: l.price, amount: Math.round(l.qty * l.price) };
  });
}

export function printed(supplier: Pick<Supplier, 'taxId'>, invoiceNo: string, date: string, poNo: string | null, lines: FieldLine[], taxOff = 0): Printed {
  const subtotal = lines.reduce((n, l) => n + l.amount, 0);
  const tax = Math.round(subtotal * 0.05) + taxOff;
  return { invoiceNo, date, sellerTaxId: supplier.taxId, buyerTaxId: ORG.taxId, poNo, lines, subtotal, tax, total: subtotal + tax };
}

const order = (
  id: string,
  supplierId: string,
  date: string,
  rows: Row[],
  receipts: [id: string, date: string, qty: [accepted: number, rejected?: number][]][],
): OrderSeed => ({
  id,
  supplierId,
  date,
  lines: poLines(supplierOf(supplierId), rows),
  receipts: receipts.map(([gr, day, qty]) => ({ id: gr, date: day, lines: qty.map(([accepted, rejected = 0], i) => ({ no: i + 1, accepted, rejected })) })),
});

export const ORDERS: OrderSeed[] = [
  // 之前已經付過款的兩張，今天會再被用到
  order(
    'PO-2611-088',
    'S02',
    '2026-11-30',
    [
      ['PK-F120', 18],
      ['PK-T048', 144],
    ],
    [['GR-2612-006', '2026-12-04', [[18], [144]]]],
  ),
  order(
    'PO-2612-021',
    'S03',
    '2026-12-08',
    [['CB-RV125', 900]],
    [
      ['GR-2612-024', '2026-12-15', [[500]]],
      ['GR-2612-041', '2026-12-24', [[400]]],
    ],
  ),
  // 今天的發票對應的採購單
  order(
    'PO-2612-031',
    'S01',
    '2026-12-14',
    [
      ['BR-6204', 120],
      ['BR-6305', 60],
    ],
    [['GR-2612-036', '2026-12-22', [[120], [60]]]],
  ),
  order(
    'PO-2612-032',
    'S02',
    '2026-12-14',
    [
      ['PK-C450', 400],
      ['PK-T048', 120],
    ],
    [['GR-2612-037', '2026-12-22', [[400], [120]]]],
  ),
  order(
    'PO-2612-033',
    'S03',
    '2026-12-15',
    [
      ['CB-RV125', 600],
      ['CB-PL04', 60],
    ],
    [['GR-2612-038', '2026-12-23', [[600], [60]]]],
  ),
  order('PO-2612-034', 'S05', '2026-12-15', [['CH-LB05', 12]], [['GR-2612-039', '2026-12-23', [[10, 2]]]]),
  order(
    'PO-2612-035',
    'S04',
    '2026-12-16',
    [
      ['HW-BK90', 150],
      ['HW-M0620', 3000],
    ],
    [],
  ),
  order('PO-2612-036', 'S01', '2026-12-16', [['BR-LM20', 80]], [['GR-2612-040', '2026-12-23', [[80]]]]),
  order('PO-2612-037', 'S06', '2026-12-16', [['SN-LC50', 16]], [['GR-2612-042', '2026-12-24', [[16]]]]),
  order('PO-2612-038', 'S04', '2026-12-17', [['HW-BK90', 90]], [['GR-2612-043', '2026-12-24', [[90]]]]),
  order('PO-2612-039', 'S06', '2026-12-17', [['SN-PX12', 37]], [['GR-2612-044', '2026-12-24', [[37]]]]),
  order('PO-2612-040', 'S05', '2026-12-18', [['CH-AL20', 10]], [['GR-2612-045', '2026-12-25', [[10]]]]),
  order('PO-2612-041', 'S01', '2026-12-18', [['BR-6204', 50]], [['GR-2612-046', '2026-12-25', [[50]]]]),
  // 還沒到貨，也還沒有發票
  order('PO-2612-044', 'S02', '2026-12-22', [['PK-C450', 600]], []),
  order('PO-2612-045', 'S03', '2026-12-23', [['CB-PL04', 80]], []),
  order(
    'PO-2612-046',
    'S01',
    '2026-12-24',
    [
      ['BR-6305', 90],
      ['BR-LM20', 40],
    ],
    [],
  ),
];

function seed(
  id: string,
  time: string,
  supplierId: string,
  doc: Printed,
  extra: { seller?: Pick<Supplier, 'name' | 'nameEn'>; misread?: InvoiceSeed['misread'] } = {},
): InvoiceSeed {
  const supplier = supplierOf(supplierId);
  return { id, receivedAt: time, supplierId, printed: doc, text: renderDocument(supplier.layout, doc, extra.seller ?? supplier), misread: extra.misread };
}
const today = (hhmm: string) => `2026-12-28T${hhmm}:00+08:00`;
const doc = (supplierId: string, no: string, date: string, poNo: string | null, rows: Row[], more: FieldLine[] = [], taxOff = 0): Printed => {
  const supplier = supplierOf(supplierId);
  return printed(supplier, no, date, poNo, [...invoiceLines(supplier, rows), ...more], taxOff);
};

const RESENT = doc('S02', 'ZZ10471902', '2026-12-04', 'PO-2611-088', [
  ['PK-F120', 18],
  ['PK-T048', 144],
]);

/** 之前已經處理完的兩張：一張今天會被重寄，一張是分批交貨的第一批。 */
export const PAID_BEFORE: InvoiceSeed[] = [
  seed('IV-2612-007', '2026-12-07T10:12:00+08:00', 'S02', RESENT),
  seed('IV-2612-019', '2026-12-17T09:41:00+08:00', 'S03', doc('S03', 'ZZ10476618', '2026-12-16', 'PO-2612-021', [['CB-RV125', 500]])),
];

export const INBOX: InvoiceSeed[] = [
  seed(
    'IV-2612-041',
    today('08:32'),
    'S01',
    doc('S01', 'ZZ10482231', '2026-12-24', 'PO-2612-031', [
      ['BR-6204', 120],
      ['BR-6305', 60],
    ]),
  ),
  seed(
    'IV-2612-042',
    today('08:32'),
    'S02',
    doc('S02', 'ZZ10482240', '2026-12-24', 'PO-2612-032', [
      ['PK-C450', 400],
      ['PK-T048', 120],
    ]),
  ),
  // 單價比採購單高 3.5%
  seed(
    'IV-2612-043',
    today('08:35'),
    'S03',
    doc('S03', 'ZZ10482306', '2026-12-24', 'PO-2612-033', [
      ['CB-RV125', 600, 27.75],
      ['CB-PL04', 60],
    ]),
  ),
  // 驗收退了 2 桶，發票照 12 桶開
  seed('IV-2612-044', today('08:38'), 'S05', doc('S05', 'ZZ10482355', '2026-12-24', 'PO-2612-034', [['CH-LB05', 12]])),
  // 發票先到，貨還沒驗收
  seed(
    'IV-2612-045',
    today('08:41'),
    'S04',
    doc('S04', 'ZZ10482410', '2026-12-25', 'PO-2612-035', [
      ['HW-BK90', 150],
      ['HW-M0620', 3000],
    ]),
  ),
  // 模擬讀取把 7,600 讀成 1,600
  seed('IV-2612-046', today('08:44'), 'S01', doc('S01', 'ZZ10482477', '2026-12-25', 'PO-2612-036', [['BR-LM20', 80]]), {
    misread: (f) => ({ ...f, lines: f.lines.map((l, i) => (i === 0 ? { ...l, amount: 1600 } : l)) }),
  }),
  // 單價差很多，超過應付會計能決定的金額
  seed('IV-2612-047', today('08:47'), 'S06', doc('S06', 'ZZ10482519', '2026-12-25', 'PO-2612-037', [['SN-LC50', 16, 2280]])),
  // 供應商重寄了 12 月初那一張
  seed('IV-2612-048', today('08:52'), 'S02', RESENT),
  // 發票上沒寫採購單號
  seed('IV-2612-049', today('08:55'), 'S04', doc('S04', 'ZZ10482563', '2026-12-25', null, [['HW-BK90', 90]])),
  // 供應商的營業稅進位方式不同，差 1 元
  seed('IV-2612-050', today('09:01'), 'S06', doc('S06', 'ZZ10482588', '2026-12-25', 'PO-2612-039', [['SN-PX12', 37]], [], 1)),
  // 分批交貨的第二批
  seed('IV-2612-051', today('09:06'), 'S03', doc('S03', 'ZZ10482602', '2026-12-25', 'PO-2612-021', [['CB-RV125', 400]])),
  // 多了一列採購單上沒有的運費
  seed(
    'IV-2612-052',
    today('09:12'),
    'S05',
    doc('S05', 'ZZ10482640', '2026-12-26', 'PO-2612-040', [['CH-AL20', 10]], [{ name: '運費', qty: 1, unit: '式', price: 800, amount: 800 }]),
  ),
  // 開發票的公司不是採購單上的供應商
  seed(
    'IV-2612-053',
    today('09:18'),
    'S01',
    { ...doc('S01', 'ZZ10482671', '2026-12-26', 'PO-2612-041', [['BR-6204', 50]]), sellerTaxId: STRANGER.taxId },
    { seller: STRANGER },
  ),
];

/** Worker 用：編號 → 那張發票的純文字。查不到的編號一律拒絕。 */
export const INBOX_TEXT: ReadonlyMap<string, string> = new Map(INBOX.map((s) => [s.id, s.text]));
