import { GlobalRegistrator } from '@happy-dom/global-registrator';

// 單元測試要用到畫面與 localStorage，由 happy-dom 提供。
// 網路這幾個類別留用 bun 內建的：happy-dom 照瀏覽器的規則不准設定 Origin 標頭，
// 但讀取服務（worker/）跑在伺服器端，測試要能假裝成任何一個來源。
const native = { Request, Response, Headers, fetch, AbortSignal, AbortController };

GlobalRegistrator.register({ url: 'http://localhost/' });
Object.assign(globalThis, native);
