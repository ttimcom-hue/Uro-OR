// 測試 roster.html 的排班核心（RE）：國定假日、每日需求、自動排班的硬規則、目標班數、急診、統計、檢查。全部是假資料。
// 用法：node test/roster-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'roster.html'), 'utf8');
const src = html.slice(html.indexOf('/* ==ENGINE=='), html.indexOf('/* ==/ENGINE== */'));
assert.ok(src.length > 1000, '找不到 ENGINE 區段');
const ctx = {};
vm.createContext(ctx);
vm.runInContext(src + '\nthis.RE=RE;', ctx);
const RE = ctx.RE;

// 日別：2026/12/25 行憲紀念日（週五）＝假日；週六 sat、週日 hol
assert.strictEqual(RE.autoType('2026-12-25'), 'hol');
assert.strictEqual(RE.autoType('2026-12-26'), 'sat');
assert.strictEqual(RE.autoType('2026-12-27'), 'hol');
assert.strictEqual(RE.autoType('2026-12-24'), 'wd');
assert.strictEqual(RE.daysIn('2026-12'), 31);
assert.strictEqual(RE.daysIn('2027-02'), 28);
assert.strictEqual(RE.addMonth('2026-12', 1), '2027-01');
assert.strictEqual(RE.addMonth('2027-01', -1), '2026-12');

// 每日需求：範本＋個別修改＋改日別
const tpl = {}; RE.TPL_KEYS.forEach(k => tpl[k] = { icu: ['3BI全'], or: 1 });
tpl.sat = { icu: ['4BI', '3BI全'], or: 0 };
const cfg = { tpl };
let D = RE.days('2026-12', cfg, { need: { 2: { icu: [], or: 2 } }, dt: { 24: 'hol' } });
assert.strictEqual(D[1].icu.length, 0); assert.strictEqual(D[1].or, 2);
assert.strictEqual(D[4].icu.join(), '4BI,3BI全'); assert.strictEqual(D[4].or, 0);   // 12/5 週六
assert.strictEqual(D[23].t, 'hol');                                                  // 12/24 手動改假日
assert.strictEqual(D[24].hol, '行憲紀念日');

// 目標：只值刀的人以刀班數為限，其他人分剩下的
const T = RE.targets([{ id: 'a', icu: false, or: true, w: 1 }, { id: 'b', icu: true, or: false, w: 1 }, { id: 'c', icu: true, or: true, w: 1 }], 20, 4);
assert.ok(Math.abs(T.a.n - 4) < 1e-6, '只值刀的人最多 4 班');
assert.ok(Math.abs(T.a.n + T.b.n + T.c.n - 24) < 1e-6, '目標總和＝班數');
assert.ok(Math.abs(T.b.n - T.c.n) < 1e-6);
const T2 = RE.targets([{ id: 'a', icu: true, or: true, w: 2 }, { id: 'b', icu: true, or: true, w: 1 }, { id: 'c', icu: true, or: true, w: 1, tgt: 2 }], 10, 0);
assert.strictEqual(T2.c.n, 2); assert.ok(Math.abs(T2.a.n - 2 * T2.b.n) < 1e-6);
const T3 = RE.targets([{ id: 'a', icu: true, or: false, w: 1 }, { id: 'b', icu: true, or: false, w: 1 }], 10, 0, { a: 2 });
assert.ok(T3.a.n < T3.b.n, '累計多值的人目標較少');

// 自動排班：10 人、31 天，每天 1 ICU＋1 刀
RE.TPL_KEYS.forEach(k => tpl[k] = { icu: ['3BI全'], or: 1 });
D = RE.days('2026-12', cfg, {});
const ppl = '甲乙丙丁戊己庚辛壬癸'.split('').map((id, i) => ({ id, icu: i >= 4, or: i <= 6, w: 1 }));
const req = { 乙: {}, 甲: { 20: 'no' }, 己: { 9: 'want' } };
for (let d = 1; d <= 14; d++) req.乙[d] = 'x';
const fixed = { 10: { icu: { '3BI全': '壬' }, or: ['丙'] } };
const prev = { 戊: [0] };                         // 戊 上個月最後一天值班 → 12/1 不能值
const r = RE.solve({ days: D, ppl, req, fixed, prev, rules: { gap: 2, soft: 3 }, seed: 3 });
assert.strictEqual(r.unfilled.length, 0, '應該全部排滿');
const byP = {};
for (const dy of D) {
  const a = r.asg[dy.d]; assert.ok(a, '每天都有班');
  assert.strictEqual(Object.keys(a.icu).length, 1); assert.strictEqual(a.or.length, 1);
  const icu = a.icu['3BI全'], or = a.or[0];
  assert.notStrictEqual(icu, or, '同一天不能兩個班');
  assert.ok(ppl.find(p => p.id === icu).icu, 'ICU 要給可值 ICU 的人');
  assert.ok(ppl.find(p => p.id === or).or, '刀班要給可值刀的人');
  [icu, or].forEach(id => (byP[id] = byP[id] || []).push(dy.d));
}
assert.strictEqual(r.asg[10].icu['3BI全'], '壬'); assert.strictEqual(r.asg[10].or.join(), '丙');   // 鎖定的不動
assert.ok(!(byP.乙 || []).some(d => d <= 14), '不可值班的日子不能排');
assert.ok(!(byP.戊 || []).includes(1), '跟上個月底要間隔');
Object.values(byP).forEach(ds => { ds.sort((a, b) => a - b); for (let i = 1; i < ds.length; i++) assert.ok(ds[i] - ds[i - 1] >= 2, '不能連值'); });
const cnt = Object.fromEntries(ppl.map(p => [p.id, (byP[p.id] || []).length]));
assert.ok(Math.max(...Object.values(cnt)) - Math.min(...Object.values(cnt)) <= 2, '班數要平均：' + JSON.stringify(cnt));

