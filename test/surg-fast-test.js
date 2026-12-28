// 外科讀書「⚡ 速背」測試：後端（分類、一輪送一次、明年重傳題庫）＋整頁流程（Playwright，沒有就略過）。只用假題目。
// 用法：node test/surg-fast-test.js
const path = require('path'), assert = require('assert');
const { makeEnv } = require('./surg-env.js');
const ok = m => console.log('✓ ' + m);
const O = ['甲', '乙', '丙', '丁', '戊'];
const f = (i, ans, x) => Object.assign({ q: `（假題）第 ${i} 題？`, opts: O.map(o => o + i), ans, type: /^[A-E]{2,}$/.test(ans) ? '複選' : '', topic: '乳房', exp: '假解析' + i + '（詳解：假作者）', src: '假來源', year: '115', no: String(i) }, x || {});
const bank = () => [f(1, 'ABCDE'), f(2, 'ABDE'), f(3, 'AB'), f(4, 'C', { type: '複選' }), f(5, 'B'), f(6, 'D'), f(7, 'A/C')];
const no = q => +q.q.match(/第 (\d+)/)[1];

{ // 分類與順序
  const E = makeEnv(); E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: bank() });
  assert.deepStrictEqual(E.api('me', 'info', { exam: 'surg' }).kinds, { '': { 1: [3, 0], 2: [3, 0], 3: [1, 0] }, 115: { 1: [3, 0], 2: [3, 0], 3: [1, 0] } });
  const L = k => E.api('me', 'flash', { exam: 'surg', n: 50, kinds: k }).list.map(no);
  assert.deepStrictEqual([L('1'), L('2'), L('3'), L('123')], [[5, 6, 7], [1, 2, 4], [3], [5, 6, 7, 1, 2, 4, 3]]);
  ok('單選、好背的複選、其他複選分得對；單選先出，三種好背的複選混在一起');
  const id = n => E.sheets['題目'].data.find(r => r[4].includes(`第 ${n} 題`))[0];
  const r = E.api('me', 'marks', { exam: 'surg', list: [{ id: id(5), known: true }, { id: id(6), known: false }, { id: id(1), known: false }, { id: id(1), known: true }, { id: '不存在', known: true }] });
  assert.strictEqual(r.n, 4);
  const st = () => Object.fromEntries(E.sheets['狀態'].data.slice(1).map(x => [x[1], x.slice(2, 6)]));
  assert.deepStrictEqual([st()[id(5)], st()[id(6)], st()[id(1)]], [[1, '2026-12-16', 1, 1], [0, '2026-12-15', 1, 0], [1, '2026-12-16', 2, 1]].map(x => x), '先錯後對算會，只有一列');
  E.api('me', 'marks', { exam: 'surg', list: [{ id: id(6), known: true }] });
  assert.strictEqual(E.sheets['狀態'].data.length, 4, '已經有的更新，不新增');
  assert.deepStrictEqual(E.api('me', 'info', { exam: 'surg' }).kinds[''][1], [3, 2]);
  assert.strictEqual(E.api('other', 'marks', { exam: 'surg', list: [{ id: id(5), known: true }] }).n, 0, '別人的個人題目不能標');
  ok('一輪成績一次送');

  // 明年：同一題重傳（沒附詳解、主題是猜的）、答案更正、選項換位置、新題
  const before = st();
  const u = E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [
    f(5, 'C', { year: '116', exp: '', src: '', topic: '胸腔外科', guess: 1 }),
    f(6, 'A', { year: '116', exp: '', opts: ['丁6', '甲6', '乙6', '丙6', '戊6'] }), f(8, 'B', { year: '116' })] });
  assert.deepStrictEqual([u.add, u.upd, u.chg], [1, 2, 1]);
  const row = n => E.sheets['題目'].data.find(r => r[4].includes(`第 ${n} 題`));
  assert.strictEqual(row(5)[7], '（答案已由 B 更正為 C，以下是更正前的解析）\n假解析5（詳解：假作者）');
  assert.deepStrictEqual([row(5)[3], row(5)[8], row(5)[9], row(6)[7]], ['乳房', '假來源', '115、116', '假解析6（詳解：假作者）']);
  assert.strictEqual(st()[id(5)][0], 0, '答案改了要重背'); assert.deepStrictEqual(st()[id(6)], before[id(6)], '只是選項換位置，還是算會');
  assert.deepStrictEqual(E.api('me', 'info', { exam: 'surg' }).kinds[116][1], [3, 1]);
  const v = E.api('me', 'upload', { exam: 'surg', kind: 'mcq', rows: [f(9, 'A', { q: '長'.repeat(70) + '一' }), f(9, 'A', { q: '長'.repeat(70) + '一' }), f(9, 'B', { q: '長'.repeat(70) + '二' })] });
  assert.ok(v.add === 1 && v.bad === 1 && /開頭 60 字/.test(v.notes[0]), '開頭一樣的不同題要講');
  ok('明年題庫重傳：詳解和署名留著、年度合併、答案更正的重新背、背過的仍算會');
}

