/* A+ 交班小幫手：純文字處理（組問題、解析 A+ 回覆、和交班單比對只留新內容）。
   外掛的 content script 與 node 測試（test/aplus-ext-test.js）共用這個檔，不碰 DOM、不連網。 */
var HOX = (function () {
  // 交班單 7 欄（黃部長交班單「目前住院中」表格）
  const COLS = ['床號姓名病歷號', 'Past history', 'Present illness', 'Drain', 'Treatment', 'Exam, lab', 'Plan'];
  // A+ 回覆的欄位標題 → 交班單第幾欄（第 0 欄床號姓名病歷號不由 A+ 改）
  const HEAD = [
    [1, /^past\s*history$/i],
    [2, /^present\s*illness$/i],
    [3, /^drains?$/i],
    [4, /^treatments?$/i],
    [5, /^exam\s*[,，、&/]?\s*(and\s*)?labs?$/i],
    [6, /^plans?$/i],
    // 不寫進交班單格子的：住院狀態（入院／出院提醒）、警示（培養與抗生素對不上）、惡性病理（接癌症討論會）
    [7, /^(status|住院狀態|狀態)$/i],
    [8, /^(alerts?|警示|提醒)$/i],
    [9, /^(patho(logy)?|病理)$/i]
  ];

  // 院內病歷號＝8 碼數字
  const mrnOf = s => (String(s || '').match(/(?:^|\D)(\d{8})(?!\d)/) || [])[1] || '';
  // 交班單第 0 欄：第 1 行床號、第 2 行姓名年齡性別
  const labelOf = c0 => String(c0 || '').split('\n').map(s => s.trim()).filter(Boolean).filter(s => !/^\d{8}$/.test(s)).slice(0, 2).join(' ');
  const md = d => (d.getMonth() + 1) + '/' + d.getDate();

  // 預設 prompt：只抓「交班單還沒有的新資料」。外掛設定可改，改過的存在這台電腦的 chrome.storage。範例一律假資料。
  const DEFAULT_PROMPT = [
    '你是泌尿外科住院醫師，負責每天更新交班單。只寫新資料：交班單已經寫過、或沒有變化的，一律不寫。',
    '各欄只寫這些：',
    '- Drain：管路新放；拔除的管路一定要註明（管路(側別) removed，如 F removed、P(R) removed）；今天的引流量，一條管路一行，格式 管路(側別) 昨天->今天，不寫日期、不加冒號。只有 CWV 與 Pigtail 在最後加括號寫最近一個班（白班／小夜／大夜，看哪一班最新）的量，如 c 300->150(40)、p(R) 550->200(50)；Foley、PCN 不加，如 F 1200->900、P(L) 400->350。縮寫 Foley=F、PCN=P、CWV=c、Pigtail=p，雙側一定標 (R)/(L)。',
    '- Treatment：新的手術或處置，包括已排定、還沒做的手術（M/D 術式，接續交班單的時間線，如 12/1 R\'t URS-SM）；治療用抗生素（藥名 D天數，不寫日期，如 Cefuroxime D3）：一般術前預防性抗生素不寫，交班單已經有的抗生素只寫今天的天數（同一行格式，系統會更新原本那行的天數）；特殊藥物寫藥名與劑量、不寫日期（化療藥、Lasix、Prednisolone 等類固醇、Albumin、Heparin 等，如 Lasix 20mg IV Q12H）；新 Hold 或恢復的抗凝血藥（不寫日期，如 Hold Plavix）。' +
      '已經做完的手術要在術式後面加冒號，同一行簡述重要 op finding（看手術紀錄）：TURP、TUEP、ThuLEP 等寫 specimen 幾 g；有放 Foley 寫尺寸與 balloon 打多少（如 Foley 22Fr balloon 30cc）；有 blood loss 寫幾 cc；其他重要發現簡短寫（如腫瘤位置大小、結石大小與是否殘留、穿孔、放 D-J）。如 12/1 TURP: specimen 35g, Foley 22Fr 3-way balloon 30cc, blood loss 100cc。交班單已經有這個手術那一行但沒有 op finding 時，照同樣格式寫整行（系統會把 op finding 接在原本那行後面，不多一行）；已經寫過 op finding 就不寫。',
    '- Exam, lab：交班單最後一筆日期之後的新抽血，一天一行 M/D W Hb Cr K（只寫有做的項目；WBC/Leukocyte=W、Hgb/Hemoglobin=Hb、Creatinine/CREA=Cr、Potassium=K），其他檢驗只寫異常值；培養寫初步或最新結果，有藥物敏感性時加上目前使用抗生素的結果（如 12/1 Urine cx: E. coli, Cefuroxime R）；新的影像或病理報告只寫 impression 重點一行；術前 EKG、CXR 只有異常發現才寫。',
    '- Plan：醫囑或排程上看得到、還沒寫在交班單的未來安排（M/D HH:MM 項目，如 12/2 06:00 lab、12/2 15:00 Cystography、拔F、MBD），待決定的可寫 F ?、P(R) ?。手術不寫在 Plan（寫在 Treatment）。會診也寫在 Plan，一行簡短：新發出、還沒回覆的寫 M/D 會 科別 目的（如 12/2 會 CV: pre-op evaluation）；已回覆的寫 M/D 科別 回覆重點（如 12/3 CV: 可手術, Hold Plavix 5 天）。',
    '- Present illness：交班單已經寫過的診斷與問題不要再寫一次；只有診斷或主要問題改變才寫（# 主診斷, 目前問題）；不寫本次住院做的術式。攝護腺相關問題若有新影像量到體積，加 TPV=XXcc。',
    '- Past history：只有發現交班單漏掉的重要共病才寫；洗腎要寫週期 ESRD under HD (W135) 或 (W246)。',
    '不要寫：常規照護（Pain control、Monitor I/O、Check V/S、Ambulation）、正常 GCS 與生命徵象、沒有臨床意義的影像附帶發現、自己的推測或治療建議。數字照原始資料抄，找不到就不寫，不要寫「未提供」。'
  ].join('\n');

  // 新入院（急診直接住院、交班單還沒寫）：寫完整的初次交班，不只新資料。question(…, full=true) 時附在最後，優先於「只寫新資料」
  const FULL = [
    '【這位病人是新入院，交班單幾乎空白：請寫完整的初次交班】以下優先於上面「只寫新資料」「Present illness 沒有改變寫無」等規則。交班單上已經有內容的欄位（可能是事先準備好的）不要重寫、不要換句話說再寫一次，只補交班單沒有的新資料；空白的欄位才照下面寫完整：',
    '- Past history：重要共病一項一行（如 HTN、DM、CAD s/p PCI、CKD stage 3、ESRD under HD (W135)）；抗凝血／抗血小板藥寫藥名；過去重要手術（泌尿相關寫年份與術式）；藥物過敏。',
    '- Present illness：第一行 # 主診斷（如 # R\'t obstructive ureteral stone with hydronephrosis, sepsis）；接著一到三行本次住院經過：主要症狀與天數、急診的重要發現與處置（如 Fever and R\'t flank pain for 3 days; ER: CT showed R\'t UVJ stone 8mm with hydronephrosis）；攝護腺問題有體積加 TPV=XXcc。',
    '- Drain：目前所有管路（含急診或外院放的），格式同上。',
    '- Treatment：急診與入院後做的處置、已做或已排定的手術（M/D 術式；做完的照上面加冒號寫 op finding）、目前的抗生素（藥名 D天數）、特殊藥物與劑量（升壓劑、Lasix、類固醇、化療藥等）、Hold 的抗凝血藥。',
    '- Exam, lab：入院抽血 M/D W Hb Cr K，再加上異常的 CRP、PCT、Lactate、Na、PLT、INR 等；UA 重點（如 UA: WBC >100/HPF, nitrite +）；送出的培養（沒結果寫 pending）；影像只寫 impression 重點（CT、KUB、腎臟超音波）。',
    '- Plan：已排定的檢查、會診與時間，待決定的事（手術寫在 Treatment）。'
  ].join('\n');
  // 交班單這位病人的 6 欄幾乎都是空的（新入院）
  const isBlank = row => (row || []).slice(1, 7).join('').replace(/\s+/g, '').length < 15;

  // 組「A+我要問」要送出的問題：prompt＋輸出格式＋這位病人目前的交班單（病人原始資料由 A+ 頁面自己放在問題前面）
  // full＝新入院寫完整交班（面板：新病人，或交班單 6 欄幾乎空白時預設打勾；即將入院名單事先準備好交班的不打勾）
  function question(prompt, row, today, full) {
    const p = String(prompt || DEFAULT_PROMPT)
      .replace(/-?\s*以下是病患的原始文字資料[:：]?[\s\S]*$/, '')   // 舊版 prompt 的「請在此貼上 HIS 病歷」那段不需要：A+ 已經把資料放在前面
      .trim();
    const c = row || [];
    const cur = COLS.slice(1).map((h, i) => '[' + h + ']\n' + (String(c[i + 1] || '').trim() || '(空白)')).join('\n');
    return p + '\n\n' + [
      '今天是 ' + md(today || new Date()) + '。上方是病患的原始資料；下方 <<< >>> 之間是交班單上這位病人目前的內容，用來判斷什麼是新的。',
      '輸出規定（優先於上面任何輸出格式）：依下列 6 個欄位輸出，每個欄位先單獨一行標題，下一行起每項一行；Drain 與藥物不寫日期（Drain 格式 管路(側別) 昨天->今天，不加冒號，只有 c、p 加(最近一班的量)），其他行首寫 M/D；沒有新資料的欄位寫「無」。不要其他說明，不要代碼區塊。',
      '另外一定要遵守：Present illness 沒有改變寫「無」；一般術前預防性抗生素不寫；交班單已有的抗生素只寫 藥名 D今天天數；特殊藥物（化療藥、Lasix、類固醇等）寫在 Treatment 並寫劑量；手術（含已排定的）寫在 Treatment、不寫在 Plan；做完的手術在同一行冒號後簡述 op finding（specimen 幾 g、Foley 尺寸與 balloon 幾 cc、blood loss 幾 cc、重要發現）；拔除的管路寫 管路 removed；術前 EKG、CXR 正常就不寫；會診（發出與回覆）簡短寫在 Plan。',
      '最後再多 3 個欄位（不寫進交班單，給外掛提醒用）：【Status】一行，住院中寫 住院中 床號 姓名 年齡性別（如 住院中 6001 王小明 70M），已出院寫 已出院 M/D；【Alert】培養菌對目前使用的抗生素有抗藥性（R）、沒有涵蓋或需要調整抗生素時，一項一行（如 Urine cx E. coli 對 Cefazolin R，目前用 Cefazolin），沒有寫「無」；【Pathology】只寫這次住院新的惡性（癌症）病理報告，一份一行 M/D 檢體: 診斷（grade、stage），良性或沒有寫「無」。',
      '【Past history】', '【Present illness】', '【Drain】', '【Treatment】', '【Exam, lab】', '【Plan】', '【Status】', '【Alert】', '【Pathology】',
      full ? FULL : '',
      '目前交班單內容：', '<<<', cur, '>>>'
    ].join('\n');
  }

  const EMPTY = /^[\s\-–—]*[(（]?\s*(無|none|n\/?a|nil|沒有|無新變化|無新內容|無變化|同上)\s*[)）]?[\s。.]*$/i;

  // 解析 A+ 回覆 → {1:[行], …, 6:[行]}；認得【欄名】、[欄名]、**欄名**、欄名：
  function parse(text) {
    const out = {};
    let cur = 0;
    String(text || '').replace(/\r/g, '').split('\n').forEach(raw => {
      let s = raw.replace(/^```\w*\s*$/, '').replace(/\s+$/, '');
      if (!s.trim()) return;
      const m = s.trim().replace(/^[#>\s]+/, '').match(/^(?:【\s*([^】]+?)\s*】|\[\s*([^\]]+?)\s*\]|\*\*\s*([^*]+?)\s*\*\*|([A-Za-z][A-Za-z ,，、&/]{2,20}?)\s*[:：])\s*[:：]?\s*(.*)$/);
      if (m) {
        const name = (m[1] || m[2] || m[3] || m[4] || '').replace(/[:：]\s*$/, '').trim();
        const hit = HEAD.find(h => h[1].test(name));
        if (hit) { cur = hit[0]; out[cur] = out[cur] || []; s = m[5] || ''; if (!s.trim()) return; }
      }
      if (!cur) return;
      s = s.trim().replace(/^[-*•・]\s+/, '');
      if (!s || EMPTY.test(s)) return;
      out[cur].push(s);
    });
    return out;
  }

  // 比對用：去空白、全形轉半形、小寫
  const half = s => String(s || '').replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0)).replace(/　/g, ' ');
  const norm = s => half(s).replace(/\s+/g, '').toLowerCase();
  // 拆成詞：數字（12/02→12/2、06:00→6:0、1.20→1.2）、英文字、單一中文字、箭頭；標點空白都不算
  const numTok = t => /^\d+\.\d+$/.test(t) ? String(parseFloat(t))
    : /^\d+([/:]\d+)*$/.test(t) ? t.split(/([/:])/).map(x => /^\d+$/.test(x) ? String(+x) : x).join('') : t;
  const toks = s => (half(s).toLowerCase().match(/\d+(?:[./:]\d+)*|[a-z]+|[\u3400-\u9fff]|->/g) || []).map(numTok);
  const DATE = /^\d{1,2}\/\d{1,2}$/;
  // a 的內容依同樣順序出現在 b 裡（相鄰兩詞都要在 b 裡相鄰出現；只有一個詞就看有沒有）
  function covers(b, a) {
    if (!a.length) return false;
    if (a.length === 1) return b.indexOf(a[0]) >= 0;
    const bg = {};
    for (let i = 0; i + 1 < b.length; i++) bg[b[i] + '|' + b[i + 1]] = 1;
    for (let i = 0; i + 1 < a.length; i++) if (!bg[a[i] + '|' + a[i + 1]]) return false;
    return true;
  }
  // 這一行是不是交班單某一行已經寫過的（只是空白、標點、全形、數字寫法、前面多個日期不同）
  function isDup(line, olds) {
    const n = norm(line);
    if (!n) return true;
    const a = toks(line);
    return olds.some(o => {
      if (norm(o).indexOf(n) >= 0) return true;
      const b = toks(o);
      if (covers(b, a)) return true;
      // A+ 常在前面加今天日期：交班單那一行本來就沒寫日期（如 Past history 的共病）時，去掉日期再比
      return a.length > 1 && DATE.test(a[0]) && !b.some(x => DATE.test(x)) && covers(b, a.slice(1));
    });
  }

  // 抗生素等「藥名 D天數」：去掉行首日期、把 D天數 換成 D# 當作同一種藥的鍵；沒有 D天數 回 ''
  const DAY = /\bD(\d{1,3})\b/;
  const dayKey = s => { s = String(s || ''); return DAY.test(s) ? norm(s.replace(/^\s*\d{1,2}\/\d{1,2}\s*/, '').replace(DAY, 'D#')) : ''; };
  const dayOf = s => +(String(s || '').match(DAY) || [])[1];
  // 新行是交班單某一行的「同一個藥、天數更新」→ 回傳那一行（交班單會改那一行的天數，不另加一行）
  function dayOld(line, olds) { const k = dayKey(line); return k ? (olds || []).find(o => dayKey(o) === k) || '' : ''; }

  // 做完的手術補 op finding：新行「M/D 術式: finding」，交班單已經有只寫「M/D 術式」的那一行 → 回傳那一行（接受後 finding 接在那行後面，不多一行）
  const OPL = /^(\s*\d{1,2}\/\d{1,2}\s+[^:：]+?)\s*[:：]\s*\S/;
  const opKey = s => { const m = String(s || '').match(OPL); return m ? norm(m[1]) : ''; };
  function opOld(line, olds) { const k = opKey(line); return k ? (olds || []).find(o => norm(o) === k) || '' : ''; }

  // 舊格子＋新行 → 只留交班單還沒有的行；next＝寫回交班單的整格文字（舊內容不動，新行加在最後）；dup＝略過幾行重複的
  function merge(old, lines) {
    old = String(old || '');
    const olds = old.split('\n').filter(l => l.trim()), add = [];
    let dup = 0;
    (lines || []).forEach(l => {
      l = String(l || '').trim();
      if (!l) return;
      if (isDup(l, olds) || isDup(l, add)) { dup++; return; }
      const od = dayOld(l, olds);
      if (od && dayOf(l) <= dayOf(od)) { dup++; return; }   // 天數沒比交班單新
      const ai = add.findIndex(a => dayKey(a) && dayKey(a) === dayKey(l));
      if (ai >= 0) { if (dayOf(l) > dayOf(add[ai])) add[ai] = l; dup++; return; }
      add.push(l);
    });
    const base = old.replace(/\s+$/, '');
    return { add, dup, next: add.length ? (base ? base + '\n' : '') + add.join('\n') : old };
  }

  // 依交班單習慣整理 A+ 的寫法（就算 prompt 被改過、AI 沒照做也一樣）：
  // Drain 去掉行首日期與管路後的冒號、Foley 不寫最近一班的量；Treatment 的藥物（D天數、Hold／恢復）去掉行首日期，手術處置保留日期
  const DOSE = /\d\s*(mg|g|mcg|ug|μg|u|iu|ml|meq|amp|vial|tab)\b/i;   // 有劑量＝藥物行
  function tidy(j, s) {
    s = String(s || '').trim();
    if (j === 3) {
      s = s.replace(/^\d{1,2}\/\d{1,2}\s*/, '').replace(/^([A-Za-z]+\s*(?:\(\s*[RLrl]\s*\))?)\s*[:：]\s*/, '$1 ');
      if (/^(F|Foley)\b/.test(s)) s = s.replace(/\s*[(（]\s*\d+(\.\d+)?\s*[)）]\s*$/, '');
    } else if (j === 4) {
      const m = s.match(/^\d{1,2}\/\d{1,2}\s+(.+)$/);
      if (m && (/\bD\d+\b/.test(m[1]) || /^(hold|resume|restart|keep|停用?|恢復)/i.test(m[1]) || (DOSE.test(m[1]) && !OPL.test(s)))) s = m[1];
    }
    return s;
  }

  // 【Status】→ {adm:{bed, name}}（住院中）、{dc:'M/D'}（已出院）或 null（看不出來）
  function status(lines) {
    const s = half((lines || []).join(' ')).trim();
    let m = s.match(/已出院\s*[:：]?\s*(\d{1,2}\/\d{1,2})?/) || s.match(/discharged?\s*(\d{1,2}\/\d{1,2})?/i);
    if (m) return { dc: m[1] || '' };
    m = s.match(/住院中\s*[:：]?\s*(.*)$/) || s.match(/admitted\s*(.*)$/i);
    if (!m) return null;
    const t = m[1].trim().split(/[\s,，、]+/).filter(Boolean), bi = t.findIndex(x => /\d/.test(x) && x.length <= 8 && !/^\d{1,3}[MF]$/i.test(x));
    const bed = bi >= 0 ? t.splice(bi, 1)[0] : '';
    return { adm: { bed, name: t.join(' ').trim() } };
  }
  // M/D → YYYY-MM-DD（今年；比今天晚超過一個月的算去年，例如 1 月看到 12/30）
  function ymdOf(md, now) {
    const d = new Date(now == null ? Date.now() : now), m = String(md || '').match(/^(\d{1,2})\/(\d{1,2})$/);
    if (!m) return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    let y = d.getFullYear(); if (+m[1] > d.getMonth() + 2) y--;
    return y + '-' + String(+m[1]).padStart(2, '0') + '-' + String(+m[2]).padStart(2, '0');
  }

  // 一位病人的建議：{cols:[{j, name, add:[行]}], dup, status, alerts, path}，沒有新內容的欄位不列；dup＝和交班單重複而略過的行數
  function suggest(row, text) {
    const p = parse(text), cols = [];
    let dup = 0;
    for (let j = 1; j <= 6; j++) {
      const m = merge((row || [])[j], (p[j] || []).map(l => tidy(j, l)));
      dup += m.dup;
      if (m.add.length) cols.push({ j, name: COLS[j], add: m.add });
    }
    return { cols, dup, status: status(p[7]), alerts: p[8] || [], path: p[9] || [] };
  }

  // 依使用者確認後的內容（{j: '多行文字'}）產生要寫回的 7 格
  function apply(row, picked) {
    const next = (row || []).slice(0, 7).map(x => String(x == null ? '' : x));
    while (next.length < 7) next.push('');
    Object.keys(picked || {}).forEach(k => {
      const j = +k;
      if (j < 1 || j > 6) return;
      next[j] = merge(next[j], String(picked[k] || '').split('\n')).next;
    });
    return next;
  }

  // 定時自動整理的時間：「6:30, 13:00」→ ['06:30','13:00']（去重、排序；不合法的略過）
  function parseTimes(str) {
    const out = [];
    String(str || '').split(/[\s,，、;；]+/).forEach(t => {
      const m = t.trim().match(/^(\d{1,2})[:：.]?(\d{2})$/);
      if (!m || +m[1] > 23 || +m[2] > 59) return;
      const v = String(+m[1]).padStart(2, '0') + ':' + m[2];
      if (out.indexOf(v) < 0) out.push(v);
    });
    return out.sort();
  }
  // 下一次 hh:mm 的時間（毫秒）；已經過了就是明天
  function nextAt(hhmm, now) {
    const n = new Date(now == null ? Date.now() : now), [h, m] = hhmm.split(':').map(Number);
    const d = new Date(n.getFullYear(), n.getMonth(), n.getDate(), h, m, 0, 0);
    if (d.getTime() <= n.getTime()) d.setDate(d.getDate() + 1);
    return d.getTime();
  }

  return { parseTimes, nextAt, COLS, DEFAULT_PROMPT, mrnOf, labelOf, question, parse, merge, suggest, apply, norm, isDup, tidy, dayKey, dayOld, opKey, opOld, status, ymdOf, isBlank, FULL };
})();
if (typeof module !== 'undefined') module.exports = HOX;
