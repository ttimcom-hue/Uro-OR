// ===== 外科讀書（surg.html）：外科專科（外專）與 ATLS 的考古題刷題、模考、重點 =====
// 和泌尿專科讀書（Study.gs）分開：題庫是另一份 Google 試算表，ID 放指令碼屬性 SURG_SHEET_ID（repo 是公開的，不寫進程式）。
// 誰能用：任何登入的 Google 帳號（外院也可以），題庫都是自己上傳的，只有本人看得到、練得到。
// 「公用」題庫（管理員上傳時勾「公用」，或大家投稿、管理員審核通過的）：外專開放給所有登入的帳號；ATLS 教材有著作權，只給科內帳號。
// 指令碼屬性 SURG_OPEN 可以改開放範圍：沒設＝surg；surg,atls＝都開放；none＝都不開放。
// 科內帳號＝核可帳號、管理員、指令碼屬性 STUDY_USERS 或 SURG_USERS（逗號分隔）列出的 email。
// 考古題、ATLS 教材有著作權：題目內容不能 commit 到 GitHub，也不做「有連結就能看」的頁面。
// 第一次設定：建一份空白試算表 → 指令碼屬性 SURG_SHEET_ID 填它的 ID → 在編輯器執行 surgSetup（之後會自動補分頁）。

const SURG_TABS = {
  '題目': ['id', '考試', '擁有者', '主題', '題目', '選項', '答案', '解析', '來源', '年度', '題號', '狀態', '建立日期', '題型', '投稿'],
  '重點': ['id', '考試', '擁有者', '主題', '內容', '出處', '建立日期'],
  '狀態': ['使用者', '題目 id', '盒號', '下次日期', '作答次數', '答對次數', '最後作答'],
  '作答': ['時間', '使用者', '考試', '題目 id', '模式', '作答', '對錯'],
  '模考': ['時間', '使用者', '考試', '題數', '答對', '分數', '各主題', '用時秒'],
  '關鍵字': ['使用者', '題目 id', '關鍵字', '更新時間']
};
// 兩種考試。主題清單只是建議（上傳時可以寫別的主題，統計照實際主題分）。
const SURG_EXAMS = {
  // 外專：甄審原則第四、五點：中文命題選擇題、百分制、60 分及格；範圍含基本原則、基礎醫學與骨、泌、整外、心外、神外、麻醉、小外、胸外、大腸直腸。題數與倒扣學會未公告，100 題只是練習預設。
  // ATLS：台灣課程的題數與及格線沒找到公開規則；美國外科醫學會 FAQ 只寫後測 75% 以上才給 CME，這裡用較嚴的 80% 當參考線。
  surg: { name: '外科專科', short: '外專', mockN: 100, pass: 0.6,
    cats: ['上消化道', '肝膽胰脾', '大腸直腸肛門', '乳房', '內分泌（甲狀腺、副甲狀腺、腎上腺）', '疝氣與腹壁', '外傷與重症', '心臟血管外科', '胸腔外科', '小兒外科', '整形與燒燙傷', '神經外科', '骨科', '泌尿科', '移植', '腫瘤學', '外科基本原則與基礎醫學（生理、營養、感染、輸液與輸血）', '麻醉與圍手術期'] },
  atls: { name: 'ATLS', short: 'ATLS', mockN: 40, pass: 0.8,
    cats: ['初步評估與處置', '呼吸道與通氣', '休克', '胸部創傷', '腹部與骨盆創傷', '頭部創傷', '脊椎與脊髓創傷', '肌肉骨骼創傷', '熱傷害（燒燙傷、凍傷）', '兒童創傷', '老年創傷', '孕婦創傷與親密暴力', '轉送至確定性治療'] }
};
// 自己建的讀書網站（open.html「讀書網站」，surg.html?site=代碼）：考試代號是 s:<網站代碼>:<考試>，題庫在那個網站自己的試算表，和上面兩種完全分開。
let surgSite_ = null;   // 這次請求是哪個網站（null＝外科讀書）
function surgUse_(exam) {
  surgSite_ = null;
  const m = String(exam || '').match(/^s:([\w-]{6,40}):(\w{1,6})$/);
  if (!m) return;
  const q = typeof opQuizFind_ === 'function' ? opQuizFind_(m[1]) : null, x = q && q.exams.filter(e => e.k === m[2])[0];
  if (!x) throw new Error('找不到這個讀書網站或考試，請重新整理');
  SURG_EXAMS[String(exam)] = { name: x.name, short: x.name, mockN: x.mockN, pass: x.pass, cats: x.cats };
  surgSite_ = q;
}
// 管理員：外科讀書＝科內管理員；自己建的網站＝那個網站的共同編輯（平台管理員也可以，處理檢舉用）
function surgAdm_(email) { return admin_(email) || !!(surgSite_ && surgSite_.mem.indexOf(em_(email)) >= 0); }
const SURG_BOX_DAYS = [0, 1, 3, 7, 14, 30, 60];   // 盒號 0～6 的間隔天數（答對升一盒、答錯回 0）
const SURG_DAILY = 20;                             // 每日題數（先出到期的複習題，不夠再補新題）
const SURG_UPLOAD_MAX = 1500, SURG_OWN_MAX = 5000, SURG_SITE_MAX = 15000;  // 單次上傳、個人題庫上限（題目＋重點各自計）
const SURG_PUB = '公用';
const SURG_TZ = 'Asia/Taipei';

