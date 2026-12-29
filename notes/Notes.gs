// ================= 錄音筆記：主流程 =================
// 排程（每 10 分鐘）執行 processFilesToNotes。一次最多跑約 3 分鐘，進度存在指令碼屬性，下次接著做。
// 階段：prepare（上傳到 Gemini／讀文字）→ transcribe（逐字稿，存到 Drive）→ sessions（場次與 Task）→ notes（逐 Task 寫入 Notion）→ finish
// 教科書／論文／指引 PDF（job.mode = 'book'，見 Book.gs）：prepare → outline（結構導覽）→ dest（寫到哪一頁）→ notes → finish

const JOB_KEY = 'NOTE_JOB_V3';
const BREAKER_KEY = 'NOTE_BREAKER_V3';
const MODEL_STATE_KEY = 'NOTE_MODEL_STATE_V1';
const PENDING_RECONCILE_KEY = 'PENDING_RECONCILE_DATES_V1';
const RECONCILE_SIG_KEY = 'RECONCILED_DAY_SIGNATURES_V1';
const FORM_META_PREFIX = 'FM_';
const MAX_RUN_MS = 180000;        // 超過就不再開始新的步驟
const HEAVY_START_MS = 90000;     // 逐字稿這種長呼叫，只在一次執行的前 90 秒開始
const GEMINI_FILE_TTL_MS = 46 * 3600e3;
const SCREEN_MAX_TRIES = 3;       // 看影片畫面連續失敗幾次就跳過
const VIDEO_MAX_WAITS = 12;       // Gemini 處理影片最多等幾次排程（每次 10 分鐘）
const SCREEN_MAX_CHARS = 12000;   // 一個 Task 最多附多少字的畫面投影片
const GEM = 'https://generativelanguage.googleapis.com/v1beta';
const NOTION = 'https://api.notion.com/v1';

let RUN_START = Date.now();
const elapsed_ = () => Date.now() - RUN_START;

// ================= Notion 目標（同時寫入多個 workspace） =================
// notion_() 用「目前目標」的 token；切換目標用 useTarget_()

let NT = { key: 'main', prefix: 'NOTION', label: 'Notion' };

function useTarget_(t) {
  NT = t;
  return t;
}

function notionTargets_() {
  return (CONFIG.NOTION_TARGETS || [{ key: 'main', prefix: 'NOTION', label: 'Notion' }])
    .filter(t => secretOrEmpty_(t.prefix + '_TOKEN') && (secretOrEmpty_(t.prefix + '_DATABASE_ID') || hasPdfPages_(t)));
}

// 只設了 PDF 筆記的上層頁面、沒有課程筆記資料庫的目標：只寫 PDF 筆記
function hasPdfPages_(t) {
  return ['TEXTBOOK', 'PAPER', 'GUIDELINE', 'PDF'].some(K => secretOrEmpty_(`${t.prefix}_${K}_PAGE_ID`));
}

// 錄音筆記與當日統整只用有資料庫的目標
function lectureCtxs_(ctxs) {
  const out = ctxs.filter(c => c.dbId);
  if (!out.length) throw systemError_('錄音筆記需要課程筆記資料庫（NOTION_DATABASE_ID）');
  return out;
}

// 讀每個目標的資料庫與欄位：主要目標失敗就丟錯；其他目標失敗只通知並略過這次
function openTargets_() {
  const list = notionTargets_();
  if (!list.length) throw systemError_('指令碼屬性缺少 Notion 設定（NOTION_TOKEN＋NOTION_DATABASE_ID）');
  const out = [];
  list.forEach((t, i) => {
    useTarget_(t);
    try {
      if (!secretOrEmpty_(t.prefix + '_DATABASE_ID')) { out.push({ t: t, dbId: null, schema: null }); return; }
      const db = resolveNotionDatabase_();
      out.push({ t: t, dbId: db.id, schema: resolveDatabaseSchema_(db.properties || {}) });
    } catch (e) {
      if (i === 0) throw e;
      targetAlert_(t, e);
    }
  });
  useTarget_(out[0].t);
  return out;
}

// 副目標出錯：記錄，一天最多寄一封信
function targetAlert_(t, e) {
  Logger.log(`⚠️ ${t.label} 寫入失敗，這次略過：${e}`);
  const sp = PropertiesService.getScriptProperties();
  const k = 'NOTE_TARGET_ALERT_' + t.key;
  const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
  if (sp.getProperty(k) === day) return;
  sp.setProperty(k, day);
  sendAlert_(`【課程筆記】${t.label} 無法寫入`, [`寫入「${t.label}」的 Notion 失敗，主要目標照常寫入。`, '', String(e).slice(0, 800), '',
    'OAuth 授權的目標：到控制台按「🔗 連結 Notion」重新授權；API token：確認資料庫的 Connections 還有這個 integration。'].join('\n'));
}

// ================= 手動工具（在 Apps Script 上方選單選函式 → 執行） =================

/** 排除問題後執行：解除自動暫停 */
function resetErrorPause() {
  PropertiesService.getScriptProperties().deleteProperty(BREAKER_KEY);
  Logger.log('已解除自動暫停，下次排程恢復。');
}

/** 某個檔案一直卡住時執行：解除暫停並放棄目前進度（檔案留在待整理，下次重頭做） */
function clearJobAndResume() {
  const sp = PropertiesService.getScriptProperties();
  const job = loadJson_(sp, JOB_KEY, null);
  if (job) { deleteGeminiFiles_(job); haiCleanup_(job); }
  sp.deleteProperty(BREAKER_KEY);
  sp.deleteProperty(JOB_KEY);
  Logger.log('已解除暫停並清除未完成進度。');
}

/** 模型被記成「今天用完」但你確定已經可以用時執行 */
function resetModelState() {
  PropertiesService.getScriptProperties().deleteProperty(MODEL_STATE_KEY);
  CacheService.getScriptCache().remove('NOTE_MODELS_V1');
  Logger.log('已清除模型額度紀錄。');
}

/** 建立每 10 分鐘的排程（只要執行一次） */
function setupTimeTrigger() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'processFilesToNotes').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('processFilesToNotes').timeBased().everyMinutes(10).create();
  Logger.log('已建立每 10 分鐘執行 processFilesToNotes 的排程。');
}

/** 檢查設定：指令碼屬性、Drive 資料夾、Notion 資料庫、Gemini 模型 */
function checkSetup() {
  ['GEMINI_API_KEY', 'INPUT_FOLDER_ID', 'PROCESSED_FOLDER_ID'].forEach(k => {
    Logger.log(`${secretOrEmpty_(k) ? '✓' : '✗ 缺少'} ${k}`);
  });
  (CONFIG.NOTION_TARGETS || []).forEach(t => {
    const ok = secretOrEmpty_(t.prefix + '_TOKEN') && secretOrEmpty_(t.prefix + '_DATABASE_ID');
    Logger.log(`${ok ? '✓' : '－ 未設定'} Notion 目標「${t.label}」（${t.prefix}_TOKEN、${t.prefix}_DATABASE_ID）`);
  });
  Logger.log('待整理資料夾：' + DriveApp.getFolderById(secret_('INPUT_FOLDER_ID')).getName());
  Logger.log('已處理資料夾：' + DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID')).getName());
  const bookFolder = secretOrEmpty_('BOOK_FOLDER_ID');
  Logger.log(bookFolder ? '教科書資料夾：' + DriveApp.getFolderById(bookFolder).getName() : '－ 未設定 BOOK_FOLDER_ID（教科書 PDF 也可以放待整理資料夾，檔名開頭加 [書]）');
  notionTargets_().forEach(t => {
    useTarget_(t);
    try {
      if (!secretOrEmpty_(t.prefix + '_DATABASE_ID')) throw new Error(`沒有設 ${t.prefix}_DATABASE_ID：這個目標只寫 PDF 筆記`);
      const db = resolveNotionDatabase_();
      Logger.log(`✓ Notion「${t.label}」資料庫：` + ((db.title || []).map(x => x.plain_text).join('') || db.id));
      const sc = resolveDatabaseSchema_(db.properties || {});
      Logger.log('  欄位對應：' + JSON.stringify(sc));
      const miss = [!sc.dateProp && '日期（Date 類型：同日統整、依日期找頁面要用）', !sc.speakerProp && '講者（多選、單選或文字）', !sc.tagsProp && '分類（多選）'].filter(Boolean);
      if (miss.length) Logger.log(`  ⚠️ 「${t.label}」資料庫缺少欄位：${miss.join('、')}。筆記照常寫入，但這些資訊不會填；建議在資料庫新增。`);
    } catch (e) {
      Logger.log(`${/只寫 PDF/.test(e.message) ? '－' : '✗'} Notion「${t.label}」：${e.message}`);
      if (!/只寫 PDF/.test(e.message)) diagnoseNotion_(t);
    }
    ['TEXTBOOK', 'PAPER', 'GUIDELINE'].forEach(K => {
      const label = { TEXTBOOK: '教科書', PAPER: '論文', GUIDELINE: '指引' }[K];
      const pageId = secretOrEmpty_(`${t.prefix}_${K}_PAGE_ID`) || secretOrEmpty_(`${t.prefix}_PDF_PAGE_ID`);
      const dbId = secretOrEmpty_(`${t.prefix}_${K}_DATABASE_ID`) || secretOrEmpty_(`${t.prefix}_BOOK_DATABASE_ID`);
      try {
        if (pageId) {
          const p = notion_('get', `/pages/${pageId}`);
          const tk = Object.keys(p.properties || {}).find(k => p.properties[k].type === 'title');
          const kids = listChildPages_(pageId);
          Logger.log(`✓ ${label}：寫到頁面「${tk ? extractPropPlainText_(p.properties[tk]) : pageId}」底下（現有分頁 ${kids.pages.length} 個）`);
        } else if (dbId) {
          const db = resolveNotionDatabase_(dbId, `${t.prefix}_${K}_DATABASE_ID`);
          Logger.log(`✓ ${label}：寫到資料庫「${(db.title || []).map(x => x.plain_text).join('') || db.id}」`);
        } else {
          Logger.log(`  － ${label}：寫進課程筆記資料庫（不填日期）；可設 ${t.prefix}_${K}_PAGE_ID（上層頁面）或 ${t.prefix}_${K}_DATABASE_ID`);
        }
      } catch (e) {
        Logger.log(`✗ ${label}（${t.label}）：${e.message}。頁面要在「⋯ → Connections」加入這個 connection（OAuth 要重新授權並勾選）。`);
      }
    });
  });
  // 依課程類型分到子頁面
  routeReport_().forEach(l => Logger.log(l));
  Logger.log('模型（品質）：' + candidateModels_('quality').join(', '));
  Logger.log('模型（大量）：' + candidateModels_('bulk').join(', '));
}

// 找不到資料庫時：判斷填的 ID 是不是頁面，並列出這個 token 看得到的資料庫
function diagnoseNotion_(t) {
  const id = secretOrEmpty_(t.prefix + '_DATABASE_ID');
  try {
    const p = notion_('get', `/pages/${id}`);
    Logger.log(`  → ${t.prefix}_DATABASE_ID 是一個「頁面」不是資料庫（${p.url || id}）。請打開頁面裡的資料庫（⋯ → 以整頁開啟／Open as full page），用網址中「?v=」前面那 32 碼。`);
  } catch (e) {
    if (e.code === 401) { Logger.log('  → token 無效或已撤銷，請重新授權。'); return; }
  }
  try {
    const j = notion_('post', '/search', { filter: { property: 'object', value: 'database' }, page_size: 50 });
    const list = (j.results || []).map(d => `    ・${(d.title || []).map(x => x.plain_text).join('') || '（未命名）'}：${d.id.replace(/-/g, '')}`);
    if (list.length) Logger.log(`  → 這個 connection 看得到的資料庫（把正確的 ID 填到 ${t.prefix}_DATABASE_ID）：\n` + list.join('\n'));
    else Logger.log('  → 這個 connection 一個資料庫都看不到：授權時沒有勾選資料庫。請重新「連結 Notion」，在選頁面那一步勾選課程筆記資料庫（或它所在的上層頁面），或在資料庫「⋯ → Connections」加入。注意「連結的資料庫（linked view）」不算，要勾原始資料庫。');
  } catch (e) {
    Logger.log('  → 無法列出資料庫：' + e.message);
  }
}

// ================= 主流程 =================

function processFilesToNotes() {
  RUN_START = Date.now();
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(3000)) {
    Logger.log('上一次執行還沒結束，這次略過。');
    return;
  }
  const sp = PropertiesService.getScriptProperties();
  try { tidyProcessed_(sp); } catch (e) { Logger.log('清理已處理資料夾失敗：' + e); }
  let label = '系統初始化';
  try {
    const br = loadJson_(sp, BREAKER_KEY, {});
    if (br.paused) {
      Logger.log(`自動暫停中（${br.pausedAt} 起，連續失敗 ${br.failCount} 次）。排除問題後執行 resetErrorPause。`);
      return;
    }
    if (br.until && Date.now() < br.until) {
      Logger.log(`Gemini 額度用完，暫停到 ${fmtTime_(br.until)}，之後自動接續。`);
      return;
    }

    const ctxs = openTargets_();
    let job = loadJob_(sp);

    if (!job) {
      if (CONFIG.AUTO_RECONCILE_SAME_DAY) {
        const ran = ctxs.some(c => c.dbId) && processPendingReconciliations_(lectureCtxs_(ctxs), sp);
        if (ran && elapsed_() > MAX_RUN_MS - 30000) return;
      }
      job = startNextJob_(sp);
      if (!job) {
        Logger.log('目前沒有可處理的新檔案。');
        return;
      }
    }

    label = job.fileName;
    runJob_(job, job.mode === 'book' ? ctxs : lectureCtxs_(ctxs), sp);
    sp.deleteProperty(BREAKER_KEY);
  } catch (err) {
    handleFailure_(sp, label, err);
  } finally {
    lock.releaseLock();
  }
}

