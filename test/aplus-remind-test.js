// 入院提醒（aplus-ext/remind.js）＋病歷匯出交班單的 remindOf（epr/handoff.js）。全部是假資料。
// 用法：node test/aplus-remind-test.js
const assert = require('assert'), fs = require('fs'), path = require('path');
const R = require('../aplus-ext/remind.js');
const H = require('../epr/handoff.js');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const T = '2026-12-18';
const msgs = l => l.map(x => x.msg).join('\n');
const run = (cells, extra) => R.remind(R.fromCells(cells, T, extra));

// 日期：西元、民國、年-月、月/日（過去的紀錄比今天晚算去年；排程一個月內算今年）
ok(R.dateIn('2026/05/02 CT', T, true) === '2026-05-02', '西元年');
ok(R.dateIn('115-10-27 CT', T, true) === '2026-10-27', '民國年');
ok(R.dateIn('s/p 2024-03 TURBT', T, true) === '2024-03-01', '年-月');
ok(R.dateIn('12/30 CT', T, true) === '2025-12-30', '過去紀錄的月/日比今天晚 → 去年');
ok(R.dateIn('12/30 TURBT', T, false) === '2026-12-30', '排程的月/日在一個月內 → 今年');
ok(R.dateIn('W9.1 Hb12', T, true) === '', '沒有日期');

// 即將入院：手術日從第 1 格取；抗凝血藥附 ACCP 天數與最後一劑日期
const up = ['12/20\n測試甲 70M\n00000001', 'HTN, CAD s/p PCI, on Plavix', '# bladder tumor, hematuria\n2026/05/02 CT: bladder mass 2cm', '', '12/20 TURBT', '12/1 W8 Hb12 Cr1.0\nU/C: E. coli >10^5', 'f/u CT 3 months'];
ok(R.fromCells(up, T).admit === '2026-12-20', '手術日＝第 1 格的 12/20');
const a = run(up), am = msgs(a);
ok(/Clopidogrel。ACCP 2022：術前停 5 天（手術 12\/20：最後一劑 12\/14）/.test(am), 'Plavix → Clopidogrel 停 5 天、最後一劑 12/14: ' + am);
ok(a.find(x => x.k === 'ac').need === true, '抗凝血藥一律請確認');
ok(/術前影像（血尿、腫瘤）：最近 CT 2026\/5\/2（7 個月前），超過半年/.test(am), '血尿＋腫瘤：最近影像超過半年 → 請確認: ' + am);
ok(/門診寫過的影像安排：f\/u CT 3 months/.test(am), '列出已經寫的影像安排');
ok(/尿液培養有菌/.test(am), 'U/C 有菌');
ok(!/癌症追蹤/.test(am), '只是腫瘤、還沒有病理 → 不當成癌症追蹤');

// 其他抗凝血藥：天數範圍、DOAC、Aspirin（續用為主）、指引沒有天數的藥
const b = msgs(R.remind({ today: T, admit: '2026-12-24', notes: [{ text: 'Brilinta 90mg bid\nEliquis 5mg bid\nPradaxa\nBokey 100mg qd\nPletaal 50mg' }] }));
ok(/Ticagrelor。ACCP 2022：術前停 3–5 天（手術 12\/24：停 3 天最後一劑 12\/20、停 5 天最後一劑 12\/18）/.test(b), 'Ticagrelor 3–5 天: ' + b);
ok(/Apixaban。ACCP 2022：高出血風險術前停 2 天、低／中停 1 天（eGFR ≥ 50）（手術 12\/24：高出血風險最後一劑 12\/21）/.test(b), 'DOAC 依出血風險');
ok(/Dabigatran.*eGFR < 50 改停 4 天／3 天/.test(b), 'Dabigatran 腎功能差要停更久');
ok(/Aspirin。ACCP 2022：多數病人建議續用；若要停，停 ≤ 7 天/.test(b), 'Aspirin');
ok(/Cilostazol。指引沒有停藥天數/.test(b), 'Cilostazol 不寫天數');
ok(!/最後一劑/.test(msgs(R.remind({ today: T, notes: [{ text: 'Warfarin 3mg' }] }))), '不知道手術日 → 只寫天數不算日期');
// 只寫「抗凝血藥」沒有藥名 → 只提示確認停藥，不寫天數；寫「無抗凝血藥」不提示
ok(/看不出是哪一種：確認抗凝血藥停藥/.test(msgs(R.remind({ today: T, notes: [{ text: 'on anticoagulant (外院)' }] }))), '沒有藥名');
ok(!R.remind({ today: T, notes: [{ text: 'BPH, no anticoagulant' }] }).length, '「no anticoagulant」不提示');
ok(!R.remind({ today: T, notes: [{ text: 'IV line heparin lock flush' }] }).length, '管路沖洗的 heparin 不算');

