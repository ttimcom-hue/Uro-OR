// 新病人交班單（epr/handoff.js）測試：只用假資料。node test/epr-handoff-test.js
const H = require('../epr/handoff.js');
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const today = '2026-10-30';

// 抽血：EPR 檢查摘要格式（民國年、名稱[數值 單位]）＋ 醫囑表格（不算）＋ HIS 貼上的格式
const epr = [
  '檢查摘要： 115-10-27，BUN[50 mg/dL]，Creatinine[2.8 mg/dL]，Na[138 mmol/L]，K[3.9 mmol/L]',
  '115-10-27，W.B.C.[15.2 10^3/uL]，Hb[13.5 g/dL]，Platelet count[173 10^3/uL]',
  '・115-03-22，Creatinine[1.1]，HbA1c[7.2]',
  '| Creatinine | 1 | 次 | T041 | B003 | 2026-10-29 14:00 | Y |'
].join('\n');
const his = '2026/10/29 06:00 WBC 8.31 Hemoglobin 13.6 CREA 0.83 Potassium 4.16';
const labs = H.labsOf(epr + '\n' + his, today);
ok(labs.length === 3, '三個日期有抽血（醫囑表格那列不算）: ' + JSON.stringify(labs));
ok(H.lastTwo(labs) === '10/27 W15.2 Hb13.5 Cr2.8 K3.9 10/29 W8.31 Hb13.6 Cr0.83 K4.16', '最近兩次: ' + H.lastTwo(labs));
ok(!labs.some(x => x.Hb === '7.2'), 'HbA1c 不當成 Hb');
ok(H.labsOf('10/28 WBC: 11.2 Hgb 12 Cr 1.0', today)[0].d === '2026-10-28', '只有月/日時補今年');
ok(H.labsOf('12/30 WBC 9 Hb 11', today)[0].d === '2025-12-30', '月/日比今天晚 → 算去年');

// 攝護腺體積：取最新那份
const tpv = H.tpvOf([{ d: '2025-01-01', kind: '門診', text: 'TRUS: TPV 38 cc' }, { d: '2026-09-01', kind: '門診', text: 'Echo: prostate volume about 43 ml' }, { d: '2026-10-01', kind: '門診', text: 'no echo' }]);
ok(tpv && tpv.v === '43' && tpv.d === '2026-09-01', '攝護腺體積取最新: ' + JSON.stringify(tpv));

ok(H.tpvOf([{ d: '2026-01-01', text: 'Size of prostate is 55.3cc.' }]).v === '55.3', 'Size of prostate is 55.3cc');
ok(H.tpvOf([{ d: '2026-01-01', text: 'enlargement, about 64.5 cm3 in estimated volume' }]).v === '64.5', 'cm3 in estimated volume');
ok(!H.tpvOf([{ d: '2026-01-01', text: 'Prostate specimen: 8 gm' }]), '切下來的檢體重量不算');

