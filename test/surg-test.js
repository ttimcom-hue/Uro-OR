// 外科讀書（Surg.gs）測試：假的試算表與登入，只用假題目。用法：node test/surg-test.js
const assert = require('assert');
const { makeEnv, plain } = require('./surg-env.js');
const fake = (i, topic, extra) => Object.assign({ q: '（假題）第 ' + i + ' 題問什麼？' + topic, opts: ['甲', '乙', '丙', '丁'], ans: 'B', topic: topic, exp: '假解析 ' + i, src: '', year: '', no: '' }, extra || {});
let n = 0;
const t = (m, f) => { f(); n++; console.log('✓ ' + m); };

t('沒設定試算表、沒登入、沒核可的帳號都擋下', () => {
  assert.throws(() => makeEnv({ props: { SURG_SHEET_ID: '' } }).api('me', 'info', { exam: 'surg' }), /SURG_SHEET_ID/);
  const E = makeEnv();
  assert.throws(() => E.api('', 'info', { exam: 'surg' }), /auth/);
  assert.strictEqual(E.api('guest', 'info', { exam: 'surg' }).total, 0, '外院帳號也能用（只用自己上傳的）');
  assert.throws(() => E.api('me', 'info', { exam: 'xx' }), /不認得的考試/);
  assert.throws(() => E.api('me', 'nope', { exam: 'surg' }), /未知的動作/);
  const F = makeEnv({ props: { SURG_USERS: 'f@gmail.com' } });
  assert.strictEqual(F.api('friend', 'info', { exam: 'atls' }).total, 0, 'SURG_USERS 開放的帳號可以用');
  assert.deepStrictEqual(Object.keys(F.sheets).sort(), ['作答', '模考', '狀態', '重點', '題目', '關鍵字'].sort());
});

t('上傳：個人題庫只有本人看得到，外專和 ATLS 分開', () => {
  const E = makeEnv();
  const r = E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [fake(1, '上消化道'), fake(2, '乳房'), fake(3, '乳房', { ans: '' }), fake(4, '外傷與重症', { opts: ['只有一個'] })] });
  assert.deepStrictEqual([r.add, r.upd, r.rev, r.bad], [3, 0, 1, 1]);
  assert.ok(/選項少於 2 個/.test(r.notes[0]));
  E.api('me', 'upload', { exam: 'atls', kind: 'mcq', rows: [fake(9, '休克')] });
  let i = E.api('me', 'info', { exam: 'surg' });
  assert.deepStrictEqual([i.total, i.mine, i.review, i.fresh], [2, 3, 1, 2], '待查的題目不出題');
  assert.strictEqual(E.api('me', 'info', { exam: 'atls' }).total, 1);
  assert.strictEqual(E.api('other', 'info', { exam: 'surg' }).total, 0, '別人看不到我的題目');
  // 同一題重傳＝更新
  const r2 = E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [fake(3, '乳房', { ans: 'Ｃ' })] });
  assert.deepStrictEqual([r2.add, r2.upd, r2.rev], [0, 1, 0]);
  i = E.api('me', 'info', { exam: 'surg' });
  assert.deepStrictEqual([i.total, i.review], [3, 0]);
});

t('上傳：選項前綴去掉、更正答案 A/C、送分與看不懂的答案標待查、病歷號擋下', () => {
  const E = makeEnv();
  const r = E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [
    fake(1, 'x', { opts: ['(A) 甲', 'B. 乙', 'C、丙'], ans: 'A or C' }),
    fake(2, 'x', { ans: '送分' }),
    fake(3, 'x', { ans: '見解析' }),
    fake(4, 'x', { ans: 'E' }),
    fake(5, 'x', { exp: '病歷號 1234567 的病人' }),
    fake(6, 'x', { q: '電話 0912-345-678 的病人？' })
  ] });
  assert.deepStrictEqual([r.add, r.rev, r.bad], [4, 3, 2], 'E 超出 4 個選項也當沒答案');
  const row = E.sheets['題目'].data[1];
  assert.deepStrictEqual(plain(JSON.parse(row[5])), ['甲', '乙', '丙']);
  assert.strictEqual(row[6], 'A/C');
  assert.ok(r.notes.some(x => /病歷號/.test(x)) && r.notes.some(x => /電話/.test(x)));
  assert.throws(() => E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [] }), /沒有資料/);
  assert.throws(() => E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: Array(1501).fill(fake(1, 'x')) }), /最多 1500/);
});

