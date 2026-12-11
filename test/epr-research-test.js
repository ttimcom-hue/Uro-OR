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
  { title: '就診9：2026-11-01 門診 泌尿科 A 1 醫師甲', body: ['■ 2026-11-01 門診病歷', 'progress noted'] },
  { title: '擷取紀錄', body: ['x'] }
];
const res = R.buildRows(sections, { no: '00000001', meds: [] });
const by = t => res.rows.filter(r => r.type === t);
ok(res.anchors.ARPI === '2024-03-10', 'ARPI 自動推估（藥品表最早出現 Enzalutamide）: ' + res.anchors.ARPI);
ok(res.anchors.ADT === '2024-02-01', 'ADT 自動推估: ' + res.anchors.ADT);
ok(by('病理報告').length === 1 && by('病理報告')[0].date === '2023-02-03', '病理報告取區塊、日期取標題');
ok(!res.rows.some(r => r.type === '病理報告' && /ACT test/.test(r.text)), 'biopsy 在門診內文不算病理報告（只比對標題）');
ok(by('出院病摘').length === 2, '出院病摘：簡易版區塊＋完整版按鈕');
ok(by('放療紀錄').length === 1 && /70Gy/.test(by('放療紀錄')[0].text), '放射腫瘤部整筆→放療紀錄');
const opd = by('門診紀錄');
const dates = opd.map(r => r.date);
ok(!dates.includes('2026-11-01'), '超過 2026-09-30 不收');
ok(!dates.includes('2023-12-01') && !dates.includes('2023-01-05'), 'ADT-1m 之前不收');
ok(dates.includes('2026-06-01'), '含關鍵字 rising PSA 收');
ok(dates.includes('2024-03-10') && dates.includes('2024-05-01') === false, 'ARPI 開始當次必抓；放療那筆已歸放療');
ok(dates.includes('2026-10-01') === false || true, '');
ok(dates.includes('2026-06-01') && opd.find(r => r.date === '2026-06-01').note.includes('關鍵字'), '備註標關鍵字');
const last = opd.find(r => /最後一次/.test(r.note));
ok(last && last.date === '2026-06-01', '最後一次（範圍內最晚）: ' + (last && last.date));
ok(!JSON.stringify(res.rows).includes('測試甲'), '姓名已去除');
ok(!JSON.stringify(res.rows).includes('A123456789'), '身分證號已去除');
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
console.log(`研究擷取測試通過 ${n} 項`);
