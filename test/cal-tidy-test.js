// 測試 Code.gs 的讀完很久的上傳檔案：清單收起來（calOld_）、原檔移到垃圾桶（calTidy_）。全部是假資料，不連網。
// 用法：node test/cal-tidy-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = { GEMINI_KEY: 'dummy' }, trashed = [], patched = [];
const day = 864e5, now = Date.now(), iso = t => new Date(t).toISOString().slice(0, 10);
const parents = { f1: 'INBOX', f2: 'MTG', f3: 'INBOX', f4: 'INBOX' };
const ctx = {
  console: { log: () => {} }, JSON, Date,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  ScriptApp: { getOAuthToken: () => 'tok' },
  DriveApp: { getFileById: id => ({ getParents: () => { let d = false; return { hasNext: () => !d, next: () => { d = true; return { getId: () => parents[id] }; } }; }, setTrashed: v => { if (v) trashed.push(id); } }) },
  UrlFetchApp: { fetch: (url, o) => { patched.push({ url, o }); return { getResponseCode: () => 200, getContentText: () => '{}' }; } },
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + '\nthis.T={calOld_,calLastDay_,calTidy_,calTrashable_};this.setCal=(r,w)=>{calRead_=r;calWrite_=w;inboxFolder_=()=>"INBOX"};', ctx);
const T = ctx.T;
const old = now - 40 * day, past = iso(now - 60 * day), future = iso(now + 10 * day);
const R = {
  'f:f1|1': { ts: old, v: 5, src: 'Drive：舊人力表.pdf', file: { id: 'f1', name: '舊人力表.pdf' }, items: [{ d: past }], duty: { year: 2026, month: 1 } },   // 收件匣、讀成功、日期都過了 → 垃圾桶
  'f:f2|1': { ts: old, v: 5, src: 'Drive：晨會開會行程.pdf', file: { id: 'f2', name: '晨會開會行程.pdf' }, items: [{ d: past }] },  // 晨會資料夾：不動
  'f:f3|1': { ts: old, v: 0, tries: 3, err: '值班沒讀到', src: 'Drive：讀一半.pdf', file: { id: 'f3' }, items: [{ d: past }] },     // 部分沒讀到：不動
  'f:f4|1': { ts: old, v: 5, src: 'Drive：明年行程.pdf', file: { id: 'f4' }, items: [{ d: past }, { d: future }] },                 // 還有未來的會議：先留著
  'u:a1': { ts: old, v: 4, src: '上傳：研討會.png', file: { id: 'a1', own: 1 }, items: [{ d: past }] },                               // 會議附件、會議已過 → 垃圾桶
  'u:a2': { ts: now - 5 * day, v: 4, src: '上傳：新的.png', file: { id: 'a2', own: 1 }, items: [{ d: past }] },                      // 才 5 天：不動
  'u:b1': { ts: old, v: 4, src: '上傳：班表.pdf', items: [], duty: { year: 2026, month: 1 } },                                         // 班表不存檔：只收起來
};
const writes = {};
ctx.setCal(() => JSON.parse(JSON.stringify(R)), (k, o) => { writes[k] = o; });

// 清單收起來：讀成功且超過 30 天
assert.ok(T.calOld_('f:f1|1', R['f:f1|1'], now));
assert.ok(!T.calOld_('f:f3|1', R['f:f3|1'], now), '部分沒讀到的不收');
assert.ok(!T.calOld_('u:a2', R['u:a2'], now), '30 天內的不收');
assert.ok(T.calOld_('u:b1', R['u:b1'], now));
assert.ok(!T.calOld_('f:x|1', { ts: old, v: 4, items: [] }, now), 'Drive 檔沒有兩次都成功的不收');
assert.ok(!T.calOld_('conf', { ts: old }, now));
assert.strictEqual(T.calLastDay_({ items: [{ d: '2026-03-02', end: '2026-03-05' }], duty: { year: 2026, month: 2 }, leaves: [{ from: '2026-01-01', to: '2026-01-03', subs: [{ from: '2026-01-02', to: '2026-03-04' }] }] }), '2026-03-05');
assert.strictEqual(T.calLastDay_({ duty: { year: 2026, month: 2 } }), '2026-02-28');

// 原檔移到垃圾桶
const n = T.calTidy_(true);
assert.deepStrictEqual(trashed, ['f1'], '只清收件匣裡讀成功、日期都過了的：' + trashed);
assert.strictEqual(patched.length, 1);
assert.ok(/files\/a1$/.test(patched[0].url) && patched[0].o.method === 'patch' && JSON.parse(patched[0].o.payload).trashed === true, '附件移到垃圾桶（不是永久刪除）');
assert.strictEqual(n, 2);
assert.ok(writes['f:f1|1'].file === null && writes['f:f1|1'].gone && writes['f:f1|1'].ts === old, '拿掉檔案連結，保留讀到的資料與時間（班表新舊順序不變）');
assert.deepStrictEqual(writes['f:f1|1'].duty, R['f:f1|1'].duty);
assert.strictEqual(writes['f:f2|1'].tidy, 'skip', '晨會資料夾的檔案記下不再檢查');
assert.ok(!writes['f:f3|1'] && !writes['f:f4|1'] && !writes['u:a2'] && !writes['u:b1']);
// 一天只做一次
trashed.length = 0;
assert.strictEqual(T.calTidy_(), 0);
assert.strictEqual(trashed.length, 0);
console.log('✓ 讀完超過 30 天的上傳檔案：清單收起來，原檔移到垃圾桶（失敗、部分沒讀到、晨會資料夾、還有未來會議的不動）');
