// 測試 A+ 交班小幫手的背景程式（aplus-ext/background.js）：定時排程、時間到叫 A+ 分頁自動整理、
// 磁碟上有新版時自己重新載入（有待確認的建議就先不更新）。用假的 chrome API，不連網、沒有病人資料。
// 用法：node test/aplus-bg-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const EXT = path.join(__dirname, '..', 'aplus-ext');

function boot(opt) {
  const L = {}, on = n => ({ addListener: f => { (L[n] = L[n] || []).push(f); } });
  const st = Object.assign({}, opt.storage || {}), alarms = {}, log = { notes: [], sent: [], sentMsg: [], posts: [], reloaded: 0, tabReload: [], active: [] };
  const tabs = opt.tabs || [];
  const chrome = {
    runtime: {
      onMessage: on('msg'), onInstalled: on('inst'), onStartup: on('start'), lastError: null,
      getURL: f => 'ext://' + f, getManifest: () => ({ version: opt.version || '0.2.0' }), reload: () => { log.reloaded++; }
    },
    storage: {
      local: {
        get: (k, cb) => { const v = {}; [].concat(k).forEach(x => { v[x] = st[x]; }); if (cb) cb(v); return Promise.resolve(v); },
        set: o => { Object.assign(st, o); (L.chg || []).forEach(f => f(Object.fromEntries(Object.keys(o).map(k => [k, { newValue: o[k] }])), 'local')); return Promise.resolve(); },
        remove: k => { delete st[k]; return Promise.resolve(); }
      },
      onChanged: on('chg')
    },
    alarms: {
      getAll: async () => Object.values(alarms), clear: async n => { delete alarms[n]; },
      create: (n, o) => { alarms[n] = Object.assign({ name: n, scheduledTime: o.when || Date.now() + (o.delayInMinutes || 0) * 6e4 }, o); },
      onAlarm: on('alarm')
    },
    tabs: {
      query: async q => tabs.filter(t => q.url.some(p => t.url.startsWith(p.replace('*', '')))),
      update: async (id, o) => { log.active.push(id); }, reload: id => log.tabReload.push(id),
      sendMessage: (id, m, cb) => { log.sent.push(m.type); log.sentMsg.push(m); setTimeout(() => cb(opt.reply ? opt.reply(m) : undefined), 0); }
    },
    windows: { get: async () => ({ state: 'minimized' }), update: async () => {} },
    notifications: { create: (id, o) => log.notes.push(o.title + '｜' + o.message), onClicked: on('nclick') }
  };
  const ctx = {
    chrome, console, Date, Promise, setTimeout, JSON, URL,
    fetch: async (u, o) => {
      if (String(u).startsWith('ext://')) return { json: async () => ({ version: opt.disk || '0.2.0' }) };
      const body = JSON.parse(o.body); log.posts.push(body);
      const v = opt.gs ? opt.gs(body) : { ok: true, value: {} };
      return { text: async () => (typeof v === 'string' ? v : JSON.stringify(v)) };
    },
    importScripts: f => vm.runInContext(fs.readFileSync(path.join(EXT, f), 'utf8'), ctx)
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(EXT, 'background.js'), 'utf8'), ctx);
  return { L, st, alarms, log, fire: async a => { for (const f of L.alarm) await f(a); await tick(); },
    setSched: async v => { await chrome.storage.local.set({ sched: v }); await tick(); } };
}
const tick = () => new Promise(r => setTimeout(r, 20));
const AP = { id: 7, windowId: 1, url: 'https://intranet.chimei.org.tw/hasWeb/%E5%B7%A1%E6%88%BF%E5%A4%A7%E8%81%AF%E7%9B%9F.html' };
const OTHER = { id: 8, windowId: 1, url: 'https://intranet.chimei.org.tw/hasWeb/other.html' };

