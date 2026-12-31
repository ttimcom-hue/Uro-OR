// 癌症討論會追蹤表：重建公式分頁＋自動加入新個案＋同步交班單（Google Apps Script）
// 放在跟 Code.gs 同一個 Apps Script 專案（Updater.gs 會自動從 GitHub 更新並執行 setupCancerSheet）。
// setupCancerSheet 只會改「公式／格式」，不會動到使用者輸入的資料：
//   - 個案追蹤：只重寫 G、H 兩欄公式與格式，A–F、I–Q 的資料不動
//   - 其他公式分頁整頁重寫，但保留 下次討論會!B1（手動改的日期）、刀表候選!B2:B3（主刀、關鍵字）、
//     說明!B1:B5（交班單網址、分頁名稱、自動加入開關、討論會 Drive 資料夾、討論會照片資料夾）
//   - 刀表匯入：只寫 A1 標題，A2 以下的原始刀表不動
// cancerSync()：刀表新個案自動加入個案追蹤＋把注意事項寫進交班單（編輯追蹤表時、每小時、匯入刀表時執行）
// CANCER_ID 定義在 Code.gs。交班單網址只存在試算表「說明」B1，不放在 repo（repo 是公開的）。

const CS = {
  NEXT: '下次討論會', TODO: '注意事項', TRK: '個案追蹤', DV: '達文西術前', STAT: '統計', DONE: '已討論個案', WEEK: '週會名單',
  PEND: '待討論清單', CAND: '刀表候選', RAW: '刀表匯入', PARSE: '刀表解析', HELP: '說明',
};
const CS_RENAMED = { '會後待辦': CS.TODO };   // 舊分頁名 → 新分頁名
// 前四頁是平常會用的，其餘是後台（隱藏，需要時從左下「所有工作表」打開）
const CS_ORDER = [CS.NEXT, CS.TODO, CS.DV, CS.TRK, CS.STAT, CS.HELP, CS.DONE, CS.WEEK, CS.PEND, CS.CAND, CS.RAW, CS.PARSE];
const CS_HIDDEN = [CS.DONE, CS.WEEK, CS.PEND, CS.CAND, CS.RAW, CS.PARSE];
const CS_STATUS = ['待討論', '已排入', '已討論-待手術', '已開刀', '待確認', '暫緩/改期', '不需手術'];
const CS_STATUS_COLOR = {
  '待討論': '#F4CCCC', '已排入': '#CFE2F3', '已討論-待手術': '#FFF2CC', '已開刀': '#D9EAD3',
  '待確認': '#FCE5CD', '暫緩/改期': '#E0E0E0', '不需手術': '#D9D2E9',
};
// 「注意事項」要列出的狀態（已討論但還沒開刀）
const CS_OPEN = ['已討論-待手術', '暫緩/改期', '待確認'];
const CS_TRK_HEAD = ['狀態', '姓名', '病歷號', '手術日期', '預定手術', '討論會日期', '最晚討論日', '提醒',
  '主治VS', '診斷 / 影像分期', '討論結論', '術後結果 / 病理', '報告醫師', '來源 / 備註',
  '會後待辦', '負責人', '待辦期限'];
const CS_KEYWORDS_OLD = '(?i)davinci|prostatectomy|nephr\\w*ectomy|nephrouret|\\bRNU\\b|cystectomy|RARC|adrenal|thrombect|retroperitoneal';
// 2026-12-31 Tim：MR fusion 切片不用上癌症討論會，只收黃主任的腹腔鏡、達文西、開放式腫瘤手術 → 拿掉 fusion
const CS_KEYWORDS = '(?i)davinci|prostatectomy|nephr\\w*ectomy|nephrouret|\\bRNU\\b|cystectomy|RARC|adrenal|thrombect|retroperitoneal';
// 以前的預設值：刀表候選!B3 還是舊預設就換成新的（使用者自己改過的不動）
const CS_KEYWORDS_PREV = [CS_KEYWORDS_OLD + '|fusion'];
function csKwNew_(k) { k = String(k || ''); return !k || k === CS_KEYWORDS_OLD || CS_KEYWORDS_PREV.includes(k) ? CS_KEYWORDS : k; }
function csKwFix_(ss) {
  const sh = ss.getSheetByName(CS.CAND);
  if (!sh) return false;
  const r = sh.getRange('B3'), k = String(r.getValue() || '');
  if (!k || csKwNew_(k) === k) return false;
  r.setValue(CS_KEYWORDS);
  return true;
}
const CS_PARSE_ROWS = 400;   // 一次刀表最多解析幾筆手術
const CS_RAW_ROWS = 12000;   // 刀表匯入最多幾行（Tab 格式轉成一個欄位一行，約 20 行一筆手術）
const HDR_BG = '#EFEFEF', RED = '#C00000';
const CS_TAB_COLOR = {
  [CS.NEXT]: '#3D85C6', [CS.TODO]: '#E06666', [CS.TRK]: '#6AA84F', [CS.DV]: '#F6B26B', [CS.STAT]: '#8E7CC3', [CS.HELP]: '#CCCCCC', [CS.DONE]: '#CCCCCC',
  [CS.WEEK]: '#CCCCCC', [CS.PEND]: '#CCCCCC', [CS.CAND]: '#CCCCCC', [CS.RAW]: '#FFD966', [CS.PARSE]: '#CCCCCC',
};
const CS_DOC_TAB = '癌症討論會';   // 交班單裡要寫入的分頁名稱（預設值，可在 說明!B2 改）
// 個案追蹤：預設收合的欄 [起始欄, 欄數]（按欄上方的 ＋ 展開）。G 最晚討論日、L–N 術後病理／報告醫師／備註
const CS_TRK_FOLD = [[7, 1], [12, 3]];
const CS_FINISHED = ['已開刀', '不需手術'];

function q_(name) { return "'" + name + "'"; }

// ---------- 公式 ----------
function csTrackerG_(r) { return `=IF(D${r}="","",D${r}-(MOD(WEEKDAY(D${r})-6,7)+1))`; }
function csTrackerH_(r) {
  return `=IF(D${r}="","",IF(A${r}="待討論",IF(G${r}<TODAY(),"⚠ 已過最晚討論日",IF(G${r}-TODAY()<=14,"⚠ 需排入討論會","")),` +
    `IF(AND(OR(A${r}="已討論-待手術",A${r}="已排入",A${r}="待確認",A${r}="暫緩/改期"),D${r}<TODAY()),"手術日已過，請更新","")))`;
}
// 下次討論會：上半「已排入這次」，下半「還沒討論、可挑」（依手術日）。欄：提示,手術日,姓名,病歷號,主治,預定手術,診斷
function csNextFormula_() {
  const T = q_(CS.TRK), E = 'HSTACK("","","","","","")';
  return `=LET(t,${T}!A2:Q,d,$B$1,st,INDEX(t,,1),nm,INDEX(t,,2),md,INDEX(t,,6),ld,INDEX(t,,7),` +
    `c,HSTACK(INDEX(t,,4),nm,INDEX(t,,3),INDEX(t,,9),INDEX(t,,5),INDEX(t,,10)),` +
    `tag,ARRAYFORMULA(IF(ld="","未定手術日",IF(ld<d,"⚠ 已過最晚討論日",IF(ld=d,"⚠ 這次一定要排",IF(ld<=d+7,"建議這次或下次",IF(ld<=d+14,"可提早排","")))))),` +
    `na,COUNTIFS(md,d,nm,"<>"),nb,COUNTIFS(st,"待討論",nm,"<>"),` +
    `a,IF(na=0,HSTACK("（還沒有排入）",${E}),FILTER(HSTACK(st,c),md=d,nm<>"")),` +
    `b,IF(nb=0,HSTACK("（沒有待討論個案）",${E}),SORT(FILTER(HSTACK(tag,c),st="待討論",nm<>""),2,TRUE)),` +
    `VSTACK(HSTACK("▶ 已排入 "&TEXT(d,"m/d")&" 討論會："&na&" 人",${E}),a,HSTACK("",${E}),` +
    `HSTACK("▶ 還沒討論、可以挑的個案："&nb&" 人（⚠ 優先）",${E}),b))`;
}
// 注意事項：已討論、還沒開刀。欄：狀態,手術日,剩幾天,姓名,病歷號,預定手術,討論結論,注意事項/會後待辦,負責/期限
function csTodoFormula_() {
  const T = q_(CS.TRK);
  const cond = CS_OPEN.map(s => `(st="${s}")`).join('+');
  return `=IFERROR(LET(t,${T}!A2:Q,st,INDEX(t,,1),od,INDEX(t,,4),mt,INDEX(t,,6),f,SORT(FILTER(t,(${cond})*ISNUMBER(od)*(od>=TODAY())+(st="已排入")*ISNUMBER(mt)*(mt>=TODAY())+(st="待討論")*ISNUMBER(od)*(od>=TODAY())*ISNUMBER(INDEX(t,,7))*(INDEX(t,,7)<=${q_(CS.NEXT)}!$B$1)),4,TRUE),d,INDEX(f,,4),` +
    `HSTACK(INDEX(f,,1),d,ARRAYFORMULA(IF(d="","",d-TODAY())),INDEX(f,,2),INDEX(f,,3),INDEX(f,,5),INDEX(f,,11),INDEX(f,,15),` +
    `ARRAYFORMULA(TRIM(INDEX(f,,16)&IF(INDEX(f,,17)="",""," "&TEXT(INDEX(f,,17),"m/d")))))),"（目前沒有）")`;
}
function csParseRow2_() {
  const R = q_(CS.RAW), C = q_(CS.CAND), T = q_(CS.TRK);
  return [
    `=IFERROR(FILTER(ROW(${R}!A2:A${CS_RAW_ROWS}),REGEXMATCH(${R}!A2:A${CS_RAW_ROWS}&"","^\\d{8}$")),"")`,
    `=IF(A2="","",IF(REGEXMATCH(INDEX(${R}!A:A,A2+3)&"","^1\\d{6}$"),A2+3,A2+4))`,
    `=IF(A2="","",IF(INDEX(${R}!A:A,B2+3)&""="",B2+5,B2+4))`,
    `=IF(A2="","",INDEX(${R}!A:A,A2)&"")`,
    `=IF(A2="","",INDEX(${R}!A:A,A2+1)&"")`,
    `=IF(A2="","",LET(n,INDEX(${R}!A:A,B2),DATE(INT(n/10000)+1911,MOD(INT(n/100),100),MOD(n,100))))`,
    `=IF(A2="","",LET(t,INDEX(${R}!A:A,B2+1),IF(ISNUMBER(t),TEXT(t,"hh:mm"),t&"")))`,
    `=IF(A2="","",INDEX(${R}!A:A,B2+2)&"")`,
    `=IF(A2="","",IF(C2=B2+4,INDEX(${R}!A:A,B2+3)&"",""))`,
    `=IF(A2="","",INDEX(${R}!A:A,C2+1)&"")`,
    `=IF(A2="","",INDEX(${R}!A:A,C2+3)&"")`,
    `=IF(A2="",FALSE,AND(REGEXMATCH(H2,${C}!$B$2),REGEXMATCH(J2,${C}!$B$3)))`,
    `=IF(A2="","",IF(COUNTIF(${T}!C:C,D2)>0,"已在追蹤表","新個案"))`,
    `=IF(A2="","",J2&" "&G2)`,
  ];
}

// ---------- 主程式 ----------
function setupCancerSheet() {
  const ss = SpreadsheetApp.openById(CANCER_ID);
  ss.setSpreadsheetLocale('zh_TW');
  ss.setSpreadsheetTimeZone('Asia/Taipei');
  ss.setRecalculationInterval(SpreadsheetApp.RecalculationInterval.HOUR);   // NOW() 每小時更新（下次討論會週四 10:00 換週）
  Object.entries(CS_RENAMED).forEach(([o, n]) => {
    const sh = ss.getSheetByName(o);
    if (sh && !ss.getSheetByName(n)) sh.setName(n);
  });
  const nx = ss.getSheetByName(CS.NEXT);
  const keep = {
    // 下次討論會!B1：使用者手動改成某個日期（不是公式）且還沒過，就保留
    nextDate: nx && !nx.getRange('B1').getFormula() && nx.getRange('B1').getValue() instanceof Date &&
      nx.getRange('B1').getValue() >= csToday_() ? nx.getRange('B1').getValue() : '',
    surgeon: csGet_(ss, CS.CAND, 'B2'),
    keywords: csGet_(ss, CS.CAND, 'B3'),
    settings: csSettings_(ss),
    statFrom: csGet_(ss, CS.STAT, 'B2'),
    statTo: csGet_(ss, CS.STAT, 'D2'),
  };
  CS_ORDER.forEach((name, i) => {
    let sh = ss.getSheetByName(name);
    if (!sh) sh = ss.insertSheet(name, i);
    ss.setActiveSheet(sh); ss.moveActiveSheet(i + 1);
    sh.setTabColor(CS_TAB_COLOR[name]);
  });
  csNext_(ss.getSheetByName(CS.NEXT), keep.nextDate);
  csStat_(ss.getSheetByName(CS.STAT), keep.statFrom, keep.statTo);
  csDv_(ss.getSheetByName(CS.DV));
  csSyncDv_(ss);
  csTracker_(ss.getSheetByName(CS.TRK));
  csTodo_(ss.getSheetByName(CS.TODO));
  csDone_(ss.getSheetByName(CS.DONE));
  csWeek_(ss.getSheetByName(CS.WEEK));
  csPend_(ss.getSheetByName(CS.PEND));
  csCand_(ss.getSheetByName(CS.CAND), keep.surgeon, keep.keywords);
  csRaw_(ss.getSheetByName(CS.RAW));
  csParse_(ss.getSheetByName(CS.PARSE));
  csHelp_(ss.getSheetByName(CS.HELP), keep.settings);
  ss.setActiveSheet(ss.getSheetByName(CS.NEXT));
  CS_ORDER.forEach(name => {
    const sh = ss.getSheetByName(name);
    if (CS_HIDDEN.includes(name)) sh.hideSheet(); else if (sh.isSheetHidden()) sh.showSheet();
  });
  SpreadsheetApp.flush();
  csEnsureTrigger_();
}

function csToday_() { const d = new Date(); d.setHours(0, 0, 0, 0); return d; }

// ---------- 達文西術前 ----------
// 一人一列（以病歷號對應）。A–H 由程式從個案追蹤更新；I–R 人工填寫（第一次列入時從診斷欄帶入讀得到的值）；L、S 是公式
const CS_DV_HEAD = ['手術日', '時段', '姓名', '病歷號', '術式', '主治', '狀態', '討論會',
  'PSA（最近／日期）', '切片 GS／陽性針數', '切片日期', '切片→手術(週)', 'MRI（日期／PI-RADS／cT／EPE・SV・LN）',
  '攝護腺體積(cc)', 'ADT（藥物／開始日）', '過去手術史（TURP、疝氣補片、腹部手術）', 'IIEF-5', '術前注意／備註', 'RARP 完成度'];