t('公用題庫：只有管理員能放，核可帳號都練得到；刪除只刪自己的', () => {
  const E = makeEnv();
  assert.throws(() => E.api('me', 'upload', { exam: 'atls', kind: 'mcq', pub: true, rows: [fake(1, '休克')] }), /只有管理員/);
  E.api('boss', 'upload', { exam: 'atls', kind: 'mcq', pub: true, rows: [fake(1, '休克'), fake(2, '呼吸道與通氣')] });
  E.api('me', 'upload', { exam: 'atls', kind: 'mcq', rows: [fake(3, '休克')] });
  assert.deepStrictEqual([E.api('me', 'info', { exam: 'atls' }).total, E.api('other', 'info', { exam: 'atls' }).total], [3, 2]);
  assert.strictEqual(E.api('me', 'bankDelete', { exam: 'atls', kind: 'mcq' }).n, 1);
  assert.strictEqual(E.api('me', 'info', { exam: 'atls' }).total, 2, '公用的還在');
  assert.strictEqual(E.api('guest', 'info', { exam: 'atls' }).total, 0, '外院帳號看不到公用題庫');
  E.api('guest', 'upload', { exam: 'atls', kind: 'mcq', rows: [fake(5, '休克')] });
  assert.strictEqual(E.api('guest', 'info', { exam: 'atls' }).total, 1, '外院只看到自己上傳的');
  assert.strictEqual(E.api('me', 'info', { exam: 'atls' }).total, 2, '科內看不到外院的私人題');
  assert.throws(() => E.api('me', 'bankDelete', { exam: 'atls', kind: 'mcq', pub: true }), /只有管理員/);
  assert.strictEqual(E.api('boss', 'bankDelete', { exam: 'atls', kind: 'mcq', pub: true }).n, 2);
});

t('每日練習：新題各主題輪流；答對升盒、答錯隔天再出；到期的複習題排前面', () => {
  const E = makeEnv();
  const rows = [];
  for (let i = 1; i <= 30; i++) rows.push(fake(i, ['休克', '胸部創傷', '頭部創傷'][i % 3]));
  E.api('me', 'upload', { exam: 'atls', kind: 'mcq', rows });
  let d = E.api('me', 'today', { exam: 'atls', n: 6 }).list;
  assert.strictEqual(d.length, 6);
  assert.strictEqual(new Set(d.map(x => x.topic)).size, 3, '三個主題都有');
  assert.ok(d[0].ans && d[0].exp, '每日練習可以直接看答案解析');
  const a1 = E.api('me', 'answer', { exam: 'atls', id: d[0].id, choice: 'B' });
  const a2 = E.api('me', 'answer', { exam: 'atls', id: d[1].id, choice: 'a' });
  assert.deepStrictEqual([a1.correct, a2.correct, a2.ans], [true, false, 'B']);
  const st = E.sheets['狀態'].data;
  assert.deepStrictEqual(plain(st[1].slice(2, 6)), [1, '2026-12-16', 1, 1]);
  assert.deepStrictEqual(plain(st[2].slice(2, 6)), [0, '2026-12-16', 1, 0]);
  E.setToday('2026-12-16');
  d = E.api('me', 'today', { exam: 'atls', n: 5 }).list;
  assert.deepStrictEqual(d.slice(0, 2).map(x => x.id).sort(), [st[1][1], st[2][1]].sort(), '到期的先出');
  assert.strictEqual(d[0].id, st[2][1], '盒號低（答錯的）最先');
  // 指定主題
  const only = E.api('me', 'today', { exam: 'atls', n: 10, topic: '休克' }).list;
  assert.ok(only.length && only.every(x => x.topic === '休克'));
  // 錯題本
  assert.deepStrictEqual(E.api('me', 'wrong', { exam: 'atls' }).list.map(x => x.id), [st[2][1]]);
  assert.strictEqual(E.sheets['作答'].data.length, 3);
  assert.throws(() => E.api('other', 'answer', { exam: 'atls', id: d[0].id, choice: 'B' }), /找不到/);
});

