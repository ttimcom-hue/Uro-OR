// ================= 錄音筆記：科務入口用的 API（上傳檔案、處理狀態、控制台） =================
// 網頁應用程式部署：執行身分「我」、誰可以存取「所有人」。網頁在科務入口「📝 筆記」（hub.html#notes），這裡只回 JSON／純文字。
// 權限：每個請求帶科務入口的登入憑證（sess），用主程式（Code.gs）的 ?action=me 驗證：
//   核可帳號（交班單共用對象）、刀表編輯者、管理員 → 可以上傳、看處理狀態；管理員 → 可以按控制台的按鈕。
// 安全：不回傳 HtmlService 網頁（HtmlService 網頁會開放 google.script.run，任何人都能呼叫不以 _ 結尾的函式），內部函式都以 _ 結尾。

const HUB_API_DEFAULT = 'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';   // 主程式（科務入口）的 Apps Script 網址，hub.html 的 SYNC_URL
const UPLOADING_PREFIX = '[上傳中] ';
const UPLOAD_CHUNK = 4 * 1024 * 1024;   // 每段 4 MB（Drive 分段上傳要 256 KB 的倍數）
const UPLOAD_EXT_RE = /\.(m4a|mp3|wav|aac|ogg|flac|webm|mp4|mov|pdf|pptx?|ppsx?|odp|txt|srt|vtt)$/i;

function doGet(e) {
  const p = (e && e.parameter) || {};
  let msg = '課程筆記：上傳與控制台在科務入口的「📝 筆記」。';
  if (p.code || p.error) {
    try { msg = notionOAuthCallback_(p); } catch (err) { msg = 'Notion 授權失敗：' + err; }
  }
  return ContentService.createTextOutput(msg);
}

function doPost(e) {
  let b = {};
  try { b = JSON.parse((e && e.postData && e.postData.contents) || '{}'); } catch (x) {}
  let res;
  try {
    res = { ok: true, value: hubApi_(b) };
  } catch (x) {
    res = { ok: false, err: String((x && x.message) || x) };
  }
  return ContentService.createTextOutput(JSON.stringify(res)).setMimeType(ContentService.MimeType.JSON);
}

function hubApi_(b) {
  if (b.op === 'upChunk') return upChunk_(b);            // 上傳中的每一段：用 upInit 拿到的一次性代碼，不再驗證登入（省時間）
  if (b.op === 'hai_next' || b.op === 'hai_pdf' || b.op === 'hai_put') return haiNotesApi_(b);   // 院內電腦的「🤖 院內 AI」書籤：用連線碼，不用科務入口登入（見 Book.gs）
  const me = hubUser_(b.sess);
  if (!me) throw new Error('auth');
  const staff = !!(me.ok || me.admin || me.edit);
  if (b.op === 'whoami') {
    const w = { email: me.email, staff: staff, admin: !!me.admin, owner: Session.getEffectiveUser().getEmail(), types: routeTypes_().map(r => ({ key: r.key, name: r.name })) };
    // 「📂 從我的雲端硬碟選」：Google Picker 的 API 金鑰與 Cloud 專案編號（瀏覽器用的公開金鑰，限制網域；存在指令碼屬性，不放 repo）
    if (staff) w.meetings = loadMeetings_().map(x => ({ n: x.n, d: x.d || '', a: x.a || [] }));   // 🏛️ 上傳時選會議
    if (staff) Object.assign(w, { pickerKey: secretOrEmpty_('PICKER_API_KEY'), pickerApp: secretOrEmpty_('PICKER_APP_ID'), browse: browseRoots_().length > 0 });
    return w;
  }
  if (!staff) throw new Error('這個帳號沒有權限，請用科內核可的帳號登入（交班單的共用對象）');
  if (b.op === 'research_doc') return researchDoc_(b, me);   // 研究論文頁（research.html）的教學：讀科內 Notion 頁面
  if (b.op === 'upInit') return upInit_(b, me);
  if (b.op === 'upCommit') return upCommit_(b, me);
  // 🏛️ 會議清單（管理員）：一行一場「名稱｜日期｜別名、別名」，整份取代
  if (b.op === 'meetings_save') {
    if (!me.admin) throw new Error('只有管理員可以改會議清單');
    const list = parseMeetings_(b.text);
    saveMeetings_(list);
    return { meetings: list };
  }
  if (b.op === 'driveCopy') return driveCopy_(b, me);
  if (b.op === 'driveBrowse') return driveBrowse_(b);
  if (b.op === 'drivePick') return drivePick_(b, me);
  if (b.op === 'status') return statusObj_(!!me.admin, me.email);
  if (b.op === 'notes') return notesList_(me, b.q);
  if (b.op === 'recent' || b.op === 'rerun') {
    if (!me.admin) throw new Error('只有管理員可以重跑');
    return b.op === 'recent' ? recentProcessed_() : rerunFile_(b, me);
  }
  if (b.op === 'routes' || b.op === 'routes_save') {
    if (!me.admin) throw new Error('只有管理員可以修改筆記分類');
    if (b.op === 'routes') return routesInfo_(true);
    return saveRoutes_(b.types, b.scan, b.off);
  }
  if (b.op === 'action') {
    if (!me.admin) throw new Error('只有管理員可以操作控制台');
    return executeAction_(String(b.action || ''), b);
  }
  throw new Error('未知的操作：' + b.op);
}

// 用科務入口的登入憑證問主程式「這是誰」，結果快取 10 分鐘
function hubUser_(sess) {
  if (!sess) return null;
  const cache = CacheService.getScriptCache();
  const key = 'hu:' + Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, String(sess))).slice(0, 40);
  const hit = cache.get(key);
  if (hit) return JSON.parse(hit);
  const base = secretOrEmpty_('HUB_API_URL') || HUB_API_DEFAULT;
  const r = UrlFetchApp.fetch(`${base}?action=me&token=${encodeURIComponent(secretOrEmpty_('HUB_API_TOKEN'))}&sess=${encodeURIComponent(sess)}`, { muteHttpExceptions: true });
  let j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) {}
  const v = j.ok && j.value;
  if (!v || !v.email) return null;
  const me = { email: v.email, name: v.name || '', ok: !!v.ok, admin: !!v.admin, edit: !!v.edit };
  cache.put(key, JSON.stringify(me), 600);
  return me;
}

// ---------- 上傳：網頁把檔案切成 4 MB，經這裡轉到 Drive 的分段上傳（檔案直接進待整理資料夾） ----------

