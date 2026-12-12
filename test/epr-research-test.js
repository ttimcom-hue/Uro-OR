// 研究擷取（epr/research.js）測試：只用假資料。node test/epr-research-test.js
const R = require('../epr/research.js');
const assert = require('assert');
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

const sections = [
  { title: '基本資料', body: ['■ 基本資料', '病歷號：00000001', '姓名：測試甲', '身分證號：A123456789'] },
  { title: '用藥彙整', body: ['| x |'] },
  { title: '彙總（1-7年）', body: ['| 日期 |'] },
  { title: '就診1：2026-10-01 門診 泌尿科 A 1 醫師甲 ◆攝護腺癌', body: ['■ 2026-10-01 門診病歷', '主述：stable, PSA low', '■ 藥品資料', '| Enzalutamide 40mg | 4 |'] },
  { title: '就診2：2026-06-01 門診 泌尿科 A 1 醫師甲 ◆攝護腺癌', body: ['■ 2026-06-01 門診病歷', '主述：rising PSA, CRPC 測試甲 先生'] },
  { title: '就診3：2024-03-10 門診 泌尿科 A 1 醫師甲 ◆攝護腺癌', body: ['■ 2024-03-10 門診病歷', '主述：routine', '■ 藥品資料', '| Enzalutamide 40mg | 4 |'] },
  { title: '就診4：2024-02-01 門診 泌尿科 A 1 醫師甲 ◆攝護腺癌', body: ['■ 2024-02-01 門診病歷', '主述：routine follow up', '■ 藥品資料', '| Leuprorelin 22.5mg | 1 |'] },
  { title: '就診5：2023-12-01 門診 泌尿科 A 1 醫師甲', body: ['■ 2023-12-01 門診病歷', '主述：routine only'] },
  { title: '就診6：2023-01-05 門診 泌尿科 A 1 醫師甲', body: ['■ 2023-01-05 門診病歷', '主述：biopsy arranged; ACT test'] },
  { title: '就診7：2024-05-01 門診 放射腫瘤部 A 1 醫師乙', body: ['■ 2024-05-01 門診病歷', 'RT 70Gy to prostate'] },
  { title: '就診8：2023-02-01 住院 泌尿外科 醫師甲', body: ['■ 出院病摘（簡易版）', '出院診斷：prostate ca', '■ 病理報告 2023-02-03', 'Adenocarcinoma, Gleason 4+5'] },
  { title: '就診8：2023-02-01 住院 泌尿外科 醫師甲 › 入院病摘完整版', body: ['入院病摘全文'] },
  { title: '就診10：2025-01-10 急診 急診醫學部 A 1 醫師丙', body: ['■ 急診病歷', 'bone pain'] },
  { title: '就診10：2025-01-10 急診 急診醫學部 A 1 醫師丙 › 急診醫囑', body: ['（點「急診醫囑」後沒有抓到新內容。診斷：畫面異動 0 次、系統回傳 0 筆；按鈕標籤：<a class=btn>）'] },
  { title: '就診9：2026-11-01 門診 泌尿科 A 1 醫師甲', body: ['■ 2026-11-01 門診病歷', 'progress noted'] },
  { title: '擷取紀錄', body: ['x'] }
];
const res = R.buildRows(sections, { no: '00000001', meds: [] });
const by = t => res.rows.filter(r => r.type === t && !/內文引述/.test(r.note));
ok(res.anchors.ARPI === '2024-03-10', 'ARPI 自動推估（藥品表最早出現 Enzalutamide）: ' + res.anchors.ARPI);
ok(res.anchors.ADT === '2024-02-01', 'ADT 自動推估: ' + res.anchors.ADT);
ok(by('病理報告').length === 1 && by('病理報告')[0].date === '2023-02-03', '病理報告取區塊、日期取標題');
ok(!by('病理報告').some(r => /ACT test/.test(r.text)) && res.rows.some(r => r.type === '病理報告' && /內文引述/.test(r.note) && /biopsy arranged/.test(r.text)), '內文提到 biopsy → 另列為內文引述，不當成原始報告');
ok(by('出院病摘').length === 1 && !/入院病摘全文/.test(by('出院病摘')[0].text) && /出院診斷/.test(by('出院病摘')[0].text), '住院一次一份：只挑重點（明細按鈕內容不收）');
ok(/入院病摘全文/.test(R.buildRows(sections, { no: '00000001', meds: [], briefIpd: false }).rows.find(x => x.type === '出院病摘').text), '關掉只挑重點時明細合在一起');
{
  const t = R.briefIpd(['2025-03-01 住院 泌尿外科', '■ 入院病摘（簡易版）', '主訴：解尿困難', '現病史：很長的病史', '過去病史：', 'DM:有', '身體檢查：正常', '■ 出院病摘（簡易版）', '出院診斷：攝護腺癌', '病史：照抄', '2.Hypertension: yes', '住院治療經過：TURP', '■ 會診紀錄（不含抗生素會診）', '主旨：腫瘤科', '會診內容：很長', '會診建議：ADT', '■ 護理紀錄', '翻身', '■■ 住院醫囑', 'NS'].join('\n'));
  ok(/主訴：解尿困難/.test(t) && /過去病史：\nDM:有/.test(t) && !/現病史|身體檢查|照抄|Hypertension|會診內容|翻身|NS/.test(t) && /出院診斷/.test(t) && /住院治療經過/.test(t) && /會診建議：ADT/.test(t) && !/■ 護理/.test(t), '住院只挑重點（留過去病史）: ' + t);
}
ok(by('放療紀錄').length === 1 && /70Gy/.test(by('放療紀錄')[0].text), '放射腫瘤部整筆→放療紀錄');
const opd = by('泌尿科門診');
const dates = opd.map(r => r.date);
ok(!dates.includes('2026-11-01'), '超過 2026-09-30 不收');
ok(!dates.includes('2023-12-01') && !dates.includes('2023-01-05'), 'ADT-1m 之前不收');
ok(dates.includes('2026-06-01') && dates.includes('2024-02-01'), '泌尿科門診不用關鍵字過濾，範圍內全收');
ok(dates.includes('2024-03-10') && !dates.includes('2024-05-01'), 'ARPI 開始當次在內；放療那筆已歸放療');
const last = opd.find(r => /最後一次/.test(r.note));
ok(last && last.date === '2026-06-01', '最後一次（範圍內最晚）: ' + (last && last.date));
ok(!JSON.stringify(res.rows).includes('測試甲'), '姓名已去除');
ok(!JSON.stringify(res.rows).includes('A123456789'), '身分證號已去除');
ok(by('急診紀錄').length === 1 && /bone pain/.test(by('急診紀錄')[0].text), '急診一次一份');
ok(res.notes.some(x => /明細按鈕有 1 次沒抓到/.test(x)), '說明表列出明細按鈕失敗的診斷');
// 指定日期優先於自動推估
const r2 = R.buildRows(sections, { no: '1', anchors: { ARPI: '2026-05-20' } });
ok(r2.anchors.ARPI === '2026-05-20' && r2.anchorSrc.ARPI === '輸入', '輸入的 ARPI 優先');
// 病歷號清單解析
const ps = R.parsePatients('病歷號\tADT\tARPI\n111\t2021-10-01\t2023-01-15\n222 ARPI=2024/3/5\n333');
ok(ps.length === 3 && ps[0].anchors.ADT === '2021-10-01' && ps[0].anchors.ARPI === '2023-01-15' && ps[1].anchors.ARPI === '2024-03-05' && ps[2].no === '333', '病歷號＋日期解析');
ok(R.parsePatients('111, 222 333').length === 3, '舊格式（逗號、空白）仍可用');
// xlsx
const files = R.workbook(res.rows, [{ no: '1', anchors: res.anchors, anchorSrc: res.anchorSrc, notes: res.notes }]);
ok(files.some(f => f.name === 'xl/worksheets/sheet1.xml') && files.find(f => f.name === 'xl/worksheets/sheet1.xml').text.includes('文件類型'), 'xlsx 主表');
const big = R.toTable([{ no: '1', date: '2020-01-01', type: 't', text: 'x'.repeat(70000), src: '', note: '' }]);
ok(big.length === 4 && big[3][5] === '續 3/3', '長文切多列');
// 內文引述：報告不在病歷系統時，從門診紀錄找提到 bone scan／CT 的句子
{
  const sec = [
    { title: '就診1：2026-03-01 門診 泌尿科', body: ['■ 門診病歷', '檢驗檢查結果： ・bone scan (2026/02/20): new lesion at L3', '・CT (2025/12): no LAP', '主述：stable'] },
    { title: '就診2：2026-06-01 門診 泌尿科', body: ['■ 門診病歷', '檢驗檢查結果： ・bone scan (2026/02/20): new lesion at L3', '・PSA rising, ACT drug'] },
    { title: '就診3：2025-01-01 門診 泌尿科', body: ['■ 門診病歷', '・TURP pathology: adenocarcinoma, Gleason 4+4', '| CT abdomen | 1 |'] }
  ];
  const rr = R.buildRows(sec, { no: '9', anchors: { ARPI: '2025-10-01', ADT: '2024-01-01' } });
  const t = x => rr.rows.filter(r => r.type === x);
  ok(t('骨掃描報告').length === 1 && t('骨掃描報告')[0].date === '2026-03-01', '骨掃描引述只收第一次寫的（後面複製貼上不重複）');
  ok(t('CT/MRI/PET報告').length === 1 && /no LAP/.test(t('CT/MRI/PET報告')[0].text) && !/ACT drug/.test(t('CT/MRI/PET報告')[0].text), 'CT 引述整字比對、不配 ACT、不收表格列');
  ok(t('病理報告').length === 1 && /Gleason/.test(t('病理報告')[0].text) && /內文引述/.test(t('病理報告')[0].note), '病理引述＋備註標示');
}
// 真實匯出觀察到的問題（假資料重現）：計畫句沿用上次再補充、病理性骨折、bone meta
{
  const sec = [
    { title: '就診1：2022-01-26 門診 泌尿科', body: ['■ 門診病歷', '診療計劃： ・add XL, recheck fPSA. LASER on 1-18. Booking bone scan+MR, Apply drug A.'] },
    { title: '就診2：2022-02-23 門診 泌尿科', body: ['■ 門診病歷', '診療計劃： ・add XL, recheck fPSA. LASER on 1-18. Booking bone scan+MR, Apply drug A. Leupline since Feb.'] },
    { title: '就診3：2022-03-09 門診 泌尿科', body: ['■ 門診病歷', '診療計劃： ・add XL, recheck fPSA. LASER on 1-18. Booking bone scan+MR, Apply drug A. Leupline since Feb. (申請未通過 bone meta <3處)'] },
    { title: '就診4：2026-09-03 門診 骨科', body: ['■ 門診病歷', 'M84422A：左側肱骨病理性骨折之初期照護', '・病理性骨折，安排手術'] }
  ];
  const rr = R.buildRows(sec, { no: '9', anchors: { ARPI: '2022-03-01', ADT: '2022-01-01' } });
  const bone = rr.rows.filter(r => r.type === '骨掃描報告');
  ok(bone.length === 2 && /^…\(申請未通過 bone meta/.test(bone[1].text) && bone[1].date === '2022-03-09', '沿用上次的句子只收新加、且提到關鍵字的部分：' + bone.map(b => b.text).join(' || '));
  ok(!rr.rows.some(r => r.type === '病理報告'), '病理性骨折、診斷碼不算病理報告');
}
// 其他科門診仍用關鍵字；copy-forward 只留不同；基本資料；找不到 ADT/ARPI 時從最早泌尿科門診算起
{
  const hx = 'Major Problems and History： ・prostate cancer cT3bN1M1b, Gleason 4+5, on ADT since 2021 with good response';
  const sec = [
    { title: '基本資料', body: ['■ 基本資料', '病歷號：1', '姓名：測試乙', '生日：1940-01-01[86Y]', '性別：男', '身高[登錄日期]：170.0 [2025-01-01]', '體重[登錄日期]：65 [2025-01-01]', '■ 癌症期別', '| 癌症 | 分期 | 內容 | 醫師 | 日期 |', '| 生殖泌尿癌 | 臨床分期 | Prostate T3aN0M0 | 醫師甲 | 2021-10-01 |', '■ 醫療體系共同資料', '過敏史： ・食物(無已知過敏史)', '・藥物 (Penicillin)', '・[1] 登錄日期:[2024-01-01]', 'DNR同意書： 簽署項目：測試', '填寫日期【2026-01-01】', 'IC卡註記： 無。', '死亡/病危註記：', '☐', '臨床業務'] },
    { title: '就診1：2026-06-01 門診 泌尿科四診', body: ['■ 門診病歷', hx, '主述：PSA 2.1 stable'] },
    { title: '就診2：2026-03-01 門診 泌尿外科', body: ['■ 門診病歷', hx, '主述：PSA 1.5'] },
    { title: '就診3：2019-05-01 門診 泌尿外科', body: ['■ 門診病歷', '初診 LUTS'] },
    { title: '就診4：2018-01-01 門診 家醫科', body: ['■ 門診病歷', 'URI'] },
    { title: '就診5：2026-07-01 門診 安寧居家療護', body: ['■ 門診病歷', 'hospice care, bone pain'] },
    { title: '就診6：2026-07-15 門診 安寧居家療護', body: ['■ 門診病歷', 'stable, family visit'] }
  ];
  const rr = R.buildRows(sec, { no: '1' });
  const uro = rr.rows.filter(r => r.type === '泌尿科門診');
  ok(rr.anchorSrc.ADT && /最早的泌尿科門診/.test(rr.anchorSrc.ADT) && rr.anchors.ADT === '2019-05-01', '找不到 ADT → 從最早泌尿科門診算起: ' + rr.anchors.ADT);
  ok(uro.length === 3, '泌尿科門診從最早那次起全收: ' + uro.map(r => r.date));
  const jun = uro.find(r => r.date === '2026-06-01');
  ok(jun && !jun.text.includes('Major Problems') && /PSA 2.1/.test(jun.text) && /相同的 1 行已省略/.test(jun.text), 'copy-forward：病史和上次（泌尿外科＝同科）相同 → 省略: ' + (jun && jun.text));
  const oth = rr.rows.filter(r => r.type === '其他科門診');
  ok(oth.length === 1 && /hospice/.test(oth[0].text), '其他科門診仍用關鍵字（hospice）過濾');
  ok(rr.basics.birth.startsWith('1940-01-01') && rr.basics.height.startsWith('170') && /T3aN0M0/.test(rr.basics.stage) && !/醫師甲/.test(rr.basics.stage), '基本資料：生日、身高、癌登分期: ' + JSON.stringify(rr.basics));
  ok(/Penicillin/.test(rr.basics.allergy) && !/登錄日期/.test(rr.basics.allergy) && /DNR同意書.*填寫日期/.test(rr.basics.dnr) && !rr.basics.death, '基本資料：過敏史、DNR: ' + JSON.stringify([rr.basics.allergy, rr.basics.dnr, rr.basics.death]));
  const wb = R.workbook(rr.rows, [{ no: '1', basics: rr.basics, anchors: rr.anchors, anchorSrc: rr.anchorSrc, notes: rr.notes }]);
  ok(wb.some(f => f.name === 'xl/worksheets/sheet3.xml') && wb.find(f => f.name === 'xl/workbook.xml').text.includes('基本資料'), 'Excel 有「基本資料」工作表');
  ok(R.deptOf('2026-10-07 門診 泌尿科四診 P 14 某 ◆x') === '泌尿科', '科別去掉幾診');
}
// 住院：出院病摘照抄入院病摘、跨次住院沿用病史 → 省略；沒抓到內容的明細不放進全文；ARPI 早於 ADT 警告
{
  const hx = '出院時情況：此為測試用的很長一段病史描述，第一次住院時就已經寫好了，之後每次住院都照抄。';
  const sec = [
    { title: '就診1：2025-03-01 住院 泌尿外科 醫師甲', body: ['■ 入院病摘（簡易版）', hx, '■ 出院病摘（簡易版）', hx, '住院治療經過：第二次住院新的治療內容，內容夠長所以會比對。'] },
    { title: '就診1：2025-03-01 住院 泌尿外科 醫師甲 › 住院醫囑', body: ['（點「住院醫囑」後沒有抓到新內容。診斷：畫面異動 0 次、系統回傳 0 筆）'] },
    { title: '就診2：2024-01-01 住院 泌尿外科 醫師甲', body: ['■ 出院病摘（簡易版）', hx, '住院治療經過：第一次住院的治療內容，內容夠長所以會比對。'] }
  ];
  const rr = R.buildRows(sec, { no: '1', anchors: { ADT: '2024-06-01', ARPI: '2024-01-01' }, rules: '出院病摘 | 類別:住院 | 全部 |  |' });
  const d2 = rr.rows.find(x => x.date === '2025-03-01');
  ok(d2 && !d2.text.includes(hx) && /第二次住院/.test(d2.text) && /與上次住院 2024-01-01 相同/.test(d2.text) && !/住院醫囑/.test(d2.text + d2.src), '住院：重複病史省略、失敗明細不放: ' + (d2 && d2.text));
  ok(rr.rows.find(x => x.date === '2024-01-01').text.includes(hx), '第一次住院保留全文');
  ok(rr.notes.some(x => /ARPI.*早於 ADT/.test(x)), 'ARPI 早於 ADT 會警告');
}
{
  const rr = R.buildRows([{ title: '就診1：2025-05-01 急診 急診醫學部 A 3 醫師乙 ◆發燒', body: ['（點入後畫面沒有出現新的明細內容（此次就診可能沒有可展開的病歷））'] }], { no: '1', anchors: { ADT: '2025-01-01', ARPI: '2025-02-01' }, rules: '急診紀錄 | 類別:急診 | 全部 |  |' });
  ok(rr.rows.length === 1 && /急診 急診醫學部，診斷：發燒/.test(rr.rows[0].text), '沒內容的急診改放診斷: ' + (rr.rows[0] && rr.rows[0].text));
}
// 診斷、過去病史、處方表格不去重；基本資料帶最近的 Problem list 與過去病史
{
  const dx = '出院診斷：Prostate cancer with bone metastasis, castration resistant';
  const sec = [
    { title: '就診1：2025-03-01 住院 泌尿外科 醫師甲', body: ['■ 出院病摘（簡易版）', dx, '其他相關診斷：', '1.Hypertension', '住院治療經過：第二次住院新的治療內容，內容夠長所以會比對。', '■ 出院帶藥資料', '| 藥品名 | 量 |', '| Enzalutamide 40mg | 4 |'] },
    { title: '就診2：2024-01-01 住院 泌尿外科 醫師甲', body: ['■ 入院病摘（簡易版）', '過去病史：', '1.DM', '2.HTN', '■ 出院病摘（簡易版）', dx, '其他相關診斷：', '1.Hypertension', '住院治療經過：第一次住院的治療內容，內容夠長所以會比對。', '■ 出院帶藥資料', '| 藥品名 | 量 |', '| Enzalutamide 40mg | 4 |'] },
    { title: '就診3：2025-06-01 門診 泌尿科 A 1 醫師甲', body: ['■ 門診病歷', 'Major Problems and History：', '・DM and HTN', '・Prostate cancer', '主述：f/u'] },
    { title: '就診4：2025-07-01 門診 泌尿科 A 1 醫師甲', body: ['■ 門診病歷', 'Major Problems and History：', '・DM and HTN', '・Prostate cancer', '主述：f/u', '■ 藥品資料', '| 藥品名 | 量 |', '| Enzalutamide 40mg | 4 |'] },
    { title: '就診5：2025-08-01 門診 泌尿科 A 1 醫師甲', body: ['■ 門診病歷', '主述：f/u again', '■ 藥品資料', '| 藥品名 | 量 |', '| Enzalutamide 40mg | 4 |'] }
  ];
  const rr = R.buildRows(sec, { no: '1', anchors: { ADT: '2023-01-01', ARPI: '2023-02-01' }, rules: '出院病摘 | 類別:住院 | 全部 |  |\n泌尿科門診 | 類別:門診,科別:泌尿 | 全部 |  |' });
  const a2 = rr.rows.find(x => x.date === '2025-03-01').text;
  ok(a2.includes(dx) && /Hypertension/.test(a2) && /Enzalutamide/.test(a2), '住院：診斷與處方不去重: ' + a2);
  ok(rr.rows.find(x => x.date === '2024-01-01').text.includes('2.HTN'), '住院保留過去病史');
  ok(!/Enzalutamide/.test(rr.rows.find(x => x.date === '2025-08-01').text) && /本次處方 1 項，見「用藥」工作表/.test(rr.rows.find(x => x.date === '2025-08-01').text), '門診處方表改看用藥工作表');
  ok(/DM and HTN/.test(rr.basics.problems) && /2025-07-01/.test(rr.basics.problems) && /2\.HTN/.test(rr.basics.pmh), '基本資料：Problem list 與過去病史: ' + JSON.stringify([rr.basics.problems, rr.basics.pmh]));
}
// 用藥時間軸：同藥合併、劑量改變另起一段、中斷再開；ADT 用藥晚於 ARPI 時改用內文；只有檢查名＋日期的引述不收
{
  const meds = [
    { date: '2024-01-10', name: 'Enzalutamide 40mg', dose: '4 CP', freq: 'QD', route: 'PO', days: '28' },
    { date: '2024-02-07', name: 'Enzalutamide 40mg', dose: '4 CP', freq: 'QD', route: 'PO', days: '28' },
    { date: '2024-03-06', name: 'Enzalutamide 40mg', dose: '2 CP', freq: 'QD', route: 'PO', days: '28' },
    { date: '2024-12-01', name: 'Enzalutamide 40mg', dose: '2 CP', freq: 'QD', route: 'PO', days: '28' },
    { date: '2024-06-01', name: 'Eligard 45mg', dose: '1 VI', freq: 'STAT', route: 'SC', days: '' }
  ];
  const tl = R.medTimeline(meds).filter(m => /Enza/.test(m.name));
  ok(tl.length === 3 && tl[0].n === 2 && tl[0].days === 56 && tl[0].end === '2024-03-06' && /由 4 CP QD 改成/.test(tl[1].change) && /中斷後再開/.test(tl[2].change), '用藥時間軸: ' + JSON.stringify(tl.map(m => [m.dose, m.start, m.last, m.end, m.n, m.days, m.change])));
  const sec = [
    { title: '就診1：2023-11-01 門診 泌尿科 A 1 醫師甲', body: ['■ 門診病歷', '診療計劃：start ADT today', '檢驗檢查結果：・CT: 112-10', '・Bone scan 2023/10/5: multiple bone mets'] },
    { title: '就診2：2024-01-10 門診 泌尿科 A 1 醫師甲', body: ['■ 門診病歷', '主述：f/u'] }
  ];
  const rr = R.buildRows(sec, { no: '1', meds, rules: '骨掃描報告 | 內文:bone scan | 全部 |  |\nCT報告 | 內文:CT | 全部 |  |' });
  ok(rr.anchors.ADT === '2023-11-01' && /晚於 ARPI/.test(rr.anchorSrc.ADT), 'ADT 用藥晚於 ARPI 改用內文: ' + JSON.stringify([rr.anchors, rr.anchorSrc]));
  ok(rr.rows.some(x => /multiple bone mets/.test(x.text)) && !rr.rows.some(x => /CT: 112-10/.test(x.text)), '沒有結果的檢查名＋日期不收: ' + JSON.stringify(rr.rows.map(x => x.text)));
  ok(rr.medRows.length === 4, '回傳用藥列');
  const wb = R.workbook(rr.rows, [{ no: '1', basics: rr.basics, anchors: rr.anchors, anchorSrc: rr.anchorSrc, notes: rr.notes, medRows: rr.medRows }]);
  ok(wb.find(f => f.name === 'xl/workbook.xml').text.includes('用藥') && wb.some(f => /Eligard/.test(f.text || '')), 'Excel 有「用藥」工作表');
}
console.log(`研究擷取測試通過 ${n} 項`);
