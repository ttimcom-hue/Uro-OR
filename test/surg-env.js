// 外科讀書測試用的假 Apps Script 環境（假的試算表、登入、快取）：test/surg-test.js 與 test/surg-page-test.js 共用。只用假資料。
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const { fakeSheet } = require('./study-env.js');
const plain = x => JSON.parse(JSON.stringify(x));
function makeEnv(opt) {
  opt = opt || {};
  const sheets = {}, cache = {};
  const props = Object.assign({ SURG_SHEET_ID: 'surg1' }, opt.props || {});
  const ss = { getId: () => 'surg1', getSheetByName: x => sheets[x] || null, insertSheet: x => (sheets[x] = fakeSheet(x)) };
  let today = '2026-12-15', uid = 0;
  const ctx = {
    console,
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null) }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
    LockService: { getScriptLock: () => ({ waitLock: () => {}, releaseLock: () => {} }) },
    SpreadsheetApp: { openById: id => { assert.strictEqual(id, 'surg1'); return ss; } },
    Utilities: { formatDate: (d, tz, f) => (f === 'yyyy-MM-dd' ? today : today + ' 08:00:00'), getUuid: () => String(++uid).padStart(8, '0') + '-0000-4000-8000-000000000000' },
    sessEmail_: s => ({ me: 'r3@example.com', other: 'r1@example.com', boss: 'vs@example.com', guest: 'x@gmail.com', friend: 'f@gmail.com' }[s] || ''),
    approved_: e => /@example\.com$/.test(e), admin_: e => e === 'vs@example.com',
    em_: e => String(e || '').trim().toLowerCase(),
    emails_: s => String(s || '').split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(x => /@/.test(x))
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'Surg.gs'), 'utf8') + '\nthis.SURG_EXAMS=SURG_EXAMS;', ctx, { filename: 'Surg.gs' });
  ctx.setToday = d => { today = d; };
  ctx.sheets = sheets;
  ctx.api = (sess, action, body) => plain(ctx.surgApi_(Object.assign({ sess, action: 'surg.' + action }, body || {})));
  return ctx;
}
module.exports = { makeEnv, plain };
