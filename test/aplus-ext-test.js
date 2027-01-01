// 測試 A+ 交班小幫手（aplus-ext/core.js）的文字處理，以及 Code.gs 的 hoAppendOnly_。全部是假資料。
// 用法：node test/aplus-ext-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const H = require('../aplus-ext/core.js');

// 病歷號、標籤
const row = ['5099A\n王小明 70M\n00001234', 'HTN, DM', '# R\'t ureter stone', 'F', '11/28 R\'t URS', '11/28 W9.1 Hb12.0 Cr1.10', '12/1 06:00 lab'];
assert.strictEqual(H.mrnOf(row[0]), '00001234');
assert.strictEqual(H.mrnOf('5099A 王小明'), '');
assert.strictEqual(H.labelOf(row[0]), '5099A 王小明 70M');

// 問題：去掉原本 prompt 最後的「以下是病患的原始文字資料」，附上交班單目前內容
const q = H.question('你是住院醫師。\n- 以下是病患的原始文字資料： [請在此貼上 HIS 病歷、檢驗與醫囑文字]', row, new Date(2026, 11, 1));
assert.ok(!/請在此貼上/.test(q));
assert.ok(q.startsWith('你是住院醫師。'));
assert.ok(q.includes('今天是 12/1'));
assert.ok(q.includes('[Exam, lab]\n11/28 W9.1 Hb12.0 Cr1.10'));
assert.ok(!q.includes('00001234'), '問題不需要再帶病歷號（A+ 頁面自己有）');
assert.ok(H.question('', row).startsWith('你是泌尿外科住院醫師'), '沒設定時用預設 prompt');

// 解析 A+ 回覆：各種標題寫法、「無」略過、代碼區塊
const reply = [
  '```',
  '【Past history】',
  '無',
  '【Present illness】',
  '# R\'t ureter stone',
  '[Drain]',
  'F: 1200->900(300)',
  '**Treatment**',
  '- 11/29 Cefuroxime D2',
  'Exam, lab: 11/30 W7.2 Hb11.8 Cr0.95',
  '11/30 Urine culture: E. coli',
  '【Plan】',
  '12/2 拔F',
  '12/1 06:00 lab',
  '```'
].join('\n');
const p = H.parse(reply);
assert.deepStrictEqual(p[1], []);
assert.deepStrictEqual(p[2], ['# R\'t ureter stone']);
assert.deepStrictEqual(p[3], ['F: 1200->900(300)']);
assert.deepStrictEqual(p[4], ['11/29 Cefuroxime D2']);
assert.deepStrictEqual(p[5], ['11/30 W7.2 Hb11.8 Cr0.95', '11/30 Urine culture: E. coli']);
assert.deepStrictEqual(p[6], ['12/2 拔F', '12/1 06:00 lab']);
assert.deepStrictEqual(H.parse('沒有欄位標題的回覆'), {});

// 比對：交班單已經有的（忽略空白、全形）不再加
const m = H.merge('11/28 W9.1 Hb12.0 Cr1.10', ['11/28  W9.1 Hb12.0 Cr1.10', '11/30 W7.2', '11/30 W7.2', '１２/１ Ｋ4.0']);
assert.deepStrictEqual(m.add, ['11/30 W7.2', '１２/１ Ｋ4.0']);
assert.strictEqual(m.next, '11/28 W9.1 Hb12.0 Cr1.10\n11/30 W7.2\n１２/１ Ｋ4.0');
assert.strictEqual(H.merge('', ['a']).next, 'a');
assert.strictEqual(H.merge('a\n', []).next, 'a\n', '沒有新內容就原樣');
assert.strictEqual(H.merge('a\n\n', ['b']).next, 'a\nb');

// 寬鬆比對：換個寫法的重複也認得
const D = (old, l) => H.isDup(l, old.split('\n'));
assert.ok(D('12/1 W8.1 Hb10.2 Cr1.20 K4', '12/01 W 8.1, Hb 10.2, Cr 1.2'), '空白、逗號、12/01、1.20 都算一樣');
assert.ok(D('12/2 06:00 lab', '12/2 6:00 lab'));
assert.ok(D('HTN, DM, CKD', 'DM'), '共病列表裡已經有');
assert.ok(D('HTN, DM', '12/10 HTN, DM'), '前面多了今天日期、原本沒寫日期');
assert.ok(D('F: 1200->900(300)', 'F 1200 -> 900 (300)'));
assert.ok(!D('12/2 W8.1 Cr0.9', '12/2 Cr 1.2'), '同一天但數值不同＝新的');
assert.ok(!D('12/2 W 1.2 Cr 0.9', '12/2 Cr 1.2'), '數字對到別的項目不算');
assert.ok(!D('12/1 拔F', '12/3 拔F'), '日期不同＝新的');
assert.ok(!D('Cefuroxime D2', 'Cefuroxime D3'));
assert.ok(!D('12/1 W9 Hb11 Cr1.0', '12/1 W9 Hb11 Cr1.0 K3.2'), '多了新項目＝新的');
const m2 = H.merge('12/1 W8.1 Cr1.2', ['12/01 W 8.1 Cr 1.20', '12/2 Cr1.1', '12/2  Cr 1.1']);
assert.deepStrictEqual(m2.add, ['12/2 Cr1.1']); assert.strictEqual(m2.dup, 2);

