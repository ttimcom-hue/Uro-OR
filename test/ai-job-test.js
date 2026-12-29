// 測試「🔁 AI 功能斷線拿回結果」：Code.gs 的 jobKeep_／jobGet_ 與 site.js 的 fetch 包裝。全部假資料、不連網。
// 用法：node test/ai-job-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const cache = {};
const TO = t => ({ t, setMimeType() { return this; }, getContent() { return t; } });
const ctx = {
  console, JSON,
  PropertiesService: { getScriptProperties: () => ({ getProperty: () => null, setProperty() {}, deleteProperty() {}, getProperties: () => ({}) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; },
    putAll: o => Object.keys(o).forEach(k => { if (Buffer.byteLength(o[k]) > 100 * 1024) throw new Error('Argument too large'); cache[k] = o[k]; }), getAll: ks => Object.fromEntries(ks.filter(k => k in cache).map(k => [k, cache[k]])) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: TO, MimeType: { JSON: 'json' } },
  Session: { getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
  Utilities: { getUuid: () => String(Math.random()) }
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + `
meetingText_=b=>({events:[{title:'晨會',d:'2026-12-30'}]});hoApi_=b=>({rows:['假病人']});meetingCal=()=>'CAL';
this.T={doPost,doGet};`, ctx);
const T = ctx.T, post = b => JSON.parse(T.doPost({ postData: { contents: JSON.stringify(b) } }).t), get = p => JSON.parse(T.doGet({ parameter: p }).t);
let n = 0;
// 伺服器：帶 job 的 AI 回應暫存，之後拿得回來；沒有就 pending；代號格式不對拒絕
const job = 'abcdefghij0123456789wxyz';
assert.deepStrictEqual(get({ action: 'job', id: job }), { ok: false, err: 'pending' }); n++;
const r = post({ action: 'meetingText', text: 'x', job });
assert.ok(r.ok); assert.deepStrictEqual(get({ action: 'job', id: job }), r); n++;
assert.deepStrictEqual(get({ action: 'job', id: '../x' }), { ok: false, err: 'job' }); n++;
// 交班（病人資料）不暫存
post({ action: 'ho', job: 'hohohohohohohohohohohoho' });
assert.strictEqual(cache['job:hohohohohohohohohohohoho'], undefined); n++;
// GET 的 AI 動作（meetingCal）也暫存
const g = T.doGet({ parameter: { action: 'meetingCal', sess: '', job: 'getgetgetgetgetgetgetget' } });
assert.strictEqual(cache['job:getgetgetgetgetgetgetget'], '#1'); assert.strictEqual(cache['job:getgetgetgetgetgetgetget:0'], g.t); n++;
// 很大的回應（上傳班表會帶整份行事曆，中文超過 100 KB）：分格存，拿回來一字不差
ctx.meetingText_ = () => ({ cal: { items: Array.from({ length: 3000 }, (_, i) => ({ title: '泌尿科晨會讀書報告' + i, who: '王甲甲、李乙乙' })) } });
const big = 'bigbigbigbigbigbigbigbig', R2 = post({ action: 'meetingText', text: 'x', job: big });
assert.ok(Buffer.byteLength(JSON.stringify(R2)) > 150 * 1024); assert.deepStrictEqual(get({ action: 'job', id: big }), R2); n++;
// 有一格被清掉：回 job（網頁停止等待），不會拼出壞掉的結果
delete cache['job:' + big + ':1']; assert.deepStrictEqual(get({ action: 'job', id: big }), { ok: false, err: 'job' }); n++;

// 網頁：site.js 包住 fetch
(async () => {
  const URL = 'https://script.google.com/macros/s/AKfyTEST/exec', calls = [];
  let mode = 'ok', jobsLeft = 0;
  const fakeFetch = async (u, o) => {
    calls.push({ u, o });
    if (/action=job/.test(u)) { if (jobsLeft-- > 0) return resp({ ok: false, err: 'pending' }); return resp({ ok: true, value: 'RECOVERED' }); }
    if (mode === 'drop') throw new TypeError('Failed to fetch');
    return resp({ ok: true, value: 'DIRECT' });
  };
  const resp = j => ({ ok: true, json: async () => j, clone() { return this; } });
  const win = { fetch: fakeFetch, toast() {}, location: { origin: 'https://x', pathname: '/Uro-OR/hub.html', hash: '', search: '', protocol: 'https:' } };
  const sctx = { window: win, console, setTimeout, Math, Date, JSON, Promise, Error, TypeError, encodeURIComponent, decodeURIComponent, Object, String };
  sctx.self = win;
  const src = fs.readFileSync(path.join(__dirname, '..', 'site.js'), 'utf8');
  const s = src.indexOf('/* 🔁 AI 功能斷線'), e = src.indexOf('window.toast=function');
  assert.ok(s > 0 && e > s, '找不到 site.js 的 aiJob 區塊');
  vm.createContext(sctx);
  vm.runInContext('const SITE=window.SITE={};' + src.slice(s, e) + ';window.SITE.aiJob.wait=1;', sctx);
  const f = win.fetch;
  const P = b => ({ method: 'POST', body: JSON.stringify(b) });
  // 一般動作不加 job
  await f(URL, P({ action: 'set', key: 'a', token: 't' }));
  assert.ok(!JSON.parse(calls.pop().o.body).job); n++;
  // AI 動作加 job，沒斷線直接回
  let x = await (await f(URL, P({ action: 'meetingText', token: 't' }))).json();
  assert.strictEqual(x.value, 'DIRECT'); assert.ok(/^[a-z0-9]{24}$/.test(JSON.parse(calls.pop().o.body).job)); n++;
  // 斷線：等 pending 兩次後拿回結果
  mode = 'drop'; jobsLeft = 2; calls.length = 0;
  x = await (await f(URL, P({ action: 'study.explain', token: 't k' }))).json();
  assert.strictEqual(x.value, 'RECOVERED'); assert.strictEqual(calls.filter(c => /action=job/.test(c.u)).length, 3);
  assert.ok(calls[1].u.includes('token=t%20k')); n++;
  // 一直拿不到：給看得懂的錯誤
  win.SITE.aiJob.max = 20; jobsLeft = 1e9;
  await assert.rejects(f(URL, P({ action: 'ask', token: 't' })), /連線中斷/); n++;
  // GET 的 AI 動作
  mode = 'drop'; jobsLeft = 0; win.SITE.aiJob.max = 42e4; calls.length = 0;
  x = await (await f(URL + '?action=meetingCal&token=t&sess=s')).json();
  assert.strictEqual(x.value, 'RECOVERED'); assert.ok(/&job=[a-z0-9]{24}$/.test(calls[0].u)); n++;
  // 非 Apps Script 網址、交班斷線照原樣丟錯
  await assert.rejects(f('https://example.com/x', P({ action: 'ask' })), /Failed to fetch/); n++;
  await assert.rejects(f(URL, P({ action: 'ho' })), /Failed to fetch/); n++;
  console.log('ai-job-test：' + n + ' 項通過');
})().catch(e => { console.error(e); process.exit(1); });
