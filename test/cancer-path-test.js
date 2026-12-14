// A+ 交班小幫手「🎗 加入癌症討論會」：ccApi_ 的 apath（cancer/CancerSheet.gs 的 ccPath_），假的個案追蹤、只用假資料
// 執行：node test/cancer-path-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const cells = {};   // 'r,c' → 值
const trk = {
  getLastRow: () => Object.keys(cells).reduce((m, k) => Math.max(m, +k.replace('f', '').split(',')[0]), 0),   // 公式也算（真的試算表 G、H 預填公式的列會算進 getLastRow）
  getRange: (r, c, nr = 1, nc = 1) => ({
    getValues: () => Array.from({ length: nr }, (_, i) => Array.from({ length: nc }, (_, j) => cells[(r + i) + ',' + (c + j)] ?? '')),
    setValues: v => v.forEach((row, i) => row.forEach((x, j) => { cells[(r + i) + ',' + (c + j)] = x; })),
    setValue: x => { cells[r + ',' + c] = x; },
    getFormula: () => String(cells['f' + r + ',' + c] || ''),
    setFormulas: v => v.forEach((row, i) => row.forEach((x, j) => { cells['f' + (r + i) + ',' + (c + j)] = x; })),
  }),
};
const ctx = { console, Date, SpreadsheetApp: { openById: () => ({ getSheetByName: n => n === '個案追蹤' ? trk : null }) },
  Utilities: { formatDate: (d, tz, f) => f === 'M/d' ? (d.getMonth() + 1) + '/' + d.getDate() : d.toISOString().slice(0, 10) },
  CANCER_ID: 'X', canPHI_: s => s === 'OK', authOn: () => true, sessEmail_: () => 't@example.com', meFor_: () => ({ name: '測試醫師' }) };
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'cancer', 'CancerSheet.gs'), 'utf8') + ';this.api=ccApi_;', ctx);
const api = b => ctx.api(Object.assign({ sess: 'OK', op: 'apath' }, b));
// 表上兩位：一位手術日已過、一位還沒開
const past = new Date(Date.now() - 3 * 864e5), fut = new Date(Date.now() + 5 * 864e5);
[['狀態', '姓名', '病歷號', '手術日期'], ['已討論-待手術', '測試甲', "'10000001", past], ['待討論', '測試乙', '10000002', fut]].forEach((r, i) => r.forEach((x, j) => { cells[(i + 1) + ',' + (j + 1)] = x; }));
cells['3,10'] = 'cT2 on MRI';
assert.throws(() => ctx.api({ sess: 'NO', op: 'apath', mrn: '10000001', path: 'x' }), /auth/, '要有交班單權限');
assert.throws(() => api({ mrn: '123', path: 'x' }), /mrn/);
assert.throws(() => api({ mrn: '10000001', path: ' ' }), /path/);
let r = api({ mrn: '10000001', path: '12/5 RARP: Adenocarcinoma, pT2' });
assert.strictEqual(r.st, 'updated'); assert.strictEqual(r.col, '術後結果 / 病理'); assert.strictEqual(cells['2,12'], '12/5 RARP: Adenocarcinoma, pT2', '開過刀寫 L');
assert.strictEqual(api({ mrn: '10000001', path: '12/5 RARP: Adenocarcinoma, pT2' }).st, 'same', '同一段不重複');
r = api({ mrn: '10000002', path: '12/2 Prostate bx: Adenocarcinoma GS 4+3' });
assert.strictEqual(r.col, '診斷 / 影像分期'); assert.strictEqual(cells['3,10'], 'cT2 on MRI\n12/2 Prostate bx: Adenocarcinoma GS 4+3', '還沒開刀接在 J 後面');
// G、H 預填公式的空列：新病人加在最後一個有資料的列後面
cells['f6,7'] = '=IF(D6="","",...)';
r = api({ mrn: '10000003', name: '測試丙', path: '12/3 Bladder TURBT: HG UC, pT1' });
assert.strictEqual(r.st, 'added');
assert.deepStrictEqual([cells['4,1'], cells['4,2'], cells['4,3'], cells['4,10']], ['待討論', '測試丙', "'10000003", '12/3 Bladder TURBT: HG UC, pT1']);
assert.ok(/^A\+ 病理 \d+\/\d+（測試醫師）$/.test(cells['4,14']), '來源註記：' + cells['4,14']);
assert.ok(cells['f4,7'] && cells['f4,8'], '補 G、H 公式');
assert.strictEqual(api({ mrn: '10000003', path: '12/3 Bladder TURBT: HG UC, pT1' }).st, 'same', '加過就不重複加');
console.log('癌症討論會：A+ 病理加入測試通過');
