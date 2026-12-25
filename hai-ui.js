/* 院內 AI 對話框（科務入口網頁用，先載入 hai-core.js）。
   HAI.run({tpl, text, title, useLabel, onUse}) ：
   - 這台電腦有設定、而且這個網站連得到院內 AI → 直接送出，顯示回覆，可複製或「填入」（onUse）。
   - 連不到（院外、或院內 AI 不接受別的網站呼叫）→ 「🤖 開院內 AI 分頁自動跑」（relay）：打開院內 AI 網頁，使用者在那個分頁點一次書籤，
     書籤說 {haiForm:'ready'} 後這裡送 {haiForm:'batch', tpl, items, back:true}，跑完書籤送回 {haiForm:'result', res}，直接顯示在這裡（不用複製貼上）。
     「複製 prompt」收在「其他方法」。
   第一次直接連線前先送一句無害的「連線測試」，確定連得到才送病人資料；結果記在這台電腦（hai:direct）。
   HAI.settingsUI(el)：院內小工具頁的設定區（貼設定碼、測試連線、清除）。 */
(function () {
  const H = window.HAI;
  if (!H) return;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const CSS = '.haiX{position:fixed;inset:0;background:rgba(0,0,0,.45);z-index:99999;display:flex;align-items:center;justify-content:center;padding:12px}'
    + '.haiX .haiB{background:var(--card,#fff);color:var(--ink,#1b1830);border-radius:14px;max-width:720px;width:100%;max-height:92vh;overflow:auto;padding:14px 16px;box-shadow:0 10px 40px rgba(0,0,0,.35);font:15px/1.6 "Noto Sans TC","Microsoft JhengHei",system-ui,sans-serif}'
    + '.haiX h3{margin:0 0 6px;font-size:17px}.haiX textarea{width:100%;box-sizing:border-box;font:14px/1.5 Consolas,"Microsoft JhengHei",monospace;border:1px solid var(--line,#ccc);border-radius:8px;padding:8px;background:transparent;color:inherit}'
    + '.haiX .haiR{display:flex;gap:8px;flex-wrap:wrap;align-items:center;margin:8px 0}.haiX button{font:inherit;border:1px solid #0b5563;background:#0b5563;color:#fff;border-radius:9px;padding:6px 14px;cursor:pointer}'
    + '.haiX button.o{background:transparent;color:#0b5563}@media (prefers-color-scheme:dark){.haiX button.o{color:#7cc7d3;border-color:#7cc7d3}}.haiX .m{color:var(--mut,#666);font-size:13.5px}.haiX .w{background:#fff6d6;color:#5a4a00;border:1px solid #e8cf73;border-radius:8px;padding:6px 10px;font-size:13.5px}';
  function style() { if (document.getElementById('haiCss')) return; const s = document.createElement('style'); s.id = 'haiCss'; s.textContent = CSS; document.head.appendChild(s); }
  async function copy(t, btn) {
    let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; } catch (e) {
      const a = document.createElement('textarea'); a.value = t; a.style.cssText = 'position:fixed;left:-9999px'; document.body.appendChild(a); a.select();
      try { ok = document.execCommand('copy'); } catch (x) {} a.remove();
    }
    if (btn) { const o = btn.dataset.o || btn.textContent; btn.dataset.o = o; btn.textContent = ok ? '✔ 已複製' : '複製失敗'; setTimeout(() => { btn.textContent = o; }, 1500); }
    return ok;
  }
  const TOOLS = '院內小工具頁（aplus.html）的「🤖 院內 AI」';
  // ---------- relay：交給院內 AI 分頁跑，結果自動送回來 ----------
  const AI_PAGE = 'https://intraportal.chimei.org.tw/aoaigenir/', AI_RE = /^https:\/\/([a-z0-9-]+\.)*chimei\.org\.tw$/i;
  let RL = null;   // {w, msg, cb}
  function relay(tpl, items, cb, from) {
    const w = window.open((H.page && H.page()) || AI_PAGE, 'hai_relay');   // 有存自己的院內 AI 網址就用它（入口帶的身分參數）
    if (!w) return false;
    RL = { w, cb, sent: false, msg: { haiForm: 'batch', tpl, items, back: true, from: from || document.title.split(/[・|｜]/)[0].trim().slice(0, 12) } };
    return true;
  }
  window.addEventListener('message', e => {
    const d = e.data;
    if (!RL || !d || e.source !== RL.w || !AI_RE.test(e.origin)) return;
    if (d.haiForm === 'ready' && !RL.sent) { try { RL.w.postMessage(RL.msg, e.origin); RL.sent = true; RL.cb({ st: 'sent' }); } catch (x) {} return; }
    if (d.haiForm === 'result' && Array.isArray(d.res)) { const cb = RL.cb; RL = null; cb({ st: 'done', res: d.res }); }
  });

  // 直接連線：還沒試過就先送無害的連線測試
  async function viaDirect(q) {
    const st = H.direct();
    if (st === 'blocked') { const e = new Error('這個網站之前連不到院內 AI'); e.kind = 'net'; throw e; }
    if (st !== 'ok') {
      try { await H.ask(H.TEST_Q); H.direct('ok'); }
      catch (e) { if (e.kind === 'net') H.direct('blocked'); throw e; }
    }
    return H.ask(q);
  }

  function run(o) {
    style();
    const q = H.fill(o.tpl || 'free', o.text || '');
    const wrap = document.createElement('div'); wrap.className = 'haiX';
    wrap.innerHTML = '<div class="haiB" role="dialog" aria-label="院內 AI"></div>';
    const box = wrap.firstChild;
    const close = () => wrap.remove();
    wrap.addEventListener('click', e => { if (e.target === wrap) close(); });
    document.body.appendChild(wrap);
    const head = '<h3>🤖 院內 AI：' + esc(o.title || H.tpl(o.tpl).t) + '</h3>';

    function fallback(why) {
      box.innerHTML = head + (why ? '<p class="w">' + esc(why) + '</p>' : '')
        + '<p>按下面的按鈕會打開<b>院內 AI 網頁</b>：在那個分頁點一次書籤「🤖 院內 AI」，跑完<b>自動回到這裡</b>，不用複製貼上。</p>'
        + '<div class="haiR"><button data-relay>🤖 開院內 AI 分頁自動跑</button><button class="o" data-x>關閉</button></div>'
        + '<details><summary class="m">其他方法：複製 prompt</summary>'
        + '<p class="m">按「📋 複製 prompt」，到院內 AI 網頁貼上送出（或用 AHK 小工具），再把回覆貼回來。</p>'
        + '<textarea rows="8" readonly data-p>' + esc(q) + '</textarea>'
        + '<div class="haiR"><button class="o" data-cp>📋 複製 prompt</button>' + (o.onUse ? '<button class="o" data-paste>貼上院內 AI 的回覆…</button>' : '') + '</div>'
        + (o.onUse ? '<div data-pa style="display:none"><textarea rows="6" placeholder="把院內 AI 的回覆貼在這裡" data-a></textarea><div class="haiR"><button data-use>' + esc(o.useLabel || '填入') + '</button></div></div>' : '')
        + (H.load() ? '<div class="haiR"><button class="o" data-retry>↻ 再試一次直接連線</button></div>' : '')
        + '</details>'
        + '<p class="m">內容有病人資料：只送到院內 AI，不要貼到院外的 AI。</p>';
      box.querySelector('[data-relay]').onclick = () => {
        const ok = relay(o.tpl || 'free', [{ head: o.title || H.tpl(o.tpl).t, text: o.tpl === 'free' ? q : String(o.text || '') }], r => {
          if (!wrap.isConnected) return;
          if (r.st === 'sent') { box.innerHTML = head + '<p>⏳ 院內 AI 分頁正在整理，好了會自動回到這裡…</p><div class="haiR"><button class="o" data-x>取消</button></div>'; box.querySelector('[data-x]').onclick = close; return; }
          const x = r.res[0] || {};
          if (x.ans) show(x.ans); else fallback('院內 AI 分頁回報錯誤：' + (x.err || '沒有回覆'));
        });
        if (!ok) { fallback('瀏覽器擋了新分頁：請允許這個網站開新視窗再按一次。'); return; }
        box.innerHTML = head + '<p class="w">院內 AI 分頁打開了：到那個分頁點書籤「🤖 院內 AI」（第一次按面板的「🔑 一鍵設定」）。</p><p class="m">還沒有這個書籤：到' + TOOLS + '把它拖到書籤列。</p><div class="haiR"><button class="o" data-x>取消</button></div>';
        box.querySelector('[data-x]').onclick = close;
      };
      box.querySelector('[data-cp]').onclick = e => copy(q, e.target);
      box.querySelector('[data-x]').onclick = close;
      const pb = box.querySelector('[data-paste]'); if (pb) pb.onclick = () => { box.querySelector('[data-pa]').style.display = ''; box.querySelector('[data-a]').focus(); };
      const ub = box.querySelector('[data-use]'); if (ub) ub.onclick = () => { const t = H.plain(box.querySelector('[data-a]').value, o.tpl === 'handoff7'); if (t) { o.onUse(t); close(); } };
      const rb = box.querySelector('[data-retry]'); if (rb) rb.onclick = () => { H.direct(''); go(); };
    }
    function show(ans) {
      const t = H.plain(ans, o.tpl === 'handoff7');
      box.innerHTML = head + '<p class="m">回覆（可以先修改）：AI 只是草稿，數值、日期、藥物請自己核對。</p><textarea rows="12" data-a>' + esc(t) + '</textarea>'
        + '<div class="haiR">' + (o.onUse ? '<button data-use>' + esc(o.useLabel || '填入') + '</button>' : '') + '<button class="' + (o.onUse ? 'o' : '') + '" data-cp>📋 複製</button><button class="o" data-x>關閉</button></div>';
      box.querySelector('[data-cp]').onclick = e => copy(box.querySelector('[data-a]').value, e.target);
      box.querySelector('[data-x]').onclick = close;
      const ub = box.querySelector('[data-use]'); if (ub) ub.onclick = () => { o.onUse(box.querySelector('[data-a]').value); close(); };
    }
    async function go() {
      if (!String(o.text || '').trim() && o.tpl !== 'free') { fallback('沒有內容可以整理。'); return; }
      const cfg = H.load();
      if (!cfg || H.problems(cfg)) { fallback(''); return; }
      if (H.direct() === 'blocked') { fallback('這個網站連不到院內 AI（院內 AI 只接受從它自己的網頁呼叫，或你不在院內網路）。'); return; }
      box.innerHTML = head + '<p>' + (H.direct() === 'ok' ? '送到院內 AI，等回覆中…' : '第一次使用：先送一句無害的連線測試，通了才送病人資料…') + '</p><div class="haiR"><button class="o" data-x>取消</button></div>';
      box.querySelector('[data-x]').onclick = close;
      try { const a = await viaDirect(q); if (wrap.isConnected) show(a); }
      catch (e) { if (wrap.isConnected) fallback(e.message); }
    }
    go();
    return { close };
  }

  // 院內小工具頁的設定區
  function settingsUI(el) {
    if (!el) return;
    function draw(msg) {
      const c = H.load(), p = H.problems(c), st = H.direct();
      el.innerHTML = (c && !p
        ? '<p>✔ 已設定（代號 ' + esc(String(c.obj.iuser || '').slice(0, 2)) + '••••，' + (H.remembered() ? '記在這台電腦' : '只到關掉這個分頁') + '）。直接連線：' + (st === 'ok' ? '✔ 通' : st === 'blocked' ? '✘ 不通，會自動改用「複製 prompt」' : '還沒測') + '</p>'
        : '<p class="mut">還沒設定。在院內 AI 網頁點「🤖 院內 AI」書籤，問一次無害問題（例如「22」），按面板的「📋 複製設定碼」，貼到下面。</p>')
        + '<textarea rows="2" placeholder="貼上設定碼（HAI1:…）" style="width:100%;box-sizing:border-box;font:13px/1.5 Consolas,monospace" data-code></textarea>'
        + '<div class="row"><button class="btn o s" data-save>儲存</button><label class="mut"><input type="checkbox" data-rem ' + (H.remembered() ? 'checked' : '') + '> 記在這台電腦（公用電腦不要勾）</label>'
        + (c ? '<button class="btn o s" data-test>測試連線</button><button class="btn o s" data-clr>清除</button>' : '') + '</div>'
        + (msg ? '<p class="mut">' + esc(msg) + '</p>' : '');
      el.querySelector('[data-save]').onclick = () => {
        try { const n = H.fromCode(el.querySelector('[data-code]').value); H.save(n, el.querySelector('[data-rem]').checked); H.direct(''); draw('已儲存。按「測試連線」看看這個網頁能不能直接連院內 AI。'); }
        catch (e) { draw('沒辦法儲存：' + e.message); }
      };
      const t = el.querySelector('[data-test]');
      if (t) t.onclick = async () => {
        draw('測試中（只送「連線測試」這句話）…');
        try { const a = await H.ask(H.TEST_Q); H.direct('ok'); draw('✔ 連得到：' + String(a).slice(0, 40)); }
        catch (e) { if (e.kind === 'net') H.direct('blocked'); draw('✘ ' + e.message + '。網站上的院內 AI 按鈕會自動改成「複製 prompt」，或改用書籤。'); }
      };
      const x = el.querySelector('[data-clr]'); if (x) x.onclick = () => { H.clear(); draw('已清除這台電腦的設定。'); };
    }
    draw('');
  }

  // 一顆「🤖 院內 AI」按鈕：getText() 取內容
  function button(label, tplId, getText, opt) {
    const b = document.createElement('button');
    b.type = 'button'; b.className = (opt && opt.cls) || 'btn s'; b.textContent = label || '🤖 院內 AI';
    b.onclick = () => run(Object.assign({ tpl: tplId, text: getText() }, opt || {}));
    return b;
  }
  H.run = run; H.settingsUI = settingsUI; H.button = button; H.copy = copy; H.relay = relay;
})();
