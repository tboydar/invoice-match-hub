import { APP_VERSION } from './version';

// 每次部署，程式檔名都會換。部署之前就開著的頁面，切頁時要的檔案已經不在網站上了。
// 重新載入一次就會拿到新版；資料存在瀏覽器裡，不會不見。
// 斷網時不能重新載入，不然連目前的畫面都會消失，所以先問網站現在是哪一版。

const KEY = 'invoice-match:reloaded-for';

/** 網站上的版本；和 current 一樣，或看不出版本時回傳 null。 */
export function newerVersion(page: string, current: string): string | null {
  const live = /<meta name="app-version" content="([^"]+)"/.exec(page)?.[1];
  return live && live !== current ? live : null;
}

/** 網站有新版就重新載入，回傳 true。同一個新版只重新載入一次，不會一直重來。 */
export async function reloadIfStale(): Promise<boolean> {
  try {
    const response = await fetch(location.href.split('#')[0], { cache: 'no-cache' });
    const live = response.ok ? newerVersion(await response.text(), APP_VERSION) : null;
    if (!live || sessionStorage.getItem(KEY) === live) return false;
    sessionStorage.setItem(KEY, live);
  } catch {
    return false; // 斷網，或瀏覽器不讓網站存資料
  }
  location.reload();
  return true;
}
