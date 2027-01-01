// 「🎤 報告」分頁整頁測試（瀏覽器、假資料、不連網）：自動安排、手動改人、自己填題目、公告、R 跟哪位主治、同時存檔不互蓋、手機版面。用法：node test/roster-rep-page-test.js（SHOT=資料夾 會存截圖）
const assert = require('assert'), hub = require('./hub-env.js');
const RPm = (ym, n) => { const d = new Date(Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)); return d.toISOString().slice(0, 7) };
hub(async ({ p, B, db, errs }) => {
  const now = new Date(), nm = new Date(now.getFullYear(), now.getMonth() + 1, 1), ym = nm.getFullYear() + '-' + String(nm.getMonth() + 1).padStart(2, '0'), day = n => ym + '-' + String(n).padStart(2, '0');
  const N = [['甲', 'CR'], ['乙', 'R4'], ['丙', 'R3'], ['丁', 'R3'], ['戊', 'R3'], ['己', 'R1']];
  db['common/people'] = { ts: 1, people: N.map(([n, lv], i) => ({ id: 'r' + i, n: '測' + n, full: '假測' + n, role: 'R', lv, on: i !== 5 })).concat(['某主治', '假主治乙', '假主治丙'].map((n, i) => ({ id: 'v' + i, n, full: n, role: 'VS', on: true }))) };
  db['meeting/cal'] = { items: [{ d: day(11), title: '三院區視訊會議', kind: '院際會議', who: '某主治' }, { d: day(20), title: 'Journal reading (AUA video)', who: '假測丙、某主治' }, { d: day(15), title: 'CCC報告', who: '假測乙、假測丁' }] };
  // 主講人請假：住院醫師（調度板休假登記）與主治（人力表下方的休假）；科會網站的例行項目與預報
  db['meeting/cal'].leaves = [{ name: '某主治醫師', from: day(11), to: day(11), reason: '公假' }]; db['config/main'] = { cfg: { leaves: [{ r: 'r2', from: day(19), to: day(21), type: '年休', half: 'all' }] } };
  db['meeting/plan'] = { rules: [{ id: 'r_paper', del: true }], items: [{ id: 'i1', d: day(2), t: 'teach', title: '新知介紹：假題目', who: '假測丁' }] };
  const shot = async n => { if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/' + n + '.png', fullPage: true }) }, txt = () => p.evaluate(() => document.querySelector('#app').innerText), saved = () => p.waitForTimeout(500), M = () => db['roster/rep'].m[ym], go = t => p.click(`.sub2 [data-v=${t}]`), it = t => M().items.find(x => x.t === t && !x.del);
  await p.goto(B + 'roster.html#t=rep&m=' + ym); await p.waitForSelector('#tabs [data-v=rep]'); await p.waitForFunction(() => /還沒有安排報告/.test(document.querySelector('#app').innerText));
  assert.strictEqual(await p.locator('[data-rp=auto]').count(), 0, '沒按編輯不能排'); await p.click('[data-act=edit]'); await p.click('[data-rp=auto]'); await saved();
  assert.strictEqual(it('tri').d, day(11)); assert.deepStrictEqual(it('vid').who, ['r2'], '行事曆已經寫的人照用'); assert(M().items.filter(x => x.t === 'cc').length >= 3); assert(M().items.every(x => x.who.length === 1 && x.who[0] !== 'r5'), '每場有人、外run中不排');
  // VS lecture：每月 3 堂、主治輪流；可標 Journal／未上課
  const vl = M().items.filter(x => x.t === 'vsl'); assert.strictEqual(vl.length, 3); assert.deepStrictEqual(vl.flatMap(x => x.who).sort(), ['v0', 'v1', 'v2']);
  await p.selectOption(`[data-rpc=k][data-id="${vl[0].id}"]`, 'no'); await saved(); assert.strictEqual(it('vsl').k, 'no');
  // 所有晨會與會議：合併、請假標紅、建議換人（點了才換，鎖定的不會自己變）
  assert(/2 場主講人當天請假/.test(await p.innerText('.agtip')), '報告頁要提醒'); await p.click('.agtip [data-v=ag]'); const ag = await p.locator('#agCard').innerText(); assert(/所有晨會與會議/.test(ag) && /MM 報告|月底科內 MM/.test(ag) && /新知介紹：假題目/.test(ag) && /新進人員自我介紹/.test(ag), ag);
  assert(/假測丙 當天年休/.test(ag) && /某主治 當天公假/.test(ag) && /2 場主講人請假/.test(ag), ag); assert(!/論文進度/.test(ag), '刪掉的例行項目不列'); assert.strictEqual((ag.match(/三院區/g) || []).length, 1, '同一場只列一次');
  assert.deepStrictEqual(it('vid').who, ['r2'], '不自動改'); await p.locator('#agCard [data-rp=rsw]:not([data-to=r0])').first().click(); await saved(); assert(!it('vid').who.includes('r2') && it('vid').lk, '點了才換、換完鎖定'); assert(!/假測丙 當天年休/.test(await p.locator('#agCard').innerText()));
  // 行事曆的 CCC 一鍵加入；多人
  await go('rep'); await p.click('[data-rp=sug]'); await saved(); assert.deepStrictEqual(it('ccc').who, ['r1', 'r3']); assert.strictEqual(await p.locator('[data-rp=sug]').count(), 0);
  // 別人同時改了別的月份 → 不會被蓋掉
  db['roster/rep'].m['2020-01'] = { items: [{ id: 'z', t: 'cc', d: '2020-01-02', who: ['r1'] }] }; const tri = it('tri'), to = (tri.who || [])[0] === 'r4' ? 'r3' : 'r4'; await p.selectOption(`[data-rpc=who][data-id="${tri.id}"]`, to); await saved(); assert.deepStrictEqual([it('tri').who, it('tri').lk], [[to], 1]);   // 自動排的剛好是 r4 時選 r4 不會觸發改變（2027-01 換月份後自動排到 r4） assert(db['roster/rep'].m['2020-01']);
  await p.click('[data-rp=auto]'); await saved(); assert.deepStrictEqual(it('tri').who, [to], '手動選的會鎖定');
  // 臨時報告、病歷號擋下
  await p.selectOption('#rpNew', 'ask'); await p.click('[data-rp=add]'); await saved(); const a = it('ask').id; await p.fill(`[data-rpc=n][data-id="${a}"]`, '<b>主任指派</b>'); await p.click('header',{position:{x:2,y:2}}); await saved(); await p.fill(`[data-rpc=topic][data-id="${a}"]`, '12345678'); await p.click('header',{position:{x:2,y:2}}); await saved(); assert(!it('ask').topic);
  await p.fill(`[data-rpc=d][data-id="${a}"]`, day(9)); await p.click('header',{position:{x:2,y:2}}); await saved(); assert.strictEqual(it('ask').d, day(9)); await p.click('[data-rp=fill]'); await saved(); assert.strictEqual(it('ask').who.length, 1);
  // PGY 名單
  await go('fw'); await p.fill('[data-rpc=pgy]', '假一、假二'); await p.click('header',{position:{x:2,y:2}}); await saved(); await go('rep'); assert.deepStrictEqual(M().pgy, ['假一', '假二']); assert.strictEqual(await p.locator('[data-rp=team]').count(), 0);
  await p.selectOption('#rpNew', 'jr'); await p.click('[data-rp=add]'); await saved(); await p.click('[data-rp=fill]'); await saved(); assert(/^p:假/.test(it('jr').who[0])); await shot('rep-edit');
  // 狀況、份量
  await go('bal'); await p.selectOption('[data-rpc=st][data-id=r5]', 'back'); await saved(); assert.strictEqual(M().st.r5, 'back'); await p.fill('[data-rpc=share][data-id=r0]', '0'); await p.click('header',{position:{x:2,y:2}}); await saved(); await go('rep'); await p.click('[data-rp=auto]'); await saved(); assert(!M().items.some(x => x.who.includes('r0')), '份量 0 不排'); assert.deepStrictEqual(it('upd').who, ['r5'], '剛回科優先固定報告');
  // R 跟哪位主治：貼上過去的表格、自動配對、手動改會鎖定、規則
  await go('fw'); await p.click('#fwCard summary:has-text("貼上過去的表格")'); await p.fill('#fwTxt', ['\t12月\t11月', '某主治\t假測乙\t', '規則\t假主治乙\t只配住院醫師 R3以上 不含：假測丁'].join('\n').replace('12月\t11月', RPm(ym, -1) + '\t' + RPm(ym, -2))); await p.click('[data-rp=fwimp]'); await saved();
  assert.deepStrictEqual(db['roster/rep'].m[RPm(ym, -1)].fw.v0, { w: 'r1', lk: 1 }); assert.deepStrictEqual(db['roster/rep'].fw.v1, { k: 'r', min: 3, no: ['r3'] });
  await p.click('[data-rp=fwall]'); await saved(); { const f = M().fw; assert.strictEqual(Object.keys(f).length, 3); assert.notStrictEqual(f.v0.w, 'r1', '不連續'); assert(!['r3', 'r5'].includes(f.v1.w) && f.v1.w[0] === 'r') }
  { const f = M().fw; assert(!Object.values(f).some(x => x.w === 'r0'), '總醫師不配主治') }
  // 上傳的人力表：沒改過的直接帶入，名冊沒有的人當 PGY；清掉的不再長回來
  await p.evaluate(m => { S.mcal.duty = { [m]: { staff: { fw: [{ vs: '某主治', r: '假測丙' }, { vs: '假主治丙', r: '新來的' }, { vs: '別科', r: '假測丙' }] } } } }, RPm(ym, 1)); await p.evaluate(() => { ym = RP.addM(ym, 1); render() });
  assert.deepStrictEqual(await p.evaluate(() => fwOf(ym)), { v0: { w: 'r2', lk: 1 }, v2: { w: 'p:新來的', lk: 1 } }); await p.selectOption('[data-rpc=fw][data-id=v2]', ''); await saved(); assert.deepStrictEqual(await p.evaluate(() => [fwOf(ym).v0.w, fwOf(ym).v2.w]), ['r2', '']);
  await p.evaluate(() => { ym = RP.addM(ym, -1); render() });
  await p.selectOption('[data-rpc=fw][data-id=v2]', 'p:假一'); await saved(); await p.click('[data-rp=fwall]'); await saved(); assert.deepStrictEqual(M().fw.v2, { w: 'p:假一', lk: 1 }); await shot('fw');
  // 每位主治的規則：最高級別、跟他的人不再跟別人、盡量不配有請假的人（存在網站，不寫進程式）
  await p.evaluate(() => { repDet.fw = true; render() }); await p.selectOption('[data-rpc=fwx][data-id=v1]', '4'); await saved(); await p.check('[data-rpc=fwone][data-id=v1]'); await saved(); await p.check('[data-rpc=fwlv][data-id=v1]'); await saved();
  assert.deepStrictEqual(db['roster/rep'].fw.v1, { k: 'r', min: 3, no: ['r3'], max: 4, one: 1, lv: 1 }); await p.uncheck('[data-rpc=fwlv][data-id=v1]'); await saved(); assert(!('lv' in db['roster/rep'].fw.v1));
  // 貼上一次套用：規則（含新選項）、這個月的 PGY 名單與在科狀況；其他主治的規則與配對不動
  { const fw0 = JSON.stringify(M().fw); await p.evaluate(() => { repDet.fwi = true; render() }); await p.fill('#fwTxt', ['規則\t假主治丙\t只配住院醫師 R3以上 最高R4 不含：假測丁 只跟他 避開請假', 'PGY\t' + ym + '\t假三、假四', '在科\t' + ym + '\t假測己'].join('\n')); await p.click('[data-rp=fwimp]'); await saved();
    assert.deepStrictEqual(db['roster/rep'].fw.v2, { k: 'r', min: 3, max: 4, one: 1, lv: 1, no: ['r3'] }); assert.strictEqual(db['roster/rep'].fw.v1.max, 4, '別的主治不動'); assert.deepStrictEqual(M().pgy, ['假三', '假四']); assert.strictEqual(M().st.r5, 'in'); assert.strictEqual(JSON.stringify(M().fw), fw0, '配對不動') }
  // 跟的人請假 3 天以上 → 提醒找人代理；選了代理人就不再提醒，沒按編輯也看得到
  await p.selectOption('[data-rpc=fw][data-id=v0]', 'r2'); await saved(); { const t = await p.locator('#fwCard').innerText(); assert(/測丙 \d+\/19–\d+\/21 年休，要找人代理/.test(t), t) }
  await p.selectOption('[data-rpc=fwdp][data-id=v0]', 'r3'); await saved(); assert.deepStrictEqual(M().fw.v0, { w: 'r2', lk: 1, dp: { id: 'r3', a: day(19), b: day(21) } });
  { const t = await p.locator('#fwCard').innerText(); assert(!/要找人代理/.test(t) && /由 假測丁 代理/.test(t), t) } await p.click('[data-act=edit]'); assert(/由 假測丁 代理/.test(await p.locator('#fwCard').innerText())); await p.click('[data-act=edit]');
  // 公告 → out；自己填題目（不用按編輯）
  await go('rep'); assert(!M().out); await p.click('[data-rp=pub]'); await saved(); assert(M().out.some(x => x.d === day(11) && x.who[0] === to)); await p.click('[data-act=edit]'); assert.strictEqual(await p.locator('[data-rpc]').count(), 0); await p.selectOption('select[data-ch=me]', to); await p.fill(`[data-rpc=topic][data-id="${tri.id}"]`, '假題目'); await p.click('header',{position:{x:2,y:2}}); await saved(); assert.strictEqual(it('tri').topic, '假題目'); assert(M().out.some(x => /三院區：假題目/.test(x.t)));
  assert(/<b>主任指派<\/b>/.test(await txt()), '名稱要跳脫'); await shot('rep'); assert(/測戊/.test(await p.evaluate(() => repText())));
  for (const ed of [0, 1]) { await p.setViewportSize({ width: 390, height: 844 }); if (ed) await p.click('[data-act=edit]'); await p.waitForTimeout(100); for (const t of ['fw', 'ag', 'bal', 'rep']) { await go(t); await shot(t + '-m' + ed); const w = await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tabs,.gwrap')).slice(0, 5).map(e => e.tagName + '.' + e.className + ' ' + e.innerText.slice(0, 30))); assert.deepStrictEqual(w, [], t + ' 手機不左右捲') } }
  // 沒存成功 → 留著再試，不會用空的蓋掉
  const n0 = JSON.stringify(db['roster/rep']); await p.route(/script\.google/, r => r.abort()); await p.fill(`[data-rpc=topic][data-id="${tri.id}"]`, '斷線時改的'); await p.click('header',{position:{x:2,y:2}}); await saved(); assert.strictEqual(JSON.stringify(db['roster/rep']), n0); assert(/儲存失敗/.test(await p.innerText('#sync')));
  await p.unroute(/script\.google/); await p.evaluate(() => repFlush()); await saved(); assert.strictEqual(it('tri').topic, '斷線時改的'); assert(db['roster/rep'].m['2020-01']);
  assert.deepStrictEqual(errs, []); console.log('報告分頁測試通過');
});
