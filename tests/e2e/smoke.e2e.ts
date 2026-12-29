import { expect, test } from '@playwright/test';
import { guard, open, overflowing, PAGES, PHONE, ROLES, signInAs } from './helpers';

guard();

test('首頁打得開，版號寫在 meta 裡', async ({ page }) => {
  await page.goto('');
  await expect(page.locator('#view[data-page="/overview"] h1')).toBeVisible();
  await expect(page.locator('meta[name="app-version"]')).toHaveAttribute('content', /^v\d{8}\.\w+$/);
});

test('七頁都打得開，重新整理後還在同一頁', async ({ page }) => {
  await open(page, '/overview');
  await signInAs(page, 'admin');
  await expect(page.locator('#nav a')).toHaveCount(PAGES.length);
  for (const path of PAGES) {
    await page.locator(`#nav a[href="#${path}"]`).click();
    await expect(page.locator(`#view[data-page="${path}"] h1`)).toBeVisible();
    await expect(page.locator(`#nav a[href="#${path}"]`)).toHaveAttribute('aria-current', 'page');
    const title = await page.locator('#view h1').innerText();
    await page.reload();
    await expect(page.locator(`#view[data-page="${path}"] h1`)).toHaveText(title);
  }
});

test('沒有權限的頁面：選單不列，直接打網址會說明原因', async ({ page }) => {
  await open(page, '/overview');
  await signInAs(page, 'wh');
  await expect(page.locator('#nav a[href="#/invoices"]')).toHaveCount(0);
  await open(page, '/invoices');
  await expect(page.locator('#view')).toContainText('這個角色看不到這一頁');
});

const SHOWN = [...PAGES, '/invoices?invoice=IV-2612-043', '/invoices?invoice=IV-2612-046', '/invoices?invoice=IV-2612-007', '/orders?po=PO-2612-035'];
for (const [name, size] of [
  ['電腦', { width: 1280, height: 800 }],
  ['平板', { width: 820, height: 1180 }],
  ['手機', PHONE],
  ['小手機', { width: 360, height: 740 }],
] as const)
  test(`${name} ${size.width}px：每個角色的每一頁都沒有超出畫面`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    await open(page, '/overview');
    await page.locator('#run-batch').click();
    for (const role of ROLES) {
      await signInAs(page, role);
      for (const hash of SHOWN) {
        await open(page, hash);
        expect([role, hash, await overflowing(page)]).toEqual([role, hash, []]);
      }
    }
  });

test('手機：選單收起來，打開後可以換頁', async ({ page }) => {
  await page.setViewportSize(PHONE);
  await open(page, '/overview');
  await expect(page.locator('#nav')).toBeHidden();
  await page.locator('#menu-btn').click();
  await expect(page.locator('#menu-btn')).toHaveAttribute('aria-expanded', 'true');
  await page.locator('#nav a[href="#/log"]').click();
  await expect(page.locator('#view[data-page="/log"] h1')).toBeVisible();
  await expect(page.locator('#nav')).toBeHidden();
});

test('發票原文的欄位在瀏覽器裡對得齊', async ({ page }) => {
  await open(page, '/invoices?invoice=IV-2612-041');
  // 全形字要剛好是兩個半形寬，否則品名長短不同時，後面的數字會歪掉
  const off = await page.locator('.paper').evaluate((pre) => {
    const range = document.createRange();
    const at = (word: string) => {
      const walker = document.createTreeWalker(pre, NodeFilter.SHOW_TEXT);
      for (let node = walker.nextNode(); node; node = walker.nextNode()) {
        const i = node.nodeValue?.indexOf(word) ?? -1;
        if (i < 0) continue;
        range.setStart(node, i);
        range.setEnd(node, i + word.length);
        return range.getBoundingClientRect().right;
      }
      return Number.NaN;
    };
    // 這三個金額印在同一欄，右邊應該切齊
    const rights = ['8,160', '6,720', '14,880'].map(at);
    return Math.max(...rights) - Math.min(...rights);
  });
  expect(off).toBeLessThan(1.5);
});
