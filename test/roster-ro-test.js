// 住院醫師排班：沒登入（或不是核可帳號）只能看班表、不能改（2026-12-29）。假資料、不連網。
//   ① 伺服器（Code.gs 的 rosterPub_／rosterDeny_）：沒權限只回傳班表欄位（不回預班、請假、偏好、個人例外），寫入一律拒收，唯讀版本（_ro）也拒收
//   ② 網頁：沒登入只看得到「📋 班表」、沒有「✏️ 編輯」、不顯示不可值班與請假原因、按什麼都不會寫回伺服器；登入核可帳號後恢復
// 用法：node test/roster-ro-test.js
const assert = require('assert'), fs = require('fs'), path = require('path');
const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const grab = re => { const m = code.match(re); assert(m, '找不到 ' + re); return m[0] };
let ok = false; const canPHI_ = s => { if (s === 'boom') throw new Error('drive'); return ok && s === 'good' };
const G = new Function('canPHI_', [grab(/const ROSTER_KEY=.*\n/), grab(/function rosterOk_\(.*\n/), grab(/function rosterPub_\([\s\S]*?\n  return null\}\n/), grab(/function rosterDeny_\(.*\n/)].join('') + 'return{rosterPub_,rosterDeny_,rosterOk_,ROSTER_KEY}')(canPHI_);

// ① 伺服器
const mon = { ts: 5, asg: { 1: { icu: { '3BI全': 'r0' }, or: ['r1'] } }, er: { 2: 'r1' }, need: {}, dt: {}, pub: { ts: 4 }, out: { 1: { or: ['r1'], icu: { '3BI全': 'r0' }, er: 'r0' } },
  req: { r0: { 3: 'x' } }, pp: { r0: { skip: 1 } }, log: [{ t: 1, s: '假異動' }], sum: { r0: { n: 3 } }, swd: {}, sx: { r0: { 6: '年休' } }, note: '假備註' };
const pm = G.rosterPub_('roster/2027-01', mon);
assert.deepStrictEqual(Object.keys(pm).sort(), ['_ro', 'asg', 'dt', 'er', 'need', 'out', 'pub', 'ts']);
const cfg = { ts: 2, units: ['4BI'], nm: {}, res: { r0: { color: '#fff', ord: 1, icu: true, nodow: '三', w: 0.5, max: 3, bal: 2 } }, rules: { apart: [['r0', 'r1']] }, xr: [{ t: '假約定' }], rlog: [{ s: '假' }], run: {}, lv: {} };
const pc = G.rosterPub_('roster/cfg', cfg);
assert.deepStrictEqual(pc.res.r0, { icu: true, color: '#fff', ord: 1 }, '個人例外不回傳'); assert(!pc.rules && !pc.xr && !pc.rlog && !pc.lv && pc._ro);
const rep = { m: { '2027-01': { pub: { ts: 1 }, out: [{ d: '2027-01-07', who: ['r0'] }], items: [{ id: 'x' }] }, '2027-02': { items: [] } }, fw: { v1: { no: ['r0'] } } };
assert.deepStrictEqual(G.rosterPub_('roster/rep', rep), { m: { '2027-01': { pub: { ts: 1 }, out: [{ d: '2027-01-07', who: ['r0'] }] } }, _ro: 1 }, '報告只留公告的 out，不回傳跟主治規則');
assert.strictEqual(G.rosterPub_('roster/2027-01/p/r0', { req: { 3: 'x' } }), null, '預班、換班申請不回傳');
assert.strictEqual(G.rosterPub_('roster/2027-01/ver', { items: [] }), null);
assert.strictEqual(G.rosterPub_('roster/cfg', null), null);
assert(G.rosterDeny_('roster/2027-01', mon, ''), '沒登入不能寫'); assert(G.rosterDeny_('roster/2027-01/p/r0', {}, 'good'), '不是核可帳號不能寫');
ok = true; assert(!G.rosterDeny_('roster/2027-01', mon, 'good'), '核可帳號可以寫'); assert(G.rosterDeny_('roster/2027-01', pm, 'good'), '唯讀版本不能存回去');
assert(!G.rosterDeny_('config/main', {}, ''), '調度板照舊不用登入'); assert(G.rosterDeny_('roster/cfg', {}, 'boom'), '讀不到共用名單時當沒權限');
assert(/if\(rosterDeny_\(k,b\.value,b\.sess\)\)return out\(\{ok:false,err:'roster'\}\)/.test(code), '單筆寫入要檢查');
assert(/!rosterDeny_\(String\(x\.key\),x\.value,b\.sess\)/.test(code), 'setMany 也要檢查');
assert(/ROSTER_KEY\.test\(k\)&&!rosterOk_\(sess\)\)o=rosterPub_/.test(code) && /v\[k\]=rosterPub_\(k,v\[k\]\)/.test(code), '?key= 和 ?keys= 都只回唯讀版本');
console.log('✓ 伺服器：沒權限只回班表欄位、拒收寫入');

// ② 網頁
const hub = require('./hub-env.js');
hub(async ({ p, B, db, errs, ctx }) => {
  const now = new Date(), ym = now.getFullYear() + '-' + String(now.getMonth() + 1).padStart(2, '0');
  db['common/people'] = { ts: 1, people: ['測甲', '測乙', '測丙'].map((n, i) => ({ id: 'r' + i, n, full: '假' + n, role: 'R', lv: 'R3', on: true })) };
  db['roster/cfg'] = { ts: 1, rules: { gap: 2, soft: 3, er: 'icu' }, res: { r2: { nodow: '一二三四五六日' } } };
  db['roster/' + ym] = { ts: 9, asg: { 5: { icu: { '3BI全': 'r0' }, or: ['r1'] } }, req: { r1: { 3: 'x' } }, pub: { ts: 8 } };
  db['config/main'] = { ts: 1, cfg: { leaves: [{ id: 'r0', from: ym + '-10', to: ym + '-11', why: '假請假原因' }] } };
  let posts = []; const sess = () => p.evaluate(() => (JSON.parse(localStorage.getItem('or:auth') || 'null') || {}).token || '');
  await ctx.route(/script\.google/, async r => {
    const q = r.request(), u = new URL(q.url()), s = u.searchParams, J = v => r.fulfill({ contentType: 'application/json', body: JSON.stringify(v) });
    if (q.method() === 'POST') { const b = JSON.parse(q.postData() || '{}'); posts.push(b); if (b.key && G.rosterDeny_(b.key, b.value, b.sess)) return J({ ok: false, err: 'roster' }); if (b.key) db[b.key] = b.value; return J({ ok: true }) }
    if (s.get('action') === 'authcfg') return J({ ok: true, value: { on: true, client: 'x' } });
    if (s.get('action') === 'me') return J({ ok: true, value: s.get('sess') === 'good' ? { email: 'a@x', name: '測試', ok: true } : null });
    const rd = k => { const v = db[k] ?? null; return G.ROSTER_KEY.test(k) && !G.rosterOk_(s.get('sess')) ? G.rosterPub_(k, v) : v };
    if (s.get('keys')) return J({ ok: true, value: Object.fromEntries(s.get('keys').split(',').map(k => [k, rd(k)])) });
    return J({ ok: true, value: s.get('key') ? rd(s.get('key')) : null });
  });
  // 沒登入
  await p.goto(B + 'roster.html#t=grid&m=' + ym); await p.waitForSelector('table.g'); await p.waitForTimeout(400);
  assert.deepStrictEqual(await p.$$eval('#tabs a:not(.ext)', a => a.map(e => e.dataset.v)), ['grid'], '只看得到班表');
  assert.deepStrictEqual(await p.$$eval('.sub2 [data-v]', a => a.map(e => e.dataset.v)), ['grid', 'sat', 'stats'], '年休・過年不顯示');
  assert.strictEqual(await p.locator('[data-act=edit]').count(), 0, '沒有編輯');
  assert((await p.innerText('table.g')).includes('假測乙') && (await p.innerText('td[data-c="5|r0"]')).trim(), '看得到班');
  assert.strictEqual(await p.locator('td.c.x').count(), 0, '不顯示不可值班');
  assert(!(await p.content()).includes('假請假原因'), '不顯示請假原因');
  assert(/沒登入只能看班表/.test(await p.innerText('#app')));
  await p.click('td[data-c="7|r1"]'); await p.evaluate(() => { location.hash = 't=my&m=' + ym }); await p.waitForTimeout(150);
  assert(/登入後才能預班、換班、排班/.test(await p.innerText('#app')), '其他分頁要登入');
  await p.evaluate(() => { mut(m => { m.asg = {} }, '假'); setP('r0', o => { o.req = { 1: 'x' } }) }); await p.waitForTimeout(1500);
  assert.strictEqual(posts.filter(b => b.key).length, 0, '沒登入不會送出任何寫入'); assert.strictEqual(db['roster/' + ym].asg[5].or[0], 'r1');
  assert(!(await p.evaluate(() => localStorage.getItem('or:roster/rep') || '')).includes('_ro'), '唯讀版本不存本機');
  // 登入核可帳號：恢復完整功能，拿到完整資料
  ok = true; await p.evaluate(() => localStorage.setItem('or:auth', JSON.stringify({ token: 'good', exp: Date.now() + 9e8, me: { email: 'a@x', name: '測試', ok: true } })));
  await p.goto('about:blank'); await p.goto(B + 'roster.html#t=grid&m=' + ym); await p.waitForSelector('table.g'); await p.waitForTimeout(400); assert.strictEqual(await sess(), 'good');
  assert.strictEqual(await p.locator('#tabs a:not(.ext)').count(), 5); assert.strictEqual(await p.locator('[data-act=edit]').count(), 1);
  assert(await p.locator('td.c.x').count() > 0, '登入後看得到不可值班'); assert(!await p.evaluate(() => !!(S.mon && S.mon._ro)), '登入後是完整資料');
  await p.click('[data-act=edit]'); await p.evaluate(() => mut(m => { m.note = '假改' }, '假')); await p.waitForTimeout(1500);
  assert.strictEqual(db['roster/' + ym].note, '假改', '核可帳號可以存'); assert.deepStrictEqual(db['roster/' + ym].req, { r1: { 3: 'x' } }, '存回去時沒有掉欄位');
  assert.deepStrictEqual(errs, []); console.log('✓ 網頁：沒登入只能看班表，登入後可以改');
});
