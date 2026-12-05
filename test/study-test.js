// 測試泌尿專科讀書系統（Study.gs）：Leitner 排程、今日題目、連續天數、試算表欄位對應、API（假的試算表）。全部是假資料、不連網。
// 用法：node test/study-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const plain = x => JSON.parse(JSON.stringify(x));

const { makeEnv } = require('./study-env.js');
const S = makeEnv();

// ---------- 排程 ----------
t('答對升盒、答錯歸 1、盒號上限 6', () => {
  let s = S.studyNext_(null, true, '2026-12-03');
  assert.deepStrictEqual(plain(s), { box: 1, next: '2026-12-04', n: 1, ok: 1 });
  s = S.studyNext_(s, true, '2026-12-04');
  assert.strictEqual(s.box, 2); assert.strictEqual(s.next, '2026-12-07');
  s = S.studyNext_({ box: 5, n: 9, ok: 8 }, true, '2026-12-31');
  assert.strictEqual(s.box, 6); assert.strictEqual(s.next, '2027-03-01', '60 天、跨年');
  s = S.studyNext_({ box: 6, n: 10, ok: 9 }, true, '2026-12-03');
  assert.strictEqual(s.box, 6, '最多 6');
  s = S.studyNext_({ box: 4, n: 3, ok: 3 }, false, '2026-12-03');
  assert.deepStrictEqual(plain(s), { box: 1, next: '2026-12-04', n: 4, ok: 3 });
  assert.deepStrictEqual(Array.from(S.STUDY_BOX_DAYS), [0, 1, 3, 7, 14, 30, 60]);
});

t('日期：Date 物件、斜線格式、跨月', () => {
  assert.strictEqual(S.studyD_(new Date('2026-12-03T16:30:00Z')), '2026-12-04', 'Date 以台灣時間算');
  assert.strictEqual(S.studyD_('2026/1/5'), '2026-01-05');
  assert.strictEqual(S.studyAddDays_('2026-02-27', 3), '2026-03-02');
  assert.strictEqual(S.studyDiff_('2026-12-03', '2028-08-01'), 607);
});

const q = (id, o) => Object.assign({ id, type: 'mcq', ch: 130, chName: '', topic: '', q: id, opts: ['a', 'b', 'c', 'd', 'e'], ans: 'A', exp: '', pg: 1, src: '', status: '啟用' }, o || {});
const set = { daily: 3, newMax: 2 };
t('今日題目：到期舊題上限、新題上限、暫停／待查不出、只出選擇題', () => {
  const qs = [q('d1'), q('d2'), q('d3'), q('d4'), q('later'), q('n1'), q('n2'), q('n3'), q('stop', { status: '暫停' }), q('chk', { status: '待查' }), q('cz', { type: 'cloze' })];
  const st = { d1: { box: 2, next: '2026-12-01' }, d2: { box: 1, next: '2026-12-03' }, d3: { box: 3, next: '2026-11-20' }, d4: { box: 1, next: '2026-12-02' }, later: { box: 3, next: '2026-12-10' } };
  const p = S.studyPlan_({ qs, st, ch: {}, set, today: '2026-12-03', log: [], rand: () => 0 });
  assert.deepStrictEqual(plain(p.due.map(x => x.id)), ['d3', 'd1', 'd4'], '依到期日排序，最多 3 題');
  assert.strictEqual(p.dueTotal, 4);
  assert.strictEqual(p.fresh.length, 2);
  assert.ok(p.fresh.every(x => /^n/.test(x.id)), '暫停、待查、填空卡、未到期都不出');
});

t('今日題目：今天做過的扣掉（舊題與新題分開算）', () => {
  const qs = [q('d1'), q('d2'), q('d3'), q('n1'), q('n2'), q('n3')];
  const st = { d1: { box: 2, next: '2026-12-04', n: 3 }, d2: { box: 1, next: '2026-12-01', n: 2 }, d3: { box: 1, next: '2026-12-01', n: 1 }, n1: { box: 1, next: '2026-12-04', n: 1 } };
  // 今天做了 d1（舊題）與 n1（第一次做＝新題）
  const p = S.studyPlan_({ qs, st, ch: {}, set, today: '2026-12-03', log: ['d1', 'n1'] });
  assert.strictEqual(p.oldDone, 1); assert.strictEqual(p.newDone, 1);
  assert.deepStrictEqual(plain(p.due.map(x => x.id)), ['d2', 'd3'], '舊題還能做 2 題');
  assert.strictEqual(p.fresh.length, 1, '新題還能做 1 題');
  assert.ok(!p.fresh.concat(p.due).some(x => x.id === 'd1' || x.id === 'n1'));
});

t('新題順序：已讀且高 → 已讀且中 → 其他', () => {
  const qs = [q('low', { ch: 1 }), q('unreadHigh', { ch: 2 }), q('mid', { ch: 3 }), q('high', { ch: 4 })];
  const ch = { 1: { read: true, pri: '低' }, 2: { read: false, pri: '高' }, 3: { read: true, pri: '中' }, 4: { read: true, pri: '高' } };
  const p = S.studyPlan_({ qs, st: {}, ch, set: { daily: 10, newMax: 4 }, today: '2026-12-03', log: [], rand: () => 0.5 });
  assert.deepStrictEqual(plain(p.fresh.slice(0, 2).map(x => x.id)), ['high', 'mid']);
});

