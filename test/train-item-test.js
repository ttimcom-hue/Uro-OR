// 手術訓練項目小幫手（his-tools/train-item）測試：對照表比對、只點列和下拉不按按鈕、ZIP 檔案清單、檔案格式。
// 有 pwsh 時也跑 PowerShell 版的比對（要和這裡一樣）並確認 C# 編得過。全部假資料。
const fs = require('fs'), path = require('path'), assert = require('assert'), { spawnSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'his-tools', 'train-item');
const read = f => fs.readFileSync(path.join(DIR, f));
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };

// ---- 對照表（和 train-item.ps1 的 Load-Rules／Suggest 同樣規則）----
function loadRules(txt) {
  const r = { step1: '泌尿科', items: [] };
  for (const line of txt.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const t = line.trim(); if (!t || t.startsWith('#')) continue;
    const i = t.indexOf('='); if (i < 0) continue;
    const k = t.slice(0, i).trim(), v = t.slice(i + 1).trim();
    if (k === 'Step1') { r.step1 = v; continue; }
    if (!/^\d+-\d+$/.test(k)) continue;
    r.items.push({ code: k, kws: v.split('|').map(s => s.trim()).filter(Boolean) });
  }
  return r;
}
const suggest = (r, name) => { for (const it of r.items) for (const kw of it.kws) if (new RegExp(kw, 'i').test(name)) return it.code; return ''; };
const rules = loadRules(read('train-item-rules.txt').toString('utf8'));
ok(rules.step1 === '泌尿科', 'Step1 是泌尿科');
const codes = rules.items.map(i => i.code);
for (let k = 1; k <= 12; k++) ok(codes.includes('9-' + k), '對照表有 9-' + k);
for (const it of rules.items) for (const kw of it.kws) new RegExp(kw, 'i');   // 每個關鍵字都是合法的正規表示式

const CASES = [
  ['Robotic-assisted laparoscopic radical prostatectomy', '9-11'],
  ['Laparoscopic partial nephrectomy', '9-11'],
  ['ESWL, left kidney', '9-12'],
  ['Open adrenalectomy', '9-9'],
  ['Radical cystectomy + ileal conduit', '9-10'],
  ['Radical nephroureterectomy', '9-8'],
  ['Bilateral simple orchiectomy', '9-3'],
  ['Vasectomy', '9-2'],
  ['Hydrocelectomy', '9-4'],
  ['Varicocelectomy, microsurgical', '9-4'],
  ['TURP', '9-5'],
  ['HoLEP', '9-5'],
  ['One stage mini PCNL', '9-6'],
  ['URS lithotripsy', '9-6'],
  ['TURBT', '9-7'],
  ['Cystoscope + DJ insertion', '9-7'],
  ['DVIU', '9-7'],
  ['Cystoscopy', '9-1'],
  ['Cystoscope + No.4 ureter catheterization', '9-1'],
  ['TRUS with prostate biopsy(Saturation)', '9-5'],
  ['Robotic-assisted laparosopic extraperitoneal radical prostatectomy', '9-11'],
  ['Holmium laser enucleation of prostate', '9-5'],
  ['Bladder hydrodistention', '9-7'],
  ['Micro-TESE', '9-4'],
  ['Adjustment of catheter', ''],   // \bDJ\b 不能比對到 ADJustment
];
for (const [nm, want] of CASES) ok(suggest(rules, nm) === want, nm + ' 應該是「' + want + '」，實際「' + suggest(rules, nm) + '」');

