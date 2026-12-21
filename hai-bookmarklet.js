/* 🤖 院內 AI 書籤：在奇美院內 AI 網頁（intraportal.chimei.org.tw/aoaigenir）上點一下，右下角出現批次面板。
   為什麼放在院內 AI 頁面上跑：同一個網站呼叫自己的 Controller.ashx 不會被瀏覽器的跨網域規則擋，也自動帶著你的登入。
   流程：
   1. 第一次：在頁面上照常問一題無害的問題（例如「22」），書籤從那次請求抓到「你自己的」身分欄位（iuser 等），只存在這個分頁
      （勾「記在這台電腦」才存到這台電腦的院內 AI 網站）。頁面請求的標頭只放記憶體，不存、不匯出。
   2. 選範本、貼內容（多位病人用一行 === 隔開）→ ▶ 開始，一份一份送給院內 AI，結果一鍵複製。
   3. 「📋 複製設定碼」貼到科務入口院內小工具，讓網站的院內 AI 按鈕也用你的代號；「📋 AHK 設定」貼到 AHK 工具的 config.ini。
   4. 「📊 研究表單」：讀病歷匯出書籤下載的「AI 填表檔」（去識別、只有研究編號），規則欄位程式直接抓、文字欄位一位一位問院內 AI，
      每格附病歷原句，可疑的標黃，輸出研究表單 Excel（核心在 epr/formfill.js，同一個來源）。
      從病歷匯出面板按「🤖 直接送院內 AI 填表」打開的分頁：書籤送 {haiForm:'ready'} 給 opener，收到院內來源（*.chimei.org.tw）傳來的填表檔
      就自動開始（沒設定代號就等使用者問完「22」），填完自動下載 Excel，不用下載上傳檔案。
   5. 病歷匯出「新病人交班單」按「🤖 送院內 AI 整理」：同樣用 opener 傳來 {haiForm:'ho', items:[{no,row,src}]}，一位一位補寫（H.hoEpr），
      再用 H.hoMerge 保留程式抓的姓名、病歷號、排刀和 ⚑ 提醒，「➡ 直接加進交班網站」（見 7.）。
   6. 「📚 筆記」：課程筆記開了「🏥 院內 AI 模式」時，貼上科務入口「📝 筆記」控制台的連線碼，按「領取並開始」：
      領等院內 AI 的教科書／論文／指引章節、下載 PDF 取文字，逐段問院內 AI 再送回課程筆記（核心在 hai-notes.js，同一個來源）。
   7. 不用複製貼上（2026-12-21）：
      - 「🔑 一鍵設定」：幫使用者在院內 AI 網頁的輸入框打「22」並送出，從那次請求記住代號（抓不到再自己問）。
      - 交班單 7 欄的結果按「➡ 直接加進交班網站」：開交班網站（HO_SITE），那頁說 {hoImport:'ready'} 後送 {hoImport:'data', text}（只送給 HO_ORIGIN）。
      - 其他網站（交班網站、癌症討論會、病歷匯出）可以把工作交給這個分頁：opener 送 {haiForm:'batch', tpl, items:[{head,text}], back}，
        設定好就自動跑；back＝true 時跑完把 {haiForm:'result', res} 送回 opener（只送回送來的那個網域，SRC_OK 才收）。
   病人資料只在這個頁面記憶體、只送到院內 AI；關掉分頁就清掉。核心在 hai-core.js（同一個來源 window.__haiBase）。 */
