// 在頁面本身的 JS 環境 (MAIN world) 執行：
// 1. 攔截 fetch / XMLHttpRequest 的回應，把 JSON / XML 資料用 postMessage 交給 content.js（只讀，不修改請求）
// 2. 抓取期間（guard 開啟時）攔下「開新視窗」與 alert / confirm / prompt 跳窗，改為記錄，避免打開院內其他系統或卡住流程
(() => {
  if (window.__eprHooked) return;
  window.__eprHooked = true;

  const TAG = '__EPR_CAPTURE__';
  const MAX = 8 * 1024 * 1024;
  let pending = 0;
  let guard = false;

  const post = (type, data) => {
    try { window.postMessage({ [TAG]: true, type, ...data }, '*'); } catch (e) {}
  };
  const report = () => post('pending', { pending });

  window.addEventListener('message', e => {
    const d = e.data;
    if (d && d[TAG] && d.type === 'ctl') guard = !!d.guard;
  });

  // ---- 跳窗與開新視窗 ----
  const orig = { open: window.open, alert: window.alert, confirm: window.confirm, prompt: window.prompt };
  const noop = () => {};
  const fakeWin = {
    closed: false, opener: null, name: '', focus: noop, blur: noop, close: noop, postMessage: noop,
    addEventListener: noop, removeEventListener: noop, moveTo: noop, resizeTo: noop, print: noop,
    document: { write: noop, writeln: noop, open: noop, close: noop, body: null, title: '' },
    location: { href: '', assign: noop, replace: noop, reload: noop }
  };
  function sameOrigin(url) {
    try { return !url || new URL(url, location.href).origin === location.origin; } catch (e) { return false; }
  }
  window.open = function (url) {
    if (guard) {
      // 抓取期間不真的開新視窗：跨網域（其他系統）直接擋；同網域（本系統的明細）回報網址，
      // 由擷取程式在畫面外的隱藏框架載入並讀取內容（不會跑出新分頁、也不會被瀏覽器擋彈窗）
      if (!sameOrigin(url)) { post('blocked', { what: '開新視窗', url: String(url || '') }); return fakeWin; }
      let abs = ''; try { abs = new URL(url || '', location.href).href; } catch (e) {}
      if (abs) { post('popup', { url: abs }); return fakeWin; }
    }
    return orig.open.apply(this, arguments);
  };
  // 表單送出到新視窗（<form target="_blank">，醫院系統常用 POST 帶連線碼開明細）：
  // 抓取期間改送到畫面外的隱藏框架，讓擷取程式讀內容；跨網域（其他系統）直接擋
  let fseq = 0;
  function retarget(form) {
    if (!guard || !form || !form.getAttribute) return false;
    const tg = (form.getAttribute('target') || '').trim();
    if (!tg || /^_(self|top|parent)$/i.test(tg)) return false;
    try { if (window.document.querySelector('iframe[name="' + tg.replace(/"/g, '') + '"],frame[name="' + tg.replace(/"/g, '') + '"]')) return false; } catch (e) {}
    const action = form.action || window.location.href;
    if (!sameOrigin(action)) { post('blocked', { what: '表單開新視窗', url: String(action) }); return 'block'; }
    const name = '__eprcap' + (++fseq) + '_' + Date.now();
    const fr = window.document.createElement('iframe');
    fr.name = name; fr.setAttribute('data-epr-capture', '1');
    fr.style.cssText = 'position:fixed;left:-99999px;top:0;width:1200px;height:900px;border:0';
    window.document.documentElement.appendChild(fr);
    form.setAttribute('target', name);
    setTimeout(() => form.setAttribute('target', tg), 0);
    post('popup', { url: 'frame:' + name });
    return true;
  }
  const FS = window.HTMLFormElement.prototype.submit;
  window.HTMLFormElement.prototype.submit = function () {
    if (retarget(this) === 'block') return;
    return FS.apply(this, arguments);
  };
  window.addEventListener('submit', e => { if (retarget(e.target) === 'block') e.preventDefault(); }, true);
  // 程式動態產生、沒放進頁面的 <a target="_blank"> 直接 .click()：點擊事件不會經過頁面，另外攔
  const AC = window.HTMLAnchorElement.prototype.click;
  window.HTMLAnchorElement.prototype.click = function () {
    const tg = this.getAttribute('target') || '';
    if (guard && !this.isConnected && tg && !/^_(self|top|parent)$/i.test(tg)) {
      if (!sameOrigin(this.href)) { post('blocked', { what: '開新視窗', url: String(this.href || '') }); return; }
      post('popup', { url: this.href }); return;
    }
    return AC.apply(this, arguments);
  };
  window.alert = function (m) {
    if (guard) { post('dialog', { kind: 'alert', msg: String(m) }); return; }
    return orig.alert.apply(this, arguments);
  };
  window.confirm = function (m) {
    if (guard) { post('dialog', { kind: 'confirm', msg: String(m) }); return false; } // 一律取消，不執行任何動作
    return orig.confirm.apply(this, arguments);
  };
  window.prompt = function (m) {
    if (guard) { post('dialog', { kind: 'prompt', msg: String(m) }); return null; }
    return orig.prompt.apply(this, arguments);
  };

  // ---- 網路回應 ----
  function looksLikeData(ctype, text) {
    if (/json|xml/i.test(ctype || '')) return true;
    if (/html|javascript|css/i.test(ctype || '')) return false;
    return /^\s*([\[{]|<\?xml)/.test(text);
  }

  function record(url, method, status, ctype, text) {
    if (status >= 400) post('httpError', { url: String(url || ''), status });
    if (!text || text.length > MAX || !looksLikeData(ctype, text)) return;
    post('response', { url: String(url || ''), method: method || 'GET', status, ctype, text, time: Date.now() });
  }

  const ofetch = window.fetch;
  if (ofetch) {
    window.fetch = async function (input, init) {
      pending++; report();
      const method = (init && init.method) || (input && input.method) || 'GET';
      try {
        const res = await ofetch.apply(this, arguments);
        try {
          const c = res.clone();
          const ct = c.headers.get('content-type') || '';
          c.text().then(t => record(c.url || (input && input.url) || input, method, c.status, ct, t)).catch(() => {});
        } catch (e) {}
        return res;
      } finally {
        pending--; report();
      }
    };
  }

  const XO = XMLHttpRequest.prototype.open;
  const XS = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (m, u) {
    this.__epr = { m, u };
    return XO.apply(this, arguments);
  };
  XMLHttpRequest.prototype.send = function () {
    pending++; report();
    this.addEventListener('loadend', () => {
      pending--; report();
      try {
        const ct = this.getResponseHeader('content-type') || '';
        let t = null;
        if (this.responseType === '' || this.responseType === 'text') t = this.responseText;
        else if (this.responseType === 'json') t = JSON.stringify(this.response);
        record(this.responseURL || (this.__epr && this.__epr.u), this.__epr && this.__epr.m, this.status, ct, t);
      } catch (e) {}
    });
    return XS.apply(this, arguments);
  };
})();
