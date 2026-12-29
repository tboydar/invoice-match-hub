import { test } from '@playwright/test';
import { open, PHONE, signInAs } from './helpers';

// 把主要畫面存成圖片，給人看版面用。只有設了 SHOTS=1 才跑，不影響通過與否。
test.skip(!process.env.SHOTS, '要圖片時才跑：SHOTS=1 bun run test:e2e shots');

const VIEWS: [name: string, role: string, hash: string][] = [
  ['01-overview', 'ap', '/overview'],
  ['02-invoices', 'ap', '/invoices'],
  ['03-price-gap', 'ap', '/invoices?invoice=IV-2612-043'],
  ['04-misread', 'ap', '/invoices?invoice=IV-2612-046'],
  ['05-orders', 'wh', '/orders?po=PO-2612-035'],
  ['10-orders', 'buyer', '/orders'],
  ['06-rules', 'admin', '/rules'],
  ['07-log', 'audit', '/log'],
  ['08-rbac', 'admin', '/rbac'],
  ['09-about', 'ap', '/about'],
];

for (const [device, size] of [
  ['desktop', { width: 1280, height: 800 }],
  ['phone', PHONE],
] as const)
  test(`截圖 ${device}`, async ({ page }) => {
    test.setTimeout(90_000);
    await page.setViewportSize(size);
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await open(page, '/overview');
    await page.screenshot({ path: `shots/${device}-00-start.jpg`, type: 'jpeg', quality: 72 });
    await page.locator('#run-batch').click();
    for (const [name, role, hash] of VIEWS) {
      await signInAs(page, role);
      await open(page, hash);
      await page.locator('.toast.is-show').waitFor({ state: 'hidden' });
      await page.screenshot({ path: `shots/${device}-${name}.jpg`, type: 'jpeg', quality: 72, fullPage: true });
    }
    const shot = (name: string) => page.screenshot({ path: `shots/${device}-${name}.jpg`, type: 'jpeg', quality: 72 });
    await signInAs(page, 'ap');
    await open(page, '/invoices?invoice=IV-2612-046');
    await page.locator('.toast.is-show').waitFor({ state: 'hidden' });
    await page.locator('button[data-path="lines.0.amount"]').click();
    await shot('11-edit');
    await signInAs(page, 'audit');
    await open(page, '/log');
    await page.locator('.toast.is-show').waitFor({ state: 'hidden' });
    await page.locator('details summary').first().click();
    await shot('12-log-open');
    await page.locator('#log-export').click();
    await shot('13-export');
    await page.keyboard.press('Escape');
    await page.locator('#reset-btn').click();
    await shot('14-reset');
    await page.locator('#do-reset').click();
    await page.selectOption('#scenario-select', 'B');
    await page.locator('#scenario-start').click();
    await page.locator('#scenario .btn-primary').click();
    await page.locator('#scenario .btn-primary').click();
    await shot('15-scenario');
  });

test('截圖 3D', async ({ page }) => {
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page, '/overview');
  await page.locator('#scene canvas').waitFor();
  await page.waitForTimeout(6000);
  await page.screenshot({ path: 'shots/desktop-20-3d-before.jpg', type: 'jpeg', quality: 80 });
  await page.locator('#run-batch').click();
  await page.waitForTimeout(1500);
  await page.screenshot({ path: 'shots/desktop-21-3d-moving.jpg', type: 'jpeg', quality: 80 });
  await page.waitForTimeout(12_000);
  await page.screenshot({ path: 'shots/desktop-22-3d-after.jpg', type: 'jpeg', quality: 80, fullPage: true });
});
