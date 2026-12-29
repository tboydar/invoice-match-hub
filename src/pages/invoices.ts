import { fmtShort } from '../core/date';
import { type FieldPath, getField, HEAD_NAME, isNumberPath, LINE_NAME, pathName } from '../core/fields';
import {
  applyReading,
  approve,
  askFor,
  assignOrder,
  confirmFields,
  decide,
  escalate,
  fixField,
  flagsOf,
  invoiceOf,
  type Option,
  optionsFor,
  ownerOf,
  personName,
  postInvoice,
  type Result,
  replyAsk,
} from '../core/flow';
import { ISSUE_NAME, isBlocking, orderOf, statusOf, suggestOrders, supplierById } from '../core/match';
import { ROLE_NAME } from '../core/rbac';
import { READER_URL, readInvoice } from '../core/reader';
import { locate } from '../core/reading';
import { currentRoute, href, type Route, setQuery } from '../core/router';
import { countStations, isToday, queueFor, STATIONS, type Station, sellerName, stationOf, todoText } from '../core/stats';
import { can, store } from '../core/store';
import type { DecisionKind, Flag, Invoice, MatchLine, MatchResult, RoleId } from '../core/types';
import { key, type Part, segbar } from '../ui/chart';
import { $, $maybe, html, keepPlace, num, on, type Safe, scrollToTop, setHtml, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { PageHandle } from '../ui/shell';
import { attr, type Column, facts, kindTag, logItem, mark, money, orderLink, pageHead, panel, price, statusMark, table } from '../ui/widgets';

// 發票：清單，加上一張發票從原文到結案的完整過程。
// 一張發票的頁面由上到下就是流程的順序：讀取與核對 → 登打 → 三方比對 → 判斷 → 紀錄。

const DECISION_NAME: Record<DecisionKind, string> = { pay: '照發票付款', partial: '只付相符的部分', return: '退回供應商' };
const SUBMIT: Record<Option['kind'], string> = {
  pay: '照發票付款',
  partial: '只付相符的部分',
  return: '退回供應商',
  escalate: '送會計主管核准',
  'ask-buyer': '送給採購確認',
  'ask-wh': '通知倉管',
  assign: '指定並重新比對',
};
/** 示範用的理由，讓看 Demo 的人不必自己打字。 */
const SAMPLE_NOTE: Partial<Record<Option['kind'] | 'yes' | 'no' | 'agree' | 'disagree', string>> = {
  pay: '採購確認過，照發票付',
  partial: '差的部分請供應商開折讓',
  return: '內容和採購單對不上，退回重開',
  escalate: '超過我可以決定的金額，品項急用',
  yes: '同意這一次，下次調價要先更新採購單',
  no: '先請採購和供應商談過再送',
  agree: '供應商通知過調價，這個單價沒錯',
  disagree: '沒有收到調價通知，應該照採購單',
};
const needsNote = (kind: Option['kind']) => ['pay', 'partial', 'return', 'escalate'].includes(kind);

// ── 原文

/** 全形字的寬度剛好是半形的兩倍，原文的欄位才對得齊（main.css 的 .w）。 */
const WIDE = /[　-〿一-鿿＀-￯]+/g;
function columns(text: string): Safe[] {
  const out: Safe[] = [];
  let at = 0;
  for (const m of text.matchAll(WIDE)) {
    out.push(html`${text.slice(at, m.index)}<span class="w">${m[0]}</span>`);
    at = m.index + m[0].length;
  }
  out.push(html`${text.slice(at)}`);
  return out;
}

/** 原文，把每個讀到的值標出來。 */
function original(inv: Invoice, flags: Flag[], editing: FieldPath | null): Safe {
  const { fields } = inv;
  const spans = !fields
    ? []
    : ([...Object.keys(HEAD_NAME), ...fields.lines.flatMap((_, i) => Object.keys(LINE_NAME).map((k) => `lines.${i}.${k}`))] as FieldPath[])
        .map((path) => ({ path, span: locate(inv.text, fields, path) }))
        .filter((x): x is { path: FieldPath; span: { start: number; end: number } } => x.span !== null)
        .sort((a, b) => a.span.start - b.span.start);
  const parts: Safe[] = [];
  let at = 0;
  for (const { path, span } of spans) {
    if (span.start < at) continue;
    parts.push(...columns(inv.text.slice(at, span.start)));
    const bad = flags.some((f) => f.path === path);
    parts.push(
      html`<mark class="${bad ? 'is-bad' : ''} ${path === editing ? 'is-on' : ''}" data-mark="${path}" title="${pathName(path)}">${columns(inv.text.slice(span.start, span.end))}</mark>`,
    );
    at = span.end;
  }
  parts.push(...columns(inv.text.slice(at)));
  return html`<pre class="paper" tabindex="0" aria-label="發票原文">${parts}</pre>`;
}

// ── 1 讀取與核對

const show = (path: FieldPath, value: string | number | null): string =>
  value === null ? '（空白）' : typeof value === 'number' ? (path.endsWith('price') ? price(value) : num(value)) : value;

function fieldCell(inv: Invoice, path: FieldPath, flags: Flag[], editing: FieldPath | null, editable: boolean): Safe {
  if (!inv.fields) return html``;
  const value = getField(inv.fields, path);
  if (editing === path)
    return html`<form class="edit" data-edit="${path}"><input id="edit-input" value="${value ?? ''}" aria-label="${pathName(path)}" ${isNumberPath(path) ? html`inputmode="decimal"` : ''} autocomplete="off">
      <button class="btn btn-sm btn-primary">存</button><button type="button" class="btn btn-sm" data-cancel>取消</button></form>`;
  const bad = flags.some((f) => f.path === path);
  const fix = inv.reading?.fixes.find((f) => f.path === path);
  const text = html`<span class="${bad ? 'is-bad' : ''}">${show(path, value)}</span>${fix ? html` <s title="讀到的值">${show(path, fix.from)}</s>` : ''}`;
  return editable
    ? html`<button type="button" class="cell" data-path="${path}" data-fk="f:${path}" aria-label="更正${pathName(path)}，目前是 ${show(path, value)}">${text}${icon('edit', 12)}</button>`
    : html`<span class="cell" data-path="${path}">${text}</span>`;
}

function readingSection(inv: Invoice, busy: boolean, editing: FieldPath | null, error: string): Safe {
  const { reading, fields } = inv;
  const flags = flagsOf(inv);
  const process = can('invoice.process');
  const editable = process && !!fields && !inv.posting && !busy;
  const how = !reading
    ? html`<p class="muted">${READER_URL ? '按「讀取這張發票」會把發票編號送給讀取服務，由模型讀。連不上就改用模擬讀取。' : '這個版本沒有接上模型，讀取會用預先準備的結果代替。'}</p>`
    : html`<p class="source ${reading.source === 'simulated' ? 'is-sim' : ''}" id="read-source">${kindTag(reading.source === 'workers-ai' ? 'ai' : 'sim-read')} ${
        reading.source === 'workers-ai'
          ? `這次是模型 ${reading.model} 讀的，花了 ${((reading.ms ?? 0) / 1000).toFixed(1)} 秒。`
          : `這次沒有用到模型，是預先準備的結果。${reading.reason ?? ''}。`
      }</p>`;
  const cell = (path: FieldPath) => fieldCell(inv, path, flags, editing, editable);
  const body = html`<div class="read">
      <div class="read-paper"><h3>原文<span class="phone-only">，可以左右滑</span></h3>${original(inv, flags, editing)}</div>
      <div class="read-fields"><h3>讀到的欄位</h3>${how}
      ${
        fields
          ? html`${
              flags.length
                ? html`<div class="callout is-warn" id="flags"><p>${mark('warn', `${flags.length} 項沒有過關，登打先停在這裡`)}</p><ul>${flags.map((f) => html`<li>${f.text}</li>`)}</ul>
                  ${
                    editable && !flags.some((f) => f.code === 'missing')
                      ? html`<p class="callout-acts">對照原文，按一下欄位就能更正。<button type="button" class="btn btn-sm" id="confirm-fields">原文就是這樣寫，照這些值往下走</button></p>`
                      : ''
                  }</div>`
                : html`<p>${mark('ok', reading?.confirmedBy ? `${personName(store.state, reading.confirmedBy)}對照過原文，照這些值往下走` : '每個值都在原文裡找得到，金額也算得起來')}</p>`
            }
            ${error ? html`<p class="error" role="alert">${error}</p>` : ''}
            <dl class="fields">${(Object.keys(HEAD_NAME) as (keyof typeof HEAD_NAME)[]).map((k) => html`<div data-row="${k}"><dt>${HEAD_NAME[k]}</dt><dd>${cell(k)}</dd></div>`)}</dl>
            <div class="table-wrap" tabindex="0" role="region" aria-label="讀到的明細"><table class="table lines is-cards"><thead><tr>${Object.entries(LINE_NAME).map(([k, name]) => html`<th scope="col" class="${k === 'name' || k === 'unit' ? '' : 'num'}">${name}</th>`)}</tr></thead>
              <tbody>${fields.lines.map((_, i) => html`<tr>${(Object.keys(LINE_NAME) as (keyof typeof LINE_NAME)[]).map((k) => html`<td class="${k === 'name' ? 'is-wide' : k === 'unit' ? '' : 'num'}" data-h="${LINE_NAME[k]}">${cell(`lines.${i}.${k}`)}</td>`)}</tr>`)}</tbody></table></div>`
          : ''
      }</div></div>`;
  return panel('read', '1 讀取與核對', '讀到的值要在原文裡找得到，金額要算得起來', body);
}

// ── 2 登打

function postingSection(inv: Invoice, fresh: boolean): Safe {
  const p = inv.posting;
  if (!p) return panel('post', '2 登打 ERP', '欄位都過關之後才會登打', html`<p class="panel-body muted">還沒登打。</p>`);
  const bad = p.cells.filter((c) => !c.ok).length;
  return panel(
    'post',
    '2 登打 ERP',
    html`${kindTag('sim-post')} 瀏覽器裡的模擬畫面，沒有連到任何 ERP`,
    html`<div class="erp ${fresh ? 'is-fresh' : ''}"><div class="erp-bar"><span>應付憑單 輸入</span><span class="num">${p.voucher}　暫存，未過帳</span></div>
      <div class="erp-body">${p.cells.map((c, i) => html`<div class="erp-cell ${c.ok ? '' : 'is-bad'}" style="--i:${i}"><span>${c.label}</span><output class="num">${c.typed || '　'}</output></div>`)}</div></div>
      <p class="panel-foot">${mark(bad ? 'crit' : 'ok', bad ? `讀回來有 ${bad} 格和發票不一樣` : `存檔後逐格讀回來，${p.cells.length} 格都和發票一致`)}</p>`,
  );
}

// ── 3 三方比對

function matchSection(inv: Invoice): Safe {
  const m = inv.match;
  if (!m) return panel('match', '3 三方比對', '訂了多少、收了多少、開了多少', html`<p class="panel-body muted">登打之後才會比對。</p>`);
  const has = (l: MatchLine, code: string) => m.issues.some((i) => i.code === code && i.line === m.lines.indexOf(l));
  // 訂、收、開三條用同一個比例尺，一眼看出哪一個數量對不上；開的那條再分成可以付和付不了
  const bar = (l: MatchLine, parts: Part[]) => {
    const most = Math.max(l.poQty, l.accepted, l.qty, 1);
    const sum = parts.reduce((n, p) => n + p.value, 0);
    return html`<span class="qty-bar"><span style="width:${(sum / most) * 100}%">${segbar(parts)}</span></span>`;
  };
  const split: Part[] = [
    { tone: 'auto', value: m.payable },
    { tone: 'wait', value: m.diff },
  ];
  const flag = (bad: boolean, content: Safe | string) => (bad ? html`<span class="is-bad">${mark('warn', '')}${content}</span>` : content);
  const row = (l: MatchLine) => html`<tr>
      <th scope="row">${l.name}${l.sku && !l.name.includes(l.sku) ? html`<span class="muted num"> ${l.sku}</span>` : ''}</th>
      <td data-h="訂">${l.poLine === null ? flag(true, '採購單沒有這一項') : html`<b class="num">${num(l.poQty)}</b> ${l.unit}<span class="sub num">單價 ${price(l.poPrice)}</span>${bar(l, [{ tone: 'plain', value: l.poQty }])}`}</td>
      <td data-h="收">${l.poLine === null ? '—' : html`${flag(has(l, 'QTY') || has(l, 'NO_GR'), html`<b class="num">${num(l.accepted)}</b> ${l.unit}`)}<span class="sub num">${l.settled ? `之前已請 ${num(l.settled)}` : '驗收合格'}</span>${bar(l, [{ tone: 'plain', value: l.accepted }])}`}</td>
      <td data-h="開"><b class="num">${num(l.qty)}</b> ${l.unit}<span class="sub num">${flag(has(l, 'PRICE'), `單價 ${price(l.price)}`)}${l.tolerated ? '（在容許範圍內）' : ''}</span>${bar(
        l,
        [
          { tone: 'auto', value: l.payQty },
          { tone: 'wait', value: l.qty - l.payQty },
        ],
      )}</td>
      <td data-h="發票金額" class="num">${num(l.amount)}</td><td data-h="可以付" class="num">${num(l.payAmount)}</td></tr>`;
  return panel(
    'match',
    '3 三方比對',
    html`${kindTag('code')} 用規則 v${m.rulesVersion}，沒有經過模型`,
    html`<div class="table-wrap" tabindex="0" role="region" aria-label="三方比對"><table class="table match"><thead><tr><th scope="col">品項</th><th scope="col"><i class="slip">訂</i>採購單</th><th scope="col"><i class="slip">收</i>驗收單</th><th scope="col"><i class="slip">開</i>發票</th><th scope="col" class="num">發票金額</th><th scope="col" class="num">可以付</th></tr></thead>
      <tbody>${m.lines.map(row)}</tbody></table></div>
      <div class="match-foot"><div class="pay-split">${segbar(split)}<ul class="legend"><li>${key('auto')}可以付 <b class="num">${money(m.payable)}</b></li>${m.diff ? html`<li>${key('wait')}差額 <b class="num">${money(m.diff)}</b></li>` : ''}</ul></div>${facts(
        [
          ['採購單', m.poId && orderOf(store.state, m.poId) ? orderLink(m.poId) : '沒有對到'],
          ['驗收單', m.receiptIds.length ? m.receiptIds.join('、') : '沒有'],
          ['發票含稅', money(m.invoiced)],
        ],
      )}</div>`,
  );
}

// ── 4 判斷

interface Form {
  kind: string;
  note: string;
  poId: string;
  error: string;
}

const roleSwitch = (role: RoleId): Safe =>
  html`<p class="wait">${mark('idle', `等${ROLE_NAME[role]}處理`)}<button type="button" class="btn btn-sm btn-demo" data-role="${role}">Demo：換成${ROLE_NAME[role]}</button></p>`;

function noteBox(form: Form, sample: string | undefined, label = '理由'): Safe {
  return html`<div class="field"><label for="note">${label}</label><textarea id="note" rows="2" maxlength="200">${form.note}</textarea>
    ${sample ? html`<button type="button" class="link" data-sample="${sample}">帶入範例：${sample}</button>` : ''}</div>`;
}

function judgeForm(inv: Invoice, form: Form): Safe {
  const { state } = store;
  const status = statusOf(inv);
  const owner = ownerOf(inv);
  const error = form.error ? html`<p class="error" role="alert">${form.error}</p>` : '';
  if (status === 'review') {
    if (!can('invoice.decide')) return owner ? roleSwitch(owner) : html``;
    const options = optionsFor(state, inv);
    const kind = options.find((o) => o.kind === form.kind)?.kind;
    const picks = kind === 'assign' && inv.fields ? suggestOrders(state, inv.id, inv.fields) : [];
    return html`<form id="judge-form"><fieldset class="options"><legend>怎麼處理</legend>${options.map(
      (
        o,
      ) => html`<label class="option ${o.blocked ? 'is-off' : ''}"><input type="radio" name="kind" value="${o.kind}" data-fk="kind:${o.kind}" ${attr('checked', o.kind === kind)} ${attr('disabled', !!o.blocked)}>
        <span>${o.label}${o.blocked ? html`<span class="sub">${o.blocked}</span>` : ''}</span></label>`,
    )}</fieldset>
      ${
        kind === 'assign'
          ? html`<div class="field"><label for="po-pick">採購單（依供應商和品項排序，要由你確認）</label><select id="po-pick"><option value="">請選擇</option>${picks.map(
              ({ po, hits, exact }) =>
                html`<option value="${po.id}" ${attr('selected', po.id === form.poId)}>${po.id}　${supplierById(state, po.supplierId)?.short}　${exact ? '品項與數量都相同' : `${hits} 項相同`}</option>`,
            )}</select></div>`
          : ''
      }
      ${kind && needsNote(kind) ? noteBox(form, SAMPLE_NOTE[kind]) : ''}${error}
      ${kind ? html`<button class="btn btn-primary" id="judge-submit">${SUBMIT[kind]}</button>` : ''}</form>`;
  }
  if (status === 'waiting' && inv.ask) {
    if (inv.ask.to === 'wh')
      return can('receipt.add') && inv.match?.poId
        ? html`<p><a class="btn btn-primary" href="${href('/orders', { po: inv.match.poId })}">到 ${inv.match.poId} 登錄驗收</a></p>`
        : roleSwitch('wh');
    if (!can('po.reply')) return roleSwitch('buyer');
    return html`<form id="reply-form"><fieldset class="options"><legend>這張採購單是你下的，發票的內容對嗎</legend>
      ${(['agree', 'disagree'] as const).map((k) => html`<label class="option"><input type="radio" name="kind" value="${k}" data-fk="kind:${k}" ${attr('checked', form.kind === k)}><span>${k === 'agree' ? '對，照發票' : '不對，應該照採購單'}</span></label>`)}</fieldset>
      ${form.kind ? noteBox(form, SAMPLE_NOTE[form.kind as 'agree'], '說明') : ''}${error}
      ${form.kind ? html`<button class="btn btn-primary">回覆應付會計</button>` : ''}</form>`;
  }
  if (status === 'escalated') {
    if (!can('invoice.approve')) return roleSwitch('lead');
    return html`<form id="approve-form"><fieldset class="options"><legend>同意付 ${money(inv.match?.invoiced ?? 0)} 嗎</legend>
      ${(['yes', 'no'] as const).map((k) => html`<label class="option"><input type="radio" name="kind" value="${k}" data-fk="kind:${k}" ${attr('checked', form.kind === k)}><span>${k === 'yes' ? '同意' : '不同意，退給應付會計'}</span></label>`)}</fieldset>
      ${form.kind ? noteBox(form, SAMPLE_NOTE[form.kind as 'yes']) : ''}${error}
      ${form.kind ? html`<button class="btn btn-primary">${form.kind === 'yes' ? '同意付款' : '退給應付會計'}</button>` : ''}</form>`;
  }
  return html``;
}

function judgeSection(inv: Invoice, form: Form): Safe {
  const { state } = store;
  const m: MatchResult | null = inv.match;
  if (!m) return panel('judge', '4 判斷', '只有對不上的才需要人', html`<p class="panel-body muted">還沒比對。</p>`);
  const { ask, proposal, decision } = inv;
  return panel(
    'judge',
    '4 判斷',
    m.issues.length ? html`${kindTag('human')} 由人決定，理由會留在紀錄裡` : html`${kindTag('code')} 訂、收、開相符，程式直接放行`,
    html`<div class="panel-body judge">
      ${
        m.issues.length
          ? html`<ul class="issues">${m.issues.map((i) => html`<li>${mark(isBlocking(i.code) ? 'crit' : 'warn', ISSUE_NAME[i.code])}<span>${i.text}</span></li>`)}</ul>`
          : html`<p>${mark('ok', `可以付 ${money(m.payable)}`)}</p>`
      }
      ${
        ask
          ? html`<p class="said"><b>${personName(state, ask.by)}</b>${ask.to === 'wh' ? '通知倉管補驗收' : '請採購確認'}<span class="muted num"> ${fmtShort(ask.at)}</span></p>${
              ask.reply
                ? html`<p class="said"><b>${personName(state, ask.reply.by)}</b>${ask.to === 'buyer' ? (ask.reply.agree ? '同意發票的內容：' : '認為應該照採購單：') : ''}${ask.reply.note}<span class="muted num"> ${fmtShort(ask.reply.at)}</span></p>`
                : ''
            }`
          : ''
      }
      ${proposal ? html`<p class="said"><b>${personName(state, proposal.by)}</b>送主管核准：${proposal.note}<span class="muted num"> ${fmtShort(proposal.at)}</span></p>` : ''}
      ${
        decision
          ? html`<p class="said is-final"><b>${personName(state, decision.by)}</b>（${ROLE_NAME[decision.role]}）${DECISION_NAME[decision.kind]}${decision.kind === 'return' ? '' : `，付 ${money(decision.amount)}`}：${decision.note}<span class="muted num"> ${fmtShort(decision.at)}</span></p>`
          : ''
      }
      ${judgeForm(inv, form)}</div>`,
  );
}

// ── 整張發票

/** 頁首右邊的下一步。一張發票同一時間最多只有一個主要按鈕。 */
function nextAction(inv: Invoice, busy: boolean): Safe {
  const status = statusOf(inv);
  const owner = ownerOf(inv);
  const { state, prefs } = store;
  if (status === 'new' && can('invoice.process'))
    return html`<button type="button" class="btn btn-primary" id="do-read" ${attr('disabled', busy)}>${busy ? '讀取中，請稍等' : '讀取這張發票'}</button>`;
  if (status === 'fix' && can('invoice.process'))
    return html`<button type="button" class="btn btn-primary" data-jump="read">看 ${inv.openFlags} 項要確認的欄位</button>`;
  if (status === 'ready' && can('invoice.process')) return html`<button type="button" class="btn btn-primary" id="do-post">填入 ERP 並比對</button>`;
  const mine =
    (status === 'review' && can('invoice.decide')) || (status === 'escalated' && can('invoice.approve')) || (status === 'waiting' && owner === prefs.role);
  if (mine)
    return html`<button type="button" class="btn btn-primary" data-jump="judge">${status === 'review' ? '決定怎麼處理' : status === 'waiting' ? '回覆' : '核准或退回'}</button>`;
  if (owner) return roleSwitch(owner);
  const next = queueFor(state, prefs.role).find((i) => i.id !== inv.id);
  return next ? html`<a class="btn" href="${href('/invoices', { invoice: next.id })}">下一張輪到你的：${next.id}</a>` : html``;
}

function record(inv: Invoice, busy: boolean, editing: FieldPath | null, fieldError: string, form: Form, fresh: boolean): Safe {
  const log = store.state.log.filter((e) => e.target === inv.id).reverse();
  const reread = can('invoice.process') && inv.reading && !inv.posting;
  return html`<article class="record" id="record" tabindex="-1" aria-label="${inv.id}">
    <div class="record-head"><div class="record-id"><h2><span class="num">${inv.id}</span> ${inv.fields ? sellerName(store.state, inv) : ''}</h2>
      <p>${statusMark(inv)}<span class="muted">收到 <span class="num">${fmtShort(inv.receivedAt)}</span></span></p></div>
      <div class="record-acts">${reread ? html`<button type="button" class="btn" id="do-read" ${attr('disabled', busy)}>${busy ? '讀取中，請稍等' : '重新讀取'}</button>` : ''}${nextAction(inv, busy)}</div></div>
    ${readingSection(inv, busy, editing, fieldError)}${postingSection(inv, fresh)}${matchSection(inv)}${judgeSection(inv, form)}
    ${panel('trail', '這張的紀錄', `${log.length} 筆，由早到晚`, log.length ? html`<ol class="log">${log.map((e) => logItem(e, false))}</ol>` : html`<p class="panel-body muted">還沒有人處理過。</p>`)}
  </article>`;
}

// ── 清單

type Scope = Station | 'all' | 'mine';
interface Filter {
  at: Scope;
  day: 'today' | 'month';
}
const readFilter = (route: Route): Filter => {
  const at = route.query.get('at') ?? 'all';
  return { at: at === 'mine' || STATIONS.some((s) => s.id === at) ? (at as Scope) : 'all', day: route.query.get('day') === 'month' ? 'month' : 'today' };
};

export function mount(root: HTMLElement): PageHandle {
  let route = currentRoute();
  /** 正在等讀取服務回覆的發票。 */
  const busy = new Set<string>();
  let editing: FieldPath | null = null;
  let fieldError = '';
  let form: Form = { kind: '', note: '', poId: '', error: '' };
  /** 剛登打完的那一張，畫面會逐格填一次。 */
  let fresh = '';
  let alive = true;

  const selected = () => invoiceOf(store.state, route.query.get('invoice'));

  function list(current: Invoice | undefined): Safe {
    const { state, prefs } = store;
    const filter = readFilter(route);
    const mine = queueFor(state, prefs.role);
    const scope = state.invoices.filter((i) => filter.day === 'month' || isToday(i));
    const count = countStations(scope);
    const rows = (filter.at === 'mine' ? mine : scope.filter((i) => filter.at === 'all' || stationOf(i) === filter.at))
      .slice()
      .sort((a, b) => b.receivedAt.localeCompare(a.receivedAt));
    const tab = (at: Scope, name: string, n: number) =>
      html`<button type="button" class="tab" data-at="${at}" data-fk="at:${at}" aria-pressed="${String(filter.at === at)}">${name} <span class="num">${n}</span></button>`;
    const columns: Column<Invoice>[] = current
      ? [
          {
            head: '發票',
            cell: (i) =>
              html`<a href="#" class="row-link" data-open="${i.id}" data-fk="open:${i.id}"><span class="num">${i.id}</span><span class="sub">${sellerName(state, i)}</span>${statusMark(i)}</a>`,
          },
        ]
      : [
          { head: '發票', cell: (i) => html`<a href="#" class="num" data-open="${i.id}" data-fk="open:${i.id}">${i.id}</a>`, tight: true },
          { head: '收到', cell: (i) => fmtShort(i.receivedAt), tight: true },
          { head: '供應商', cell: (i) => sellerName(state, i) },
          { head: '發票金額', cell: (i) => (i.fields?.total ? money(i.fields.total) : '—'), num: true },
          { head: '差額', cell: (i) => (i.match ? (i.match.diff ? money(i.match.diff) : '0') : '—'), num: true },
          { head: '狀態', cell: statusMark, tight: true },
          { head: '下一步', cell: (i) => todoText(i) || '—', wide: true },
        ];
    return html`<div class="list" id="list">
      <div class="tabs" role="group" aria-label="篩選">
        <span class="seg"><button type="button" data-day="today" data-fk="day:today" aria-pressed="${String(filter.day === 'today')}">今天</button><button type="button" data-day="month" data-fk="day:month" aria-pressed="${String(filter.day === 'month')}">本月</button></span>
        ${tab('all', '全部', scope.length)}${tab('mine', '輪到我', mine.length)}${STATIONS.map((s) => tab(s.id, s.name, count[s.id]))}</div>
      <section class="panel">${table('發票清單', columns, rows, '沒有符合的發票。', (i) => i.id === current?.id)}</section></div>`;
  }

  function render(): void {
    const { state } = store;
    const current = selected();
    const wanted = route.query.get('invoice');
    const today = state.invoices.filter(isToday);
    keepPlace('#list .table-wrap', current ? `[data-open="${current.id}"]` : null, root, () =>
      setHtml(
        root,
        html`<div class="page">${pageHead('發票', `今天 ${today.length} 張，本月 ${state.invoices.length} 張。`, current ? html`<button type="button" class="btn back" id="to-list">${icon('back', 14)}回到清單</button>` : '')}
          ${wanted && !current ? html`<p class="callout is-warn">找不到 ${wanted}。</p>` : ''}
          <div class="split ${current ? 'has-record' : ''}">${list(current)}${current ? record(current, busy.has(current.id), editing, fieldError, form, fresh === current.id) : ''}</div></div>`,
      ),
    );
    fresh = '';
  }

  function resetForms(): void {
    editing = null;
    fieldError = '';
    form = { kind: '', note: '', poId: '', error: '' };
  }

  /** 執行一個動作。成功就清掉填到一半的表單；失敗把原因顯示在按鈕旁邊。 */
  function act(run: (id: string) => Result, done: string, onFail: (why: string) => void): boolean {
    const inv = selected();
    if (!inv) return false;
    const kept = { editing, fieldError, form };
    resetForms();
    const result = run(inv.id);
    if (result.ok) {
      toast(done);
      return true;
    }
    ({ editing, fieldError, form } = kept);
    onFail(result.why);
    render();
    return false;
  }
  const inForm = (why: string) => {
    form = { ...form, error: why };
  };

  async function read(): Promise<void> {
    const inv = selected();
    if (!inv || busy.has(inv.id)) return;
    const { epoch } = store;
    const { role } = store.prefs;
    busy.add(inv.id);
    render();
    const out = await readInvoice(inv.id);
    busy.delete(inv.id);
    // 等待的時候資料被還原，或這張已經被劇本登打過：回來的結果就不採用
    if (epoch !== store.epoch) return;
    if (selected()?.id === inv.id) resetForms();
    const result = store.run((d) => applyReading(d, role, inv.id, out));
    if (!result.ok) {
      toast(result.why);
      if (alive) render();
      return;
    }
    toast(out.source === 'workers-ai' ? '模型讀完了' : '用模擬讀取的結果');
  }

  const jump = (id: string) => {
    const el = $maybe(`#${id}`, root);
    if (!el) return;
    el.scrollIntoView({ block: 'start' });
    el.focus({ preventScroll: true });
  };
  const light = (path: string | undefined, onOff: boolean) => {
    const el = path && $maybe(`[data-mark="${CSS.escape(path)}"]`, root);
    if (!el) return;
    el.classList.toggle('is-on', onOff || path === editing);
    if (onOff) reveal(el);
  };
  /** 原文比畫面寬的時候（手機），把標起來的值捲進框裡。只捲原文，不動整頁。 */
  const reveal = (el: HTMLElement) => {
    const paper = el.closest('.paper');
    if (!paper) return;
    const [box, frame] = [el.getBoundingClientRect(), paper.getBoundingClientRect()];
    if (box.right > frame.right || box.left < frame.left) paper.scrollLeft += box.left - frame.left - 40;
  };
  const val = <T extends HTMLElement & { value: string }>(sel: string) => $maybe<T>(sel, root)?.value ?? '';
  const keepForm = () => {
    form = {
      ...form,
      note: $maybe('#note', root) ? val<HTMLTextAreaElement>('#note') : form.note,
      poId: $maybe('#po-pick', root) ? val<HTMLSelectElement>('#po-pick') : form.poId,
    };
  };

  const offs = [
    on(root, 'click', '[data-open]', (e, el) => {
      e.preventDefault();
      setQuery({ invoice: el.dataset.open ?? null });
    }),
    on(root, 'click', '#to-list', () => setQuery({ invoice: null })),
    on(root, 'click', '[data-at]', (_e, el) => setQuery({ at: el.dataset.at ?? null })),
    on(root, 'click', '[data-day]', (_e, el) => setQuery({ day: el.dataset.day ?? null, at: readFilter(route).at === 'mine' ? 'all' : readFilter(route).at })),
    on(root, 'click', '[data-role]', (_e, el) => store.setPrefs({ role: el.dataset.role as RoleId })),
    on(root, 'click', '[data-jump]', (_e, el) => jump(el.dataset.jump ?? '')),
    on(root, 'click', '#do-read', () => void read()),
    on(root, 'click', '#do-post', () => {
      fresh = selected()?.id ?? '';
      if (act((id) => store.run((d) => postInvoice(d, store.prefs.role, id)), '填完並比對過了', toast)) jump('post');
    }),
    on(root, 'click', '#confirm-fields', () => act((id) => store.run((d) => confirmFields(d, store.prefs.role, id)), '已確認欄位', toast)),
    on(root, 'click', 'button[data-path]', (_e, el) => {
      editing = el.dataset.path as FieldPath;
      fieldError = '';
      render();
      const input = $<HTMLInputElement>('#edit-input', root);
      input.focus();
      input.select();
      light(el.dataset.path, true);
    }),
    on(root, 'click', '[data-cancel]', () => {
      const path = editing;
      editing = null;
      fieldError = '';
      render();
      $maybe(`[data-fk="f:${path}"]`, root)?.focus();
    }),
    on(root, 'submit', 'form[data-edit]', (e) => {
      e.preventDefault();
      const path = editing;
      if (!path) return;
      const value = $<HTMLInputElement>('#edit-input', root).value;
      act(
        (id) => store.run((d) => fixField(d, store.prefs.role, id, path, value)),
        `已更正${pathName(path)}`,
        (why) => {
          fieldError = why;
        },
      );
    }),
    on(root, 'change', 'input[name="kind"]', (_e, el) => {
      keepForm();
      form = { ...form, kind: (el as HTMLInputElement).value, error: '' };
      render();
    }),
    on(root, 'click', '[data-sample]', (_e, el) => {
      $<HTMLTextAreaElement>('#note', root).value = el.dataset.sample ?? '';
    }),
    on(root, 'submit', '#judge-form', (e) => {
      e.preventDefault();
      keepForm();
      const { kind, note, poId } = form as Form & { kind: Option['kind'] };
      const { role } = store.prefs;
      act(
        (id) =>
          store.run((d) => {
            if (kind === 'assign') return assignOrder(d, role, id, poId);
            if (kind === 'ask-buyer') return askFor(d, role, id, 'buyer');
            if (kind === 'ask-wh') return askFor(d, role, id, 'wh');
            if (kind === 'escalate') return escalate(d, role, id, note);
            return decide(d, role, id, kind, note);
          }),
        `已${SUBMIT[kind]}`,
        inForm,
      );
    }),
    on(root, 'submit', '#reply-form', (e) => {
      e.preventDefault();
      keepForm();
      const { kind, note } = form;
      act((id) => store.run((d) => replyAsk(d, store.prefs.role, id, kind === 'agree', note)), '已回覆', inForm);
    }),
    on(root, 'submit', '#approve-form', (e) => {
      e.preventDefault();
      keepForm();
      const { kind, note } = form;
      act((id) => store.run((d) => approve(d, store.prefs.role, id, kind === 'yes', note)), kind === 'yes' ? '已同意付款' : '已退給應付會計', inForm);
    }),
    on(root, 'mouseover', '[data-path]', (_e, el) => light(el.dataset.path, true)),
    on(root, 'mouseout', '[data-path]', (_e, el) => light(el.dataset.path, false)),
    on(root, 'focusin', '[data-path]', (_e, el) => light(el.dataset.path, true)),
    on(root, 'focusout', '[data-path]', (_e, el) => light(el.dataset.path, false)),
    store.subscribe((kind) => kind === 'state' && render()),
  ];
  render();
  const first = $maybe('#record', root);
  if (first) scrollToTop(first);
  return {
    route(next) {
      const before = selected()?.id;
      route = next;
      if (selected()?.id !== before) resetForms();
      render();
      const now = $maybe('#record', root);
      if (now && selected()?.id !== before) {
        scrollToTop(now);
        now.focus({ preventScroll: true });
      }
    },
    destroy: () => {
      alive = false;
      for (const off of offs) off();
    },
  };
}
