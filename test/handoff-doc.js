// 交班單小幫手（HandoffDoc.gs，裝在交班單文件自己的 Apps Script）測試：假的 DocumentApp／SpreadsheetApp，只用假資料。
// 執行：node test/handoff-doc.js（有 playwright 時順便測側邊欄畫面）
const vm = require('vm'), fs = require('fs'), path = require('path'), assert = require('assert');
const SRC = fs.readFileSync(path.join(__dirname, '..', 'HandoffDoc.gs'), 'utf8');
const ctx = { console }; vm.createContext(ctx); vm.runInContext(SRC, ctx);
const ET = { TABLE_CELL: 'CELL', PARAGRAPH: 'P', TABLE: 'TABLE', TEXT: 'TEXT', LIST_ITEM: 'LI' };
/* ---- 假文件：元素有 parent，格子由段落組成 ---- */
const noEmpty = v => { if (v === '') throw new Error('Cannot insert an empty text element'); };   // 真的 Google 文件也不能寫入空白文字
function mkPara(t, parent, bg) { const p = { t, parent, bg: bg || null, getType: () => ET.PARAGRAPH, getParent: () => p.parent, setText(v) { noEmpty(v); p.t = v; }, clear() { p.t = ''; return p; }, asParagraph: () => p, getText: () => p.t,
  editAsText: () => ({ getText: () => p.t, getBackgroundColor: () => p.bg, setBackgroundColor: (a, b, c) => { p.bg = c; } }),
  removeFromParent() { const ps = p.parent.paras; ps.splice(ps.indexOf(p), 1); } }; return p; }
