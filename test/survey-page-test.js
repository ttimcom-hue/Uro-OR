// 測試調查結果頁（survey.html）：假的伺服器回應，檢查顯示、跳脫、錯誤訊息。用法：node test/survey-page-test.js
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('略過：沒裝 playwright'); process.exit(0); }
const fs = require('fs'), path = require('path'), assert = require('assert');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 375, height: 720 }, colorScheme: process.env.DARK ? 'dark' : 'light' }), errs = []; p.on('pageerror', e => errs.push(e.message));
  let res = { ok: true, value: '📊 便當要哪一種？\n葷 2：王小明、李大華\n素 1：<img src=x onerror=alert(1)>\n\n還沒回覆 1：陳外外' }, last = '';
  await p.route('**/*', r => { const u = r.request().url(); if (/survey\.html/.test(u)) return r.fulfill({ contentType: 'text/html', body: fs.readFileSync(path.join(__dirname, '..', 'survey.html')) }); if (/script\.google/.test(u)) { last = u; return res ? r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(res) }) : r.abort(); } return r.fulfill({ status: 404 }); });
  await p.goto('https://x.test/survey.html?k=' + encodeURIComponent('e:a@2027-01-02') + '&s=abc'); await p.waitForFunction(() => /更新時間/.test(document.getElementById('m').textContent));
  assert.ok(last.includes('k=e%3Aa%402027-01-02&s=abc')); assert.strictEqual(await p.textContent('h1'), '📊 便當要哪一種？'); assert.strictEqual(await p.locator('#r div').count(), 3); assert.strictEqual(await p.locator('#r img').count(), 0);
  assert.ok(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth)); if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT, scale: 'css' });
  res = null; await p.click('#u'); await p.waitForFunction(() => /讀不到/.test(document.getElementById('m').textContent)); assert.strictEqual(await p.locator('#r div').count(), 3, '讀不到時留著上次的結果');
  res = { ok: false, err: '這個連結已經失效，請在 LINE 重新叫出調查卡' }; await p.reload(); await p.waitForFunction(() => /失效/.test(document.getElementById('r').textContent));
  assert.deepStrictEqual(errs, []); await b.close(); console.log('✓ 通過');
})().catch(e => { console.error(e); process.exit(1); });