// 整理 A+ 的寫法：Drain 不寫日期、不加冒號，Foley 不寫最近一班；藥物不寫日期，手術保留日期
assert.strictEqual(H.tidy(3, '12/3 F: 1200->900(300)'), 'F 1200->900');
assert.strictEqual(H.tidy(3, 'Foley：800->600'), 'Foley 800->600');
assert.strictEqual(H.tidy(3, '12/3 c: 300->150(40)'), 'c 300->150(40)', 'CWV 保留最近一班');
assert.strictEqual(H.tidy(3, 'p(R): 550->200(50)'), 'p(R) 550->200(50)', 'Pigtail 保留最近一班');
assert.strictEqual(H.tidy(3, 'P(L) 400->350(80)'), 'P(L) 400->350(80)', 'PCN 保留最近一班');
assert.ok(/Foley 以外的管路一定在最後加\(最近一班的量\)/.test(H.question('', [], new Date(), false)), '輸出規定：Foley 以外都寫最近一班');
assert.strictEqual(H.tidy(3, 'P(L) 400->350'), 'P(L) 400->350');
assert.strictEqual(H.tidy(3, '12/3 拔F'), '拔F');
assert.strictEqual(H.tidy(4, '12/3 Cefuroxime D3'), 'Cefuroxime D3');
assert.strictEqual(H.tidy(4, '12/3 Hold Plavix'), 'Hold Plavix');
assert.strictEqual(H.tidy(4, "12/3 R't URS-SM"), "12/3 R't URS-SM", '手術保留日期');
assert.strictEqual(H.tidy(5, '12/3 Cr1.1'), '12/3 Cr1.1', '其他欄不動');
assert.ok(H.question('', row).includes('Drain 與藥物不寫日期'), '輸出規定一定附上（就算 prompt 被改過）');
assert.ok(H.suggest(['', '', '', 'F: 1200->900(300)', '', '', ''], '【Drain】\n12/2 F 1200->900').dup === 1, '交班單舊寫法有冒號也認得是重複');

// 建議：只列有新內容的欄位
const s = H.suggest(row, reply);
assert.deepStrictEqual(s.cols.map(c => c.j), [3, 4, 5, 6]);
assert.deepStrictEqual(s.cols.find(c => c.j === 6).add, ['12/2 拔F']);
assert.strictEqual(s.dup, 2, 'Present illness 與 12/1 06:00 lab 交班單已有');

// 寫回：只動勾選的欄位，第 0 欄不動
const next = H.apply(row, { 3: 'F: 1200->900(300)', 6: '12/2 拔F\n12/1 06:00 lab', 0: '不該寫入' });
assert.strictEqual(next[0], row[0]);
assert.strictEqual(next[3], 'F\nF: 1200->900(300)');
assert.strictEqual(next[6], '12/1 06:00 lab\n12/2 拔F');
assert.strictEqual(next[5], row[5]);
assert.strictEqual(next.length, 7);

// Code.gs：只是加新行時改用 appendParagraph（保留原本格式）
const gs = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const src = gs.split('\n').find(l => l.startsWith('function hoAppendOnly_('));
assert.ok(src, '找不到 hoAppendOnly_');
const ctx = {}; vm.createContext(ctx); vm.runInContext(src + '\nthis.f=hoAppendOnly_;', ctx);
assert.deepStrictEqual(Array.from(ctx.f('a\nb', 'a\nb\nc\nd')), ['c', 'd']);
assert.deepStrictEqual(Array.from(ctx.f('', 'c\nd')), ['c', 'd'], '空格子整格都是新行');
assert.deepStrictEqual(Array.from(ctx.f('a\n', 'a\nc')), ['c'], '舊文字最後有空行也算只加在最後');
assert.strictEqual(ctx.f('ab', 'a\nc'), null);
assert.strictEqual(ctx.f('a', 'ab'), null);