// ---------- 小工具 ----------
function surgToday_() { return Utilities.formatDate(new Date(), SURG_TZ, 'yyyy-MM-dd'); }
function surgNow_() { return Utilities.formatDate(new Date(), SURG_TZ, 'yyyy-MM-dd HH:mm:ss'); }
function surgD_(v) {
  if (v instanceof Date) return Utilities.formatDate(v, SURG_TZ, 'yyyy-MM-dd');
  const m = String(v || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? m[0] : '';
}
function surgAddDays_(d, n) {
  const t = new Date(d + 'T00:00:00Z');
  t.setUTCDate(t.getUTCDate() + n);
  return t.toISOString().slice(0, 10);
}
function surgExam_(x) {
  const k = String(x || '');
  if (!SURG_EXAMS[k]) throw new Error('不認得的考試：' + k);
  return k;
}
// 答案：
//   單選 A～E；學會更正後兩個都給分寫 A/C（或 A or C）→ 存 A/C，選其中一個就算對
//   複選寫 ABD、A,B,D、A、B、D 或 A+B+D → 存 ABD（字母照順序），要全部選對才算對；題型欄寫「複選」時，只有一個答案也當複選題
function surgAns_(raw, n, multi) {
  const s = String(raw || '').replace(/[Ａ-Ｅａ-ｅ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).toUpperCase();
  const L = (s.match(/[A-E]/g) || []).filter((c, i, a) => a.indexOf(c) === i && 'ABCDE'.indexOf(c) < n);
  if (!L.length || /送分/.test(s)) return '';
  if (s.replace(/[^A-Z]/g, '').replace(/OR/g, '').length !== L.length) return '';   // 混了其他字（例如「見解析」）就當沒答案
  if (L.length > 1 && !multi && /\/|OR/.test(s)) return L.join('/');
  return L.sort().join('');
}
function surgMulti_(q) { return q.type === '複選' || /^[A-E]{2,}$/.test(q.ans); }
// 對不對：單選看有沒有在答案裡（A/C 選一個就對）；複選要選的字母和答案完全一樣
function surgRight_(c, ans, multi) {
  c = String(c || '');
  if (!c) return false;
  if (multi || /^[A-E]{2,}$/.test(ans)) return c.split('').sort().join('') === String(ans);
  return String(ans || '').split('/').indexOf(c) >= 0;
}
function surgChoice_(x) { return (String(x || '').toUpperCase().match(/[A-E]/g) || []).filter((c, i, a) => a.indexOf(c) === i).sort().join(''); }
// 答案型態（背題用，好背的先背）：0＝只有一個答案、1＝全選、2＝只有一個不選、3＝其他複選
function surgPattern_(q) {
  if (/\//.test(q.ans)) return 0;
  const k = q.ans.length, n = q.opts.length;
  return k <= 1 ? 0 : k === n ? 1 : k === n - 1 ? 2 : 3;
}
// 速背的三類：1＝單選、2＝好背的複選（只有一個答案、全選、只有一個不選）、3＝其他複選
function surgKind_(q) { return !surgMulti_(q) ? '1' : surgPattern_(q) < 3 ? '2' : '3'; }
// 年度：統一成民國年（2025、114年、114-1 都存 114）；同一題考過好幾年寫「113、114」，選哪一年都會出現。看不出年份的字照原樣留著
function surgYears_(raw) {
  const s = String(raw == null ? '' : raw).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0)).trim();
  const L = (s.match(/\d+/g) || []).map(Number).map(n => (n >= 1991 && n <= 2070 ? n - 1911 : n)).filter(n => n >= 80 && n <= 159);
  return L.length ? L.filter((n, i) => L.indexOf(n) === i).sort((a, b) => a - b).map(String) : s ? [s.slice(0, 20)] : [];
}
function surgYear_(raw) { return surgYears_(raw).join('、').slice(0, 60); }
const SURG_NOYEAR = '-';   // 年度篩選的「沒標年度」
function surgInYear_(q, year) {
  if (!year) return true;
  const L = surgYears_(q.year);
  return year === SURG_NOYEAR ? !L.length : L.indexOf(year) >= 0;
}
function surgKey_(s) { return String(s || '').replace(/[\s\p{P}\p{S}]/gu, '').slice(0, 60); }
// 隱私檢查（和專科讀書同一套）：病歷號、身分證號、電話
function surgPrivacy_(text) {
  const t = String(text || '');
  const why = [];
  if (/[A-Za-z][12]\d{8}/.test(t)) why.push('身分證號');
  if (/(?:^|\D)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/.test(t) || /(?:^|\D)0\d{1,2}[-\s)]\d{3,4}[-\s]?\d{4}(?!\d)/.test(t)) why.push('電話');
  const rest = t.replace(/[A-Za-z][12]\d{8}/g, ' ').replace(/(?:^|\D)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/g, ' ');
  if (/(?:^|\D)\d{7,}(?!\d)/.test(rest)) why.push('病歷號（7 位以上數字）');
  return why;
}
function surgShuffle_(a, rand) {
  rand = rand || Math.random;
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); const t = a[i]; a[i] = a[j]; a[j] = t; }
  return a;
}
function surgNext_(st, correct, today) {
  const box = correct ? Math.min(SURG_BOX_DAYS.length - 1, (st ? st.box : 0) + 1) : 0;
  return { box: box, due: surgAddDays_(today, correct ? SURG_BOX_DAYS[box] : 1) };
}

