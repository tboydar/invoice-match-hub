import { beforeAll, beforeEach, describe, expect, test } from 'bun:test';
import { runBatch } from '../../src/core/batch';
import { statusOf } from '../../src/core/match';
import { type Perm, ROLES } from '../../src/core/rbac';
import { SCENARIOS } from '../../src/core/scenario';
import { byDay, countStations, flowItems, isToday, monthSum, queueFor, STATIONS, STOPS } from '../../src/core/stats';
import { DEFAULT_ROLE, store } from '../../src/core/store';
import type { RoleId, ScenarioId } from '../../src/core/types';
import { mountShell, PAGES } from '../../src/ui/shell';

// 把整個網站掛在 happy-dom 裡，像使用者一樣按按鈕，再看畫面和資料是不是一致。
// 版面與真的瀏覽器行為由 tests/e2e 負責。

const app = document.createElement('div');
const $ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => root.querySelector<T>(sel);
const $$ = <T extends Element = HTMLElement>(sel: string, root: ParentNode = document) => [...root.querySelectorAll<T>(sel)];
const need = <T extends Element = HTMLElement>(sel: string) => {
  const el = $<T>(sel);
  if (!el) throw new Error(`畫面上沒有 ${sel}`);
  return el;
};
const text = (sel: string) => (need(sel).textContent ?? '').replace(/\s+/g, ' ').trim();
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
async function until(ok: () => boolean, what: string): Promise<void> {
  for (let i = 0; i < 200; i++) {
    if (ok()) return;
    await wait(5);
  }
  throw new Error(`等不到：${what}`);
}

async function go(path: string, query: Record<string, string> = {}): Promise<void> {
  const search = new URLSearchParams(query).toString();
  location.hash = `#${path}${search ? `?${search}` : ''}`;
  await wait(5);
  await until(() => need('#view').dataset.page === path, `打開 ${path}`);
  await wait(5);
}
async function as(role: RoleId): Promise<void> {
  store.setPrefs({ role });
  await wait(10);
}
function click(sel: string): void {
  need(sel).dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 }));
}
function choose(kind: string): void {
  const radio = need<HTMLInputElement>(`input[name="kind"][value="${kind}"]`);
  radio.checked = true;
  radio.dispatchEvent(new Event('change', { bubbles: true }));
}
function submit(sel: string): void {
  need(sel).dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}
const inv = (id: string) => {
  const found = store.state.invoices.find((i) => i.id === id);
  if (!found) throw new Error(id);
  return found;
};
const today = () => store.state.invoices.filter(isToday);

beforeAll(() => {
  document.body.appendChild(app);
  mountShell(app);
});
beforeEach(async () => {
  store.reset();
  await as(DEFAULT_ROLE);
  await go('/overview');
});

/** 每個角色看得到的每一頁；發票與採購單再加上打開一筆的樣子。 */
const PLACES: [string, Record<string, string>][] = [
  ...PAGES.map((p): [string, Record<string, string>] => [p.path, {}]),
  ['/invoices', { invoice: 'IV-2612-043' }],
  ['/invoices', { invoice: 'IV-2612-007' }],
  ['/orders', { po: 'PO-2612-035' }],
  ['/log', { q: 'IV-2612-007' }],
];
const allowed = (role: RoleId, path: string) => store.state.rbac[role].includes(PAGES.find((p) => p.path === path)?.perm as Perm);

