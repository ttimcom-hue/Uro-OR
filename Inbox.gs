// ===== 科務收件匣：Drive 資料夾裡的班表、開會行程表、研討會邀請函 → Gemini 辨識 → 晨會網站、調度板、科務入口、Google 日曆 =====
// 放檔案：把 PDF 或圖片（JPG、PNG、HEIC）丟進 INBOX_FOLDER_ID 資料夾（含子資料夾）。一個 PDF 裡可以有好幾種表（人力表、開會行程、急診值班、碎石）。
// 什麼時候讀：每小時（Updater.gs 的 ghAutoUpdate）＋晨會網站編輯模式按「🔄 從收件匣更新」（?action=inboxScan）。讀過且沒改過的檔案不重讀。
// 設定（Apps Script 編輯器 › 專案設定 › 指令碼屬性）：
//   GEMINI_KEY    必填。Google AI Studio（aistudio.google.com）建立的 API 金鑰。不要寫進 repo（repo 是公開的）
//   GEMINI_MODEL  選填。指定模型；沒填就依序試 INBOX_MODELS
//   INBOX_FOLDER  選填。換收件匣資料夾時填資料夾 ID 或網址
//   CAL_ID        自動產生。「泌尿科 科部行事曆」的 ID（第一次同步時建立）
// 隱私：Gemini 免費方案送出的內容可能被 Google 用來改善產品，所以收件匣只放班表、行程、邀請函。
//       檔案若含病人資料，Gemini 會標 patient:true，這裡就什麼都不存。癌症討論會照片走 CancerSheet.gs 的 Drive OCR，不經過 Gemini。
// 結果：綁定試算表的「inbox」工作表，一個檔案一列（檔案 ID、修改時間、檔名、辨識結果 JSON）。
//   apiGet('inbox/events')、apiGet('inbox/duty') 從這裡組出來（見 inboxRead）；檔案刪掉，下次掃描時它的內容也會消失。
const INBOX_FOLDER_ID = '1FlikmzL30XyEwt6g92CRhTVPLH3v-tsX';
const INBOX_MODELS = ['gemini-3.5-flash', 'gemini-flash-latest', 'gemini-2.5-flash'];
const INBOX_MIME = ['application/pdf', 'image/jpeg', 'image/png', 'image/webp', 'image/heic', 'image/heif'];
const INBOX_MAX_BYTES = 18 * 1024 * 1024;   // Gemini 一次請求上限約 20 MB
const CAL_NAME = '泌尿科 科部行事曆';
// 不需要預報的例行會議與晨間報告（題目符合就不排預報）
const INBOX_NO_PRE = /科務會議|新知介紹|Combined Conference|多專科討論會|Orientation|CR teaching|住院醫師討論|Journal|Chart run|Book reading|Opening|Closing|^Discussion$/i;
// 不預報、但要在一週前的日曆放一則提醒
const INBOX_REMIND = /Chart run/i;

