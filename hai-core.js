/* 院內 AI（奇美 intraportal 的 aoaigenir）共用核心：範本、組請求、解析回覆、只准送到 *.chimei.org.tw。
   科務入口網頁（aplus.html、handoff.html、cancer.html）和「🤖 院內 AI」書籤（hai-bookmarklet.js，在院內 AI 頁面上跑）共用。
   不存病人資料：設定（每個人自己的 iuser 等欄位）只存在那台電腦的瀏覽器；送出的內容只到 chimei.org.tw。
   Node 測試：node test/hai-test.js */
(function (root) {
  const DEFAULT_URL = 'https://intraportal.chimei.org.tw/aoaigenir/Controller.ashx';
  const CFG_KEY = 'hai:cfg';      // 設定：{url, imode, other, obj（不含 user_ques）, fmt:'json'|'form', ct}
  const DIRECT_KEY = 'hai:direct'; // 這個網站能不能直接連院內 AI：'ok'｜'blocked'｜沒有＝還沒試
  const PAGE_KEY = 'hai:page';     // 一鍵開啟院內 AI：沒登入時只存這個分頁（sessionStorage）；登入後跟著帳號存在伺服器

  const RULE = '規則：只根據原文，不要推測或補上原文沒有的數值、日期、藥物或診斷；原文沒寫的寫「未載明」。用純文字，不要用 Markdown 符號。';
  // 範本：{{TEXT}} 換成使用者的內容。hai/ahk/prompts 裡同名的 .txt 是給 AHK 工具用的同一份（改這裡要一起改那邊）
  const TEMPLATES = [
    { id: 'handoff', t: '交班摘要', p: '你是泌尿科住院醫師的助手。請把下面的病歷內容整理成交班摘要，用繁體中文，醫學名詞和藥名保留英文。\n照這個格式：\n診斷：\n手術／處置（日期）：\n目前狀況：生命徵象、管路（尿管、引流管、DJ 等）、I/O、重要檢驗\n用藥重點：抗生素、抗凝血劑等\n待辦與注意事項：\n' + RULE + '\n\n病歷內容：\n{{TEXT}}' },
    { id: 'handoff7', t: '交班單 7 欄（貼交班網站）', p: '請把下面這位泌尿科病人的病歷整理成交班單，嚴格照下面格式輸出，每個【】標記獨立一行，標記文字不要改，不要加其他說明：\n【床號／姓名／病歷號】\n姓名 年齡性別（例如 王小明 65M），下一行病歷號\n【Past history】\n過去病史、慢性病、過去手術，一行一項\n【Present illness】\n# 開頭寫本次診斷，下面寫這次住院經過\n【Drain】\n管路，例如 F: 16Fr Foley 12/1\n【Treatment】\n本次手術或處置（M/D 術式）、抗生素\n【Exam, lab】\n重要檢查與抽血（W Hb Cr K）、培養\n【Plan】\n接下來的計畫與待辦\n' + RULE + '\n\n病歷內容：\n{{TEXT}}' },
    { id: 'soap', t: '病程整理（SOAP）', p: '請把下面的內容整理成一段病程紀錄，SOAP 格式，用英文病歷慣用寫法，數值與單位照抄原文。Assessment 和 Plan 只能整理原文已寫的判斷和處置，原文沒有就寫 "Not documented"。用純文字，不要用 Markdown 符號。\n\n內容：\n{{TEXT}}' },
    { id: 'discharge', t: '出院病摘草稿', p: '請根據下面的住院紀錄，寫一份出院病摘草稿，英文病歷寫法，用純文字，不要用 Markdown 符號。\n段落：Diagnosis / Brief history / Operation and procedures (with dates) / Hospital course / Condition at discharge / Discharge medications / Follow-up\n規則：只根據原文，不要推測；原文沒有的段落寫 "Not documented"，日期和藥物劑量照抄原文。\n\n住院紀錄：\n{{TEXT}}' },
    { id: 'report', t: '檢查報告重點', p: '下面是影像或病理報告（CT、MRI、PET、骨掃描、病理等）。請用繁體中文條列重點，醫學名詞保留英文：\n1. 檢查名稱與日期\n2. 主要發現（腫瘤位置、大小、分期相關描述、淋巴結、轉移）\n3. 報告的結論（Impression／Diagnosis）原文照抄\n規則：只寫報告裡有的，不要推測分期或下診斷。用純文字，不要用 Markdown 符號。\n\n報告：\n{{TEXT}}' },
    { id: 'cancer', t: '癌症討論會病例摘要', p: '你是泌尿科癌症討論會的助手。請把下面這位病人的資料整理成討論會用的病例摘要，繁體中文，醫學名詞保留英文，照這個格式：\n診斷與分期（照報告寫的 TNM／Gleason／Grade，沒寫就寫未載明）：\n重要病史與共病：\n影像重點（檢查名稱、日期、發現）：\n病理重點：\n腫瘤指數（PSA 等，含日期）：\n已做過的治療：\n想在討論會討論的問題：只列原文提到的，沒有就寫「未載明」\n' + RULE + '\n\n資料：\n{{TEXT}}' },
    { id: 'path', t: '病理報告轉研究欄位', p: '下面是病理報告。請抽出這些欄位，一欄一行，格式「欄位：值」，報告沒寫的填「NA」，不要推測：\n檢體日期：\n檢體種類（biopsy／TURBT／radical 等）：\n組織學診斷：\nGrade（WHO／Gleason／ISUP）：\npT：\npN：\n淋巴結（陽性數／總數）：\n切緣：\nLVI：\n其他重要描述：\n\n報告：\n{{TEXT}}' },
    { id: 'english', t: '改寫成英文病歷用語', p: '請把下面的中文或中英混雜內容，改寫成簡潔的英文病歷用語，意思不要增減，數值照抄，用純文字。\n\n內容：\n{{TEXT}}' },
    { id: 'plain', t: '給病人／家屬的白話說明', p: '請把下面的內容改寫成給病人或家屬看的白話繁體中文說明，避免艱深術語，必要的術語加括號解釋，用純文字。只說明原文已有的內容，不要加上原文沒有的預後、風險數字或治療建議。\n\n內容：\n{{TEXT}}' },
    { id: 'free', t: '自由提問（不套範本）', p: '{{TEXT}}' }
  ];
  const tpl = id => TEMPLATES.find(x => x.id === id) || TEMPLATES[TEMPLATES.length - 1];
  const fill = (id, text) => tpl(id).p.split('{{TEXT}}').join(String(text == null ? '' : text).trim());

  // 只准 https://chimei.org.tw 或它底下的子網域（病人資料不能送出院外）
  function allowed(url) {
    const m = /^https:\/\/([^\/:?#@]+)(?::\d+)?(?:[\/?#]|$)/i.exec(String(url || '').trim());
    if (!m) return false;
    const h = m[1].toLowerCase();
    return h === 'chimei.org.tw' || /\.chimei\.org\.tw$/.test(h);
  }

  // 批次：用一行「===」或「---」（3 個以上）隔開每位病人；沒有分隔線就是一整份
  const splitBatch = text => String(text || '').replace(/\r/g, '').split(/\n\s*(?:={3,}|-{3,})\s*\n/).map(s => s.trim()).filter(Boolean);

  // 組請求內容：照院內 AI 網頁送出的格式，只換 user_ques
  function body(cfg, q) {
    const obj = Object.assign({}, cfg.obj || {});
    obj.user_ques = q;
    if (!('sn' in obj)) obj.sn = '';
    const b = { imode: cfg.imode || 'User-Prompt', obj, other: cfg.other == null ? 'special' : cfg.other };
    if (cfg.fmt === 'formnested') { // jQuery 預設的 obj[欄位]=值
      const u = new URLSearchParams();
      Object.keys(b).forEach(k => {
        if (k !== 'obj') { u.append(k, String(b[k])); return; }
        Object.keys(obj).forEach(f => u.append('obj[' + f + ']', typeof obj[f] === 'string' ? obj[f] : JSON.stringify(obj[f])));
      });
      return u.toString();
    }
    if (cfg.fmt === 'form') {
      const u = new URLSearchParams();
      Object.keys(b).forEach(k => u.append(k, typeof b[k] === 'object' ? JSON.stringify(b[k]) : String(b[k])));
      return u.toString();
    }
    return JSON.stringify(b);
  }

  // 回覆在 [0].vectors[0].Summary；沒有就讀 API_BACK 裡的 content
  function extract(txt) {
    let d;
    try { d = typeof txt === 'string' ? JSON.parse(txt) : txt; }
    catch (e) { throw new Error('院內 AI 回傳的不是 JSON（可能登入過期或是錯誤頁）：' + String(txt).slice(0, 120)); }
    let n = Array.isArray(d) ? d[0] : d;
    if (n && typeof n.d === 'string') { try { return extract(n.d); } catch (e) {} } // ASP.NET 有時包成 {d:"…"}
    const v = n && Array.isArray(n.vectors) && n.vectors[0];
    if (v) {
      if (v.Summary && String(v.Summary).trim()) return String(v.Summary);
      if (v.API_BACK) { try { const b = JSON.parse(v.API_BACK); if (b && b.content) return String(b.content); } catch (e) {} }
    }
    throw new Error('回傳格式和預期不同，找不到回答：' + String(typeof txt === 'string' ? txt : JSON.stringify(txt)).slice(0, 120));
  }

  // 去掉 Markdown 符號，方便貼進 HIS
  // keepHash：交班單的「# 診斷」是內容不是標題（handoff7 範本），不要去掉
  const plain = (s, keepHash) => String(s || '').replace(/\r/g, '').replace(keepHash ? /(?!)/g : /^#{1,6}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/__([^_]+)__/g, '$1').replace(/^\s*[-*]\s+/gm, '- ').trim();

  // ---------- 病歷匯出「新病人交班單」→ 院內 AI 補寫（2026-12-19）----------
  // row＝程式整理好的 7 欄（EPR_HANDOFF.rowText，【欄名】格式）；src＝精簡病歷原文。AI 只補診斷、Plan 和〔 〕原文那些地方。
  const HO_COLS = ['床號／姓名／病歷號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
  const hoEpr = (row, src) => '你是泌尿科住院醫師。下面是「程式已整理的交班單 7 欄」和這位病人的病歷原文。請根據病歷原文把交班單補完整：\n'
    + '1. 姓名年齡、病歷號、抽血數值、TPV、診斷碼、排的手術、⚑ 開頭的提醒是程式直接抓的，照抄不要改、不要刪。\n'
    + '2. 其他是門診原文：整理成交班單寫法（簡短、英文醫學縮寫），重複的內容只寫一次。\n'
    + '3. Present illness 第一行寫主診斷和這次住院要處理的問題（不要加 # 號）；Plan 寫這次住院要做的手術、檢查和待辦。\n'
    + '4. 不要寫 Pain control、Monitor V/S 這類常規照護字眼。\n'
    + '輸出格式：完全照下面 7 個【欄名】，每個【】標記獨立一行、文字不要改，不要加其他說明，不要用 Markdown。\n'
    + RULE + '\n\n【程式已整理的交班單】\n' + String(row || '').trim() + '\n\n【病歷原文】\n' + String(src || '').trim();
  function hoFields(t) {
    const out = HO_COLS.map(() => null); let k = -1;
    String(t || '').replace(/\r/g, '').split('\n').forEach(raw => {
      if (/^\s*```/.test(raw)) return;
      const m = raw.trim().match(/^【([^】]+)】$/), i = m ? HO_COLS.indexOf(m[1]) : -1;
      if (i >= 0) { k = i; out[k] = out[k] || []; return; }
      if (k >= 0) out[k].push(raw.replace(/\s+$/, ''));
    });
    return out.map(x => x && x.join('\n').trim());
  }
  // 合併：第 1 欄（日期、姓名、病歷號）一定用程式的；AI 沒回的欄用程式的；程式抓的排刀（M/D 術式＋下一行 TF n／時間）和 ⚑ 提醒，AI 漏掉就補回去
  function hoMerge(row, ans) {
    const p = hoFields(row), a = hoFields(ans);
    if (a.filter(x => x != null).length < 4) return null;   // 看不出 7 欄格式
    const nz = x => String(x || '').replace(/\s+/g, '');
    const cells = HO_COLS.map((c, i) => {
      if (i === 0 || !a[i]) return p[i] || '';
      let v = a[i];
      const pl = String(p[i] || '').split('\n'), keep = [];
      for (let j = 0; j < pl.length; j++) {
        if (/^⚑/.test(pl[j].trim())) keep.push(pl[j]);
        else if (i === 4 && /^\d{1,2}\/\d{1,2}\s/.test(pl[j]) && /^(TF\s*\d+|\d{1,2}:\d{2})$/.test(String(pl[j + 1] || '').trim())) { keep.push(pl[j] + '\n' + pl[j + 1]); j++; }
      }
      keep.forEach(x => { if (nz(v).indexOf(nz(x)) < 0) v = i === 4 ? x + '\n' + v : v + '\n' + x; });
      return v;
    });
    return cells.map((c, i) => '【' + HO_COLS[i] + '】\n' + c).join('\n');
  }

  // 檢查設定是否完整（四個身分欄位都要是使用者自己填或從自己的院內 AI 頁面抓到的）
  function problems(cfg) {
    if (!cfg || !cfg.obj) return '還沒設定';
    if (!allowed(cfg.url)) return '網址必須是 https://…chimei.org.tw';
    const miss = ['iuser'].filter(k => !String(cfg.obj[k] || '').trim());
    return miss.length ? '缺 ' + miss.join('、') : '';
  }

  // 「設定碼」：院內 AI 書籤抓到的設定，複製貼到科務入口（只含你自己的代號，不含病人資料）
  const toCode = cfg => 'HAI1:' + btoa(unescape(encodeURIComponent(JSON.stringify({ url: cfg.url, imode: cfg.imode, other: cfg.other, fmt: cfg.fmt, ct: cfg.ct, obj: cfg.obj })))); // 只放身分欄位，不放頁面的請求標頭
  function fromCode(code) {
    const s = String(code || '').trim();
    let c;
    if (/^HAI1:/.test(s)) c = JSON.parse(decodeURIComponent(escape(atob(s.slice(5)))));
    else if (/^\{/.test(s)) { // 也接受直接貼 DevTools 看到的 payload 或 obj
      const j = JSON.parse(s);
      c = j.obj ? { imode: j.imode, other: j.other, obj: typeof j.obj === 'string' ? JSON.parse(j.obj) : j.obj } : { obj: j };
    } else throw new Error('看不懂這個設定碼');
    c.url = c.url || DEFAULT_URL;
    c.obj = Object.assign({}, c.obj || {});
    delete c.obj.user_ques;
    if (!allowed(c.url)) throw new Error('設定碼的網址不是 chimei.org.tw，已拒絕');
    return c;
  }
  // AHK 工具 config.ini 的 [obj] 區塊（字串照填，陣列／數字前面加 json:）
  function iniObj(cfg) {
    const o = cfg.obj || {};
    return '[obj]\n' + Object.keys(o).filter(k => k !== 'user_ques').map(k => {
      const v = o[k];
      return k + ' = ' + (typeof v === 'string' ? v.replace(/[\r\n]+/g, ' ') : 'json:' + JSON.stringify(v));
    }).join('\n');
  }

  // 瀏覽器端存取設定：remember=true 存 localStorage（這台電腦），否則 sessionStorage（關掉分頁就清掉）
  function load() {
    try { const s = sessionStorage.getItem(CFG_KEY) || localStorage.getItem(CFG_KEY); return s ? JSON.parse(s) : null; } catch (e) { return null; }
  }
  function save(cfg, remember) {
    try {
      clear();
      (remember ? localStorage : sessionStorage).setItem(CFG_KEY, JSON.stringify(cfg));
    } catch (e) {}
  }
  function clear() { try { localStorage.removeItem(CFG_KEY); sessionStorage.removeItem(CFG_KEY); localStorage.removeItem(DIRECT_KEY); } catch (e) {} }
  const remembered = () => { try { return !!localStorage.getItem(CFG_KEY); } catch (e) { return false; } };
  const direct = v => { try { if (v === undefined) return localStorage.getItem(DIRECT_KEY) || ''; if (v) localStorage.setItem(DIRECT_KEY, v); else localStorage.removeItem(DIRECT_KEY); } catch (e) { return ''; } };

  // 一鍵開啟院內 AI：只收 https://…chimei.org.tw/aoaigenir/… 的網址（貼上時可能夾空白或其他字，取第一段網址）
  function pageCheck(text) {
    const m = /https:\/\/[^\s"'<>]+/i.exec(String(text || ''));
    const u = m ? m[0] : '';
    return allowed(u) && /^https:\/\/[^\/?#]+\/aoaigenir\//i.test(u) ? u : '';
  }
  // 每人貼一次自己的院內 AI 網址（含自己的代號與入口給的參數）。登入後跟著 Google 帳號（AUTH.mine，伺服器 user/<email> 的 mine.hai），
  // 換電腦登入就有；讀回來只放這個分頁的記憶體，不存 localStorage，共用電腦登出後不留。沒登入只存這個分頁（關掉就沒了）。
  let PAGE = '';
  const signed = () => !!(root.AUTH && root.AUTH.signedIn && root.AUTH.signedIn() && root.AUTH.mine);
  const tabGet = () => { try { return sessionStorage.getItem(PAGE_KEY) || ''; } catch (e) { return ''; } };
  const tabSet = u => { try { u ? sessionStorage.setItem(PAGE_KEY, u) : sessionStorage.removeItem(PAGE_KEY); } catch (e) {} };
  const page = () => PAGE || pageCheck(tabGet());
  async function pageLoad() {
    if (!signed()) { PAGE = ''; return page(); }
    try { PAGE = pageCheck((await root.AUTH.mine()).hai); } catch (e) {}
    return page();
  }
  // 存（u 空＝清除）；回傳 'cloud'＝跟著帳號、'tab'＝只存這個分頁
  async function pageSave(u) {
    const v = u ? pageCheck(u) : '';
    if (u && !v) throw new Error('要貼 https://…chimei.org.tw/aoaigenir/ 開頭的院內 AI 網址');
    if (signed()) { PAGE = pageCheck((await root.AUTH.mine({ hai: v })).hai); tabSet(''); return 'cloud'; }
    tabSet(v); return 'tab';
  }
  if (typeof root.addEventListener === 'function') root.addEventListener('auth:change', () => { if (!signed()) PAGE = ''; else pageLoad(); });

  // 送出一題。opt.fetch 可換掉（測試用）；opt.credentials：書籤在院內 AI 自己的頁面用 'same-origin'（帶登入 cookie）；預設用 fetch（Content-Type application/json：伺服器沒開放跨網域時瀏覽器會先擋下，內容不會送出）
  async function ask(q, opt) {
    opt = opt || {};
    const cfg = opt.cfg || load();
    const p = problems(cfg);
    if (p) { const e = new Error('院內 AI ' + p); e.kind = 'cfg'; throw e; }
    if (!allowed(cfg.url)) { const e = new Error('只能送到 chimei.org.tw'); e.kind = 'cfg'; throw e; }
    const f = opt.fetch || root.fetch.bind(root);
    const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tm = setTimeout(() => ctl && ctl.abort(), (opt.timeout || 150) * 1000);
    let r, txt;
    try {
      r = await f(cfg.url, {
        method: 'POST', credentials: opt.credentials || 'omit', signal: ctl && ctl.signal,
        headers: Object.assign({ 'Content-Type': /^form/.test(cfg.fmt || '') ? 'application/x-www-form-urlencoded; charset=UTF-8' : (cfg.ct || 'application/json; charset=utf-8') }, opt.headers || {}),
        body: body(cfg, q)
      });
      txt = await r.text();
    } catch (e) {
      const x = new Error(e && e.name === 'AbortError' ? '院內 AI 太久沒回應' : '這個網頁連不到院內 AI（不在院內網路，或院內 AI 不接受從別的網站呼叫）');
      x.kind = e && e.name === 'AbortError' ? 'timeout' : 'net';
      throw x;
    } finally { clearTimeout(tm); }
    if (!r.ok) { const e = new Error('院內 AI 回應錯誤 HTTP ' + r.status); e.kind = 'http'; throw e; }
    return extract(txt);
  }

  const HAI = { DEFAULT_URL, CFG_KEY, DIRECT_KEY, TEMPLATES, tpl, fill, allowed, splitBatch, body, extract, plain, problems, toCode, fromCode, iniObj, load, save, clear, remembered, direct, PAGE_KEY, pageCheck, page, pageLoad, pageSave, ask, HO_COLS, hoEpr, hoFields, hoMerge, TEST_Q: '連線測試，請只回答「連線測試成功」' };
  if (typeof module !== 'undefined' && module.exports) module.exports = HAI;
  root.HAI = Object.assign(root.HAI || {}, HAI);
})(typeof window !== 'undefined' ? window : globalThis);
