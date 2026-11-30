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
    [6, /^plans?$/i]
  ];

  // 院內病歷號＝8 碼數字
  const mrnOf = s => (String(s || '').match(/(?:^|\D)(\d{8})(?!\d)/) || [])[1] || '';
  // 交班單第 0 欄：第 1 行床號、第 2 行姓名年齡性別
  const labelOf = c0 => String(c0 || '').split('\n').map(s => s.trim()).filter(Boolean).filter(s => !/^\d{8}$/.test(s)).slice(0, 2).join(' ');
  const md = d => (d.getMonth() + 1) + '/' + d.getDate();

  // 預設 prompt（同 A+我要問 裡自己設定的版本；範例一律假資料）。外掛設定可改，改過的存在這台電腦的 chrome.storage。
  const DEFAULT_PROMPT = [
    '你是一名泌尿外科臨床住院醫師。請將輸入的病患病歷、檢驗報告與醫囑文字，整理成極簡短、緊湊、能直接複製貼入交班單的純文字格式。',
    '【格式與排版規範】',
    '1. 主要 Underlying Diseases：若有洗腎 ESRD，必須強制註明洗腎週期：ESRD under HD (W135) 或 (W246)。',
    '2. 診斷：# [主診斷], [病人目前主要 Problem]。嚴禁在診斷重複列出這次住院接受的手術；歷史手術可留病史，本次手術只能出現在手術時間線。',
    '   【攝護腺問題特別規定】若主診斷為攝護腺相關問題（BPH、PCa、Urinary retention、Prostatitis、PSA elevation、排尿障礙等），必須找整篇病歷最近一次影像報告（TRUS echo、MRI、CT、超音波等），在診斷後加註攝護腺體積（TPV=XXcc 或 Vol=XXml）；沒有影像記載則不加。',
    '3. 抽血與檢驗：強制回溯最近兩次有抽血的日期對比（含急診、門診、入院當日與各分頁報告）。',
    '   別名：W＝WBC/White Blood Count/Leukocyte/白血球；Hb＝Hgb/Hemoglobin/血紅素；Cr＝Creatinine/CREA/肌酸酐；K＝Potassium/鉀。',
    '   格式範例：10/27 W15.2 Hb13.5 Cr2.8 ／ 10/29 W8.31 Hb13.6 Cr0.83 K4.16。原始文字有該日數據時嚴禁標註「未提供」。',
    '   細菌培養只列初步或最新結果（如 10/28 Urine GS: GPC）。',
    '4. 管路縮寫：Foley -> F、PCN -> P、CWV -> c、Pigtail -> p。雙側/單側必須標示左右側（P(R)、P(L)、c(R)），格式 [管路(側別)]: [昨天量]->[今天量]([大夜班量])。無管路者略過。',
    '5. 本次手術時間線以箭頭連接（如 10/28 R\'t P -> 10/29 R\'t URS-SM）。抗生素與天數：[藥名] D[天數]（如 Cefuroxime D2）。',
    '6. Plan：寫出未來具體日期時間的抽血、檢查與處置（如 10/30 06:00 lab、10/30 15:00 Cystography、P(R) ?、F ?、MBD）。',
    '7. 嚴格過濾：診斷嚴禁出現本次住院執行的術式；嚴禁常規病房照護字眼（Pain control、Monitor fever/I/O、Check V/S、Encourage ambulation 等）；正常 GCS、一般生命徵象、無臨床意義的影像附帶發現一律不寫。'
  ].join('\n');

  // 組「A+我要問」要送出的問題：使用者的 prompt＋交班單更新模式（病人原始資料由 A+ 頁面自己放在問題前面）
  function question(prompt, row, today) {
    const p = String(prompt || DEFAULT_PROMPT)
      .replace(/-?\s*以下是病患的原始文字資料[:：]?[\s\S]*$/, '')   // 原本的「請在此貼上 HIS 病歷」那段不需要：A+ 已經把資料放在前面
      .trim();
    const c = row || [];
    const cur = COLS.slice(1).map((h, i) => '[' + h + ']\n' + (String(c[i + 1] || '').trim() || '(空白)')).join('\n');
    return p + '\n\n' + [
      '【交班單更新模式（這段優先於上面的輸出格式與輸出容器規定）】',
      '今天是 ' + md(today || new Date()) + '。上方是病患的原始資料；下方 <<< >>> 之間是交班單上這位病人目前寫的內容。',
      '請沿用上面的縮寫與格式規範，只整理「交班單還沒寫到的新資訊，或過去 24 小時的新變化」，依下列 6 個欄位輸出：每個欄位先單獨一行標題，下一行起是內容，每項一行，盡量在行首寫日期 M/D；沒有新內容的欄位寫「無」。',
      '不要重複交班單已經有的內容，不要輸出其他說明，不要用代碼區塊。',
      '欄位對應：Past history＝Underlying diseases；Present illness＝# 主診斷與目前 Problem；Drain＝管路與引流量；Treatment＝本次手術時間線、抗生素（含天數）、Hold 的藥；Exam, lab＝抽血、檢驗、培養、影像或病理結論；Plan＝未來具體日期時間的抽血、檢查與處置。',
      '輸出格式：',
      '【Past history】', '【Present illness】', '【Drain】', '【Treatment】', '【Exam, lab】', '【Plan】',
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
  const norm = s => String(s || '').replace(/[！-～]/g, ch => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
    .replace(/[\s　]+/g, '').toLowerCase();

  // 舊格子＋新行 → 只留交班單還沒有的行；next＝寫回交班單的整格文字（舊內容不動，新行加在最後）
  function merge(old, lines) {
    old = String(old || '');
    const have = norm(old), seen = {}, add = [];
    (lines || []).forEach(l => {
      l = String(l || '').trim();
      const n = norm(l);
      if (!n || seen[n] || have.includes(n)) return;
      seen[n] = 1; add.push(l);
    });
    const base = old.replace(/\s+$/, '');
    return { add, next: add.length ? (base ? base + '\n' : '') + add.join('\n') : old };
  }

  // 一位病人的建議：{cols:[{j, name, add:[行]}]}，沒有新內容的欄位不列
  function suggest(row, text) {
    const p = parse(text), cols = [];
    for (let j = 1; j <= 6; j++) {
      const m = merge((row || [])[j], p[j] || []);
      if (m.add.length) cols.push({ j, name: COLS[j], add: m.add });
    }
    return { cols };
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

  return { COLS, DEFAULT_PROMPT, mrnOf, labelOf, question, parse, merge, suggest, apply, norm };
})();
if (typeof module !== 'undefined') module.exports = HOX;