t('背題：看答案標會不會；不會的先出、再來到期的、最後照上傳順序出新題；及格預估', () => {
  const E = makeEnv();
  E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map(i => fake(i, i <= 5 ? '上消化道' : '乳房')) });
  let i = E.api('me', 'info', { exam: 'surg' });
  assert.deepStrictEqual(plain(i.ready), { total: 10, seen: 0, known: 0, solid: 0, unknown: 0, score: 0, need: 6 });
  let f = E.api('me', 'flash', { exam: 'surg', n: 5 });
  assert.deepStrictEqual(f.list.map(q => q.q.match(/第 (\d+) 題/)[1]), ['1', '2', '3', '4', '5'], '新題照上傳順序，方便從頭背到尾');
  assert.strictEqual(f.list[0].ans, 'B', '背題帶答案');
  assert.deepStrictEqual(plain(f.left), { unknown: 0, due: 0, fresh: 10 });
  const id = k => f.list[k].id;
  E.api('me', 'mark', { exam: 'surg', id: id(0), known: true });
  E.api('me', 'mark', { exam: 'surg', id: id(1), known: true });
  E.api('me', 'mark', { exam: 'surg', id: id(2), known: false });
  const first = id(0), unk = id(2);
  // 不會的今天就再出現、排第一
  f = E.api('me', 'flash', { exam: 'surg', n: 3 });
  assert.strictEqual(f.list[0].id, unk);
  assert.strictEqual(f.list[0].box, 0);
  assert.ok(!f.list.some(q => q.id === first), '標會的不會當天又出現');
  assert.strictEqual(E.api('me', 'flash', { exam: 'surg', only: 'unknown' }).list.length, 1, '只背不會的');
  assert.strictEqual(E.api('me', 'flash', { exam: 'surg', only: 'fresh' }).list.length, 7);
  i = E.api('me', 'info', { exam: 'surg' });
  assert.deepStrictEqual([i.ready.seen, i.ready.known, i.ready.unknown, i.ready.score, i.ready.need], [3, 2, 1, 20, 4]);
  assert.strictEqual(i.due, 1, '不會的今天到期，刷題也會出');
  // 隔天：標會的到期，排在不會的後面、新題前面
  E.setToday('2026-12-16');
  f = E.api('me', 'flash', { exam: 'surg', n: 10 });
  assert.strictEqual(f.list[0].id, unk);
  assert.ok([f.list[1].id, f.list[2].id].includes(first), '到期複習在新題前面');
  assert.deepStrictEqual(plain(f.left), { unknown: 1, due: 2, fresh: 7 });
  E.api('me', 'mark', { exam: 'surg', id: first, known: true });
  E.api('me', 'mark', { exam: 'surg', id: unk, known: true });
  i = E.api('me', 'info', { exam: 'surg' });
  assert.deepStrictEqual([i.ready.known, i.ready.solid, i.ready.unknown], [3, 1, 0], '連兩次會升到第 2 盒');
  // 作答紀錄寫背題；錯的 id 擋下；別人的狀態分開
  assert.ok(E.sheets['作答'].data.some(r => r[4] === '背題' && r[5] === '不會'));
  assert.throws(() => E.api('me', 'mark', { exam: 'surg', id: 'nope', known: true }), /找不到/);
  assert.strictEqual(E.api('other', 'info', { exam: 'surg' }).ready.total, 0);
  // 刷題答錯也算「還不會」
  const E2 = makeEnv();
  E2.api('me', 'upload', { exam: 'atls', kind: 'mcq', rows: [fake(1, '休克'), fake(2, '休克')] });
  const q = E2.api('me', 'today', { exam: 'atls', n: 1 }).list[0];
  E2.api('me', 'answer', { exam: 'atls', id: q.id, choice: 'A', mode: 'today' });
  const r = E2.api('me', 'info', { exam: 'atls' }).ready;
  assert.deepStrictEqual([r.unknown, r.need], [1, 2], 'ATLS 用 80% 參考線');
  assert.strictEqual(E2.api('me', 'flash', { exam: 'atls', only: 'unknown' }).list[0].id, q.id);
});

