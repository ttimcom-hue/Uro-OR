// 測試 Code.gs 的 AI 辨識（Gemini 轉接、行程文件→會議＋班表＋休假代理、meeting/cal 合併）。全部是假資料，不連網。
// 用法：node test/ai-doc-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = { GEMINI_KEY: 'dummy' }, sent = [];
let reply = null, failDuty = false;
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null }) },
  Utilities: { base64Encode: () => 'BASE64', formatDate: d => d.toISOString().slice(0, 10) },
  UrlFetchApp: { fetch: (url, o) => { sent.push({ url, body: JSON.parse(o.payload) });
    if (/gemini-3\.5-flash/.test(url)) return { getResponseCode: () => 404, getContentText: () => '{}' };
    if (failDuty && /請只讀值班表/.test(JSON.stringify(o.payload))) return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ finishReason: 'MAX_TOKENS', content: { parts: [{ text: '{"ward":[' }] } }] }) };
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ candidates: [{ content: { parts: [{ text: '```json\n' + JSON.stringify(reply) + '\n```' }] } }] }) }; } },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + '\nthis.T={calDocAI_,meetingCalRead,aiKey_,dutyMonth_,dutyFix_};this.setRead=f=>{calRead_=f};', ctx);
const T = ctx.T;
assert.ok(T.aiKey_());
reply = {
  events: [{ title: 'Journal reading', date: '2026-11-16', end: '', time: '07:30', tend: '08:30', place: '554', who: '王小明、趙主治', kind: '科內會議' }],
  year: 115, month: 11,
  ward: [{ d: 1, w1: '王小明', sec: '李大華醫師', icu: ['陳一一'], tot: '張三三' }, { d: 0, w1: 'x', sec: '', icu: [], tot: '' }],
  er: [{ d: 1, er1: '王小明', er2: '李大華', vs: '趙主治', tot: '錢部長' }],
  eswl: [{ d: 1, r: '', vs: '' }, { d: 2, r: '王小明', vs: '趙主治' }],
  staff: { vs: ['趙主治醫師'], r: ['王小明', '李大華', '王小明'], np: [], fw: [{ vs: '趙主治醫師', r: '王 小明' }, { vs: '', r: '李大華' }, { vs: '錢主治', r: '' }] },
  sat: [{ d: 5, or: ['小明、大華'], opd: ['一一/二二(OPD)'] }, { d: 12, or: [], opd: [] }],
  leaves: [{ name: '陳一一醫師', from: '2026-11-30', to: '2026-12-13', reason: '年休', subs: [{ from: '2026-11-30', to: '2026-11-30', name: '李大華醫師' }, { from: '2026-12-01', to: '2026-12-13', name: '林二二' }] }, { name: '', from: 'x', to: '', reason: '', subs: [] }],
};
const blob = { getContentType: () => 'application/pdf', getBytes: () => [1, 2, 3] };
const r = T.calDocAI_(blob, '2026.11 人力表.pdf');
// Gemini 請求：先試 3.5（404）再換下一個；PDF 用 inline_data；要求 JSON
assert.ok(/gemini-3\.5-flash/.test(sent[0].url) && /gemini-flash-latest/.test(sent[1].url));
assert.strictEqual(sent[1].body.contents[0].parts[0].inline_data.mime_type, 'application/pdf');
assert.strictEqual(sent[1].body.generationConfig.responseMimeType, 'application/json');
assert.strictEqual(r.items.length, 1);
assert.strictEqual(r.items[0].who, '王小明、趙主治');
assert.strictEqual(r.duty.year, 2026);
assert.strictEqual(r.duty.ward.length, 1);
assert.strictEqual(r.duty.ward[0].sec, '李大華');
assert.strictEqual(r.duty.eswl.length, 1);
assert.strictEqual(r.leaves.length, 1);
// 本月在科人員：去掉稱謂、重複
assert.deepStrictEqual(JSON.parse(JSON.stringify(r.duty.staff)), { vs: ['趙主治'], r: ['王小明', '李大華'], np: [], fw: [{ vs: '趙主治', r: '王小明' }] });
// 星期六住院醫師開刀房人力：頓號、斜線拆成個人，(OPD) 去掉；空的週六不留
assert.deepStrictEqual(JSON.parse(JSON.stringify(r.duty.sat)), [{ d: 5, or: ['小明', '大華'], opd: ['一一', '二二'] }]);
assert.ok(/星期六住院醫師開刀房人力/.test(JSON.stringify(sent.map(x => x.body)))); 
assert.strictEqual(r.leaves[0].name, '陳一一');
assert.strictEqual(r.leaves[0].subs[0].name, '李大華');
// meeting/cal 合併：同月較新的檔案逐日蓋過
const old = { ts: 1, src: '舊', items: [], duty: { year: 2026, month: 11, ward: [{ d: 1, w1: '舊人', sec: '', icu: [], tot: '' }, { d: 2, w1: '保留', sec: '', icu: [], tot: '' }], er: [], eswl: [] }, leaves: [] };
ctx.setRead(() => ({ 'f:a|1': old, 'f:b|2': { ts: 2, src: '新', ...r } }));
const m = T.meetingCalRead();
assert.strictEqual(m.duty['2026-11'].ward['01'].w1, '王小明');
assert.strictEqual(m.duty['2026-11'].ward['02'].w1, '保留');
assert.strictEqual(m.duty['2026-11'].er['01'].vs, '趙主治');
assert.strictEqual(m.leaves.length, 1);
assert.ok(m.items.some(x => x.title === 'Journal reading' && x.src === '新'));
// 班表沒寫年月：檔名 → 上傳日期（15 號以後算下個月）
const dm = (n, d) => { const r = T.dutyMonth_(n, new Date(d + 'T12:00:00Z')); return r.y + '-' + r.m + ' ' + r.how; };
assert.strictEqual(dm('2026.11 GU 人力表.pdf', '2026-10-29'), '2026-11 檔名');
assert.strictEqual(dm('202612班表.png', '2026-11-29'), '2026-12 檔名');
assert.strictEqual(dm('115年1月值班.jpg', '2026-12-20'), '2026-1 檔名');
assert.strictEqual(dm('1月值班.jpg', '2026-12-20'), '2027-1 檔名');
assert.strictEqual(dm('IMG_0001.png', '2026-11-29'), '2026-12 上傳日期');
assert.strictEqual(dm('IMG_0001.png', '2026-11-03'), '2026-11 上傳日期');
assert.strictEqual(dm('IMG_0001.png', '2026-12-20'), '2027-1 上傳日期');
reply = { ...reply, year: 0, month: 0, events: [] };
const r2 = T.calDocAI_({ getContentType: () => 'image/png', getBytes: () => [1] }, '2026.11 外科部值班.png');
assert.strictEqual(r2.duty.year + '-' + r2.duty.month + ' ' + r2.duty.how, '2026-11 檔名');
// 檔名裡的完整日期是截圖日，不是班表月份；31 天的表不會配到 30 天的月份
const dm3 = (n, d, max) => { const r = T.dutyMonth_(n, new Date(d + 'T12:00:00Z'), max); return r.y + '-' + r.m; };
assert.strictEqual(dm3('螢幕擷取畫面 2026-11-27 092955.png', '2026-11-30', 31), '2026-12');
assert.strictEqual(dm3('螢幕擷取畫面 2026-11-03 092955.png', '2026-11-30', 30), '2026-11');
assert.strictEqual(dm3('Screenshot_20261127-0930.png', '2026-11-30', 31), '2026-12');
assert.strictEqual(dm3('2026.11 值班.png', '2026-11-30', 31), '2026-12');   // 11 月沒有 31 號 → 往後
assert.strictEqual(dm3('2026.12 值班.png', '2026-11-30', 31), '2026-12');
// 已存的錯誤月份自動更正；表頭、舊版（沒有 how）不動
const bad = { year: 2026, month: 11, how: '檔名', ward: [{ d: 31, w1: 'x' }], er: [], eswl: [] };
const fx = T.dutyFix_(bad, '上傳：螢幕擷取畫面 2026-11-27 092955.png', Date.parse('2026-11-30'));
assert.strictEqual(fx.year + '-' + fx.month, '2026-12');
assert.strictEqual(T.dutyFix_({ ...bad, how: '表頭' }, 'x', 0).month, 11);
assert.strictEqual(T.dutyFix_({ ...bad, how: undefined }, 'x', 0).month, 11);
// 上傳時手動指定月份
const r3 = T.calDocAI_({ getContentType: () => 'image/png', getBytes: () => [1] }, '螢幕擷取畫面 2026-11-27.png', { month: '2027-01' });
assert.strictEqual(r3.duty.year + '-' + r3.duty.month + ' ' + r3.duty.how, '2027-1 手動指定');
// 分兩次問：班表那次被截斷 → 會議、休假照樣保留，err 說明原因
failDuty = true;
reply = { events: [{ title: '新知介紹 + 科務會議', date: '2026-12-01', end: '', time: '07:30', tend: '08:30', place: '554', who: '總醫師', kind: '科內會議' }], year: 2026, month: 12, leaves: [], ward: [], er: [], eswl: [] };
const r4 = T.calDocAI_({ getContentType: () => 'application/pdf', getBytes: () => [1] }, '2026.12 人力表.pdf');
assert.strictEqual(r4.items.length, 1);
assert.strictEqual(r4.duty, null);
assert.ok(/班表：.*截斷/.test(r4.err));
failDuty = false;
console.log('✓ 通過');