// Code.gs：hoAddLines_ 新行加在最後、A+ 建議標黃底
{
  const L = gs.split('\n'), i = L.findIndex(l => l.startsWith('function hoAddLines_('));
  let src2 = ''; for (let k = i; k < L.length; k++) { src2 += L[k] + '\n'; if (/(\}\)\}|return out\})\s*$/.test(L[k])) break; }
  const mkP = (t, cell) => { const p = { t, bg: [], getType: () => 'P', asParagraph: () => p, getText: () => p.t, setText(v) { p.t = v; return p; },
    editAsText: () => ({ setBackgroundColor: (a, b, c) => p.bg.push([a, b, c]) }) }; return p; };
  const mkC = t => { const c = { ps: [] }; t.split('\n').forEach(x => c.ps.push(mkP(x))); Object.assign(c, { getNumChildren: () => c.ps.length, getChild: k => c.ps[k], appendParagraph: v => { const p = mkP(v); c.ps.push(p); return p; } }); return c; };
  const c2 = { DocumentApp: { ElementType: { PARAGRAPH: 'P' } } }; vm.createContext(c2); vm.runInContext("const HO_HL='#fff2a8';" + src2 + 'this.f=hoAddLines_;', c2);
  let c = mkC(''); c2.f(c, ['x', 'yy'], true);
  assert.deepStrictEqual(c.ps.map(p => p.t), ['x', 'yy'], '空格子先填第一段');
  assert.deepStrictEqual(c.ps[1].bg, [[0, 1, '#fff2a8']]);
  c = mkC('a\n'); c2.f(c, ['b'], false);
  assert.deepStrictEqual(c.ps.map(p => p.t), ['a', 'b']); assert.deepStrictEqual(c.ps[1].bg, [[0, 0, null]], '直接寫入不標黃');
  c = mkC('a'); c2.f(c, ['b'], true); assert.deepStrictEqual(c.ps.map(p => p.t), ['a', 'b']);
  // 天數更新：同一種藥的舊行只改天數、刪掉新行；黃底的舊行、天數沒比較新的不動
  const fsrc = n => { const j = L.findIndex(l => l.startsWith('function ' + n + '(')); let o = ''; for (let k = j; k < L.length; k++) { o += L[k] + '\n'; if (k > j && /^\S/.test(L[k + 1] || 'x')) break; } return o; };
  const mkQ = (t, hl) => { const q = { t, hl, getType: () => 'P', asParagraph: () => q, getText: () => q.t,
    editAsText: () => ({ insertText(at, v) { q.t = q.t.slice(0, at) + v + q.t.slice(at); }, deleteText(a, b) { q.t = q.t.slice(0, a) + q.t.slice(b + 1); } }) }; return q; };
  const mkD = rows => { const c = { ps: rows.map(r => mkQ(r[0], r[1])) }; c.ps.forEach(q => { q.removeFromParent = () => c.ps.splice(c.ps.indexOf(q), 1); });
    Object.assign(c, { getNumChildren: () => c.ps.length, getChild: k => c.ps[k], getChildIndex: q => c.ps.indexOf(q) }); return c; };
  const c3 = { DocumentApp: { ElementType: { PARAGRAPH: 'P' } } }; vm.createContext(c3);
  vm.runInContext(fsrc('hoPara_') + 'function hoIsHl_(p){return !!p.hl}\n' + fsrc('hoDayKey_') + fsrc('hoDayMerge_') + 'this.m=hoDayMerge_;this.k=hoDayKey_;', c3);
  assert.strictEqual(c3.k('11/30 Cefuroxime D1'), c3.k('Cefuroxime  D12'), '日期、空白不影響');
  assert.strictEqual(c3.k('Lasix 20mg'), '');
  let d = mkD([['12/1 RIRS'], ['11/30 Cefuroxime D1'], ['Cefuroxime D5']]);
  assert.strictEqual(c3.m(d, d.ps[2]), true); assert.deepStrictEqual(d.ps.map(q => q.t), ['12/1 RIRS', '11/30 Cefuroxime D5'], '改舊行天數');
  d = mkD([['Cefuroxime D9'], ['Cefuroxime D10']]); c3.m(d, d.ps[1]); assert.deepStrictEqual(d.ps.map(q => q.t), ['Cefuroxime D10'], '位數變多');
  d = mkD([['Cefuroxime D5'], ['Cefuroxime D3']]); assert.strictEqual(c3.m(d, d.ps[1]), false, '天數沒比較新不合併');
  d = mkD([['Cefuroxime D3', 1], ['Cefuroxime D5']]); assert.strictEqual(c3.m(d, d.ps[1]), false, '黃底的舊行不動');
  d = mkD([['Ceftriaxone D3'], ['Cefuroxime D5']]); assert.strictEqual(c3.m(d, d.ps[1]), false, '不同藥不合併');
  const hd = fs.readFileSync(path.join(__dirname, '..', 'HandoffDoc.gs'), 'utf8');
  assert.ok(/hdDayMerge_\(cell, p\)/.test(hd) && /function hdDayKey_/.test(hd), '交班單側邊欄接受時也合併天數');
  // 補 op finding：接在原本只寫術式的那一行後面
  const c4 = { DocumentApp: { ElementType: { PARAGRAPH: 'P' } } }; vm.createContext(c4);
  vm.runInContext(fsrc('hoPara_') + 'function hoIsHl_(p){return !!p.hl}\n' + fsrc('hoOpNorm_') + fsrc('hoOpMerge_') + 'this.m=hoOpMerge_;', c4);
  d = mkD([['12/1 TURP'], ['Cefazolin D2'], ['12/1 TURP: specimen 35g, Foley 22Fr balloon 30cc, blood loss 100cc']]);
  assert.strictEqual(c4.m(d, d.ps[2]), true); assert.deepStrictEqual(d.ps.map(q => q.t), ['12/1 TURP: specimen 35g, Foley 22Fr balloon 30cc, blood loss 100cc', 'Cefazolin D2'], 'op finding 接在原本那行');
  d = mkD([['12/1  turp '], ['12/1 TURP：specimen 20g']]); c4.m(d, d.ps[1]); assert.deepStrictEqual(d.ps.map(q => q.t), ['12/1  turp: specimen 20g '], '空白大小寫、全形冒號');
  d = mkD([['12/1 TURP', 1], ['12/1 TURP: specimen 35g']]); assert.strictEqual(c4.m(d, d.ps[1]), false, '黃底的舊行不動');
  d = mkD([['12/2 TURP'], ['12/1 TURP: specimen 35g']]); assert.strictEqual(c4.m(d, d.ps[1]), false, '不同日期不合併');
  d = mkD([['12/1 TURP: specimen 30g'], ['12/1 TURP: specimen 35g']]); assert.strictEqual(c4.m(d, d.ps[1]), false, '已經有 op finding 不合併');
  assert.ok(/hoDayMerge_\(cell,p\)\|\|hoOpMerge_\(cell,p\)\}else/.test(gs) && /ps\.slice\(\)\.reverse\(\)\.forEach\(p=>hoDayMerge_\(cell,p\)\|\|hoOpMerge_\(cell,p\)\)/.test(gs), '接受與直接寫入都合併 op finding');
  const c5 = { }; vm.createContext(c5);
  const hsrc = n => { const j = hd.indexOf('function ' + n + '('); return hd.slice(j, hd.indexOf('\n}\n', j) + 3); };
  vm.runInContext('function hdPara_(e){return e}\nfunction hdIsHl_(p){return !!p.hl}\n' + hsrc('hdOpNorm_') + hsrc('hdOpMerge_') + 'this.m=hdOpMerge_;', c5);
  d = mkD([['12/1 TURP'], ['12/1 TURP: specimen 35g']]); assert.strictEqual(c5.m(d, d.ps[1]), true); assert.deepStrictEqual(d.ps.map(q => q.t), ['12/1 TURP: specimen 35g'], '側邊欄也接在原本那行');
  assert.ok(/hdDayMerge_\(cell, p\) \|\| hdOpMerge_\(cell, p\)/.test(hd), '側邊欄接受時合併 op finding');
}
// core：天數更新的比對
assert.strictEqual(H.opOld('12/1 TURP: specimen 35g', ['HTN', '12/1 TURP']), '12/1 TURP');
assert.strictEqual(H.opOld('12/1 TURP: specimen 35g', ['12/1 TURP: specimen 30g']), '');
assert.strictEqual(H.tidy(4, '12/1 TURP: specimen 35g, blood loss 100cc'), '12/1 TURP: specimen 35g, blood loss 100cc', '手術 op finding 有 g、cc 也保留日期');
assert.strictEqual(H.tidy(4, '12/2 Lasix 20mg IV Q12H'), 'Lasix 20mg IV Q12H');
assert.ok(/specimen 幾 g/.test(H.DEFAULT_PROMPT) && /balloon/.test(H.DEFAULT_PROMPT) && /blood loss 寫幾 cc/.test(H.DEFAULT_PROMPT), 'prompt 要寫 op finding');
assert.ok(/op finding/.test(H.question('', ['', '', '', '', '', '', ''], new Date(), false)), '輸出規定也提醒 op finding');
assert.strictEqual(H.dayOld('Cefuroxime D5', ['12/1 RIRS', '11/30 Cefuroxime D1']), '11/30 Cefuroxime D1');
assert.deepStrictEqual(H.merge('Cefuroxime D3', ['Cefuroxime D3', 'Cefuroxime D2']).add, [], '天數沒比較新算重複');
assert.deepStrictEqual(H.merge('', ['Cefazolin D1', 'Cefazolin D2']).add, ['Cefazolin D2'], '同一種藥只留最新天數');

