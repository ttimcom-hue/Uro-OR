// 排報告的純函式（roster-rep.js 的 RP）：日期來源、行事曆更新、平均、總醫師少排、剛回科優先、休假避開、鎖定、R 跟哪位主治、公告清單。用法：node test/roster-rep-test.js
const assert = require('assert'), RP = require('../roster-rep.js');
const TY = Object.fromEntries(RP.TYPES.map(t => [t.id, Object.assign({ c: 1, w: 1 }, t)])); let id = 0; const nid = () => 'n' + (++id), hol = d => d === '2027-01-14';
// 日期：行事曆優先、沒有就用每週四（假日不排）／最後一個週二／未定
const cal = [{ d: '2027-02-04', title: 'Urology - Radiology Combined Conference + 泌尿癌多專科討論會' }, { d: '2027-02-08', title: '三院區視訊會議' }, { d: '2027-02-08', title: '三院區視訊會議(重複)' }, { d: '2027-02-22', title: 'Journal reading (AUA video)', who: '假甲' }, { d: '2027-02-23', title: '新知介紹 + 科務會議 + MM' }, { d: '2027-02-10', title: '大外科 MM' }, { d: '2027-02-12', title: 'CCC報告' }, { d: '2027-02-11', title: 'CCC資料繳交截止' }, { d: '2027-02-15', title: 'Journal reading' }];
const E = (t, ym) => RP.expected(TY[t], ym, cal, hol).map(x => x.d);
assert.deepStrictEqual(E('cc', '2027-01'), ['2027-01-07', '2027-01-21', '2027-01-28']); assert.deepStrictEqual(E('cc', '2027-02'), ['2027-02-04']);
assert.deepStrictEqual(E('mm', '2027-01'), ['2027-01-26']); assert.deepStrictEqual(E('mm', '2027-02'), ['2027-02-23']); assert.deepStrictEqual(E('tri', '2027-01'), ['']); assert.deepStrictEqual(E('tri', '2027-02'), ['2027-02-08']); assert.deepStrictEqual(E('sev', '2027-02'), []);
assert.deepStrictEqual(RP.calHits(TY.ccc, '2027-02', cal).map(x => x.d), ['2027-02-12']); assert.deepStrictEqual(RP.calHits(TY.jr, '2027-02', cal).map(x => x.d), ['2027-02-15']);
// 同步：第一次長出全部，再跑一次不重複；行事曆後來有日期就帶入；刪掉的、手動改過日期的不會再長出來
const R = { m: { '2027-01': { items: [] } } }, J = R.m['2027-01']; J.items = RP.sync(R, '2027-01', [], hol, nid); assert.strictEqual(J.items.length, 10, '含 3 堂 VS lecture'); assert.strictEqual(RP.sync(R, '2027-01', [], hol, nid).length, 0);
let u = RP.sync(R, '2027-01', [{ d: '2027-01-11', title: '三院區視訊會議' }], hol, nid); assert.deepStrictEqual(u.map(x => [x.t, x.d]), [['tri', '2027-01-11']]);
const c0 = J.items.find(x => x.d === '2027-01-07'); c0.del = 1; Object.assign(J.items.find(x => x.d === '2027-01-21'), { d: '2027-01-22', dm: 1 }); assert.strictEqual(RP.sync(R, '2027-01', [], hol, nid).length, 0); c0.del = 0;
// 半年：平均、總醫師少、外run 不排、回來優先固定報告
const ppl = [['c', 'CR'], ['a', 'R4'], ['b', 'R4'], ['d', 'R3'], ['e', 'R3'], ['f', 'R2']].map(([i, lv]) => ({ id: i, lv, on: true })), Q = { m: {} };
const VS = ['v1', 'v2', 'v3', 'v4', 'v5', 'v6', 'v7'].map(id => ({ id, sh: id === 'v7' ? 0 : id === 'v6' ? .5 : 1 }));
const run = (ym, o = {}) => { const M = Q.m[ym] = Q.m[ym] || { items: [] }; M.items.push(...RP.sync(Q, ym, [], hol, nid)); const r = RP.assign({ R: Q, ym, cur: '2027-01', ppl, vs: VS, mode: 'all', today: '2027-01-01', ...o }); M.items.forEach(x => { if (r[x.id]) x.who = r[x.id] }); return M };
['2027-01', '2027-02', '2027-03'].forEach(m => { Q.m[m] = { items: [], st: { f: 'out' } }; run(m) });
assert(!['2027-01', '2027-02', '2027-03'].some(m => Q.m[m].items.some(x => x.who.includes('f'))), '外run中不排'); assert(Q.m['2027-01'].items.every(x => x.who.length === 1));
assert.strictEqual(RP.status(Q, ppl[5], '2027-04', '2027-01'), 'back'); run('2027-04'); const pri = Q.m['2027-04'].items.filter(x => x.who.includes('f')).map(x => x.t); assert.strictEqual(pri.filter(t => /tri|vid|upd/.test(t)).length, 2, '回來優先兩場固定：' + pri); assert(pri.length <= 3); assert.strictEqual(RP.status(Q, ppl[5], '2027-05', '2027-01'), 'back', 'R2 在科的月份都優先'); assert.strictEqual(RP.status({ m: { '2027-04': { st: { d: 'out' } } } }, ppl[3], '2027-05', '2027-01'), 'back'); assert.strictEqual(RP.status({ m: { '2027-04': { st: { d: 'out' } } } }, ppl[3], '2027-06', '2027-01'), 'in', 'R3 以上只有剛回來那個月');
run('2027-05'); run('2027-06'); const L = RP.load(Q, '2027-06', ppl, '2027-01'), n = 'abde'.split('').map(i => L[i].n); assert(Q.m['2027-05'].items.concat(Q.m['2027-06'].items).filter(x => /tri|vid|upd/.test(x.t) && x.who.includes('f')).length >= 3, '第二、三個月也優先'); console.log('半年每人份數', Object.fromEntries(Object.entries(L).map(([k, v]) => [k, v.n])));
assert(Math.max(...n) - Math.min(...n) <= 2, '平均 ' + n); assert(L.c.n < Math.min(...n) / 2, '總醫師少很多'); for (const t of ['tri', 'vid', 'upd', 'mm']) assert(Object.values(L).filter(a => a.by[t]).length >= 4, t + ' 輪流');
Object.values(Q.m).forEach(M => { const k = M.items.filter(x => x.d).map(x => x.d + x.who); assert.strictEqual(new Set(k).size, k.length) });
// 休假、鎖定、過去的不動、只補空的、PGY 不佔住院醫師、心得不自動挑人
const Z = { m: { '2027-01': { items: [{ id: 'x1', t: 'cc', d: '2027-01-07', who: ['c'], lk: 1 }, { id: 'x2', t: 'cc', d: '2027-01-21', who: ['a'] }, { id: 'x3', t: 'cc', d: '2027-01-28', who: [] }, { id: 'x4', t: 'jr', d: '', who: [] }, { id: 'x5', t: 'jr', d: '', who: [] }, { id: 'x6', t: 'trip', d: '', who: [] }, { id: 'x7', t: 'cc', d: '2027-01-02', who: ['b'] }], pgy: ['假一', '假二'] } } }, lv = { a: { '2027-01-28': 1 }, b: { '2027-01-28': 1 }, d: { '2027-01-28': 1 }, e: { '2027-01-28': 1 } }, I = { R: Z, ym: '2027-01', cur: '2027-01', ppl, today: '2027-01-05', leave: lv };
let r = RP.assign({ ...I, mode: 'fill' }); assert.deepStrictEqual(Object.keys(r).sort(), ['x3', 'x4', 'x5']); assert.deepStrictEqual(r.x3, ['f']); assert.deepStrictEqual([r.x4[0], r.x5[0]].sort(), ['p:假一', 'p:假二']); r = RP.assign({ ...I, mode: 'all' }); assert(r.x2 && !r.x1 && !r.x7 && !r.x6);
// 名單：上個月存過在科紀錄 → 自動認得剛回科；新來的不算；「不列入」會延續
const S = { m: { '2026-12': { sn: { a: 'in', f: 'out' } }, '2027-01': { st: { b: 'na' } } } }, s = (i, m) => RP.status(S, ppl.find(p => p.id === i), m, '2027-01'); assert.deepStrictEqual([s('a', '2027-01'), s('f', '2027-01'), s('d', '2027-01'), s('b', '2027-04')], ['in', 'back', 'in', 'na']); assert.strictEqual(RP.status(S, { id: 'f', on: false }, '2027-01', '2027-01'), 'out');
// 公告清單：草稿不放；日期未定、刪除、沒人的不放
Z.m['2027-01'].pub = 1; Z.m['2027-01'].items[0].topic = '假題目'; Z.m['2027-02'] = { items: [{ id: 'q', t: 'cc', d: '2027-02-04', who: ['a'] }] }; RP.norm(Z); assert.deepStrictEqual(Z.m['2027-01'].out.map(x => x.d), ['2027-01-02', '2027-01-07', '2027-01-21']); assert(/假題目/.test(Z.m['2027-01'].out[1].t)); assert(!Z.m['2027-02'].out);
// 這個月所有晨會與會議：合併、例行項目日期、預報日、請假、建議
const AG = RP.agMerge([{ d: '2027-02-23', title: '月底科內 MM', who: ['a'], src: '報告', rid: 'm1', kw: TY.mm.kw }, { d: '2027-02-23', title: 'MM 報告', who: [], src: '科會' }, { d: '2027-02-23', title: 'Morbidity & Mortality (MM)', who: ['n:某主治'], src: '行程表' },
  { d: '2027-02-04', title: '週四影像／癌症討論會', who: ['b'], src: '報告', rid: 'c1', kw: TY.cc.kw }, { d: '2027-02-04', title: '三院區', who: ['d'], src: '報告', rid: 't1', kw: TY.tri.kw }, { d: '2027-02-09', title: '新知介紹(2027)', who: ['e'], src: '行程表' }, { d: '2027-02-09', title: '新知介紹', who: ['e'], src: '行事曆' }, { d: '', title: '沒日期' }]);