function upInit_(b, me) {
  const name = String(b.name || '').replace(/[\\/:*?"<>|]/g, '_').trim().slice(0, 150);
  const size = Math.round(+b.size || 0);
  if (!name || size <= 0) throw new Error('檔案是空的');
  if (!UPLOAD_EXT_RE.test(name)) throw new Error('不支援的檔案格式：' + name);
  if (size > CONFIG.MAX_FILE_MB * 1024 * 1024) throw new Error(`檔案超過 ${CONFIG.MAX_FILE_MB} MB：${name}`);
  const mime = String(b.mime || '') || 'application/octet-stream';
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': mime, 'X-Upload-Content-Length': String(size) },
    payload: JSON.stringify({ name: UPLOADING_PREFIX + name, parents: [secret_('INPUT_FOLDER_ID')], description: '上傳者：' + me.email }),
    muteHttpExceptions: true
  });
  const url = headerOf_(res, 'location');
  if (!url) throw new Error('建立上傳失敗：' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
  const token = Utilities.getUuid();
  CacheService.getScriptCache().put('up:' + token, JSON.stringify({ url: url, size: size }), 21600);
  return { token: token, chunk: UPLOAD_CHUNK };
}

function upChunk_(b) {
  const raw = CacheService.getScriptCache().get('up:' + String(b.token || ''));
  if (!raw) throw new Error('上傳逾時或代碼無效，請重新上傳');
  const info = JSON.parse(raw);
  const bytes = Utilities.base64Decode(String(b.data || ''));
  const off = Math.round(+b.offset || 0);
  if (!bytes.length || off < 0 || off + bytes.length > info.size) throw new Error('上傳資料不正確');
  const res = UrlFetchApp.fetch(info.url, {
    method: 'put',
    contentType: 'application/octet-stream',
    headers: { 'Content-Range': `bytes ${off}-${off + bytes.length - 1}/${info.size}` },
    payload: bytes,
    followRedirects: false,
    muteHttpExceptions: true
  });
  const code = res.getResponseCode();
  if (code === 308) return { next: off + bytes.length };
  if (code === 200 || code === 201) {
    CacheService.getScriptCache().remove('up:' + b.token);
    return { fileId: JSON.parse(res.getContentText()).id };
  }
  throw new Error(`上傳失敗（${code}）：${res.getContentText().slice(0, 200)}`);
}

// ---------- 從雲端硬碟複製：貼檔案或資料夾連結，直接在 Drive 裡複製到待整理資料夾（不用下載再上傳） ----------
// 檔案要讓這個程式的帳號讀得到：共用給它（檢視者即可），或設成「知道連結的人都能查看」。資料夾＝裡面支援的檔案（最多 30 個）

function driveIdFromLink_(s) {
  const t = String(s || '').trim();
  const m = t.match(/\/(?:file\/d|d|folders|presentation\/d|document\/d)\/([\w-]{20,})/) || t.match(/[?&]id=([\w-]{20,})/) || t.match(/^([\w-]{20,})$/);
  return m ? m[1] : '';
}

function driveCopyable_(f) {
  const m = f.getMimeType();
  return UPLOAD_EXT_RE.test(f.getName()) || /^audio\//.test(m) || m === 'application/pdf'
    || m === 'application/vnd.google-apps.presentation' || m === 'application/vnd.google-apps.document';
}

function driveCopy_(b, me) {
  const links = [].concat(b.links || []).map(x => String(x).trim()).filter(Boolean).slice(0, 20);
  if (!links.length) throw new Error('沒有連結');
  const input = DriveApp.getFolderById(secret_('INPUT_FOLDER_ID'));
  const owner = Session.getEffectiveUser().getEmail();
  const out = [];
  links.forEach(link => {
    const id = driveIdFromLink_(link);
    if (!id) throw new Error('看不懂這個連結：' + link.slice(0, 80));
    let list = null;
    try {
      const f = DriveApp.getFileById(id);
      if (f.getMimeType() !== 'application/vnd.google-apps.folder') list = [f];
    } catch (e) {}
    if (!list) {
      try {
        const it = DriveApp.getFolderById(id).getFiles();
        list = [];
        while (it.hasNext() && list.length < 30) {
          const f = it.next();
          if (driveCopyable_(f) && !f.isTrashed()) list.push(f);
        }
      } catch (e) {
        throw new Error(`讀不到這個檔案或資料夾：請把它共用給 ${owner}（檢視者即可），或設成「知道連結的人都能查看」`);
      }
      if (!list.length) throw new Error('資料夾裡沒有可以整理的檔案（錄音、投影片、PDF）');
    }
    list.forEach(f => {
      if (!driveCopyable_(f)) throw new Error('不支援的檔案格式：' + f.getName());
      if (f.getSize() > CONFIG.MAX_FILE_MB * 1024 * 1024) throw new Error(`檔案超過 ${CONFIG.MAX_FILE_MB} MB：${f.getName()}`);
      let c;
      try { c = f.makeCopy(UPLOADING_PREFIX + f.getName(), input); }
      catch (e) { throw new Error(`無法複製「${f.getName()}」：檔案擁有者可能關閉了「檢視者可以下載、複製」。${e.message || ''}`); }
      out.push({ id: c.getId(), name: f.getName(), kind: browseKind_(f) || 'audio' });   // 逐字稿文字檔、Google 文件和錄音走同一條路
    });
  });
  Logger.log(`從雲端硬碟複製（${me.email}）：${out.map(x => x.name).join('、')}`);
  return { files: out };
}

// ---------- 從雲端硬碟選檔案：在科務入口瀏覽資料夾、勾選要整理的檔案（不用貼連結） ----------
// 只開放指令碼屬性 NOTE_BROWSE_ROOTS 列的資料夾（資料夾 ID 或網址，逗號或換行分隔）和它們的子資料夾：
// 這個程式用管理者帳號執行，不能讓大家看到管理者整個雲端硬碟
// 勾選的 PDF 用「捷徑」加入（不複製、不佔空間、原檔不動）；錄音、簡報照「從雲端硬碟複製」的方式複製到待整理

function browseRoots_() {
  return secretOrEmpty_('NOTE_BROWSE_ROOTS').split(/[\s,，]+/).map(x => driveIdFromLink_(x) || x.trim()).filter(Boolean);
}

// 資料夾在開放範圍內：回傳從根資料夾到這裡的路徑 [{ id, name }]；不在範圍回傳 null（往上找最多 12 層）
function browsePath_(folderId) {
  const roots = browseRoots_();
  const path = [];
  let id = folderId;
  for (let n = 0; n < 12 && id; n++) {
    let f;
    try { f = DriveApp.getFolderById(id); } catch (e) { return null; }
    path.unshift({ id: id, name: f.getName() });
    if (roots.indexOf(id) >= 0) return path;
    const it = f.getParents();
    id = it.hasNext() ? it.next().getId() : '';
  }
  return null;
}

function browseKind_(f) {
  const n = f.getName().toLowerCase();
  const m = f.getMimeType();
  if (n.endsWith('.pdf') || m === 'application/pdf') return 'pdf';
  if (/^audio\//.test(m) || /\.(m4a|mp3|wav|aac|ogg|flac|webm|mp4|mov)$/.test(n)) return 'audio';
  if (isPresentationFile_(n, m)) return 'slides';
  return '';
}

function driveBrowse_(b) {
  const roots = browseRoots_();
  if (!roots.length) throw new Error('管理員還沒設定可以瀏覽的資料夾（Apps Script 指令碼屬性 NOTE_BROWSE_ROOTS）');
  if (!b.folder) {
    const folders = [];
    roots.forEach(id => { try { folders.push({ id: id, name: DriveApp.getFolderById(id).getName() }); } catch (e) {} });
    return { path: [], folders: folders, files: [] };
  }
  const path = browsePath_(String(b.folder));
  if (!path) throw new Error('這個資料夾不在開放瀏覽的範圍');
  const folder = DriveApp.getFolderById(String(b.folder));
  const done = {};
  doneIds_().forEach(id => { done[id] = 1; });
  const queued = {};
  try { getSortedCandidateFiles_().forEach(x => { queued[x.file.getId()] = 1; }); } catch (e) {}
  const folders = [];
  const files = [];
  const dit = folder.getFolders();
  while (dit.hasNext() && folders.length < 300) { const d = dit.next(); folders.push({ id: d.getId(), name: d.getName() }); }
  const fit = folder.getFiles();
  while (fit.hasNext() && files.length < 300) {
    const f = fit.next();
    if (f.isTrashed && f.isTrashed()) continue;
    const r = resolveShortcut_(f);
    if (!r) continue;
    if (r.folder) { folders.push({ id: r.folder.getId(), name: f.getName() }); continue; }
    const kind = browseKind_(r.file);
    if (!kind) continue;
    const cid = r.file.getId();
    files.push({ id: f.getId(), name: f.getName(), size: r.file.getSize(), kind: kind, done: !!done[cid], queued: !!queued[cid] });
  }
  const byName = (x, y) => x.name.localeCompare(y.name, 'zh-Hant', { numeric: true });
  folders.sort(byName);
  files.sort(byName);
  return { path: path, folders: folders, files: files };
}

// 勾選的檔案加入待整理：type＝pdf（捷徑）／audio、slides（複製）；回傳的 ID 給 upCommit 送出（和上傳的檔案一樣處理）
function drivePick_(b, me) {
  const type = ['pdf', 'audio', 'slides'].indexOf(b.type) >= 0 ? b.type : 'pdf';
  const ids = [].concat(b.ids || []).map(String).filter(Boolean).slice(0, 30);
  if (!ids.length) throw new Error('沒有選檔案');
  const input = DriveApp.getFolderById(secret_('INPUT_FOLDER_ID'));
  const out = [];
  ids.forEach(id => {
    const f = DriveApp.getFileById(id);
    let ok = false;
    const pit = f.getParents();
    while (pit.hasNext() && !ok) ok = !!browsePath_(pit.next().getId());
    if (!ok) throw new Error('這個檔案不在開放瀏覽的範圍：' + f.getName());
    const r = resolveShortcut_(f);
    if (!r || r.folder) throw new Error('打不開：' + f.getName());
    const kind = browseKind_(r.file);
    if (!kind || (type === 'pdf' && kind !== 'pdf') || (type === 'audio' && kind !== 'audio') || (type === 'slides' && kind === 'audio')) {
      throw new Error(`「${f.getName()}」不是${{ pdf: 'PDF', audio: '錄音檔', slides: '投影片' }[type]}`);
    }
    const name = f.getName();
    if (type === 'pdf') {
      const sc = input.createShortcut(r.file.getId());
      sc.setName(UPLOADING_PREFIX + name);
      out.push({ id: sc.getId(), name: name });
    } else {
      if (r.file.getSize() > CONFIG.MAX_FILE_MB * 1024 * 1024) throw new Error(`檔案超過 ${CONFIG.MAX_FILE_MB} MB：${name}`);
      let c;
      try { c = r.file.makeCopy(UPLOADING_PREFIX + name, input); } catch (e) { throw new Error(`無法複製「${name}」：${e.message || ''}`); }
      out.push({ id: c.getId(), name: name });
    }
  });
  Logger.log(`從雲端硬碟選檔（${me.email}）：${out.map(x => x.name).join('、')}`);
  return { files: out };
}

// ---------- 🔁 重跑（管理員）：在科務入口選已處理過的檔案重新整理，不用自己去雲端硬碟搬檔案 ----------
// 列出：「已處理」資料夾裡的錄音、投影片、PDF（含捷徑），以及經資料夾捷徑做過的（已處理清單）
// 重跑：檔案（或捷徑）搬回待整理／PDF 資料夾、已處理清單裡的拿掉；mode＝redo 時，對應章節分頁已有內容就先備份再整章重做

function recentProcessed_() {
  const out = [];
  const it = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID')).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const name = f.getName();
    if (/^(逐字稿_|圖片索引_|補強分析_|轉檔暫存_)/.test(name)) continue;
    const r = resolveShortcut_(f);
    if (!r || r.folder) continue;
    const kind = browseKind_(r.file);
    if (!kind) continue;
    out.push({ id: f.getId(), name: name.replace(/^\[失敗\]\s*/, ''), kind: kind, at: f.getLastUpdated().getTime(), where: 'processed' });
  }
  doneIds_().forEach(id => {
    try { const f = DriveApp.getFileById(id); out.push({ id: id, name: f.getName(), kind: browseKind_(f) || 'pdf', at: 0, where: 'done' }); } catch (e) {}
  });
  out.sort((a, b) => b.at - a.at || a.name.localeCompare(b.name, 'zh-Hant', { numeric: true }));
  return { files: out.slice(0, 80).map(x => ({ id: x.id, name: x.name, kind: x.kind, where: x.where, at: x.at ? fmtTime_(x.at) : '' })) };
}

function rerunFile_(b, me) {
  const id = String(b.id || '');
  const redo = b.mode === 'redo';
  const sp = PropertiesService.getScriptProperties();
  const meta = { email: me.email, at: Date.now(), title: '', speaker: '', date: '', tags: [], slides: [], redo: redo };
  const done = doneIds_();
  if (done.indexOf(id) >= 0) {
    sp.setProperty(DONE_IDS_KEY, JSON.stringify(done.filter(x => x !== id)));
    sp.setProperty(FORM_META_PREFIX + id, JSON.stringify(meta));
    return { name: DriveApp.getFileById(id).getName(), redo: redo };
  }
  const f = DriveApp.getFileById(id);
  const processed = secret_('PROCESSED_FOLDER_ID');
  const pit = f.getParents();
  if (!(pit.hasNext() && pit.next().getId() === processed)) throw new Error('這個檔案不在「已處理」資料夾：' + f.getName());
  const r = resolveShortcut_(f);
  if (!r || r.folder) throw new Error('打不開：' + f.getName());
  const kind = browseKind_(r.file);
  if (!kind) throw new Error('不支援的檔案：' + f.getName());
  if (/^\[失敗\]\s*/.test(f.getName())) f.setName(f.getName().replace(/^\[失敗\]\s*/, ''));
  let dest = DriveApp.getFolderById(secret_('INPUT_FOLDER_ID'));
  if (kind === 'pdf') {
    const bookFolderId = secretOrEmpty_('BOOK_FOLDER_ID');
    if (bookFolderId) dest = DriveApp.getFolderById(bookFolderId);
    else if (!isBookFileName_(f.getName())) f.setName('[書] ' + f.getName());
  }
  f.moveTo(dest);
  sp.setProperty(FORM_META_PREFIX + f.getId(), JSON.stringify(meta));
  Logger.log(`重跑（${me.email}）：${f.getName()}${redo ? '（整章重做）' : ''}`);
  return { name: f.getName(), redo: redo };
}

// 全部檔案傳完：拿掉「[上傳中]」、記下課程名稱／講者／日期／分類／上傳者，排進處理
function upCommit_(b, me) {
  const f = b.files || {};
  const input = secret_('INPUT_FOLDER_ID');
  const names = [];
  const check = ids => [].concat(ids || []).map(String).filter(id => {
    const file = DriveApp.getFileById(id);
    names.push(file.getName().replace(UPLOADING_PREFIX, ''));
    const inInput = file.getParents().hasNext() && file.getParents().next().getId() === input;
    if (!inInput || file.getName().indexOf(UPLOADING_PREFIX) !== 0) throw new Error('檔案不是剛剛上傳的：' + id);
    file.setName(file.getName().slice(UPLOADING_PREFIX.length));
    return true;
  });
  const audio = check(f.audio);
  const slides = check(f.slides);
  const pdfs = check(f.pdf);
  const m = b.meta || {};
  const meta = {
    email: me.email,
    at: Date.now(),
    title: String(m.title || '').trim().slice(0, 80),
    speaker: String(m.speaker || '').trim().slice(0, 60),
    date: /^\d{4}-\d{2}-\d{2}$/.test(String(m.date || '')) ? String(m.date) : '',
    tags: [].concat(m.tags || []).map(String).filter(x => CONFIG.UROLOGY_CATEGORIES.indexOf(x) >= 0),
    ltype: normType_(m.ltype),
    meeting: String(m.meeting || '').trim().slice(0, 40)
  };
  applyMeetingMeta_(meta, names);
  registerUploads_(meta, audio, slides, pdfs, formBookKind_(b.pdfKind));
  Logger.log(`科務入口上傳（${me.email}）：${meta.title || '(未填名稱)'}，錄音 ${audio.length}、投影片 ${slides.length}、PDF ${pdfs.length}`);
  return { audio: audio.length, slides: slides.length, pdf: pdfs.length };
}

// ---------- 筆記分類（科務入口控制台編輯） ----------
// 編輯畫面要的資料：手動分類、自動偵測到的分類（含有沒有關掉）、偵測範圍
function routesInfo_(rescan) {
  let auto = {};
  try { auto = refreshAutoRoutes_(!!rescan); } catch (e) { auto = { errors: [e.message] }; }
  const saved = loadJson_(PropertiesService.getScriptProperties(), ROUTES_KEY, null);
  const manual = manualRoutes_(saved);
  const off = routeOff_(saved).map(routeNorm_);
  const manualNames = manual.map(r => routeNorm_(r.name));
  return {
    types: manual,
    auto: (auto.types || []).map(a => ({ name: a.name, ids: a.ids, off: off.indexOf(routeNorm_(a.name)) >= 0, dup: manualNames.indexOf(routeNorm_(a.name)) >= 0 })),
    scan: routeScan_(saved),
    scannedAt: auto.at ? fmtTime_(auto.at) : '',
    errors: auto.errors || [],
    targets: notionTargets_().map(t => ({ key: t.key, label: t.label }))
  };
}

// types：[{ key（新的留空）, name, words, links: { 目標 key: Notion 連結或 ID } }]；存檔後馬上檢查每個位置能不能寫
// scan：{ 目標 key: { page: 連結, heading } }；off：不要使用的自動分類名稱（沒傳就保留原本的）
function saveRoutes_(types, scan, off) {
  const sp = PropertiesService.getScriptProperties();
  const prev = loadJson_(sp, ROUTES_KEY, null);
  const list = [].concat(types || []).slice(0, 30);
  const used = {};
  const out = list.map((x, i) => {
    const name = String(x.name || '').trim().slice(0, 40);
    if (!name) throw new Error(`第 ${i + 1} 類沒有名稱`);
    let key = String(x.key || '').replace(/[^\w]/g, '').slice(0, 20);
    if (!key || key === 'other' || used[key]) key = 't' + Date.now().toString(36) + i;
    used[key] = 1;
    const ids = {};
    Object.keys(x.links || {}).forEach(t => {
      const raw = String(x.links[t] || '').trim();
      if (!raw) return;
      const id = notionIdFromLink_(raw);
      if (!id) throw new Error(`「${name}」的 Notion 連結看不懂：${raw.slice(0, 60)}`);
      ids[t] = id;
    });
    return { key: key, name: name, words: String(x.words || '').trim().slice(0, 200), ids: ids };
  });
  let sc = routeScan_(prev);
  if (scan) {
    sc = {};
    Object.keys(scan).forEach(t => {
      const raw = String((scan[t] && scan[t].page) || '').trim();
      if (!raw) return;
      const id = notionIdFromLink_(raw);
      if (!id) throw new Error('自動偵測的上層頁面連結看不懂：' + raw.slice(0, 60));
      sc[t] = { page: id, heading: String(scan[t].heading || '').trim().slice(0, 40) };
    });
  }
  const offList = Array.isArray(off) ? off.map(x => String(x).slice(0, 60)).slice(0, 50) : routeOff_(prev);
  sp.setProperty(ROUTES_KEY, JSON.stringify({ types: out, scan: sc, off: offList, at: Date.now() }));
  Object.keys(ROUTE_CACHE).forEach(k => delete ROUTE_CACHE[k]);
  const info = routesInfo_(true);
  return Object.assign(info, { report: routeReport_() });
}

// ---------- 筆記清單（科務入口「📝 筆記」） ----------
// 來源：課程筆記資料庫＋筆記分類指到的資料庫（各取最新 30 筆）＋處理紀錄（教科書、論文等寫在頁面底下的也看得到）
// 只給標題、日期、講者、分類與 Notion 連結，不讀筆記內容。「我的 workspace」（main）是管理員私人的，只有管理員看得到連結
// q：在 Notion 找標題含這幾個字的（找得到更早的）；不填＝最新的，快取 10 分鐘
function notesList_(me, q) {
  q = String(q || '').trim().slice(0, 60);
  const admin = !!me.admin;
  const key = 'nl:' + (admin ? 1 : 0);
  const cache = CacheService.getScriptCache();
  let base = null;
  if (!q) { try { base = JSON.parse(cache.get(key) || 'null'); } catch (e) {} }
  if (!base) {
    base = notesFromNotion_(admin, q);
    if (!q && !base.errors.length) { try { cache.put(key, JSON.stringify(base), 600); } catch (e) {} }
  }
  const all = notionTargets_();
  const see = k => admin || k !== 'main' || all.length === 1;
  const hist = loadJson_(PropertiesService.getScriptProperties(), HISTORY_KEY, []);
  const m = mergeNotes_(base.items, hist, { email: me.email, admin: admin, see: see, q: q });
  return { items: m.items.slice(0, 120), failed: q ? [] : m.failed.slice(0, 5), errors: admin ? base.errors : [], labels: all.filter(t => see(t.key)).map(t => ({ key: t.key, label: t.label })) };
}

function notesFromNotion_(admin, q) {
  const items = [];
  const errors = [];
  const all = notionTargets_();
  all.forEach(t => {
    if (!admin && t.key === 'main' && all.length > 1) return;
    useTarget_(t);
    const seen = {};
    const read = (dbId, schema, type) => {
      const id = normalizeNotionId_(dbId);
      if (seen[id]) return;
      seen[id] = 1;
      const body = { page_size: 30, sorts: [{ timestamp: 'created_time', direction: 'descending' }] };
      if (q) body.filter = { property: schema.titleProp, title: { contains: q } };
      (notion_('post', `/databases/${dbId}/query`, body).results || []).forEach(p => {
        if (p.archived || p.in_trash) return;
        const pr = p.properties || {};
        const title = extractPropPlainText_(pr[schema.titleProp]);
        if (!title) return;
        const d = schema.dateProp && pr[schema.dateProp] && pr[schema.dateProp].date;
        items.push({ id: normalizeNotionId_(p.id), k: t.key, title: title.slice(0, 120), date: String((d && d.start) || '').slice(0, 10), made: String(p.created_time || '').slice(0, 16),
          speaker: schema.speakerProp ? extractPropPlainText_(pr[schema.speakerProp.name]).slice(0, 40) : '', tags: schema.tagsProp ? extractPropPlainText_(pr[schema.tagsProp.name]) : '', type: type, url: p.url || '' });
      });
    };
    try {
      const db = resolveNotionDatabase_();
      read(db.id, resolveDatabaseSchema_(db.properties || {}), '');
    } catch (e) { errors.push(`「${t.label}」課程筆記資料庫：${e.message}`); }
    routeTypes_().forEach(r => {
      if (!routeId_(t, r.key)) return;
      try {
        const x = routeFor_({ t: t }, { lt: r.key });
        if (x && x.type === 'db') read(x.dbId, x.schema, r.name);
      } catch (e) { errors.push(`「${t.label}」${r.name}：${e.message}`); }
    });
  });
  if (all[0]) useTarget_(all[0]);
  return { items: items, errors: errors };
}

// ---------- 處理狀態、控制台 ----------

// 進度條用的百分比：前置步驟給固定值，整理筆記依做完的段數
function jobPct_(job) {
  const base = { prepare: 5, transcribe: 15, screen: 23, sessions: 30, outline: 25, dest: 33, finish: 97 }[job.stage];
  if (base) return base;
  const ss = job.sessions || [];
  const all = ss.reduce((n, s) => n + (s.tasks || []).length, 0);
  const done = ss.reduce((n, s) => n + Math.min(s.next || 0, (s.tasks || []).length), 0);
  return Math.round(35 + 60 * (all ? done / all : 0));
}

function statusObj_(admin, email) {
  const sp = PropertiesService.getScriptProperties();
  const job = loadJson_(sp, JOB_KEY, null);
  const br = loadJson_(sp, BREAKER_KEY, {});
  const ms = loadJson_(sp, MODEL_STATE_KEY, {});
  const out = { paused: !!br.paused, pausedAt: br.pausedAt || '', until: br.until && br.until > Date.now() ? fmtTime_(br.until) : '', current: null, queue: [], models: [] };
  if (br.paused && admin) out.lastError = String(br.lastError || '').slice(0, 300);
  if (job) {
    const s = job.sessions && job.sessions[job.cur];
    const STAGE = { prepare: '上傳到 Gemini', transcribe: '轉逐字稿', screen: '看影片畫面的投影片', sessions: '拆解場次', outline: '結構導覽', dest: '決定寫入位置', notes: '整理筆記', finish: '收尾' };
    const haiWait = !!(job.hai && !job.hai.off && job.hai.wait);
    out.current = {
      name: job.fileName,
      stage: haiWait ? '等院內 AI（院內電腦打開院內 AI 網頁，點書籤「🤖 院內 AI」→「📚 筆記」）' : STAGE[job.stage] || job.stage,
      hai: haiWait,
      progress: s ? `場次 ${job.cur + 1}/${job.sessions.length}，第 ${s.next}/${s.tasks.length} 段` : '',
      fails: job.fails || 0,
      pct: jobPct_(job),
      mine: !!(email && job.meta && job.meta.email === email)
    };
  }
  try { out.queue = getSortedCandidateFiles_().slice(0, 30).map(x => ({ name: x.name, date: x.classDate, mine: !!(email && x.meta && x.meta.email === email) })); } catch (e) {}
  if (admin) out.models = Object.keys(ms).filter(m => ms[m] > Date.now()).map(m => `${m}（${fmtTime_(ms[m])}）`);
  out.lastUpdate = sp.getProperty('notesLastUpdate') || '';
  out.engine = bookEngine_();
  return out;
}

function executeAction_(action, p) {
  if (action === 'process_now') { processFilesToNotes(); return '已執行一次處理（一次最多約 3 分鐘，沒做完的會由排程接續）。'; }
  if (action === 'reconcile_latest') { reconcileLatestDateNotes(); return '已統整最近一個上課日期的筆記。'; }
  if (action === 'reconcile_date') {
    const d = String(p.date || '');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) throw new Error('日期格式不對');
    withLock_(() => reconcileNotesByDate(d, true));
    return `已統整 ${d} 的筆記。`;
  }
  if (action === 'reconcile_all_recent') { reconcileAllRecentDates(); return '已統整最近 14 個上課日期。'; }
  if (action === 'reset_pause') { resetErrorPause(); return '已解除自動暫停。'; }
  if (action === 'update_now') return notesUpdateNow();
  // 以前要進 Apps Script 編輯器手動執行的三個工具（控制台按鈕，只有管理員）
  if (action === 'reset_models') { resetModelState(); return '已清除模型額度紀錄：下次處理會重新試每個模型（被記成用完或找不到的也會再試一次）。'; }
  if (action === 'clear_job') { withLock_(() => clearJobAndResume()); return '已解除暫停並清除卡住的進度：那個檔案還在待整理資料夾，下次排程會從頭做。'; }
  if (action === 'check_setup') return setupReport_();
  if (action === 'hai_on' || action === 'hai_off') {
    PropertiesService.getScriptProperties().setProperty('BOOK_ENGINE', action === 'hai_on' ? 'hai' : 'gemini');
    return action === 'hai_on'
      ? '已切換成院內 AI 模式：之後開始的教科書、論文、指引，逐段整理會等院內電腦的書籤「🤖 院內 AI」→「📚 筆記」來做（Gemini 只做結構導覽、核心重點、考點卡）。已經在做的那一份照原本的方式做完。'
      : '已切換回 Gemini：之後開始的 PDF 全部用 Gemini。正在等院內 AI 的那一份照舊等（超過 BOOK_HAI_FALLBACK_HOURS 小時會自動改用 Gemini）。';
  }
  if (action === 'hai_code' || action === 'hai_code_reset') {
    return '院內 AI 連線碼（貼到院內 AI 網頁書籤「🤖 院內 AI」→「📚 筆記」，只要貼一次；外流的話按「換一組連線碼」）：\n' + haiNotesCode_(action === 'hai_code_reset');
  }
  if (action === 'check_notion') {
    const lines = notionTargets_().map(t => {
      useTarget_(t);
      try { const db = resolveNotionDatabase_(); return `✓ 「${t.label}」課程筆記資料庫：${(db.title || []).map(x => x.plain_text).join('') || db.id}`; }
      catch (e) { return `✗ 「${t.label}」課程筆記資料庫：${e.message}`; }
    });
    return lines.concat(routeReport_()).join('\n');
  }
  throw new Error('未知的指令：' + action);
}

