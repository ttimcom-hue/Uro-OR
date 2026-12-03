// ================= 教科書／論文／指引 PDF → Notion 筆記 =================
// 和錄音筆記共用排程、Gemini 呼叫、Notion 寫入與失敗處理（Notes.gs），這裡只放 PDF 筆記專用的步驟。
// 哪些 PDF 走這裡：BOOK_FOLDER_ID 資料夾的 PDF（AI 判斷類型），或檔名開頭標 [書]／[paper]／[指引] 等的 PDF（見 Lib.gs 的 BOOK_KINDS）。
// 階段：prepare（上傳 PDF 到 Gemini、建圖片索引）→ outline（結構導覽）→ dest（決定寫到哪一頁）→ notes（逐 Task 細節萃取 → 補漏檢查 → 貼圖 → 寫入；最後核心重點）→ finish
// 和原本 NotebookLM 手動流程的對應：
//   1. 結構導覽 → BOOK_OUTLINE（程式記住每個 Task 的頁碼與章節，不用手動改 Task 編號）
//   2. 細節萃取 → BOOK_DETAIL（每個 Task 一次；同一個大標題只出現一次 H1；流程圖轉成步驟／表格）
//   3. 人工作業：粗體字螢光筆 → 原文粗體用 ==…== 自動轉螢光筆；漏抓的粗體字、沒做的表格 → BOOK_CHECK 自動補在 Task 最後
//      圖片 → PDF 內嵌的 JPEG 圖自動貼在對應的 🖼️ 圖像描述後面（向量圖、流程圖拆不出來，靠文字筆記）
//   4. 核心重點 → BOOK_KEYPOINTS（提取 Key Points／Summary 框格，整段加螢光筆）
//
// 寫到哪裡（每個 Notion 目標各自設定，指令碼屬性；前綴＝NOTION 或 NOTION_DEPT，類型＝TEXTBOOK／PAPER／GUIDELINE）：
//   1. 前綴_類型_PAGE_ID（或通用的 前綴_PDF_PAGE_ID）：上層頁面，例如「泌尿醫學知識庫」。
//      先在底下找「書／學會／研究類型」那一頁（Campbell Urology、EAU guideline、RCTs…），
//      教科書再在那頁裡（含 toggle、欄位裡的分頁）找對應章節的分頁寫進去；找不到就新建「Ch N : 標題」分頁；論文、指引每份新建一個分頁
//   2. 前綴_類型_DATABASE_ID（或通用的 前綴_BOOK_DATABASE_ID）：資料庫，一份一筆，填日期
//   3. 都沒設：寫進課程筆記資料庫，不填日期（當日統整才不會和同一天的課程混在一起）

const BOOK_KIND_LABEL = { textbook: '教科書', paper: '論文', guideline: '指引', slides: '投影片' };

function bookInfo_(kind) {
  return { kind: 'book', bookKind: kind || '', mimeType: 'application/pdf', label: (BOOK_KIND_LABEL[kind] || '教科書／論文／指引') + ' PDF' };
}

// 簡報檔（.pptx、Google 簡報）先轉成 PDF：之後 Gemini、拆圖都用這份 PDF
function pdfIdOf_(job) {
  return job.pdfId || job.fileId;
}

// 簡報 → PDF（存在「已處理」資料夾，回傳檔案 ID）。Office 檔先用 Drive 轉成 Google 簡報，再匯出 PDF，暫存的 Google 簡報會刪掉
function slidesToPdf_(fileId) {
  const src = DriveApp.getFileById(fileId);
  let gid = fileId;
  let temp = '';
  if (src.getMimeType() !== 'application/vnd.google-apps.presentation') {
    const r = UrlFetchApp.fetch(`https://www.googleapis.com/drive/v3/files/${fileId}/copy?supportsAllDrives=true`, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      // 暫存檔放「已處理」資料夾：不指定的話會放在原檔旁邊（待整理資料夾），被當成新檔案
      payload: JSON.stringify({ name: '轉檔暫存_' + src.getName(), mimeType: 'application/vnd.google-apps.presentation', parents: [secret_('PROCESSED_FOLDER_ID')] }),
      muteHttpExceptions: true
    });
    if (r.getResponseCode() !== 200) throw fileError_(`簡報轉檔失敗（${r.getResponseCode()}）：檔案可能損壞、有密碼或超過 100 MB。${r.getContentText().slice(0, 200)}`);
    gid = temp = JSON.parse(r.getContentText()).id;
  }
  try {
    const pdf = DriveApp.getFileById(gid).getAs('application/pdf');
    pdf.setName('投影片PDF_' + src.getName().replace(/\.[^/.]+$/, '') + '.pdf');
    const out = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID')).createFile(pdf);
    Logger.log(`簡報已轉成 PDF：${out.getName()}（${(out.getSize() / 1048576).toFixed(1)} MB）`);
    return out.getId();
  } finally {
    if (temp) { try { DriveApp.getFileById(temp).setTrashed(true); } catch (e) {} }
  }
}

// ---------- prepare ----------

