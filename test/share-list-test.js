// 交班單共用名單（Code.gs 的 shareList_）：Drive 暫時出錯不能把大家當成沒權限（會被登出）。假資料、不連網。
// 用法：node test/share-list-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = { AUTH_EXTRA: 'extra@example.com' }, cache = {}, ttl = {}; let fail = false, now = 1e12, viewers = ['v@example.com'];
const u = e => ({ getEmail: () => e });
class D extends Date { static now() { return now; } }
const ctx = { console: { log() {} }, Date: D,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v, t) => { cache[k] = v; ttl[k] = t; } }) },
  DriveApp: { getFileById: () => { if (fail) throw new Error('Service error: Drive'); return { getOwner: () => u('o@example.com'), getEditors: () => [u('e@example.com')], getViewers: () => viewers.map(u) }; } } };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + ";hoMainId_=()=>'DOC';this.T={approved_,admin_};", ctx);
const { approved_, admin_ } = ctx.T, flush = () => { delete cache.allow2; };
// 一開始就讀不到、沒有上次的名單：說暫時讀不到，不是 auth，也不快取
fail = true; assert.throws(() => approved_('v@example.com'), e => /暫時讀不到/.test(e.message) && e.message !== 'auth'); assert.ok(!cache.allow2);
fail = false; assert.ok(approved_('v@example.com') && approved_('extra@example.com') && admin_('e@example.com')); assert.ok(!admin_('v@example.com')); assert.strictEqual(ttl.allow2, 600);
// Drive 出錯：沿用上次的，1 分鐘後重試；沒權限的還是沒權限
flush(); fail = true; assert.ok(approved_('v@example.com')); assert.ok(!approved_('x@example.com')); assert.strictEqual(ttl.allow2, 60);
// 上次的名單超過 24 小時就不用
flush(); now += 864e5 + 1; assert.throws(() => approved_('v@example.com'), /暫時讀不到/);
// 恢復後：被移出共用的人立刻沒權限
fail = false; viewers = []; assert.ok(!approved_('v@example.com'));
console.log('共用名單測試通過');
