'use strict';
// 檢查複製內容解析的契約測試（離線模型，全部假資料：假代碼/假名稱/假日期，無任何病人資料）。
// 真正執行的是 report-batch.ps1 的 Parse-ExamCopy（CI 自我測試驗），這裡用 JS 模型把邏輯先釘住。
// 格式（Tim 2027-01-02，結構而非內容）：每個檢查兩行。
//   第1行：民國日期 時間 代碼 名稱（括號內重複或英文名）
//   第2行：同一組日期時間 + 「實際執行時間：民國日期 時間」
//   兩個時間可能差 >1 天。第1行時間意義未定，不命名成報告時間。一次複製只帶一筆（Tim 確認分兩次）。
//   檢查日期用「實際執行時間」轉西元；沒有那行時用第1行並註明來源。代碼/名稱可含空白/括號/句點/中文，照寫。
const assert = require('assert');

function rocToGreg(s) {
  const m = String(s).match(/^(\d{2,3})-(\d{1,2})-(\d{1,2})$/);
  if (!m) return '';
  const y = parseInt(m[1], 10) + 1911;
  return `${y}-${String(+m[2]).padStart(2, '0')}-${String(+m[3]).padStart(2, '0')}`;
}
const DATE = '\\d{2,3}-\\d{1,2}-\\d{1,2}', TIME = '\\d{1,2}:\\d{2}';
function parseExamCopy(txt) {
  const lines = String(txt).split(/\r?\n/);
  const exams = []; let cur = null;
  for (const raw of lines) {
    const t = raw.trim(); if (!t) continue;
    if (/實際執行時間/.test(t)) {
      const m = t.match(new RegExp('實際執行時間[:：]\\s*(' + DATE + ')\\s+(' + TIME + ')'));
      if (cur && m) { cur.actualDate = m[1]; cur.actualTime = m[2]; cur.raw += '\n' + t; }
      continue;
    }
    const m1 = t.match(new RegExp('^(' + DATE + ')\\s+(' + TIME + ')\\s+(\\S+)\\s+(.+)$'));
    if (m1) { cur = { listDate: m1[1], listTime: m1[2], code: m1[3], name: m1[4].trim(), actualDate: '', actualTime: '', raw: t }; exams.push(cur); continue; }
    if (cur) cur.raw += '\n' + t;   // 不認得的續行，保留在原文
  }
  for (const e of exams) {
    const src = e.actualDate || e.listDate;
    e.examDate = rocToGreg(src);
    e.dateSource = e.actualDate ? 'actual' : 'list';
  }
  return exams;
}

let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

// ROC → 西元
ok(rocToGreg('115-11-25') === '2026-11-25', 'ROC 115-11-25 -> 2026-11-25');
ok(rocToGreg('99-1-2') === '2010-01-02', 'ROC 99-1-2 -> 2010-01-02（補零）');
ok(rocToGreg('bad') === '', '壞日期 -> 空字串');

// 兩筆假檢查，第二筆實際執行時間和清單時間差一天
const txt = [
  '110-01-02 09:53 90001 FAKE-A (FAKE-A) ',
  ' 110-01-02 09:53  實際執行時間：110-01-02 09:01 ',
  '110-02-03 15:49 90002 FAKE-B  X光檢查 (FAKE-B) ',
  ' 110-02-03 15:49  實際執行時間：110-02-01 09:31',
].join('\n');
const ex = parseExamCopy(txt);
ok(ex.length === 2, '兩筆檢查');
ok(ex[0].code === '90001' && ex[0].name === 'FAKE-A (FAKE-A)', '第1筆 代碼/名稱拆出（名稱含括號照寫）');
ok(ex[0].examDate === '2021-01-02' && ex[0].dateSource === 'actual', '第1筆 檢查日期用實際執行時間轉西元');
ok(ex[1].name === 'FAKE-B  X光檢查 (FAKE-B)', '第2筆 名稱含空白/中文/括號照寫');
ok(ex[1].examDate === '2021-02-01' && ex[1].actualTime === '09:31', '第2筆 檢查日期用實際執行(110-02-01)非清單(110-02-03)');
ok(ex[1].listDate === '110-02-03' && ex[1].listTime === '15:49', '第2筆 清單時間原樣保留');
ok(ex[0].raw.includes('實際執行時間'), '複製原文保留兩行');

// 沒有「實際執行時間」那行 → 用第1行日期、標來源 list
const txt2 = ['110-03-04 08:00 90003 FAKE-C (FAKE-C)'].join('\n');
const ex2 = parseExamCopy(txt2);
ok(ex2.length === 1 && ex2[0].examDate === '2021-03-04' && ex2[0].dateSource === 'list', '沒有實際執行時間時用第1行日期、標來源');

if (fail) { console.log(`\n✗ ${fail} 項沒過`); process.exit(1); }
console.log('\n檢查複製日期解析模型測試 全部通過（假資料）');