function prepareBook_(job) {
  if (job.info.convert && !job.pdfId) job.pdfId = slidesToPdf_(job.fileId);
  const f = DriveApp.getFileById(pdfIdOf_(job));
  if (f.getSize() > (CONFIG.BOOK_MAX_MB || 50) * 1024 * 1024) throw fileError_(`PDF 超過 ${CONFIG.BOOK_MAX_MB || 50} MB，請先拆成單章`);
  if (CONFIG.BOOK_IMAGES !== false && !job.imgFile) buildImageIndex_(job, f);
  job.gem = uploadDriveFileToGemini_(pdfIdOf_(job), 'application/pdf', f.getSize(), f.getName());
  job.stage = 'outline';
}

// 圖片索引，存成「已處理」資料夾裡的 JSON：
//   1. BOOK_IMAGE_FOLDER_ID 底下有和 PDF 同名（或同章號）的資料夾，裡面是事先拆好的 p8_img0.jpeg → 直接用（含 PNG）
//   2. 否則從 PDF 拆出內嵌的 JPEG 圖（記位移，貼圖時從 Drive 讀出原圖）
function buildImageIndex_(job, f) {
  try {
    let idx = imageIndexFromFolder_(job);
    if (!idx) {
      if (f.getSize() > (CONFIG.BOOK_IMAGE_MAX_MB || 30) * 1024 * 1024) { Logger.log('PDF 太大，不從 PDF 拆圖。'); return; }
      idx = pdfImageIndex_(f.getBlob().getDataAsString('ISO-8859-1'), { minPx: CONFIG.BOOK_IMAGE_MIN_PX || 150 });
      Logger.log(`PDF ${idx.pages} 頁，拆出 ${idx.images.length} 張可以貼的圖。`);
    }
    idx.used = [];
    const folder = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID'));
    job.imgFile = folder.createFile(`圖片索引_${job.fileName.replace(/\.[^/.]+$/, '')}.json`, JSON.stringify(idx), 'application/json').getId();
  } catch (e) {
    Logger.log('建立圖片索引失敗，這份不自動貼圖：' + e);
  }
}

function imageIndexFromFolder_(job) {
  const rootId = secretOrEmpty_('BOOK_IMAGE_FOLDER_ID');
  if (!rootId) return null;
  const base = baseNameKey_(stripBookMark_(job.fileName));
  const no = chapterNo_(stripBookMark_(job.fileName));
  let byNo = null;
  let hit = null;
  const it = DriveApp.getFolderById(rootId).getFolders();
  while (it.hasNext()) {
    const d = it.next();
    const nm = d.getName();
    if (baseNameKey_(nm) === base) { hit = d; break; }
    if (!byNo && no && chapterNo_(nm) === no) byNo = d;
  }
  hit = hit || byNo;
  if (!hit) { Logger.log('圖片資料夾裡沒有對應這份 PDF 的資料夾，改從 PDF 拆圖。'); return null; }
  const shift = 1 - (CONFIG.BOOK_IMAGE_PAGE_BASE == null ? 1 : CONFIG.BOOK_IMAGE_PAGE_BASE);
  const maxB = (CONFIG.BOOK_IMAGE_MAX_UPLOAD_MB || 5) * 1024 * 1024;
  const images = [];
  const fit = hit.getFiles();
  while (fit.hasNext()) {
    const f = fit.next();
    const info = imageFileInfo_(f.getName());
    if (!info || f.getSize() > maxB) continue;
    images.push({ p: info.p + shift, k: info.k, id: f.getId(), mime: info.mime });
  }
  images.sort((a, b) => a.p - b.p || a.k - b.k);
  if (!images.length) { Logger.log(`圖片資料夾「${hit.getName()}」是空的，改從 PDF 拆圖。`); return null; }
  Logger.log(`用圖片資料夾「${hit.getName()}」：${images.length} 張圖。`);
  return { pages: 0, images: images.map(x => ({ p: x.p, id: x.id, mime: x.mime })) };
}

function readImageIndex_(job) {
  if (!job.imgFile) return null;
  try { return JSON.parse(DriveApp.getFileById(job.imgFile).getBlob().getDataAsString('UTF-8')); } catch (e) { return null; }
}

// Gemini 暫存檔 46 小時後失效：失效就重傳
function bookPdfPart_(job) {
  if (!geminiFileValid_(job.gem)) {
    const f = DriveApp.getFileById(pdfIdOf_(job));
    job.gem = uploadDriveFileToGemini_(pdfIdOf_(job), 'application/pdf', f.getSize(), f.getName());
  }
  return { file_data: { mime_type: 'application/pdf', file_uri: job.gem.uri } };
}

// ---------- outline：結構導覽（Task Blocks） ----------

