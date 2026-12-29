// 測試 Google 日曆／訂閱的內容（Code.gs icsFeed_）：全部活動不勾晨會時不放每週科內會議、勾了才併進晨會（07:25）、同一天的同一個學會不重複。全部是假資料，不連網。
// 用法：node test/ics-feed-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const D = s => new Date(s + 'T00:00:00Z'), addD = (s, n) => new Date(D(s).getTime() + n * 864e5).toISOString().slice(0, 10);
const next = dow => { for (let i = 1; i <= 7; i++) { const d = addD(today, i); if (D(d).getUTCDay() === dow) return d } };
const tue = next(2), thu = next(4), mon = next(1), conf = addD(today, 20);
const store = {
  'common/people': { people: [{ id: 'r1', n: '小明', full: '王小明' }] },
  'calendar/events': { events: [], att: {}, rules: [
    { id: 'r_mtg', title: '科部晨會', cat: 'mtg', freq: 'w', dow: 2, from: '2026-01-01', time: '07:25', place: '554' },
    { id: 'r_cc', title: 'GU 癌症討論會', cat: 'cc', freq: 'w', dow: 4, from: '2026-01-01', time: '07:25', place: '554' }] },
  'meeting/plan': { events: [] },
  'meeting/cal': { items: [
    { title: '新知介紹 + 科務會議', d: tue, t: '07:30', tend: '08:30', place: '第五醫療大樓 第 554 會議室', kind: '科內會議' },
    { title: 'Urology - Radiology Combined Conference', d: thu, t: '07:30', tend: '08:30', place: '第五醫療大樓 第 554 會議室', kind: '科內會議' },
    { title: 'Chart run + Book reading', d: mon, t: '07:30', tend: '08:30', place: '第五醫療大樓 第 554 會議室', kind: '科內會議' },
    { title: '半年會預報', d: tue, t: '', kind: '科內會議' },
    { title: '2027 TUA 半年會', d: conf, t: '', place: '', kind: '醫學會' },
    { title: 'TUA 半年會（第12屆半年會暨學術演講會）', d: conf, t: '', place: '台北新光醫院', kind: '醫學會' }] },
};
const ctx = { console, JSON, Utilities: { formatDate: d => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10) } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + `
dataGetMany_=ks=>{const m={};ks.forEach(k=>m[k]=this.store[k]||null);return m};
this.T={icsFeed_};`, Object.assign(ctx, { store }));
const feed = (withR) => ctx.T.icsFeed_('', withR, true, true).out;

// 全部活動、不勾晨會：沒有每週科內會議，也沒有 07:30 的晨會；沒時間的預報照放
let o = feed(false);
assert(!o.some(x => /新知|Combined|Chart run|科部晨會|癌症討論會/.test(x.title)), '不勾晨會不該放每週會議：' + o.map(x => x.title).join('、'));
assert(!o.some(x => x.time === '07:30'), '不該有 07:30 的晨會');
assert(o.some(x => x.title === '半年會預報' && x.date === tue), '沒時間的預報要保留');
// 同一天的 TUA 半年會只留一筆，地點補上
const tua = o.filter(x => x.date === conf && /TUA/.test(x.title));
assert.strictEqual(tua.length, 1, '1 天只該有 1 筆 TUA 半年會：' + tua.map(x => x.title).join('、'));
assert.strictEqual(tua[0].place, '台北新光醫院', '重複的那筆地點要補上');

