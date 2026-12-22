// 科務入口瀏覽器測試共用：本機網頁伺服器＋記憶體裡的假 Apps Script。hub(async({p,B,db,errs,ctx})=>{…})；db 的 '!rs' 是論文目錄（rs.load）
const http = require('http'), fs = require('fs'), path = require('path');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過瀏覽器測試'); process.exit(0); }
const ROOT = path.join(__dirname, '..'), db = {};
const api = (m, q, body) => { if (m === 'POST') { const b = JSON.parse(body || '{}'); if (b.action === 'setMany') b.items.forEach(x => { db[x.key] = x.value }); else if (b.action === 'rs.load') return db['!rs'] ? { ok: true, value: db['!rs'] } : { ok: false, err: 'auth' }; else if (!b.action) db[b.key] = b.value; return { ok: true, value: null } }
  if (q.get('action') === 'authcfg') return { ok: true, value: { on: false } };
  if (q.get('keys')) return { ok: true, value: Object.fromEntries(q.get('keys').split(',').map(k => [k, db[k] ?? null])) };
  return { ok: true, value: q.get('key') ? db[q.get('key')] ?? null : null } };
const server = http.createServer((req, res) => { const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : 'text/javascript' }); fs.createReadStream(f).pipe(res) });
module.exports = async fn => {
  await new Promise(r => server.listen(0, r)); const B = 'http://localhost:' + server.address().port + '/', b = await chromium.launch(); let bad = 0;
  try {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' }), errs = [];
    await ctx.route(/^https:/, r => r.abort());
    await ctx.route(/script\.google/, async r => { const q = r.request(), u = new URL(q.url()); r.fulfill({ contentType: 'application/json', body: JSON.stringify(api(q.method(), u.searchParams, q.postData())) }) });
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
    await fn({ p, B, db, errs, ctx });
  } catch (e) { console.error(e); bad = 1 } finally { await b.close(); server.close(); process.exitCode = bad }
};
