import { $$ } from './dom';

// 圖表的說明框，整個網站共用一個。
// 滑鼠移到 [data-tip] 上會出現；鍵盤停在 [data-tips] 這一組上，用方向鍵一個一個看，Esc 收起來。
// 內容用換行分開，第一行是最重要的那個數字或編號。

let box: HTMLElement | null = null;

/** x、y 是視窗座標，說明框放在這一點的上方；上面放不下就放下面。 */
export function showTip(text: string, x: number, y: number): void {
  if (!box?.isConnected) {
    box = document.createElement('div');
    box.className = 'tip';
    box.setAttribute('role', 'status');
    document.body.append(box);
  }
  box.replaceChildren(
    ...text.split('\n').map((line, i) => {
      const el = document.createElement(i ? 'span' : 'b');
      el.textContent = line;
      return el;
    }),
  );
  box.classList.add('is-show');
  const { width, height } = box.getBoundingClientRect();
  const left = Math.max(8, Math.min(x - width / 2, document.documentElement.clientWidth - width - 8));
  const above = y - height - 10;
  box.style.left = `${Math.round(left)}px`;
  box.style.top = `${Math.round(above < 8 ? y + 18 : above)}px`;
}

export function hideTip(): void {
  box?.classList.remove('is-show');
}

function showFor(el: Element): void {
  const r = el.getBoundingClientRect();
  showTip(el.getAttribute('data-tip') ?? '', r.left + r.width / 2, r.top);
}

/** 外框裝一次就好，之後重畫出來的圖也會有。 */
export function installTips(root: HTMLElement): void {
  /** 鍵盤正停在哪一個。停在那裡時捲動頁面，說明框要跟著走，不能不見（瀏覽器會自己捲到停下來的地方）。 */
  let held: Element | null = null;
  const unmark = () => {
    for (const el of $$('[data-tip].is-at', root)) el.classList.remove('is-at');
  };
  const clear = () => {
    held = null;
    unmark();
    hideTip();
  };
  const step = (group: Element, to: (now: number, last: number) => number) => {
    const items = $$('[data-tip]', group);
    if (!items.length) return;
    const last = items.length - 1;
    const next =
      items[
        Math.max(
          0,
          Math.min(
            last,
            to(
              items.findIndex((el) => el.classList.contains('is-at')),
              last,
            ),
          ),
        )
      ];
    unmark();
    next.classList.add('is-at');
    held = next;
    showFor(next);
  };
  const KEYS: Record<string, (now: number, last: number) => number> = {
    ArrowRight: (now) => now + 1,
    ArrowDown: (now) => now + 1,
    ArrowLeft: (now) => now - 1,
    ArrowUp: (now) => now - 1,
    Home: () => 0,
    End: (_now, last) => last,
  };

  root.addEventListener('pointerover', (e) => {
    const el = (e.target as Element).closest('[data-tip]');
    if (!el || e.pointerType === 'touch') return;
    held = null;
    unmark();
    showFor(el);
  });
  root.addEventListener('pointerout', (e) => {
    const from = (e.target as Element).closest('[data-tip]');
    if (from && !from.contains(e.relatedTarget as Node | null)) hideTip();
  });
  // 手機沒有滑鼠：點一下就出現
  root.addEventListener('click', (e) => {
    const el = (e.target as Element).closest('[data-tip]');
    if (el && !el.closest('a, button')) showFor(el);
    else hideTip();
  });
  root.addEventListener('focusin', (e) => {
    const el = e.target as Element;
    if (!el.matches(':focus-visible')) return;
    if (el.matches('[data-tips]')) step(el, (_now, last) => last);
    else if (el.matches('[data-tip]')) {
      held = el;
      showFor(el);
    }
  });
  root.addEventListener('focusout', clear);
  root.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') return clear();
    const el = e.target as Element;
    const to = KEYS[e.key];
    if (!to || !el.matches('[data-tips]')) return;
    e.preventDefault();
    step(el, to);
  });
  window.addEventListener(
    'scroll',
    () => {
      const at = held?.isConnected ? held.getBoundingClientRect() : null;
      if (held && at && at.bottom > 0 && at.top < window.innerHeight) showFor(held);
      else hideTip();
    },
    { passive: true },
  );
}