function runJob_(job, ctxs, sp) {
  const book = job.mode === 'book';
  for (let guard = 0; guard < 50; guard++) {
    if (job.stage === 'prepare') {
      if (book) prepareBook_(job);
      else prepareJob_(job);
    } else if (job.stage === 'outline') {
      if (elapsed_() > MAX_RUN_MS - 60000) return log_('留給下次排程做結構導覽。');
      planBook_(job);
    } else if (job.stage === 'dest') {
      planBookDest_(job, ctxs);
    } else if (job.stage === 'transcribe') {
      if (elapsed_() > HEAVY_START_MS) return log_('逐字稿要長時間呼叫，留給下次排程。');
      if (transcribeStep_(job) === false) return saveJob_(sp, job);   // 影片還在 Gemini 處理中
    } else if (job.stage === 'screen') {
      if (!screenStep_(job, sp)) return saveJob_(sp, job);
    } else if (job.stage === 'sessions') {
      if (elapsed_() > MAX_RUN_MS - 60000) return log_('留給下次排程拆解場次。');
      planSessions_(job, ctxs[0]);
    } else if (job.stage === 'notes') {
      if (!writeNotes_(job, ctxs, sp)) return;
      job.stage = 'finish';
    } else if (job.stage === 'finish') {
      finishJob_(job, sp, ctxs);
      return;
    } else {
      throw new Error('未知的進度階段：' + job.stage);
    }
    job.fails = 0;
    saveJob_(sp, job);
  }
}

// ---------- 挑檔案 ----------

function startNextJob_(sp) {
  const list = getSortedCandidateFiles_();
  let picked = list[0];
  if (picked && picked.info.kind === 'book' && bookQuizBatchFull_()) {
    // 'quiz' 補做模式今天已做滿 BOOK_QUIZ_BATCH 份：PDF 留到明天，錄音照常
    picked = list.find(c => c.info.kind !== 'book');
    Logger.log(`今天已補做 ${CONFIG.BOOK_QUIZ_BATCH || 5} 份考點卡（BOOK_QUIZ_BATCH），其餘 PDF 明天再做。`);
  }
  if (!picked) return null;
  const meta = picked.meta || {};
  const job = {
    v: 3,
    mode: picked.info.kind === 'book' ? 'book' : '',
    createdAt: Date.now(),
    stage: 'prepare',
    fileId: picked.file.getId(),
    handleId: picked.handle && picked.handle.getId() !== picked.file.getId() ? picked.handle.getId() : '',   // 捷徑：做完移走捷徑，原檔不動
    keep: !!picked.keep,                                                                                    // 資料夾捷徑裡的檔案：不移動
    fileName: picked.name,
    fileUrl: picked.file.getUrl(),
    info: picked.info,
    classDate: picked.classDate,
    dateSrc: picked.dateSrc || '',
    slidesIds: picked.slidesIds,
    meta: { title: meta.title || '', speaker: meta.speaker || '', tags: meta.tags || [], email: meta.email || '', redo: !!meta.redo, ltype: normType_(meta.ltype), meeting: meta.meeting || '', batch: meta.batch || '' },
    fails: 0
  };
  saveJob_(sp, job);
  Logger.log(`開始處理 [${picked.info.label}]：${picked.name}（日期 ${picked.classDate}${picked.slidesIds.length ? `，附投影片 ${picked.slidesIds.length} 份` : ''}）`);
  return job;
}

function getSortedCandidateFiles_() {
  const sp = PropertiesService.getScriptProperties();
  const allProps = sp.getProperties();
  const metaById = {};
  const formSlides = {};
  Object.keys(allProps).forEach(k => {
    if (k.indexOf(FORM_META_PREFIX) !== 0) return;
    try {
      const m = JSON.parse(allProps[k]);
      metaById[k.slice(FORM_META_PREFIX.length)] = m;
      (m.slides || []).forEach(id => { formSlides[id] = true; });
    } catch (e) {}
  });

  const files = [];
  const done = {};
  doneIds_().forEach(id => { done[id] = 1; });
  const it = DriveApp.getFolderById(secret_('INPUT_FOLDER_ID')).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const name = f.getName();
    if (/^\[失敗\]|^\[上傳中\]|^轉檔暫存_/.test(name) || f.isTrashed()) continue;
    const r = resolveShortcut_(f);           // 捷徑：讀原檔，做完只把捷徑移走
    if (!r) continue;
    if (r.folder) { Logger.log('待整理資料夾裡的資料夾捷徑不處理（PDF 請放 PDF 資料夾）：' + name); continue; }
    if (done[r.file.getId()]) continue;
    const info = detectInputInfo_(r.file, name);
    if (!info) { Logger.log('略過不支援的格式：' + name); continue; }
    if (r.file.getSize() > CONFIG.MAX_FILE_MB * 1024 * 1024) { Logger.log(`略過（超過 ${CONFIG.MAX_FILE_MB} MB）：${name}`); continue; }
    files.push({ file: r.file, handle: r.handle, name: name, info: info, key: baseNameKey_(name) });
  }
  // PDF 資料夾：裡面的 PDF（含子資料夾、捷徑、資料夾捷徑）都走 PDF 筆記
  const bookFolderId = secretOrEmpty_('BOOK_FOLDER_ID');
  if (bookFolderId) collectBookFolder_(DriveApp.getFolderById(bookFolderId), 0, false, files, done, {});
  // 自動更新時 Book.gs 可能比 Notes.gs 晚一小時裝好：先略過教科書，不要算成失敗
  if (typeof planBook_ !== 'function') {
    for (let i = files.length - 1; i >= 0; i--) {
      if (files[i].info.kind === 'book') { Logger.log('Book.gs 還沒裝好（等下次自動更新或執行 notesUpdateNow），先略過：' + files[i].name); files.splice(i, 1); }
    }
  }

  // 同名（去副檔名）的 PDF／簡報檔視為那個錄音的投影片，不單獨處理
  const audioKeys = {};
  files.forEach(x => { if (x.info.kind === 'audio') audioKeys[x.key] = true; });
  const slidesByKey = {};
  const list = [];
  files.forEach(x => {
    const id = x.file.getId();
    const slideLike = x.info.kind === 'pdf' || (x.info.kind === 'book' && x.info.bookKind === 'slides');
    if (slideLike && (formSlides[id] || audioKeys[x.key])) {
      (slidesByKey[x.key] = slidesByKey[x.key] || []).push(id);
      return;
    }
    list.push(x);
  });

  list.forEach(x => {
    const id = x.file.getId();
    x.meta = metaById[id] || (x.handle && metaById[x.handle.getId()]) || null;   // 從科務入口選的捷徑：資料記在捷徑的 ID
    if (x.meta && x.meta.bookKind && (x.info.kind === 'pdf' || (x.info.kind === 'book' && !x.info.bookKind))) x.info = bookInfo_(x.meta.bookKind);
    const slides = (x.meta && x.meta.slides) || [];
    x.slidesIds = x.info.kind === 'audio' ? Array.from(new Set(slides.concat(slidesByKey[x.key] || []))) : [];
    const nameDate = extractDateFromName_(x.name, x.file.getDateCreated());
    x.dateSrc = (x.meta && x.meta.date) ? 'meta' : nameDate ? 'name' : 'created';   // created＝只能用上傳日，投影片之後再用會議、同批、封面日期補
    x.classDate = (x.meta && x.meta.date) || nameDate
      || Utilities.formatDate(x.file.getDateCreated(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    x.createdMs = x.file.getDateCreated().getTime();
  });

  list.sort((a, b) => a.classDate.localeCompare(b.classDate)
    || a.name.localeCompare(b.name, 'zh-Hant', { numeric: true })
    || a.createdMs - b.createdMs);
  return list;
}

// ---------- 雲端硬碟裡的檔案直接放進資料夾：捷徑、子資料夾、資料夾捷徑 ----------
// 別人擁有的檔案（例如 Campbell 各卷）不能移動時，用「新增捷徑」（Shift＋Z）放進資料夾：程式讀原檔，做完只把捷徑移到已處理，原檔不動
// 資料夾捷徑（例如整個 Volume I）：裡面的 PDF 依序處理，原檔不移動，做完記在「已處理清單」（DONE_IDS_KEY）不再重做

const SHORTCUT_MIME = 'application/vnd.google-apps.shortcut';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
const DONE_IDS_KEY = 'NOTE_DONE_IDS_V1';

// 一般檔案 → { file, handle: 自己 }；檔案捷徑 → { file: 原檔, handle: 捷徑 }；資料夾捷徑 → { folder }；打不開 → null
function resolveShortcut_(f) {
  if (f.getMimeType() !== SHORTCUT_MIME) return { file: f, handle: f };
  try {
    const tid = f.getTargetId();
    if (f.getTargetMimeType() === FOLDER_MIME) return { folder: DriveApp.getFolderById(tid), handle: f };
    return { file: DriveApp.getFileById(tid), handle: f };
  } catch (e) {
    Logger.log(`捷徑「${f.getName()}」指向的檔案打不開（執行這個 Apps Script 的帳號要能檢視原檔）：${e.message}`);
    return null;
  }
}

// PDF 資料夾（含子資料夾、資料夾捷徑，最多 3 層；「Anki」資料夾不看）
// keep＝經由資料夾捷徑找到的檔案：原檔不是我們的，做完不移動，記在已處理清單
function collectBookFolder_(folder, depth, keep, out, done, seen) {
  const it = folder.getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const name = f.getName();
    if (/^\[失敗\]|^\[上傳中\]/.test(name)) continue;
    const r = resolveShortcut_(f);
    if (!r) continue;
    if (r.folder) { if (depth < 3) collectBookFolder_(r.folder, depth + 1, true, out, done, seen); continue; }
    const id = r.file.getId();
    if (done[id] || seen[id]) continue;
    seen[id] = 1;
    if (!(name.toLowerCase().endsWith('.pdf') || r.file.getMimeType() === 'application/pdf')) { Logger.log('PDF 資料夾只處理 PDF，略過：' + name); continue; }
    out.push({ file: r.file, handle: r.handle, keep: keep, name: name, info: bookInfo_(bookKindFromName_(name)), key: baseNameKey_(name) });
  }
  if (depth >= 3) return;
  const dit = folder.getFolders();
  while (dit.hasNext()) {
    const d = dit.next();
    if (d.getName() === 'Anki') continue;
    collectBookFolder_(d, depth + 1, keep, out, done, seen);
  }
}

function doneIds_() {
  try { return JSON.parse(PropertiesService.getScriptProperties().getProperty(DONE_IDS_KEY) || '[]'); } catch (e) { return []; }
}

// 讀完超過 CONFIG.TRASH_DONE_DAYS 天的原檔移到垃圾桶（避免雲端硬碟太滿；一天最多做一次）
function tidyProcessed_(sp) {
  const days = +CONFIG.TRASH_DONE_DAYS || 0;
  if (days <= 0) return 0;
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  if (sp.getProperty('NOTE_TIDY_DAY') === today) return 0;
  sp.setProperty('NOTE_TIDY_DAY', today);
  const me = Session.getEffectiveUser().getEmail();
  const list = [], byId = {};
  const it = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID')).getFiles();
  while (it.hasNext()) {
    const f = it.next();
    const sc = f.getMimeType() === 'application/vnd.google-apps.shortcut';
    let owner = '';
    try { owner = f.getOwner() ? f.getOwner().getEmail() : ''; } catch (e) {}
    const x = { id: f.getId(), name: f.getName(), kind: sc ? '' : browseKind_(f), shortcut: sc, owner: owner, desc: f.getDescription() || '', updated: f.getLastUpdated().getTime() };
    list.push(x); byId[x.id] = f;
  }
  const ids = tidyPickOld_(list, Date.now(), days, me);
  ids.forEach(id => { try { byId[id].setTrashed(true); Logger.log('讀完超過 ' + days + ' 天，移到垃圾桶：' + byId[id].getName()); } catch (e) { Logger.log('移到垃圾桶失敗：' + e); } });
  return ids.length;
}