// 黃底（還沒接受／拒絕的 A+ 建議）：整理、比對都不算它；寫入時同一欄的舊黃底換成這次的，不會一輪一輪疊上去
{
  const r7 = ['6001\n測試庚 60M\n00009999', 'HTN', '# 測試', 'F\nF: 900->600(200)', '12/1 Cefazolin D3\nCefazolin D4', '12/1 Cr1.0', '12/3 lab\n12/4 拔F\n12/5 MBD'];
  const hl = [{ j: 3, i: 1, text: 'F: 900->600(200)' }, { j: 4, i: 1, text: 'Cefazolin D4' }, { j: 6, i: 1, text: '12/4 拔F' }, { j: 6, i: 2, text: '12/5 MBD' }];
  assert.deepStrictEqual(H.strip(r7, hl), ['6001\n測試庚 60M\n00009999', 'HTN', '# 測試', 'F', '12/1 Cefazolin D3', '12/1 Cr1.0', '12/3 lab']);
  assert.strictEqual(H.strip(r7, [{ j: 6, i: 9, text: '12/5 MBD' }])[6], '12/3 lab\n12/4 拔F', '位置對不上就照文字找');
  assert.strictEqual(H.strip(r7, [{ j: 6, i: 2, text: '被改過' }])[6], r7[6], '文字對不上的不算黃底');
  assert.ok(!H.question('', H.strip(r7, hl)).split('<<<')[1].includes('MBD'), '問 A+ 時不帶還沒確認的黃底建議');
  // A+ 這輪換個寫法：不算重複，但會取代舊黃底
  const sg = H.suggest(r7, '【Drain】\nF 600->400\n【Treatment】\nCefazolin D5\n【Plan】\n12/4 拔 Foley\n12/6 MBD', hl);
  assert.deepStrictEqual(sg.cols.map(c => [c.j, c.add]), [[3, ['F 600->400']], [4, ['Cefazolin D5']], [6, ['12/4 拔 Foley', '12/6 MBD']]]);
  const p = H.plan(r7, hl, { 3: 'F 600->400', 6: '12/4 拔 Foley\n12/6 MBD' });
  assert.deepStrictEqual(p.add, { 3: ['F 600->400'], 6: ['12/4 拔 Foley', '12/6 MBD'] });
  assert.deepStrictEqual(p.drop.map(h => h.text), ['F: 900->600(200)', '12/4 拔F', '12/5 MBD'], '只換掉要寫的欄位的舊黃底，Treatment 的黃底留著');
  assert.strictEqual(p.n, 3);
  // 這輪和舊黃底一字不差：舊的留著、不再加一次
  const same = H.plan(r7, hl, { 6: '12/4 拔F\n12/6 MBD' });
  assert.deepStrictEqual(same.add, { 6: ['12/6 MBD'] });
  assert.deepStrictEqual(same.drop.map(h => h.text), ['12/5 MBD']);
  assert.deepStrictEqual(H.plan(r7, hl, { 6: '12/3 lab' }), { drop: [], add: {}, n: 0 }, '確定的內容已經有：什麼都不用寫');
  assert.deepStrictEqual(H.plan(r7, [], { 6: '12/6 MBD' }).drop, [], '沒有黃底就只加新行');
  // 換個欄位再寫一次（夠長的才算），條列編號也認得
  const cross = H.suggest(['', '', '', '', '12/2 R\'t URS with DJ insertion', '', ''], '【Plan】\n1. 12/2 R\'t URS with DJ insertion\n2) 12/5 KUB\n【Exam, lab】\n12/2 URS');
  assert.deepStrictEqual(cross.cols.map(c => [c.j, c.add]), [[5, ['12/2 URS']], [6, ['12/5 KUB']]], '別欄已有的長句不再寫；短句照寫');
  assert.deepStrictEqual(H.parse('【Plan】\n1. 12/5 KUB\n2、 f/u PSA')[6], ['12/5 KUB', 'f/u PSA']);
}

