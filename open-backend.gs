// 刀房調度板：你們醫院自己的資料庫（貼到你們自己的 Google 試算表 → 擴充功能 → Apps Script）
// 部署：右上「部署」→「新增部署作業」→ 網頁應用程式 → 執行身分「我」、誰可以存取「所有人」→ 複製 /exec 結尾的網址，貼回平台。
// 資料存在這份試算表的 data 工作表，平台和其他醫院都看不到。沒有通行碼的人讀不到、也改不了。
const TOKEN = '';   // 通行碼（在平台按「複製程式」會自動填好；同事第一次打開刀房版要輸入一次）
function sh_() { const ss = SpreadsheetApp.getActiveSpreadsheet(); return ss.getSheetByName('data') || ss.insertSheet('data'); }
function row_(s, k) { const n = s.getLastRow(); if (!n) return 0; const v = s.getRange(1, 1, n, 1).getValues(); for (let i = 0; i < n; i++) if (v[i][0] === k) return i + 1; return 0; }
function get_(k) {
  const s = sh_(), r = row_(s, k); if (!r) return null;
  const t = s.getRange(r, 2, 1, Math.max(1, s.getLastColumn() - 1)).getValues()[0].map(x => String(x).replace(/^~/, '')).join('');
  return t ? JSON.parse(t) : null;
}
// 一格最多 5 萬字，長資料分成好幾格；每格前面加 ~，才不會被當成數字或公式
function set_(k, v) {
  const s = sh_(), r = row_(s, k) || s.getLastRow() + 1, t = JSON.stringify(v), c = [k];
  for (let i = 0; i < t.length; i += 45000) c.push('~' + t.slice(i, i + 45000));
  if (s.getMaxColumns() < c.length) s.insertColumnsAfter(s.getMaxColumns(), c.length - s.getMaxColumns());
  while (c.length < s.getLastColumn()) c.push('');
  s.getRange(r, 1, 1, c.length).setValues([c]);
}
function out_(o) { return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON); }
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.action === 'authcfg') return out_({ ok: true, value: { on: false, client: '' } });
  if (TOKEN && p.token !== TOKEN) return out_({ ok: false, err: 'token' });
  if (p.action) return out_({ ok: true, value: null });
  if (p.keys) { const v = {}; String(p.keys).split(',').slice(0, 40).forEach(k => { v[k] = get_(k); }); return out_({ ok: true, value: v }); }
  return out_({ ok: true, value: p.key ? get_(p.key) : null });
}
function doPost(e) {
  const b = JSON.parse(e.postData.contents);
  if (TOKEN && b.token !== TOKEN) return out_({ ok: false, err: 'token' });
  if (b.action && b.action !== 'setMany') return out_({ ok: false, err: '這個版本沒有這個功能' });
  const items = b.action === 'setMany' ? (b.items || []).slice(0, 30) : [{ key: b.key, value: b.value }];
  const L = LockService.getScriptLock(); L.waitLock(20000);
  try { items.forEach(x => { if (x && x.key) set_(String(x.key).slice(0, 100), x.value); }); } finally { L.releaseLock(); }
  return out_({ ok: true, value: items.length });
}
