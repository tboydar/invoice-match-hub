// 很小的畫面工具：安全的 HTML 樣板、事件委派、對話框與提示。
// 沒有用前端框架：每頁就是「資料 → HTML 字串」，資料變了就重畫該區塊。

/** 已經確認安全、可以直接放進 innerHTML 的 HTML。 */
export class Safe {
  constructor(readonly s: string) {}
  toString(): string {
    return this.s;
  }
}

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export function esc(text: unknown): string {
  return String(text).replace(/[&<>"']/g, (c) => ESC[c]);
}

function render(value: unknown): string {
  if (value == null || value === false || value === true) return '';
  if (value instanceof Safe) return value.s;
  if (Array.isArray(value)) return value.map(render).join('');
  return esc(value);
}

/**
 * 樣板標籤：${} 內的值一律先跳脫，只有 Safe（另一段 html``）才原樣插入。
 * 使用者輸入的文字（變更原因、退回說明…）因此不會變成 XSS。
 */
export function html(strings: TemplateStringsArray, ...values: unknown[]): Safe {
  let out = '';
  strings.forEach((part, i) => {
    out += part;
    if (i < values.length) out += render(values[i]);
  });
  return new Safe(out);
}

export const raw = (s: string): Safe => new Safe(s);

/**
 * 把一段 HTML 放進元素。重畫之前如果鍵盤焦點在裡面，重畫之後放回同一個控制項，
 * 這樣用鍵盤操作時，按了按鈕不會被丟回頁面最上面。
 * 控制項已經不在了（例如切換完成，按鈕跟著消失），就退到包著它的區塊，再不行就到內容區。
 */
export function setHtml(el: Element, content: Safe): void {
  const active = document.activeElement;
  const back: string[] = [];
  if ((active instanceof HTMLElement || active instanceof SVGElement) && el.contains(active)) {
    if (active.id) back.push(`#${CSS.escape(active.id)}`);
    else if (active.dataset.fk) back.push(`[data-fk="${CSS.escape(active.dataset.fk)}"]`);
    const region = active.parentElement?.closest('[id][tabindex="-1"]');
    if (region) back.push(`#${CSS.escape(region.id)}`, '#view');
  }
  el.innerHTML = content.s;
  for (const sel of back) {
    const target = document.querySelector<HTMLElement>(sel);
    target?.focus({ preventScroll: true });
    if (target && target === document.activeElement) return;
  }
}

/** 找一個一定存在的元素；找不到代表樣板寫錯了，直接丟錯。 */
export function $<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T {
  const el = root.querySelector<T>(sel);
  if (!el) throw new Error(`找不到元素：${sel}`);
  return el;
}

export function $maybe<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T | null {
  return root.querySelector<T>(sel);
}

export function $$<T extends Element = HTMLElement>(sel: string, root: ParentNode = document): T[] {
  return Array.from(root.querySelectorAll<T>(sel));
}

/** 把元素捲到畫面上方；已經在上半部就不動，頁首才不會被推出去。 */
export function scrollToTop(el: Element): void {
  const { top } = el.getBoundingClientRect();
  if (top < 0 || top > window.innerHeight * 0.4) el.scrollIntoView({ block: 'start' });
}

/**
 * 重畫一個可以捲動的清單，捲動位置不變，而且 anchor 那一列留在原來的高度。
 * 打開詳情時清單會變窄、各列變高，只還原捲動位置的話，剛點的那一列會從游標底下跑掉。
 */
export function keepPlace(box: string, anchor: string | null, root: HTMLElement, redraw: () => void): void {
  const offset = (): number | null => {
    const wrap = $maybe(box, root);
    const row = anchor ? wrap?.querySelector(anchor) : null;
    return wrap && row ? row.getBoundingClientRect().top - wrap.getBoundingClientRect().top : null;
  };
  const old = $maybe(box, root);
  const [top, left, was] = [old?.scrollTop ?? 0, old?.scrollLeft ?? 0, offset()];
  redraw();
  const next = $maybe(box, root);
  if (!next) return;
  next.scrollLeft = left;
  next.scrollTop = top;
  const now = offset();
  if (was !== null && now !== null) next.scrollTop += now - was;
}

/** 事件委派：在 root 上聽一次，就能處理之後重畫出來的元素。回傳取消函式。 */
export function on<K extends keyof HTMLElementEventMap>(
  root: HTMLElement,
  type: K,
  selector: string,
  handler: (event: HTMLElementEventMap[K], target: HTMLElement) => void,
): () => void {
  const listener = (event: HTMLElementEventMap[K]) => {
    const target = (event.target as Element | null)?.closest<HTMLElement>(selector);
    if (target && root.contains(target)) handler(event, target);
  };
  root.addEventListener(type, listener as EventListener);
  return () => root.removeEventListener(type, listener as EventListener);
}

/** 頁面卸載時一次拆掉所有監聽。 */
export function offAll(offs: (() => void)[]): void {
  for (const off of offs) off();
}

let toastTimer = 0;
export function toast(message: string): void {
  let el = document.getElementById('toast');
  if (!el) {
    el = document.createElement('div');
    el.id = 'toast';
    el.setAttribute('role', 'status');
    el.setAttribute('aria-live', 'polite');
    document.body.appendChild(el);
  }
  const box = el;
  box.textContent = message;
  box.className = 'toast is-show';
  clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => box.classList.remove('is-show'), 3200);
}

/** 開啟對話框（原生 <dialog>，自帶焦點管理與 Esc 關閉）。回傳關閉函式。 */
export function openModal(content: Safe, onReady?: (dialog: HTMLDialogElement, close: () => void) => void): () => void {
  const dialog = document.createElement('dialog');
  dialog.className = 'modal';
  dialog.innerHTML = content.s;
  document.body.appendChild(dialog);
  const close = () => {
    if (dialog.open) dialog.close();
    dialog.remove();
  };
  dialog.addEventListener('close', () => dialog.remove());
  dialog.addEventListener('click', (e) => {
    if (e.target === dialog || (e.target as Element).closest('[data-close]')) close();
  });
  dialog.showModal();
  onReady?.(dialog, close);
  return close;
}

/** 整數加千分位。 */
export function num(value: number, digits = 0): string {
  return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

/** 百分比，一位小數：96.4%。 */
export function pct(ratio: number): string {
  return `${num(ratio * 100, 1)}%`;
}
