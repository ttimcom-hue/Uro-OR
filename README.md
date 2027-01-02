# 泌尿科 網站群

GitHub Pages 發布：<https://ttimcom-hue.github.io/Uro-OR/>。醫院電腦打不開 github.io，一律用 Apps Script 網址的「Google 網址版」（內容相同）。

**給外院看**：分享 <https://ttimcom-hue.github.io/Uro-OR/open.html>（Uro 工具箱，可以用假資料試用或建自己醫院的版本），不要分享真正的網址。舊的 `demo.html` 會自動轉過去。

## 網站（每個都可以各自加到主畫面）
| 檔案 | 網站 | 內容 |
|---|---|---|
| `index.html` | 🗓️ 刀房調度板 | 匯入刀表、刀序、住院醫師人力、急診刀、術前準備 |
| `hub.html` | 🏠 科務入口 | 今日總覽、人員名冊、常用連結、📝 筆記、💬 回饋・更新、👤 我的帳號 |
| `calendar.html` | 📆 行事曆 | 晨會、癌症討論會、Seminar、學會；出席回覆 |
| `roster.html` | 🧮 住院醫師排班 | 班表、預班試算、週六人力、統計、規則、匯出公告 |
| `meeting.html` | 🕣 晨會 | 公告與規定、重要會議、未來晨會時程 |
| `handoff.html` | 📝 交班 | 黃部長交班單（需登入、交班單共用帳號） |
| `cancer.html` | 🎗️ 癌症討論會 | 下次討論會、注意事項、統計（需登入） |
| `study.html` | 📚 讀書 | 泌尿專科讀書 |
| `surg.html?exam=surg`、`surg.html?exam=atls` | 🩺 外專讀書、🚑 ATLS 讀書 | 外專、ATLS 考古題刷題（同一頁兩個入口） |
| `research.html` | 📑 研究論文 | IRB 申請教學與草稿產生器、論文進度、院內資料集目錄、寫作教學（進度和資料集需登入） |
| `aplus.html` | 🧰 院內小工具 | 快速開啟病歷、病歷匯出書籤、A+ 病歷書籤、A+ 交班小幫手 |

共用：`auth.js`（Google 登入、權限、個人偏好）、`site.js`（加到主畫面、分享、提示訊息）、`sw.js`（離線快取）。後台：`Code.gs`（同步儲存、登入、各網站 API）、`Updater.gs`（Apps Script 每小時從 main 自動更新）、`cancer/`、`notes/`、`Study.gs`、`Line.gs`。

## 給開發者
- 先讀 `CLAUDE.md`、`開發說明.md`（索引，各網站說明在 `docs/`）；同事協作流程見 `協作說明.md`。
- 這個 repo 是公開的：**不要 commit 病人姓名、病歷號、病情、刀表原始檔或討論會紀錄**，測試只用假資料。
- 雲端（Apps Script）只存人員姓名、術式、日期等，不存病人姓名與病歷號。

## 授權

作者：江亭易。程式用 [MIT 授權](LICENSE)：可以自由使用、修改、分享，保留原本的著作權聲明就好；不附保固，臨床使用前請自己確認。

不包含：
- `study/bonus-form-115.docx`：甄審的官方表格，著作權屬於原單位。
- 使用者上傳到平台的題目、重點和小工具：權利屬於各自的作者。
- 連結到的外部網站和工具：照它們自己的授權。
