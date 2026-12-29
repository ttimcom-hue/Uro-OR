// 測試 LINE 機器人（Line.gs）：模擬 LINE webhook 事件，檢查回覆內容與寫入的資料。全部是假資料，不連網。
// 用法：node test/line-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = { LINE_TOKEN: 'dummy', LINE_HOOK: 'secret123', GEMINI_KEY: 'dummy' }, cache = {}, sent = [], store = {};
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addD = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
let reads = [], flushed = 0;
let uu = 0, menuBad = null; const menu = [];
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, getProperties: () => Object.assign({}, props), setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
  HtmlService: { createHtmlOutput: t => ({ t, html: 1 }) }, ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/exec' }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, getAll: L => { const o = {}; L.forEach(k => { if (cache[k] != null) o[k] = cache[k]; }); return o; }, putAll: o => { Object.assign(cache, o); }, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  SpreadsheetApp: { flush() { flushed++; } },
  Utilities: { newBlob: s => ({ getBytes: () => Buffer.from(s) }), formatDate: (d, tz, f) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10), base64Encode: () => 'B64', base64EncodeWebSafe: b => Buffer.from(b).toString('base64url'), computeHmacSha256Signature: (v, k) => [...require('crypto').createHmac('sha256', k).update(v).digest()], getUuid: () => 'aaaaaaaa-bbbb-4ccc-8ddd-' + String(++uu).padStart(12, '0') },
  UrlFetchApp: { fetch: (url, o) => {
    if (/api-data\.line\.me.*message/.test(url)) return { getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3] }) };
    if (/richmenu|githubusercontent|loading\/start/.test(url)) { menu.push({ url, m: o.method || 'get', b: o.contentType === 'application/json' ? JSON.parse(o.payload) : o.payload }); return { getResponseCode: () => (menuBad && menuBad.test(url) ? 500 : 200), getContentText: () => '{"richMenuId":"rm' + menu.length + '"}', getBlob: () => ({ getBytes: () => [9] }) }; }
    if (/profile\//.test(url)) return { getResponseCode: () => 200, getContentText: () => '{"displayName":"小明LINE"}' };
    if (ctx.line && (/oauth2?|bot\/info|channel\/webhook/.test(url))) return ctx.line(url, o);
    sent.push({ url, body: JSON.parse(o.payload), auth: o.headers.Authorization }); return { getResponseCode: () => 200, getContentText: () => '{}' }; } },
};
ctx.GH_RAW = 'https://raw.githubusercontent.com/x/main/';   // 正式環境在 Updater.gs
vm.createContext(ctx);
const src = ['Code.gs', 'Line.gs', 'Study.gs', 'Ask.gs'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
vm.runInContext(src + `
dataGet_=k=>{this.reads(k);return this.store[k]?JSON.stringify(this.store[k]):''};
dataGetMany_=L=>{this.reads('many:'+L.length);return Object.fromEntries(L.map(k=>[k,this.store[k]?JSON.parse(JSON.stringify(this.store[k])):null]))};
dataSet_=(k,v)=>{this.store[k]=JSON.parse(v);lineStale_([k])};
meetingCalRead=()=>{this.reads('cal');return this.mc}; meetingRead=()=>({weeks:[]});
calDocRun_=(doc,name)=>this.ai; gemCall_=(c,o)=>this.askAI(c,o); attSave_=()=>({id:'f1',own:1}); calWrite_=(k,o)=>{this.cal[k]=o};
studySS_=()=>this.studySS; studyUserKeys_=()=>Object.keys(this.store).filter(k=>k.indexOf('user/')===0);
approved_=e=>String(e).slice(-12)==='@example.com';
admin_=e=>e==='boss@example.com'; authOn=()=>this.auth!==false; sessEmail_=t=>({b:'boss@example.com',r:'r1@example.com'})[t]||'';
this.T={lineHook_,doPost,lineTok_,studyLineDaily,studyLineWeekly,studyDailyText_,studyWeekText_};`, Object.assign(ctx, { store, cal: {}, reads: k => reads.push(k), askAI: () => ({ answer: '好，幫你發公告。', act: { type: 'notice', text: 'AI 擬的公告', mo: '', days: [], okDays: [], key: '', v: '' } }) }));
store['common/people'] = { people: [{ id: 'r1', n: '小明', full: '王小明', role: 'R', on: true }, { id: 'r2', n: '大華', full: '李大華', role: 'R', on: true }] };
store['calendar/events'] = { events: [{ id: 'x1', title: '某主任蒞臨演講', cat: 'sem', date: addD(3), time: '18:30', place: '554', aud: 'all' }, { id: 'x2', title: '科部晨會', cat: 'mtg', date: addD(2) }], att: {} };
store['config/main'] = { cfg: { res: [{ id: 'r1', n: '小明' }], duty: { [today]: ['r1:sec'] }, leaves: [], vsLeaves: [] } };
ctx.mc = { items: [], leaves: [{ name: '李大華', from: today, to: today, reason: '年休', subs: [{ from: today, to: today, name: '王小明' }] }],
  duty: { [today.slice(0, 7)]: { er: { [today.slice(8)]: { er1: '王小明', er2: '李大華', vs: '趙主治', tot: '' } }, eswl: {}, ward: {} } } };
/* 測試直接改 store（不經過存檔），所以每次先清快取；keep＝保留快取，測快取用 */
const hook = (events, secret, keep) => { sent.length = 0; reads = []; if (!keep) Object.keys(cache).filter(k => /^ln/.test(k)).forEach(k => delete cache[k]); ctx.T.lineHook_({ parameter: { line: secret || 'secret123' }, postData: { contents: JSON.stringify({ events }) } }); return sent; };
const text = (t, o) => ({ type: 'message', replyToken: 'rt', source: o || { type: 'group', groupId: 'g1', userId: 'U1' }, message: { type: 'text', text: t } });
const reply = s => s.map(x => (x.body.messages || []).map(m => m.text || m.altText).join('\n')).join('\n');

// 秘密參數錯誤：不處理
assert.strictEqual(hook([text('說明')], 'wrong').length, 0);
// 群組裡的一般聊天：不回應、不存
assert.strictEqual(hook([text('今天午餐吃什麼')]).length, 0);
assert.ok(/全部用按的/.test(reply(hook([text('說明')]))));
// 還沒綁定按出席 → 提醒先綁定＋卡片
let r = hook([text('出席')]);
assert.strictEqual(r[0].body.messages.length, 1); assert.ok(/不會另外回覆/.test(JSON.stringify(r)) && !/displayText/.test(JSON.stringify(r)));
assert.strictEqual(r[0].body.messages[0].contents.contents.length, 1);   // 只有 Seminar，晨會不列
// 綁定（全名、簡稱都可以）
assert.ok(/已綁定：王小明/.test(reply(hook([text('我是 王小明醫師')]))));
assert.strictEqual(JSON.parse(props.LINE_USERS).U1, 'r1');
assert.ok(/找不到/.test(reply(hook([text('我是 陌生人', { type: 'user', userId: 'U9' })]))));
// 按「參加」→ 寫進行事曆出席
const key = 'e:x1@' + addD(3);
assert.strictEqual(hook([{ type: 'postback', replyToken: 'rt', source: { type: 'group', groupId: 'g1', userId: 'U1' }, postback: { data: 'att|' + key + '|y' } }]).length, 0, '群組登記不回覆');
assert.strictEqual(store['calendar/events'].att[key].r1, 'y');
// 值班（調度板＋急診＋休假代理）
r = reply(hook([text('值班')]));
assert.ok(!/碎石/.test(r) && /二線 王小明/.test(r) && /泌尿科急診：一線 王小明/.test(r) && /李大華（年休）→代理 王小明/.test(r));
assert.ok(/急診一線/.test(reply(hook([text('我的值班')]))));
// 公告：同步到網站；有病歷號的不同步
assert.ok(/已同步/.test(reply(hook([text('#公告 12/5 晚上科內聚餐')]))));
assert.strictEqual(store['line/notices'].items[0].text, '12/5 晚上科內聚餐');
assert.strictEqual(store['line/notices'].items[0].by, '王小明');
assert.ok(/病歷號/.test(reply(hook([text('#公告 請追蹤 12345678 的報告')]))));
assert.strictEqual(store['line/notices'].items.length, 1);
// 群組傳圖片：先不處理；打 #會議 才辨識並存（有會議 → 存附件）
ctx.ai = { items: [{ title: '研討會', d: addD(10) }], duty: null, leaves: [] };
assert.strictEqual(hook([{ type: 'message', replyToken: 'rt', source: { type: 'group', groupId: 'g1', userId: 'U1' }, message: { type: 'image', id: 'm1' } }]).length, 0);
assert.ok(/會議 1 場/.test(reply(hook([text('#會議')]))));
assert.strictEqual(ctx.cal['l:m1'].file.id, 'f1');
// 住院醫師排班已公告：值班改讀 roster/YYYY-MM.out（刀、ICU 單位、急診），調度板的二線不再重複列
store['roster/' + today.slice(0, 7)] = { pub: { ts: 1 }, out: { [+today.slice(8)]: { or: ['r2'], icu: { '3BI全': 'r1' }, er: 'r1' } } };
r = reply(hook([text('值班')]));
assert.ok(/刀 李大華/.test(r) && /ICU 王小明（3BI全）/.test(r) && /急診 王小明/.test(r), r);
assert.ok(!/二線 王小明/.test(r), r);
r = reply(hook([text('我的值班')]));
assert.ok(/ICU 3BI全/.test(r) && /急診/.test(r), r);
store['roster/' + today.slice(0, 7)].pub = null;   // 草稿：照舊讀調度板
assert.ok(/二線 王小明/.test(reply(hook([text('值班')]))));
// 什麼都沒讀到 → 不存
ctx.ai = { items: [], duty: null, leaves: [] };
hook([{ type: 'message', replyToken: 'rt', source: { type: 'user', userId: 'U1' }, message: { type: 'image', id: 'm2' } }]);
assert.ok(!ctx.cal['l:m2']);

// ---------- 按鈕：選單卡片、快速按鈕、用選的綁定、今天、我的、誰還沒回、傳會議圖、底部選單 ----------
{
  const pb = (data, o, params) => ({ type: 'postback', replyToken: 'rt', source: o || { type: 'group', groupId: 'g1', userId: 'U1' }, postback: Object.assign({ data }, params ? { params } : {}) });
  const dm = u => ({ type: 'user', userId: u || 'U1' }), msgs = s => s[0].body.messages, last = s => msgs(s)[msgs(s).length - 1];
  // LINE 的格式限制：按鈕標籤 20 字、資料 300 字、文字不能空白、一次最多 5 則、快速按鈕 13 個、輪播 12 張
  const acts = [], walk = x => { if (!x || typeof x !== 'object') return; if (Array.isArray(x)) return x.forEach(walk);
    if (x.type === 'text') assert.ok(x.text && x.text.length <= 5000, '空白文字');
    if (x.type === 'carousel') assert.ok(x.contents.length >= 1 && x.contents.length <= 12);
    if (x.action) { const a = x.action; acts.push(a); assert.ok(a.label && a.label.length <= 20, '標籤 ' + a.label); if (/postback|datetime/.test(a.type)) assert.ok(a.data && a.data.length <= 300, a.data); if (a.type === 'uri') assert.ok(/^https:\/\/ttimcom-hue\.github\.io\/Uro-OR\/\w+\.html\?/.test(a.uri)); }
    Object.keys(x).forEach(k => walk(x[k])); };
  const ok = s => { assert.strictEqual(s.length, 1); assert.ok(msgs(s).length <= 5); walk(msgs(s)); const q = last(s).quickReply; if (q) assert.ok(q.items.length <= 13); return s; };
  // 群組打「選單」→ 卡片；「今天」「我的」「公告」在群組單獨出現不回，@機器人 或加 / 才回
  assert.strictEqual(msgs(ok(hook([text('選單')])))[0].type, 'flex');
  for (const w of ['今天', '我的', '公告', '功能']) assert.strictEqual(hook([text(w)]).length, 0, w);
  assert.ok(/☀️ 今天/.test(reply(ok(hook([text('/今天')])))));
  const mention = (t, i, n) => ({ type: 'message', replyToken: 'rt', source: { type: 'group', groupId: 'g1', userId: 'U1' }, message: { type: 'text', text: t, mention: { mentionees: [{ index: i, length: n, isSelf: true }] } } });
  assert.ok(/☀️ 今天/.test(reply(hook([mention('@小幫手 今天', 0, 4)]))));
  assert.strictEqual(msgs(hook([mention('@小幫手', 0, 4)]))[0].type, 'flex');
  assert.strictEqual(msgs(hook([mention('@小幫手 你好', 0, 4)]))[0].type, 'flex');
  // 選單上每個按鈕都有反應；回覆下面附快速按鈕
  for (const a of ['menu', 'today', 'duty', 'mine', 'myduty', 'att', 'cal', 'mtg', 'note', 'who', 'more', 'help', 'study', 'img']) ok(hook([pb('do|' + a)]));
  // 發公告：按了 → 下一則就是內容（不用打 #公告）→ 按確認才發布；別人不能按、按兩下只發一次
  { const nn = () => store['line/notices'].items.length, n0 = nn(), acts = x => JSON.stringify(x[0].body).match(/draft\|\w+\|\w+/g) || [];
    for (const src of [undefined, { type: 'user', userId: 'U1' }]) {
      const before = nn(); assert.ok(/直接打公告內容/.test(reply(hook([pb('do|post', src)]))));
      if (!src) assert.strictEqual(hook([text('別人在聊天', { type: 'group', groupId: 'g1', userId: 'U2' })]).length, 0);
      let k = acts(hook([text('週五聚餐', src)])); assert.strictEqual(k.length, 4); assert.strictEqual(nn(), before, '還沒確認不能發');
      if (!src) assert.strictEqual(hook([text('接下來只是聊天')]).length, 0);
      assert.ok(/自己按/.test(reply(hook([pb(k[0], { type: 'group', groupId: 'g1', userId: 'U2' })]))));
      const o = hook([pb(k[0], src)]); assert.ok(/已同步/.test(reply(o)) && /也放進行事曆/.test(JSON.stringify(o))); assert.strictEqual(nn(), before + 1); assert.strictEqual(store['line/notices'].items[0].text, '週五聚餐');
      assert.ok(/處理過/.test(reply(hook([pb(k[0], src)])))); assert.strictEqual(nn(), before + 1);
      assert.strictEqual(hook([pb(k[1], src)]).length, 1); }
    // 私訊直接貼一段文字 → 問要做什麼；取消就不存；太短 → 給選單
    const D = { type: 'user', userId: 'U1' }; let k = acts(hook([text('12/20 18:30 某會議 地點在大講堂', D)])); assert.strictEqual(k.length, 5); assert.ok(/\|ask$/.test(k[4]));
    { const ra = reply(hook([pb(k[4], D)])); assert.ok(/🤖 好，幫你發公告/.test(ra), ra); }   // 私訊貼的文字可以直接問 AI（確認卡另外按） assert.ok(/沒有發布/.test(reply(hook([pb(k[3], D)])))); assert.ok(/處理過/.test(reply(hook([pb(k[0], D)]))));
    assert.ok(/選單/.test(reply(hook([text('嗯嗯', D)])))); assert.strictEqual(nn(), n0 + 2); store['line/notices'].items.splice(0, 2); }
  assert.strictEqual(hook([pb('do|nope')]).length + hook([pb('xx')]).length + hook([pb('')]).length, 0);
  assert.ok(last(hook([pb('do|cal')])).quickReply.items.some(x => x.action.data === 'do|menu'));
  // 值班可以換日期：前一天、後一天、選日期
  r = hook([pb('do|duty|' + addD(1))]); assert.ok(reply(r).indexOf(`${+addD(1).slice(5, 7)}/${+addD(1).slice(8)}（`) > 0);
  assert.deepStrictEqual([...last(r).quickReply.items].slice(0, 3).map(x => x.action.data), ['do|duty|' + today, 'do|duty|' + addD(2), 'do|duty']);
  assert.ok(/12\/31（/.test(reply(hook([pb('do|duty', null, { date: '2026-12-31' })]))));
  assert.ok(!/<|script/.test(reply(hook([pb('do|duty|<script>')]))));
  // 今天：只有台數，沒有刀的內容
  store['days/' + today] = { cases: [{ room: '6', op: '機密術式', pt: 'P1' }, { room: '6', op: 'x' }, { room: '26', op: 'y' }, { room: '26', eve: true }] };
  r = reply(hook([pb('do|today')])); assert.ok(/刀房 3 台（2 間房）/.test(r) && /最近公告/.test(r) && !/機密術式|P1/.test(r), r);
  // 沒綁定的人按「參加」→ 選自己 → 綁定並登記
  r = ok(hook([pb('att|' + key + '|n', dm('U5'))])); const who = msgs(r)[1]; assert.ok(/先選你是誰/.test(msgs(r)[0].text)); acts.length = 0; walk(who);
  const mine = acts.find(a => a.label === '李大華'); assert.strictEqual(mine.data, 'who|r2|' + key + '|n');
  r = reply(hook([pb(mine.data, dm('U5'))])); assert.ok(/已綁定：李大華/.test(r) && /不參加/.test(r));
  assert.strictEqual(store['calendar/events'].att[key].r2, 'n'); assert.strictEqual(JSON.parse(props.LINE_USERS).U5, 'r2');
  // 已經綁定的人誤按別人的名字：先問，不直接換
  r = hook([pb('who|r1', dm('U5'))]); assert.ok(/你現在是「李大華」/.test(reply(r))); assert.strictEqual(JSON.parse(props.LINE_USERS).U5, 'r2');
  hook([pb('who!|r1', dm('U5'))]); assert.strictEqual(JSON.parse(props.LINE_USERS).U5, 'r1');
  assert.ok(/已經沒有這個人/.test(reply(hook([pb('who|zzz', dm('U6'))]))));
  // 誰還沒回：邀請對象、值班與休假自動算、自己回覆過的以回覆為準
  store['common/people'].people.push({ id: 'n1', n: '小美', full: '陳小美', role: 'NP', on: true }, { id: 'v1', n: '趙主治', full: '趙主治', role: 'VS', on: true }, { id: 'r9', n: '離職', full: '已離職', role: 'R', on: false });
  store['config/main'].cfg.vsLeaves = [{ s: '趙主治', from: addD(2), to: addD(4) }];
  r = reply(hook([pb('nr|' + key)])); assert.ok(/參加 1：王小明/.test(r) && /不參加 1：李大華/.test(r) && /休假 1：趙主治/.test(r) && /還沒回覆 1：陳小美/.test(r) && !/離職/.test(r), r);
  store['config/main'].cfg.vsLeaves = [];
  // 我的：值班、要報告的（預報在 2–3 週前）、待辦、未回覆；例行科務會議不算
  const ev = addD(30), pre = (() => { let t = Date.parse(ev) - 14 * 864e5; while (new Date(t).getUTCDay() !== 2) t -= 864e5; return new Date(t).toISOString().slice(0, 10); })(), f = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  store['meeting/plan'] = { items: [{ id: 'i1', d: addD(6), title: '病例討論', who: '小明' }], events: [{ id: 'e1', title: '南區月會', date: ev, pre: true, preWho: '王小明' }], todos: [{ id: 't1', title: '更新流程', who: '王小明', due: addD(-1), st: 'doing' }, { id: 't2', title: '做完的', who: '王小明', st: 'done' }] };
  ctx.mc.items = [{ d: addD(5), title: '新知介紹 + 科務會議', who: '王小明', kind: '科內會議' }, { d: addD(7), title: 'Journal reading', who: '王小明、趙主治', kind: '科內會議' }];
  delete store['calendar/events'].att[key].r1;
  store['roster/rep'] = { m: { a: { pub: 1, out: [{ d: addD(8), t: '三院區', who: ['r1'], kw: '三院區' }, { d: addD(7), t: '期刊', who: ['r1'], kw: 'journal' }, { d: addD(8), t: '別人的', who: ['r2'], kw: '' }] }, b: { items: [{ d: addD(9), t: '草稿', who: ['r1'] }] } } };
  r = reply(hook([pb('do|mine')])); assert.ok(/三院區/.test(r) && !/期刊|別人的|草稿/.test(r), r); assert.ok(/病例討論/.test(r) && /Journal reading/.test(r) && r.includes(f(pre)) && /預報：南區月會/.test(r) && /更新流程（.*已過期/.test(r) && !/做完的|科務會議/.test(r) && /還沒回覆的活動/.test(r) && /某主任/.test(r), r);
  ctx.mc.items = [];
  // 群組按「傳會議圖」→ 只有按的那個人的下一張圖會處理，一次一張
  ctx.ai = { items: [{ title: '會', d: addD(9) }], duty: null, leaves: [] };
  const img = (id, u) => ({ type: 'message', replyToken: 'rt', source: { type: 'group', groupId: 'g1', userId: u }, message: { type: 'image', id } });
  hook([pb('do|img')]);
  assert.strictEqual(hook([img('m8', 'U2')]).length, 0); assert.ok(/會議 1 場/.test(reply(hook([img('m9', 'U1')])))); assert.strictEqual(hook([img('m10', 'U1')]).length, 0);
  assert.ok(ctx.cal['l:m9'] && !ctx.cal['l:m8'] && !ctx.cal['l:m10']);
  // 底部選單：前面的訊息已經自動裝好一次，之後不再裝
  const MV = vm.runInContext('LINE_MENU_VER', ctx); assert.strictEqual(props.LINE_MENU_V, MV); const mk = menu.filter(x => /bot\/richmenu$/.test(x.url)); assert.strictEqual(mk.length, 2);
  mk.forEach(x => { const A = x.b.areas; assert.strictEqual(A.length, 10); walk(A); A.forEach((a, i) => A.slice(i + 1).forEach(b => assert.ok(a.bounds.x + a.bounds.width <= b.bounds.x || b.bounds.x + b.bounds.width <= a.bounds.x || a.bounds.y + a.bounds.height <= b.bounds.y, '格子重疊'))); assert.strictEqual(A.reduce((n, a) => n + a.bounds.width * a.bounds.height, 0), 2500 * 1686); });
  const A = mk[0].b.areas, A2 = mk[1].b.areas; assert.strictEqual(A[0].action.type, 'uri'); assert.strictEqual(A[1].action.displayText, '今天');
  assert.strictEqual(A[9].action.type + A[9].action.richMenuAliasId, 'richmenuswitchuro-more'); assert.strictEqual(A2[0].action.richMenuAliasId, 'uro-main');
  assert.deepStrictEqual([...A2.slice(1).map(a => a.action.data).filter(Boolean)], ['do|note', 'do|myduty', 'do|study', 'do|sat', 'do|more']);
  assert.strictEqual(menu.filter(x => /richmenu\/alias$/.test(x.url)).length, 2); assert.strictEqual(hook([pb('do|sw')]).length, 0, '換頁不回話');
  assert.strictEqual(props.LINE_MENU_ID.split(',').length, 2); assert.strictEqual(A[7].action.inputOption, 'openKeyboard');
  assert.ok(menu.some(x => /user\/all\/richmenu\//.test(x.url)));
  // 圖片上傳失敗：刪掉建到一半的選單、不影響回覆、30 分鐘內不重試
  props.LINE_MENU_V = 'old'; delete cache.linemenutry; menuBad = /content$/; menu.length = 0;
  assert.ok(/☀️/.test(reply(hook([pb('do|today')])))); assert.strictEqual(props.LINE_MENU_V, 'old'); assert.ok(menu.some(x => x.m === 'delete'));
  menu.length = 0; hook([pb('do|today')]); assert.strictEqual(menu.length, 0); menuBad = null; delete cache.linemenutry; hook([pb('do|today')]); assert.strictEqual(props.LINE_MENU_V, MV);
  // 快取：第一次一次讀完，第二次完全不讀試算表；資料改了只重讀那一份；讀出來的內容一樣
  const same = a => { const x = reply(hook([pb(a)])), n1 = reads.slice(), y = reply(hook([pb(a)], '', 1)); assert.strictEqual(x, y); assert.deepStrictEqual(reads, [], a + ' 第二次還在讀：' + reads); return n1; };
  // 預讀的班表月份：月底也要含二月（12/30 起 62 天到 3/1）
  { const mo = t => JSON.parse(vm.runInContext(`(() => { const N = Date.now; Date.now = () => ${t}; try { return JSON.stringify(lineMonths_()) } finally { Date.now = N } })()`, ctx));
    assert.deepStrictEqual(mo(Date.parse('2026-12-30T00:30:00+08:00')), ['roster/2026-12', 'roster/2027-01', 'roster/2027-02', 'roster/2027-03']); assert.deepStrictEqual(mo(Date.parse('2027-01-01T09:00:00+08:00')), ['roster/2027-01', 'roster/2027-02', 'roster/2027-03']) }
  for (const a of ['today', 'duty', 'mine', 'myduty', 'cal', 'mtg', 'note', 'att', 'who']) { const n = same('do|' + a); assert.ok(n.length <= 2, a + ' 讀太多次：' + n); }
  same('nr|' + key); same('do|duty|' + addD(-40));
  hook([pb('do|mine')]); hook([pb('att|' + key + '|m')], '', 1); assert.ok(/我：未定/.test(JSON.stringify(hook([pb('do|att', { type: 'user', userId: 'U1' })], '', 1)[0].body))); assert.deepStrictEqual(reads, ['calendar/events'], '只重讀改過的那份'); assert.ok(flushed > 0);
  assert.ok(!Object.keys(cache).some(k => /機密術式/.test(cache[k])), '刀的內容不進快取');
  // 快取是昨天的、壞掉、超過 100 KB：都當作沒有，答案照樣對
  Object.keys(cache).filter(k => /^ln:/.test(k)).forEach(k => { cache[k] = cache[k].replace(/"d":"[\d-]+"/, '"d":"2020-01-01"'); }); assert.ok(/☀️/.test(reply(hook([pb('do|today')], '', 1)))); assert.ok(reads.length > 0);
  Object.keys(cache).filter(k => /^ln:/.test(k)).forEach(k => { cache[k] = '{壞'; }); assert.ok(/☀️/.test(reply(hook([pb('do|today')], '', 1))));
  store['line/notices'].items.push({ id: 'big', t: Date.now(), text: '長'.repeat(40000), by: '' }); hook([pb('do|note')]); assert.ok(!cache['ln:line/notices']); store['line/notices'].items.pop();
  // 每小時先備好 → 第一個按的人就不用讀
  hook([]); vm.runInContext('lineWarmAll_()', ctx); for (const a of ['today', 'mine', 'duty', 'cal']) { hook([pb('do|' + a)], '', 1); assert.deepStrictEqual(reads, [], a); }
  // 圖片大小符合 LINE 規定（1 MB、2500×1686）
  { const c = msgs(hook([pb('do|menu')]))[0].contents; assert.strictEqual(c.body.contents.reduce((n, r) => n + r.contents.length, 0), 9); assert.ok(/^https:.*img\/line-hero\.png/.test(c.hero.url)); }
  for (const [f, max] of [['line-hero', 1e6], ['line-menu2', 1e6], ['line-icon-192', 6e4]]) assert.ok(fs.statSync(path.join(__dirname, '..', 'img', f + '.png')).size < max, f);
  const png = fs.readFileSync(path.join(__dirname, '..', 'img', 'line-menu.png')); assert.ok(png.length < 1e6); assert.deepStrictEqual([png.readUInt32BE(16), png.readUInt32BE(20)], [2500, 1686]);
  store['meeting/plan'] = null; store['common/people'].people.length = 2; delete store['days/' + today]; props.LINE_USERS = JSON.stringify({ U1: 'r1' });
}

// ---------- 每個功能都要能用按的：從選單開始按遍所有按鈕 ----------
/* 新增功能時這段沒過＝沒有按鈕按得到。lineDo_ 的每個動作、linePostback_ 的每種按鈕、每個打字指令都要按得到 */
{
  const src = fs.readFileSync(path.join(__dirname, '..', 'Line.gs'), 'utf8'), fn = n => { const i = src.indexOf('\nfunction ' + n + '('); return src.slice(i, src.indexOf('\n}', i)); };
  const ops = [...new Set([...fn('lineDo_').matchAll(/op === '(\w+)'/g)].map(m => m[1]))], kinds = [...new Set([...fn('linePostback_').matchAll(/d\[0\] === '([\w!]+)'/g)].map(m => m[1]))];
  const cmds = vm.runInContext('LINE_CMDS', ctx);
  assert.ok(ops.length >= 17 && kinds.length >= 5 && cmds.length >= 15); assert.ok(!/\.match\(\/[^h]/.test(fn('lineCommand_')), '打字指令要寫在 LINE_CMDS，並對應一顆按鈕');
  const keep = JSON.stringify(store), kp = JSON.stringify(props), kc = Object.assign({}, cache);
  const crawl = (start, o, quick) => {
    const seen = new Set(), todo = [...start], got = new Set();
    const find = x => { if (!x || typeof x !== 'object') return; if (x.quickReply && !quick) { const y = Object.assign({}, x); delete y.quickReply; return find(y); } if (x.type === 'postback' && x.data) todo.push(x.data); Object.values(x).forEach(find); };
    while (todo.length) {
      const a = todo.shift(), d = a.split('|'), k = d[0] === 'do' ? d[0] + d[1] + (d[1] === 'remind' ? d[2] : '') : d[0] + (['draft', 'poll'].includes(d[0]) ? d[2] : '');
      if (seen.has(k)) continue; seen.add(k); got.add(d[0]); if (d[0] === 'do') got.add('do|' + d[1]);
      if (d[1] === 'sw') continue;   // 換頁由手機完成
      if (d[1] === 'img') cache['lineimg:' + o.userId] = JSON.stringify({ id: 'mx', name: '' });
      const out = hook([{ type: 'postback', replyToken: 'rt', source: o, postback: { data: a, params: {} } }]); assert.ok(out.length || (o.type === 'group' && vm.runInContext('lineIsAns_', ctx)(d)), '按了沒反應：' + a); out.forEach(x => find(x.body));
      if (d[1] === 'newpoll') hook([text('週五聚餐誰要來', o)]).forEach(x => find(x.body));
      if (d[1] === 'post') hook([text('測試公告內容', o)]).forEach(x => find(x.body));
      if (d[1] === 'ask') hook([text('幫我發公告：週五聚餐', o)]).forEach(x => find(x.body));
    }
    return got;
  };
  vm.runInContext('this.S1=JSON.stringify(lineMenuCard_());this.S2=JSON.stringify(LINE_MENU_PAGES.map(lineMenuBody_))', ctx);
  const datas = j => (j.match(/"data":"([^"]+)"/g) || []).map(x => x.slice(8, -1));
  for (const [name, s0, o, quick] of [['群組手機', ctx.S1, { type: 'group', groupId: 'g1', userId: 'U1' }, 1], ['群組電腦', ctx.S1, { type: 'group', groupId: 'g1', userId: 'U1' }, 0], ['私訊', ctx.S2, { type: 'user', userId: 'U1' }, 1]]) {
    const got = crawl(datas(s0), o, quick);
    const skip = ['who!', 'do|menu'].concat(o.type === 'group' ? ['nr'] : []).concat(quick && o.type === 'group' ? [] : ['do|last']);   // nr＝看結果，群組改開網頁；who!＝改綁別人時才出現；menu＝選單本身；「用剛剛那張」只有手機群組需要
    const miss = kinds.concat(ops.map(x => 'do|' + x), cmds.map(c => 'do|' + c[1])).filter(x => !got.has(x) && !skip.includes(x));
    assert.deepStrictEqual([...new Set(miss)], [], name + '：這些功能沒有按鈕');
  }
  // 回覆裡不能再叫人記指令（群組叫出選單除外）
  const said = src.split('\n').filter(l => !/^\s*(\/\/|\/\*)/.test(l)).join('\n').match(/打「[^」]*」/g) || []; assert.deepStrictEqual([...new Set(said)], ['打「選單」']);
  Object.keys(store).forEach(k => delete store[k]); Object.assign(store, JSON.parse(keep)); Object.keys(props).forEach(k => delete props[k]); Object.assign(props, JSON.parse(kp)); Object.keys(cache).forEach(k => delete cache[k]); Object.assign(cache, kc);
}
// ---------- 🔧 廠商備機：名冊在指令碼屬性，依刀表整理，同時兩台要標示；只擬訊息，不自己傳給廠商 ----------
{
  const DM = { type: 'user', userId: 'U1' }, G1 = { type: 'group', groupId: 'g1', userId: 'U1' };
  const pb = (data, o) => hook([{ type: 'postback', replyToken: 'rt', source: o || DM, postback: { data } }]);
  const all = s => JSON.stringify(s.map(x => x.body)), texts = s => s[0].body.messages.filter(m => m.type === 'text').map(m => m.text).join('\n');
  const keepP = JSON.stringify(props);
  props.LINE_USERS = JSON.stringify({ U1: 'r1' }); delete props.LINE_VENDORS; delete props.LINE_VDSENT;
  assert.ok(/還沒有廠商名冊/.test(all(pb('do|vd'))));
  assert.ok(/請私訊/.test(reply(pb('do|vd', G1))), '群組不列廠商聯絡方式');
  assert.ok(/廠商備機/.test(JSON.stringify(vm.runInContext('lineMoreCard_()', ctx))), '全部功能有按鈕');
  props.LINE_VENDORS = JSON.stringify({ days: 3, who: '', list: [{ id: 'va', n: '甲醫材', c: '陳先生', tel: '0912-345-678', line: 'vendor_a', kw: 'rezum' }, { id: 'vb', n: '乙公司', kw: 'pusen, 1470' }] });
  // 明天：調度板存的 vd（有預估時段）；PUSEN 9:00–9:20 兩間重疊。HIFU 名冊沒有。
  store['days/' + addD(1)] = { date: addD(1), chk: {}, cases: [{ id: 'c1', room: '5', surgeon: '趙主治', procs: ['TURP (Rezum)(廠)'] }], vd: [
    { it: 'Rezum', k: 'TURP (Rezum)', r: '5', s: 510, e: 600, c: 'c1' }, { it: 'PUSEN', k: 'URS PUSEN', r: '3', s: 480, e: 560, c: 'c2' },
    { it: 'PUSEN', k: 'URS PUSEN', r: '7', s: 540, e: 620, c: 'c3' }, { it: 'HIFU', k: 'HIFU', r: '2', s: 480, e: 600, c: 'c4' }] };
  // 後天：舊存檔沒有 vd → 從 (廠) 推，兩間都用 PUSEN 但沒有時段；達文西不算
  store['days/' + addD(2)] = { date: addD(2), cases: [{ id: 'd1', room: '3', surgeon: '錢主治', procs: ['URS PUSEN(廠)'] }, { id: 'd2', room: '6', procs: ['URS PUSEN(廠)'] }, { id: 'd3', room: '1', procs: ['Davinci RARP(廠)'] }] };
  store['days/' + addD(5)] = { date: addD(5), cases: [], vd: [{ it: 'Rezum', k: 'Rezum', r: '1', s: 480, e: 540, c: 'z' }] };   // 超過 3 天
  let r = pb('do|vd'), j = all(r);
  assert.ok(/甲醫材/.test(j) && /乙公司 ⚠️兩台/.test(j) && /名冊找不到廠商：.*HIFU/.test(j) && /2 家還沒提醒/.test(j), j);
  r = pb('do|vd|vb'); let t = texts(r);
  assert.ok(/PUSEN 2 台：R3 約 08:00、R7 約 09:00\n  ⚠️ 約 09:00–09:20 同時用 2 台，請準備 2 台/.test(t), t);
  assert.ok(/可能同時用到 2 台（還沒有預估時間）/.test(t) && !/Davinci|RARP/.test(t), t);
  assert.ok(!/主治|c2|Rezum/.test(t), '訊息不放主治、刀的 id、別家的機器');
  assert.strictEqual(sent.length, 1); assert.ok(!sent.some(x => /push/.test(x.url)), '小幫手不會自己傳給廠商');
  r = pb('do|vd|va'); j = all(r);
  assert.ok(/"uri":"tel:0912345678"/.test(j) && /line\.me\/R\/ti\/p\/~vendor_a/.test(j) && /line\.me\/R\/share\?text=/.test(j) && /陳先生 您好/.test(texts(r)), j);
  assert.ok(/Rezum 1 台：R5 約 08:30\n/.test(texts(r) + '\n') && !/PUSEN/.test(texts(r)));
  // 已傳 → 狀態變已傳；刀表改了 → 要再傳；調度板打勾 → 已聯絡
  assert.ok(/已傳給 乙公司/.test(reply(pb('do|vd|ok:vb'))));
  assert.ok(/乙公司[^"]*\\n[^"]*已傳/.test(all(pb('do|vd'))));
  store['days/' + addD(1)].vd[2].s = 600; store['days/' + addD(1)].vd[2].e = 660;
  j = all(pb('do|vd')); assert.ok(/刀表改了/.test(j), j);
  assert.ok(!/同時用 2 台/.test(texts(pb('do|vd|vb'))));
  store['days/' + addD(1)].chk = { c1: { vd: true } };
  assert.ok(/甲醫材[^"]*調度板已聯絡/.test(all(pb('do|vd'))));
  // 「我的」列出還沒提醒的廠商
  assert.ok(/廠商備機還沒提醒\n・乙公司/.test(reply(hook([text('我的', DM)]))));
  // 限定的人才能用
  props.LINE_VENDORS = JSON.stringify(Object.assign(JSON.parse(props.LINE_VENDORS), { who: '李大華' }));
  assert.ok(/只開放給/.test(reply(pb('do|vd')))); assert.ok(!/廠商備機/.test(reply(hook([text('我的', DM)]))));
  // 管理員存名冊：清理欄位、補 id；不是管理員不行
  const post = (action, o, sess) => JSON.parse(ctx.T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action, sess: sess === undefined ? 'b' : sess }, o)) } }).t);
  assert.strictEqual(post('line.vdsave', { vd: { list: [] } }, 'r').err, 'admin');
  const v = post('line.vdsave', { vd: { days: 2, who: '', list: [{ n: '丙公司', tel: '06-1234<script>', line: 'ab c', kw: 'rezum', d: '99' }, { n: '' }] } }).value;
  const L = JSON.parse(props.LINE_VENDORS).list;
  assert.strictEqual(L.length, 1); assert.ok(/^v\w{8}$/.test(L[0].id) && L[0].tel === '06-1234' && L[0].line === 'abc' && L[0].d === 14);
  assert.ok(v.cfg.days === 2 && v.up[0].n === '丙公司' && v.miss.some(m => m.it === 'PUSEN'), JSON.stringify(v));
  assert.ok(post('line.vd').value.cfg.list.length === 1);
  ['days/' + addD(1), 'days/' + addD(2), 'days/' + addD(5)].forEach(k => delete store[k]);
  Object.keys(props).forEach(k => delete props[k]); Object.assign(props, JSON.parse(keepP));
}
// ---------- 專科讀書：讀書、讀書提醒 開／關、每日 07:00 提醒、週日週報 ----------
const { fakeSheet } = require('./study-env');
const tabs = {};
ctx.studySS = { getId: () => 'sheet1', getName: () => '題庫', getSheetByName: x => tabs[x] || null, insertSheet: x => (tabs[x] = fakeSheet(x)) };
vm.runInContext('studyEnsure_(studySS_())', ctx);
const put = (t, rows) => rows.forEach(r => tabs[t].appendRow(r));
put('題目', [1, 2, 3, 4].map(i => ['q' + i, 'mcq', '', '', '攝護腺癌', 'Q' + i, 'A. a|B. b|C. c|D. d', 'A', '', '', '', today, '啟用', '']));
put('作答', [[addD(-1) + ' 08:00:00', 'r1@example.com', 'q1', '每日', 'A', '對', 5], [addD(-1) + ' 08:01:00', 'r1@example.com', 'q2', '每日', 'B', '錯', 5],
  [addD(-1) + ' 08:02:00', 'r1@example.com', 'q3', '每日', 'B', '錯', 5], [addD(-1) + ' 08:03:00', 'r1@example.com', 'q4', '每日', 'A', '對', 5]]);
