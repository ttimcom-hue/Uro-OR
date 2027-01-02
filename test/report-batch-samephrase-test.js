// 離線模擬 Read-RowText + 收集判定（Tim 2027-01-02）：全文格有字就算收到，連續多列同一句（像肺功「Normal Ventilatory Function」）
// 也全收、保留全文；只有全文格是空的才算 NO_TEXT（像口內攝影）。重複的仍保留全文、算收到，只註記和哪一列相同。
const assert = require('assert');

// 選到第 i 列後、全文格穩定顯示的內容（'' = 空格子）。和上一列相同也回 text（same=true），不丟成 NO_TEXT。
function readRow(boxText, prevText) {
  if (!boxText) return { kind: 'empty' };
  return { kind: 'text', text: boxText, same: (boxText === prevText) };
}
function collect(rows) {
  let prev = ''; const seen = {}; const recs = [];
  for (let i = 0; i < rows.length; i++) {
    const r = readRow(rows[i], prev);
    if (rows[i]) { prev = rows[i]; }                      // $last 以看得見的全文為準；空格子不更新
    if (r.kind !== 'text') { recs.push({ i, status: 'NO_TEXT' }); continue; }
    if (Object.prototype.hasOwnProperty.call(seen, r.text)) { recs.push({ i, status: 'DUP', text: r.text }); continue; }
    seen[r.text] = i; recs.push({ i, status: 'OK', text: r.text, same: r.same });
  }
  return recs;
}
const gotN = recs => recs.filter(r => r.status === 'OK' || r.status === 'DUP').length;     // DUP 也算收到
const noText = recs => recs.filter(r => r.status === 'NO_TEXT').length;

// 連續整類同一句：全收（1 OK + 其餘 DUP），一列都不能記 NO_TEXT
let r = collect(['Normal', 'Normal', 'Normal', 'Normal', 'Normal']);
assert.strictEqual(gotN(r), 5, '連續同一句 5 列要全收，實得 ' + gotN(r));
assert.strictEqual(noText(r), 0, '同一句不可記 NO_TEXT');

// 真的空白（口內攝影）：記 NO_TEXT、不收
r = collect(['', '', '']);
assert.strictEqual(gotN(r), 0); assert.strictEqual(noText(r), 3, '空格子才算 NO_TEXT');

// 混合：真報告、跨段同一句、空白夾在中間
r = collect(['A 報告', 'Normal', 'Normal', '', 'Normal', 'B 報告']);
assert.strictEqual(gotN(r), 5, 'A、Normal×3、B 都收（空白那列不收）');
assert.strictEqual(noText(r), 1);
assert.ok(r[2].status === 'DUP' && r[4].status === 'DUP', '重複的同一句記 DUP、仍算收到');

console.log('同句/空白收集模擬 ✓ 連續同句全收、空白才 NO_TEXT、重複保留全文算收到');
