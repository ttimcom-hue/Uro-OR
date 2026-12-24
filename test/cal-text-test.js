// 貼上 LINE 公告（meetingText_）：更新公告會取代舊的、刪除／重貼會還原。全部假資料，不連網。用法：node test/cal-text-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert'), crypto = require('crypto');
const ctx = { console, Utilities: { formatDate: () => '2026-12-24', computeDigest: (a, s) => [...crypto.createHash('md5').update(s).digest()].map(x => x > 127 ? x - 256 : x), DigestAlgorithm: { MD5: 1 } } };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
const rows = {}, data = {}; let reply, asked;
ctx.authOn = () => false; ctx.aiKey_ = () => 'x';
ctx.calRead_ = () => JSON.parse(JSON.stringify(rows));
ctx.calWrite_ = (k, o) => { if (o) rows[k] = JSON.parse(JSON.stringify(o)); else delete rows[k]; };
ctx.meetingCalRead = () => ({}); ctx.dataGet_ = k => data[k] || ''; ctx.dataSet_ = (k, v) => { data[k] = v; };
ctx.aiCall_ = (c, o) => { asked = { text: c[1].text, schema: o.schema }; return reply; };
data['common/people'] = JSON.stringify({ people: [{ id: 'a', n: '甲', full: '王甲甲', role: 'R', lv: 'R4' }, { id: 'b', n: '乙', full: '李乙乙', role: 'R', lv: 'R1' }, { id: 'v', n: '丙', full: '趙丙丙', role: 'VS', lv: '主任' }, { id: 'd', n: '丁', full: '陳丁丁', role: 'R', lv: 'R2', on: false }] });
const ev = (title, date, who, note = '') => ({ title, date, end: '', time: '', tend: '', place: '', who, kind: '科內會議', note });
const live = () => Object.values(rows).flatMap(r => r.items).map(x => `${x.d} ${x.title} ${x.who}`).sort();

reply = { events: [ev('CCC 報告', '2027-01-08', '李乙乙'), ev('CCC 報告', '2027-01-15', '王甲甲、陳丁丁'), ev('半年會預報', '2027-01-05', '李乙乙')], replaces: [] };
const A = ctx.meetingText_({ text: '第一則公告 CCC 時間' });
assert.strictEqual(A.n, 3); assert.strictEqual(A.replaced.length, 0);
const before = live();
// 手動選過的報告人員：被取代的那場要清掉，其他保留
data['calendar/events'] = JSON.stringify({ who: { 'a:CCC 報告@2027-01-08': ['b'], 'a:半年會預報@2027-01-05': ['b'] } });

reply = { events: [ev('CCC 報告', '2027-01-08', '王甲甲', '5–7 頁 PPT'), ev('CCC 報告', '2027-01-15', '李乙乙、陳丁丁')], replaces: [1, 2, 2, 99] };
const T2 = '更新公告 R3-R5 01/08 R1-R2 01/15', B = ctx.meetingText_({ text: T2 });
assert.ok(/1\. 2027-01-08｜CCC 報告｜李乙乙/.test(asked.text) && /王甲甲（R4）/.test(asked.text) && /陳丁丁（R2，本月不在科）/.test(asked.text) && !/趙丙丙（/.test(asked.text));
assert.ok(asked.schema.required.includes('replaces') && asked.schema.properties.events.items.required.includes('note'));
assert.strictEqual(B.replaced.length, 2);
const after = ['2027-01-05 半年會預報 李乙乙', '2027-01-08 CCC 報告 王甲甲', '2027-01-15 CCC 報告 李乙乙、陳丁丁'];
assert.deepStrictEqual(live(), after);
assert.strictEqual(rows[B.k].items[0].note, '5–7 頁 PPT');
assert.deepStrictEqual(Object.keys(JSON.parse(data['calendar/events']).who), ['a:半年會預報@2027-01-05']);
// 同一段重貼：結果一樣、不重複；AI 看到的仍是原本的活動
const C = ctx.meetingText_({ text: T2 });
assert.ok(/｜李乙乙/.test(asked.text)); assert.strictEqual(C.k, B.k);
assert.strictEqual(live().length, 3); assert.strictEqual(rows[B.k].rep.length, 2);
// 刪除更新公告：舊的還原
ctx.calDel_({ k: B.k }); assert.deepStrictEqual(live(), before);
// 沒有變更的公告不動到舊的
reply = { events: [ev('聚餐', '2027-01-20', '')], replaces: [] }; ctx.meetingText_({ text: '科內聚餐 1/20' });
assert.strictEqual(live().length, 4);
// 取消：沒有新活動，但舊的要拿掉
reply = { events: [], replaces: [1] }; assert.strictEqual(ctx.meetingText_({ text: 'CCC 1/8 取消' }).replaced.length, 1); assert.strictEqual(live().length, 3);
console.log('✓ 貼上公告測試通過');
