import { batchable, runBatch } from '../core/batch';
import { fmtDate, fmtShort, weekday } from '../core/date';
import { ROLE_NAME } from '../core/rbac';
import { READER_URL } from '../core/reader';
import { href } from '../core/router';
import { byDay, byReason, bySupplier, countStations, isToday, monthSum, queueFor, STATIONS, sellerName, TONES, type Tone, todoText } from '../core/stats';
import { can, store } from '../core/store';
import type { Invoice, RoleId } from '../core/types';
import { dayColumns, key, legend, meter, type Part, rankBars, segbar } from '../ui/chart';
import { $, html, num, offAll, on, type Safe, setHtml, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { PageHandle } from '../ui/shell';
import { type Column, invoiceLink, logItem, money, orderLink, pageHead, panel, statusMark, table } from '../ui/widgets';
import { mountStage } from '../viz/stage';

// 總覽：今天的發票走到哪一站（3D 或平面圖）、哪些輪到目前的角色、本月結案的情況。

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

const parts = (by: Record<Tone, number>): Part[] => TONES.map(({ id }) => ({ tone: id, value: by[id] }));

/** 本月結案：一個大數字，旁邊是每天收到的發票後來怎麼了。 */
function monthFigure(): Safe {
  const { count, free } = monthSum(store.state);
  const rows = byDay(store.state);
  const total = rows.reduce((n, r) => n + r.total, 0);
  const split = [
    { tone: 'auto' as const, value: free },
    { tone: 'human' as const, value: count - free },
  ];
  return html`<div class="month">
    <div class="month-sum"><p class="big num">${count ? `${Math.round((free / count) * 100)}%` : '—'}</p>
      <p>結案的發票裡，從讀取到放行都沒有人動手的比例</p>${segbar(split)}
      <ul class="legend">${split.map((p) => html`<li>${key(p.tone)}<b class="num">${p.value}</b> 張${p.tone === 'auto' ? '沒有人動手' : '有人處理過'}</li>`)}</ul></div>
    <figure class="month-days"><figcaption><h3>每天收到的發票，現在到哪裡了</h3>${legend(TONES.map((t) => t.id))}</figcaption>
      ${dayColumns(
        `本月每天收到幾張發票，共 ${total} 張。用左右鍵看每一天。`,
        rows.map((r, i) => ({
          name: fmtDate(r.day),
          tick: i === 0 || weekday(r.day) === 1 ? `${Number(r.day.slice(5, 7))}/${Number(r.day.slice(8))}` : '',
          total: r.total,
          parts: parts(r.by),
        })),
      )}
      <details><summary data-fk="days">看每天的數字</summary>${table(
        '本月每天收到的發票',
        [
          { head: '收到的日期', cell: (r) => fmtDate(r.day), tight: true },
          { head: '張數', cell: (r) => r.total, num: true },
          ...TONES.map((t): Column<(typeof rows)[number]> => ({ head: t.name, cell: (r) => r.by[t.id], num: true })),
        ],
        rows,
        '本月還沒有收到發票。',
      )}</details></figure>
  </div>`;
}

function reasons(): Safe {
  const rows = byReason(store.state);
  if (!rows.length) return html`<p class="panel-body muted">本月還沒有停下來等人的發票。</p>`;
  return html`<div class="panel-body reasons">${legend(['human', 'wait'])}${rankBars(
    rows.map((r) => ({
      name: r.name,
      parts: [
        { tone: 'human', value: r.total - r.open },
        { tone: 'wait', value: r.open },
      ],
      text: html`<b class="num">${r.total}</b> 張${r.open ? `，${r.open} 張還在等` : ''}`,
    })),
  )}</div>`;
}

function suppliers(): Safe {
  const rows = bySupplier(store.state);
  const most = Math.max(1, ...rows.map((r) => r.invoiced - r.paid));
  const columns: Column<(typeof rows)[number]>[] = [
    { head: '供應商', cell: (r) => r.name },
    { head: '結案', cell: (r) => r.count, num: true },
    {
      head: '沒有人動手就放行',
      cell: (r) =>
        html`<span class="cell-bar">${r.free}${segbar([
          { tone: 'auto', value: r.free },
          { tone: 'human', value: r.count - r.free },
        ])}</span>`,
      num: true,
    },
  ];
  if (can('amount.view'))
    columns.push(
      { head: '發票金額', cell: (r) => money(r.invoiced), num: true },
      { head: '同意付款', cell: (r) => money(r.paid), num: true },
      {
        head: '少付',
        cell: (r) => {
          const less = r.invoiced - r.paid;
          return html`<span class="cell-bar">${less ? money(less) : '0'}${meter(less, most)}</span>`;
        },
        num: true,
      },
    );
  return table('本月結案，依供應商', columns, rows, '本月還沒有結案的發票。');
}

export function mount(root: HTMLElement): PageHandle {
  // 分成幾塊各自更新：資料變了只換文字和表格，流動圖留在原地，才看得到發票移動
  setHtml(
    root,
    html`<div class="page"><div id="ov-head"></div>
      <section class="panel" id="flow" tabindex="-1" aria-labelledby="flow-h"><div class="panel-head"><h2 id="flow-h">今天的發票走到哪裡</h2>${legend(TONES.map((t) => t.id))}</div>
        <div id="ov-stage"></div><div id="ov-strip"></div></section>
      <div id="ov-queue"></div><div id="ov-rest" class="ov-rest"></div></div>`,
  );
  const stage = mountStage($('#ov-stage', root));

  function render(): void {
    const { state, prefs } = store;
    const today = state.invoices.filter(isToday);
    const count = countStations(today);
    const waiting = batchable(state).length;
    const month = monthSum(state);
    const mine = queueFor(state, prefs.role).length;
    setHtml(
      $('#ov-head', root),
      pageHead(
        '總覽',
        `今天收到 ${today.length} 張發票，結案 ${count.done} 張，${today.length - count.done} 張還在處理。`,
        can('invoice.process') && waiting
          ? html`<div class="head-acts"><button type="button" class="btn btn-primary btn-lg" id="run-batch">${icon('play', 14)}用模擬讀取跑完 ${waiting} 張</button>
              <p class="hint">${READER_URL ? '批次一律用模擬讀取；要看模型讀，打開單張發票。' : '這個版本沒有接上模型，讀取都是模擬的。'}</p></div>`
          : '',
      ),
    );
    setHtml($('#ov-strip', root), flowStrip(today));
    setHtml($('#ov-queue', root), panel('queue', `輪到${ROLE_NAME[prefs.role]}`, `${mine} 張`, queue()));
    setHtml(
      $('#ov-rest', root),
      html`${panel('month', '本月結案', `${month.count} 張，其中 ${month.free} 張從讀取到放行都沒有人動手`, monthFigure())}
        ${panel('reasons', '哪些原因讓發票停下來', '本月；同一張可能有兩個原因', reasons())}
        ${panel('suppliers', '依供應商', '本月結案的發票', suppliers())}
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
        <p class="muted small">最後更新 ${fmtShort(state.clock)}（示範時間）。公司、供應商、人名、統編與金額全部虛構。</p>`,
    );
  }

  const offs = [
    on(root, 'click', '#run-batch', () => {
      const result = store.run((d) => runBatch(d, store.prefs.role));
      const count = countStations(store.state.invoices.filter(isToday));
      toast(result.ok ? `跑完了：${count.done} 張結案，${count.fix + count.judge} 張停下來等人` : result.why);
    }),
    store.subscribe((kind) => {
      if (kind !== 'state') return;
      render();
      stage.update();
    }),
    stage.destroy,
  ];
  render();
  return { destroy: () => offAll(offs) };
}