// ---------- 試算表 ----------
function surgSS_() {
  const id = surgSite_ ? surgSite_.ss : PropertiesService.getScriptProperties().getProperty('SURG_SHEET_ID');
  if (!id) throw new Error('還沒設定外科讀書的題庫試算表（指令碼屬性 SURG_SHEET_ID）');
  const ss = SpreadsheetApp.openById(id);
  surgEnsure_(ss);
  return ss;
}
function surgEnsure_(ss) {
  const C = CacheService.getScriptCache(), K = 'surg:ok:' + ss.getId() + ':' + JSON.stringify(SURG_TABS).length;
  if (C.get(K)) return;
  Object.keys(SURG_TABS).forEach(t => {
    const H = SURG_TABS[t];
    const sh = ss.getSheetByName(t) || ss.insertSheet(t);
    const cur = sh.getLastRow() ? sh.getRange(1, 1, 1, H.length).getValues()[0] : [];
    if (H.some((h, i) => String(cur[i] || '') !== h)) {
      sh.getRange(1, 1, 1, H.length).setValues([H]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
  });
  C.put(K, '1', 21600);
}
function surgSetup() { surgSS_(); }
function surgTab_(ss, t) {
  const sh = ss.getSheetByName(t);
  const n = sh.getLastRow();
  return { sh: sh, rows: n > 1 ? sh.getRange(2, 1, n - 1, SURG_TABS[t].length).getValues() : [] };
}
function surgLock_(f) {
  const L = LockService.getScriptLock();
  L.waitLock(20000);
  try { return f(); } finally { L.releaseLock(); }
}

// ---------- 登入與權限 ----------
function surgUser_(sess) {
  const e = sessEmail_(sess);
  if (!e) throw new Error('auth');
  return em_(e);
}
// 科內帳號才看得到公用題庫（可能有 ATLS 教材等不公開的內容）；外院帳號只用自己上傳的
let surgInMem_ = {};
function surgInside_(email) {
  const k = em_(email);
  if (!(k in surgInMem_)) {
    const P = PropertiesService.getScriptProperties();
    const extra = emails_(P.getProperty('STUDY_USERS')).concat(emails_(P.getProperty('SURG_USERS')));
    surgInMem_[k] = !!(approved_(k) || admin_(k) || extra.indexOf(k) >= 0);
  }
  return surgInMem_[k];
}
// 公用題庫這個考試有沒有開放給外院（預設只開外專）
function surgOpen_(exam) {
  if (surgSite_) return true;
  const v = PropertiesService.getScriptProperties().getProperty('SURG_OPEN');
  return String(v == null || v === '' ? 'surg' : v).split(/[,\s]+/).indexOf(exam) >= 0;
}
function surgPubOk_(email, exam) { return surgOpen_(exam) || surgInside_(email); }

// 題目列 → 物件
function surgQ_(r, i) {
  let opts = [];
  try { opts = JSON.parse(r[5] || '[]'); } catch (e) { opts = []; }
  return { row: i + 2, id: String(r[0]), exam: String(r[1]), owner: String(r[2]), topic: String(r[3] || '未分類'), q: String(r[4]), opts: Array.isArray(opts) ? opts.map(String) : [],
    ans: String(r[6] || ''), exp: String(r[7] || ''), src: String(r[8] || ''), year: surgYear_(r[9]), no: String(r[10] || ''), status: String(r[11] || ''),
    type: String(r[13] || ''), give: String(r[14] || '') };
}
function surgUsable_(q) { return q.opts.length >= 2 && /^([A-E](\/[A-E]){0,3}|[A-E]{2,5})$/.test(q.ans) && q.status !== '待查' && q.status !== '暫停'; }
// 這個人在這個考試看得到的題目（自己的＋公用的）
function surgQs_(ss, email, exam) {
  const pub = surgPubOk_(email, exam);
  return surgGroups_(surgTab_(ss, '題目').rows.map(surgQ_).filter(q => {
    q.mine = em_(q.owner) === email;
    return q.exam === exam && (q.mine || (pub && (q.owner === SURG_PUB || q.give === '通過')));
  }));
}
// 組合題（題幹寫「【組合題15-18】」、「題組 15~18」）：同一組的題目 q.grp 指到同一個陣列，出題時排在一起。
// 不同科的題號會重複，所以要同擁有者、同年度、同來源（「｜」前面那段），而且題號要一路遞增才算同一組。
function surgGroups_(qs) {
  const open = {};
  qs.forEach(q => {
    const m = q.q.slice(0, 40).replace(/[０-９]/g, c => String.fromCharCode(c.charCodeAt(0) - 65248)).match(/(?:組合題|題組)\D{0,4}(\d{1,3})\s*[-－–—~～至到]\s*(\d{1,3})/);
    if (!m) return;
    const a = +m[1], z = +m[2], no = parseInt(q.no, 10);
    if (!(no >= a && no <= z) || z - a > 9) return;
    const src = /｜/.test(q.src) ? q.src.split('｜')[0].replace(/\d+\s*$/, '') : '';
    const k = [q.owner, q.year, src, a, z].join('|');
    let g = open[k];
    if (!g || no <= parseInt(g[g.length - 1].no, 10)) g = open[k] = [];
    g.push(q); q.grp = g;
  });
  return qs;
}
// 清單裡同一組的題目移到一起（照題號），放在這組第一次出現的位置；不加題也不少題
function surgTogether_(list) {
  const inn = {}, done = {}, out = [];
  list.forEach(q => { inn[q.id] = 1; });
  list.forEach(q => (q.grp || [q]).forEach(x => { if (inn[x.id] && !done[x.id]) { done[x.id] = 1; out.push(x); } }));
  return out;
}
// 取前 n 題；剛好切在一組中間時，把那一組拿完
function surgTake_(list, n) {
  while (n > 0 && n < list.length && list[n].grp && list[n].grp === list[n - 1].grp) n++;
  return list.slice(0, n);
}
function surgStates_(ss, email) {
  const m = {};
  surgTab_(ss, '狀態').rows.forEach((r, i) => {
    if (em_(r[0]) !== email) return;
    m[String(r[1])] = { row: i + 2, box: +r[2] || 0, due: surgD_(r[3]), n: +r[4] || 0, ok: +r[5] || 0, last: surgD_(r[6]) };
  });
  return m;
}
function surgItem_(q, st) {
  const g = q.grp && q.grp.length > 1 ? q.grp : null, gi = g ? g.indexOf(q) : 0;
  return { grp: g ? g[0].id : undefined, pre: gi > 0 ? g.slice(0, gi).map(x => ({ no: x.no, q: x.q })) : undefined,   // pre：同一組前面幾題的題幹（「承上題」要看）
    id: q.id, topic: q.topic, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, src: q.src || (q.mine ? '個人題庫' : '公用題庫'),
    year: q.year, no: q.no, box: st ? st.box : null, seen: st ? st.n : 0, multi: surgMulti_(q) };
}

// ---------- API ----------
function surgApi_(b) {
  const op = String(b.action || '').replace(/^surg\./, '');
  surgInMem_ = {};
  surgUse_(b.exam);
  const email = surgUser_(b.sess);
  if (op === 'info') return surgInfo_(email, b);
  if (op === 'all') return surgAll_(email, b);
  if (op === 'today') return surgTodayApi_(email, b);
  if (op === 'answer') return surgAnswer_(email, b);
  if (op === 'flash') return surgFlash_(email, b);
  if (op === 'mark') return surgMark_(email, b);
  if (op === 'marks') return surgMarks_(email, b);
  if (op === 'key') return surgKey_set_(email, b);
  if (op === 'mock') return surgMock_(email, b);
  if (op === 'mockSubmit') return surgMockSubmit_(email, b);
  if (op === 'wrong') return surgWrong_(email, b);
  if (op === 'notes') return surgNotes_(email, b);
  if (op === 'upload') return surgUpload_(email, b);
  if (op === 'bankDelete') return surgBankDelete_(email, b);
  if (op === 'review') return surgReview_(email, b);
  if (op === 'reviewDo') return surgReviewDo_(email, b);
  throw new Error('未知的動作：' + op);
}

// 總覽：題數、今日到期、各主題正確率、重點數、最近模考
function surgInfo_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_(), today = surgToday_();
  const qs = surgQs_(ss, email, exam), st = surgStates_(ss, email);
  const use = qs.filter(surgUsable_);
  const topics = {};
  use.forEach(q => {
    const t = topics[q.topic] = topics[q.topic] || { topic: q.topic, n: 0, seen: 0, tries: 0, ok: 0 };
    t.n++;
    const s = st[q.id];
    if (s) { t.seen++; t.tries += s.n; t.ok += s.ok; }
  });
  const years = {};
  use.forEach(q => {
    const L = surgYears_(q.year), s = st[q.id];
    (L.length ? L : [SURG_NOYEAR]).forEach(y => {
      const t = years[y] = years[y] || { year: y, n: 0, seen: 0, known: 0, tries: 0, ok: 0 };
      t.n++;
      if (s) { t.seen++; t.tries += s.n; t.ok += s.ok; if (s.box >= 1) t.known++; }
    });
  });
  // 各年度（''＝全部）三類題目的 [題數, 會了]，速背的分數和每天進度用
  const kinds = {};
  use.forEach(q => {
    const k = surgKind_(q), L = surgYears_(q.year), known = !!st[q.id] && st[q.id].box >= 1;
    [''].concat(L.length ? L : [SURG_NOYEAR]).forEach(y => {
      const o = kinds[y] = kinds[y] || { 1: [0, 0], 2: [0, 0], 3: [0, 0] };
      o[k][0]++; if (known) o[k][1]++;
    });
  });
  const adm = surgAdm_(email), notes = surgNoteRows_(ss, email, exam).length;
  const mocks = surgTab_(ss, '模考').rows.filter(r => em_(r[1]) === email && String(r[2]) === exam).slice(-5)
    .map(r => ({ at: String(r[0]), n: +r[3], ok: +r[4], score: +r[5] }));
  return {
    exam: exam, inside: !surgSite_ && surgInside_(email), name: SURG_EXAMS[exam].name, cats: SURG_EXAMS[exam].cats, mockN: SURG_EXAMS[exam].mockN, pass: SURG_EXAMS[exam].pass,
    total: use.length, mine: qs.filter(q => q.mine).length, pub: qs.filter(q => !q.mine).length, open: surgOpen_(exam), pubOk: surgPubOk_(email, exam),
    give: { wait: qs.filter(q => q.mine && q.give === '待審').length, ok: qs.filter(q => q.mine && q.give === '通過').length, all: adm ? surgPending_(ss, exam).length : 0 },
    review: qs.filter(q => q.status === '待查').length,
    due: use.filter(q => st[q.id] && st[q.id].due && st[q.id].due <= today).length,
    fresh: use.filter(q => !st[q.id]).length,
    topics: Object.keys(topics).map(k => topics[k]).map(t => ({ topic: t.topic, n: t.n, seen: t.seen, acc: t.tries ? Math.round(t.ok / t.tries * 100) : null }))
      .sort((a, c) => (a.acc == null) - (c.acc == null) || (a.acc || 0) - (c.acc || 0) || c.n - a.n),
    years: Object.keys(years).map(k => years[k]).map(t => ({ year: t.year, n: t.n, seen: t.seen, known: t.known, acc: t.tries ? Math.round(t.ok / t.tries * 100) : null }))
      .sort((a, c) => (a.year === SURG_NOYEAR) - (c.year === SURG_NOYEAR) || (+c.year || 0) - (+a.year || 0)),
    kinds: kinds, notes: notes, mocks: mocks, admin: adm, ready: surgReady_(use, st, SURG_EXAMS[exam].pass)
  };
}
// 及格預估（背題用）：假設考題都從這份題庫出，「會」＝最後一次標會或答對（盒號 ≥1）。預估分數＝會的題數／題庫題數。
function surgReady_(use, st, pass) {
  let seen = 0, known = 0, solid = 0;
  use.forEach(q => { const s = st[q.id]; if (!s) return; seen++; if (s.box >= 1) known++; if (s.box >= 2) solid++; });
  const total = use.length;
  return { total: total, seen: seen, known: known, solid: solid, unknown: seen - known,
    score: total ? Math.round(known / total * 1000) / 10 : 0, need: Math.max(0, Math.ceil(pass * total) - known) };
}

// 今日題目：到期的複習題（盒號低的先），不夠再補新題（各主題輪流），可指定只練某個主題
function surgTodayApi_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_(), today = surgToday_();
  const topic = String(b.topic || ''), year = String(b.year || '');
  const st = surgStates_(ss, email);
  const use = surgQs_(ss, email, exam).filter(surgUsable_).filter(q => (!topic || q.topic === topic) && surgInYear_(q, year));
  return { list: surgPick_(use, st, today, Math.max(5, Math.min(100, +b.n || SURG_DAILY))).map(q => surgItem_(q, st[q.id])) };
}
function surgPick_(use, st, today, n, rand) {
  const due = use.filter(q => st[q.id] && st[q.id].due && st[q.id].due <= today)
    .sort((a, c) => st[a.id].box - st[c.id].box || (st[a.id].due < st[c.id].due ? -1 : st[a.id].due > st[c.id].due ? 1 : 0));
  const out = surgTogether_(due.slice(0, n));
  const room = n - out.length;
  if (room > 0) {
    const by = {}, inn = {}, used = {};
    surgShuffle_(use.filter(q => !st[q.id]), rand).forEach(q => { inn[q.id] = 1; (by[q.topic] = by[q.topic] || []).push(q); });
    const ks = Object.keys(by);
    let k = 0, added = 0;
    while (added < room && ks.some(t => by[t].length)) {
      const t = ks[k++ % ks.length];
      const q = by[t].shift();
      if (!q || used[q.id]) continue;
      // 組合題整組一起出（還沒做過的），題數可能多一兩題
      (q.grp || [q]).forEach(x => { if (inn[x.id] && !used[x.id]) { used[x.id] = 1; out.push(x); added++; } });
    }
  }
  return out;
}