t('複選題：答案連寫是複選、A/C 是都給分；全部選對才算對；背題好背的型態先出；自己的關鍵字', () => {
  const E = makeEnv();
  const o5 = ['甲', '乙', '丙', '丁', '戊'];
  E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [
    fake(1, 'x', { opts: o5, ans: 'A,C' }),            // 其他複選
    fake(2, 'x', { opts: o5, ans: 'ABCDE' }),          // 全選
    fake(3, 'x', { opts: o5, ans: 'A、B、C、E' }),      // 只有一個不選
    fake(4, 'x', { opts: o5, ans: 'C', type: '複選' }), // 複選只有一個答案
    fake(5, 'x', { ans: 'A/C' }),                       // 更正：兩個都給分
    fake(6, 'x', { opts: o5, ans: 'B D' })              // 其他複選
  ] });
  const rows = E.sheets['題目'].data.slice(1);
  assert.deepStrictEqual(rows.map(r => r[6]), ['AC', 'ABCDE', 'ABCE', 'C', 'A/C', 'BD']);
  assert.deepStrictEqual(rows.map(r => r[13]), ['', '', '', '複選', '', '']);
  const no = q => q.q.match(/第 (\d+) 題/)[1];
  let f = E.api('me', 'flash', { exam: 'surg', n: 10 }).list;
  assert.deepStrictEqual(f.map(no), ['4', '5', '2', '3', '1', '6'], '只有一個答案 → 全選 → 只有一個不選 → 其他');
  assert.deepStrictEqual(f.map(q => q.multi), [true, false, true, true, true, true]);
  assert.deepStrictEqual(E.api('me', 'flash', { exam: 'surg', n: 10, order: 'upload' }).list.map(no), ['1', '2', '3', '4', '5', '6']);
  const id = k => f.find(q => no(q) === k).id;
  // 作答：複選要完全一樣（順序不拘）；A/C 選一個就對
  assert.strictEqual(E.api('me', 'answer', { exam: 'surg', id: id('3'), choice: 'ECBA' }).correct, true);
  assert.strictEqual(E.api('me', 'answer', { exam: 'surg', id: id('1'), choice: 'A' }).correct, false, '少選不算對');
  assert.strictEqual(E.api('me', 'answer', { exam: 'surg', id: id('4'), choice: 'C' }).correct, true);
  assert.strictEqual(E.api('me', 'answer', { exam: 'surg', id: id('5'), choice: 'C' }).correct, true);
  // 模考也一樣
  const r = E.api('me', 'mockSubmit', { exam: 'surg', answers: [{ id: id('2'), choice: 'ABCDE' }, { id: id('6'), choice: 'BDE' }], sec: 10 });
  assert.deepStrictEqual(r.detail.map(d => [d.choice, d.correct]), [['ABCDE', true], ['BDE', false]]);
  // 自己的關鍵字：每人每題一條，可以改、可以清掉；別人看不到
  E.api('me', 'key', { exam: 'surg', id: id('1'), text: '甲丙兩個' });
  E.api('me', 'key', { exam: 'surg', id: id('1'), text: '只選甲丙' });
  assert.strictEqual(E.sheets['關鍵字'].data.length, 2);
  f = E.api('me', 'flash', { exam: 'surg', n: 10, order: 'upload' }).list;
  assert.strictEqual(f.find(q => q.id === id('1')).key, '只選甲丙');
  assert.throws(() => E.api('me', 'key', { exam: 'surg', id: id('1'), text: '病歷號 1234567' }), /病歷號/);
  assert.throws(() => E.api('other', 'key', { exam: 'surg', id: id('1'), text: 'x' }), /找不到/);
  E.api('me', 'key', { exam: 'surg', id: id('1'), text: '' });
  assert.strictEqual(E.api('me', 'flash', { exam: 'surg', n: 10, order: 'upload' }).list[0].key, '');
});

t('關鍵字提示：答案型態一句話、選項不同的那一段、題幹的否定字', () => {
  const S = require('../surg-bank.js');
  assert.strictEqual(S.patLabel('ABCDE', 5, true), '複選・全選');
  assert.strictEqual(S.patLabel('ABCE', 5, true), '複選・只有 D 不選');
  assert.strictEqual(S.patLabel('C', 4, true), '複選・只選 C');
  assert.strictEqual(S.patLabel('BD', 5, true), '複選・選 BD（不選 ACE）');
  assert.strictEqual(S.patLabel('A/C', 4, false), 'A 或 C 都給分');
  assert.strictEqual(S.patLabel('B', 4, false), '答案 B');
  const h = S.hints({ q: '（假題）下列何者錯誤？', opts: ['甲的治療是 5 cm 以上切除', '甲的治療是 3 cm 以上切除', '甲的治療是觀察'], ans: 'B', multi: false });
  assert.deepStrictEqual(h.words, ['3 cm 以上切除']);
  assert.strictEqual('（假題）下列何者錯誤？'.slice(h.neg[0][0], h.neg[0][1]), '錯誤');
  assert.deepStrictEqual(S.negRanges('Which is NOT true? All EXCEPT').length, 2);
  // 題型欄對得上每一列
  const B = require('../study-bank.js');
  const csv = S.mcqTemplate('surg');
  const rows = B.mcqFromCsv(csv).rows, T = S.mcqTypes(B.parseCsv(csv));
  assert.strictEqual(rows.length, T.length);
  assert.deepStrictEqual(T, ['單選', '單選', '複選', '複選']);
});