let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過速背網頁測試'); process.exit(0); }
(async () => {
  const E = makeEnv(); E.sessEmail_ = s => (s === 'sess1' ? 'r3@example.com' : '');
  E.surgApi_({ sess: 'sess1', action: 'surg.upload', exam: 'surg', kind: 'mcq', rows: bank().concat([f(11, 'B', { year: '114' })]) });
  const b = await chromium.launch(), page = await b.newPage({ viewport: { width: 390, height: 844 } }), errs = [], calls = []; let down = false;
  page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url()); if (u.hostname === 'site.test') { const fp = path.join(__dirname, '..', decodeURIComponent(u.pathname)); return require('fs').existsSync(fp) ? route.fulfill({ path: fp }) : route.abort(); }   // 用 http 開頁：file:// 重新整理時偶爾整個 localStorage 變空 if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') { const x = JSON.parse(route.request().postData()); calls.push(x.action); if (down && x.action === 'surg.marks') return route.abort(); try { return J({ ok: true, value: E.surgApi_(x) }); } catch (e) { return J({ ok: false, err: e.message }); } }
    return J({ ok: true, value: { on: true, client: 'fake', email: 'r3@example.com' } });
  });
  await page.addInitScript(() => localStorage.setItem('or:auth', JSON.stringify({ token: 'sess1', me: { email: 'r3@example.com', name: '測試' }, exp: Date.now() + 864e5 })));
  const U = 'http://site.test/surg.html?exam=surg';
  await page.goto(U); await page.waitForFunction(() => X && year === '115' && X.phase === 'look');
  const T = await page.textContent('#main');
  assert.ok(/先看答案（6 題）/.test(T) && /全選/.test(T) && /只有 C 不選：丙2/.test(T) && /勾選的 6 題全部背會＝85.7 分/.test(T), T.slice(0, 400));
  assert.ok(!(await page.isVisible('[data-act=xyear]'))); ok('預設背最新年度（115 年 6 題），114 年的不出');
  // 照甄審原則排的計畫
  const plan = () => page.textContent('.card:has(#fdate)'), day = n => new Date(Date.now() + 288e5 + n * 864e5).toISOString().slice(0, 10);
  assert.ok(/推估的 10\/\d/.test(await plan()) && /等 11\d 年題庫/.test(await plan()), '沒填日期用推估；題庫比考試年度舊會提醒');
  assert.deepStrictEqual(await page.evaluate(() => [{}, { m: 3, o: 2, c: 10, a: 1 }, { m: 1, o: 1, c: 1 }, { o: 2, c: 2 }].map(pBonus)), [0, 8, 4.5, 5], '加分上限');
  await page.fill('#fdate', day(4)); await page.waitForSelector('text=還有 4 天');
  // 4 天後若已跨年（例如 12/28 以後），考試年度變 116、假題庫只有 115 年：其他複選要等新題庫，只排單選＋好背的複選 6 題÷3 天＝2 題
  const per4 = +day(4).slice(0, 4) - 1911 > 115 ? 2 : 3; assert.ok(new RegExp(`今天：背會 ${per4} 題.*單選優先`).test(await plan()), await plan());
  await page.fill('#fdate', day(0)); await page.waitForSelector('text=今天考試');
  await page.click('text=筆試加分試算'); await page.selectOption('[data-pb=a]', '1'); await page.waitForSelector('text=等於筆試考 59 分'); 
  await page.fill('#fdate', ''); await page.waitForSelector('text=還沒公告'); if (process.env.SHOT) { await page.click('text=每個階段'); await page.screenshot({ path: process.env.SHOT + '5.png', fullPage: true }); } ok('外專計畫：每天題數、階段、推估日期、加分試算');
  await page.selectOption('#fyear', ''); await page.waitForSelector('text=先看答案（7 題）'); assert.ok(await page.isVisible('text=只背今年題庫：115 年（7 題'), '選全部年度時可以一鍵回到今年');
  await page.reload(); await page.waitForSelector('text=先看答案（7 題）'); assert.strictEqual(await page.inputValue('#fyear'), '', '自己選的全部年度會記住');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '1.png', fullPage: true });
  await page.click('.xq >> nth=0'); await page.waitForSelector('.xi .exp'); ok('外專入口打開就是速背：只有題目和答案，點開看詳解');
  await page.click('[data-act=xgo]');
  const cur = () => page.evaluate(() => ({ i: X.i, n: X.test.length, ans: X.test[X.i].ans, multi: X.test[X.i].multi, len: X.test[X.i].opts.length }));
  down = true; let wrong = 0, seen = 0, again = 0;
  for (;;) {
    const ph = await page.evaluate(() => X.phase); if (ph !== 'test') break;
    const q = await cur(); seen++; if (await page.isVisible('text=剛剛錯的')) again++;
    if (!wrong && !q.multi) { wrong = 1; await page.click('[data-act=xno]'); await page.waitForSelector('.verdict.no'); if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '2.png', fullPage: true }); await page.click('[data-act=xnext]'); }
    else {
      if (q.multi && q.ans.length >= q.len - 1) { await page.click('[data-act=xall]'); for (const L of 'ABCDE') if (!q.ans.includes(L)) await page.click(`[data-xp=${L}]`); }
      else for (const L of q.multi ? q.ans : q.ans[0]) await page.click(`[data-xp=${L}]`);
      if (q.multi) await page.click('[data-act=xsend]'); await page.waitForSelector('.verdict.ok');
      await page.waitForFunction(i => X.i !== i, q.i);
    }
    assert.ok(seen < 20);
  }
  assert.deepStrictEqual([seen, again], [8, 1], '錯的同一輪會再考');
  await page.waitForSelector('text=一次就對 6 題，錯 1 題'); assert.strictEqual(await page.evaluate(() => JSON.parse(localStorage['surg:xp']).length), 7, '斷線時成績留在本機');
  ok('考一輪：單選點一下、全選再點掉不選的；錯的隔幾題再考；斷線不掉成績');
  down = false; await page.reload(); await page.waitForFunction(() => (JSON.parse(localStorage['surg:xp'] || '[]')).length === 0);
  for (let i = 0; i < 50 && E.sheets['狀態'].data.length < 8; i++) await page.waitForTimeout(50);
  assert.strictEqual(E.sheets['狀態'].data.length, 8, '重新打開後補送');
  await page.waitForFunction(() => X && X.phase === 'test'); assert.strictEqual((await cur()).n, 1, '錯的那題直接再考');
  await page.keyboard.press((await cur()).ans[0]); await page.waitForSelector('text=一次就對 1 題'); await page.waitForSelector('text=87.5');
  await page.keyboard.press('Enter'); await page.waitForSelector('text=今天都背完了');
  await page.click('[data-act=xhard]'); await page.waitForSelector('text=先看答案（1 題）'); assert.ok(/只選 A、B/.test(await page.textContent('.xa')));
  await page.click('[data-xk="1"]'); await page.click('[data-xk="2"]'); await page.waitForSelector('text=勾選的 1 題'); await page.click('[data-xk="3"]'); assert.ok(await page.isVisible('[data-xk="3"].on'), '至少留一類');
  ok('補送成績、分數更新、背完可以加其他複選；鍵盤可用');
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); assert.deepStrictEqual(errs, []);
  // ATLS：理解練習（沒有速背）
  E.surgApi_({ sess: 'sess1', action: 'surg.upload', exam: 'atls', kind: 'mcq', rows: [f(31, 'B', { topic: '休克', year: '' }), f(32, 'B', { topic: '休克', year: '' })] });
  E.surgApi_({ sess: 'sess1', action: 'surg.upload', exam: 'atls', kind: 'note', rows: [{ topic: '休克', text: '（假重點）休克' }, { topic: '胸部創傷', text: '（假重點）胸部' }] });
  await page.goto(U.replace('exam=surg', 'exam=atls')); await page.waitForSelector('[data-pick=B]');
  assert.deepStrictEqual(await page.evaluate(() => [tab, !!document.querySelector('#tabs a[href="#fast"]')]), ['today', false], 'ATLS 打開是理解練習、沒有速背');
  await page.waitForSelector('text=今天：休克'); await page.click('[data-act=ptop]'); await page.waitForFunction(() => topic === '休克' && D); await page.waitForSelector('[data-pick=B]');
  await page.click('[data-pick=B]'); await page.waitForSelector('text=先別看解析'); assert.ok(!(await page.isVisible('.exp')), '先不給解析');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '3.png', fullPage: true });
  await page.click('[data-act=uexp]'); await page.waitForSelector('.exp'); await page.waitForSelector('text=（假重點）休克'); assert.ok(!(await page.isVisible('text=（假重點）胸部')), '只列同主題重點');
  if (process.env.SHOT) await page.screenshot({ path: process.env.SHOT + '4.png', fullPage: true });
  await page.click('[data-act=uno]'); await page.waitForSelector('text=已放進錯題本'); await page.click('[data-act=next]'); await page.click('[data-pick=A]'); await page.click('[data-act=uexp]');
  assert.ok(!(await page.isVisible('[data-act=uno]')), '答錯的不用再標');
  await page.click('nav >> text=錯題'); await page.waitForSelector('text=答錯過、還沒穩定答對的題目（2 題');
  await page.goto('http://site.test/surg.html#fast'); await page.waitForSelector('#ex'); await page.click('[data-exam=surg]').catch(() => {}); await page.click('nav >> text=速背'); await page.waitForFunction(() => tab === 'fast' && X);
  await page.click('[data-exam=atls]'); await page.waitForSelector('[data-pick]'); assert.strictEqual(await page.evaluate(() => tab + location.hash), 'today#today', '從速背切到 ATLS 會換到理解練習');
  await page.click('[data-exam=surg]'); ok('ATLS：先說原因再看解析與同主題重點，說不出原因的再練；沒有速背');
  // 明年上傳 116 年：沒自己選過年度的人自動換過去
  await page.evaluate(() => { localStorage.removeItem('surg:year:surg'); localStorage.removeItem('surg:xk:surg'); localStorage.setItem('surg:ny:surg', '"115"'); });
  E.surgApi_({ sess: 'sess1', action: 'surg.upload', exam: 'surg', kind: 'mcq', rows: [f(5, 'B', { year: '116' }), f(21, 'A', { year: '116' })] });
  await page.goto(U); await page.waitForFunction(() => year === '116' && X && X.phase === 'look'); assert.ok(await page.isVisible('text=第 21 題')); ok('上傳 116 年後自動改背 116 年，115 年背過的仍算會');
  assert.deepStrictEqual(errs, []);
  await b.close(); console.log('速背測試全部通過');
})().catch(e => { console.error(e); process.exit(1); });
