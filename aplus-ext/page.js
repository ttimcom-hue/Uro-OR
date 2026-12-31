/* A+ 交班小幫手：在「A+巡房大聯盟」頁面本身的環境（MAIN world）執行，操作頁面原本的功能。
   流程：輸入病歷號（頁面自己載入資料）→ 按 A+我要問（頁面自己把所有區塊整理成病人資料）→ 填入問題送出 → 等 AI 回覆完。
   不自己連任何 AI 或 HIS 介面，全部用頁面原本的按鈕與函式；回覆只用 postMessage 交給外掛的面板（content.js）。 */
(function () {
  // 舊版 Chrome（Windows 7／8.1 最多只到 109）看不懂 manifest 的 world:'MAIN'，這支會跑在外掛自己的環境、碰不到頁面的 jQuery；
  // 這時改用 <script> 把自己插進頁面再跑一次（新版 Chrome 在頁面環境裡沒有 chrome.runtime.id，不會進來）
  if (typeof chrome !== 'undefined' && chrome.runtime && chrome.runtime.id) {
    if (!document.getElementById('hox-page')) {
      const s = document.createElement('script');
      s.id = 'hox-page'; s.src = chrome.runtime.getURL('page.js');
      (document.head || document.documentElement).appendChild(s);
    }
    return;
  }
  if (window.__hoxPage) return;
  window.__hoxPage = 1;
  // 分頁在背景超過 5 分鐘，Chrome 會把 setTimeout 放慢到一分鐘一次；Worker 裡的計時器不受影響，所以兩個一起等，誰先到算誰
  let wk = null, wn = 0; const wcb = {};
  try {
    wk = new Worker(URL.createObjectURL(new Blob(['onmessage=function(e){setTimeout(function(){postMessage(e.data.id)},e.data.ms)}'], { type: 'text/javascript' })));
    wk.onmessage = e => { const f = wcb[e.data]; delete wcb[e.data]; if (f) f(); };
  } catch (e) { wk = null; }
  const sleep = ms => new Promise(r => {
    let done = false; const fin = () => { if (!done) { done = true; r(); } };
    setTimeout(fin, ms);
    if (wk) { const id = ++wn; wcb[id] = fin; try { wk.postMessage({ id, ms }); } catch (e) { delete wcb[id]; } }
  });
  const $ = () => window.jQuery;
  const busy = () => {
    const j = $();
    return (j && j.active > 0) || !!document.querySelector('.blockUI.blockOverlay');
  };
  // 頁面跳出的錯誤視窗（SweetAlert）：讀出訊息並關掉
  function swalErr() {
    const p = document.querySelector('.swal2-popup.swal2-show, .swal2-container .swal2-popup');
    if (!p || !p.offsetParent) return '';
    const t = (p.querySelector('.swal2-title') || p).textContent.trim();
    const b = p.querySelector('.swal2-confirm');
    if (b) b.click();
    return t || '頁面顯示錯誤';
  }
  // A+（院內伺服器）回應是空的或傳一半斷掉：頁面會丟出「SyntaxError: Unexpected end of JSON input」
  const BAD = /Unexpected end of (JSON )?input|Unexpected token|Unterminated string|is not valid JSON|JSON\.parse|parsererror/i;
  // 頁面有時用瀏覽器原生的 alert 跳這個錯誤：會擋住整頁、要人按「確定」，按掉後也只會等到逾時、不會重試。
  // 只在我們跑的時候攔下「資料不完整」這類 alert，記下來交給 waitFor 轉成重試；其他 alert 照原樣跳。跑完一定還原
  let badAlert = '', alertHook = null, alertOrig = null;
  function hookAlert() {
    if (alertHook) return;
    badAlert = ''; alertOrig = window.alert;
    alertHook = function (m) {
      const t = String(m == null ? '' : m);
      if (BAD.test(t)) { badAlert = t; return; }
      return alertOrig.apply(this, arguments);
    };
    window.alert = alertHook;
  }
  function unhookAlert() {
    if (alertHook && window.alert === alertHook) window.alert = alertOrig;
    alertHook = null; alertOrig = null; badAlert = '';
  }
  // A+ 換病人時會開 mis2400: 連結叫院內 HIS 程式跟著換人；這台電腦（如 Horizon 遠端）沒有對應程式時，
  // Windows 每換一位就跳「取得應用程式以開啟 mis2400 連結」。只在我們跑的時候擋掉，跑完一定還原，手動用 A+ 不受影響
  const MIS = /^\s*mis2400:/i;
  let misOff = null;
  function hookMis() {
    if (misOff) return;
    const undo = [], put = (o, k, v) => { const d = Object.getOwnPropertyDescriptor(o, k); if (!d) return; Object.defineProperty(o, k, Object.assign({}, d, v)); undo.push(() => Object.defineProperty(o, k, d)); };
    const wo = window.open;
    window.open = function (u) { if (MIS.test(String(u == null ? '' : u))) return null; return wo.apply(this, arguments); };
    undo.push(() => { window.open = wo; });
    const ac = HTMLAnchorElement.prototype.click;
    put(HTMLAnchorElement.prototype, 'click', { value: function () { if (MIS.test(this.getAttribute('href') || '')) return; return ac.apply(this, arguments); } });
    const fs = Object.getOwnPropertyDescriptor(HTMLIFrameElement.prototype, 'src');
    if (fs && fs.set) put(HTMLIFrameElement.prototype, 'src', { set(v) { if (MIS.test(String(v))) return; fs.set.call(this, v); } });
    const sa = Element.prototype.setAttribute;
    put(Element.prototype, 'setAttribute', { value: function (k, v) { if (/^(src|href|action)$/i.test(String(k)) && MIS.test(String(v)) && /^(IFRAME|FRAME|OBJECT|EMBED|FORM)$/.test(this.tagName)) return; return sa.apply(this, arguments); } });
    const click = e => { const a = e.target && e.target.closest && e.target.closest('a[href]'); if (a && MIS.test(a.getAttribute('href'))) e.preventDefault(); };
    document.addEventListener('click', click, true); undo.push(() => document.removeEventListener('click', click, true));
    // 用 innerHTML 放進來的 <iframe src="mis2400:…">：一出現就拿掉
    const mo = new MutationObserver(ms => ms.forEach(m => m.addedNodes.forEach(n => {
      if (n.nodeType !== 1) return;
      [n].concat(Array.from(n.querySelectorAll('iframe,frame'))).forEach(f => { if (/^I?FRAME$/.test(f.tagName) && MIS.test(f.getAttribute('src') || '')) f.remove(); });
    })));
    mo.observe(document.documentElement, { childList: true, subtree: true }); undo.push(() => mo.disconnect());
    // location.href = 'mis2400:…' 無法改寫，用 Navigation API（Chrome 102 起）在出發前取消
    const nav = window.navigation;
    if (nav && nav.addEventListener) {
      const nv = e => { try { if (e.cancelable && MIS.test(e.destination.url)) e.preventDefault(); } catch (x) { /* ignore */ } };
      nav.addEventListener('navigate', nv); undo.push(() => nav.removeEventListener('navigate', nv));
    }
    misOff = () => undo.reverse().forEach(f => { try { f(); } catch (x) { /* ignore */ } });
  }
  function unhookMis() { if (misOff) { const f = misOff; misOff = null; f(); } }
  async function waitFor(fn, ms, what) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      if (badAlert) { const a = badAlert; badAlert = ''; throw new Error(a); }
      const e = swalErr();
      if (e) throw new Error(e);
      const v = fn();
      if (v) return v;
      await sleep(300);
    }
    throw new Error('等太久：' + what);
  }
  // 前一位出錯時頁面可能沒收掉「載入中」的灰幕（沒有任何請求還在跑），之後每一位都會卡在等頁面載入：
  // 灰幕連續 8 秒都沒有請求在跑就收掉
  let staleT = 0;
  function unstick() {
    const j = $();
    if (!document.querySelector('.blockUI.blockOverlay') || (j && j.active > 0)) { staleT = 0; return; }
    if (!staleT) { staleT = Date.now(); return; }
    if (Date.now() - staleT < 8000) return;
    staleT = 0;
    try { if (j && j.unblockUI) j.unblockUI({ fadeOut: 0 }); } catch (e) { /* 改用直接移除 */ }
    document.querySelectorAll('.blockUI').forEach(n => n.remove());
  }
  async function settle(ms) { // 連續 ms 毫秒都沒有載入中
    let ok = 0;
    await waitFor(() => { unstick(); ok = busy() ? 0 : ok + 300; return ok >= ms; }, 90000, '頁面載入');
  }
  // 換下一位前把上一位留下的東西清掉：錯誤視窗、提問視窗
  function clean(j) {
    swalErr(); badAlert = '';
    try { j('#dialog').dialog('close'); } catch (e) { /* 沒開就算了 */ }
  }
  const send = (id, o) => window.postMessage(Object.assign({ src: 'hox-p', id }, o), location.origin);

  async function loadPt(j, mrn) {
    clean(j);
    await settle(300);   // 上一位的請求還沒結束就先等它，免得晚到的資料蓋過這一位
    if (String(window.m_ipatient || '') !== mrn) j('#txt_輸入病歷號').val(mrn).trigger('keyup');
    await waitFor(() => j('#div_基本資料').text().indexOf(mrn) >= 0, 60000, '病人資料（已出院或病歷號不對？）');
    await settle(1500);
  }
  // 確認 A+ 還能讀病人（拿這輪讀得到的病人再載入一次）：讀不到的病人才能放心當作已出院
  async function probe(mrn) {
    const j = $();
    if (!j || typeof window.S_處理AOAI資料_1 !== 'function') throw new Error('這個頁面不是 A+巡房大聯盟，或還沒載入完');
    j('#div_基本資料').empty();   // 清掉畫面上的舊資料，一定要重新讀到才算數
    j('#txt_輸入病歷號').val(mrn).trigger('keyup');
    await waitFor(() => j('#div_基本資料').text().indexOf(mrn) >= 0, 60000, '病人資料（A+ 被登出？）');
    await settle(1500);
  }
  let stage = '';
  async function run(id, mrn, q) {
    const j = $();
    stage = 'load';
    if (!j || typeof window.S_處理AOAI資料_1 !== 'function') throw new Error('這個頁面不是 A+巡房大聯盟，或還沒載入完');
    if (!j('#btn_A_plus我要問').length) throw new Error('找不到「A+我要問」按鈕（帳號沒有開放？）');
    // 1. 換病人
    send(id, { step: '載入病人資料' });
    await loadPt(j, mrn);
    // 2. A+我要問：頁面會展開所有「more..」並整理資料，最後打開提問視窗
    stage = 'ask';
    send(id, { step: '整理病歷給 A+' });
    j('#dlg_我要問').empty();
    window.S_處理AOAI資料_1('QQ_0');
    await waitFor(() => j('#img_我要問').length && j('#txa_我要問').length, 120000, 'A+我要問視窗');
    // 3. 送出問題，等串流回覆完成（頁面在完成時把全文放進 m_ai_assistant）
    send(id, { step: 'A+ 回覆中' });
    window.m_ai_assistant = '';
    j('#txa_我要問').val(q);
    j('#img_我要問').trigger('click');
    const text = await waitFor(() => {
      if (window.m_ai_assistant) return String(window.m_ai_assistant);
      const last = j('#ul_我要問 > li').last().text();
      if (/^Error:/.test(last)) throw new Error('A+ 回覆失敗：' + last);
      return '';
    }, 240000, 'A+ 回覆');
    await settle(600);
    // 回覆完成時畫面上必須還是這位病人，否則可能是前一位晚到的回覆：不採用，重新問一次
    if (String(window.m_ipatient || '') !== mrn || j('#div_基本資料').text().indexOf(mrn) < 0) throw new Error(MIX);
    try { j('#dialog').dialog('close'); } catch (e) { /* 沒開就算了 */ }
    return text;
  }

  // A+ 資料傳一半斷掉（BAD，不管是 SweetAlert 還是原生 alert）：問 A+ 不會改到任何資料，
  // 所以關掉視窗、等一下同一位再問一次；還是不行才回報看得懂的訊息
  const MIX = 'A+ 回覆時畫面已換成別的病人';
  async function runRetry(id, mrn, q) {
    for (let n = 0; ; n++) {
      try { return await run(id, mrn, q); } catch (x) {
        const m = String(x && x.message || x);
        if (!BAD.test(m) && m !== MIX) throw x;
        // 讀病人這一步就壞掉：多半是病歷號查不到（打錯或已出院），A+ 回空白；重試一次就停，不拖住整批
        if (n && stage === 'load') throw new Error('A+ 讀不到病歷號 ' + mrn + ' 的資料（A+ 回應空白，已重試一次）');
        if (n && m === MIX) throw new Error(MIX + '，已重試一次還是對不上，這次的回覆不採用，請再跑這位');
        if (n) throw new Error('A+ 傳回的資料不完整（A+ 忙碌或連線中斷），已自動重試一次還是不行，請稍後再跑這位');
        try { window.jQuery('#dialog').dialog('close'); } catch (e) { /* 沒開就算了 */ }
        send(id, { step: m === MIX ? '回覆對不上這位病人，重試一次' : 'A+ 資料傳一半斷掉，重試一次' });
        await sleep(3000); badAlert = '';   // 等待中又跳的同一種錯誤不算到下一次
        // 病人資料可能只讀到一半：清掉，下一次從頭重新載入，不拿半套資料去問
        window.m_ipatient = ''; try { window.jQuery('#div_基本資料').empty(); } catch (e) { /* 頁面還沒好，run 會回報 */ }
      }
    }
  }

  let running = false;
  window.addEventListener('message', async e => {
    const d = e.data;
    if (e.source !== window || !d || d.src !== 'hox-c') return;
    if (d.cmd === 'ping') { send(d.id, { ok: true, mrn: String(window.m_ipatient || '') }); return; }
    if (d.cmd !== 'run' && d.cmd !== 'probe') return;
    if (running) { send(d.id, { done: true, err: '上一位還在跑' }); return; }
    running = true; hookAlert(); hookMis();
    try {
      const text = d.cmd === 'probe' ? (await probe(String(d.mrn || '')), 'ok') : await runRetry(d.id, String(d.mrn || ''), String(d.q || ''));
      send(d.id, { done: true, text });
    } catch (x) {
      try { window.jQuery('#dialog').dialog('close'); } catch (e2) { /* ignore */ }
      send(d.id, { done: true, err: String(x && x.message || x) });
    } finally { running = false; unhookAlert(); unhookMis(); }
  });
})();