assert.deepStrictEqual(AG.map(x => [x.d, x.title, x.who.join(), x.src.join()]), [['2027-02-04', '週四影像／癌症討論會', 'b', '報告'], ['2027-02-04', '三院區', 'd', '報告'], ['2027-02-09', '新知介紹(2027)', 'e', '行程表,行事曆'], ['2027-02-23', '月底科內 MM', 'a,n:某主治', '報告,科會,行程表']]);
assert.deepStrictEqual(RP.ruleDays({ freq: 'last' }, '2027-02'), ['2027-02-23']); assert.deepStrictEqual(RP.ruleDays({ freq: '1' }, '2027-03'), ['2027-03-02']); assert.deepStrictEqual(RP.ruleDays({ freq: '2w', from: '2026-12-01' }, '2027-01'), ['2027-01-12', '2027-01-26']);
assert.deepStrictEqual(RP.ruleDays({ freq: 'w' }, '2027-02', d => d === '2027-02-16'), ['2027-02-02', '2027-02-09', '2027-02-23']); assert.deepStrictEqual(RP.ruleDays({ freq: 'w', del: 1 }, '2027-02'), []);
assert.strictEqual(RP.preDay('2027-03-20'), '2027-03-02'); assert.strictEqual(RP.preDay('2027-03-16'), '2027-03-02');
const LV = [{ k: 'b', a: '2027-02-01', b: '2027-02-07', why: '年休' }, { k: 'n:某主治', a: '2027-02-23', b: '2027-02-23', why: '公假' }], CK = RP.agCheck(AG, LV);
assert.deepStrictEqual(CK.map(x => x.off.map(o => o.k + o.why).join()), ['b年休', '', '', 'n:某主治公假']);
assert.deepStrictEqual(RP.altDates('2027-02', '2027-02-04', ['b'], LV, d => d === '2027-02-11', '2027-01-01'), ['2027-02-18', '2027-02-25']); assert.deepStrictEqual(RP.altDates('2027-02', '2027-02-04', ['b'], LV, null, '2027-02-20'), ['2027-02-25']);
const CQ = { m: { '2027-02': { items: [{ id: 'k1', t: 'cc', d: '2027-02-04', who: ['b'], lk: 1 }, { id: 'k2', t: 'cc', d: '2027-02-11', who: ['a'] }, { id: 'k3', t: 'cc', d: '2027-02-18', who: [] }] } } };
const cd = RP.cands({ R: CQ, ym: '2027-02', cur: '2027-02', ppl, leave: { d: { '2027-02-04': 1 } }, today: '2027-02-01', skip: ['b'] }, 'k1', 3);
assert.strictEqual(cd.length, 3); assert(!cd.includes('b') && !cd.includes('d') && cd[0] !== 'a', '不選本人、請假的；本月已排的排後面 ' + cd); assert.deepStrictEqual(CQ.m['2027-02'].items[0].who, ['b'], '建議不改原資料');
assert.deepStrictEqual(RP.agMerge([{ d: '2027-02-08', title: 'AUA video', who: ['a'], src: '報告', rid: 'v', kw: TY.vid.kw }, { d: '2027-02-08', title: 'Journal reading (AUA video)', who: ['b', 'n:某主治'], src: '行程表' }], new Set(['a', 'b']))[0].who, ['a', 'n:某主治'], '報告換過人，以報告為準');
// VS lecture：每月 3 堂、同月不重複、份量 0 不排、0.5 約一半；「未上課」不算，下個月優先補排
const vc = {}; Object.values(Q.m).forEach(M => { const v = M.items.filter(x => x.t === 'vsl'); assert.strictEqual(v.length, 3); const w = v.flatMap(x => x.who); assert.strictEqual(new Set(w).size, 3, '同月不重複'); w.forEach(id => vc[id] = (vc[id] || 0) + 1) });
assert(!vc.v7, '份量 0 不排'); assert(vc.v6 < Math.min(vc.v1, vc.v2, vc.v3, vc.v4, vc.v5), 'v6 份量一半 ' + JSON.stringify(vc));
assert.deepStrictEqual([RP.share({ fw: { v1: { k: 'x' } } }, { id: 'v1' }), RP.share({ fw: { v1: { k: 'x' } }, share: { v1: 1 } }, { id: 'v1' }), RP.share({ fw: { v1: { k: 'r' } } }, { id: 'v1' })], [0, 1, 1], '不配主治的也不排 VS lecture，自己填份量的照填的');
const VQ = { m: { '2027-01': { items: [{ id: 'a1', t: 'vsl', d: '2027-01-05', who: ['v1'], k: 'no' }, { id: 'a2', t: 'vsl', d: '2027-01-12', who: ['v2'] }, { id: 'a3', t: 'vsl', d: '2027-01-19', who: ['v3'], k: 'jr' }] }, '2027-02': { items: [{ id: 'b1', t: 'vsl', d: '', who: [] }] } } };
assert.deepStrictEqual(RP.assign({ R: VQ, ym: '2027-02', cur: '2027-02', ppl: [], vs: VS.slice(0, 4), mode: 'fill', today: '2027-01-01' }).b1, ['v1'], '未上課的先補');
VQ.m['2027-02'].items[0].d = '2027-02-02'; assert.notDeepStrictEqual(RP.assign({ R: VQ, ym: '2027-02', cur: '2027-02', ppl: [], vs: VS.slice(0, 4), mode: 'fill', today: '2027-01-01', leave: { v1: { '2027-02-02': 1 } } }).b1, ['v1'], '請假的主治不排');
VQ.m['2027-01'].pub = 1; RP.norm(VQ); assert.deepStrictEqual(VQ.m['2027-01'].out.map(x => x.t), ['VS lecture', 'VS lecture（Journal）'], '未上課不公告');
assert.strictEqual(TY.cc.w, 0, '週四討論會不算份量'); assert(RP.TYPES.some(t => t.id === 'eth' && t.n === '大外倫理'));
// R 跟哪位主治：每位主治一人、限級別與不含的人、視為 R0 不跟有級別限制的、不連續、住院醫師平均、鎖定不動
const FP = [['a', 'CR'], ['b', 'R4'], ['c', 'R3'], ['d', 'R3'], ['e', 'R3'], ['f', 'R1']].map(([i, lv]) => ({ id: i, lv, r0: i === 'e' })), FV = [['V0', { k: 'r', min: 3, no: ['d'] }], ['V1', { k: 'r' }], ['V2', { k: 'p' }], ['V3', { k: 'x' }], ...[4, 5, 6, 7, 8, 9].map(i => ['V' + i, {}])].map(([i, c]) => ({ id: i, c }));
const FH = []; for (let m = 0; m < 12; m++) { const o = RP.follow({ vs: FV, ppl: FP, pgy: ['p:假一', 'p:假二'], cur: {}, hist: FH, mode: 'all' }), n = {}; Object.values(o).forEach(w => n[w] = (n[w] || 0) + 1);
  assert.strictEqual(Object.keys(o).length, 9, '每位主治一人、不配的沒有'); assert('abc'.includes(o.V0), '限 R3 以上、不含的人與視為 R0 ' + o.V0); assert(!/^p:/.test(o.V1)); assert(/^p:/.test(o.V2)); FP.forEach(p => assert(n[p.id] >= 1 && n[p.id] <= 2, p.id + ' ' + JSON.stringify(n)));
  if (m) Object.keys(o).forEach(v => { if (v !== 'V2') assert.notStrictEqual(o[v], FH[0][v], '連續 ' + v) }); FH.unshift(o) }
{ const o = RP.follow({ vs: FV, ppl: FP, pgy: ['p:PGY1'], cur: { V0: { w: 'd', lk: 1 }, V4: { w: 'f' } }, hist: [], mode: 'fill' }); assert.deepStrictEqual([o.V0, o.V4], ['d', 'f'], '鎖定、只補空的不動') }
{ const o = RP.follow({ vs: FV, ppl: [], pgy: [], cur: {}, hist: [], mode: 'all' }); assert.deepStrictEqual(o, {}, '沒人可配不會壞') }
// 最高級別、跟他的人不再跟別人、盡量不配這個月有請假的人
{ const P = [['a', 'R5'], ['b', 'R4'], ['c', 'R3'], ['d', 'R1']].map(([i, lv]) => ({ id: i, lv })), V = [{ id: 'H', c: { k: 'r', min: 3, max: 4, one: 1, lv: 1 } }, ...[1, 2, 3, 4, 5, 6].map(i => ({ id: 'V' + i, c: {} }))];
  assert(!RP.fwOk(V[0].c, 'a', Object.fromEntries(P.map(p => [p.id, p]))), 'R5 超過最高級別');
  const o = RP.follow({ vs: V, ppl: P, pgy: [], cur: {}, hist: [], mode: 'all', off: ['b'] }); assert.strictEqual(o.H, 'c', '有請假的盡量不配'); assert.strictEqual(Object.values(o).filter(w => w === 'c').length, 1, '跟他的人不再跟別人');
  assert.strictEqual(RP.follow({ vs: V, ppl: P.filter(p => p.id !== 'c'), pgy: [], cur: {}, hist: [], mode: 'all', off: ['b'] }).H, 'b', '沒別人時還是可以配請假的') }
{ const vi = n => ({ 假主治: 'V1', 假部長: 'V0' })[n] || '', wi = n => ({ 甲: 'a', 乙: 'b' })[n] || '', r = RP.fwParse('\t1月\t12月\t11月\n假部長\t甲\t\t乙\n假主治\tR1甲\tPGY2\t沒這人\n離職的\t甲\t甲\t甲\n規則\t假部長\t只配住院醫師 R3以上 不含：乙\n規則\t假主治\t不配', '2026-12-26', vi, wi);
  assert.deepStrictEqual(r.m, { '2027-01': { V0: 'a', V1: 'a' }, '2026-11': { V0: 'b' }, '2026-12': { V1: 'p:PGY2' } }, '空白格不會錯位'); assert.deepStrictEqual(r.rule, { V0: { k: 'r', min: 3, no: ['b'] }, V1: { k: 'x' } }); assert.deepStrictEqual(r.bad, ['沒這人', '離職的']) }
