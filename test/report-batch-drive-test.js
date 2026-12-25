// 檢查報告匯出 report-batch 的全自動模式（-Drive，院外連線用 inh8470 病人清單換人）與院內小工具頁的 ZIP 清單：
// 檔案都在、.bat 純 ASCII＋CRLF、.ps1 有 BOM；只碰病歷號框和查詢鈕；qrylab 換成這位才收；畫面與稽核不印病歷號。
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'his-tools', 'report-batch');
const html = fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8');
const m = html.match(/const RB_FILES=\[([^\]]+)\]/); assert.ok(m, 'aplus.html 要有 RB_FILES');
const list = m[1].split(',').map(s => s.trim().replace(/^'|'$/g, ''));
for (const f of list) {
  const b = fs.readFileSync(path.join(DIR, f));
  if (/\.bat$/.test(f)) { assert.ok(![...b].some(x => x > 127), f + ' 要純 ASCII'); assert.ok(!/[^\r]\n/.test(b.toString('latin1')), f + ' 要 CRLF'); }
  if (/\.ps1$/.test(f)) assert.ok(b[0] === 0xef && b[1] === 0xbb && b[2] === 0xbf, f + ' 要有 UTF-8 BOM');
  // .bat 叫到的 .ps1 都要在 ZIP 裡
  if (/\.bat$/.test(f)) for (const x of b.toString('latin1').match(/[A-Za-z][A-Za-z-]*\.ps1/g) || []) assert.ok(list.includes(x), f + ' 用到的 ' + x + ' 要在 ZIP');
}
for (const f of ['drive-test.bat', 'drive.bat', 'report-batch.ps1']) assert.ok(list.includes(f), 'ZIP 要有 ' + f);
assert.ok(/-Drive -Max 2/.test(fs.readFileSync(path.join(DIR, 'drive-test.bat'), 'latin1')), 'drive-test 只跑 1～2 位');
const ps = fs.readFileSync(path.join(DIR, 'report-batch.ps1'), 'utf8');
const a = ps.indexOf('# ================= -Drive'), b = ps.indexOf('# ---- HIS 查詢觸發');
assert.ok(a > 0 && b > a, '找不到 -Drive 區塊'); const d = ps.slice(a, b);
assert.ok(/\$Inh = @\{ IdMrn = 5; IdQuery = 6;/.test(d), 'inh8470 只用病歷號框 id 5、查詢鈕 id 6');
assert.ok(/-ne '查詢'\)\) \{ \$c\.Query = \[IntPtr\]::Zero \}/.test(d), '查詢鈕文字要完全等於查詢');
assert.ok(!/病歷彙總'|住院醫囑'|檢驗檢查'/.test(d.replace(/^\s*#.*$/gm, '').replace(/Write-Host[^\n]*/g, '')), '不能找其他按鈕');
assert.ok(/if \(Wait-QryMrn \$mrn/.test(d) && /SWITCH_FAIL/.test(d), 'qrylab 換成這位才收，沒換成記 SWITCH_FAIL');
for (const l of d.match(/Write-(Host|Audit)[^;\n]*/g)) assert.ok(!/\$mrn|\$ids\[/.test(l), '畫面／稽核不能有病歷號：' + l.trim());
assert.ok(/if \(\(\(\[RbHis\]::GetText\(\$c\.Mrn\)\) -replace '\\s', ''\) -ne \$mrn\)/.test(ps), 'Collect-HisPatient 收的途中換人要停');
assert.ok(/\[switch\]\$Drive/.test(ps) && /if \(\$Drive\) \{/.test(ps), '-Drive 進入點');
assert.ok(/public static void SetText\(IntPtr h, string s\)/.test(ps));
assert.ok(/id="rbZip" disabled/.test(html) && /防毒已封鎖，待資訊室確認，請勿執行/.test(html), '防毒封鎖期間下載鈕要停用並加註');
console.log('✓ report-batch-drive-test 全部通過');