// 癌症病人：上次追蹤影像多久以前；沒看到影像 → 請確認；灌藥、化療、ADT 的 course
const ca = R.remind({ today: T, notes: [{ d: '2026-11-10', text: 'C67.9 bladder cancer s/p TURBT\nBCG 11/3 6th\n2026/06/01 CT: no recurrence' }] }), cm = msgs(ca);
ok(/癌症追蹤影像：上次 CT 2026\/6\/1（6 個月前），入院是否順便安排追蹤影像/.test(cm), '癌症追蹤影像: ' + cm);
ok(/膀胱灌藥（BCG）：上次 2026\/11\/3。入院期間是否順便做 course/.test(cm), 'BCG course');
const ca2 = msgs(R.remind({ today: T, notes: [{ d: '2026-12-01', text: 'RCC s/p RN 2024/03\nCT: stable' }] }));
ok(/上次 12\/1 門診記載 CT（不到 1 個月前）/.test(ca2), '影像沒寫日期 → 用門診日期並寫明: ' + ca2);
ok(!/入院是否順便安排/.test(ca2), '一個月內做過 → 不用確認');
ok(/資料裡沒看到 CT／MRI／骨掃描 的日期/.test(msgs(R.remind({ today: T, notes: [{ text: 'PCa cT2N0M0' }] }))), '癌症沒看到影像日期');
const ch = msgs(R.remind({ today: T, notes: [{ text: '11/20 Keytruda C3D1\n10/15 Eligard 45mg' }] }));
ok(/免疫治療（Keytruda）：上次 2026\/11\/20/.test(ch) && /ADT 針劑（Eligard）：上次 2026\/10\/15/.test(ch), '免疫治療、ADT 針劑: ' + ch);
ok(!/化療/.test(msgs(R.remind({ today: T, notes: [{ text: 'refused chemo' }] }))), '拒絕化療不提示');
ok(!R.remind({ today: T, notes: [{ text: 'no evidence of malignancy' }] }).length, '排除惡性不算癌症');

// 其他：洗腎、心律調節器；尿液培養沒長菌不提示
const ot = msgs(R.remind({ today: T, notes: [{ text: 'ESRD on hemodialysis M/W/F\npacemaker' }] }));
ok(/洗腎/.test(ot) && /心律調節器/.test(ot), '洗腎、心律調節器');
ok(!R.remind({ today: T, notes: [{ text: 'U/C: no growth' }] }).length, 'U/C 沒長菌');

// 什麼都沒有 → 空的
ok(!run(['5099A\n測試乙', 'HTN', '# R ureter stone', 'F', '11/28 R URS', '11/28 W9.1', '']).length, '一般結石病人沒有提醒');
// 半年以前的就診：藥物不算（可能早就停了）
ok(!R.remind({ today: T, notes: [{ d: '2025-01-01', text: 'Plavix 75mg', old: true }] }).length, '很久以前的用藥不提示');
ok(R.line({ need: true, msg: 'x' }) === '☐ x' && R.line({ need: false, msg: 'y' }) === '• y', '顯示用的一行');

