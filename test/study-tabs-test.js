// 專科讀書分頁列與遊戲化開關（瀏覽器整頁測試，後端是 Study.gs 跑在假的試算表上）：
// 讀書室、新證據、加分、題庫收在「更多」；遊戲化可以在進度頁關掉（存在本機），關了不讀 study.game、看不到等級條。全部假資料。
// 用法：node test/study-tabs-test.js
const path = require('path'), assert = require('assert');
const { makeEnv } = require('./study-env.js');
const file = path.join(__dirname, '..', 'study.html');
const ok = m => console.log('✓ ' + m);
(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過瀏覽器測試）'); return; }
  const E = makeEnv({}); E.studySetup(); E.sessEmail_ = s => (s === 'sess1' ? 'r3@example.com' : '');
  const actions = [];
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 860 } });
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') { const b = JSON.parse(route.request().postData()); actions.push(b.action);
      try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.studyApi_(b))) }); } catch (e) { return J({ ok: false, err: e.message }); } }
    const p = u.searchParams;
    if (p.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'fake' } });
    if (p.get('action') === 'me') return J({ ok: true, value: { email: 'r3@example.com', name: '測試' } });
    return J({ ok: false, err: 'fake' });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1');
      localStorage.setItem('or:auth', JSON.stringify({ token: 'sess1', me: { email: 'r3@example.com', name: '測試' }, exp: Date.now() + 864e5 })); }
    window.confirm = () => true; window.alert = () => {};
  });

  await page.goto('file://' + file + '#today');
  await page.waitForSelector('.gbar');
  assert.ok(await page.isVisible('#tabs >> text=單字卡'), '常用分頁在分頁列');
  assert.ok(!(await page.isVisible('nav >> text=題庫')), '題庫收在更多裡');
  await page.click('[data-more]');
  assert.ok(await page.isVisible('#tabs2 >> text=題庫'), '按更多出現題庫');
  await page.click('#tabs2 >> text=新證據');
  await page.waitForSelector('#tabs2 a[aria-current=page]:has-text("新證據")');   // 在更多裡的分頁：那一排展開、標出目前分頁
  assert.ok(await page.isVisible('#tabs [data-more].on'), '更多鈕標成目前');
  await page.click('#tabs >> text=今日');
  await page.waitForSelector('#tabs2', { state: 'hidden' });   // 回到常用分頁就收起來
  ok('讀書室、新證據、加分、題庫收進「更多」');

  await page.goto('file://' + file + '#prog');
  await page.waitForSelector('[data-act=gameoff]');
  await page.click('[data-act=gameoff]');
  await page.waitForSelector('[data-act=gameon]');
  assert.ok(!(await page.isVisible('.gbar')), '關掉後沒有等級條');
  assert.strictEqual(await page.evaluate(() => localStorage.getItem('study:gameOff')), '1');
  actions.length = 0;
  await page.goto('file://' + file + '#today');
  await page.waitForSelector('text=今日待做');
  await page.waitForTimeout(500);
  assert.ok(!(await page.isVisible('.gbar')), '重新打開也沒有等級條');
  assert.ok(!actions.includes('study.game'), '關掉後不讀 study.game');
  assert.ok(!(await page.isVisible('text=+40 XP')), '按鈕不寫 XP');
  await page.goto('file://' + file + '#prog');
  await page.click('[data-act=gameon]');
  await page.waitForSelector('.gbar');
  ok('遊戲化可以在進度頁關掉／打開，關了不讀也不顯示');

  assert.deepStrictEqual(errs, []);
  await browser.close();
  console.log('全部通過');
})().catch(e => { console.error(e); process.exit(1); });
