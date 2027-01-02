// Uro 工具箱「各院一起做的」：檢查 tools/*.txt 並產生 tools/list.json。
// 外院的 PR 只改 tools/*.txt 時，測試過了會自動合併（.github/workflows/tools-automerge.yml），所以這裡的檢查就是把關。
// 用法：node .github/tools-list.js（只檢查）／node .github/tools-list.js --write（檢查並寫 list.json）。可以在最後給資料夾路徑（測試用）。
const fs = require('fs'), path = require('path');
const NAME = /^[a-z0-9][a-z0-9-]{0,39}\.txt$/, MAX = 300 * 1024, MAXN = 300;
// 身分證字號（含檢查碼）、常見金鑰、院內 AI 網址的驗證碼
function isId(s) { const L = 'ABCDEFGHJKLMNPQRSTUVXYWZIO', n = L.indexOf(s[0]) + 10, d = [Math.floor(n / 10), n % 10, ...s.slice(1).split('').map(Number)], w = [1, 9, 8, 7, 6, 5, 4, 3, 2, 1, 1]; return d.reduce((a, x, i) => a + x * w[i], 0) % 10 === 0 }
const SECRET = [[/AIza[0-9A-Za-z_-]{30,}/, 'Google 金鑰'], [/\bsk-(?:ant-)?[A-Za-z0-9_-]{20,}/, 'AI 金鑰'], [/\b(?:ghp|gho|ghs|github_pat)_[A-Za-z0-9_]{20,}/, 'GitHub 金鑰'], [/[?&]CC=[0-9A-Za-z%]{6,}/, '院內 AI 網址的驗證碼'], [/\bxox[abp]-[0-9A-Za-z-]{10,}/, 'Slack 金鑰']];
const unesc = s => s.replace(/&(amp|lt|gt|quot|#39);/g, (m, k) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" }[k]));
const meta = (h, n) => { const m = h.match(new RegExp(`<meta\\s+name=["']${n}["']\\s+content=["']([^"']*)["']`, 'i')); return m ? unesc(m[1]).trim() : '' };
function check(name, buf) {
  const bad = [];
  if (!NAME.test(name)) bad.push('檔名只能用小寫英文、數字和 -，副檔名 .txt');
  if (buf.length > MAX) bad.push('檔案超過 300 KB');
  const s = buf.toString('utf8');
  if (Buffer.from(s, 'utf8').length !== buf.length || s.includes('\uFFFD')) bad.push('要存成 UTF-8');
  // 開頭一定是 <：網站用 Jekyll 發布，開頭是 --- 的檔案會被當成網頁處理，可能變成能讀登入資料的 .html
  if (!/^</.test(s)) bad.push('第一個字要是 <（例如 <!DOCTYPE html>），不能有其他開頭');
  const t = (s.match(/<title>([^<]{1,60})<\/title>/i) || [])[1];
  if (!t || !t.trim()) bad.push('要有 <title>工具名稱</title>（60 字內）');
  for (const m of s.matchAll(/(?<![A-Za-z0-9_])[A-Z][12]\d{8}(?!\d)/g)) if (isId(m[0])) { bad.push('有像身分證字號的內容'); break }
  for (const [re, w] of SECRET) if (re.test(s)) bad.push('有像' + w + '的內容，不能放');
  return { bad, item: { id: name.replace(/\.txt$/, ''), t: t ? unesc(t).trim() : '', d: meta(s, 'description').slice(0, 120), by: meta(s, 'author').slice(0, 40) } };
}
function build(dir) {
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.txt')).sort() : [];
  const err = [], list = [];
  if (files.length > MAXN) err.push(`工具超過 ${MAXN} 個`);
  for (const f of files) { const r = check(f, fs.readFileSync(path.join(dir, f))); r.bad.forEach(b => err.push(`tools/${f}：${b}`)); if (!r.bad.length) list.push(r.item) }
  return { err, list };
}
module.exports = { check, build, NAME };
if (require.main === module) {
  const a = process.argv.slice(2), dir = a.find(x => !x.startsWith('--')) || path.join(__dirname, '..', 'tools');
  const { err, list } = build(dir);
  if (err.length) { console.error(err.join('\n')); process.exit(1) }
  if (a.includes('--write')) fs.writeFileSync(path.join(dir, 'list.json'), JSON.stringify(list, null, 1) + '\n');
  console.log(`✓ tools/ 有 ${list.length} 個工具`);
}