function planBook_(job) {
  const hintKind = job.info.bookKind || '';
  const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_OUTLINE, {
    TASK_WORDS: CONFIG.BOOK_TASK_WORDS || 2000,
    CATEGORIES: CONFIG.UROLOGY_CATEGORIES.join(', '),
    KIND_HINT: hintKind === 'slides' ? '（使用者已指定是 slides：課程或演講投影片）' : hintKind ? `（使用者已指定是 ${hintKind}）` : ''
  }) }], { tier: 'quality', schema: SCHEMAS.BOOK_OUTLINE, temperature: 0.2, tag: '結構導覽' });
  let o = {};
  try { o = parseJsonLoose_(r.text) || {}; } catch (e) { throw new Error('結構導覽 JSON 解析失敗：' + e); }
  const pages = Math.round(+o.total_pages || 0);
  if (CONFIG.BOOK_MAX_PAGES && pages > CONFIG.BOOK_MAX_PAGES) {
    throw fileError_(`PDF 有 ${pages} 頁，超過 ${CONFIG.BOOK_MAX_PAGES} 頁：請先拆成單章再上傳（每個 Task 都要附上整份 PDF，太大會很快用完額度）`);
  }
  const tasks = normalizeBookTasks_(o.tasks, pages);
  if (!tasks.length) throw fileError_('無法拆解這份 PDF 的結構（可能是掃描圖片、沒有文字）');

  const kind = normBookKind_(hintKind || o.doc_type);
  const fm = parseFilenameMeta_(stripBookMark_(job.fileName));
  const allowed = CONFIG.UROLOGY_CATEGORIES;
  const userTags = (job.meta.tags && job.meta.tags.length) ? job.meta.tags : fm.userTags.filter(t => allowed.indexOf(t) >= 0);
  const aiTags = (o.tags || []).map(String).filter(t => allowed.indexOf(t) >= 0);
  const docTitle = String(o.doc_title || o.chapter_title || '').replace(/^#+\s*/, '').trim();
  // 章號：檔名（例如 Chapter (9).pdf）優先，其次 AI 讀到的章號
  const chapterNo = kind === 'textbook' ? (chapterNo_(stripBookMark_(job.fileName)) || Math.max(0, Math.round(+o.chapter_number || 0))) : 0;
  const base = job.meta.title || docTitle || fm.userTitle || fm.rawBaseName;
  job.sessions = [{
    title: (chapterNo && !job.meta.title ? fill_(CONFIG.BOOK_CHAPTER_TITLE || 'Ch {{N}} : {{TITLE}}', { N: chapterNo, TITLE: base.replace(/^(?:chapter|ch\.?)\s*\d+\s*[:：.\-]?\s*/i, '') }) : base).slice(0, 120),
    docTitle: (docTitle || base).slice(0, 120),
    kind: kind,
    chapter: chapterNo,
    book: String(o.book_title || '').slice(0, 80),
    cite: kind === 'paper' ? String(o.short_cite || '').slice(0, 120) : '',
    speaker: kind === 'slides' ? (job.meta.speaker || String(o.speaker || '').trim()).slice(0, 60) : '',
    tags: userTags.length ? userTags : aiTags,
    merge: '',
    pages: {},
    off: {},
    dest: {},
    tasks: tasks,
    next: 0,
    kp: false,
    h1: ''
  }];
  // BOOK_DETAIL_CHAPTERS 有列章號時：不在清單的教科書章節跳過 ③④（細節萃取、補漏檢查），只做 ⑥ 核心重點與 ⑦ 考點卡
  const only = (CONFIG.BOOK_DETAIL_CHAPTERS || []).map(Number).filter(n => n > 0);
  if (only.length && kind === 'textbook' && only.indexOf(chapterNo) < 0) {
    job.sessions[0].next = tasks.length;
    job.sessions[0].lite = true;
    Logger.log(`Ch ${chapterNo || '?'} 不在 BOOK_DETAIL_CHAPTERS，跳過細節萃取，只做核心重點與考點卡。`);
  }
  job.totalPages = pages;
  job.cur = 0;
  job.stage = 'dest';
  Logger.log(`結構導覽完成：${BOOK_KIND_LABEL[kind]}「${job.sessions[0].title}」${pages ? pages + ' 頁，' : ''}${tasks.length} 個 Task｜`
    + tasks.map((t, i) => `${i + 1}. ${t.t}（p.${t.f}–${t.e}）`).join('；').slice(0, 600));
}

// ---------- dest：決定每個 Notion 目標寫到哪裡 ----------

