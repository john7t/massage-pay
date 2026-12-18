# 搬到 Cloudflare(Workers + D1)評估與做法

> 這份是評估和計畫。這個分支加了第 1、2 步的設定(前端放到 Cloudflare、後端入口 Worker),
> **沒有改任何頁面程式,也沒有部署**。GitHub Pages 和 GAS 照常運作。

## 現況盤點(2026-12-18)

| 部分 | 現在 | 規模 |
|---|---|---|
| 前端 | GitHub Pages 靜態檔(支數記錄、員工專區、主櫃、櫃台、計分板…) | 約 100 個檔、16 MB |
| 後端 | GAS「雲心閣」專案,doPost 依 action 分派 | 20 個 .gs、約 1 萬行、約 140 個 action |
| 資料 | 試算表「雲心閣」 | 約 70 個分頁,最大的 Log 約 1,400 列,總共幾千列 |
| 備份 | GAS 把每人備份 JSON 存在 Drive 資料夾 massage-pay-backups,索引寫回 GitHub 的 backup-index.json | — |
| GitHub 當資料庫 | 前端用 token 寫 stores.cfg、stats.json、approved.cfg 等;GAS 寫 backup-index.json、data/gloves.json | 每月約 50 次自動 commit |
| 外部服務 | LINE Messaging API(推播、Rich Menu、Webhook)、LIFF、Gemini | — |
| 排程 | lv2AutoAdjust 每天 00:10、s2SyncMenus 每天 04:00 | 2 個 |

## 對應到 Cloudflare

| 現在 | Cloudflare | 難度 | 說明 |
|---|---|---|---|
| GitHub Pages | Workers 靜態資源(本分支) | 小 | 已在本機測過,網址行為和 GitHub Pages 一樣 |
| GAS doPost(action) | 一支 Worker,保留同樣的 action 介面 | 中 | 前端只換後端網址;沒搬的 action 先轉給 GAS |
| SpreadsheetApp | D1(SQLite) | 大 | 每個分頁變一張表;手動在試算表改資料的習慣要改成管理頁 |
| LockService(38 處) | D1 交易/batch、`UPDATE … RETURNING` | 中 | 排隊、序號這類要逐一改 |
| PropertiesService | Worker secrets / 環境變數 | 小 | LINE token、Gemini key 等 |
| CacheService | Cache API 或 KV | 小 | |
| DriveApp 備份 | R2 或 D1 | 小 | |
| UrlFetchApp(LINE、Gemini、GitHub) | fetch | 小 | LINE Webhook 簽章改用 Web Crypto |
| GAS 時間觸發 | Cron Triggers | 小 | 台北 00:10、04:00 = UTC 16:10、20:00 |
| GitHub 上的 cfg/json 當資料 | D1 + API | 中 | 前端要改成呼叫 API,需重新編譯發版 |

免費額度:Workers 每天 10 萬次請求、D1 5 GB 和每天 500 萬列讀取/10 萬列寫入、R2 10 GB。現在的資料量和使用人數都遠低於上限。

## 主要風險

1. **老師手機裡的支數資料存在瀏覽器(localStorage),跟網域綁在一起。** 換到新網址時,手機上是空的,要用現有的「雲心閣雲端備份 → 還原」搬過去;建議換之前先請大家手動備份一次。
2. **LINE 後台的 LIFF Endpoint 要改成新網址**,這是實際「切換」的時間點,只有你能在 LINE Developers 改。
3. 程式裡有 7 處寫死 `john7t.github.io/massage-pay/`(auth.html、app-core_c.js、themes/classic、safety-report/index.html、notice/index.html),GAS 裡也有 3 處;切換時要一起改。
4. 搬 D1 期間,如果同一張表一半功能在 D1、一半還在 GAS 讀試算表,資料會分岔。共用的表(S2Users、權限)要先整組搬。
5. 現在 repo 是公開的,backup-index.json、staff.json 等任何人都讀得到;搬到 D1 後可以不再公開。

## 2 系列的 LINE 身分和 Rich Menu 怎麼接

| 現在(GAS) | Workers + D1 | 說明 |
|---|---|---|
| 前端帶 LIFF accessToken,`_s2Who` 向 LINE `/v2/profile` 換 userId,快取 5 分鐘 | 同樣做法,快取改用 Cache API | 建議再加一步 `/oauth2/v2.1/verify` 確認 token 是自己的 LIFF 頻道發的 |
| S2Users 以 lineUserId 為主鍵 | D1 `s2_users`,`line_user_id` 主鍵 | 其他 2 系列表都用它關聯 |
| Rich Menu 依身分/店家切換(`/v2/bot/user/{uid}/richmenu/...`) | 同樣的 LINE API,用 fetch 呼叫 | 每天 04:00 的 s2SyncMenus 改成 Cron |
| Rich Menu 圖片從 `john7t.github.io/massage-pay/richmenu/` 抓 | 改抓新網址或 R2 | 只有重建選單時才用到 |
| Rich Menu 按鈕開 `liff.line.me/<LIFF ID>` | 不用改 | LIFF ID 不變,只要在 LINE 後台把 Endpoint 換到新網址 |
| Webhook(收到「122」切換老師選單) | Worker 的 `/line/webhook` | GAS 讀不到 header,沒辦法驗 `X-Line-Signature`;Worker 可以驗,比較安全。切換時要在 LINE 後台改 Webhook URL |
| LINE channel token 存在 Script Properties | Worker secret | |

