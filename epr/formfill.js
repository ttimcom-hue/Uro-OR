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
