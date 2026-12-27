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
  const days = { '2026-12-01': { n: 3 }, '2026-12-02': { n: 0, anki: true }, '2026-11-28': { n: 5 } };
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

t('12 類：舊主題轉新主題、章節預設優先級、舊章節分頁遷移不動自己調過的', () => {
  const cats = plain(S.STUDY_CATS);
  assert.strictEqual(cats.length, 12); assert.strictEqual(cats.reduce((a, c) => a + c[1], 0), 120, '新題 120 題');
  const rows = plain(S.studyCampbellRows_());
  assert.ok(rows.every(r => cats.some(c => c[0] === r[2])), '每章都屬於 12 類');
  const pri = ch => rows.find(r => r[0] === ch)[3];
  assert.deepStrictEqual([pri(95), pri(91), pri(94), pri(26), pri(130), pri(153), pri(1), pri(9), pri(10)], ['高', '高', '高', '高', '中', '中', '低', '低', '低']);
  const M = plain(S.studyMigrateChapters_([[153, 'x', '攝護腺癌', '高'], [130, 'x', '膀胱癌', '中'], [95, 'x', '結石', '高'], [32, 'x', '小兒', '中'], [40, 'x', '小兒泌尿', '低']]));
  assert.deepStrictEqual(M.rows.map(r => r.slice(2)), [['前列腺疾病含癌症', '中'], ['腎臟／輸尿管／膀胱腫瘤', '中'], ['結石', '高'], ['小兒泌尿', '中'], ['小兒泌尿', '低']], '舊預設的跟著改、自己調過的（130 中、40 低）不動');
  assert.strictEqual(M.changed, 3);
  assert.strictEqual(S.studyTopic_({ ch: 0, topic: 'BPH、攝護腺' }, {}), '前列腺疾病含癌症');
});