// 記住刪掉／拒絕過的內容：下一輪 A+ 再寫到就不提
{
  const t0 = Date.UTC(2026, 11, 18);
  const r1 = ['6001\n測試庚 60M\n00009999', 'HTN', '# 測試', 'F', '12/1 Cefazolin D3', '12/17 CXR: no active lung lesion\n12/17 W9 Hb12', '12/18 lab\n12/18 拔F'];
  let m = H.remember(undefined, r1, t0);
  assert.ok(m.changed && !m.n && !m.mem.gone.length, '第一次只記下目前的樣子');
  assert.deepStrictEqual(m.mem.snap[5], ['12/17 CXR: no active lung lesion', '12/17 W9 Hb12']);
  assert.ok(!H.remember(m.mem, r1, t0 + 1).changed, '沒變就不用存');
  // Tim 看過刪掉 CXR、拒絕「拔F」黃底；天數改成 D4（換一行字）
  const r2 = r1.slice(); r2[5] = '12/17 W9 Hb12'; r2[6] = '12/18 lab'; r2[4] = '12/1 Cefazolin D4';
  m = H.remember(m.mem, r2, t0 + 3600e3);
  assert.deepStrictEqual(m.mem.gone.map(g => [g.j, g.t]), [[4, '12/1 Cefazolin D3'], [5, '12/17 CXR: no active lung lesion'], [6, '12/18 拔F']]);
  const gone = m.mem.gone;
  const sg = H.suggest(r2, '【Treatment】\nCefazolin D3\nCefazolin D5\n【Exam, lab】\n12/17 CXR: No active lung lesion.\n12/18 W8 Hb11\n【Plan】\n12/18 拔F\n12/19 KUB', [], gone);
  assert.deepStrictEqual(sg.cols.map(c => [c.j, c.add]), [[4, ['Cefazolin D5']], [5, ['12/18 W8 Hb11']], [6, ['12/19 KUB']]], '刪掉的 CXR、拒絕的拔F 不再提；新的天數、新資料照提');
  assert.strictEqual(sg.gone, 2);
  assert.ok(H.question('', r2, new Date(t0), false, gone).includes('[Exam, lab] 12/17 CXR: no active lung lesion'), '問 A+ 時說哪些已經刪掉');
  assert.ok(!H.question('', r2, new Date(t0)).includes('已經刪掉'), '沒有刪掉的就不加');
  assert.ok(H.wasGone('12/17 CXR: no active lung lesion', 6, gone), '換到別欄的長句也算');
  // 自己換掉的舊黃底不算被刪；又寫回去的從 gone 拿掉；30 天後忘記
  const r3 = r2.slice(); r3[6] = '12/18 lab\n12/19 KUB';
  m = H.remember(m.mem, r3, t0 + 7200e3);
  const dropped = H.noteDrop(m.mem, [{ j: 6, i: 1, text: '12/19 KUB' }]);
  const r4 = r2.slice(); r4[6] = '12/18 lab\n12/19 KUB f/u';
  assert.ok(!H.remember(dropped, r4, t0 + 9000e3).mem.gone.some(g => g.t === '12/19 KUB'), 'noteDrop 過的不記成刪掉');
  assert.ok(H.remember(m.mem, r4, t0 + 9000e3).mem.gone.some(g => g.t === '12/19 KUB'), '沒 noteDrop 就記成刪掉');
  const back = r2.slice(); back[5] = r1[5];
  assert.ok(!H.remember(m.mem, back, t0 + 9000e3).mem.gone.some(g => /CXR/.test(g.t)), '又寫回去就不算刪掉');
  assert.strictEqual(H.remember(m.mem, r3, t0 + 31 * 864e5).mem.gone.length, 0, '30 天後忘記');
}
assert.strictEqual(H.tidy(4, '12/2 Lasix 20mg IV Q12H'), 'Lasix 20mg IV Q12H', '有劑量的藥物去日期');
assert.strictEqual(H.tidy(4, "12/3 R't RIRS"), "12/3 R't RIRS", '手術保留日期');
assert.ok(/預防性抗生素/.test(H.question('', [], new Date())) && /removed/.test(H.question('自訂', [], new Date())), '自訂 prompt 也帶新規則');
// 住院狀態、警示、惡性病理（不寫進交班單格子，給入出院提醒、培養對照、癌症討論會用）
{
  const q = H.question('自訂', [], new Date());
  assert.ok(['【Status】', '【Alert】', '【Pathology】'].every(s => q.includes(s)) && /藥物敏感性/.test(H.DEFAULT_PROMPT), '問題帶 3 個新欄位');
  const sg = H.suggest(['', '', '', '', '', '', 'old plan'], '【Plan】\n12/4 06:00 lab\n【Status】\n住院中 6002 測試乙 65M\n【Alert】\nUrine cx E. coli 對 Cefazolin R\n- 無\n【Pathology】\n12/2 Prostate bx: Adenocarcinoma GS 4+3');
  assert.deepStrictEqual(sg.cols.map(c => c.j), [6], '新欄位不寫進格子');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sg.status)), { adm: { bed: '6002', name: '測試乙 65M' } });
  assert.deepStrictEqual(Array.from(sg.alerts), ['Urine cx E. coli 對 Cefazolin R']);
  assert.deepStrictEqual(Array.from(sg.path), ['12/2 Prostate bx: Adenocarcinoma GS 4+3']);
  const em = H.suggest([], '【Plan】\n無\n【Status】\n無\n【Alert】\n無\n【Pathology】\n無');
  assert.ok(!em.status && !em.alerts.length && !em.path.length, '寫「無」就沒有');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(H.status(['已出院 12/3']))), { dc: '12/3' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(H.status(['已出院']))), { dc: '' });
  assert.strictEqual(H.status(['住院中 A12-3 測試 80F']).adm.bed, 'A12-3', '床號可以有英文');
  assert.strictEqual(H.status(['住院中 測試 80F']).adm.bed, '', '80F 不是床號');
  assert.strictEqual(H.ymdOf('12/30', new Date(2027, 0, 3)), '2026-12-30', '跨年');
  assert.strictEqual(H.ymdOf('1/2', new Date(2027, 0, 3)), '2027-01-02');
  assert.strictEqual(H.ymdOf('', new Date(2027, 0, 3)), '2027-01-03', '沒日期＝今天');
}
// 新入院完整交班：full 時才附上，改過 prompt 也有
assert.ok(H.question('自訂', [], new Date(), true).includes(H.FULL) && !H.question('自訂', [], new Date()).includes('完整的初次交班'));
assert.ok(/Present illness：第一行 # 主診斷/.test(H.FULL) && /入院抽血/.test(H.FULL) && /已經有內容的欄位（可能是事先準備好的）不要重寫/.test(H.FULL));
assert.strictEqual(H.isBlank(['6001\n測試', '', ' ', '', '', '', '']), true); assert.strictEqual(H.isBlank(['x', 'HTN, DM', '# BPH s/p TURP 12/1', '', '', '', '']), false);
assert.deepStrictEqual(H.ptInfo('6001C\t測試甲\t59\t2\t男\t10000031\n6002 測試乙 62 11 女 10000032\n10000033\n1151228 10000034'), { 10000031: { bed: '6001C', name: '測試甲', age: '59', sex: 'M', cell: '6001C\n測試甲 59M\n10000031' }, 10000032: { bed: '6002', name: '測試乙', age: '62', sex: 'F', cell: '6002\n測試乙 62F\n10000032' } }, '貼病人清單：床號、姓名、年齡性別；只有病歷號或入院日的不算');
assert.deepStrictEqual(H.mrns('1151228 10000021\n10000022,10000021；A10000003 123456789'), ['10000021', '10000022', '10000003'], '一次貼多位病歷號：8 碼、不重複，7 碼入院日與 9 碼不算');
assert.ok(/data-full=/.test(fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'content.js'), 'utf8')), '面板每位病人有「新入院：寫完整交班」');
assert.ok(/會診/.test(H.question('自訂', [], new Date())) && /M\/D 會 科別/.test(H.DEFAULT_PROMPT), '會診寫在 Plan');

