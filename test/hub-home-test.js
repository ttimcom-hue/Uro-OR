// 科務入口首頁整頁測試：每個網站只出現一次、分頁列不重複列網站；休假與代理合成一行；公告、規定、會議、上傳在同一張卡；
// 展開的捷徑重畫後還開著。假資料、不連網。用法：node test/hub-home-test.js
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, db, errs }) => {
  const now = Date.now(), D = n => { const d = new Date(now + n * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') };
  db['common/people'] = { ts: 5, people: [['a', '測甲', '王測甲', 'R'], ['b', '測乙', '李測乙', 'R'], ['v', '主治一', '主治一', 'VS']].map(([id, n, full, role]) => ({ id, n, full, role, lv: role === 'R' ? 'R3' : '主治醫師', on: true })) };
  db['config/main'] = { ts: 1, cfg: { res: [{ id: 'a', n: '測甲', lv: 'R3', on: true }, { id: 'b', n: '測乙', lv: 'R3', on: true }], sur: [], duty: { [D(0)]: ['b:sec'] }, leaves: [{ r: 'a', from: D(0), to: D(0), type: '年休', half: 'all' }], vsLeaves: [{ s: '主治一', from: D(0), to: D(0) }] } };
  db['meeting/cal'] = { ts: 1, items: [], leaves: [{ name: '王測甲', from: D(0), to: D(1), reason: '年休', subs: [{ from: D(0), to: D(1), name: '李測乙' }] }, { name: '外科某', from: D(0), to: D(0), reason: '公假', subs: [] }] };
  db['line/notices'] = { ts: 1, items: [{ id: 'n', t: now, text: '假公告一則' }] };
  db['meeting/rules'] = { ts: 1, items: [{ k: 'r', d: D(-3), title: '假規定', lines: ['細項'], tags: [], pin: 1 }] };
  db['calendar/events'] = { ts: 1, events: [{ id: 'e', title: '假月會', cat: 'conf', date: D(4) }] };
  await p.goto(B + 'hub.html'); await p.waitForTimeout(1000);
  const v = await p.evaluate(() => { const T = s => (document.querySelector(s) || {}).innerText || '', H = s => [...document.querySelectorAll(s)].map(a => a.getAttribute('href'));
    return { apps: H('#sites .app,#sites h3 a'), tabs: H('#tabs a'), names: [...document.querySelectorAll('#sites .app')].map(a => a.innerText.trim()), dept: T('#dept'), news: T('#news'), cards: document.querySelectorAll('#app .card').length, up: !!document.querySelector('#news #upBox'), img: [...document.querySelectorAll('#sites img')].every(i => i.naturalWidth > 0 || i.loading === 'lazy') } });
  assert.strictEqual(new Set(v.apps).size, v.apps.length, '網站不重複'); for (const u of ['./', 'handoff.html', 'cancer.html', 'meeting.html', 'calendar.html', 'roster.html', 'study.html', 'surg.html?exam=surg', 'surg.html?exam=atls', 'research.html', 'aplus.html', 'open.html']) assert(v.apps.includes(u), '少了 ' + u);
  assert(v.tabs.every(u => u[0] === '#'), '分頁列只放入口自己的頁：' + v.tabs);
  const off = v.dept.split('\n').join(' ').split('今天休假')[1]; assert.strictEqual((off.match(/測甲/g) || []).length, 1, '同一人只列一次：' + off); assert(/測甲（年休）→代理 李測乙/.test(off) && /主治一/.test(off) && /外科某（公假）/.test(off), off);
  assert(/今晚值班[\s\S]*二線 測乙/.test(v.dept)); assert(/假公告一則[\s\S]*假月會[\s\S]*假規定/.test(v.news) && v.up, v.news); assert(v.cards <= 6, '首頁最多 6 張卡：' + v.cards);
  const big = await p.evaluate(() => { const A = s => { const r = document.querySelector(s).getBoundingClientRect(); return r.width * r.height }; return { s: A('#sites'), o: ['#mine', '#dept', '#news', '#lk'].map(A), mini: [...document.querySelectorAll('.mini')].map(a => a.getAttribute('href')) } });
  assert(big.o.every(x => x < big.s), '工具是首頁最大的一塊：' + JSON.stringify(big)); assert.deepStrictEqual(big.mini, ['open', 'epr', 'note', 'aplus', 'hai', 'or-sync'].map(x => 'aplus.html#' + x));
  await p.setViewportSize({ width: 390, height: 844 }); const y = await p.evaluate(() => ['#mine', '#sites', '#dept', '#news', '#lk'].map(s => document.querySelector(s).getBoundingClientRect().top)); assert.deepStrictEqual(y, [...y].sort((a, b) => a - b), '手機順序'); await p.setViewportSize({ width: 1200, height: 900 });
  await p.click('#subs summary'); await p.waitForTimeout(80); assert(await p.evaluate(() => { dispatchEvent(new Event('hashchange')); return document.querySelector('#subs').open && !!document.querySelector('#subs a[href="./#import"]') && !!document.querySelector('#subs a[href="meeting.html#todo"]') }), '捷徑重畫後還開著');
  await p.click('#lk h2 a'); await p.waitForTimeout(150); assert(await p.evaluate(() => /新增連結/.test(document.querySelector('#app').innerText)), '編輯常用連結');
  assert.deepStrictEqual(errs, []); console.log('科務入口首頁測試通過');
});
