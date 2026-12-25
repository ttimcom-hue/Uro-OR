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
