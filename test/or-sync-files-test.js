// 院內小工具「🔄 刀表自動匯入」ZIP（aplus.html 的 OR_SYNC）：清單上的檔案都在 his-tools/or-sync、
// 設定檔範本沒有上傳金鑰、.bat 是純 ASCII（醫院 Big5 Windows）、.ps1 有 UTF-8 BOM（Windows PowerShell 5.1 才讀得懂中文）。
// 用法：node test/or-sync-files-test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'his-tools', 'or-sync');
const html = fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8');
const m = html.match(/const OR_SYNC=\[([^\]]+)\]/);
assert.ok(m, 'aplus.html 要有 OR_SYNC 清單');
assert.ok(html.includes("grabSet('his-tools/or-sync/'") && html.includes("['GitHub',RAW+dir],['jsDelivr',CDN+dir]"), 'ZIP 要先試本站、再 raw.githubusercontent，最後 jsDelivr（jsDelivr 不給 .bat）');
const list = m[1].split(',').map(s => s.trim().replace(/^'|'$/g, ''));
for (const f of list) {
  const p = path.join(DIR, f);
  assert.ok(fs.existsSync(p), 'ZIP 清單的檔案不存在：' + f);
  const b = fs.readFileSync(p);
  if (/\.bat$/.test(f)) assert.ok(![...b].some(x => x > 127), f + ' 要是純 ASCII');
  if (/\.ps1$/.test(f)) assert.ok(b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF, f + ' 要有 UTF-8 BOM');
}
for (const f of ['or-auto.ps1', 'or-auto-dryrun.bat', 'or-auto-once.bat', 'install-or-auto.bat']) assert.ok(list.includes(f), 'ZIP 要包含 ' + f);
assert.ok(!list.some(f => /local|\.log$|out\//.test(f)), 'ZIP 不能包含個人設定或紀錄');
const ini = fs.readFileSync(path.join(DIR, 'or-sync-config.ini'), 'utf8');
assert.ok(/^UploadKey\s*=\s*$/m.test(ini), '設定檔範本的 UploadKey 要是空的');
assert.ok(!list.includes('or-sync-key.ini'), '金鑰檔不能放 repo，只在下載時由後端產生');
assert.ok(/action:'ortok'/.test(html) && /or-sync\/or-sync-key\.ini/.test(html) && /AUTH\.signedIn\(\)/.test(html), '登入的人下載時才向後端要金鑰、放進 ZIP');
for (const f of ['or-live.ps1', 'or-sync.ps1']) assert.ok(/or-sync-key\.ini/.test(fs.readFileSync(path.join(DIR, f), 'utf8')) && /LastWriteTimeUtc/.test(fs.readFileSync(path.join(DIR, f), 'utf8')), f + ' 要讀 or-sync-key.ini（和 local 比較新的為準）');
const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
assert.ok(/or-sync-local\.ini/.test(gi) && /or-sync-key\.ini/.test(gi), 'or-sync-local.ini、or-sync-key.ini 要在 .gitignore');
// or-auto 的安全規則：不按主畫面的確定等按鈕、只按轉檔完成訊息
const auto = fs.readFileSync(path.join(DIR, 'or-auto.ps1'), 'utf8');
assert.ok(/Havewritethefile/.test(auto), '只按轉檔完成訊息的確定');
assert.ok(!/; , \$script:(tt|kk) }/.test(auto), 'Tops/Kids 要逐一輸出，不能整包（Tops | Where-Object 會出錯）');
assert.ok(/'\\d\{8,\}'/.test(auto), '只遮 8 位以上病歷號，日期和人事號要看得到');
for (const bad of ['禁食存檔', '升級緊急刀', '清畫面']) assert.ok(!new RegExp("FindBtn \\$\\w+ '" + bad).test(auto), '不能按 ' + bad);
console.log('刀表自動匯入 ZIP 檔案測試通過（' + list.length + ' 個檔）');
