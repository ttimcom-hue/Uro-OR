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
  async function waitFor(fn, ms, what) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      const e = swalErr();
      if (e) throw new Error(e);
      const v = fn();
      if (v) return v;
      await sleep(300);
    }
    throw new Error('等太久：' + what);
  }
  async function settle(ms) { // 連續 ms 毫秒都沒有載入中
    let ok = 0;
    await waitFor(() => { ok = busy() ? 0 : ok + 300; return ok >= ms; }, 90000, '頁面載入');
  }
  const send = (id, o) => window.postMessage(Object.assign({ src: 'hox-p', id }, o), location.origin);

  async function loadPt(j, mrn) {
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
  async function run(id, mrn, q) {
    const j = $();
    if (!j || typeof window.S_處理AOAI資料_1 !== 'function') throw new Error('這個頁面不是 A+巡房大聯盟，或還沒載入完');
    if (!j('#btn_A_plus我要問').length) throw new Error('找不到「A+我要問」按鈕（帳號沒有開放？）');
    // 1. 換病人
    send(id, { step: '載入病人資料' });
    await loadPt(j, mrn);
    // 2. A+我要問：頁面會展開所有「more..」並整理資料，最後打開提問視窗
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
    try { j('#dialog').dialog('close'); } catch (e) { /* 沒開就算了 */ }
    return text;
  }

  // A+（院內伺服器）回應是空的或傳一半斷掉：頁面會丟出「SyntaxError: Unexpected end of JSON input」。
  // 問 A+ 不會改到任何資料，所以關掉視窗、等一下同一位再問一次；還是不行才回報看得懂的訊息
  const BAD = /Unexpected end of (JSON )?input|Unexpected token|Unterminated string|is not valid JSON|JSON\.parse|parsererror/i;
  async function runRetry(id, mrn, q) {
    for (let n = 0; ; n++) {
      try { return await run(id, mrn, q); } catch (x) {
        const m = String(x && x.message || x);
        if (!BAD.test(m)) throw x;
        if (n) throw new Error('A+ 傳回的資料不完整（A+ 忙碌或連線中斷），已自動重試一次還是不行，請稍後再跑這位');
        try { window.jQuery('#dialog').dialog('close'); } catch (e) { /* 沒開就算了 */ }
        send(id, { step: 'A+ 資料傳一半斷掉，重試一次' });
        await sleep(3000);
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
    running = true;
    try {
      const text = d.cmd === 'probe' ? (await probe(String(d.mrn || '')), 'ok') : await runRetry(d.id, String(d.mrn || ''), String(d.q || ''));
      send(d.id, { done: true, text });
    } catch (x) {
      try { window.jQuery('#dialog').dialog('close'); } catch (e2) { /* ignore */ }
      send(d.id, { done: true, err: String(x && x.message || x) });
    } finally { running = false; }
  });
})();
