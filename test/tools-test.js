// Uro 工具箱「各院一起做的」（tools/*.txt）：外院 PR 只改這裡時自動合併，所以檢查要擋得住。只用假資料。
// 檢查規則 .github/tools-list.js、自動合併 .github/workflows/tools-automerge.yml、open.html／open-run.html 的顯示與隔離框。用法：node test/tools-test.js
const assert = require('assert'), fs = require('fs'), path = require('path'), http = require('http');
const ROOT = path.join(__dirname, '..'), rd = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const T = require('../.github/tools-list.js');
const B = s => Buffer.from(s, 'utf8'), ok = (n, s) => T.check(n, B(s)).bad;
const good = '<!DOCTYPE html><html><head><title>BMI 計算</title><meta name="description" content="身高體重算 BMI"><meta name="author" content="某醫院・泌尿科"></head><body>hi</body></html>';

// 1. 現在 tools/ 裡的檔案都要合格；list.json 是陣列（外院 PR 不會改它，所以不比對內容）
const r = T.build(path.join(ROOT, 'tools')); assert.deepStrictEqual(r.err, [], r.err.join('\n'));
assert.ok(Array.isArray(JSON.parse(rd('tools/list.json'))), 'tools/list.json 要是陣列');

// 2. 內容檢查
assert.deepStrictEqual(ok('bmi-calc.txt', good), []);
assert.deepStrictEqual(T.check('bmi-calc.txt', B(good)).item, { id: 'bmi-calc', t: 'BMI 計算', d: '身高體重算 BMI', by: '某醫院・泌尿科' });
for (const n of ['BMI.txt', 'a.html', 'x.svg', '_x.txt', '.x.txt', '-x.txt', 'a/b.txt', 'list.json', 'a'.repeat(41) + '.txt']) assert.ok(ok(n, good).length, n + ' 檔名不能過');
assert.ok(ok('a.txt', '---\npermalink: /evil.html\n---\n' + good).length, 'Jekyll 開頭要擋（會變成同網域的 .html）');
assert.ok(ok('a.txt', '\uFEFF---\n' + good).length && ok('a.txt', ' ' + good).length, '第一個字一定是 <');
assert.ok(ok('a.txt', '<html><body>沒有標題</body></html>').length, '要有 title');
assert.ok(ok('a.txt', good + 'x'.repeat(300 * 1024)).length, '太大');
assert.ok(T.check('a.txt', Buffer.concat([B(good), Buffer.from([0xff, 0xfe])])).bad.length, '要 UTF-8');
// 假的身分證字號（執行時才算出檢查碼，repo 裡不留）
const L = 'ABCDEFGHJKLMNPQRSTUVXYWZIO', mk = b => { const n = L.indexOf(b[0]) + 10, d = [Math.floor(n / 10), n % 10, ...b.slice(1).split('').map(Number)], w = [1, 9, 8, 7, 6, 5, 4, 3, 2, 1]; return b + (10 - d.reduce((a, x, i) => a + x * w[i], 0) % 10) % 10 };
assert.ok(ok('a.txt', good + mk('Q12345678'.slice(0, 9))).length, '身分證字號要擋');
for (const s of ['AI' + 'za' + 'x'.repeat(35), 's' + 'k-ant-' + 'a'.repeat(30), 'gh' + 'p_' + 'a'.repeat(36), 'https://h/x?a=1&C' + 'C=abc123xyz']) assert.ok(ok('a.txt', good + s).length, '金鑰要擋：' + s.slice(0, 6));