## 建議順序(依你的指示:2 系列先,index 主頁最後)

2 系列的 GAS(safety2、counter2、leave2、fd2、sb2、point2、notice2、gloves2、blacklist2)
用的是自己的分頁(S2*、LV2*、FD2*、N2*、GB2*、B2Requests),跟 index 主頁那組表分得很開,適合先搬。
它們只借用舊檔的幾個共用函式:`_prop`、`_now`(未命名.gs)、LINE 推播三支(SafetyReport.gs)、
`_gemini`/`_readGlossary`(notice.gs)、`_blacklistSheet`(BlackList.gs)。

1. **前端放到 Cloudflare**(本分支):新網址平行測試,GAS 不動。
2. **Worker 當後端入口**:所有 action 先原封不動轉給 GAS,行為不變,之後一個一個搬。
3. **搬 2 系列到 D1**,每搬一組就測一組:
   1. safety2(S2Users、權限、主管)+ 共用函式(LINE 推播、設定)— 其他 2 系列都靠它
   2. point2、sb2(小)
   3. counter2(主櫃,S2 一系列表)
   4. leave2(預排休,含每天 00:10 排程)
   5. fd2(櫃台人員頁)
   6. notice2(要連 Glossary 一起搬)、gloves2、blacklist2(跟舊黑名單共用 Blacklist 表,要一起搬)
   - 員工專區有自己的 LIFF,這階段可以只把員工專區的 LIFF Endpoint 換到新網址,支數記錄不受影響。
4. **其他舊 GAS 檔**:Front-Desk、SafetyReport、notice、extra、employess。
5. **最後才動 index 主頁(支數記錄)**。依 Log 分頁(2026-10-24 到 12-18,64 人)最後一次開啟的方式:
   iPhone 主畫面捷徑 30 人、LINE(iPhone)14 人、Android Chrome 7 人、iPhone Safari 5 人,其餘零星;25 人用過不只一種方式。
   iPhone 主畫面捷徑、Safari、LINE 內建瀏覽器的本機資料彼此分開,所以換網址時要**在老師平常用的那個入口裡**還原:
   主畫面捷徑的人不用刪舊捷徑,用新網址再加一個到主畫面,在新捷徑裡登入 LINE 還原雲端備份。
   建議到時候舊網址的 index 改成只能看、不能記,並顯示提示:先備份、再開新網址、再還原,避免兩邊各記各的。
   接著:backup.gs 改存 R2、停掉 GitHub 檔案同步、
   改支數記錄的 LIFF Endpoint、請老師用雲端備份還原,確認後停用 GAS。

## 這個分支有什麼

| 檔案 | 用途 |
|---|---|
| `wrangler.jsonc` | 前端 Worker「massage-pay」:整個 repo 當靜態網站 |
| `.assetsignore` | 不上傳到網站的檔案 |
| `cloudflare/worker.js` | 讓網址行為跟 GitHub Pages 一樣;有設 `API_URL` 時,把 common.js、safety-report/common.js、fd-quick.html 裡寫死的 GAS 網址換成後端入口 |
| `cloudflare/api/wrangler.jsonc`、`cloudflare/api/worker.js` | 後端入口 Worker「massage-pay-api」:所有動作原封不動轉給 GAS,加上 CORS;之後搬到 D1 的動作在 `HANDLERS` 接手。另有 `/line/webhook`(驗簽章後轉給 GAS,設定 `LINE_CHANNEL_SECRET` 後才啟用) |

GitHub Pages 上的檔案一個字都沒改,所以舊網址繼續直接打 GAS;只有 Cloudflare 上的頁面會走後端入口。

本機測試(wrangler dev):各種網址的回應和 GitHub Pages 一致;GET、POST 轉給 GAS 時參數和內容都完整;
CORS 預檢正常;LINE 簽章對的收、錯的擋;只有那三個檔案的 GAS 網址被換掉,其他檔案逐字相同。

## 部署(要你同意後才做)

1. Cloudflare 後台 → Workers & Pages → 建立 → 匯入 GitHub repo `john7t/massage-pay`,建兩個 Worker:
   - `massage-pay-api`:Root directory 填 `cloudflare/api`,部署指令 `npx wrangler deploy`
   - `massage-pay`:Root directory 留空,部署指令 `npx wrangler deploy`
2. 拿到 `massage-pay-api` 的網址後,填進根目錄 `wrangler.jsonc` 的 `API_URL`(或在後台設變數),重新部署 `massage-pay`。
3. 之後每次 push 到 main 兩個都會自動部署;GAS 推上來的備份同步 commit 也會觸發,免費額度夠用。
4. LINE 後台的 LIFF Endpoint 和 Webhook 先不要改;等新網址測過、要正式切換時再改。
