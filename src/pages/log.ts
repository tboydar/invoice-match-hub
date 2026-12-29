import { toCsv } from '../core/csv';
import { fmtStamp, TODAY } from '../core/date';
import { ROLE_NAME } from '../core/rbac';
import { currentRoute, replaceQuery } from '../core/router';
import { can, store } from '../core/store';
import type { ActorKind, LogEntry } from '../core/types';
import { rankBars } from '../ui/chart';
import { $, html, num, offAll, on, openModal, type Safe, setHtml, toast } from '../ui/dom';
import type { PageHandle } from '../ui/shell';
import { attr, KIND_NAME, KINDS, logItem, pageHead } from '../ui/widgets';

// 處理紀錄：每一步是誰做的、依據什麼。只能新增，介面上沒有修改或刪除。

const PAGE = 40;

export function mount(root: HTMLElement): PageHandle {
  let route = currentRoute();
  let limit = PAGE;

  const kind = (): ActorKind | '' => {
    const wanted = route.query.get('kind') ?? '';
    return (KINDS as string[]).includes(wanted) ? (wanted as ActorKind) : '';
  };
  const query = () => (route.query.get('q') ?? '').trim();
  const found = (): LogEntry[] => {
    const q = query().toLowerCase();
    const k = kind();
    return store.state.log.filter((e) => (!k || e.kind === k) && (!q || `${e.target} ${e.action} ${e.actor} ${e.detail}`.toLowerCase().includes(q)));
  };

  function results(): Safe {
    const rows = found();
    return html`<p class="muted" role="status">符合的 <span class="num" id="log-count">${num(rows.length)}</span> 筆，由新到舊</p>
      <section class="panel">${rows.length ? html`<ol class="log">${rows.slice(0, limit).map((e) => logItem(e, true))}</ol>` : html`<p class="panel-body muted">沒有符合的紀錄。</p>`}</section>
      ${rows.length > limit ? html`<p><button type="button" class="btn" id="log-more">再看 ${Math.min(PAGE, rows.length - limit)} 筆</button></p>` : ''}`;
  }

  function render(): void {
    const { log } = store.state;
    const people = log.filter((e) => e.kind === 'human').length;
    setHtml(
      root,
      html`<div class="page">${pageHead(
        '處理紀錄',
        `${num(log.length)} 筆，其中 ${num(people)} 筆是人做的。這裡只能查，不能改也不能刪。`,
        can('log.export') ? html`<button type="button" class="btn" id="log-export">匯出 CSV</button>` : '',
      )}
        <section class="panel panel-body doers" aria-label="每一種步驟有幾筆">${rankBars(
          KINDS.map((k) => {
            const count = log.filter((e) => e.kind === k).length;
            return { name: KIND_NAME[k], parts: [{ tone: 'plain', value: count }], text: html`<b class="num">${num(count)}</b> 筆` };
          }),
        )}</section>
        <form class="filters" id="log-filter" role="search"><div class="field"><label for="log-q">編號、人名或內容</label><input id="log-q" type="search" value="${query()}" autocomplete="off"></div>
          <div class="field"><label for="log-kind">誰做的</label><select id="log-kind"><option value="">全部</option>${KINDS.map((k) => html`<option value="${k}" ${attr('selected', k === kind())}>${KIND_NAME[k]}</option>`)}</select></div></form>
        <div id="log-results">${results()}</div></div>`,
    );
  }

  /** 只換結果，不動搜尋框，打字才不會中斷。 */
  function filter(patch: Record<string, string | null>): void {
    replaceQuery(patch);
    route = currentRoute();
    limit = PAGE;
    setHtml($('#log-results', root), results());
  }

  function exportCsv(): void {
    const rows = found();
    const csv = toCsv([
      ['時間', '誰做的', '名稱', '角色', '動作', '對象', '內容', '當時的資料'],
      ...rows.map((e) => [
        fmtStamp(e.at),
        KIND_NAME[e.kind],
        e.actor,
        e.role ? ROLE_NAME[e.role] : '',
        e.action,
        e.target,
        e.detail,
        e.data ? JSON.stringify(e.data) : '',
      ]),
    ]);
    const name = `處理紀錄-${TODAY}.csv`;
    // 開頭的 BOM 讓 Excel 認得是 UTF-8。
    // 有些內嵌的瀏覽環境不讓網頁下載檔案，也不會告訴網頁，所以同時把內容放出來，可以直接複製
    const url = URL.createObjectURL(new Blob([`﻿${csv}`], { type: 'text/csv;charset=utf-8' }));
    openModal(
      html`<div><h2>匯出 ${num(rows.length)} 筆</h2></div>
        <div><p><a class="btn btn-primary" id="csv-link">下載 ${name}</a></p><div class="field"><label for="csv-text">沒有開始下載的話，從這裡複製</label><textarea id="csv-text" rows="8" readonly>${csv}</textarea></div></div>
        <div class="modal-foot"><button type="button" class="btn" data-close>關閉</button></div>`,
      (dialog) => {
        const link = $<HTMLAnchorElement>('#csv-link', dialog);
        link.href = url;
        link.download = name;
        dialog.addEventListener('close', () => URL.revokeObjectURL(url));
      },
    );
  }

  const offs = [
    on(root, 'input', '#log-q', (_e, el) => filter({ q: (el as HTMLInputElement).value.trim() || null })),
    on(root, 'change', '#log-kind', (_e, el) => filter({ kind: (el as HTMLSelectElement).value || null })),
    on(root, 'submit', '#log-filter', (e) => e.preventDefault()),
    on(root, 'click', '#log-more', () => {
      limit += PAGE;
      setHtml($('#log-results', root), results());
    }),
    on(root, 'click', '#log-export', () => {
      if (can('log.export')) exportCsv();
      else toast('這個角色不能匯出');
    }),
    store.subscribe((what) => what === 'state' && render()),
  ];
  render();
  return {
    route(next) {
      route = next;
      limit = PAGE;
      render();
    },
    destroy: () => offAll(offs),
  };
}
