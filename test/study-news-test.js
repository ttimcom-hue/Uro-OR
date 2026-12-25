// 測試專科讀書「新證據」分頁（UroTrial 週報）：抓取、快照、失敗保留舊資料、指引變單字卡、錯題對應試驗、網頁跳脫。
// 全部是假資料，不連網。用法：node test/study-news-test.js
const path = require('path'), assert = require('assert');
const { makeEnv } = require('./study-env.js');
let n = 0; const ok = name => { n++; console.log('✓ ' + name); };
const src = [{ label: '原文', url: 'https://example.org/a' }, { label: '壞', url: 'javascript:alert(1)' }];
const trial = (name, disease, o) => Object.assign({ name, disease, date: '2026-01-01', title: name + ' 的問題？', phase: 'Phase III', n: 100, inclusion: '假收案', exclusion: '假排除', intervention: '假藥', control: '安慰劑', followup: '12 個月', result: '假結果 ' + name, caveat: '假限制', metric: '2 年存活', unit: '%', values: [60, 40], arms: ['治療', '對照'], sources: src, publication: '全文' }, o);
const DB = {
  '/api/trials': { reviewed: '2026-12-21', trials: [trial('甲試驗', '攝護腺癌', { date: '2026-12-01', intervention: 'enzalutamide 加 ADT' }), trial('乙試驗', '尿路結石', { values: null, arms: null }), trial('丙<img src=x onerror=window.XSS=1>', '膀胱功能與尿失禁', { values: [1, 'x'] })],
    weeklyReviews: { '2026-12-14': { records: ['乙試驗'] }, '2026-12-21': { records: ['甲試驗', '乙試驗'], currentWeek: ['甲試驗'] } } },
  '/api/guidelines': { items: [{ id: 'g1', org: 'EAU', topic: '尿路結石｜震波碎石', question: '假問題一？', prev: 'EAU 2025', version: 'EAU 2026', before: '舊建議', after: '新建議', evidence: '假證據', pearl: '帶走這點', trials: ['乙試驗', '不存在'], sources: src },
    { id: 'g2', org: 'AUA', topic: '射精障礙', question: '假問題二？', version: 'AUA 2026', after: '=1+1', sources: [] }] },
  '/highlight-details.json': [trial('甲試驗', '攝護腺癌'), trial('經典試驗', '腎癌', { date: '2018' })]
};
let down = false, calls = 0;
function setup() {
  const E = makeEnv(); E.studySetup();
  E.UrlFetchApp = { fetch: u => { calls++; const p = u.replace(/^https:\/\/[^/]+/, ''); return { getResponseCode: () => (down ? 500 : 200), getContentText: () => JSON.stringify(DB[p]) }; } };
  E.expire = () => E.CacheService.getScriptCache().remove('study:news:try');
  return E;
}
(async () => {
  const E = setup();
  let r = E.api('me', 'news');
  assert.strictEqual(r.trials.length, 4); assert.strictEqual(r.guides.length, 2);
  assert.strictEqual(r.trials[0].name, '甲試驗'); assert.strictEqual(r.trials[0].core, 1); assert.deepStrictEqual(r.added, ['甲試驗']);
  assert.deepStrictEqual(r.trials.map(t => t.topic).sort(), ['前列腺疾病含癌症', '排尿功能障礙＆女性泌尿', '結石', '腎臟／輸尿管／膀胱腫瘤'].sort());
  assert.deepStrictEqual(r.trials[0].sources.map(x => x.label), ['原文'], '只收 https');
  assert.ok(!r.trials.find(t => /^丙/.test(t.name)).values, '數字不對就不畫圖');
  assert.strictEqual(r.guides[0].topic, '結石'); assert.strictEqual(r.guides[1].topic, '男性學（含生殖）');
  ok('抓三份資料、精華不重複、主題對應、只收 https');

  const c0 = calls; E.api('other', 'news'); assert.strictEqual(calls, c0);
  assert.throws(() => E.api('', 'news'), /auth/);
  assert.strictEqual(E.api('guest', 'news').trials.length, 4);
  ok('6 小時內不重抓、要登入、外院也能看');

  down = true; E.expire(); r = E.api('me', 'news');
  assert.strictEqual(r.trials.length, 4); assert.strictEqual(r.stale, 1);
  down = false; const T0 = DB['/api/trials'].trials, H0 = DB['/highlight-details.json'];
  DB['/api/trials'].trials = T0.slice(0, 1); DB['/highlight-details.json'] = []; E.expire(); r = E.api('me', 'news');
  assert.strictEqual(r.trials.length, 4, '突然少一半以上不覆蓋'); assert.strictEqual(r.stale, 1);
  DB['/api/trials'].trials = T0.slice(0, 2); E.expire(); r = E.api('me', 'news');
  assert.strictEqual(r.trials.length, 2, '正常變少時多的列要清掉'); assert.strictEqual(r.stale, 0);
  DB['/api/trials'].trials = T0; DB['/highlight-details.json'] = H0; E.expire(); E.api('me', 'news');
  const X = setup(); down = true; assert.throws(() => X.api('me', 'news'), /還沒有資料/); down = false;
  ok('來源停擺或資料不完整：保留上次的快照');

  const id = r.guides[0].card, cards = () => E.sheets['卡片'].data.slice(1);
  assert.strictEqual(cards().length, 2, '重抓不會重複');
  assert.ok(/^新建議\n重點：帶走這點\nEAU 2025：舊建議$/.test(cards()[0][3]));
  assert.ok(!/^=/.test(String(cards()[1][3])), '不會變成公式');
  assert.strictEqual(E.api('me', 'cardDecide', { ids: [id], keep: true }).n, 1);
  assert.strictEqual(E.api('me', 'cards').fresh[0].id, id);
  DB['/api/guidelines'].items[0].after = '再改的建議'; cards()[1][1] = '停用'; DB['/api/guidelines'].items[1].after = '停用的不動'; E.expire(); E.api('me', 'news');
  assert.ok(/再改的建議/.test(cards()[0][3])); assert.ok(!/停用的不動/.test(cards()[1][3])); assert.strictEqual(cards().length, 2);
  ok('指引更新變單字卡：同一張更新、停用的不動');

  const N = E.studyNewsRows_(E.studySS_()), pc = '前列腺疾病含癌症';
  assert.strictEqual(E.studyNewsMatch_(N, pc, '攝護腺癌使用 Enzalutamide 的副作用？')[0].name, '甲試驗');
  assert.strictEqual(E.studyNewsMatch_(N, pc, 'BPH 使用 Enzalutamide？').length, 0, '同主題不同病');
  assert.strictEqual(E.studyNewsMatch_(N, '結石', 'Enzalutamide').length, 0);
  assert.strictEqual(E.studyNewsMatch_(N, pc, 'PSA 的正常值？').length, 0);
  ok('錯題對應試驗：同主題又提到同一種藥才算');

  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過瀏覽器測試）'); return; }
  E.sheets['考點'].data.push(['外傷', 1, '易', '超好', '假教科書', '假考點甲\n假考點乙 <b>', '假提醒']);
  E.sessEmail_ = s => (s === 'sess1' ? 'r3@example.com' : '');
  const browser = await chromium.launch(), page = await browser.newPage({ viewport: { width: 390, height: 844 } });
  const errs = []; page.on('pageerror', e => errs.push(String(e)));
  await page.route('**/*', async route => {
    const u = new URL(route.request().url()); if (u.protocol === 'file:') return route.continue();
    if (u.hostname !== 'script.google.com') return route.abort();
    const J = v => route.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (route.request().method() === 'POST') { try { return J({ ok: true, value: JSON.parse(JSON.stringify(E.studyApi_(JSON.parse(route.request().postData())))) }); } catch (e) { return J({ ok: false, err: e.message }); } }
    const a = u.searchParams.get('action');
    if (a === 'authcfg') return J({ ok: true, value: { on: true, client: 'fake' } });
    if (a === 'me') return J({ ok: true, value: { email: 'r3@example.com', name: '測試' } });
    return J({ ok: false, err: 'fake' });
  });
  await page.addInitScript(() => { localStorage.setItem('or:auth', JSON.stringify({ token: 'sess1', me: { email: 'r3@example.com', name: '測試' }, exp: Date.now() + 864e5 })); window.alert = m => { throw new Error(m); }; });
  await page.goto('file://' + path.join(__dirname, '..', 'study.html') + '#news');
  await page.waitForSelector('.nwg');
  assert.strictEqual(await page.locator('.nwg').count(), 2);
  await page.click('.nwg:has-text("假問題一") summary');
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-guide.png' });
  await page.click('.nwg:has-text("假問題一") [data-nw=card]'); await page.waitForSelector('text=✓ 已加入單字卡');
  await page.click('.nwg:has-text("假問題一") [data-nw=trial]'); await page.waitForSelector('.nwt');
  assert.strictEqual(await page.locator('.nwt').count(), 1); assert.ok(await page.isVisible('.nwt:has-text("乙試驗")'));
  await page.fill('#nwq', ''); assert.strictEqual(await page.locator('.nwt').count(), 4);
  assert.ok(await page.evaluate(() => document.activeElement.id === 'nwq'), '打字不會失焦');
  await page.selectOption('#nwtopic', pc); assert.strictEqual(await page.locator('.nwt').count(), 1);
  await page.click('.nwt summary'); assert.ok(await page.isVisible('text=60%'));
  if (process.env.GSHOT) await page.screenshot({ path: process.env.GSHOT + '-trial.png' });
  await page.selectOption('#nwtopic', ''); await page.click('[data-nw=new]'); assert.strictEqual(await page.locator('.nwt').count(), 1);
  // 計畫分頁的前輩考點清單
  await page.evaluate(() => { location.hash = 'plan'; }); await page.waitForSelector('#focus');
  await page.click('#focus summary'); await page.click('#focus [data-fotick] >> nth=0');
  await page.waitForSelector('#focus [aria-pressed=true]'); assert.ok(await page.isVisible('#focus >> text=假考點乙'), '打勾後不會收起來');
  await page.waitForTimeout(100); assert.ok(E.sheets['計畫'].data.some(r => /\{"/.test(String(r[5]))));
  if (process.env.GSHOT) await page.locator('#focus').screenshot({ path: process.env.GSHOT + '-focus.png' });
  assert.ok(!(await page.evaluate(() => window.XSS)), '文字有跳脫'); assert.deepStrictEqual(errs, []);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '手機不會左右捲');
  await browser.close();
  ok('網頁：指引、試驗、搜尋、主題、本週新增、加入單字卡、前輩考點清單打勾、跳脫');
  console.log(`\n全部通過（${n} 項）`);
})().catch(e => { console.error(e); process.exit(1); });
