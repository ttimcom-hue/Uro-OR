// A+ 交班小幫手面板整套流程（瀏覽器，書籤版跑在假的 A+ 頁面、假的 Apps Script，只用假資料）：
// 交班單產生的書籤直接登入 → 全選只選目前住院中＋手動加的新病人（即將入院個別勾）一起整理 → ⚠ 培養／抗生素、🏠 已出院、🛏 已入院、➕ 新病人、🎗 惡性病理
// → 自動黃底只寫目前住院中 → 按鈕：加入癌症討論會、入院、加到交班單、出院
// 執行：node test/aplus-flow-test.js（沒有 playwright 就略過）
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過）'); process.exit(0); }
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert'); const R = path.join(__dirname, '..') + '/';
const ANS = {
  '10000008': '【Plan】\n12/6 07:00 lab',
  '10000001': '【Plan】\n12/4 06:00 lab\n【Status】\n已出院 12/3\n【Alert】\nUrine cx E. coli 對 Cefazolin R，目前用 Cefazolin\n【Pathology】\n12/2 Prostate bx: Adenocarcinoma GS 4+3',
  '10000002': '【Treatment】\nCeftriaxone D1\n【Status】\n住院中 6002 測試乙 65M\n【Alert】\n無\n【Pathology】\n無',
  '10000021': '【Past history】\nHTN\n【Present illness】\n血尿 2 週\n【Status】\n住院中 6021 測試子 70M',
  '10000022': '【Past history】\nDM\n【Plan】\n明天 TURBT\n【Status】\n住院中 6022 測試丑 66F',
  '10000003': '【Exam, lab】\n12/3 W 9.1 Hb 12 Cr 1.0\n【Status】\n住院中 6003 測試丙 80F\n【Pathology】\n無',
};
// 假的 page.js：收到 run 就回固定的 A+ 回覆；沒有回覆的病歷號模擬讀不到（已出院）；probe 確認 A+ 還能讀病人（window.__probeFail 模擬被登出）
// window.__flaky[病歷號]＝前幾次讀不到、之後讀得到（A+ 一時忙碌，其實還住院中）
const FAKE_PAGE = `window.addEventListener('message',e=>{const d=e.data;if(e.source!==window||!d||d.src!=='hox-c')return;const P=m=>window.postMessage(Object.assign({src:'hox-p',id:d.id},m),location.origin);
  const A=${JSON.stringify(ANS)},F=window.__flaky=window.__flaky||{};
  if(d.cmd==='probe'){(window.__probes=window.__probes||[]).push(d.mrn);setTimeout(()=>P(window.__probeFail||!(A[d.mrn]||d.mrn in F)?{done:true,err:'等太久：病人資料（A+ 被登出？）'}:{done:true,text:'ok'}),30);return;}
  if(d.cmd!=='run')return;(window.__qs=window.__qs||{})[d.mrn]=d.q;P({step:'載入病人資料'});
  const ok=d.mrn in F?!(F[d.mrn]-->0):!!A[d.mrn];setTimeout(()=>P(ok?{done:true,text:A[d.mrn]||'【Status】\\n住院中 6009 測試壬 60M'}:{done:true,err:'等太久：病人資料（已出院或病歷號不對？）'}),50)});`;