// 背題：題目和答案一起看，自己標「會／不會」。順序：標過不會的 → 到期的複習（盒號低先）→ 沒看過的（照上傳順序，方便一份題庫從頭背到尾）。
function surgFlash_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_(), today = surgToday_();
  const topic = String(b.topic || ''), year = String(b.year || ''), only = String(b.only || ''), kinds = String(b.kinds || '');   // kinds：'12'＝只背單選和好背的複選
  const st = surgStates_(ss, email);
  const use = surgQs_(ss, email, exam).filter(surgUsable_).filter(q => (!topic || q.topic === topic) && surgInYear_(q, year) && (!kinds || kinds.indexOf(surgKind_(q)) >= 0));
  const n = Math.max(5, Math.min(200, +b.n || 30));
  const unk = use.filter(q => st[q.id] && st[q.id].box === 0);
  const due = use.filter(q => st[q.id] && st[q.id].box >= 1 && st[q.id].due && st[q.id].due <= today)
    .sort((a, c) => st[a.id].box - st[c.id].box || (st[a.id].due < st[c.id].due ? -1 : st[a.id].due > st[c.id].due ? 1 : 0));
  let fresh = use.filter(q => !st[q.id]);
  // 速背：單選 → 好背的複選 → 其他複選；同一類照上傳順序，三種好背的複選混在一起（不然考的時候會一路按全選）
  const rank = kinds ? q => +surgKind_(q) : surgPattern_;
  if (b.order !== 'upload') fresh = fresh.map((q, i) => [rank(q), i, q]).sort((a, c) => a[0] - c[0] || a[1] - c[1]).map(x => x[2]);
  const order = (only === 'unknown' ? [unk] : only === 'fresh' ? [fresh] : [unk, due, fresh]).map(surgTogether_).reduce((a, c) => a.concat(c), []);
  const keys = surgKeys_(ss, email);
  return { list: surgTake_(order, n).map(q => Object.assign(surgItem_(q, st[q.id]), { pat: surgPattern_(q), key: keys[q.id] ? keys[q.id].text : '' })), left: { unknown: unk.length, due: due.length, fresh: fresh.length } };
}
// 標記會／不會：會＝升一盒（隔 1、3、7… 天再看）；不會＝回第 0 盒、今天就再出現
function surgMark_(email, b) {
  const exam = surgExam_(b.exam), id = String(b.id || ''), known = b.known === true || b.known === 'true' || b.known === 1;
  return surgLock_(() => {
    const ss = surgSS_(), today = surgToday_();
    const q = surgQs_(ss, email, exam).filter(x => x.id === id)[0];
    if (!q) throw new Error('找不到這一題');
    const nx = surgSaveState_(ss, email, q.id, known, today, surgStates_(ss, email)[q.id], known ? '' : today);
    ss.getSheetByName('作答').appendRow([surgNow_(), email, exam, q.id, '背題', known ? '會' : '不會', known ? '對' : '錯']);
    return { box: nx.box, due: nx.due };
  });
}

