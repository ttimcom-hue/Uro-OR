// 癌症討論會網站（cancer.html）整頁測試：分頁分組、排入／復原、填結論不被重畫清掉、衝突、修改欄位、手機展開。瀏覽器、假資料、不連網。
// 用法：node test/cancer-page-test.js（SHOT=資料夾 會存截圖）
const assert = require('assert'), hub = require('./hub-env.js');
const pad = n => String(n).padStart(2, '0'), iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const NX = day(2);
const it = (i, g, st, name, d, op, o) => Object.assign({ g, st, name, mrn: '9000000' + i, d, op, f: '', vs: '測主治', dx: '假診斷 cT2aN0M0，影像分期說明文字', k: '', rep: '', note: '', o: '', ex: ['PSA 9.9'], pre: [], ld: '', plan: '停抗凝血劑\n補 IIEF-5' }, o);
const PRE = [['PSA', '9.9'], ['切片', 'GS 3+4'], ['MRI', ''], ['攝護腺體積', '45 cc'], ['ADT', ''], ['手術史', '疝氣'], ['IIEF-5', '']];
const mk = () => [
  it(1, 'late', '待討論', '測甲', day(5), 'TRUS-Biopsy+MR FUSION(備6房超音波機) TF:1', { ld: NX }),
  it(2, 'mtg', '已排入', '測乙', day(9), '(全)(廠)SP Davinci Radical Prostatectomy(器衛不減 TF:1', { f: NX, pre: PRE }),
  it(3, 'pend', '待討論', '測丙', day(20), '(廠) Da Vinci Partial nephroectomy(器衛不減半) 08:30', { ld: day(16) }),
  it(4, 'todo', '已討論-待手術', '測丁', day(3), 'Arrange laparoscopic nephroureterectomy', { f: day(-5), o: '停 Plavix 7 天' }),
  it(5, 'fix', '待確認', '測戊', day(-8), 'RARP', { f: day(-12) }),
  it(6, 'todo', '已討論-待手術', '<b>測己</b>', '', '', { f: day(-12) })];
