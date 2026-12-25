# LINE 機器人與手機通知（`Line.gs`、`Push.gs`）

（從 `開發說明.md` 拆出來；總索引與隱私原則在 `開發說明.md`。）

## LINE 機器人（`Line.gs`）
- **狀態**：2026-12-22 重新啟用設定（12/11 因為設定太麻煩停過）。沒有金鑰就完全不動。不用機器人時的替代做法：行事曆「🔗 複製出席連結」、入口「＋ 新增公告」、「📋 複製貼 LINE」、入口上傳。
- **設定頁**：`hub.html#line`（「👤 我的帳號」最下面，限管理員），四步驟和檢查結果都在頁面上：
  1. LINE 官方帳號後台（manager.line.biz）建立官方帳號 → 設定 › Messaging API › 啟用。2024-09-04 起不能直接在 LINE Developers 建立 Messaging API channel，一定要從這裡。
  2. 把 Channel ID 和 Channel secret 貼到設定頁（或改貼長期的 Channel access token）。`lineSetup_` 先向 LINE 確認金鑰，再產生 `LINE_HOOK`、用 LINE 的 API 填好 Webhook 網址。每存一次就換一組 `LINE_HOOK`，網址外流時重存一次即可。
  3. LINE 後台的開關（LINE 沒有開放 API，要自己按）：Webhook 開、自動回應訊息關、歡迎訊息關、加入群組接受。
  4. 加好友私訊「選單」測試，再邀進群組；大家按「👤 我的」選自己的名字。
- **科務入口「LINE 小幫手」頁**（`hub.html#bot`，`botPage()`，首頁工具圖示）：加好友連結、QR code（LINE 官方的 `qr-official.line.me`，讀不到就不顯示）、怎麼用；不用登入。名稱和 ID 來自 `?action=linebot`（`linePub_`，只回這兩個公開的值，記在 `LINE_BID`／`LINE_NAME`）。測試：`node test/line-bot-test.js`。
- **速度**（2026-12-24 使用者：按鈕很慢）：Apps Script 啟動本身約 1–2 秒省不掉，其他能省的都省：
  - 資料快取 `lineWarm_`：一次備好多個鍵（快取鍵 `ln:鍵`，精簡成機器人要用的欄位，**刀的內容不進快取**）。`dataSetMany_`、`calWrite_`、`meetingWrite_` 存檔後呼叫 `lineStale_` 換版本號，只有改過的那份會重讀；`ghAutoUpdate` 每小時用 `lineWarmAll_` 先備好。**要改資料的地方一定用 `lineFresh_`，不能用 `lineJson_`**；直接在試算表手動改，最多一小時後機器人才看得到。新增會寫這些資料的程式，記得呼叫 `lineStale_`。
  - 金鑰 `LINE_TK`：用 ID＋secret 換 30 天的，25 天換一次；LINE 回 401 會重換一次再送。指令碼屬性一次 webhook 只讀一次（`LINE_P`）。
  - 底部選單兩頁（`LINE_MENU_PAGES`，別名 `uro-main`／`uro-more`）：換頁和開網站在手機上直接完成。私訊按按鈕有 `displayText`，馬上看得到按了什麼。
  - 設定頁「最近收到訊息」會顯示伺服器處理了幾秒（不含 Apps Script 啟動）。
- **伺服器**：`doPost` 的 `line.state`／`line.test`／`line.save`／`line.off` → `lineAdmin_`（要登入而且是管理員；沒啟用登入時一律拒絕）。指令碼屬性 `LINE_CID`、`LINE_SECRET`（或 `LINE_TOKEN`）、`LINE_TK`、`LINE_HOOK`，**不寫進 repo、不回傳、不記在 log**。送訊息一律用 `lineTok_()` 拿金鑰（用 ID＋secret 換，見「速度」），不要直接讀 `LINE_TOKEN`。
- `lineHook_` 要用 `HtmlService` 回應：`ContentService` 會先回 302 轉址，LINE 會當成失敗。設定頁「最近收到訊息」只記時間和回覆代碼（快取 6 小時），不記內容。
- **不用記指令**（2026-12-25 使用者：現在和未來所有功能都要能用點的）：
  - **新增功能的規則**：動作寫進 `lineDo_`，按鈕放選單或「全部功能」卡（`lineMoreCard_`）；打字指令只能加在 `LINE_CMDS` 表，每列對應一個按鈕動作。`line-test.js` 從選單開始按遍所有按鈕（群組手機、群組電腦、私訊各一次），有動作按不到就不過；回覆文字也不能叫人「打某某指令」（群組叫出選單除外）。
  - **要打內容的**（公告、會議文字）：按「發公告」後 10 分鐘內那個人的下一則文字就是內容（`linePlain_`，等待狀態在快取 `linewait:`）；先出確認卡（`lineDraft_`，內容放快取 1 小時），按「發公告」或「放進行事曆」才發布或交給 AI，只有本人能按。私訊直接貼 6 個字以上的文字也會出同一張卡。
  - 群組先傳了圖才按「傳會議圖」→ 可選「用剛剛那張」（`do|last`，15 分鐘內）。按了之後也可以貼網址或公告文字。
