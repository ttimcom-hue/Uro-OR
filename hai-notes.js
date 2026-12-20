/* 📚 院內 AI 筆記（院內 AI 書籤「📚 筆記」用；window.HAI_NOTES，node 可測：node test/hai-notes-test.js）
   課程筆記 Apps Script 開了「🏥 院內 AI 模式」時，PDF 逐段整理改由院內 AI 做（說明在 notes/開發說明.md「院內 AI 模式」）：
   1. 連線碼 HAN1:（科務入口「📝 筆記」控制台複製）＝課程筆記 Apps Script 的網址＋金鑰；只接受 script.google.com 的網址。
   2. hai_next 領目前等院內 AI 的章節（每個 Task 的頁碼與 prompt）→ hai_pdf 分段下載 PDF → pdf.js 取出每頁文字，原文粗體標成 **…**。
   3. 每個還沒做的 Task：把那幾頁文字換進 prompt 的 {{TEXT}}（超過 max 字分成幾次問）→ 院內 AI → hai_put 送回（排程每 10 分鐘寫進 Notion）。
   教科書內容只在這個分頁的記憶體、只送到院內 AI 與課程筆記 Apps Script，不存在這台電腦。 */
(function (root) {
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/legacy/build/';
  const KEY = 'hai:notes';

  // ---------- 連線碼 ----------
  function parseCode(code) {
    const s = String(code || '').trim();
    if (!/^HAN1:/.test(s)) throw new Error('不是院內 AI 連線碼（要 HAN1: 開頭，在科務入口「📝 筆記」控制台按「📋 院內 AI 連線碼」複製）');
    let j;
    try { j = JSON.parse(typeof atob === 'function' ? decodeURIComponent(escape(atob(s.slice(5)))) : Buffer.from(s.slice(5), 'base64').toString('utf8')); }
    catch (e) { throw new Error('連線碼看不懂，請重新複製'); }
    if (!j || !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(String(j.u || '')) || !j.k) throw new Error('連線碼的網址不對（只接受課程筆記的 Apps Script 網址）');
    return { u: j.u, k: String(j.k) };
  }
  function load() {
    try { const s = sessionStorage.getItem(KEY) || localStorage.getItem(KEY); return s ? parseCode(s) : null; } catch (e) { return null; }
  }
  function save(code, remember) {
    try { clear(); (remember ? localStorage : sessionStorage).setItem(KEY, String(code).trim()); } catch (e) {}
  }
  function clear() { try { localStorage.removeItem(KEY); sessionStorage.removeItem(KEY); } catch (e) {} }
  const remembered = () => { try { return !!localStorage.getItem(KEY); } catch (e) { return false; } };

  // ---------- 呼叫課程筆記 Apps Script（text/plain，不帶 cookie） ----------
  async function api(conn, op, body, fetchFn) {
    const f = fetchFn || root.fetch.bind(root);
    let r, txt;
    try {
      r = await f(conn.u, { method: 'POST', credentials: 'omit', redirect: 'follow', body: JSON.stringify(Object.assign({ op: op, key: conn.k }, body || {})) });
      txt = await r.text();
    } catch (e) { throw new Error('連不到課程筆記（' + (e.message || e) + '）：院內電腦要能開 script.google.com'); }
    let j;
    try { j = JSON.parse(txt); } catch (e) { throw new Error('課程筆記回傳的不是 JSON（HTTP ' + (r && r.status) + '）'); }
    if (!j.ok) throw new Error(j.err || '課程筆記回傳錯誤');
    return j.value;
  }

  // ---------- PDF → 每頁文字 ----------
  const isBoldFont = name => /bold|black|heavy|semibold|demi/i.test(String(name || ''));

  // items：[{ str, eol, y, bold }] → 一頁文字；換行看 hasEOL 或 y 座標改變，連續的粗體合成一段 **…**
  function pageText(items) {
    const lines = [];
    let line = [], lastY = null;
    const flush = () => { lines.push(line); line = []; };
    (items || []).forEach(it => {
      if (lastY != null && it.y != null && Math.abs(it.y - lastY) > 2 && line.length) flush();
      if (it.str) line.push({ s: it.str, b: !!it.bold && /\S/.test(it.str) });
      if (it.y != null && it.str) lastY = it.y;
      if (it.eol) flush();
    });
    if (line.length) flush();
    return lines.map(l => {
      let out = '', open = false;
      l.forEach((x, i) => {
        if (x.b && !open) { out += '**'; open = true; }
        // 粗體中間的空白不關掉；遇到非粗體的字才關
        if (!x.b && open && /\S/.test(x.s)) { out = out.replace(/\s+$/, ''); out += '** '; open = false; }
        out += x.s;
        if (i === l.length - 1 && open) { out = out.replace(/\s+$/, '') + '**'; open = false; }
      });
      return out.replace(/\*\*(\s*)\*\*/g, '$1').replace(/[ \t]+/g, ' ').trim();
    }).filter(Boolean).join('\n');
  }

  let pdfjsP = null;
  function loadPdfjs(src) {
    if (root.pdfjsLib && root.pdfjsLib.getDocument) return Promise.resolve(root.pdfjsLib);
    const base = src || PDFJS;
    return pdfjsP || (pdfjsP = import(base + 'pdf.min.mjs').then(m => {
      const lib = m && m.getDocument ? m : (m && m.default) || root.pdfjsLib;
      lib.GlobalWorkerOptions.workerSrc = base + 'pdf.worker.min.mjs';
      return lib;
    }).catch(e => { pdfjsP = null; throw new Error('PDF 讀取元件載入失敗（' + (e.message || e) + '）'); }));
  }

  // bytes → ['第 1 頁文字', …]；progress(i, n)
  async function pdfPages(lib, bytes, progress) {
    const doc = await lib.getDocument({ data: bytes, disableFontFace: true, isEvalSupported: false }).promise;
    const out = [];
    for (let i = 1; i <= doc.numPages; i++) {
      const p = await doc.getPage(i);
      const tc = await p.getTextContent();
      let fonts = {};
      try {
        await p.getOperatorList();   // 讓字型載入，才查得到字型名稱（判斷粗體）
        tc.items.forEach(it => { if (it.fontName && !(it.fontName in fonts)) { try { fonts[it.fontName] = isBoldFont(p.commonObjs.get(it.fontName).name); } catch (e) { fonts[it.fontName] = false; } } });
      } catch (e) { fonts = {}; }
      out.push(pageText(tc.items.map(it => ({ str: it.str, eol: it.hasEOL, y: it.transform ? it.transform[5] : null, bold: !!fonts[it.fontName] }))));
      if (p.cleanup) p.cleanup();
      if (progress) progress(i, doc.numPages);
    }
    try { doc.destroy(); } catch (e) {}
    return out;
  }

  // ---------- 切段、組 prompt ----------
  // 第 f–e 頁 → 一段或幾段文字（每段 ≤ max 字，盡量整頁切；單頁太長再依字數切）
  function chunks(pages, f, e, max) {
    max = Math.max(2000, +max || 20000);
    const parts = [];
    let cur = '';
    for (let p = f; p <= e; p++) {
      const body = String(pages[p - 1] || '').trim();
      const txt = '【第 ' + p + ' 頁】\n' + (body || '（這頁沒有文字）');
      if (txt.length > max) {
        if (cur) { parts.push(cur); cur = ''; }
        const cont = '【第 ' + p + ' 頁（續）】\n', step = max - cont.length;
        parts.push(txt.slice(0, max));
        for (let i = max; i < txt.length; i += step) parts.push(cont + txt.slice(i, i + step));
        continue;
      }
      if (cur && cur.length + txt.length + 2 > max) { parts.push(cur); cur = ''; }
      cur += (cur ? '\n\n' : '') + txt;
    }
    if (cur) parts.push(cur);
    return parts;
  }
  function prompt(tpl, text, k, m) {
    const head = m > 1 ? '（原文太長，分成 ' + m + ' 次給你，這是第 ' + k + ' 部分：只整理這部分的內容；h1 照樣寫。）\n' : '';
    return String(tpl).split('{{TEXT}}').join(head + text);
  }

  // ---------- 整章流程 ----------
  // opt：{ conn, ask(q)→答案, fetch, lib（pdf.js，測試用）, pages（已取好的每頁文字，測試用）, max, stopped()→bool, log(msg), onJob(job), onTask(n, 'ask'|'done'|'err', info) }
  // 回傳 { none, msg } 或 { title, sent, failed, total }
  async function run(opt) {
    const log = opt.log || (() => {});
    const stopped = opt.stopped || (() => false);
    const job = await api(opt.conn, 'hai_next', {}, opt.fetch);
    if (job.none) return { none: true, msg: job.msg || '目前沒有等院內 AI 的章節。' };
    if (opt.onJob) opt.onJob(job);
    const todo = job.tasks.filter(t => !t.done);
    const res = { title: job.title, file: job.file, total: job.tasks.length, sent: 0, failed: 0, tasks: job.tasks };
    if (!todo.length) { log('「' + job.title + '」的段落都送回了，等筆記系統寫進 Notion。'); return res; }
    let pages = opt.pages;
    if (!pages) {
      log('下載 PDF「' + job.file + '」…');
      const buf = new Uint8Array(job.size);
      let off = 0;
      while (off < job.size) {
        if (stopped()) return Object.assign(res, { stopped: true });
        const c = await api(opt.conn, 'hai_pdf', { id: job.id, off: off }, opt.fetch);
        if (!c.b64) break;
        const bin = atob(c.b64);
        for (let i = 0; i < bin.length; i++) buf[off + i] = bin.charCodeAt(i);
        off += bin.length;
        log('下載 PDF ' + Math.round(off / job.size * 100) + '%…');
      }
      const lib = opt.lib || await loadPdfjs(opt.pdfjsSrc);
      pages = await pdfPages(lib, buf, (i, n) => log('讀取 PDF 文字 ' + i + '／' + n + ' 頁…'));
      if (!pages.some(p => p.trim())) throw new Error('這份 PDF 取不出文字（可能是掃描檔），請按科務入口的「✨ 改回 Gemini」');
    }
    const max = Math.max(2000, +opt.max || +job.max || 20000);
    for (const t of todo) {
      if (stopped()) { res.stopped = true; break; }
      const parts = chunks(pages, t.f, t.e, max);
      const answers = [];
      let err = '';
      for (let k = 0; k < parts.length && !err; k++) {
        if (stopped()) break;
        if (opt.onTask) opt.onTask(t.n, 'ask', { k: k + 1, m: parts.length });
        log('Task ' + (t.n + 1) + '／' + job.tasks.length + '「' + t.t + '」' + (parts.length > 1 ? '第 ' + (k + 1) + '／' + parts.length + ' 部分' : '') + '：問院內 AI…');
        // 失敗或空白回覆再問一次
        let a = '', last = '';
        for (let tryN = 0; tryN < 2 && !a && !stopped(); tryN++) {
          try { a = String(await opt.ask(prompt(t.prompt, parts[k], k + 1, parts.length)) || '').trim(); if (!a) last = '院內 AI 回覆是空的'; }
          catch (e) { last = e.message || String(e); }
        }
        if (a) answers.push(a); else if (!stopped()) err = last;
      }
      if (stopped() && answers.length < parts.length) { res.stopped = true; break; }
      if (err || !answers.length) {
        res.failed++;
        if (opt.onTask) opt.onTask(t.n, 'err', { err: err || '沒有回覆' });
        log('Task ' + (t.n + 1) + ' 失敗：' + (err || '沒有回覆') + '（之後按「領取並開始」會再試）');
        continue;
      }
      const put = await api(opt.conn, 'hai_put', { id: job.id, n: t.n, parts: answers }, opt.fetch);
      res.sent++;
      t.done = true;
      if (opt.onTask) opt.onTask(t.n, 'done', { left: put.left });
    }
    return res;
  }

  const HAI_NOTES = { PDFJS, KEY, parseCode, load, save, clear, remembered, api, isBoldFont, pageText, loadPdfjs, pdfPages, chunks, prompt, run };
  if (typeof module !== 'undefined' && module.exports) module.exports = HAI_NOTES;
  root.HAI_NOTES = HAI_NOTES;
})(typeof window !== 'undefined' ? window : globalThis);
