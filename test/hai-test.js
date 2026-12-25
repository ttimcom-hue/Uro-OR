// 院內 AI（hai-core.js、hai-ui.js、hai-bookmarklet.js、hai/ahk）：只用假資料、假代號（X00000），不連真的院內 AI。
// 執行：node test/hai-test.js（瀏覽器部分要 playwright；沒有就只跑純函式）
const path = require('path'), fs = require('fs'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const H = require(path.join(ROOT, 'hai-core.js'));
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// ---------- 純函式 ----------
ok(H.allowed('https://intraportal.chimei.org.tw/aoaigenir/Controller.ashx'), '院內網址可以');
ok(H.allowed('https://chimei.org.tw/x'), '主網域可以');
['http://intraportal.chimei.org.tw/x', 'https://chimei.org.tw.evil.com/x', 'https://evilchimei.org.tw/x', 'https://evil.com/?chimei.org.tw', 'https://a@evil.com/', '', 'javascript:alert(1)']
  .forEach(u => ok(!H.allowed(u), '院外或非 https 要拒絕: ' + u));
// 一鍵開啟院內 AI：只收院內 AI 網址（假代號、假驗證碼）
const PG = 'https://intraportal.chimei.org.tw/aoaigenir/index.html?ihospital=10&iuser=X00000&CC=fakeCC';
ok(H.pageCheck('  ' + PG + '\n') === PG && H.pageCheck('網址：' + PG) === PG, '院內 AI 網址去掉前後的字');
['http://intraportal.chimei.org.tw/aoaigenir/', 'https://intraportal.chimei.org.tw/EPR/', 'https://evil.com/aoaigenir/?x=chimei.org.tw', 'https://chimei.org.tw.evil.com/aoaigenir/', '', 'javascript:alert(1)']
  .forEach(u => ok(!H.pageCheck(u), '不是院內 AI 網址要拒絕: ' + u));
(async () => {   // 跟著帳號：pageSave／pageLoad 走 AUTH.mine（假的伺服器）
  const cloud = {}; let inn = true;
  global.AUTH = { signedIn: () => inn, mine: async set => { if (set) Object.assign(cloud, set); return Object.assign({}, cloud); } };
  assert.strictEqual(await H.pageSave(PG), 'cloud'); ok(cloud.hai === PG && H.page() === PG, '登入後存到帳號');
  await assert.rejects(H.pageSave('https://evil.com/aoaigenir/')); n++;
  inn = false; ok(!(await H.pageLoad()), '登出後不留');
  inn = true; ok((await H.pageLoad()) === PG, '重新登入讀回');
  delete global.AUTH; await H.pageLoad();
})().catch(e => { console.error(e); process.exit(1); });
ok(H.fill('report', '  CT: 2 cm mass  ').includes('CT: 2 cm mass') && !H.fill('report', 'x').includes('{{TEXT}}'), '範本換入內容');
ok(H.fill('free', 'hi') === 'hi', '自由提問不套範本');
ok(H.fill('nope', 'hi') === 'hi', '不認得的範本當自由提問');
ok(H.splitBatch('甲\n===\n乙\n---\n丙').length === 3 && H.splitBatch('只有一份').length === 1 && H.splitBatch('  \n').length === 0, '批次分隔');
const cfg = { url: H.DEFAULT_URL, obj: { sn: '', ihospital: '10', idept: '0000', iuser: 'X00000', iposition: 'R', txts: [] } };
const bj = JSON.parse(H.body(cfg, '問題'));
ok(bj.imode === 'User-Prompt' && bj.other === 'special' && bj.obj.user_ques === '問題' && bj.obj.iuser === 'X00000' && Array.isArray(bj.obj.txts), 'JSON 請求格式');
const bf = new URLSearchParams(H.body(Object.assign({ fmt: 'form' }, cfg), 'Q'));
ok(JSON.parse(bf.get('obj')).user_ques === 'Q' && bf.get('imode') === 'User-Prompt', 'form 格式');
const bn = new URLSearchParams(H.body(Object.assign({ fmt: 'formnested' }, cfg), 'Q2'));
ok(bn.get('obj[user_ques]') === 'Q2' && bn.get('obj[iuser]') === 'X00000' && bn.get('obj[txts]') === '[]', 'jQuery 格式');
ok(H.extract('[{"vectors":[{"Summary":"答案"}]}]') === '答案', '讀 Summary');
ok(H.extract('[{"vectors":[{"Summary":"","API_BACK":"{\\"content\\":\\"備援\\"}"}]}]') === '備援', '讀 API_BACK');
ok(H.extract({ d: '[{"vectors":[{"Summary":"包起來"}]}]' }) === '包起來', '讀 {d:…}');
assert.throws(() => H.extract('<html>login</html>'), /不是 JSON/); n++;
assert.throws(() => H.extract('[{"x":1}]'), /找不到回答/); n++;
ok(H.plain('## 標題\n**粗體** 文字\n* 項目') === '標題\n粗體 文字\n- 項目', '去 Markdown');
ok(H.plain('# BPH\n**粗體**', true) === '# BPH\n粗體', '交班 7 欄保留「# 診斷」');
ok(H.problems(null) && H.problems({ url: H.DEFAULT_URL, obj: {} }) && !H.problems(cfg) && H.problems({ url: 'https://evil.com', obj: { iuser: 'X' } }), '設定檢查');
const code = H.toCode(Object.assign({ headers: { Authorization: 'secret' } }, cfg));
ok(/^HAI1:/.test(code) && !/secret/.test(Buffer.from(code.slice(5), 'base64').toString()), '設定碼不含標頭');
const back = H.fromCode(code);
ok(back.obj.iuser === 'X00000' && back.url === H.DEFAULT_URL, '設定碼還原');
const evil = 'HAI1:' + Buffer.from(JSON.stringify({ url: 'https://evil.com/x', obj: { iuser: 'X' } })).toString('base64');
assert.throws(() => H.fromCode(evil), /拒絕/); n++;
const fp = H.fromCode(JSON.stringify({ imode: 'User-Prompt', obj: { iuser: 'X00000', user_ques: '22' }, other: 'special' }));
ok(fp.obj.iuser === 'X00000' && !('user_ques' in fp.obj) && fp.url === H.DEFAULT_URL, '直接貼 payload');
ok(/^\[obj\]\nsn = \nihospital = 10[\s\S]*txts = json:\[\]$/.test(H.iniObj(cfg)), 'AHK [obj] 區塊');

(async () => {
  // ask：假的 fetch
  let sent = null;
  const fake = (body, st) => async (u, i) => { sent = { u, i }; return { ok: st === 200, status: st, text: async () => body }; };
  ok(await H.ask('Q', { cfg, fetch: fake('[{"vectors":[{"Summary":"好"}]}]', 200) }) === '好', 'ask 成功');
  ok(sent.u === H.DEFAULT_URL && /application\/json/.test(sent.i.headers['Content-Type']) && sent.i.credentials === 'omit', '網站直接呼叫不帶 cookie、用 JSON');
  await assert.rejects(H.ask('Q', { cfg, fetch: async () => { throw new TypeError('Failed to fetch'); } }), e => e.kind === 'net'); n++;
  await assert.rejects(H.ask('Q', { cfg, fetch: fake('', 500) }), e => e.kind === 'http'); n++;
  await assert.rejects(H.ask('Q', { cfg: { url: 'https://evil.com/x', obj: { iuser: 'X' } }, fetch: fake('', 200) }), e => e.kind === 'cfg'); n++;
  await assert.rejects(H.ask('Q', { cfg: null, fetch: fake('', 200) }), e => e.kind === 'cfg'); n++;

  // ---------- AHK 檔案 ----------
  const ahk = path.join(ROOT, 'hai', 'ahk');
  const ini = fs.readFileSync(path.join(ahk, 'config.ini'), 'utf8');
  ok(/^iuser =\s*$/m.test(ini) && /^ihospital =\s*$/m.test(ini), 'config.ini 沒填任何代號');
  const list = (fs.readFileSync(path.join(ROOT, 'aplus.html'), 'utf8').match(/const HAI_AHK=(\[[^\]]+\])/) || [])[1];
  ok(list, 'aplus.html 有 AHK 檔案清單');
  const files = JSON.parse(list.replace(/'/g, '"'));
  files.forEach(f => ok(fs.existsSync(path.join(ahk, f)), 'AHK 檔案存在: ' + f));
  const real = fs.readdirSync(path.join(ahk, 'prompts')).map(f => 'prompts/' + f);
  ok(real.every(f => files.includes(f)), '每個範本檔都會打包');
  [['07_cancer_case.txt', 'cancer'], ['08_handoff_7col.txt', 'handoff7'], ['09_pathology_fields.txt', 'path']].forEach(([f, id]) => {
    const t = fs.readFileSync(path.join(ahk, 'prompts', f), 'utf8').replace(/^\ufeff/, '').replace(/\r/g, '');
    ok(t === '標題: ' + H.tpl(id).t + '\n' + H.tpl(id).p + '\n', 'AHK 範本和網站同一份: ' + f);
  });
  // 交班單 7 欄的格式要能被交班網站拆開
  const t7 = H.tpl('handoff7').p;
  ['床號／姓名／病歷號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'].forEach(k => ok(t7.includes('【' + k + '】'), '7 欄標記: ' + k));

  // ---------- 瀏覽器 ----------
  let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過瀏覽器測試）'); console.log('✔ hai-test ' + n + ' 項通過'); return; }
  // 病歷匯出新病人交班單 → 院內 AI 補寫（假資料）
  {
    const row = '【床號／姓名／病歷號】\n12/22\n王小明 70M\n00000001\n【Past history】\nHTN\n【Present illness】\n〔門診：PSA 8〕\n【Drain】\n\n【Treatment】\n12/23 TURP\nTF 2\n【Exam, lab】\n12/1 W6 Hb13 Cr1.0\n【Plan】\n⚑ 停 aspirin 7 天';
    const q = H.hoEpr(row, '- 以下是病患的原始文字資料：\n門診 PSA 8');
    ok(q.includes('【程式已整理的交班單】') && q.includes('00000001') && q.includes('門診 PSA 8'), 'hoEpr 帶入程式 7 欄與原文');
    const ans = '```\n【床號／姓名／病歷號】\n亂寫的人 1M\n【Past history】\nHTN\n【Present illness】\n# BPH, TPV=60cc\n【Drain】\n\n【Treatment】\nTURP\n【Exam, lab】\n12/1 W6 Hb13 Cr1.0\n【Plan】\n12/23 TURP\n```';
    const m = H.hoMerge(row, ans), f = H.hoFields(m);
    ok(f[0] === '12/22\n王小明 70M\n00000001', 'hoMerge 第 1 欄用程式的（日期、姓名、病歷號）');
    ok(f[2] === '# BPH, TPV=60cc', 'hoMerge 用 AI 的 Present illness');
    ok(/^12\/23 TURP\nTF 2\n/.test(f[4]), 'hoMerge 補回程式抓的排刀');
    ok(f[6].includes('⚑ 停 aspirin 7 天'), 'hoMerge 補回 ⚑ 提醒');
    ok(H.hoMerge(row, '我不知道') === null, 'hoMerge 看不出格式回 null');
    const hs = fs.readFileSync(path.join(ROOT, 'handoff.html'), 'utf8').match(/function hoSplitAll\(text\)\{[\s\S]*?\nfunction hoSplit\(/);
    ok(!!hs, '找得到交班網站的 hoSplitAll');
    if (hs) { const L = x => String(x || '').split('\n').map(v => v.trim()).filter(Boolean); const fn = new Function('L', hs[0].replace(/\nfunction hoSplit\($/, '') + ';return hoSplitAll;')(L); const two = fn(m + '\n' + m); ok(two.length === 2 && two[0].mrn === '00000001' && two[0].d === '12/22', '兩位接在一起交班網站拆得開'); }
    const ec = fs.readFileSync(path.join(ROOT, 'epr', 'content.js'), 'utf8');
    ok(/haiForm: 'ho'/.test(ec) && /class="hoAi"/.test(ec), '病歷匯出交班單有「送院內 AI 整理」');
    ok(/haiForm: 'batch', tpl: id, items/.test(ec) && /aiRow\(aiItems\)/.test(ec) && /appendChild\(aiRow\(\[/.test(ec), '病歷匯出跑完可以「🤖 直接送院內 AI 寫」（單人、批量）');
    ok(/d\.haiForm === 'ho' && window\.opener && e\.source === window\.opener/.test(fs.readFileSync(path.join(ROOT, 'hai-bookmarklet.js'), 'utf8')), '書籤只收 opener 送來的交班單');
  }
  // 瀏覽器相關檔案至少先確認語法沒錯（沒有瀏覽器時也會跑）
  ['hai-ui.js', 'hai-bookmarklet.js'].forEach(f => { try { new Function(fs.readFileSync(path.join(ROOT, f), 'utf8')); ok(true, '語法 OK: ' + f); } catch (e) { ok(false, '語法錯誤 ' + f + ': ' + e.message); } });
  ['aplus.html', 'handoff.html', 'cancer.html'].forEach(f => {
    const h = fs.readFileSync(path.join(ROOT, f), 'utf8');
    const re = /<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g; let m, i = 0;
    while ((m = re.exec(h))) { i++; if (/type=["'](?!text\/javascript|module)/.test(m[0].slice(0, 60))) continue; try { new Function(m[1]); } catch (e) { if (!/import|export/.test(m[1])) ok(false, f + ' 第 ' + i + ' 段 script 語法錯誤: ' + e.message); } }
    ok(true, '頁內 script 語法 OK: ' + f);
  });
  let b; try { b = await chromium.launch(); } catch (e) { console.log('（這台沒有可用的瀏覽器，略過瀏覽器測試）'); console.log('✔ hai-test ' + n + ' 項通過'); return; }
  const src = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
  const AUTH_STUB = 'window.AUTH={init(){return Promise.resolve()},signedIn:()=>false,me:()=>({}),on:()=>false,name:()=>"",known:()=>true,need:()=>false,body:x=>x,ready:Promise.resolve(),expired(){},lockCard:()=>"",badge:()=>""};';
  const answer = s => JSON.stringify([{ vectors: [{ Summary: s }] }]);
  // 假的院內 AI 網頁：一個輸入框＋送出鈕（一鍵設定會在這裡打「22」按送出）
  const AI_PAGE_HTML = '<!DOCTYPE html><meta charset="utf-8"><body><textarea id="q" style="width:300px;height:60px"></textarea><button id="ask">送出</button><script>document.getElementById("ask").onclick=function(){var x=new XMLHttpRequest();x.open("POST","Controller.ashx");x.setRequestHeader("Content-Type","application/json; charset=utf-8");x.setRequestHeader("X-Requested-With","XMLHttpRequest");x.send(JSON.stringify({imode:"User-Prompt",obj:{sn:"",ihospital:"10",idept:"0000",iuser:"X00000",iposition:"R",user_ques:document.getElementById("q").value||"?",txts:[]},other:"special"}))}</script></body>';

  // 1) 書籤：在假的院內 AI 頁面抓設定、批次送出
  {
    const p = await b.newPage(), errs = [], posts = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('https://intraportal.chimei.org.tw/**', async r => {
      const u = r.request().url();
      if (/Controller\.ashx/.test(u)) { const j = JSON.parse(r.request().postData()); posts.push(j); return r.fulfill({ status: 200, contentType: 'application/json', body: answer('回覆：' + j.obj.user_ques.slice(-6)) }); }
      r.fulfill({ status: 200, contentType: 'text/html', body: AI_PAGE_HTML });
    });
    await p.route('https://hai-test.local/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: src(new URL(r.request().url()).pathname.slice(1)) }));
    await p.goto('https://intraportal.chimei.org.tw/aoaigenir/index.aspx');
    await p.evaluate(async c => { window.__haiBase = 'https://hai-test.local/'; (0, eval)(c); await new Promise(r => setTimeout(r, 300)); }, src('hai-bookmarklet.js'));
    const sh = s => p.locator('#hai-root').locator(s);
    ok(/第一次用/.test(await sh('.p').innerText()), '書籤先請使用者設定');
    await sh('[data-a=auto22]').click(); await p.waitForTimeout(300);
    ok(posts[0] && posts[0].obj.user_ques === '22', '一鍵設定：幫使用者在網頁問「22」');
    ok(/✔ 用你的代號 X0/.test(await sh('.p').innerText()), '抓到使用者自己的設定');
    ok(!/X00000/.test(await p.evaluate(() => sessionStorage.getItem('hai:cfg') ? '' : 'none')) && /X00000/.test(await p.evaluate(() => sessionStorage.getItem('hai:cfg'))), '設定只存在這個分頁');
    ok(!(await p.evaluate(() => localStorage.getItem('hai:cfg'))), '沒勾就不存到這台電腦');
    await sh('[data-a=tpl][data-t=report]').click();
    await sh('textarea[data-f=text]').fill('CT 甲：left renal mass 3 cm\n===\nCT 乙：bladder wall thickening');
    await sh('[data-a=go]').click();
    await p.waitForFunction(() => document.getElementById('hai-root').shadowRoot.querySelectorAll('textarea[data-f=ans]').length === 2, null, { timeout: 5000 });
    const user = posts.slice(1);
    ok(user.length === 2 && user.every(j => j.obj.iuser === 'X00000' && j.imode === 'User-Prompt') && /left renal mass/.test(user[0].obj.user_ques) && /檢查報告|影像或病理報告/.test(user[0].obj.user_ques), '每份各送一次、用抓到的代號和範本');
    ok(/回覆：/.test(await sh('textarea[data-f=ans]').first().inputValue()), '顯示回覆');
    await sh('[data-a=x]').click();
    ok(!(await p.locator('#hai-root').count()), '關掉面板');
    ok(!errs.length, '書籤沒有錯誤: ' + errs.join('; '));
    await p.close();
  }

  // 2) 交班網站：院內 AI 整理 → 填入 → 拆到各欄；連得到時先送連線測試
  const HANDOFF_DOC = { cur: [], up: [], months: [], upNotes: [], cancer: {}, url: '' };
  async function handoffPage(cors) {
    const p = await (await b.newContext()).newPage(), errs = [], posts = [];   // 每次新的 context：上一次記住的 hai:direct 不會帶過來
    p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
    await p.addInitScript(c => { try { sessionStorage.setItem('hai:cfg', c); } catch (e) {} }, JSON.stringify(cfg));
    await p.route('**/auth.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: AUTH_STUB }));
    await p.route('https://script.google.com/**', r => {
      const lookup = /"op":"lookup"/.test(r.request().postData() || '');   // 填病歷號時查以前住院紀錄
      r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, value: lookup ? { prev: [], cancer: null } : { doc: HANDOFF_DOC, me: { who: '測試' } } }) });
    });
    await p.route('https://intraportal.chimei.org.tw/**', r => {
      const req = r.request();
      if (req.method() === 'OPTIONS') return cors ? r.fulfill({ status: 200, headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type', 'access-control-allow-methods': 'POST' } }) : r.abort();
      const j = JSON.parse(req.postData()); posts.push(j);
      // 院內 AI 不接受跨網站呼叫：新版 Playwright 攔截的請求不做 preflight、也不檢查 CORS，所以直接讓請求失敗（網頁看到的和被 CORS 擋下一樣）
      if (!cors) return r.abort();
      const out = /連線測試/.test(j.obj.user_ques) ? '連線測試成功' : '【床號／姓名／病歷號】\n測試甲 66M\n90000001\n【Past history】\nHTN\n【Present illness】\n# BPH\n【Drain】\n\n【Treatment】\n12/20 TURP\n【Exam, lab】\nCr 1.0\n【Plan】\nkeep';
      r.fulfill({ status: 200, contentType: 'application/json', headers: cors ? { 'access-control-allow-origin': '*' } : {}, body: answer(out) });
    });
    await p.goto('file://' + path.join(ROOT, 'handoff.html'));
    await p.waitForSelector('[data-act=newopen][data-t=cur]');
    await p.click('[data-act=newopen][data-t=cur]');
    await p.click('[data-form="new_cur"] details summary');
    await p.fill('[data-form="new_cur"] .hoPaste', '病歷原文：測試甲 66M 90000001 BPH s/p TURP');
    await p.click('[data-form="new_cur"] [data-act=hoai]');
    return { p, errs, posts };
  }
  {
    const { p, errs, posts } = await handoffPage(true);
    await p.waitForSelector('.haiX [data-use]', { timeout: 5000 });
    ok(posts.length === 2 && /連線測試/.test(posts[0].obj.user_ques) && /BPH s\/p TURP/.test(posts[1].obj.user_ques), '先送無害的連線測試，通了才送病歷');
    await p.click('.haiX [data-use]');
    await p.waitForTimeout(300);
    const form = await p.evaluate(() => [...document.querySelectorAll('[data-form="new_cur"] textarea, [data-form="new_cur"] input')].map(e => e.value).join('|'));
    ok(/90000001/.test(form) && /HTN/.test(form) && /# BPH/.test(form) && /keep/.test(form), '回覆拆到交班單各欄: ' + form.slice(0, 200));
    ok(await p.evaluate(() => localStorage.getItem('hai:direct')) === 'ok', '記住這個網站連得到');
    ok(!errs.length, '交班網站沒有錯誤: ' + errs.join('; '));
    await p.close();
  }
  {
    const { p, errs, posts } = await handoffPage(false);
    await p.waitForSelector('.haiX [data-relay]', { timeout: 8000 });
    const txt = await p.locator('.haiX').innerText();
    ok(/開院內 AI 分頁自動跑/.test(txt) && /複製 prompt/.test(txt) && /連不到院內 AI/.test(txt), '連不到時改成「開院內 AI 分頁自動跑」，複製 prompt 收在其他方法');
    ok(posts.every(j => !/BPH/.test(j.obj.user_ques)), '連不到時病歷沒有送出');
    ok(await p.locator('.haiX textarea[data-p]').inputValue().then(v => /BPH s\/p TURP/.test(v) && /【Plan】/.test(v)), 'prompt 含範本和內容');
    ok(await p.evaluate(() => localStorage.getItem('hai:direct')) === 'blocked', '記住連不到，下次直接用複製');
    ok(!errs.length, '交班網站（連不到）沒有錯誤: ' + errs.join('; '));
    await p.close();
  }

  // 2b) 不用複製貼上：交班網站（github.io）→ 院內 AI 分頁跑 → 結果自動回來；院內 AI 結果 → 直接加進交班網站
  {
    const ctx = await b.newContext(), errs = [], posts = [], rows = [];
    await ctx.addInitScript(c => { try { sessionStorage.setItem('hai:cfg', c); if (/github\.io/.test(location.host)) localStorage.setItem('hai:direct', 'blocked'); } catch (e) {} }, JSON.stringify(cfg));
    await ctx.route('**/auth.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: AUTH_STUB }));
    await ctx.route('https://ttimcom-hue.github.io/Uro-OR/**', r => { const f = path.join(ROOT, decodeURIComponent(new URL(r.request().url()).pathname.replace(/^\/Uro-OR\//, ''))); fs.existsSync(f) ? r.fulfill({ path: f }) : r.fulfill({ status: 404, body: '' }); });
    await ctx.route('https://hai-test.local/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: src(new URL(r.request().url()).pathname.slice(1)) }));
    await ctx.route('https://script.google.com/**', r => {
      const pd = r.request().postData() || ''; if (/"op":"row"/.test(pd)) rows.push(JSON.parse(pd).row);
      r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, value: /"op":"lookup"/.test(pd) ? { prev: [], cancer: null } : { doc: HANDOFF_DOC, me: { who: '測試' } } }) });
    });
    const two = '【床號／姓名／病歷號】\n12/30\n測試甲 66M\n90000001\n【Past history】\nHTN\n【Present illness】\n# BPH\n【Drain】\n\n【Treatment】\n12/31 TURP\n【Exam, lab】\nCr 1.0\n【Plan】\nkeep';
    await ctx.route('https://intraportal.chimei.org.tw/**', r => {
      if (!/Controller\.ashx/.test(r.request().url())) return r.fulfill({ status: 200, contentType: 'text/html', body: AI_PAGE_HTML });
      const j = JSON.parse(r.request().postData()); posts.push(j);
      r.fulfill({ status: 200, contentType: 'application/json', body: answer(/22$/.test(j.obj.user_ques) ? '22' : two.replace('90000001', '9000000' + posts.length)) });
    });
    ctx.on('page', pg => { pg.on('pageerror', e => errs.push(pg.url().slice(0, 40) + ' ' + e.message)); pg.on('dialog', d => d.accept()); });
    const bm = async pg => { await pg.waitForLoadState(); await pg.evaluate(async c => { window.__haiBase = 'https://hai-test.local/'; (0, eval)(c); await new Promise(r => setTimeout(r, 300)); }, src('hai-bookmarklet.js')); };
    // (a) 交班網站 → 院內 AI 分頁 → 回來
    const p = await ctx.newPage();
    await p.goto('https://ttimcom-hue.github.io/Uro-OR/handoff.html');
    await p.waitForSelector('[data-act=newopen][data-t=cur]');
    await p.click('[data-act=newopen][data-t=cur]');
    await p.click('[data-form="new_cur"] details summary');
    await p.fill('[data-form="new_cur"] .hoPaste', '病歷原文：測試甲 66M BPH');
    await p.click('[data-form="new_cur"] [data-act=hoai]');
    await p.waitForSelector('.haiX [data-relay]');
    const [ai] = await Promise.all([ctx.waitForEvent('page'), p.click('.haiX [data-relay]')]);
    await bm(ai);
    await p.waitForSelector('.haiX [data-use]', { timeout: 8000 });
    ok(posts.length === 1 && /測試甲 66M BPH/.test(posts[0].obj.user_ques) && /【Plan】/.test(posts[0].obj.user_ques), '院內 AI 分頁收到交班網站送來的內容、自動跑（用 7 欄範本）');
    ok(/已自動送回/.test(await ai.locator('#hai-root').locator('.p').innerText()), '院內 AI 分頁顯示已送回');
    await p.click('.haiX [data-use]'); await p.waitForTimeout(300);
    const form = await p.evaluate(() => [...document.querySelectorAll('[data-form="new_cur"] textarea, [data-form="new_cur"] input')].map(e => e.value).join('|'));
    ok(/90000001/.test(form) && /# BPH/.test(form) && /keep/.test(form), '結果自動回到交班網站並拆到各欄');
    // (b) 院內 AI 書籤自己跑 2 位 → ➡ 直接加進交班網站
    const a2 = await ctx.newPage();
    await a2.goto('https://intraportal.chimei.org.tw/aoaigenir/');
    await bm(a2);
    const sh = s => a2.locator('#hai-root').locator(s);
    await sh('[data-a=tpl][data-t=handoff7]').click();
    await sh('textarea[data-f=text]').fill('甲的病歷\n===\n乙的病歷');
    await sh('[data-a=go]').click();
    await a2.waitForSelector('#hai-root >> [data-a=toho]', { timeout: 8000 });
    const [ho] = await Promise.all([ctx.waitForEvent('page'), sh('[data-a=toho]').click()]);
    await ho.waitForSelector('#haiIn [data-hai=up]', { timeout: 8000 });
    ok(/收到院內 AI 送來的 2 位/.test(await ho.locator('#haiIn').innerText()), '交班網站收到院內 AI 送來的 2 位');
    await ho.waitForSelector('[data-act=newopen]', { timeout: 8000 });   // 等交班單讀完，沒讀完按了只會跳提示
    await ho.click('#haiIn [data-hai=up]');
    for (let i = 0; i < 80 && (rows.length < 2 || await ho.locator('#haiIn').count()); i++) await ho.waitForTimeout(100);
    ok(rows.length === 2 && rows.every(r => r.op === 'add' && r.tab === 'up') && /90000003/.test(JSON.stringify(rows)), '按一下就加進即將入院（2 位）');
    ok(!(await ho.locator('#haiIn').count()), '加完提示消失');
    ok(!errs.length, '不用複製貼上流程沒有錯誤: ' + errs.join('; '));
    await ctx.close();
  }

  // 3) 院內小工具頁：載入、設定區、AHK 檔案清單
  {
    const p = await b.newPage(), errs = [];
    p.on('pageerror', e => errs.push(e.message));
    await p.route('**/auth.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: AUTH_STUB }));
    await p.route('https://**/*', r => r.abort());
    await p.goto('file://' + path.join(ROOT, 'aplus.html'));
    ok(/^javascript:/.test(await p.getAttribute('#haiLoader', 'href')), '書籤網址');
    const lsrc = decodeURIComponent((await p.getAttribute('#haiLoader', 'href')).slice(11));
    ok(/hai-bookmarklet\.js/.test(lsrc) && /__haiBM/.test(lsrc), '書籤載入 hai-bookmarklet.js');
    new Function(lsrc); n++; // 書籤程式語法正確
    await p.evaluate(() => { document.getElementById('haiSet').closest('details').open = true; });   // 設定區收在「在這裡直接問／設定碼」
    ok(/還沒設定/.test(await p.locator('#haiSet').innerText()), '設定區顯示還沒設定');
    await p.fill('#haiSet [data-code]', code);
    await p.click('#haiSet [data-save]');
    ok(/已設定/.test(await p.locator('#haiSet').innerText()) && !(await p.evaluate(() => localStorage.getItem('hai:cfg'))), '貼設定碼，預設只存這個分頁');
    ok((await p.locator('#haiTpl option').count()) === H.TEMPLATES.length, '範本選單');
    // 一鍵開啟院內 AI（沒登入）：還沒存就打開貼網址框；存了只放這個分頁（sessionStorage），不放 localStorage
    await p.click('#haiOpen');
    ok(await p.evaluate(() => document.getElementById('haiPageBox').open), '還沒存網址：按了打開貼網址框');
    await p.fill('#haiPage', 'https://evil.com/aoaigenir/'); await p.click('#haiPageSave');
    ok(/✘/.test(await p.locator('#haiOpenMsg').innerText()) && !(await p.evaluate(() => sessionStorage.getItem('hai:page'))), '院外網址不存');
    const PGU = 'https://intraportal.chimei.org.tw/aoaigenir/index.html?ihospital=10&iuser=X00000&CC=fakeCC';
    await p.fill('#haiPage', PGU); await p.click('#haiPageSave'); await p.waitForTimeout(100);
    ok((await p.evaluate(() => sessionStorage.getItem('hai:page'))) === PGU && !(await p.evaluate(() => localStorage.getItem('hai:page'))) && (await p.getAttribute('#haiOpenBm', 'href')) === PGU, '沒登入只存這個分頁、書籤連結帶自己的網址');
    const it = await p.locator('#haiOpenMsg').innerText();
    ok(/X0••••/.test(it) && !/X00000|fakeCC/.test(it) && /關掉這個分頁/.test(it), '只顯示代號前兩碼');
    await p.evaluate(() => { window.__op = []; window.open = (u, t) => { window.__op.push(u); return null; }; });
    await p.click('#haiOpen');
    ok((await p.evaluate(() => window.__op))[0] === PGU, '按一下打開自己的院內 AI 網址');
    await p.evaluate(() => { document.getElementById('haiPageBox').open = true; });
    await p.click('#haiPageClear'); await p.waitForTimeout(100);
    ok(!(await p.evaluate(() => sessionStorage.getItem('hai:page'))) && !(await p.isVisible('#haiOpenBm')), '清除');
    // 登入後：存到帳號（AUTH.mine），本機什麼都不留；登出就清掉
    await p.evaluate(() => { window.__cloud = {}; window.__in = true; Object.assign(window.AUTH, { signedIn: () => window.__in, mine: async set => { if (set) Object.keys(set).forEach(k => { if (set[k]) window.__cloud[k] = set[k]; else delete window.__cloud[k]; }); return Object.assign({}, window.__cloud); } }); });
    await p.fill('#haiPage', PGU); await p.click('#haiPageSave'); await p.waitForTimeout(100);
    ok((await p.evaluate(() => window.__cloud.hai)) === PGU && (await p.evaluate(() => JSON.stringify(localStorage) + JSON.stringify(sessionStorage))).indexOf('fakeCC') < 0, '登入後存到帳號，這台電腦不留網址');
    ok(/跟著你的帳號/.test(await p.locator('#haiOpenMsg').innerText()), '顯示跟著帳號');
    await p.evaluate(() => { window.__in = false; window.dispatchEvent(new CustomEvent('auth:change')); }); await p.waitForTimeout(100);
    ok(!(await p.evaluate(() => HAI.page())) && !(await p.isVisible('#haiOpenBm')), '登出後這個分頁也不留網址');
    await p.evaluate(() => { window.__in = true; window.dispatchEvent(new CustomEvent('auth:change')); }); await p.waitForTimeout(100);
    ok((await p.evaluate(() => HAI.page())) === PGU, '換電腦／重新登入讀回帳號裡的網址');
    ok(!errs.length, '院內小工具頁沒有錯誤: ' + errs.join('; '));
    await p.close();
  }
  await b.close();
  console.log('✔ hai-test ' + n + ' 項通過');
})().catch(e => { console.error(e); process.exit(1); });