// ---- 安全：只點列和兩個下拉，不按任何按鈕 ----
const ps = read('train-item.ps1').toString('utf8');
ok(ps.charCodeAt(0) === 0xFEFF, 'train-item.ps1 要有 BOM（Windows PowerShell 5.1 才讀得懂中文）');
ok(!/0x00F5|BM_CLICK|BN_CLICKED|InvokePattern|ClickButton|SendKeys|keybd_event|SendInput/i.test(ps), '不能有按按鈕或送鍵盤的程式');
for (const line of ps.split(/\r?\n/).filter(l => l.includes('批次存檔'))) ok(/自己按|不按|不幫你按|轉檔/.test(line), '提到「批次存檔」只能是叫你自己按／不按：' + line.trim());
ok(/Sel-Row \(Grid-Lines \$main \$grid\) \$geo\s*if \(\$sel -ne \$p\.Row\)/.test(ps) && /Step2 讀回是/.test(ps), '點列要確認藍色的正是那一列、Step2 要讀回核對');
ok(!/VirtualAllocEx|WriteProcessMemory|ReadProcessMemory|OpenProcess/.test(ps), '不能讀寫 HIS 程式的記憶體（院內防毒會擋）');
ok(/Others \$procId \$known/.test(ps), '跳出沒看過的視窗要停');
ok(!/\(int\)SendMessage/.test(ps) && /unchecked\(\(int\)v\.ToInt64\(\)\)/.test(ps), 'SendMessage 回傳值要用 R() 取低 32 位元（還沒選的 -1 在 64 位元會溢位）');
ok(/DataGridViewComboBoxColumn/.test(ps) && /Save-Mine/.test(ps) && /Read-Lists/.test(ps), '要有對照選單、記下選過的、讀各科項目');
ok(/'#32770'/.test(ps) && /請先自己按「確定」/.test(ps), '「匯出資料」的提醒視窗開著要停、不自動按');
ok(!/Get-Credential|password|密碼/i.test(ps), '不碰帳密');