function planBookDest_(job, ctxs) {
  const s = job.sessions[0];
  ctxs.forEach((c, i) => {
    const k = c.t.key;
    if (s.dest[k] || s.off[k]) return;
    useTarget_(c.t);
    let d;
    try {
      d = resolveBookDest_(s, c);
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
      return;
    }
    const mode = CONFIG.BOOK_EXISTING_PAGE || 'skip';
    if (d.type === 'page' && d.hasContent && mode === 'quiz' && bookQuizOn_(s)) {
      // 補做模式：已有筆記的章節只補考點卡（接在頁面最後）；已經有「🧠 考點卡」就略過
      if (pageHasQuiz_(d.id)) {
        Logger.log(`「${c.t.label}」的「${d.title}」已經有考點卡，略過。`);
        if (i === 0) { job.skipped = `「${d.title}」已經有考點卡`; return; }
        s.off[k] = 1;
        return;
      }
      d.quizOnly = true;
    } else if (d.type === 'page' && d.hasContent && mode !== 'append') {
      Logger.log(`「${c.t.label}」的「${d.title}」已經有筆記，略過（要接在後面寫就把 CONFIG.BOOK_EXISTING_PAGE 改成 'append'；只補考點卡用 'quiz'）。`);
      if (i === 0) { job.skipped = `「${d.title}」已經有筆記`; return; }
      s.off[k] = 1;
      return;
    }
    if (i > 0 && s.quizOnly && !d.quizOnly) {
      // 主要目標只補考點卡：其他目標沒有同一份舊筆記，不寫（避免那邊只有考點卡）
      Logger.log(`「${c.t.label}」沒有這章的舊筆記，只補考點卡時不寫。`);
      s.off[k] = 1;
      return;
    }
    if (i === 0 && d.quizOnly) {
      s.quizOnly = true;
      s.next = s.tasks.length;   // 不做 ③④⑤ 細節萃取、補漏、貼圖
      s.kp = true;               // 舊筆記已有核心重點
      bookQuizCount_(1);
    }
    s.dest[k] = d;
    Logger.log(`「${c.t.label}」寫到：${d.type === 'page' ? `既有分頁「${d.title}」` : d.type === 'child' ? `新分頁（建在「${d.under}」底下）` : '資料庫'}`);
  });
  useTarget_(ctxs[0].t);
  if (s.quizOnly) Logger.log(`「${s.title}」已有筆記：只補考點卡（BOOK_EXISTING_PAGE: 'quiz'）。`);
  job.stage = job.skipped ? 'finish' : 'notes';
}

// 頁面裡有沒有「🧠 考點卡」標題（只看最上層區塊）
function pageHasQuiz_(pageId) {
  let cursor = '';
  for (let n = 0; n < 30; n++) {
    const j = notion_('get', `/blocks/${pageId}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
    const hit = (j.results || []).some(b => /^heading_[123]$/.test(b.type)
      && ((b[b.type] && b[b.type].rich_text) || []).map(r => r.plain_text || (r.text && r.text.content) || '').join('').indexOf('考點卡') >= 0);
    if (hit) return true;
    if (!j.has_more || !j.next_cursor) return false;
    cursor = j.next_cursor;
  }
  return false;
}

// 'quiz' 模式每天最多補做 BOOK_QUIZ_BATCH 份（避免 Gemini 額度用完）。add＝1 記一份；回傳今天已經補了幾份
function bookQuizCount_(add) {
  const sp = PropertiesService.getScriptProperties();
  const today = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  let st = {};
  try { st = JSON.parse(sp.getProperty('BOOK_QUIZ_DAY') || '{}'); } catch (e) {}
  if (st.d !== today) st = { d: today, n: 0 };
  if (add) { st.n += add; sp.setProperty('BOOK_QUIZ_DAY', JSON.stringify(st)); }
  return st.n;
}

function bookQuizBatchFull_() {
  return CONFIG.BOOK_EXISTING_PAGE === 'quiz' && bookQuizCount_(0) >= (CONFIG.BOOK_QUIZ_BATCH || 5);
}

function resolveBookDest_(s, c) {
  const K = s.kind.toUpperCase();
  const pre = c.t.prefix;
  const slides = s.kind === 'slides';
  // 投影片是課程筆記：預設寫進課程筆記資料庫、填上課日期與講者；不走知識庫的 PDF_PAGE_ID／BOOK_DATABASE_ID
  const parent = secretOrEmpty_(`${pre}_${K}_PAGE_ID`) || (slides ? '' : secretOrEmpty_(`${pre}_PDF_PAGE_ID`));
  if (parent) {
    const top = listChildPages_(parent);
    // 「書／學會／研究類型」那一頁：Campbell Urology、EAU guideline、Phase III RCTs…；上層頁面本身就是那一頁時直接用
    const box = s.book ? matchContainerPage_(top.pages, s.book) : null;
    const home = box ? { id: box.id, title: box.title, list: listChildPages_(box.id) } : { id: parent, title: '指定的上層頁面', list: top };
    if (s.kind === 'textbook') {
      const hit = matchChapterPage_(home.list.pages, s.chapter, s.docTitle);
      if (hit) return { type: 'page', id: hit.id, title: hit.title, hasContent: pageHasContent_(hit.id) };
    } else {
      const same = home.list.pages.find(p => titleSimilarity_(p.title, s.docTitle) >= 0.9 && titleWords_(s.docTitle).length >= 3);
      if (same) return { type: 'page', id: same.id, title: same.title, hasContent: pageHasContent_(same.id) };
    }
    return childDest_(home.id, home.list, home.title);
  }
  const dbId = secretOrEmpty_(`${pre}_${K}_DATABASE_ID`) || (slides ? '' : secretOrEmpty_(`${pre}_BOOK_DATABASE_ID`));
  if (dbId) {
    const db = resolveNotionDatabase_(dbId, `${pre}_${K}_DATABASE_ID`);
    return { type: 'db', dbId: db.id, date: 1 };
  }
  if (!c.dbId) throw systemError_(`「${c.t.label}」沒有設 ${pre}_${K}_PAGE_ID／${pre}_PDF_PAGE_ID，也沒有資料庫可以寫`);
  return { type: 'db', dbId: c.dbId, date: slides ? 1 : 0 };
}

// 新分頁：上層頁面裡只有資料庫（章節做成資料庫）時，建在那個資料庫裡
function childDest_(id, list, title) {
  if (!list.pages.length && list.dbs.length === 1) return { type: 'child', parent: list.dbs[0], parentType: 'database', under: title };
  return { type: 'child', parent: id, parentType: 'page', under: title };
}

// 頁面底下的分頁（child_page）與內嵌資料庫裡的頁面；也會進到 toggle、欄位、標題 toggle 等區塊裡找（最多 3 層）
function listChildPages_(pageId) {
  const pages = [];
  const dbs = [];
  let calls = 0;
  const walk = (id, depth) => {
    let cursor = '';
    for (let n = 0; n < 10 && calls < 80; n++) {
      calls++;
      const j = notion_('get', `/blocks/${id}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
      (j.results || []).forEach(b => {
        if (b.type === 'child_page') pages.push({ id: b.id, title: (b.child_page && b.child_page.title) || '' });
        else if (b.type === 'child_database') dbs.push(b.id);
        else if (b.has_children && depth < 3 && ['toggle', 'column_list', 'column', 'synced_block', 'heading_1', 'heading_2', 'heading_3', 'callout', 'quote', 'bulleted_list_item', 'numbered_list_item'].indexOf(b.type) >= 0) walk(b.id, depth + 1);
      });
      if (!j.has_more || !j.next_cursor) break;
      cursor = j.next_cursor;
    }
  };
  walk(pageId, 0);
  dbs.forEach(dbId => {
    try {
      const q = notion_('post', `/databases/${dbId}/query`, { page_size: 100 });
      (q.results || []).forEach(p => {
        const props = p.properties || {};
        const tk = Object.keys(props).find(k => props[k].type === 'title');
        pages.push({ id: p.id, title: tk ? extractPropPlainText_(props[tk]) : '' });
      });
    } catch (e) {
      Logger.log('讀不到內嵌資料庫，略過：' + e.message);
    }
  });
  return { pages: pages, dbs: dbs };
}

