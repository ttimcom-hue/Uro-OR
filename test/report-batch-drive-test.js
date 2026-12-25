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
for (const f of ['report-batch.ps1', 'run-report-batch.ps1', 'run-report-batch.bat']) assert.ok(list.includes(f), 'ZIP 要有 ' + f);
assert.ok(/'-Drive', '-Max', '2'/.test(fs.readFileSync(path.join(DIR, 'run-report-batch.ps1'), 'utf8')), '選單要有 1～2 位的全自動小測試');
// 給資訊室的審核說明：ZIP 每個檔案都要列出、SHA-256 和大小要和現在的檔案一樣（改了檔案要更新表並重新審核）
const crypto = require('crypto'), rv = fs.readFileSync(path.join(DIR, '資訊室審核.md'), 'utf8');
for (const f of list) { let b = fs.readFileSync(path.join(DIR, f)); if (/\.bat$/.test(f)) b = Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'); const h = crypto.createHash('sha256').update(b).digest('hex'); const row = rv.split('\n').find(l => l.startsWith('| `' + f + '`')); assert.ok(row, '資訊室審核.md 少了 ' + f); assert.ok(row.includes(h) && row.includes('| ' + b.length + ' |'), f + ' 的 SHA-256／大小和資訊室審核.md 不同：改了檔案要更新表，並請資訊室重新放行（現在 ' + h + '）'); }
assert.strictEqual(rv.split('\n').filter(l => /^\| `/.test(l)).length, list.length, '資訊室審核.md 的檔案數要和 ZIP 一樣');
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
assert.ok(/<section id="report">/.test(html) && /待資訊室在防毒放行後才能執行/.test(html), '院內小工具頁要有獨立一區並加註待資訊室放行');
assert.ok(!/(Invoke-WebRequest|Net\.WebClient|Invoke-RestMethod|https?:\/\/)/.test(ps.replace(/#.*$/gm, '')), 'report-batch.ps1 不能有網路呼叫');
console.log('✓ report-batch-drive-test 全部通過');
