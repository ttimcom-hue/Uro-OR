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
assert.ok(has(/3BI全 沒有人/)); assert.ok(has(/二線（刀）少 1 人/)); assert.ok(has(/甲 1 日、2 日值班間隔太近/)); assert.ok(has(/乙 這天不能值班/)); assert.ok(has(/想值 2 日/));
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

// ---- 進階規則（2026-12-22）----
D = RE.days('2026-12', cfg, {});
const P8 = '甲乙丙丁戊己庚辛'.split('').map(id => ({ id, icu: true, or: true, w: 1 }));
// 一週上限、假日上限：硬規則
const R8 = { gap: 2, soft: 3, wkMax: 2, we: true, apart: [['甲', '乙']], bal: 'pts' };
const r8 = RE.solve({ days: D, ppl: P8.map(p => p.id === '丙' ? { ...p, hmax: 1 } : p), rules: R8, prev: { 丁: [0, -2] }, seed: 4 });
const dd = id => RE.dutyDays(D, r8.asg, id);
P8.forEach(p => { const ds = (p.id === '丁' ? [-2, 0] : []).concat(dd(p.id)); for (let s = -5; s <= 31; s++) assert.ok(ds.filter(x => x >= s && x <= s + 6).length <= 2, p.id + ' 7 天內超過 2 班：' + ds) });
assert.ok(dd('丙').filter(d => D[d - 1].t !== 'wd').length <= 1, '假日上限');
assert.ok(!dd('甲').some(d => dd('乙').includes(d)), '不同天的兩人');
// 檢查抓得到
const A8 = { 1: { icu: { '3BI全': '甲' }, or: ['乙'] }, 3: { icu: { '3BI全': '甲' }, or: [] }, 5: { icu: { '3BI全': '甲' }, or: [] }, 12: { icu: { '3BI全': '甲' }, or: [] } };
const m8 = RE.check(D, A8, { ppl: P8, rules: R8 }).map(x => x.msg).join('\n');
assert.ok(/甲 到 5 日為止的 7 天內超過 2 班/.test(m8)); assert.ok(/甲 連續兩個週末都值班/.test(m8)); assert.ok(/(甲、乙|乙、甲) 設定為不同天/.test(m8));
// 工時：沒值班＝平日 10 小時；12/25 放假。連續上班：週日也值班才會把前後兩週接起來
const wdN = D.slice(0, 28).filter(d => d.t === 'wd').length;
assert.strictEqual(RE.hours(D, [], {}, {}).max >= wdN * 10, true); assert.strictEqual(RE.hours(D, [], {}, {}).run, 5);
assert.strictEqual(RE.hours(D, [5, 6, 12, 13], {}, {}).run, 18, '12/1–12/18 沒有休息日');
assert.ok(RE.check(D, { 5: { icu: {}, or: ['甲'] }, 6: { icu: {}, or: ['甲'] }, 12: { icu: {}, or: ['甲'] }, 13: { icu: {}, or: ['甲'] } }, { ppl: P8, rules: { gap: 1, hr: true } }).some(x => /甲 連續上班 \d+ 天/.test(x.msg)));
// 找人換：規則擋得住，對調時不會把自己原本的班算成衝突
const I8 = { ppl: P8, req: { 丙: { 1: 'x' }, 丁: { 1: 'no' } }, rules: { gap: 2, soft: 3 } };
const X8 = { 1: { icu: {}, or: ['甲'] }, 2: { icu: {}, or: ['乙'] }, 10: { icu: {}, or: ['戊'] } };
const o8 = RE.swapOpts(D, X8, I8, 1, '甲', 1), cv = id => o8.cover.find(x => x.id === id);
assert.ok(cv('丙').bad.length && cv('乙').bad.join().includes('太近')); assert.ok(!cv('丁').bad.length && cv('丁').warn.length); assert.ok(!cv('戊').bad.length);
assert.ok(!o8.swap.find(x => x.id === '乙' && x.d2 === 2).bad.length, '乙 2 日換到 1 日沒有衝突');
assert.strictEqual(RE.swapOpts(D, X8, I8, 1, '甲', 5).swap.length, 1, '過去的班不列');
assert.ok(RE.canTake(D, X8, I8, 9, 'or', '戊').bad.length); assert.ok(!RE.canTake(D, X8, I8, 9, 'or', '戊', [10]).bad.length);
// 人力預檢
const pc = RE.precheck(D, P8.slice(0, 3), { 甲: { 4: 'x' }, 乙: { 4: 'x', 5: 'x' } });
assert.ok(pc.some(x => x.lv === 'err' && x.d === 4)); assert.ok(pc.some(x => x.lv === 'info' && x.d === 5)); assert.ok(!pc.some(x => x.d === 6));
assert.ok(/不夠排/.test(RE.precheck(D, P8.map(p => ({ ...p, max: 2 })), {})[0].msg));
// 方案比較的數字
const q8 = RE.quality(D, r8.asg, { ppl: P8, req: {}, rules: R8 }, r8.T); assert.strictEqual(q8.empty, r8.unfilled.length); assert.ok(q8.off >= 0 && q8.hol >= 0);
/* 二線自動、R0、備援、ICU 缺、週六人力 */
{const tpl=Object.fromEntries(RE.TPL_KEYS.map(k=>[k,{icu:[],or:0}])),J=x=>JSON.parse(JSON.stringify(x)),U=['4BI','3BI前','3BI後','3BI全'];
 const g=RE.parseGaps('4BI：3、5、9\n1/8 3BI後\n12(二) 3BI前、3BI後\n3BI全 20-22\n看不懂',U,31);
 assert.deepStrictEqual(J(g),{days:{3:['4BI'],5:['4BI'],8:['3BI後'],9:['4BI'],12:['3BI前','3BI後'],20:['3BI全'],21:['3BI全'],22:['3BI全']},bad:['看不懂']});
 const need={};for(let d=1;d<=31;d++)need[d]={icu:d%7===4?[]:['4BI']};
 const D=RE.days('2027-01',{or2:{},tpl},{need}),q=d=>{const x=D[d-1];return[x.or,x.soft,x.spare]};
 assert.deepStrictEqual([q(5),q(4),q(9),q(10),q(1)],[[1,1,0],[1,0,0],[0,0,1],[1,1,0],[0,0,1]]);
 const P=[['a',false,true],['b',false,true],['c','b',true],['z',true,false,false],['e',true,true],['f',true,true],['g',true,false],['h',true,false]].map(([id,icu,or,solo])=>({id,icu,or,solo,w:1}));
 const inp={days:D,ppl:P,req:{},rules:{gap:2,soft:3},seed:2,restarts:4,iters:1500},r=RE.solve(inp);assert.strictEqual(r.unfilled.length,0);
 assert.deepStrictEqual(J(RE.check(D,r.asg,inp)).filter(x=>x.lv==='err'),[]);let z=0;for(const d in r.asg){const a=Object.values(r.asg[d].icu).concat(r.asg[d].or);if(a.includes('z')){z++;assert(a.length>1,'R0 不能單獨')}}assert(z>0);
 const D1=D.slice(8,9);assert(RE.check(D1,{9:{icu:{'4BI':'z'},or:[]}},{ppl:P}).some(x=>/不能獨立/.test(x.msg)));assert(RE.canTake(D1,{9:{icu:{'4BI':'e'},or:[]}},{ppl:P},9,'icu','z',null,'e').bad.length,'換班也要擋');
 const r0=RE.solve(Object.assign({},inp,{rules:{gap:2,soft:3,imp:{opt:0}}}));assert(Object.values(r0.asg).flatMap(a=>a.or).length<Object.values(r.asg).flatMap(a=>a.or).length,'強度「不管」要有作用');
 const duty=d=>{const a=r.asg[d];return a?Object.values(a.icu).concat(a.or):[]},I={days:D,duty,free:id=>id==='c',dutyOr:d=>(r.asg[d]||{or:[]}).or,pri:(id,k)=>id==='z'?(k==='f'?150:45):id==='b'?18:0,ids:P.map(p=>p.id),off:(id,d)=>id==='a'&&d===16,rules:{},seed:1},S=RE.satPlan(I),c=RE.satCheck(I,S);
 assert.deepStrictEqual(J(c.iss).filter(x=>x.lv==='err'),[]);for(const d in S){const L=S[d].f.concat(S[d].h);assert(!L.some(i=>duty(+d+1).includes(i)));assert.strictEqual(new Set(L).size,3-(r.asg[d].or||[]).length,'值 ICU 的不算人力');assert(!S[d].f.includes('z'),'不能獨立的人不排全天')}
 const N=(k,n,o)=>J(RE.satNeed({satF:2,satH:1,satDuty:k},n,o));assert.deepStrictEqual([N('or',2,1),N('orh',2,1),N('all',2,1),N('none',2,1)],[{f:1,h:1},{f:1,h:0},{f:0,h:1},{f:2,h:1}]);
 assert(!S[16].f.concat(S[16].h).includes('a'));assert(Object.entries(c.cnt).every(([i,n])=>i==='c'||n<=3));
 {const D2=D.slice(8,9),one={days:D2,duty:x=>x===9?['e']:[],dutyOr:()=>[],ids:['e','f'],off:id=>id==='f',rules:{},need:{9:{nf:0,nh:1}}};assert.deepStrictEqual(J(RE.satPlan(one)),{9:{f:[],h:['e']}},'沒人時值 ICU 的支援門診');one.less=()=>true;one.off=()=>false;assert.deepStrictEqual(J(RE.satPlan(one)),{9:{f:[],h:['e']}},'活動日優先由已值班的人支援');delete one.less;assert.deepStrictEqual(J(RE.satPlan(one)),{9:{f:[],h:['f']}});assert.strictEqual(RE.satCheck(one,{9:{f:[],h:['f']}}).cnt.e,0,'值 ICU 不算一次')}}
