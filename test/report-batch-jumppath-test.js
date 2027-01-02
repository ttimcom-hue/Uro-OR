#!/usr/bin/env node
// 離線模型：全文格「依經過的每一列延遲更新」時，交叉重讀跳列的讀法（對應 report-batch.ps1 的 Step-Confirm/Bounce-One/Reread-TwoWay/Read-Changed）。
// Tim 2027-01-02：心電/婦科/細胞有幾列被記成第 1 列的字。原因：重讀用 HOME 再往下、經過第 1 列，跳回本列時全文格先殘留第 1 列的字、停滿就被採用。
// 這裡把全文格模型成「換列後先殘留上一個顯示，過了 delay 才變成目前列」，用真實的相對/HOME 跳法各跑一遍：
//   舊法（HOME 重讀）會把某些列記成第 1 列；新法（相對跳相鄰列、上下兩方向確認）每列都對。延遲取 200/600/1500ms。只用假資料。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

const STEP = 150, SETTLE = 400, CAP = 3000;   // 對應 PS：stepMs=150、settleMs=400、同文上限≈3s

// 全文格模型：顯示延遲 delay ms 才跟上目前選取列；換列時先殘留「換之前顯示的字」。虛擬時鐘以 ms 前進。
class Box {
  constructor(rowText, delay) { this.rowText = rowText; this.delay = delay; this.t = 0; this.sel = 0; this.changedAt = 0; this.residue = ''; }
  now() { return this.t; }
  sleep(ms) { this.t += ms; }
  read() { this.t += 1; return (this.t - this.changedAt >= this.delay) ? this.rowText[this.sel] : this.residue; }  // 讀一次也讓時間走一點
  _move(to) { this.residue = this.read(); this.sel = to; this.changedAt = this.t; }   // 換列：殘留目前顯示，開始載新列
  step(dir) { const to = Math.max(0, Math.min(this.rowText.length - 1, this.sel + dir)); this._move(to); }
  home(i) { this.residue = this.rowText[0]; this.sel = i; this.changedAt = this.t; }   // HOME 到第0列再往下 i：殘留第0列的字（這就是 bug 來源）
}

// Read-Changed：等全文格離開 priorTxt、變成非空並穩定 SETTLE 才回；一直沒離開就回 priorTxt。
function readChanged(box, prior, cap) {
  const start = box.now(); let cand = prior, since = null, left = false;
  while (box.now() - start < cap) {
    box.sleep(STEP);
    const v = box.read();
    if (v !== prior && v !== '') { left = true; if (v === cand) { if (since !== null && box.now() - since >= SETTLE) return v; } else { cand = v; since = box.now(); } }
  }
  return left ? cand : prior;
}
function stepConfirm(box, dir, target) { for (let k = 0; k < 4; k++) { if (box.sel === target) return true; box.step(dir); box.sleep(STEP); } return box.sel === target; }
function bounceOne(box, i, dir, cap) {
  const cur0 = box.read();
  if (!stepConfirm(box, dir, i + dir)) return { Ok: false };
  const adj = readChanged(box, cur0, cap);
  if (!stepConfirm(box, -dir, i)) return { Ok: false };
  const own = readChanged(box, adj, cap);
  if (box.sel !== i) return { Ok: false };
  // own 可能 == adj（本列和相鄰列同文）——那也是本列自己的內容，不可當空。只有真的空才回空。
  return { Ok: true, Own: own || '' };
}
function rereadTwoWay(box, i, n, firstTxt, cap) {
  const vals = [];
  if (i < n - 1) { const d = bounceOne(box, i, 1, cap); if (d.Ok) vals.push(d.Own); }
  if (i > 0) { const u = bounceOne(box, i, -1, cap); if (u.Ok) vals.push(u.Own); }
  if (vals.length === 0) return { text: firstTxt, unsure: true };
  if (vals.length >= 2) { if (vals[0] === vals[1]) return vals[0] ? { text: vals[0], confirmed: true, same: vals[0] === firstTxt } : { empty: true }; return { text: firstTxt, unsure: true }; }
  return vals[0] ? { text: vals[0], confirmed: true, same: vals[0] === firstTxt, oneway: true } : { empty: true };
}

// 收一整類：逐列用相對單步往下（主流程），和上一列同文時才重讀。rereadMode = 'home'（舊）或 'rel'（新）。
function collect(rowText, delay, rereadMode) {
  const box = new Box(rowText, delay);
  const n = rowText.length; const out = []; let prevOwn = ''; box.home(0);
  for (let i = 0; i < n; i++) {
    if (i > 0) { stepConfirm(box, 1, i); }                      // 主流程：相對單步往下（兩種模式都一樣，這不是 bug 來源）
    const txt = readChanged(box, prevOwn, CAP);                 // 第一次讀：等離開上一列的字
    if (txt !== prevOwn) { out.push(txt); prevOwn = txt; continue; }   // 不同＝本列自己的
    // 和上一列同文：重讀定案
    let rr;
    if (rereadMode === 'home') {
      // 舊法：HOME 再往下到某參照列、再 HOME 回本列 —— 跳回時殘留第0列的字，停滿 SETTLE 就被採用
      const ref = (i + 1 < n) ? i + 1 : i - 1;
      box.home(ref); readChanged(box, prevOwn, CAP);
      box.home(i); const got = readChanged(box, rowText[ref], CAP);  // 期望讀到本列，但殘留第0列的字
      rr = { text: got, confirmed: true, same: got === prevOwn };
    } else {
      rr = rereadTwoWay(box, i, n, prevOwn, CAP);
    }
    if (rr.empty) { out.push(null); prevOwn = ''; continue; }
    out.push({ text: rr.text, unsure: !!rr.unsure || (rr.confirmed && !rr.same && rr.text !== prevOwn) });
    prevOwn = rr.text;
  }
  return out.map(x => (x && typeof x === 'object') ? x : { text: x, unsure: false });
}

const T = t => 'RPT-' + t;
const scenarios = {
  '心電': [1, 1, 2, 3, 4, 5, 3, 3, 3, 3, 2, 3],
  '婦科': [1, 2, 3, 4, 5, 6, 7, 8, 9, 10],
  '細胞': [1, 1, 1, 2, 3, 3, 2],
};

for (const delay of [200, 600, 1500]) {
  for (const [name, types] of Object.entries(scenarios)) {
    const rowText = types.map(T);
    const outNew = collect(rowText, delay, 'rel');
    const allRight = outNew.every((o, i) => o.text === rowText[i]);
    ok(allRight, `新法 ${name} delay=${delay}：每列都讀到自己的報告` + (allRight ? '' : ' 得到 ' + JSON.stringify(outNew.map(o => o.text))));
  }
}
// 證明舊法（HOME 重讀）會記錯：心電 delay=600 至少有一列被記成第 0 列的字 RPT-1
const badTypes = scenarios['心電'], badText = badTypes.map(T);
const outOld = collect(badText, 600, 'home');
const wrong = outOld.map((o, i) => ({ i, got: o.text, want: badText[i] })).filter(x => x.got !== x.want);
ok(wrong.length > 0, '舊法（HOME 重讀）心電 delay=600 會把同文列記錯（新測試抓得到 n 版的 bug）：錯 ' + wrong.length + ' 列');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
