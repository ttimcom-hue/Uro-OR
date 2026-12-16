# 給 Claude Code 的說明

- 先讀 `開發說明.md`（刀房調度板＋科務入口）。
- 刀房調度板（`index.html`）：改完跑 `node test/or-test.js`（瀏覽器整頁測試：匯入假刀表、重新匯入、各分頁、名冊同步）。
- 版本紀錄（`hub.html` 的 `CHANGELOG`）：版本號用日期 `v:'2026.12.10'`（同一天第二筆 `2026.12.10-2`），不要用流水號；合併前先合併 main，CHANGELOG 衝突時兩筆都保留。
- 同事協作流程（開分支、送 PR、審核）見 `協作說明.md`：不要直接推 main，一個 PR 只做一件事，PR 說明用白話寫影響哪個網站。
- 癌症討論會追蹤表：讀 `cancer/開發說明.md`。結構與公式在 `cancer/CancerSheet.gs`，刀表解析規則可用 `node cancer/parse.js cancer/sample-or.txt` 測試；自動紀錄（`csAutoGet_`／`csAutoSet_`）改完跑 `node test/cancer-auto-test.js`；A+ 加入病理（`ccPath_`）跑 `node test/cancer-path-test.js`。
- 登入與「📨 申請存取權」（`auth.js`、`Code.gs` 的登入部分）：說明在 `開發說明.md`「登入與權限」。改完跑 `node test/access-request-test.js` 與 `node test/gas-login-test.js`。
- 展示版（`demo.html`、`demo.js`，給外院看的假資料版本）：說明在 `開發說明.md`「展示版」。新增網站要在 `<head>` 載入 `demo.js`；程式裡加了真名要同步加進 `demo.js` 的 `NAMES`。改完跑 `node test/demo-test.js`。
- 每日備份（`Code.gs` 的 `dailyBackup`）：說明在 `開發說明.md`「每日備份」。改完跑 `node test/backup-test.js`。
- 交班單小幫手（Google 文件側邊欄）：`HandoffDoc.gs`，改完跑 `node test/handoff-doc.js`；交班網站伺服器程式改完跑 `node test/handoff-server.js`；交班網站頁面（`handoff.html`）的貼上流程跑 `node test/handoff-split-test.js` 與 `node test/handoff-paste-test.js`。
- 住院醫師排班：`roster.html`（說明在 `開發說明.md`「住院醫師排班」）。改完跑 `node test/roster-test.js`。
- A+ 交班小幫手（Chrome 外掛，`aplus-ext/`）：說明在 `開發說明.md`「A+ 交班小幫手」。改完跑 `node test/aplus-ext-test.js`、`node test/aplus-bg-test.js` 與 `node test/aplus-flow-test.js`（面板整套流程），並把 `aplus-ext/manifest.json` 的 version 加一（院內電腦靠版本號自動更新）。
- 病歷匯出書籤（`epr/`）：說明在 `epr/開發說明.md`。改 `content.js`／`hook.js`／`research.js` 後跑 `node epr/build.js` 並一起 commit `epr/exporter.js`；研究擷取跑 `node test/epr-research-test.js`，交班單（`handoff.js`）跑 `node test/epr-handoff-test.js`。
- 改了登入（`auth.js`、`Code.gs` 的 auth／oauthReturn_）跑 `node test/gas-login-test.js`。
- 課程錄音轉筆記、教科書／論文／指引 PDF 轉筆記：讀 `notes/開發說明.md`；使用者要調整筆記內容時對照 `notes/筆記調整指南.md`（哪一步、改哪個 prompt／設定），改了 prompt 或設定名稱要同步更新那份指南。改完跑 `node notes/test.js` 與 `node notes/sim.js`。
- 泌尿專科讀書系統（Anki、題庫、`study.html`）：規格在 `study/規格.md`，開發讀 `study/開發說明.md`（PR 3 建立）；改完跑 `node test/study-test.js`；考古題匯入工具（`study/import-exams.js`）跑 `node test/study-import-test.js`、`node test/study-bonus-test.js`（加分試算）、`node test/study-nb-test.js`（讀書室 NotebookLM 連結）、`node test/study-bank-test.js`（個人題庫上傳；新增讀題的地方要走 `studyQs_`，見 `study/開發說明.md`），`node test/study-cards-test.js`（單字卡分頁瀏覽器測試），**考題內容不能 commit**。
- 外科讀書（外專＋ATLS，`surg.html`、`Surg.gs`）：說明在 `surg/說明.md`；改完跑 `node test/surg-test.js`、`node test/surg-page-test.js`（整頁瀏覽器測試）。題目由使用者自己上傳到私人試算表，**考題與 ATLS 教材內容不能 commit**。
- 這個 repo 是公開的（GitHub Pages）：**不要 commit 病人姓名、病歷號、病情、刀表原始檔或討論會紀錄**，測試只用假資料。
- 回覆與文件用繁體中文。
