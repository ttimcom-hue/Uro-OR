# his-tools — 本機 HIS 小工具（Windows）

這裡放在院內電腦跑的小工具原始碼。都只用「你自己的 HIS 登入」看得到的資料，
不繞過任何權限，不自動登入。**含病歷號的輸出一律留在本機、不進 repo**（見根目錄 .gitignore）。

## or-sync — 刀表被動定時同步
你在 HIS 點一次「匯出手術工作表」後，背景監看 `C:\cm\dat\手術工作表.txt`，一有變動就
**就地去識別化**（拿掉病歷號與姓名）並把可「貼上就匯入」刀房調度板的文字放進剪貼簿。
`setup.bat` 一鍵安裝（登入自動啟動 + 自我測試 + 桌面捷徑）。詳見 `or-sync/README.txt`。

## or-export — HIS 自動轉檔（試作中）
在 ope1100 送出科別查詢／醫師查詢並按「轉檔」，匯出檔交給 or-sync。目前卡在 VB6「轉檔」鈕按不動，
`btn-test.bat` 逐一試五種按法找出有效的。只按查詢與轉檔、不碰開單修改刪除、不存帳密。詳見 `or-export/README.txt`。

## report-batch — 報告批次擷取（HIS-only）
檢查報告的 Impression 只在桌面 HIS。給一份病歷號清單（自動讀檔或手動貼上），
逐一（固定間隔）讓 HIS 查詢、抓出 Impression，寫成 CSV。內建：每次上限、稽核紀錄
（不含病歷號）、手動清單必填用途、`-Deid` 去識別化版＋金鑰另存。
**輸出含病歷號，只留本機。臨床照護用；研究收案需 IRB。** 全自動 `-Drive`（`drive-test.bat`／`drive.bat`）：在 inh8470 病人清單逐位填病歷號、按查詢，qrylab 換成這位才收（院外連線也能用）。詳見 `report-batch/README.txt`。

## train-item — 手術訓練項目自動選（ipo221）
在「手術病摘資料查詢（ipo221）」查出自己的刀後，照手術名稱（`train-item-rules.txt` 對照表）一列一列選好
Step1 訓練科別、Step2 訓練項目；不按任何按鈕，「批次存檔」由使用者自己按。先 `train-item-check.bat`（只看不點）。
改完跑 `node test/train-item-test.js`。詳見 `train-item/README.txt`。

## or-jump — 手術室跳台申請（試跑中）
每天 08:00 開放時自動按 CMedLine 行動入口的「手術室跳台申請」。目前只有試跑：08:00 打開申請頁、列出按鈕和欄位，
不按申請、不填欄位、不碰帳密與加密參數。詳見 `or-jump/README.txt`。

HIS 查詢視窗的觸發（report-batch）尚未填入，需在院內跑 `-Describe` 校正後補上。
兩支都可先跑 `-SelfTest` 離線驗證（全假資料）。