// 3. 自動合併：跑 main 上的設定、不執行 PR 程式、範圍只有 tools/*.txt
const W = rd('.github/workflows/tools-automerge.yml');
assert.ok(/on:\s*\n\s*workflow_run:\s*\n\s*workflows: \[自動測試\]/.test(W) && /^name: 自動測試$/m.test(rd('.github/workflows/test.yml')), '要接在「自動測試」後面');
assert.ok(!/pull_request_target/.test(W), '不能用 pull_request_target');
assert.ok(W.includes("workflow_run.conclusion == 'success'") && W.includes("workflow_run.event == 'pull_request'"), '測試通過才合併');
assert.ok(W.includes("const ok = /^tools\\/[a-z0-9][a-z0-9-]{0,39}\\.txt$/;") && String(T.NAME) === '/^[a-z0-9][a-z0-9-]{0,39}\\.txt$/', '範圍要和檢查規則一致');
assert.ok(/\['added', 'modified'\]/.test(W) && /previous_filename/.test(W) && /files\.length > 10/.test(W), '不自動合併刪檔、改名、大量檔案');
assert.ok(/pull_number: pr\.number, sha,/.test(W), '用測試時的 sha 合併');
assert.ok(/s\[0\] !== 0x3c/.test(W), 'workflow 也要檢查開頭是 <');
const runs = [...W.matchAll(/run: \|\n((?: {10}.*\n)+)/g)].map(m => m[1]).join('');
assert.ok(runs && !/\$\{\{/.test(runs), 'run: 裡不能放 ${{ }}（PR 標題、分支名是外人寫的）');
assert.ok((W.match(/actions\/checkout/g) || []).length === 1 && /checkout@v4\n\s+if: steps\.m\.outputs\.merged == '1'\n\s+with:\n\s+ref: main/.test(W), '只 checkout 合併後的 main');
assert.ok(/paths: \['tools\/\*\.txt'\]/.test(rd('.github/workflows/tools-list.yml')), '本科合併時也更新清單');
// 別的自動合併不能被加進來（外院能改的只有 tools/）
for (const f of fs.readdirSync(path.join(ROOT, '.github/workflows'))) if (f !== 'tools-automerge.yml') assert.ok(!/pulls\.merge|\/merge\b.*-X PUT/.test(rd('.github/workflows/' + f)), f + ' 不能自動合併');

// 4. 網頁：清單跳脫、隔離框不加 allow-same-origin
const O = rd('open.html'), R = rd('open-run.html');
assert.ok(/fetch\('tools\/list\.json'/.test(O) && /esc\(x\.t\)/.test(O) && /esc\(x\.d\)/.test(O) && /esc\(x\.by\)/.test(O), '清單是外人寫的，要跳脫');
assert.ok(/\^g-\[a-z0-9\]\[a-z0-9-\]\{0,39\}\$/.test(R) && /fetch\('tools\/'\+id\.slice\(2\)\+'\.txt'/.test(R), 'open-run 讀 tools/*.txt');
assert.ok(!/allow-same-origin|allow-popups|allow-top-navigation/.test(R), '隔離框不能放寬');
assert.ok(/tools\/README\.md/.test(rd('CLAUDE.md')) && /只新增或修改 `tools\/` 裡的 `\.txt` 檔/.test(rd('tools/README.md')), '外院 AI 看得到規則');
console.log('✓ 規則與設定');

// 5. 整頁：清單顯示、點開在隔離框裡跑、惡意標題不會執行
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過整頁測試'); process.exit(0); }
(async () => {
  const srv = http.createServer((q, r) => { const f = path.join(ROOT, decodeURIComponent(q.url.split('?')[0])); if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'Content-Type': { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.json': 'application/json', '.txt': 'text/plain; charset=utf-8' }[path.extname(f)] || 'application/octet-stream' }); fs.createReadStream(f).pipe(r); });
  await new Promise(r => srv.listen(0, r)); const U = 'http://localhost:' + srv.address().port + '/';
  const b = await chromium.launch(), ctx = await b.newContext({ serviceWorkers: 'block' }); ctx.setDefaultTimeout(9000);
  const tool = '<!DOCTYPE html><html><head><title>假工具</title></head><body><p id="o">跑起來了</p><script>document.getElementById("o").textContent="跑起來了 "+(function(){try{return parent.localStorage.length}catch(e){return "隔離"}})()</script></body></html>';
  await ctx.route(u => !u.href.startsWith(U), r => r.fulfill({ contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: '{"ok":false,"err":"offline"}' }));
  await ctx.route(U + 'tools/list.json', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify([{ id: 'fake-tool', t: '假工具<img src=x onerror="window.pwn=1">', d: '說明', by: '某醫院' }, { id: '../evil', t: '壞的' }]) }));
  await ctx.route(U + 'tools/fake-tool.txt', r => r.fulfill({ contentType: 'text/plain; charset=utf-8', body: tool }));
  const p = await ctx.newPage(), errs = []; p.on('pageerror', e => errs.push(e.message));
  await p.goto(U + 'open.html#tools'); await p.waitForSelector('text=各院一起做的');
  const a = p.locator('a[href="open-run.html?t=g-fake-tool"]').nth(1); await a.waitFor();
  assert.ok((await a.textContent()).includes('<img'), '標題照字面顯示'); assert.strictEqual(await p.evaluate(() => window.pwn), undefined, '清單的內容不能執行');
  assert.strictEqual(await p.locator('a[href*="evil"]').count(), 0, '奇怪的代號不列');
  await p.evaluate(() => localStorage.setItem('x', '1'));
  await a.click(); await p.waitForURL(/open-run\.html\?t=g-fake-tool/);
  const f = p.frameLocator('iframe'); await f.locator('#o').waitFor();
  assert.strictEqual(await f.locator('#o').textContent(), '跑起來了 隔離', '在隔離框裡跑、讀不到外面的 localStorage');
  assert.ok(!/allow-same-origin/.test(await p.getAttribute('iframe', 'sandbox')));
  assert.ok((await p.getAttribute('#ed', 'href')).endsWith('tools/README.md'));
  assert.deepStrictEqual(errs.filter(m => !/serviceWorker/.test(m)), []);
  await b.close(); srv.close(); console.log('✓ 整頁：各院一起做的');
})().catch(e => { console.error(e); process.exit(1); });