t('Campbell 目錄：1–166 章都有、優先級依題數', () => {
  const rows = S.studyCampbellRows_();
  assert.strictEqual(rows.length, 166);
  assert.deepStrictEqual(plain(rows.map(r => r[0])), Array.from({ length: 166 }, (_, i) => i + 1));
  const pri = c => rows[c - 1][3];
  assert.strictEqual(pri(97), '高'); assert.strictEqual(pri(26), '高'); assert.strictEqual(pri(94), '高'); assert.strictEqual(pri(91), '高');
  assert.strictEqual(pri(130), '中'); assert.strictEqual(pri(150), '中'); assert.strictEqual(pri(56), '中'); assert.strictEqual(pri(72), '中');
  assert.strictEqual(pri(1), '低'); assert.strictEqual(pri(9), '低'); assert.strictEqual(pri(10), '低');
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

t('沒登入擋下；外院帳號（不是科內）也能用，回傳 inside:false', () => {
  assert.throws(() => E.api('', 'today'), /auth/);
  assert.strictEqual(E.api('me', 'today').inside, true);
  const g = E.api('guest', 'today');
  assert.ok(g.items && g.inside === false, '外院帳號可以讀書');
  E.props.STUDY_USERS = 'x@gmail.com';
  assert.strictEqual(E.api('guest', 'today').inside, true, 'STUDY_USERS 列出的算科內');
  delete E.props.STUDY_USERS;
});

t('今日：沒有到期題，新題 5 題，已讀高優先章節先出', () => {
  const r = E.api('me', 'today');
  assert.strictEqual(r.items.length, 5);
  assert.ok(r.items.every(x => x.isNew));
  assert.strictEqual(r.items.filter(x => x.ch === 130).length, 5, '第 130 章已讀＋高優先');
  assert.strictEqual(r.exam.days, 607); assert.strictEqual(r.streak, 0); assert.strictEqual(r.bank, 7);
  assert.ok(r.items[0].ans && r.items[0].opts.length === 5 && r.items[0].topic === '腎臟／輸尿管／膀胱腫瘤', '主題用章節分頁的');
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
  const bl = r.chapters.find(g => g.topic === '腎臟／輸尿管／膀胱腫瘤');
  const c130 = bl.chs.find(c => c.ch === 130);
  assert.deepStrictEqual([c130.read, c130.cards, c130.n30, c130.acc30], [true, 5, 3, 67], '暫停／待查不算考點卡');
  assert.strictEqual(r.chapters[0].pri, '高', '高優先的主題排前面');
  assert.strictEqual(r.weeks.length, 12); assert.strictEqual(r.weeks[11].wk, '2026-11-30'); assert.strictEqual(r.weeks[11].n, 3);
  assert.strictEqual(r.weeks[0].acc, null);
  assert.deepStrictEqual(r.weak.map(x => [x.topic, x.acc]), [['腎臟／輸尿管／膀胱腫瘤', 67]]);
  assert.deepStrictEqual(r.mocks, [{ date: '2026-12-04', n: 50, score: 68 }], '只有自己的模考');
  assert.strictEqual(r.phase.name, '第一輪主題閱讀'); assert.strictEqual(r.phase.done, 1);
  // 章節分頁由程式填：考點卡題數、近 30 天正確率（所有人合計）
  const row = E.sheets['章節'].data.find(x => x[0] === 130);
  assert.deepStrictEqual([row[6], row[7]], [5, '67%']);
});

t('去練這個主題：不受每日題數限制、只出該主題', () => {
  const r = E.api('me', 'today', { topic: '結石' });
  assert.deepStrictEqual(r.items.map(x => x.id), ['ch97-q1']); assert.strictEqual(r.topic, '結石');
  const b = E.api('me', 'today', { topic: '腎臟／輸尿管／膀胱腫瘤' });
  assert.ok(b.items.length >= 3 && b.items.every(x => x.topic === '腎臟／輸尿管／膀胱腫瘤'));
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

t('模考計分（正式規則）：答對 +2/3、新題區錯 −1/3、考古題區錯 −2/3、不作答 0；分區與信心分析', () => {
  const q = (id, ch, ans, zone) => ({ id, ch, ans, zone, topic: '' });
  const items = [q('x1', 1, 'A', '新題'), q('x2', 1, 'B', '新題'), q('x3', 2, 'C', '考古題'), q('x4', 2, 'D', '考古題'), q('x5', 2, 'A', '考古題'), q('x6', 1, 'A', '新題')];
  const R = plain(S.studyMockScore_(items, { x1: 'a', x2: 'C', x3: 'A', x5: 'A', x6: 'B' }, { 1: { topic: '結石' }, 2: { topic: '感染' } }, { x1: 'sure', x2: 'guess', x3: 'two', x5: 'sure' }));
  // x1 對 +2/3、x2 錯 −1/3、x3 錯 −2/3（考古題）、x4 不作答、x5 對 +2/3、x6 錯 −1/3 → 2/3 − 1/3 − 2/3 + 2/3 − 1/3 = 0
  assert.deepStrictEqual([R.ok, R.wrong, R.skip, R.raw, R.max, R.score], [2, 3, 1, 0, 4, 0]);
  assert.deepStrictEqual(R.zones.new, { n: 3, ok: 1, wrong: 2, skip: 0, pts: 0, max: 2 });
  assert.deepStrictEqual(R.zones.old, { n: 3, ok: 1, wrong: 1, skip: 1, pts: 0, max: 2 });
  assert.deepStrictEqual(R.topics.map(t => [t.topic, t.ok, t.n]), [['結石', 1, 3], ['感染', 1, 3]]);
  assert.deepStrictEqual(R.rows.map(r => [r.correct, r.skipped]), [[true, false], [false, false], [false, false], [false, true], [true, false], [false, false]]);
  assert.deepStrictEqual(R.conf.map(c => [c.key, c.n, c.ok, c.acc]), [['sure', 2, 2, 100], ['two', 1, 0, 0], ['guess', 1, 0, 0], ['', 1, 0, 0]], '沒標的算「沒標」，沒作答的不算');
  // 猜的那題（x2）錯了 −1/3：不答的話 raw 從 0 變 1/3，百分制 +8.3
  assert.deepStrictEqual([R.guess.n, R.guess.pts, R.guess.scoreIfSkipped, R.guess.delta], [1, -0.3, 8.3, 8.3]);
  // 150 題全對 = 100 分
  const all = Array.from({ length: 150 }, (_, i) => q('a' + i, 1, 'A', i < 120 ? '新題' : '考古題'));
  const A = {}; all.forEach(x => { A[x.id] = 'A'; });
  assert.strictEqual(S.studyMockScore_(all, A, {}, {}).score, 100);
});

t('模考 API：不給答案、交卷寫模考與作答、答錯歸 1 盒、不能交兩次', () => {
  const M = makeEnv();
  M.studySetup();
  for (let i = 1; i <= 8; i++) M.sheets['題目'].data.push([`ch97-m${i}`, 'mcq', 97, 'Ureteral', '', `第 ${i} 題`, JSON.stringify(['a', 'b', 'c']), 'B', '解析' + i, i, 'Campbell', '2026-12-01', '啟用', '']);
  M.sheets['狀態'].data.push(['r3@example.com', 'ch97-m1', 5, '2027-01-01', 4, 4]);
  M.sheets['作答'].data.push(['2026-11-30 08:00:00', 'r3@example.com', 'ch97-m2', '每日', 'B', '對', 5], ['2026-11-20 08:00:00', 'r3@example.com', 'ch97-m3', '每日', 'B', '對', 5]);
  const st = M.api('me', 'mock', { n: 50, mode: 'quiz' });
  assert.strictEqual(st.n, 7, '近 7 天做過的 m2 不出、m3 超過 7 天可以出'); assert.strictEqual(st.want, 50); assert.strictEqual(st.sec, 60); assert.strictEqual(st.limit, 420);
  assert.ok(st.items.every(x => !('ans' in x) && !('exp' in x)), '題目不含答案與解析');
  const answers = { 'ch97-m1': 'A' };
  st.items.map(x => x.id).filter(id => id !== 'ch97-m1').forEach((id, i) => { if (i < 4) answers[id] = 'B'; else if (i < 5) answers[id] = 'A'; });
  const r = M.api('me', 'mockSubmit', { mid: st.mid, answers, sec: 300 });
  assert.strictEqual(r.n, 7); assert.strictEqual(r.ok, 4); assert.strictEqual(r.skip, 1); assert.strictEqual(r.score, 42.9); assert.strictEqual(r.used, 300); assert.strictEqual(r.mode, 'quiz');
  assert.strictEqual(r.topics[0].topic, '結石');
  assert.ok(r.review.every(x => x.ans === 'B' && x.exp && 'correct' in x));
  const mk = M.sheets['模考'].data[1];
  assert.deepStrictEqual([mk[1], mk[2], mk[3], mk[5], mk[6]], ['r3@example.com', 7, 42.9, 300, 'quiz']); assert.deepStrictEqual(JSON.parse(mk[4]), { 結石: 57 }); assert.strictEqual(JSON.parse(mk[7]).zones.new.n, 7);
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
  assert.strictEqual(M.api('me', 'progress').mocks[0].score, 42.9, '進度分頁看得到');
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
  const r = O.api('me', 'oral', { topic: '腎臟／輸尿管／膀胱腫瘤' });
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
  assert.deepStrictEqual([row[1], row[2], row[5]], ['r3@example.com', '腎臟／輸尿管／膀胱腫瘤', '6/5/6/7/8']);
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

// ---------- 考古題欄位與產生解析（PR 2B） ----------
t('考古題欄位：題目分頁多 5 欄、讀得懂；產生解析只呼叫一次並存回', () => {
  const Ex = makeEnv();
  Ex.studySetup();
  assert.deepStrictEqual(plain(Ex.sheets['題目'].data[0].slice(14)), ['年度', '原題號', '區段', '出現年度', '釋疑', '擁有者']);
  Ex.sheets['題目'].data.push(['ex-1', 'mcq', '', '', '結石', '假考題？', JSON.stringify(['甲', '乙', '丙', '丁', '戊']), 'B', '', '', '考古題 111', '2026-12-13', '啟用', '', '111', 5, '新題', '106,111', '是']);
  Ex.sheets['題目'].data.push(['ex-2', 'mcq', '', '', '結石', '答案不明？', JSON.stringify(['甲', '乙']), '', '', '', '考古題 111', '2026-12-13', '待查', '沒讀到答案', '111', 6, '新題', '111', '否']);
  Ex.sheets['必背'].data.push([95, '結石治療', '小於 5 mm 多可自行排出', 3, '假書']);
  const q = plain(Ex.studyQ_(Ex.sheets['題目'].data[1]));
  assert.deepStrictEqual([q.year, q.no, q.zone, q.seen, q.disputed], ['111', 5, '新題', ['106', '111'], true]);
  const it = Ex.api('me', 'today').items.find(x => x.id === 'ex-1');
  assert.deepStrictEqual([it.seen, it.zone, it.src], [['106', '111'], '新題', '考古題 111']);
  assert.ok(!Ex.api('me', 'today').items.some(x => x.id === 'ex-2'), '答案不明的不出');
  const calls = [];
  Ex.aiCall_ = (c, o) => { calls.push(c[0].text); return { explanation: '因為乙才對。' }; };
  const r = Ex.api('me', 'explain', { id: 'ex-1' });
  assert.strictEqual(r.exp, '【AI 解析，待查證】因為乙才對。');
  assert.ok(/假考題/.test(calls[0]) && /B\. 乙/.test(calls[0]) && /結石治療/.test(calls[0]) && /正確答案：B/.test(calls[0]));
  assert.strictEqual(Ex.sheets['題目'].data[1][8], r.exp, '存回解析欄');
  assert.strictEqual(Ex.api('me', 'explain', { id: 'ex-1' }).cached, true); assert.strictEqual(calls.length, 1, '之後不再呼叫');
  assert.throws(() => Ex.api('me', 'explain', { id: 'ex-2' }), /不能產生解析/);
  assert.throws(() => Ex.api('me', 'explain', { id: 'nope' }), /找不到/);
});

// ---------- 每日排程：考古題優先、類別平衡（規格 5.2） ----------
t('新題：至少一半來自考古題；缺的類別優先；沒有作答紀錄就不判斷', () => {
  const mk = (id, ch, topic, zone, seen) => S.studyQ_([id, 'mcq', ch, '', topic, 'Q', JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用', '', '', '', zone || '', (seen || []).join(','), '']);
  const qs = [];
  for (let i = 0; i < 6; i++) qs.push(mk('n' + i, 0, '結石'));                       // 一般題
  for (let i = 0; i < 4; i++) qs.push(mk('x' + i, 0, '結石', '考古題'));              // 考古題區
  qs.push(mk('m1', 0, '感染', '', ['106', '110']));                                    // 出現 2 次
  const set = { daily: 10, newMax: 5 };
  let p = S.studyPlan_({ qs, st: {}, ch: {}, set, today: '2026-12-03', log: [] });
  const ids = Array.from(p.fresh).map(q => q.id);
  assert.strictEqual(ids.length, 5);
  assert.ok(ids.filter(id => id[0] === 'x' || id === 'm1').length >= 3, '至少一半（5 題中 3 題）考古題：' + ids);
  // 考古題不夠一半時：有幾題給幾題
  p = S.studyPlan_({ qs: qs.filter(q => q.id[0] !== 'x'), st: {}, ch: {}, set, today: '2026-12-03', log: [] });
  assert.strictEqual(p.fresh.length, 5); assert.ok(Array.from(p.fresh).some(q => q.id === 'm1'));
  // 類別平衡：近 14 天只做結石 → 感染等其他類缺，感染題優先（其他條件相同）
  const st = S.studyStarved_({ 結石: 40 }, {}, []);
  assert.strictEqual(st['結石'], undefined); assert.strictEqual(st['感染'], true); assert.strictEqual(st['外傷'], true);
  assert.deepStrictEqual(plain(S.studyStarved_({}, {}, [])), {}, '沒有作答紀錄不判斷');
  assert.strictEqual(S.studyStarved_({ 結石: 5, 感染: 5, 外傷: 5, 移植: 5 }, {}, [])['結石'], undefined, '結石 5/20=25% ≥ 12 題占 10% 的一半');
  const qs2 = [mk('a', 0, '結石'), mk('b', 0, '感染'), mk('c', 0, '結石'), mk('d', 0, '結石')];
  p = S.studyPlan_({ qs: qs2, st: {}, ch: {}, set: { daily: 10, newMax: 1 }, today: '2026-12-03', log: [], recent: { 結石: 30 } });
  assert.strictEqual(p.fresh[0].id, 'b', '感染近 14 天沒做，優先');
});

t('進度：12 類雷達與預估得分、考古題掌握度（連續答對 2 次）', () => {
  const mk = (id, ch, topic, year) => S.studyQ_([id, 'mcq', ch, '', topic, 'Q', JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用', '', year || '', '', year ? '考古題' : '', '', '']);
  const qs = [mk('s1', 0, '結石'), mk('s2', 0, '結石'), mk('e1', 0, '感染', '110'), mk('e2', 0, '感染', '110'), mk('e3', 0, '感染', '111')];
  const row = (d, id, ok) => [d + ' 08:00:00', 'me@x', id, '每日', 'A', ok ? '對' : '錯', 5];
  const A = [row('2026-12-01', 's1', true), row('2026-12-01', 's2', true), row('2026-12-02', 's1', false), row('2026-12-02', 's2', true),
    row('2026-12-01', 'e1', false), row('2026-12-02', 'e1', true), row('2026-12-03', 'e1', true), row('2026-12-03', 'e2', true)];
  const P = plain(S.studyProgress_({ qs, ch: [], answers: A, days: {}, mocks: [], set: S.studySettings_([]), today: '2026-12-03' }));
  const ston = P.cats.list.find(c => c.topic === '結石'), inf = P.cats.list.find(c => c.topic === '感染');
  assert.deepStrictEqual([ston.q, ston.n, ston.acc], [12, 4, 75]);   // s1 對、s2 對、s1 錯、s2 對
  assert.deepStrictEqual([inf.n, inf.acc], [4, 75]);
  assert.strictEqual(P.cats.list.length, 12); assert.strictEqual(P.cats.missing.length, 10);
  // 結石 12×0.75×2/3 − 12×0.25/3 = 5；感染 8×0.75×2/3 − 8×0.25/3 = 3.33
  assert.strictEqual(P.cats.est, 8.3); assert.strictEqual(P.cats.max, 80);
  assert.deepStrictEqual([P.pastExam.total, P.pastExam.mastered, P.pastExam.tried, P.pastExam.pct], [3, 1, 2, 33], 'e1 最後兩次都對；e2 只對一次');
  assert.strictEqual(P.pastExam.target, 90); assert.ok(P.pastExam.left > 0);
  assert.strictEqual(P.exam.days > 0, true, '原本的考試倒數還在');
});

t('仿真模考：120 題照 12 類題數＋30 題考古題；真題重考照原順序、1–120 新題 121 起考古題', () => {
  const mk = (id, topic, year, no, zone, seen) => S.studyQ_([id, 'mcq', '', '', topic, id, JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用', '', year || '', no || '', zone || '', (seen || []).join(','), '']);
  const qs = [];
  S.STUDY_CATS.forEach((c, k) => { for (let i = 0; i < 20; i++) qs.push(mk(`n${k}-${i}`, c[0])); });
  for (let i = 0; i < 40; i++) qs.push(mk('o' + i, '結石', '110', 121 + (i % 30), '考古題', i < 5 ? ['108', '110', '111'] : ['110']));
  const P = Array.from(S.studySimPick_({ qs, ch: {}, recent: [] }));
  assert.strictEqual(P.length, 150);
  const nw = P.slice(0, 120), old = P.slice(120);
  assert.ok(nw.every(q => q.zone === '新題') && old.every(q => q.zone === '考古題' && q.id[0] === 'o'));
  S.STUDY_CATS.forEach((c, k) => assert.strictEqual(nw.filter(q => q.id.startsWith(`n${k}-`)).length, c[1], c[0] + ' 題數'));
  assert.deepStrictEqual(nw.map(q => +q.id.slice(1).split('-')[0]).filter((v, i, a) => !i || v !== a[i - 1]), [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11], '照類別順序排');
  // 近 7 天做過的不出
  const P2 = Array.from(S.studySimPick_({ qs, ch: {}, recent: ['n0-0', 'n0-1', 'o0'] }));
  assert.ok(!P2.some(q => ['n0-0', 'n0-1', 'o0'].indexOf(q.id) >= 0));
  // 題庫太小：有幾題出幾題
  assert.strictEqual(S.studySimPick_({ qs: qs.slice(0, 30), ch: {}, recent: [] }).length, 30);
  // 真題重考
  const ex = [mk('e3', '感染', '110', 3), mk('e130', '感染', '110', 130), mk('e1', '結石', '110', 1), mk('f1', '結石', '111', 1), mk('x', '結石', '', 0)];
  const R = Array.from(S.studyRealPick_(ex, 110));
  assert.deepStrictEqual(R.map(q => [q.id, q.zone]), [['e1', '新題'], ['e3', '新題'], ['e130', '考古題']]);
});

t('模考 API：仿真與真題重考的模式、年度清單、正式計分寫入模考分頁', () => {
  const M = makeEnv();
  M.studySetup();
  const row = (id, year, no, ans, zone, topic) => [id, 'mcq', '', '', topic || '結石', id, JSON.stringify(['a', 'b', 'c']), ans, '', '', '考古題 ' + year, '2026-12-01', '啟用', '', year, no, zone, year, '否'];
  [row('r1', '110', 1, 'A', '新題'), row('r2', '110', 2, 'B', '新題'), row('r3', '110', 121, 'C', '考古題'), row('s1', '111', 1, 'A', '新題')].forEach(r => M.sheets['題目'].data.push(r));
  const info = M.api('me', 'mockInfo');
  assert.deepStrictEqual(info.years, [{ year: '110', n: 3 }, { year: '111', n: 1 }]); assert.strictEqual(info.sec, 60);
  assert.throws(() => M.api('me', 'mock', { mode: 'real', year: '105' }), /沒有 105 年/);
  const st = M.api('me', 'mock', { mode: 'real', year: '110' });
  assert.deepStrictEqual([st.mode, st.year, st.n, st.want, st.limit], ['real', '110', 3, 150, 180]);
  assert.deepStrictEqual(st.items.map(x => [x.id, x.zone]), [['r1', '新題'], ['r2', '新題'], ['r3', '考古題']]);
  assert.ok(st.items.every(x => !('ans' in x)));
  const r = M.api('me', 'mockSubmit', { mid: st.mid, answers: { r1: 'A', r2: 'A', r3: 'A' }, conf: { r1: 'sure', r2: 'guess', r3: 'two' }, sec: 90 });
  // 對 +2/3、新題錯 −1/3、考古題錯 −2/3 → 2/3 − 1/3 − 2/3 = −1/3；滿分 2 → −16.7 分
  assert.deepStrictEqual([r.mode, r.year, r.raw, r.score, r.zones.new.pts, r.zones.old.pts], ['real', '110', -0.3, -16.7, 0.3, -0.7]);
  assert.deepStrictEqual([r.guess.n, r.guess.delta], [1, 16.7]);
  assert.deepStrictEqual(r.review.map(x => [x.zone, x.conf]), [['新題', 'sure'], ['新題', 'guess'], ['考古題', 'two']]);
  const mk = M.sheets['模考'].data[1];
  assert.deepStrictEqual([mk[3], mk[6], JSON.parse(mk[7]).year], [-16.7, 'real', '110']);
  const st2 = M.api('me', 'mock', { mode: 'real', year: '110' });
  assert.strictEqual(st2.n, 3, '真題重考不受近 7 天限制');
});

t('沒設 STUDY_SHEET_ID 給清楚的錯誤', () => {
  const X = makeEnv({ props: { STUDY_SHEET_ID: '' } });
  assert.throws(() => X.api('me', 'today'), /STUDY_SHEET_ID/);
});

// ---------- 個人題庫（只有本人看得到） ----------
const mkRow = (id, owner, q) => [id, 'mcq', '', '', '結石', q || id, JSON.stringify(['甲', '乙', '丙', '丁', '戊']), 'B', '', '', '公用', '2026-12-01', '啟用', '', '', '', '', '', '', owner || ''];
t('個人題庫：上傳後只有本人看得到今日題目、模考、統計；別人與公用題庫互不影響', () => {
  const E = makeEnv();
  E.studySetup();
  E.sheets['題目'].data.push(mkRow('pub1', '', '公用題一'));
  const up = E.api('me', 'upload', { kind: 'mcq', rows: [
    { q: '個人題一？', opts: ['(A) 甲', 'B. 乙', '丙', '丁', '戊'], ans: 'c', topic: '結石', year: '114', no: 125, exp: '' },
    { q: '個人題二（沒答案）', opts: ['甲', '乙', '丙', '丁', '戊'], ans: '送分', topic: '亂寫的主題' },
    { q: '個人題一？', opts: ['甲', '乙'], ans: 'A' },
    { q: '', opts: ['甲', '乙'], ans: 'A' },
    { q: '只有一個選項', opts: ['甲'], ans: 'A' },
    { q: '病歷號 12345678 的病人', opts: ['甲', '乙'], ans: 'A' }] });
  assert.strictEqual(up.added, 2); assert.strictEqual(up.review, 1); assert.strictEqual(up.noTopic, 1);
  assert.strictEqual(up.badN, 4, '重複、空題目、選項不足、病歷號都擋下');
  assert.ok(up.bad.some(x => /病歷號/.test(x.why)));
  const row = E.sheets['題目'].data.find(r => r[5] === '個人題一？');
  assert.strictEqual(row[19], 'r3@example.com'); assert.strictEqual(row[7], 'C'); assert.strictEqual(row[16], '考古題', '題號 > 120 是考古題區');
  assert.deepStrictEqual(plain(JSON.parse(row[6])), ['甲', '乙', '丙', '丁', '戊'], '選項前面的 (A)、B. 會去掉');
  // 本人看得到，別人看不到
  const mine = E.api('me', 'today', {}), other = E.api('other', 'today', {});
  assert.strictEqual(mine.bank, 2, '公用 1＋個人 1（沒答案的待查不出）');
  assert.strictEqual(other.bank, 1, '別人只看得到公用題庫');
  assert.ok(!other.items.concat(other.items).some(x => /個人題/.test(x.q)));
  assert.strictEqual(E.api('other', 'mockInfo').bank, 1);
  assert.strictEqual(E.api('me', 'mockInfo').bank, 2);
  const pid = row[0];
  assert.throws(() => E.api('other', 'answer', { id: pid, choice: 'C' }), /找不到這題/);
  assert.throws(() => E.api('other', 'flag', { id: pid, reason: 'x' }), /找不到這題/);
  assert.throws(() => E.api('other', 'explain', { id: pid }), /找不到這題/);
  assert.strictEqual(E.api('me', 'answer', { id: pid, choice: 'C' }).correct, true);
  // 重傳同一題＝更新，不重複
  const up2 = E.api('me', 'upload', { kind: 'mcq', rows: [{ q: '個人題一？', opts: ['甲', '乙', '丙', '丁', '戊'], ans: 'D' }] });
  assert.strictEqual(up2.added, 0); assert.strictEqual(up2.updated, 1);
  assert.strictEqual(E.api('me', 'bank').mcq, 2); assert.strictEqual(E.api('other', 'bank').mcq, 0);
  // 刪除只刪自己的
  E.api('other', 'upload', { kind: 'mcq', rows: [{ q: '別人的題', opts: ['甲', '乙'], ans: 'A' }] });
  const del = E.api('me', 'bankDelete', { kind: 'all' });
  assert.strictEqual(del.mcq, 2);
  assert.strictEqual(E.api('other', 'bank').mcq, 1, '別人的還在');
  assert.ok(E.sheets['題目'].data.some(r => r[0] === 'pub1'), '公用題還在');
  assert.strictEqual(E.api('me', 'today', {}).bank, 1);
});

t('個人口試題庫：只有本人用，口試依據會放進「考官曾問過」', () => {
  const E = makeEnv();
  E.studySetup();
  E.sheets['必背'].data.push(['', '假項目', '假內容', '', '']);
  E.sheets['題目'].data.push(mkRow('pub1', '', '公用題一'));
  const up = E.api('me', 'upload', { kind: 'oral', rows: [{ q: '個人口試題：結石合併敗血症怎麼處理？', pts: '先引流', topic: '結石', year: '113' }, { q: '個人口試題：結石合併敗血症怎麼處理？' }] });
  assert.strictEqual(up.added, 1); assert.strictEqual(up.badN, 1);
  assert.strictEqual(E.api('me', 'bank').oral, 1); assert.strictEqual(E.api('other', 'bank').oral, 0);
  const seen = [];
  E.aiCall_ = (parts) => { seen.push(parts[0].text); throw new Error('stop'); };
  assert.throws(() => E.api('me', 'oral', { topic: '結石' }), /stop/);
  assert.ok(/考官曾問過：個人口試題/.test(seen[0]), '本人的口試題進了依據');
  seen.length = 0;
  assert.throws(() => E.api('other', 'oral', { topic: '結石' }), /stop/);
  assert.ok(!/個人口試題/.test(seen[0]), '別人的依據不含這題');
  assert.strictEqual(E.api('me', 'bankDelete', { kind: 'oral' }).oral, 1);
  assert.strictEqual(E.api('me', 'bank').oral, 0);
});

t('個人題庫：一次上傳超過上限擋下、空的擋下', () => {
  const E = makeEnv();
  E.studySetup();
  assert.throws(() => E.api('me', 'upload', { kind: 'mcq', rows: [] }), /沒有收到/);
  assert.throws(() => E.api('me', 'upload', { kind: 'mcq', rows: new Array(1501).fill({ q: 'x' }) }), /最多上傳/);
});

// ---------- 口試：病例庫、正式格式、公用／私人 ----------
const CASE = { q: '假病例：陰囊急性疼痛的年輕男性', topic: '男性學（含生殖）', hx: '16 歲男性，突發左陰囊劇痛 3 小時。無發燒。', ddx: '睪丸扭轉；副睪炎\n睪丸附屬物扭轉', work: '陰囊超音波都卜勒\n尿液分析', img: '左睪丸血流消失', stage: '', tx: '緊急手術探查並固定', comp: '睪丸壞死；對側固定', fu: '', src: '回憶錄 113', status: '已審' };
t('病例庫：上傳（自己的、已審／草稿）、別人看不到、依類別抽、30 天不重複', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['必背'].data.push(['', '假項目', '假內容', '', '']);
  const up = E.api('me', 'upload', { kind: 'case', rows: [CASE, Object.assign({}, CASE, { q: '假病例二：草稿', status: '草稿' }), { q: '沒有病史', hx: '' }, Object.assign({}, CASE, { q: '含病歷號', hx: '病歷號 12345678' })] });
  assert.strictEqual(up.added, 2); assert.strictEqual(up.badN, 2);
  assert.strictEqual(E.api('me', 'cases').list.length, 2); assert.strictEqual(E.api('other', 'cases').list.length, 0);
  assert.strictEqual(E.api('me', 'bank').cases, 2);
  assert.strictEqual(E.api('me', 'upload', { kind: 'case', rows: [CASE] }).updated, 1, '同標題重傳＝更新');
  const info = E.api('me', 'oralInfo');
  assert.strictEqual(info.cases.ok, 1); assert.strictEqual(info.cases.draft, 1);
  assert.strictEqual(info.due.length, 6, '本月必考急症都還沒練');
  // 病例庫模式：不呼叫 AI；階段題目是固定句型，要點取自卡片
  E.aiCall_ = () => { throw new Error('不該呼叫 AI 出題'); };
  const r = E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）' });
  assert.strictEqual(r.title, '假病例：陰囊急性疼痛的年輕男性'); assert.strictEqual(r.cc, '16 歲男性，突發左陰囊劇痛 3 小時。');
  assert.ok(/鑑別診斷/.test(r.q));
  // 草稿不會被抽、其他類別沒有
  assert.throws(() => E.api('me', 'oral', { source: 'bank', topic: '結石' }), /沒有符合/);
  // 評分用假 AI：答完 5 階段寫口試分頁（含病例 id、模式），之後 30 天內不重複
  let evals = 0; E.aiCall_ = () => ({ complete: true, followup: '', score: 8, hit: ['a'], missed: [{ point: '漏掉的', refs: ['S1'], general: false }], comment: '不錯' });
  let out; for (let i = 0; i < 5; i++) out = E.api('me', 'oralAnswer', { oid: r.oid, text: '我的回答' + i });
  assert.strictEqual(out.summary.total, 40);
  assert.ok(out.summary.missed[0].src.indexOf('回憶錄 113') >= 0, '出處是卡片的出處');
  const row = E.sheets['口試'].data[E.sheets['口試'].data.length - 1];
  assert.ok(/^c/.test(row[7])); assert.strictEqual(row[8], '病例庫');
  assert.throws(() => E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）' }), /沒有符合/, '30 天內不重複');
  E.setToday('2027-01-10');
  assert.strictEqual(E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）' }).title, '假病例：陰囊急性疼痛的年輕男性');
});

t('病例庫：草稿改已審、刪除只限自己的；公用病例（建立者空白）大家都能練但不能改', () => {
  const E = makeEnv(); E.studySetup();
  E.api('me', 'upload', { kind: 'case', rows: [Object.assign({}, CASE, { status: '草稿' })] });
  const id = E.api('me', 'cases').list[0].id;
  assert.throws(() => E.api('other', 'caseSet', { id, status: '已審' }), /找不到這張/);
  E.api('me', 'caseSet', { id, status: '已審' });
  assert.strictEqual(E.api('me', 'oralInfo').cases.ok, 1);
  E.sheets['病例'].data.push(['pub-c1', '結石', '公用假病例', '50 歲男性腰痛。', '輸尿管結石', 'CT', '', '', '輸尿管鏡', '敗血症', '', '範本', '', '已審', '2026-12-01']);
  assert.strictEqual(E.api('other', 'cases').list.length, 1, '別人看得到公用病例');
  assert.strictEqual(E.api('other', 'bank').casesPublic, 1);
  assert.throws(() => E.api('other', 'caseSet', { id: 'pub-c1', status: '刪除' }), /找不到這張/);
  E.aiCall_ = () => { throw new Error('x'); };
  assert.strictEqual(E.api('other', 'oral', { source: 'bank', topic: '結石' }).title, '公用假病例');
  // 範圍：只用私人 → 別人沒有；只用公用 → 本人用不到自己的
  assert.throws(() => E.api('other', 'oral', { source: 'bank', topic: '結石', scope: 'mine' }), /沒有符合/);
  assert.throws(() => E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）', scope: 'public' }), /沒有符合/);
  assert.strictEqual(E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）', scope: 'mine' }).title, CASE.q.replace('假病例：', '假病例：'));
  E.api('me', 'caseSet', { id, status: '刪除' });
  assert.strictEqual(E.api('me', 'cases').list.length, 1);
});

t('口試題：公用（擁有者空白）＋私人，範圍可選', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['口試題庫'].data.push(['', '結石', '公用口試題：結石合併敗血症', '先引流', '回憶錄', '112', '2026-12-01']);
  E.api('me', 'upload', { kind: 'oral', rows: [{ q: '私人口試題：輸尿管結石', topic: '結石' }] });
  assert.strictEqual(E.api('me', 'bank').oral, 1); assert.strictEqual(E.api('me', 'bank').oralPublic, 1);
  assert.strictEqual(E.api('other', 'bank').oral, 0); assert.strictEqual(E.api('other', 'bank').oralPublic, 1);
  const seen = []; E.aiCall_ = p => { seen.push(p[0].text); throw new Error('stop'); };
  assert.throws(() => E.api('other', 'oral', { topic: '結石' }), /stop/);
  assert.ok(/公用口試題/.test(seen[0]) && !/私人口試題/.test(seen[0]));
  seen.length = 0; assert.throws(() => E.api('me', 'oral', { topic: '結石', scope: 'mine' }), /stop/);
  assert.ok(/私人口試題/.test(seen[0]) && !/公用口試題/.test(seen[0]));
  seen.length = 0; assert.throws(() => E.api('me', 'oral', { topic: '結石', scope: 'public' }), /stop/);
  assert.ok(/公用口試題/.test(seen[0]) && !/私人口試題/.test(seen[0]));
});

t('正式格式：每站分鐘數、站數、兩位考官輪流、時間到結束（沒答的 0 分、要點全算漏掉）', () => {
  const E = makeEnv(); E.studySetup();
  E.api('me', 'upload', { kind: 'case', rows: [CASE] });
  E.aiCall_ = () => { throw new Error('x'); };
  E.sheets['設定'].data[1][6] = 12; E.sheets['設定'].data[1][7] = 2;
  const info = E.api('me', 'oralInfo'); assert.strictEqual(info.min, 12); assert.strictEqual(info.n, 2); assert.strictEqual(info.ex, 1);
  const r = E.api('me', 'oral', { source: 'bank', formal: true, examiners: 2, station: 0 });
  assert.strictEqual(r.formal.min, 12); assert.strictEqual(r.formal.n, 2); assert.strictEqual(r.formal.ex, 2);
  assert.ok(/考官甲/.test(r.examiner)); assert.ok(r.deadline > Date.now() + 11 * 60000 && r.deadline < Date.now() + 13 * 60000);
  const prompts = []; E.aiCall_ = p => { prompts.push(p[0].text); return { complete: true, followup: '', score: 6, hit: [], missed: [{ point: '要點', refs: ['S1'], general: false }], comment: 'ok' }; };
  E.api('me', 'oralAnswer', { oid: r.oid, text: '答一' });
  assert.ok(/考官甲/.test(prompts[0]));
  const end = E.api('me', 'oralEnd', { oid: r.oid });
  assert.strictEqual(end.summary.scores.join('/'), '6/0/0/0/0'); assert.strictEqual(end.summary.timeout, true);
  assert.ok(end.summary.missed.filter(m => m.stage === '檢查').length >= 2, '沒答的階段，要點全算漏掉');
  const row = E.sheets['口試'].data[E.sheets['口試'].data.length - 1];
  assert.ok(/正式 1\/2 站・兩位考官・時間到/.test(row[8]));
  assert.throws(() => E.api('me', 'oralAnswer', { oid: r.oid, text: '再答' }), /找不到這場口試/);
  // 逾時送出回答：直接結束
  E.sheets['口試'].data.length = 1;
  const r2 = E.api('me', 'oral', { source: 'bank', formal: true, station: 1 });
  vm.runInContext('globalThis.__d=Date.now;Date.now=()=>globalThis.__d()+20*60000', E);
  try { assert.strictEqual(E.api('me', 'oralAnswer', { oid: r2.oid, text: '太晚' }).summary.timeout, true); } finally { vm.runInContext('Date.now=globalThis.__d', E); }
});

t('必考急症：本月沒練過的優先出，練過就不再優先；AI 出題帶上急症主題；沒資料就照一般方式出', () => {
  const E = makeEnv(); E.studySetup();
  const due0 = E.studyEmergDue_([], 'r3@example.com', '2026-12-10').map(x => x.name);
  assert.strictEqual(due0.length, 6);
  const hist = [['2026-12-02 09:00:00', 'r3@example.com', '男性學（含生殖）', '睪丸扭轉的病例｜16 歲'], ['2026-11-30 09:00:00', 'r3@example.com', '外傷', '腎臟外傷']];
  const due = E.studyEmergDue_(hist, 'r3@example.com', '2026-12-10').map(x => x.name);
  assert.ok(due.indexOf('睪丸扭轉') < 0, '這個月練過'); assert.ok(due.indexOf('腎臟外傷') >= 0, '上個月的不算'); assert.strictEqual(due.length, 5);
  assert.strictEqual(E.studyEmergDue_(hist, 'r1@example.com', '2026-12-10').length, 6, '別人的紀錄不算');
  // AI 路徑：有「男性學」資料 → 出題 prompt 帶急症
  E.sheets['必背'].data.push(['', '假項目', '假內容', '', '']);
  E.sheets['題目'].data.push(['x1', 'mcq', '', '', '男性學（含生殖）', '假題？', JSON.stringify(['甲', '乙']), 'A', '', '', '', '2026-12-01', '啟用', '', '', '', '', '', '', '']);
  const seen = []; E.aiCall_ = p => { seen.push(p[0].text); throw new Error('stop'); };
  assert.throws(() => E.api('me', 'oral', {}), /stop/);
  assert.ok(/病例的疾病必須是：睪丸扭轉/.test(seen[0]));
});

// ---------- 口試：6 項評分、延後評分、依據包、影像 ----------
t('依據包：總字數上限、編號重排、已審病例與口試題會進去', () => {
  const E = makeEnv(); E.studySetup();
  const big = i => ({ text: 'x'.repeat(900) + i, src: 's' });
  const L = E.studyPackTrim_(new Array(40).fill(0).map((_, i) => big(i)), 20000);
  assert.ok(L.length > 15 && L.length < 40); assert.strictEqual(L[0].id, 'S1'); assert.strictEqual(L[L.length - 1].id, 'S' + L.length);
  assert.ok(L.reduce((a, x) => a + x.text.length + x.src.length + 12, 0) <= 20000);
  // 實際出題：很多必背＋已審病例，送出的依據不超過上限
  for (let i = 0; i < 60; i++) E.sheets['必背'].data.push(['', '項目' + i, '內容'.repeat(300), '', '']);
  E.api('me', 'upload', { kind: 'case', rows: [Object.assign({}, CASE, { topic: '手術及併發症' })] });
  const seen = []; E.aiCall_ = p => { seen.push(p[0].text); throw new Error('stop'); };
  assert.throws(() => E.api('me', 'oral', { topic: '手術及併發症' }), /stop/);
  assert.ok(seen[0].length < 20000 + 3000, '依據包受上限限制，prompt 總長 ' + seen[0].length);
  assert.ok(/病例庫 回憶錄 113/.test(seen[0]), '同類已審病例當依據');
});

const evalFake = (o) => () => Object.assign({ complete: true, followup: '', score: 6, hx: -1, comm: 8, hit: [], missed: [{ point: '漏', refs: ['S1'], general: false }], comment: 'ok' }, o || {});
t('6 項評分表：病史、鑑別診斷、檢查、治療、併發症、溝通；寫進口試分頁；進度頁有趨勢與最弱一項', () => {
  const E = makeEnv(); E.studySetup();
  E.api('me', 'upload', { kind: 'case', rows: [CASE] });
  let n = 0;
  E.aiCall_ = () => { n++; return { complete: true, followup: '', score: n === 1 ? 9 : 5, hx: n <= 2 ? 7 : -1, comm: n === 5 ? 2 : 8, hit: [], missed: [], comment: 'c' }; };
  const r = E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）' });
  let out; for (let i = 0; i < 5; i++) out = E.api('me', 'oralAnswer', { oid: r.oid, text: '答' + i });
  const d = {}; out.summary.dims.forEach(x => { d[x.k] = x.v; });
  assert.deepStrictEqual(plain(d), { 病史: 7, 鑑別診斷: 9, 檢查: 5, 治療: 5, 併發症: 5, 溝通: 6.8 });
  const row = E.sheets['口試'].data[E.sheets['口試'].data.length - 1];
  assert.strictEqual(JSON.parse(row[9]).鑑別診斷, 9);
  assert.strictEqual(E.api('me', 'progress').oral.n, 1);
  assert.strictEqual(E.api('me', 'progress').oral.lowest, '', '場次不到 2 場不判斷最弱');
  // 再考一場，溝通最低
  E.setToday('2027-01-20');
  n = 0; E.aiCall_ = () => { n++; return { complete: true, followup: '', score: 8, hx: 8, comm: 3, hit: [], missed: [], comment: 'c' }; };
  const r2 = E.api('me', 'oral', { source: 'bank', topic: '男性學（含生殖）' });
  for (let i = 0; i < 5; i++) E.api('me', 'oralAnswer', { oid: r2.oid, text: '答' + i });
  const pr = E.api('me', 'progress').oral;
  assert.strictEqual(pr.n, 2); assert.strictEqual(pr.lowest, '溝通'); assert.strictEqual(pr.recent.length, 2);
  assert.strictEqual(E.api('other', 'progress').oral.n, 0);
  assert.strictEqual(E.api('me', 'oralInfo').weak, '溝通');
  // 下次 AI 出題偏重最弱的一項
  E.sheets['必背'].data.push(['', '假項目', '假內容', '', '']);
  E.sheets['題目'].data.push(['x1', 'mcq', '', '', '結石', '假題？', JSON.stringify(['甲', '乙']), 'A', '', '', '', '2026-12-01', '啟用', '', '', '', '', '', '', '']);
  const seen = []; E.aiCall_ = p => { seen.push(p[0].text); throw new Error('stop'); };
  assert.throws(() => E.api('me', 'oral', { topic: '結石' }), /stop/);
  assert.ok(/特別加強考核「溝通」/.test(seen[0]));
});

t('正式格式延後評分：考試中不呼叫 AI，按「產生回饋」才送出逐字稿；時間到也一樣；中途失敗可重試', () => {
  const E = makeEnv(); E.studySetup();
  E.api('me', 'upload', { kind: 'case', rows: [CASE] });
  let calls = 0; E.aiCall_ = () => { calls++; throw new Error('考試中不該呼叫 AI'); };
  const r = E.api('me', 'oral', { source: 'bank', formal: true, defer: true, topic: '男性學（含生殖）' });
  assert.strictEqual(r.defer, true);
  let o = E.api('me', 'oralAnswer', { oid: r.oid, text: '第一階段' });
  assert.strictEqual(o.stage, 1); assert.strictEqual(o.follow, false);
  o = E.api('me', 'oralAnswer', { oid: r.oid, text: '第二階段' });
  assert.strictEqual(o.stage, 2);
  assert.throws(() => E.api('me', 'oralFeedback', { oid: r.oid }), /還沒考完/);
  o = E.api('me', 'oralEnd', { oid: r.oid });   // 時間到收卷
  assert.strictEqual(o.pending, true); assert.strictEqual(calls, 0);
  assert.strictEqual(E.sheets['口試'].data.length, 1, '還沒評分不寫口試分頁');
  let k = 0; E.aiCall_ = () => { k++; if (k === 2) throw new Error('AI 暫時失敗'); return { complete: true, followup: '', score: 7, hx: 5, comm: 6, hit: [], missed: [], comment: 'ok' }; };
  E.sheets['口試'].data.length = 1;
  assert.throws(() => E.api('me', 'oralFeedback', { oid: r.oid }), /AI 暫時失敗/);
  k = 100; E.aiCall_ = () => { k++; return { complete: true, followup: '', score: 7, hx: 5, comm: 6, hit: [], missed: [], comment: 'ok' }; };
  const fb = E.api('me', 'oralFeedback', { oid: r.oid });
  assert.strictEqual(fb.summary.scores.join('/'), '7/7/0/0/0', '沒答的 0 分');
  assert.strictEqual(fb.summary.timeout, true);
  assert.ok(/延後|正式/.test(E.sheets['口試'].data[1][8]));
  assert.throws(() => E.api('me', 'oralFeedback', { oid: r.oid }), /找不到這場口試/);
  // 全部答完：pending，不用等時間到
  E.setToday('2027-02-20');
  const r3 = E.api('me', 'oral', { source: 'bank', formal: true, defer: true, topic: '男性學（含生殖）' });
  let q; for (let i = 0; i < 5; i++) q = E.api('me', 'oralAnswer', { oid: r3.oid, text: '答' + i });
  assert.strictEqual(q.pending, true);
  assert.strictEqual(E.api('me', 'oralFeedback', { oid: r3.oid }).summary.scores.filter(x => x === 7).length, 5);
});

const IMG = { url: 'https://example.com/ct1.png', topic: '結石', kind: 'ct', q: '', ans: '左輸尿管近端結石合併水腎', src: '教科書圖 12.3' };
t('影像判讀：連結檢查（https、不收 IP／院內）、Drive 連結轉縮圖、上傳只有本人、答案要按看答案、Leitner', () => {
  const E = makeEnv(); E.studySetup();
  assert.strictEqual(E.studyImgUrl_('http://example.com/a.png'), ''); assert.strictEqual(E.studyImgUrl_('https://10.1.2.3/a.png'), '');
  assert.strictEqual(E.studyImgUrl_('https://pacs.hospital.org/a'), ''); assert.strictEqual(E.studyImgUrl_('https://intranet/a'), '');
  assert.strictEqual(E.studyImgUrl_('https://drive.google.com/file/d/1AbCdEfGhIjKlMn/view?usp=sharing'), 'https://drive.google.com/thumbnail?id=1AbCdEfGhIjKlMn&sz=w1200');
  const up = E.api('me', 'upload', { kind: 'img', rows: [IMG, Object.assign({}, IMG, { url: 'https://pacs.hospital.org/x.png' }), Object.assign({}, IMG, { url: 'https://example.com/ct2.png', ans: '' }),
    Object.assign({}, IMG, { url: 'https://example.com/kub.png', kind: 'KUB', ans: '病歷號 12345678' })] });
  assert.strictEqual(up.added, 1); assert.strictEqual(up.badN, 3);
  const row = E.sheets['影像'].data[1]; assert.strictEqual(row[3], 'CT'); assert.strictEqual(row[7], 'r3@example.com');
  assert.strictEqual(E.api('me', 'bank').imgs, 1); assert.strictEqual(E.api('other', 'bank').imgs, 0);
  assert.throws(() => E.api('other', 'img', {}), /沒有符合/);
  const x = E.api('me', 'img', {}); assert.ok(!('ans' in x), '還沒看答案不給答案'); assert.strictEqual(x.q, '這張影像的重點發現與診斷？');
  assert.throws(() => E.api('other', 'imgAnswer', { id: x.id }), /找不到/);
  const a = E.api('me', 'imgAnswer', { id: x.id, ok: true });
  assert.strictEqual(a.ans, IMG.ans); assert.strictEqual(a.box, 1);
  assert.strictEqual(E.api('me', 'img', {}).due, 0, '答對後明天才到期');
  E.setToday('2026-12-04'); assert.strictEqual(E.api('me', 'img', {}).due, 1);
  assert.throws(() => E.api('me', 'img', { kind: 'MRI' }), /沒有符合/);
  // 公用影像（建立者空白）大家都看得到
  E.sheets['影像'].data.push(['ipub', 'https://example.com/pub.png', '感染', 'MRI', '公用題', '答', '', '', '啟用', '2026-12-01']);
  assert.strictEqual(E.api('other', 'img', {}).id, 'ipub'); assert.strictEqual(E.api('other', 'bank').imgsPublic, 1);
  assert.strictEqual(E.api('me', 'bankDelete', { kind: 'img' }).imgs, 1);
  assert.ok(E.sheets['影像'].data.some(r => r[0] === 'ipub'));
});

t('內建公開影像題：沒上傳也有題、欄位與授權齊全、可依種類類別挑、試算表同 id 可以停用、沒裝新檔也不壞', () => {
  const E = makeEnv({ img: true }); E.studySetup();
  const L = plain(E.studyImgSeed_()), cats = E.STUDY_CATS.map(c => c[0]), ids = {};
  assert.ok(L.length >= 60);
  L.forEach(x => {
    assert.ok(!ids[x.id], '重複 ' + x.id); ids[x.id] = 1;
    assert.ok(cats.includes(x.topic), x.id + ' 類別 ' + x.topic); assert.strictEqual(E.studyImgKind_(x.kind), x.kind);
    assert.strictEqual(E.studyImgUrl_(x.url), x.url); assert.ok(/^https:\/\/pmc-oa-opendata\.s3\.amazonaws\.com\/PMC\d+\.\d+\/[^\/]+\.(jpe?g|png|gif)$/i.test(x.url), x.url);
    assert.ok(x.q && /\n看圖：.+\n考點：/.test(x.ans), x.id);
    assert.ok(/https:\/\/(doi\.org\/10\.|www\.ncbi\.nlm\.nih\.gov\/pmc\/articles\/PMC\d).+（CC (BY \d\.\d|BY|0)，/.test(x.src) || /（CC0，/.test(x.src), '出處與授權 ' + x.src);
  });
  cats.forEach(c => assert.ok(L.some(x => x.topic === c), '沒有 ' + c));
  ['KUB', '尿路攝影', 'VCUG', '超音波', 'CT', 'MRI', '血管攝影', '尿路動力學', '核醫', '病理', '結石分析', '尿液鏡檢', '內視鏡'].forEach(k => {
    const x = E.api('me', 'img', { kind: k }); assert.strictEqual(x.kind, k); assert.ok(!('ans' in x) && !('src' in x), '看答案前不給答案和出處（論文題目會洩題）');
  });
  const x = E.api('me', 'img', { topic: '移植' }), a = E.api('me', 'imgAnswer', { id: x.id, ok: true });
  assert.ok(a.ans && a.src && a.box === 1); assert.strictEqual(E.api('me', 'bank').imgsPublic, L.length); assert.strictEqual(E.api('me', 'bank').imgs, 0);
  const row = E.sheets['影像'].data[0].map(() => ''); row[0] = L[0].id; row[1] = L[0].url; row[5] = 'x'; row[8] = '暫停'; E.sheets['影像'].data.push(row);
  assert.strictEqual(E.api('me', 'img', {}).total, L.length - 1);
  const E2 = makeEnv(); E2.studySetup(); assert.throws(() => E2.api('me', 'img', {}), /沒有符合/);
});

t('科內影像：只有科內帳號抽得到、讀得到圖；不洩漏答案與檔案位置；zip 取單張；只讀指定資料夾；上傳不能填 drive:', () => {
  const E = makeEnv(); E.studySetup();
  const Z = 'fakeZip_00001', F = 'fakeJpg_00001', X = 'fakeOther_001';
  const add = (id, url, st) => E.sheets['科內影像'].data.push([id, url, '結石', '結石分析', '假題目\n(A) 甲', '假答案', '假出處', '', st || '啟用', '2026-12-23']);
  add('z1', 'drive:' + Z + '/b.jpg'); add('z2', 'drive:' + Z + '/none.jpg'); add('f1', 'drive:' + F); add('x1', 'drive:' + X); add('off', 'drive:' + F, '暫停'); add('web', 'https://example.com/a.jpg');
  const blob = (name, s, type) => ({ getName: () => name, getBytes: () => s, getContentType: () => type, setContentType() { return this; } });
  const files = { [Z]: ['專科讀書 科內影像（請勿分享）', blob('p.zip', '', 'application/zip')], [F]: ['專科讀書 科內影像（請勿分享）', blob('f.jpg', 'FF', 'image/jpeg')], [X]: ['別的資料夾', blob('x.jpg', 'XX', 'image/jpeg')] };
  let reads = 0;
  E.DriveApp = { getFileById: id => { reads++; let n = 0; return { getParents: () => ({ hasNext: () => n < 1, next: () => { n++; return { getName: () => files[id][0] }; } }), getBlob: () => files[id][1] }; } };
  E.Utilities.unzip = () => [blob('a.jpg', 'AA'), blob('dir/b.jpg', 'BB')]; E.Utilities.base64Encode = s => 'b64' + s;
  const x = E.api('me', 'img', { kind: '結石分析' });
  assert.strictEqual(x.total, 4); assert.strictEqual(x.pic, true); assert.strictEqual(x.url, ''); assert.ok(!('ans' in x) && !('src' in x));
  assert.ok(!/fakeZip|fakeJpg|fakeOther/.test(JSON.stringify(x)));
  assert.deepStrictEqual(E.api('me', 'imgPic', { id: 'z1' }), { id: 'z1', src: 'data:image/jpeg;base64,b64BB' });
  assert.strictEqual(E.api('me', 'imgPic', { id: 'f1' }).src, 'data:image/jpeg;base64,b64FF');
  assert.throws(() => E.api('me', 'imgPic', { id: 'z2' }), /沒有 none/); assert.throws(() => E.api('me', 'imgPic', { id: 'x1' }), /不在科內影像資料夾/);
  ['off', 'web', 'nope'].forEach(id => assert.throws(() => E.api('me', 'imgPic', { id }), /找不到/));
  const a = E.api('me', 'imgAnswer', { id: 'z1', ok: true }); assert.strictEqual(a.ans, '假答案'); assert.strictEqual(a.box, 1);
  reads = 0;
  assert.throws(() => E.api('guest', 'img', {}), /沒有符合/); assert.throws(() => E.api('guest', 'imgPic', { id: 'z1' }), /找不到/); assert.throws(() => E.api('guest', 'imgAnswer', { id: 'z1' }));
  assert.strictEqual(reads, 0, '外院帳號不能碰到檔案');
  const up = E.api('me', 'upload', { kind: 'img', rows: [Object.assign({}, IMG, { url: 'drive:' + Z + '/b.jpg' })] }); assert.strictEqual(up.added, 0);
  add('pub', 'drive:' + F, '公開');
  const g = E.api('guest', 'img', {}); assert.strictEqual(g.id, 'pub'); assert.strictEqual(g.total, 1);
  assert.ok(/b64FF$/.test(E.api('guest', 'imgPic', { id: 'pub' }).src)); assert.throws(() => E.api('guest', 'imgPic', { id: 'z1' }), /找不到/);
  E.sheets['影像'].data.push(['u1', 'drive:' + F, '結石', 'CT', 'q', 'a', '', 'x@gmail.com', '啟用', '']);
  assert.throws(() => E.api('guest', 'imgPic', { id: 'u1' }), /找不到/);
});

const qRow = (id, topic, ans, owner, q) => [id, 'mcq', '', '', topic, q || ('假題目 ' + id + ' -blocker 12'), JSON.stringify(['甲', '乙', '丙', '丁']), ans, '', '', '考古題 999', '2026-12-01', '啟用', '', '999', 130, '考古題', '999', '否', owner || ''];
t('更正答案 A/C 兩個都算對；Symbol 字元轉 α、→；筆記系統的分類對到 12 類', () => {
  const E = makeEnv(); E.studySetup();
  assert.strictEqual(E.studyAnsNorm_('C or A', 4), 'A/C'); assert.strictEqual(E.studyAnsNorm_('Ｂ', 4), 'B'); assert.strictEqual(E.studyAnsNorm_('E', 4), ''); assert.strictEqual(E.studyAnsNorm_('送分', 5), '');
  E.sheets['題目'].data.push(qRow('m1', '結石', 'A/C'));
  const q = E.studyQ_(E.sheets['題目'].data[E.sheets['題目'].data.length - 1]);
  assert.ok(E.studyUsable_(q)); assert.ok(/α-blocker 1→2/.test(q.q), q.q);
  assert.strictEqual(E.api('me', 'answer', { id: 'm1', choice: 'C' }).correct, true);
  assert.strictEqual(E.api('other', 'answer', { id: 'm1', choice: 'B' }).correct, false);
  assert.strictEqual(E.studyTopic_({ topic: '排尿障礙與婦女泌尿' }, {}), '排尿功能障礙＆女性泌尿');
  assert.strictEqual(E.studyTopic_({ topic: '腎臟移植' }, {}), '移植');
  const sc = E.studyMockScore_([{ id: 'm1', zone: '考古題', ans: 'A/C', topic: '結石', ch: 0 }], { m1: 'A' }, {}, {});
  assert.strictEqual(sc.ok, 1);
});

t('AI 補主題：公用題只有管理員能補、個人題只補自己的、AI 回錯的類別不寫', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['題目'].data.push(qRow('p1', '', 'A'), qRow('p2', '', 'B'), qRow('p3', '其他', 'B'), qRow('u1', '', 'A', 'r3@example.com'), qRow('u2', '', 'A', 'r1@example.com'));
  const prompts = [];
  E.aiCall_ = (c) => { prompts.push(c[0].text); return { items: [{ id: 'p1', cat: '結石' }, { id: 'p2', cat: '亂寫的' }, { id: 'u1', cat: '小兒' }, { id: 'u2', cat: '外傷' }] }; };
  assert.strictEqual(E.api('me', 'bank').noTopic, 1, '一般人只看到自己的');
  let r = E.api('me', 'classify', {});
  assert.deepStrictEqual([r.done, r.left], [1, 0]);
  assert.ok(prompts[0].indexOf('[u1]') >= 0 && prompts[0].indexOf('[p1]') < 0 && prompts[0].indexOf('[u2]') < 0);
  const topic = id => E.sheets['題目'].data.find(x => x[0] === id)[4];
  assert.strictEqual(topic('u1'), '小兒泌尿'); assert.strictEqual(topic('u2'), ''); assert.strictEqual(topic('p1'), '');
  E.admin_ = e => e === 'r3@example.com';
  assert.strictEqual(E.api('me', 'bank').noTopic, 2, '管理員多了公用題（「其他」已經對到 12 類，不算）');
  r = E.api('me', 'classify', {});
  assert.deepStrictEqual([r.done, r.left], [1, 1]);
  assert.strictEqual(topic('p1'), '結石'); assert.strictEqual(topic('p2'), '');
});

t('錯題本：只列自己答錯的、穩定答對的移出、盲點只有本人、相關必背依關鍵字', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['題目'].data.push(qRow('w1', '結石', 'B', '', '有關 cystine stone 的治療何者正確'), qRow('w2', '感染', 'A', '', '急性腎盂腎炎假題'), qRow('w3', '外傷', 'A', '', '腎臟外傷假題'));
  E.sheets['必背'].data.push([0, 'Cystine stone 治療', '大量飲水、鹼化尿液（pH > 7）、tiopronin', 12, '假教科書', '結石'], [0, '不相關', 'BCG 灌注副作用', 3, '假'],
    [0, '跨主題只差一點', 'cystine stone 在感染章節', '', '假', '感染']);
  E.api('me', 'answer', { id: 'w1', choice: 'A' }); E.api('me', 'answer', { id: 'w1', choice: 'C' }); E.api('me', 'answer', { id: 'w2', choice: 'B' });
  E.api('other', 'answer', { id: 'w3', choice: 'B' }); E.api('me', 'answer', { id: 'w3', choice: 'A' });
  let w = E.api('me', 'wrong', {});
  assert.deepStrictEqual(w.list.map(x => x.id), ['w1', 'w2']); assert.strictEqual(w.list[0].wrong, 2); assert.strictEqual(w.hard, 1);
  assert.strictEqual(w.topics.find(t => t.topic === '結石').hard, 1);
  assert.deepStrictEqual(E.api('me', 'wrong', { topic: '感染' }).list.map(x => x.id), ['w2']);
  assert.deepStrictEqual(E.api('other', 'wrong', {}).list.map(x => x.id), ['w3']);
  assert.throws(() => E.api('me', 'note', { id: 'w1', note: '病歷號 12345678' }), /沒有存/);
  E.api('me', 'note', { id: 'w1', note: '鹼化尿液 pH>7 才有用' });
  E.api('me', 'note', { id: 'w3', note: '只寫盲點也會列' });
  w = E.api('me', 'wrong', {});
  assert.strictEqual(w.list.find(x => x.id === 'w1').note, '鹼化尿液 pH>7 才有用'); assert.ok(w.list.some(x => x.id === 'w3'));
  assert.strictEqual(E.api('other', 'wrong', {}).list.find(x => x.id === 'w3').note, '', '別人看不到我的盲點');
  E.api('me', 'note', { id: 'w1', note: '' });
  assert.strictEqual(E.sheets['錯題筆記'].data.filter(r => r[1] === 'w1').length, 0);
  const rel = E.api('me', 'related', { id: 'w1' });
  assert.deepStrictEqual(rel.facts.map(f => f.item), ['Cystine stone 治療'], '同主題 3 分就算，跨主題要 5 分');
});

t('必背：主題欄、🧠 口訣列在相關必背與口訣總表，不進口試素材', () => {
  const E = makeEnv(); E.studySetup();
  assert.strictEqual(E.sheets['必背'].data[0][5], '主題');
  E.sheets['題目'].data.push(qRow('m1', '結石', 'A', '', '下列何者為 radiolucent stone'));
  E.sheets['必背'].data.push([0, 'Radiolucent stone', 'uric acid、xanthine、indinavir', '', 'AI 整理', '結石'],
    [0, '🧠 Radiolucent 口訣', '尿尿黃 D 陰（radiolucent stone）：uric acid、ammonium urate、xanthine、DHA、indinavir', '', '口訣', '結石'],
    [0, '🧠 RTA 口訣', '一遠結石、二近不結', '', '口訣', '感染']);
  const rel = E.api('me', 'related', { id: 'm1' });
  assert.deepStrictEqual(rel.facts.map(f => f.item), ['Radiolucent stone']);
  assert.deepStrictEqual(rel.mnemos.map(f => f.item), ['Radiolucent 口訣'], '口訣去掉 🧠 另外列');
  const mn = E.api('me', 'mnemos', {});
  const all = JSON.stringify(mn);
  assert.ok(all.includes('Radiolucent 口訣') && all.includes('RTA 口訣') && !all.includes('"Radiolucent stone"'), '總表只有口訣');
});

// ---------- Notion 知識庫與單字卡 ----------
// 假的 Notion API：目錄頁（toggle 裡有「Ch 97 : …」子頁）、章節頁（標題、段落、表格、巢狀 toggle）、必背資料庫
function fakeNotion(E, o) {
  o = o || {};
  const calls = [];
  const res = (obj, code) => ({ getResponseCode: () => code || 200, getContentText: () => JSON.stringify(obj) });
  const rt = t => [{ plain_text: t }];
  const pages = { abcd0000000000000000000000000001: [{ id: 'tog-1', type: 'toggle', has_children: true, toggle: { rich_text: rt('💎 尿路結石') } }, { id: 'bak', type: 'child_page', child_page: { title: '【備份】舊版' } }],
    'tog-1': [{ id: '97979797-9797-9797-9797-979797979797', type: 'child_page', child_page: { title: 'Ch 97 : Surgical Management of Ureteral Calculi' } }],
    '97979797979797979797979797979797': [
      { id: 'h', type: 'heading_2', heading_2: { rich_text: rt('MET') } },
      { id: 'p1', type: 'paragraph', paragraph: { rich_text: rt('Tamsulosin 對 5–10 mm 遠端輸尿管結石最有效（假資料）。') } },
      { id: 'tb', type: 'table', has_children: true, table: {} },
      { id: 't2', type: 'toggle', has_children: true, toggle: { rich_text: rt('URS 要點') } }] .concat(o.more || []),
    tb: [{ id: 'r1', type: 'table_row', table_row: { cells: [rt('SWL'), rt('< 1 cm')] } }],
    t2: [{ id: 'b1', type: 'bulleted_list_item', bulleted_list_item: { rich_text: rt('安全導線先放（假資料）') } }] };
  const created = [];
  E.Utilities.sleep = () => {};
  E.UrlFetchApp = { fetch: (url, opt) => {
    calls.push(url);
    assert.ok(/Bearer tok-1/.test(opt.headers.Authorization));
    const m = url.match(/blocks\/([^/]+)\/children/);
    if (m) return pages[m[1]] ? res({ results: pages[m[1]], has_more: false }) : res({ message: 'nope' }, 404);
    if (/databases\/db0+1\/query/.test(url)) return res({ results: [{ properties: { '項目': { title: rt('已經在 Notion') } } }], has_more: false });
    if (/\/pages$/.test(url)) { created.push(JSON.parse(opt.payload)); return res({ id: 'x' }); }
    return res({ message: 'bad' }, 400);
  } };
  return { calls, created };
}
const kbEnv = () => { const E = makeEnv({ props: { STUDY_NOTION_TOKEN: 'tok-1', STUDY_NOTION_ROOT: 'https://app.notion.com/p/Campbell-abcd0000000000000000000000000001', STUDY_NOTION_FACTS: 'db000000000000000000000000000001' } }); E.studySetup(); return E; };

t('Notion：網址轉 ID、目錄頁找「Ch N」子頁、頁面轉文字（表格、巢狀 toggle）', () => {
  assert.strictEqual(S.studyNotionId_('https://app.notion.com/p/1234abcd1234abcd1234abcd1234abcd?pvs=204'), '1234abcd1234abcd1234abcd1234abcd');
  assert.strictEqual(S.studyNotionId_('https://www.notion.so/Ch-97-Calculi-abcdef0123456789abcdef0123456789'), 'abcdef0123456789abcdef0123456789');
  assert.strictEqual(S.studyNotionId_('12345678-aaaa-bbbb-cccc-1234567890ab'), '12345678aaaabbbbcccc1234567890ab');
  assert.strictEqual(S.studyNotionId_('沒有'), '');
  const E = kbEnv(); const F = fakeNotion(E);
  assert.deepStrictEqual(plain(E.studyNotionChapters_()), { 97: '97979797979797979797979797979797' }, '只認「Ch 數字」開頭的子頁');
  const txt = E.studyNotionText_('97979797979797979797979797979797');
  assert.ok(/## MET/.test(txt) && /SWL \| < 1 cm/.test(txt) && /- 安全導線先放/.test(txt), txt);
  const n = F.calls.length;
  E.studyNotionText_('97979797979797979797979797979797'); E.studyNotionChapters_();
  assert.strictEqual(F.calls.length, n, '有快取就不再呼叫');
  const N = makeEnv(); N.studySetup();
  assert.deepStrictEqual(plain(N.studyKb_({}, { ch: 97 })), [], '沒設定密鑰就不抓');
});

t('Notion 知識庫：整章都讀（超過 1.5 萬字也不截掉），長章節分格快取', () => {
  const E = kbEnv(); const F = fakeNotion(E); const f0 = E.UrlFetchApp.fetch;
  const id = 'ab'.repeat(16);
  const para = i => ({ id: 'p' + i, type: 'paragraph', has_children: false, paragraph: { rich_text: [{ plain_text: '第' + i + '段' + '字'.repeat(900) }] } });
  E.UrlFetchApp.fetch = (u, o) => (u.indexOf(id) >= 0 ? { getResponseCode: () => 200, getContentText: () => JSON.stringify({ results: Array.from({ length: 45 }, (x, i) => para(i)), has_more: false }) } : f0(u, o));
  const txt = E.studyNotionText_(id);
  assert.ok(txt.length > 40000 && /第44段/.test(txt), String(txt.length));
  E.UrlFetchApp.fetch = () => { throw new Error('應該用快取'); };
  assert.strictEqual(E.studyNotionText_(id), txt);
});

t('Notion 章節目錄：子區塊讀不到也不丟錯、照樣存快取，今日題目不會每次重抓 Notion', () => {
  const E = kbEnv(); const F = fakeNotion(E); const f0 = E.UrlFetchApp.fetch;
  E.UrlFetchApp.fetch = (u, o) => (/tog-1/.test(u) ? { getResponseCode: () => 404, getContentText: () => '{}' } : f0(u, o));
  assert.deepStrictEqual(plain(E.studyNotionChapters_()), {});
  const n = F.calls.length;
  E.studyNotionChapters_();
  assert.strictEqual(F.calls.length, n, '失敗也有快取');
  const G = kbEnv(); fakeNotion(G); let t = 0; G.Date = { now: () => (t += 5000) };
  assert.doesNotThrow(() => G.studyNotionChapters_(), '超過時間就停');
});

t('解析：有知識庫時依據是該章 Notion 頁面＋必背，要求只根據資料', () => {
  const E = kbEnv(); fakeNotion(E);
  E.sheets['題目'].data.push(['k1', 'mcq', 97, '', '結石', '5 mm 遠端輸尿管結石首選哪個藥？', JSON.stringify(['tamsulosin', 'thiazide']), 'A', '', '', '考古題 113', '', '啟用']);
  E.sheets['必背'].data.push([0, 'MET', 'tamsulosin 用於遠端輸尿管結石', '', 'AI 整理', '結石']);
  const seen = [];
  E.aiCall_ = (c) => { seen.push(c[0].text); return { explanation: '甲才對 [S1]。' }; };
  const r = E.api('me', 'explain', { id: 'k1' });
  assert.ok(/Tamsulosin 對 5–10 mm/.test(seen[0]) && /知識庫 Ch 97/.test(seen[0]) && /tamsulosin 用於遠端/.test(seen[0]), '知識庫與必背都送');
  assert.ok(/只能根據上面的資料/.test(seen[0]) && /知識庫沒有這部分/.test(seen[0]));
  assert.ok(/依據：Notion 知識庫 Ch 97＋必背/.test(r.exp), r.exp);
});

t('相關必背：章節沒填筆記連結就連到 Notion 知識庫該章，有填的用自己的', () => {
  const E = kbEnv(); fakeNotion(E);
  E.sheets['題目'].data.push(['k2', 'mcq', 97, '', '結石', '5 mm 遠端輸尿管結石用 tamsulosin 嗎？', JSON.stringify(['tamsulosin 可以', 'thiazide']), 'A', '', '', '考古題 113', '', '啟用']);
  E.sheets['必背'].data.push([97, 'MET tamsulosin', 'tamsulosin 用於 5 mm 遠端輸尿管結石', '', 'AI 整理', '結石']);
  const r = E.api('me', 'related', { id: 'k2' });
  assert.strictEqual(r.facts[0].link, 'https://www.notion.so/97979797979797979797979797979797', JSON.stringify(r.facts));
  const row = E.sheets['章節'].data.findIndex(x => +x[0] === 97);
  assert.ok(row > 0, '章節表有 Ch 97');
  E.sheets['章節'].data[row][8] = 'https://drive.google.com/my-own-note';
  assert.strictEqual(E.api('me', 'related', { id: 'k2' }).facts[0].link, 'https://drive.google.com/my-own-note');
  const N = makeEnv(); N.studySetup();
  N.sheets['題目'].data.push(['k2', 'mcq', 97, '', '結石', '5 mm 遠端輸尿管結石用 tamsulosin 嗎？', JSON.stringify(['tamsulosin 可以', 'thiazide']), 'A', '', '', '考古題 113', '', '啟用']);
  N.sheets['必背'].data.push([97, 'MET tamsulosin', 'tamsulosin 用於 5 mm 遠端輸尿管結石', '', 'AI 整理', '結石']);
  assert.strictEqual(N.api('me', 'related', { id: 'k2' }).facts[0].link, '', '沒設定 Notion 就不給連結');
});

t('單字卡排程（SM-2）：再一次今天再出、普通 1→3→×ease、簡單加長、困難縮短', () => {
  let s = S.studyCardNext_(null, 2, '2026-12-03');
  assert.deepStrictEqual([s.ivl, s.due, s.reps, s.ease], [1, '2026-12-04', 1, 2.5]);
  s = S.studyCardNext_(s, 2, '2026-12-04'); assert.strictEqual(s.ivl, 3);
  s = S.studyCardNext_(s, 2, '2026-12-07'); assert.strictEqual(s.ivl, 8, '3×2.5');
  const e = S.studyCardNext_(s, 3, '2026-12-15'); assert.strictEqual(e.ivl, Math.round(8 * 2.65 * 1.3)); assert.strictEqual(e.ease, 2.65);
  const h = S.studyCardNext_(s, 1, '2026-12-15'); assert.strictEqual(h.ivl, 10); assert.strictEqual(h.ease, 2.35);
  const a = S.studyCardNext_(s, 0, '2026-12-15');
  assert.deepStrictEqual([a.ivl, a.due, a.lapses, a.ease], [0, '2026-12-15', 1, 2.3]);
  assert.strictEqual(S.studyCardNext_({ ease: 1.3, ivl: 0, reps: 0, lapses: 0 }, 0, '2026-12-15').ease, 1.3, '最低 1.3');
  assert.strictEqual(S.studyCardNext_(null, 3, '2026-12-03').ivl, 4);
  assert.strictEqual(S.studyCardNext_({ ivl: 300, ease: 2.5, reps: 9, lapses: 0 }, 3, '2026-12-03').ivl, 365, '最多一年');
});

t('單字卡：必背自動成卡、候選→保留／不要、新卡上限、評分後排程、別人互不影響', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['必背'].data.push([0, '尿酸結石', '鹼化尿液 pH 6.0–6.5', '', 'AI 整理', '結石'], [0, '🧠 COLA 口訣', 'Cystine、Ornithine、Lysine、Arginine', '', '口訣', '結石'],
    [0, 'BCG 禁忌', '肉眼血尿、TURBT 後 2 週內', '', 'AI 整理', '腎臟／輸尿管／膀胱腫瘤'], [0, '沒內容', '', '', '', '結石']);
  let c = E.api('me', 'cards', {});
  assert.deepStrictEqual([c.stats.all, c.stats.cand, c.stats.kept, c.fresh.length, c.kb], [3, 3, 0, 0, false], '沒內容的不算');
  const cd = E.api('me', 'cardCands', { topic: '結石' });
  assert.deepStrictEqual(cd.list.map(x => x.front).sort(), ['COLA 口訣', '尿酸結石'], '口訣去掉 🧠');
  assert.strictEqual(cd.list.find(x => x.front === 'COLA 口訣').kind, '口訣');
  const ids = cd.list.map(x => x.id), bcg = E.api('me', 'cardCands', { topic: '腎臟／輸尿管／膀胱腫瘤' }).list[0].id;
  assert.strictEqual(E.api('me', 'cardDecide', { ids: ids.concat(['nope']), keep: true }).n, 2, '不存在的卡不算');
  E.api('me', 'cardDecide', { ids: [bcg], keep: false });
  c = E.api('me', 'cards', {});
  assert.deepStrictEqual([c.stats.kept, c.stats.cand, c.fresh.length, c.due.length], [2, 0, 2, 0]);
  assert.deepStrictEqual(E.api('me', 'cardCands', { skipped: true }).list.map(x => x.front), ['BCG 禁忌'], '按過不要的可以找回來');
  assert.strictEqual(E.api('other', 'cards', {}).stats.cand, 3, '別人不受影響');
  E.sheets['設定'].data[1][9] = 1;
  assert.strictEqual(E.api('me', 'cards', {}).fresh.length, 1, '每日新卡數');
  E.api('me', 'cardReview', { id: ids[0], grade: 2 });
  c = E.api('me', 'cards', {});
  assert.deepStrictEqual([c.fresh.length, c.newToday, c.reviewedToday, c.stats.learned], [0, 1, 1, 1], '今天新卡額度用完');
  assert.deepStrictEqual(plain(E.sheets['卡片狀態'].data.find(r => r[1] === ids[0]).slice(2, 8)), ['保留', 2.5, 1, '2026-12-04', 1, 0]);
  assert.deepStrictEqual(plain(E.sheets['卡片紀錄'].data[1].slice(1)), ['r3@example.com', ids[0], 2]);
  E.setToday('2026-12-04');
  c = E.api('me', 'cards', {});
  assert.deepStrictEqual([c.dueTotal, c.due[0].id, c.fresh.length], [1, ids[0], 1], '隔天到期、新卡額度恢復');
  const r = E.api('me', 'cardReview', { id: ids[0], grade: 0 });
  assert.deepStrictEqual([r.again, r.due], [true, '2026-12-04']);
  assert.strictEqual(E.api('me', 'cards', {}).retention, 50);
  assert.strictEqual(E.api('me', 'cards', { topic: '感染' }).dueTotal, 0, '只複習某主題');
  assert.throws(() => E.api('me', 'cardReview', { id: ids[0], grade: 5 }), /0～3/);
  assert.throws(() => E.api('me', 'cardReview', { id: 'nope', grade: 2 }), /找不到/);
});

t('單字卡：AI 從知識庫章節產生（只送該章內容）、擋病歷號、不重複、每日排程挑沒有卡的章', () => {
  const E = kbEnv(); fakeNotion(E, { more: [{ id: 'p9', type: 'paragraph', paragraph: { rich_text: [{ plain_text: '補充內容'.repeat(60) }] } }] });
  const seen = [];
  let out = [{ front: 'MET 用什麼藥？', back: 'tamsulosin' }, { front: '病人 1234567 的結石？', back: '不該出現' }, { front: ' ', back: 'x' }];
  E.aiCall_ = (c) => { seen.push(c[0].text); return { cards: out }; };
  assert.deepStrictEqual(plain(E.api('me', 'cardChs', {}).list.map(x => x.ch)), [97]);
  let g = E.api('me', 'cardGen', { ch: 97 });
  assert.deepStrictEqual(g.cards.map(x => x.front), ['MET 用什麼藥？']);
  assert.ok(/Tamsulosin 對 5–10 mm/.test(seen[0]) && /資料沒有寫的內容不要出/.test(seen[0]) && /第 97 章/.test(seen[0]));
  assert.deepStrictEqual(plain(E.sheets['卡片'].data[1].slice(1, 7)), ['AI', 'MET 用什麼藥？', 'tamsulosin', '結石', 97, '知識庫 Ch 97 Surgical Management of Ureteral Calculi']);
  out = [{ front: 'MET 用什麼藥？', back: '重複' }, { front: 'URS 先放什麼？', back: '安全導線' }];
  g = E.api('me', 'cardGen', { ch: 97 });
  assert.deepStrictEqual(g.cards.map(x => x.front), ['URS 先放什麼？'], '重複的不存');
  assert.ok(/- MET 用什麼藥？/.test(seen[1]), '已經有的卡告訴 AI');
  const cd = E.api('me', 'cardCands', {});
  assert.strictEqual(cd.list[0].kind, 'AI', 'AI 卡排前面');
  assert.throws(() => E.api('me', 'cardGen', { ch: 96 }), /找不到頁面/);
  assert.strictEqual(E.api('me', 'cardChs', {}).list[0].cards, 2);
  assert.strictEqual(E.studyCardsAuto(), '沒有要產生的章節', '已經有卡的章不再自動產生');
});

t('必背同步到 Notion：比對項目只新增沒有的、口訣加 🧠 圖示、主題對到 Notion 的選項', () => {
  const E = kbEnv(); const F = fakeNotion(E);
  E.sheets['必背'].data.push([0, '已經在 Notion', '略', '', 'AI 整理', '結石'], [0, '🧠 BCG 禁忌口訣', '免抑、兩週、血尿', '', '口訣', '腎臟／輸尿管／膀胱腫瘤'],
    [97, 'URS', '長內容'.repeat(700), 3, 'Campbell', '']);
  const r = E.studyNotionSyncFacts();
  assert.deepStrictEqual(plain(r), { added: 2, left: 0, total: 3 });
  const [a, b] = F.created;
  assert.strictEqual(a.properties['項目'].title[0].text.content, 'BCG 禁忌口訣');
  assert.deepStrictEqual([a.icon.emoji, a.properties['類型'].select.name, a.properties['主題'].select.name], ['🧠', '口訣', '腎臟/輸尿管/膀胱腫瘤']);
  assert.strictEqual(a.parent.database_id, 'db000000000000000000000000000001');
  assert.ok(!b.icon && b.properties['內容'].rich_text.length === 2 && b.properties['內容'].rich_text.every(x => x.text.content.length <= 1900), '長內容切段');
  assert.deepStrictEqual([b.properties['章號'].rich_text[0].text.content, b.properties['主題'].select.name], ['97', '結石']);
  assert.strictEqual(S.studyNotionCat_('男性學（含生殖）'), '男性學');
  const N = makeEnv(); N.studySetup();
  assert.throws(() => N.studyNotionSyncFacts(), /STUDY_NOTION_FACTS/);
});

// ---------- 指引 PDF 庫（Gemini File Search）：假的 Drive 與 Gemini ----------
function fakeFs(E, o) {
  o = o || {};
  const calls = [], docs = Object.assign({}, o.docs || {});
  let up = 0;
  const res = (obj, code, hd) => ({ getResponseCode: () => code || 200, getContentText: () => JSON.stringify(obj), getAllHeaders: () => hd || {} });
  const mk = (id, name, mod, size) => ({ getId: () => id, getName: () => name, getMimeType: () => 'application/pdf', getSize: () => size || 1000,
    getLastUpdated: () => new Date(mod), getBlob: () => ({ getBytes: () => [1, 2, 3] }) });
  const list = a => { let i = 0; return { hasNext: () => i < a.length, next: () => a[i++] }; };
  const sub = { getName: () => '攝護腺', getFiles: () => list(o.subFiles || []), getFolders: () => list([]) };
  const targets = {};
  (o.shortcuts || []).forEach(f => { targets[f.getId()] = f; });
  const shortcuts = (o.shortcuts || []).map(f => ({ getMimeType: () => 'application/vnd.google-apps.shortcut', getTargetId: () => f.getId() }));
  E.DriveApp = { getFolderById: id => { assert.strictEqual(id, 'folderAAAAAAAAAAAA'); return { getFiles: () => list((o.files || []).concat(shortcuts)), getFolders: () => list([sub]) }; },
    getFileById: id => { if (!targets[id]) throw new Error('no'); return targets[id]; } };
  E.Utilities.sleep = () => {};
  E.UrlFetchApp = { fetch: (url, opt) => {
    calls.push((opt.method || 'get') + ' ' + url.replace('https://generativelanguage.googleapis.com/', ''));
    if (url === 'https://upload.example/u1') { up++; assert.strictEqual(opt.headers['X-Goog-Upload-Command'], 'upload, finalize'); return res({ name: 'op' + up }); }
    assert.strictEqual(opt.headers['x-goog-api-key'], 'gem-key');
    if (/v1beta\/fileSearchStores$/.test(url)) return res({ name: 'fileSearchStores/s1' });
    if (/documents\?pageSize/.test(url)) return res({ documents: Object.keys(docs).map(k => ({ name: 'fileSearchStores/s1/documents/' + k, state: 'STATE_ACTIVE', customMetadata: [{ key: 'driveId', stringValue: k }, { key: 'modified', stringValue: docs[k] }] })) });
    if (/uploadToFileSearchStore/.test(url)) {
      const meta = JSON.parse(opt.payload);
      assert.strictEqual(opt.headers['X-Goog-Upload-Protocol'], 'resumable');
      assert.ok(meta.customMetadata.some(m => m.key === 'driveId'));
      return res({}, 200, { 'X-Goog-Upload-URL': 'https://upload.example/u1' });
    }
    if (opt.method === 'delete') return res({});
    if (/:generateContent/.test(url)) {
      const b = JSON.parse(opt.payload);
      assert.deepStrictEqual(b.tools, [{ file_search: { file_search_store_names: ['fileSearchStores/s1'], top_k: 8 } }]);
      if (o.genFail) return res({ error: { message: 'boom' } }, 400);
      return res({ candidates: [{ content: { parts: [{ text: o.reply || '{"explanation":"甲才對 [指引]。"}' }] },
        groundingMetadata: { groundingChunks: [{ retrievedContext: { title: 'EAU 結石 2026.pdf', pageNumber: 12 } }, { retrievedContext: { title: 'EAU 結石 2026.pdf', pageNumber: 14 } }] } }] });
    }
    return res({ error: { message: 'bad ' + url } }, 400);
  } };
  return { calls, mk, uploads: () => up };
}

t('指引庫同步：建立 store、新檔上傳、改過的重傳、Drive 刪掉的移除、太大的略過', () => {
  const E = makeEnv({ props: { GEMINI_KEY: 'gem-key', STUDY_FS_FOLDER: 'https://drive.google.com/drive/folders/folderAAAAAAAAAAAA' } }); E.studySetup();
  const F0 = fakeFs(E);
  const F = fakeFs(E, { docs: { same: '1000', old: '1000', gone: '1000' },
    files: [F0.mk('same', 'AUA.pdf', 1000), F0.mk('old', 'EAU.pdf', 2000), F0.mk('big', '整本.pdf', 1000, 60 * 1048576)],
    subFiles: [F0.mk('new', 'PCa trial.pdf', 1000)], shortcuts: [F0.mk('shared', '別人分享的 NCCN.pdf', 1000)] });
  const r = E.studyFsSync_({ ms: 60000 });
  assert.deepStrictEqual([r.added, r.updated, r.removed, r.total, r.skipped.length, r.failed.length], [2, 1, 1, 5, 1, 0], JSON.stringify(r));
  assert.strictEqual(E.props.STUDY_FS_STORE, 'fileSearchStores/s1', '第一次自動建立並記下來');
  assert.ok(F.calls.some(c => c === 'delete v1beta/fileSearchStores/s1/documents/old?force=true'), '改過的先刪舊的');
  assert.ok(F.calls.some(c => c === 'delete v1beta/fileSearchStores/s1/documents/gone?force=true'), 'Drive 刪掉的移除');
  assert.strictEqual(F.uploads(), 3, '捷徑用原始檔上傳');
  const N = makeEnv({ props: { GEMINI_KEY: 'gem-key' } });
  assert.throws(() => N.studyFsSync_({}), /STUDY_FS_FOLDER/);
});

t('指引庫出處：Campbell 拆章檔名換成章號與原書頁碼', () => {
  const E = makeEnv({});
  const s = E.studyFsCiteText_([{ title: 'Campbell 12e Ch045 p1234 Prostate Biopsy.pdf', page: 7 }, { title: 'Campbell 12e Ch045 p1234 Prostate Biopsy.pdf', page: 9 },
    { title: 'Campbell_Ch3.pdf', page: 2 }, { title: 'EAU 結石 2026.pdf', page: 12 }]);
  assert.strictEqual(s, 'Campbell Ch.45 p.1240、p.1242；Campbell Ch.3 p.2；EAU 結石 2026.pdf p.12');
});

t('解析：有指引庫時用 file_search，出處附檔名與頁碼；指引庫失敗就改用原本的 AI', () => {
  const E = kbEnv(); fakeNotion(E);
  E.props.GEMINI_KEY = 'gem-key'; E.props.STUDY_FS_STORE = 'fileSearchStores/s1';
  E.sheets['題目'].data.push(['k1', 'mcq', 97, '', '結石', '5 mm 遠端輸尿管結石首選哪個藥？', JSON.stringify(['tamsulosin', 'thiazide']), 'A', '', '', '考古題 113', '', '啟用']);
  const notion = E.UrlFetchApp.fetch;
  const F = fakeFs(E); const fsFetch = E.UrlFetchApp.fetch;
  E.UrlFetchApp.fetch = (u, o) => (/notion\.com/.test(u) ? notion(u, o) : fsFetch(u, o));
  E.aiCall_ = () => { throw new Error('不該呼叫'); };
  const r = E.api('me', 'explain', { id: 'k1' });
  assert.ok(/甲才對/.test(r.exp) && /指引庫 EAU 結石 2026\.pdf p\.12、p\.14/.test(r.exp) && /Notion 知識庫 Ch 97/.test(r.exp), r.exp);
  const E2 = kbEnv(); fakeNotion(E2);
  E2.props.GEMINI_KEY = 'gem-key'; E2.props.STUDY_FS_STORE = 'fileSearchStores/s1';
  E2.sheets['題目'].data.push(['k1', 'mcq', 97, '', '結石', '5 mm 遠端輸尿管結石首選哪個藥？', JSON.stringify(['tamsulosin', 'thiazide']), 'A', '', '', '考古題 113', '', '啟用']);
  const n2 = E2.UrlFetchApp.fetch; fakeFs(E2, { genFail: true }); const f2 = E2.UrlFetchApp.fetch;
  E2.UrlFetchApp.fetch = (u, o) => (/notion\.com/.test(u) ? n2(u, o) : f2(u, o));
  let sent = '';
  E2.aiCall_ = c => { sent = c[0].text; return { explanation: '乙' }; };
  const r2 = E2.api('me', 'explain', { id: 'k1' });
  assert.ok(/乙/.test(r2.exp) && !/指引庫/.test(r2.exp) && !/file_search/.test(sent) && !/\{\{fs\}\}/.test(sent), r2.exp);
});

t('口試病例：有指引庫時用 file_search，refs 寫 G 的重點出處是指引庫', () => {
  const O = makeEnv({ props: { GEMINI_KEY: 'gem-key', STUDY_FS_STORE: 'fileSearchStores/s1' } }); O.studySetup();
  O.sheets['必背'].data.push([130, 'BCG 療程', '誘導每週 1 次 × 6 週', 12, 'Campbell']);
  const fc = fakeCase(); fc.stages[3].key_points.push({ point: 'EV+pembrolizumab', refs: ['G'], general: false });
  fakeFs(O, { reply: JSON.stringify(fc) });
  O.aiCall_ = () => { throw new Error('不該呼叫'); };
  const r = O.api('me', 'oral', { topic: '腎臟／輸尿管／膀胱腫瘤' });
  assert.strictEqual(r.stage, 0);
  const S2 = O.studyOralSummary_;
  assert.ok(typeof S2 === 'function');
});

t('題庫上傳：管理員可以放進公用題庫（別人也練得到），一般人勾了也只進自己的', () => {
  const E = makeEnv(); E.studySetup();
  const rows = [{ q: '假公用題？', opts: ['甲', '乙', '丙'], ans: 'B', topic: '結石', src: 'NotebookLM：EAU 假指引 p.3' }];
  let r = E.api('me', 'upload', { kind: 'mcq', rows: rows, public: true });
  assert.strictEqual(r.public, false, '不是管理員');
  assert.strictEqual(E.sheets['題目'].data.find(x => x[5] === '假公用題？')[19], 'r3@example.com');
  E.admin_ = e => e === 'r3@example.com';
  assert.strictEqual(E.api('me', 'bank').admin, true);
  r = E.api('me', 'upload', { kind: 'mcq', rows: [Object.assign({}, rows[0], { q: '假公用題二？' })], public: true });
  assert.deepStrictEqual([r.public, r.added], [true, 1]);
  const row = E.sheets['題目'].data.find(x => x[5] === '假公用題二？');
  assert.strictEqual(row[19], '', '擁有者空白＝公用');
  assert.ok(E.studyQs_(E.studySS_(), 'r1@example.com').some(q => q.q === '假公用題二？'), '別人看得到');
  r = E.api('me', 'upload', { kind: 'mcq', rows: [Object.assign({}, rows[0], { q: '假公用題二？', ans: 'C' })], public: true });
  assert.deepStrictEqual([r.added, r.updated], [0, 1], '同一題再傳是更新');
  r = E.api('me', 'upload', { kind: 'oral', rows: [{ q: '假公用口試題？', pts: '先引流', topic: '結石' }], public: true });
  assert.strictEqual(E.sheets['口試題庫'].data.find(x => x[2] === '假公用口試題？')[0], '');
});

t('一鍵出題：指引庫出題寫成「待審」不出題、去重、擋病歷號；採用後可練、不要就刪；管理員可出公用題', () => {
  const E = makeEnv({ props: { GEMINI_KEY: 'gem-key', STUDY_FS_STORE: 'fileSearchStores/s1' } }); E.studySetup();
  E.sheets['必背'].data.push([0, 'MET', 'tamsulosin 用於遠端輸尿管結石（假資料）', '', 'AI 整理', '結石']);
  const item = (q, extra) => Object.assign({ question: q, options: ['甲', '乙', '丙', '丁', '戊'], answer: 'B', explanation: '因為乙', source: 'EAU 假指引 p.3' }, extra || {});
  fakeFs(E, { reply: JSON.stringify({ items: [item('假出題一？'), item('假出題一？'), item('病歷號 1234567 的病人？'), item('選項太少？', { options: ['甲', '乙'] }), item('假出題二？', { answer: '(C)' })] }) });
  E.aiCall_ = () => { throw new Error('不該呼叫'); };
  let r = E.api('me', 'qgen', { topic: '結石', n: 5 });
  assert.deepStrictEqual([r.added, r.via, r.public], [2, '指引庫', false]);
  const d = E.api('me', 'qdrafts');
  assert.strictEqual(d.total, 2);
  assert.ok(/EAU 假指引 p\.3/.test(d.list[0].src) && d.list[1].ans === 'C');
  assert.ok(!E.studyQs_(E.studySS_(), 'r3@example.com').filter(E.studyUsable_).some(q => /假出題/.test(q.q)), '待審不出題');
  r = E.api('me', 'qgen', { topic: '結石', n: 5 });
  assert.strictEqual(r.added, 0, '和已有的重複不再寫');
  assert.throws(() => E.api('other', 'qdecide', { id: d.list[0].id, ok: true }), /不能改/);
  E.api('me', 'qdecide', { id: d.list[0].id, ok: true });
  E.api('me', 'qdecide', { id: d.list[1].id, ok: false });
  const mine = E.studyQs_(E.studySS_(), 'r3@example.com').filter(q => /假出題/.test(q.q));
  assert.deepStrictEqual(mine.map(q => [q.q, q.status, E.studyUsable_(q)]), [['假出題一？', '啟用', true]]);
  assert.ok(/已核對/.test(mine[0].exp));
  assert.throws(() => E.api('me', 'qgen', { topic: '亂寫' }), /選主題/);
  E.admin_ = e => e === 'r3@example.com';
  fakeFs(E, { reply: JSON.stringify({ items: [item('假公用出題？')] }) });
  r = E.api('me', 'qgen', { topic: '結石', n: 1, public: true });
  assert.strictEqual(r.public, true);
  assert.strictEqual(E.sheets['題目'].data.find(x => x[5] === '假公用出題？')[19], '');
  assert.strictEqual(E.api('other', 'qdrafts').total, 0, '別人看不到待審');
  const N = makeEnv(); N.studySetup();
  assert.throws(() => N.api('me', 'qgen', { topic: '外傷' }), /還沒有知識庫或必背/);
});

t('筆記考點卡的填空卡進單字卡；一鍵出題可指定章節（只用那章的知識庫、寫上章號、每次避開已有題目）', () => {
  const E = makeEnv(); E.studySetup();
  const blank = () => Array(20).fill('');
  const row = (id, type, ch, q, ans, status, owner) => { const r = blank(); r[0] = id; r[1] = type; r[2] = ch; r[5] = q; r[7] = ans; r[10] = 'Campbell-Walsh-Wein Urology'; r[12] = status; r[19] = owner || ''; return r; };
  E.sheets['題目'].data.push(row('ch15-a', 'cloze', 15, 'Coudé 是法文的 ___', 'Elbow', '啟用'), row('ch15-b', 'cloze', 15, '暫停的 ___', 'x', '暫停'),
    row('ch15-c', 'cloze', 15, '個人的 ___', 'y', '啟用', 'r3@example.com'));
  const cd = E.api('me', 'cardCands', {}).list;
  const z = cd.filter(x => x.kind === '填空');
  assert.deepStrictEqual(z.map(x => [x.id, x.front, x.back]), [['zch15-a', 'Coudé 是法文的 ___', 'Elbow']], '只收公用、啟用的填空；答案不轉大寫');
  assert.ok(!E.studyQs_(E.studySS_(), 'r3@example.com').filter(E.studyUsable_).some(q => q.type === 'cloze'), '填空不進選擇題練習');
  let mat = null, prompt = '';
  E.studyKb_ = (chMap, o) => { mat = o; return [{ text: '第 15 章：導尿管（假資料）', src: '知識庫 Ch 15', ch: 15 }]; };
  E.aiCall_ = parts => { prompt = parts[0].text; return { items: [{ question: '假章節題？', options: ['甲', '乙', '丙', '丁', '戊'], answer: 'A', explanation: '因為甲', source: 'Campbell Ch 15' }] }; };
  E.sheets['題目'].data.push(row('ch15-m', 'mcq', 15, '已經有的第 15 章題？', 'A', '啟用'));
  const r = E.api('me', 'qgen', { ch: 15, n: 1 });
  assert.strictEqual(r.added, 1);
  assert.strictEqual(mat.ch, 15, '只取那一章的知識庫');
  assert.ok(prompt.includes('Ch 15') && prompt.includes('已經有的第 15 章題？'), '題目要避開同章已有的');
  const g = E.sheets['題目'].data.find(x => x[5] === '假章節題？');
  assert.deepStrictEqual([g[2], g[12]], [15, '待審'], '寫上章號、先待審');
  assert.throws(() => E.api('me', 'qgen', { ch: 999 }), /找不到第 999 章/);
});

t('參考筆記：一鍵出題可只讀試驗與指引筆記；口試出病例也會讀；讀不到就說明；外院帳號不能用', () => {
  const E = kbEnv(); fakeNotion(E); const f0 = E.UrlFetchApp.fetch;
  const id = 'cd'.repeat(16), bad = 'ef'.repeat(16);
  const page = { results: ['假試驗 ALPHA：主要終點 HR 0.70', '假試驗 BETA：沒有差異'].map((x, i) => ({ id: 'r' + i, type: 'paragraph', has_children: false, paragraph: { rich_text: [{ plain_text: x }] } })), has_more: false };
  E.UrlFetchApp.fetch = (u, o) => (u.indexOf(id) >= 0 ? { getResponseCode: () => 200, getContentText: () => JSON.stringify(page) } : u.indexOf(bad) >= 0 ? { getResponseCode: () => 404, getContentText: () => '{}' } : f0(u, o));
  E.sheets['必背'].data.push([0, 'MET', '必背內容（假資料）', '', 'AI 整理', '結石']);
  E.sheets['參考筆記'].data.push(['結石', '結石試驗', 'https://app.notion.com/p/' + id], ['結石', '壞掉的頁', 'https://app.notion.com/p/' + bad], ['移植', '壞掉的頁', 'https://app.notion.com/p/' + bad], ['外傷', '沒填連結', '']);
  assert.deepStrictEqual(plain(E.api('me', 'cardChs').refs), ['結石', '移植'], '沒連結的不算');
  let prompt = '';
  E.props.GEMINI_KEY = 'gem-key'; E.props.STUDY_FS_STORE = 'fileSearchStores/s1';
  E.aiCall_ = parts => { prompt = parts[0].text; return { items: [{ question: '假試驗題？', options: ['甲', '乙', '丙', '丁', '戊'], answer: 'A', explanation: '因為甲', source: 'ALPHA' }] }; };
  let r = E.api('me', 'qgen', { topic: '結石', n: 1, ref: true });
  assert.deepStrictEqual([r.added, r.via], [1, '試驗與指引筆記'], '只用參考筆記時不查指引庫');
  assert.ok(/ALPHA：主要終點 HR 0\.70/.test(prompt) && /Notion 結石試驗/.test(prompt) && /只從「參考筆記」/.test(prompt) && !/必背內容/.test(prompt) && !/知識庫 Ch 97/.test(prompt), prompt);
  assert.throws(() => E.api('me', 'qgen', { topic: '移植', ref: true }), /還沒有讀得到的試驗或指引筆記/);
  assert.throws(() => E.api('me', 'qgen', { topic: '外傷', ref: true }), /還沒有讀得到的試驗或指引筆記/);
  delete E.props.STUDY_FS_STORE;
  E.api('me', 'qgen', { topic: '結石', n: 1 });
  assert.ok(/ALPHA/.test(prompt) && /必背內容/.test(prompt) && !/只從「參考筆記」/.test(prompt), '不限章節時也會帶到（教科書章節是隨機挑的，不檢查）');
  let mat = null;
  E.aiCall_ = parts => { mat = parts[0].text; return fakeCase(); };
  E.api('me', 'oral', { topic: '結石' });
  assert.ok(/\[S1\] [^\n]*ALPHA/.test(mat) || /ALPHA/.test(mat), '口試依據有試驗筆記');
  const inside = E.studyInside_;
  E.studyInside_ = () => false;
  assert.throws(() => E.api('me', 'qgen', { topic: '結石', ref: true }), /只開放科內帳號/);
  E.api('me', 'oral', { topic: '結石' });
  assert.ok(!/ALPHA/.test(mat), '外院的口試不讀參考筆記');
  E.studyInside_ = inside;
});

t('「其實是猜的」：答對但猜的改回盒 1、明天再出；作答紀錄照算答對；離線補送也認得', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['題目'].data.push(['g1', 'mcq', 97, '', '結石', '假題', JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用'], ['g2', 'mcq', 97, '', '結石', '假題二', JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用']);
  assert.throws(() => E.api('me', 'guess', { id: 'g1' }), /今天沒有答對/);
  const today = E.studyToday_(), tmr = E.studyAddDays_(today, 1);
  E.sheets['狀態'].data.push(['r3@example.com', 'g1', 3, today, 4, 3]);
  assert.strictEqual(E.api('me', 'answer', { id: 'g1', choice: 'A' }).box, 4);
  assert.deepStrictEqual(plain(E.api('me', 'guess', { id: 'g1' })), { box: 1, next: tmr });
  const st = id => E.sheets['狀態'].data.find(r => r[1] === id && r[0] === 'r3@example.com');
  assert.deepStrictEqual([st('g1')[2], E.studyD_(st('g1')[3]), st('g1')[4], st('g1')[5]], [1, tmr, 5, 4], '只改盒號和日期');
  assert.strictEqual(E.sheets['作答'].data.slice(-1)[0][5], '對');
  E.sheets['狀態'].data.push(['r3@example.com', 'g2', 3, today, 4, 3]);
  assert.strictEqual(E.api('me', 'answer', { id: 'g2', choice: 'A', guess: true }).box, 1, '離線補送');
  assert.throws(() => { E.api('me', 'answer', { id: 'g2', choice: 'B' }); E.api('me', 'guess', { id: 'g2' }); }, /今天沒有答對/);
});

t('遊戲化：經驗值（答對、連對加成、卡片、模考、口試、達標、連續天數）、等級稱號、每日任務、成就', () => {
  const G = S.studyGameCalc_;
  const row = (d, h, id, ok) => [d + ' ' + h + ':00:00', 'me', id, '每日', 'A', ok ? '對' : '錯', 5];
  // 一天 3 題：對（2+8）、對（10）、對且連對 3（10+2）＝ 32；活躍第 1 天 +5 → 37
  let g = G({ ans: [row('2026-12-01', '10', 'a', 1), row('2026-12-01', '10', 'b', 1), row('2026-12-01', '10', 'c', 1)], daily: 10, today: '2026-12-01' });
  assert.strictEqual(g.xp, 37); assert.strictEqual(g.level, 1); assert.strictEqual(g.rank, '醫學生'); assert.strictEqual(g.next, 100); assert.strictEqual(g.streak, 1);
  assert.deepStrictEqual(plain(g.quests.map(q => [q.id, q.cur, q.max])), [['goal', 3, 10], ['combo', 3, 5], ['cards', 0, 20]]);
  assert.ok(g.ach.find(a => a.id === 'first').got && !g.ach.find(a => a.id === 'n100').got);
  // 跨天連對歸零；錯題後答對算「錯題剋星」；半夜答題
  g = G({ ans: [row('2026-12-01', '10', 'a', 1), row('2026-12-01', '10', 'b', 1), row('2026-12-02', '02', 'c', 1), row('2026-12-02', '02', 'd', 0), row('2026-12-03', '09', 'd', 1)], daily: 10, today: '2026-12-03' });
  assert.strictEqual(g.stats.maxCombo, 2, '換天連對重算'); assert.strictEqual(g.stats.comeback, 1); assert.ok(g.stats.night);
  assert.strictEqual(g.streak, 3); assert.strictEqual(g.maxStreak, 3);
  // 達標 +30、卡片 20 張任務 +20、連對 5 任務 +20、模考 +40、口試 +60
  const ans10 = []; for (let i = 0; i < 10; i++) ans10.push(row('2026-12-03', '20', 'q' + i, 1));
  const cards = []; for (let i = 0; i < 20; i++) cards.push(['2026-12-03 21:00:00', 'me', 'k' + i, 3]);
  g = G({ ans: ans10, cards: cards, mocks: [['2026-12-03 22:00:00', 'me', 50, 82]], orals: [['2026-12-03 23:00:00', 'me']], daily: 10, today: '2026-12-03' });
  // 作答：10×10 ＋ 連對加成（第 3～9 題 7×2、第 10 題 4）＝ 118；卡片 20；模考 40；口試 60；活躍 5；達標 30；任務 20＋20
  assert.strictEqual(g.xp, 118 + 20 + 40 + 60 + 5 + 30 + 40); assert.strictEqual(g.level, 3, '333 XP 是第 3 級（300 起）'); assert.strictEqual(g.rank, '實習醫師');
  assert.ok(g.goalDone); assert.ok(g.quests.every(q => q.cur >= q.max));
  assert.ok(['c10', 'mock1', 'mock80', 'oral1'].every(id => g.ach.find(a => a.id === id).got));
  assert.strictEqual(g.today, g.xp); assert.strictEqual(g.hist.length, 14); assert.strictEqual(g.hist[13].d, '2026-12-03');
  // 昨天之前斷掉：連續天數 0
  assert.strictEqual(G({ ans: [row('2026-11-20', '10', 'a', 1)], daily: 10, today: '2026-12-03' }).streak, 0);
  assert.strictEqual(S.studyLevel_(99), 1); assert.strictEqual(S.studyLevel_(100), 2); assert.strictEqual(S.studyLevel_(1000), 5); assert.strictEqual(S.studyRank_(5), 'R1'); assert.strictEqual(S.studyRank_(32), '主治醫師');
});

t('考前衝刺：90 天內縮短間隔、最後 30 天每題至少再做一次、主題練習與平常不變', () => {
  const exam = '2027-06-30', at = n => S.studyAddDays_(exam, -n), set = { daily: 10, newMax: 5, examDate: exam };
  const plan = (st, today, x) => S.studyPlan_(Object.assign({ qs: Object.keys(st).map(id => q(id)), st, ch: {}, set, today, log: [] }, x));
  const one = n => ({ a: { box: 6, next: S.studyAddDays_(at(n), 20), n: 6, ok: 6 } });   // 40 天前做過，還有 20 天才到期
  assert.strictEqual(plan(one(91), at(91)).due.length, 0); assert.strictEqual(plan(one(91), at(91)).sprint, null);
  assert.strictEqual(plan(one(90), at(90)).due.length, 1, '間隔上限 30 天，40 天前做的到期');
  assert.strictEqual(plan(one(90), at(90)).sprint.cap, 30);
  assert.strictEqual(plan(one(0), at(0)).sprint, null); assert.strictEqual(plan(one(-5), at(-5)).sprint, null, '考完就停');
  const topicPlan = plan(one(20), at(20), { topic: S.studyTopic_(q('a'), {}) }); assert.strictEqual(topicPlan.sprint, null);
  // 模擬最後 30 天：300 題、答對率 7 成、每天做完；考前每題都再做過
  const st = {}, seen = {}; for (let i = 0; i < 300; i++) { const box = 1 + i % 6; st['x' + i] = { box, next: S.studyAddDays_(at(31), S.STUDY_BOX_DAYS ? S.STUDY_BOX_DAYS[box] : [0, 1, 3, 7, 14, 30, 60][box]), n: 6, ok: box }; }
  let k = 0, most = 0;
  for (let n = 30; n > 0; n--) { const p = plan(st, at(n)); most = Math.max(most, p.due.length); assert.ok(!p.sprint.over);
    p.due.forEach(x => { seen[x.id] = 1; st[x.id] = S.studyNext_(st[x.id], k++ % 10 < 7, at(n)); }); }
  assert.strictEqual(Object.keys(seen).length, 300, '每題都再做過'); assert.ok(most <= 20, '每天最多 10＋10 題，實際 ' + most);
  // 同一天做到一半重新整理：總題數不會變多
  const s2 = {}; for (let i = 0; i < 300; i++) s2['y' + i] = { box: 3, next: at(20), n: 3, ok: 3 };
  s2.z = { box: 6, next: at(-20), n: 6, ok: 6 };
  const p1 = plan(s2, at(10)), log = p1.due.slice(0, 7).map(x => x.id); log.forEach(id => { s2[id] = S.studyNext_(s2[id], true, at(10)); });
  assert.ok(plan(s2, at(10), { log }).due.length <= p1.due.length - 6);
  const big = {}; for (let i = 0; i < 2000; i++) big['b' + i] = { box: 6, next: at(-20), n: 6, ok: 6 };
  assert.ok(plan(big, at(10)).sprint.over && plan(big, at(10)).sprint.quota === 60);
});

t('我的考試日期：存在自己的計畫列、倒數與階段照自己的、別人不受影響、可改回預設', () => {
  const E = makeEnv(); E.studySetup();
  const today = E.studyToday_(), d = E.studyAddDays_(today, 20);
  E.api('me', 'planSet', { chapters: 4, questions: 30 });
  const p = E.api('me', 'planSet', { exam: d });
  assert.ok(p.exam.mine && p.exam.days === 20); assert.strictEqual(p.phase.name, '衝刺');
  assert.deepStrictEqual(plain(E.sheets['計畫'].data[1].slice(0, 3)), ['r3@example.com', 4, 30], '每週目標不變');
  const D = E.api('me', 'today'); assert.strictEqual(D.exam.days, 20); assert.ok(D.sprint.final);
  assert.strictEqual(E.api('me', 'progress').phase.name, '衝刺');
  E.api('me', 'planSet', { chapters: 5, questions: 30 }); assert.strictEqual(E.api('me', 'plan').exam.days, 20, '改目標不會洗掉日期');
  assert.throws(() => E.api('me', 'planSet', { exam: '2020-01-01' }), /今天以後/); assert.throws(() => E.api('me', 'planSet', { exam: 'abc' }), /今天以後/);
  assert.strictEqual(E.api('me', 'planSet', { exam: '' }).exam.mine, false); assert.strictEqual(E.api('me', 'today').sprint, null);
});

t('值班保護：漏一天不斷、7 天內只能用一次、漏兩天就斷', () => {
  const R = (l, t) => S.studyRun_(l.map(x => '2026-12-' + x), '2026-12-' + t);
  let r = R(['01', '02', '04', '05'], '05');
  assert.strictEqual(r.cur, 4, '3 號值班沒讀'); assert.deepStrictEqual(plain(r.shields), ['2026-12-03']); assert.strictEqual(r.ready, false);
  assert.strictEqual(R(['01', '02', '04', '06'], '06').cur, 1, '7 天內第二次漏');
  assert.strictEqual(R(['01', '03', '04', '05', '06', '07', '08', '10'], '10').cur, 8, '隔 7 天可以再用');
  assert.strictEqual(R(['01', '02', '05'], '05').cur, 1, '漏兩天');
  assert.strictEqual(R(['01', '02'], '04').cur, 2, '昨天漏了、今天還沒做：保護中');
  assert.strictEqual(R(['01', '02'], '05').cur, 0);
  assert.strictEqual(R([], '05').cur, 0);
});

t('每週弱點魔王：挑前 4 週最弱的一類、答對扣血、打倒 +100 XP、下週不連任；熱力圖', () => {
  const G = S.studyGameCalc_, qTopic = { s: '結石', i: '感染', x: '外傷' }, topicN = { 結石: 40, 感染: 40, 外傷: 8, 移植: 3 };
  const L = []; const add = (d, id, ok, n) => { for (let k = 0; k < n; k++) L.push([d + ' 10:00:00', 'me', id, '每日', 'A', ok ? '對' : '錯', 5]); };
  const run = today => G({ ans: L, qTopic, topicN, daily: 999, today });
  add('2026-11-24', 's', 1, 9); add('2026-11-24', 'i', 1, 2); add('2026-11-24', 'i', 0, 6);
  let g = run('2026-12-02');                                   // 12/2 週三，那週週一 11/30
  assert.deepStrictEqual(plain(g.boss), { left: 5, wk: '2026-11-30', topic: '感染', max: 15, hp: 15, acc: 25 });
  add('2026-12-02', 'i', 1, 14); add('2026-12-02', 'i', 0, 1); add('2026-12-02', 's', 1, 2);
  g = run('2026-12-02'); assert.strictEqual(g.boss.hp, 1, '別類和答錯不扣血'); assert.strictEqual(g.stats.bosses, 0);
  const before = g.today; add('2026-12-02', 'i', 1, 1); g = run('2026-12-02');
  assert.strictEqual(g.boss.hp, 0); assert.strictEqual(g.stats.bosses, 1); assert.ok(g.ach.find(a => a.id === 'boss1').got);
  assert.strictEqual(g.today - before, 100 + 12, '打倒 +100，那一題本身 10＋連對 2');
  add('2026-12-03', 'i', 1, 1); assert.strictEqual(run('2026-12-03').stats.bosses, 1, '同一週不重複給');
  assert.notStrictEqual(run('2026-12-07').boss.topic, '感染', '打倒過的下週不連任');
  assert.strictEqual(g.heat.from, '2026-08-10'); assert.strictEqual(g.heat.n.slice(-1)[0], 18); assert.strictEqual(new Date(g.heat.from).getUTCDay(), 1);
  // 沒有資料：依週次輪流，題數不到 5 的類別不出；題庫沒題目就沒有魔王
  const e = G({ topicN, today: '2026-12-02' }).boss; assert.ok(['結石', '感染', '外傷'].includes(e.topic) && e.acc === null);
  if (e.topic === '外傷') assert.strictEqual(e.max, 4);
  assert.strictEqual(G({ today: '2026-12-02' }).boss, null);
});

t('遊戲化 API：從試算表算、完成每日題數開寶箱（必背一條）', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['必背'].data.push([97, 'MET 首選', 'tamsulosin（假資料）', '', 'AI 整理', '結石']);
  E.sheets['題目'].data.push(['g1', 'mcq', 97, '', '結石', '假題', JSON.stringify(['a', 'b']), 'A', '', '', '', '', '啟用']);
  let g = E.api('me', 'game');
  assert.strictEqual(g.xp, 0); assert.strictEqual(g.level, 1); assert.ok(!g.gift);
  for (let i = 0; i < 10; i++) E.sheets['作答'].data.push(['2026-12-03 08:00:00', 'r3@example.com', 'g1', '每日', 'A', '對', 3]);
  E.sheets['作答'].data.push(['2026-12-03 08:00:00', 'r1@example.com', 'g1', '每日', 'A', '對', 3]);
  g = E.api('me', 'game');
  assert.strictEqual(g.stats.n, 10, '只算自己的');
  assert.ok(g.goalDone && g.gift && g.gift.title === 'MET 首選');
});

t('外院帳號：不能改全科共用的資料，AI 每天有上限', () => {
  const E = makeEnv(); E.studySetup();
  E.sheets['題目'].data.push(['p1', 'mcq', 97, '', '結石', '公用假題', JSON.stringify(['a', 'b', 'c', 'd', 'e']), 'A', '', '', '', '', '啟用', '']);
  // 標待查：公用題只記原因、不停用；科內帳號照舊停用
  assert.deepStrictEqual(E.api('guest', 'flag', { id: 'p1', reason: '答案怪' }), { reported: true });
  let row = E.sheets['題目'].data.find(r => r[0] === 'p1');
  assert.strictEqual(row[12], '啟用'); assert.ok(/外院回報.*答案怪/.test(row[13]));
  E.api('me', 'flag', { id: 'p1', reason: '查' });
  row = E.sheets['題目'].data.find(r => r[0] === 'p1');
  assert.strictEqual(row[12], '待查');
  // 章節已讀：外院記在自己的計畫列，不動章節分頁，也不影響科內
  const chRow = () => E.sheets['章節'].data.find(r => +r[0] === 97);
  const before = chRow()[4];
  const P = E.api('guest', 'read', { ch: 97, done: true });
  assert.strictEqual(chRow()[4], before, '章節分頁沒被改');
  const mineRow = E.sheets['計畫'].data.find(r => r[0] === 'x@gmail.com');
  assert.deepStrictEqual(Object.keys(JSON.parse(mineRow[3])), ['97']);
  assert.ok(P && P.ch, '回傳計畫');
  E.api('guest', 'planSet', { chapters: 3, questions: 50 });
  assert.ok(JSON.parse(E.sheets['計畫'].data.find(r => r[0] === 'x@gmail.com')[3])['97'], '改每週目標不會洗掉已讀');
  E.api('guest', 'read', { ch: 97, done: false });
  assert.deepStrictEqual(JSON.parse(E.sheets['計畫'].data.find(r => r[0] === 'x@gmail.com')[3]), {});
  // AI 出卡（全科共用）只開放科內
  assert.throws(() => E.api('guest', 'cardGen', { ch: 97 }), /科內/);
  // AI 次數上限
  E.props.STUDY_OUT_AI = '2';
  E.studyAiTick_('x@gmail.com'); E.studyAiTick_('x@gmail.com');
  assert.throws(() => E.studyAiTick_('x@gmail.com'), /AI 次數用完/);
  for (let i = 0; i < 5; i++) E.studyAiTick_('r3@example.com');   // 科內不限
});

t('前輩考點清單：科內才看得到、各自打勾、不影響計畫其他欄；同級章節照梯隊排', () => {
  const S = makeEnv(); S.studySetup();
  S.sheets['考點'].data.push(['小兒泌尿', 4, '難', '差', '假', '假考點丙', ''], ['外傷', 1, '易', '好', '假教科書', '假考點甲\n假考點乙\n', '假提醒']);
  let r = S.api('me', 'focus');
  assert.deepStrictEqual(r.list.map(x => [x.topic, x.points.length]), [['外傷', 2], ['小兒泌尿', 1]]);
  assert.deepStrictEqual(S.api('guest', 'focus').list, []);
  const id = r.list[0].points[0].id;
  assert.throws(() => S.api('guest', 'focusTick', { id, on: true }), /科內/);
  assert.throws(() => S.api('me', 'focusTick', { id: 'nope', on: true }), /找不到/);
  S.api('me', 'planSet', { chapters: 3, questions: 50, exam: '2028-07-01' });
  S.api('me', 'focusTick', { id, on: true });
  S.api('me', 'planSet', { chapters: 4 });
  assert.ok(S.api('me', 'focus').done[id]); assert.ok(!S.api('other', 'focus').done[id]);
  const row = S.sheets['計畫'].data.find(x => x[0] === 'r3@example.com');
  assert.deepStrictEqual([row[1], row[2], row[4]], [4, 50, '2028-07-01']);
  S.api('me', 'focusTick', { id, on: false }); assert.deepStrictEqual(S.api('me', 'focus').done, {});
  const mk = (ch, topic) => ({ ch, name: 'c' + ch, topic, pri: '中', read: false });
  const p = plain(S.studyPlanBuild_({ chs: [mk(32, '小兒泌尿'), mk(69, '男性學（含生殖）'), mk(94, '外傷'), mk(129, '腎臟／輸尿管／膀胱腫瘤')], today: '2026-12-25', goalCh: 4, goalQ: 0, set: { daily: 10 }, qDone: 0 }));
  assert.deepStrictEqual(p.ch.list.map(x => x.ch), [94, 129, 69, 32]);
});

t('速記卡：一頁速記表一列一張、多欄標欄名、筆記改了跟著改且進度留著、讀不到表不動', () => {
  const E = kbEnv(), rt = x => [{ plain_text: x }], tb = [['主題', '重點', '數字'], ['SWL', '首選', '1 cm'], ['SWL', '補充', ''], ['MET', '=假', ''], ['', '略', '']];
  let label = '一頁速記';
  const row = c => ({ type: 'table_row', table_row: { cells: c.map(rt) } });
  E.Utilities.sleep = () => {};
  E.UrlFetchApp = { fetch: url => { const id = url.match(/blocks\/([^/]+)/)[1];
    const R = /^abcd/.test(id) ? [{ id: '97979797-9797-9797-9797-979797979797', type: 'child_page', child_page: { title: 'Ch 97 : X' } }]
      : id === 'tb' ? tb.map(row) : [{ id: 'h', type: 'heading_1', heading_1: { rich_text: rt('CALCULI (輸尿管結石)') } }, { id: 'p', type: 'paragraph', paragraph: { rich_text: rt(label) } }, { id: 'tb', type: 'table', has_children: true, table: {} }];
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ results: R, has_more: false }) }; } };
  assert.throws(() => E.api('guest', 'cardNote', { ch: 97 }), /科內/);
  assert.deepStrictEqual(plain(E.api('me', 'cardNote', { ch: 97 })), { n: 2, changed: 2 });
  const rows = () => E.sheets['卡片'].data.slice(1);
  assert.deepStrictEqual(plain(rows().map(r => [r[1], r[2], r[3], r[5]])), [['速記', '輸尿管結石：SWL', '重點：首選\n數字：1 cm\n重點：補充', 97], ['速記', '輸尿管結石：MET', '重點：=假', 97]]);
  const id = rows()[0][0];
  assert.strictEqual(E.api('me', 'cards', { ch: 97 }).fresh.length, 2, '選了章就不用先挑');
  assert.strictEqual(E.api('me', 'cards', {}).fresh.length, 0);
  E.api('me', 'cardReview', { id, grade: 2 }); E.api('me', 'cardTag', { id, tag: '易錯' });
  tb[1][1] = '改過'; tb.splice(3, 1);
  assert.strictEqual(E.api('me', 'cardNote', { ch: 97 }).changed, 2);
  assert.ok(/改過/.test(rows()[0][3])); assert.strictEqual(rows()[1][1], '已移除');
  const c = E.api('me', 'cardCands', { which: 'kept', tag: '易錯' }).list;
  assert.deepStrictEqual([c.length, c[0].id, c[0].tags[0]], [1, id, '易錯']);
  assert.strictEqual(E.api('me', 'cardNote', { ch: 97 }).changed, 0);
  label = '總論'; assert.deepStrictEqual(plain(E.api('me', 'cardNote', { ch: 97 })), { n: 0, changed: 0 });
  assert.strictEqual(rows()[0][1], '速記', '讀不到表不動原本的卡');
});

t('每日出卡：優先級高的先；舊筆記出的 AI 卡重出，有人保留的留著', () => {
  const E = kbEnv(); const ids = { 95: '95'.repeat(16), 1: '01'.repeat(16) };
  E.Utilities.sleep = () => {};
  E.UrlFetchApp = { fetch: url => { const id = url.match(/blocks\/([^/]+)/)[1];
    const R = /^abcd/.test(id) ? Object.keys(ids).map(k => ({ id: ids[k], type: 'child_page', child_page: { title: 'Ch ' + k + ' : X' } })) : [{ id: 'p', type: 'paragraph', paragraph: { rich_text: [{ plain_text: '假內容'.repeat(100) }] } }];
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ results: R, has_more: false }) }; } };
  let k = 0; E.aiCall_ = () => ({ cards: [{ front: '新卡' + (++k), back: 'x' }] });
  E.sheets['卡片'].data.push(['cold1', 'AI', '舊卡一', 'a', '結石', 95, '', '2026-12-20', '每日排程'], ['cold2', 'AI', '舊卡二', 'b', '結石', 95, '', '2026-12-20', '每日排程']);
  E.api('me', 'cardDecide', { ids: ['cold2'], keep: true });
  assert.ok(/^Ch 1：1 張$/.test(E.studyCardsAuto()), '改版前不重出');
  E.setToday('2026-12-28');
  assert.ok(/Ch 95：1 張\nCh 1：1 張/.test(E.studyCardsAuto()), '高優先先做');
  const kind = id => E.sheets['卡片'].data.find(r => r[0] === id)[1];
  assert.deepStrictEqual([kind('cold1'), kind('cold2')], ['停用', 'AI']);
  assert.strictEqual(E.studyCardsAuto(), '沒有要產生的章節', '重出過就不再重出');
});

t('自己做卡：預設只有自己看得到、分享只限科內、不能改別人的、擋病歷號、標籤限制', () => {
  const E = makeEnv(); E.studySetup();
  const a = E.api('guest', 'cardSave', { front: '假問', back: '=假答', topic: '結石', tags: ['易錯', 'a,b'] });
  assert.strictEqual(E.api('me', 'cards', {}).stats.all, 0, '別人看不到');
  const g = E.api('guest', 'cards', {}); assert.deepStrictEqual([g.stats.kept, g.fresh.length, g.tags.length], [1, 1, 2]);
  assert.throws(() => E.api('guest', 'cardSave', { front: 'x', back: 'y', topic: '結石', share: true }), /科內/);
  assert.throws(() => E.api('guest', 'cardSave', { front: '假問', back: 'y', topic: '結石' }), /一樣/);
  assert.throws(() => E.api('guest', 'cardSave', { front: '1234567', back: 'y', topic: '結石' }), /病人資料/);
  assert.throws(() => E.api('me', 'cardSave', { id: a.id, front: 'x', back: 'y', topic: '結石' }), /自己做/);
  assert.throws(() => E.api('me', 'cardDelete', { id: a.id }), /自己做/);
  assert.throws(() => E.api('me', 'cardTag', { id: a.id, tag: 'x' }), /找不到/);
  E.api('me', 'cardSave', { front: '共用', back: 'y', ch: 97, share: true });
  const s = E.api('guest', 'cardCands', {}).list; assert.deepStrictEqual([s.length, s[0].kind, s[0].mine, s[0].topic], [1, '分享', false, '結石']);
  assert.ok(!JSON.stringify(s).includes('r3@example.com'), '不外流作者帳號');
  E.api('guest', 'cardDelete', { id: a.id }); assert.strictEqual(E.api('guest', 'cards', {}).stats.kept, 0);
  E.api('guest', 'cardSave', { front: '假問', back: '再做', topic: '結石' }); assert.strictEqual(E.api('guest', 'cards', {}).stats.kept, 1, '刪掉後可以再做');
});

t('只練一章：自己待審的 AI 題練得到、別人的不行，不進每日練習', () => {
  const E = makeEnv(); E.studySetup();
  const q = (id, ch, st, own, tp) => [id, 'mcq', ch, '', tp || '結石', '假 ' + id, JSON.stringify(['a', 'b', 'c']), 'A', '', '', '', '', st, '', '', '', '', '', '', own];
  E.sheets['題目'].data.push(q('p', 97, '啟用', ''), q('x', 97, '啟用', '', '感染'), q('d', 97, '待審', 'r3@example.com'), q('g', 97, '待審', 'x@gmail.com'), q('o', 96, '啟用', ''), q('s', 97, '待查', ''));
  const r = E.api('me', 'today', { ch: 97 });
  assert.deepStrictEqual(plain(r.items.map(i => i.id).sort()), ['d', 'p', 'x']);
  assert.deepStrictEqual([r.items.find(i => i.id === 'd').draft, r.chap.ch, r.chap.all], [1, 97, 3]);
  assert.ok(E.api('me', 'answer', { id: 'd', choice: 'A' }).correct);
  assert.strictEqual(E.api('me', 'today', { ch: 97 }).items.length, 2, '今天做過的不再出');
  assert.ok(!E.api('me', 'today', {}).items.some(i => i.id === 'd'));
});

t('邊讀邊記：一章讀成樹（表格、巢狀）、有快取；重點各人分開、擋病歷號', () => {
  const E = kbEnv(), F = fakeNotion(E);
  assert.throws(() => E.api('guest', 'noteRead', { ch: 97 }), /科內/);
  const r = plain(E.api('me', 'noteRead', { ch: 97 }));
  assert.deepStrictEqual(r.blocks.map(b => b.t), ['heading_2', 'paragraph', 'table', 'toggle']);
  assert.deepStrictEqual(r.blocks[2].c[0].r, [[['SWL', '']], [['< 1 cm', '']]]);
  assert.strictEqual(r.blocks[3].c[0].x[0][0], '安全導線先放（假資料）'); assert.ok(r.full && r.ch === 97);
  const n0 = F.calls.filter(u => /97979797/.test(u)).length; E.api('me', 'noteRead', { ch: 97 });
  assert.strictEqual(F.calls.filter(u => /97979797/.test(u)).length, n0, '第二次用快取');
  const a = E.api('me', 'hlSave', { ch: 97, text: '=重點', block: 'p1' });
  assert.strictEqual(E.api('me', 'hlSave', { ch: 97, text: '=重點', block: 'p1' }).id, a.id, '同一段不重複記');
  E.api('me', 'hlSave', { id: a.id, note: '註記' });
  assert.throws(() => E.api('me', 'hlSave', { id: a.id, note: '病人 1234567' }), /病人資料/);
  assert.throws(() => E.api('guest', 'hlSave', { id: a.id, note: 'x' }), /找不到/);
  assert.throws(() => E.api('guest', 'hlDelete', { id: a.id }), /找不到/);
  const L = E.api('me', 'hlList', {}).list; assert.deepStrictEqual([L.length, L[0].text, L[0].note], [1, '=重點', '註記']);
  assert.strictEqual(E.api('guest', 'hlList', {}).list.length, 0);
  E.api('me', 'hlDelete', { id: a.id }); assert.strictEqual(E.api('me', 'hlList', {}).list.length, 0);
});

t('一鍵把重點做成單字卡：AI 出問題、沒有 AI 用段落標題；只能用自己的重點；章節帶主題', () => {
  const E = kbEnv();
  const a = E.api('me', 'hlSave', { ch: 97, text: 'MET 用 tamsulosin（假資料）', block: 'p1' }), b = E.api('me', 'hlSave', { ch: 97, text: '>1 cm 先考慮 URS（假資料）', block: 'p2' });
  assert.ok(plain(E.api('me', 'hlList', {})).chs.find(c => c.ch === 97).topic, '章節清單帶主題（選筆記照主題分）');
  let sent = '';
  E.aiCall_ = c => { sent = c[0].text; return { cards: [{ i: 1, front: '輸尿管結石 MET 用什麼藥？', back: 'tamsulosin' }] }; };
  const r = plain(E.api('me', 'hlCard', { items: [{ id: a.id, ctx: 'Medical expulsive therapy' }, { id: b.id }] }));
  assert.ok(/Medical expulsive therapy/.test(sent) && /tamsulosin/.test(sent), '送給 AI 的有段落標題和重點');
  assert.deepStrictEqual([r.made.length, r.fail.length, r.ai], [2, 0, true]);
  const C = E.sheets['卡片'].data.slice(1);
  assert.ok(C.some(x => x[2] === '輸尿管結石 MET 用什麼藥？' && x[3] === 'tamsulosin' && x[1] === '自製' && +x[5] === 97));
  assert.ok(C.some(x => /^Ch 97/.test(x[2]) && /URS/.test(x[3])), 'AI 沒給的那條用章名當正面、重點當背面');
  assert.ok(E.sheets['卡片狀態'].data.slice(1).some(x => x[1] === r.made[0].card && x[2] === '保留' && /重點/.test(x[9])), '直接保留、貼「重點」標籤');
  E.aiCall_ = () => { throw new Error('沒有設定 CLAUDE_API_KEY 或 GEMINI_KEY'); };
  const c = E.api('me', 'hlSave', { ch: 97, text: '另一條（假資料）', block: 'p3' });
  assert.strictEqual(plain(E.api('me', 'hlCard', { items: [{ id: c.id, ctx: '標題甲' }] })).made.length, 1, '沒有 AI 金鑰也做得出來');
  assert.ok(E.sheets['卡片'].data.some(x => /^標題甲：/.test(x[2])));
  assert.throws(() => E.api('guest', 'hlCard', { items: [{ id: a.id }] }), /找不到/, '別人的重點不行');
});

t('泌尿醫學知識庫：列出子頁（照標題分組）、只能讀知識庫底下的頁、重點與做卡用頁名', () => {
  const E = kbEnv(), rt = t => [{ plain_text: t }], calls = [];
  const res = (o, c) => ({ getResponseCode: () => c || 200, getContentText: () => JSON.stringify(o) });
  const K = 'cb000000000000000000000000000001', CAMP = 'abcd0000000000000000000000000001', EAU = 'ea000000000000000000000000000001', BL = 'b1000000000000000000000000000001', OUT = 'ff000000000000000000000000000001', TG = 'a7000000000000000000000000000001';
  const kids = { [K]: [{ id: 'h1', type: 'heading_1', heading_1: { rich_text: rt('教科書') } }, { id: CAMP, type: 'child_page', child_page: { title: 'Campbell Urology' } },
      { id: 'h2', type: 'heading_1', heading_1: { rich_text: rt('Guidelines') } }, { id: EAU, type: 'child_page', child_page: { title: 'EAU guideline' } }, { id: 'h3', type: 'heading_1', heading_1: { rich_text: rt('空的分組') } }],
    [CAMP]: [{ id: '97979797-9797-9797-9797-979797979797', type: 'child_page', child_page: { title: 'Ch 97 : Ureteral Calculi' } }],
    [EAU]: [{ id: TG, type: 'toggle', has_children: true, toggle: { rich_text: rt('膀胱') } }, { id: 'p0', type: 'paragraph', paragraph: { rich_text: rt('說明') } }],
    [TG]: [{ id: BL, type: 'child_page', child_page: { title: 'EAU 膀胱癌' } }],
    [BL]: [{ id: 'x1', type: 'paragraph', paragraph: { rich_text: rt('BCG 誘導 6 週（假資料）') } }] };
  const pages = { [CAMP]: { parent: { type: 'page_id', page_id: K } }, [BL]: { parent: { type: 'block_id', block_id: TG }, properties: { title: { type: 'title', title: rt('EAU 膀胱癌') } } }, [OUT]: { parent: { type: 'workspace' } } };
  E.Utilities.sleep = () => {};
  E.UrlFetchApp = { fetch: url => { calls.push(url); const m = url.match(/blocks\/([^/?]+)\/children/); if (m) return res({ results: kids[m[1].replace(/-/g, '')] || kids[m[1]] || [], has_more: false });
    const b = url.match(/blocks\/([^/?]+)$/); if (b) return res({ parent: { type: 'page_id', page_id: EAU } });
    const p = url.match(/pages\/([^/?]+)$/); if (p && pages[p[1]]) return res(pages[p[1]]); return res({ message: 'nope' }, 404); } };
  const R = plain(E.api('me', 'kbList', {}));
  assert.ok(R.root && R.page === K, '知識庫首頁＝Campbell 目錄的上一層 ');
  assert.deepStrictEqual(R.items.map(x => x.h || x.t), ['教科書', 'Campbell Urology', 'Guidelines', 'EAU guideline'], '照標題分組，空的分組拿掉');
  assert.strictEqual(plain(E.api('me', 'kbList', { page: CAMP })).items[0].ch, 97, 'Campbell 的章對到章號');
  const G = plain(E.api('me', 'kbList', { page: EAU }));
  assert.deepStrictEqual([G.own, G.items.map(x => x.t)], [2, ['EAU 膀胱癌']], '收在 toggle 裡的子頁也找得到；這頁自己有內容');
  assert.throws(() => E.api('guest', 'kbList', {}), /科內/);
  assert.throws(() => E.api('me', 'noteRead', { page: OUT }), /不在泌尿醫學知識庫/, '知識庫外的頁不能讀');
  E.CacheService.getScriptCache().remove && E.CacheService.getScriptCache().remove('study:kbok:' + BL);
  const r = plain(E.api('me', 'noteRead', { page: BL }));
  assert.deepStrictEqual([r.ch, r.pg, r.name, r.blocks[0].x[0][0]], [0, BL, 'EAU 膀胱癌', 'BCG 誘導 6 週（假資料）']);
  const h = E.api('me', 'hlSave', { page: BL, pn: 'EAU 膀胱癌', text: 'BCG 誘導 6 週（假資料）', block: 'x1' });
  const L = plain(E.api('me', 'hlList', {})).list;
  assert.deepStrictEqual([L[0].ch, L[0].pg, L[0].pn], [0, BL, 'EAU 膀胱癌'], '重點記得是哪一頁');
  E.aiCall_ = () => ({ cards: [{ i: 1, front: 'BCG 誘導幾週？（假）', back: '6 週', topic: '腎臟／輸尿管／膀胱腫瘤' }] });
  assert.strictEqual(plain(E.api('me', 'hlCard', { items: [{ id: h.id }] })).made.length, 1);
  assert.ok(E.sheets['卡片'].data.some(x => x[2] === 'BCG 誘導幾週？（假）' && x[4] === '腎臟／輸尿管／膀胱腫瘤' && !x[5]), '沒有章號的卡用 AI 判斷的類別');
});

console.log(`\n全部通過（${n} 項）`);