// 控制台「🩺 檢查設定與授權」：checkSetup 原本只寫進執行紀錄，這裡收集起來回傳文字，再附上授權診斷
function setupReport_() {
  Logger.clear();
  try { checkSetup(); } catch (e) { Logger.log('✗ 檢查到一半出錯：' + ((e && e.message) || e)); }
  let auth = '';
  try { auth = nuAuthHint_(); } catch (e) { auth = '【授權診斷】無法檢查：' + ((e && e.message) || e); }
  return logLines_(Logger.getLog()).concat(['', auth]).join('\n');
}
// Logger.getLog() 每行前面有時間與等級（例如「[25-12-17 21:00:00:000 CST] 」或「INFO: 」），拿掉只留內容
function logLines_(log) {
  return String(log || '').split('\n').map(l => l.replace(/^\[[^\]]*\]\s*/, '').replace(/^(INFO|WARNING|SEVERE|DEBUG|ERROR):\s*/, '')).filter(l => l.trim());
}

// ================= Google 表單上傳 =================
// 表單題目（名稱要和 CONFIG.FORM_FIELDS 一致）：課程名稱、講者、上課日期（日期題）、分類（核取方塊）、錄音檔（檔案上傳）、投影片（選填）（檔案上傳）
// 表單設定要「收集電子郵件地址」，完成後才能寄通知給上傳者。

