import { fmtDate, TODAY } from '../core/date';
import { personOf } from '../core/flow';
import { type Perm, ROLE_NAME, ROLES } from '../core/rbac';
import { currentRoute, HOME, href, navigate, onRouteChange, type Route } from '../core/router';
import { endScenario, runStep, SCENARIOS, scenarioStatus, startScenario, visitStep } from '../core/scenario';
import { reloadIfStale } from '../core/stale';
import { queueFor } from '../core/stats';
import { can, store } from '../core/store';
import type { RoleId, ScenarioId } from '../core/types';
import { ORG } from '../mock/org';
import { mount as mountOverview } from '../pages/overview';
import { $, $maybe, html, on, openModal, raw, setHtml, toast } from './dom';
import { icon, logo, shape } from './icons';
import { installTips } from './tip';
import { attr } from './widgets';

// 外殼分成兩層，刻意畫得不一樣：
//   最上面深色那一條是「Demo 控制」：切換角色、還原資料、走劇本。這是看 Demo 的人在用的，不屬於那套系統。
//   下面才是系統本身：頁首的選單與頁面。選單只列出目前角色有權限的頁面。

export interface PageHandle {
  destroy(): void;
  /** 同一頁只換查詢參數時呼叫；沒有實作就整頁重掛。 */
  route?(route: Route): void;
}
export type PageMount = (root: HTMLElement) => PageHandle;

interface PageDef {
  path: string;
  perm: Perm;
  name: string;
  load: () => Promise<{ mount: PageMount }>;
}

// 總覽是預設頁，直接打包進主程式；其餘頁面各自切成獨立 chunk，點到才下載。
export const PAGES: PageDef[] = [
  { path: '/overview', perm: 'page.overview', name: '總覽', load: async () => ({ mount: mountOverview }) },
  { path: '/invoices', perm: 'page.invoices', name: '發票', load: () => import('../pages/invoices') },
  { path: '/orders', perm: 'page.orders', name: '採購與驗收', load: () => import('../pages/orders') },
  { path: '/rules', perm: 'page.rules', name: '比對規則', load: () => import('../pages/rules') },
  { path: '/log', perm: 'page.log', name: '處理紀錄', load: () => import('../pages/log') },
  { path: '/rbac', perm: 'page.rbac', name: '權限', load: () => import('../pages/rbac') },
  { path: '/about', perm: 'page.about', name: '關於', load: () => import('../pages/about') },
];