// 「我的讀法」（別人或自己寫的讀書方式，在 open-run.html 的隔離框裡跑）：整份題庫＋自己的進度＋重點。看得到的範圍和其他功能一樣
function surgAll_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_(), st = surgStates_(ss, email), E = SURG_EXAMS[exam];
  const L = surgQs_(ss, email, exam).filter(surgUsable_);
  return { name: E.name, pass: E.pass, today: surgToday_(), total: L.length,
    questions: L.slice(0, 5000).map(q => { const s = st[q.id]; return { id: q.id, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, topic: q.topic, year: q.year, no: q.no, multi: surgMulti_(q), box: s ? s.box : null, due: s ? s.due : '', seen: s ? s.n : 0, ok: s ? s.ok : 0 }; }),
    notes: surgNoteRows_(ss, email, exam).map(r => ({ topic: String(r[3] || '未分類'), text: String(r[4]), src: String(r[5] || '') })) };
}

// 速背：一輪的成績一次送（題庫三千題，一題送一次太慢）。同一題可以出現兩次（先錯後對），照順序算
function surgMarks_(email, b) {
  const exam = surgExam_(b.exam), list = (Array.isArray(b.list) ? b.list : []).slice(0, 200);
  if (!list.length) return { n: 0 };
  return surgLock_(() => {
    const ss = surgSS_(), today = surgToday_(), now = surgNow_(), have = {}, st = surgStates_(ss, email), dirty = {}, log = [];
    surgQs_(ss, email, exam).forEach(q => { have[q.id] = 1; });
    list.forEach(x => {
      const id = String((x || {}).id || ''), known = x && x.known === true;
      if (!have[id]) return;   // 題目已經刪掉就略過
      const o = st[id] || { box: 0, n: 0, ok: 0 }, nx = surgNext_(o, known, today);
      st[id] = { row: o.row, box: nx.box, due: known ? nx.due : today, n: o.n + 1, ok: o.ok + (known ? 1 : 0) };
      dirty[id] = 1;
      log.push([now, email, exam, id, b.mode === 'app' ? '讀法' : '速背', known ? '會' : '不會', known ? '對' : '錯']);
    });
    const sh = ss.getSheetByName('狀態'), add = [];
    Object.keys(dirty).forEach(id => {
      const o = st[id], row = [email, id, o.box, o.due, o.n, o.ok, today];
      if (o.row) sh.getRange(o.row, 1, 1, row.length).setValues([row]); else add.push(row);
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
    if (log.length) { const lg = ss.getSheetByName('作答'); lg.getRange(lg.getLastRow() + 1, 1, log.length, log[0].length).setValues(log); }
    return { n: log.length };
  });
}

// 自己寫的關鍵字（口訣），每人每題一條
function surgKeys_(ss, email) {
  const m = {};
  surgTab_(ss, '關鍵字').rows.forEach((r, i) => { if (em_(r[0]) === email) m[String(r[1])] = { row: i + 2, text: String(r[2] || '') }; });
  return m;
}
function surgKey_set_(email, b) {
  const exam = surgExam_(b.exam), id = String(b.id || ''), text = String(b.text || '').trim().slice(0, 300);
  const why = surgPrivacy_(text);
  if (why.length) throw new Error('關鍵字疑似有' + why.join('、'));
  return surgLock_(() => {
    const ss = surgSS_();
    if (!surgQs_(ss, email, exam).some(q => q.id === id)) throw new Error('找不到這一題');
    const k = surgKeys_(ss, email)[id], sh = ss.getSheetByName('關鍵字');
    if (k) sh.getRange(k.row, 1, 1, 4).setValues([[email, id, text, surgNow_()]]);
    else if (text) sh.appendRow([email, id, text, surgNow_()]);
    return { text: text };
  });
}

function surgAnswer_(email, b) {
  const exam = surgExam_(b.exam), id = String(b.id || ''), choice = surgChoice_(b.choice);
  return surgLock_(() => {
    const ss = surgSS_(), today = surgToday_();
    const q = surgQs_(ss, email, exam).filter(x => x.id === id)[0];
    if (!q) throw new Error('找不到這一題');
    const ok = surgRight_(choice, q.ans, surgMulti_(q));
    surgSaveState_(ss, email, q.id, ok, today, surgStates_(ss, email)[q.id]);
    ss.getSheetByName('作答').appendRow([surgNow_(), email, exam, q.id, b.mode === 'wrong' ? '錯題' : '每日', choice, ok ? '對' : '錯']);
    return { correct: ok, ans: q.ans, exp: q.exp };
  });
}
function surgSaveState_(ss, email, id, ok, today, st, dueOverride) {
  const nx = surgNext_(st, ok, today);
  if (dueOverride) nx.due = dueOverride;
  const sh = ss.getSheetByName('狀態');
  const row = [email, id, nx.box, nx.due, (st ? st.n : 0) + 1, (st ? st.ok : 0) + (ok ? 1 : 0), today];
  if (st) sh.getRange(st.row, 1, 1, row.length).setValues([row]);
  else sh.appendRow(row);
  return nx;
}

// 模考：隨機抽題，各主題依題庫比例；作答完一次交卷
function surgMock_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_(), year = String(b.year || '');
  const use = surgQs_(ss, email, exam).filter(surgUsable_).filter(q => surgInYear_(q, year));
  const n = Math.max(5, Math.min(200, +b.n || SURG_EXAMS[exam].mockN));
  // 抽題：組合題整組抽、照題號連續；放不下的組就跳過
  const inn = {}, done = {}, out = [];
  use.forEach(q => { inn[q.id] = 1; });
  surgShuffle_(use.slice()).forEach(q => {
    const g = (q.grp || [q]).filter(x => inn[x.id] && !done[x.id]);
    if (!g.length || out.length + g.length > n) return;
    g.forEach(x => { done[x.id] = 1; out.push(x); });
  });
  return { list: out.map(q => surgItem_(q, null)).map(x => Object.assign(x, { ans: undefined, exp: undefined })), sec: 60 };
}
function surgMockSubmit_(email, b) {
  const exam = surgExam_(b.exam);
  const ans = Array.isArray(b.answers) ? b.answers.slice(0, 200) : [];
  if (!ans.length) throw new Error('沒有作答');
  return surgLock_(() => {
    const ss = surgSS_(), today = surgToday_(), now = surgNow_();
    const qs = {};
    surgQs_(ss, email, exam).forEach(q => { qs[q.id] = q; });
    const st = surgStates_(ss, email);
    const by = {}, log = [], detail = [];
    let ok = 0;
    const done = {};
    ans.forEach(a => {
      const q = qs[String(a.id)];
      if (!q || done[q.id]) return;
      done[q.id] = 1;
      const c = surgChoice_(a.choice), r = surgRight_(c, q.ans, surgMulti_(q));
      if (r) ok++;
      const t = by[q.topic] = by[q.topic] || { n: 0, ok: 0 };
      t.n++; if (r) t.ok++;
      log.push([now, email, exam, q.id, '模考', c, r ? '對' : '錯']);
      if (c) surgSaveState_(ss, email, q.id, r, today, st[q.id]);   // 有作答的才進複習排程
      detail.push({ id: q.id, choice: c, ans: q.ans, correct: r, exp: q.exp });
    });
    const n = detail.length;
    if (!n) throw new Error('這些題目已經不在題庫裡');
    const score = Math.round(ok / n * 1000) / 10;
    const topics = Object.keys(by).map(k => ({ topic: k, n: by[k].n, ok: by[k].ok }));
    if (log.length) { const sh = ss.getSheetByName('作答'); sh.getRange(sh.getLastRow() + 1, 1, log.length, log[0].length).setValues(log); }
    ss.getSheetByName('模考').appendRow([now, email, exam, n, ok, score, JSON.stringify(topics), Math.max(0, Math.round(+b.sec || 0))]);
    return { n: n, ok: ok, score: score, pass: score >= SURG_EXAMS[exam].pass * 100, topics: topics, detail: detail };
  });
}

// 錯題本：答錯過、而且還沒升到第 3 盒的題目
function surgWrong_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_(), year = String(b.year || '');
  const st = surgStates_(ss, email);
  const list = surgQs_(ss, email, exam).filter(surgUsable_).filter(q => st[q.id] && st[q.id].n > st[q.id].ok && st[q.id].box < 3 && surgInYear_(q, year))
    .sort((a, c) => (st[c.id].n - st[c.id].ok) - (st[a.id].n - st[a.id].ok)).slice(0, 100);
  return { list: surgTogether_(list).map(q => surgItem_(q, st[q.id])) };
}

