/* A+ 交班小幫手：右下角的「🔄 交班」面板（外掛自己的環境，畫在 Shadow DOM 裡，不受醫院網頁樣式影響）。
   1. 用科務入口的 8 碼登入碼登入（和交班網站同一套 Google 帳號、核可名單）。
   2. 讀黃部長交班單「目前住院中」的病人。
   3. 勾選病人 → 逐一叫 page.js 在頁面上跑 A+我要問 → 把回覆和交班單比對，只列出新內容。
   4. 每位病人看過、可修改，按「✅ 直接寫入」才寫；或按「🟨 黃底寫進文件」，到 Google 文件側邊欄「A+ 建議」逐條接受／拒絕。
      兩種都只在各欄最後加新行，原本內容不動。定時自動整理可設定跑完自動用黃底寫進文件。
   5. 提醒（都要按才做）：⚠ 培養／抗生素、🏠 已出院→搬到已出院名單、🛏 即將入院已住進來→搬到目前住院中、➕ 新病人→加到交班單、🎗 惡性病理→癌症討論會追蹤表。
   病人資料只放在這個分頁的記憶體，不存進 chrome.storage；關掉或重新整理頁面就清掉。
   例外：交班單上被刪掉／拒絕的行（不再重貼用）存在交班網站伺服器（科部帳號的試算表），不存在這台電腦。 */