put('每日', [[addD(-1), 'r1@example.com', 4, 50, true, '', '']]);
put('模考', [[addD(-2) + ' 20:00:00', 'r1@example.com', 50, 72, '', 3000]]);
const dm = { type: 'user', userId: 'U1' };
// 還沒在科務入口選「我是誰」→ 說明怎麼對上帳號
assert.ok(/我的帳號/.test(reply(hook([text('讀書', dm)]))));
// 選了「我是 王小明」的 Google 帳號 → 對上 r1@example.com
store['user/r1@example.com'] = { prefs: { me: 'r1' } };
r = reply(hook([text('讀書', dm)]));
assert.ok(/專科倒數 \d+ 天/.test(r) && /昨天：4 題，正確率 50%/.test(r) && /study\.html/.test(r), r);
assert.ok(!/Q1/.test(r), 'LINE 不出題');
// 群組裡打「讀書」也回（但提醒只私訊）
assert.ok(/專科倒數/.test(reply(hook([text('讀書')]))));
// 推播沒開 → 不送
assert.ok(/已開啟讀書提醒/.test(reply(hook([text('讀書提醒 開', dm)]))));
assert.deepStrictEqual(JSON.parse(props.STUDY_LINE).U1, { e: 'r1@example.com', on: true });
sent.length = 0;
assert.strictEqual(ctx.T.studyLineDaily(), 0);
assert.strictEqual(sent.length, 0);
// LINE_PUSH=1 → 私訊 U1 一則；同一天再跑不重送
props.LINE_PUSH = '1';
assert.strictEqual(ctx.T.studyLineDaily(), 1);
assert.strictEqual(sent[0].body.to, 'U1');
assert.ok(/到期 \d+ 題＋新題 \d+ 題/.test(sent[0].body.messages[0].text));
assert.strictEqual(ctx.T.studyLineDaily(), 0);
// 週報：題數、正確率、最弱主題、上次模考
sent.length = 0;
assert.strictEqual(ctx.T.studyLineWeekly(), 1);
const w = sent[0].body.messages[0].text;
assert.strictEqual(ctx.T.studyWeekText_({ from: '2026-12-01', to: '2026-12-07', n: 0, acc: 0, days: 0, anki: 0, weak: [], unread: [], unreadN: 0, mock: null, oral: { n: 2, lowest: '溝通', low: 4.5 } }).indexOf('口試練習 2 站｜最弱一項：溝通（近 5 次平均 4.5）') >= 0, true);
assert.ok(/作答 4 題，正確率 50%/.test(w) && /最弱主題：前列腺疾病含癌症 50%/.test(w) && /上次模考：72 分/.test(w) && /高優先未讀/.test(w), w);
// 關掉 → 不再送
assert.ok(/已關閉/.test(reply(hook([text('讀書提醒 關', dm)]))));
props.STUDY_LINE_SENT_daily = '{}';
sent.length = 0;
assert.strictEqual(ctx.T.studyLineDaily(), 0);
// 沒開放的帳號
store['user/r1@example.com'] = {}; store['user/x@gmail.com'] = { prefs: { me: 'r2' } };
props.LINE_USERS = JSON.stringify(Object.assign(JSON.parse(props.LINE_USERS), { U2: 'r2' }));
assert.ok(/還沒開放/.test(reply(hook([text('讀書', { type: 'user', userId: 'U2' })]))));

