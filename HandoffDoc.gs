// ╔══════════════════════════════════════════════════════════════════════╗
// ║  🩺 交班單小幫手（HandoffDoc.gs）                                         ║
// ║  裝在「黃部長交班單」Google 文件自己的 Apps Script（不是科務入口試算表那一份）║
// ╚══════════════════════════════════════════════════════════════════════╝
//
// 【怎麼用】交班單上方選單「🩺 交班工具 › 開啟交班小幫手」→ 右邊出現側邊欄 → 在表格裡點一下某位病人那一列。
//   ① 舊紀錄：用第一格的病歷號（7–9 碼）自動查「已出院名單」各月份與癌症討論會，有就跳黃色提示，按「↧ 帶入」。
//      帶入只接在格子後面，不會蓋掉原本的字；已經帶過的不會重複。
//   ② 入院／出院：游標在「即將入院」→ 🛏 入院（搬到目前住院中）；在「目前住院中」→ 🏠 出院（搬到已出院名單當月分頁）。
//   ③ A+ 建議：A+ 交班小幫手用黃底寫進來的行，在側邊欄逐條 ✅ 接受（去黃底）或 ✕ 拒絕（刪掉）。
//   ④ 書籤：⚡ A+ 交班書籤（院內 A+巡房大聯盟用，免登入）、📋 病歷匯出書籤（做新病人交班單）、
//      📝 A+ 病歷書籤（A+巡房大聯盟寫 Progress／Discharge note）。
//   ⑤ 🔗 開網站（已登入）：選單按一個網站，用這個 Google 帳號自動登入後開調度板、科務入口、交班網站…（一次性登入碼，連結不含長期憑證）。
//   只能在電腦版瀏覽器用（Google 文件手機 App 不支援側邊欄）；手機請用交班網站。
//
// 【安裝（一次）】交班單 → 擴充功能 → Apps Script → 本檔整份貼上 → 存檔 → 重新整理交班單 → 第一次使用要授權。
//   之後由科務入口的 Updater.gs 每小時自動從 GitHub 更新（試算表選單「🔄 程式更新 › 設定交班單小幫手自動更新」）。
//
// 【隱私】病人資料只在這份文件與癌症討論會追蹤表之間讀寫；A+ 書籤只送登入用的身分資料到科務入口。
//
// 【目錄】
//   0. 設定與選單          onOpen、hdShow、hdShowHelp
//   1. 共用小工具          hdMrn_、hdTabs_、hdTbl_、hdCells_、hdKind_
//   2. 游標在哪一列        hdHere（側邊欄每 1.5 秒問一次）
//   3. 查舊住院、癌症討論會 hdLookup、hdScan、hdGo（含 hdDc_ 出院名單快取、hdCancer_）
//   4. 帶入                hdApply
//   5. 入院／出院          hdMove
//   6. A+ 建議（黃底行）   hdSugScan、hdSugDo
//   7. 側邊欄畫面          hdHtml_、hdClient_（瀏覽器端）；🔗 開病歷 hdIuser、hdSetIuser
//   8. ⚡ A+ 交班書籤       hdShowBm、hdAplusBm；🔗 開網站（已登入）hdShowSites、hdSiteCode
//   9. 📋 病歷匯出書籤      hdShowEpr
//  10. 📝 A+ 病歷書籤       hdShowNote（hdNoteHref_ 和科務入口 aplus.html 的 noteLoaderSrc 同一個載入程式）
//  11. 🔄 A+ 自動同步      hdBrShow、hdBrOn／hdBrOff、hdBrSync（時間觸發；其他主治不用把交班單共用給科務入口）
// 對外（側邊欄 google.script.run 呼叫）的函式名稱沒有底線；結尾 _ 的是內部用。

// ═══ 0. 設定與選單 ═══════════════════════════════════════════════════════
const HD_CANCER_ID = '1OaCFv8mcIf8lKyyX__Tj_at4Y8KsX5q50r7F2F6riiI';  // 癌症討論會追蹤表（與 Code.gs 的 CANCER_ID 相同）
const HD_COLS = ['床號／姓名／病歷號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];

function onOpen() {
  DocumentApp.getUi().createMenu('🩺 交班工具')
    .addItem('🩺 開啟交班小幫手', 'hdShow')
    .addSeparator()
    .addItem('🔗 開網站（已登入）：調度板、科務入口…', 'hdShowSites')
    .addItem('⚡ A+ 交班書籤（不用登入）', 'hdShowBm')
    .addItem('📋 病歷匯出書籤（做新病人交班單）', 'hdShowEpr')
    .addItem('📝 A+ 病歷書籤（Progress / Discharge note）', 'hdShowNote')
    .addItem('🔄 A+ 自動同步（不用共用）', 'hdBrShow')
    .addSeparator()
    .addItem('❓ 使用說明', 'hdShowHelp')
    .addToUi();
}
function onInstall() { onOpen(); }
function hdShow() { DocumentApp.getUi().showSidebar(HtmlService.createHtmlOutput(hdHtml_()).setTitle('交班小幫手')); }
function hdReload() { hdDc_(true); return true; }
// 使用說明（選單與側邊欄「❓」共用）
const HD_HELP = [
  ['👤 這位病人', '在表格裡點一下病人那一列（第一格要有 7–9 碼病歷號）。側邊欄自動查「已出院名單」各月份和癌症討論會，有紀錄會跳黃色「🔔 找到紀錄」。按「↧ 帶入」寫進這一列；帶入只接在格子後面，不會蓋掉原本的字，帶過的不會重複。'],
  ['🛏 入院', '游標在「即將入院名單」那一列 → 填床號（可空白）→ 入院：整列連格式搬到「目前住院中」最後面。'],
  ['🏠 出院', '游標在「目前住院中」那一列 → 選出院日期、可寫出院後追蹤 → 出院：整列搬到「已出院名單」底下當月分頁。當月分頁要先自己新增（例如 2026-12），沒有會擋下來、文件不動。'],
  ['🟨 A+ 建議', 'A+ 交班小幫手用黃底寫進來的行。✅ 接受＝去黃底；✕ 拒絕＝刪掉。也可以直接在文件裡改字再接受。'],
  ['🔍 掃描整個分頁', '列出目前分頁裡有舊住院或癌症討論會紀錄的病人（✓＝已帶入），點名字跳到那一列。'],
  ['🔗 開網站（已登入）', '選單或側邊欄「🔧 其他工具」按一個網站（刀房調度板、科務入口、交班網站…），就用你現在打開交班單的 Google 帳號自動登入、在新分頁開啟；這台電腦之後 30 天不用再登入。每按一次產生一組 10 分鐘內只能用一次的登入碼，交班單裡的文字連結不變。'],
  ['⚡ / 📋 / 📝 書籤', 'A+ 交班書籤：拖到書籤列，在院內 A+巡房大聯盟按一下就能用（免登入，30 天有效；到期回來重新產生，取代舊的）。病歷匯出書籤：在院內病歷系統做新病人交班單。A+ 病歷書籤：在 A+巡房大聯盟用 A+我要問寫 Progress note（SOAP）或 Discharge note，分段一鍵複製，可一次輸入多位病歷號。'],
  ['🔄 A+ 自動同步', '自己的交班單不想共用給科務入口時用：選單「🔄 A+ 自動同步（不用共用）」貼上科務入口產生的登入碼 → 開啟。之後每 5 分鐘用你的帳號同步，院內 A+ 交班小幫手的建議用黃底寫進來，再到「🟨 A+ 建議」接受或拒絕。'],
  ['⚠ 注意', '程式搬動或帶入的內容不一定能用 Ctrl+Z 復原，按之前會先問。只能在電腦版瀏覽器用；手機請用交班網站。'],
];
function hdShowHelp() {
  const h = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:4px 12px;color:#1f2937}' +
    'dt{font-weight:700;margin-top:8px}dd{margin:2px 0 0 0;color:#374151}</style></head><body><dl>' +
    HD_HELP.map(x => '<dt>' + x[0] + '</dt><dd>' + x[1] + '</dd>').join('') + '</dl></body></html>';
  DocumentApp.getUi().showModelessDialog(HtmlService.createHtmlOutput(h).setWidth(460).setHeight(520), '❓ 交班小幫手使用說明');
}

// ═══ 1. 共用小工具 ═══════════════════════════════════════════════════════
const hdMrn_ = s => (String(s || '').match(/(?:^|\D)(\d{7,9})(?!\d)/) || [])[1] || '';
const hdIsMonth_ = t => /^\d{4}-\d{2}$/.test(String(t || '').trim());
function hdTabs_(doc) { const out = []; const walk = ts => (ts || []).forEach(t => { out.push(t); walk(t.getChildTabs && t.getChildTabs()); }); walk(doc.getTabs()); return out; }
function hdTbl_(b) { const ts = b ? b.getTables() : []; for (let i = 0; i < ts.length; i++) if (ts[i].getNumRows() && ts[i].getRow(0).getNumCells() >= 7) return ts[i]; return null; }
function hdCells_(r) { const c = []; for (let j = 0; j < 7; j++) c.push(j < r.getNumCells() ? r.getCell(j).getText() : ''); return c; }
const hdHdr_ = c => /past history/i.test(c[1] || '');
// 分頁種類：cur＝目前住院中、up＝即將入院、month＝已出院名單的月份子分頁（2026-11…），其他＝''
const hdKind_ = t => { t = String(t || '').trim(); return hdIsMonth_(t) ? 'month' : /住院中/.test(t) ? 'cur' : /入院/.test(t) && !/出院/.test(t) ? 'up' : ''; };

// ═══ 2. 游標在哪一列 ═════════════════════════════════════════════════════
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

// ═══ 3. 查舊住院、癌症討論會 ═════════════════════════════════════════════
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

// ═══ 4. 帶入（舊住院的欄位、癌症討論會）══════════════════════════════════
function hdRow_(doc, ref) {
  const tab = doc.getTab(ref.tab); if (!tab) throw new Error('找不到那個分頁');
  const body = tab.asDocumentTab().getBody(); let row;
  try { row = body.getChild(ref.t).asTable().getRow(ref.r); } catch (e) { row = null; }
  if (!row || hdCells_(row)[0] !== ref.key) throw new Error('那一列已經變動，請再點一下病人那一列');
  return row;
}
// 清空一格。Google 文件不能寫入空白文字（setText('') 會報「無法插入空白文字元素」），要用 clear()
function hdClear_(cell) {
  for (let i = cell.getNumChildren() - 1; i > 0; i--) cell.removeChild(cell.getChild(i));
  const p = cell.getNumChildren() ? hdPara_(cell.getChild(0)) : null;
  if (p) p.clear(); else cell.clear();
}
// 格式一致（與 Code.gs 的 hoFmt_ 相同）：寫到的那一列字型大小 12、字型跟表格其他列多數一樣；表格線黑色、寬 1 pt。粗體、紅字、黃底保留
const HD_PT = 12;
function hdFontOf_(t) {
  const n = {};
  try {
    for (let i = 1; i < t.getNumRows() && i < 12; i++) { const r = t.getRow(i);
      for (let j = 0; j < r.getNumCells(); j++) { const c = r.getCell(j);
        for (let k = 0; k < c.getNumChildren(); k++) { const p = hdPara_(c.getChild(k)); if (!p || !p.getText()) continue;
          const f = p.editAsText().getFontFamily(0); if (f) n[f] = (n[f] || 0) + p.getText().length; } } }
  } catch (e) {}
  let b = null; Object.keys(n).forEach(f => { if (!b || n[f] > n[b]) b = f; }); return b;
}
function hdFmt_(t, r) {
  if (!t) return;
  try { t.setBorderColor('#000000'); t.setBorderWidth(1); } catch (e) {}
  if (!r) return; const f = hdFontOf_(t);
  for (let j = 0; j < r.getNumCells(); j++) { try { const x = r.getCell(j).editAsText(); if (!x.getText()) continue; x.setFontSize(HD_PT); if (f) x.setFontFamily(f); } catch (e) {} }
}
// 接在格子最後（空格子就直接填），每行一個段落
function hdPut_(cell, v) {
  const L = String(v).split('\n');
  if (!cell.getText().trim() && cell.getNumChildren() && cell.getChild(0).getType() === DocumentApp.ElementType.PARAGRAPH) { const l = L.shift(), p = cell.getChild(0).asParagraph(); if (l) p.setText(l); else p.clear(); }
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
    if (n) hdFmt_(row.getParentTable(), row);
    return { n, c: hdCells_(row) };
  } finally { if (lock) lock.releaseLock(); }
}

