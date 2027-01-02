// 離線模擬：檢查種類選單隨清單載入逐步補齊，中間 9 類（細胞…乳房）插在「影像類」前面。
// 舊版換病人後馬上讀 → 只讀到 6 類；新版先查「全部類別」把清單載完、等選單項目數穩定再讀 → 讀到全部 15 類。
// 對應 Tim 2027-01-02 的截圖：全 15 類，工具只讀到 牙X、肺功、Ｘ光、生化、影像類、檢驗搜尋。
const assert = require('assert');

const head = ['牙X', '肺功', 'Ｘ光', '生化'];
const mid = ['細胞', '微生', 'CT', '血凝', '尿液', '急生', '血液', '超音', '乳房'];   // 隨資料載入逐一插在「影像類」前
const tail = ['影像類', '檢驗搜尋'];                                                   // 固定尾端，一開始就在
const full = [...head, ...mid, ...tail];

// 選單在 tick t 的內容：head + 已插入的前 t 個 mid + tail
function comboAtTick(t) { return [...head, ...mid.slice(0, Math.max(0, Math.min(t, mid.length))), ...tail]; }

// 舊版：換病人後立刻讀（還在 tick 0，中段還沒插）
const oldMenu = comboAtTick(0);

// 新版 Wait-ComboStable：項目數連續 3 次相同才算載完（這裡每讀一次 tick 前進一格，模擬陸續載入）
function waitComboStable(start) {
  let t = start, last = null, stable = 0;
  while (t < 50) {
    const cur = comboAtTick(t).join('|');
    if (cur === last) stable++; else { stable = 1; last = cur; }
    if (stable >= 3) return comboAtTick(t);
    t++;
  }
  return comboAtTick(t);
}
const newMenu = waitComboStable(0);

assert.strictEqual(oldMenu.length, 6, '舊版只讀到 6 類（含固定尾端），實得 ' + oldMenu.length);
const missed = full.filter(x => !oldMenu.includes(x));
assert.deepStrictEqual(missed.slice().sort(), mid.slice().sort(), '舊版漏掉的正是中間 9 類（細胞…乳房）');
for (const x of full) assert.ok(newMenu.includes(x), '新版要讀到 ' + x);
assert.strictEqual(newMenu.length, full.length, '新版讀到全部 ' + full.length + ' 類');

console.log('選單載入時機模擬 ✓ 舊版 ' + oldMenu.length + '/' + full.length + '，新版 ' + newMenu.length + '/' + full.length);
