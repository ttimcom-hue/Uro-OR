// 手術室跳台申請試跑（his-tools/or-jump）測試：ZIP 檔案清單、檔案格式、試跑不送出申請。
const fs = require('fs'), path = require('path');
const ROOT = path.join(__dirname, '..'), DIR = path.join(ROOT, 'his-tools', 'or-jump');
let fail = 0; const ok = (c, m) => { if (!c) { fail++; console.log('✗ ' + m) } };
const files = fs.readdirSync(DIR).sort();
const aplus = fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8');
const m = aplus.match(/const JP_FILES=\[([^\]]*)\]/); ok(m, 'aplus.html 有 JP_FILES');
const zip = m ? m[1].split(',').map(s => s.trim().replace(/'/g, '')).sort() : [];
ok(JSON.stringify(zip) === JSON.stringify(files), 'JP_FILES 要和資料夾的檔案一樣：' + zip + ' vs ' + files);
ok(aplus.includes('id="jump"') && aplus.includes('id="jpZip"'), 'aplus.html 有 #jump 區塊和下載鈕');
const ps = fs.readFileSync(path.join(DIR, 'jump-probe.ps1'));
ok(ps[0] === 0xEF && ps[1] === 0xBB && ps[2] === 0xBF, 'jump-probe.ps1 要有 BOM（PowerShell 5.1 才讀得懂中文）');
const src = ps.toString('utf8');
ok(/\r\n/.test(src), 'jump-probe.ps1 要用 CRLF');
// 試跑只點「手術室跳台申請」選單一次，不填欄位、不送表單
ok((src.match(/'click'/g) || []).length === 1, '只有一個 click（點選單）');
ok(!/'submit'\s*@\(|setAttribute' @\('value'|\.value\s*=/.test(src), '不能送表單或填欄位');
ok(!/UserPasswd|clsEncryptDecrypt|Get-Credential/i.test(src), '不能碰帳密或加密參數');
ok(/-split '\\\?'/.test(src), '網址只記 ? 前面（不記登入參數）');
for (const b of ['jump-probe.bat', 'jump-wait-probe.bat', 'jump-watch.bat']) {
  const t = fs.readFileSync(path.join(DIR, b), 'latin1');
  ok(/^[\x00-\x7f]*$/.test(t) && t.includes('\r\n'), b + ' 要純英文、CRLF');
}
// 遠端開關：網址只存 localStorage，只接受 MacroDroid 網址，不寫死在頁面
const seg = aplus.slice(aplus.indexOf('/* 跳台遠端開關'), aplus.indexOf("draw()})();", aplus.indexOf('/* 跳台遠端開關')));
ok(seg.includes("localStorage.setItem(JP_KEY") && !/gsSet|gsPost|fetch\([^u]/.test(seg), '跳台網址只存在瀏覽器，不送到雲端');
ok(!/trigger\.macrodroid\.com\/[0-9a-f]{8}-/.test(aplus), '頁面不能寫死任何人的 Webhook 網址');
const jpOk = eval('(' + aplus.match(/function jpOk\(u\)\{[^\n]*\}/)[0] + ')');
ok(jpOk('https://trigger.macrodroid.com/c306bcd7-5f78-4895-bee4-aaaaaaaaaaaa/jump-xyz'), '接受 MacroDroid 網址');
ok(!jpOk('https://evil.example.com/a/b') && !jpOk('http://trigger.macrodroid.com/abcdefgh/x'), '不接受其他網址');
ok(seg.includes('已送出') && !seg.includes('已開啟'), '按了只說已送出，不說開好了');
console.log(fail ? '✗ or-jump 測試失敗 ' + fail + ' 項' : '✓ or-jump 測試通過');
process.exit(fail ? 1 : 0);