// 完成時在原檔說明記下日期，之後依這天判斷要不要移到垃圾桶
function markFinished_(id) {
  try {
    const f = DriveApp.getFileById(id);
    const d = String(f.getDescription() || '').replace(/\n?筆記完成：\d{4}-\d{2}-\d{2}/g, '');
    f.setDescription((d ? d + '\n' : '') + '筆記完成：' + Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd'));
  } catch (e) {}
}

// 做完但沒辦法移走的檔案記下來，下次不再處理（指令碼屬性上限約 9 KB：太多就丟掉最舊的）
function markDone_(id) {
  const l = doneIds_().filter(x => x !== id);
  l.push(id);
  while (JSON.stringify(l).length > 8000) l.shift();
  PropertiesService.getScriptProperties().setProperty(DONE_IDS_KEY, JSON.stringify(l));
}

/** 已處理清單（資料夾捷徑裡做過的 PDF）全部清掉：想重做時執行 */
function clearDoneList() {
  PropertiesService.getScriptProperties().deleteProperty(DONE_IDS_KEY);
  Logger.log('已清除已處理清單。');
}

function detectInputInfo_(file, displayName) {
  const shown = displayName || file.getName();
  const name = shown.toLowerCase();
  const mime = file.getMimeType();
  if (mime === MimeType.GOOGLE_DOCS) return { kind: 'text', isGoogleDoc: true, label: '逐字稿（Google 文件）' };
  if (/\.(txt|md|srt|vtt)$/.test(name) || mime === 'text/plain') return { kind: 'text', isGoogleDoc: false, label: '逐字稿' };
  if (isPresentationFile_(name, mime)) return Object.assign(bookInfo_('slides'), { convert: true, label: '投影片（簡報檔）' });
  if ((name.endsWith('.pdf') || mime === 'application/pdf') && isBookFileName_(shown)) return bookInfo_(bookKindFromName_(shown));
  if (name.endsWith('.pdf') || mime === 'application/pdf') return { kind: 'pdf', mimeType: 'application/pdf', label: '逐字稿（PDF）' };
  // mp4、webm 的逐字稿照舊用聲音類型上傳；mov 沒有聲音類型，用影片類型
  const AUDIO = { mp3: 'audio/mpeg', m4a: 'audio/mp4', mp4: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', aac: 'audio/aac', flac: 'audio/flac', webm: 'audio/webm', mov: 'video/mov' };
  const ext = (name.match(/\.([a-z0-9]+)$/) || [])[1];
  const audioMime = AUDIO[ext] || (mime && mime.indexOf('audio/') === 0 ? mime : null);
  const video = videoMime_(name, mime);
  if (audioMime) return { kind: 'audio', mimeType: audioMime, label: video ? '影片' : '錄音檔', video: video };
  return null;
}

// ---------- prepare：上傳到 Gemini，或直接讀文字 ----------

function prepareJob_(job) {
  const file = DriveApp.getFileById(job.fileId);
  if (job.info.kind === 'text') {
    let text = job.info.isGoogleDoc
      ? DocumentApp.openById(job.fileId).getBody().getText()
      : file.getBlob().getDataAsString('UTF-8');
    text = srtToTranscript_(text);
    if (!text.trim()) throw fileError_('逐字稿內容是空的');
    writeTranscript_(job, text);
    job.stage = 'sessions';
    return;
  }
  job.gem = uploadDriveFileToGemini_(job.fileId, job.info.mimeType, file.getSize(), job.fileName, /^video\//.test(job.info.mimeType));
  job.slides = [];
  (job.slidesIds || []).forEach(id => {
    try {
      let sf = DriveApp.getFileById(id);
      if (isPresentationFile_(sf.getName(), sf.getMimeType())) sf = DriveApp.getFileById(slidesToPdf_(id));   // 簡報檔先轉 PDF
      job.slides.push(uploadDriveFileToGemini_(sf.getId(), 'application/pdf', sf.getSize(), sf.getName()));
    } catch (e) {
      Logger.log('投影片上傳失敗，略過：' + e);
    }
  });
  writeTranscript_(job, '');
  job.stage = 'transcribe';
}

// Drive 檔案分段（8 MB）讀出，用 resumable upload 傳到 Gemini File API：不受 UrlFetch 50 MB 與記憶體限制
function uploadDriveFileToGemini_(fileId, mime, size, displayName, noWait) {
  const start = UrlFetchApp.fetch(`https://generativelanguage.googleapis.com/upload/v1beta/files`, {
    method: 'post',
    contentType: 'application/json',
    headers: {
      'x-goog-api-key': secret_('GEMINI_API_KEY'),
      'X-Goog-Upload-Protocol': 'resumable',
      'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(size),
      'X-Goog-Upload-Header-Content-Type': mime
    },
    payload: JSON.stringify({ file: { display_name: String(displayName).slice(0, 120) } }),
    muteHttpExceptions: true
  });
  const upUrl = headerOf_(start, 'x-goog-upload-url');
  if (!upUrl) throw new Error('Gemini 上傳初始化失敗：' + start.getResponseCode() + ' ' + start.getContentText().slice(0, 300));

  const CHUNK = 8 * 1024 * 1024;
  let offset = 0;
  let res = null;
  while (offset < size) {
    const end = Math.min(size, offset + CHUNK) - 1;
    const part = UrlFetchApp.fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: `bytes=${offset}-${end}` },
      muteHttpExceptions: true
    });
    if (part.getResponseCode() !== 206 && part.getResponseCode() !== 200) {
      throw new Error('讀取 Drive 檔案失敗：' + part.getResponseCode() + ' ' + part.getContentText().slice(0, 200));
    }
    const bytes = part.getContent();
    const last = offset + bytes.length >= size;
    res = UrlFetchApp.fetch(upUrl, {
      method: 'post',
      contentType: mime,
      headers: { 'X-Goog-Upload-Command': last ? 'upload, finalize' : 'upload', 'X-Goog-Upload-Offset': String(offset) },
      payload: bytes,
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) throw new Error('Gemini 上傳失敗：' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 300));
    offset += bytes.length;
  }
  const f = JSON.parse(res.getContentText()).file;
  if (!noWait) waitForFileActive_(f.name);   // 影片要處理比較久：不在這裡等，之後的步驟再查
  return { name: f.name, uri: f.uri, mime: mime, at: Date.now() };
}

function waitForFileActive_(name) {
  for (let i = 0; i < 40; i++) {
    const r = UrlFetchApp.fetch(`${GEM}/${name}`, { headers: { 'x-goog-api-key': secret_('GEMINI_API_KEY') }, muteHttpExceptions: true });
    const j = JSON.parse(r.getContentText() || '{}');
    if (j.state === 'ACTIVE') return;
    if (j.state === 'FAILED') throw fileError_('Gemini 無法解析這個檔案（格式損壞或不支援）');
    Utilities.sleep(3000);
  }
  throw new Error('等待 Gemini 處理檔案逾時');
}

function geminiFileState_(name) {
  const r = UrlFetchApp.fetch(`${GEM}/${name}`, { headers: { 'x-goog-api-key': secret_('GEMINI_API_KEY') }, muteHttpExceptions: true });
  return JSON.parse(r.getContentText() || '{}').state || '';
}

// 影片剛傳上去要處理一下：最多等一分鐘，還沒好就留給下次排程
function geminiSettle_(name) {
  let state = geminiFileState_(name);
  for (let i = 0; i < 12 && state !== 'ACTIVE' && state !== 'FAILED' && elapsed_() < HEAVY_START_MS; i++) {
    Utilities.sleep(5000);
    state = geminiFileState_(name);
  }
  return state;
}

function deleteGeminiFiles_(job) {
  [job.gem, job.gemVideo].concat(job.slides || []).forEach(g => {
    if (!g || !g.name) return;
    try {
      UrlFetchApp.fetch(`${GEM}/${g.name}`, { method: 'delete', headers: { 'x-goog-api-key': secret_('GEMINI_API_KEY') }, muteHttpExceptions: true });
    } catch (e) {}
  });
}

function geminiFileValid_(g) {
  return !!(g && g.uri && Date.now() - (g.at || 0) < GEMINI_FILE_TTL_MS);
}

// ---------- transcribe：逐字稿（截斷時從最後一個時間點接續） ----------