/** 只要執行一次：把表單的「提交時」觸發器接到 onNoteFormSubmit（指令碼屬性 FORM_ID＝錄音表單、PDF_FORM_ID＝PDF 表單，有填的才接） */
function setupFormTrigger() {
  const ids = ['FORM_ID', 'PDF_FORM_ID'].map(k => [k, secretOrEmpty_(k)]).filter(x => x[1]);
  if (!ids.length) throw new Error('指令碼屬性缺少 FORM_ID 或 PDF_FORM_ID');
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'onNoteFormSubmit').forEach(t => ScriptApp.deleteTrigger(t));
  ids.forEach(([k, id]) => {
    ScriptApp.newTrigger('onNoteFormSubmit').forForm(FormApp.openById(id)).onFormSubmit().create();
    Logger.log(`已建立表單觸發器：${k}`);
  });
}

// 表單的「文件類型」選項 → textbook／paper／guideline（自動判斷回傳 ''）
function formBookKind_(v) {
  const s = String(v || '');
  if (/教科書|課本|textbook/i.test(s)) return 'textbook';
  if (/論文|文獻|paper/i.test(s)) return 'paper';
  if (/指引|指南|guideline/i.test(s)) return 'guideline';
  if (/投影片|簡報|slides?|ppt/i.test(s)) return 'slides';
  return '';
}

