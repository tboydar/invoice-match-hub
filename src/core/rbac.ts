import type { RoleId } from './types';

// 角色、權限與職責分離規則。權限矩陣在「權限」頁可以改，這裡是預設值與不能違反的限制。

export const ROLES: RoleId[] = ['ap', 'buyer', 'wh', 'lead', 'admin', 'audit'];
export const ROLE_NAME: Record<RoleId, string> = {
  ap: '應付會計',
  buyer: '採購',
  wh: '倉管',
  lead: '會計主管',
  admin: '流程管理員',
  audit: '稽核',
};

export const PERM_NAME = {
  'page.overview': '看總覽',
  'page.invoices': '看發票',
  'page.orders': '看採購與驗收',
  'page.rules': '看比對規則',
  'page.log': '看處理紀錄',
  'page.rbac': '看權限',
  'page.about': '看關於',
  'amount.view': '看單價與金額',
  'invoice.process': '讀取、更正欄位、登打',
  'invoice.decide': '判斷差異',
  'invoice.approve': '核准超過上限的差異',
  'po.reply': '回覆單價與採購單的問題',
  'receipt.add': '登錄驗收',
  'rules.edit': '修改比對規則',
  'log.export': '匯出處理紀錄',
  'rbac.edit': '修改權限',
} as const;
export type Perm = keyof typeof PERM_NAME;
export const PERMS = Object.keys(PERM_NAME) as Perm[];

export const PERM_GROUPS: { name: string; perms: Perm[] }[] = [
  { name: '頁面', perms: PERMS.filter((p) => p.startsWith('page.')) },
  { name: '資料', perms: ['amount.view', 'log.export'] },
  { name: '動作', perms: ['invoice.process', 'invoice.decide', 'invoice.approve', 'po.reply', 'receipt.add'] },
  { name: '設定', perms: ['rules.edit', 'rbac.edit'] },
];

const ALL_PAGES = PERM_GROUPS[0].perms;

export const DEFAULT_MATRIX: Record<RoleId, Perm[]> = {
  ap: [...ALL_PAGES, 'amount.view', 'invoice.process', 'invoice.decide'],
  buyer: ['page.overview', 'page.invoices', 'page.orders', 'page.about', 'amount.view', 'po.reply'],
  wh: ['page.overview', 'page.orders', 'page.about', 'receipt.add'],
  lead: [...ALL_PAGES, 'amount.view', 'log.export', 'invoice.approve'],
  admin: ['page.overview', 'page.rules', 'page.log', 'page.rbac', 'page.about', 'amount.view', 'rules.edit', 'rbac.edit'],
  audit: [...ALL_PAGES, 'amount.view', 'log.export'],
};

/** 同一個角色不能同時有的兩項權限，以及為什麼。 */
export const CONFLICTS: { pair: [Perm, Perm]; why: string }[] = [
  { pair: ['invoice.decide', 'invoice.approve'], why: '送核准的人不能自己核准' },
  { pair: ['po.reply', 'invoice.approve'], why: '下單的人不能核准自己那張採購單的價差' },
  { pair: ['receipt.add', 'invoice.decide'], why: '登錄驗收的人不能決定付款' },
  { pair: ['receipt.add', 'invoice.approve'], why: '登錄驗收的人不能核准付款' },
  { pair: ['receipt.add', 'po.reply'], why: '下單和驗收要由不同的人做' },
  { pair: ['rules.edit', 'invoice.decide'], why: '改規則的人不能用自己改的規則放行發票' },
  { pair: ['rules.edit', 'invoice.approve'], why: '改規則的人不能用自己改的規則放行發票' },
  { pair: ['rbac.edit', 'invoice.decide'], why: '能給自己權限的人不能決定付款' },
  { pair: ['rbac.edit', 'invoice.approve'], why: '能給自己權限的人不能核准付款' },
];

/** 要用這一項，得先有另一項：看不到那一頁就做不了那一頁的動作；發票和紀錄裡本來就寫著金額。 */
export const NEEDS: Partial<Record<Perm, Perm>> = {
  'page.invoices': 'amount.view',
  'page.log': 'amount.view',
  'invoice.process': 'page.invoices',
  'invoice.decide': 'page.invoices',
  'invoice.approve': 'page.invoices',
  'po.reply': 'page.invoices',
  'receipt.add': 'page.orders',
  'rules.edit': 'page.rules',
  'log.export': 'page.log',
  'rbac.edit': 'page.rbac',
};

/** 拿掉就會有人進不來，或沒有人能改回來，所以固定保留。 */
export function isLocked(role: RoleId, perm: Perm): boolean {
  return perm === 'page.overview' || perm === 'page.about' || (role === 'admin' && (perm === 'rbac.edit' || perm === 'page.rbac'));
}