// 頁面裡有沒有內容（空白段落不算）
function pageHasContent_(pageId) {
  const j = notion_('get', `/blocks/${pageId}/children?page_size=20`);
  return (j.results || []).some(b => {
    if (b.type !== 'paragraph') return true;
    return ((b.paragraph && b.paragraph.rich_text) || []).some(r => String(r.plain_text || (r.text && r.text.content) || '').trim());
  });
}

// Notes.gs 的 ensurePageFor_ 遇到 PDF 筆記時呼叫
function ensureBookPage_(job, s, c) {
  const d = s.dest[c.t.key];
  if (!d) throw new Error('沒有決定寫入位置');
  if (d.type === 'page') {
    const page = fetchNotionPage_(d.id);
    if (!page) throw new Error(`找不到分頁「${d.title}」（可能被刪除或沒有分享給這個 connection）`);
    if (d.hasContent && !d.quizOnly) appendBlocks_(page.id, [nb_('divider', {})]);
    Logger.log(`寫進「${c.t.label}」既有分頁：${d.title}`);
    return { id: page.id, url: page.url || '' };
  }
  const icon = { type: 'emoji', emoji: s.kind === 'paper' ? '📄' : s.kind === 'guideline' ? '📋' : s.kind === 'slides' ? '📊' : '📖' };
  if (d.type === 'child' && d.parentType === 'page') {
    const page = notion_('post', '/pages', { parent: { page_id: d.parent }, icon: icon, properties: { title: { title: [{ text: { content: s.title.slice(0, 200) } }] } } });
    Logger.log(`已在「${c.t.label}」的「${d.under}」底下新建分頁：${s.title}`);
    return { id: page.id, url: page.url || '' };
  }
  const dbId = d.type === 'child' ? d.parent : d.dbId;
  const db = notion_('get', `/databases/${dbId}`);
  const schema = resolveDatabaseSchema_(db.properties || {});
  const date = d.type === 'db' && !d.date ? '' : job.classDate;
  const page = notion_('post', '/pages', { parent: { database_id: dbId }, icon: icon, properties: buildProps_(schema, s.title, date, s.tags, s.speaker || '', job.fileUrl) });
  Logger.log(`已在「${c.t.label}」資料庫建立頁面：${s.title}｜分類：${(s.tags || []).join(', ')}`);
  return { id: page.id, url: page.url || '' };
}

// ---------- 細節萃取 → 補漏檢查 ----------

function kindRule_(s) {
  return BOOK_KIND_RULES[s.kind] || BOOK_KIND_RULES.textbook;
}

