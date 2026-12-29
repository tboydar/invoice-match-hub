# 發票對帳台

示範一張供應商發票從收到、讀取、登打、核對，到有人決定付不付的流程。每一步都留下可以打開來看的紀錄。

這是作品，不是上線的系統。公司「稜澗機電」、供應商、人名、發票、金額和統一編號全部是虛構的。

網站：<https://tboydar.github.io/invoice-match-hub/>

## 流程

| 步驟                            | 誰做的                   | 是真的還是模擬                                                                           |
| ------------------------------- | ------------------------ | ---------------------------------------------------------------------------------------- |
| 1. 讀取發票上的欄位             | 模型，或預先準備的結果   | 有接上 Worker 時真的呼叫模型；沒接上、額度用完或失敗時是模擬。畫面會寫出這次用的是哪一種 |
| 2. 檢查讀到的欄位               | 程式                     | 真的在執行：值要在原文裡找得到，數量乘單價、合計、稅額要算得起來                         |
| 3. 登打 ERP                     | 模擬的自動化步驟         | 模擬。畫面在瀏覽器裡，沒有連到任何 ERP，也沒有使用 RPA 工具；填入與讀回核對的程式是真的  |
| 4. 採購單、驗收單、發票逐列比對 | 程式                     | 真的在執行，用「比對規則」頁的數字判斷                                                   |
| 5. 對不上的由人決定             | 看網站的人，可以切換角色 | 付、部分付、退回、問採購、送主管核准                                                     |

模型只做第 1 步。比對、容許範圍、權限和付款都不經過模型（[ADR 0002](docs/adr/0002-model-reads-code-matches-people-decide.md)）。

## 圖表與 3D

圖都從同一份資料算出來，和旁邊的表格、清單是同一個數字，也照角色的權限顯示（[ADR 0006](docs/adr/0006-charts-and-3d.md)）。

| 在哪一頁 | 圖                         | 回答什麼                                                           |
| -------- | -------------------------- | ------------------------------------------------------------------ |
| 總覽     | 3D 流動圖                  | 今天的發票各停在哪一關、在等誰。每張紙是一張發票，點下去打開那一張 |
| 總覽     | 自動處理比例與每日柱狀圖   | 這個月有幾張不用人動手就結案，每天收到幾張                         |
| 總覽     | 停下來的原因、供應商長條圖 | 人工花在哪一種問題、哪一家供應商                                   |
| 發票     | 訂購、驗收、開立三條長條   | 三方比對差在哪一列、差多少                                         |
| 比對規則 | 價差散布圖與容許範圍       | 改了百分比或金額上限，哪幾張會從要人看變成自動過。邊打字邊更新     |
| 採購單   | 進度條                     | 訂了多少、收了多少、請款了多少                                     |
| 紀錄     | 誰做的                     | 哪些事是人做的、哪些是程式或模擬                                   |

