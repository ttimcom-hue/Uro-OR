// 🤖 問 AI（Ask.gs）測試：科務入口 action=ask 與 LINE「問 AI」。假資料、不連網，AI 用假的回覆。
// 用法：node test/ask-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = { LINE_TOKEN: 'dummy', LINE_HOOK: 'secret123', GEMINI_KEY: 'dummy' }, cache = {}, sent = [], store = {};
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addD = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
let uu = 0;
const ctx = {
  console: { log() {} }, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, getProperties: () => Object.assign({}, props), setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
  HtmlService: { createHtmlOutput: t => ({ t }) }, ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/exec' }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, getAll: L => { const o = {}; L.forEach(k => { if (cache[k] != null) o[k] = cache[k]; }); return o; }, putAll: o => { Object.assign(cache, o); }, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; }, removeAll: L => L.forEach(k => delete cache[k]) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  SpreadsheetApp: { flush() {} },
  Utilities: { formatDate: d => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10), getUuid: () => 'uuid-0000-' + String(++uu).padStart(12, '0'), base64EncodeWebSafe: b => Buffer.from(b).toString('base64url'),
    computeHmacSha256Signature: (a, b) => require('crypto').createHmac('sha256', b).update(a).digest(), computeDigest: () => [1, 2, 3], DigestAlgorithm: {}, Charset: {} },
  UrlFetchApp: { fetch: (url, o) => { sent.push({ url, body: o && o.payload ? JSON.parse(o.payload) : null }); return { getResponseCode: () => 200, getContentText: () => '{"displayName":"LINE名"}' }; } },
};
vm.createContext(ctx);
const src = ['Code.gs', 'Line.gs', 'Ask.gs'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
vm.runInContext(src + `
dataGet_=k=>this.store[k]?JSON.stringify(this.store[k]):'';
dataGetMany_=L=>Object.fromEntries(L.map(k=>[k,this.store[k]?JSON.parse(JSON.stringify(this.store[k])):null]));
dataSet_=(k,v)=>{this.store[k]=JSON.parse(v);lineStale_([k])};
meetingCalRead=()=>({items:[],duty:{},leaves:[]}); meetingRead=()=>({weeks:[]});
meetingText_=(b,internal)=>{this.calText=[b.text,internal,AI_FREE];return{n:1,items:[{d:'${addD(5)}',t:'18:30',title:'假的聚餐'}]}};
aiCall_=()=>{throw new Error('不能用 Claude')}; gemCall_=(c,o)=>{this.used.push('gem');this.prompts.push(c[0].text);this.opts.push(o);return this.ai}; groqCall_=(t,o)=>{this.used.push('groq');if(this.groqBad)throw new Error('Groq 429');this.prompts.push(t);this.opts.push(o);return this.ai};
approved_=e=>/@ok\\.com$/.test(e); authOn=()=>true; sessEmail_=t=>({a:'r1@ok.com',b:'out@x.com',c:'vs@ok.com'})[t]||'';
userGet_=e=>({ 'r1@ok.com':{prefs:{me:'r1'}}, 'vs@ok.com':{prefs:{me:'v1'}} })[e]||{};
this.T={lineHook_,doPost};`, Object.assign(ctx, { store, prompts: [], opts: [], used: [] }));

// 假資料：一台刀（不能進 AI）、名冊、活動、公告
store['common/people'] = { people: [{ id: 'r1', n: '小明', full: '王小明', role: 'R', on: true }, { id: 'v1', n: '趙主治', full: '趙主治', role: 'VS', on: true }] };
store['days/' + today] = { cases: [{ room: '11', order: 1, time: '08:00', surgeon: '趙主治', procs: ['假術式TURP'], equip: [{ n: '鈥雷射', q: 2 }], pt: 'P9X', note: '假病人甲 要備血', raw: '1234567 假病人甲 假診斷BPH', name: '假病人甲', chart: '1234567', dx: '假診斷BPH', spec: ['假特殊'] }] };
store['calendar/events'] = { events: [{ id: 'x1', title: '某主任蒞臨演講', cat: 'sem', date: addD(3), time: '18:30', place: '554', aud: 'all' }], att: {} };
store['config/main'] = { cfg: { res: [], duty: { [today]: ['r1:sec'] }, leaves: [], vsLeaves: [] } };
store['line/notices'] = { items: [{ id: 'n1', t: Date.now(), text: '週五科內聚餐', by: '趙主治' }] };
store['meeting/plan'] = { todos: [{ title: '整理年度報告', who: '王小明', due: addD(10) }] };
const post = b => { const r = ctx.T.doPost({ postData: { contents: JSON.stringify(Object.assign({ action: 'ask' }, b)) } }); return JSON.parse(r.t); };
const ask = (q, sess) => post({ sess: sess || 'a', op: 'q', q });
const act = (type, x) => Object.assign({ type, text: '', mo: '', days: [], okDays: [], key: '', v: '' }, x);

// 登入與核可
assert.ok(/請先登入/.test(post({ op: 'q', q: '今天誰值班' }).err));
assert.ok(/核可帳號/.test(ask('今天誰值班', 'b').err));
// 只回答：給 AI 的資料有值班、活動、公告、待辦、問的人；刀只有台數，沒有術式、姓名、病歷號、診斷
ctx.ai = { answer: '今天二線是同仁A01。', act: act('none') };
let r = ask('今天誰值班？');
assert.ok(r.ok, r.err); assert.strictEqual(r.value.answer, '今天二線是王小明。'); assert.ok(!r.value.act);
const P = ctx.prompts[ctx.prompts.length - 1];
assert.ok(/二線 同仁A01/.test(P) && /某主任蒞臨演講/.test(P) && /週五科內聚餐/.test(P) && /整理年度報告（同仁A01）/.test(P) && /問的人：同仁A01（R）/.test(P) && /刀房 1 台/.test(P), '科部資料');
assert.ok(!/王小明|小明|趙主治/.test(P), '名字要換成代號');
assert.ok(/11 房 第1台 08:00 同仁A02：假術式TURP［器材 鈥雷射］/.test(P) && new RegExp(addD(1) + '.*刀表還沒匯入').test(P), '刀表白名單欄位');
assert.ok(!/P9X|假病人|1234567|假診斷|備血|假特殊/.test(P), '病人代碼、備註、原始文字、其他欄位不能交給 AI');
assert.ok(P.indexOf('今天誰值班？') > 0 && ctx.opts[0].schema);
post({ sess: 'a', op: 'q', q: '怎麼換班', help: '排班（roster.html）：到「預班・換班」找人換班' }); assert.ok(/網站使用教學[\s\S]*預班・換班/.test(ctx.prompts[ctx.prompts.length - 1]), '教學文字');
// 問題有病歷號、身分證字號 → 不送
const n0 = ctx.prompts.length;
assert.ok(/病歷號/.test(ask('12345678 的報告出來了嗎').value.answer));
assert.ok(/病歷號/.test(ask('A123456789 住哪床').value.answer));
assert.ok(/太長/.test(ask('問'.repeat(301)).value.answer));
assert.strictEqual(ctx.prompts.length, n0, '沒有送出');
// 只用免費 AI：有 CLAUDE_API_KEY 也不用；有 GROQ_KEY 先用 Groq，失敗再用 Gemini；都沒有就說要設定
props.CLAUDE_API_KEY = 'x'; ctx.used.length = 0; ask('下週有什麼活動'); assert.strictEqual(ctx.used.join(), 'gem');
assert.strictEqual(ctx.opts[ctx.opts.length - 1].gmodel[0], 'gemini-flash-lite-latest', '預設 Flash-Lite');
props.ASK_GEMINI_MODEL = 'gemini-flash-lite-latest'; ask('下週有什麼活動'); assert.strictEqual(ctx.opts[ctx.opts.length - 1].gmodel, 'gemini-flash-lite-latest'); delete props.ASK_GEMINI_MODEL;
props.GROQ_KEY = 'g'; ctx.used.length = 0; ask('下週有什麼活動'); assert.strictEqual(ctx.used.join(), 'groq');
ctx.groqBad = 1; ctx.used.length = 0; assert.ok(ask('下週有什麼活動').value.answer); assert.strictEqual(ctx.used.join(), 'groq,gem'); ctx.groqBad = 0; delete props.GROQ_KEY;
delete props.GEMINI_KEY; assert.ok(/GEMINI_KEY 或 GROQ_KEY/.test(ask('下週有什麼活動').value.answer)); props.GEMINI_KEY = 'dummy'; delete props.CLAUDE_API_KEY;

// 發公告：先擬、確認才寫；別人不能按；按兩下只發一次
ctx.ai = { answer: '幫你發公告。', act: act('notice', { text: '下週五晚上科內聚餐，同仁A02 請客' }) };
r = ask('幫我發公告：下週五晚上科內聚餐').value;
assert.strictEqual(r.act.type, 'notice'); assert.ok(/下週五晚上科內聚餐，趙主治 請客/.test(r.act.say), '代號換回名字');
assert.strictEqual(store['line/notices'].items.length, 1, '還沒確認不能寫');
assert.ok(/自己按/.test(post({ sess: 'c', op: 'do', id: r.act.id }).value.say));
assert.ok(/已同步/.test(post({ sess: 'a', op: 'do', id: r.act.id }).value.say));
assert.strictEqual(store['line/notices'].items[0].text, '下週五晚上科內聚餐，趙主治 請客'); assert.strictEqual(store['line/notices'].items[0].by, '王小明');
assert.ok(/處理過/.test(post({ sess: 'a', op: 'do', id: r.act.id }).value.say)); assert.strictEqual(store['line/notices'].items.length, 2);
// 取消
r = ask('幫我發公告：測試').value; assert.ok(/沒有改/.test(post({ sess: 'a', op: 'no', id: r.act.id }).value.say));
assert.ok(/處理過/.test(post({ sess: 'a', op: 'do', id: r.act.id }).value.say));
// AI 擬的公告有病歷號 → 不給確認
ctx.ai = { answer: '好。', act: act('notice', { text: '請追蹤 7654321 的報告' }) };
r = ask('幫我發公告').value; assert.ok(!r.act && /病歷號/.test(r.answer));

// 放進行事曆：確認後交給原本的公告文字辨識（meetingText_）
ctx.ai = { answer: '幫你放進行事曆。', act: act('cal', { text: addD(5) + ' 18:30 科內聚餐 地點 554' }) };
r = ask('下週二晚上 6 點半在 554 科內聚餐，幫我放行事曆').value;
const cs = post({ sess: 'a', op: 'do', id: r.act.id }).value.say;
assert.ok(/已放進行事曆 1 筆/.test(cs) && /假的聚餐/.test(cs)); assert.strictEqual(JSON.stringify(ctx.calText), JSON.stringify([addD(5) + ' 18:30 科內聚餐 地點 554', true, true]));

// 週六：住院醫師才能登記；接著原本的登記，可以改成可以；不是週六的日子不收
const mo = vm.runInContext('lineSatMo_()', ctx), S = vm.runInContext(`lineSatDays_('${mo}')`, ctx);
ctx.ai = { answer: '好。', act: act('sat', { mo, days: [S[0]] }) };
r = ask('我第一個週六不能上班').value; assert.ok(new RegExp('不能上班：' + S[0] + ' 號').test(r.act.say));
post({ sess: 'a', op: 'do', id: r.act.id }); assert.strictEqual(Object.keys(store['roster/' + mo + '/p/r1'].sx).join(), String(S[0]));
ctx.ai = { answer: '好。', act: act('sat', { mo, days: [S[1]] }) };
r = ask('第二個週六也不能').value; assert.ok(new RegExp(S[0] + ' 號、' + S[1] + ' 號').test(r.act.say), '接著原本的');
post({ sess: 'a', op: 'do', id: r.act.id }); assert.strictEqual(Object.keys(store['roster/' + mo + '/p/r1'].sx).map(Number).sort((a, b) => a - b).join(), [S[0], S[1]].join());
ctx.ai = { answer: '好。', act: act('sat', { mo, okDays: S.slice() }) };
r = ask('週六都可以了').value; assert.ok(/都可以上班/.test(r.act.say)); post({ sess: 'a', op: 'do', id: r.act.id }); assert.strictEqual(JSON.stringify(store['roster/' + mo + '/p/r1'].sx), '{}');
ctx.ai = { answer: '好。', act: act('sat', { mo, days: [S[0] + 1] }) };
assert.ok(/不是/.test(ask('那天不能').value.answer));
ctx.ai = { answer: '好。', act: act('sat', { mo, days: [S[0]] }) };
assert.ok(/住院醫師/.test(ask('我週六不能', 'c').value.answer));

// 回覆出席：代碼要在可回覆的活動裡
const key = 'e:x1@' + addD(3);
ctx.ai = { answer: '好。', act: act('att', { key, v: 'y' }) };
r = ask('我會去主任演講').value; assert.ok(/參加「某主任蒞臨演講」/.test(r.act.say));
post({ sess: 'a', op: 'do', id: r.act.id }); assert.strictEqual(store['calendar/events'].att[key].r1, 'y');
ctx.ai = { answer: '好。', act: act('att', { key: 'e:nope@' + today, v: 'y' }) };
assert.ok(/找不到/.test(ask('我會去').value.answer));

// 每人每天上限
props.ASK_DAY = '2'; Object.keys(cache).filter(k => /^askn:/.test(k)).forEach(k => delete cache[k]);
ctx.ai = { answer: '好。', act: act('none') }; ask('問題一'); ask('問題二'); const r3 = ask('問題三'); assert.ok(/明天再問/.test(r3.value.answer), JSON.stringify(r3) + Object.keys(cache)); delete props.ASK_DAY;
Object.keys(cache).filter(k => /^askn:/.test(k)).forEach(k => delete cache[k]);

// LINE：按「問 AI」→ 下一則就是問題；群組裡一般聊天不會被當成問題；確認卡只有問的人能按
const hook = (events) => { sent.length = 0; Object.keys(cache).filter(k => /^ln/.test(k)).forEach(k => delete cache[k]); ctx.T.lineHook_({ parameter: { line: 'secret123' }, postData: { contents: JSON.stringify({ events }) } }); return sent.filter(x => /reply|push/.test(x.url)); };
const G = u => ({ type: 'group', groupId: 'g1', userId: u || 'U1' });
const text = (t, o) => ({ type: 'message', replyToken: 'rt', source: o || G(), message: { type: 'text', text: t } });
const pb = (data, o) => ({ type: 'postback', replyToken: 'rt', source: o || G(), postback: { data } });
const reply = s => JSON.stringify(s.map(x => x.body));
props.LINE_USERS = JSON.stringify({ U1: 'r1' });
assert.strictEqual(hook([text('問 一下大家午餐吃什麼')]).length, 0, '群組聊天不當成問題');
assert.ok(/直接打要問的事/.test(reply(hook([pb('do|ask')]))));
assert.strictEqual(hook([text('別人在聊天', G('U2'))]).length, 0);
ctx.ai = { answer: '幫你發公告。', act: act('notice', { text: 'LINE 問的公告' }) };
let o = hook([text('幫我發公告：LINE 問的公告')]);
assert.ok(/🤖 幫你發公告/.test(reply(o)) && /要幫你做這件事嗎/.test(reply(o)));
const id = reply(o).match(/ask\|(\w+)\|ok/)[1];
assert.ok(/自己按/.test(reply(hook([pb('ask|' + id + '|ok', G('U2'))]))));
const nn = store['line/notices'].items.length;
assert.ok(/已同步/.test(reply(hook([pb('ask|' + id + '|ok')])))); assert.strictEqual(store['line/notices'].items.length, nn + 1);
assert.strictEqual(store['line/notices'].items[0].by, '王小明');
// 打字也可以（群組要 / 或 @），私訊直接打「問 …」
ctx.ai = { answer: '下週三沒有活動。', act: act('none') };
assert.ok(/下週三沒有活動/.test(reply(hook([text('/問 下週三有什麼活動')]))));
assert.ok(/下週三沒有活動/.test(reply(hook([text('AI：下週三有什麼活動', { type: 'user', userId: 'U1' })]))));
// AI 出錯 → 說暫時沒有回應，不會整個壞掉
vm.runInContext('gemCall_=()=>{throw new Error("Gemini 429：免費額度用完")}', ctx);
assert.ok(/暫時沒有回應.*429/.test(reply(hook([text('/問 今天誰值班')]))));
console.log('✓ 問 AI：登入、隱私（刀的內容不送、病歷號擋下）、確認才寫入（公告、行事曆、週六、出席）、每日上限、LINE');
