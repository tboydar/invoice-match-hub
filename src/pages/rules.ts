import { checkRules, previewRules, RULE_KEYS, RULE_NAME, saveRules } from '../core/flow';
import { ISSUE_NAME, isBlocking } from '../core/match';
import { href } from '../core/router';
import { priceGaps } from '../core/stats';
import { can, store } from '../core/store';
import type { IssueCode, RuleKey } from '../core/types';
import { key } from '../ui/chart';
import { $, $maybe, html, num, offAll, on, type Safe, setHtml, toast } from '../ui/dom';
import type { PageHandle } from '../ui/shell';
import { attr, invoiceLink, kindTag, logItem, money, pageHead, panel } from '../ui/widgets';

// 比對規則：差多少可以由程式放行、差多少可以由應付會計決定。存檔前先試算會影響哪些發票。

const HINT: Record<RuleKey, string> = {
  pricePct: '和下一項要同時符合，才算在容許範圍內',
  priceAmt: '避免數量很大時，很小的單價差累積成一大筆',
  qtyOver: '0 代表收多少付多少',
  taxAmt: '各家四捨五入的做法不同，通常差 1 元',
  limit: '超過就要會計主管核准',
};
/** 這些情形和金額大小無關，一律停下來，所以沒有開放調整。 */
const FIXED: Partial<Record<IssueCode, string>> = {
  BUYER: '發票開給別家公司，不能付',
  SUPPLIER: '發票的賣方和採購單的供應商不同，要先弄清楚錢該付給誰',
  DUP: '同一個發票號碼已經收過',
  NO_PO: '找不到採購單，沒有可以比的對象',
  NO_GR: '還沒有驗收，不知道貨到了沒有',
  UNMAPPED: '採購單裡沒有這個品項',
};

// 兩項限制都用對數刻度：從差 0.5% 到差 17%，在同一張圖上才都看得清楚
const AXIS = {
  pct: { from: 0.1, to: 30, ticks: [0.1, 1, 10] },
  amount: { from: 10, to: 10_000, ticks: [10, 100, 1000, 10_000] },
};
const place = (n: number, { from, to }: { from: number; to: number }): number =>
  Math.max(0, Math.min(100, (Math.log(Math.max(n, from) / from) / Math.log(to / from)) * 100));
const GAP = {
  in: { tone: 'auto', name: '在範圍內，單價這一項由程式放行' },
  out: { tone: 'wait', name: '超出範圍，停下來等人' },
  decided: { tone: 'human', name: '已經有人決定過，改規則不影響' },
} as const;

/** 每一點是發票上的一列。左下角的方框是容許範圍，兩項限制都沒超過才會在裡面。 */
function gapPlot(rules: Record<'pricePct' | 'priceAmt', number>): Safe {
  const gaps = priceGaps(store.state, rules);
  const size = `width:${place(rules.pricePct, AXIS.pct)}%;height:${place(rules.priceAmt, AXIS.amount)}%`;
  return html`<figure class="gaps"><figcaption><h3>單價比採購單高的發票，落在範圍內還是外</h3>
      <ul class="legend">${(['in', 'out', 'decided'] as const).map((k) => html`<li>${key(GAP[k].tone)}${GAP[k].name} <b class="num" data-gap="${k}">${gaps.filter((g) => g.result === k).length}</b></li>`)}</ul></figcaption>
    <div class="plot"><div class="plot-area">
      ${AXIS.amount.ticks.map((n) => html`<span class="plot-y num" style="bottom:${place(n, AXIS.amount)}%">${num(n)}</span>`)}
      ${AXIS.pct.ticks.map((n) => html`<span class="plot-x num" style="left:${place(n, AXIS.pct)}%">${n}%</span>`)}
      <span class="plot-ok" style="${size}"><span>容許範圍</span></span>
      ${gaps.map((g) => {
        const at = `left:${place(g.pct, AXIS.pct)}%;bottom:${place(g.amount, AXIS.amount)}%`;
        const tip = `${money(g.amount)}，高 ${g.pct.toFixed(1)}%\n${g.id}　${g.name}\n${GAP[g.result].name}`;
        const face = html`<i class="tone-${GAP[g.result].tone}"></i><span class="num">${g.id.slice(-3)}</span>`;
        // 管理員看得到規則，但沒有打開發票的權限
        return can('page.invoices')
          ? html`<a class="dot" href="${href('/invoices', { invoice: g.id })}" style="${at}" data-tip="${tip}">${face}</a>`
          : html`<span class="dot" tabindex="0" role="img" aria-label="${tip}" style="${at}" data-tip="${tip}">${face}</span>`;
      })}
    </div><p class="plot-name-y">一列差多少元</p><p class="plot-name-x">單價高出多少</p></div></figure>`;
}

