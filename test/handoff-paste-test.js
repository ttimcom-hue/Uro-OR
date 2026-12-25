// 交班網站：一次貼上好幾位（病歷匯出書籤的【欄名】格式）時，自動帶入癌症討論會資料；病人卡片的「🔗 病歷」開內建的病歷網址。只用假資料。
// 執行：node test/handoff-paste-test.js（需要 playwright；沒有就略過）
const path = require('path'), assert = require('assert');
let chromium; try { ({ chromium } = require('playwright')); } catch (e) { console.log('（沒有 playwright，略過）'); process.exit(0); }
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const AUTH_STUB = `window.AUTH={init(){},known:()=>true,need:()=>false,body:x=>x,ready:Promise.resolve(),expired(){},lockCard:()=>'',badge:()=>''};`;
const CANCER = { '90000001': { trk: [{ mtg: '12/10', dx: 'PCa cT2', concl: 'RARP', todo: '術前 PSA' }], dv: { psa: '8.1' } } };
const paste = ['【床號／姓名／病歷號】', '12/20', '測試甲 66M', '90000001', '【Past history】', 'HTN', '【Present illness】', '# high PSA', '【Drain】', '', '【Treatment】', '12/20 SP RARP', '【Exam, lab】', '', '【Plan】', 'keep',
  '【床號／姓名／病歷號】', '12/20', '測試乙 70M', '90000002', '【Past history】', 'DM', '【Present illness】', '# BPH', '【Drain】', '', '【Treatment】', '12/20 TURP', '【Exam, lab】', '', '【Plan】', ''].join('\n');

(async () => {
  const b = await chromium.launch(), p = await b.newPage(), adds = [], looks = [], errs = []; let withCur = false;
  p.on('pageerror', e => errs.push(e.message)); p.on('dialog', d => d.type() === 'prompt' ? d.accept('b99999') : d.accept());
  await p.route('**/auth.js*', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: AUTH_STUB }));
  await p.route('https://script.google.com/**', r => {
    let body = {}; try { body = JSON.parse(r.request().postData() || '{}'); } catch (e) {}
    const doc = { cur: withCur ? [{ c: ['5008C\n測試甲 66M\n90000001', 'HTN', '# x', '', '', '', ''] }] : [], up: [], months: [], upNotes: [], cancer: {}, url: '' };
    let value = { doc, me: { who: '測試' } };
    if (body.op === 'lookup') { looks.push(body.mrn); value = { cancer: CANCER[body.mrn] || null, prev: body.mrn === '90000002' ? [{ m: '2026-10', c: ['5008C\n測試乙 70M\n90000002', 'DM', '# BPH with AUR\nold note', '', '10/3 TURP\nTF 1', '', ''] }, { m: '2025-01', c: ['', '', '# OLDPREV', '', '', '', ''] }] : [] }; }
    if (body.op === 'row') adds.push(body.row);
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify({ ok: true, value }) });
  });
  await p.goto('file://' + path.join(__dirname, '..', 'handoff.html'));
  await p.waitForSelector('[data-act=newopen][data-t=cur]');
  await p.click('[data-act=newopen][data-t=cur]');
  await p.click('[data-form="new_cur"] details summary');
  await p.fill('[data-form="new_cur"] .hoPaste', paste);
  await p.click('[data-form="new_cur"] [data-act=hopaste]');
  for (let i = 0; i < 40 && adds.length < 2; i++) await p.waitForTimeout(100);
  ok(adds.length === 2, '兩位都加入: ' + adds.length);
  ok(looks.includes('90000001') && looks.includes('90000002'), '每位都查病歷號: ' + looks);
  const a = adds[0].next, c = adds[1].next;
  ok(/# high PSA\n【癌症討論會 12\/10】PCa cT2/.test(a[2]) && /結論：RARP/.test(a[2]) && /PSA 8\.1/.test(a[2]), '有討論會資料的帶進 Present illness: ' + JSON.stringify(a[2]));
  ok(/keep\n【討論會注意】術前 PSA/.test(a[6]), '討論會注意帶進 Plan: ' + JSON.stringify(a[6]));
  ok(c[2] === '# BPH\n前次住院 2026-10：BPH with AUR; 10/3 TURP' && !/癌症|OLDPREV/.test(c.join()), '以前住院過的帶入最近一次（診斷、Treatment、月份），沒有討論會資料的不帶: ' + JSON.stringify(c[2]));
  ok(!/前次住院/.test(a[2]), '沒住過院的不寫前次住院');
  // 🔗 病歷：第一次問人事號（存起來），網址只換人事號與病歷號
  withCur = true; await p.reload();
  await p.waitForSelector('[data-act=epr][data-v="90000001"]');
  const opened = []; await p.exposeFunction('__open', u => opened.push(u)); await p.evaluate(() => { window.open = u => { window.__open(u); }; });
  await p.click('[data-act=epr][data-v="90000001"]'); await p.waitForTimeout(200);
  ok(opened[0] === 'https://ykmrs2.chimei.org.tw/EPR/#/index?iuser=B99999&CC=Z0THzBXeMBg&ihosp=10&from=3000&ipatient=90000001', '病歷網址: ' + opened[0]);
  ok(await p.evaluate(() => JSON.parse(localStorage.getItem('or:eprIuser'))) === 'B99999', '人事號記住');
  ok(!errs.length, '沒有頁面錯誤: ' + errs.join('; '));
  await b.close();
  console.log('交班網站貼上（癌症討論會）測試通過 ' + n + ' 項');
})().catch(e => { console.error(e); process.exit(1); });
