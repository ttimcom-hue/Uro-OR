// 錄音轉筆記（gemini-notes.html，大家用自己的 Gemini 金鑰）整頁測試。Google 的回應是假的，不連網；要 Playwright（沒有就略過）。用法：node test/gemini-notes-test.js
const fs = require('fs'), path = require('path'), http = require('http'), assert = require('assert');
let chromium; try { chromium = require('playwright').chromium } catch (e) { try { chromium = require('/opt/node22/lib/node_modules/playwright').chromium } catch (x) { console.log('略過：沒有 Playwright'); process.exit(0) } }
const G = 'https://generativelanguage.googleapis.com/';
(async () => {
  const srv = http.createServer((q, r) => { r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); r.end(/gemini-notes/.test(q.url) ? fs.readFileSync(path.join(__dirname, '..', 'gemini-notes.html')) : ''); });
  await new Promise(r => srv.listen(0, r)); const U = 'http://localhost:' + srv.address().port + '/gemini-notes.html';
  const b = await chromium.launch({ env: Object.assign({}, process.env, { LC_ALL: 'C.UTF-8' }) }), ctx = await b.newContext({ acceptDownloads: true }), p = await ctx.newPage(), errs = [], log = [], other = []; p.on('pageerror', e => errs.push(e.message));
  let n = 0, mode = ''; const seen = []; const C = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*', 'access-control-expose-headers': 'X-Goog-Upload-URL' };
  await ctx.route(u => !u.href.startsWith(U.replace('gemini-notes.html', '')) && !u.href.startsWith('blob:'), async r => {
    const q = r.request(), u = q.url(), J = (o, s) => r.fulfill({ status: s || 200, headers: C, contentType: 'application/json', body: JSON.stringify(o) }); if (!u.startsWith(G)) { other.push(u); return r.abort(); }
    if (q.method() === 'OPTIONS') return r.fulfill({ status: 200, headers: C }); log.push(q.method() + ' ' + u.slice(G.length).split('?')[0]);
    if (q.headers()['x-goog-upload-command'] === 'start') { assert.strictEqual(q.headers()['x-goog-api-key'], 'K1'); return r.fulfill({ status: 200, headers: Object.assign({ 'X-Goog-Upload-URL': G + 'upload/v1beta/files?upload_id=' + (++n) }, C), body: '' }); }
    if (/upload_id/.test(u)) return J({ file: { name: 'files/f' + n, uri: G + 'v1beta/files/f' + n, mimeType: n === 1 ? 'application/pdf' : 'audio/mpeg', state: 'ACTIVE' } });
    if (q.method() === 'DELETE') return J({});
    if (mode === 'bad') return J({ error: { code: 400, message: 'API key not valid. Please pass a valid API key.' } }, 400);
    if (/gemini-3-flash-preview/.test(u)) return J({ error: { message: 'not found' } }, 404);   // 第一個模型用不了要換下一個
    const body = JSON.parse(q.postData()), t = body.contents[0].parts, ask = t[t.length - 1].text, say = (x, f) => J({ candidates: [{ finishReason: f || 'STOP', content: { parts: [{ thought: true, text: '想' }, { text: x }] } }] });
    if (mode === 'video') {
      seen.push({ meta: t[0].video_metadata, res: body.generationConfig.mediaResolution, ask: ask });
      if (/只看畫面/.test(ask)) return say('投影片甲：PSA density 0.15');
      return /轉成逐字稿/.test(ask) ? say('[00:00:10] 影片開場') : say('# 影片課程');
    }
    if (/轉成逐字稿/.test(ask)) return /接著寫/.test(ask) ? say('[00:01:00] 重複的\n[00:02:00] 第二段假內容') : say('[00:00:10] 開場\n[00:01:00] 第一段假內容', 'MAX_TOKENS');
    assert.ok(/第二段假內容/.test(ask) && !/重複的/.test(ask) && /加測驗題/.test(ask) && t.length === 2, '筆記拿到完整逐字稿、使用者要求、投影片');
    return say('# 假課程\n\n## 重點\n- **粗體** <img src=x onerror=window.__x=1>\n  - 第二層\n- 另一點\n\n| 甲 | 乙 |\n|---|---|\n| 1 | <script>window.__x=2</script> |');
  });
  await p.goto(U); await p.click('#go'); await p.waitForSelector('text=先貼上 Gemini 金鑰'); await p.fill('#k', 'K1'); await p.fill('#want', '加測驗題');
  await p.setInputFiles('#a', { name: '課.mp3', mimeType: 'audio/mpeg', buffer: Buffer.from('fake') }); await p.setInputFiles('#s', { name: 's.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF') });
  await p.click('#go'); await p.waitForSelector('text=✓ 完成'); await p.waitForSelector('#out h1');
  assert.strictEqual(await p.evaluate(() => window.__x), undefined, 'AI 回的內容不會變成程式'); assert.strictEqual(await p.locator('#out ul ul li').count(), 1); assert.strictEqual(await p.locator('#out table tr').count(), 2);
  await p.waitForTimeout(200); assert.strictEqual(log.filter(x => /^DELETE/.test(x)).length, 1, '錄音做完就從 Google 暫存區刪掉'); assert.strictEqual(await p.evaluate(() => localStorage.getItem('gnotes:key')), null, '沒勾就不記金鑰');
  const [d] = await Promise.all([p.waitForEvent('download'), p.click('[data-d=doc]')]); assert.strictEqual(d.suggestedFilename(), '假課程.doc');
  if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/gnotes.png', fullPage: true });
  await p.check('#rem'); await p.reload(); assert.strictEqual(await p.inputValue('#k'), 'K1'); await p.waitForSelector('#out h1'); console.log('✓ 錄音轉筆記：上傳、長錄音接續、換模型、筆記、下載；AI 內容不會執行，金鑰預設不記');
  mode = 'video'; await p.setInputFiles('#a', { name: '課.mp4', mimeType: 'video/mp4', buffer: Buffer.from('fake') }); await p.setInputFiles('#s', []);
  await p.click('#go'); await p.waitForSelector('text=影片課程'); await p.waitForSelector('text=✓ 完成');
  assert.deepStrictEqual(seen.map(x => x.meta && x.meta.fps), [0.1, 0.2, undefined], '逐字稿幾乎不看畫面，另外 5 秒看一格抄投影片');
  assert.strictEqual(seen[1].res, 'MEDIA_RESOLUTION_HIGH'); assert.ok(/投影片甲/.test(seen[2].ask) && /影片畫面上的投影片/.test(seen[2].ask), '筆記拿到畫面上的投影片'); console.log('✓ 影片：畫面上的投影片一起整理');
  mode = 'bad'; await p.click('#re'); await p.waitForSelector('text=金鑰不對'); assert.deepStrictEqual(other, [], '只連 Google'); assert.deepStrictEqual(errs, []); console.log('✓ 金鑰錯誤會說清楚；只連 Google Gemini');
  await b.close(); srv.close();
})().catch(e => { console.error(e); process.exit(1); });
