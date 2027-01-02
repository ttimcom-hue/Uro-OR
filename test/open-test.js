// 醫院共用工具站（open.html、open-run.html、or-site.js、surg-site.js、Open.gs、open-backend.gs，讀書網站的 Surg.gs）測試。只用假資料，不連網。
// 後端用真的 Open.gs 跑在假的資料表上；整頁部分要 Playwright（沒有就略過）。用法：node test/open-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), http = require('http'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8'), plain = x => JSON.parse(JSON.stringify(x === undefined ? null : x));
let n = 0; const ok = m => { n++; console.log('✓ ' + m); };
const { fakeSheet } = require('./study-env.js');
function env() {
  const db = {}, cache = {}, props = { SURG_SHEET_ID: 'dept' }, books = {}; let u = 0;
  const book = id => books[id] || (books[id] = { sheets: {}, getId: () => id, getSheetByName(x) { return this.sheets[x] || null; }, insertSheet(x) { return this.sheets[x] = fakeSheet(x); } });
  const ctx = { console, db, props, books,
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; } }) },
    SpreadsheetApp: { openById: id => book(id), create: () => book('ss' + (++u)) },
    approved_: () => false, mails: [], notifyTo_: () => ['boss@example.com'], MailApp: { sendEmail: m => ctx.mails.push(m) }, emails_: s => String(s || '').split(',').filter(Boolean),
    dataGet_: k => db[k] || null, dataSet_: (k, v) => { db[k] = v; },
    LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; } }) },
    Utilities: { formatDate: (d, z, f) => f === 'yyyy-MM-dd' ? '2026-12-22' : '2026-12-22 08:00:00', getUuid: () => require('crypto').createHash('md5').update('u' + (++u)).digest('hex') },
    sessEmail_: s => ({ a: 'a@x.org', b: 'b@y.org', c: 'c@z.org', d: 'd@z.org', boss: 'boss@example.com' }[s] || ''), em_: e => String(e).trim().toLowerCase(), admin_: e => e === 'boss@example.com' };
  vm.createContext(ctx); vm.runInContext(rd('Open.gs') + '\n' + rd('Surg.gs'), ctx);
  ctx.api = (sess, op, b) => plain(ctx.opApi_(Object.assign({ sess, action: 'op.' + op }, b || {})));
  ctx.surg = (sess, op, b) => plain(ctx.surgApi_(Object.assign({ sess, action: 'surg.' + op }, b || {})));
  return ctx;
}
{ // ---------- 後端 ----------
  const E = env(), T = x => Object.assign({ t: '假工具', cat: '刀房', d: '說明', html: '<h1>假</h1>', vis: 'public' }, x);
  assert.strictEqual(E.api('', 'list').me, false);
  assert.throws(() => E.api('', 'toolSave', { tool: T() }), /auth/);
  const sv = E.api('a', 'toolSave', { tool: T() }), id = sv.id; assert.strictEqual(sv.wait, true, '公開的程式要審核');
  assert.strictEqual(E.api('b', 'list').tools.length, 0); assert.throws(() => E.api('b', 'app', { id }), /找不到/); assert.ok(E.api('a', 'app', { id }).wait);
  E.api('boss', 'toolOk', { id }); assert.strictEqual(E.api('', 'app', { id }).html, '<h1>假</h1>', '公開後不用登入也能用');
  const big = '=x'.repeat(190000), mine = E.api('a', 'toolSave', { tool: T({ vis: 'me', html: big }) }).id; assert.strictEqual(E.api('a', 'app', { id: mine }).html, big); assert.throws(() => E.api('boss', 'app', { id: mine }), /找不到/);
  assert.ok(!JSON.stringify(E.db).includes('=x=x'), '程式碼不放 data 工作表'); assert.throws(() => E.api('a', 'toolSave', { tool: T({ html: 'x'.repeat(410000) }) }), /太大/);
  assert.ok(!E.api('a', 'toolSave', { tool: T({ id, d: '只改說明' }) }).wait, '程式沒改不用重審');
  assert.strictEqual(E.api('a', 'toolSave', { tool: T({ id, html: '<h1>改</h1>' }) }).wait, true, '程式改了要重審'); E.api('boss', 'toolOk', { id }); E.api('a', 'toolDel', { id: mine });
  let L = E.api('b', 'list');
  assert.strictEqual(L.tools.length, 1); assert.strictEqual(L.tools[0].can, false);
  assert.ok(!/a@x\.org/.test(JSON.stringify(L)), '不回傳別人的 email');
  assert.throws(() => E.api('b', 'toolSave', { tool: T({ id }) }), /改成我們的版本/);
  assert.throws(() => E.api('b', 'toolDel', { id }), /只有作者/);
  assert.throws(() => E.api('a', 'toolSave', { tool: T({ d: '病歷號 12345678' }) }), /病歷號/); assert.throws(() => E.api('a', 'toolSave', { tool: T({ html: 'x A123456789' }) }), /身分證/);
  assert.throws(() => E.api('a', 'toolSave', { tool: T({ url: 'javascript:alert(1)' }) }), /https/);
  ok('小工具：公開的程式要審核、改了重審；看不用登入、改要登入，只能改自己的，擋病人資料與怪網址，不外洩 email');
  // 讚、留言、寄信
  assert.ok(E.mails.length === 1 && !/a@x/.test(JSON.stringify(E.mails)), '等審核寄信給管理員，1 小時一封'); assert.throws(() => E.api('', 'toolLike', { id }), /auth/);
  assert.deepStrictEqual(E.api('b', 'toolLike', { id }), { like: 1, liked: true }); assert.deepStrictEqual(E.api('b', 'toolLike', { id }), { like: 0, liked: false }); E.api('b', 'toolLike', { id });
  assert.throws(() => E.api('', 'say', { id, x: '好用' }), /auth/); assert.throws(() => E.api('b', 'say', { id, x: '病人 0912345678' }), /電話/); E.api('b', 'say', { id, x: '好用', by: '假科' }); E.api('a', 'say', { id, x: '謝謝' });
  let K = E.api('', 'talk', { id }).list; assert.ok(K.length === 2 && K[1].au && !K[0].can && !/@|\.org/.test(JSON.stringify(K)), '留言不外洩 email'); assert.throws(() => E.api('c', 'sayDel', { id, sid: K[0].id }), /自己的留言/); E.api('a', 'sayDel', { id, sid: K[0].id });
  const k1 = E.api('b', 'list').tools[0]; assert.deepStrictEqual([k1.like, k1.liked, k1.say], [1, true, 1]);
  E.api('a', 'toolSave', { tool: T({ id, d: '改', html: '<h1>改</h1>', how: '用 AI 改了三次' }) }); const k2 = E.api('c', 'list').tools[0]; assert.deepStrictEqual([k2.like, k2.say, k2.how], [1, 1, '用 AI 改了三次'], '改作品不會丟掉讚和留言');
  const hid = E.api('a', 'toolSave', { tool: T({ vis: 'me' }) }).id; assert.throws(() => E.api('b', 'talk', { id: hid }), /找不到/); assert.throws(() => E.api('b', 'say', { id: hid, x: 'x' }), /找不到/); E.api('a', 'toolDel', { id: hid });
  for (let i = 0; i < 10; i++) E.api('d', 'say', { id, x: '洗版' + i }); assert.throws(() => E.api('d', 'say', { id, x: '再洗' }), /太多次/);
  ok('作品：讚、留言、做法心得；看不到的作品不能留言，不外洩 email，擋病人資料和洗版；待審寄信通知');
  const lk = E.api('b', 'toolSave', { tool: T({ t: '連結', html: '', url: 'https://example.org/x' }) });
  assert.strictEqual(lk.wait, true); assert.strictEqual(E.api('a', 'list').tools.length, 1);
  assert.throws(() => E.api('a', 'toolOk', { id: lk.id }), /管理員/);
  E.api('boss', 'toolOk', { id: lk.id }); assert.strictEqual(E.api('a', 'list').tools.length, 2);
  assert.strictEqual(E.api('b', 'toolSave', { tool: T({ id: lk.id, html: '', url: 'https://evil.example/' }) }).wait, true, '換連結要重審');
  ['b', 'c', 'd'].forEach(s => E.api(s, 'toolFlag', { id })); assert.ok(!E.api('c', 'list').tools.some(t => t.id === id));
  assert.ok(E.api('boss', 'list').tools.some(t => t.id === id && t.flags === 3));
  ok('外部連結要管理員審核、換連結重審；3 人檢舉先下架');
  // 奇美群組
  assert.throws(() => E.api('a', 'grpLink'), /管理員/); assert.throws(() => E.api('a', 'grpJoin', { inv: '' }), /不對/); const gi = E.api('boss', 'grpLink').inv; assert.strictEqual(E.api('boss', 'grpLink').inv, gi); assert.throws(() => E.api('', 'grpJoin', { inv: gi }), /auth/);
  assert.throws(() => E.api('a', 'toolSave', { tool: T({ vis: 'grp' }) }), /邀請連結/); assert.strictEqual(E.api('a', 'grpJoin', { inv: gi }).name, '奇美'); E.api('b', 'grpJoin', { inv: gi }); E.api('b', 'grpJoin', { inv: gi }); assert.strictEqual(E.api('boss', 'grpLink').n, 2);
  const g1 = E.api('a', 'toolSave', { tool: T({ t: '院內工具', vis: 'grp', cat: '護理' }) }); assert.ok(!g1.wait, '群組的程式不用審');
  const gs = E.api('b', 'list'), gt = gs.tools.find(t => t.id === g1.id); assert.ok(gs.grp === '奇美' && gt && !gt.can && gt.cat === '護理' && !/a@x|@y\.org/.test(JSON.stringify(gs)), '成員看得到、不能改，不外洩 email'); assert.ok(E.api('boss', 'list').tools.some(t => t.id === g1.id));
  for (const s of ['c', '']) { assert.ok(!E.api(s, 'list').grp && !E.api(s, 'list').tools.some(t => t.id === g1.id)); assert.throws(() => E.api(s, 'app', { id: g1.id }), /找不到/); assert.throws(() => E.api(s, 'talk', { id: g1.id }), /找不到/); } assert.throws(() => E.api('c', 'toolFlag', { id: g1.id }), /找不到/); assert.throws(() => E.api('c', 'say', { id: g1.id, x: 'x' }), /找不到/);
  assert.ok(E.api('b', 'app', { id: g1.id }).html); assert.throws(() => E.api('b', 'toolSave', { tool: T({ id: g1.id, vis: 'grp' }) }), /只能改自己/); assert.throws(() => E.api('a', 'toolSave', { tool: T({ vis: 'hosp', hosp: 'grp' }) }), /醫院/);
  const g2 = E.api('a', 'toolSave', { tool: T({ t: '群組連結', html: '', url: 'https://example.org/g', vis: 'grp' }) }); assert.ok(g2.wait && !E.api('b', 'list').tools.some(t => t.id === g2.id), '外部連結要審'); E.api('boss', 'toolOk', { id: g2.id }); assert.ok(E.api('b', 'list').tools.some(t => t.id === g2.id));
  assert.ok(E.api('a', 'toolSave', { tool: T({ id: g1.id, vis: 'public' }) }).wait, '改成公開要審'); assert.ok(!E.api('c', 'list').tools.some(t => t.id === g1.id));
  const gn = E.api('boss', 'grpLink', { reset: true }).inv; assert.notStrictEqual(gn, gi); assert.throws(() => E.api('d', 'grpJoin', { inv: gi }), /換新/); assert.ok(E.api('b', 'list').grp); E.api('a', 'toolDel', { id: g1.id }); E.api('a', 'toolDel', { id: g2.id });
  ok('奇美群組：用邀請連結加入，外人看不到也打不開，成員只能改自己的；連結和公開仍要審，邀請連結可以換新');
  const bad = { sur: [{ n: '<img src=x onerror=alert(1)>', p: 5 }], res: [{ id: 'r1', n: '假住院', lv: 'R2' }], rooms: [{ id: '1"><script>' }], leaves: [{ r: 'r1' }], duty: { x: 1 }, set: { start: '08:00' }, tpl: { 1: { 1: '王主治' } } };
  const code = E.api('a', 'hospNew', { name: '測試<b>醫院', dept: '一般外科', cfg: bad }).code, S = E.api('', 'site', { code });
  assert.ok(!/[<>"'`&]/.test(S.name + S.cfg.sur[0].n + S.cfg.rooms[0].id), '危險字元清掉'); assert.ok(!S.cfg.leaves && !S.cfg.duty, '請假、值班不存');
  assert.throws(() => E.api('b', 'hospSave', { code, cfg: {} }), /不是這家醫院/);
  assert.throws(() => E.api('a', 'hospSave', { code, be: 'https://evil.example/exec' }), /試算表網址/);
  const inv = E.api('a', 'list').hosp[0].inv; assert.strictEqual(E.api('b', 'hospJoin', { inv: inv.toLowerCase() }).code, code);
  E.api('b', 'hospSave', { code, merge: true, cfg: { cols: { name: '刀名' }, roster: { units: ['病房'], res: { r1: { un: ['病房'] } }, xr: [{ id: 'x', t: '假住院週三不值' }] }, cal: { events: [{ id: 'z', title: '假內部會議' }] }, mtg: { items: [{ id: 'y', title: '假公告' }] }, hub: { links: [] } }, share: true });
  assert.strictEqual(E.api('', 'site', { code }).cfg.set.start, '08:00', 'merge 保留其他設定');
  const tp = E.api('c', 'list').tpls; assert.ok(!JSON.stringify(tp).includes(code), '範本清單不含代碼');
  const tc = E.api('', 'tpl', { tid: tp[0].tid }).cfg; assert.ok(tc.rooms && !tc.sur && !tc.res && !tc.tpl && !tc.cal && !tc.mtg && !tc.hub, '範本沒有人名、行事曆、科會和入口');
  assert.throws(() => E.api('a', 'hospSave', { code, merge: true, cfg: { hub: { links: [{ id: 'l', url: 'https://x.org/a' }], info: [{ id: 'i', note: '1234567' }] } } }), /病人資料/, '網址後面的內容也要檢查'); assert.deepStrictEqual(JSON.parse(JSON.stringify(tc.roster)), { units: ['病房'] }, '範本的排班只留方式，不帶個人設定和約定');
  E.api('b', 'toolSave', { tool: T({ t: '院內', vis: 'hosp', hosp: code }) });
  assert.ok(E.api('a', 'list').tools.some(t => t.t === '院內' && t.can) && !E.api('c', 'list').tools.some(t => t.t === '院內') && !E.api('boss', 'list').tools.some(t => t.t === '院內'));
  for (let i = 0; i < 8; i++) assert.throws(() => E.api('d', 'hospJoin', { inv: 'AAAAAAAA' }), /不對/); assert.throws(() => E.api('d', 'hospJoin', { inv }), /太多次/);
  assert.ok(E.api('b', 'hospDel', { code }).left); assert.ok(E.api('a', 'hospDel', { code }).gone); assert.throws(() => E.api('', 'site', { code }), /找不到/);
  assert.ok(/open\\\//.test(rd('Code.gs').match(/const PRIVATE_KEY=.*/)[0]) && /'Open\.gs'/.test(rd('Updater.gs')), 'open/ 不能公開讀寫；Updater 會安裝 Open.gs');
  ok('醫院：清掉網頁程式、不存請假值班、成員才能改、邀請碼、範本沒有人名');
}
{ // ---------- 讀書網站 ----------
  const E = env(), Q = x => Object.assign({ name: '假內科讀書', by: '假醫院', vis: 'public', exams: [{ name: '筆試', cats: ['心臟', '胸腔'], mockN: 20, pass: 70 }, { name: '口試' }] }, x);
  assert.throws(() => E.api('', 'quizNew', { quiz: Q() }), /auth/); assert.throws(() => E.api('a', 'quizNew', { quiz: Q({ exams: [] }) }), /至少/);
  const code = E.api('a', 'quizNew', { quiz: Q({ name: '假<img>內科', color: 'red' }) }).code, v = E.api('', 'quiz', { code });
  assert.ok(v.name === '假img內科' && v.color === '#17616e' && v.exams[0].pass === 0.7);
  assert.ok(!/x\.org|"ss"|"inv"/.test(JSON.stringify(v) + JSON.stringify(E.api('b', 'list').quiz)), '不外洩 email、試算表、邀請碼');
  const ex = 's:' + code + ':e1', q = i => ({ q: '假題目第' + i + '題', opts: ['甲', '乙', '丙'], ans: 'B', topic: '心臟' });
  E.surg('a', 'upload', { exam: ex, kind: 'mcq', pub: true, rows: [q(1), q(2)] }); E.surg('b', 'upload', { exam: ex, kind: 'mcq', give: true, rows: [q(3)] });
  assert.throws(() => E.surg('b', 'upload', { exam: ex, kind: 'mcq', pub: true, rows: [q(4)] }), /只有管理員/); assert.throws(() => E.surg('b', 'review', { exam: ex }), /只有管理員/);
  const R = E.surg('a', 'review', { exam: ex }); assert.ok(R.n === 1 && R.list[0].who === '', '編輯看不到投稿者 email'); E.surg('a', 'reviewDo', { exam: ex, ids: [R.list[0].id], ok: true });
  const I = E.surg('c', 'info', { exam: ex }); assert.deepStrictEqual([I.total, I.mockN, I.pass, I.inside, I.admin], [3, 20, 0.7, false, false]);
  assert.strictEqual(E.surg('c', 'info', { exam: 's:' + code + ':e2' }).total, 0, '考試分開'); assert.strictEqual(E.surg('c', 'info', { exam: 'surg' }).total, 0, '不會混進外科讀書');
  assert.throws(() => E.surg('c', 'info', { exam: 's:zzzzzzzz:e1' }), /找不到/); assert.throws(() => E.surg('a', 'review', { exam: 'surg' }), /只有管理員/, '網站編輯不是外科讀書的管理員');
  const A = E.surg('c', 'all', { exam: ex }); assert.ok(A.questions.length === 3 && A.pass === 0.7 && !/@|x\.org/.test(JSON.stringify(A)), '讀法拿得到題庫，沒有 email'); assert.throws(() => E.surg('', 'all', { exam: ex }));
  assert.strictEqual(E.surg('c', 'marks', { exam: ex, mode: 'app', list: [{ id: A.questions[0].id, known: true }, { id: 'nope', known: true }] }).n, 1); assert.strictEqual(E.surg('c', 'all', { exam: ex }).questions[0].box, 1); assert.strictEqual(E.surg('b', 'all', { exam: ex }).questions[0].box, null, '進度分開');
  ok('讀書網站：每站獨立題庫、編輯才能公開和審核、不外洩 email，不影響外科讀書');
  assert.throws(() => E.api('b', 'quizNew', { from: code, quiz: { name: '複製' } }), /沒有開放/); assert.throws(() => E.api('b', 'quizSave', { code, quiz: { name: 'x' } }), /不是這個網站/);
  E.surg('c', 'upload', { exam: ex, kind: 'mcq', rows: [q(9)] }); E.api('a', 'quizSave', { code, quiz: { copy: true } });
  const c2 = E.api('b', 'quizNew', { from: code, quiz: { name: '複製' } }); assert.strictEqual(c2.n, 3, '個人題庫不會被複製'); assert.strictEqual(E.surg('d', 'info', { exam: 's:' + c2.code + ':e1' }).total, 3);
  E.api('a', 'quizSave', { code, quiz: { exams: [{ k: 'e2', name: '口試' }, { name: '新的' }] } }); assert.deepStrictEqual(E.api('', 'quiz', { code }).exams.map(e => e.k), ['e2', 'e3'], '刪掉的考試代號不重複用');
  const inv = E.api('a', 'list').quiz.find(x => x.code === code).inv; E.api('c', 'quizJoin', { inv }); assert.ok(E.surg('c', 'info', { exam: 's:' + code + ':e2' }).admin); assert.ok(E.api('c', 'quizDel', { code }).left);
  ['b', 'c', 'd'].forEach(s => E.api(s, 'quizFlag', { code })); assert.ok(!E.api('d', 'list').quiz.some(x => x.code === code)); assert.throws(() => E.api('b', 'quizDel', { code }), /不是這個網站/); assert.ok(E.api('boss', 'quizDel', { code }).gone);
  E.api('b', 'quizNew', { quiz: Q() }); E.api('b', 'quizNew', { quiz: Q() }); assert.throws(() => E.api('b', 'quizNew', { quiz: Q() }), /最多建立/);
  ok('讀書網站：複製只帶公開題目、共同編輯、檢舉下架、數量上限');
}
// 各院自己的試算表後端
function backend(tok) {
  const rows = [];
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
  const evil = [], es = http.createServer((q, r) => { evil.push(q.url); r.writeHead(200, { 'access-control-allow-origin': '*' }); r.end('x'); }); await new Promise(r => es.listen(0, r)); const EV = 'http://localhost:' + es.address().port;   // 真的伺服器：看小工具有沒有真的連出去
  const b = await chromium.launch(), ctx = await b.newContext({ viewport: { width: 1280, height: 900 }, serviceWorkers: 'block', permissions: ['clipboard-read', 'clipboard-write'] }); ctx.setDefaultTimeout(9000);
  await ctx.route(u => !u.href.startsWith(U) && !u.href.startsWith(EV), route => { const q = route.request(), u = new URL(q.url()), J = v => route.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: typeof v === 'string' ? v : JSON.stringify(v) });
    if (u.hostname !== 'script.google.com') return route.abort();
    if (u.href.startsWith(BE)) return J(q.method() === 'POST' ? B.doPost({ postData: { contents: q.postData() } }) : B.doGet({ parameter: Object.fromEntries(u.searchParams) }));
    if (q.method() === 'POST') { const x = JSON.parse(q.postData()); if (/^op\./.test(x.action) || /^surg\./.test(x.action) && /^s:/.test(x.exam)) { try { return J({ ok: true, value: plain(/^op/.test(x.action) ? E.opApi_(x) : E.surgApi_(x)) }); } catch (e) { return J({ ok: false, err: e.message }); } } bad.push(q.postData().slice(0, 100)); return J({ ok: false }); }
    if (u.searchParams.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'x' } });
    if (u.searchParams.get('action') === 'me') return J({ ok: true, value: { email: 'a@x.org', name: '測試' } });
    bad.push(u.search); return J({ ok: true, value: null }); });
  await ctx.addInitScript(() => { window.__x = 0; });
  const p = await ctx.newPage(), errs = []; p.on('pageerror', e => { if (!/'serviceWorker' property from 'Navigator'.*sandboxed/.test(e.message)) errs.push(e.message); });   // Playwright 的 serviceWorkers:block 在隔離框裡自己會報這個錯
  let pw = ''; p.on('dialog', d => d.type() === 'prompt' ? d.accept(pw) : d.accept());
  const shot = async f => { if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/' + f + '.png', fullPage: true }); };
  await p.goto(U + 'open.html'); await p.waitForSelector('text=各醫院都能用的科務工具'); await shot('home0'); await p.goto(U + 'open.html#study'); await p.waitForSelector('text=選考試、貼上考古題'); await p.click('[data-a=qnew]'); await p.waitForSelector('text=登入後就能建立讀書網站');
  await p.goto(U + 'open.html#tools'); await p.waitForSelector('text=刀房調度板'); const mt = await p.innerText('main'); assert.ok(!/提示詞/.test(mt), '不是提示詞網站'); assert.ok(!/綁我們|A\+|病歷匯出|刀表同步/.test(mt), '綁我們醫院系統的不列'); assert.ok(/錄音轉筆記/.test(mt)); assert.ok(!/檢查清單|計算機|衝刺/.test(mt), '不列示範小工具'); for (const h of await p.$$eval('.list a', L => L.map(a => a.getAttribute('href')))) { const f = h.replace(/^https:\/\/github\.com\/ttimcom-hue\/Uro-OR\/(blob|tree)\/main\//, ''); assert.ok(/^#(study|board)$/.test(f) || fs.existsSync(path.join(ROOT, f.split('?')[0])), '連結壞了：' + h); }
  { const cp = () => p.evaluate(() => navigator.clipboard.readText()), W = 'https://ttimcom-hue.github.io/Uro-OR/'; await p.click('#who [data-a=share]'); await p.waitForSelector('#shd[open] img'); assert.ok(await p.$eval('#shd img', i => i.decode().then(() => i.naturalWidth > 500))); assert.strictEqual(await p.locator('#shd [data-a=ginv]').count(), 0, '沒登入看不到邀請連結');
    await p.click('#shd .btn[data-u]'); await p.waitForSelector('text=✓ 已複製'); assert.strictEqual(await cp(), W + 'open.html'); await p.click('#shd [data-u="open.html#study"]'); await p.waitForTimeout(100); assert.strictEqual(await cp(), W + 'open.html#study'); await p.click('text=複製介紹文字'); await p.waitForTimeout(100); assert.ok((await cp()).includes(W + 'open.html\n')); assert.ok(decodeURIComponent(await p.getAttribute('#shd a[href*="line.me"]', 'href')).includes(W)); await shot('share');
    for (const u of await p.$$eval('#shd [data-u]', L => L.map(b => b.dataset.u))) assert.ok(fs.existsSync(path.join(ROOT, u.split('#')[0]))); await p.click('[data-a=shx]'); assert.ok(!await p.locator('#shd[open]').count()); ok('分享：QR code、網址、介紹文字、LINE、單頁連結'); }
  await p.click('[data-a=new]'); await p.waitForSelector('text=登入後就能做自己的版本'); ok('沒登入：看得到、能用，修改要登入');
  // 內建小工具真的能用
  const fr = async id => { await p.goto(U + 'open-run.html?t=' + id); await p.waitForSelector('iframe'); const f = await (await p.$('iframe')).contentFrame(); await f.waitForSelector('h1'); return f; };
  let f;   // 讀書方式：沒有題庫時用示範題
  f = await fr('b-sprint'); await f.click('text=開始'); await f.waitForSelector('.q'); await f.click('.o >> nth=0'); f = await fr('b-weak'); await f.click('summary >> nth=0'); f = await fr('b-plan'); await f.fill('#d', '2099-01-01'); await f.waitForSelector('text=還有'); await p.waitForTimeout(200); f = await fr('b-plan'); assert.strictEqual(await f.inputValue('#d'), '2099-01-01', '填過的記得住'); await shot('run'); assert.ok(/示範題/.test(await p.innerText('header')));
  ok('內建讀法：三種都能用，填過的會記住');
  await p.evaluate(() => { localStorage.setItem('or:auth', JSON.stringify({ token: 'a', me: { email: 'a@x.org', name: '測試' }, exp: Date.now() + 864e5 })); localStorage.setItem('or:days/2099-01-01', '{"real":1}'); });
  await p.goto(U + 'open.html#board'); await p.reload(); await p.waitForSelector('#hf');
  await p.fill('[name=name]', '測試醫院'); await p.fill('[name=dept]', '一般外科'); await p.fill('[name=rooms]', '1、2、5*'); await p.fill('[name=sur]', '假甲醫師、假乙醫師'); await p.fill('[name=res]', '假小明R3、假小華CR');
  await p.click('#hf .btn'); await p.waitForSelector('text=建立好了'); await shot('board-tab');
  await p.click('section a:text-is("刀房")'); await p.waitForSelector('#siteBar'); await p.waitForTimeout(1500);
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
  await p.goto(board.replace('index', 'roster')); await p.waitForSelector('[data-act=edit]'); await p.waitForTimeout(500); await p.click('[data-act=edit]'); await p.click('[data-act=auto]'); await p.waitForTimeout(800); await p.click('[data-act=tab][data-v=out]'); await p.click('summary:has-text("同步到其他網站")'); await p.click('[data-act=board]'); await p.waitForTimeout(800);
  const du = await p.evaluate(() => Object.keys(((JSON.parse(localStorage.getItem('or:config/main')) || {}).cfg || {}).duty || {}).length); assert.ok(du >= 28, '沒接試算表也能自動排班並套用到刀房版：' + du); assert.deepStrictEqual(bad, []); ok('排班：沒接試算表也能自動排班，套用到同一台裝置的刀房版'); await p.goto(board); await p.waitForSelector('#siteBar');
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
  // 排班各院版
  await p.goto(board.replace('index', 'roster')); await p.waitForSelector('#siteBar'); await p.waitForTimeout(1500); assert.ok(/測試醫院 一般外科 住院醫師排班/.test(await txt())); assert.ok(/假小明/.test(await txt()), '人員帶進來');
  await shot('roster'); for (const h of ['stats', 'set', 'out', 'grid']) { await p.click(`[data-act=tab][data-v=${h}]`); await p.waitForTimeout(200); await p.evaluate(() => document.querySelectorAll('details.fd').forEach(e => { e.open = true; })); await names('排班 ' + h); }
  assert.strictEqual(await p.evaluate(() => navigator.sendBeacon('https://script.google.com/macros/s/x/exec', 'x')), false, '離開頁面的背景存檔也擋'); assert.deepStrictEqual(bad, [], '排班沒有碰我們科的資料'); ok('排班：用自己的人員、沒有我們科的名字、不碰我們科的資料');
  // 各院自己設定排班：值班方式、名稱、人員、可值崗位；刀房類別名稱；規則存回平台後換一台裝置也有
  { E.api('a', 'hospSave', { code, be: '' }); const C2 = async () => { await p.evaluate(c => Object.keys(localStorage).filter(k => k.startsWith('site:' + c + ':')).forEach(k => Storage.prototype.removeItem.call(localStorage, k)), code); };
    const R = board.replace('index', 'roster'), go = async t => { await p.click(`[data-act=tab][data-v=${t}]`); }; await p.goto(U + 'open.html'); await C2(); await p.goto(R); await p.waitForTimeout(1500); await p.click('text=開始設定'); await p.waitForSelector('#siteSet');
    await p.fill('#stNew', '假阿丁 專師、假阿戊 專師，假阿己 R2'); await p.click('[data-act=stAdd]'); await p.waitForSelector('[data-ch=st][value="假阿戊"]'); await p.click('[data-act=pre][data-v=post]'); await p.waitForSelector('text=已改成「好幾個崗位」');
    await p.fill('[data-ch=units]', '病房,加護'); await p.press('[data-ch=units]', 'Tab'); await p.fill('[data-ch=nm][data-f=m]', '專科護理師'); await p.press('[data-ch=nm][data-f=m]', 'Tab'); await p.waitForTimeout(300);
    const id = await p.evaluate(() => allPeople().find(x => x.n === '假阿丁').id); await p.uncheck(`[data-ch=un][data-id="${id}"][data-u="加護"]`); await p.fill(`[data-ch=nm][data-f=i]`, '<b>班'); await p.press('[data-ch=nm][data-f=i]', 'Tab'); assert.strictEqual(await p.evaluate(() => CFG().nm.i), 'b班', '名稱去掉特殊字元'); await shot('roster-set');
    await go('grid'); await p.click('[data-act=edit]'); await p.click('[data-act=auto]'); await p.waitForSelector('text=自動排班完成'); const g = await p.evaluate(x => { const A = Object.values(MON().asg); return { n: A.filter(a => a.icu['病房'] && a.icu['加護']).length, bad: A.filter(a => a.icu['加護'] === x).length, h: gridMatrix(DAYS()).head.slice(-2).join() }; }, id);
    assert.ok(g.n >= 20, JSON.stringify(g)); assert.strictEqual(g.bad, 0, '不能值加護的人沒有被排加護'); assert.strictEqual(g.h, '病房,加護'); for (const h of ['stats', 'lv', 'set', 'rule', 'out', 'my', 'grid']) { await go(h); await p.evaluate(() => document.querySelectorAll('details.fd').forEach(e => { e.open = true; })); const t = await p.innerText('#app'); assert.ok(!/undefined|外科部|3 樓|住院醫師/.test(t), h + ' 有不該出現的字：' + (t.match(/.*(undefined|外科部|3 樓|住院醫師).*/) || [])[0]); }
    await p.goto(board); await p.waitForSelector('#siteBar'); await p.evaluate(() => { location.hash = 'set'; }); await p.waitForSelector('#catSet'); await p.fill('[data-ch=catN][data-c=urs]', '甲狀腺'); await p.press('[data-ch=catN][data-c=urs]', 'Tab'); await p.waitForTimeout(300); assert.ok((await p.locator('select[data-ch=procF] option:text-is("甲狀腺")').count()) > 0);
    await p.reload(); await p.waitForSelector('#catSet'); assert.strictEqual(await p.inputValue('[data-ch=catN][data-c=urs]'), '甲狀腺', '沒接試算表，重新打開設定還在'); assert.ok(!await p.evaluate(() => JSON.parse(localStorage.getItem('or:config/main')).cfg.cfg), '設定沒有多包一層');
    await p.click('[data-sput]'); await p.waitForTimeout(800); assert.ok(/已存回平台/.test(await p.innerText('#siteMsg')), await p.innerText('#siteMsg')); const sv = E.api('', 'site', { code }).cfg; assert.deepStrictEqual(sv.roster.units, ['病房', '加護']); assert.ok(!sv.roster.rlog && !JSON.stringify(sv).includes('"asg"'), '修改紀錄和班表沒有上傳');
    await p.goto(U + 'open.html'); await C2(); await p.goto(R); await p.waitForTimeout(2500); await p.waitForSelector('#siteBar'); const c2 = await p.evaluate(() => ({ u: CFG().units, m: CFG().nm.m, un: Object.values(CFG().res).map(x => x.un || []).flat(), p: allPeople().map(x => x.n).join(), t: document.title, cat: JSON.parse(localStorage.getItem('or:config/main')).cfg.catN.urs }));
    assert.deepStrictEqual(c2.u, ['病房', '加護']); assert.strictEqual(c2.m, '專科護理師'); assert.deepStrictEqual(c2.un, ['加護']); assert.ok(/假阿戊/.test(c2.p) && c2.cat === '甲狀腺', JSON.stringify(c2)); assert.ok(/專科護理師排班/.test(c2.t), c2.t);
    await p.evaluate(() => saveCfg(c => { c.nm.i = '我改的'; }, 'x')); await p.waitForTimeout(300); const h2 = JSON.parse(E.db['open/hosp']); h2[0].ts = Date.now() + 19e6; E.db['open/hosp'] = JSON.stringify(h2); await p.reload(); await p.waitForTimeout(2000); assert.strictEqual(await p.evaluate(() => CFG().nm.i), '我改的', '還沒存回的修改不會被平台蓋掉'); assert.deepStrictEqual(bad, []); ok('各院自己設定排班：值班方式、名稱、人員、可值崗位；存回平台後別台也有，沒存回的修改不會被蓋掉'); }
  // 行事曆各院版：自己的分類、例行會議、人員；存回平台逐筆合併；沒存回的刀房設定不受影響
  { const cal = board.replace('index', 'calendar'), wipe = () => p.evaluate(c => Object.keys(localStorage).filter(k => k.startsWith('site:' + c + ':')).forEach(k => Storage.prototype.removeItem.call(localStorage, k)), code), K = () => p.evaluate(() => JSON.parse(localStorage.getItem('or:calendar/events')));
    const D = n => { const d = new Date(Date.now() + n * 864e5); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }, go = async h => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(150); };
    const add = async (t, date, o = {}) => { await go('list'); await p.click('.bar [data-act=new]'); await p.fill('#evf [name=title]', t); await p.fill('#evf [name=date]', date); if (o.cat) await p.selectOption('#evf [name=cat]', { label: o.cat }); if (o.time) await p.fill('#evf [name=time]', o.time); if (o.note) await p.fill('#evf [name=note]', o.note); await p.click('#evf [type=submit]'); await p.waitForTimeout(150); };
    { const h = JSON.parse(E.db['open/hosp']); h[0].ts = Date.now() - 9e4; E.db['open/hosp'] = JSON.stringify(h); }
    await p.goto(U + 'open.html#board'); await wipe(); await p.reload(); await p.click('section a:text-is("行事曆")'); await p.waitForSelector('text=第一次用'); assert.strictEqual(await p.textContent('h1'), '測試醫院 一般外科 行事曆'); assert.ok(!/晨會簡報|科務入口|泌尿科科會/.test(await txt()));
    await p.click('[data-act=start]'); await p.waitForSelector('#calSet'); await p.fill('[data-ch=ocat][data-k=sem][data-f=n]', '讀書會<b>'); await p.press('[data-ch=ocat][data-k=sem][data-f=n]', 'Tab'); await p.waitForTimeout(200); await p.click('[data-act=ocdel][data-k=social]'); await p.waitForTimeout(200); await p.check('[data-ch=oall]'); await p.waitForTimeout(200);
    assert.deepStrictEqual((await K()).opt.cats.filter(c => /sem|social/.test(c.k)).map(c => c.n), ['讀書會b']); await p.click('[data-act=new][data-t="科會"]'); await p.fill('#evf [name=time]', '12:00'); await p.click('#evf [type=submit]'); await p.waitForTimeout(200); await shot('cal-set');
    await add('假讀書', D(2), { cat: '讀書會b', time: '10:00', note: '會議代碼 123456789' }); await add('假年會', D(4)); for (const h of ['month', 'week', 'list', 'att', 'setup']) { await go(h); await names('行事曆 ' + h); assert.ok(!/undefined|奇美|科務入口|泌尿/.test(await txt()), h); } await go('month'); await shot('cal');
    await go('att'); assert.ok(/假讀書/.test(await p.innerText('#app')), '勾了平日白天也調查'); await p.click('td.cl >> nth=0'); await p.waitForTimeout(200); assert.strictEqual(Object.keys((await K()).att).length, 1); await shot('cal-att');
    await go('list'); await p.click('.ev:has-text("假讀書")'); assert.ok(/出席只記在這台裝置/.test(await p.innerText('.ibox'))); assert.strictEqual(await p.locator('[data-act=attlink]').count(), 0); await p.click('.ibox button[data-act=close]');
    // 刀房設定改了但還沒存回：存行事曆後要維持「還沒存回」
    await p.evaluate(() => { const c = JSON.parse(localStorage.getItem('or:config/main')); c.cfg.topSur = '我改的'; c.ts = Date.now(); localStorage.setItem('or:config/main', JSON.stringify(c)); });
    await p.click('[data-sput]'); await p.waitForSelector('text=✓ 已存回平台'); assert.ok(/1 筆的會議連結或電話/.test(await p.innerText('#siteMsg')), await p.innerText('#siteMsg'));
    const s1 = E.api('', 'site', { code }).cfg, js = JSON.stringify(s1.cal); assert.ok(s1.rooms && s1.res.length, '其他設定還在'); assert.ok(!/123456789|"att"/.test(js) && /假年會/.test(js) && s1.cal.rules.length === 1, js); assert.notStrictEqual(s1.topSur, '我改的');
    assert.ok(await p.evaluate(() => JSON.parse(localStorage.getItem('or:config/main')).ts > JSON.parse(localStorage.getItem('__ts'))), '刀房設定維持還沒存回');
    ok('行事曆各院版：自己的分類、例行會議、人員；存回平台不含出席和長數字，沒有我們科的字');
    // 同事改了平台：新增一筆、刪一筆、改一筆（夾帶惡意內容）→ 併進來，這台自己的不會不見
    const u2 = Math.floor(Date.now() / 1e3 + 60).toString(36), ev = s1.cal.events; ev.find(e => e.title === '假年會').title = '假年會改期'; ev.find(e => e.title === '假年會改期').u = u2; const c9 = JSON.parse(E.db['open/cfg/' + code]);
    c9.cal = { ...s1.cal, events: [...ev, { id: 'zz', u: u2, title: '<img src=x onerror=window.__x=11>同事加的', date: D(5), cat: '"><img src=x onerror=window.__x=12>', time: '"><b>' }, { id: 'bad', u: u2, title: '壞日期', date: '<x>' }], opt: { u: u2, all: 1, cats: [{ k: 'sem', n: '同事改的分類', c: 'red;background:url(x)', a: 1 }] } }; E.db['open/cfg/' + code] = JSON.stringify(c9); const h9 = JSON.parse(E.db['open/hosp']); h9[0].ts = Date.now() + 5e7; E.db['open/hosp'] = JSON.stringify(h9);
    await go('list'); await add('這台沒存回的', D(3)); await p.reload(); await p.waitForSelector('text=假年會改期'); const t2 = await p.innerText('#app'); assert.ok(/同事加的/.test(t2) && /這台沒存回的/.test(t2) && !/壞日期/.test(t2), t2); assert.strictEqual(await p.evaluate(() => window.__x), 0);
    assert.ok(/123456789/.test(JSON.stringify(await K())), '這台自己的會議代碼還在'); assert.strictEqual(await p.evaluate(() => JSON.parse(localStorage.getItem('or:config/main')).cfg.topSur), '我改的'); assert.ok(!await p.locator('[data-sget]').count(), '只有行事曆變了，不問要不要套用刀房設定');
    await p.click('.ev:has-text("同事加的")'); await p.click('[data-act=del1]'); await p.waitForTimeout(200); await p.click('[data-sput]'); await p.waitForSelector('text=✓ 已存回平台');
    await p.goto(U + 'open.html'); await wipe(); await p.goto(cal + '#list'); await p.waitForSelector('text=假年會改期'); const t3 = await p.innerText('#app'); assert.ok(/這台沒存回的/.test(t3) && !/同事加的/.test(t3), '換一台：有新的、刪掉的不會跑回來：' + t3); assert.deepStrictEqual(bad, []); ok('行事曆：同事的修改逐筆併進來，刪掉的不會跑回來，惡意內容不會執行');
    // 接自己的試算表：活動和出席都寫到那裡，平台上的當起點
    pw = 'pw'; E.api('a', 'hospSave', { code, be: BE }); await p.reload(); await p.waitForTimeout(3000); await p.waitForSelector('text=行事曆同步到你們自己的試算表'); await p.waitForSelector('text=假年會改期'); assert.strictEqual(await p.locator('[data-sput]').count(), 0); if (!await p.locator('.bar [data-act=new]').count()) await p.click('[data-act=edit]'); await add('試算表活動', D(6)); await p.waitForTimeout(600);
    const bk = JSON.parse(B.doGet({ parameter: { token: 'pw', key: 'calendar/events' } })).value; assert.ok(bk.events.some(e => e.title === '試算表活動') && bk.events.some(e => e.title === '假年會改期')); await p.click('.ev:has-text("假讀書")'); await p.click('[data-act=attlink]'); assert.ok((await p.evaluate(() => navigator.clipboard.readText())).includes('calendar.html?site=' + encodeURIComponent(code) + '&')); E.api('a', 'hospSave', { code, be: '' }); assert.deepStrictEqual(bad, []); ok('行事曆：接自己的試算表後同步活動，出席連結帶自己醫院的代碼'); }
  // 科會、科務入口各院版
  { const U2 = f => board.replace('index', f), wipe = () => p.evaluate(c => Object.keys(localStorage).filter(k => k.startsWith('site:' + c + ':')).forEach(k => Storage.prototype.removeItem.call(localStorage, k)), code), M = () => p.evaluate(() => JSON.parse(localStorage.getItem('or:meeting/plan')));
    const D = n => { const d = new Date(Date.now() + n * 864e5); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }, go = async h => { await p.evaluate(h => { location.hash = h; }, h); await p.waitForTimeout(150); }, clean = async w => { await names(w); const t = await txt(); assert.ok(!/undefined|NaN|奇美|泌尿|Drive|科會簡報|簡報[已還議公截]|LINE 公告/.test(t), w + '：' + (t.match(/.{12}(undefined|NaN|奇美|泌尿|Drive|科會簡報|簡報[已還議公截]|LINE 公告).{12}/) || [])[0]); };
    const wd = new Date(Date.now() + 2 * 864e5).getDay(), bump = f => { const c = JSON.parse(E.db['open/cfg/' + code]); f(c); E.db['open/cfg/' + code] = JSON.stringify(c); const h = JSON.parse(E.db['open/hosp']); h[0].ts = Date.now() + 9e7; E.db['open/hosp'] = JSON.stringify(h); };
    { const h = JSON.parse(E.db['open/hosp']); h[0].ts = Date.now() - 9e4; E.db['open/hosp'] = JSON.stringify(h); }
    await p.goto(U + 'open.html#board'); await wipe(); await p.reload(); await p.click('section a:text-is("科務入口")'); await p.waitForSelector('text=還沒設定，到科會'); await clean('入口'); await p.click('.tools a:has-text("科會")'); await p.waitForURL(/meeting\.html\?site=/); await p.waitForSelector('text=第一次用'); assert.strictEqual(await p.textContent('h1'), '測試醫院 一般外科 科會');
    await p.click('[data-act=start]'); await p.waitForSelector('#mset'); await p.fill('[data-ch=opt][data-f=nm]', '晨報<b>'); await p.press('[data-ch=opt][data-f=nm]', 'Tab'); await p.waitForTimeout(150); if (wd !== 2) { await p.check(`[data-ch=odow][data-v="${wd}"]`); await p.waitForTimeout(150); await p.uncheck('[data-ch=odow][data-v="2"]'); await p.waitForTimeout(150); }
    await p.fill('[data-ch=oty][data-k=vendor][data-f=n]', '感控'); await p.press('[data-ch=oty][data-k=vendor][data-f=n]', 'Tab'); await p.waitForTimeout(150); await p.click('[data-act=tydel][data-k=share]'); await p.waitForTimeout(150); await shot('mtg-set');
    const o1 = (await M()).opt; assert.strictEqual(o1.nm, '晨報b'); assert.deepStrictEqual(o1.dow || [2], [wd]);   /* 星期天跑時後天就是預設的星期二，沒改就不存 */ assert.ok(!o1.types.some(x => x.k === 'share')); assert.ok((await p.innerText('#mset')).includes('下次：' + (+D(2).slice(5, 7)) + '/' + (+D(2).slice(8))));
    await go('home'); await p.click('text=看規劃'); await p.click('.hero [data-act=paste]'); await p.fill('#pf textarea', '1. 排刀規定更新\n感控宣導 - 假甲\n併發症 MM 報告 - 假阿戊\n病歷 1234567'); await p.click('#pf [type=submit]'); await p.waitForTimeout(250); const it = (await M()).items; assert.deepStrictEqual(it.map(x => [x.title, x.t, x.d]), [['排刀規定更新', 'notice', D(2)], ['感控宣導 - 假甲', 'vendor', D(2)], ['併發症 MM 報告 - 假阿戊', 'mm', D(2)]]); assert.ok(it[2].who.includes('假阿戊'));
    await p.click('details[data-det=rules] summary'); await p.click('[data-act=radd][data-n="併發症及死亡討論"]'); await p.waitForTimeout(200); await go('notice'); await p.fill('textarea[data-f=note]', '請於 1/20 前繳交問卷\n一般說明'); await p.press('textarea[data-f=note]', 'Tab'); await p.waitForTimeout(150); await p.evaluate(() => 0); await p.click('[data-act=pin]'); await p.waitForTimeout(150); await go('todo'); assert.ok(/繳交問卷/.test(await p.inputValue('[data-ch=todo][data-f=title]')), '公告裡要做的事自動列出來');
    await p.click('[data-act=tdel]'); await p.waitForTimeout(150); await p.click('[data-act=tadd]'); await p.waitForTimeout(150); await p.fill('[data-ch=todo][data-f=title]', '假事項'); await p.press('[data-ch=todo][data-f=title]', 'Tab'); await p.waitForTimeout(150);
    for (const e of [1, 0]) { for (const h of ['home', 'plan', 'notice', 'todo', 'subs', 'log', 'stat', 'set']) { await go(h); await clean('科會 ' + h); } if (e) await p.click('[data-act=edit]'); } await go('plan'); await shot('mtg');
    assert.ok(/有還沒存回的/.test(await p.innerText('#siteBar'))); await p.click('[data-sput]'); await p.waitForSelector('text=✓ 已存回平台'); assert.ok(!/有還沒存回的/.test(await p.innerText('#siteBar'))); const c1 = E.api('', 'site', { code }).cfg; assert.ok(c1.rooms && c1.cal && c1.mtg.items.length === 3 && c1.mtg.opt.nm === '晨報b' && c1.mtg.todos.some(x => x.del && x.src), JSON.stringify(c1.mtg));
    ok('科會各院版：開會時間、名稱、類型自己設，貼上議程自動分類，公告裡的待辦自動列出，存回平台不動其他設定');
    // 入口：連結、資訊、版面；別頁的資料會帶進來
    await p.click('#siteBar a:has-text("入口")'); await p.waitForSelector('text=排刀規定更新'); const h1 = await txt(); assert.ok(/假事項/.test(h1) && /感控宣導/.test(h1) && !/<b>/.test(h1), h1);
    await p.click('[data-a=edit]'); await p.click('[data-a=add][data-l=links]'); await p.waitForTimeout(200); await p.fill('[data-l=links][data-f=title]', '假系統'); await p.press('[data-l=links][data-f=title]', 'Tab'); await p.waitForTimeout(150); await p.fill('[data-l=links][data-f=url]', 'example.org/a?b=1&c=2'); await p.press('[data-l=links][data-f=url]', 'Tab'); await p.waitForTimeout(150);
    await p.click('[data-a=add][data-l=info]'); await p.waitForTimeout(200); await p.fill('[data-l=info][data-f=note]', '護理站 5123\n手機 0912345678'); await p.press('[data-l=info][data-f=note]', 'Tab'); await p.waitForTimeout(150); await p.uncheck('[data-b=week]'); await p.waitForTimeout(150); await p.click('[data-a=down][data-k=tools]'); await p.waitForTimeout(150); await shot('hub-edit'); await p.click('[data-a=edit]');
    assert.strictEqual(await p.getAttribute('.lks a', 'href'), 'https://example.org/a?b=1&c=2'); assert.ok(!await p.locator('section[data-k=week]').count()); assert.strictEqual(await p.getAttribute('main>section', 'data-k'), 'today'); await clean('入口'); await shot('hub'); await p.click('[data-sput]'); await p.waitForSelector('text=✓ 已存回平台'); assert.ok(/1 筆/.test(await p.innerText('#siteMsg'))); assert.ok(!/0912345678/.test(E.db['open/cfg/' + code]) && /假系統/.test(E.db['open/cfg/' + code]));
    // 換一台：都在；惡意內容不執行；改過的以新的為準
    const u = Math.floor(Date.now() / 1e3 + 60).toString(36), x = '<img src=x onerror=window.__x=21>'; bump(c => { c.hub.links.push({ id: 'q1', u, title: x + '壞', url: 'javascript:window.__x=22' }, { id: 'q2', u, title: '引號', url: 'https://x.org/"onmouseover="window.__x=23' }); c.hub.info.push({ id: 'q3', u, title: x, note: x }); c.hub.opt = { u, blocks: [{ k: '"><b>', on: 1 }, { k: 'links', on: 1 }] }; c.mtg.items.push({ id: 'q4"x', u, title: x + '同事加的公告', t: 'notice"><b>', d: D(2), who: x, note: x }); c.mtg.items[0].title = '同事改過的規定'; c.mtg.items[0].u = u; c.mtg.opt.types.push({ k: '"><img>', n: x, nt: 1 }); c.mtg.opt.u = u; c.mtg.opt.nm = x + '會'; });
    await p.goto(U + 'open.html'); await wipe(); await p.goto(U2('portal')); await p.waitForSelector('text=假系統'); await p.waitForSelector('text=同事改過的規定'); assert.strictEqual(await p.locator('.lks a[href^=javascript]').count(), 0); assert.strictEqual(await p.getAttribute('main>section', 'data-k'), 'links');
    await p.goto(U2('meeting')); await p.waitForSelector('text=同事加的公告'); await p.click('[data-act=edit]'); for (const h of ['home', 'plan', 'notice', 'todo', 'subs', 'log', 'stat', 'set']) await go(h); await go('todo'); assert.ok(!/繳交問卷/.test(await p.innerHTML('#app')), '不顯示的自動事項換一台也不會跑回來'); assert.strictEqual(await p.evaluate(() => window.__x), 0); assert.ok(!await p.locator('[data-sget]').count()); assert.deepStrictEqual(bad, []); ok('科務入口：連結、資訊、版面自己設，帶進班表、行事曆、公告、事項；換一台都在，惡意內容不會執行');
    // 接自己的試算表
    pw = 'pw'; E.api('a', 'hospSave', { code, be: BE }); await p.reload(); await p.waitForTimeout(3000); await p.waitForSelector('text=科會資料同步到你們自己的試算表'); if (!await p.locator('.hbtn.on').count()) await p.click('[data-act=edit]'); await go('todo'); await p.click('[data-act=tadd]'); await p.waitForTimeout(700); const bm = JSON.parse(B.doGet({ parameter: { token: 'pw', key: 'meeting/plan' } })).value; assert.ok(bm.items.some(y => y.title === '同事改過的規定') && bm.todos.length >= 2);
    await p.goto(U2('portal')); await p.waitForSelector('text=假系統'); await p.click('[data-a=edit]'); await p.click('[data-a=add][data-l=info]'); await p.waitForTimeout(700); assert.ok(JSON.parse(B.doGet({ parameter: { token: 'pw', key: 'hub/site' } })).value.links.length >= 1); assert.strictEqual(await p.locator('[data-sput]').count(), 0); E.api('a', 'hospSave', { code, be: '' }); assert.deepStrictEqual(bad, []); ok('科會、入口：接自己的試算表後直接同步'); }
  // 小工具：改、試跑、隔離
  await p.goto(U + 'open.html?edit=b-sprint#tools'); await p.waitForSelector('#ef [name=html]'); assert.ok(/衝刺/.test(await p.inputValue('#ef [name=html]')), '帶入程式碼');
  await p.fill('#ef [name=t]', '假惡意工具'); await p.fill('#ef [name=html]', `<h1 id=r>跑</h1><script>var R=[];try{parent.document.title;R.push('parent')}catch(e){}try{if(localStorage.getItem('or:auth'))R.push('auth')}catch(e){}localStorage.setItem('k','v');
   fetch('${EV}/f').then(function(){R.push('fetch')},function(){}).then(function(){document.getElementById('r').textContent='結果:'+R.join();new Image().src='${EV}/i';location.href='${EV}/nav?x=1'})<\/script>`.replace('<\\/', '</'));
  await p.click('#ef button.btn:not([type=button])'); await p.waitForSelector('article:has-text("假惡意工具")'); await shot('tools');
   await p.click('article:has-text("假惡意工具") h3 a'); await p.waitForSelector('iframe'); await p.waitForTimeout(1500); if (!evil.length) { await p.request.get(EV + '/check'); assert.deepStrictEqual(evil.splice(0), ['/check'], '伺服器有在數'); }
  assert.deepStrictEqual(evil, [], '不能連網、不能轉到外部網站'); assert.strictEqual(await p.evaluate(() => Object.keys(localStorage).filter(k => /^openapp:t/.test(k)).map(k => localStorage.getItem(k)).join()), '{"k":"v"}', '只存進自己的區'); ok('小工具：改成自己的版本；隔離執行，讀不到登入資料、連不出去');
  // 奇美群組：沒登入先記著邀請，登入後自動加入；選「只有奇美的人」
  { const gi = E.api('boss', 'grpLink').inv, au = await p.evaluate(() => { const v = localStorage.getItem('or:auth'); localStorage.removeItem('or:auth'); return v; });
    await p.goto(U + 'open.html?join=' + gi + '#tools'); await p.waitForSelector('text=你收到奇美群組的邀請'); assert.ok(!/join/.test(p.url()), '網址列不留邀請碼'); await p.evaluate(v => localStorage.setItem('or:auth', v), au); await p.reload(); await p.waitForSelector('text=✓ 已加入奇美'); await p.waitForSelector('text=還沒有只給奇美看的作品'); assert.strictEqual(await p.locator('[data-a=ginv]').count(), 0, '一般成員沒有邀請按鈕'); await shot('grp');
    await p.click('[data-a=new]'); assert.strictEqual(await p.inputValue('#ef [name=vis]'), 'grp'); await p.selectOption('#ef [name=cat]', '護理'); await p.fill('#ef [name=t]', '假護理工具'); await p.fill('#ef [name=html]', '<h1>護</h1>'); await p.click('#ef button.btn:not([type=button])'); await p.waitForSelector('article:has-text("假護理工具"):has-text("只有奇美的人")');
    await p.evaluate(() => localStorage.setItem('or:auth', JSON.stringify(Object.assign(JSON.parse(localStorage.getItem('or:auth')), { token: 'boss' })))); await p.reload(); await p.click('.chip:text-is("奇美")'); await p.waitForSelector('article:has-text("假護理工具")'); await p.click('text=邀請同事加入'); await p.click('text=複製邀請連結'); await p.waitForSelector('text=目前 1 人加入'); assert.ok((await p.evaluate(() => navigator.clipboard.readText())).includes('open.html?join=' + gi)); await shot('grp-admin'); await p.evaluate(v => localStorage.setItem('or:auth', v), au); await p.reload(); ok('奇美群組網頁：邀請連結登入後自動加入，作品只給奇美的人看，管理員可以複製連結'); }
  // 作品頁：給 AI 的說明、好幾個檔合成一個、公開待審 → 審核 → 讚、留言
  await p.goto(U + 'open.html#tools'); await p.click('[data-a=new]'); await p.selectOption('#ef [name=cat]', '讀書方式'); await p.click('#efm summary'); await p.waitForSelector('#ef'); await p.fill('#ef [name=want]', '滑卡片'); await p.click('[data-a=ask]'); await p.waitForSelector('text=✓ 已複製，貼給 AI'); const cb = await p.evaluate(() => navigator.clipboard.readText()); assert.ok(/滑卡片/.test(cb) && /STUDY\.mark/.test(cb) && /不能連網/.test(cb)); await shot('make');
  await p.setInputFiles('#hfile', [['index.html', '<title>合成測試</title><link rel="stylesheet" href="css/a.css"><h1>合</h1><img src="p.png"><script src="js/m.js"></script><script src="https://cdn.example/x.js"></script>'], ['a.css', 'h1{color:red;background:url(p.png)}'], ['m.js', 'document.title="</script>"'], ['p.png', 'png']].map(([name, t]) => ({ name, mimeType: 'text/plain', buffer: Buffer.from(t) })));
  await p.waitForSelector('text=這些不會動'); const hv = await p.inputValue('#ef [name=html]'); assert.ok(/<style>h1\{color:red;background:url\("data:/.test(hv) && /<img src="data:/.test(hv) && /<\\\/script>"<\/script>/.test(hv) && /cdn\.example/.test(hv), hv); assert.strictEqual(await p.inputValue('#ef [name=t]'), '合成測試');
  await p.fill('#ef [name=how]', '<img src=x onerror=window.__x=7>'); await p.fill('#ef [name=html]', `<h1>讀</h1><p id=o></p><script>var q=STUDY.questions;document.getElementById('o').textContent=q.length+'題'+q[0].q;STUDY.mark(q[0].id,true);STUDY.mark('nope',true)<\/script>`.replace('<\\/', '</')); await p.click('#ef button.btn:not([type=button])'); await p.waitForSelector('text=管理員看過後就會公開');
  const wid = JSON.parse(E.db['open/tools']).find(t => t.t === '合成測試').id; E.api('boss', 'toolOk', { id: wid }); E.api('b', 'say', { id: wid, x: '<img src=x onerror=window.__x=8>', by: '<b>假' });
  await p.goto(U + 'open.html?w=' + wid + '#tools'); await p.waitForSelector('text=<b>假'); await p.fill('#sf [name=x]', '謝謝'); await p.click('#sf .btn'); await p.waitForSelector('b:has-text("匿名"),b:has-text("測試")'); assert.strictEqual(await p.evaluate(() => window.__x), 0); await shot('one'); ok('作品：給 AI 的說明、多個檔合成一個、審核後公開、留言，惡意內容不會執行');
  // 讀書網站：建立 → 貼考古題 → 練習
  await p.goto(U + 'open.html#study'); await p.click('[data-a=qnew]'); await p.click('[data-p=md1]'); await p.fill('#qf [name=name]', '假國考讀書'); await p.check('#qf [name=pub]'); await shot('quiz-edit'); await p.click('#qf button.btn:not([type=button])'); await p.waitForSelector('text=建立好了');
  await shot('study1'); await p.click('article:has-text("假國考讀書") a:has-text("上傳題目")'); await p.waitForSelector('text=直接貼上考古題文字'); assert.strictEqual(await p.textContent('h1'), '假國考讀書'); assert.ok(!/外專|ATLS|科務入口|外科讀書/.test(await p.innerText('body')), '沒有外科讀書的字');
  await p.click('summary:has-text("貼上考題")'); await p.fill('[data-pt=q]', Array.from({ length: 6 }, (_, i) => `${i + 1}. 假題目${i + 1}？\n(A)甲 (B)乙 (C)<img src=x onerror=window.__x=9> (D)丁`).join('\n')); await p.fill('[data-pt=a]', '1-6 BBBBBB'); await p.click('[data-act=psplit]'); await p.waitForSelector('text=上傳這 6 題'); await shot('paste');
  await p.check('#bpub'); await p.click('[data-act=pup]'); await p.waitForSelector('text=新增 6'); await p.click('nav >> text=刷題'); await p.waitForSelector('.qtext'); await p.click('[data-pick=B]'); await p.waitForSelector('text=✓ 答對'); await p.setViewportSize({ width: 390, height: 844 }); await shot('quiz-m'); await p.setViewportSize({ width: 1280, height: 900 });
  await p.click('nav >> text=讀法'); await p.waitForSelector('text=合成測試'); await shot('mine'); await p.click('text=合成測試'); await p.waitForSelector('text=✓ 進度已存', { timeout: 9000 }); const sf = await (await p.$('iframe')).contentFrame(); assert.ok(/^6題假題目/.test(await sf.textContent('#o'))); await p.click('#bk'); await p.waitForSelector('text=換一種讀法'); assert.strictEqual(await p.textContent('h1'), '假國考讀書'); ok('讀法：用自己的題庫、進度存回同一份');
  await p.click('[data-exam$=e2]'); await p.waitForSelector('text=醫學（二）題庫還是空的'); assert.strictEqual(await p.evaluate(() => window.__x), 0); ok('讀書網站：選國考範本建立、貼考古題自動拆題、公開、刷題，考試分開');
  if (process.env.SHOT) { await p.setViewportSize({ width: 390, height: 844 }); for (const h of ['study', 'tools', 'board']) { await p.goto(U + 'open.html#' + h); await p.waitForTimeout(400); await p.screenshot({ path: process.env.SHOT + '/' + h + '-m.png' }); } }
  // 試用（?site=try）：不連平台，用內建的假醫院，不能存回平台
  bad.length = 0; await p.goto(U + 'portal.html?site=try'); await p.waitForSelector('text=示範醫院 外科 科務入口'); await p.waitForSelector('text=期刊討論會'); await p.waitForSelector('.tools img'); assert.ok(/建立我們醫院的版本/.test(await p.innerText('#siteBar')), '試用標語');
  await p.reload(); await p.waitForSelector('text=新人須知'); await p.waitForTimeout(800); assert.ok(/portal\.html\?site=try$/.test(p.url()), '不會一直重新整理'); assert.deepStrictEqual(bad, [], '試用不連我們科的資料');
  await p.goto(U + 'calendar.html?site=try'); await p.waitForSelector('text=示範醫院 外科 行事曆'); ok('試用科務入口：假醫院、不連平台、可以換到行事曆');
  // or-site.js 載入失敗：不能打開我們科的調度板
  await ctx.route(/or-site\.js/, r => r.abort()); bad.length = 0; await p.goto(board).catch(() => {}); await p.waitForURL(/open\.html/); assert.ok(!bad.some(x => /key=days/.test(x)), '沒有讀我們科的刀表'); for (const h of ['roster', 'calendar', 'meeting', 'portal']) { await p.goto(board.replace('index', h)).catch(() => {}); await p.waitForURL(/open\.html/); }
  await ctx.route(/surg-site\.js/, r => r.abort()); await p.goto(U + 'surg.html?site=abc').catch(() => {}); await p.waitForURL(/open\.html#study/); assert.deepStrictEqual(bad, []);
  ok('or-site.js、surg-site.js 沒載入就退回平台，不會打開我們科的資料');
  assert.deepStrictEqual(errs, [], '沒有 JS 錯誤'); await b.close(); srv.close(); es.close(); console.log('共用工具站測試全部通過（' + n + ' 項）');
})().catch(e => { console.error(e); process.exit(1); });
