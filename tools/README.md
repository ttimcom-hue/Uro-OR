# 一起做 Uro 工具箱的小工具（給其他醫院）

改好不用等我們審：只要修改都在 `tools/` 資料夾裡、自動檢查通過，大約 10 分鐘後就會出現在 [Uro 工具箱](https://ttimcom-hue.github.io/Uro-OR/open.html)「各院一起做的」。

## ⚠️ 不能放
病人資料（姓名、病歷號、病情）、考題、金鑰或密碼、院內網址。這裡所有人都看得到，放上來就刪不乾淨。

## 步驟
1. 到 [github.com](https://github.com) 註冊帳號。
2. 打開 [這個存放庫](https://github.com/ttimcom-hue/Uro-OR)，按右上角 **Fork** → **Create fork**。
3. 打開 AI（例如 [Claude Code 網頁版](https://claude.ai/code)），連上 GitHub，選你剛剛 Fork 的 Uro-OR，跟它說：
   > 照 tools/README.md 的規則，在 tools/ 做一個＿＿＿的小工具（或：改 tools/＿＿＿.txt，讓它＿＿＿），做好推上去。
4. 回到你 Fork 的頁面，按 **Contribute** → **Open pull request** → **Create pull request**。
5. 等自動檢查（5 到 10 分鐘）。綠色勾勾就會自動合併；紅色叉叉就點進去，把錯誤訊息貼給 AI 修。第一次送的人，可能要等我們按一次允許。

想改 Uro 工具箱的頁面本身也可以照這樣送，但因為和我們科的網站在同一個網域，要等我們看過才會合併。

## 給 AI 看的規則
- **只新增或修改 `tools/` 裡的 `.txt` 檔**，其他檔案都不要動（包括 `tools/list.json`、這份說明），動到就不會自動合併。一次最多 10 個檔，不要刪檔或改檔名。
- 檔名只用小寫英文、數字和 `-`，例如 `tools/bmi-calc.txt`。
- 內容是一整頁 HTML（CSS、JavaScript 都寫在裡面），**第一個字一定是 `<`**，例如 `<!DOCTYPE html>`；存成 UTF-8，300 KB 以內。
- 要有 `<title>工具名稱</title>`（60 字內）；建議加 `<meta name="description" content="一句話說明">` 和 `<meta name="author" content="醫院・科別">`，會顯示在清單上。
- 工具在隔離框裡跑：**不能連網、不能載入外部檔案**（CDN、字型、圖片網址都不行），不能開新視窗；要記住的東西用 `localStorage`。
- 改別人的工具時保留原作者，在 author 後面加上自己。
- 送出前可以跑 `node .github/tools-list.js` 檢查。