// manifest 指到的檔案都存在
const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'manifest.json'), 'utf8'));
[man.background.service_worker, ...man.content_scripts.flatMap(c => c.js), ...Object.values(man.icons)].forEach(f =>
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'aplus-ext', f)), 'manifest 缺檔：' + f));

// 定時：時間解析與下一次時間
assert.deepStrictEqual(H.parseTimes('6:30, 13:00，0630 25:00 abc 7.05'), ['06:30', '07:05', '13:00']);
assert.deepStrictEqual(H.parseTimes(''), []);
assert.strictEqual(new Date(H.nextAt('06:30', new Date(2026, 11, 1, 7, 0))).getDate(), 2, '過了就是明天');
assert.strictEqual(new Date(H.nextAt('06:30', new Date(2026, 11, 1, 5, 0))).getHours(), 6);

// 自動更新：update.ps1 只能有 ASCII（Windows PowerShell 5.1）、.bat 要 CRLF；額外檔案都存在，下載頁 ZIP 也有包
const EXT = path.join(__dirname, '..', 'aplus-ext');
const ps1 = fs.readFileSync(path.join(EXT, 'update.ps1'), 'utf8');
assert.ok(!/[^\x00-\x7F]/.test(ps1), 'update.ps1 只能有 ASCII');
assert.ok(/\r\n/.test(fs.readFileSync(path.join(EXT, 'install-auto-update.bat'), 'latin1')), '.bat 要 CRLF');
// Windows 7 只有 PowerShell 2.0：不能用 3.0 以後才有的指令
const ps1code = ps1.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
for (const bad of ['Invoke-WebRequest', 'Invoke-RestMethod', 'ConvertFrom-Json', '-Raw', '$PSScriptRoot']) assert.ok(!ps1code.includes(bad), 'update.ps1 不能用 ' + bad);
{ // update.ps1 用正規式從 manifest 抓檔名，要抓到 manifest 用到的每個檔
  const mt = fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8');
  const got = new Set([...mt.matchAll(/"([A-Za-z0-9_.-]+\.(js|png))"/g)].map(m => m[1]));
  const need = [man.background.service_worker, ...man.content_scripts.flatMap(c => c.js), ...Object.values(man.icons)];
  need.forEach(f => assert.ok(got.has(f), 'update.ps1 抓不到 ' + f));
  got.forEach(f => assert.ok(fs.existsSync(path.join(EXT, f)), 'update.ps1 會下載不存在的檔 ' + f));
}
const extras = (ps1.match(/\$extras = @\(([^)]*)\)/) || [])[1].match(/'([^']+)'/g).map(x => decodeURIComponent(x.slice(1, -1)));
assert.deepStrictEqual(extras, ['安裝說明.md', 'update.ps1', 'install-auto-update.bat']);
const ahtml = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
extras.forEach(f => { assert.ok(fs.existsSync(path.join(EXT, f)), '缺檔：' + f); assert.ok(ahtml.includes("'" + f + "'"), '下載頁 ZIP 沒包：' + f); });

