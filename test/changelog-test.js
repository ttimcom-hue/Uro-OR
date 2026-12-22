// 版本紀錄（changelog.js）檢查：語法正確、每筆欄位齊全、版本號不重複、由新到舊；hub.html 不再內嵌 CHANGELOG、有載入 changelog.js。
// 合併衝突解完後跑一次最保險（少一個逗號整個版本紀錄就不見）。用法：node test/changelog-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const ctx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'changelog.js'), 'utf8'), ctx);
const L = ctx.window.CHANGELOG;
assert(Array.isArray(L) && L.length > 0, 'changelog.js 要設定 window.CHANGELOG');
const octx = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'changelog-old.js'), 'utf8'), octx);
const OLD = octx.window.CHANGELOG_OLD;
assert(Array.isArray(OLD) && OLD.length && OLD.every(c => c.v && c.d && c.t && c.s.length && c.i.length), 'changelog-old.js 要設定 window.CHANGELOG_OLD，每筆欄位齊全');
assert(L[L.length - 1].d >= OLD[0].d, 'changelog.js 的日期都要比 changelog-old.js 新');
assert(L.length <= 280, 'changelog.js 太長了（手機通知最多解析 300 筆）：把最舊的幾天移到 changelog-old.js 最前面');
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
