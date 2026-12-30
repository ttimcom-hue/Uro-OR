# 刀表同步（or-sync，院內小工具「🔄 刀表自動匯入」ZIP）資訊室審核說明

泌尿科自用的本機小工具，請資訊室審核後在防毒／Horizon 上放行。程式全部是可讀的 PowerShell 原始碼與批次檔，沒有混淆、編碼或打包成執行檔。
本說明不含任何金鑰；ZIP 裡的 `or-sync-key.ini`（上傳金鑰，每位使用者自己的）不在下方清單，每次下載都不同。

## 用途
- 把泌尿科的 HIS 刀表（ope1100「轉檔」匯出的手術排程）去識別化後，上傳到科內需要登入的刀房調度網站，取代每天手動複製貼上。
- 讀院內智慧手術室（192.168.15.33）泌尿科當天各房進度，顯示在同一個網站（2026-12-28 資訊室同意的唯讀讀取）。

## 會做的事
- `or-auto.ps1`：在使用者自己已登入、已開著的 ope1100 新版主畫面，填「醫師科別」「預定手術日」「手術醫師」，按選單「科別查詢／醫師查詢」、名單的「轉檔」、以及文字含「Have write the file」訊息框的「確定」。查今天～後天與一位主任的刀表。
  轉檔開出的 OpenOffice Calc／Excel：只讀這次新開、沒存過檔的那一本，不存檔關閉；使用者自己開的檔不碰。
- 共用電腦保護：ope1100 沒開就不動；10 分鐘沒人動鍵盤滑鼠才開始，先跳 30 秒倒數（可取消）；開始後有人動就在下一次查詢前停下。
- `or-sync.ps1`：讀轉檔檔，病歷號換成 99＋4 位無法回推的代碼、姓名換成「—」，再上傳。原始檔只留本機。
- `or-live.ps1`：每 5 分鐘讀智慧手術室的查詢 API（只取房號、主刀、術式、刀種、預計／實際時間，病歷號只在本機換成同樣的 4 位代碼）並上傳；每分鐘問網站有沒有「馬上更新」的請求（後端只給請求編號，不能下指令）；傍晚 16:30～21:00 在刀房程式開著又沒人用時跑一次 or-auto（多台電腦只跑一台）。
- 自動更新（2026-12-28 資訊室同意）：每 10 分鐘下載 `manifest.json`，只更新清單內、SHA-256 相符的檔；個人設定檔（`or-sync-local.ini`、`or-sync-key.ini`）不動。
- 紀錄檔 `out\*.log` 只有時間、台數、日期與成功與否，沒有病歷號、姓名。

## 連到哪裡
- `https://script.google.com/macros/s/…/exec`：科內網站後端（Google Apps Script），上傳去識別化刀表與進度。用使用者自己的上傳金鑰（可在網站停用）。
- `https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/his-tools/or-sync/`：自動更新下載（公開原始碼）。
- `http://192.168.15.33:1005/api/…`：智慧手術室查詢 API，只讀。
- 不連其他地方。

## 不會做的事
- 不輸入、不儲存帳號密碼，不自動登入，不為了避免被登出去模擬操作，不繞過螢幕鎖定。
- 不按 ope1100 的主畫面「確定」、禁食存檔、清除、升級緊急刀、離開、清畫面；不開單、不改單、不刪除、不列印。
- 不寫入智慧手術室（只用查詢 API）。
- 不上傳病歷號、姓名、病情。
- 遇到不認得的視窗就停下。被防毒或 Horizon 擋下就停，不改名、不改寫、不打包繞過。

## 可能觸發防毒的寫法（照實說明）
- 用 Windows API（`user32.dll`）與 UI Automation（`UIAutomationClient`）找視窗、填欄位、按上面列出的按鈕；用 `GetLastInputInfo` 看電腦多久沒人用。
- 用 `Add-Type` 在執行時編譯上述 Windows API 宣告（C# 原始碼就寫在 .ps1 裡）。
- 執行方式是 `powershell -ExecutionPolicy Bypass -File`（只對這次執行有效，不改系統設定）。
- `install-or-live.ps1`／`setup.ps1` 會在「工作排程器」建立使用者自己的排程（登入時、每 15 分鐘），只在使用者登入時執行；`uninstall-*.bat` 移除。

## Horizon 遠端桌面精簡版（請先審這份）
只有 HIS 刀表匯入需要的檔，**沒有 or-live（智慧手術室）、沒有自動更新、不建立任何排程**；使用者自己雙擊才跑。
- `or-auto-dryrun.bat`：只看畫面，不填不按。
- `or-auto-once.bat`：查一天、轉檔一次並上傳（使用者在旁邊看）。
- `or-auto-run.bat`：馬上跑一輪（今天～後天＋主任）。
- `or-auto-wait.bat`：開著等，16:30 以後、刀房程式開著才跑一輪，最晚等到 21:00；等的時候什麼都不按。
- 連線只有科內網站後端（上傳去識別化刀表、和其他院內電腦協調「今天誰跑」：只送日期、電腦名稱、狀態）。
- 另外會有使用者自己的 `or-sync-key.ini`（上傳金鑰，每次下載都不同，不在清單）。