const CS_DV_N = CS_DV_HEAD.length;   // 19 欄（A–S）
const CS_DV_ROBOT = /davinci|robot|RARP|RAPN|RALN|RANU|RaNxUx|RARC|RALA|SP-RA/i;
const CS_DV_RARP = '(?i)RARP|prostatectomy';
function csDvFormulas_(r) {
  return [`=IF(OR(A${r}="",K${r}=""),"",ROUND((A${r}-K${r})/7,1))`,
    `=IF(REGEXMATCH(E${r}&"","${CS_DV_RARP}"),COUNTA(I${r}:K${r},M${r}:Q${r})&"/8","")`];
}
function csDv_(sh) {
  sh.getRange(1, 1, 1, CS_DV_N).setValues([CS_DV_HEAD]).setFontWeight('bold').setWrap(true).setVerticalAlignment('middle');
  sh.getRange(1, 1, 1, 8).setBackground(HDR_BG);
  sh.getRange(1, 9, 1, 10).setBackground('#FCE5CD');
  sh.getRange(1, 19).setBackground(HDR_BG);
  sh.getRange('A2:A').setNumberFormat('m/d（ddd）');
  sh.getRange('B2:B').setNumberFormat('@');   // 時段 08:30 存成文字，不要變成時間
  sh.getRange('K2:K').setNumberFormat('yyyy/mm/dd');
  sh.getRange('A2:S').setVerticalAlignment('top');
  sh.getRange('E2:E').setWrap(true); sh.getRange('I2:R').setWrap(true);
  sh.getRange('A2:H500').setBackground('#F3F3F3');
  sh.getRange('L2:L500').setBackground('#F3F3F3'); sh.getRange('S2:S500').setBackground('#F3F3F3');
  const rule = (f, rng, fmt) => fmt(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f)).setRanges([sh.getRange(rng)]).build();
  sh.setConditionalFormatRules([
    rule('=OR($G2="已開刀",$G2="不需手術")', 'A2:S500', b => b.setFontColor('#A0A0A0')),
    rule('=AND(ISNUMBER($L2),$L2<6)', 'L2:L500', b => b.setFontColor(RED).setBold(true)),
    rule('=LEFT($H2,1)="⚠"', 'H2:H500', b => b.setFontColor(RED).setBold(true)),
    rule('=AND($S2<>"",$S2<>"8/8")', 'S2:S500', b => b.setFontColor(RED)),
  ]);
  sh.setFrozenRows(1); sh.setFrozenColumns(4);
  csWidths_(sh, [85, 55, 70, 80, 170, 60, 95, 80, 120, 120, 90, 70, 260, 75, 150, 200, 60, 220, 70]);
}
function csDvPrefill_(j) {
  j = String(j || '');
  const m = re => (j.match(re) || [])[0] || '';
  const psa = j.match(/PSA[\s:：]*([\d.]+)(\s*→\s*[\d.]+)?/i);
  const mri = [m(/PI-?RADS\s*\d/i), m(/y?c?T[1-4x][a-c]?\s*N[0-9x]\b/i)].filter(String).join('，');
  const hx = [...new Set((j.match(/TURP|TUEP|TUIP|HIFU|hernia|TURBT/gi) || []).map(x => x.toUpperCase()))].join('、');
  return {
    psa: psa ? psa[1] + (psa[2] || '').replace(/\s/g, '') : '',
    gs: m(/GS\s*\d\s*\+\s*\d/i).replace(/\s/g, ' '),
    mri, vol: (j.match(/(\d+(?:\.\d+)?)\s*(?:cc|ml)\b/i) || [])[1] || '',
    adt: /ADT/i.test(j) ? '有（' + m(/neo-?ADT|s\/p ADT|ADT/i) + '，藥物／日期待補）' : '',
    hx: hx ? 'Hx ' + hx : '',
  };
}
// 從個案追蹤更新「達文西術前」；回傳新增人數。只在自動欄位有變時才寫回
function csSyncDv_(ss) {
  const sh = ss.getSheetByName(CS.DV);
  if (!sh) return 0;
  const trk = ss.getSheetByName(CS.TRK), tn = trk.getLastRow();
  const tv = tn > 1 ? trk.getRange(2, 1, tn - 1, 17).getValues() : [];
  const today = csToday_();
  const n0 = sh.getLastRow();
  const old = n0 > 1 ? sh.getRange(2, 1, n0 - 1, CS_DV_N).getValues().filter(r => String(r[3]).trim()) : [];
  const byMrn = new Map(old.map(r => [String(r[3]).trim().replace(/^'/, ''), r]));
  let added = 0;
  tv.forEach(t => {
    const mrn = String(t[2]).trim().replace(/^'/, ''), op = String(t[4] || ''), st = String(t[0] || '');
    if (!mrn || !CS_DV_ROBOT.test(op)) return;
    const d = t[3] instanceof Date ? t[3] : '';
    const mt = t[5] instanceof Date ? t[5] : '';
    const slot = (op.match(/\b(0?8:?30|12:?00|TF\s*\d?)\b/i) || [])[1] || '';
    const disc = mt ? (mt <= today ? Utilities.formatDate(mt, 'Asia/Taipei', 'M/d') + ' 已討論' : Utilities.formatDate(mt, 'Asia/Taipei', 'M/d') + ' 已排入') : '⚠ 未上討論會';
    const auto = [d, slot.replace(/\s/g, '').toUpperCase(), t[1], "'" + mrn, op, t[8], st, disc];
    let r = byMrn.get(mrn);
    if (!r) {
      const open = !['已開刀', '不需手術'].includes(st) && (!d || d >= today);
      if (!open) return;
      const p = csDvPrefill_(t[9]);
      r = new Array(CS_DV_N).fill('');
      r[8] = p.psa; r[9] = p.gs; r[12] = p.mri; r[13] = p.vol; r[14] = p.adt; r[15] = p.hx;
      r[17] = '自動帶入（請核對）';
      byMrn.set(mrn, r); added++;
    }
    auto.forEach((v, i) => { r[i] = v; });
  });
  const rows = [...byMrn.values()];
  const done = r => ['已開刀', '不需手術'].includes(String(r[6]));
  const tm = r => r[0] instanceof Date ? r[0].getTime() : 9e15;
  rows.sort((a, b) => done(a) - done(b) || (done(a) ? tm(b) - tm(a) : tm(a) - tm(b)));
  const key = r => JSON.stringify(r.slice(0, 18).map((v, i) => i === 11 ? '' : v instanceof Date ? v.getTime() : String(v).replace(/^'/, '')));
  if (!added && rows.length === old.length && rows.every((r, i) => key(r) === key(old[i]))) return 0;
  if (n0 > 1) sh.getRange(2, 1, n0 - 1, CS_DV_N).clearContent();
  if (!rows.length) return 0;
  sh.getRange(2, 1, rows.length, CS_DV_N).setValues(rows.map(r => r.map((v, i) => i === 11 || i === 18 ? '' : v)));
  const f = rows.map((_, i) => csDvFormulas_(i + 2));
  sh.getRange(2, 12, rows.length, 1).setFormulas(f.map(x => [x[0]]));
  sh.getRange(2, 19, rows.length, 1).setFormulas(f.map(x => [x[1]]));
  return added;
}

// ---------- 統計 ----------
// 癌別：先看「預定手術」(E)，判斷不出來再看「診斷」(J)；依序比對，第一個符合的就是
const CS_CATS = [
  ['腎上腺', '(?i)adrenal|RALA|aldoster|腎上腺'],
  ['上泛尿路', '(?i)UTUC|RNU|RANU|NxUx|NUx|nephroureter|ureter.{0,20}(UC|tumor)|renal pelvi'],
  ['膀胱', '(?i)UBUC|RARC|cystectomy|bladder|TURBT'],
  ['攝護腺', '(?i)RARP|prostat|\\bPC\\b|PSA|fusion'],
  ['腎臟', '(?i)RCC|renal|kidney|nephrect|\\bNx\\b|RAPN|RALN|\\bPN\\b|AML|thrombect'],
  ['其他', '(?i)retroperiton'],
];
const CS_CAT_LIST = ['攝護腺', '腎臟', '上泛尿路', '膀胱', '腎上腺', '其他'];
// 統計頁右側隱藏的明細（AB:AH）：討論日,月份,癌別,狀態,主治,報告醫師,病歷號
function csStatBaseFormula_() {
  const T = q_(CS.TRK);
  const ifs = v => 'ARRAYFORMULA(IFS(' + CS_CATS.map(([n, r]) => `REGEXMATCH(${v}&"","${r}"),"${n}"`).join(',') + ',TRUE,""))';
  return `=IFERROR(LET(t,${T}!A2:Q,f,INDEX(t,,6),s,IF($B$2="",DATE(2000,1,1),$B$2),e,IF($D$2="",TODAY(),$D$2),` +
    `b,FILTER(t,f<>"",f>=s,f<=e,INDEX(t,,2)<>""),pe,INDEX(b,,5),pj,INDEX(b,,10),ce,${ifs('pe')},cj,${ifs('pj')},` +
    `HSTACK(INDEX(b,,6),ARRAYFORMULA(TEXT(INDEX(b,,6),"yyyy-mm")),ARRAYFORMULA(IF(ce<>"",ce,IF(cj<>"",cj,"其他"))),` +
    `INDEX(b,,1),INDEX(b,,9),INDEX(b,,13),INDEX(b,,3))),"")`;
}
function csStatMonthFormula_() {
  const c = CS_CAT_LIST.join(',');
  return `=IFERROR(LET(m,SORT(UNIQUE(FILTER(AC4:AC,AC4:AC<>""))),c,SPLIT("${c}",","),n,COLUMNS(c),` +
    `body,MAKEARRAY(ROWS(m),n+1,LAMBDA(i,j,IF(j>n,COUNTIF(AC4:AC,INDEX(m,i)),COUNTIFS(AC4:AC,INDEX(m,i),AD4:AD,INDEX(c,1,j))))),` +
    `tot,MAKEARRAY(1,n+1,LAMBDA(i,j,IF(j>n,COUNTIF(AC4:AC,"?*"),COUNTIF(AD4:AD,INDEX(c,1,j))))),` +
    `VSTACK(HSTACK("月份",c,"合計"),HSTACK(m,body),HSTACK("合計",tot))),"（無資料）")`;
}
function csStatGroupFormula_(col, label) {
  return `=IFERROR(QUERY(AB4:AH,"select Col${col}, count(Col1) where Col1 is not null and Col${col} <> '' ` +
    `group by Col${col} order by count(Col1) desc label Col${col} '${label}', count(Col1) '人數'",0),"（無資料）")`;
}
function csStatMissedFormula_() {
  const T = q_(CS.TRK);
  return `=IFERROR(LET(t,${T}!A2:Q,s,IF($B$2="",DATE(2000,1,1),$B$2),e,IF($D$2="",TODAY(),$D$2),d,INDEX(t,,4),f,INDEX(t,,6),` +
    `SORT(FILTER(HSTACK(d,INDEX(t,,2),INDEX(t,,3),INDEX(t,,5),INDEX(t,,9)),INDEX(t,,1)="已開刀",d>=s,d<=e,(f="")+(f>d)),1,FALSE)),"（沒有）")`;
}

function csStat_(sh, from, to) {
  csReset_(sh);
  const T = q_(CS.TRK);
  sh.getRange('A1').setValue('癌症討論會統計').setFontWeight('bold').setFontSize(13);
  sh.getRange('A2:D2').setValues([['統計期間（討論會日期）', from || '', '～', to || '']]);
  sh.getRange('B2').setNumberFormat('yyyy/mm/dd').setBackground('#FFF2CC');
  sh.getRange('D2').setNumberFormat('yyyy/mm/dd').setBackground('#FFF2CC');
  sh.getRange('E2').setValue('黃色格空白＝不限起日／到今天為止。統計來源是「個案追蹤」，討論會日期 ≤ 今天才算已討論。').setFontColor('#888888');
  const range = `s,IF($B$2="",DATE(2000,1,1),$B$2),e,IF($D$2="",TODAY(),$D$2)`;
  const st = x => `=COUNTIF($AE$4:$AE,"${x}")`;
  const rows = [
    ['總覽', '人數'],
    ['已討論人數', '=COUNT($AB$4:$AB)'],
    ['討論會場數', '=IFERROR(ROWS(UNIQUE(FILTER($AB$4:$AB,ISNUMBER($AB$4:$AB)))),0)'],
    ['平均每場', '=IFERROR(ROUND(B6/B7,1),0)'],
    ['討論後：已開刀', st('已開刀')],
    ['　　　　待手術', st('已討論-待手術')],
    ['　　　　暫緩/改期', st('暫緩/改期')],
    ['　　　　待確認', st('待確認')],
    ['　　　　不需手術', st('不需手術')],
    ['期間內已開刀（依手術日）', `=LET(${range},COUNTIFS(${T}!A2:A,"已開刀",${T}!D2:D,">="&s,${T}!D2:D,"<="&e))`],
    ['　其中手術前沒上討論會', '=COUNT($V$4:$V)'],
    ['　討論率', '=IFERROR(TEXT(1-B16/B15,"0%"),"-")'],
  ];
  sh.getRange(5, 1, rows.length, 2).setValues(rows.map(r => [r[0], '']));
  sh.getRange(6, 2, rows.length - 1, 1).setFormulas(rows.slice(1).map(r => [r[1]]));
  sh.getRange('B5').setValue('人數');
  csHeader_(sh.getRange('A5:B5'));
  sh.getRange('A6:A16').setFontWeight('bold');

  sh.getRange('D4').setValue('每月討論人數（依癌別）').setFontWeight('bold');
  sh.getRange('D5').setFormula(csStatMonthFormula_());
  sh.getRange('M4').setValue('依主治').setFontWeight('bold');
  sh.getRange('M5').setFormula(csStatGroupFormula_(5, '主治'));
  sh.getRange('P4').setValue('依報告醫師').setFontWeight('bold');
  sh.getRange('P5').setFormula(csStatGroupFormula_(6, '報告醫師'));
  sh.getRange('S4').setValue('每場討論會').setFontWeight('bold');
  sh.getRange('S5').setFormula(`=IFERROR(QUERY(AB4:AH,"select Col1, count(Col1) where Col1 is not null group by Col1 order by Col1 desc label Col1 '討論會日期', count(Col1) '人數'",0),"（無資料）")`);
  sh.getRange('S6:S').setNumberFormat('yyyy/mm/dd');
  sh.getRange('V2').setValue('手術前沒上討論會的已開刀個案（期間內，依手術日新到舊）').setFontWeight('bold');
  const mh = ['手術日', '姓名', '病歷號', '手術', '主治'];
  sh.getRange(3, 22, 1, mh.length).setValues([mh]);
  csHeader_(sh.getRange(3, 22, 1, mh.length));
  sh.getRange('V4').setFormula(csStatMissedFormula_());
  sh.getRange('V4:V').setNumberFormat('yyyy/mm/dd');
  [[5, 4, 8], [5, 13, 2], [5, 16, 2], [5, 19, 2]].forEach(([r, c, n]) => csHeader_(sh.getRange(r, c, 1, n)));

  // 明細（隱藏）
  const bh = ['討論日', '月份', '癌別', '狀態', '主治', '報告醫師', '病歷號'];
  sh.getRange(3, 28, 1, bh.length).setValues([bh]);
  sh.getRange('AB4').setFormula(csStatBaseFormula_());
  sh.getRange('AB4:AB').setNumberFormat('yyyy/mm/dd');
  if (sh.getMaxColumns() >= 34) sh.hideColumns(28, 7);

  sh.setFrozenRows(5);
  csWidths_(sh, [190, 70, 20, 80, 60, 60, 70, 60, 60, 60, 60, 20, 90, 50, 20, 90, 50, 20, 100, 50, 20, 90, 80, 90, 200, 80]);
}

// ---------- 下次討論會 ----------
function csNext_(sh, nextDate) {
  csReset_(sh);
  sh.getRange('A1').setValue('下次討論會').setFontWeight('bold').setFontSize(13);
  const b1 = sh.getRange('B1');
  if (nextDate) b1.setValue(nextDate); else b1.setFormula('=LET(n,NOW(),d,INT(n),w,WEEKDAY(d),IF(AND(w=5,n-d>=10/24),d+7,d+MOD(5-w,7)))');   // 週四 10:00 後換成下週四
  b1.setNumberFormat('yyyy/mm/dd（ddd）').setFontWeight('bold').setFontSize(13).setBackground('#FFF2CC');
  sh.getRange('C1').setValue('自動＝下一個週四；要看別週，直接在黃色格打日期（刪掉就恢復自動）').setFontColor('#888888');
  // 刀表狀態：候選個案靠刀表，刀表沒匯入或太舊就抓不到新個案
  const P = q_(CS.PARSE), R = q_(CS.RAW);
  sh.getRange('A2').setFormula(`=LET(n,COUNTIF(${P}!D2:D,"?*"),t,${R}!B1,IF(n=0,"⚠ 刀表是空的：請在調度板「匯入刀表」貼上 HIS 手術工作表「文字」（截圖匯入不會送過來），才抓得到新個案",` +
    `"刀表：手術日 "&TEXT(MIN(${P}!F2:F),"m/d")&"–"&TEXT(MAX(${P}!F2:F),"m/d")&"（"&n&" 台）"&IF(ISNUMBER(t),"，匯入於 "&TEXT(t,"m/d hh:mm")&IF(TODAY()-t>7,"　⚠ 超過一週沒更新",""),"")))`)
    .setFontColor(RED).setFontWeight('bold');
  const head = ['提示 / 狀態', '手術日', '姓名', '病歷號', '主治', '預定手術', '診斷 / 影像分期'];
  sh.getRange(3, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(3, 1, 1, head.length));
  sh.getRange('A4').setFormula(csNextFormula_());
  sh.getRange('B4:B').setNumberFormat('m/d（ddd）');
  sh.getRange('A4:G').setVerticalAlignment('top');
  sh.getRange('F4:G').setWrap(true);
  const rng = sh.getRange('A4:G300');
  sh.setConditionalFormatRules([
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=LEFT($A4,1)="▶"')
      .setBackground('#CFE2F3').setBold(true).setRanges([rng]).build(),
    SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=LEFT($A4,1)="⚠"')
      .setFontColor(RED).setBold(true).setRanges([sh.getRange('A4:A300')]).build(),
  ]);
  sh.setFrozenRows(3);
  csWidths_(sh, [150, 95, 80, 90, 70, 300, 300]);
}

function csGet_(ss, name, a1) {
  const sh = ss.getSheetByName(name);
  return sh ? sh.getRange(a1).getValue() : '';
}
function csReset_(sh) {
  sh.clear(); sh.clearConditionalFormatRules();
  sh.getDataRange().clearDataValidations();
}
function csHeader_(rng) { rng.setFontWeight('bold').setBackground(HDR_BG); }
function csWidths_(sh, widths) { widths.forEach((w, i) => sh.setColumnWidth(i + 1, w)); }
function csStatusRules_(sh, a1) {
  const rng = sh.getRange(a1);
  return Object.entries(CS_STATUS_COLOR).map(([k, c]) =>
    SpreadsheetApp.newConditionalFormatRule().whenTextEqualTo(k).setBackground(c).setRanges([rng]).build());
}
// 已結案（已開刀／不需手術）整列字變淡灰，眼睛只需要看還在進行的個案
function csFinishedRule_(sh, a1, statusCol, firstRow) {
  const f = '=OR(' + CS_FINISHED.map(s => `$${statusCol}${firstRow}="${s}"`).join(',') + ')';
  return SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied(f)
    .setFontColor('#A0A0A0').setRanges([sh.getRange(a1)]).build();
}
// 欄群組：先清掉舊群組（重跑 setup 不會越疊越深），再建立並收合
function csFold_(sh, groups) {
  const max = sh.getMaxColumns();
  for (let c = 1; c <= max; c++) {
    const d = sh.getColumnGroupDepth(c);
    if (d > 0) sh.getRange(1, c, 1, 1).shiftColumnGroupDepth(-d);
  }
  sh.setColumnGroupControlPosition(SpreadsheetApp.GroupControlTogglePosition.BEFORE);
  groups.forEach(([c, n]) => {
    sh.getRange(1, c, 1, n).shiftColumnGroupDepth(1);
    sh.getColumnGroup(c, 1).collapse();
  });
}

function csTracker_(sh) {
  const last = Math.max(sh.getLastRow(), 1);
  sh.getRange(1, 1, 1, CS_TRK_HEAD.length).setValues([CS_TRK_HEAD]);
  // 標題列分三段上色：個案資料（灰）／討論會（藍）／會後待辦（紅）
  sh.getRange(1, 1, 1, 17).setFontWeight('bold').setWrap(true).setVerticalAlignment('middle');
  sh.getRange(1, 1, 1, 8).setBackground(HDR_BG);
  sh.getRange(1, 9, 1, 6).setBackground('#CFE2F3');
  sh.getRange(1, 15, 1, 3).setBackground('#F4CCCC');
  // G、H 公式：寫到最後一列 + 50 列，之後新增的列也有公式
  const n = last - 1 + 50, rows = [];
  for (let r = 2; r < 2 + n; r++) rows.push([csTrackerG_(r), csTrackerH_(r)]);
  sh.getRange(2, 7, n, 2).setFormulas(rows);
  sh.getRange('D2:D').setNumberFormat('yyyy/mm/dd');
  sh.getRange('F2:G').setNumberFormat('yyyy/mm/dd');
  sh.getRange('Q2:Q').setNumberFormat('yyyy/mm/dd');
  sh.getRange('H2:H').setFontWeight('bold').setFontColor(RED);
  sh.getRange('A2:Q').setVerticalAlignment('top');
  sh.getRange('J2:L').setWrap(true); sh.getRange('N2:O').setWrap(true);
  sh.getRange('A2:A500').setDataValidation(
    SpreadsheetApp.newDataValidation().requireValueInList(CS_STATUS, true).setAllowInvalid(true).build());
  sh.setConditionalFormatRules([csFinishedRule_(sh, 'B2:Q500', 'A', 2), ...csStatusRules_(sh, 'A2:A500')]);
  sh.setFrozenRows(1); sh.setFrozenColumns(2);
  csWidths_(sh, [110, 90, 90, 90, 230, 100, 100, 130, 70, 260, 360, 220, 70, 240, 340, 90, 90]);
  csFold_(sh, CS_TRK_FOLD);
  // 標題列加篩選（可只看某狀態、某VS）；已有篩選就保留使用者目前的條件
  if (!sh.getFilter()) sh.getRange(1, 1, sh.getMaxRows(), CS_TRK_HEAD.length).createFilter();
}

function csTodo_(sh) {
  csReset_(sh);
  sh.getRange('A1').setValue('已討論、還沒開刀：注意事項').setFontWeight('bold').setFontSize(13);
  sh.getRange('A2').setValue('自動產生：本週要討論（已排入）＋已討論、手術日在今天以後的病人＋還沒排、這次不討論就來不及的病人（會同步到交班單）。注意事項可在「個案追蹤」O 欄或交班單裡修改，兩邊會互相同步；手術日過了就會消失。')
    .setFontColor('#888888');
  const head = ['狀態', '手術日', '剩幾天', '姓名', '病歷號', '預定手術', '討論結論', '注意事項 / 會後待辦', '負責 / 期限'];
  sh.getRange(3, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(3, 1, 1, head.length));
  sh.getRange('H3').setBackground('#F4CCCC');
  sh.getRange('A4').setFormula(csTodoFormula_());
  sh.getRange('B4:B').setNumberFormat('m/d（ddd）');
  sh.getRange('C4:C').setNumberFormat('0').setHorizontalAlignment('center');
  sh.getRange('A4:I').setVerticalAlignment('top');
  sh.getRange('F4:I').setWrap(true);
  sh.getRange('H4:H').setFontWeight('bold');
  const rules = csStatusRules_(sh, 'A4:A200');
  rules.push(SpreadsheetApp.newConditionalFormatRule().whenFormulaSatisfied('=AND($C4<>"",$C4>=0,$C4<=7)')
    .setBackground('#F4CCCC').setBold(true).setRanges([sh.getRange('C4:C200')]).build());
  sh.setConditionalFormatRules(rules);
  sh.setFrozenRows(3);
  csWidths_(sh, [100, 90, 55, 75, 85, 200, 280, 300, 90]);
}

function csDone_(sh) {
  csReset_(sh);
  const T = q_(CS.TRK);
  sh.getRange('A1:B5').setValues([
    ['已討論個案追蹤（自動從「個案追蹤」產生：討論日已過的個案，由新到舊）', ''],
    ['已討論', `=COUNTIFS(${T}!F2:F,"<="&TODAY())`],
    ['已開刀', `=COUNTIFS(${T}!F2:F,"<="&TODAY(),${T}!A2:A,"已開刀")`],
    ['已討論-待手術', `=COUNTIFS(${T}!F2:F,"<="&TODAY(),${T}!A2:A,"已討論-待手術")`],
    ['待確認', `=COUNTIFS(${T}!F2:F,"<="&TODAY(),${T}!A2:A,"待確認")`],
  ]);
  sh.getRange('A1:A5').setFontWeight('bold');
  const head = ['討論會日期', '姓名', '病歷號', '主治VS', '狀態', '手術日期', '預定手術', '診斷 / 影像分期', '討論結論', '術後結果 / 病理', '報告醫師'];
  sh.getRange(7, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(7, 1, 1, head.length));
  sh.getRange('A8').setFormula(`=IFERROR(SORT(FILTER(CHOOSECOLS(${T}!A2:N,6,2,3,9,1,4,5,10,11,12,13),${T}!F2:F<>"",${T}!F2:F<=TODAY()),1,FALSE),"（尚無）")`);
  sh.getRange('A8:A').setNumberFormat('yyyy/mm/dd');
  sh.getRange('F8:F').setNumberFormat('yyyy/mm/dd');
  sh.getRange('G8:J').setWrap(true).setVerticalAlignment('top');
  sh.setConditionalFormatRules([csFinishedRule_(sh, 'A8:D500', 'E', 8), csFinishedRule_(sh, 'F8:K500', 'E', 8),
    ...csStatusRules_(sh, 'E8:E500')]);
  sh.setFrozenRows(7); sh.setFrozenColumns(2);
  csWidths_(sh, [130, 100, 100, 100, 100, 100, 200, 240, 340, 220, 100]);
}

function csWeek_(sh) {
  csReset_(sh);
  const T = q_(CS.TRK);
  // 後台頁（調度板讀 B1 與第 6 列起的人數），日期跟著「下次討論會」B1
  sh.getRange('A1:A2').setValues([['討論會日期（跟著「下次討論會」B1）'], ['下一次週四']]);
  sh.getRange('B1').setFormula(`=${q_(CS.NEXT)}!B1`);
  sh.getRange('B2').setFormula('=TODAY()+MOD(5-WEEKDAY(TODAY()),7)');
  sh.getRange('B1:B2').setNumberFormat('yyyy/mm/dd');
  sh.getRange('B1').setBackground('#FFF2CC');
  sh.getRange('A4').setValue('該週已排入名單');
  sh.getRange('A1:A4').setFontWeight('bold');
  const head = ['姓名', '病歷號', '主治VS', '手術日期', '預定手術', '診斷 / 影像分期', '報告醫師'];
  sh.getRange(5, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(5, 1, 1, head.length));
  // Code.gs 的 cancerStatus() 從第 6 列開始數人數，不要移動這張表
  sh.getRange('A6').setFormula(`=IFERROR(FILTER(CHOOSECOLS(${T}!A2:N,2,3,9,4,5,10,13),${T}!F2:F=B1),"（此日無排入個案）")`);
  sh.getRange('D6:D').setNumberFormat('yyyy/mm/dd');
  sh.getRange('F6:F').setWrap(true).setVerticalAlignment('top');
  sh.setFrozenRows(5);
  csWidths_(sh, [150, 110, 110, 110, 240, 300, 90]);
}

function csPend_(sh) {
  csReset_(sh);
  const T = q_(CS.TRK);
  sh.getRange('A1').setValue('待討論個案（依手術日排序；在「個案追蹤」把狀態改為已排入並填討論會日期，就會從這裡消失）').setFontWeight('bold');
  const head = ['姓名', '病歷號', '主治VS', '手術日期', '預定手術', '最晚討論日', '提醒'];
  sh.getRange(2, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(2, 1, 1, head.length));
  sh.getRange('A3').setFormula(`=IFERROR(SORT(FILTER(CHOOSECOLS(${T}!A2:N,2,3,9,4,5,7,8),${T}!A2:A="待討論"),4,TRUE),"（目前沒有待討論個案）")`);
  sh.getRange('D3:D').setNumberFormat('yyyy/mm/dd');
  sh.getRange('F3:F').setNumberFormat('yyyy/mm/dd');
  sh.getRange('G3:G').setFontWeight('bold').setFontColor(RED);
  sh.setFrozenRows(2);
  csWidths_(sh, [110, 110, 110, 110, 260, 130, 130]);
}

function csCand_(sh, surgeon, keywords) {
  csReset_(sh);
  const P = q_(CS.PARSE);
  sh.getRange('A1:A5').setValues([
    ['刀表候選：主刀的重大癌症手術（貼新刀表到「刀表匯入」後自動更新）'], ['主刀'], ['重大手術關鍵字'], ['尚未進追蹤表'],
    ['「新個案」會自動加入「個案追蹤」（狀態＝待討論）；說明!B3 取消勾選就改回手動複製 B–E'],
  ]);
  sh.getRange('B2').setValue(surgeon || '黃冠華');
  sh.getRange('B3').setNumberFormat('@').setValue(csKwNew_(keywords));
  // Code.gs 的 cancerStatus() 讀 B4，不要移動
  sh.getRange('B4').setFormula('=COUNTIF(A8:A,"新個案")').setFontWeight('bold').setFontColor(RED);
  sh.getRange('A1:A4').setFontWeight('bold');
  sh.getRange('B2:B3').setBackground('#FFF2CC');
  const head = ['比對', '姓名', '病歷號', '手術日期', '預定手術', '癌', '來源'];
  sh.getRange(7, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(7, 1, 1, head.length));
  const e = CS_PARSE_ROWS + 2;
  const cols = ['M', 'E', 'D', 'F', 'N', 'I', 'K'].map(c => `${P}!${c}2:${c}${e}`).join(',');
  sh.getRange('A8').setFormula(`=IFERROR(SORT(UNIQUE(FILTER(HSTACK(${cols}),${P}!L2:L${e}=TRUE)),4,TRUE),"（刀表中沒有符合的手術）")`);
  sh.getRange('D8:D').setNumberFormat('yyyy/mm/dd');
  sh.setFrozenRows(7);
  csWidths_(sh, [140, 100, 100, 100, 400, 60, 60]);
}

function csRaw_(sh) {
  if (sh.getMaxRows() < CS_RAW_ROWS) sh.insertRowsAfter(sh.getMaxRows(), CS_RAW_ROWS - sh.getMaxRows());
  sh.getRange('A1').setValue('刀表原始資料：把HIS「手術工作表」文字整份貼在A2（先清掉舊的），「刀表候選」會自動更新')
    .setFontWeight('bold').setBackground('#FFF2CC');
  sh.setFrozenRows(1);
  sh.setColumnWidth(1, 360);
}

function csParse_(sh) {
  csReset_(sh);
  const head = ['起始列', '日期列', '位置列', '病歷號', '姓名', '手術日', '時', '主刀', '癌', '手術名稱', '來源', '符合條件', '比對', '預定手術'];
  if (sh.getMaxRows() < CS_PARSE_ROWS + 10) sh.insertRowsAfter(sh.getMaxRows(), CS_PARSE_ROWS + 10 - sh.getMaxRows());
  sh.getRange(1, 1, 1, head.length).setValues([head]);
  csHeader_(sh.getRange(1, 1, 1, head.length));
  const f = csParseRow2_();
  sh.getRange(2, 1, 1, f.length).setFormulas([f]);
  sh.getRange(2, 2, 1, f.length - 1).copyTo(sh.getRange(3, 2, CS_PARSE_ROWS, f.length - 1));
  sh.getRange('F2:F').setNumberFormat('yyyy/mm/dd');
  sh.setFrozenRows(1);
}

function csSettings_(ss) {
  const sh = ss.getSheetByName(CS.HELP);
  const v = sh ? sh.getRange('B1:B5').getValues().map(r => r[0]) : [];
  const fid = x => { x = String(x || '').trim(); return (x.match(/folders\/([\w-]{20,})/) || x.match(/^([\w-]{25,})$/) || [])[1] || ''; };
  return {
    driveId: fid(v[3]),
    photoId: fid(v[4]),
    docUrl: /docs\.google\.com\/document/.test(String(v[0] || '')) ? String(v[0]) : '',
    docTab: v[0] !== undefined && /docs\.google/.test(String(v[0] || '')) && v[1] ? String(v[1]) : CS_DOC_TAB,
    autoAdd: v[2] === false ? false : true,
  };
}

function csHelp_(sh, st) {
  csReset_(sh);
  st = st || { docUrl: '', docTab: CS_DOC_TAB, autoAdd: true, driveId: '', photoId: '' };
  sh.getRange('A1:B5').setValues([
    ['交班單 Google 文件網址', st.docUrl],
    ['交班單裡的分頁名稱', st.docTab],
    ['刀表新個案自動加入追蹤', st.autoAdd],
    ['討論會 Drive 資料夾', st.driveId ? 'https://drive.google.com/drive/folders/' + st.driveId : ''],
    ['討論會照片 Drive 資料夾', st.photoId ? 'https://drive.google.com/drive/folders/' + st.photoId : ''],
  ]);
  sh.getRange('B3').insertCheckboxes().setValue(st.autoAdd);
  sh.getRange('A1:A5').setFontWeight('bold');
  sh.getRange('B1:B5').setBackground('#FFF2CC');
  sh.getRange('C5').setValue('每小時用 Google 免費 OCR 讀這個資料夾（與 B4）裡新的照片／截圖（JPG、PNG）：議程表的病歷號、討論會日期、Plan、主治、報告醫師；手寫內容不讀。N 欄會註記「圖片辨識（請核對）」').setFontColor('#888888');
  sh.getRange('C4').setValue('每小時讀這個資料夾裡新的「給放射科」名單與「癌症討論會」紀錄單，更新個案追蹤與達文西術前（只補空白欄位）').setFontColor('#888888');
  sh.getRange('C1').setValue('「注意事項」會自動寫進這份文件的這個分頁（整個分頁會被覆蓋，請用專用分頁）').setFontColor('#888888');
  const rows = [
    ['項目', '內容'],
    ['平常只看三頁', '① 下次討論會：上面是已排入這次的人，下面是還沒討論、可以挑的個案（⚠ 是最晚這次就要討論）。\n② 注意事項：已討論、還沒開刀的人，討論結論與會後待辦，會自動同步到交班單。\n③ 個案追蹤：唯一要手動填的地方。其他分頁都是自動產生，已隱藏（左下「所有工作表」可打開）。'],
    ['達文西術前', '個案追蹤裡預定達文西／機器手臂手術、還沒開的病人會自動列進來（依手術日排序，開完的移到下面並變灰）。灰底 A–H 欄自動更新；白底欄位（PSA、切片、MRI、體積、ADT、過去手術、IIEF-5、備註）請手動補，第一次列入時會從診斷欄自動帶入能讀到的值。完成度只算 RARP。切片到手術不足 6 週會標紅。'],
    ['從 Drive 自動更新', '每小時（或入口按「從 Drive 更新」）讀 B4 資料夾裡新增或修改過的 docx：「給放射科」名單（姓名、病歷號、計畫手術與日期、主治、報告醫師、Discussion）與「癌症討論會紀錄單」（PSA、切片、MRI、體積、bone scan、risk、預定手術）。新病人加入個案追蹤；已在表上的只補空白欄位、更新討論會日期與狀態（待討論→已排入／已討論-待手術），不覆蓋已填的內容。\nB5（與 B4）資料夾裡的照片或截圖（JPG、PNG）會用 Google 免費 OCR 轉文字：只讀印刷的議程表（姓名、病歷號、年齡、Plan、主治、報告醫師）與討論會日期，手寫的 Discussion 不讀；N 欄註記「圖片辨識（請核對）」，辨識可能有錯，請核對病歷號。'],
    ['統計', '依「個案追蹤」自動計算：已討論人數、場數、每月依癌別、依主治／報告醫師、討論後結果、手術前沒上討論會的個案。B2、D2 可設定期間。癌別依預定手術／診斷的關鍵字自動判斷。'],
    ['一個個案的流程', '刀表匯入後自動加入（狀態＝待討論）→ 排進討論會：填 F 討論會日期，狀態改「已排入」→ 討論完：填 K 討論結論、O 會後待辦（P 負責人、Q 期限），狀態改「已討論-待手術」→ 開完刀：狀態改「已開刀」、填 L 病理。不用討論的改「不需手術」。'],
    ['最晚討論日', '手術日前一個週四（自動計算）。'],
    ['匯入新刀表', '用調度板匯入刀表時會自動送到這裡；也可以把 HIS 手術工作表文字貼在隱藏的「刀表匯入」A2。符合主刀與關鍵字（隱藏的「刀表候選」B2、B3）的重大手術會自動加入個案追蹤。'],
    ['同步到交班單', '編輯「個案追蹤」後幾秒內、以及每小時，會把「注意事項」寫進上面設定的交班單分頁。交班單那一頁不要手動改，會被覆蓋。'],
    ['公式從哪裡來', '所有公式與格式由 GitHub repo ttimcom-hue/Uro-OR 的 cancer/CancerSheet.gs 產生，會自動更新。'],
  ];
  sh.getRange(6, 1, rows.length, 2).setValues(rows);
  csHeader_(sh.getRange(6, 1, 1, 2));
  sh.getRange(7, 1, rows.length - 1, 1).setFontWeight('bold');
  sh.getRange(7, 2, rows.length - 1, 1).setWrap(true).setVerticalAlignment('top');
  sh.getRange(7, 1, rows.length - 1, 1).setVerticalAlignment('top');
  csWidths_(sh, [180, 640]);
}

// ---------- 自動化：新個案自動加入、同步交班單 ----------
function csEnsureTrigger_() {
  const has = ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'cancerOnEdit');
  if (!has) ScriptApp.newTrigger('cancerOnEdit').forSpreadsheet(CANCER_ID).onEdit().create();
  // 每週四 06:00（Google 排程有 ±15 分鐘誤差）讀 Drive 名單並同步交班單，07:30 討論會前完成
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'cancerThuMorning'))
    ScriptApp.newTrigger('cancerThuMorning').timeBased().onWeekDay(ScriptApp.WeekDay.THURSDAY).atHour(6).nearMinute(0).inTimezone('Asia/Taipei').create();
  // 週四 10:00 討論會結束後再整理一次：下次討論會換成下週四，馬上可以挑下週的個案
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'cancerThuAfter'))
    ScriptApp.newTrigger('cancerThuAfter').timeBased().onWeekDay(ScriptApp.WeekDay.THURSDAY).atHour(10).nearMinute(15).inTimezone('Asia/Taipei').create();
}
function cancerThuAfter() { SpreadsheetApp.flush(); cancerThuMorning(); }
function cancerThuMorning() {
  try { cancerDriveScan(); } catch (e) { console.log('週四 Drive 掃描失敗', e); }
  cancerSync();
}

// 試算表被編輯時（installable trigger）：改了個案追蹤或貼了刀表才做事
function cancerOnEdit(e) {
  const name = e && e.range ? e.range.getSheet().getName() : '';
  if (name !== CS.TRK && name !== CS.RAW) return;
  cancerSync();
}

function cancerSync() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return '忙碌中，略過';
  try {
    const ss = SpreadsheetApp.openById(CANCER_ID);
    const st = csSettings_(ss);
    try { csFixRaw_(ss); } catch (e) { console.log('刀表格式轉換失敗', e); }
    try { csKwFix_(ss); } catch (e) { console.log('更新關鍵字失敗', e); }
    const added = st.autoAdd ? csAutoAdd_(ss) : 0;
    let adv = 0;
    try { adv = csAdvance_(ss); } catch (e) { console.log('狀態自動更新失敗', e); }
    let dv = 0;
    try { dv = csSyncDv_(ss); } catch (e) { console.log('達文西術前同步失敗', e); }
    let doc;
    try { doc = csSyncDoc_(ss, st); } catch (e) { doc = '同步交班單失敗：' + (e && e.message || e); }
    const msg = (added ? '自動加入 ' + added + ' 位新個案；' : '') + (adv ? '狀態自動更新 ' + adv + ' 位；' : '') + (dv ? '達文西術前新增 ' + dv + ' 位；' : '') + doc;
    console.log(msg);
    try { ss.getSheetByName(CS.HELP).getRange('C2').setValue('最後同步 ' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d HH:mm') + '：' + msg); } catch (e) { /* 說明頁不在就算了 */ }
    return msg;
  } finally { lock.releaseLock(); }
}

// ---------- 狀態自動往前推（每次 cancerSync：每小時、編輯後、匯入刀表時）----------
// 討論會開完、手術開完後狀態常常沒人改，病人就從「注意事項」和交班單消失（2026-12-18 只剩 1 位）。
// 1) 開刀證據：刀表候選裡已在追蹤表的病人，刀表日期 ≤ 今天（當天的刀表還有他）→ 記在自動紀錄 or:[yyyy-MM-dd]
// 2) 已排入、討論會日期已過 → 已討論-待手術；手術日也過了 → 已開刀
// 3) 已討論-待手術、手術日已過 → 已開刀（使用者 2026-12-22 決定：手術日過了就算開完，確保週四討論會前名單正確）
// 4) 待確認／暫緩/改期（手術日常不準）、手術日已過、有那天的開刀證據 → 已開刀
// 改過的在 N 欄加一行「M/D 自動：舊→新」。沒有證據的不動，H 欄提醒「手術日已過，請更新」，手機版「⚠ 狀態要更新」那組會列出來。
function csAdvance_(ss) {
  const trk = ss.getSheetByName(CS.TRK), n = trk.getLastRow();
  if (n < 2) return 0;
  const ymd = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Taipei', 'yyyy-MM-dd') : '';
  const T = x => String(x == null ? '' : x).trim().replace(/^'/, '');
  const t0 = ymd(csToday_());
  const v = trk.getRange(2, 1, n - 1, 14).getValues();
  const inTrk = new Set(v.map(r => T(r[2])).filter(String));
  const cand = ss.getSheetByName(CS.CAND);
  if (cand && cand.getLastRow() >= 8) {
    const seen = new Map();
    cand.getRange(8, 1, cand.getLastRow() - 7, 4).getValues().forEach(r => {
      const mrn = T(r[2]), d = ymd(r[3]);
      if (!/^\d{8}$/.test(mrn) || !inTrk.has(mrn) || !d || d > t0) return;
      if (!seen.has(mrn)) seen.set(mrn, new Set());
      seen.get(mrn).add(d);
    });
    seen.forEach((ds, mrn) => {
      const au = csAutoGet_(mrn), or = new Set(au.or || []), k = or.size;
      ds.forEach(d => or.add(d));
      if (or.size !== k) { au.or = [...or].sort().slice(-6); csAutoSet_(mrn, au); }
    });
  }
  const done = (mrn, d) => !!d && !!mrn && (csAutoGet_(mrn).or || []).includes(d);
  const md = Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d');
  let k = 0;
  v.forEach((r, i) => {
    const st = T(r[0]), mrn = T(r[2]);
    if (!mrn && !T(r[1])) return;
    const d = ymd(r[3]), f = ymd(r[5]);
    let to = '';
    if (st === '已排入' && f && f < t0) to = d && d < t0 ? '已開刀' : '已討論-待手術';
    else if (st === '已討論-待手術' && d && d < t0) to = '已開刀';
    else if (CS_OPEN.includes(st) && d && d < t0 && done(mrn, d)) to = '已開刀';
    if (!to || to === st) return;
    trk.getRange(i + 2, 1).setValue(to);
    const nt = String(r[13] == null ? '' : r[13]).trim();
    trk.getRange(i + 2, 14).setValue((nt ? nt + '\n' : '') + md + ' 自動：' + st + '→' + to);
    k++;
  });
  return k;
}

function csAutoAdd_(ss) {
  SpreadsheetApp.flush();
  const cand = ss.getSheetByName(CS.CAND), trk = ss.getSheetByName(CS.TRK);
  const n = cand.getLastRow();
  if (n < 8) return 0;
  const have = new Set(trk.getRange('C2:C').getValues().map(r => String(r[0]).trim().replace(/^'/, '')).filter(String));
  const add = new Map(), known = new Map();   // 病歷號 → 一列；同一人多筆手術合併（手術日用主手術那天，不用切片那天）
  const major = p => /davinci|da vinci|prostatectomy|nephr|cystectomy|RNU|RARC|adrenal|thrombect/i.test(p);
  const md = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Taipei', 'M/d') : '';
  const merge = (r, date, proc) => {
    proc = String(proc || '');
    if (proc && !r._L.some(x => x[1] === proc)) r._L.push([date, proc]);
    const days = new Set(r._L.map(x => md(x[0])));
    r[4] = r._L.map(([d, p]) => p + (days.size > 1 && md(d) ? '（' + md(d) + '）' : '')).join(' + ');
    if (major(proc) && !major(r._p || '') && date instanceof Date) { r[3] = date; r._p = proc; }
  };
  cand.getRange(8, 1, n - 7, 5).getValues().forEach(([flag, name, mrn, date, proc]) => {
    mrn = String(mrn).trim();
    if (!mrn || !/^\d{8}$/.test(mrn)) return;
    if (have.has(mrn) || flag !== '新個案') { if (known.has(mrn)) merge(known.get(mrn), date, proc); else known.set(mrn, Object.assign(['', name, mrn, date, String(proc || '')], { _p: String(proc || ''), _L: [[date, String(proc || '')]] })); return; }
    if (add.has(mrn)) { merge(add.get(mrn), date, proc); return; }
    add.set(mrn, Object.assign(['待討論', name, "'" + mrn, date, String(proc || '')], { _p: String(proc || ''), _L: [[date, String(proc || '')]] }));
  });
  // 已在追蹤表、還沒開刀、手術日或術式空白的：用刀表補上
  if (known.size) {
    const tv = trk.getRange(2, 1, trk.getLastRow() - 1, 5).getValues();
    tv.forEach((r, i) => {
      const k = known.get(String(r[2]).trim().replace(/^'/, '')), st = String(r[0]);
      if (!k || ['已開刀', '不需手術'].includes(st)) return;
      if (!(r[3] instanceof Date) && k[3] instanceof Date) trk.getRange(i + 2, 4).setValue(k[3]);
      if (!String(r[4]).trim() && k[4]) trk.getRange(i + 2, 5).setValue(k[4]);
    });
  }
  if (!add.size) return 0;
  // 找個案追蹤最後一個有姓名或病歷號的列（G、H 欄預先填了公式，不能用 getLastRow）
  const bc = trk.getRange('B2:C').getValues();
  let last = 1;
  bc.forEach((r, i) => { if (String(r[0]).trim() || String(r[1]).trim()) last = i + 2; });
  const rows = [...add.values()].map(r => r.slice(0, 5)), r0 = last + 1;
  trk.getRange(r0, 1, rows.length, 5).setValues(rows);
  const note = '刀表自動加入 ' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d');
  trk.getRange(r0, 14, rows.length, 1).setValues(rows.map(() => [note]));
  for (let r = r0; r < r0 + rows.length; r++) {
    if (!trk.getRange(r, 7).getFormula()) trk.getRange(r, 7, 1, 2).setFormulas([[csTrackerG_(r), csTrackerH_(r)]]);
  }
  return rows.length;
}

function csDateStr_(d) {
  if (!(d instanceof Date)) return String(d || '');
  return Utilities.formatDate(d, 'Asia/Taipei', 'M/d') + '（' + '日一二三四五六'[d.getDay()] + '）';
}

function csFindTab_(tabs, title) {
  for (const t of tabs) {
    if (t.getTitle().trim() === title) return t;
    const c = csFindTab_(t.getChildTabs(), title);
    if (c) return c;
  }
  return null;
}

// 交班單「癌症討論會」分頁：版型跟交班單其他分頁一樣（7 欄、每格多行、日期寫在每行前面、黑字無底色）
// 只有 Plan 欄（＝個案追蹤 O 欄 會後待辦／注意事項）會從交班單同步回追蹤表
const CS_DOC_HEAD = ['手術日／病人', 'Past history', 'Present illness', '討論會', 'Treatment', 'Exam, lab', 'Plan'];
const CS_DOC_W = [82, 89, 137, 97, 92, 161, 158];   // 跟「目前住院中」分頁一樣的欄寬（pt）
const CS_DOC_PLAN = 6;
function csDocRow_(r, dv) {
  const md = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Taipei', 'M/d') : '';
  const T = x => String(x == null ? '' : x).trim().replace(/^'/, '');
  const lines = a => a.map(T).filter(Boolean).join('\n');
  const slot = (T(r[4]).match(/\b(0?8:?30|12:?00|TF\s*\d?)\b/i) || [])[1] || '';
  dv = dv || [];
  const note = T(dv[17]), pmh = (note.match(/PMH[:：]\s*([^；]+)/) || [])[1] || '';
  const bx = [T(dv[9]), dv[10] instanceof Date ? md(dv[10]) : T(dv[10])].filter(Boolean);
  return [
    lines([csDateStr_(r[3]) + (slot ? ' ' + slot.replace(/\s/g, '').toUpperCase() : ''), r[1], r[2], r[8] ? r[8] + ' VS' : '']),
    lines([dv[15], pmh && pmh !== T(dv[15]) ? pmh : '']),
    lines([r[9]]),
    lines([md(r[5]) ? md(r[5]) + (r[5] > csToday_() ? ' 將討論' : ' 討論') + (T(r[12]) ? '（' + T(r[12]) + '）' : '') : String(r[0]) === '待討論' && r[6] instanceof Date ? '⚠ 還沒排討論會（最晚 ' + md(r[6]) + '）' : '', r[10]]),
    lines([md(r[3]) + ' ' + T(r[4]).replace(/\(全\)/, '').trim(), dv[14] ? 'ADT：' + T(dv[14]) : '', r[0] !== '已討論-待手術' ? '【' + r[0] + '】' : '']),
    lines([dv[8] ? 'PSA ' + T(dv[8]) : '', bx.length ? 'Bx ' + bx.reverse().join(' ') : '', dv[12] ? 'MRI ' + T(dv[12]) : '',
      dv[13] ? 'Prostate ' + T(dv[13]) + (/cc|ml/i.test(T(dv[13])) ? '' : ' cc') : '', dv[16] ? 'IIEF-5 ' + T(dv[16]) : '']),
    T(r[14]) || csAutoPlan_(r, dv),
  ];
}
// Plan 沒寫時自動帶入：手術日＋術式、本週討論、RARP 術前缺哪些、切片到手術太近、ADT
// Plan 沒寫時自動帶入「入院要注意的事」（不寫手術、討論會）：從診斷(J)、討論結論(K)、備註(N)、達文西術前（ADT、手術史、備註 PMH）找關鍵字
const CS_PLAN_RULES = [
  [/aspirin|plavix|clopidogrel|bokey|ticagrelor|brilinta|rivaroxaban|xarelto|apixaban|eliquis|edoxaban|lixiana|dabigatran|pradaxa|warfarin|coumadin|DOAC|NOAC|抗凝|抗血小板/i, m => '抗凝／抗血小板（' + m + '）：入院前確認停藥日期'],
  [/IVC filter|\bDVT\b|thrombosis/i, () => 'DVT 病史：確認 IVC filter／抗凝橋接安排'],
  [/\bCAD\b|stent|\bPCI\b|CABG|heart failure|\bHF\b|cardiomegaly|pericardial/i, () => '心臟病史：術前心臟評估，必要時會診心臟科'],
  [/pacemaker|\bPPM\b|\bICD\b/i, () => '心律調節器：術前會診調整設定'],
  [/ESRD|\bH\/D\b|hemodialysis|dialysis|洗腎/i, () => '洗腎：安排術前一天與術後透析'],
  [/\bDM\b|diabetes|T2DM/i, () => 'DM：入院血糖監測'],
  [/pembro|keytruda|nivo|opdivo|\bIO\b|immunotherapy|chemo|FOLFOX|gemcitabine|cisplatin|docetaxel/i, m => '全身治療（' + m + '）：確認最後一劑日期'],
  [/ADT|LHRH|GnRH|eligard|leupro|lupron|zoladex|firmagon|degarelix|bicalutamide/i, () => 'ADT：確認最後一次用藥日期'],
  [/colon prep|rect(um|al) invasion|colon/i, () => '術前 bowel prep'],
  [/hernia|mesh|laparotomy|colectomy|gastrectomy|abdominal surgery/i, m => '腹部手術史（' + m + '）：注意沾黏'],
];
function csAutoPlan_(r, dv) {
  const T = x => String(x == null ? '' : x).trim();
  dv = dv || [];
  const txt = [r[9], r[10], r[13], dv[14], dv[15], dv[17]].map(T).join(' ');
  const out = [];
  CS_PLAN_RULES.forEach(([re, f]) => {
    const all = [...new Set((txt.match(new RegExp(re.source, 'gi')) || []).map(x => x.trim()))];
    if (all.length) { const line = f(all.join('、')); if (out.indexOf(line) < 0) out.push(line); }
  });
  const op = T(r[4]);
  if (/RARP|prostatectomy/i.test(op)) {
    if (/TURP|TUEP|TUIP|HoLEP|HIFU/i.test(txt)) out.push('曾經尿道手術（TURP 等）：注意 bladder neck');
    const miss = [[8, 'PSA'], [9, '切片 GS'], [12, 'MRI'], [13, '攝護腺體積'], [16, 'IIEF-5']].filter(([i]) => !T(dv[i])).map(x => x[1]);
    if (miss.length) out.push('入院前補：' + miss.join('、'));
    if (typeof dv[11] === 'number' && dv[11] < 6) out.push('切片→手術 ' + dv[11] + ' 週（<6 週）');
  }
  return out.join('\n');
}

function csSyncDoc_(ss, st) {
  if (!st.docUrl) return '未設定交班單網址（說明!B1），略過同步';
  const id = (st.docUrl.match(/\/document\/d\/([\w-]+)/) || [])[1];
  if (!id) return '交班單網址格式不對（說明!B1）';
  const tab = csFindTab_(DocumentApp.openById(id).getTabs(), st.docTab);
  if (!tab) throw new Error('交班單找不到「' + st.docTab + '」分頁：請在交班單新增一個這個名稱的分頁');
  const body = tab.asDocumentTab().getBody();
  const props = PropertiesService.getScriptProperties();
  const wrote = JSON.parse(props.getProperty('ccDocW') || '{}');   // 上次寫到交班單的 Plan（雜湊），用來判斷交班單上有沒有被改

  const trk = ss.getSheetByName(CS.TRK);
  const n = trk.getLastRow();
  const v = n > 1 ? trk.getRange(2, 1, n - 1, 17).getValues() : [];
  const idx = new Map(v.map((r, i) => [String(r[2]).trim().replace(/^'/, ''), i]));
  const dvs = ss.getSheetByName(CS.DV);
  const dvRows = dvs && dvs.getLastRow() > 1 ? dvs.getRange(2, 1, dvs.getLastRow() - 1, CS_DV_N).getValues() : [];
  const dvBy = new Map(dvRows.map(r => [String(r[3]).trim().replace(/^'/, ''), r]));

  // 1) 交班單 → 追蹤表：Plan 欄跟上次寫的不一樣，代表在交班單上改過，寫回個案追蹤 O 欄
  let back = 0;
  const tb0 = body.getTables()[0];
  if (tb0) {
    for (let k = 1; k < tb0.getNumRows(); k++) {
      const row = tb0.getRow(k), nc = row.getNumCells();
      if (nc < 2) continue;
      const mrn = (row.getCell(0).getText().match(/\d{8}/) || [])[0];
      const txt = row.getCell(Math.min(CS_DOC_PLAN, nc - 1)).getText().trim();
      if (!mrn) continue;
      const i = idx.get(mrn);
      if (i === undefined) continue;
      if (mrn in wrote) { if (csHash_(txt) === wrote[mrn]) continue; }
      else if (!txt || txt === String(v[i][14]).trim() || txt === csAutoPlan_(v[i], dvBy.get(mrn))) continue;
      trk.getRange(i + 2, 15).setValue(txt); v[i][14] = txt; back++;
    }
  }

  // 2) 追蹤表 → 交班單：只列已討論、手術日在今天以後的病人
  const today = csToday_();
  // 已討論待手術＋已排入（討論會前就先列出來），手術日 ≥ 今天（含今天開刀的；用日期字串比，避免時區誤差）
  const ymd = d => Utilities.formatDate(d, 'Asia/Taipei', 'yyyy-MM-dd'), t0 = ymd(today);
  const sched = r => String(r[0]) === '已排入' && r[5] instanceof Date && ymd(r[5]) >= t0;   // 排入今天或之後的討論會
  const open = r => CS_OPEN.includes(String(r[0])) && r[3] instanceof Date && ymd(r[3]) >= t0;
  const nxm = ymd(csNextMtg_());
  const late = r => String(r[0]) === '待討論' && r[3] instanceof Date && ymd(r[3]) >= t0 && r[6] instanceof Date && ymd(r[6]) <= nxm;   // 這次不討論就來不及
  const tm = d => d instanceof Date ? d.getTime() : 9e15;
  const list = v.filter(r => (sched(r) || open(r) || late(r)) && (String(r[1]).trim() || String(r[2]).trim()))
    .sort((a, b) => late(b) - late(a) || sched(b) - sched(a) || (sched(a) ? tm(a[5]) - tm(b[5]) : 0) || tm(a[3]) - tm(b[3]));
  const rows = list.map(r => csDocRow_(r, dvBy.get(String(r[2]).trim().replace(/^'/, ''))));
  const sig = JSON.stringify([st.docUrl, st.docTab, rows, 'v5']);
  if (!back && props.getProperty('csDocSig') === sig) return '交班單已是最新';

  body.clear();
  body.appendParagraph('癌症討論會（本週要討論＋已討論待手術）').editAsText().setForegroundColor('#000000');
  body.appendParagraph('自動整理自癌症討論會追蹤表，' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d HH:mm') + ' 更新；Plan 沒寫的會自動帶入簡單 plan，可直接改，約一小時內同步回追蹤表；其他欄會被覆蓋')
    .editAsText().setFontSize(9).setForegroundColor('#000000');
  const w = {};
  if (rows.length) {
    const tb = body.appendTable([CS_DOC_HEAD, ...rows]);
    tb.editAsText().setForegroundColor('#000000');
    CS_DOC_W.forEach((x, c) => tb.setColumnWidth(c, x));
    list.forEach((r, k) => { w[String(r[2]).trim().replace(/^'/, '')] = csHash_(rows[k][CS_DOC_PLAN]); });
  } else {
    body.appendParagraph('（目前沒有待手術的病人）');
  }
  try { const p0 = body.getChild(0); if (p0.getType() === DocumentApp.ElementType.PARAGRAPH && !p0.asParagraph().getText()) p0.removeFromParent(); } catch (e) { /* 只剩一段時不能刪 */ }
  props.setProperty('csDocSig', sig);
  props.setProperty('ccDocW', JSON.stringify(w));
  return (back ? `交班單改了 ${back} 位的 Plan，已寫回追蹤表；` : '') + '已同步 ' + rows.length + ' 位到交班單';
}

// ---------- 從 Drive 讀討論會檔案 ----------
// 讀 說明!B4 資料夾（含子資料夾）裡近 CS_DRIVE_DAYS 天新增／修改的 docx：
//   「…給放射科.docx」：Combined Conference 名單表格（姓名病歷號年齡｜病史｜影像＋Plan｜主治＋報告醫師；下一列 Discussion）
//   「…癌症討論會….docx」：泌尿生殖癌團隊會議個案討論紀錄單（開會日期、主治、姓名、病歷號、Investigation 表、@Surgery）
// 已讀過且沒改過的檔案記在指令碼屬性 ccDriveSeen2（讀失敗的不記，下次重試）。寫入規則：新病人加一列；舊病人只補空白欄位。
const CS_DRIVE_DAYS = 45;
const CS_DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';

function cancerDriveScan() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return '忙碌中，稍後再試';
  try {
    const ss = SpreadsheetApp.openById(CANCER_ID);
    const st = csSettings_(ss);
    if (!st.driveId && !st.photoId) return '未設定討論會 Drive 資料夾（說明!B4／B5）';
    const props = PropertiesService.getScriptProperties();
    const seen = JSON.parse(props.getProperty('ccDriveSeen2') || '{}');
    const since = Utilities.formatDate(new Date(Date.now() - CS_DRIVE_DAYS * 864e5), 'UTC', "yyyy-MM-dd'T'HH:mm:ss");
    const files = [], fdate = {};
    if (st.driveId) csDateFolders_(st.driveId).forEach(({ folder, date }) => {
      const it = folder.getFiles();
      while (it.hasNext()) {
        const f = it.next(), mt = f.getMimeType();
        if (mt !== CS_DOCX && mt !== 'application/pdf') continue;
        if (/副本|copy of|複本/i.test(f.getName())) continue;
        fdate[f.getId()] = date;
        if (seen[f.getId()] !== f.getLastUpdated().getTime()) files.push(f);
      }
    });
    if (st.driveId) [`mimeType = '${CS_DOCX}' and (title contains '放射科' or title contains '癌症討論會' or title contains '紀錄')`,
      `mimeType = 'application/pdf' and (title contains '討論會' or title contains 'GU' or title contains '紀錄')`].forEach(q => {
      const it = DriveApp.searchFiles(`modifiedDate > '${since}' and ` + q);
      while (it.hasNext()) {
        const f = it.next(), m = f.getLastUpdated().getTime();
        if (/副本|copy of|複本/i.test(f.getName())) continue;   // 草稿副本不讀（例如「1126 給放射科.docx 的副本」）
        if (f.getId() in fdate || seen[f.getId()] === m || !csInFolder_(f, st.driveId)) continue;
        files.push(f);
      }
    });
    const imgs = csImages_([st.driveId, st.photoId], since, seen);
    files.push(...imgs.list);
    const pts = [], rosters = [];
    let bad = 0, later = 0;
    const t0 = Date.now();
    files.forEach(f => {
      if (Date.now() - t0 > 150 * 1000) { later++; return; }   // 最多讀 2.5 分鐘，剩下的下一輪再讀（每小時排程有 6 分鐘上限）
      try {
        const mt = f.getMimeType();
        let got;
        if (mt === 'application/pdf') got = csParseRecordText_(csPdfText_(f), f);
        else if (/^image\//.test(mt)) { const t = csOcrText_(f); got = /病歷號碼|Medical Record Number/i.test(t) ? csParseRecordText_(t, f) : csParseAgendaText_(t, f); }
        else got = csParseMeeting_(csDocx_(f.getBlob()), f);
        got.forEach(p => { p.fid = f.getId(); p.list = /放射科/.test(f.getName()); if (fdate[f.getId()]) p.date = fdate[f.getId()]; });   // 討論會日期以資料夾名稱為準
        pts.push(...got);
        if (/放射科/.test(f.getName())) rosters.push({ fid: f.getId(), date: fdate[f.getId()] || (got[0] ? got[0].date : csMeetDate_('', f)), mrns: got.map(p => p.mrn) });
        seen[f.getId()] = f.getLastUpdated().getTime();   // 讀成功才記住，失敗的下次重試
      } catch (e) { bad++; console.log('讀不到 ' + f.getName(), e); }
    });
    let msg = '讀了 ' + (files.length - bad - later) + ' 個新檔案' + (bad ? `（${bad} 個讀不到，下次重試）` : '') + (later ? `（${later} 個下一輪再讀）` : '') + (imgs.left ? `（還有 ${imgs.left} 張圖片下次再讀）` : '');
    const back = csRosterRevert_(ss, rosters);
    if (back) msg += `；草稿名單移除 ${back} 位（已退回原狀態）`;
    if (pts.length) {
      const r = csApplyMeeting_(ss, pts);
      SpreadsheetApp.flush();
      csSyncDv_(ss);
      const dv = csDvFill_(ss, pts);
      msg += `：新增 ${r.add} 位、更新 ${r.upd} 位` + (dv ? `、達文西術前補 ${dv} 格` : '');
    }
    const keep = Object.entries(seen).sort((a, b) => b[1] - a[1]).slice(0, 300);
    props.setProperty('ccDriveSeen2', JSON.stringify(Object.fromEntries(keep)));
    console.log(msg);
    return msg;
  } finally { lock.releaseLock(); }
}

function csInFolder_(f, root) {
  let lvl = [f];
  for (let d = 0; d < 6 && lvl.length; d++) {
    const nx = [];
    for (const x of lvl) {
      const it = x.getParents();
      while (it.hasNext()) { const p = it.next(); if (p.getId() === root) return true; nx.push(p); }
    }
    lvl = nx;
  }
  return false;
}

// docx → [{p:段落}|{row:[儲存格文字]}]
function csDocx_(blob) {
  const part = Utilities.unzip(blob.setContentType('application/zip')).find(b => b.getName() === 'word/document.xml');
  if (!part) return [];
  const x = part.getDataAsString('UTF-8')
    .replace(/<w:tbl(?:\s[^>]*)?>/g, '\n').replace(/<\/w:tbl>/g, '\n')
    .replace(/<w:(?:tab|br|cr)\/>/g, ' ').replace(/<\/w:p>/g, '¶').replace(/<\/w:tc>/g, '\t').replace(/<\/w:tr>/g, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const items = [];
  x.split('\n').forEach(line => {
    if (line.includes('\t')) {
      const cells = line.split('\t'); cells.pop();
      items.push({ row: cells.map(c => c.replace(/¶/g, ' ').replace(/\s+/g, ' ').trim()) });
    } else line.split('¶').forEach(t => { t = t.replace(/\s+/g, ' ').trim(); if (t) items.push({ p: t }); });
  });
  return items;
}

function csYmd_(y, m, d) { y = +y; return y > 2000 ? new Date(y, +m - 1, +d) : null; }
function csMeetDate_(text, f) {
  let m = text.match(/(20\d\d)[-\/](\d{1,2})[-\/](\d{1,2})\s*0?7[:：]\d\d/) || text.match(/開會日期[:：]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/);
  if (m) return csYmd_(m[1], m[2], m[3]);
  m = f.getName().match(/(20\d\d)(\d\d)(\d\d)/);
  if (m) return csYmd_(m[1], m[2], m[3]);
  const ps = f.getParents();
  if (ps.hasNext()) {
    const n = ps.next().getName().match(/^(\d\d)(\d\d)$/);
    if (n) { const y = new Date().getFullYear(); let d = new Date(y, +n[1] - 1, +n[2]); if (d - new Date() > 200 * 864e5) d = new Date(y - 1, +n[1] - 1, +n[2]); return d; }
  }
  return null;
}
function csPlanOp_(plan) {
  const m = plan.match(/(20\d\d)\/(\d{1,2})\/(\d{1,2})/);
  return {
    date: m ? csYmd_(m[1], m[2], m[3]) : '',
    op: plan.replace(/(20\d\d)\/\d{1,2}\/\d{1,2}/, '').replace(/\b0?8:?30\b/, '08:30').replace(/\b12:?00\b/, '12:00').replace(/\s+/g, ' ').trim(),
  };
}
const csFirst_ = (s, re) => ((String(s || '').match(re) || [])[1] || '').trim();

function csParseMeeting_(items, f) {
  const text = items.map(i => i.p || i.row.join(' | ')).join('\n');
  const date = csMeetDate_(text, f), src = f.getName().replace(/\.docx$/i, '');
  const out = [];
  if (/討論紀錄單/.test(text)) {
    text.split(/個案討論紀錄單/).slice(1).forEach(b => {   // 泌尿生殖癌／泌尿放射科團隊會議…都算
      const mrn = csFirst_(b, /病歷號碼[:：]\s*(\d{8})/);
      if (!mrn) return;
      const bd = b.match(/開會日期[:：]\s*(\d{4})\/(\d{1,2})\/(\d{1,2})/);
      const p = { date: (bd && csYmd_(bd[1], bd[2], bd[3])) || date, mrn, src,
        name: csFirst_(b, /姓名[:：]\s*([^\s|]+)/), vs: csFirst_(b, /主治醫師[:：]\s*([^|\n]+)/).replace(/(醫師|主任|部長)/g, '').replace(/\s+/g, ''),
        rep: '', disc: '', opDate: '', op: '', dv: {} };
      const pmh = csFirst_(b, /Past medical history[:：]\s*([^\n]+)/), cf = csFirst_(b, /Clinical findings[:：]\s*([^\n]+)/);
      let mri = '', risk = '', bone = '', tx = '';
      b.split('\n').filter(l => l.includes(' | ')).forEach(l => {
        const c = l.split(' | ').map(x => x.trim()), k = (c[0] || '').toLowerCase(), dt = c[1] || '', res = c.slice(2).join(' ');
        if (/^psa/.test(k)) { const v = csFirst_(res, /PSA[:：]?\s*([\d.]+)/i); const fp = csFirst_(res, /\(([\d.]+\s*%)\)/); if (v) p.dv.psa = v + (dt ? `（${dt}）` : '') + (fp ? `，fPSA ${fp}` : ''); }
        else if (/biopsy/.test(k)) {
          const gs = res.match(/(\d)\s*\+\s*(\d)\s*=\s*\d+/);
          let pos = 0, tot = 0; (res.match(/\b(\d{1,2})\/(\d{1,2})\b/g) || []).forEach(x => { const [a, z] = x.split('/'); pos += +a; tot += +z; });
          const vol = csFirst_(res, /([\d.]+)\s*cc/i);
          if (gs) p.dv.gs = `GS ${gs[1]}+${gs[2]}` + (tot ? `，${pos}/${tot} cores` : '');
          if (dt) p.dv.bx = dt.replace(/-/g, '/');
          if (vol) p.dv.vol = vol + '（切片時 TRUS）';
        }
        else if (/mri/.test(k)) mri = `${dt.replace(/-/g, '/')}：${res}`.slice(0, 200);
        else if (/trus|echo/.test(k) && !p.dv.vol) { const vol = csFirst_(res, /([\d.]+)\s*cc/i); if (vol) p.dv.vol = vol + '（TRUS）'; }
        else if (/bone scan/.test(k)) bone = /no |negative|low probability/i.test(res) ? 'bone scan(-)' : 'bone scan 見報告';
        else if (/risk group/.test(k)) risk = c[1] || '';
        else if (/@\s*surgery|^@?\s*plan\b|^treatment/.test(k)) {   // 有日期＝預定手術（例：Plan｜2026/12/24 08:30｜RA adrenalectomy）；沒日期＝計畫文字（例：Surgery or not?）
          const m = dt.match(/(20\d\d)[-\/.](\d{1,2})[-\/.](\d{1,2})/), tm = (dt.match(/(\d{1,2}:\d\d)\s*$/) || [])[1] || '';
          if (m && res) { p.opDate = csYmd_(m[1], m[2], m[3]); p.op = (res + (tm ? ' ' + tm : '')).trim(); } else tx = [c[1], res].filter(Boolean).join(' ');
        }
      });
      if (mri) p.dv.mri = mri;
      if (/TURP|TUEP|HIFU|hernia|TURBT/i.test(pmh)) p.dv.hx = pmh;
      p.dv.note = [risk && risk + ' risk', bone, pmh && 'PMH：' + pmh].filter(Boolean).join('；');
      p.diag = [cf, csFirst_(mri, /(y?c?T[1-4x][a-c]?\s*N[0-9x])/i), p.dv.gs].filter(Boolean).join('，').slice(0, 250);
      if (tx) p.disc = tx;
      out.push(p);
    });
    return out;
  }
  const rows = items.filter(i => i.row).map(i => i.row);
  rows.forEach((r, k) => {
    const m = (r[0] || '').match(/^(.{2,6}?)\s*(\d{8})\s*(\d{1,3})\s*y\/o\s*([MF])/i);
    if (!m) return;
    const hist = r[1] || '', img = r[2] || '', vc = r[3] || '';
    const plan = csFirst_(img, /Plan[:：]\s*(.+)$/i), io = img.replace(/Plan[:：].*$/i, '').trim();
    const po = csPlanOp_(plan);
    const nx = rows[k + 1] || [];
    const disc = /^Discussion/i.test(nx[0] || '') ? nx.join(' ').replace(/^Discussion[:：]?\s*/i, '').trim() : '';
    const cT = csFirst_(io, /(y?c?T[1-4x][a-c]?\s*N[0-9x])/i);
    const gs = csFirst_(hist, /Gleason score\s*[=:：]?\s*(\d\s*\+\s*\d)/i).replace(/\s/g, '');
    const psa = csFirst_(hist + ' ' + io, /PSA[^0-9]{0,15}([\d.]+)\s*ng/i);
    const mri = (io.match(/(20\d\d\/\d\d\/\d\d)\s*Prostate MRI(.*?)(?=20\d\d\/\d\d\/\d\d|$)/i) || []);
    out.push({
      date, mrn: m[2], name: m[1].trim(), src, disc,
      vs: csFirst_(vc, /^(.+?)(部長|主任|醫師)/), rep: csFirst_(vc, /報告醫師\s*(.+?)醫師/),
      opDate: po.date, op: po.op,
      diag: [hist, cT].filter(Boolean).join('，').slice(0, 250),
      dv: {
        psa, gs: gs ? 'GS ' + gs : '', mri: mri[0] ? `${mri[1]}：${mri[2].trim()}`.slice(0, 200) : '',
        vol: csFirst_(io, /size[:：]?\s*([\d.]+)\s*(?:ml|cc)/i), adt: /ADT/i.test(hist) ? '有（' + csFirst_(hist, /((?:s\/p\s*)?(?:neoadjuvant|neo-)?\s*ADT[^,，;；]*)/i) + '，藥物／日期待補）' : '',
        hx: (hist.match(/s\/p\s*(TURP|TUEP|TUIP|HIFU|TURBT|RARC)[^,，;；]*/gi) || []).join('；'),
      },
    });
  });
  return out;
}

// 寫進個案追蹤：新病人加一列；舊病人只補空白、更新討論會日期與狀態
function csApplyMeeting_(ss, pts) {
  const trk = ss.getSheetByName(CS.TRK), n = trk.getLastRow();
  const v = n > 1 ? trk.getRange(2, 1, n - 1, 17).getValues() : [];
  const idx = new Map();
  v.forEach((r, i) => { const k = String(r[2]).trim().replace(/^'/, ''); if (k) idx.set(k, i); });
  let last = 1;
  v.forEach((r, i) => { if (String(r[1]).trim() || String(r[2]).trim()) last = i + 2; });
  const today = csToday_(), md = d => Utilities.formatDate(d, 'Asia/Taipei', 'M/d');
  let add = 0, upd = 0;
  pts.sort((a, b) => (a.date || 0) - (b.date || 0)).forEach(p => {
    const i = idx.get(p.mrn);
    if (i === undefined) {
      const st = p.date && p.date > today ? '已排入' : (p.opDate && p.opDate < today ? '待確認' : '已討論-待手術');
      const r0 = ++last;
      trk.getRange(r0, 1, 1, 6).setValues([[st, p.name, "'" + p.mrn, p.opDate || '', p.op || '', p.date || '']]);
      trk.getRange(r0, 7, 1, 2).setFormulas([[csTrackerG_(r0), csTrackerH_(r0)]]);
      trk.getRange(r0, 9, 1, 6).setValues([[p.vs || '', p.diag || '', p.disc || '', '', p.rep || '', 'Drive 匯入：' + p.src]]);
      const au = { c4: csHash_(p.opDate), c5: csHash_(p.op), c6: csHash_(p.date), c9: csHash_(p.vs), c10: csHash_(p.diag), c11: csHash_(p.disc), c13: csHash_(p.rep), c14: csHash_('Drive 匯入：' + p.src) };
      if (p.date && p.date > today) { au.pf = ''; au.ps = '__new__'; au.pd = csHash_(p.date); }
      csAutoSet_(p.mrn, au);
      const row = new Array(17).fill(''); row[0] = st; row[2] = p.mrn; row[3] = p.opDate; row[5] = p.date;
      v.push(row); idx.set(p.mrn, v.length - 1); add++;
      return;
    }
    const r = v[i], row = i + 2, au = csAutoGet_(p.mrn);
    let ch = false;
    const set = (c, val) => {
      if (val === '' || val == null || csHash_(val) === csHash_(r[c - 1])) return;
      r[c - 1] = val; trk.getRange(row, c).setValue(val); au['c' + c] = csHash_(val); ch = true;
    };
    const blank = c => String(r[c - 1] instanceof Date ? 'd' : r[c - 1] || '').trim() === '';
    const mine = c => au['c' + c] && au['c' + c] === csHash_(r[c - 1]);   // 程式填的，之後沒人改過
    const ok = c => blank(c) || mine(c);
    if (p.date) {
      const prevF = r[5] instanceof Date ? csHash_(r[5]) : '', prevSt = String(r[0]);
      const later = r[5] instanceof Date && p.date > r[5];
      if (ok(6) || later) {
        if (p.date > today && !au.pf && (blank(6) || later)) { au.pf = r[5] instanceof Date ? Utilities.formatDate(r[5], 'Asia/Taipei', 'yyyy-MM-dd') : ''; au.ps = prevSt; au.pd = csHash_(p.date); }
        set(6, p.date);
      }
      const st = String(r[0]);
      if (st === '待討論' || (st === '已排入' && p.date <= today)) set(1, p.date > today ? '已排入' : '已討論-待手術');
      if (p.date <= today) { delete au.pf; delete au.ps; delete au.pd; }
      void prevF;
    }
    if (ok(4) && p.opDate) set(4, p.opDate);
    if (ok(5) && p.op) set(5, p.op);
    if (ok(9) && p.vs) set(9, p.vs);
    if ((ok(10) || /資料待補/.test(String(r[9]))) && p.diag) set(10, p.diag);
    if (ok(11) && p.disc) set(11, p.disc);
    if (ok(13) && p.rep) set(13, p.rep);
    csAutoSet_(p.mrn, au);
    if (ch) upd++;
  });
  return { add, upd };
}

// 「達文西術前」只補空白欄位（或把自動帶入的簡短版換成檔案裡較完整的）；回傳補了幾格
function csDvFill_(ss, pts) {
  const sh = ss.getSheetByName(CS.DV);
  if (!sh || sh.getLastRow() < 2) return 0;
  const v = sh.getRange(2, 1, sh.getLastRow() - 1, CS_DV_N).getValues();
  const idx = new Map(v.map((r, i) => [String(r[3]).trim().replace(/^'/, ''), i]));
  const col = { psa: 9, gs: 10, bx: 11, mri: 13, vol: 14, adt: 15, hx: 16, note: 18 };
  let n = 0;
  pts.forEach(p => {
    const i = idx.get(p.mrn);
    if (i === undefined || !p.dv) return;
    Object.entries(col).forEach(([k, c]) => {
      const val = p.dv[k];
      if (!val) return;
      const cur = String(v[i][c - 1] instanceof Date ? 'd' : v[i][c - 1] || '').trim();
      // 空白、或只是自動帶入的簡短版（新內容完整包含舊內容）才寫；手動填的不覆蓋
      if (cur && !(k === 'note' && cur === '自動帶入（請核對）') && !(String(val).length > cur.length && String(val).includes(cur))) return;
      const w = k === 'bx' ? (csYmd_(...(String(val).split('/'))) || val) : val;
      sh.getRange(i + 2, c).setValue(w); v[i][c - 1] = w; n++;
    });
  });
  return n;
}

// ---------- PDF ----------
// Apps Script 不能直接讀 PDF：用 Drive API 複製成 Google 文件（自動轉文字）→ 讀內文 → 立刻永久刪除暫存檔。
// 需要 drive.file 權限（只能建立／刪除程式自己建的檔案）。
function csPdfText_(f) { return csOcrText_(f); }
// PDF 或圖片（JPG、PNG…）都用同一招：上傳一份並要求 Drive 轉成 Google 文件（Drive 內建免費 OCR），讀完刪除
function csOcrText_(f) {
  // 新檔是程式建立的，drive.file 權限即可
  const h = { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, b = 'cc' + Date.now();
  const meta = JSON.stringify({ name: '暫存-討論會轉文字（會自動刪除）', mimeType: 'application/vnd.google-apps.document' });
  const body = Utilities.newBlob(`--${b}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${meta}\r\n--${b}\r\nContent-Type: ${f.getMimeType()}\r\n\r\n`).getBytes()
    .concat(f.getBlob().getBytes()).concat(Utilities.newBlob(`\r\n--${b}--`).getBytes());
  const r = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=multipart&ocrLanguage=zh-TW&fields=id', {
    method: 'post', contentType: 'multipart/related; boundary=' + b, payload: body, headers: h, muteHttpExceptions: true });
  if (r.getResponseCode() >= 300) throw new Error('OCR 轉文字失敗 ' + r.getResponseCode() + ' ' + r.getContentText().slice(0, 200));
  const id = JSON.parse(r.getContentText()).id;
  try { return DocumentApp.openById(id).getBody().getText(); }
  finally { UrlFetchApp.fetch('https://www.googleapis.com/drive/v3/files/' + id, { method: 'delete', headers: h, muteHttpExceptions: true }); }
}

// 紀錄單轉成純文字後（PDF）表格會攤平，改用整段文字比對。中英文版紀錄單都適用
function csParseRecordText_(text, f) {
  const src = f.getName().replace(/\.(pdf|docx)$/i, ''), fdate = csMeetDate_(text, f);
  const D = '(20\\d\\d)[.\\/-](\\d{1,2})[.\\/-](\\d{1,2})';
  const dt = (b, re) => { const m = b.match(re); return m ? csYmd_(m[1], m[2], m[3]) : ''; };
  const ds = d => d ? Utilities.formatDate(d, 'Asia/Taipei', 'yyyy/MM/dd') : '';
  const out = [];
  text.split(/個案討論紀錄單|Case Discussion Record/i).forEach(b => {
    const mrn = csFirst_(b, /(?:病歷號碼|Medical Record Number)[:：]\s*(\d{8})/i);
    if (!mrn) return;
    const one = b.replace(/\s+/g, ' ');
    const p = { mrn, src, rep: '', disc: '', dv: {},
      date: dt(one, new RegExp('(?:開會日期|Meeting Date)[:：]\\s*' + D, 'i')) || fdate,
      name: csFirst_(one, /(?:姓名|Name)[:：]\s*(.+?)\s*(?:性別|Gender)/i).replace(/\s+/g, ''),
      vs: csFirst_(one, /(?:主治醫師|Attending Physician)[:：]\s*(.+?)\s*(?:姓名|Name[:：])/i).replace(/(醫師|主任|部長|\s)/g, ''),
    };
    // PSA：取最後一筆（排除 Free PSA）
    // PSA：有多筆就寫「最高 → 最近」（例如 ADT 前後）；排除 Free PSA
    const ps = []; let m; const re = /(?<!Free )PSA\s*(?:[:：]\s*)?(?:(20\d\d[.\/-]\d{1,2}[.\/-]\d{1,2})\s*)?([\d.]+)\s*(?:ng)?/gi;
    while ((m = re.exec(one))) if (+m[2] > 0) ps.push(m[2] + (m[1] ? `（${m[1].replace(/[.-]/g, '/')}）` : ''));
    if (ps.length) {
      const top = ps.reduce((a, b) => parseFloat(b) > parseFloat(a) ? b : a), last = ps[ps.length - 1];
      p.dv.psa = top === last ? last : `${top} → ${last}`;
    }
    const gs = [...one.matchAll(/(?:Gleason[’'`s]*\s*score|GS)\s*[:：=]?\s*(\d)\s*\+\s*(\d)/gi)].map(x => +x[1] + +x[2] * 0.1).sort((a, b) => b - a)[0];
    if (gs) p.dv.gs = 'GS ' + Math.floor(gs) + '+' + Math.round((gs % 1) * 10);
    const bx = dt(one, new RegExp('(?:TRUS )?biopsy\\s*' + D, 'i'));
    if (bx) p.dv.bx = ds(bx);
    const mri = one.match(new RegExp('(?:Prostate )?MRI\\s*' + D + '\\s*(.{0,180}?)(?=\\s(?:Bone scan|Chi Mei|Risk group|Plan|@|Investigation)|$)', 'i'));
    if (mri) p.dv.mri = `${mri[1]}/${mri[2]}/${mri[3]}：${mri[4].trim()}`;
    const vol = csFirst_(one, /(?:TRUS echo\s*\S+\s*(?:About\s*)?|Prostate[:：]\s*)([\d.]+)\s*(?:cc|ml)/i);
    if (vol) p.dv.vol = vol + '（TRUS）';
    const adt = one.match(new RegExp('ADT\\s*' + D + '\\s*([A-Za-z ]{3,30})', 'i'));
    if (adt) p.dv.adt = `${adt[4].trim()}（${adt[1]}/${adt[2]}/${adt[3]} 起）`;
    const pmh = csFirst_(one, /Past medical history[:：]\s*(.+?)\s*(?:Presenting|Clinical findings|ECOG|Investigation|Date Result|$)/i);
    if (/TURP|TUEP|HIFU|hernia|TURBT/i.test(pmh)) p.dv.hx = pmh;
    const risk = csFirst_(one, /Risk group\s*[:：]?\s*((?:Very |Unfavorable |Favorable )?(?:low|intermediate|high)(?: risk)?)/i);
    const bone = /Bone scan[^@]{0,120}?(no (obvious )?(bone )?metast|negative|low probability)/i.test(one) ? 'bone scan(-)' : '';
    const cT = csFirst_(one, /\b(y?c?T[1-4x][a-c]?\s*N[0-9x](?:\s*M[0-9x])?)\b/i);
    p.dv.note = [risk && risk.replace(/ risk$/i, '') + ' risk', bone, cT, pmh && 'PMH：' + pmh].filter(Boolean).join('；').slice(0, 200);
    const pl = one.match(new RegExp('(?:@\\s*Plan|@\\s*Surgery|Plan)\\s*' + D + '(?:\\s*' + D.replace(/\(/g, '(?:') + ')?\\s*(\\d\\d:\\d\\d)?\\s*(.{0,80}?)(?=\\s奇美|\\s泌尿生殖|$)', 'i'));
    p.opDate = pl ? csYmd_(pl[1], pl[2], pl[3]) : '';
    p.op = pl ? ((pl[5] || '') + ' ' + pl[4]).trim() : '';
    if (pl && !pl[4]) p.op = (pl[5] || '').trim();
    const stop = '\\s*(?:ECOG|Investigation|Date\\b|Past|Clinical findings|$)';
    const cf = csFirst_(one, new RegExp('Clinical findings[:：]\\s*(.*?)' + stop, 'i')) || csFirst_(one, new RegExp('Presenting symptoms[:：]\\s*(.*?)' + stop, 'i'));
    p.diag = [cf, cT, p.dv.gs].filter(Boolean).join('，').slice(0, 250);
    out.push(p);
  });
  return out;
}

// ---------- 自動填寫的紀錄（判斷欄位是不是程式填的、之後有沒有被人改過）----------
// 每位病人一筆 {c4:雜湊,…, pf:草稿改日期前的討論會日期, ps:原狀態, pd:草稿設定的日期雜湊}
function csHash_(v) {
  const s = v instanceof Date ? Utilities.formatDate(v, 'Asia/Taipei', 'yyyy-MM-dd') : String(v == null ? '' : v).trim().replace(/^'/, '');
  if (!s) return '';
  return Utilities.base64Encode(Utilities.computeDigest(Utilities.DigestAlgorithm.MD5, s, Utilities.Charset.UTF_8)).slice(0, 10);
}
// 存在追蹤表的隱藏分頁「自動紀錄」（A 病歷號、B 紀錄 JSON），一次執行只讀一次。
// 舊版存在指令碼屬性 ccA_<病歷號>（每人一筆，屬性會越來越多）：第一次讀到時搬進分頁並刪掉屬性。
const CS_AUTO_SHEET = '自動紀錄';
let csAutoMem_ = null;
function csAutoStore_() {
  if (csAutoMem_) return csAutoMem_;
  const ss = SpreadsheetApp.openById(CANCER_ID);
  let sh = ss.getSheetByName(CS_AUTO_SHEET);
  if (!sh) {
    sh = ss.insertSheet(CS_AUTO_SHEET);
    sh.getRange(1, 1, 1, 2).setValues([['病歷號', '程式自動填寫的紀錄（判斷欄位有沒有被人改過，請勿修改）']]);
    sh.setFrozenRows(1);
    sh.hideSheet();
  }
  const n = Math.max(sh.getLastRow(), 1);
  const row = new Map(), val = new Map();
  (n > 1 ? sh.getRange(2, 1, n - 1, 2).getValues() : []).forEach((r, i) => {
    const m = String(r[0]).replace(/^'/, '').trim();
    if (m && !row.has(m)) { row.set(m, i + 2); val.set(m, String(r[1] || '')); }
  });
  csAutoMem_ = { sh: sh, row: row, val: val, next: n + 1 };
  const P = PropertiesService.getScriptProperties(), all = P.getProperties();
  const old = Object.keys(all).filter(k => /^ccA_/.test(k));
  if (old.length) {
    const add = [];
    old.forEach(k => {
      const m = k.slice(4).trim();
      if (!m || val.has(m)) return;
      row.set(m, csAutoMem_.next + add.length); val.set(m, all[k]);
      add.push(["'" + m, all[k]]);
    });
    if (add.length) { sh.getRange(csAutoMem_.next, 1, add.length, 2).setValues(add); csAutoMem_.next += add.length; }
    old.forEach(k => P.deleteProperty(k));
  }
  return csAutoMem_;
}
// 想馬上搬（不等週四掃描）：在編輯器執行一次
function cancerMoveAutoProps() {
  const st = csAutoStore_();
  return '自動紀錄分頁共 ' + st.row.size + ' 人；指令碼屬性已沒有 ccA_ 開頭的紀錄';
}
function csAutoGet_(mrn) {
  try { return JSON.parse(csAutoStore_().val.get(String(mrn).trim()) || '{}'); } catch (e) { return {}; }
}
function csAutoSet_(mrn, o) {
  const st = csAutoStore_(), m = String(mrn).trim(), s = JSON.stringify(o || {});
  if (!m || st.val.get(m) === s) return;
  if (st.row.has(m)) st.sh.getRange(st.row.get(m), 2).setValue(s);
  else { st.sh.getRange(st.next, 1, 1, 2).setValues([["'" + m, s]]); st.row.set(m, st.next++); }
  st.val.set(m, s);
}

// 未來場次的「給放射科」名單是草稿：同一個檔案改版後被刪掉的人，退回加入前的討論會日期與狀態
// 指令碼屬性 ccRoster = {檔案ID: {d:'yyyy-MM-dd', m:[病歷號]}}
function csRosterRevert_(ss, rosters) {
  if (!rosters.length) return 0;
  const props = PropertiesService.getScriptProperties();
  const all = JSON.parse(props.getProperty('ccRoster') || '{}');
  const today = csToday_(), trk = ss.getSheetByName(CS.TRK), n = trk.getLastRow();
  const v = n > 1 ? trk.getRange(2, 1, n - 1, 6).getValues() : [];
  const idx = new Map(v.map((r, i) => [String(r[2]).trim().replace(/^'/, ''), i]));
  let back = 0;
  rosters.forEach(ro => {
    if (!ro.date) return;
    const key = Utilities.formatDate(ro.date, 'Asia/Taipei', 'yyyy-MM-dd'), old = all[ro.fid];
    if (old && old.d === key && ro.date > today) {
      const still = new Set(Object.values(all).filter(x => x !== old && x.d === key).flatMap(x => x.m).concat(ro.mrns));
      old.m.filter(m => !still.has(m)).forEach(m => {
        const i = idx.get(m), au = csAutoGet_(m);
        if (i === undefined || !au.pd || csHash_(v[i][5]) !== au.pd) return;   // 日期已被人改過就不動
        const row = i + 2;
        if (au.ps === '__new__') { trk.getRange(row, 1).setValue('待討論'); trk.getRange(row, 6).setValue(''); }
        else { trk.getRange(row, 6).setValue(au.pf ? csYmd_(...au.pf.split('-')) : ''); if (au.ps) trk.getRange(row, 1).setValue(au.ps); }
        delete au.pf; delete au.ps; delete au.pd; delete au.c6; csAutoSet_(m, au); back++;
      });
    }
    all[ro.fid] = { d: key, m: ro.mrns };
  });
  // 只留最近 30 個檔案
  const keep = Object.entries(all).sort((a, b) => (b[1].d > a[1].d ? 1 : -1)).slice(0, 30);
  props.setProperty('ccRoster', JSON.stringify(Object.fromEntries(keep)));
  return back;
}

// ---------- 圖片（拍照／截圖的「給放射科」議程）----------
// 讀 說明!B4、B5 資料夾（含 3 層子資料夾）裡近 CS_DRIVE_DAYS 天新增／修改的圖片。一次最多 CS_IMG_MAX 張（OCR 每張要幾秒），其餘下次讀。
const CS_IMG_TYPES = ['image/jpeg', 'image/png', 'image/gif', 'image/bmp', 'image/webp'];
const CS_IMG_MAX = 15;
function csImages_(roots, since, seen) {
  const ids = [], list = [], got = new Set();
  const walk = (f, d) => { ids.push(f.getId()); if (d >= 3) return; const it = f.getFolders(); while (it.hasNext()) walk(it.next(), d + 1); };
  roots.filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).forEach(id => { try { walk(DriveApp.getFolderById(id), 0); } catch (e) { console.log('讀不到資料夾 ' + id, e); } });
  const mt = '(' + CS_IMG_TYPES.map(t => `mimeType = '${t}'`).join(' or ') + ')';
  let left = 0;
  ids.forEach(id => {
    const it = DriveApp.searchFiles(`'${id}' in parents and trashed = false and modifiedDate > '${since}' and ${mt}`);
    while (it.hasNext()) {
      const f = it.next();
      if (got.has(f.getId()) || seen[f.getId()] === f.getLastUpdated().getTime()) continue;
      got.add(f.getId());
      if (list.length < CS_IMG_MAX) list.push(f); else left++;
    }
  });
  return { list, left };
}

// OCR 後的議程表文字：表格會被打散、順序不一定照列，所以只取「一位病人剛好出現一次」而且先後順序可靠的欄位：
//   姓名＋病歷號（8 碼）＋年齡 y/o 性別 → 一位病人；討論會日期（2026-11-26 07:30AM）；
//   「Plan: 日期 …」、主治（XX部長／主任）與報告醫師（XX醫師）依出現順序對應，數量對不上就不填（寧可空白也不要填錯人）。
// 病史、影像、GS、分期可能被 OCR 排到別人那段，不讀；手寫的 Discussion 也不讀。
// 測試：node cancer/ocr-test.js（用假資料 cancer/sample-ocr.txt）
function csParseAgendaText_(text, f) {
  const src = '圖片辨識（請核對）：' + f.getName().replace(/\.\w+$/, '');
  const t = String(text || '').replace(/\r/g, '').replace(/[|「」『』*\\]/g, ' ');
  const date = csMeetDate_(t, f);
  const pts = [];
  const re = /(?<!\d)(\d{8})\s{0,8}(\d{1,3})\s*y\s*[\/lI1]?\s*[o0]\s*([MF])\b/gi;
  let m, prev = 0;
  while ((m = re.exec(t))) {
    const before = t.slice(Math.max(prev, m.index - 24), m.index).replace(/\s+$/, '');
    // \u59d3\u540d\u7dca\u63a5\u5728\u75c5\u6b77\u865f\u524d\uff1b\u88ab OCR \u6253\u6563\u6642\uff0c\u5f80\u56de\u627e\u4e0a\u4e00\u4f4d\u4e4b\u5f8c\u300c\u55ae\u7368\u4e00\u884c 2\u20134 \u500b\u4e2d\u6587\u5b57\u300d\uff08\u6392\u9664 XX\u90e8\u9577\uff0f\u4e3b\u4efb\uff0f\u91ab\u5e2b\uff09
    const alone = t.slice(prev, m.index).split('\n').map(l => l.trim())
      .filter(l => /^[\u4e00-\u9fff]{2,4}$/.test(l) && !/(\u90e8\u9577|\u4e3b\u4efb|\u91ab\u5e2b)$/.test(l));
    const name = (before.match(/([\u4e00-\u9fff]{2,4})$/) || [])[1] || alone.pop() || '';
    prev = re.lastIndex;
    pts.push({ date, mrn: m[1], name, src, disc: '', vs: '', rep: '', opDate: '', op: '', diag: '', dv: {} });
  }
  if (!pts.length) return pts;
  const n = pts.length;
  const plans = [];
  const pr = /Plan\s*[:：;]?\s*(20\d\d)\s*\/\s*(\d{1,2})\s*\/\s*(\d{1,2})([^\n]*)/gi;
  while ((m = pr.exec(t))) plans.push(csPlanOp_(`${m[1]}/${m[2]}/${m[3]}${m[4]}`));
  if (plans.length === n) plans.forEach((p, i) => { pts[i].opDate = p.date; pts[i].op = p.op; });
  const docs = [];
  t.split('\n').forEach(l => {
    const d = l.replace(/\s+/g, '').match(/^([\u4e00-\u9fff]{2,4}?)(部長|主任|醫師)$/);
    if (d && d[1] !== '報告') docs.push({ name: d[1], vs: d[2] !== '醫師' });
  });
  // 主治多半是「部長／主任」，報告醫師是「醫師」：各 n 個就分開對應（不受 OCR 交錯順序影響）；
  // 主治也寫「醫師」時，總數剛好 2n 才依「主治、報告醫師」交替對應
  const vs = docs.filter(d => d.vs), rp = docs.filter(d => !d.vs);
  if (vs.length === n) pts.forEach((p, i) => { p.vs = vs[i].name; });
  if (rp.length === n) pts.forEach((p, i) => { p.rep = rp[i].name; });
  else if (!vs.length && docs.length === 2 * n) pts.forEach((p, i) => { p.vs = docs[2 * i].name; p.rep = docs[2 * i + 1].name; });
  return pts;
}

// ---------- 手機版（cancer.html「📱 手機版」）----------
// 病人資料只經過這裡：要 Google 登入且是核可帳號（canPHI_，在 Code.gs）。POST action=cc：
//   op:'load' → 本週討論（已排入）、討論後待手術、⚠ 狀態要更新（討論會或手術日已過）、待討論 四組名單（含達文西術前摘要）
//   op:'save' → 改一位病人的 狀態／討論會日期／討論結論(K)／Plan(O)；送來 prev（打開時的值），被別人改過就回 conflict
function ccApi_(b) {
  if (typeof canPHI_ === 'function' && !canPHI_(b.sess)) throw new Error('auth');
  const em = typeof authOn === 'function' && authOn() && typeof sessEmail_ === 'function' ? sessEmail_(b.sess) : '';
  const me = em && typeof meFor_ === 'function' ? meFor_(em) : null, who = me ? (me.name || em.split('@')[0]) : '';
  if (b.op === 'load') return ccLoad_();
  if (b.op === 'save') return ccSave_(b, who);
  if (b.op === 'apath') return ccPath_(b, who);
  throw new Error('bad op');
}
// A+ 交班小幫手按「🎗 加入癌症討論會」：新的惡性病理 → 個案追蹤（不等排程鎖，理由同 ccSave_）。
// 已在表上：手術日期已過＝寫 L 術後結果／病理，否則寫 J 診斷／影像分期（接在原本內容後面，同一段已經有就不重複）；
// 不在表上：加在最後一列，狀態「待討論」、B 姓名、C 病歷號、J 診斷＝病理、N 來源「A+ 病理 M/D（誰）」
function ccPath_(b, who) {
  const mrn = String(b.mrn || '').replace(/\D/g, '');
  if (!/^\d{8}$/.test(mrn)) throw new Error('mrn');
  const path = String(b.path || '').replace(/[ \t]+/g, ' ').trim().slice(0, 500);
  if (!path) throw new Error('path');
  const name = String(b.name || '').trim().slice(0, 20);
  const ss = SpreadsheetApp.openById(CANCER_ID), trk = ss.getSheetByName(CS.TRK), n = trk.getLastRow();
  const v = n > 1 ? trk.getRange(2, 1, n - 1, 17).getValues() : [];
  const src = 'A+ 病理 ' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d') + (who ? '（' + who + '）' : '');
  const i = v.findIndex(r => String(r[2]).trim().replace(/^'/, '') === mrn);
  if (i >= 0) {
    const row = v[i], st = String(row[0] || ''), op = row[3] instanceof Date && row[3].getTime() <= Date.now();
    const col = op ? 12 : 10, cur = String(row[col - 1] == null ? '' : row[col - 1]).trim();
    if (cur.replace(/\s+/g, ' ').indexOf(path) >= 0) return { st: 'same', status: st };
    trk.getRange(i + 2, col).setValue(cur ? cur + '\n' + path : path);
    return { st: 'updated', status: st, col: CS_TRK_HEAD[col - 1] };
  }
  // 最後一個有姓名或病歷號的列（G、H 欄預先填了公式，不能用 getLastRow）
  const bc = trk.getRange(2, 2, Math.max(1, n - 1), 2).getValues();
  let last = 1;
  bc.forEach((r, k) => { if (String(r[0]).trim() || String(r[1]).trim()) last = k + 2; });
  const r0 = last + 1;
  trk.getRange(r0, 1, 1, 3).setValues([['待討論', name, "'" + mrn]]);
  trk.getRange(r0, 10).setValue(path);
  trk.getRange(r0, 14).setValue(src);
  try { if (!trk.getRange(r0, 7).getFormula()) trk.getRange(r0, 7, 1, 2).setFormulas([[csTrackerG_(r0), csTrackerH_(r0)]]); } catch (e) { /* 公式補不上不影響 */ }
  return { st: 'added', status: '待討論' };
}
function ccLoad_() {
  const ss = SpreadsheetApp.openById(CANCER_ID), trk = ss.getSheetByName(CS.TRK), n = trk.getLastRow();
  const v = n > 1 ? trk.getRange(2, 1, n - 1, 17).getValues() : [];
  const dvs = ss.getSheetByName(CS.DV);
  const dvBy = new Map((dvs && dvs.getLastRow() > 1 ? dvs.getRange(2, 1, dvs.getLastRow() - 1, CS_DV_N).getValues() : []).map(r => [String(r[3]).trim().replace(/^'/, ''), r]));
  const ymd = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Taipei', 'yyyy-MM-dd') : '';
  const t0 = ymd(csToday_()), out = [];
  const nx = ymd(csNextMtg_());
  v.forEach(r => { const x = ccItem_(r, dvBy, t0, nx); if (x) out.push(x); });
  const key = x => (x.g === 'mtg' ? x.f : '') + (x.d || '9999');
  out.sort((a, b) => key(a) < key(b) ? -1 : key(a) > key(b) ? 1 : 0);
  return { at: Date.now(), today: t0, next: nx, list: out, status: CS_STATUS, edit: Object.keys(CC_COL) };   // edit：網頁可以改的欄位（網頁看到才顯示，舊版伺服器沒有）
}
// 網頁可以改的欄位 → 個案追蹤第幾欄（日期欄存日期，其他存文字）
const CC_COL = { st: 1, d: 4, op: 5, f: 6, dx: 10, k: 11, rep: 13, o: 15 }, CC_DATE = ['d', 'f'];
// 達文西術前資料 [項目, 值]，空白＝還缺；攝護腺相關項目只在攝護腺手術才列
function ccPre_(dv) {
  if (!dv || !dv.length) return [];
  const T = x => x instanceof Date ? Utilities.formatDate(x, 'Asia/Taipei', 'yyyy/M/d') : String(x == null ? '' : x).trim();
  const pro = /prostat|RARP/i.test(T(dv[4]));
  const bx = [T(dv[9]), T(dv[10])].filter(Boolean).join('・');
  return (pro ? [['PSA', T(dv[8])], ['切片', bx], ['MRI', T(dv[12])], ['攝護腺體積', T(dv[13]) && T(dv[13]) + (/^[\d.]+$/.test(T(dv[13])) ? ' cc' : '')], ['ADT', T(dv[14])], ['手術史', T(dv[15])], ['IIEF-5', T(dv[16])]]
    : [['影像', T(dv[12])], ['手術史', T(dv[15])]]).concat(T(dv[17]) ? [['備註', T(dv[17])]] : []);
}
// 個案追蹤一列 → 手機版卡片資料；不屬於四組（本週討論／討論後待手術／狀態要更新／待討論）的回傳 null
function ccItem_(r, dvBy, t0, nx) {
  const ymd = d => d instanceof Date ? Utilities.formatDate(d, 'Asia/Taipei', 'yyyy-MM-dd') : '';
  const T = x => String(x == null ? '' : x).trim().replace(/^'/, '');
  const st = T(r[0]), mrn = T(r[2]);
  if (!mrn && !T(r[1])) return null;
  const d = ymd(r[3]), f = ymd(r[5]);
  // fix：討論會或手術日已過、狀態還沒改（每小時會自動更新看得出來的；剩下的要人確認）
  // late：還沒排討論會、還沒開刀，但最晚討論日（手術日前一個週四，G 欄）≤ 下次討論會＝這次不討論就來不及
  const ld = ymd(r[6]), late = st === '待討論' && d && d >= t0 && ld && nx && ld <= nx;
  const g = st === '已排入' && f >= t0 ? 'mtg' : st === '已排入' || (CS_OPEN.includes(st) && d && d < t0) ? 'fix' : CS_OPEN.includes(st) ? 'todo' : late ? 'late' : st === '待討論' ? 'pend' : '';
  if (!g) return null;
  const dv = dvBy.get(mrn) || [];
  const bx = [T(dv[9]), dv[10] instanceof Date ? Utilities.formatDate(dv[10], 'Asia/Taipei', 'M/d') : T(dv[10])].filter(Boolean).join(' ');
  return { g, st, name: T(r[1]), mrn, d, op: T(r[4]), f, vs: T(r[8]), dx: T(r[9]), k: T(r[10]), rep: T(r[12]), note: T(r[13]), o: T(r[14]),
    ex: [dv[8] && 'PSA ' + T(dv[8]), bx && 'Bx ' + bx, dv[12] && 'MRI ' + T(dv[12]), dv[13] && 'Prostate ' + T(dv[13]), dv[14] && 'ADT ' + T(dv[14]), dv[15] && 'Hx ' + T(dv[15]), dv[16] && 'IIEF-5 ' + T(dv[16])].filter(Boolean),
    pre: ccPre_(dvBy.get(mrn)), ld, plan: T(r[14]) ? '' : csAutoPlan_(r, dvBy.get(mrn)) };
}
// 下次討論會日期：下一個週四；週四 10:00 以後就是下週四
function csNextMtg_() {
  const t = csToday_(), wd = t.getDay(), h = +Utilities.formatDate(new Date(), 'Asia/Taipei', 'H');
  const add = wd === 4 ? (h >= 10 ? 7 : 0) : (4 - wd + 7) % 7;
  return new Date(t.getTime() + add * 864e5);
}
function ccSave_(b, who) {
  // 要快：不等排程鎖（每小時的 Drive 掃描可能拿著鎖好幾分鐘），衝突靠 prev 檢查；交班單改成約 1 分鐘後在背景同步
  const mrn = String(b.mrn || '').replace(/\D/g, '');
  if (!/^\d{8}$/.test(mrn)) throw new Error('mrn');
  const set = b.set || {}, prev = b.prev || {};
  const col = CC_COL, ymdOk = x => !x || /^\d{4}-\d\d-\d\d$/.test(x);
  if (CC_DATE.some(k => k in set && !ymdOk(String(set[k] == null ? '' : set[k]).trim()))) throw new Error('date');
  const ss = SpreadsheetApp.openById(CANCER_ID), trk = ss.getSheetByName(CS.TRK), n = trk.getLastRow();
  const v = n > 1 ? trk.getRange(2, 1, n - 1, 17).getValues() : [];
  const i = v.findIndex(r => String(r[2]).trim().replace(/^'/, '') === mrn);
  if (i < 0) throw new Error('notfound');
  const cur = k => { const x = v[i][col[k] - 1]; return x instanceof Date ? Utilities.formatDate(x, 'Asia/Taipei', 'yyyy-MM-dd') : CC_DATE.includes(k) ? '' : String(x == null ? '' : x).trim().replace(/^'/, ''); };
  // 打開後被別人改過 → 不覆蓋，回傳目前的值
  const clash = Object.keys(set).filter(k => col[k] && k in prev && cur(k) !== String(prev[k] == null ? '' : prev[k]).trim());
  if (clash.length) { const now = {}; Object.keys(col).forEach(k => now[k] = cur(k)); return { conflict: clash, now }; }
  let changed = 0;
  Object.keys(set).forEach(k => {
    if (!col[k]) return;
    let val = String(set[k] == null ? '' : set[k]).trim();
    if (k === 'st' && !CS_STATUS.includes(val)) return;
    if (CC_DATE.includes(k)) val = val ? csYmd_(...val.split('-')) : '';
    else val = val.replace(/^=+/, '');   // 不讓打的字變成公式
    if ((val instanceof Date ? Utilities.formatDate(val, 'Asia/Taipei', 'yyyy-MM-dd') : val) === cur(k)) return;
    trk.getRange(i + 2, col[k]).setValue(val); v[i][col[k] - 1] = val; changed++;
  });
  // 手術日改了，G 欄「最晚討論日」是公式，重讀才知道屬於哪一組
  if (changed && 'd' in set) { SpreadsheetApp.flush(); v[i][6] = trk.getRange(i + 2, 7).getValue(); }
  if (changed && who) { const nt = String(v[i][13] || ''), tag = '手機 ' + who + ' ' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'M/d'); if (nt.indexOf(tag) < 0) { v[i][13] = (nt ? nt + '；' : '') + tag; trk.getRange(i + 2, 14).setValue(v[i][13]); } }
  if (changed) csSyncSoon_();
  const dvs = ss.getSheetByName(CS.DV), mrnOf = r => String(r[3]).trim().replace(/^'/, '');
  const dvRow = dvs && dvs.getLastRow() > 1 ? dvs.getRange(2, 1, dvs.getLastRow() - 1, CS_DV_N).getValues().find(r => mrnOf(r) === mrn) : null;
  const item = ccItem_(v[i], new Map(dvRow ? [[mrn, dvRow]] : []), Utilities.formatDate(csToday_(), 'Asia/Taipei', 'yyyy-MM-dd'), Utilities.formatDate(csNextMtg_(), 'Asia/Taipei', 'yyyy-MM-dd'));
  return { ok: true, changed, item: item || { mrn, gone: true }, sync: changed ? '交班單約 1 分鐘後同步' : '' };
}
// 約 1 分鐘後在背景同步交班單（同一段時間只排一次）
function csSyncSoon_() {
  const C = CacheService.getScriptCache();
  if (C.get('ccSyncSoon')) return;
  C.put('ccSyncSoon', '1', 90);
  try { ScriptApp.newTrigger('cancerSyncSoon').timeBased().after(60 * 1000).create(); } catch (e) { console.log('排背景同步失敗', e); }
}
function cancerSyncSoon() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'cancerSyncSoon').forEach(t => ScriptApp.deleteTrigger(t));
  cancerSync();
}

// HIS 刀表「一筆手術一行、Tab 分隔」（從表格直接複製）→ 轉成「一個欄位一行」（有值一行、空欄位兩行空白），刀表解析才看得懂
// 規則同 cancer/parse.js 的 normOR；用 node cancer/parse.js cancer/sample-or-tsv.txt 測試
function csNormOR_(text) {
  const L = String(text || '').replace(/\r/g, '').split('\n');
  if (!L.some(l => /^\s*\d{8}\t/.test(l))) return L.join('\n');
  const out = [];
  L.forEach(l => {
    if (!/^\s*\d{8}\t/.test(l)) { out.push(l.replace(/\t+/g, ' ').trim()); return; }
    if (/\t已刪\s*$/.test(l)) return;   // 刀別「已刪」的不算
    l.split('\t').map(x => x.trim()).forEach(v => v ? out.push(v) : out.push('', ''));
  });
  return out.join('\n');
}

// 「刀表匯入」裡如果是 Tab 格式（舊版 cancerImport_ 或直接貼上），原地轉成一個欄位一行；cancerSync 每次先檢查
function csFixRaw_(ss) {
  const sh = ss.getSheetByName(CS.RAW), n = sh.getLastRow();
  if (n < 2) return 0;
  const v = sh.getRange(2, 1, n - 1, 1).getValues().map(r => String(r[0]));
  if (!v.some(l => /^\s*\d{8}\t/.test(l))) return 0;
  const lines = csNormOR_(v.join('\n')).split('\n').slice(0, CS_RAW_ROWS - 10);
  if (sh.getMaxRows() < lines.length + 2) sh.insertRowsAfter(sh.getMaxRows(), lines.length + 2 - sh.getMaxRows());
  sh.getRange(2, 1, n - 1, 1).clearContent();
  sh.getRange(2, 1, lines.length, 1).setNumberFormat('@').setValues(lines.map(x => [x]));
  SpreadsheetApp.flush();
  return lines.length;
}

// 討論會資料夾：每次一個「MMDD」資料夾（可能放在民國年資料夾裡，例如 115/1210）。回傳近 CS_DRIVE_DAYS 天到未來 35 天的 [{folder, date}]
function csDateFolders_(rootId) {
  const now = new Date(), lo = now.getTime() - CS_DRIVE_DAYS * 864e5, hi = now.getTime() + 35 * 864e5, roc = now.getFullYear() - 1911, out = [];
  const pick = (mm, dd, y) => {
    if (y) return new Date(y, mm - 1, dd);
    let best = null;   // 沒有年份資料夾：取離今天最近的那一年
    [now.getFullYear() - 1, now.getFullYear(), now.getFullYear() + 1].forEach(yy => { const d = new Date(yy, mm - 1, dd); if (!best || Math.abs(d - now) < Math.abs(best - now)) best = d; });
    return best;
  };
  const walk = (folder, depth, y) => {
    const it = folder.getFolders();
    while (it.hasNext()) {
      const f = it.next(), n = f.getName().trim();
      const md = n.match(/^(\d{2})(\d{2})$/);
      if (md && +md[1] >= 1 && +md[1] <= 12 && +md[2] >= 1 && +md[2] <= 31) {
        const d = pick(+md[1], +md[2], y);
        if (d.getTime() >= lo && d.getTime() <= hi) out.push({ folder: f, date: d });
        continue;
      }
      const yr = n.match(/^(1\d\d)$/);   // 民國年資料夾：只進今年與去年
      if (depth < 2 && yr && +yr[1] >= roc - 1) walk(f, depth + 1, +yr[1] + 1911);
      else if (depth < 1 && !yr && f.getLastUpdated().getTime() >= lo) walk(f, depth + 1, y);   // 其他最近有更新的資料夾看一層
    }
  };
  walk(DriveApp.getFolderById(rootId), 0, 0);
  return out;
}
