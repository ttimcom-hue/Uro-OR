// 測試每日備份（Code.gs 的 dailyBackup／backupInfo_）：第一次建立備份試算表、同一天不重複、超過 30 天的分頁刪掉、
// 預設的空白分頁刪掉、只有管理員看得到備份狀態。全部假資料、不連網。
// 用法：node test/backup-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const props = {}, cache = {};
// 假的試算表
function mkSS(id, names) {
  const ss = { id, sheets: [], active: null,
    getId: () => id,
    getSheets: () => ss.sheets.slice(),
    getSheetByName: n => ss.sheets.find(s => s.name === n) || null,
    insertSheet: n => { const s = mkSheet(n); ss.sheets.push(s); return s; },
    deleteSheet: s => { ss.sheets = ss.sheets.filter(x => x !== s); },
    setActiveSheet: s => { ss.active = s; },
    moveActiveSheet: i => { ss.sheets = ss.sheets.filter(x => x !== ss.active); ss.sheets.splice(i - 1, 0, ss.active); } };
  (names || []).forEach(n => ss.insertSheet(n));
  return ss;
}
function mkSheet(n, rows) { const s = { name: n, rows: rows || [], getName: () => s.name, setName: v => { s.name = v; },
  copyTo: dst => { const c = mkSheet('Copy of ' + s.name, JSON.parse(JSON.stringify(s.rows))); dst.sheets.push(c); return c; } }; return s; }
const main = mkSS('MAIN', []);
main.sheets.push(mkSheet('data', [['days/2026-12-01', '{"cases":[]}']]));
const files = { MAIN: main };let created = 0;
let now = new Date('2026-12-10T08:00:00+08:00').getTime();
const ctx = {
  console, JSON, Date: class extends Date { constructor(...a) { if (a.length) super(...a); else super(now); } static now() { return now; } },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] || null, setProperty: (k, v) => { props[k] = v; }, deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props) }) },
  CacheService: { getScriptCache: () => ({ get: k => cache[k] || null, put: (k, v) => { cache[k] = v; }, remove: k => { delete cache[k]; } }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
  ContentService: { createTextOutput: t => ({ t, setMimeType() { return this; } }), MimeType: { JSON: 'json' } },
  SpreadsheetApp: { getActiveSpreadsheet: () => main, openById: id => { if (!files[id]) throw new Error('not found'); return files[id]; },
    create: n => { created++; const id = 'B' + created; files[id] = mkSS(id, ['工作表1']); files[id].title = n; return files[id]; } },
  Utilities: { formatDate: (d, tz, f) => new Date(d.getTime() + 8 * 36e5).toISOString().slice(0, 10),
    getUuid: () => String(Math.random()),
    computeDigest: (a, s) => Array.from(require('crypto').createHash('sha256').update(String(s)).digest()).map(b => b > 127 ? b - 256 : b),
    DigestAlgorithm: { SHA_256: 1 }, base64EncodeWebSafe: s => Buffer.from(Array.isArray(s) ? s.map(b => b & 255) : String(s)).toString('base64url') }
};
vm.createContext(ctx);
const src = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
vm.runInContext(src + `
shareList_=()=>({all:['admin@example.com','r1@example.com'],admins:['admin@example.com']});
this.T={dailyBackup,doGet,sessNew_};`, ctx);
const T = ctx.T;

// 第一次：建立備份試算表，分頁＝今天，空白預設分頁刪掉
assert.strictEqual(T.dailyBackup(), '已備份 2026-12-10');
const B = files[props.BACKUP_SS];
assert.ok(B && created === 1);
assert.deepStrictEqual(B.getSheets().map(s => s.name), ['2026-12-10']);
assert.deepStrictEqual(B.getSheets()[0].rows, [['days/2026-12-01', '{"cases":[]}']]);
// 同一天再跑：不重複
assert.strictEqual(T.dailyBackup(), '今天已備份');
assert.strictEqual(B.getSheets().length, 1);
// 往後 35 天每天跑：只留最近 30 天，新的在最前面，同一份試算表
for (let i = 1; i <= 35; i++) { now += 864e5; T.dailyBackup(); }
const names = B.getSheets().map(s => s.name);
assert.strictEqual(created, 1, '不重建試算表');
assert.strictEqual(names[0], '2027-01-14');
assert.ok(names.length <= 31 && names.every(n => n >= '2026-12-15'), names.join(','));
// 備份試算表被刪掉：自動重建
delete files[props.BACKUP_SS];now += 864e5;T.dailyBackup();
assert.strictEqual(created, 2);
// 備份狀態：只有管理員
const get = p => JSON.parse(T.doGet({ parameter: p }).t);
assert.strictEqual(get({ action: 'backup', sess: T.sessNew_('r1@example.com').token }).err, 'admin');
const v = get({ action: 'backup', sess: T.sessNew_('admin@example.com').token }).value;
assert.ok(v.last === now && /spreadsheets\/d\/B2/.test(v.url) && v.days === 30, JSON.stringify(v));
console.log('每日備份測試通過');
