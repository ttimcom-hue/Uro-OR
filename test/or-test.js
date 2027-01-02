// 刀房調度板（index.html）整頁測試：在真的瀏覽器裡打開調度板，Apps Script 用記憶體裡的假資料庫代替。
// 檢查：匯入假刀表（cancer/sample-or.txt）每天的刀數、重新匯入不會重複、各分頁打得開、
//       名冊改身分不會被調度板改回去（2026-12 的 bug）、整頁沒有 JS 錯誤。全部假資料、不連網。
// 需要 Playwright（Claude Code 雲端環境已內建）；沒有的話印出「略過」。
// 用法：node test/or-test.js
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
let chromium;
try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過調度板整頁測試'); process.exit(0); }
const ROOT = path.join(__dirname, '..');

// 假的 Apps Script：key-value
const db = {};
let orAuto = null, orLive = null, cancerN = 0, orReq = null, orReqN = 0, failGet = false, livePub = false;
function api(method, q, body) {
  if (method === 'POST') {
    const b = JSON.parse(body || '{}');
    if (b.action === 'setMany') { b.items.forEach(x => { db[x.key] = x.value; }); return { ok: true }; }
    if (b.action === 'cancerImport') { cancerN++; return { ok: true, value: { newN: 0 } }; }
    if (b.action === 'orLiveGet') { if (livePub && orLive && orLive.rooms) { const pv = { pub: true, ts: orLive.ts, date: orLive.date, tdv: true, rooms: orLive.rooms.filter(x => !x.yd).map(x => ({ r: x.r, s: x.s, op: x.op, t: x.t, ps: x.ps, as: x.as, ae: x.ae, td: true })) }; return { ok: true, value: pv.ts > (+b.since || 0) ? pv : { ts: pv.ts, pub: true } }; }
      const lv = orLive && orLive.rooms && !orLive.noTd ? Object.assign({ tdv: true }, orLive, { rooms: orLive.rooms.map(x => x.yd ? x : Object.assign({ td: true }, x)) }) : orLive; return { ok: true, value: lv && lv.ts > (+b.since || 0) ? lv : lv && { ts: lv.ts } }; }
    if (b.action === 'orReq') { if (orReq && Date.now() - orReq.ts < 3e5) return { ok: false, err: 'wait' }; orReqN++; orReq = { id: 'r' + orReqN, ts: Date.now(), at: Date.now(), st: 'wait', msg: '' }; return { ok: true, value: orReq }; }
    if (b.action === 'orReqGet') return { ok: true, value: orReq };
    if (b.action === 'orGet') return { ok: true, value: orAuto && orAuto.ts > (+b.since || 0) ? orAuto : orAuto && { ts: orAuto.ts } };
    if (b.action) return { ok: true, value: null };
    db[b.key] = b.value; return { ok: true };
  }
  if (q.get('action') === 'authcfg') return { ok: true, value: { on: false } };
  if (q.get('keys')) { const v = {}; q.get('keys').split(',').forEach(k => { v[k] = db[k] ?? null; }); return { ok: true, value: v }; }
  if (q.get('key')) return { ok: true, value: db[q.get('key')] ?? null };
  return { ok: true, value: null };
}
const server = http.createServer((req, res) => {
  const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : /\.js$/.test(f) ? 'text/javascript' : 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
});