function surgNoteRows_(ss, email, exam) {
  const pub = surgPubOk_(email, exam);
  return surgTab_(ss, '重點').rows.filter(r => String(r[1]) === exam && (em_(r[2]) === email || (pub && String(r[2]) === SURG_PUB)));
}
// ---------- 投稿到公用題庫：任何帳號上傳時勾「投稿」→ 待審 → 管理員通過後大家都練得到；作者刪掉就撤回 ----------
function surgPending_(ss, exam) { return surgTab_(ss, '題目').rows.map(surgQ_).filter(q => q.exam === exam && q.give === '待審'); }
function surgReview_(email, b) {
  if (!surgAdm_(email)) throw new Error('只有管理員可以審核投稿');
  const L = surgPending_(surgSS_(), surgExam_(b.exam));
  return { n: L.length, list: L.slice(0, 50).map(q => ({ id: q.id, who: surgSite_ && !admin_(email) ? '' : q.owner, topic: q.topic, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, src: q.src })) };
}
function surgReviewDo_(email, b) {
  if (!surgAdm_(email)) throw new Error('只有管理員可以審核投稿');
  const exam = surgExam_(b.exam), ids = (Array.isArray(b.ids) ? b.ids : []).slice(0, 200).map(String), pass = b.ok === true;
  return surgLock_(() => {
    const ss = surgSS_(), sh = ss.getSheetByName('題目'), col = SURG_TABS['題目'].indexOf('投稿') + 1, have = {};
    const all = surgTab_(ss, '題目').rows.map(surgQ_).filter(q => q.exam === exam);
    all.forEach(q => { if (q.owner === SURG_PUB || q.give === '通過') have[surgKey_(q.q)] = 1; });
    let ok = 0, dup = 0, no = 0;
    all.filter(q => q.give === '待審' && ids.indexOf(q.id) >= 0).forEach(q => {
      const k = surgKey_(q.q);
      let v = '退回';
      if (pass && have[k]) { v = '重複'; dup++; } else if (pass) { v = '通過'; have[k] = 1; ok++; } else no++;
      sh.getRange(q.row, col, 1, 1).setValues([[v]]);
    });
    return { ok: ok, dup: dup, no: no };
  });
}