t('模考：不帶答案出題，交卷計分、分主題、進複習排程、記錄', () => {
  const E = makeEnv();
  const rows = [];
  for (let i = 1; i <= 12; i++) rows.push(fake(i, i % 2 ? '休克' : '頭部創傷'));
  E.api('me', 'upload', { exam: 'atls', kind: 'mcq', rows });
  const m = E.api('me', 'mock', { exam: 'atls', n: 10 });
  assert.strictEqual(m.list.length, 10);
  assert.ok(m.list.every(x => x.ans === undefined && x.exp === undefined), '模考題目不帶答案');
  const answers = m.list.map((x, i) => ({ id: x.id, choice: i < 8 ? 'B' : i === 8 ? 'C' : '' }));
  answers.push({ id: m.list[0].id, choice: 'C' });   // 重複的只算第一次
  const r = E.api('me', 'mockSubmit', { exam: 'atls', answers, sec: 600 });
  assert.deepStrictEqual([r.n, r.ok, r.score, r.pass], [10, 8, 80, true], 'ATLS 80% 及格');
  assert.strictEqual(r.topics.reduce((s, x) => s + x.n, 0), 10);
  assert.strictEqual(r.detail[9].correct, false);
  assert.strictEqual(E.sheets['狀態'].data.length, 1 + 9, '沒作答的不進複習');
  assert.strictEqual(E.sheets['作答'].data.length, 1 + 10);
  const info = E.api('me', 'info', { exam: 'atls' });
  assert.deepStrictEqual(info.mocks.map(x => x.score), [80]);
  assert.ok(info.topics.every(x => x.acc != null));
  assert.throws(() => E.api('me', 'mockSubmit', { exam: 'atls', answers: [] }), /沒有作答/);
  assert.throws(() => E.api('me', 'mockSubmit', { exam: 'atls', answers: [{ id: 'nope', choice: 'A' }] }), /不在題庫/);
});

t('重點：上傳、列出、同一條更新、刪除', () => {
  const E = makeEnv();
  let r = E.api('me', 'upload', { exam: 'surg', kind: 'note', rows: [{ topic: '乳房', text: '（假重點）甲乙丙', src: '自己整理' }, { topic: '', text: '（假重點）丁戊' }, { text: '' }] });
  assert.deepStrictEqual([r.add, r.bad], [2, 1]);
  r = E.api('me', 'upload', { exam: 'surg', kind: 'note', rows: [{ topic: '乳房', text: '（假重點）甲乙丙', src: '改過的出處' }] });
  assert.strictEqual(r.upd, 1);
  const L = E.api('me', 'notes', { exam: 'surg' }).list;
  assert.deepStrictEqual(L.map(x => [x.topic, x.src]), [['乳房', '改過的出處'], ['未分類', '']]);
  assert.strictEqual(E.api('other', 'notes', { exam: 'surg' }).list.length, 0);
  assert.strictEqual(E.api('me', 'notes', { exam: 'atls' }).list.length, 0);
  assert.strictEqual(E.api('me', 'info', { exam: 'surg' }).notes, 2);
  assert.strictEqual(E.api('me', 'bankDelete', { exam: 'surg', kind: 'note' }).n, 2);
});

t('個人題庫上限 5000 題', () => {
  const E = makeEnv();
  const many = k => Array.from({ length: 1500 }, (_, i) => fake(k * 10000 + i, 'x'));
  for (let k = 0; k < 3; k++) E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: many(k) });
  assert.throws(() => E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: many(9) }), /最多 5000/);
});