// 各院自己設定：崗位限制、不用兼任、工時上限、沒有崗位也能排
{const J=x=>JSON.parse(JSON.stringify(x)),tpl=Object.fromEntries(RE.TPL_KEYS.map(k=>[k,{icu:['病房','加護'],or:0}])),D=RE.days('2027-01',{tpl},{need:{}}),P=['a','b','c','d','e','f','g'].map(id=>({id,icu:true,or:false,w:1,un:id==='a'?['加護']:[]}));
 const inp={days:D,ppl:P,req:{},rules:{gap:2,soft:3,er:'none'},seed:3,restarts:3,iters:1200},r=RE.solve(inp);assert.strictEqual(r.unfilled.length,0);assert(Object.values(r.asg).some(a=>a.icu['病房']==='a'));assert(!Object.values(r.asg).some(a=>a.icu['加護']==='a'),'不能值的崗位不排');
 assert.deepStrictEqual(J(RE.erPick(D,r.asg,{},'none')),{});const A={9:{icu:{'加護':'a'},or:[]}};assert(RE.check(D.slice(8,9),A,{ppl:P}).some(x=>/不值 加護/.test(x.msg)));assert(RE.canTake(D.slice(8,9),{9:{icu:{'加護':'b'},or:[]}},{ppl:P},9,'icu','a',null,'b').bad.length,'換班也要擋');
 assert.deepStrictEqual(J([RE.cap({}),RE.cap({hCap:200,hRun:6})]),[{cap:320,run:12},{cap:200,run:6}]);
 const D2=RE.days('2027-01',{tpl:Object.fromEntries(RE.TPL_KEYS.map(k=>[k,{icu:[],or:1}]))},{need:{}}),r2=RE.solve({days:D2,ppl:P.map(p=>({id:p.id,or:true,icu:false,w:1})),req:{},rules:{gap:2,soft:3},seed:1,restarts:2,iters:800});assert.strictEqual(r2.unfilled.length,0)}
{ // 連假、過年班、年休抽籤
 const J=x=>JSON.parse(JSON.stringify(x));
 const L=J(RE.longs('2027-01-01','2027-03-31'));assert.deepStrictEqual(L.map(x=>[x.nm,x.a,x.b,x.n]),[['元旦','2027-01-01','2027-01-03',3],['春節','2027-02-04','2027-02-10',7],['和平紀念日','2027-02-27','2027-03-01',3]]);
 const P=[['a','R1'],['b','R1'],['c','R2'],['d','R2'],['e','R3'],['f','R3']].map(([id,lv])=>({id,lv}));
 for(let k=0;k<30;k++){const g=RE.drawHalf(P);['a','c','e'].forEach((x,i)=>assert.notStrictEqual(g[x],g[['b','d','f'][i]],'同級別前後各半'));const h=RE.drawHalf(P.map(p=>p.id==='a'?Object.assign({fix:'b'},p):p));assert.strictEqual(h.a,'b');assert.strictEqual(Object.values(h).filter(x=>x==='a').length,3)}
 const s=J(RE.drawSlots(['a','b','c'],['x','y'],1,{a:'x'}));assert.strictEqual(s.a,'x');assert.deepStrictEqual(Object.values(s).sort(),['x','y'],'時段不夠時不會超過上限');
 // 過年：前段的人只值前段；ICU 先給抽到的人，缺再由資深的補
 const D=RE.days('2027-02',{tpl:Object.fromEntries(RE.TPL_KEYS.map(k=>[k,{icu:['U'],or:0}]))},{}).slice(0,12),ppl=['a','b','c','d'].map(id=>({id,icu:id==='c'?'b':true,or:false,w:1})).concat({id:'s',icu:'b',or:true,w:.5}),req={},prim={},lb={};
 for(let d=4;d<=10;d++){lb[d]='k';prim[d]=d<8?{a:1,b:1}:{c:1,d:1};(d<8?['c','d']:['a','b']).forEach(i=>(req[i]=req[i]||{})[d]='x')}
 const r=RE.solve({days:D,ppl,req,prim,lb,rules:{gap:2,soft:3},seed:3,restarts:6,iters:2000});assert.strictEqual(r.unfilled.length,0);for(let d=4;d<=10;d++)assert(prim[d][r.asg[d].icu.U]||r.asg[d].icu.U==='s');assert([4,5,6,7,8,9,10].filter(d=>r.asg[d].icu.U==='s').length<=1,'資深的只補缺');
 // 一般連假：一人盡量一天；上個月同一個連假值過、以前連假值多的人先休
 const D3=RE.days('2027-03',{tpl:Object.fromEntries(RE.TPL_KEYS.map(k=>[k,{icu:['U'],or:0}]))},{}).slice(0,1),q=x=>RE.solve(Object.assign({days:D3,ppl:['a','b'].map(id=>({id,icu:true,or:false,w:1})),rules:{gap:2,soft:2},lb:{1:'k'},seed:1,restarts:3,iters:200},x)).asg[1].icu.U;
 assert.strictEqual(q({lbp:{a:{k:1}}}),'b');assert.strictEqual(q({lh:{b:2}}),'a');
 assert(RE.check(D3,{1:{icu:{U:'a'},or:[]}},{ppl:[{id:'a',icu:true}],lb:{1:'k'},lbp:{a:{k:1}},rules:{}}).some(x=>/同一個連假值了 2 班/.test(x.msg)));
}
console.log('roster-test: 全部通過');