(async function () {
  if (window.__haiBM) { window.__haiBM.show(); return; }
  if (!/(^|\.)chimei\.org\.tw$/i.test(location.hostname)) { alert('請在院內 AI 網頁（intraportal.chimei.org.tw）點這個書籤。'); return; }
  const base = window.__haiBase || 'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/';
  if (!window.HAI || !window.HAI.TEMPLATES) {
    try { const r = await fetch(base + 'hai-core.js?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); (0, eval)(await r.text()); }
    catch (e) { alert('院內 AI 書籤：載入失敗（' + (e.message || e) + '）'); return; }
  }
  const H = window.HAI;
  const HO_ORIGIN = 'https://ttimcom-hue.github.io', HO_SITE = HO_ORIGIN + '/Uro-OR/handoff.html';
  const IN_RE = /^https?:\/\/([a-z0-9-]+\.)*chimei\.org\.tw(:\d+)?$/i;
  const SRC_OK = o => IN_RE.test(o) || o === HO_ORIGIN;      // 可以把工作交給這個分頁的網站（院內、科務入口）
  // 常用範本當成按鈕，其他放「更多」
  const CHIPS = [['handoff7', '📋 交班單 7 欄'], ['soap', '📝 SOAP'], ['discharge', '🏠 出院病摘'], ['report', '🩻 報告重點'], ['cancer', '🎗 癌症摘要'], ['handoff', '🔁 交班摘要']];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  let hdrs = {};                     // 頁面請求的額外標頭（只在記憶體）
  const S = { cfg: H.load(), tpl: 'report', text: '', running: false, stop: false, res: [], msg: '', min: false,
    mode: 'batch', task: null, taskName: '', form: '', fres: {}, fsig: '', fmsg: '', max: 12000, auto: false, ho: null, hoAuto: false,
    nres: null, nmsg: '', nAuto: false, nmax: 0, ntimer: 0,
    parts: null, back: null, bAuto: false, hoSend: null };   // parts：別的網站送來的每一份；back：跑完要送回去的網頁 {w, origin, name}   // 📚 筆記：領到的章節與每段狀態（教科書文字只在記憶體）   // ho：病歷匯出送來的新病人交班單（只在記憶體）   // 研究表單：填表檔與結果只在這個分頁記憶體
  try { S.form = localStorage.getItem('hai:form') || ''; } catch (e) {}
  async function loadForm() {
    if (window.EPR_FORM && window.EPR_FORM.fillPatient) return true;
    try { const r = await fetch(base + 'epr/formfill.js?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); (0, eval)(await r.text()); }
    catch (e) { S.fmsg = '研究表單程式載入失敗（' + (e.message || e) + '）'; return false; }
    if (!S.form) S.form = window.EPR_FORM.DEFAULT_FORM;
    return true;
  }

  async function loadNotes() {
    if (window.HAI_NOTES && window.HAI_NOTES.run) return true;
    try { const r = await fetch(base + 'hai-notes.js?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error(r.status); (0, eval)(await r.text()); }
    catch (e) { S.nmsg = '筆記程式載入失敗（' + (e.message || e) + '）'; return false; }
    return true;
  }

  // ---------- 從頁面自己的請求抓設定 ----------
  function parseBody(b) {
    if (typeof b !== 'string' || b.indexOf('user_ques') < 0) return null;
    try { const j = JSON.parse(b); if (j && j.obj) return { j, fmt: 'json' }; } catch (e) {}
    try {
      const u = new URLSearchParams(b); const o = u.get('obj');
      if (o) return { j: { imode: u.get('imode'), other: u.get('other'), obj: JSON.parse(o) }, fmt: 'form' };
      const n = {}; let any = false; // jQuery 的寫法：obj[iuser]=…&obj[user_ques]=…
      u.forEach((v, k) => { const m = /^obj\[([^\]]+)\]$/.exec(k); if (m) { n[m[1]] = v; any = true; } });
      if (any) return { j: { imode: u.get('imode'), other: u.get('other'), obj: n }, fmt: 'formnested' };
    } catch (e) {}
    return null;
  }
  function grab(url, b, h) {
    if (!/controller\.ashx/i.test(String(url || ''))) return;
    const p = parseBody(b); if (!p) return;
    const obj = typeof p.j.obj === 'string' ? JSON.parse(p.j.obj) : p.j.obj;
    if (!obj || !('user_ques' in obj)) return;
    const o = Object.assign({}, obj); delete o.user_ques;
    const abs = new URL(url, location.href).href;
    if (!H.allowed(abs)) return;
    const ct = Object.keys(h || {}).find(k => k.toLowerCase() === 'content-type');
    hdrs = {}; Object.keys(h || {}).forEach(k => { if (k.toLowerCase() !== 'content-type') hdrs[k] = h[k]; });
    S.cfg = { url: abs, imode: p.j.imode || 'User-Prompt', other: p.j.other == null ? 'special' : p.j.other, fmt: p.fmt, ct: ct ? h[ct] : '', obj: o };
    H.save(S.cfg, H.remembered());
    S.msg = '✔ 抓到你的設定了，可以開始。'; draw();
    tryAuto();
  }
  const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send, XH = XMLHttpRequest.prototype.setRequestHeader;
  XMLHttpRequest.prototype.open = function (m, u) { this.__haiU = u; this.__haiH = {}; return XO.apply(this, arguments); };
  XMLHttpRequest.prototype.setRequestHeader = function (k, v) { try { if (this.__haiH) this.__haiH[k] = v; } catch (e) {} return XH.apply(this, arguments); };
  XMLHttpRequest.prototype.send = function (b) { try { if (!this.__haiMine) grab(this.__haiU, b, this.__haiH); } catch (e) {} return XS.apply(this, arguments); };
  const F0 = window.fetch;
  if (F0) window.fetch = function (u, i) {
    try { if (!(i && i.__haiMine)) { const h = {}; const hh = i && i.headers; if (hh) { if (typeof hh.forEach === 'function') hh.forEach((v, k) => { h[k] = v; }); else Object.assign(h, hh); } grab(typeof u === 'string' ? u : u && u.url, i && i.body, h); } } catch (e) {}
    return F0.apply(this, arguments);
  };
  // 書籤自己送的請求用原本的 fetch，不要被上面的攔截再抓一次
  const myFetch = (u, i) => F0.call(window, u, Object.assign({}, i, { __haiMine: 1 }));

  // ---------- 面板 ----------
  const host = document.createElement('div'); host.id = 'hai-root';
  host.style.cssText = 'position:fixed;right:14px;bottom:14px;z-index:2147483000';
  const sh = host.attachShadow({ mode: 'open' });
  document.body.appendChild(host);
  const CSS = ':host{all:initial}*{box-sizing:border-box}.p{width:min(560px,calc(100vw - 28px));max-height:calc(100vh - 28px);overflow:auto;background:#fff;color:#1b1830;border:2px solid #0b5563;border-radius:14px;box-shadow:0 8px 30px rgba(0,0,0,.3);font:14px/1.55 "Microsoft JhengHei","Noto Sans TC",sans-serif;padding:10px 12px}'
    + '.h{display:flex;align-items:center;gap:6px;margin:-2px 0 6px}.h b{flex:1;font-size:15.5px}button{font:inherit;border:1px solid #0b5563;background:#0b5563;color:#fff;border-radius:8px;padding:4px 12px;cursor:pointer}button.o{background:#fff;color:#0b5563}button:disabled{opacity:.5}'
    + 'textarea,select{font:13.5px/1.5 Consolas,"Microsoft JhengHei",monospace;width:100%;border:1px solid #ccc;border-radius:8px;padding:6px}.r{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}.m{color:#625d7a;font-size:12.5px}'
    + '.c{border:1px solid #dcdae6;border-radius:10px;padding:6px 8px;margin:6px 0}.ok{color:#1f8a5b}.er{color:#b3261e}.w{background:#fff6d6;border:1px solid #e8cf73;border-radius:8px;padding:6px 8px;font-size:13px}.mini{border-radius:999px;padding:8px 14px;box-shadow:0 4px 14px rgba(0,0,0,.3)}'
    + 'button.big{font-size:15.5px;padding:8px 16px;background:#0d9488;border-color:#0d9488}.chips button{padding:3px 10px}.chips select{width:auto;padding:3px 6px}summary{cursor:pointer;color:#0b5563}';
  function draw() {
    if (S.min) { sh.innerHTML = '<style>' + CSS + '</style><button class="mini" data-a="max">🤖 院內 AI' + (S.running ? '（跑中）' : '') + '</button>'; return; }
    const c = S.cfg, ok = c && !H.problems(c);
    let h = '<style>' + CSS + '</style><div class="p"><div class="h"><b>🤖 院內 AI' + (S.mode === 'form' ? ' 研究表單' : S.mode === 'notes' ? ' 筆記' : ' 批次') + '</b><button class="o" data-a="min">－</button><button class="o" data-a="x">✕</button></div>'
      + '<div class="r"><button ' + (S.mode === 'batch' ? '' : 'class="o" ') + 'data-a="mode" data-m="batch" ' + (S.running ? 'disabled' : '') + '>✍️ 整理病歷</button><button ' + (S.mode === 'form' ? '' : 'class="o" ') + 'data-a="mode" data-m="form" ' + (S.running ? 'disabled' : '') + '>📊 研究表單</button><button ' + (S.mode === 'notes' ? '' : 'class="o" ') + 'data-a="mode" data-m="notes" ' + (S.running ? 'disabled' : '') + '>📚 筆記</button></div>';
    h += ok
      ? '<div class="r"><span class="ok">✔ 用你的代號 ' + esc(String(c.obj.iuser || '').slice(0, 2)) + '•••• 送出</span></div>'
        + '<details class="m"><summary>⚙ 設定</summary><label><input type="checkbox" data-a="rem" ' + (H.remembered() ? 'checked' : '') + '> 記在這台電腦（公用電腦不要勾；沒勾就只到關掉這個分頁）</label>'
        + '<div class="r"><button class="o" data-a="code">📋 複製設定碼</button><button class="o" data-a="ini">📋 AHK 設定</button><button class="o" data-a="forget">清除</button></div></details>'
      : '<div class="w"><b>第一次用（只要一次）：</b>按下面的按鈕，我幫你在這個網頁問一題「22」，記住<b>你自己的</b>代號。'
        + '<div class="r"><button class="big" data-a="auto22">🔑 一鍵設定</button></div>'
        + '<details><summary>按了沒打勾？</summary><span class="m">自己在網頁上照常問一題（例如「22」）也可以。還是不行：F12 → Network → Controller.ashx → Payload，把整段複製貼到下面。</span>'
        + '<textarea rows="2" data-f="man" placeholder="（備用）貼上 payload 或設定碼"></textarea><div class="r"><button class="o" data-a="man">用這段設定</button></div></details></div>';
    if (S.mode === 'form') { sh.innerHTML = h + drawForm(ok) + '</div>'; return; }
    if (S.mode === 'notes') { sh.innerHTML = h + drawNotes(ok) + '</div>'; return; }
    if (S.ho) h += '<div class="c"><b>📝 病歷匯出送來的新病人交班單（' + S.ho.length + ' 位）</b><div class="r"><button data-a="hogo" ' + (!ok || S.running ? 'disabled' : '') + '>▶ ' + (S.res.length ? '重新整理' : '開始') + '</button>'
      + '<button class="o" data-a="hox">改回一般批次</button></div></div>';
    if (S.parts) h += '<div class="c"><b>📥 ' + esc(S.back ? S.back.name + '送來的 ' : '送來的 ') + S.parts.length + ' 份（' + esc(H.tpl(S.tpl).t) + '）</b>'
      + '<div class="r"><button data-a="go" ' + (!ok || S.running ? 'disabled' : '') + '>▶ ' + (S.res.length ? '重新跑' : '開始') + '</button>' + (S.running ? '<button class="o" data-a="stop">⏹ 停止</button>' : '') + '<button class="o" data-a="px">改成自己貼</button></div>'
      + (S.back ? '<div class="m">跑完會自動送回' + esc(S.back.name) + '，不用複製。</div>' : '') + '</div>';
    else if (!S.ho) {
      const more = H.TEMPLATES.filter(t => !CHIPS.some(x => x[0] === t.id));
      h += '<div class="r chips">' + CHIPS.map(x => '<button class="' + (S.tpl === x[0] ? '' : 'o') + '" data-a="tpl" data-t="' + x[0] + '">' + esc(x[1]) + '</button>').join('')
        + '<select data-f="tpl" class="more"><option value="">更多…</option>' + more.map(t => '<option value="' + t.id + '"' + (t.id === S.tpl ? ' selected' : '') + '>' + esc(t.t) + '</option>').join('') + '</select></div>'
        + '<textarea rows="6" data-f="text" placeholder="貼上病歷／報告。多位病人：每位之間放一行 ===\n（從病歷匯出按「🤖 直接送院內 AI 寫」就不用貼）">' + esc(S.text) + '</textarea>'
        + '<div class="r"><button data-a="go" ' + (!ok || S.running ? 'disabled' : '') + '>▶ 開始（' + H.splitBatch(S.text).length + ' 份）</button>' + (S.running ? '<button class="o" data-a="stop">⏹ 停止</button>' : '') + '</div>';
    }
    const done = S.res.filter(x => x.ans), toHo = done.length && (S.res.some(x => x.ho) || S.tpl === 'handoff7');
    if (done.length && !S.running && !S.back) h += '<div class="r">' + (toHo ? '<button class="big" data-a="toho">➡ 直接加進交班網站（' + done.length + ' 位）</button>' : '')
      + '<button class="' + (toHo ? 'o' : '') + '" data-a="all">📋 複製全部</button><button class="o" data-a="txt">⬇ 存成文字檔</button><button class="o" data-a="clr">清空</button></div>';
    if (S.msg) h += '<p class="m">' + esc(S.msg) + '</p>';
    S.res.forEach((x, i) => {
      h += '<div class="c"><div class="r"><b>第 ' + (i + 1) + ' 份</b><span class="m">' + esc(x.head) + '</span>' + (x.ans ? '<button class="o" data-a="cp" data-i="' + i + '">📋 複製</button>' : '') + '</div>'
        + (x.err ? '<div class="er">✘ ' + esc(x.err) + '</div>' : '') + (x.ans ? '<textarea rows="6" data-f="ans" data-i="' + i + '">' + esc(x.ans) + '</textarea>' : x.err ? '' : '<div class="m">⏳ 等院內 AI 回覆…</div>') + '</div>';
    });
    h += '<p class="m">AI 回覆只是草稿，進病歷前請自己核對數值、日期、藥物。病人資料只在這個分頁、只送到院內 AI。</p></div>';
    sh.innerHTML = h;
  }
  // ---------- 📚 筆記（課程筆記的院內 AI 模式） ----------
  function drawNotes(ok) {
    const N = window.HAI_NOTES;
    if (!N) return '<p class="m">' + esc(S.nmsg || '載入筆記程式中…') + '</p>';
    const conn = N.load();
    let h = '<p class="m">課程筆記開了「🏥 院內 AI 模式」時，在這裡領取等院內 AI 的教科書／論文／指引章節：下載 PDF 取出文字，一段一段交給院內 AI 整理再送回，筆記系統每 10 分鐘寫進 Notion（核心重點、考點卡由 Gemini 做）。</p>';
    h += conn
      ? '<div class="r"><span class="ok">✔ 已設定連線碼</span><button class="o" data-a="nforget" ' + (S.running ? 'disabled' : '') + '>清除連線碼</button></div>'
      : '<p class="w"><b>第一次用：</b>到科務入口「📝 筆記」控制台按「📋 院內 AI 連線碼」，貼到這裡。</p><textarea rows="2" data-f="ncode" placeholder="HAN1:…"></textarea>'
        + '<div class="r"><label class="m"><input type="checkbox" data-f="nrem"> 記在這台電腦（公用電腦不要勾）</label><button class="o" data-a="nsave">儲存連線碼</button></div>';
    if (!ok) h += '<p class="w">請先照上面「第一次用」設定你的院內 AI 代號。</p>';
    h += '<div class="r"><span class="m">每次送給 AI 最多</span><input data-f="nmax" type="number" min="2000" max="60000" step="1000" value="' + (S.nmax || '') + '" placeholder="預設" style="width:90px"><span class="m">字（院內 AI 回「太長」或寫得太短就調小）</span></div>'
      + '<div class="r"><button data-a="ngo" ' + (!conn || !ok || S.running ? 'disabled' : '') + '>▶ 領取並開始</button>' + (S.running ? '<button class="o" data-a="stop">⏹ 停止</button>' : '')
      + '<label class="m"><input type="checkbox" data-f="nauto" ' + (S.nAuto ? 'checked' : '') + '> 做完每 5 分鐘自動再領下一章（分頁要開著）</label></div>';
    if (S.nmsg) h += '<p class="m">' + esc(S.nmsg) + '</p>';
    if (S.nres) {
      const ic = { done: '✔', ask: '⏳', err: '✘' };
      h += '<div class="c"><b>' + esc(S.nres.title) + '</b>' + S.nres.tasks.map(t => '<div class="m">' + (ic[t.st] || '・') + ' Task ' + (t.n + 1) + '：' + esc(t.t) + '（p.' + t.f + '–' + t.e + '）'
        + (t.st === 'ask' && t.m > 1 ? ' 第 ' + t.k + '／' + t.m + ' 部分' : '') + (t.err ? '<span class="er"> ' + esc(t.err) + '</span>' : '') + '</div>').join('') + '</div>';
    }
    h += '<p class="m">教科書內容只在這個分頁的記憶體，只送到院內 AI 和課程筆記。院內 AI 寫的筆記是草稿，請自己核對；寫得不好可以在科務入口按「✨ 改回 Gemini」。</p>';
    return h;
  }
  async function runNotes() {
    const N = window.HAI_NOTES, conn = N && N.load();
    if (!conn || S.running) return;
    clearTimeout(S.ntimer);
    S.running = true; S.stop = false; S.nmsg = '領取中…'; draw();
    const ask = q => H.ask(q, { cfg: S.cfg, fetch: myFetch, credentials: 'same-origin', headers: hdrs, timeout: 240 });
    let again = S.nAuto;
    try {
      const r = await N.run({
        conn: conn, ask: ask, fetch: myFetch, max: S.nmax, stopped: () => S.stop,
        log: m => { S.nmsg = m; draw(); },
        onJob: job => { S.nres = { title: job.title, tasks: job.tasks.map(t => ({ n: t.n, t: t.t, f: t.f, e: t.e, st: t.done ? 'done' : '' })) }; draw(); },
        onTask: (n, st, info) => { const t = S.nres && S.nres.tasks.find(x => x.n === n); if (t) Object.assign(t, { st: st, err: info.err || '', k: info.k, m: info.m }); draw(); }
      });
      if (r.none) { S.nmsg = r.msg; S.nres = null; }
      else S.nmsg = (r.stopped ? '已停止。' : '') + '「' + r.title + '」送回 ' + r.sent + ' 段' + (r.failed ? '，' + r.failed + ' 段失敗（再按「領取並開始」會重試）' : '') + '。筆記系統每 10 分鐘把它寫進 Notion，之後做核心重點和考點卡。';
    } catch (e) { S.nmsg = '✘ ' + e.message; }
    S.running = false;
    if (again && S.nAuto && !S.stop) { S.nmsg += '（5 分鐘後自動再領）'; S.ntimer = setTimeout(() => { if (window.__haiBM && S.nAuto) runNotes(); }, 5 * 60e3); }
    draw();
  }
  // ---------- 📊 研究表單 ----------
  function drawForm(ok) {
    const F = window.EPR_FORM;
    if (!F) return '<p class="m">' + esc(S.fmsg || '載入研究表單程式中…') + '</p>';
    const pf = F.parseForm(S.form), nAi = pf.fields.filter(f => f.how === 'ai').length, nRule = pf.fields.length - nAi;
    const pts = S.task ? S.task.patients : [], done = pts.filter(p => S.fres[p.id]).length;
    let yel = 0, cells = 0; Object.values(S.fres).forEach(r => Object.values(r.cells).forEach(c => { cells++; if (c.flags.length) yel++; }));
    let h = '<p class="m">1. 病歷匯出書籤跑「📊 研究用 Excel」後，按「⬇ AI 填表檔（去識別）」下載 .json（只有研究編號）。<br>2. 在這裡選那個檔，確認表單欄位，按開始。規則欄位程式直接抓；AI 欄位一位一位問院內 AI，每格要附病歷原句。</p>'
      + '<div class="r"><input type="file" accept=".json,application/json" data-f="task"></div>'
      + (S.task ? '<div class="r"><span class="ok">✔ ' + esc(S.taskName) + '：' + pts.length + ' 位</span></div>' : '')
      + '<details class="c" data-d="form"' + (pf.errors.length || S.fopen ? ' open' : '') + '><summary>表單欄位（規則 ' + nRule + ' 欄、AI ' + nAi + ' 欄）</summary>'
      + '<p class="m">一行一欄：<code>欄位名 | AI | 要找什麼 | 類型</code> 或 <code>欄位名 | 規則:來源</code>。類型：文字、日期、數字 0-4、選項 有/無/未記載。說明寫在 # 開頭的行。</p>'
      + '<textarea rows="10" data-f="form"' + (S.running ? ' readonly' : '') + '>' + esc(S.form) + '</textarea>'
      + '<div class="r"><button class="o" data-a="fdef">還原預設</button><span class="m">欄位存在這台電腦（不含病人資料）</span></div>'
      + (pf.errors.length ? '<div class="er">' + pf.errors.map(esc).join('<br>') + '</div>' : '') + '</details>'
      + '<div class="r"><span class="m">每次送給 AI 最多</span><input data-f="max" type="number" min="3000" max="60000" step="1000" value="' + S.max + '" style="width:90px"><span class="m">字（院內 AI 回「太長」就調小）</span></div>'
      + (nAi && !ok ? '<p class="w">有 AI 欄位：請先照上面「第一次用」設定你的代號。</p>' : '')
      + '<div class="r"><button data-a="fgo" ' + (!S.task || S.running || pf.errors.length || (nAi && !ok) ? 'disabled' : '') + '>▶ ' + (done && done < pts.length ? '繼續' : '開始') + '（' + done + '／' + pts.length + ' 位）</button>'
      + (S.running ? '<button class="o" data-a="stop">⏹ 停止</button>' : '')
      + (done ? '<button class="o" data-a="fxl">⬇ 下載研究表單 Excel</button><button class="o" data-a="fclr" ' + (S.running ? 'disabled' : '') + '>清空結果</button>' : '') + '</div>';
    if (S.fmsg) h += '<p class="m">' + esc(S.fmsg) + '</p>';
    if (cells) h += '<p class="m">已填 ' + done + ' 位，' + cells + ' 格裡有 <b>' + yel + '</b> 格標黃要人看。</p>';
    h += '<p class="m">Excel 有「研究表單」（黃格要看）、「出處」（每格的病歷原句）、「手填核對」（隨機 20 位，自己填完到科務入口院內小工具對答案，算每欄錯誤率）。研究編號對照表請分開存。用病歷做研究要先通過 IRB；AI 結果是草稿，要自己核對。</p>';
    return h;
  }
  async function runForm() {
    const F = window.EPR_FORM, pf = F.parseForm(S.form);
    if (pf.errors.length || !pf.fields.length) { S.fmsg = '表單欄位有問題，請先修正。'; draw(); return; }
    if (S.fsig && S.fsig !== S.form && Object.keys(S.fres).length) {
      if (!confirm('表單欄位改過了，已填的 ' + Object.keys(S.fres).length + ' 位要清掉重填嗎？（取消＝不開始）')) return;
      S.fres = {};
    }
    S.fsig = S.form;
    try { localStorage.setItem('hai:form', S.form); } catch (e) {}
    const pts = S.task.patients, todo = pts.filter(p => !S.fres[p.id]);
    S.running = true; S.stop = false; draw();
    const ask = q => H.ask(q, { cfg: S.cfg, fetch: myFetch, credentials: 'same-origin', headers: hdrs, timeout: 180 });
    for (const p of todo) {
      if (S.stop) break;
      const k = pts.indexOf(p) + 1;
      S.fmsg = '第 ' + k + '／' + pts.length + ' 位（' + p.id + '）…'; draw();
      const r = await F.fillPatient(p, pf.fields, ask, { max: S.max, stopped: () => S.stop, progress: (a, b) => { if (b > 1) { S.fmsg = '第 ' + k + '／' + pts.length + ' 位（' + p.id + '），第 ' + a + '／' + b + ' 段…'; draw(); } } });
      if (r.errors.includes('已停止')) break;
      S.fres[p.id] = r;
    }
    const done = pts.filter(p => S.fres[p.id]).length;
    S.running = false;
    S.fmsg = (S.stop ? '已停止，' : '') + '完成 ' + done + '／' + pts.length + ' 位。' + (done < pts.length ? '按「繼續」接著跑沒填的。' : '可以下載 Excel 了。');
    draw();
  }
  // 病歷匯出直接送來的：設定好就自動開始，全部填完自動下載
  function tryAuto() {
    if (S.bAuto && S.parts && !S.running) {
      if (!S.cfg || H.problems(S.cfg)) { S.msg = '收到 ' + S.parts.length + ' 份。請先按上面的「🔑 一鍵設定」，設定好會自動開始。'; draw(); return; }
      S.bAuto = false; run(); return;
    }
    if (S.hoAuto && S.ho && !S.running) {
      if (!S.cfg || H.problems(S.cfg)) { S.msg = '收到病歷匯出送來的 ' + S.ho.length + ' 位交班單。請先照上面「第一次用」在網頁問一題（例如「22」），問完會自動開始。'; draw(); return; }
      S.hoAuto = false; runHo(); return;
    }
    const F = window.EPR_FORM;
    if (!S.auto || S.running || !F || !S.task) return;
    const pf = F.parseForm(S.form);
    if (pf.errors.length) { S.fmsg = '表單欄位有問題，修正後按開始。'; S.auto = false; draw(); return; }
    if (pf.fields.some(f => f.how === 'ai') && (!S.cfg || H.problems(S.cfg))) { S.fmsg = '收到病歷匯出送來的 ' + S.task.patients.length + ' 位。請先照上面「第一次用」在網頁問一題（例如「22」），問完會自動開始。'; draw(); return; }
    S.auto = false;
    runForm().then(() => { if (S.task && S.task.patients.every(p => S.fres[p.id])) { formExcel(); S.fmsg += ' 已自動下載 Excel。'; draw(); } });
  }
  async function takeTask(t, from) {
    if (S.running) { S.fmsg = '還在跑上一批，跑完再從病歷匯出送一次。'; draw(); return; }
    if (!(await loadForm())) { draw(); return; }
    if (!window.EPR_FORM.isTask(t)) return;
    if (!S.task || S.task.made !== t.made) S.fres = {};
    S.task = t; S.taskName = '病歷匯出直接送來（' + from.replace(/^https?:\/\//, '') + '）'; S.mode = 'form'; S.min = false; S.auto = true; S.fmsg = '';
    draw(); tryAuto();
  }
  function takeHo(items, from) {
    if (S.running) { S.msg = '還在跑上一批，跑完再從病歷匯出送一次。'; draw(); return; }
    if (!Array.isArray(items) || !items.length) return;
    S.ho = items.filter(x => x && typeof x.row === 'string').slice(0, 30).map(x => ({ no: String(x.no || ''), row: x.row, src: String(x.src || '') }));
    if (!S.ho.length) { S.ho = null; return; }
    S.mode = 'batch'; S.min = false; S.res = []; S.hoAuto = true; S.msg = '收到病歷匯出（' + from.replace(/^https?:\/\//, '') + '）送來的 ' + S.ho.length + ' 位新病人交班單。';
    draw(); tryAuto();
  }
  // 別的網站送來的工作：items＝[{head, text}]；太長的只送前 S.max 字（標在標題）
  function takeBatch(d, e) {
    if (S.running) { S.msg = '還在跑上一批，跑完再送一次。'; draw(); return; }
    const items = (Array.isArray(d.items) ? d.items : []).filter(x => x && typeof x.text === 'string' && x.text.trim()).slice(0, 50);
    if (!items.length) return;
    S.tpl = H.TEMPLATES.some(t => t.id === d.tpl) ? d.tpl : 'free';
    S.parts = items.map(x => { const t = x.text.trim(), cut = t.length > S.max; return { head: String(x.head || t.split('\n')[0]).slice(0, 40) + (cut ? '（太長，只送前 ' + S.max + ' 字）' : ''), text: cut ? t.slice(0, S.max) : t }; });
    const from = e.origin === HO_ORIGIN ? '科務入口' : e.origin.replace(/^https?:\/\//, '');
    S.back = d.back ? { w: e.source, origin: e.origin, name: String(d.from || from).slice(0, 20) } : null;
    S.mode = 'batch'; S.min = false; S.res = []; S.ho = null; S.hoAuto = false; S.bAuto = true; S.msg = '';
    draw(); tryAuto();
  }
  // ➡ 直接加進交班網站：開交班網站分頁，等它說 ready 再送（只送給 HO_ORIGIN）
  function toHandoff() {
    const text = S.res.filter(x => x.ans).map(x => x.ans).join(S.res.some(x => x.ho) ? '\n' : '\n\n');
    if (!text) return;
    const w = window.open(HO_SITE + '#up', 'hai_handoff');
    if (!w) { copy(text); S.msg = '瀏覽器擋了新分頁，已改成複製：到交班網站 ＋ 新增 → 📋 貼上 → ↧ 拆到各欄。'; draw(); return; }
    S.hoSend = { w, text };
    S.msg = '交班網站打開了：上面會出現「🤖 收到院內 AI 送來的交班單」，選「加到即將入院」或「加到目前住院中」就好（沒登入先登入）。'; draw();
  }
  function saveTxt() {
    const t = S.res.filter(x => x.ans).map((x, i) => '===== ' + (x.head || '第 ' + (i + 1) + ' 份') + ' =====\n' + x.ans).join('\n\n');
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob(['\ufeff' + t], { type: 'text/plain;charset=utf-8' }));
    a.download = '院內AI_' + H.tpl(S.tpl).t.replace(/[^\w\u4e00-\u9fff]+/g, '') + '_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.txt';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 8000);
  }
  // 一鍵設定：在頁面的輸入框打「22」並送出（找不到就請使用者自己問）
  function autoAsk() {
    const vis = el => el && el.getClientRects().length && !el.disabled && !el.readOnly && !host.contains(el);
    const boxes = [...document.querySelectorAll('textarea, input[type=text], input:not([type]), [contenteditable="true"]')].filter(vis)
      .sort((a, b) => b.offsetWidth * b.offsetHeight - a.offsetWidth * a.offsetHeight);
    const box = boxes[0];
    if (!box) return false;
    box.focus();
    if (box.isContentEditable) box.textContent = '22';
    else Object.getOwnPropertyDescriptor(box.tagName === 'TEXTAREA' ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype, 'value').set.call(box, '22');
    box.dispatchEvent(new Event('input', { bubbles: true })); box.dispatchEvent(new Event('change', { bubbles: true }));
    const btns = [...document.querySelectorAll('button, input[type=submit], input[type=button], [role=button]')].filter(vis);
    const label = el => [el.textContent, el.value, el.title, el.getAttribute('aria-label'), el.id, el.getAttribute('class')].join(' ');
    let btn = btns.find(el => /送出|傳送|發送|提問|詢問|send|submit/i.test(label(el)));
    if (!btn) {   // 離輸入框最近的按鈕
      const r = box.getBoundingClientRect(); let best = 400;
      btns.forEach(el => { const q = el.getBoundingClientRect(), d = Math.hypot(q.left - r.right, q.top - r.top); if (d < best) { best = d; btn = el; } });
    }
    if (btn) btn.click();
    else ['keydown', 'keypress', 'keyup'].forEach(t => box.dispatchEvent(new KeyboardEvent(t, { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true })));
    return true;
  }
  async function runHo() {
    const items = S.ho; if (!items || !items.length) return;
    S.running = true; S.stop = false; S.res = items.map(x => ({ head: '交班單 ' + x.no, ans: '', err: '', ho: true })); draw();
    for (let i = 0; i < items.length; i++) {
      if (S.stop) { S.res[i].err = '已停止'; continue; }
      try {
        const a = await H.ask(H.hoEpr(items[i].row, items[i].src), { cfg: S.cfg, fetch: myFetch, credentials: 'same-origin', headers: hdrs });
        const m = H.hoMerge(items[i].row, a);
        if (m) S.res[i].ans = m; else { S.res[i].ans = items[i].row; S.res[i].err = '院內 AI 沒照 7 欄格式回覆，先放程式整理的版本'; }
      } catch (e) { S.res[i].ans = items[i].row; S.res[i].err = e.message + '（先放程式整理的版本）'; }
      draw();
    }
    S.running = false; S.msg = '完成 ' + S.res.filter(x => x.ans && !x.err).length + '／' + items.length + ' 位。按「➡ 直接加進交班網站」，到交班網站選要加到哪一區就好。'; draw();
  }
  window.addEventListener('message', e => {
    const d = e.data;
    if (d && d.hoImport === 'ready' && S.hoSend && e.source === S.hoSend.w && e.origin === HO_ORIGIN) { try { e.source.postMessage({ hoImport: 'data', text: S.hoSend.text }, HO_ORIGIN); S.msg = '✔ 已送到交班網站，到那個分頁選要加到哪一區。'; } catch (x) {} S.hoSend = null; draw(); return; }
    if (d && d.haiForm === 'batch' && window.opener && e.source === window.opener && SRC_OK(e.origin)) { takeBatch(d, e); return; }
    if (d && d.haiForm === 'ping' && window.opener && e.source === window.opener && SRC_OK(e.origin)) { try { e.source.postMessage({ haiForm: 'ready' }, e.origin); } catch (x) {} return; }
    if (d && d.haiForm === 'ho' && window.opener && e.source === window.opener && /^https?:\/\/([a-z0-9-]+\.)*chimei\.org\.tw(:\d+)?$/i.test(e.origin)) { takeHo(d.items, e.origin); return; }
    if (!d || typeof d.haiForm !== 'string' || !window.opener || e.source !== window.opener || !/^https?:\/\/([a-z0-9-]+\.)*chimei\.org\.tw(:\d+)?$/i.test(e.origin)) return;
    if (d.haiForm === 'ping') { try { e.source.postMessage({ haiForm: 'ready' }, e.origin); } catch (x) {} }
    if (d.haiForm === 'task') takeTask(d.task, e.origin);
  });
  function formExcel() {
    const F = window.EPR_FORM, pf = F.parseForm(S.fsig || S.form);
    const res = S.task.patients.map(p => S.fres[p.id]).filter(Boolean);
    const blob = new Blob([F.zip(F.workbook(res, pf.fields, { seed: S.task.made }))], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const a = document.createElement('a'); a.href = URL.createObjectURL(blob);
    a.download = '研究表單_AI_' + res.length + '位_' + new Date().toISOString().slice(0, 10).replace(/-/g, '') + '.xlsx';
    document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 8000);
  }
  function readTask(file) {
    const rd = new FileReader();
    rd.onload = () => {
      try {
        const t = JSON.parse(rd.result);
        if (!t || t.kind !== 'epr-form-task' || !Array.isArray(t.patients)) throw new Error('不是病歷匯出的 AI 填表檔');
        if (S.task && S.task.made !== t.made) S.fres = {};
        S.task = t; S.taskName = file.name; S.fmsg = '';
      } catch (x) { S.fmsg = '讀不了這個檔：' + x.message; }
      draw();
    };
    rd.readAsText(file);
  }
  async function copy(t, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {
      const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(a); a.select();
      try { ok = document.execCommand('copy'); } catch (x) {} a.remove();
    }
    if (btn) btn.textContent = ok ? '✔ 已複製' : '複製失敗';
    return ok;
  }
  async function run() {
    const parts = S.parts || H.splitBatch(S.text).map(p => ({ head: p.split('\n')[0].slice(0, 24), text: p })); if (!parts.length) return;
    S.running = true; S.stop = false; S.res = parts.map(p => ({ head: p.head, ans: '', err: '' })); S.msg = ''; draw();
    for (let i = 0; i < parts.length; i++) {
      if (S.stop) { S.res[i].err = '已停止'; continue; }
      try { S.res[i].ans = H.plain(await H.ask(H.fill(S.tpl, parts[i].text), { cfg: S.cfg, fetch: myFetch, credentials: 'same-origin', headers: hdrs }), S.tpl === 'handoff7'); }
      catch (e) { S.res[i].err = e.message; }
      draw();
    }
    S.running = false; S.msg = '完成 ' + S.res.filter(x => x.ans).length + '／' + parts.length + ' 份。';
    if (S.back) {
      try { S.back.w.postMessage({ haiForm: 'result', tpl: S.tpl, res: S.res.map(x => ({ head: x.head, ans: x.ans, err: x.err })) }, S.back.origin); S.msg += '✔ 已自動送回' + S.back.name + '，可以關掉這個分頁回去看。'; try { S.back.w.focus(); } catch (x) {} }
      catch (e) { S.msg += '送回' + S.back.name + '失敗（那個網頁關掉了？），請用下面的複製。'; S.back = null; }
    }
    draw();
  }
  sh.addEventListener('input', e => {
    const f = e.target.dataset.f;
    if (f === 'text') { S.text = e.target.value; const b = sh.querySelector('[data-a="go"]'); if (b) b.textContent = '▶ 開始（' + H.splitBatch(S.text).length + ' 份）'; }
    if (f === 'ans') S.res[+e.target.dataset.i].ans = e.target.value;
    if (f === 'form') S.form = e.target.value;
    if (f === 'max') S.max = Math.max(3000, Math.min(60000, +e.target.value || 12000));
    if (f === 'nmax') S.nmax = +e.target.value ? Math.max(2000, Math.min(60000, +e.target.value)) : 0;
  });
  sh.addEventListener('toggle', e => { if (e.target.dataset && e.target.dataset.d === 'form') S.fopen = e.target.open; }, true);
  sh.addEventListener('change', e => {
    if (e.target.dataset.f === 'tpl' && e.target.value) { S.tpl = e.target.value; draw(); }
    if (e.target.dataset.f === 'task' && e.target.files && e.target.files[0]) readTask(e.target.files[0]);
    if (e.target.dataset.f === 'form') { try { localStorage.setItem('hai:form', S.form); } catch (x) {} draw(); }
    if (e.target.dataset.a === 'rem' && S.cfg) { H.save(S.cfg, e.target.checked); draw(); }
    if (e.target.dataset.f === 'nauto') { S.nAuto = e.target.checked; if (!S.nAuto) clearTimeout(S.ntimer); }
  });
  sh.addEventListener('click', async e => {
    const b = e.target.closest('[data-a]'); if (!b || b.tagName === 'INPUT') return;
    const a = b.dataset.a;
    if (a === 'x') { if (!S.running || confirm('還在跑，確定關掉？')) { S.stop = true; clearTimeout(S.ntimer); host.remove(); window.__haiBM = null; XMLHttpRequest.prototype.open = XO; XMLHttpRequest.prototype.send = XS; XMLHttpRequest.prototype.setRequestHeader = XH; if (F0) window.fetch = F0; } return; }
    if (a === 'min') { S.min = true; draw(); return; }
    if (a === 'max') { S.min = false; draw(); return; }
    if (a === 'go') { run(); return; }
    if (a === 'tpl') { S.tpl = b.dataset.t; draw(); return; }
    if (a === 'px') { S.text = S.parts.map(x => x.text).join('\n===\n'); S.parts = null; S.back = null; S.bAuto = false; S.res = []; draw(); return; }
    if (a === 'toho') { toHandoff(); return; }
    if (a === 'txt') { saveTxt(); return; }
    if (a === 'auto22') { if (autoAsk()) { S.msg = '已幫你在網頁問「22」，等它回覆（幾秒）…'; setTimeout(() => { if (!S.cfg || H.problems(S.cfg)) { S.msg = '還沒抓到：請自己在網頁上問一題（例如「22」），問完這裡會打勾。'; draw(); } }, 8000); } else S.msg = '找不到網頁的輸入框：請自己在網頁上問一題（例如「22」）。'; draw(); return; }
    if (a === 'hogo') { runHo(); return; }
    if (a === 'hox') { S.ho = null; S.hoAuto = false; S.res = []; S.msg = ''; draw(); return; }
    if (a === 'mode') { S.mode = b.dataset.m; draw(); if (S.mode === 'form' && !window.EPR_FORM) { await loadForm(); draw(); } if (S.mode === 'notes' && !window.HAI_NOTES) { await loadNotes(); draw(); } return; }
    if (a === 'ngo') { runNotes(); return; }
    if (a === 'nsave') { const v = sh.querySelector('[data-f="ncode"]').value, rem = sh.querySelector('[data-f="nrem"]').checked; try { window.HAI_NOTES.parseCode(v); window.HAI_NOTES.save(v, rem); S.nmsg = '✔ 連線碼設定好了。'; } catch (x) { S.nmsg = '✘ ' + x.message; } draw(); return; }
    if (a === 'nforget') { window.HAI_NOTES.clear(); S.nmsg = '已清除連線碼。'; draw(); return; }
    if (a === 'fgo') { runForm(); return; }
    if (a === 'fxl') { formExcel(); return; }
    if (a === 'fclr') { if (confirm('清掉已填的結果？')) { S.fres = {}; S.fmsg = ''; draw(); } return; }
    if (a === 'fdef') { S.form = window.EPR_FORM.DEFAULT_FORM; try { localStorage.removeItem('hai:form'); } catch (x) {} draw(); return; }
    if (a === 'stop') { S.stop = true; S.msg = '停止中（目前這份跑完就停）…'; if (S.mode === 'form') S.fmsg = '停止中（這一段問完就停）…'; if (S.mode === 'notes') { S.nmsg = '停止中（這一段問完就停）…'; S.nAuto = false; clearTimeout(S.ntimer); } draw(); return; }
    if (a === 'clr') { S.res = []; S.msg = ''; S.parts = null; S.back = null; draw(); return; }
    if (a === 'cp') { copy(S.res[+b.dataset.i].ans, b); return; }
    if (a === 'all') { const ho = S.res.some(x => x.ho); copy(S.res.filter(x => x.ans).map(x => x.ans).join(ho ? '\n' : S.tpl === 'handoff7' ? '\n\n' : '\n\n=====\n\n'), b); return; }
    if (a === 'code') { copy(H.toCode(S.cfg), b); S.msg = '設定碼只含你自己的代號：貼到科務入口「院內小工具 › 🤖 院內 AI › 設定」，不要傳給別人。'; draw(); return; }
    if (a === 'ini') { copy(H.iniObj(S.cfg), b); S.msg = '已複製 AHK 工具 config.ini 的 [obj] 區：打開 config.ini，把原本的 [obj] 那一段整段換掉。'; draw(); return; }
    if (a === 'forget') { H.clear(); S.cfg = null; hdrs = {}; S.msg = '已清除設定。'; draw(); return; }
    if (a === 'man') { try { S.cfg = H.fromCode(sh.querySelector('[data-f="man"]').value); H.save(S.cfg, false); S.msg = '✔ 設定好了。'; setTimeout(tryAuto, 0); } catch (x) { S.msg = '看不懂這段：' + x.message; } draw(); }
  });
  window.__haiBM = { show() { S.min = false; draw(); if (window.opener) try { window.opener.postMessage({ haiForm: 'ready' }, '*'); } catch (e) {} } };
  draw();
  // 從病歷匯出打開的分頁：告訴病歷頁可以傳填表檔了（這則不含資料；資料只從院內來源收）
  if (window.opener) { try { window.opener.postMessage({ haiForm: 'ready' }, '*'); } catch (e) {} }
})();
