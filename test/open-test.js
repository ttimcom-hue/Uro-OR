// 醫院共用工具站（open.html、or-site.js、Open.gs、open-backend.gs）測試。只用假資料，不連網。
// 後端用真的 Open.gs 跑在假的資料表上；整頁部分要 Playwright（沒有就略過）。用法：node test/open-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), http = require('http'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), plain = x => JSON.parse(JSON.stringify(x === undefined ? null : x));
let n = 0; const ok = m => { n++; console.log('✓ ' + m); };
function env() {
  const db = {}, cache = {}; let u = 0;
  const ctx = { console, db,
    dataGet_: k => db[k] || null, dataSet_: (k, v) => { db[k] = v; },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    Utilities: { getUuid: () => require('crypto').createHash('md5').update('u' + (++u)).digest('hex') },
    sessEmail_: s => ({ a: 'a@x.org', b: 'b@y.org', c: 'c@z.org', d: 'd@z.org', boss: 'boss@example.com' }[s] || ''), em_: e => String(e).trim().toLowerCase(), admin_: e => e === 'boss@example.com' };
  vm.createContext(ctx); vm.runInContext(rd('Open.gs'), ctx);
  ctx.api = (sess, op, b) => plain(ctx.opApi_(Object.assign({ sess, action: 'op.' + op }, b || {})));
  return ctx;
}
{ // ---------- 後端 ----------
  const E = env(), T = x => Object.assign({ t: '假工具', cat: '刀房', d: '說明', p: '整理：{{TEXT}}', vis: 'public' }, x);
  assert.strictEqual(E.api('', 'list').me, false);
  assert.throws(() => E.api('', 'toolSave', { tool: T() }), /auth/);
  const id = E.api('a', 'toolSave', { tool: T() }).id;
  let L = E.api('b', 'list');
  assert.strictEqual(L.tools.length, 1); assert.strictEqual(L.tools[0].can, false);
  assert.ok(!/a@x\.org/.test(JSON.stringify(L)), '不回傳別人的 email');
  assert.throws(() => E.api('b', 'toolSave', { tool: T({ id }) }), /改成我們的版本/);
  assert.throws(() => E.api('b', 'toolDel', { id }), /只有作者/);
  assert.throws(() => E.api('a', 'toolSave', { tool: T({ p: '病歷號 12345678' }) }), /病歷號/);
  assert.throws(() => E.api('a', 'toolSave', { tool: T({ url: 'javascript:alert(1)' }) }), /https/);
  ok('AI 工具：看不用登入、改要登入，只能改自己的，擋病人資料與怪網址，不外洩 email');
  const lk = E.api('b', 'toolSave', { tool: T({ t: '連結', url: 'https://example.org/x' }) });
  assert.strictEqual(lk.wait, true); assert.strictEqual(E.api('a', 'list').tools.length, 1);
  assert.throws(() => E.api('a', 'toolOk', { id: lk.id }), /管理員/);
  E.api('boss', 'toolOk', { id: lk.id }); assert.strictEqual(E.api('a', 'list').tools.length, 2);
  assert.strictEqual(E.api('b', 'toolSave', { tool: T({ id: lk.id, url: 'https://evil.example/' }) }).wait, true, '換連結要重審');
  ['b', 'c', 'd'].forEach(s => E.api(s, 'toolFlag', { id })); assert.ok(!E.api('c', 'list').tools.some(t => t.id === id));
  assert.ok(E.api('boss', 'list').tools.some(t => t.id === id && t.flags === 3));
  ok('外部連結要管理員審核、換連結重審；3 人檢舉先下架');
  const bad = { sur: [{ n: '<img src=x onerror=alert(1)>', p: 5 }], res: [{ id: 'r1', n: '假住院', lv: 'R2' }], rooms: [{ id: '1"><script>' }], leaves: [{ r: 'r1' }], duty: { x: 1 }, set: { start: '08:00' }, tpl: { 1: { 1: '王主治' } } };
  const code = E.api('a', 'hospNew', { name: '測試<b>醫院', dept: '一般外科', cfg: bad }).code, S = E.api('', 'site', { code });
  assert.ok(!/[<>"'`&]/.test(S.name + S.cfg.sur[0].n + S.cfg.rooms[0].id), '危險字元清掉'); assert.ok(!S.cfg.leaves && !S.cfg.duty, '請假、值班不存');
  assert.throws(() => E.api('b', 'hospSave', { code, cfg: {} }), /不是這家醫院/);
  assert.throws(() => E.api('a', 'hospSave', { code, be: 'https://evil.example/exec' }), /試算表網址/);
  const inv = E.api('a', 'list').hosp[0].inv; assert.strictEqual(E.api('b', 'hospJoin', { inv: inv.toLowerCase() }).code, code);
  E.api('b', 'hospSave', { code, merge: true, cfg: { cols: { name: '刀名' } }, share: true });
  assert.strictEqual(E.api('', 'site', { code }).cfg.set.start, '08:00', 'merge 保留其他設定');
  const tp = E.api('c', 'list').tpls; assert.ok(!JSON.stringify(tp).includes(code), '範本清單不含代碼');
  const tc = E.api('', 'tpl', { tid: tp[0].tid }).cfg; assert.ok(tc.rooms && !tc.sur && !tc.res && !tc.tpl, '範本沒有人名');
  E.api('b', 'toolSave', { tool: T({ t: '院內', vis: 'hosp', hosp: code }) });
  assert.ok(E.api('a', 'list').tools.some(t => t.t === '院內' && t.can) && !E.api('c', 'list').tools.some(t => t.t === '院內') && !E.api('boss', 'list').tools.some(t => t.t === '院內'));
  for (let i = 0; i < 8; i++) assert.throws(() => E.api('d', 'hospJoin', { inv: 'AAAAAAAA' }), /不對/); assert.throws(() => E.api('d', 'hospJoin', { inv }), /太多次/);
  assert.ok(E.api('b', 'hospDel', { code }).left); assert.ok(E.api('a', 'hospDel', { code }).gone); assert.throws(() => E.api('', 'site', { code }), /找不到/);
  assert.ok(/open\\\//.test(rd('Code.gs').match(/const PRIVATE_KEY=.*/)[0]) && /'Open\.gs'/.test(rd('Updater.gs')), 'open/ 不能公開讀寫；Updater 會安裝 Open.gs');
  ok('醫院：清掉網頁程式、不存請假值班、成員才能改、邀請碼、範本沒有人名');
}
// 各院自己的試算表後端
function backend(tok) {
  const { fakeSheet } = require('./study-env.js'); const rows = [];
  const sh = { getLastRow: () => rows.length, getLastColumn: () => Math.max(1, ...rows.map(r => r.length)), getMaxColumns: () => 50, insertColumnsAfter() {},
    getRange: (r, c, nr, nc) => ({ getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => (rows[r - 1 + i] || [])[c - 1 + j] ?? '')), setValues: v => { rows[r - 1] = v[0]; } }) };
  const ctx = { SpreadsheetApp: { getActiveSpreadsheet: () => ({ getSheetByName: () => sh }) }, LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    ContentService: { MimeType: {}, createTextOutput: t => ({ setMimeType: () => t }) } };
  vm.createContext(ctx); vm.runInContext(rd('open-backend.gs').replace("const TOKEN = '';", `const TOKEN = '${tok}';`), ctx); ctx.rows = rows; return ctx;
}
{ const B = backend('pw'), P = o => JSON.parse(B.doPost({ postData: { contents: JSON.stringify(o) } })), G = p => JSON.parse(B.doGet({ parameter: p }));
  assert.strictEqual(G({ key: 'x' }).err, 'token'); assert.strictEqual(P({ key: 'x', value: 1 }).err, 'token');
  const big = { s: '=字'.repeat(40000) }; assert.ok(P({ token: 'pw', key: 'days/1', value: big }).ok); assert.deepStrictEqual(G({ token: 'pw', key: 'days/1' }).value, big);
  P({ token: 'pw', key: 'days/1', value: 5 }); assert.strictEqual(G({ token: 'pw', keys: 'days/1,no' }).value['days/1'], 5);
  ok('各院自己的試算表後端：沒有通行碼讀寫不到，長資料分格存取正確'); }

let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過整頁測試'); process.exit(0); }
(async () => {
  const E = env(), B = backend('pw'), BE = 'https://script.google.com/macros/s/' + 'B'.repeat(30) + '/exec', bad = [];
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!fs.existsSync(f)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8' }[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
  await new Promise(r => srv.listen(0, r)); const U = 'http://localhost:' + srv.address().port + '/';
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block' });
  await ctx.route(u => !u.href.startsWith(U), route => { const q = route.request(), u = new URL(q.url()), J = v => route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: typeof v === 'string' ? v : JSON.stringify(v) });
    if (u.hostname !== 'script.google.com') return route.abort();
    if (u.href.startsWith(BE)) return J(q.method() === 'POST' ? B.doPost({ postData: { contents: q.postData() } }) : B.doGet({ parameter: Object.fromEntries(u.searchParams) }));
    if (q.method() === 'POST') { const x = JSON.parse(q.postData()); if (/^op\./.test(x.action)) { try { return J({ ok: true, value: plain(E.opApi_(x)) }); } catch (e) { return J({ ok: false, err: e.message }); } } bad.push(q.postData().slice(0, 100)); return J({ ok: false }); }
    if (u.searchParams.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'x' } });
    if (u.searchParams.get('action') === 'me') return J({ ok: true, value: { email: 'a@x.org', name: '測試' } });
    bad.push(u.search); return J({ ok: true, value: null }); });
  await ctx.addInitScript(() => { window.__x = 0; });
  const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message)); let pw = ''; p.on('dialog', d => d.type() === 'prompt' ? d.accept(pw) : d.accept());
  await p.goto(U + 'open.html'); await p.waitForSelector('text=刀表轉標準格式'); assert.ok(await p.isVisible('text=交班摘要'));
  await p.click('[data-a=fork] >> nth=0'); await p.waitForSelector('text=登入後就能改成自己的版本'); ok('沒登入：內建工具能用，修改要登入');
  await p.evaluate(() => { localStorage.setItem('or:auth', JSON.stringify({ token: 'a', me: { email: 'a@x.org', name: '測試' }, exp: Date.now() + 864e5 })); localStorage.setItem('or:days/2099-01-01', '{"real":1}'); });
  await p.goto(U + 'open.html#board'); await p.reload(); await p.waitForSelector('#hf');
  await p.fill('[name=name]', '測試醫院'); await p.fill('[name=dept]', '一般外科'); await p.fill('[name=rooms]', '1、2、5*'); await p.fill('[name=sur]', '假甲醫師、假乙醫師'); await p.fill('[name=res]', '假小明R3、假小華CR');
  await p.click('#hf .btn'); await p.waitForSelector('text=打開刀房版'); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/board-tab.png', fullPage: true });
  await p.fill('#hf [name=name]', ''); await p.click('a:has-text("打開刀房版")'); await p.waitForSelector('#siteBar'); await p.waitForTimeout(1500);
  const board = U + 'index.html' + new URL(p.url()).search; const txt = () => p.evaluate(() => document.body.innerText + [...document.querySelectorAll('input,select')].map(e => e.value).join(' ') + [...document.querySelectorAll('[placeholder]')].map(e => e.placeholder).join(' '));
  assert.ok(/測試醫院 一般外科 刀房調度板/.test(await txt()));
  const REAL = eval(fs.readFileSync(path.join(__dirname, 'demo-test.js'), 'utf8').match(/const REAL = (\[[\s\S]*?\]);/)[1]);
  const names = async w => { const t = await txt(), f = REAL.filter(x => t.includes(x)); assert.deepStrictEqual(f, [], w + ' 出現我們科的名字：' + f.map(x => t.slice(Math.max(0, t.indexOf(x) - 60), t.indexOf(x) + 60)).join('｜')); };
  for (const h of ['plan', 'er', 'prep', 'res', 'set', 'help']) { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(300); await names(h); }
  await p.evaluate(() => { location.hash = 'res'; }); await p.waitForTimeout(300); assert.ok(/假小明/.test(await txt()), '住院醫師帶進來');
  ok('刀房版：用自己的名稱、人員，各分頁都沒有我們科的名字');
  const today = await p.evaluate(() => { const d = new Date(); return [d.getFullYear() - 1911, d.getMonth() + 1, d.getDate()].join('/'); });
  const tsv = `手術日期\t時間\t刀房\t主刀醫師\t手術名稱\t麻醉方式\t病歷號\t備註\n${today}\t08:15\t1\t假甲醫師\tLaparoscopic cholecystectomy\tGA\t1234567\t\n${today}\t2\t1\t假甲醫師\tInguinal hernioplasty\tSpinal\t1234568\t\n${today}\t09:45\tOR-2\t假乙醫師\tThyroidectomy\tGA\t1234569\t<img src=x onerror=window.__x=1>`;
  const imp = async () => { await p.evaluate(() => { location.hash = 'plan'; }); await p.waitForTimeout(300); await p.click('[data-impopen],[data-act=import],button:has-text("匯入刀表"),a:has-text("匯入刀表")'); await p.waitForSelector('#impT'); await p.fill('#impT', tsv); await p.click('[data-impgo]').catch(() => {}); await p.waitForSelector('text=匯入完成'); await p.click('[data-impclose]'); await p.waitForTimeout(500); };
  await imp();
  const day = () => p.evaluate(() => JSON.parse(localStorage.getItem('or:days/' + (d => d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2))(new Date()))));
  let d = await day(); assert.deepStrictEqual(d.cases.map(c => [c.room, c.surgeon, c.procs[0]]).sort(), [['1', '假甲醫師', 'Inguinal hernioplasty'], ['1', '假甲醫師', 'Laparoscopic cholecystectomy'], ['2', '假乙醫師', 'Thyroidectomy']]);
  assert.ok(!/123456/.test(JSON.stringify(d)), '病歷號不存'); assert.strictEqual(await p.evaluate(() => window.__x), 0);
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/site-board.png' });
  ok('匯入一般 Excel 刀表：認標題、民國年、台序、房號；分鐘不是 10 倍數也留著；病歷號不存');
  assert.deepStrictEqual(bad, [], '不能碰我們科的資料');
  await p.evaluate(() => { const c = JSON.parse(localStorage.getItem('or:config/main')); c.cfg.sur.push({ n: '假丙醫師', p: 5, sp: 1 }); c.ts = Date.now(); localStorage.setItem('or:config/main', JSON.stringify(c)); });
  await p.click('[data-sput]'); await p.waitForSelector('text=✓ 已存回平台'); const code = new URL(board).searchParams.get('site');
  assert.strictEqual(E.api('', 'site', { code }).cfg.sur.length, 3); assert.ok(!JSON.stringify(E.db).includes('hernioplasty\\",\\"room') && !/Thyroidectomy/.test(JSON.stringify(E.db)), '刀表沒有上傳到平台');
  ok('設定存回平台，刀表沒有上傳，也沒有碰到我們科的資料');
  // 接自己的試算表＋惡意內容
  pw = 'pw'; E.api('a', 'hospSave', { code, be: BE }); await p.goto(board); await p.waitForTimeout(3500); await p.waitForSelector('text=刀表同步到你們自己的試算表'); await p.waitForTimeout(1000);
  await imp(); await p.waitForTimeout(2500); assert.ok(B.rows.some(r => /^days\//.test(r[0]) && r.join('').includes('Thyroidectomy')), '刀表寫到自己的試算表');
  const k = B.rows.find(r => /^days\//.test(r[0]) && r.join('').includes('Thyroidectomy'))[0], v = JSON.parse(B.doGet({ parameter: { token: 'pw', key: k } })).value; v.ts = Date.now() + 9e6; v.cases[0].procs = ['<img src=x onerror=window.__x=2>']; v.cases[0].room = '1"><img src=x onerror=window.__x=3>';
  B.doPost({ postData: { contents: JSON.stringify({ token: 'pw', key: k, value: v }) } });
  const c0 = JSON.parse(E.db['open/cfg/' + code]); c0.sur[0].n = '<img src=x onerror=window.__x=4>'; E.db['open/cfg/' + code] = JSON.stringify(c0); const hs = JSON.parse(E.db['open/hosp']); hs[0].ts = Date.now() + 9e6; E.db['open/hosp'] = JSON.stringify(hs);
  await p.goto(board); await p.waitForTimeout(3500); await p.evaluate(() => { location.hash = 'res'; }); await p.waitForTimeout(500);
  assert.strictEqual(await p.evaluate(() => window.__x), 0, '惡意內容沒有執行'); ok('接自己的試算表：輸入通行碼後同步；惡意設定、惡意刀表不會執行');
  // 原本的調度板不受影響
  await p.goto(U + 'open.html#tools'); assert.strictEqual(await p.evaluate(() => localStorage.getItem('or:days/2099-01-01')), '{"real":1}'); assert.strictEqual(await p.evaluate(() => localStorage.getItem('or:config/main')), null, '各院設定沒有混進原本的區');
  await p.waitForSelector('text=刀表轉標準格式'); await p.click('[data-a=fork] >> nth=0'); await p.fill('#ef [name=t]', '我們的刀表格式'); await p.click('#ef .btn'); await p.waitForSelector('text=我們的刀表格式');
  await p.click('article:has-text("我們的刀表格式") [data-a=use]'); await p.fill('#tx', '假刀表'); assert.ok(!/{{/.test(await p.textContent('pre')), '醫院、科別自動帶入');
  if (process.env.SHOT) { await p.goto(U + 'open.html#tools'); await p.waitForTimeout(500); await p.screenshot({ path: process.env.SHOT + '/tools.png' }); await p.setViewportSize({ width: 390, height: 844 }); await p.screenshot({ path: process.env.SHOT + '/tools-m.png' }); await p.goto(U + 'open.html#others'); await p.waitForTimeout(400); await p.screenshot({ path: process.env.SHOT + '/others-m.png' }); await p.goto(board); await p.waitForTimeout(2000); await p.screenshot({ path: process.env.SHOT + '/site-m.png' }); }
  // or-site.js 載入失敗：不能打開我們科的調度板
  await ctx.route(/or-site\.js/, r => r.abort()); bad.length = 0; await p.goto(board).catch(() => {}); await p.waitForURL(/open\.html/); assert.ok(!bad.some(x => /key=days/.test(x)), '沒有讀我們科的刀表');
  ok('改成自己的版本；or-site.js 沒載入就退回平台，不會打開我們科的刀表');
  assert.deepStrictEqual(errs, [], '沒有 JS 錯誤'); await b.close(); srv.close(); console.log('共用工具站測試全部通過（' + n + ' 項）');
})().catch(e => { console.error(e); process.exit(1); });