function mkCell(t, row) {
  const c = { row, paras: [], getType: () => ET.TABLE_CELL, getParent: () => c.row, getParentRow: () => c.row,
    getText: () => c.paras.map(p => p.t).join('\n'), getNumChildren: () => c.paras.length, getChild: i => c.paras[i],
    appendParagraph(v) { const p = mkPara(v, c); c.paras.push(p); return p; }, removeChild(p) { p.removeFromParent(); }, clear() { c.paras = [mkPara('', c)]; }, setText(v) { noEmpty(v); c.paras = String(v).split('\n').map(l => mkPara(l, c)); } };
  String(t).split('\n').forEach(l => c.paras.push(mkPara(l, c))); return c;
}
function mkTable(rows) {
  const tb = { rows: [], getType: () => ET.TABLE, getNumRows: () => tb.rows.length, getRow: i => tb.rows[i], getChildIndex: r => tb.rows.indexOf(r), asTable: () => tb };
  const mkRow = cs => { const r = { getParentTable: () => tb, getParent: () => tb, getNumCells: () => r.cells.length, getCell: j => r.cells[j], copy: () => ({ texts: r.cells.map(c => c.getText()) }) }; r.cells = cs.map(t => mkCell(t, r)); return r; };
  rows.forEach(cs => tb.rows.push(mkRow(cs)));
  tb.appendTableRow = cp => { const r = mkRow(cp.texts); tb.rows.push(r); return r; };
  tb.removeRow = i => { if (tb.rows.length <= 1) throw new Error('last row'); tb.rows.splice(i, 1); };
  return tb;
}
const mkBody = tables => ({ getTables: () => tables, getChildIndex: x => { const i = tables.indexOf(x); if (i < 0) throw new Error('not child'); return i; }, getChild: i => tables[i] });
let tid = 0; const mkTab = (title, body, kids) => { const id = 't.' + (tid++); return { getId: () => id, getTitle: () => title, asDocumentTab: () => ({ getBody: () => body }), getChildTabs: () => kids || [] }; };
const H = ['# 黃', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
const up = mkTable([H, ['12/20\n測試乙 70M\n10000002', '', '', '', '', '', ''], ['12/21\n測試丁\n10000003', 'DM', '', '', '', '', ''], ['12/22\n測試戊\n10000004', '', '', '', '', '', '']]);
const m11 = mkTable([H, ['102\n測試乙 70M\n10000002', 'HTN, CKD', 'BPH with AUR\nTPV 80cc', 'Foley', '11/3 TURP', 'C1.2', 'OPD 1 週'], ['103\n測試丁\n10000003', '', 'Stone', '', '11/5 URSL', '', '']]);
const m10 = mkTable([H, ['105\n測試乙\n10000002', 'HTN', 'Hematuria', '', '10/2 cysto', '', '']]);
const tUp = mkTab('即將入院名單', mkBody([up])), tCur = mkTab('目前住院中', mkBody([])), t11 = mkTab('2026-11', mkBody([m11])), t10 = mkTab('2026-10', mkBody([m10]));
const allTabs = [tCur, tUp, mkTab('已出院名單', mkBody([]), [t10, t11])];
let cursorEl = null, active = tUp;
const doc = { getTabs: () => allTabs, getActiveTab: () => active, getTab: id => [tCur, tUp, t10, t11].find(t => t.getId() === id) || null,
  getCursor: () => cursorEl ? { getElement: () => cursorEl } : null, getSelection: () => null,
  newPosition: (el, off) => ({ el, off }), setCursor(p) { cursorEl = p.el; } };
const trk = Array(17).fill(''); Object.assign(trk, { 0: '已排入', 2: '10000002', 4: 'RaRP', 5: '11/20', 9: 'PC GS4+3', 10: '建議 RaRP', 14: '術前停 Aspirin' });
const dv = Array(19).fill(''); Object.assign(dv, { 3: '10000002', 8: '9.8', 12: 'PI-RADS 5' });
const mkSheet = v => ({ getLastRow: () => v.length, getRange: (r, c, nr, nc) => ({ getDisplayValues: () => v.slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc).map(String)) }) });
let ccDenied = false;
const cache = {};
Object.assign(ctx, {
  DocumentApp: { getActiveDocument: () => doc, ElementType: ET },
  SpreadsheetApp: { openById: id => { if (ccDenied) throw new Error('沒有權限'); assert.strictEqual(id, ctx.HD_CANCER_ID || vm.runInContext('HD_CANCER_ID', ctx)); return { getSheetByName: n => n === '個案追蹤' ? mkSheet([['h'], trk]) : n === '達文西術前' ? mkSheet([['h'], dv]) : null }; } },
  CacheService: { getDocumentCache: () => ({ get: k => cache[k] == null ? null : cache[k], getAll: ks => { const o = {}; ks.forEach(k => { if (cache[k] != null) o[k] = cache[k]; }); return o; }, putAll: o => Object.assign(cache, o), remove: k => { delete cache[k]; } }) },
  LockService: { getDocumentLock: () => ({ waitLock() {}, releaseLock() {} }) },
});
/* ---- 游標位置 ---- */
assert.strictEqual(ctx.hdHere(), null, '沒游標');
cursorEl = { getType: () => 'P', getParent: () => null }; assert.ok(ctx.hdHere().none, '不在表格');
cursorEl = up.rows[0].cells[2].paras[0]; assert.ok(ctx.hdHere().none, '標題列不算');
cursorEl = up.rows[1].cells[5].paras[0];
let h = ctx.hdHere(); assert.strictEqual(h.mrn, '10000002'); assert.strictEqual(h.r, 1); assert.strictEqual(h.t, 0); assert.strictEqual(h.title, '即將入院名單');
/* ---- 查詢 ---- */
let v = ctx.hdLookup('10000002');
assert.strictEqual(v.prev.length, 2, '兩個月份各住院一次'); assert.strictEqual(v.prev[0].m, '2026-11', '新的月份在前');
assert.ok(v.cancer && v.cancer.dv.psa === '9.8'); assert.ok(v.cc.pi.startsWith('【癌症討論會 11/20】PC GS4+3')); assert.ok(v.cc.plan.includes('【討論會注意】術前停 Aspirin'));
assert.ok(cache.hdDcN, '出院名單有快取');
m10.rows[1].cells[2].paras[0].t = '改過'; assert.strictEqual(ctx.hdLookup('10000002').prev[1].c[2], 'Hematuria', '快取期間不重讀');
ctx.hdReload(); assert.strictEqual(ctx.hdLookup('10000002').prev[1].c[2], '改過', '重新讀取');
assert.strictEqual(ctx.hdLookup('10000004').prev.length, 0); assert.strictEqual(ctx.hdLookup('123'), null);
ccDenied = true; v = ctx.hdLookup('10000003'); assert.strictEqual(v.prev.length, 1); assert.ok(v.ccErr.includes('讀不到'), '追蹤表沒權限時仍回舊住院'); ccDenied = false;
/* ---- 帶入 ---- */
const ref = { tab: h.tab, t: h.t, r: h.r, key: h.key }, row = up.rows[1];
let r = ctx.hdApply(ref, 'prev', { m: '2026-11', c: ctx.hdLookup('10000002').prev[0].c, cols: [1, 2, 4, 9] });
assert.strictEqual(r.n, 3); assert.strictEqual(row.cells[1].getText(), 'HTN, CKD'); assert.strictEqual(row.cells[1].paras.length, 1, '空格子直接填，不留空行');
assert.strictEqual(row.cells[2].getText(), 'BPH with AUR\nTPV 80cc'); assert.strictEqual(row.cells[4].getText(), '（前次 2026-11 住院）\n11/3 TURP'); assert.strictEqual(row.cells[3].getText(), '', '沒勾的不帶');
r = ctx.hdApply(ref, 'prev', { m: '2026-11', c: ctx.hdLookup('10000002').prev[0].c, cols: [1, 2, 4] }); assert.strictEqual(r.n, 0, '不重複帶入');
r = ctx.hdApply(ref, 'cc', {}); assert.strictEqual(r.n, 2);
assert.ok(row.cells[2].getText().startsWith('BPH with AUR\nTPV 80cc\n【癌症討論會 11/20】'), '接在原本內容後面'); assert.ok(row.cells[6].getText().startsWith('【討論會注意】'));
assert.strictEqual(ctx.hdApply(ref, 'cc', {}).n, 0, '癌症資料不重複');
assert.throws(() => ctx.hdApply({ tab: h.tab, t: 0, r: 2, key: '別人' }, 'cc', {}), /變動/, '列被改過要擋');
/* ---- 掃描、跳到那一列 ---- */
const s = ctx.hdScan(); assert.strictEqual(s.list.length, 2, '測試乙、測試丁有紀錄，測試戊沒有');
const a = s.list.find(x => x.mrn === '10000002'); assert.ok(a.np === 2 && a.cc && a.ccDone && a.prevDone);
const b = s.list.find(x => x.mrn === '10000003'); assert.ok(b.np === 1 && !b.cc && !b.prevDone);
ctx.hdGo({ tab: b.tab, t: b.t, r: b.r, key: b.key }); assert.strictEqual(ctx.hdHere().mrn, '10000003', '游標移到那一列');
/* ---- A+ 建議（黃底行）：掃描、接受、拒絕 ---- */
const curT = mkTable([H, ['6001\n測試庚 60M\n10000007', 'HTN', '', 'F', '', '12/1 Cr1.0', '']]);
tCur.asDocumentTab().getBody().getTables().push(curT);
const cr = curT.rows[1], HL = '#FFF2A8';
cr.cells[3].paras.push(mkPara('F: 900->600(200)', cr.cells[3], HL));
cr.cells[5].paras.push(mkPara('12/2 Cr1.1', cr.cells[5], HL), mkPara('12/2 K3.1', cr.cells[5], HL));
cr.cells[6].paras[0].t = '12/3 拔F'; cr.cells[6].paras[0].bg = HL;
let sg = ctx.hdSugScan();
assert.strictEqual(sg.length, 1, '只有測試庚有黃底行（月份分頁不掃）');
assert.deepStrictEqual(Array.from(sg[0].items, x => x.j + ':' + x.text), ['3:F: 900->600(200)', '5:12/2 Cr1.1', '5:12/2 K3.1', '6:12/3 拔F']);
const it = x => Object.assign({ tab: sg[0].tab, t: sg[0].t, r: sg[0].r, key: sg[0].key }, x);
let rr = ctx.hdSugDo([it(sg[0].items[0]), it(sg[0].items[2])], true);
assert.strictEqual(rr.n, 2); assert.strictEqual(cr.cells[3].paras[1].bg, null, '接受＝去黃底'); assert.strictEqual(cr.cells[3].getText(), 'F\nF: 900->600(200)');
rr = ctx.hdSugDo([it(sg[0].items[1]), it(sg[0].items[3])], false);
assert.strictEqual(rr.n, 2); assert.strictEqual(cr.cells[5].getText(), '12/1 Cr1.0\n12/2 K3.1', '拒絕＝刪掉那一行');
assert.strictEqual(cr.cells[6].getText(), '', '格子只剩這行時清空、不刪段落'); assert.strictEqual(cr.cells[6].paras.length, 1);
assert.strictEqual(ctx.hdSugScan().length, 0, '都確認完了');
cr.cells[5].paras.push(mkPara('12/3 Cr1.2', cr.cells[5], HL)); sg = ctx.hdSugScan();
const stale = it(sg[0].items[0]); cr.cells[5].paras[2].t = '12/3 Cr1.3';
assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.hdSugDo([stale], true))), { n: 0, skip: 1 }, '文件裡改過字就略過');
cr.cells[5].paras.pop();
/* ---- 入院／出院 ---- */
active = tUp; cursorEl = up.rows[3].cells[0].paras[0];  // 測試戊
h = ctx.hdHere(); assert.strictEqual(h.kind, 'up');
const mref = x => ({ tab: x.tab, t: x.t, r: x.r, key: x.key });
assert.throws(() => ctx.hdMove(mref(h), 'dc', { dcd: '2026-11-30' }), /只能從「目前住院中」/);
let mv = ctx.hdMove(mref(h), 'admit', { bed: '6050' });
assert.strictEqual(mv.to, '目前住院中'); assert.strictEqual(up.rows.length, 3, '即將入院少一列');
assert.strictEqual(curT.rows[2].cells[0].getText(), '6050\n測試戊\n10000004', '第一行改成床號');
active = tCur; cursorEl = curT.rows[2].cells[1].paras[0]; h = ctx.hdHere(); assert.strictEqual(h.kind, 'cur'); assert.strictEqual(mv.r, 2);
assert.throws(() => ctx.hdMove(mref(h), 'admit', {}), /只能從「即將入院」/);
assert.throws(() => ctx.hdMove(mref(h), 'dc', { dcd: '2026-12-12' }), /還沒有「2026-12」分頁/, '沒有月份分頁要擋');
assert.strictEqual(curT.rows.length, 3, '擋下來時什麼都不動');
ctx.hdLookup('10000004'); assert.ok(cache.hdDcN);
mv = ctx.hdMove(mref(h), 'dc', { dcd: '2026-11-30', note: 'OPD 1 週' });
assert.strictEqual(mv.to, '2026-11'); assert.strictEqual(curT.rows.length, 2);
const last = m11.rows[m11.rows.length - 1]; assert.strictEqual(last.cells[0].getText(), '6050\n測試戊\n10000004'); assert.ok(last.cells[6].getText().endsWith('出院後：OPD 1 週'));
assert.ok(!cache.hdDcN, '出院後清掉出院名單快取'); assert.strictEqual(ctx.hdLookup('10000004').prev.length, 1, '馬上查得到這次住院');
assert.throws(() => ctx.hdMove({ tab: tCur.getId(), t: 0, r: 1, key: '別人' }, 'dc', { dcd: '2026-11-30' }), /變動/);
/* ---- ⚡ A+ 交班書籤：連線金鑰＋身分 token 換登入憑證，做成書籤網址 ---- */
{
  let sent = null, reply = { ok: true, value: { token: 'TOK123', exp: Date.now() + 12 * 3600e3, me: { name: '測試醫師' } } };
  Object.assign(ctx, { ScriptApp: { getIdentityToken: () => 'IDT' }, UrlFetchApp: { fetch: (u, o) => { sent = { u, b: JSON.parse(o.payload) }; return { getResponseCode: () => 200, getContentText: () => JSON.stringify(reply) }; } } });
  // 其他主治自己裝的交班單（沒有連線金鑰）：用本人的科務入口登入換書籤（bmtok）；第一次輸入登入碼，存在本人的使用者屬性，之後直接產生
  assert.strictEqual(ctx.hdHasKey_(), false);
  { const UPb = {}, calls = [], oldPS = ctx.PropertiesService, oldUF = ctx.UrlFetchApp;
    ctx.PropertiesService = { getUserProperties: () => ({ getProperty: k => UPb[k] || null, setProperties: o => Object.assign(UPb, o), setProperty: (k, v) => { UPb[k] = v; }, deleteProperty: k => { delete UPb[k]; } }) };
    let bad = false;
    ctx.UrlFetchApp = { fetch: (u, o) => { const b = JSON.parse(o.payload); calls.push(b);
      const val = b.action === 'claim' ? (b.code === 'AB12CD34' ? { ok: true, value: { token: 'S1', exp: Date.now() + 30 * 864e5 } } : { ok: false, err: 'code' })
        : b.action === 'bmtok' ? (bad || b.sess !== 'S1' && b.sess !== 'BR1' ? { ok: false, err: 'auth' } : { ok: true, value: { token: 'BM-' + b.sess, exp: Date.now() + 30 * 864e5, me: { name: '測試醫師' } } }) : { ok: true, value: {} };
      return { getResponseCode: () => 200, getContentText: () => JSON.stringify(val) }; } };
    assert.throws(() => ctx.hdAplusBm(), /needcode/, '第一次要登入碼');
    assert.throws(() => ctx.hdAplusBmCode('XXXX'), /登入碼不對/);
    let r = ctx.hdAplusBmCode('ab12cd34'); assert.ok(decodeURIComponent(r.href).includes('"token":"BM-S1"') && r.name === '測試醫師', '登入碼換書籤');
    assert.ok(!calls.some(c => c.key), '不送連線金鑰'); assert.strictEqual(UPb.HD_BM_SESS, 'S1', '登入存在本人的使用者屬性');
    calls.length = 0; r = ctx.hdAplusBm(); assert.ok(decodeURIComponent(r.href).includes('BM-S1') && !calls.some(c => c.action === 'claim'), '之後直接產生');
    UPb.HD_BR_SESS = 'BR1'; UPb.HD_BR_EXP = String(Date.now() + 30 * 864e5); r = ctx.hdAplusBm(); assert.ok(decodeURIComponent(r.href).includes('BM-BR1'), '有開自動同步就用那個登入');
    delete UPb.HD_BR_SESS; bad = true; assert.throws(() => ctx.hdAplusBm(), /needcode/); assert.ok(!UPb.HD_BM_SESS, '登入失效就清掉、重新要登入碼');
    assert.throws(() => ctx.hdAplusBmCode('AB12CD34'), /沒有交班單權限/);
    assert.ok(ctx.hdBmHtml_().includes('hdAplusBmCode') && ctx.hdBmHtml_().includes('needcode'), '對話框會要登入碼');
    const sp = ctx.hdSitesPlain_(); assert.ok(sp.includes('index.html') && sp.includes('hub.html') && !/hdSiteCode|lc=/.test(sp), '沒金鑰的開網站直接連');
    ctx.PropertiesService = oldPS; ctx.UrlFetchApp = oldUF; }
  vm.runInContext("var HD_LINK_KEY='KEY1';", ctx); assert.strictEqual(ctx.hdHasKey_(), true);
  const v = ctx.hdAplusBm();
  assert.ok(/script\.google\.com\/macros\/s\/.+\/exec$/.test(sent.u));
  assert.deepStrictEqual(sent.b, { action: 'hdtok', key: 'KEY1', id_token: 'IDT' });
  assert.ok(v.href.startsWith('javascript:') && v.name === '測試醫師');
  const bsrc = decodeURIComponent(v.href.slice(11)); new Function(bsrc);
  assert.ok(bsrc.includes('window.__hoxTok={"token":"TOK123"') && bsrc.includes("'bookmarklet.js?t='"), '書籤帶登入憑證並載入書籤版');
  const ap = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
  reply = { ok: false, err: 'auth' }; assert.throws(() => ctx.hdAplusBm(), /核可名單/);
  reply = { ok: false, err: 'key' }; assert.throws(() => ctx.hdAplusBm(), /連線金鑰不符/);
  reply = { ok: true, value: { token: 'TOK123', exp: Date.now() + 12 * 3600e3, me: { name: '測試醫師' } } };
  assert.ok(ctx.hdBmHtml_().includes('hdBmClient_') && /hdShowBm/.test(SRC) && /'⚡ A\+ 交班書籤（不用登入）', 'hdShowBm'/.test(SRC), '選單與對話框');
  // 🔗 開網站（已登入）：連線金鑰＋身分 token 換一次性登入碼，網址帶 ?lc=
  reply = { ok: true, value: 'ABCD2345' }; assert.strictEqual(ctx.hdSiteCode(), 'ABCD2345');
  assert.deepStrictEqual(sent.b, { action: 'hdcode', key: 'KEY1', id_token: 'IDT' });
  assert.strictEqual(ctx.hdSiteUrl_('index.html', 'ABCD2345'), 'https://ttimcom-hue.github.io/Uro-OR/index.html?lc=ABCD2345');
  const sh = ctx.hdSitesHtml_(); assert.ok(sh.includes('hdSitesClient_') && sh.includes('.hdSiteCode()') && sh.includes('index.html') && sh.includes('hub.html'), '對話框列出網站、按了才換碼');
  assert.ok(!/lc=[A-Z0-9]{8}/.test(sh), '對話框本身不含登入碼');
  assert.ok(/'🔗 開網站（已登入）：調度板、科務入口…', 'hdShowSites'/.test(SRC) && /id="sites"/.test(SRC) && /'sites'\) call\('hdShowSites'/.test(SRC), '選單與側邊欄都有');
  new Function(ctx.hdSitesClient_.toString());
  reply = { ok: true, value: { token: 'TOK123', exp: Date.now() + 30 * 864e5, me: { name: '測試醫師' } } };
  // 🚫 作廢我的 A+ 書籤 2027-01 拿掉（面板登出就夠）：選單、對話框、院內小工具頁都不再出現
  assert.ok(!/作廢/.test(SRC.replace(/\/\/.*$/mg, '')) && !/hdRevokeBm/.test(SRC) && !/作廢|hoxTokRevoke|bmrevoke'/.test(ap.replace(/\/\*[\s\S]*?\*\//g, '')), '不再有作廢書籤的按鈕');
}
/* ---- 📋 病歷匯出書籤：和科務入口下載頁（aplus.html 的 eprLoaderSrc）同一個載入程式 ---- */
{
  const ap = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8').split('\n');
  const c2 = {}; vm.createContext(c2);
  vm.runInContext(ap.find(x => x.startsWith('const EPR_SRC=')) + ';' + ap.find(x => x.startsWith('const eprLoaderSrc=')) + ';var H="javascript:"+encodeURIComponent(eprLoaderSrc)', c2);
  assert.strictEqual(ctx.hdEprHref_(), c2.H, '交班單的病歷匯出書籤要和下載頁的一樣');
  new Function(decodeURIComponent(ctx.hdEprHref_().slice(11)));
  assert.ok(/'📋 病歷匯出書籤（做新病人交班單）', 'hdShowEpr'/.test(SRC) && /id="eprbm"/.test(SRC) && /call\('hdShowEpr'/.test(SRC), '選單與側邊欄按鈕');
  const oldDA = ctx.DocumentApp, oldHS = ctx.HtmlService;
  let shown = ''; ctx.DocumentApp = { getUi: () => ({ showModelessDialog: (h, t) => { shown = h.html + '|' + t; } }) };
  ctx.HtmlService = { createHtmlOutput: h => ({ html: h, setWidth() { return this; }, setHeight() { return this; } }) };
  ctx.hdShowHelp(); assert.ok(shown.includes('使用說明') && shown.includes('🛏 入院') && shown.includes('🟨 A+ 建議'), '使用說明對話框');
  assert.ok(/'❓ 使用說明', 'hdShowHelp'/.test(SRC) && /id="help"/.test(SRC), '選單與側邊欄都有使用說明');
  ctx.hdShowEpr(); assert.ok(shown.includes('📋 匯出病歷') && shown.includes('href="javascript:') && shown.includes('新病人交班單'), '對話框');
  new Function(decodeURIComponent(ctx.hdNoteHref_().slice(11)));
  assert.ok(ctx.hdNoteHref_().includes('note-bookmarklet.js') && /'📝 A\+ 病歷書籤（Progress \/ Discharge note）', 'hdShowNote'/.test(SRC) && /id="notebm"/.test(SRC) && /call\('hdShowNote'/.test(SRC), 'A+ 病歷書籤選單與按鈕');
  { const c3 = {}; vm.createContext(c3);   // 科務入口院內小工具頁（aplus.html）的 📝 A+ 病歷書籤要和交班單選單的一樣
    vm.runInContext(ap.find(x => x.startsWith('const HOX_SRC=')) + ';' + ap.find(x => x.startsWith('const noteLoaderSrc=')) + ';var H="javascript:"+encodeURIComponent(noteLoaderSrc)', c3);
    assert.strictEqual(ctx.hdNoteHref_(), c3.H, '交班單的 A+ 病歷書籤要和院內小工具頁的一樣'); }
  ctx.hdShowNote(); assert.ok(shown.includes('📝 A+ 病歷') && shown.includes('Progress note') && shown.includes('Discharge note'), 'A+ 病歷對話框');
  ctx.DocumentApp = oldDA; ctx.HtmlService = oldHS;   // 後面的測試還要用原本的假文件
}
/* ---- 側邊欄 HTML 可以產生 ---- */
const html = ctx.hdHtml_(); assert.ok(html.includes('hdClient_') && html.includes('🔍 掃描'));
console.log('交班單小幫手伺服器測試：全部通過');

/* ---- 側邊欄畫面（有 playwright 才跑）：假的 google.script.run 接到上面的伺服器函式 ---- */
const UP = {}; ctx.PropertiesService = { getUserProperties: () => ({ getProperty: k => UP[k] || null, setProperty: (k, v) => { UP[k] = v; } }) };
assert.throws(() => ctx.hdSetIuser('x'), /格式/); assert.strictEqual(ctx.hdIuser(), '');
let pw; try { pw = require('playwright'); } catch (e) { console.log('（沒有 playwright，略過畫面測試）'); process.exit(0); }
(async () => {
  cursorEl = null;  // 一開始沒點任何列：顯示三步驟教學
  const br = await pw.chromium.launch(), pg = await br.newPage(), errs = [];
  pg.on('pageerror', e => errs.push(e.message));
  await pg.exposeFunction('__gas', (fn, args) => { try { return { ok: JSON.parse(JSON.stringify(ctx[fn].apply(null, args)) ?? 'null') }; } catch (e) { return { err: e.message }; } });
  const stub = `<script>(()=>{const mk=(ok,bad)=>new Proxy({},{get:(_,k)=>k==='withSuccessHandler'?f=>mk(f,bad):k==='withFailureHandler'?f=>mk(ok,f):
    (...a)=>window.__gas(k,a).then(r=>r.err?bad&&bad(new Error(r.err)):ok&&ok(r.ok))});window.google={script:{get run(){return mk()}}}})()</script>`;
  await pg.setContent(ctx.hdHtml_().replace('<head>', '<head>' + stub));
  await pg.waitForFunction(() => /點一下病人那一列/.test(document.body.innerText), null, { timeout: 5000 });
  assert.ok(!(await pg.isVisible('#bmk')), '其他工具預設收合');
  active = tCur; cursorEl = curT.rows[1].cells[0].paras[0];  // 測試庚：沒紀錄
  await pg.waitForFunction(() => /沒有以前住院/.test(document.body.innerText), null, { timeout: 5000 });
  active = tUp; cursorEl = up.rows[2].cells[3].paras[0];  // 測試丁：住院一次、沒討論會
  await pg.waitForFunction(() => /找到紀錄：以前住院 1 次/.test(document.body.innerText), null, { timeout: 5000 });
  // 🔗 開病歷：第一次問人事號（存在使用者屬性），之後直接開內建網址
  { const opened = []; await pg.exposeFunction('__open', u => opened.push(u)); await pg.evaluate(() => { window.open = u => { window.__open(u); }; });
    pg.once('dialog', d => d.accept('b99999')); await pg.click('button[data-epr]'); await pg.waitForTimeout(300);
    assert.ok(/^https:\/\/ykmrs2\.chimei\.org\.tw\/EPR\/#\/index\?iuser=B99999&CC=Z0THzBXeMBg&ihosp=10&from=3000&ipatient=\d{7,9}$/.test(opened[0] || ''), '開病歷網址: ' + opened[0]);
    assert.strictEqual(UP.EPR_IUSER, 'B99999', '人事號存在使用者屬性');
    await pg.click('button[data-epr]'); await pg.waitForTimeout(200); assert.strictEqual(opened.length, 2, '第二次不再問'); }
  await pg.click('button[data-prev="0"]');
  await pg.waitForFunction(() => /已帶入 1 格/.test(document.body.innerText), null, { timeout: 5000 });
  assert.strictEqual(up.rows[2].cells[2].getText(), 'Stone', '預設帶 PI'); assert.strictEqual(up.rows[2].cells[1].getText(), 'DM', 'PH 已有內容（舊住院 PH 空白）不動');
  await pg.evaluate(() => document.querySelector('details.sec').open = true); await pg.click('#scan'); await pg.waitForFunction(() => /2 人有紀錄/.test(document.body.innerText), null, { timeout: 5000 });
  await pg.click('button[data-go="0"]'); await pg.waitForFunction(() => /癌症討論會/.test(document.getElementById('res').innerText), null, { timeout: 5000 });
  cr.cells[2].paras[0].t = '# 測試診斷'; cr.cells[2].paras[0].bg = HL; cr.cells[6].paras.push(mkPara('12/4 MBD', cr.cells[6], HL));
  await pg.click('button[data-sgr]'); await pg.waitForFunction(() => /A\+ 建議待確認：1 位、2 行/.test(document.body.innerText), null, { timeout: 5000 });
  await pg.click('button[data-sgi="0|0"][data-ok="1"]'); await pg.waitForFunction(() => /已接受 1 行/.test(document.body.innerText), null, { timeout: 5000 });
  assert.strictEqual(cr.cells[2].paras[0].bg, null);
  await pg.waitForFunction(() => /1 位、1 行/.test(document.body.innerText), null, { timeout: 5000 });
  await pg.click('button[data-sgi="0|0"][data-ok="0"]'); await pg.waitForFunction(() => /沒有待確認的 A\+ 建議/.test(document.body.innerText), null, { timeout: 5000 });
  assert.ok(!cr.cells[6].getText().includes('MBD'), '拒絕的行刪掉了');
  // 側邊欄入院：游標在即將入院的測試乙 → 填床號 → 入院
  pg.on('dialog', d => d.accept());
  active = tUp; cursorEl = up.rows[1].cells[0].paras[0];
  await pg.waitForFunction(() => /測試乙/.test(document.getElementById('here').innerText) && document.getElementById('mvbed'), null, { timeout: 5000 });   // 等側邊欄換到這一列，不能填到上一列的格子
  await pg.fill('#mvbed', '7001');
  // 打床號途中側邊欄重畫同一列（按 ↻ 重新讀取）：床號要留著
  await pg.evaluate(() => { document.getElementById('mvbed').dataset.old = '1'; document.getElementById('rl').click(); });
  await pg.waitForFunction(() => { const e = document.getElementById('mvbed'); return e && !e.dataset.old; }, null, { timeout: 5000 });
  assert.strictEqual(await pg.inputValue('#mvbed'), '7001', '重畫後床號要留著');
  await pg.click('button[data-mv="admit"]');
  await pg.waitForFunction(() => /已搬到「目前住院中」/.test(document.body.innerText), null, { timeout: 5000 });
  assert.ok(curT.rows.some(r => r.cells[0].getText().startsWith('7001\n測試乙')), '側邊欄入院成功');
  active = tCur; cursorEl = curT.rows[curT.rows.length - 1].cells[0].paras[0];
  await pg.waitForFunction(() => /7001/.test(document.getElementById('here').innerText) && document.getElementById('mvdcd'), null, { timeout: 5000 });
  await pg.fill('#mvdcd', '2026-10-15'); await pg.click('button[data-mv="dc"]');
  await pg.waitForFunction(() => /已搬到「2026-10」/.test(document.body.innerText), null, { timeout: 5000 });
  assert.ok(m10.rows.some(r => r.cells[0].getText().startsWith('7001')), '側邊欄出院成功');
  // ⚡ A+ 交班書籤對話框：產生後有可以拖的書籤（href 是 javascript: 書籤網址）
  const pb = await br.newPage(); pb.on('pageerror', e => errs.push(e.message));
  await pb.exposeFunction('__gas', (fn, args) => { try { return { ok: JSON.parse(JSON.stringify(ctx[fn].apply(null, args)) ?? 'null') }; } catch (e) { return { err: e.message }; } });
  await pb.setContent(ctx.hdBmHtml_().replace('<head>', '<head>' + stub));
  await pb.waitForSelector('#bm', { timeout: 5000 });
  assert.ok((await pb.getAttribute('#bm', 'href')).startsWith('javascript:'), '書籤可以拖');
  assert.ok(/拖到 Chrome 書籤列/.test(await pb.innerText('body')) && /測試醫師/.test(await pb.innerText('body')));
  await pb.click('#cp'); assert.ok((await pb.inputValue('#ta')).startsWith('javascript:'), '複製書籤網址');
  assert.deepStrictEqual(errs, []); await br.close(); console.log('交班單小幫手側邊欄測試：全部通過');
})().catch(e => { console.error(e); process.exit(1); });
