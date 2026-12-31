// 癌症追蹤表「自動紀錄」：舊的指令碼屬性 ccA_<病歷號> 搬進隱藏分頁、讀寫正確（假資料）
// 執行：node test/cancer-auto-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');

function fakeSheet(name) {
  const cells = {};   // 'r,c' → 值
  const sh = {
    name, hidden: false, writes: 0,
    getName: () => name,
    getLastRow: () => Object.keys(cells).reduce((m, k) => Math.max(m, +k.split(',')[0]), 0),
    getRange: (r, c, nr = 1, nc = 1) => ({
      getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cells[(r + i) + ',' + (c + j)] ?? '')),
      setValues: v => { sh.writes++; v.forEach((row, i) => row.forEach((x, j) => { cells[(r + i) + ',' + (c + j)] = x; })); },
      setValue: x => { sh.writes++; cells[r + ',' + c] = x; },
    }),
    setFrozenRows: () => {}, hideSheet: () => { sh.hidden = true; },
    cells,
  };
  return sh;
}

function env(props) {
  const sheets = {};
  const ss = {
    getSheetByName: n => sheets[n] || null,
    insertSheet: n => (sheets[n] = fakeSheet(n)),
  };
  const P = {
    getProperties: () => Object.assign({}, props),
    getProperty: k => (k in props ? props[k] : null),
    setProperty: (k, v) => { props[k] = String(v); },
    deleteProperty: k => { delete props[k]; },
  };
  const ctx = {
    console, CANCER_ID: 'fake-cancer-id', sheets, props,
    SpreadsheetApp: { openById: () => ss },
    PropertiesService: { getScriptProperties: () => P },
  };
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'cancer', 'CancerSheet.gs'), 'utf8'), ctx);
  return ctx;
}

let n = 0;
function t(name, f) { f(); n++; console.log('✓', name); }

t('舊屬性搬進隱藏分頁並刪掉', () => {
  const c = env({ ccA_0001234: '{"c4":"aa"}', ccA_7654321: '{"c6":"bb"}', OTHER: 'keep' });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(c.csAutoGet_('0001234'))), { c4: 'aa' });
  const sh = c.sheets['自動紀錄'];
  assert.ok(sh && sh.hidden, '分頁要建立並隱藏');
  assert.strictEqual(sh.getLastRow(), 3);
  assert.strictEqual(sh.cells['2,1'], "'0001234", '病歷號存文字，保留前導 0');
  assert.deepStrictEqual(Object.keys(c.props), ['OTHER'], '只刪 ccA_ 開頭的屬性');
});

t('寫入：新病人加一列、舊病人改原列、內容相同不寫', () => {
  const c = env({ ccA_0001234: '{"c4":"aa"}' });
  c.csAutoSet_('0001234', { c4: 'aa' });
  const sh = c.sheets['自動紀錄'], w = sh.writes;
  c.csAutoSet_('0001234', { c4: 'aa' });
  assert.strictEqual(sh.writes, w, '相同內容不寫入');
  c.csAutoSet_('0001234', { c4: 'cc' });
  c.csAutoSet_('0009999', { c5: 'dd' });
  assert.strictEqual(sh.getLastRow(), 3);
  assert.strictEqual(sh.cells['2,2'], '{"c4":"cc"}');
  assert.strictEqual(sh.cells['3,1'], "'0009999");
  assert.strictEqual(c.csAutoGet_('0009999').c5, 'dd');
});

t('下次執行從分頁讀回，舊屬性已在分頁的以分頁為準', () => {
  const c1 = env({});
  c1.csAutoSet_('0001234', { c4: 'new' });
  const sh = c1.sheets['自動紀錄'];
  const c2 = env({ ccA_0001234: '{"c4":"old"}' });
  c2.sheets['自動紀錄'] = sh;
  assert.strictEqual(c2.csAutoGet_('0001234').c4, 'new');
  assert.deepStrictEqual(Object.keys(c2.props), []);
  assert.strictEqual(c2.csAutoGet_('nobody').c4, undefined);
});

t('收案關鍵字：MR fusion 切片不收，舊預設自動換新，自己改過的不動', () => {
  const c = env({});
  const kw = vm.runInContext('CS_KEYWORDS', c), cand = vm.runInContext('CS.CAND', c);
  const re = new RegExp(kw.replace(/^\(\?i\)/, ''), 'i');
  assert.ok(!re.test('TRUS-Biopsy+MR FUSION(備6房超音波機)'), 'fusion 切片不收');
  ['DaVinci RARP', 'Lap. radical nephrectomy', 'Open radical cystectomy', 'Lap RNU', 'Lap adrenalectomy'].forEach(p => assert.ok(re.test(p), p));
  let v = kw + '|fusion';
  c.sheets[cand] = { getRange: () => ({ getValue: () => v, setValue: x => { v = x; } }) };
  assert.strictEqual(c.csKwFix_({ getSheetByName: n => c.sheets[n] }), true);
  assert.strictEqual(v, kw);
  v = '(?i)davinci|custom';
  assert.strictEqual(c.csKwFix_({ getSheetByName: n => c.sheets[n] }), false);
  assert.strictEqual(v, '(?i)davinci|custom');
});

console.log(`\n全部通過（${n} 項）`);