// ---------- 管理員設定（hub.html#line）：貼 Channel ID＋secret → 換金鑰、填 Webhook、檢查 ----------
{
  const SEC = '0123456789abcdef0123456789abcdef', TOK = 'STATELESS-TOKEN-1', calls = [];
  let endpoint = '', active = false, goodSec = SEC, long = false, longN = 0, putCode = 200, testMode = 'ok';
  const res = (c, j) => ({ getResponseCode: () => c, getContentText: () => JSON.stringify(j) });
  ctx.line = (url, o) => {
    calls.push(url);
    if (/v2\/oauth\/accessToken/.test(url)) return long && o.payload.client_secret === goodSec ? res(200, { access_token: 'LONG-' + (++longN), expires_in: 2592000 }) : res(400, {});
    if (/oauth2\/v3\/token/.test(url)) return o.payload.client_secret === goodSec && o.payload.client_id === '2001234567' ? res(200, { access_token: TOK, expires_in: 900 }) : res(400, { error: 'invalid_client' });
    if (!/^Bearer (STATELESS-TOKEN-1|LONG-\d+|L{80})$/.test(o.headers.Authorization)) return res(401, {});
    if (/bot\/info/.test(url)) return res(200, { displayName: '泌尿科小幫手', basicId: '@123abcde', userId: 'Ubot' });
    if (/webhook\/test/.test(url)) { if (testMode !== 'dead') ctx.T.lineHook_({ parameter: { line: endpoint.split('?line=')[1] }, postData: { contents: '{"destination":"x","events":[]}' } }); return res(200, testMode === 'ok' ? { success: true, statusCode: 200 } : { success: false, statusCode: testMode === '302' ? 302 : 500, reason: 'ERROR_STATUS_CODE' }); }
    if (o.method === 'put') { if (putCode < 300) endpoint = JSON.parse(o.payload).endpoint; return res(putCode, {}); }
    return endpoint ? res(200, { endpoint, active }) : res(404, {});
  };
  const post = (action, o, sess) => JSON.parse(ctx.T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action, sess: sess === undefined ? 'b' : sess }, o)) } }).t);
  vm.runInContext("out=o=>({t:JSON.stringify(o)})", ctx);
  ['LINE_TOKEN', 'LINE_HOOK', 'LINE_CID', 'LINE_SECRET'].forEach(k => delete props[k]);
  // 科務入口的加好友資訊：沒設定就沒有；問過一次就記住、問不到不會一直問；不含金鑰
  const pub = () => vm.runInContext('linePub_()', ctx);
  assert.strictEqual(pub().on, false); assert.strictEqual(calls.length, 0);
  Object.assign(props, { LINE_HOOK: 'h', LINE_CID: '2001234567', LINE_SECRET: 'f'.repeat(32) }); delete cache.linetok;
  assert.strictEqual(pub().on, false); const n0 = calls.length; pub(); assert.strictEqual(calls.length, n0, '10 分鐘內不重問');
  props.LINE_SECRET = SEC; delete cache.linepubtry; assert.strictEqual(JSON.stringify(pub()), '{"on":true,"bid":"@123abcde","name":"泌尿科小幫手"}'); const n1 = calls.length; pub(); assert.strictEqual(calls.length, n1);
  ['LINE_HOOK', 'LINE_CID', 'LINE_SECRET', 'LINE_BID', 'LINE_NAME'].forEach(k => delete props[k]); delete cache.linetok; delete cache.linepubtry; calls.length = 0;
  // 沒登入、不是管理員、沒啟用登入：全部擋下
  for (const a of ['line.state', 'line.save', 'line.off', 'line.test', 'line.xxx']) for (const s of ['', 'r']) assert.strictEqual(post(a, { id: '2001234567', secret: SEC }, s).err, 'admin', a);
  ctx.auth = false; assert.strictEqual(post('line.save', { id: '2001234567', secret: SEC }).err, 'admin'); ctx.auth = true;
  assert.strictEqual(calls.length, 0); assert.ok(!props.LINE_SECRET);
  assert.strictEqual(post('line.state').value.set, false);
  // 格式不對、金鑰不對：不存
  assert.ok(/Channel ID/.test(post('line.save', { id: 'abc', secret: SEC }).err));
  assert.ok(/32/.test(post('line.save', { id: '2001234567', secret: 'short' }).err));
  assert.ok(/不接受/.test(post('line.save', { id: '2001234567', secret: SEC.replace('0', 'f') }).err));
  assert.ok(!props.LINE_SECRET && !props.LINE_HOOK && !endpoint);
  // Webhook 填不進去：不存，也不留 LINE_HOOK
  putCode = 500; assert.ok(/Webhook/.test(post('line.save', { id: '2001234567', secret: SEC }).err)); assert.ok(!props.LINE_SECRET && !props.LINE_HOOK); putCode = 200;
  // 成功
  let v = post('line.save', { id: ' 2001234567 ', secret: SEC });
  assert.ok(v.ok && v.value.set && v.value.url && v.value.test.ok && v.value.active === false && v.value.bid === '@123abcde', JSON.stringify(v));
  assert.strictEqual(endpoint, 'https://script.google.com/macros/s/X/exec?line=' + props.LINE_HOOK); assert.strictEqual(props.LINE_HOOK.length, 64);
  // 回傳裡沒有金鑰、秘密字串
  const leak = j => [SEC, TOK, props.LINE_HOOK, '2001234567'].forEach(x => assert.ok(!JSON.stringify(j).includes(x), '回傳含金鑰'));
  leak(v); leak(post('line.state')); leak(post('line.test'));
  active = true; assert.ok(post('line.test').value.active);
  // LINE 說 302 但有收到測試 → 算通；真的沒收到 → 不通
  Object.keys(cache).filter(k => /^linelast/.test(k)).forEach(k => delete cache[k]);
  testMode = '302'; assert.strictEqual(post('line.test').value.test.ok, true);
  Object.keys(cache).filter(k => /^linelast/.test(k)).forEach(k => delete cache[k]);
  testMode = 'dead'; v = post('line.test'); assert.ok(v.value.test.ok === false && v.value.test.code === 500); testMode = 'ok';
  // 私訊「說明」：用換來的金鑰回覆，設定頁看得到「最近收到訊息」；金鑰有快取，不會每則都換
  const h = props.LINE_HOOK; calls.length = 0;
  r = hook([text('說明', dm)], h); assert.ok(/全部用按的/.test(reply(r)) && r[0].auth === 'Bearer ' + TOK);
  hook([text('值班', dm)], h); assert.strictEqual(calls.filter(u => /oauth2/.test(u)).length, 0);
  v = post('line.state').value; assert.ok(v.msg && v.msg.t && v.reply.v === 200 && !JSON.stringify(v).includes('說明'));
  assert.strictEqual(ctx.T.lineHook_({ parameter: { line: h }, postData: { contents: '{}' } }).html, 1);   // HtmlService：不會 302
  // 換得到 30 天的金鑰：記起來、25 天內不再換；LINE 說無效就重換一次再送；不回傳給網頁
  long = true; delete cache.linetok; calls.length = 0;
  r = hook([text('值班', dm)], h); assert.strictEqual(r[0].auth, 'Bearer LONG-1'); delete cache.linetok; hook([text('值班', dm)], h); assert.strictEqual(calls.filter(u => /oauth/.test(u)).length, 1);
  assert.ok(!JSON.stringify(post('line.state')).includes('LONG-1'));
  { const f = ctx.UrlFetchApp.fetch; ctx.UrlFetchApp.fetch = (u, o) => { if (/message\/reply/.test(u) && /LONG-1$/.test(o.headers.Authorization)) { sent.push({ url: u, body: {}, bad: 1 }); return res(401, {}); } return f(u, o); };
    r = hook([text('值班', dm)], h); assert.ok(r.length === 2 && r[0].bad && r[1].auth === 'Bearer LONG-2'); ctx.UrlFetchApp.fetch = f; }
  props.LINE_TK = JSON.stringify(Object.assign(JSON.parse(props.LINE_TK), { t: Date.now() - 26 * 864e5 })); r = hook([text('值班', dm)], h); assert.strictEqual(r[0].auth, 'Bearer LONG-3');
  long = false;
  // 重存一次：換新的秘密字串，舊網址失效
  assert.ok(post('line.save', { id: '2001234567', secret: SEC }).ok); assert.notStrictEqual(props.LINE_HOOK, h); assert.strictEqual(hook([text('說明')], h).length, 0);
  // 改用長期 token：清掉 ID＋secret
  assert.ok(post('line.save', { token: 'L'.repeat(80) }).ok); assert.ok(props.LINE_TOKEN && !props.LINE_SECRET && !props.LINE_CID); assert.strictEqual(ctx.T.lineTok_(), 'L'.repeat(80));
  // 停用
  assert.strictEqual(post('line.off').value.set, false); assert.ok(!props.LINE_TOKEN && !props.LINE_HOOK && !props.LINE_TK);
}
{ // 週六調查：外run 的 R1（名冊不在科）也能回答；寫進自己的文件；統計格式跟群組用的一樣
  delete props.LINE_USERS; ['LINE_TOKEN', 'LINE_HOOK'].forEach((k, i) => { props[k] = ['dummy', 'secret123'][i]; });
  store['common/people'] = { people: [{ id: 'r1', n: '小明', full: '王小明', role: 'R', lv: 'R3' }, { id: 'r3', n: '外外', full: '陳外外', role: 'R', lv: 'R1', on: false }, { id: 'v1', n: '主治', full: '趙主治', role: 'VS' }] };
  const nx = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1)), mo = nx.toISOString().slice(0, 7), M = +mo.slice(5), sat = []; for (let d = 1; d <= new Date(Date.UTC(+mo.slice(0, 4), M, 0)).getUTCDate(); d++) if (new Date(Date.UTC(+mo.slice(0, 4), M - 1, d)).getUTCDay() === 6) sat.push(d);
  ctx.mc.items = [{ d: mo + '-' + String(sat[2]).padStart(2, '0'), title: 'TUA 半年會', kind: '醫學會' }, { d: mo + '-' + String(sat[1]).padStart(2, '0'), title: 'TUA 半年會 投稿截止', kind: '投稿截止' }];
  const who = u => ({ type: 'user', userId: u }), pb = (data, u) => ({ type: 'postback', replyToken: 'rt', source: who(u), postback: { data } });
  let q = hook([text('週六調查', who('U1'))]), j = JSON.stringify(q[0].body.messages[0]);
  assert.ok(j.includes(`${M}/${sat[2]} 不能（半年會）`) && j.includes(`"${M}/${sat[1]} 不能"`) && /補休/.test(j));
  assert.strictEqual(hook([text('週六要開刀嗎', { type: 'group', groupId: 'g1', userId: 'U1' })]).length, 0, '聊天不回');
  q = hook([pb(`sat|${mo}|${sat[0]}`, 'U1')]); j = JSON.stringify(q[0].body); assert.ok(j.includes(`who|r3|sat|${mo}|${sat[0]}`), '外run 的人也在名單');
  assert.ok(/無法出勤/.test(reply(hook([pb(`who|r3|sat|${mo}|${sat[0]}`, 'U1')])))); assert.deepStrictEqual(store[`roster/${mo}/p/r3`].sx, { [sat[0]]: 1 });
  store[`roster/${mo}/p/r3`].req = { 5: 'x' };
  hook([pb(`sat|${mo}|${sat[1]}`, 'U1')]); hook([pb(`sat|${mo}|${sat[0]}`, 'U1')]); assert.deepStrictEqual([store[`roster/${mo}/p/r3`].sx, store[`roster/${mo}/p/r3`].req], [{ [sat[1]]: 1 }, { 5: 'x' }], '再按取消、預班不受影響');
  assert.ok(/不是星期六/.test(reply(hook([pb(`sat|${mo}|${sat[0] + 1}`, 'U1')]))));
  r = reply(hook([text('週六統計', who('U1'))])); assert.ok(r.includes(`${mo.slice(5)}/${String(sat[1]).padStart(2, '0')}: 陳外外`) && /還沒回覆 1：王小明/.test(r) && !/趙主治/.test(r), r);
  hook([text('我是 王小明', who('U2'))]); r = reply(hook([text(`週六不能 ${M}/${sat[0]}、${M}/${sat[2]}`, who('U2'))])); assert.deepStrictEqual(store[`roster/${mo}/p/r1`].sx, { [sat[0]]: 1, [sat[2]]: 1 }, r);
  hook([text('週六都可以', who('U2'))]); assert.deepStrictEqual(store[`roster/${mo}/p/r1`].sx, {});
  store['roster/' + mo] = { sx: { r1: { [sat[0]]: '年休' } } }; r = reply(hook([text('週六統計', who('U2'))])); assert.ok(/王小明\(年休\)/.test(r) && /大家都回覆/.test(r), r);
  hook([text('我是 趙主治', who('U3'))]); assert.ok(/只需要住院醫師/.test(reply(hook([pb(`sat|${mo}|ok`, 'U3')]))));
}
{ // ---------- 群組調查不洗版 ----------
  const g = u => ({ type: 'group', groupId: 'g9', userId: u }), pb = (data, u, o) => hook([{ type: 'postback', replyToken: 'rt', source: o || g(u), postback: { data } }]), dmx = u => ({ type: 'user', userId: u });
  delete props.LINE_USERS; delete props.LINE_PEND; Object.keys(cache).forEach(k => delete cache[k]); ctx.mc.items = []; store['line/polls'] = undefined;
  const N = 10; store['common/people'] = { people: Array.from({ length: N }, (_, i) => ({ id: 'p' + i, n: '甲' + i, full: '測試甲' + i, role: 'R', lv: 'R3' })).concat([{ id: 'vs', n: '主治', full: '趙主治', role: 'VS' }]) };
  store['calendar/events'] = { events: [{ id: 'z1', title: '某演講', cat: 'sem', date: addD(3), time: '18:30', aud: 'R' }], att: {} };
  const key = 'e:z1@' + addD(3), nx = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7), 1)), mo = nx.toISOString().slice(0, 7), sat = vm.runInContext('lineSatDays_', ctx)(mo); delete store['roster/' + mo];
  // 第一輪：大家都沒選過名字，每人按出席＋兩個週六 → 只有一張名字卡；選了名字就補登，也不回
  let n = 0; for (let i = 0; i < N; i++) for (const d of ['att|' + key + '|' + (i % 2 ? 'n' : 'y'), `sat|${mo}|${sat[0]}`, `sat|${mo}|${sat[1]}`]) n += pb(d, 'G' + i).length;
  assert.strictEqual(n, 1, '名字卡只貼一張'); assert.deepStrictEqual(store['calendar/events'].att, {});
  for (let i = 0; i < N; i++) assert.strictEqual(pb('who|p' + i, 'G' + i).length, 0);
  assert.strictEqual(Object.keys(store['calendar/events'].att[key]).length, N); for (let i = 0; i < N; i++) { assert.strictEqual(store['calendar/events'].att[key]['p' + i], i % 2 ? 'n' : 'y'); assert.deepStrictEqual(store[`roster/${mo}/p/p${i}`].sx, { [sat[0]]: 1, [sat[1]]: 1 }); }
  assert.strictEqual(props.LINE_PEND, '{}');
  // 第二輪：0 則。群組重複按同一天不會取消；都可以＝清掉重來
  n = 0; for (let i = 0; i < N; i++) { n += pb('att|' + key + '|m', 'G' + i).length + pb(`sat|${mo}|${sat[0]}`, 'G' + i).length; } assert.strictEqual(n, 0); assert.deepStrictEqual(store[`roster/${mo}/p/p0`].sx, { [sat[0]]: 1, [sat[1]]: 1 });
  assert.strictEqual(pb(`sat|${mo}|ok`, 'G0').length, 0); assert.deepStrictEqual(store[`roster/${mo}/p/p0`].sx, {});
  // 出錯才說，一樣的錯只說一次
  hook([text('我是 趙主治', g('GV'))]); assert.ok(/只需要住院醫師/.test(reply(pb(`sat|${mo}|ok`, 'GV')))); assert.strictEqual(pb(`sat|${mo}|ok`, 'GV').length, 0);
  // 待補登的太多：不超過屬性上限
  for (let i = 0; i < 80; i++) for (let j = 0; j < 4; j++) pb(`sat|${mo}|${sat[j]}`, 'X'.repeat(30) + i); assert.ok(props.LINE_PEND.length <= 8100 && JSON.parse(props.LINE_PEND)['X'.repeat(30) + 79].a.length === 4); delete props.LINE_PEND;
  // 自訂調查：打問題＋選項 → 確認 → 卡片；群組按了不回，改答案以最後一次為準
  assert.ok(/直接打要問的事/.test(reply(pb('do|newpoll', 'G0')))); let q = JSON.stringify(hook([text('便當要哪一種？\n1. 葷\n2. 素\n・不用', g('G0'))])[0].body); assert.ok(/・葷/.test(q) && !store['line/polls']);
  r = pb(q.match(/draft\|\w+\|poll/)[0], 'G0'); const P = store['line/polls'].items[0]; assert.deepStrictEqual([P.q, P.o, P.bi], ['便當要哪一種？', ['葷', '素', '不用'], 'p0']); assert.strictEqual(r.length, 1);
  n = 0; for (let i = 0; i < N; i++) n += pb(`poll|${P.id}|${i % 3}`, 'G' + i).length; n += pb(`poll|${P.id}|1`, 'G0').length; assert.strictEqual(n, 0);
  assert.strictEqual(store['line/polls'].items[0].a.p0, 1); assert.ok(/你選了：素/.test(JSON.stringify(pb(`poll|${P.id}|show`, 'G0', dmx('G0'))[0].body))); assert.ok(/✓/.test(reply(pb(`poll|${P.id}|2`, 'G0', dmx('G0')))));
  // 沒寫選項 → 參加／不參加／未定；病歷號擋下
  pb('do|newpoll', 'G1', dmx('G1')); q = JSON.stringify(hook([text('週五聚餐', dmx('G1'))])[0].body); assert.ok(/・不參加/.test(q)); assert.ok(/到群組|在群組/.test(reply(pb(q.match(/draft\|\w+\|poll/)[0], 'G1', dmx('G1')))));
  assert.ok(/還沒回答的調查/.test(reply(pb('do|mine', 'G2', dmx('G2')))));
  pb('do|newpoll', 'G1', dmx('G1')); q = JSON.stringify(hook([text('床號 12345678 誰去', dmx('G1'))])[0].body); assert.ok(/病歷號/.test(reply(pb(q.match(/draft\|\w+\|poll/)[0], 'G1', dmx('G1'))))); assert.strictEqual(store['line/polls'].items.length, 2);
  // 看結果：網址簽章對才給；內容跟實際答案一樣
  const get = (k, s) => JSON.parse(ctx.doGet({ parameter: { action: 'linesv', k, s } }).t);
  const link = j => { const u = new URL(j.match(/https:[^"]*survey\.html[^"]*/)[0]); return [u.searchParams.get('k'), u.searchParams.get('s')]; };
  let L = link(JSON.stringify(pb(`poll|${P.id}|show`, 'G0')[0].body)), v = get(...L); assert.ok(v.ok && /葷 3：/.test(v.value) && /素 3：/.test(v.value) && /不用 4：測試甲0/.test(v.value) && /還沒回覆 1：趙主治/.test(v.value), JSON.stringify(v));
  assert.ok(!get(L[0], 'x').ok && !get('sat:' + mo, L[1]).ok && !get('', '').ok); L = link(JSON.stringify(pb('do|att', 'G0')[0].body)); assert.ok(/未定 10/.test(get(...L).value)); L = link(JSON.stringify(pb('do|sat', 'G0')[0].body)); assert.ok(/星期六無法出勤/.test(get(...L).value));
  // 網站「調查結果」：三種都有，文字跟 LINE 看結果一樣；結束的標記起來
  store['calendar/events'].events.push({ id: 'old', title: '上週演講', cat: 'sem', date: addD(-7) }, { id: 'old2', title: '沒人回的', cat: 'sem', date: addD(-7) }); store['calendar/events'].att['e:old@' + addD(-7)] = { p1: 'y' };
  Object.keys(cache).filter(k => /^ln/.test(k)).forEach(k => delete cache[k]);
  const all = () => vm.runInContext('LINE_MEM=null;lineSvAll_()', ctx).items; let A = all(); assert.deepStrictEqual([...A.map(x => x.kind + (x.end ? '-' : ''))], ['att', 'att-', 'sat', 'poll', 'poll'], JSON.stringify(A));
  { const x = A.find(y => y.k === 'poll:' + P.id), flat = t => t.split('\n').map(y => y.trim()).filter(Boolean).join('\n'); assert.strictEqual(x.t + '\n' + x.text, flat(v.value)); assert.ok(/未定 10/.test(A[0].text) && /參加 1：測試甲1/.test(A[1].text)); }
  // 只有發起人能結束；結束後按了會說
  assert.ok(/只有發調查的人/.test(reply(pb(`poll|${P.id}|end`, 'G1')))); assert.ok(/已結束/.test(reply(pb(`poll|${P.id}|end`, 'G0')))); assert.ok(/已經結束/.test(reply(pb(`poll|${P.id}|0`, 'G3')))); assert.strictEqual(pb(`poll|${P.id}|0`, 'G4').length, 0);
  assert.strictEqual(all().find(x => x.k === 'poll:' + P.id).end, 1);
}
console.log('✓ 通過');