// aplus.html 的 ZIP 產生器（一鍵下載外掛）：CRC32 標準值、ZIP 結構
const ah = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
// 舊版 Chrome（≤110）沒有 world:'MAIN'：page.js 在外掛環境要改插 <script>，在頁面環境照常跑
{
  const psrc = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'page.js'), 'utf8');
  const mk = (withChrome) => {
    const added = [];
    const el = { appendChild: n => added.push(n) };
    const win = { addEventListener() {}, postMessage() {} };
    const ctx = { window: win, added, setTimeout, URL: { createObjectURL: () => 'blob:x' }, Blob: function () {}, Worker: function () { this.postMessage = () => {}; },
      document: { head: el, documentElement: el, getElementById: () => null, createElement: t => ({ tag: t }), querySelector: () => null, addEventListener() {} } };
    if (withChrome) ctx.chrome = { runtime: { id: 'abc', getURL: f => 'chrome-extension://abc/' + f } };
    ctx.window = Object.assign(win, ctx); vm.createContext(ctx); vm.runInContext(psrc, ctx);
    return ctx;
  };
  const iso = mk(true);
  assert.strictEqual(iso.added.length, 1, '外掛環境要插一個 <script>');
  assert.strictEqual(iso.added[0].src, 'chrome-extension://abc/page.js');
  assert.ok(!iso.window.__hoxPage, '外掛環境不該自己跑');
  const main = mk(false);
  assert.strictEqual(main.added.length, 0);
  assert.strictEqual(main.window.__hoxPage, 1, '頁面環境照常跑');
  const war = (man.web_accessible_resources || []).flatMap(w => w.resources);
  assert.ok(war.includes('page.js'), 'page.js 要列在 web_accessible_resources');
}
const zsrc = ah.slice(ah.indexOf('/* ==ZIP=='), ah.indexOf('/* ==/ZIP== */'));
assert.ok(zsrc.length > 500, '找不到 ZIP 區段');
const zctx = { TextEncoder, Blob, Uint8Array, Uint32Array, DataView, ArrayBuffer, Date }; vm.createContext(zctx);
vm.runInContext(zsrc + '\nthis.ZIP=ZIP;', zctx);
assert.strictEqual(zctx.ZIP.crc(new TextEncoder().encode('123456789')), 0xCBF43926);
// 書籤版：bookmarklet.js 帶 __hoxBM 標記（下載頁 loader 靠它確認抓到對的檔）、content.js 認得書籤模式
const bmSrc = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'bookmarklet.js'), 'utf8');
assert.ok(bmSrc.indexOf('__hoxBM') > 0, 'bookmarklet.js 要有 __hoxBM');
assert.ok(/sessionStorage/.test(bmSrc) && !/localStorage/.test(bmSrc), '書籤版登入只存 sessionStorage');
new Function(bmSrc);
assert.ok(/window\.__hoxBM/.test(fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'content.js'), 'utf8')), 'content.js 要認得書籤模式');
const ldm = ah.match(/const hoxLoaderSrc=(.*);\nconst hoxHref/);
assert.ok(ldm, '找不到書籤 loader');
const ldr = new Function('HOX_SRC', 'return ' + ldm[1])(['https://x/']);
new Function(ldr);
assert.ok(ldr.includes("'bookmarklet.js?t='") && ldr.includes("indexOf('__hoxBM')"), 'loader 抓 bookmarklet.js 並檢查標記');
assert.ok(ldr.includes('連不到程式來源'), 'loader 中文提示解碼正確');
// 快速登入：面板只收 GitHub Pages 送來的登入碼；下載頁只送給院內網域（不能用 '*'）
{
  const cs = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'content.js'), 'utf8');
  assert.ok(/e\.origin !== QORIGIN/.test(cs) && /QORIGIN = 'https:\/\/ttimcom-hue\.github\.io'/.test(cs), '快速登入要檢查來源');
  assert.ok(/HOXQ_ORIGINS=\['https:\/\/intranet\.chimei\.org\.tw','http:\/\/intranet\.chimei\.org\.tw'\]/.test(ah) && !/postMessage\([^)]*'\*'/.test(ah), '登入碼只送院內網域');
  assert.ok(/id="qok"/.test(ah), '要按「允許」才送');
}
// 交班單側邊欄做的書籤（HandoffDoc.gs 的 hdBmHref_）和下載頁用同一個載入程式
{
  const hdg = fs.readFileSync(path.join(__dirname, '..', 'HandoffDoc.gs'), 'utf8');
  const a = ah.match(/const hoxLoaderSrc='\(function\(\)\{var S='\+JSON\.stringify\(HOX_SRC\)\+"(.*?)";\n/);
  const b = hdg.match(/';var S=' \+ JSON\.stringify\(HD_HOX_SRC\) \+ (".*?");\n/);
  assert.ok(a && b && JSON.parse(b[1]) === a[1], '兩邊書籤載入程式要一樣');
  assert.ok(hdg.includes(JSON.stringify(['https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/aplus-ext/', 'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/aplus-ext/', 'https://ttimcom-hue.github.io/Uro-OR/aplus-ext/']).replace(/","/g, "', '").replace(/^\["/, "['").replace(/"\]$/, "']")), '來源一樣');
  const bm = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'bookmarklet.js'), 'utf8'), cs = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'content.js'), 'utf8');
  assert.ok(/window\.__hoxTok = null/.test(bm) && /tk\.exp > Date\.now\(\)/.test(bm), '書籤版收交班單書籤的登入憑證、過期不用');
  assert.ok(/if \(BM \|\| !a/.test(cs), '書籤版不續期（不然會登出書籤的憑證）');
}
(async () => {
  const buf = Buffer.from(await zctx.ZIP.build([{ name: 'aplus-ext/a.txt', data: new TextEncoder().encode('hi') }, { name: 'aplus-ext/安裝說明.md', data: new TextEncoder().encode('說明') }]).arrayBuffer());
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50);
  const e = buf.length - 22;
  assert.strictEqual(buf.readUInt32LE(e), 0x06054b50);
  assert.strictEqual(buf.readUInt16LE(e + 10), 2);
  assert.strictEqual(buf.readUInt32LE(buf.readUInt32LE(e + 16)), 0x02014b50, '中央目錄位置正確');
  assert.ok(buf.includes(Buffer.from('aplus-ext/安裝說明.md')), 'UTF-8 檔名');
  // 病歷寫作：Progress note 與 Discharge note prompt 與段落解析
  assert.ok(H.NOTE_PROMPTS.progress.includes('SOAP') && H.NOTE_PROMPTS.discharge.includes('Final diagnosis'));
  const pn = H.parseNote('progress', '**S**\nNo fever.\n**O:**\nChest: clear\nI/O: +100, Urine 1500\nWBC 8500; Hb 12.1\nA:\nPost-op day 1\n【P】\nKeep antibiotics');
  assert.deepStrictEqual(pn.map(x => [x.key, x.text]), [
    ['S', 'No fever.'],
    ['O', 'Chest: clear\nI/O: +100, Urine 1500\nWBC 8500; Hb 12.1'],
    ['A', 'Post-op day 1'],
    ['P', 'Keep antibiotics']
  ]);
  const dn = H.parseNote('discharge', '**1. Final diagnosis**\n- Right ureteral stone\n**2. Discharge condition**\n- Surgical wound: clean\n- Catheters: None\n**3. Admission course**\nAfter admission, URSL was done. Under relatively stable condition, the patient was discharged with OPD follow-up.');
  assert.deepStrictEqual(dn.map(x => [x.key, x.text]), [
    ['dx', '- Right ureteral stone'],
    ['cond', '- Surgical wound: clean\n- Catheters: None'],
    ['course', 'After admission, URSL was done. Under relatively stable condition, the patient was discharged with OPD follow-up.']
  ]);
  console.log('aplus-ext 測試通過');
})().catch(e => { console.error(e); process.exit(1); });
