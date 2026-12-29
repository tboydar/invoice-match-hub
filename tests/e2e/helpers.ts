import { expect, type Page, test } from '@playwright/test';

export const ROLES = ['ap', 'buyer', 'wh', 'lead', 'admin', 'audit'] as const;
export const PAGES = ['/overview', '/invoices', '/orders', '/rules', '/log', '/rbac', '/about'];
export const PHONE = { width: 390, height: 844 };

/** 開啟某一頁。等 #view 標上新的路徑，才是真的換過去了。 */
export async function open(page: Page, hash: string): Promise<void> {
  await page.goto(`#${hash}`);
  await expect(page.locator(`#view[data-page="${hash.split('?')[0]}"]`)).toBeVisible();
  await expect(page.locator('#view h1')).toBeVisible();
}

export const signInAs = (page: Page, role: string) => page.selectOption('#role-select', role);

/** 整頁沒有左右捲動，也沒有東西超出畫面；寬的表格在自己的框裡捲。回傳超出去的元素。 */
export const overflowing = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const width = document.documentElement.clientWidth;
    const inScroller = (el: Element) => {
      for (let p = el.parentElement; p; p = p.parentElement) if (['auto', 'scroll', 'hidden'].includes(getComputedStyle(p).overflowX)) return true;
      return false;
    };
    const out = [...document.querySelectorAll('#app *, body > *')]
      .filter((el) => {
        const box = el.getBoundingClientRect();
        return box.width > 0 && box.right > width + 1 && !inScroller(el);
      })
      .map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''}`);
    if (document.documentElement.scrollWidth > width) out.push(`整頁寬 ${document.documentElement.scrollWidth}，畫面寬 ${width}`);
    return [...new Set(out)].slice(0, 8);
  });

/** 要左右捲才看得完的區塊。 */
export const scrolling = (page: Page, selector: string): Promise<string[]> =>
  page
    .locator(selector)
    .evaluateAll((els) =>
      els.filter((el) => el.scrollWidth > el.clientWidth + 1).map((el) => `${el.getAttribute('aria-label')} ${el.scrollWidth}/${el.clientWidth}`),
    );

/** 每個測試結束都檢查：沒有錯誤訊息、沒有外部網域的請求、沒有 404。每個測試檔開頭呼叫一次。 */
export function guard(): void {
  let problems: string[];
  test.beforeEach(({ page, baseURL }) => {
    problems = [];
    const origin = new URL(baseURL ?? '').origin;
    page.on('console', (m) => {
      // 測試機沒有顯示卡，瀏覽器每次把 3D 畫面讀回來合成都會提醒一次，和網站的程式無關
      if (m.text().includes('GPU stall due to ReadPixels')) return;
      if (m.type() === 'error' || m.type() === 'warning') problems.push(`console ${m.type()}: ${m.text()}`);
    });
    page.on('pageerror', (e) => problems.push(`pageerror: ${e.message}`));
    page.on('request', (r) => {
      const url = new URL(r.url());
      if (url.protocol.startsWith('http') && url.origin !== origin) problems.push(`外部請求：${r.url()}`);
    });
    page.on('response', (r) => {
      if (r.status() >= 400) problems.push(`${r.status()} ${r.url()}`);
    });
  });
  test.afterEach(() => {
    expect(problems).toEqual([]);
  });
}
