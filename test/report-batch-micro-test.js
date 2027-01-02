'use strict';
// 微生複製內容解析的契約測試（離線模型，全部用假菌名/假藥名/假代碼，無任何病人資料）。
// 真正執行的是 report-batch.ps1 的 Parse-MicroClip（CI 自我測試驗），這裡用 JS 模型把解析邏輯在本機先釘住。
// 格式（Tim 2027-01-02 告知，結構而非內容）：
//   - 開頭可有 1+ 行「代碼␠␠檢驗名稱」(代碼像 99001-1；2 個以上空白)
//   - 「01/02…」開頭＝結果行：菌名＋菌落數（>100000、50000…），或 No growth 這類沒有菌名的
//   - 縮排的「判讀值␠藥名縮寫␠(全名)」＝藥敏，歸給上面那隻菌；判讀值 S/R/I/SDD/NS 或 MIC 數值
//   - 不認得的行保留原文、另外標記（unparsed）
// 多隻菌的實際格式還沒看過 → 下一版拿到 Tim 的實機（遮蔽）輸出再校正；此處為推測。
const assert = require('assert');

function parseMicro(txt) {
  const lines = String(txt).split(/\r?\n/);
  const tests = [], bugs = [], unparsed = [];
  let curCode = '', curName = '', curBug = null;
  for (const raw of lines) {
    const t = raw.trim();
    if (!t) continue;
    const indented = /^\s/.test(raw);   // 藥敏行有縮排；代碼行和 01/02 結果行沒有縮排 → 用縮排分辨，避免 MIC 數值和代碼/編號撞在一起
    let m;
    // 藥敏行：判讀值 S/R/I/SDD/NS（不論縮排，字母不會和代碼撞），或縮排的 MIC 數值（comparator/小數/1-3 位數）
    if ((m = t.match(/^(SDD|NS|[SRI])\s+(.+)$/)) || (indented && (m = t.match(/^([<>]=?\s*\d[\d.]*|\d+\.\d+|\d{1,3})\s+(.+)$/)))) {
      const interp = m[1].replace(/\s+/g, ''); let drug = m[2].trim(), full = '';
      const f = drug.match(/^(.*?)\s*\(([^)]*)\)\s*$/);
      if (f) { drug = f[1].trim(); full = f[2].trim(); }
      if (curBug) curBug.sens.push({ interp, drug, full }); else unparsed.push(t);
      continue;
    }
    // 結果行：開頭剛好 2 位編號（01, 02…）再接空白
    if ((m = t.match(/^(\d{2})\s+(.*)$/))) {
      const rest = m[2].trim();
      if (/no\s+growth/i.test(rest)) { curBug = { code: curCode, testName: curName, bug: '', colony: '', noGrowth: rest, sens: [] }; bugs.push(curBug); continue; }
      let bug = rest, colony = '';
      const c = rest.match(/^(.*?)\s+([<>]?=?\s*\d[\d,]*)\s*$/);
      if (c) { bug = c[1].trim(); colony = c[2].replace(/\s+/g, ''); }
      curBug = { code: curCode, testName: curName, bug, colony, noGrowth: '', sens: [] }; bugs.push(curBug); continue;
    }
    // 檢驗代碼＋名稱：代碼（3+ 位數，可含 -數字）後 2+ 空白再接名稱
    if ((m = t.match(/^(\d{3,}(?:-\d+)?)\s{2,}(.+)$/))) { curCode = m[1]; curName = m[2].trim(); tests.push({ code: curCode, name: curName }); continue; }
    unparsed.push(t);
  }
  return { tests, bugs, unparsed, lines: lines.filter(x => x.trim()).length };
}

let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

// A) 單菌＋藥敏（假資料）
const A = parseMicro([
  '99001-1  Fake Aerobic Culture',
  '99002-1  Fake Sensitivity Panel',
  '01     Fakeococcus testarum >100000',
  ' S       AA (Alphacillin)',
  ' R       BB (Betamycin)',
  ' I       CC (Gammacin)',
].join('\n'));
ok(A.tests.length === 2, 'A：讀到 2 行檢驗代碼＋名稱');
ok(A.bugs.length === 1 && A.bugs[0].bug === 'Fakeococcus testarum' && A.bugs[0].colony === '>100000', 'A：1 隻菌、菌名和菌落數分開');
ok(A.bugs[0].sens.length === 3 && A.bugs[0].sens[0].interp === 'S' && A.bugs[0].sens[0].drug === 'AA' && A.bugs[0].sens[0].full === 'Alphacillin', 'A：3 筆藥敏，判讀值/縮寫/全名分開');
ok(A.unparsed.length === 0, 'A：沒有不認得的行');

// B) No growth：沒有菌名，不可當成菌名
const B = parseMicro([
  '99010  Fake Blood Culture',
  '01     No growth until 72 hours',
  '02     No growth until final subculture',
].join('\n'));
ok(B.bugs.length === 2 && B.bugs.every(b => b.bug === '' && b.noGrowth), 'B：No growth 兩列都沒有菌名、標成 noGrowth');
ok(B.bugs.every(b => b.sens.length === 0), 'B：No growth 沒有藥敏');

// C) 多隻菌：藥敏要歸給正確的菌
const C = parseMicro([
  '99020-1  Fake Culture',
  '99021-1  Fake Sensitivity',
  '01     Firstus fakei >100000',
  ' S       AA (Alphacillin)',
  ' R       BB (Betamycin)',
  '02     Secondus testi 50000',
  ' SDD     DD (Deltacin)',
  ' NS      EE (Epsilon)',
].join('\n'));
ok(C.bugs.length === 2, 'C：2 隻菌');
ok(C.bugs[0].bug === 'Firstus fakei' && C.bugs[0].sens.length === 2 && C.bugs[0].sens.map(s => s.interp).join(',') === 'S,R', 'C：第 1 隻菌配到 S,R');
ok(C.bugs[1].bug === 'Secondus testi' && C.bugs[1].sens.length === 2 && C.bugs[1].sens.map(s => s.interp).join(',') === 'SDD,NS', 'C：第 2 隻菌配到 SDD,NS（含 SDD/NS）');

// D) 不認得的行保留、標記，不亂丟
const D = parseMicro(['99030  Fake Culture', '01     Thirdus x 1000', '??? weird line that matches nothing'].join('\n'));
ok(D.unparsed.length === 1 && D.unparsed[0] === '??? weird line that matches nothing', 'D：不認得的行進 unparsed、保留原文');

if (fail) { console.log(`\n✗ ${fail} 項沒過`); process.exit(1); }
console.log('\n微生解析模型測試 全部通過（假資料）');