assert.deepStrictEqual(RP.fwParse('\t2026-12\t2026-11\nX\tPGY 新人\t甲', '2026-12-26', () => 'V', () => 'a').m, { '2026-12': { V: 'p:新人' }, '2026-11': { V: 'a' } });
assert.deepStrictEqual(RP.fwParse('2026-12\t2026-11\t2026-10\nX\t甲\t\t甲', '2026-12-26', () => 'V', () => 'a').m, { '2026-12': { V: 'a' }, '2026-10': { V: 'a' } }, '左上角空白格掉了也不會錯位');
// 跟主治的人請長假：跨月的年休只算這個月、不可值班不算、2 天不算、有人代理就不提醒
{ const lv = [{ k: 'a', a: '2026-12-28', b: '2027-01-10', why: '年休' }, { k: 'a', a: '2027-01-20', b: '2027-01-21', why: '公假' }, { k: 'b', a: '2027-01-05', b: '2027-01-05', why: '不可值班' }, { k: 'b', a: '2027-01-06', b: '2027-01-06', why: '不可值班' }, { k: 'b', a: '2027-01-07', b: '2027-01-07', why: '不可值班' }];
  assert.deepStrictEqual(RP.fwGap(lv, 'a', '2027-01'), [{ a: '2027-01-01', b: '2027-01-10', why: '年休' }]); assert.deepStrictEqual(RP.fwGap(lv, 'b', '2027-01'), []); assert.deepStrictEqual(RP.fwGap(lv, 'p:PGY1', '2027-01'), []);
  assert.deepStrictEqual(RP.fwGap(lv, 'a', '2027-01', { id: 'c', a: '2027-01-01', b: '2027-01-10' }), []); assert.deepStrictEqual(RP.fwGap(lv, 'a', '2027-01', null, 2).length, 2) }
// 貼上：新規則選項、PGY 名單、在科狀況
{ const r = RP.fwParse(['規則\t主治甲\t只配住院醫師 R3以上 最高R4 不含：乙 只跟他 避開請假', 'PGY\t2027-01\t新一、新二', '在科\t2027-01\t乙', '外run\t2027-01\t丙'].join('\n'), '2026-12-29', n => n === '主治甲' ? 'V' : '', n => ({ 乙: 'b', 丙: 'c' })[n] || '');
  assert.deepStrictEqual(r.rule, { V: { k: 'r', min: 3, max: 4, one: 1, lv: 1, no: ['b'] } }); assert.deepStrictEqual(r.pgy, { '2027-01': ['新一', '新二'] }); assert.deepStrictEqual(r.st, { '2027-01': { b: 'in', c: 'out' } }); assert.deepStrictEqual(r.m, {}) }
console.log('排報告測試通過');