<!-- min -->
| 檔案 | SHA-256 |
|---|---|
| `or-auto.ps1` | `8f41f521fe8784ae72b08f28d5549c025b559fdf59c0a6e4e0111665d0c63ab0` |
| `or-sync.ps1` | `982b555c8190a27a66e6e5fd0b204cd348d186060add13dee9f8958d2d0f79b7` |
| `or-sync-config.ini` | `ba57588847b6c6edddc5759e0bd2fb5818b5f5b73a14adf9969043d665417b33` |
| `or-auto-dryrun.bat` | `86c1d0aff71e30fd7fae7ea8ec7e84231aa7ff0a3bbd126cea0a0b51fa1a3b94` |
| `or-auto-once.bat` | `360b5976e0c35c670d62be30e925fed616263b317d3b9496cfee947818032061` |
| `or-auto-run.bat` | `74c719691b59da35f79e456bbf61466ce3cf49a6b8dbab1c17614a0657034f05` |
| `or-auto-wait.bat` | `90cdc1f5f9e3d52266a7ab8a0f0c6a7ae937ba6fc200a0dcbf2fe21918eb9354` |
| `README.txt` | `828a81122f3f7e638f9c31c35dda85f3964da3ebbaa0919f00de7893d9e539f2` |
<!-- /min -->

## 完整版檔案清單與 SHA-256（院內電腦用，含 or-live 與自動更新）
這份清單由 `node test/or-sync-files-test.js --update` 自動產生，和 `his-tools/or-sync/manifest.json` 一致；檔案改版後這裡會跟著變（院內電腦也只接受雜湊相符的新版）。
`.bat` 依 repo 裡的 LF 換行計算（ZIP 與自動更新下載到的就是這個版本）。

<!-- hashes -->
| 檔案 | SHA-256 |
|---|---|
| `or-sync.ps1` | `982b555c8190a27a66e6e5fd0b204cd348d186060add13dee9f8958d2d0f79b7` |
| `or-sync-config.ini` | `ba57588847b6c6edddc5759e0bd2fb5818b5f5b73a14adf9969043d665417b33` |
| `setup.ps1` | `d75ad02dd33008e00c700748b932e1433b3f1bb3bb0dfd9b6506258ea5fee3e2` |
| `setup.bat` | `35d1e782c6583a980d7d1f2c4bf927825ab1cf898a7a5b1cb804c7c2517ea13c` |
| `copy-or.ps1` | `9c2d09572f116fb89a6d55df77c350ff62f892c776612cef5db40a983a07f94e` |
| `copy-or.bat` | `d1c3193625894062d90cdc7ceb0786b44380995ccda301b4e41aff026069d2b3` |
| `install-or-sync.bat` | `5be0c27316dcfcea7fdfe3ae0cc9693ec7bce98f3c647f010c20a0ffa75e541a` |
| `uninstall-or-sync.bat` | `7346366fc6ebffdb41d8e62e68998e5dd8e9991ab49f59d8934b2b5c5277372b` |
| `watch-hidden.vbs` | `ef66d549d65d19f3603c9b5e2d3f7c50ac35d3f883110e8010cc2dec0589b804` |
| `README.txt` | `828a81122f3f7e638f9c31c35dda85f3964da3ebbaa0919f00de7893d9e539f2` |
| `or-auto.ps1` | `8f41f521fe8784ae72b08f28d5549c025b559fdf59c0a6e4e0111665d0c63ab0` |
| `or-auto-dryrun.bat` | `86c1d0aff71e30fd7fae7ea8ec7e84231aa7ff0a3bbd126cea0a0b51fa1a3b94` |
| `or-auto-once.bat` | `360b5976e0c35c670d62be30e925fed616263b317d3b9496cfee947818032061` |
| `or-auto-run.bat` | `74c719691b59da35f79e456bbf61466ce3cf49a6b8dbab1c17614a0657034f05` |
| `or-auto-wait.bat` | `90cdc1f5f9e3d52266a7ab8a0f0c6a7ae937ba6fc200a0dcbf2fe21918eb9354` |
| `install-or-auto.ps1` | `957bef53ed2302fcb48fe0b0b24ba36ffd3d6fa81fe7f731765cbb662ec6d04d` |
| `install-or-auto.bat` | `dfb40e5fa005cae01547aeb79c8c02f1f47d4ce9e9dd34b6886052f40551674e` |
| `uninstall-or-auto.bat` | `a3c0b3ca48470f63424078891f89c8eae8917e71b8cfca7bc3086a25cdd0037e` |
| `or-live.ps1` | `e2ae7df7b063d7126cdff50f6fdf5334a35b024837f08a7abd43f82f9c6fdf26` |
| `or-live-probe.bat` | `2b2d0b36bd287b0ef19a66c2b550d178fc23775da0699657803b06eae955aab0` |
| `or-live-once.bat` | `4faed4afb02f5ae8f88835e8491cfaf2962149029c15e788732c25681913b87e` |
| `or-live-run.bat` | `436487f25dc05c85d235ca04bf4563a8ceb09500d91ae8700f2e02940719512f` |
| `install-or-live.ps1` | `951da952d0bd0aeabb9596fe6182b68c629bf39cfbc41b2d0c8d07f31e367f65` |
| `install-or-live.bat` | `8d4996ae31d5fe9208a608be7e8a2afbd625da68d0f5bed497e90ba352bc460f` |
| `uninstall-or-live.bat` | `09695866fe51b55f26226093d041d14bd0f5ebe2fec03eef39201d681d9c26e1` |
<!-- /hashes -->
