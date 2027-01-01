// 打包 A+ 交班小幫手給「從 GitHub 直接下載」用：照 aplus.html「⬇ 下載外掛」的清單（manifest 列的檔案＋安裝說明、自動更新），
// 複製到 <輸出資料夾>/aplus-ext/。.github/workflows/aplus-ext-zip.yml 把它推到 aplus-ext-zip 分支，
// 下載網址固定為 https://github.com/ttimcom-hue/Uro-OR/archive/refs/heads/aplus-ext-zip.zip（和整個 repo 的 ZIP 同一個下載主機）。
// 用法：node .github/scripts/pack-aplus-ext.js <輸出資料夾>
const fs = require('fs'), path = require('path');
const SRC = path.join(__dirname, '..', '..', 'aplus-ext');
const EXTRAS = ['安裝說明.md', 'update.ps1', 'install-auto-update.bat'];
function list() {
  const m = JSON.parse(fs.readFileSync(path.join(SRC, 'manifest.json'), 'utf8'));
  return ['manifest.json', ...new Set([m.background && m.background.service_worker, ...(m.content_scripts || []).flatMap(c => c.js || []),
    ...Object.values(m.icons || {}), ...EXTRAS].filter(Boolean))];
}
function pack(out) {
  const dst = path.join(out, 'aplus-ext'), files = list();
  fs.mkdirSync(dst, { recursive: true });
  for (const f of files) { fs.mkdirSync(path.dirname(path.join(dst, f)), { recursive: true }); fs.copyFileSync(path.join(SRC, f), path.join(dst, f)) }
  return files;
}
module.exports = { list, pack, EXTRAS };
if (require.main === module) {
  const out = process.argv[2];
  if (!out) { console.error('用法：node .github/scripts/pack-aplus-ext.js <輸出資料夾>'); process.exit(1) }
  const files = pack(out);
  console.log('已打包 ' + files.length + ' 個檔案到 ' + path.join(out, 'aplus-ext'));
}
