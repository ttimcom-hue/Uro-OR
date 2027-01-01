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
    '- Drain：管路新放；拔除的管路一定要註明（管路(側別) removed，如 F removed、P(R) removed）；今天的引流量，一條管路一行，格式 管路(側別) 昨天->今天，不寫日期、不加冒號。除了 Foley 以外的管路（PCN、CWV、Pigtail、JP、Hemovac 等）一定要在最後加括號寫最近一個班（白班／小夜／大夜，看 I/O 紀錄哪一班最新）的量，如 c 300->150(40)、p(R) 550->200(50)、P(L) 400->350(80)；只有 Foley 不加，如 F 1200->900；I/O 紀錄真的沒有分班的量才不加。縮寫 Foley=F、PCN=P、CWV=c、Pigtail=p，雙側一定標 (R)/(L)。',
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
    '【這位病人是新入院，交班單可能空白或只有事先準備的內容：請寫完整的初次交班】以下優先於上面「只寫新資料」「Present illness 沒有改變寫無」等規則。交班單上已經有內容的欄位（可能是事先準備好的）不要重寫、不要換句話說再寫一次，只補交班單沒有的新資料；空白的欄位才照下面寫完整：',
    '- Past history：重要共病一項一行（如 HTN、DM、CAD s/p PCI、CKD stage 3、ESRD under HD (W135)）；抗凝血／抗血小板藥寫藥名；過去重要手術（泌尿相關寫年份與術式）；藥物過敏。',
    '- Present illness：第一行 # 主診斷（如 # R\'t obstructive ureteral stone with hydronephrosis, sepsis）；接著一到三行本次住院經過：主要症狀與天數、急診的重要發現與處置（如 Fever and R\'t flank pain for 3 days; ER: CT showed R\'t UVJ stone 8mm with hydronephrosis）；攝護腺問題有體積加 TPV=XXcc。',
    '- Drain：目前所有管路（含急診或外院放的），格式同上。',
    '- Treatment：急診與入院後做的處置、已做或已排定的手術（M/D 術式；做完的照上面加冒號寫 op finding）、目前的抗生素（藥名 D天數）、特殊藥物與劑量（升壓劑、Lasix、類固醇、化療藥等）、Hold 的抗凝血藥。',
    '- Exam, lab：入院抽血 M/D W Hb Cr K，再加上異常的 CRP、PCT、Lactate、Na、PLT、INR 等；UA 重點（如 UA: WBC >100/HPF, nitrite +）；送出的培養（沒結果寫 pending）；影像只寫 impression 重點（CT、KUB、腎臟超音波）。',
    '- Plan：已排定的檢查、會診與時間，待決定的事（手術寫在 Treatment）。'
  ].join('\n');
  // 交班單這位病人的 6 欄幾乎都是空的（新入院）
  // 一次貼多位病歷號：抓所有獨立的 8 碼數字（換行、空白、逗號都可以；HIS 名單的 7 碼入院日不算），不重複
  const mrns = t => { const o = []; String(t || '').replace(/(^|\D)(\d{8})(?=\D|$)/g, (_, a, m) => { if (o.indexOf(m) < 0) o.push(m); return ''; }); return o; };
  // 貼上 HIS 病人清單（每列：床號 姓名 年齡 … 性別 病歷號，Tab 或空白分隔）→ 交班單第一格要的床號、姓名、年齡性別；只有病歷號的列回空白
  const ptInfo = t => {
    const o = {};
    String(t || '').split(/\r?\n/).forEach(l => {
      const m = mrns(l); if (m.length !== 1 || o[m[0]]) return;
      const w = l.split(/[\t ,，；;]+/).map(x => x.trim()).filter(Boolean).filter(x => x !== m[0]);
      if (!w.length) return;
      const bed = /^\d{3,5}[A-Za-z]?$/.test(w[0]) ? w.shift() : '';
      const name = (w.find(x => /^[\u4e00-\u9fff][\u4e00-\u9fff‧·．]{0,8}$/.test(x) && !/^[男女]$/.test(x)) || '');
      const age = (w.find(x => /^\d{1,3}$/.test(x)) || '');
      const sx = w.find(x => /^(男|女|M|F)$/i.test(x)); const sex = sx ? (/男|m/i.test(sx) ? 'M' : 'F') : '';
      if (bed || name) o[m[0]] = { bed, name, age, sex, cell: [bed, [name, age + sex].filter(Boolean).join(' '), m[0]].filter(Boolean).join('\n') };
    });
    return o;
  };
  const isBlank = row => (row || []).slice(1, 7).join('').replace(/\s+/g, '').length < 15;

  // 組「A+我要問」要送出的問題：prompt＋輸出格式＋這位病人目前的交班單（病人原始資料由 A+ 頁面自己放在問題前面）
  // full＝新入院寫完整交班（面板：新病人，或交班單 6 欄幾乎空白時預設打勾；即將入院名單事先準備好交班的不打勾）
  function question(prompt, row, today, full, gone) {
    const p = String(prompt || DEFAULT_PROMPT)
      .replace(/-?\s*以下是病患的原始文字資料[:：]?[\s\S]*$/, '')   // 舊版 prompt 的「請在此貼上 HIS 病歷」那段不需要：A+ 已經把資料放在前面
      .trim();
    const c = row || [];
    const cur = COLS.slice(1).map((h, i) => '[' + h + ']\n' + (String(c[i + 1] || '').trim() || '(空白)')).join('\n');
    return p + '\n\n' + [
      '今天是 ' + md(today || new Date()) + '。上方是病患的原始資料；下方 <<< >>> 之間是交班單上這位病人目前的內容，用來判斷什麼是新的。',
      '輸出規定（優先於上面任何輸出格式）：依下列 6 個欄位輸出，每個欄位先單獨一行標題，下一行起每項一行；Drain 與藥物不寫日期（Drain 格式 管路(側別) 昨天->今天，不加冒號，Foley 以外的管路一定在最後加(最近一班的量)，Foley 不加），其他行首寫 M/D；沒有新資料的欄位寫「無」。不要其他說明，不要代碼區塊。',
      '另外一定要遵守：Present illness 沒有改變寫「無」；一般術前預防性抗生素不寫；交班單已有的抗生素只寫 藥名 D今天天數；特殊藥物（化療藥、Lasix、類固醇等）寫在 Treatment 並寫劑量；手術（含已排定的）寫在 Treatment、不寫在 Plan；做完的手術在同一行冒號後簡述 op finding（specimen 幾 g、Foley 尺寸與 balloon 幾 cc、blood loss 幾 cc、重要發現）；拔除的管路寫 管路 removed；術前 EKG、CXR 正常就不寫；會診（發出與回覆）簡短寫在 Plan。',
      '最後再多 3 個欄位（不寫進交班單，給外掛提醒用）：【Status】一行，住院中寫 住院中 床號 姓名 年齡性別（如 住院中 6001 王小明 70M），已出院寫 已出院 M/D；【Alert】培養菌對目前使用的抗生素有抗藥性（R）、沒有涵蓋或需要調整抗生素時，一項一行（如 Urine cx E. coli 對 Cefazolin R，目前用 Cefazolin），沒有寫「無」；【Pathology】只寫這次住院新的惡性（癌症）病理報告，一份一行 M/D 檢體: 診斷（grade、stage），良性或沒有寫「無」。',
      '【Past history】', '【Present illness】', '【Drain】', '【Treatment】', '【Exam, lab】', '【Plan】', '【Status】', '【Alert】', '【Pathology】',
      full ? FULL : '',
      goneNote(gone),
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
      s = s.trim().replace(/^[-*•・]\s+/, '').replace(/^\d{1,2}[.)、]\s+/, '');   // 「- 」「1. 」「2) 」開頭的條列符號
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
  // others＝同一位病人其他欄位的行：A+ 有時把同一件事換個欄位再寫一次，夠長（4 個詞以上）又已經寫在別欄的也算重複
  function merge(old, lines, others) {
    old = String(old || '');
    const olds = old.split('\n').filter(l => l.trim()), add = [], oth = (others || []).filter(l => String(l || '').trim());
    let dup = 0;
    (lines || []).forEach(l => {
      l = String(l || '').trim();
      if (!l) return;
      if (isDup(l, olds) || isDup(l, add) || (oth.length && toks(l).length >= 4 && isDup(l, oth))) { dup++; return; }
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
  // row＝交班單這位病人的 7 格；hl＝還沒接受／拒絕的 A+ 建議（黃底，load 回傳的 [{j,i,text}]）。
  // 比對只拿「確定的內容」（去掉黃底）：每次整理都重新產生整欄建議，寫入時把同一欄的舊黃底換掉（plan），黃底才不會一輪一輪疊上去
  // gone＝這位病人之前寫過、後來被刪掉或拒絕的行（remember 記的 [{j,t}]）：再出現就不提，算在 gone 的數量
  function suggest(row, text, hl, gone) {
    const p = parse(text), cols = [], base = strip(row, hl);
    let dup = 0, ng = 0;
    const lines = j => String(base[j] || '').split('\n');
    for (let j = 1; j <= 6; j++) {
      const others = [];
      for (let k = 1; k <= 6; k++) if (k !== j) others.push(...lines(k));
      const m = merge(base[j], (p[j] || []).map(l => tidy(j, l)), others);
      dup += m.dup;
      const add = m.add.filter(l => { if (!wasGone(l, j, gone)) return true; ng++; return false; });
      if (add.length) cols.push({ j, name: COLS[j], add });
    }
    return { cols, dup, gone: ng, status: status(p[7]), alerts: p[8] || [], path: p[9] || [] };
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

  // ---------- 記住刪掉／拒絕過的內容（每次讀交班單時比對上一次看到的） ----------
  // mem＝{snap:{j:[行]}, gone:[{j,t,at}]}：snap＝上次讀到這位病人 6 欄的每一行（含黃底）；這次整列都找不到的行＝有人刪掉或拒絕了 → 記進 gone。
  // 外掛自己換掉的舊黃底先用 noteDrop 從 snap 拿掉，不算被刪。gone 保留 30 天、最多 80 行
  const GONE_DAYS = 30, GONE_MAX = 80;
  const lineList = v => String(v == null ? '' : v).split('\n').map(l => l.trim()).filter(Boolean);
  function snapOf(row) {
    const o = {};
    for (let j = 1; j <= 6; j++) { const L = lineList((row || [])[j]); if (L.length) o[j] = L; }
    return o;
  }
  const MEMF = ['ok', 'up', 'full'];
  function remember(mem, row, now) {
    now = now || Date.now();
    const snap = snapOf(row), had = mem && mem.snap, all = {};
    Object.keys(snap).forEach(j => snap[j].forEach(l => { all[norm(l)] = 1; }));
    let gone = ((mem && mem.gone) || []).filter(g => g && g.t && now - (+g.at || 0) < GONE_DAYS * 864e5);
    let n = 0;
    if (had) Object.keys(had).forEach(j => (had[j] || []).forEach(l => {
      const k = norm(l);
      if (!k || all[k] || gone.some(g => +g.j === +j && norm(g.t) === k)) return;
      gone.push({ j: +j, t: l, at: now }); n++;
    }));
    gone = gone.filter(g => !all[norm(g.t)]).slice(-GONE_MAX);   // 又寫回去的就不算刪掉
    const next = { snap, gone };
    // ok＝A+ 讀成功過（病歷號是對的）；up＝出現在即將入院過；full＝住院中寫過完整交班
    if (mem) MEMF.forEach(f => { if (+mem[f] > 0) next[f] = +mem[f]; });
    return { mem: next, n, changed: JSON.stringify(next) !== JSON.stringify(mem || null) };
  }
  // 外掛自己換掉的舊黃底（plan 的 drop）：從 snap 拿掉，下次讀不到它不算「被刪」
  function noteDrop(mem, drop) {
    if (!mem || !mem.snap) return mem;
    const snap = {};
    Object.keys(mem.snap).forEach(j => {
      const L = mem.snap[j].slice();
      (drop || []).forEach(d => { if (+d.j !== +j) return; const i = L.indexOf(String(d.text).trim()); if (i >= 0) L.splice(i, 1); });
      if (L.length) snap[j] = L;
    });
    const o = { snap, gone: mem.gone || [] };
    MEMF.forEach(f => { if (+mem[f] > 0) o[f] = +mem[f]; });
    return o;
  }
  // 這一行是不是之前被刪掉的：同一欄照一般比對；別欄的要夠長（4 個詞以上）；抗生素天數沒比刪掉的新也算
  function wasGone(l, j, gone) {
    if (!gone || !gone.length) return false;
    const same = gone.filter(g => +g.j === +j).map(g => g.t), other = gone.filter(g => +g.j !== +j).map(g => g.t);
    if (same.length && isDup(l, same)) return true;
    const od = dayOld(l, same);
    if (od && dayOf(l) <= dayOf(od)) return true;
    return other.length > 0 && toks(l).length >= 4 && isDup(l, other);
  }
  // 告訴 A+ 哪些內容交班單上的人已經刪掉，不要再寫（最多 30 行）
  function goneNote(gone) {
    const L = (gone || []).slice(-30).map(g => '[' + COLS[+g.j] + '] ' + String(g.t).trim()).filter(Boolean);
    return L.length ? '以下是交班單上的人看過後已經刪掉或拒絕的內容，不要再寫，也不要換句話說再寫：\n' + L.join('\n') : '';
  }

  // 7 格去掉黃底的 A+ 建議（hl：[{j,i,text}]，i＝格子裡第幾段＝第幾行）。對不上（格子被改過）的就照文字找同一行
  function strip(row, hl) {
    const out = (row || []).slice(0, 7).map(x => String(x == null ? '' : x));
    while (out.length < 7) out.push('');
    const by = {};
    (hl || []).forEach(h => { const j = +h.j; if (j >= 1 && j <= 6) (by[j] = by[j] || []).push(h); });
    Object.keys(by).forEach(j => {
      const L = out[j].split('\n'), gone = {};
      by[j].forEach(h => {
        const t = String(h.text == null ? '' : h.text);
        let i = +h.i;
        if (!(L[i] === t && !gone[i])) i = L.findIndex((l, k) => l === t && !gone[k]);
        if (i >= 0) gone[i] = 1;
      });
      out[j] = L.filter((l, k) => !gone[k]).join('\n').replace(/\s+$/, '');
    });
    return out;
  }

  // 寫進交班單的內容：先把要寫的欄位裡「還沒處理的舊黃底建議」拿掉（drop，交給伺服器確認文字仍是黃底才刪），再加這次的新行（add）。
  // 沒寫到的欄位，舊黃底建議原樣留著。回傳 {drop:[{j,i,text}], add:{j:[行]}, n:新行數}
  function plan(row, hl, picked) {
    const base = strip(row, hl), add = {};
    let drop = [], n = 0;
    Object.keys(picked || {}).forEach(k => {
      const j = +k;
      if (!(j >= 1 && j <= 6)) return;
      const m = merge(base[j], String(picked[k] || '').split('\n'));
      if (!m.add.length) return;
      add[j] = m.add; n += m.add.length;
      (hl || []).forEach(h => { if (+h.j === j) drop.push({ j, i: +h.i, text: String(h.text) }); });
    });
    // 這次要加的行和舊黃底一字不差：舊的那行留著、不再加一次（同一條建議不用重新接受）
    drop = drop.filter(h => {
      const a = add[h.j], at = a.indexOf(h.text);
      if (at < 0) return true;
      a.splice(at, 1); n--;
      return false;
    });
    Object.keys(add).forEach(j => { if (!add[j].length) delete add[j]; });
    return { drop, add, n };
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

  // 病歷寫作（Progress note／Discharge note）預設 prompt 與回覆解析
  const NOTE_PROMPTS = {
    progress: '請根據病人昨天到今天的資料，撰寫一份以英文撰寫，SOAP 格式呈現的 Progress Note（精簡）。請包含每個部分的標題（S、O、A、P），O要寫簡單的physical examination(包含各系統，分行列出)、昨天一整天的(I/O差值、尿量、每個引流管引流量及顏色)，昨天的Lab data(每個值以;分開，WBC、PLT不要用科學記號，請直接換成1000或10000，不用寫單位，不用加上箭頭)。',
    discharge: [
      '請依據系統傳入的病人住院資料（病程紀錄、手術紀錄、檢驗檢查及處置歷史），生成一份精準、簡潔且符合臨床規範的「出院病歷摘要（Discharge Summary）」。',
      '### 指引與限制：',
      '1. 嚴格基於事實（Zero Hallucination）：僅引用輸入資料中客觀紀錄的事實，嚴禁推測或虛構數值、手術細節與臨床結果。',
      '2. 全文輸出語言：一律使用標準簡潔的醫學英文（Medical English）撰寫。',
      '3. 項目格式要求：',
      '- 項目 1（Final diagnosis）：順著依序以「列點（Bullet points）」呈現，無需分類標籤。',
      '- 項目 2（Discharge condition）：類似 Physical Examination 格式以「列點（Bullet points）」呈現；必須明確包含 Surgical wound、Urination (self-voiding or Foley) 以及 Catheters（此處「專指手術引流管」，如 CWV 或 JP 的留置/拔除、通暢度 smooth、引流液顏色 serosanguinous 等；若無引流管則填寫 "None"）。',
      '- 項目 3（Admission course）：',
      '  * 僅書寫「住院後所做的事」，省略入院前的慢性病史（underlying）及入院前的主訴呈現（presentation）。',
      '  * 手術部分僅需帶過日期、術式名稱與留置管路即可，除非有重大術中異常事件（major intraoperative complications），否則無須過度描述手術細節（已有 OP note 記錄）。',
      '  * 以流暢的單一段落撰寫，開頭必須強制以 "After admission..." 起首，結尾必須強制以 "Under relatively stable condition, the patient was discharged with OPD follow-up." 收尾。',
      '### 輸出格式規範：',
      '**1. Final diagnosis**',
      '- [Diagnosis 1: Main surgical pathology / indication, specifying laterality and site]',
      '- [Diagnosis 2: Comorbidity or associated condition, if applicable]',
      '- [Diagnosis 3: Additional diagnosis, if applicable]',
      '',
      '**2. Discharge condition**',
      '- General appearance: [e.g., Fair / Alert and oriented, afebrile, stable vital signs]',
      '- Chest / Heart: [e.g., Clear breathing sounds, regular heart beat]',
      '- Abdomen: [e.g., Soft, flat, non-tender, no peritoneal signs]',
      '- Surgical wound: [e.g., Clean, dry, without signs of infection or discharge, stitches intact/removed]',
      '- Urination: [e.g., Self-voiding smoothly without gross hematuria / Foley catheter retained / Foley catheter removed on (date)]',
      '- Catheters: [e.g., CWV drain kept smooth with minimal serosanguinous fluid (~20 mL/day) / None]',
      '- Extremities: [e.g., Freely movable, no pitting edema]',
      '',
      '**3. Admission course**',
      'After admission, [concisely summarize only in-hospital actions: pre-op evaluation or medical stabilization, scheduled procedure performed on (date) without intraoperative event (or state major complication if any), postoperative course, antibiotic/medication management, wound/drain care, and catheter/drain removal]. Foley was removed and the patient could void smoothly. Under relatively stable condition, the patient was discharged with OPD follow-up.'
    ].join('\n')
  };

  const NOTE_DEFS = {
    progress: [
      { key: 'S', label: 'S (Subjective)', re: /^(?:S(?:\s*\(?\s*Subjective\s*\)?)?|Subjective)$/i },
      { key: 'O', label: 'O (Objective)', re: /^(?:O(?:\s*\(?\s*Objective\s*\)?)?|Objective)$/i },
      { key: 'A', label: 'A (Assessment)', re: /^(?:A(?:\s*\(?\s*Assessment\s*\)?)?|Assessment)$/i },
      { key: 'P', label: 'P (Plan)', re: /^(?:P(?:\s*\(?\s*Plan\s*\)?)?|Plan)$/i }
    ],
    discharge: [
      { key: 'dx', label: '1. Final diagnosis', re: /^(?:1\s*[.、)\]]\s*)?Final\s*diagnos(?:is|es)$/i },
      { key: 'cond', label: '2. Discharge condition', re: /^(?:2\s*[.、)\]]\s*)?Discharge\s*conditions?$/i },
      { key: 'course', label: '3. Admission course', re: /^(?:3\s*[.、)\]]\s*)?Admission\s*course$/i }
    ]
  };

  // 解析病歷寫作回覆 → [{key, label, text}]
  function parseNote(kind, text) {
    const defs = NOTE_DEFS[kind] || NOTE_DEFS.progress;
    const map = {}; defs.forEach(d => { map[d.key] = []; });
    let cur = '';
    String(text || '').replace(/\r/g, '').split('\n').forEach(raw => {
      if (/^```\w*\s*$/.test(raw.trim())) return;
      const line = raw.replace(/\s+$/, '');
      const t = line.trim().replace(/^[#>\s]+/, '');
      let hit = null, rest = '';
      // 支援 **標題**、【標題】、[標題]、標題：內容、或單獨一行標題
      const m1 = t.match(/^(?:【\s*([^】]+?)\s*】|\[\s*([^\]]+?)\s*\]|\*\*\s*([^*]+?)\s*\*\*)\s*[:：]?\s*(.*)$/);
      if (m1) {
        const cand = (m1[1] || m1[2] || m1[3] || '').replace(/[:：.]\s*$/, '').trim();
        hit = defs.find(d => d.re.test(cand));
        if (hit) rest = m1[4] || '';
      }
      if (!hit) {
        const m2 = t.match(/^([^:：]{1,40}?)\s*[:：]\s*(.*)$/);
        if (m2) {
          const cand = m2[1].replace(/^\*\*|\*\*$/g, '').trim();
          hit = defs.find(d => d.re.test(cand));
          if (hit) rest = m2[2] || '';
        }
      }
      if (!hit) {
        const cand = t.replace(/^\*\*|\*\*$/g, '').replace(/[:：.]\s*$/, '').trim();
        hit = defs.find(d => d.re.test(cand));
      }
      if (hit) {
        cur = hit.key;
        if (rest && rest.trim()) map[cur].push(rest.trim());
        return;
      }
      if (cur) map[cur].push(line);
    });
    return defs.map(d => ({ key: d.key, label: d.label, text: map[d.key].join('\n').trim() }));
  }

  // 連 Apps Script：Google 忙碌或連線中斷時會回空白、半截或錯誤網頁，不是 JSON。
  // 只讀資料（重做不影響結果）的等一下自動再試一次；寫入類不重送（可能其實已經寫進去），回 {broken:true} 給面板判斷
  const BROKEN = 'Google 回傳的資料不完整（伺服器忙碌或連線中斷）';
  async function gsFetch(url, body, wait) {
    const safe = body && body.action === 'ho' && /^(load|cfg|memput)$/.test(body.op);
    for (let n = 0; ; n++) {
      let t;
      try {
        const r = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: '' }, body || {})) });
        t = await r.text();
      } catch (e) { return { ok: false, err: '連不到 Apps Script：' + (e && e.message || e) }; }
      try { const j = JSON.parse(t); if (j && typeof j === 'object') return j; } catch (e) { /* 不是完整的 JSON */ }
      if (!safe || n) return { ok: false, broken: true, err: BROKEN + (safe ? '，請稍後再試' : '，可能已經寫入，請按「↻ 重讀交班單」確認') };
      await new Promise(r => setTimeout(r, wait == null ? 1500 : wait));
    }
  }
  return { gsFetch, parseTimes, nextAt, COLS, DEFAULT_PROMPT, NOTE_PROMPTS, parseNote, mrnOf, labelOf, question, parse, merge, suggest, apply, strip, plan, snapOf, remember, noteDrop, wasGone, norm, isDup, tidy, dayKey, dayOld, opKey, opOld, status, ymdOf, isBlank, mrns, ptInfo, FULL };
})();
if (typeof module !== 'undefined') module.exports = HOX;
