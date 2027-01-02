// 行事曆上傳 PDF（calDocRun_）：「會議／休假」「班表」某一段 AI 失敗時只重試那一段（最多再 2 次），額度用完不重試。全部假資料，不連網。
// 用法：node test/cal-retry-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const slept = [];
const ctx = { console: { log() {} }, Utilities: { formatDate: () => '2026-12-24', sleep: ms => slept.push(ms) } };
vm.createContext(ctx); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8'), ctx);
ctx.dataGet_ = () => '';
let fail = {}, calls = {};
const part = o => o.schema.required.includes('ward') ? 'duty' : 'mtg';
ctx.aiCall_ = (c, o) => {
  const p = part(o); calls[p] = (calls[p] || 0) + 1;
  if (fail[p] && fail[p].n-- > 0) throw new Error(fail[p].msg);
  return p === 'mtg' ? { year: 2027, month: 1, events: [{ title: '晨會', date: '2027-01-05', end: '', time: '07:30', tend: '', place: '', who: '', kind: '科內會議' }], leaves: [] }
    : { year: 2027, month: 1, ward: [], er: [{ d: 1, er1: '王甲甲', er2: '', vs: '', tot: '' }], eswl: [], sat: [], staff: {} };
};
const doc = { type: 'text', text: '假班表' };
const run = () => { calls = {}; slept.length = 0; return ctx.calDocRun_(doc, '假.pdf', {}); };
let n = 0;
// 班表那段 AI 太忙兩次：只重試班表，第三次讀到，沒有「部分沒讀到」
fail = { duty: { n: 2, msg: 'Gemini 503：overloaded' } };
let r = run();
assert.strictEqual(r.err, ''); assert.strictEqual(calls.mtg, 1); assert.strictEqual(calls.duty, 3); assert.ok(r.duty && r.duty.er.length === 1); assert.deepStrictEqual(slept, [2000, 4000]); n++;
// 回應不完整（JSON 壞掉）也重試
fail = { mtg: { n: 1, msg: 'Unexpected end of JSON input' } };
r = run(); assert.strictEqual(r.err, ''); assert.strictEqual(calls.mtg, 2); assert.strictEqual(r.items.length, 1); n++;
// 一直失敗：最多 3 次，還是標「部分沒讀到」，另一段保留
fail = { mtg: { n: 99, msg: 'Gemini 500：internal' } };
r = run(); assert.strictEqual(calls.mtg, 3); assert.ok(/會議／休假/.test(r.err)); assert.ok(r.duty); n++;
// 額度用完（429）不重試
fail = { duty: { n: 99, msg: 'Gemini 429：免費額度用完或太頻繁，下次再試' } };
r = run(); assert.strictEqual(calls.duty, 1); assert.ok(/班表/.test(r.err)); n++;
// 回覆太長被截斷不重試
fail = { duty: { n: 99, msg: 'Gemini 回覆太長被截斷（表太多），請把 PDF 拆成幾份再傳' } };
r = run(); assert.strictEqual(calls.duty, 1); n++;
// Gemini 某個模型太忙（503 high demand）：換下一個模型，不要整份失敗；全部都忙才說「太忙」
{ const g = { console: { log() {} }, Utilities: { formatDate: () => '2026-12-24', sleep() {} } }; vm.createContext(g);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8') + ';this.GEM_MODELS=GEM_MODELS', g);
  g.aiProp_ = k => k === 'GEMINI_KEY' ? 'x' : ''; let codes = {}, hit = [];
  g.UrlFetchApp = { fetch: u => { const m = u.split('/models/')[1].split(':')[0]; hit.push(m); const c = codes[m] || 200;
    return { getResponseCode: () => c, getContentText: () => c === 200 ? JSON.stringify({ candidates: [{ content: { parts: [{ text: '{"ok":1}' }] } }] }) : '{"error":{"code":' + c + ',"message":"This model is currently experiencing high demand"}}' } } };
  const sc = { type: 'object', properties: { ok: { type: 'number' } } };
  codes = { [g.GEM_MODELS[0]]: 503 }; assert.deepStrictEqual(JSON.parse(JSON.stringify(g.gemCall_([{ type: 'text', text: 'x' }], { schema: sc }))), { ok: 1 }); assert.deepStrictEqual([...hit], [...g.GEM_MODELS.slice(0, 2)]); n++;
  hit = []; g.aiProp_ = k => ({ GEMINI_KEY: 'x', GEMINI_MODEL: 'my-model' })[k] || ''; codes = { 'my-model': 503 };
  g.gemCall_([{ type: 'text', text: 'x' }], { schema: sc }); assert.deepStrictEqual([...hit], ['my-model', g.GEM_MODELS[0]], '指定的模型太忙也換預設的'); n++;
  codes = Object.fromEntries(['my-model', ...g.GEM_MODELS].map(m => [m, 503]));
  assert.throws(() => g.gemCall_([{ type: 'text', text: 'x' }], { schema: sc }), /Gemini 太忙.*重跑/); n++; }
console.log('cal-retry-test：' + n + ' 項通過');