(async () => {
  // 安裝：沒設定定時 → 只有自我檢查的 alarm
  let b = boot({});
  for (const f of b.L.inst) await f(); await tick();
  assert.deepStrictEqual(Object.keys(b.alarms).sort(), ['poll', 'selfcheck']);
  assert.strictEqual(b.alarms.poll.periodInMinutes, 1, '每分鐘問一次有沒有手機遙控');
  // 面板存了設定 → 每個時間一個每天的 alarm
  b = boot({ tabs: [AP, OTHER], reply: m => m.type === 'autorun' ? { ok: true } : { busy: false } });
  for (const f of b.L.inst) await f(); await tick();
  await b.setSched({ on: true, times: '06:30, 13:00' });
  assert.deepStrictEqual(Object.keys(b.alarms).sort(), ['poll', 'run:06:30', 'run:13:00', 'selfcheck']);
  assert.strictEqual(b.alarms['run:06:30'].periodInMinutes, 1440);
  // 時間到：切到 A+ 分頁（不是別的 hasWeb 頁面）並叫它自動整理
  await b.fire({ name: 'run:06:30', scheduledTime: Date.now() });
  assert.deepStrictEqual(b.log.active, [7]);
  assert.deepStrictEqual(b.log.sent, ['autorun']);
  // 電腦睡著錯過 3 小時 → 不補跑
  b.log.sent.length = 0;
  await b.fire({ name: 'run:06:30', scheduledTime: Date.now() - 3 * 3600e3 });
  assert.deepStrictEqual(b.log.sent, []);
  // 關掉定時 → run alarm 清掉
  await b.setSched({ on: false, times: '06:30' });
  assert.deepStrictEqual(Object.keys(b.alarms).sort(), ['poll', 'selfcheck']);

  // 沒有 A+ 分頁 → 通知
  b = boot({ tabs: [OTHER] });
  await b.fire({ name: 'run:06:30', scheduledTime: Date.now() });
  assert.ok(/找不到開著的 A\+巡房大聯盟分頁/.test(b.log.notes[0]));
  // 頁面沒回應 → 通知
  b = boot({ tabs: [AP] });
  await b.fire({ name: 'run:06:30', scheduledTime: Date.now() });
  assert.ok(/沒有回應/.test(b.log.notes[0]));

  // 手機遙控：沒登入 → 不問
  const AUTH = { auth: { token: 'tk', exp: Date.now() + 864e5 } };
  b = boot({ tabs: [AP] });
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  assert.strictEqual(b.log.posts.length, 0);
  // 有登入、沒有指令 → 只回報還開著（apoll 帶版本）
  b = boot({ tabs: [AP], storage: AUTH, version: '0.2.4', gs: () => ({ ok: true, value: { cmd: null } }) });
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  assert.deepStrictEqual(b.log.posts.map(x => x.op + ':' + x.sess + ':' + x.ver), ['apoll:tk:0.2.4']);
  assert.deepStrictEqual(b.log.sent, []);
  // 用自己的交班單（mine）→ 不接手機遙控（遙控只給黃部長交班單）
  b = boot({ tabs: [AP], storage: Object.assign({}, AUTH, { mine: true }), gs: () => ({ ok: true, value: { cmd: { id: 9 } } }) });
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  assert.deepStrictEqual(b.log.posts, [], '自己的交班單不問遙控指令'); assert.deepStrictEqual(b.log.sent, []);
  // 有新指令 → 叫 A+ 分頁跑（帶指令編號）；同一個指令不跑第二次
  b = boot({ tabs: [AP], storage: AUTH, reply: m => ({ ok: true }), gs: x => ({ ok: true, value: x.op === 'apoll' ? { cmd: { id: 111, by: '測試' } } : {} }) });
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(b.log.sentMsg)), [{ type: 'autorun', cmd: 111 }]);
  assert.strictEqual(b.st.lastCmd, 111);
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  assert.strictEqual(b.log.sentMsg.length, 1, '同一個指令只跑一次');
  // 有指令但 A+ 分頁沒開 → 通知、回報失敗給網站
  b = boot({ tabs: [OTHER], storage: AUTH, gs: x => ({ ok: true, value: x.op === 'apoll' ? { cmd: { id: 222 } } : {} }) });
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  const er = b.log.posts.find(x => x.op === 'astat');
  assert.ok(er && er.id === 222 && er.st === 'err' && /找不到開著的 A\+巡房大聯盟分頁/.test(er.msg));
  // 面板說上一輪還在跑 → 回報失敗
  b = boot({ tabs: [AP], storage: AUTH, reply: () => ({ ok: false, err: '上一輪還在跑' }), gs: x => ({ ok: true, value: x.op === 'apoll' ? { cmd: { id: 333 } } : {} }) });
  await b.fire({ name: 'poll', scheduledTime: Date.now() });
  assert.strictEqual(b.log.posts.find(x => x.op === 'astat').msg, '上一輪還在跑');
  // 定時整理（沒有指令編號）不回報網站
  b = boot({ tabs: [OTHER], storage: AUTH });
  await b.fire({ name: 'run:06:30', scheduledTime: Date.now() });
  assert.ok(!b.log.posts.some(x => x.op === 'astat'));

  // 自我更新：版本一樣 → 不動
  b = boot({ tabs: [AP], disk: '0.2.0' });
  await b.fire({ name: 'selfcheck', scheduledTime: Date.now() });
  assert.strictEqual(b.log.reloaded, 0);
  // 磁碟有新版，但面板有待確認的建議 → 先不更新
  b = boot({ tabs: [AP], disk: '0.3.0', reply: () => ({ busy: true }) });
  await b.fire({ name: 'selfcheck', scheduledTime: Date.now() });
  assert.strictEqual(b.log.reloaded, 0);
  // 不忙 → 記下要重新整理分頁，然後重新載入外掛
  b = boot({ tabs: [AP], disk: '0.3.0', reply: () => ({ busy: false }) });
  await b.fire({ name: 'selfcheck', scheduledTime: Date.now() });
  assert.strictEqual(b.log.reloaded, 1);
  assert.strictEqual(b.st.reloadTabs, '0.2.0→0.3.0');
  // 重新載入後的新背景程式：重新整理 A+ 分頁、通知已更新
  b = boot({ tabs: [AP, OTHER], version: '0.3.0', storage: { reloadTabs: '0.2.0→0.3.0' } });
  await tick();
  assert.deepStrictEqual(b.log.tabReload, [7]);
  assert.ok(/已更新到 v0\.3\.0/.test(b.log.notes[0]));
  assert.strictEqual(b.st.reloadTabs, undefined);

  console.log('aplus 背景程式測試通過');
})().catch(e => { console.error(e); process.exit(1); });
