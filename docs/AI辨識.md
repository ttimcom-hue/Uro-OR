# AI 辨識（`Code.gs`「AI 辨識」段）

（從 `開發說明.md` 拆出來；總索引與隱私原則在 `開發說明.md`。）

## AI 辨識（Claude API 或免費的 Gemini API，`Code.gs` 的「AI 辨識」段）
- **Gemini（免費）**：沒有 `CLAUDE_API_KEY`、但有指令碼屬性 `GEMINI_KEY`（Google AI Studio 建立）時，`aiCall_` 改用 `gemCall_`：Claude 格式的 text／image／document 轉成 Gemini `inline_data`，schema 改成文字要求＋`responseMimeType: application/json`，網路搜尋改用 `google_search`。模型依序試 `GEM_MODELS`（404 換下一個），可用 `GEMINI_MODEL` 指定；429＝免費額度用完，下次再試。**免費方案的內容可能被 Google 用來改善產品**：只送會議投影片（已跳過病例類）、行程表、班表，不送病人資料。測試：`node test/ai-doc-test.js`（假資料、不連網）。
- **科務收件匣**：Drive「泌尿科 科務收件匣（班表・開會行程・研討會）」（在 chimeigucr@gmail.com，Apps Script 用這個帳號跑才讀得到；`INBOX_FOLDER_ID`，指令碼屬性 `INBOX_FOLDER` 可換）裡的 PDF／圖片**不看檔名**全部交給 `calDocAI_`；晨會資料夾則照舊只讀檔名含「開會行程／人力表／行程表／值班／班表」的。
- **班表與休假代理**（`calDocAI_` 一次讀完，`AI_DOC_SCHEMA`）：`ward` 外科部病房值班表（GU/CS/CVS 一線 w1、二線 sec、4BI／3BI icu、總值 tot）、`er` 泌尿外科急診值班（一線、二線、主治、總值）、`eswl` 碎石人力（一線、主治）、`leaves` 人力表下方的休假／出國／訓練與代理（代理可分段）。只存人名與日期，不存分機。存在 meeting_cal 那一列（Drive 檔案 `v:5`＝會議與班表兩次都成功；有一次失敗存 `v:0`＋`err`，下次排程重讀，`tries` 最多 3 次；`calDone_()` 判斷，舊版 v4 以前讀過、但沒讀到會議的人力表／開會行程／行事曆檔會重讀一次；`meetingCalRead().files[].err／retry` 讓入口與行事曆標「有部分沒讀到」），`meetingCalRead()` 合併成 `meeting/cal.duty`（同月較新的檔案逐日覆蓋）與 `meeting/cal.leaves`。
  - `calDocRun_` 分兩次問 AI：①會議＋休假代理 ②三張班表（一次全部問，四頁人力表 PDF 的回覆太長會被截斷、整份失敗）。一次失敗另一次照樣保存，原因放在 `err`（上傳結果顯示「有一部分沒讀成功」）。Gemini `maxOutputTokens` 32768，被截斷（`MAX_TOKENS`）會回報清楚的錯誤。
  - 某一段失敗（AI 太忙 503、回應不完整、網路斷）只重試那一段（`aiRetry_`，最多再 2 次，間隔 2、4 秒）；額度用完 429、回覆太長被截斷、被拒、沒設定金鑰不重試；整份超過 150 秒就不再重試（Apps Script 上限 6 分鐘）。改完跑 `node test/cal-retry-test.js`。
  - 表上沒寫年月（例如外科部值班表截圖）：`dutyMonth_` 先看檔名的年月（2026.11、202611、11月）；檔名裡的**完整日期**（「螢幕擷取畫面 2026-11-27」）是截圖日，當參考日期不當月份；再用參考日期（截圖日或上傳日）15 號以後算下個月。表上天數比那個月多（31 天配到 11 月）就往後一個月。上傳時可在入口選「班表月份」指定（`month`，`how:'手動指定'`）。
  - 已存的班表用 `dutyFix_` 依新規則重算（表頭、手動指定、舊版沒有 `how` 的不動）。`meeting/cal.files` 列出每個上傳／Drive 檔案（值班天數、月份、休假、會議數），入口上傳區塊與行事曆都列出來，入口可直接刪除上傳的檔案（`calDel`）。
  - 研討會邀請函、演講：整場只列一筆（主題、講者、地點），議程裡的 Opening、Closing、各講題不各列。
  - 人名讀錯字：`calDocRun_` 把人員名冊（只有姓名）附在提示裡，請 AI 把只差一個字的校正成名冊寫法；調度板 `applyDutyRows` 與行事曆 `nmIs` 也容許三個字以上錯一個字（`near1`，調度板要只對到一個人）。
  - 會議網址：入口「讀取網址」→ `action=meetingUrl`（`meetingUrl_`，要登入）抓網頁文字（或網址直接是 PDF／圖片）交給 AI，存成 `w:` 來源；要登入或靠 JavaScript 才顯示的網頁讀不到。
  - 貼上文字（LINE 公告）：行事曆「⚙ 例行與匯入」、入口上傳卡片「📋 貼上 LINE 公告文字」→ `action=meetingText`（`meetingText_`，要登入；LINE 機器人「#會議 文字」走 `lineTextCal_`）。`calDocRun_(doc,name,{text:true})` 只問一次（會議，不讀班表），提示今天日期（沒寫年份取今天以後最近的那天）、@英文名（中文名）用中文名、分批日期各列一筆、繳交期限列成「…繳交截止」；有讀到才存成 `t:文字MD5` 來源（`src:'文字：第一行'`，可刪除）。
  - 更新公告（改日期、互換、換人、取消）：`meetingText_` 把之前貼的、今天以後的 `t:` 活動編號交給 AI，AI 回 `replaces`（被更改的編號）＋更改後的完整活動。被取代的從原本那列拿掉、存進新公告那列的 `rep:[{k,x}]`，並清掉那場手動選的 `calendar/events.who`；刪除或重貼新公告時 `calUnrep_` 還原活動。只會取代貼上文字的活動，不動 PDF、晨會網站、已轉成正式活動的。「R3-R5」用名冊級別（`rosterLevels_`）對人名；報告要求存 `items[].note`。測試 `node test/cal-text-test.js`。
  - 會議附件：上傳的檔案有讀到會議、而且沒有班表／休假時，`attSave_` 用 Drive REST（drive.file）存到 Apps Script 自己建立的「泌尿科 行事曆附件」資料夾（`ATT_FOLDER`），設成知道連結可檢視；Drive 收件匣的檔案直接連到原檔。行事曆活動詳細顯示「📎 附件」與圖片縮圖；刪除上傳時一起刪附件。
  - 讀完很久的檔案（Tim 2026-12-29：避免雲端太滿）：讀成功（Drive 檔要 v5、沒有 err）超過 30 天的，入口與行事曆的檔案清單收起來（`calOld_`）；每天一次（`calTidy_`，`meetingCal` 排程）把其中檔案裡最晚日期（會議、值班月份、休假）也過了 30 天的原檔移到雲端硬碟垃圾桶：只動科務收件匣裡的檔案與 `attSave_` 存的附件，晨會資料夾不動；讀到的資料留著，只拿掉 `file`、記 `gone`。測試 `node test/cal-tidy-test.js`。
  - 調度板：`inboxDuty()` 把 `duty[月].ward` 套進 `cfg.duty`（同「上傳值班表圖片」規則，只留對得到本科住院醫師的名字）；每月 ts 變大才套一次（記在 `cfg.dutyAuto`），之後手動修改不會被蓋掉。
  - 人力表「星期六住院醫師開刀房人力」：`calDocRun_` 第二次（班表）一起讀成 `sat`（`{d, or:[名], opd:[名]}`，「宛妤/又瑄(OPD)」拆成兩人；專師週六值班不讀），存在 `meeting/cal.duty[月].sat`。Drive 檔案 `v:3`：檔名含「人力表」、v2 讀過的會重讀一次。調度板 `inboxSat()` 套進週六人力 `cfg.sat`（上刀房＝報一天，當天值班＝值班；(OPD)＝上午 OPD；`src:'人力表'`），每月 ts 變大才套一次（`cfg.satAuto`），之後手動改不會被蓋掉。只寫名字（兩個字）讀錯一個字也算（`resMatch(name,true)`，要只對到一個人）。
  - 人力表第一頁「病房工作責任表」的本月在科人員：`staff:{vs,r,np,fw:[{vs,r}]}`（`fw`＝誰跟哪位主治，2026-12-26 之後讀的檔案才有，排班網站「R 跟哪位主治」直接帶入，舊檔不重讀以免蓋掉手動改過的班表；Drive 檔案 `v:4`，人力表重讀一次），存 `meeting/cal.duty[月].staff`（較新的檔案為準）。調度板 `inboxStaff()`：**今天所在的月份**有列的住院醫師設為在科、沒列的不在科（Fellow 不動），每月 ts 變大才套一次（`cfg.staffAuto`），改完 `rosterPushSoon()` 同步到名冊；人力表上有、名冊沒有的人在提示裡列出（請到人員名冊新增）。
  - 人力表的休假（`meeting/cal.leaves`）：調度板 `inboxLeaves()` 加進休假登記 `cfg.leaves`（全天、`src:'人力表'`），每筆只加一次（`cfg.lvAuto`），之後在調度板改或刪不會被加回來。科務入口首頁「住院醫師休假／主治休假」也直接列人力表的休假（`mcLvToday`，用名冊全名對人，同一人不重複）。
  - 科務入口首頁：今晚值班（調度板還沒套用時先顯示 GU 一線／二線／總值）、泌尿科急診、休假代理。碎石值班（`eswl`）照樣辨識、存在 `meeting/cal.duty`，但使用者說不重要，入口與 LINE 機器人都不顯示。
  - 科務入口首頁「📥 上傳班表、開會行程、會議網址」（`upCard`／`upSend`，平常收成一行，點開才用）：跟行事曆「例行與匯入」一樣打 `action=meetingUpload`（要登入、要有 AI 金鑰），回傳會議場數 `n`、值班天數 `duty`、休假代理筆數 `lv`；檔案本身不存，要刪除到行事曆「⚙ 例行與匯入」。可以一次選好幾個檔（行事曆的開會行程上傳也一樣）：`site.js` 的 `SITE.upQueue` 照選的順序一個一個送、每個檔記住加入時的班表月份；失敗／讀到一部分／沒讀到的有「🔁 重跑」與「重跑全部」（檔案只留在頁面記憶體，關頁要重選，還沒讀完離開會提醒）；AI 額度用完、沒登入時後面的先暫停不送。選檔的 `<input type=file>` 由 `SITE.upQueue().pick()` 放在 body 最後，不跟著畫面重畫（手機選檔回來首頁會 load→render，放在卡片裡會被換掉、選好的檔沒人收到）。Gemini 某個模型 500／503 太忙會換下一個（`gemCall_`）。同一個檔重跑用內容 MD5 蓋過，不會重複。改完跑 `node test/hub-upload-queue-test.js`。
  - 行事曆：休假旁顯示代理（`leaveItems`；人力表的休假優先，調度板同一人的那筆不重複；主治休假也顯示 `vsLeaves.sub`）。