// 整份（預住院）：基本資料＋門診 4 次（只收最近 3 次）＋過去住院 3 次（只收最近 2 次）
const opdV = (i, d, body) => ({ title: `就診${i}：${d} 門診 泌尿科 A 1 醫師甲`, body: [`■ ${d} 門診病歷`, ...body, '■ 藥品資料', '| Harnalidge | 28 |'] });
const sections = [
  { title: '基本資料', body: ['■ 基本資料', '病歷號：00000001', '姓名：王小明', '生日：1982-11-15', '性別：男'] },
  opdV(1, '2026-10-20', ['主述：LUTS, AUR episode', '計畫：admit 11/3 for TURP', '115-10-20，W.B.C.[8.3]，Hb[13.6]，Creatinine[0.83]，K[4.16]']),
  opdV(2, '2026-09-01', ['TRUS TPV=43cc', '系統回顧：', '2.HEENT:']),
  opdV(3, '2026-06-01', ['115-06-01，WBC[15.2]，Hb[13.5]，Creatinine[2.8]']),
  opdV(4, '2025-01-01', ['主述：舊門診不收 OLDVISIT']),
  { title: '就診5：2024-05-01 住院 泌尿外科 醫師甲', body: ['■ 出院病摘（簡易版）', '出院診斷：', 'R\'t ureter stone', '■ 手術病摘 2024-05-02', 'Operation：', 'R\'t URS-SM'] },
  { title: '就診6：2022-01-01 住院 一般外科 醫師乙', body: ['■ 出院病摘（簡易版）', '出院診斷：', 'appendicitis', '■ 手術病摘 2022-01-02', 'Operation：', 'Lap appendectomy'] },
  { title: '就診7：2010-01-01 住院 骨科 醫師丙', body: ['■ 出院病摘（簡易版）', '出院診斷：', 'OLDADM fracture'] }
];
const r = H.build(sections, { today, opd: 3 });   // 預設 5 次，這裡指定 3 次測上限
ok(r.base.age === '43' && r.base.sex === 'M' && r.base.name === '王小明', '年齡性別: ' + JSON.stringify(r.base));
ok(r.draft.split('\n')[1] === '王小明43M' && r.draft.split('\n')[2] === '00000001', '草稿第 2、3 行');
ok(r.counts.opd === 3 && r.counts.adm === 2, '只收最近 3 次門診、2 次住院: ' + JSON.stringify(r.counts));
ok(!/OLDVISIT|OLDADM/.test(r.text), '更舊的門診、住院不放進原文');
ok(/R't ureter stone/.test(r.text), '過去住院保留出院診斷');
ok(/TPV=43cc/.test(r.draft), '草稿診斷列有 TPV（門診 TRUS）');
ok(/6\/1 W15.2 Hb13.5 Cr2.8 10\/20 W8.3 Hb13.6 Cr0.83 K4.16/.test(r.draft), '草稿有最近兩次抽血: ' + r.draft);
ok(r.ops.length === 2 && /過去住院的手術（屬於病史/.test(r.text) && !/URS-SM/.test(r.draft), '過去手術只當病史，不進草稿時間線');
ok(/預住院/.test(r.text) && !/抗生素 D|\[管路/.test(r.draft), '預住院：草稿沒有管路、抗生素行');
ok(r.text.startsWith('你是一名泌尿外科') && /【門診 2026-10-20/.test(r.text) && /【過去住院 2024-05-01/.test(r.text), '完整文字：prompt＋門診＋過去住院');
ok(!/HEENT/.test(r.text) && !/Harnalidge/.test(r.text), '系統回顧與藥品表不放進原文');
const r3 = H.build([...sections, { title: '就診8：2026-10-25 門診 心臟內科 A 1 醫師丁', body: ['HTN f/u CARDIO'] }, { title: '就診9：2026-10-24 門診 腎臟科 A 1 醫師戊', body: ['CKD NEPHRO'] }, { title: '就診10：2026-10-23 門診 胸腔科 A 1 醫師己', body: ['OLDCHEST'] }], { today, opd: 3 });
ok(r3.counts.opd === 5 && /CARDIO/.test(r3.text) && /NEPHRO/.test(r3.text) && !/OLDCHEST/.test(r3.text) && !/OLDVISIT/.test(r3.text), '泌尿科 3 次＋他科 2 次門診');
const r2 = H.build(sections, { today, extra: '預計 2026/11/03 入院 TURP' });
ok(/【另外貼上的 HIS 資料】\n預計 2026\/11\/03 入院 TURP/.test(r2.text), '另外貼上的資料附在最後');
// 刀表（cancer/sample-or.txt 是假資料）：同一位同一天的多列合成一筆、床號、刀表只留這位病人
const orTxt = require('fs').readFileSync(require('path').join(__dirname, '../cancer/sample-or.txt'), 'utf8');
const orRows = H.orListOf(orTxt);
const p1 = orRows.find(x => x.no === '90000001');
ok(orRows.length === 5 && p1.ops.length === 2 && /Pelvic lymph node/.test(p1.ops[1]) && p1.date === '2026-12-08', '刀表解析＋合併: ' + JSON.stringify(p1));
ok(orRows.find(x => x.no === '90000002').bed === '1270B' && orRows.find(x => x.no === '90000002').time === 'TF:1', '刀表床號、TF');
ok(H.orListOf('12345678 隨便的文字').length === 0, '不是刀表的文字不解析');
const tab = '病歷號\t姓名\t床號\t手術日\t時\t手術師\t癌\t手術位置\t手術名稱\n90000009\t測試己\t5008C\t1151216\t08:30\t醫師甲\t\t3F R26\tURS\t/\t住';
ok(H.orListOf(tab)[0].bed === '5008C' && H.orListOf(tab)[0].ops[0] === 'URS', 'Tab 分隔格式');
const so = [{ title: '基本資料', body: ['病歷號：90000002', '姓名：測試乙', '生日：1970-01-01', '性別：女'] }];
const ro = H.build(so, { today: '2026-12-05', extra: orTxt });
ok(ro.draft.split('\n')[0] === '1270B' && /12\/8 TF:1 \(廠\)Sp Davinci Partial nephroectomy$/.test(ro.draft), '刀表帶入床號與 Plan: ' + ro.draft);
ok(/刀表排的手術/.test(ro.text) && !/測試甲|90000001/.test(ro.text), '只放這位病人的刀表，不含別人');
const ro2 = H.build(so, { today: '2026-12-05', or: orRows.filter(x => x.no === '90000002') });
ok(ro2.or.length === 1, '批量時直接傳入刀表列');
// 刀房調度板：用病人代碼比對（同 index.html 的 ptag）
ok(H.ptag('90000002') === H.ptag('90000002') && /^[0-9a-f]{3}$/.test(H.ptag('90000002')) && H.ptag('991234') === (1234 % 4096).toString(16).padStart(3, '0'), 'ptag 格式');
const days = { 'days/2026-12-08': { date: '2026-12-08', cases: [{ pt: H.ptag('90000002'), date: '2026-12-08', surgeon: '醫師甲', room: 'R53', hk: 'R53|醫師甲|TF:1', procs: ['Sp Davinci Partial nephrectomy'] }, { pt: H.ptag('90000002'), date: '2026-12-08', surgeon: '醫師甲', room: 'R53', hk: 'R53|醫師甲|TF:1', procs: ['Cystoscopy'] }, { pt: H.ptag('90000001'), procs: ['別人的刀'] }, { pt: H.ptag('90000002'), del: true, procs: ['已刪'] }] }, 'days/2026-12-09': null };
const bo = H.boardOrOf(days, '90000002');
ok(bo.length === 1 && bo[0].time === 'TF:1' && bo[0].ops.join('+') === 'Sp Davinci Partial nephrectomy+Cystoscopy', '調度板比對＋同天合併、略過已刪與別人: ' + JSON.stringify(bo));
const rb = H.build(so, { today: '2026-12-05', or: bo });
ok(/12\/8 TF:1 Sp Davinci Partial nephrectomy \+ Cystoscopy$/.test(rb.draft) && /來自刀房調度板/.test(rb.text), '調度板的手術帶進 Plan 並提醒核對');
// 不用 AI：直接組成 7 欄
const opdFull = { title: '就診11：2026-11-20 門診 泌尿科 A 1 醫師甲 ◆攝護腺肥大', body: ['■ 2026-11-20 ( 7320 , P , 24 ) 門診病歷', 'Major Problems and History： ・HTN for 3 yrs', '・DM on OHA', '主述： ・weak stream, AUR once', '身體檢查發現： ・2026/04/22:血壓103/49mmHg脈搏71次/分', '・DRE: smooth', '檢驗檢查結果： ・TRUS TPV=48cc', '・115-11-20，WBC[8.1]，Hb[13.0]，Creatinine[1.1]', '・2026/11/20,血壓:120/80', '鑑別診斷、病情及療效： ・BPH with AUR', '診療計劃： ・arrange TURP; ◎回診日期:0', 'N401：攝護腺肥大伴有下泌尿道症狀', 'I10：原發性高血壓', '■ 藥品資料', '| Harnalidge | 28 |'] };
const rowSecs = [{ title: '基本資料', body: ['■ 基本資料', '病歷號：00000001', '姓名：王小明', '生日：1982-11-15', '性別：男', '■ 癌症期別', '| 癌症 | 分期 | 內容 | 醫師 | 日期 |', '| 生殖泌尿癌 | 臨床分期 | Prostate T2N0M0 | 醫師甲 | 2025-01-01 |'] }, opdFull,
  { title: '就診12：2024-05-01 住院 泌尿外科 醫師甲', body: ['■ 出院病摘（簡易版）', '過去病史：', 'HTN', '■ 手術病摘 2024-05-02', 'Operation：', "R't URS-SM"] }];
const rw = H.row(rowSecs, { today: '2026-12-01', or: [{ no: '00000001', date: '2026-12-15', time: 'TF:1', ops: ['TURP'], surgeon: '醫師甲' }] });
ok(rw.cells[0] === '12/15\n王小明 44M\n00000001', '第 1 欄：日期＋姓名年齡性別＋病歷號: ' + JSON.stringify(rw.cells[0]));
ok(/^BPH, HTN$/m.test(rw.cells[1]) && /s\/p 2024-05 R't URS-SM/.test(rw.cells[1]) && /HTN for 3 yrs\nDM on OHA/.test(rw.cells[1]), 'Past history：診斷碼、過去手術、門診 Problem 原文: ' + rw.cells[1]);
ok(/^BPH with AUR, P 48cc/.test(rw.cells[2]) && !/攝護腺肥大/.test(rw.cells[2]) && /Prostate T2N0M0/.test(rw.cells[2]) && /\nweak stream, AUR once/.test(rw.cells[2]), 'Present illness：用病歷寫的診斷（不用清單中文名稱）＋TPV＋癌症期別＋主述原文: ' + rw.cells[2]);
ok(rw.cells[3] === '' && rw.cells[4] === '12/15 TURP', 'Drain 空、Treatment＝刀表手術（M/D 術式，台序不寫）');
ok(/^11\/20 W8.1 Hb13.0 Cr1.1/.test(rw.cells[5]) && /\nTRUS TPV=48cc/.test(rw.cells[5]) && !/血壓/.test(rw.cells[5]), 'Exam, lab：抽血＋門診檢查原文（去掉血壓）: ' + rw.cells[5]);
ok(rw.cells[6] === 'arrange TURP', 'Plan：診療計劃原文（去掉回診日期）: ' + rw.cells[6]);
ok(/^【床號／姓名／病歷號】\n12\/15/.test(H.rowText(rw)) && /【Plan】\narrange TURP$/.test(H.rowText(rw)), '交班網站用的標記文字');
ok((H.rowsHtml([rw, rw]).match(/<tr>/g) || []).length === 2 && (H.rowsHtml([rw]).match(/<td/g) || []).length === 7 && /王小明 44M<br>00000001/.test(H.rowsHtml([rw])), 'Google 文件用的表格：一位一列 7 格');
ok(/font-size:12pt/.test(H.rowsHtml([rw])) && /border:1pt solid #000/.test(H.rowsHtml([rw])), '貼上的表格：字 12 pt、黑色 1 pt 表格線');
ok(H.basicsOf([{ title: '基本資料', body: ['姓名：測試丙', '生日：045-03-12[80Y9M]', '性別：男'] }], '2026-12-12').age === '80', 'EPR 生日寫法（民國年＋[80Y9M]）');
ok(H.lastTwo([{ d: '2021-09-22', Cr: '2.0' }, { d: '2026-11-11', Cr: '1.7' }], '2026-12-12') === '2021/9/22 Cr2.0 11/11 Cr1.7', '不是今年的抽血加年份');
// 彙總清單的「手術」紀錄（手術外科、門診手術）也算過去手術
const opSecs = [{ title: '基本資料', body: ['病歷號：00000001', '姓名：王小明', '生日：1982-11-15', '性別：男'] },
  { title: '就診1：2026-09-01 手術 泌尿科 醫師甲 ◆膀胱腫瘤', body: ['■ 手術紀錄', '手術名稱：TURBT'] },
  { title: '就診2：2026-06-01 門診 手術外科 醫師乙 ◆皮下囊腫', body: ['■ 門診手術', '主述：cyst'] }];
const ro3 = H.row(opSecs, { today: '2026-12-01' });
ok(/^s\/p 2026-09 TURBT$/m.test(ro3.cells[1]) && !/皮下囊腫/.test(ro3.cells[1]), '手術紀錄（有術式的）放進 Past history，清單上的中文診斷不當術式: ' + ro3.cells[1]);
// 約檢（取消掛號）不是看診：不算門診
const nv = H.row([{ title: '基本資料', body: ['病歷號：00000001'] },
  { title: '就診1：2026-11-25 門診 泌尿科 約檢(取消掛號)', body: ['APPTONLY'] },
  { title: '就診2：2026-11-20 門診 泌尿科 A 1 醫師甲 ◆BPH', body: ['■ 2026-11-20 門診病歷', '主述： ・REALVISIT'] }], { today: '2026-12-01' });
ok(/REALVISIT/.test(nv.cells[2]) && !/APPTONLY/.test(nv.cells.join()), '約檢（取消掛號）略過，取真正看診的門診: ' + nv.cells[2]);
const ab = H.abbrList([['I10','原發性高血壓'],['E119','第二型糖尿病'],['N1830','慢性腎臟疾病stage 3'],['N401','攝護腺肥大'],['C61','攝護腺惡性腫瘤'],['I2510','冠狀動脈粥樣硬化心臟病'],['I4891','心房顫動'],['I119','高血壓性心臟病'],['X999','罕見病伴有其他']]).join(', ');
ok(ab === 'HTN, DM, CKD3, BPH, PCa, CAD, AF, 罕見病', '過去病史縮寫: ' + ab);
ok(H.abbrList([['N186','末期腎病'],['Z992','依賴透析']]).join() === 'ESRD under HD (W?)', 'ESRD＋透析合併');
const ab2 = H.admBrief({ d: '2024-05-01', kind: '住院', head: 'x', lines: ['■ 出院病摘', '出院診斷：', 'DXKEEP', '■ 住院經過', 'Course：', 'COURSEDROP 很長的住院經過', '■ 手術病摘 2024-05-02', 'Operation：', 'OPKEEP'] });
ok(/DXKEEP/.test(ab2) && /OPKEEP/.test(ab2) && !/COURSEDROP/.test(ab2), '過去住院只摘重點、不貼整段: ' + ab2);
// 門診雜訊（無過敏、無資料套語）不放；住院病史不接整段現病史
const nz = H.row([{ title: '基本資料', body: ['病歷號：90000444'] },
  { title: '就診1：2026-11-20 門診 泌尿科 A 1 醫師甲 ◆BPH', body: ['Major Problems and History：', 'allergy:-', '[過敏史]:食物(無已知過敏史);非食物(無已知過敏史);藥物 (無已知過敏史)', 'PROBKEEP', '檢驗檢查結果：', '無檢驗 / 檢查資料'] },
  { title: '就診2：2024-05-01 住院 泌尿外科 醫師甲', body: ['過去病史：', 'HTN', '現病史', 'HPIDROP long story'] }], { today: '2026-12-01' });
ok(/PROBKEEP/.test(nz.cells[1]) && !/過敏|allergy|HPIDROP|無檢驗/.test(nz.cells.join()), '雜訊與現病史不放: ' + JSON.stringify(nz.cells));
ok(H.abbrList([['K649','痔瘡'],['D4102','左側腎臟性態未明之腫瘤']]).join(', ') === "hemorrhoids, L't renal tumor", '更多縮寫與左右側');
// 類別、科別只看診斷前的欄位：他科診斷有「泌尿」不算泌尿科，泌尿科診斷有「手術」仍是門診；泌尿門診收 5 次
const uv = [{ title: '基本資料', body: ['病歷號：90000555'] },
  { title: '就診1：2026-11-25 門診 心臟血管科二診 A 1 醫師丙 ◆攝護腺肥大伴有下泌尿道症狀', body: ['主述：CARDIO'] },
  ...[1, 2, 3, 4, 5, 6].map(i => ({ title: `就診${i + 1}：2026-0${9 - i}-10 門診 泌尿外科 A 1 醫師甲 ◆攝護腺手術後追蹤`, body: [`主述：URO${i}`] }))];
const ur = H.row(uv, { today: '2026-12-01' }), ub = H.build(uv, { today: '2026-12-01' });
ok(/URO1/.test(ur.cells[2]) && !/CARDIO/.test(ur.cells[2]), '最近泌尿科門診取對: ' + ur.cells[2]);
ok(/URO5/.test(ub.text) && !/URO6/.test(ub.text), '泌尿科門診收最近 5 次');
const cn = H.row([{ title: '基本資料', body: ['病歷號：90000666'] }, { title: '就診1：2026-11-20 門診 泌尿外科 A 1 醫師甲 ◆攝護腺惡性腫瘤', body: ['I10：原發性高血壓', 'X999：某種罕見中文診斷', '鑑別診斷、病情及療效：', 'PC G6, for RARP'] }], { today: '2026-12-01' });
ok(cn.cells[1] === 'HTN' && /^PC G6, for RARP/.test(cn.cells[2]) && !/罕見|惡性腫瘤/.test(cn.cells.join()), '中文診斷名稱不放、Dx 用醫師寫的: ' + JSON.stringify(cn.cells.slice(1, 3)));
// 交班表格式：plan 只取比上一次新增的、舊診斷去重、PSA、術式縮寫、雜訊
const pv2 = (d, dx, plan, extra = []) => ({ title: `就診：${d} 門診 泌尿外科 A 1 醫師甲 ◆攝護腺肥大`, body: ['鑑別診斷、病情及療效：', dx, '診療計劃：', ...plan, ...extra] });
const pd = H.row([{ title: '基本資料', body: ['病歷號：90000777'] },
  { ...pv2('2026-12-09', 'high PSA', ['keep drug', 'MR fusion biopsy 12/15'], ['檢驗檢查結果：', '・115-12-08，PSA[7.29]', '2026-12-09 重覆處方理由：病人因有事，無法於原定預約回診日']), title: '就診1：2026-12-09 門診 泌尿外科 A 1 醫師甲 ◆攝護腺肥大' },
  { ...pv2('2026-11-11', 'BPH', ['keep drug']), title: '就診2：2026-11-11 門診 泌尿外科 A 1 醫師甲 ◆攝護腺肥大' },
  { ...pv2('2026-08-12', 'BPH', ['keep drug']), title: '就診3：2026-08-12 門診 泌尿外科 A 1 醫師甲 ◆攝護腺肥大' }],
  { today: '2026-12-13', or: [{ date: '2026-12-15', time: 'TF:4', ops: ['TRUS-Biopsy+MR FUSION(備6房超音波機)'] }] });
ok(pd.cells[6] === 'MR fusion biopsy 12/15', 'Plan＝比上一次新增的: ' + JSON.stringify(pd.cells[6]));
ok(/^high PSA\nBPH$/m.test(pd.cells[2]) && !/重覆處方/.test(pd.cells.join()), '舊診斷去重、重覆處方理由不放: ' + JSON.stringify(pd.cells[2]));
ok(/12\/8 PSA 7\.29/.test(pd.cells[5]), 'PSA: ' + pd.cells[5]);
ok(pd.cells[4] === '12/15 MR FUSION', '術式縮寫、台序不寫: ' + pd.cells[4]);
ok(H.shortOp('(全)(廠)SP Davinci Radical Prostatectomy(器衛不減') === 'SP RARP' && H.shortOp('(廠)Sp Davinci Partial nephroectomy') === 'Sp RAPN' && H.shortOp('Herniorrhaphy adult') === 'Herniorrhaphy', '術式縮寫');
// 手術紀錄點不到時，從門診病歷的 s/p 補過去手術
const spr = H.row([{ title: '基本資料', body: ['病歷號：90000888'] },
  { title: '就診1：2026-12-02 門診 泌尿外科 A 1 醫師甲 ◆膀胱惡性腫瘤', body: ['Major Problems and History：', 'PH of bladder UC, s/p TURBT+IVC in OTHERHOSP since 2019.', '鑑別診斷、病情及療效：', 'Bladder UC, T2. s/p CCRT', 'AUR s/p Foley---> high PSA', 'S/P 化療日期：09/18/2026 intravesical chemotherapy'] },
  { title: '就診2：2026-11-04 門診 泌尿外科 A 1 醫師甲 ◆膀胱惡性腫瘤', body: ['Major Problems and History：', 'PH of bladder UC, s/p TURBT+IVC in OTHERHOSP since 2019.', 'left RCC, s/p partial;2017'] },
  { title: '就診3：2026-09-10 手術 泌尿科 醫師甲 ◆膀胱惡性腫瘤', body: ['■ 手術紀錄', '手術名稱：TURBT'] }], { today: '2026-12-13' });
ok(/^s\/p 2026-09 TURBT；TURBT\+IVC in OTHERHOSP since 2019；CCRT；partial$/m.test(spr.cells[1]) && !/Foley|化療日期|膀胱惡性腫瘤/.test(spr.cells[1]), '門診病歷的 s/p 補進 Past history: ' + spr.cells[1]);
// 各種病史寫法：post-、…後、開過刀、曾接受、underwent、PH/Hx/known case of、外院
const hh = H.histOf([{ lines: ['Major Problems and History： ・PH of bladder UC, s/p TURBT+IVC in NcKUH since 2019.', 'post-RARP incontinence', '攝護腺刮除術後 小便順', '曾接受 ESWL x2', 'underwent PCNL at VGH 2020', 'known case of DM, HTN', 'Rt ureteral UC noted at Testville Hospital', 'post-void residual 50ml', '飯後 腹脹', 'AUR s/p Foley---> high PSA', '於奇美醫院追蹤', 'MR S/P MVR on 950911. with 31mm valve'] }]);
ok(['TURBT+IVC in NcKUH since 2019', 'RARP', '攝護腺刮除術', 'ESWL x2', 'PCNL at VGH 2020', 'MVR on 950911'].every(x => hh.sp.includes(x)) && !hh.sp.some(x => /void|飯|Foley/i.test(x)), '做過的手術各種寫法: ' + JSON.stringify(hh.sp));
ok(hh.hx.includes('bladder UC') && hh.hx.includes('DM, HTN'), '病史寫法: ' + JSON.stringify(hh.hx));
ok(hh.ext.length === 1 && /Testville Hospital/.test(hh.ext[0]), '外院（奇美不算、s/p 已寫的不重複）: ' + JSON.stringify(hh.ext));
// Plan＝重點抓最後一次泌尿科門診的診療計劃
{
  const mkv = (d, plan, dept = '泌尿外科') => ({ title: `就診${d.replace(/-/g, '')}：${d} 門診 ${dept} A 1 醫師甲 ◆BPH`, body: ['鑑別診斷、病情及療效：', 'BPH', ...(plan === null ? [] : ['診療計劃：', ...plan])] });
  const bs = { title: '基本資料', body: ['病歷號：90000999'] }, T = { today: '2026-12-20' };
  ok(H.row([bs, mkv('2026-12-09', ['keep drug', 'MR fusion biopsy 12/15']), mkv('2026-11-11', ['keep drug'])], T).cells[6] === 'MR fusion biopsy 12/15', 'Plan：只放比上次新增的');
  ok(H.row([bs, mkv('2026-12-09', ['keep drug']), mkv('2026-11-11', ['keep drug'])], T).cells[6] === 'keep drug', 'Plan：和上次一樣也要放，不留空白');
  ok(H.row([bs, mkv('2026-12-09', null), mkv('2026-11-11', ['for TURP 12/20'])], T).cells[6] === '〔11/11 泌尿門診〕for TURP 12/20', 'Plan：最後一次沒寫就往前找並標日期');
  ok(H.row([bs, mkv('2026-12-15', ['CARDIO plan'], '心臟血管科二診'), mkv('2026-12-09', ['uro plan'])], T).cells[6] === 'uro plan', 'Plan：用泌尿科門診的，不用他科的');
  ok(H.row([bs, { title: '就診1：2026-12-09 門診 泌尿外科 A 1 醫師甲 ◆BPH', body: ['診療計畫：', 'TURP 12/20'] }], T).cells[6] === 'TURP 12/20', 'Plan：診療計畫（畫）也認得');
  ok(/最後一次泌尿科門診（2026-12-09）的診療計劃[^\n]*uro plan/.test(H.build([bs, mkv('2026-12-15', ['CARDIO plan'], '心臟血管科二診'), mkv('2026-12-09', ['uro plan'])], T).text), 'AI 版也強調最後一次泌尿科門診的計劃');
}
// 去重複（2026-12-25）：門診複製上次 → 主述和病情同一段、Problem list 和診斷碼同一批病、檢查欄重抄抽血
{
  const hist = ['2023/3 PSA 8.2, MRI PI-RADS 4', '2023/5 TRUS Bx: GS 3+4', 'PMH of HTN, DM'];
  const dv = (i, d, more, plan) => ({ title: `就診${i}：${d} 門診 泌尿科 A 1 醫師甲 ◆攝護腺惡性腫瘤`, body: [`■ ${d} 門診病歷`, 'I10：原發性高血壓', 'E119：第二型糖尿病', 'C61：攝護腺惡性腫瘤',
    'Major Problems and History：', '1. HTN', '2. DM', '3. old CVA 2019',
    '主述：PCa f/u', ...hist.map(x => '・' + x), ...more.map(x => '・' + x),
    '鑑別診斷、病情及療效：', 'Prostate cancer, cT2aN0M0, GS 3+4', ...hist, ...more,
    '檢驗檢查結果：', '2023/3 PSA 8.2', '2024/1 PSA 0.5', '115-11-20，W.B.C.[8.3]，Hb[13.6]，Creatinine[0.83]', '血壓：130/80', '診療計劃：', ...plan] });
  const ds = [{ title: '基本資料', body: ['病歷號：90000999', '姓名：測試庚', '生日：1960-01-01', '性別：男'] },
    dv(1, '2026-11-20', ['2026/10 PSA 12, bone scan neg', '2026/11 PSA 12.5'], ['keep ADT', 'RARP 12/15']),
    dv(2, '2026-10-20', ['2026/10 PSA 12, bone scan neg'], ['keep ADT'])];
  const dr = H.row(ds, { today: '2026-12-01' }).cells;
  const cnt = (t, w) => t.split(w).length - 1;
  ok(cnt(dr[2], 'MRI PI-RADS 4') === 1 && cnt(dr[2], '2026/11 PSA 12.5') === 1, '主述和病情同一段只寫一次: ' + dr[2]);
  ok(!/PMH of HTN/.test(dr.join('\n')) && !/外院/.test(dr[1]), 'PMH 不是院名、已有 HTN, DM 不再寫: ' + dr[1]);
  ok(!/\n[^\n]*HTN/.test(dr[1].split('\n').slice(1).join('\n')) && /old CVA 2019/.test(dr[1]), 'Problem list 只留診斷碼沒有的: ' + dr[1]);
  ok(/^11\/20 W8.3 Hb13.6 Cr0.83\n2026\/11 PSA 12.5/.test(dr[5]) && !/W\.B\.C/.test(dr[5]) && !/PSA 8\.2/.test(dr[5]), 'PSA 用年/月寫的日期、抽血不重抄: ' + dr[5]);
  ok(dr[6] === 'RARP 12/15', 'Plan 只放最後一次泌尿門診新增的: ' + dr[6]);
  const bt = H.build(ds, { today: '2026-12-01' }).text;
  ok(cnt(bt, '2026/10 PSA 12, bone scan neg') === 1 && /和較新的門診相同，略/.test(bt), '送 AI 的原文：較舊的門診只留新寫的行');
}
// 入院名單（2026-12-25）：入院日在最前面、病歷號在最後，標題列跳過；入院日放第一格第一行
{
  const al = H.admListOf('住院日\t序\t病歷號\n1151228\t0\t90000101\n1151228 0 90000102\n115/12/30\t1\t90000103\n2026-12-31 90000104\n1151229 0 90000101\n12341234');
  ok(al.length === 4 && al[0].adm === '2026-12-28' && al[0].no === '90000101' && al[2].adm === '2026-12-30' && al[3].adm === '2026-12-31', '入院名單解析: ' + JSON.stringify(al));
  ok(H.admListOf('12341234\n23456789').length === 0, '只有病歷號不是入院名單');
  const ar = H.row([{ title: '基本資料', body: ['病歷號：90000101', '姓名：測試辛', '生日：1960-01-01', '性別：男'] }], { today: '2026-12-25', adm: '2026-12-28', or: [{ no: '90000101', date: '2026-12-29', time: 'TF:1', ops: ['TURP'] }] });
  ok(ar.cells[0].split('\n')[0] === '12/28' && /12\/29 TURP/.test(ar.cells[4]), '第一格寫入院日、手術日在 Treatment: ' + JSON.stringify(ar.cells[0]));
}
// 快速開啟病歷打開的首頁（#/index?iuser=…，沒有 ipatient）：批量換病人也要走改網址，不能回退去動查詢欄（會跳系統異常）
ok(require('fs').readFileSync(require('path').join(__dirname, '../epr/content.js'), 'utf8').includes('if (/[?&]ipatient=/.test(location.href) || /[?&]iuser=/i.test(location.hash)) {'), '沒有 ipatient 的首頁也用改網址換病人');
// 2026-12-25 第二輪（對照實際輸出的格式，全部假資料）
{
  const bs2 = { title: '基本資料', body: ['病歷號：90000555', '姓名：測試壬[2024-06-24改]', '生日：1960-01-01', '性別：男'] };
  const v2 = (d, body) => ({ title: `就診${d.slice(5).replace('-', '')}：${d} 門診 泌尿科 A 1 醫師甲 ◆BPH`, body: [`■ ${d} 門診病歷`, ...body] });
  const r2 = H.row([bs2, v2('2026-12-11', ['Major Problems and History：', 'Denied systemic dis.', 'BPH', '主述：LUTS', '檢驗檢查結果：', '・UA: WBC >100 /HPF', '・Cre:', '・UFR:Qmax: ;Qave:', '・TRUS 40cc', '診療計劃：', 'TRUS Bx done in 2024. recheck PSA. MR fusion 12/31', '| PSA | 1 | 次 | T041 |']),
    v2('2026-11-11', ['診療計劃：', 'TRUS Bx done in 2024. recheck PSA'])], { today: '2026-12-25' }).cells;
  ok(r2[0] === '測試壬 66M\n90000555', '姓名後面的「[…改]」不寫: ' + r2[0]);
  ok(!/Denied systemic/.test(r2[1]) && !/〔/.test(r2.join('')), '不寫 Denied systemic dis.、不寫〔〕標籤: ' + r2[1]);
  ok(!/W>100/.test(r2[5]) && !/PSA 1\b/.test(r2[5]) && !/Cre:|Qmax/.test(r2[5]) && /TRUS 40cc/.test(r2[5]), '尿液 WBC、醫囑表格 PSA、沒填值的欄位不寫: ' + r2[5]);
  ok(r2[6] === 'MR fusion 12/31', 'Plan 逐句比，上次寫過的句子拿掉: ' + JSON.stringify(r2[6]));
  const R = require('../aplus-ext/remind.js');
  const im = R.remind({ today: '2026-12-25', notes: [{ text: 'C61 prostate cancer\n診療計劃： ・keep ADT and arrange MRI next month for survey of pelvis' }, { text: '・keep ADT and arrange MRI next month for survey of pelvis' }] }).map(x => x.msg).filter(m => /影像安排/.test(m));
  ok(im.length === 1 && im[0].split('；').length === 1, '影像安排同一句只寫一次: ' + im);
  const co = R.remind({ today: '2026-12-25', notes: [{ text: '10/29 W10 Hb12\nFOLFOX chemotherapy x12 in 2020' }] }).map(x => x.msg).find(m => /化療/.test(m)) || '';
  ok(/化療/.test(co) && !/10\/29/.test(co), '化療上次日期不拿上一行的抽血日期: ' + co);
}
// 最近半年住院過：前次住院診斷、手術、出院計畫／再入院原因放進 Present illness（假資料）
{
  const rs = [{ title: '基本資料', body: ['病歷號：90000777', '姓名：測試癸', '生日：1960-01-01', '性別：男'] },
    { title: '就診1：2026-12-11 門診 泌尿科 A 1 醫師甲 ◆輸尿管結石', body: ['■ 2026-12-11 門診病歷', '鑑別診斷、病情及療效：', "R't ureter stone", '診療計劃：', 'URS-SM 12/29'] },
    { title: '就診2：2026-11-03 住院 泌尿外科 醫師甲 ◆輸尿管結石', body: ['■ 出院病摘（簡易版）', '出院診斷：', "R't ureter stone with sepsis", '■ 手術病摘 2026-11-04', 'Operation：', "R't DJ insertion", '病程：', 'will re-admission for URS after infection controlled'] },
    { title: '就診3：2025-01-03 住院 泌尿外科 醫師甲 ◆OLDADM', body: ['■ 出院病摘（簡易版）', '出院診斷：', 'OLDADM stone'] }];
  const c = H.row(rs, { today: '2026-12-25' }).cells[2];
  ok(/^11\/3 住院：R't ureter stone with sepsis, s\/p R't DJ insertion$/m.test(c) && /^再入院：will re-admission for URS/m.test(c) && !/OLDADM/.test(c), '近半年住院的診斷、手術、再入院原因: ' + c);
}
ok(!/[A-Z][12]\d{8}/.test(H.DEFAULT_PROMPT), '預設 prompt 不含身分證號');

console.log('交班單測試通過 ' + n + ' 項');
