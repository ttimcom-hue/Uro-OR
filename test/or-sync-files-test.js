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
assert.ok(/action:'ortok'/.test(html) && /dir\+'\/or-sync-key\.ini'/.test(html) && /AUTH\.signedIn\(\)/.test(html), '登入的人下載時才向後端要金鑰、放進 ZIP');
for (const f of ['or-live.ps1', 'or-sync.ps1']) assert.ok(/or-sync-key\.ini/.test(fs.readFileSync(path.join(DIR, f), 'utf8')) && /LastWriteTimeUtc/.test(fs.readFileSync(path.join(DIR, f), 'utf8')), f + ' 要讀 or-sync-key.ini（和 local 比較新的為準）');
const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
assert.ok(/or-sync-local\.ini/.test(gi) && /or-sync-key\.ini/.test(gi), 'or-sync-local.ini、or-sync-key.ini 要在 .gitignore');
// or-auto 的安全規則：不按主畫面的確定等按鈕、只按轉檔完成訊息
const auto = fs.readFileSync(path.join(DIR, 'or-auto.ps1'), 'utf8');
assert.ok(/Havewritethefile/.test(auto), '只按轉檔完成訊息的確定');
assert.ok(!/; , \$script:(tt|kk) }/.test(auto), 'Tops/Kids 要逐一輸出，不能整包（Tops | Where-Object 會出錯）');
assert.ok(/'\\d\{8,\}'/.test(auto), '只遮 8 位以上病歷號，日期和人事號要看得到');
for (const bad of ['禁食存檔', '升級緊急刀', '清畫面']) assert.ok(!new RegExp("FindBtn \\$\\w+ '" + bad).test(auto), '不能按 ' + bad);
// 自動更新（or-live.ps1 Self-Update）：manifest.json 要列出 ZIP 每個檔的 SHA-256，和 repo 裡的檔一致。改了這些檔跑 node test/or-sync-files-test.js --update
{
  const crypto = require('crypto'), mf = path.join(DIR, 'manifest.json');
  const want = { note: '刀表同步自動更新用：每個檔的 SHA-256。改了 his-tools/or-sync 的檔要跑 node test/or-sync-files-test.js --update', files: {} };
  // .bat 在 .gitattributes 設 eol=crlf：repo 裡（raw.githubusercontent 和 ZIP 下載到的）是 LF，工作目錄才是 CRLF → 依 repo 的樣子算（2026-12-29 院內「setup.bat 核對不符」）
  const blob = f => { const b = fs.readFileSync(path.join(DIR, f)); return /\.bat$/i.test(f) ? Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1') : b; };
  for (const f of list) want.files[f] = crypto.createHash('sha256').update(blob(f)).digest('hex');
  const txt = JSON.stringify(want, null, 1) + '\n';
  if (process.argv.includes('--update')) fs.writeFileSync(mf, txt);
  assert.ok(fs.existsSync(mf) && fs.readFileSync(mf, 'utf8') === txt, 'his-tools/or-sync/manifest.json 和檔案不一致：跑 node test/or-sync-files-test.js --update');
  // 給資訊室的審核說明（his-tools/or-sync-資訊室審核.md，不在 ZIP 裡）：檔案清單與 SHA-256 要和 manifest 一致
  const rv = path.join(DIR, '..', 'or-sync-資訊室審核.md'), rt = fs.readFileSync(rv, 'utf8');
  const tb = '<!-- hashes -->\n| 檔案 | SHA-256 |\n|---|---|\n' + list.map(f => '| `' + f + '` | `' + want.files[f] + '` |').join('\n') + '\n<!-- /hashes -->';
  // Horizon 精簡版：只有 HIS 匯入（沒有 or-live、自動更新、排程）
  const mm = html.match(/const OR_SYNC_MIN=\[([^\]]+)\]/); assert.ok(mm, 'aplus.html 要有精簡版清單 OR_SYNC_MIN');
  const MIN = mm[1].split(',').map(x => x.trim().replace(/^'|'$/g, ''));
  assert.ok(!MIN.some(f => /live|install|setup|watch/.test(f)), '精簡版不能有 or-live、排程、自動更新');
  assert.ok(/or-auto\.ps1" -Run -Wait/.test(fs.readFileSync(path.join(DIR, 'or-auto-wait.bat'), 'utf8')), 'or-auto-wait.bat 只跑 -Run -Wait');
  MIN.forEach(f => assert.ok(want.files[f], '精簡版的檔要在 ZIP 裡：' + f));
  const tm = '<!-- min -->\n| 檔案 | SHA-256 |\n|---|---|\n' + MIN.map(f => '| `' + f + '` | `' + want.files[f] + '` |').join('\n') + '\n<!-- /min -->';
  const rt2 = rt.replace(/<!-- hashes -->[\s\S]*<!-- \/hashes -->/, tb).replace(/<!-- min -->[\s\S]*<!-- \/min -->/, tm);
  if (process.argv.includes('--update')) fs.writeFileSync(rv, rt2);
  assert.ok(fs.readFileSync(rv, 'utf8') === rt2, 'or-sync-資訊室審核.md 的 SHA-256 和檔案不一致：跑 node test/or-sync-files-test.js --update');
  assert.ok(!/or[0-9a-f]{40,}|UploadKey\s*=\s*\S/.test(rt), '審核說明不能有金鑰');
  assert.ok(!list.some(f => /local|key/.test(f)), '自動更新不能包含個人設定');
  const live = fs.readFileSync(path.join(DIR, 'or-live.ps1'), 'utf8');
  assert.ok(/-notmatch '\^\[\\w\.-\]\+\$' -or \$n -match 'local\|key'/.test(live), '自動更新只收一般檔名、不碰個人設定');
  assert.ok(/核對不符/.test(live) && /backup/.test(live), '雜湊不符就整批放棄、舊檔先備份');
}
console.log('刀表自動匯入 ZIP 檔案測試通過（' + list.length + ' 個檔）');
