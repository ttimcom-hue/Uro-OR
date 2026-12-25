// EPR 病歷匯出 — content script（外掛模式）／書籤模式共用核心
(() => {
  const TAG = '__EPR_CAPTURE__';
  const IS_TOP = window === window.top;
  // 外掛模式 = 有 chrome.runtime.id；書籤模式 = 沒有（由 build.js 打包成書籤）
  const HAS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
  // 版本：build.js 會把下面的字換成打包時間；外掛直接載入 content.js 時改顯示外掛版本
  const EPR_BUILD = '__EPR_BUILD__';
  const BUILD_LABEL = !/^__/.test(EPR_BUILD) ? EPR_BUILD : HAS_EXT ? '外掛 ' + ((chrome.runtime.getManifest && chrome.runtime.getManifest().version) || '') : '開發版';
  if (!HAS_EXT) { if (window.__eprBookmarklet) { window.__eprBookmarklet.show(); return; } }

  // ---------- 子框架：只負責把攔截到的資料轉送給最上層 ----------
  if (!IS_TOP) {
    const FRAME_ID = Math.random().toString(36).slice(2);
    window.addEventListener('message', e => {
      if (e.source !== window || !e.data || !e.data[TAG] || e.data.__fwd || e.data.type === 'ctl') return;
      try { window.top.postMessage({ ...e.data, __fwd: true, frame: FRAME_ID }, '*'); } catch (err) {}
    });
    return;
  }

  // ---------- 設定 ----------
  const DEFAULTS = {
    menuSelector: '#topMenuOption .menuOption',   // 奇美 EPR 上方圖示選單
    subSelector: '',
    contentSelector: '',
    excludeSelector: 'nav.navbar, #topMenu, footer', // 擷取時排除（頁首查詢列、選單列、頁尾）
    summaryOnly: true,                               // 預設只抓彙總並逐筆點入
    allCampus: true,                                 // 每位病人先把「院區選擇」切到所有院區
    detailBtns: true,                                // 每一筆就診裡，自動點入明細按鈕
    trimRepeat: true,                                // 逐筆就診只保留與先前不同的文字（門診常是複製貼上）
    medSummary: true,                                // 跨就診合併用藥，做成「用藥彙整」表
    allYears: true,                                  // 自動切換所有年份範圍（1~7年、8~14年…），各範圍都抓
    cleanNoise: true,                                // 去除對病歷分析不重要的雜訊（空欄位、（無）區塊、身份證號、衛材…）
    dropSections: '衛材資料,醫療圖片,門診繪圖',          // 整段略過的區塊（■ 標題含這些字）
    detailCats: '住院,急診',                          // 只對這些類別的就診點入明細按鈕（門診的護理紀錄等不重要）
    trimMin: 40,                                     // 精簡重複：只省略 ≥ 這麼多字的重複行（短句每次都保留）
    yearSelect: '#selYearRange',                     // 年份範圍下拉選單
    skipVisits: '糖尿病,高血壓,疫苗,營養,飲食諮詢,長照,居家喘息,約檢,健康檢查', // 門診的診斷／科別含這些字 → 不點進明細（清單仍保留一行）
    keepVisits: '泌尿',                              // 例外：含這些字的就診一律完整抓（例如泌尿科）
    skipOnlyOutpatient: true,
    sparseVisits: '安寧,老年醫學,高齡醫學,居家醫療,居家照護',   // 這些科別的門診只抓最近一次和最早一次（長期例行回診，每次內容相近）                        // 只略過門診；住院、急診一律完整抓
    yearStopEmpty: true,                             // 已經找到資料後，遇到沒有紀錄的範圍就停止，不再往更久以前抓
    detailButtons: '完整版,病摘,醫囑,病程紀錄,病程,護理紀錄,護理,報告,明細,內容,ER Note,檢傷,評估紀錄',
    expandSelector: '.accordionTitle',               // 擷取前自動展開被收合的區塊
    blockSelector: '.panel',                         // 以區塊為單位去除重複內容
    patientInput: '#txtIpatient',                  // 批量：病歷號輸入欄
    searchBtn: '.patientSearchBtn',                  // 批量：查詢按鈕
    exclude: '登出,離開,關閉,列印,說明,首頁,登入,Logout,Exit,Print,Help',
    skipText: '施工中,建置中,建構中,開發中,維護中,尚未開放,暫停使用,敬請期待,Coming soon,Under construction',
    autoSkip: [],    // 曾經會開啟外部系統的選單（自動學習，下次預設不勾）
    maxLabel: 30,
    format: 'text',  // text（精簡文字，頁數最少、AI 好讀）| table（保留表格）
    delay: 3,        // 秒：每次點選之間的間隔（另加隨機 0~50%），避免對系統造成負擔
    quiet: 1.0,      // 秒：無網路請求且畫面無變動多久視為載入完成
    timeout: 25,     // 秒：單一項目最長等待
    maxErrors: 3,    // 連續錯誤幾次就自動停止
    target: 'copy',  // copy（複製貼到 Google 文件）| gdoc（直接上傳，需設定 OAuth）| html（下載）
    appendApi: false,
    folderId: '',
    research: false,       // 研究擷取：依規則一份文件一列，輸出 Excel（病歷號、日期、文件類型、全文）
    researchRules: '',     // 空白＝預設規則（EPR_RESEARCH.DEFAULT_RULES）
    researchAdt: '',       // 單一病人：ADT 開始日（空白＝從用藥自動推估）
    researchArpi: '',      // 單一病人：ARPI 開始日
    researchExport: null,  // 自訂 Excel 輸出的工作表、基本資料欄位與檢驗群組
    over8Years: false,     // 預設只抓 1-7 年；勾選才去撈 8-14 年、15-21 年…的就診紀錄
    accessReason: '',      // 調閱理由（空白＝研究用自動選「教學研究」、其他自動選「臨床業務」；'manual'＝手動點）
    researchFocus: true,   // 癌症精簡模式：只抓泌尿科、手術外科、血液腫瘤科、放腫，略過急診、他科與洗腎血管通路
    lastVisit: false       // 只抓最後一次就診日（不點進明細，僅讀彙總清單）
  };
  const OVERLAY_ID = 'epr-exporter-overlay';
  const state = {
    captures: [], capKeys: new Set(), capBytes: 0,
    pending: new Map(), lastActivity: Date.now(),
    running: false, stop: false, guard: false, drilling: false,
    observed: new WeakSet(), events: [], seenBlocks: new Map(), curTitle: '',
    meds: [], medSig: new Set(), popups: [], mutN: 0, dupDropped: 0, lastClickAt: 0, delayMul: 1, cleanStreak: 0
  };

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const LS_KEY = 'eprExporterSettings';
  const getSettings = async () => {
    let saved = {};
    if (HAS_EXT) saved = (await chrome.storage.local.get('settings')).settings || {};
    else try { saved = JSON.parse(localStorage.getItem(LS_KEY) || '{}'); } catch (e) {}
    return { ...DEFAULTS, ...saved };
  };
  const saveSettings = async patch => {
    const s = { ...(await getSettings()), ...patch };
    if (HAS_EXT) await chrome.storage.local.set({ settings: s });
    else try { localStorage.setItem(LS_KEY, JSON.stringify(s)); } catch (e) {}
  };
  const splitList = str => String(str || '').split(/[,，、]/).map(x => x.trim()).filter(Boolean);

  // ---------- 接收攔截到的資料與事件 ----------
  window.addEventListener('message', e => {
    const d = e.data;
    if (!d || !d[TAG]) return;
    const fid = d.frame || 'top';
    if (d.type === 'pending') {
      state.pending.set(fid, d.pending);
      state.lastActivity = Date.now();
    } else if (d.type === 'response') {
      state.lastActivity = Date.now();
      const key = d.url + '|' + d.text.length + '|' + d.text.slice(0, 300);
      if (state.capKeys.has(key) || state.capBytes > 150e6) return;
      state.capKeys.add(key);
      state.capBytes += d.text.length;
      state.captures.push({ url: d.url, method: d.method, status: d.status, text: d.text, time: d.time });
    } else if (d.type === 'popup') {
      if (state.guard && d.url && !state.popups.includes(d.url)) state.popups.push(d.url);   // 同網域新視窗：之後改在隱藏框架擷取
    } else if (d.type === 'blocked') {
      logEvent('blocked', `已阻擋${d.what}：${shortUrl(d.url)}`);
    } else if (d.type === 'dialog') {
      logEvent('dialog', `已攔下系統${d.kind === 'confirm' ? '確認' : '提示'}視窗：${d.msg.slice(0, 150)}`);
    } else if (d.type === 'httpError') {
      logEvent('http', `系統回應錯誤 ${d.status}：${shortUrl(d.url)}`, d.status);
    }
  });

  function logEvent(kind, msg, status) {
    state.events.push({ kind, msg, status, item: state.curTitle, time: Date.now() });
  }
  function shortUrl(u) {
    try { const x = new URL(u, location.href); return (x.origin === location.origin ? '' : x.host) + x.pathname; } catch (e) { return String(u).split('?')[0]; }
  }

  // ---------- 抓取期間的保護：不開新視窗、不跳警示 ----------
  // 背景執行保護：分頁被切到背景或被視窗蓋住時，瀏覽器會把計時器降到每分鐘一次。
  // 抓取期間放一段無聲音訊＋持有 Web Lock＋螢幕喚醒鎖，瀏覽器就不會降速；並在誤關分頁時提示。
  const keep = { ac: null, lockRelease: null, wake: null };
  function onBeforeUnload(e) { e.preventDefault(); e.returnValue = ''; return ''; }
  function keepAlive(on) {
    try {
      if (on) {
        window.addEventListener('beforeunload', onBeforeUnload);
        try {
          const AC = window.AudioContext || window.webkitAudioContext;
          if (AC && !keep.ac) {
            keep.ac = new AC(); const o = keep.ac.createOscillator(), g = keep.ac.createGain();
            g.gain.value = 0.00001; o.connect(g); g.connect(keep.ac.destination); o.start();
            if (keep.ac.state === 'suspended') keep.ac.resume().catch(() => {});
          }
        } catch (e) {}
        try {
          if (navigator.locks && !keep.lockRelease) {
            navigator.locks.request('epr-exporter-keepalive', () => new Promise(r => { keep.lockRelease = r; })).catch(() => {});
          }
        } catch (e) {}
        try {
          if (navigator.wakeLock) navigator.wakeLock.request('screen').then(w => { if (state.guard) keep.wake = w; else w.release(); }).catch(() => {});
        } catch (e) {}
      } else {
        window.removeEventListener('beforeunload', onBeforeUnload);
        try { if (keep.ac) keep.ac.close(); } catch (e) {} keep.ac = null;
        try { if (keep.lockRelease) keep.lockRelease(); } catch (e) {} keep.lockRelease = null;
        try { if (keep.wake) keep.wake.release(); } catch (e) {} keep.wake = null;
      }
    } catch (e) {}
  }
  function setGuard(on) {
    state.guard = on;
    keepAlive(on);
    for (const d of allDocs()) {
      try { d.defaultView.postMessage({ [TAG]: true, type: 'ctl', guard: on }, '*'); } catch (e) {}
    }
  }
  function blockLinks(e) {
    if (!state.guard || !e.target.closest) return;
    const a = e.target.closest('a[href], area[href]');
    if (!a || a.closest('#' + OVERLAY_ID)) return;
    const href = a.getAttribute('href') || '';
    const newTab = !!(a.target && !/^_(self|top|parent)$/i.test(a.target));
    let external = false;
    if (/^https?:/i.test(a.href)) { try { if (new URL(a.href).origin !== location.origin) external = true; } catch (err) {} }
    if (/^(mailto|tel|file|ms-|vbscript):/i.test(href)) external = true;
    if (newTab && !external && /^https?:/i.test(a.href)) {   // 同網域的新分頁連結（例如急診明細）：不開分頁，改在隱藏框架擷取
      e.preventDefault();
      e.stopImmediatePropagation();
      if (!state.popups.includes(a.href)) state.popups.push(a.href);
      return;
    }
    if (newTab) external = true;
    if (external) {
      e.preventDefault();
      e.stopImmediatePropagation();
      logEvent('blocked', `已阻擋開啟連結：${shortUrl(a.href)}`);
    }
  }

  // ---------- DOM 工具 ----------
  function observe(doc) {
    if (state.observed.has(doc)) return;
    state.observed.add(doc);
    try {
      new MutationObserver(muts => {
        if (muts.some(m => !(m.target.closest && m.target.closest('#' + OVERLAY_ID)))) { state.lastActivity = Date.now(); state.mutN += muts.length; }
      }).observe(doc, { childList: true, subtree: true, characterData: true });
      doc.addEventListener('click', blockLinks, true);
    } catch (e) {}
  }

  function allDocs(root = document, out = []) {
    out.push(root);
    observe(root);
    if (!HAS_EXT && typeof installHook === 'function') { try { installHook(root.defaultView); } catch (e) {} }
    for (const f of root.querySelectorAll('iframe,frame')) {
      try { const d = f.contentDocument; if (d && d.body) allDocs(d, out); } catch (e) {}
    }
    return out;
  }

  function visible(el) {
    if (!el.getClientRects().length) return false;
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);
    return cs.visibility !== 'hidden' && cs.display !== 'none' && cs.opacity !== '0';
  }

  const textOf = el => (el.innerText || el.textContent || '').trim().replace(/\s+/g, ' ');
  const TIP_ATTRS = ['title', 'aria-label', 'data-original-title', 'data-title', 'data-tooltip', 'mattooltip', 'ng-reflect-message', 'alt'];
  function tipOf(el) {
    for (const node of [el, ...el.querySelectorAll('*')]) {
      for (const a of TIP_ATTRS) { const v = node.getAttribute && node.getAttribute(a); if (v && v.trim()) return v.trim(); }
    }
    return '';
  }
  // 只有圖示沒有文字的選單：依序用 tooltip、圖示名稱當標籤
  function label(el) {
    const t = textOf(el);
    if (t) return t;
    const tip = tipOf(el);
    if (tip) return tip;
    const icon = el.querySelector('i[class*="fa-"], span[class*="fa-"]');
    if (icon) {
      const name = [...icon.classList].find(c => /^fa-/.test(c) && !/^fa-(solid|regular|light|brands|fw|lg|\dx)$/.test(c));
      if (name) return '[' + name.slice(3) + ']';
    }
    const img = el.querySelector('img');
    if (img && img.src) return '[' + img.src.split('/').pop().split('?')[0].replace(/\.\w+$/, '') + ']';
    return '';
  }
  const isIconLabel = t => /^\[.*\]$/.test(t);

  function cssPath(el) {
    const parts = [];
    const root = el.ownerDocument.documentElement;
    while (el && el.nodeType === 1 && el !== root) {
      if (el.id && !/\d{3,}|^ng-|^mat-/.test(el.id)) { parts.unshift('#' + CSS.escape(el.id)); break; }
      const tag = el.tagName.toLowerCase();
      const p = el.parentElement;
      if (!p) { parts.unshift(tag); break; }
      const same = [...p.children].filter(c => c.tagName === el.tagName);
      parts.unshift(same.length > 1 ? `${tag}:nth-of-type(${same.indexOf(el) + 1})` : tag);
      el = p;
    }
    return parts.join(' > ');
  }

  const DYN_CLASS = /^(ng-|cdk-|mat-focus|active|selected|hover|focus|open|current|is-|router-link|show|in$|collapsed|expanded|disabled)/i;
  function signature(el) {
    const cls = [...el.classList].filter(c => !DYN_CLASS.test(c));
    return el.tagName.toLowerCase() + cls.map(c => '.' + CSS.escape(c)).join('');
  }

  const CLICKABLE = 'a,li,[role=menuitem],[role=treeitem],[role=tab],[role=option],[role=row],button,[ng-click],[onclick],tr,td';

  // 祖先的「穩定」選擇器（優先用 id，其次用非動態的 class），不含 nth-of-type，才能跨多個表格/區塊比對
  function stableSel(el) {
    if (el.id && !/\d{3,}|^ng-|^mat-|^cdk/.test(el.id)) return '#' + CSS.escape(el.id);
    const cls = [...el.classList].filter(k => !DYN_CLASS.test(k) && !/^(col-|row$|container-fluid$|ng-|mat-|cdk)/.test(k));
    if (cls.length) return el.tagName.toLowerCase() + '.' + CSS.escape(cls[0]);
    return null;
  }

  // 使用者點一個就診列 → 推導出能選到「所有同類列（含門診/急診/住院各表）」的 CSS 選擇器
  function selectorFromExample(target) {
    let item = target.closest(CLICKABLE);
    let ptr = null;
    for (let e = target; e && e !== e.ownerDocument.body; e = e.parentElement) {
      if (e.ownerDocument.defaultView.getComputedStyle(e).cursor !== 'pointer') break;
      ptr = e;
    }
    if (ptr && (!item || ptr.contains(item))) item = ptr;
    item = item || target;
    // 點到儲存格時，改以整列為單位
    if (/^T[DH]$/.test(item.tagName) && item.parentElement &&
        [...item.parentElement.children].filter(c => label(c)).length >= 2) item = item.parentElement;
    const sig = signature(item);
    const doc = item.ownerDocument;
    // 從內往外找「有穩定 id/class」的祖先，挑能比對到最多同類列的那個（才能涵蓋每一次就診、各個分類表）
    let anchorEl = null, anchorCount = 1;
    for (let c = item.parentElement; c && c !== doc.documentElement; c = c.parentElement) {
      if (c.tagName === 'BODY') break;
      const sel = stableSel(c);
      if (!sel) continue;
      let n = 0;
      try { n = c.querySelectorAll(sig).length; } catch (e) {}
      if (n >= 2 && n >= anchorCount) { anchorEl = c; anchorCount = n; } // 取最包含的穩定容器
    }
    if (anchorEl) return `${stableSel(anchorEl)} ${sig}`;
    // 退而求其次：用 cssPath 的祖先；再不行就只用 sig（findItems 會再過濾）
    let c = item.parentElement, best = null;
    while (c && c !== doc.body && c !== doc.documentElement) {
      if (c.querySelectorAll(sig).length >= 2) best = c;
      c = c.parentElement;
    }
    return best ? `${cssPath(best)} ${sig}` : sig;
  }

  // 找出所有選單（或子項目）元素
  function findItems(selector, s, { autoLeft = false } = {}) {
    const ex = splitList(s.exclude);
    let els = [];
    for (const d of allDocs()) {
      let list;
      try { list = d.querySelectorAll(selector || 'a,[role=menuitem],[role=treeitem],[role=tab],li,button,[ng-click],[onclick]'); }
      catch (e) { throw new Error('CSS 選擇器格式錯誤：' + selector); }
      for (const el of list) {
        if (el.closest('#' + OVERLAY_ID) || !visible(el)) continue;
        const t = label(el);
        if (!t || t.length > s.maxLabel || ex.some(x => t === x || t.includes(x))) continue;
        if (autoLeft) {
          const r = absRect(el);
          if (r.left > window.innerWidth * 0.35 || r.width > window.innerWidth * 0.4) continue;
        }
        els.push(el);
      }
    }
    const set = new Set(els);
    els = els.filter(el => ![...set].some(o => o !== el && el.contains(o)));
    const counts = {};
    return els.map(el => {
      const t = label(el);
      counts[t] = (counts[t] || 0) + 1;
      return { el, label: t, n: counts[t] };
    });
  }

  function absRect(el) {
    const r = el.getBoundingClientRect();
    let left = r.left, top = r.top, w = el.ownerDocument.defaultView;
    while (w !== window && w.frameElement) {
      const fr = w.frameElement.getBoundingClientRect();
      left += fr.left; top += fr.top; w = w.parent;
    }
    return { left, top, width: r.width, height: r.height };
  }

  const itemKey = x => x.label + '#' + x.n;
  // 偵測選單，並標記：施工中、曾開啟外部系統 → 預設不勾
  function menuItems(s) {
    const skipWords = splitList(s.skipText);
    return findItems(s.menuSelector, s, { autoLeft: !s.menuSelector }).map(x => {
      const tip = tipOf(x.el) + ' ' + x.label;
      const construction = skipWords.some(w => tip.toLowerCase().includes(w.toLowerCase()));
      const external = (s.autoSkip || []).includes(itemKey(x));
      return { ...x, note: construction ? '施工中' : external ? '外部系統' : '' };
    });
  }

  function commonAncestor(els) {
    if (!els.length) return null;
    let a = els[0].parentElement;
    while (a && !els.every(e => e.ownerDocument !== a.ownerDocument || a.contains(e))) a = a.parentElement;
    return a;
  }

  function flash(els, color = '#ff5722', ms = 2500) {
    const saved = els.map(el => [el, el.style.outline, el.style.outlineOffset]);
    els.forEach(el => { el.style.outline = `2px solid ${color}`; el.style.outlineOffset = '-2px'; });
    setTimeout(() => saved.forEach(([el, o, off]) => { el.style.outline = o; el.style.outlineOffset = off; }), ms);
  }

  // ---------- 進度面板 ----------
  function overlay(html, { done = false } = {}) {
    let o = document.getElementById(OVERLAY_ID);
    if (!o) {
      o = document.createElement('div');
      o.id = OVERLAY_ID;
      o.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483647;background:#1e293b;color:#fff;' +
        'font:13px/1.5 "Microsoft JhengHei",sans-serif;padding:12px 14px;border-radius:8px;max-width:400px;max-height:calc(100vh - 32px);overflow:auto;box-sizing:border-box;box-shadow:0 4px 16px #0006';
      document.documentElement.appendChild(o);
    }
    o.innerHTML = `<div style="font-weight:bold;margin-bottom:4px">📋 病歷匯出 <span style="font-weight:normal;font-size:11px;color:#94a3b8">版本 ${BUILD_LABEL}</span></div>${state.newer && !state.running ? `<div style="font-size:12px;color:#fbbf24;margin-bottom:4px">⚠ 已有新版（${esc(state.newer)}）：請重新整理這個病歷頁面再按書籤，才會用到新版</div>` : ''}<div class="msg">${html}</div>
      <div style="margin-top:8px;text-align:right">${done ? '<button data-a="close">關閉</button>' : state.running ? '<button data-a="stop">停止（保留已抓取內容）</button>' : ''}</div>`;
    o.querySelectorAll('button[data-a]').forEach(b => {
      b.style.cssText = 'background:#e2e8f0;border:0;border-radius:4px;padding:3px 10px;cursor:pointer;color:#000';
      b.onclick = () => { if (b.dataset.a === 'stop') { state.stop = true; b.textContent = '停止中…'; } else o.remove(); };
    });
  }

  // ---------- 等待與點選 ----------
  async function waitIdle(s) {
    const start = Date.now();
    await sleep(400);
    while (Date.now() - start < s.timeout * 1000) {
      const busy = [...state.pending.values()].some(v => v > 0);
      if (!busy && Date.now() - state.lastActivity > s.quiet * 1000) return true;
      await sleep(200);
    }
    return false;
  }

  // 每次點選之間留間隔（另加隨機），避免操作過快造成系統錯誤
  // 兩次點擊「開始」之間至少間隔 delay 秒（含系統自己載入的時間）：載入花了 2 秒就只再等 1 秒，
  // 對系統的請求頻率不變、但總時間比「載入完再多等 delay 秒」短很多。遇到錯誤會自動放慢（delayMul）。
  async function pace(s, factor = 1) {
    const gap = s.delay * 1000 * factor * (state.delayMul || 1) * (1 + Math.random() * 0.5);
    const end = (state.lastClickAt || 0) + gap;
    while (Date.now() < end && !state.stop) await sleep(150);
  }

  function clickEl(el, alt) {
    state.lastActivity = Date.now();
    state.lastClickAt = Date.now();
    try { el.scrollIntoView({ block: 'center' }); } catch (e) {}
    const opts = { bubbles: true, cancelable: true, view: el.ownerDocument.defaultView };
    if (alt) {   // 備用：完整的指標事件序列（有座標），並點最近的可點祖先
      const r = el.getBoundingClientRect(), o2 = { ...opts, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2, button: 0, pointerId: 1, isPrimary: true };
      const tgt = el.closest('button,a,[ng-click],[onclick],[role=button]') || el;
      for (const n of [el, tgt]) {
        try { n.dispatchEvent(new PointerEvent('pointerdown', o2)); } catch (e) {}
        n.dispatchEvent(new MouseEvent('mousedown', o2));
        try { n.dispatchEvent(new PointerEvent('pointerup', o2)); } catch (e) {}
        n.dispatchEvent(new MouseEvent('mouseup', o2));
        n.dispatchEvent(new MouseEvent('click', o2));
        if (tgt === el) break;
      }
      return;
    }
    el.dispatchEvent(new MouseEvent('mousedown', opts));
    el.dispatchEvent(new MouseEvent('mouseup', opts));
    el.click();
  }

  async function expandAll(s) {
    if (!s.expandSelector) return;
    let n = 0;
    for (const d of allDocs()) {
      let toggles = [];
      try { toggles = d.querySelectorAll(s.expandSelector); } catch (e) { return; }
      for (const t of toggles) {
        const h = t.getAttribute('href') || t.getAttribute('data-target') || '';
        const tgt = h.startsWith('#') ? d.getElementById(h.slice(1)) : null;
        if (tgt && !tgt.classList.contains('in') && !tgt.classList.contains('show') && visible(t)) {
          clickEl(t); n++;
          await sleep(400);
        }
      }
    }
    if (n) await waitIdle(s);
    for (const d of allDocs()) d.querySelectorAll('.panel-collapse.collapse:not(.in)').forEach(e => e.classList.add('in'));
  }

  // ---------- 頁面上的錯誤視窗：記錄後關閉 ----------
  const DIALOG_SEL = '.modal.in, .modal.show, .swal2-popup, .sweet-alert, .toast, .alert-danger, .mat-snack-bar-container, .mat-mdc-snack-bar-container, .mat-dialog-container, .mat-mdc-dialog-container, .ui-dialog, .layui-layer, [role=alertdialog]';
  const ERR_RE = /錯誤|異常|失敗|無法|逾時|請重新|請聯絡資訊室|error|exception|fail|timeout/i;
  const FATAL_RE = /登入|登出|重新登入|連線逾時|session|授權|權限|未授權|login|unauthori|forbidden|401|403/i;
  const s_exclude = () => 'nav.navbar, footer, #topMenu';
  function closeDialogs() {
    const found = [];
    for (const d of allDocs()) {
      for (const el of d.querySelectorAll(DIALOG_SEL)) {
        if (el.closest('#' + OVERLAY_ID) || !visible(el)) continue;
        const t = textOf(el).slice(0, 200);
        if (!t || !ERR_RE.test(t)) continue;   // 只處理錯誤／異常視窗；一般明細彈窗交給 closeOverlayModals 靜默關閉
        found.push(t);
        const btn = [...el.querySelectorAll('button, a, .close, [data-dismiss], [aria-label=Close]')]
          .find(b => /確定|關閉|OK|知道|取消|×|✕|close/i.test(textOf(b) + ' ' + (b.getAttribute('aria-label') || '') + ' ' + b.className));
        if (btn) { try { btn.click(); } catch (e) {} } else el.style.display = 'none';
      }
      // 自製的浮動提示窗（例如「注意：系統異常，請聯絡資訊室」）：固定位置、內容含錯誤字眼
      const seen = new Set(found);
      for (const el of d.querySelectorAll('body > *, body > * > *, body > * > * > *, body > * > * > * > *')) {
        if (el.closest('#' + OVERLAY_ID) || !visible(el)) continue;
        const cs = d.defaultView.getComputedStyle(el);
        if (cs.position !== 'fixed' && cs.position !== 'absolute') continue;
        if (cs.position === 'absolute' && !(parseInt(cs.zIndex, 10) >= 100)) continue;
        const t = textOf(el).slice(0, 200);
        if (!t || t.length > 300 || !ERR_RE.test(t) || seen.has(t)) continue;
        if (el.closest(s_exclude())) continue;
        seen.add(t); found.push(t);
        const btn = [...el.querySelectorAll('button, a, .close, [data-dismiss], [aria-label=Close]')]
          .find(x => /確定|關閉|OK|知道|×|✕|close/i.test(textOf(x) + ' ' + (x.getAttribute('aria-label') || '') + ' ' + x.className));
        if (btn) { try { btn.click(); } catch (e) {} } else el.style.display = 'none';
      }
      d.querySelectorAll('.modal-backdrop').forEach(b => b.remove());
      if (d.body) d.body.classList.remove('modal-open');
    }
    return found;
  }

  // ---------- 擷取內容 ----------
  const DROP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'LINK', 'META', 'SVG', 'CANVAS', 'BUTTON', 'VIDEO', 'AUDIO', 'OBJECT', 'EMBED', 'IMG', 'PICTURE']);
  const HEAD_SEL = '.panel-heading, .accordionTitle, .panel-title, legend, caption';
  const LABEL_SEL = '.tableTitle, .tableTitle2, th[scope=row], dt';
  const isHidden = el => { const cs = el.ownerDocument.defaultView.getComputedStyle(el); return cs.display === 'none' || cs.visibility === 'hidden'; };
  const isBlock = (el, cs) => /^(block|flex|grid|list-item|table|table-row)/.test(cs.display) || /^(P|DIV|LI|H[1-6]|TR|UL|OL|SECTION|ARTICLE|DL|DT|DD|PRE)$/.test(el.tagName.toUpperCase());

  // 區塊去重：同樣內容的區塊（例如每一頁都重複出現的清單）只保留第一次
  function dedupeBlock(el, s) {
    if (!s.blockSelector) return null;
    let match = false;
    try { match = el.matches(s.blockSelector); } catch (e) {}
    if (!match) return null;
    const t = textOf(el);
    if (t.length < 60) return null;
    const head = el.querySelector(HEAD_SEL);
    const name = head ? textOf(head).slice(0, 30) : t.slice(0, 20);
    if (state.seenBlocks.has(t)) { if (state.drilling) { state.dupDropped++; return ''; } return `（「${name}」內容同「${state.seenBlocks.get(t)}」，略）`; }
    state.seenBlocks.set(t, state.curTitle);
    return null;
  }

  // ===== 精簡文字格式（預設）：表格轉成 Markdown 表格、欄位轉成「名稱：內容」 =====
  function serText(root, skip, s) {
    const out = [];
    let line = '';
    const flush = () => { const t = line.replace(/[ \t 　]+/g, ' ').trim(); if (t) out.push(t); line = ''; };
    const softFlush = () => { if (!/[：:]\s*$/.test(line)) flush(); };

    const walk = (node, pre) => {
      if (node.nodeType === 3) {
        const v = node.nodeValue;
        if (!pre) { line += v.replace(/\s+/g, ' '); return; }
        const parts = v.split(/\r?\n/);
        parts.forEach((p, i) => { line += p; if (i < parts.length - 1) flush(); });
        return;
      }
      if (node.nodeType !== 1) return;
      const el = node, tag = el.tagName.toUpperCase();
      if (skip.has(el) || DROP.has(tag) || el.id === OVERLAY_ID || isHidden(el)) return;
      const cs = el.ownerDocument.defaultView.getComputedStyle(el);

      if (tag === 'IFRAME' || tag === 'FRAME') {
        flush();
        try { const d = el.contentDocument; if (d && d.body) walk(d.body, false); } catch (e) { out.push('[跨網域框架，無法讀取]'); }
        flush(); return;
      }
      if (tag === 'INPUT') {
        const ty = (el.type || '').toLowerCase();
        if (ty === 'checkbox' || ty === 'radio') line += el.checked ? '☑' : '☐';
        else if (!['hidden', 'button', 'submit', 'reset', 'image', 'file', 'password'].includes(ty) && el.value) line += ' ' + el.value + ' ';
        return;
      }
      if (tag === 'SELECT') { if (el.selectedOptions && el.selectedOptions[0]) line += ' ' + el.selectedOptions[0].text + ' '; return; }
      if (tag === 'TEXTAREA') { flush(); el.value.split(/\r?\n/).forEach(l => { line = l; flush(); }); return; }
      if (tag === 'BR') { flush(); return; }
      if (tag === 'TABLE') { flush(); if (state.drilling && looksLikeVisitList(el)) return; out.push(...tableText(el, skip, s)); return; }

      const dup = dedupeBlock(el, s);
      if (dup !== null) { flush(); if (dup) out.push(dup); return; }

      if (el.matches(HEAD_SEL) || /^H[1-6]$/.test(tag)) {
        const t = textOf(el);
        if (t) { flush(); out.push('■ ' + t); }
        return;
      }
      if (el.matches(LABEL_SEL)) { flush(); line = textOf(el) + '：'; return; }

      // 兩個短欄位上下排列（例如「病歷號」／「12341234」）→ 合併成一行
      const kids = [...el.children].filter(c => !isHidden(c));
      if (kids.length === 2 && !/^(UL|OL|TR|TBODY|THEAD|SELECT)$/.test(tag) && kids.every(k => /^(DIV|SPAN|LABEL|B|STRONG|DT|DD)$/.test(k.tagName.toUpperCase()) && !k.children.length) &&
          [...el.childNodes].every(n => n.nodeType !== 3 || !n.nodeValue.trim())) {
        const a = textOf(kids[0]), b = textOf(kids[1]);
        if (a && b && a.length <= 14 && b.length <= 80) { flush(); out.push(`${a}：${b}`); return; }
      }

      const block = isBlock(el, cs);
      if (block) softFlush();
      if (tag === 'LI') line += '・';
      const isPre = pre || /pre/.test(cs.whiteSpace);
      for (const c of el.childNodes) walk(c, isPre);
      if (block) flush();
      else if (cs.display === 'table-cell') line += ' ';
    };
    walk(root, false);
    flush();
    return out.filter((l, i) => l !== out[i - 1]); // 移除連續重複行
  }

  function cellText(cell, skip, s) {
    return serText(cell, skip, { ...s, blockSelector: '' }).join(' / ').replace(/\|/g, '／').trim();
  }

  // 表格：刪空白列與空白欄；有標題列 → Markdown 表格；兩欄 → 「名稱：內容」
  function tableMatrix(table, skip, s, cellFn) {
    const rows = [...table.rows].filter(r => !isHidden(r) && !skip.has(r));
    let m = rows.map(r => ({ head: [...r.cells].every(c => c.tagName === 'TH'), cells: [...r.cells].filter(c => !isHidden(c)).map(c => cellFn(c)) }));
    m = m.filter(r => r.cells.some(c => c));
    if (!m.length) return m;
    const width = Math.max(...m.map(r => r.cells.length));
    if (!table.querySelector('[colspan],[rowspan]')) {
      const keep = [...Array(width).keys()].filter(i => m.some(r => !r.head && r.cells[i]) || m.every(r => r.head));
      m = m.map(r => ({ ...r, cells: keep.map(i => r.cells[i] || '') }));
    }
    return m;
  }

  function tableText(table, skip, s) {
    const m = tableMatrix(table, skip, s, c => cellText(c, skip, s));
    if (!m.length) return [];
    const width = Math.max(...m.map(r => r.cells.length));
    if (width === 1) return m.map(r => r.cells[0]);
    if (width === 2 && !m.some(r => r.head)) return m.map(r => r.cells[0] && r.cells[1] ? `${r.cells[0]}：${r.cells[1]}` : r.cells.join(''));
    const lines = [];
    m.forEach((r, i) => {
      lines.push('| ' + r.cells.join(' | ') + ' |');
    });
    return lines;
  }

  // ===== 表格格式：保留表格，但縮小字級、去空白欄列、移除多餘外框 =====
  function ser(node, skip, s, pre = false) {
    if (node.nodeType === 3) {
      const v = node.nodeValue;
      if (!pre && !v.trim()) return v.includes('\n') ? '' : ' ';
      const t = esc(pre ? v : v.replace(/\s+/g, ' '));
      return pre ? t.replace(/\r?\n/g, '<br>') : t;
    }
    if (node.nodeType !== 1) return '';
    const el = node, tag = el.tagName.toUpperCase();
    if (skip.has(el) || DROP.has(tag) || el.id === OVERLAY_ID || isHidden(el)) return '';
    const cs = el.ownerDocument.defaultView.getComputedStyle(el);

    if (tag === 'IFRAME' || tag === 'FRAME') {
      try { const d = el.contentDocument; return d && d.body ? ser(d.body, skip, s) : ''; }
      catch (e) { return '<p>[跨網域框架，無法讀取]</p>'; }
    }
    if (tag === 'INPUT') {
      const ty = (el.type || '').toLowerCase();
      if (ty === 'checkbox' || ty === 'radio') return el.checked ? '☑' : '☐';
      if (['hidden', 'button', 'submit', 'reset', 'image', 'file', 'password'].includes(ty)) return '';
      return el.value ? ` ${esc(el.value)} ` : '';
    }
    if (tag === 'TEXTAREA') return el.value ? `<p>${esc(el.value).replace(/\r?\n/g, '<br>')}</p>` : '';
    if (tag === 'SELECT') return el.selectedOptions && el.selectedOptions[0] ? ` ${esc(el.selectedOptions[0].text)} ` : '';
    if (tag === 'BR') return '<br>';
    if (tag === 'TABLE') {
      if (state.drilling && looksLikeVisitList(el)) return '';
      const m = tableMatrix(el, skip, s, c => [...c.childNodes].map(n => ser(n, skip, s)).join('').trim().replace(/^<div>([\s\S]*)<\/div>$/, '$1'));
      if (!m.length) return '';
      return '<table border="1" cellpadding="2" cellspacing="0" style="border-collapse:collapse;font-size:9pt">' +
        m.map(r => '<tr>' + r.cells.map(c => r.head ? `<th>${c}</th>` : `<td>${c}</td>`).join('') + '</tr>').join('') + '</table>';
    }
    const dup = dedupeBlock(el, s);
    if (dup !== null) return dup ? `<p>${esc(dup)}</p>` : '';
    if (el.matches(HEAD_SEL) || /^H[1-6]$/.test(tag)) { const t = textOf(el); return t ? `<p><b>■ ${esc(t)}</b></p>` : ''; }
    if (el.matches(LABEL_SEL)) { const t = textOf(el); return t ? `<b>${esc(t)}：</b>` : ''; }

    const isPre = pre || /pre/.test(cs.whiteSpace);
    const parts = [...el.childNodes].map(c => ser(c, skip, s, isPre)).filter(x => x && x.trim());
    const inner = parts.join('');
    if (!inner.replace(/<br>|&nbsp;|\s/g, '')) return '';
    if (/^(UL|OL|LI|B|STRONG|I|EM|U|SUB|SUP|PRE|P)$/.test(tag)) { const t = tag.toLowerCase(); return `<${t}>${inner}</${t}>`; }
    if (isBlock(el, cs)) {
      // 只包一層的 div 直接展開，避免層層縮排
      if (parts.length === 1 && /^<(div|p|table|ul|ol)/.test(parts[0])) return parts[0];
      return `<div>${inner}</div>`;
    }
    if (cs.display === 'table-cell') return `${inner} `;
    if (parseInt(cs.fontWeight, 10) >= 600) return `<b>${inner}</b>`;
    return inner;
  }

  // 圖示選單沒有文字時，用新畫面的第一個標題當章節名稱
  function pageTitle(s) {
    const skipSel = s.excludeSelector || 'nav,footer';
    for (const d of allDocs()) {
      for (const h of d.querySelectorAll('.accordionTitle, .panel-heading, .panel-title, h1, h2, h3, h4, legend')) {
        if (h.closest(skipSel) || h.closest('#' + OVERLAY_ID) || !visible(h)) continue;
        const t = textOf(h);
        if (t && t.length <= 40) return t;
      }
    }
    return '';
  }

  function contentRoots(s, skip) {
    if (s.excludeSelector) for (const d of allDocs()) { try { d.querySelectorAll(s.excludeSelector).forEach(e => skip.add(e)); } catch (e) {} }
    if (s.contentSelector) {
      const roots = [];
      for (const d of allDocs()) { try { roots.push(...d.querySelectorAll(s.contentSelector)); } catch (e) {} }
      if (roots.length) return roots;
    }
    return [document.body];
  }

  // 去除對病歷分析不重要的雜訊（文字格式）：空白欄位、（無）區塊、衛材/醫療圖片/繪圖整段、
  // 身份證號/國籍/人體試驗等欄位、申報代碼、「本欄位自…啟用」的空備註、NaN-aN-aN（住院中）
  const DROP_RES = [/^申報(疾病|處置)代碼$/, /^(身份證號|國籍|人體試驗)：/, /^讀卡日期/, /^聯結醫療圖片或影音$/,
    /^無[^，。：|\s]{2,16}(資料|紀錄|病摘|圖片|繪圖)(（簡易版）)?$/, /^■ .*（無）$/, /： ?無 \[本欄位自\(.*\)啟用!!\]$/];
  const DROP_ROW = /鑑定費|診斷証明書|診斷證明書|婦女子宮頸抹片採樣/;
  function cleanLines(lines, s) {
    if (s.cleanNoise === false || !Array.isArray(lines)) return lines;
    const secDrop = splitList(s.dropSections);
    const out = []; let skipping = false, skipForm = false;
    for (let i = 0; i < lines.length; i++) {
      const l = lines[i].replace(/NaN-aN-aN/g, '住院中'), t = l.trim();
      if (!t) continue;
      // 「■ 注意」（查無資料）後面接的「調閱理由」勾選表單與法規提醒：整段是雜訊，吃到下一個標題為止
      if (/^■ 注意/.test(t)) { skipForm = true; continue; }
      if (skipForm) { if (/^(■|【)/.test(t)) skipForm = false; else continue; }
      if (/^・(醫療法第72條|病歷資訊管理室定期稽核)/.test(t) || /^(病 歷 號|院區選擇|調閱理由)$/.test(t)) continue;
      // 調閱目的勾選框（☐ 臨床業務、☐ 教學研究…）：沒勾的框與它的標籤都不要
      if (/^[☐☑]$/.test(t)) continue;
      if (/^(臨床業務|教學研究|法院調閱|醫療爭議|疾病通報|申報|癌登|疾病分類|病歷審查|保險業務|統計分析|電子病歷查閱|資訊室測試|其它)$/.test(t) && i > 0 && /^[☐☑]$/.test(lines[i - 1].trim())) continue;
      if (/^■ /.test(t)) { skipping = secDrop.some(k => t.includes(k)); if (skipping) continue; }
      else if (/^【/.test(t)) skipping = false;
      // 被略過的區塊只吃掉它自己的內容（表格列、「無…」說明行）；遇到其他文字就結束，避免把後面沒有標題的內容一起吞掉
      else if (skipping && !(t[0] === '|' || /^無/.test(t) || /^聯結醫療圖片/.test(t))) skipping = false;
      if (skipping) continue;
      if (DROP_RES.some(re => re.test(t))) continue;
      if (t[0] === '|' && DROP_ROW.test(t)) continue;
      if (/^[^：|]{1,25}：$/.test(t)) {                      // 空白欄位：下一行也是欄位標題／區塊標題才算空
        const nx = (lines[i + 1] || '').trim();
        if (!nx || /^(■|【)/.test(nx) || /^[^\s：|]{1,25}：/.test(nx)) continue;
      }
      out.push(l);
    }
    return out;
  }

  // 只算「原始文字」（比對有沒有變化用；blockSelector 關掉，沒有任何副作用，可重複呼叫）
  function rawOf(s, skipEls = []) {
    const skip = new Set(skipEls);
    const roots = contentRoots(s, skip);
    return cleanLines(roots.flatMap(r => serText(r, skip, { ...s, blockSelector: '' })), s).join('\n');
  }
  // 回傳 { raw: 原始文字（比對用）, body: 文字行陣列或 HTML }
  function snapshot(s, skipEls = []) {
    const skip = new Set(skipEls);
    const roots = contentRoots(s, skip);
    const raw = cleanLines(roots.flatMap(r => serText(r, skip, { ...s, blockSelector: '' })), s).join('\n');
    const body = s.format === 'table'
      ? roots.map(r => ser(r, skip, s)).join('<hr>')
      : cleanLines(roots.flatMap(r => serText(r, skip, s)), s);
    return { raw, body };
  }

  // ---------- JSON（API 附錄） ----------
  function tryParse(text) { try { return JSON.parse(text); } catch (e) { return undefined; } }
  function jsonLines(v, depth = 0) {
    if (typeof v === 'string' && /^\s*[\[{]/.test(v) && v.length > 2) { const p = tryParse(v); if (p !== undefined) return jsonLines(p, depth); }
    if (v === null || v === undefined || v === '') return [];
    if (typeof v !== 'object') return [String(v).replace(/\s+/g, ' ')];
    const flat = x => (x === null || x === undefined) ? '' : typeof x === 'object' ? JSON.stringify(x) : String(x).replace(/\s+/g, ' ').replace(/\|/g, '／');
    if (Array.isArray(v)) {
      if (!v.length) return ['(無資料)'];
      if (v.every(x => x && typeof x === 'object' && !Array.isArray(x))) {
        let keys = [...new Set(v.flatMap(Object.keys))];
        keys = keys.filter(k => v.some(x => flat(x[k]) !== ''));
        return ['| ' + keys.join(' | ') + ' |', ...v.map(x => '| ' + keys.map(k => flat(x[k])).join(' | ') + ' |')];
      }
      return v.flatMap(x => jsonLines(x, depth + 1).map(l => '・' + l));
    }
    return Object.keys(v).flatMap(k => {
      const sub = jsonLines(v[k], depth + 1);
      if (!sub.length) return [];
      return sub.length === 1 && !sub[0].startsWith('|') ? [`${k}：${sub[0]}`] : [`${k}：`, ...sub];
    });
  }

  // ---------- 簡易 ZIP（不壓縮，檔名 UTF-8）：批量一次下載成一個檔，不用每位病人各按一次儲存 ----------
  const ZIPLIB = (() => {
    const T = new Uint32Array(256);
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; T[n] = c >>> 0; }
    const crc = d => { let c = 0xFFFFFFFF; for (let i = 0; i < d.length; i++) c = T[(c ^ d[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
    return function build(files) {
      const d = new Date(), tm = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), dt = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
      const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
      const hdr = (sig, len) => { const b = new DataView(new ArrayBuffer(len)); b.setUint32(0, sig, true); return b; };
      for (const f of files) {
        const nm = enc.encode(f.name), data = enc.encode(f.text), c = crc(data), sz = data.length;
        const L = hdr(0x04034b50, 30); L.setUint16(4, 20, true); L.setUint16(6, 0x0800, true); L.setUint16(8, 0, true); L.setUint16(10, tm, true); L.setUint16(12, dt, true);
        L.setUint32(14, c, true); L.setUint32(18, sz, true); L.setUint32(22, sz, true); L.setUint16(26, nm.length, true); L.setUint16(28, 0, true);
        parts.push(new Uint8Array(L.buffer), nm, data);
        const C = hdr(0x02014b50, 46); C.setUint16(4, 20, true); C.setUint16(6, 20, true); C.setUint16(8, 0x0800, true); C.setUint16(10, 0, true); C.setUint16(12, tm, true); C.setUint16(14, dt, true);
        C.setUint32(16, c, true); C.setUint32(20, sz, true); C.setUint32(24, sz, true); C.setUint16(28, nm.length, true); C.setUint32(42, off, true);
        cen.push(new Uint8Array(C.buffer), nm); off += 30 + nm.length + sz;
      }
      const csz = cen.reduce((a, b) => a + b.length, 0), E = hdr(0x06054b50, 22);
      E.setUint16(8, files.length, true); E.setUint16(10, files.length, true); E.setUint32(12, csz, true); E.setUint32(16, off, true);
      return new Blob([...parts, ...cen, new Uint8Array(E.buffer)], { type: 'application/zip' });
    };
  })();
  function downloadZip(files, name) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(ZIPLIB(files));
    a.download = name;
    document.documentElement.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 8000);
  }

  // ---------- 組成文件 ----------
  function patientInfo() {
    const q = new URLSearchParams((location.hash.split('?')[1] || '') + '&' + location.search.slice(1));
    return { patient: q.get('ipatient') || q.get('chartno') || q.get('patient') || '', user: q.get('iuser') || '' };
  }
  // 以目前網址為樣板，只替換 ipatient（批量切換病人、回彙總都用這個，避免動到查詢欄引發錯誤視窗）
  function urlWithPatient(t, no) {
    const e = encodeURIComponent(no);
    if (/[?&]ipatient=/.test(t)) return t.replace(/([?&]ipatient=)[^&]*/, '$1' + e);
    const q = t.includes('#') ? t.split('#').pop() : (t.split('?')[1] || '');
    return t + (/[?&]/.test(q) ? '&' : (t.includes('#') ? '&' : '?')) + 'ipatient=' + e;
  }
  function buildPatientUrl(no) { return urlWithPatient(location.href, no); }

  // 記住使用者的病歷網址：每次在病歷頁開面板／開始抓取，就自動把目前網址（含最新的連線碼）存起來，
  // 之後只要輸入病歷號就能開，不用再複製貼上。存在病歷系統自己的網站（localStorage），不會上傳。
  const URL_KEY = 'epr:urlTemplate';
  function rememberUrl() {
    try { if (/[?&]ipatient=/.test(location.href)) { localStorage.setItem(URL_KEY, location.href); return true; } } catch (e) {}
    return false;
  }
  function savedUrl() { try { return localStorage.getItem(URL_KEY) || ''; } catch (e) { return ''; } }
  // 內建的病歷網址（使用者提供；iuser 要換成自己的人事號）。記住的網址（含最新連線碼）優先，沒有才用內建的
  const EPR_URL = (iuser, no) => `https://ykmrs2.chimei.org.tw/EPR/#/index?iuser=${encodeURIComponent(iuser)}&CC=Z0THzBXeMBg&ihosp=10&from=3000&ipatient=${encodeURIComponent(no)}`;
  const IUSER_KEY = 'epr:iuser';
  function myIuser() {
    let u = patientInfo().user; try { u = u || localStorage.getItem(IUSER_KEY) || ''; } catch (e) {}
    if (!u) { u = (prompt('第一次使用：請輸入你的人事號（例如 B12345），之後會記住') || '').trim().toUpperCase(); }
    if (u) try { localStorage.setItem(IUSER_KEY, u); } catch (e) {}
    return u;
  }
  function openChart(no) {
    let tpl = savedUrl() || (/[?&]ipatient=/.test(location.href) ? location.href : '');
    if (!tpl) { const u = myIuser(); if (!u) return '要先輸入人事號才能開病歷'; tpl = EPR_URL(u, ''); }
    window.open(urlWithPatient(tpl, no), '_blank');
    return '';
  }
  const sameBase = (a, b) => a.split('#')[0] === b.split('#')[0];
  // 目前清單的簡短指紋，用來判斷換病人後畫面有沒有更新
  function listSig(s) { try { return visitRows(s).slice(0, 4).map(r => r.label).join('|'); } catch (e) { return ''; } }
  // 改網址（只改 hash → Angular 換頁，不整頁重載，書籤程式還活著）導到某病人的彙總頁
  async function navTo(url, s, before) {
    if (!sameBase(url, location.href)) return false;        // 不同路徑會整頁重載、卸載書籤，不做
    if (url !== location.href) {
      location.href = url;
      try { window.dispatchEvent(new HashChangeEvent('hashchange')); } catch (e) {}
      state.lastActivity = Date.now();
    }
    await waitIdle(s);
    // 若有給基準指紋，最多再等幾秒讓清單換成新病人（換頁可能稍慢）
    if (before !== undefined) { const t0 = Date.now(); while (Date.now() - t0 < 4000 && listSig(s) === before && !state.stop) await sleep(200); }
    return true;
  }
  // 回到目前病人的彙總頁（逐筆點入後要回清單、或換病人後確定在彙總才抓到正確欄位）
  async function gotoSummary(s) {
    const no = patientInfo().patient;
    if (!no) return false;
    const url = buildPatientUrl(no);
    if (url === location.href) return false;                // 已經在彙總（同一個網址）
    const ok = await navTo(url, s);
    if (ok) await expandAll(s);
    return ok;
  }

  const linesToHtml = lines => lines.map(l => /^■ /.test(l) ? `<p style="margin:4px 0 0"><b>${esc(l)}</b></p>` : `<p style="margin:0">${esc(l)}</p>`).join('');
  const htmlToText = html => html.replace(/<br>/g, '\n').replace(/<\/(p|div|tr|li|h\d)>/g, '\n').replace(/<\/t[dh]>/g, ' | ').replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&amp;/g, '&').replace(/\n{3,}/g, '\n\n');

  function eventLines(skipped) {
    const lines = [];
    if (skipped.length) { lines.push('■ 略過的項目'); skipped.forEach(x => lines.push(`・${x.title}：${x.reason}`)); }
    const ev = state.events.filter((e, i, a) => a.findIndex(o => o.msg === e.msg && o.item === e.item) === i);
    if (ev.length) { lines.push('■ 過程中攔下的視窗與錯誤'); ev.slice(0, 200).forEach(e => lines.push(`・[${e.item || '—'}] ${e.msg}`)); }
    return lines;
  }

  function buildDocs(sections, skipped, s, patientOverride) {
    const info = patientInfo();
    const patient = patientOverride || info.patient;
    const user = info.user;
    const now = new Date();
    const stamp = now.toLocaleString('zh-TW', { hour12: false });
    const fileStamp = now.toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const baseName = `病歷匯出_${patient || '未知病歷號'}_${fileStamp}`;
    const asText = s.format !== 'table';

    const blocks = sections.map(sec => {
      const text = asText ? sec.body.join('\n') : htmlToText(sec.body);
      const html = asText ? linesToHtml(sec.body) : sec.body;
      return { title: sec.title, text: `【${sec.title}】\n${text || '(無內容)'}`, html: `<h2 style="font-size:13pt;margin:10px 0 4px">${esc(sec.title)}</h2>${html || '<p>(無內容)</p>'}` };
    });
    if (s.appendApi && state.captures.length) {
      const lines = state.captures.flatMap((c, i) => {
        const p = tryParse(c.text);
        return [`■ ${i + 1}. ${shortUrl(c.url)}`, ...(p !== undefined ? jsonLines(p) : [c.text.slice(0, 20000)])];
      });
      blocks.push({ title: '附錄：系統 API 原始資料', text: '【附錄：系統 API 原始資料】\n' + lines.join('\n'), html: '<h2 style="font-size:13pt">附錄：系統 API 原始資料</h2>' + linesToHtml(lines) });
    }
    const log = eventLines(skipped);
    if (log.length) blocks.push({ title: '擷取紀錄', text: '【擷取紀錄】\n' + log.join('\n'), html: '<h2 style="font-size:13pt">擷取紀錄</h2>' + linesToHtml(log) });

    // Google 文件單一檔約 100 萬字上限，依字數分割
    const LIMIT = 700000;
    const parts = [];
    let cur = [], len = 0;
    for (const b of blocks) {
      if (cur.length && len + b.text.length > LIMIT) { parts.push(cur); cur = []; len = 0; }
      cur.push(b); len += b.text.length;
    }
    if (cur.length) parts.push(cur);
    return parts.map((p, i) => {
      const name = parts.length > 1 ? `${baseName} (${i + 1}-${parts.length})` : baseName;
      const title = `病歷匯出${patient ? ' — 病歷號 ' + patient : ''}`;
      const meta = `匯出時間：${stamp}　工具版本：${BUILD_LABEL}${user ? '　匯出者：' + user : ''}${parts.length > 1 ? `　第 ${i + 1}/${parts.length} 份` : ''}`;
      const toc = '目錄：' + p.map((b, j) => `${j + 1}.${b.title}`).join('　');
      const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(name)}</title></head><body>` +
        `<div style="font-size:10pt;font-family:'Microsoft JhengHei',Arial,sans-serif"><h1 style="font-size:16pt">${esc(title)}</h1><p>${esc(meta)}</p><p>${esc(toc)}</p>` +
        p.map(b => b.html).join('') + '</div></body></html>';
      const text = `${title}\n${meta}\n${toc}\n\n` + p.map(b => b.text).join('\n\n');
      return { name, html, text };
    });
  }

  function download(doc, asText) {
    const blob = asText ? new Blob(['﻿' + doc.text], { type: 'text/plain;charset=utf-8' }) : new Blob([doc.html], { type: 'text/html;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = doc.name.replace(/^病歷匯出/, 'EPR').replace(/[^\w.()-]/g, '_') + (asText ? '.txt' : '.html');
    document.documentElement.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 5000);
  }

  async function exportDocs(sections, skipped, s) {
    const docs = buildDocs(sections, skipped, s);
    if (s.target === 'gdoc' && HAS_EXT) {
      overlay(`正在上傳到 Google 文件（${docs.length} 份）…`);
      const res = await chrome.runtime.sendMessage({ type: 'upload', docs: docs.map(d => ({ name: d.name, html: d.html })), folderId: s.folderId });
      if (res && res.ok) {
        overlay('✅ 完成！已建立 Google 文件：<br>' + res.files.map(f => `<a href="${esc(f.webViewLink)}" target="_blank" style="color:#93c5fd">${esc(f.name)}</a>`).join('<br>'), { done: true });
        return;
      }
      return finishPanel(docs, s, `⚠️ 直接上傳失敗（${esc(res ? res.error : '未知錯誤')}），請改用下方「複製」或「下載」。<br>`);
    }
    if (s.target === 'html') docs.forEach(d => download(d, s.format !== 'table'));
    finishPanel(docs, s);
  }

  // 完成畫面：一鍵複製 → 貼到 Google 文件；或下載檔案
  function finishPanel(docs, s, note = '') {
    const asText = s.format !== 'table';
    const sizeInfo = d => `約 ${Math.max(1, Math.round(d.text.length / 1000))} 千字`;
    const btns = docs.map((d, i) => `<div style="margin:6px 0"><b>${esc(d.name)}</b>（${sizeInfo(d)}）<br>
      <button data-copy="${i}">📋 複製並開啟 Google 文件</button> <button data-dl="${i}">⬇ 下載${asText ? '文字檔' : ' HTML'}</button></div>`).join('');
    overlay(`${note}✅ 擷取完成！${docs.length > 1 ? `（內容較多，分成 ${docs.length} 份）` : ''}${btns}
      <div style="color:#cbd5e1;font-size:12px">按「複製」後會開新的 Google 文件，在文件裡按 <b>Ctrl+V</b> 貼上。<br>
      若 Google 要求登入而無法登入：請按「下載」，再到可登入的電腦上傳到 Google 雲端硬碟。</div>`, { done: true });
    const o = document.getElementById(OVERLAY_ID);
    const box = o.querySelector('.msg') || o;
    if (docs.length) box.appendChild(aiRow([{ head: docs[0].name.replace(/\s*\(\d+-\d+\)$/, ''), text: docs.map(d => d.text).join('\n\n') }]));
    o.querySelectorAll('[data-copy]').forEach(b => b.onclick = async () => {
      const d = docs[+b.dataset.copy];
      const ok = await copyRich(d.html, d.text);
      b.textContent = ok ? '✔ 已複製，請到新文件按 Ctrl+V' : '✖ 複製失敗，請改用下載';
      if (ok) window.open('https://docs.new', '_blank');
    });
    o.querySelectorAll('[data-dl]').forEach(b => b.onclick = () => download(docs[+b.dataset.dl], asText));
    o.querySelectorAll('[data-copy],[data-dl]').forEach(b => { b.style.cssText = 'background:#e2e8f0;border:0;border-radius:4px;padding:3px 8px;margin-top:3px;cursor:pointer;color:#000'; });
  }

  async function copyRich(html, plain) {
    const body = html.replace(/^[\s\S]*?<body>/i, '').replace(/<\/body>[\s\S]*$/i, '');
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/html': new Blob([body], { type: 'text/html' }),
        'text/plain': new Blob([plain], { type: 'text/plain' })
      })]);
      return true;
    } catch (e) {
      const div = document.createElement('div');
      div.contentEditable = 'true';
      div.style.cssText = 'position:fixed;left:-99999px;top:0';
      div.innerHTML = body;
      document.body.appendChild(div);
      const r = document.createRange(); r.selectNodeContents(div);
      const sel = getSelection(); sel.removeAllRanges(); sel.addRange(r);
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) {}
      sel.removeAllRanges(); div.remove();
      return ok;
    }
  }

  // ---------- 主流程 ----------
  // 點一個項目並擷取；回傳 { snap, ok, blocked, errors, fatal }
  // 系統回傳（JSON）轉成文字行：按鈕點了畫面沒變時的後援（醫囑、病程等資料多半是 API 回傳）
  function capsToLines(caps) {
    const out = [];
    for (const c of caps || []) {
      const p = tryParse(c.text);
      const body = p !== undefined ? jsonLines(p) : [];
      if (body.length < 2) continue;
      out.push('■ 系統回傳：' + shortUrl(c.url).split('/').slice(-2).join('/'));
      out.push(...body.slice(0, 400));
      if (body.length > 400) out.push(`（還有 ${body.length - 400} 行未列出）`);
    }
    return out;
  }

  // 在畫面外的隱藏 iframe 載入同網域網址（原本會開新分頁的明細），等內容載入穩定後擷取文字
  async function capturePopup(url, s) {
    let fr = null;
    if (/^frame:/.test(url)) {   // 表單已送到隱藏框架（hook.js 建立），直接讀它
      const nm = url.slice(6);
      for (const d of [document, ...allDocs()]) { try { fr = d.querySelector('iframe[name="' + nm + '"]'); } catch (e) {} if (fr) break; }
      if (!fr) return { ok: false, err: '找不到隱藏框架' };
    } else {
      fr = document.createElement('iframe');
      fr.setAttribute('data-epr-capture', '1');
      fr.style.cssText = 'position:fixed;left:-99999px;top:0;width:1200px;height:900px;border:0;visibility:visible';
      fr.src = url;
      document.documentElement.appendChild(fr);
    }
    try {
      const t0 = Date.now(); let last = -1, stableSince = Date.now(), doc = null;
      while (Date.now() - t0 < s.timeout * 1000 && !state.stop) {
        await sleep(300);
        try { doc = fr.contentDocument; } catch (e) { return { ok: false, err: '無法讀取（跨網域或禁止嵌入）' }; }
        if (!doc || !doc.body || doc.readyState === 'loading') continue;
        const n = (doc.body.innerText || '').length;
        if (n !== last) { last = n; stableSince = Date.now(); }
        else if (n > 0 && Date.now() - stableSince > Math.max(s.quiet, 1.2) * 1000) break;
        else if (n === 0 && Date.now() - stableSince > (s.timeout * 1000) / 2) break;
      }
      if (!doc || !doc.body) return { ok: false, err: '沒有載入內容' };
      // 展開收合區塊（bootstrap collapse）
      doc.querySelectorAll('.panel-collapse.collapse:not(.in)').forEach(e => e.classList.add('in'));
      await sleep(300);
      const skip = new Set();
      const root = doc.body;
      const raw = cleanLines(serText(root, skip, { ...s, blockSelector: '' }), s).join('\n');
      const body = s.format === 'table' ? ser(root, skip, s) : cleanLines(serText(root, skip, s), s);
      return { ok: true, snap: { raw, body }, last };
    } finally { fr.remove(); }
  }

  const LOADING_LINE = /^\s*(Loading|載入中|讀取中|資料載入中)\s*(\.{0,3}|…)\s*$/i;
  const LOADING_RE = /(^|\n)\s*(Loading|載入中|讀取中|資料載入中)\s*(\.{0,3}|…)\s*(?=\n|$)/i;
  async function visit(el, s, skipEls, titleFn, opts = {}) {
    const evStart = state.events.length, capStart = state.captures.length, mutStart = state.mutN;
    state.popups = [];
    const rawBefore = opts.waitChange ? rawOf(s, skipEls) : '';
    clickEl(el, opts.altClick);
    const ok = await waitIdle(s);
    await expandAll(s);
    // 按鈕類：點完畫面可能慢一點才變（waitIdle 看不到的非同步載入），最多再等幾秒讓內容出現
    if (opts.waitChange) { for (let i = 0; i < 8 && !state.stop; i++) { if (rawOf(s, skipEls) !== rawBefore) break; await sleep(500); } await expandAll(s); }
    // 畫面還有區塊顯示「Loading」：多等一下（最多約 20 秒，中間再展開一次），仍沒好就在內容註明
    let loadingLeft = false;
    if (LOADING_RE.test(rawOf(s, skipEls))) {
      for (let i = 0; i < 40 && !state.stop && LOADING_RE.test(rawOf(s, skipEls)); i++) { await sleep(500); if (i === 12 || i === 26) { await waitIdle(s); await expandAll(s); } }
      loadingLeft = LOADING_RE.test(rawOf(s, skipEls));
      state.delayMul = Math.min(4, (state.delayMul || 1) * 1.5); state.cleanStreak = 0;   // 系統變慢了：之後放慢一點
      if (loadingLeft) logEvent('http', '等了約 20 秒仍有區塊顯示 Loading（內容可能不完整）');
    }
    if (titleFn) state.curTitle = titleFn();
    state.dupDropped = 0;
    const snap = snapshot(s, skipEls);
    if (Array.isArray(snap.body) && snap.body.some(l => LOADING_LINE.test(l))) { let n = 0; snap.body = snap.body.filter(l => !(LOADING_LINE.test(l) && ++n)); snap.body.push(`（有 ${n} 個區塊等了約 20 秒仍顯示 Loading，沒有載入完成，內容可能不完整）`); }
    const dupDropped = state.dupDropped;
    // 若點擊原本會開新視窗/分頁（同網域），改在隱藏框架擷取內容
    const popupSnaps = [];
    for (const u of state.popups.splice(0)) {
      const r = await capturePopup(u, s);
      if (r.ok && r.snap.raw) popupSnaps.push({ url: u, snap: r.snap });
      else logEvent('http', `新視窗內容擷取失敗：${shortUrl(u)}（${r.err || '空白'}）`);
    }
    const dialogs = closeDialogs();
    dialogs.forEach(t => logEvent('dialog', '已關閉頁面視窗：' + t.slice(0, 120)));
    const ev = state.events.slice(evStart);
    const errTexts = [...ev.filter(e => e.kind === 'dialog').map(e => e.msg), ...dialogs].filter(t => ERR_RE.test(t));
    const httpErr = ev.filter(e => e.kind === 'http');
    const fatal = errTexts.some(t => FATAL_RE.test(t)) || httpErr.some(e => e.status === 401 || e.status === 403);
    const nErr = errTexts.length + httpErr.filter(e => e.status >= 500).length;
    if (nErr) { state.delayMul = Math.min(4, (state.delayMul || 1) * 2); state.cleanStreak = 0; }
    else if (++state.cleanStreak >= 8 && state.delayMul > 1) { state.delayMul = Math.max(1, state.delayMul * 0.75); state.cleanStreak = 0; }
    return { snap, popupSnaps, dupDropped, newCaps: state.captures.slice(capStart), mut: state.mutN - mutStart, evMsgs: ev.map(e => (e.msg || '').slice(0, 70)).slice(0, 3), ok, blocked: ev.some(e => e.kind === 'blocked'), errors: errTexts.length + httpErr.filter(e => e.status >= 500).length, fatal };
  }

  function isConstruction(raw, s) {
    const words = splitList(s.skipText);
    return raw.length < 400 && words.some(w => raw.toLowerCase().includes(w.toLowerCase()));
  }

  // 關閉點開明細後跳出的視窗／彈窗（不限錯誤訊息），好回到清單點下一筆
  const MODAL_SEL = '.modal.in, .modal.show, .mat-dialog-container, .mat-mdc-dialog-container, .cdk-overlay-pane, .ui-dialog, .layui-layer, .ant-modal, [role=dialog], [role=alertdialog], .swal2-popup, .el-dialog__wrapper';
  function closeOverlayModals() {
    for (const d of allDocs()) {
      for (const el of d.querySelectorAll(MODAL_SEL)) {
        if (el.closest('#' + OVERLAY_ID) || !visible(el)) continue;
        const btn = [...el.querySelectorAll('button, a, .close, [data-dismiss], [aria-label=Close], [aria-label=關閉]')]
          .find(b => /關閉|close|×|✕|✖|取消|返回|上一頁|回上頁|確定|ok/i.test(textOf(b) + ' ' + (b.getAttribute('aria-label') || '') + ' ' + b.className));
        if (btn) { try { btn.click(); } catch (e) {} } else el.style.display = 'none';
      }
      d.querySelectorAll('.modal-backdrop, .cdk-overlay-backdrop').forEach(b => b.remove());
      if (d.body) d.body.classList.remove('modal-open');
    }
    try { document.body.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape', keyCode: 27, which: 27 })); } catch (e) {}
  }

  // 按鈕的標籤／屬性摘要（診斷用：看它是 a 還是 button、有沒有 ng-click／href／disabled）
  function btnSig(el) {
    try {
      const at = [...el.attributes].filter(a => /^(class|href|target|ng-click|onclick|disabled|role|type|data-[\w-]+)$/.test(a.name)).map(a => `${a.name}=${String(a.value).slice(0, 60)}`);
      const up = el.parentElement && el.parentElement.closest('[ng-click],[onclick],a[href]');
      const f = el.closest('form');
      return `<${el.tagName.toLowerCase()} ${at.join(' ')}>${el.disabled ? '(停用)' : ''}` +
        (up ? ` 外層<${up.tagName.toLowerCase()} ${['ng-click', 'onclick', 'href', 'target'].filter(k => up.getAttribute(k)).map(k => k + '=' + up.getAttribute(k).slice(0, 60)).join(' ')}>` : '') +
        (f ? ` 表單 target=${f.getAttribute('target') || ''} action=${(f.getAttribute('action') || '').slice(0, 50)}` : '') +
        (el.ownerDocument !== document ? ' (在框架內)' : '');
    } catch (e) { return '?'; }
  }
  // 🔍 錄下手動點擊：使用者自己點一次明細按鈕（真的滑鼠點擊），記錄之後 20 秒發生的事，
  // 用來找出 Angular 綁定的按鈕實際怎麼開內容（開新分頁？頁內視窗？呼叫哪個 API？）。網址裡的數字與參數值會遮掉。
  function probeClick() {
    const mask = u => String(u || '').replace(/([?&;][^=&]+)=[^&#]*/g, '$1=…').replace(/\d{5,}/g, '#').replace(/[A-Z]\d{9}/g, 'ID').slice(0, 200);
    const t0 = Date.now(), log = [], cap0 = state.captures.length, undo = [];
    const add = m => log.push(`+${((Date.now() - t0) / 1000).toFixed(1)}s ${m}`);
    const tagOf = n => n && n.tagName ? n.tagName.toLowerCase() + (n.id ? '#' + n.id : '') + (typeof n.className === 'string' && n.className.trim() ? '.' + n.className.trim().split(/\s+/).slice(0, 3).join('.') : '') : '?';
    let muts = 0; const added = new Map();
    const wins = [window]; try { allDocs().forEach(d => { const w = d.defaultView; if (w && !wins.includes(w)) wins.push(w); }); } catch (e) {}
    for (const w of wins) {
      const d = w.document;
      try {
        const o0 = w.open; w.open = function (u, n, f) { add(`開新視窗 window.open(${mask(u)}${n ? ', ' + n : ''})`); const r = o0.apply(this, arguments); add(r ? '→ 新視窗有開出來' : '→ 新視窗被瀏覽器擋掉（回傳 null）'); return r; }; undo.push(() => { w.open = o0; });
        const ck = e => { if (e.target && e.target.closest && e.target.closest('#' + OVERLAY_ID)) return; add(`點擊 ${e.isTrusted ? '（真的滑鼠）' : '（程式觸發）'}：${btnSig(e.target)} 值=${(e.target.value || textOf(e.target) || '').slice(0, 20)}`); };
        d.addEventListener('click', ck, true); undo.push(() => d.removeEventListener('click', ck, true));
        const sb = e => add(`送出表單 action=${mask(e.target.action)} target=${e.target.target || ''} method=${e.target.method || ''}`);
        d.addEventListener('submit', sb, true); undo.push(() => d.removeEventListener('submit', sb, true));
        const mo = new MutationObserver(ms => { for (const m of ms) { muts++; m.addedNodes.forEach(n => { if (n.nodeType === 1 && !(n.closest && n.closest('#' + OVERLAY_ID))) { const k = tagOf(n); added.set(k, (added.get(k) || 0) + 1); if (/^(iframe|frame)/.test(k)) add(`新增框架 ${k} src=${mask(n.src)}`); } }); } });
        mo.observe(d.documentElement, { childList: true, subtree: true }); undo.push(() => mo.disconnect());
        const of = w.fetch; if (of) { w.fetch = function (inp, init) { add(`發出請求 fetch ${(init && init.method) || 'GET'} ${mask(inp && inp.url || inp)}`); return of.apply(this, arguments); }; undo.push(() => { w.fetch = of; }); }
        const xo = w.XMLHttpRequest.prototype.open; w.XMLHttpRequest.prototype.open = function (m, u) { add(`發出請求 XHR ${m} ${mask(u)}`); return xo.apply(this, arguments); }; undo.push(() => { w.XMLHttpRequest.prototype.open = xo; });
        const hc = () => add('網址 # 改變：' + mask(w.location.hash)); w.addEventListener('hashchange', hc); undo.push(() => w.removeEventListener('hashchange', hc));
        const ps = w.history.pushState; w.history.pushState = function (st, ti, u) { add('頁內換頁 pushState ' + mask(u)); return ps.apply(this, arguments); }; undo.push(() => { w.history.pushState = ps; });
      } catch (e) {}
    }
    const bl = () => add('這個分頁失去焦點（可能開了新分頁或新視窗）'); window.addEventListener('blur', bl); undo.push(() => window.removeEventListener('blur', bl));
    const vc = () => add('分頁切到' + (document.hidden ? '背景' : '前景')); document.addEventListener('visibilitychange', vc); undo.push(() => document.removeEventListener('visibilitychange', vc));
    let left = 20;
    overlay(`🔍 錄影中：請在 <b>20 秒內</b>用滑鼠點一個明細按鈕（例如「入院病摘完整版」），點完等它跑完。<div class="pleft">剩 20 秒</div><button class="pstop" style="color:#000">提早結束</button>`);
    const finish = () => {
      clearInterval(tm); undo.forEach(f => { try { f(); } catch (e) {} });
      const caps = state.captures.slice(cap0).map(c => `系統回傳 ${c.method || ''} ${mask(c.url)} 狀態 ${c.status || ''} 長度 ${(c.text || '').length}`);
      const txt = [`版本 ${BUILD_LABEL}；錄製 ${((Date.now() - t0) / 1000).toFixed(0)} 秒`, ...log, ...caps, `畫面異動 ${muts} 次；新增元素：${[...added].sort((a, b) => b[1] - a[1]).slice(0, 12).map(([k, n]) => `${k}×${n}`).join('、') || '無'}`, `點完後畫面上的新視窗/對話框：${[...document.querySelectorAll('.modal.in,.modal.show,[role=dialog],.cdk-overlay-pane,mat-dialog-container')].filter(visible).map(tagOf).join('、') || '無'}`].join('\n');
      overlay(`🔍 錄到的內容（網址裡的數字與參數已遮掉，不含病人資料）。按「複製」貼給開發者：<textarea readonly class="dtxt" style="width:100%;height:220px;color:#000;font-size:11px">${esc(txt)}</textarea><button class="dcopy" style="color:#000">📋 複製</button>`, { done: true });
      const ov = document.getElementById(OVERLAY_ID), b = ov && ov.querySelector('.dcopy');
      if (b) b.onclick = () => { const t = ov.querySelector('.dtxt'); t.select(); try { document.execCommand('copy'); b.textContent = '✓ 已複製'; } catch (e) {} if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(() => { b.textContent = '✓ 已複製'; }, () => {}); };
    };
    const tm = setInterval(() => { left--; const el = document.querySelector('#' + OVERLAY_ID + ' .pleft'); if (el) el.textContent = `剩 ${left} 秒（已記錄 ${log.length} 件事、畫面異動 ${muts} 次）`; if (left <= 0) finish(); }, 1000);
    setTimeout(() => { const b = document.querySelector('#' + OVERLAY_ID + ' .pstop'); if (b) b.onclick = () => { left = 0; finish(); }; }, 0);
  }
  // 按鈕沒反應時，找出它實際綁的程式（onclick、jQuery 事件），印出前段供除錯
  function btnHandler(el) {
    const out = [];
    try {
      const w = el.ownerDocument.defaultView || window;
      for (let n = el, d = 0; n && d < 4; n = n.parentElement, d++) {
        if (typeof n.onclick === 'function') out.push((d ? `外層${d}.` : '') + 'onclick=' + String(n.onclick).replace(/\s+/g, ' ').slice(0, 220));
        const jq = w.jQuery || w.$;
        const ev = jq && jq._data && jq._data(n, 'events');
        if (ev && ev.click) ev.click.forEach(h => out.push((d ? `外層${d}.` : '') + 'jQuery click' + (h.selector ? `(${h.selector})` : '') + '=' + String(h.handler).replace(/\s+/g, ' ').slice(0, 220)));
      }
      const jq = w.jQuery || w.$, dev = jq && jq._data && jq._data(el.ownerDocument, 'events');
      if (dev && dev.click) dev.click.filter(h => h.selector && (() => { try { return el.matches(h.selector) || el.closest(h.selector); } catch (e) { return false; } })()).forEach(h => out.push(`document 委派 jQuery click(${h.selector})=` + String(h.handler).replace(/\s+/g, ' ').slice(0, 220)));
      if (w.angular) { try { const sc = w.angular.element(el).scope(); if (sc) out.push('AngularJS 頁面'); } catch (e) {} }
    } catch (e) { out.push('讀取失敗：' + (e.message || e)); }
    return out.length ? out.join(' ‖ ') : (HAS_EXT ? '外掛模式讀不到頁面程式，請用書籤版再試' : '找不到 onclick／jQuery 綁定');
  }
  // 找出每一筆就診點開後，裡面可再點的「明細按鈕」（入院病摘完整版、住院醫囑、病程紀錄、護理紀錄…）
  function detailButtons(s) {
    if (!s.detailBtns || !s.detailButtons) return [];
    const words = splitList(s.detailButtons);
    if (!words.length) return [];
    const re = new RegExp(words.map(w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'i');
    const out = [], seen = new Set();
    for (const d of allDocs()) {
      for (const el of d.querySelectorAll('button, a, input[type=button], input[type=submit], [role=button], .btn')) {
        if (el.closest('#' + OVERLAY_ID) || !visible(el)) continue;
        if (s.excludeSelector) { try { if (el.closest(s.excludeSelector)) continue; } catch (e) {} }
        const t = (textOf(el) || el.value || '').trim();
        if (!t || t.length > 20 || !re.test(t)) continue;
        if (seen.has(t)) continue; seen.add(t);
        out.push({ el, label: t });
      }
    }
    return out;
  }

  // 逐筆點入清單（門診／急診／住院…每一筆），擷取每一筆的完整明細（含裡面的明細按鈕）
  // baseRaw：清單本身的畫面；baseSeen：清單的去重基準（每一筆都以它為起點，才不會把不同筆互相去重）
  // 自動找出「每一次就診」的列：內容區裡、第一格是日期（YYYY-MM-DD / YYYY/MM/DD）的表格列
  const DATE_RE = /(19|20)\d{2}[-/.](1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])/;
  // 從目前畫面的「藥品資料」表格擷取用藥，記到 state.meds（附上這次就診日期），供最後做「用藥彙整」
  function collectMeds(dateStr) {
    if (!dateStr) return;
    for (const d of allDocs()) {
      let tables;
      try { tables = d.querySelectorAll('table'); } catch (e) { continue; }
      for (const table of tables) {
        if (table.closest('#' + OVERLAY_ID)) continue;
        const rows = [...(table.rows || [])];
        if (rows.length < 2) continue;
        const head = [...rows[0].cells].map(c => textOf(c));
        const findCol = re => head.findIndex(x => re.test(x));
        const iName = findCol(/藥品/);
        const iFreq = findCol(/頻次|用法/);
        if (iName < 0 || iFreq < 0) continue;              // 不是藥品表
        const iDose = findCol(/每次量|劑量/);
        const iUnit = head.findIndex((x, k) => k > iDose && /單位/.test(x)); // 每次量後面第一個「單位」
        const iRoute = findCol(/途徑/);
        const iDays = findCol(/天數/);
        for (const tr of rows.slice(1)) {
          const c = [...tr.cells].map(x => textOf(x));
          const name = (c[iName] || '').trim();
          if (!name || /藥品|^-+$/.test(name)) continue;
          // 跳過「理由：…健保給付理由」「使用理由：…」這種附註列（不是藥，常是跨欄的一長串文字）
          if (/^(理由|使用理由|給付理由)[:：]/.test(name)) continue;
          const dose = ((iDose >= 0 ? c[iDose] || '' : '') + ' ' + (iUnit >= 0 ? c[iUnit] || '' : '')).replace(/\s+/g, ' ').trim();
          const freq = (c[iFreq] || '').trim();
          const route = iRoute >= 0 ? (c[iRoute] || '').trim() : '';
          const days = iDays >= 0 ? (c[iDays] || '').trim() : '';
          if (!dose && !freq && !route) continue;           // 沒有劑量/頻次/途徑 → 不是真正的藥列
          const sig = dateStr + '|' + name + '|' + dose + '|' + freq + '|' + route;
          if (state.medSig.has(sig)) continue;
          state.medSig.add(sig);
          state.meds.push({ date: dateStr, name, dose, freq, route, days });
        }
      }
    }
  }
  // 把 state.meds 跨就診合併：同一個（藥名＋劑量＋頻次＋途徑）合成一列，顯示期間與次數
  function medSummaryLines() {
    if (!state.meds.length) return null;
    const groups = new Map();
    for (const m of state.meds) {
      const k = m.name + '|' + m.dose + '|' + m.freq + '|' + m.route;
      let g = groups.get(k);
      if (!g) { g = { name: m.name, dose: m.dose, freq: m.freq, route: m.route, dates: [] }; groups.set(k, g); }
      g.dates.push(m.date);
    }
    const rows = [...groups.values()].map(g => {
      const ds = [...new Set(g.dates)].sort();
      return { name: g.name, dose: g.dose, freq: g.freq, route: g.route, period: ds[0] === ds[ds.length - 1] ? ds[0] : ds[0] + ' ~ ' + ds[ds.length - 1], n: ds.length };
    }).sort((a, b) => a.name.localeCompare(b.name) || a.period.localeCompare(b.period));
    const esc2 = x => String(x || '').replace(/\|/g, '／');
    return ['共 ' + rows.length + ' 種處方（同藥不同劑量/頻次分列）',
      '| 藥品 | 劑量 | 頻次 | 途徑 | 期間 | 次數 |', '| --- | --- | --- | --- | --- | --- |',
      ...rows.map(r => `| ${esc2(r.name)} | ${esc2(r.dose)} | ${esc2(r.freq)} | ${esc2(r.route)} | ${r.period} | ${r.n} |`)];
  }
  const dateOf = s => { const m = String(s || '').match(DATE_RE); return m ? m[0] : ''; };

  // 是不是「就診清單」表格：至少 4 列的第一格是日期（明細頁常把清單整份再印一次，逐筆擷取時要略過）
  function looksLikeVisitList(table) {
    let n = 0;
    for (const tr of table.rows || []) {
      if ([...tr.children].slice(0, 3).some(x => DATE_RE.test(textOf(x)))) { if (++n >= 4) return true; }
    }
    return false;
  }
  function autoRows(s) {
    const out = [], seen = new Set();
    for (const d of allDocs()) {
      let trs;
      try { trs = d.querySelectorAll('tr'); } catch (e) { continue; }
      for (const tr of trs) {
        if (tr.closest('#' + OVERLAY_ID) || !visible(tr) || seen.has(tr)) continue;
        if (s.excludeSelector) { try { if (tr.closest(s.excludeSelector)) continue; } catch (e) {} }
        const cells = [...tr.children].filter(c => /^T[DH]$/.test(c.tagName));
        if (!cells.length || cells.every(c => c.tagName === 'TH')) continue;
        if (!cells.slice(0, 3).some(c => DATE_RE.test(textOf(c)))) continue;
        seen.add(tr);
        out.push({ el: tr, label: textOf(tr).replace(/\s+/g, ' ').slice(0, 80) });
      }
    }
    const counts = {};
    return out.map(x => { counts[x.label] = (counts[x.label] || 0) + 1; return { ...x, n: counts[x.label] }; });
  }
  // 逐筆就診的取得方式：有設定範例就用它，否則自動偵測
  // 就診列一定有日期：舊的「就診列範例」在病人首頁可能對到別的表格（例如癌症期別的標題列），
  // 沒有日期的不算；範例完全對不到有日期的列時，改用自動偵測
  function visitRows(s) {
    if (s.subSelector) {
      let items = [];
      try { items = findItems(s.subSelector, s).filter(r => DATE_RE.test(r.label)); } catch (e) {}
      if (items.length) return items;
    }
    return autoRows(s);
  }
  const rowGetter = s => () => visitRows(s);

  // 清單常是「捲動才載入」：找出放就診列的可捲容器，捲到底直到列數不再增加，確保全部載入
  function scrollTargets(s) {
    const set = new Set();
    const rows = visitRows(s);
    for (const r of rows) {
      let el = r.el;
      while (el && el.parentElement && el !== el.ownerDocument.body) {
        try {
          const cs = el.ownerDocument.defaultView.getComputedStyle(el);
          if (/(auto|scroll)/.test(cs.overflowY + cs.overflow) && el.scrollHeight > el.clientHeight + 8) set.add(el);
        } catch (e) {}
        el = el.parentElement;
      }
    }
    for (const d of allDocs()) { const se = d.scrollingElement || d.documentElement; if (se) set.add(se); }
    return [...set];
  }
  async function scrollLoadAll(s, getRows) {
    const count = () => getRows().length;
    let prev = -1, stable = 0;
    for (let i = 0; i < 60 && stable < 3 && !state.stop; i++) {
      for (const el of scrollTargets(s)) { try { el.scrollTop = el.scrollHeight; } catch (e) {} }
      try { window.scrollTo(0, document.body.scrollHeight); } catch (e) {}
      await sleep(350);
      const n = count();
      if (n <= prev) stable++; else { stable = 0; prev = n; }
    }
    // 捲回頂端，點選/擷取才從第一筆開始
    for (const el of scrollTargets(s)) { try { el.scrollTop = 0; } catch (e) {} }
    try { window.scrollTo(0, 0); } catch (e) {}
    await sleep(200);
    return prev;
  }

  // 這一筆就診要不要略過（比較不重要的長期追蹤等）：回傳符合的關鍵字，空字串＝要抓
  function skipReason(label, s) {
    if (s.researchFocus) {
      if (/退號|取消掛號|未報到/.test(label)) return '退號/未報到';
      if (/血管人工置換裝置|血管裝置物|動靜脈瘻管|洗腎瘻管/.test(label)) return '洗腎血管通路（癌症研究略過）';
      if (/急診/.test(label)) return '急診（癌症精簡模式略過）';
      if (!/泌尿|手術外科|血液腫瘤|腫瘤內科|放射腫瘤|放射治療/.test(label)) return '非泌尿／手術／血腫科別';
    }
    const sv = splitList(s.skipVisits);
    if (!sv.length) return '';
    if (s.skipOnlyOutpatient !== false && !/門診/.test(label)) return '';   // 住院、急診一律完整抓
    if (splitList(s.keepVisits).some(k => label.includes(k))) return '';    // 例外名單（例如泌尿科）
    return sv.find(k => label.includes(k)) || '';
  }

  async function drillRows(parentTitle, s, baseSkipEls, baseRaw, baseSeen, sections, counters, progress, rebuild, getRows, ctx) {
    // ctx（跨年份範圍共用）：seen＝已抓過的就診識別、n＝已編號數、seenLines＝精簡重複的記憶
    ctx = ctx || { seen: new Set(), n: 0, seenLines: new Set() };
    // 開頭先把每一筆就診的識別（整列文字：日期＋類別＋科別＋醫師＋診斷）記下來；
    // 之後以「內容」為準，每一筆只抓一次。明細頁常把清單整份再印一次，若用畫面上的索引會重覆抓到同一筆。
    const keys = [];
    for (const r of getRows()) { const k = r.label; if (k && !ctx.seen.has(k)) { ctx.seen.add(k); keys.push(k); } }
    // 例行回診科別（安寧、老年醫學…）：清單由新到舊，只點最新一次（全病人第一次遇到）與這個年份範圍裡最舊的一次
    const sparseWhy = new Map();
    ctx.sparseSeen = ctx.sparseSeen || new Set();
    for (const kw of splitList(s.sparseVisits)) {
      const idx = keys.map((k, i) => (/門診/.test(k) && k.includes(kw) && !splitList(s.keepVisits).some(x => k.includes(x))) ? i : -1).filter(i => i >= 0);
      if (!idx.length) continue;
      const keep = new Set([idx[idx.length - 1]]);
      if (!ctx.sparseSeen.has(kw)) { keep.add(idx[0]); ctx.sparseSeen.add(kw); }
      idx.forEach(i => { if (!keep.has(i)) sparseWhy.set(i, `${kw}（例行回診，只抓最近與最早一次）`); });
    }
    // 研究擷取：泌尿科（keepVisits）以外的門診，同一科只在「第一次遇到、診斷改變、這個年份範圍最舊一次」時點進去；
    // 同科同診斷的例行回診（心臟科、胸腔科每 3 個月拿藥）內容幾乎一樣，略過可省大半時間
    if (s.sampleOther) {
      ctx.sampleDx = ctx.sampleDx || new Map();
      const keep = splitList(s.keepVisits);
      const deptOf = k => (typeof EPR_RESEARCH !== 'undefined' ? EPR_RESEARCH.deptOf(k) : '');
      const dxOf = k => (k.split('◆')[1] || '').trim();
      const lastIdx = new Map();
      keys.forEach((k, i) => { if (/門診/.test(k)) lastIdx.set(deptOf(k), i); });
      keys.forEach((k, i) => {
        if (!/門診/.test(k) || keep.some(x => k.includes(x)) || sparseWhy.has(i)) return;
        const d = deptOf(k); if (!d) return;
        const prev = ctx.sampleDx.get(d);
        if (prev === undefined || prev !== dxOf(k) || lastIdx.get(d) === i) { ctx.sampleDx.set(d, dxOf(k)); return; }
        sparseWhy.set(i, `${d}（同科同診斷的例行回診，只抓第一次、診斷改變時與最舊一次）`);
      });
    }
    if (s.researchFrom) keys.forEach((k, i) => { const d = dateOf(k).replace(/[/.]/g, '-'); if (/門診/.test(k) && d && EPR_RESEARCH.normDate(d) < s.researchFrom && !sparseWhy.has(i)) sparseWhy.set(i, `早於 ADT／ARPI 開始前 6 個月（${s.researchFrom}）的門診`); });
    // 交班單（預住院）：只點最近 5 次泌尿科門診、2 次他科門診、2 次住院、3 次手術紀錄、1 次急診
    if (s.handoff) {
      const q = ctx.hoQ = ctx.hoQ || { uro: 5, opd: 2, ipd: 2, er: 1, op: 3 };
      const order = keys.map((k, i) => ({ k, i, d: dateOf(k).replace(/[/.]/g, '-') })).sort((a, b) => a.d < b.d ? 1 : a.d > b.d ? -1 : a.i - b.i);
      for (const x of order) {
        sparseWhy.delete(x.i);
        const ko = EPR_HANDOFF.kindOf(x.k);
        if (ko.notVisit) { sparseWhy.set(x.i, '約檢／取消掛號（不是看診），不抓'); continue; }   // 不佔名額
        const t = { 手術: 'op', 住院: 'ipd', 急診: 'er', 門診: ko.uro ? 'uro' : 'opd' }[ko.kind] || '';
        if (t && q[t] > 0) q[t]--; else sparseWhy.set(x.i, '交班單只抓最近 5 次泌尿科門診、2 次他科門診、2 次住院、3 次手術紀錄、1 次急診');
      }
      ctx.hoFull = !q.uro && !q.ipd;
    }
    const total = keys.length;
    if (!total) return {};

    // 精簡重複：跨就診記住看過的文字行，每一筆只留「新出現」的內容（門診常是整段複製貼上）
    const seenLines = s.trimRepeat ? ctx.seenLines : null;
    let lastDropped = 0;
    const trimMin = Number(s.trimMin) || 40;
    ctx.seenIcd = ctx.seenIcd || new Set();
    const VITAL_RE = /^[・\s]*(\d{4}[\/-]\d{1,2}[\/-]\d{1,2}[:：]\s*血壓|\d{8}\s+\d+\/\d+\/\d+)/;
    const ICD_RE = /^[A-Z]\d{2}[0-9A-Z.]{0,5}：/;
    const trim = body => {
      lastDropped = 0;
      if (!seenLines || !Array.isArray(body)) return body;
      // 藥品資料（處方表格）不去重：每筆就診完整保留
      const kept = [], sameIcd = [];
      for (const l of body) {
        const t = l.replace(/\s+/g, ' ').trim();
        if (!t) continue;
        if (VITAL_RE.test(t)) { if (seenLines.has(t)) { lastDropped++; continue; } seenLines.add(t); kept.push(l); continue; }   // 歷次生命徵象清單：每筆都重貼，只留新的
        if (ICD_RE.test(t)) { if (ctx.seenIcd.has(t)) { sameIcd.push(t.split('：')[0]); continue; } ctx.seenIcd.add(t); kept.push(l); continue; }   // 診斷清單：已列過的只寫代碼
        if (/^[■|]/.test(l) || t.length < trimMin) { kept.push(l); continue; }   // 標題、表格列、短句每次都保留（只省略長段複製貼上）
        if (seenLines.has(t)) { lastDropped++; continue; }                        // 與先前就診完全相同的長行 → 省略
        seenLines.add(t); kept.push(l);
      }
      if (sameIcd.length) kept.push(`（診斷同前次已列：${sameIcd.join('、')}）`);
      return kept.some(l => !/^■/.test(l)) ? kept : null;   // 只剩標題 → 視為與先前相同
    };
    const withNote = (t, extra) => { if (Array.isArray(t) && lastDropped + extra > 0) t.push(`（另有 ${lastDropped + extra} 處與先前就診相同的重複內容已省略）`); return t; };
    const pushSec = (title, body, extra = 0) => { const t = trim(body); sections.push({ title, body: t ? withNote(t, extra) : ['（內容與先前就診相同，略）'] }); };
    const addSec = (title, body, extra = 0) => { const t = trim(body); if (!t) return false; sections.push({ title, body: withNote(t, extra) }); return true; };

    // 找到 label=key 的那一列並點開（換頁型先回清單）；回傳元素，找不到回 null
    const findRowEl = key => { const r = getRows().find(x => x.label === key); return r ? r.el : null; };
    const gotoKey = async key => {
      let el = findRowEl(key);
      if (!el) { closeOverlayModals(); await sleep(250); el = findRowEl(key); }
      if (!el && rebuild) { await rebuild(); el = findRowEl(key); }
      return el;
    };
    // 進度只算真的要點進去的筆數（略過的不算），免得看起來像抓了整份清單
    const plan = keys.filter((k, i) => !(skipReason(k, s) || sparseWhy.get(i))).length; let done = 0;
    let lastRaw = baseRaw;   // 上一筆擷取到的內容；點入後畫面若還是上一筆的殘留內容，視為這筆沒有新明細
    for (let j = 0; j < total && !state.stop; j++) {
      const key = keys[j];
      const why = skipReason(key, s) || sparseWhy.get(j) || '';
      if (why) { (ctx.skipped = ctx.skipped || []).push({ key, why }); continue; }   // 不重要的就診：清單保留一行，不點進明細
      const secTitle = `${parentTitle}${++ctx.n}：${key}`;
      state.curTitle = secTitle;
      progress(done++, plan, key);
      await pace(s);
      if (state.stop) break;

      const el = await gotoKey(key);
      if (!el) { sections.push({ title: secTitle, body: ['（找不到此就診列，略過）'] }); continue; }
      state.seenBlocks = new Map(baseSeen);
      state.drilling = true;
      let r; try { r = await visit(el, s, baseSkipEls, () => state.curTitle); } finally { state.drilling = false; }
      if (r.fatal) return { fatal: true };
      counters.consecutive = r.errors ? counters.consecutive + 1 : 0;
      if (counters.consecutive >= s.maxErrors) return { stopReason: `連續 ${counters.consecutive} 筆發生系統錯誤，已自動停止` };
      // 每一筆就診一定留一節（急診等點入後沒有新內容時也要留紀錄並註明原因，不再靜默跳號）
      let got = false;
      for (const ps of (r.popupSnaps || [])) {                 // 原本會開新分頁的明細（例如急診）
        if (ps.snap.raw && ps.snap.raw !== baseRaw && ps.snap.raw !== lastRaw) { pushSec(secTitle + (r.ok ? '' : '（載入逾時）'), ps.snap.body, r.dupDropped); got = true; lastRaw = ps.snap.raw; if (s.medSummary) collectMeds(dateOf(key)); }
      }
      if (!got && r.snap.raw && r.snap.raw !== baseRaw && r.snap.raw !== lastRaw) { pushSec(secTitle + (r.ok ? '' : '（載入逾時）'), r.snap.body, r.dupDropped); got = true; lastRaw = r.snap.raw; }
      if (!got) {
        const why = r.blocked ? '點入後開啟了其他系統的視窗，已阻擋（見擷取紀錄）' : '點入後畫面沒有出現新的明細內容（此次就診可能沒有可展開的病歷）';
        sections.push({ title: secTitle, body: ['（' + why + '）'] });
      }
      if (s.medSummary) collectMeds(dateOf(key));
      const rowSeen = new Map(state.seenBlocks);

      // 點入這一筆裡面的明細按鈕（完整病摘、醫囑、病程、護理…），各自擷取；只對 detailCats 指定的類別（預設住院、急診）
      const cats = splitList(s.detailCats);
      const btns = (!cats.length || cats.some(c => key.includes(c))) ? detailButtons(s) : [];
      state.btnFail = state.btnFail || new Map();
      for (let bi = 0; bi < btns.length && !state.stop; bi++) {
        let bb = detailButtons(s)[bi];
        if (!bb) { const back = await gotoKey(key); if (back) { clickEl(back); await waitIdle(s); await expandAll(s); } bb = detailButtons(s)[bi]; }
        if (!bb) continue;
        // 同一個按鈕在這位病人已連續 2 次完全沒反應 → 之後不再點（每次點加重試要十幾秒）
        if ((state.btnFail.get(bb.label) || 0) >= 2) { (ctx.btnSkipped = ctx.btnSkipped || new Map()).set(bb.label, (ctx.btnSkipped.get(bb.label) || 0) + 1); continue; }   // 次數列在擷取紀錄，不在每筆就診重複寫
        const btnTitle = `${secTitle} › ${bb.label}`;
        state.curTitle = btnTitle;
        progress(j, total, `${key} › ${bb.label}`);
        await pace(s, 0.6);
        if (state.stop) break;
        state.seenBlocks = new Map(rowSeen);
        state.drilling = true;
        let rb; try { rb = await visit(bb.el, s, baseSkipEls, () => state.curTitle, { waitChange: true }); } finally { state.drilling = false; }
        if (rb.fatal) return { fatal: true };
        if (!rb.mut && !rb.newCaps.length && !(rb.popupSnaps || []).length && !rb.blocked && !state.stop) {   // 完全沒反應：換一種點法再試一次
          await pace(s, 0.6);
          const bb2 = detailButtons(s).find(x => x.label === bb.label) || bb;
          state.drilling = true;
          try { const r2 = await visit(bb2.el, s, baseSkipEls, () => state.curTitle, { waitChange: true, altClick: true }); if (r2.fatal) return { fatal: true }; rb = r2; rb.retried = true; } finally { state.drilling = false; }
        }
        let okB = false;
        for (const ps of (rb.popupSnaps || [])) { if (ps.snap.raw && ps.snap.raw !== baseRaw && ps.snap.raw !== lastRaw) okB = addSec(btnTitle, ps.snap.body, rb.dupDropped) || okB; }
        if (!okB && !rb.blocked && rb.snap.raw && rb.snap.raw !== baseRaw && rb.snap.raw !== lastRaw) { okB = addSec(btnTitle + (rb.ok ? '' : '（載入逾時）'), rb.snap.body, rb.dupDropped); if (okB) lastRaw = rb.snap.raw; }
        if (!okB) {   // 畫面沒有新內容：改用點擊時系統回傳的資料（醫囑、病程等多半是 API 回傳）
          const api = capsToLines(rb.newCaps);
          if (api.length) { sections.push({ title: btnTitle + '（畫面沒有變化，改用系統回傳的資料）', body: api }); okB = true; }
        }
        state.btnFailBatch = state.btnFailBatch || new Map();
        if (okB) { state.btnFail.set(bb.label, -99); state.btnFailBatch.set(bb.label, -99); }   // 曾經成功過就一直點（整批都是）
        else if (!rb.mut && !rb.newCaps.length) {
          state.btnFail.set(bb.label, (state.btnFail.get(bb.label) || 0) + 1);
          if ((state.btnFailBatch.get(bb.label) || 0) >= 0) state.btnFailBatch.set(bb.label, (state.btnFailBatch.get(bb.label) || 0) + 1);
        }
        if (!okB) { if (!state.btnDiag) state.btnDiag = new Set(); if (!state.btnDiag.has(bb.label)) { state.btnDiag.add(bb.label); rb.handler = btnHandler(bb.el); } }   // 每種按鈕只附一次程式線索（畫面有變動但沒抓到的也附）
        if (!okB) sections.push({ title: btnTitle, body: [`（點「${bb.label}」後沒有抓到新內容。診斷：畫面異動 ${rb.mut} 次、系統回傳 ${rb.newCaps.length} 筆${rb.retried ? '、已換備用點法重試' : ''}${rb.blocked ? '、有被阻擋的視窗' : ''}${rb.evMsgs.length ? '、事件：' + rb.evMsgs.join('；') : ''}；按鈕標籤：${btnSig(bb.el)}${rb.handler ? '；按鈕程式：' + rb.handler : ''}）`] });
        if (s.medSummary) collectMeds(dateOf(key));
        closeOverlayModals();
      }
      closeOverlayModals();
    }
    return {};
  }

  // 抓取目前這位病人的所有選取項目；使用模組層級 state（呼叫端負責在批量時重設）
  // mode 'summary'：把目前畫面（彙總）當作清單，逐筆點入；mode 'menus'：依序點各選單
  async function collectSections(keys, s, autoSkip, prefix = '', mode = 'menus') {
    if (mode === 'summary') return collectSummary(s, prefix);
    const sections = [], skipped = [];
    let prevRaw = null, consecutive = 0, stopReason = '', fatal = false;
    const px = prefix ? prefix + ' ' : '';
    for (let i = 0; i < keys.length && !state.stop; i++) {
        const k = keys[i];
        state.curTitle = k.label;
        overlay(`${px}(${i + 1}/${keys.length}) 讀取「${esc(k.label)}」…<br><span style="color:#cbd5e1;font-size:12px">每項間隔約 ${s.delay} 秒，請勿操作頁面</span>`);
        const items = menuItems(s);
        const found = items.find(x => x.label === k.label && x.n === k.n);
        if (!found) { skipped.push({ title: k.label, reason: '找不到此選單項目' }); continue; }
        if (found.note === '施工中') { skipped.push({ title: k.label, reason: '施工中' }); continue; }
        const menuEls = items.map(x => x.el);
        const menuBox = commonAncestor(menuEls.filter(e => e.ownerDocument === found.el.ownerDocument));
        const skipEls = [...menuEls];
        if (menuBox) { const r = menuBox.getBoundingClientRect(); const vw = menuBox.ownerDocument.defaultView; if (r.width * r.height < vw.innerWidth * vw.innerHeight * 0.5) skipEls.push(menuBox); }

        if (i > 0) await pace(s);
        if (state.stop) break;
        const titleFn = () => isIconLabel(k.label) ? (pageTitle(s) || k.label) : k.label;
        const seenBefore = new Map(state.seenBlocks);
        let r = await visit(found.el, s, skipEls, titleFn);
        if (r.errors && !r.fatal && !state.stop) {
          overlay(`「${esc(k.label)}」系統回報錯誤，暫停 ${s.delay * 4} 秒後重試一次…`);
          await pace(s, 4);
          const again = menuItems(s).find(x => x.label === k.label && x.n === k.n);
          if (again && !state.stop) { state.seenBlocks = new Map(seenBefore); r = await visit(again.el, s, skipEls, titleFn); }
        }
        if (r.fatal) { stopReason = '系統要求重新登入或權限不足，已自動停止，避免持續送出請求'; fatal = true; break; }
        consecutive = r.errors ? consecutive + 1 : 0;
        if (consecutive >= s.maxErrors) { stopReason = `連續 ${consecutive} 項發生系統錯誤，已自動停止以免影響系統`; break; }

        const same = r.snap.raw === prevRaw;
        const title = same ? k.label : state.curTitle;
        if (r.blocked && same) {
          autoSkip.add(itemKey(found));
          skipped.push({ title, reason: '會開啟院內其他系統（已阻擋，下次預設不勾選）' });
          continue;
        }
        if (isConstruction(r.snap.raw, s)) { skipped.push({ title, reason: '施工中' }); prevRaw = r.snap.raw; continue; }
        if (same) { skipped.push({ title, reason: '內容與上一項相同（可能沒有資料）' }); continue; }
        prevRaw = r.snap.raw;
        sections.push({ title: title + (r.ok ? '' : '（載入逾時，內容可能不完整）') + (r.errors ? '（系統曾回報錯誤）' : ''), body: r.snap.body });

        // 第二層：逐筆點入每一筆就診 / 報告，擷取完整明細
        if (s.subSelector) {
          const counters = { consecutive };
          const rebuild = async () => { const re = menuItems(s).find(x => x.label === k.label && x.n === k.n); if (re) { clickEl(re.el); await waitIdle(s); await expandAll(s); } };
          const progress = (j, total, rowLabel) => overlay(`${px}(${i + 1}/${keys.length}) ${esc(title)} › 第 ${j + 1}/${total} 筆：${esc(rowLabel)}`);
          const baseSeen = new Map(state.seenBlocks);
          const dr = await drillRows(title, s, skipEls, r.snap.raw, baseSeen, sections, counters, progress, rebuild, () => findItems(s.subSelector, s));
          consecutive = counters.consecutive;
          if (dr.fatal) { stopReason = '系統要求重新登入或權限不足，已自動停止'; fatal = true; break; }
          if (dr.stopReason) { stopReason = dr.stopReason; break; }
        }
    }
    if (stopReason || state.stop) skipped.push({ title: '（未完成）', reason: stopReason || '使用者手動停止，之後的項目未擷取' });
    return { sections, skipped, fatal };
  }

  // 只抓彙總：把目前畫面當作清單，逐筆點入每一筆就診
  // 年份範圍下拉（#selYearRange）：每次重新查詢元素（換頁後節點可能重建）
  function findYearSelect(s) {
    for (const d of allDocs()) { try { const el = d.querySelector(s.yearSelect); if (el && el.tagName === 'SELECT' && !el.closest('#' + OVERLAY_ID)) return el; } catch (e) {} }
    return null;
  }
  // 「院區選擇」切到所有院區：下拉選單（option 有 所有院區／全部院區）或單選鈕。每位病人抓清單前做一次；
  // 已經是所有院區就不動。state.campusDiag 記下做了什麼（只有選項文字，沒有病人資料）
  const ALL_CAMPUS = /^\s*(所有|全部|全)\s*院區\s*$|^\s*(全部|全院|All)\s*$/i;
  const campusNear = el => { let p = el; for (let i = 0; i < 4 && p; i++, p = p.parentElement) if (/院區/.test((p.textContent || '').slice(0, 300))) return true; return false; };
  async function selectAllCampus(s) {
    if (s.allCampus === false) return false;
    for (const d of allDocs()) {
      for (const el of d.querySelectorAll('select')) {
        if (el.closest('#' + OVERLAY_ID) || !visible(el)) continue;
        const opts = [...el.options], i = opts.findIndex(o => ALL_CAMPUS.test(o.text || ''));
        if (i < 0 || !(opts.some(o => /院區/.test(o.text)) || campusNear(el))) continue;
        if (el.selectedIndex === i) { state.campusDiag = '院區已是「' + opts[i].text.trim() + '」'; return false; }
        el.selectedIndex = i; el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true }));
        state.campusDiag = '院區切到「' + opts[i].text.trim() + '」'; state.lastActivity = Date.now();
        await waitIdle(s); await expandAll(s); return true;
      }
      for (const inp of d.querySelectorAll('input[type=radio],input[type=checkbox]')) {
        if (inp.closest('#' + OVERLAY_ID)) continue;
        const lab = (inp.id && d.querySelector('label[for="' + CSS.escape(inp.id) + '"]')) || inp.closest('label') || inp.parentElement;
        const t = ((lab && lab.textContent) || inp.value || '').trim();
        if (!/^(所有|全部|全)\s*院區$/.test(t)) continue;
        if (inp.checked) { state.campusDiag = '院區已是「' + t + '」'; return false; }
        clickEl(lab && lab.tagName === 'LABEL' ? lab : inp); state.campusDiag = '院區勾選「' + t + '」'; state.lastActivity = Date.now();
        await waitIdle(s); await expandAll(s); return true;
      }
    }
    state.campusDiag = state.campusDiag || '沒有找到院區選擇（或沒有「所有院區」選項）';
    return false;
  }
  async function setYearRange(s, idx) {
    const el = findYearSelect(s);
    if (!el || el.selectedIndex === idx) return !!el;
    el.selectedIndex = idx;
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
    state.lastActivity = Date.now();
    await waitIdle(s);
    await expandAll(s);
    return true;
  }
  // 點上方選單的「彙總」分頁（就診清單在那裡；病人首頁只有基本資料、癌症期別、疫苗等）
  // 找「彙總」：①選單項目文字／提示有「彙總」②整頁任何可點的元素（文字、title、aria-label、tooltip）有「彙總」
  // ③公事包圖示（fa-briefcase）④選單第一項。state.sumDiag 記下找到什麼、點了什麼（只有畫面上的選單文字，沒有病人資料）
  function findSummaryEl(s) {
    const items = menuItems(s);
    const hit = items.find(x => /彙總/.test(x.label + ' ' + tipOf(x.el)));
    if (hit) return { el: hit.el, how: `選單「${hit.label}」` };
    const CLICK = 'a,button,li,[onclick],[role=tab],[role=button],[role=menuitem],[class*=menu],[class*=tab],[class*=nav] *';
    for (const d of allDocs()) {
      let els = [];
      try { els = [...d.querySelectorAll(CLICK)]; } catch (e) { continue; }
      const cand = els.filter(e => !e.closest('#' + OVERLAY_ID) && visible(e) && (/^\s*彙總/.test(e.textContent || '') && (e.textContent || '').trim().length <= 12 || /彙總/.test((e.getAttribute('title') || '') + (e.getAttribute('aria-label') || '') + (e.getAttribute('data-original-title') || '') + (e.getAttribute('mattooltip') || '') + (e.getAttribute('ng-reflect-message') || ''))));
      // 取最內層的那個（<li><a>彙總</a></li> 要點 <a>，點外層的 li 不會觸發連結）
      const el = cand.find(e => !cand.some(o => o !== e && e.contains(o)));
      if (el) return { el, how: `頁面上的「${(el.textContent || el.getAttribute('title') || '').trim().slice(0, 12)}」` };
    }
    for (const d of allDocs()) {
      let ic = null; try { ic = d.querySelector('.fa-briefcase, [class*=briefcase]'); } catch (e) {}
      if (ic && visible(ic)) return { el: ic.closest('a,button,li,div') || ic, how: '公事包圖示' };
    }
    const bc = items.find(x => x.label === '[briefcase]');
    if (bc) return { el: bc.el, how: '公事包圖示' };
    if (items[0]) return { el: items[0].el, how: `沒找到「彙總」，改點選單第一項「${items[0].label}」` };
    return null;
  }
  // 找到的是外層（li、div）時，改點裡面真正可點的連結或按鈕
  const innerClickable = el => { try { return el.querySelector('a[href],a[routerlink],[routerlink],[ng-reflect-router-link],button,[onclick],[role=tab]') || el; } catch (e) { return el; } };
  async function openSummaryTab(s) {
    const f = findSummaryEl(s);
    if (f && !/^(A|BUTTON)$/.test(f.el.tagName)) f.el = innerClickable(f.el);
    const menu = menuItems(s).map(x => x.label + (tipOf(x.el) ? '(' + tipOf(x.el).slice(0, 10) + ')' : '')).slice(0, 15).join('、');
    state.sumDiag = (f ? '點了' + f.how : '找不到「彙總」') + '；畫面上的選單：' + (menu || '（沒找到選單）');
    if (!f) return false;
    clickEl(f.el);
    await waitIdle(s);
    await expandAll(s);
    return true;
  }
  // 自動處理奇美 EPR 的「調閱理由」彈窗（選理由後按「查詢」；若設為 manual 則暫停等使用者手動點）
  function findAccessModal() {
    for (const d of allDocs()) {
      const cands = [...d.querySelectorAll('.modal.in, .modal.show, [role=dialog], .ui-dialog, .swal2-popup, div, form')].filter(el => {
        if (!visible(el) || el.closest('#' + OVERLAY_ID)) return false;
        const t = textOf(el);
        return t.includes('調閱理由') && t.includes('查詢') && el.querySelectorAll('input[type=radio]').length >= 3 && t.length < 2500;
      });
      if (cands.length) return cands[cands.length - 1]; // 最內層的對話框
    }
    return null;
  }
  async function handleAccessReason(s) {
    const dlg = findAccessModal();
    if (!dlg) return false;
    if (s.accessReason === 'manual') {
      state.accessDiag = '等待手動選「調閱理由」';
      overlay('⚠ 畫面上出現「調閱理由」視窗：請手動選擇理由並按「查詢」…');
      for (let i = 0; i < 120 && findAccessModal() && !state.stop; i++) await sleep(500);
      await waitIdle(s);
      return true;
    }
    const reason = s.accessReason || (s.research ? '教學研究' : '臨床業務');
    // 找到對應理由的 radio／label 並點擊
    let radio = null, lbl = null;
    for (const el of dlg.querySelectorAll('label, span, td, div')) {
      if (textOf(el) !== reason) continue;
      lbl = el;
      const fid = el.getAttribute && el.getAttribute('for');
      radio = (fid && dlg.ownerDocument.getElementById(fid)) ||
        (el.querySelector && el.querySelector('input[type=radio]')) ||
        (el.previousElementSibling && el.previousElementSibling.tagName === 'INPUT' ? el.previousElementSibling : null) ||
        (el.parentElement && el.parentElement.querySelector('input[type=radio]'));
      if (radio) break;
    }
    if (radio) {
      try { radio.checked = true; } catch (e) {}
      clickEl(radio);
      radio.dispatchEvent(new Event('change', { bubbles: true }));
    }
    if (lbl) clickEl(lbl);
    await sleep(250);
    const qBtn = [...dlg.querySelectorAll('button, a, input[type=button], input[type=submit], span, div')].find(b => visible(b) && /^查詢$/.test(textOf(b) || b.value || ''));
    if (qBtn) {
      clickEl(qBtn);
      for (let i = 0; i < 20 && findAccessModal() && !state.stop; i++) await sleep(400);
      state.accessDiag = `調閱理由「${reason}」已按查詢` + (findAccessModal() ? '（視窗仍未關閉）' : '');
      await waitIdle(s);
      await sleep(300);
      return true;
    }
    state.accessDiag = `調閱理由「${reason}」找不到查詢鈕`;
    return false;
  }

  // 確保目前顯示的是就診清單：看不到清單列就點「彙總」分頁（切換年份後也可能被帶回首頁），最多試兩次
  async function ensureList(s, getRows) {
    for (let i = 0; i < 2; i++) {
      await handleAccessReason(s);
      if (getRows().length) return true;
      if (!(await openSummaryTab(s))) return false;
      await handleAccessReason(s);
      // 清單常在點了之後才慢慢載入（Loading…）：最多等 12 秒
      for (let t = 0; t < 24 && !getRows().length && !state.stop; t++) {
        if (findAccessModal()) await handleAccessReason(s);
        await sleep(500);
      }
    }
    return getRows().length > 0;
  }

  // 把就診清單的列轉成「彙總清單」文字／表格（年份範圍第二段以後用，避免重複基本資料）
  function rowsAsBody(rows, label, s) {
    const cellsOf = r => [...r.el.children].map(c => textOf(c)).filter((x, i, a) => x || i < a.length);
    if (s.format === 'table') {
      return `<p><b>■ 彙總清單（${esc(label)}）</b></p><table border="1" cellpadding="2" cellspacing="0" style="border-collapse:collapse;font-size:9pt">` +
        rows.map(r => '<tr>' + cellsOf(r).map(c => `<td>${esc(c)}</td>`).join('') + '</tr>').join('') + '</table>';
    }
    return ['■ 彙總清單（' + label + '）', ...rows.map(r => '| ' + cellsOf(r).map(c => c.replace(/\|/g, '／')).join(' | ') + ' |')];
  }

  // 只抓彙總：把目前畫面當作清單，逐筆點入每一筆就診；有年份範圍下拉時，每個範圍都跑一遍（舊資料才找得到）
  async function collectSummary(s, prefix = '') {
    const sections = [], skipped = [];
    const px = prefix ? prefix + ' ' : '';
    state.curTitle = '彙總'; state.campusDiag = '';
    overlay(`${px}讀取彙總…`);
    await handleAccessReason(s);
    const menuEls = menuItems(s).map(x => x.el);          // 擷取時把選單列本身排除
    const skipEls = [...menuEls];
    await waitIdle(s);
    await expandAll(s);
    const getRows = rowGetter(s);
    const counters = { consecutive: 0 };
    const ctx = { seen: new Set(), n: 0, seenLines: new Set() };
    const progress = (j, total, rowLabel) => overlay(`${px}逐筆明細：第 ${j + 1}/${total} 筆 ${esc(rowLabel)}<br><span style="color:#cbd5e1;font-size:12px">每筆間隔約 ${s.delay} 秒${state.delayMul > 1 ? `（系統回應錯誤，自動放慢 ×${state.delayMul.toFixed(1)}）` : ''}，請勿操作頁面${state.batchNote ? '<br>' + esc(state.batchNote) : ''}</span>`);

    // 要跑哪些年份範圍：預設就是目前這一個；有下拉且允許時，全部都跑（目前選的先跑）
    const ysel0 = s.allYears !== false ? findYearSelect(s) : null;
    const origIdx = ysel0 ? ysel0.selectedIndex : 0;
    let ranges = [{ idx: origIdx, label: ysel0 ? (ysel0.options[origIdx] || {}).text || '' : '' }];
    if (ysel0 && ysel0.options.length > 1) {
      // 只切真正的年份範圍（1-7年、8-14年…），跳過「選擇區間」之類不是範圍的選項
      const all = [...ysel0.options].map((o, i) => ({ idx: i, label: (o.text || '').trim() })).filter(r => r.idx !== origIdx && /\d+\s*[-~～–]\s*\d+/.test(r.label));
      ranges = ranges.concat(all);
    }
    ranges[0].label = (ranges[0].label || '').trim();
    if (!s.over8Years && !s.handoff) {
      const lt8 = r => { const m = r.label.match(/(\d+)\s*[-~～–]\s*(\d+)/); return !m || +m[1] < 8; };
      const kept = ranges.filter(lt8);
      if (kept.length) ranges = kept;
    }
    // 交班單：先抓「1-7 年」；1-7 年一筆都沒抓到時才往其他範圍找（避免整份空白）
    if (s.handoff) { const r17 = ranges.find(r => /^\s*1\s*[-~～–]\s*7/.test(r.label)) || ranges[0]; ranges = [r17, ...ranges.filter(r => r !== r17)]; }

    // 病人首頁（基本資料、癌症期別、疫苗…）沒有就診清單：先把首頁內容記下來，之後再點「彙總」分頁找清單
    let landing = null;
    if (!getRows().length) landing = snapshot(s, skipEls);
    const seedLines = body => { if (Array.isArray(body)) { const tm = Number(s.trimMin) || 40; for (const l of body) { const t = l.replace(/\s+/g, ' ').trim(); if (!/^[■|]/.test(l) && t.length >= tm) ctx.seenLines.add(t); } } };
    if (landing) { sections.push({ title: '基本資料', body: landing.body }); seedLines(landing.body); }

    let fatal = false, stopped = '', foundAny = false, listShown = false;
    for (let ri = 0; ri < ranges.length && !state.stop && !fatal && !stopped; ri++) {
      const rg = ranges[ri];
      if (s.handoff && (ctx.hoFull || (ri > 0 && ctx.n > 0))) break;   // 交班單：最近幾次門診、住院都抓到了，不用再往更早的年份找
      if (s.handoff && ri === 0 && rg.idx !== origIdx) await ensureList(s, getRows);   // 先進「彙總」再切年份（首頁切了可能被重設）
      if (ri > 0 || rg.idx !== origIdx) { overlay(`${px}切換年份範圍：${esc(rg.label)}…`); await pace(s); await setYearRange(s, rg.idx); }
      overlay(`${px}載入完整就診清單${rg.label ? '（' + esc(rg.label) + '）' : ''}…`);
      await ensureList(s, getRows);                         // 看不到清單就點「彙總」分頁
      if (await selectAllCampus(s)) await ensureList(s, getRows);   // 院區切到所有院區，清單重新載入
      await scrollLoadAll(s, getRows);
      const rowsNow = getRows();
      if (!rowsNow.length) {
        skipped.push({ title: '年份範圍：' + rg.label, reason: '這個範圍沒有就診紀錄' });
        if (foundAny && s.yearStopEmpty !== false) break;   // 已經找到資料，遇到空範圍就不再往更久以前抓
        continue;
      }
      let baseRaw = '';
      if (!foundAny) {
        const snap = snapshot(s, skipEls);                 // 第一段有資料的範圍：彙總清單
        baseRaw = snap.raw;
        sections.push({ title: '彙總' + (rg.label && ranges.length > 1 ? '（' + rg.label + '）' : ''), body: snap.body });
        seedLines(snap.body);                              // 彙總裡已經出現的文字行，逐筆明細就不要再重複一次
      } else {
        sections.push({ title: '彙總（年份範圍：' + rg.label + '）', body: rowsAsBody(rowsNow, rg.label, s) });
        baseRaw = snapshot(s, skipEls).raw;
      }
      foundAny = true;
      // 點入後若整頁換成明細（清單不見了），依序嘗試：直接改網址回彙總 → 關彈窗 → 按「返回」鈕 → 瀏覽器上一頁；
      // 回來後年份範圍可能被重設，要重新選回這個範圍
      const rebuild = async () => {
        const ensure = async () => { if (ysel0) await setYearRange(s, rg.idx); await ensureList(s, getRows); if (await selectAllCampus(s)) await ensureList(s, getRows); };
        if (await gotoSummary(s)) { await ensure(); if (getRows().length) return; }
        closeOverlayModals(); await sleep(200);
        if (getRows().length) return;
        for (const d of allDocs()) {
          const back = [...d.querySelectorAll('button, a, [role=button], .back, .btn')].find(x => visible(x) && /返回|回上頁|上一頁|回彙總|回清單|回總覽|back/i.test(textOf(x) + ' ' + (x.getAttribute('aria-label') || '')));
          if (back) { clickEl(back); await waitIdle(s); await expandAll(s); await ensure(); if (getRows().length) return; }
        }
        history.back(); await waitIdle(s); await expandAll(s); await ensure();
      };
      const baseSeen = new Map(state.seenBlocks);
      const dr = await drillRows('就診', s, skipEls, baseRaw, baseSeen, sections, counters, progress, rebuild, getRows, ctx);
      if (dr.fatal) { fatal = true; skipped.push({ title: '（未完成）', reason: '系統要求重新登入，已自動停止' }); }
      else if (dr.stopReason) { stopped = dr.stopReason; skipped.push({ title: '（未完成）', reason: dr.stopReason }); }
    }
    if (ctx.skipped && ctx.skipped.length) {
      const byWhy = {}; for (const x of ctx.skipped) (byWhy[x.why] = byWhy[x.why] || []).push(x.key);
      const lines = Object.entries(byWhy).map(([w, ks]) => `「${w}」${ks.length} 筆：` + ks.slice(0, 12).map(k => k.split(' ').slice(0, 3).join(' ')).join('、') + (ks.length > 12 ? `…（另 ${ks.length - 12} 筆）` : ''));
      skipped.push({ title: `略過不重要的就診 ${ctx.skipped.length} 筆（仍列在彙總清單，只是沒點進明細）`, reason: lines.join('；') });
    }
    if (ctx.btnSkipped && ctx.btnSkipped.size) skipped.push({ title: '沒反應的明細按鈕不再點', reason: [...ctx.btnSkipped].map(([l, n]) => `「${l}」略過 ${n} 次`).join('、') + '（前面已連續 2 次點了沒反應；批量時前面病人都沒反應過的按鈕，後面病人也不點）' });
    if (!foundAny && !state.stop) skipped.push({ title: '逐筆明細', reason: '所有年份範圍都找不到就診列：已嘗試點「彙總」分頁（' + (state.sumDiag || '沒有嘗試') + '；' + (state.campusDiag || '院區沒檢查') + (state.accessDiag ? '；' + state.accessDiag : '') + '）。請先手動點開「彙總」、看到就診清單後再按開始；若畫面上其實有清單，請在面板按「設定每次就診列」點一筆範例' });
    if (state.stop) skipped.push({ title: '（未完成）', reason: '使用者手動停止' });
    // 還原使用者原本選的年份範圍
    if (ysel0 && ranges.length > 1) { try { await setYearRange(s, origIdx); } catch (e) {} }
    if (s.medSummary) { const ml = medSummaryLines(); if (ml) sections.splice(1, 0, { title: '用藥彙整', body: ml }); }
    return { sections, skipped, fatal };
  }

  // ---------- 研究擷取 ----------
  // 抓取時要完整（不精簡重複、不略過就診、每類就診都點明細），才能每份文件獨立成一列
  function researchSettings(s) {
    return { ...s, summaryOnly: true, trimRepeat: false, skipVisits: '', medSummary: true, detailBtns: false, detailCats: s.detailCats || '住院,急診', allYears: true, yearStopEmpty: false, over8Years: !!s.over8Years, researchFocus: s.researchFocus !== false, sampleOther: s.sampleOther !== false };   // 門診不點明細按鈕（每筆門診都點會慢很多）
  }
  // 有輸入 ADT／ARPI 開始日時：比最早那個再早 6 個月以前的門診不點進去（診斷期的切片、影像通常在這之內）
  function researchFrom(anchors) {
    const ds = Object.values(anchors || {}).map(EPR_RESEARCH.normDate).filter(Boolean).sort();
    return ds.length ? EPR_RESEARCH.shift(ds[0], -6, 'm') : '';
  }
  function researchOf(out, no, anchors, s) {
    return EPR_RESEARCH.buildRows(out.sections, { no, anchors, meds: state.meds, rules: s.researchRules || EPR_RESEARCH.DEFAULT_RULES, diffOpd: s.researchDiff !== false, dropEmpty: s.researchFocus !== false });
  }
  function researchDownload(rows, summaries, exportCfg) {
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const name = `EPR_research_${summaries.length === 1 ? (summaries[0].no || 'patient') : summaries.length + 'pts'}_${stamp}.xlsx`;
    const files = EPR_RESEARCH.workbook(rows, summaries, exportCfg);
    state.lastXlsx = { files, name };
    try { downloadZip(files, name); } catch (e) { return ''; }
    return name;
  }
  function researchPanel(summaries, rows, name, extra = '') {
    const by = {};
    rows.forEach(r => { by[r.type] = (by[r.type] || 0) + 1; });
    const per = summaries.map(x => {
      const sk = (!rows.length && x.skipped && x.skipped.length) ? `<div style="color:#fca5a5;font-size:12px;margin-top:2px">${x.skipped.map(k => `⚠ ${esc(k.title)}：${esc(k.reason)}`).join('<br>')}</div>` : '';
      return `<div style="margin-top:4px"><b>${esc(x.no)}</b>：ADT ${esc(x.anchors.ADT || '—')}、ARPI ${esc(x.anchors.ARPI || '—')}${sk}<br><span style="color:#cbd5e1;font-size:12px">${(x.notes || []).map(esc).join('<br>')}</span></div>`;
    }).join('');
    overlay(`${extra}✅ 研究擷取完成：共 ${rows.length} 份文件（${Object.entries(by).map(([k, v]) => `${esc(k)} ${v}`).join('、') || '無'}）<br>
      ${name ? `📊 已下載 <code>${esc(name)}</code>（「文件」工作表一份一列：病歷號、日期、文件類型、全文；「用藥」工作表同一種藥合成一段並自動分類；「基本資料」工作表有生日、BMI、追蹤起迄、PSA 趨勢、癌登分期、共病；「檢驗」工作表自動抓出 PSA／Cr／Hb／ALP 等數值時間軸；「說明」工作表列出每位的 ADT／ARPI 日期與注意事項）<br><button data-x>⬇ 再下載一次</button>` : '⚠️ 下載失敗'}
      ${per}<div style="color:#cbd5e1;font-size:12px;margin-top:4px">已去除姓名與身分證號，只留病歷號。可直接把「文件」工作表的列貼進 AI 擷取範本。</div>`, { done: true });
    const btnCss = 'background:#e2e8f0;border:0;border-radius:4px;padding:3px 8px;margin-top:3px;margin-right:4px;cursor:pointer;color:#000';
    const b = document.querySelector('#' + OVERLAY_ID + ' [data-x]');
    if (b) { b.style.cssText = btnCss; b.onclick = () => { if (state.lastXlsx) downloadZip(state.lastXlsx.files, state.lastXlsx.name); }; }
    // 院內 AI 填研究表單：去識別的填表檔（研究編號，不含病歷號）＋分開存的對照表
    if (typeof EPR_FORM === 'undefined' || !rows.length) return;
    const box = document.querySelector('#' + OVERLAY_ID + ' .msg');
    if (!box) return;
    let made;
    try { made = EPR_FORM.makeTask(rows, summaries); } catch (e) { return; }
    const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
    const wrap = document.createElement('div');
    wrap.style.cssText = 'margin-top:6px;font-size:12px;color:#cbd5e1';
    wrap.innerHTML = `🤖 用院內 AI 填研究表單（${made.task.n} 位）：<br><button data-f="send">🤖 直接送院內 AI 填表</button><button data-f="key">🔑 研究編號對照表</button>
      <div data-f="msg" style="margin-top:2px">按「直接送」會打開院內 AI 網頁，在那個分頁點一次「🤖 院內 AI」書籤，就會自動帶入、一位一位填，填完自動下載 Excel。送過去的只有研究編號和去識別的病歷文字；對照表請和結果分開存。</div>
      <details style="margin-top:2px"><summary>改用檔案</summary><button data-f="task">⬇ AI 填表檔（去識別）</button><br>院內 AI 分頁不是從這裡打開的時候：下載這個檔，在書籤的「📊 研究表單」選檔。</details>`;
    box.appendChild(wrap);
    const save = (blob, name) => { const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name; document.documentElement.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 8000); };
    const msg = wrap.querySelector('[data-f="msg"]');
    wrap.querySelectorAll('button').forEach(x => {
      x.style.cssText = btnCss;
      x.onclick = () => {
        if (x.dataset.f === 'task') save(new Blob([JSON.stringify(made.task)], { type: 'application/json' }), `EPR_AI填表檔_${made.task.n}位_${stamp}.json`);
        else if (x.dataset.f === 'key') save(new Blob([made.keyCsv], { type: 'text/csv;charset=utf-8' }), `EPR_研究編號對照表_${stamp}.csv`);
        else sendToAi(made.task, msg);
      };
    });
  }
  // 病歷頁 → 院內 AI 分頁：開分頁，等那邊的書籤說 ready 再用 postMessage 傳（只傳給 AI_ORIGIN、而且是自己開的分頁）
  function sendToAi(task, msg) {
    state.formTask = task;
    state.aiSend = { data: { haiForm: 'task', task }, done: `✔ 已把 ${task.n} 位送到院內 AI 分頁，進度和 Excel 在那個分頁。`, msg };
    openAi(msg, '之後會自動開始，填完自動下載 Excel。');
  }
  // 新病人交班單 → 院內 AI 補寫：items＝[{no, row(【欄名】7 欄), src(精簡原文)}]；只送一次（書籤再點一次不會重跑）
  function sendHoToAi(items, msg) {
    state.aiSend = { data: { haiForm: 'ho', items }, done: `✔ 已把 ${items.length} 位交班單送到院內 AI 分頁，整理好在那個分頁按「➡ 直接加進交班網站」。`, msg, once: true };
    openAi(msg, '之後會自動一位一位整理。');
  }
  // 病歷文字 → 院內 AI 書籤（選範本，一位一份，不用複製貼上）。items＝[{head, text}]；結果留在院內 AI 分頁（交班單 7 欄可以直接加進交班網站）
  const AI_TPLS = [['discharge', '🏠 出院病摘'], ['soap', '📝 SOAP'], ['handoff7', '📋 交班單 7 欄'], ['report', '🩻 報告重點'], ['cancer', '🎗 癌症摘要'], ['handoff', '🔁 交班摘要']];
  const htmlText = h => { const t = document.createElement('textarea'); t.innerHTML = String(h).replace(/<(style|script)[\s\S]*?<\/\1>/gi, '').replace(/<br\s*\/?>|<\/(p|div|tr|h\d|li)>/gi, '\n').replace(/<\/t[dh]>/gi, '\t').replace(/<[^>]+>/g, ''); return t.value.replace(/\n{3,}/g, '\n\n').trim(); };
  function aiRow(items) {
    const d = document.createElement('div');
    d.style.cssText = 'margin-top:8px;font-size:12px;color:#cbd5e1';
    d.innerHTML = `🤖 直接送院內 AI 寫（${items.length} 位，不用複製貼上）：<br>` + AI_TPLS.map(([id, t]) => `<button data-ai="${id}">${t}</button>`).join('') + '<div data-f="msg" style="margin-top:2px">按了會打開院內 AI 網頁，在那個分頁點一次「🤖 院內 AI」書籤就自動一位一位寫。</div>';
    const msg = d.querySelector('[data-f="msg"]');
    d.querySelectorAll('[data-ai]').forEach(b => {
      b.style.cssText = 'background:#0d9488;color:#fff;border:0;border-radius:4px;padding:3px 8px;margin:3px 4px 0 0;cursor:pointer';
      b.onclick = () => {
        const id = b.dataset.ai;
        state.aiSend = { data: { haiForm: 'batch', tpl: id, items }, done: `✔ 已把 ${items.length} 位送到院內 AI 分頁，結果在那個分頁${id === 'handoff7' ? '，按「➡ 直接加進交班網站」' : '（一份一份複製，或存成文字檔）'}。`, msg, once: true };
        openAi(msg, '之後會自動開始。');
      };
    });
    return d;
  }
  function openAi(msg, after) {
    const live = state.aiWin && !state.aiWin.closed;
    if (live) { try { state.aiWin.postMessage({ haiForm: 'ping' }, EPR_FORM.AI_ORIGIN); state.aiWin.focus(); } catch (e) {} }
    else state.aiWin = window.open(EPR_FORM.AI_PAGE, 'epr_hai_form');
    if (!state.aiWin) { msg.textContent = '⚠ 瀏覽器擋了新分頁：請允許這個網站開新視窗，或改用下面的「改用檔案」。'; return; }
    msg.textContent = live ? '已送到剛剛的院內 AI 分頁（那邊的書籤還開著就會直接開始；沒反應就在那個分頁再點一次書籤）。' : '院內 AI 分頁打開了：請到那個分頁點「🤖 院內 AI」書籤（第一次要先在網頁上問一題，例如「22」）。' + after;
  }
  window.addEventListener('message', e => {
    const d = e.data;
    const q = state.aiSend;
    if (!d || d.haiForm !== 'ready' || !q || !state.aiWin || e.source !== state.aiWin || e.origin !== EPR_FORM.AI_ORIGIN) return;
    try { state.aiWin.postMessage(q.data, EPR_FORM.AI_ORIGIN); } catch (x) { return; }
    if (q.msg) q.msg.textContent = q.done;
    if (q.once) state.aiSend = null;
  });

  // ---------- 新病人（預住院）交班單 ----------
  // 只抓最近幾次門診與住院（不點明細按鈕），整理成「交班單 prompt＋程式已整理的欄位＋精簡原文」，貼到院內 A+我要問
  function handoffSettings(s) {
    return { ...s, research: false, handoff: true, summaryOnly: true, trimRepeat: false, skipVisits: '', medSummary: false, detailBtns: false, allYears: true, yearStopEmpty: true, sampleOther: false };
  }
  // 刀房調度板的雲端資料（公開、唯讀；和 index.html 的 SYNC_URL 同一個）：讀今天起 15 天的刀表，10 分鐘內重用
  const BOARD_URL = 'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';
  async function boardDays() {
    if (state.board && Date.now() - state.board.t < 600e3) return state.board;
    const t0 = Date.now() + 8 * 3600e3, keys = [];
    for (let i = 0; i < 15; i++) keys.push('days/' + new Date(t0 + i * 864e5).toISOString().slice(0, 10));
    let days = null, err = '';
    try {
      const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const tm = setTimeout(() => { if (ac) ac.abort(); }, 10000);
      const r = await fetch(BOARD_URL + '?keys=' + encodeURIComponent(keys.join(',')), { credentials: 'omit', signal: ac ? ac.signal : undefined });
      clearTimeout(tm);
      const j = await r.json();
      if (j && j.ok) days = j.value || {}; else err = (j && j.err) || '讀取失敗';
    } catch (e) { err = String(e.message || e); }
    state.board = { t: Date.now(), days, err };
    return state.board;
  }
  // 交班單的「排的手術」：有貼刀表就用刀表；沒有就查刀房調度板
  async function handoffOr(no, pasted) {
    if (pasted && pasted.length) return { or: pasted, note: '' };
    const b = await boardDays();
    if (!b.days) return { or: [], note: `讀不到刀房調度板（${b.err}），沒有帶入排的手術；可以在「多位」框貼 HIS 刀表` };
    return { or: EPR_HANDOFF.boardOrOf(b.days, no), note: '' };
  }
  function handoffOf(out, no, s, extra = '', or = []) {
    return EPR_HANDOFF.build(out.sections, { no, extra, or, prompt: s.handoffPrompt || '' });
  }
  function copyText(t, btn) {
    let ok = false;
    try { const ta = document.createElement('textarea'); ta.value = t; ta.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(ta); ta.select(); ok = document.execCommand('copy'); ta.remove(); } catch (e) {}
    if (navigator.clipboard) navigator.clipboard.writeText(t).then(() => { btn.textContent = '✓ 已複製'; }, () => {});
    if (ok) btn.textContent = '✓ 已複製';
  }
  // items：[{ no, text, draft, counts, error }]；單一病人時可再貼 HIS 資料重組（state.lastHandoff 留著抓到的內容）
  // 複製成「有格式的表格」（貼 Google 文件會變成表格）；不行時退回 Clipboard API
  function copyHtml(html, plain, btn) {
    let ok = false;
    try {
      const d = document.createElement('div'); d.contentEditable = 'true'; d.style.cssText = 'position:fixed;left:-9999px;top:0;background:#fff;color:#000'; d.innerHTML = html; document.body.appendChild(d);
      const r = document.createRange(); r.selectNodeContents(d); const sel = window.getSelection(); sel.removeAllRanges(); sel.addRange(r);
      ok = document.execCommand('copy'); sel.removeAllRanges(); d.remove();
    } catch (e) {}
    if (ok) { btn.textContent = '✓ 已複製'; return; }
    try { navigator.clipboard.write([new ClipboardItem({ 'text/html': new Blob([html], { type: 'text/html' }), 'text/plain': new Blob([plain], { type: 'text/plain' }) })]).then(() => { btn.textContent = '✓ 已複製'; }, () => { btn.textContent = '⚠ 複製失敗'; }); } catch (e) { btn.textContent = '⚠ 複製失敗'; }
  }
  // items：[{ no, row, text, draft, counts, or, error }]；row＝交班單 7 欄（不用 AI）
  // 單一病人時可再貼 HIS 資料重組（state.lastHandoff 留著抓到的內容）
  function handoffPanel(items, extraHtml = '') {
    const ok = items.filter(x => !x.error), one = items.length === 1 && ok.length === 1 && state.lastHandoff;
    const btn = 'background:#e2e8f0;color:#000;border:0;border-radius:4px;padding:3px 8px;cursor:pointer;margin:2px 4px 0 0';
    const big = 'background:#3b82f6;color:#fff;border:0;border-radius:4px;padding:5px 10px;cursor:pointer;margin:3px 4px 0 0;font-size:13px';
    const cell = 'border:1px solid #475569;padding:3px;vertical-align:top;white-space:pre-wrap;min-width:70px;max-width:220px';
    const table = ok.length ? `<div style="overflow:auto;max-height:260px;background:#0f172a;margin-top:6px"><table style="border-collapse:collapse;font-size:11px">
      <tr>${EPR_HANDOFF.COLS.map(c => `<th style="${cell};color:#93c5fd">${esc(c)}</th>`).join('')}</tr>
      ${ok.map(x => `<tr>${x.row.cells.map(c => `<td style="${cell}">${esc(c)}</td>`).join('')}</tr>`).join('')}</table></div>` : '';
    const orNote = ok.map(x => `<div style="font-size:12px;color:${x.or && x.or.length ? '#86efac' : '#cbd5e1'}">${esc(x.no)}：${x.or && x.or.length ? '🗓 ' + x.or.map(r => esc(`${r.date} ${r.time} ${r.ops.join(' + ')}`) + (r.board ? '（調度板，請核對）' : '（刀表）')).join('；') : (state.board && !state.board.days ? '🗓 沒有帶入排的手術（讀不到刀房調度板）' : '🗓 刀房調度板未來 15 天沒有找到這位的刀')}</div>`).join('');
    const rmBox = (no, head, l) => l.length ? `<div style="font-size:12px;background:#1e3a5f;border-radius:4px;padding:4px 6px;margin-top:4px">${head} ${esc(no)}（已加在 Plan 欄最後，⚑ 開頭）：${l.map(it => `<div>${it.need ? '☐' : '•'} ${esc(it.msg)}</div>`).join('')}</div>` : '';
    const rmNote = ok.filter(x => x.remind && x.remind.length).map(x => rmBox(x.no, '📌 入院提醒', x.remind.filter(it => it.k !== 'postop')) + rmBox(x.no, '🩺 術後常規', x.remind.filter(it => it.k === 'postop'))).join('') +
      (ok.some(x => x.remind && x.remind.length) ? '<div style="font-size:11px;color:#cbd5e1">提醒是程式從病歷文字找的，請自己確認；抗凝血藥天數參考 ACCP/CHEST 2022，停不停藥由主治決定；術後常規依科內 Notion「泌尿科病房守則」，拔管時機依病人狀況決定。</div>' : '');
    const errs = items.filter(x => x.error).map(x => `<div>❌ ${esc(x.no)}：${esc(x.error)}</div>`).join('') +
      ok.filter(x => x.warn).map(x => `<div style="background:#7f1d1d;padding:4px 6px;border-radius:4px;margin-top:4px">⚠ ${esc(x.no)}：沒抓到就診紀錄。${esc(x.warn)}<br><button class="hoDiag" data-t="${esc(x.warn)}" style="background:#e2e8f0;color:#000;border:0;border-radius:4px;padding:2px 6px;margin-top:3px;cursor:pointer">📋 複製這段給開發者</button></div>`).join('');
    overlay(`${extraHtml}📝 交班單整理好了${items.length > 1 ? `（${ok.length}/${items.length} 位）` : ''}${errs}${orNote}${rmNote}${table}
      ${ok.length ? `<div style="margin-top:4px"><button class="hoSite" style="${big}">📋 複製，貼到交班網站</button><button class="hoAi" style="${big};background:#0d9488">🤖 送院內 AI 整理${ok.length > 1 ? `（${ok.length} 位）` : ''}</button><button class="hoDoc" style="${btn}">📋 複製成表格（貼 Google 文件）</button></div>
      <div class="hoAiMsg" style="font-size:12px;color:#5eead4;margin-top:2px">🤖 送院內 AI 整理：打開院內 AI 網頁，在那個分頁點「🤖 院內 AI」書籤，就會用程式整理的 7 欄加病歷原文，請院內 AI 補診斷、Plan、整理門診原文；姓名、病歷號、抽血、排刀、⚑ 提醒保留程式抓的。</div>
      <div style="font-size:12px;color:#cbd5e1;margin-top:3px">交班網站 → 即將入院 → ＋ 新增即將入院 → 打開「📋 貼上…」貼上 → 按「↧ 拆到各欄」（好幾位會一次加入，依日期排進交班單）。<br>門診原文（最後一次泌尿科門診）請自己看過再改；姓名年齡、病歷號、抽血、TPV、診斷碼、排的手術是程式直接抓的。</div>
      <div style="font-size:12px;color:#fbbf24">內含姓名、病歷號：只貼到院內的交班網站或交班單。</div>` : ''}
      ${one ? `<details style="margin-top:6px"><summary style="cursor:pointer">➕ 另外貼上 HIS 資料（刀表、最新檢驗…，選填）</summary>
        <textarea class="hoExtra" rows="4" style="width:100%;box-sizing:border-box;color:#000" placeholder="例如：HIS 手術工作表（只會取這位病人的那幾列）、最新檢驗結果"></textarea>
        <button class="hoRe" style="${btn}">🔄 加進去重新整理</button></details>` : ''}
      ${ok.length ? `<details style="margin-top:4px"><summary style="cursor:pointer;font-size:12px">🤖 想讓 A+我要問 幫忙整理（選用）</summary>
        ${ok.map(x => `<div style="margin-top:3px">${esc(x.no)} <button class="hoCopy" data-i="${items.indexOf(x)}" style="${btn}">📋 複製（含 prompt）</button></div>`).join('')}</details>` : ''}`, { done: true });
    const ov = document.getElementById(OVERLAY_ID); if (!ov) return;
    const site = ov.querySelector('.hoSite'); if (site) site.onclick = () => copyText(ok.map(x => EPR_HANDOFF.rowText(x.row)).join('\n'), site);
    const ai = ov.querySelector('.hoAi'); if (ai) ai.onclick = () => sendHoToAi(ok.map(x => ({ no: x.no, row: EPR_HANDOFF.rowText(x.row), src: hoSrc(x.text) })), ov.querySelector('.hoAiMsg'));
    const doc = ov.querySelector('.hoDoc'); if (doc) doc.onclick = () => copyHtml(EPR_HANDOFF.rowsHtml(ok.map(x => x.row)), EPR_HANDOFF.rowsTsv(ok.map(x => x.row)), doc);
    ov.querySelectorAll('.hoCopy').forEach(b => { b.onclick = () => copyText(items[+b.dataset.i].text, b); });
    ov.querySelectorAll('.hoDiag').forEach(b => { b.onclick = () => copyText(`版本 ${BUILD_LABEL}\n${b.dataset.t}`, b); });
    const re = ov.querySelector('.hoRe');
    if (re) re.onclick = async () => {
      const s = await getSettings(); const h = state.lastHandoff;
      items[0] = handoffItem(h.out, h.no, s, ov.querySelector('.hoExtra').value, h.or || [], h.adm || '');
      handoffPanel(items, extraHtml);
    };
  }
  // 給院內 AI 的病歷原文：build 的 text 去掉前面的 A+我要問 prompt（院內 AI 那邊用 HAI.hoEpr 自己的 prompt）
  const hoSrc = t => { const i = String(t || '').indexOf('- 以下是病患的原始文字資料：'); return i >= 0 ? t.slice(i) : String(t || ''); };
  function handoffItem(out, no, s, extra = '', or = [], adm = '') {
    const r = handoffOf(out, no, s, extra, or);
    const rm = EPR_HANDOFF.remindOf(EPR_HANDOFF.row(out.sections, { no, extra, or, adm }), out.sections);   // 入院提醒加在 Plan 欄最後（⚑ 開頭）
    const row = rm.row;
    const nv = out.sections.filter(x => /^就診\d+：/.test(x.title || '')).length;
    const warn = nv ? '' : (out.skipped.length ? out.skipped.map(x => `【${x.title}】${x.reason}`).join(' ／ ') : `（沒有略過紀錄；彙總分頁：${state.sumDiag || '沒有嘗試'}）`);
    return { no, row, text: r.text, draft: r.draft, counts: r.counts, or: row.or, warn, remind: rm.list };
  }

  // ---------- 只抓最後一次就診日 ----------
  // 不點進任何明細，僅切到「彙總」清單讀取列上的日期，找出最大（最近）的就診日
  async function collectLastVisit(s, prefix = '') {
    const px = prefix ? prefix + ' ' : '';
    state.curTitle = '彙總'; state.campusDiag = '';
    overlay(`${px}查詢最後一次就診日…`);
    await handleAccessReason(s);
    await waitIdle(s);
    await expandAll(s);
    const getRows = rowGetter(s);
    const ysel0 = s.allYears !== false ? findYearSelect(s) : null;
    const origIdx = ysel0 ? ysel0.selectedIndex : 0;
    let ranges = [{ idx: origIdx, label: ysel0 ? (ysel0.options[origIdx] || {}).text || '' : '' }];
    if (ysel0 && ysel0.options.length > 1) {
      const all = [...ysel0.options].map((o, i) => ({ idx: i, label: (o.text || '').trim() })).filter(r => r.idx !== origIdx && /\d+\s*[-~～–]\s*\d+/.test(r.label));
      ranges = ranges.concat(all);
    }
    ranges[0].label = (ranges[0].label || '').trim();
    if (!s.over8Years) {
      const lt8 = r => { const m = r.label.match(/(\d+)\s*[-~～–]\s*(\d+)/); return !m || +m[1] < 8; };
      const kept = ranges.filter(lt8);
      if (kept.length) ranges = kept;
    }
    const r17 = ranges.find(r => /^\s*1\s*[-~～–]\s*7/.test(r.label)) || ranges[0];
    ranges = [r17, ...ranges.filter(r => r !== r17)];

    let bestDate = '', bestDetail = '', totalCount = 0;
    for (let ri = 0; ri < ranges.length && !state.stop; ri++) {
      const rg = ranges[ri];
      if (ri === 0 && rg.idx !== origIdx) await ensureList(s, getRows);
      if (ri > 0 || rg.idx !== origIdx) {
        overlay(`${px}切換年份範圍：${esc(rg.label)}…`);
        await pace(s);
        await setYearRange(s, rg.idx);
      }
      overlay(`${px}讀取就診清單${rg.label ? '（' + esc(rg.label) + '）' : ''}…`);
      await ensureList(s, getRows);
      if (await selectAllCampus(s)) await ensureList(s, getRows);
      await scrollLoadAll(s, getRows);
      const rowsNow = getRows();
      if (!rowsNow.length) continue;
      totalCount = rowsNow.length;
      for (const r of rowsNow) {
        const d = EPR_RESEARCH.normDate(dateOf(r.label));
        if (d && (!bestDate || d > bestDate)) {
          bestDate = d;
          bestDetail = r.label.replace(/\s+/g, ' ').trim();
        }
      }
      if (bestDate) break;
    }
    if (ysel0 && ranges.length > 1) { try { await setYearRange(s, origIdx); } catch (e) {} }
    const diag = !bestDate ? `找不到就診列（彙總分頁：${state.sumDiag || '沒有嘗試'}；${state.campusDiag || '院區沒檢查'}${state.accessDiag ? '；' + state.accessDiag : ''}）` : '';
    return { date: bestDate, detail: bestDetail, count: totalCount, warn: diag };
  }

  function lastVisitPanel(items, extraHtml = '') {
    const ok = items.filter(x => !x.error && x.date);
    const btn = 'background:#e2e8f0;color:#000;border:0;border-radius:4px;padding:4px 9px;cursor:pointer;margin:3px 4px 0 0';
    const big = 'background:#3b82f6;color:#fff;border:0;border-radius:4px;padding:5px 10px;cursor:pointer;margin:3px 4px 0 0;font-size:13px';
    const cell = 'border:1px solid #475569;padding:4px 6px;vertical-align:top;font-size:12px';
    const table = `<div style="overflow:auto;max-height:280px;background:#0f172a;margin-top:6px"><table style="border-collapse:collapse;width:100%">
      <tr><th style="${cell};color:#93c5fd;text-align:left">病歷號</th><th style="${cell};color:#93c5fd;text-align:left">最後一次就診日</th><th style="${cell};color:#93c5fd;text-align:left">就診紀錄摘要</th></tr>
      ${items.map(x => `<tr><td style="${cell}">${esc(x.no || '—')}</td><td style="${cell};font-weight:bold;color:${x.date ? '#86efac' : '#fca5a5'}">${esc(x.date || (x.error ? '❌ 失敗' : '—'))}</td><td style="${cell};color:#cbd5e1">${esc(x.error || x.warn || x.detail || '無就診紀錄')}</td></tr>`).join('')}
    </table></div>`;
    overlay(`${extraHtml}📅 最後一次就診日查詢完成（找到 ${ok.length}/${items.length} 位）${table}
      <div style="margin-top:6px">
        <button class="lvCopy" style="${big}">📋 複製（病歷號＋最後就診日，可貼 Excel）</button>
        <button class="lvCopyAll" style="${btn}">📋 複製（含摘要）</button>
        <button class="lvCsv" style="${btn}">⬇ 下載 CSV</button>
      </div>`, { done: true });
    const ov = document.getElementById(OVERLAY_ID); if (!ov) return;
    const c1 = ov.querySelector('.lvCopy');
    if (c1) c1.onclick = () => copyText(items.map(x => `${x.no || ''}\t${x.date || ''}`).join('\n'), c1);
    const c2 = ov.querySelector('.lvCopyAll');
    if (c2) c2.onclick = () => copyText(items.map(x => `${x.no || ''}\t${x.date || ''}\t${x.error || x.warn || x.detail || ''}`).join('\n'), c2);
    const csvBtn = ov.querySelector('.lvCsv');
    if (csvBtn) csvBtn.onclick = () => {
      const q = v => '"' + String(v || '').replace(/"/g, '""') + '"';
      const csv = '\uFEFF' + ['病歷號,最後一次就診日,就診紀錄摘要', ...items.map(x => [q(x.no), q(x.date), q(x.error || x.warn || x.detail || '')].join(','))].join('\n');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
      a.download = `EPR_last_visit_${new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')}.csv`;
      a.click();
    };
  }

  // 單一病人
  async function crawl(keys, mode = 'menus') {
    let s = await getSettings();
    if (s.research) { s = researchSettings(s); mode = 'summary'; s.researchFrom = researchFrom({ ADT: s.researchAdt, ARPI: s.researchArpi }); }
    else if (s.handoff) { s = handoffSettings(s); mode = 'summary'; }
    else if (s.lastVisit) {
      state.running = true; state.stop = false; state.delayMul = 1; state.cleanStreak = 0;
      const no = patientInfo().patient || '';
      let lv = { date: '', detail: '', count: 0, warn: '' };
      setGuard(true);
      try { lv = await collectLastVisit(s); }
      catch (e) { lv = { date: '', detail: '', count: 0, error: String(e.message || e) }; }
      finally { setGuard(false); state.running = false; state.curTitle = ''; }
      return lastVisitPanel([{ no, ...lv }], state.stop ? '⚠ 使用者手動停止<br>' : '');
    }
    state.running = true; state.stop = false; state.events = []; state.seenBlocks = new Map(); state.meds = []; state.medSig = new Set(); state.delayMul = 1; state.cleanStreak = 0; state.btnFail = new Map(); state.btnFailBatch = new Map(); state.btnDiag = new Set();
    const autoSkip = new Set(s.autoSkip || []);
    let out = { sections: [], skipped: [] };
    setGuard(true);
    try { out = await collectSections(keys, s, autoSkip, '', mode); }
    catch (e) { out.skipped.push({ title: '（程式錯誤）', reason: String(e.message || e) }); }
    finally { setGuard(false); state.running = false; state.curTitle = ''; }
    if (autoSkip.size !== (s.autoSkip || []).length) await saveSettings({ autoSkip: [...autoSkip] });
    if (s.research) {
      const no = patientInfo().patient || '';
      const r = researchOf(out, no, { ADT: s.researchAdt, ARPI: s.researchArpi }, s);
      const sum = { no, basics: r.basics, anchors: r.anchors, anchorSrc: r.anchorSrc, medRows: r.medRows, labRows: r.labRows, skipped: out.skipped, notes: [...r.notes, ...(state.stop ? ['⚠ 使用者手動停止，資料不完整'] : [])] };
      return researchPanel([sum], r.rows, researchDownload(r.rows, [sum], s.researchExport));
    }
    if (s.handoff) {
      const no = patientInfo().patient || '';
      const ho = await handoffOr(no, []);
      state.lastHandoff = { out, no, or: ho.or };
      return handoffPanel([handoffItem(out, no, s, '', ho.or)], (state.stop ? '⚠ 使用者手動停止，資料可能不完整<br>' : '') + (ho.note ? `<div style="font-size:12px;color:#fbbf24">${esc(ho.note)}</div>` : ''));
    }
    await exportDocs(out.sections, out.skipped, s);
  }

  // 切換到指定病歷號。優先「直接改網址」（只改 hash 的 ipatient），不動查詢欄，避免觸發系統錯誤視窗；
  // 只有網址裡沒有 ipatient 時才回退用查詢欄。
  // 用「🔎 快速開啟病歷」只輸人事號打開的首頁網址沒有 ipatient（#/index?iuser=…）：一樣在 hash 後面補 ipatient 換病人，
  // 不要回退去動查詢欄（會跳「系統異常，請聯絡…」）
  async function switchPatient(no, s) {
    if (/[?&]ipatient=/.test(location.href) || /[?&]iuser=/i.test(location.hash)) {
      const target = buildPatientUrl(no);
      if (target === location.href) { await waitIdle(s); await handleAccessReason(s); await expandAll(s); return; } // 已經是這位病人
      const ok = await navTo(target, s, listSig(s));
      await handleAccessReason(s);
      await expandAll(s);
      if (ok) return;
    }
    // 回退：填查詢欄 → 按查詢
    const input = document.querySelector(s.patientInput);
    if (!input) throw new Error(`網址沒有 ipatient、也找不到病歷號輸入欄（${s.patientInput}）`);
    try { input.focus(); } catch (e) {}
    try {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, 'value').set;
      setter.call(input, no);
    } catch (e) { input.value = no; }
    input.dispatchEvent(new Event('input', { bubbles: true }));
    input.dispatchEvent(new Event('change', { bubbles: true }));
    input.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
    input.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, key: 'Enter', keyCode: 13, which: 13 }));
    const btn = document.querySelector(s.searchBtn);
    if (btn) clickEl(btn);
    state.lastActivity = Date.now();
    await waitIdle(s);
    await sleep(400);
    await handleAccessReason(s);
  }

  // 批量：多位病人，每位各產生一份
  // 批量進度存檔（IndexedDB）：每完成一位就存，中斷後可「繼續上次批量」。存不了就靜默略過。
  const batchStore = {
    open() {
      return new Promise((res, rej) => {
        try {
          const r = indexedDB.open('eprExporter', 1);
          r.onupgradeneeded = () => r.result.createObjectStore('batch');
          r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
        } catch (e) { rej(e); }
      });
    },
    async getKey(k) {
      try {
        const db = await this.open();
        return await new Promise(res => { const q = db.transaction('batch').objectStore('batch').get(k); q.onsuccess = () => res(q.result || null); q.onerror = () => res(null); });
      } catch (e) { return null; }
    },
    async putKey(k, v) {
      try {
        const db = await this.open();
        await new Promise(res => { const tx = db.transaction('batch', 'readwrite'); tx.objectStore('batch').put(v, k); tx.oncomplete = tx.onerror = tx.onabort = () => res(); });
      } catch (e) {}
    },
    async all() {
      try {
        const db = await this.open();
        return await new Promise(res => {
          const out = []; const q = db.transaction('batch').objectStore('batch').openCursor();
          q.onsuccess = () => { const c = q.result; if (!c) return res(out); out.push({ k: String(c.key), v: c.value }); c.continue(); };
          q.onerror = () => res(out);
        });
      } catch (e) { return []; }
    },
    async del(keys) {
      if (!keys.length) return;
      try {
        const db = await this.open();
        await new Promise(res => { const tx = db.transaction('batch', 'readwrite'); const st = tx.objectStore('batch'); keys.forEach(k => st.delete(k)); tx.oncomplete = tx.onerror = tx.onabort = () => res(); });
      } catch (e) {}
    },
    // 每一批有自己的編號（可同時在兩個分頁各跑一批，互不覆蓋）：b:編號＝清單與進度、p:編號:病歷號＝每位內容
    pkey(id, no) { return id === 'legacy' ? 'p:' + no : `p:${id}:${no}`; },
    async put(v) { v.hb = Date.now(); await this.putKey('b:' + v.id, v); },
    // 新批量開始：只清掉「已完成」或超過 7 天的舊批次，不動其他分頁正在跑的
    async tidy() {
      const all = await this.all(), old = Date.now() - 7 * 864e5, drop = [];
      for (const { k, v } of all) {
        if (k === 'last' && v && (v.finished || (v.updated || 0) < old)) drop.push(k, ...all.filter(x => /^p:[^:]+$/.test(x.k)).map(x => x.k));
        const m = k.match(/^b:(.+)$/);
        if (m && v && (v.finished || (v.hb || 0) < old)) drop.push(k, ...all.filter(x => x.k.startsWith(`p:${m[1]}:`)).map(x => x.k));
      }
      await this.del([...new Set(drop)]);
    },
    // 可續抓的批次：未完成、而且 90 秒內沒有其他分頁在跑；另外回報正在別的分頁跑的批次
    async pending() {
      const all = await this.all(), now = Date.now(), list = [];
      for (const { k, v } of all) {
        if (!v || !v.patients || v.finished) continue;
        if (k === 'last') list.push({ ...v, id: 'legacy', hb: v.updated || 0 });
        else if (/^b:/.test(k)) list.push(v);
      }
      list.sort((a, b) => (b.hb || 0) - (a.hb || 0));
      // 這個分頁自己開的批量（重新整理後 sessionStorage 還在）一定是被中斷的，不是「別的分頁在跑」
      let mine = ''; try { mine = sessionStorage.getItem('eprBatchId') || ''; } catch (e) {}
      const alive = v => v.id !== mine && now - (v.hb || 0) <= 90000;
      return { resumable: list.filter(v => !alive(v) && v.done.length < v.patients.length), running: list.filter(alive) };
    }
  };

  async function crawlBatch(patients, keys, mode = 'menus', resume = null, anchorsBy = null) {
    let s = await getSettings();
    if (s.research) { s = researchSettings(s); mode = 'summary'; }
    else if (s.handoff) { s = handoffSettings(s); mode = 'summary'; }
    anchorsBy = anchorsBy || (resume && resume.anchorsBy) || {};
    const rRows = [], rSums = [], hItems = [], lvItems = [];
    state.running = true; state.stop = false; state.btnFailBatch = new Map(); state.btnDiag = new Set();
    const autoSkip = new Set(s.autoSkip || []);
    // 批量無法用「複製」（剪貼簿一次一份），自動改為下載
    const bs = { ...s, target: s.target === 'copy' ? 'html' : s.target };
    const results = [];
    const zipFiles = [];      // 批量：全部病人收進同一個 ZIP，最後只下載一次
    const asText = bs.format !== 'table';
    const isLvMode = !s.research && !s.handoff && !!s.lastVisit;
    const save = { id: resume && resume.id !== 'legacy' ? resume.id : Date.now().toString(36) + Math.random().toString(36).slice(2, 6), patients, done: [], finished: false, updated: Date.now(), anchorsBy, research: !!s.research, handoff: !s.research && !!s.handoff, lastVisit: isLvMode };
    // 進度存檔：「last」只記清單與已完成的病歷號（很小），每位的內容另存一筆（p:病歷號），
    // 不再每完成一位就把前面所有人的資料整包重寫一次（人越多越慢的原因之一）
    if (resume) {
      for (const d0 of resume.done || []) {
        const d = d0.results ? d0 : ((await batchStore.getKey(batchStore.pkey(resume.id, d0.no))) || { no: d0.no });
        if (resume.id === 'legacy') await batchStore.putKey(batchStore.pkey(save.id, d.no), d);   // 舊格式搬到新編號
        save.done.push({ no: d.no, min: d.min }); (d.results || []).forEach(r => results.push(r)); (d.files || []).forEach(f => zipFiles.push(f)); (d.rRows || []).forEach(r => rRows.push(r)); if (d.rSum) rSums.push(d.rSum); if (d.hItem) hItems.push(d.hItem); if (d.lvItem) lvItems.push(d.lvItem);
      }
    } else await batchStore.tidy();
    await batchStore.put(save);
    try { sessionStorage.setItem('eprBatchId', save.id); } catch (e) {}
    if (resume && resume.id === 'legacy') await batchStore.del(['last']);
    const hbTimer = setInterval(() => { batchStore.put(save); }, 20000);   // 心跳：讓其他分頁知道這批正在跑
    const t0Batch = Date.now(); let nDoneHere = 0;
    const doneSet = new Set(save.done.map(d => d.no));
    let completed = false;
    setGuard(true);
    try {
      for (let p = 0; p < patients.length && !state.stop; p++) {
        const no = patients[p];
        if (doneSet.has(no)) continue; // 繼續上次：已完成的不重抓
        const r0 = results.length, z0 = zipFiles.length, tP = Date.now();
        state.captures = []; state.capKeys.clear(); state.capBytes = 0;
        state.events = []; state.seenBlocks = new Map(); state.meds = []; state.medSig = new Set();
        // 明細按鈕：前面的病人都沒反應過（從沒成功）的，這位病人直接略過；有成功過的照點
        state.btnFail = new Map([...(state.btnFailBatch || new Map())].filter(([, v]) => v >= 2));
        if (bs.research) bs.researchFrom = researchFrom(anchorsBy[no] || {});
        // 每位病人重新開始：前一位遇到錯誤而自動放慢的倍數不帶到下一位（之前會一直累積，越抓越慢）
        state.delayMul = 1; state.cleanStreak = 0;
        document.querySelectorAll('iframe[data-epr-capture]').forEach(f => f.remove());   // 清掉殘留的隱藏框架
        const left = patients.length - p;
        state.batchNote = nDoneHere ? `平均每位 ${((Date.now() - t0Batch) / 60000 / nDoneHere).toFixed(1)} 分，預計還要約 ${Math.round((Date.now() - t0Batch) / 60000 / nDoneHere * left)} 分` : '';
        overlay(`病人 ${p + 1}/${patients.length}：病歷號 <b>${esc(no)}</b> — 切換中…`);
        try { await switchPatient(no, bs); }
        catch (e) { results.push({ no, error: '切換病人失敗：' + (e.message || e) }); break; }
        if (state.stop) break;
        let out = { sections: [], skipped: [] }, lvItem = null;
        if (isLvMode) {
          const lv = await collectLastVisit(bs, `病人 ${p + 1}/${patients.length}（${esc(no)}）`);
          lvItem = { no, ...lv };
        } else {
          out = await collectSections(keys, bs, autoSkip, `病人 ${p + 1}/${patients.length}（${esc(no)}）`, mode);
        }
        // 抓完確認畫面上還是這位病人（兩個分頁同時抓時，若系統在伺服器端記「目前病人」可能被另一頁切走，資料會混到別人）
        const shownNo = (() => { try { const el = document.querySelector(bs.patientInput || '#txtIpatient'); return el && el.value ? el.value.trim() : ''; } catch (e) { return ''; } })();
        const urlNo = patientInfo().patient;
        if ((urlNo && urlNo !== no) || (shownNo && shownNo !== no)) {
          results.push({ no, error: `抓完時畫面上的病歷號變成 ${urlNo && urlNo !== no ? urlNo : shownNo}，資料可能混到別的病人，這位不收錄（請單獨重抓）` });
          continue;
        }
        let rr = null, rSum = null, hItem = null;
        if (isLvMode) {
          lvItems.push(lvItem); results.push({ no, downloaded: 1 });
        } else if (bs.handoff) {
          const ho = await handoffOr(no, (anchorsBy[no] || {}).or);
          hItem = handoffItem(out, no, bs, '', ho.or, (anchorsBy[no] || {}).adm || '');
          hItems.push(hItem); results.push({ no, downloaded: 1 });
        } else if (bs.research) {
          rr = researchOf(out, no, anchorsBy[no] || {}, bs);
          rSum = { no, basics: rr.basics, anchors: rr.anchors, anchorSrc: rr.anchorSrc, notes: rr.notes, medRows: rr.medRows, labRows: rr.labRows, skipped: out.skipped };
          rr.rows.forEach(r => rRows.push(r)); rSums.push(rSum);
          results.push({ no, downloaded: 1, research: rr.rows.length });
        } else {
        const docs = buildDocs(out.sections, out.skipped, bs, no);
        if (bs.target === 'gdoc' && HAS_EXT) {
          const res = await chrome.runtime.sendMessage({ type: 'upload', docs: docs.map(d => ({ name: d.name, html: d.html })), folderId: bs.folderId, openTab: false });
          if (res && res.ok) results.push({ no, files: res.files });
          else { docs.forEach((d, i) => zipFiles.push({ name: `EPR_${no}${docs.length > 1 ? '_' + (i + 1) : ''}${asText ? '.txt' : '.html'}`, text: asText ? d.text : d.html })); results.push({ no, downloaded: docs.length, error: '上傳失敗已放進 ZIP：' + (res ? res.error : '') }); }
        } else {
          docs.forEach((d, i) => zipFiles.push({ name: `EPR_${no}${docs.length > 1 ? '_' + (i + 1) : ''}${asText ? '.txt' : '.html'}`, text: asText ? d.text : d.html }));
          results.push({ no, downloaded: docs.length });
        }
        }
        if (out.fatal) { results.push({ no: '—', error: '系統要求重新登入，已停止批量' }); break; }
        const min = +((Date.now() - tP) / 60000).toFixed(1);
        results.slice(r0).forEach(r => { r.min = min; });
        await batchStore.putKey(batchStore.pkey(save.id, no), { no, min, results: results.slice(r0), files: zipFiles.slice(z0), rRows: rr ? rr.rows : [], rSum, hItem, lvItem });
        save.done.push({ no, min }); save.updated = Date.now(); nDoneHere++;
        await batchStore.put(save);
        if (p === patients.length - 1) completed = true;
        if (p < patients.length - 1 && !state.stop) await pace(bs, isLvMode ? 1 : 2); // 病人之間間隔
      }
      if (state.stop) results.push({ no: '—', error: '使用者手動停止，後面的病人未處理（可按面板的「繼續上次批量」接著抓）' });
      if (autoSkip.size !== (s.autoSkip || []).length) await saveSettings({ autoSkip: [...autoSkip] });
    } catch (e) {
      results.push({ no: '—', error: '程式錯誤：' + (e.message || e) });
    } finally {
      clearInterval(hbTimer);
      setGuard(false); state.running = false; state.curTitle = ''; state.batchNote = '';
    }
    if (completed || save.done.length >= patients.length) { save.finished = true; await batchStore.put(save); }
    else await batchStore.putKey('b:' + save.id, { ...save, hb: 0 });   // 手動停止：其他分頁可立刻接手續抓
    if (isLvMode) {
      const bad = results.filter(r => r.error && !r.downloaded && r.no !== '—').map(r => ({ no: r.no, error: r.error }));
      const note = results.filter(r => r.no === '—').map(r => `⚠ ${esc(r.error)}<br>`).join('');
      return lastVisitPanel([...lvItems, ...bad], note);
    }
    if (bs.handoff) {
      state.lastHandoff = null;
      const bad = results.filter(r => r.error && !r.downloaded && r.no !== '—').map(r => ({ no: r.no, error: r.error }));
      const note = results.filter(r => r.no === '—').map(r => `⚠ ${esc(r.error)}<br>`).join('') + (state.board && !state.board.days && hItems.length ? `<div style="font-size:12px;color:#fbbf24">讀不到刀房調度板（${esc(state.board.err)}），沒有帶入排的手術</div>` : '');
      return handoffPanel([...hItems, ...bad], note);
    }
    if (bs.research) {
      const bad = results.filter(r => r.error && !r.downloaded);
      const extra = bad.length ? bad.map(r => `❌ ${esc(r.no)}：${esc(r.error)}`).join('<br>') + '<br>' : '';
      return researchPanel(rSums, rRows, rRows.length ? researchDownload(rRows, rSums, bs.researchExport) : '', extra);
    }
    let zipName = '';
    if (zipFiles.length) {
      const stamp = new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '');
      zipName = `EPR_batch_${stamp}.zip`;
      const index = ['病歷匯出批量索引', '匯出時間：' + new Date().toLocaleString('zh-TW', { hour12: false }), '工具版本：' + BUILD_LABEL, ''].concat(
        results.map(r => `${r.no}：${r.error && !r.downloaded ? '失敗 — ' + r.error : '已匯出 ' + (r.downloaded || (r.files || []).length) + ' 檔' + (r.error ? '（' + r.error + '）' : '')}`)).join('\n');
      const all = [{ name: '00_索引.txt', text: index }, ...zipFiles];
      try { downloadZip(all, zipName); } catch (e) { zipName = ''; }
      state.lastZip = { all, zipName };
    }
    batchSummary(results, bs, zipName);
  }

  function batchSummary(results, s, zipName) {
    const ok = results.filter(r => !r.error || r.downloaded).length;
    const rows = results.map(r => {
      if (r.files) return `<div>✅ ${esc(r.no)}：` + r.files.map(f => `<a href="${esc(f.webViewLink)}" target="_blank" style="color:#93c5fd">Google 文件</a>`).join(' ') + '</div>';
      if (r.downloaded) return `<div>✅ ${esc(r.no)}：已匯出 ${r.downloaded} 檔${r.min ? `（${r.min} 分）` : ''}${r.error ? '（' + esc(r.error) + '）' : ''}</div>`;
      return `<div>❌ ${esc(r.no)}：${esc(r.error)}</div>`;
    }).join('');
    const tip = !zipName ? '' :
      `<div style="margin-top:6px">📦 全部病人已打包成<b>一個檔案</b>：<code>${esc(zipName)}</code>（只需按一次儲存）<br><button data-zip>⬇ 再下載一次</button></div>
       <div style="color:#cbd5e1;font-size:12px;margin-top:4px">解壓縮後每位病人一個檔（EPR_病歷號.txt）；要放進 Google 文件：上傳到雲端硬碟，右鍵「開啟方式 → Google 文件」。</div>`;
    overlay(`批量結束（成功 ${ok}/${results.length}）<br>${rows}${tip}`, { done: true });
    // 每位病人的文字檔 → 「🤖 直接送院內 AI 寫」（同一位分成好幾檔就接起來）
    const per = {};
    ((state.lastZip && zipName && state.lastZip.all) || []).forEach(f => { const m = /^EPR_(\w+?)(?:_\d+)?\.(txt|html)$/.exec(f.name); if (!m) return; (per[m[1]] = per[m[1]] || []).push(m[2] === 'html' ? htmlText(f.text) : f.text); });
    const aiItems = Object.keys(per).map(no => ({ head: '病歷號 ' + no, text: per[no].join('\n\n') }));
    const ob = document.querySelector('#' + OVERLAY_ID + ' .msg');
    if (aiItems.length && ob) ob.appendChild(aiRow(aiItems));
    const zb = document.querySelector('#' + OVERLAY_ID + ' [data-zip]');
    if (zb) { zb.style.cssText = 'background:#e2e8f0;border:0;border-radius:4px;padding:3px 8px;margin-top:3px;cursor:pointer;color:#000'; zb.onclick = () => { if (state.lastZip) downloadZip(state.lastZip.all, state.lastZip.zipName); }; }
  }

  // ---------- 點選範例模式 ----------
  function startPick(field) {
    const docs = allDocs();
    let last = null;
    overlay(field === 'subSelector'
      ? '請在頁面上<b>點一筆「就診紀錄／報告」項目</b>（會自動找出同類項目）。按 Esc 取消。'
      : '請在頁面上<b>點一個病歷選單項目</b>（例如「門診紀錄」），會自動找出整排選單。按 Esc 取消。');
    const over = e => {
      if (last) last.style.outline = last.__eprOutline || '';
      last = e.target.closest(CLICKABLE) || e.target;
      last.__eprOutline = last.style.outline;
      last.style.outline = '2px dashed #2196f3';
    };
    const cleanup = () => {
      if (last) last.style.outline = last.__eprOutline || '';
      docs.forEach(d => {
        d.removeEventListener('mouseover', over, true);
        d.removeEventListener('click', click, true);
        d.removeEventListener('keydown', key, true);
      });
    };
    const click = async e => {
      if (e.target.closest('#' + OVERLAY_ID)) return;
      e.preventDefault(); e.stopPropagation(); e.stopImmediatePropagation();
      cleanup();
      const sel = selectorFromExample(e.target);
      await saveSettings({ [field]: sel });
      const s = await getSettings();
      const items = findItems(sel, s);
      flash(items.map(x => x.el), '#4caf50', 4000);
      const warn = (field === 'subSelector' && items.length < 2)
        ? '<div style="color:#fca5a5">⚠️ 只找到 1 筆，可能沒抓到每一次就診。請改點「列」的其他位置（例如日期那一格所在的整列）再試一次；若仍只有 1 筆，把這行選擇器回報給我：<br><code style="color:#fde68a;word-break:break-all">' + esc(sel) + '</code></div>'
        : (field === 'subSelector' ? `<div style="color:#86efac">共 ${items.length} 筆就診會被逐一點入。</div>` : '');
      overlay(`已找到 <b>${items.length}</b> 個項目（綠框）。${warn}<br>${HAS_EXT ? '請重新點選外掛圖示，按「開始抓取」。' : ''}`, { done: true });
      if (!HAS_EXT) setTimeout(showPanel, 1800);
    };
    const key = e => { if (e.key === 'Escape') { cleanup(); overlay('已取消', { done: true }); } };
    docs.forEach(d => {
      d.addEventListener('mouseover', over, true);
      d.addEventListener('click', click, true);
      d.addEventListener('keydown', key, true);
    });
  }

  // ---------- 指令 ----------
  async function handle(msg) {
    const s = await getSettings();
    switch (msg.type) {
      case 'status':
        return { running: state.running, captures: state.captures.length, ...patientInfo() };
      case 'detect': {
        const items = menuItems(s);
        flash(items.map(x => x.el));
        return { items: items.map(x => ({ label: x.label, n: x.n, note: x.note })), auto: !s.menuSelector };
      }
      case 'pick':
        startPick(msg.field);
        return { ok: true };
      case 'crawl':
        if (state.running) return { error: '已在執行中' };
        crawl(msg.items, msg.mode || 'menus');
        return { ok: true };
      case 'crawlBatch':
        if (state.running) return { error: '已在執行中' };
        crawlBatch(msg.patients, msg.items, msg.mode || 'menus');
        return { ok: true };
      case 'exportCurrent': {
        if (state.running) return { error: '已在執行中' };
        state.seenBlocks = new Map(); state.events = [];
        await expandAll(s);
        await exportDocs([{ title: pageTitle(s) || '目前畫面', body: snapshot(s).body }], [], s);
        return { ok: true };
      }
      case 'stop':
        state.stop = true;
        return { ok: true };
      case 'clearCaptures':
        state.captures = []; state.capKeys.clear(); state.capBytes = 0;
        return { ok: true };
      case 'resetSkip':
        await saveSettings({ autoSkip: [] });
        return { ok: true };
    }
  }

  if (HAS_EXT) {
    chrome.runtime.onMessage.addListener((msg, sender, send) => {
      handle(msg).then(send, e => send({ error: String(e.message || e) }));
      return true;
    });
    return;
  }

  // ---------- 書籤模式：頁面上的操作面板（取代外掛的彈出視窗） ----------
  // 書籤模式：同一分頁再按書籤會沿用已載入的舊程式，所以面板自己去看有沒有新版（10 分鐘最多一次）
  let lastVerCheck = 0;
  function checkNewer() {
    if (HAS_EXT || /^__/.test(EPR_BUILD) || Date.now() - lastVerCheck < 600000) return;
    lastVerCheck = Date.now();
    try {
      const x = new XMLHttpRequest();
      x.open('GET', 'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/epr/exporter.js?t=' + Date.now(), true);
      x.timeout = 10000;
      x.onload = () => { const m = x.status === 200 && /build:([^#*\n]+)#/.exec(x.responseText.slice(0, 300)); if (m && m[1].trim() > EPR_BUILD) { state.newer = m[1].trim(); const o = document.getElementById(OVERLAY_ID); if (o && !o.querySelector('.newver')) { const d = document.createElement('div'); d.className = 'newver'; d.style.cssText = 'font-size:12px;color:#fbbf24;margin-bottom:4px'; d.textContent = `⚠ 已有新版（${state.newer}）：請重新整理這個病歷頁面再按書籤，才會用到新版`; o.insertBefore(d, o.children[1] || null); } } };
      x.send();
    } catch (e) {}
  }
  async function showPanel() {
    checkNewer();
    if (state.running) return;
    const s = await getSettings();
    rememberUrl();
    allDocs(); // 掛上網路攔截
    const items = menuItems(s);
    flash(items.map(x => x.el));
    const { patient } = patientInfo();
    const sel = (cls, opts, val) => `<select class="${cls}" style="color:#000">${opts.map(([v, t]) => `<option value="${v}" ${String(v) === String(val) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const summaryOnly = s.summaryOnly !== false;
    if (summaryOnly) { overlay('載入完整就診清單…'); await scrollLoadAll(s, () => visitRows(s)); }
    const autoN = visitRows(s).length;
    const rowLabels = visitRows(s).map(r => r.label);
    const skipCount = (sv, kv, only) => rowLabels.filter(l => skipReason(l, { ...s, skipVisits: sv, keepVisits: kv, skipOnlyOutpatient: only })).length;
    const preSkip = skipCount(s.skipVisits, s.keepVisits, s.skipOnlyOutpatient);
    if (autoN) flash(visitRows(s).map(x => x.el), '#4caf50', 2500);
    const remembered = !!savedUrl();
    const card = 'margin:6px 0;padding:7px 8px;background:#0f172a;border-radius:6px';
    const step = n => `<span style="display:inline-block;width:18px;height:18px;line-height:18px;text-align:center;border-radius:50%;background:#3b82f6;font-size:11px;margin-right:4px">${n}</span>`;
    const hint = 'font-size:12px;color:#cbd5e1;margin:3px 0';
    const inp = 'color:#000;border:0;border-radius:4px;padding:3px 6px';
    overlay(`<div style="${hint}">目前病人：<b style="color:#fff">${esc(patient || '未偵測到（請先在 EPR 查詢一位病人）')}</b></div>
      <div style="${card}">${step(1)}<b>要匯出成什麼？</b>
        <label style="display:block;margin:4px 0 2px"><input type="radio" name="eprpur" class="pur" value="normal" ${s.research || s.handoff || s.lastVisit ? '' : 'checked'}> 📄 <b>病歷文字檔</b>：整份病歷，給自己看、交班、貼到 Google 文件</label>
        <label style="display:block"><input type="radio" name="eprpur" class="pur" value="research" ${s.research ? 'checked' : ''}> 📊 <b>研究用 Excel</b>：病理、影像、門診、出院病摘、用藥⋯一份一列，自動去掉姓名與身分證號</label>
        <label style="display:block;margin-top:2px"><input type="radio" name="eprpur" class="pur" value="handoff" ${!s.research && s.handoff ? 'checked' : ''}> 📝 <b>新病人交班單（預住院）</b>：只抓最近幾次門診與住院，整理成黃部長交班單的 7 欄，複製後貼到交班網站就好</label>
        <label style="display:block;margin-top:2px"><input type="radio" name="eprpur" class="pur" value="lastVisit" ${!s.research && !s.handoff && s.lastVisit ? 'checked' : ''}> 📅 <b>只抓最後一次就診日</b>：不點進明細，只看彙總清單找出最近一次就診日期（可單人或批量，速度極快）</label>
        <input type="checkbox" class="rs" ${s.research ? 'checked' : ''} style="display:none">
      </div>
      <div style="${card}">${step(2)}<b>抓哪些病人？</b>
        <label style="margin-left:6px"><input type="radio" name="eprwho" class="who" value="one" checked> 目前這位</label>
        <label><input type="radio" name="eprwho" class="who" value="many"> 多位（批量）</label>
        <div class="whoOne">
          <div class="rsOnly" style="${hint}">ADT／ARPI 開始日（不知道可空白，會從用藥自動推估）：<br>
            ADT <input class="radt" value="${esc(s.researchAdt || '')}" placeholder="2021-10-01" style="width:92px;${inp}">
            ARPI <input class="rarpi" value="${esc(s.researchArpi || '')}" placeholder="2023-01-15" style="width:92px;${inp}"></div>
        </div>
        <div class="whoMany" style="display:none">
          <div style="${hint}">貼上病歷號，一行一位。工具會自動一位一位切換、抓完打包成一個檔案下載。</div>
          <div class="rsOnly" style="${hint}">研究用可在病歷號後面加 ADT、ARPI 開始日（可從試算表直接複製三欄）：<code>12341234　2021-10-01　2023-01-15</code></div>
          <div class="hoOnly" style="${hint}">交班單：也可以直接貼 <b>HIS 手術工作表</b>（和刀房調度板匯入的同一份），會自動找出病歷號，並把排的手術、床號帶進交班單。也可以貼 <b>入院名單</b>（每行最前面是入院日、後面有病歷號，例如 <code>1151228　0　12341234</code>），入院日會寫在第一格，交班網站自動排成預計入院日。</div>
          <textarea class="nos" rows="4" style="width:100%;box-sizing:border-box;color:#000" placeholder="12341234&#10;23456789"></textarea>
          <div class="orInfo hoOnly" style="font-size:12px;color:#86efac"></div>
        </div>
        <div class="resume" style="margin-top:4px"></div>
      </div>
      <div style="${card}">${step(3)}<b>開始</b>
        <span style="margin-left:6px">速度 ${sel('spd', [[5, '慢（最安全）'], [3, '一般'], [1.5, '快']], s.delay)}</span>
        <div style="margin-top:5px"><label style="font-size:12px;cursor:pointer"><input type="checkbox" class="over8" ${s.over8Years ? 'checked' : ''}> 年份超過 8 年（也撈 8–14 年、15–21 年…的舊就診紀錄）</label></div>
        <div style="margin-top:4px;font-size:12px">調閱理由 ${sel('ar', [['', '自動（研究＝教學研究／其他＝臨床業務）'], ['教學研究', '教學研究'], ['臨床業務', '臨床業務'], ['癌登', '癌登'], ['統計分析', '統計分析'], ['manual', '手動選擇（跳出時等我點）']], s.accessReason || '')}</div>
        <div style="margin-top:6px">
          <button data-b="start" class="goOne" style="background:#3b82f6;color:#fff;font-size:14px;padding:5px 14px">▶ 開始匯出這位病人</button>
          <button data-b="batch" class="goMany" style="background:#3b82f6;color:#fff;font-size:14px;padding:5px 14px;display:none">▶ 開始批量匯出</button>
        </div>
        <div style="${hint}">抓取中請不要操作這個分頁（可以切去別的視窗做事，但不要縮小）。抓完會自動下載，不用守著。</div>
      <div class="sumNote" style="${summaryOnly ? '' : 'display:none'};font-size:12px;color:${autoN ? '#86efac' : '#fbbf24'};margin:4px 0">
        ${autoN ? `✓ 找到 ${autoN} 筆就診，可以直接開始` : '目前在病人首頁也沒關係：開始後會自動切到「彙總」找就診清單'}</div>
      </div>
      <details style="margin-top:6px"><summary style="cursor:pointer">🔎 開啟其他病歷</summary>
        <div style="margin:4px 0"><input class="ocno" inputmode="numeric" placeholder="輸入病歷號，Enter" style="width:130px;${inp}">
        <button data-b="open">開啟 ↗</button></div>
        <div class="omsg" style="font-size:12px;color:${remembered ? '#86efac' : '#fbbf24'}">${remembered ? '✓ 已記住你的病歷網址' : '尚未記住網址：在有查到病人的頁面開面板就會自動記住'}</div>
      </details>
      <details style="margin-top:4px"><summary style="cursor:pointer">⚙️ 進階設定（一般不用改）</summary>
        <div style="margin:4px 0 0 4px">
      <div style="margin:6px 0">抓取範圍：<label><input type="radio" name="eprmode" class="m" value="summary" ${summaryOnly ? 'checked' : ''}> 只抓彙總（逐筆點入就診）</label>
        <label><input type="radio" name="eprmode" class="m" value="menus" ${summaryOnly ? '' : 'checked'}> 自選選單</label></div>
      <div class="menuWrap" style="${summaryOnly ? 'display:none' : ''}">找到 <b>${items.length}</b> 個選單（橘框）
        <div class="lst" style="max-height:150px;overflow:auto;background:#0f172a;padding:4px;margin:6px 0;border-radius:4px">
          ${items.map((x, i) => `<label style="display:block"><input type="checkbox" data-i="${i}" ${x.note ? '' : 'checked'}> ${esc(x.label)}${x.note ? ` <span style="color:#fbbf24">（${x.note}）</span>` : ''}</label>`).join('')}
        </div></div>
      <details class="sumNote6" style="${summaryOnly ? '' : 'display:none'};margin:4px 0"><summary style="cursor:pointer">⏭ 略過不重要的就診（預計略過 <b class="skn">${preSkip}</b> / ${rowLabels.length} 筆）</summary>
        <div style="font-size:12px;color:#cbd5e1;margin:3px 0">門診的診斷／科別含這些字 → 不點進明細（仍列在彙總清單）。逗號分隔，清空＝全部都抓。</div>
        <input class="skipv" value="${esc(s.skipVisits || '')}" style="width:100%;box-sizing:border-box;color:#000;padding:3px 6px;border-radius:4px;border:0">
        <div style="font-size:12px;color:#cbd5e1;margin:3px 0">例外（含這些字一律完整抓，例如泌尿科）：</div>
        <input class="keepv" value="${esc(s.keepVisits || '')}" style="width:100%;box-sizing:border-box;color:#000;padding:3px 6px;border-radius:4px;border:0">
        <label style="display:block;margin-top:3px"><input type="checkbox" class="onlyop" ${s.skipOnlyOutpatient !== false ? 'checked' : ''}> 只略過門診（住院、急診一律完整抓）</label>
        <div style="font-size:12px;color:#cbd5e1;margin:3px 0">例行回診科別：只抓最近一次和最早一次（研究擷取也適用）：</div>
        <input class="sparsev" value="${esc(s.sparseVisits || '')}" style="width:100%;box-sizing:border-box;color:#000;padding:3px 6px;border-radius:4px;border:0">
      </details>
      <div class="normOnly">格式 ${sel('fmt', [['text', '精簡文字（頁數少、好閱讀）'], ['table', '保留表格']], s.format)}</div>
      <label class="sumNote2" style="display:${summaryOnly ? 'block' : 'none'}"><input type="checkbox" class="dbtn" ${s.detailBtns !== false ? 'checked' : ''}> 每筆就診裡自動點入明細（完整病摘、醫囑、病程、護理…）</label>
      <label class="sumNote3" style="display:${summaryOnly ? 'block' : 'none'}"><input type="checkbox" class="trim" ${s.trimRepeat !== false ? 'checked' : ''}> 精簡重複：門診等每次只留跟先前不同的文字</label>
      <label class="sumNote5" style="display:${summaryOnly ? 'block' : 'none'}"><input type="checkbox" class="yrs" ${s.allYears !== false ? 'checked' : ''}> 自動切換所有年份範圍（1~7年、8~14年…）</label>
      <label class="sumNote4" style="display:${summaryOnly ? 'block' : 'none'}"><input type="checkbox" class="med" ${s.medSummary !== false ? 'checked' : ''}> 用藥彙整：同一個藥合併成一列</label>
      <label style="display:block"><input type="checkbox" class="api" ${s.appendApi ? 'checked' : ''}> 附上系統 API 原始資料（頁數會變多）</label>
      <div class="rsOnly" style="margin-top:6px;padding-top:4px;border-top:1px solid #334155"><b>研究用 Excel 的規則</b>
        <div style="margin:4px 0;display:flex;gap:4px;flex-wrap:wrap;align-items:center"><span style="font-size:12px;color:#cbd5e1">套用疾病模板：</span>${Object.entries(EPR_RESEARCH.PRESETS).map(([k, p]) => `<button data-preset="${k}" style="font-size:11px;padding:2px 6px;border:0;border-radius:4px;cursor:pointer;background:#e2e8f0;color:#000">${esc(p.label)}</button>`).join('')}</div>
        <div style="${hint}">一行一種文件：<code>文件類型 | 找哪裡 | 時間範圍 | 只留含這些字的 | 必抓</code>。找哪裡：「類別:門診」＝整筆門診；「內文:bone scan/WBBS」＝從內文找提到這些字的句子。時間範圍：全部、ARPI-6m~2026-09-30⋯。必抓：ARPI前後、最後一次。</div>
        <textarea class="rrules" rows="6" style="width:100%;box-sizing:border-box;color:#000;font-size:11px;white-space:pre;overflow-x:auto">${esc(s.researchRules || EPR_RESEARCH.DEFAULT_RULES)}</textarea>
        ${s.researchRules ? '<div style="font-size:12px;color:#fbbf24">你目前用的是自己存的規則；預設規則有更新時不會自動套用，要用新版請按「恢復預設規則」。</div>' : ''}
        <label style="display:block;margin:3px 0"><input type="checkbox" class="rfocus" ${s.researchFocus !== false ? 'checked' : ''}> 🎯 <b>癌症精簡模式</b>：只抓泌尿科、手術外科、血液腫瘤科、放腫（略過急診、他科與洗腎血管通路，速度快 3 倍）</label>
        <label style="display:block;margin:3px 0"><input type="checkbox" class="rdiff" ${s.researchDiff !== false ? 'checked' : ''}> 門診只留和上一次同科門診不同的內容</label>
        ${(() => {
          const ex = s.researchExport || {}, de = EPR_RESEARCH.DEFAULT_EXPORT;
          const sh = { ...de.sheets, ...(ex.sheets || {}) }, bc = { ...de.basicCols, ...(ex.basicCols || {}) }, lg = { ...de.labGroups, ...(ex.labGroups || {}) };
          const ck = (g, k, lbl, v) => `<label style="display:inline-block;margin-right:8px;font-size:12px"><input type="checkbox" class="rx" data-rx="${g}.${k}" ${v !== false ? 'checked' : ''}> ${lbl}</label>`;
          return `<details style="margin:4px 0"><summary style="cursor:pointer;font-size:12px">📊 調整 Excel 輸出項目（工作表／欄位／檢驗）</summary>
            <div style="padding:4px 0 4px 10px;border-left:2px solid #475569">
              <div style="font-size:12px;color:#cbd5e1;margin-bottom:2px">工作表：</div>
              ${ck('sheets', 'docs', '文件', sh.docs)}${ck('sheets', 'meds', '用藥', sh.meds)}${ck('sheets', 'basics', '基本資料', sh.basics)}${ck('sheets', 'labs', '檢驗', sh.labs)}${ck('sheets', 'info', '說明', sh.info)}
              <div style="font-size:12px;color:#cbd5e1;margin:4px 0 2px">「基本資料」欄位：</div>
              ${ck('basicCols', 'stage', '癌登分期', bc.stage)}${ck('basicCols', 'admin', '過敏/DNR/重大傷病', bc.admin)}${ck('basicCols', 'comorb', '共病/過去病史', bc.comorb)}${ck('basicCols', 'bmi', 'BMI', bc.bmi)}${ck('basicCols', 'followUp', '追蹤起迄', bc.followUp)}${ck('basicCols', 'psa', 'PSA趨勢/ADT/ARPI', bc.psa)}
              <div style="font-size:12px;color:#cbd5e1;margin:4px 0 2px">「檢驗」項目群組：</div>
              ${ck('labGroups', 'psa', 'PSA/Testosterone', lg.psa)}${ck('labGroups', 'renal', '腎功能/電解質(Cr/eGFR/Na/K)', lg.renal)}${ck('labGroups', 'cbc', '血球(Hb/WBC/ANC/PLT)', lg.cbc)}${ck('labGroups', 'liver', '肝功能與代謝(ALP/LDH/Ca/Alb/AST/ALT/T-Bil/HbA1c)', lg.liver)}
              <div style="margin-top:4px"><label style="font-size:12px"><input type="checkbox" class="rxm" ${(ex.onlyTaggedMeds !== undefined ? ex.onlyTaggedMeds : de.onlyTaggedMeds) ? 'checked' : ''}> 「用藥」只留研究相關分類（略過止痛／胃藥等常規用藥）</label></div>
            </div></details>`;
        })()}
        <button data-b="rreset">恢復預設規則</button>
      </div>
      <div class="hoOnly" style="margin-top:6px;padding-top:4px;border-top:1px solid #334155">交班單 prompt（貼到 A+我要問 時放在最前面；可改成你的格式）：
          <textarea class="hprompt" rows="6" style="width:100%;box-sizing:border-box;color:#000;font-size:11px">${esc(s.handoffPrompt || EPR_HANDOFF.DEFAULT_PROMPT)}</textarea>
          <button data-b="hreset">恢復預設 prompt</button></div>
      <div style="margin-top:6px;display:flex;gap:4px;flex-wrap:wrap">
        <button data-b="pickSub">${s.subSelector ? '重設就診列' : '設定每次就診列'}</button>
        <button data-b="pickMenu">點選範例選單</button>
        <button data-b="current">只匯出目前畫面</button>
        ${(s.autoSkip || []).length ? '<button data-b="resetSkip">重設略過清單</button>' : ''}
      </div>
        </div>
      </details>
      <details style="margin-top:4px"><summary style="cursor:pointer">🛠 抓不到東西時（疑難排解）</summary>
        <div style="${hint}">先在病歷上點開一筆住院或急診，再按下面的按鈕，把結果複製給開發者。</div>
        <button data-b="diag">🩺 檢查明細按鈕</button>
        <button data-b="probe">🔍 錄下我手動點一次</button>
        <div style="${hint}">${s.allYears === false ? '⚠️ 你關掉了「自動切換所有年份範圍」：開始前請先把上方「年份範圍」選到最大。' : '年份範圍會自動切換，不用手動選。'}</div>
      </details>
      <div style="margin-top:8px;text-align:right"><button data-b="close">關閉</button></div>`);
    const o = document.getElementById(OVERLAY_ID);
    const curMode = () => o.querySelector('.m:checked').value;
    o.querySelectorAll('.m').forEach(r => r.onchange = async () => {
      await saveSettings({ summaryOnly: curMode() === 'summary' });
      o.querySelector('.menuWrap').style.display = curMode() === 'summary' ? 'none' : '';
      o.querySelector('.sumNote').style.display = curMode() === 'summary' ? '' : 'none';
      o.querySelector('.sumNote2').style.display = curMode() === 'summary' ? 'block' : 'none';
      o.querySelector('.sumNote3').style.display = curMode() === 'summary' ? 'block' : 'none';
      o.querySelector('.sumNote4').style.display = curMode() === 'summary' ? 'block' : 'none';
      o.querySelector('.sumNote5').style.display = curMode() === 'summary' ? 'block' : 'none';
      o.querySelector('.sumNote6').style.display = curMode() === 'summary' ? '' : 'none';
    });
    // 步驟 1、2 的切換：研究用／文字檔／交班單／只抓最後一次就診日、這位／多位
    const syncUi = () => {
      const pur = o.querySelector('.pur:checked').value, rs = pur === 'research', ho = pur === 'handoff', lv = pur === 'lastVisit', many = o.querySelector('.who:checked').value === 'many';
      o.querySelector('.rs').checked = rs;
      o.querySelectorAll('.rsOnly').forEach(e => { e.style.display = rs ? '' : 'none'; });
      o.querySelectorAll('.normOnly').forEach(e => { e.style.display = rs || ho || lv ? 'none' : ''; });
      o.querySelectorAll('.hoOnly').forEach(e => { e.style.display = ho ? '' : 'none'; });
      o.querySelector('.whoOne').style.display = many ? 'none' : '';
      o.querySelector('.whoMany').style.display = many ? '' : 'none';
      o.querySelector('.goOne').style.display = many ? 'none' : '';
      o.querySelector('.goMany').style.display = many ? '' : 'none';
    };
    const isHo = () => o.querySelector('.pur:checked').value === 'handoff';
    const isLv = () => o.querySelector('.pur:checked').value === 'lastVisit';
    // 交班單：多位框貼的是刀表時，解析出病人與排的手術；可只選某一天
    const orPicked = () => { const rows = EPR_HANDOFF.orListOf(o.querySelector('.nos').value || ''); const d = (o.querySelector('.orDay') || {}).value || ''; return d ? rows.filter(r => r.date === d) : rows; };
    // 入院名單（入院日 … 病歷號）：入院日放第一格第一行＝交班網站的預計入院日
    const admPicked = () => { const rows = EPR_HANDOFF.admListOf(o.querySelector('.nos').value || ''); const d = (o.querySelector('.admDay') || {}).value || ''; return d ? rows.filter(r => r.adm === d) : rows; };
    const orInfo = () => {
      const box = o.querySelector('.orInfo'); if (!box) return;
      const rows = EPR_HANDOFF.orListOf(o.querySelector('.nos').value || '');
      if (!rows.length) {
        const al = EPR_HANDOFF.admListOf(o.querySelector('.nos').value || '');
        if (!al.length) { box.innerHTML = ''; return; }
        const ad = [...new Set(al.map(r => r.adm))].sort(), ac = (o.querySelector('.admDay') || {}).value || '';
        box.innerHTML = `✓ 入院名單：${al.length} 位（入院日會寫在第一格，交班網站照這天排）　只整理 <select class="admDay" style="color:#000"><option value="">全部日期</option>${ad.map(d => `<option value="${d}" ${d === ac ? 'selected' : ''}>${d}（${al.filter(r => r.adm === d).length} 位）</option>`).join('')}</select>`;
        box.querySelector('.admDay').onchange = orInfo;
        return;
      }
      const days = [...new Set(rows.map(r => r.date))];
      const cur = (o.querySelector('.orDay') || {}).value || '';
      box.innerHTML = `✓ 刀表：${rows.length} 台、${new Set(rows.map(r => r.no)).size} 位病人　只整理 <select class="orDay" style="color:#000"><option value="">全部日期</option>${days.map(d => `<option value="${d}" ${d === cur ? 'selected' : ''}>${d}（${rows.filter(r => r.date === d).length} 位）</option>`).join('')}</select>`;
      box.querySelector('.orDay').onchange = orInfo;
    };
    o.querySelector('.nos').addEventListener('input', orInfo);
    o.querySelectorAll('.pur').forEach(r => r.onchange = async () => { syncUi(); await saveSettings({ research: o.querySelector('.rs').checked, handoff: isHo(), lastVisit: isLv() }); });
    o.querySelectorAll('.who').forEach(r => r.onchange = () => { syncUi(); if (o.querySelector('.who:checked').value === 'many') o.querySelector('.nos').focus(); });
    syncUi();
    const refreshSkip = () => { const e = o.querySelector('.skn'); if (e) e.textContent = skipCount(o.querySelector('.skipv').value, o.querySelector('.keepv').value, o.querySelector('.onlyop').checked); };
    ['.skipv', '.keepv'].forEach(q => { const e = o.querySelector(q); if (e) e.addEventListener('input', refreshSkip); });
    const oo = o.querySelector('.onlyop'); if (oo) oo.addEventListener('change', refreshSkip);
    const oc = o.querySelector('.ocno');
    if (oc) oc.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); o.querySelector('[data-b=open]').click(); } });
    const chosenKeys = () => [...o.querySelectorAll('.lst input:checked')].map(c => ({ label: items[+c.dataset.i].label, n: items[+c.dataset.i].n }));
    batchStore.pending().then(({ resumable, running }) => {
      const box = o.querySelector('.resume');
      if (!box) return;
      running.forEach(sv => { const d = document.createElement('div'); d.style.cssText = 'font-size:12px;color:#86efac'; d.textContent = `▶ 另一個分頁正在批量（${sv.done.length}/${sv.patients.length}）`; box.appendChild(d); });
      resumable.slice(0, 3).forEach(sv => {
        const left = sv.patients.filter(n => !sv.done.some(d => d.no === n));
        const btn = document.createElement('button');
        btn.textContent = `⏯ 繼續上次批量（${sv.patients[0]} 等 ${sv.patients.length} 位，已完成 ${sv.done.length}，剩 ${left.length} 位）`;
        btn.style.cssText = 'display:block;margin-top:3px;background:#f59e0b;color:#000;border:0;border-radius:4px;padding:4px 8px;cursor:pointer';
        btn.onclick = async () => {
          if (!sv.research && !sv.handoff && !sv.lastVisit && curMode() === 'menus' && !chosenKeys().length) { alert('請先勾選要抓的選單'); return; }
          if (!!sv.research !== o.querySelector('.rs').checked || !!sv.handoff !== isHo() || !!sv.lastVisit !== isLv()) { o.querySelector('.rs').checked = !!sv.research; await saveSettings({ research: !!sv.research, handoff: !!sv.handoff, lastVisit: !!sv.lastVisit }); }
          if (!confirm(`接著抓剩下的 ${left.length} 位（前面 ${sv.done.length} 位已存好，最後會一起打包）。確定？`)) return;
          crawlBatch(sv.patients, chosenKeys(), curMode(), sv);
        };
        box.appendChild(btn);
      });
    });
    const readExport = () => {
      const cfg = { sheets: {}, basicCols: {}, labGroups: {}, onlyTaggedMeds: o.querySelector('.rxm') ? o.querySelector('.rxm').checked : true };
      o.querySelectorAll('.rx').forEach(el => { const [g, k] = el.dataset.rx.split('.'); cfg[g][k] = el.checked; });
      return cfg;
    };
    o.querySelectorAll('[data-preset]').forEach(b => b.onclick = async () => {
      const p = EPR_RESEARCH.PRESETS[b.dataset.preset]; if (!p) return;
      o.querySelector('.rrules').value = p.rules;
      await saveSettings({ researchRules: p.rules === EPR_RESEARCH.DEFAULT_RULES ? '' : p.rules });
    });
    o.querySelectorAll('[data-b]').forEach(b => {
      const primary = b.dataset.b === 'start' || b.dataset.b === 'batch';   // 主要按鈕保留藍色與較大的尺寸
      b.style.cssText = (primary ? 'padding:4px 8px;' : '') + (b.getAttribute('style') || '') + ';border:0;border-radius:4px;cursor:pointer;' + (primary ? '' : 'padding:4px 8px;background:#e2e8f0;color:#000');
      b.onclick = async () => {
        const a = b.dataset.b;
        await saveSettings({ appendApi: o.querySelector('.api').checked, format: o.querySelector('.fmt').value, delay: Number(o.querySelector('.spd').value), summaryOnly: curMode() === 'summary', detailBtns: o.querySelector('.dbtn').checked, trimRepeat: o.querySelector('.trim').checked, medSummary: o.querySelector('.med').checked, allYears: o.querySelector('.yrs').checked, over8Years: o.querySelector('.over8').checked, accessReason: o.querySelector('.ar').value, skipVisits: o.querySelector('.skipv').value.trim(), keepVisits: o.querySelector('.keepv').value.trim(), skipOnlyOutpatient: o.querySelector('.onlyop').checked, sparseVisits: o.querySelector('.sparsev').value.trim(), research: o.querySelector('.rs').checked, handoff: isHo(), lastVisit: isLv(), handoffPrompt: (() => { const v = o.querySelector('.hprompt').value.trim(); return v === EPR_HANDOFF.DEFAULT_PROMPT.trim() ? '' : v; })(), researchFocus: o.querySelector('.rfocus').checked, researchDiff: o.querySelector('.rdiff').checked, researchAdt: o.querySelector('.radt').value.trim(), researchArpi: o.querySelector('.rarpi').value.trim(), researchRules: o.querySelector('.rrules').value.trim() === EPR_RESEARCH.DEFAULT_RULES.trim() ? '' : o.querySelector('.rrules').value.trim(), researchExport: readExport() });
        const mode = curMode();
        if (a === 'close') o.remove();
        else if (a === 'diag') {
          const bs = detailButtons({ ...s, detailBtns: true, detailButtons: s.detailButtons || DEFAULTS.detailButtons });
          const shape = el => { try { const c = el.cloneNode(true); c.querySelectorAll('*').forEach(n => { for (const t of [...n.childNodes]) if (t.nodeType === 3) t.remove(); }); for (const t of [...c.childNodes]) if (t.nodeType === 3) t.remove(); return c.outerHTML.replace(/\s+/g, ' ').slice(0, 400); } catch (e) { return '?'; } };   // 只留標籤與屬性，不含畫面文字
          const w = window, lib = [w.jQuery ? 'jQuery ' + (w.jQuery.fn && w.jQuery.fn.jquery) : '', w.angular ? 'AngularJS ' + ((w.angular.version || {}).full || '') : '', w.ng ? 'Angular' : '', w.Vue ? 'Vue' : '', w.React ? 'React' : ''].filter(Boolean).join('、') || '（沒偵測到常見框架）';
          const txt = bs.length ? [`版本 ${BUILD_LABEL}；網頁框架：${lib}`, ...bs.map((b, i) => `${i + 1}. ${b.label}：${btnSig(b.el)}\n   按鈕程式：${btnHandler(b.el)}`), '按鈕所在區塊：' + shape(bs[0].el.parentElement || bs[0].el)].join('\n') : '畫面上沒有找到明細按鈕：請先在彙總清單點開一筆住院或急診，再按一次。';
          overlay(`🩺 目前畫面的明細按鈕（${bs.length} 個）。按「複製」後貼給開發者（只有程式碼，不含病人資料）：<textarea readonly class="dtxt" style="width:100%;height:200px;color:#000;font-size:11px">${esc(txt)}</textarea><button class="dcopy" style="color:#000">📋 複製</button>`, { done: true });
          { const ov = document.getElementById(OVERLAY_ID), b = ov && ov.querySelector('.dcopy'); if (b) b.onclick = () => { const t = ov.querySelector('.dtxt'); t.select(); let ok = false; try { ok = document.execCommand('copy'); } catch (e) {} if (navigator.clipboard) navigator.clipboard.writeText(t.value).then(() => { b.textContent = '✓ 已複製'; }, () => {}); if (ok) b.textContent = '✓ 已複製'; }; }
          return;
        }
        else if (a === 'probe') { probeClick(); return; }
        else if (a === 'hreset') { o.querySelector('.hprompt').value = EPR_HANDOFF.DEFAULT_PROMPT; await saveSettings({ handoffPrompt: '' }); }
        else if (a === 'rreset') { o.querySelector('.rrules').value = EPR_RESEARCH.DEFAULT_RULES; await saveSettings({ researchRules: '' }); }
        else if (a === 'pickMenu') startPick('menuSelector');
        else if (a === 'pickSub') {
          if (s.subSelector) { await saveSettings({ subSelector: '' }); showPanel(); }
          else startPick('subSelector');
        } else if (a === 'resetSkip') { await handle({ type: 'resetSkip' }); showPanel(); }
        else if (a === 'current') handle({ type: 'exportCurrent' });
        else if (a === 'open') {
          const no = (o.querySelector('.ocno').value || '').trim();
          if (!no) { o.querySelector('.ocno').focus(); return; }
          const err = openChart(no);
          o.querySelector('.omsg').textContent = err || ('已開啟 ' + no);
        }
        else if (a === 'start') {
          if (!o.querySelector('.rs').checked && !isHo() && !isLv() && mode === 'menus' && !chosenKeys().length) { alert('請勾選要抓的選單'); return; }
          crawl(chosenKeys(), mode);
        }
        else if (a === 'batch') {
          const orRows = isHo() ? orPicked() : [];
          const admRows = isHo() && !orRows.length ? admPicked() : [];
          const parsed = orRows.length ? [...new Set(orRows.map(r => r.no))].map(no => ({ no, anchors: { or: orRows.filter(r => r.no === no) } })) : admRows.length ? admRows.map(r => ({ no: r.no, anchors: { adm: r.adm } })) : EPR_RESEARCH.parsePatients(o.querySelector('.nos').value || '');
          const patients = parsed.map(x => x.no);
          const anchorsBy = Object.fromEntries(parsed.map(x => [x.no, x.anchors]));
          const rs = o.querySelector('.rs').checked;
          if (!patients.length) { alert('請先在批量框貼上病歷號（一行一個）'); return; }
          if (!rs && !isHo() && !isLv() && mode === 'menus' && !chosenKeys().length) { alert('請先勾選要抓的選單'); return; }
          if (confirm(isLv() ? `查詢 ${patients.length} 位病人的最後一次就診日（不點進明細）。確定開始？` : isHo() ? `整理 ${patients.length} 位預住院病人的交班單資料（每位只抓最近幾次門診與住院）。確定開始？` : rs ? `研究擷取 ${patients.length} 位病人，最後輸出一個 Excel（一份文件一列）。\n每位之間會間隔數秒。確定開始？` : `將依序抓取 ${patients.length} 位病人，每位各產生一份檔案。\n每位之間會間隔數秒。確定開始？`)) crawlBatch(patients, chosenKeys(), mode, null, anchorsBy);
        }
      };
    });
  }
  window.__eprBookmarklet = { show: showPanel };
  showPanel();
})();