const INBOX_PROMPT = `你是醫院泌尿科的行政助理。這個檔案可能有好幾頁，每頁可能是不同的表。請讀出下面的資料，只輸出一個 JSON 物件，沒有的部分給空陣列或空字串：
{
 "patient": 檔案若含病人資料（病歷號、病人姓名、病情）填 true，並且其他欄位全部留空；否則 false,
 "year": 西元年（民國年加 1911）, "month": 月份數字,
 "ward": 「外科部病房值班表」（欄位有 GS/PDS、GU/CS/CVS、NS/PS、總值、4BI、3BI…）每天一筆 {"d":日,"w1":"GU/CS/CVS 欄的人名（一線）","sec":"GU/CS/CVS 右邊那一欄「二線」的人名","icu":["4BI、3BI 前段、3BI 後段、3BI 全 等欄位的所有人名"],"tot":"總值欄人名"},
 "er": 「泌尿外科急診值班表」每天一筆 {"d":日,"er1":"一線值班","er2":"二線值班","vs":"主治值班","tot":"總值"},
 "eswl": 「碎石人力表」每天一筆，整列空白的日子不要列 {"d":日,"r":"一線值班","vs":"主治值班"},
 "leaves": 「人力表」等文件裡的休假、出國、訓練與代理說明，每位請假的人一筆 {"name":"請假的人（去掉稱謂）","from":"YYYY-MM-DD","to":"YYYY-MM-DD","reason":"原文的事由，例如 年休、USANZ 住院醫師訓練","subs":[{"from":"YYYY-MM-DD","to":"YYYY-MM-DD","name":"代理人（去掉稱謂）"}]}；代理分好幾段（例如「11/30 甲代理，12 月由乙代理」）就分成好幾筆 subs，每段的起訖日期寫清楚,
 "events": 「開會行程表」、研討會邀請函、會議通知裡的每一場會議，每場一筆 {"date":"YYYY-MM-DD","end":"結束日期（跨天才填）","time":"開始時間 HH:MM","endTime":"結束時間 HH:MM","title":"主題（原文）","speakers":["報告人、講者或負責人的姓名，去掉醫師、主任、部長等稱謂"],"host":"負責的單位或職稱（例如 總醫師、GU 住院醫師、新光醫院）","place":"地點","kind":"morning＝開會行程表裡本科早上的會議；conference＝研討會、學會、外院會議、邀請函；other＝其他","note":"邀請函才填：每個講題一行「時間 講題 — 講者（醫院）」"}
}
人名照原文的繁體中文，看不清楚的字依常見人名補全。日期一律寫成西元 YYYY-MM-DD；表上只有日的，用表頭的年月補齊。`;

function inboxProps_() { return PropertiesService.getScriptProperties(); }
function inboxFolderId_() {
  const v = String(inboxProps_().getProperty('INBOX_FOLDER') || '').trim();
  return (v.match(/folders\/([\w-]{20,})/) || v.match(/^([\w-]{20,})$/) || [])[1] || INBOX_FOLDER_ID;
}
function inboxSheet_() { const ss = SpreadsheetApp.getActiveSpreadsheet(); return ss.getSheetByName('inbox') || ss.insertSheet('inbox'); }
function inboxRows_() {
  const sh = inboxSheet_(), n = sh.getLastRow();
  if (!n) return [];
  return sh.getRange(1, 1, n, 4).getDisplayValues().filter(r => r[0] && r[0] !== 'ts')
    .map(r => { let j = {}; try { j = JSON.parse(r[3]); } catch (e) { } return { id: r[0], mt: +r[1] || 0, n: r[2], j }; });
}
function inboxWrite_(rows) {
  const sh = inboxSheet_();
  sh.clearContents();
  const v = [['ts', String(Date.now()), '', '']].concat(rows.map(r => [r.id, String(r.mt), r.n, JSON.stringify(r.j)]));
  const rg = sh.getRange(1, 1, v.length, 4);
  rg.setNumberFormat('@'); rg.setValues(v); SpreadsheetApp.flush();
}

