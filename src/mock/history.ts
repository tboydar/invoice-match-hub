import { addDays, at, weekday } from '../core/date';
import { renderDocument } from './documents';
import type { InvoiceSeed, OrderSeed } from './inbox';
import { invoiceLines, poLines, printed, supplierOf } from './inbox';
import { SUPPLIERS } from './org';
import { DEFAULT_SEED, forkRng } from './rng';

// 十二月已經處理完的發票。內容用固定種子產生，再交給和畫面同一套流程（core/flow.ts）跑一遍，
// 所以過去的統計、處理紀錄和今天的發票用的是同樣的規則，不會對不上。

/** 這張發票後來怎麼結束的。 */
export type Story = 'clean' | 'price-ok' | 'price-pay' | 'price-partial' | 'qty-partial' | 'return' | 'misread';

export interface PastCase {
  order: OrderSeed;
  invoice: InvoiceSeed;
  story: Story;
}

const STORIES: Story[] = [
  'clean',
  'clean',
  'price-pay',
  'clean',
  'clean',
  'misread',
  'clean',
  'qty-partial',
  'clean',
  'price-ok',
  'clean',
  'clean',
  'price-partial',
  'clean',
  'return',
  'clean',
  'clean',
  'misread',
  'clean',
  'qty-partial',
  'clean',
  'clean',
];

const pad = (n: number, w = 3) => String(n).padStart(w, '0');
const workday = (day: string): string => (weekday(day) === 0 || weekday(day) === 6 ? workday(addDays(day, 1)) : day);

export function buildPast(): PastCase[] {
  const rng = forkRng(DEFAULT_SEED, 'past');
  return STORIES.map((story, i) => {
    const supplier = SUPPLIERS[(i * 5 + rng.int(0, 1)) % SUPPLIERS.length];
    const items = [...supplier.items].sort(() => rng.next() - 0.5).slice(0, story === 'clean' ? rng.int(1, 2) : 1);
    const qty = items.map((it) => Math.round(rng.int(it.lot[0], it.lot[1]) / 10) * 10 || it.lot[0]);
    const received = workday(addDays('2026-12-01', Math.floor((i * 22) / STORIES.length)));
    const rejected = story === 'qty-partial' ? Math.max(1, Math.round(qty[0] * 0.05)) : 0;
    // 超過 1% 就要人看；price-ok 控制在 1% 以內
    const up = story === 'price-ok' ? 1.005 : story.startsWith('price') || story === 'return' ? 1.04 : 1;
    const lines = poLines(
      supplierOf(supplier.id),
      items.map((it, k) => [it.sku, qty[k]]),
    );
    const billed = invoiceLines(
      supplier,
      items.map((it, k) => [it.sku, qty[k], Math.round(it.price * (k === 0 ? up : 1) * 100) / 100]),
    );
    const poId = `PO-2611-${pad(60 + i)}`;
    const doc = printed(supplier, `ZZ1046${pad(1000 + i * 137, 4)}`, addDays(received, -1), poId, billed);
    const id = `IV-2612-${pad(i < 6 ? i + 1 : i < 17 ? i + 2 : i + 3)}`;
    return {
      story,
      order: {
        id: poId,
        supplierId: supplier.id,
        date: addDays(received, -14),
        lines,
        receipts: [
          {
            id: `GR-2611-${pad(70 + i)}`,
            date: addDays(received, -2),
            lines: lines.map((l, k) => ({ no: l.no, accepted: l.qty - (k === 0 ? rejected : 0), rejected: k === 0 ? rejected : 0 })),
          },
        ],
      },
      invoice: {
        id,
        receivedAt: at(received, `${pad(9 + (i % 3), 2)}:${pad(rng.int(5, 55), 2)}`),
        supplierId: supplier.id,
        printed: doc,
        text: renderDocument(supplier.layout, doc, supplier),
        // 常見的讀錯：少讀一位數
        misread: story === 'misread' ? (f) => ({ ...f, total: Math.floor((f.total ?? 0) / 10) }) : undefined,
      },
    };
  });
}

/** 過去每一種情況，人當時寫下的理由。 */
export const PAST_NOTE: Record<Exclude<Story, 'clean' | 'price-ok' | 'misread'>, string> = {
  'price-pay': '採購確認供應商已通知調價，照發票付',
  'price-partial': '調價沒有事先通知，照採購單單價付，請供應商開折讓',
  'qty-partial': '驗收有退貨，只付合格的數量',
  return: '單價沒有依據，退回請供應商重開',
};
