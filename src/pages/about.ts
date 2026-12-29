import { PERM_NAME, type Perm, ROLE_NAME, ROLES } from '../core/rbac';
import { READER_URL } from '../core/reader';
import { href } from '../core/router';
import { SCENARIOS, startScenario } from '../core/scenario';
import { can, store } from '../core/store';
import type { ActorKind, ScenarioId } from '../core/types';
import { APP_COMMIT, APP_VERSION } from '../core/version';
import { ORG } from '../mock/org';
import { html, offAll, on, type Safe, setHtml, toast } from '../ui/dom';
import { icon } from '../ui/icons';
import type { PageHandle } from '../ui/shell';
import { facts, kindTag, pageHead, panel, table } from '../ui/widgets';

// 關於：哪些是真的在運作、哪些是模擬的，每項能力在哪裡看，以及資料聲明與版本。

const AUTHOR = { name: 'tboydar', profile: 'https://github.com/tboydar', repo: 'https://github.com/tboydar/invoice-match-hub' };

interface Part {
  step: string;
  kind: ActorKind;
  state: string;
  what: string;
}
const parts = (): Part[] => [
  READER_URL
    ? {
        step: '讀取發票',
        kind: 'ai',
        state: '真的會呼叫模型',
        what: '網頁把發票編號送到 Cloudflare Worker，由 Workers AI 上的模型讀虛構發票的文字。連不上、額度用完或讀出來的格式不對，就改用模擬讀取，並在畫面上寫明原因。',
      }
    : { step: '讀取發票', kind: 'sim-read', state: '模擬', what: '這個版本沒有接上模型，用的是預先準備的讀取結果，包含刻意放進去的一次讀錯。' },
  { step: '檢查讀到的欄位', kind: 'code', state: '真的在執行', what: '每個值要在原文裡找得到，數量乘單價、合計、稅額要算得起來。' },
  {
    step: '登打 ERP',
    kind: 'sim-post',
    state: '模擬',
    what: '瀏覽器裡畫出來的輸入畫面，沒有連到任何 ERP，也沒有使用自動化工具。逐格填入與讀回核對的程式是真的。',
  },
  { step: '三方比對', kind: 'code', state: '真的在執行', what: '採購單、驗收單、發票逐列比，用「比對規則」頁的數字判斷。' },
  { step: '判斷差異', kind: 'human', state: '由你扮演', what: '付、部分付、退回、問採購、送主管，都由人決定，並寫下理由。' },
];

interface Skill {
  name: string;
  what: string;
  perm: Perm;
  path: string;
  query?: Record<string, string>;
  label: string;
}
const SKILLS: Skill[] = [
  {
    name: '模型只做讀取',
    what: '模型的輸出要通過程式檢查才會往下走，比對、權限和付款都不經過模型',
    perm: 'page.invoices',
    path: '/invoices',
    query: { invoice: 'IV-2612-046' },
    label: '發票 IV-2612-046',
  },
  {
    name: '一眼看出卡在哪裡',
    what: '3D 流動圖上每張紙是一張發票，點下去就打開那一張；圖和表格用同一份統計',
    perm: 'page.overview',
    path: '/overview',
    label: '總覽：今天的發票',
  },
  {
    name: '三方比對與容許範圍',
    what: '逐列比較訂、收、開，扣掉之前請過的數量，算出可以付多少',
    perm: 'page.invoices',
    path: '/invoices',
    query: { invoice: 'IV-2612-043' },
    label: '發票 IV-2612-043',
  },
  { name: '例外處理', what: '九種對不上的情形各有能走的選項，不能走的會寫原因', perm: 'page.overview', path: '/overview', label: '總覽：輪到你的發票' },
  { name: '規則可以調整', what: '存檔前先試算會影響哪些發票，每次修改留下版本與理由', perm: 'page.rules', path: '/rules', label: '比對規則' },
  { name: '權限與職責分離', what: '決定的人不能自己核准，下單和驗收分開；衝突的組合存不進去', perm: 'page.rbac', path: '/rbac', label: '權限' },
  { name: '每一步都查得到', what: '誰做的、當時的資料、用哪一版規則，可以篩選與匯出', perm: 'page.log', path: '/log', label: '處理紀錄' },
];

