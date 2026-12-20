# LINE 機器人與手機通知（`Line.gs`、`Push.gs`）

（從 `開發說明.md` 拆出來；總索引與隱私原則在 `開發說明.md`。）

## LINE 機器人（`Line.gs`）
- **目前不使用**（使用者覺得設定太麻煩；程式留著，沒有 `LINE_TOKEN` 就完全不動）。替代做法：出席用行事曆「🔗 複製出席連結」、公告用入口「＋ 新增公告」、值班用入口「📋 複製貼 LINE」、會議圖片用入口上傳。
- **一次性設定**（要啟用時，管理者做一次）：
  1. 到 LINE Developers（developers.line.biz）用科部的 LINE 帳號登入 → 建立 Provider → 建立「Messaging API」channel（會同時建立一個 LINE 官方帳號）。
  2. Messaging API 分頁：發行「Channel access token（long-lived）」。LINE Official Account Manager 的回應設定：**關閉自動回應訊息**、**開啟 Webhook**、允許加入群組。
  3. Apps Script › 專案設定 › 指令碼屬性：`LINE_TOKEN`＝剛剛的 token；`LINE_HOOK`＝自己取的一串 20 碼以上英數字（當密碼用）。**都不要寫進 repo。**
  4. Messaging API 分頁的 Webhook URL 填：`Apps Script 網址/exec?line=LINE_HOOK 那串字`，打開「Use webhook」。按「Verify」可能顯示錯誤（Apps Script 會先轉址），實際收得到訊息就沒關係。
  5. 用手機掃 QR code 加機器人好友，再把它邀進科內群組。大家各自打一次「我是 自己的名字」綁定。
- **指令**：說明｜我是 名字（綁定，存在指令碼屬性 `LINE_USERS`：LINE 使用者 ID → 名冊 id）｜出席（近 45 天的 Seminar／學會活動卡片，按鈕寫進 `calendar/events.att`）｜值班、明天值班（調度板 duty＋`meeting/cal.duty` 的泌尿科急診＋休假代理；碎石不顯示）｜我的值班（綁定者約兩個月內的值班日）｜行程（兩週內的行事曆活動、晨會網站會議、醫學會）｜晨會（下次週二議程）｜讀書（專科讀書今日摘要＋連結）｜讀書提醒 開／關（`Study.gs`，見 `study/開發說明.md`）｜#公告 內容（存進 `line/notices`；含 7–8 位數字視為病歷號，不同步）｜傳圖片或 PDF 後 15 分鐘內打 #會議（群組）／私訊直接傳圖或貼網址 → `calDocRun_` 辨識，存成 `l:訊息id` 來源（跟網站上傳同一套：會議、班表、休假；沒讀到就不存；有會議、不是班表才存附件）。
- **隱私**：群組裡只處理指令與 #公告、#會議，其他對話不讀不存；圖片只在標了 #會議或私訊時才交給 AI。Apps Script 讀不到 LINE 的簽章標頭，所以用 `?line=` 秘密參數擋外人；網址外流的話換一組 `LINE_HOOK`。
- **費用**：一律用「回覆」（免費）。`LINE_PUSH=1` 才允許推播（回覆逾時時補送、`lineDaily` 每天 18 點推「明天值班與活動」到群組，要先在編輯器執行 `lineDailySetup()`；專科讀書每天 07:00 私訊提醒與週日週報，要執行 `studyLineSetup()`，私訊一人一則）；推播按群組人數計算則數，免費額度很快用完，預設關閉。
- 測試：`node test/line-test.js`（模擬 webhook 事件、假資料、不連網）。

## 🔔 手機通知（`Push.gs`、`sw.js`、科務入口「👤 我的帳號」）
- 科務入口或 LINE 發公告（`line/notices` 出現沒看過的項目 id）時，推播給有開通知的裝置。急診刀（`er/list`）通知**先關閉**（`PUSH_TOPICS` 的 `off: true`；2026-12-17 使用者：刀表還是手動匯入、不即時），仍會記下已看過的項目，拿掉 `off` 就能開，不會一次推舊的。`Code.gs` 的 `dataSetMany_` 寫完資料後呼叫 `pushHook_`（包在 try 裡，推播失敗不影響存檔）。
- 第一次（指令碼屬性 `PUSH_SEEN_ER`／`PUSH_SEEN_NOTICE` 還沒有）只記下現有項目、不推；一次新增超過 10 項（匯入、還原）不推；同時編輯造成項目暫時消失再出現不重推。
- **不用第三方帳號**：Apps Script 自己產生 VAPID 金鑰（指令碼屬性 `VAPID_D` 私鑰、`VAPID_PUB` 公鑰），用純 JS 的 P-256 ES256 簽章（RFC 6979），直接 POST 到瀏覽器內建推播伺服器（只接受 FCM／Mozilla／Apple／Windows 的網址）。用的是原本就有的 `script.external_request` 權限，沒有新增權限。
- **推播沒有內容**：伺服器把一般文字（「🚑 新增 N 台急診刀」「📢 科務入口有 N 則新公告」）放進快取 1 小時（鍵＝推播網址 SHA-256 的前 22 字），手機 `sw.js` 收到空白推播後用同樣算法去問 `?action=pushmsg&id=…`。**通知文字不能放病人、床號、術式、醫師或公告內容。**
- 訂閱：要登入（任何 Google 帳號）才能 `push.sub`，清單存 `push/subs`（email、推播網址、時間；最多 500）；推播伺服器回 404／410 自動移除；`push.unsub` 不用登入（要知道推播網址）。
- 網頁：科務入口「👤 我的帳號 › 🔔 手機通知」開啟／測試／關閉；開啟時把 Apps Script 網址存進 `uro-push` 快取給 `sw.js` 用。iPhone 要先加到主畫面（iOS 16.4+）；Google 網址版（iframe）不能開。
- **🆕 新功能通知（每天最多一則）**：`ghAutoUpdate` 每小時呼叫 `pushNewFeaturesRun_`，讀 GitHub main 的 `changelog.js`，最前面有還沒通知過的版本、台北 17–21 點、今天還沒推過，就推「🆕 科務入口有 N 項新功能」（內容只放版本紀錄標題，點開科務入口首頁）。指令碼屬性 `PUSH_SEEN_CL`（通知到哪一版）、`PUSH_CL_DAY`（哪一天推過）；第一次只記版本不推，找不到上次的版本時只列近 7 天。
- 測試：`node test/push-test.js`（簽章、訂閱、觸發）、`node test/sw-push-test.js`（手機端顯示與點開）、`node test/push-news-test.js`（新功能通知）。
