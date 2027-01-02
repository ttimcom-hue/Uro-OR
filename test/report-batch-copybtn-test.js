#!/usr/bin/env node
// 離線測試：複製鍵定位邏輯（對應 report-batch.ps1 的 Find-CopyButton）。
// 同一橫列 5 或 6 顆圖示鍵，由左到右第 3＝複製(id52)、第 2＝儲存(id53)。
// 檢查畫面右邊會多一顆 AI 鍵（共 6 顆），前 5 顆順序不變、第 6 顆絕不按。
// 除了位置，還要求第 2 顆 id=53、第 3 顆 id=52，任一不符就不按（防呆）。只用假座標/假 id，無病人資料。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

function findCopyButton(buttons) {
  const cand = (buttons || []).filter(Boolean);
  if (cand.length < 5) return { Ok: false, Reason: '不足 5' };
  const rows = [];
  for (const b of cand) {
    let r = rows.find(x => Math.abs(x.y - b.Y) <= 8);
    if (!r) { r = { y: b.Y, items: [] }; rows.push(r); }
    r.items.push(b);
  }
  const hits = rows.filter(r => r.items.length === 5 || r.items.length === 6);
  if (hits.length !== 1) return { Ok: false, Reason: '符合列數 ' + hits.length };
  const row = hits[0].items.slice().sort((a, b) => a.X - b.X);
  if (row[1].Id !== 53 || row[2].Id !== 52) return { Ok: false, Reason: 'id 對不上' };
  return { Ok: true, Row: row, Copy: row[2], Save: row[1], Count: row.length };
}

// 真機順序（Tim 2027-01-02）：x 由小到大 id=49,53,52,51,50
const five = [{ X: 500, Y: 40, Id: 50 }, { X: 100, Y: 41, Id: 49 }, { X: 300, Y: 40, Id: 52 }, { X: 200, Y: 40, Id: 53 }, { X: 400, Y: 41, Id: 51 }];
const r5 = findCopyButton(five);
ok(r5.Ok && r5.Copy.X === 300 && r5.Copy.Id === 52 && r5.Save.X === 200 && r5.Save.Id === 53 && r5.Count === 5, '5 顆：第 3＝複製(id52,x300)、第 2＝儲存(id53,x200)');

// 檢查畫面：右邊多一顆 AI 鍵（id 99），共 6 顆；複製仍是第 3 顆 id52，AI 鍵(最右)不選
const six = [{ X: 100, Y: 40, Id: 49 }, { X: 200, Y: 40, Id: 53 }, { X: 300, Y: 40, Id: 52 }, { X: 400, Y: 40, Id: 51 }, { X: 500, Y: 40, Id: 50 }, { X: 600, Y: 40, Id: 99 }];
const r6 = findCopyButton(six);
ok(r6.Ok && r6.Copy.Id === 52 && r6.Copy.X === 300 && r6.Count === 6, '6 顆（多一顆 AI 鍵）：複製仍是第 3 顆 id52，Count=6');
ok(r6.Ok && r6.Copy.Id !== 99 && r6.Save.Id !== 99, 'AI 鍵(id99)不會被選成複製或儲存');

// 不足 5 顆：不按
ok(!findCopyButton(five.slice(0, 4)).Ok, '只有 4 顆：不按');

// 分兩橫列（3+2）：沒有剛好 5/6 顆同列，不按
const split = [{ X: 100, Y: 40, Id: 49 }, { X: 200, Y: 40, Id: 53 }, { X: 300, Y: 40, Id: 52 }, { X: 100, Y: 200, Id: 60 }, { X: 200, Y: 200, Id: 61 }];
ok(!findCopyButton(split).Ok, '分兩橫列：不按');

// 位置對但 id 對不上（第 2 顆不是 53、第 3 顆不是 52）：不按
const wrongId = [{ X: 100, Y: 40, Id: 49 }, { X: 200, Y: 40, Id: 50 }, { X: 300, Y: 40, Id: 51 }, { X: 400, Y: 40, Id: 52 }, { X: 500, Y: 40, Id: 53 }];
ok(!findCopyButton(wrongId).Ok, 'id 對不上（第2顆非53、第3顆非52）：不按');

// 7 顆（多於 6）：沒有剛好 5/6 顆同列，不按
const seven = six.concat([{ X: 700, Y: 40, Id: 98 }]);
ok(!findCopyButton(seven).Ok, '7 顆同列：不按');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
