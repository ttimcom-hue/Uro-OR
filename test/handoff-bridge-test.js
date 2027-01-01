// 🔄 A+ 自動同步（不用把交班單共用給科務入口）測試：Code.gs 的排隊／外掛看到的交班單（hoBrEnq_、hoBrView_、hoBrSync_）
// 與 HandoffDoc.gs 的小幫手讀名單、寫黃底（hdBrSnap_、hdBrApply_）。只用假資料。node test/handoff-bridge-test.js
const fs = require('fs'), path = require('path'), assert = require('assert'), vm = require('vm');
const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const cut = (s, a, b) => { const i = s.indexOf(a), j = s.indexOf(b, i); assert(i >= 0 && j > i, '找不到 ' + a); return s.slice(i, j); };
let n = 0; const ok = (c, m) => { assert(c, m); n++; };

/* ---------- 伺服器 ---------- */
const S = {}; vm.createContext(S);
vm.runInContext(cut(code, 'const hoMrn_=', '\n') + '\n' + cut(code, 'function hoAppendOnly_(', '\n') + '\nconst hoF=c=>({});const hoOps=c=>[];let HO_ALT="";\n' +
  cut(code, 'const HO_BR_TTL=', '// 外掛（b.mine）') + cut(code, '// 排隊：同一位病人', '\n/* ----------'), S);
const row = ['6031A\n王測試 70M\n10000001', 'HTN', '# BPH', '', 'Cefa D1', '', 'OPD'];
let q = S.hoBrEnq_([], { tab: 'cur', op: 'aplus', orig: row, add: { 4: ['12/2 Cefa D2'], 6: ['拔 Foley'] }, drop: [] });
ok(q.length === 1 && q[0].key === '10000001' && q[0].add[4][0] === '12/2 Cefa D2', '排隊用病歷號當鍵');
q = S.hoBrEnq_(q, { tab: 'cur', op: 'aplus', orig: row, add: { 4: ['12/3 Cefa D3'] }, drop: [{ j: 4, i: 1, text: '12/2 Cefa D2' }] });
ok(q.length === 1 && q[0].add[4].join() === '12/3 Cefa D3' && q[0].add[6][0] === '拔 Foley', '同一位：這次寫的欄位換新的，其他欄位保留');
ok(q[0].drop.length === 1 && q[0].drop[0].text === '12/2 Cefa D2' && q[0].drop[0].i == null, 'drop 只記欄位和文字');
q = S.hoBrEnq_(q, { tab: 'cur', op: 'edit', orig: row, next: ['', 'HTN', '# BPH', '', 'Cefa D1', 'Cr 1.0', 'OPD'] });
ok(q[0].add[5][0] === 'Cr 1.0', 'edit 只加新行：轉成加行');
assert.throws(() => S.hoBrEnq_(q, { tab: 'cur', op: 'edit', orig: row, next: ['', 'DM', '# BPH', '', 'Cefa D1', '', 'OPD'] }), /只能加新行/); n++;
assert.throws(() => S.hoBrEnq_(q, { tab: 'cur', op: 'dc', orig: row }), /側邊欄/); n++;
ok(S.hoBrEnq_(q, { tab: 'cur', op: 'aplus', orig: ['x\n10000009'], add: {}, drop: [] }) === q, '沒東西要寫就不排');
// 外掛看到的＝名單＋排隊（黃底）
const snap = { cur: [{ c: row.slice(), hl: [] }, { c: ['6032\n李測試\n10000002', '', '', '', 'A\n舊建議', '', ''], hl: [{ j: 4, i: 1, text: '舊建議' }] }], up: [], at: Date.now() };
let d = S.hoBrView_(snap, q);
const r0 = d.cur[0];
ok(r0.c[4] === 'Cefa D1\n12/3 Cefa D3' && r0.c[6] === 'OPD\n拔 Foley' && r0.c[5] === 'Cr 1.0', '排隊的行接在格子後面（空格子直接填）: ' + JSON.stringify(r0.c));
ok(JSON.stringify(r0.hl) === JSON.stringify([{ j: 4, i: 1, text: '12/3 Cefa D3' }, { j: 5, i: 0, text: 'Cr 1.0' }, { j: 6, i: 1, text: '拔 Foley' }]), '排隊的行算黃底（外掛不會再建議一次）: ' + JSON.stringify(r0.hl));
ok(d.pend === 1 && r0.q === 1 && snap.cur[0].c[4] === 'Cefa D1', '不改到快取裡的原本名單');
const q2 = S.hoBrEnq_([], { tab: 'cur', op: 'aplus', orig: d.cur[1].c, add: { 4: ['新建議'] }, drop: [{ j: 4, i: 1, text: '舊建議' }] });
d = S.hoBrView_(snap, q2);
ok(d.cur[1].c[4] === 'A\n新建議' && d.cur[1].hl.length === 1 && d.cur[1].hl[0].text === '新建議', '換掉文件裡的舊黃底');

