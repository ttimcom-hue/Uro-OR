# 院內 AI（`hai-*.js`、`hai/ahk/`）

（從 `開發說明.md` 拆出來；總索引與隱私原則在 `開發說明.md`。）

## 院內 AI（`hai-core.js`、`hai-ui.js`、`hai-bookmarklet.js`、`hai/ahk/`）
- 院內 AI＝`https://intraportal.chimei.org.tw/aoaigenir/Controller.ashx`（只在院內網路）。送 `{imode:'User-Prompt', obj:{…身分欄位, user_ques}, other:'special'}`，回答在 `[0].vectors[0].Summary`（備用 `API_BACK` 的 `.content`）。**每位同事用自己的身分欄位（iuser 等），只存在自己電腦的瀏覽器；repo、網站、報告都不能出現任何人的代號或病人資料。**
- `hai-core.js`（node 可測，`window.HAI`）：範本 `TEMPLATES`（交班摘要、交班單 7 欄、SOAP、出院病摘、檢查報告重點、癌症討論會病例摘要、病理轉研究欄位、英文、白話、自由提問；`{{TEXT}}` 換成內容）、`allowed()`（只准 https 的 `chimei.org.tw` 網址，病人資料不會送到院外）、`splitBatch()`（一行 `===` 或 `---` 隔開多位病人）、`body()`（json／form／formnested 三種送法）、`extract()`、`toCode`／`fromCode`（設定碼 `HAI1:`＋base64，只含網址與身分欄位，不含標頭）、`iniObj()`（AHK config.ini 的 `[obj]`）、`load`／`save`（預設 sessionStorage，勾「記在這台電腦」才 localStorage `hai:cfg`）、`ask()`（fetch，預設 `credentials:'omit'`，150 秒逾時，錯誤 `kind`：cfg／net／timeout／http）。
- **網站直接呼叫**（`hai-ui.js` 的 `HAI.run`）：交班網站「🤖 院內 AI 整理」（7 欄，按「填入並拆到各欄」）、癌症討論會術前資料「🤖 院內 AI 病例摘要」（只送診斷、術式、檢查，不送姓名病歷號）、院內小工具「在這裡直接問」。院內 AI 很可能不接受別的網站呼叫（CORS）：第一次先送無害的 `TEST_Q`，通了才送病人資料，結果記在 localStorage `hai:direct`（ok／blocked）；不通或沒設定就改成「📋 複製 prompt」＋貼回覆。JSON 送法會先做 preflight，被擋時病人資料不會送出。
- **書籤**（`hai-bookmarklet.js`，主要路線）：在院內 AI 網頁上跑＝同一個網站，沒有 CORS 問題，自動帶登入。勾住頁面的 XHR／fetch，從使用者自己問一題（例如「22」）的 Controller.ashx 請求抓身分欄位與送法；抓不到可貼 F12 的 payload。Shadow DOM 面板：選範本、`===` 批次、逐份送出、複製全部（7 欄用空行接，交班網站可直接拆）、「📋 複製設定碼」（給網站用）、「📋 AHK 設定」。頁面標頭只留在記憶體。「📊 研究表單」模式讀病歷匯出的去識別填表檔，用 `epr/formfill.js`（從同一個 `__haiBase` 載入）逐位問院內 AI、輸出黃格 Excel，結果只在分頁記憶體；說明在 `epr/開發說明.md`「研究表單」。載入器 `aplus.html` 的 `haiLoaderSrc`（raw → jsDelivr → 本站，回應要含 `__haiBM`）。
- **AHK 小工具**（`hai/ahk/`，任何視窗選字 Ctrl+Alt+A）：`aplus.html` 的 `HAI_AHK` 清單即時打包 ZIP；`config.ini` 的身分欄位一定留空；`prompts/07–09` 要和 `hai-core.js` 的範本一字不差（測試會比對）。
- **病歷匯出新病人交班單 → 院內 AI**：病歷匯出面板「🤖 送院內 AI 整理」把程式整理的 7 欄＋精簡原文傳到院內 AI 分頁（`haiForm:'ho'`），書籤 `runHo` 逐位用 `hoEpr` 問、`hoMerge` 合併（姓名病歷號、排刀、⚑ 提醒保留程式抓的）。細節見 `epr/開發說明.md`。
- Google 網址版只會內嵌根目錄的 `.js`，所以這三個檔放根目錄。測試：`node test/hai-test.js`（沒有瀏覽器時只跑純函式、AHK 檔案與語法檢查）。
