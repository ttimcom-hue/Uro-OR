// 專科讀書「筆記」分頁（瀏覽器整頁測試，後端是 Study.gs 跑在假的試算表與假的 Notion 上）：
// 選筆記（搜尋、照主題、最近讀的、上一章／下一章）、點一段記重點（藍色，和 Notion 原本的黃色螢光筆分開）、一鍵做成單字卡。全部假資料。
// 用法：node test/study-read-test.js
const path = require('path'), assert = require('assert');
const { makeEnv } = require('./study-env.js');
const file = path.join(__dirname, '..', 'study.html');
const ok = m => console.log('✓ ' + m);
(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過瀏覽器測試）'); return; }
  const E = makeEnv({ props: { STUDY_NOTION_TOKEN: 'tok', STUDY_NOTION_ROOT: 'abcd0000000000000000000000000001' } });
  E.studySetup(); E.sessEmail_ = s => (s === 'sess1' ? 'r3@example.com' : '');
  E.studyInside_ = () => true;
  const rt = (t, hl) => [{ plain_text: t, annotations: hl ? { color: 'yellow_background' } : {} }];
  const pg = n => String(n).repeat(32);
  const blocks = { abcd0000000000000000000000000001: [96, 97].map(n => ({ id: pg(n), type: 'child_page', child_page: { title: 'Ch ' + n + ' : ' + (n === 97 ? 'Ureteral Calculi' : 'Acute Care of Urinary Lithiasis') } })) };
  blocks[pg(97)] = [{ id: 'h1', type: 'heading_2', heading_2: { rich_text: rt('Medical expulsive therapy') } }, { id: 'p1', type: 'paragraph', paragraph: { rich_text: rt('Tamsulosin 對遠端輸尿管結石有效（假資料）', true) } }, { id: 'p2', type: 'paragraph', paragraph: { rich_text: rt('大於 1 cm 先考慮 URS（假資料）') } }];
  const KBR = 'cb' + '0'.repeat(30), EAU = 'ea' + '0'.repeat(30), BL = 'b1' + '0'.repeat(30);
  blocks[KBR] = [{ id: 'k1', type: 'heading_1', heading_1: { rich_text: rt('教科書') } }, { id: 'abcd0000-0000-0000-0000-000000000001', type: 'child_page', child_page: { title: 'Campbell Urology' } },
    { id: 'k2', type: 'heading_1', heading_1: { rich_text: rt('Guidelines') } }, { id: EAU, type: 'child_page', child_page: { title: 'EAU guideline' } }];
  blocks[EAU] = [{ id: BL, type: 'child_page', child_page: { title: 'EAU 膀胱癌' } }];
  blocks[BL] = [{ id: 'e1', type: 'paragraph', paragraph: { rich_text: rt('BCG 誘導治療 6 週（假資料）') } }];
  const pagesApi = { abcd0000000000000000000000000001: { parent: { type: 'page_id', page_id: KBR } } };
  blocks[pg(96)] = [{ id: 'q1', type: 'paragraph', paragraph: { rich_text: rt('第 96 章假內容') } }];
  E.UrlFetchApp = { fetch: url => { const pm = url.match(/pages\/([0-9a-f]{32})$/); if (pm) return { getResponseCode: () => (pagesApi[pm[1]] ? 200 : 404), getContentText: () => JSON.stringify(pagesApi[pm[1]] || { message: 'nope' }) };
    const m = url.match(/blocks\/([^/]+)\/children/); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ results: (m && blocks[m[1].replace(/-/g, '')]) || [], has_more: false }) }; }, fetchAll: R => R.map(r => E.UrlFetchApp.fetch(r.url || r)) };
  E.aiCall_ = c => ({ cards: (c[0].text.match(/^\[\d+\]/gm) || []).map((x, k) => ({ i: k + 1, front: /Tamsulosin/.test(c[0].text) ? 'MET 用什麼藥？（假）' : /BCG/.test(c[0].text) ? 'BCG 誘導幾週？（假）' : '多大要 URS？（假）', back: '假答案', topic: '腎臟／輸尿管／膀胱腫瘤' })) });
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 400, height: 860 } });
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') { const b = JSON.parse(route.request().postData());
      try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.studyApi_(b))) }); } catch (e) { return J({ ok: false, err: e.message }); } }
    const p = u.searchParams;
    if (p.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'fake' } });
    if (p.get('action') === 'me') return J({ ok: true, value: { email: 'r3@example.com', name: '測試' } });
    return J({ ok: false, err: 'fake' });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1');
      localStorage.setItem('or:auth', JSON.stringify({ token: 'sess1', me: { email: 'r3@example.com', name: '測試' }, exp: Date.now() + 864e5 })); }
    window.confirm = () => true; window.alert = m => { throw new Error('alert: ' + m); };
  });

  await page.goto('file://' + file + '#read');
  await page.waitForSelector('#rdq');
  await page.click('.rdtp:has-text("結石")');
  await page.waitForSelector('#rdlist >> text=Ch 96');
  await page.fill('#rdq', '97');
  await page.waitForFunction(() => document.querySelectorAll('#rdlist .rdpick').length === 1);
  await page.click('#rdlist >> text=Ureteral Calculi');
  await page.waitForSelector('#rdbody >> text=Tamsulosin');
  assert.ok(await page.isVisible('.rdhead >> text=← Ch 96'), '有上一章');
  ok('選筆記：照主題、搜尋章號，選了之後有上一章／換一章');

  await page.click('#rdbody >> text=Tamsulosin');
  await page.waitForSelector('#rdbody .hl.on');
  const [hl, mk] = await page.evaluate(() => [getComputedStyle(document.querySelector('#rdbody .hl.on')).backgroundColor, getComputedStyle(document.querySelector('#rdbody mark')).backgroundColor]);
  assert.notStrictEqual(hl, mk, '自己的重點和 Notion 螢光筆顏色不同');
  assert.ok(/rgb\(216, 236, 255\)/.test(hl), '自己的重點是藍色：' + hl);
  await page.click('#hlbar [data-rd=mkcard]');
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('study:hlCard') || '{}')).length === 1);
  const C = E.sheets['卡片'].data.slice(1);
  assert.ok(C.some(x => x[2] === 'MET 用什麼藥？（假）' && +x[5] === 97), '卡片存進去了');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-a.png', fullPage: true });
  ok('點一段記重點（藍色），按「做成單字卡」一鍵做卡');

  await page.click('#rdbody >> text=大於 1 cm');
  await page.click('[data-rd=mine]');
  await page.waitForSelector('text=✓ 已做成卡');
  await page.click('[data-rd=mkall]');
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('study:hlCard') || '{}')).length === 2);
  await page.waitForFunction(() => !document.querySelector('[data-rd=mkall]'));
  ok('我的筆記：還沒做卡的一次做成卡');

  await page.click('[data-rd=read]');
  await page.click('[data-rd=change]');
  await page.waitForSelector('text=最近讀的');
  assert.ok(await page.isVisible('.rdgrid >> text=Ureteral Calculi'));
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-b.png', fullPage: true });
  ok('換一章：最近讀的在最上面');

  await page.waitForSelector('#kb >> text=Guidelines');
  await page.click('#kb >> text=EAU guideline');
  await page.waitForSelector('#kb >> text=EAU 膀胱癌');
  assert.ok(await page.isVisible('.kbcrumb >> text=知識庫'), '有回上一層');
  await page.click('#kb >> text=EAU 膀胱癌');
  await page.waitForSelector('#rdbody >> text=BCG 誘導');
  assert.ok(await page.isVisible('.rdhead >> text=EAU guideline'), '標題上方有路徑');
  await page.click('#rdbody >> text=BCG 誘導');
  await page.click('#hlbar [data-rd=mkcard]');
  await page.waitForFunction(() => Object.keys(JSON.parse(localStorage.getItem('study:hlCard') || '{}')).length === 3);
  assert.ok(E.sheets['卡片'].data.some(x => x[2] === 'BCG 誘導幾週？（假）' && x[4] === '腎臟／輸尿管／膀胱腫瘤'), '知識庫頁的卡用 AI 判斷的類別');
  await page.click('[data-rd=mine]');
  await page.waitForSelector('text=BCG 誘導治療 6 週');
  await page.click('#rdall');
  await page.waitForSelector('h3:has-text("📄 EAU 膀胱癌")');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '-c.png', fullPage: true });
  ok('泌尿醫學知識庫：點進 Guidelines 的子頁來讀、記重點、做卡，我的筆記照頁名分組');
  assert.deepStrictEqual(errs, []);
  await browser.close();
  console.log('全部通過');
})().catch(e => { console.error(e); process.exit(1); });