/* ---------- 交班單小幫手 ---------- */
const H = {}; vm.createContext(H); vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'HandoffDoc.gs'), 'utf8'), H);
const ET = { TABLE_CELL: 'CELL', PARAGRAPH: 'P', TABLE: 'TABLE', LIST_ITEM: 'LI' };
function mkPara(t, parent, bg) { const p = { t, parent, bg: bg || null, getType: () => ET.PARAGRAPH, asParagraph: () => p, getText: () => p.t, asText: () => ({ getText: () => p.t }),
  setText(v) { if (v === '') throw new Error('empty'); p.t = v; }, clear() { p.t = ''; p.bg = null; return p; },
  editAsText: () => ({ getText: () => p.t, getBackgroundColor: () => p.bg, setBackgroundColor: (a, b, c) => { p.bg = c; }, setFontSize() {}, setFontFamily() {}, getFontFamily: () => null }),
  removeFromParent() { const ps = p.parent.paras; ps.splice(ps.indexOf(p), 1); } }; return p; }
function mkCell(t) { const c = { paras: [], getText: () => c.paras.map(p => p.t).join('\n'), getNumChildren: () => c.paras.length, getChild: i => c.paras[i],
  appendParagraph(v) { const p = mkPara(v, c); c.paras.push(p); return p; }, editAsText: () => ({ getText: () => c.getText(), setFontSize() {}, setFontFamily() {} }) };
  String(t).split('\n').forEach(l => c.paras.push(mkPara(l, c))); return c; }
function mkTable(rows) { const tb = { rows: rows.map(cs => { const r = { cells: cs.map(mkCell), getNumCells: () => r.cells.length, getCell: j => r.cells[j] }; return r; }),
  getNumRows: () => tb.rows.length, getRow: i => tb.rows[i], setBorderColor() {}, setBorderWidth() {} }; return tb; }
const HD = ['床號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
const cur = mkTable([HD, row, ['6032\n李測試\n10000002', '', '', '', 'A\n舊建議', '', ''], ['', '', '', '', '', '', '']]);
cur.rows[2].cells[4].paras[1].bg = '#fff2a8';
const body = (tbs, paras) => ({ getTables: () => tbs, getNumChildren: () => (paras || []).length, getChild: i => paras[i] });
const tab = (title, b) => ({ getTitle: () => title, asDocumentTab: () => ({ getBody: () => b }), getChildTabs: () => [] });
const doc = { getTabs: () => [tab('目前住院中', body([cur], [mkPara('交班注意：測試', null)])), tab('即將入院名單', body([mkTable([HD])])), tab('2026-12', body([]))] };
Object.assign(H, { DocumentApp: { ElementType: ET } });
let sn = H.hdBrSnap_(doc);
ok(sn.cur.length === 2 && sn.cur[0].c[0] === row[0] && !sn.cur[0].hl, '名單略過標題列與空白列');
ok(JSON.stringify(sn.cur[1].hl) === JSON.stringify([{ j: 4, i: 1, text: '舊建議' }]), '黃底行的位置: ' + JSON.stringify(sn.cur[1].hl));
ok(sn.notes[0] === '交班注意：測試' && sn.months[0] === '2026-12' && sn.up.length === 0, '備註與月份');
const ops = [...q, ...q2, { id: 'x', tab: 'cur', key: '99999999', add: { 6: ['找不到的人'] }, drop: [] }];
const done = H.hdBrApply_(doc, ops);
ok(done.length === 3, '處理過（含找不到的人）都回報 done');
const c4 = cur.rows[1].cells[4];
ok(c4.getText() === 'Cefa D1\n12/3 Cefa D3' && c4.paras[1].bg === '#fff2a8' && c4.paras[0].bg == null, '新行黃底、舊行不動');
ok(cur.rows[1].cells[5].getText() === 'Cr 1.0' && cur.rows[1].cells[5].paras.length === 1, '空格子直接填');
ok(cur.rows[2].cells[4].getText() === 'A\n新建議' && cur.rows[2].cells[4].paras[1].bg === '#fff2a8', '舊黃底換成新的');
H.hdBrApply_(doc, q);
ok(cur.rows[1].cells[4].getText() === 'Cefa D1\n12/3 Cefa D3', '同樣的黃底行不重複寫');
cur.rows[1].cells[6].paras[1].bg = null;   // 本人接受了（去黃底）
H.hdBrApply_(doc, [{ id: 'y', tab: 'cur', key: '10000001', add: {}, drop: [{ j: 6, text: '拔 Foley' }] }]);
ok(cur.rows[1].cells[6].getText() === 'OPD\n拔 Foley', '已接受（不是黃底）的不會被刪');
sn = H.hdBrSnap_(doc);
ok(sn.cur[0].hl.length === 2, '寫完再送一次名單，黃底位置跟著更新');
// 交班網站與外掛
const hand = fs.readFileSync(path.join(__dirname, '..', 'handoff.html'), 'utf8'), ext = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'content.js'), 'utf8');
ok(/data-act="barcopy"/.test(hand) && /data-act="barcode"/.test(hand) && /via==='br'/.test(hand), '交班網站有「複製小幫手程式」「產生登入碼」與自動同步狀態');
ok(/via === 'br'/.test(ext), '外掛顯示自動同步的說明');
ok(/if\(b\.action==='hdbr'\)return run\(\(\)=>hoBrSync_\(b\)\)/.test(code) && /cf\.via==='br'\)return hoBrApi_/.test(code), '伺服器接上同步與外掛讀寫');
console.log('✓ handoff-bridge-test 通過 ' + n + ' 項');
