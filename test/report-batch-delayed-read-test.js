#!/usr/bin/env node
// 離線測試：全文格「延遲更新、上一列殘留」的讀法（對應 report-batch.ps1 的 Read-Changed / Reread-Decide）。
// Tim 2027-01-02 在院內親眼看到：婦科第 2 列≠第 1 列，卻被記成第 1 列的字、當成 DUP（第 2 列報告流失）。
// 原因：全文格換列後會延遲更新、先殘留上一列的字；舊讀法太早就採用，把殘留字記成這列的。
// 修法：讀到「離開上一列的字(priorTxt)並穩定」才採用——快就馬上走、慢才等。只用假資料。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

// Read-Changed 模型（以「讀第幾次」代替時間）：一直讀 seq，直到出現「非空、且和 priorTxt 不同」的值並連續穩定 settle 次才回；
// 一直沒離開 priorTxt 就回 priorTxt（呼叫端再判斷是同句還是沒載出）。
function readChanged(seq, priorTxt, settle = 2) {
  let cand = priorTxt, run = 0, left = false;
  for (const v of seq) {
    if (v !== priorTxt && v !== '') {
      left = true;
      if (v === cand) { run++; if (run >= settle) return v; }
      else { cand = v; run = 1; }
    }
  }
  return left ? cand : priorTxt;
}

// 1) 婦科：殘留「列1A」幾次後才換成這列自己的「列2B」——要回列2B，不是列1A
ok(readChanged(['列1A', '列1A', '列1A', '列2B', '列2B', '列2B'], '列1A') === '列2B', '殘留上一列的字後，換成這列自己的報告（列2B，不是列1A）');
// 2) 晚出現：先空白幾次才出現 A——要回 A
ok(readChanged(['', '', '', 'A', 'A', 'A'], '') === 'A', '晚幾次才出現也等得到（回 A）');
// 3) 真同句：整段都是 priorTxt，從沒離開——回 priorTxt（呼叫端標「同句」，交叉重讀再定案）
ok(readChanged(['同句', '同句', '同句'], '同句') === '同句', '真同句：一直沒離開 priorTxt，回 priorTxt');
// 4) 離開後又穩定在新值：中途閃動最後穩定在 B——回 B
ok(readChanged(['A', 'A', 'X', 'B', 'B', 'B'], 'A') === 'B', '中途閃動、最後穩定在新值 B');

// Reread-Decide 模型（乾淨版：跳到哪列就讀那列自己的字，無殘留）：
// 借一個「內容和上一列不同」的參照列，跳去再跳回本列重載，認出本列自己的報告；整類真同句就標 allSame。
function rereadDecide(own, i, prevOwn, refIn) {
  let sel = i; let ref = refIn;
  const jump = (r) => { sel = r; return true; };
  const read = () => own[sel];
  const n = own.length;
  const findRef = (skip) => {
    const order = []; if (i < n - 1) order.push(i + 1); if (i > 0) order.push(i - 1);
    for (let a = 0; a < n; a++) if (a !== i && !order.includes(a)) order.push(a);
    for (const a of order) { if (a === skip) continue; jump(a); const t = read(); if (t && t !== prevOwn) return { row: a, txt: t }; }
    return null;
  };
  if (ref === 'allsame') { jump(i); return { kind: 'text', text: prevOwn, confirmed: false, allSame: true, refOut: 'allsame' }; }
  if (ref == null) { ref = findRef(-1); if (ref == null) ref = 'allsame'; }
  if (ref === 'allsame') { jump(i); return { kind: 'text', text: prevOwn, confirmed: false, allSame: true, refOut: 'allsame' }; }
  if (ref.row === i) { const r2 = findRef(i); if (r2 == null) { jump(i); return { kind: 'text', text: prevOwn, confirmed: false, allSame: true, refOut: ref }; } ref = r2; }
  jump(ref.row); read();            // 洗成參照列的字
  jump(i); const t = read();        // 回本列重載
  if (!t || t === ref.txt) return { kind: 'empty', refOut: ref };
  if (t === prevOwn) return { kind: 'text', text: prevOwn, confirmed: true, same: true, refOut: ref };
  return { kind: 'text', text: t, confirmed: true, refOut: ref };
}

// 收列1（i=1），上一列是 A報告；列2 是 C報告（內容不同）可當參照 → 認出列1自己的 B報告
const dOwn = rereadDecide(['A報告', 'B報告', 'C報告'], 1, 'A報告', null);
ok(dOwn.kind === 'text' && dOwn.text === 'B報告' && dOwn.confirmed, '借不同內容的參照列，認出本列自己的報告 B報告');
// 整類真同句：找不到內容不同的參照列 → 標 allSame、照收、不誤報
const dAll = rereadDecide(['同句', '同句', '同句'], 1, '同句', null);
ok(dAll.allSame && dAll.text === '同句' && dAll.refOut === 'allsame', '整類真同句：標 allSame、照收');
// 重載後仍是 prevOwn（這列真的和上一列同字）→ 確認為同句、不流失
const dSame = rereadDecide(['A報告', 'A報告', 'C報告'], 1, 'A報告', null);
ok(dSame.kind === 'text' && dSame.text === 'A報告' && dSame.same, '重載後仍是上一列的字＝真同句，照收');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