function onNoteFormSubmit(e) {
  const F = CONFIG.FORM_FIELDS;
  const r = e && e.response;
  if (!r) return;
  const meta = { email: r.getRespondentEmail() || '', at: Date.now(), title: '', speaker: '', date: '', tags: [] };
  let audio = [];
  let slides = [];
  let pdfs = [];
  let bookKind = '';
  r.getItemResponses().forEach(ir => {
    const title = ir.getItem().getTitle().trim();
    const v = ir.getResponse();
    if (title === F.title) meta.title = String(v || '').trim().slice(0, 80);
    else if (title === F.speaker) meta.speaker = String(v || '').trim().slice(0, 60);
    else if (title === F.date) meta.date = /^\d{4}-\d{2}-\d{2}$/.test(String(v)) ? String(v) : '';
    else if (F.ltype && title === F.ltype) meta.ltype = normType_(String(v || '').trim()) || detectType_(v);
    else if (title === F.tags) meta.tags = (Array.isArray(v) ? v : String(v || '').split(/[,，、]/)).map(x => String(x).trim()).filter(x => CONFIG.UROLOGY_CATEGORIES.indexOf(x) >= 0);
    else if (title === F.audio) audio = [].concat(v || []);
    else if (title === F.slides) slides = [].concat(v || []);
    else if (title === F.pdf) pdfs = [].concat(v || []);
    else if (title === F.pdfKind) bookKind = formBookKind_(v);
    else if (F.meeting && title === F.meeting) meta.meeting = String(v || '').trim().slice(0, 40);
  });
  const names = [];
  audio.concat(slides, pdfs).forEach(id => { try { names.push(DriveApp.getFileById(id).getName()); } catch (x) {} });
  applyMeetingMeta_(meta, names);
  registerUploads_(meta, audio, slides, pdfs, bookKind);
  Logger.log(`表單上傳：${meta.title || '(未填名稱)'}，錄音 ${audio.length}、投影片 ${slides.length}`);
}

