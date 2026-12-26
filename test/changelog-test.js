// 版本紀錄（changelog.js）檢查：語法正確、每筆欄位齊全、版本號不重複、由新到舊；hub.html 不再內嵌 CHANGELOG、有載入 changelog.js。
// 合併衝突解完後跑一次最保險（少一個逗號整個版本紀錄就不見）。用法：node test/changelog-test.js
// changelog.js 只放最近 7 天（科務入口每次打開都會下載，「🆕 這週新功能」只用到 7 天）；更舊的放 changelog-old.js（點開才載入）。
// 超過 10 天的還留著時這支會失敗，跑 node test/changelog-test.js --roll 自動把 7 天以前的整段搬到 changelog-old.js 最前面。
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const KEEP = 7, SLACK = 10, addD = (d, n) => { const t = new Date(d + 'T00:00:00Z'); t.setUTCDate(t.getUTCDate() + n); return t.toISOString().slice(0, 10) };
if (process.argv.includes('--roll')) {
  const fN = path.join(ROOT, 'changelog.js'), fO = path.join(ROOT, 'changelog-old.js');
  const s = fs.readFileSync(fN, 'utf8'), o = fs.readFileSync(fO, 'utf8'), kN = 'window.CHANGELOG=[\n', kO = 'window.CHANGELOG_OLD=[\n';
  const a = s.indexOf(kN) + kN.length, b = s.lastIndexOf('];');
  const lines = s.slice(a, b).split('\n').filter(x => x.trim());
  assert(lines.every(x => /^ ?\{v:'[^']+',d:'\d{4}-\d\d-\d\d'/.test(x)), 'changelog.js 每筆要一行、以 {v:…,d:… 開頭，才能自動搬');
  const dOf = x => x.match(/d:'(\d{4}-\d\d-\d\d)'/)[1], lim = addD(dOf(lines[0]), -(KEEP - 1));
  const keep = lines.filter(x => dOf(x) >= lim), move = lines.filter(x => dOf(x) < lim);
  if (!move.length) { console.log('沒有要搬的（都在 ' + lim + ' 以後）'); process.exit(0) }
  keep[keep.length - 1] = keep[keep.length - 1].replace(/,\s*$/, '');  // 陣列最後一筆不加逗號（和原本一樣）
  const mv = move.map(x => ' ' + x.trim().replace(/,?\s*$/, ','));
  fs.writeFileSync(fN, s.slice(0, a) + keep.map(x => x.replace(/,?\s*$/, ',')).join('\n').replace(/,$/, '') + s.slice(b));
  fs.writeFileSync(fO, o.replace(kO, kO + mv.join('\n') + '\n'));
  console.log(`搬了 ${move.length} 筆到 changelog-old.js（${dOf(move[move.length - 1])}～${dOf(move[0])}），changelog.js 留 ${keep.length} 筆`);
  process.exit(0);
}
const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'changelog.js'), 'utf8'), ctx);
const L = ctx.window.CHANGELOG;
assert(Array.isArray(L) && L.length > 0, 'changelog.js 要設定 window.CHANGELOG');
const octx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'changelog-old.js'), 'utf8'), octx);
const OLD = octx.window.CHANGELOG_OLD;
assert(Array.isArray(OLD) && OLD.length && OLD.every(c => c.v && c.d && c.t && c.s.length && c.i.length), 'changelog-old.js 要設定 window.CHANGELOG_OLD，每筆欄位齊全');
assert(L[L.length - 1].d >= OLD[0].d, 'changelog.js 的日期都要比 changelog-old.js 新');
assert(L.length <= 280, 'changelog.js 太長了（手機通知最多解析 300 筆）：把最舊的幾天移到 changelog-old.js 最前面');
assert(L[L.length - 1].d >= addD(L[0].d, -(SLACK - 1)), `changelog.js 還有 ${L[L.length - 1].d} 的紀錄（只放最近 ${KEEP} 天，科務入口每次都要下載）：跑 node test/changelog-test.js --roll 搬到 changelog-old.js`);
assert(!L.some(c => OLD.some(o => o.v === c.v && o.d === c.d && o.t === c.t)), '同一筆同時在 changelog.js 和 changelog-old.js');
const seen = new Set();
L.forEach((c, i) => {
  const at = `第 ${i + 1} 筆（v${c && c.v}）`;
  assert(c && typeof c.v === 'string' && c.v, at + '：缺 v');
  assert(/^\d{4}-\d\d-\d\d$/.test(c.d), at + '：d 要是 YYYY-MM-DD');
  assert(typeof c.t === 'string' && c.t, at + '：缺 t（標題）');
  assert(Array.isArray(c.s) && c.s.length, at + '：s（影響的網站）要是陣列');
  assert(Array.isArray(c.i) && c.i.length, at + '：i（摘要）要是陣列');
  seen.add(c.v);
});
// 舊紀錄有少數重複版本號（歷史資料，不改）；只檢查最新一筆
assert(!L.slice(1).concat(OLD).some(c => c.v === L[0].v), `最新一筆 v${L[0].v} 和舊的版本號重複，同一天第二筆用 -2、-3…`);
assert(L.length < 2 || L[0].d >= L[1].d, '最新一筆的日期比第二筆舊，新的要放最前面');
const hub = fs.readFileSync(path.join(ROOT, 'hub.html'), 'utf8');
assert(!/const CHANGELOG\s*=/.test(hub), 'hub.html 不要再寫 CHANGELOG，請加在 changelog.js');
assert(/<script src="changelog\.js[^"]*" async><\/script>/.test(hub), 'hub.html 要載入 changelog.js');
console.log(`版本紀錄測試通過（${L.length} 筆，最新 v${L[0].v}）`);