let L = mk(), saves = [], clash = false, slow = 0;
const grp = x => x.st === '已排入' ? 'mtg' : x.st === '待討論' ? 'pend' : x.st === '已討論-待手術' ? 'todo' : '';
const cc = async b => {
  const V = { today: day(0), next: NX, list: L, status: ['待討論', '已排入', '已討論-待手術', '已開刀', '待確認', '暫緩/改期', '不需手術'], edit: ['st', 'd', 'op', 'f', 'dx', 'k', 'rep', 'o'] };
  if (b.op === 'load') return JSON.parse(JSON.stringify(V));
  saves.push(b); if (slow) await new Promise(r => setTimeout(r, slow));
  if (clash) { clash = false; L.find(x => x.mrn === b.mrn).o = '別人寫的'; return { conflict: ['o'] }; }
  let x = L.find(y => y.mrn === b.mrn); if (!x) { x = mk().find(y => y.mrn === b.mrn); L.push(x); }
  Object.assign(x, b.set); x.g = grp(x); if (!x.g) { L = L.filter(y => y !== x); return { ok: true, item: { mrn: b.mrn, gone: true } }; }
  return { ok: true, item: x };
};
hub(async ({ p, B, errs, ctx }) => {
  p.setDefaultTimeout(5000);
  await ctx.route(/script\.google/, async r => { const q = r.request(), u = new URL(q.url());
    const j = q.method() === 'POST' ? await cc(JSON.parse(q.postData())) : u.searchParams.get('action') === 'authcfg' ? { on: false } : { cnt: {}, gid: {}, newN: 0 };
    r.fulfill({ contentType: 'application/json', body: JSON.stringify({ ok: true, value: j }) }); });
  const shot = async n => { if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/' + n + '.png' }); };
  const txt = s => p.locator(s).innerText(), O = 'textarea[data-f=o]';
  await p.goto(B + 'cancer.html#m'); await p.waitForSelector('.mr');
  // 分頁、分組、術式縮寫
  let t = await txt('#mlist'); assert(/來不及[\s\S]*測甲[\s\S]*本週討論[\s\S]*測乙[\s\S]*可以挑[\s\S]*測丙/.test(t), t); assert(!/測丁|測戊/.test(t));
  assert(/SP RARP/.test(t) && /RAPN/.test(t) && /MR fusion 切片/.test(t) && !/器衛|TF:/.test(t), t);
  assert(/討論會\s*3/.test(await txt('#tabs')) && /待手術\s*1/.test(await txt('#tabs')) && /要確認\s*2/.test(await txt('#tabs')));
  // 電腦：右邊自動顯示第一位；點乙看術前缺項
  assert(/測甲/.test(await txt('#mpane'))); await p.click('[data-row="90000002"] .mrb'); assert(/測乙/.test(await txt('#mpane')) && await p.locator('#mpane .mpre .no').count() === 2); await shot('pc-next');
  // 打到一半：重讀名單、換人再回來，字都還在；下方提醒還沒儲存
  await p.fill('#mpane ' + O, '結論一'); await p.evaluate(() => dispatchEvent(new Event('auth:change'))); await p.click('[data-act=mre]'); await p.waitForTimeout(500);
  assert.strictEqual(await p.inputValue('#mpane ' + O), '結論一'); await p.click('[data-row="90000003"] .mrb'); assert(/還沒儲存：測乙/.test(await txt('#dock'))); assert(/未儲存/.test(await txt('[data-row="90000002"]')));
  await p.click('[data-act=msaveall]'); await p.waitForTimeout(400); assert.deepStrictEqual(saves.pop().set, { o: '結論一' }); assert(!/還沒儲存/.test(await txt('#dock'))); assert(/已填結論/.test(await txt('[data-row="90000002"]')));
  // 儲存中又打的字不會不見
  slow = 500; await p.click('[data-row="90000002"] .mrb'); await p.fill('#mpane ' + O, '結論二'); await p.press('#mpane ' + O, 'Control+Enter'); await p.waitForTimeout(100); await p.fill('#mpane ' + O, '結論二加字'); await p.waitForTimeout(800); slow = 0;
  assert.strictEqual(saves.pop().set.o, '結論二'); assert.strictEqual(await p.inputValue('#mpane ' + O), '結論二加字'); assert(/還沒儲存/.test(await txt('#dock')));
  // 別人先改過：不覆蓋，打的字還在
  clash = true; await p.click('#mpane [data-act=msave]'); await p.waitForTimeout(500); assert(/有人剛改過/.test(await txt('#mpane'))); assert.strictEqual(await p.inputValue('#mpane ' + O), '結論二加字');
  await p.click('#mpane [data-act=msave]'); await p.waitForTimeout(400); assert.strictEqual(saves.pop().prev.o, '別人寫的');
  // 一鍵排入、復原
  await p.click('[data-row="90000001"] .mrh>[data-act=msched]'); await p.waitForTimeout(400); assert.deepStrictEqual(saves.pop().set, { st: '已排入', f: NX }); assert(!/來不及/.test(await txt('#mlist')));
  await p.click('[data-act=mundo]'); await p.waitForTimeout(500); assert.deepStrictEqual(saves.pop().set, { st: '待討論', f: '' }); assert(/已復原/.test(await txt('#dock')));
  // 討論完 → 移到待手術，右邊換下一位
  await p.click('[data-row="90000002"] .mrb'); await p.click('#mpane [data-act=mdone]'); await p.waitForTimeout(400); assert(!/測乙/.test(await txt('#mlist'))); assert(!/測乙/.test(await txt('#mpane')));
  await p.click('#tabs a[href="#todo"]'); await p.waitForTimeout(200); assert(/測丁[\s\S]*|測乙/.test(await txt('#mlist')) && /測乙/.test(await txt('#mlist'))); await shot('pc-todo');
  // 要確認：跳脫、補手術日
  await p.click('#tabs a[href="#fix"]'); await p.waitForTimeout(200); assert(/<b>測己<\/b>/.test(await txt('#mlist'))); await shot('pc-fix');
  await p.click('[data-row="90000006"] .mrb'); await p.fill('#mpane input[data-f=d]', day(12)); await p.click('#mpane [data-act=msave]'); await p.waitForTimeout(400); assert.deepStrictEqual(saves.pop().set, { d: day(12) }); assert(/移到「待手術」/.test(await txt('#dock')));
  await p.click('[data-row="90000005"] .mrb'); await p.click('#mpane [data-act=mop]'); await p.waitForTimeout(400); assert(/沒有要確認/.test(await txt('#mlist')));
  // 搜尋跨分頁
  await p.fill('#mq', '測丁'); assert.strictEqual(await p.locator('.mr').count(), 1); await p.fill('#mq', '');
  // 達文西術前
  await p.click('#tabs a[href="#dv"]'); await p.waitForTimeout(200); assert(/測乙[\s\S]*缺 2 項/.test(await txt('#app'))); await shot('pc-dv');
  await p.click('summary.hbtn'); assert(await p.locator('[data-act=scan]').isVisible()); await p.click('h1'); assert(!await p.locator('[data-act=scan]').isVisible());
  // 手機：在那一列下面展開，不會超出螢幕寬
  L = mk(); await p.setViewportSize({ width: 390, height: 844 }); await p.goto(B + 'cancer.html'); await p.reload(); await p.waitForSelector('.mr'); await shot('m-next'); assert.strictEqual(await p.locator(O).count(), 0);
  await p.click('[data-row="90000002"] .mrb'); await p.fill('.mdet ' + O, '手機打的'); await shot('m-open');
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '沒有左右捲動');
  await p.click('.mdet [data-act=msave]'); await p.waitForTimeout(500); assert.strictEqual(saves.pop().set.o, '手機打的'); assert(/✔ 已儲存/.test(await txt('.mdet')));
  await p.click('.med summary'); await shot('m-edit'); await p.click('summary.hbtn'); await shot('m-menu');
  // 舊版伺服器（沒有 edit、pre、ld）也能用
  L = mk().map(({ pre, ld, ...x }) => x); await p.reload(); await p.waitForSelector('.mr');
  assert.deepStrictEqual(errs, []); console.log('癌症討論會網站測試通過');
});