t('只練某個主題', () => {
  const qs = [q('a', { ch: 130 }), q('b', { ch: 97 })];
  const ch = { 130: { topic: '膀胱癌' }, 97: { topic: '結石' } };
  const p = S.studyPlan_({ qs, st: {}, ch, set: { daily: 10, newMax: 5 }, today: '2026-12-03', log: [], topic: '結石' });
  assert.deepStrictEqual(plain(p.fresh.map(x => x.id)), ['b']);
});

t('連續天數：今天還沒做從昨天算；Anki 也算', () => {
  const days = { '2026-12-01': { n: 3 }, '2026-12-02': { n: 0, anki: true }, '2026-11-29': { n: 5 } };
  assert.strictEqual(S.studyStreak_(days, '2026-12-03'), 2);
  days['2026-12-03'] = { n: 1 };
  assert.strictEqual(S.studyStreak_(days, '2026-12-03'), 3);
  assert.strictEqual(S.studyStreak_({}, '2026-12-03'), 0);
});

t('設定：空白用預設、主題權重 JSON', () => {
  const s = S.studySettings_(['', '', 8, '', '', '{"結石":2}']);
  assert.strictEqual(s.examDate, '2028-08-01'); assert.strictEqual(s.daily, 10); assert.strictEqual(s.newMax, 8); assert.strictEqual(s.weights['結石'], 2);
  assert.deepStrictEqual(plain(S.studySettings_(['2028/8/20', 12, 5, 100, 45, 'bad']).weights), {});
});

// ---------- 欄位對應 ----------
t('題目、必背欄位和 notes 寫入的一致', () => {
  const nctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root, 'notes', 'Lib.gs'), 'utf8') + '\nthis.H=STUDY_QUIZ_HEADERS;', nctx);
  ['題目', '必背'].forEach(tab => {
    const notes = Array.from(nctx.H[tab]);
    assert.deepStrictEqual(Array.from(S.STUDY_TABS[tab]).slice(0, notes.length), notes, tab + ' 前幾欄要一樣');
  });
  // notes 產生的題目列 → Study.gs 讀得懂
  const rows = nctx.studyQuizRows_({ mcq: [{ q: '血尿下一步？', options: ['UA', 'CTU', 'MRI', 'PSA', 'KUB'], answer: 'B', explanation: '依據', pg: 3 }] },
    { chapter: 8, chapterTitle: 'Hematuria', tags: ['其他'], source: 'Campbell', date: '2026-12-03' });
  const qq = S.studyQ_(rows.questions[0]);
  assert.strictEqual(qq.ans, 'B'); assert.strictEqual(qq.opts.length, 5); assert.strictEqual(qq.ch, 8); assert.ok(S.studyUsable_(qq));
});

t('Anki CSV 三欄對應說明文件（正面、背面、Source）', () => {
  const nctx = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(root, 'notes', 'Lib.gs'), 'utf8'), nctx);
  const line = nctx.ankiCsv_([{ q: 'BCG 誘導 ___ 週', a: '6', pg: 5 }], 'Ch 130').trim();
  assert.deepStrictEqual(line.split(';'), ['BCG 誘導 ___ 週', '6', 'Ch 130 p.5']);
  const doc = fs.readFileSync(path.join(root, 'study', 'Anki使用說明.md'), 'utf8');
  assert.ok(doc.includes('分號') && doc.includes('1 → 正面、2 → 背面、3 → Source'));
});

t('Campbell 目錄：1–166 章都有、優先級依主題', () => {
  const rows = S.studyCampbellRows_();
  assert.strictEqual(rows.length, 166);
  assert.deepStrictEqual(plain(rows.map(r => r[0])), Array.from({ length: 166 }, (_, i) => i + 1));
  const pri = c => rows[c - 1][3];
  assert.strictEqual(pri(130), '高'); assert.strictEqual(pri(97), '高'); assert.strictEqual(pri(150), '高'); assert.strictEqual(pri(110), '高'); assert.strictEqual(pri(138), '高');
  assert.strictEqual(pri(56), '中'); assert.strictEqual(pri(72), '中'); assert.strictEqual(pri(26), '中'); assert.strictEqual(pri(94), '中');
  assert.strictEqual(pri(1), '低'); assert.strictEqual(pri(91), '低');
  rows.forEach(r => assert.strictEqual(r.length, S.STUDY_TABS['章節'].length));
});

// ---------- API（假的試算表） ----------
const E = makeEnv();
t('第一次執行：建立所有分頁、標題、章節、設定', () => {
  E.studySetup();
  Object.keys(E.STUDY_TABS).forEach(tab => assert.deepStrictEqual(plain(E.sheets[tab].data[0]), plain(E.STUDY_TABS[tab]), tab));
  assert.strictEqual(E.sheets['章節'].data.length, 167);
  assert.strictEqual(E.sheets['設定'].data[1][0], '2028-08-01');
});

