// 測試 Inbox.gs 的純資料處理（Gemini 結果整理、合併、預報日、日曆事件）。全部是假資料。
// 用法：node test/inbox-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ctx = { console };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Inbox.gs'), 'utf8') +
  '\nthis.T={inboxClean_,inboxMerge_,inboxPreDate_,inboxPreWho_,calWanted_};', ctx);
const T = ctx.T;
// 假的 Gemini 回應（格式照 INBOX_PROMPT）
const gem = {
  patient: false, year: 115, month: 11,
  ward: [{ d: 1, w1: '王小明', sec: '李大華醫師', icu: ['陳一一', '林二二'], tot: '張三三' }, { d: 40, w1: 'x' }],
  er: [{ d: 1, er1: '王小明', er2: '李大華', vs: '趙主治', tot: '錢部長' }],
  eswl: [{ d: 1, r: '', vs: '' }, { d: 2, r: '王小明', vs: '趙主治' }],
  events: [
    { date: '2026/11/16', time: '7:30', endTime: '08:30', title: 'Journal reading', speakers: ['王小明醫師', '趙主治醫師'], place: '第五醫療大樓 554', kind: 'morning' },
    { date: '2026-11-17', time: '07:30', title: '新知介紹 + 科務會議', speakers: ['王小明'], kind: 'morning' },
    { date: '2026-12-10', time: '18:30', endTime: '21:00', title: '攝護腺癌研討會', speakers: ['李大華', '外院人'], place: '某餐廳', kind: 'conference', note: '19:20 PSA — 李大華（本院）' },
    { date: '2026-11-27', time: '07:30', title: 'Chart run + Book reading', speakers: ['王小明'], kind: 'morning' },
    { date: 'bad', title: 'x' },
  ],
  leaves: [
    { name: '王小明醫師', from: '2026/11/16', to: '2026/11/29', reason: '年休', subs: [{ from: '2026-11-16', to: '2026-11-29', name: '李大華醫師' }] },
    { name: '陳一一', from: '2026-11-30', to: '2026-12-13', reason: '年休', subs: [{ from: '2026-11-30', to: '2026-11-30', name: '李大華' }, { from: '2026-12-01', to: '2026-12-13', name: '林二二' }] },
    { name: '', from: '2026-11-01' },
  ],
};
const c = T.inboxClean_(gem, 'm');
assert.strictEqual(c.year, 2026);
assert.strictEqual(c.ward.length, 1);
assert.strictEqual(c.ward[0].sec, '李大華');
assert.strictEqual(c.eswl.length, 1);
assert.strictEqual(c.events.length, 4);
assert.strictEqual(c.leaves.length, 2);
assert.strictEqual(c.leaves[0].subs[0].name, '李大華');
assert.strictEqual(c.events[0].date, '2026-11-16');
assert.strictEqual(c.events[0].time, '07:30');
assert.deepStrictEqual([...c.events[0].speakers], ['王小明', '趙主治']);
assert.strictEqual(JSON.stringify(T.inboxClean_({ patient: true, events: [{ date: '2026-01-01', title: 'x' }] }, 'm')), '{"patient":true,"model":"m"}');
// 合併：較新的檔案蓋過舊的
const m = T.inboxMerge_([
  { id: 'a', mt: 1, n: '舊.pdf', j: c },
  { id: 'b', mt: 2, n: '新.png', j: T.inboxClean_({ year: 2026, month: 11, ward: [{ d: 1, w1: '換人', sec: '李大華' }], events: [{ date: '2026-11-16', title: 'Journal  reading', time: '07:45', kind: 'morning' }] }, 'm') },
]);
assert.strictEqual(m.months['2026-11'].ward['01'].w1, '換人');
assert.strictEqual(m.months['2026-11'].er['01'].vs, '趙主治');
assert.strictEqual(m.events.length, 4);
assert.strictEqual(m.leaves.length, 2);
assert.strictEqual(m.events.find(e => e.date === '2026-11-16').time, '07:45');
// 預報日：14–20 天前的週二
assert.strictEqual(T.inboxPreDate_('2026-12-10'), '2026-11-24');   // 週四 → 16 天前的週二
assert.strictEqual(T.inboxPreDate_('2026-12-08'), '2026-11-24');   // 週二 → 14 天前
assert.strictEqual(T.inboxPreDate_('2026-12-07'), '2026-11-17');   // 週一 → 20 天前
const people = [{ n: '小明', full: '王小明', role: 'R', on: true }, { n: '大華', full: '李大華', role: 'F', on: true }, { n: '趙主治', role: 'VS', on: true }];
assert.deepStrictEqual([...T.inboxPreWho_(c.events[2], people)], ['李大華']);
assert.deepStrictEqual([...T.inboxPreWho_(c.events[1], people)], []);   // 科務會議不預報
assert.deepStrictEqual([...T.inboxPreWho_(c.events[0], people)], []);   // Journal reading 不預報
assert.deepStrictEqual([...T.inboxPreWho_(c.events[2], people)], ['李大華']);   // 外院講者、主治不算
const w = T.calWanted_(m, { events: [{ id: 'x1', title: '南區月會', date: '2026-12-19', pre: true, preWho: '王小明' }, { id: 'x2', title: '刪掉的', date: '2026-12-01', del: true }] }, people, '2026-11-01', '2027-03-01');
const titles = Object.values(w).map(x => x.date + ' ' + x.title).sort();
console.log(titles.join('\n'));
assert.ok(titles.includes('2026-11-24 預報：攝護腺癌研討會（李大華）'));
assert.ok(titles.includes('2026-12-01 預報：南區月會（王小明）'));
assert.ok(!titles.some(t => t.includes('刪掉的')));
assert.ok(!titles.some(t => t.includes('預報：新知介紹')));
assert.ok(!titles.some(t => t.includes('預報：Chart run')));
assert.ok(titles.includes('2026-11-20 提醒：下週 Chart run + Book reading（王小明）'));
assert.ok(titles.includes('2026-11-16 王小明 年休（代理 李大華）'));
assert.ok(titles.includes('2026-11-30 陳一一 年休（11/30 李大華、12/1–12/13 林二二）'));
assert.strictEqual(Object.values(w).find(x => x.title.startsWith('陳一一')).end, '2026-12-13');
console.log('✓ 通過');