// 勾晨會：週二、週四併進晨會、時間 07:25；週一 Chart run 用人力表的時間
o = feed(true);
const t2 = o.find(x => x.date === tue && /^r:r_mtg/.test(x.uid));
assert(t2 && t2.time === '07:25' && /新知/.test(t2.title), '週二要併進科部晨會 07:25：' + JSON.stringify(t2));
assert(!o.some(x => x.date === tue && x.time === '07:30'), '週二不該另有 07:30');
const t4 = o.find(x => x.date === thu && /^r:r_cc/.test(x.uid));
assert(t4 && t4.time === '07:25' && /Combined/.test(t4.title), '週四要併進癌症討論會 07:25');
assert(o.some(x => x.date === mon && /Chart run/.test(x.title) && x.time === '07:30'), '勾晨會時週一 Chart run 照人力表時間放');
// 自己的值班：只放已公告的月份，草稿和別人的不放；全部活動的日曆不放
const mo = today.slice(0, 7), dd = +today.slice(8);
store['roster/' + mo] = { pub: { ts: 1 }, out: { [dd]: { or: ['r9'], icu: { '3BI全': 'r1' }, er: 'r1' } } };
let mine = ctx.T.icsFeed_('r1', false, false, true).out.filter(x => /值班/.test(x.title));
assert.strictEqual(mine.length, 1); assert.strictEqual(mine[0].title, '🌙 值班 ICU 3BI全＋急診'); assert.strictEqual(mine[0].date, today);
assert(!feed(false).some(x => /值班/.test(x.title)), '全部活動不放個人值班');
store['roster/' + mo].pub = null;
assert(!ctx.T.icsFeed_('r1', false, false, true).out.some(x => /值班/.test(x.title)), '草稿不放');
// 自己要報告的會議跟原本的會議只留一筆（Google 日曆不該一場出現兩次）
store['roster/' + mo] = null;
const MCI = store['meeting/cal'].items, C0 = store['calendar/events'];
MCI[0].who = '王小明';                                   // 人力表：週二新知介紹由王小明報告
let r1 = ctx.T.icsFeed_('r1', true, false, true).out.filter(x => x.date === tue && x.time);
assert.strictEqual(r1.length, 1, '週二晨會＋自己報告只該 1 筆：' + r1.map(x => x.title).join('、'));
assert(/^🎤 科部晨會/.test(r1[0].title) && /新知/.test(r1[0].title) && /^r:r_mtg/.test(r1[0].uid), '要併進晨會並加 🎤：' + JSON.stringify(r1[0]));
assert(/報告：王小明/.test(r1[0].note || ''), '說明要寫報告人');
// 不勾晨會、但行事曆標了參加晨會：同樣只留一筆
C0.att = { ['r:r_mtg@' + tue]: { r1: 'y' } };
r1 = ctx.T.icsFeed_('r1', false, false, true).out.filter(x => x.date === tue);
assert.strictEqual(r1.length, 1, '已參加的晨會＋自己報告只該 1 筆：' + r1.map(x => x.title).join('、'));
assert(/^🎤/.test(r1[0].title));
// 行事曆單次活動：參加又是報告人 → 1 筆、有 🎤
C0.att = { ['e:ev1@' + conf]: { r1: 'y' } };
C0.events = [{ id: 'ev1', title: '院際病例討論', date: conf, time: '18:30', who: ['r1'] }];
r1 = ctx.T.icsFeed_('r1', false, false, true).out.filter(x => x.date === conf);
assert.strictEqual(r1.length, 1); assert.strictEqual(r1[0].title, '🎤 院際病例討論');
// 全部活動＋晨會（me 有給）：同一場也只有一筆
r1 = ctx.T.icsFeed_('r1', true, true, true).out.filter(x => x.date === tue && x.time);
assert.strictEqual(r1.length, 1, '全部活動週二只該 1 筆：' + r1.map(x => x.title).join('、'));
// 別天、別的會議不受影響
assert(ctx.T.icsFeed_('r1', true, false, true).out.some(x => x.date === thu && x.title === 'GU 癌症討論會'), '週四沒報告不加 🎤');
console.log('✓ ics-feed 測試通過');

// 自動略過自己 Google 日曆已有的同一場（gcalSame_）：同一天、名稱相近、時間重疊；不確定就兩筆都留
vm.runInContext('this.T2={gcalSame_,gcalNear_,gcalKey_,gcalParse_}', ctx);
const { gcalSame_, gcalNear_, gcalKey_, gcalParse_ } = ctx.T2;
const own = (title, date, s, e) => ({ title, date, s: s == null ? null : s, e });
const hm = t => +t.slice(0, 2) * 60 + +t.slice(3);
assert(gcalNear_('CCC報告', '泌尿科CCC'), 'CCC 報告 ≈ 泌尿科CCC');
assert(gcalNear_('三院區視訊會議', '三院區報告（與某學長）'), '三院區');
assert(!gcalNear_('科部晨會', 'GU 癌症討論會'), '不同會議不該相近');
assert(!gcalNear_('TUA 年會', 'TAU 年會'), '只差一點的英文縮寫不算');
const ccc = { title: 'CCC報告', date: '2027-01-08', time: '07:30', tend: '08:30' };
assert(gcalSame_(ccc, own('泌尿科CCC', '2027-01-08', hm('07:00'), hm('08:00'))), '時間重疊＋名稱相近＝同一場');
assert(!gcalSame_(ccc, own('泌尿科CCC', '2027-01-08', hm('12:00'), hm('13:00'))), '時間沒重疊要保留');
assert(!gcalSame_(ccc, own('泌尿科CCC', '2027-01-09', hm('07:00'), hm('08:00'))), '不同天要保留');
assert(!gcalSame_(ccc, own('牙醫', '2027-01-08', hm('07:00'), hm('08:00'))), '名稱不像要保留');
assert(!gcalSame_(ccc, own('泌尿科CCC', '2027-01-08', null)), '一個整天一個有時間＝不確定，保留');
assert(gcalSame_({ title: '2027 TUA 半年會', date: '2027-03-20' }, own('TUA半年會', '2027-03-20', null)), '都是整天、同一天');
// 日曆鍵：全部活動的個人版、只有我的＋晨會（以前 me_x_r 被讀成沒有晨會）
assert.strictEqual(gcalKey_('r1', true, true), 'allme_r1_r');
assert.strictEqual(gcalKey_('', false, true), 'all');
assert.deepStrictEqual({ ...gcalParse_('allme_r1_r') }, { all: true, me: 'r1', withR: true });
assert.deepStrictEqual({ ...gcalParse_('me_r1_r') }, { all: false, me: 'r1', withR: true });
assert.deepStrictEqual({ ...gcalParse_('all') }, { all: true, me: '', withR: false });
console.log('✓ 自己日曆已有的同一場測試通過');
