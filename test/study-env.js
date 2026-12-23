// 讀書系統測試用的假 Apps Script 環境（假的試算表、登入、快取）：test/study-test.js 與瀏覽器測試共用。只用假資料。
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const root = path.join(__dirname, '..');
const plain = x => JSON.parse(JSON.stringify(x));
// ---------- 假的 Apps Script 環境 ----------
function fakeSheet(name) {
  const data = [];
  const sh = {
    name, data,
    getLastRow: () => data.length,
    getRange: (r, c, nr, nc) => {
      nr = nr || 1; nc = nc || 1;
      const rg = {
        getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => { const row = data[r - 1 + i] || []; return row[c - 1 + j] == null ? '' : row[c - 1 + j]; })),
        setValues: v => { assert.strictEqual(v.length, nr, name + ' setValues 列數'); v.forEach((row, i) => { assert.strictEqual(row.length, nc, name + ' setValues 欄數'); const d = data[r - 1 + i] = data[r - 1 + i] || []; row.forEach((x, j) => { d[c - 1 + j] = x; }); }); return rg; },
        setFontWeight: () => rg, insertCheckboxes: () => rg,
        clearContent: () => { for (let i = 0; i < nr; i++) for (let j = 0; j < nc; j++) if (data[r - 1 + i]) data[r - 1 + i][c - 1 + j] = ''; return rg; }
      };
      return rg;
    },
    appendRow: row => { data.push(row.slice()); },
    deleteRow: r => { data.splice(r - 1, 1); },
    setFrozenRows: () => {}
  };
  return sh;
}
function makeEnv(opt) {
  opt = opt || {};
  const sheets = {};
  const props = Object.assign({ STUDY_SHEET_ID: 'sheet1' }, opt.props || {});
  const cache = {};
  const ss = { getId: () => 'sheet1', getName: () => '題庫', getSheetByName: x => sheets[x] || null, insertSheet: x => (sheets[x] = fakeSheet(x)) };
  let today = opt.today || '2026-12-03';
  const ctx = {
    console,
    Logger: { log: () => {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { props[k] = String(v); }, deleteProperty: k => { delete props[k]; } }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    SpreadsheetApp: { openById: id => { assert.strictEqual(id, 'sheet1'); return ss; } },
    Utilities: { formatDate: (d, tz, f) => (f === 'yyyy-MM-dd' ? today : today + ' 08:00:00') },
    // Code.gs 的登入函式（簡化）
    sessEmail_: s => ({ me: 'r3@example.com', other: 'r1@example.com', guest: 'x@gmail.com' }[s] || ''),
    approved_: e => /@example\.com$/.test(e), admin_: () => false,
    em_: e => String(e || '').trim().toLowerCase(),
    emails_: s => String(s || '').split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(x => /@/.test(x))
  };
  vm.createContext(ctx);
  if (opt && opt.img) vm.runInContext(fs.readFileSync(path.join(root, 'StudyImg.gs'), 'utf8'), ctx, { filename: 'StudyImg.gs' });  // 內建影像題（預設不載入，其他測試從空的影像題庫開始）
  vm.runInContext(fs.readFileSync(path.join(root, 'Study.gs'), 'utf8') + '\nthis.STUDY_TABS=STUDY_TABS;this.STUDY_CAMPBELL=STUDY_CAMPBELL;this.STUDY_BOX_DAYS=STUDY_BOX_DAYS;this.STUDY_CATS=STUDY_CATS;', ctx, { filename: 'Study.gs' });
  ctx.setToday = d => { today = d; };
  ctx.sheets = sheets;
  ctx.props = props;
  ctx.api = (sess, action, body) => plain(ctx.studyApi_(Object.assign({ sess, action: 'study.' + action }, body || {})));
  return ctx;
}
module.exports = { makeEnv, fakeSheet };
