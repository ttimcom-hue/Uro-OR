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

t('沒設 STUDY_SHEET_ID 給清楚的錯誤', () => {
  const X = makeEnv({ props: { STUDY_SHEET_ID: '' } });
  assert.throws(() => X.api('me', 'today'), /STUDY_SHEET_ID/);
});

console.log(`\n全部通過（${n} 項）`);
