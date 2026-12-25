⚠ 2026-12-26：院內電腦的防毒軟體曾封鎖這支程式。要等資訊室在防毒上放行後才能執行；自己不要關防毒或加例外。
   給資訊室的審核說明（用途、會做與不會做的事、檔案 SHA-256）：資訊室審核.md

報告／資料批次擷取 report-batch（HIS-only）
================================================

為什麼需要它
------------
檢查報告的 Impression（CT／bone scan／病理等）只在桌面 HIS 裡，網頁病歷和你的
抓取書籤都讀不到。所以這些走這條 qrylab 路線；網頁上讀得到的資料，還是用書籤比較
快比較穩。兩者各管各的，結果可在本機用病歷號對起來。

這支程式做什麼
--------------
把你本來就有權限、一個一個查的動作自動化：給一份病歷號清單，它逐一（固定間隔）
讓 HIS 查詢、等檔案出現、抓出你要的欄位，寫成一份 CSV。它只是「加速你手動會做的
事」，不繞過任何權限或登入。

泛用：一個研究主題 = 一個「來源設定檔」
----------------------------------------
不同研究主題在 HIS 是不同查詢、輸出到不同資料夾、要抓的欄位也不同。所以每個主題
只要定義一段設定，共用同一套隱私框架（上限／固定間隔／稽核／填用途／去識別）。

每個主題四格：
  QryDir       HIS 這個查詢把檔案寫到哪個資料夾
  FilePattern  檔名樣式（例如 qrylab_*.txt、lab_*.txt）
  Mode         sections（抓指定段落標題）或 full（整份全文收成一欄）
  Sections     sections 模式要抓的段落標題（逗號分隔；full 可留空）

內建主題：
  exam-reports     檢查報告判讀段落（Impression/Findings/結論/診斷；陰囊超音波另抓
                   Testis/Epididymis/Supratesticular regions/Other），預設主題
  report-fulltext  整份報告全文（不分段，先收起來之後再處理）
  TEMPLATE         新主題範本（不能直接拿它跑）

看有哪些主題：
  powershell -ExecutionPolicy Bypass -File report-batch.ps1 -ListSources

加一個新研究主題（兩種方式，擇一）：
  A. 改程式：複製 report-batch.ps1 裡 $Sources 的 'TEMPLATE'，改名、填四格。
  B. 不改程式：把 report-batch-sources.example.json 複製成 report-batch-sources.json，
     在裡面加一段（格式同範例）。這個檔會覆寫/擴充內建主題。
  兩種都一樣：填好後在院內跑  report-batch.ps1 -Describe -Source 你的主題名  校正。

全自動（院內電腦、院外連線都能用）：雙擊 run-report-batch.bat 選 1、2、3
------------------------------------------------------
院外連線沒有醫囑系統點病人那一步，改由 inh8470 病人清單換人（qrylab 會跟著換）。
1. 從 HIS 打開 inh8470 病人清單（已登入），選一位病人按一次「檢驗檢查」，讓 qrylab 開著。
2. 雙擊 run-report-batch.bat 選「1 全自動小測試」：貼 1～2 個病歷號（一行一個，空白行結束）、填用途。
   它逐位：在病人清單填病歷號 → 按「查詢」→ 等 qrylab 的病歷號變成這位（不行再試點名單第一列）
   → 照主題收報告。qrylab 沒換成這位就跳過（SWITCH_FAIL），絕不把別人的報告記到這位。
   最後印「結果：換成功幾位、換人方式…」，請貼回給 Claude，並打開 CSV 核對。
3. 都正確再選「2 全自動」貼整份清單（或「3」讀清單檔）（每次上限 MaxCount＝20、每位固定間隔 FixedWaitSec）。
只碰病人清單的病歷號框和「查詢」（必要時點名單第一列），不碰住院醫囑、病歷彙總等按鈕。
輸出 C:\cm_export\exam-reports_drive_with_id.csv（只留本機），稽核紀錄不含病歷號。

重要界線（請務必遵守）
----------------------
- 輸出 CSV 含病歷號對照，只能留在本機。嚴禁提交到任何 repo、嚴禁上傳雲端
  （repo 已用 .gitignore 擋掉所有輸出／紀錄／金鑰；被擋的是資料不是程式）。
- 這支程式放在公開的 Uro-OR repo，只是程式碼；它不會讓沒有 HIS 權限的人取得任何病歷。
- 臨床照護用沒問題；若用於研究收案，需有 IRB 核准。程式不會、也無法代替 IRB。
- 要餵院內 AI 或任何離開這台電腦的用途：用 -Deid 產出去識別化版，對照金鑰另存本機。

內建的保護
----------
- 固定間隔（FixedWaitSec），刻意不做隨機或模仿人為的延遲。
- 每次上限（MaxCount，預設 20）。
- 每次查詢寫一行稽核紀錄到 query-audit.log：時間、主題、清單來源、筆數、用途。
  稽核紀錄本身不含病歷號（只記「哪個主題、做了什麼、幾筆、為什麼」）。
- 手動清單一定要填用途（照護說明或 IRB 編號），否則不跑——讓用途透明、非隱蔽。

