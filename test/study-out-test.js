// 測試專科讀書的「外院帳號」（不是科內帳號）：瀏覽器整頁，後端用真的 Study.gs 跑在假的試算表上（test/study-env.js）。
// 能做今日題目；看不到科內網站連結、AI 出卡、「帶入科內成果」；回報公用題只記原因不停用。全部是假資料。用法：node test/study-out-test.js
const path = require('path'), assert = require('assert');
const { makeEnv } = require('./study-env.js');
const file = path.join(__dirname, '..', 'study.html');
let n = 0;
const ok = name => { n++; console.log('✓ ' + name); };

(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過瀏覽器測試）'); return; }
  const E = makeEnv({ props: { STUDY_NOTION_TOKEN: 'tok' } });
  E.studySetup();
  E.sessEmail_ = s => ({ out1: 'someone@other-hospital.org', in1: 'r3@example.com' }[s] || '');
  for (let i = 1; i <= 3; i++) E.sheets['題目'].data.push(['p' + i, 'mcq', 97, '', '結石', `公用假題 ${i}`, JSON.stringify(['a', 'b', 'c', 'd', 'e']), 'A', '假解析', '', '', '', '啟用', '']);

  const browser = await chromium.launch();
  const run = async (tok, email) => {
    const page = await browser.newPage();
    const errs = []; page.on('pageerror', e => errs.push(String(e)));
    await page.route('**/*', async route => {
      const u = new URL(route.request().url());
      if (u.protocol === 'file:') return route.continue();
      if (u.hostname !== 'script.google.com') return route.abort();
      const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
      if (route.request().method() === 'POST') {
        const b = JSON.parse(route.request().postData());
        try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.studyApi_(b))) }); } catch (e) { return J({ ok: false, err: e.message }); }
      }
      const p = u.searchParams;
      if (p.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'fake' } });
      if (p.get('action') === 'me') return J({ ok: true, value: { email, name: '測試' } });
      return J({ ok: false, err: 'fake' });
    });
    await page.addInitScript(([tok, email]) => {
      localStorage.setItem('or:auth', JSON.stringify({ token: tok, me: { email, name: '測試' }, exp: Date.now() + 864e5 }));
      window.confirm = () => true; window.prompt = () => '答案怪怪的'; window.alert = () => {};
    }, [tok, email]);
    await page.goto('file://' + file + '#today');
    await page.waitForSelector('.qtext');
    return { page, errs };
  };

  const { page, errs } = await run('out1', 'someone@other-hospital.org');
  assert.ok(!(await page.isVisible('#tabs >> text=科務入口')), '外院看不到科務入口');
  assert.ok(await page.$('#tools [data-outlogout]'), '帳號鈕改成登出');
  ok('外院帳號：可以做今日題目，看不到科內網站連結');

  await page.click('.opt >> nth=0');
  await page.waitForSelector('[data-act=flag]');
  await page.click('[data-act=flag]');
  await page.waitForSelector('text=已回報，管理者會核對');
  assert.ok(E.sheets['題目'].data.filter(r => /^p/.test(r[0])).every(r => r[12] === '啟用'), '公用題沒被停用');
  ok('外院回報公用題：只記原因，題目照常');

  await page.goto('file://' + file + '#cards'); await page.waitForTimeout(800);
  assert.ok(!(await page.isVisible('text=從知識庫產生卡片')), '外院看不到 AI 出卡');
  await page.goto('file://' + file + '#bonus'); await page.waitForTimeout(500);
  assert.ok(!(await page.isVisible('text=從研究論文、科會投稿狀況帶入')), '外院看不到帶入科內成果');
  ok('外院：沒有 AI 出卡、帶入科內成果');
  assert.deepStrictEqual(errs, []);

  const I = await run('in1', 'r3@example.com');
  assert.ok(await I.page.isVisible('#tabs >> text=科務入口'), '科內照舊有科務入口');
  ok('科內帳號：照舊');
  await browser.close();
  console.log(`\n全部通過（${n} 項）`);
})().catch(e => { console.error(e); process.exit(1); });