(async () => {
  const c = {}; vm.createContext(c); vm.runInContext(fs.readFileSync(R + 'HandoffDoc.gs', 'utf8') + ';this.f=hdBmHref_;', c);
  const href = c.f({ token: 'TOK', exp: Date.now() + 3600e3, me: { name: '測試醫師' } });
  const doc = { cur: [['6001\n測試甲 70M\n10000001', 'HTN, DM', '# BPH s/p TURP 12/1', '', '', '', ''], ['6004\n測試丁 60M\n10000004', '', '', '', '', '', '']], up: [['12/3\n測試乙 65M\n10000002', 'DM', '', '', '', '', ''], ['12/5\n測試戊 55M\n10000005', 'HTN, DM, CAD s/p PCI on Plavix', '# R\'t renal tumor 4cm, for RANP 12/6', '', '', '', '']] };
  const ops = [];
  // 假伺服器的 A+ 記憶；ok＝以前 A+ 讀成功過（病歷號是對的），之後讀不到才能自動搬到出院
  const MEM = {}; ['10000004', '10000007', '10000009'].forEach(m => { MEM[m] = { snap: {}, gone: [], ok: Date.now() - 864e5 }; });
  const b = await chromium.launch(), ctx = await b.newContext(), errs = [];
  await ctx.route('https://raw.githubusercontent.com/**', r => { const f = new URL(r.request().url()).pathname.replace('/ttimcom-hue/Uro-OR/main/', '');
    r.fulfill({ body: f === 'aplus-ext/page.js' ? FAKE_PAGE : fs.readFileSync(R + f), headers: { 'Access-Control-Allow-Origin': '*', 'Content-Type': 'text/plain; charset=utf-8' } }); });
  let DEAD = '', BROKE = 0, JUNK = 0;   // BROKE：寫入成功但回應傳一半斷掉；JUNK：讀取回空白
  const reqs = [], CFG = { prompt: '', doc: '', title: '' };
  await ctx.route('https://script.google.com/**', async r => { const bd = JSON.parse(r.request().postData() || '{}'); let v = {};
    if (bd.action === 'ho') reqs.push(bd);
    if (DEAD && bd.sess === DEAD) { r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: JSON.stringify({ ok: false, err: 'auth' }) }); return; }
    if (bd.action === 'ho' && bd.op === 'cfg') v = { prompt: CFG.prompt, doc: CFG.doc, title: CFG.title };
    else if (bd.action === 'ho' && bd.op === 'cfgput') { if (bd.prompt != null) CFG.prompt = bd.prompt; if (bd.doc != null) { CFG.doc = bd.doc ? 'MYDOCID' : ''; CFG.title = bd.doc ? 'B 主治交班單' : ''; } v = Object.assign({}, CFG); }
    else if (bd.action === 'ho' && bd.op === 'sidebar') { CFG.bar = true; v = Object.assign({}, CFG, { made: true, msg: '已建立' }); }
    else if (bd.action === 'ho' && bd.op === 'load') v = { doc: { cur: doc.cur.map(c => ({ c })), up: doc.up.map(c => ({ c })) }, me: { who: '測試醫師' }, mem: bd.mem ? MEM : undefined };
    else if (bd.action === 'ho' && bd.op === 'memput') { Object.assign(MEM, bd.mem); v = { n: Object.keys(bd.mem).length }; }
    else if (bd.action === 'ho' && bd.op === 'row') { const w = bd.row; ops.push(w.op + ':' + w.tab + (w.hl ? ':hl' : '') + (w.bed ? ':' + w.bed : '') + (w.meta ? ':' + w.meta.dcd : ''));
      const T = doc[w.tab], i = w.orig ? T.findIndex(x => JSON.stringify(x) === JSON.stringify(w.orig)) : -1;
      if (w.op === 'edit') T[i] = w.next;
      if (w.op === 'aplus') T[i] = T[i].map((x, j) => (w.add || {})[j] ? (x.trim() ? x.replace(/\s+$/, '') + '\n' : '') + w.add[j].join('\n') : x);
      if (w.op === 'admit') { const x = T.splice(i, 1)[0]; const l = x[0].split('\n'); l[0] = w.bed; x[0] = l.join('\n'); doc.cur.push(x); }
      if (w.op === 'add') doc.cur.push(w.next);
      if (w.op === 'dc') { T.splice(i, 1); v = { note: 'moved:2026-12' }; } }
    else if (bd.action === 'cc') { ops.push('cc:' + bd.op + ':' + bd.mrn + ':' + bd.name); v = { st: 'added' }; }
    const half = (bd.op === 'row' && BROKE && BROKE--) || (bd.op === 'load' && JUNK && JUNK--);
    r.fulfill({ contentType: 'application/json', headers: { 'Access-Control-Allow-Origin': '*' }, body: half ? (bd.op === 'load' ? '' : '{"ok":tr') : JSON.stringify({ ok: true, value: v }) }); });
  await ctx.route('**://intranet.chimei.org.tw/**', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<html><body>假 A+ 頁面</body></html>' }));
  const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
  await p.goto('http://intranet.chimei.org.tw/hasWeb/%E5%B7%A1%E6%88%BF%E5%A4%A7%E8%81%AF%E7%9B%9F.html');
  await p.evaluate(src => (0, eval)(decodeURIComponent(src.slice(11))), href);
  const T = () => p.evaluate(() => document.getElementById('hox-root').shadowRoot.querySelector('.bd').innerText);
  const sh = s => p.locator('#hox-root').locator(s);
  await p.waitForFunction(() => { const h = document.getElementById('hox-root'); return h && /即將入院（2 位）/.test(h.shadowRoot.textContent); }, null, { timeout: 8000 }).catch(async e => { console.log('ERR', errs, await p.evaluate(() => document.body.innerHTML.slice(0, 300))); throw e; });
  await sh('#newmrn').fill('10000003'); await sh('[data-newpt]').click();
  // 全選只選已經住院的（目前住院中＋新病人）；即將入院要自己勾
  await sh('[data-all]').check();
  assert.deepStrictEqual(await p.evaluate(() => [...document.getElementById('hox-root').shadowRoot.querySelectorAll('[data-sel]')].filter(x => x.checked).map(x => x.dataset.sel).sort()), ['10000001', '10000003', '10000004'], '全選不含即將入院');
  await sh('[data-sel="10000002"]').check(); await sh('[data-run]').click();
  await p.waitForFunction(() => /整理完：/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  let t = await T();
  const has = s => t.includes(s);
  ['⚠ Urine cx E. coli 對 Cefazolin R', 'A+ 顯示已出院（12/3）', '1 位 A+ 讀不到，已搬到出院名單', 'A+ 顯示已入院', 'A+ 顯示住院中', '惡性病理：12/2 Prostate bx'].forEach(k => assert.ok(has(k), '畫面要有：' + k));
  // 🏠 10000004 A+ 讀不到：確認 A+ 還讀得到別的病人後，自動搬到出院名單（出院日今天），其他人照常
  const today = await p.evaluate(() => { const d = new Date(); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); });
  assert.deepStrictEqual(await p.evaluate(() => window.__probes), ['10000001', '10000004'], '先確認 A+ 還能讀病人，再單獨確認讀不到的那位');
  assert.deepStrictEqual(ops, ['dc:cur:' + today, 'aplus:cur:hl'], '讀不到的自動出院；自動黃底只寫目前住院中');
  assert.ok(MEM['10000001'].ok > Date.now() - 60e3, '讀成功的記下 ok');
  assert.strictEqual(MEM['10000004'].ok < Date.now() - 3600e3, true, 'ok 一週內不重寫');
  ops.length = 0;
  // 新入院寫完整交班：新病人、目前住院中只有病歷號（急診新病人）預設打勾；已經有內容的、即將入院的不用
  const full = await p.evaluate(() => Object.fromEntries(Object.entries(window.__qs).map(([k, q]) => [k, q.includes('完整的初次交班')])));
  assert.deepStrictEqual(full, { 10000001: false, 10000004: true, 10000002: false, 10000003: true }, '只有急診新病人寫完整交班、即將入院沒勾就不跑：' + JSON.stringify(full));
  await sh('[data-cc="10000001|0"]').click(); await p.waitForFunction(() => /已加入個案追蹤/.test(document.getElementById('hox-root').shadowRoot.textContent));
  await sh('[data-admit="10000002"]').click(); await p.waitForFunction(() => /已搬到「目前住院中」，建議已黃底寫入/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 8000 });
  await sh('[data-bed="10000003"]').fill('6003A'); await sh('[data-addnew="10000003"]').click();
  await p.waitForFunction(() => /已加到交班單「目前住院中」/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 8000 });
  await sh('[data-dcd="10000001"]').fill('2026-12-03'); await sh('[data-dc="10000001"]').click();
  for (let i = 0; i < 50 && !ops.some(o => /^dc:/.test(o)); i++) await p.waitForTimeout(100);
  assert.deepStrictEqual(ops, ['cc:apath:10000001:測試甲', 'admit:up:6002', 'aplus:cur:hl', 'add:cur', 'aplus:cur:hl', 'dc:cur:2026-12-03']);
  assert.deepStrictEqual(doc.cur.map(r => r[0].replace(/\n/g, '/') + ' | ' + r.slice(1).filter(Boolean).join(' / ')),
    ['6002/測試乙 65M/10000002 | DM / Ceftriaxone D1', '6003A/測試丙 80F/10000003 | 12/3 W 9.1 Hb 12 Cr 1.0']);
  assert.strictEqual(doc.up.length, 1, '還沒入院的留在即將入院');
  assert.ok(MEM['10000002'] && MEM['10000002'].snap[4], '讀交班單時記下每位病人目前的內容（不再重貼刪掉的用）');
  // A+ 被登出（確認讀不到）或這輪沒人讀得到：不自動出院，留給人按
  const again = async (mrns, fail, want) => {
    ops.length = 0; await p.evaluate(f => { window.__probeFail = f; }, fail);
    await sh('[data-load]').first().click(); await p.waitForFunction(() => !/讀取中/.test(document.getElementById('hox-root').shadowRoot.textContent));
    const all = sh('[data-all]'); await all.check(); await all.uncheck();
    for (const m of mrns) await sh(`[data-sel="${m}"]`).check();
    await sh('[data-run]').click();
    await p.waitForFunction(() => /跑完了|整理完：/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
    t = await T(); assert.ok(has(want), '畫面要有：' + want + '\n' + t); assert.ok(has('如果已經出院'), '留出院按鈕');
    assert.ok(!ops.some(o => /^dc:/.test(o)), '不能自動出院：' + ops);
  };
  doc.cur.push(['6007\n測試己 50M\n10000007', '', '', '', '', '', '']);
  await again(['10000002', '10000007'], true, 'A+ 現在讀不到病人，可能被登出');
  // 從即將入院搬到目前住院中的（事先做過功課）：第一次自動寫完整交班
  assert.ok(MEM['10000002'].up, '記下出現在即將入院過'); assert.ok(await p.evaluate(() => window.__qs['10000002'].includes('完整的初次交班')), '預住院搬過來的預設寫完整交班');
  assert.ok(MEM['10000002'].full, '完整交班要的都已經在交班單上＝寫過了');
  await again(['10000007'], false, '這輪沒有任何病人讀得到');
  // A+ 一時讀不到（其實還住院中）：單獨再載入一次讀得到 → 重跑這位，不搬到出院
  doc.cur.push(['6009\n測試壬 60M\n10000009', '', '', '', '', '', '']); await p.evaluate(() => { window.__flaky['10000009'] = 1; });
  ops.length = 0; await sh('[data-load]').first().click(); await p.waitForFunction(() => !/讀取中/.test(document.getElementById('hox-root').shadowRoot.textContent));
  { const all = sh('[data-all]'); await all.check(); await all.uncheck(); }
  await sh('[data-sel="10000002"]').check(); await sh('[data-sel="10000009"]').check(); await sh('[data-run]').click();
  await p.waitForFunction(() => /跑完了|整理完：/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  assert.ok(!ops.some(o => /^dc:/.test(o)), '一時讀不到的不能自動出院：' + ops);
  assert.ok(!/A\+ 讀不到，已/.test(await T()), '不能顯示讀不到已搬到出院');
  assert.strictEqual(await p.evaluate(() => window.__flaky['10000009']), -1, '重跑了這位');
  assert.ok(!(await p.evaluate(() => window.__qs['10000002'].includes('完整的初次交班'))), '寫過一次完整交班就不再自動勾');
  doc.cur.pop();
  // 第一次出現的病人讀不到（病歷號打錯）：不自動出院、不單獨確認，標出可能打錯；後面的病人照常
  doc.cur.push(['6011\n測試庚 40M\n10000011', '', '', '', '', '', '']);
  ops.length = 0; await p.evaluate(() => { window.__probes = []; });
  await sh('[data-load]').first().click(); await p.waitForFunction(() => !/讀取中/.test(document.getElementById('hox-root').shadowRoot.textContent));
  { const all = sh('[data-all]'); await all.check(); await all.uncheck(); }
  await sh('[data-sel="10000011"]').check(); await sh('[data-sel="10000002"]').check(); await sh('[data-run]').click();
  await p.waitForFunction(() => /跑完了|整理完：/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  t = await T();
  assert.ok(has('病歷號 10000011 可能打錯，請核對'), t); assert.ok(has('如果已經出院'), '留出院按鈕');
  assert.ok(!ops.some(o => /^dc:/.test(o)), '打錯的不能自動出院：' + ops);
  assert.deepStrictEqual(await p.evaluate(() => window.__probes), [], '沒有要搬的就不用確認');
  assert.ok(MEM['10000002'].ok, '後面的病人照常讀完');
  doc.cur.pop();
  // 從即將入院複製貼上到目前住院中、原本那列還沒刪（兩邊都有，畫面只算住院中）：也記成預住院，預設寫完整交班
  doc.cur.push(['6012\n測試癸 45M\n10000012', 'HTN', '# 事先寫好的診斷', '', '', '', '']); doc.up.push(doc.cur[doc.cur.length - 1].slice());
  await sh('[data-load]').first().click(); await p.waitForFunction(() => !/讀取中/.test(document.getElementById('hox-root').shadowRoot.textContent));
  for (let i = 0; i < 30 && !(MEM['10000012'] || {}).up; i++) await p.waitForTimeout(100);
  assert.ok(MEM['10000012'] && MEM['10000012'].up, '兩邊都有也記下 up');
  assert.ok(await sh('[data-full="10000012"]').isChecked(), '預設勾「新入院：寫完整交班」');
  doc.cur.pop(); doc.up.pop();
  // 回應傳一半斷掉（Unexpected end of JSON input）：讀取自動再試；寫入其實已寫進去 → 重讀後比對，不寫兩次、不跳英文錯誤
  JUNK = 1; reqs.length = 0; await sh('[data-load]').first().click();
  await p.waitForFunction(() => { const x = document.getElementById('hox-root').shadowRoot.querySelector('[data-load]'); return x && !x.disabled; }, null, { timeout: 8000 });
  assert.strictEqual(reqs.filter(x => x.op === 'load').length, 2, '讀到空白回應自動再試一次'); assert.ok(!/JSON|交班單失敗/.test(await T()));
  doc.cur.push(['6008\n測試辛 70M\n10000008', 'HTN', '', '', '', '', '']); ops.length = 0; BROKE = 1;
  await sh('[data-load]').first().click(); await sh('[data-sel="10000008"]').check(); await sh('[data-sel="10000007"]').uncheck(); await sh('[data-run]').click();
  await p.waitForFunction(() => /整理完：|跑完了/.test(document.getElementById('hox-root').shadowRoot.textContent) && !/寫入中/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  for (let i = 0; i < 60 && !/已用黃底寫進|已經有這些內容/.test(await T()); i++) await p.waitForTimeout(100);
  t = await T(); assert.ok(/已用黃底寫進|已經有這些內容/.test(t) && !/JSON/.test(t), t);
  assert.strictEqual(doc.cur.find(r => /10000008/.test(r[0])).join('\n').split('12/6 07:00 lab').length, 2, '內容只寫一次');
  doc.cur = doc.cur.filter(r => !/10000008/.test(r[0]));
  // ➕ 一次貼多位病歷號（可貼 HIS 名單，7 碼入院日不算）→ 逐一寫完整交班；確認前不加到交班單，按「全部加到交班單」才加
  ops.length = 0; await p.evaluate(() => { window.__qs = {}; });
  await sh('#newmrn').fill('6101C\t測試子\t70\t2\t男\t10000021\n1151228 10000022, 10000021；10000002'); await sh('[data-batch]').click();
  await p.waitForFunction(() => /完整交班寫好 3 \/ 3 位/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  assert.deepStrictEqual(Object.keys(await p.evaluate(() => window.__qs)).sort(), ['10000002', '10000021', '10000022'], '只跑貼上的病人，不重複');
  assert.ok(await p.evaluate(() => ['10000021', '10000022'].every(m => window.__qs[m].includes('完整的初次交班'))), '新病人寫完整交班');
  assert.ok(!ops.some(o => /^add:/.test(o)), '確認前不能加到交班單：' + ops);
  await sh('[data-addall]').click();
  await p.waitForFunction(() => /已加到交班單 2 \/ 2 位/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  assert.strictEqual(ops.filter(o => o === 'add:cur').length, 2, '兩位都加到目前住院中：' + ops);
  assert.ok(['10000021', '10000022'].every(m => doc.cur.some(r => r[0].includes(m))));
  assert.strictEqual(doc.cur.find(r => r[0].includes('10000021'))[0], '6101C\n測試子 70M\n10000021', '第一格用貼上的床號姓名（A+ 讀到 6021 不用）');
  assert.strictEqual(doc.cur.find(r => r[0].includes('10000022'))[0], '6022\n測試丑 66F\n10000022', '只貼病歷號的照 A+');
  doc.cur = doc.cur.filter(r => !/1000002[12]/.test(r[0]));
  await sh('[data-load]').first().click(); await p.waitForFunction(() => !/讀取中/.test(document.getElementById('hox-root').shadowRoot.textContent));
  // ⚙ 設定：提示詞存到帳號、改用自己的交班單（之後每個請求都帶 mine）、再改回黃部長交班單
  t = await T(); assert.ok(has('📄 寫到 黃部長交班單'), '顯示用哪一份交班單');
  assert.ok(/docs\.google\.com\/document\/d\/.+\/edit/.test(await sh('.bd a[target=_blank]').first().getAttribute('href')), '點交班單名稱開那份文件');
  await sh('[data-tp]').click();
  await sh('#prompt').fill('我的提示詞：只寫 Plan'); await sh('[data-savep]').click();
  await p.waitForFunction(() => /提示詞已儲存到你的帳號/.test(document.getElementById('hox-root').shadowRoot.textContent));
  assert.strictEqual(CFG.prompt, '我的提示詞：只寫 Plan', '提示詞存到帳號');
  await sh('[data-tp]').click(); await sh('#mydoc').fill('https://docs.google.com/document/d/MYDOCID/edit'); reqs.length = 0; await sh('[data-savedoc]').click();
  await p.waitForFunction(() => /已改用我的交班單「B 主治交班單」/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 8000 });
  assert.ok(reqs.some(x => x.op === 'load' && x.mine === true), '改用自己的交班單後讀取帶 mine');
  t = await T(); assert.ok(has('📄 寫到 我的交班單「B 主治交班單」'));
  assert.strictEqual(await sh('.bd a[target=_blank]').first().getAttribute('href'), 'https://docs.google.com/document/d/MYDOCID/edit', '連到自己的交班單');
  // 🩺 在我的交班單建立側邊欄
  await sh('[data-tp]').click(); await sh('[data-mkbar]').click();
  await p.waitForFunction(() => /已在你的交班單建立側邊欄/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 8000 });
  assert.strictEqual(await sh('[data-mkbar]').innerText(), '🩺 更新我的交班單側邊欄'); await sh('[data-tp]').click();
  reqs.length = 0; await sh('[data-all]').uncheck(); await sh('[data-sel="10000002"]').check(); await sh('[data-run]').click();
  await p.waitForFunction(() => /跑完了|整理完：/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 15000 });
  assert.ok((await p.evaluate(() => window.__qs['10000002'])).startsWith('我的提示詞：只寫 Plan'), '問 A+ 用自己的提示詞');
  assert.ok(reqs.filter(x => x.op !== 'cfg').every(x => x.mine === true), '自己的交班單：每個請求都帶 mine');
  await sh('[data-tp]').click(); await sh('[data-maindoc]').click();
  await p.waitForFunction(() => /已改用黃部長交班單/.test(document.getElementById('hox-root').shadowRoot.textContent), null, { timeout: 8000 });
  assert.strictEqual(CFG.doc, '');
  // 另一個分頁續期後，這頁的舊憑證失效：改用新的，不登出；真的失效（沒有新的）才登出
  await p.evaluate(() => sessionStorage.setItem('hoxbm:auth', JSON.stringify({ token: 'TOK2', exp: Date.now() + 3600e3 })));
  DEAD = 'TOK'; reqs.length = 0; await sh('[data-load]').click();
  await p.waitForFunction(() => { const x = document.getElementById('hox-root').shadowRoot.querySelector('[data-load]'); return x && !x.disabled; }, null, { timeout: 8000 });
  assert.deepStrictEqual(reqs.filter(x => x.op === 'load').map(x => x.sess), ['TOK', 'TOK2'], '改用新憑證重試');
  assert.ok(await p.evaluate(() => /TOK2/.test(sessionStorage.getItem('hoxbm:auth'))), '新憑證沒被刪掉');
  DEAD = 'TOK2'; await sh('[data-load]').click(); await sh('[data-claim]').waitFor({ timeout: 8000 });
  assert.strictEqual(await p.evaluate(() => sessionStorage.getItem('hoxbm:auth')), null);
  assert.ok(/書籤的登入已失效/.test(await T()) && /不想每次登入/.test(await T()));
  // 頁面上已有沒登入的面板：按已登入的書籤直接登入，不用重新整理；登入不存下來
  const href2 = c.f({ token: 'TOK3', exp: Date.now() + 3600e3, me: { name: '測試醫師' } }); reqs.length = 0;
  await p.evaluate(src => (0, eval)(decodeURIComponent(src.slice(11))), href2);
  await sh('[data-load]:not([disabled])').waitFor({ timeout: 8000 });
  assert.ok(reqs.some(x => x.op === 'load' && x.sess === 'TOK3')); assert.strictEqual(await p.evaluate(() => sessionStorage.getItem('hoxbm:auth')), null);
  assert.deepStrictEqual(errs, []);
  await b.close(); console.log('A+ 面板流程測試通過');
})().catch(e => { console.error(e); process.exit(1); });
