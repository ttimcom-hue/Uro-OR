#!/usr/bin/env node
// 離線測試：全文和上一列相同時的「交叉重讀」有沒有擋掉誤記。
// 收取時本來就會等全文格載好（Read-RowText 會輪詢到文字穩定），所以「載入慢」的報告新舊版都等得到。
// 真正的風險（coordinator）是：某列其實是空白、或全文格沒更新，還留著上一列的字，看起來「和上一列相同」，
// 舊版就把上一列的舊報告當成這列自己的、記成收到（比漏收更難發現）。
// 新版在「和上一列相同」時，先跳到一個內容不同的參照列、再跳回本列重載才定案：
//   本列真的有報告（即使整串同句）→ 重載後和參照列不同 → 確認收到；
//   本列其實空白／沒更新 → 重載後還是參照列的字 → 未能交叉確認（這位標 NEED_CHECK、不記完成），絕不當成這列自己的。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

const A = '報告全文 A（假）';
// own=這列自己的報告（null＝其實沒有文字報告，全文格會留著上一列的字）；slow 只影響載入時間，收取會等到，不另設
const rows = [
  { own: A },                         // 0
  { own: A },                         // 1 和上一列同一句，真的是這列自己的 → 要收
  { own: null },                      // 2 空白列：全文格留著上一列舊字（A）
  { own: '報告全文 B（假）' },         // 3 不同報告（載入慢也等得到）
  { own: '報告全文 C（假）' },         // 4
];

// 全文格：選到有報告的列＝顯示那列的報告（收取會等到穩定）；選到空白列＝維持目前顯示（上一列舊字）。
function makeBox() {
  let shown = '';
  return (i) => { if (rows[i].own !== null) shown = rows[i].own; return shown; };  // 空白列不改 shown
}

// 舊：選到＝讀（已等穩定）＝收；和上一列相同也照收
function collectOld() {
  const box = makeBox();
  return rows.map((_, i) => { const t = box(i); return { row: i, text: t || null }; });
}

// 新：和上一列相同時，借一個內容不同的參照列、再回本列重載才定案
function collectNew() {
  const box = makeBox(); const out = []; let prev = '';
  for (let i = 0; i < rows.length; i++) {
    let t = box(i);
    if (t && t === prev) {
      const cands = []; if (i < rows.length - 1) cands.push(i + 1); if (i > 0) cands.push(i - 1);
      if (i !== 0) cands.push(0); if (i !== rows.length - 1) cands.push(rows.length - 1);
      let awayTxt = t;
      for (const a of [...new Set(cands)]) { awayTxt = box(a); if (awayTxt !== t) break; }  // 找內容不同的參照列
      const iTxt = box(i);                                                                   // 跳回本列重載
      if (awayTxt === t) out.push({ row: i, text: iTxt, unsure: true });        // 借不到不同的參照列：未能確認
      else if (!iTxt) out.push({ row: i, text: null });                          // 重載後空的＝這列沒報告
      else if (iTxt !== awayTxt) out.push({ row: i, text: iTxt });               // 和參照列不同＝這列自己的
      else out.push({ row: i, text: iTxt, unsure: true });                       // 還是參照列的字＝未能確認
      prev = box(i);
      continue;
    }
    out.push({ row: i, text: t || null });
    prev = t;
  }
  return out;
}

const oldOut = collectOld();
const newOut = collectNew();

// 舊版：第 2 列（空白）把上一列舊字 A 當成自己的報告收下
const oldBad = oldOut.filter((r, i) => rows[i].own === null && r.text === A).length;
ok(oldBad === 1, `舊版把空白列記成上一列的舊報告：${oldBad} 列（應為 1）`);

// 新版安全目標：沒有任何一列「被當成確認、內容卻是別列的字」
const newSilentWrong = newOut.filter((r, i) => rows[i].own === null && r.text === A && !r.unsure).length;
ok(newSilentWrong === 0, `新版沒有把舊報告當成空白列自己的、還記成收到（${newSilentWrong} 列，應為 0）`);
ok(newOut[1].text === A && !newOut[1].unsure, '新版：真的和上一列同句的列仍收到、且是確認的');
ok(newOut[2].text !== A || newOut[2].unsure, '新版：空白列不會被當成上一列的舊報告（空的或標未能確認）');
ok(newOut[3].text === '報告全文 B（假）', '新版：不同報告照收');
ok(newOut[4].text === '報告全文 C（假）', '新版：不同報告照收');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