export function mount(root: HTMLElement): PageHandle {
  let draft = Object.fromEntries(RULE_KEYS.map((k) => [k, String(store.state.rules[k])])) as Record<RuleKey, string>;
  let note = '';
  let error = '';
  const values = () => Object.fromEntries(RULE_KEYS.map((k) => [k, draft[k].trim() === '' ? Number.NaN : Number(draft[k])])) as Record<RuleKey, number>;

  function impact(): Safe {
    const patch = values();
    const bad = checkRules(patch);
    if (bad) return html`<p class="error">${bad}</p>`;
    const { total, before, after } = previewRules(store.state, patch);
    const freed = before.filter((id) => !after.includes(id));
    const caught = after.filter((id) => !before.includes(id));
    const list = (ids: string[]) => ids.map((id, i) => html`${i ? '、' : ''}${invoiceLink(id)}`);
    return html`<p>用這組規則，已經比對過而且沒有人決定過的 ${num(total)} 張裡，要人判斷的會從 <b class="num" id="need-before">${before.length}</b> 張變成 <b class="num" id="need-after">${after.length}</b> 張。</p>
      ${freed.length ? html`<p>改由程式放行：${list(freed)}</p>` : ''}${caught.length ? html`<p>改成停下來等人：${list(caught)}</p>` : ''}
      ${!freed.length && !caught.length ? html`<p class="muted">沒有發票會受影響。</p>` : ''}`;
  }

  const gaps = (): Safe => (checkRules(values()) ? html`` : gapPlot(values()));

  function render(): void {
    const { state } = store;
    const editable = can('rules.edit');
    const history = state.log.filter((e) => e.action === '修改比對規則');
    setHtml(
      root,
      html`<div class="page">${pageHead('比對規則', `目前是 v${state.rules.version}。模型不參與比對，差多少可以放行，由這一頁的數字決定。`)}
      ${panel(
        'tolerance',
        '容許範圍與上限',
        editable ? '改了數字，下面會先試算影響' : '只有流程管理員可以改',
        html`<form id="rules-form" class="panel-body"><div class="rules">${RULE_KEYS.map(
          (k) =>
            html`<div class="rule"><label for="r-${k}">${RULE_NAME[k].name}</label><span class="rule-in"><input id="r-${k}" data-rule="${k}" type="number" class="num" min="0" max="${RULE_NAME[k].max}" step="${RULE_NAME[k].step}" value="${draft[k]}" ${attr('disabled', !editable)}>${RULE_NAME[k].unit}</span><span class="hint">${HINT[k]}</span></div>`,
        )}</div>
        ${can('amount.view') ? html`<div id="gaps">${gaps()}</div>` : ''}
        ${
          editable
            ? html`<div class="callout" id="impact" aria-live="polite">${impact()}</div>
              <div class="field"><label for="rule-note">為什麼改</label><textarea id="rule-note" rows="2" maxlength="200">${note}</textarea><button type="button" class="link" id="rule-sample">帶入範例：年底漲價的品項多，先放寬</button></div>
              ${error ? html`<p class="error" role="alert">${error}</p>` : ''}
              <p><button class="btn btn-primary">存成 v${state.rules.version + 1} 並重新比對</button></p>`
            : ''
        }</form>`,
      )}
      ${panel(
        'fixed',
        '一律停下來，不開放調整',
        kindTag('code'),
        html`<dl class="defs">${(Object.keys(FIXED) as IssueCode[]).filter(isBlocking).map((c) => html`<div><dt>${ISSUE_NAME[c]}</dt><dd>${FIXED[c]}</dd></div>`)}</dl>`,
      )}
      ${panel('rule-log', '修改紀錄', `${history.length} 筆`, history.length ? html`<ol class="log">${history.map((e) => logItem(e, true))}</ol>` : html`<p class="panel-body muted">還沒有人改過。</p>`)}
      </div>`,
    );
  }

  const offs = [
    on(root, 'input', '[data-rule]', (_e, el) => {
      draft[el.dataset.rule as RuleKey] = (el as HTMLInputElement).value;
      setHtml($('#impact', root), impact());
      const box = $maybe('#gaps', root);
      if (box && !checkRules(values())) setHtml(box, gaps());
    }),
    on(root, 'input', '#rule-note', (_e, el) => {
      note = (el as HTMLTextAreaElement).value;
    }),
    on(root, 'click', '#rule-sample', () => {
      note = '年底漲價的品項多，先放寬';
      const box = $maybe<HTMLTextAreaElement>('#rule-note', root);
      if (box) box.value = note;
    }),
    on(root, 'submit', '#rules-form', (e) => {
      e.preventDefault();
      const kept = note;
      error = '';
      note = '';
      const result = store.run((d) => saveRules(d, store.prefs.role, values(), kept));
      if (result.ok) {
        toast(`規則已存成 v${store.state.rules.version}`);
        return;
      }
      error = result.why;
      note = kept;
      render();
    }),
    store.subscribe((kind) => {
      if (kind !== 'state') return;
      draft = Object.fromEntries(RULE_KEYS.map((k) => [k, String(store.state.rules[k])])) as Record<RuleKey, string>;
      render();
    }),
  ];
  render();
  return { destroy: () => offAll(offs) };
}
