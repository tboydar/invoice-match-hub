import { expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { toCsv } from '../../src/core/csv';

// 對原始碼與文件本身的約定：不放金鑰、不留半成品、用字和樣式守同一套規矩。

const files = (dir: string, kind: RegExp): string[] =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => kind.test(f))
    .map((f) => `${dir}/${f}`);
const CODE = [...files('src', /\.(ts|css)$/), ...files('worker', /\.(ts|jsonc)$/).filter((f) => !f.includes('.wrangler'))];
const WORDS = [...files('src', /\.ts$/), ...files('docs', /\.md$/), 'README.md', 'index.html'];
const find = (list: string[], what: RegExp) =>
  list.flatMap((f) => [...readFileSync(f, 'utf8').matchAll(new RegExp(what, `${what.flags.replace('g', '')}g`))].map((m) => `${f}: ${m[0]}`));

test('沒有帳號編號、權杖或金鑰', () => {
  // Cloudflare 的帳號編號是 32 位十六進位，權杖是 40 位英數字
  const all = [...CODE, ...WORDS, 'package.json', 'vite.config.ts', '.github/workflows/deploy.yml'];
  expect(find(all, /\b[0-9a-f]{32}\b|\bsk-[\w-]{16,}|\bgh[pousr]_\w{20,}|\b(?=[\w-]*\d)(?=[\w-]*[a-z])(?=[\w-]*[A-Z])[\w-]{40}\b/)).toEqual([]);
  expect(find(all, /account_id"?\s*[:=]\s*"/)).toEqual([]);
});

test('沒有半成品與除錯訊息', () => {
  expect(find(CODE, /TODO|FIXME|XXX|debugger|console\.log/)).toEqual([]);
});

test('沒有不講具體內容的宣傳詞，也沒有表情符號', () => {
  expect(find(WORDS, /賦能|一站式|無縫|智慧化|次世代|打造|顛覆|革命性|全方位/)).toEqual([]);
  expect(find(WORDS, /\p{Extended_Pictographic}/u).filter((hit) => !/[©®™↔]/.test(hit))).toEqual([]);
});

test('樣式：沒有漸層、毛玻璃、發光，圓角最多 4px', () => {
  const css = readFileSync('src/styles/main.css', 'utf8');
  expect(css.match(/gradient\(|backdrop-filter|box-shadow|text-shadow|filter:\s*blur/g)).toBeNull();
  const radii = [...css.matchAll(/(?:border-radius|--r):\s*([^;]+);/g)].flatMap((m) => m[1].split(' '));
  expect(radii.length).toBeGreaterThan(0);
  for (const r of radii) expect(r).toMatch(/^(var\(--r\)|0|[1-4]px|50%)$/);
});

test('CSV：逗號、引號、換行要包起來，像公式的文字不能被執行', () => {
  expect(
    toCsv([
      ['a', 1],
      ['x,y', '他說"好"'],
      ['=1+1', '-5'],
      ['一\n二', -5],
    ]),
  ).toBe('a,1\r\n"x,y","他說""好"""\r\n\'=1+1,\'-5\r\n"一\n二",-5');
});