// ═══ 5. 入院／出院（整列搬到別的分頁，格式一起搬）═════════════════════════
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
    hdFmt_(dtb, nr);
    // 表格只剩這一列時不能刪（會連表格一起不見），改成清空
    if (tbl.getNumRows() > 1) tbl.removeRow(tbl.getChildIndex(row));
    else for (let j = 0; j < row.getNumCells(); j++) hdClear_(row.getCell(j));
    if (op === 'dc') { const C = CacheService.getDocumentCache(); if (C) C.remove('hdDcN'); }
    return { to: dst.getTitle(), tab: dst.getId(), t: dst.asDocumentTab().getBody().getChildIndex(dtb), r: dtb.getNumRows() - 1, key: nr.getCell(0).getText() };
  } finally { if (lock) lock.releaseLock(); }
}

// ═══ 6. A+ 建議（A+ 交班小幫手用黃底寫進來的行）═══════════════════════════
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
// 抗生素等「藥名 D天數」（同 A+ 外掛 core.js 的 dayKey）：去掉行首日期、天數換成 D#、全形轉半形、去空白 → 比對用的鍵；沒有 D天數 回 ''
function hdDayKey_(s) {
  s = String(s || '');
  const D = /\bD(\d{1,3})\b/;
  if (!D.test(s)) return '';
  return s.replace(/^\s*\d{1,2}\/\d{1,2}\s*/, '').replace(D, 'D#')
    .replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ')
    .replace(/\s+/g, '').toLowerCase();
}
// p＝剛接受的那一行。同一格已有同一種藥的舊行（不是黃底）且天數比較舊 → 只把舊行的天數改成新的（保留格式、位置），刪掉 p。
// 回傳 true＝合併了
// 做完的手術補 op finding：p＝「M/D 術式: finding」，同一格已有只寫「M/D 術式」的舊行（不是黃底）→ 「: finding」接在舊行後面（保留格式、位置），刪掉 p
function hdOpNorm_(s) {
  return String(s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ').replace(/\s+/g, '').toLowerCase();
}
function hdOpMerge_(cell, p) {
  const s0 = p.getText(), m = s0.match(/^(\s*\d{1,2}\/\d{1,2}\s+[^:：]+?)\s*([:：]\s*\S[\s\S]*)$/);
  if (!m || cell.getNumChildren() < 2) return false;
  const k = hdOpNorm_(m[1]), pi = cell.getChildIndex(p);
  for (let i = 0; i < cell.getNumChildren(); i++) {
    if (i === pi) continue;
    const q = hdPara_(cell.getChild(i));
    if (!q || hdIsHl_(q) || hdOpNorm_(q.getText()) !== k) continue;
    q.editAsText().insertText(q.getText().replace(/\s+$/, '').length, m[2].replace(/^[:：]\s*/, ': '));
    p.removeFromParent();
    return true;
  }
  return false;
}
function hdDayMerge_(cell, p) {
  const s0 = p.getText(), k = hdDayKey_(s0);
  if (!k || cell.getNumChildren() < 2) return false;
  const nd = s0.match(/\bD(\d{1,3})\b/)[1], pi = cell.getChildIndex(p);
  for (let i = 0; i < cell.getNumChildren(); i++) {
    if (i === pi) continue;
    const q = hdPara_(cell.getChild(i));
    if (!q || hdIsHl_(q) || hdDayKey_(q.getText()) !== k) continue;
    const m = q.getText().match(/\bD(\d{1,3})\b/);
    if (+nd <= +m[1]) return false;               // 新行天數沒有比較新：不合併
    const t = q.editAsText(), at = m.index + 1;   // at＝天數數字的起點（D 後面）
    t.insertText(at + m[1].length, nd);
    t.deleteText(at, at + m[1].length - 1);
    p.removeFromParent();
    return true;
  }
  return false;
}
// 接受（ok=true）或拒絕（false）A+ 建議；list=[{tab,t,r,key,j,i,text}]。文字被改過或已不是黃底的略過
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
      if (ok) { p.editAsText().setBackgroundColor(0, x.text.length - 1, null); hdDayMerge_(cell, p) || hdOpMerge_(cell, p); }
      else if (cell.getNumChildren() > 1) p.removeFromParent(); else p.clear();
      n++;
    });
    return { n, skip };
  } finally { if (lock) lock.releaseLock(); }
}