function surgNotes_(email, b) {
  const exam = surgExam_(b.exam), ss = surgSS_();
  return { list: surgNoteRows_(ss, email, exam)
    .map(r => ({ id: String(r[0]), topic: String(r[3] || '未分類'), text: String(r[4]), src: String(r[5] || ''), pub: String(r[2]) === SURG_PUB })) };
}

// 上傳（瀏覽器已用 study-bank.js 把 CSV 轉成列）：kind=mcq 題目、note 重點。同一題（前 60 字相同）更新不新增
function surgUpload_(email, b) {
  const exam = surgExam_(b.exam), kind = b.kind === 'note' ? 'note' : 'mcq';
  const pub = !!b.pub;
  if (pub && !surgAdm_(email)) throw new Error('只有管理員可以放進公用題庫');
  const give = !pub && kind === 'mcq' && b.give === true;   // 投稿到公用題庫（先待審）
  const owner = pub ? SURG_PUB : email;
  const rows = Array.isArray(b.rows) ? b.rows : [];
  if (!rows.length) throw new Error('沒有資料');
  if (rows.length > SURG_UPLOAD_MAX) throw new Error('一次最多 ' + SURG_UPLOAD_MAX + ' 筆');
  return surgLock_(() => {
    const ss = surgSS_(), today = surgToday_();
    const tab = kind === 'note' ? '重點' : '題目';
    const T = surgTab_(ss, tab);
    const have = {};
    let own = 0;
    T.rows.forEach((r, i) => {
      if (String(r[1]) !== exam || String(r[2]) !== owner) return;
      own++;
      have[surgKey_(r[4])] = { row: i + 2, id: String(r[0]), give: kind === 'mcq' ? String(r[14] || '') : '', year: kind === 'mcq' ? r[9] : '', old: r };
    });
    let add = 0, upd = 0, rev = 0, sent = 0;
    const bad = [], appends = [], seen = {}, yr = {}, chg = {};
    // 同一題在不同年度都考過：年度合併，不會被後傳的那一年蓋掉
    if (kind === 'mcq') rows.forEach(x => { if (x && x.q) { const k = surgKey_(x.q); yr[k] = surgYear_([(yr[k] || ''), x.year == null ? '' : x.year].join(' ')); } });
    rows.forEach((x, i) => {
      x = x || {};
      const text = String(kind === 'note' ? x.text || '' : x.q || '').trim();
      const line = '第 ' + (i + 2) + ' 列';
      if (!text) { bad.push(line + '：沒有' + (kind === 'note' ? '重點內容' : '題目')); return; }
      const all = [text, x.exp, x.src, x.topic].concat(x.opts || []).join(' ');
      const why = surgPrivacy_(all);
      if (why.length) { bad.push(line + '：疑似有' + why.join('、') + '，已擋下'); return; }
      const k = surgKey_(text);
      const full = kind === 'mcq' ? [text].concat(x.opts || []).join('').replace(/\s/g, '') : k;
      if (seen[k]) {   // 完全一樣的安靜略過；開頭一樣、內容不同的要講，不然會少題
        if (seen[k] !== full) bad.push(line + '：開頭 60 字和前面某一題一樣、選項不同，沒有匯入；在題目最前面加上題號（例如〔單12〕）再傳');
        return;
      }
      seen[k] = full;
      let row;
      if (kind === 'note') {
        row = [null, exam, owner, String(x.topic || '').slice(0, 60), text.slice(0, 5000), String(x.src || '').slice(0, 300), today];
      } else {
        const opts = (x.opts || []).map(s => String(s).replace(/^\s*[(（]?[A-Ea-e][)）.、:：]\s*/, '').trim()).filter(Boolean).slice(0, 5);
        if (opts.length < 2) { bad.push(line + '：選項少於 2 個'); return; }
        const type = /複|多/.test(String(x.type || '')) ? '複選' : '';
        const ans = surgAns_(x.ans, opts.length, !!type);
        if (!ans) rev++;
        row = [null, exam, owner, String(x.topic || '').slice(0, 60), text.slice(0, 5000), JSON.stringify(opts.map(s => s.slice(0, 1000))), ans,
          String(x.exp || '').slice(0, 5000), String(x.src || '').slice(0, 300), surgYear_([(have[k] ? have[k].year : ''), yr[k]].join(' ')), String(x.no || '').slice(0, 10), ans ? '' : '待查', today, type, ''];
        // 明年的題庫重傳同一題：主題、解析、來源、題號空白的沿用原來的（詳解和署名不會被洗掉）；正確答案的內容變了，解析前面加註、會了的人重背
        if (have[k]) {
          const old = have[k].old, was = surgRightText_(old[5], old[6]), now = surgRightText_(row[5], ans), diff = !!(was && now && was !== now);
          if (x.guess && old[3]) row[3] = old[3];   // 瀏覽器猜的主題不蓋掉原來的
          [3, 7, 8, 10].forEach(c => { if (!row[c]) row[c] = old[c]; });
          if (diff && !String(x.exp || '').trim() && row[7]) row[7] = ('（答案已由 ' + old[6] + ' 更正為 ' + ans + '，以下是更正前的解析）\n' + String(row[7]).replace(/^（答案已由.*?更正前的解析）\n/, '')).slice(0, 5000);
          if (diff) chg[have[k].id] = 1;
        }
        // 投稿過的題目重傳（改過內容）要重新審核
        if (ans && (give || (have[k] && /^(待審|通過)$/.test(have[k].give)))) { row[14] = '待審'; sent++; }
      }
      const h = have[k];
      if (h) { row[0] = h.id; T.sh.getRange(h.row, 1, 1, row.length).setValues([row]); upd++; }
      else { row[0] = (kind === 'note' ? 'n' : 'q') + Utilities.getUuid().replace(/-/g, '').slice(0, 10); appends.push(row); add++; }
    });
    if (!pub && own + appends.length > SURG_OWN_MAX) throw new Error('個人' + (kind === 'note' ? '重點' : '題庫') + '最多 ' + SURG_OWN_MAX + ' 筆，這次上傳會超過');
    if (surgSite_ && T.rows.length + appends.length > SURG_SITE_MAX) throw new Error('這個網站的題庫最多 ' + SURG_SITE_MAX + ' 筆，這次上傳會超過');
    if (appends.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, appends.length, appends[0].length).setValues(appends);
    const nChg = Object.keys(chg).length;
    if (nChg) {
      const S = surgTab_(ss, '狀態');
      S.rows.forEach((r, i) => { if (chg[String(r[1])] && +r[2] > 0) S.sh.getRange(i + 2, 3, 1, 2).setValues([[0, today]]); });
    }
    return { add: add, upd: upd, chg: nChg, rev: rev, give: sent, bad: bad.length, notes: bad.slice(0, 20) };
  });
}

