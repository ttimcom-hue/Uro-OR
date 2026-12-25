// 院內小工具「舊版病歷（IE）」小工具 ZIP（aplus.html 的 EMR_OPEN）：檔案都在 his-tools/emr-open、.bat 純 ASCII＋CRLF、
// .ps1 有 UTF-8 BOM；只准按「查詢」「病歷彙總」；病歷號不寫進紀錄；本機設定與結果檔在 .gitignore。用法：node test/emr-open-files-test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'his-tools', 'emr-open');
const html = fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8');
const m = html.match(/const EMR_OPEN=\[([^\]]+)\]/); assert.ok(m, 'aplus.html 要有 EMR_OPEN 清單');
const list = m[1].split(',').map(s => s.trim().replace(/^'|'$/g, ''));
for (const f of list) {
  const b = fs.readFileSync(path.join(DIR, f));
  if (/\.bat$/.test(f)) { assert.ok(![...b].some(x => x > 127), f + ' 要是純 ASCII'); assert.ok(/\r\n/.test(b.toString('latin1')) && !/[^\r]\n/.test(b.toString('latin1')), f + ' 要 CRLF'); }
  if (/\.ps1$/.test(f)) assert.ok(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, f + ' 要有 UTF-8 BOM');
}
for (const f of ['emr-open.ps1', 'describe.bat', 'test.bat', 'emr-open.bat']) assert.ok(list.includes(f), 'ZIP 要包含 ' + f);
const ps = fs.readFileSync(path.join(DIR, 'emr-open.ps1'), 'utf8');
assert.ok(/\$ALLOWED = @\('查詢', '病歷彙總'\)/.test(ps), '只准按查詢、病歷彙總');
assert.ok(/if \(\$ALLOWED -notcontains \$label\) \{ throw/.test(ps), 'Click 要先檢查按鈕文字');
const findBtns = [...ps.matchAll(/FindBtn \$\w+ '([^']+)'/g)].map(x => x[1]);
assert.ok(findBtns.length && findBtns.every(x => ['查詢', '病歷彙總'].includes(x)), '只找查詢、病歷彙總：' + findBtns);
assert.ok(!/住院醫囑'/.test(ps.replace(/^\s*#.*$/gm, '').replace(/<#[\s\S]*?#>/, '')), '程式不能找住院醫囑');
// 病歷號不寫進紀錄：Log(...) 裡不能出現 $Mrn
for (const l of ps.split('\n').filter(l => /\bLog\b/.test(l))) assert.ok(!/Log[^\n]*\$Mrn/.test(l), '紀錄不能有病歷號：' + l.trim());
assert.ok(/-Describe/.test(fs.readFileSync(path.join(DIR, 'describe.bat'), 'latin1')) && /-Test/.test(fs.readFileSync(path.join(DIR, 'test.bat'), 'latin1')));
const gi = fs.readFileSync(path.join(ROOT, '.gitignore'), 'utf8');
assert.ok(/emr-open-local\.ini/.test(gi) && /emr-open-result\.txt/.test(gi), '本機設定與結果檔要在 .gitignore');
assert.ok(/id="emrZip"/.test(html), '院內小工具頁要有下載鈕');
console.log('✓ emr-open-files-test 全部通過');