// ---- 檔案格式與 ZIP 清單 ----
const files = fs.readdirSync(DIR).sort();
const aplus = fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8');
const m = aplus.match(/const TI_FILES=\[([^\]]*)\]/); ok(m, 'aplus.html 有 TI_FILES');
const zip = m[1].split(',').map(s => s.trim().replace(/'/g, '')).sort();
ok(JSON.stringify(zip) === JSON.stringify(files), 'TI_FILES 要和資料夾的檔案一樣：' + zip + ' vs ' + files);
ok(aplus.includes('id="train"') && aplus.includes('href="#train"'), 'aplus.html 有 #train 區塊和目錄');
for (const f of files.filter(f => f.endsWith('.bat'))) {
  const b = read(f).toString('latin1');
  ok(/^[\x00-\x7F]*$/.test(b), f + ' 只能有英文（cmd 讀中文會亂碼）');
  ok(!/[^\r]\n/.test(b), f + ' 要用 CRLF 換行');
}
for (const f of files) ok(!/\d{8,}/.test(read(f).toString('utf8').replace(/0x[0-9A-F]+/gi, '').replace(/[0-9A-F]{8}-[0-9A-F-]{27}/gi, '')), f + ' 不能有 8 碼以上數字（病歷號）');

// ---- PowerShell：比對結果要一樣、C# 編得過 ----
const pwsh = [process.env.PWSH, '/tmp/pwsh/pwsh', 'pwsh'].filter(Boolean).find(p => { try { return spawnSync(p, ['-NoProfile', '-Command', '1'], { timeout: 30000 }).status === 0; } catch (e) { return false; } });
if (!pwsh) console.log('（沒有 pwsh，略過 PowerShell 部分）');
else {
  const r = spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Suggest', '-Text', CASES.map(c => c[0]).join('||')], { encoding: 'utf8', timeout: 60000 });
  const got = {}; for (const l of r.stdout.split(/\r?\n/)) { const x = l.match(/^SUGGEST (.*) => (.*)$/); if (x) got[x[1]] = x[2].trim(); }
  for (const [nm, want] of CASES) ok(got[nm] === want, 'PowerShell：' + nm + ' 應該是「' + want + '」，實際「' + got[nm] + '」');
  // 匯出資料（假資料）→ 每列建議；細項已經有的要看得出來
  const tsv = path.join(require('os').tmpdir(), 'ti-fake.tsv');
  fs.writeFileSync(tsv, ['手術日期起迄：1151229~1151229 手術病摘資料(全院)', '姓名\t病歷號\t地點\t手術日期\t手術名稱\t指導VS\t主刀\t助理醫師1\t助理醫師2\t助理醫師3\t大項\t細項',
    '假甲\t0000001\t3F\t2026/12/29\tTURBT\tA\tB\t\t\t\t\t', '假乙\t0000002\t3F\t2026/12/29\tPort-A implantation\tA\t\tB\t\t\t\t', '假丙\t0000003\t3F\t2026/12/29\tESWL\tA\t\tB\t\t\t9 泌尿科\t9-12 體外碎石術', '', '\t\t'].join('\n'), 'utf8');
  const t = spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Suggest', '-TsvPath', tsv], { encoding: 'utf8', timeout: 60000 }).stdout;
  ok(/ROWS 3/.test(t), '匯出資料要讀到 3 列：' + t);
  ok(/SUGGEST TURBT => 9-7 \| \r?\n/.test(t) && /SUGGEST ESWL => 9-12 \| 9-12/.test(t), '匯出資料的建議與細項：' + t);
  ok(!/假甲|0000001/.test(t), '輸出不能有姓名、病歷號');
  // 選過的對照（假的 train-item-mine.txt）優先於對照表，'-' 表示選了不選
  const mine = path.join(require('os').tmpdir(), 'ti-mine.txt');
  fs.writeFileSync(mine, '\uFEFF1-3\tPort-A implantation\n-\tturbt\n', 'utf8');
  const tm = spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Suggest', '-TsvPath', tsv, '-MinePath', mine], { encoding: 'utf8', timeout: 60000 }).stdout;
  ok(/SUGGEST Port-A implantation => 1-3/.test(tm) && /SUGGEST TURBT =>  \|/.test(tm), '選過的對照要優先：' + tm);
  // 表格畫面（假的每條橫線顏色）：表頭 20 線、每列 16 線藍／白／黃＋1 條格線，下面灰色空白
  const geo = (rows, selAt, n) => { const lc = Array(20).fill('F0F0F0'); for (let i = 0; i < rows; i++) lc.push(...Array(16).fill(i === selAt ? '0078D7' : (i % 2 ? 'FFFFE0' : 'FFFFFF')), 'A0A0A0'); lc.push(...Array(60).fill('ABABAB'));
    return spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Geo', '-Lines', lc.join(','), '-GeoRows', String(n)], { encoding: 'utf8', timeout: 60000 }).stdout; };
  ok(/GEO ok .*sel=0/.test(geo(4, 0, 4)), '藍色在第一列、列數一樣才可以：' + geo(4, 0, 4));
  ok(/GEO fail .*不是第一列/.test(geo(4, 1, 4)), '藍色不是第一列要停');
  ok(/GEO fail/.test(geo(4, 0, 3)) && /GEO fail/.test(geo(4, 0, 5)), '列數和 Excel 不一樣要停');
  ok(/GEO ok/.test(geo(15, 0, 15)) && /GEO fail/.test(geo(15, 0, 16)) && /GEO fail/.test(geo(15, 0, 14)), '列多時差一列也要看得出來');
  ok(/GEO ok/.test(geo(1, 0, 1)), '只有一列也可以');
  ok(/GEO fail/.test(geo(1, 0, 2)), '一列對兩列要停');
  // 2026-12-29 院內實測的顏色（只有顏色）：資料列裡有淺灰格 E0E0E0，不能當成表格結尾；畫面 4 列
  const real = (() => { const runs = [[3,33,'F0F0F0'],[36,50,'0078D7'],[53,60,'FFFFC0'],[61,65,'E0E0E0'],[66,67,'FFFFC0'],[69,70,'FFFFFF'],[71,82,'E0E0E0'],[83,84,'FFFFFF'],[88,98,'E0E0E0'],[99,101,'FFFFC0'],[104,284,'ABABAB'],[286,292,'F0F0F0'],[293,294,'858585'],[295,301,'F0F0F0']];
    const lc = []; for (let y = 0; y < 302; y++) lc.push(y % 2 ? 'A0A0A0' : 'B4B4B4'); for (const [a, b, c] of runs) for (let y = a; y <= b; y++) lc[y] = c; return lc.join(','); })();
  const geoReal = n => spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Geo', '-Lines', real, '-GeoRows', String(n)], { encoding: 'utf8', timeout: 60000 }).stdout;
  ok(/GEO ok .*pitch=17 sel=0/.test(geoReal(4)), '院內實測的顏色要看成 4 列：' + geoReal(4));
  ok(/GEO fail/.test(geoReal(3)) && /GEO fail/.test(geoReal(5)), '院內實測的顏色對 3 列、5 列要停');
  ok(/GEO fail .*剛好 1 條/.test(geo(4, -1, 4)), '沒有藍色的列要停');
  // Check 模式在 Linux 會在第一個 Windows 呼叫失敗；印出標題行表示 Add-Type（C#）編譯過了
  const c = spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Check'], { encoding: 'utf8', timeout: 120000 });
  ok(/模式：Check/.test(c.stdout), 'C# 要編得過：' + (c.stdout + c.stderr).slice(0, 800));
}
console.log('train-item-test：' + n + ' 項通過');
