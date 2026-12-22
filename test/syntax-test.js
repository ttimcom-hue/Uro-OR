// 基本檢查：每個網頁的程式、每個 .js／.gs 語法正確（.gs 合併後會自動更新到 Apps Script，寫壞會整個停擺）；
// 沒有留下合併衝突記號；網頁字型不擋畫面；沒有像身分證字號的內容。用法：node test/syntax-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), { execFileSync } = require('child_process');
const ROOT = path.join(__dirname, '..'), bad = []; let n = 0;
const files = execFileSync('git', ['-c', 'core.quotePath=false', 'ls-files', '-co', '--exclude-standard'], { cwd: ROOT, encoding: 'utf8' }).split('\n').filter(f => !/(^|\/)node_modules\//.test(f) && /\.(js|gs|html|css|md|json|txt)$/.test(f) && fs.existsSync(path.join(ROOT, f)));
const parse = (src, name) => { n++; try { new vm.Script(src, { filename: name }) } catch (e) { bad.push(name + '：' + e.message + '\n    ' + String(e.stack).split('\n').slice(0, 2).join(' ').slice(0, 200)) } };
// 身分證字號（含檢查碼，避免誤判一般代號）
const L = 'ABCDEFGHJKLMNPQRSTUVXYWZIO', isId = s => { const c = L.indexOf(s[0]) + 10, d = [Math.floor(c / 10), c % 10, ...s.slice(1).split('').map(Number)], w = [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1]; return d.reduce((a, x, i) => a + x * w[i], 0) % 10 === 0 };
const FAKE = /^A123456789$/;   // 大家都知道的假號碼，測試用
for (const f of files) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  if (/^(<{7} |>{7} )/m.test(s)) bad.push(f + '：還有合併衝突記號');
  for (const m of s.matchAll(/(?<![A-Za-z0-9_])[A-Z][12]\d{8}(?!\d)/g)) if (isId(m[0]) && !FAKE.test(m[0])) bad.push(f + '：第 ' + s.slice(0, m.index).split('\n').length + ' 行有像身分證字號的內容（這個 repo 是公開的）');
  if (/\.gs$/.test(f)) parse(s, f);
  else if (/\.js$/.test(f) && !/^\s*(import|export)\s/m.test(s)) parse('(function(){' + s.replace(/^#!.*/, '') + '\n})', f);
  else if (/\.html$/.test(f)) {
    for (const m of s.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) if (!/type=["'](?!text\/javascript)/.test(m[1])) parse('\n'.repeat(s.slice(0, m.index).split('\n').length - 1) + m[2], f);
    for (const m of s.matchAll(/<link[^>]*fonts\.googleapis\.com\/css[^>]*>/g)) if (!/media="print"/.test(m[0])) bad.push(f + '：Google 字型會擋住畫面，請加 media="print" onload="this.media=\'all\'"');
  }
}
if (bad.length) { console.error(bad.join('\n')); process.exit(1) }
console.log('語法檢查通過（' + files.length + ' 個檔、' + n + ' 段程式）');