(function () {
  if (window.top !== window || document.getElementById('hox-root')) return;
  const H = window.HOX;
  const BM = !!window.__hoxBM; // 書籤版（bookmarklet.js）：沒有背景程式，登入只存在這個分頁
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = {
    get: k => new Promise(r => chrome.storage.local.get(k, v => r(v[k]))),
    set: (k, v) => new Promise(r => chrome.storage.local.set({ [k]: v }, r)),
    del: k => new Promise(r => chrome.storage.local.remove(k, r))
  };
  function gs(body) {
    return new Promise((ok, no) => chrome.runtime.sendMessage({ type: 'gs', body }, j => {
      if (chrome.runtime.lastError) return no(new Error(chrome.runtime.lastError.message));
      if (!j || !j.ok) return no(Object.assign(new Error((j && j.err) || '失敗'), { broken: !!(j && j.broken) }));
      ok(j.value);
    }));
  }

  // ---------- 狀態 ----------
  const S = {
    open: false, auth: null, prompt: '', showPrompt: false, msg: '', loading: false,
    rows: [], extra: [], sel: {}, full: {}, res: {}, running: false, stop: false,
    sched: { on: false, times: '06:30', doc: true }, autoDoc: true,
    cfg: { prompt: '', doc: '', title: '', bar: false }   // 個人設定（跟著 Google 帳號，存在伺服器）：自己的提示詞、自己的交班單
  };
  // cfg.doc 有設定＝讀寫自己的交班單（伺服器 b.mine，每次確認是擁有者／編輯者）；沒有＝黃部長交班單
  const ho = async (op, extra) => {
    const go = () => gs(Object.assign({ action: 'ho', op, sess: S.auth && S.auth.token }, S.cfg.doc ? { mine: true } : {}, extra || {}));
    try { return await go(); } catch (e) { if (!/^auth$/.test(e.message) || !await adopt()) throw e; return go(); }
  };
  // 另一個分頁已經換過登入憑證（自動續期會讓舊的失效）：改用新的。有換到回 true
  async function adopt() {
    const a = await store.get('auth');
    if (!a || !a.token || !(a.exp > Date.now()) || (S.auth && a.token === S.auth.token)) return false;
    S.auth = a; return true;
  }
  const docName = () => S.cfg.doc ? '我的交班單' + (S.cfg.title ? '「' + S.cfg.title + '」' : '') : '黃部長交班單';
  // 現在讀寫哪一份交班單：跟著登入的帳號（⚙ 設定存在伺服器），不跟著書籤或電腦；面板最上面顯示、點了開那份文件
  const MAIN_DOC = 'https://docs.google.com/document/d/1MUwbZVat96vpyil2ahjP6lIv-NzW_MHbOC99EXTx7Yk/edit';   // 同 handoff.html 的 DOC_URL
  const docUrl = () => S.cfg.doc ? 'https://docs.google.com/document/d/' + encodeURIComponent(S.cfg.doc) + '/edit' : MAIN_DOC;
  // 讀個人設定；伺服器還沒有提示詞、這台電腦有舊的（以前只存在電腦）就搬上去
  async function loadCfg() {
    if (!S.auth) return;
    try {
      const c = await gs({ action: 'ho', op: 'cfg', sess: S.auth.token });
      S.cfg = { prompt: c.prompt || '', doc: c.doc || '', title: c.title || '', bar: !!c.bar };
      const old = await store.get('prompt');
      if (!S.cfg.prompt && old && old !== H.DEFAULT_PROMPT) { try { S.cfg = Object.assign(S.cfg, await gs({ action: 'ho', op: 'cfgput', sess: S.auth.token, prompt: old })); } catch (e) { /* 下次再搬 */ } }
      if (S.cfg.prompt) await store.del('prompt');
      S.prompt = S.cfg.prompt || old || H.DEFAULT_PROMPT;
      await store.set('mine', !!S.cfg.doc);   // 背景程式看這個：自己的交班單不接手機遙控
    } catch (e) { /* 伺服器還沒更新：照舊用這台電腦的提示詞與黃部長交班單 */ }
  }
  async function saveCfg(o) {
    S.cfg = Object.assign(S.cfg, await gs(Object.assign({ action: 'ho', op: 'cfgput', sess: S.auth.token }, o)));
    await store.set('mine', !!S.cfg.doc);
  }

  let cfgWait = null;   // 啟動時讀個人設定；讀完才知道要讀哪一份交班單
  async function load(force) {
    S.loading = true; S.msg = ''; render();
    if (cfgWait) await cfgWait.catch(() => {});
    try {
      const v = await ho('load', { force: !!force, mem: true });
      if (!v.doc) throw new Error(v.docErr || '讀不到交班單');
      if (v.docErr) S.msg = '⚠️ ' + v.docErr;   // 自動同步的交班單太久沒同步（伺服器 hoBrApi_）
      // 目前住院中＋即將入院（A+ 看到已入院就提示搬過去）；同一個病歷號只算一次（目前住院中優先）
      // hl＝這一列還沒接受／拒絕的 A+ 建議（黃底）：問 A+、比對重複都不算它，寫入時換成這次的新建議
      const mk = (r, tab) => ({ c: r.c, hl: r.hl || [], mrn: H.mrnOf(r.c[0]), label: H.labelOf(r.c[0]), tab }), seen = {};
      S.rows = (v.doc.cur || []).map(r => mk(r, 'cur')).concat((v.doc.up || []).map(r => mk(r, 'up')))
        .filter(r => r.mrn && !seen[r.mrn] && (seen[r.mrn] = 1));
      S.extra = S.extra.filter(e => !seen[e.mrn]);   // 手動加的新病人已經在交班單上了
      await remember(v.mem, (v.doc.up || []).map(r => H.mrnOf(r.c[0])));
      if (v.me && v.me.who) S.who = v.me.who;
    } catch (e) {
      if (/^auth$/.test(e.message)) { const bk = BM || (S.auth && S.auth.tmp); S.auth = null; await store.del('auth'); S.msg = bk ? '書籤的登入已失效（超過 30 天或已登出）或沒有交班單權限。請到院內小工具頁或交班單選單「⚡ A+ 交班書籤」重新做一個，刪掉舊的' : '設定已失效（超過 30 天沒用）或沒有交班單權限，請重新輸入登入碼'; }
      else S.msg = '讀' + docName() + '失敗：' + e.message + (S.cfg.doc ? '（可以到「⚙ 設定」改回黃部長交班單）' : '');
    }
    S.loading = false; render();
  }

  // 記住刪掉／拒絕過的內容：和上次讀到的比，整列都找不到的行記進 gone，下一輪 A+ 再寫到就不提。
  // 記憶存在交班網站伺服器（和交班單同一個 Google 帳號），不存在這台電腦。伺服器還沒更新（load 沒回 mem）就不記
  async function remember(mem, upM) {
    if (!mem || typeof mem !== 'object') { S.mem = null; return; }
    S.mem = {};
    const put = {};
    S.rows.forEach(r => {
      const m = H.remember(mem[r.mrn], r.c);
      // 預住院（事先做功課）記下來；複製貼上到目前住院中、即將入院那列還沒刪時兩邊都有（畫面只算住院中那列）也算
      if ((r.tab === 'up' || (upM || []).indexOf(r.mrn) >= 0) && !(+m.mem.up > 0)) { m.mem.up = Date.now(); m.changed = true; }
      S.mem[r.mrn] = m.mem;
      if (m.changed) put[r.mrn] = m.mem;
    });
    if (Object.keys(put).length) await ho('memput', { mem: put }).catch(() => {});
  }
  // A+ 讀成功過的病歷號（記在伺服器的 A+ 記憶，ok＝時間）：之後讀不到才當作出院。一週更新一次，記憶 30 天沒動會過期
  const knownOf = mrn => !!(S.mem && S.mem[mrn] && +S.mem[mrn].ok > 0);
  function markOk(mrn) { markMem(mrn, 'ok', 7 * 864e5); }
  function markMem(mrn, f, age) {
    const m = S.mem && S.mem[mrn];
    if (!m || (+m[f] > 0 && (!age || Date.now() - m[f] < age))) return;
    m[f] = Date.now();
    ho('memput', { mem: { [mrn]: m } }).catch(() => {});
  }
  const goneOf = mrn => (S.mem && S.mem[mrn] && S.mem[mrn].gone) || [];

  // 自動續期：剩不到 25 天就用目前的憑證換一組新的 30 天憑證（伺服器的登入碼 code → claim），使用者不用再登入
  async function renew() {
    if (S.auth) await adopt();
    const a = S.auth;
    if (BM || !a || a.tmp || a.exp - Date.now() > 25 * 864e5) return;   // 書籤版不續期：登入只到關掉分頁，交班單書籤的短效憑證也不延長
    try {
      const code = await gs({ action: 'code', sess: a.token });
      const v = await gs({ action: 'claim', code });
      S.auth = { token: v.token, exp: v.exp, me: v.me || a.me };
      await store.set('auth', S.auth);
      gs({ action: 'logout', sess: a.token }).catch(() => {});
    } catch (e) { /* 連不到就下次再試；真的失效時讀交班單會提示重新設定 */ }
  }

  // ---------- 和 page.js 溝通 ----------
  let seq = 0;
  function runPage(mrn, q, onStep, cmd) {
    const id = 'h' + (++seq) + Date.now();
    return new Promise((ok, no) => {
      function h(e) {
        const d = e.data;
        if (e.source !== window || !d || d.src !== 'hox-p' || d.id !== id) return;
        if (d.step) onStep(d.step);
        if (d.done) { window.removeEventListener('message', h); d.err ? no(new Error(d.err)) : ok(d.text); }
      }
      window.addEventListener('message', h);
      window.postMessage({ src: 'hox-c', id, cmd: cmd || 'run', mrn, q }, location.origin);
    });
  }

  const allRows = () => S.rows.concat(S.extra);
  // 新入院寫完整交班：自己勾過就照勾的；否則新病人、目前住院中只有病歷號後面空白的（急診新病人）預設打勾
  // 從即將入院（預住院）搬到目前住院中、還沒寫過完整交班的也預設打勾；寫過一次（mem.full）就不再自動勾
  const preAdm = mrn => { const m = S.mem && S.mem[mrn]; return !!(m && +m.up > 0 && !(+m.full > 0)); };
  const fullOf = r => r.mrn in S.full ? S.full[r.mrn] : (r.tab === 'new' || (r.tab === 'cur' && (H.isBlank(H.strip(r.c, r.hl)) || preAdm(r.mrn))));
  // 全選／定時自動整理只跑已經住院的（目前住院中＋手動加的新病人）；即將入院還沒住院 A+ 讀不到，要的話自己勾
  const autoRows = () => allRows().filter(r => r.tab !== 'up');
  const rowOf = mrn => allRows().find(r => r.mrn === mrn);
  // 跑一位病人：載入 A+、問 A+、整理成建議
  async function one(r) {
    const x = S.res[r.mrn] = { st: 'run', step: '準備中', full: r.tab === 'cur' && fullOf(r) };
    render();
    try {
      const text = await runPage(r.mrn, H.question(S.prompt, H.strip(r.c, r.hl), new Date(), fullOf(r), goneOf(r.mrn)), s => { x.step = s; render(); });
      markOk(r.mrn);
      x.text = text; x.sug = H.suggest(r.c, text, r.hl, goneOf(r.mrn)); x.st = 'ok';
      x.pick = {}; x.sug.cols.forEach(c => { x.pick[c.j] = { on: true, v: c.add.join('\n') }; });
      if (!x.sug.cols.length) { x.st = 'none'; if (x.full) markMem(r.mrn, 'full'); }   // 完整交班要的都已經在交班單上
      const s = x.sug.status;
      if (s && s.dc && r.tab === 'cur') x.dcd = H.ymdOf(s.dc);                 // 🏠 A+ 顯示已出院
      if (s && s.adm && r.tab !== 'cur') { x.adm = s.adm; x.bed = (r.info && r.info.bed) || s.adm.bed; }  // 🛏 即將入院／新病人已經住進來
    } catch (e) {
      x.st = 'err'; x.err = e.message;
      // 卡在讀病人：A+ 只能讀住院病人。以前讀成功過（mem.ok）的才當作已出院、自動搬（autoDc 還會先確認 A+ 沒被登出）；
      // 第一次出現就讀不到，多半是病歷號打錯，留在原處請你核對。A+ 回空白（page.js 的 BAD）也不自動搬
      const atLoad = x.step === '載入病人資料' || /A\+ 讀不到病歷號/.test(x.err);
      const broken = /A\+ 傳回的資料不完整|A\+ 讀不到病歷號|畫面已換成別的病人/.test(x.err);
      if (r.tab === 'cur' && atLoad && !/畫面已換成別的病人/.test(x.err)) {
        x.dcd = H.ymdOf('');
        if (knownOf(r.mrn) && !broken) x.gone = true;
        else if (knownOf(r.mrn)) x.err += '（已出院？確認後按下面的「出院」）';
        else { x.err += '（第一次整理這位就讀不到：病歷號 ' + r.mrn + ' 可能打錯，請核對；確定已出院再按下面的「出院」）'; }
      }
      if (r.tab !== 'cur' && atLoad) x.err += '（還沒入院，或病歷號打錯？）';
    }
    render();
  }
  async function runAll(only) {
    const list = only || allRows().filter(r => S.sel[r.mrn]);
    if (!list.length) { S.msg = '先勾選病人'; render(); return; }
    S.running = true; S.stop = false; S.msg = ''; render();
    for (const r of list) {
      if (S.stop) break;
      await one(r);
    }
    let auto = 0;
    if (!S.stop) auto = await autoDc(list);
    S.running = false; S.msg = S.stop ? '已停止' : '跑完了，請逐一確認後寫入' + (auto ? '（' + auto + ' 位 A+ 讀不到，已搬到出院名單）' : ''); render();
    const xs = list.map(r => S.res[r.mrn] || {}), n = f => xs.filter(f).length;
    return { n: list.length, ok: n(x => x.st === 'ok'), none: n(x => x.st === 'none'), err: n(x => x.st === 'err'), auto,
      dc: n(x => x.dcd && x.st !== 'gone'), adm: n(x => x.adm), alert: n(x => x.sug && x.sug.alerts.length), path: n(x => x.sug && x.sug.path.length) };
  }
  // 🏠 目前住院中但 A+ 讀不到的病人自動搬到出院名單（出院日＝今天）。
  // 先拿這輪讀得到的病人重新載入一次，確認 A+ 沒被登出才搬；確認不了就留給你按「出院」
  async function autoDc(list) {
    const gone = list.filter(r => r.tab === 'cur' && (S.res[r.mrn] || {}).gone);
    if (!gone.length) return 0;
    const good = list.find(r => { const x = S.res[r.mrn] || {}; return x.st === 'ok' || x.st === 'none'; });
    const keep = why => { gone.forEach(r => { S.res[r.mrn].err += '（' + why + '，確認已出院再按下面的「出院」）'; }); return 0; };
    if (!good) return keep('這輪沒有任何病人讀得到，可能是 A+ 被登出');
    S.msg = '確認 A+ 還能讀病人…'; render();
    try { await runPage(good.mrn, '', () => {}, 'probe'); } catch (e) { return keep('A+ 現在讀不到病人，可能被登出'); }
    let n = 0;
    for (const r of gone) {
      // 讀不到的那位再單獨載入一次（A+ 一時忙碌、跳錯誤視窗或超過 60 秒都會讀不到）：讀得到＝還住院中，重跑這位、不搬
      S.msg = '再確認一次 ' + r.label + ' 是不是真的讀不到…'; render();
      let back = false;
      try { await runPage(r.mrn, '', () => {}, 'probe'); back = true; } catch (e) { /* 還是讀不到才當作出院 */ }
      if (back) {
        await one(r);
        const y = S.res[r.mrn];
        if (y.gone) { y.gone = false; y.err += '（剛剛單獨讀得到，可能還住院中，沒有搬；確認已出院再按下面的「出院」）'; render(); }
        continue;
      }
      const x = S.res[r.mrn], cur = S.rows.find(y => y.mrn === r.mrn && y.tab === 'cur');
      if (!cur) continue;
      try {
        const v = await ho('row', { row: { tab: 'cur', op: 'dc', orig: cur.c, meta: { dcd: x.dcd, by: S.who || '' } } });
        x.st = 'gone'; x.note = '🏠 A+ 讀不到，已自動搬到' + (/^moved:/.test(v.note || '') ? '「已出院名單 ' + v.note.slice(6) + '」' : '交班網站的出院名單');
        delete S.sel[r.mrn]; n++;
        await load(true);
      } catch (e) { x.err += '（自動搬到出院失敗：' + e.message + '）'; }
      render();
    }
    return n;
  }

  // 定時自動整理（背景程式在設定的時間叫這裡）：重讀交班單、全選、跑一輪，跑完跳通知。只產生建議，不自動寫入。
  // cmd＝交班網站遙控的指令編號：一定黃底寫進交班單，開始與結果回報給網站（只有人數）
  async function autorun(cmd) {
    if (S.running) return { ok: false, err: '上一輪還在跑' };
    if (!S.auth) return { ok: false, err: '外掛還沒設定登入碼' };
    const rep = (st, msg) => { if (cmd) gs({ action: 'ho', op: 'astat', sess: S.auth && S.auth.token, id: cmd, st, msg }).catch(() => {}); };
    (async () => {
      S.open = true; S.res = {};
      await renew(); await load(true);
      if (!S.auth || !S.rows.length) { const m = S.msg || '交班單「目前住院中」沒有病人'; chrome.runtime.sendMessage({ type: 'notify', title: 'A+ 交班小幫手：自動整理失敗', message: m }); rep('err', m); return; }
      autoRows().forEach(r => { S.sel[r.mrn] = true; });
      rep('run', '整理中：' + autoRows().length + ' 位，一位約 30 秒到 1 分鐘');
      const c = await runAll();
      const tail = (c.none ? '、' + c.none + ' 位沒有新內容' : '') + (c.err ? '、' + c.err + ' 位失敗' : '') + extras(c);
      if (!c.ok) rep(c.err && !c.none ? 'err' : 'done', '沒有新內容可寫' + tail + (c.err ? '（失敗多半是 A+ 頁面被登出或 A+我要問連不上）' : ''));
      if ((cmd || S.sched.doc !== false) && c.ok) {
        const w = await writeAll(true);
        rep(w.ok ? 'done' : 'err', '黃底寫進交班單 ' + w.ok + ' 位' + (w.bad ? '（' + w.bad + ' 位寫入失敗）' : '') + tail);
        chrome.runtime.sendMessage({ type: 'notify', title: '交班建議已用黃底寫進交班單（' + new Date().toTimeString().slice(0, 5) + '）',
          message: w.ok + ' 位' + (w.bad ? '（' + w.bad + ' 位寫入失敗，請在 A+ 頁面確認）' : '') + tail + '。手機打開交班網站（黃部長住院）或交班單側邊欄「A+ 建議」接受或拒絕。' });
      } else chrome.runtime.sendMessage({ type: 'notify', title: '交班建議準備好了（' + new Date().toTimeString().slice(0, 5) + '）',
        message: c.ok + ' 位有新內容待確認' + tail + '。打開 A+巡房大聯盟確認後寫入。' });
    })();
    return { ok: true };
  }
  // 要你在 A+ 頁面按的提醒（只有人數）
  const extras = c => (c.auto ? '；🏠 ' + c.auto + ' 位 A+ 讀不到（已出院），已搬到出院名單' : '') + [c.alert ? '⚠ ' + c.alert + ' 位培養／抗生素要注意' : '', c.dc ? '🏠 ' + c.dc + ' 位可能已出院' : '', c.adm ? '🛏 ' + c.adm + ' 位已入院待搬' : '', c.path ? '🎗 ' + c.path + ' 位有惡性病理' : '']
    .filter(Boolean).map(s => '；' + s).join('') + (c.alert || c.dc || c.adm || c.path ? '（到 A+ 頁面面板處理）' : '');
  const busy = () => S.running || Object.values(S.res).some(x => x.st === 'ok' || x.st === 'saving');
  chrome.runtime.onMessage.addListener((m, sender, reply) => {
    if (!m) return;
    if (m.type === 'busy?') reply({ busy: busy() });
    else if (m.type === 'autorun') autorun(m.cmd).then(reply);
    else return;
    return true;
  });

  // hl＝黃底寫進文件（之後在 Google 文件側邊欄「A+ 建議」接受／拒絕）；否則直接當一般內容寫入
  async function write(mrn, hl) {
    const x = S.res[mrn]; if (!x || !x.pick) return;
    const picked = {};
    Object.keys(x.pick).forEach(j => { if (x.pick[j].on && x.pick[j].v.trim()) picked[j] = x.pick[j].v; });
    if (!Object.keys(picked).length) { x.note = '沒有勾選要寫入的欄位'; render(); return; }
    x.st = 'saving'; x.note = ''; render();
    for (let tryN = 0; tryN < 2; tryN++) {
      const r = S.rows.find(y => y.mrn === mrn);
      if (!r) { x.st = 'ok'; x.note = rowOf(mrn) ? '先按「➕ 加到交班單」' : '交班單上找不到這位病人了（出院或被改掉？）'; render(); return; }
      // 同一欄還沒處理的舊黃底建議換成這次的（伺服器確認仍是黃底才刪），不會一輪一輪疊上去
      const p = H.plan(r.c, r.hl, picked);
      const fullDone = () => { if (x.full && r.tab === 'cur') markMem(mrn, 'full'); };   // 寫過一次完整交班，之後不再自動勾
      if (!p.n && !p.drop.length) { fullDone(); x.st = 'done'; x.note = '交班單已經有這些內容'; render(); return; }
      try {
        try {
          await ho('row', { row: { tab: r.tab, op: 'aplus', orig: r.c, drop: p.drop, add: p.add, hl: !!hl } });
          // 自己換掉的舊黃底不算「被刪」：先從記憶拿掉，重讀時才不會記成刪掉的內容
          if (S.mem && S.mem[mrn] && p.drop.length) { S.mem[mrn] = H.noteDrop(S.mem[mrn], p.drop); await ho('memput', { mem: { [mrn]: S.mem[mrn] } }).catch(() => {}); }
        }
        catch (e) {   // 交班網站伺服器還沒更新到認得 aplus：照舊只在最後加新行
          if (!/bad op/.test(e.message)) throw e;
          const next = H.apply(r.c, picked);
          if (next.every((v, i) => v === String(r.c[i] || ''))) { x.st = 'done'; x.note = '交班單已經有這些內容'; render(); return; }
          await ho('row', { row: { tab: r.tab, op: 'edit', orig: r.c, next, hl: !!hl } });
        }
        fullDone(); x.st = 'done'; x.note = hl ? '已用黃底寫進交班單，到交班網站（手機可用）或 Google 文件側邊欄「A+ 建議」接受或拒絕' : '已寫入'; await load(true); return;
      } catch (e) {
        // 別人剛改過（conflict）或回應不完整、不知道有沒有寫進去（broken）：重讀後再比對一次。
        // 已經寫進去的會比對為重複或換掉同一批黃底，不會寫兩次
        if ((/conflict/.test(e.message) || e.broken) && tryN === 0) { await load(true); if (!S.msg) continue; }
        x.st = 'ok'; x.note = '寫入失敗：' + e.message; render(); return;
      }
    }
  }

  // 所有「待確認」的病人逐一寫入；回傳 {ok, bad}
  async function writeAll(hl) {
    let ok = 0, bad = 0;
    for (const mrn of Object.keys(S.res)) {
      const r = rowOf(mrn);
      if (S.res[mrn].st !== 'ok' || !r || r.tab !== 'cur') continue;   // 即將入院、新病人要你先決定入院／加入
      await write(mrn, hl);
      if (S.res[mrn].st === 'done') ok++; else bad++;
    }
    return { ok, bad };
  }

  // 🛏 即將入院 → 目前住院中（可改床號）；➕ 新病人 → 加一列到目前住院中（第一格：床號、姓名年齡性別、病歷號）。之後黃底寫入 A+ 的建議
  async function admit(mrn) {
    const x = S.res[mrn], r = rowOf(mrn); if (!x || !r) return;
    const bed = String(x.bed || '').trim();
    x.st = 'saving'; x.note = ''; render();
    try {
      if (r.tab === 'up') await ho('row', { row: { tab: 'up', op: 'admit', orig: r.c, bed } });
      else {  // 貼上的病人資料優先（A+ 讀不準床號）；床號以畫面上的為準
        const f = r.info ? [bed, [r.info.name, r.info.age + r.info.sex].filter(Boolean).join(' ') || (x.adm && x.adm.name), mrn] : [bed, x.adm && x.adm.name, mrn];
        await ho('row', { row: { tab: 'cur', op: 'add', next: [f.filter(Boolean).join('\n'), '', '', '', '', '', ''] } });
      }
      x.adm = null; await load(true);
      const nr = S.rows.find(y => y.mrn === mrn && y.tab === 'cur');
      if (!nr) { x.st = 'ok'; x.note = '已' + (r.tab === 'up' ? '入院' : '加入') + '，但重讀交班單沒找到這位病人，請按「↻ 重讀交班單」'; render(); return; }
      const did = r.tab === 'up' ? '已搬到「目前住院中」' : '已加到交班單「目前住院中」';
      if (x.sug.cols.length) { x.st = 'ok'; await write(mrn, true); x.note = did + (x.st === 'done' ? '，建議已黃底寫入' : '；' + (x.note || '')); }
      else { x.st = 'done'; x.note = did; }
    } catch (e) { x.st = 'ok'; x.note = (r.tab === 'up' ? '入院' : '加入') + '失敗：' + e.message; }
    render();
  }
  // 🏠 目前住院中 → 已出院名單（Code.gs 搬到當月子分頁；沒有那個月的分頁就存到交班網站的出院名單）
  async function discharge(mrn) {
    const x = S.res[mrn], r = S.rows.find(y => y.mrn === mrn && y.tab === 'cur'); if (!x || !r) return;
    const dcd = x.dcd || H.ymdOf('');
    if (!confirm(r.label + ' 搬到「已出院名單」（出院日 ' + dcd + '）？')) return;
    try {
      const v = await ho('row', { row: { tab: 'cur', op: 'dc', orig: r.c, meta: { dcd, by: S.who || '' } } });
      delete S.res[mrn]; delete S.sel[mrn];
      await load(true);
      S.msg = r.label + ' 已搬到' + (/^moved:/.test(v.note || '') ? '「已出院名單 ' + v.note.slice(6) + '」' : '交班網站的出院名單（交班單沒有 ' + dcd.slice(0, 7) + ' 的分頁）'); render();
    } catch (e) { x.note = '出院失敗：' + (/conflict/.test(e.message) ? '交班單剛被改過，請按「↻ 重讀交班單」再試' : e.message); render(); }
  }
  // 🎗 惡性病理 → 癌症討論會追蹤表（cancer/CancerSheet.gs 的 ccPath_）
  async function toCancer(mrn, i) {
    const x = S.res[mrn], r = rowOf(mrn); if (!x || !r) return;
    x.cc = x.cc || {}; x.cc[i] = '加入中…'; render();
    const name = ((x.sug.status && x.sug.status.adm && x.sug.status.adm.name) || r.label.split(' ').slice(1).join(' ')).split(' ')[0] || '';
    try {
      const v = await gs({ action: 'cc', op: 'apath', sess: S.auth && S.auth.token, mrn, name, path: x.sug.path[i] });
      x.cc[i] = v.st === 'added' ? '✔ 已加入個案追蹤（待討論）' : v.st === 'updated' ? '✔ 已寫進個案追蹤「' + v.col + '」' : '個案追蹤已經有這份病理';
    } catch (e) { x.cc[i] = '失敗：' + e.message; }
    render();
  }

  // ---------- 畫面 ----------
  const host = document.createElement('div');
  host.id = 'hox-root';
  host.style.cssText = 'position:fixed;right:16px;bottom:16px;z-index:2147483000';
  const root = host.attachShadow({ mode: 'open' });
  document.documentElement.appendChild(host);

  const CSS = `
  *{box-sizing:border-box;font-family:"Microsoft JhengHei","Noto Sans TC",sans-serif}
  .fab{background:#0b5563;color:#fff;border:0;border-radius:24px;padding:10px 16px;font-size:16px;cursor:pointer;box-shadow:0 4px 14px rgba(0,0,0,.3)}
  .pn{position:fixed;right:16px;bottom:16px;width:min(560px,96vw);height:min(86vh,900px);background:#fff;color:#0f262b;border-radius:14px;box-shadow:0 10px 40px rgba(0,0,0,.35);display:flex;flex-direction:column;font-size:14px}
  .hd{display:flex;align-items:center;gap:8px;padding:10px 12px;background:#0b5563;color:#fff;border-radius:14px 14px 0 0}
  .hd b{flex:1;font-size:16px}
  .bd{flex:1;overflow:auto;padding:10px 12px}
  button{font:inherit;border:1px solid #0b5563;background:#fff;color:#0b5563;border-radius:8px;padding:4px 10px;cursor:pointer}
  button.p{background:#0b5563;color:#fff}
  button.w{background:#1b7f3b;border-color:#1b7f3b;color:#fff}
  button.y{background:#fff2a8;border-color:#c9a400;color:#5c4a00}
  button:disabled{opacity:.5;cursor:default}
  .hd button{background:transparent;color:#fff;border-color:#fff}
  .row{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin:6px 0}
  input[type=text]{font:inherit;padding:5px 8px;border:1px solid #bbb;border-radius:8px}
  textarea{width:100%;font:13px/1.45 Consolas,"Microsoft JhengHei",monospace;padding:6px;border:1px solid #bbb;border-radius:8px;resize:vertical}
  .msg{background:#fff6d6;border:1px solid #e8cf73;border-radius:8px;padding:6px 8px;margin:6px 0}
  .pt{border-top:1px solid #e2e8ea;padding:6px 0}
  .ph{display:flex;gap:8px;align-items:center}
  .pt label.n{display:flex;gap:6px;align-items:center;cursor:pointer;flex:1;min-width:0}
  .st{font-size:12px;color:#587076;white-space:nowrap}
  .st.err{color:#b3261e}.st.ok{color:#1b7f3b}
  .card{background:#f3f8f9;border:1px solid #d5e4e7;border-radius:10px;padding:8px;margin:6px 0 4px 22px}
  .col{margin:6px 0}
  .col .h{display:flex;gap:6px;align-items:center;font-weight:bold;color:#0b5563}
  .old{font-size:12px;color:#7a8a8e;white-space:pre-wrap;max-height:5.5em;overflow:auto;border-left:3px solid #ccd;padding-left:6px;margin:2px 0}
  details{margin-top:4px}summary{cursor:pointer;color:#587076;font-size:12px}
  pre{white-space:pre-wrap;font-size:12px;background:#fff;border:1px solid #ddd;border-radius:6px;padding:6px;max-height:240px;overflow:auto}
  .note{font-size:12px;color:#8a5a00;margin-top:4px}
  .mut{color:#587076;font-size:12px}
  .mut a{color:#0b5563;font-weight:bold}
  .alert{background:#fde8e6;border:1px solid #e9a29b;color:#8c1d13;border-radius:8px;padding:4px 8px;margin:4px 0;font-size:13px}
  .act{background:#e8f4ea;border:1px solid #9fd0a9;border-radius:8px;padding:6px 8px;margin:4px 0;font-size:13px}
  .act.cc{background:#f3ecfb;border-color:#c7b0e6}
  .fl{font-size:11px;cursor:pointer;white-space:nowrap}
  .set{margin-left:0}.set>b{color:#0b5563}
  .bar{position:sticky;top:-10px;background:#fff;z-index:1;padding:4px 0;margin:4px 0}
  .grp{margin:12px 0 2px;font-weight:bold;color:#0b5563}
  input[type=date]{font:inherit;padding:3px 6px;border:1px solid #bbb;border-radius:8px}
  .rm{background:#eef4ff;border:1px solid #a9c1ee;border-radius:8px;padding:5px 8px;margin:4px 0 2px 22px;font-size:12.5px}
  .rm summary{color:#2a4f8f;font-size:12.5px}.rm b{color:#2a4f8f}
  .rmn{color:#5c2a00;margin-top:2px}.rmi{color:#2f4a52;margin-top:2px}`;

  // 入院提醒（aplus-ext/remind.js）：從交班單這列（＋A+ 回覆）找抗凝血藥、影像、灌藥／化療 course 等；只顯示，不寫進交班單
  // 即將入院、新病人直接展開；目前住院中的收在「入院提醒」裡
  function remindBox(r, x) {
    if (typeof HOXR === 'undefined') return '';
    let list = [];
    try { list = HOXR.remind(HOXR.fromCells(r.c, '', x && x.text ? x.text : '')); } catch (e) { return ''; }
    if (!list.length) return '';
    const items = list.map(it => `<div class="${it.need ? 'rmn' : 'rmi'}">${it.need ? '☐' : '•'} ${esc(it.msg)}</div>`).join('');
    const n = list.filter(it => it.need).length;
    const head = `📌 入院提醒${n ? `（${n} 項請確認）` : ''}`;
    return r.tab === 'cur' ? `<details class="rm"><summary>${head}</summary>${items}</details>` : `<div class="rm"><b>${head}</b>${items}<div class="mut">程式從交班單內容找的，只是提醒，請自己確認；抗凝血藥天數參考 ACCP/CHEST 2022</div></div>`;
  }

  // 術後常規（aplus-ext/remind.js 的 postop，出處：科內 Notion「泌尿科病房守則」）：Treatment 欄「M/D 術式」算術後第幾天，列出拔 Foley 等建議；只顯示，不寫進交班單
  function postopBox(r) {
    if (typeof HOXR === 'undefined' || !HOXR.postop) return '';
    let list = [];
    try { list = HOXR.postop({ ops: HOXR.opsOfCells(r.c) }); } catch (e) { return ''; }
    if (!list.length) return '';
    return `<div class="rm"><b>🩺 術後常規</b>${list.map(it => `<div class="rmn">☐ ${esc(it.msg)}</div>`).join('')}<div class="mut">依科內 Notion「泌尿科病房守則」，只是提醒；拔管時機請依病人狀況判斷</div></div>`;
  }

  const ST = { run: '執行中', ok: '待確認', none: '沒有新內容', err: '失敗', saving: '寫入中…', done: '已寫入', gone: '已搬到出院' };
  function patient(r) {
    const x = S.res[r.mrn];
    let h = `<div class="pt"><div class="ph"><label class="n"><input type="checkbox" data-sel="${esc(r.mrn)}" ${S.sel[r.mrn] ? 'checked' : ''} ${S.running ? 'disabled' : ''}>
      <span>${esc(r.label)} <span class="mut">${esc(r.mrn)}</span></span></label>
      <label class="mut fl" title="新入院：寫完整的初次交班（Past history、Present illness、Treatment、入院檢驗與影像…），不只新資料"><input type="checkbox" data-full="${esc(r.mrn)}" ${fullOf(r) ? 'checked' : ''} ${S.running ? 'disabled' : ''}> 完整交班</label>
      <span class="st ${x ? (x.st === 'err' ? 'err' : x.st === 'done' ? 'ok' : '') : ''}">${x ? esc(x.st === 'run' ? x.step : ST[x.st]) : ''}</span></div>`;
    const m = esc(r.mrn);
    h += remindBox(r, x);
    h += postopBox(r);
    // 🏠 出院：A+ 顯示已出院，或讀不到這位病人
    const dcBox = () => `<div class="act">🏠 ${x.st === 'err' ? '如果已經出院' : 'A+ 顯示已出院（' + esc(x.sug.status.dc || '日期不明') + '）'}：出院日 <input type="date" data-dcd="${m}" value="${esc(x.dcd)}">
      <button data-dc="${m}">搬到已出院名單</button></div>`;
    if (x && x.st === 'err') h += `<div class="card"><div class="note">${esc(x.err)}</div>${x.dcd && r.tab === 'cur' ? dcBox() : ''}</div>`;
    if (x && (x.st === 'ok' || x.st === 'saving' || x.st === 'done' || x.st === 'none')) {
      h += '<div class="card">';
      x.sug.alerts.forEach(a => { h += `<div class="alert">⚠ ${esc(a)}</div>`; });
      if (x.dcd && r.tab === 'cur') h += dcBox();
      if (x.adm && r.tab === 'up') h += `<div class="act">🛏 A+ 顯示已入院：床號 <input type="text" data-bed="${m}" value="${esc(x.bed)}" style="width:90px">
        <button data-admit="${m}" ${x.st === 'saving' ? 'disabled' : ''}>搬到「目前住院中」並黃底寫入建議</button></div>`;
      if (r.tab === 'new') h += x.adm ? `<div class="act">➕ A+ 顯示住院中：床號 <input type="text" data-bed="${m}" value="${esc(x.bed)}" style="width:90px"> ${esc(r.info && r.info.name ? [r.info.name, r.info.age + r.info.sex].join(' ') + '（貼上的）' : x.adm.name)}
        <button data-addnew="${m}" ${x.st === 'saving' ? 'disabled' : ''}>加到交班單「目前住院中」並黃底寫入建議</button></div>` : '<div class="note">A+ 沒看到這位病人正在住院，沒有加到交班單。</div>';
      x.sug.path.forEach((p, i) => { const d = (x.cc || {})[i];
        h += `<div class="act cc">🎗 惡性病理：${esc(p)} ${d ? `<span class="mut">${esc(d)}</span>` : `<button data-cc="${m}|${i}">加入癌症討論會追蹤</button>`}</div>`; });
      if (!x.sug.cols.length) h += '<div class="mut">A+ 的回覆和交班單比對後，沒有新的內容。</div>';
      if (x.sug.dup || x.sug.gone) h += `<div class="mut">已略過${x.sug.dup ? ` ${x.sug.dup} 行交班單已經有的內容` : ''}${x.sug.dup && x.sug.gone ? '、' : ''}${x.sug.gone ? ` ${x.sug.gone} 行之前在交班單刪掉或拒絕的內容` : ''}</div>`;
      const base = H.strip(r.c, r.hl);
      x.sug.cols.forEach(c => {
        const p = x.pick[c.j], nh = (r.hl || []).filter(h => +h.j === c.j).length;
        h += `<div class="col"><div class="h"><input type="checkbox" data-on="${esc(r.mrn)}|${c.j}" ${p.on ? 'checked' : ''}>${esc(c.name)}</div>
          ${String(base[c.j] || '').trim() ? `<div class="old">${esc(String(base[c.j]).trim())}</div>` : ''}
          ${nh && x.st !== 'done' ? `<div class="mut">🟨 這欄原本有 ${nh} 行還沒接受的黃底建議，寫入時換成下面這些（不會重複疊上去）</div>` : ''}
          <textarea rows="${Math.min(8, Math.max(2, p.v.split('\n').length + 1))}" data-v="${esc(r.mrn)}|${c.j}">${esc(p.v)}</textarea>${(() => {
            const olds = String(base[c.j] || '').split('\n'), u = p.v.split('\n').map(l => [l, H.dayOld(l, olds)]).filter(a => a[1]);
            const o = p.v.split('\n').map(l => [l, H.opOld(l, olds)]).filter(a => a[1]);
            return x.st === 'done' ? '' : (u.length ? `<div class="mut">↻ 只更新天數（接受後改交班單原本那行，不多一行）：${u.map(a => esc(a[1].trim()) + ' → ' + esc(a[0].trim())).join('、')}</div>` : '') +
              (o.length ? `<div class="mut">↻ 補 op finding（接受後接在交班單原本那行後面，不多一行）：${o.map(a => esc(a[1].trim())).join('、')}</div>` : '');
          })()}</div>`;
      });
      if (x.sug.cols.length && x.st !== 'done' && r.tab !== 'new') h += `<div class="row"><button class="y" data-hl="${esc(r.mrn)}" ${x.st === 'saving' ? 'disabled' : ''} title="寫進交班單、標黃底，之後在 Google 文件逐條接受或拒絕">🟨 黃底寫進文件</button><button class="w" data-write="${esc(r.mrn)}" ${x.st === 'saving' ? 'disabled' : ''}>✅ 直接寫入</button><button data-skip="${esc(r.mrn)}">略過</button></div>`;
      if (x.note) h += `<div class="note">${esc(x.note)}</div>`;
      h += `<details><summary>A+ 原始回覆</summary><pre>${esc(x.text)}</pre></details></div>`;
    }
    return h + '</div>';
  }

  async function claim(code) {
    code = String(code || '').trim().toUpperCase();
    try { const v = await gs({ action: 'claim', code }); S.auth = { token: v.token, exp: v.exp, me: v.me }; await store.set('auth', S.auth); S.msg = ''; await loadCfg(); load(false); }
    catch (x) { S.msg = /code/.test(x.message) ? '登入碼錯誤或已過期（10 分鐘內有效、只能用一次）' : '登入失敗：' + x.message; render(); }
  }
  // 快速登入：科務入口的下載頁（#hoxlogin 小視窗）按「允許」後把一次性登入碼 postMessage 回來；只收 GitHub Pages 那一頁送來的
  const QORIGIN = 'https://ttimcom-hue.github.io', QLOGIN = QORIGIN + '/Uro-OR/aplus.html#hoxlogin';
  window.addEventListener('message', e => {
    if (e.origin !== QORIGIN || !e.data || typeof e.data.hoxCode !== 'string' || !/^[A-Za-z0-9]{6,9}$/.test(e.data.hoxCode) || S.auth) return;
    S.open = true; claim(e.data.hoxCode);
  });
  // 已登入的書籤在這一頁按下、面板卻還沒登入（bookmarklet.js 送來）：用書籤的登入。只留在記憶體，不存進外掛、不續期（tmp）
  window.addEventListener('message', async e => {
    const k = e.source === window && e.data && e.data.src === 'hox-bm' && e.data.tok;
    if (!k || typeof k.token !== 'string' || !(k.exp > Date.now())) return;
    if (cfgWait) await cfgWait.catch(() => {});
    if (S.auth) return;
    S.auth = { token: k.token, exp: k.exp, me: k.me || null, tmp: true }; S.open = true; S.msg = '';
    await loadCfg(); load(false);
  });
  // ⚙ 設定：自動整理（定時、自動黃底）、用哪份交班單、提示詞、登出，全部收在一起
  function settings() {
    let b = `<div class="card set"><b>⚙ 自動整理</b>
      <div><label><input type="checkbox" id="adoc" ${S.autoDoc ? 'checked' : ''} ${S.running ? 'disabled' : ''}> 按 ▶ 整理完直接黃底寫進交班單（在交班網站或交班單側邊欄接受／拒絕）</label></div>`;
    if (!BM) b += `<div><label><input type="checkbox" id="son" ${S.sched.on ? 'checked' : ''}> 每天定時整理所有住院病人</label>
      <label><input type="checkbox" id="sdoc" ${S.sched.doc !== false ? 'checked' : ''}> 並黃底寫入</label></div>
      <div class="row">時間：<input type="text" id="stimes" value="${esc(S.sched.times)}" placeholder="06:30, 13:00" style="width:130px"><button class="p" data-saves>儲存</button><button data-runnow ${S.running ? 'disabled' : ''}>現在試跑</button></div>
      <details><summary>定時整理要注意</summary><p class="mut">時間到時外掛把這個分頁切到前面逐一整理，跑完跳通知。電腦要開著、A+ 頁面要保持登入；錯過超過 2 小時（電腦睡著）不補跑。</p></details>`;
    else b += '<div class="mut">⚡ 書籤版：關掉或重新整理分頁要重新點書籤；沒有定時整理與手機遙控。</div>';
    b += `</div><div class="card set"><b>📄 交班單</b>：${esc(docName())}
      <div class="row"><input type="text" id="mydoc" placeholder="貼上自己交班單的網址" style="flex:1;min-width:200px" value="${esc(S.cfg.doc ? 'https://docs.google.com/document/d/' + S.cfg.doc + '/edit' : '')}">
        <button class="p" data-savedoc>用這份</button>${S.cfg.doc ? '<button data-maindoc>改回黃部長交班單</button>' : ''}</div>
      <details><summary>其他主治用自己的交班單</summary><p class="mut">Google 文件，表格和黃部長交班單一樣 7 欄（床號姓名病歷號、Past history、Present illness、Drain、Treatment、Exam/lab、Plan）。你要是擁有者或編輯者，並在「共用」加入科務入口的帳號（編輯者；打不開時會顯示要加的帳號）。A+ 建議一樣黃底寫進去；交班網站與手機遙控只給黃部長交班單。</p></details>`;
    if (S.cfg.via === 'br') b += `<p class="mut">🔄 這份用<b>自動同步（不用共用）</b>：建議先排隊，交班單的小幫手 5 分鐘內黃底寫進去；入院、出院、新增病人請在 Google 文件側邊欄按。停用：交班單選單「🩺 交班工具 › 🔄 A+ 自動同步」。</p>`;
    if (S.cfg.doc && S.cfg.via !== 'br') b += `<div class="row"><button data-mkbar>${S.cfg.bar ? '🩺 更新我的交班單側邊欄' : '🩺 在我的交班單建立側邊欄'}</button><span class="mut">${S.cfg.bar ? '已經建好' : '在 Google 文件逐條接受／拒絕黃底、入院出院搬列'}</span></div>
      <details><summary>側邊欄怎麼開</summary><p class="mut">建好後重新整理你的交班單，選單「🩺 交班工具 › 🩺 開啟交班小幫手」；第一次會請你授權（看到「Google 尚未驗證這個應用程式」時按「進階」→「前往交班單小幫手」）。之後每小時自動更新。</p></details>`;
    b += `</div><div class="card set"><b>✏ 我的提示詞</b> <span class="mut">跟著你的 Google 帳號；外掛會自動加上輸出格式與這位病人目前的交班單</span>
      <textarea id="prompt" rows="6">${esc(S.prompt)}</textarea>
      <div class="row"><button class="p" data-savep>儲存提示詞</button><button data-resetp>恢復預設</button></div></div>
      <div class="row"><button data-logout title="${BM ? '登出，這個書籤的登入也會失效' : '清除這台電腦的登入'}">${BM ? '登出' : '登出這台電腦'}</button></div>`;
    return b;
  }
  function render() {
    if (!S.open) { root.innerHTML = `<style>${CSS}</style><button class="fab" data-open>🔄 交班</button>`; return; }
    let b = '';
    if (!S.auth) {
      b += `<p><b>登入</b>（確認你是交班單的共用對象）</p>
        <div class="row"><button class="p" data-qlogin title="開小視窗到科務入口；這台電腦登入過就只要按「允許」">🔑 快速登入</button><span class="mut">小視窗被擋時請允許彈出式視窗</span></div>
        <div class="row"><span class="mut">或輸入登入碼（科務入口「👤 我的帳號」產生）：</span><input type="text" id="code" maxlength="9" placeholder="AB12CD34" style="text-transform:uppercase;width:110px"><button data-claim>登入</button></div>
        <p class="mut">${BM ? '書籤版登入只到關掉這個分頁。<b>不想每次登入</b>：到院內小工具頁或交班單選單「⚡ A+ 交班書籤」做一個已登入的（30 天有效）。' : '之後外掛自動續期，不用再登入。'}</p>`;
    } else {
      b += `<div class="row"><span class="mut" style="flex:1">${esc(S.who || (S.auth.me && (S.auth.me.name || S.auth.me.email)) || '')}・📄 寫到 <a href="${esc(docUrl())}" target="_blank" rel="noopener" title="點一下開這份 Google 文件；要換到「⚙ 設定」">${esc(docName())}</a>${S.cfg.via === 'br' ? '（自動同步）' : ''}</span>
        <button data-load ${S.loading || S.running ? 'disabled' : ''}>↻ 重讀</button>
        <button data-tp>${S.showPrompt ? '收起設定' : '⚙ 設定'}</button></div>`;
      if (S.sched.on && !BM) b += `<div class="mut">⏰ 每天 ${esc(H.parseTimes(S.sched.times).join('、'))} 自動整理${S.sched.doc !== false ? '並黃底寫入' : '（只產生建議）'}</div>`;
      if (S.showPrompt) b += settings();
      if (S.loading && !S.rows.length) b += '<p class="mut">讀取交班單…</p>';
      if (S.rows.length || S.extra.length) {
        const cur = S.rows.filter(r => r.tab === 'cur'), up = S.rows.filter(r => r.tab === 'up');
        const all = autoRows().every(r => S.sel[r.mrn]), pend = Object.keys(S.res).filter(k => S.res[k].st === 'ok' && (rowOf(k) || {}).tab === 'cur').length;
        b += `<div class="row bar"><label style="flex:1"><input type="checkbox" data-all ${all ? 'checked' : ''} ${S.running ? 'disabled' : ''}> 全選（住院中 ${cur.length} 位${S.extra.length ? '、新病人 ' + S.extra.length + ' 位' : ''}）</label>
          ${S.running ? '<button data-stop>⏹ 停止</button>' : `<button class="p" data-run title="${S.autoDoc ? '整理完用黃底寫進交班單，之後在交班網站或交班單側邊欄接受／拒絕（⚙ 設定可改）' : '只產生建議，寫入要在這裡按（⚙ 設定可改）'}">${S.autoDoc ? '▶ 整理並黃底寫入' : '▶ 用 A+ 整理'}</button>`}
          ${!S.running && pend ? `<button class="y" data-hlall>🟨 ${pend} 位全部黃底寫入</button>` : ''}</div>`;
        b += cur.map(patient).join('');
        if (up.length) b += `<div class="grp">即將入院（${up.length} 位）<span class="mut">　還沒住院不會自動跑，要查就個別勾</span></div>` + up.map(patient).join('');
        if (S.extra.length) b += `<div class="grp">新病人（交班單上還沒有）</div>` + S.extra.map(patient).join('');
      }
      if (S.auth && !S.loading) {
        const addable = S.extra.filter(r => { const x = S.res[r.mrn]; return x && x.adm && (x.st === 'ok' || x.st === 'none'); }).length;
        b += `<div class="card" style="margin:12px 0 0"><b>➕ 新病人</b> <span class="mut">貼病歷號（可多位、可貼 HIS 入院名單），A+ 寫完整交班</span>
        <textarea id="newmrn" rows="2" placeholder="病歷號 8 碼"></textarea>
        <div class="row"><button class="p" data-batch ${S.running ? 'disabled' : ''}>▶ 寫完整交班</button><button data-newpt ${S.running ? 'disabled' : ''}>＋ 只加入名單</button>
        ${!S.running && addable ? `<button class="y" data-addall>➕ ${addable} 位全部加到交班單並黃底寫入</button>` : ''}</div>
        <div class="mut">看過後按「全部加到交班單」才會寫進「目前住院中」；已在交班單上的只補新資料。</div></div>`;
      }
    }
    if (S.msg) b = `<div class="msg">${esc(S.msg)}</div>` + b;
    // 保留正在打字的位置：只有不在面板內輸入時才整個重畫
    const a = root.activeElement;
    if (a && (a.tagName === 'TEXTAREA' || a.tagName === 'INPUT' && a.type === 'text') && S.running) { refreshStatus(); return; }
    const sc = root.querySelector('.bd'), top = sc ? sc.scrollTop : 0;
    root.innerHTML = `<style>${CSS}</style><div class="pn"><div class="hd"><b>🔄 A+ 交班小幫手</b><button data-close>－</button></div><div class="bd">${b}</div></div>`;
    const sc2 = root.querySelector('.bd'); if (sc2) sc2.scrollTop = top;
  }
  function refreshStatus() { // 打字中只更新狀態文字
    root.querySelectorAll('.pt').forEach(el => {
      const cb = el.querySelector('[data-sel]'), x = cb && S.res[cb.getAttribute('data-sel')], st = el.querySelector('.st');
      if (x && st) st.textContent = x.st === 'run' ? x.step : ST[x.st];
    });
  }

  root.addEventListener('click', async e => {
    const t = e.target.closest('[data-open],[data-close],[data-claim],[data-qlogin],[data-load],[data-logout],[data-tp],[data-savep],[data-resetp],[data-savedoc],[data-maindoc],[data-mkbar],[data-run],[data-stop],[data-write],[data-hl],[data-hlall],[data-skip],[data-saves],[data-runnow],[data-admit],[data-addnew],[data-dc],[data-cc],[data-newpt],[data-batch],[data-addall]');
    if (!t) return;
    if (t.hasAttribute('data-open')) { S.open = true; render(); await renew(); if (S.auth && !S.rows.length) load(false); return; }
    if (t.hasAttribute('data-close')) { S.open = false; render(); return; }
    if (t.hasAttribute('data-claim')) { claim(root.getElementById('code').value); return; }
    if (t.hasAttribute('data-qlogin')) {
      const w = window.open(QLOGIN, 'hoxqlogin', 'width=480,height=640');
      S.msg = w ? '請在跳出的小視窗按「允許登入」…' : '小視窗被擋住了：請在網址列右邊允許彈出式視窗，或改用登入碼。'; render(); return;
    }
    if (t.hasAttribute('data-load')) { load(true); return; }
    if (t.hasAttribute('data-logout')) {
      if (!confirm(BM ? '登出？之後要重新登入；從交班單產生的書籤也會失效。' : '清除這台電腦的設定？之後要重新輸入登入碼。')) return;
      const tok = S.auth && S.auth.token; S.auth = null; S.rows = []; S.res = {}; await store.del('auth');
      if (tok) gs({ action: 'logout', sess: tok }).catch(() => {});
      render(); return;
    }
    if (t.hasAttribute('data-tp')) { S.showPrompt = !S.showPrompt; render(); return; }
    if (t.hasAttribute('data-savep')) {
      const p = root.getElementById('prompt').value.trim();
      try { await saveCfg({ prompt: p === H.DEFAULT_PROMPT.trim() ? '' : p }); S.prompt = S.cfg.prompt || H.DEFAULT_PROMPT; await store.del('prompt'); S.showPrompt = false; S.msg = '提示詞已儲存到你的帳號'; }
      catch (x) { S.msg = '儲存失敗：' + x.message; }
      render(); return;
    }
    if (t.hasAttribute('data-resetp')) {
      try { await saveCfg({ prompt: '' }); S.prompt = H.DEFAULT_PROMPT; await store.del('prompt'); S.msg = '已恢復預設提示詞'; } catch (x) { S.msg = '恢復失敗：' + x.message; }
      render(); return;
    }
    if (t.hasAttribute('data-mkbar')) {
      t.disabled = true; S.msg = '建立側邊欄中…（約 10 秒）'; render();
      try { const v = await gs({ action: 'ho', op: 'sidebar', sess: S.auth.token }); S.cfg.bar = !!v.bar; S.msg = (v.made ? '已在你的交班單建立側邊欄' : '側邊欄' + (v.msg || '已是最新')) + '：重新整理你的交班單，選單「🩺 交班工具」就會出現'; }
      catch (x) { S.msg = '建立側邊欄失敗：' + x.message; }
      render(); return;
    }
    if (t.hasAttribute('data-savedoc') || t.hasAttribute('data-maindoc')) {
      const u = t.hasAttribute('data-maindoc') ? '' : root.getElementById('mydoc').value.trim();
      if (!u && t.hasAttribute('data-savedoc')) { S.msg = '請先貼上交班單的網址'; render(); return; }
      if (S.running) { S.msg = '整理中不能換交班單'; render(); return; }
      S.msg = u ? '檢查交班單中…' : ''; render();
      try { await saveCfg({ doc: u }); S.rows = []; S.res = {}; S.sel = {}; S.full = {}; S.extra = []; S.showPrompt = false; await load(true); S.msg = '已改用' + docName(); }
      catch (x) { S.msg = '換交班單失敗：' + x.message; }
      render(); return;
    }
    if (t.hasAttribute('data-run')) {
      const c = await runAll();
      if (c && S.autoDoc && c.ok && !S.stop) { const w = await writeAll(true); S.msg = '整理完：' + c.ok + ' 位有新內容，' + (S.cfg.via === 'br' ? '已排入自動同步（5 分鐘內黃底寫進' + docName() + '）' : '已黃底寫進' + docName()) + ' ' + w.ok + ' 位' + (w.bad ? '（' + w.bad + ' 位失敗，看各病人的訊息）' : '') + (c.err ? '；' + c.err + ' 位 A+ 失敗' : '') + (c.auto ? '；🏠 ' + c.auto + ' 位 A+ 讀不到，已搬到出院名單' : '') + '。到交班網站（手機可用）或交班單側邊欄「A+ 建議」接受或拒絕。'; render(); }
      return;
    }
    if (t.hasAttribute('data-stop')) { S.stop = true; S.msg = '跑完目前這位就停'; render(); return; }
    if (t.hasAttribute('data-write')) { write(t.getAttribute('data-write'), false); return; }
    if (t.hasAttribute('data-hl')) { write(t.getAttribute('data-hl'), true); return; }
    if (t.hasAttribute('data-hlall')) { t.disabled = true; const w = await writeAll(true); S.msg = (S.cfg.via === 'br' ? '已排入自動同步，5 分鐘內用黃底寫進' + docName() + ' ' : '已用黃底寫進' + docName() + ' ') + w.ok + ' 位' + (w.bad ? '，' + w.bad + ' 位失敗（看各病人的訊息）' : '') + '。到交班網站（手機可用）或 Google 文件「🩺 交班工具」側邊欄的「A+ 建議」接受或拒絕。'; render(); return; }
    if (t.hasAttribute('data-saves')) {
      const on = root.getElementById('son').checked, times = H.parseTimes(root.getElementById('stimes').value);
      if (on && !times.length) { S.msg = '時間格式例如 06:30 或 06:30, 13:00'; render(); return; }
      S.sched = { on, times: times.join(', ') || S.sched.times, doc: root.getElementById('sdoc').checked }; await store.set('sched', S.sched);
      S.msg = on ? '已設定：每天 ' + times.join('、') + ' 自動整理' : '已關閉定時自動整理'; render(); return;
    }
    if (t.hasAttribute('data-runnow')) { S.showPrompt = false; chrome.runtime.sendMessage({ type: 'runNow' }); return; }
    if (t.hasAttribute('data-skip')) { delete S.res[t.getAttribute('data-skip')]; render(); return; }
    if (t.hasAttribute('data-newpt') || t.hasAttribute('data-batch')) {
      const raw = root.getElementById('newmrn').value, ms = H.mrns(raw), info = H.ptInfo(raw);
      if (!ms.length) { S.msg = '病歷號要 8 碼數字'; render(); return; }
      const list = ms.map(mrn => {
        let r = rowOf(mrn);
        if (!r) { r = { c: ['', '', '', '', '', '', ''], mrn, label: '新病人', tab: 'new' }; S.extra.push(r); }
        if (r.tab === 'new' && info[mrn]) { r.info = info[mrn]; r.label = [info[mrn].bed, info[mrn].name].filter(Boolean).join(' ') || '新病人'; }
        S.sel[mrn] = true; if (r.tab === 'new') S.full[mrn] = true;
        return r;
      });
      const old = list.filter(r => r.tab !== 'new').length;
      if (!t.hasAttribute('data-batch')) { S.msg = '已加入 ' + ms.length + ' 位' + (old ? '（' + old + ' 位已經在名單上）' : '') + '，按「▶」開始整理'; render(); return; }
      const c = await runAll(list);
      if (c && !S.stop) {
        const add = S.extra.filter(r => { const x = S.res[r.mrn]; return x && x.adm; }).length;
        const w = old && S.autoDoc ? await writeAll(true) : null;
        S.msg = '完整交班寫好 ' + (c.ok + c.none) + ' / ' + c.n + ' 位' + (c.err ? '（' + c.err + ' 位失敗）' : '') + (add ? '；' + add + ' 位 A+ 確認住院中，看過後按「➕ 全部加到交班單並黃底寫入」' : '') + (w && w.ok ? '；已在交班單上的 ' + w.ok + ' 位已黃底寫入' : '');
        render();
      }
      return;
    }
    if (t.hasAttribute('data-addall')) {
      const ms = S.extra.filter(r => { const x = S.res[r.mrn]; return x && x.adm && (x.st === 'ok' || x.st === 'none'); }).map(r => r.mrn);
      if (!confirm(ms.length + ' 位新病人加到「' + docName() + '」的「目前住院中」，建議用黃底寫入？')) return;
      S.running = true; render(); let ok = 0;
      for (const m of ms) { await admit(m); if ((S.res[m] || {}).st === 'done') ok++; }
      S.running = false; S.msg = '已加到交班單 ' + ok + ' / ' + ms.length + ' 位' + (ok < ms.length ? '（失敗的看各病人訊息）' : '') + '。到交班網站或交班單側邊欄「A+ 建議」接受或拒絕黃底。'; render(); return;
    }
    if (t.hasAttribute('data-admit') || t.hasAttribute('data-addnew')) { admit(t.getAttribute('data-admit') || t.getAttribute('data-addnew')); return; }
    if (t.hasAttribute('data-dc')) { discharge(t.getAttribute('data-dc')); return; }
    if (t.hasAttribute('data-cc')) { const [m, i] = t.getAttribute('data-cc').split('|'); toCancer(m, +i); return; }
  });
  root.addEventListener('change', e => {
    const t = e.target;
    if (t.hasAttribute('data-sel')) { S.sel[t.getAttribute('data-sel')] = t.checked; render(); }
    else if (t.id === 'adoc') { S.autoDoc = t.checked; store.set('autoDoc', t.checked); render(); }
    else if (t.hasAttribute('data-all')) { autoRows().forEach(r => { S.sel[r.mrn] = t.checked; }); render(); }
    else if (t.hasAttribute('data-full')) { S.full[t.getAttribute('data-full')] = t.checked; }
    else if (t.hasAttribute('data-dcd')) { const x = S.res[t.getAttribute('data-dcd')]; if (x) x.dcd = t.value; }
    else if (t.hasAttribute('data-on')) { const [m, j] = t.getAttribute('data-on').split('|'); S.res[m].pick[j].on = t.checked; }
  });
  root.addEventListener('input', e => {
    const t = e.target;
    if (t.hasAttribute && t.hasAttribute('data-bed')) { const x = S.res[t.getAttribute('data-bed')]; if (x) x.bed = t.value; }
    if (t.hasAttribute && t.hasAttribute('data-v')) { const [m, j] = t.getAttribute('data-v').split('|'); S.res[m].pick[j].v = t.value; }
  });
  // 執行中打字時暫停重畫；離開輸入框（且不是點到面板裡別的東西）再補畫
  root.addEventListener('focusout', e => { if (S.running && !e.relatedTarget) setTimeout(render, 0); });
  root.addEventListener('keydown', e => { if (e.target.id === 'code' && e.key === 'Enter') root.querySelector('[data-claim]').click(); e.stopPropagation(); });

  cfgWait = (async () => {
    const a = await store.get('auth');
    S.auth = a && a.exp > Date.now() ? a : null;
    await renew();
    S.prompt = (await store.get('prompt')) || H.DEFAULT_PROMPT;
    await loadCfg();
    S.sched = Object.assign(S.sched, (await store.get('sched')) || {});
    const ad = await store.get('autoDoc'); if (ad === false) S.autoDoc = false;
    render();
  })();
})();