// 題庫：第 130 章 6 題（已讀、高），第 97 章 2 題，1 題暫停、1 張填空卡
E.sheets['章節'].data[130][4] = true;
const bank = [];
for (let i = 1; i <= 6; i++) bank.push([`ch130-q${i}`, 'mcq', 130, 'NMIBC', '腫瘤', `130 第 ${i} 題`, JSON.stringify(['A1', 'B1', 'C1', 'D1', 'E1']), 'C', '原文', 10 + i, 'Campbell', '2026-12-01', '啟用', '']);
bank.push(['ch97-q1', 'mcq', 97, 'Ureteral', '結石', '97 第 1 題', JSON.stringify(['a', 'b', 'c', 'd', 'e']), 'A', '', 3, 'Campbell', '2026-12-01', '啟用', '']);
bank.push(['ch97-q2', 'mcq', 97, 'Ureteral', '結石', '97 第 2 題', JSON.stringify(['a', 'b', 'c', 'd', 'e']), 'A', '', 3, 'Campbell', '2026-12-01', '暫停', '']);
bank.push(['ch97-c1', 'cloze', 97, 'Ureteral', '結石', '___', '', 'x', '', 3, 'Campbell', '2026-12-01', '啟用', '']);
bank.forEach(r => E.sheets['題目'].data.push(r));

t('沒登入、沒權限的帳號擋下', () => {
  assert.throws(() => E.api('', 'today'), /auth/);
  assert.throws(() => E.api('guest', 'today'), /study-denied/);
  E.props.STUDY_USERS = 'x@gmail.com';
  assert.ok(E.api('guest', 'today').items, 'STUDY_USERS 列出的可以用');
  delete E.props.STUDY_USERS;
});

t('今日：沒有到期題，新題 5 題，已讀高優先章節先出', () => {
  const r = E.api('me', 'today');
  assert.strictEqual(r.items.length, 5);
  assert.ok(r.items.every(x => x.isNew));
  assert.strictEqual(r.items.filter(x => x.ch === 130).length, 5, '第 130 章已讀＋高優先');
  assert.strictEqual(r.exam.days, 607); assert.strictEqual(r.streak, 0); assert.strictEqual(r.bank, 7);
  assert.ok(r.items[0].ans && r.items[0].opts.length === 5 && r.items[0].topic === '膀胱癌', '主題用章節分頁的');
});

t('作答：寫作答、狀態、每日；答錯明天再出', () => {
  let r = E.api('me', 'answer', { id: 'ch130-q1', choice: 'c', sec: 12 });
  assert.deepStrictEqual(r, { correct: true, ans: 'C', box: 1, next: '2026-12-04' });
  r = E.api('me', 'answer', { id: 'ch130-q2', choice: 'A', sec: 30 });
  assert.strictEqual(r.correct, false); assert.strictEqual(r.next, '2026-12-04');
  assert.deepStrictEqual(plain(E.sheets['作答'].data.slice(1).map(x => x.slice(1))), [['r3@example.com', 'ch130-q1', '每日', 'C', '對', 12], ['r3@example.com', 'ch130-q2', '每日', 'A', '錯', 30]]);
  assert.strictEqual(E.sheets['狀態'].data.length, 3);
  const day = E.sheets['每日'].data[1];
  assert.strictEqual(day[2], 2); assert.strictEqual(day[3], 50);
  const t2 = E.api('me', 'today');
  assert.strictEqual(t2.items.length, 3, '新題上限 5，已做 2');
  assert.strictEqual(t2.done, 2); assert.strictEqual(t2.streak, 1);
  assert.throws(() => E.api('me', 'answer', { id: 'nope', choice: 'A' }), /找不到/);
});

t('別的使用者各自獨立', () => {
  const r = E.api('other', 'today');
  assert.strictEqual(r.items.length, 5); assert.strictEqual(r.done, 0);
});

t('隔天：昨天的題目到期，連續天數接續', () => {
  E.setToday('2026-12-04');
  const r = E.api('me', 'today');
  const due = r.items.filter(x => !x.isNew).map(x => x.id).sort();
  assert.deepStrictEqual(due, ['ch130-q1', 'ch130-q2']);
  assert.strictEqual(r.streak, 1, '今天還沒做，從昨天算');
  E.api('me', 'answer', { id: 'ch130-q1', choice: 'C' });
  const st = E.sheets['狀態'].data.find(x => x[1] === 'ch130-q1');
  assert.strictEqual(st[2], 2); assert.strictEqual(st[3], '2026-12-07'); assert.strictEqual(st[4], 2);
  assert.strictEqual(E.api('me', 'today').streak, 2);
});