// 掃收件匣：新檔或改過的檔交給 Gemini；一次最多跑 4 分鐘，沒讀完的下次（或 1 分鐘後）接著讀
function inboxScan() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(30000)) return '忙碌中，稍後再試';
  const t0 = Date.now();
  try {
    if (!inboxProps_().getProperty('GEMINI_KEY')) return '未設定 GEMINI_KEY（Apps Script › 專案設定 › 指令碼屬性）';
    const files = [];
    const walk = (f, d) => {
      const it = f.getFiles();
      while (it.hasNext()) { const x = it.next(); if (INBOX_MIME.indexOf(x.getMimeType()) >= 0) files.push(x); }
      if (d < 2) { const sf = f.getFolders(); while (sf.hasNext()) walk(sf.next(), d + 1); }
    };
    walk(DriveApp.getFolderById(inboxFolderId_()), 0);
    const old = new Map(inboxRows_().map(r => [r.id, r]));
    const rows = [];
    let done = 0, left = 0, bad = 0, stop = false;
    files.forEach(f => {
      const id = f.getId(), mt = f.getLastUpdated().getTime(), o = old.get(id);
      if (o && o.mt === mt && !o.j.err) { rows.push(o); return; }
      if (stop || Date.now() - t0 > 240000) { if (o) rows.push(o); left++; return; }
      if (f.getSize() > INBOX_MAX_BYTES) { rows.push({ id, mt, n: f.getName(), j: { err: '檔案超過 18 MB，請分成幾個檔' } }); bad++; return; }
      try {
        const r = inboxGemini_(f.getBlob(), f.getMimeType());
        rows.push({ id, mt, n: f.getName(), j: inboxClean_(r.data, r.model) });
        done++;
      } catch (e) {
        rows.push({ id, mt: 0, n: f.getName(), j: { err: String(e.message || e).slice(0, 200) } });   // mt=0：下次重試
        bad++;
        if (/429/.test(String(e))) stop = true;   // 額度用完：其餘的下次再讀
      }
    });
    inboxWrite_(rows);
    ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'inboxScan').forEach(t => ScriptApp.deleteTrigger(t));
    if (left) ScriptApp.newTrigger('inboxScan').timeBased().after(60 * 1000).create();
    let cal = '';
    try { cal = calSync(); } catch (e) { cal = '日曆同步失敗：' + String(e.message || e).slice(0, 120); }
    const msg = `收件匣：${files.length} 個檔案，新讀 ${done} 個` + (bad ? `，${bad} 個失敗（下次重試）` : '') + (left ? `，還有 ${left} 個下次讀` : '') + (cal ? '；' + cal : '');
    console.log(msg);
    return msg;
  } finally { lock.releaseLock(); }
}

function inboxGemini_(blob, mime) {
  const P = inboxProps_(), key = P.getProperty('GEMINI_KEY'), pick = P.getProperty('GEMINI_MODEL');
  const body = JSON.stringify({
    contents: [{ parts: [{ inline_data: { mime_type: mime, data: Utilities.base64Encode(blob.getBytes()) } }, { text: INBOX_PROMPT }] }],
    generationConfig: { responseMimeType: 'application/json', temperature: 0 },
  });
  let why = '';
  for (const m of (pick ? [pick] : INBOX_MODELS)) {
    const r = UrlFetchApp.fetch('https://generativelanguage.googleapis.com/v1beta/models/' + m + ':generateContent', {
      method: 'post', contentType: 'application/json', headers: { 'x-goog-api-key': key }, payload: body, muteHttpExceptions: true });
    const c = r.getResponseCode();
    if (c === 404) { why += m + ' 不存在；'; continue; }
    if (c === 429) throw new Error('Gemini 429：免費額度用完或太頻繁，稍後自動重試');
    if (c >= 300) throw new Error('Gemini ' + c + '：' + r.getContentText().slice(0, 160));
    const j = JSON.parse(r.getContentText());
    const txt = ((((j.candidates || [])[0] || {}).content || {}).parts || []).map(x => x.text || '').join('');
    return { model: m, data: JSON.parse(txt.replace(/^\s*```(?:json)?/, '').replace(/```\s*$/, '').trim()) };
  }
  throw new Error('找不到可用的 Gemini 模型（' + why + '）請在指令碼屬性設定 GEMINI_MODEL');
}