- **一次性設定**：到 Anthropic Console 建立 API key → Apps Script「專案設定（齒輪）→ 指令碼屬性」新增 `CLAUDE_API_KEY`＝那把 key。**不要寫進 repo**。不用加新的 Google 權限（用既有的 `script.external_request`）。
- 模型 `claude-opus-5-5`，`fallbacks: "default"`（遇到安全分類拒絕時自動改用別的模型重跑）。沒有金鑰時：截圖改用舊的 Drive OCR（`mtgImgOcr_`），PDF 上傳與學會日期自動更新停用。
- **晨會簡報截圖**（`mtgImgAI_`）：最近 3 週～未來 5 週的主簡報，挑提到會議／研討會／課程的投影片＋後面只有圖片的投影片，文字與圖片一起送；**跳過 MM、預報、個案、影像等可能有病人資料的投影片**。結果存 `weeks[].img`（`imgBy:'ai'`），簡報沒改就沿用；設定金鑰後舊的 OCR 結果會自動重做。
- **每月開會行程 PDF**（`calDocAI_`）：行事曆「例行與匯入」上傳（要登入，`action=meetingUpload`），或把檔名含「開會行程／人力表／行程表」的 PDF 放進 Drive「W2 科部晨會」資料夾（每小時 `meetingCal()` 讀新的或改過的；網址 `?action=meetingCal` 也能觸發，要登入且有交班單權限）。只取開會行程表，不取值班、人力、分機。不存檔案本身。
- **重要醫學會**：`MTG_CONF` 內建清單（2026/11 查證：TUA 半年會、EAU Endourology Masterclass、EAU、JUA、外科醫學會、AUA、TUA 年會、UAA）＋每 7 天 `confAI_()` 用 Claude 網路搜尋更新日期、地點、投稿截止（AI 查到較新的才覆蓋）。
- **定時上網更新**（`confRefresh_`，`meetingCal()` 每小時檢查，每 `CONF_DAYS` 天、預設 3 天做一次；行事曆「例行與匯入」編輯模式可按「🔄 立即上網更新」＝`?action=confRefresh`，要登入）：
  - `confAI_`：各醫學會的日期、地點、投稿截止、**錄取通知日、錄取名單網址、開放報名、早鳥截止、報名截止**（kind：錄取公告／開放報名／報名截止）。
  - `tuaAI_`：抓 TUA 行事曆（`TUA_CAL_URL`，可用指令碼屬性覆蓋；有嵌入 Google 日曆就讀公開 .ics，否則讀網頁文字），請 AI 只挑 **大型會議、南部（嘉義以南）、奇美主辦／協辦／有奇美講者** 的活動與其報名日期，存在 `meeting_cal` 的 `tua` 列。（這個雲端開發環境連不到 tua.org.tw，是由 Apps Script 去抓。）
  - `accAI_`：投稿狀況表有人投的醫學會，錄取名單公布或通知日已到 → 到名單裡找奇美泌尿科的作者，存在 `acc:<key>`，`meeting/cal.acc` 給網站顯示（晨會網站投稿狀況表上方黃色提示、下次晨會建議「錄取結果已公布，更新投稿狀況」）。每 3 天找一次，通知日後 45 天停止。
  - 晨會網站的重要會議只列 45 天內的報名、錄取事項。
- 行事曆（calendar.html）：`meeting/cal` 的活動 src＝`a`；同一天、時間差 40 分鐘內的例行會議會併成一場（顯示「📋 行程表名稱」）。晨會網站：醫學會、投稿截止、院際會議列在「重要會議」，科內例行的只在行事曆。
