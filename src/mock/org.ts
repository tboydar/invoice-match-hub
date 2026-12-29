// 虛構的公司、供應商與人員。
// 公司名用少見的字組成；統編全部故意取成「檢查碼不合規則」的號碼，不可能屬於任何真實公司（tests/unit/data.test.ts）。

import type { Person, Supplier } from '../core/types';

export const ORG = { name: '稜澗機電', full: '稜澗機電股份有限公司', product: '發票對帳台', taxId: '25338761' };

export const PEOPLE: Person[] = [
  { id: 'P01', name: '闕沐恬', title: '財務部 應付會計', role: 'ap' },
  { id: 'P02', name: '麥澍昀', title: '採購部 採購專員', role: 'buyer' },
  { id: 'P03', name: '鄢序安', title: '倉儲部 收料組長', role: 'wh' },
  { id: 'P04', name: '蒲若棠', title: '財務部 會計主管', role: 'lead' },
  { id: 'P05', name: '郟以寧', title: '資訊部 流程管理員', role: 'admin' },
  { id: 'P06', name: '暨書硯', title: '稽核室 稽核員', role: 'audit' },
];

export const SUPPLIERS: Supplier[] = [
  {
    id: 'S01',
    name: '穗礫軸承有限公司',
    short: '穗礫軸承',
    taxId: '32382199',
    layout: 'table',
    items: [
      { sku: 'BR-6204', name: '深溝滾珠軸承 6204', unit: '個', price: 68, lot: [60, 240] },
      { sku: 'BR-6305', name: '深溝滾珠軸承 6305', unit: '個', price: 112, lot: [40, 160] },
      { sku: 'BR-LM20', name: '直線軸承 LM20', unit: '個', price: 95, lot: [30, 120] },
    ],
  },
  {
    id: 'S02',
    name: '翎渠包材股份有限公司',
    short: '翎渠包材',
    taxId: '63740727',
    layout: 'roc',
    items: [
      { sku: 'PK-C450', name: '五層瓦楞紙箱 45×35×30', unit: '個', price: 38.5, lot: [200, 800] },
      { sku: 'PK-F120', name: '緩衝氣泡布 120cm', unit: '卷', price: 420, lot: [6, 24] },
      { sku: 'PK-T048', name: '封箱膠帶 48mm', unit: '卷', price: 24, lot: [60, 240] },
    ],
  },
  {
    id: 'S03',
    name: '淞杼電線電纜有限公司',
    short: '淞杼電線',
    taxId: '54757532',
    layout: 'table',
    items: [
      { sku: 'CB-RV125', name: '控制電纜 RVV 1.25', unit: '米', price: 26.8, lot: [300, 900] },
      { sku: 'CB-PL04', name: '航空插頭 4P', unit: '組', price: 85, lot: [40, 120] },
    ],
  },
  {
    id: 'S04',
    name: '瀠垣五金行有限公司',
    short: '瀠垣五金',
    taxId: '61628163',
    layout: 'list',
    items: [
      { sku: 'HW-M0620', name: '內六角螺絲 M6×20', unit: '支', price: 1.85, lot: [2000, 6000] },
      { sku: 'HW-BK90', name: '鍍鋅角鐵 90', unit: '支', price: 46, lot: [50, 200] },
    ],
  },
  {
    id: 'S05',
    name: '岫燧化工股份有限公司',
    short: '岫燧化工',
    taxId: '18024643',
    layout: 'list',
    items: [
      { sku: 'CH-AL20', name: '鋁材清洗劑 20L', unit: '桶', price: 1180, lot: [6, 20] },
      { sku: 'CH-LB05', name: '導軌潤滑脂 5kg', unit: '桶', price: 860, lot: [6, 18] },
    ],
  },
  {
    id: 'S06',
    name: '鳶芯感測有限公司',
    short: '鳶芯感測',
    nameEn: 'YUANSYN SENSING LTD.',
    taxId: '48829364',
    layout: 'english',
    items: [
      { sku: 'SN-PX12', name: '接近開關 PX-12', nameEn: 'Proximity sensor PX-12', unit: 'PCS', price: 345, lot: [20, 80] },
      { sku: 'SN-LC50', name: '荷重元 50kg', nameEn: 'Load cell 50 kg', unit: 'PCS', price: 1950, lot: [6, 20] },
    ],
  },
];

/** 不在主檔裡的賣方：用來示範「付款對象和採購單不同」。 */
export const STRANGER = { name: '穗礫國際貿易有限公司', taxId: '45120191' };
