// 測試 A+ 交班小幫手（aplus-ext/core.js）的文字處理，以及 Code.gs 的 hoAppendOnly_。全部是假資料。
// 用法：node test/aplus-ext-test.js
const fs = require('fs'), path = require('path'), vm = require('vm'), assert = require('assert');
const H = require('../aplus-ext/core.js');

// 病歷號、標籤
const row = ['5099A\n王小明 70M\n00001234', 'HTN, DM', '# R\'t ureter stone', 'F', '11/28 R\'t URS', '11/28 W9.1 Hb12.0 Cr1.10', '12/1 06:00 lab'];
assert.strictEqual(H.mrnOf(row[0]), '00001234');
assert.strictEqual(H.mrnOf('5099A 王小明'), '');
assert.strictEqual(H.labelOf(row[0]), '5099A 王小明 70M');

// 問題：去掉原本 prompt 最後的「以下是病患的原始文字資料」，附上交班單目前內容
const q = H.question('你是住院醫師。\n- 以下是病患的原始文字資料： [請在此貼上 HIS 病歷、檢驗與醫囑文字]', row, new Date(2026, 11, 1));
assert.ok(!/請在此貼上/.test(q));
assert.ok(q.startsWith('你是住院醫師。'));
assert.ok(q.includes('今天是 12/1'));
assert.ok(q.includes('[Exam, lab]\n11/28 W9.1 Hb12.0 Cr1.10'));
assert.ok(!q.includes('00001234'), '問題不需要再帶病歷號（A+ 頁面自己有）');
assert.ok(H.question('', row).startsWith('你是泌尿外科住院醫師'), '沒設定時用預設 prompt');

// 解析 A+ 回覆：各種標題寫法、「無」略過、代碼區塊
const reply = [
  '```',
  '【Past history】',
  '無',
  '【Present illness】',
  '# R\'t ureter stone',
  '[Drain]',
  'F: 1200->900(300)',
  '**Treatment**',
  '- 11/29 Cefuroxime D2',
  'Exam, lab: 11/30 W7.2 Hb11.8 Cr0.95',
  '11/30 Urine culture: E. coli',
  '【Plan】',
  '12/2 拔F',
  '12/1 06:00 lab',
  '```'
].join('\n');
const p = H.parse(reply);
assert.deepStrictEqual(p[1], []);
assert.deepStrictEqual(p[2], ['# R\'t ureter stone']);
assert.deepStrictEqual(p[3], ['F: 1200->900(300)']);
assert.deepStrictEqual(p[4], ['11/29 Cefuroxime D2']);
assert.deepStrictEqual(p[5], ['11/30 W7.2 Hb11.8 Cr0.95', '11/30 Urine culture: E. coli']);
assert.deepStrictEqual(p[6], ['12/2 拔F', '12/1 06:00 lab']);
assert.deepStrictEqual(H.parse('沒有欄位標題的回覆'), {});

// 比對：交班單已經有的（忽略空白、全形）不再加
const m = H.merge('11/28 W9.1 Hb12.0 Cr1.10', ['11/28  W9.1 Hb12.0 Cr1.10', '11/30 W7.2', '11/30 W7.2', '１２/１ Ｋ4.0']);
assert.deepStrictEqual(m.add, ['11/30 W7.2', '１２/１ Ｋ4.0']);
assert.strictEqual(m.next, '11/28 W9.1 Hb12.0 Cr1.10\n11/30 W7.2\n１２/１ Ｋ4.0');
assert.strictEqual(H.merge('', ['a']).next, 'a');
assert.strictEqual(H.merge('a\n', []).next, 'a\n', '沒有新內容就原樣');
assert.strictEqual(H.merge('a\n\n', ['b']).next, 'a\nb');

// 建議：只列有新內容的欄位
const s = H.suggest(row, reply);
assert.deepStrictEqual(s.cols.map(c => c.j), [3, 4, 5, 6]);
assert.deepStrictEqual(s.cols.find(c => c.j === 6).add, ['12/2 拔F']);

