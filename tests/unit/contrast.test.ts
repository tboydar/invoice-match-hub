import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

// 直接讀 main.css 的設計代碼來算對比，改了顏色這裡就會重算。

const css = readFileSync('src/styles/main.css', 'utf8');
const TOKEN = new Map([...css.matchAll(/--([\w-]+):\s*(#[0-9a-f]{6});/g)].map((m) => [m[1], m[2]]));
const hex = (value: string) => {
  const found = value.startsWith('#') ? value : TOKEN.get(value);
  if (!found) throw new Error(`沒有這個顏色：${value}`);
  return found;
};
function luminance(color: string): number {
  const [r, g, b] = [1, 3, 5].map((i) => {
    const c = Number.parseInt(color.slice(i, i + 2), 16) / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function contrast(a: string, b: string): number {
  const [hi, lo] = [luminance(hex(a)), luminance(hex(b))].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
}

const SURFACES = ['paper', 'head', 'panel', 'hover'];
const PAIRS: [text: string, on: string[]][] = [
  ['ink', [...SURFACES, 'primary-tint', 'warn-tint']],
  ['ink-2', [...SURFACES, 'primary-tint', 'warn-tint']],
  ['ink-3', SURFACES],
  ['primary', [...SURFACES, 'primary-tint']],
  ['ok', ['panel', 'hover']],
  ['warn', ['panel', 'hover', 'warn-tint']],
  ['crit', ['panel', 'hover', 'warn-tint']],
  ['bar-ink', ['bar', 'primary', 'primary-2']],
  ['bar-ink-2', ['bar']],
];

test('文字和底色的對比都有 4.5:1', () => {
  expect(contrast('#000000', '#ffffff')).toBeCloseTo(21, 5);
  for (const [text, surfaces] of PAIRS)
    for (const on of surfaces) expect(`${text} on ${on}: ${contrast(text, on) >= 4.5 ? 'ok' : contrast(text, on).toFixed(2)}`).toBe(`${text} on ${on}: ok`);
});

test('同一條規則同時寫了文字色與底色的，也都有 4.5:1', () => {
  let checked = 0;
  for (const [, selector, body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const color = /(?:^|[\s;])color:\s*var\(--([\w-]+)\)/.exec(body)?.[1];
    const back = /background(?:-color)?:\s*var\(--([\w-]+)\)/.exec(body)?.[1];
    if (!color || !back) continue;
    checked++;
    expect(`${selector.trim()} ${contrast(color, back) >= 4.5 ? 'ok' : contrast(color, back).toFixed(2)}`).toEndWith(' ok');
  }
  expect(checked).toBeGreaterThan(5);
});

test('控制項的邊框和底色有 3:1', () => {
  for (const on of SURFACES) expect(contrast('edge', on)).toBeGreaterThanOrEqual(3);
  expect(contrast('bar-line', 'bar')).toBeGreaterThanOrEqual(3);
});

test('每個顏色都有用到，用到的都有定義', () => {
  const used = new Set([...css.matchAll(/var\(--([\w-]+)\)/g)].map((m) => m[1]));
  const defined = new Set([...css.matchAll(/^\s+--([\w-]+):/gm)].map((m) => m[1]));
  expect([...defined].filter((t) => !used.has(t))).toEqual([]);
  // --i 是登打動畫的順序，由頁面寫在元素上
  expect([...used].filter((t) => t !== 'i' && !defined.has(t))).toEqual([]);
});
