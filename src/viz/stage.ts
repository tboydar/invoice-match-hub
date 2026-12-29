import { ownerOf } from '../core/flow';
import { ROLE_NAME } from '../core/rbac';
import { href, navigate } from '../core/router';
import { type FlowItem, flowItems, STOPS, type Stop, sellerName, TONES, todoText } from '../core/stats';
import { can, store } from '../core/store';
import { $, html, offAll, on, type Safe, setHtml } from '../ui/dom';
import { money } from '../ui/widgets';
import type { FlowScene } from './scene';

// 「今天的發票走到哪裡」那張圖。同一份資料有兩種畫法：
//   平面圖：HTML 做的，一定會先畫出來。手機、不支援 WebGL、設定了「減少動態效果」的人看到的就是它。
//   3D 圖：three.js 畫的（scene.ts）。條件都符合才下載，載好了才換上去；壞了就換回平面圖。

type View = '3d' | 'flat';

/** 上面一排在等人，下面一排是程式自己走的主線。 */
const LANES: { name: string; stops: Stop[] }[] = [
  { name: '在等人', stops: ['fix', 'ap', 'buyer', 'wh', 'lead'] },
  { name: '程式走的主線', stops: ['new', 'ready', 'done'] },
];

const wide = window.matchMedia('(min-width: 760px)');
const still = window.matchMedia('(prefers-reduced-motion: reduce)');

/** 使用者自己按過的選擇，換頁再回來還在。 */
let choice: View | null = null;
let gl: { canvas: HTMLCanvasElement; context: WebGL2RenderingContext } | null | undefined;
let lib: typeof import('./scene') | null = null;

/** 瀏覽器給不給 WebGL。整個網站只要一次，之後都用同一塊畫布，不會愈開愈多。 */
function webgl(): typeof gl {
  if (gl !== undefined) return gl;
  const canvas = document.createElement('canvas');
  const context = canvas.getContext('webgl2', { alpha: true, antialias: true, premultipliedAlpha: true });
  gl = context ? { canvas, context } : null;
  return gl;
}

const possible = (): boolean => wide.matches && !!webgl();
const wanted = (): View => {
  if (!possible()) return 'flat';
  const saving = (navigator as { connection?: { saveData?: boolean } }).connection?.saveData;
  return choice ?? (still.matches || saving ? 'flat' : '3d');
};

/** 滑鼠移到一張發票上看到的字。金額要有權限才寫。 */
function describe(id: string): string {
  const inv = store.state.invoices.find((i) => i.id === id);
  if (!inv) return id;
  const owner = ownerOf(inv);
  const total = can('amount.view') && inv.fields?.total ? `，${money(inv.fields.total)}` : '';
  const todo = todoText(inv);
  return `${id}\n${sellerName(store.state, inv)}${total}\n${owner && todo ? `輪到${ROLE_NAME[owner]}：${todo}` : '已經結案'}`;
}

function flatMap(items: FlowItem[]): Safe {
  const open = can('page.invoices');
  const nameOf = Object.fromEntries(STOPS.map((s) => [s.id, s.name])) as Record<Stop, string>;
  const toneName = Object.fromEntries(TONES.map((t) => [t.id, t.name]));
  return html`${LANES.map(
    ({ name, stops }, row) =>
      html`<div class="lane ${row ? 'is-main' : 'is-side'}"><h3>${name}</h3><ol>${stops.map((stop) => {
        const here = items.filter((i) => i.stop === stop);
        return html`<li class="pad ${here.length ? '' : 'is-empty'}" data-stop="${stop}"><p><b class="num">${here.length}</b> ${nameOf[stop]}</p>
        <div class="leaves">${here.map((i) => {
          const face = html`${i.id.slice(-3)}`;
          return open
            ? html`<a class="leaf num tone-${i.tone}" href="${href('/invoices', { invoice: i.id })}" data-tip="${describe(i.id)}" aria-label="${i.id}，${toneName[i.tone]}">${face}</a>`
            : html`<span class="leaf num tone-${i.tone}" data-tip="${describe(i.id)}">${face}</span>`;
        })}</div></li>`;
      })}</ol></div>`,
  )}`;
}

const summary = (items: FlowItem[]): string =>
  `今天 ${items.length} 張發票：${STOPS.map((s) => `${s.name} ${items.filter((i) => i.stop === s.id).length} 張`).join('、')}。`;

export interface Stage {
  /** 資料變了，把圖更新到現在的樣子。 */
  update(): void;
  destroy(): void;
}

export function mountStage(host: HTMLElement): Stage {
  let scene: FlowScene | null = null;
  let gone = false;

  setHtml(
    host,
    html`<div class="stage-bar"><p id="stage-how"></p>
      <div class="seg" id="stage-switch" role="group" aria-label="這張圖怎麼畫" hidden><button type="button" id="view-3d">3D</button><button type="button" id="view-flat">平面</button></div></div>
    <div class="stage-view" id="stage-view"><div class="map" id="map"></div><div class="scene" id="scene" role="img" hidden></div></div>`,
  );
  const map = $('#map', host);
  const box = $('#scene', host);

  function label(view: View): void {
    $('#stage-view', host).dataset.view = view;
    map.hidden = view === '3d';
    box.hidden = view === 'flat';
    $('#stage-switch', host).hidden = !possible();
    $('#view-3d', host).setAttribute('aria-pressed', String(view === '3d'));
    $('#view-flat', host).setAttribute('aria-pressed', String(view === 'flat'));
    $('#stage-how', host).textContent =
      view === '3d'
        ? '一張紙是一張發票。直走到底的由程式放行，轉進後面各格的在等那個人，疊得越高等得越多。拖曳可以換角度。'
        : '一格是一張發票。下面那排由程式往右走到結案，停在上面各格的在等那個人。';
  }

  function drop(): void {
    scene?.destroy();
    scene = null;
  }

  function fallBack(): void {
    gl = null; // 這次開網頁不再試，避免一直壞一直試
    drop();
    label('flat');
  }

  function build(): void {
    if (gone || scene || !lib || !gl || wanted() === 'flat') return;
    label('3d');
    try {
      scene = lib.createScene(box, gl.canvas, gl.context, {
        still: still.matches,
        describe,
        open: can('page.invoices') ? (id) => navigate('/invoices', { invoice: id }) : null,
        lost: fallBack,
      });
      scene.set(flowItems(store.state));
    } catch {
      fallBack();
    }
  }

  /** 該用 3D 就準備 3D；檔案還沒下載完之前，畫面上一直是平面圖。 */
  function choose(): void {
    if (wanted() === 'flat') {
      drop();
      label('flat');
    } else if (lib) build();
    else {
      label('flat');
      import('./scene').then(
        (mod) => {
          lib = mod;
          build();
        },
        () => label('flat'), // 網路斷了：平面圖還在，按「3D」可以再試一次
      );
    }
  }

  function update(): void {
    const items = flowItems(store.state);
    setHtml(map, flatMap(items));
    box.setAttribute('aria-label', summary(items));
    scene?.set(items);
  }

  const offs = [
    on(host, 'click', '#view-3d, #view-flat', (_e, el) => {
      choice = el.id === 'view-3d' ? '3d' : 'flat';
      choose();
    }),
  ];
  for (const query of [wide, still]) {
    const again = () => {
      drop();
      choose();
    };
    query.addEventListener('change', again);
    offs.push(() => query.removeEventListener('change', again));
  }
  update();
  choose();
  return {
    update,
    destroy: () => {
      gone = true;
      offAll(offs);
      drop();
    },
  };
}