// ---------- 以下是純資料處理（node 可測：node inbox-test.js）----------
const inboxPad_ = n => String(n).padStart(2, '0');
const inboxName_ = s => String(s || '').replace(/\s+/g, '').replace(/(醫師|主任|部長|教授|院長)$/, '');
// 'YYYY-MM-DD'、'YYYY/M/D'、民國年 → 'YYYY-MM-DD'；看不懂回 ''
const inboxDate_ = s => { const m = String(s || '').trim().match(/^(\d{3,4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/); if (!m) return ''; let y = +m[1]; if (y < 1911) y += 1911; return `${y}-${inboxPad_(m[2])}-${inboxPad_(m[3])}`; };
// Gemini 的結果整理成固定格式；有病人資料就什麼都不留
function inboxClean_(d, model) {
  d = d || {};
  if (d.patient === true) return { patient: true, model };
  let Y = +d.year || 0, M = +d.month || 0;
  if (Y && Y < 1911) Y += 1911;
  const days = (a, f) => (Array.isArray(a) ? a : []).filter(r => +r.d >= 1 && +r.d <= 31).map(f);
  const ev = (Array.isArray(d.events) ? d.events : []).map(e => {
    const date = inboxDate_(e.date), end = inboxDate_(e.end);
    if (!date) return null;
    const tm = s => { const t = String(s || '').match(/(\d{1,2})[:：](\d\d)/); return t ? inboxPad_(t[1]) + ':' + t[2] : ''; };
    return {
      date, end: end > date ? end : '', time: tm(e.time), endTime: tm(e.endTime),
      title: String(e.title || '').replace(/\s+/g, ' ').trim().slice(0, 120),
      speakers: (Array.isArray(e.speakers) ? e.speakers : String(e.speakers || '').split(/[、,，\/]/)).map(inboxName_).filter(x => /^[一-鿿]{2,4}$/.test(x)),
      host: String(e.host || '').trim().slice(0, 40), place: String(e.place || '').replace(/\s+/g, ' ').trim().slice(0, 80),
      kind: ['morning', 'conference'].indexOf(e.kind) >= 0 ? e.kind : 'other',
      note: String(e.note || '').trim().slice(0, 600),
    };
  }).filter(e => e && e.title);
  const lv = (Array.isArray(d.leaves) ? d.leaves : []).map(l => {
    const from = inboxDate_(l.from), to = inboxDate_(l.to) || from, name = inboxName_(l.name);
    if (!from || !name) return null;
    const subs = (Array.isArray(l.subs) ? l.subs : []).map(x => ({ from: inboxDate_(x.from) || from, to: inboxDate_(x.to) || to, name: inboxName_(x.name) })).filter(x => x.name);
    return { name, from, to: to < from ? from : to, reason: String(l.reason || '').replace(/\s+/g, ' ').trim().slice(0, 60), subs };
  }).filter(Boolean);
  return {
    model, year: Y, month: M, events: ev, leaves: lv,
    ward: days(d.ward, r => ({ d: +r.d, w1: inboxName_(r.w1), sec: inboxName_(r.sec), icu: (Array.isArray(r.icu) ? r.icu : [r.icu]).map(inboxName_).filter(Boolean), tot: inboxName_(r.tot) })),
    er: days(d.er, r => ({ d: +r.d, er1: inboxName_(r.er1), er2: inboxName_(r.er2), vs: inboxName_(r.vs), tot: inboxName_(r.tot) })),
    eswl: days(d.eswl, r => ({ d: +r.d, r: inboxName_(r.r), vs: inboxName_(r.vs) })).filter(r => r.r || r.vs),
  };
}
const inboxHash_ = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.codePointAt(0)) | 0; return (h >>> 0).toString(36); };
// 合併所有檔案：同一天同主題只留一筆（較新的檔案優先）；班表依月份，較新的檔案蓋過較舊的
function inboxMerge_(rows) {
  const sorted = rows.slice().sort((a, b) => a.mt - b.mt);
  const evs = new Map(), months = {}, lvs = new Map();
  let ts = 0;
  sorted.forEach(r => {
    const j = r.j || {};
    ts = Math.max(ts, r.mt);
    (j.leaves || []).forEach(l => lvs.set(l.name + '|' + l.from, Object.assign({}, l, { id: 'lv:' + inboxHash_(l.name + '|' + l.from), src: r.n })));
    (j.events || []).forEach(e => {
      const k = e.date + '|' + e.title.toLowerCase().replace(/[^a-z0-9一-鿿]/g, '');
      evs.set(k, Object.assign({}, e, { id: 'ib:' + e.date + ':' + inboxHash_(k), src: r.n }));
    });
    if (j.year && j.month && ((j.ward || []).length || (j.er || []).length || (j.eswl || []).length)) {
      const mo = j.year + '-' + inboxPad_(j.month), o = months[mo] = months[mo] || { ts: 0, src: [], ward: {}, er: {}, eswl: {} };
      ['ward', 'er', 'eswl'].forEach(k => (j[k] || []).forEach(x => { o[k][inboxPad_(x.d)] = Object.assign({}, x); delete o[k][inboxPad_(x.d)].d; }));
      o.ts = Math.max(o.ts, r.mt); if (o.src.indexOf(r.n) < 0) o.src.push(r.n);
    }
  });
  return {
    ts,
    files: sorted.map(r => ({ n: r.n, mt: r.mt, err: (r.j || {}).err || '', patient: !!(r.j || {}).patient, ev: ((r.j || {}).events || []).length,
      duty: ['ward', 'er', 'eswl'].filter(k => ((r.j || {})[k] || []).length) })),
    events: [...evs.values()].sort((a, b) => (a.date + a.time < b.date + b.time ? -1 : 1)),
    months,
    leaves: [...lvs.values()].sort((a, b) => (a.from < b.from ? -1 : 1)),
  };
}
const inboxAddDays_ = (date, n) => { const d = new Date(date + 'T00:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
// 預報日：會議日前 14–20 天的那個週二（晨會）＝提前 2–3 週
function inboxPreDate_(date) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() - 14);
  while (d.getUTCDay() !== 2) d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
// 誰要預報：講者在人員名冊、不是主治（VS），而且不是例行會議
function inboxPreWho_(e, people) {
  if (INBOX_NO_PRE.test(e.title)) return [];
  const P = (people || []).filter(p => p.on !== false);
  return (e.speakers || []).map(s => P.find(p => p.n === s || p.full === s || (p.full && p.full.length > s.length && p.full.endsWith(s))))
    .filter(p => p && p.role !== 'VS').map(p => p.full || p.n).filter((x, i, a) => a.indexOf(x) === i);
}
// 日曆要有的事件（key → 內容）：收件匣的會議＋晨會網站手動登記的重要會議＋預報
function calWanted_(merged, plan, people, from, to) {
  const out = {}, inR = d => d >= from && d <= to;
  const add = (key, o) => { if (inR(o.date)) out[key] = o; };
  (merged.events || []).forEach(e => {
    const desc = [e.speakers.length ? '報告：' + e.speakers.join('、') : '', e.host ? '負責：' + e.host : '', e.note, '來源：' + e.src].filter(Boolean).join('\n');
    add(e.id, { date: e.date, end: e.end, time: e.time, endTime: e.endTime, title: e.title, place: e.place, desc });
    const who = inboxPreWho_(e, people);
    if (INBOX_REMIND.test(e.title)) add(e.id + ':remind', { date: inboxAddDays_(e.date, -7), title: `提醒：下週 ${e.title}${e.speakers.length ? '（' + e.speakers.join('、') + '）' : ''}`, place: '', desc: `${+e.date.slice(5, 7)}/${+e.date.slice(8)} ${e.time || ''} ${e.title}，一週前提醒` });
    if (who.length && e.kind !== 'other') add(e.id + ':pre', { date: inboxPreDate_(e.date), time: '07:30', endTime: '08:30', title: `預報：${e.title}（${who.join('、')}）`, place: '晨會', desc: `${+e.date.slice(5, 7)}/${+e.date.slice(8)} ${e.title} 的預報（提前 2–3 週）` });
  });
  // 休假與代理：整段期間的全天事件（跨到範圍內就放）
  (merged.leaves || []).forEach(l => {
    if (l.to < from || l.from > to) return;
    const md = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
    const subs = l.subs.length === 1 ? '代理 ' + l.subs[0].name : l.subs.map(x => `${md(x.from)}${x.to > x.from ? '–' + md(x.to) : ''} ${x.name}`).join('、');
    out[l.id] = { date: l.from, end: l.to > l.from ? l.to : '', time: '', endTime: '', title: `${l.name} ${l.reason || '休假'}${subs ? '（' + subs + '）' : ''}`, place: '',
      desc: [`${md(l.from)}–${md(l.to)} ${l.reason}`].concat(l.subs.map(x => `代理：${md(x.from)}–${md(x.to)} ${x.name}`)).concat('來源：' + l.src).join('\n') };
  });
  ((plan && plan.events) || []).filter(e => !e.del && e.date).forEach(e => {
    add('mp:' + e.id, { date: e.date, end: e.end || '', time: e.time || '', endTime: '', title: e.title, place: e.place || '', desc: e.note || '' });
    if (e.pre) add('mp:' + e.id + ':pre', { date: inboxPreDate_(e.date), time: '07:30', endTime: '08:30', title: `預報：${e.title}${e.preWho ? '（' + e.preWho + '）' : ''}`, place: '晨會', desc: '晨會網站登記的重要會議（提前 2–3 週預報）' });
  });
  Object.values(out).forEach(o => { o.sig = inboxHash_(JSON.stringify([o.date, o.end, o.time, o.endTime, o.title, o.place, o.desc])); });
  return out;
}

// ---------- 給網站讀（Code.gs apiGet 轉過來）----------
function inboxRead(part) {
  const m = inboxMerge_(inboxRows_());
  return part === 'duty' ? { ts: m.ts, months: m.months, leaves: m.leaves } : { ts: m.ts, files: m.files, events: m.events };
}

// ---------- Google 日曆 ----------
// 同步到「泌尿科 科部行事曆」（第一次自動建立；要分享給科內，在 Google 日曆該日曆的設定裡加人或公開）。
// 只動這支程式建立的事件（有 uroKey 標籤），範圍：7 天前到 180 天後。
function calSync() {
  const P = inboxProps_();
  let cal = P.getProperty('CAL_ID') ? CalendarApp.getCalendarById(P.getProperty('CAL_ID')) : null;
  if (!cal) { cal = CalendarApp.createCalendar(CAL_NAME, { timeZone: 'Asia/Taipei', color: CalendarApp.Color.ORANGE }); P.setProperty('CAL_ID', cal.getId()); }
  const tz = 'Asia/Taipei', day = d => Utilities.formatDate(d, tz, 'yyyy-MM-dd');
  const t0 = new Date(Date.now() - 7 * 864e5), t1 = new Date(Date.now() + 180 * 864e5);
  let plan = null, people = [];
  try { plan = JSON.parse(apiGet('meeting/plan') || 'null'); } catch (e) { }
  try { people = (JSON.parse(apiGet('common/people') || 'null') || {}).people || []; } catch (e) { }
  const want = calWanted_(inboxMerge_(inboxRows_()), plan, people, day(t0), day(t1));
  let add = 0, upd = 0, del = 0;
  cal.getEvents(t0, t1).forEach(ev => {
    const k = ev.getTag('uroKey');
    if (!k) return;   // 手動加的事件不動
    const w = want[k];
    if (!w) { ev.deleteEvent(); del++; return; }
    if (ev.getTag('uroSig') !== w.sig) { ev.deleteEvent(); upd++; return; }   // 內容變了：刪掉重建（比逐欄更新簡單可靠）
    w.done = true;
  });
  const at = (d, t) => new Date(d + 'T' + t + ':00+08:00');
  Object.keys(want).forEach(k => {
    const w = want[k];
    if (w.done) return;
    const opt = { location: w.place || '', description: (w.desc || '') + '\n— 泌尿科科務收件匣自動建立' };
    let ev;
    if (w.time) {
      const s = at(w.date, w.time);
      let e = w.endTime ? at(w.end || w.date, w.endTime) : new Date(s.getTime() + 60 * 60000);
      if (e <= s) e = new Date(s.getTime() + 60 * 60000);
      ev = cal.createEvent(w.title, s, e, opt);
    } else if (w.end) {
      const e = new Date(w.end + 'T00:00:00+08:00'); e.setDate(e.getDate() + 1);
      ev = cal.createAllDayEvent(w.title, new Date(w.date + 'T00:00:00+08:00'), e, opt);
    } else ev = cal.createAllDayEvent(w.title, new Date(w.date + 'T00:00:00+08:00'), opt);
    ev.setTag('uroKey', k); ev.setTag('uroSig', w.sig);
    if (w.time) ev.addPopupReminder(24 * 60);   // 有時間的會議前一天提醒；全天事件（休假、提醒）不另外提醒
    add++;
  });
  return `日曆新增 ${add - upd}、更新 ${upd}、刪除 ${del}`;
}
