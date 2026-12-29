// 建置後的大小檢查。執行：bun run build && bun run check:bundle
//
// 四件事：
//   1. 首屏會下載的檔案（index.html 直接引用的 JS、CSS 與它們靜態 import 的 chunk）不能超過預算。
//   2. 總覽以外的 6 頁各自是一個 chunk，而且不在首屏裡。
//   3. three.js 只在 3D 圖自己的 chunk 裡：不在首屏，也沒有混進別的頁面。
//   4. 讀取服務（worker/）的程式不會被帶進網頁。

import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { gzipSync } from 'node:zlib';

const DIST = 'dist';
/** gzip 之後的上限，單位是位元組。 */
// 首屏的 JS 包含整份假資料：它是這個 Demo 的「資料庫」，所有頁面讀同一份。
const BUDGET = { initialJs: 35_000, initialCss: 8_500, anyChunk: 15_000, scene: 150_000 };
/** three.js 裡一定會有的字串。 */
const THREE_ONLY = /WebGLRenderer/;
/** 只會出現在 worker/src/ 裡的字串。 */
const WORKER_ONLY = /max_completion_tokens|enable_thinking/;

/** 要延遲載入的頁面，對應 src/ui/shell.ts 的 PAGES。 */
const LAZY_PAGES = ['invoices', 'orders', 'rules', 'log', 'rbac', 'about'];

const read = (file: string) => readFileSync(join(DIST, file));
const gz = (file: string) => gzipSync(read(file)).length;
const kb = (bytes: number) => `${(bytes / 1000).toFixed(1)} kB`;

const index = read('index.html').toString();
const referenced = [...index.matchAll(/(?:src|href)="\.\/(assets\/[^"]+\.(?:js|css))"/g)].map((m) => m[1]);

// 從進入點沿著靜態 import 往下找（動態 import() 不算，那些是點到才下載的）
const initial = new Set<string>(referenced);
const queue = referenced.filter((f) => f.endsWith('.js'));
for (let file = queue.pop(); file; file = queue.pop()) {
  const code = read(file).toString();
  for (const match of code.matchAll(/(?:import|from)\s*"\.\/([^"]+\.js)"/g)) {
    const dep = `assets/${match[1]}`;
    if (!initial.has(dep)) {
      initial.add(dep);
      queue.push(dep);
    }
  }
}

const problems: string[] = [];
let js = 0;
let css = 0;
console.log('首屏會下載的檔案（gzip）');
for (const file of [...initial].sort()) {
  const size = gz(file);
  if (file.endsWith('.js')) js += size;
  else css += size;
  console.log(`  ${kb(size).padStart(9)}  ${file}`);
}
console.log(`  JS 合計 ${kb(js)}（上限 ${kb(BUDGET.initialJs)}）、CSS 合計 ${kb(css)}（上限 ${kb(BUDGET.initialCss)}）`);
if (js > BUDGET.initialJs) problems.push(`首屏 JS ${kb(js)} 超過上限 ${kb(BUDGET.initialJs)}`);
if (css > BUDGET.initialCss) problems.push(`首屏 CSS ${kb(css)} 超過上限 ${kb(BUDGET.initialCss)}`);

console.log('\n其餘 chunk（點到才下載，gzip）');
for (const name of readdirSync(join(DIST, 'assets')).sort()) {
  const file = `assets/${name}`;
  if (initial.has(file) || !/\.(js|css)$/.test(name)) continue;
  const size = gz(file);
  console.log(`  ${kb(size).padStart(9)}  ${file}`);
  const limit = name.startsWith('scene-') ? BUDGET.scene : BUDGET.anyChunk;
  if (size > limit) problems.push(`${file} ${kb(size)} 超過單一 chunk 上限 ${kb(limit)}`);
}

const assets = readdirSync(join(DIST, 'assets'));
for (const name of assets) if (name.endsWith('.js') && WORKER_ONLY.test(read(`assets/${name}`).toString())) problems.push(`${name} 裡有讀取服務的程式`);
for (const name of assets)
  if (name.endsWith('.js') && THREE_ONLY.test(read(`assets/${name}`).toString()) !== name.startsWith('scene-'))
    problems.push(`${name}：three.js 應該只在 scene 這個 chunk 裡`);
for (const page of LAZY_PAGES) {
  const chunk = assets.find((name) => name.startsWith(`${page}-`) && name.endsWith('.js'));
  if (!chunk) problems.push(`找不到「${page}」頁的 chunk；它應該各自切開`);
  else if (initial.has(`assets/${chunk}`)) problems.push(`「${page}」頁被帶進首屏了`);
}

if (problems.length) {
  console.error(`\n大小檢查沒過：\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log('\n大小檢查通過');