function runBookDetail_(job, s, task) {
  const n = s.tasks.indexOf(task) + 1;
  const kr = kindRule_(s);
  const prompt = fill_(PROMPTS.BOOK_DETAIL, {
    KIND_NAME: kr.name,
    CHAPTER: s.docTitle || s.title,
    OUTLINE: s.tasks.map((t, i) => `Task ${i + 1}：${t.t}（p.${t.f}–${t.e}）${t.sec ? '：' + t.sec : ''}`).join('\n'),
    N: n,
    FROM: task.f,
    TO: task.e,
    SECTIONS: task.sec || task.t,
    PREV_H1: s.h1 ? `上一個 Task 的大標題（h1）是「${s.h1}」：本 Task 如果還在同一個大標題底下，第一個區塊照樣寫這個 h1（程式會自動去掉重複），接著從 h2 開始。` : '這是第一個 Task：第一個區塊是 h1。',
    STRUCTURE: kr.structure,
    KIND_RULES: kr.rules,
    LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文'
  });
  const r = callGemini_([bookPdfPart_(job), { text: prompt }], { tier: 'bulk', schema: SCHEMAS.BLOCKS, temperature: 0.3, tag: '細節萃取' });
  if (r.finishReason === 'MAX_TOKENS') {
    const split = splitBookTask_(task);
    if (split) return { split: split };
    Logger.log('⚠️ 這個 Task 只有一頁一節，輸出仍被截斷，以目前內容繼續。');
  }
  const d = dropRepeatedH1_(parseBlocks_(r.text), s.h1);
  let blocks = d.blocks;
  if (CONFIG.BOOK_PAGE_TAGS !== false) blocks = addPageTags_(blocks, task.f, task.e);   // h2 後面加（p.起–迄）
  if (n === 1 && s.cite) blocks.unshift({ t: 'p', x: '**出處**：' + s.cite });

  if (CONFIG.BOOK_CHECK !== false && blocks.length) {
    try {
      const v = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_CHECK, {
        FROM: task.f, TO: task.e, SECTIONS: task.sec || task.t,
        LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文',
        NOTES: blocksToText_(blocks)
      }) }], { tier: 'bulk', schema: SCHEMAS.BOOK_CHECK, temperature: 0, tag: '補漏檢查' });
      const j = parseJsonLoose_(v.text) || {};
      const corr = j.corrections || [];
      const fixed = applyCorrections_(blocks, corr);
      const sup = bookSupplementBlocks_(blocks, j.missing, j.tables);
      blocks = blocks.concat(sup);
      if (corr.length || sup.length) {
        Logger.log(`補漏檢查：修正 ${fixed}/${corr.length} 處，補粗體 ${(j.missing || []).length} 項、表格 ${(j.tables || []).length} 個｜`
          + corr.map(c => `${c.wrong} → ${c.right}`).join('；').slice(0, 300));
      }
    } catch (e) {
      if (e.kind === 'quota') throw e;
      Logger.log('補漏檢查失敗，略過這一步：' + e);
    }
  }

  // 圖片：本 Task 頁碼範圍內、還沒貼過的圖，插在對應的圖像描述後面
  const idx = readImageIndex_(job);
  let used = [];
  if (idx && idx.images.length) {
    const usedSet = {};
    (idx.used || []).forEach(k => { usedSet[k] = 1; });
    const imgs = idx.images.map((im, k) => ({ k: k, p: im.p })).filter(im => !usedSet[im.k] && im.p >= task.f && im.p <= task.e);
    const il = interleaveImages_(blocks, imgs);
    blocks = il.blocks;
    used = il.used;
  }
  return { blocks: blocks, h1: d.lastH1, used: used, idx: idx };
}

// 同一批區塊寫到每個目標；圖片要用各自的 token 上傳，所以每個目標各自轉換
function appendBookAll_(job, s, ctxs, res) {
  ctxs.forEach((c, i) => {
    const k = c.t.key;
    const pg = s.pages[k];
    if (!pg || s.off[k]) return;
    useTarget_(c.t);
    try {
      const list = res.blocks.map(b => {
        if (b.t !== 'img') return b;
        const im = res.idx && res.idx.images[b.k];
        if (!im) return null;
        try {
          const name = `p${im.p}_${b.k + 1}.${im.mime === 'image/png' ? 'png' : 'jpg'}`;
          const blob = im.id ? DriveApp.getFileById(im.id).getBlob() : Utilities.newBlob(driveBytes_(pdfIdOf_(job), im.o, im.l), 'image/jpeg', name);
          const id = notionUploadImage_(blob, im.mime || 'image/jpeg', name);
          return { t: 'raw', block: nb_('image', { type: 'file_upload', file_upload: { id: id }, caption: richText_(`p.${im.p}`) }) };
        } catch (e) {
          if (e.kind === 'system') throw e;
          Logger.log(`圖片 p.${im.p} 上傳失敗，略過：${e.message}`);
          return null;
        }
      }).filter(Boolean);
      appendBlocks_(pg.id, jsonBlocksToNotion_(list));
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  });
  useTarget_(ctxs[0].t);
  if (res.used && res.used.length && res.idx) {
    res.idx.used = (res.idx.used || []).concat(res.used);
    DriveApp.getFileById(job.imgFile).setContent(JSON.stringify(res.idx));
  }
}

function driveBytes_(fileId, offset, length) {
  const r = UrlFetchApp.fetch(`https://www.googleapis.com/drive/v3/files/${fileId}?alt=media&supportsAllDrives=true`, {
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), Range: `bytes=${offset}-${offset + length - 1}` },
    muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 206 && r.getResponseCode() !== 200) throw new Error('讀取 Drive 檔案失敗：' + r.getResponseCode());
  return r.getContent();
}