// 病歷匯出交班單：提醒加在 Plan 欄最後（⚑ 開頭），原本的 row 不改；排的手術日期用來算最後一劑
const secs = [
  { title: '基本資料', body: ['病歷號：00000009', '姓名：測試丙', '性別：男', '出生日期：1950-01-01'] },
  { title: '就診1：2026-12-01 門診 泌尿科 醫師甲', body: ['■ 門診病歷', '主訴：gross hematuria', '診療計劃：arrange TURBT', '藥品資料', '| Plavix 75mg | 1 | QD |'] }
];
const base = H.row(secs, { today: T, or: [{ no: '00000009', date: '2026-12-22', time: 'TF:1', ops: ['TURBT'] }] });
const rm = H.remindOf(base, secs, { today: T });
ok(rm.list.some(x => /Clopidogrel.*最後一劑 12\/16/.test(x.msg)), '就診原文的 Plavix、刀表的 12/22: ' + msgs(rm.list));
ok(rm.row.cells[6].split('\n').some(l => /^⚑ 術前影像（血尿、腫瘤）：資料裡沒看到/.test(l)), 'Plan 欄最後有 ⚑ 提醒: ' + rm.row.cells[6]);
ok(!/⚑/.test(base.cells[6]), '原本的 row 不改');
ok(!/【/.test(rm.row.cells[6].split('⚑').slice(1).join('')), '提醒行不用【】，交班網站拆欄不會被打亂');
ok(H.remindOf({ no: 'x', cells: ['', '', '', '', '', '', 'keep'], or: [] }, [], { today: T }).row.cells[6] === 'keep', '沒有提醒 → Plan 不變');

