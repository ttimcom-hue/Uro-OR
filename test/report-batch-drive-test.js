// 檢查報告匯出 report-batch（院內版；2026-12-29 移除院外 -Drive）與院內小工具頁的 ZIP 清單：
// 檔案都在、.bat 純 ASCII＋CRLF、.ps1 有 BOM；qrylab 換成這位才收；畫面與稽核不印病歷號。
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
for (const f of ['report-batch.ps1', 'run-report-batch.ps1', 'run-report-batch.bat', 'run-rowtest.bat']) assert.ok(list.includes(f), 'ZIP 要有 ' + f);
assert.ok(/'-Summary', '-Max', '2'/.test(fs.readFileSync(path.join(DIR, 'run-report-batch.ps1'), 'utf8')), '選單要有 1～2 位的病歷彙總小測試');
// 給資訊室的審核說明：ZIP 每個檔案都要列出、SHA-256 和大小要和現在的檔案一樣（改了檔案要更新表並重新審核）
const crypto = require('crypto'); let rv = fs.readFileSync(path.join(DIR, '資訊室審核.md'), 'utf8');
// node test/report-batch-drive-test.js --update：依 ZIP 清單（aplus.html 的 RB_FILES）重算整張檔案表，不要手改雜湊（舊分支合併時容易把舊值蓋回去）
if (process.argv.includes('--update')) {
  const rows = list.map(f => { let b = fs.readFileSync(path.join(DIR, f)); if (/\.bat$/.test(f)) b = Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'); return '| `' + f + '` | ' + b.length + ' | `' + crypto.createHash('sha256').update(b).digest('hex') + '` |'; });
  const ls = rv.split('\n'), i = ls.findIndex(l => /^\| `/.test(l)); let j = i; while (j < ls.length && /^\| `/.test(ls[j])) j++;
  assert.ok(i > 0, '資訊室審核.md 找不到檔案表'); ls.splice(i, j - i, ...rows); rv = ls.join('\n'); fs.writeFileSync(path.join(DIR, '資訊室審核.md'), rv); console.log('已更新 資訊室審核.md 的檔案表（' + rows.length + ' 個檔案）');
}
for (const f of list) { let b = fs.readFileSync(path.join(DIR, f)); if (/\.bat$/.test(f)) b = Buffer.from(b.toString('latin1').replace(/\r\n/g, '\n'), 'latin1'); const h = crypto.createHash('sha256').update(b).digest('hex'); const row = rv.split('\n').find(l => l.startsWith('| `' + f + '`')); assert.ok(row, '資訊室審核.md 少了 ' + f); assert.ok(row.includes(h) && row.includes('| ' + b.length + ' |'), f + ' 的 SHA-256／大小和資訊室審核.md 不同：改了檔案跑 node test/report-batch-drive-test.js --update 重算整張表（現在 ' + h + '）'); }
assert.strictEqual(rv.split('\n').filter(l => /^\| `/.test(l)).length, list.length, '資訊室審核.md 的檔案數要和 ZIP 一樣');
const ps = fs.readFileSync(path.join(DIR, 'report-batch.ps1'), 'utf8');
assert.ok(/if \(\(\(\[RbHis\]::GetText\(\$c\.Mrn\)\) -replace '\\s', ''\) -ne \$mrn\)/.test(ps), 'Collect-HisPatient 收的途中換人要停');
assert.ok(!/-Drive|inh8470|Invoke-HisDrive/.test(ps + fs.readFileSync(path.join(DIR, 'run-report-batch.ps1'), 'utf8')), '院外 -Drive 已移除（Tim 2026-12-29），不能再出現');
assert.ok(/public static void SetText\(IntPtr h, string s\)/.test(ps));
// 版本字串：啟動時印出，Tim 可確認下載到的是新版（彙總／選列測試／自我測試三處都印）
assert.ok(/\$RbVersion = '20\d\d-\d\d-\d\d[a-z]?\d?'/.test(ps), 'report-batch.ps1 要有版本字串 $RbVersion');
assert.ok((ps.match(/report-batch 版本/g) || []).length >= 3, '啟動時要印出版本（彙總、選列測試、自我測試三處）');
assert.ok(/<section id="report">/.test(html) && /待資訊室在防毒放行後才能執行/.test(html), '院內小工具頁要有獨立一區並加註待資訊室放行');
assert.ok(!/(Invoke-WebRequest|Net\.WebClient|Invoke-RestMethod|https?:\/\/)/.test(ps.replace(/#.*$/gm, '')), 'report-batch.ps1 不能有網路呼叫');
// 院內「病歷彙總」模式（-Summary）：理由沒有預設、申請單不符就停、臨床研究分開、讀報告全文不讀檔、核對不能只比姓名
assert.ok(!/VirtualAllocEx|WriteProcessMemory|OpenProcess|ReadProcessMemory/.test(ps), '不能再寫入或讀取其他程式的記憶體（列的位置改用 UI Automation）');
assert.ok(!/localhost/i.test(ps), '不能呼叫本機其他程式');
const sa = ps.indexOf('# ================= -Summary'), sb = ps.indexOf('# ---- HIS 查詢觸發');
assert.ok(sa > 0 && sb > sa, '找不到 -Summary 區塊'); const sm = ps.slice(sa, sb);
for (const l of sm.match(/Write-(Host|Audit)[^;\n]*/g)) assert.ok(!/\$mrn|\$ids\[|\$page\.|\$q\.(Id|Name)\b(?!\))/.test(l.replace(/\$\(if \(\$q\.(Id|Name)\)/g, '').replace(/\(Describe-QryMatch \$c \$mrn \$page\)/g, '')), '畫面／稽核不能有病歷號、身分證號、姓名：' + l.trim());
assert.ok(/use = \$useName; reason = \$reasonShow/.test(sm), '稽核要記用途和理由');
assert.ok(/_summary_\{1\}_with_id\.csv/.test(sm) && /'research_'/.test(sm) && /'clinical'/.test(sm), '臨床和研究分開輸出');
assert.ok(/確認無誤請輸入 Y 開始/.test(sm), '開始前要顯示用途、理由、人數讓使用者確認');
assert.ok(/\$opt\.Count -ne 1/.test(sm) && /\$ok\.Count -ne 1/.test(sm) && /Test-DomChecked \$opt\[0\]/.test(sm), '申請單的理由和確認都要剛好一個、選了要確定勾到');
assert.ok(/\$stop = '申請單和預期不同：'/.test(sm) && /沒有出現「病歷借閱申請單」/.test(sm), '申請單不符就整批停');
assert.ok(!/Read-ReportText|Wait-NewFile/.test(sm), '病歷彙總模式讀報告全文，不讀 qrylab 寫出的檔（點別的檢查不會換）');
assert.ok(/'NOT_GOT'/.test(sm) && /\$t -ne \$prev/.test(sm), '報告全文沒換就記 NOT_GOT');
assert.ok(/if \(\$q\.Id -and \$page\.Id -and \$q\.Id -eq \$page\.Id\) \{ return 'id' \}/.test(sm) && !/return 'id\+name'|return 'name'/.test(sm), '讀不到病歷號時要比 10 碼身分證號（Tim 2027-01-02 只比身分證號），不能只比姓名');
assert.ok(/Wait-SumPage \$prevPageId/.test(sm) && /\$p\.Id -eq \$prevKey/.test(ps) && /\$stable -ge \$stableNeed/.test(ps), '彙總表要換成新的一位、載入穩定才繼續（PR 726 Wait-SumPage）');
assert.ok(!/Find-SumLab \$sc\.Docs\)\.Count -ne 1/.test(sm), '查詢之前不能要求「檢驗」（起始畫面本來就沒有，Tim 2026-12-29）');
assert.ok(/function Get-SumDocs/.test(sm) && /return , \$r/.test(ps), '病歷彙總網頁走 DOM（各 frame），COM 集合不能被拆開');
assert.ok(/臨床（未填說明）/.test(ps), '臨床用途說明可以不填（Tim 2026-12-28）');
const entry = ps.slice(ps.indexOf('if ($Summary -or $SumFollow) {'));
assert.ok(/沒有選理由，不會跑/.test(entry) && /要選 1 或 2 才會跑/.test(entry) && /研究一定要填 IRB 編號/.test(entry), '用途和理由沒有預設，研究要 IRB');
const menu = fs.readFileSync(path.join(DIR, 'run-report-batch.ps1'), 'utf8');
assert.ok(/'-Summary', '-Max', '2'/.test(menu) && /'-SumCheck'/.test(menu) && /'S' \{ Run \(@\('-SumFollow'\)/.test(menu), '選單要有病歷彙總小測試、只讀檢查和跟隨備案');
const sf = sm.slice(sm.indexOf('function Invoke-SumFollow'), sm.indexOf('# -SumCheck 的線索'));
assert.ok(sf.length > 100 && !/Get-SumControls|Submit-SumReason|Invoke-Uia/.test(sf), '跟隨備案不能碰病歷彙總網頁');
assert.ok(/if \(-not \(Is-Mrn \$mrn\)\)/.test(sf) && /Close-Qry/.test(sf), '跟隨備案要讀得到 qrylab 病歷號才收，收完關 qrylab');
assert.ok(/-notlike 'ThunderRT6Form\*'/.test(ps), 'qrylab 要抓看得到的 VB6 表單，不是 MainWindowHandle');
// 視窗介面：調閱理由沒有預設、開始前跳確認框、清單暫存檔讀完就刪
assert.ok(/function Show-Gui/.test(menu) && /（請選，沒有預設）/.test(menu) && /\$cbReason\.SelectedIndex -le 0/.test(menu), '視窗介面的調閱理由沒有預設');
assert.ok(/'開始前請確認', 'YesNo'/.test(menu) && /'-Yes', '-ListOnce'/.test(menu), '視窗介面開始前要確認，清單用暫存檔');
assert.ok(/if \(\$ListOnce\) \{ Remove-Item -LiteralPath \$path/.test(ps), '暫存清單讀完就刪');
assert.ok(/\$Sum\.Reasons -contains \$PickReason/.test(ps), '視窗介面傳來的理由要在清單上');
// 跟隨模式（Tim 2026-12-28 實跑）：中途對不上標未收完、存檔前再核對、開始前已開的 qrylab 不收、每位收完就存
assert.ok(/'INCOMPLETE'/.test(sm) && /\$script:CollectCut = \$true/.test(sm), '中途對不上要標 INCOMPLETE，不能算完成');
assert.ok(/存檔前再核對一次/.test(sm), '讀完報告、存檔前要再核對病人');
assert.ok(/開始前就開著的 qrylab 不收/.test(sm) && /同時開著好幾個 qrylab/.test(sm), '跟隨模式不收開始前已開的 qrylab，多個 qrylab 時不收');
assert.ok((sm.match(/每位收完就存/g) || []).length >= 2, '每位收完就存檔');
assert.ok(/if \(Is-Mrn \$m\) \{ if \(Same-Mrn \$m \$mrn\) \{ return 'mrn' \} elseif \(-not \$WaitOther\) \{ return '' \} \}/.test(sm), '收報告途中讀到別人的病歷號要立刻停（只有剛打開時等它換）');
assert.ok(!/Confirm-QryPatient \$c \$mrn \$page [36] -WaitOther/.test(sm), '收報告途中的核對不能等');
console.log('✓ report-batch-drive-test 全部通過');
{ // 申請單勾選要讀 checked 屬性，getAttribute 讀到的是原始 HTML（Tim 2026-12-29 實測勾了卻說沒勾到）
  const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'report-batch', 'report-batch.ps1'), 'utf8');
  assert.ok(/function Test-DomChecked[\s\S]*?Get-ComProp \$e 'checked'/.test(ps), '勾選狀態要讀 checked 屬性');
  assert.ok(!/Get-DomAttr \$opt\[0\] 'checked'/.test(ps), '不能用 getAttribute 讀勾選狀態');
}
{ // qrylab 關閉：VB6 的「結束」可能只是藏起來，看不見也算關了；核對要 WaitOther 等上一位的畫面換掉
  const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'report-batch', 'report-batch.ps1'), 'utf8');
  assert.ok(/-not \[RbHis\]::IsWindowVisible\(\$c\.Win\)/.test(ps), 'qrylab 看不見要算已關');
  assert.ok(/Confirm-QryPatient \$c \$mrn \$page 15 -WaitOther/.test(ps), '剛打開的 qrylab 要等它換成這位');
  assert.ok(/function Same-Mrn[\s\S]*?TrimStart\('0'\)/.test(ps), '病歷號前面補 0 算同一號');
}
{ // 整份全文在病歷彙總模式也要查 2 年內＋2 年以上（2026-12-29）
  const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'report-batch', 'report-batch.ps1'), 'utf8');
  const m = ps.match(/'report-fulltext' = @\{[\s\S]*?\n  \}/);
  assert.ok(m && /HisTimeOptions = '所有院區已完成\(2年內\),所有院區已完成\(2年以上\)'/.test(m[0]), '整份全文要有年份範圍');
}
{ // 去識別化版要遮掉全文裡的身分證號與病歷號（2026-12-29）
  const ps = fs.readFileSync(path.join(__dirname, '..', 'his-tools', 'report-batch', 'report-batch.ps1'), 'utf8');
  assert.ok(/function Mask-Text[\s\S]*?\$TwIdRe, '\[身分證號\]'/.test(ps) && /Mask-Text \(\[string\]\$p\.Value\)/.test(ps), '去識別化版要遮身分證號與病歷號');
  assert.ok(/function Get-SumFieldNames[\s\S]*?'ReportText'/.test(ps), '病歷彙總一定存整份全文');
}
