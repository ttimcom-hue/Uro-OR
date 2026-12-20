// 📚 院內 AI 筆記（hai-notes.js、hai-bookmarklet.js 的「📚 筆記」）：只用假資料、假代號、假的課程筆記 API，不連真的院內 AI。
// 執行：node test/hai-notes-test.js
//   pdf.js 部分要 pdfjs-dist（npm i --no-save pdfjs-dist@4.10.38，或環境變數 PDFJS_DIR 指到 pdfjs-dist 資料夾）；瀏覽器部分要 playwright。沒有就略過。
const path = require('path'), fs = require('fs'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const N = require(path.join(ROOT, 'hai-notes.js'));
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
const b64 = o => Buffer.from(JSON.stringify(o)).toString('base64');
const URL_OK = 'https://script.google.com/macros/s/AKfyTEST_abc-123/exec';
const CODE = 'HAN1:' + b64({ u: URL_OK, k: 'k'.repeat(64) });

// 只有兩種字型（Times-Roman、Times-Bold）的小 PDF：pages＝[[{ text, y, x, bold }]]
function mkPdf(pages) {
  const objs = []; const add = s => { objs.push(s); return objs.length; };
  const fR = add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Roman >>');
  const fB = add('<< /Type /Font /Subtype /Type1 /BaseFont /Times-Bold >>');
  const conts = pages.map(lines => { const c = lines.map(l => `BT /${l.bold ? 'FB' : 'FR'} 12 Tf ${l.x || 72} ${l.y} Td (${l.text}) Tj ET`).join('\n'); return add(`<< /Length ${c.length} >>\nstream\n${c}\nendstream`); });
  const pid = objs.length + pages.length + 1;
  const kids = conts.map(c => add(`<< /Type /Page /Parent ${pid} 0 R /MediaBox [0 0 612 792] /Resources << /Font << /FR ${fR} 0 R /FB ${fB} 0 R >> >> /Contents ${c} 0 R >>`));
  add(`<< /Type /Pages /Kids [${kids.map(k => k + ' 0 R').join(' ')}] /Count ${kids.length} >>`);
  const cat = add(`<< /Type /Catalog /Pages ${pid} 0 R >>`);
  let out = '%PDF-1.4\n'; const offs = [];
  objs.forEach((o, i) => { offs.push(out.length); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const x = out.length;
  out += `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n` + offs.map(o => String(o).padStart(10, '0') + ' 00000 n \n').join('');
  out += `trailer\n<< /Size ${objs.length + 1} /Root ${cat} 0 R >>\nstartxref\n${x}\n%%EOF`;
  return Buffer.from(out, 'latin1');
}
const PDF = mkPdf([
  [{ text: 'Hematuria evaluation', y: 700 }, { text: 'Gross hematuria needs CTU.', y: 680, bold: true }, { text: 'and cystoscopy', y: 680, x: 260 }],
  [{ text: 'Imaging of renal mass', y: 700 }],
  [{ text: 'Laboratory tests', y: 700 }, { text: 'Urinalysis', y: 680, bold: true }]
]);

// 假的課程筆記 API（hai_next／hai_pdf／hai_put），和 notes/Book.gs 的 haiNotesApi_ 同樣的回傳格式
function fakeServer(opt) {
  opt = opt || {};
  const S = { puts: [], calls: [], tasks: [
    { n: 0, t: 'History', f: 1, e: 1, done: false },
    { n: 1, t: 'Imaging', f: 2, e: 2, done: !!opt.firstDone },
    { n: 2, t: 'Laboratory', f: 3, e: 3, done: false }
  ] };
  S.tasks.forEach(t => { t.prompt = t.done ? '' : `筆記規則…Task ${t.n + 1}，PDF 第 ${t.f}–${t.e} 頁\n【原文】\n{{TEXT}}`; });
  S.handle = body => {
    const b = JSON.parse(body);
    S.calls.push(b.op);
    if (b.key !== 'k'.repeat(64)) return { ok: false, err: '連線碼不對或已更換' };
    if (b.op === 'hai_next') return opt.none ? { ok: true, value: { none: true, msg: '目前沒有等院內 AI 的章節。' } }
      : { ok: true, value: { id: 'J1_0', file: 'Chapter (12).pdf', title: 'Ch 12 : Evaluation', kind: 'textbook', size: PDF.length, max: opt.max || 20000, tasks: JSON.parse(JSON.stringify(S.tasks)) } };
    if (b.id !== 'J1_0') return { ok: false, err: '這一章已經不在等院內 AI' };
    if (b.op === 'hai_pdf') { const len = 300; return { ok: true, value: { size: PDF.length, b64: b.off >= PDF.length ? '' : PDF.slice(b.off, b.off + len).toString('base64') } }; }
    if (b.op === 'hai_put') { S.puts.push({ n: b.n, parts: b.parts }); S.tasks[b.n].done = true; return { ok: true, value: { ok: true, left: S.tasks.filter(t => !t.done).length } }; }
    return { ok: false, err: '未知的操作' };
  };
  S.fetch = async (u, init) => { assert.strictEqual(u, URL_OK); assert.strictEqual(init.credentials, 'omit'); const r = S.handle(init.body); return { ok: true, status: 200, text: async () => JSON.stringify(r) }; };
  return S;
}

(async () => {
  // ---------- 連線碼 ----------
  const c = N.parseCode(CODE);
  ok(c.u === URL_OK && c.k === 'k'.repeat(64), '讀連線碼');
  ok(N.parseCode('  ' + CODE + '\n').u === URL_OK, '前後空白沒關係');
  assert.throws(() => N.parseCode('HAI1:xxx'), /HAN1/); n++;
  assert.throws(() => N.parseCode('HAN1:不是base64'), /看不懂|網址/); n++;
  ['https://evil.com/macros/s/x/exec', 'http://script.google.com/macros/s/x/exec', 'https://script.google.com.evil.com/macros/s/x/exec', 'https://script.google.com/macros/s/x/exec?next=evil']
    .forEach(u => assert.throws(() => N.parseCode('HAN1:' + b64({ u: u, k: 'k' })), /網址/, u));
  n++;
  assert.throws(() => N.parseCode('HAN1:' + b64({ u: URL_OK })), /網址/); n++;

  // ---------- 每頁文字、粗體 ----------
  const pt = N.pageText([{ str: 'Hematuria', y: 700 }, { str: '', eol: true, y: 700 }, { str: 'Gross', y: 680, bold: true }, { str: ' ', y: 680, bold: true }, { str: 'hematuria.', y: 680, bold: true }, { str: ' ', y: 680 }, { str: 'and CT', y: 680 }, { str: 'Bold', y: 660, bold: true }, { str: ' ', y: 660 }, { str: 'again', y: 660, bold: true }]);
  ok(pt === 'Hematuria\n**Gross hematuria.** and CT\n**Bold again**', '換行、粗體合成一段：' + JSON.stringify(pt));
  ok(N.isBoldFont('ABCDEF+MinionPro-Bold') && N.isBoldFont('Arial-BoldMT') && N.isBoldFont('Helvetica-Black') && !N.isBoldFont('Times-Roman') && !N.isBoldFont('Arial-ItalicMT'), '粗體字型名稱');

  // ---------- 切段、prompt ----------
  const pages = ['甲'.repeat(3000), '乙'.repeat(3000), '丙'.repeat(9000), ''];
  const one = N.chunks(pages, 1, 2, 20000);
  ok(one.length === 1 && one[0].startsWith('【第 1 頁】') && one[0].includes('【第 2 頁】'), '沒超過就一段，每頁有頁碼標記');
  const many = N.chunks(pages, 1, 4, 4000);
  ok(many.length >= 4 && many.every(p => p.length <= 4000) && many.some(p => p.startsWith('【第 3 頁（續）】')) && many[many.length - 1].includes('（這頁沒有文字）'), '超過就分段，單頁太長依字數切：' + many.map(p => p.length));
  ok(many.join('').replace(/【[^】]*】\n|\n/g, '').replace('（這頁沒有文字）', '').length === 15000, '分段不漏字');
  ok(N.prompt('規則\n{{TEXT}}\n結尾', 'ABC', 1, 1) === '規則\nABC\n結尾', 'prompt 換入原文');
  ok(/分成 2 次.*第 2 部分/.test(N.prompt('{{TEXT}}', 'x', 2, 2)), '分段時告訴院內 AI 是第幾部分');
  ok(N.prompt('{{TEXT}}', 'a$&b', 1, 1) === 'a$&b', '原文裡的 $ 不會被當成取代符號');

  // ---------- 整章流程（假伺服器、假院內 AI、已取好的頁面文字） ----------
  {
    const S = fakeServer({ firstDone: true }), asked = [], logs = [];
    const r = await N.run({ conn: c, fetch: S.fetch, pages: ['**Gross hematuria** needs CTU', 'Imaging', 'Urinalysis'], log: m => logs.push(m),
      ask: async q => { asked.push(q); return '{"blocks":[{"t":"p","x":"答' + asked.length + '"}]}'; } });
    ok(r.sent === 2 && r.failed === 0 && r.title === 'Ch 12 : Evaluation', '送回兩段（已完成的那段不重做）');
    ok(asked.length === 2 && asked[0].includes('【第 1 頁】\n**Gross hematuria** needs CTU') && !asked[0].includes('{{TEXT}}') && asked[1].includes('【第 3 頁】'), '每段只送那幾頁文字');
    ok(S.puts.map(p => p.n).join() === '0,2' && S.puts[0].parts[0].includes('答1'), '回答送回對的 Task');
    ok(!S.calls.includes('hai_pdf'), '已經有頁面文字就不下載 PDF');
  }
  {
    // 原文太長分幾次問；第一次失敗會再問；一直失敗就標失敗、繼續下一段
    const S = fakeServer({ max: 2000 });
    let k = 0;
    const r = await N.run({ conn: c, fetch: S.fetch, pages: ['甲'.repeat(3500), '乙', '丙'],
      ask: async q => { k++; if (k === 1) throw new Error('院內 AI 太久沒回應'); if (q.includes('【第 2 頁】')) throw new Error('院內 AI 回應錯誤 HTTP 500'); return '答' + k; } });
    const p0 = S.puts.find(p => p.n === 0);
    ok(p0 && p0.parts.length === 2, '第 1 頁太長分兩次問，兩個回答一起送回：' + JSON.stringify(S.puts));
    ok(r.failed === 1 && r.sent === 2 && !S.puts.some(p => p.n === 1), '一直失敗的那段不送，之後再領會重試');
  }
  {
    const S = fakeServer(); let stop = false;
    const r = await N.run({ conn: c, fetch: S.fetch, pages: ['a', 'b', 'c'], stopped: () => stop, ask: async () => { stop = true; return '答'; } });
    ok(r.stopped && S.puts.length === 1, '按停止：這一段問完送回就停');
  }
  {
    const S = fakeServer({ none: true });
    const r = await N.run({ conn: c, fetch: S.fetch, ask: async () => '' });
    ok(r.none && /沒有等院內 AI/.test(r.msg), '沒有要做的章節');
    await assert.rejects(N.run({ conn: { u: URL_OK, k: 'wrong' }, fetch: S.fetch, ask: async () => '' }), /連線碼不對/); n++;
  }

  // ---------- pdf.js：真的從 PDF 取字、判斷粗體 ----------
  let lib = null, pdfjsDir = '';
  for (const d of [process.env.PDFJS_DIR, path.join(ROOT, 'node_modules/pdfjs-dist')].filter(Boolean)) {
    if (fs.existsSync(path.join(d, 'legacy/build/pdf.mjs'))) { pdfjsDir = d; break; }
  }
  if (pdfjsDir) {
    lib = await import(path.join(pdfjsDir, 'legacy/build/pdf.mjs'));
    const warn = console.log; console.log = () => {};
    let pp;
    try { pp = await N.pdfPages(lib, new Uint8Array(PDF)); } finally { console.log = warn; }
    ok(pp.length === 3 && pp[0] === 'Hematuria evaluation\n**Gross hematuria needs CTU.** and cystoscopy' && pp[2] === 'Laboratory tests\n**Urinalysis**', 'pdf.js 取字、原文粗體標 **：' + JSON.stringify(pp));
    // 整章：從假伺服器分段下載 PDF（300 bytes 一段）
    const S = fakeServer(), asked = [];
    if (typeof atob === 'undefined') global.atob = s => Buffer.from(s, 'base64').toString('latin1');
    console.log = () => {};
    let r;
    try { r = await N.run({ conn: c, fetch: S.fetch, lib: lib, ask: async q => { asked.push(q); return '答'; } }); } finally { console.log = warn; }
    ok(r.sent === 3 && S.calls.filter(x => x === 'hai_pdf').length >= Math.ceil(PDF.length / 300) && asked[0].includes('**Gross hematuria needs CTU.**'), '分段下載 PDF、取字後逐段問');
  } else console.log('（略過 pdf.js：沒有 pdfjs-dist）');

  // ---------- 瀏覽器：書籤「📚 筆記」整套 ----------
  let pw = null;
  try { pw = require('playwright'); } catch (e) {}
  if (!pw || !pdfjsDir) { console.log('（略過瀏覽器測試：' + (!pw ? '沒有 playwright' : '沒有 pdfjs-dist') + '）'); console.log('✔ hai-notes-test ' + n + ' 項通過'); return; }
  const b = await pw.chromium.launch();
  const p = await b.newPage(), errs = [], hai = [];
  p.on('pageerror', e => errs.push(e.message));
  const S = fakeServer();
  await p.route('https://intraportal.chimei.org.tw/**', r => {
    const u = r.request().url();
    if (/Controller\.ashx/.test(u)) {
      const j = JSON.parse(r.request().postData()); hai.push(j);
      const q = j.obj.user_ques;
      const ans = q === '22' ? '22' : JSON.stringify({ blocks: [{ t: 'p', x: '院內 AI 筆記：' + (q.match(/【第 (\d+) 頁】/) || [])[1] }] });
      return r.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify([{ vectors: [{ Summary: ans }] }]) });
    }
    r.fulfill({ status: 200, contentType: 'text/html', body: '<!DOCTYPE html><meta charset="utf-8"><body><button id="ask">問</button><script>document.getElementById("ask").onclick=function(){var x=new XMLHttpRequest();x.open("POST","Controller.ashx");x.setRequestHeader("Content-Type","application/json; charset=utf-8");x.send(JSON.stringify({imode:"User-Prompt",obj:{sn:"",ihospital:"10",idept:"0000",iuser:"X00000",iposition:"R",user_ques:"22",txts:[]},other:"special"}))}</script></body>' });
  });
  await p.route('https://hai-test.local/**', r => r.fulfill({ status: 200, contentType: 'application/javascript', body: fs.readFileSync(path.join(ROOT, new URL(r.request().url()).pathname.slice(1)), 'utf8') }));
  await p.route('https://cdn.jsdelivr.net/npm/pdfjs-dist@*/legacy/build/*', r => r.fulfill({ status: 200, contentType: 'text/javascript', headers: { 'access-control-allow-origin': '*' }, body: fs.readFileSync(path.join(pdfjsDir, 'legacy/build', path.basename(new URL(r.request().url()).pathname)), 'utf8') }));
  await p.route('https://script.google.com/**', r => {
    const req = r.request();
    if (req.method() === 'OPTIONS') return r.abort();   // 不能有 preflight：要用 text/plain 的簡單請求
    r.fulfill({ status: 200, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(S.handle(req.postData())) });
  });
  await p.goto('https://intraportal.chimei.org.tw/aoaigenir/index.aspx');
  await p.evaluate(async src => { window.__haiBase = 'https://hai-test.local/'; (0, eval)(src); await new Promise(r => setTimeout(r, 300)); }, fs.readFileSync(path.join(ROOT, 'hai-bookmarklet.js'), 'utf8'));
  const sh = s => p.locator('#hai-root').locator(s);
  await p.click('#ask'); await p.waitForTimeout(200);
  await sh('[data-a=mode][data-m=notes]').click();
  await p.waitForFunction(() => /第一次用/.test(document.getElementById('hai-root').shadowRoot.textContent) && /連線碼/.test(document.getElementById('hai-root').shadowRoot.textContent));
  ok(await sh('[data-a=ngo]').isDisabled(), '還沒貼連線碼不能開始');
  await sh('textarea[data-f=ncode]').fill('HAN1:' + b64({ u: 'https://evil.com/x', k: 'k' }));
  await sh('[data-a=nsave]').click();
  ok(/網址不對/.test(await sh('.p').innerText()), '別的網址的連線碼不收');
  await sh('textarea[data-f=ncode]').fill(CODE);
  await sh('[data-a=nsave]').click();
  ok(/已設定連線碼/.test(await sh('.p').innerText()) && await p.evaluate(() => !!sessionStorage.getItem('hai:notes') && !localStorage.getItem('hai:notes')), '連線碼預設只存在這個分頁');
  await sh('[data-a=ngo]').click();
  await p.waitForFunction(() => /送回 3 段/.test(document.getElementById('hai-root').shadowRoot.textContent), null, { timeout: 20000 });
  const qs = hai.slice(1).map(j => j.obj.user_ques);
  ok(qs.length === 3 && qs.every(q => q.includes('筆記規則') && !q.includes('{{TEXT}}')) && qs[0].includes('**Gross hematuria needs CTU.**') && hai.slice(1).every(j => j.obj.iuser === 'X00000'), '在院內 AI 網頁裡用 pdf.js 取字、用使用者自己的代號逐段問');
  ok(S.puts.length === 3 && S.puts.map(x => x.parts[0]).join('|').includes('院內 AI 筆記：3'), '回答送回課程筆記');
  ok((await sh('.c').innerText()).split('✔').length - 1 === 3, '每段打勾');
  ok(!errs.length, '書籤沒有錯誤：' + errs.join('; '));
  await b.close();
  console.log('✔ hai-notes-test ' + n + ' 項通過');
})().catch(e => { console.error(e); process.exit(1); });
