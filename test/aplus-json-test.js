// A+ 交班小幫手：回應是空的／傳一半斷掉（Unexpected end of JSON input）時的重試。只用假資料。
// 用法：node test/aplus-json-test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const H = require('../aplus-ext/core.js');
(async () => {
  let n, replies; global.fetch = async () => { const t = replies[Math.min(n++, replies.length - 1)]; if (t instanceof Error) throw t; return { text: async () => t }; };
  const go = (body, r) => { n = 0; replies = r; return H.gsFetch('x', body, 0); }, OK = '{"ok":true,"value":1}';
  assert.strictEqual((await go({ action: 'ho', op: 'load' }, ['', OK])).value, 1); assert.strictEqual(n, 2, '讀取：再試一次');
  let v = await go({ action: 'ho', op: 'load' }, ['', '{"ok"']); assert.ok(v.broken && /不完整/.test(v.err) && !/JSON/.test(v.err)); assert.strictEqual(n, 2);
  v = await go({ action: 'ho', op: 'row' }, ['', OK]); assert.ok(v.broken && /可能已經寫入/.test(v.err)); assert.strictEqual(n, 1, '寫入不重送');
  v = await go({ action: 'ho', op: 'load' }, ['<html>錯誤</html>', OK]); assert.strictEqual(v.ok, true);
  v = await go({ action: 'ho', op: 'load' }, [new Error('斷線')]); assert.ok(/連不到 Apps Script：斷線/.test(v.err));
  v = await go({ action: 'ho', op: 'row' }, ['{"ok":false,"err":"conflict"}']); assert.strictEqual(v.err, 'conflict');
  assert.ok(!/r\.json\(\)/.test(fs.readFileSync(path.join(__dirname, '../aplus-ext/bookmarklet.js'), 'utf8')), '書籤版也走 gsFetch');
  console.log('A+ 回應不完整（連線）測試通過');
  let pw; try { pw = require('playwright'); } catch (e) { return console.log('（沒有 playwright，略過頁面測試）'); }
  const b = await pw.chromium.launch(), p = await b.newPage();
  await p.route('http://a.test/**', r => r.fulfill({ contentType: 'text/html; charset=utf-8', body: '<div id=bd></div>' })); await p.goto('http://a.test/');
  // 假的 A+ 頁面：小型 jQuery 替身；前 window.bad 次在 where 這一步跳 SyntaxError
  await p.evaluate(() => {
    const D = window.D = { info: '', loads: 0, asks: 0, li: '', bad: 0, where: '', how: 'swal', shown: [] };
    window.alert = m => { D.shown.push(String(m)); };   // 頁面原本的 alert（替身：記下有沒有真的跳出來）
    window.__origAlert = window.alert;
    const pop = t => { if (D.how === 'alert') return window.alert(t); const d = document.createElement('div'); d.className = 'swal2-popup swal2-show'; d.innerHTML = '<div class=swal2-title></div><button class=swal2-confirm>x</button>'; d.firstChild.textContent = t; d.lastChild.onclick = () => d.remove(); document.body.appendChild(d); };
    const E = 'SyntaxError: Unexpected end of JSON input', hit = w => D.where === w && D.bad > 0 && D.bad--;
    let mrn = '';
    window.jQuery = s => ({ length: 1, val(v) { if (/病歷號/.test(s)) mrn = v; return this; }, text: () => /基本資料/.test(s) ? D.info : D.li, empty() { if (/基本資料/.test(s)) D.info = ''; return this; }, last() { return this; }, dialog() {},
      trigger(e) { if (e === 'keyup') { D.loads++; if (mrn === D.wrong) { window.m_ipatient = mrn; const o = document.createElement('div'); o.className = 'blockUI blockOverlay'; document.body.appendChild(o); window.alert(E); } else if (hit('load')) { window.m_ipatient = mrn; pop(E); } else { window.m_ipatient = mrn; D.info = mrn; } } if (e === 'click') { D.asks++; D.li = ''; if (hit('mix')) { window.m_ipatient = '10000099'; window.m_ai_assistant = '【Plan】別的病人'; } else if (hit('ask')) { if (D.how === 'alert') window.alert(E); else D.li = 'Error: ' + E; } else window.m_ai_assistant = '【Plan】ok'; } return this; } });
    window.jQuery.active = 0; window.S_處理AOAI資料_1 = () => {};
  });
  await p.evaluate(fs.readFileSync(path.join(__dirname, '../aplus-ext/page.js'), 'utf8'));
  const run = (where, bad, how = 'swal', mrn = '10000001') => p.evaluate(([where, bad, how, mrn]) => new Promise(ok => { Object.assign(D, { where, bad, how, info: '', loads: 0, asks: 0, li: '', shown: [] }); window.m_ipatient = '';
    const id = Math.random(), h = e => { if (e.data.src === 'hox-p' && e.data.id === id && e.data.done) { window.removeEventListener('message', h); ok({ text: e.data.text, err: e.data.err, loads: D.loads, asks: D.asks, shown: D.shown, restored: window.alert === window.__origAlert }); } };
    window.addEventListener('message', h); window.postMessage({ src: 'hox-c', id, cmd: 'run', mrn, q: 'q' }, '*'); }), [where, bad, how, mrn]);
  let r = await run('ask', 1); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r)); assert.strictEqual(r.asks, 2); assert.strictEqual(r.loads, 2, '重試時病人資料從頭載入');
  r = await run('load', 1); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r));
  r = await run('load', 9); assert.ok(/A\+ 讀不到病歷號 10000001/.test(r.err) && !/JSON/.test(r.err), r.err); assert.strictEqual(r.loads, 2, '只重試一次');
  // 頁面改用瀏覽器原生 alert 跳同一個錯誤（實際遇到的情況）：攔下來、不跳視窗、照樣重試
  r = await run('ask', 1, 'alert'); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r)); assert.strictEqual(r.asks, 2); assert.deepStrictEqual(r.shown, [], '資料不完整的 alert 不跳出來'); assert.ok(r.restored, '跑完還原 alert');
  r = await run('load', 1, 'alert'); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r)); assert.deepStrictEqual(r.shown, []);
  r = await run('load', 9, 'alert'); assert.ok(/A\+ 讀不到病歷號 10000001/.test(r.err) && !/JSON/.test(r.err), r.err); assert.strictEqual(r.loads, 2, '只重試一次'); assert.ok(r.restored);
  r = await run('ask', 9, 'alert'); assert.ok(/A\+ 傳回的資料不完整/.test(r.err), r.err); assert.strictEqual(r.asks, 2); assert.ok(r.restored);
  // 晚到的回覆（畫面已換成別的病人）不採用，重新問這位
  r = await run('mix', 1); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r)); assert.strictEqual(r.asks, 2);
  // 中間一位病歷號打錯：A+ 跳原生 alert、還留下灰幕。這位重試一次就停（標出病歷號），後面的病人照常完成
  await p.evaluate(() => { D.wrong = '99999999'; });
  const t0 = Date.now();
  r = await run('', 0, 'alert', '10000001'); assert.strictEqual(r.text, '【Plan】ok');
  r = await run('', 0, 'alert', '99999999'); assert.ok(/A\+ 讀不到病歷號 99999999/.test(r.err), r.err); assert.strictEqual(r.loads, 2, '只重試一次'); assert.deepStrictEqual(r.shown, []); assert.ok(r.restored);
  r = await run('', 0, 'alert', '10000002'); assert.strictEqual(r.text, '【Plan】ok', '後面的病人照常：' + JSON.stringify(r));
  assert.ok(Date.now() - t0 < 40000, '不拖住整批：' + (Date.now() - t0) + 'ms');
  assert.strictEqual(await p.evaluate(() => document.querySelectorAll('.blockUI').length), 0, '殘留的灰幕收掉');
  await p.evaluate(() => { D.wrong = ''; });
  // 其他 alert 照原樣跳；沒在跑的時候也不攔
  const other = await p.evaluate(() => new Promise(ok => { D.shown = []; const S0 = window.S_處理AOAI資料_1; window.S_處理AOAI資料_1 = () => { window.alert('請先選病人'); };
    const id = Math.random(), h = e => { if (e.data.src === 'hox-p' && e.data.id === id && e.data.done) { window.removeEventListener('message', h); window.S_處理AOAI資料_1 = S0; window.alert('沒在跑：Unexpected end of JSON input'); ok({ shown: D.shown, restored: window.alert === window.__origAlert }); } };
    Object.assign(D, { where: '', bad: 0, how: 'swal', info: '', loads: 0, asks: 0, li: '' }); window.m_ipatient = '';
    window.addEventListener('message', h); window.postMessage({ src: 'hox-c', id, cmd: 'run', mrn: '10000001', q: 'q' }, '*'); }));
  assert.deepStrictEqual(other.shown, ['請先選病人', '沒在跑：Unexpected end of JSON input'], JSON.stringify(other)); assert.ok(other.restored);
  // A+ 換病人時開 mis2400: 連結（叫 HIS 程式跟著換人）：外掛跑的時候擋掉（不跳 Windows 視窗），跑完還原
  await p.evaluate(() => { const wo = window.open; window.__opened = []; window.open = u => { window.__opened.push(String(u)); return null; }; void wo;
    window.__misProbe = () => { const r = { nav: [], click: [], frame: '', opened: [], gone: 0 };
      const nv = e => { r.nav.push(e.defaultPrevented); e.preventDefault(); }; navigation.addEventListener('navigate', nv);
      const ck = e => { r.click.push(e.defaultPrevented); e.preventDefault(); }; window.addEventListener('click', ck);
      window.__opened = []; window.open('mis2400:1'); window.open('http://x.test/'); r.opened = window.__opened.slice();
      location.href = 'mis2400:abc';
      const a = document.createElement('a'); a.href = 'mis2400:p'; document.body.appendChild(a); a.click(); a.remove();
      const f = document.createElement('iframe'); f.src = 'mis2400:f'; r.frame = f.getAttribute('src') || '';
      navigation.removeEventListener('navigate', nv); window.removeEventListener('click', ck); return r; }; });
  const during = await p.evaluate(() => new Promise(ok => { let got = null; const S0 = window.S_處理AOAI資料_1;
    window.S_處理AOAI資料_1 = () => { got = window.__misProbe(); const d = document.createElement('div'); d.innerHTML = '<iframe class=mf src="mis2400:h"></iframe>'; document.body.appendChild(d); };
    const id = Math.random(), h = e => { if (e.data.src === 'hox-p' && e.data.id === id && e.data.done) { window.removeEventListener('message', h); window.S_處理AOAI資料_1 = S0; got.gone = document.querySelectorAll('iframe.mf').length; ok(got); } };
    Object.assign(D, { where: '', bad: 0, how: 'swal', info: '', loads: 0, asks: 0, li: '' }); window.m_ipatient = '';
    window.addEventListener('message', h); window.postMessage({ src: 'hox-c', id, cmd: 'run', mrn: '10000001', q: 'q' }, '*'); }));
  assert.deepStrictEqual(during, { nav: [true], click: [true], frame: '', opened: ['http://x.test/'], gone: 0 }, '跑的時候擋 mis2400：' + JSON.stringify(during));
  const after = await p.evaluate(() => window.__misProbe());
  assert.deepStrictEqual(after, { nav: [false], click: [false], frame: 'mis2400:f', opened: ['mis2400:1', 'http://x.test/'], gone: 0 }, '跑完還原，手動用 A+ 不受影響：' + JSON.stringify(after));
  await b.close();
  // 這個訊息不能被面板當成「讀不到＝已出院」（會自動搬到出院名單）
  { const src = fs.readFileSync(path.join(__dirname, '../aplus-ext/content.js'), 'utf8');
    assert.ok(/const broken = \/A\\\+ 傳回的資料不完整\|A\\\+ 讀不到病歷號\|/.test(src) && /knownOf\(r\.mrn\) && !broken\) x\.gone = true/.test(src)); }
  console.log('A+ 回應不完整（頁面）測試通過');
})().catch(e => { console.error(e); process.exit(1); });
