// 排班上傳檔案（roster-file.js）：讀 xlsx（共用字串、合併儲存格）、外科部 ICU 缺、年度 run 表。假資料。用法：node test/roster-file-test.js
const assert = require('assert'), fs = require('fs'), vm = require('vm'), zlib = require('zlib'), RF = require('../roster-file.js');
const h = fs.readFileSync(__dirname + '/../roster.html', 'utf8'), c = {}; vm.createContext(c); vm.runInContext(h.slice(h.indexOf('/* ==ENGINE=='), h.indexOf('/* ==/ENGINE== */')) + '\nthis.RE=RE', c);
const J = x => JSON.parse(JSON.stringify(x)), U = ['4BI', '3BI前', '3BI後', '3BI全'], G = r => J(RF.gaps(r, U, '2027-01', c.RE.parseGaps, 31).days), id = s => ({ 測甲: 'a', 測乙: 'b' })[s] || null;
function zip(files) { const L = [], C = []; let off = 0; for (const [n, t] of Object.entries(files)) { const N = Buffer.from(n), d = zlib.deflateRawSync(Buffer.from(t)), a = Buffer.alloc(30), b = Buffer.alloc(46); a.writeUInt32LE(0x04034b50, 0); a.writeUInt16LE(8, 8); a.writeUInt32LE(d.length, 18); a.writeUInt16LE(N.length, 26); b.writeUInt32LE(0x02014b50, 0); b.writeUInt16LE(8, 10); b.writeUInt32LE(d.length, 20); b.writeUInt16LE(N.length, 28); b.writeUInt32LE(off, 42); L.push(a, N, d); C.push(b, N); off += 30 + N.length + d.length } const cd = Buffer.concat(C), e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(Object.keys(files).length, 10); e.writeUInt32LE(off, 16); return Buffer.concat([...L, cd, e]) }
(async () => {
  const z = zip({ 'xl/workbook.xml': '<sheets><sheet name="1月" sheetId="1" r:id="rId1"/></sheets>', 'xl/_rels/workbook.xml.rels': '<Relationship Id="rId1" Target="worksheets/sheet1.xml"/>', 'xl/sharedStrings.xml': '<sst><si><t>測甲</t></si><si><r><t>泌</t></r><r><t>尿</t></r></si></sst>', 'xl/worksheets/sheet1.xml': '<row r="1"><c r="A1"/><c r="B1"><v>46388</v></c><c r="C1" t="inlineStr"><is><t>2月</t></is></c><c r="D1" t="str"><v>3月</v></c></row><row r="2"><c r="A2" t="s"><v>0</v></c><c r="B2" t="s"><v>1</v></c><c r="D2" t="str"><v>GS</v></c></row><mergeCells><mergeCell ref="B2:C2"/></mergeCells>' });
  const X = await RF.xlsx(z); assert.strictEqual(X[0].name, '1月'); assert.deepStrictEqual(X[0].rows[1], ['測甲', '泌尿', '泌尿', 'GS']);
  assert.deepStrictEqual(J(RF.run(X[0].rows, id, 2026).run), { a: { '2027-01': 1, '2027-02': 1, '2027-03': 0 } });
  // ICU 缺：一單位一欄
  assert.deepStrictEqual(G([['日期', '4BI', '3BI前'], ['1/1(五)', 'GS', '泌尿'], ['46389', 'GU', ''], ['2027/2/3', 'GU', '']]), { 1: ['3BI前'], 2: ['4BI'] });
  assert.deepStrictEqual(G([['', '4BI', '3BI後'], ['3', '缺', ''], ['4', '', 'V']]), { 3: ['4BI'], 4: ['3BI後'] });
  // 一列一筆
  assert.deepStrictEqual(G([['2027/1/5', '4BI', 'GU'], ['2027/1/6', '4BI', 'CVS'], ['1/7', '3BI全', '泌尿科']]), { 5: ['4BI'], 7: ['3BI全'] });
  assert.strictEqual(RF.gapText({ 5: ['4BI'], 12: ['4BI'], 7: ['3BI全'] }, U), '4BI：5、12\n3BI全：7');
  // run 表：一人一欄、文字、跨年
  assert.deepStrictEqual(J(RF.run([['月份', '測甲', '測丙'], ['8月', 'V', 'V'], ['9月', '', 'V'], ['10月', 'V', '']], id, 2026)), { run: { a: { '2026-08': 1, '2026-09': 0, '2026-10': 1 } }, unknown: ['測丙'] });
  const t = J(RF.run(RF.tsv('測甲R2：12-2月\n測乙 2027/3、8\n測丙：1月'), id, 2026)); assert.deepStrictEqual(Object.keys(t.run.a).filter(k => t.run.a[k]), ['2026-12', '2027-01', '2027-02']); assert.deepStrictEqual(Object.keys(t.run.b).filter(k => t.run.b[k]).sort(), ['2026-08', '2027-03']); assert.strictEqual(Object.keys(t.run.a).length, 12); assert.deepStrictEqual(t.unknown, ['測丙']);
  {const L=JSON.parse(JSON.stringify(RF.satOff('@All 下個月的星期六\n\n01/02: 甲乙丙 丁戊己(年休)\n1/9（六）：丁戊己 (年休)、甲乙丙\n01/16:\n統計到12/24，請大家配合協助，謝謝')));
 assert.deepStrictEqual(L,[{m:1,d:2,names:[{n:'甲乙丙',why:''},{n:'丁戊己',why:'年休'}]},{m:1,d:9,names:[{n:'丁戊己',why:'年休'},{n:'甲乙丙',why:''}]},{m:1,d:16,names:[]}],'LINE 週六調查')}
{const nm=n=>({甲乙丙:'a',丁戊己:'b',庚辛:'c'})[n]||null,J=x=>JSON.parse(JSON.stringify(x));
 assert.deepStrictEqual(J(RF.halves('2027 過年班 前段(2/4-2/7)：甲乙丙(R1)、丁戊己\n後段：庚辛、沒這人',nm)),{g:{a:'a',b:'a',c:'b'},unknown:['沒這人']});
 assert.deepStrictEqual(J(RF.halves('甲乙丙 前段\n丁戊己醫師 後段',nm)).g,{a:'a',b:'b'});assert.deepStrictEqual(J(RF.halves('前段\n甲乙丙\n庚辛\n後段\n丁戊己',nm)).g,{a:'a',c:'a',b:'b'});assert.deepStrictEqual(J(RF.halves('前段：甲乙丙 後段：庚辛',nm)).g,{a:'a',c:'b'});
 assert.deepStrictEqual(J(RF.leaves('甲乙丙 年休 3/1-3/14\n12/28~1/10 丁戊己醫師\n庚辛：2027/4/12～25\n沒這人 5/1-5/2\n統計完成',nm,'2026-12-25')),{list:[{id:'a',a:'2027-03-01',b:'2027-03-14'},{id:'b',a:'2026-12-28',b:'2027-01-10'},{id:'c',a:'2027-04-12',b:'2027-04-25'}],unknown:['沒這人']});
 assert.deepStrictEqual(J(RF.leaves('甲乙丙 2027-03-01~2027-03-14\n庚辛 2/31-3/2',nm,'2026-12-25')).list,[{id:'a',a:'2027-03-01',b:'2027-03-14'}])}
console.log('排班上傳檔案測試通過');
})().catch(e => { console.error(e); process.exit(1) });
// 伺服器 rosterDoc_：檔案類型、登入檢查、提示只問指定的月份
{ const g = {}; vm.createContext(g); const s = fs.readFileSync(__dirname + '/../Code.gs', 'utf8'), i = s.indexOf('function rosterDoc_('); vm.runInContext(s.slice(i, s.indexOf('\n/*', i)), g); let q; g.authOn = () => true; g.sessEmail_ = x => x; g.aiKey_ = () => 'x'; g.aiCall_ = c => { q = c; return { lines: ['4BI：3、5\n7'] } };
  assert.throws(() => g.rosterDoc_({ mime: 'image/png', data: 'x' }), /請先登入/); assert.throws(() => g.rosterDoc_({ sess: 1, mime: 'text/html', data: 'x' }), /只能讀/);
  assert.strictEqual(g.rosterDoc_({ sess: 1, kind: 'icu', mime: 'image/png', data: 'x', ym: '2027-01', units: U }).text, '4BI：3、5 7'); assert(/2027-01/.test(q[1].text) && q[0].type === 'image') }