// 術後常規（postop，出處：科內 Notion「泌尿科病房守則」）：Treatment 欄「M/D 術式」→ 術後第幾天的建議
const po = c4 => R.postop({ today: T, ops: R.opsOfCells(['', '', '', '', c4, '', ''], T) });
ok(R.opsOfCells(['', '', '', '', '12/16 TURBT\nCefazolin D3\n12/20 TURP', '', ''], T).length === 2, 'Treatment 欄只取「M/D 術式」行');
const bt = msgs(po('12/16 TURBT'));
ok(/TURBT（12\/16，今天 POD2）：拔 Foley：OP 沒刮到 muscle → POD2（12\/18）可拔；有刮到 muscle → 至少放 5 天（POD5＝12\/21）/.test(bt), 'TURBT 拔 Foley: ' + bt);
ok(!/24 小時內膀胱灌藥/.test(bt), 'POD2 不再提即刻灌藥');
const bt0 = msgs(po('12/18 TURBT'));
ok(/POD0）：T0–T1：術後 24 小時內膀胱灌藥/.test(bt0) && /POD1（12\/19）停 irrigation/.test(bt0), 'TURBT 當天：灌藥、POD1 停 irrigation: ' + bt0);
ok(!po('12/10 TURBT').length, 'TURBT POD8 → 不再顯示');
ok(!po('12/22 TURBT').length, '還沒開的刀 → 沒有術後常規');
const us = msgs(po("12/17 R't URS + DJ"));
ok(/URS（12\/17，今天 POD1）：拔 Foley：POD1（12\/18）起，尿透光/.test(us) && /Double J：若有放/.test(us), 'URS 隔天可拔 Foley、DJ 提醒: ' + us);
const ri = msgs(po('12/17 RIRS'));
ok(/RIRS.*urosepsis/.test(ri) && !/URS（/.test(ri) && /Double J/.test(ri), 'RIRS：注意 urosepsis，不套 URS-SM 的拔管: ' + ri);
ok(/TURP（12\/17，今天 POD1）：術後兩天內不能下床/.test(msgs(po('12/17 TURP'))) && /Release Foley Traction/.test(msgs(po('12/17 TURP'))), 'TURP：兩天內不下床、traction');
ok(!/下床/.test(msgs(po('12/16 TURP'))), 'TURP POD2 不再提不能下床');
const nu = msgs(po('12/15 RANU'));
ok(/NU（12\/15，今天 POD3）：CWV < 50 mL\/day 才拔；Foley 通常 POD5–7（12\/20–12\/22）拔/.test(nu), 'NU：CWV、Foley POD5–7: ' + nu);
ok(/Partial nephrectomy.*下床後通常就可以拔 Foley/.test(msgs(po('12/17 RAPN'))), 'Partial nephrectomy');
ok(/adrenal insufficiency/.test(msgs(po('12/15 Lap adrenalectomy'))), 'Adrenalectomy');
ok(/re-on Foley 找學長用 guidewire/.test(msgs(po('12/10 RARP'))), 'RARP');
ok(/TRUS 切片.*小心血便/.test(msgs(po('12/17 TRUS Bx'))), 'TRUS 切片');
ok(!po('12/17 PCNL').length && !po('12/17 RARN').length, 'Notion 沒寫的術式不加');
// 科內常規（Tim 2026-12-18 口述）：TURP、TUEP POD1 停 irrigation、POD2 單沖拔尿管；RARP 週二開 → 週五、週四開 → 下週一 cystography
ok(/TUEP（12\/17，今天 POD1）：POD1（12\/18）停 irrigation；POD2（12\/19）單沖、拔尿管〔科內常規〕/.test(msgs(po('12/17 TUEP'))), 'TUEP: ' + msgs(po('12/17 TUEP')));
ok(/TURP（12\/16，今天 POD2）：POD2（12\/18）單沖、拔尿管/.test(msgs(po('12/16 TURP'))), 'TURP POD2 單沖拔尿管');
ok(/Cystography：週二開刀 → 週五（12\/18，POD3）做〔科內常規〕/.test(msgs(po('12/15 RARP'))), '週二開 RARP → 週五 cystography');
ok(/Cystography：週四開刀 → 下週一（12\/21，POD4）做/.test(msgs(po('12/17 RARP'))), '週四開 RARP → 下週一 cystography');
ok(/這台不是週二或週四開，請確認日期/.test(msgs(po('12/16 RARP'))) && !/Cystography：週/.test(msgs(po('12/16 RARP'))), '其他開刀日不給日期，只請確認');
ok(!/Cystography/.test(msgs(po('12/10 RARP'))), '週四開、已過 POD4 → 不再提 cystography');
ok(po('12/16 TURBT').every(x => x.k === 'postop' && x.need), '一律「請確認」');
// 病歷匯出交班單：術後常規一起加在 Plan 欄最後（⚑ 開頭）
const prow = { no: 'x', cells: ['', '', '', '', '12/16 TURBT', '', 'keep'], or: [] };
const prm = H.remindOf(prow, [], { today: T });
ok(prm.list.some(x => x.k === 'postop') && /^keep\n[\s\S]*\n⚑ TURBT（12\/16，今天 POD2）/.test(prm.row.cells[6]), '病歷匯出：術後常規加在 Plan 最後: ' + prm.row.cells[6]);
ok(/postopBox\(r\)/.test(fs.readFileSync(path.join(__dirname, '..', 'aplus-ext/content.js'), 'utf8')), 'A+ 面板顯示術後常規');

// 接線：外掛 manifest 載入 remind.js（content.js 之前）、書籤版也抓、病歷匯出 build 打包進去
const read = f => fs.readFileSync(path.join(__dirname, '..', f), 'utf8');
const man = JSON.parse(read('aplus-ext/manifest.json'));
const js = man.content_scripts.find(c => c.js.includes('content.js')).js;
ok(js.indexOf('remind.js') >= 0 && js.indexOf('remind.js') < js.indexOf('content.js'), 'manifest 在 content.js 之前載入 remind.js');
ok(/'remind\.js'/.test(read('aplus-ext/bookmarklet.js')) && /window\.HOXR = HOXR/.test(read('aplus-ext/bookmarklet.js')), '書籤版也載入 remind.js');
ok(/aplus-ext', 'remind\.js'/.test(read('epr/build.js')) && /var HOXR/.test(read('epr/exporter.js')), 'exporter.js 已打包 remind.js（記得跑 node epr/build.js）');
ok(/remindBox\(r, x\)/.test(read('aplus-ext/content.js')), 'A+ 面板每位病人顯示入院提醒');

console.log('aplus-remind-test：' + n + ' 項通過');
