// 住院醫師排班整頁測試（瀏覽器、假資料、不連網）：預班（截止、名額、只寫自己的文件）、三個方案、版本、換班申請 → 同意 → 核准、徵人代班、月曆、年度統計、設定。
// 用法：node test/roster-page-test.js（SHOT=資料夾 會存截圖）
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, db, errs }) => {
  const now = new Date(), nm = new Date(now.getFullYear(), now.getMonth() + 1, 1), ym = nm.getFullYear() + '-' + String(nm.getMonth() + 1).padStart(2, '0');
  const N = ['測甲', '測乙', '測丙', '測丁', '測戊', '測己', '測庚', '測辛'], id = i => 'r' + i;
  db['common/people'] = { ts: 1, people: N.map((n, i) => ({ id: id(i), n, full: '假' + n, role: 'R', lv: 'R3', on: true })) };
  db['roster/cfg'] = { ts: 1, rules: { gap: 2, soft: 3, er: 'icu', rqMax: 2, rqSame: 1 } };
  const shot = async n => { if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/' + n + '.png', fullPage: true }) };
  const go = async t => { await p.evaluate(t => { location.hash = location.hash.replace(/t=\w+/, 't=' + t) }, t); await p.waitForTimeout(80); await p.evaluate(() => { for (const e of document.querySelectorAll('details.fd:not([open]):not(#alBox)')) e.open = true; if (tab === 'set' && !advO) { advO = true; render() } if (tab === 'grid' && edit && !palO) { palO = true; render() } }); await p.waitForTimeout(60) }, txt = () => p.evaluate(() => document.querySelector('#app').innerText), iam = async i => { await p.selectOption('select[data-ch=me]', i < 0 ? '' : id(i)); await p.waitForTimeout(80) };
  const saved = () => p.waitForTimeout(1300), day = d => p.click(`[data-act=myday][data-d="${d}"]`), doc = i => db['roster/' + ym + '/p/' + id(i)];
  await p.goto(B + 'roster.html#t=my&m=' + ym); await p.waitForSelector('[data-act=iam]');
  // 分頁：上面五個大分頁，同類的在第二排；人員與需求、規則不顯示月班表狀態；編輯時有進度列
  assert.strictEqual(await p.locator('#tabs a:not(.ext)').count(), 5); await p.click('#tabs [data-v=grid]'); assert.deepStrictEqual(await p.$$eval('.sub2 [data-v]', a => a.map(e => e.dataset.v)), ['grid', 'sat', 'lv', 'stats']); assert.strictEqual(await p.locator('.steps').count(), 0);
  await p.click('[data-act=edit]'); assert.deepStrictEqual(await p.$$eval('.steps [data-v]', a => a.map(e => e.dataset.v)), ['my', 'grid', 'sat', 'rep', 'fw', 'out']); assert(/8 人沒送出/.test(await p.innerText('.steps'))); await p.click('.steps [data-v=sat]'); assert(/t=sat/.test(p.url())); assert.strictEqual(await p.locator('#tabs [aria-current]').getAttribute('data-v'), 'grid'); await p.click('[data-act=edit]');
  await p.click('#tabs [data-v=set]'); await p.click('.sub2 [data-v=rule]'); assert.strictEqual(await p.locator('[data-act=edit]').count(), 0); await p.click('#tabs [data-v=my]');
  // 預班：每人只寫自己的文件、不可最多 2 天、同一天最多 1 人
  await p.click(`[data-act=iam][data-id=r0]`); await day(3); await day(4); await day(5); await p.click('[data-act=myb][data-v=no]'); await day(6); await p.click('[data-act=pdone]'); await saved();
  assert.deepStrictEqual(doc(0).req, { 3: 'x', 4: 'x', 6: 'no' }); assert(doc(0).done); assert(!db['roster/' + ym], '填預班不動整份班表');
  await iam(1); await p.click('[data-act=myb][data-v=x]'); await day(3); await saved(); assert(!doc(1) || !(doc(1).req || {})[3], '同一天名額滿'); await day(8); await saved(); assert.strictEqual(doc(1).req[8], 'x');
  // 試算：不存檔、不可的日子不會排到、看得到大家哪幾天不能
  await p.click('[data-act=myb][data-v=want]'); await day(12); await p.click('[data-act=try]'); await p.waitForSelector('#tryBox >> text=再試算一次', { timeout: 30000 }); await saved(); assert(!db['roster/' + ym], '試算不能存檔'); { const t = await p.locator('#tryBox').innerText(); assert(/想值：12 日/.test(t) && !/\/8（/.test(t.split('想值')[0]), t); assert(/測甲/.test(await p.locator('#busyBox .cal>div').nth(2).innerText())) }
  await day(12); assert(/請再試算一次/.test(await p.locator('#tryBox').innerText()), '改了預班要提醒重算'); await shot('try');
  await p.fill('[data-ch=pnote]', '<b>假備註</b>'); await p.click('h1'); await saved(); assert(/<b>假備註<\/b>/.test(await txt()), '備註要跳脫'); await shot('my');
  // 總醫師在班表上取消甲 3 日的「不可」→ 蓋過自己填的
  await go('grid'); await p.click('[data-act=edit]'); await p.click('[data-act=palO]'); assert(/人還沒送出預班/.test(await txt())); assert(await p.evaluate(() => document.querySelector('td[data-c="3|r0"]').classList.contains('x')));
  await p.click('[data-act=brush][data-v=x]'); await p.click('td[data-c="3|r0"]'); await saved(); assert.strictEqual(db['roster/' + ym].req.r0[3], 'ok'); assert(!await p.evaluate(() => document.querySelector('td[data-c="3|r0"]').classList.contains('x')));
  // 三個方案
  await p.click('[data-act=plans]'); await p.waitForSelector('[data-act=usePlan]', { timeout: 30000 }); await shot('plans'); assert.strictEqual(await p.locator('[data-act=usePlan]').count(), 3); await p.click('[data-act=usePlan][data-i="1"]'); await saved();
  let M = db['roster/' + ym]; const nd = new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate(); for (let d = 1; d <= nd; d++) assert(M.asg[d].icu['3BI全'], d + ' 日有人');
  assert(!M.asg[4].or.includes('r0') && M.asg[4].icu['3BI全'] !== 'r0', '預班的不可要遵守'); await shot('grid');
  // 公告會自動存版本；清掉再還原
  await go('out'); await p.click('[data-act=pub]'); await saved(); assert.strictEqual(db['roster/' + ym + '/ver'].items[0].n, '公告版');
  // 換班申請：找一個有「可對調」的班
  const key = d => JSON.stringify(db['roster/' + ym].asg[d]); await go('my'); await p.click('[data-act=edit]');
  let who = -1; for (let i = 0; i < 8 && who < 0; i++) { await iam(i); await p.locator('[data-act=find]').first().click(); if (await p.locator('.dlg [data-act=ask][data-td]:not([data-td=""]):not([disabled])').count()) who = i; else await p.click('.dlg .btn[data-act=dlgx]') }
  assert(who >= 0); await shot('swap'); assert(await p.evaluate(() => [...document.querySelectorAll('.dlg li.swr')].filter(e => e.offsetParent).every(e => e.offsetWidth > 300)), '清單要看得到'); const bt = p.locator('.dlg [data-act=ask][data-td]:not([data-td=""]):not([disabled])').first(), to = +(await bt.getAttribute('data-to')).slice(1), td = +await bt.getAttribute('data-td'); await p.fill('#swNote', '假理由'); await bt.click(); await saved();
  const q = doc(who).sw[0]; assert.strictEqual(q.to, id(to)); assert.strictEqual(q.td, td); const b4 = [key(q.d), key(td)];
  await iam(to); assert.strictEqual(await p.locator('#tabs .nb').innerText(), '1'); await p.click('[data-act=swY]'); await saved(); assert.strictEqual(doc(to).ans[q.id].v, 'y'); assert.deepStrictEqual([key(q.d), key(td)], b4, '核准前班表不變');
  await p.click('[data-act=edit]'); await shot('approve'); await p.click('[data-act=swOk]'); await saved(); M = db['roster/' + ym]; const has = (d, i) => JSON.stringify(M.asg[d]).includes('"' + id(i) + '"'); assert(has(q.d, to) && has(td, who) && !has(q.d, who) && !has(td, to), '已對調'); assert.strictEqual(M.swd[q.id].v, 'y'); assert(M.log.some(x => /換班/.test(x.s))); assert(Object.values(M.out[q.d].icu).concat(M.out[q.d].or).includes(id(to)), 'out 也更新');
  // 徵人代班＋對方同意就直接換
  await go('rule'); await p.selectOption('[data-f=swAuto]', '1'); await go('my'); await p.click('[data-act=edit]'); await iam(who); await p.locator('[data-act=find]').first().click(); await p.click('.dlg [data-act=ask][data-to=""]'); await saved(); const q2 = doc(who).sw[1]; assert(q2 && q2.to === '');
  let took = -1; for (let i = 0; i < 8 && took < 0; i++) { if (i === who) continue; await iam(i); const y = p.locator('[data-act=swY]:not([disabled])'); if (await y.count()) { await y.first().click(); took = i } } assert(took >= 0, '有人可以代'); await saved(); await saved(); M = db['roster/' + ym]; assert(has(q2.d, took) && !has(q2.d, who), '直接代班'); assert.strictEqual(M.swd[q2.id].v, 'y');
  // 公告後不能再填預班
  assert(/班表已經公告/.test(await txt()));
  // 還原版本
  await go('grid'); await p.click('[data-act=edit]'); await go('out'); await p.click('[data-act=verUse]'); await saved(); assert.deepStrictEqual(db['roster/' + ym].asg, db['roster/' + ym + '/ver'].items[0].asg);
  // 月曆、年度統計、設定
  await go('grid'); await p.click('[data-act=edit]'); await p.click('[data-act=view][data-v=cal]'); assert.strictEqual(await p.locator('.cal.big > div').count(), nd); await shot('cal'); await p.setViewportSize({ width: 390, height: 844 }); await shot('cal-m'); { const w = await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tabs,.gwrap')).slice(0, 5).map(e => e.tagName + '.' + e.className + ' ' + e.innerText.slice(0, 30))); assert.deepStrictEqual(w, [], '手機不左右捲') }; await go('my'); await shot('my-m'); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1)); await p.setViewportSize({ width: 1200, height: 900 });
  await go('stats'); await p.click('[data-act=year]'); await p.waitForSelector('#yrT'); assert.strictEqual(await p.locator('#yrT tbody tr').count(), 8); assert(/估計工時/.test(await txt())); await shot('stats');
  await go('rule'); await p.fill('[data-ch=apart]', '測甲+測乙，不認識'); await p.click('h1'); await p.fill('[data-ch=pts][data-f=hol]', '3'); await p.click('h1'); await go('set'); await p.fill('[data-f=nodow][data-id=r2]', '三x'); await p.click('h1'); await saved(); await shot('set');
  const C = db['roster/cfg']; assert.deepStrictEqual(C.rules.apart, [['r0', 'r1']]); assert.strictEqual(C.res.r2.nodow, '三'); assert.strictEqual(C.rules.pts.hol, 3); assert.strictEqual(C.rules.swAuto, true);
  await go('grid'); await p.click('[data-act=edit]'); const wed = [...Array(nd)].map((_, i) => i + 1).find(d => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, d).getDay() === 3); assert(await p.evaluate(d => document.querySelector(`td[data-c="${d}|r2"]`).classList.contains('x'), wed), '固定不值');
  // 📜 規則：不用按編輯就能改；強度、自訂約定、修改紀錄；別人剛改過的不會被蓋掉
  await p.click('[data-act=edit]'); await go('rule'); await p.selectOption('[data-ch=imp][data-f=we]', '3'); await saved(); assert.strictEqual(db['roster/cfg'].rules.imp.we, 3);
  { const o = JSON.parse(JSON.stringify(db['roster/cfg'])); o.rules.gap = 3; o.ts = Date.now() + 5; db['roster/cfg'] = o } await p.fill('[data-f=satMax]', '3'); await p.click('h1'); await saved(); assert.strictEqual(db['roster/cfg'].rules.gap, 3, '別人改的要保留'); assert.strictEqual(db['roster/cfg'].rules.satMax, 3);
  await p.fill('#xrNew', '<i>假約定</i>'); await p.click('[data-act=xrAdd]'); await saved(); assert.strictEqual(db['roster/cfg'].xr[0].t, '<i>假約定</i>'); assert(/週六出勤上限：2 → 3/.test(await txt()), '修改紀錄'); await shot('rule'); await go('grid'); assert(/<i>假約定<\/i>/.test(await txt()), '班表下面要提醒');
  await p.setViewportSize({ width: 390, height: 844 }); await go('rule'); await shot('rule-m'); assert.deepStrictEqual(await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tabs,.gwrap')).slice(0, 5).map(e => e.outerHTML.slice(0, 80))), [], '手機不橫向溢出'); await p.setViewportSize({ width: 1280, height: 900 });
  // 外科部 ICU 缺 → 自動排班 → 週六人力
  await go('set'); await p.click('[data-act=edit]'); await p.fill('#gapTxt', '4BI：1、3、5\n8 3BI前'); await p.click('[data-act=gaps]'); await saved(); assert.deepStrictEqual([1, 2, 3, 8].map(d => db['roster/' + ym].need[d].icu), [['4BI'], [], ['4BI'], ['3BI前']]); await shot('set2');
  const sat = [...Array(nd)].map((_, i) => i + 1).filter(d => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, d).getDay() === 6); await go('my'); await iam(3); await p.click('[data-act=myb][data-v=s]').catch(() => {});
  await go('sat'); await p.click('[data-act=b2][data-v=off]'); await p.click(`td[data-sat="${sat[1]}|r3"]`); await p.click('[data-act=satRun]'); await saved(); const Z = db['roster/' + ym].sat[sat[1]]; assert(Z && Z.h.length === 1 && !Z.f.concat(Z.h).includes('r3'), '不能出勤的不排'); await shot('sat');
  await p.setViewportSize({ width: 390, height: 844 }); await shot('sat-m'); await p.setViewportSize({ width: 1280, height: 900 });
  // 名單：fellow 也能排、外run 的 R1／R2 也在；年度 run 表（貼上、點格子、上傳 CSV）；上個月底手動填；ICU 缺上傳
  { const o = JSON.parse(JSON.stringify(db['common/people'])); o.people.push({ id: 'f1', n: '測飛', full: '假測飛', role: 'F', lv: 'Fellow', on: true }, { id: 'j1', n: '測壬', full: '假測壬', role: 'R', lv: 'R1', on: false }); o.ts = Date.now(); db['common/people'] = o } await p.goto(B + 'roster.html#t=set&m=' + ym); await p.reload(); await p.waitForSelector('#runBox'); await p.waitForTimeout(300); assert(!await p.evaluate(() => document.querySelector('#runBox').open), '少用的收起來');
  assert(/假測飛/.test(await txt()) && /假測壬 R1・外run/.test(await txt()), await p.locator('#runBox').innerText());
  p.removeAllListeners('dialog'); p.on('dialog', d => d.accept().catch(() => {}));
  const [y, mo] = ym.split('-').map(Number), tm = new Date().toISOString().slice(0, 7);
  await p.setInputFiles('[data-ch=runFile]', { name: 'run.csv', mimeType: 'text/csv', buffer: Buffer.from(`姓名,${y}/${mo},${tm.replace('-', '/')},2030/5\n假測壬,泌尿,GU,GS`) }); await saved(); await p.waitForTimeout(300);
  assert.strictEqual(db['roster/cfg'].run.j1[ym], 1); assert.strictEqual(db['roster/cfg'].run.j1['2030-05'], 0); assert(!/假測壬 R1・外run/.test(await txt()));
  assert(/本月名冊不一致/.test(await txt())); await p.click('[data-act=runOn]'); await saved(); assert.strictEqual(db['common/people'].people.find(x => x.id === 'j1').on, true, '按了才更新名冊');
  await p.click(`td[data-run="j1|${ym}"]`); await saved(); assert.strictEqual(db['roster/cfg'].run.j1[ym], 0);
  await p.setInputFiles('[data-ch=gapFile]', { name: 'icu.csv', mimeType: 'text/csv', buffer: Buffer.from('日期,4BI,3BI前\n2,GS,泌尿\n4,GU,') }); await p.waitForTimeout(300); assert.strictEqual(await p.inputValue('#gapTxt'), '4BI：4\n3BI前：2'); await shot('set3');
  await p.click('[data-act=advO]'); await p.selectOption('[data-f=slv][data-id=r1]', 'R6'); await saved(); assert.strictEqual(await p.inputValue('[data-f=w][data-id=r1]'), '0.7');
  await go('grid'); if (!/編輯中/.test(await txt())) await p.click('[data-act=edit]'); if (await p.locator('#pvBox:not([open])').count()) await p.click('#pvBox summary'); assert(/請填最後 3 天/.test(await p.locator('#pvBox').innerText())); await p.fill('[data-ch=pv][data-k="0"]', '測丙'); await p.click('h1'); await saved(); assert.deepStrictEqual(db['roster/' + ym].pv[0], ['r2']); await shot('prev');
  await go('sat'); assert(/外run/.test(await p.locator('table.g thead').innerText())); await shot('sat2'); assert(!/假測飛/.test(await p.locator('table.g thead').innerText()), 'Fellow 不排週六');
  { const s1 = [...Array(nd)].map((_, i) => i + 1).filter(d => new Date(y, mo - 1, d).getDay() === 6)[1]; await p.fill(`[data-ch=satn][data-d="${s1}"][data-f=nf]`, '0'); await p.click('h1'); await p.click('[data-act=satRun]'); await saved(); assert.strictEqual(db['roster/' + ym].sat[s1].nf, 0); assert.strictEqual(db['roster/' + ym].sat[s1].f.filter(i => !db['roster/' + ym].sat[s1].m[i]).length, 0, '那天不需要全天'); await shot('sat3');
    db['config/main'] = db['config/main'] || { cfg: { res: [] }, ts: 1 }; await p.click('[data-act=satBoard]'); await saved(); const b = db['config/main'].cfg.sat[ym + '-' + String(s1).padStart(2, '0')]; assert(b && Object.values(b.ppl).every(v => /^(full|opd|duty)$/.test(v)), '套用到調度板');
    db['meeting/cal'] = { ts: 1, duty: { [ym]: { ts: 5, sat: { [s1]: { or: ['測甲', '測乙'], opd: ['測丙'] } } } } }; await p.reload(); await p.waitForSelector('[data-act=satImp]'); await p.click('[data-act=satImp]'); await saved(); const z = db['roster/' + ym].sat[s1]; const two = ((db['roster/' + ym].asg[s1] || {}).or || []).filter(Boolean), F = ['r0', 'r1'].filter(i => !two.includes(i)); assert.deepStrictEqual([z.f, z.h, z.nf, z.nh], [F, ['r2'], F.length + two.length, 1], '帶入人力表（當天二線另外算一個全天）');
    const s2 = s1 + 7, sun = s2 + 1; await p.fill('#sxTxt', `${mo}/${s2}: 假測甲 假測乙(年休) 沒這人`); await p.click('[data-act=sxPaste]'); await saved(); let M2 = db['roster/' + ym]; assert.deepStrictEqual([M2.sx.r0[s2], M2.sx.r1[s2]], [1, '年休'], '貼上調查'); assert(/沒這人/.test(await p.locator('main').innerText().catch(() => p.innerText('body'))));
    await p.fill('#evD', String(s2)); await p.fill('#evN', '半年會'); await p.click('[data-act=evAdd]'); await saved(); assert.strictEqual(db['roster/' + ym].ev[s2], '半年會');
    assert.strictEqual(await p.inputValue(`[data-ch=satn][data-d="${s2}"][data-f=nf]`), '0', '活動日不需要全天'); await p.click('[data-act=satRun]'); await saved(); M2 = db['roster/' + ym]; assert(!M2.sat[s2].f.length && M2.sat[s2].h.length <= 1 && !M2.sat[s2].h.some(i => ['r0', 'r1'].includes(i)), '活動日最多一人'); await shot('sat4') }
  // 年休貼上的那天也不能值班；過年班抽籤、年休抽籤 → 休假登記
  { const L = await p.evaluate(() => { const m = MON(), id = Object.keys(m.sx).find(i => Object.values(m.sx[i]).includes('年休')); return Object.keys(m.sx[id]).filter(d => m.sx[id][d] === '年休').every(d => reqAll().req[id][d] === 'x') }); assert(L, '年休＝不能值班');
    db['config/main'].cfg.leaves = [{ r: 'r5', type: '請假', from: '2099-01-01', to: '2099-01-02', half: 'all' }];
    await go('lv'); for (const [f, v] of [['a', ym + '-04'], ['s', ym + '-08'], ['b', ym + '-10']]) { await p.fill(`[data-ch=cnyf][data-f=${f}]`, v); await p.click('h1') } await p.click('[data-act=cnyDraw]'); await saved();
    const cy = Object.values(db['roster/cfg'].lv.cny)[0], G = Object.values(cy.g), na = G.filter(x => x === 'a').length; assert.strictEqual(G.length, 9); assert(na >= 4 && na <= 5); assert(!cy.g.f1, 'Fellow 不抽');
    const one = Object.keys(cy.g).find(i => cy.g[i] === 'a'); assert.strictEqual(await p.evaluate(i => reqAll().req[i][9], one), 'x', '前段的人後段不排');
    // 貼外科部的結果（主要用法）；沒人想值的班抽一個
    await p.fill('#cnyTxt', '前段：假測甲\n後段：假測乙、沒這人'); await p.click('[data-act=cnyPaste]'); await saved(); { const g = Object.values(db['roster/cfg'].lv.cny)[0].g; assert.deepStrictEqual([g.r0, g.r1], ['a', 'b']) } assert(/名冊找不到：沒這人/.test(await txt()));
    await p.fill('#lvTxt', '假測丙 2098/3/1-3/14'); await p.click('[data-act=lvPaste]'); await saved(); assert.deepStrictEqual(db['config/main'].cfg.leaves.pop(), { r: 'r2', type: '年休', from: '2098-03-01', to: '2098-03-14', half: 'all', src: '外科部抽籤' });
    await p.fill('[data-ch=pkd]', '20'); await p.press('[data-ch=pkd]', 'Tab'); await p.waitForSelector('[data-ch=pkw]'); for (const i of await p.evaluate(() => [...document.querySelectorAll('[data-ch=pkw]:checked')].map(e => e.dataset.id))) await p.click(`[data-ch=pkw][data-id=${i}]`); await p.check('[data-ch=pkw][data-id=r6]'); await p.click('[data-act=pkGo]'); await shot('lv2'); await p.click('[data-act=pkSet]'); await saved(); assert(db['roster/' + ym].asg[20].or.includes('r6'), '抽到的人排進班表'); assert(db['roster/cfg'].rlog.some(x => /抽籤 .*假?測庚/.test(x.s)), '抽籤有紀錄');
    await p.click('#alBox summary'); await p.click('[data-act=alOrd]'); await p.click('[data-act=alDraw]'); await saved(); const al = db['roster/cfg'].lv.al; assert.strictEqual(al.ord.length, 9); assert.strictEqual(new Set(Object.values(al.pick)).size, 9, '每段一人'); await shot('lv');
    await p.click('[data-act=alPush]'); await saved(); const V = db['config/main'].cfg.leaves; assert.strictEqual(V.length, 10); assert(V.some(l => l.r === 'r5' && l.type === '請假'), '別的休假不動'); await p.click('[data-act=alPush]'); await saved(); assert.strictEqual(db['config/main'].cfg.leaves.length, 10, '重按不會重複');
    await p.setViewportSize({ width: 390, height: 844 }); await shot('lv-m'); assert.deepStrictEqual(await p.evaluate(() => [...document.querySelectorAll('body *')].filter(e => e.getBoundingClientRect().right > innerWidth + 1 && !e.closest('.tabs,.gwrap')).slice(0, 5).map(e => e.outerHTML.slice(0, 90))), []); await p.setViewportSize({ width: 1280, height: 900 }) }
  await go('bal'); assert(/假測壬/.test(await txt()));
  // 匯入班表前自動留一份目前的班（跟最新版本一樣就不重複存）
  { const V = () => db['roster/' + ym + '/ver'].items, imp = async t => { await go('out'); if (!await p.evaluate(() => edit)) { await go('grid'); await p.click('[data-act=edit]'); await go('out') } await p.fill('#pasteGrid', t); await p.click('[data-act=pasteImport]'); await saved() };
    await imp('日期\t測甲\t測乙\n1\t值\t\n2\t\t值'); const a1 = JSON.parse(JSON.stringify(db['roster/' + ym].asg));
    await imp('日期\t測甲\t測乙\n1\t\t值\n2\t值\t'); assert.strictEqual(V()[0].n, '匯入前（自動排）'); assert.deepStrictEqual(V()[0].asg, a1, '存的是匯入前的班'); assert.notDeepStrictEqual(db['roster/' + ym].asg, a1);
    await go('out'); await p.click('[data-act=verSave]'); await saved(); const n1 = V().length; await imp('日期\t測甲\t測乙\n1\t值\t'); assert.strictEqual(V().length, n1, '跟最新版本一樣不重複存') }
  assert.deepStrictEqual(errs, []); console.log('排班整頁測試通過');
});
