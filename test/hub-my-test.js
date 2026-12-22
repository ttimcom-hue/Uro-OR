// 科務入口「👤 我的今天」整頁測試：真的調度板存刀表 → 入口顯示同一個刀房；名單改過就不顯示過期的分配；
// 值班、休假、要報告的、科會待辦、選人；病人資料不出現。假資料、不連網。用法：node test/hub-my-test.js
const http = require('http'), fs = require('fs'), path = require('path'), assert = require('assert');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('沒有 Playwright，略過'); process.exit(0); }
const ROOT = path.join(__dirname, '..'), db = {};
const api = (m, q, body) => { if (m === 'POST') { const b = JSON.parse(body || '{}'); if (b.action === 'setMany') b.items.forEach(x => { db[x.key] = x.value }); else if (!b.action) db[b.key] = b.value; return { ok: true, value: null } }
  if (q.get('action') === 'authcfg') return { ok: true, value: { on: false } };
  if (q.get('keys')) return { ok: true, value: Object.fromEntries(q.get('keys').split(',').map(k => [k, db[k] ?? null])) };
  return { ok: true, value: q.get('key') ? db[q.get('key')] ?? null : null } };
const server = http.createServer((req, res) => { const f = path.join(ROOT, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
  if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); return res.end() }
  res.writeHead(200, { 'Content-Type': /\.html$/.test(f) ? 'text/html; charset=utf-8' : 'text/javascript' }); fs.createReadStream(f).pipe(res) });
(async () => {
  await new Promise(r => server.listen(0, r)); const B = 'http://localhost:' + server.address().port + '/', b = await chromium.launch();
  try {
    const ctx = await b.newContext({ viewport: { width: 1200, height: 900 }, serviceWorkers: 'block' }), errs = [];
    await ctx.route(/^https:/, r => r.abort());
    await ctx.route(/script\.google/, async r => { const q = r.request(), u = new URL(q.url()); r.fulfill({ contentType: 'application/json', body: JSON.stringify(api(q.method(), u.searchParams, q.postData())) }) });
    const p = await ctx.newPage(); p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.accept());
    await p.goto(B + 'hub.html');
    const [T, M] = await p.evaluate(() => { const f = n => { const d = new Date(); d.setDate(d.getDate() + n); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0') }; return [f(0), f(1)] }), D = n => { const d = new Date(T + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10) };
    const cs = (d, L) => L.map(([room, surgeon, proc], i) => ({ id: d + i, date: d, room, hisRoom: room, pt: '', surgeon, procs: [proc], spec: [], time: '', md: null, anes: 'GA', order: i + 1 }));
    db['common/people'] = { ts: 5, people: [{ id: 'a', n: '測甲', full: '王測甲', role: 'R', lv: 'R4', on: true, ts: 5 }, { id: 'b', n: '測乙', full: '李測乙', role: 'R', lv: 'R2', on: true, ts: 5 }, { id: 'v', n: '主治一', full: '主治一', role: 'VS', lv: '主治醫師', on: true, ts: 5 }] };
    db['config/main'] = { ts: 1, cfg: { res: [{ id: 'a', n: '測甲', lv: 'R4', on: true }, { id: 'b', n: '測乙', lv: 'R2', on: true }], sur: [{ n: '主治一', p: 5, sp: 1 }], duty: { [T]: ['a:sec'], [D(5)]: ['a:w1'] }, leaves: [{ r: 'b', from: T, to: T, type: '年休', half: 'all' }] } };
    db['days/' + T] = { date: T, ts: 1, cases: cs(T, [['23', '主治一', 'SECRETOP 術式甲'], ['23', '主治一', 'TURP'], ['6', '主治一', 'TURBT']]), st: { a: { am: 'R:23', pm: 'auto' } } };
    db['meeting/plan'] = { ts: 1, items: [{ id: 'm1', d: D(3), title: 'MM 報告', who: '測甲' }, { id: 'm2', d: D(4), title: '別人的報告', who: '李測乙' }, { id: 'm3', d: D(-3), title: '過去的', who: '測甲' }],
      todos: [{ id: 't1', title: '交手冊', who: '王測甲、李測乙', due: D(-2), st: 'todo' }, { id: 't2', title: '做完的事', who: '王測甲', st: 'done' }, { id: 't3', title: 'R4 交清單', who: 'R4', due: D(3), st: 'todo' }] };
    db['calendar/events'] = { ts: 1, events: [{ id: 'e1', title: '假月會演講', cat: 'conf', date: D(6), who: ['a'] }], who: {} };
    // 真的調度板存一次（和按任何編輯按鈕一樣走 saveDay）
    await p.goto(B + 'index.html#plan'); await p.waitForTimeout(2200);
    const Q = 'select[data-ch=st][data-r=a][data-h=pm]'; if (!await p.$(Q)) { await p.click('[data-edmode]'); await p.waitForSelector(Q, { state: 'attached', timeout: 5000 }) }
    await p.evaluate(Q => { const e = document.querySelector(Q); e.value = 'R:6'; e.dispatchEvent(new Event('change', { bubbles: true })) }, Q); await p.waitForTimeout(1800);
    const out = db['days/' + T].out; assert(out && out.sig && out.r.a, '調度板有寫出刀房分配'); assert.deepStrictEqual(out.r.a, ['23', '6']);
    assert(!/SECRET/.test(JSON.stringify(out)), '分配裡沒有術式');
    const mine = async id => { await p.goto(B + 'hub.html'); await p.waitForTimeout(900); if (id) await p.selectOption('#mine select', id); await p.waitForTimeout(150); return p.evaluate(() => document.querySelector('#mine').innerText) };
    let t = await mine(''); assert(/選一次就好/.test(t) && !/科會待辦/.test(t), '還沒選人只有一行');
    t = await mine('a'); console.log(t.replace(/\n+/g, ' / ').slice(-330));
    assert(/上午 R23（主治一 2 台）/.test(t) && /下午 R6（主治一）/.test(t), '住院醫師的刀房'); assert(/二線/.test(t) && /之後值班[\s\S]*一線/.test(t), '值班');
    assert(/MM 報告/.test(t) && /假月會演講/.test(t) && !/別人的報告|過去的/.test(t), '要報告的'); assert(/交手冊[\s\S]*逾期/.test(t) && /R4 交清單[\s\S]*全組/.test(t) && !/做完的事/.test(t), '待辦');
    assert(!/SECRET|TURP|TURBT/.test(t), '不顯示術式');
    t = await p.evaluate(() => { dispatchEvent(new Event('hashchange')); return document.querySelector('#mine').innerText }); assert(/上午 R23/.test(t), '重畫後還記得是誰');
    t = await mine('b'); assert(/年休/.test(t) && /請假/.test(t), '休假'); t = await mine('v'); assert(/3 台/.test(t) && /R23 ×2/.test(t) && /R6/.test(t), '主治的台數');
    // 名單或值班之後改過 → 不顯示過期的分配；不相干的遠期值班改動不影響
    db['config/main'].cfg.duty[D(9)] = ['b:sec']; t = await mine('a'); assert(/上午 R23/.test(t), '別天的值班不影響');
    db['config/main'].cfg.leaves.push({ r: 'a', from: T, to: T, type: '病假', half: 'pm' }); t = await mine('a'); assert(/請看調度板/.test(t) && !/上午 R23/.test(t), '改過就請看調度板');
    t = await mine('-'); assert(/選一次就好/.test(t), '可以取消'); assert.deepStrictEqual(errs, []);
    console.log('我的今天測試通過');
  } finally { await b.close(); server.close() }
})().catch(e => { console.error(e); process.exit(1) });
