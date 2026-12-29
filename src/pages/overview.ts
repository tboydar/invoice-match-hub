import { batchable, runBatch } from '../core/batch';
import { fmtShort } from '../core/date';
import { isDone } from '../core/match';
import { ROLE_NAME } from '../core/rbac';
import { READER_URL } from '../core/reader';
import { href } from '../core/router';
import { bySupplier, countStations, handsFree, isToday, queueFor, STATIONS, sellerName, todoText } from '../core/stats';
import { can, store } from '../core/store';
import type { Invoice, RoleId } from '../core/types';
import { html, num, offAll, on, type Safe, setHtml, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { PageHandle } from '../ui/shell';
import { type Column, invoiceLink, logItem, money, orderLink, pageHead, panel, statusMark, table } from '../ui/widgets';

// 總覽：今天的發票走到哪一站、哪些輪到目前的角色、本月結案的情況。

const QUEUE_ROWS = 6;

/** 沒有發票會輪到的角色，說明他們在這套系統裡做什麼。 */
const NO_QUEUE: Partial<Record<RoleId, string>> = {
  admin: '流程管理員不處理單張發票，負責比對規則和權限。',
  audit: '稽核不處理單張發票，負責查紀錄。每一步是誰做的、依據什麼，都在處理紀錄。',
};

function flowStrip(today: Invoice[]): Safe {
  const count = countStations(today);
  return html`<ol class="flow">${STATIONS.map(({ id, name, by }) => {
    const inner = html`<span class="flow-n num">${count[id]}</span><span class="flow-name">${name}</span><span class="flow-by">${by}</span>`;
    return html`<li class="${count[id] ? '' : 'is-empty'} is-${id}">${
      can('page.invoices') ? html`<a href="${href('/invoices', { at: id })}" data-station="${id}">${inner}</a>` : html`<div data-station="${id}">${inner}</div>`
    }</li>`;
  })}</ol>`;
}

function queue(): Safe {
  const { state, prefs } = store;
  const mine = queueFor(state, prefs.role);
  const columns: Column<Invoice>[] = [
    { head: '發票', cell: (i) => (can('page.invoices') ? invoiceLink(i.id) : i.id), tight: true },
    { head: '供應商', cell: (i) => sellerName(state, i) },
    { head: '要做什麼', cell: (i) => (prefs.role === 'wh' && i.match?.poId ? html`登錄 ${orderLink(i.match.poId)} 的驗收` : todoText(i)), wide: true },
    { head: '狀態', cell: statusMark, tight: true },
  ];
  if (can('amount.view')) columns.splice(2, 0, { head: '發票金額', cell: (i) => (i.fields?.total ? money(i.fields.total) : '—'), num: true });
  const more = mine.length - QUEUE_ROWS;
  return html`${table('輪到你的發票', columns, mine.slice(0, QUEUE_ROWS), NO_QUEUE[prefs.role] ?? '現在沒有輪到你的發票。')}
    ${more > 0 && can('page.invoices') ? html`<p class="panel-foot"><a href="${href('/invoices', { at: 'mine' })}">還有 ${more} 張，看全部 ${mine.length} 張</a></p>` : ''}`;
}

function suppliers(): Safe {
  const rows = bySupplier(store.state);
  const columns: Column<(typeof rows)[number]>[] = [
    { head: '供應商', cell: (r) => r.name },
    { head: '結案', cell: (r) => r.count, num: true },
    { head: '沒有人動手就放行', cell: (r) => r.free, num: true },
  ];
  if (can('amount.view'))
    columns.push(
      { head: '發票金額', cell: (r) => money(r.invoiced), num: true },
      { head: '同意付款', cell: (r) => money(r.paid), num: true },
      { head: '少付', cell: (r) => (r.invoiced === r.paid ? '0' : money(r.invoiced - r.paid)), num: true },
    );
  return table('本月結案，依供應商', columns, rows, '本月還沒有結案的發票。');
}

export function mount(root: HTMLElement): PageHandle {
  function render(): void {
    const { state, prefs } = store;
    const today = state.invoices.filter(isToday);
    const count = countStations(today);
    const waiting = batchable(state).length;
    const done = state.invoices.filter(isDone);
    const free = done.filter(handsFree).length;
    const mine = queueFor(state, prefs.role).length;
    setHtml(
      root,
      html`<div class="page">
        ${pageHead(
          '總覽',
          `今天收到 ${today.length} 張發票，結案 ${count.done} 張，${today.length - count.done} 張還在處理。`,
          can('invoice.process') && waiting
            ? html`<div class="head-acts"><button type="button" class="btn btn-primary" id="run-batch">${icon('play', 14)}用模擬讀取跑完 ${waiting} 張</button>
                <p class="hint">${READER_URL ? '批次一律用模擬讀取；要看模型讀，打開單張發票。' : '這個版本沒有接上模型，讀取都是模擬的。'}</p></div>`
            : '',
        )}
        ${panel('flow', '今天的發票走到哪裡', html`每張都會停在需要人的那一步`, flowStrip(today))}
        ${panel('queue', `輪到${ROLE_NAME[prefs.role]}`, `${mine} 張`, queue())}
        ${panel('month', '本月結案', `${done.length} 張，其中 ${free} 張從讀取到放行都沒有人動手`, suppliers())}
        ${
          can('page.log')
            ? panel(
                'recent',
                '最近的紀錄',
                html`<a href="${href('/log')}">看全部 ${num(state.log.length)} 筆</a>`,
                html`<ol class="log">${state.log.slice(0, 5).map((e) => logItem(e, true))}</ol>`,
              )
            : ''
        }
        <p class="muted small">最後更新 ${fmtShort(state.clock)}（示範時間）。公司、供應商、人名、統編與金額全部虛構。</p>
      </div>`,
    );
  }

  const offs = [
    on(root, 'click', '#run-batch', () => {
      const result = store.run((d) => runBatch(d, store.prefs.role));
      const count = countStations(store.state.invoices.filter(isToday));
      toast(result.ok ? `跑完了：${count.done} 張結案，${count.fix + count.judge} 張停下來等人` : result.why);
    }),
    store.subscribe((kind) => kind === 'state' && render()),
  ];
  render();
  return { destroy: () => offAll(offs) };
}