3D 用 [three.js](https://threejs.org)，只有打開總覽、而且要畫 3D 時才下載。手機寬度、系統設定減少動態、瀏覽器不支援 WebGL 時，改畫同一份資料的平面圖，不下載 three.js。電腦上也可以自己切換 3D 和平面。

## 從哪裡開始看

最上面深色那一條是「Demo 控制」，可以切換角色、還原資料、選一個劇本開始。劇本從任何一頁都能開始，照著上方的按鈕走。

| 劇本 | 看什麼                                               |
| ---- | ---------------------------------------------------- |
| A    | 單價比採購單高 3.5%，應付會計問過採購後決定          |
| B    | 同樣是單價不符，但金額超過應付會計的上限，要主管核准 |
| C    | 讀取把 7,600 讀成 1,600，被程式擋下來，改好再往下走  |
| D    | 發票先到、貨還沒驗收，倉管登錄後程式自動重新比對     |

操作存在瀏覽器的 localStorage，按「還原 Demo 資料」回到最初的樣子。

## 在自己的電腦上跑

需要 [Bun](https://bun.sh)。

```bash
bun install
bun run dev            # http://localhost:5173
bun run check          # 型別、格式、單元測試
bun run build
bun run check:bundle   # 首屏大小
bun run test:e2e       # 瀏覽器測試，用電腦裡的 Chrome
```

不設定任何東西就是模擬讀取，整個流程都能走。

## 程式在哪裡

```
src/core/     規則與流程，不碰畫面
  reading.ts    檢查讀到的欄位
  erp.ts        模擬的 ERP 畫面：格式轉換、填入、讀回核對
  match.ts      三方比對、容許範圍、可以付多少
  flow.ts       每個動作：讀取、更正、登打、判斷、核准。誰能做、要留什麼紀錄
  rbac.ts       權限、職責分離、權限之間的相依
  reader.ts     呼叫 Worker；失敗就改用模擬，並帶回原因
  stats.ts      圖表和數字共用的統計，每個數字只算在這裡
  stale.ts      頁面開著的時候網站更新了，切頁時換成新版
src/mock/     虛構資料，唯一的來源；worker/ 也讀這裡
  inbox.ts      今天收到的 13 張發票，每張示範一種情況
  history.ts    之前處理完的發票，用固定種子產生
src/pages/    一頁一個檔案，進到那一頁才下載
src/ui/       外框、表格、標籤等共用的畫面；chart.ts 是長條、柱狀、進度這些圖
src/viz/      流動圖：stage.ts 決定畫 3D 還是平面，scene.ts 是 three.js 的部分
worker/       讀取服務（Cloudflare Worker）
tests/        unit：規則、頁面、Worker；connected：接上讀取服務時的畫面；e2e：真的瀏覽器
docs/adr/     為什麼這樣做
```

### 加一張發票

在 `src/mock/inbox.ts` 的 `INBOX` 加一筆，需要的採購單和驗收單加在 `ORDERS`。`misread` 可以指定模擬讀取要讀錯哪裡，不寫就是全部讀對。總覽的數字、待辦和紀錄都從資料算出來，不用另外改。改完要重新部署 Worker，它才認得新的發票編號。

### 改狀態的結構

把 `src/mock/index.ts` 的 `STATE_VERSION` 加一。舊的瀏覽器資料會重建，不會讀到一半壞掉。

## 部署網站

推到 `main` 之後，GitHub Actions 會跑型別、格式、單元測試、瀏覽器測試，通過才部署到 GitHub Pages。程式庫是私人的時候只跑測試，不部署。

第一次公開要做：

1. 把程式庫改成公開（Settings → General → Danger Zone → Change visibility）。
2. Settings → Pages → Source 選 **GitHub Actions**。
3. 到 Actions 頁選這個流程，按 **Run workflow**。要開新的一次，不要用舊紀錄的 Re-run，舊紀錄記得的還是私人狀態。

每次執行的 `screenshots` 附件裡有電腦和手機尺寸的畫面。

每次部署，程式檔名都會換。部署時還開著的頁面，切頁時會自己重新載入成新版，做到一半的資料還在。

### 還原成沒有圖表的舊版

加圖表和 3D 之前的版本留在 `v1-tables` 分支（commit `c80aa3f`）。把畫面還原到那一版，讀取服務和部署設定維持現在的：

```bash
git switch main && git pull
git restore --source=origin/v1-tables -- src index.html tests/unit tests/e2e scripts package.json bun.lock
bun install && bun run check
git commit -am "還原成沒有圖表的版本" && git push
```

這些步驟試過，還原後型別、格式和單元測試都通過。推上去之後會自動測試並部署到同一個網址。之後才加進這些資料夾的修改也會一起退回。

## 接上模型（可以不做）

讀取服務是 `worker/` 裡的 Cloudflare Worker，用 Workers AI 的 binding 呼叫模型，不需要 API 金鑰。線上的網站已經接上，用的是 Workers Free 方案。自己要接的話，有兩種做法。

**從 Cloudflare 後台接 GitHub（線上網站用這種）**：Workers & Pages → Create → 匯入這個程式庫，名稱填 `invoice-match-reader`，部署指令填 `npx wrangler deploy --config worker/wrangler.jsonc`。之後每次推到 `main`，Cloudflare 都會自己重新部署 Worker，不等 GitHub Actions 的檢查結果。

**從自己的電腦部署**：

```bash
bunx wrangler login
bunx wrangler deploy --config worker/wrangler.jsonc
```

登入的使用者有兩個以上帳號時，wrangler 會問要用哪一個。也可以只在自己的終端機設定 `CLOUDFLARE_ACCOUNT_ID`，不要寫進檔案。部署完會印出一個 `workers.dev` 網址，把它交給網站：

```bash
curl https://<印出來的網址>/health
gh variable set READER_URL --body "https://<印出來的網址>"
gh workflow run deploy.yml
```

網站放在別的網域時，要改 `worker/wrangler.jsonc` 的 `ALLOWED_ORIGINS`。要停用，把 `READER_URL` 這個 variable 刪掉再跑一次流程，網站就回到模擬讀取。

### 用量與限制

- 請求只能帶發票編號，原文由 Worker 自己查，不能拿來問別的問題。
- 每個 IP 每分鐘 10 次，全站每天 120 次（`worker/wrangler.jsonc` 的 `DAILY_READS`）。照公布的單價估算，讀滿 120 次大約用 5,900 Neurons，在每天免費的 10,000 以內（[算法](docs/adr/0003-worker-limits.md)）。
- 來源名單（CORS）只擋得住別的網頁，擋不住直接用程式送請求的人。真正擋用量的是每日上限。
- 來源名單只有網站自己。要在自己的電腦接 Worker 測試，先暫時加上 `http://localhost:5173`，測完拿掉。
- 要馬上停掉模型，在 Cloudflare 後台把 `DAILY_READS` 改成 0，網站就改用模擬讀取。下次部署（包括推到 `main`）會還原成設定檔的數字，要長期停用請改設定檔。
- 一陣子沒人用的話，模型要先啟動，第一張可能要等半分鐘；頁面最多等 45 秒，超過就改用模擬讀取。

## 已知的限制

- 權限檢查在瀏覽器裡，防不了刻意竄改。真實系統要在伺服器再查一次。
- 沒有多人同時操作，也沒有登入；切換角色是為了看不同的畫面。
- 只處理一張發票對一張採購單、稅率 5% 的情況。沒有折讓單、外幣和預付款。
- 模型讀的是文字，不是掃描圖片。

## 授權

MIT