// Notion 檔案上傳（免費版單檔 ≤ 5 MB）：建立 → 傳送 → 回傳 file_upload id，放進 image 區塊
function notionUploadImage_(blob, mime, name) {
  const j = notion_('post', '/file_uploads', { mode: 'single_part', filename: name, content_type: mime });
  blob.setName && blob.setName(name);
  const res = UrlFetchApp.fetch(`${NOTION}/file_uploads/${j.id}/send`, {
    method: 'post',
    headers: { Authorization: 'Bearer ' + secret_(NT.prefix + '_TOKEN'), 'Notion-Version': '2022-06-28' },
    payload: { file: blob },
    muteHttpExceptions: true
  });
  if (res.getResponseCode() !== 200) throw new Error(`Notion 圖片上傳失敗 ${res.getResponseCode()}：${res.getContentText().slice(0, 200)}`);
  return j.id;
}

// ---------- 核心重點 (Key Points) ----------

function bookKeyPointBlocks_(job, s) {
  const kr = kindRule_(s);
  const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_KEYPOINTS, {
    KIND_NAME: kr.name,
    CHAPTER: s.docTitle || s.title,
    KP_RULES: kr.kp,
    KP_NONE: kr.kpNone ? `如果原文沒有這些框格：第一個區塊用 p 寫「${kr.kpNone}」，再整理 5～10 點最重要的觀念。` : '整理 5～10 點，每點 1～2 句。',
    LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文'
  }) }], { tier: 'bulk', schema: SCHEMAS.BLOCKS, temperature: 0.2, tag: '核心重點' });
  let blocks = parseBlocks_(r.text);
  if (CONFIG.BOOK_HIGHLIGHT_KEYPOINTS !== false) blocks = highlightBlocks_(blocks);
  return blocks;
}

// ---------- ⑦ 考點卡 ----------

function bookQuizOn_(s) {
  return CONFIG.BOOK_QUIZ !== false && (CONFIG.BOOK_QUIZ_KINDS || ['textbook', 'guideline']).indexOf(s.kind) >= 0;
}

// 每章一次（附整份 PDF）：回傳 { blocks: 筆記區塊, cloze: 填空卡 }
function bookQuiz_(job, s) {
  const kr = kindRule_(s);
  const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_QUIZ, {
    KIND_NAME: kr.name,
    CHAPTER: s.docTitle || s.title,
    MCQ: CONFIG.BOOK_QUIZ_MCQ || 10,
    CLOZE: CONFIG.BOOK_QUIZ_CLOZE || 20,
    LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文'
  }) }], { tier: 'bulk', schema: SCHEMAS.BOOK_QUIZ, temperature: 0.3, tag: '考點卡' });
  const q = parseJsonLoose_(r.text) || {};
  return { raw: q, blocks: quizBlocks_(q), cloze: q.cloze || [], counts: [(q.facts || []).length, (q.mcq || []).length, (q.cloze || []).length] };
}

// ---------- 考點卡寫入題庫試算表（指令碼屬性 STUDY_SHEET_ID；沒設就跳過） ----------
// 用 Sheets API（現有的 Drive 權限就能讀寫，不用重新授權）。題目：id 相同就覆蓋（保留建立日期與狀態）；必背：章號＋項目相同就覆蓋
function saveStudyRows_(s, quiz) {
  const id = secretOrEmpty_('STUDY_SHEET_ID');
  if (!id) return '';
  const rows = studyQuizRows_(quiz, {
    chapter: s.chapter, chapterTitle: s.docTitle || s.title, tags: s.tags,
    source: s.book || s.docTitle || s.title,
    date: Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd')
  });
  if (!rows.questions.length && !rows.facts.length) return '';
  sheetsEnsureTabs_(id, Object.keys(STUDY_QUIZ_HEADERS));
  const H = STUDY_QUIZ_HEADERS['題目'];
  sheetsMerge_(id, '題目', H, rows.questions, r => String(r[0] || ''), [H.indexOf('建立日期'), H.indexOf('狀態')]);
  sheetsMerge_(id, '必背', STUDY_QUIZ_HEADERS['必背'], rows.facts, r => r[1] ? `${r[0]}|${r[4]}|${r[1]}` : '', []);
  return `題目 ${rows.questions.length} 筆、必背 ${rows.facts.length} 筆`;
}

function sheetsApi_(method, path, body) {
  const r = UrlFetchApp.fetch('https://sheets.googleapis.com/v4/spreadsheets/' + path, {
    method: method,
    contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
    payload: body ? JSON.stringify(body) : undefined,
    muteHttpExceptions: true
  });
  if (r.getResponseCode() !== 200) throw new Error(`題庫試算表 ${r.getResponseCode()}：${r.getContentText().slice(0, 200)}（檢查 STUDY_SHEET_ID 與共用權限）`);
  return JSON.parse(r.getContentText() || '{}');
}

