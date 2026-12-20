// 泌尿科科會網站（meeting.html）「事項追蹤」測試：在 node vm 裡跑頁面程式，用假的 DOM 與假的同步後端（記憶體）。
// 不需要瀏覽器。只用假資料。用法：node test/meeting-todo-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const html = fs.readFileSync(path.join(__dirname, '..', 'meeting.html'), 'utf8');
const code = [...html.matchAll(/<script>\n([\s\S]*?)<\/script>/g)].pop()[1];
const ok = m => console.log('✓ ' + m);
const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addD = (s, n) => { const d = new Date(s + 'T00:00:00'); d.setDate(d.getDate() + n); return iso(d); };
const today = iso(new Date());
const md2 = s => `${+s.slice(5, 7)}/${+s.slice(8)}`;

// 假的同步後端：key-value 存在記憶體
const store = {
  'common/people': { people: [{ id: 'p1', n: '王小明', full: '王小明', role: 'R', lv: 'R3', on: true }, { id: 'p2', n: '林大華', full: '林大華', role: 'VS', on: true }] },
  'meeting/plan': { ts: 1, items: [], events: [] },
};
const J = v => ({ json: async () => v });
const fetch = async (url, opt) => {
  if (opt && opt.method === 'POST') { const b = JSON.parse(opt.body); store[b.key] = JSON.parse(JSON.stringify(b.value)); return J({ ok: true }); }
  const u = new URL(url);
  if (u.searchParams.get('keys')) { const o = {}; u.searchParams.get('keys').split(',').forEach(k => o[k] = store[k] ?? null); return J({ ok: true, value: o }); }
  if (u.searchParams.get('key')) return J({ ok: true, value: store[u.searchParams.get('key')] ?? null });
  return J({ ok: false, err: 'fake' });
};

// 假的 DOM
const els = {}; const el = s => els[s] = els[s] || { innerHTML: '', textContent: '' };
const docH = {}, winH = {}, alerts = [], ls = {};
let copied = null;
const location = { hash: '#home' };
const ctx = {
  console, URL, Date, Math, JSON, Promise, setTimeout, encodeURIComponent, Blob: function () {}, fetch,
  document: { querySelector: el, addEventListener: (t, f) => (docH[t] = docH[t] || []).push(f), hidden: false, createElement: () => ({}) },
  localStorage: { getItem: k => ls[k] ?? null, setItem: (k, v) => { ls[k] = String(v); } },
  location, scrollY: 0, scrollTo() {}, addEventListener: (t, f) => (winH[t] = winH[t] || []).push(f),
  matchMedia: () => ({ matches: false }), navigator: {}, setInterval(f) { ctx.tick = f; },
  alert: m => alerts.push(m), confirm: () => true, prompt: () => '',
  copyText: async t => { copied = t; return true; }, toast() {},
};
ctx.window = ctx; vm.createContext(ctx);
const flush = async () => { for (let i = 0; i < 20; i++) await new Promise(r => setTimeout(r, 0)); };
const app = () => el('#app').innerHTML, tabs = () => el('#tabs').innerHTML;
const go = async h => { location.hash = h; (winH.hashchange || []).forEach(f => f()); await flush(); };
const btn = (act, ds = {}) => { const b = { dataset: { act, ...ds }, tagName: 'BUTTON', closest() { return b; } }; return b; };
const click = async (act, ds) => { const b = btn(act, ds); (docH.click || []).forEach(f => f({ target: b })); await flush(); };
const change = async (ch, ds, value) => { const t = { dataset: { ch, ...ds }, type: 'text', value }; (docH.change || []).forEach(f => f({ target: t })); await flush(); };
const T = () => store['meeting/plan'].todos || [];

