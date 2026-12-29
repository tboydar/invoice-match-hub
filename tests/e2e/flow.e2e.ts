import { readFile } from 'node:fs/promises';
import { expect, test } from '@playwright/test';
import { guard, open, signInAs } from './helpers';

guard();

test('主要流程：預設角色讀取、登打、比對、決定，重新整理後還在', async ({ page }) => {
  await open(page, '/overview');
  await page.locator('#queue tbody a').first().click();
  await expect(page.locator('#view[data-page="/invoices"]')).toBeVisible();
  await open(page, '/invoices?invoice=IV-2612-043');
  await page.locator('#do-read').click();
  await expect(page.locator('#read-source')).toContainText('沒有用到模型');
  await page.locator('#do-post').click();
  await expect(page.locator('#post')).toContainText('都和發票一致');
  await expect(page.locator('#match')).toContainText('單價');
  await page.locator('#judge input[value="pay"]').check();
  await page.locator('#judge-submit').click();
  await expect(page.locator('#judge .error')).toContainText('理由');
  await page.locator('#judge [data-sample]').first().click();
  await page.locator('#judge-submit').click();
  await expect(page.locator('#judge .is-final')).toContainText('照發票付款');
  await page.reload();
  await expect(page.locator('#judge .is-final')).toContainText('照發票付款');
  await page.locator('#reset-btn').click();
  await page.locator('#do-reset').click();
  await expect(page.locator('#do-read')).toHaveText('讀取這張發票');
});

for (const [id, end] of [
  ['A', '照發票付款'],
  ['B', '照發票付款'],
  ['C', '程式直接放行'],
  ['D', '程式直接放行'],
])
  test(`劇本 ${id}：一直按上方的按鈕走得完`, async ({ page }) => {
    await open(page, '/about');
    await page.selectOption('#scenario-select', id);
    await page.locator('#scenario-start').click();
    const step = page.locator('#scenario-step');
    await expect(step).toHaveAttribute('data-step', '0');
    const total = Number((await step.innerText()).split('/')[1].replace(/\D/g, ''));
    for (let i = 0; i < total; i++) {
      await page.locator('#scenario .btn-primary').click();
      await expect(step).toHaveAttribute('data-step', String(i + 1));
    }
    await expect(page.locator('#scenario-next')).toContainText('走完了');
    await page.locator('#scenario-end').click();
    await expect(page.locator('#scenario-start')).toBeVisible();
    const invoice = { A: 'IV-2612-043', B: 'IV-2612-047', C: 'IV-2612-046', D: 'IV-2612-045' }[id];
    await signInAs(page, 'ap');
    await open(page, `/invoices?invoice=${invoice}`);
    await expect(page.locator('#judge')).toContainText(end);
  });

test('讀錯的欄位：用鍵盤打開、改好、按 Enter 存', async ({ page }) => {
  await open(page, '/invoices?invoice=IV-2612-046');
  await page.locator('#do-read').click();
  await expect(page.locator('#flags')).toBeVisible();
  await page.locator('button[data-path="lines.0.amount"]').focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('#edit-input')).toBeFocused();
  await page.locator('#edit-input').fill('7600');
  await page.keyboard.press('Enter');
  await expect(page.locator('#flags')).toHaveCount(0);
  await expect(page.locator('#do-post')).toBeEnabled();
});

test('按下按鈕之後，鍵盤焦點不會掉回頁面最上面', async ({ page }) => {
  await open(page, '/invoices?invoice=IV-2612-041');
  for (const [press, then] of [
    ['#do-read', '#do-post'],
    ['#do-post', '#match'],
  ]) {
    await page.locator(press).focus();
    await page.keyboard.press('Enter');
    await expect(page.locator(then)).toBeVisible();
    expect(await page.evaluate(() => document.querySelector('#view')?.contains(document.activeElement))).toBe(true);
  }
});

test('匯出紀錄：檔案裡的筆數和畫面上一樣', async ({ page }) => {
  await open(page, '/overview');
  await signInAs(page, 'lead');
  await open(page, '/log?q=IV-2612-007');
  const count = Number((await page.locator('#log-count').innerText()).replace(/\D/g, ''));
  expect(count).toBeGreaterThan(0);
  await page.locator('#log-export').click();
  const waiting = page.waitForEvent('download');
  await page.locator('#csv-link').click();
  const csv = await readFile(await (await waiting).path(), 'utf8');
  expect(csv.trimEnd().split('\r\n')).toHaveLength(count + 1);
});
