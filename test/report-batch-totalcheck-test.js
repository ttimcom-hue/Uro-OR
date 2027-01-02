#!/usr/bin/env node
// 離線測試：全部類別總數核對。把每個期間「各單項種類列數加總（收的＋只數不收的檢驗類）」
// 和「全部類別」總數比；對不上＝很可能有種類沒讀到（例如選單漏讀、或某類沒計到）→ 這位標需核對、不記完成。
// 不含彙總/搜尋那種合併檢視（影像類、檢驗搜尋），因為它們和單項重疊會重複計。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

// 模型：把每個有計到的單項種類的列數加進該期間的加總，最後和全部類別比
function crossCheck(allTotals, counted) {
  const periodSum = {};
  for (const c of counted) periodSum[c.period] = (periodSum[c.period] || 0) + c.rows;
  let suspect = false; const lines = [];
  for (const t of Object.keys(allTotals)) {
    const exp = allTotals[t], got = periodSum[t] || 0;
    if (exp > 0 && got !== exp) { suspect = true; lines.push(`${t}: 全部${exp}≠加總${got}`); }
  }
  return { suspect, lines };
}

// 情境 1：全部類別 2年內=10；單項 CT=3 超音=4 生化(檢驗只數)=3 → 加總 10 ＝ 全部，對得上
const r1 = crossCheck({ '2年內': 10 }, [
  { period: '2年內', cat: 'CT', rows: 3 },
  { period: '2年內', cat: '超音', rows: 4 },
  { period: '2年內', cat: '生化', rows: 3 },   // 檢驗類：只數不收，仍計入核對
]);
ok(!r1.suspect, '各單項加總＝全部類別 → 不標需核對');

// 情境 2：選單漏讀，CT 這類根本沒被讀到 → 加總 7 < 全部 10 → 對不上、標需核對
const r2 = crossCheck({ '2年內': 10 }, [
  { period: '2年內', cat: '超音', rows: 4 },
  { period: '2年內', cat: '生化', rows: 3 },
]);
ok(r2.suspect && r2.lines[0].includes('加總7'), '漏讀一類（加總少了）→ 標需核對');

// 情境 3：多期間，一個對得上、一個對不上 → 整體標需核對
const r3 = crossCheck({ '2年內': 6, '2年以上': 9 }, [
  { period: '2年內', cat: 'CT', rows: 6 },
  { period: '2年以上', cat: 'CT', rows: 5 },   // 2年以上少了 4（例如 CT 以外的類沒讀到）
]);
ok(r3.suspect && r3.lines.length === 1 && r3.lines[0].includes('2年以上'), '多期間：只有對不上的那個期間被點名、整體需核對');

// 情境 4：全部類別總數讀不到（0）→ 不據此判（避免誤報）
const r4 = crossCheck({ '2年內': 0 }, [{ period: '2年內', cat: 'CT', rows: 3 }]);
ok(!r4.suspect, '全部類別總數是 0（讀不到）→ 不據此判需核對');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
