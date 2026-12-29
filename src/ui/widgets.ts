import { fmtShort } from '../core/date';
import { STATUS_NAME, statusOf } from '../core/match';
import { href } from '../core/router';
import { can } from '../core/store';
import type { ActorKind, Invoice, InvoiceStatus, LogEntry } from '../core/types';
import { html, num, raw, type Safe } from './dom';
import { icon, shape, type Tone } from './icons';

// 各頁共用的小元件。

/** 狀態標記：形狀＋顏色＋文字，三個一起出現。 */
export function mark(tone: Tone, label: string): Safe {
  return html`<span class="mark is-${tone}">${shape(tone)}<span>${label}</span></span>`;
}

const STATUS_TONE: Record<InvoiceStatus, Tone> = {
  new: 'idle',
  fix: 'warn',
  ready: 'idle',
  review: 'warn',
  waiting: 'idle',
  escalated: 'warn',
  cleared: 'ok',
  approved: 'ok',
  partial: 'ok',
  returned: 'crit',
};
export const statusMark = (inv: Invoice): Safe => mark(STATUS_TONE[statusOf(inv)], STATUS_NAME[statusOf(inv)]);

/** 這一步是誰做的。虛線框的兩種是模擬的，在整個網站都一樣。 */
export const KIND_NAME: Record<ActorKind, string> = { ai: '模型', 'sim-read': '模擬讀取', code: '程式', 'sim-post': '模擬登打', human: '人' };
export const KINDS = Object.keys(KIND_NAME) as ActorKind[];
export const isSim = (kind: ActorKind): boolean => kind.startsWith('sim-');
export const kindTag = (kind: ActorKind): Safe => html`<span class="kind ${isSim(kind) ? 'is-sim' : ''}">${icon(kind, 14)}${KIND_NAME[kind]}</span>`;

export const money = (value: number): string => `${value < 0 ? '−' : ''}NT$${num(Math.abs(value))}`;
/** 單價可能有小數，最多兩位。 */
export const price = (value: number): string => value.toLocaleString('en-US', { maximumFractionDigits: 2 });

export const invoiceLink = (id: string): Safe =>
  can('page.invoices') ? html`<a class="num" href="${href('/invoices', { invoice: id })}">${id}</a>` : html`<span class="num">${id}</span>`;
export const orderLink = (id: string): Safe =>
  can('page.orders') ? html`<a class="num" href="${href('/orders', { po: id })}">${id}</a>` : html`<span class="num">${id}</span>`;
/** 只有編號的時候，認出它是哪一類再連過去；認不出來就只顯示文字。 */
export const idLink = (id: string): Safe => (id.startsWith('IV-') ? invoiceLink(id) : id.startsWith('PO-') ? orderLink(id) : html`<span>${id}</span>`);

/** 頁首：標題，加上一行由資料算出的現況。 */
export function pageHead(title: string, summary: Safe | string, acts: Safe | string = ''): Safe {
  return html`<header class="page-head"><div><h1>${title}</h1><p class="page-sum">${summary}</p></div>${acts}</header>`;
}

export function panel(id: string, title: string, note: Safe | string, body: Safe): Safe {
  return html`<section class="panel" id="${id}" tabindex="-1" aria-labelledby="${id}-h"><div class="panel-head"><h2 id="${id}-h">${title}</h2><span class="panel-note">${note}</span></div>${body}</section>`;
}

export interface Column<R> {
  head: string;
  cell: (row: R) => Safe | string | number;
  /** 靠右、等寬數字。 */
  num?: boolean;
  /** 不換行（日期、短欄位）。 */
  tight?: boolean;
  /** 手機上一列變成一塊時，這一欄自己佔一行（長文字）。 */
  wide?: boolean;
}

export function table<R>(caption: string, columns: Column<R>[], rows: R[], empty: string, selected?: (row: R) => boolean): Safe {
  if (!rows.length) return html`<p class="panel-body muted">${empty}</p>`;
  const cls = (c: Column<R>) => `${c.num ? 'num' : c.tight ? 'tight' : ''}${c.wide ? ' is-wide' : ''}`.trim();
  return html`<div class="table-wrap" tabindex="0" role="region" aria-label="${caption}"><table class="table is-cards">
    <thead><tr>${columns.map((c) => html`<th scope="col" class="${cls(c)}">${c.head}</th>`)}</tr></thead>
    <tbody>${rows.map((r) => html`<tr class="${selected?.(r) ? 'is-selected' : ''}">${columns.map((c) => html`<td class="${cls(c)}" data-h="${c.head}">${c.cell(r)}</td>`)}</tr>`)}</tbody>
  </table></div>`;
}

export function facts(rows: [string, Safe | string | number][]): Safe {
  return html`<dl class="facts">${rows.map(([k, v]) => html`<div><dt>${k}</dt><dd>${v}</dd></div>`)}</dl>`;
}

const plain = (value: unknown): string => (typeof value === 'string' ? value : JSON.stringify(value, null, 1));

/** 處理紀錄的一筆；有當時的資料就可以點開。 */
export function logItem(e: LogEntry, withTarget: boolean): Safe {
  return html`<li class="log-item" id="${e.id}"><span class="log-at num">${fmtShort(e.at)}</span>${kindTag(e.kind)}
    <div class="log-main"><p><b>${e.action}</b>${withTarget ? html` ${idLink(e.target)}` : ''} <span class="muted">${e.actor}</span></p><p>${e.detail}</p>
    ${
      e.data
        ? html`<details><summary data-fk="${e.id}">看這一步當時的資料</summary>${facts(Object.entries(e.data).map(([k, v]) => [k, html`<span class="log-data">${plain(v)}</span>`]))}</details>`
        : ''
    }</div></li>`;
}

export const attr = (name: 'selected' | 'checked' | 'disabled', on: boolean): Safe | string => (on ? raw(name) : '');