/** 目前的角色看不到那一頁，就寫出哪些角色看得到，不給會碰壁的連結。 */
function spot(s: Skill): Safe {
  if (can(s.perm)) return html`<a href="${href(s.path, s.query)}">${s.label}</a>`;
  const who = ROLES.filter((r) => store.state.rbac[r].includes(s.perm)).map((r) => ROLE_NAME[r]);
  return html`${s.label}<span class="sub">這個角色沒有「${PERM_NAME[s.perm]}」，${who.join('、') || '目前沒有角色'}看得到</span>`;
}

export function mount(root: HTMLElement): PageHandle {
  function render(): void {
    setHtml(
      root,
      html`<div class="page">${pageHead('關於', '示範一張供應商發票從收到、核對到決定付款的流程。公司和資料都是虛構的，不是上線的系統。')}
      ${panel(
        'real',
        '哪些是真的在運作，哪些是模擬',
        '虛線框的都是模擬',
        table(
          '哪些是真的在運作',
          [
            { head: '步驟', cell: (p) => p.step, tight: true },
            { head: '誰做的', cell: (p) => kindTag(p.kind), tight: true },
            { head: '狀況', cell: (p) => html`<b>${p.state}</b>`, tight: true },
            { head: '說明', cell: (p) => p.what, wide: true },
          ],
          parts(),
          '',
        ),
      )}
      ${panel(
        'stories',
        '四個劇本',
        '會先還原資料，再一步一步走',
        table(
          '劇本',
          [
            { head: '劇本', cell: (s) => html`<b>${s.id}</b> ${s.name}`, wide: true },
            { head: '內容', cell: (s) => s.brief, wide: true },
            { head: '步數', cell: (s) => s.steps.length, num: true },
            {
              head: '',
              cell: (s) => html`<button type="button" class="btn btn-sm" data-story="${s.id}">${icon('play', 14)}開始劇本 ${s.id}</button>`,
              tight: true,
            },
          ],
          Object.values(SCENARIOS),
          '',
        ),
      )}
      ${panel(
        'skills',
        '每項能力在哪裡看',
        `${SKILLS.length} 項`,
        table(
          '能力對照',
          [
            { head: '能力', cell: (s) => html`<b>${s.name}</b>`, wide: true },
            { head: '做了什麼', cell: (s) => s.what, wide: true },
            { head: '在哪裡看', cell: spot, wide: true },
          ],
          SKILLS,
          '',
        ),
      )}
      ${panel(
        'data',
        '資料聲明',
        '',
        html`<div class="panel-body prose"><p>${ORG.full}、所有供應商、人名、發票、金額都是虛構的。統一編號刻意取成檢查碼不合規則的號碼，不會是任何真實公司的統編；發票號碼一律用 ZZ 開頭。</p>
          <p>你做的操作只存在這個瀏覽器裡，沒有追蹤程式，也不能上傳自己的發票。${READER_URL ? '讀取時只會送出發票編號，不會送出其他內容。' : '這個版本不會把任何內容送到別的地方。'}</p></div>`,
      )}
      ${panel(
        'build',
        '技術與版本',
        '',
        html`<div class="panel-body">${facts([
          ['網站', '純前端：TypeScript、Vite，3D 圖用 three.js，沒有使用框架'],
          ['模型', READER_URL ? 'Cloudflare Workers AI，經過同一個程式庫裡的 Worker' : '沒有接上；程式庫裡有 Worker 的程式和部署步驟'],
          ['資料', '固定種子產生，存在 localStorage'],
          ['版本', html`<span class="num">${APP_VERSION}${APP_COMMIT ? `（${APP_COMMIT.slice(0, 7)}）` : ''}</span>`],
          ['作者', html`<a href="${AUTHOR.profile}" rel="noopener">${AUTHOR.name}</a>`],
          ['程式碼', html`<a href="${AUTHOR.repo}" rel="noopener">${AUTHOR.repo.replace('https://', '')}</a>（MIT 授權）`],
        ])}</div>`,
      )}
      </div>`,
    );
  }
  const offs = [
    on(root, 'click', '[data-story]', (_e, el) => {
      startScenario(el.dataset.story as ScenarioId);
      toast('資料已還原，劇本從頭開始，下一步在最上方');
    }),
    store.subscribe((kind) => kind === 'state' && render()),
  ];
  render();
  return { destroy: () => offAll(offs) };
}
