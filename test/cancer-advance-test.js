// 癌症討論會：狀態自動往前推（cancer/CancerSheet.gs 的 csAdvance_）＋手機版「⚠ 狀態要更新」分組（ccItem_）
// 假的個案追蹤、刀表候選、自動紀錄，只用假資料。執行：node test/cancer-advance-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const mk = () => {
  const cells = {};
  return {
    cells,
    getLastRow: () => Object.keys(cells).reduce((m, k) => Math.max(m, +k.split(',')[0]), 0),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cells[(r + i) + ',' + (c + j)] ?? '')),
      setValues: v => v.forEach((row, i) => row.forEach((x, j) => { cells[(r + i) + ',' + (c + j)] = x; })),
      setValue: x => { cells[r + ',' + c] = x; },
    }),
    insertSheet: () => null, setFrozenRows() {}, hideSheet() {},
  };
};
const trk = mk(), cand = mk(), auto = mk();
const sheets = { '個案追蹤': trk, '刀表候選': cand, '自動紀錄': auto };
const pad = n => String(n).padStart(2, '0');
const ctx = {
  console, Date,
  SpreadsheetApp: { openById: () => ({ getSheetByName: n => sheets[n] || null }) },
  PropertiesService: { getScriptProperties: () => ({ getProperties: () => ({}), deleteProperty() {} }) },
  Utilities: { formatDate: (d, tz, f) => f === 'M/d' ? (d.getMonth() + 1) + '/' + d.getDate() : `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}` },
  CANCER_ID: 'X',
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'cancer', 'CancerSheet.gs'), 'utf8') + ';this.adv=csAdvance_;this.item=ccItem_;', ctx);
const day = k => { const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + k); return d; };
const ymd = d => ctx.Utilities.formatDate(d);
auto.cells['1,1'] = '病歷號';
// 列：狀態, 姓名, 病歷號, 手術日, 預定手術, 討論會日期, …, N 備註
const rows = [
  ['已排入', '甲', "'10000001", day(7), 'RARP', day(-1)],          // 昨天討論、下週開 → 已討論-待手術
  ['已排入', '乙', '10000002', day(-2), 'RAPN', day(-8)],          // 討論過、手術日已過、刀表有 → 已開刀
  ['已排入', '丙', '10000003', day(-3), 'RARP', day(-10)],         // 討論過、手術日已過、刀表沒有 → 也算已開刀（2026-12-22 改）
  ['已排入', '丁', '10000004', day(14), 'RARP', day(6)],           // 下次討論 → 不動
  ['已討論-待手術', '戊', '10000005', day(-1), 'RARP', day(-7)],    // 手術日已過、刀表有 → 已開刀
  ['已討論-待手術', '己', '10000006', day(-1), 'RARP', day(-7)],    // 手術日已過、刀表沒有 → 也算已開刀（2026-12-22 改）
  ['已討論-待手術', '庚', '10000007', day(5), 'RARP', day(-7)],     // 還沒開 → 不動
  ['待討論', '辛', '10000008', day(10), 'RARP', ''],                // 不動
  ['已排入', '壬', '10000009', '', '', day(-1)],                    // 討論過、沒手術日 → 已討論-待手術
];
rows.forEach((r, i) => r.forEach((x, j) => { trk.cells[(i + 2) + ',' + (j + 1)] = x; }));
trk.cells['2,14'] = '刀表自動加入 12/1';
// 刀表候選第 8 列起：flag, 姓名, 病歷號, 日期, 術式；未來的刀表不算開刀證據
[['已在追蹤表', '乙', '10000002', day(-2), 'RAPN'], ['已在追蹤表', '戊', '10000005', day(-1), 'RARP'],
 ['已在追蹤表', '庚', '10000007', day(5), 'RARP'], ['已在追蹤表', '丙', '10000003', day(-4), 'RARP']]
  .forEach((r, i) => r.forEach((x, j) => { cand.cells[(i + 8) + ',' + (j + 1)] = x; }));
const ss = ctx.SpreadsheetApp.openById();
const n = ctx.adv(ss);
const st = i => trk.cells[(i + 2) + ',1'];
assert.deepStrictEqual(rows.map((_, i) => st(i)),
  ['已討論-待手術', '已開刀', '已開刀', '已排入', '已開刀', '已開刀', '已討論-待手術', '待討論', '已討論-待手術']);
