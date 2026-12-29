import { TONES, type Tone } from '../core/stats';
import { html, num, type Safe } from './dom';

// 網站上的圖表。都是 HTML 元素加 CSS，沒有用圖表套件：文字跟著系統字級，手機上會自己變窄。
// 顏色只有四種，意思在每一張圖都一樣（core/stats.ts 的 Tone），文字一律用一般的文字色。
// 每一張圖的數字也都在旁邊的文字或表格裡，看不到圖的人不會少看到東西。

const TONE_NAME = Object.fromEntries(TONES.map((t) => [t.id, t.name])) as Record<Tone, string>;

export const key = (tone: Tone): Safe => html`<i class="key tone-${tone}" aria-hidden="true"></i>`;

export const legend = (tones: Tone[]): Safe => html`<ul class="legend">${tones.map((t) => html`<li>${key(t)}${TONE_NAME[t]}</li>`)}</ul>`;

export interface Part {
  /** plain 是單純比大小的灰色，沒有狀態的意思。 */
  tone: Tone | 'plain';
  value: number;
}

/** 一條分段的長條：每一段佔全部的多少。數字要另外寫在旁邊。 */
export const segbar = (parts: Part[]): Safe =>
  html`<span class="segbar" aria-hidden="true">${parts.filter((p) => p.value > 0).map((p) => html`<i class="tone-${p.tone}" style="flex-grow:${p.value}"></i>`)}</span>`;

/** 完成了多少：灰色是已經完成的部分。 */
export const meter = (done: number, all: number): Safe =>
  html`<span class="meter" aria-hidden="true"><i style="width:${all ? Math.min(100, (done / all) * 100) : 0}%"></i></span>`;

/** 「3 張結案、2 張在等人」這種句子，給說明框和報讀軟體用。 */
export const partsText = (parts: Part[]): string =>
  parts
    .filter((p) => p.value > 0)
    .map((p) => `${p.tone === 'plain' ? '' : TONE_NAME[p.tone]} ${num(p.value)}`)
    .join('、');

export interface DayColumn {
  /** 說明框和表格用的完整日期。 */
  name: string;
  /** 橫軸上要寫的短日期；太擠的時候只寫其中幾個。 */
  tick: string;
  total: number;
  parts: Part[];
}

/** 直的長條圖，一天一條，由下往上疊。用鍵盤可以一天一天看。 */
export function dayColumns(label: string, rows: DayColumn[]): Safe {
  const top = Math.max(5, Math.ceil(Math.max(0, ...rows.map((r) => r.total)) / 5) * 5);
  const lines = Array.from({ length: top / 5 + 1 }, (_, i) => i * 5);
  const last = rows.length - 1;
  return html`<div class="cols" role="img" aria-label="${label}" tabindex="0" data-tips>
    <div class="cols-axis" aria-hidden="true">${lines.map((n) => html`<span class="num" style="bottom:${(n / top) * 100}%">${n}</span>`)}</div>
    <div class="cols-plot">${rows.map(
      (r, i) => html`<div class="col" data-tip="${`${r.total} 張\n${r.name}${r.total ? `\n${partsText(r.parts)}` : ''}`}">
        <div class="col-stack" style="height:${(r.total / top) * 100}%">${r.parts.filter((p) => p.value > 0).map((p) => html`<i class="tone-${p.tone}" style="flex-grow:${p.value}"></i>`)}${
          i === last ? html`<b class="col-n num">${r.total}</b>` : ''
        }</div>${r.tick ? html`<span class="col-tick num">${r.tick}</span>` : ''}</div>`,
    )}</div></div>`;
}

export interface BarRow {
  name: string;
  parts: Part[];
  /** 寫在長條尾端的字。 */
  text: Safe | string;
}

/** 橫的長條圖，長的在上面。數字直接寫在尾端，所以不用另外附表格。 */
export function rankBars(rows: BarRow[]): Safe {
  const sum = (r: BarRow) => r.parts.reduce((n, p) => n + p.value, 0);
  const max = Math.max(1, ...rows.map(sum));
  return html`<dl class="bars">${rows.map(
    (r) =>
      html`<div><dt>${r.name}</dt><dd><span class="bar-room"><span class="bar" style="width:${(sum(r) / max) * 100}%">${segbar(r.parts)}</span></span><span class="bar-text">${r.text}</span></dd></div>`,
  )}</dl>`;
}
