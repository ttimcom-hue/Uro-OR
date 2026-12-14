// ===== 交班單小幫手（裝在「黃部長交班單」Google 文件自己的 Apps Script，不是試算表那一份）=====
// 用途：在 Google 文件編輯即將入院／住院中名單時，游標放到某位病人那一列，
//       側邊欄自動用第一格的病歷號查「已出院名單」各月份的舊住院紀錄與癌症討論會追蹤表，
//       有紀錄就跳出提示，按一下帶入該列（不覆蓋原本內容，只接在後面）。
// 安裝：交班單 → 擴充功能 → Apps Script → 把本檔整份貼進去存檔 → 重新整理交班單
//       → 選單「🩺 交班工具 › 開啟病人紀錄小幫手」→ 第一次要授權。
// 只能在電腦版瀏覽器用（Google 文件手機 App 不支援 Apps Script 選單）；手機請用交班網站的「新增病人」。
// 側邊欄也可直接「🛏 入院」（即將入院→目前住院中）與「🏠 出院」（目前住院中→已出院名單的當月分頁）。
// 另有「🟨 A+ 建議」：Chrome 外掛 A+ 交班小幫手用黃底寫進來的行，在側邊欄逐條接受（去黃底）或拒絕（刪掉）。
// 病人資料只在這份文件與追蹤表之間讀寫，不會送到別的地方。
const HD_CANCER_ID = '1OaCFv8mcIf8lKyyX__Tj_at4Y8KsX5q50r7F2F6riiI';  // 癌症討論會追蹤表（與 Code.gs 的 CANCER_ID 相同）
const HD_COLS = ['床號／姓名／病歷號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];

function onOpen() {
  DocumentApp.getUi().createMenu('🩺 交班工具')
    .addItem('開啟病人紀錄小幫手', 'hdShow')
    .addItem('重新讀取出院名單（剛搬過出院時）', 'hdReload')
    .addToUi();
}
function onInstall() { onOpen(); }
function hdShow() { DocumentApp.getUi().showSidebar(HtmlService.createHtmlOutput(hdHtml_()).setTitle('病人紀錄小幫手')); }
function hdReload() { hdDc_(true); return true; }

/* ---------- 共用 ---------- */
const hdMrn_ = s => (String(s || '').match(/(?:^|\D)(\d{7,9})(?!\d)/) || [])[1] || '';
const hdIsMonth_ = t => /^\d{4}-\d{2}$/.test(String(t || '').trim());
function hdTabs_(doc) { const out = []; const walk = ts => (ts || []).forEach(t => { out.push(t); walk(t.getChildTabs && t.getChildTabs()); }); walk(doc.getTabs()); return out; }
function hdTbl_(b) { const ts = b ? b.getTables() : []; for (let i = 0; i < ts.length; i++) if (ts[i].getNumRows() && ts[i].getRow(0).getNumCells() >= 7) return ts[i]; return null; }
function hdCells_(r) { const c = []; for (let j = 0; j < 7; j++) c.push(j < r.getNumCells() ? r.getCell(j).getText() : ''); return c; }
const hdHdr_ = c => /past history/i.test(c[1] || '');
// 分頁種類：cur＝目前住院中、up＝即將入院、month＝已出院名單的月份子分頁（2026-11…），其他＝''
const hdKind_ = t => { t = String(t || '').trim(); return hdIsMonth_(t) ? 'month' : /住院中/.test(t) ? 'cur' : /入院/.test(t) && !/出院/.test(t) ? 'up' : ''; };

/* ---------- 游標所在的病人列 ---------- */
// 回傳 null（沒有游標）、{none:1}（不在病人表格裡）、或 {tab,title,t,r,key,c,mrn}
function hdHere() {
  const doc = DocumentApp.getActiveDocument(); let el = null;
  const cur = doc.getCursor();
  if (cur) el = cur.getElement();
  else { const s = doc.getSelection(); const re = s && s.getRangeElements(); if (re && re.length) el = re[0].getElement(); }
  if (!el) return null;
  const T = DocumentApp.ElementType; let cell = null;
  for (let e = el; e; e = e.getParent()) if (e.getType() === T.TABLE_CELL) { cell = e; break; }
  if (!cell) return { none: 1 };
  const row = cell.getParentRow(), tbl = row.getParentTable();
  if (row.getNumCells() < 7) return { none: 1 };
  const tab = doc.getActiveTab(), body = tab.asDocumentTab().getBody();
  let t; try { t = body.getChildIndex(tbl); } catch (e) { return { none: 1 }; }
  const r = tbl.getChildIndex(row), c = hdCells_(row);
  if (hdHdr_(c)) return { none: 1 };
  return { tab: tab.getId(), title: tab.getTitle(), t, r, key: c[0], c, mrn: hdMrn_(c[0]), month: hdIsMonth_(tab.getTitle()), kind: hdKind_(tab.getTitle()) };
}

/* ---------- 查紀錄 ---------- */
// 已出院名單所有月份 → [{m,c,mrn}]，新的月份在前；存 5 分鐘快取（分段存，避免超過單筆上限）
function hdDc_(force) {
  const C = CacheService.getDocumentCache();
  if (!force && C) {
    const n = C.get('hdDcN');
    if (n != null) { const ks = []; for (let i = 0; i < +n; i++) ks.push('hdDc' + i); const g = C.getAll(ks);
      if (ks.every(k => g[k] != null)) try { return JSON.parse(ks.map(k => g[k]).join('')); } catch (e) {} }
  }
  const out = [];
  hdTabs_(DocumentApp.getActiveDocument()).filter(t => hdIsMonth_(t.getTitle())).forEach(t => {
    const tb = hdTbl_(t.asDocumentTab().getBody()); if (!tb) return;
    for (let i = 0; i < tb.getNumRows(); i++) { const c = hdCells_(tb.getRow(i)), mrn = hdMrn_(c[0]); if (mrn) out.push({ m: t.getTitle().trim(), c, mrn }); }
  });
  out.sort((a, b) => b.m.localeCompare(a.m));
  if (C) try { const s = JSON.stringify(out), p = {}; let n = 0; for (let i = 0; i < s.length; i += 25000) p['hdDc' + (n++)] = s.slice(i, i + 25000); p.hdDcN = String(n); C.putAll(p, 300); } catch (e) {}
  return out;
}
// 癌症討論會追蹤表（個案追蹤＋達文西術前，只讀）：{mrn:{trk:[…],dv:{…}}}；沒有權限時丟錯
function hdCancer_(mrns) {
  const want = {}; (mrns || []).forEach(m => { m = String(m || '').replace(/\D/g, ''); if (m) want[m] = 1; }); const out = {};
  if (!Object.keys(want).length) return out;
  const ss = SpreadsheetApp.openById(HD_CANCER_ID);
  const tr = ss.getSheetByName('個案追蹤');
  if (tr && tr.getLastRow() > 1) tr.getRange(2, 1, tr.getLastRow() - 1, 17).getDisplayValues().forEach(r => { const m = String(r[2]).replace(/\D/g, ''); if (!want[m]) return;
    (out[m] = out[m] || {}).trk = (out[m].trk || []).concat([{ st: r[0], opd: r[3], op: r[4], mtg: r[5], vs: r[8], dx: r[9], concl: r[10], path: r[11], todo: r[14] }]); });
  const dv = ss.getSheetByName('達文西術前');
  if (dv && dv.getLastRow() > 1) dv.getRange(2, 1, dv.getLastRow() - 1, 19).getDisplayValues().forEach(r => { const m = String(r[3]).replace(/\D/g, ''); if (!want[m]) return;
    (out[m] = out[m] || {}).dv = { psa: r[8], bx: r[9], bxd: r[10], mri: r[12], tpv: r[13], adt: r[14], hx: r[15], iief: r[16], note: r[17] }; });
  return out;
}
// 寫進交班單的癌症討論會文字（與交班網站 handoff.html 的 ccText 相同格式，網站會認得已帶入）
function hdCcText_(cc) {
  if (!cc) return { pi: '', plan: '' }; const t = (cc.trk || []).slice(-1)[0] || {}, d = cc.dv || {};
  const dv = [d.psa && 'PSA ' + d.psa, d.bx && 'Bx ' + d.bx + (d.bxd ? ' (' + d.bxd + ')' : ''), d.mri && 'MRI ' + d.mri, d.tpv && 'TPV ' + d.tpv + 'cc', d.adt && 'ADT ' + d.adt, d.hx && '手術史 ' + d.hx, d.iief && 'IIEF-5 ' + d.iief].filter(Boolean);
  const pi = [('【癌症討論會' + (t.mtg ? ' ' + t.mtg : '') + '】' + (t.dx || '')).trim(), ...dv, t.concl && '結論：' + t.concl].filter(Boolean).join('\n');
  const plan = [t.todo && '【討論會注意】' + t.todo, d.note && '【術前注意】' + d.note].filter(Boolean).join('\n');
  return { pi, plan };
}
function hdLookup(mrn) {
  mrn = String(mrn || '').replace(/\D/g, ''); if (mrn.length < 7) return null;
  const prev = hdDc_(false).filter(x => x.mrn === mrn);
  let cancer = null, ccErr = '';
  try { cancer = hdCancer_([mrn])[mrn] || null; } catch (e) { ccErr = '讀不到癌症討論會追蹤表（' + (e.message || e) + '）'; }
  return { mrn, prev, cancer, cc: hdCcText_(cancer), ccErr };
}
// 掃描目前分頁的病人表格：哪些人有舊住院或癌症討論會資料、帶入了沒
function hdScan() {
  const doc = DocumentApp.getActiveDocument(), tab = doc.getActiveTab(), body = tab.asDocumentTab().getBody(), tb = hdTbl_(body);
  if (!tb) return { title: tab.getTitle(), list: [] };
  const t = body.getChildIndex(tb), rows = [];
  for (let i = 0; i < tb.getNumRows(); i++) { const c = hdCells_(tb.getRow(i)); if (hdHdr_(c)) continue; const mrn = hdMrn_(c[0]); if (mrn) rows.push({ r: i, c, mrn }); }
  const dc = hdDc_(false); let cc = {}, ccErr = '';
  try { cc = hdCancer_(rows.map(x => x.mrn)); } catch (e) { ccErr = '讀不到癌症討論會追蹤表'; }
  const list = rows.map(x => ({ tab: tab.getId(), t, r: x.r, key: x.c[0], mrn: x.mrn,
    np: dc.filter(d => d.mrn === x.mrn).length, cc: !!cc[x.mrn],
    ccDone: x.c[2].indexOf('【癌症討論會') >= 0, prevDone: x.c[4].indexOf('（前次 ') >= 0 })).filter(x => x.np || x.cc);
  return { title: tab.getTitle(), list, ccErr };
}
// 把游標移到某一列（掃描結果點一下）
function hdGo(ref) {
  const doc = DocumentApp.getActiveDocument(), row = hdRow_(doc, ref), cell = row.getCell(0);
  doc.setCursor(doc.newPosition(cell.getChild(0), 0)); return true;
}

/* ---------- 帶入 ---------- */
function hdRow_(doc, ref) {
  const tab = doc.getTab(ref.tab); if (!tab) throw new Error('找不到那個分頁');
  const body = tab.asDocumentTab().getBody(); let row;
  try { row = body.getChild(ref.t).asTable().getRow(ref.r); } catch (e) { row = null; }
  if (!row || hdCells_(row)[0] !== ref.key) throw new Error('那一列已經變動，請再點一下病人那一列');
  return row;
}
// 接在格子最後（空格子就直接填），每行一個段落
function hdPut_(cell, v) {
  const L = String(v).split('\n');
  if (!cell.getText().trim() && cell.getNumChildren() && cell.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH) cell.getChild(0).asParagraph().setText(L.shift());
  L.forEach(l => cell.appendParagraph(l));
}
// kind='prev'：data={m,c,cols:[1..6]} 帶入某次舊住院的欄位；kind='cc'：帶入癌症討論會（PI 與 Plan）
function hdApply(ref, kind, data) {
  const lock = LockService.getDocumentLock(); if (lock) lock.waitLock(10000);
  try {
    const doc = DocumentApp.getActiveDocument(), row = hdRow_(doc, ref), c = hdCells_(row), add = {};
    if (kind === 'prev') {
      (data.cols || []).forEach(j => { j = +j; if (!(j >= 1 && j <= 6)) return; let v = String((data.c || [])[j] || '').trim(); if (!v) return;
        if (j === 4) v = '（前次 ' + data.m + ' 住院）\n' + v; add[j] = v; });
    } else if (kind === 'cc') {
      const mrn = hdMrn_(c[0]); const x = hdCcText_(hdCancer_([mrn])[mrn]);
      if (x.pi && c[2].indexOf('【癌症討論會') < 0) add[2] = x.pi;
      if (x.plan && c[6].indexOf('【討論會注意') < 0 && c[6].indexOf('【術前注意') < 0) add[6] = x.plan;
    } else throw new Error('bad kind');
    let n = 0;
    Object.keys(add).forEach(j => { const cell = row.getCell(+j); if (cell.getText().indexOf(add[j]) >= 0) return; hdPut_(cell, add[j]); n++; });
    return { n, c: hdCells_(row) };
  } finally { if (lock) lock.releaseLock(); }
}

/* ---------- 入院／出院（整列搬到別的分頁，格式一起搬）---------- */
// op='admit'：即將入院那一列 → 目前住院中最後面；opt.bed 有填就取代第一格第一行（原本是預計入院日）
// op='dc'：目前住院中那一列 → 已出院名單底下 opt.dcd（YYYY-MM-DD）那個月份分頁；opt.note 有填就在 Plan 加「出院後：…」
// 月份分頁要先自己在文件裡新增（Apps Script 不能新增分頁），沒有就擋下來、什麼都不動。
function hdMove(ref, op, opt) {
  opt = opt || {};
  const lock = LockService.getDocumentLock(); if (lock) lock.waitLock(10000);
  try {
    const doc = DocumentApp.getActiveDocument(), src = doc.getTab(ref.tab); if (!src) throw new Error('找不到那個分頁');
    const kind = hdKind_(src.getTitle()), tabs = hdTabs_(doc);
    let dst, ym = '';
    if (op === 'admit') {
      if (kind !== 'up') throw new Error('入院只能從「即將入院」分頁');
      dst = tabs.find(t => hdKind_(t.getTitle()) === 'cur'); if (!dst) throw new Error('找不到「目前住院中」分頁');
    } else if (op === 'dc') {
      if (kind !== 'cur') throw new Error('出院只能從「目前住院中」分頁');
      ym = String(opt.dcd || '').slice(0, 7); if (!/^\d{4}-\d{2}$/.test(ym)) throw new Error('請選出院日期');
      dst = tabs.find(t => hdIsMonth_(t.getTitle()) && t.getTitle().trim() === ym);
      if (!dst) throw new Error('「已出院名單」底下還沒有「' + ym + '」分頁：請先在文件左邊分頁列新增這個子分頁（名稱打 ' + ym + '），並從上個月複製表格標題列，再按一次出院');
    } else throw new Error('bad op');
    const dtb = hdTbl_(dst.asDocumentTab().getBody()); if (!dtb) throw new Error('「' + dst.getTitle() + '」分頁裡沒有 7 欄的表格（可從別的分頁複製表格標題列過去）');
    const row = hdRow_(doc, ref), tbl = row.getParentTable();
    const nr = dtb.appendTableRow(row.copy());
    if (op === 'admit' && String(opt.bed || '').trim()) { const c0 = nr.getCell(0), L = c0.getText().split('\n'); L[0] = String(opt.bed).trim(); c0.setText(L.join('\n')); }
    if (op === 'dc' && String(opt.note || '').trim()) nr.getCell(Math.min(6, nr.getNumCells() - 1)).appendParagraph('出院後：' + String(opt.note).trim());
    // 表格只剩這一列時不能刪（會連表格一起不見），改成清空
    if (tbl.getNumRows() > 1) tbl.removeRow(tbl.getChildIndex(row));
    else for (let j = 0; j < row.getNumCells(); j++) row.getCell(j).setText('');
    if (op === 'dc') { const C = CacheService.getDocumentCache(); if (C) C.remove('hdDcN'); }
    return { to: dst.getTitle(), tab: dst.getId(), t: dst.asDocumentTab().getBody().getChildIndex(dtb), r: dtb.getNumRows() - 1, key: nr.getCell(0).getText() };
  } finally { if (lock) lock.releaseLock(); }
}

/* ---------- A+ 建議（A+ 交班小幫手用黃底寫進來的行）---------- */
// Chrome 外掛「A+ 交班小幫手」選「黃底寫進文件」時，新行會標這個底色（與 Code.gs 的 HO_HL 相同）。
// 接受＝去掉黃底（變成一般內容）；拒絕＝刪掉那一行。直接在文件裡改字、手動去黃底或刪掉也可以。
const HD_HL = '#fff2a8';
function hdPara_(e) { const T = DocumentApp.ElementType, k = e.getType(); return k === T.PARAGRAPH ? e.asParagraph() : k === T.LIST_ITEM ? e.asListItem() : null; }
function hdIsHl_(p) { const t = p.editAsText(), s = t.getText(); if (!s.trim()) return false; const c = t.getBackgroundColor(0); return !!c && String(c).toLowerCase() === HD_HL; }
// 所有病人分頁（月份的出院名單除外）裡的黃底行 → [{tab,title,t,r,key,items:[{j,i,text}]}]
function hdSugScan() {
  const out = [];
  hdTabs_(DocumentApp.getActiveDocument()).forEach(tab => {
    if (hdIsMonth_(tab.getTitle())) return;
    const body = tab.asDocumentTab().getBody(), tb = hdTbl_(body); if (!tb) return;
    const t = body.getChildIndex(tb);
    for (let r = 0; r < tb.getNumRows(); r++) {
      const row = tb.getRow(r); if (row.getNumCells() < 7) continue;
      const c = hdCells_(row); if (hdHdr_(c)) continue;
      const items = [];
      for (let j = 1; j < 7; j++) { const cell = row.getCell(j);
        for (let i = 0; i < cell.getNumChildren(); i++) { const p = hdPara_(cell.getChild(i)); if (p && hdIsHl_(p)) items.push({ j, i, text: p.getText() }); } }
      if (items.length) out.push({ tab: tab.getId(), title: tab.getTitle(), t, r, key: c[0], items });
    }
  });
  return out;
}
// ok=true 接受、false 拒絕；list=[{tab,t,r,key,j,i,text}]。文字被改過或已不是黃底的略過
// 抗生素等「藥名 D天數」（A+ 交班小幫手，同外掛 core.js 的 dayKey）：p＝剛接受或直接寫入的那一行；同一格已有同一種藥的舊行（不是黃底）
// → 只把舊行的天數改成新的（保留原本格式、位置），刪掉 p。回傳 true＝合併了
function hdDayKey_(s){s=String(s||'');const D=/\bD(\d{1,3})\b/;if(!D.test(s))return'';return s.replace(/^\s*\d{1,2}\/\d{1,2}\s*/,'').replace(D,'D#').replace(/[！-～]/g,c=>String.fromCharCode(c.charCodeAt(0)-0xFEE0)).replace(/　/g,' ').replace(/\s+/g,'').toLowerCase()}
function hdDayMerge_(cell,p){const s0=p.getText(),k=hdDayKey_(s0);if(!k||cell.getNumChildren()<2)return false;const nd=s0.match(/\bD(\d{1,3})\b/)[1],pi=cell.getChildIndex(p);
  for(let i=0;i<cell.getNumChildren();i++){if(i===pi)continue;const q=hdPara_(cell.getChild(i));if(!q||hdIsHl_(q)||hdDayKey_(q.getText())!==k)continue;
    const m=q.getText().match(/\bD(\d{1,3})\b/);if(+nd<=+m[1])return false;const t=q.editAsText(),at=m.index+1;t.insertText(at+m[1].length,nd);t.deleteText(at,at+m[1].length-1);p.removeFromParent();return true}
  return false}
function hdSugDo(list, ok) {
  const lock = LockService.getDocumentLock(); if (lock) lock.waitLock(10000);
  try {
    const doc = DocumentApp.getActiveDocument(); let n = 0, skip = 0;
    // 同一格從下面往上處理，刪掉一行不會影響上面幾行的位置
    (list || []).slice().sort((a, b) => b.i - a.i).forEach(x => {
      let row; try { row = hdRow_(doc, x); } catch (e) { skip++; return; }
      const j = +x.j; if (!(j >= 1 && j <= 6)) { skip++; return; }
      const cell = row.getCell(j); if (x.i >= cell.getNumChildren()) { skip++; return; }
      const p = hdPara_(cell.getChild(x.i));
      if (!p || p.getText() !== x.text || !hdIsHl_(p)) { skip++; return; }
      if (ok) { p.editAsText().setBackgroundColor(0, x.text.length - 1, null); hdDayMerge_(cell, p); }
      else if (cell.getNumChildren() > 1) p.removeFromParent(); else p.setText('');
      n++;
    });
    return { n, skip };
  } finally { if (lock) lock.releaseLock(); }
}

/* ---------- 側邊欄 ---------- */
function hdHtml_() {
  return '<!DOCTYPE html><html><head><base target="_top"><meta charset="utf-8"><style>' +
  'body{font:13px/1.5 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:10px;color:#1f2937}' +
  'h3{margin:0 0 6px;font-size:14px}.note{color:#6b7280;font-size:12px}.card{border:1px solid #e5e7eb;border-radius:8px;padding:8px;margin:8px 0;background:#fff}' +
  '.hit{background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:8px;margin:6px 0;font-weight:600}' +
  '.btn{border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit}.btn.p{background:#2563eb;color:#fff;border-color:#2563eb}.btn:disabled{opacity:.5;cursor:default}' +
  '.pre{white-space:pre-wrap;font-size:12px;background:#f9fafb;border-radius:6px;padding:4px 6px;margin:4px 0;max-height:160px;overflow:auto}' +
  'label.ck{display:block;font-size:12px;margin:1px 0}.ok{color:#047857}.err{color:#b91c1c}.chip{display:inline-block;font-size:11px;border-radius:9px;padding:0 6px;background:#e0e7ff;margin-left:4px}' +
  '.sr{display:block;width:100%;text-align:left;margin:3px 0}#msg{position:sticky;top:0}' +
  '.sg{background:#fffbe6;border:1px solid #f0d77a}.si{display:flex;gap:4px;align-items:flex-start;margin:3px 0}.si .tx{flex:1;background:#fff2a8;border-radius:4px;padding:1px 4px;white-space:pre-wrap;font-size:12px}.si .btn{padding:1px 6px}.cn{font-size:11px;color:#6b7280}' +
  '.mv{background:#f0fdf4;border-color:#86efac}.row2{display:flex;gap:4px;margin-top:4px}.row2 input{flex:1;min-width:0}input{font:inherit;border:1px solid #d1d5db;border-radius:6px;padding:4px 6px;box-sizing:border-box}</style></head><body>' +
  '<div id="msg"></div><div id="sug"></div><div id="here"><p class="note">讀取中…</p></div><div id="res"></div>' +
  '<div class="card"><button class="btn" id="scan">🔍 掃描這個分頁的病人</button> <button class="btn" id="rl" title="剛把病人搬到出院名單時">↻</button><div id="scanres"></div></div>' +
  '<p class="note">游標放到病人那一列（第一格要有 7–9 碼病歷號），就會自動查「已出院名單」各月份與癌症討論會。帶入只會接在格子後面，不會蓋掉原本的字。</p>' +
  '<script>' + hdClient_.toString() + ';hdClient_();</script></body></html>';
}
// 側邊欄的瀏覽器端程式（以函式原始碼塞進 HTML）
function hdClient_() {
  var COLS = ['床號／姓名', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var H = null, LK = {}, busy = false, slow = 0, lastKey = null;
  function call(fn, args, ok, bad) { var r = google.script.run.withSuccessHandler(ok).withFailureHandler(bad || function (e) { msg('err', e.message || e); }); r[fn].apply(r, args || []); }
  function msg(k, t) { $('msg').innerHTML = t ? '<div class="card ' + k + '">' + esc(t) + '</div>' : ''; if (t) setTimeout(function () { $('msg').innerHTML = ''; }, k === 'err' ? 12000 : 4000); }
  function poll() {
    if (busy || document.hidden) return; busy = true;
    call('hdHere', [], function (h) { busy = false; onHere(h); }, function () { busy = false; });
  }
  function onHere(h) {
    var key = h && h.key != null ? h.tab + '|' + h.t + '|' + h.r + '|' + h.key : (h ? 'none' : 'null');
    if (key === lastKey) { slow++; return; } lastKey = key; slow = 0; H = h;
    if (!h) { $('here').innerHTML = '<p class="note">在文件裡點一下病人那一列。</p>'; $('res').innerHTML = ''; return; }
    if (h.none) { $('here').innerHTML = '<p class="note">游標不在病人表格裡。</p>'; $('res').innerHTML = ''; return; }
    var name = String(h.c[0] || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).join(' ');
    $('here').innerHTML = '<h3>' + esc(name || '（空白列）') + '</h3><div class="note">' + esc(h.title) + ' 第 ' + h.r + ' 列' + (h.mrn ? '' : '・第一格沒有病歷號') + '</div>' + mvBox(h);
    if (!h.mrn) { $('res').innerHTML = ''; return; }
    if (LK[h.mrn]) draw(); else { $('res').innerHTML = '<p class="note">查詢 ' + esc(h.mrn) + ' 中…</p>'; var m = h.mrn; call('hdLookup', [m], function (v) { LK[m] = v; if (H && H.mrn === m) draw(); }); }
  }
  // ---- 入院／出院 ----
  function today() { var d = new Date(); return d.getFullYear() + '-' + ('0' + (d.getMonth() + 1)).slice(-2) + '-' + ('0' + d.getDate()).slice(-2); }
  function mvBox(h) {
    if (h.kind === 'up') return '<div class="card mv"><b>🛏 入院</b> <span class="note">整列搬到「目前住院中」</span><div class="row2"><input id="mvbed" placeholder="床號（空白＝不改第一行）"><button class="btn p" data-mv="admit">入院</button></div></div>';
    if (h.kind === 'cur') return '<div class="card mv"><b>🏠 出院</b> <span class="note">整列搬到「已出院名單」當月分頁</span><div class="row2"><input type="date" id="mvdcd" value="' + today() + '"><button class="btn p" data-mv="dc">出院</button></div>' +
      '<input id="mvnote" placeholder="出院後追蹤（門診、病理、拔管…，可空白）" style="width:100%;margin-top:4px"></div>';
    return '';
  }
  function mvDo(b) {
    var op = b.dataset.mv, opt = {}, nm = String(H.c[0] || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 2).join(' ');
    if (op === 'admit') { opt.bed = $('mvbed').value.trim(); if (!confirm('把 ' + nm + ' 搬到「目前住院中」？' + (opt.bed ? '\n第一行改成床號 ' + opt.bed : ''))) return; }
    else { opt.dcd = $('mvdcd').value; opt.note = $('mvnote').value.trim(); if (!opt.dcd) { msg('err', '請選出院日期'); return; } if (!confirm('把 ' + nm + ' 搬到「已出院名單 ' + opt.dcd.slice(0, 7) + '」？')) return; }
    b.disabled = true;
    call('hdMove', [ref(), op, opt], function (v) { msg('ok', '已搬到「' + v.to + '」'); if (op === 'dc') LK = {}; lastKey = null; sgScan(); poll(); },
      function (er) { b.disabled = false; msg('err', er.message || er); });
  }
  function short(s, n) { return String(s || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, n).join('\n'); }
  function draw() {
    var v = LK[H.mrn], c = H.c, out = []; if (!v) return;
    var prev = v.prev.filter(function (x) { return !(H.month && x.c[0] === c[0]); });
    var n = prev.length + (v.cancer ? 1 : 0);
    out.push(n ? '<div class="hit">🔔 找到紀錄：' + (prev.length ? '以前住院 ' + prev.length + ' 次' : '') + (prev.length && v.cancer ? '、' : '') + (v.cancer ? '癌症討論會' : '') + '</div>' : '<p class="note">沒有以前住院或癌症討論會紀錄。</p>');
    if (v.ccErr) out.push('<p class="note err">' + esc(v.ccErr) + '</p>');
    if (v.cancer) {
      var done = String(c[2]).indexOf('【癌症討論會') >= 0;
      out.push('<div class="card"><b>🎗 癌症討論會</b>' + (done ? '<span class="chip">已帶入</span>' : '') + '<div class="pre">' + esc([v.cc.pi, v.cc.plan].filter(Boolean).join('\n')) + '</div>' +
        '<button class="btn p" data-cc="1"' + (done ? ' disabled' : '') + '>↧ 帶入（PI＋Plan）</button></div>');
    }
    prev.forEach(function (x, i) {
      var done = String(c[4]).indexOf('（前次 ' + x.m + ' 住院）') >= 0;
      out.push('<div class="card"><b>🏥 ' + esc(x.m) + ' 住院</b>' + (done ? '<span class="chip">已帶入</span>' : '') +
        '<div class="pre">' + esc(short(x.c[2], 3)) + (x.c[4] ? '\n— ' + esc(short(x.c[4], 2)) : '') + '</div>' +
        '<details><summary class="note">看全部、選要帶的欄位</summary>' +
        [1, 2, 3, 4, 5, 6].map(function (j) { return x.c[j] && String(x.c[j]).trim() ? '<label class="ck"><input type="checkbox" data-i="' + i + '" data-j="' + j + '"' + (j <= 3 ? ' checked' : '') + '> <b>' + COLS[j] + '</b></label><div class="pre">' + esc(x.c[j]) + '</div>' : ''; }).join('') +
        '</details><button class="btn p" data-prev="' + i + '"' + (done ? ' disabled' : '') + '>↧ 帶入這次住院</button> <span class="note">預設：PH、PI、Drain</span></div>');
    });
    $('res').innerHTML = out.join(''); $('res')._prev = prev;
  }
  function ref() { return { tab: H.tab, t: H.t, r: H.r, key: H.key }; }
  function applied(v) { msg(v.n ? 'ok' : '', v.n ? '已帶入 ' + v.n + ' 格' : '內容已經在格子裡，沒有重複帶入'); H.c = v.c; draw(); }
  // ---- A+ 建議（黃底）：開側邊欄時掃一次，之後每 30 秒、或按 ↻ ----
  var SG = [], sgBusy = false;
  function sgScan() { if (sgBusy) return; sgBusy = true; call('hdSugScan', [], function (v) { sgBusy = false; SG = v || []; sgDraw(); }, function () { sgBusy = false; }); }
  function sgDraw() {
    var n = 0; SG.forEach(function (p) { n += p.items.length; });
    if (!n) { $('sug').innerHTML = '<p class="note">🟨 沒有待確認的 A+ 建議 <button class="btn" data-sgr="1" title="重新掃描">↻</button></p>'; return; }
    var h = '<div class="card sg"><h3>🟨 A+ 建議待確認：' + SG.length + ' 位、' + n + ' 行 <button class="btn" data-sgr="1" title="重新掃描">↻</button></h3>' +
      '<div class="note">黃底＝A+ 交班小幫手寫進來、還沒確認的行。✅ 接受（去掉黃底）／✕ 拒絕（刪掉）。也可以直接在文件裡改字再接受。</div>' +
      '<button class="btn p" data-sgall="1">✅ 全部接受</button>';
    SG.forEach(function (p, k) {
      var nm = String(p.key || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 2).join(' ');
      h += '<div style="margin-top:8px;border-top:1px solid #f0d77a;padding-top:4px"><b><a href="#" data-sggo="' + k + '">' + esc(nm) + '</a></b> ' +
        '<button class="btn" data-sgp="' + k + '" data-ok="1">全部接受</button> <button class="btn" data-sgp="' + k + '" data-ok="0">全部拒絕</button>';
      var lastJ = 0;
      p.items.forEach(function (x, i) {
        if (x.j !== lastJ) { h += '<div class="cn">' + COLS[x.j] + '</div>'; lastJ = x.j; }
        h += '<div class="si"><span class="tx">' + esc(x.text) + '</span><button class="btn" data-sgi="' + k + '|' + i + '" data-ok="1" title="接受">✅</button><button class="btn" data-sgi="' + k + '|' + i + '" data-ok="0" title="拒絕（刪掉）">✕</button></div>';
      });
      h += '</div>';
    });
    $('sug').innerHTML = h + '</div>';
  }
  function sgItems(p, xs) { return xs.map(function (x) { return { tab: p.tab, t: p.t, r: p.r, key: p.key, j: x.j, i: x.i, text: x.text }; }); }
  function sgDo(list, ok) {
    call('hdSugDo', [list, ok], function (v) { msg(v.skip ? 'err' : 'ok', (ok ? '已接受 ' : '已刪掉 ') + v.n + ' 行' + (v.skip ? '；' + v.skip + ' 行文件裡已經改過，請重新掃描再確認' : '')); lastKey = null; sgScan(); });
  }
  document.addEventListener('click', function (e) {
    var a = e.target.closest('a[data-sggo]'); if (!a) return; e.preventDefault();
    var p = SG[+a.dataset.sggo]; if (p) call('hdGo', [{ tab: p.tab, t: p.t, r: p.r, key: p.key }], function () { lastKey = null; poll(); });
  });
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.sgr) { sgScan(); return; }
    if (b.dataset.sgall) { var all = []; SG.forEach(function (p) { all = all.concat(sgItems(p, p.items)); }); if (all.length && confirm('接受全部 ' + all.length + ' 行 A+ 建議？')) { b.disabled = true; sgDo(all, true); } return; }
    if (b.dataset.sgp != null) { var p = SG[+b.dataset.sgp], ok = b.dataset.ok === '1'; if (!ok && !confirm('刪掉這位病人的 ' + p.items.length + ' 行 A+ 建議？')) return; b.disabled = true; sgDo(sgItems(p, p.items), ok); return; }
    if (b.dataset.sgi) { var q = b.dataset.sgi.split('|'), pp = SG[+q[0]]; b.disabled = true; sgDo(sgItems(pp, [pp.items[+q[1]]]), b.dataset.ok === '1'); return; }
  });
  sgScan(); setInterval(function () { if (!document.hidden) sgScan(); }, 30000);
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.mv) { mvDo(b); return; }
    if (b.dataset.cc) { b.disabled = true; call('hdApply', [ref(), 'cc', {}], applied, function (er) { b.disabled = false; msg('err', er.message || er); }); }
    else if (b.dataset.prev != null) {
      var i = +b.dataset.prev, x = $('res')._prev[i], boxes = document.querySelectorAll('input[data-i="' + i + '"]'), cols = [];
      if (boxes.length) boxes.forEach(function (k) { if (k.checked) cols.push(+k.dataset.j); }); else cols = [1, 2, 3];
      if (!cols.length) { msg('err', '請至少勾一個欄位'); return; }
      b.disabled = true; call('hdApply', [ref(), 'prev', { m: x.m, c: x.c, cols: cols }], applied, function (er) { b.disabled = false; msg('err', er.message || er); });
    }
    else if (b.id === 'scan') { $('scanres').innerHTML = '<p class="note">掃描中…</p>'; call('hdScan', [], function (s) {
      $('scanres').innerHTML = (s.ccErr ? '<p class="note err">' + esc(s.ccErr) + '</p>' : '') + '<p class="note">' + esc(s.title) + '：' + s.list.length + ' 人有紀錄</p>' +
        s.list.map(function (x, k) { var nm = String(x.key).split('\n').map(function (y) { return y.trim(); }).filter(Boolean).join(' ');
          return '<button class="btn sr" data-go="' + k + '">' + esc(nm) + '<br><span class="note">' + (x.np ? '住院 ' + x.np + ' 次' + (x.prevDone ? '✓' : '') : '') + (x.cc ? ' 🎗討論會' + (x.ccDone ? '✓' : '') : '') + '</span></button>'; }).join('');
      $('scanres')._list = s.list; }); }
    else if (b.dataset.go != null) { var g = $('scanres')._list[+b.dataset.go]; call('hdGo', [{ tab: g.tab, t: g.t, r: g.r, key: g.key }], function () { lastKey = null; poll(); }); }
    else if (b.id === 'rl') { LK = {}; lastKey = null; call('hdReload', [], function () { msg('ok', '已重新讀取出院名單'); poll(); }); }
  });
  // 每 1.5 秒看游標在哪；同一列停很久就放慢到 5 秒
  (function tick() { poll(); setTimeout(tick, slow > 40 ? 5000 : 1500); })();
}