assert.strictEqual(n, 6, '改了 6 位');
assert.ok(/^刀表自動加入 12\/1\n\d+\/\d+ 自動：已排入→已討論-待手術$/.test(trk.cells['2,14']), 'N 欄加一行紀錄：' + trk.cells['2,14']);
assert.ok(/自動：已討論-待手術→已開刀$/.test(trk.cells['7,14']), '己：改了要寫備註');
assert.ok(!trk.cells['8,14'] && !trk.cells['5,14'], '沒改的不寫備註');
// 自動紀錄：只記今天以前的刀表；未來的（庚）不記
const rec = Object.fromEntries(Object.keys(auto.cells).filter(k => /,1$/.test(k) && k !== '1,1').map(k => [String(auto.cells[k]).replace(/^'/, ''), JSON.parse(auto.cells[k.replace(/,1$/, ',2')])]));
assert.deepStrictEqual(rec['10000002'].or, [ymd(day(-2))]);
assert.ok(!rec['10000007'], '未來的刀表不算開刀證據');
assert.strictEqual(ctx.adv(ss), 0, '再跑一次不會重複改');
// 手機版分組
const t0 = ymd(day(0)), g = r => (ctx.item(r, new Map(), t0) || {}).g || '';
assert.strictEqual(g(['已排入', 'A', '20000001', day(7), 'RARP', day(6)]), 'mtg');
assert.strictEqual(g(['已排入', 'A', '20000001', day(7), 'RARP', day(-1)]), 'fix', '討論會已過還是已排入');
assert.strictEqual(g(['已討論-待手術', 'A', '20000001', day(-1), 'RARP', day(-7)]), 'fix', '手術日已過');
assert.strictEqual(g(['待確認', 'A', '20000001', day(-1), 'RARP', day(-7)]), 'fix');
assert.strictEqual(g(['已討論-待手術', 'A', '20000001', day(3), 'RARP', day(-7)]), 'todo');
assert.strictEqual(g(['已討論-待手術', 'A', '20000001', '', '', day(-7)]), 'todo', '沒手術日照舊放待手術');
assert.strictEqual(g(['待討論', 'A', '20000001', day(9), 'RARP', '']), 'pend');
assert.strictEqual(g(['已開刀', 'A', '20000001', day(-9), 'RARP', day(-14)]), '');
// 這次不討論就來不及；術前缺項
const late = ['待討論', 'A', '20000001', day(5), 'RARP', '', day(1)];
assert.strictEqual(ctx.item(late, new Map(), t0, ymd(day(2))).g, 'late'); assert.strictEqual(ctx.item(late, new Map(), t0, ymd(day(0))).g, 'pend');
const dv = Array(19).fill(''); dv[4] = 'RARP'; dv[8] = '9.9'; dv[13] = 45;
const pre = JSON.parse(JSON.stringify(ctx.item(late, new Map([['20000001', dv]]), t0).pre));
assert.deepStrictEqual(pre.filter(x => x[1]), [['PSA', '9.9'], ['攝護腺體積', '45 cc']]); assert.strictEqual(pre.length, 7);
// 網頁儲存：改手術日、診斷；日期格式不對擋下；別人先改過不寫
vm.runInContext('this.save=ccSave_;csSyncSoon_=()=>{};SpreadsheetApp.flush=()=>{};', ctx);
const gr = trk.getRange; trk.getRange = (...a) => Object.assign(gr(...a), { getValue: () => gr(...a).getValues()[0][0] });
let sv = ctx.save({ mrn: '10000008', set: { d: ymd(day(20)), dx: '=假診斷' }, prev: { d: ymd(day(10)), dx: '' } }, '測試');
assert.ok(sv.ok && sv.changed === 2 && sv.item.d === ymd(day(20))); assert.strictEqual(trk.cells['9,10'], '假診斷', '不變成公式'); assert.ok(trk.cells['9,4'] instanceof Date);
assert.throws(() => ctx.save({ mrn: '10000008', set: { d: '12/3' }, prev: {} }, ''), /date/);
sv = ctx.save({ mrn: '10000008', set: { d: '' }, prev: { d: ymd(day(10)) } }, ''); assert.deepStrictEqual([...sv.conflict], ['d']); assert.ok(trk.cells['9,4'] instanceof Date);
console.log('癌症討論會：狀態自動更新測試通過');