// 表單與科務入口上傳共用：檔案搬到對的資料夾，記下表單資料（FM_檔案ID），排進處理
function registerUploads_(meta, audio, slides, pdfs, bookKind) {
  // PDF 筆記：搬到 PDF 資料夾（沒設就放待整理資料夾、檔名加 [書]／[paper]／[指引] 標記）
  if (pdfs.length) {
    const bookFolderId = secretOrEmpty_('BOOK_FOLDER_ID');
    const dest = DriveApp.getFolderById(bookFolderId || secret_('INPUT_FOLDER_ID'));
    const mark = { textbook: '[書] ', paper: '[paper] ', guideline: '[指引] ', slides: '[投影片] ' }[bookKind] || '[書] ';
    pdfs.forEach(id => {
      try {
        const f = DriveApp.getFileById(id);
        if (!bookFolderId && !isBookFileName_(f.getName())) f.setName(mark + f.getName());
        f.moveTo(dest);
        PropertiesService.getScriptProperties().setProperty(FORM_META_PREFIX + id, JSON.stringify(Object.assign({}, meta, { bookKind: bookKind, slides: [] })));
      } catch (err) {
        Logger.log('PDF 搬移失敗：' + err);
      }
    });
    Logger.log(`表單上傳 PDF ${pdfs.length} 份（${bookKind || '自動判斷類型'}）`);
  }
  const input = DriveApp.getFolderById(secret_('INPUT_FOLDER_ID'));
  const sp = PropertiesService.getScriptProperties();
  slides.forEach(id => {
    try {
      DriveApp.getFileById(id).moveTo(input);
      // 只有投影片、沒有錄音：投影片自己整理成課程筆記（表單填的名稱、講者、日期照用）
      if (!audio.length) sp.setProperty(FORM_META_PREFIX + id, JSON.stringify(Object.assign({}, meta, { bookKind: 'slides', slides: [] })));
    } catch (err) {
      Logger.log('投影片搬移失敗：' + err);
    }
  });
  audio.forEach(id => {
    try {
      DriveApp.getFileById(id).moveTo(input);
      sp.setProperty(FORM_META_PREFIX + id, JSON.stringify(Object.assign({}, meta, { slides: slides })));
    } catch (err) {
      Logger.log('錄音搬移失敗：' + err);
    }
  });
}