- **按鈕**（2026-12-22 使用者：希望用按的，不要打字）：每顆按鈕送 postback `do|動作|參數`，由 `lineDo_` 處理；三個地方共用同一組動作：
  - **選單卡片** `lineMenuCard_`（打「選單」或 @機器人；群組、電腦版都能用）、「更多」`lineMoreCard_`（公告列表、讀書、我是誰、說明、各網站連結）。
  - **圖片**都是 `img/make-line-menu.js` 自己畫的（吉祥物「小腎」、粉圓字型 OFL；字型不放 repo，用法在檔頭）：`line-menu.png` 底部選單、`line-hero.png` 選單卡片橫幅、`line-bot.png` 大頭貼（LINE 後台要自己上傳，API 不能換）、`line-icon-192.png` 科務入口。**不用醫院院徽、照片或網路圖片**（沒有授權，repo 是公開的）。
  - **底部選單**（圖文選單，LINE 只在私訊顯示；最上面的橫幅開科務入口）：圖片 `img/line-menu.png`；按鈕順序 `LINE_MENU_ACTS` 要跟圖片一樣。機器人收到訊息時 `lineMenuAuto_` 自動安裝（失敗 30 分鐘後再試，設定頁「重新檢查」會馬上試），**改圖或改按鈕要把 `LINE_MENU_VER` 加一**。
  - **快速按鈕** `lineQuick_`：附在每次回覆下面，只有手機看得到。
  - 今天（刀房台數、值班、今明活動、3 天內公告；**不放刀的內容**）、值班（前一天／後一天／選日期）、我的（值班、要報告的與預報日、科會待辦、還沒回覆的活動）、出席（卡片多「誰還沒回」：`lineNoReply_`，邀請對象和休假／值班規則同 `calendar.html`）、發公告（手機自動打開鍵盤並填好「#公告 」）、傳會議圖（群組：按的那個人 10 分鐘內的下一張圖才處理，一次一張）。
  - **選「我是誰」** `lineWhoCards_`：沒綁定的人按「我的」或「參加」就出現名冊按鈕，選完直接登記剛剛的出席；已綁定的人按到別人的名字會先問。
  - 群組裡單獨出現「今天」「我的」「公告」不當指令（平常聊天也會說），要 @機器人 或加 `/`。
- **指令**：選單、說明｜今天｜我的｜公告｜我是 名字（綁定，存在指令碼屬性 `LINE_USERS`：LINE 使用者 ID → 名冊 id）｜出席（近 45 天的 Seminar／學會活動卡片，按鈕寫進 `calendar/events.att`）｜值班、明天值班（調度板 duty＋`meeting/cal.duty` 的泌尿科急診＋休假代理；碎石不顯示）｜我的值班（綁定者約兩個月內的值班日）｜行程（兩週內的行事曆活動、晨會網站會議、醫學會）｜晨會（下次週二議程）｜讀書（專科讀書今日摘要＋連結）｜讀書提醒 開／關（`Study.gs`，見 `study/開發說明.md`）｜#公告 內容（存進 `line/notices`；含 7–8 位數字視為病歷號，不同步）｜傳圖片或 PDF 後 15 分鐘內打 #會議（群組）／私訊直接傳圖或貼網址 → `calDocRun_` 辨識，存成 `l:訊息id` 來源（跟網站上傳同一套：會議、班表、休假；沒讀到就不存；有會議、不是班表才存附件）。
- **週六調查**（住院醫師排班用）：「週六調查」出卡片（預設下個月，可寫「週六調查 2月」），按日期＝不能、再按取消、「都可以」；「週六統計」列出名單與還沒回的人；也可打「週六不能 1/9 1/16」「週六都可以」。postback `sat|YYYY-MM|日／ok／sum`，存 `roster/YYYY-MM/p/人員id` 的 `sx`、`sa`（讀寫都不用快取）。名冊上不在科的 R1、R2 也能綁定和回答（`linePeopleW_`），出席統計仍用 `linePeople_`。群組的一般留言不讀。
- **隱私**：群組裡只處理指令、#公告、#會議，和剛按過「發公告」「傳會議圖」的那個人 10 分鐘內的下一則，其他對話不處理不存；圖片和文字只在按了按鈕、標了 #會議或私訊傳圖時才交給 AI。Apps Script 讀不到 LINE 的簽章標頭，所以用 `?line=` 秘密參數擋外人；網址外流的話到設定頁重存一次，會換一組 `LINE_HOOK`。
- **費用**：一律用「回覆」（免費）。`LINE_PUSH=1` 才允許推播（回覆逾時時補送、`lineDaily` 每天 18 點推「明天值班與活動」到群組，要先在編輯器執行 `lineDailySetup()`；專科讀書每天 07:00 私訊提醒與週日週報，要執行 `studyLineSetup()`，私訊一人一則）；推播按群組人數計算則數，免費額度很快用完，預設關閉。
- 測試：`node test/line-test.js`（模擬 webhook 事件與管理員設定、假資料、不連網）、`node test/line-page-test.js`（設定頁瀏覽器測試）。

