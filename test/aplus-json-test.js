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
    const D = window.D = { info: '', loads: 0, asks: 0, li: '', bad: 0, where: '' };
    const pop = t => { const d = document.createElement('div'); d.className = 'swal2-popup swal2-show'; d.innerHTML = '<div class=swal2-title></div><button class=swal2-confirm>x</button>'; d.firstChild.textContent = t; d.lastChild.onclick = () => d.remove(); document.body.appendChild(d); };
    const E = 'SyntaxError: Unexpected end of JSON input', hit = w => D.where === w && D.bad > 0 && D.bad--;
    let mrn = '';
    window.jQuery = s => ({ length: 1, val(v) { if (/病歷號/.test(s)) mrn = v; return this; }, text: () => /基本資料/.test(s) ? D.info : D.li, empty() { if (/基本資料/.test(s)) D.info = ''; return this; }, last() { return this; }, dialog() {},
      trigger(e) { if (e === 'keyup') { D.loads++; if (hit('load')) { window.m_ipatient = mrn; pop(E); } else { window.m_ipatient = mrn; D.info = mrn; } } if (e === 'click') { D.asks++; D.li = ''; if (hit('ask')) D.li = 'Error: ' + E; else window.m_ai_assistant = '【Plan】ok'; } return this; } });
    window.jQuery.active = 0; window.S_處理AOAI資料_1 = () => {};
  });
  await p.evaluate(fs.readFileSync(path.join(__dirname, '../aplus-ext/page.js'), 'utf8'));
  const run = (where, bad) => p.evaluate(([where, bad]) => new Promise(ok => { Object.assign(D, { where, bad, info: '', loads: 0, asks: 0, li: '' }); window.m_ipatient = '';
    const id = Math.random(), h = e => { if (e.data.src === 'hox-p' && e.data.id === id && e.data.done) { window.removeEventListener('message', h); ok({ text: e.data.text, err: e.data.err, loads: D.loads, asks: D.asks }); } };
    window.addEventListener('message', h); window.postMessage({ src: 'hox-c', id, cmd: 'run', mrn: '10000001', q: 'q' }, '*'); }), [where, bad]);
  let r = await run('ask', 1); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r)); assert.strictEqual(r.asks, 2); assert.strictEqual(r.loads, 2, '重試時病人資料從頭載入');
  r = await run('load', 1); assert.strictEqual(r.text, '【Plan】ok', JSON.stringify(r));
  r = await run('load', 9); assert.ok(/A\+ 傳回的資料不完整/.test(r.err) && !/JSON/.test(r.err), r.err); assert.strictEqual(r.loads, 2, '只重試一次');
  await b.close();
  // 這個訊息不能被面板當成「讀不到＝已出院」（會自動搬到出院名單）
  assert.ok(/x\.step === '載入病人資料' && !\/A\\\+ 傳回的資料不完整\/\.test\(x\.err\)/.test(fs.readFileSync(path.join(__dirname, '../aplus-ext/content.js'), 'utf8')));
  console.log('A+ 回應不完整（頁面）測試通過');
})().catch(e => { console.error(e); process.exit(1); });
