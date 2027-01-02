// 離線模擬：證明「舊版每列從 Home 往下數、會經過第 1 列」造成把第 1 列報告記到別列（DUP/漏收），
// 而「新版從上一列只按一次 Down、不經過第 1 列」每列都讀到自己的報告。全部假資料、純邏輯，不需 pwsh。
//
// 模型（對應 report-batch.ps1 的讀取判斷）：
// - reader：掃過報告格會出現的內容，取第一個「非空、且和上一筆 $last 不同」的當成這一列的全文；都沒有＝NO_TEXT。
// - collector：和 seenTxt 比對，重覆的記 DUP、否則 OK；$last 每列更新成報告格最後顯示的內容。
// - 舊版選第 i 列＝Home 再往下，過程會先閃到第 0 列(清單第 1 列)的報告，reader 可能先抓到它 → 記成第 i 列。
// - 新版選第 i 列＝從第 i-1 列按一次 Down，只載入第 i 列的報告，不會閃到第 0 列。
const assert = require('assert');

// rows[0] 是清單第 1 列；'' 代表這列沒有文字報告
const rows = ['RPT-A', 'RPT-B', 'RPT-C', '', 'RPT-D', 'RPT-E', '', 'RPT-F', 'RPT-G', 'RPT-H'];

function collect(paneSeq) {
  let last = '';            // $last：報告格上一次顯示的內容
  const seen = {};          // 全文 -> 第一次出現的列（1 起算）
  const recs = [];
  for (let i = 0; i < rows.length; i++) {
    const samples = paneSeq(i, last);
    let text = null;
    for (const s of samples) { if (s && s !== last) { text = s; break; } }   // 第一個非空、和上一筆不同的
    last = samples.length ? samples[samples.length - 1] : last;              // $last 更新成最後顯示的
    if (text === null) { recs.push({ row: i, status: 'NO_TEXT' }); continue; }
    if (Object.prototype.hasOwnProperty.call(seen, text)) { recs.push({ row: i, status: 'DUP', dupOf: seen[text] }); continue; }
    seen[text] = i; recs.push({ row: i, status: 'OK', text });
  }
  return recs;
}

// 舊版：每列 Home 再往下數 → 先閃到第 0 列報告，再到第 i 列（沒報告就停在閃到的第 0 列）
const oldSeq = (i, last) => {
  if (i === 0) return [rows[0]];
  const own = rows[i] ? rows[i] : rows[0];   // 這列沒報告＝畫面還留著閃過去的第 0 列
  return [rows[0], own];
};
// 新版：從上一列按一次 Down，只載入第 i 列（沒報告就維持上一列的畫面＝$last）
const newSeq = (i, last) => {
  if (i === 0) return [rows[0]];
  return [rows[i] ? rows[i] : last];
};

const distinctReports = [...new Set(rows.filter(Boolean))];
const collected = recs => [...new Set(recs.filter(r => r.status === 'OK').map(r => r.text))];

const oldRecs = collect(oldSeq);
const newRecs = collect(newSeq);

// 舊版：應該出現多列被記成「和第 1 列(列 0)相同」的 DUP，而且漏收真正的報告
const oldDupOf0 = oldRecs.filter(r => r.status === 'DUP' && r.dupOf === 0).length;
assert.ok(oldDupOf0 >= 3, '舊版應重現「多列被記成和第 1 列相同」的污染（實際 ' + oldDupOf0 + ' 列）\n' + JSON.stringify(oldRecs));
assert.ok(collected(oldRecs).length < distinctReports.length, '舊版應漏收部分報告（收到 ' + collected(oldRecs).length + '／共 ' + distinctReports.length + '）');

// 新版：每一份報告都收到、一次，沒有假的「和第 1 列相同」，每列不是自己的報告就是 NO_TEXT
assert.deepStrictEqual(collected(newRecs).sort(), distinctReports.sort(), '新版應收齊每一份報告\n' + JSON.stringify(newRecs));
for (let i = 0; i < rows.length; i++) {
  const r = newRecs[i];
  if (rows[i]) { assert.ok(r.status === 'OK' && r.text === rows[i] || r.status === 'DUP', '新版第 ' + (i + 1) + ' 列應讀到自己的報告'); }
  else { assert.strictEqual(r.status, 'NO_TEXT', '新版沒報告的列應記 NO_TEXT'); }
}
assert.strictEqual(newRecs.filter(r => r.status === 'DUP' && r.dupOf === 0 && rows[r.row] && rows[r.row] !== rows[0]).length, 0, '新版不應把有自己報告的列誤記成和第 1 列相同');

console.log('舊版污染：DUP(和第1列相同)=' + oldDupOf0 + '、收到 ' + collected(oldRecs).length + '／' + distinctReports.length + ' 份');
console.log('新版：收到 ' + collected(newRecs).length + '／' + distinctReports.length + ' 份，無污染');
console.log('選列污染模擬 ✓');