(async () => {
  vm.runInContext(code, ctx); await flush();
  assert.ok(tabs().includes('href="#todo"') && tabs().includes('事項追蹤'), '分頁列有「事項追蹤」');
  ok('分頁列有「事項追蹤」');

  await go('#todo');
  assert.ok(app().includes('📋 科會事項追蹤') && app().includes('也還沒有自己登記的'), '空白狀態');
  assert.ok(!app().includes('data-act="tadd"'), '沒進編輯不能新增');
  ok('空清單：唯讀畫面、沒有新增按鈕');

  await click('edit');
  assert.ok(app().includes('data-act="tadd"'), '編輯模式有新增按鈕');
  await click('tadd');
  assert.strictEqual(T().length, 1);
  const id = T()[0].id, lm = (() => { let d = today; for (let i = 0; i < 7 && new Date(d + 'T00:00:00').getDay() !== 2; i++) d = addD(d, -1); return d; })();
  assert.strictEqual(T()[0].st, 'todo'); assert.strictEqual(T()[0].d, lm);
  ok('新增事項：預設待辦、記在最近一次科會 ' + lm);

  await change('todo', { id, f: 'title' }, '病人 12345678 追蹤');
  assert.strictEqual(T()[0].title, ''); assert.ok(alerts.some(a => /病歷號/.test(a)));
  ok('事項裡有 7–8 位數字（病歷號）會擋下不存');

  await change('todo', { id, f: 'title' }, '週六刀房人力改由 R2 輪值');
  await change('todo', { id, f: 'who' }, '王小明');
  await change('todo', { id, f: 'due' }, addD(today, -3));
  await change('todo', { id, f: 'st' }, 'doing');
  assert.deepStrictEqual([T()[0].title, T()[0].who, T()[0].due, T()[0].st], ['週六刀房人力改由 R2 輪值', '王小明', addD(today, -3), 'doing']);
  ok('改事項、負責人、期限、狀態都存回 meeting/plan.todos');

  await click('tadd');
  const id2 = T()[1].id;
  await change('todo', { id: id2, f: 'title' }, '更新科內值班規定');
  await change('todo', { id: id2, f: 'who' }, '林大華');
  await change('todo', { id: id2, f: 'due' }, addD(today, 30));

  await click('edit');
  const h = app();
  assert.ok(h.includes('逾期 3 天') && h.includes('進行中') && h.includes('王小明'), '唯讀畫面顯示逾期、狀態、負責人');
  assert.ok(h.indexOf('週六刀房人力') < h.indexOf('更新科內值班規定'), '先到期的排前面');
  ok('唯讀畫面：逾期標示、依期限排序');

  await change('tw', {}, '林大華');
  assert.ok(app().includes('更新科內值班規定') && !app().includes('週六刀房人力'), '負責人篩選');
  await change('tw', {}, '');
  ok('依負責人篩選');

  await click('tcopy');
  assert.ok(/科會事項追蹤/.test(copied) && /1\. 週六刀房人力改由 R2 輪值｜王小明｜期限 /.test(copied) && /進行中/.test(copied));
  ok('複製未完成事項（貼 LINE／簡報）');

  await go('#home');
  assert.ok(app().includes('📋 科會事項') && app().includes('未完成 2 項') && app().includes('逾期 1 項'), '首頁小卡');
  ok('首頁顯示未完成與逾期數');

  await go('#next');
  assert.ok(app().includes('科會事項追蹤：<b>1 項到期</b>'), '下次晨會建議報告到期事項');
  ok('下次晨會「💡 建議」列出到期事項');

  await go('#todo'); await click('edit');
  await change('todo', { id, f: 'st' }, 'done');
  assert.strictEqual(T()[0].fin, today);
  await click('edit');
  assert.ok(!app().includes('週六刀房人力'), '完成的不在未完成清單');
  await click('tf', { v: 'done' });
  assert.ok(app().includes('週六刀房人力') && app().includes('完成'), '已完成清單');
  ok('改成完成會記完成日，移到「已完成」');

  await click('edit');
  await change('todo', { id, f: 'st' }, 'todo');
  assert.strictEqual(T()[0].fin, '');
  ok('改回待辦會清掉完成日');

  await click('tdel', { id: id2 });
  assert.ok(T().find(x => x.id === id2).del);
  ok('刪除事項（留 del 標記，和其他項目一樣）');


  // ---- 自動抓取：科會簡報公告內文、LINE #公告 ----
  const wk = addD(today, -6), soon = addD(today, 10), mmdd = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
  store['meeting/drive'] = { weeks: [{ d: wk, outline: ['公告事項'], notes: [{ title: '公告事項', lines: [
    `請 R2 於 ${mmdd(soon)} 前繳交教學評核表`, '請勿在群組討論病人', '病人 王OO 12345678 請追蹤', '本週刀房照常', `王小明負責整理年會投稿名單`] }] }] };
  store['line/notices'] = { items: [{ id: 'l1', t: Date.now() - 2 * 864e5, text: '各位好\n麻煩大家週五前填寫滿意度問卷。謝謝' }] };
  await click('edit'); ctx.tick(); await flush(); await go('#todo'); await click('tf', { v: 'open' });
  let h2 = app();
  assert.ok(h2.includes(`請 R2 於 ${mmdd(soon)} 前繳交教學評核表`) && h2.includes('自動・科會簡報'), '從科會簡報抓到事項：' + h2.slice(0, 300));
  assert.ok(h2.includes('王小明負責整理年會投稿名單') && h2.includes('麻煩大家週五前填寫滿意度問卷') && h2.includes('自動・LINE 公告'), 'LINE 公告也抓');
  assert.ok(!h2.includes('請勿在群組') && !h2.includes('12345678') && !h2.includes('本週刀房照常'), '禁止句、病人資料、一般敘述不抓');
  assert.ok(h2.includes(md2(soon)), '認得期限');
  ok('自動列出科會簡報與 LINE 公告裡要做的事，認得期限；病人資料和「請勿」不抓');
  const auto = [...h2.matchAll(/data-act="tdel" data-id="(a:[^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(auto.length, 0, '唯讀畫面沒有按鈕');
  assert.ok(/教學評核表[\s\S]*?R2/.test(h2) && /年會投稿名單[\s\S]*?王小明/.test(h2) && /滿意度問卷[\s\S]*?未定/.test(h2), '負責人');
  ok('負責人：名冊姓名、R1～R5；沒寫的顯示未定');

  await click('edit');
  const ids = [...app().matchAll(/data-act="tdel" data-id="(a:[^"]+)"/g)].map(m => m[1]);
  assert.strictEqual(ids.length, 3, '編輯模式三個自動事項都有 ✕');
  const a1 = ids.find(i => app().split(`data-act="tdel" data-id="${i}"`)[0].split('</tr>').pop().includes('教學評核表'));
  await change('todo', { id: a1, f: 'st' }, 'done');
  const m1 = T().find(x => x.src === a1);
  assert.ok(m1 && m1.st === 'done' && m1.fin === today && m1.title.includes('教學評核表'), '改狀態才收進 todos');
  const a2 = ids.find(i => app().split(`data-act="tdel" data-id="${i}"`)[0].split('</tr>').pop().includes('滿意度問卷'));
  await click('tdel', { id: a2 });
  assert.ok(T().find(x => x.src === a2 && x.del));
  await click('edit');
  h2 = app();
  assert.ok(!h2.includes('滿意度問卷') && !h2.includes('教學評核表') && h2.includes('年會投稿名單'), '不顯示、完成的不再列在未完成');
  await click('tf', { v: 'all' });
  assert.strictEqual((app().match(/教學評核表/g) || []).length, 1, '收進去的不會重複自動列');
  ok('自動事項：改狀態才存、按 ✕ 不再顯示、不會重複');
  // ---- AI 從簡報挑出的待辦（weeks[].todos）----
  store['meeting/drive'].weeks[0].todos = [{ title: 'CCC 住院醫師臨床能力評核（554 會議室）', who: '王小明', due: soon, note: '07:00' }, { title: '病人 12345678 追蹤', who: '', due: '', note: '' }];
  await go('#home'); await go('#todo'); await click('tf', { v: 'open' });
  const h3 = app();
  assert.ok(h3.includes('CCC 住院醫師臨床能力評核') && h3.includes('自動・科會簡報（AI）') && h3.includes(md2(soon)), 'AI 待辦有列出、帶期限：' + h3.slice(0, 200));
  assert.ok(!h3.includes('12345678'), '含病歷號的 AI 待辦不列');
  ok('AI 從簡報挑出的待辦（負責人、期限）會列在事項追蹤');
  assert.strictEqual(store['meeting/plan'].items.length, 0, '沒動到議程項目');
  console.log('全部通過');
})().catch(e => { console.error(e); process.exit(1); });