## 🔔 手機通知（`Push.gs`、`sw.js`、科務入口「👤 我的帳號」）
- 科務入口或 LINE 發公告（`line/notices` 出現沒看過的項目 id）時，推播給有開通知的裝置。急診刀（`er/list`）通知**先關閉**（`PUSH_TOPICS` 的 `off: true`；2026-12-17 使用者：刀表還是手動匯入、不即時），仍會記下已看過的項目，拿掉 `off` 就能開，不會一次推舊的。`Code.gs` 的 `dataSetMany_` 寫完資料後呼叫 `pushHook_`（包在 try 裡，推播失敗不影響存檔）。
- 第一次（指令碼屬性 `PUSH_SEEN_ER`／`PUSH_SEEN_NOTICE` 還沒有）只記下現有項目、不推；一次新增超過 10 項（匯入、還原）不推；同時編輯造成項目暫時消失再出現不重推。
- **不用第三方帳號**：Apps Script 自己產生 VAPID 金鑰（指令碼屬性 `VAPID_D` 私鑰、`VAPID_PUB` 公鑰），用純 JS 的 P-256 ES256 簽章（RFC 6979），直接 POST 到瀏覽器內建推播伺服器（只接受 FCM／Mozilla／Apple／Windows 的網址）。用的是原本就有的 `script.external_request` 權限，沒有新增權限。
- **推播沒有內容**：伺服器把一般文字（「🚑 新增 N 台急診刀」「📢 科務入口有 N 則新公告」）放進快取 1 小時（鍵＝推播網址 SHA-256 的前 22 字），手機 `sw.js` 收到空白推播後用同樣算法去問 `?action=pushmsg&id=…`。**通知文字不能放病人、床號、術式、醫師或公告內容。**
- 訂閱：要登入（任何 Google 帳號）才能 `push.sub`，清單存 `push/subs`（email、推播網址、時間；最多 500）；推播伺服器回 404／410 自動移除；`push.unsub` 不用登入（要知道推播網址）。
- 網頁：科務入口「👤 我的帳號 › 🔔 手機通知」開啟／測試／關閉；開啟時把 Apps Script 網址存進 `uro-push` 快取給 `sw.js` 用。iPhone 要先加到主畫面（iOS 16.4+）；Google 網址版（iframe）不能開。
- **🆕 新功能通知（每天最多一則）**：`ghAutoUpdate` 每小時呼叫 `pushNewFeaturesRun_`，讀 GitHub main 的 `changelog.js`，最前面有還沒通知過的版本、台北 17–21 點、今天還沒推過，就推「🆕 科務入口有 N 項新功能」（內容只放版本紀錄標題，點開科務入口首頁）。指令碼屬性 `PUSH_SEEN_CL`（通知到哪一版）、`PUSH_CL_DAY`（哪一天推過）；第一次只記版本不推，找不到上次的版本時只列近 7 天。
- 測試：`node test/push-test.js`（簽章、訂閱、觸發）、`node test/sw-push-test.js`（手機端顯示與點開）、`node test/push-news-test.js`（新功能通知）。