t('兩種考試都有建議主題、模考題數與及格線', () => {
  const E = makeEnv();
  ['surg', 'atls'].forEach(k => { const x = E.SURG_EXAMS[k]; assert.ok(x.cats.length >= 10 && x.mockN > 0 && x.pass > 0 && x.pass < 1); });
  // 外專甄審原則第四點列出的筆試範圍，每一科都要有對應主題；第五點 60 分及格
  const c = E.SURG_EXAMS.surg.cats.join('、');
  ['基本原則', '基礎醫學', '骨科', '泌尿科', '整形', '心臟血管外科', '神經外科', '麻醉', '小兒外科', '胸腔外科', '大腸直腸'].forEach(w => assert.ok(c.indexOf(w) >= 0, '外專範圍缺：' + w));
  assert.strictEqual(E.SURG_EXAMS.surg.pass, 0.6);
});
t('瀏覽器端：重點 CSV、兩種考試的範本讀得回來', () => {
  const SB = require('../surg-bank.js'), B = require('../study-bank.js');
  let r = SB.noteFromCsv('類別,內容,來源\n休克,（假）甲乙,筆記\n');
  assert.deepStrictEqual(r.rows, [{ topic: '休克', text: '（假）甲乙', src: '筆記' }]);
  assert.ok(/缺少欄位：重點/.test(SB.noteFromCsv('主題,出處\n甲,乙').err));
  assert.ok(/沒有資料/.test(SB.noteFromCsv('主題,重點').err));
  ['surg', 'atls'].forEach(k => {
    const m = B.mcqFromCsv(SB.mcqTemplate(k));
    assert.strictEqual(m.err, ''); assert.strictEqual(m.rows.length, 4); assert.strictEqual(m.rows[1].ans, 'A/C');
    const T = SB.mcqTypes(B.parseCsv(SB.mcqTemplate(k)));
    m.rows.forEach((r, i) => { r.type = T[i]; });
    const E = makeEnv();
    assert.ok(E.SURG_EXAMS[k].cats.indexOf(m.rows[0].topic) >= 0, '範本主題在建議清單裡');
    const up = E.api('me', 'upload', { exam: k, kind: 'mcq', rows: m.rows });
    assert.deepStrictEqual([up.add, up.rev, up.bad], [4, 0, 0]);
    assert.deepStrictEqual(E.sheets['題目'].data.slice(1).map(r => r[6] + r[13]), ['B', 'A/C', 'ABDE複選', 'C複選']);
    const nt = SB.noteFromCsv(SB.noteTemplate(k));
    assert.strictEqual(nt.rows.length, 2);
  });
});
t('公用題庫開放外院：外專看得到、ATLS 只給科內；SURG_OPEN 可以改', () => {
  const seed = props => {
    const E = makeEnv({ props });
    E.api('boss', 'upload', { exam: 'surg', kind: 'mcq', pub: true, rows: [fake(1, '乳房')] });
    E.api('boss', 'upload', { exam: 'atls', kind: 'mcq', pub: true, rows: [fake(2, '休克')] });
    return ['surg', 'atls'].map(exam => E.api('guest', 'info', { exam }).total);
  };
  assert.deepStrictEqual(seed(), [1, 0], '預設只開外專');
  assert.deepStrictEqual(seed({ SURG_OPEN: 'surg,atls' }), [1, 1]);
  assert.deepStrictEqual(seed({ SURG_OPEN: 'none' }), [0, 0]);
});

t('投稿：待審前別人看不到；只有管理員能審；通過、重複、退回；重傳要重審；刪掉就撤回', () => {
  const E = makeEnv(), X = { exam: 'surg' }, tot = s => E.api(s, 'info', X).total;
  E.api('guest', 'upload', { exam: 'surg', kind: 'mcq', rows: [fake(9, '乳房')] });
  assert.strictEqual(E.api('boss', 'review', X).n, 0, '沒勾投稿的不會送審');
  const r = E.api('guest', 'upload', { exam: 'surg', kind: 'mcq', give: true, rows: [fake(1, '乳房'), fake(2, '乳房')] });
  assert.strictEqual(r.give, 2);
  assert.strictEqual(tot('other'), 0, '待審的別人看不到');
  assert.throws(() => E.api('guest', 'review', X), /只有管理員/);
  let L = E.api('boss', 'review', X).list;
  assert.throws(() => E.api('guest', 'reviewDo', { exam: 'surg', ids: [L[0].id], ok: true }), /只有管理員/);
  assert.deepStrictEqual(E.api('boss', 'reviewDo', { exam: 'surg', ids: [L[0].id], ok: true }), { ok: 1, dup: 0, no: 0 });
  assert.deepStrictEqual(E.api('boss', 'reviewDo', { exam: 'surg', ids: [L[1].id], ok: false }), { ok: 0, dup: 0, no: 1 });
  assert.strictEqual(tot('other'), 1, '通過的才看得到，退回和沒投稿的看不到');
  assert.ok(!JSON.stringify(E.api('other', 'today', { exam: 'surg', n: 5 })).includes('x@gmail.com'), '不洩漏投稿者 email');
  // 別人投同一題＝重複，不會出現兩次
  E.api('friend', 'upload', { exam: 'surg', kind: 'mcq', give: true, rows: [fake(1, '乳房')] });
  L = E.api('boss', 'review', X).list;
  assert.deepStrictEqual(E.api('boss', 'reviewDo', { exam: 'surg', ids: L.map(q => q.id), ok: true }), { ok: 0, dup: 1, no: 0 });
  assert.strictEqual(tot('other'), 1);
  // 通過後改內容重傳要重新審核
  E.api('guest', 'upload', { exam: 'surg', kind: 'mcq', rows: [fake(1, '乳房', { ans: 'C' })] });
  assert.strictEqual(tot('other'), 0);
  L = E.api('boss', 'review', X).list; assert.strictEqual(L.length, 1);
  E.api('boss', 'reviewDo', { exam: 'surg', ids: [L[0].id], ok: true });
  assert.strictEqual(tot('other'), 1);
  E.api('guest', 'bankDelete', { exam: 'surg', kind: 'mcq' });
  assert.strictEqual(tot('other'), 0, '作者刪掉就撤回');
});

