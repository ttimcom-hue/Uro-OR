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
  ['TRUS with prostate biopsy', ''],
  ['Adjustment of catheter', ''],   // \bDJ\b 不能比對到 ADJustment
];
for (const [nm, want] of CASES) ok(suggest(rules, nm) === want, nm + ' 應該是「' + want + '」，實際「' + suggest(rules, nm) + '」');

// ---- 安全：只點列和兩個下拉，不按任何按鈕 ----
const ps = read('train-item.ps1').toString('utf8');
ok(ps.charCodeAt(0) === 0xFEFF, 'train-item.ps1 要有 BOM（Windows PowerShell 5.1 才讀得懂中文）');
ok(!/0x00F5|BM_CLICK|BN_CLICKED|InvokePattern|ClickButton|SendKeys|keybd_event|SendInput/i.test(ps), '不能有按按鈕或送鍵盤的程式');
for (const line of ps.split(/\r?\n/).filter(l => l.includes('批次存檔'))) ok(/自己按|不按/.test(line), '提到「批次存檔」只能是叫你自己按／不按：' + line.trim());
ok(/LvSelected\(\$grid, \$p\.Row\)/.test(ps) && /Step2 讀回是/.test(ps), '點列要確認選到、Step2 要讀回核對');
ok(/Others \$procId \$known/.test(ps), '跳出沒看過的視窗要停');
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
for (const f of files) ok(!/\d{8,}/.test(read(f).toString('utf8').replace(/0x[0-9A-F]+/gi, '')), f + ' 不能有 8 碼以上數字（病歷號）');

// ---- PowerShell：比對結果要一樣、C# 編得過 ----
const pwsh = [process.env.PWSH, '/tmp/pwsh/pwsh', 'pwsh'].filter(Boolean).find(p => { try { return spawnSync(p, ['-NoProfile', '-Command', '1'], { timeout: 30000 }).status === 0; } catch (e) { return false; } });
if (!pwsh) console.log('（沒有 pwsh，略過 PowerShell 部分）');
else {
  const r = spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Suggest', '-Text', CASES.map(c => c[0]).join('||')], { encoding: 'utf8', timeout: 60000 });
  const got = {}; for (const l of r.stdout.split(/\r?\n/)) { const x = l.match(/^SUGGEST (.*) => (.*)$/); if (x) got[x[1]] = x[2].trim(); }
  for (const [nm, want] of CASES) ok(got[nm] === want, 'PowerShell：' + nm + ' 應該是「' + want + '」，實際「' + got[nm] + '」');
  // Check 模式在 Linux 會在第一個 Windows 呼叫失敗；印出標題行表示 Add-Type（C#）編譯過了
  const c = spawnSync(pwsh, ['-NoProfile', '-File', path.join(DIR, 'train-item.ps1'), '-Mode', 'Check'], { encoding: 'utf8', timeout: 120000 });
  ok(/模式：Check/.test(c.stdout), 'C# 要編得過：' + (c.stdout + c.stderr).slice(0, 800));
}
console.log('train-item-test：' + n + ' 項通過');