describe('每個角色的每一頁', () => {
  for (const role of ROLES)
    test(role, async () => {
      await as(role);
      for (const [path, query] of PLACES) {
        await go(path, query);
        const body = text('#view');
        if (!allowed(role, path)) {
          expect(body).toContain('這個角色看不到這一頁');
          expect($(`#nav a[data-fk="nav:${path}"]`)).toBeNull();
          continue;
        }
        expect(body).not.toMatch(/undefined|NaN|\[object|null/);
        expect($$('#view h1')).toHaveLength(1);
        // 每個控制項都有名字；編號不重複
        for (const el of $$('#view button, #view a, #view input, #view select, #view textarea')) {
          const label =
            el.getAttribute('aria-label') ||
            el.textContent?.trim() ||
            (el.id && $(`label[for="${el.id}"]`)?.textContent) ||
            el.closest('label')?.textContent?.trim();
          expect(`${path} ${el.outerHTML.slice(0, 80)} → ${label ? 'ok' : '沒有名字'}`).toEndWith('ok');
        }
        const ids = $$('[id]').map((el) => el.id);
        expect(ids.filter((id, i) => ids.indexOf(id) !== i)).toEqual([]);
        expect($$('.btn-primary[type="button"], a.btn-primary', need('#view')).length).toBeLessThanOrEqual(1);
      }
    });

  test('倉管看不到任何金額', async () => {
    await as('wh');
    for (const path of ['/overview', '/orders', '/about']) {
      await go(path);
      expect(text('#view')).not.toMatch(/NT\$|單價 \d/);
    }
    await go('/orders', { po: 'PO-2612-035' });
    expect(text('#view')).not.toContain('NT$');
  });

  test('連結都通到看得到的頁面', async () => {
    for (const role of ROLES) {
      await as(role);
      for (const [path, query] of PLACES) {
        if (!allowed(role, path)) continue;
        await go(path, query);
        for (const a of $$<HTMLAnchorElement>('#view a[href^="#/"], #nav a')) {
          const target = (a.getAttribute('href') ?? '').slice(1).split('?')[0];
          expect(`${role} ${path} → ${target} ${allowed(role, target) ? 'ok' : '看不到'}`).toEndWith('ok');
        }
      }
    }
  });
});

describe('同一個數字在每一頁都一樣', () => {
  async function agree(): Promise<void> {
    const count = countStations(today());
    await go('/overview');
    const overview = Object.fromEntries(STATIONS.map(({ id }) => [id, Number(text(`[data-station="${id}"] .flow-n`))]));
    expect(overview).toEqual(count);
    const badge = queueFor(store.state, store.prefs.role).length;
    expect(text('#queue .panel-note')).toBe(`${badge} 張`);
    const logged = store.state.log.length;
    expect(text('#recent .panel-note')).toBe(`看全部 ${logged} 筆`);
    for (const { id } of STATIONS) {
      await go('/invoices', { at: id });
      expect(Number(text(`[data-at="${id}"] .num`))).toBe(count[id]);
      expect($$('#list tbody tr')).toHaveLength(count[id]);
    }
    await go('/invoices', { at: 'mine' });
    expect($$('#list tbody tr')).toHaveLength(badge);
    expect(Number($('#nav .count')?.textContent ?? 0)).toBe(badge);
    await go('/log');
    expect(text('#log-count')).toBe(String(logged));
  }

  test('剛打開的時候', agree);
  test('跑完今天的發票之後', async () => {
    click('#run-batch');
    expect(countStations(today())).toEqual({ new: 0, fix: 1, ready: 0, judge: 8, done: 4 });
    await agree();
  });

  test('採購單的已請款，等於對到它的發票加總', async () => {
    click('#run-batch');
    for (const po of store.state.orders) {
      await go('/orders', { po: po.id });
      const shown = $$('#lines tbody tr').map((tr) => Number($$('td', tr).at(-1)?.textContent?.replaceAll(',', '')));
      const paid = po.lines.map((l) =>
        store.state.invoices
          .filter((i) => i.match?.poId === po.id && ['cleared', 'approved', 'partial'].includes(statusOf(i)))
          .reduce(
            (n, i) => n + (i.match?.lines ?? []).filter((m) => m.poLine === l.no).reduce((k, m) => k + (i.decision?.kind === 'pay' ? m.qty : m.payQty), 0),
            0,
          ),
      );
      expect(`${po.id} ${shown}`).toBe(`${po.id} ${paid}`);
    }
  });
});

describe('預設角色走得完主要流程', () => {
  test('打開就輪到自己，按按鈕從讀取走到放行', async () => {
    expect(store.prefs.role).toBe('ap');
    expect($('#run-batch')).not.toBeNull();
    const first = $<HTMLAnchorElement>('#queue tbody a');
    expect(first).not.toBeNull();
    await go('/invoices', { invoice: first?.textContent ?? '' });
    click('#do-read');
    await until(() => $('#read-source') !== null, '讀取結果');
    expect(text('#read-source')).toContain('沒有用到模型');
    click('#do-post');
    await wait(5);
    expect(text('#post')).toContain('都和發票一致');
    expect(text('#judge')).toContain('程式直接放行');
    expect(statusOf(inv(first?.textContent ?? ''))).toBe('cleared');
  });

  test('對不上的由人決定，理由沒寫就不能送出', async () => {
    await go('/invoices', { invoice: 'IV-2612-043' });
    click('#do-read');
    await until(() => $('#read-source') !== null, '讀取結果');
    click('#do-post');
    await wait(5);
    choose('pay');
    submit('#judge-form');
    expect(text('#judge .error')).toContain('理由');
    expect(statusOf(inv('IV-2612-043'))).toBe('review');
    click('[data-sample]');
    submit('#judge-form');
    expect(statusOf(inv('IV-2612-043'))).toBe('approved');
    expect(text('#judge .is-final')).toContain('照發票付款');
  });

  test('讀錯的欄位要改對才能登打，改過的地方看得到原本的值', async () => {
    await go('/invoices', { invoice: 'IV-2612-046' });
    click('#do-read');
    await until(() => $('#flags') !== null, '檢查結果');
    expect($('#do-post')).toBeNull();
    click('button[data-path="lines.0.amount"]');
    need<HTMLInputElement>('#edit-input').value = 'abc';
    submit('form[data-edit]');
    expect($('#read .error')).not.toBeNull();
    need<HTMLInputElement>('#edit-input').value = '7600';
    submit('form[data-edit]');
    expect($('#flags')).toBeNull();
    expect(text('[data-path="lines.0.amount"] s')).toBe('1,600');
    click('#do-post');
    await wait(5);
    expect(statusOf(inv('IV-2612-046'))).toBe('cleared');
  });

  test('讀取還沒回來就還原資料，結果不會寫進去', async () => {
    await go('/invoices', { invoice: 'IV-2612-041' });
    click('#do-read');
    store.reset();
    await wait(60);
    expect(inv('IV-2612-041').reading).toBeNull();
  });
});

describe('劇本', () => {
  const END: Record<ScenarioId, [string, string]> = {
    A: ['IV-2612-043', 'approved'],
    B: ['IV-2612-047', 'approved'],
    C: ['IV-2612-046', 'cleared'],
    D: ['IV-2612-045', 'cleared'],
  };
  for (const id of Object.keys(END) as ScenarioId[])
    test(`${id} 一直按下一步，走得完`, async () => {
      need<HTMLSelectElement>('#scenario-select').value = id;
      click('#scenario-start');
      await wait(10);
      const { steps } = SCENARIOS[id];
      for (const [i, step] of steps.entries()) {
        expect(need('#scenario-step').dataset.step).toBe(String(i));
        click(step.action ? '#scenario-run' : '#scenario-go');
        await until(() => need('#view').dataset.page === step.at.path && need('#scenario-step').dataset.step !== String(i), `劇本 ${id} 第 ${i + 1} 步`);
        await wait(5);
        expect(store.prefs.role).toBe(step.role);
        expect(text('#view')).toContain(Object.values(step.at.query)[0]);
      }
      expect(text('#scenario-next')).toContain('走完了');
      const [target, status] = END[id];
      expect(statusOf(inv(target))).toBe(status as never);
    });

  test('自己在頁面上做，劇本一樣會往前', async () => {
    need<HTMLSelectElement>('#scenario-select').value = 'C';
    click('#scenario-start');
    await wait(10);
    await go('/invoices', { invoice: 'IV-2612-046' });
    click('#do-read');
    await until(() => need('#scenario-step').dataset.step === '1', '劇本第 2 步');
  });
});

describe('規則、權限與紀錄頁', () => {
  test('規則改了先試算，存檔後數字和試算一樣', async () => {
    click('#run-batch');
    await as('admin');
    await go('/rules');
    const before = Number(text('#need-before'));
    const input = need<HTMLInputElement>('#r-pricePct');
    input.value = '5';
    input.dispatchEvent(new Event('input', { bubbles: true }));
    const amount = need<HTMLInputElement>('#r-priceAmt');
    amount.value = '1000';
    amount.dispatchEvent(new Event('input', { bubbles: true }));
    const after = Number(text('#need-after'));
    expect(after).toBeLessThan(before);
    submit('#rules-form');
    expect(text('#tolerance .error')).toContain('為什麼');
    expect(need<HTMLInputElement>('#r-pricePct').value).toBe('5');
    click('#rule-sample');
    submit('#rules-form');
    expect(store.state.rules).toMatchObject({ version: 2, pricePct: 5, priceAmt: 1000 });
    expect(Number(text('#need-before'))).toBe(after);
  });

  test('衝突的權限勾不進去，並說明原因', async () => {
    await as('admin');
    await go('/rbac');
    const box = need<HTMLInputElement>('[data-target="ap"][data-perm="invoice.approve"]');
    box.checked = true;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(text('#rbac-blocked')).toContain('送核准的人不能自己核准');
    expect(need<HTMLInputElement>('[data-target="ap"][data-perm="invoice.approve"]').checked).toBe(false);
    expect(store.state.rbac.ap).not.toContain('invoice.approve');
  });

  test('收回別人的權限，那個角色就看不到，並留下紀錄', async () => {
    await as('admin');
    await go('/rbac');
    const box = need<HTMLInputElement>('[data-target="audit"][data-perm="page.rules"]');
    box.checked = false;
    box.dispatchEvent(new Event('change', { bubbles: true }));
    expect(store.state.log[0]).toMatchObject({ action: '收回權限', target: '稽核' });
    await as('audit');
    expect($('#nav a[data-fk="nav:/rules"]')).toBeNull();
  });

  test('倉管登錄驗收，等驗收的發票重新比對', async () => {
    click('#run-batch');
    await go('/invoices', { invoice: 'IV-2612-045' });
    choose('ask-wh');
    submit('#judge-form');
    expect(statusOf(inv('IV-2612-045'))).toBe('waiting');
    await as('wh');
    await go('/orders', { po: 'PO-2612-035' });
    expect(text('#receive .panel-note')).toContain('IV-2612-045');
    submit('#receive-form');
    expect(statusOf(inv('IV-2612-045'))).toBe('cleared');
    expect($('#receive')).toBeNull();
  });

  test('搜尋紀錄只換結果，搜尋框還是同一個', async () => {
    await go('/log');
    const box = need<HTMLInputElement>('#log-q');
    box.value = 'IV-2612-007';
    box.dispatchEvent(new Event('input', { bubbles: true }));
    const expected = store.state.log.filter((e) => `${e.target} ${e.action} ${e.actor} ${e.detail}`.includes('IV-2612-007')).length;
    expect(text('#log-count')).toBe(String(expected));
    expect(expected).toBeGreaterThan(0);
    expect(need('#log-q')).toBe(box);
  });
});

describe('總覽的圖', () => {
  test('平面圖畫出今天每一張，跑完批次後移到新的位置', async () => {
    expect($$('#map .slip')).toHaveLength(13);
    expect($$('#map [data-stop="new"] .slip')).toHaveLength(13);
    $('#run-batch')?.click();
    await wait(10);
    const items = flowItems(store.state);
    for (const { id } of STOPS) {
      const here = items.filter((i) => i.stop === id);
      expect($$(`#map [data-stop="${id}"] .slip`).map((el) => el.textContent)).toEqual(here.map((i) => i.id.slice(-3)));
      expect(text(`#map [data-stop="${id}"] b`)).toBe(String(here.length));
    }
    expect($('#scene')?.getAttribute('aria-label')).toContain('今天 13 張發票');
  });

  test('沒有 WebGL 時不顯示切換的按鈕，也不留一塊空白', () => {
    expect($('#stage-switch')?.hidden).toBe(true);
    expect($('#scene')?.hidden).toBe(true);
    expect($('#map')?.hidden).toBe(false);
  });

  test('大數字、說明和表格是同一個數字', async () => {
    store.run((d) => runBatch(d, 'ap'));
    await wait(10);
    const { count, free } = monthSum(store.state);
    expect(text('#month .big')).toBe(`${Math.round((free / count) * 100)}%`);
    expect(text('#month .panel-note')).toBe(`${count} 張，其中 ${free} 張從讀取到放行都沒有人動手`);
    const cells = $$('#suppliers tbody tr').map((tr) => Number.parseInt(tr.querySelectorAll('td, th')[1].textContent ?? '', 10));
    expect(cells.reduce((a, b) => a + b, 0)).toBe(count);
    const days = $$('#month tbody tr').map((tr) => Number.parseInt(tr.querySelectorAll('td, th')[1].textContent ?? '', 10));
    expect(days).toEqual(byDay(store.state).map((r) => r.total));
  });

  test('沒有金額權限的角色，說明框裡也沒有金額；沒有發票頁權限的，圖上不能點', async () => {
    store.run((d) => runBatch(d, 'ap'));
    for (const role of ROLES) {
      store.setPrefs({ role });
      await wait(20);
      const tips = $$('#view [data-tip]').map((el) => el.dataset.tip ?? '');
      expect(tips.length).toBeGreaterThan(13);
      const { rbac } = store.state;
      expect(tips.some((t) => t.includes('NT$'))).toBe(rbac[role].includes('amount.view'));
      expect($$('#map a.slip').length).toBe(rbac[role].includes('page.invoices') ? 13 : 0);
    }
  });
});

test('改規則時，圖跟著試算的數字動；不合理的數字不會把圖弄壞', async () => {
  store.run((d) => runBatch(d, 'ap'));
  store.setPrefs({ role: 'admin' });
  await go('/rules');
  const type = (id: string, value: string) => {
    const input = $<HTMLInputElement>(id);
    if (!input) throw new Error(id);
    input.value = value;
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  const count = (result: string) => Number(text(`[data-gap="${result}"]`));
  const total = count('in') + count('out') + count('decided');
  expect($$('#gaps .dot')).toHaveLength(total);
  const outside = count('out');
  type('#r-pricePct', '20');
  type('#r-priceAmt', '9000');
  expect(count('out')).toBe(0);
  expect(count('in')).toBe(total - count('decided'));
  expect(outside).toBeGreaterThan(0);
  type('#r-pricePct', '-3');
  expect(count('out')).toBe(0);
  expect(text('#gaps')).not.toMatch(/NaN|undefined/);
});

test('只用鍵盤走完劇本：每按一步，焦點都接到下一個按鈕', async () => {
  const press = async (sel: string) => {
    const el = $(sel);
    el?.focus();
    el?.click();
    await wait(40);
  };
  await press('#scenario-start');
  let steps = 0;
  for (; $('#scenario .btn-primary') && steps < 12; steps++) {
    expect(document.activeElement?.closest('#scenario')).not.toBeNull();
    expect(document.activeElement?.classList.contains('btn-primary')).toBe(true);
    await press('#scenario .btn-primary');
  }
  expect(steps).toBeGreaterThan(3);
  expect(document.activeElement?.id).toBe('scenario-end');
  await press('#scenario-end');
  expect(document.activeElement?.id).toBe('scenario-select');
});
