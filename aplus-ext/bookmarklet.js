/* A+ 交班小幫手：書籤版（臨時在別台院內電腦用，不用安裝外掛）。
   書籤（aplus.html 的「⚡ A+ 交班」）在 A+巡房大聯盟頁面點一下 → 載入這個檔（window.__hoxBase＝它的來源資料夾）
   → 從同一個地方抓外掛的 core.js、remind.js、page.js、content.js 直接在頁面裡跑，所以永遠和外掛同一版。
   和外掛的差別：沒有背景程式（沒有定時整理、手機遙控、自動更新）；登入只存在這個分頁（sessionStorage），關掉分頁就清掉；
   直接從頁面連 Apps Script（和交班網站一樣的跨網域 POST）。 */
(async function () {
  const root = document.getElementById('hox-root');
  const tk = window.__hoxTok; window.__hoxTok = null;   // 已登入的書籤帶來的登入憑證
  const old = () => alert('這個書籤的登入已經過期。\n請在交班單選單「🩺 交班工具 › ⚡ A+ 交班書籤」重新產生；這次可以先用「快速登入」或登入碼。');
  // 頁面上已經有面板（裝了外掛但沒登入，或前一個書籤登出了）：把書籤的登入交給它，不然會又要登入
  if (root && tk && tk.token) { if (tk.exp > Date.now()) window.postMessage({ src: 'hox-bm', tok: { token: tk.token, exp: tk.exp, me: tk.me || null } }, location.origin); else old(); }
  if (root) { const b = root.shadowRoot && root.shadowRoot.querySelector('[data-open]'); if (b) b.click(); return; } // 已經開過（或裝了外掛）
  if (!/巡房大聯盟|%E5%B7%A1%E6%88%BF%E5%A4%A7%E8%81%AF%E7%9B%9F/.test(location.href)) { alert('請在 A+巡房大聯盟 頁面點這個書籤。'); return; }
  const SYNC_URL = 'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';
  const base = window.__hoxBase || 'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/aplus-ext/';
  const get = async f => { const r = await fetch(base + f + '?t=' + Date.now(), { cache: 'no-store' }); if (!r.ok) throw new Error(f + ' ' + r.status); return r.text(); };
  const [core, page, cont, rem] = await Promise.all(['core.js', 'page.js', 'content.js', 'remind.js'].map(get));

  // 外掛 chrome API 的替身：storage → 這個分頁的 sessionStorage；gs → 直接連 Apps Script；其他（通知、定時）不做
  const K = 'hoxbm:', SS = window.sessionStorage;
  const rd = k => { try { const v = SS.getItem(K + k); return v == null ? undefined : JSON.parse(v); } catch (e) { return undefined; } };
  const shim = {
    storage: { local: {
      get: (k, cb) => { const o = { [k]: rd(k) }; if (cb) cb(o); return Promise.resolve(o); },
      set: (o, cb) => { Object.keys(o).forEach(k => { try { SS.setItem(K + k, JSON.stringify(o[k])); } catch (e) {} }); if (cb) cb(); return Promise.resolve(); },
      remove: (k, cb) => { try { SS.removeItem(K + k); } catch (e) {} if (cb) cb(); return Promise.resolve(); }
    } },
    runtime: {
      lastError: null,
      onMessage: { addListener() {} },
      sendMessage: (m, cb) => {
        if (!m || m.type !== 'gs') { if (cb) cb(); return; }
        fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: '' }, m.body || {})) })
          .then(r => r.json())
          .then(j => cb && cb(j), e => cb && cb({ ok: false, err: '連不到 Apps Script：' + (e && e.message || e) }));
      }
    }
  };
  // 交班單側邊欄產生的書籤（已含登入）：把短效登入憑證放進這個分頁的登入狀態，不用再登入
  if (tk && tk.token) {
    if (tk.exp > Date.now()) { try { SS.setItem(K + 'auth', JSON.stringify({ token: tk.token, exp: tk.exp, me: tk.me || null })); } catch (e) {} }
    else old();
  }
  window.__hoxBM = 1;
  new Function(core + '\n;window.HOX = HOX;')();
  new Function(rem + '\n;window.HOXR = HOXR;')();   // 入院提醒
  new Function('chrome', page)(undefined);   // 在頁面環境跑（不是外掛環境）
  new Function('chrome', cont)(shim);
  // 面板讀完設定才畫出按鈕：等它出現再自動打開
  for (let i = 0; i < 40; i++) {
    const h = document.getElementById('hox-root'), b = h && h.shadowRoot && h.shadowRoot.querySelector('[data-open]');
    if (b) { b.click(); break; }
    await new Promise(r => setTimeout(r, 50));
  }
})().catch(e => alert('A+ 交班小幫手（書籤版）載入失敗：' + (e && e.message || e) + '\n這台電腦或醫院網頁可能擋掉外部程式，請改用外掛。'));