function transcribeStep_(job) {
  if (!geminiFileValid_(job.gem)) {
    const f = DriveApp.getFileById(job.fileId);
    job.gem = uploadDriveFileToGemini_(job.fileId, job.info.mimeType, f.getSize(), job.fileName, /^video\//.test(job.info.mimeType));
  }
  const videoInput = /^video\//.test(job.gem.mime);   // mov：整個影片傳上去，畫面幾乎不取樣
  if (videoInput) {
    const state = geminiSettle_(job.gem.name);
    if (state === 'FAILED') throw fileError_('Gemini 無法解析這個影片（格式損壞或不支援）');
    if (state !== 'ACTIVE') {
      job.videoWaits = (job.videoWaits || 0) + 1;
      if (job.videoWaits > VIDEO_MAX_WAITS) throw fileError_('Gemini 處理影片太久，請改傳 mp4 或錄音檔');
      log_('Gemini 還在處理影片，下次排程再轉逐字稿。');
      return false;
    }
  }
  const isAudio = job.info.kind === 'audio';
  const slides = (job.slides || []).filter(geminiFileValid_);
  let prompt;
  if (isAudio) {
    prompt = fill_(PROMPTS.TRANSCRIBE, {
      GLOSSARY: glossaryNote_(),
      SLIDES_NOTE: slides.length ? '附上的 PDF 是這場演講的投影片，只用來校正專有名詞、藥名、數字的寫法；逐字稿只寫講者「說出來」的內容，不要把投影片文字抄進去。' : '',
      CONTINUE: job.cursor ? `前一次已經轉錄到 [${job.cursor}]。請從 [${job.cursor}] 這個時間點（含）開始接著轉錄到錄音結尾，不要重複前面的內容。` : ''
    });
  } else {
    prompt = PROMPTS.DOC_EXTRACT;
  }
  const main = { file_data: { mime_type: job.gem.mime, file_uri: job.gem.uri } };
  if (videoInput) main.video_metadata = { fps: 0.1 };
  const parts = [main]
    .concat(isAudio ? slides.map(s => ({ file_data: { mime_type: 'application/pdf', file_uri: s.uri } })) : [])
    .concat([{ text: prompt }]);

  const r = callGemini_(parts, { tier: 'quality', temperature: 0.1, tag: '逐字稿' });
  const prev = readTranscript_(job);
  let text = r.text;
  if (job.cursor) {
    // 接續轉錄：模型給的時間點不一定準，和前面重複的段落丟掉，避免同一段內容出現兩次
    const add = mergeContinuation_('', r.text, job.cursor);
    const dd = dedupeAgainst_(prev, add);
    if (dd.dropped) Logger.log(`接續轉錄：丟掉 ${dd.dropped} 段和前面重複的內容。`);
    text = dd.text ? prev.replace(/\s+$/, '') + '\n' + dd.text : prev;
  }

  if (r.finishReason === 'MAX_TOKENS' && isAudio && (job.contCount || 0) < 12) {
    const cut = trimToLastTs_(text);
    if (cut.ts && cut.ts !== job.cursor) {
      writeTranscript_(job, cut.text);
      job.cursor = cut.ts;
      job.contCount = (job.contCount || 0) + 1;
      Logger.log(`逐字稿太長被截斷，已存到 [${cut.ts}]，下一步接續轉錄。`);
      return;
    }
  }
  if (r.finishReason === 'MAX_TOKENS') Logger.log('⚠️ 逐字稿輸出仍被截斷，以目前內容繼續。建議把錄音分成 90 分鐘以內的檔案。');
  if (!text.trim()) throw fileError_('逐字稿是空的（可能是靜音或無法辨識的錄音）');
  writeTranscript_(job, text);
  // 主檔不再需要（mov 留給看畫面）；投影片留給細節萃取
  const screen = !!job.info.video && CONFIG.VIDEO_SCREEN !== false;
  if (job.gem) {
    if (screen && videoInput) job.gemVideo = job.gem;
    else deleteGeminiFiles_({ gem: job.gem });
    job.gem = null;
  }
  job.stage = screen ? 'screen' : 'sessions';
  Logger.log(`逐字稿完成（${text.length} 字）。`);
}

// ---------- screen：影片畫面上的投影片（逐字稿只聽聲音，這一步看畫面） ----------
// 看不了就跳過，筆記照舊只用聲音整理。回傳 false＝下次排程再繼續

function screenStep_(job, sp) {
  const done = why => {
    if (why) Logger.log(`⚠️ 影片畫面沒有看完（${why}），筆記照常整理。`);
    deleteGeminiFiles_({ gem: job.gemVideo });
    job.gemVideo = null;
    job.stage = 'sessions';
    return true;
  };
  if ((job.screenTries || 0) >= SCREEN_MAX_TRIES) return done(`試了 ${SCREEN_MAX_TRIES} 次都沒成功`);
  if (elapsed_() > HEAVY_START_MS) { log_('看影片畫面要長時間呼叫，留給下次排程。'); return false; }
  job.screenTries = (job.screenTries || 0) + 1;
  saveJob_(sp, job);   // 先記次數：超過 6 分鐘被強制中斷也算一次，不會一直重來
  try {
    if (!geminiFileValid_(job.gemVideo)) {
      const size = DriveApp.getFileById(job.fileId).getSize();
      job.gemVideo = uploadDriveFileToGemini_(job.fileId, job.info.video, size, job.fileName, true);
      saveJob_(sp, job);
    }
    const state = geminiSettle_(job.gemVideo.name);
    if (state === 'FAILED') return done('Gemini 讀不了這個影片');
    if (state !== 'ACTIVE') {
      job.screenTries = 0;
      job.videoWaits = (job.videoWaits || 0) + 1;
      if (job.videoWaits > VIDEO_MAX_WAITS) return done('Gemini 處理影片太久');
      log_('Gemini 還在處理影片，下次排程再看畫面。');
      return false;
    }
    const last = readTranscript_(job).split('\n').reduce((max, l) => {
      const m = l.trim().match(TS_LINE_RE);
      return m ? Math.max(max, tsToSec_(m[1])) : max;
    }, 0);
    const wins = screenWindows_(last, (CONFIG.VIDEO_SCREEN_WINDOW_MIN || 20) * 60);
    for (let i = job.screenNext || 0; i < wins.length; i++) {
      if (elapsed_() > HEAVY_START_MS) { job.screenTries = 0; return false; }
      const w = wins[i];
      const meta = { fps: 1 / (CONFIG.VIDEO_SCREEN_SECONDS_PER_FRAME || 5) };
      if (w.from) meta.start_offset = `${w.from}s`;
      if (w.to) meta.end_offset = `${w.to}s`;
      const hms = s => formatScreen_([{ s: s, text: '' }]).slice(1, 9);
      const r = callGemini_([
        { file_data: { mime_type: job.gemVideo.mime, file_uri: job.gemVideo.uri }, video_metadata: meta },
        { text: fill_(PROMPTS.SCREEN, { RANGE: wins.length > 1 ? `（這是其中 ${hms(w.from)} 到 ${w.to ? hms(w.to) : '結束'} 的部分）` : '' }) }
      // 高解析度才看得清楚投影片小字；失敗過就改用預設解析度
      ], { tier: 'bulk', temperature: 0.1, tag: '影片畫面', mediaResolution: job.screenTries > 1 ? '' : 'MEDIA_RESOLUTION_HIGH' });
      writeScreen_(job, readScreen_(job).concat(parseScreen_(r.text, w.from)));
      job.screenNext = i + 1;
      job.screenTries = 1;
      saveJob_(sp, job);
    }
  } catch (e) {
    if (e.kind === 'quota') throw e;
    Logger.log('看影片畫面失敗：' + e);
    if (job.screenTries < SCREEN_MAX_TRIES) return false;
    return done(String(e.message || e).slice(0, 100));
  }
  Logger.log(`影片畫面看完：抄到 ${readScreen_(job).length} 個畫面。`);
  return done();
}

// 畫面投影片和逐字稿一樣存在「已處理」資料夾，方便回頭查
function writeScreen_(job, entries) {
  const text = formatScreen_(entries) || ' ';
  if (job.screenFileId) {
    DriveApp.getFileById(job.screenFileId).setContent(text);
    return;
  }
  if (!entries.length) return;
  const folder = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID'));
  job.screenFileId = folder.createFile(`畫面投影片_${job.fileName.replace(/\.[^/.]+$/, '')}.txt`, text, MimeType.PLAIN_TEXT).getId();
}

function readScreen_(job) {
  if (!job.screenFileId) return [];
  return parseScreen_(DriveApp.getFileById(job.screenFileId).getBlob().getDataAsString('UTF-8'), 0);
}

// 這個 Task 的時間範圍內畫面上出現的投影片
function taskScreen_(job, segs, task) {
  if (!job.screenFileId) return '';
  const sec = seg => (seg && seg.ts ? tsToSec_(seg.ts) : -1);
  const from = Math.max(0, sec(segs[task.f - 1]));
  const to = sec(segs[task.e]);
  return screenForRange_(readScreen_(job), from, to > from ? to : 1e9, SCREEN_MAX_CHARS);
}

function glossaryNote_() {
  const g = CONFIG.GLOSSARY || [];
  return g.length ? '常見泌尿科專有名詞（聽到時照這個寫法）：' + g.join('、') : '';
}

// 逐字稿存成「已處理」資料夾裡的文字檔（也方便你回頭查原文）
function writeTranscript_(job, text) {
  if (job.transcriptFileId) {
    DriveApp.getFileById(job.transcriptFileId).setContent(text || ' ');
    return;
  }
  const folder = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID'));
  const f = folder.createFile(`逐字稿_${job.fileName.replace(/\.[^/.]+$/, '')}.txt`, text || ' ', MimeType.PLAIN_TEXT);
  job.transcriptFileId = f.getId();
}

function readTranscript_(job) {
  if (!job.transcriptFileId) return '';
  return DriveApp.getFileById(job.transcriptFileId).getBlob().getDataAsString('UTF-8').trim();
}

// ---------- sessions：場次與 Task 拆解 ----------

function planSessions_(job, P) {
  useTarget_(P.t);
  const dbId = P.dbId;
  const schema = P.schema;
  const segs = segmentTranscript_(readTranscript_(job), CONFIG.SEGMENT_CHARS);
  if (!segs.length) throw fileError_('逐字稿是空的');
  const N = segs.length;
  const sameDay = getSameDayNotionPages_(dbId, schema, job.classDate);
  const sameDayIds = {};
  sameDay.forEach(p => { sameDayIds[normalizeNotionId_(p.id)] = p.id; });

  try { refreshAutoRoutes_(false); } catch (e) { Logger.log('自動偵測筆記分類略過：' + e); }
  const prompt = fill_(PROMPTS.SESSIONS, {
    LECTURE_TYPES: sessionsTypeText_(),
    SEG_COUNT: N,
    TASK_SEGS: Math.max(1, Math.round(CONFIG.TASK_MAX_CHARS * 0.8 / CONFIG.SEGMENT_CHARS)),
    EXISTING_PAGES: sameDay.length
      ? sameDay.map(p => `- ID: ${p.id} | 標題: ${p.title} | Speaker: ${p.speaker || '未填'} | 分類: ${p.tags || '未填'}`).join('\n')
      : '（無，今天尚未建立任何筆記）',
    CATEGORIES: CONFIG.UROLOGY_CATEGORIES.join(', '),
    TRANSCRIPT: formatSegments_(segs, 1, N)
  });
  const r = callGemini_([{ text: prompt }], { tier: 'quality', schema: sessionsSchema_(), temperature: 0.2, tag: '場次拆解' });
  let raw = [];
  try { raw = parseJsonLoose_(r.text).sessions || []; } catch (e) { Logger.log('場次拆解 JSON 解析失敗，整份當作一場：' + e); }

  const fm = parseFilenameMeta_(job.fileName);
  const userTitle = job.meta.title || fm.userTitle;
  const userTags = (job.meta.tags && job.meta.tags.length) ? job.meta.tags : fm.userTags;

  let sessions = repairRanges_(raw.map(s => Object.assign({}, s, { from: s.from_seg, to: s.to_seg })), 1, N);
  if (!sessions.length) sessions = [{ title: userTitle || fm.rawBaseName, speaker: '', tags: [], merge_page_id: '', tasks: [], from: 1, to: N }];
  const single = sessions.length === 1;
  const exactTitlePage = single && userTitle ? findPageByTitle_(dbId, schema.titleProp, userTitle) : null;

  job.sessions = sessions.map((s, idx) => {
    let tasks = repairRanges_((s.tasks || []).map(t => ({ title: String(t.title || '').trim() || `段落 ${idx + 1}`, from: t.from_seg, to: t.to_seg })), s.from, s.to);
    if (!tasks.length) tasks = [{ title: s.title || '完整內容', from: s.from, to: s.to }];
    tasks = splitBigTasks_(tasks, segs, CONFIG.TASK_MAX_CHARS);

    let merge = '';
    if (exactTitlePage) merge = exactTitlePage.id;
    else if (s.merge_page_id && sameDayIds[normalizeNotionId_(s.merge_page_id)]) merge = sameDayIds[normalizeNotionId_(s.merge_page_id)];

    const allowed = CONFIG.UROLOGY_CATEGORIES;
    const aiTags = (s.tags || []).map(String).filter(t => allowed.indexOf(t) >= 0);
    return {
      title: (single && userTitle) ? userTitle : (String(s.title || '').replace(/^#+\s*/, '').trim() || `${fm.rawBaseName}（場次 ${idx + 1}）`),
      speaker: (single && job.meta.speaker) ? job.meta.speaker : String(s.speaker || '').trim(),
      tags: (single && userTags.length) ? userTags : aiTags,
      // 課程類型：上傳時選的 > 標題／檔名關鍵字 > AI 判斷（決定寫到 Notion 哪個子頁面）
      lt: (single && normType_(job.meta.ltype)) || detectType_(`${userTitle || ''} ${fm.rawBaseName} ${s.title || ''}`) || normType_(s.lecture_type) || 'other',
      from: s.from,
      to: s.to,
      merge: merge,
      pages: {},
      off: {},
      tasks: tasks.map(t => ({ t: String(t.title).slice(0, 60), f: t.from, e: t.to })),
      next: 0,
      kp: false
    };
  });
  job.segCount = N;
  job.cur = 0;
  job.stage = 'notes';
  Logger.log(`拆解完成：${job.sessions.map((s, i) => `場次${i + 1}「${s.title}」S${s.from}–S${s.to}，${s.tasks.length} 個 Task${s.merge ? '（合併到既有頁）' : ''}`).join('；')}`);
}

// ---------- notes：逐 Task 細節萃取 → 查核 → 寫入 Notion ----------

function writeNotes_(job, ctxs, sp) {
  const book = job.mode === 'book';
  const segs = book ? [] : segmentTranscript_(readTranscript_(job), CONFIG.SEGMENT_CHARS);
  const active = {};
  ctxs.forEach(c => { active[c.t.key] = true; });
  while (job.cur < job.sessions.length) {
    const s = job.sessions[job.cur];
    const label = `[場次 ${job.cur + 1}/${job.sessions.length}]`;
    // 已經開始寫、但這次連不上的副目標：之後不再寫（避免那邊缺段卻不知道），已寄信通知
    Object.keys(s.pages).forEach(k => {
      if (!active[k] && !s.off[k]) { s.off[k] = 1; Logger.log(`${label} 「${k}」這次連不上，這份筆記在那邊會不完整。`); }
    });
    if (ctxs.some(c => !s.pages[c.t.key] && !s.off[c.t.key])) {
      ensurePages_(job, s, ctxs);
      saveJob_(sp, job);
    }
    // 舊筆記太簡略、決定重做：先備份、清掉舊內容
    if (book && s.redo && !s.redoReady) {
      if (elapsed_() > MAX_RUN_MS) return false;
      if (!redoPrepare_(job, s, ctxs, sp)) { Logger.log(`${label} 時間到，備份與清除下次接續。`); return false; }
      s.redoReady = true;
      saveJob_(sp, job);
    }
    while (s.next < s.tasks.length) {
      if (elapsed_() > MAX_RUN_MS) { Logger.log(`${label} 時間到，已存進度（${s.next}/${s.tasks.length}），下次接續。`); return false; }
      const task = s.tasks[s.next];
      Logger.log(`${label} Task ${s.next + 1}/${s.tasks.length}：${task.t}（${book ? `p.${task.f}–${task.e}` : `S${task.f}–S${task.e}`}）`);
      let res;
      if (book && job.hai && !job.hai.off) {
        res = bookHaiTask_(job, s, task);
        if (!res) {
          Logger.log(`${label} 等院內 AI：院內電腦打開院內 AI 網頁，點書籤「🤖 院內 AI」→「📚 筆記」（已寫 ${s.next}/${s.tasks.length} 段）。`);
          saveJob_(sp, job);
          return false;
        }
      } else res = book ? runBookDetail_(job, s, task) : runDetail_(job, s, task, segs);
      if (res.split) {
        s.tasks.splice(s.next, 1, res.split[0], res.split[1]);
        Logger.log(`${label} 輸出太長，拆成兩半重做。`);
        saveJob_(sp, job);
        continue;
      }
      // 教科書可能把章節標題留給下一個 Task 接續，所以只對錄音刪空標題
      if (book) { appendBookAll_(job, s, ctxs, res); try { bookSeenAdd_(job, res.blocks); } catch (e) { Logger.log('記錄已寫過的粗體與表格失敗（只影響補充去重）：' + e); } }
      else appendAll_(s, ctxs, removeEmptyHeadings_(jsonBlocksToNotion_(res.blocks)));
      if (res.h1 != null) s.h1 = res.h1;
      if (res.hs != null) s.hs = res.hs;
      s.next++;
      saveJob_(sp, job);
    }
    // 補強既有草稿（BOOK_EXISTING_PAGE: 'auto'）：螢光筆、圖片、h2 頁碼、補充；之後缺核心重點就補，再做考點卡
    if (book && s.enhance && !s.enhDone) {
      if (elapsed_() > MAX_RUN_MS) return false;
      Logger.log(`${label} 補強既有筆記…`);
      const r = enhanceStep_(job, s, ctxs, sp);
      if (r === 'redo') { saveJob_(sp, job); continue; }   // 舊筆記太簡略：同一章重新從頭做
      if (!r) { Logger.log(`${label} 時間到，補強下次接續。`); return false; }
      s.enhDone = true;
      saveJob_(sp, job);
    }
    if (!s.kp) {
      if (book) {
        // 教科書：每章最後寫核心重點（不參加當日統整）
        if (elapsed_() > MAX_RUN_MS) return false;
        Logger.log(`${label} 核心重點…`);
        const blocks = bookKeyPointBlocks_(job, s);
        appendAll_(s, ctxs, [nb_('divider', {}), nb_('heading_1', { rich_text: richText_(KP_TITLE) })].concat(jsonBlocksToNotion_(blocks)));
      }
      // 錄音：核心重點改成當日統整後整頁只做一次（ensureKeyPoints_），插在 Q&A 之前
      s.kp = true;
      saveJob_(sp, job);
    }
    // ⑦ 考點卡（PDF：教科書、指引）：必背表、單選題、填空卡（答案收在 toggle），填空卡另存 Anki CSV
    if (book && !s.quiz && bookQuizOn_(s)) {
      if (elapsed_() > MAX_RUN_MS) return false;
      Logger.log(`${label} 考點卡…`);
      try {
        const q = bookQuiz_(job, s);
        let st = '';
        try {
          st = saveStudyRows_(s, q.raw);
          if (st) Logger.log(`題庫試算表：${st}`);
        } catch (e) {
          Logger.log('寫入題庫試算表失敗，略過：' + e.message);
        }
        // BOOK_QUIZ_TO_NOTION: false＝Notion 只放筆記：題目已經進題庫試算表的話，頁面最後只放一行連到專科讀書網站；沒進題庫才照舊寫在 Notion
        if (q.blocks.length) {
          const link = CONFIG.BOOK_QUIZ_TO_NOTION !== true && st ? studyLinkBlocks_(q.counts) : null;
          appendAll_(s, ctxs, [nb_('divider', {})].concat(link || jsonBlocksToNotion_(q.blocks)));
          if (CONFIG.BOOK_QUIZ_TO_NOTION !== true && !st) Logger.log('題庫試算表沒設定（notes 專案的 STUDY_SHEET_ID）或寫入失敗：考點卡照舊寫在 Notion。');
        }
        const csv = saveAnkiCsv_(s, q.cloze);
        Logger.log(`考點卡：必背 ${q.counts[0]} 項、單選 ${q.counts[1]} 題、填空 ${q.counts[2]} 張${csv ? `，Anki 匯出 Anki/${csv}` : ''}`);
      } catch (e) {
        if (e.kind === 'quota' || e.kind === 'system') throw e;
        Logger.log('考點卡失敗，略過這一步：' + e);
      }
      s.quiz = true;
      saveJob_(sp, job);
    }
    if (book && s.kind === 'slides' && CONFIG.SLIDES_ATTACH_ORIGINAL !== false && !s.att) {
      if (elapsed_() > MAX_RUN_MS) return false;
      attachSlidesFile_(job, s, ctxs);
      s.att = true;
      saveJob_(sp, job);
    }
    job.cur++;
    saveJob_(sp, job);
  }
  return true;
}

function runDetail_(job, s, task, segs) {
  const slides = CONFIG.USE_SLIDES_IN_NOTES ? (job.slides || []).filter(geminiFileValid_) : [];
  const screen = taskScreen_(job, segs, task);
  const prompt = fill_(PROMPTS.DETAIL, {
    SESSION_TITLE: s.title,
    SESSION_SPEAKER: s.speaker || '未提及',
    OUTLINE: s.tasks.map((t, i) => `Task ${i + 1}：${t.t}`).join('\n'),
    TASK_TITLE: task.t,
    BEFORE: task.f > s.from ? '…' + segs[task.f - 2].text.slice(-300) : '（無）',
    BODY: formatSegments_(segs, task.f, task.e),
    AFTER: task.e < s.to ? segs[task.e].text.slice(0, 300) + '…' : '（無）',
    SLIDES_NOTE: [
      slides.length ? '附上的 PDF 是投影片：可以用來補足講者口述時提到的數據、表格與圖說，但只整理本 Task 講到的投影片，不要整理講者沒講到的頁面。' : '',
      screen ? fill_(PROMPTS.SCREEN_NOTE, { SCREEN: screen }) : ''
    ].filter(Boolean).join('\n'),
    GLOSSARY: ''
  });
  const parts = slides.map(x => ({ file_data: { mime_type: 'application/pdf', file_uri: x.uri } })).concat([{ text: prompt }]);
  const r = callGemini_(parts, { tier: 'bulk', schema: SCHEMAS.BLOCKS, temperature: 0.3, tag: '細節萃取' });

  if (r.finishReason === 'MAX_TOKENS' && task.e > task.f) {
    const mid = Math.floor((task.f + task.e) / 2);
    return { split: [{ t: `${task.t}（上）`, f: task.f, e: mid }, { t: `${task.t}（下）`, f: mid + 1, e: task.e }] };
  }
  const blocks = parseBlocks_(r.text);

  if (CONFIG.VERIFY && blocks.length) {
    try {
      const source = formatSegments_(segs, task.f, task.e) + (screen ? '\n\n【影片畫面上的投影片（也是原文；筆記和投影片一致的內容不要改）】\n' + screen : '');
      const v = callGemini_([{ text: fill_(PROMPTS.VERIFY, { TRANSCRIPT: source, NOTES: blocksToText_(blocks) }) }],
        { tier: 'bulk', schema: SCHEMAS.VERIFY, temperature: 0, tag: '查核' });
      const corr = (parseJsonLoose_(v.text).corrections || []);
      const n = applyCorrections_(blocks, corr);
      if (corr.length) Logger.log(`查核：AI 指出 ${corr.length} 處，已修正 ${n} 處｜` + corr.map(c => `${c.wrong} → ${c.right}`).join('；').slice(0, 400));
    } catch (e) {
      if (e.kind === 'quota') throw e;
      Logger.log('查核失敗，略過這一步：' + e);
    }
  }
  return { blocks: blocks };
}

// Gemini 回傳 → 區塊陣列；JSON 壞掉時當成 Markdown 處理
function parseBlocks_(text) {
  try {
    const j = parseJsonLoose_(text);
    if (j && Array.isArray(j.blocks)) return fixedBlocks_(j.blocks);
  } catch (e) {}
  Logger.log('⚠️ 回傳不是 JSON，改用 Markdown 轉換。');
  return fixedBlocks_(markdownToJsonBlocks_(text));
}

// 壞掉的 LaTeX、俄文韓文等亂碼、簡體字：寫進 Notion 前修掉（Lib.gs 的 fixNoteBlocks_）
function fixedBlocks_(blocks) {
  try {
    const n = fixNoteBlocks_(blocks);
    if (n) Logger.log(`🧹 修正 ${n} 處亂碼／簡體字／壞掉的公式。`);
  } catch (e) {}
  return blocks;
}

// 每個目標各建一頁（或合併到既有頁）；副目標失敗只標記略過
function ensurePages_(job, s, ctxs) {
  ctxs.forEach((c, i) => {
    const k = c.t.key;
    if (s.pages[k] || s.off[k]) return;
    useTarget_(c.t);
    try {
      s.pages[k] = ensurePageFor_(job, s, c, i === 0);
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  });
  useTarget_(ctxs[0].t);
}

function ensurePageFor_(job, s, c, primary) {
  if (job.mode === 'book') return ensureBookPage_(job, s, c);
  const r = routeFor_(c, s);
  if (r) return ensureRoutedPage_(job, s, c, r);
  let mergeId = '';
  if (primary) mergeId = s.merge;
  else if (s.mergeTitle) {
    // 主要目標合併到「某標題」的頁面 → 副目標找同一天、同標題的頁面
    const same = getSameDayNotionPages_(c.dbId, c.schema, job.classDate).find(p => p.title === s.mergeTitle);
    mergeId = same ? same.id : '';
  }
  if (mergeId) {
    const page = fetchNotionPage_(mergeId);
    if (page) {
      if (primary) s.mergeTitle = extractPropPlainText_((page.properties || {})[c.schema.titleProp]) || s.title;
      updateEmptyProps_(page, c.schema, job, s);
      appendBlocks_(page.id, [nb_('divider', {})]);
      Logger.log(`已合併到「${c.t.label}」既有頁面：${s.title}`);
      return { id: page.id, url: page.url || '' };
    }
  }
  const page = createNotionPage_(c.dbId, buildProps_(c.schema, s.title, job.classDate, s.tags, s.speaker, job.fileUrl), []);
  Logger.log(`已在「${c.t.label}」建立頁面：${s.title}｜講者：${s.speaker || '未提及'}｜分類：${(s.tags || []).join(', ')}`);
  return { id: page.id, url: page.url || '' };
}

// ---------- 依課程類型分到子頁面（前綴_ROUTE_類型） ----------

const ROUTE_CACHE = {};
const ROUTES_KEY = 'NOTE_ROUTES_V1';
const ROUTES_AUTO_KEY = 'NOTE_ROUTES_AUTO_V1';

// 筆記分類（課程類型 → Notion 子頁面）：存在指令碼屬性 NOTE_ROUTES_V1，科務入口「📝 筆記 › 筆記分類」可以新增、修改、刪除
// 沒存過就用預設（VS lecture、Journal reading、Book reading、七院聯合討論會；位置來自 CONFIG.NOTION_ROUTES）
// 每一類：{ key, name 名稱, words 關鍵字, ids: { 目標 key: 頁面或資料庫 ID } }
function routeTypes_() {
  const saved = loadJson_(PropertiesService.getScriptProperties(), ROUTES_KEY, null);
  return mergeRoutes_(manualRoutes_(saved), loadJson_(PropertiesService.getScriptProperties(), ROUTES_AUTO_KEY, {}).types || [], routeOff_(saved));
}

// 手動設定的分類（沒存過用預設：VS lecture、Journal reading、Book reading、七院聯合討論會）
function manualRoutes_(saved) {
  if (saved && Array.isArray(saved.types)) return saved.types;
  const R = CONFIG.NOTION_ROUTES || {};
  return Object.keys(LECTURE_TYPES).filter(k => k !== 'other').map(k => {
    const ids = {};
    Object.keys(R).forEach(t => { if (R[t] && R[t][k]) ids[t] = R[t][k]; });
    return { key: k, name: LECTURE_TYPES[k], words: '', ids: ids };
  });
}

// 自動偵測的範圍：{ 目標 key: { page, heading } }（存過用存的，空物件＝關掉）
function routeScan_(saved) {
  return saved && saved.scan ? saved.scan : (CONFIG.NOTION_ROUTE_SCAN || {});
}

// 不要使用的自動分類名稱
function routeOff_(saved) {
  if (saved && Array.isArray(saved.off)) return saved.off;
  const sc = CONFIG.NOTION_ROUTE_SCAN || {};
  return [].concat.apply([], Object.keys(sc).map(k => sc[k].skip || []));
}

// 重新掃描 Notion（最多每小時一次；force＝馬上）。每個目標：指定頁面（標題底下）的分頁與資料庫 → 分類
function refreshAutoRoutes_(force) {
  const sp = PropertiesService.getScriptProperties();
  const cur = loadJson_(sp, ROUTES_AUTO_KEY, {});
  if (!force && cur.at && Date.now() - cur.at < 3600e3) return cur;
  const scan = routeScan_(loadJson_(sp, ROUTES_KEY, null));
  const byName = {};
  const errors = [];
  notionTargets_().forEach(t => {
    const sc = scan[t.key];
    if (!sc || !sc.page) return;
    useTarget_(t);
    try {
      const items = pickUnderHeading_(flattenNotionPage_(notionIdFromLink_(sc.page) || sc.page, 0), sc.heading || '');
      items.forEach(x => {
        const name = String(x.title || '').trim();
        if (!name) return;
        let id = x.id;
        if (x.kind === 'page') {
          const dbs = [];
          try {
            const j = notion_('get', `/blocks/${x.id}/children?page_size=50`);
            (j.results || []).forEach(b => { if (b.type === 'child_database') dbs.push({ id: b.id, title: (b.child_database && b.child_database.title) || '' }); });
          } catch (e) {}
          id = chooseRouteDb_(name, dbs) || x.id;
        }
        const k = routeNorm_(name);
        byName[k] = byName[k] || { name: name, ids: {} };
        byName[k].ids[t.key] = id.replace(/-/g, '');
      });
    } catch (e) {
      errors.push(`「${t.label}」：${e.message}`);
    }
  });
  if (notionTargets_()[0]) useTarget_(notionTargets_()[0]);
  const out = { at: Date.now(), types: Object.keys(byName).map(k => byName[k]), errors: errors };
  // 掃描失敗就保留上次的結果
  if (errors.length && !out.types.length && cur.types) out.types = cur.types;
  sp.setProperty(ROUTES_AUTO_KEY, JSON.stringify(out));
  if (errors.length) Logger.log('自動偵測筆記分類失敗：' + errors.join('；'));
  return out;
}

// 頁面內容依順序攤平：標題、分頁、內嵌資料庫（會進到欄位、toggle、標題 toggle 裡，最多 3 層）
function flattenNotionPage_(id, depth) {
  const out = [];
  let cursor = '';
  for (let n = 0; n < 10; n++) {
    const j = notion_('get', `/blocks/${id}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
    (j.results || []).forEach(b => {
      const h = /^heading_([123])$/.exec(b.type);
      if (h) out.push({ kind: 'h', level: +h[1], text: ((b[b.type] && b[b.type].rich_text) || []).map(r => r.plain_text || (r.text && r.text.content) || '').join('') });
      if (b.type === 'child_page') out.push({ kind: 'page', id: b.id, title: (b.child_page && b.child_page.title) || '' });
      else if (b.type === 'child_database') out.push({ kind: 'db', id: b.id, title: (b.child_database && b.child_database.title) || '' });
      else if (b.has_children && depth < 3 && ['column_list', 'column', 'toggle', 'synced_block', 'callout', 'heading_1', 'heading_2', 'heading_3'].indexOf(b.type) >= 0) {
        flattenNotionPage_(b.id, depth + 1).forEach(x => out.push(x));
      }
    });
    if (!j.has_more || !j.next_cursor) break;
    cursor = j.next_cursor;
  }
  return out;
}

function routeName_(k) {
  if (k === 'other') return LECTURE_TYPES.other;
  const x = routeTypes_().find(r => r.key === k);
  return x ? x.name : k;
}

// 課程類型代碼是否有效（有效的分類或 other）
function normType_(k) {
  k = String(k || '').trim();
  if (!k) return '';
  if (k.toLowerCase() === 'other') return 'other';
  const list = routeTypes_();
  const hit = list.find(r => r.key === k) || list.find(r => r.key.toLowerCase() === k.toLowerCase()) || list.find(r => r.name === k);
  return hit ? hit.key : '';
}

// 從標題、檔名判斷：管理者設的關鍵字 > 內建規則（只認還存在的分類）
function detectType_(text) {
  const list = routeTypes_();
  return lectureTypeFromWords_(text, list) || normType_(lectureTypeFromText_(text));
}

// 場次拆解的 prompt 與 JSON 格式：分類清單隨設定變動
function sessionsTypeText_() {
  return routeTypes_().map(r => `${r.key}＝${r.name}${r.words ? `（${r.words}）` : ''}`).concat(['other＝其他（學會演講、研討會、院際會議等，或都不像）']).join('；');
}

function sessionsSchema_() {
  const sc = JSON.parse(JSON.stringify(SCHEMAS.SESSIONS));
  sc.properties.sessions.items.properties.lecture_type.enum = routeTypes_().map(r => r.key).concat(['other']);
  return sc;
}

// 子頁面 ID：指令碼屬性 前綴_ROUTE_類型 優先（填 off＝關掉），其次 CONFIG.NOTION_ROUTES[目標][類型]
function routeId_(t, k) {
  const v = secretOrEmpty_(`${t.prefix}_ROUTE_${String(k).toUpperCase()}`);
  if (/^off$/i.test(v)) return '';
  if (v) return v;
  const x = routeTypes_().find(r => r.key === k);
  return (x && x.ids && x.ids[t.key]) || '';
}

// 檢查每個子頁面能不能寫、欄位怎麼對應（checkSetup 與科務入口控制台共用）
function routeReport_() {
  const lines = [];
  notionTargets_().forEach(t => routeTypes_().map(r => r.key).forEach(k => {
    if (!routeId_(t, k)) return;
    try {
      const r = routeFor_({ t: t }, { lt: k });
      const sc = r.schema;
      lines.push(`✓ 「${t.label}」${routeName_(k)} → ${r.type === 'db' ? `資料庫（標題 ${sc.titleProp}、日期 ${sc.dateProp || '－'}、講者 ${sc.speakerProp ? sc.speakerProp.name : '－'}、分類 ${sc.tagsProp ? sc.tagsProp.name : '－'}）` : '頁面底下建子頁面'}`);
    } catch (e) {
      lines.push(`✗ 「${t.label}」${routeName_(k)}：${e.message}`);
    }
  }));
  useTarget_(notionTargets_()[0] || NT);
  if (!lines.length) lines.push('沒有設定子頁面：筆記都寫進課程筆記資料庫。');
  return lines;
}

// 這個目標、這個課程類型有沒有指定子頁面：資料庫 → {type:'db'}；頁面 → {type:'page'}；沒設 → null
function routeFor_(c, s) {
  const k = normType_(s && s.lt);
  if (!k || k === 'other') return null;
  const prop = `${c.t.prefix}_ROUTE_${k.toUpperCase()}`;
  const id = routeId_(c.t, k);
  if (!id) return null;
  const ck = c.t.key + ':' + id;
  if (ROUTE_CACHE[ck]) return ROUTE_CACHE[ck];
  useTarget_(c.t);
  let r = null;
  try {
    const db = notion_('get', `/databases/${id}`);
    r = { type: 'db', dbId: db.id, props: db.properties || {}, schema: resolveDatabaseSchema_(db.properties || {}), label: routeName_(k), prop: prop };
  } catch (e) {
    if (e.code !== 404 && e.code !== 400) throw e;
    const page = fetchNotionPage_(id);
    if (!page) throw systemError_(`找不到「${routeName_(k)}」的資料庫或頁面（${id}）：可能被移走或刪除，或沒有分享給這個 connection；要改位置就設指令碼屬性 ${prop}（填 off 關掉）。`);
    r = { type: 'page', pageId: page.id, label: routeName_(k), prop: prop };
  }
  ROUTE_CACHE[ck] = r;
  return r;
}

function ensureRoutedPage_(job, s, c, r) {
  s.routed = s.routed || {};
  s.routed[c.t.key] = 1;
  if (r.type === 'page') {
    const title = `${job.classDate ? job.classDate + ' ' : ''}${s.title}`.slice(0, 200);
    const page = notion_('post', '/pages', { parent: { page_id: r.pageId }, properties: { title: { title: [{ text: { content: title } }] } } });
    if (s.speaker) appendBlocks_(page.id, textBlocks_('paragraph', `**講者**：${s.speaker}`));
    Logger.log(`已在「${c.t.label}」的「${r.label}」底下建立頁面：${title}`);
    return { id: page.id, url: page.url || '' };
  }
  // 資料庫：同一天、同標題（同一堂課的 Part 2）就接在後面
  if (r.schema.dateProp && job.classDate) {
    const same = getSameDayNotionPages_(r.dbId, r.schema, job.classDate).find(p => p.title === s.title);
    if (same) {
      appendBlocks_(same.id, [nb_('divider', {})]);
      Logger.log(`已合併到「${c.t.label}」「${r.label}」既有頁面：${s.title}`);
      const pg = fetchNotionPage_(same.id);
      return { id: same.id, url: (pg && pg.url) || '' };
    }
  }
  const page = createNotionPage_(r.dbId, buildProps_(r.schema, s.title, job.classDate, s.tags, s.speaker, job.fileUrl, r.props), []);
  Logger.log(`已在「${c.t.label}」的「${r.label}」資料庫建立頁面：${s.title}｜講者：${s.speaker || '未提及'}`);
  return { id: page.id, url: page.url || '' };
}

// 同一批區塊寫到每個目標：先寫主要目標（失敗就丟錯、整個 Task 下次重做），再寫其他目標
function appendAll_(s, ctxs, blocks) {
  ctxs.forEach((c, i) => {
    const k = c.t.key;
    const pg = s.pages[k];
    if (!pg || s.off[k]) return;
    useTarget_(c.t);
    try {
      appendBlocks_(pg.id, blocks);
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  });
  useTarget_(ctxs[0].t);
}

// ---------- finish ----------

function finishJob_(job, sp, ctxs) {
  deleteGeminiFiles_(job);
  haiCleanup_(job);
  [job.imgFile, job.enhFile].forEach(id => { if (id) { try { DriveApp.getFileById(id).setTrashed(true); } catch (e) {} } });
  const processed = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID'));
  // 主檔：一般檔案移到已處理；捷徑只移捷徑；資料夾捷徑裡的原檔不動、記在已處理清單；移不動（沒有權限）也記下來，避免一直重做
  if (job.keep) markDone_(job.fileId);
  else {
    try { DriveApp.getFileById(job.handleId || job.fileId).moveTo(processed); markFinished_(job.handleId || job.fileId); } catch (e) { Logger.log('歸檔失敗，記在已處理清單：' + e); markDone_(job.fileId); }
  }
  sp.deleteProperty(FORM_META_PREFIX + job.fileId);
  if (job.handleId) sp.deleteProperty(FORM_META_PREFIX + job.handleId);
  (job.slidesIds || []).forEach(id => {
    try { DriveApp.getFileById(id).moveTo(processed); markFinished_(id); } catch (e) { Logger.log('歸檔失敗：' + e); }
    sp.deleteProperty(FORM_META_PREFIX + id);
  });
  sp.deleteProperty(JOB_KEY);
  if (job.skipped) {
    Logger.log(`略過：${job.fileName}（${job.skipped}），PDF 已移到已處理。`);
    if (job.meta && job.meta.email) {
      try { MailApp.sendEmail(job.meta.email, `【PDF 筆記】「${job.fileName}」沒有重新整理`, `${job.skipped}，為了不覆蓋已經做好的筆記，這份 PDF 沒有重新整理。需要重做請聯絡管理者。`); } catch (e) {}
    }
  } else notifyDone_(job);
  Logger.log(`全部完成：${job.fileName}（${job.sessions.length} 場）`);

  if (job.mode === 'book') {
    // 教科書不做當日統整，核心重點已寫在每章最後
    return;
  }
  // 資料庫沒有日期欄位的目標、分到子頁面的筆記，不會做當日統整：檔案完成就直接補核心重點
  const noDate = ctxs.filter(c => !c.schema || !c.schema.dateProp);
  ctxs.forEach(c => job.sessions.forEach(s => {
    const pg = s.pages && s.pages[c.t.key];
    if (!pg || s.off[c.t.key]) return;
    if (noDate.indexOf(c) < 0 && !(s.routed && s.routed[c.t.key])) return;
    useTarget_(c.t);
    try { ensureKeyPoints_(c, pg.id, { title: s.title, speaker: s.speaker }); } catch (e) { if (e.kind === 'quota') throw e; Logger.log(`「${c.t.label}」核心重點失敗：` + e); }
  }));
  useTarget_(ctxs[0].t);
  if (!CONFIG.AUTO_RECONCILE_SAME_DAY) {
    // 不做當日統整時，檔案完成就補核心重點
    ctxs.filter(c => noDate.indexOf(c) < 0).forEach(c => job.sessions.forEach(s => {
      const pg = s.pages && s.pages[c.t.key];
      if (!pg || s.off[c.t.key]) return;
      try { ensureKeyPoints_(c, pg.id); } catch (e) { if (e.kind === 'quota') throw e; Logger.log('核心重點失敗：' + e); }
    }));
    useTarget_(ctxs[0].t);
  } else if (job.classDate) {
    const remaining = getSortedCandidateFiles_().some(c => c.classDate === job.classDate);
    if (remaining) {
      Logger.log(`${job.classDate} 還有檔案沒處理，全部做完再統整。`);
    } else {
      enqueueReconcileDate_(sp, job.classDate);
      if (elapsed_() < MAX_RUN_MS - 35000) processPendingReconciliations_(ctxs, sp);
    }
  }
}

// 處理紀錄（科務入口「📝 筆記」的清單用）：最近做好的筆記與失敗的檔案，存指令碼屬性，最多約 8 KB
const HISTORY_KEY = 'NOTE_HISTORY_V1';

// ---------- 會議清單與同批上傳（投影片筆記的會議名稱、日期；Lib.gs 的 findMeeting_） ----------
const MEETINGS_KEY = 'NOTE_MEETINGS_V1';
const BATCH_KEY = 'NOTE_BATCH_V1';

function loadMeetings_() {
  const v = loadJson_(PropertiesService.getScriptProperties(), MEETINGS_KEY, []);
  return Array.isArray(v) ? v : [];
}

function saveMeetings_(list) {
  saveJson_(PropertiesService.getScriptProperties(), MEETINGS_KEY, (list || []).slice(0, 100));
}

// 記住一場會議：已有（名稱或別名對得上）就補日期、把新寫法加成別名；沒有就新增。回傳清單裡的名稱
function rememberMeeting_(name, date, alias) {
  name = String(name || '').trim().slice(0, 40);
  if (!name || name === '待確認') return '';
  const list = loadMeetings_();
  let m = findMeeting_(name, list) || list.find(x => meetNorm_(x.n) === meetNorm_(name));
  if (!m) { m = { n: name, d: '', a: [] }; list.unshift(m); }
  if (!m.d && date) m.d = date;
  const al = String(alias || '').trim().slice(0, 40);
  if (al && meetNorm_(al).length >= 3 && meetNorm_(al) !== meetNorm_(m.n) && !(m.a || []).some(x => meetNorm_(x) === meetNorm_(al))) m.a = (m.a || []).concat(al).slice(0, 8);
  saveMeetings_(list);
  return m.n;
}

// 同一批上傳記下判斷出來的會議與日期（30 天後清掉）；upd 不給就只讀
function batchMemo_(batch, upd) {
  if (!batch) return {};
  const sp = PropertiesService.getScriptProperties();
  const all = loadJson_(sp, BATCH_KEY, {});
  if (!upd) return all[batch] || {};
  const now = Date.now();
  Object.keys(all).forEach(k => { if (!all[k].at || now - all[k].at > 30 * 864e5) delete all[k]; });
  const cur = all[batch] || {};
  all[batch] = { m: cur.m || upd.m || '', d: cur.d || upd.d || '', at: now };
  saveJson_(sp, BATCH_KEY, all);
  return all[batch];
}

// 上傳時（科務入口、表單）：選了會議就記住；沒填日期用會議的日期或同批檔名的日期；沒選會議用同批檔名找會議清單
function applyMeetingMeta_(meta, names) {
  meta.batch = 'b' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const list = loadMeetings_();
  const g = batchGuess_(names, list, Date.now());
  if (meta.meeting) {
    const m = findMeeting_(meta.meeting, list) || list.find(x => meetNorm_(x.n) === meetNorm_(meta.meeting));
    if (m) { meta.meeting = m.n; if (!meta.date && m.d) meta.date = m.d; }
  } else if (g.meeting) meta.meeting = g.meeting;
  if (!meta.date && g.date) meta.date = g.date;
  if (meta.meeting) rememberMeeting_(meta.meeting, meta.date);
  return meta;
}

function recordHistory_(job, fail) {
  try {
    const sp = PropertiesService.getScriptProperties();
    const old = loadJson_(sp, HISTORY_KEY, []);
    const base = { at: Date.now(), m: (job.meta && job.meta.email) || '', n: String(job.fileName || '').slice(0, 80) };
    const add = fail ? [Object.assign(base, { f: 1 })] : (job.sessions || []).map(s => {
      const u = {};
      Object.keys(s.pages || {}).forEach(k => { if (!(s.off || {})[k] && s.pages[k] && s.pages[k].url) u[k] = s.pages[k].url; });
      return Object.assign({}, base, { t: String(s.title || '').slice(0, 80), s: String(s.speaker || '').slice(0, 30), d: job.mode === 'book' && s.kind !== 'slides' ? '' : job.classDate || '',
        k: job.mode === 'book' ? s.kind || 'textbook' : 'audio', u: u });
    });
    let list = add.concat(Array.isArray(old) ? old : []).slice(0, 40);
    while (list.length > 1 && JSON.stringify(list).length > 8000) list.pop();
    saveJson_(sp, HISTORY_KEY, list);
    ['0', '1'].forEach(a => CacheService.getScriptCache().remove('nl:' + a));
  } catch (e) {
    Logger.log('處理紀錄沒有存到：' + e);
  }
}

function notifyDone_(job) {
  recordHistory_(job, false);
  const to = job.meta && job.meta.email;
  if (!to) return;
  try {
    const label = {};
    (CONFIG.NOTION_TARGETS || []).forEach(t => { label[t.key] = t.label; });
    const links = job.sessions.map(s => `・${s.title}${s.speaker ? `（${s.speaker}）` : ''}\n`
      + Object.keys(s.pages || {}).filter(k => !s.off[k] && s.pages[k].url).map(k => `  ${label[k] || k}：${s.pages[k].url}`).join('\n')).join('\n');
    const slides = job.mode === 'book' && job.sessions[0] && job.sessions[0].kind === 'slides';
    const book = job.mode === 'book' && !slides;
    const uns = (job.sessions[0] && job.sessions[0].unsure) || [];
    const unsLine = uns.length ? `⚠️ ${uns.join('、')}判斷不出來，先標成「待確認」（日期暫用上傳日）。請在 Notion 改「分類」和日期，或下次上傳時在「會議」欄選會議。` : '';
    if (unsLine) sendAlert_(`【課程筆記】${job.fileName} 的${uns.join('、')}待確認`, `${unsLine}\n上傳者：${to}`);
    MailApp.sendEmail(to, `【${book ? '教科書' : '課程'}筆記完成】${job.sessions[0] ? job.sessions[0].title : job.fileName}`, [
      ...(unsLine ? [unsLine, ''] : []),
      `你上傳的「${job.fileName}」已整理成 Notion 筆記：`, '', links, '',
      slides ? '筆記依投影片內容整理，原始簡報檔附在頁面最後。'
        : book ? '🖼️ 圖像描述的位置可以貼上 PDF 截圖；螢光筆是原文粗體與 Key Points。'
        : '同一天的筆記全部完成後，系統會再自動校對拆場、講者介紹與 Q&A 歸位，頁面連結可能會變動；找不到時請到資料庫依上課日期查看。',
      `筆記由 AI 依${slides ? '投影片' : book ? '原文' : '錄音'}整理，數據與劑量請以原始資料為準。`
    ].join('\n'));
  } catch (e) {
    Logger.log('通知信寄送失敗：' + e);
  }
}

// ---------- 失敗處理 ----------

function fileError_(msg) {
  const e = new Error(msg);
  e.kind = 'file';
  return e;
}

function systemError_(msg) {
  const e = new Error(msg);
  e.kind = 'system';
  return e;
}

function quotaError_(until) {
  const e = new Error('所有 Gemini 模型的額度都用完了');
  e.kind = 'quota';
  e.until = until || Date.now() + 3600e3;
  return e;
}

function handleFailure_(sp, label, err) {
  // 授權不完整（授權時有權限沒勾）：當成系統問題，訊息直接寫怎麼修
  if (err && /沒有呼叫|do not have permission to call|You do not have permission/i.test(String(err.message || err)) && /googleapis\.com\/auth/.test(String(err.message || err))) {
    err = systemError_('授權不完整：到 Apps Script 選 NotesUpdater → 執行 notesDiagnoseAuth，打開它印出的網址並「全部勾選」允許，再執行 resetErrorPause。原始錯誤：' + String(err.message || err).slice(0, 300));
  }
  const msg = String((err && err.stack) || err).slice(0, 1500);
  Logger.log(`處理失敗（${label}）：${msg}`);
  const br = loadJson_(sp, BREAKER_KEY, {});

  // 額度用完：自動暫停到重置時間，不用手動恢復；一天最多寄一次信
  if (err && err.kind === 'quota') {
    br.until = err.until;
    const day = Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd');
    if (br.quotaMailDay !== day) {
      br.quotaMailDay = day;
      sendAlert_(`【課程筆記】Gemini 額度用完，暫停到 ${fmtTime_(err.until)}`, [
        `處理中：${label}`, `會在 ${fmtTime_(err.until)}（台灣時間）之後自動接續，不需要手動處理。`,
        '用量：https://ai.dev/rate-limit'
      ].join('\n'));
    }
    saveJson_(sp, BREAKER_KEY, br);
    return;
  }

  // 檔案本身的問題：累計到上限就移到「失敗」，後面的檔案照常處理
  const job = loadJob_(sp);
  if (job && err.kind !== 'system') {
    job.fails = (job.fails || 0) + 1;
    job.lastError = msg.slice(0, 500);
    if (err.kind === 'file' || job.fails >= CONFIG.MAX_FILE_FAILS) {
      quarantine_(sp, job, msg);
      sp.deleteProperty(BREAKER_KEY);
      return;
    }
    saveJob_(sp, job);
  }

  br.failCount = (br.failCount || 0) + 1;
  br.lastError = msg.slice(0, 800);
  if (br.failCount >= CONFIG.MAX_SYSTEM_FAILS) {
    br.paused = true;
    br.pausedAt = fmtTime_(Date.now());
    sendAlert_(`【課程筆記已暫停】連續失敗 ${br.failCount} 次：${label}`, [
      '自動筆記連續發生錯誤，已暫停排程。', '', `檔案／階段：${label}`, '錯誤訊息：', msg, '',
      '排除問題後，在 Apps Script 選 resetErrorPause 執行即可恢復（要連同進度重來選 clearJobAndResume）。'
    ].join('\n'));
  }
  saveJson_(sp, BREAKER_KEY, br);
}

function quarantine_(sp, job, msg) {
  deleteGeminiFiles_(job);
  try {
    if (job.keep) throw new Error('資料夾捷徑裡的原檔不改名');
    const f = DriveApp.getFileById(job.handleId || job.fileId);   // 捷徑：改捷徑的名字，原檔不動
    f.setName('[失敗] ' + f.getName());
    const failedId = secretOrEmpty_('FAILED_FOLDER_ID');
    if (failedId) f.moveTo(DriveApp.getFolderById(failedId));
  } catch (e) {
    markDone_(job.fileId);   // 改不了名字（不是自己的檔案）：記在已處理清單，不再重試
  }
  sp.deleteProperty(JOB_KEY);
  recordHistory_(job, true);
  const body = [`「${job.fileName}」處理失敗，已標成 [失敗] 並略過，後面的檔案會繼續處理。`, '', '錯誤訊息：', msg.slice(0, 1000), '',
    '修正後把檔名前面的「[失敗] 」刪掉、放回待整理資料夾，就會重新處理。'].join('\n');
  sendAlert_(`【課程筆記】檔案處理失敗：${job.fileName}`, body);
  if (job.meta && job.meta.email) {
    try { MailApp.sendEmail(job.meta.email, `【課程筆記】「${job.fileName}」無法自動整理`, '你上傳的檔案無法自動整理成筆記（可能是格式、音質或長度問題），管理者已收到通知。'); } catch (e) {}
  }
}

function sendAlert_(subject, body) {
  try {
    const to = secretOrEmpty_('NOTIFY_EMAIL') || Session.getEffectiveUser().getEmail();
    if (to) MailApp.sendEmail(to, subject, body);
  } catch (e) {
    Logger.log('寄信失敗：' + e);
  }
}

// ================= Gemini 呼叫 =================
// 429 每分鐘上限：等 retryDelay（≤ 45 秒）再試一次；每日上限：記住到太平洋午夜才再用；limit: 0：30 天內不再試
// 500／503：等 5 秒重試一次；全部模型都卡在額度 → quotaError_（自動暫停到最早可用的時間）

function callGemini_(parts, opt) {
  opt = opt || {};
  const gc = { temperature: opt.temperature != null ? opt.temperature : 0.3, maxOutputTokens: CONFIG.MAX_OUTPUT_TOKENS };
  if (opt.mediaResolution) gc.mediaResolution = opt.mediaResolution;
  if (opt.schema) {
    gc.responseMimeType = 'application/json';
    gc.responseSchema = opt.schema;
  }
  const payload = JSON.stringify({ contents: [{ role: 'user', parts: parts }], generationConfig: gc });
  const sp = PropertiesService.getScriptProperties();
  const state = loadJson_(sp, MODEL_STATE_KEY, {});
  const now = Date.now();
  Object.keys(state).forEach(m => { if (state[m] < now) delete state[m]; });
  const models = candidateModels_(opt.tier).filter(m => !state[m]);
  if (!models.length) throw quotaError_(earliest_(state));

  let last = '';
  let quotaOnly = true;
  for (const m of models) {
    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = UrlFetchApp.fetch(`${GEM}/models/${m}:generateContent`, {
        method: 'post',
        contentType: 'application/json',
        headers: { 'x-goog-api-key': secret_('GEMINI_API_KEY') },
        payload: payload,
        muteHttpExceptions: true
      });
      const code = res.getResponseCode();
      const body = res.getContentText();
      if (code === 200) {
        const j = JSON.parse(body);
        const c = (j.candidates || [])[0] || {};
        const text = ((c.content && c.content.parts) || []).filter(p => p.text && !p.thought).map(p => p.text).join('').trim();
        const fr = c.finishReason || '';
        if (text) {
          saveJson_(sp, MODEL_STATE_KEY, state);
          Logger.log(`  ✓ ${m}（${opt.tag || ''}${fr && fr !== 'STOP' ? '，' + fr : ''}）`);
          return { text: text, finishReason: fr, model: m };
        }
        last = `[${m}] 空白回應 finishReason=${fr} ${(j.promptFeedback && j.promptFeedback.blockReason) || ''}`;
        quotaOnly = false;
        break;
      }
      last = `[${m}] ${code} ${body.slice(0, 300)}`;
      if (code === 429) {
        const q = parseGeminiError_(code, body);
        if (q.kind === 'zero') { state[m] = now + 30 * 864e5; Logger.log(`  ${m} 免費版不能用（limit: 0），30 天內略過。`); break; }
        if (q.kind === 'day') { state[m] = nextPacificMidnightMs_(Date.now()) + 60e3; Logger.log(`  ${m} 今日額度用完，${fmtTime_(state[m])} 後再用。`); break; }
        const wait = Math.ceil((q.retrySec || 20) + 1);
        if (attempt === 1 && wait <= 45 && elapsed_() + wait * 1000 < MAX_RUN_MS + 60000) {
          Logger.log(`  ${m} 每分鐘上限，等 ${wait} 秒再試。`);
          Utilities.sleep(wait * 1000);
          continue;
        }
        state[m] = Date.now() + Math.max(wait, 60) * 1000;
        break;
      }
      quotaOnly = false;
      if ((code === 500 || code === 503 || code === 504) && attempt === 1) {
        Logger.log(`  ${m} 伺服器忙碌（${code}），5 秒後重試。`);
        Utilities.sleep(5000);
        continue;
      }
      if (code === 404) state[m] = now + 7 * 864e5;   // 模型下架或改名
      Logger.log(`  ${m} 無法使用（${code}），換下一個。`);
      break;
    }
  }
  saveJson_(sp, MODEL_STATE_KEY, state);
  if (quotaOnly) throw quotaError_(earliest_(state));
  throw new Error('所有模型都失敗：' + last);
}

function earliest_(state) {
  const v = Object.keys(state).map(k => state[k]).filter(x => x > Date.now());
  return v.length ? Math.min.apply(null, v) : Date.now() + 3600e3;
}

function candidateModels_(tier) {
  const q = CONFIG.MODELS_QUALITY || [];
  const b = CONFIG.MODELS_BULK || [];
  const list = tier === 'quality' ? q.concat(b) : b.concat(q);
  if (CONFIG.AUTO_DISCOVER_MODELS) discoverModels_().forEach(m => list.push(m));
  return Array.from(new Set(list)).slice(0, 10);
}

function discoverModels_() {
  const cache = CacheService.getScriptCache();
  const hit = cache.get('NOTE_MODELS_V1');
  if (hit) return JSON.parse(hit);
  let names = [];
  try {
    const res = UrlFetchApp.fetch(`${GEM}/models?pageSize=200`, { headers: { 'x-goog-api-key': secret_('GEMINI_API_KEY') }, muteHttpExceptions: true });
    if (res.getResponseCode() === 200) {
      const blocked = /(embedding|imagen|veo|tts|robotics|computer-use|image|omni|neon|carbon|argon|genie|lyria|banana|live|transcribe|translate|pro|preview-\d{2}-\d{2}|exp)/i;
      names = (JSON.parse(res.getContentText()).models || [])
        .filter(m => (m.supportedGenerationMethods || []).indexOf('generateContent') >= 0)
        .map(m => m.name.replace('models/', ''))
        .filter(n => /^gemini-/i.test(n) && /flash/i.test(n) && !blocked.test(n))
        .reverse();
    }
  } catch (e) {
    Logger.log('略過自動查詢模型：' + e);
  }
  cache.put('NOTE_MODELS_V1', JSON.stringify(names), 6 * 3600);
  return names;
}

// ================= Notion =================

function notion_(method, path, body) {
  for (let attempt = 0; attempt < 4; attempt++) {
    const opt = { method: method, headers: { Authorization: 'Bearer ' + secret_(NT.prefix + '_TOKEN'), 'Notion-Version': '2022-06-28' }, muteHttpExceptions: true };
    if (body !== undefined) {
      opt.contentType = 'application/json';
      opt.payload = JSON.stringify(body);
    }
    const res = UrlFetchApp.fetch(NOTION + path, opt);
    const code = res.getResponseCode();
    if (code >= 200 && code < 300) return JSON.parse(res.getContentText());
    if (code === 401 && attempt === 0 && refreshNotionToken_()) continue;   // OAuth token 過期
    if ((code === 429 || code === 409 || code >= 500) && attempt < 3) {
      const h = res.getHeaders();
      const ra = +(h['Retry-After'] || h['retry-after'] || 0);
      Utilities.sleep(Math.max(ra * 1000, 1500 * (attempt + 1)));
      continue;
    }
    const e = new Error(`Notion ${method.toUpperCase()} ${path} → ${code}：${res.getContentText().slice(0, 500)}`);
    e.code = code;
    if (code === 401 || code === 403) e.kind = 'system';
    throw e;
  }
}

function normalizeNotionId_(id) {
  return String(id || '').replace(/-/g, '').trim().toLowerCase();
}

function resolveNotionDatabase_(idOverride, propName) {
  const key = propName || NT.prefix + '_DATABASE_ID';
  const id = idOverride || secretOrEmpty_(key);
  if (!id) throw systemError_(`指令碼屬性缺少 ${key}`);
  try {
    return notion_('get', `/databases/${id}`);
  } catch (e) {
    if (e.code === 401) throw systemError_(`「${NT.label}」的 Notion token 無效或已撤銷（${NT.prefix}_TOKEN）。`);
    if (e.code === 404) throw systemError_(`找不到「${NT.label}」的 Notion 資料庫：請在資料庫右上角「⋯ → Connections」加入這個 connection（OAuth 授權時要勾選這個資料庫），並確認 ${key}。`);
    throw e;
  }
}

function resolveDatabaseSchema_(props) {
  const keys = Object.keys(props);
  const titleProp = keys.find(k => props[k].type === 'title') || CONFIG.NOTION_TITLE_PROP || 'Name';
  let dateProp = null;
  if (CONFIG.NOTION_DATE_PROP && props[CONFIG.NOTION_DATE_PROP] && props[CONFIG.NOTION_DATE_PROP].type === 'date') dateProp = CONFIG.NOTION_DATE_PROP;
  else dateProp = keys.find(k => props[k].type === 'date') || null;

  const speakerName = findPropByCandidates_(props, [CONFIG.NOTION_SPEAKER_PROP, 'Speaker', 'speaker', 'spearker', '講者', '主講', '講師', 'VS'], ['multi_select', 'select', 'rich_text']);
  const speakerProp = speakerName ? { name: speakerName, type: props[speakerName].type } : null;
  let tagsName = findPropByCandidates_(props, [CONFIG.NOTION_TAGS_PROP, '分類', '類別', '分類標籤', '標籤', 'Tags', 'Category'], ['multi_select', 'select'], speakerName);
  if (!tagsName) tagsName = keys.find(k => k !== speakerName && ['multi_select', 'select'].indexOf(props[k].type) >= 0) || null;
  const tagsProp = tagsName ? { name: tagsName, type: props[tagsName].type } : null;
  const srcName = CONFIG.NOTION_SOURCE_PROP && props[CONFIG.NOTION_SOURCE_PROP] && props[CONFIG.NOTION_SOURCE_PROP].type === 'url' ? CONFIG.NOTION_SOURCE_PROP : null;
  return { titleProp: titleProp, dateProp: dateProp, speakerProp: speakerProp, tagsProp: tagsProp, sourceProp: srcName };
}

function findPropByCandidates_(props, candidates, allowedTypes, excludeName) {
  const keys = Object.keys(props);
  for (const cand of candidates) {
    if (!cand) continue;
    const k = keys.find(x => x !== excludeName && x.toLowerCase() === String(cand).toLowerCase() && allowedTypes.indexOf(props[x].type) >= 0);
    if (k) return k;
  }
  return null;
}

// dbProps（選填）：資料庫的欄位定義。選單欄位已經有選項時，只填對得上的選項（不新增）
// extra（選填）：{ newTags: [會議名稱]（沒有這個選項也新增）, newSpeaker: true（講者對不上既有選項就新增） }
function buildProps_(schema, title, classDate, tags, speaker, sourceUrl, dbProps, extra) {
  extra = extra || {};
  const opts = name => {
    const p = dbProps && dbProps[name];
    const o = p && ((p.select && p.select.options) || (p.multi_select && p.multi_select.options));
    return o && o.length ? o.map(x => x.name) : null;
  };
  const p = { [schema.titleProp]: { title: [{ text: { content: String(title).slice(0, 200) } }] } };
  if (schema.dateProp && classDate) p[schema.dateProp] = { date: { start: classDate } };
  if (schema.tagsProp) {
    const o = opts(schema.tagsProp.name);
    let list = o ? (tags || []).map(t => matchOption_(t, o, CONFIG.TAG_ALIASES)).filter(Boolean) : (tags || []);
    (extra.newTags || []).forEach(t => { const m = o ? matchOption_(t, o) : ''; const v = m || t; if (v && list.indexOf(v) < 0) list = [v].concat(list); });
    const v = buildTagsPayload_(list, schema.tagsProp.type);
    if (v) p[schema.tagsProp.name] = v;
  }
  if (schema.speakerProp && speaker) {
    speaker = String(speaker).replace(/\s+(醫師|醫生|主任|教授|副院長|院長)$/, '$1');   // 「江元宏 醫師」→「江元宏醫師」，和既有選項一致
    const o = schema.speakerProp.type === 'rich_text' ? null : opts(schema.speakerProp.name);
    const sp = o ? (matchOption_(speaker, o) || (extra.newSpeaker ? speaker : '')) : speaker;
    const v = sp ? buildSingleValuePayload_(sp, schema.speakerProp.type) : null;
    if (v) p[schema.speakerProp.name] = v;
  }
  if (schema.sourceProp && sourceUrl) p[schema.sourceProp] = { url: sourceUrl };
  return p;
}

function buildTagsPayload_(tags, type) {
  const list = (tags || []).map(t => String(t).replace(/,/g, '').trim()).filter(Boolean).slice(0, 5);
  if (!list.length) return null;
  if (type === 'select') return { select: { name: list[0] } };
  return { multi_select: list.map(name => ({ name: name })) };
}

function buildSingleValuePayload_(text, type) {
  const clean = String(text).replace(/,/g, '').trim();
  if (!clean) return null;
  if (type === 'rich_text') return { rich_text: [{ text: { content: clean } }] };
  if (type === 'select') return { select: { name: clean } };
  return { multi_select: [{ name: clean }] };
}

function isPropEmpty_(prop) {
  if (!prop) return false;
  if (prop.rich_text) return prop.rich_text.length === 0;
  if (prop.select !== undefined) return !prop.select;
  if (prop.multi_select) return prop.multi_select.length === 0;
  if (prop.date !== undefined) return !prop.date;
  return false;
}

function extractPropPlainText_(prop) {
  if (!prop) return '';
  if (prop.title) return prop.title.map(t => t.plain_text).join('').trim();
  if (prop.rich_text) return prop.rich_text.map(t => t.plain_text).join('').trim();
  if (prop.select) return prop.select.name || '';
  if (prop.multi_select) return prop.multi_select.map(m => m.name).join(', ');
  return '';
}

function updateEmptyProps_(page, schema, job, s) {
  const props = page.properties || {};
  const patch = {};
  if (schema.dateProp && isPropEmpty_(props[schema.dateProp])) patch[schema.dateProp] = { date: { start: job.classDate } };
  if (schema.tagsProp && isPropEmpty_(props[schema.tagsProp.name])) {
    const v = buildTagsPayload_(s.tags, schema.tagsProp.type);
    if (v) patch[schema.tagsProp.name] = v;
  }
  if (schema.speakerProp && s.speaker && isPropEmpty_(props[schema.speakerProp.name])) {
    const v = buildSingleValuePayload_(s.speaker, schema.speakerProp.type);
    if (v) patch[schema.speakerProp.name] = v;
  }
  if (Object.keys(patch).length) notion_('patch', `/pages/${page.id}`, { properties: patch });
}

function fetchNotionPage_(pageId) {
  try {
    const p = notion_('get', `/pages/${pageId}`);
    return p.archived || p.in_trash ? null : p;
  } catch (e) {
    if (e.code === 404) return null;
    throw e;
  }
}

function findPageByTitle_(dbId, titleProp, title) {
  const j = notion_('post', `/databases/${dbId}/query`, { filter: { property: titleProp, title: { equals: title } }, page_size: 1 });
  return (j.results || [])[0] || null;
}

function getSameDayNotionPages_(dbId, schema, classDate) {
  const body = { page_size: 20 };
  if (schema.dateProp && classDate) body.filter = { property: schema.dateProp, date: { equals: classDate } };
  else body.sorts = [{ timestamp: 'last_edited_time', direction: 'descending' }];
  let res;
  try { res = notion_('post', `/databases/${dbId}/query`, body); } catch (e) { return []; }
  return (res.results || []).map(page => {
    const props = page.properties || {};
    return {
      id: page.id,
      title: extractPropPlainText_(props[schema.titleProp]) || '（未命名）',
      speaker: schema.speakerProp ? extractPropPlainText_(props[schema.speakerProp.name]) : '',
      tags: schema.tagsProp ? extractPropPlainText_(props[schema.tagsProp.name]) : ''
    };
  });
}

function createNotionPage_(dbId, properties, blocks) {
  const batches = batchBlocks_(blocks || []);
  const page = notion_('post', '/pages', { parent: { database_id: dbId }, properties: properties, children: batches[0] || [] });
  batches.slice(1).forEach(b => {
    notion_('patch', `/blocks/${page.id}/children`, { children: b });
    Utilities.sleep(350);
  });
  return page;
}

function appendBlocks_(pageId, blocks) {
  batchBlocks_(blocks || []).forEach(b => {
    notion_('patch', `/blocks/${pageId}/children`, { children: b });
    Utilities.sleep(350);
  });
}

function archiveNotionPage_(pageId) {
  try { notion_('patch', `/pages/${pageId}`, { archived: true }); } catch (e) { Logger.log(`封存失敗（${pageId}）：${e}`); }
}

// ================= 小工具 =================

function secretOrEmpty_(k) {
  return (PropertiesService.getScriptProperties().getProperty(k) || '').trim();
}

function secret_(k) {
  const v = secretOrEmpty_(k);
  if (!v) throw systemError_(`指令碼屬性缺少 ${k}（Apps Script 專案設定 → 指令碼屬性）`);
  return v;
}

function loadJson_(sp, key, def) {
  const raw = sp.getProperty(key);
  if (!raw) return def;
  try { return JSON.parse(raw); } catch (e) { return def; }
}

function saveJson_(sp, key, obj) {
  sp.setProperty(key, JSON.stringify(obj));
}

function loadJob_(sp) {
  const job = loadJson_(sp, JOB_KEY, null);
  if (!job) return null;
  if (Date.now() - (job.createdAt || 0) > 7 * 864e5) {
    Logger.log('進度超過 7 天沒完成，清除。');
    deleteGeminiFiles_(job);
    sp.deleteProperty(JOB_KEY);
    return null;
  }
  return job;
}

// 指令碼屬性單一值上限約 9 KB：太大時縮短 Task 標題
function saveJob_(sp, job) {
  let s = JSON.stringify(job);
  if (s.length > 8500 && job.sessions) {
    job.sessions.forEach(x => x.tasks.forEach(t => { if (t.sec) t.sec = t.sec.slice(0, 60); }));
    s = JSON.stringify(job);
  }
  if (s.length > 8500 && job.sessions) {
    job.sessions.forEach(x => x.tasks.forEach(t => { t.t = t.t.slice(0, 20); if (t.sec) t.sec = t.sec.slice(0, 24); }));
    s = JSON.stringify(job);
  }
  sp.setProperty(JOB_KEY, s);
}

function headerOf_(res, name) {
  const h = res.getAllHeaders();
  const k = Object.keys(h).find(x => x.toLowerCase() === name.toLowerCase());
  return k ? [].concat(h[k])[0] : '';
}

function fmtTime_(ms) {
  return Utilities.formatDate(new Date(ms), Session.getScriptTimeZone(), 'yyyy-MM-dd HH:mm');
}

function log_(msg) {
  Logger.log(msg);
}
