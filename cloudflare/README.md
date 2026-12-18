# 搬到 Cloudflare(Workers + D1)評估與做法

> 這份是評估和計畫。這個分支目前只加了「前端放到 Cloudflare」需要的設定,
> **沒有改任何頁面程式,也沒有部署**。GitHub Pages 照常運作。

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

## 建議順序

1. **前端放到 Cloudflare**(本分支):新網址平行測試,GAS 不動。
2. **Worker 當後端入口**:所有 action 先原封不動轉給 GAS,前端改用新網址。行為不變,之後可以一個一個搬。
3. **建 D1 表 + 從試算表匯入**:先搬獨立的紀錄類(Log、UseLog、NoticeOpens、My2Opens),再搬手套、黑名單、公告,最後是使用者/權限、預排休、主櫃、櫃台。
4. **備份改存 R2,停掉 GitHub 檔案同步**。
5. **改 LIFF Endpoint、請老師還原資料**,確認後停用 GAS。

## 部署(要你同意後才做)

Cloudflare 後台 → Workers & Pages → 建立 → 匯入 GitHub repo `john7t/massage-pay`,
部署指令 `npx wrangler deploy`,不需要 build。之後每次 push 到 main 自動部署。