// 正確選項的文字（不看順序和標點），比較重傳的題目答案有沒有真的改；只是選項換位置不算
function surgRightText_(optsJson, ans) {
  let o = [];
  try { o = JSON.parse(optsJson || '[]'); } catch (e) { return ''; }
  return String(ans || '').split('').filter(c => 'ABCDE'.indexOf(c) >= 0).map(c => String(o['ABCDE'.indexOf(c)] || '').replace(/\s/g, '')).sort().join('|');
}

// 刪除自己上傳的題目或重點（公用的要管理員勾 pub 才刪得到）
function surgBankDelete_(email, b) {
  const exam = surgExam_(b.exam), kind = b.kind === 'note' ? 'note' : 'mcq';
  const pub = !!b.pub;
  if (pub && !surgAdm_(email)) throw new Error('只有管理員可以刪公用題庫');
  const owner = pub ? SURG_PUB : email;
  return surgLock_(() => {
    const ss = surgSS_();
    const T = surgTab_(ss, kind === 'note' ? '重點' : '題目');
    const del = [];
    T.rows.forEach((r, i) => { if (String(r[1]) === exam && String(r[2]) === owner) del.push(i + 2); });
    for (let i = del.length - 1; i >= 0; i--) T.sh.deleteRow(del[i]);
    return { n: del.length };
  });
}

// ---------- 自己建的讀書網站：建題庫試算表、從別的網站複製公開題目（Open.gs 的 op.quizNew 呼叫） ----------
function surgSiteSheet_(name) {
  const ss = SpreadsheetApp.create('讀書網站題庫：' + name);
  surgEnsure_(ss);
  return ss.getId();
}
// 只複製公開的題目和重點（不含個人題庫、待審投稿、作答紀錄），投稿者也不帶過去
function surgSiteCopy_(from, to) {
  const A = SpreadsheetApp.openById(from.ss), B = SpreadsheetApp.openById(to.ss), pre = 's:' + from.code + ':', ks = to.exams.map(e => e.k);
  surgEnsure_(A);
  let n = 0;
  ['題目', '重點'].forEach(t => {
    const rows = surgTab_(A, t).rows.filter(r => String(r[1]).indexOf(pre) === 0 && ks.indexOf(String(r[1]).slice(pre.length)) >= 0 && (String(r[2]) === SURG_PUB || (t === '題目' && String(r[14]) === '通過')))
      .map(r => { r = r.slice(); r[0] = (t === '重點' ? 'n' : 'q') + Utilities.getUuid().replace(/-/g, '').slice(0, 10); r[1] = 's:' + to.code + ':' + String(r[1]).slice(pre.length); r[2] = SURG_PUB; if (t === '題目') r[14] = ''; return r; });
    if (!rows.length) return;
    const sh = B.getSheetByName(t);
    sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows);
    if (t === '題目') n = rows.length;
  });
  return n;
}
