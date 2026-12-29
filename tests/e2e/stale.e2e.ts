import { expect, type Page, test } from '@playwright/test';
import { open, signInAs } from './helpers';

// 這裡故意讓檔案 404，所以不用 guard()。

/** 「比對規則」那一頁的程式檔不見了，直到 back() 回傳 true。 */
const loseRules = (page: Page, back: () => boolean) =>
  page.route(/\/assets\/rules-[^/]*\.js$/, (route) => (back() ? route.continue() : route.fulfill({ status: 404, body: '' })));

test('頁面開著的時候網站更新了：切頁會自己換成新版，角色不變', async ({ page }) => {
  let updated = false;
  await open(page, '/overview');
  await signInAs(page, 'lead');
  await loseRules(page, () => updated);
  await page.route(
    (url) => url.pathname.endsWith('/'),
    async (route) => {
      if (route.request().resourceType() !== 'fetch') return route.continue();
      const live = await route.fetch();
      updated = true;
      await route.fulfill({ response: live, body: (await live.text()).replace(/(name="app-version" content=")[^"]+/, '$1v29991231.1') });
    },
  );
  await page.locator('#nav a[href="#/rules"]').click();
  await expect(page.locator('#view[data-page="/rules"] h1')).toHaveText('比對規則');
  await expect(page.locator('#role-select')).toHaveValue('lead');
});

test('檔案載入失敗但網站沒有新版：說明原因，不重新載入', async ({ page }) => {
  await open(page, '/overview');
  await signInAs(page, 'lead');
  await loseRules(page, () => false);
  let loads = 0;
  page.on('load', () => loads++);
  await page.locator('#nav a[href="#/rules"]').click();
  await expect(page.locator('#view h1')).toHaveText('這一頁載入失敗');
  expect(loads).toBe(0);
  // 其他頁面照常能用
  await page.locator('#nav a[href="#/log"]').click();
  await expect(page.locator('#view[data-page="/log"] h1')).toHaveText('處理紀錄');
});
