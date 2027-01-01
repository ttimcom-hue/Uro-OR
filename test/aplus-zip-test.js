// A+ 交班小幫手從 GitHub 直接下載的 ZIP（.github/workflows/aplus-ext-zip.yml、.github/scripts/pack-aplus-ext.js）
// 檢查：打包清單和 aplus.html「⬇ 下載外掛」一樣、檔案都在、資料夾叫 aplus-ext、頁面上的網址和 workflow 的分支一致。
const fs = require('fs'), path = require('path'), os = require('os'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), P = require('../.github/scripts/pack-aplus-ext.js');
const html = fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8'), wf = fs.readFileSync(path.join(ROOT, '.github/workflows/aplus-ext-zip.yml'), 'utf8');
let n = 0; const ok = (c, m) => { assert(c, m); n++ };
// 1. 下載鈕的額外檔案清單（extFiles 的 '安裝說明.md','update.ps1','install-auto-update.bat'）要和打包一樣
const m = html.match(/Object\.values\(m\.icons\|\|\{\}\),([^\]]+)\]/);
ok(m, 'aplus.html 找不到 extFiles 的清單');
const btn = m[1].split(',').map(x => x.trim().replace(/^'|'$/g, '')).filter(x => x && !/filter/.test(x));
ok(JSON.stringify(btn) === JSON.stringify(P.EXTRAS), '打包的額外檔案和下載鈕不同：' + btn + ' / ' + P.EXTRAS);
// 2. 實際打包：每個檔案都在、放在 aplus-ext/ 底下、manifest 一定有
const out = fs.mkdtempSync(path.join(os.tmpdir(), 'apz-')), files = P.pack(out);
ok(files.includes('manifest.json') && files.includes('background.js') && files.includes('content.js'), '少了外掛主要檔案');
for (const f of files) ok(fs.readFileSync(path.join(out, 'aplus-ext', f)).equals(fs.readFileSync(path.join(ROOT, 'aplus-ext', f))), f + ' 內容不同');
ok(fs.readdirSync(out).join() === 'aplus-ext', '最上層只能有 aplus-ext 資料夾');
// 3. 網址一致：workflow 推的分支＝頁面連結
ok(/git push -f [^\n]* aplus-ext-zip\s*$/m.test(wf), 'workflow 沒推到 aplus-ext-zip 分支');
ok(html.includes('https://github.com/ttimcom-hue/Uro-OR/archive/refs/heads/aplus-ext-zip.zip'), 'aplus.html 沒有外掛 ZIP 的網址');
ok(/paths:[\s\S]*'aplus-ext\/\*\*'/.test(wf), 'workflow 要在 aplus-ext 改動時觸發');
ok(!/archive\/refs\/heads\/main\.zip">整個 repo 的 ZIP<\/a>，裡面的 <code>aplus-ext/.test(html), '外掛的說明還在叫人下載整個 repo');
fs.rmSync(out, { recursive: true, force: true });
console.log('✓ aplus-zip-test 通過（' + n + ' 項）');