// 上限
const r2 = RE.solve({ days: D, ppl: ppl.map(p => p.id === '癸' ? { ...p, max: 2 } : p), rules: { gap: 2 }, seed: 5 });
let n癸 = 0; Object.values(r2.asg).forEach(a => { if (Object.values(a.icu).includes('癸')) n癸++; });
assert.ok(n癸 <= 2, '不能超過上限');

// 人不夠時：排不進去的回報 unfilled，不違反硬規則
const few = [{ id: 'x', icu: true, or: true, w: 1 }, { id: 'y', icu: true, or: true, w: 1 }];
const r3 = RE.solve({ days: D.slice(0, 6), ppl: few, rules: { gap: 2 }, seed: 1, restarts: 3, iters: 500 });
assert.ok(r3.unfilled.length > 0);

// 急診：ICU 的人優先；手動指定優先
const er = RE.erPick(D.slice(0, 3), r.asg, { 2: r.asg[2].or[0] }, 'icu', ['3BI全']);
assert.strictEqual(er[1], r.asg[1].icu['3BI全']); assert.strictEqual(er[2], r.asg[2].or[0]);
const er2 = RE.erPick(D.slice(0, 1), r.asg, {}, 'or', ['3BI全']);
assert.strictEqual(er2[1], r.asg[1].or[0]);

// 統計：總班數＝ICU＋刀；平／六／日分開
const st = RE.stats(D, r.asg, RE.erPick(D, r.asg, {}, 'icu', ['3BI全']), ppl.map(p => p.id));
let tot = 0, hol = 0; Object.values(st).forEach(s => { tot += s.all.tot; hol += s.all.hol; assert.strictEqual(s.all.tot, s.icu.tot + s.or.tot); });
assert.strictEqual(tot, 62); assert.strictEqual(hol, 2 * D.filter(d => d.t === 'hol').length);

// 檢查：缺人、不可、連值、上個月底、想值沒排到
const bad = { 1: { icu: { '3BI全': '戊' }, or: ['甲'] }, 2: { icu: {}, or: ['甲'] }, 3: { icu: { '3BI全': '乙' }, or: [] } };
const iss = RE.check(D.slice(0, 3), bad, { req: { 乙: { 3: 'x' }, 己: { 2: 'want' } }, ppl, prev: { 戊: [0] }, rules: { gap: 2 } });
const has = re => iss.some(x => re.test(x.msg));
assert.ok(has(/3BI全 沒有人/)); assert.ok(has(/刀班少 1 人/)); assert.ok(has(/甲 1 日、2 日值班間隔太近/)); assert.ok(has(/乙 這天不能值班/)); assert.ok(has(/想值 2 日/));
assert.ok(has(/戊 跟上個月底/));
// 貼上 Excel 班表（格式同科內原本的表；黑格複製不過來，用「休」）
const NM = { 王小一: 'a', 陳小二: 'b', 林小五: 'e', 蔡小九: 'i', 小九: 'i' };
const U = ['4BI', '3BI前', '3BI後', '3BI全'];
const grid = ['\t王小一\t陳小二\t林小五\t蔡小九\t急診\t刀\t4BI\t3BI前\t3BI後\t3BI全',
  '1\t\t值\t\t值(ICU)\t蔡小九\t陳小二\t\t\t\t小九',
  '2\t值\t休\t值(ICU)\t\t林小五\t王小一\t\t\t\t',
  '3（四）\t\t\t\t值(ICU)\t\t\t\t\t\t',
  '12/4\t\t\t值\t\t林小五\t林小五、陌生人\t\t\t\t',
  '\t王小一\t陳小二\t林小五\t蔡小九\t急診\t刀\t4BI\t3BI前\t3BI後\t3BI全'].join('\n');
const g = RE.parseGrid(grid, n => NM[n] || null, h => U.includes(h) ? h : null);
assert.strictEqual(g.n, 4);
assert.strictEqual(g.days[1].or.join(), 'b'); assert.strictEqual(g.days[1].icu['3BI全'], 'i'); assert.strictEqual(g.days[1].loose.length, 0); assert.strictEqual(g.days[1].er, 'i');
assert.strictEqual(g.days[2].or.join(), 'a'); assert.strictEqual(g.days[2].loose.join(), 'e'); assert.strictEqual(g.days[2].x.join(), 'b');
assert.strictEqual(g.days[3].loose.join(), 'i');
assert.strictEqual(g.days[4].or.join(), 'e');
assert.strictEqual(g.unknown.join(), '陌生人');
assert.strictEqual(RE.parseGrid('沒有表頭\n1\t值', () => null, () => null).cols, 0);
console.log('roster-test: 全部通過');