// ================= Notion OAuth（沒辦法在科內 workspace 建 API token 時用） =================
// 1. 在「自己的」Notion workspace 建 OAuth connection，Installable in 選 Any workspace，
//    Redirect URI 填這個網頁應用程式的 /exec 網址（執行 notionAuthorizeUrl 會印出來）。
// 2. 指令碼屬性填 NOTION_CLIENT_ID、NOTION_CLIENT_SECRET，以及要寫入的資料庫 NOTION_DEPT_DATABASE_ID。
// 3. 執行 notionAuthorizeUrl，打開印出的網址 → 選科內 workspace → 只勾「課程筆記」資料庫 → 允許。
//    回到這個網頁後，token 會自動存成 NOTION_DEPT_TOKEN（CONFIG.NOTION_TARGETS 標 oauth 的目標；有 refresh token 也會存，過期自動更新）。

function oauthTarget_() {
  const t = (CONFIG.NOTION_TARGETS || []).find(x => x.oauth);
  if (!t) throw new Error('CONFIG.NOTION_TARGETS 沒有標 oauth: true 的目標');
  return t;
}

/** 印出 Notion 授權網址（授權結果存到 CONFIG.NOTION_TARGETS 裡標 oauth 的目標） */
function notionAuthorizeUrl() {
  const url = notionAuthorizeUrl_();
  Logger.log(`授權後 token 會存到「${oauthTarget_().label}」（${oauthTarget_().prefix}_TOKEN）；資料庫 ID 請填 ${oauthTarget_().prefix}_DATABASE_ID。`);
  Logger.log('Redirect URI（填到 Notion connection 設定）：' + notionRedirectUri_());
  Logger.log('用瀏覽器打開這個網址完成授權：' + url);
  return url;
}

function notionRedirectUri_() {
  const u = secretOrEmpty_('NOTION_REDIRECT_URI') || ScriptApp.getService().getUrl() || '';
  if (!u) throw new Error('請先部署成網頁應用程式（只有我自己），或在指令碼屬性填 NOTION_REDIRECT_URI');
  return u;
}

function notionAuthorizeUrl_() {
  const state = Utilities.getUuid();
  PropertiesService.getScriptProperties().setProperty('NOTION_OAUTH_STATE', state);
  return 'https://api.notion.com/v1/oauth/authorize?owner=user&response_type=code'
    + '&client_id=' + encodeURIComponent(secret_('NOTION_CLIENT_ID'))
    + '&redirect_uri=' + encodeURIComponent(notionRedirectUri_())
    + '&state=' + encodeURIComponent(state);
}

function notionOAuthCallback_(p) {
  if (p.error) throw new Error(p.error);
  const sp = PropertiesService.getScriptProperties();
  if (!p.state || p.state !== sp.getProperty('NOTION_OAUTH_STATE')) throw new Error('state 不符，請重新執行 notionAuthorizeUrl');
  sp.deleteProperty('NOTION_OAUTH_STATE');
  const t = oauthTarget_();
  const j = notionTokenRequest_({ grant_type: 'authorization_code', code: p.code, redirect_uri: notionRedirectUri_() }, t.prefix);
  return `已連結 Notion workspace「${j.workspace_name || ''}」，存成「${t.label}」。請確認授權時有勾選課程筆記資料庫、指令碼屬性已填 ${t.prefix}_DATABASE_ID，再執行 checkSetup。`;
}

// 換 token／更新 token，結果存進指令碼屬性
function notionTokenRequest_(body, prefix) {
  const basic = Utilities.base64Encode(secret_('NOTION_CLIENT_ID') + ':' + secret_('NOTION_CLIENT_SECRET'));
  const res = UrlFetchApp.fetch('https://api.notion.com/v1/oauth/token', {
    method: 'post',
    contentType: 'application/json',
    headers: { Authorization: 'Basic ' + basic, 'Notion-Version': '2022-06-28' },
    payload: JSON.stringify(body),
    muteHttpExceptions: true
  });
  const j = JSON.parse(res.getContentText() || '{}');
  if (res.getResponseCode() !== 200 || !j.access_token) throw new Error(`${res.getResponseCode()} ${res.getContentText().slice(0, 300)}`);
  const sp = PropertiesService.getScriptProperties();
  sp.setProperty(prefix + '_TOKEN', j.access_token);
  if (j.refresh_token) sp.setProperty(prefix + '_REFRESH_TOKEN', j.refresh_token);
  return j;
}

