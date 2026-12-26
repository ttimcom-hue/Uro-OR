// 調度板一次讀多天刀表（index.html 的 gsGetMany、loadUp、gsBoot）：不用瀏覽器，抽出函式用假的 fetch 測。
// 重點：未來 8 天只問 Apps Script 一次（?keys=）；舊版不支援 keys 時改回逐鍵讀；讀不到的天用本機暫存。
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const fn = name => { const i = src.indexOf('async function ' + name + '(');assert(i >= 0, '找不到 ' + name);
  let d = 0, j = src.indexOf('{', i);for (; j < src.length; j++) { if (src[j] === '{') d++; else if (src[j] === '}' && !--d) break }
  return src.slice(i, j + 1) };
// gsBoot 一次讀設定和今天的刀表，loadUp 不再逐天 await
assert(/gsGetMany\(\['config\/main','days\/'\+curDate\]\)/.test(fn('gsBoot')), 'gsBoot 要一次讀 config/main 和今天');
assert(!/gsGet\(/.test(fn('gsBoot')), 'gsBoot 不要再逐鍵 gsGet');
assert(/gsGetMany\(ds\.map/.test(fn('loadUp')) && !/await fetchDay/.test(fn('loadUp')), 'loadUp 要一次讀未來幾天');

function ctx(server) {
  const calls = [];
  const c = { gs: { url: 'https://script.google.com/macros/s/X/exec', token: '' }, AQ: () => '&sess=S', calls,
    LS: { m: {}, get(k) { return this.m[k] ?? null } }, upDays: {}, rendered: 0,
    gsOn: () => true, newer: (a, b) => !a ? b : !b ? a : ((+b.ts || 0) > (+a.ts || 0) ? b : a),
    newDay: x => ({ date: x, cases: [] }), localISO: () => '2026-12-28', day: { date: '2026-12-28' },
    addDays: (d, n) => { const t = new Date(d + 'T00:00:00Z');t.setUTCDate(t.getUTCDate() + n);return t.toISOString().slice(0, 10) },
    render() { c.rendered++ }, URLSearchParams,
    fetch: async u => { calls.push(u);const q = new URLSearchParams(u.split('?')[1]);return { json: async () => server(q) } } };
  vm.createContext(c);
  vm.runInContext(['gsGetMany', 'gsGet', 'loadUp'].map(fn).join('\n'), c);
  return c;
}
const db = { 'days/2026-12-29': { ts: 5, cases: [{ id: 'a' }] }, 'days/2026-12-30': { ts: 1, cases: [] } };
(async () => {
  // 新版 Apps Script：8 天一次讀完
  let c = ctx(q => q.get('keys') ? { ok: true, value: Object.fromEntries(q.get('keys').split(',').map(k => [k, db[k] ?? null])) } : { ok: false });
  c.LS.m['days/2026-12-30'] = { ts: 9, cases: [{ id: 'local' }] };
  await c.loadUp();
  assert.strictEqual(c.calls.length, 1, '未來 8 天只問一次，實際 ' + c.calls.length);
  assert(/keys=/.test(c.calls[0]) && /&sess=S/.test(c.calls[0]), '要用 keys= 並帶登入');
  assert.strictEqual(Object.keys(c.upDays).length, 8);
  assert.strictEqual(c.upDays['2026-12-29'].cases[0].id, 'a', '雲端的刀表');
  assert.strictEqual(c.upDays['2026-12-30'].cases[0].id, 'local', '本機比較新就用本機');
  assert.deepStrictEqual(c.upDays['2027-01-05'].cases, [], '沒資料的天給空的一天');
  assert.strictEqual(c.rendered, 1);
  // 超過 40 個鍵分批
  const many = Array.from({ length: 45 }, (_, i) => 'k' + i);
  c.calls.length = 0;const r = await c.gsGetMany(many);
  assert.strictEqual(c.calls.length, 2, '45 個鍵分兩批');assert.strictEqual(Object.keys(r).length, 45);
  // 舊版不支援 keys：改回逐鍵讀，讀失敗的鍵不出現
  c = ctx(q => q.get('keys') ? { ok: false, err: 'key' } : q.get('key') === 'days/2026-12-31' ? { ok: false, err: 'x' } : { ok: true, value: db[q.get('key')] ?? null });
  const r2 = await c.gsGetMany(['days/2026-12-29', 'days/2026-12-31']);
  assert.strictEqual(r2['days/2026-12-29'].ts, 5);assert(!('days/2026-12-31' in r2), '讀失敗的鍵不放進結果');
  // 網路斷了：loadUp 用本機暫存，不會丟錯
  c = ctx(() => { throw new Error('offline') });c.fetch = async () => { throw new Error('offline') };
  c.LS.m['days/2026-12-29'] = { ts: 1, cases: [{ id: 'cached' }] };await c.loadUp();
  assert.strictEqual(c.upDays['2026-12-29'].cases[0].id, 'cached');
  console.log('調度板一次讀多天刀表：OK');
})().catch(e => { console.error(e);process.exit(1) });