// ═══ 7. 側邊欄畫面 ═══════════════════════════════════════════════════════
function hdHtml_() {
  return '<!DOCTYPE html><html><head><base target="_top"><meta charset="utf-8"><style>' +
  'body{font:13px/1.5 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:10px;color:#1f2937}' +
  'h3{margin:0 0 6px;font-size:14px}.note{color:#6b7280;font-size:12px}.card{border:1px solid #e5e7eb;border-radius:8px;padding:8px;margin:8px 0;background:#fff}' +
  '.hit{background:#fef3c7;border:1px solid #f59e0b;border-radius:8px;padding:8px;margin:6px 0;font-weight:600}' +
  '.btn{border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:5px 10px;cursor:pointer;font:inherit}.btn.p{background:#0b5563;color:#fff;border-color:#0b5563}.btn:disabled{opacity:.5;cursor:default}' +
  '.pre{white-space:pre-wrap;font-size:12px;background:#f9fafb;border-radius:6px;padding:4px 6px;margin:4px 0;max-height:160px;overflow:auto}' +
  'label.ck{display:block;font-size:12px;margin:1px 0}.ok{color:#047857}.err{color:#b91c1c}.chip{display:inline-block;font-size:11px;border-radius:9px;padding:0 6px;background:#e0e7ff;margin-left:4px}' +
  '.sr{display:block;width:100%;text-align:left;margin:3px 0}#msg{position:sticky;top:0;z-index:1}.grid{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:4px 0}.grid .btn{text-align:left;padding:5px 6px;font-size:12px}' +
  'details.card>summary{cursor:pointer;list-style:none}details.card>summary::-webkit-details-marker{display:none}details.card[open]>summary{margin-bottom:4px}' +
  '.sg{background:#fffbe6;border:1px solid #f0d77a}.si{display:flex;gap:4px;align-items:flex-start;margin:3px 0}.si .tx{flex:1;background:#fff2a8;border-radius:4px;padding:1px 4px;white-space:pre-wrap;font-size:12px}.si .btn{padding:1px 6px}.cn{font-size:11px;color:#6b7280}' +
  '.sec{border-top:1px solid #e5e7eb;padding:8px 0 4px;margin-top:4px}#msg+.sec{border-top:0}.st{font-weight:700;font-size:12px;color:#374151;letter-spacing:.5px;margin-bottom:4px;cursor:default}details.sec>summary{cursor:pointer}' +
  '.steps{margin:4px 0;padding-left:18px;color:#374151;font-size:12px}' +
  '.mv{background:#f0fdf4;border-color:#86efac}.row2{display:flex;gap:4px;margin-top:4px}.row2 input{flex:1;min-width:0}input{font:inherit;border:1px solid #d1d5db;border-radius:6px;padding:4px 6px;box-sizing:border-box}</style></head><body>' +
  '<div id="msg"></div>' +
  // ① 這位病人（主要功能）：名字 → 入院／出院 → 以前住院、癌症討論會
  '<div class="sec"><div class="st">👤 這位病人</div><div id="here"><p class="note">讀取中…</p></div><div id="mv"></div><div id="res"></div></div>' +
  // ② A+ 建議（沒有就一行）
  '<div class="sec" id="sug"></div>' +
  // ③ 其他工具（收合）
  '<details class="sec"><summary class="st">🔧 其他工具</summary>' +
  '<button class="btn sr" id="scan" title="列出這個分頁裡有舊住院或癌症討論會紀錄的病人">🔍 掃描這個分頁的病人</button><div id="scanres"></div>' +
  '<div class="grid"><button class="btn" id="sites" title="用這個 Google 帳號自動登入，開刀房調度板、科務入口、交班網站…">🔗 開網站</button>' +
  '<button class="btn" id="bmk" title="做一個已含登入的書籤，拖到書籤列，在院內 A+巡房大聯盟按一下就能用">⚡ A+ 交班書籤</button>' +
  '<button class="btn" id="eprbm" title="病歷系統用的書籤：跑完新病人交班單直接貼進交班單">📋 病歷匯出書籤</button>' +
  '<button class="btn" id="notebm" title="在 A+巡房大聯盟產生 Progress note 與 Discharge note，分段一鍵複製">📝 A+ 病歷書籤</button>' +
  '<button class="btn" id="brsync" title="自己的交班單不想共用給科務入口時，用你的帳號每 5 分鐘同步 A+ 建議">🔄 A+ 自動同步</button>' +
  '<button class="btn" id="rl" title="剛把病人搬到出院名單時">↻ 重讀出院名單</button></div>' +
  '<button class="btn sr" id="help">❓ 使用說明</button></details>' +
  '<script>' + hdClient_.toString() + ';hdClient_();</script></body></html>';
}
// 側邊欄的瀏覽器端程式（以函式原始碼塞進 HTML）
function hdClient_() {
  var COLS = ['床號／姓名', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var H = null, LK = {}, busy = false, slow = 0, lastKey = null, mvKey = null;
  var GUIDE = '<p class="note">在交班單表格裡<b>點一下病人那一列</b>：這裡會出現入院／出院，有舊住院或癌症討論會會跳 🔔 可一鍵帶入。</p>';
  function call(fn, args, ok, bad) { var r = google.script.run.withSuccessHandler(ok).withFailureHandler(bad || function (e) { msg('err', e.message || e); }); r[fn].apply(r, args || []); }
  function msg(k, t) { $('msg').innerHTML = t ? '<div class="card ' + k + '">' + esc(t) + '</div>' : ''; if (t) setTimeout(function () { $('msg').innerHTML = ''; }, k === 'err' ? 12000 : 4000); }
  function poll() {
    if (busy || document.hidden) return; busy = true;
    call('hdHere', [], function (h) { busy = false; onHere(h); }, function () { busy = false; });
  }
  function onHere(h) {
    var key = h && h.key != null ? h.tab + '|' + h.t + '|' + h.r + '|' + h.key : (h ? 'none' : 'null');
    if (key === lastKey) { slow++; return; } lastKey = key; slow = 0; H = h;
    // 同一位病人重畫（接受 A+ 建議、重新讀取後）：已經打的床號、出院日期、追蹤要留著
    var keep = {}; if (key === mvKey) ['mvbed', 'mvdcd', 'mvnote'].forEach(function (id) { if ($(id)) keep[id] = $(id).value; }); mvKey = key;
    $('mv').innerHTML = '';
    if (!h || h.none) { $('here').innerHTML = (h ? '<p class="note">游標不在病人表格裡。</p>' : '') + GUIDE; $('res').innerHTML = ''; return; }
    var name = String(h.c[0] || '').split('\n').map(function (x) { return x.trim(); }).filter(Boolean).join(' ');
    $('here').innerHTML = '<h3>' + esc(name || '（空白列）') + '</h3><div class="note">' + esc(h.title) + ' 第 ' + h.r + ' 列' + (h.mrn ? '' : '・第一格沒有病歷號') + '</div>' +
      (h.mrn ? '<button class="btn" data-epr="' + esc(h.mrn) + '" title="在病歷系統打開（院內電腦）；按住 Shift 再點可以改人事號">🔗 開病歷</button>' : '');
    $('mv').innerHTML = mvBox(h); Object.keys(keep).forEach(function (id) { if ($(id)) $(id).value = keep[id]; });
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
    call('hdMove', [ref(), op, opt], function (v) { msg('ok', '已搬到「' + v.to + '」'); mvKey = null; if (op === 'dc') LK = {}; lastKey = null; sgScan(); poll(); },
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
      out.push((done ? '<details class="card"><summary><b>🎗 癌症討論會</b><span class="chip">已帶入</span></summary>' : '<div class="card"><b>🎗 癌症討論會</b>') + '<div class="pre">' + esc([v.cc.pi, v.cc.plan].filter(Boolean).join('\n')) + '</div>' +
        (done ? '</details>' : '<button class="btn p" data-cc="1">↧ 帶入（PI＋Plan）</button></div>'));
    }
    prev.forEach(function (x, i) {
      var done = String(c[4]).indexOf('（前次 ' + x.m + ' 住院）') >= 0;
      out.push((done ? '<details class="card"><summary><b>🏥 ' + esc(x.m) + ' 住院</b><span class="chip">已帶入</span></summary>' : '<div class="card"><b>🏥 ' + esc(x.m) + ' 住院</b>') +
        '<div class="pre">' + esc(short(x.c[2], 3)) + (x.c[4] ? '\n— ' + esc(short(x.c[4], 2)) : '') + '</div>' +
        '<details><summary class="note">看全部、選要帶的欄位</summary>' +
        [1, 2, 3, 4, 5, 6].map(function (j) { return x.c[j] && String(x.c[j]).trim() ? '<label class="ck"><input type="checkbox" data-i="' + i + '" data-j="' + j + '"' + (j <= 3 ? ' checked' : '') + '> <b>' + COLS[j] + '</b></label><div class="pre">' + esc(x.c[j]) + '</div>' : ''; }).join('') +
        '</details>' + (done ? '</details>' : '<button class="btn p" data-prev="' + i + '">↧ 帶入這次住院</button> <span class="note">預設：PH、PI、Drain</span></div>'));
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
      '<div class="note">✅ 接受＝去黃底、✕ 拒絕＝刪掉；也可以先在文件裡改字再接受。</div>' +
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
  // 🔗 開病歷：內建網址，人事號存在這個人的 Apps Script 使用者屬性（第一次問；按住 Shift 再點可以改）
  var IU = ''; call('hdIuser', [], function (u) { IU = u || ''; });
  var EPR_URL = function (u, mrn) { return 'https://ykmrs2.chimei.org.tw/EPR/#/index?iuser=' + encodeURIComponent(u) + '&CC=Z0THzBXeMBg&ihosp=10&from=3000&ipatient=' + encodeURIComponent(mrn); };
  function eprGo(mrn, reset) {
    var u = reset ? '' : IU;
    if (!u) { u = (prompt('開病歷要用你的人事號（例如 B12345），之後會記住。\n要換人事號：按住 Shift 再點「🔗 開病歷」', IU) || '').trim().toUpperCase(); if (!u) return; IU = u; call('hdSetIuser', [u]); }
    window.open(EPR_URL(u, mrn), '_blank');
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('button'); if (!b || b.disabled) return;
    if (b.dataset.epr) { eprGo(b.dataset.epr, e.shiftKey); return; }
    if (b.dataset.mv) { mvDo(b); return; }
    if (b.dataset.cc) { b.disabled = true; call('hdApply', [ref(), 'cc', {}], applied, function (er) { b.disabled = false; msg('err', er.message || er); }); }
    else if (b.dataset.prev != null) {
      var i = +b.dataset.prev, x = $('res')._prev[i], boxes = document.querySelectorAll('input[data-i="' + i + '"]'), cols = [];
      if (boxes.length) boxes.forEach(function (k) { if (k.checked) cols.push(+k.dataset.j); }); else cols = [1, 2, 3];
      if (!cols.length) { msg('err', '請至少勾一個欄位'); return; }
      b.disabled = true; call('hdApply', [ref(), 'prev', { m: x.m, c: x.c, cols: cols }], applied, function (er) { b.disabled = false; msg('err', er.message || er); });
    }
    else if (b.id === 'sites') call('hdShowSites', []);
    else if (b.id === 'bmk') call('hdShowBm', []);
    else if (b.id === 'eprbm') call('hdShowEpr', []);
    else if (b.id === 'notebm') call('hdShowNote', []);
    else if (b.id === 'brsync') call('hdBrShow', []);
    else if (b.id === 'help') call('hdShowHelp', []);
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

// ═══ 8. ⚡ A+ 交班書籤（不用登入）═════════════════════════════════════════
// 打得開這份交班單＝有權限：用這個人的 Google 身分（ScriptApp.getIdentityToken）＋連線金鑰（HD_LINK_KEY，科務入口 Updater
// 放進這個專案的 HandoffLink 檔）跟科務入口（Code.gs 的 authHdTok_）換一個 30 天的書籤憑證，做成書籤：拖到書籤列，在院內 A+巡房大聯盟按一下就能用。
// 書籤內含登入憑證：30 天後失效；被移出交班單共用名單就不能用；在 A+ 面板按「登出」那一個立刻失效。（以前的「🚫 作廢我的 A+ 書籤」2027-01 拿掉了；伺服器仍認得作廢過的舊書籤。）
const HD_SYNC_URL = 'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';
const HD_HOX_SRC = ['https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/aplus-ext/', 'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/aplus-ext/', 'https://ttimcom-hue.github.io/Uro-OR/aplus-ext/'];
// 書籤網址：和科務入口下載頁（aplus.html 的 hoxLoaderSrc）同一個載入程式，前面多放登入憑證 window.__hoxTok
function hdBmHref_(v) {
  const src = '(function(){window.__hoxTok=' + JSON.stringify({ token: v.token, exp: v.exp, me: { name: (v.me && v.me.name) || '' } }) +
    ';var S=' + JSON.stringify(HD_HOX_SRC) + ";function next(i){if(i>=S.length){alert('A+ \\u4ea4\\u73ed\\u5c0f\\u5e6b\\u624b\\uff1a\\u9023\\u4e0d\\u5230\\u7a0b\\u5f0f\\u4f86\\u6e90\\uff0c\\u8acb\\u6539\\u7528\\u5916\\u639b\\u3002');return}var x=new XMLHttpRequest();x.open('GET',S[i]+'bookmarklet.js?t='+Date.now(),true);x.timeout=10000;x.onload=function(){if(x.status===200&&x.responseText.indexOf('__hoxBM')>0){window.__hoxBase=S[i];try{(0,eval)(x.responseText)}catch(e){alert('A+ \\u4ea4\\u73ed\\u5c0f\\u5e6b\\u624b\\uff1a\\u9019\\u500b\\u7db2\\u9801\\u4e0d\\u5141\\u8a31\\u8f09\\u5165\\u5916\\u90e8\\u7a0b\\u5f0f\\uff0c\\u8acb\\u6539\\u7528\\u5916\\u639b\\u3002')}}else next(i+1)};x.onerror=x.ontimeout=function(){next(i+1)};x.send()}next(0)})();";
  return 'javascript:' + encodeURIComponent(src);
}
// 用連線金鑰＋這個人的 Google 身分 token 呼叫科務入口（hdtok 產生書籤、hdrevoke 作廢）
// 這份交班單有沒有連線金鑰：黃部長交班單有（科務入口 Updater 放的 HandoffLink）；其他主治自己裝的交班單沒有（他們看得到專案內容，不放）
function hdHasKey_() { return typeof HD_LINK_KEY !== 'undefined' && !!HD_LINK_KEY; }
const HD_TOOLS_URL = 'https://ttimcom-hue.github.io/Uro-OR/aplus.html#aplus';
function hdLinkPost_(action) {
  if (typeof HD_LINK_KEY === 'undefined' || !HD_LINK_KEY) throw new Error('這份交班單不能從這裡產生登入：書籤請到科務入口院內小工具頁產生（' + HD_TOOLS_URL + '）。');
  const r = UrlFetchApp.fetch(HD_SYNC_URL, { method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true,
    payload: JSON.stringify({ action: action, key: HD_LINK_KEY, id_token: ScriptApp.getIdentityToken() }) });
  let j; try { j = JSON.parse(r.getContentText()); } catch (e) { throw new Error('科務入口沒有回應（' + r.getResponseCode() + '），請稍後再試'); }
  if (!j.ok) throw new Error(j.err === 'auth' ? '這個 Google 帳號不在交班單的核可名單，請管理者在科務入口加入' : j.err === 'key' ? '連線金鑰不符：請管理者在科務入口跑「🔄 程式更新 › 立即從 GitHub 更新」' : j.err === 'token' ? 'Google 身分驗證失敗，請重新整理交班單再試' : '失敗：' + j.err);
  return j.value;
}
function hdAplusBm() {
  if (!hdHasKey_()) return hdBmMine_();
  const v = hdLinkPost_('hdtok');
  return { href: hdBmHref_(v), exp: v.exp, name: (v.me && v.me.name) || '' };
}
// 沒有連線金鑰的交班單（其他主治自己裝的）：用這個人自己的科務入口登入換書籤憑證（Code.gs 的 authBmTok_，action=bmtok，同院內小工具頁）。
// 登入來自 🔄 A+ 自動同步（HD_BR_SESS），或第一次在這裡輸入的登入碼（HD_BM_SESS）；都存在他自己的使用者屬性，文件的其他編輯者讀不到。
function hdMySess_() {
  const P = PropertiesService.getUserProperties(), br = P.getProperty('HD_BR_SESS');
  if (br) { try { return hdBrRenew_(P, br); } catch (e) { return br; } }
  const s = P.getProperty('HD_BM_SESS'), exp = +P.getProperty('HD_BM_EXP') || 0;
  if (!s || exp < Date.now()) return '';
  if (exp - Date.now() > 25 * 864e5) return s;
  try {   // 剩不到 25 天：換新的登入（和 A+ 外掛的 renew 一樣）
    const v = hdBrPost_({ action: 'claim', code: hdBrPost_({ action: 'code', sess: s }) });
    P.setProperties({ HD_BM_SESS: v.token, HD_BM_EXP: String(v.exp) });
    try { hdBrPost_({ action: 'logout', sess: s }); } catch (e) {}
    return v.token;
  } catch (e) { return s; }
}
function hdBmBySess_(sess) {
  let v; try { v = hdBrPost_({ action: 'bmtok', sess: sess }); }
  catch (e) { if (/登入失效/.test(e.message)) throw new Error('needcode'); throw e; }
  return { href: hdBmHref_(v), exp: v.exp, name: (v.me && v.me.name) || '' };
}
function hdBmMine_() {
  const s = hdMySess_();
  if (!s) throw new Error('needcode');
  try { return hdBmBySess_(s); }
  catch (e) { if (e.message === 'needcode') ['HD_BM_SESS', 'HD_BM_EXP'].forEach(k => PropertiesService.getUserProperties().deleteProperty(k)); throw e; }
}
// 第一次：科務入口「👤 我的帳號」的 8 碼登入碼 → 30 天登入（之後自動續期）→ 書籤
function hdAplusBmCode(code) {
  const v = hdBrPost_({ action: 'claim', code: String(code || '').trim().toUpperCase() });
  PropertiesService.getUserProperties().setProperties({ HD_BM_SESS: v.token, HD_BM_EXP: String(v.exp) });
  try { return hdBmBySess_(v.token); }
  catch (e) { if (e.message === 'needcode') throw new Error('這個 Google 帳號沒有交班單權限（要是黃部長交班單的共用對象），請管理者在科務入口加入'); throw e; }
}
// 🔗 開網站（已登入）：每按一個網站就向科務入口換一組一次性登入碼（Code.gs 的 authHdCode_，10 分鐘、用一次就失效），
// 開 網址?lc=碼，網站的 auth.js 換成 30 天登入。連結不含長期憑證，交班單裡的文字連結不變（別人拿到也不能冒用）。
const HD_SITE_BASE = 'https://ttimcom-hue.github.io/Uro-OR/';
const HD_SITES = [['index.html', '🏥 刀房調度板'], ['hub.html', '🏠 科務入口'], ['handoff.html', '🩺 交班網站'], ['cancer.html', '🎗 癌症討論會'], ['roster.html', '📅 住院醫師排班'], ['calendar.html', '🗓 行事曆']];
function hdSiteCode() { return hdLinkPost_('hdcode'); }
function hdSiteUrl_(page, code) { return HD_SITE_BASE + page + '?lc=' + encodeURIComponent(code); }
function hdShowSites() { DocumentApp.getUi().showModelessDialog(HtmlService.createHtmlOutput(hdHasKey_() ? hdSitesHtml_() : hdSitesPlain_()).setWidth(360).setHeight(400), hdHasKey_() ? '🔗 開網站（已登入）' : '🔗 開網站'); }
// 沒有連線金鑰的交班單（其他主治自己裝的）：直接開網站，網站自己用 Google 帳號登入
function hdSitesPlain_() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><base target="_blank"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:6px 10px;color:#1f2937}' +
  '.b{display:block;margin:6px 0;padding:9px 12px;border:1px solid #0b5563;color:#0b5563;border-radius:10px;font-size:15px;font-weight:700;text-decoration:none}.b:hover{background:#ecfeff}.note{color:#6b7280;font-size:12px}</style></head><body>' +
  HD_SITES.map(function (s) { return '<a class="b" href="' + HD_SITE_BASE + s[0] + '">' + s[1] + '</a>'; }).join('') +
  '<p class="note">在新分頁開啟；第一次要用 Google 帳號登入，之後 30 天不用。</p></body></html>';
}
function hdSitesHtml_() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:6px 10px;color:#1f2937}' +
  '.b{display:block;width:100%;margin:6px 0;padding:9px 12px;border:1px solid #0b5563;background:#fff;color:#0b5563;border-radius:10px;font:inherit;font-size:15px;font-weight:700;text-align:left;cursor:pointer}' +
  '.b:hover{background:#ecfeff}.note{color:#6b7280;font-size:12px}.err{color:#b91c1c}</style></head><body>' +
  '<p class="note">按一下就用你現在這個 Google 帳號登入、在新分頁開網站（這台電腦之後 30 天都不用再登入）。</p><div id="list"></div><p id="msg" class="note"></p>' +
  '<script>var BASE=' + JSON.stringify(HD_SITE_BASE) + ',SITES=' + JSON.stringify(HD_SITES) + ';' + hdSitesClient_.toString() + ';hdSitesClient_();</script></body></html>';
}
// 瀏覽器端：先同步開新分頁（避免被擋彈出視窗），拿到登入碼再把分頁導到網站
function hdSitesClient_() {
  var list = document.getElementById('list'), msg = document.getElementById('msg');
  SITES.forEach(function (s) {
    var b = document.createElement('button'); b.className = 'b'; b.textContent = s[1];
    b.onclick = function () {
      var w = window.open('', '_blank'); msg.className = 'note'; msg.textContent = '登入中…';
      google.script.run.withSuccessHandler(function (code) {
        var u = BASE + s[0] + '?lc=' + encodeURIComponent(code);
        if (w) { w.location.href = u; msg.textContent = '已在新分頁開啟 ' + s[1]; }
        else { msg.innerHTML = '彈出視窗被擋住了，<a target="_blank" href="' + u + '">按這裡開啟</a>（10 分鐘內有效）'; }
      }).withFailureHandler(function (e) { if (w) w.close(); msg.className = 'err'; msg.textContent = (e && e.message) || String(e); }).hdSiteCode();
    };
    list.appendChild(b);
  });
}
function hdShowBm() { DocumentApp.getUi().showModelessDialog(HtmlService.createHtmlOutput(hdBmHtml_()).setWidth(420).setHeight(400), '⚡ A+ 交班書籤'); }
function hdBmHtml_() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:6px 10px;color:#1f2937}' +
  '.bm{display:inline-block;background:#0b5563;color:#fff;border-radius:10px;padding:10px 16px;font-size:16px;font-weight:700;text-decoration:none;cursor:grab}' +
  '.note{color:#6b7280;font-size:12px}.err{color:#b91c1c}.btn{border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit}' +
  'ol{padding-left:18px;margin:6px 0}textarea{width:100%;font-size:11px;display:none}</style></head><body><div id="out"><p class="note">產生中…（第一次用會請你授權）</p></div>' +
  '<script>' + hdBmClient_.toString() + ';hdBmClient_();</script></body></html>';
}
// 對話框的瀏覽器端程式
function hdBmClient_() {
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  function fail(e) {
    var m = String((e && e.message) || e);
    if (/needcode/.test(m)) {   // 這份交班單第一次產生：輸入科務入口登入碼（只要一次）
      $('out').innerHTML = '<p><b>第一次在這份交班單產生書籤</b>：輸入科務入口的登入碼（只要一次，之後直接產生）。</p>' +
        '<ol><li><a target="_blank" href="https://ttimcom-hue.github.io/Uro-OR/hub.html#me">開科務入口「👤 我的帳號」</a> → 產生登入碼</li><li>把 8 碼貼在這裡：</li></ol>' +
        '<p><input id="code" maxlength="9" placeholder="AB12CD34" style="text-transform:uppercase;width:120px;font:inherit;padding:4px 6px"> <button class="btn" id="ok">產生書籤</button></p>';
      $('ok').onclick = function () { var c = $('code').value.trim(); if (!c) return; $('out').innerHTML = '<p class="note">產生中…</p>';
        google.script.run.withSuccessHandler(show).withFailureHandler(fail).hdAplusBmCode(c); };
      return;
    }
    $('out').innerHTML = '<p class="err">' + esc(m) + '</p><button class="btn" id="re">再試一次</button>'; $('re').onclick = go;
  }
  function go() {
    $('out').innerHTML = '<p class="note">產生中…</p>';
    google.script.run.withSuccessHandler(show).withFailureHandler(fail).hdAplusBm();
  }
  function show(v) {
    {
      var d = new Date(v.exp), t = (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
      $('out').innerHTML = '<p><a class="bm" id="bm">⚡ A+ 交班' + (v.name ? '・' + esc(v.name) : '') + '</a></p>' +
        '<p class="note">書籤跟著你的帳號，不是這份文件：寫到哪一份交班單看 A+ 面板最上面「📄 寫到」（在面板「⚙ 設定」換）。</p>' +
        '<ol><li>把上面的按鈕<b>拖到 Chrome 書籤列</b>（沒看到書籤列按 Ctrl+Shift+B）</li><li>到院內 <b>A+巡房大聯盟</b> 按這個書籤 → 面板直接是登入好的' + (v.name ? '（' + esc(v.name) + '）' : '') + '</li></ol>' +
        '<p class="note">已含你的登入，到 <b>' + esc(t) + '</b> 失效（之後回來重新產生，拖到書籤列取代舊的）。公用電腦用完在面板「⚙ 設定」按「登出」，這個書籤就立刻失效。</p>' +
        '<p><button class="btn" id="cp">複製書籤網址</button> <button class="btn" id="re">重新產生</button></p><textarea id="ta" rows="3" readonly></textarea>';
      var a = $('bm'); a.setAttribute('href', v.href);
      a.onclick = function (e) { e.preventDefault(); alert('請把按鈕拖到書籤列，到 A+巡房大聯盟 再按（在這裡按沒有作用）。'); };
      $('re').onclick = go;
      $('cp').onclick = function () { var ta = $('ta'); ta.value = v.href; ta.style.display = 'block'; ta.select();
        var ok = false; try { ok = document.execCommand('copy'); } catch (e) {}
        $('cp').textContent = ok ? '已複製：書籤列按右鍵「新增網頁」，網址貼上' : '請按 Ctrl+C 複製下面的網址'; };
    }
  }
  go();
}

// 🔗 開病歷（側邊欄按鈕）：人事號存在使用者屬性（每個人自己的，不在文件裡）
function hdIuser() { return PropertiesService.getUserProperties().getProperty('EPR_IUSER') || ''; }
function hdSetIuser(u) { u = String(u || '').trim().toUpperCase(); if (!/^[A-Z0-9]{3,12}$/.test(u)) throw new Error('人事號格式不對'); PropertiesService.getUserProperties().setProperty('EPR_IUSER', u); return u; }

// ═══ 9. 📋 病歷匯出書籤（做新病人交班單）═══════════════════════════════════
// 和科務入口下載頁（aplus.html 的 eprLoaderSrc）同一個自動更新載入程式：每次從 GitHub 抓最新的 epr/exporter.js。
// 不含登入（病歷匯出只讀院內病歷系統畫面、公開的刀房調度板），所以不用跟科務入口換憑證。
const HD_EPR_SRC = ['https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/epr/exporter.js','https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/epr/exporter.js','https://ttimcom-hue.github.io/Uro-OR/epr/exporter.js'];
function hdEprHref_() {
  const src = '(function(){if(window.__eprBookmarklet){window.__eprBookmarklet.show();return;}var S='+JSON.stringify(HD_EPR_SRC)+",K='epr:exporterJs';function go(c){try{(0,eval)(c)}catch(e){alert('\\u9019\\u500b\\u7cfb\\u7d71\\u7684\\u5b89\\u5168\\u8a2d\\u5b9a\\u4e0d\\u5141\\u8a31\\u8f09\\u5165\\u5916\\u90e8\\u7a0b\\u5f0f\\uff08'+((e&&e.message)||e)+'\\uff09\\u3002\\u8acb\\u6539\\u7528\\u300c\\u56fa\\u5b9a\\u7248\\u300d\\u66f8\\u7c64\\u3002')}}function next(i){if(i>=S.length){var c=null;try{c=localStorage.getItem(K)}catch(e){}if(c){go(c);return}alert('\\u9023\\u4e0d\\u5230\\u75c5\\u6b77\\u532f\\u51fa\\u5de5\\u5177\\u7684\\u4e0b\\u8f09\\u4f86\\u6e90\\u3002\\u8acb\\u6539\\u7528\\u500b\\u4eba\\u88dd\\u7f6e\\uff0c\\u6216\\u8acb\\u8cc7\\u8a0a\\u5ba4\\u958b\\u653e raw.githubusercontent.com / cdn.jsdelivr.net\\u3002');return}var x=new XMLHttpRequest();x.open('GET',S[i]+'?t='+Date.now(),true);x.timeout=10000;x.onload=function(){if(x.status===200&&x.responseText.indexOf('__eprBookmarklet')>0){try{localStorage.setItem(K,x.responseText)}catch(e){}go(x.responseText)}else next(i+1)};x.onerror=x.ontimeout=function(){next(i+1)};x.send()}next(0)})();";
  return 'javascript:' + encodeURIComponent(src);
}
function hdShowEpr() {
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:6px 10px;color:#1f2937}' +
    '.bm{display:inline-block;background:#0b5563;color:#fff;border-radius:10px;padding:10px 16px;font-size:16px;font-weight:700;text-decoration:none;cursor:grab}' +
    '.note{color:#6b7280;font-size:12px}.btn{border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit}ol{padding-left:18px;margin:6px 0}textarea{width:100%;font-size:11px;display:none}</style></head><body>' +
    '<p><a class="bm" id="bm" href="' + hdEprHref_().replace(/"/g, '&quot;') + '">📋 匯出病歷</a></p>' +
    '<ol><li>把上面的按鈕<b>拖到 Chrome 書籤列</b>（沒看到書籤列按 Ctrl+Shift+B）。已經拖過就不用再拖，它會自動更新到最新版。</li>' +
    '<li>院內病歷系統打開病人（或在面板的「多位」貼病歷號／HIS 手術工作表）→ 按書籤 → 選「📝 新病人交班單（預住院）」→ 開始。</li>' +
    '<li>跑完按「📋 複製成表格（貼 Google 文件）」→ 回交班單「即將入院名單」表格貼上；或按「📋 複製，貼到交班網站」貼到交班網站即將入院的「📋 貼上」。</li>' +
    '<li>游標放到貼好的那一列，旁邊的小幫手會用病歷號查癌症討論會，按「↧ 帶入」就寫進去。</li></ol>' +
    '<p><button class="btn" id="cp">複製書籤網址</button></p><textarea id="ta" rows="3" readonly></textarea>' +
    '<script>var a=document.getElementById("bm");a.onclick=function(e){e.preventDefault();alert("請把按鈕拖到書籤列，到院內病歷系統再按（在這裡按沒有作用）。")};' +
    'document.getElementById("cp").onclick=function(){var t=document.getElementById("ta");t.value=a.getAttribute("href");t.style.display="block";t.select();var ok=false;try{ok=document.execCommand("copy")}catch(e){}this.textContent=ok?"已複製：書籤列按右鍵「新增網頁」，網址貼上":"請按 Ctrl+C 複製下面的網址"};</script></body></html>';
  DocumentApp.getUi().showModelessDialog(HtmlService.createHtmlOutput(html).setWidth(440).setHeight(420), '📋 病歷匯出書籤');
}

// ═══ 10. 📝 A+ 病歷書籤（Progress / Discharge note）════════════════════════
// 在 A+巡房大聯盟開出獨立「📝 A+ 病歷」面板：產生 SOAP Progress note 與 Discharge note，分段一鍵複製。不含登入。
// 和科務入口院內小工具頁（aplus.html 的 noteLoaderSrc）同一個載入程式，test/handoff-doc.js 會比對；HD_HOX_SRC 改了兩邊要一起改。
function hdNoteHref_() {
  const src = '(function(){var S=' + JSON.stringify(HD_HOX_SRC) + ";function next(i){if(i>=S.length){alert('A+ \\u75c5\\u6b77\\u9762\\u677f\\uff1a\\u9023\\u4e0d\\u5230\\u7a0b\\u5f0f\\u4f86\\u6e90\\u3002');return}var x=new XMLHttpRequest();x.open('GET',S[i]+'note-bookmarklet.js?t='+Date.now(),true);x.timeout=10000;x.onload=function(){if(x.status===200&&x.responseText.indexOf('hox-note-root')>0){window.__hoxNoteBase=S[i];try{(0,eval)(x.responseText)}catch(e){alert('A+ \\u75c5\\u6b77\\u9762\\u677f\\uff1a\\u9019\\u500b\\u7db2\\u9801\\u4e0d\\u5141\\u8a31\\u8f09\\u5165\\u5916\\u90e8\\u7a0b\\u5f0f\\u3002')}}else next(i+1)};x.onerror=x.ontimeout=function(){next(i+1)};x.send()}next(0)})();";
  return 'javascript:' + encodeURIComponent(src);
}
function hdShowNote() {
  const html = '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:6px 10px;color:#1f2937}' +
    '.bm{display:inline-block;background:#0b5563;color:#fff;border-radius:10px;padding:10px 16px;font-size:16px;font-weight:700;text-decoration:none;cursor:grab}' +
    '.note{color:#6b7280;font-size:12px}.btn{border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit}ol{padding-left:18px;margin:6px 0}textarea{width:100%;font-size:11px;display:none}</style></head><body>' +
    '<p><a class="bm" id="bm" href="' + hdNoteHref_().replace(/"/g, '&quot;') + '">📝 A+ 病歷</a></p>' +
    '<ol><li>把上面的按鈕<b>拖到 Chrome 書籤列</b>（沒看到書籤列按 Ctrl+Shift+B）。已經拖過就不用再拖，它會自動更新到最新版。</li>' +
    '<li>到院內 <b>A+巡房大聯盟</b> 打開病人（或在面板輸入病歷號）→ 按這個書籤，會開出獨立的「📝 A+ 病歷」面板（不用登入交班單）。</li>' +
    '<li>按「<b>📝 Progress note</b>」或「<b>📋 Discharge note</b>」，會自動送給 A+我要問並依欄位切好（例如 S、O、A、P）。</li>' +
    '<li>點各欄位的「<b>📋 複製</b>」即可直接貼回病歷系統。</li></ol>' +
    '<p><button class="btn" id="cp">複製書籤網址</button></p><textarea id="ta" rows="3" readonly></textarea>' +
    '<script>var a=document.getElementById("bm");a.onclick=function(e){e.preventDefault();alert("請把按鈕拖到書籤列，到 A+巡房大聯盟 再按（在這裡按沒有作用）。")};' +
    'document.getElementById("cp").onclick=function(){var t=document.getElementById("ta");t.value=a.getAttribute("href");t.style.display="block";t.select();var ok=false;try{ok=document.execCommand("copy")}catch(e){}this.textContent=ok?"已複製：書籤列按右鍵「新增網頁」，網址貼上":"請按 Ctrl+C 複製下面的網址"};</script></body></html>';
  DocumentApp.getUi().showModelessDialog(HtmlService.createHtmlOutput(html).setWidth(440).setHeight(420), '📝 A+ 病歷書籤');
}


// ═══ 11. 🔄 A+ 自動同步（不用把交班單共用給科務入口） ═══════════════════════
// 其他主治自己的交班單：這份小幫手用「本人」的 Google 身分每 5 分鐘（時間觸發）把病人名單送到科務入口（Code.gs 的 hoBrSync_），
// 並把 A+ 外掛排隊的建議用黃底寫進來（只加新行、換掉舊黃底；接受或拒絕由本人在側邊欄按）。登入用本人在科務入口產生的 8 碼登入碼換的憑證，
// 存在「使用者屬性」（每個人自己的，文件的其他編輯者看不到），剩不到 25 天自動換新。
// 黃部長交班單（有連線金鑰 HD_LINK_KEY）不用這個：科務入口直接讀寫。
// 自己更新：同步時每小時比對 GitHub 上的 HandoffDoc.gs，不同就用 Apps Script API 換成新版（要在 script.google.com/home/usersettings 開啟 Apps Script API）。
const HD_BR_MIN = 5;
const HD_SRC_URLS = ['https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/HandoffDoc.gs', 'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/HandoffDoc.gs'];
function hdBrPost_(o) {
  const r = UrlFetchApp.fetch(HD_SYNC_URL, { method: 'post', contentType: 'text/plain;charset=utf-8', muteHttpExceptions: true, payload: JSON.stringify(o) });
  let j; try { j = JSON.parse(r.getContentText()); } catch (e) { throw new Error('科務入口沒有回應（' + r.getResponseCode() + '），請稍後再試'); }
  if (!j.ok) throw new Error(j.err === 'auth' ? '登入失效：到科務入口產生新的登入碼，重新開啟自動同步' : j.err === 'code' ? '登入碼不對或過期（10 分鐘內有效）' : String(j.err));
  return j.value;
}
const hdBrTrig_ = () => ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'hdBrSync');
function hdBrStatus() {
  const P = PropertiesService.getUserProperties();
  return { main: typeof HD_LINK_KEY !== 'undefined', on: !!P.getProperty('HD_BR_SESS') && hdBrTrig_().length > 0, at: +P.getProperty('HD_BR_AT') || 0,
    err: P.getProperty('HD_BR_ERR') || '', upd: P.getProperty('HD_BR_UPD') || '', n: +P.getProperty('HD_BR_N') || 0 };
}
// 開啟：登入碼換憑證 → 建立每 5 分鐘的時間觸發 → 馬上同步一次
function hdBrOn(code) {
  if (typeof HD_LINK_KEY !== 'undefined') throw new Error('這是黃部長交班單：科務入口直接讀寫，不用開自動同步');
  const v = hdBrPost_({ action: 'claim', code: String(code || '') }), P = PropertiesService.getUserProperties();
  P.setProperties({ HD_BR_SESS: v.token, HD_BR_EXP: String(v.exp), HD_BR_ERR: '' });
  hdBrTrig_().forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('hdBrSync').timeBased().everyMinutes(HD_BR_MIN).create();
  hdBrSync();
  return hdBrStatus();
}
function hdBrOff() {
  const P = PropertiesService.getUserProperties(), sess = P.getProperty('HD_BR_SESS');
  hdBrTrig_().forEach(t => ScriptApp.deleteTrigger(t));
  if (sess) { try { hdBrPost_({ action: 'hdbr', sess, off: true }); } catch (e) {} try { hdBrPost_({ action: 'logout', sess }); } catch (e) {} }
  ['HD_BR_SESS', 'HD_BR_EXP', 'HD_BR_AT', 'HD_BR_ERR', 'HD_BR_N'].forEach(k => P.deleteProperty(k));
  return hdBrStatus();
}
function hdBrRenew_(P, sess) {
  const exp = +P.getProperty('HD_BR_EXP') || 0; if (exp - Date.now() > 25 * 864e5) return sess;
  const v = hdBrPost_({ action: 'claim', code: hdBrPost_({ action: 'code', sess }) });
  P.setProperties({ HD_BR_SESS: v.token, HD_BR_EXP: String(v.exp) });
  try { hdBrPost_({ action: 'logout', sess }); } catch (e) {}
  return v.token;
}
// 和科務入口 Code.gs 的 hoTabsOf_／hoCurTab_／hoUpTab_／hoRowsOf_／hoHlOf_／hoParas_ 同樣的讀法
function hdBrTabs_(doc) {
  const T = []; hdTabs_(doc).forEach(t => { try { T.push({ title: t.getTitle(), body: t.asDocumentTab().getBody() }); } catch (e) {} });
  const cur = T.find(t => /住院中/.test(t.title)) || T[0], up = T.find(t => t !== cur && /入院/.test(t.title) && !/出院/.test(t.title));
  return { T, cur, up };
}
function hdBrSnap_(doc) {
  const X = hdBrTabs_(doc);
  const R = t => { const tb = hdTbl_(t && t.body), o = []; if (!tb) return o;
    for (let r = 0; r < tb.getNumRows(); r++) { const row = tb.getRow(r), c = hdCells_(row);
      if (r === 0 && hdHdr_(c)) continue; if (!c.some(x => String(x).trim())) continue;
      const hl = []; for (let j = 1; j < 7 && j < row.getNumCells(); j++) { const cell = row.getCell(j);
        for (let i = 0; i < cell.getNumChildren(); i++) { const p = hdPara_(cell.getChild(i)); if (p && hdIsHl_(p)) hl.push({ j, i, text: p.getText() }); } }
      o.push(hl.length ? { c, hl } : { c }); }
    return o; };
  const N = b => { const o = []; if (!b) return o; const E = DocumentApp.ElementType;
    for (let i = 0; i < b.getNumChildren(); i++) { const e = b.getChild(i), k = e.getType(); if (k === E.PARAGRAPH || k === E.LIST_ITEM) { const s = e.asText().getText().trim(); if (s && !/歡迎大家共同編輯/.test(s)) o.push(s); } }
    return o; };
  return { cur: R(X.cur), notes: N(X.cur && X.cur.body), up: X.up ? R(X.up) : [], upNotes: X.up ? N(X.up.body) : [],
    months: X.T.map(t => t.title.trim()).filter(hdIsMonth_).sort().reverse() };
}
// 把排隊的建議寫進文件：用病歷號（沒有就用第一格）找列；drop＝換掉的舊黃底（文字一樣、還是黃底才刪），add＝黃底加在格子最後（同樣的黃底行不重複）
function hdBrApply_(doc, ops) {
  const X = hdBrTabs_(doc), done = [];
  (ops || []).forEach(op => {
    done.push(op.id);
    const t = op.tab === 'up' ? X.up : X.cur, tb = hdTbl_(t && t.body); if (!tb) return;
    let row = null;
    for (let r = 0; r < tb.getNumRows() && !row; r++) { const c = hdCells_(tb.getRow(r)); if ((hdMrn_(c[0]) || String(c[0]).trim()) === op.key) row = tb.getRow(r); }
    if (!row || row.getNumCells() < 7) return;
    (op.drop || []).forEach(x => { const j = +x.j; if (!(j >= 1 && j <= 6)) return; const cell = row.getCell(j);
      for (let i = cell.getNumChildren() - 1; i >= 0; i--) { const p = hdPara_(cell.getChild(i));
        if (p && hdIsHl_(p) && p.getText() === String(x.text)) { if (cell.getNumChildren() > 1) p.removeFromParent(); else p.clear(); break; } } });
    Object.keys(op.add || {}).forEach(k => { const j = +k; if (!(j >= 1 && j <= 6)) return; const cell = row.getCell(j), have = {};
      for (let i = 0; i < cell.getNumChildren(); i++) { const p = hdPara_(cell.getChild(i)); if (p && hdIsHl_(p)) have[p.getText()] = 1; }
      const ls = (op.add[k] || []).map(String).filter(l => l.trim() && !have[l]); if (!ls.length) return;
      const E = DocumentApp.ElementType;
      ls.forEach((l, i) => { let p = null;
        if (i === 0) { const n = cell.getNumChildren(), last = n ? cell.getChild(n - 1) : null; if (last && last.getType() === E.PARAGRAPH && last.asParagraph().getText() === '') { p = last.asParagraph(); p.setText(l); } }
        if (!p) p = cell.appendParagraph(l);
        p.editAsText().setBackgroundColor(0, l.length - 1, HD_HL); }); });
    hdFmt_(tb, row);
  });
  return done;
}
// 時間觸發（每 5 分鐘）與「立即同步」：送名單 → 收排隊 → 寫進文件 → 回報並再送一次最新名單
function hdBrSync() {
  const P = PropertiesService.getUserProperties(); let sess = P.getProperty('HD_BR_SESS'); if (!sess) return hdBrStatus();
  const lock = LockService.getDocumentLock(); if (lock && !lock.tryLock(20000)) return hdBrStatus();
  try {
    const doc = DocumentApp.getActiveDocument();
    sess = hdBrRenew_(P, sess);
    const base = { action: 'hdbr', sess, doc: doc.getId(), title: doc.getName() };
    const v = hdBrPost_(Object.assign({ snap: hdBrSnap_(doc) }, base));
    let n = 0;
    if ((v.ops || []).length) { const done = hdBrApply_(doc, v.ops); n = done.length; hdBrPost_(Object.assign({ snap: hdBrSnap_(doc), done }, base)); }
    P.setProperties({ HD_BR_AT: String(Date.now()), HD_BR_ERR: '', HD_BR_N: String((+P.getProperty('HD_BR_N') || 0) + n) });
  } catch (e) { P.setProperty('HD_BR_ERR', String(e.message || e).slice(0, 300)); }
  finally { if (lock) lock.releaseLock(); }
  try { hdBrSelfUpdate_(P); } catch (e) {}
  return hdBrStatus();
}
function hdBrSelfUpdate_(P) {
  if (typeof HD_LINK_KEY !== 'undefined') return;   // 黃部長交班單由科務入口更新
  const C = CacheService.getUserCache(); if (C.get('hdBrUpd')) return; C.put('hdBrUpd', '1', 3600);
  let src = '';
  for (let i = 0; i < HD_SRC_URLS.length && !src; i++) { try { const r = UrlFetchApp.fetch(HD_SRC_URLS[i], { muteHttpExceptions: true });
    if (r.getResponseCode() === 200 && /^function hdHere\b/m.test(r.getContentText())) src = r.getContentText(); } catch (e) {} }
  if (!src) return;
  const api = 'https://script.googleapis.com/v1/projects/' + ScriptApp.getScriptId() + '/content', h = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() };
  const g = UrlFetchApp.fetch(api, { headers: h, muteHttpExceptions: true });
  if (g.getResponseCode() !== 200) { P.setProperty('HD_BR_UPD', /has not been used|disabled/i.test(g.getContentText()) ? 'api' : 'scope'); return; }
  const files = JSON.parse(g.getContentText()).files || [], f = files.find(x => x.type === 'SERVER_JS' && /^function hdHere\b/m.test(x.source));
  if (!f || f.source.trim() === src.trim()) { P.deleteProperty('HD_BR_UPD'); return; }
  f.source = src;
  const r = UrlFetchApp.fetch(api, { method: 'put', contentType: 'application/json', headers: h, payload: JSON.stringify({ files }), muteHttpExceptions: true });
  if (r.getResponseCode() === 200) P.deleteProperty('HD_BR_UPD'); else P.setProperty('HD_BR_UPD', 'fail');
}
function hdBrShow() { DocumentApp.getUi().showModelessDialog(HtmlService.createHtmlOutput(hdBrHtml_()).setWidth(420).setHeight(420), '🔄 A+ 自動同步'); }
function hdBrHtml_() {
  return '<!DOCTYPE html><html><head><meta charset="utf-8"><style>body{font:13px/1.6 system-ui,-apple-system,"Noto Sans TC",sans-serif;margin:0;padding:6px 10px;color:#1f2937}' +
  '.note{color:#6b7280;font-size:12px}.err{color:#b91c1c}.ok{color:#047857}.btn{border:1px solid #d1d5db;background:#fff;border-radius:6px;padding:4px 10px;cursor:pointer;font:inherit}.p{background:#0b5563;color:#fff;border-color:#0b5563}' +
  'ol{padding-left:18px;margin:6px 0}input{font:inherit;padding:4px 6px;width:9em;letter-spacing:2px}</style></head><body><div id="out"><p class="note">讀取中…</p></div>' +
  '<script>' + hdBrClient_.toString() + ';hdBrClient_();</script></body></html>';
}
function hdBrClient_() {
  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"]/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]; }); };
  var tm = function (t) { var d = new Date(t); return (d.getMonth() + 1) + '/' + d.getDate() + ' ' + ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2); };
  function fail(e) { $('msg').innerHTML = '<span class="err">' + esc(e.message || e) + '</span>'; }
  function show(s) {
    if (s.main) { $('out').innerHTML = '<p>這是黃部長交班單：科務入口直接讀寫，不用開自動同步。</p>'; return; }
    var upd = s.upd === 'api' ? '<p class="note">⚠ 小幫手沒辦法自己更新：請到 <a href="https://script.google.com/home/usersettings" target="_blank">Apps Script 設定</a> 把「Google Apps Script API」打開。</p>' :
      s.upd ? '<p class="note">⚠ 小幫手沒辦法自己更新：請照交班網站「🩺 把交班小幫手裝到我自己的交班單」的步驟再貼一次新版程式。</p>' : '';
    $('out').innerHTML = s.on ?
      '<p class="ok"><b>✅ 自動同步中</b></p><p>每 5 分鐘把病人名單送給 A+ 交班小幫手，並把它整理的建議用<b>黃底</b>寫進來（在側邊欄「🟨 A+ 建議」接受或拒絕）。</p>' +
      '<p class="note">上次同步：' + (s.at ? tm(s.at) : '還沒有') + (s.n ? '，已寫入 ' + s.n + ' 批建議' : '') + '</p>' + (s.err ? '<p class="err">上次失敗：' + esc(s.err) + '</p>' : '') + upd +
      '<p><button class="btn p" id="now">立即同步</button> <button class="btn" id="off">停止自動同步</button></p><p id="msg"></p>' :
      '<p>不用把交班單共用給科務入口，也能讓院內電腦的 <b>A+ 交班小幫手</b> 整理你的交班單：這份文件的小幫手會用你自己的 Google 帳號，每 5 分鐘同步一次，建議一律用黃底寫進來，由你接受或拒絕。</p>' +
      '<ol><li>到科務入口「👤 我的帳號」或交班網站按「產生登入碼」（8 碼，10 分鐘內有效）</li><li>貼在下面，按「開啟自動同步」→ 第一次會請你授權（「尚未驗證」按進階 → 前往 → 允許）</li>' +
      '<li>院內電腦 A+ 外掛的「⚙ 設定」不用改，它會自動改成整理這份交班單</li></ol>' +
      '<p><input id="code" maxlength="9" placeholder="登入碼"> <button class="btn p" id="on">開啟自動同步</button></p><p id="msg"></p>' + upd;
    if ($('on')) $('on').onclick = function () { $('msg').textContent = '開啟中…（約 10 秒）'; google.script.run.withSuccessHandler(show).withFailureHandler(fail).hdBrOn($('code').value); };
    if ($('now')) $('now').onclick = function () { $('msg').textContent = '同步中…'; google.script.run.withSuccessHandler(show).withFailureHandler(fail).hdBrSync(); };
    if ($('off')) $('off').onclick = function () { if (!confirm('停止後，A+ 外掛就讀不到這份交班單。確定停止？')) return; google.script.run.withSuccessHandler(show).withFailureHandler(fail).hdBrOff(); };
  }
  google.script.run.withSuccessHandler(show).withFailureHandler(function (e) { $('out').innerHTML = '<p class="err">' + esc(e.message || e) + '</p>'; }).hdBrStatus();
}