兩種清單來源
------------
- 自動：讀設定檔裡的 AutoListPath（預設 C:\cm_export\target_ids.txt，一行一個病歷號）。
    report-batch.ps1 -Auto
    report-batch.ps1 -Auto -Source lab-values
    report-batch.ps1 -Auto -List D:\某清單.txt
- 手動：當場貼上，必填用途：
    report-batch.ps1 -Manual -Source exam-reports -Purpose "ICU晨會照護 12/18"
    （研究請填 IRB 編號，如 -Purpose "IRB 11109-E01"）
或直接雙擊 run-report-batch.bat 用選單。
（這支只做批次匯出：手動跑一次。要定時自動同步的是刀表 or-sync 和 A+ 交班，不是這支。）

測試方法（先測，確認會動再決定上線）
------------------------------------
1. 離線自我測試（全假資料，不碰 HIS）：
     powershell -ExecutionPolicy Bypass -File report-batch.ps1 -SelfTest
   要看到「全部通過 PASS」。
2. 院內校正（很重要）：在院內電腦，先在 HIS 手動查一位病人的檢查報告，讓 C:\cm\dat\qrylab 有檔案，再跑：
     powershell -ExecutionPolicy Bypass -File report-batch.ps1 -Describe -Source exam-reports
     （最簡單：直接雙擊 describe.bat。它用 UTF-8 讀程式再執行，就算檔案存檔時掉了 BOM
       也不會出現「未預期的屬性 CmdletBinding」。輸出的檔名數字、內文英文都已遮蔽。）
   它只印去識別後的格式（段落標題、檔名範例、數字→#、中文→○、內文英文→x，以及病歷號在檔名還是內文——只印位數和次數），不含內容。把「段落標題」那段和檔名範例貼回來給 Claude，才能把送出查詢那段接好。接好前真跑會顯示 TIMEOUT，是正常的。
2b. HIS 查詢視窗偵測（接「送出查詢」用）：自己登入 HIS、打開檢查報告查詢頁（不要查病人），
   雙擊 probe.bat，5 秒內點一下 HIS 視窗。它只讀控制項種類、位置與介面字（按鈕、時間範圍、院區、
   檢查種類等），不點、不打字、不登入；視窗標題、輸入框、清單內容、可能的人名都遮蔽。把結果貼回給 Claude。
   遮蔽規則可離線測：powershell -ExecutionPolicy Bypass -File his-probe.ps1 -SelfTest
2c. 跟隨模式（陰囊超音波，所有院區、所有年份）：
   先從醫囑系統打開「檢驗檢查結果查詢」（qrylab），雙擊 his-check.bat：只讀，確認找得到
   檢查種類 ECHO、「所有院區已完成(2年內)」「(2年以上)」。都 OK 後雙擊 follow.bat，填用途，
   然後在醫囑系統一位一位點病人：qrylab 換人時程式會自動選 ECHO、兩個時間範圍各查一次、
   逐列點報告讓 qrylab 寫出報告檔，只收內容含 Scrotum／陰囊的報告。按 Q 結束；結束時還原原本的選擇。
   輸出：C:\cm_export\scrotal-us_follow_with_id.csv（只留本機）。不登入、不打病歷號、不碰列印／結束。
2d. 指認刀表程式的控制項（之後自動換病人用）：雙擊 pick.bat，8 秒內在刀表程式點一下「病歷號」
   輸入框（不要打字），再把滑鼠停在「檢驗檢查」按鈕上（不要按）。它只回報這兩個控制項的種類、
   位置與按鈕字，輸入框內容一律遮蔽。
2e. 病歷查詢網頁（IE／Edge IE 模式）的欄位偵測：打開病歷查詢、點一下病歷號輸入框，雙擊 dom.bat。
   只讀網頁欄位的 id、名稱、按鈕字；輸入框的值、網址參數、人名都遮蔽。不點、不打字、不送出。
   注意：「病歷借閱申請單」的調閱理由與確認由使用者本人勾選，程式不代填（病歷室會稽核理由）。
3. 小規模手動試跑（查詢接好後）：挑 2～3 位你有照護的病人，用手動清單並填清楚用途：
     powershell -ExecutionPolicy Bypass -File report-batch.ps1 -Manual -Source exam-reports -Purpose "照護 12/20"
   檢查輸出 CSV（C:\cm_export\exam-reports_batch_with_id.csv）內容對不對、query-audit.log 有記到這一筆且不含病歷號。
4. 都沒問題後，再決定要不要放上科部網站。（這支只做批次匯出，不做定時自動。）

還沒做的一塊（需要你院內實測）
------------------------------
HIS 查詢視窗的「把病歷號打進去、送出」這一下還沒寫（程式裡 Invoke-HisQuery 留白），
因為要看你那台的視窗和欄位；不同主題可能是不同查詢視窗。-Describe 的資訊回來後我再補。
補好之前，真跑會因為等不到新檔而顯示 TIMEOUT，這是正常的。

和書籤匯出合併
--------------
輸出 CSV 以病歷號為鍵，可在本機和你書籤的匯出用病歷號對起來。要我幫你做一個本機合併
小工具的話，把書籤匯出的欄位格式貼給我就行（一樣只在本機）。
