// 外科讀書（surg.html）整頁測試：用 Playwright 打開網頁，後端換成跑 Surg.gs 的假環境。只用假題目。
// 用法：node test/surg-page-test.js（沒有 Playwright 會印「略過」）
const path = require('path'), assert = require('assert');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過外科讀書網頁測試'); process.exit(0); }
const { makeEnv } = require('./surg-env.js');
const file = path.join(__dirname, '..', 'surg.html');
const ok = m => console.log('✓ ' + m);
const csvQ = ['題目,A,B,C,D,答案,主題,年度,題號,解析']
  .concat(Array.from({ length: 12 }, (_, i) => `（假題）第 ${i + 1} 題？,甲,乙,丙,丁,B,${i % 2 ? '乳房' : '上消化道'},114,${i + 1},（假解析）${i + 1}`)).join('\n');
const csvN = '主題,重點,出處\n乳房,（假重點）甲乙丙,自己的筆記\n上消化道,（假重點）丁戊己,\n';

(async () => {
  const E = makeEnv();
  E.sessEmail_ = s => ({ sess1: 'r3@example.com', out1: 'someone@other-hospital.org' }[s] || '');
  const browser = await chromium.launch();
  const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') {
      const b = JSON.parse(route.request().postData());
      try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.surgApi_(b)) || 'null') }); } catch (e) { return J({ ok: false, err: e.message }); }
    }
    const p = u.searchParams;
    if (p.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'fake' } });
    if (p.get('action') === 'me') return J({ ok: true, value: { email: 'r3@example.com', name: '測試' } });
    return J({ ok: false, err: 'fake' });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('seeded')) { sessionStorage.setItem('seeded', '1');
      localStorage.setItem('or:auth', JSON.stringify({ token: 'sess1', me: { email: 'r3@example.com', name: '測試' }, exp: Date.now() + 864e5 })); }
    window.confirm = () => true; window.__alerts = []; window.alert = m => window.__alerts.push(m);
  });

  await page.goto('file://' + file + '#today');
  await page.waitForSelector('text=外專題庫還是空的');
  ok('空的題庫：提示去上傳');

  await page.goto('file://' + file + '#bank');
  await page.waitForSelector('text=上傳選擇題');
  assert.ok(await page.isVisible('text=GitHub 公開網站上沒有任何題目'), '題庫分頁有著作權與隱私說明');
  await page.setInputFiles('#fq', { name: 'q.csv', mimeType: 'text/csv', buffer: Buffer.from(csvQ) });
  await page.click('[data-act=up][data-k=mcq]');
  await page.waitForSelector('text=上傳完成：新增 12');
  await page.setInputFiles('#fn', { name: 'n.csv', mimeType: 'text/csv', buffer: Buffer.from(csvN) });
  await page.click('[data-act=up][data-k=note]');
  await page.waitForSelector('text=上傳完成：新增 2');
  ok('題庫分頁：上傳選擇題與重點 CSV');

  await page.click('nav >> text=刷題');
  await page.waitForSelector('.qtext');
  assert.ok(/（假題）/.test(await page.textContent('.qtext')));
  await page.click('[data-pick=A]');
  await page.waitForSelector('text=✗ 答錯，答案 B');
  assert.ok(await page.isVisible('.exp'), '看得到解析');
  await page.click('[data-act=next]');
  await page.click('[data-pick=B]');
  await page.waitForSelector('text=✓ 答對');
  await page.waitForTimeout(200);
  assert.strictEqual(E.sheets['作答'].data.length, 3, '兩題作答都記錄');
  ok('刷題：作答、看答案解析、下一題');

  await page.click('nav >> text=錯題');
  await page.waitForSelector('text=答錯過、還沒穩定答對的題目（1 題');
  ok('錯題本');

  await page.click('nav >> text=模考');
  await page.waitForSelector('text=外專模考');
  await page.fill('#mn', '5');
  await page.click('[data-act=mstart]');
  await page.waitForSelector('.timer');
  for (let i = 0; i < 4; i++) { await page.click('[data-mpick=B]'); await page.click('[data-act=mnext]'); }
  await page.click('[data-act=msubmit]');
  await page.waitForSelector('text=模考成績');
  assert.ok(await page.isVisible('text=4/5'), '5 題答對 4 題');
  await page.click('[data-rgo="4"]');
  await page.waitForSelector('text=沒作答');
  assert.strictEqual(E.sheets['模考'].data.length, 2);
  ok('模考：限時作答、交卷、成績與逐題檢討');

  await page.click('nav >> text=重點');
  await page.waitForSelector('#ntq');
  await page.fill('#ntq', '丁戊');
  await page.waitForSelector('text=（假重點）丁戊己');
  assert.ok(!(await page.isVisible('text=（假重點）甲乙丙')), '搜尋會篩選');
  ok('重點：依主題分組、搜尋');

  await page.click('nav >> text=進度');
  await page.waitForSelector('a[data-topic]');
  await page.click('a[data-topic="乳房"]');
  await page.waitForSelector('.qtext');
  assert.ok(await page.isVisible('.tag:has-text("乳房")'), '點主題直接練那一類');
  ok('進度：各主題正確率，點主題去練');

  // 年度：再傳一份沒寫年度、沒寫主題的檔案，填 113 年
  await page.click('nav >> text=題庫');
  await page.fill('#byear', '113');
  await page.setInputFiles('#fq', { name: 'q113.csv', mimeType: 'text/csv', buffer: Buffer.from('題目,A,B,C,D,答案\n' + Array.from({ length: 6 }, (_, i) => `（假題）113 之 ${i + 1} 甲狀腺？,甲,乙,丙,丁,B`).join('\n')) });
  await page.click('[data-act=up][data-k=mcq]');
  await page.waitForSelector('text=自動分類 6 題');
  await page.click('summary:has-text("從 Quizlet 貼上匯入")');
  await page.fill('#byear', '112');
  await page.click('#ptext');
  await page.selectOption('#ptopic', '肝膽胰脾');
  await page.selectOption('#ptype', '複選');
  await page.fill('#ptext', '（假題）貼上之一？ A. 甲 B. 乙 C. 丙\tB\n（假題）貼上之二？ A. 甲 B. 乙 C. 丙\tAC');
  await page.click('[data-act=paste]');
  await page.waitForSelector('text=上傳完成：新增 2');
  assert.deepStrictEqual(E.sheets['題目'].data.slice(-2).map(r => [r[3], r[6], r[9], r[13]]), [['肝膽胰脾', 'B', '112', '複選'], ['肝膽胰脾', 'AC', '112', '複選']]);
  ok('從 Quizlet 貼上匯入：年度、主題、題型都存對');
  await page.click('nav >> text=進度');
  await page.click('a[data-year="113"]');
  await page.waitForSelector('.qtext:has-text("113 之")');
  assert.strictEqual(await page.inputValue('#fyear'), '113');
  assert.ok(await page.isVisible('.qmeta:has-text("1 / 6")'), '只有那一年的 6 題');
  assert.ok(await page.isVisible('.tag:has-text("甲狀腺")'), '沒寫主題的自動分類');
  await page.selectOption('#fyear', '114');
  await page.waitForSelector('.qmeta:has-text("114 年")');
  await page.click('nav >> text=刷題');
  await page.waitForSelector('.qtext:has-text("（假題）第")');
  await page.click('nav >> text=模考');
  await page.click('[data-act=mdone]');   // 前面那次模考的成績頁
  assert.strictEqual(await page.inputValue('#mn'), '12', '模考選年度預設整份');
  await page.selectOption('#fyear', '113');
  assert.strictEqual(await page.inputValue('#mn'), '6');
  await page.reload();
  await page.waitForSelector('#fyear');
  assert.strictEqual(await page.inputValue('#fyear'), '113', '重新整理後記得年度');
  await page.selectOption('#fyear', '');
  await page.click('nav >> text=刷題');
  await page.waitForSelector('.qtext');
  ok('選年度：背題、刷題、模考只出那一年；進度點年度去背；沒寫年度與主題的檔案也能匯入');

  await page.click('[data-exam=atls]');
  await page.waitForSelector('text=ATLS題庫還是空的');
  await page.click('[data-exam=surg]');
  await page.waitForSelector('.qtext');
  ok('外專／ATLS 一鍵切換，題庫分開');

  const wide = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  assert.ok(!wide, '手機寬度沒有橫向捲動');
  assert.deepStrictEqual(errs, [], '沒有 JS 錯誤');
  assert.deepStrictEqual(await page.evaluate(() => window.__alerts), []);
  assert.ok(await page.isVisible('#tabs >> text=科務入口'), '科內帳號有科務入口');

  // 兩個入口：?exam=atls、?exam=surg 固定考試、名稱分開，不影響沒帶參數時記住的選擇
  for (const [k, name, other] of [['atls', 'ATLS 讀書', 'surg'], ['surg', '外專讀書', 'atls']]) {
    await page.goto('file://' + file + '?exam=' + k + '#bank');
    await page.waitForSelector('text=上傳選擇題');
    const v = await page.evaluate(() => ({ t: document.title, h: document.querySelector('h1').textContent, ex: getComputedStyle(document.querySelector('#ex')).display, m: document.querySelector('link[rel=manifest]').getAttribute('href'), exam, s: SITE.q, o: [...document.querySelectorAll('#tabs a[href*="exam="]')].map(a => a.getAttribute('href')), w: document.documentElement.scrollWidth <= innerWidth }));
    assert.deepStrictEqual(v, { t: name, h: name, ex: 'none', m: k === 'atls' ? 'surg-atls.webmanifest' : 'surg-board.webmanifest', exam: k, s: 'exam=' + k, o: ['surg.html?exam=' + other], w: true });
    const mf = JSON.parse(require('fs').readFileSync(path.join(__dirname, '..', v.m), 'utf8'));
    assert.ok(mf.start_url.includes('exam=' + k) && mf.icons.every(i => require('fs').existsSync(path.join(__dirname, '..', i.src.split('?')[0]))), '圖示檔都在');
  }
  await page.goto('file://' + file + '?exam=xx#bank');
  await page.waitForSelector('#ex [data-exam=atls]');
  assert.strictEqual(await page.evaluate(() => document.title), '外科讀書：外專＋ATLS', '不認得的參數就當沒帶');
  await page.goto('file://' + file + '?exam=surg#notes'); await page.waitForSelector('#ntq');
  assert.ok(/黃國勛醫師/.test(await page.textContent('#hsub')), '外專頁首有致謝');
  assert.deepStrictEqual(await page.$$eval('#hsub a', L => L.map(a => a.hostname.split('.')[0])), ['surgical-board-2026', 'surgical-board-2026-explained'], '致謝附上作者的網站');
  await page.goto('file://' + file + '?exam=atls#bank'); await page.waitForSelector('text=上傳選擇題');
  assert.ok(!/黃國勛/.test(await page.textContent('#hsub')), 'ATLS 不是他整理的，不寫');
  ok('外專、ATLS 兩個入口：名稱、圖示、考試各自固定，可以互相切換');

  // 外院帳號（不是科內）：可以用，看不到科務入口，帳號鈕是登出
  const p2 = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const e2 = []; p2.on('pageerror', e => e2.push(String(e)));
  await p2.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') { const b = JSON.parse(route.request().postData()); try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.surgApi_(b)) || 'null') }); } catch (e) { return J({ ok: false, err: e.message }); } }
    if (u.searchParams.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'fake' } });
    return J({ ok: false, err: 'fake' });
  });
  await p2.addInitScript(() => { localStorage.setItem('or:auth', JSON.stringify({ token: 'out1', me: { email: 'someone@other-hospital.org', name: '外院' }, exp: Date.now() + 864e5 })); });
  await p2.goto('file://' + file + '#bank');
  await p2.waitForSelector('text=上傳選擇題');
  await p2.waitForSelector('#tools [data-outlogout]');
  assert.ok(!(await p2.isVisible('#tabs >> text=科務入口')), '外院看不到科務入口');
  assert.deepStrictEqual(e2, [], '外院頁面沒有 JS 錯誤');
  ok('外院帳號：可以用（自己的題庫），看不到科內網站連結');
  await browser.close();
  console.log('外科讀書網頁測試全部通過');
})().catch(e => { console.error(e); process.exit(1); });