// 寫回：只動勾選的欄位，第 0 欄不動
const next = H.apply(row, { 3: 'F: 1200->900(300)', 6: '12/2 拔F\n12/1 06:00 lab', 0: '不該寫入' });
assert.strictEqual(next[0], row[0]);
assert.strictEqual(next[3], 'F\nF: 1200->900(300)');
assert.strictEqual(next[6], '12/1 06:00 lab\n12/2 拔F');
assert.strictEqual(next[5], row[5]);
assert.strictEqual(next.length, 7);

// Code.gs：只是加新行時改用 appendParagraph（保留原本格式）
const gs = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const src = gs.split('\n').find(l => l.startsWith('function hoAppendOnly_('));
assert.ok(src, '找不到 hoAppendOnly_');
const ctx = {}; vm.createContext(ctx); vm.runInContext(src + '\nthis.f=hoAppendOnly_;', ctx);
assert.deepStrictEqual(Array.from(ctx.f('a\nb', 'a\nb\nc\nd')), ['c', 'd']);
assert.strictEqual(ctx.f('', 'c'), null);
assert.strictEqual(ctx.f('a\n', 'a\n\nc'), null, '舊文字最後有空行就整格改');
assert.strictEqual(ctx.f('ab', 'a\nc'), null);
assert.strictEqual(ctx.f('a', 'ab'), null);

// manifest 指到的檔案都存在
const man = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'manifest.json'), 'utf8'));
[man.background.service_worker, ...man.content_scripts.flatMap(c => c.js), ...Object.values(man.icons)].forEach(f =>
  assert.ok(fs.existsSync(path.join(__dirname, '..', 'aplus-ext', f)), 'manifest 缺檔：' + f));

// 定時：時間解析與下一次時間
assert.deepStrictEqual(H.parseTimes('6:30, 13:00，0630 25:00 abc 7.05'), ['06:30', '07:05', '13:00']);
assert.deepStrictEqual(H.parseTimes(''), []);
assert.strictEqual(new Date(H.nextAt('06:30', new Date(2026, 11, 1, 7, 0))).getDate(), 2, '過了就是明天');
assert.strictEqual(new Date(H.nextAt('06:30', new Date(2026, 11, 1, 5, 0))).getHours(), 6);

// 自動更新：update.ps1 只能有 ASCII（Windows PowerShell 5.1）、.bat 要 CRLF；額外檔案都存在，下載頁 ZIP 也有包
const EXT = path.join(__dirname, '..', 'aplus-ext');
const ps1 = fs.readFileSync(path.join(EXT, 'update.ps1'), 'utf8');
assert.ok(!/[^\x00-\x7F]/.test(ps1), 'update.ps1 只能有 ASCII');
assert.ok(/\r\n/.test(fs.readFileSync(path.join(EXT, 'install-auto-update.bat'), 'latin1')), '.bat 要 CRLF');
// Windows 7 只有 PowerShell 2.0：不能用 3.0 以後才有的指令
const ps1code = ps1.split('\n').filter(l => !/^\s*#/.test(l)).join('\n');
for (const bad of ['Invoke-WebRequest', 'Invoke-RestMethod', 'ConvertFrom-Json', '-Raw', '$PSScriptRoot']) assert.ok(!ps1code.includes(bad), 'update.ps1 不能用 ' + bad);
{ // update.ps1 用正規式從 manifest 抓檔名，要抓到 manifest 用到的每個檔
  const mt = fs.readFileSync(path.join(EXT, 'manifest.json'), 'utf8');
  const got = new Set([...mt.matchAll(/"([A-Za-z0-9_.-]+\.(js|png))"/g)].map(m => m[1]));
  const need = [man.background.service_worker, ...man.content_scripts.flatMap(c => c.js), ...Object.values(man.icons)];
  need.forEach(f => assert.ok(got.has(f), 'update.ps1 抓不到 ' + f));
  got.forEach(f => assert.ok(fs.existsSync(path.join(EXT, f)), 'update.ps1 會下載不存在的檔 ' + f));
}
const extras = (ps1.match(/\$extras = @\(([^)]*)\)/) || [])[1].match(/'([^']+)'/g).map(x => decodeURIComponent(x.slice(1, -1)));
assert.deepStrictEqual(extras, ['安裝說明.md', 'update.ps1', 'install-auto-update.bat']);
const ahtml = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
extras.forEach(f => { assert.ok(fs.existsSync(path.join(EXT, f)), '缺檔：' + f); assert.ok(ahtml.includes("'" + f + "'"), '下載頁 ZIP 沒包：' + f); });