export function mountShell(app: HTMLElement): void {
  setHtml(
    app,
    html`<a class="skip-link" href="#view" id="skip">跳到主要內容</a>
    <div class="demo-bar" id="demo-bar"><div class="demo-row" id="demo-tools"></div><div class="demo-row" id="scenario" role="group" aria-label="劇本"></div></div>
    <header class="top" id="top"></header><main id="view" tabindex="-1"></main>`,
  );
  const bar = $('#demo-bar', app);
  const tools = $('#demo-tools', bar);
  const story = $('#scenario', bar);
  const top = $('#top', app);
  const view = $('#view', app);
  installTips(view);

  function renderBar(): void {
    const { role } = store.prefs;
    setHtml(
      tools,
      html`<span class="demo-tag">Demo 控制</span><span>日期固定在 ${fmtDate(TODAY)}，資料全部虛構</span>
        <span class="demo-tools"><label for="role-select">登入角色</label>
          <select id="role-select">${ROLES.map((r) => html`<option value="${r}" ${attr('selected', r === role)}>${ROLE_NAME[r]}</option>`)}</select>
          <button type="button" class="btn btn-sm" id="reset-btn">${icon('reset', 14)}還原 Demo 資料</button></span>`,
    );
    renderScenario();
  }

  /** 按完一步，剛按的按鈕會換成別的。鍵盤焦點接到下一步的按鈕，不要掉回頁面最上面。 */
  function renderScenario(): void {
    const inside = story.contains(document.activeElement);
    drawScenario();
    if (inside && !story.contains(document.activeElement)) $('.btn-primary, select, #scenario-end', story).focus({ preventScroll: true });
  }

  /** 劇本列：沒在走就選一個開始；在走就顯示第幾步、由誰做，以及下一步的按鈕。 */
  function drawScenario(): void {
    const status = scenarioStatus(store.state);
    const picked = $maybe<HTMLSelectElement>('#scenario-select', story)?.value;
    if (!status) {
      setHtml(
        story,
        html`<label for="scenario-select" class="demo-tag">劇本</label>
          <select id="scenario-select">${Object.values(SCENARIOS).map((s) => html`<option value="${s.id}" ${attr('selected', s.id === picked)}>${s.id} ${s.name}</option>`)}</select>
          <button type="button" class="btn btn-sm" id="scenario-start">${icon('play', 14)}開始</button><span>開始時會先還原資料。</span>`,
      );
      return;
    }
    const { def, step, next } = status;
    setHtml(
      story,
      html`<span class="demo-tag">劇本 ${def.id}</span><b>${def.name}</b>
        <span class="steps" aria-hidden="true">${def.steps.map((_, i) => shape(i < step ? 'ok' : i === step ? 'warn' : 'idle', 10))}</span>
        <span class="num" id="scenario-step" data-step="${step}">${step} / ${def.steps.length} 步</span>
        ${
          next
            ? html`<span id="scenario-next">${step === 0 ? `${def.brief}` : ''}下一步：${next.title}</span><span class="demo-tools">${
                next.action
                  ? html`<button type="button" class="btn btn-sm btn-primary" id="scenario-run">${icon('next', 14)}以${ROLE_NAME[next.role]}執行這一步</button>
                    <button type="button" class="btn btn-sm" id="scenario-go">到${next.at.label}自己做</button>`
                  : html`<button type="button" class="btn btn-sm btn-primary" id="scenario-go">${icon('next', 14)}以${ROLE_NAME[next.role]}打開${next.at.label}</button>`
              }`
            : html`<span id="scenario-next">劇本走完了，資料停在最後的狀態，可以到各頁核對。</span><span class="demo-tools">`
        }<button type="button" class="btn btn-sm" id="scenario-end">${icon('stop', 14)}結束劇本</button></span>`,
    );
  }

  function setMenu(open: boolean): void {
    top.classList.toggle('is-open', open);
    $('#menu-btn', top).setAttribute('aria-expanded', String(open));
  }

  function renderTop(): void {
    const active = currentRoute().path;
    const who = personOf(store.state, store.prefs.role);
    const mine = queueFor(store.state, store.prefs.role).length;
    setHtml(
      top,
      html`<div class="top-in"><a class="brand" href="${href(HOME)}">${logo()}<span class="brand-name"><b>${ORG.product}</b><span>${ORG.name}</span></span></a>
        <button type="button" class="btn menu-btn" id="menu-btn" aria-expanded="false" aria-controls="nav">${icon('menu')}選單</button>
        <nav class="nav" id="nav" aria-label="主選單">${PAGES.filter((p) => can(p.perm)).map(
          (p) =>
            html`<a href="${href(p.path)}" data-fk="nav:${p.path}" class="${p.path === active ? 'is-active' : ''}" ${p.path === active ? raw('aria-current="page"') : ''}>${p.name}${
              p.path === '/invoices' && mine ? html`<span class="count num" title="輪到你的">${mine}</span>` : ''
            }</a>`,
        )}</nav>
        <div class="who" id="who"><b>${who.name}</b><span>${who.title}</span></div></div>`,
    );
    setMenu(false);
  }

  let handle: PageHandle | null = null;
  let token = 0;
  let lastPath = '';
  /** 目前角色的權限；改了權限矩陣就會不同。 */
  const rights = () => store.state.rbac[store.prefs.role].join();
  let shownRights = rights();

  function notice(title: string, body: string, path: string): void {
    setHtml(view, html`<div class="page"><div class="notice"><h1>${title}</h1><p>${body}</p><a class="btn" href="${href(HOME)}">回到總覽</a></div></div>`);
    view.dataset.page = path;
  }

  async function show(): Promise<void> {
    const route = currentRoute();
    const def = PAGES.find((p) => p.path === route.path);
    // 同一頁只換查詢參數：交給頁面自己更新
    if (def && handle?.route && route.path === lastPath) {
      handle.route(route);
      visitStep(route);
      return;
    }
    handle?.destroy();
    handle = null;
    lastPath = '';
    const mine = ++token;
    renderTop();
    document.title = `${def?.name ?? '找不到這一頁'}｜${ORG.name} ${ORG.product}`;
    if (!def) {
      notice('找不到這一頁', '網址可能打錯了。', route.path);
      return;
    }
    if (!can(def.perm)) {
      notice('這個角色看不到這一頁', `「${ROLE_NAME[store.prefs.role]}」沒有「${def.name}」的檢視權限。可以在最上方換一個角色。`, route.path);
      return;
    }
    let mod: { mount: PageMount };
    try {
      mod = await def.load();
    } catch (error) {
      console.error(error);
      if (mine !== token || (await reloadIfStale())) return;
      if (mine === token) notice('這一頁載入失敗', '請檢查網路，再重新整理。', route.path);
      return;
    }
    if (mine !== token) return; // 載入期間使用者又切到別頁
    const inside = view.contains(document.activeElement);
    view.replaceChildren();
    window.scrollTo(0, 0);
    lastPath = route.path;
    handle = mod.mount(view);
    // 新頁面載入完之前，畫面上還是上一頁。標上路徑，才知道現在畫面上是哪一頁。
    view.dataset.page = route.path;
    // 從內容裡的連結換頁：連結已經不在了，焦點留在新頁面的內容區，不要掉回最上面
    if (inside && document.activeElement === document.body) view.focus({ preventScroll: true });
    visitStep(currentRoute());
  }

  on(bar, 'change', '#role-select', (_e, el) => {
    store.setPrefs({ role: (el as HTMLSelectElement).value as RoleId });
  });
  on(bar, 'click', '#scenario-start', () => {
    startScenario($<HTMLSelectElement>('#scenario-select', bar).value as ScenarioId);
    toast('資料已還原，劇本從頭開始');
  });
  on(bar, 'click', '#scenario-end', endScenario);
  on(bar, 'click', '#scenario-run, #scenario-go', (event, el) => {
    const next = scenarioStatus(store.state)?.next;
    if (!next || event.detail > 1) return; // 連點兩下不能一次跳兩步
    if (el.id === 'scenario-run') {
      const result = runStep();
      if (!result.ok) toast(result.why);
    }
    // 先換網址再換角色：重掛時直接到新的那一頁
    navigate(next.at.path, next.at.query);
    if (store.prefs.role !== next.role) store.setPrefs({ role: next.role });
  });
  on(top, 'click', '#menu-btn', () => setMenu(!top.classList.contains('is-open')));
  on(bar, 'click', '#reset-btn', () => {
    openModal(
      html`<div><h2>還原 Demo 資料</h2></div>
      <div><p>這個瀏覽器裡的資料會回到最初的樣子，登入角色不變。</p></div>
      <div class="modal-foot"><button type="button" class="btn" data-close>取消</button><button type="button" class="btn btn-primary" id="do-reset">還原</button></div>`,
      (dialog, close) => {
        $('#do-reset', dialog).addEventListener('click', () => {
          store.reset();
          close();
          toast('已還原 Demo 資料');
        });
      },
    );
  });

  store.subscribe((kind) => {
    if (kind === 'state') {
      renderScenario(); // 頁面自己重畫；劇本可能因為剛才的動作往前走
      renderTop();
      if (rights() === shownRights) return;
      // 自己的權限被改了，連這一頁都不能看了就換成說明
      shownRights = rights();
      const def = PAGES.find((p) => p.path === currentRoute().path);
      if (def && !can(def.perm)) {
        lastPath = '';
        void show();
      }
      return;
    }
    shownRights = rights();
    renderBar();
    lastPath = ''; // 角色換了或資料還原，整頁重掛
    void show();
  });

  // 「跳到主要內容」：不改網址（網址的 # 已經用來做路由），直接把焦點移到內容區
  $('#skip', app).addEventListener('click', (event) => {
    event.preventDefault();
    view.focus();
  });
  onRouteChange(() => void show());
  renderBar();
  void show();
}