t('標記待查：之後不出', () => {
  E.api('me', 'flag', { id: 'ch130-q2', reason: '答案和原文不同' });
  const row = E.sheets['題目'].data.find(x => x[0] === 'ch130-q2');
  assert.strictEqual(row[12], '待查'); assert.ok(/r3：答案和原文不同/.test(row[13]));
  assert.ok(!E.api('me', 'today').items.some(x => x.id === 'ch130-q2'));
});

t('Anki 勾選與讀書分鐘', () => {
  const r = E.api('me', 'anki', { done: true, minutes: 45, note: '讀 Ch 130' });
  assert.deepStrictEqual(r, { anki: true, minutes: 45, note: '讀 Ch 130' });
  const t2 = E.api('me', 'today');
  assert.ok(t2.anki); assert.strictEqual(t2.minutes, 45);
  const day = E.sheets['每日'].data.find(x => x[0] === '2026-12-04' && x[1] === 'r3@example.com');
  assert.strictEqual(day[2], 1, '勾 Anki 不影響完成題數');
});

// ---------- 進度（PR 5） ----------
t('讀書階段：依日期判斷，應完成量照經過天數', () => {
  const chs = [{ pri: '高', read: true }, { pri: '高', read: false }, { pri: '中', read: false }, { pri: '低', read: true }];
  let p = plain(S.studyPhase_('2027-04-16', { chs }));
  assert.strictEqual(p.name, '第一輪主題閱讀'); assert.strictEqual(p.total, 3); assert.strictEqual(p.done, 1); assert.strictEqual(p.unit, '章');
  assert.strictEqual(p.expect, 2, '274 天過了一半多');
  p = plain(S.studyPhase_('2027-10-01', { chs }));
  assert.strictEqual(p.name, '第二輪＋guideline'); assert.strictEqual(p.total, 4); assert.strictEqual(p.done, 2);
  p = plain(S.studyPhase_('2028-03-01', { chs, bank: 100, seen: 40 }));
  assert.strictEqual(p.unit, '題'); assert.strictEqual(p.done, 40); assert.strictEqual(p.total, 100);
  p = plain(S.studyPhase_('2028-07-01', { chs, mocks: 2 }));
  assert.strictEqual(p.name, '衝刺'); assert.strictEqual(p.unit, '次模考'); assert.strictEqual(p.total, 14); assert.strictEqual(p.done, 2);
  assert.strictEqual(S.studyPhase_('2026-11-01', { chs }).idx, 0, '開始前算第一階段');
  assert.strictEqual(S.studyWeekStart_('2026-12-06'), '2026-11-30', '週日歸到週一開始的那週');
});

t('進度：總覽、章節分組、每週趨勢、最弱主題、模考', () => {
  E.sheets['模考'].data.push(['2026-12-04 21:00:00', 'r3@example.com', 50, 68, '{}', 3000], ['2026-12-04 21:00:00', 'r1@example.com', 50, 90, '{}', 3000]);
  const r = E.api('me', 'progress');
  assert.strictEqual(r.total, 3); assert.strictEqual(r.acc7, 67); assert.strictEqual(r.n30, 3);
  assert.strictEqual(r.streak, 2); assert.strictEqual(r.ankiDays, 1); assert.strictEqual(r.exam.days, 606);
  const bl = r.chapters.find(g => g.topic === '膀胱癌');
  const c130 = bl.chs.find(c => c.ch === 130);
  assert.deepStrictEqual([c130.read, c130.cards, c130.n30, c130.acc30], [true, 5, 3, 67], '暫停／待查不算考點卡');
  assert.strictEqual(r.chapters[0].pri, '高', '高優先的主題排前面');
  assert.strictEqual(r.weeks.length, 12); assert.strictEqual(r.weeks[11].wk, '2026-11-30'); assert.strictEqual(r.weeks[11].n, 3);
  assert.strictEqual(r.weeks[0].acc, null);
  assert.deepStrictEqual(r.weak.map(x => [x.topic, x.acc]), [['膀胱癌', 67]]);
  assert.deepStrictEqual(r.mocks, [{ date: '2026-12-04', n: 50, score: 68 }], '只有自己的模考');
  assert.strictEqual(r.phase.name, '第一輪主題閱讀'); assert.strictEqual(r.phase.done, 1);
  // 章節分頁由程式填：考點卡題數、近 30 天正確率（所有人合計）
  const row = E.sheets['章節'].data.find(x => x[0] === 130);
  assert.deepStrictEqual([row[6], row[7]], [5, '67%']);
});

t('去練這個主題：不受每日題數限制、只出該主題', () => {
  const r = E.api('me', 'today', { topic: '結石' });
  assert.deepStrictEqual(r.items.map(x => x.id), ['ch97-q1']); assert.strictEqual(r.topic, '結石');
  const b = E.api('me', 'today', { topic: '膀胱癌' });
  assert.ok(b.items.length >= 3 && b.items.every(x => x.topic === '膀胱癌'));
});