t('年度：只出那一年；西元與民國統一；同一題考過兩年會合併；沒標年度可以單獨選', () => {
  const E = makeEnv(), X = { exam: 'surg' }, up = rows => E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows });
  up([1, 2, 3, 4, 5, 6].map(i => fake(i, '乳房', { year: '2025' })).concat([fake(7, '乳房', { year: '113年' }), fake(8, '乳房')]));
  up([fake(1, '乳房', { year: '113' })]);
  const ys = () => E.api('me', 'info', X).years.map(y => [y.year, y.n]);
  assert.deepStrictEqual(ys(), [['114', 6], ['113', 2], ['-', 1]], '新的年度在前，沒標的最後');
  const nos = (op, year) => E.api('me', op, { exam: 'surg', n: 50, year }).list.map(q => +q.q.match(/第 (\d+) 題/)[1]).sort();
  ['flash', 'today', 'mock'].forEach(op => {
    assert.deepStrictEqual(nos(op, '113'), [1, 7], op);
    assert.deepStrictEqual(nos(op, '114'), [1, 2, 3, 4, 5, 6], op);
    assert.deepStrictEqual(nos(op, '-'), [8], op);
    assert.strictEqual(nos(op, '').length, 8, op);
  });
  const L = E.api('me', 'flash', { exam: 'surg', year: '113' }).list;
  assert.strictEqual(L[0].year, '113、114');
  E.api('me', 'answer', { exam: 'surg', id: L[1].id, choice: 'A' });
  assert.deepStrictEqual(nos('wrong', '113'), [7]);
  assert.deepStrictEqual(nos('wrong', '114'), []);
  up([fake(9, '乳房', { year: '112' }), fake(9, '乳房', { year: '111' })]);
  assert.deepStrictEqual(nos('flash', '111'), [9], '同一個檔案裡同題兩年也合併');
  assert.deepStrictEqual(plain(['１１４', '114-1', '民國 113 年', '2024/10/06', '', '模擬', 114].map(E.surgYear_)), ['114', '114', '113', '113', '', '模擬', '114']);
});

t('自動分類：主題名稱和 Surg.gs 一致，常見題目分得對', () => {
  const S = require('../surg-bank.js'), E = makeEnv();
  ['surg', 'atls'].forEach(k => assert.deepStrictEqual(Object.keys(S.TOPIC_KEYS[k]), plain(E.SURG_EXAMS[k].cats)));
  const g = (k, q, opts) => S.guessTopic(k, { q, opts: opts || [] });
  assert.strictEqual(g('surg', '（假題）關於乳癌前哨淋巴結切片'), '乳房');
  assert.strictEqual(g('surg', '（假題）甲狀腺結節的處置'), '內分泌（甲狀腺、副甲狀腺、腎上腺）');
  assert.strictEqual(g('surg', '（假題）新生兒膽道閉鎖'), '小兒外科');
  assert.strictEqual(g('surg', '（假題）下列何者正確', ['膀胱', '輸尿管', '胃']), '泌尿科');
  assert.strictEqual(g('atls', '（假題）Tension pneumothorax of the chest'), '胸部創傷');
  assert.strictEqual(g('atls', '（假題）孕婦車禍'), '孕婦創傷與親密暴力');
  assert.strictEqual(g('surg', '（假題）甲乙丙'), '', '猜不到就空白');
});

