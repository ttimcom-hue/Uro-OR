// 研究擷取：把抓到的病歷（各就診、明細按鈕、各區塊）依「規則」切成一份一份文件，
// 一份文件一列（病歷號、日期、文件類型、全文），輸出成 Excel（.xlsx）。
// 純函式、不碰頁面，可在 node 測試：node test/epr-research-test.js
const EPR_RESEARCH = (() => {
  // 規則：一行一種文件。欄位用「|」分隔：
  //   文件類型 | 找哪裡 | 時間範圍 | 只留含這些字的（空白＝全部） | 必抓
  // 找哪裡：「類別:門診」＝整筆門診就診（可加「科別:泌尿」只收該科）；「內文:a/b」＝內文提到的句子；其他字＝比對區塊標題（■ …）、明細按鈕名稱、就診科別
  // 時間範圍：全部｜ARPI-6m~2026-09-30｜ADT-1m~2026-09-30｜2020-01-01~2026-09-30（m 月、d 天、y 年）
  // 必抓：ARPI前後（ARPI 開始日最接近的前、後各一次）、最後一次
  const OPD_WORDS = 'ECOG,progress,PD,rising PSA,CRPC,stop,hold,off,restart,resume,switch,docetaxel,radiotherapy,RT,bicalutamide,orchiectomy,hospice,自費,健保,停藥,復發,轉移';
  const DEFAULT_RULES = [
    '病理報告 | 病理,pathology,切片,biopsy,TURP,surgical patho,內文:Gleason/adenocarcinoma/pathology/病理/biopsy/切片/TURP | 全部 |  | ',
    '骨掃描報告 | 骨掃描,bone scan,whole body bone,骨骼掃描,內文:bone scan/WBBS/骨掃描/bone scintigraphy/bone met/bony met/osteoblastic | ARPI-6m~2026-09-30 |  | ',
    'CT/MRI/PET報告 | CT,MRI,PET,電腦斷層,磁振,正子,內文:CT/MRI/MRCP/PET/PSMA/電腦斷層/磁振/正子/LAP/liver met/lung met/visceral | ARPI-6m~2026-09-30 |  | ',
    '出院病摘 | 類別:住院 | 全部 |  | ',
    '急診紀錄 | 類別:急診 | ADT-1m~2026-09-30 |  | ',
    '放療紀錄 | 放射腫瘤,放療,放射治療,radiotherapy | 全部 |  | ',
    '泌尿科門診 | 類別:門診,科別:泌尿 | ADT-1m~2026-09-30 |  | ARPI前後,最後一次',
    `其他科門診 | 類別:門診 | ADT-1m~2026-09-30 | ${OPD_WORDS} | `
  ].join('\n');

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
      const cat = (visit.match(/門診|住院|急診/) || [''])[0];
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

  // 主程式：回傳 { rows:[{no,date,type,text,src,note}], anchors, notes:[], basics }
  function buildRows(sections, opts) {
    const rules = parseRules(opts.rules || DEFAULT_RULES);
    const us = units(sections);
    const given = opts.anchors || {};
    const auto = detectAnchors(opts.meds, us.filter(u => !u.sub).map(u => ({ date: u.date, text: u.text })));
    const anchors = { ...auto, ...Object.fromEntries(Object.entries(given).filter(([, v]) => v).map(([k, v]) => [k.toUpperCase(), normDate(v)])) };
    const anchorSrc = Object.fromEntries(Object.keys(anchors).map(k => [k, given[k] || given[k.toLowerCase()] ? '輸入' : '自動推估（用藥最早出現日）']));
    // 用藥找不到：改找紀錄內文最早提到該藥的就診；再找不到：從最早的泌尿科門診（沒有就用最早的就診）算起，不要只剩最近的紀录
    const fallback = new Set();
    const asc = us.filter(u => !u.sub && u.date).sort((a, b) => a.date < b.date ? -1 : a.date > b.date ? 1 : 0);
    for (const [k, re] of [['ADT', ADT_RE], ['ARPI', ARPI_RE]]) {
      if (anchors[k]) continue;
      const m = asc.find(u => re.test(u.text));
      if (m) { anchors[k] = m.date; anchorSrc[k] = '自動推估（紀錄內文最早提到）'; continue; }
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
      // 點進去沒有內容的就診（急診常見）：全文改放就診清單上的科別與診斷，不要只有一句系統說明
      for (const c of keptC) {
        if (!c.whole || !/^\s*（點入後畫面沒有出現新的明細內容[^\n]*）\s*$/.test(c.text)) continue;
        const v = String(c.u.visit || ''), dx = (v.split('◆')[1] || '').trim(), dp = deptOf(v);
        c.text = `${c.u.cat || ''}${dp ? ' ' + dp : ''}${dx ? '，診斷：' + dx : ''}（EPR 這筆沒有可展開的病歷內容，只有就診清單這一行）`;
      }
      const imgRe = /骨掃描|bone|CT|MRI|PET|影像/i;
      for (const c of keptC) {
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
    const medRows = medTimeline(opts.meds).map(m => ({ no: opts.no || '', ...m }));
    return { rows, anchors, anchorSrc, notes, basics, medRows };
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
  // 整份活頁簿：「文件」一份一列＋「說明」每位病人的 ADT/ARPI 日期與各類份數
  function workbook(rows, summaries) {
    const info = [['病歷號', 'ADT 開始', 'ARPI 開始', '日期來源', '各類文件份數與注意事項']];
    for (const s of summaries) info.push([s.no, s.anchors.ADT || '', s.anchors.ARPI || '', Object.entries(s.anchorSrc || {}).map(([k, v]) => `${k}：${v}`).join('；'), (s.notes || []).join('\n')]);
    const basic = [['病歷號', '生日', '性別', '身高', '體重', '癌登分期', '過敏史', 'DNR／預立醫療', '重大傷病', '死亡/病危註記', 'Problem list（最近一次門診）', '過去病史（最近一次住院）']];
    for (const s of summaries) { const b = s.basics || {}; basic.push([s.no, b.birth || '', b.sex || '', b.height || '', b.weight || '', b.stage || '', b.allergy || '', b.dnr || '', b.major || '', b.death || '', b.problems || '', b.pmh || '']); }
    const ARPI_OR_ADT = m => ARPI_RE.test(m.name) ? 'ARPI' : ADT_RE.test(m.name) ? 'ADT' : '';
    const med = [['病歷號', '藥品', '每次量', '頻次', '途徑', '開始', '最後開立', '推估用到（最後開立＋天數）', '開立次數', '累計天數', '變化', '類別']];
    for (const s of summaries) for (const m of s.medRows || []) med.push([m.no || s.no, m.name, m.dose, m.freq, m.route, m.start, m.last, m.end, m.n, m.days || '', m.change, ARPI_OR_ADT(m)]);
    return xlsxFiles([
      { name: '文件', table: toTable(rows), widths: [12, 12, 16, 100, 40, 30] },
      { name: '用藥', table: med, widths: [12, 36, 10, 12, 8, 12, 12, 14, 8, 8, 28, 8] },
      { name: '基本資料', table: basic, widths: [12, 18, 6, 22, 22, 80, 40, 40, 30, 20, 80, 80] },
      { name: '說明', table: info, widths: [12, 12, 12, 30, 80] }
    ]);
  }

  return { medTimeline, briefIpd, DEFAULT_RULES, OPD_WORDS, deptOf, diffText, basicsOf, parseRules, parseRange, buildRows, parsePatients, detectAnchors, scrub, workbook, toTable, xlsxFiles, normDate, shift };
})();
if (typeof module !== 'undefined' && module.exports) module.exports = EPR_RESEARCH;
