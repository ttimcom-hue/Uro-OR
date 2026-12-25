/* 病歷匯出工具 build:2026.12.26 00:15#d0684be8（自動由 epr/build.js 產生，請改 epr/content.js 與 epr/hook.js）*/
(function(){
function installHook(window) {
  const FID = Math.random().toString(36).slice(2);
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
    try { window.top.postMessage({ [TAG]: true, type, frame: FID, ...data }, '*'); } catch (e) {}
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

  const XO = window.XMLHttpRequest.prototype.open;
  const XS = window.XMLHttpRequest.prototype.send;
  window.XMLHttpRequest.prototype.open = function (m, u) {
    this.__epr = { m, u };
    return XO.apply(this, arguments);
  };
  window.XMLHttpRequest.prototype.send = function () {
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

}

// 研究擷取：把抓到的病歷（各就診、明細按鈕、各區塊）依「規則」切成一份一份文件，
// 一份文件一列（病歷號、日期、文件類型、全文），輸出成 Excel（.xlsx）。
// 純函式、不碰頁面，可在 node 測試：node test/epr-research-test.js
const EPR_RESEARCH = (() => {
  // 規則：一行一種文件。欄位用「|」分隔：
  //   文件類型 | 找哪裡 | 時間範圍 | 只留含這些字的（空白＝全部） | 必抓
  // 找哪裡：「類別:門診」＝整筆門診就診（可加「科別:泌尿」只收該科）；「內文:a/b」＝內文提到的句子；其他字＝比對區塊標題（■ …）、明細按鈕名稱、就診科別
  // 時間範圍：全部｜ARPI-6m~2026-09-30｜ADT-1m~2026-09-30｜2020-01-01~2026-09-30（m 月、d 天、y 年）
  // 必抓：ARPI前後（ARPI 開始日最接近的前、後各一次）、最後一次
  const OPD_WORDS = 'ECOG,KPS,IMDC,MSKCC,recurrence,recurrent,relapse,metastasis,metastatic,mets,progression,PD,rising PSA,CRPC,residual,upstaging,salvage,switch,docetaxel,radiotherapy,RT,bicalutamide,orchiectomy,hospice,cystoscopy,膀胱鏡,hematuria,血尿,nephrectomy,TURBT,cystectomy,RNU,BCG,intravesical,灌注,PD-L1,CPS,FGFR,停藥,復發,轉移,進展';
  const DEFAULT_RULES = [
    '病理報告 | 病理,pathology,切片,biopsy,TURP,TURBT,nephrectomy,cystectomy,RNU,surgical patho,內文:Gleason/adenocarcinoma/urothelial/RCC/clear cell/papillary/chromophobe/TCC/CIS/recurrence/metastasis/pathology/病理/biopsy/切片/TURP/TURBT | 全部 |  | ',
    '骨掃描報告 | 骨掃描,bone scan,whole body bone,骨骼掃描,內文:bone scan/WBBS/骨掃描/bone scintigraphy/bone met/bony met/osteoblastic | ARPI-6m~2026-09-30 |  | ',
    'CT/MRI/PET報告 | CT,MRI,PET,KUB,IVP,IVU,RP,renogram,電腦斷層,磁振,正子,超音波,sono,ultrasound,內文:CT/MRI/MRCP/PET/PSMA/KUB/IVP/超音波/腎臟超音波/電腦斷層/磁振/正子/LAP/liver met/lung met/visceral/renal mass/hydronephrosis/filling defect/IVC thrombus/recurrence/metastasis/relapse/LN met | ARPI-6m~2026-09-30 |  | ',
    '出院病摘 | 類別:住院 | 全部 |  | ',
    '急診紀錄 | 類別:急診 | ADT-1m~2026-09-30 |  | ',
    '放療紀錄 | 放射腫瘤,放療,放射治療,radiotherapy | 全部 |  | ',
    '手術紀錄 | 類別:手術,手術紀錄,手術記錄,operation | 全部 |  | ',
    '泌尿科門診 | 類別:門診,科別:泌尿 | ADT-1m~2026-09-30 |  | ARPI前後,最後一次',
    `其他科門診 | 類別:門診 | ADT-1m~2026-09-30 | ${OPD_WORDS} | `
  ].join('\n');
  const PRESETS = {
    pca: { label: '攝護腺癌 (PCa)', rules: DEFAULT_RULES },
    rcc: {
      label: '腎細胞癌 (RCC)',
      rules: [
        '病理報告 | 病理,pathology,切片,biopsy,nephrectomy,surgical patho,內文:RCC/clear cell/papillary/chromophobe/sarcomatoid/rhabdoid/Fuhrman/ISUP/margin/IVC/recurrence/metastasis/pathology/病理/biopsy/nephrectomy | 全部 |  | ',
        'CT/MRI/PET報告 | CT,MRI,PET,renogram,電腦斷層,磁振,正子,超音波,sono,ultrasound,內文:CT/MRI/PET/renal mass/IVC thrombus/lung met/liver met/bone met/LAP/recurrence/metastasis/relapse/LN met/電腦斷層/磁振/正子/超音波 | 全部 |  | ',
        '骨掃描報告 | 骨掃描,bone scan,whole body bone,骨骼掃描,內文:bone scan/WBBS/骨掃描/bone met/bony met | 全部 |  | ',
        '出院病摘 | 類別:住院 | 全部 |  | ',
        '手術紀錄 | 類別:手術,手術紀錄,手術記錄,operation | 全部 |  | ',
        '放療紀錄 | 放射腫瘤,放療,放射治療,radiotherapy | 全部 |  | ',
        '泌尿科門診 | 類別:門診,科別:泌尿 | 全部 |  | 最後一次',
        `其他科門診 | 類別:門診 | 全部 | ${OPD_WORDS} | `
      ].join('\n')
    },
    uc: {
      label: '泌尿上皮癌 (UC)',
      rules: [
        '病理報告 | 病理,pathology,切片,biopsy,TURBT,cystectomy,RNU,nephroureterectomy,surgical patho,內文:urothelial/UC/TCC/CIS/lamina propria/muscularis/variant/recurrence/metastasis/pathology/病理/TURBT/cystectomy/RNU | 全部 |  | ',
        '膀胱鏡/細胞學 | 膀胱鏡,cystoscopy,cytology,尿液細胞學,內文:cystoscopy/膀胱鏡/cytology/尿液細胞學/papillary tumor/CIS/BCG/intravesical/recurrence | 全部 |  | ',
        'CT/MRI/PET報告 | CT,MRI,PET,IVP,IVU,RP,KUB,電腦斷層,磁振,正子,超音波,內文:CT/MRI/PET/IVP/IVU/RP/hydronephrosis/filling defect/LAP/lung met/liver met/recurrence/metastasis/relapse/LN met/電腦斷層/磁振/正子 | 全部 |  | ',
        '骨掃描報告 | 骨掃描,bone scan,whole body bone,骨骼掃描,內文:bone scan/WBBS/骨掃描/bone met | 全部 |  | ',
        '出院病摘 | 類別:住院 | 全部 |  | ',
        '手術紀錄 | 類別:手術,手術紀錄,手術記錄,operation | 全部 |  | ',
        '放療紀錄 | 放射腫瘤,放療,放射治療,radiotherapy | 全部 |  | ',
        '泌尿科門診 | 類別:門診,科別:泌尿 | 全部 |  | 最後一次',
        `其他科門診 | 類別:門診 | 全部 | ${OPD_WORDS} | `
      ].join('\n')
    },
    all: {
      label: '一般泌尿科通用（不限年份）',
      rules: DEFAULT_RULES.replace(/ARPI-6m~2026-09-30|ADT-1m~2026-09-30/g, '全部').replace(/ARPI前後,最後一次/g, '最後一次')
    }
  };

  const ARPI_RE = /abiraterone|zytiga|澤珂|enzalutamide|xtandi|安可坦|apalutamide|erleada|安列康|darolutamide|nubeqa|諾倍戈/i;
  const ADT_RE = /leuprorelin|leuprolide|leuplin|lucrin|eligard|lupron|camcevi|柳菩林|goserelin|zoladex|諾雷德|triptorelin|diphereline|trelstar|degarelix|firmagon|relugolix|orgovyx/i;
  const ADT_TEXT_RE = /leuprorelin|leuprolide|leuplin|lucrin|eligard|lupron|camcevi|柳菩林|goserelin|zoladex|諾雷德|triptorelin|diphereline|trelstar|degarelix|firmagon|relugolix|orgovyx|orchiectomy|orchidectomy|睪丸切除|\bADT\b/;
  const DATE_G = /(19|20)\d{2}[-/.](1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])/;

  const split = s => String(s || '').split(/[,，、]/).map(x => x.trim()).filter(Boolean);
  const normDate = d => {
    const m = String(d || '').match(DATE_G);
    if (!m) return '';
    const [y, mo, da] = m[0].split(/[-/.]/);
    return `${y}-${mo.padStart(2, '0')}-${da.padStart(2, '0')}`;
  };
  function shift(date, n, unit) {
    const d = new Date(date + 'T00:00:00');
    if (unit === 'd') d.setDate(d.getDate() + n);
    else if (unit === 'y') d.setFullYear(d.getFullYear() + n);
    else d.setMonth(d.getMonth() + n);
    const p = x => String(x).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }
  // 一端：「ARPI-6m」「ADT」「2026-09-30」「」 → { anchor, n, unit } | { date } | null
  function parseEnd(t) {
    t = (t || '').trim();
    if (!t) return null;
    const d = normDate(t);
    if (d && /^\s*(19|20)\d{2}/.test(t)) return { date: d };
    const m = t.match(/^([A-Za-z一-鿿]+)\s*(?:([+-])\s*(\d+)\s*([dmy月天年])?)?$/);
    if (!m) return null;
    const unit = { 月: 'm', 天: 'd', 年: 'y' }[m[4]] || m[4] || 'm';
    return { anchor: m[1].toUpperCase(), n: m[2] ? (m[2] === '-' ? -1 : 1) * Number(m[3]) : 0, unit };
  }
  function parseRange(t) {
    t = (t || '').trim();
    if (!t || /^(全部|all|有就抓)$/i.test(t)) return null;
    const [a, b] = t.split(/[~～]/);
    return { from: parseEnd(a), to: parseEnd(b) };
  }
  function parseRules(text) {
    return String(text || '').split('\n').map(l => l.trim()).filter(l => l && !/^#/.test(l)).map(l => {
      const f = l.split('|').map(x => x.trim());
      const where = split(f[1]);
      return {
        type: f[0] || '文件',
        cats: where.filter(w => /^類別[:：]/.test(w)).map(w => w.replace(/^類別[:：]/, '')),
        // 「內文:bone scan/WBBS」＝從門診、病摘的內文裡找提到這些字的句子（報告不在病歷系統時，醫師常把結果寫進紀錄）
        textWords: where.filter(w => /^內文[:：]/.test(w)).flatMap(w => w.replace(/^內文[:：]/, '').split('/')).map(x => x.trim()).filter(Boolean),
        depts: where.filter(w => /^科別[:：]/.test(w)).map(w => w.replace(/^科別[:：]/, '')),
        words: where.filter(w => !/^(類別|內文|科別)[:：]/.test(w)),
        range: parseRange(f[2]),
        filter: split(f[3]),
        must: split(f[4])
      };
    });
  }

  // 英數字的關鍵字要整個字相符（避免 CT 配到 ACT、PD 配到 PDF），中文直接找。
  // 全大寫的短縮寫（CT、MRI、PET、PD、RT）要大小寫相符、後面不接數字，避免 cT4N1M0 被當成 CT。
  function wordRe(words) {
    if (!words.length) return null;
    const esc = w => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s*');
    const abbr = w => /^[A-Z]{2,5}$/.test(w);
    const ci = words.filter(w => !abbr(w)), cs = words.filter(abbr);
    const res = [];
    if (ci.length) res.push(new RegExp(ci.map(w => /^[\x00-\x7f]+$/.test(w) ? `(?<![A-Za-z])${esc(w)}${/\s/.test(w) ? '' : '(?![A-Za-z])'}` : esc(w)).join('|'), 'i'));   // 多字詞（bone met）後面可接字：bone meta、bone mets
    if (cs.length) res.push(new RegExp(cs.map(w => `(?<![A-Za-z])${w}(?![A-Za-z0-9])`).join('|')));
    return {
      test: s => res.some(r => r.test(s)),
      match: s => { for (const r of res) { const m = String(s).match(r); if (m) return m[0]; } return ''; }
    };
  }

  // 從用藥推估 ADT／ARPI 開始日（抓到範圍內最早出現的日期）
  function detectAnchors(meds, docs) {
    const out = {};
    const first = re => {
      let best = '';
      const take = d => { if (d && (!best || d < best)) best = d; };
      for (const m of meds || []) if (re.test(m.name || '')) take(normDate(m.date));
      // 沒有用藥彙整時，從每筆就診的「■ 藥品資料」表找
      for (const x of docs || []) {
        const tbl = (String(x.text).split('■ 藥品資料')[1] || '').split('\n■ ')[0];
        if (tbl && re.test(tbl)) take(x.date);
      }
      return best;
    };
    const a = first(ARPI_RE), d = first(ADT_RE);
    if (a) out.ARPI = a;
    if (d) out.ADT = d;
    return out;
  }

  // sections（{title, body:[行]}）→ 可配對的單元：整筆就診、明細按鈕、區塊
  function units(sections) {
    const out = [];
    for (const sec of sections) {
      const title = String(sec.title || '');
      if (/^(基本資料|用藥彙整|擷取紀錄|彙總|附錄)/.test(title) || !Array.isArray(sec.body)) continue;
      const [main, sub] = title.split(' › ');
      const visit = main.replace(/^就診\d+：/, '');
      const date = normDate(visit);
      const cat = (visit.match(/門診|住院|急診|手術/) || [''])[0];
      const lines = sec.body.filter(l => !/^（(另有 \d+ 處|內容與先前|點「)/.test(l));
      const text = lines.join('\n').trim();
      if (!text) continue;
      const blocks = [];
      let cur = null;
      for (const l of lines) {
        if (/^■ /.test(l)) { cur = { head: l.slice(2).trim(), lines: [l] }; blocks.push(cur); }
        else if (cur) cur.lines.push(l);
      }
      out.push({ title, visit, sub: sub || '', date, cat, text, blocks });
    }
    return out;
  }

  function inRange(date, range, anchors) {
    if (!range || !date) return { ok: true };
    const end = e => {
      if (!e) return { v: '' };
      if (e.date) return { v: e.date };
      const a = anchors[e.anchor];
      if (!a) return { v: '', missing: e.anchor };
      return { v: e.n ? shift(a, e.n, e.unit) : a };
    };
    const f = end(range.from), t = end(range.to);
    const missing = [f.missing, t.missing].filter(Boolean);
    if (f.v && date < f.v) return { ok: false };
    if (t.v && date > t.v) return { ok: false };
    return { ok: true, missing };
  }

  // 去掉姓名、身分證號（只留病歷號）
  function scrub(text, name) {
    let t = String(text || '')
      .split('\n').filter(l => !/^\s*(姓名|身分證號|身份證號|身分證字號|身份證字號)\s*[：:]/.test(l)).join('\n')
      .replace(/(?<![A-Za-z0-9])[A-Z][12]\d{8}(?!\d)/g, '[身分證號]');
    if (name && name.length >= 2) t = t.split(name).join('○○○');
    return t;
  }
  function nameOf(sections) {
    for (const s of sections) {
      if (!Array.isArray(s.body)) continue;
      for (const l of s.body) { const m = String(l).match(/^\s*姓名\s*[：:]\s*(\S{2,10})/); if (m) return m[1]; }
    }
    return '';
  }

  // 就診列「2026-10-07 門診 泌尿科四診 P 14 …」→ 科別（去掉幾診）：泌尿科
  function deptOf(visit) {
    const toks = String(visit || '').replace(DATE_G, '').trim().split(/\s+/);
    const i = toks.findIndex(x => /^(門診|住院|急診)$/.test(x));
    return (toks[i + 1] || '').replace(/[一二三四五六七八九十\d]+診$/, '');
  }
  const sameDept = (a, b) => (/泌尿/.test(a) && /泌尿/.test(b)) || a === b;

  // 基本資料：生日、性別、身高、體重、癌登分期
  function basicsOf(sections) {
    const sec = sections.find(s => /^基本資料/.test(String(s.title || '')) && Array.isArray(s.body));
    const b = { birth: '', sex: '', height: '', weight: '', stage: '', allergy: '', dnr: '', major: '', death: '' };
    if (!sec) return b;
    const val = re => { for (const l of sec.body) { const m = String(l).match(re); if (m) return m[1].trim(); } return ''; };
    b.birth = val(/^\s*生日\s*[：:]\s*(.+)$/);
    b.sex = val(/^\s*性別\s*[：:]\s*(.+)$/);
    b.height = val(/^\s*身高[^：:]*[：:]\s*(.+)$/);
    b.weight = val(/^\s*體重[^：:]*[：:]\s*(.+)$/);
    // 「■ 癌症期別」表格
    let inSt = false, head = null; const st = [];
    for (const l of sec.body) {
      if (/^■ /.test(l)) { inSt = /癌症期別|癌登/.test(l); head = null; continue; }
      if (!inSt || !/^\|/.test(l)) continue;
      const cells = l.replace(/^\||\|$/g, '').split('|').map(x => x.trim());
      if (/^-+$/.test(cells[0] || '')) continue;
      if (!head) { head = cells; continue; }
      const g = k => { const i = head.findIndex(h => h.includes(k)); return i >= 0 ? cells[i] || '' : ''; };
      st.push([g('癌症'), g('分期'), g('內容'), g('日期') ? `（${g('日期')}）` : ''].filter(Boolean).join(' '));
    }
    b.stage = st.join('\n');
    // 過敏史、DNR／預立醫療、重大傷病、死亡/病危註記：取欄位本身與後面接著的說明行（到下一個欄位或標題為止）
    const FIELD = /^[^・|■\s][^：:]{0,14}[：:]/;
    const block = re => {
      const out = [];
      for (let i = 0; i < sec.body.length; i++) {
        const l = String(sec.body[i]).trim(); if (!re.test(l)) continue;
        const v = l.replace(/^[^：:]*[：:]\s*/, '').trim(); if (v) out.push((/^DNR|^預立/.test(l) ? l.split(/[：:]/)[0] + ' ' : '') + v);
        for (let j = i + 1; j < sec.body.length; j++) { const n = String(sec.body[j]).trim(); if (!n) continue; if (/^■|^【/.test(n) || FIELD.test(n) || /^[☐☑]$/.test(n)) break; out.push(n.replace(/^・/, '')); }
      }
      return out.filter(x => !/登錄日期/.test(x)).join('；');
    };
    b.allergy = block(/^過敏史\s*[：:]/);
    b.dnr = block(/^(DNR同意書|DNR意願書|預立醫療決定)\s*[：:]/);
    b.major = block(/^重大傷病\s*[：:]/);
    b.death = block(/^死亡\/?病危註記\s*[：:]/);
    return b;
  }

  // 門診 copy-forward：只留和上一次同科門診不同的行；沿用上次句子再補充的只留補充部分
  // 欄位名：行首「名稱：」，名稱是中文或 history／problem／diagnosis 等英文欄位；「2.xxx:」「DM:」這種小項不算新欄位
  function fieldName(t) {
    if (/^\d+[.、]/.test(t)) return '';
    const m = t.match(/^([^・|：:]{2,30})[：:]/);
    return m && (/[\u4e00-\u9fff]/.test(m[1]) || /history|problem|diagnos|PMH/i.test(m[1])) ? m[1].trim() : '';
  }
  // 不做去重、每次都完整保留的欄位：各種診斷、過去病史、Problem list
  const PROTECT_FIELD = /診斷|臆斷|過去病史|Problem|PMH|Past (medical )?history/i;
  function protectFlags(lines) {
    let f = '';
    return lines.map(l => { const t = l.trim(); if (/^■/.test(t)) { f = ''; return false; } const n = fieldName(t); if (n) f = n; return !!f && PROTECT_FIELD.test(f); });
  }
  function diffText(cur, prev, protect = false) {
    const pl = prev.split('\n').map(l => l.trim().replace(/\s+/g, ' ')).filter(Boolean);
    const ps = new Set(pl);
    const out = []; let same = 0;
    const cl = cur.split('\n'), pf = protect ? protectFlags(cl) : [];
    for (let li = 0; li < cl.length; li++) {
      const l = cl[li];
      const k = l.trim().replace(/\s+/g, ' ');
      if (!k) continue;
      if (/^■/.test(k) || /^\|/.test(k) || /^（本次處方/.test(k) || pf[li]) { out.push(l); continue; }   // 標題、表格（處方等）、受保護欄位不去重
      if (ps.has(k)) { same++; continue; }
      let pre = 0;
      for (const p of pl) { let i = 0; const m = Math.min(p.length, k.length); while (i < m && p[i] === k[i]) i++; if (i >= 40 && i >= p.length * 0.6 && i > pre) pre = i; }
      if (pre) { const add = k.slice(pre).replace(/^[^\s,.;，。；(（]*/, '').trim(); same++; if (add) out.push('…' + add); continue; }
      out.push(l);
    }
    return { text: out.join('\n'), same, empty: !out.some(l => !/^■/.test(l.trim())) };
  }

  // 住院只挑重點：出院病摘（診斷、治療經過、出院指示…）、手術病摘、出院帶藥、病理；
  // 入院病摘只留主訴與診斷，會診只留主旨、診斷與建議；病史、身體檢查、系統回顧等照抄的欄位、醫囑／護理／病程等明細不收
  const IPD_KEEP = /出院病摘|手術|出院帶藥|病理|放射|檢查報告/;
  const IPD_PART = [[/入院病摘/, /主訴|診斷|臆斷|過去病史|Problem|PMH|Past/i], [/會診/, /^(主旨|會診診斷|會診建議)/]];
  const IPD_DROP_FIELD = /病史|體檢|身體檢查|理學檢查|系統回顧|Travel|旅遊|接觸史|Contact|職業|家族|群聚|Cluster|Occupation|過敏|生命徵象|ECOG|Review of system|Physical|麻醉|劃刀|手術(開始|結束)時間|傷口分類|抗生素使用|手術醫師|衛教/i;
  function briefIpd(text) {
    const out = []; let mode = 'keep', field = '', head = true;
    for (const l of String(text).split('\n')) {
      const t = l.trim();
      if (/^■/.test(t)) {
        head = false; field = '';
        if (/^■■/.test(t)) { mode = 'drop'; continue; }
        const part = IPD_PART.find(([re]) => re.test(t));
        mode = part ? part[1] : IPD_KEEP.test(t) ? 'keep' : 'drop';
        if (mode !== 'drop') out.push(l);
        continue;
      }
      if (head) { out.push(l); continue; }
      if (mode === 'drop') continue;
      const fn = fieldName(t);
      if (fn) field = fn;
      if (mode instanceof RegExp) { if (field && mode.test(field)) out.push(l); continue; }
      if (field && IPD_DROP_FIELD.test(field) && !PROTECT_FIELD.test(field)) continue;   // 過去病史、各種診斷一定留
      out.push(l);
    }
    // 只剩標題的區塊拿掉
    return out.filter((l, i) => !(/^■/.test(l.trim()) && (i === out.length - 1 || /^■/.test(out[i + 1].trim())))).join('\n');
  }

  function dropMedTable(text) {
    const out = []; let skip = false, n = 0;
    for (const l of String(text).split('\n')) {
      const t = l.trim();
      if (/^■/.test(t)) { if (/^■ 藥品資料/.test(t)) { skip = true; out.push('■ 藥品資料'); continue; } if (skip) out.push(`（本次處方 ${n} 項，見「用藥」工作表）`); skip = false; n = 0; }
      if (skip) { if (/^\|/.test(t) && !/^\| ?(藥品名|---|理由)/.test(t)) n++; continue; }
      out.push(l);
    }
    if (skip) out.push(`（本次處方 ${n} 項，見「用藥」工作表）`);
    return out.join('\n');
  }
  // 用藥時間軸：同一種藥（藥名＋途徑）依日期合成一段；劑量或頻次改變、或中斷超過 92 天就另起一段
  function medTimeline(meds) {
    const norm = x => String(x || '').replace(/\s+/g, ' ').trim();
    const list = (meds || []).map(m => ({ ...m, d: normDate(m.date), name: norm(m.name), dose: norm(m.dose), freq: norm(m.freq), route: norm(m.route), days: parseInt(m.days, 10) || 0 }))
      .filter(m => m.d && m.name).sort((a, b) => a.name.localeCompare(b.name) || (a.d < b.d ? -1 : a.d > b.d ? 1 : 0));
    const segs = [];
    let cur = null;
    for (const m of list) {
      const endOf = c => shift(c.last, c.lastDays || 0, 'd');
      if (cur && cur.name === m.name && cur.route === m.route && cur.dose === m.dose && cur.freq === m.freq && m.d <= shift(endOf(cur), 92, 'd')) {
        if (m.d !== cur.last) { cur.n++; cur.days += m.days; } else cur.days = Math.max(cur.days, cur.days - cur.lastDays + m.days);
        cur.last = m.d; cur.lastDays = m.days; continue;
      }
      const prev = cur && cur.name === m.name && cur.route === m.route ? cur : null;
      cur = { name: m.name, dose: m.dose, freq: m.freq, route: m.route, start: m.d, last: m.d, lastDays: m.days, n: 1, days: m.days,
        change: prev ? (prev.dose !== m.dose || prev.freq !== m.freq ? `由 ${prev.dose} ${prev.freq} 改成` : `中斷後再開（上次到 ${endOf(prev)}）`) : '' };
      segs.push(cur);
    }
    return segs.map(c => ({ ...c, end: c.lastDays ? shift(c.last, c.lastDays, 'd') : c.last }));
  }

  // 擴充用藥分類（供「用藥」工作表篩選）
  const CHEMO_RE = /docetaxel|taxotere|cabazitaxel|jevtana|cisplatin|carboplatin|gemcitabine|mitomycin|epirubicin|doxorubicin|paclitaxel|methotrexate|vinblastine|valrubicin|thiotepa|\bBCG\b/i;
  const IO_RE = /pembrolizumab|keytruda|nivolumab|opdivo|avelumab|bavencio|atezolizumab|tecentriq|ipilimumab|durvalumab|tremelimumab|sunitinib|pazopanib|axitinib|cabozantinib|lenvatinib|tivozanib|belzutifan|sorafenib|temsirolimus|everolimus|bevacizumab|olaparib|talazoparib|enfortumab|erdafitinib|sacituzumab/i;
  const BONE_RE = /denosumab|xgeva|prolia|zoledronic|zometa/i;
  const BPH_RE = /tamsulosin|harnal|silodosin|urie|doxazosin|terazosin|alfuzosin|finasteride|proscar|dutasteride|avodart|mirabegron|betmiga|solifenacin|vesicare|tolterodine|oxybutynin|fesoterodine|bethanechol/i;
  const AC_RE = /aspirin|clopidogrel|plavix|ticagrelor|brilinta|prasugrel|cilostazol|warfarin|rivaroxaban|xarelto|apixaban|eliquis|edoxaban|lixiana|dabigatran|pradaxa/i;
  const STONE_RE = /potassium\s*citrate|urocit|allopurinol|febuxostat|hydrochlorothiazide/i;
  function medCategory(name) {
    if (ARPI_RE.test(name)) return 'ARPI';
    if (ADT_RE.test(name)) return 'ADT';
    if (CHEMO_RE.test(name)) return 'Chemo';
    if (IO_RE.test(name)) return 'IO/Targeted';
    if (BONE_RE.test(name)) return 'Bone';
    if (BPH_RE.test(name)) return 'BPH/OAB';
    if (AC_RE.test(name)) return 'Anticoagulant';
    if (STONE_RE.test(name)) return 'Stone/Metabolic';
    return '';
  }

  // 檢驗數值時間軸：從門診／急診／住院紀錄自動擷取泌尿科常用檢驗值（依群組分類，供使用者篩選輸出）
  const LAB_DEFS = [
    { item: 'PSA', grp: 'psa', re: /(?<![A-Za-z0-9])(?:t-?PSA|total\s+PSA|(?<!free\s+)PSA)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*([<>]?\s*\d+(?:\.\d+)?)/gi, ok: v => +v.replace(/[<>]/g, '') <= 50000 },
    { item: 'fPSA', grp: 'psa', re: /(?<![A-Za-z])(?:f-?PSA|free\s+PSA)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*([<>]?\s*\d+(?:\.\d+)?)/gi, ok: v => +v.replace(/[<>]/g, '') <= 5000 },
    { item: 'Testosterone', grp: 'psa', re: /(?<![A-Za-z])(?:Testosterone|Total\s*Testosterone)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*([<>]?\s*\d+(?:\.\d+)?)/gi, ok: v => +v.replace(/[<>]/g, '') <= 5000 },
    { item: 'Cr', grp: 'renal', re: /(?<![A-Za-z])(?:Creatinine|CREA|Cr)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 0.1 && +v <= 30 },
    { item: 'eGFR', grp: 'renal', re: /(?<![A-Za-z])e?GFR(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*([<>]?\s*\d+(?:\.\d+)?)/gi, ok: v => +v.replace(/[<>]/g, '') <= 300 },
    { item: 'Na', grp: 'renal', re: /(?<![A-Za-z])Na(?![A-Za-z])\s*[=:：|]\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 100 && +v <= 180 },
    { item: 'K', grp: 'renal', re: /(?<![A-Za-z])K(?![A-Za-z])\s*[=:：|]\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 1.5 && +v <= 10 },
    { item: 'Hb', grp: 'cbc', re: /(?<![A-Za-z])(?:Hemoglobin|Hgb|Hb)(?![A-Za-z0-9])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 2 && +v <= 25 },
    { item: 'WBC', grp: 'cbc', re: /(?<![A-Za-z])(?:WBC|Leukocyte)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?|\d+(?:,\d{3})+)/gi, ok: v => +v.replace(/,/g, '') > 0 && +v.replace(/,/g, '') <= 500000 },
    { item: 'ANC', grp: 'cbc', re: /(?<![A-Za-z])ANC(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?|\d+(?:,\d{3})+)/gi, ok: v => +v.replace(/,/g, '') > 0 && +v.replace(/,/g, '') <= 200000 },
    { item: 'PLT', grp: 'cbc', re: /(?<![A-Za-z])(?:PLT|Platelets?)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?[kK]?|\d+(?:,\d{3})+)/gi, ok: () => true },
    { item: 'ALP', grp: 'liver', re: /(?<![A-Za-z])(?:Alk-?P|ALP|Alkaline\s+phosphatase)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 10 && +v <= 10000 },
    { item: 'LDH', grp: 'liver', re: /(?<![A-Za-z])LDH(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 20 && +v <= 20000 },
    { item: 'Ca', grp: 'liver', re: /(?<![A-Za-z])(?:Calcium|Ca2?\+?)(?![A-Za-z])\s*[=:：|]\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 1 && +v <= 20 },
    { item: 'Albumin', grp: 'liver', re: /(?<![A-Za-z])(?:Albumin|Alb)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 0.5 && +v <= 8 },
    { item: 'AST', grp: 'liver', re: /(?<![A-Za-z])(?:AST|GOT)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 1 && +v <= 10000 },
    { item: 'ALT', grp: 'liver', re: /(?<![A-Za-z])(?:ALT|GPT)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 1 && +v <= 10000 },
    { item: 'T-Bil', grp: 'liver', re: /(?<![A-Za-z])(?:T-?Bil|Total\s+Bilirubin|Bilirubin)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?)/gi, ok: v => +v >= 0.1 && +v <= 60 },
    { item: 'HbA1c', grp: 'liver', re: /(?<![A-Za-z])(?:HbA1c|A1C)(?![A-Za-z])\s*(?:[=:：|]|\b(?:is|was)\b)?\s*(\d+(?:\.\d+)?%?)/gi, ok: v => { const n = parseFloat(v); return n >= 3 && n <= 25; } }
  ];
  function extractLabs(us, no) {
    const out = [], seen = new Set();
    const asc = [...(us || [])].filter(u => u.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    for (const u of asc) {
      const src = u.visit + (u.sub ? ' › ' + u.sub : '');
      for (const l of String(u.text || '').split('\n')) {
        const s = l.trim();
        if (!s || /^■/.test(s)) continue;
        for (const def of LAB_DEFS) {
          def.re.lastIndex = 0;
          let m;
          while ((m = def.re.exec(s)) !== null) {
            const after = s.slice(def.re.lastIndex);
            if (/^\s*(?:[/\-]|years?|yrs?|months?|mos?|weeks?|wks?|days?|次|年|月|週|日)\b/i.test(after)) continue;
            const val = String(m[1] || '').replace(/\s+/g, '');
            if (!val || !def.ok(val)) continue;
            const k = `${u.date}|${def.item}|${val}`;
            if (seen.has(k)) continue;
            seen.add(k);
            out.push({ no: no || '', date: u.date, item: def.item, grp: def.grp, val, src });
          }
        }
      }
    }
    return out;
  }
  function calcBmi(hStr, wStr) {
    const h = parseFloat(String(hStr || '')), w = parseFloat(String(wStr || ''));
    if (!(h > 50 && h < 250 && w > 10 && w < 300)) return '';
    return (w / Math.pow(h / 100, 2)).toFixed(1);
  }
  function psaSummary(labRows) {
    const psas = (labRows || []).filter(r => r.item === 'PSA').map(r => ({ d: r.date, v: r.val, n: parseFloat(r.val.replace(/[<>]/g, '')) })).filter(x => !isNaN(x.n));
    if (!psas.length) return '';
    const first = psas[0], last = psas[psas.length - 1];
    let nadir = psas[0];
    for (const x of psas) if (x.n < nadir.n) nadir = x;
    return `初 ${first.v} (${first.d})／最低 ${nadir.v} (${nadir.d})／近 ${last.v} (${last.d})`;
  }

  // 主程式：回傳 { rows:[{no,date,type,text,src,note}], anchors, notes:[], basics }
  function buildRows(sections, opts) {
    const rules = parseRules(opts.rules || DEFAULT_RULES);
    const us = units(sections);
    const given = opts.anchors || {};
    const auto = detectAnchors(opts.meds, us.filter(u => !u.sub).map(u => ({ date: u.date, text: u.text })));
    const anchors = { ...auto, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v).map(([k, v]) => [k.toUpperCase(), normDate(v)])) };
    const anchorSrc = Object.fromEntries(Object.keys(anchors).map(k => [k, given[k] || given[k.toLowerCase()] ? '輸入' : '自動推估（用藥最早出現日）']));
    // 用藥找不到：改找紀錄內文最早提到該藥的就診；再找不到（且規則確實有用到 ADT／ARPI 錨點時）：從最早的泌尿科門診算起
    const needsAnchor = k => rules.some(r => (r.range && ((r.range.from && r.range.from.anchor === k) || (r.range.to && r.range.to.anchor === k))) || (r.must || []).some(m => m.toUpperCase().startsWith(k)));
    const fallback = new Set();
    const asc = us.filter(u => !u.sub && u.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    for (const [k, re] of [['ADT', ADT_RE], ['ARPI', ARPI_RE]]) {
      if (anchors[k]) continue;
      const m = asc.find(u => re.test(u.text));
      if (m) { anchors[k] = m.date; anchorSrc[k] = '自動推估（紀錄內文最早提到）'; continue; }
      if (!needsAnchor(k)) continue;
      const uro = asc.find(u => u.cat === '門診' && /泌尿/.test(deptOf(u.visit))) || asc[0];
      if (uro) { anchors[k] = uro.date; anchorSrc[k] = `找不到，改從最早的${/泌尿/.test(deptOf(uro.visit)) ? '泌尿科門診' : '就診'}算起`; fallback.add(k); }
    }
    const name = opts.keepName ? '' : nameOf(sections);
    if (auto.ADT && auto.ARPI && auto.ADT > auto.ARPI && !(given.ADT || given.adt)) {
      // 用藥表上的 ADT 比 ARPI 晚（常是 ADT 在院外或其他系統開始）：改用紀錄內文最早提到 ADT／睪丸切除的日期
      const m = us.filter(u => !u.sub && u.date && ADT_TEXT_RE.test(u.text)).sort((a, b) => a.date < b.date ? -1 : 1)[0];
      if (m && m.date < auto.ADT) { anchors.ADT = m.date; anchorSrc.ADT = `自動推估（用藥表 ${auto.ADT} 晚於 ARPI，改用紀錄內文最早提到）`; }
    }
    const notes = [];
    if (anchors.ADT && anchors.ARPI && anchors.ARPI < anchors.ADT) notes.push(`⚠ ARPI（${anchors.ARPI}）早於 ADT（${anchors.ADT}）：自動推估可能有誤（例如 ADT 在院外開始或用了別的藥名），請確認後在批量框填入正確日期`);
    const usedVisit = new Set(), usedBlock = new Set();
    const rows = [];
    const missingAnchor = new Set();

    for (const r of rules) {
      const re = wordRe(r.words), fre = wordRe(r.filter);
      let cands = [];
      for (const u of us) {
        if (r.cats.length) {
          if (u.sub || !r.cats.includes(u.cat) || usedVisit.has(u.title)) continue;
          if (r.depts.length && !r.depts.some(d => deptOf(u.visit).includes(d))) continue;
          // 整筆就診＝這筆的畫面內容＋裡面點開的各明細（入院病摘完整版、醫囑、病程、護理…），一次住院／急診一份
          // 點了沒抓到內容的明細（只有失敗說明）不放進全文：失敗次數另列在說明表
          const subs = us.filter(x => x.sub && x.title.split(' › ')[0] === u.title && !/^\s*（(點「[^」]*」後沒有抓到新內容|「[^」]*」在前面的就診已連續)[^\n]*）\s*$/.test(x.text));
          const text = [u.text, ...subs.map(x => `■■ ${x.sub}\n${x.text}`)].join('\n');
          cands.push({ u, date: u.date, text, src: u.visit + (subs.length ? `（含 ${subs.map(x => x.sub).join('、')}）` : ''), key: u.title, whole: true });
          subs.forEach(x => usedVisit.add(x.title));
          continue;
        }
        if (!re) continue;
        if (u.sub && !usedVisit.has(u.title) && re.test(u.sub)) { cands.push({ u, date: u.date, text: u.text, src: `${u.visit} › ${u.sub}`, key: u.title }); continue; }
        // 就診科別相符（例如放射腫瘤部）→ 整筆
        const dept = u.visit.replace(DATE_G, '').split('◆')[0];
        if (!u.sub && re.test(dept) && !usedVisit.has(u.title)) { cands.push({ u, date: u.date, text: u.text, src: u.visit, key: u.title, whole: true }); continue; }
        u.blocks.forEach((b, i) => {
          const k = u.title + '#' + i;
          if (usedBlock.has(k) || !re.test(b.head)) return;
          cands.push({ u, date: normDate(b.head) || u.date, text: b.lines.join('\n'), src: `${u.visit}${u.sub ? ' › ' + u.sub : ''} › ${b.head.slice(0, 40)}`, key: k });
        });
      }
      // 內文引述：每筆就診把提到關鍵字的句子收成一份；同一句在後面就診被複製貼上的不重複收（保留最早那次）
      const tre = wordRe(r.textWords);
      if (tre) {
        const seen = new Set(), seenList = [];
        for (const c of cands) for (const l of c.text.split('\n')) seen.add(l.trim().replace(/\s+/g, ' '));   // 已經整段收進來的，不再引述
        const asc = [...us].sort((a, b) => (a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0);
        for (const u of asc) {
          const hits = [];
          for (const l of u.text.split('\n')) {
            const s = l.trim();
            if (!s || s[0] === '|' || /^■ /.test(s) || !tre.test(s)) continue;
            if (/XENETIX|Ultravis|Dotarem|Omnipaque|Gadovist|Iopamiro|顯影劑|cc ?\/ ?kg|mL\/kg/i.test(s)) continue;   // 顯影劑劑量提醒
            if (/^[A-Z]\d{2}[0-9A-Z.]{0,5}：/.test(s)) continue;   // 診斷碼清單（M84422A：病理性骨折…）不是報告
            if (!tre.test(s.replace(/病理性/g, ''))) continue;
            // 只有「檢查名＋日期」沒有結果的句子（・CT: 110-3、Bone scan 2023/1/5:）不收
            if (s.replace(/^[^：:]{1,12}[：:]\s*/, '').replace(/[・•]/g, '').replace(new RegExp(tre.source, 'gi'), '').replace(/\b(and|or|on|at|for|f\/u|today|done|specimen)\b|今日|今天|安排|預約|[\d\s/.\-:：,，()（）#~→>]+/gi, '').length < 4) continue;
            const k = s.replace(/\s+/g, ' ');
            const k2 = k.length > 120 ? '#' + k.replace(/\d+/g, '#') : '';   // 長段評估只差數字（放療進度、PSA）→ 視為同一段複製貼上
            if (seen.has(k) || (k2 && seen.has(k2))) continue;
            // 前一次寫過、這次只在後面多加幾句（醫師沿用上次計畫再補充）：只收新加的部分，新加的部分沒提到關鍵字就不收
            let prev = '';
            for (const p of seenList) { let i = 0; const m = Math.min(p.length, k.length); while (i < m && p[i] === k[i]) i++; if (i >= 40 && i >= p.length * 0.6 && i > prev.length) prev = k.slice(0, i); }
            seen.add(k); if (k2) seen.add(k2); seenList.push(k);
            if (prev) { const add = k.slice(prev.length).replace(/^[^\s,.;，。；(（]*/, '').trim(); if (!add || !tre.test(add)) continue; hits.push('…' + add); continue; }
            hits.push(s);
          }
          if (hits.length) cands.push({ u, date: u.date, text: hits.join('\n'), src: `${u.visit}${u.sub ? ' › ' + u.sub : ''}（內文引述）`, key: u.title + '#text#' + r.type, quote: true });
        }
      }
      // 時間範圍
      cands = cands.filter(c => { const x = inRange(c.date, r.range, anchors); (x.missing || []).forEach(m => missingAnchor.add(m)); return x.ok; });
      // 必抓
      const must = new Map();
      const byDate = [...cands].filter(c => c.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
      for (const m of r.must) {
        if (/最後/.test(m) && byDate.length) { const c = byDate[byDate.length - 1]; must.set(c, must.has(c) ? must.get(c) + '、最後一次' : '最後一次'); }
        const am = m.match(/^([A-Za-z]+)\s*前後/);
        if (am) {
          const a = anchors[am[1].toUpperCase()];
          if (!a || fallback.has(am[1].toUpperCase())) { missingAnchor.add(am[1].toUpperCase()); continue; }
          const before = byDate.filter(c => c.date <= a).pop(), after = byDate.find(c => c.date > a);
          if (before) must.set(before, must.has(before) ? must.get(before) + '、' + am[1] + ' 開始前' : am[1] + ' 開始前（' + a + '）');
          if (after) must.set(after, must.has(after) ? must.get(after) + '、' + am[1] + ' 開始後' : am[1] + ' 開始後（' + a + '）');
        }
      }
      let kept = 0, dropped = 0, trimmed = 0;
      const keptC = [];
      for (const c of cands) {
        const hit = fre ? fre.match(c.text) : '';
        if (fre && !hit && !must.has(c)) { dropped++; continue; }
        if (c.whole) usedVisit.add(c.key); else usedBlock.add(c.key);
        c.hit = hit; keptC.push(c);
      }
      // 門診 copy-forward：依日期由舊到新，和上一份「同科」門診比，只留不同的行
      // 門診的處方表格不放全文，改看「用藥」工作表（同藥合成一段，看得出劑量變化與用藥期間）
      if (opts.opdMeds !== true) for (const c of keptC) if (c.u && c.u.cat === '門診' && /■ 藥品資料/.test(c.text)) c.text = dropMedTable(c.text);
      if (opts.briefIpd !== false && r.cats.includes('住院')) for (const c of keptC) c.text = briefIpd(c.text);
      if (opts.diffOpd !== false && r.cats.includes('住院')) {
        // 住院：同一份裡出院病摘常照抄入院病摘 → 重複的長行只留第一次；再和上一次住院比，沿用的病史省略
        // （各種診斷、過去病史、處方表格不去重，每份都完整保留）
        let prev = null;
        for (const c of [...keptC].sort((a, b) => (a.date || '') < (b.date || '') ? -1 : 1)) {
          const seen = new Set(); let selfSame = 0;
          const cl = c.text.split('\n'), pf = protectFlags(cl);
          const own = cl.filter((l, i) => { const k = l.trim().replace(/\s+/g, ' '); if (k.length < 20 || /^[■|]/.test(k) || pf[i]) return true; if (seen.has(k)) { selfSame++; return false; } seen.add(k); return true; }).join('\n');
          let out = own, note = selfSame ? [`同一份內重複的 ${selfSame} 行已省略`] : [];
          if (prev) { const df = diffText(own, prev.text, true); if (df.same) { out = df.text; note.push(`與上次住院 ${prev.date} 相同的 ${df.same} 行已省略（診斷、過去病史、處方完整保留）`); } }
          prev = { text: own, date: c.date };
          if (note.length) { c.text = out + `\n（${note.join('；')}）`; trimmed++; }
        }
      }
      if (opts.diffOpd !== false && r.cats.includes('門診')) {
        const lastBy = [];
        for (const c of [...keptC].sort((a, b) => (a.date || '') < (b.date || '') ? -1 : 1)) {
          const d = deptOf(c.u.visit), prev = lastBy.find(x => sameDept(x.d, d));
          const full = c.text;
          if (prev) {
            const df = diffText(full, prev.text);
            if (df.same) { c.text = (df.empty ? '（內容與上次同科門診相同）' : df.text) + `\n（與上次同科門診 ${prev.date} 相同的 ${df.same} 行已省略）`; trimmed++; }
            prev.text = full; prev.date = c.date;
          } else lastBy.push({ d, text: full, date: c.date });
        }
      }
      // 點進去沒有內容的就診（急診常見）：opts.dropEmpty 為 true 時直接略過，否則改放就診清單上的科別與診斷
      const emptyVisitRe = /^\s*（點入後畫面沒有出現新的明細內容[^\n]*）\s*$/;
      const imgRe = /骨掃描|bone|CT|MRI|PET|影像/i;
      for (const c of keptC) {
        if (c.whole && emptyVisitRe.test(c.text)) {
          if (opts.dropEmpty) { dropped++; continue; }
          const v = String(c.u.visit || ''), dx = (v.split('◆')[1] || '').trim(), dp = deptOf(v);
          c.text = `${c.u.cat || ''}${dp ? ' ' + dp : ''}${dx ? '，診斷：' + dx : ''}（EPR 這筆沒有可展開的病歷內容，只有就診清單這一行）`;
        }
        let near = '';
        if (anchors.ARPI && !fallback.has('ARPI') && imgRe.test(r.type) && c.date && Math.abs(new Date(c.date) - new Date(anchors.ARPI)) <= 92 * 864e5) near = '★ ARPI 開始前後 3 個月內';
        const note = [near, c.quote ? '內文引述（不是原始報告，日期為寫進紀錄的就診日）' : '', must.get(c) ? '必抓：' + must.get(c) : '', c.hit ? '關鍵字：' + c.hit : ''].filter(Boolean).join('；');
        rows.push({ no: opts.no || '', date: c.date, type: r.type, text: scrub(c.text, name), src: scrub(c.src, name), note });
        kept++;
      }
      notes.push(`${r.type}：${kept} 份${dropped ? `（另有 ${dropped} 份不含關鍵字，未收）` : ''}${trimmed ? `（其中 ${trimmed} 份只留和上次${r.cats.includes('住院') ? '住院' : '同科門診'}不同的內容）` : ''}`);
    }
    const fails = sections.flatMap(s => (Array.isArray(s.body) ? s.body : []).filter(l => /^（點「.+」後沒有抓到新內容/.test(l)).map(l => `${String(s.title).replace(/^就診\d+：/, '').slice(0, 30)}：${l}`));
    if (fails.length) notes.push(`⚠ 住院／急診明細按鈕有 ${fails.length} 次沒抓到內容（請把這段貼給開發者）：\n` + [...fails.filter(f => /按鈕程式：/.test(f)), ...fails.filter(f => !/按鈕程式：/.test(f))].slice(0, 3).join('\n') + '\n（也可以在病歷上點開一筆住院，按面板的「🩺 檢查明細按鈕」→「📋 複製」）');
    for (const a of missingAnchor) notes.push(`⚠ 沒有 ${a} 開始日（未輸入、用藥與紀錄都找不到）${fallback.has(a) ? '，時間範圍改從最早的泌尿科門診算起，「' + a + '前後」必抓略過' : '，以它計算的時間範圍改為不限'}`);
    rows.sort((a, b) => (a.date || '9') < (b.date || '9') ? -1 : (a.date || '9') > (b.date || '9') ? 1 : 0);
    const basics = basicsOf(sections);
    // 共病：最近一次門診的「Major Problems and History」、最近一次住院的「過去病史」（整段原文）
    const fieldBlock = (text, re) => {
      const ls = String(text).split('\n'), out = []; let on = false;
      for (const l of ls) { const t = l.trim(); if (/^■/.test(t)) { if (on) break; continue; } const n = fieldName(t); if (n) { if (on) break; on = re.test(n); } if (on) out.push(t); }
      return out.join('\n');
    };
    const desc = us.filter(u => !u.sub && u.date).sort((a, b) => a.date < b.date ? 1 : -1);
    for (const u of desc) { if (u.cat !== '門診') continue; const t = fieldBlock(u.text, /Major Problems|Problem list|PMH/i); if (t) { basics.problems = `${t}\n（${u.date} ${deptOf(u.visit)}）`; break; } }
    for (const u of desc) { if (u.cat !== '住院') continue; const t = fieldBlock(u.text, /過去病史|Past (medical )?history|PMH/i); if (t) { basics.pmh = `${t}\n（${u.date} ${deptOf(u.visit)}）`; break; } }
    if (basics.birth && !opts.keepName) { /* 生日保留（研究需要年齡）；姓名、身分證號已去除 */ }
    basics.bmi = calcBmi(basics.height, basics.weight);
    const vDates = us.filter(u => !u.sub && u.date).map(u => u.date).sort();
    basics.followUp = vDates.length ? `${vDates[0]} ~ ${vDates[vDates.length - 1]}` : '';
    const labRows = extractLabs(us, opts.no);
    basics.psaSummary = psaSummary(labRows);
    const medRows = medTimeline(opts.meds).map(m => ({ no: opts.no || '', ...m }));
    return { rows, anchors, anchorSrc, notes, basics, medRows, labRows };
  }

  // 病歷號清單：一行一位，可附 ADT／ARPI 開始日（「ADT=2021-10-01」或依序第一個日期＝ADT、第二個＝ARPI）
  function parsePatients(text) {
    const lines = String(text || '').split(/\n/).map(l => l.trim()).filter(Boolean);
    const hasDates = lines.some(l => DATE_G.test(l));
    if (!hasDates) return String(text || '').split(/[\s,，、]+/).map(x => x.trim()).filter(Boolean).map(no => ({ no, anchors: {} }));
    return lines.map(l => {
      const toks = l.split(/[\t,，;；]+|\s+/).filter(Boolean);
      const no = toks.shift();
      const anchors = {}, pos = [];
      for (const t of toks) {
        const m = t.match(/^([A-Za-z]+)\s*[=:：]\s*(.+)$/);
        if (m && normDate(m[2])) anchors[m[1].toUpperCase()] = normDate(m[2]);
        else if (normDate(t)) pos.push(normDate(t));
      }
      if (pos[0] && !anchors.ADT) anchors.ADT = pos[0];
      if (pos[1] && !anchors.ARPI) anchors.ARPI = pos[1];
      return { no, anchors };
    }).filter(p => p.no && !/^病歷號/.test(p.no));
  }

  // ---- 最小 xlsx（inline string），交給呼叫端的 zip 打包 ----
  const LIMIT = 32000; // Excel 單一儲存格上限 32767 字
  const xmlEsc = s => String(s == null ? '' : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const col = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  function sheetXml(table, widths) {
    const rows = table.map((r, ri) => `<row r="${ri + 1}">` + r.map((v, ci) => `<c r="${col(ci)}${ri + 1}" t="inlineStr"${ri === 0 ? ' s="1"' : ' s="2"'}><is><t xml:space="preserve">${xmlEsc(v)}</t></is></c>`).join('') + '</row>').join('');
    const cols = widths ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`;
  }
  // rows → 主表（長文切成多列，備註標「續 2/3」）
  function toTable(rows) {
    const out = [['病歷號', '日期', '文件類型', '全文', '來源', '備註']];
    for (const r of rows) {
      const parts = [];
      for (let i = 0; i < r.text.length || i === 0; i += LIMIT) parts.push(r.text.slice(i, i + LIMIT));
      parts.forEach((p, i) => out.push([r.no, r.date, r.type, p, r.src, [r.note, parts.length > 1 ? `續 ${i + 1}/${parts.length}` : ''].filter(Boolean).join('；')]));
    }
    return out;
  }
  function xlsxFiles(sheets) {
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
    const wbr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    const st = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="3"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    return [
      { name: '[Content_Types].xml', text: ct },
      { name: '_rels/.rels', text: rels },
      { name: 'xl/workbook.xml', text: wb },
      { name: 'xl/_rels/workbook.xml.rels', text: wbr },
      { name: 'xl/styles.xml', text: st },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s.table, s.widths) }))
    ];
  }
  const DEFAULT_EXPORT = {
    sheets: { docs: true, meds: true, basics: true, info: true, labs: true },
    basicCols: { stage: true, admin: true, comorb: true, bmi: true, followUp: true, psa: true },
    labGroups: { psa: true, renal: true, cbc: true, liver: true },
    onlyTaggedMeds: true
  };
  // 整份活頁簿：可依 cfg 調整要輸出的工作表、基本資料欄位與檢驗項目群組
  function workbook(rows, summaries, cfg) {
    const c = cfg || {};
    const sh = Object.assign({}, DEFAULT_EXPORT.sheets, c.sheets || {});
    const bc = Object.assign({}, DEFAULT_EXPORT.basicCols, c.basicCols || {});
    const lg = Object.assign({}, DEFAULT_EXPORT.labGroups, c.labGroups || {});
    const onlyTagged = c.onlyTaggedMeds !== undefined ? !!c.onlyTaggedMeds : DEFAULT_EXPORT.onlyTaggedMeds;

    const info = [['病歷號', 'ADT 開始', 'ARPI 開始', '日期來源', '各類文件份數與注意事項']];
    for (const s of summaries) info.push([s.no, s.anchors.ADT || '', s.anchors.ARPI || '', Object.entries(s.anchorSrc || {}).map(([k, v]) => `${k}：${v}`).join('；'), (s.notes || []).join('\n')]);

    const bDefs = [
      ['病歷號', 12, s => s.no],
      ['生日', 18, (s, b) => b.birth || ''],
      ['性別', 6, (s, b) => b.sex || ''],
      ['身高', 22, (s, b) => b.height || ''],
      ['體重', 22, (s, b) => b.weight || ''],
      ...(bc.stage ? [['癌登分期', 80, (s, b) => b.stage || '']] : []),
      ...(bc.admin ? [['過敏史', 40, (s, b) => b.allergy || ''], ['DNR／預立醫療', 40, (s, b) => b.dnr || ''], ['重大傷病', 30, (s, b) => b.major || ''], ['死亡/病危註記', 20, (s, b) => b.death || '']] : []),
      ...(bc.comorb ? [['Problem list（最近一次門診）', 80, (s, b) => b.problems || ''], ['過去病史（最近一次住院）', 80, (s, b) => b.pmh || '']] : []),
      ...(bc.bmi ? [['BMI', 8, (s, b) => b.bmi || '']] : []),
      ...(bc.followUp ? [['追蹤起迄', 24, (s, b) => b.followUp || '']] : []),
      ...(bc.psa ? [['PSA 趨勢（初／最低／近）', 48, (s, b) => b.psaSummary || ''], ['ADT 開始', 12, (s, b, a) => a.ADT || ''], ['ARPI 開始', 12, (s, b, a) => a.ARPI || '']] : [])
    ];
    const basic = [bDefs.map(d => d[0])];
    for (const s of summaries) {
      const b = s.basics || {}, a = s.anchors || {};
      basic.push(bDefs.map(d => d[2](s, b, a)));
    }

    const med = [['病歷號', '藥品', '每次量', '頻次', '途徑', '開始', '最後開立', '推估用到（最後開立＋天數）', '開立次數', '累計天數', '變化', '類別']];
    for (const s of summaries) for (const m of s.medRows || []) {
      const cat = medCategory(m.name);
      if (onlyTagged && !cat) continue;
      med.push([m.no || s.no, m.name, m.dose, m.freq, m.route, m.start, m.last, m.end, m.n, m.days || '', m.change, cat]);
    }

    const labs = [['病歷號', '日期', '項目', '數值', '來源']];
    for (const s of summaries) for (const l of s.labRows || []) {
      const g = l.grp || (LAB_DEFS.find(d => d.item === l.item) || {}).grp;
      if (!g || lg[g] !== false) labs.push([l.no || s.no, l.date, l.item, l.val, l.src]);
    }

    const out = [];
    if (sh.docs) out.push({ name: '文件', table: toTable(rows), widths: [12, 12, 16, 100, 40, 30] });
    if (sh.meds) out.push({ name: '用藥', table: med, widths: [12, 36, 10, 12, 8, 12, 12, 14, 8, 8, 28, 14] });
    if (sh.basics) out.push({ name: '基本資料', table: basic, widths: bDefs.map(d => d[1]) });
    if (sh.info) out.push({ name: '說明', table: info, widths: [12, 12, 12, 30, 80] });
    if (sh.labs) out.push({ name: '檢驗', table: labs, widths: [12, 12, 14, 12, 42] });
    if (!out.length) out.push({ name: '文件', table: toTable(rows), widths: [12, 12, 16, 100, 40, 30] });
    return xlsxFiles(out);
  }

  return { medTimeline, medCategory, extractLabs, calcBmi, psaSummary, briefIpd, DEFAULT_RULES, PRESETS, DEFAULT_EXPORT, OPD_WORDS, deptOf, diffText, basicsOf, parseRules, parseRange, buildRows, parsePatients, detectAnchors, scrub, workbook, toTable, xlsxFiles, normDate, shift };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EPR_RESEARCH;

/* 入院提醒（純函式，不改任何病人資料）：A+ 交班小幫手（aplus-ext/content.js）與病歷匯出的交班單（epr/handoff.js）共用。
   從交班單各欄、門診原文、排的手術找「入院要提醒的事」：
   - 抗凝／抗血小板藥：列出藥名，附 ACCP/CHEST 2022 的術前停藥天數，一律「請確認」（停不停由主治決定）
   - 血尿、腫瘤、癌症病人：最近一次影像是哪天、多久以前；沒看到影像就提示確認
   - 膀胱灌藥、化療／免疫治療、ADT 針劑：上次日期，入院是否順便做 course
   - 洗腎、心律調節器、DVT／IVC filter、尿液培養有菌
   回傳 [{k, need, msg}]：need＝true 是「請確認」（程式判斷不了），false 是程式從資料直接看到的。

   抗凝血藥停藥天數出處（科內 Notion 與本 repo 沒有自己的規定，改用公開指引）：
   Douketis JD, et al. Perioperative Management of Antithrombotic Therapy: An American College of Chest Physicians
   Clinical Practice Guideline. Chest 2022;162(5):e207-e243. PMID 35964704
   （AAFP 2023 摘要：https://www.aafp.org/pubs/afp/issues/2023/0800/practice-guidelines-perioperative-management-antithrombotic-medi.html）
   - Warfarin：術前停 5 天
   - Apixaban、Rivaroxaban、Edoxaban：高出血風險停 2 天（48 小時）、低／中出血風險停 1 天（eGFR ≥ 50）
   - Dabigatran：同上；eGFR < 50 時高出血風險停 4 天、低／中停 3 天
   - Clopidogrel：停 5 天；Ticagrelor：停 3–5 天；Prasugrel：停 7–10 天
   - Aspirin：建議多數病人續用；若要停，停 ≤ 7 天
   其他藥（Cilostazol、Dipyridamole、Ticlopidine…）指引沒有天數，只提示確認。
   影像「超過 6 個月」、療程「上次日期」只是顯示用的門檻，不是指引；判斷交給醫師。 */
var HOXR = (function () {
  'use strict';
  const pad = n => String(n).padStart(2, '0');
  const ymdS = s => s ? s.slice(0, 4) + '/' + md(s) : '';
  const ymd = d => d.getUTCFullYear() + '-' + pad(d.getUTCMonth() + 1) + '-' + pad(d.getUTCDate());
  const D = s => new Date(s + 'T00:00:00Z');
  const md = s => s ? (+s.slice(5, 7)) + '/' + (+s.slice(8, 10)) : '';
  const addDays = (s, n) => ymd(new Date(D(s).getTime() + n * 864e5));
  const months = (a, b) => Math.floor((D(b) - D(a)) / (30.44 * 864e5));
  const half = s => String(s || '').replace(/[\uff01-\uff5e]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xfee0)).replace(/\u3000/g, ' ');
  const today0 = () => ymd(new Date(Date.now() + 8 * 3600e3));

  // 一行裡的日期 → 'YYYY-MM-DD'；只有月/日時：past＝true（過去的紀錄）比今天晚就算去年，past＝false（排程）比今天晚一個月以上才算去年
  function dateIn(line, today, past) {
    const s = half(line);
    let m = s.match(/(?:^|[^\d])((?:19|20)\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?!\d)/);
    if (m) return ok(+m[1], +m[2], +m[3]);
    m = s.match(/(?:^|[^\d])(1\d{2})[\/\-.](\d{1,2})[\/\-.](\d{1,2})(?!\d)/);   // 民國年
    if (m) return ok(+m[1] + 1911, +m[2], +m[3]);
    m = s.match(/(?:^|[^\d])((?:19|20)\d{2})[\/\-.](\d{1,2})(?![\d\/\-.])/);     // 年-月（手術史常見）
    if (m) return ok(+m[1], +m[2], 1);
    m = s.match(/(?:^|[^\d\/.])(\d{1,2})\/(\d{1,2})(?![\d\/])/);
    if (m) {
      const t = today || today0();
      let y = +t.slice(0, 4);
      const c = ok(y, +m[1], +m[2]);
      if (!c) return '';
      if (past ? c > t : c > addDays(t, 31)) y--;
      return ok(y, +m[1], +m[2]);
    }
    return '';
    function ok(y, mo, d) { if (mo < 1 || mo > 12 || d < 1 || d > 31) return ''; return y + '-' + pad(mo) + '-' + pad(d); }
  }

  // notes：[{d, text, src, old}]（old＝半年以前的就診：只用來找影像與診斷，不用來判斷現在吃的藥、療程）→ 每一行 {l, d, how}：how＝'line'（行內有日期）、'carry'（沿用上一行開頭的日期）、'note'（用那次門診的日期）
  function linesOf(notes, today) {
    const out = [];
    (notes || []).forEach(n => {
      let carry = '';
      String(n.text || '').replace(/\r/g, '').split('\n').forEach(raw => {
        const l = raw.trim(); if (!l) return;
        const d = dateIn(l, today, true);
        if (d && /^\W{0,3}(\d{1,4}[\/\-.]\d{1,2}([\/\-.]\d{1,2})?)\b/.test(half(l))) carry = d;
        out.push({ l, d: d || carry || n.d || '', how: d ? 'line' : carry ? 'carry' : n.d ? 'note' : '', src: n.src || '', old: !!n.old });
      });
    });
    return out;
  }

  // ---- 抗凝／抗血小板 ----
  // stop：ACCP 2022 的術前停藥天數 [最少, 最多]；high/low：DOAC 依出血風險；null＝指引沒有天數
  const AC = [
    { re: /warfarin|coumadin|orfarin/i, name: 'Warfarin', stop: [5, 5] },
    { re: /apixaban|eliquis/i, name: 'Apixaban', doac: true },
    { re: /rivaroxaban|xarelto/i, name: 'Rivaroxaban', doac: true },
    { re: /edoxaban|lixiana/i, name: 'Edoxaban', doac: true },
    { re: /dabigatran|pradaxa/i, name: 'Dabigatran', doac: true, dabi: true },
    { re: /clopidogrel|plavix|clopirel/i, name: 'Clopidogrel', stop: [5, 5] },
    { re: /ticagrelor|brilinta/i, name: 'Ticagrelor', stop: [3, 5] },
    { re: /prasugrel|efient/i, name: 'Prasugrel', stop: [7, 10] },
    { re: /aspirin|bokey|\bASA\s*\d{2,3}\s*mg|asp\s*\d{2,3}\s*mg|cardiprin|astapin/i, name: 'Aspirin', asa: true },
    { re: /cilostazol|pletaal/i, name: 'Cilostazol' },
    { re: /dipyridamole|persantin|aggrenox/i, name: 'Dipyridamole' },
    { re: /ticlopidine|ticlid/i, name: 'Ticlopidine' },
    { re: /enoxaparin|clexane|heparin|fondaparinux|arixtra/i, name: '肝素類', inj: true }
  ];
  const NO_AC = /(無|沒有|denied?|denies|none|no|not on|without|\(-\))\s*(use\s*of\s*)?(anti-?coagul|anti-?platelet|抗凝|抗血小板)/i;
  function acItems(lines, admit, today) {
    const out = [], seen = {};
    AC.forEach(a => {
      const hit = lines.filter(x => !x.old && a.re.test(x.l));
      if (!hit.length || seen[a.name]) return;
      if (a.inj && hit.every(x => /flush|lock|heparin\s*cap|沖/i.test(x.l))) return;   // 管路沖洗用的 heparin 不算
      seen[a.name] = 1;
      let rule = '';
      const fut = admit && admit > (today || '');
      const last = n => md(addDays(admit, -(n + 1)));   // 停 n 天＝手術前 n 天起不吃，最後一劑在手術前 n+1 天
      if (a.stop) {
        const [lo, hi] = a.stop;
        rule = 'ACCP 2022：術前停 ' + (lo === hi ? lo : lo + '–' + hi) + ' 天' + (fut ? '（手術 ' + md(admit) + '：' + (lo === hi ? '最後一劑 ' + last(lo) : '停 ' + lo + ' 天最後一劑 ' + last(lo) + '、停 ' + hi + ' 天最後一劑 ' + last(hi)) + '）' : '');
      } else if (a.doac) rule = 'ACCP 2022：高出血風險術前停 2 天、低／中停 1 天' + (a.dabi ? '；eGFR < 50 改停 4 天／3 天' : '（eGFR ≥ 50）') + (fut ? '（手術 ' + md(admit) + '：高出血風險最後一劑 ' + last(2) + '）' : '');
      else if (a.asa) rule = 'ACCP 2022：多數病人建議續用；若要停，停 ≤ 7 天';
      else if (a.inj) rule = '確認是否為治療劑量與最後一劑時間';
      else rule = '指引沒有停藥天數';
      out.push({ k: 'ac', need: true, msg: '抗凝／抗血小板：' + a.name + '。' + rule + '，請確認是否停藥與停藥日期' });
    });
    if (!out.length) {
      const g = lines.find(x => !x.old && /anti-?coagul|anti-?platelet|抗凝|抗血小板|\bNOAC\b|\bDOAC\b/i.test(x.l) && !NO_AC.test(x.l));
      if (g) out.push({ k: 'ac', need: true, msg: '提到抗凝／抗血小板藥，但看不出是哪一種：確認抗凝血藥停藥' });
    }
    return out;
  }

  // ---- 影像 ----
  const PLAN_W = /f\/u|follow|追蹤|安排|預約|arrange|schedule|next|下次|pending|待|order|排/i;
  const IMG_CA = /(?:^|[^A-Za-z])(CT|CTU|CTA|MRI|mpMRI|PET|PSMA)(?![A-Za-z])|bone scan|WBBS|骨掃描|電腦斷層|核磁/;
  const IMG_HU = /(?:^|[^A-Za-z])(CT|CTU|MRI|IVP|IVU|RGP)(?![A-Za-z])|電腦斷層|核磁|腎臟?超音波|renal (sono|echo|US)|kidney (sono|echo)|abd(ominal)?\.? (sono|echo)|sonography/i;
  const IMG_NAME = l => (half(l).match(/CTU|CTA|CT|mpMRI|MRI|PSMA[- ]?PET|PET|bone scan|WBBS|IVP|IVU|RGP|骨掃描|電腦斷層|核磁|腎臟?超音波|renal (sono|echo|US)|kidney (sono|echo)|abd(ominal)?\.? (sono|echo)|sonography/i) || ['影像'])[0];
  const CA = /\bC6[1-8](\.\d+)?\b|\bPCa\b|\bBCa\b|\bUTUC\b|\bRCC\b|\bTCC\b|urothelial carcinoma|renal cell carcinoma|prostate (cancer|adenocarcinoma|ca\b)|adenocarcinoma of (the )?prostate|bladder (cancer|ca\b)|carcinoma|malignan|攝護腺癌|前列腺癌|膀胱癌|腎細胞癌|泌尿上皮癌|腎盂癌|輸尿管癌|腎臟癌/i;
  const TUMOR = /bladder (tumou?r|mass)|renal (tumou?r|mass)|kidney (tumou?r|mass)|ureteral (tumou?r|mass)|filling defect|腫瘤|腫塊/i;
  const NOT_CA = /(no|r\/o|rule out|exclude|without|negative for|benign|不是|排除)\s*(evidence of\s*)?(malignan|carcinoma|cancer|tumou?r)/i;
  const HU = /hematuria|haematuria|血尿|\bR31(\.\d+)?\b/i;
  const TUMOR_OP = /TURBT|TUR-?BT|TUR-?Bt|nephrectomy|nephroureterectomy|\bRNU\b|\bLNU\b|\bNU\b|cystectomy|RARP|prostatectomy|URS.{0,12}(bx|biopsy)|ureteroscopic biopsy|renal tumou?r|bladder tumou?r/i;

  function imgItems(lines, all, ops, admit, today) {
    const ca = lines.some(x => CA.test(x.l) && !NOT_CA.test(x.l));
    const hu = lines.some(x => HU.test(x.l));
    const tumor = TUMOR_OP.test(ops || '') || lines.some(x => TUMOR.test(x.l));
    if (!ca && !hu && !tumor) return [];
    const re = ca ? IMG_CA : (hu ? IMG_HU : IMG_CA), what = ca ? '癌症追蹤影像' : '術前影像（' + (hu && tumor ? '血尿、腫瘤' : hu ? '血尿' : '腫瘤') + '）';
    const plan = lines.filter(x => re.test(x.l) && PLAN_W.test(x.l) && !/s\/p|done|已做/i.test(x.l));
    const done = lines.filter(x => re.test(x.l) && x.d && x.d <= today && !plan.includes(x)).sort((a, b) => (a.d < b.d ? 1 : -1));
    const out = [];
    const last = done[0];
    if (last) {
      const mo = months(last.d, today);
      const when = last.how === 'note' ? md(last.d) + ' 門診記載 ' + IMG_NAME(last.l) : IMG_NAME(last.l) + ' ' + ymdS(last.d);
      const ago = mo < 1 ? '不到 1 個月前' : mo + ' 個月前';
      if (ca) out.push({ k: 'img', need: mo >= 3, msg: what + '：上次 ' + when + '（' + ago + '）' + (mo >= 3 ? '，入院是否順便安排追蹤影像（依疾病追蹤時程）？請確認' : '') });
      else out.push({ k: 'img', need: mo >= 6, msg: what + '：最近 ' + when + '（' + ago + '）' + (mo >= 6 ? '，超過半年，請確認是否要更新' : '') });
    } else out.push({ k: 'img', need: true, msg: what + '：資料裡沒看到 ' + (re === IMG_CA ? 'CT／MRI' + (ca ? '／骨掃描' : '') : 'CT／MRI／腎臟超音波') + ' 的日期，請確認' + (ca ? '上次追蹤影像' : '術前影像') });
    // 只取影像字眼附近那一小段，同樣的句子（交班單和門診原文各一份）只寫一次
    const snip = l => { if (l.length <= 60) return l; const m = re.exec(l), i = m ? Math.max(0, m.index - 20) : 0; return (i ? '…' : '') + l.slice(i, i + 60).trim() + (i + 60 < l.length ? '…' : ''); };
    const ps = [...new Set(plan.map(x => snip(x.l.replace(/^[・\s]*(診療計[劃畫][:：]\s*[・\s]*)?/, ''))))];
    if (ps.length) out.push({ k: 'img', need: false, msg: '門診寫過的影像安排：' + ps.slice(0, 2).join('；') });
    if (hu && ca && !done.some(x => IMG_HU.test(x.l))) out[0].msg += '（另有血尿）';
    return out;
  }

  // ---- 定期治療（入院是否順便做）----
  const COURSE = [
    { re: /\bBCG\b|tice|onco-?tice|mitomycin|\bMMC\b|epirubicin|膀胱灌|灌藥|intravesical|instillation|\bIVI\b|gemcitabine.{0,20}(intravesical|灌|bladder)/i, name: '膀胱灌藥' },
    { re: /chemo(therapy)?|化療|\bC\d{1,2}D\d{1,2}\b|\bcycle\s*\d|cisplatin|carboplatin|\bgemcitabine\b|\bGC\b|\bddMVAC\b|docetaxel|cabazitaxel|enfortumab|padcev|sacituzumab/i, name: '化療' },
    { re: /pembrolizumab|keytruda|nivolumab|opdivo|avelumab|bavencio|atezolizumab|tecentriq|durvalumab|imfinzi|免疫治療|immunotherapy/i, name: '免疫治療' },
    { re: /lutetium|pluvicto|radium|xofigo|zoledronic|zometa|denosumab|xgeva|prolia/i, name: '定期針劑（骨轉移／核醫）' },
    { re: /eligard|leupro|lupron|zoladex|goserelin|firmagon|degarelix|triptorelin|diphereline|\bLHRH\b|GnRH/i, name: 'ADT 針劑' }
  ];
  const NO_COURSE = /(無|沒有|no|none|denied?|拒絕|refused?|declined?|stop(ped)?|completed?|結束|停止)\s*(further\s*)?(chemo|化療|BCG|灌|immuno|免疫)/i;
  function courseItems(lines, today) {
    const out = [];
    COURSE.forEach(c => {
      const hit = lines.filter(x => !x.old && c.re.test(x.l) && !NO_COURSE.test(x.l));
      if (!hit.length) return;
      const past = hit.filter(x => x.d && x.d <= today && x.how === 'line').sort((a, b) => (a.d < b.d ? 1 : -1))[0];   // 日期要和藥名寫在同一行（上一行的抽血日期不算）
      const drug = (half((past || hit[0]).l).match(c.re) || [''])[0];
      out.push({ k: 'course', need: true, msg: c.name + (drug && drug.toLowerCase() !== c.name.toLowerCase() ? '（' + drug + '）' : '') + (past ? '：上次 ' + ymdS(past.d) : '') + '。入院期間是否順便做 course？請確認時程' });
    });
    return out;
  }

  // ---- 其他（和 cancer/CancerSheet.gs 的 CS_PLAN_RULES 同一類）----
  const OTHER = [
    [/ESRD|\bH\/D\b|hemodialysis|洗腎|血液透析|腹膜透析|\bCAPD\b/i, '洗腎：確認透析日，安排術前一天與術後透析'],
    [/pacemaker|\bPPM\b|\bAICD\b|心律調節器|節律器/i, '心律調節器／去顫器：術前請會診調整設定'],
    [/IVC filter|\bDVT\b|deep vein thrombosis|pulmonary embol|\bPE\b(?=\s*(hx|history|s\/p))/i, 'DVT／PE 病史：確認抗凝橋接與 IVC filter'],
    [/(U\/C|urine culture|尿液培養|尿培養)\s*[:：]?\s*(?!.*(no growth|negative|\(-\)|無菌|沒長|contaminat))[^。；\n]*(E\.?\s*coli|klebsiella|proteus|pseudomonas|enterococcus|staph|candida|\d+\s*(k|x?10)|>?\s*10\^?5|growth|colon(y|ies)|\+)/i, '尿液培養有菌：術前確認抗生素治療']
  ];
  function otherItems(text) {
    return OTHER.filter(([re]) => re.test(text)).map(([, msg]) => ({ k: 'other', need: true, msg }));
  }

  // input：{ notes:[{d, text, src}]（交班單各欄、門診原文、A+ 回覆…）, admit:'YYYY-MM-DD'（手術或入院日，可省略）, ops:'排的手術', today:'YYYY-MM-DD' }
  function remind(input) {
    input = input || {};
    const today = input.today || today0();
    const lines = linesOf(input.notes, today);
    const all = lines.map(x => x.l).join('\n');
    return [].concat(
      acItems(lines, input.admit || '', today),
      imgItems(lines, all, input.ops || '', input.admit || '', today),
      courseItems(lines, today),
      otherItems(lines.filter(x => !x.old).map(x => x.l).join('\n'))
    );
  }
  // 交班單一列（7 格）→ remind 的 input；admit＝第 1 格（手術日／病人）或 Treatment 欄最早一個今天以後的日期
  function fromCells(cells, today, extra) {
    today = today || today0();
    const c = (cells || []).map(x => String(x == null ? '' : x));
    let admit = '';
    const first = (c[0] || '').split('\n')[0];
    const d0 = /^\s*\d{1,2}\/\d{1,2}/.test(first) ? dateIn(first, today, false) : '';
    if (d0 && d0 >= addDays(today, -1)) admit = d0;
    if (!admit) (c[4] || '').split('\n').forEach(l => { const d = /^\s*\d{1,2}\/\d{1,2}/.test(l) ? dateIn(l, today, false) : ''; if (d && d >= today && (!admit || d < admit)) admit = d; });
    const notes = c.slice(1).map((t, i) => ({ text: t, src: i + 1 }));
    if (extra) notes.push({ text: extra, src: 'aplus' });
    return { notes, admit, ops: c[4] || '', today };
  }
  // ---- 術後常規（postop）----
  // 出處：科內 Notion「泌尿科病房守則」（奇美泌尿科，https://shengmin.notion.site/208297bd59bd80c19501d2bcf6820802 ，2026-12-18 讀取）。
  // 只放那頁有寫的術式和天數，沒寫的（例如 PCNL、radical nephrectomy）不加。
  // 另外加 Tim（總醫師）2026-12-18 口述的科內常規（訊息原文見 PR 說明），標「科內常規」：
  //   TURP、TUEP：POD1 停 irrigation、POD2 單沖、拔尿管；RARP：週二開刀 → 週五 cystography，週四開刀 → 下週一（其他開刀日沒說，只提醒確認）。
  // POD＝今天 − 手術日（手術當天 POD0）；術後 0～maxPod 天內才顯示。全部是「請確認」的建議，不改病人資料。
  const STONE = /\bURS\b|URS-?SM|URSL|RIRS|f-?URS|ureteroscop|輸尿管鏡|lithotripsy|碎石/i;
  // 科內常規（Tim 口述）：TURP、TUEP
  const BPH_TIM = (p, at) => p <= 1 ? 'POD1（' + at(1) + '）停 irrigation；POD2（' + at(2) + '）單沖、拔尿管〔科內常規〕' : 'POD2（' + at(2) + '）單沖、拔尿管〔科內常規〕';
  // 科內常規（Tim 口述）：RARP 週二開 → 週五 cystography（+3 天），週四開 → 下週一（+4 天）；其他天沒說
  const CYSTO = (p, at, op) => {
    const wd = D(op).getUTCDay(), n = wd === 2 ? 3 : wd === 4 ? 4 : 0;
    if (n) return p <= n ? 'Cystography：' + (wd === 2 ? '週二開刀 → 週五' : '週四開刀 → 下週一') + '（' + at(n) + '，POD' + n + '）做〔科內常規〕' : '';
    return p <= 7 ? 'Cystography：科內常規只講週二開（週五做）、週四開（下週一做），這台不是週二或週四開，請確認日期' : '';
  };
  const POSTOP = [
    { name: 'TURBT', re: /TUR-?\s?BT|TURBt|transurethral resection of (the )?bladder tumou?r|膀胱腫瘤刮除/i, max: 5, f: (p, at) => [
      p <= 1 && 'T0–T1：術後 24 小時內膀胱灌藥（住院用 epirubicin 或 mitomycin；BCG 出院後、沒有傷口才灌）',
      p <= 1 && 'POD1（' + at(1) + '）停 irrigation',
      '拔 Foley：OP 沒刮到 muscle → POD2（' + at(2) + '）可拔；有刮到 muscle → 至少放 5 天（POD5＝' + at(5) + '）'] },
    { name: 'TURP', re: /TUR-?\s?P\b|TURP|transurethral resection of (the )?prostate|攝護腺刮除/i, max: 3, f: (p, at) => [
      p < 2 && '術後兩天內不能下床（怕腹部用力又出血），POD2＝' + at(2),
      'Traction：尿清 → 水球鬆一半（看 OP note 水球共打多少，防 ischemia），order：Release Foley Traction',
      BPH_TIM(p, at)] },
    { name: 'TUEP', re: /TUEP|transurethral enucleation|經尿道攝護腺剜除/i, max: 3, f: (p, at) => [BPH_TIM(p, at)] },
    { name: 'RIRS', re: /RIRS|f-?URS|flexible (uretero|URS)|軟式輸尿管鏡/i, max: 3, f: () => [
      '小心 urosepsis（腎內壓高，shock 可以很快發生）：有任何 septic 徵兆就 follow data、升階抗生素（Fortum、Tazocin…）'] },
    { name: 'URS', re: /\bURS\b|URS-?SM|URSL|semi-?rigid|ureteroscop|輸尿管鏡/i, not: /RIRS|f-?URS|flexible|軟式/i, max: 3, f: (p, at) => [
      '拔 Foley：POD1（' + at(1) + '）起，尿透光、淡淡血色、術後沒發燒就可拔；衛教避免劇烈動作、腹部用力'] },
    { name: 'TRUS 切片', re: /TRUS.{0,3}(bx|biopsy)|prostat\w* biopsy|MR ?FUSION|fusion biopsy|攝護腺切片/i, max: 3, f: () => ['小心血便'] },
    { name: 'NU', re: /nephroureterectomy|\b(R|L|RA|LA)?NU\b|pyelonephrectomy|ureterectomy|腎輸尿管切除|輸尿管切除/i, max: 10, f: (p, at) => [
      'CWV < 50 mL/day 才拔；Foley 通常 POD5–7（' + at(5) + '–' + at(7) + '）拔',
      'CWV 變多：引流液驗 creatinine，比 plasma 高很多要想到漏尿，趕快 call；Foley 拔了才變多可放回 Foley'] },
    { name: 'Partial nephrectomy', re: /partial nephrectomy|\bRAPN\b|\bLPN\b|\bPN\b|腎部分切除/i, max: 5, f: () => ['下床後通常就可以拔 Foley'] },
    { name: 'Adrenalectomy', re: /adrenalectomy|adrenal|腎上腺/i, max: 14, f: () => [
      '下床後通常就可以拔 Foley',
      '小心 adrenal insufficiency：降血壓藥都停掉；出院帶 prednisolone、衛教量血壓'] },
    { name: 'Radical prostatectomy', re: /prostatectomy|\bRARP\b|\bLRP\b|\bRRP\b|攝護腺根除/i, max: 21, f: (p, at, op) => [
      '拔 Foley 後餘尿 300–400 mL（怕吻合處脹裂）或喊尿脹尿不出：要 re-on Foley 找學長用 guidewire 放，不要自己放',
      CYSTO(p, at, op)] },
    { name: 'Neobladder／尿道重建', re: /neobladder|urethroplasty|urethra(l)? reconstruction|新膀胱|尿道重建/i, max: 21, f: () => [
      '尿脹尿不出、腸黏液阻塞等 complaint：call 學長，不要自己處理'] }
  ];
  // ops：[{d:'YYYY-MM-DD', name}]；回傳 [{k:'postop', need:true, msg}]
  function postop(input) {
    input = input || {};
    const today = input.today || today0(), out = [], seen = {};
    let dj = false;
    (input.ops || []).forEach(o => {
      if (!o || !o.d || !o.name) return;
      const pod = Math.round((D(today) - D(o.d)) / 864e5);
      const name = half(o.name);
      POSTOP.forEach(r => {
        if (pod < 0 || pod > r.max || !r.re.test(name) || (r.not && r.not.test(name)) || seen[r.name]) return;
        if (r.name === 'URS' && seen.RIRS) return;
        seen[r.name] = 1;
        const at = n => md(addDays(o.d, n));
        r.f(pod, at, o.d).filter(Boolean).forEach(t => out.push({ k: 'postop', need: true, msg: r.name + '（' + md(o.d) + '，今天 POD' + pod + '）：' + t }));
      });
      if (pod >= 0 && pod <= 14 && (STONE.test(name) || /\bD-?J\b|double[- ]?J/i.test(name))) dj = true;
    });
    if (dj) out.push({ k: 'postop', need: true, msg: 'Double J：若有放，給說明書並提醒回門診拔（DJ 至少放一週以上）；Foley 上有黑絲線常是綁著 DJ，不要直接拔' });
    return out;
  }
  // 交班單 Treatment 欄（第 5 格）「M/D 術式」→ [{d, name}]（今天以後的排程也列，postop 會略過）
  function opsOfCells(cells, today) {
    today = today || today0();
    const out = [];
    String((cells || [])[4] || '').split('\n').forEach(l => {
      const m = half(l).match(/^\s*(?:(?:19|20)\d{2}[\/\-.])?\d{1,2}\/\d{1,2}\s+(.+)$/);
      if (!m) return;
      const d = dateIn(l, today, false);
      if (d) out.push({ d, name: m[1].trim() });
    });
    return out;
  }

  // 顯示／寫進 Plan 用的一行
  const line = r => (r.need ? '☐ ' : '• ') + r.msg;

  return { remind, fromCells, line, dateIn, linesOf, AC, postop, opsOfCells, POSTOP };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = HOXR;

// 新病人（預住院）交班單：從最近幾次門診與過去住院整理出「程式能確定」的欄位（姓名年齡性別、病歷號、
// 最近兩次抽血、攝護腺體積、過去手術），再接上交班單 prompt 與精簡後的原始病歷，給院內 A+我要問 補診斷與 Plan。
// 純函式、不碰頁面，可在 node 測試：node test/epr-handoff-test.js
const EPR_HANDOFF = (() => {
  // 預設 prompt（使用者提供的交班單規則；範例姓名、病歷號一律用假資料）
  const DEFAULT_PROMPT = [
    '你是一名泌尿外科臨床住院醫師。請將輸入的病患病歷、檢驗報告與醫囑文字，整理成極簡短、緊湊、能直接複製貼入交班單的純文字格式。',
    '【格式與排版規範】',
    '1. 固定行序（嚴禁輸出多餘空行或無效說明字句）：',
    '- 第 1 行：[床號]（如 5008C、5020A）',
    '- 第 2 行：[姓名][年齡][性別 (M/F)]（如 王小明44M）',
    '- 第 3 行：[病歷號]',
    '- 第 4 行：[主要 Underlying Diseases]（若有洗腎 ESRD，必須強制註明洗腎週期：ESRD under HD (W135) 或 (W246)）',
    '- 第 5 行：# [主診斷], [病人目前主要 Problem]',
    '  * 嚴禁在此處重複列出「這次住院接受的手術」；歷史手術可留病史，但本次手術僅能出現在下方手術時間線。',
    '  * 【攝護腺問題特別規定】：若主診斷為攝護腺相關問題（如 BPH、PCa、Urinary retention、Prostatitis、PSA elevation、排尿障礙等），必須檢索整篇病歷最近一次的影像報告（TRUS echo、MRI、CT、超音波等），在診斷後方加註攝護腺體積（格式：TPV=XXcc 或 Vol=XXml）。若無影像記載則不加。',
    '- 後續行：依序緊湊列出【管路/引流量】、【本次手術時間線】、【抗生素 (含天數)】、【抽血/檢驗/培養】、【Plan 行動決策】。',
    '2. 抽血與檢驗深度檢索規範（極重要）：',
    '- 強制回溯最近兩次：請搜尋整篇文字（含急診、門診、入院當日與各分頁報告），務必找出「最近兩次」有抽血紀錄的日期進行對比。',
    '- 別名廣泛比對：W＝WBC, White Blood Count, Leukocyte, 白血球；Hb＝Hgb, Hemoglobin, 血紅素；Cr＝Creatinine, CREA, 肌酸酐；K＝Potassium, 鉀',
    '- 輸出格式範例：10/27 W15.2 Hb13.5 Cr2.8 10/29 W8.31 Hb13.6 Cr0.83 K4.16',
    '- 僅當整篇原始文字完全找不到任何對應日期的數值時，才允許省略；若原始文字有該日數據，嚴禁標註「未提供」。',
    '- 細菌培養：僅列初步或最新結果（如 10/28 Urine GS: GPC）。',
    '3. 專用簡寫與管路慣例：',
    '- 管路縮寫：Foley -> F、PCN -> P、CWV -> c、Pigtail -> p',
    '- 左右側與引流量：雙側/單側必須標示左右側（如 P(R)、P(L)、c(R)），格式為 [管路(側別)]: [昨天量]->[今天量]([大夜班量])。無管路者略過。',
    '- 本次手術時間線：以箭頭連接（如 10/28 R\'t P -> 10/29 R\'t URS-SM）。',
    '- 抗生素與天數：格式為 [藥名] D[天數]（如 Cefuroxime D2、ZinNAT D1）。',
    '- Plan 行動決策：寫出未來具體日期時間之抽血、檢查與處置（如 10/30 06:00 lab、10/30 15:00 Cystography、P(R) ?、F ?、MBD）。',
    '4. 嚴格過濾禁令：',
    '- 診斷列（# 開頭行）嚴禁出現本次住院執行的術式。',
    '- 嚴禁出現常規病房照護字眼（如 Pain control、Monitor fever/I/O、Check V/S、Encourage ambulation 等）。',
    '- 正常意識 (GCS)、一般生命徵象、無臨床意義之影像附帶發現一律剔除不寫。',
    '5. 輸出容器：將所有整理結果包覆在單一 Markdown 代碼區塊（```）中，方便一鍵複製。',
    '【輸出範例 1：結石病患】',
    '5008C',
    '王小明44M',
    '00000001',
    'HTN',
    '# R\'t mid-ureter stone, flank pain and fever',
    'P(R): 550->200(50)',
    '10/28 R\'t P -> 10/29 R\'t URS-SM',
    'Cefuroxime D2',
    '10/27 W15.2 Hb13.5 Cr2.8 10/29 W8.31 Hb13.6 Cr0.83 K4.16',
    '10/28 Urine GS: GPC',
    '10/30 06:00 lab 10/30 15:00 Cystography P(R) ? F ?',
    '【輸出範例 2：攝護腺病患 (含影像體積)】',
    '6035',
    '陳大同59M',
    '00000002',
    'Gout, HTN, CKD',
    '# PCa, cT3aN0, GS3+3, PSA 6.19 TPV=43cc, acute urinary retention',
    'c: 142->80(20) F: 1100->900(250)',
    '10/22 RARP-SP',
    '10/23 W14.41 Hb12.8 Cr1.71 10/26 W9.20 Hb12.1 Cr1.19',
    '10/27 15:00 Cystography 10/27 拔F 10/29 帶c MBD'
  ].join('\n');

  const pad = n => String(n).padStart(2, '0');
  const iso = (y, m, d) => `${y}-${pad(m)}-${pad(d)}`;
  const mmdd = d => d ? `${+d.slice(5, 7)}/${+d.slice(8, 10)}` : '';
  const dayDiff = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5);
  // 日期：2026-10-27、2026/10/27、民國 115-10-27、20261027；只有月/日時用 today 推年份（不超過今天）
  const DATE_ANY = /(?<![\d.])(?:((?:19|20)\d{2})[-/.](1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])|(1[0-2]\d|[89]\d)[-/.](1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])|((?:19|20)\d{2})(1[0-2]|0[1-9])(3[01]|[12]\d|0[1-9])|(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9]))(?![\d.]*\d)/g;
  // 只有年／月（2023/3、2023-03）：門診病情常這樣寫歷次 PSA。只用來切段，不當成「看診當天」的值
  const YM_ANY = /(?<![\d./-])((?:19|20)\d{2})[-/.](1[0-2]|0?[1-9])(?![\d]|[-/.]\d)/g;
  function datesIn(all, today) {
    const ds = []; let m;
    DATE_ANY.lastIndex = 0;
    while ((m = DATE_ANY.exec(all))) ds.push({ i: m.index, end: m.index + m[0].length, d: dateOf(m, today) });
    YM_ANY.lastIndex = 0;
    while ((m = YM_ANY.exec(all))) if (!ds.some(x => m.index < x.end && x.i < m.index + m[0].length)) ds.push({ i: m.index, end: m.index + m[0].length, d: iso(m[1], m[2], 1), ym: true });
    return ds.sort((a, b) => a.i - b.i);
  }
  function dateOf(m, today) {
    if (m[1]) return iso(m[1], m[2], m[3]);
    if (m[4]) return iso(+m[4] + 1911, m[5], m[6]);
    if (m[7]) return iso(m[7], m[8], m[9]);
    if (m[10]) {
      const y = +String(today).slice(0, 4);
      let d = iso(y, m[10], m[11]);
      if (today && d > today) d = iso(y - 1, m[10], m[11]);
      return d;
    }
    return '';
  }

  // ---- 抽血 ----
  const LABS = [
    ['W', /(?:\bWBC\b|W\.B\.C\.?|White Blood (?:Cell )?Count|Leukocytes?(?! esterase)|白血球)/i],
    ['Hb', /(?:\bHgb\b|\bHb\b(?!\s*A1c|A1c)|Hemoglobin(?!\s*A1c)|血紅素)/i],
    ['Cr', /(?:Creatinine(?!\s*clearance)|\bCREA\b|\bCr\b(?!\s*Cl)|肌酸酐)/i],
    ['K', /(?:Potassium|\bK\b(?!\/)|鉀)/i]
  ];
  // 名稱後面接數值：WBC[15.2 10^3/uL]、WBC: 15.2、WBC 15.2、WBC=15.2、WBC　15.2 H
  const VAL = /^\s*(?:\(\w+\))?\s*[\[:：=]?\s*([<>]?\d+(?:\.\d+)?)/;
  function labsIn(seg) {
    const out = {};
    for (const [k, re] of LABS) {
      const g = new RegExp(re.source, 'gi');
      let m;
      while ((m = g.exec(seg))) {
        const v = VAL.exec(seg.slice(m.index + m[0].length));
        if (v && /^[^\n]{0,8}HPF/i.test(seg.slice(m.index + m[0].length + v[0].length))) continue;   // 尿液 WBC >100 /HPF 不是抽血
        if (v) { out[k] = v[1]; break; }
      }
    }
    return out;
  }
  // 掃整段文字：每個日期到下一個日期之間的檢驗值歸給那天；表格的「檢驗 / 檢查資料」醫囑列（只有項目、沒有數值）不算
  function labsOf(text, today) {
    const by = new Map();
    const lines = String(text || '').split('\n').filter(l => !/^\s*\|/.test(l));
    const all = lines.join('\n');
    const ds = datesIn(all, today);
    ds.forEach((x, j) => {
      if (!x.d || x.ym || (today && x.d > today)) return;
      const seg = all.slice(x.end, j + 1 < ds.length ? ds[j + 1].i : all.length).split(/\n\s*\n|■/)[0];
      const v = labsIn(seg);
      if (!Object.keys(v).length || (!v.W && !v.Hb && !v.Cr && v.K)) return;   // 只有 K 的多半是別的東西（例如 K 線），不採用
      by.set(x.d, { ...(by.get(x.d) || {}), ...v });
    });
    return [...by.entries()].sort((a, b) => a[0] < b[0] ? -1 : 1).map(([d, v]) => ({ d, ...v }));
  }
  // 不是今年的抽血要寫年份（例如 2021/9/22），免得把幾年前的數值當成最近的
  const labLine = (x, today) => [(today && x.d.slice(0, 4) !== String(today).slice(0, 4) ? x.d.slice(0, 4) + '/' : '') + mmdd(x.d), ...LABS.map(([k]) => x[k] ? k + x[k] : '').filter(Boolean)].join(' ');
  const lastTwo = (labs, today) => labs.slice(-2).map(x => labLine(x, today)).join(' ');

  // 最近一次 PSA（M/D PSA 值）：PSA[7.29]、PSA: 7.29、PSA 7.29 ng/ml；PSA density 不算
  function psaOf(text, today) {
    const all = String(text || '').split('\n').filter(l => !/^\s*\|/.test(l)).join('\n'); const ds = datesIn(all, today);   // 醫囑表格（| PSA | 1 | 次 |）不算
    let best = null;
    ds.forEach((x, j) => {
      if (!x.d || (today && x.d > today)) return;
      const seg = all.slice(x.end, j + 1 < ds.length ? ds[j + 1].i : all.length).split(/\n\s*\n|■/)[0];
      const p = /\b(?:total\s*)?PSA\b(?!\s*(?:density|D\b))[^\[\d\n]{0,12}[\[:：=]?\s*(\d+(?:\.\d+)?)/i.exec(seg);
      if (p && (!best || x.d > best.d)) best = x.ym ? { d: x.d, v: p[1], ym: true } : { d: x.d, v: p[1] };
    });
    return best;
  }
  // ---- 攝護腺體積 ----
  // 寫法：TPV 38cc、prostate volume about 43 ml、Size of prostate is 55.3cc、about 64.5 cm3 in estimated volume；
  // 「Prostate specimen: 8 gm」是切下來的重量，不算
  const U = '(cc|ml|mL|cm3|cm\\^3|g|gm|公克|毫升)';
  const TPV_RES = [
    new RegExp('(?:\\bTPV\\b|prostat(?:e|ic) (?:volume|size)|size of (?:the )?prostate|\\bP\\.?V\\.?\\b|攝護腺(?:體積|大小)|(?<!specimen\\W{0,3})\\bvol(?:ume)?\\b)\\s*(?:[:：=]|is|was|of)?\\s*(?:about|approximately|約|~)?\\s*(\\d+(?:\\.\\d+)?)\\s*' + U, 'i'),
    new RegExp('(\\d+(?:\\.\\d+)?)\\s*' + U + '\\s*(?:in )?(?:estimated |prostate )?volume', 'i')
  ];
  function tpvOf(docs) {
    let best = null;
    for (const doc of docs) {
      const t = doc.text || '';
      const m = TPV_RES.map(re => re.exec(t)).find(Boolean);
      if (!m) continue;
      if (!best || (doc.d || '') > (best.d || '')) best = { d: doc.d || '', v: m[1], unit: /^(g|gm|公克)$/.test(m[2]) ? 'g' : 'cc', src: doc.kind || '' };
    }
    return best;
  }

  // ---- HIS 手術工作表（和刀房調度板、癌症追蹤表貼的是同一份）----
  // 兩種複製格式：一個欄位一行（轉檔後整頁複製，空欄位＝兩行空白）、一筆一行用 Tab 分開（先轉成前者）
  // 規則同 cancer/parse.js 的 parseOR；同一位病人同一天的多列（加做的術式）合成一筆
  function normOR(text) {
    const L = String(text || '').replace(/\r/g, '').split('\n');
    if (!L.some(l => /^\s*\d{8}\t/.test(l))) return L;
    const out = [];
    L.forEach(l => {
      if (!/^\s*\d{8}\t/.test(l)) { out.push(l.replace(/\t+/g, ' ').trim()); return; }
      if (/\t已刪\s*$/.test(l)) return;
      l.split('\t').map(x => x.trim()).forEach(v => v ? out.push(v) : out.push('', ''));
    });
    return out;
  }
  const rocDate = n => { n = Number(n); return iso(Math.floor(n / 10000) + 1911, Math.floor(n / 100) % 100, n % 100); };
  function orListOf(text) {
    if (!/手術工作表|手術名稱|手術師/.test(String(text || ''))) return [];
    const L = normOR(text).map(x => x.trim());
    const at = i => (i < L.length ? L[i] : '');
    const by = new Map();
    L.forEach((line, i) => {
      if (!/^\d{8}$/.test(line)) return;
      const d = /^1\d{6}$/.test(at(i + 3)) ? i + 3 : /^1\d{6}$/.test(at(i + 4)) ? i + 4 : -1;
      if (d < 0) return;
      const loc = at(d + 3) === '' ? d + 5 : d + 4;
      const r = { no: line, bed: d === i + 3 ? at(i + 2) : '', date: rocDate(at(d)), time: at(d + 1), surgeon: at(d + 2), room: at(loc), ops: [at(loc + 1)].filter(Boolean), source: at(loc + 3) };
      const k = r.no + '|' + r.date, cur = by.get(k);
      if (cur) { r.ops.forEach(o => { if (!cur.ops.includes(o)) cur.ops.push(o); }); if (!cur.bed && r.bed) cur.bed = r.bed; }
      else by.set(k, r);
    });
    return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  }
  const orLine = r => `${mmdd(r.date)}${r.time ? ' ' + r.time : ''} ${r.ops.join(' + ')}`;
  // ---- 刀房調度板（雲端同步的 days/YYYY-MM-DD）----
  // 調度板不存病歷號，每台刀只存 pt＝病歷號算出的 3 字元代碼（同 index.html 的 ptag，約 4 千種、無法回推）；
  // 書籤知道病歷號 → 算出代碼比對。不同病人可能剛好同碼，所以結果標「請核對」
  const ptag = pid => { pid = String(pid || '').trim(); if (!pid) return ''; const m = pid.match(/^99(\d{4})$/); let v; if (m) v = +m[1] % 4096; else { let h = 2166136261; for (let i = 0; i < pid.length; i++) { h ^= pid.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } v = h % 4096; } return v.toString(16).padStart(3, '0'); };
  // 入院名單（HIS 預約住院清單複製貼上）：每行「入院日 … 病歷號」，入院日在最前面（民國 1151228、115/12/28 或 2026-12-28），
  // 病歷號是同一行最後一個 6–10 位數字；標題列（住院日 序 病歷號）跳過。回傳 [{no, adm:'2026-12-28'}]，同一位只留最早的入院日
  function admListOf(text) {
    const out = [];
    for (const raw of String(text || '').split(/\r?\n/)) {
      const tk = raw.trim().split(/[\t,，;；]+|\s+/).filter(Boolean);
      if (tk.length < 2) continue;
      let adm = '', m;
      if ((m = /^(1[0-2]\d)(1[0-2]|0[1-9])(3[01]|[12]\d|0[1-9])$/.exec(tk[0]))) adm = iso(+m[1] + 1911, m[2], m[3]);
      else if ((m = /^(1[0-2]\d)[-/.](1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])$/.exec(tk[0]))) adm = iso(+m[1] + 1911, m[2], m[3]);
      else if ((m = /^((?:19|20)\d{2})[-/.](1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])$/.exec(tk[0]))) adm = iso(m[1], m[2], m[3]);
      if (!adm) continue;
      const no = tk.slice(1).reverse().find(t => /^\d{6,10}$/.test(t));
      if (!no) continue;
      const i = out.findIndex(x => x.no === no);
      if (i < 0) out.push({ no, adm }); else if (adm < out[i].adm) out[i].adm = adm;
    }
    return out;
  }
  function boardOrOf(days, no) {
    const pt = ptag(no); if (!pt) return [];
    const by = new Map();
    for (const day of (Array.isArray(days) ? days : Object.values(days || {}))) {
      if (!day || !Array.isArray(day.cases)) continue;
      for (const c of day.cases) {
        if (!c || c.pt !== pt || c.del) continue;
        const date = c.date || day.date || '';
        const r = { no, bed: '', date, time: String(c.hk || '').split('|')[2] || c.time || '', surgeon: c.surgeon || '', room: c.hisRoom || c.room || '', ops: (c.procs || []).map(String).filter(Boolean), source: '調度板', board: true };
        const k = date, cur = by.get(k);
        if (cur) r.ops.forEach(o => { if (!cur.ops.includes(o)) cur.ops.push(o); }); else by.set(k, r);
      }
    }
    return [...by.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
  }

  // 貼上的文字若是刀表：只留這位病人的那幾列（別的病人的姓名、病歷號不放進交班資料）
  function splitExtra(extra, no) {
    const rows = orListOf(extra);
    if (!rows.length) return { or: [], rest: extra };
    return { or: rows.filter(r => r.no === no), rest: '' };
  }

  // ---- 基本資料 ----
  function basicsOf(sections, today) {
    const sec = (sections || []).find(s => /^基本資料/.test(String(s.title || '')));
    const val = re => { for (const l of (sec ? sec.body : [])) { const m = String(l).match(re); if (m) return m[1].trim(); } return ''; };
    const no = val(/^\s*病歷號\s*[：:]\s*(\S+)/), name = val(/^\s*姓名\s*[：:]\s*(\S+)/).replace(/\[[^\]]*改\]/g, '');   // EPR 姓名後面的「[2024-06-24改]」不寫
    const sexRaw = val(/^\s*性別\s*[：:]\s*(.+)$/);
    const sex = /男|^M/i.test(sexRaw) ? 'M' : /女|^F/i.test(sexRaw) ? 'F' : '';
    let age = '';
    const braw = val(/^\s*生日\s*[：:]\s*(.+)$/) || '';
    const ya = braw.match(/\[(\d{1,3})Y/);   // EPR 寫法：045-03-12[80Y9M]（民國年、括號內是年齡）
    const roc = braw.match(/^0?(\d{2,3})-(\d{1,2})-(\d{1,2})/);
    const bm = DATE_ANY.exec(braw); DATE_ANY.lastIndex = 0;
    const birth = bm ? dateOf(bm, today) : roc ? iso(+roc[1] + 1911, roc[2], roc[3]) : '';
    if (ya) age = +ya[1];
    else if (birth && today) { age = +today.slice(0, 4) - +birth.slice(0, 4); if (today.slice(5) < birth.slice(5)) age--; }
    return { no, name, sex, age: age === '' ? '' : String(age) };
  }

  // 彙總清單上不是真正看診的列（約檢、取消掛號、退掛）
  const NOT_VISIT = /約檢|取消掛號|已取消|退掛|未報到/;
  // ---- 就診文件 ----
  const dateIn = s => { DATE_ANY.lastIndex = 0; const m = DATE_ANY.exec(String(s || '')); DATE_ANY.lastIndex = 0; return m ? dateOf(m, '') : ''; };
  // 就診列的類別、科別：只看「◆診斷」前面的欄位（日期 類別 科別 …），診斷文字裡的「泌尿」「手術」不算
  function kindOf(label) {
    const pre = String(label || '').split('◆')[0];
    const tk = pre.split(/[\s|]+/).filter(Boolean);
    const ti = tk.findIndex(x => /^(門診|住院|急診|手術)/.test(x));
    const type = ti >= 0 ? tk[ti] : '', dept = ti >= 0 ? (tk[ti + 1] || '') : '';
    const kind = /手術/.test(type) || /手術/.test(dept) ? '手術' : /住院/.test(type) ? '住院' : /急診/.test(type) ? '急診' : /門診/.test(type) ? '門診' : '其他';
    if (ti < 0) {   // 欄位黏在一起時退回整段（仍不含診斷）
      const k2 = /手術/.test(pre) ? '手術' : /住院/.test(pre) ? '住院' : /急診/.test(pre) ? '急診' : /門診/.test(pre) ? '門診' : '其他';
      return { kind: k2, dept: '', uro: /泌尿/.test(pre), notVisit: NOT_VISIT.test(pre) };
    }
    return { kind, dept, uro: /泌尿/.test(dept), notVisit: NOT_VISIT.test(pre) };
  }
  function visitsOf(sections) {
    const map = new Map();
    for (const s of sections || []) {
      const t = String(s.title || ''); const m = /^就診(\d+)：(.*?)(?: › (.*))?$/.exec(t);
      if (!m) continue;
      const ko = kindOf(m[2]);
      if (ko.notVisit) continue;   // 約檢、取消掛號：不是看診
      const head = m[2], sub = m[3] || '';
      const kind = ko.kind;   // 彙總清單的「手術」紀錄（手術室、門診手術）另成一類
      const key = m[1];
      if (!map.has(key)) map.set(key, { head, kind, uro: ko.uro, d: dateIn(head), dept: ko.dept, lines: [] });
      const v = map.get(key);
      if (sub) v.lines.push('■ ' + sub);
      v.lines.push(...(s.body || []).map(String));
    }
    return [...map.values()].sort((a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0));
  }
  // 依「■ 標題」切塊
  function blocks(lines) {
    const out = []; let cur = null;
    for (const l of lines) { if (/^■ /.test(l)) { cur = { h: l.slice(2).trim(), lines: [] }; out.push(cur); } else if (cur) cur.lines.push(l); else { cur = { h: '', lines: [l] }; out.push(cur); } }
    return out;
  }
  // 手術病摘的術式與日期
  function opsOf(adm) {
    if (!adm) return [];
    const ops = [];
    for (const b of blocks(adm.lines)) {
      if (!/手術病摘|手術紀錄|Operation/i.test(b.h)) continue;
      const d = dateIn(b.h) || dateIn((b.lines.find(l => /手術(開始|日期)|Operation date|開刀日/.test(l)) || '')) || (adm.kind === '手術' ? adm.d : '');
      let name = '';
      for (let i = 0; i < b.lines.length; i++) {
        const l = String(b.lines[i]).trim();
        const m = /^(?:Operation(?! ?findings)(?: ?(?:name|method|performed))?|Operative procedure|術式|手術名稱|手術方式)\s*[：:]\s*(.*)$/i.exec(l);
        if (!m) continue;
        name = m[1].trim();
        if (!name) { for (let j = i + 1; j < b.lines.length; j++) { const n = String(b.lines[j]).trim(); if (n) { name = n.replace(/^[・\d.、\s]+/, ''); break; } } }
        if (name) break;
      }
      if (name) ops.push({ d, name: name.slice(0, 80) });
    }
    // 彙總裡的「手術」紀錄：沒有 Operation 欄時，用手術名稱欄（沒有就不寫）
    if (!ops.length && adm.kind === '手術') {
      const l = adm.lines.map(x => String(x).trim()).find(x => /^(手術名稱|術式|手術方式|Operation(?! ?findings)|Procedure)\s*[：:]\s*\S/i.test(x));
      const name = l ? l.replace(/^[^：:]*[：:]\s*/, '') : '';   // 清單上的中文診斷（膀胱惡性腫瘤…）不是術式，不用
      if (name) ops.push({ d: adm.d, name: name.slice(0, 80) });
    }
    return ops.sort((a, b) => (a.d < b.d ? -1 : 1));
  }

  // 給 AI 看的精簡原文：藥品／醫囑表格、系統回顧、空白的陰性欄位拿掉
  const DROP_BLOCK = /藥品資料|檢驗 \/ 檢查資料|出院帶藥|略過的項目/;
  const DROP_LINE = /^(系統回顧|Review of system|\d+\.(HEENT|Neck|Chest|Heart|Abdomen|Extremities|Skin|Neurologic|Musculoskeletal|Endocrine|Hematologic|Respiratory|Cardiovascular|Gastrointestinal)|Head & Face|Eyes|ENT|direct light|Inspection|Auscultation|S1,S2|Breathing pattern|Conscious level|Alcohol|Betel|Smoking|Travel|旅遊|接觸|職業|群聚|手術(開始|劃刀|結束)時間|麻醉(開始|結束)時間|手術傷口分類)/i;
  // seen（Set）：好幾次門診一起送時，較舊的門診只留較新的門診沒寫過的行（門診病歷常複製上次）
  function trimDoc(lines, max, seen) {
    const out = []; let body = 0, dup = 0;
    for (const b of blocks(lines)) {
      if (DROP_BLOCK.test(b.h)) continue;
      if (b.h) out.push('■ ' + b.h);
      for (const l of b.lines) {
        const t = String(l).trim();
        if (!t || /^\|\s*-/.test(t) || /^（另有 \d+ 處.*已省略）$/.test(t) || DROP_LINE.test(t) || /^[:：]?\s*(denied|nil|none|無|normal|WNL|-)\s*$/i.test(t.replace(/^[^：:]*[：:]/, ''))) continue;
        if (seen) { const k = String(t).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff+]/g, ''); if (k.length >= 6 && seen.has(k)) { dup++; continue; } if (k) seen.add(k); }
        out.push(t); body++;
      }
    }
    if (seen && dup) out.push(body ? `（另有 ${dup} 行和較新的門診相同，略）` : '（內容和較新的門診相同，略）');
    const s = out.join('\n');
    return s.length > max ? s.slice(0, max) + '\n…（以下略）' : s;
  }

  // 主程式（預住院病人：還沒入院，沒有這次住院的資料）
  // sections＝抓到的病歷（基本資料＋最近幾次門診、住院）；extra＝使用者另外貼上的 HIS 資料（排程、檢驗）
  // 收：最近 5 次泌尿科門診＋2 次他科門診（共病、用藥）、最近 adm 次住院（預設 2，出院病摘與手術病摘＝過去病史與手術）、30 天內的急診
  function build(sections, opts = {}) {
    const today = opts.today || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const base = basicsOf(sections, today);
    const no = base.no || opts.no || '';
    const sp = splitExtra(opts.extra, no);
    const extra = String(sp.rest || '');
    const or = [...(opts.or || []), ...sp.or].filter((r, i, a) => a.findIndex(x => x.date === r.date && x.ops.join() === r.ops.join()) === i);
    const vs = visitsOf(sections);
    const isUro = v => v.uro;
    const byDate = (a, b) => (a.d < b.d ? 1 : a.d > b.d ? -1 : 0);
    const opd = [...vs.filter(v => v.kind === '門診' && isUro(v)).slice(0, opts.opd || 5), ...vs.filter(v => v.kind === '門診' && !isUro(v)).slice(0, opts.opdOther || 2)].sort(byDate);
    const adm = vs.filter(v => v.kind === '住院').slice(0, opts.adm || 2);
    const er = vs.find(v => v.kind === '急診' && v.d && dayDiff(v.d, today) <= 30);
    const used = [...opd, ...adm, ...(er ? [er] : [])];
    const docs = used.map(v => ({ d: v.d, kind: v.kind, text: v.lines.join('\n') }));
    if (extra.trim()) docs.push({ d: today, kind: '另外貼上', text: extra });
    const labs = labsOf([...vs.map(v => v.lines.join('\n')), extra].join('\n\n'), today);
    const tpv = tpvOf(docs);
    const ops = [...adm, ...vs.filter(v => v.kind === '手術').slice(0, 3)].flatMap(opsOf).filter((o, i, a) => a.findIndex(x => x.d === o.d && x.name === o.name) === i).sort((a, b) => (a.d < b.d ? -1 : 1));
    const bsec = (sections || []).find(s => /^基本資料/.test(String(s.title || '')));
    const problems = ((bsec || {}).body || []).join('\n').match(/Major Problems[^\n]*\n([\s\S]{0,600})/i);

    const bed = (or.find(r => r.bed) || {}).bed || '';
    const draft = [
      bed || '[床號]',
      (base.name || '[姓名]') + (base.age || '[年齡]') + (base.sex || '[M/F]'),
      base.no || opts.no || '[病歷號]',
      '[Underlying]',
      '# [主診斷], [目前 Problem]' + (tpv ? ` ${tpv.unit === 'g' ? 'Vol' : 'TPV'}=${tpv.v}${tpv.unit === 'g' ? 'g' : 'cc'}` : ''),
      lastTwo(labs, today),
      or.length ? or.map(orLine).join(' -> ') : '[Plan：預計術式／日期]'
    ].filter(Boolean);
    const facts = [
      `今天：${today}`,
      '這是「預住院」病人（還沒入院），病歷裡沒有這次住院的資料：管路、本次手術時間線、抗生素這幾行略過不寫；Plan 寫門診計畫的預計術式與日期（門診有寫才寫）。',
      `姓名年齡性別：${base.name || '?'}${base.age || '?'}${base.sex || '?'}；病歷號：${base.no || opts.no || '?'}`,
      `最近兩次抽血（程式從病歷日期旁的數值抓出，請直接沿用）：${lastTwo(labs, today) || '病歷中沒有找到'}`,
      labs.length > 2 ? `更早的抽血：${labs.slice(-6, -2).map(x => labLine(x, today)).join('；')}` : '',
      (() => { const lu = vs.find(v => v.kind === '門診' && v.uro); const t = lu ? planOfV(lu) : ''; return t ? `最後一次泌尿科門診（${lu.d || '日期不明'}）的診療計劃（Plan 行的主要依據，請忠實整理、不要漏掉預計術式與日期）：${t.replace(/\n/g, ' ／ ').slice(0, 800)}` : '最後一次泌尿科門診沒有找到診療計劃欄'; })(),
      tpv ? `攝護腺體積：${tpv.unit === 'g' ? 'Vol' : 'TPV'}=${tpv.v}${tpv.unit}（${tpv.d || '日期不明'} ${tpv.src}）` : '攝護腺體積：病歷中沒有找到',
      or.length ? `刀表排的手術（這次住院要做的，放在最後的 Plan 行，不要寫進 # 診斷列）：${or.map(r => `${r.date}${r.time ? ' ' + r.time : ''} ${r.ops.join(' + ')}（${[r.surgeon, r.room, r.board ? '' : r.source].filter(Boolean).join('、')}）`).join('；')}${or.some(r => r.board) ? '（來自刀房調度板，用病人代碼比對，少數可能對錯人，請核對）' : ''}` : '',
      bed ? `床號（刀表）：${bed}` : '',
      ops.length ? `過去住院的手術（屬於病史，不是這次的手術）：${ops.map(o => `${o.d || '?'} ${o.name}`).join('；')}` : ''
    ].filter(Boolean);
    const src = [];
    const seenOpd = new Set();   // opd 由新到舊：最後一次門診完整，較舊的只留新寫的
    opd.forEach(v => src.push(`【門診 ${v.head}】\n` + trimDoc(v.lines, 3000, seenOpd)));
    if (er) src.push(`【急診 ${er.head}】\n` + trimDoc(er.lines, 2500));
    adm.forEach(v => src.push(`【過去住院 ${v.head}】（只摘出院診斷、手術、過去病史，不貼整段）\n` + admBrief(v)));
    if (problems) src.push('【Problem list】\n' + problems[1].trim());
    if (extra.trim()) src.push('【另外貼上的 HIS 資料】\n' + extra.trim());
    const prompt = opts.prompt || DEFAULT_PROMPT;
    const text = [prompt, '', '- 以下是病患的原始文字資料：', '【程式已整理（請直接沿用這些數值，不要改）】', ...facts, '', '【程式草稿（[ ] 的地方請你補上）】', ...draft, '', ...src].join('\n');
    return { text, draft: draft.join('\n'), facts, labs, tpv, ops, or, base, counts: { opd: opd.length, adm: adm.length, er: er ? 1 : 0 } };
  }

  // ---- 不用 AI：直接組成黃部長交班單的 7 欄 ----
  // 欄位：床號姓名病歷號／Past history／Present illness／Drain／Treatment／Exam, lab／Plan
  // 程式確定的（姓名年齡、病歷號、刀表手術、抽血、TPV、診斷碼、過去手術）直接填；其餘放門診原文的對應段落讓人看
  const COLS = ['床號／姓名／病歷號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
  const FIELD_HEAD = /^[^・|■\s\d][^：:]{0,40}[：:]/;
  // 沒有冒號的段落標題（住院病歷常見）：遇到就停，免得把整段現病史接進來
  const BARE_HEAD = /^[【\[]?(現病史|主訴|主述|過去病史|個人史|家族史|社會史|過敏史|旅遊史|住院經過|治療經過|出院診斷|入院診斷|理學檢查|身體檢查|檢查結果|Present illness|History of present illness|Chief complaint|Past (medical )?history|Hospital course|Physical exam(ination)?)[】\]]?\s*$/i;
  const ICD_LINE = /^([A-Z]\d{2}[0-9A-Z.]{0,5})：(.+)$/;
  // 診斷碼 → 交班常用縮寫（依 ICD-10 開頭比對，碼不含小數點：I2510、N1830）；對不到的保留中文名稱
  const ABBR = [
    [/^I1[0-5]/, 'HTN'], [/^E10/, 'T1DM'], [/^E1[1-4]/, 'DM'], [/^E78/, 'HLP'], [/^E03/, 'hypothyroidism'], [/^E05/, 'hyperthyroidism'], [/^E66/, 'obesity'],
    [/^N18[1-5]/, c => 'CKD' + c[3]], [/^N186/, 'ESRD'], [/^N18/, 'CKD'], [/^N17/, 'AKI'], [/^Z992|^Z49/, 'HD'], [/^Z940/, 's/p KT'],
    [/^I21|^I22|^I252/, 'old MI'], [/^I2[0-5]/, 'CAD'], [/^Z955|^Z9861/, 's/p PCI'], [/^Z951/, 's/p CABG'], [/^I48/, 'AF'], [/^I50/, 'HF'], [/^I3[4-7]/, 'VHD'], [/^Z950/, 'PPM'],
    [/^I6[0-2]/, 'ICH'], [/^I6[3-4]|^I69|^Z8673/, 'CVA'], [/^I70|^I739/, 'PAOD'], [/^I26|^I8[0-2]/, 'DVT/PE'],
    [/^J44/, 'COPD'], [/^J45/, 'asthma'], [/^A15|^A16|^Z8611/, 'TB'],
    [/^N40/, 'BPH'], [/^C61/, 'PCa'], [/^C67/, 'BCa'], [/^C64/, 'RCC'], [/^C6[56]/, 'UTUC'], [/^C62/, 'testis Ca'], [/^C60/, 'penile Ca'], [/^C34/, 'lung Ca'], [/^C1[89]|^C20/, 'CRC'], [/^C22/, 'HCC'], [/^C50/, 'breast Ca'], [/^C16/, 'gastric Ca'], [/^C15/, 'esophageal Ca'], [/^C25/, 'pancreatic Ca'], [/^C7[3]/, 'thyroid Ca'], [/^C0|^C1[0-4]|^C32/, 'H&N Ca'], [/^C8[1-5]/, 'lymphoma'], [/^C9[0-5]/, 'leukemia/MM'], [/^C7[7-9]/, 'metastasis'],
    [/^N200/, 'renal stone'], [/^N201/, 'ureteral stone'], [/^N20/, 'urolithiasis'], [/^N21/, 'bladder stone'], [/^N13/, 'hydronephrosis'], [/^N390/, 'UTI'], [/^N30/, 'cystitis'], [/^N41/, 'prostatitis'], [/^N31/, 'NB'], [/^N35/, 'urethral stricture'], [/^N3941|^N394|^R32/, 'UI'], [/^R33/, 'urinary retention'], [/^R31/, 'hematuria'], [/^N52|^N484/, 'ED'], [/^R972/, 'PSA elevation'], [/^N28/, 'renal cyst'], [/^Q61/, 'PKD'], [/^N43/, 'hydrocele'], [/^I861/, 'varicocele'],
    [/^B181|^B191|^Z2251/, 'HBV'], [/^B182|^B192/, 'HCV'], [/^K7[0-4]/, 'LC'], [/^K21/, 'GERD'], [/^K2[5-8]/, 'PUD'], [/^K57/, 'diverticulosis'], [/^B20|^Z21/, 'HIV'],
    [/^M10|^M1A/, 'gout'], [/^M8[01]/, 'osteoporosis'], [/^M1[5-9]/, 'OA'], [/^M05|^M06/, 'RA'], [/^M32/, 'SLE'], [/^M4[78]|^M51/, 'spondylosis'],
    [/^F0[0-3]|^G30/, 'dementia'], [/^G20/, 'PD'], [/^G40/, 'epilepsy'], [/^F3[2-3]/, 'depression'], [/^F20/, 'schizophrenia'], [/^G47/, 'sleep disorder'],
    [/^K64|^I84/, 'hemorrhoids'], [/^K5[0-2]/, 'colitis'], [/^K63/, 'colon polyp'], [/^K80/, 'GB stone'], [/^K40/, 'inguinal hernia'], [/^H91|^H93/, 'hearing loss'], [/^K0[0-8]/, 'dental'], [/^D410/, 'renal tumor'], [/^D411|^D412/, 'ureteral tumor'], [/^D414/, 'bladder tumor'], [/^D4[0-8]/, 'tumor (uncertain)'], [/^D30/, 'GU benign tumor'], [/^D17/, 'lipoma'], [/^L/, 'skin'], [/^S|^T[0-7]/, 'injury'],
        [/^D6[34]|^D5/, 'anemia'], [/^D69/, 'thrombocytopenia'], [/^H25|^H26/, 'cataract'], [/^H40/, 'glaucoma']
  ];
  function abbrOf(code, name) {
    const c = String(code || '').replace(/\./g, '');
    const sd = /^左側/.test(name || '') ? "L't " : /^右側/.test(name || '') ? "R't " : '';
    for (const [re, v] of ABBR) if (re.test(c)) { const r = typeof v === 'function' ? v(c) : v; return /stone|tumor|hydronephrosis|hearing|cyst|hernia|hydrocele|varicocele|RCC|UTUC/.test(r) ? sd + r : r; }
    const side = /^左側/.test(name) ? "L't " : /^右側/.test(name) ? "R't " : /^雙側/.test(name) ? 'B/L ' : '';
    return side + String(name || '').replace(/^(左側|右側|雙側)/, '').replace(/[，,].*$/, '').replace(/(伴有|未伴有|未明示|其他|之|，).*$/, '').trim() || name;
  }
  // 診斷碼清單 → 縮寫（去重；ESRD＋HD 合成「ESRD under HD」，洗腎週期請自己補）
  function abbrList(codes) {
    let out = [];
    for (const [c, n] of codes) { const a = abbrOf(c, n); if (a && !out.includes(a)) out.push(a); }
    if (out.includes('ESRD') && out.includes('HD')) out = out.filter(x => x !== 'HD').map(x => x === 'ESRD' ? 'ESRD under HD (W?)' : x);
    if (out.some(x => /^CKD\d/.test(x))) out = out.filter(x => x !== 'CKD');
    return out;
  }
  // 取「標籤：」那一段（含後面接著的「・」續行），到下一個標籤、診斷碼或 ■ 為止
  function fieldText(lines, re) {
    const out = [];
    for (let i = 0; i < lines.length; i++) {
      const l = String(lines[i]).trim();
      if (!re.test(l) || !FIELD_HEAD.test(l)) continue;
      const v = l.replace(/^[^：:]*[：:]\s*/, '').trim(); if (v) out.push(v);
      for (let j = i + 1; j < lines.length; j++) {
        const n = String(lines[j]).trim(); if (!n) continue;
        if (/^■|^\|/.test(n) || ICD_LINE.test(n) || (FIELD_HEAD.test(n) && !/^・/.test(n)) || BARE_HEAD.test(n)) { if (NOISE.test(n)) continue; break; }
        out.push(n);
      }
      break;
    }
    return out.map(x => x.replace(/^・\s*/, '').trim()).filter(x => x && !/^[-—]+$/.test(x) && !/^（另有 \d+ 處.*已省略）$/.test(x)).join('\n');
  }
  const VITAL = /血壓|脈搏|體溫|呼吸\s*\d|BW[:：]|BH[:：]|^\d{4}\/\d{1,2}\/\d{1,2}[:：,]\s*$/;
  // 過去住院只取重點（出院診斷、手術、過去病史），不貼整段住院紀錄
  function admBrief(v) {
    const dx = fieldText(v.lines, /^出院診斷|^Discharge diagnos|^Final diagnos|^診斷/i);
    const pmh = fieldText(v.lines, /^過去病史|^Past (medical )?history/i);
    const op = opsOf(v).map(o => `${o.d || ''} ${o.name}`.trim()).join('；');
    return [dx ? '出院診斷：' + clip(dx, 300) : '', op ? '手術：' + op : '', pmh ? '過去病史：' + clip(pmh, 300) : ''].filter(Boolean).join('\n') || '（沒有找到出院診斷或手術）';
  }
  // 門診欄位裡沒用的雜訊：無過敏、無資料的套語
  const NOISE = /^\s*(\[?過敏史\]?[:：].*(無已知過敏|無過敏|否認)[^;；]*([;；].*(無已知過敏|無過敏|否認)[^;；]*)*|allergy\s*[:：]\s*(-|no|nil|none|無|NKA|NKDA)?\s*|無檢驗\s*\/?\s*檢查資料|無)\s*$/i;
  // 重覆處方理由、雲端藥歷、癌症療效套語、健康食品 denied：整行或片段拿掉
  const NOISE2 = /重覆處方理由|雲端藥歷|^Denied systemic dis|^(無|否認)(特殊)?(系統性)?(疾病|病史)|^;?\s*\(R\d{3}\)|^(Herbs|Health(y)? foods?).*denied/i;
  const STRIP = /;*\s*尚未開始治療\/治療中\/治療剛結束，?暫不評估療效。?/g;
  // 過敏史只留真的有過敏的那幾項：[過敏史]:食物(無已知過敏史);nSAID類(NSAID類)… → Allergy: nSAID類(NSAID類)…
  const allergy = l => !/過敏史/.test(l) ? l : (x => x ? 'Allergy: ' + x : '')(l.replace(/^\s*\[?過敏史\]?\s*[:：]\s*/, '').split(/[;；]/).map(x => x.trim()).filter(x => x && !/無已知過敏|無過敏|否認/.test(x)).join('; '));
  const denoise = t => String(t || '').replace(STRIP, '').split('\n').map(allergy).join('\n').split('\n').map(x => x.trim()).filter(x => x && !NOISE.test(x) && !NOISE2.test(x)).join('\n');
  const clip = (t, n) => { t = String(t || '').replace(/【無旅遊史[^】]*】|【(無|有)?(旅遊|職業|接觸|群聚)[^】]*】/g, '').trim(); return t.length > n ? t.slice(0, n) + '…' : t; };
  // 刀表術式縮短：拿掉 (全)(廠)(備…)(器衛…) 這類括號註記，常見術式改縮寫
  function shortOp(op) {
    let t = String(op || '').replace(/[（(][^()（）]*[)）]?/g, ' ').replace(/\s+/g, ' ').trim();
    const MAP = [[/Da ?vinci Radical Prostatectomy/i, 'RARP'], [/Da ?vinci Partial nephr\w*/i, 'RAPN'], [/Da ?vinci Radical nephr\w*/i, 'RARN'], [/Da ?vinci Radical cystectomy/i, 'RARC'],
      [/Da ?vinci nephroureterectomy/i, 'RANU'], [/TRUS-?Biopsy\s*\+\s*MR FUSION/i, 'MR FUSION'], [/Prostatic biopsy|TRUS-?biopsy/i, 'TRUS Bx'], [/URS\s*ureteroscope/i, 'URS'], [/\s+adult$/i, '']];
    for (const [re, v] of MAP) t = t.replace(re, v);
    return t.replace(/^(\+\s*)+|(\s*\+)+$/g, '').trim();
  }
  // 門診病歷裡醫師寫的「s/p 術式」（手術紀錄常點不到，門診 Problem／診斷常會寫）：去重，最多 5 項
  // 門診病歷裡醫師寫的各種病史寫法（手術紀錄常點不到）：
  //  sp＝做過的手術／治療：s/p、S/P、status post、post-TURBT、TURBT後、攝護腺刮除術後、開過刀、曾接受、underwent、received
  //  hx＝病史：PH of、PMH、Hx of、history of、known case of、K/C of
  //  ext＝在外院的診斷或治療：外院、他院、某某醫院／診所、XX Hospital、LMD、NCKUH 這類院名縮寫
  const HOSP = /外院|他院|[一-鿿]{1,8}(醫院|診所|醫學中心|分院)|\b[Hh]ospital\b|\b[Cc]linic\b|\bLMD\b|\b(?!PMH\b)(?:N?[A-Z][A-Za-z]{0,3}(?:VGH|UH|MH|GH)|CGMH|NTUH|NCKUH|KMUH|CMUH|TVGH|KVGH|SKH|MMH)\b/;   // 大小寫要分（不然 with 的 h 也算）
  const SP_RES = [
    /\b(?:s\/p|status post)\.?\s*([^;；。\n]+?)(?=\.\s|\.$|[;；。\n]|\s*-+>|$|\s+(?:for|with|now|and then|then|under|due to)\b)/gi,
    /\bpost[- ](?!void|voiding|op\b|operative|prandial|micturition|treatment\b)([A-Z][A-Za-z0-9+\-\/]*(?:\s*\+\s*[A-Z][A-Za-z0-9+\-\/]*)*)/g,
    /([A-Z][A-Za-z0-9+\-\/]{1,}(?:\s*\+\s*[A-Z][A-Za-z0-9+\-\/]*)*|[一-鿿]{2,12}(?:術|切除|手術|移植|置換|放療|化療|電燒|碎石))\s*(?:術)?後(?![續來天面])/g,
    /(?:開過刀|曾開刀|開刀史|手術史|曾接受|曾做過|做過|曾行|\bunderwent\b|\breceived\b|\bhad undergone\b)\s*[:：]?\s*([^;；。\n,，]{2,60})/gi
  ];
  const HX_RES = [/\b(?:PH|PMH|Hx|history|known case|K\/C)\s+of\s+([^;；。\n]+?)(?=\.\s|\.$|[;；。\n]|\s*-+>|$|,\s*s\/p\b)/gi];
  function histOf(visits) {
    const sp = [], hx = [], ext = [], nk = t => t.toLowerCase().replace(/[^a-z0-9一-鿿+]/g, '');
    const cut = t => { t = t.replace(/^[:：\s,，]+|[\s,，.]+$/g, '').trim(); return t.length > 70 ? t.slice(0, 70) + '…' : t; };
    const add = (list, t) => {
      if (t.length < 2) return;
      const k = nk(t); if (!k) return;
      const all = [...sp, ...hx, ...ext];
      if (all.some(x => nk(x).includes(k))) return;   // 已經有一樣或更完整的
      const i = list.findIndex(x => k.includes(nk(x))); if (i >= 0) { list[i] = t; return; }   // 留寫得比較完整的
      list.push(t);
    };
    for (const v of visits) for (const raw of v.lines) {
      const l = String(raw).replace(/^[・\s]+/, '').replace(/^[^：:]{1,40}[：:]\s*/, m => /s\/p|\bof\b/i.test(m) ? m : '').replace(/^[・\s]+/, '');
      if (!l || /化療日期|重覆處方|雲端藥歷|^\(R\d{3}\)/.test(l)) continue;
      for (const re of SP_RES) { re.lastIndex = 0; let m; while ((m = re.exec(l))) { const t = cut(m[1]); if (/^(化療|chemo\w*\s*日期|foley|cath|NG\b|飯|睡|藥)/i.test(t) || /^(術|手術|開刀)$/.test(t)) continue; add(sp, t); } }
      for (const re of HX_RES) { re.lastIndex = 0; let m; while ((m = re.exec(l))) add(hx, cut(m[1])); }
      // 外院：提到醫院的那一句（已經寫進 s/p、Hx 的不重複）
      for (const f of l.split(/[;；。\n]|\.\s/)) if (HOSP.test(f) && !/奇美|chi ?mei|CMMC|重覆處方|預約|回診日|轉診單|refer back/i.test(f) && ![...sp, ...hx].some(x => HOSP.test(x) && nk(f).includes(nk(x)))) add(ext, cut(f));
    }
    return { sp: sp.slice(0, 8), hx: hx.slice(0, 4), ext: ext.slice(0, 3) };
  }
  const spOf = visits => histOf(visits).sp;
  // 診療計劃欄（各種寫法）：診療計劃／診療計畫／治療計劃／Plan／處置／Treatment plan／P:
  const PLAN_RE = /^(診療計[劃畫]|治療計[劃畫]|處置計[劃畫]|Treatment plan|Management plan|Plan|處置|P)\s*(?:[:：]|$)/i;
  const planOfV = v => v ? denoise(fieldText(v.lines, PLAN_RE).replace(/◎回診日期[:：]\S*/g, '').replace(/[;；]\s*$/g, '')).trim() : '';
  // ---- 去重複（門診病歷常「複製上次」：主述和病情同一段、Problem list 和診斷碼同一批病）----
  // 一行算重複：去掉〔〕標籤、編號、標點後和前面某行一樣；或（8 字以上）被前面某行包含；
  // 或是不超過 4 個字詞的短行，字詞前面都出現過（PMH of HTN, DM ← 前面已有 HTN, DM）
  const STOPW = new Set(['of', 'pmh', 'ph', 'hx', 'history', 's', 'p', 'sp', 'and', 'with', 'at', 'the', 'under', 'known', 'case', 'kc', 'ho', 'h', 'o', 'a', 'an', 'for']);
  const dkey = l => String(l || '').toLowerCase().replace(/^〔[^〕]*〕/, '').replace(/^\s*(?:\d{1,2}\s*[.)、]|[-•・*#])\s*/, '').replace(/[^a-z0-9\u4e00-\u9fff+]/g, '');
  const dtoks = l => (String(l || '').toLowerCase().replace(/^〔[^〕]*〕/, '').replace(/^\s*(?:\d{1,2}\s*[.)、]|[-•・*#])\s*/, '').match(/[a-z0-9+]+|[\u4e00-\u9fff]+/g) || []).filter(t => !STOPW.has(t));
  function dedup() {
    const keys = [], toks = new Set();
    const seen = l => {
      const k = dkey(l); if (!k) return true;
      if (keys.includes(k) || (k.length >= 8 && keys.some(x => x.includes(k)))) return true;
      const t = dtoks(l); return t.length > 0 && t.length <= 4 && t.every(x => toks.has(x));
    };
    const add = l => { const k = dkey(l); if (k) keys.push(k); dtoks(l).forEach(t => toks.add(t)); };
    // 回傳：去掉看過的行後剩下的文字；同時把剩下的記成看過
    return { seen, add, take: t => String(t || '').split('\n').filter(l => { if (seen(l)) return false; add(l); return true; }).join('\n') };
  }
  const psaLine = (p, today) => p ? `${p.ym ? p.d.slice(0, 4) + '/' + +p.d.slice(5, 7) : (today && p.d.slice(0, 4) !== String(today).slice(0, 4) ? p.d.slice(0, 4) + '/' : '') + mmdd(p.d)} PSA ${p.v}` : '';
  function row(sections, opts = {}) {
    const today = opts.today || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const base = basicsOf(sections, today);
    const no = base.no || opts.no || '';
    const sp = splitExtra(opts.extra, no);
    const or = [...(opts.or || []), ...sp.or].filter((r, i, a) => a.findIndex(x => x.date === r.date && x.ops.join() === r.ops.join()) === i);
    const vs = visitsOf(sections);
    const opds = vs.filter(v => v.kind === '門診');
    const uro = opds.filter(v => v.uro);
    const last = uro[0] || opds[0] || null;
    const adm = vs.filter(v => v.kind === '住院').slice(0, 2);
    const labs = labsOf([...vs.map(v => v.lines.join('\n')), sp.rest || ''].join('\n\n'), today);
    const tpv = tpvOf(vs.map(v => ({ d: v.d, kind: v.kind, text: v.lines.join('\n') })));
    const ops = [...adm, ...vs.filter(v => v.kind === '手術').slice(0, 3)].flatMap(opsOf).filter((o, i, a) => a.findIndex(x => x.d === o.d && x.name === o.name) === i).sort((a, b) => (a.d < b.d ? -1 : 1));
    const bsec = (sections || []).find(s => /^基本資料/.test(String(s.title || '')));
    const stage = bsec ? (() => { const st = []; let on = false; for (const l of bsec.body) { if (/^■ /.test(l)) { on = /癌症期別|癌登/.test(l); continue; } if (on && /^\|/.test(l) && !/^\|\s*-/.test(l) && !/癌症\s*\|\s*分期/.test(l)) { const c = l.replace(/^\||\|$/g, '').split('|').map(x => x.trim()); const t = `${c[2] || ''}${/\d{4}/.test(c[4] || '') ? ' (' + c[4].slice(0, 4) + ')' : ''}`.trim(); if (c[2] && !st.includes(t)) st.push(t); } } return st.join('\n'); })() : '';
    // 診斷碼（最近幾次門診，去重）＝共病
    const codes = [];
    for (const v of opds.slice(0, 6)) for (const l of v.lines) { const m = ICD_LINE.exec(String(l).trim()); if (m && !codes.some(x => x[0] === m[1])) codes.push([m[1], m[2].trim()]); }
    const icd = abbrList(codes.filter(([c]) => ABBR.some(([re]) => re.test(String(c).replace(/\./g, '')))));   // 只放轉得出縮寫的，中文名稱不放
    const sched = or[0];
    // 第一行 M/D＝預計入院日（交班網站「即將入院」照這個日期排）：有貼入院名單就用入院日，沒有才用排的手術日
    const c0 = [opts.adm ? mmdd(opts.adm) : sched ? mmdd(sched.date) : '', `${base.name || ''} ${base.age || ''}${base.sex || ''}`.trim(), no].filter(Boolean).join('\n');
    const majorP = last ? denoise(fieldText(last.lines, /^Major Problems|^Problem list|^PMH/i)) : '';
    const nk = t => t.toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff+]/g, '');
    const c1a = [icd.length ? icd.slice(0, 14).join(', ') + (icd.length > 14 ? ` 等 ${icd.length} 項` : '') : '', (() => {
      // s/p：手術紀錄（有日期）＋門診病歷寫的 s/p（手術紀錄已有的不重複）
      const fromRec = ops.map(o => `${o.d ? o.d.slice(0, 7) : ''} ${o.name}`.trim());
      const h = histOf([...uro, ...opds.filter(v => !v.uro)].slice(0, 8));
      const fromOpd = h.sp.filter(x => !ops.some(o => nk(o.name).includes(nk(x))));   // 門診寫的比較完整（多了醫院、年份）就留
      const all = [...fromRec, ...fromOpd];
      const icdK = icd.map(nk);
      const hx = h.hx.filter(x => !icdK.includes(nk(x)) && !(dtoks(x).length && dtoks(x).every(t => icd.some(a => dtoks(a).includes(t)))));   // 診斷碼已經有的病不再寫一次
      return [all.length ? 's/p ' + all.join('；') : '', hx.length ? 'Hx: ' + hx.join('；') : '', h.ext.length ? '外院: ' + h.ext.join('；') : ''].filter(Boolean).join('\n');
    })()].filter(Boolean).join('\n');
    const dd = dedup(); dd.take(c1a.replace(/[,;；]\s*/g, '\n'));   // 共病一項一項記
    const majorKeep = dd.take(majorP);   // Problem list 只留前面沒寫過的
    const c1 = [c1a, majorKeep ? clip(majorKeep, 300) : ''].filter(Boolean).join('\n');

    const cc = last ? denoise(fieldText(last.lines, /^主[述訴]/)) : '';
    // 診斷用病歷裡醫師寫的（鑑別診斷、病情及療效／Diagnosis／Impression），不用清單上的中文診斷名稱
    const DXF = /^鑑別診斷|^病情|^診斷|^Diagnos|^Dx|^Assessment|^Impression/i;
    const wdx = v => denoise(fieldText(v.lines, DXF));
    const course = last ? wdx(last) : '';
    const dx = course.split('\n')[0].trim();
    const pv = tpv && !(dx || '').includes(tpv.v) ? `P ${tpv.v}${tpv.unit === 'g' ? 'g' : 'cc'}` : '';
    // 前幾次泌尿門診寫過、和這次不同的診斷（去重，不重複列日期）
    dd.add(dx);
    const olddx = []; for (const v of uro.slice(1, 5)) { const w = wdx(v).split('\n')[0].trim(); if (w && !dd.seen(w)) { dd.add(w); olddx.push(clip(w, 60)); } }
    const stageKeep = dd.take(stage);
    // 最近半年內住院過：前次住院的診斷、手術、出院計畫，和這次可能再入院的原因（出院病摘寫的再入院／預約住院那句）
    const recent = (() => {
      const v = vs.find(x => x.kind === '住院' && x.d && dayDiff(x.d, today) >= 0 && dayDiff(x.d, today) <= 180);
      if (!v) return '';
      const dxA = denoise(fieldText(v.lines, /^出院診斷|^Discharge diagnos|^Final diagnos/i)).split('\n').slice(0, 2).join('; ') || String(v.head.split('◆')[1] || '').trim();
      const opA = opsOf(v).map(o => shortOp(o.name)).filter(Boolean).join(' + ');
      const planA = denoise(fieldText(v.lines, /^出院(後)?(計[劃畫]|指導|醫囑|治療計[劃畫])|^Discharge (plan|instruction|order)|^Suggestion|^建議事項|^Follow[- ]?up/i));
      const READM = /re-?admi|再入院|再住院|下次住院|預約住院|安排.{0,6}住院|admi(t|ssion)\s+(again\s+)?(for|on|in)\b|\bOPD\s+f\/u\s+(for|then)\b/i;
      const why = v.lines.map(l => String(l).replace(/^[・\s]+/, '').trim()).filter(l => READM.test(l) && l.length < 200 && !(planA && planA.includes(l)));
      return [`${mmdd(v.d)} 住院：${clip(dxA, 120)}${opA ? ', s/p ' + opA : ''}`, planA ? '出院計畫：' + clip(planA.replace(/\n/g, '; '), 160) : '', why.length ? '再入院：' + clip(why.slice(0, 2).join('; '), 160) : ''].filter(Boolean).join('\n');
    })();
    const recentKeep = dd.take(recent);
    // 〔最後一次門診〕主述＋病情：兩欄常是同一段複製，逐行去重，前面欄位寫過的也不再寫
    const story = dd.take([cc, course.split('\n').slice(1).join('\n')].filter(Boolean).join('\n'));
    const c2 = [dx ? clip(dx, 80) + (pv ? ', ' + pv : '') : pv, olddx.join('；'), stageKeep, recentKeep,
      last && story ? clip(story, 400) : ''].filter(Boolean).join('\n');
    const c4 = or.map(r => `${mmdd(r.date)} ${r.ops.map(shortOp).filter(Boolean).join(' + ')}${r.time && !/^TF/i.test(String(r.time)) ? '\n' + r.time : ''}`).join('\n');   // 台序 TF n 不寫，有指定時間（08:30）才寫
    const exam = last ? denoise(fieldText(last.lines, /^檢驗檢查結果|^檢查結果|^Lab/i)).split('\n').filter(x => !VITAL.test(x)).join('\n') : '';
    const psa = psaOf([...uro, ...opds].map(v => v.lines.join('\n')).concat(sp.rest || '').join('\n\n'), today);
    const labTxt = lastTwo(labs, today), psaTxt = psaLine(psa, today);
    dd.add(psaTxt);
    // 門診檢查：抽血（W/Hb/Cr）已經整理在第一行，原文不再列；前面寫過的行也不再列
    const emptyLab = l => !l.replace(/[A-Za-z\u4e00-\u9fff\/ ]{1,20}[:：]/g, '').replace(/[;；,，\s]/g, '');   // Cre:、UFR:Qmax: ;Qave: 這種沒填值的
    const examKeep = dd.take(exam.split('\n').filter(l => { const v = labsIn(l); return !(v.W || v.Hb || v.Cr) && !emptyLab(l); }).join('\n'));
    const c5 = [labTxt, psaTxt, examKeep ? clip(examKeep, 200) : ''].filter(Boolean).join('\n');
    // Plan 是整張交班單最重要的一格：重點抓「最後一次泌尿科門診」的診療計劃
    //  ①最後一次泌尿科門診有寫計劃 → 取它；比上一次泌尿門診「新增」的句子優先（上次照抄的不算新）；全部都和上次一樣時，整段照放（不留空白）
    //  ②最後一次沒寫計劃 → 往前找最近一次有寫的泌尿科門診，前面標日期
    const lastUro = uro[0] || null;
    let planV = lastUro, plan0 = planOfV(lastUro);
    if (!plan0) for (const v of uro.slice(1)) { const t = planOfV(v); if (t) { planV = v; plan0 = t; break; } }
    const prevV = planV ? uro[uro.indexOf(planV) + 1] || null : null;
    // 門診計劃常一直往後接（舊的計劃照抄）：逐句比，上次寫過的句子拿掉
    const SENT = /[;；]|\.\s+|。|[-=]+>/;
    const prevPlan = new Set(planOfV(prevV).split(/\n/).flatMap(l => l.split(SENT)).map(nk).filter(Boolean));
    const fresh = plan0.split('\n').map(l => { const ss = l.split(SENT).map(x => x.trim()).filter(x => nk(x)); const nw = ss.filter(x => !prevPlan.has(nk(x))); return nw.length === ss.length ? l : nw.join('. '); }).filter(Boolean).join('\n');
    const planTxt = fresh || plan0;
    const c6 = planTxt ? (planV && planV !== lastUro ? `〔${mmdd(planV.d)} 泌尿門診〕` : '') + clip(planTxt, 600) : '';
    return { no, cells: [c0, c1, c2, '', c4, c5, c6], or, base, adm: opts.adm || '' };
  }
  // 入院提醒（aplus-ext/remind.js，build 時一起打包成 HOXR）：從這列 7 格＋近兩年的就診原文找抗凝血藥、影像、灌藥／化療 course…；
  // 再加術後常規（k:'postop'，科內 Notion「泌尿科病房守則」：術後第幾天可拔 Foley 等）
  // 回傳 { list:[{k,need,msg}], row:Plan 欄後面加上「⚑」提醒行的新 row }；原本的 row 不改
  function remindOf(r, sections, opts = {}) {
    const R = typeof HOXR !== 'undefined' ? HOXR : (typeof require === 'function' ? require('../aplus-ext/remind.js') : null);
    if (!R || !r) return { list: [], row: r };
    const today = opts.today || new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
    const old = d => !d || (Date.parse(today) - Date.parse(d)) / 864e5 > 183;
    const far = d => d && (Date.parse(today) - Date.parse(d)) / 864e5 > 730;
    const inp = R.fromCells(r.cells, today);
    if (r.or && r.or[0] && r.or[0].date) inp.admit = r.or[0].date;
    inp.ops = [inp.ops, ...(r.or || []).map(o => (o.ops || []).join(' + '))].join('\n');
    visitsOf(sections).filter(v => !far(v.d)).forEach(v => inp.notes.push({ d: v.d, text: v.lines.join('\n'), old: old(v.d), src: v.kind }));
    // 術後常規（科內 Notion「泌尿科病房守則」）：Treatment 欄「M/D 術式」、刀表、近兩週手術病摘的術式與日期
    const ops = [...(R.opsOfCells ? R.opsOfCells(r.cells, today) : []), ...(r.or || []).filter(o => o.date).map(o => ({ d: o.date, name: (o.ops || []).join(' + ') })),
      ...visitsOf(sections).filter(v => v.d && (Date.parse(today) - Date.parse(v.d)) / 864e5 <= 21).flatMap(opsOf).filter(o => o.d)];
    const list = R.remind(inp).concat(R.postop ? R.postop({ today, ops }) : []);
    if (!list.length) return { list, row: r };
    const tail = list.map(x => '⚑ ' + x.msg).join('\n');
    const cells = r.cells.slice(); cells[6] = [cells[6], tail].filter(Boolean).join('\n');
    return { list, row: { ...r, cells } };
  }
  // 貼到交班網站「貼上整理好的交班文字」用：每欄一個【欄名】標記，網站照標記拆欄
  const rowText = r => r.cells.map((c, i) => `【${COLS[i]}】\n${c}`).join('\n');
  // 貼 Google 文件用：HTML 表格（一位一列，7 格）；格內換行用 <br>。字 12 pt、表格線黑色 1 pt，和交班單一致（不指定字型，沿用文件的）
  const rowsHtml = rows => '<table border="1" style="border-collapse:collapse;border:1pt solid #000">' + rows.map(r => '<tr>' + r.cells.map(c => `<td style="vertical-align:top;border:1pt solid #000;font-size:12pt"><span style="font-size:12pt">${String(c).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/\n/g, '<br>')}</span></td>`).join('') + '</tr>').join('') + '</table>';
  const rowsTsv = rows => rows.map(r => r.cells.map(c => '"' + String(c).replace(/"/g, '""') + '"').join('\t')).join('\n');

  return { remindOf, NOT_VISIT, kindOf, abbrOf, abbrList, build, row, rowText, rowsHtml, rowsTsv, COLS, fieldText, orListOf, admListOf, boardOrOf, ptag, labsOf, lastTwo, tpvOf, opsOf, basicsOf, visitsOf, trimDoc, admBrief, psaOf, shortOp, spOf, histOf, DEFAULT_PROMPT };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EPR_HANDOFF;

/* 研究表單 AI 填寫（EPR_FORM，純函式，node 可測：node test/epr-form-test.js）
   流程：病歷匯出書籤的「📊 研究用 Excel」抓完 → makeTask() 產生去識別的「AI 填表檔」（研究編號，不含病歷號）＋分開存的對照表
        → 院內 AI 網頁的「🤖 院內 AI」書籤（📊 研究表單）逐位病人 fillPatient()：
          · 規則欄位（日期、檢驗值、Gleason／分期等固定格式）程式直接抓，不給 AI；
          · AI 欄位只處理自由文字，每格都要附「文件編號＋病歷原句」，找不到填「未記載」，不准猜；
          · 沒原句、原句在病歷找不到、否定句／疑似、選項外、超出合理範圍、不同文件答案不同 → 標黃（flags）。
        → workbook() 輸出 Excel：研究表單（黃格）、出處、手填核對（隨機 20 位空白表）、欄位說明、說明。
        → compare()：手填 20 位和 AI 對答案，算各欄錯誤率。
   病人資料：AI 填表檔只有研究編號、就診日期與去識別後的病歷文字，只送院內 AI（chimei.org.tw）；這個檔不含任何人的代號。 */
(function (root) {
  const MISSING = '未記載';
  const DEFAULT_FORM = [
    '# 一行一欄：欄位名 | 方式 | 說明 | 類型',
    '# 方式：「規則:來源」＝程式直接抓（不經 AI）；「AI」＝院內 AI 從病歷原文抽，每格附原句',
    '# 類型：文字、日期、數字 0-100、選項 有/無/未記載',
    '# 規則來源：年齡@ADT（@首次、@ARPI）、性別、BMI、身高、體重、ADT、ARPI、追蹤起、追蹤迄、癌登分期、死亡註記、',
    '#   檢驗:PSA@ARPI前（@首次、@最近、@最低、@最高、@ADT前、@ARPI後首次…）、用藥開始:docetaxel、病理:Gleason（ISUP、pT、pN、cT、cN、M）',
    '年齡（ADT 開始） | 規則:年齡@ADT',
    '性別 | 規則:性別',
    'BMI | 規則:BMI',
    'ADT 開始日 | 規則:ADT',
    'ARPI 開始日 | 規則:ARPI',
    'PSA（ARPI 前最近一次） | 規則:檢驗:PSA@ARPI前',
    'PSA 最低值 | 規則:檢驗:PSA@最低',
    'Gleason score | 規則:病理:Gleason',
    'ISUP grade | 規則:病理:ISUP',
    '初診斷日期 | AI | 病理切片確診攝護腺癌的日期 | 日期',
    '骨轉移 | AI | 開始 ARPI 時有沒有骨轉移（骨掃描或影像） | 選項 有/無/疑似/未記載',
    '骨轉移數目 | AI | 開始 ARPI 時骨轉移病灶數，原文寫 >4、multiple 就照抄 | 文字',
    '內臟轉移 | AI | 有沒有肝、肺等內臟轉移 | 選項 有/無/疑似/未記載',
    'ECOG | AI | 開始 ARPI 前後的 ECOG 分數 | 數字 0-4',
    'CRPC 日期 | AI | 病歷第一次寫 CRPC 或 castration resistant 的日期 | 日期',
    '疾病進展日期 | AI | ARPI 治療後第一次寫到 progression（PSA 或影像）的日期 | 日期',
    '停用 ARPI 原因 | AI | 停藥或換藥的原因（進展、副作用、費用…），取最早一次 | 文字',
    '放射治療 | AI | 有沒有做過攝護腺或轉移處放射治療 | 選項 有/無/未記載',
    '化療 | AI | 有沒有用過 docetaxel 等化療 | 選項 有/無/未記載'
  ].join('\n');

  // ---------- 小工具 ----------
  const pad = (n, w) => String(n).padStart(w, '0');
  const nfkc = s => String(s == null ? '' : s).normalize('NFKC');
  function normDate(s) {
    const t = nfkc(s).trim();
    let m = /((?:19|20)\d{2})\s*[-/.年]\s*(1[0-2]|0?[1-9])\s*[-/.月]\s*(3[01]|[12]\d|0?[1-9])/.exec(t);
    if (m) return `${m[1]}-${pad(m[2], 2)}-${pad(m[3], 2)}`;
    m = /(?<!\d)((?:19|20)\d{2})(1[0-2]|0[1-9])(3[01]|[12]\d|0[1-9])(?!\d)/.exec(t);
    if (m) return `${m[1]}-${m[2]}-${m[3]}`;
    m = /(?<!\d)(1[01]\d|[4-9]\d)\s*[/.]\s*(1[0-2]|0?[1-9])\s*[/.]\s*(3[01]|[12]\d|0?[1-9])(?!\d)/.exec(t); // 民國 112/1/5
    if (m) return `${+m[1] + 1911}-${pad(m[2], 2)}-${pad(m[3], 2)}`;
    return '';
  }
  // 一段文字裡所有日期（M/D 用文件年份補）
  function datesIn(text, year) {
    const t = nfkc(text), out = new Set();
    const re = /((?:19|20)\d{2})\s*[-/.年]\s*(1[0-2]|0?[1-9])\s*[-/.月]\s*(3[01]|[12]\d|0?[1-9])|(?<!\d)((?:19|20)\d{2})(1[0-2]|0[1-9])(3[01]|[12]\d|0[1-9])(?!\d)|(?<![\d/.])(1[01]\d|[4-9]\d)[/.](1[0-2]|0?[1-9])[/.](3[01]|[12]\d|0?[1-9])(?![\d/.])|(?<![\d/.])(1[0-2]|0?[1-9])\/(3[01]|[12]\d|0?[1-9])(?![\d/])/g;
    let m;
    while ((m = re.exec(t))) {
      if (m[1]) out.add(`${m[1]}-${pad(m[2], 2)}-${pad(m[3], 2)}`);
      else if (m[4]) out.add(`${m[4]}-${m[5]}-${m[6]}`);
      else if (m[7]) out.add(`${+m[7] + 1911}-${pad(m[8], 2)}-${pad(m[9], 2)}`);
      else if (m[10] && year) out.add(`${year}-${pad(m[10], 2)}-${pad(m[11], 2)}`);
    }
    return out;
  }
  const yearsBetween = (a, b) => {
    const x = normDate(a), y = normDate(b);
    if (!x || !y) return '';
    let n = +y.slice(0, 4) - +x.slice(0, 4);
    if (y.slice(5) < x.slice(5)) n--;
    return n >= 0 && n < 120 ? String(n) : '';
  };
  // 比對原句用：全形轉半形、小寫、去掉空白與標點
  const squash = s => nfkc(s).toLowerCase().replace(/[\s"'`“”‘’「」『』()（）\[\]【】,，.。;；:：、!！?？\-–—_*…~·]/g, '');
  const isMissing = v => { const s = squash(v); return !s || /^(未記載|未載明|未提及|無資料|不詳|不明|na|nil|unknown|notdocumented|nd)$/.test(s); };
  const numsIn = s => (nfkc(s).match(/\d+(?:\.\d+)?/g) || []).map(Number);
  const NEG_RE = /\bno\b|\bnot\b|\bnone\b|\bwithout\b|\bdenie[sd]?\b|\bdeny\b|\bnegative\b|\bfree of\b|\babsent\b|\bnil\b|\(-\)|\bneg\b|無|沒有|否認|未見|未發現|陰性|排除/i;
  const UNSURE_RE = /\br\/o\b|rule out|\bsuspect|\bsuspicious|\bpossible|\bprobable|\blikely\b|equivocal|indeterminate|cannot be (?:excluded|ruled out)|疑似|可能|不排除|待排除|待確認|\?/i;
  const POS_RE = /^(有|是|yes|y|positive|陽性|present|\+|true)$/i;
  const YES = ['有', 'yes', 'y', '是', 'positive', '陽性', '+', 'present', 'true'];
  const NO = ['無', 'no', 'n', '否', 'negative', '陰性', 'absent', 'false', '沒有'];

  // ---------- 表單範本 ----------
  function parseType(t) {
    const s = String(t || '').trim();
    let m;
    if (!s || /^文字/.test(s)) return { kind: 'text' };
    if (/^日期/.test(s)) return { kind: 'date' };
    if ((m = /^數字\s*(?:(-?\d+(?:\.\d+)?)\s*[-~～]\s*(-?\d+(?:\.\d+)?))?/.exec(s))) return { kind: 'num', min: m[1] != null ? +m[1] : null, max: m[2] != null ? +m[2] : null };
    if ((m = /^選項\s*(.+)$/.exec(s))) return { kind: 'opt', opts: m[1].split(/[/／,，、]/).map(x => x.trim()).filter(Boolean) };
    return { kind: 'text' };
  }
  function parseForm(text) {
    const fields = [], errors = [], seen = new Set();
    String(text || '').split(/\r?\n/).forEach((line, i) => {
      const l = line.trim();
      if (!l || /^#/.test(l)) return;
      const p = l.split(/[|｜]/).map(x => x.trim());
      const name = p[0], how = p[1] || 'AI';
      if (!name) return;
      if (seen.has(name)) { errors.push(`第 ${i + 1} 行：欄位「${name}」重複`); return; }
      seen.add(name);
      let m;
      if ((m = /^規則\s*[:：]\s*(.+)$/.exec(how))) {
        const key = m[1].trim();
        if (!ruleKnown(key)) errors.push(`第 ${i + 1} 行：看不懂規則「${key}」`);
        fields.push({ name, how: 'rule', key, desc: p[2] || '', type: parseType(p[3]) });
      } else if (/^AI$/i.test(how)) {
        if (!p[2]) errors.push(`第 ${i + 1} 行：AI 欄位「${name}」要寫說明，AI 才知道要找什麼`);
        const type = parseType(p[3]);
        fields.push({ name, how: 'ai', desc: p[2] || name, type, pick: /最近|最後|最新|latest|last/i.test(p[2] || '') ? 'last' : 'first' });
      } else errors.push(`第 ${i + 1} 行：方式要寫「AI」或「規則:來源」，不是「${how}」`);
    });
    return { fields, errors };
  }

  // ---------- 去識別 ----------
  function deid(text, o) {
    o = o || {};
    let t = String(text == null ? '' : text)
      .split('\n').filter(l => !/^\s*(姓名|病人姓名|身分證(?:字)?號|身份證(?:字)?號|電話|手機|聯絡電話|住址|地址|通訊地址|緊急聯絡人)\s*[：:]/.test(l)).join('\n')
      .replace(/(?<![A-Za-z0-9])[A-Z][12]\d{8}(?!\d)/g, '[身分證號]')
      .replace(/(?<!\d)09\d{2}-?\d{3}-?\d{3}(?!\d)/g, '[電話]')
      .replace(/(?<!\d)0\d{1,2}-\d{6,8}(?!\d)/g, '[電話]');
    const no = String(o.no || '').trim();
    if (no.length >= 4) {
      t = t.split(no).join(o.id || '[病歷號]');
      const short = no.replace(/^0+/, '');
      if (short.length >= 5 && short !== no) t = t.replace(new RegExp('(?<!\\d)' + short + '(?!\\d)', 'g'), o.id || '[病歷號]');
    }
    if (o.name && o.name.length >= 2) t = t.split(o.name).join('○○○');
    return t;
  }

  // 病歷匯出研究擷取的結果 → AI 填表檔（去識別）＋對照表（分開存）
  function makeTask(rows, summaries, opt) {
    opt = opt || {};
    const prefix = opt.prefix || 'R', w = Math.max(3, String((summaries || []).length).length);
    const patients = [], key = [['研究編號', '病歷號']];
    (summaries || []).forEach((s, i) => {
      const id = prefix + pad(i + 1, w), no = String(s.no || '');
      const b = s.basics || {}, a = s.anchors || {};
      const dd = o => deid(o, { no, id });
      const docs = (rows || []).filter(r => String(r.no) === no && String(r.text || '').trim())
        .slice().sort((x, y) => (x.date || '9') < (y.date || '9') ? -1 : (x.date || '9') > (y.date || '9') ? 1 : 0)
        .map((r, j) => ({ d: 'D' + (j + 1), date: normDate(r.date) || '', type: r.type || '', src: dd(r.src || ''), text: dd(r.text) }));
      const first = (b.followUp || '').split('~')[0];
      patients.push({
        id,
        ages: { 首次: yearsBetween(b.birth, first), ADT: yearsBetween(b.birth, a.ADT), ARPI: yearsBetween(b.birth, a.ARPI) },
        sex: b.sex || '', bmi: b.bmi || '', height: b.height || '', weight: b.weight || '',
        anchors: { ADT: normDate(a.ADT) || '', ARPI: normDate(a.ARPI) || '' },
        followUp: b.followUp || '', stage: dd(b.stage || ''), death: dd(b.death || ''),
        labs: (s.labRows || []).map(l => ({ date: normDate(l.date) || '', item: l.item, val: String(l.val), src: dd(l.src || '') })),
        meds: (s.medRows || []).map(m => ({ name: m.name, start: normDate(m.start) || '', last: normDate(m.last) || '' })),
        docs
      });
      key.push([id, no]);
    });
    const keyCsv = '\ufeff' + key.map(r => r.map(c => /[",\n]/.test(c) ? '"' + String(c).replace(/"/g, '""') + '"' : c).join(',')).join('\r\n') + '\r\n';
    return { task: { kind: 'epr-form-task', v: 1, made: opt.now || new Date().toISOString(), n: patients.length, patients }, keyCsv, key };
  }

  // ---------- 規則欄位 ----------
  const PATH = {
    Gleason: { re: /(?:Gleason(?:\s*(?:score|sum|grade|pattern))?|\bGS)\s*[:：=]?\s*\(?\s*([3-5])\s*\+\s*([3-5])(?:\s*=\s*(\d{1,2}))?/i, val: m => `${m[1]}+${m[2]}=${m[3] || (+m[1] + +m[2])}` },
    ISUP: { re: /(?:ISUP|WHO)?\s*(?:Grade\s*Group|\bGG\b|ISUP\s*grade|ISUP)\s*[:：=]?\s*([1-5])(?!\d|\.\d)/i, val: m => m[1] },
    pT: { re: /(?<![A-Za-z])(y?pT(?:[0-4][abc]?|is|a|x))(?![A-Za-z0-9])/i, val: m => m[1].replace(/^(y?)pt/i, (x, y) => y + 'pT') },
    pN: { re: /(?<![A-Za-z])(y?pN[0-3x][abc]?)(?![A-Za-z0-9])/i, val: m => m[1].replace(/^(y?)pn/i, (x, y) => y + 'pN') },
    cT: { re: /(?<![A-Za-z])(cT(?:[0-4][abc]?|is|a|x))(?![A-Za-z0-9])/i, val: m => 'cT' + m[1].slice(2) },
    cN: { re: /(?<![A-Za-z])(cN[0-3x][abc]?)(?![A-Za-z0-9])/i, val: m => 'cN' + m[1].slice(2) },
    M: { re: /(?<![A-Za-z])([cp]?M(?:0|1[abc]?|x))(?![A-Za-z0-9])/, val: m => m[1].replace(/^[cp]/, '') }
  };
  const LAB_WHEN = /^(首次|最早|最近|最後|最低|最高|ADT前|ARPI前|ADT後首次|ARPI後首次)$/;
  function ruleKnown(key) {
    if (/^年齡@(首次|ADT|ARPI)$/.test(key)) return true;
    if (/^(性別|BMI|身高|體重|ADT|ARPI|追蹤起|追蹤迄|癌登分期|死亡註記)$/.test(key)) return true;
    let m;
    if ((m = /^檢驗\s*[:：]\s*([^@]+)@(.+)$/.exec(key))) return LAB_WHEN.test(m[2].trim());
    if (/^用藥開始\s*[:：]\s*.+$/.test(key)) return true;
    if ((m = /^病理\s*[:：]\s*(.+)$/.exec(key))) return !!PATH[m[1].trim()];
    return false;
  }
  const cell = (val, how, extra) => Object.assign({ val: val === '' || val == null ? MISSING : String(val), how, d: '', date: '', type: '', quote: '', flags: [] }, extra || {});
  // 在病歷文件裡找一段，回傳那一句（前後最多 80 字）
  function sentence(text, idx, len) {
    const t = String(text);
    let s = t.lastIndexOf('\n', idx) + 1, e = t.indexOf('\n', idx + len); if (e < 0) e = t.length;
    s = Math.max(s, idx - 80); e = Math.min(e, idx + len + 80);
    return t.slice(s, e).trim();
  }
  function ruleValue(f, pt) {
    const key = f.key;
    let m;
    if ((m = /^年齡@(.+)$/.exec(key))) return cell((pt.ages || {})[m[1]] || '', 'rule', { quote: '由生日與' + (m[1] === '首次' ? '第一次就診日' : m[1] + ' 開始日') + '計算' });
    const simple = { 性別: pt.sex, BMI: pt.bmi, 身高: pt.height, 體重: pt.weight, ADT: (pt.anchors || {}).ADT, ARPI: (pt.anchors || {}).ARPI, 追蹤起: (pt.followUp || '').split('~')[0].trim(), 追蹤迄: ((pt.followUp || '').split('~')[1] || '').trim(), 癌登分期: pt.stage, 死亡註記: pt.death };
    if (key in simple) return cell(simple[key] || '', 'rule', { quote: key === 'ADT' || key === 'ARPI' ? '病歷匯出研究擷取的開始日（輸入或用藥推估）' : '病歷基本資料' });
    if ((m = /^檢驗\s*[:：]\s*([^@]+)@(.+)$/.exec(key))) {
      const item = m[1].trim().toLowerCase(), when = m[2].trim();
      const labs = (pt.labs || []).filter(l => String(l.item).toLowerCase() === item && l.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
      const num = l => parseFloat(String(l.val).replace(/[<>,]/g, ''));
      let pick = null; const flags = [];
      const anc = (pt.anchors || {})[/ADT/.test(when) ? 'ADT' : 'ARPI'];
      if (/首次|最早/.test(when) && !/後首次/.test(when)) pick = labs[0];
      else if (/最近|最後/.test(when)) pick = labs[labs.length - 1];
      else if (/最低|最高/.test(when)) { const ok = labs.filter(l => !isNaN(num(l))); pick = ok.reduce((p, l) => !p || (when === '最低' ? num(l) < num(p) : num(l) > num(p)) ? l : p, null); }
      else if (/前$/.test(when)) {
        if (!anc) return cell('', 'rule', { flags: ['沒有 ' + (/ADT/.test(when) ? 'ADT' : 'ARPI') + ' 開始日，算不出來'] });
        pick = labs.filter(l => l.date <= anc).pop();
        if (pick && (new Date(anc) - new Date(pick.date)) > 92 * 864e5) flags.push(`離開始日超過 3 個月（${pick.date}）`);
      } else if (/後首次$/.test(when)) {
        if (!anc) return cell('', 'rule', { flags: ['沒有開始日，算不出來'] });
        pick = labs.find(l => l.date > anc);
      }
      if (!pick) return cell('', 'rule');
      return cell(pick.val, 'rule', { date: pick.date, d: pick.src, quote: `${pick.item} ${pick.val}（${pick.date}）`, flags });
    }
    if ((m = /^用藥開始\s*[:：]\s*(.+)$/.exec(key))) {
      let re; try { re = new RegExp(m[1].trim(), 'i'); } catch (e) { re = new RegExp(m[1].trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i'); }
      const hit = (pt.meds || []).filter(x => re.test(x.name) && x.start).sort((a, b) => a.start < b.start ? -1 : 1)[0];
      return hit ? cell(hit.start, 'rule', { quote: `${hit.name}：${hit.start} 開始（用藥紀錄）` }) : cell('', 'rule');
    }
    if ((m = /^病理\s*[:：]\s*(.+)$/.exec(key))) {
      const P = PATH[m[1].trim()]; if (!P) return cell('', 'rule', { flags: ['看不懂規則'] });
      const hits = [];
      for (const d of pt.docs || []) {
        const re = new RegExp(P.re.source, P.re.flags.includes('g') ? P.re.flags : P.re.flags + 'g');
        let x;
        while ((x = re.exec(d.text))) { hits.push({ val: P.val(x), d, quote: sentence(d.text, x.index, x[0].length) }); if (x[0].length === 0) re.lastIndex++; }
      }
      if (!hits.length) return cell('', 'rule');
      const first = hits[0];
      const other = [...new Set(hits.map(h => h.val))].filter(v => v !== first.val);
      return cell(first.val, 'rule', { d: first.d.d, date: first.d.date, type: first.d.type, quote: first.quote, flags: other.length ? [`病歷還有不同的值：${other.slice(0, 4).join('、')}（取最早的）`] : [] });
    }
    return cell('', 'rule', { flags: ['看不懂規則'] });
  }

  // ---------- 給院內 AI 的 prompt ----------
  function chunks(docs, max) {
    max = max || 12000;
    const out = []; let cur = [], len = 0;
    for (const d of docs || []) {
      const t = String(d.text || '');
      const parts = [];
      for (let i = 0; i < t.length || i === 0; i += max - 300) parts.push(t.slice(i, i + max - 300));
      parts.forEach((p, k) => {
        const piece = Object.assign({}, d, { text: p, part: parts.length > 1 ? `${k + 1}/${parts.length}` : '' });
        const l = p.length + 60;
        if (cur.length && len + l > max) { out.push(cur); cur = []; len = 0; }
        cur.push(piece); len += l;
      });
    }
    if (cur.length) out.push(cur);
    return out;
  }
  function typeHint(t) {
    if (t.kind === 'date') return '日期，寫成 YYYY-MM-DD';
    if (t.kind === 'num') return '數字' + (t.min != null ? `（${t.min}～${t.max}）` : '') + '，只填數字';
    if (t.kind === 'opt') return '只能填：' + t.opts.join('／');
    return '文字，照病歷用語';
  }
  function prompt(fields, docs) {
    return '你是臨床研究資料擷取助手。下面是同一位病人的病歷文件，每份前面有編號，例如 [D1]。請依「欄位清單」逐欄擷取。\n'
      + '規則：\n'
      + '1. 只能根據下面的文件原文，不准推測、不准用醫學常識補值。文件裡找不到就填「未記載」，文件編號和原句留空。\n'
      + '2. 每個值都要附上出自哪份文件（例如 D3），以及病歷裡的原句，原句一字不改照抄，最多 150 字。\n'
      + '3. 小心否定句和不確定的寫法：「no」「not」「denied」「negative」「(-)」「無」「沒有」「未見」是沒有；「r/o」「suspect」「possible」「疑似」「可能」是不確定，不能填成「有」，有「疑似」選項就填疑似。\n'
      + '4. 有選項的欄位只能填選項之一；日期寫成 YYYY-MM-DD；數字欄只填數字。\n'
      + '5. 同一欄在不同時間有不同的值，依欄位說明挑；說明沒講就取最早的。\n'
      + '6. 每欄一行，欄位名照抄，不要多寫說明，不要用 Markdown，格式：\n'
      + '欄位名｜值｜文件編號｜原句\n\n'
      + '欄位清單：\n' + fields.map(f => `- ${f.name}：${f.desc}（${typeHint(f.type)}）`).join('\n')
      + '\n\n文件：\n' + docs.map(d => `[${d.d}] ${d.date || '日期不明'} ${d.type}${d.part ? `（第 ${d.part} 段）` : ''}\n${d.text}`).join('\n\n');
  }
  function parseAnswer(text, fields) {
    const got = {};
    const names = fields.map(f => f.name);
    const find = n => { const k = squash(n); return names.find(x => squash(x) === k) || names.find(x => k && (squash(x).startsWith(k) || k.startsWith(squash(x)))); };
    let t = String(text || '').replace(/\r/g, '');
    // 有些模型會回 JSON
    const j = /\[[\s\S]*\]|\{[\s\S]*\}/.exec(t);
    if (j && !/[|｜]/.test(t.split('\n').find(l => l.trim()) || '')) {
      try {
        let o = JSON.parse(j[0]);
        if (!Array.isArray(o)) o = Object.keys(o).map(k => Object.assign({ 欄位: k }, typeof o[k] === 'object' ? o[k] : { 值: o[k] }));
        o.forEach(r => { const n = find(r.欄位 || r.field || r.name || ''); if (n) got[n] = { val: String(r.值 ?? r.value ?? ''), d: String(r.文件編號 ?? r.doc ?? ''), quote: String(r.原句 ?? r.quote ?? '') }; });
        if (Object.keys(got).length) return got;
      } catch (e) {}
    }
    for (const raw of t.split('\n')) {
      const l = raw.replace(/^\s*(?:[-*•]|\d+[.)、])\s*/, '').replace(/\*\*/g, '').trim();
      if (!/[|｜]/.test(l)) continue;
      const p = l.split(/\s*[|｜]\s*/);
      const n = find(p[0]);
      if (!n || got[n]) continue;
      const d = (/D\d+/i.exec(p[2] || '') || [''])[0].toUpperCase();
      got[n] = { val: (p[1] || '').trim(), d, quote: p.slice(3).join('｜').trim().replace(/^[「"]|[」"]$/g, '') };
    }
    return got;
  }

  // ---------- 核對 ----------
  function optMatch(val, opts) {
    const v = squash(val);
    const hit = opts.find(o => squash(o) === v);
    if (hit) return hit;
    if (YES.includes(v)) return opts.find(o => YES.includes(squash(o)));
    if (NO.includes(v)) return opts.find(o => NO.includes(squash(o)));
    return null;
  }
  function locate(quote, docs, prefer) {
    const parts = String(quote).split(/…|\.\.\./).map(squash).filter(x => x.length >= 4);
    if (!parts.length) return null;
    const has = d => { const s = squash(d.text); return parts.every(p => s.includes(p)); };
    const p = docs.find(d => d.d === prefer);
    if (p && has(p)) return p;
    return docs.find(has) || null;
  }
  // 一個 AI 回答 → 一格（含標黃原因）
  function check(f, ans, docs) {
    if (!ans) return cell('', 'ai', { flags: ['AI 沒有回答這欄'] });
    let val = String(ans.val || '').trim();
    if (isMissing(val)) return cell('', 'ai');
    const flags = [];
    const quote = String(ans.quote || '').trim();
    let doc = null;
    if (!quote || isMissing(quote)) flags.push('沒有附病歷原句');
    else {
      doc = locate(quote, docs, ans.d);
      if (!doc) flags.push('原句在病歷裡找不到（可能是 AI 自己寫的）');
      else if (ans.d && doc.d !== ans.d) flags.push(`文件編號寫 ${ans.d}，原句其實在 ${doc.d}`);
    }
    const t = f.type || { kind: 'text' };
    if (t.kind === 'opt') {
      const o = optMatch(val, t.opts);
      if (o) val = o; else flags.push('不是選項之一：' + t.opts.join('／'));
    }
    if (t.kind === 'num') {
      const n = numsIn(val);
      if (!n.length) flags.push('不是數字');
      else {
        if (t.min != null && (n[0] < t.min || n[0] > t.max)) flags.push(`超出合理範圍 ${t.min}～${t.max}`);
        if (quote && !n.every(x => numsIn(quote).includes(x))) flags.push('數字在原句裡找不到');
      }
    }
    if (t.kind === 'date') {
      const dv = normDate(val);
      if (!dv) flags.push('看不出是日期');
      else {
        val = dv;
        const y = +dv.slice(0, 4), today = new Date().toISOString().slice(0, 10);
        if (y < 1900 || dv > today) flags.push('日期不合理');
        const docDate = doc ? doc.date : '';
        if (quote && dv !== docDate && !datesIn(quote, (docDate || dv).slice(0, 4)).has(dv)) flags.push('日期在原句和文件日期都對不上');
      }
    }
    const positive = POS_RE.test(squash(val)) || (t.kind === 'opt' && YES.includes(squash(val)));
    if (positive && quote && NEG_RE.test(quote)) flags.push('原句有否定詞，請確認是不是「沒有」');
    if (positive && quote && UNSURE_RE.test(quote)) flags.push('原句是疑似／不確定的寫法');
    return cell(val, 'ai', { d: doc ? doc.d : (ans.d || ''), date: doc ? doc.date : '', type: doc ? doc.type : '', quote, flags });
  }
  // 好幾段文件各問一次 → 合成一格
  function merge(f, cells) {
    const got = cells.filter(c => !isMissing(c.val));
    if (!got.length) {
      const silent = cells.length && cells.every(c => c.flags.length);
      return cell('', 'ai', { flags: silent ? [...new Set(cells.flatMap(c => c.flags))] : [] });
    }
    const key = c => f.type && f.type.kind === 'date' ? normDate(c.val) || squash(c.val) : f.type && f.type.kind === 'num' ? String(numsIn(c.val)[0]) : squash(c.val);
    const sorted = got.slice().sort((a, b) => (a.date || '9') < (b.date || '9') ? -1 : (a.date || '9') > (b.date || '9') ? 1 : 0);
    // 有原句、沒標黃的優先
    const clean = sorted.filter(c => !c.flags.length);
    const pool = clean.length ? clean : sorted;
    const pick = f.pick === 'last' ? pool[pool.length - 1] : pool[0];
    const distinct = [...new Map(sorted.map(c => [key(c), c])).values()];
    const out = Object.assign({}, pick, { flags: pick.flags.slice() });
    if (distinct.length > 1) out.flags.push('不同文件答案不同：' + distinct.slice(0, 4).map(c => `${c.val}（${c.d || '?'}${c.date ? ' ' + c.date : ''}）`).join('／'));
    return out;
  }

  // 一位病人：規則欄位直接算，AI 欄位分段問院內 AI。ask(prompt) → Promise<回覆文字>
  async function fillPatient(pt, fields, ask, opt) {
    opt = opt || {};
    const cells = {}, errors = [];
    fields.filter(f => f.how === 'rule').forEach(f => { cells[f.name] = ruleValue(f, pt); });
    const ai = fields.filter(f => f.how === 'ai');
    let asks = 0;
    if (ai.length) {
      const docs = pt.docs || [];
      if (!docs.length) ai.forEach(f => { cells[f.name] = cell('', 'ai', { flags: ['這位沒有病歷文件'] }); });
      else {
        const parts = chunks(docs, opt.max);
        const per = {}; ai.forEach(f => { per[f.name] = []; });
        for (let i = 0; i < parts.length; i++) {
          if (opt.stopped && opt.stopped()) { errors.push('已停止'); break; }
          if (opt.progress) opt.progress(i + 1, parts.length);
          let ans = null;
          try { ans = parseAnswer(await ask(prompt(ai, parts[i])), ai); asks++; }
          catch (e) { errors.push(`第 ${i + 1} 段：${e && e.message || e}`); ai.forEach(f => per[f.name].push(cell('', 'ai', { flags: ['院內 AI 沒有回覆：' + (e && e.message || e)] }))); continue; }
          ai.forEach(f => per[f.name].push(check(f, ans[f.name], docs)));
        }
        ai.forEach(f => { cells[f.name] = per[f.name].length ? merge(f, per[f.name]) : cell('', 'ai', { flags: ['沒有問到（已停止）'] }); });
      }
    }
    return { id: pt.id, cells, errors, asks };
  }

  // 隨機抽 n 位（同一個 seed 每次抽到一樣）
  function sample(ids, n, seed) {
    let h = 2166136261; for (const c of String(seed || 'epr')) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); }
    const rnd = () => { h += 0x6D2B79F5; let t = h; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const a = ids.slice();
    for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
    return a.slice(0, n == null ? 20 : n).sort();
  }

  // ---------- Excel ----------
  const xmlEsc = s => String(s == null ? '' : s).replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  const colName = i => { let s = ''; i++; while (i) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
  // table：二維陣列，格子可以是字串或 {v, s}（s：1 粗體 2 換行 3 黃底）
  function sheetXml(table, widths) {
    const rows = table.map((r, ri) => `<row r="${ri + 1}">` + r.map((c, ci) => {
      const o = c && typeof c === 'object' ? c : { v: c };
      const s = o.s != null ? o.s : ri === 0 ? 1 : 2;
      return `<c r="${colName(ci)}${ri + 1}" t="inlineStr" s="${s}"><is><t xml:space="preserve">${xmlEsc(String(o.v == null ? '' : o.v).slice(0, 32000))}</t></is></c>`;
    }).join('') + '</row>').join('');
    const cols = widths ? '<cols>' + widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" customWidth="1"/>`).join('') + '</cols>' : '';
    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><sheetViews><sheetView workbookViewId="0"><pane xSplit="1" ySplit="1" topLeftCell="B2" activePane="bottomRight" state="frozen"/></sheetView></sheetViews>${cols}<sheetData>${rows}</sheetData></worksheet>`;
  }
  function xlsxFiles(sheets) {
    const ct = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((s, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('')}</Types>`;
    const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/></Relationships>`;
    const wb = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>${sheets.map((s, i) => `<sheet name="${xmlEsc(s.name)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join('')}</sheets></workbook>`;
    const wbr = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${sheets.map((s, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('')}<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`;
    const st = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"><fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts><fills count="3"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FFFFF2A8"/><bgColor indexed="64"/></patternFill></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="4"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf><xf numFmtId="0" fontId="0" fillId="2" borderId="0" xfId="0" applyFill="1" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;
    return [
      { name: '[Content_Types].xml', text: ct }, { name: '_rels/.rels', text: rels }, { name: 'xl/workbook.xml', text: wb },
      { name: 'xl/_rels/workbook.xml.rels', text: wbr }, { name: 'xl/styles.xml', text: st },
      ...sheets.map((s, i) => ({ name: `xl/worksheets/sheet${i + 1}.xml`, text: sheetXml(s.table, s.widths) }))
    ];
  }
  // results：fillPatient 的結果陣列
  function workbook(results, fields, opt) {
    opt = opt || {};
    const names = fields.map(f => f.name);
    const form = [['研究編號', ...names]], src = [['研究編號', '欄位', '值', '怎麼抓', '文件', '文件日期', '文件類型', '原句／依據', '要確認的原因']];
    const yellow = {}, missing = {};
    for (const r of results) {
      form.push([r.id, ...names.map(n => {
        const c = r.cells[n] || cell('', '');
        if (c.flags.length) yellow[n] = (yellow[n] || 0) + 1;
        if (isMissing(c.val)) missing[n] = (missing[n] || 0) + 1;
        return c.flags.length ? { v: c.val, s: 3 } : c.val;
      })]);
      names.forEach(n => {
        const c = r.cells[n] || cell('', '');
        const y = c.flags.length ? 3 : 2;
        src.push([r.id, n, { v: c.val, s: y }, c.how === 'rule' ? '規則' : 'AI', c.d, c.date, c.type, c.quote, { v: c.flags.join('；'), s: y }]);
      });
    }
    const pickIds = sample(results.map(r => r.id), opt.check == null ? 20 : opt.check, opt.seed);
    const manual = [['研究編號', ...names], ...pickIds.map(id => [id, ...names.map(() => '')])];
    const fdef = [['欄位', '怎麼抓', '說明／規則', '類型', '標黃格數', '未記載格數'], ...fields.map(f => [f.name, f.how === 'rule' ? '規則（程式直接抓）' : 'AI（附原句）', f.how === 'rule' ? f.key : f.desc, f.how === 'rule' ? '' : typeHint(f.type), String(yellow[f.name] || 0), String(missing[f.name] || 0)])];
    const errs = results.filter(r => r.errors && r.errors.length).map(r => `${r.id}：${r.errors.join('；')}`);
    const info = [['說明'], ...[
      `產生時間：${opt.now || new Date().toISOString().slice(0, 16).replace('T', ' ')}，共 ${results.length} 位。`,
      '「研究表單」：一位一列，黃底的格子是程式覺得要人看的（沒有原句、原句在病歷找不到、否定或疑似的寫法、不是選項、超出範圍、不同文件答案不同），只要看黃的就好；原因在「出處」工作表最後一欄。',
      '「出處」：每一格的值、出自哪份文件（D 編號、日期、類型）和病歷原句。規則欄位是程式直接抓的（日期、檢驗值、Gleason、分期）。',
      '「未記載」＝病歷裡找不到，AI 不准猜。',
      `「手填核對」：隨機抽的 ${pickIds.length} 位，請自己看病歷填（沒寫的填「未記載」或留空），存檔後到科務入口「院內小工具 › 🤖 院內 AI › 📊 研究表單」上傳這個檔案對答案，會算出每一欄的錯誤率；錯誤率高的欄位改回人工收。`,
      '研究編號和病歷號的對照表在病歷匯出時另外下載，請和這份分開存。',
      '用病歷做研究，資料收集要先通過 IRB。AI 只是草稿，結果要自己核對。',
      ...(errs.length ? ['院內 AI 沒有回覆的段落：', ...errs] : [])
    ].map(x => [x])];
    return xlsxFiles([
      { name: '研究表單', table: form, widths: [10, ...names.map(n => Math.min(30, Math.max(10, n.length * 2 + 4)))] },
      { name: '出處', table: src, widths: [10, 18, 18, 8, 6, 12, 14, 70, 40] },
      { name: '手填核對', table: manual, widths: [10, ...names.map(n => Math.min(30, Math.max(10, n.length * 2 + 4)))] },
      { name: '欄位說明', table: fdef, widths: [20, 18, 50, 24, 10, 10] },
      { name: '說明', table: info, widths: [120] }
    ]);
  }

  // ---------- ZIP（不壓縮 store）----------
  const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
  const crc32 = u => { let c = 0xFFFFFFFF; for (let i = 0; i < u.length; i++) c = CRC[(c ^ u[i]) & 0xFF] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  function zip(files) {
    const enc = new TextEncoder(), parts = [], cen = []; let off = 0;
    for (const f of files) {
      const nm = enc.encode(f.name), data = f.data || enc.encode(f.text || ''), crc = crc32(data);
      const L = new DataView(new ArrayBuffer(30));
      L.setUint32(0, 0x04034b50, true); L.setUint16(4, 20, true); L.setUint16(6, 0x0800, true); L.setUint32(14, crc, true); L.setUint32(18, data.length, true); L.setUint32(22, data.length, true); L.setUint16(26, nm.length, true);
      parts.push(new Uint8Array(L.buffer), nm, data);
      const C = new DataView(new ArrayBuffer(46));
      C.setUint32(0, 0x02014b50, true); C.setUint16(4, 20, true); C.setUint16(6, 20, true); C.setUint16(8, 0x0800, true); C.setUint32(16, crc, true); C.setUint32(20, data.length, true); C.setUint32(24, data.length, true); C.setUint16(28, nm.length, true); C.setUint32(42, off, true);
      cen.push(new Uint8Array(C.buffer), nm);
      off += 30 + nm.length + data.length;
    }
    const csz = cen.reduce((a, b) => a + b.length, 0), E = new DataView(new ArrayBuffer(22));
    E.setUint32(0, 0x06054b50, true); E.setUint16(8, files.length, true); E.setUint16(10, files.length, true); E.setUint32(12, csz, true); E.setUint32(16, off, true);
    const all = [...parts, ...cen, new Uint8Array(E.buffer)], out = new Uint8Array(all.reduce((a, b) => a + b.length, 0));
    let p = 0; for (const a of all) { out.set(a, p); p += a.length; }
    return out;
  }
  async function inflateRaw(u) {
    if (typeof DecompressionStream === 'undefined') throw new Error('這個瀏覽器讀不了壓縮過的 Excel，請另存成 CSV 或直接複製貼上');
    const s = new Blob([u]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(s).arrayBuffer());
  }
  async function unzip(bytes) {
    const u = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes), v = new DataView(u.buffer, u.byteOffset, u.byteLength), dec = new TextDecoder();
    let e = u.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
    if (e < 0) throw new Error('不是 Excel（xlsx）檔');
    const n = v.getUint16(e + 10, true); let p = v.getUint32(e + 16, true); const out = {};
    for (let i = 0; i < n; i++) {
      const method = v.getUint16(p + 10, true), csz = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
      const name = dec.decode(u.subarray(p + 46, p + 46 + nl));
      const ds = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = u.subarray(ds, ds + csz);
      out[name] = method === 0 ? raw : method === 8 ? await inflateRaw(raw) : null;
      p += 46 + nl + xl + cl;
    }
    return out;
  }
  const unXml = s => String(s).replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&amp;/g, '&');
  const tText = x => (String(x).match(/<t[^>]*>[\s\S]*?<\/t>|<t[^>]*\/>/g) || []).map(t => unXml(t.replace(/<t[^>]*\/>/, '').replace(/^<t[^>]*>|<\/t>$/g, ''))).join('');
  // 讀 xlsx → { 工作表名稱: 二維陣列 }
  async function readXlsx(bytes) {
    const f = await unzip(bytes), dec = new TextDecoder(), txt = k => f[k] ? dec.decode(f[k]) : '';
    const ss = (txt('xl/sharedStrings.xml').match(/<si>[\s\S]*?<\/si>/g) || []).map(si => tText(si.replace(/<rPh[\s\S]*?<\/rPh>/g, '')));
    const rels = {}; (txt('xl/_rels/workbook.xml.rels').match(/<Relationship [^>]*>/g) || []).forEach(r => { const id = /Id="([^"]+)"/.exec(r), t = /Target="([^"]+)"/.exec(r); if (id && t) rels[id[1]] = t[1].replace(/^\/?xl\//, '').replace(/^\//, ''); });
    const out = {};
    for (const s of txt('xl/workbook.xml').match(/<sheet [^>]*>/g) || []) {
      const name = unXml((/name="([^"]*)"/.exec(s) || [])[1] || ''), rid = (/r:id="([^"]+)"/.exec(s) || [])[1];
      const xml = txt('xl/' + (rels[rid] || ''));
      const rows = [];
      (xml.match(/<row[^>]*>[\s\S]*?<\/row>|<row[^>]*\/>/g) || []).forEach((row, ri) => {
        const rn = +((/<row[^>]*\br="(\d+)"/.exec(row) || [])[1] || ri + 1) - 1, arr = [];
        (row.match(/<c [^>]*\/>|<c [^>]*>[\s\S]*?<\/c>/g) || []).forEach((c, ci) => {
          const ref = (/\br="([A-Z]+)\d+"/.exec(c) || [])[1];
          let col = ci; if (ref) { col = 0; for (const ch of ref) col = col * 26 + ch.charCodeAt(0) - 64; col--; }
          const t = (/\bt="([^"]+)"/.exec(c) || [])[1], vv = /<v>([\s\S]*?)<\/v>/.exec(c);
          arr[col] = t === 's' ? ss[+(vv && vv[1])] || '' : t === 'inlineStr' ? tText(c) : vv ? unXml(vv[1]) : '';
        });
        rows[rn] = Array.from(arr, x => x == null ? '' : x);
      });
      out[name] = Array.from(rows, r => r || []);
    }
    return out;
  }
  // 從 Excel 複製貼上（tab 分隔）或 CSV
  function parseTable(text) {
    const t = String(text || '').replace(/^\ufeff/, '').replace(/\r\n?/g, '\n').replace(/\n+$/, '');
    if (!t.trim()) return [];
    const sep = t.split('\n')[0].includes('\t') ? '\t' : ',';
    const rows = []; let row = [], f = '', q = false;
    for (let i = 0; i < t.length; i++) {
      const ch = t[i];
      if (q) { if (ch === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += ch; continue; }
      if (ch === '"' && f === '') q = true;
      else if (ch === sep) { row.push(f); f = ''; }
      else if (ch === '\n') { row.push(f); rows.push(row); row = []; f = ''; }
      else f += ch;
    }
    row.push(f); rows.push(row);
    return rows;
  }

  // ---------- 對答案 ----------
  function serialDate(s) { const n = +s; if (!/^\d{5}(?:\.0+)?$/.test(String(s).trim()) || n < 20000 || n > 80000) return ''; return new Date(Date.UTC(1899, 11, 30) + n * 864e5).toISOString().slice(0, 10); }
  function canon(v) {
    let s = nfkc(v).trim();
    if (isMissing(s) || /^[-—–]$/.test(s)) return '';
    const sq = squash(s);
    if (YES.includes(sq)) return '有';
    if (NO.includes(sq)) return '無';
    const d = normDate(s); if (d && s.replace(/[\d\s/.\-年月日]/g, '') === '') return d;
    return sq;
  }
  function same(a, b) {
    const x = canon(a), y = canon(b);
    if (x === y) return true;
    if (!x || !y) return false;
    const sx = serialDate(a), sy = serialDate(b);
    if ((sx && sx === y) || (sy && sy === x)) return true;
    const num = v => { const m = /^\s*([<>≤≥]?)\s*(-?\d+(?:\.\d+)?)\s*[a-zμ/%]*\s*$/i.exec(nfkc(v)); return m ? m[1] + (+m[2]) : null; };
    const nx = num(a), ny = num(b);
    return nx != null && nx === ny;
  }
  // manual、ai：二維陣列（第一列是標題，有「研究編號」欄）
  function compare(manual, ai, opt) {
    opt = opt || {};
    const th = opt.threshold == null ? 0.1 : opt.threshold;
    const keyIdx = h => { const i = h.findIndex(x => /研究編號|study\s*id/i.test(String(x))); return i < 0 ? 0 : i; };
    const mh = (manual[0] || []).map(x => String(x).trim()), ah = (ai[0] || []).map(x => String(x).trim());
    const mk = keyIdx(mh), ak = keyIdx(ah);
    const names = mh.filter((n, i) => i !== mk && n && ah.includes(n));
    const aiBy = new Map(ai.slice(1).filter(r => String(r[ak] || '').trim()).map(r => [String(r[ak]).trim(), r]));
    const stat = names.map(n => ({ name: n, n: 0, ok: 0, miss: 0, extra: 0, diff: 0 }));
    const diffs = [], ids = [], notFound = [];
    for (const r of manual.slice(1)) {
      const id = String(r[mk] || '').trim();
      if (!id || !mh.some((n, i) => i !== mk && String(r[i] || '').trim())) continue;
      const a = aiBy.get(id); if (!a) { notFound.push(id); continue; }
      ids.push(id);
      names.forEach((n, k) => {
        const mv = r[mh.indexOf(n)] || '', av = a[ah.indexOf(n)] || '', s = stat[k];
        s.n++;
        if (same(mv, av)) { s.ok++; return; }
        const kind = !canon(av) ? 'miss' : !canon(mv) ? 'extra' : 'diff';
        s[kind]++;
        diffs.push({ id, field: n, manual: String(mv), ai: String(av), kind: { miss: 'AI 漏抓', extra: 'AI 多填', diff: '值不同' }[kind] });
      });
    }
    stat.forEach(s => { s.rate = s.n ? (s.n - s.ok) / s.n : 0; s.advice = !s.n ? '沒有資料' : s.rate > th ? '建議改回人工' : 'AI 可用（仍要看黃格）'; });
    const tot = stat.reduce((a, s) => ({ n: a.n + s.n, ok: a.ok + s.ok }), { n: 0, ok: 0 });
    return { fields: stat, diffs, ids, notFound, threshold: th, overall: tot.n ? (tot.n - tot.ok) / tot.n : 0 };
  }
  // 從同一個 xlsx 的「研究表單」與「手填核對」對答案
  async function compareXlsx(bytes, opt) {
    const wb = await readXlsx(bytes);
    const ai = wb['研究表單'], manual = wb['手填核對'];
    if (!ai || !manual) throw new Error('這個檔案沒有「研究表單」和「手填核對」兩張工作表，請上傳院內 AI 填好的那份 Excel');
    return compare(manual, ai, opt);
  }

  // ---------- 病歷頁 → 院內 AI 分頁直接傳（不用下載上傳檔案）----------
  // 病歷頁按鈕 window.open(AI_PAGE)；使用者在那個分頁點「🤖 院內 AI」書籤，書籤送 {haiForm:'ready'} 給 opener，
  // 病歷頁只在來源是 AI_ORIGIN、而且是自己開的那個分頁時，才用 postMessage(…, AI_ORIGIN) 把填表檔傳過去。
  const AI_ORIGIN = 'https://intraportal.chimei.org.tw';
  const AI_PAGE = AI_ORIGIN + '/aoaigenir/';
  const isChimei = o => /^https?:\/\/([a-z0-9-]+\.)*chimei\.org\.tw(:\d+)?$/i.test(String(o || ''));
  const isTask = t => !!(t && t.kind === 'epr-form-task' && Array.isArray(t.patients));

  const F = { AI_ORIGIN, AI_PAGE, isChimei, isTask, MISSING, DEFAULT_FORM, parseForm, parseType, deid, makeTask, ruleValue, ruleKnown, chunks, prompt, parseAnswer, check, merge, fillPatient, sample, workbook, xlsxFiles, zip, unzip, readXlsx, parseTable, compare, compareXlsx, normDate, datesIn, isMissing, canon, same, crc32 };
  if (typeof module !== 'undefined' && module.exports) module.exports = F;
  root.EPR_FORM = F;
})(typeof window !== 'undefined' ? window : globalThis);

// EPR 病歷匯出 — content script（外掛模式）／書籤模式共用核心
(() => {
  const TAG = '__EPR_CAPTURE__';
  const IS_TOP = window === window.top;
  // 外掛模式 = 有 chrome.runtime.id；書籤模式 = 沒有（由 build.js 打包成書籤）
  const HAS_EXT = typeof chrome !== 'undefined' && !!(chrome.runtime && chrome.runtime.id);
  // 版本：build.js 會把下面的字換成打包時間；外掛直接載入 content.js 時改顯示外掛版本
  const EPR_BUILD = "2026.12.26 00:15";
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

})();