t('貼上匯入：Quizlet 匯出（Tab）、換行選項、單獨一行答案、看不懂的列出來', () => {
  const P = require('../surg-bank.js').mcqFromPaste([
    '1. （假題）甲問題？ A. 小於5% B. 5-10% C. 10-15% D. 15-20% E. 大於20%\tA',
    '（假題）維生素 A. 的複選', '(A) 甲', '(B) 乙 type B.', '(C) 丙', '(D) 丁', '(E) 戊\tA,B,D',
    '（假題）整頁複製？', 'A 甲', 'B 乙', 'C 丙', 'D 丁', 'C',
    '（假題）更正題？A、甲B、乙C、丙D、丁\tA/C',
    '（假名詞）只有定義\tA',
    '（假題）有解析？ A.甲 B.乙 C.丙\tB 因為乙'].join('\n'));
  assert.deepStrictEqual(P.rows.map(r => [r.q, r.opts.length, r.ans]), [
    ['（假題）甲問題？', 5, 'A'], ['（假題）維生素 A. 的複選', 5, 'ABD'], ['（假題）整頁複製？', 4, 'C'], ['（假題）更正題？', 4, 'A/C'], ['（假題）有解析？', 3, 'B']]);
  assert.strictEqual(P.rows[0].no, '1');
  assert.deepStrictEqual(P.rows[0].opts.slice(0, 2), ['小於5%', '5-10%']);
  assert.strictEqual(P.rows[1].opts[1], '乙 type B.');
  assert.strictEqual(P.rows[4].exp, '因為乙');
  assert.deepStrictEqual(P.bad, ['（假名詞）只有定義']);
});
t('組合題：整組一起出、照題號連續，後面的題帶前面的題幹；不同科同題號不會混在一起', () => {
  const E = makeEnv(), rows = [];
  const g = (sub, no, a, z) => fake(sub + no, sub, { q: `【組合題${a}-${z}】（假題）${sub} ${no}`, no: String(no), src: `假題庫 ${sub}單${no}｜假書`, year: '115' });
  for (let i = 1; i <= 30; i++) rows.push(fake(i, '主題' + i % 3, { no: String(i) }));
  rows.push(g('甲科', 15, 15, 17), g('甲科', 16, 15, 17), g('甲科', 17, 15, 17), g('乙科', 16, 16, 17), g('乙科', 17, 16, 17));
  rows.push(fake(99, '丙科', { q: '【組合題 5-6】（假題）題號不在範圍', no: '9' }));
  E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows });
  const check = L => {
    const by = {};
    L.forEach((x, i) => { if (x.grp) (by[x.grp] = by[x.grp] || []).push([i, +x.no, x]); });
    Object.values(by).forEach(v => {
      v.forEach((y, i) => { if (i) assert.deepStrictEqual([y[0], y[1]], [v[i - 1][0] + 1, v[i - 1][1] + 1], '連在一起、照題號'); });
      assert.strictEqual(new Set(v.map(y => y[2].topic)).size, 1, '不同科不混');
      assert.strictEqual(v.length, v[0][2].topic === '甲科' ? 3 : 2, '整組都有');
    });
    return Object.keys(by).length;
  };
  let seen = 0;
  for (let k = 0; k < 40; k++) { const L = E.api('me', 'mock', { exam: 'surg', n: 12 }).list; assert.strictEqual(L.length, 12, '題數剛好'); assert.strictEqual(new Set(L.map(x => x.id)).size, 12); seen += check(L); }
  assert.ok(seen > 0);
  assert.strictEqual(E.api('me', 'mock', { exam: 'surg', n: 36 }).list.length, 36);
  for (let k = 0; k < 20; k++) { const L = E.api('me', 'today', { exam: 'surg', n: 12 }).list; assert.ok(L.length >= 12 && L.length <= 14); check(L); }
  for (const order of ['pattern', 'upload']) check(E.api('me', 'flash', { exam: 'surg', n: 32, order }).list);
  const L = E.api('me', 'flash', { exam: 'surg', n: 100 }).list, last = L.find(x => x.topic === '甲科' && x.no === '17');
  assert.deepStrictEqual(plain(last.pre.map(p => p.no)), ['15', '16']);
  assert.ok(!('ans' in last.pre[0]), '前面題目不帶答案');
  assert.ok(!L.find(x => x.no === '9' && x.topic === '丙科').grp, '題號不在範圍就當一般題');
  E.api('me', 'answer', { exam: 'surg', id: last.id, choice: 'A' });
  const W = E.api('me', 'wrong', { exam: 'surg' }).list;
  assert.deepStrictEqual([W.length, W[0].pre.length], [1, 2], '只錯最後一題，錯題本也看得到前面的題幹');
});
console.log('外科讀書測試全部通過（' + n + ' 項）');
