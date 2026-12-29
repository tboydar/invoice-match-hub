import { fmtDate } from '../core/date';
import { addReceipt, personName } from '../core/flow';
import { acceptedQty, orderOf, settledQty, supplierById } from '../core/match';
import { currentRoute, setQuery } from '../core/router';
import { can, store } from '../core/store';
import type { Invoice, PoLine, PurchaseOrder } from '../core/types';
import { meter } from '../ui/chart';
import { $$, $maybe, html, keepPlace, num, offAll, on, type Safe, scrollToTop, setHtml, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { PageHandle } from '../ui/shell';
import { type Column, facts, invoiceLink, mark, money, pageHead, panel, price, statusMark, table } from '../ui/widgets';

// 採購與驗收：訂了多少、收了多少、已經請款多少。倉管在這裡登錄驗收，等驗收的發票會自動重新比對。

const invoicesOf = (id: string): Invoice[] => store.state.invoices.filter((i) => i.match?.poId === id);
const awaiting = (po: PurchaseOrder): Invoice[] => invoicesOf(po.id).filter((i) => i.ask?.to === 'wh' && !i.ask.reply);
const total = (po: PurchaseOrder): number => po.lines.reduce((n, l) => n + l.qty * l.price, 0);

/** 三個數字的進度：全部到齊、部分、還沒。 */
function progress(done: number, all: number, full: string, none: string): Safe {
  const said = done >= all ? mark('ok', full) : done ? mark('warn', `${num(done)} / ${num(all)}`) : mark('idle', none);
  return html`<span class="cell-bar is-left">${said}${meter(done, all)}</span>`;
}
const withMeter = (done: number, all: number): Safe => html`<span class="cell-bar">${num(done)}${meter(done, all)}</span>`;
const sum = (po: PurchaseOrder, fn: (l: PoLine) => number): number => po.lines.reduce((n, l) => n + fn(l), 0);
const ordered = (po: PurchaseOrder) => sum(po, (l) => l.qty);
const received = (po: PurchaseOrder) => sum(po, (l) => acceptedQty(store.state, po.id, l.no));
const billed = (po: PurchaseOrder) => sum(po, (l) => settledQty(store.state, po.id, l.no));

export function mount(root: HTMLElement): PageHandle {
  let route = currentRoute();
  let error = '';
  const selected = () => orderOf(store.state, route.query.get('po'));

  function list(current: PurchaseOrder | undefined): Safe {
    const { state } = store;
    // 有人在等驗收的排最前面，其餘新的在前
    const rows = [...state.orders].sort((a, b) => awaiting(b).length - awaiting(a).length || b.date.localeCompare(a.date) || b.id.localeCompare(a.id));
    const wait = (po: PurchaseOrder) => (awaiting(po).length ? mark('warn', '有發票在等驗收') : '');
    const name = (po: PurchaseOrder) => supplierById(state, po.supplierId)?.short ?? '';
    const columns: Column<PurchaseOrder>[] = current
      ? [
          {
            head: '採購單',
            cell: (p) =>
              html`<a href="#" class="row-link" data-open="${p.id}" data-fk="open:${p.id}"><span class="num">${p.id}</span><span class="sub">${name(p)}</span>${wait(p)}</a>`,
          },
        ]
      : [
          { head: '採購單', cell: (p) => html`<a href="#" class="num" data-open="${p.id}" data-fk="open:${p.id}">${p.id}</a>`, tight: true },
          { head: '日期', cell: (p) => p.date, tight: true },
          { head: '供應商', cell: name },
          { head: '品項', cell: (p) => p.lines.map((l) => l.name).join('、'), wide: true },
          ...(can('amount.view') ? [{ head: '未稅金額', cell: (p: PurchaseOrder) => money(total(p)), num: true }] : []),
          { head: '驗收', cell: (p) => html`${progress(received(p), ordered(p), '收齊', '還沒收')} ${wait(p)}` },
          { head: '請款', cell: (p) => progress(billed(p), ordered(p), '請完', '還沒請') },
        ];
    return html`<div class="list" id="list"><section class="panel">${table('採購單清單', columns, rows, '沒有採購單。', (p) => p.id === current?.id)}</section></div>`;
  }

  function receiveForm(po: PurchaseOrder): Safe {
    const open = po.lines.filter((l) => acceptedQty(store.state, po.id, l.no) < l.qty);
    if (!can('receipt.add') || !open.length) return html``;
    const waiting = awaiting(po);
    return panel(
      'receive',
      '登錄驗收',
      waiting.length ? html`${waiting.length} 張發票在等這張採購單的驗收：${waiting.map((i) => i.id).join('、')}` : '登錄後，等驗收的發票會自動重新比對',
      html`<form id="receive-form" class="panel-body"><div class="table-wrap"><table class="table is-cards"><thead><tr><th scope="col">品項</th><th scope="col" class="num">還沒收</th><th scope="col">這次合格</th><th scope="col">這次退貨</th></tr></thead>
        <tbody>${open.map((l) => {
          const left = l.qty - acceptedQty(store.state, po.id, l.no);
          return html`<tr><th scope="row" class="is-wide">${l.name}</th><td class="num is-wide" data-h="還沒收">${num(left)} ${l.unit}</td>
            <td data-h="這次合格"><input type="number" class="qty num" min="0" max="${left}" step="1" value="${left}" data-no="${l.no}" data-kind="accepted" aria-label="${l.name}合格數量"></td>
            <td data-h="這次退貨"><input type="number" class="qty num" min="0" step="1" value="0" data-no="${l.no}" data-kind="rejected" aria-label="${l.name}退貨數量"></td></tr>`;
        })}</tbody></table></div>
        ${error ? html`<p class="error" role="alert">${error}</p>` : ''}<p><button class="btn btn-primary">登錄驗收</button></p></form>`,
    );
  }

  function record(po: PurchaseOrder): Safe {
    const { state } = store;
    const supplier = supplierById(state, po.supplierId);
    const receipts = state.receipts.filter((r) => r.poId === po.id);
    const bills = invoicesOf(po.id);
    const nameOf = (no: number) => po.lines.find((l) => l.no === no)?.name ?? '';
    const lines: Column<PoLine>[] = [
      { head: '品項', cell: (l) => html`${l.name} <span class="muted num">${l.sku}</span>`, wide: true },
      { head: '訂', cell: (l) => `${num(l.qty)} ${l.unit}`, num: true },
      { head: '收（合格）', cell: (l) => withMeter(acceptedQty(state, po.id, l.no), l.qty), num: true },
      { head: '已請款', cell: (l) => withMeter(settledQty(state, po.id, l.no), l.qty), num: true },
    ];
    if (can('amount.view')) lines.splice(1, 0, { head: '單價', cell: (l) => price(l.price), num: true });
    const invoiceCols: Column<Invoice>[] = [
      { head: '發票', cell: (i) => invoiceLink(i.id), tight: true },
      { head: '狀態', cell: statusMark },
    ];
    if (can('amount.view')) invoiceCols.splice(1, 0, { head: '發票金額', cell: (i) => money(i.match?.invoiced ?? 0), num: true });
    return html`<article class="record" id="record" tabindex="-1" aria-label="${po.id}">
      <div class="record-head"><div class="record-id"><h2><span class="num">${po.id}</span> ${supplier?.short ?? ''}</h2>
        <p>${progress(received(po), ordered(po), '收齊', '還沒收')}<span class="muted">${personName(state, po.buyerId)}下單，<span class="num">${fmtDate(po.date)}</span></span></p></div></div>
      ${receiveForm(po)}
      ${panel('lines', '訂購內容', can('amount.view') ? `未稅 ${money(total(po))}` : `${po.lines.length} 項`, table('訂購內容', lines, po.lines, ''))}
      ${panel(
        'receipts',
        '驗收單',
        `${receipts.length} 張`,
        table(
          '驗收單',
          [
            { head: '驗收單', cell: (r) => html`<span class="num">${r.id}</span>`, tight: true },
            { head: '日期', cell: (r) => r.date, tight: true },
            { head: '驗收人', cell: (r) => personName(state, r.byId), tight: true },
            {
              head: '內容',
              cell: (r) => r.lines.map((l) => `${nameOf(l.no)} 合格 ${num(l.accepted)}${l.rejected ? `、退貨 ${num(l.rejected)}` : ''}`).join('；'),
              wide: true,
            },
          ],
          receipts,
          '還沒有驗收紀錄。',
        ),
      )}
      ${panel('bills', '對到這張採購單的發票', `${bills.length} 張`, table('發票', invoiceCols, bills, '還沒有發票對到這張採購單。'))}
      ${
        supplier
          ? panel(
              'supplier',
              '供應商',
              '',
              html`<div class="panel-body">${facts([
                ['名稱', supplier.name],
                ['統編（虛構）', html`<span class="num">${supplier.taxId}</span>`],
              ])}</div>`,
            )
          : ''
      }
    </article>`;
  }

  function render(): void {
    const { orders } = store.state;
    const current = selected();
    const wanted = route.query.get('po');
    const waiting = orders.filter((p) => awaiting(p).length).length;
    keepPlace('#list .table-wrap', current ? `[data-open="${current.id}"]` : null, root, () =>
      setHtml(
        root,
        html`<div class="page">${pageHead(
          '採購與驗收',
          `${orders.length} 張採購單，${orders.filter((p) => received(p) < ordered(p)).length} 張還沒收齊${waiting ? `，${waiting} 張有發票在等驗收` : ''}。`,
          current ? html`<button type="button" class="btn back" id="to-list">${icon('back', 14)}回到清單</button>` : '',
        )}${wanted && !current ? html`<p class="callout is-warn">找不到 ${wanted}。</p>` : ''}
          <div class="split ${current ? 'has-record' : ''}">${list(current)}${current ? record(current) : ''}</div></div>`,
      ),
    );
  }

  const offs = [
    on(root, 'click', '[data-open]', (e, el) => {
      e.preventDefault();
      setQuery({ po: el.dataset.open ?? null });
    }),
    on(root, 'click', '#to-list', () => setQuery({ po: null })),
    on(root, 'submit', '#receive-form', (e) => {
      e.preventDefault();
      const po = selected();
      if (!po) return;
      const inputs = $$<HTMLInputElement>('#receive-form input', root);
      const value = (no: number, kind: string) => {
        const text = inputs.find((i) => i.dataset.no === String(no) && i.dataset.kind === kind)?.value.trim();
        return text ? Number(text) : 0;
      };
      const waiting = awaiting(po).length;
      const kept = inputs.map((i) => i.value);
      error = '';
      const result = store.run((d) =>
        addReceipt(
          d,
          store.prefs.role,
          po.id,
          po.lines.map((l) => ({ no: l.no, accepted: value(l.no, 'accepted'), rejected: value(l.no, 'rejected') })),
        ),
      );
      if (result.ok) {
        toast(waiting ? `已登錄，${waiting} 張等驗收的發票重新比對過了` : '已登錄驗收');
        return;
      }
      error = result.why;
      render();
      for (const [i, input] of $$<HTMLInputElement>('#receive-form input', root).entries()) input.value = kept[i];
    }),
    store.subscribe((kind) => kind === 'state' && render()),
  ];
  render();
  const first = $maybe('#record', root);
  if (first) scrollToTop(first);
  return {
    route(next) {
      const before = selected()?.id;
      route = next;
      error = '';
      render();
      const now = $maybe('#record', root);
      if (now && selected()?.id !== before) {
        scrollToTop(now);
        now.focus({ preventScroll: true });
      }
    },
    destroy: () => offAll(offs),
  };
}
