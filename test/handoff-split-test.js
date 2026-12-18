// 交班網站「貼上整理好的交班文字 → 拆到 7 欄」（handoff.html 的 hoSplit）測試：只用假資料。node test/handoff-split-test.js
const fs = require('fs'), path = require('path'), assert = require('assert'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'handoff.html'), 'utf8');
const src = html.slice(html.indexOf('function hoSplitAll('), html.indexOf('function fval('));
const ctx = {}; vm.createContext(ctx); vm.runInContext("const L=s=>String(s||'').replace(/\\r/g,'').split('\\n').map(x=>x.trim()).filter(Boolean);" + src, ctx);
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

// 病歷匯出草稿（預住院、有刀表）
const a = ctx.hoSplit(['```', '5008C', '王小明44M', '00000001', 'HTN, DM', '# BPH with AUR TPV=55.3cc', '8/1 W15.2 Hb13.5 Cr2.8 11/20 W8.3 Hb13.6 Cr0.83 K4.16', '12/15 08:30 TURP + Cystoscopy', '```'].join('\n'));
ok(a.bed === '5008C' && a.nm === '王小明 44M' && a.mrn === '00000001', '前三行: ' + JSON.stringify(a));
ok(a.c1 === 'HTN, DM' && a.c2 === '# BPH with AUR TPV=55.3cc', 'Underlying→Past history、# →Present illness');
ok(a.c5 === '8/1 W15.2 Hb13.5 Cr2.8 11/20 W8.3 Hb13.6 Cr0.83 K4.16', '抽血→Exam, lab');
ok(a.c4 === '12/15 TURP + Cystoscopy\n08:30' && a.c6 === '', '刀表排的手術→Treatment（M/D 術式＋台序，調度板對刀用）: ' + JSON.stringify(a.c4));

// A+我要問 的輸出（住院中格式、有管路、抗生素、培養、Plan）
const b = ctx.hoSplit(['5008C', '張測試44M', '00000003', 'HTN', "# R't mid-ureter stone, flank pain and fever", 'P(R): 550->200(50)', "10/28 R't P -> 10/29 R't URS-SM", 'Cefuroxime D2', '10/27 W15.2 Hb13.5 Cr2.8 10/29 W8.31 Hb13.6 Cr0.83 K4.16', '10/28 Urine GS: GPC', '10/30 06:00 lab 10/30 15:00 Cystography P(R) ? F ?'].join('\n'));
ok(b.c3 === 'P(R): 550->200(50)', '管路→Drain');
ok(b.c4 === "10/28 R't P -> 10/29 R't URS-SM\nCefuroxime D2", '手術時間線＋抗生素→Treatment: ' + JSON.stringify(b.c4));
ok(b.c5.split('\n').length === 2 && /GS: GPC/.test(b.c5), '抽血＋培養→Exam, lab');
ok(b.c6 === '10/30 06:00 lab 10/30 15:00 Cystography P(R) ? F ?', 'Plan 行不被當成刀表手術: ' + JSON.stringify(b));

// 沒填的 [ ] 佔位行略過
const c = ctx.hoSplit('[床號]\n陳測試 70 男\n00000002\n[Underlying]\n# PCa\n[Plan：預計術式／日期]');
ok(c.nm === '陳測試 70M' && c.c1 === '' && c.c6 === '' && c.bed === '', '佔位行略過、男→M');
// 病歷匯出書籤（不用 AI）的【欄名】格式：兩位接在一起
const E = require('../epr/handoff.js');
const mk = (no, nm, d) => E.rowText({ cells: [`${d}\n${nm}\n${no}`, 'HTN、DM\ns/p 2024-05 URS', '# BPH TPV=48cc\n〔11/20 泌尿科〕weak stream', '', `${d} TURP\nTF 1`, '11/20 W8.1 Hb13.0', 'arrange TURP'] });
const all = ctx.hoSplitAll(mk('00000001', '王小明 44M', '12/15') + '\n' + mk('00000002', '陳測試 70M', '12/16'));
ok(all.length === 2 && all[0].d === '12/15' && all[0].nm === '王小明 44M' && all[0].mrn === '00000001' && all[1].d === '12/16', '標記格式拆成兩位: ' + JSON.stringify(all.map(x => [x.d, x.nm, x.mrn])));
ok(all[0].c1 === 'HTN、DM\ns/p 2024-05 URS' && all[0].c3 === '' && all[0].c4 === '12/15 TURP\nTF 1' && all[0].c6 === 'arrange TURP', '各欄照標記放');
ok(ctx.hoSplit(mk('00000001', '王小明 44M', '12/15')).c2 === '# BPH TPV=48cc\n〔11/20 泌尿科〕weak stream', '單一位也認得標記格式');
// 再按一次「拆到各欄」（或院內 AI 整理後又拆一次）：已經在欄位裡的行不再加
ok(ctx.hoPutLines('', 'HTN\nDM') === 'HTN\nDM', '空欄直接填');
ok(ctx.hoPutLines('HTN\nDM', 'HTN\nDM') === 'HTN\nDM', '同樣內容再拆一次不重複');
ok(ctx.hoPutLines('HTN\nDM\n', 'ＨＴＮ\nDM  \nCKD\nCKD') === 'HTN\nDM\nCKD', '全形、空白不同也算同一行，只補新的');
ok(ctx.hoPutLines('自己打的', '') === '自己打的', '沒有新內容不動');
console.log('交班文字拆欄測試通過 ' + n + ' 項');
