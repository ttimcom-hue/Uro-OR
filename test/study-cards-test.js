// 測試專科讀書「單字卡」分頁：瀏覽器整頁操作，後端用真的 Study.gs 跑在假的試算表上（test/study-env.js）。
// 挑卡（保留／不要／全部保留）、複習（看答案、1～4 評分、再一次會再出現）、刷完自動勾 Anki、從知識庫產生卡片。
// 全部是假資料，不連網。用法：node test/study-cards-test.js
const path = require('path'), assert = require('assert');
const { makeEnv } = require('./study-env.js');
const file = path.join(__dirname, '..', 'study.html');
let n = 0;
const ok = name => { n++; console.log('✓ ' + name); };

(async () => {
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過瀏覽器測試）'); return; }
  const E = makeEnv({ img: true, props: { STUDY_NOTION_TOKEN: 'tok', STUDY_NOTION_ROOT: 'abcd0000000000000000000000000001' } });
  E.studySetup();
  E.sessEmail_ = s => (s === 'sess1' ? 'r3@example.com' : '');
  E.sheets['必背'].data.push([0, '尿酸結石', '鹼化尿液 pH 6.0–6.5（假資料）', '', 'AI 整理', '結石'], [0, '🧠 COLA 口訣', 'Cystine、Ornithine、Lysine、Arginine', '', '口訣', '結石'],
    [0, 'BCG 禁忌', '肉眼血尿、TURBT 後 2 週內', '', 'AI 整理', '腎臟／輸尿管／膀胱腫瘤']);
  // 假的 Notion：目錄頁有 Ch 97，章節頁有一段內容
  const rt = t => [{ plain_text: t }];
  const blocks = { abcd0000000000000000000000000001: [{ id: '97979797-9797-9797-9797-979797979797', type: 'child_page', child_page: { title: 'Ch 97 : Ureteral Calculi' } }],
    '97979797979797979797979797979797': [{ id: 'h1', type: 'heading_1', heading_1: { rich_text: rt('URETERAL CALCULI (輸尿管結石)') } }, { id: 'q', type: 'paragraph', paragraph: { rich_text: rt('一頁速記') } }, { id: 'qt', type: 'table', has_children: true, table: {} }, { id: 'p', type: 'paragraph', paragraph: { rich_text: rt('Tamsulosin 對遠端輸尿管結石有效（假資料）。'.repeat(20)) } }],
    qt: [['主題', '重點'], ['MET', '假速記甲 <i>'], ['URS', '假速記乙']].map((c, i) => ({ id: 'r' + i, type: 'table_row', table_row: { cells: c.map(rt) } })) };
  E.UrlFetchApp = { fetch: url => { const m = url.match(/blocks\/([^/]+)\/children/); return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ results: (m && blocks[m[1]]) || [], has_more: false }) }; } };
  E.aiCall_ = () => ({ cards: [{ front: 'MET 用什麼藥？', back: 'tamsulosin' }] });
  const actions = [];

  const browser = await chromium.launch();
  const page = await browser.newPage(process.env.DARK ? { colorScheme: 'dark' } : {});
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url());
    if (u.protocol === 'file:') return route.continue();
    if (/pmc-oa-opendata/.test(u.hostname)) return route.fulfill(process.env.GIMG ? { path: process.env.GIMG } : { contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="40" height="30"/>' });
    if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') {
      const b = JSON.parse(route.request().postData());
      actions.push(b.action);
      try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.studyApi_(b))) }); } catch (e) { return J({ ok: false, err: e.message }); }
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
  await page.goto('file://' + file + '#cards');
  await page.waitForSelector('text=待挑（3）');
  assert.ok(await page.isVisible('nav >> text=單字卡'), '分頁列有單字卡');
  assert.ok(await page.isDisabled('[data-cd=start]'), '還沒保留卡不能開始');
  ok('單字卡分頁：必背自動成為 3 張待挑的卡');

  await page.click('[data-w=cand]');
  await page.waitForSelector('text=COLA 口訣');
  await page.click('.rv:has-text("BCG 禁忌") [data-cc=drop]');
  await page.waitForSelector('.rv:has-text("BCG 禁忌")', { state: 'detached' });
  await page.click('[data-cc=keepall]');
  await page.waitForSelector('text=▶ 開始複習（2 張）');
  assert.deepStrictEqual(E.sheets['卡片狀態'].data.slice(1).map(r => r[2]).sort(), ['不要', '保留', '保留']);
  ok('挑卡：不要一張、其餘全部保留 → 2 張新卡');

  await page.screenshot({ path: process.env.SHOT || path.join(require('os').tmpdir(), 'study-cards.png'), fullPage: true });
  await page.click('[data-cd=start]');
  await page.waitForSelector('text=看答案');
  const first = await page.textContent('.qtext');
  await page.keyboard.press(' ');
  await page.waitForSelector('[data-cg="0"]');
  await page.keyboard.press('1');                     // 再一次 → 排到最後
  await page.waitForSelector('text=剩 2 張');
  await page.click('[data-cd=show]'); await page.click('[data-cg="2"]');
  await page.waitForSelector('text=剩 1 張');
  assert.strictEqual(await page.textContent('.qtext'), first, '按「再一次」的卡最後再出一次');
  await page.click('[data-cd=show]'); await page.click('[data-cg="3"]');
  await page.waitForSelector('text=今天的卡刷完了');
  await page.waitForFunction(() => true);
  assert.deepStrictEqual(E.sheets['卡片紀錄'].data.slice(1).map(r => r[3]), [0, 2, 3]);
  await page.waitForTimeout(300);
  assert.ok(actions.includes('study.anki'), '刷完自動勾 Anki 已完成');
  assert.strictEqual(E.sheets['每日'].data[1][4], true);
  ok('複習：空白鍵看答案、1～4 評分、再一次會再出現、刷完自動勾 Anki');

  await page.click('[data-cd=back]');
  await page.waitForSelector('#cgch');
  await page.click('[data-cd=gen]');
  await page.waitForSelector('text=MET 用什麼藥？');
  assert.strictEqual(E.sheets['卡片'].data[1][2], 'MET 用什麼藥？');
  assert.ok(await page.isVisible('.rv:has-text("MET 用什麼藥？") >> text=AI'), 'AI 卡排在待挑最前面');
  ok('從知識庫 Ch 97 產生卡片，出現在待挑的卡');

  await page.click('[data-w=skipped]');
  await page.waitForSelector('.rv:has-text("BCG 禁忌")');
  await page.click('.rv:has-text("BCG 禁忌") [data-cc=keep]');
  await page.waitForSelector('.rv:has-text("BCG 禁忌")', { state: 'detached' });
  assert.strictEqual(E.sheets['卡片狀態'].data.find(r => r[2] && E.studyCards_(E.studySS_(), {}).find(c => c.id === r[1] && c.front === 'BCG 禁忌'))[2], '保留');
  ok('按過不要的可以找回來改成保留');

  // 計畫連結 #cards-97：自動從筆記「一頁速記」帶入卡片，不用先挑就能考自己；複習時貼標籤
  await page.evaluate(() => { location.hash = 'cards-97'; });
  await page.waitForSelector('text=▶ 考自己（3 張）');
  assert.strictEqual(await page.inputValue('#cdch'), '97');
  assert.ok(await page.isVisible('a:has-text("讀這章筆記")'));
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-deck.png', fullPage: true });
  await page.click('[data-cd=start]'); assert.ok(/輸尿管結石：MET/.test(await page.textContent('.qtext')));
  await page.click('[data-cd=show]'); assert.ok(await page.isVisible('text=假速記甲 <i>'), '背面有跳脫');
  await page.click('[data-ctag=易錯]'); await page.waitForSelector('[data-ctag=易錯][aria-pressed=true]');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-tag.png', fullPage: true });
  await page.click('[data-cg="2"]'); await page.click('[data-cd=stop]');
  await page.waitForSelector('text=・學過 1・');
  const st = E.sheets['卡片狀態'].data.find(r => r[9] === '易錯'); assert.ok(st && st[2] === '保留' && st[6] === 1, '評分後標籤還在');
  ok('章節卡：從 Notion 一頁速記帶入、直接考自己、貼標籤');

  // #quiz-97：只練這一章 → 沒題目請 AI 出 → 作答後核對；待審的題不進每日
  E.aiCall_ = () => ({ items: [1, 2].map(i => ({ question: '章節假題 ' + i, options: ['甲', '乙', '丙', '丁', '戊'], answer: 'A', explanation: '假解析', source: 'Ch 97' })) });
  await page.click('a[href="#quiz-97"]'); await page.waitForSelector('text=這章還沒有題目');
  await page.click('[data-act=quizgen]'); await page.waitForSelector('text=第 1 / 2 題');
  await page.keyboard.press('a'); await page.waitForSelector('text=還沒核對');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-quiz.png', fullPage: true });
  await page.click('[data-act=dok]'); await page.waitForSelector('text=已放進我的題庫');
  await page.click('[data-act=next]'); await page.keyboard.press('a'); await page.click('[data-act=dno]'); await page.waitForSelector('text=已刪掉');
  assert.deepStrictEqual(E.sheets['題目'].data.filter(r => /章節假題/.test(r[5])).map(r => r[12]), ['啟用']);
  await page.click('[data-act=notopic]'); await page.waitForSelector('text=Ch 97 Surgical', { state: 'detached' });
  await page.reload(); await page.waitForSelector('text=每日任務'); assert.ok(!await page.isVisible('[data-act=quizgen]'), '回到每日');
  await page.goto('file://' + file + '#quiz-97'); await page.reload(); await page.waitForSelector('text=這章今天沒有要做的題目了');
  { const L = E.sheets['題目'].data; for (let i = L.length; i-- > 1;) if (/章節假題/.test(L[i][5])) L.splice(i, 1); } E.sheets['作答'].data.length = 1; E.sheets['狀態'].data.length = 1; E.sheets['每日'].data.length = 1;
  await page.evaluate(() => { location.hash = 'cards-97'; }); await page.waitForSelector('text=讀這章筆記');
  ok('章節模擬題：只練一章、AI 出題、作答後核對、回到每日題目');

  // 筆記：#read-97 讀 Notion 內容，點一段記重點、圈選、註記、做成卡片
  await page.evaluate(() => { location.hash = 'read-97'; });
  await page.waitForSelector('#rdbody tr.hl:has-text("假速記甲 <i>")');
  await page.click('#rdbody tr.hl:has-text("假速記甲")'); await page.waitForSelector('#rdbody tr.hl.on:has-text("假速記甲")');
  await page.click('#rdbody tr.hl:has-text("假速記乙")'); await page.click('#rdbody tr.hl:has-text("假速記乙")');   // 記了又取消
  await page.evaluate(() => { const p = [...document.querySelectorAll('#rdbody p.hl')].pop().firstChild, r = document.createRange(); r.setStart(p, 0); r.setEnd(p, 10); const s = getSelection(); s.removeAllRanges(); s.addRange(r); });
  await page.click('#selbar button'); await page.waitForSelector('#rdbody p.hl.part');
  await page.evaluate(() => hlQ); assert.strictEqual(await page.textContent('#hlall'), '2');
  assert.deepStrictEqual(E.sheets['重點'].data.slice(1).map(r => [r[1], r[2], r[3]]), [['r3@example.com', 97, 'MET｜假速記甲 <i>'], ['r3@example.com', 97, 'Tamsulosin']]);
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-read.png', fullPage: true });
  await page.click('.card >> [data-rd=mine] >> nth=0'); await page.fill('[data-hn="0"]', '我的話'); await page.fill('#hlnew', '自己寫的一條'); await page.click('[data-rd=add]');
  await page.waitForSelector('text=複製全部（3 條）'); await page.evaluate(() => hlQ);
  assert.deepStrictEqual(E.sheets['重點'].data.slice(1).map(r => r[4]), ['我的話', '', '']);
  assert.ok(/## Ch 97 [^\n]*\n- MET｜假速記甲 <i>\n  - 📝 我的話\n- Tamsulosin\n- 自己寫的一條/.test(await page.evaluate(() => hlMd(hlMine()))));
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-notes.png', fullPage: true });
  await page.click('[data-rd=del][data-i="2"]'); await page.evaluate(() => hlQ); assert.strictEqual(E.sheets['重點'].data.length, 3);
  await page.click('[data-rd=card][data-i="0"]'); await page.waitForSelector('#cform');
  assert.strictEqual(await page.inputValue('[data-cf=back]'), 'MET｜假速記甲 <i>\n我的話'); await page.click('[data-cd=cancel]');
  await page.waitForSelector('text=讀這章筆記');
  ok('筆記：點一段記重點、再點取消、圈選、註記、自己寫、做成卡片');

  // 自己做一張卡 → 依標籤篩選 → 翻一遍不計分 → 改、刪
  await page.click('[data-cd=new]'); await page.fill('[data-cf=front]', '我的假問題 <b>'); await page.fill('[data-cf=back]', '我的假答案');
  await page.click('#cform [data-ctag=考前再看]'); assert.strictEqual(await page.inputValue('[data-cf=front]'), '我的假問題 <b>');
  await page.click('[data-cd=save]'); await page.waitForSelector('#cform', { state: 'detached' });
  await page.waitForSelector('#cdtag option[value=考前再看]', { state: 'attached' });
  await page.selectOption('#cdtag', '考前再看'); await page.waitForSelector('text=▶ 考自己（1 張）');
  const logs = E.sheets['卡片紀錄'].data.length;
  await page.click('[data-cd=browse]'); await page.waitForSelector('text=我的假問題 <b>'); await page.keyboard.press(' '); await page.waitForSelector('text=我的假答案'); await page.keyboard.press(' ');
  await page.waitForSelector('text=沒有計分'); assert.strictEqual(E.sheets['卡片紀錄'].data.length, logs);
  await page.click('[data-cd=back]'); await page.click('[data-w=mine]'); await page.click('[data-cc=edit]'); await page.fill('[data-cf=back]', '改過的答案'); await page.click('[data-cd=save]');
  await page.waitForSelector('#cform', { state: 'detached' }); assert.ok(E.sheets['卡片'].data.some(r => r[1] === '自製' && r[3] === '改過的答案'));
  if (process.env.GSHOT) { await page.waitForTimeout(200); await page.screenshot({ path: process.env.GSHOT + '-mine.png', fullPage: true }); }
  await page.click('[data-cc=del]'); await page.waitForSelector('text=這裡沒有卡');
  ok('自己做卡：標籤篩選、翻一遍不計分、修改、刪除');

  // 題庫：NotebookLM 出題指令、貼回回覆、上傳到個人題庫
  await page.evaluate(() => { location.hash = 'bank'; });
  await page.waitForSelector('text=一鍵 AI 出題');
  await page.click('details:has([data-b2=nbp][data-k=mcq]) summary');
  await page.fill('#nbpaste-mcq', '以下是題目：\n```csv\n題目,A,B,C,D,E,答案,主題,解析,出處\n假 NotebookLM 題？,甲,乙,丙,丁,戊,C,結石,因為丙,EAU 假指引 p.3\n```');
  await page.click('[data-b2=paste][data-k=mcq]');
  await page.waitForSelector('text=讀到 1 題');
  await page.click('[data-b2=up]');
  await page.waitForSelector('text=上傳完成：新增 1');
  const qrow = E.sheets['題目'].data.find(r => /假 NotebookLM 題/.test(r[5]));
  assert.ok(qrow && qrow.join('|').includes('EAU 假指引 p.3'), '出處存進題目');
  ok('題庫：NotebookLM 回覆貼上讀取、上傳到個人題庫');
  E.aiCall_ = () => ({ items: [{ question: '假一鍵題？', options: ['甲', '乙', '丙', '丁', '戊'], answer: 'D', explanation: '因為丁', source: 'Campbell Ch 97' }] });
  await page.selectOption('#qgt', '結石'); await page.selectOption('#qgn', '5');
  await page.click('[data-qg=gen]');
  await page.waitForSelector('text=待審（1 題）');
  assert.ok(await page.isVisible('text=Campbell Ch 97'));
  await page.click('[data-qg=ok]');
  await page.waitForSelector('text=待審（1 題）', { state: 'detached' });
  assert.strictEqual(E.sheets['題目'].data.find(r => r[5] === '假一鍵題？')[12], '啟用');
  ok('題庫：一鍵出題 → 待審 → 採用');
  await page.waitForSelector('#qgt');   // 採用後要回到題庫頁，不能停在「載入中…」
  // 有參考筆記時下拉選單多「最近試驗與指引筆記」，選了就送 ref
  const gen0 = E.studyQGen_; let sent = null;
  E.studyQGen_ = (email, b) => { sent = b; return { added: 0, via: '試驗與指引筆記', public: false }; };
  assert.strictEqual(await page.locator('#qgc option[value=ref]').count(), 0, '沒有參考筆記就不出現');
  await page.evaluate(() => { CH = { list: [], refs: ['結石'] }; render(); });
  await page.selectOption('#qgt', '結石'); await page.selectOption('#qgc', 'ref'); await page.selectOption('#qgn', '5');
  await page.click('[data-qg=gen]');
  await page.waitForSelector('text=依據：試驗與指引筆記');
  assert.deepStrictEqual([sent.ref, sent.ch, sent.topic], [true, 0, '結石']);
  E.studyQGen_ = gen0;
  ok('題庫：選「最近試驗與指引筆記」只從參考筆記出題');

  // 遊戲化：今日頁有等級條與每日任務；答題跳 +XP；進度頁有成就
  for (let i = 0; i < 25; i++) E.sheets['作答'].data.push(['2026-12-02 09:00:00', 'r3@example.com', 'old' + i, '每日', 'A', '對', 3]);
  await page.goto('file://' + file + '#today'); await page.reload();
  await page.waitForSelector('.gbar');
  assert.ok(/LV\s*\d/.test(await page.textContent('.gbar')), '等級條');
  await page.waitForSelector('text=每日任務');
  if (await page.$('[data-opt]')) { await page.click('[data-opt]'); await page.waitForSelector('.gfx'); assert.ok(/\+\d+ XP/.test(await page.textContent('.gfx'))); }
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-today.png', fullPage: true });
  await page.goto('file://' + file + '#prog'); await page.reload();
  await page.waitForSelector('text=🏆 成就');
  assert.ok(await page.isVisible('.gbadge:not(.lock) >> text=百題斬') === false && await page.isVisible('.gbadge:not(.lock) >> text=初試身手'), '已解鎖的成就亮起來');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-prog.png', fullPage: true });
  ok('遊戲化：等級條、每日任務、答題 +XP、進度頁成就');

  // 每週魔王：出戰 → 只出那一類、答對扣血；進度頁有熱力圖
  for (let i = 1; i <= 8; i++) E.sheets['題目'].data.push(['bs' + i, 'mcq', 97, '', '結石', '魔王假題 ' + i, JSON.stringify(['甲', '乙', '丙']), 'A', '假解析', '', '', '', '啟用']);
  await page.goto('file://' + file + '#today'); await page.reload();
  await page.waitForSelector('.gboss');
  const hp = async () => +(await page.textContent('.gboss b.t'));
  const h0 = await hp();
  await page.click('.gboss [data-act=practice]'); await page.waitForSelector('text=主題練習：結石');
  await page.waitForSelector('.gboss');
  while (!/魔王假題/.test(await page.textContent('.qtext'))) { await page.keyboard.press('a'); await page.click('[data-act=next]'); }
  const h1 = await hp(); assert.ok(h1 <= h0);
  await page.keyboard.press('a'); await page.waitForSelector('.gfx:has-text("魔王剩")');
  assert.strictEqual(await hp(), h1 - 1);
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-boss.png', fullPage: true });
  await page.goto('file://' + file + '#prog'); await page.reload();
  await page.waitForSelector('.gheat'); assert.ok(await page.isVisible('text=值班保護'));
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-prog.png', fullPage: true });
  ok('每週魔王：出戰、答對扣血；讀書熱力圖');

  // 猜的＋答錯再練
  E.sheets['題目'].data.length = 1; E.sheets['狀態'].data.length = 1; E.sheets['作答'].data.length = 1;
  for (let i = 1; i <= 3; i++) E.sheets['題目'].data.push(['rw' + i, 'mcq', 97, '', '結石', '再練假題 ' + i, JSON.stringify(['甲', '乙', '丙']), 'A', '假解析', '', '', '', '啟用']);
  await page.evaluate(() => Object.keys(localStorage).filter(k => k.startsWith('study:c:')).forEach(k => localStorage.removeItem(k)));
  await page.goto('file://' + file + '#today'); await page.reload();
  await page.waitForSelector('text=第 1 / 3 題');
  await page.keyboard.press('a'); await page.click('[data-act=guess]'); await page.waitForSelector('text=猜的，明天再出一次');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-guess.png', fullPage: true });
  await page.click('[data-act=next]'); await page.keyboard.press('b');
  assert.strictEqual(await page.$('[data-act=guess]'), null, '答錯沒有「猜的」');
  await page.click('[data-act=next]'); await page.keyboard.press('a'); await page.click('[data-act=next]');
  await page.click('text=答錯和猜的 2 題再練一次');
  const logged = E.sheets['作答'].data.length;
  await page.click('[data-rw=B]'); await page.waitForSelector('text=還不熟'); await page.click('[data-act=rwnext]');
  await page.click('[data-rw=A]'); await page.click('[data-act=rwnext]');
  await page.waitForSelector('text=還剩 1 題'); await page.keyboard.press('1'); await page.keyboard.press('Enter');
  await page.waitForSelector('text=2 題都做對了');
  await page.click('[data-act=rwend]'); await page.waitForSelector('text=這一輪完成 3 題');
  await page.waitForTimeout(300);
  assert.strictEqual(E.sheets['作答'].data.length, logged, '再練不寫作答紀錄');
  assert.strictEqual(E.sheets['狀態'].data.slice(1).filter(r => r[2] === 1).length, 3);
  ok('今日：標記猜的、答錯再練到會（不寫紀錄）');

  // 計畫填考試日期 → 今日出現衝刺
  await page.evaluate(() => { location.hash = 'plan'; }); await page.waitForSelector('#gexam');
  const exam = E.studyAddDays_(E.studyToday_(), 20);
  await page.fill('#gexam', exam); await page.click('summary:has-text("調整每週目標")'); await page.fill('#gq', '33');
  await page.evaluate(() => render());   // 背景更新剛好在填寫途中重畫頁面
  assert.strictEqual(await page.inputValue('#gexam'), exam, '重畫後還沒儲存的考試日期要留著');
  assert.strictEqual(await page.inputValue('#gq'), '33', '重畫後還沒儲存的每週題數要留著');
  await page.evaluate(() => { load(); });   // 今日還在讀取時儲存，也要再讀一次
  await page.click('[data-act=examsave]');
  await page.waitForSelector('text=改回科內預設');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-plan.png', fullPage: true });
  await page.evaluate(() => { location.hash = 'today'; }); await page.waitForSelector('text=考前總複習：剩 20 天');
  assert.ok(/20 天/.test(await page.textContent('#hsub')));
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-sprint.png', fullPage: true });
  ok('考前衝刺：填自己的考試日期，今日出現總複習');

  // 影像：不用先上傳就有內建的公開影像；看答案前不顯示出處，答案分行、原論文可以點
  await page.evaluate(() => { location.hash = 'img'; }); await page.waitForSelector('text=內建的圖來自公開授權');
  await page.selectOption('#imk', '超音波'); await page.selectOption('#imt', '外傷'); await page.click('[data-act=imgnext]');
  await page.waitForSelector('img[alt=練習影像]');
  assert.ok(!/doi\.org|原論文/.test(await page.innerHTML('#main')), '看答案前不洩漏論文');
  await page.click('[data-act=imgshow]'); await page.waitForSelector('text=看圖：');
  assert.ok(/^https:\/\/doi\.org\/10\./.test(await page.getAttribute('#main .src a', 'href')));
  assert.ok(/CC BY/.test(await page.textContent('#main .src')));
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-img.png', fullPage: true });
  await page.click('[data-act=imgok][data-ok="1"]'); await page.waitForSelector('[data-act=imgshow]');
  assert.ok(E.sheets['狀態'].data.some(r => /^pmc/.test(r[1]) && r[2] === 1), '記進複習排程');
  ok('影像：內建公開影像、看答案才給出處、記進複習');

  // 科內影像：圖由後端讀；第一次讀失敗可以重試；題目選項換行
  E.sheets['科內影像'].data.push(['zz1', 'drive:fakeZip_00001/a.jpg', '外傷', '結石分析', '假題目：何者正確？\n(A) 甲\n(B) 乙', 'B。\n看圖：假。\n考點：假。', '假出處', '', '啟用', '']);
  let fails = 1; const B = { getName: () => 'a.jpg', getBytes: () => '', setContentType() { return this; } };
  E.DriveApp = { getFileById: () => { if (fails-- > 0) throw new Error('暫時忙線'); let n = 0; return { getParents: () => ({ hasNext: () => !n, next: () => { n = 1; return { getName: () => '專科讀書 科內影像' }; } }), getBlob: () => B }; } };
  E.Utilities.unzip = () => [B]; E.Utilities.base64Encode = () => process.env.GIMG ? require('fs').readFileSync(process.env.GIMG).toString('base64') : 'R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7';
  await page.click('[data-act=imgback]'); await page.selectOption('#imt', '外傷'); await page.selectOption('#imk', '結石分析'); await page.click('[data-act=imgnext]');
  await page.click('[data-act=imgpic]'); await page.waitForSelector('img[alt=練習影像][src^="data:image/jpeg"]');
  assert.ok(/何者正確？\n\(A\) 甲\n/.test(await page.innerText('#main')), '選項分行');
  assert.ok(!/data:image/.test(await page.evaluate(() => JSON.stringify(localStorage))), '圖不存手機');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-pic.png', fullPage: true });
  ok('影像：科內影像由後端讀圖、失敗可重試、不存手機');

  assert.deepStrictEqual(errs, [], '沒有 JS 錯誤');
  await browser.close();
  console.log(`\n全部通過（${n} 項）`);
})().catch(e => { console.error(e); process.exit(1); });