function sheetsEnsureTabs_(id, names) {
  const j = sheetsApi_('get', `${id}?fields=sheets.properties.title`);
  const have = (j.sheets || []).map(x => x.properties.title);
  const add = names.filter(n => have.indexOf(n) < 0);
  if (add.length) sheetsApi_('post', `${id}:batchUpdate`, { requests: add.map(n => ({ addSheet: { properties: { title: n } } })) });
}

function sheetsMerge_(id, tab, header, rows, keyOf, keep) {
  if (!rows.length) return;
  const range = encodeURIComponent(`'${tab}'!A1:${String.fromCharCode(64 + header.length)}`);
  const cur = (sheetsApi_('get', `${id}/values/${range}`).values || []);
  const body = cur.slice(1).map(r => header.map((_, c) => (r[c] == null ? '' : r[c])));
  const merged = studyMergeRows_(body, rows, keyOf, keep);
  sheetsApi_('put', `${id}/values/${range}?valueInputOption=RAW`, { values: [header].concat(merged) });
}

// 填空卡存成 Anki CSV：BOOK_FOLDER_ID（沒設就用已處理資料夾）底下的「Anki」資料夾，檔名用章號（例如 Ch 12.csv），同名就覆蓋
function saveAnkiCsv_(s, cloze) {
  const label = s.chapter ? `Ch ${s.chapter}` : String(s.title || 'PDF').slice(0, 40);
  const csv = ankiCsv_(cloze, label);
  if (!csv) return '';
  const parent = DriveApp.getFolderById(secretOrEmpty_('BOOK_FOLDER_ID') || secret_('PROCESSED_FOLDER_ID'));
  const fit = parent.getFoldersByName('Anki');
  const folder = fit.hasNext() ? fit.next() : parent.createFolder('Anki');
  const name = label.replace(/[\\/:*?"<>|]/g, '_') + '.csv';
  const same = folder.getFilesByName(name);
  if (same.hasNext()) same.next().setContent(csv);
  else folder.createFile(name, csv, 'text/csv');
  return name;
}

// ---------- 投影片原檔：上傳到 Notion 頁面最後 ----------

// Notion 檔案上傳：20 MB 以下一次傳，以上分段（每段 10 MB）。免費版 workspace 單檔上限 5 MB，超過會失敗 → 改寫一行說明
function notionUploadFile_(fileId, name, mime, size) {
  const send = (id, blob, part) => {
    const payload = { file: blob };
    if (part) payload.part_number = String(part);
    const res = UrlFetchApp.fetch(`${NOTION}/file_uploads/${id}/send`, {
      method: 'post',
      headers: { Authorization: 'Bearer ' + secret_(NT.prefix + '_TOKEN'), 'Notion-Version': '2022-06-28' },
      payload: payload,
      muteHttpExceptions: true
    });
    if (res.getResponseCode() !== 200) throw new Error(`Notion 檔案上傳失敗 ${res.getResponseCode()}：${res.getContentText().slice(0, 200)}`);
  };
  if (size <= 20 * 1024 * 1024) {
    const j = notion_('post', '/file_uploads', { mode: 'single_part', filename: name, content_type: mime });
    send(j.id, DriveApp.getFileById(fileId).getBlob().setName(name), 0);
    return j.id;
  }
  const PART = 10 * 1024 * 1024;
  const n = Math.ceil(size / PART);
  const j = notion_('post', '/file_uploads', { mode: 'multi_part', number_of_parts: n, filename: name, content_type: mime });
  for (let p = 0; p < n; p++) {
    const off = p * PART;
    send(j.id, Utilities.newBlob(driveBytes_(fileId, off, Math.min(PART, size - off)), mime, name), p + 1);
  }
  notion_('post', `/file_uploads/${j.id}/complete`, {});
  return j.id;
}

// 投影片筆記寫完後，在每個目標頁面最後加「📎 投影片原檔」（Google 簡報上傳轉好的 PDF）
function attachSlidesFile_(job, s, ctxs) {
  const src = DriveApp.getFileById(job.fileId);
  const office = src.getMimeType() !== 'application/vnd.google-apps.presentation';
  const f = office ? src : DriveApp.getFileById(pdfIdOf_(job));
  const name = f.getName();
  const size = f.getSize();
  const mime = f.getMimeType() || 'application/octet-stream';
  ctxs.forEach((c, i) => {
    const k = c.t.key;
    const pg = s.pages[k];
    if (!pg || s.off[k]) return;
    useTarget_(c.t);
    let tail;
    try {
      const id = notionUploadFile_(f.getId(), name, mime, size);
      tail = [nb_('file', { type: 'file_upload', file_upload: { id: id }, caption: richText_(name) })];
    } catch (e) {
      if (e.kind === 'system') throw e;
      Logger.log(`「${c.t.label}」投影片原檔上傳失敗：${e.message}`);
      tail = textBlocks_('paragraph', `投影片原檔沒有上傳到 Notion（${(size / 1048576).toFixed(1)} MB；Notion 免費版單檔上限 5 MB）。原檔在 Google Drive「已處理」資料夾：${name}`);
    }
    try {
      appendBlocks_(pg.id, [nb_('divider', {}), nb_('heading_2', { rich_text: richText_('📎 投影片原檔') })].concat(tail));
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  });
  useTarget_(ctxs[0].t);
}