// ---------- 模考（PR 6） ----------
t('模考配題：照權重（最大餘數）、題目不夠分給別的主題、沒權重照題庫比例', () => {
  assert.deepStrictEqual(plain(S.studyMockQuota_({ A: 100, B: 100, C: 100 }, 50, { A: 3, B: 1, C: 1 })), { A: 30, B: 10, C: 10 });
  assert.deepStrictEqual(plain(S.studyMockQuota_({ A: 5, B: 100 }, 50, { A: 9, B: 1 })), { A: 5, B: 45 }, 'A 不夠，剩下給 B');
  assert.deepStrictEqual(plain(S.studyMockQuota_({ A: 60, B: 20, C: 20 }, 50, {})), { A: 30, B: 10, C: 10 });
  assert.deepStrictEqual(plain(S.studyMockQuota_({ A: 3, B: 2 }, 50, {})), { A: 3, B: 2 }, '題庫比要求少就全出');
  assert.deepStrictEqual(plain(S.studyMockQuota_({ A: 10, B: 10 }, 4, { Z: 5 })), { A: 2, B: 2 }, '權重的主題沒題目 → 照比例');
  const sum = o => Object.values(o).reduce((a, b) => a + b, 0);
  assert.strictEqual(sum(S.studyMockQuota_({ A: 7, B: 7, C: 7 }, 10, { A: 1, B: 1, C: 1 })), 10);
});