(async () => {
  await new Promise(r => server.listen(0, r));
  const BASE = 'http://localhost:' + server.address().port + '/';
  const b = await chromium.launch();
  const ctx = await b.newContext({ viewport: { width: 1200, height: 900 } });
  await ctx.route(/fonts\.googleapis|fonts\.gstatic|accounts\.google|jsdelivr|raw\.githubusercontent|tesseract|ttimcom-hue\.github\.io/, r => r.abort());
  await ctx.route(/script\.google/, async r => {
    const req = r.request(), u = new URL(req.url());
    if (failGet && req.method() === 'GET') return r.abort();
    r.fulfill({ contentType: 'application/json', body: JSON.stringify(api(req.method(), u.searchParams, req.postData())) });
  });
  const p = await ctx.newPage();
  const errs = [];
  p.on('pageerror', e => errs.push(e.message));
  p.on('dialog', d => d.accept());
  const cases = () => Object.fromEntries(Object.keys(db).filter(k => /^days\//.test(k)).sort().map(k => [k.slice(5), (db[k].cases || []).length]));
  const importText = async txt => {
    await p.click('[data-imp]');
    await p.waitForSelector('#impT');
    await p.fill('#impT', txt);
    await p.evaluate(() => { const x = [...document.querySelectorAll('.impm button')].find(e => e.textContent.trim() === '匯入'); x.click(); });
    await p.waitForTimeout(2500);
    await p.evaluate(() => { const m = document.querySelector('.impm'); if (m) m.remove(); });
  };

  // 名冊：測甲已在入口改成主治（調度板設定裡還是住院醫師），測丁只在調度板（會觸發 rosterPush）
  db['config/main'] = { ts: 1, cfg: { res: [{ id: 'a', n: '測甲', lv: 'R2', on: true }, { id: 'd', n: '測丁', lv: 'R1', on: true }], sur: [{ n: '黃冠華', p: 9, sp: 1 }] } };
  db['common/people'] = { ts: 5, people: [{ id: 'a', n: '測甲', role: 'VS', lv: '主治醫師', on: true, ts: 5 }] };

  await p.goto(BASE + 'index.html');
  await p.waitForTimeout(2500);

  // 1. 匯入假刀表
  const txt = fs.readFileSync(path.join(ROOT, 'cancer', 'sample-or.txt'), 'utf8');
  await importText(txt);
  const first = cases();
  assert.deepStrictEqual(first, { '2026-12-08': 2, '2026-12-09': 1, '2026-12-10': 1, '2026-12-15': 1 }, '每天的刀數：' + JSON.stringify(first));

  // 2. 重新匯入同一份：不重複
  await importText(txt);
  assert.deepStrictEqual(cases(), first, '重新匯入後刀數不變：' + JSON.stringify(cases()));

  // 3. 各分頁打得開、有內容
  for (const t of ['plan', 'er', 'prep', 'res', 'set', 'help', 'fb']) {
    await p.evaluate(t => { location.hash = t; }, t);
    await p.waitForTimeout(400);
    const n = (await p.textContent('main')).replace(/\s+/g, '').length;
    assert.ok(n > 20, '分頁 ' + t + ' 是空的');
  }

  // 4. 名冊改身分不會被改回去
  const pp = db['common/people'].people;
  assert.strictEqual(pp.find(x => x.id === 'a').role, 'VS', '測甲仍是主治：' + JSON.stringify(pp));
  assert.ok(pp.some(x => x.id === 'd' && x.role === 'R'), '調度板的住院醫師測丁有同步到名冊');
  const C = db['config/main'].cfg;
  assert.ok(!C.res.some(x => x.id === 'a') && (C.exRes || {}).a === '測甲', '測甲從調度板住院醫師拿掉、名字留在 exRes');

  // 4b. MR fusion 暫停（設定 mrfOff）：術前準備頁出現提醒；在提醒上取消勾選就恢復、存回設定
  db['config/main'] = { ...db['config/main'], ts: Date.now() + 1e7, cfg: { ...db['config/main'].cfg, mrfOff: true } };
  await p.goto(BASE + 'index.html#prep');
  await p.reload();
  await p.waitForTimeout(2500);
  assert.ok(await p.$('#mrfOff'), 'fusion 暫停時術前準備頁要有提醒：' + (await p.textContent('main')).slice(0, 200));
  await p.evaluate(() => { const e = document.querySelector('#mrfOff [data-ch="mrfOff"]'); e.checked = false; e.dispatchEvent(new Event('change', { bubbles: true })); });
  await p.waitForTimeout(500);
  assert.ok(!(await p.$('#mrfOff')), '取消勾選後提醒消失');
  for (let t = 0; t < 30 && db['config/main'].cfg.mrfOff !== false; t++) await p.waitForTimeout(300);
  assert.strictEqual(db['config/main'].cfg.mrfOff, false, '取消有存回設定');

  // 廠商備機摘要（存檔時寫 days/日期.vd，給 LINE 小幫手）：(廠) 的刀有機器、房間、預估時段；達文西不算；不帶主治
  const vd = await p.evaluate(() => { const d = { date: '2030-01-02', cases: [{ id: 'va', room: '5', order: 1, surgeon: '假主治', procs: ['TURP (Rezum)(廠)'] }, { id: 'vb', room: '3', order: 1, surgeon: '假主治', procs: ['Davinci RARP(廠)'] }, { id: 'vc', room: '6', order: 1, surgeon: '假主治', procs: ['TURP'] }] }; dayVd(d); return d.vd; });
  assert.ok(vd && vd.length === 1 && vd[0].c === 'va' && vd[0].r === '5' && /Rezum/.test(vd[0].it + vd[0].k) && vd[0].s >= 0 && vd[0].e > vd[0].s && !JSON.stringify(vd).includes('假主治'), JSON.stringify(vd));
  // 4d. 明天刀房檢查（術前準備頁上方）：匯入會記每天的匯入時間 impAt；卡片列出台數、沒排到人、器材、超時，並標刀表新舊
  assert.ok(typeof db['days/2026-12-08'].impAt === 'number', '匯入要記這天的匯入時間 impAt');
  const st = await p.evaluate(() => { const n = new Date(2026, 11, 25, 18, 0); return [impStale(null, n).lv, impStale(new Date(2026, 11, 24, 20, 0).getTime(), n).lv, impStale(new Date(2026, 11, 25, 9, 0).getTime(), n).lv, impStale(new Date(2026, 11, 25, 17, 0).getTime(), n).lv]; });
  assert.deepStrictEqual(st, ['r', 'r', 'a', ''], '刀表新舊判斷：' + JSON.stringify(st));
  {
    const n0 = new Date(); let t = new Date(n0.getFullYear(), n0.getMonth(), n0.getDate() + 1); if (t.getDay() === 0) t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
    const tk = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
    db['days/' + tk] = { date: tk, ts: Date.now(), impAt: Date.now() - 3 * 864e5, cases: [{ id: 't1', room: '5', order: 1, surgeon: '假主治', procs: ['TURP'] }, { id: 't2', room: '6', order: 1, surgeon: '假主治', procs: ['URS'] }] };
    await p.goto(BASE + 'index.html#prep');
    await p.reload();
    await p.waitForSelector('#tmrChk', { timeout: 8000 });
    const tx = await p.textContent('#tmrChk');
    assert.ok(/明天刀房檢查/.test(tx) && /2 台/.test(tx) && /不是今天匯入/.test(tx) && /器材|撞機/.test(tx) && /住院醫師/.test(tx), '明天刀房檢查內容：' + tx);
    // 遠端「🔄 馬上從 HIS 更新」：沒登入看不到；登入後按了送出請求、顯示進度；5 分鐘內再按顯示要等
    assert.ok(!(await p.$('#tmrChk [data-orreq]')), '沒登入不顯示');
    await p.evaluate(() => { AUTH.signedIn = () => true; orReqLd = true; render(); });
    await p.click('#tmrChk [data-orreq]');
    await p.waitForFunction(() => /已送出，等院內電腦接手/.test(document.querySelector('#tmrChk .orReqSt').textContent), null, { timeout: 5000 });
    assert.strictEqual(orReqN, 1);
    orReq = null;
    await p.evaluate(() => { ORREQ = { id: 'r1', ts: Date.now() - 6e4, at: Date.now(), st: 'skip', msg: '倒數時有人按了取消，這輪不跑。' }; orReqShow(); });
    { const s = await p.textContent('#tmrChk .orReqSt'); assert.ok(/這輪沒跑：倒數時有人按了取消/.test(s), s); }
    await p.evaluate(() => { ORREQ = { id: 'r1', ts: Date.now() - 6e5, at: Date.now(), st: 'wait', msg: '' }; orReqShow(); });
    assert.ok(/院內電腦還沒回應/.test(await p.textContent('#tmrChk .orReqSt')), '5 分鐘沒接要提醒');
    orReq = { id: 'r9', ts: Date.now(), st: 'done', msg: '' };
    await p.click('#tmrChk [data-orreq]');
    await p.waitForFunction(() => /5 分鐘內只能按一次/.test(document.querySelector('#tmrChk .orReqSt').textContent), null, { timeout: 5000 });
    assert.strictEqual(orReqN, 1, '被擋就不算');
    await p.evaluate(() => { ORREQ = null; });
  }
  // 4e. 自動匯入：院內電腦 or-sync 上傳的去識別化刀表（病歷號換成 99＋病人代碼、姓名換成「—」），登入的人打開調度板就匯入；不送癌症討論會表
  {
    // 用遠在以後的日期（2030-12-31），不要撞到「明天刀房檢查」用的真實明天
    const deid = txt.replace(/^9\d{7}$/gm, m => '99' + m.slice(-4)).replace(/^測試.$/gm, '—').replace(/1151215/g, '1191231');
    orAuto = { ts: Date.now() + 5000, txt: deid, by: '測試' };
    const c0 = cancerN;
    await p.evaluate(async () => { AUTH.signedIn = () => true; await orAutoCheck(true); });
    for (let t = 0; t < 20 && !db['days/2030-12-31']; t++) await p.waitForTimeout(300);
    assert.ok(db['days/2030-12-31'] && db['days/2030-12-31'].cases.length === 1, '自動匯入新的一天：' + JSON.stringify(cases()));
    assert.strictEqual((db['days/2026-12-08'].cases || []).length, 2, '已有的天數刀數不變');
    for (let t = 0; t < 10 && !(db['meta/import'] && db['meta/import'].src === '自動匯入'); t++) await p.waitForTimeout(300);
    assert.strictEqual(db['meta/import'].src, '自動匯入');
    assert.strictEqual(cancerN, c0, '自動匯入不送癌症討論會表');
    assert.ok(!JSON.stringify(db).includes('90000001'), '沒有病歷號');
    // 「↩︎ 重新套用上次上傳」：刀表被弄亂（多了假的刀、房號錯）時，照最近一次上傳把今天起的刀重排；過去的日期不動；要按兩次
    {
      const r0 = db['days/2030-12-31'].cases[0].room;
      await p.evaluate(() => { window.orFreshFrom = '2030-12-30'; const d = JSON.parse(localStorage.getItem('or:days/2030-12-31')); d.cases[0].room = '4'; d.cases.push({ id: 'zz', room: '?', order: 1, surgeon: '亂入', procs: ['TURP'] }); localStorage.setItem('or:days/2030-12-31', JSON.stringify(d)); orReqLd = true; render(); });
      const n08 = (db['days/2026-12-08'].cases || []).length;
      await p.click('#tmrChk [data-orre]');
      assert.ok(/再按一次/.test(await p.textContent('#tmrChk [data-orre]')), '第一次只問確定');
      await p.click('#tmrChk [data-orre]');
      await p.waitForFunction(() => /已重新套用/.test(document.querySelector('#tmrChk .orReqSt').textContent), null, { timeout: 5000 });
      for (let t = 0; t < 20 && db['days/2030-12-31'].cases.length !== 1; t++) await p.waitForTimeout(300);
      const d31 = db['days/2030-12-31'];
      assert.ok(d31.cases.length === 1 && d31.cases[0].room === r0, '重排回上傳的樣子：' + JSON.stringify(d31.cases));
      assert.strictEqual((db['days/2026-12-08'].cases || []).length, n08, '過去的日期不動');
      await p.evaluate(() => { delete window.orFreshFrom; });
    }
    // 同一天好幾位病人：病歷號換成代碼後要分得開（全換成同一個佔位字會被合成一台）
    const same = await p.evaluate(() => parseText('病歷號\t姓名\t床號\t手術日\t時\t手術師\t癌\t手術位置\t手術名稱\n992498\t—\t\t1151226\t08:30\t假主治\tN\t3F R5\tTURP\n992095\t—\t\t1151226\tTF:1\t假主治\tN\t3F R5\tURS', '2026-12-26').length);
    assert.strictEqual(same, 2, '同一天兩位病人要分開：' + same);
    // or-sync 把新版 ope1100 匯出（12/28/2026、0830、TF1）換成的寫法：同一時段兩個術式、已刪都照原本規則
    const nv = await p.evaluate(() => parseText('病歷號\t姓名\t床號\t手術日\t時\t手術師\t癌\t手術位置\t手術名稱\t特殊器械\t來源\t送單日\t送單時\t麻醉\t預估失血\tASA\t科別\t刀別\n992516\t—\t\t1151228\t08:30\t黃冠華\tN\t3F R5\tTURP(廠)\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t常規\n992516\t—\t\t1151228\t08:30\t黃冠華\tN\t3F R5\tCystoscopy(全)\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t常規\n993725\t—\t\t1151228\tTF:1\t黃冠華\tN\t3F R5\tURS\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t已刪', '2026-12-28').map(r => [r.date, r.time, r.name, !!r.del]));
    assert.deepStrictEqual(nv, [['2026-12-28', '08:30', 'TURP(廠)', false], ['2026-12-28', '08:30', 'Cystoscopy(全)', false], ['2026-12-28', 'TF:1', 'URS', true]], JSON.stringify(nv));
    // 台數和 or-sync 紀錄的「約 N 台」算法一樣：6 列＝2 台（同病人同時段兩術式一台），已刪 2 列、分鐘非 10 倍數 1 列不算
    const H6 = '病歷號\t姓名\t床號\t手術日\t時\t手術師\t癌\t手術位置\t手術名稱\t特殊器械\t來源\t送單日\t送單時\t麻醉\t預估失血\tASA\t科別\t刀別\n';
    const r6 = (m, t, op, k) => `${m}\t—\t\t1151228\t${t}\t黃冠華\tN\t3F R5\t${op}\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t${k}`;
    const c6 = await p.evaluate(t => { const by = rowsToCases(parseText(t, '2026-12-28')); return [(by['2026-12-28'] || []).length]; },
      H6 + [r6(992501, '08:30', 'OP-1', '常規'), r6(992501, '08:30', 'OP-2', '常規'), r6(992502, 'TF:1', 'OP-3', '已刪'), r6(992502, 'TF:1', 'OP-4', '已刪'), r6(992503, 'TF:2', 'OP-5', '常規'), r6(992504, '08:35', 'OP-6', '常規')].join('\n'));
    assert.deepStrictEqual(c6, [2], '6 列＝2 台（已刪、分鐘非 10 倍數不算）：' + JSON.stringify(c6));
    // 刀表沒有房號：不同主刀分開放、不擠成一間；之後 HIS 有房號再匯入 → 換上房號，手動排的人和備註保留（12/30 R16、R06 變成同一間 R?）
    const rq = await p.evaluate(t => {
      const a = rowsToCases(parseText(t.replace(/\{L\}/g, ''), '2028-01-05'))['2028-01-05'];
      const rooms = [...new Set(a.map(c => c.room))].sort();
      a.forEach(c => { c.note = '手動備註'; c.res = '假住院醫師'; });
      const tg = { date: '2028-01-05', cases: a };
      const b2 = rowsToCases(parseText(t.replace(/(\t黃冠華\tN\t)\{L\}(\tTURP)/, '$1R16$2').replace(/(\t黃冠華\tN\t)\{L\}/, '$116房').replace(/\{L\}/g, ''), '2028-01-05'))['2028-01-05'];
      const m = mergeCases(tg, b2); const out = tg.cases;
      return { rooms, after: [...new Set(out.map(c => c.room))].sort(), note: out.every(c => c.note === '手動備註' && c.res === '假住院醫師'), m };
    }, H6.replace('1151228', '1170105') + ['992601\t—\t\t1170105\t08:30\t黃冠華\tN\t{L}\tTURP\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t常規', '992602\t—\t\t1170105\tTF:1\t黃冠華\tN\t{L}\tURS\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t常規', '992603\t—\t\t1170105\t08:30\t王致丞\tN\t{L}\tPCNL\t\t住\t1151220\t101010\tGA\t\t2\t泌尿外科\t常規'].join('\n').replace(/1151228/g, '1170105'));
    assert.deepStrictEqual(rq.rooms, ['6', '?黃冠華'], '沒有房號時：王致丞照週三範本放 R6，範本沒有的主治各自分開：' + JSON.stringify(rq));
    assert.deepStrictEqual(rq.after, ['16', '6'], '重新匯入換上房號（R16、16房都認得），還沒房號的照舊分開：' + JSON.stringify(rq));
    assert.ok(rq.note && rq.m.kept === 3, '手動內容保留：' + JSON.stringify(rq));
    // 傍晚 HIS 還沒排房：門診刀（來源「門」、幾點幾分）位置不是設定裡的房 → 放門診房；有猜房會記 lastGuess 提醒
    {
      const g = await p.evaluate(() => { const a = rowsToCases(parseText('病歷號\t姓名\t床號\t手術日\t時\t手術師\t癌\t手術位置\t手術名稱\t特殊器械\t來源\n992701\t—\t\t1170105\t09:00\t黃冠華\tN\t4\tCystoscopy\t\t門\n992702\t—\t\t1170105\t小夜\t黃冠華\tN\t\tURS\t\t住', '2028-01-05'))['2028-01-05']; return { op: '29', rooms: a.map(c => [c.room, c.eve]), n: lastGuess }; });
      assert.ok(g.op, '測試設定要有門診房');
      assert.deepStrictEqual(g.rooms.find(x => !x[1])[0], g.op, '門診刀放門診房：' + JSON.stringify(g));
      assert.ok(/^\?/.test(g.rooms.find(x => x[1])[0]) && g.n === 1, '小夜刀不猜：' + JSON.stringify(g));
    }
    // HIS 改了房 → 換上新房號；在調度板手動換過房的 → 保留
    const mv = await p.evaluate(() => {
      const C = (id, room, hisRoom, pt) => ({ id, date: '2028-01-06', room, hisRoom, pt, surgeon: '黃冠華', procs: ['TURP'], order: 1, slot: 0, fixed: true });
      const tg = { date: '2028-01-06', cases: [C('a', '5', '5', 'p1'), C('b', '7', '5', 'p2')] };
      mergeCases(tg, [C('x', '6', '6', 'p1'), C('y', '5', '5', 'p2')]);
      return tg.cases.map(c => c.pt + ':' + c.room).sort();
    });
    assert.deepStrictEqual(mv, ['p1:6', 'p2:7'], 'HIS 換房要跟、手動換房要留：' + JSON.stringify(mv));
    const n1 = JSON.stringify(cases());
    await p.evaluate(async () => { await orAutoCheck(true); });
    await p.waitForTimeout(500);
    assert.strictEqual(JSON.stringify(cases()), n1, '同一份不重複匯入');
  }
  // 4g. 📡 各房即時進度（院內 or-live 讀智慧手術室上傳）：只在今天的「今日排程」顯示；手術中、完成、急診、急診等太久
  {
    const n0 = new Date(), today = `${n0.getFullYear()}-${String(n0.getMonth() + 1).padStart(2, '0')}-${String(n0.getDate()).padStart(2, '0')}`;
    orLive = { ts: Date.now(), date: today, by: '測試', rooms: [{ r: 'R5', s: '假主治', op: 'TURP', t: '排刀(常規)', ps: '08:30', pe: '10:00', as: '08:40', ae: '09:50', pr: { ck: ['抽血', 'EKG'], icu: true, an: 'LA', pm: 75, rm: '備假器械', eq: [{ n: '假雷射', q: 1, l: true }, { n: '假C臂', q: 2 }] } }, { r: 'R5', s: '假主治', op: 'URS', t: '排刀(常規)', ps: '10:10', pe: '23:59', as: '10:20', ae: '' }, { r: 'R6', s: '假乙', op: 'PCNL', t: '急刀', ps: '13:00', pe: '15:00', as: '', ae: '' }, { r: 'R8', s: '假庚', op: 'RIRS', t: '常規刀', ps: '11:00', pe: '', as: '', ae: '' }, { r: 'R9', s: '假丙', op: 'Cysto', t: '常規刀', ps: '09:00', pe: '03:00', as: '09:00', ae: '' }, { r: 'R9', s: '假丙', op: 'Cysto', t: '常規刀', ps: '09:30', pe: '04:00', as: '09:30', ae: '' }], er: [{ w: 24, r: '', s: '假乙', ps: '' }], erq: [{ r: 'ER', s: '假丁', op: 'URS', t: '緊急刀', st: '未開始', ps: '15:00', up: true, q: 2, eta: 95, eta2: 130 }, { r: 'ER', s: '假己', op: 'DJ', t: '急刀', st: '未開始', ps: '', up: false, q: -1, eta: -1 }, { r: 'R6', s: '假戊', op: 'DJ', t: '急刀', st: '完成', ps: '' }] };
    // 調度板上有 R5 假主治兩台 → 進度直接標在刀卡和房名上；頂端只剩一行。急診刀表有假丁 URS
    const dk0 = db['days/' + today], er0 = db['er/list'];
    db['days/' + today] = { date: today, ts: Date.now(), cases: [{ id: 'lv1', room: '5', order: 2, surgeon: '假主治', procs: ['TURP'], note: '人工備註' }, { id: 'lv2', room: '5', order: 1, surgeon: '假主治', procs: ['URS'] }, { id: 'lv3', room: '7', order: 1, surgeon: '假庚', procs: ['RIRS'] }, { id: 'lv4', room: '7', order: 2, surgeon: '假辛', procs: ['Cysto'] }] };
    db['er/list'] = { items: [{ id: 'lve', s: '假丁', p: 'URS', t: 'urgent', st: 'wait', ad: today }], hosp: {} };
    livePub = true;   // 不登入時開頁就會讀（只拿公開欄位）
    await p.goto(BASE + 'index.html');
    await p.waitForSelector('nav.tabs', { timeout: 8000 });
    if (await p.$('[data-dtoday]')) await p.click('[data-dtoday]');
    await p.click('[data-act="tab"][data-k="plan"]');
    await p.waitForSelector('#liveCard', { timeout: 5000 });
    // 不登入（2026-12-30 Tim 開放）：看得到各房進度，但不寫回刀表、不自動加、不碰急診刀
    const before = JSON.stringify(db['days/' + today]), erb = JSON.stringify(db['er/list']);
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(800);
    { const t = await p.textContent('#liveCard'); assert.ok(/即時進度/.test(t) && /沒登入只能看/.test(t) && /手術中 R5/.test(t) && !/🚑/.test(t), '不登入看得到進度：' + t);
      assert.ok(/● 手術中 10:20 起/.test(await p.textContent('[data-bar="lv2"]')), '不登入刀卡也標手術中');
      assert.ok(!/＋加進調度板|data-act="liveLink"/.test(await p.innerHTML('#liveCard')), '不登入沒有寫回的按鈕');
      assert.strictEqual(JSON.stringify(db['days/' + today]), before, '不登入不存刀表：' + before + ' → ' + JSON.stringify(db['days/' + today])); assert.strictEqual(JSON.stringify(db['er/list']), erb, '不登入不碰急診刀');
    }
    livePub = false;
    await p.evaluate(async () => { AUTH.signedIn = () => true; await liveCheck(true); });
    await p.waitForSelector('#liveCard', { timeout: 5000 });
    // 調度板上有 R5 假主治兩台 → 進度直接標在刀卡和房名上；頂端只剩一行
    const lt = await p.textContent('#liveCard');
    assert.ok(/即時進度/.test(lt) && /完成 2\/6 台/.test(lt) && /手術中 R5、R9/.test(lt) && /急診 2 台（1 台等太久）/.test(lt) && !/調度板上沒有/.test(lt) && !/沒更新/.test(lt), '一行摘要（刀表沒有的主治自動加了，沒有對不上的）：' + lt);
    assert.ok(!/假乙 · PCNL/.test(lt) && !/03:00|04:00|23:59/.test(lt) && !/假丁/.test(lt), '不顯示不可靠的預計結束、急診不在這裡：' + lt);
    for (let t = 0; t < 20 && db['days/' + today].cases.filter(c => c.surgeon === '假丙').length < 2; t++) await p.waitForTimeout(300);
    assert.strictEqual(db['days/' + today].cases.filter(c => c.surgeon === '假丙' && c.src === '智慧手術室' && c.room === '9').length, 2, '刀表沒有的主治自動加進調度板（兩台都加）');
    assert.ok(/🤖 自動加/.test(await p.textContent('main')), '標自動加');
    const b1 = await p.textContent('[data-bar="lv1"]'), b2 = await p.textContent('[data-bar="lv2"]');
    assert.ok(/✓ 08:40–09:50/.test(b1) && !/手術中/.test(b1), '刀卡標完成：' + b1);
    assert.ok(/● 手術中 10:20 起/.test(b2), '同房最晚開始沒結束的才算手術中：' + b2);
    // 術前準備帶入智慧手術室的器材、短缺、特殊器械、術前檢查未完成、ICU（2026-12-31）；不存進刀表
    { await p.click('[data-act="tab"][data-k="prep"]'); await p.waitForTimeout(300); await p.evaluate(d => { const b = document.querySelector(`[data-act="prepSel"][data-d="${d}"]`); if (b) b.click(); }, today); await p.waitForTimeout(300);
      const pt = await p.textContent('main');
      assert.ok(/術前檢查未完成（智慧手術室）/.test(pt) && /抽血、EKG：R5/.test(pt) && /器材短缺（智慧手術室）/.test(pt) && /假雷射：R5/.test(pt) && /ICU 訂床/.test(pt) && /備假器械/.test(pt) && /假雷射、假C臂×2/.test(pt), '術前準備帶入智慧手術室資料：' + pt.slice(0, 2500));
      assert.ok(!/抽血|假雷射/.test(JSON.stringify(db['days/' + today])), '術前準備資料不存進刀表');
      const u = await p.evaluate(() => { const c = { id: 'lv1', procs: ['假不認得術式XYZ'], surgeon: '假主治', room: '5' }, a = est(c).base; c.id = 'nolv'; return [a, est(c).base]; });
      assert.deepStrictEqual(u, [75, 45], '不認得的術式用智慧手術室預計時間：' + u);
      await p.click('[data-act="tab"][data-k="plan"]'); await p.waitForTimeout(300);
      const edOn = await p.evaluate(() => localStorage.getItem('or:edit') === 'true'); if (!edOn) { await p.click('[data-edmode]'); await p.waitForTimeout(300); } await p.click('[data-bar="lv1"]'); await p.waitForTimeout(300); const sp = await p.textContent('.selp');
      assert.ok(/（智慧手術室）/.test(sp) && /智慧手術室預計 75 分/.test(sp) && await p.$eval('.selp [data-ch="anesSel"]', e => e.value) === 'LA', '刀表沒寫麻醉方式時用智慧手術室的、顯示預計時間：' + sp.slice(0, 400)); await p.keyboard.press('Escape'); if (!edOn) { await p.click('[data-edmode]'); await p.waitForTimeout(300); } }
    assert.ok(await p.$eval('[data-bar="lv1"]', e => e.classList.contains('lv-done')) && await p.$eval('[data-bar="lv2"]', e => e.classList.contains('lv-run')), '刀卡變色');
    assert.ok(/🔴 10:20/.test(await p.textContent('main')), '房名旁標手術中');
    // 寫進刀表：順序照智慧手術室（TURP 先開）、換房（假庚 R7 → R8）、實際時間；人工備註不動；對不到的（假辛）不動
    for (let t = 0; t < 20 && !(db['days/' + today].cases.find(c => c.id === 'lv1') || {}).lv; t++) await p.waitForTimeout(300);
    const dc = Object.fromEntries(db['days/' + today].cases.map(c => [c.id, c]));
    assert.ok(dc.lv1.order < dc.lv2.order, '順序跟著智慧手術室：' + JSON.stringify(dc));
    assert.strictEqual(dc.lv3.room, '8', '換房跟著智慧手術室');
    assert.strictEqual(dc.lv4.room, '7', '對不到的不動');
    assert.strictEqual(dc.lv1.note, '人工備註', '人工欄位不動');
    assert.deepStrictEqual(dc.lv1.lv, { as: '08:40', ae: '09:50', run: false });
    assert.ok(/08:40–09:50/.test(await p.$eval('[data-bar="lv1"]', e => e.title || '')), '時間軸用實際時間：' + await p.$eval('[data-bar="lv1"]', e => e.title || ''));
    // 之後在調度板手動換回 R7：智慧手術室沒變就不會被蓋回去
    db['days/' + today].cases.find(c => c.id === 'lv3').room = '7'; db['days/' + today].ts = Date.now() + 5000;
    await p.reload(); await p.waitForSelector('nav.tabs', { timeout: 8000 });
    orLive = Object.assign({}, orLive, { ts: Date.now() + 100 });
    await p.evaluate(async () => { AUTH.signedIn = () => true; await liveCheck(true); });
    await p.waitForSelector('#liveCard', { timeout: 5000 }); await p.waitForTimeout(500);
    assert.strictEqual(db['days/' + today].cases.find(c => c.id === 'lv3').room, '7', '智慧手術室沒變，手動改的不蓋回去');
    // 別台剛存過（雲端比較新）：這個分頁不拿舊的整份蓋掉，重新載入後再同步
    await p.waitForFunction(() => !((document.querySelector('#sync') || {}).textContent || '').includes('儲存中'), null, { timeout: 8000 }); await p.waitForTimeout(300);
    { const dd = JSON.parse(JSON.stringify(db['days/' + today])); dd.cases.find(c => c.id === 'lv4').note = '別台寫的'; dd.ts = Date.now(); db['days/' + today] = dd; }
    orLive = Object.assign({}, orLive, { ts: Date.now() + 200, rooms: orLive.rooms.map(r => r.op === 'URS' ? Object.assign({}, r, { ae: '11:30' }) : r) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !((db['days/' + today].cases.find(c => c.id === 'lv2') || {}).lv || {}).ae; t++) await p.waitForTimeout(300);
    assert.strictEqual(db['days/' + today].cases.find(c => c.id === 'lv4').note, '別台寫的', '雲端比較新時不蓋掉');
    assert.strictEqual(db['days/' + today].cases.find(c => c.id === 'lv2').lv.ae, '11:30', '重新載入後再同步');
    // 刀表沒有這位主治 → 自動加；刪掉後不會再加回來
    orLive = Object.assign({}, orLive, { ts: Date.now() + 300, rooms: orLive.rooms.concat([{ r: 'R8', s: '假寅', op: 'TURBT', t: '排刀(常規)', ps: '13:00', pe: '', as: '', ae: '' }]) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !db['days/' + today].cases.some(c => c.surgeon === '假寅'); t++) await p.waitForTimeout(300);
    assert.ok(db['days/' + today].cases.some(c => c.surgeon === '假寅' && c.room === '8' && c.procs[0] === 'TURBT' && c.src === '智慧手術室'), '自動加進調度板');
    assert.ok(Object.keys(db['days/' + today].lvAuto || {}).some(k => /^8\|假寅/.test(k)), '記下自動加過');
    { const d = JSON.parse(JSON.stringify(db['days/' + today])); d.cases = d.cases.filter(c => c.surgeon !== '假寅'); d.ts = Date.now() + 1000; db['days/' + today] = d; }
    await p.reload(); await p.waitForSelector('nav.tabs', { timeout: 8000 });
    await p.evaluate(async () => { AUTH.signedIn = () => true; await liveCheck(true); }); await p.waitForTimeout(1500);
    assert.ok(!db['days/' + today].cases.some(c => c.surgeon === '假寅'), '刪掉後不會再自動加回來');
    // 29 房門診刀（2026-12-31 Tim：智慧手術室一有新刀表就匯入）：刀表上這位主治 29 房刀比較少才補，已經有的不重複
    { const d = JSON.parse(JSON.stringify(db['days/' + today])); d.cases.push({ id: 'h29', date: today, room: '29', surgeon: '假未', procs: ['Cysto'], spec: [], order: 1, time: '09:00', clock: true, opd: true }); d.ts = Date.now() + 1500; db['days/' + today] = d; }
    await p.reload(); await p.waitForSelector('nav.tabs', { timeout: 8000 }); await p.evaluate(() => { AUTH.signedIn = () => true; });
    orLive = Object.assign({}, orLive, { ts: Date.now() + 320, rooms: orLive.rooms.concat([{ r: 'R29', s: '假午', op: 'Cysto', t: '常規刀', ps: '10:00', pe: '', as: '', ae: '' }, { r: 'R29', s: '假午', op: 'DJ removal', t: '常規刀', ps: '09:30', pe: '', as: '', ae: '' }, { r: 'R29', s: '假未', op: '膀胱鏡', t: '常規刀', ps: '09:00', pe: '', as: '', ae: '' }]) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !db['days/' + today].cases.some(c => c.surgeon === '假午'); t++) await p.waitForTimeout(300);
    { const c29 = db['days/' + today].cases.filter(c => String(c.room) === '29');
      assert.strictEqual(c29.filter(c => c.surgeon === '假午' && c.src === '智慧手術室').length, 2, '29 房刀表沒有的自動補進來：' + JSON.stringify(c29));
      assert.strictEqual(c29.filter(c => c.surgeon === '假未').length, 1, '刀表已經有的不重複加');
      assert.ok(c29.every(c => !c.lv), '29 房不同步進度');
      const w = c29.filter(c => c.surgeon === '假午').sort((a, b) => a.order - b.order); assert.ok(w[0].time === '09:30' && w[1].time === '10:00', '照智慧手術室的預約順序：' + JSON.stringify(w)); }
    // 29 房順序與預約時間（2026-12-31 Tim：智慧手術室是 HIS 匯入失敗時的備案）：HIS 已經有 29 房的刀 → 整間照 HIS，不改時間；不記實際開始
    orLive = Object.assign({}, orLive, { ts: Date.now() + 330, rooms: orLive.rooms.map(r => r.s === '假未' && r.r === 'R29' ? Object.assign({}, r, { ps: '11:00', as: '11:05' }) : r) });
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1500);
    { const h = db['days/' + today].cases.find(c => c.id === 'h29'); assert.ok(h.time === '09:00' && !h.lv && !h.lvS, 'HIS 的 29 房刀不跟著智慧手術室改：' + JSON.stringify(h)); }
    // 2027-01-02 Tim：29 房「全部按照 on 刀的時間」排（HIS 的和自動補的混在一起也一樣）；開刀後智慧手術室把預計開始改成實際開始，不重帶、不改預約時間
    { const c29 = db['days/' + today].cases.filter(c => String(c.room) === '29' && !c.del).sort((a, b) => a.order - b.order);
      assert.deepStrictEqual(c29.map(c => c.time), c29.map(c => c.time).slice().sort(), '29 房照預約時間排：' + JSON.stringify(c29.map(c => [c.order, c.time, c.surgeon]))); }
    orLive = Object.assign({}, orLive, { ts: Date.now() + 340, rooms: orLive.rooms.map(r => r.s === '假午' && r.op === 'DJ removal' ? Object.assign({}, r, { ps: '09:42', pe: '10:12', as: '09:42' }) : r) });
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1500);
    { const w = db['days/' + today].cases.filter(c => c.surgeon === '假午' && !c.del);
      assert.strictEqual(w.length, 2, '開刀後不會被當成新的一台：' + JSON.stringify(w));
      assert.ok(w.some(c => c.time === '09:30') && !w.some(c => c.time === '09:42'), '預約時間留第一次拿到的：' + JSON.stringify(w)); }
    // 小夜刀（2026-12-30 Tim：獨立的，不算加班）：自動加成小夜，不進白天各房；接刀前沒房號也加
    orLive = Object.assign({}, orLive, { ts: Date.now() + 350, rooms: orLive.rooms.concat([{ r: 'R8', s: '假卯', op: 'URS', t: '排刀(小夜)', ps: '17:00', pe: '', as: '17:05', ae: '' }, { r: '', s: '假辰', op: 'TURP', t: '小夜', ps: '', pe: '', as: '', ae: '' }]) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !db['days/' + today].cases.some(c => c.surgeon === '假辰'); t++) await p.waitForTimeout(300);
    { const cs = db['days/' + today].cases, m = cs.find(c => c.surgeon === '假卯'), n = cs.find(c => c.surgeon === '假辰');
      assert.ok(m && m.eve && n && n.eve, '小夜刀自動加成小夜：' + JSON.stringify([m, n]));
      assert.ok(await p.evaluate(() => !document.querySelector('[data-room="8"] [data-bar]')), '小夜刀不畫在白天 R8'); }
    // 同主治但術式對不上 → 也自動加、標可能重複、按合併
    { const d = JSON.parse(JSON.stringify(db['days/' + today])); d.cases.push({ id: 'hx1', date: today, room: '7', surgeon: '假主治', procs: ['URS'], spec: [], order: 1 }, { id: 'hx2', date: today, room: '7', surgeon: '假主治', procs: ['DJ change'], spec: [], order: 2, pt: '990777' }, { id: 'hx3', date: today, room: '7', surgeon: '假主治', procs: ['Cystolitholapaxy'], spec: [], order: 3, pt: '990555' }, { id: 'ev1', date: today, room: '?', surgeon: '假夜', procs: ['URS'], spec: [], order: 1, eve: true, pt: '990555' }); d.ts = Date.now() + 2000; db['days/' + today] = d; }
    await p.reload(); await p.waitForSelector('nav.tabs', { timeout: 8000 }); await p.evaluate(() => { AUTH.signedIn = () => true; });
    orLive = Object.assign({}, orLive, { ts: Date.now() + 400, rooms: orLive.rooms.concat([{ r: 'R5', s: '假主治', op: 'Orchiectomy', t: '排刀(常規)', ps: '15:00', pe: '', as: '15:05', ae: '' }]) });
    await p.evaluate(async () => { await liveCheck(true); });
    const dupOf = () => db['days/' + today].cases.find(c => c.surgeon === '假主治' && c.src === '智慧手術室');
    for (let t = 0; t < 20 && !dupOf(); t++) await p.waitForTimeout(300);
    const dq = dupOf();
    assert.ok(dq && dq.dup && dq.dup.length >= 1, '同主治對不上也自動加，記可能重複：' + JSON.stringify(dq));
    await p.click('#tabs [data-k="today"], nav.tabs [data-k="today"]').catch(() => {});
    const mb = p.locator(`[data-act="liveMerge"][data-id="${dq.id}"]`).first();
    await mb.waitFor({ state: 'attached', timeout: 5000 });
    assert.ok(/可能重複/.test(await p.textContent('main')), '標可能重複');
    await mb.evaluate(b => b.click());
    for (let t = 0; t < 20 && dupOf(); t++) await p.waitForTimeout(300);
    assert.ok(!dupOf(), '合併後自動加的那台拿掉');
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1200);
    assert.ok(!dupOf(), '合併後不會再自動加回來');
    // 病人代碼：先沒代碼 → 自動加、可能重複；院內帶代碼後 → 自動合併到同代碼那台
    const hyd = { r: 'R7', s: '假主治', op: 'Hydrocelectomy', t: '排刀(常規)', ps: '16:00', pe: '', as: '16:02', ae: '' };
    orLive = Object.assign({}, orLive, { ts: Date.now() + 500, rooms: orLive.rooms.concat([hyd]) });
    await p.evaluate(async () => { await liveCheck(true); });
    const hydA = () => db['days/' + today].cases.find(c => c.src === '智慧手術室' && c.procs[0] === 'Hydrocelectomy');
    for (let t = 0; t < 20 && !hydA(); t++) await p.waitForTimeout(300);
    assert.ok(hydA() && hydA().dup, '沒代碼：自動加、標可能重複');
    orLive = Object.assign({}, orLive, { ts: Date.now() + 600, rooms: orLive.rooms.map(x => x === hyd ? Object.assign({}, hyd, { p: '990777' }) : x) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && hydA(); t++) await p.waitForTimeout(300);
    const hx2 = db['days/' + today].cases.find(c => c.id === 'hx2');
    assert.ok(!hydA() && hx2 && hx2.lv && hx2.lv.as === '16:02', '病人代碼對上：自動合併、實際時間帶過去：' + JSON.stringify(hx2));
    // 昨天的刀混進首頁（院內核對今天名單沒對到 → 沒 td）：不自動加；之前誤加、沒人動過的自動拿掉
    const yd = { r: 'R3', s: '假昨天', op: 'TURP', t: '排刀(常規)', ps: '17:30', pe: '', as: '17:40', ae: '19:00' };
    orLive = Object.assign({}, orLive, { ts: Date.now() + 700, rooms: orLive.rooms.concat([Object.assign({ yd: 1 }, yd)]) });
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1500);
    assert.ok(!db['days/' + today].cases.some(c => c.surgeon === '假昨天'), '確認不是今天的刀不自動加');
    orLive = Object.assign({}, orLive, { ts: Date.now() + 800, rooms: orLive.rooms.map(x => x.yd ? Object.assign({}, yd) : x) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !db['days/' + today].cases.some(c => c.surgeon === '假昨天'); t++) await p.waitForTimeout(300);
    assert.ok(db['days/' + today].cases.some(c => c.surgeon === '假昨天'), '（模擬舊版誤加）');
    orLive = Object.assign({}, orLive, { ts: Date.now() + 900, rooms: orLive.rooms.map(x => x.s === '假昨天' ? Object.assign({ yd: 1 }, yd) : x) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && db['days/' + today].cases.some(c => c.surgeon === '假昨天'); t++) await p.waitForTimeout(300);
    assert.ok(!db['days/' + today].cases.some(c => c.surgeon === '假昨天'), '誤加的昨天的刀、沒人動過 → 自動拿掉');
    // 小夜刀接刀前沒有房號：不當新的一台、顯示房號待定；接刀後有房號才更新到刀表那台小夜刀
    const ev = { r: '', s: '假夜', op: 'URSL', t: '小夜', ps: '', pe: '', as: '', ae: '' };
    orLive = Object.assign({}, orLive, { ts: Date.now() + 1000, rooms: orLive.rooms.concat([ev]) });
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1500);
    assert.ok(!db['days/' + today].cases.some(c => c.surgeon === '假夜' && c.src), '小夜沒房號不自動加');
    orLive = Object.assign({}, orLive, { ts: Date.now() + 1100, rooms: orLive.rooms.map(x => x.s === '假夜' ? Object.assign({}, ev, { r: 'R4', as: '18:10' }) : x) });
    await p.evaluate(async () => { await liveCheck(true); });
    const evc = () => db['days/' + today].cases.find(c => c.id === 'ev1');
    for (let t = 0; t < 20 && !(evc() && evc().lv && evc().lv.as); t++) await p.waitForTimeout(300);
    assert.ok(evc().lv && evc().lv.as === '18:10' && evc().room === '4' && !db['days/' + today].cases.some(c => c.surgeon === '假夜' && c.src), '接刀後房號、時間更新到刀表的小夜刀：' + JSON.stringify(evc()));
    // 小夜刀在智慧手術室寫「常規刀」也對得到（2026-12-30 Tim：小夜刀看不到手術中）：用病人代碼＋主治；接刀後手術中、結束後顯示結束
    orLive = Object.assign({}, orLive, { ts: Date.now() + 1150, rooms: orLive.rooms.map(x => x.s === '假夜' ? { r: 'R4', p: '990555', s: '假夜', op: 'URSL', t: '排刀(常規)', ps: '17:30', as: '18:10', ae: '' } : x) });
    await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(800);
    { const t = await p.textContent('main'); assert.ok(/● 手術中 18:10 起/.test(await p.innerHTML('[data-eve="ev1"], [data-bar="ev1"]').catch(() => t)) || /小夜[\s\S]{0,80}● 手術中 18:10 起/.test(t), '小夜刀顯示手術中：' + JSON.stringify(evc()) + (await p.evaluate(() => (document.querySelector('main').innerHTML.match(/.{0,300}ev1.{0,300}/g) || []).join(' ### '))));
      assert.ok(!db['days/' + today].cases.some(c => c.surgeon === '假夜' && c.src), '寫常規刀的小夜刀不會被當成新的一台加進來'); }
    orLive = Object.assign({}, orLive, { ts: Date.now() + 1180, rooms: orLive.rooms.map(x => x.s === '假夜' ? Object.assign({}, x, { ae: '19:00' }) : x) });
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !(evc().lv && evc().lv.ae); t++) await p.waitForTimeout(300);
    assert.ok(evc().lv.ae === '19:00' && /✓ 18:10–19:00/.test(await p.textContent('main')), '小夜刀結束後顯示結束');
    // 過去日期（LIVE.past，只有房號）：昨天的刀改成實際開的房，對不到的不動
    { const y0 = new Date(Date.now() - 864e5), yd = `${y0.getFullYear()}-${String(y0.getMonth() + 1).padStart(2, '0')}-${String(y0.getDate()).padStart(2, '0')}`;
      db['days/' + yd] = { date: yd, ts: Date.now(), cases: [{ id: 'lp1', room: '5', order: 1, surgeon: '假主治', procs: ['PCNL'], note: '昨天備註' }, { id: 'lp2', room: '6', order: 1, surgeon: '假庚', procs: ['RIRS'] }] };
      orLive = Object.assign({}, orLive, { ts: Date.now() + 400, past: [{ date: yd, rows: [{ r: 'R9', s: '假主治', op: 'PCNL', t: '排刀(常規)', st: '完成' }, { r: 'R3', s: '假辛', op: 'TURBT', t: '排刀(常規)', st: '完成' }] }] });
      await p.evaluate(async () => { await liveCheck(true); });
      await p.click('[data-dstep="-1"]');
      for (let t = 0; t < 20 && db['days/' + yd].cases[0].room !== '9'; t++) await p.waitForTimeout(300);
      const yc = db['days/' + yd].cases;
      assert.strictEqual(yc[0].room, '9', '過去日期換成實際開的房');
      assert.strictEqual(yc[0].note, '昨天備註', '過去日期備註保留');
      assert.strictEqual(yc[1].room, '6', '過去日期對不到的不動');
      assert.strictEqual(yc.length, 2, '過去日期不新增');
      const pc = await p.textContent('#liveCard');
      assert.ok(/術房清單：2 台，對到 1 台/.test(pc) && /✗ 假辛 TURBT/.test(pc) && /R9/.test(pc), '過去日期摘要：' + pc);
      await p.click('[data-dtoday]'); }
    // 急診刀分頁：智慧手術室急診刀、等候粗估；對得到的急診刀卡也標上
    await p.click('[data-act="tab"][data-k="er"]');
    await p.waitForSelector('#liveEr', { timeout: 5000 });
    const et = await p.textContent('#liveEr');
    // 頂端只一行（每台的等候標在下面卡上）；等太久那台列出
    assert.ok(/智慧手術室急診刀 2 台/.test(et) && /⚠ 1 台等太久/.test(et) && /等超過 24 小時/.test(et) && !/假丁/.test(et) && !/假戊/.test(et), '急診刀頂端一行：' + et);
    assert.ok(!/下面沒有/.test(et), '本科急診刀表沒有的自動加進去：' + et);
    const ers = db['er/list'].items;
    assert.ok(ers.some(e => e.s === '假己' && e.p === 'DJ' && e.src === '智慧手術室') && !ers.some(e => e.s === '假戊'), '沒對到、還沒完成的急診刀自動加進急診刀表：' + JSON.stringify(ers));
    assert.strictEqual(ers.filter(e => e.s === '假丁').length, 1, '對到的不重複加');
    const mt = await p.textContent('main');
    assert.ok((mt.match(/⬆ 已升級緊急刀/g) || []).length === 1 && !/開單 15:00/.test(mt) && /約 \d\d:\d\d～\d\d:\d\d/.test(mt) && !/還沒排房 · 未開始/.test(mt), '對得到的急診刀卡標上等候、開單時間：' + mt.slice(0, 3000));
    // 全院急診刀台數自動帶入（只有兩個數字），手動欄位收進備用
    orLive = Object.assign({}, orLive, { ts: Date.now() + 300, hq: { u: 3, g: 5 } });
    await p.evaluate(async () => { await liveCheck(true); });
    await p.waitForFunction(() => /3全院緊急5全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    // 紙本緊急刀比智慧手術室多（2027-01-02 Tim）：手動填，緊急加、一般急減，總數不變；清掉回到智慧手術室
    await p.fill('input[data-f="pu"]', '7'); await p.dispatchEvent('input[data-f="pu"]', 'change');
    await p.waitForFunction(() => /7 ✋全院緊急（紙本）1全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    assert.strictEqual(await p.evaluate(() => erPaperX()), 4, '紙本多 4 台');
    await p.fill('input[data-f="pu"]', ''); await p.dispatchEvent('input[data-f="pu"]', 'change');
    await p.waitForFunction(() => /3全院緊急5全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    { const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); assert.ok(/pos=t==='general'&&hq0\?Math\.max\(lq\.q\+1,/.test(html) && /if\(q\.ops&&q\.ops!==e\.p&&\(!e\.p\|\|e\.p===q\.op\)\)/.test(html), '一般急排在全部緊急刀（含推估）後面；多個術式帶進來'); }
    assert.deepStrictEqual(await p.evaluate(() => [liveRB(' rb '), liveRB('R06'), liveRB('ER')]), [true, false, false], 'RB＝還沒有床號，不是 B 房（2027-01-02 Tim）');
    assert.ok(/const liveRid=r=>\{if\(liveRB\(r\)\)return'';/.test(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')), 'RB 不當成房號');
    assert.ok(/^明天 \d\d:\d\d$/.test(await p.evaluate(() => liveClkD(1440))), '接刀預估跨天寫明天（2027-01-02 Tim：排十幾台通常要等到明天）');
    { const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); assert.ok(/const fl=Math\.round\(\(pos-1\)\/rate\)/.test(html), '智慧手術室的預估至少照全院每天接幾台算'); }
    // 沒填紙本：其他科送單超過 24 小時的一般急（hq.o）約 75% 當已升級，畫面分得出系統和推估（2027-01-02 Tim）
    orLive = Object.assign({}, orLive, { ts: Date.now() + 310, hq: { u: 3, g: 5, o: 4 } });
    await p.evaluate(async () => { await liveCheck(true); });
    await p.waitForFunction(() => /6全院緊急（系統 3＋推估升級 3）2全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    // 填紙本時用「紙本多的 ÷ hq.o」校正比例，紙本優先、不重複加
    await p.fill('input[data-f="pu"]', '7'); await p.dispatchEvent('input[data-f="pu"]', 'change');
    await p.waitForFunction(() => /7 ✋全院緊急（紙本）1全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    assert.strictEqual(await p.evaluate(() => erUpR()), 1, '校正比例 (7-3)/4');
    await p.fill('input[data-f="pu"]', ''); await p.dispatchEvent('input[data-f="pu"]', 'change');
    await p.waitForFunction(() => /7全院緊急（系統 3＋推估升級 4）1全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    orLive = Object.assign({}, orLive, { ts: Date.now() + 320, hq: { u: 3, g: 5 } });
    await p.evaluate(async () => { await liveCheck(true); });
    await p.waitForFunction(() => /3全院緊急5全院一般急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    assert.ok(/手動填（智慧手術室讀不到時備用）/.test(await p.textContent('#erq')) && !/已排房/.test(await p.textContent('.ersum')) && !/插刀/.test(await p.textContent('.ersum')), '已排房不顯示、沒插刀不顯示');
    // 院內電腦一陣子沒傳：台數照樣顯示、寫出多久沒更新，不退回手動版面
    orLive = Object.assign({}, orLive, { ts: Date.now() - 50 * 6e4 });
    await p.evaluate(async () => { LIVE = null; await liveCheck(true); });
    await p.waitForFunction(() => /已 \d+ 分沒更新/.test((document.querySelector('main') || {}).textContent || ''), null, { timeout: 5000 });
    assert.ok(/3全院緊急/.test(await p.textContent('.ersum')), '舊資料台數照樣顯示');
    // 刀種認不出來：緊急刀寫「無法判斷」、列刀種對照（只有刀種原文＋台數）可選、可複製
    orLive = Object.assign({}, orLive, { ts: Date.now() + 350, hq: { u: 0, g: 5, x: 4 }, tk: [{ t: '急刀', n: 5, c: 'g' }, { t: '假刀種Z', n: 4, c: '?' }] });
    await p.evaluate(async () => { await liveCheck(true); });
    await p.waitForFunction(() => /\?全院緊急/.test((document.querySelector('.ersum') || {}).textContent || ''), null, { timeout: 5000 });
    { const t = await p.textContent('main'); assert.ok(/4 台刀種認不出來/.test(t) && !/刀種對照/.test(t), '刀種對照不放在調度板：' + t.slice(0, 2000)); }
    { const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); assert.ok(/const ER_T=\[\['s777','777'\],\['insert','插刀'\]/.test(html), '排序 777 在插刀前面');
      assert.ok(/const pos=n777\+\(\+\+cnt\.insert\)/.test(html), '插刀的全院順位排在 777 後面'); }
    { const h = await p.evaluate(() => erPredCell({ t: null, hold: 1, how: '先不接：病人還在吃' }, 0, { hold: '病人還在吃' }) + '|' + erPredCell({ t: 600, pos: 7, how: 'x' }, 1, {}));
      assert.ok(/先不接/.test(h) && /先不接原因/.test(h) && /全院約第 <b>7<\/b> 台/.test(h), '預估欄：全院第幾台、先不接原因：' + h); }
    { const h = await p.evaluate(() => erPredCell({ t: 600, pos: 3, how: 'x', slot: { room: '5', st: 840, en: 900 } }, 2, {}, 1));
      assert.ok(/空檔可接 R5 14:00–15:00/.test(h) && /data-act="erPlace" data-i="2" data-room="5"/.test(h) && !/先不接原因/.test(h), '空檔可接標在刀卡、手機版先不接收進備註：' + h); }
    // 有實際開始、沒實際結束（R29 不記結束）：估的結束不超過下一台實際開始，完成的刀不疊在一起（2026-12-31 Tim）
    { const r = await p.evaluate(() => { const d = { date: '2030-01-03', cases: [{ id: 'ov1', room: '5', order: 1, surgeon: '假主治', procs: ['PCNL'], lv: { as: '09:10', ae: '', run: false } }, { id: 'ov2', room: '5', order: 2, surgeon: '假主治', procs: ['TURP'], lv: { as: '09:25', ae: '', run: false } }] }; const R = timeline(d).rooms.find(x => x.id === '5'); return R.cases.map(x => [x.s, x.e]); });
      assert.ok(r[0][1] <= r[1][0], '完成的刀不重疊：' + JSON.stringify(r)); }
    { const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); assert.ok(!/n:'智慧手術室'/.test(html) && /src:'智慧手術室'/.test(html), '備註不寫智慧手術室，來源記在 src'); }
    { const h = await p.evaluate(() => { LIVE.pcs = [{ pc: 'PC-NEW', ver: '12/30 18:00', ok: 0, why: 'rep', rj: Date.now(), can: 1 }, { pc: 'PC-OLD', ver: '', ok: Date.now(), why: '' }]; return livePcs(); });
      assert.ok(/PC-NEW/.test(h) && /舊金鑰/.test(h) && /有電腦沒傳成/.test(h) && /PC-OLD<\/b> · <b>舊版<\/b>/.test(h) && /data-act="liveRe" data-pc="PC-NEW"/.test(h), '列出每台院內電腦、舊金鑰可重新啟用：' + h); }
    assert.ok(!(await p.$('select[data-tk]')) && await p.$('[data-act="tkCopy"]'), '不能選，只能複製給 Claude');
    assert.ok(/認不出來：\n假刀種Z\t4 台/.test(await p.evaluate(() => liveTkText())) && !/急刀\t5/.test(await p.evaluate(() => liveTkText())), '複製的內容只有認不出來的刀種和台數');
    await p.click('[data-act="tab"][data-k="plan"]');
    // 不是今天：不顯示
    await p.click('[data-dstep="1"]');
    await p.waitForTimeout(300);
    assert.ok(!(await p.$('#liveCard')), '別天不顯示即時進度');
    // 調度板看別天時，急診刀分頁一樣同步今天的急診刀（2026-12-30 Tim：急診刀空白）
    orLive = Object.assign({}, orLive, { ts: Date.now() + 450, erq: orLive.erq.concat([{ r: 'ER', s: '假癸', op: 'PCN', t: '急診(一般)', st: '未開始', ps: '06:10', ad: orLive.date, up: false, q: -1 }]) });
    await p.click('[data-act="tab"][data-k="er"]');
    await p.evaluate(async () => { await liveCheck(true); });
    for (let t = 0; t < 20 && !db['er/list'].items.some(e => e.s === '假癸'); t++) await p.waitForTimeout(300);
    assert.ok(db['er/list'].items.some(e => e.s === '假癸' && e.src === '智慧手術室'), '看別天時急診刀也同步');
    assert.ok(/智慧手術室急診刀 3 台/.test(await p.textContent('#liveEr')), '看別天時急診刀分頁也有智慧手術室那行');
    // 同主治同術式：一台已完成、一台還在等 → 還在等的不能被標成完成；「未完成」不算完成（2026-12-30 Tim：兩台在等卻變 0 台）
    { const L0 = db['er/list']; L0.items.push({ id: 'lvw1', s: '假壬', p: 'URS', t: 'general', st: 'wait', ad: orLive.date, ts: Date.now() }, { id: 'lvw2', s: '假子', p: 'PCN', t: 'general', st: 'wait', ad: orLive.date, ts: Date.now() }); db['er/list'] = L0;
      orLive = Object.assign({}, orLive, { ts: Date.now() + 470, erq: orLive.erq.concat([{ r: 'R7', s: '假壬', op: 'URS', t: '急診(一般)', st: '手術完成', ps: '05:00', ad: orLive.date, up: false, q: -1 }, { r: 'ER', s: '假子', op: 'PCN', t: '急診(一般)', st: '未完成', ps: '06:30', ad: orLive.date, up: false, q: -1 }]) });
      await p.click('[data-act="tab"][data-k="plan"]'); await p.click('[data-act="tab"][data-k="er"]'); await p.waitForTimeout(800);
      await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1500);
      const it = db['er/list'].items;
      assert.strictEqual(it.find(e => e.id === 'lvw1').st, 'wait', '同主治同術式另一台完成，不把還在等的標成完成');
      assert.strictEqual(it.find(e => e.id === 'lvw2').st, 'wait', '未完成不算完成'); assert.ok(it.find(e => e.id === 'lvw2').lvK, '有對到智慧手術室那台：' + JSON.stringify(it.find(e => e.id === 'lvw2'))); }
    // 急診刀順序跟全院刀序一致；以前留下的手動順序（沒有 om）不算，新版手動 12 小時內才算（2026-12-30 Tim：排第一的全院刀序比第二還後面）
    { const L0 = db['er/list']; L0.items.push({ id: 'oq1', s: '假丑', p: 'TURP', t: 'general', st: 'wait', ad: orLive.date, at: '01:00', ord: 0, ts: Date.now() + 9e3 }, { id: 'oq2', s: '假寅', p: 'PCNL', t: 'general', st: 'wait', ad: orLive.date, at: '02:00', ord: 1, ts: Date.now() + 9e3 }); db['er/list'] = L0;
      orLive = Object.assign({}, orLive, { ts: Date.now() + 480, erq: orLive.erq.concat([{ r: 'ER', s: '假丑', op: 'TURP', t: '急診(一般)', st: '未開始', ps: '01:00', ad: orLive.date, q: 6, eta: 300, eta2: 360 }, { r: 'ER', s: '假寅', op: 'PCNL', t: '急診(一般)', st: '未開始', ps: '02:00', ad: orLive.date, q: 2, eta: 100, eta2: 160 }]) });
      await p.click('[data-act="tab"][data-k="plan"]'); await p.click('[data-act="tab"][data-k="er"]'); await p.waitForTimeout(800);
      await p.evaluate(async () => { await liveCheck(true); }); await p.waitForTimeout(1200);
      const ord = () => p.evaluate(() => erSorted().map(e => e.s).filter(s => s === '假丑' || s === '假寅').join());
      assert.strictEqual(await ord(), '假寅,假丑', '依全院刀序，舊的手動順序不算');
      assert.ok(!/手動順序/.test(await p.textContent('main')), '舊手動順序不顯示手動');
      await p.evaluate(() => { const L = erSorted().filter(e => e.st !== 'done'); const a = L.findIndex(e => e.s === '假丑'), b = L.findIndex(e => e.s === '假寅'); [L[a], L[b]] = [L[b], L[a]]; L.forEach((x, n) => { x.ord = n; x.om = Date.now() }); render(); });
      assert.strictEqual(await ord(), '假丑,假寅', '新的手動順序算');
      assert.ok(/手動順序/.test(await p.textContent('main')) && await p.$('[data-act="erAuto"]'), '手動時標出來、可回到自動');
      await p.click('[data-act="erAuto"]'); assert.strictEqual(await ord(), '假寅,假丑', '回到自動'); }
    assert.strictEqual(await p.evaluate(() => liveErU([{ s: '假', op: 'DJ', ad: '2026-12-31', ps: '13:03' }, { s: '假', op: 'DJ', ad: '2026-12-31', ps: '13:03' }, { s: '假', op: 'DJ', ad: '2026-12-31', ps: '14:00' }]).length), 2, '智慧手術室同一台兩列只算一台');
    // 智慧手術室查不到的急診刀移到已完成（2027-01-01 Tim），手動新增的不動，又查到就移回來
    { const L0 = db['er/list']; L0.items.push({ id: 'gone1', s: '假卯', p: 'PCNL', t: 'urgent', st: 'wait', ad: orLive.date, at: '03:00', src: '智慧手術室', lvK: '', ts: Date.now() + 9e3 }, { id: 'man1', s: '假辰', p: 'URS', t: 'general', st: 'wait', ad: orLive.date, at: '04:00', ts: Date.now() + 9e3 }); db['er/list'] = L0; orLive = Object.assign({}, orLive, { ts: Date.now() + 485 });
      await p.click('[data-act="tab"][data-k="plan"]'); await p.click('[data-act="tab"][data-k="er"]'); await p.waitForTimeout(800);
      await p.evaluate(async () => { await liveCheck(true); liveErSync(); });
      let it = await p.evaluate(() => erSorted()); const g = it.find(e => e.id === 'gone1');
      assert.ok(g.st === 'done' && g.lvX, '查不到的移到已完成：' + JSON.stringify(g)); assert.strictEqual(it.find(e => e.id === 'man1').st, 'wait', '手動新增的不動');
      orLive = Object.assign({}, orLive, { ts: Date.now() + 490, erq: orLive.erq.concat([{ r: 'ER', s: '假卯', op: 'PCNL', t: '急診(緊急)', st: '未開始', ps: '03:00', ad: orLive.date, q: 9 }]) });
      await p.evaluate(async () => { await liveCheck(true); liveErSync(); });
      it = await p.evaluate(() => erSorted()); const g2 = it.find(e => e.id === 'gone1');
      assert.ok(g2.st === 'wait' && !g2.lvX && it.filter(e => e.s === '假卯').length === 1, '又查到就移回來、不重複：' + JSON.stringify(it.filter(e => e.s === '假卯'))); }
    { const fs0 = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); const h = await p.evaluate(() => erPredCell(null, 0, { st: 'room', lvR: '18' }) + '|' + erPredCell({ t: 600, pos: 2, how: 'x' }, 1, {}));
      assert.ok(/🔴 R18 手術中/.test(h) && !/已排房/.test(h), '進行中的急診刀：紅點＋房號：' + h);
      const u = await p.evaluate(() => erPredCell({ t: 600, pos: 2, how: 'x' }, 3, { t: 'general', st: 'wait', ad: '2020-01-01', at: '08:00' }));
      assert.ok(/可升級緊急刀/.test(u) && /data-act="erUp" data-i="3"/.test(u) && !fs0.includes('class="upg"'), '可升級緊急刀附在刀卡上：' + u);
      const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8'); assert.ok(!/台實際接刀校正/.test(html) && !/<th>狀態<\/th>/.test(html), '不寫依幾台校正、沒有狀態欄'); }
    await p.click('[data-act="tab"][data-k="plan"]');
    // 明天刀房檢查：智慧手術室明天名單還沒出現 → 尚未上線；出現後比對台數
    {
      const n1 = new Date(); let t = new Date(n1.getFullYear(), n1.getMonth(), n1.getDate() + 1); if (t.getDay() === 0) t = new Date(t.getFullYear(), t.getMonth(), t.getDate() + 1);
      const tk = `${t.getFullYear()}-${String(t.getMonth() + 1).padStart(2, '0')}-${String(t.getDate()).padStart(2, '0')}`;
      orLive = Object.assign({}, orLive, { ts: Date.now() + 500, tmr: { date: tk, n: 0, stable: false, first: '', rows: [] } });
      await p.click('[data-act="tab"][data-k="prep"]');
      await p.evaluate(async () => { await liveCheck(true); });
      await p.waitForSelector('#tmrLive', { timeout: 5000 });
      assert.ok(/明天刀表尚未上線/.test(await p.textContent('#tmrLive')), await p.textContent('#tmrLive'));
      orLive = Object.assign({}, orLive, { ts: Date.now() + 800, tmr: { date: tk, n: 3, stable: true, first: '2026-12-28 23:10', at: '23:40', rows: [] }, fs: [{ d: '2026-12-29', t: '2026-12-28 23:10', n: 22 }, { d: '2026-12-30', t: '2026-12-30 00:20', n: 20 }] });
      await p.evaluate(async () => { await liveCheck(true); });
      await p.waitForFunction(() => /3 台/.test((document.querySelector('#tmrLive') || {}).textContent || ''), null, { timeout: 5000 });
      const tt = await p.textContent('#tmrLive');
      assert.ok(/12\/28 23:10 第一次出現/.test(tt) && /和調度板的 2 台不同/.test(tt), tt);
      assert.ok(/最後查 23:40/.test(tt), '最後查詢時間：' + tt);
      { const f = await p.textContent('#tmrFs'); assert.ok(/12\/29 的刀表 12\/28 23:10（22 台）/.test(f) && /12\/30 的刀表 當天 12\/30 00:20/.test(f), '最近幾天的上線時間：' + f); }
      await p.click('[data-act="tab"][data-k="plan"]');
    }
    // 資料停在昨天：今天顯示「還沒有資料」
    orLive = Object.assign({}, orLive, { ts: Date.now() + 1000, date: '2000-01-01' });
    await p.click('[data-dtoday]');
    await p.evaluate(async () => { await liveCheck(true); });
    await p.waitForSelector('#liveCard', { timeout: 5000 });
    assert.ok(/今天還沒有資料/.test(await p.textContent('#liveCard')), '舊資料要提醒');
    assert.ok(/院內電腦沒有送資料|07:00/.test(await p.textContent('#liveCard')), '說明可能原因');
    // 院內電腦拿舊金鑰來傳 → 說金鑰換新了、怎麼處理
    orLive = Object.assign({}, orLive, { ts: Date.now() + 1200, rej: { ts: Date.now() + 1300, why: 'rep', rep: Date.now() } });
    await p.evaluate(async () => { await liveCheck(true); });
    await p.waitForFunction(() => /舊金鑰/.test((document.querySelector('#liveCard') || {}).textContent || ''), null, { timeout: 5000 });
    assert.ok(/重新啟用這台/.test(await p.textContent('#liveCard')));
    orLive = null;
    if (dk0) db['days/' + today] = dk0; else delete db['days/' + today];
    if (er0) db['er/list'] = er0; else delete db['er/list'];
  }
  // 4f. 新版 ope1100（2026-12）的寫法：日期 12/08/2026、時 0830、TF1，手動貼上也要認得，結果和舊寫法一樣；舊寫法不變
  {
    const nw = txt.replace(/^(\d{3})(\d{2})(\d{2})$/gm, (m, y, mo, d) => `${mo}/${d}/${+y + 1911}`).replace(/^(\d{2}):(\d{2})$/gm, '$1$2').replace(/^TF:(\d+)$/gm, 'TF$1');
    assert.ok(/12\/08\/2026/.test(nw) && /^0830$/m.test(nw) && /^TF1$/m.test(nw), '假資料換成新寫法');
    const [a, b2] = await p.evaluate(([o, n]) => [parseText(o, '2026-12-01'), parseText(n, '2026-12-01')].map(L => L.map(r => [r.date, r.time, r.surgeon, r.room, r.name, !!r.del, r.src, r.kind, r.sent || '', r.sentD || ''])), [txt, nw]);
    assert.ok(a.length >= 5, '舊寫法解析：' + a.length);
    assert.deepStrictEqual(b2, a, '新寫法（一格一行）和舊寫法結果一樣');
    // Tab 分隔的新寫法；預估失血 1000 不能被當成時間
    const tab = '病歷號\t姓名\t床號\t手術日\t時\t手術師\t癌\t手術位置\t手術名稱\t特殊器械\t來源\t送單日\t送單時\t麻醉\t預估失血\tASA\t科別\t刀別\n' +
      '90000001\t測試甲\t\t12/28/2026\t0830\t黃冠華\tN\t3F R5\tTURP(廠)\t\t住\t12/20/2026\t101010\tGA\t1000\t2\t泌尿外科\t常規\n' +
      '90000002\t測試乙\t\t12/28/2026\tTF1\t黃冠華\tN\t3F R5\tURS\t\t住\t12/20/2026\t101011\tGA\t\t2\t泌尿外科\t已刪';
    const tr = await p.evaluate(t => { const L = parseText(t, '2026-12-01'); return { r: L.map(r => [r.date, r.time, r.name, !!r.del]), fmt: hisNewFmt(t) }; }, tab);
    assert.deepStrictEqual(tr.r, [['2026-12-28', '08:30', 'TURP(廠)', false], ['2026-12-28', 'TF:1', 'URS', true]], JSON.stringify(tr.r));
    assert.ok(/\t1000\t/.test(tr.fmt) && /\t1151220\t101010\t/.test(tr.fmt), '只換手術日後面那格：' + tr.fmt.split('\n')[1]);
  }
  // 4c. 點日期（透明日期欄蓋滿整格，點到的就是 input）要叫出日曆（2026-12-25：電腦版 Chrome 點了沒反應）
  await p.goto(BASE + 'index.html');
  await p.reload();
  await p.waitForSelector('.dnl', { timeout: 8000 });
  await p.evaluate(() => { window.__pk = 0; HTMLInputElement.prototype.showPicker = function () { if (this.id === 'date') window.__pk++; }; });
  await p.click('.dnl');
  assert.strictEqual(await p.evaluate(() => window.__pk), 1, '點日期要打開日曆（showPicker）');

  // 4d. 器材 C-arm（cfg v26）：PCNL、黃冠華的 JJ 提醒先聯絡，不算撞機；電視＝房間影像主機，不另列機器；每台刀可手動勾
  db['config/main'] = { ...db['config/main'], ts: Date.now() + 2e7, cfg: { ...db['config/main'].cfg, equip: [{ n: '假C臂', k: 'pcnl,假主任:jj', q: 1, rsv: true, noq: true }] } };
  await p.reload();
  await p.waitForTimeout(2500);
  const eq = await p.evaluate(() => {
    const old = fixCfg({ v: 24, equip: [{ n: '鈥雷射', k: '鈥', q: 2 }] });
    const ca = old.equip.find(e => e.n === 'C-arm');
    const v25 = fixCfg({ v: 25, equip: [{ n: 'C-arm', k: '', q: 1, rsv: true }, { n: '電視系統', k: '', q: 4, rsv: true }] });
    const C = (id, room, surgeon, proc, x) => ({ id, room, order: 1, surgeon, procs: [proc], ...x });
    const d = { date: '2030-01-02', cases: [C('ea', '6', '甲主治', 'PCNL'), C('eb', '16', '甲主治', 'PCNL'), C('ec', '24', '假主任', 'Rt JJ change'), C('ed', '26', '乙主治', 'Lt JJ change'), C('ee', '5', '乙主治', 'Rt JJ change', { eqx: ['假C臂'] })] };
    const tl = timeline(d), L = advise(d, tl, assign(d, demands(d, tl)), planMoves(d, tl));
    return { v: old.v, ca: ca && ca.rsv && ca.noq && /pcnl/.test(ca.k) && /:jj/.test(ca.k), tv: v25.equip.map(e => e.n + ':' + !!e.k).join(), rsv: L.filter(l => /記得先/.test(l.t)).map(l => l.t + l.b), clash: L.filter(l => /假C臂/.test(l.t) && !/記得先/.test(l.t)).length };
  });
  assert.ok(eq.v >= 26 && eq.ca && !/電視系統/.test(eq.tv) && /C-arm:true/.test(eq.tv), '設定要有 C-arm（PCNL、黃冠華 JJ）、沒有電視系統：' + JSON.stringify(eq));
  assert.ok(eq.rsv.length === 1 && /4 台要用 假C臂：記得先聯絡/.test(eq.rsv[0]) && /R24/.test(eq.rsv[0]) && /R5/.test(eq.rsv[0]) && !/R26/.test(eq.rsv[0]), '要提醒聯絡：' + JSON.stringify(eq.rsv));
  assert.strictEqual(eq.clash, 0, 'C-arm 不算撞機');

  // 4z. 刀表被空白蓋掉的防護：本機是 0 台的空白一天（ts 比較新）、雲端有刀 → 用雲端，換日存檔不會存回空白；雲端讀不到時不把這天存回雲端
  {
    const go = async d => { await p.evaluate(d => { const el = document.querySelector('#date'); el.value = d; el.dispatchEvent(new Event('change', { bubbles: true })); }, d); await p.waitForFunction(d => document.querySelector('#date') && document.querySelector('#date').value === d, d, { timeout: 8000 }); await p.waitForTimeout(1500); };
    const three = id => [{ id: id + '1', room: '5', order: 1, surgeon: '黃冠華', procs: ['TURP'] }, { id: id + '2', room: '5', order: 2, surgeon: '黃冠華', procs: ['URS'] }, { id: id + '3', room: '6', order: 1, surgeon: '黃冠華', procs: ['PCNL'] }];
    db['days/2031-03-03'] = { date: '2031-03-03', ts: Date.now() - 864e5, cases: three('g') };
    await p.evaluate(() => localStorage.setItem('or:days/2031-03-03', JSON.stringify({ date: '2031-03-03', ts: Date.now(), cases: [] })));
    await go('2031-03-03');
    await go('2031-03-10');
    assert.strictEqual(db['days/2031-03-03'].cases.length, 3, '本機空白、雲端有刀要用雲端，換日存檔不會蓋成 0 台');
    // 雲端讀不到、本機也沒有 → 空白頁；換日時存檔不能送回雲端
    db['days/2031-03-04'] = { date: '2031-03-04', ts: Date.now() - 864e5, cases: three('h') };
    failGet = true;
    await go('2031-03-04');
    const rf = await p.evaluate(() => rfDays.has('2031-03-04'));
    await go('2031-03-11');
    failGet = false;
    assert.ok(rf, '讀不到要記下來');
    assert.strictEqual(db['days/2031-03-04'].cases.length, 3, '讀不到時不存回雲端');
    // 真的新的一天（雲端沒有這個鍵）照常能存
    await go('2031-03-05');
    await go('2031-03-12');
    assert.ok(db['days/2031-03-05'], '新的一天照常存');
  }

  // 5. 沒有 JS 錯誤
  assert.deepStrictEqual(errs, [], '頁面錯誤：' + errs.join(' | '));
  await b.close();
  server.close();
  console.log('調度板整頁測試通過');
})().catch(e => { console.error(e); process.exit(1); });
