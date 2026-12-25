// 科務入口「🤖 LINE 機器人設定」（hub.html#line）瀏覽器測試：限管理員、貼金鑰送出後清空、狀態顯示、跳脫、手機寬度不左右捲。假資料、不連網。
// 用法：node test/line-page-test.js（要 Playwright，沒有就略過）
const assert = require('assert'), hub = require('./hub-env');
hub(async ({ p, B, errs, ctx }) => {
  const SEC = '0123456789abcdef0123456789abcdef', posts = [];
  let vcfg = { days: 3, who: '', list: [{ id: 'va', n: '甲醫材', c: '', tel: '', line: '', kw: 'pusen', d: '' }] };
  let admin = true, st = { set: false, hook: false, push: false, users: 0, groups: 0, msg: null, reply: null }, fail = '';
  const me = () => ({ email: 'boss@example.com', name: '測試', ok: true, edit: true, admin, prefs: {} });
  await ctx.route(/script\.google/, async r => {
    const q = r.request(), u = new URL(q.url()); let v = null, err = '';
    if (q.method() === 'POST') { const b = JSON.parse(q.postData() || '{}');
      if (/^line\./.test(b.action)) { posts.push(b); if (fail) err = fail; else { if (b.action === 'line.save') st = { set: true, hook: true, push: false, users: 2, groups: 1, name: '<img src=x onerror=window.__x=1>小幫手', bid: '@123abcde', url: true, active: false, msg: null, reply: null, test: { ok: true, code: 200, why: '' } }; if (b.action === 'line.off') st = { set: false, users: 2, groups: 1 }; v = st; if (/^line\.vd/.test(b.action)) { if (b.action === 'line.vdsave') vcfg = b.vd; v = { cfg: vcfg, up: [{ id: 'va', n: '<b id=vx>甲</b>', days: [{ d: '2026-12-28', st: 'todo', two: true, txt: '12/28（一）\n・PUSEN 2 台：R3 約 08:00、R7 約 09:00\n  ⚠️ 約 09:00–09:20 同時用 2 台' }] }], miss: [{ d: '2026-12-28', r: '2', it: 'HIFU' }] }; } } } }
    else if (u.searchParams.get('action') === 'authcfg') v = { on: true, client: 'x' };
    else if (u.searchParams.get('action') === 'me') v = me();
    else if (u.searchParams.get('keys')) v = Object.fromEntries(u.searchParams.get('keys').split(',').map(k => [k, null]));
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(err ? { ok: false, err } : { ok: true, value: v }) });
  });
  const open = async () => { await p.goto('about:blank'); await p.goto(B + 'hub.html#line'); };
  // 沒登入：只看到登入
  await open(); await p.waitForSelector('text=請先用管理員的 Google 帳號登入');
  assert.strictEqual(posts.length, 0);
  // 不是管理員：看不到表單
  admin = false;
  await p.evaluate(m => localStorage.setItem('or:auth', JSON.stringify({ token: 'T', exp: Date.now() + 9e8, me: m })), me());
  await open(); await p.waitForSelector('text=這一頁只有管理員能用'); assert.strictEqual(await p.locator('#lnsec').count(), 0); assert.strictEqual(posts.length, 0);
  // 管理員
  admin = true;
  await p.evaluate(m => localStorage.setItem('or:auth', JSON.stringify({ token: 'T', exp: Date.now() + 9e8, me: m })), me());
  await open(); await p.waitForSelector('text=做第 1、2 步'); assert.strictEqual(posts[0].action, 'line.state');
  assert.strictEqual(await p.getAttribute('#lnsec', 'type'), 'password');
  // 重畫不會清掉打到一半的字；空白不送
  await p.fill('#lnid', '2001234567'); await p.evaluate(() => { document.activeElement.blur(); render(); }); await p.waitForFunction(() => document.querySelector('#lnid').value === '2001234567');
  await p.click('[data-act=lnsave]'); await p.waitForSelector('text=請先把上面的格子填好'); assert.ok(!posts.some(b => b.action === 'line.save'));
  // 伺服器還沒更新
  fail = 'key'; await p.click('[data-act=lntest]'); await p.waitForSelector('text=伺服器還沒更新到新版'); fail = '';
  // 儲存：帶登入憑證；送出後格子清空、金鑰不留在畫面與本機
  await p.fill('#lnid', '2001234567'); await p.fill('#lnsec', SEC); await p.click('[data-act=lnsave]'); await p.waitForSelector('text=接著做第 3 步');
  const s = posts.find(b => b.action === 'line.save'); assert.ok(s.sess === 'T' && s.id === '2001234567' && s.secret === SEC);
  await p.waitForTimeout(50); assert.strictEqual(await p.inputValue('#lnsec'), '');
  assert.ok(!(await p.content()).includes(SEC)); assert.ok(!(await p.evaluate(() => JSON.stringify(localStorage))).includes(SEC));
  // 名稱要跳脫；還沒開 Webhook 會提示；加好友連結
  assert.strictEqual(await p.evaluate(() => window.__x), undefined);
  await p.waitForSelector('text=Webhook 開關：做第 3 步'); assert.strictEqual(await p.getAttribute('a[href*="line.me/R/ti/p/"]', 'href'), 'https://line.me/R/ti/p/%40123abcde');
  st.active = true; st.msg = { t: Date.now(), v: 1 }; st.reply = { t: Date.now(), v: 200 }; await p.click('[data-act=lntest]'); await p.waitForSelector('text=回覆成功');
  // 底部選單：還沒裝說明原因（要跳脫），裝好打勾
  st.menu = false; st.menuWhy = '<b id=zz>壞</b>'; await p.click('[data-act=lntest]'); await p.waitForSelector('text=按「重新檢查」安裝'); assert.strictEqual(await p.locator('#zz').count(), 0);
  st.menu = true; await p.click('[data-act=lntest]'); await p.waitForFunction(() => !/按「重新檢查」安裝/.test(document.body.innerText) && /私訊畫面下面的按鈕選單/.test(document.body.innerText));
  // 改貼 access token
  await p.click('[data-act=lnmode]'); await p.waitForSelector('#lntk'); assert.strictEqual(await p.locator('#lnsec').count(), 0);
  // 手機寬度不左右捲
  await p.setViewportSize({ width: 360, height: 800 }); assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '手機版左右捲');
  // 🔧 廠商備機名冊：讀、新增、要填關鍵字、儲存送出整份名冊；名稱要跳脫；手機不左右捲
  await p.evaluate(() => { location.hash = '#vendor'; }); await p.waitForSelector('text=同時用 2 台'); assert.strictEqual(await p.locator('#vx').count(), 0);
  await p.waitForSelector('text=名冊找不到廠商'); assert.strictEqual(await p.inputValue('[data-vdf="0|n"]'), '甲醫材');
  await p.click('[data-act=vdAdd]'); await p.fill('[data-vdf="1|n"]', '乙公司'); await p.click('[data-act=vdSave]'); await p.waitForSelector('text=每家廠商都要填「機器關鍵字」');
  assert.ok(!posts.some(b => b.action === 'line.vdsave'));
  await p.fill('[data-vdf="1|kw"]', 'Rezum'); await p.fill('[data-vdf="1|tel"]', '0912345678'); await p.fill('[data-vdg="days"]', '4'); await p.click('[data-act=vdSave]'); await p.waitForSelector('text=存好了');
  const vs = posts.find(b => b.action === 'line.vdsave'); assert.ok(vs.sess === 'T' && vs.vd.days === '4' && vs.vd.list[1].n === '乙公司' && vs.vd.list[1].kw === 'Rezum' && vs.vd.list[1].tel === '0912345678', JSON.stringify(vs));
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), '名冊手機版左右捲');
  await p.evaluate(() => { location.hash = '#line'; }); await p.waitForSelector('a[href="#vendor"]');
  // 停用；「我的帳號」有入口
  await p.click('[data-act=lnoff]'); await p.waitForSelector('text=已停用');
  await p.evaluate(() => { location.hash = '#me'; }); await p.waitForSelector('a[href="#line"]');
  assert.deepStrictEqual(errs, []);
  console.log('✓ LINE 設定頁測試通過');
});
