# 給 AI 程式助理的說明（ChatGPT Codex、Google Jules、Copilot 等）

這個專案的規則寫在 `CLAUDE.md`（不只給 Claude，所有 AI 都要照做）。開始改之前：

1. 讀 `CLAUDE.md`：哪個功能要讀哪份說明、改完要跑哪些測試。
2. 讀 `開發說明.md`（短的總索引）和 `協作說明.md`，再只讀和這次修改有關的那份 `docs/*.md`。
   大檔（`index.html`、`Code.gs`、`Study.gs` 等）先搜尋再讀片段；`changelog.js` 只看前 8 行再插入新的一筆。
3. **這個 repo 是公開的**：不要 commit 病人姓名、病歷號、病情、刀表原始檔、討論會紀錄、考題，測試只用假資料；不要放密碼或 API 金鑰。
4. 一個 PR 只做一件事，PR 說明用繁體中文白話寫「同事會看到什麼、影響哪個網站」，照 `.github/pull_request_template.md` 填。
5. 在 `changelog.js` 最前面加一筆版本紀錄（版本號用日期，例如 `2026.12.19`，同一天第二筆 `2026.12.19-2`）。
6. 改 `.gs` 檔要特別小心：合併後會以管理者的 Google 帳號自動執行。
7. 回覆與文件用繁體中文。