// aplus.html 的 ZIP 產生器（一鍵下載外掛）：CRC32 標準值、ZIP 結構
const ah = fs.readFileSync(path.join(__dirname, '..', 'aplus.html'), 'utf8');
// 舊版 Chrome（≤110）沒有 world:'MAIN'：page.js 在外掛環境要改插 <script>，在頁面環境照常跑
{
  const psrc = fs.readFileSync(path.join(__dirname, '..', 'aplus-ext', 'page.js'), 'utf8');
  const mk = (withChrome) => {
    const added = [];
    const el = { appendChild: n => added.push(n) };
    const win = { addEventListener() {}, postMessage() {} };
    const ctx = { window: win, added, setTimeout, URL: { createObjectURL: () => 'blob:x' }, Blob: function () {}, Worker: function () { this.postMessage = () => {}; },
      document: { head: el, documentElement: el, getElementById: () => null, createElement: t => ({ tag: t }), querySelector: () => null, addEventListener() {} } };
    if (withChrome) ctx.chrome = { runtime: { id: 'abc', getURL: f => 'chrome-extension://abc/' + f } };
    ctx.window = Object.assign(win, ctx); vm.createContext(ctx); vm.runInContext(psrc, ctx);
    return ctx;
  };
  const iso = mk(true);
  assert.strictEqual(iso.added.length, 1, '外掛環境要插一個 <script>');
  assert.strictEqual(iso.added[0].src, 'chrome-extension://abc/page.js');
  assert.ok(!iso.window.__hoxPage, '外掛環境不該自己跑');
  const main = mk(false);
  assert.strictEqual(main.added.length, 0);
  assert.strictEqual(main.window.__hoxPage, 1, '頁面環境照常跑');
  const war = (man.web_accessible_resources || []).flatMap(w => w.resources);
  assert.ok(war.includes('page.js'), 'page.js 要列在 web_accessible_resources');
}
const zsrc = ah.slice(ah.indexOf('/* ==ZIP=='), ah.indexOf('/* ==/ZIP== */'));
assert.ok(zsrc.length > 500, '找不到 ZIP 區段');
const zctx = { TextEncoder, Blob, Uint8Array, Uint32Array, DataView, ArrayBuffer, Date }; vm.createContext(zctx);
vm.runInContext(zsrc + '\nthis.ZIP=ZIP;', zctx);
assert.strictEqual(zctx.ZIP.crc(new TextEncoder().encode('123456789')), 0xCBF43926);
(async () => {
  const buf = Buffer.from(await zctx.ZIP.build([{ name: 'aplus-ext/a.txt', data: new TextEncoder().encode('hi') }, { name: 'aplus-ext/安裝說明.md', data: new TextEncoder().encode('說明') }]).arrayBuffer());
  assert.strictEqual(buf.readUInt32LE(0), 0x04034b50);
  const e = buf.length - 22;
  assert.strictEqual(buf.readUInt32LE(e), 0x06054b50);
  assert.strictEqual(buf.readUInt16LE(e + 10), 2);
  assert.strictEqual(buf.readUInt32LE(buf.readUInt32LE(e + 16)), 0x02014b50, '中央目錄位置正確');
  assert.ok(buf.includes(Buffer.from('aplus-ext/安裝說明.md')), 'UTF-8 檔名');
  console.log('aplus-ext 測試通過');
})().catch(e => { console.error(e); process.exit(1); });
