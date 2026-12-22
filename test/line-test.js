// 測試 LINE 機器人（Line.gs）：模擬 LINE webhook 事件，檢查回覆內容與寫入的資料。全部是假資料，不連網。
// 用法：node test/line-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = { LINE_TOKEN: 'dummy', LINE_HOOK: 'secret123', GEMINI_KEY: 'dummy' }, cache = {}, sent = [], store = {};
const today = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
const addD = n => new Date(Date.parse(today) + n * 864e5).toISOString().slice(0, 10);
let uu = 0;
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; } }) },
  HtmlService: { createHtmlOutput: t => ({ t, html: 1 }) }, ScriptApp: { getService: () => ({ getUrl: () => 'https://script.google.com/macros/s/X/exec' }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t }), MimeType: { JSON: 'json' } },
  Utilities: { formatDate: (d, tz, f) => new Date(d.getTime() + 8 * 3600e3).toISOString().slice(0, 10), base64Encode: () => 'B64', getUuid: () => 'aaaaaaaa-bbbb-4ccc-8ddd-' + String(++uu).padStart(12, '0') },
  UrlFetchApp: { fetch: (url, o) => {
    if (/api-data\.line\.me/.test(url)) return { getResponseCode: () => 200, getBlob: () => ({ getContentType: () => 'image/jpeg', getBytes: () => [1, 2, 3] }) };
    if (/profile\//.test(url)) return { getResponseCode: () => 200, getContentText: () => '{"displayName":"小明LINE"}' };
    if (ctx.line && (/oauth2|bot\/info|channel\/webhook/.test(url))) return ctx.line(url, o);
    sent.push({ url, body: JSON.parse(o.payload), auth: o.headers.Authorization }); return { getResponseCode: () => 200, getContentText: () => '{}' }; } },
};
vm.createContext(ctx);
const src = ['Code.gs', 'Line.gs', 'Study.gs'].map(f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8')).join('\n');
vm.runInContext(src + `
dataGet_=k=>this.store[k]?JSON.stringify(this.store[k]):'';
dataSet_=(k,v)=>{this.store[k]=JSON.parse(v)};
meetingCalRead=()=>this.mc; meetingRead=()=>({weeks:[]});
calDocRun_=(doc,name)=>this.ai; attSave_=()=>({id:'f1',own:1}); calWrite_=(k,o)=>{this.cal[k]=o};
studySS_=()=>this.studySS; studyUserKeys_=()=>Object.keys(this.store).filter(k=>k.indexOf('user/')===0);
approved_=e=>String(e).slice(-12)==='@example.com';
admin_=e=>e==='boss@example.com'; authOn=()=>this.auth!==false; sessEmail_=t=>({b:'boss@example.com',r:'r1@example.com'})[t]||'';
this.T={lineHook_,doPost,lineTok_,studyLineDaily,studyLineWeekly,studyDailyText_,studyWeekText_};`, Object.assign(ctx, { store, cal: {} }));
store['common/people'] = { people: [{ id: 'r1', n: '小明', full: '王小明', role: 'R', on: true }, { id: 'r2', n: '大華', full: '李大華', role: 'R', on: true }] };
store['calendar/events'] = { events: [{ id: 'x1', title: '某主任蒞臨演講', cat: 'sem', date: addD(3), time: '18:30', place: '554', aud: 'all' }, { id: 'x2', title: '科部晨會', cat: 'mtg', date: addD(2) }], att: {} };
store['config/main'] = { cfg: { res: [{ id: 'r1', n: '小明' }], duty: { [today]: ['r1:sec'] }, leaves: [], vsLeaves: [] } };
ctx.mc = { items: [], leaves: [{ name: '李大華', from: today, to: today, reason: '年休', subs: [{ from: today, to: today, name: '王小明' }] }],
  duty: { [today.slice(0, 7)]: { er: { [today.slice(8)]: { er1: '王小明', er2: '李大華', vs: '趙主治', tot: '' } }, eswl: {}, ward: {} } } };
const hook = (events, secret) => { sent.length = 0; ctx.T.lineHook_({ parameter: { line: secret || 'secret123' }, postData: { contents: JSON.stringify({ events }) } }); return sent; };
const text = (t, o) => ({ type: 'message', replyToken: 'rt', source: o || { type: 'group', groupId: 'g1', userId: 'U1' }, message: { type: 'text', text: t } });
const reply = s => s.map(x => (x.body.messages || []).map(m => m.text || m.altText).join('\n')).join('\n');

// 秘密參數錯誤：不處理
assert.strictEqual(hook([text('說明')], 'wrong').length, 0);
// 群組裡的一般聊天：不回應、不存
assert.strictEqual(hook([text('今天午餐吃什麼')]).length, 0);
assert.ok(/出席/.test(reply(hook([text('說明')]))));
// 還沒綁定按出席 → 提醒先綁定＋卡片
let r = hook([text('出席')]);
assert.ok(/我是/.test(reply(r)));
assert.strictEqual(r[0].body.messages[1].type, 'flex');
assert.strictEqual(r[0].body.messages[1].contents.contents.length, 1);   // 只有 Seminar，晨會不列
// 綁定（全名、簡稱都可以）
assert.ok(/已綁定：王小明/.test(reply(hook([text('我是 王小明醫師')]))));
assert.strictEqual(JSON.parse(props.LINE_USERS).U1, 'r1');
assert.ok(/找不到/.test(reply(hook([text('我是 陌生人', { type: 'user', userId: 'U9' })]))));
// 按「參加」→ 寫進行事曆出席
const key = 'e:x1@' + addD(3);
assert.ok(/參加/.test(reply(hook([{ type: 'postback', replyToken: 'rt', source: { type: 'group', groupId: 'g1', userId: 'U1' }, postback: { data: 'att|' + key + '|y' } }]))));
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
  let endpoint = '', active = false, goodSec = SEC, putCode = 200, testMode = 'ok';
  const res = (c, j) => ({ getResponseCode: () => c, getContentText: () => JSON.stringify(j) });
  ctx.line = (url, o) => {
    calls.push(url);
    if (/oauth2\/v3\/token/.test(url)) return o.payload.client_secret === goodSec && o.payload.client_id === '2001234567' ? res(200, { access_token: TOK, expires_in: 900 }) : res(400, { error: 'invalid_client' });
    if (!/^Bearer (STATELESS-TOKEN-1|L{80})$/.test(o.headers.Authorization)) return res(401, {});
    if (/bot\/info/.test(url)) return res(200, { displayName: '泌尿科小幫手', basicId: '@123abcde', userId: 'Ubot' });
    if (/webhook\/test/.test(url)) { if (testMode !== 'dead') ctx.T.lineHook_({ parameter: { line: endpoint.split('?line=')[1] }, postData: { contents: '{"destination":"x","events":[]}' } }); return res(200, testMode === 'ok' ? { success: true, statusCode: 200 } : { success: false, statusCode: testMode === '302' ? 302 : 500, reason: 'ERROR_STATUS_CODE' }); }
    if (o.method === 'put') { if (putCode < 300) endpoint = JSON.parse(o.payload).endpoint; return res(putCode, {}); }
    return endpoint ? res(200, { endpoint, active }) : res(404, {});
  };
  const post = (action, o, sess) => JSON.parse(ctx.T.doPost({ parameter: {}, postData: { contents: JSON.stringify(Object.assign({ action, sess: sess === undefined ? 'b' : sess }, o)) } }).t);
  vm.runInContext("out=o=>({t:JSON.stringify(o)})", ctx);
  ['LINE_TOKEN', 'LINE_HOOK', 'LINE_CID', 'LINE_SECRET'].forEach(k => delete props[k]);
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
  r = hook([text('說明', dm)], h); assert.ok(/出席/.test(reply(r)) && r[0].auth === 'Bearer ' + TOK);
  hook([text('值班', dm)], h); assert.strictEqual(calls.filter(u => /oauth2/.test(u)).length, 0);
  v = post('line.state').value; assert.ok(v.msg && v.msg.t && v.reply.v === 200 && !JSON.stringify(v).includes('說明'));
  assert.strictEqual(ctx.T.lineHook_({ parameter: { line: h }, postData: { contents: '{}' } }).html, 1);   // HtmlService：不會 302
  // 重存一次：換新的秘密字串，舊網址失效
  assert.ok(post('line.save', { id: '2001234567', secret: SEC }).ok); assert.notStrictEqual(props.LINE_HOOK, h); assert.strictEqual(hook([text('說明')], h).length, 0);
  // 改用長期 token：清掉 ID＋secret
  assert.ok(post('line.save', { token: 'L'.repeat(80) }).ok); assert.ok(props.LINE_TOKEN && !props.LINE_SECRET && !props.LINE_CID); assert.strictEqual(ctx.T.lineTok_(), 'L'.repeat(80));
  // 停用
  assert.strictEqual(post('line.off').value.set, false); assert.ok(!props.LINE_TOKEN && !props.LINE_HOOK);
}
console.log('✓ 通過');
