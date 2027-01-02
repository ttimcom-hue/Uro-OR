#!/usr/bin/env node
// 離線測試：全文和上一列相同時的「交叉重讀」有沒有擋掉誤記。
// 收取時本來就會等全文格載好（Read-RowText 會輪詢到文字穩定），所以「載入慢」的報告新舊版都等得到。
// 真正的風險（coordinator）是：某列其實是空白、或全文格沒更新，還留著上一列的字，看起來「和上一列相同」，
// 舊版就把上一列的舊報告當成這列自己的、記成收到（比漏收更難發現）。
// 新版（g）：每類找一個「內容和本類報告不同的參照列」並快取，之後每一同句列都先經過參照列、再回本列重載才讀。
//   回本列讀到和參照列不同＝本列自己的（整串同句也能確認）；還是參照列的字或空的＝本列沒載出自己的＝當沒報告（不記參照列的字）。
//   整類同句（找不到內容不同的參照列）＝照收、只標「整類同句」，不誤報需核對。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

const A = '報告全文 A（假）';

// 全文格：選到有報告的列＝顯示那列的報告（收取會等到穩定）；選到空白列＝維持目前顯示（上一列舊字）。
function makeBox(rows) {
  let shown = '';
  return (i) => { if (rows[i].own !== null) shown = rows[i].own; return shown; };
}

// 舊：選到＝讀＝收；和上一列相同也照收（會把空白列記成上一列的字）
function collectOld(rows) {
  const box = makeBox(rows);
  return rows.map((_, i) => { const t = box(i); return { row: i, text: t || null }; });
}

// 新（g）：和上一列相同時，經過本類快取的參照列（內容不同）再回本列重載才定案
function collectNew(rows) {
  const box = makeBox(rows); const out = []; let prev = ''; let ref = undefined; // undefined=未找, null=整類同句
  for (let i = 0; i < rows.length; i++) {
    let t = box(i);
    if (t && t === prev) {
      if (ref === undefined) {                                   // 本類第一次：找一個內容和本列不同的參照列
        ref = null;
        for (let a = 0; a < rows.length; a++) { if (a === i) continue; const ta = box(a); if (ta && ta !== t) { ref = { row: a, txt: ta }; break; } }
        box(i);                                                   // 回本列
      }
      if (ref === null) { out.push({ row: i, text: t, allSame: true }); prev = t; continue; }  // 整類同句：照收、標註；prev 記已定案內容
      if (ref.row === i) { ref = null; for (let a = 0; a < rows.length; a++) { if (a === i) continue; const ta = box(a); if (ta && ta !== t) { ref = { row: a, txt: ta }; break; } } box(i); if (ref === null) { out.push({ row: i, text: t, allSame: true }); prev = t; continue; } }  // 快取的參照列剛好是本列：為本列另找一個
      box(ref.row);                                               // 先洗成參照列的字
      const iTxt = box(i);                                        // 回本列重載
      if (iTxt && iTxt !== ref.txt) { out.push({ row: i, text: iTxt }); prev = iTxt; }   // 和參照列不同＝本列自己的
      else { out.push({ row: i, text: null }); prev = ''; }       // 空的或還是參照列的字＝當沒報告（不記參照列的字），prev 記空
      continue;
    }
    out.push({ row: i, text: t || null });
    prev = t;
  }
  return out;
}

// 情境 1：有字列、同句列、空白列、不同報告混在一起
const mixed = [{ own: A }, { own: A }, { own: null }, { own: '報告全文 B（假）' }, { own: '報告全文 C（假）' }];
const oldOut = collectOld(mixed);
const newOut = collectNew(mixed);
ok(oldOut.filter((r, i) => mixed[i].own === null && r.text === A).length === 1, '舊版把空白列記成上一列的舊報告（1 列）');
ok(newOut.filter((r, i) => mixed[i].own === null && r.text === A).length === 0, '新版沒有把舊報告記成空白列自己的');
ok(newOut[1].text === A, '新版：真的和上一列同句的列仍收到');
ok(newOut[2].text === null, '新版：空白列當沒報告（不記成上一列的舊字）');
ok(newOut[3].text === '報告全文 B（假）' && newOut[4].text === '報告全文 C（假）', '新版：不同報告照收');

// 情境 2：整類都同一句（找不到內容不同的參照列）→ 照收、每列標整類同句、都不丟
const allSame = [{ own: A }, { own: A }, { own: A }, { own: A }];
const asOut = collectNew(allSame);
ok(asOut.every(r => r.text === A), '整類同句：每列都照收、不丟');
ok(asOut.slice(1).every(r => r.allSame), '整類同句：同句列都標「整類同句」（不誤報需核對）');

// 情境 3：借到參照列後本列其實是空的（還顯示參照列的字）→ 當沒報告，不把參照列的字記進來
const staleCase = [{ own: '報告全文 D（假）' }, { own: A }, { own: A }, { own: null }];
const stOut = collectNew(staleCase);
ok(stOut[3].text === null, '借到參照列後空白列＝當沒報告（不記參照列 D 或同句 A）');
ok(stOut[3].text !== '報告全文 D（假）', '空白列絕不記成參照列的字');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
