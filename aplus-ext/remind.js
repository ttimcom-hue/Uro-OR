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
