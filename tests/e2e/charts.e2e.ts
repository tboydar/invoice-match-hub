import { expect, type Page, test } from '@playwright/test';
import { guard, open, PHONE, signInAs } from './helpers';

// 圖表和 3D 圖在真的瀏覽器裡：什麼時候用 3D、什麼時候用平面圖、離開時有沒有把顯示卡的資源還回去。

guard();

const sceneRequests = (page: Page): string[] => {
  const seen: string[] = [];
  page.on('request', (r) => {
    if (/\/scene-[^/]+\.js$/.test(r.url())) seen.push(r.url());
  });
  return seen;
};
const view = (page: Page) => page.locator('#stage-view');

/** 數 WebGL 目前有幾個還沒刪掉的緩衝區和貼圖。 */
const countGpu = () => {
  const live = { buffers: 0, textures: 0 };
  const proto = WebGL2RenderingContext.prototype;
  const wrap = (make: 'createBuffer' | 'createTexture', drop: 'deleteBuffer' | 'deleteTexture', key: 'buffers' | 'textures') => {
    const [create, remove] = [proto[make], proto[drop]] as [() => object, (x: object | null) => void];
    Object.assign(proto, {
      [make](this: WebGL2RenderingContext) {
        live[key]++;
        return create.call(this);
      },
      [drop](this: WebGL2RenderingContext, x: object | null) {
        if (x) live[key]--;
        remove.call(this, x);
      },
    });
  };
  wrap('createBuffer', 'deleteBuffer', 'buffers');
  wrap('createTexture', 'deleteTexture', 'textures');
  Object.assign(window, { __gpu: live });
};
const gpu = (page: Page) => page.evaluate(() => ({ ...(window as unknown as { __gpu: { buffers: number; textures: number } }).__gpu }));

test('電腦上用 3D：名字和張數對得上，指到一張看得到說明，按下去打開那張發票', async ({ page }) => {
  await open(page, '/overview');
  await expect(view(page)).toHaveAttribute('data-view', '3d');
  await expect(page.locator('#scene canvas')).toBeVisible();
  await expect(page.locator('#scene [data-stop="new"] b')).toHaveText('13');
  await page.locator('#run-batch').click();
  await expect(page.locator('#scene [data-stop="new"] b')).toHaveText('0');
  for (const stop of ['fix', 'ready', 'ap', 'buyer', 'wh', 'lead', 'done'])
    await expect(page.locator(`#scene [data-stop="${stop}"] b`)).toHaveText((await page.locator(`#map [data-stop="${stop}"] b`).textContent()) ?? '');
  // 動畫跑完之後，名字下面就是那一疊的最上面一張
  await expect(async () => {
    const name = await page.locator('#scene [data-stop="ap"]').boundingBox();
    if (!name) throw new Error('沒有名字');
    await page.mouse.move(name.x + name.width / 2, name.y + name.height + 22);
    await page.mouse.move(name.x + name.width / 2 + 2, name.y + name.height + 24);
    await expect(page.locator('.tip')).toContainText('IV-2612-', { timeout: 500 });
  }).toPass({ timeout: 20_000 });
  const id = (await page.locator('.tip').textContent())?.match(/IV-2612-\d{3}/)?.[0] ?? '沒有編號';
  await page.mouse.down();
  await page.mouse.up();
  await expect(page.locator('#record h2').first()).toContainText(id);
});

test('3D 和平面圖可以切換，換頁回來還記得', async ({ page }) => {
  await open(page, '/overview');
  await expect(view(page)).toHaveAttribute('data-view', '3d');
  await page.locator('#view-flat').click();
  await expect(page.locator('#map')).toBeVisible();
  await expect(page.locator('#scene')).toBeHidden();
  await open(page, '/log');
  await open(page, '/overview');
  await expect(view(page)).toHaveAttribute('data-view', 'flat');
  await page.locator('#view-3d').click();
  await expect(page.locator('#scene canvas')).toBeVisible();
});

test('離開總覽就把緩衝區和貼圖都釋放，來回三次也不會愈積愈多', async ({ page }) => {
  await page.addInitScript(countGpu);
  await open(page, '/overview');
  await expect(page.locator('#scene canvas')).toBeVisible();
  expect((await gpu(page)).textures).toBeGreaterThan(13);
  const left: { buffers: number; textures: number }[] = [];
  for (let i = 0; i < 3; i++) {
    await open(page, '/about');
    left.push(await gpu(page));
    await open(page, '/overview');
    await expect(page.locator('#scene canvas')).toBeVisible();
  }
  expect(left[0].buffers).toBeLessThanOrEqual(2);
  expect(left[2]).toEqual(left[0]);
});

test('手機、減少動態效果、不支援 WebGL：看到平面圖，也不下載 three.js', async ({ browser, baseURL }) => {
  for (const [name, options] of [
    ['手機', { viewport: PHONE }],
    ['減少動態效果', { reducedMotion: 'reduce' as const }],
    ['不支援 WebGL', {}],
  ] as const) {
    const context = await browser.newContext({ baseURL, ...options });
    const page = await context.newPage();
    if (name === '不支援 WebGL')
      await page.addInitScript(() => {
        const get = HTMLCanvasElement.prototype.getContext;
        HTMLCanvasElement.prototype.getContext = function (this: HTMLCanvasElement, kind: string, ...rest: unknown[]) {
          return kind.startsWith('webgl') ? null : get.call(this, kind as '2d', ...(rest as []));
        } as typeof get;
      });
    const asked = sceneRequests(page);
    await open(page, '/overview');
    await expect(view(page), name).toHaveAttribute('data-view', 'flat');
    await expect(page.locator('#map .leaf'), name).toHaveCount(13);
    await page.waitForLoadState('networkidle');
    expect(asked, name).toEqual([]);
    // 設定減少動態的人還是可以自己選 3D，只是不會動
    await expect(page.locator('#stage-switch'), name).toBeVisible({ visible: name === '減少動態效果' });
    await context.close();
  }
});

test('顯示卡中途把連線收回去：自動換回平面圖，頁面照常能用', async ({ page }) => {
  await open(page, '/overview');
  await expect(page.locator('#scene canvas')).toBeVisible();
  await page.locator('#scene canvas').dispatchEvent('webglcontextlost');
  await expect(view(page)).toHaveAttribute('data-view', 'flat');
  await page.locator('#run-batch').click();
  await expect(page.locator('#map [data-stop="new"] b')).toHaveText('0');
});

test('用鍵盤看每天的圖，說明框會跟著換；Esc 收起來', async ({ page }) => {
  await open(page, '/overview');
  await page.locator('.cols').focus();
  await expect(page.locator('.tip')).toBeVisible();
  const last = await page.locator('.tip').textContent();
  await page.keyboard.press('ArrowLeft');
  await expect(page.locator('.tip')).not.toHaveText(last ?? '');
  await page.keyboard.press('Escape');
  await expect(page.locator('.tip')).toBeHidden();
});

test('換角色之後 3D 圖還在，沒有發票頁權限的角色按了不會跳頁', async ({ page }) => {
  await open(page, '/overview');
  await signInAs(page, 'wh');
  await expect(page.locator('#scene canvas')).toBeVisible();
  await expect(page.locator('#map a.leaf')).toHaveCount(0);
});