t('模考抽題：近 7 天做過的不出、可限主題、不重複', () => {
  const mk = (id, ch) => S.studyQ_([id, 'mcq', ch, '', '', 'Q', JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用']);
  const qs = [];
  for (let i = 0; i < 20; i++) qs.push(mk('a' + i, 1), mk('b' + i, 2));
  const ch = { 1: { topic: '結石' }, 2: { topic: 'BPH' } };
  let r = S.studyMockPick_({ qs, ch, recent: ['a0', 'a1'], n: 30, weights: {} });
  assert.strictEqual(r.length, 30); assert.strictEqual(new Set(r.map(q => q.id)).size, 30);
  assert.ok(!r.some(q => q.id === 'a0' || q.id === 'a1'));
  r = S.studyMockPick_({ qs, ch, recent: [], n: 50, topic: 'BPH', weights: { 結石: 9 } });
  assert.strictEqual(r.length, 20); assert.ok(r.every(q => q.ch === 2));
});

t('模考計分：總分、各主題、未作答算錯', () => {
  const q = (id, ch, ans) => ({ id, ch, ans, topic: '' });
  const R = plain(S.studyMockScore_([q('x1', 1, 'A'), q('x2', 1, 'B'), q('x3', 2, 'C'), q('x4', 2, 'D')], { x1: 'a', x2: 'C', x3: 'C' }, { 1: { topic: '結石' }, 2: { topic: 'BPH' } }));
  assert.strictEqual(R.score, 50); assert.strictEqual(R.ok, 2);
  assert.deepStrictEqual(R.topics.map(t => [t.topic, t.score]), [['結石', 50], ['BPH', 50]]);
  assert.deepStrictEqual(R.rows.map(r => r.correct), [true, false, true, false]);
  assert.strictEqual(R.rows[3].choice, '');
});

t('模考 API：不給答案、交卷寫模考與作答、答錯歸 1 盒、不能交兩次', () => {
  const M = makeEnv();
  M.studySetup();
  for (let i = 1; i <= 8; i++) M.sheets['題目'].data.push([`ch97-m${i}`, 'mcq', 97, 'Ureteral', '', `第 ${i} 題`, JSON.stringify(['a', 'b', 'c']), 'B', '解析' + i, i, 'Campbell', '2026-12-01', '啟用', '']);
  M.sheets['狀態'].data.push(['r3@example.com', 'ch97-m1', 5, '2027-01-01', 4, 4]);
  M.sheets['作答'].data.push(['2026-11-30 08:00:00', 'r3@example.com', 'ch97-m2', '每日', 'B', '對', 5], ['2026-11-20 08:00:00', 'r3@example.com', 'ch97-m3', '每日', 'B', '對', 5]);
  const st = M.api('me', 'mock', { n: 50 });
  assert.strictEqual(st.n, 7, '近 7 天做過的 m2 不出、m3 超過 7 天可以出'); assert.strictEqual(st.want, 50); assert.strictEqual(st.sec, 60); assert.strictEqual(st.limit, 420);
  assert.ok(st.items.every(x => !('ans' in x) && !('exp' in x)), '題目不含答案與解析');
  const answers = { 'ch97-m1': 'A' };
  st.items.map(x => x.id).filter(id => id !== 'ch97-m1').forEach((id, i) => { if (i < 4) answers[id] = 'B'; else if (i < 5) answers[id] = 'A'; });
  const r = M.api('me', 'mockSubmit', { mid: st.mid, answers, sec: 300 });
  assert.strictEqual(r.n, 7); assert.strictEqual(r.ok, 4); assert.strictEqual(r.score, 57); assert.strictEqual(r.used, 300);
  assert.strictEqual(r.topics[0].topic, '結石');
  assert.ok(r.review.every(x => x.ans === 'B' && x.exp && 'correct' in x));
  const mk = M.sheets['模考'].data[1];
  assert.deepStrictEqual([mk[1], mk[2], mk[3], mk[5]], ['r3@example.com', 7, 57, 300]); assert.deepStrictEqual(JSON.parse(mk[4]), { 結石: 57 });
  const log = M.sheets['作答'].data.filter(x => x[3] === '模考');
  assert.strictEqual(log.length, 7); assert.strictEqual(log.filter(x => x[5] === '錯').length, 3);
  const s1 = M.sheets['狀態'].data.find(x => x[1] === 'ch97-m1');
  assert.deepStrictEqual([s1[2], s1[3], s1[4]], [1, '2026-12-04', 5], '答錯：盒 5 → 1');
  assert.strictEqual(M.sheets['狀態'].data.length, 8, '7 題都有狀態（標題列＋7）');
  assert.throws(() => M.api('me', 'mockSubmit', { mid: st.mid, answers }), /找不到這次模考/);
  assert.throws(() => M.api('me', 'mock', {}), /沒有可出的題目/, '剛考過的 7 天內不再出');
  const st2 = M.api('other', 'mock', {});
  assert.strictEqual(st2.n, 8, '別人不受影響');
  assert.throws(() => M.api('me', 'mockSubmit', { mid: st2.mid, answers: {} }), /找不到這次模考/, '別人的模考不能交');
  assert.strictEqual(M.api('me', 'progress').mocks[0].score, 57, '進度分頁看得到');
});

// ---------- 口試（PR 7） ----------
const fakeCase = (n) => ({ title: '血尿', chief_complaint: '60 多歲男性，無痛性肉眼血尿 2 週', basics: '抽菸 30 年，生命徵象穩定',
  stages: Array.from({ length: n || 5 }, (_, i) => ({ stage: 'x', question: '第 ' + (i + 1) + ' 階段問題', key_points: [{ point: '重點 ' + (i + 1) + 'a', refs: ['S1'], general: false }, { point: '重點 ' + (i + 1) + 'b', refs: ['S99'], general: false }] })) });
const mat2 = [{ id: 'S1', src: 'Ch 130 p.12 Campbell', ch: 130 }];

t('口試 JSON：固定 5 階段、refs 只留存在的、沒根據標一般原則、字串也能解析', () => {
  const c = plain(S.studyOralParse_(fakeCase(), mat2));
  assert.strictEqual(c.stages.length, 5); assert.deepStrictEqual(c.stages.map(x => x.stage), ['鑑別診斷', '檢查', '判讀與分期', '治療選擇與理由', '併發症處理']);
  assert.deepStrictEqual(c.stages[0].points, [{ point: '重點 1a', refs: ['S1'], general: false }, { point: '重點 1b', refs: [], general: true }]);
  assert.strictEqual(c.cc, '60 多歲男性，無痛性肉眼血尿 2 週');
  assert.strictEqual(S.studyOralParse_('好的：\n```json\n' + JSON.stringify(fakeCase()) + '\n```', mat2).stages.length, 5);
  assert.throws(() => S.studyOralParse_(fakeCase(3), mat2), /格式不對/);
  assert.throws(() => S.studyOralParse_(null, mat2), /格式不對/);
  const e = plain(S.studyOralEvalParse_({ complete: false, followup: '還有呢？', score: 12.4, hit: [], missed: [{ point: 'p', refs: [] }], comment: 'ok' }, true));
  assert.deepStrictEqual([e.follow, e.score, e.missed[0].general], ['還有呢？', 10, true]);
  assert.strictEqual(S.studyOralEvalParse_({ complete: false, followup: '還有呢？', score: 3 }, false).follow, '', '追問過就不能再追問');
  assert.strictEqual(S.studyOralEvalParse_({ score: -2 }, true).score, 0);
});

t('口試隱私檢查：病歷號、身分證號、電話擋下；一般數字可以', () => {
  assert.deepStrictEqual(plain(S.studyPrivacy_('病人 1234567 來門診')), ['病歷號（7 位以上數字）']);
  assert.deepStrictEqual(plain(S.studyPrivacy_('A123456789')), ['身分證號']);
  assert.deepStrictEqual(plain(S.studyPrivacy_('電話 0912-345-678')), ['電話']);
  assert.deepStrictEqual(plain(S.studyPrivacy_('打 02-2312-3456 找我')), ['電話']);
  assert.deepStrictEqual(plain(S.studyPrivacy_('PSA 12.5，腫瘤 3.2 cm，Gleason 4+3，eGFR 45，T2N0M0，2026 年')), []);
});

t('口試總結：5 項分數、總分、漏掉的重點附出處、要回去讀的章', () => {
  const O = { mat: [{ id: 'S1', src: 'Ch 130 p.12', ch: 130 }, { id: 'S2', src: 'Ch 97', ch: 97 }],
    res: [{ score: 8, missed: [] }, { score: 6, missed: [{ point: '膀胱鏡', refs: ['S1'], general: false }] }, { score: 7, missed: [{ point: '一般', refs: [], general: true }] },
      { score: 5, missed: [{ point: 'BCG', refs: ['S2', 'S1'], general: false }] }, { score: 9, missed: [] }] };
  const r = plain(S.studyOralSummary_(O));
  assert.deepStrictEqual(r.scores, [8, 6, 7, 5, 9]); assert.strictEqual(r.total, 35); assert.strictEqual(r.pct, 70);
  assert.deepStrictEqual(r.missed.map(m => [m.stage, m.src.join('；'), m.general]), [['檢查', 'Ch 130 p.12', false], ['判讀與分期', '', true], ['治療選擇與理由', 'Ch 97；Ch 130 p.12', false]]);
  assert.deepStrictEqual(r.chapters, [97, 130]);
  assert.strictEqual(S.studyOralTopic_('', ['A', 'B'], [{ topic: 'B', acc: 0 }], () => 0.5), 'B', '弱的主題權重高（A=1、B=6）');
  assert.strictEqual(S.studyOralTopic_('C', ['A', 'B']), '', '指定的主題沒資料');
});

t('口試 API：只送該主題資料、追問一次、5 階段後寫口試分頁、答案有病歷號擋下', () => {
  const O = makeEnv();
  O.studySetup();
  O.sheets['必背'].data.push([130, 'BCG 療程', '誘導每週 1 次 × 6 週', 12, 'Campbell'], [97, '輸尿管結石', '< 5 mm 多可自行排出', 3, 'Campbell']);
  O.sheets['題目'].data.push(['ch130-a', 'mcq', 130, '', '', 'NMIBC 高風險首選？', JSON.stringify(['MMC', 'BCG']), 'B', '依風險', 13, 'Campbell', '', '啟用', '']);
  const calls = [];
  let evals = [];
  O.aiCall_ = (content, o) => { calls.push(content[0].text); return o.schema.required.indexOf('stages') >= 0 ? fakeCase() : evals.shift(); };
  const r = O.api('me', 'oral', { topic: '膀胱癌' });
  assert.ok(/BCG 療程/.test(calls[0]) && /NMIBC 高風險首選/.test(calls[0]) && !/輸尿管結石/.test(calls[0]), '只送膀胱癌的必背與考題');
  assert.ok(/\[S1\]/.test(calls[0]) && /出處：Ch 130 p\.12 Campbell/.test(calls[0]));
  assert.deepStrictEqual([r.stage, r.q, r.cc], [0, '第 1 階段問題', '60 多歲男性，無痛性肉眼血尿 2 週']);
  assert.ok(!JSON.stringify(r).includes('重點 1a'), '期望重點不送到前端');
  assert.throws(() => O.api('me', 'oralAnswer', { oid: r.oid, text: '病歷號 7654321 的病人也是這樣' }), /病歷號/);
  assert.strictEqual(calls.length, 1, '擋下的不送 AI');
  evals = [{ complete: false, followup: '還要排除什麼？', score: 4, hit: [], missed: [], comment: '' },
    { complete: false, followup: '不應該再追問', score: 6, hit: ['重點 1a'], missed: [{ point: '重點 1b', refs: [], general: true }], comment: '還可以' }];
  let a = O.api('me', 'oralAnswer', { oid: r.oid, text: '膀胱癌、上泌尿道腫瘤' });
  assert.deepStrictEqual([a.stage, a.q, a.follow], [0, '還要排除什麼？', true]);
  a = O.api('me', 'oralAnswer', { oid: r.oid, text: '結石、感染' });
  assert.ok(/第一次回答：膀胱癌/.test(calls[2]) && /不能再追問/.test(calls[2]));
  assert.deepStrictEqual([a.stage, a.score, a.q, a.follow], [1, 6, '第 2 階段問題', false]);
  for (let i = 2; i <= 5; i++) { evals.push({ complete: true, followup: '', score: i + 3, hit: [], missed: i === 4 ? [{ point: '重點 4a', refs: ['S1'], general: false }] : [], comment: '評語' + i }); a = O.api('me', 'oralAnswer', { oid: r.oid, text: '回答 ' + i }); }
  assert.ok(a.summary); assert.deepStrictEqual(a.summary.scores, [6, 5, 6, 7, 8]); assert.strictEqual(a.summary.total, 32);
  assert.deepStrictEqual(a.summary.chapters.map(c => c.ch), [130]);
  assert.ok(a.summary.chapters[0].name, '章名從章節分頁來');
  assert.strictEqual(a.summary.missed.length, 2); assert.strictEqual(a.summary.missed[1].src[0], 'Ch 130 p.12 Campbell');
  const row = O.sheets['口試'].data[1];
  assert.deepStrictEqual([row[1], row[2], row[5]], ['r3@example.com', '膀胱癌', '6/5/6/7/8']);
  assert.strictEqual(JSON.parse(row[4]).length, 6, '問答紀錄含追問');
  assert.throws(() => O.api('me', 'oralAnswer', { oid: r.oid, text: '再答' }), /找不到這場口試/);
  assert.throws(() => O.api('me', 'oral', { topic: '移植' }), /還沒有「移植」/);
  O.aiCall_ = () => fakeCase();
  assert.strictEqual(O.api('me', 'oral', {}).topic.length > 0, true, '隨機主題');
});

// ---------- 計畫（站內） ----------
t('計畫：依優先級排進本週與之後幾週，已讀的不排，目標可自訂', () => {
  const mk = (ch, pri, read, doneOn) => ({ ch, name: 'C' + ch, topic: 't', pri, read, doneOn: doneOn || '', link: '' });
  const chs = [mk(1, '低', false), mk(2, '高', false), mk(3, '高', true, '2026-11-02'), mk(4, '中', false), mk(5, '高', false), mk(6, '高', false), mk(7, '中', true, '2026-12-01')];
  // 2026-12-03（週四）；階段 1（到 2027-08-31）約 39 週，高中未讀 4 章 → 每週 1 章
  let p = plain(S.studyPlanBuild_({ chs, today: '2026-12-03', goalCh: 0, goalQ: 0, set: { daily: 10 }, qDone: 12 }));
  assert.strictEqual(p.weekStart, '2026-11-30'); assert.strictEqual(p.phase.name, '第一輪主題閱讀'); assert.strictEqual(p.phase.reading, true);
  assert.deepStrictEqual([p.ch.goal, p.ch.done, p.ch.unread, p.ch.total], [1, 1, 4, 6]);
  assert.deepStrictEqual(p.ch.list.map(c => c.ch), [7], '本週已讀 1 章，目標 1 章 → 不再加');
  assert.deepStrictEqual(p.upcoming.map(u => u.chs.map(c => c.ch)), [[2], [5], [6], [4]], '高優先先，同優先照章號，中最後');
  assert.deepStrictEqual([p.q.goal, p.q.done], [70, 12]);
  p = plain(S.studyPlanBuild_({ chs, today: '2026-12-03', goalCh: 3, goalQ: 40, set: { daily: 10 }, qDone: 0 }));
  assert.deepStrictEqual([p.ch.goal, p.ch.custom, p.q.goal, p.q.custom], [3, true, 40, true]);
  assert.deepStrictEqual(p.ch.list.map(c => c.ch), [7, 2, 5], '已讀的在前，再補到目標');
  assert.strictEqual(p.ch.finish, '2026-12-13', '一週 3 章：這週＋下週讀完');
  // 階段 3：沒有章節，只有題數目標
  p = plain(S.studyPlanBuild_({ chs, today: '2028-03-01', goalCh: 0, goalQ: 0, set: { daily: 10 }, qDone: 0 }));
  assert.strictEqual(p.phase.reading, false); assert.strictEqual(p.ch.goal, 0); assert.deepStrictEqual(p.ch.list, []);
  // 落後：太多章、時間太少
  p = plain(S.studyPlanBuild_({ chs: Array.from({ length: 100 }, (_, i) => mk(i + 1, '高', false)), today: '2027-08-20', goalCh: 1, goalQ: 0, set: { daily: 10 }, qDone: 0 }));
  assert.strictEqual(p.ch.late, true, '照每週 1 章，階段結束前讀不完');
});

t('計畫 API：標讀完寫已讀與日期、取消、調整目標、今日分頁有本週摘要', () => {
  const Pl = makeEnv();
  Pl.studySetup();
  const row = ch => Pl.sheets['章節'].data.find(x => x[0] === ch);
  let r = Pl.api('me', 'plan');
  assert.ok(r.ch.goal >= 1 && r.ch.list.length === r.ch.goal, '自動排：本週有章節');
  const first = r.ch.list[0].ch;
  r = Pl.api('me', 'read', { ch: first, done: true });
  assert.deepStrictEqual([row(first)[4], row(first)[9]], [true, '2026-12-03']);
  assert.strictEqual(r.ch.done, 1); assert.ok(r.ch.list.some(c => c.ch === first && c.read));
  assert.strictEqual(Pl.api('me', 'today').week.chDone, 1);
  r = Pl.api('me', 'read', { ch: first, done: false });
  assert.deepStrictEqual([row(first)[4], row(first)[9]], [false, '']); assert.strictEqual(r.ch.done, 0);
  r = Pl.api('me', 'planSet', { chapters: 4, questions: 30 });
  assert.deepStrictEqual([r.ch.goal, r.q.goal, r.ch.list.length], [4, 30, 4]);
  assert.deepStrictEqual(plain(Pl.sheets['計畫'].data[1]), ['r3@example.com', 4, 30]);
  assert.strictEqual(Pl.api('other', 'plan').ch.goal, r.ch.auto, '別人不受影響');
  r = Pl.api('me', 'planSet', { chapters: 0, questions: 0 });
  assert.strictEqual(r.ch.custom, false);
  assert.throws(() => Pl.api('me', 'read', { ch: 9999 }), /找不到/);
});

t('沒設 STUDY_SHEET_ID 給清楚的錯誤', () => {
  const X = makeEnv({ props: { STUDY_SHEET_ID: '' } });
  assert.throws(() => X.api('me', 'today'), /STUDY_SHEET_ID/);
});

console.log(`\n全部通過（${n} 項）`);