// notion_ 遇到 401 時呼叫：有 refresh token 就換新 token，成功回 true
function refreshNotionToken_() {
  if (!NT.oauth) return false;   // 用 integration secret 的目標不自動換 token，避免蓋掉手動填的 secret
  const rt = secretOrEmpty_(NT.prefix + '_REFRESH_TOKEN');
  if (!rt || !secretOrEmpty_('NOTION_CLIENT_ID')) return false;
  try {
    notionTokenRequest_({ grant_type: 'refresh_token', refresh_token: rt }, NT.prefix);
    Logger.log('Notion token 已自動更新。');
    return true;
  } catch (e) {
    Logger.log('Notion token 更新失敗：' + e);
    return false;
  }
}

// ================= 研究論文頁（research.html）：IRB／論文教學從科內 Notion 同步 =================
// 根頁面：指令碼屬性 RESEARCH_DOC_ID（Notion 頁面連結或 ID），沒設就用下面的預設（Tim 2026-12-17 給的科內 Notion 教學頁）。
// 只讀根頁面和它底下的子頁面（往上找 parent 確認），其他頁面一律拒絕。讀到的內容轉成簡化 JSON（notionToDoc_，Lib.gs），快取 30 分鐘。
// 要讓 Notion 連線（integration／OAuth）讀得到：在 Notion 打開那一頁 → ⋯ → 連線（Connections）→ 加入這個程式用的連線。
const RESEARCH_DOC_ROOT = '208297bd59bd801fa470f96a86fc1da3';
const RESEARCH_DOC_TTL = 1800;
const RESEARCH_MAX_BLOCKS = 800, RESEARCH_MAX_CALLS = 80;

function researchRoot_() {
  const v = secretOrEmpty_('RESEARCH_DOC_ID');
  return normalizeNotionId_((v && notionIdFromLink_(v)) || v || RESEARCH_DOC_ROOT);
}
// 讀得到 Notion 的目標：科內 workspace 優先
function researchTargets_() {
  const L = (CONFIG.NOTION_TARGETS || []).filter(t => secretOrEmpty_(t.prefix + '_TOKEN'));
  return L.filter(t => t.key === 'dept').concat(L.filter(t => t.key !== 'dept'));
}
function researchCacheGet_(key) {
  const C = CacheService.getScriptCache(), head = C.get(key);
  if (!head) return null;
  const n = +head;
  if (!(n > 0)) return null;
  const keys = []; for (let i = 0; i < n; i++) keys.push(key + ':' + i);
  const all = C.getAll(keys);
  let s = '';
  for (let i = 0; i < n; i++) { const p = all[key + ':' + i]; if (p == null) return null; s += p; }
  try { return JSON.parse(s); } catch (e) { return null; }
}
function researchCachePut_(key, obj) {
  const s = JSON.stringify(obj), C = CacheService.getScriptCache(), o = {}, size = 90000;
  const n = Math.ceil(s.length / size);
  if (n > 20) return;   // 太大就不快取
  for (let i = 0; i < n; i++) o[key + ':' + i] = s.slice(i * size, (i + 1) * size);
  o[key] = String(n);
  try { C.putAll(o, RESEARCH_DOC_TTL); } catch (e) {}
}
// 這一頁是不是在根頁面底下（往上最多找 8 層）
function researchUnder_(page, root) {
  let p = page && page.parent;
  for (let i = 0; i < 8 && p; i++) {
    if (p.type === 'page_id') {
      const id = normalizeNotionId_(p.page_id);
      if (id === root) return true;
      p = notion_('get', '/pages/' + id).parent;
    } else if (p.type === 'block_id') p = notion_('get', '/blocks/' + p.block_id).parent;
    else if (p.type === 'database_id') p = notion_('get', '/databases/' + p.database_id).parent;
    else return false;
  }
  return false;
}
function researchBlocks_(id, depth, cnt) {
  const out = [];
  let cursor = '';
  do {
    if (cnt.calls++ >= RESEARCH_MAX_CALLS) { cnt.cut = 1; break; }
    const j = notion_('get', `/blocks/${id}/children?page_size=100${cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''}`);
    (j.results || []).forEach(b => out.push(b));
    cnt.n += (j.results || []).length;
    cursor = j.has_more ? j.next_cursor : '';
  } while (cursor && cnt.n < RESEARCH_MAX_BLOCKS);
  if (cursor) cnt.cut = 1;
  out.forEach(b => {
    if (b.has_children && b.type !== 'child_page' && b.type !== 'child_database' && depth < 3 && cnt.n < RESEARCH_MAX_BLOCKS) b._kids = researchBlocks_(b.id, depth + 1, cnt);
  });
  return out;
}
function researchTitle_(page) {
  const props = (page && page.properties) || {};
  for (const k in props) if (props[k] && props[k].type === 'title') return (props[k].title || []).map(x => x.plain_text || '').join('');
  return '';
}
function researchDoc_(b, me) {
  const root = researchRoot_();
  const id = b.id ? normalizeNotionId_(notionIdFromLink_(String(b.id)) || b.id) : root;
  if (!/^[0-9a-f]{32}$/.test(id)) throw new Error('Notion 頁面 ID 不對');
  const key = 'rdoc:' + id;
  if (!(b.fresh && me.admin)) { const hit = researchCacheGet_(key); if (hit) return hit; }
  const T = researchTargets_();
  if (!T.length) throw new Error('筆記程式還沒設定 Notion 連線');
  let last = null;
  for (const t of T) {
    useTarget_(t);
    try {
      const page = notion_('get', '/pages/' + id);
      if (id !== root && !researchUnder_(page, root)) throw Object.assign(new Error('這一頁不在研究教學底下'), { stop: 1 });
      const cnt = { n: 0, calls: 0 };
      const blocks = researchBlocks_(id, 0, cnt);
      const out = { id: id, root: root, title: researchTitle_(page) || '研究教學', url: page.url || '', edited: page.last_edited_time || '',
        icon: (page.icon && page.icon.emoji) || '', parent: normalizeNotionId_((page.parent && page.parent.page_id) || ''),
        blocks: notionToDoc_(blocks), cut: !!cnt.cut, at: new Date().toISOString() };
      researchCachePut_(key, out);
      return out;
    } catch (e) {
      if (e.stop) throw e;
      last = e;
    }
  }
  if (last && (last.code === 404 || last.code === 403 || last.code === 401)) throw new Error('Notion 連線讀不到這一頁：請在 Notion 打開教學頁 → ⋯ → 連線，加入筆記程式用的連線');
  throw last || new Error('讀不到 Notion');
}
