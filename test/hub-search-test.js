// 科務入口「🔎 全站搜尋」整頁測試：找得到人員、公告、會議、議程、待辦、教學、連結、論文；
// 刀表、急診刀的內容搜不到；重畫不清掉；鍵盤、清除、換分頁；內容有 HTML 也安全。假資料、不連網。用法：node test/hub-search-test.js
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, db, errs }) => {
  const now = Date.now(), D = n => { const d = new Date(now + n * 864e5); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') };
  db['common/people'] = { ts: 5, people: [{ id: 'a', n: '測甲', full: '王測甲', en: 'Gary', role: 'R', lv: 'R4', on: true }, { id: 'b', n: '測乙', full: '李測乙', role: 'VS', lv: '主治醫師', on: true }] };
  db['config/main'] = { ts: 1, cfg: { res: [{ id: 'a', n: '測甲', lv: 'R4', on: true }], sur: [], duty: { [D(2)]: ['a:sec'] } } };
  db['days/' + D(0)] = { date: D(0), ts: 1, cases: [{ id: 'x', room: '23', surgeon: '測乙', procs: ['SECRETOP'], pt: 'SECRETPT' }] };
  db['er/list'] = { ts: 1, items: [{ id: 'e', t: 'urgent', s: '測乙', p: 'SECRETER', bed: 'SECRETBED', st: 'wait' }] };
  db['line/notices'] = { ts: 1, items: [{ id: 'n', t: now, text: '尾牙報名\n<img src=x onerror="window.__xss=1">請回覆' }] };
  db['calendar/events'] = { ts: 1, events: [{ id: 'e1', title: '假月會', cat: 'conf', date: D(6), time: '18:30', place: '第一會議室' }, { id: 'e0', title: '假月會', cat: 'conf', date: D(-30) }, { id: 'e2', title: '刪掉的月會', date: D(3), del: 1 }] };
  db['meeting/plan'] = { ts: 1, items: [{ id: 'm1', d: D(3), title: 'MM 報告', who: 'a' }], todos: [{ id: 't', title: '交值班手冊', who: '王測甲', st: 'todo' }] };
  db['!rs'] = { papers: [{ id: 'p', title: '假論文 stone study', who: '王測甲', st: '撰寫' }] };
  await p.goto(B + 'hub.html'); await p.waitForTimeout(900);
  const q = async t => { await p.fill('#q', t); await p.waitForTimeout(220); return p.evaluate(() => [...document.querySelectorAll('#qres li')].map(l => l.innerText.replace(/\s+/g, ' ').trim())) };
  let r = await q('測甲'); assert(/^👥 王測甲/.test(r[0]) && /下次值班 .*二線/.test(r[0]), '人員在最前面、有下次值班：' + r[0]); assert(r.some(x => /MM 報告/.test(x)) && r.some(x => /交值班手冊/.test(x)), '報告、待辦');
  assert(/王測甲/.test((await q('gary'))[0]), '英文名、不分大小寫');
  r = await q('月會'); assert.strictEqual(r.length, 2, '刪掉的不列'); assert(r[0].includes('18:30'), '還沒到的在前面');
  assert.strictEqual((await q('月會 會議室')).length, 1, '兩個詞都要符合');
  assert((await q('匯入刀表')).length >= 1, '網站功能'); assert((await q('交班 怎麼用')).length >= 1, '教學');
  for (const s of ['SECRET', 'SECRETOP', 'SECRETER']) assert.strictEqual((await q(s)).length, 0, '刀表、急診刀不能被搜到：' + s);
  r = await q('尾牙'); assert.strictEqual(r.length, 1); assert(/<img/.test(r[0]), 'HTML 當成文字'); assert(!(await p.evaluate(() => window.__xss)), '沒有執行');
  assert.strictEqual((await q('stone')).length, 0, '沒登入不列論文'); assert(await p.evaluate(() => /登入後也會找論文/.test(document.querySelector('#qres').innerText)));
  // 重畫（每 2 分鐘自動更新）不清掉輸入與焦點
  await q('月會'); assert(await p.evaluate(() => { dispatchEvent(new Event('hashchange')); return document.querySelector('#q').value === '月會' && document.activeElement.id === 'q' && document.querySelector('#app').hidden && document.querySelectorAll('#qres li').length === 2 }), '重畫後還在');
  // 站內結果：換頁並關掉搜尋；Esc、✕、「/」
  await q('王測甲'); await p.click('#qres li a'); await p.waitForTimeout(200);
  assert(await p.evaluate(() => location.hash === '#people' && document.querySelector('#qres').hidden && !document.querySelector('#app').hidden && /人員名冊/.test(document.querySelector('#app').innerText)), '點人員到名冊');
  await p.evaluate(() => document.activeElement.blur()); await p.keyboard.press('/'); assert.strictEqual(await p.evaluate(() => document.activeElement.id), 'q', '按 / 開始打字'); assert.strictEqual(await p.inputValue('#q'), '');
  await q('月會'); await p.keyboard.press('Escape'); assert(await p.evaluate(() => document.querySelector('#qres').hidden && !document.querySelector('#app').hidden), 'Esc 清除');
  await q('找不到的東西'); await p.click('#qx'); assert.strictEqual(await p.inputValue('#q'), '');
  await q('月會'); await p.keyboard.press('Enter'); await p.waitForURL(/calendar\.html/, { timeout: 5000 });
  // 登入後才讀論文目錄，而且不存在手機
  await p.goto(B + 'hub.html'); await p.waitForTimeout(700); await p.evaluate(() => { AUTH.signedIn = () => true }); r = await q('stone'); await p.waitForTimeout(400);
  r = await q('stone'); assert(/假論文/.test(r[0]), '登入後找得到論文'); assert(!(await p.evaluate(() => JSON.stringify(localStorage))).includes('stone study'), '論文目錄不存在本機');
  assert.deepStrictEqual(errs, []); console.log('全站搜尋測試通過');
});
