// ================= 教科書／論文／指引 PDF → Notion 筆記 =================
// 和錄音筆記共用排程、Gemini 呼叫、Notion 寫入與失敗處理（Notes.gs），這裡只放 PDF 筆記專用的步驟。
// 哪些 PDF 走這裡：BOOK_FOLDER_ID 資料夾的 PDF（AI 判斷類型），或檔名開頭標 [書]／[paper]／[指引] 等的 PDF（見 Lib.gs 的 BOOK_KINDS）。
// 階段：prepare（上傳 PDF 到 Gemini）→ outline（結構導覽、建圖片索引）→ dest（決定寫到哪一頁）→ notes（逐 Task 細節萃取 → 補漏檢查 → 貼圖 → 寫入；最後核心重點）→ finish
// 和原本 NotebookLM 手動流程的對應：
//   1. 結構導覽 → BOOK_OUTLINE（程式記住每個 Task 的頁碼與章節，不用手動改 Task 編號）
//   2. 細節萃取 → BOOK_DETAIL（每個 Task 一次；同一個大標題只出現一次 H1；流程圖轉成步驟／表格）
//   3. 人工作業：粗體字螢光筆 → 原文粗體用 ==…== 自動轉螢光筆；漏抓的粗體字、沒做的表格 → BOOK_CHECK 自動補在 Task 最後
//      圖片 → PDF 內嵌的圖（JPEG、PNG）自動貼在對應的 🖼️ 圖像描述後面（向量圖、流程圖拆不出來，靠文字筆記）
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
  let slim = null;
  if (src.getMimeType() !== 'application/vnd.google-apps.presentation') {
    if (src.getSize() > SLIDES_CONVERT_MAX) slim = slimPptx_(src);   // 太大：先做一份拿掉影片的暫存檔再轉
    const r = UrlFetchApp.fetch(`https://www.googleapis.com/drive/v3/files/${slim ? slim.id : fileId}/copy?supportsAllDrives=true`, {
      method: 'post',
      contentType: 'application/json',
      headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() },
      // 暫存檔放「已處理」資料夾：不指定的話會放在原檔旁邊（待整理資料夾），被當成新檔案
      payload: JSON.stringify({ name: '轉檔暫存_' + src.getName(), mimeType: 'application/vnd.google-apps.presentation', parents: [secret_('PROCESSED_FOLDER_ID')] }),
      muteHttpExceptions: true
    });
    if (slim) { try { DriveApp.getFileById(slim.id).setTrashed(true); } catch (e) {} }
    if (r.getResponseCode() !== 200) throw fileError_(`簡報轉檔失敗（${r.getResponseCode()}）：檔案可能損壞、有密碼或太大。請用 PowerPoint 開啟 →「另存新檔」選 PDF，改上傳那份 PDF。${r.getContentText().slice(0, 200)}`);
    gid = temp = JSON.parse(r.getContentText()).id;
  }
  try {
    const pdf = DriveApp.getFileById(gid).getAs('application/pdf');
    pdf.setName('投影片PDF_' + src.getName().replace(/\.[^/.]+$/, '') + '.pdf');
    const out = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID')).createFile(pdf);
    if (slim && slim.note) out.setDescription(slim.note);
    Logger.log(`簡報已轉成 PDF：${out.getName()}（${(out.getSize() / 1048576).toFixed(1)} MB）`);
    return out.getId();
  } finally {
    if (temp) { try { DriveApp.getFileById(temp).setTrashed(true); } catch (e) {} }
  }
}

// Google 轉檔上限 100 MB：.pptx 超過時另做一份瘦身的暫存檔（影片、聲音換成空檔，還不夠才拿掉最少的圖），原檔不動
const SLIDES_CONVERT_MAX = 100 * 1024 * 1024;

function slimPptx_(src) {
  const id = src.getId();
  const size = src.getSize();
  const mb = (size / 1048576).toFixed(0);
  const help = '請用 PowerPoint 開啟 →「另存新檔」選 PDF，改上傳那份 PDF。';
  if (!/\.pptx$/i.test(src.getName())) throw fileError_(`簡報 ${mb} MB，超過 Google 轉檔上限 100 MB。${help}`);
  let dir;
  try { dir = zipDirectory_((o, l) => driveBytes_(id, o, l), size); } catch (e) { throw fileError_(`簡報 ${mb} MB，超過 Google 轉檔上限 100 MB，自動瘦身失敗（${e.message}）。${help}`); }
  const plan = planSlimZip_(dir, size, SLIDES_CONVERT_MAX - 1024 * 1024);
  if (!plan.ok) throw fileError_(`簡報 ${mb} MB，拿掉影片和圖片後仍超過 Google 轉檔上限 100 MB。${help}`);
  const out = slimZipSegments_(dir, plan.drop);
  const res = UrlFetchApp.fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable&supportsAllDrives=true', {
    method: 'post',
    contentType: 'application/json; charset=UTF-8',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken(), 'X-Upload-Content-Type': src.getMimeType(), 'X-Upload-Content-Length': String(out.size) },
    payload: JSON.stringify({ name: '轉檔暫存_' + src.getName(), mimeType: src.getMimeType(), parents: [secret_('PROCESSED_FOLDER_ID')] }),
    muteHttpExceptions: true
  });
  const url = headerOf_(res, 'location');
  if (!url) throw new Error('建立瘦身暫存檔失敗：' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
  const CHUNK = 8 * 1024 * 1024;   // Drive 分段上傳要是 256 KB 的倍數
  let si = 0;
  let so = 0;
  for (let at = 0; at < out.size;) {
    const want = Math.min(CHUNK, out.size - at);
    const buf = new Int8Array(want);
    for (let n = 0; n < want;) {
      const g = out.segs[si];
      const len = g.bytes ? g.bytes.length : g.len;
      const k = Math.min(want - n, len - so);
      const part = g.bytes ? g.bytes.slice(so, so + k) : driveBytes_(id, g.from + so, k);
      if (part.length !== k) throw new Error('讀取簡報時長度不對');
      buf.set(part, n);
      n += k;
      so += k;
      if (so >= len) { si++; so = 0; }
    }
    const r = UrlFetchApp.fetch(url, {
      method: 'put', contentType: 'application/octet-stream', headers: { 'Content-Range': `bytes ${at}-${at + want - 1}/${out.size}` },
      payload: Array.from(buf), followRedirects: false, muteHttpExceptions: true
    });
    at += want;
    const code = r.getResponseCode();
    if (code === 200 || code === 201) {
      const what = [plan.av ? `${plan.av} 個影片或聲音檔` : '', plan.img ? `${plan.img} 張圖` : ''].filter(Boolean).join('、');
      Logger.log(`簡報 ${mb} MB 超過轉檔上限：先拿掉 ${what}（${(out.size / 1048576).toFixed(0)} MB）再轉，原檔不動。`);
      return { id: JSON.parse(r.getContentText()).id, note: plan.img ? `簡報超過 100 MB，轉檔時少了 ${plan.img} 張圖，請對照原檔。` : '' };
    }
    if (code !== 308) throw new Error(`上傳瘦身暫存檔失敗（${code}）：${r.getContentText().slice(0, 200)}`);
  }
  throw new Error('上傳瘦身暫存檔沒有完成');
}

// ---------- prepare ----------

function prepareBook_(job) {
  if (job.info.convert && !job.pdfId) job.pdfId = slidesToPdf_(job.fileId);
  const f = DriveApp.getFileById(pdfIdOf_(job));
  if (f.getSize() > (CONFIG.BOOK_MAX_MB || 50) * 1024 * 1024) throw fileError_(`PDF 超過 ${CONFIG.BOOK_MAX_MB || 50} MB，請先拆成單章`);
  job.gem = uploadDriveFileToGemini_(pdfIdOf_(job), 'application/pdf', f.getSize(), f.getName());
  job.stage = 'outline';
}

// 圖片索引（結構導覽判斷完文件類型之後才建），存成「已處理」資料夾裡的 JSON：
//   1. 只有 Campbell 教科書（usesImageFolder_）：BOOK_IMAGE_FOLDER_ID 底下和 PDF 同名（或同章號）的資料夾，裡面是事先拆好的 p8_img0.jpeg → 直接用（含 PNG）
//   2. 其他（課程講義、投影片、論文、指引、別本教科書）一律從這份 PDF 自己拆圖：JPEG 與 PNG 類（記位移，貼圖時從 Drive 讀出原圖）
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

// 可不可以用事先拆好的圖片資料夾：只有 CONFIG.BOOK_IMAGE_BOOKS 的教科書。
// 課程講義檔名常是「03 某某.pdf」，只比章號會貼到 Campbell 第 3 章的圖（2026-12-23 實際發生過）
function usesImageFolder_(job) {
  const s = (job.sessions || [])[0];
  return !!s && s.kind === 'textbook' && isImageFolderBook_(stripBookMark_(job.fileName), s.book, CONFIG.BOOK_IMAGE_BOOKS || ['Campbell']);
}

function imageIndexFromFolder_(job) {
  if (!usesImageFolder_(job)) return null;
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
  const read = () => { try { return JSON.parse(DriveApp.getFileById(job.imgFile).getBlob().getDataAsString('UTF-8')); } catch (e) { return null; } };
  const idx = read();
  // 更新前就開始處理的檔案：索引指到圖片資料夾、但不是 Campbell → 改從原檔重新拆圖
  if (idx && idx.images.some(im => im.id) && !usesImageFolder_(job)) {
    Logger.log('這份不是 Campbell 教科書，不用圖片資料夾，改從原檔拆圖。');
    try { DriveApp.getFileById(job.imgFile).setTrashed(true); } catch (e) {}
    job.imgFile = '';
    buildImageIndex_(job, DriveApp.getFileById(pdfIdOf_(job)));
    return job.imgFile ? read() : null;
  }
  return idx;
}

// 索引裡的一張圖 → 可以上傳的 Blob：圖片資料夾的檔案、PDF 裡的 JPEG 原圖，或 PNG 類的圖解開後轉成 PNG
let PNG_CACHE_ = {};   // 同一次執行裡寫到第二個 workspace 時不用再轉一次
function bookImageBlob_(job, im, name) {
  if (im.id) return DriveApp.getFileById(im.id).getBlob();
  const pdf = pdfIdOf_(job);
  if (!im.z) return Utilities.newBlob(driveBytes_(pdf, im.o, im.l), 'image/jpeg', name);
  const key = pdf + ':' + im.o;
  if (!PNG_CACHE_[key]) {
    if (elapsed_() > 290000) throw new Error('這次執行快到時間上限，略過這張圖');
    const mask = im.z.m ? driveBytes_(pdf, im.z.m.o, im.z.m.l) : null;
    const bytes = driveBytes_(pdf, im.o, im.l);
    const make = edge => pdfFlatePng_(bytes, im.z, mask, edge, deflateRaw_);
    let out = make(CONFIG.BOOK_IMAGE_MAX_EDGE || 1200);
    if (out.length > 5 * 1024 * 1024) out = make(700);
    PNG_CACHE_ = {};
    PNG_CACHE_[key] = Array.from(new Int8Array(out.buffer));
  }
  return Utilities.newBlob(PNG_CACHE_[key], 'image/png', name);
}

// Utilities.gzip 的輸出去掉 10 byte 標頭與 8 byte 檢查碼＝raw deflate
function deflateRaw_(u8) {
  const gz = Utilities.gzip(Utilities.newBlob(Array.from(new Int8Array(u8.buffer)), 'application/octet-stream', 'x')).getBytes();
  return gz.slice(10, gz.length - 8);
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

  let kind = normBookKind_(hintKind || o.doc_type);
  // 檔名就是「Chapter (15).pdf」「Ch 15」的 PDF 是教科書章節：AI（看到章首的作者名字）或上傳時選成投影片也改回教科書
  // 章號後面還有別的字（「Ch 3 腎臟生理 王醫師.pdf」）可能是課程講義，照原本的判斷
  if (kind === 'slides' && !job.info.convert && isBareChapterName_(stripBookMark_(job.fileName))) {
    Logger.log(`「${job.fileName}」看起來是教科書章節，不當投影片處理。`);
    kind = 'textbook';
  }
  const fm = parseFilenameMeta_(stripBookMark_(job.fileName));
  const allowed = CONFIG.UROLOGY_CATEGORIES;
  const userTags = (job.meta.tags && job.meta.tags.length) ? job.meta.tags : fm.userTags.filter(t => allowed.indexOf(t) >= 0);
  const aiTags = (o.tags || []).map(String).filter(t => allowed.indexOf(t) >= 0);
  const docTitle = String(o.doc_title || o.chapter_title || '').replace(/^#+\s*/, '').trim();
  // 章號：檔名（例如 Chapter (9).pdf）優先，其次 AI 讀到的章號
  const chapterNo = kind === 'textbook' ? (chapterNo_(stripBookMark_(job.fileName)) || Math.max(0, Math.round(+o.chapter_number || 0))) : 0;
  // AI 有時把檔名（Gemini 看得到檔名）當題目：像檔名的不用，最後才把檔名整理成標題（底線換空白、拿掉開頭編號）
  const goodDoc = fileLikeTitle_(docTitle) ? '' : docTitle;
  const base = job.meta.title || goodDoc || (kind === 'slides' ? tidyFileTitle_(fm.userTitle || fm.rawBaseName || docTitle) : '') || fm.userTitle || fm.rawBaseName;
  job.sessions = [{
    title: (chapterNo && !job.meta.title ? fill_(CONFIG.BOOK_CHAPTER_TITLE || 'Ch {{N}} : {{TITLE}}', { N: chapterNo, TITLE: base.replace(/^(?:chapter|ch\.?)\s*\d+\s*[:：.\-]?\s*/i, '') }) : base).slice(0, 120),
    docTitle: (docTitle || base).slice(0, 120),
    kind: kind,
    chapter: chapterNo,
    book: String(o.book_title || '').slice(0, 80),
    cite: kind === 'paper' ? String(o.short_cite || '').slice(0, 120) : '',
    speaker: kind === 'slides' ? (job.meta.speaker || String(o.speaker || '').trim()).slice(0, 60) : '',
    lt: kind === 'slides' ? ((() => { try { refreshAutoRoutes_(false); } catch (e) {} })(), normType_(job.meta.ltype) || detectType_(`${job.meta.title || ''} ${job.fileName} ${docTitle} ${o.book_title || ''}`) || 'other') : '',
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
  if (kind === 'slides') resolveMeeting_(job, job.sessions[0], o);
  job.totalPages = pages;
  job.cur = 0;
  if (CONFIG.BOOK_IMAGES !== false) {
    if (job.imgFile) { try { DriveApp.getFileById(job.imgFile).setTrashed(true); } catch (e) {} job.imgFile = ''; }
    buildImageIndex_(job, DriveApp.getFileById(pdfIdOf_(job)));
  }
  // 院內 AI 模式：逐段的細節萃取等院內電腦的書籤來做（投影片照舊用 Gemini：要看圖）
  if (bookEngine_() === 'hai' && kind !== 'slides' && !job.sessions[0].lite) job.hai = { at: Date.now() };
  job.stage = 'dest';
  Logger.log(`結構導覽完成：${BOOK_KIND_LABEL[kind]}「${job.sessions[0].title}」${pages ? pages + ' 頁，' : ''}${tasks.length} 個 Task｜`
    + tasks.map((t, i) => `${i + 1}. ${t.t}（p.${t.f}–${t.e}）`).join('；').slice(0, 600));
}

// 投影片的會議名稱與日期（Tim 2026-12-27：同一場會議可能不同天上傳）
// 會議：上傳時選的 > 檔名／標題／封面會議名對得上會議清單（含別名）> 同一批上傳判斷出來的 > AI 讀的封面會議名（新會議，記進清單）> 待確認
// 日期：上傳時填的、檔名的照用；只能用上傳日時改用 會議清單的日期 > 同一批的 > AI 讀的封面日期 > 上傳日（標待確認）
function resolveMeeting_(job, s, o) {
  const list = loadMeetings_();
  const memo = batchMemo_(job.meta.batch);
  const aiName = meetingTag_(o.book_title);
  let m = job.meta.meeting || '';
  if (!m) { const hit = findMeeting_([job.fileName, job.meta.title, s.docTitle, o.book_title].join(' '), list); if (hit) m = hit.n; }
  if (!m && memo.m) m = memo.m;
  if (!m && aiName) m = aiName;
  const unsure = [];
  if (job.dateSrc === 'created') {
    const known = m ? (findMeeting_(m, list) || {}).d : '';
    const cover = coverDate_(o.cover_date, job.createdAt);
    const d = known || memo.d || cover;
    if (d) {
      Logger.log(`上課日期：檔名和上傳時都沒有，改用${known ? '會議清單' : memo.d ? '同一批上傳' : '投影片封面'}的 ${d}（原本是上傳日 ${job.classDate}）。`);
      job.classDate = d;
      job.dateSrc = known ? 'meeting' : memo.d ? 'batch' : 'cover';
    } else unsure.push('日期');
  }
  if (m) m = rememberMeeting_(m, job.dateSrc === 'created' ? '' : job.classDate, aiName && aiName !== m ? aiName : '') || m;
  else unsure.push('會議');
  batchMemo_(job.meta.batch, { m: m, d: job.dateSrc === 'created' ? '' : job.classDate });
  s.meeting = m || '待確認';
  s.unsure = unsure;
  Logger.log(`會議：${s.meeting}${unsure.length ? `（${unsure.join('、')}判斷不出來，標「待確認」）` : ''}`);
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
    // 重跑 → 整章重做：課程筆記在資料庫（或課程類型的子頁面）裡 → 找到上次做的那一頁重寫，不要多一頁
    if (job.meta && job.meta.redo && d.type !== 'page') {
      const old = findRedoPage_(job, s, d);
      if (old) d = { type: 'page', id: old.id, title: old.title, hasContent: pageHasContent_(old.id) };
      else Logger.log(`「${c.t.label}」找不到上次的「${s.title}」，會新建一頁。`);
    }
    const mode = CONFIG.BOOK_EXISTING_PAGE || 'skip';
    // 科務入口「🔁 重跑 → 整章重做」：舊內容先備份到章節頁裡的「📦【備份】」子頁，再整章重寫
    if (d.type === 'page' && d.hasContent && job.meta && job.meta.redo) {
      d.redo = true;
      Logger.log(`「${c.t.label}」的「${d.title}」：指定整章重做（舊內容先備份）。`);
    }
    if (!d.redo && d.type === 'page' && d.hasContent && mode === 'auto') {
      // 自動判斷：有圖片或螢光筆＝人工整理過 → 只補考點卡；NotebookLM 草稿 → 補強（只加不刪）
      const st = pageStats_(listAllBlocks_(d.id), CONFIG.BOOK_FINISHED_MIN_HIGHLIGHTS);
      if (st.finished) {
        if (!bookQuizOn_(s) || st.hasQuiz) {
          Logger.log(`「${c.t.label}」的「${d.title}」已經人工整理過${st.hasQuiz ? '也有考點卡' : ''}，略過。`);
          if (i === 0) { job.skipped = `「${d.title}」已經人工整理過`; return; }
          s.off[k] = 1;
          return;
        }
        d.quizOnly = true;
        Logger.log(`「${d.title}」已經人工整理過（圖片 ${st.images}、螢光筆 ${st.highlights} 段）：只補考點卡。`);
      } else {
        d.enhance = true;
        d.hasKP = st.hasKP;
        d.hasQuiz = st.hasQuiz;
        Logger.log(`「${d.title}」是還沒人工整理的草稿：補強（螢光筆、圖片、頁碼、補充${st.hasKP ? '' : '、核心重點'}${st.hasQuiz ? '' : '、考點卡'}），不刪改原本的文字。`);
      }
    }
    if (d.type === 'page' && d.hasContent && (d.quizOnly || d.enhance || d.redo)) {
      // 上面 'auto' 已經決定
    } else if (d.type === 'page' && d.hasContent && mode === 'quiz' && bookQuizOn_(s)) {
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
    if (i > 0 && (!!s.enhance !== !!d.enhance || (!s.quizOnly && d.quizOnly))) {
      Logger.log(`「${c.t.label}」這章的狀態和主要目標不同（草稿／已整理／新頁），這次不寫。`);
      s.off[k] = 1;
      return;
    }
    if (i > 0 && s.quizOnly && !d.quizOnly) {
      // 主要目標只補考點卡：其他目標沒有同一份舊筆記，不寫（避免那邊只有考點卡）
      Logger.log(`「${c.t.label}」沒有這章的舊筆記，只補考點卡時不寫。`);
      s.off[k] = 1;
      return;
    }
    if (i === 0 && d.redo) Object.assign(s, { redo: true, redoChecked: true, next: s.lite ? s.next : 0, kp: false, quiz: false });
    if (i === 0 && d.enhance) {
      s.enhance = true;
      s.next = s.tasks.length;   // 不重寫細節筆記
      s.kp = !!d.hasKP;          // 已經有核心重點就不補
      s.quiz = !!d.hasQuiz;
      bookQuizCount_(1);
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
  if (s.quizOnly) Logger.log(`「${s.title}」已有筆記：只補考點卡（BOOK_EXISTING_PAGE: '${CONFIG.BOOK_EXISTING_PAGE}'）。`);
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
  return ['quiz', 'auto'].indexOf(CONFIG.BOOK_EXISTING_PAGE) >= 0 && bookQuizCount_(0) >= (CONFIG.BOOK_QUIZ_BATCH || 5);
}

// 重做時找上次的頁面：標題和這次的標題、文件標題或檔名完全相同（忽略大小寫與空白、底線）
function findRedoPage_(job, s, d) {
  const key = t => String(t || '').toLowerCase().replace(/[\s_\-]+/g, '');
  const fm = parseFilenameMeta_(stripBookMark_(job.fileName));
  const names = [s.title, s.docTitle, fm.userTitle, fm.rawBaseName, String(fm.userTitle || '').replace(/^\s*\d+[\s._、\-]+/, '')]
    .map(t => String(t || '').trim()).filter((t, i, a) => key(t).length >= 3 && a.indexOf(t) === i);
  // 只認程式做的投影片／PDF 筆記（看頁面圖示），同一堂課的錄音筆記同名也不能動
  const mine = p => !!p && !!p.icon && ['📊', '📄', '📋', '📖'].indexOf(p.icon.emoji) >= 0;
  const dbId = d.type === 'db' ? d.dbId : d.parentType === 'database' ? d.parent : '';
  if (!dbId) {
    const list = listChildPages_(d.parent).pages;
    return list.find(p => names.some(n => key(n) === key(p.title)) && mine(notion_('get', `/pages/${p.id}`)))
      || pickPageByFileName_(list.filter(p => key(p.title).length >= 6 && key(fm.rawBaseName).indexOf(key(p.title)) >= 0 && mine(notion_('get', `/pages/${p.id}`))), fm.rawBaseName);
  }
  const props = notion_('get', `/databases/${dbId}`).properties || {};
  const tk = Object.keys(props).find(k => props[k].type === 'title');
  if (!tk) return null;
  for (const n of names) {
    const q = notion_('post', `/databases/${dbId}/query`, { page_size: 20, filter: { property: tk, title: { equals: n } }, sorts: [{ timestamp: 'created_time', direction: 'descending' }] });
    const hit = (q.results || []).find(p => mine(p) && key(extractPropPlainText_((p.properties || {})[tk])) === key(n));
    if (hit) return { id: hit.id, title: n };
  }
  // 標題只是檔名的一部分（檔名「3_講者_2026_DO_BOO_DU_treatment_Send.pptx」、標題「DO_BOO_DU_treatment」）：在最近的 100 頁裡找
  const recent = notion_('post', `/databases/${dbId}/query`, { page_size: 100, sorts: [{ timestamp: 'created_time', direction: 'descending' }] });
  return pickPageByFileName_((recent.results || []).filter(mine).map(p => ({ id: p.id, title: extractPropPlainText_((p.properties || {})[tk]) })), fm.rawBaseName);
}

function resolveBookDest_(s, c) {
  const K = s.kind.toUpperCase();
  const pre = c.t.prefix;
  const slides = s.kind === 'slides';
  // 投影片依課程類型分到子頁面（前綴_ROUTE_VS 等，和錄音筆記相同）
  if (slides && s.lt) {
    const r = routeFor_(c, s);
    if (r) return r.type === 'db' ? { type: 'db', dbId: r.dbId, date: 1 } : { type: 'child', parent: r.pageId, parentType: 'page', under: r.label };
  }
  // 投影片是課程筆記：預設寫進課程筆記資料庫、填上課日期與講者；不走知識庫的 PDF_PAGE_ID／BOOK_DATABASE_ID
  let parent = secretOrEmpty_(`${pre}_${K}_PAGE_ID`) || (slides ? ((CONFIG.SLIDES_PAGE_DEFAULT || {})[c.t.key] || '') : secretOrEmpty_(`${pre}_PDF_PAGE_ID`));
  if (/^off$/i.test(parent)) parent = '';
  if (parent) {
    const top = listChildPages_(parent);
    // 「書／學會／研究類型」那一頁：Campbell Urology、EAU guideline、Phase III RCTs…；上層頁面本身就是那一頁時直接用
    // 投影片：會議分頁（例如「UroNext」；判斷不出來的放「待確認」）還沒有就建一頁，筆記放在裡面
    const meet = slides ? (s.meeting || meetingTag_(s.book)) : '';
    let box = meet ? (top.pages.find(p => meetNorm_(p.title) === meetNorm_(meet)) || matchContainerPage_(top.pages, meet))
      : s.book ? matchContainerPage_(top.pages, s.book) : null;
    if (!box && meet) {
      const pg = notion_('post', '/pages', { parent: { page_id: parent }, icon: { type: 'emoji', emoji: '🏛️' }, properties: { title: { title: [{ text: { content: meet } }] } } });
      Logger.log(`「${c.t.label}」新建會議分頁：${meet}`);
      box = { id: pg.id, title: meet };
    }
    const home = box ? { id: box.id, title: box.title, list: listChildPages_(box.id) } : { id: parent, title: '指定的上層頁面', list: top };
    if (s.kind === 'textbook') {
      // 1. 書名對應的那本書裡：章號＋章名都對得上
      let hit = strongChapterMatch_(home.list.pages, s.chapter, s.docTitle);
      // 2. 找不到：到其他書找（書名判斷可能錯，例如把分篇名稱當成書名）
      if (!hit) {
        const others = top.pages.filter(p => !box || p.id !== box.id)
          .map(p => ({ p: p, sim: titleSimilarity_(p.title, s.book || '') }))
          .sort((a, b) => b.sim - a.sim).slice(0, CONFIG.BOOK_SCAN_BOOKS || 15);
        for (const o of others) {
          const list = listChildPages_(o.p.id);
          const h = strongChapterMatch_(list.pages, s.chapter, s.docTitle);
          if (h) {
            Logger.log(`AI 判斷的書名是「${s.book || '（沒有）'}」，但在「${o.p.title}」找到同章號、同章名的分頁「${h.title}」，寫到那裡。`);
            hit = h;
            break;
          }
        }
      }
      // 3. 其他書也沒有：退回原本的配對，只在書名對應的那本書裡用章號找（AI 讀到的章名和分頁標題寫法不同時）
      if (!hit && box) hit = matchChapterPage_(home.list.pages, s.chapter, s.docTitle);
      if (hit) return { type: 'page', id: hit.id, title: hit.title, hasContent: pageHasContent_(hit.id) };
      Logger.log(`找不到「Ch ${s.chapter || '?'} ${s.docTitle}」的分頁（AI 判斷的書名「${s.book || '（沒有）'}」），在「${home.title}」底下新建。`);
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
    if (d.hasContent && !d.quizOnly && !d.enhance && !d.redo) appendBlocks_(page.id, [nb_('divider', {})]);
    // 重做投影片時，舊頁面標題如果只是檔名（例如「DO_BOO_DU_treatment」），換成這次讀到的課名
    if (s.kind === 'slides' && s.title && !fileLikeTitle_(s.title)) {
      const tp = Object.keys(page.properties || {}).find(k => page.properties[k].type === 'title');
      const old = tp ? extractPropPlainText_(page.properties[tp]) : '';
      if (tp && old !== s.title && fileLikeTitle_(old)) {
        try { notion_('patch', `/pages/${page.id}`, { properties: { [tp]: { title: [{ text: { content: s.title.slice(0, 200) } }] } } }); } catch (e) { Logger.log('標題沒有更新：' + e); }
      }
    }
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
  // 課程筆記資料庫（投影片）：分類用會議名稱（例如 UroNext，Tim 12/27 決定；主題分類只填既有選項、不新增），新講者直接新增選項
  // 其他資料庫（VS lecture 等）講者和分類都只填既有選項
  const mainDb = !!c.dbId && normalizeNotionId_(c.dbId) === normalizeNotionId_(dbId);
  const meet = s.kind === 'slides' ? (s.meeting || meetingTag_(s.book)) : '';
  const extra = mainDb && s.kind === 'slides' ? { newTags: meet ? [meet] : [], newSpeaker: true } : null;
  const page = notion_('post', '/pages', { parent: { database_id: dbId }, icon: icon, properties: buildProps_(schema, s.title, date, s.tags, s.speaker || '', job.fileUrl, db.properties, extra) });
  Logger.log(`已在「${c.t.label}」資料庫建立頁面：${s.title}｜分類：${(s.tags || []).join(', ')}`);
  return { id: page.id, url: page.url || '' };
}

// ---------- 細節萃取 → 補漏檢查 ----------

function kindRule_(s) {
  return BOOK_KIND_RULES[s.kind] || BOOK_KIND_RULES.textbook;
}

// 圖片區塊：BOOK_PAGE_TAGS 開啟時圖說寫頁碼（p.X），關閉時不加圖說
function bookImageBody_(uploadId, pg) {
  const body = { type: 'file_upload', file_upload: { id: uploadId } };
  if (CONFIG.BOOK_PAGE_TAGS !== false && +pg > 0) body.caption = richText_(`p.${pg}`);
  return body;
}

// 前面 Task 已寫過的指紋（粗體詞、表格）：補漏檢查跨 Task 去重。存在指令碼屬性 BOOK_SEEN_V1（換檔案就重來）
function bookSeen_(job) {
  const o = loadJson_(PropertiesService.getScriptProperties(), 'BOOK_SEEN_V1', null);
  return o && o.f === job.fileId && o.at === job.createdAt ? (o.k || []) : [];
}

function bookSeenAdd_(job, blocks) {
  const sp = PropertiesService.getScriptProperties();
  let k = bookSeen_(job);
  seenKeysFromBlocks_(blocks).forEach(x => { if (k.indexOf(x) < 0) k.push(x); });
  while (k.length && JSON.stringify(k).length > 8000) k = k.slice(20);
  sp.setProperty('BOOK_SEEN_V1', JSON.stringify({ f: job.fileId, at: job.createdAt, k: k }));
}

// BOOK_DETAIL 依設定加的規則（臨床警示框、數值出處），從第 start 條往下編號
function bookExtraRules_(start, kind, strict) {
  const list = [];
  if (strict) list.push(BOOK_STRICT_RULE);
  if (CONFIG.BOOK_SUMMARY_TABLES !== false && kind !== 'slides') list.push(BOOK_SUMMARY_TABLE_RULE);
  if (CONFIG.BOOK_WARN_CALLOUT !== false) list.push(BOOK_WARN_RULE);
  if (CONFIG.BOOK_CITE_NUMBERS !== false) list.push(BOOK_CITE_RULE);
  return list.map((r, i) => `${start + i}. ${r}`).join('\n');
}

// 細節萃取的 prompt（Gemini 與院內 AI 共用）：prevH1 傳 null＝院內 AI 一次領全部 Task，還不知道上一段的大標題
function bookDetailPrompt_(job, s, task, prevH1) {
  const n = s.tasks.indexOf(task) + 1;
  const kr = kindRule_(s);
  return fill_(PROMPTS.BOOK_DETAIL, {
    KIND_NAME: kr.name,
    CHAPTER: s.docTitle || s.title,
    OUTLINE: s.tasks.map((t, i) => `Task ${i + 1}：${t.t}（p.${t.f}–${t.e}）${t.sec ? '：' + t.sec : ''}`).join('\n'),
    N: n,
    FROM: task.f,
    TO: task.e,
    SECTIONS: task.sec || task.t,
    SEEN_HEADS: s.hs ? `前面 Task 已經寫過的小節（不要再寫一次；有新資料才補，並且只寫新的部分）：${s.hs}。` : '',
    HIGHLIGHT_RULE: s.kind === 'slides' ? BOOK_SLIDE_BOLD_RULE : BOOK_BOLD_RULE,
    PREV_H1: task.m ? `本 Task 屬於大主題「${task.m}」（h1 由程式放，不要輸出）。` : prevH1 === null
      ? (n === 1 ? '這是第一個 Task：第一個區塊是 h1。' : '第一個區塊寫本 Task 所屬的大標題（h1，就算和上一個 Task 相同也照寫，程式會自動去掉重複），接著從 h2 開始。')
      : prevH1 ? `上一個 Task 的大標題（h1）是「${prevH1}」：本 Task 如果還在同一個大標題底下，第一個區塊照樣寫這個 h1（程式會自動去掉重複），接著從 h2 開始。` : '這是第一個 Task：第一個區塊是 h1。',
    STRUCTURE: kr.structure,
    KIND_RULES: kr.rules,
    LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文',
    EXTRA_RULES: bookExtraRules_(11, s.kind, !usesImageFolder_(job))
  });
}

function runBookDetail_(job, s, task) {
  const prompt = bookDetailPrompt_(job, s, task, s.h1 || '');
  const r = callGemini_([bookPdfPart_(job), { text: prompt }], { tier: 'bulk', schema: SCHEMAS.BLOCKS, temperature: 0.3, tag: '細節萃取' });
  if (r.finishReason === 'MAX_TOKENS') {
    const split = splitBookTask_(task);
    if (split) return { split: split };
    Logger.log('⚠️ 這個 Task 只有一頁一節，輸出仍被截斷，以目前內容繼續。');
  }
  return bookDetailFinish_(job, s, task, parseBlocks_(r.text), CONFIG.BOOK_CHECK !== false);
}

// 細節萃取之後（Gemini 與院內 AI 共用）：去掉重複的 h1、頁碼標記、出處、補漏檢查（check＝要不要用 Gemini 對照 PDF 檢查）、插圖
function bookDetailFinish_(job, s, task, raw, check) {
  const strict = !usesImageFolder_(job);   // Campbell 以外：嚴格依照來源
  const n = s.tasks.indexOf(task) + 1;
  const slides = s.kind === 'slides';
  const d = dropRepeatedH1_(slides ? thinHighlights_(applyMainHeading_(raw, task.m)) : raw, s.h1);
  let blocks = d.blocks;
  const heads = blocks.filter(b => b.t === 'h2').map(b => String(b.x || '').replace(/[*=]/g, '').trim().slice(0, 24)).filter(Boolean);
  if (CONFIG.BOOK_PAGE_TAGS !== false) blocks = addPageTags_(blocks, task.f, task.e);   // h2 後面加（p.起–迄）
  if (n === 1 && s.cite) blocks.unshift({ t: 'p', x: '**出處**：' + s.cite });

  if (check && blocks.length) {
    try {
      const v = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_CHECK, {
        FROM: task.f, TO: task.e, SECTIONS: task.sec || task.t,
        LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文',
        STRICT: strict ? BOOK_CHECK_STRICT : '',
        NOTES: blocksToText_(blocks)
      }) }], { tier: 'bulk', schema: SCHEMAS.BOOK_CHECK, temperature: 0, tag: '補漏檢查' });
      const j = parseJsonLoose_(v.text) || {};
      const corr = j.corrections || [];
      const fixed = applyCorrections_(blocks, corr);
      if (strict) {
        const rm = removeUnsupported_(blocks, j.extras);
        blocks = rm.blocks;
        if (rm.removed.length) Logger.log(`拿掉來源沒有的內容 ${rm.removed.length} 項：` + rm.removed.join('；').slice(0, 300));
        else if (rm.distrust) Logger.log(`補漏檢查說有 ${rm.distrust} 項來源沒有，比例太高不可信，沒有刪。`);
      }
      const sup = bookSupplementBlocks_(blocks, slides ? [] : j.missing, j.tables, bookSeen_(job));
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
  // 頁面最上面放 Notion 目錄：先看架構，點了直接跳過去
  if (n === 1 && CONFIG.BOOK_TOC !== false && blocks.length) blocks.unshift({ t: 'raw', block: nb_('table_of_contents', { color: 'gray' }) });
  // 寫過的小節（給後面的 Task 避免重複）：寫進 Notion 成功後才由 writeNotes_ 存進進度，重試時才不會把自己當成寫過的
  const hs = (s.hs ? s.hs.split('、') : []).concat(heads).slice(-20).join('、');
  return { blocks: blocks, h1: d.lastH1, hs: hs, used: used, idx: idx };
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
          const blob = bookImageBlob_(job, im, name);
          const id = notionUploadImage_(blob, im.mime || 'image/jpeg', name);
          return { t: 'raw', block: nb_('image', bookImageBody_(id, im.p)) };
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
  let blocks = flattenLoneKeyPoint_(parseBlocks_(r.text));
  if (CONFIG.BOOK_HIGHLIGHT_KEYPOINTS !== false) blocks = highlightBlocks_(blocks);
  return blocks;
}

// ---------- 補強既有筆記（BOOK_EXISTING_PAGE: 'auto'） ----------
// 人工整理過的頁面（有圖片或螢光筆）只補考點卡；NotebookLM 草稿：加螢光筆、圖片、h2 頁碼、補充，缺核心重點就補，最後考點卡
// 只加不刪：不刪任何文字、不改字（和原文不一致的地方列在最後請人核對）

// 頁面所有區塊（依頁面順序，含 toggle、清單裡的子區塊；不進子頁面與表格）：[{ id, type, parent, rt }]
function listAllBlocks_(pageId) {
  const out = [];
  let calls = 0;
  const walk = (id, depth) => {
    let cursor = '';
    for (let n = 0; n < 20 && calls < 150; n++) {
      calls++;
      const j = notion_('get', `/blocks/${id}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
      (j.results || []).forEach(b => {
        out.push({ id: b.id, type: b.type, parent: id, rt: (b[b.type] && b[b.type].rich_text) || [] });
        if (b.has_children && depth < 4 && ['child_page', 'child_database', 'table', 'synced_block'].indexOf(b.type) < 0) walk(b.id, depth + 1);
      });
      if (!j.has_more || !j.next_cursor) break;
      cursor = j.next_cursor;
    }
  };
  walk(pageId, 0);
  return out;
}

// 補強分析（每章一次，可以分好幾次排程做完）：結果存成「已處理」資料夾的 JSON（兩個 workspace 共用）
//   1. BOOK_ENHANCE：圖在哪一頁、小標頁碼、Key Points 框格漏了哪幾點、漏做的表格、可能錯的地方
//   2. BOOK_BOLD：每個 Task 的頁碼範圍各一次，列出所有原文粗體（範圍小才不會漏；輸出被截斷就把範圍對半再做）
// 還沒做完回傳 null（時間到，下次接續）
function enhanceAnalysis_File_(job, s, ctxs) {
  let an = null;
  if (job.enhFile) {
    try { an = JSON.parse(DriveApp.getFileById(job.enhFile).getBlob().getDataAsString('UTF-8')); } catch (e) {}
    if (an && an.complete) return an;
  }
  const save = () => {
    if (job.enhFile) DriveApp.getFileById(job.enhFile).setContent(JSON.stringify(an));
    else job.enhFile = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID')).createFile(`補強分析_${job.fileName.replace(/\.[^/.]+$/, '')}.json`, JSON.stringify(an), 'application/json').getId();
  };
  const c = ctxs[0];
  useTarget_(c.t);
  const flat = listAllBlocks_(s.pages[c.t.key].id);
  const dg = enhanceDigest_(flat, 200000);
  const kr = kindRule_(s);
  const lang = CONFIG.BOOK_LANGUAGE || '繁體中文';
  if (!an) {
    const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_ENHANCE, {
      KIND_NAME: kr.name, CHAPTER: s.docTitle || s.title, LANGUAGE: lang, NOTES: dg.text
    }) }], { tier: 'quality', schema: SCHEMAS.BOOK_ENHANCE, temperature: 0.1, tag: '補強分析' });
    an = enhanceAnalysis_(parseJsonLoose_(r.text) || {}, dg);
    an.queue = s.tasks.map(t => ({ t: t.t, sec: t.sec, f: t.f, e: t.e }));
    an.boldParts = [];
    save();
  }
  while (an.queue.length) {
    if (elapsed_() > MAX_RUN_MS) { save(); return null; }
    const t = an.queue[0];
    const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_BOLD, {
      KIND_NAME: kr.name, CHAPTER: s.docTitle || s.title, FROM: t.f, TO: t.e, SECTIONS: t.sec || t.t, LANGUAGE: lang, NOTES: dg.text
    }) }], { tier: 'bulk', schema: SCHEMAS.BOOK_BOLD, temperature: 0, tag: `原文粗體 p.${t.f}–${t.e}` });
    if (r.finishReason === 'MAX_TOKENS') {
      const sp2 = splitBookTask_(t);
      if (sp2) { an.queue.splice(0, 1, sp2[0], sp2[1]); Logger.log(`原文粗體 p.${t.f}–${t.e} 太多，範圍對半再做。`); save(); continue; }
      Logger.log(`⚠️ 原文粗體 p.${t.f}–${t.e} 輸出被截斷，以目前內容繼續。`);
    }
    let j = {};
    try { j = parseJsonLoose_(r.text) || {}; } catch (e) { Logger.log(`原文粗體 p.${t.f}–${t.e} JSON 解析失敗：${e}`); }
    an.boldParts = an.boldParts.concat(j.bold || []);
    an.queue.shift();
    save();
  }
  const m = mergeBold_(an.boldParts, flat.map(b => rtPlain_(b.rt)).join('\n'));
  an.bold = m.bold;
  an.boldMissing = m.missing;
  an.boldTotal = m.total;
  an.complete = true;
  delete an.boldParts;
  save();
  Logger.log(`補強分析：原文粗體 ${m.total} 個（筆記原有 ${m.bold.length}、要補 ${m.missing.length}）、Key Points 框格 ${an.kpTotal} 點（要補 ${an.kpMissing.length}）、`
    + `圖 ${Object.keys(an.figMap).length} 個、小標頁碼 ${Object.keys(an.secMap).length} 個、表格 ${an.tables.length}、待核對 ${an.issues.length}`);
  return an;
}

// 套用到每個目標的頁面；時間到就回傳 false（下次重新讀頁面接著做：已經改過、插過的不會重複）
function enhanceStep_(job, s, ctxs, sp) {
  const an = enhanceAnalysis_File_(job, s, ctxs);
  saveJob_(sp, job);
  if (!an) return false;
  // 舊筆記過度簡略（Key Points 或原文粗體涵蓋率太低）：不補強，改成備份後重做
  if (CONFIG.BOOK_REDO_SIMPLIFIED !== false && !s.lite && !s.redoChecked) {
    s.redoChecked = true;
    useTarget_(ctxs[0].t);
    const cv = enhanceCoverage_(an, listAllBlocks_(s.pages[ctxs[0].t.key].id).map(b => rtPlain_(b.rt)).join('\n'));
    const min = CONFIG.BOOK_REDO_MIN_COVERAGE == null ? 0.6 : CONFIG.BOOK_REDO_MIN_COVERAGE;
    const pct = x => Math.round(x * 100) + '%';
    Logger.log(`舊筆記涵蓋率：Key Points ${cv.kpHad}/${cv.kpTotal}（${pct(cv.kp)}）、原文粗體 ${cv.boldHad}/${cv.boldTotal}（${pct(cv.bold)}）`);
    if (cv.min < min) {
      Logger.log(`低於 ${pct(min)}，舊筆記過度簡略：備份到頁面裡的「📦【備份】」子頁後，整章重做完整筆記。`);
      Object.assign(s, { enhance: false, redo: true, next: 0, kp: false, quiz: false, redoStat: cv });
      saveJob_(sp, job);
      return 'redo';
    }
    saveJob_(sp, job);
  }
  const idx = readImageIndex_(job);
  s.enh = s.enh || {};
  s.enhStat = s.enhStat || {};
  const late = () => { if (elapsed_() > MAX_RUN_MS) { useTarget_(ctxs[0].t); saveJob_(sp, job); return true; } return false; };
  for (let i = 0; i < ctxs.length; i++) {
    const c = ctxs[i];
    const k = c.t.key;
    const pg = s.pages[k];
    if (!pg || s.off[k] || s.enh[k]) continue;
    useTarget_(c.t);
    try {
      // 1. 螢光筆、**字** 修正、h2 頁碼（改既有區塊的樣式，不改字）
      let flat = listAllBlocks_(pg.id);
      const plan = planEnhance_(flat, an, { fixMd: CONFIG.BOOK_ENHANCE_FIX_MARKDOWN !== false, hlKP: CONFIG.BOOK_HIGHLIGHT_KEYPOINTS !== false, tags: CONFIG.BOOK_PAGE_TAGS !== false });
      for (const u of plan.updates) {
        if (late()) return false;
        notion_('patch', `/blocks/${u.id}`, { [u.type]: { rich_text: u.rt } });
      }
      // 2. 圖片插在圖像描述後面
      if (idx && idx.images.length) {
        const imgs = idx.images.map((im, n) => ({ k: n, p: im.p }));
        for (const a of assignFigImages_(plan.figs, imgs)) {
          if (late()) return false;
          const blocks = [];
          a.ks.forEach(n => {
            const im = idx.images[n];
            try {
              const name = `p${im.p}_${n + 1}.${im.mime === 'image/png' ? 'png' : 'jpg'}`;
              const blob = bookImageBlob_(job, im, name);
              blocks.push(nb_('image', bookImageBody_(notionUploadImage_(blob, im.mime || 'image/jpeg', name), im.p)));
            } catch (e) {
              if (e.kind === 'system') throw e;
              Logger.log(`圖片 p.${im.p} 上傳失敗，略過：${e.message}`);
            }
          });
          if (blocks.length) notion_('patch', `/blocks/${a.fig.parent}/children`, { children: blocks, after: a.fig.id });
        }
      }
      // 3. 漏掉的原文粗體插在對應小節最後、漏掉的 Key Points 插在核心重點最後
      flat = listAllBlocks_(pg.id);
      const ins = planInsertions_(flat, pg.id, an);
      if (!s.enhStat[k]) {
        s.enhStat[k] = { boldTotal: an.boldTotal, boldHad: an.bold.length, boldAdded: (an.boldMissing || []).length, kpTotal: an.kpTotal, kpAdded: ins.kpPlaced };
        saveJob_(sp, job);
      }
      for (const g of ins.groups) {
        if (late()) return false;
        notion_('patch', `/blocks/${pg.id}/children`, { children: jsonBlocksToNotion_(g.blocks), after: g.after });
      }
      // 4. 頁面最後：完整性檢查、放不進小節的粗體、表格、可能不一致處
      const pageText = flat.map(b => rtPlain_(b.rt)).join('\n');
      if (pageText.indexOf('自動補強') < 0) {
        const sup = enhanceSupplementBlocks_(an, ins.leftover, s.enhStat[k]);
        if (sup.length) appendBlocks_(pg.id, jsonBlocksToNotion_(sup));
      }
      s.enh[k] = 1;
      const st = s.enhStat[k];
      Logger.log(`「${c.t.label}」補強完成：改了 ${plan.updates.length} 個區塊；原文粗體 ${st.boldTotal} 個（原有 ${st.boldHad}、補 ${st.boldAdded}）；Key Points 補 ${st.kpAdded} 點`);
      saveJob_(sp, job);
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  }
  useTarget_(ctxs[0].t);
  return true;
}

// ---------- 舊筆記過度簡略 → 備份後重做（BOOK_REDO_SIMPLIFIED） ----------
// 補強分析後算涵蓋率：Key Points 框格有幾點在筆記裡、原文粗體有幾個在筆記裡；任一個低於 BOOK_REDO_MIN_COVERAGE 就重做
// 重做：舊內容完整複製到章節頁裡的子頁「📦【備份】重做前的舊筆記」（在頁面最上面），再刪掉舊內容，照新章節寫完整筆記
// 備份完成前不刪任何東西：複製時標題是「（備份中）」，做完才改名；中斷時半成品丟掉重做

function redoPrepare_(job, s, ctxs, sp) {
  s.redoDone = s.redoDone || {};
  const day = Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd');
  for (let i = 0; i < ctxs.length; i++) {
    const c = ctxs[i];
    const k = c.t.key;
    const pg = s.pages[k];
    if (!pg || s.off[k] || s.redoDone[k]) continue;
    useTarget_(c.t);
    try {
      let top = listTopBlocks_(pg.id);
      const titleOf = b => (b.type === 'child_page' && b.child_page && b.child_page.title) || '';
      top.filter(b => /【備份】/.test(titleOf(b)) && /備份中/.test(titleOf(b))).forEach(b => {   // 上次沒做完的備份
        notion_('patch', `/pages/${b.id}`, { archived: true });
      });
      let backup = top.find(b => /【備份】/.test(titleOf(b)) && !/備份中/.test(titleOf(b)));
      if (!backup) {
        if (elapsed_() > MAX_RUN_MS) { useTarget_(ctxs[0].t); return false; }
        const blocks = fetchBlocksRecursive_(pg.id, 0)
          .filter(b => b.type !== 'child_page' && b.type !== 'child_database')
          .map(b => cloneBlock_(b, 0)).filter(Boolean);
        if (!blocks.length) { s.redoDone[k] = 1; saveJob_(sp, job); continue; }   // 這邊的頁面是空的：不用備份
        const batches = batchBlocks_(blocks);
        const title = `【備份】重做前的舊筆記（${day}）`;
        const page = notion_('post', '/pages', { parent: { page_id: pg.id }, icon: { type: 'emoji', emoji: '📦' },
          properties: { title: { title: [{ text: { content: title + '（備份中）' } }] } }, children: batches[0] || [] });
        batches.slice(1).forEach(b => appendBlocks_(page.id, b));
        notion_('patch', `/pages/${page.id}`, { properties: { title: { title: [{ text: { content: title } }] } } });
        Logger.log(`「${c.t.label}」舊筆記已備份（${blocks.length} 個區塊）到子頁「${title}」。`);
        backup = { id: page.id };
        top = listTopBlocks_(pg.id);
      }
      // 刪掉舊內容：備份子頁與其他子頁、資料庫都不動
      for (const b of top) {
        if (b.type === 'child_page' || b.type === 'child_database') continue;
        if (elapsed_() > MAX_RUN_MS) { useTarget_(ctxs[0].t); saveJob_(sp, job); return false; }
        notion_('delete', `/blocks/${b.id}`);
      }
      s.redoDone[k] = 1;
      saveJob_(sp, job);
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  }
  useTarget_(ctxs[0].t);
  return true;
}

function listTopBlocks_(pageId) {
  const out = [];
  let cursor = '';
  for (let n = 0; n < 30; n++) {
    const j = notion_('get', `/blocks/${pageId}/children?page_size=100${cursor ? '&start_cursor=' + cursor : ''}`);
    (j.results || []).forEach(b => { if (!b.archived && !b.in_trash) out.push(b); });
    if (!j.has_more || !j.next_cursor) break;
    cursor = j.next_cursor;
  }
  return out;
}

// ---------- ⑦ 考點卡 ----------

function bookQuizOn_(s) {
  return CONFIG.BOOK_QUIZ !== false && (CONFIG.BOOK_QUIZ_KINDS || ['textbook', 'guideline']).indexOf(s.kind) >= 0;
}

// 題數：BOOK_QUIZ_COUNTS 有這個類型就用它（例如論文只出 3 題），否則用 BOOK_QUIZ_MCQ／BOOK_QUIZ_CLOZE
function bookQuizNum_(kind, key) {
  const c = (CONFIG.BOOK_QUIZ_COUNTS || {})[kind] || {};
  if (c[key] != null) return c[key];
  return key === 'mcq' ? (CONFIG.BOOK_QUIZ_MCQ || 10) : (CONFIG.BOOK_QUIZ_CLOZE || 20);
}

// 每章一次（附整份 PDF）：回傳 { blocks: 筆記區塊, cloze: 填空卡 }
function bookQuiz_(job, s) {
  const kr = kindRule_(s);
  const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_QUIZ, {
    KIND_NAME: kr.name,
    CHAPTER: s.docTitle || s.title,
    MCQ: bookQuizNum_(s.kind, 'mcq'),
    CLOZE: bookQuizNum_(s.kind, 'cloze'),
    LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文'
  }) }], { tier: 'bulk', schema: SCHEMAS.BOOK_QUIZ, temperature: 0.3, tag: '考點卡' });
  const q = parseJsonLoose_(r.text) || {};
  return { raw: q, blocks: quizBlocks_(q, { pages: CONFIG.BOOK_PAGE_TAGS !== false }), cloze: q.cloze || [], counts: [(q.facts || []).length, (q.mcq || []).length, (q.cloze || []).length] };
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

// 考點卡放在專科讀書網站時，Notion 頁面最後的那一行（h3 標題留「考點卡」字樣：之後判斷這章做過考點卡）
function studyLinkBlocks_(counts) {
  const c = counts || [0, 0, 0];
  const url = CONFIG.STUDY_SITE_URL || 'https://ttimcom-hue.github.io/Uro-OR/study.html';
  const parts = [c[0] ? `必背 ${c[0]} 項` : '', c[1] ? `單選 ${c[1]} 題` : '', c[2] ? `填空 ${c[2]} 張` : ''].filter(Boolean).join('、');
  return [
    nb_('heading_3', { rich_text: richText_('🧠 考點卡（在專科讀書網站）') }),
    nb_('paragraph', { rich_text: richText_(`這章的${parts || '考點卡'}已放進`)
      .concat([{ type: 'text', text: { content: '專科讀書網站', link: { url: url + '#cards' } }, annotations: { bold: true } }])
      .concat(richText_('：單選題在「今日」練習與模考，必背與填空在「單字卡」；想多練可在「題庫」→「一鍵 AI 出題」選這一章，每次出不一樣的題目。')) })
  ];
}

// ---------- 考點卡寫入題庫試算表（指令碼屬性 STUDY_SHEET_ID；沒設就跳過） ----------
// 用 SpreadsheetApp（appsscript.json 的 spreadsheets 權限；第一次要執行 notesUpdateNow 重新授權）。
// 題目：id 相同就覆蓋（保留建立日期與狀態）；必背：章號＋來源＋項目相同就覆蓋
function saveStudyRows_(s, quiz) {
  const id = secretOrEmpty_('STUDY_SHEET_ID');
  if (!id) return '';
  const rows = studyQuizRows_(quiz, {
    chapter: s.chapter, chapterTitle: s.docTitle || s.title, tags: s.tags,
    source: s.book || s.docTitle || s.title,
    date: Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy-MM-dd')
  });
  if (!rows.questions.length && !rows.facts.length) return '';
  const ss = SpreadsheetApp.openById(id);
  const H = STUDY_QUIZ_HEADERS['題目'];
  studySheetMerge_(ss, '題目', H, rows.questions, r => String(r[0] || ''), [H.indexOf('建立日期'), H.indexOf('狀態')]);
  studySheetMerge_(ss, '必背', STUDY_QUIZ_HEADERS['必背'], rows.facts, r => (r[1] ? `${r[0]}|${r[4]}|${r[1]}` : ''), []);
  return `題目 ${rows.questions.length} 筆、必背 ${rows.facts.length} 筆`;
}

// 分頁不存在就建立並寫標題列；讀出舊資料 → 合併 → 整張寫回（只動前 header.length 欄）
function studySheetMerge_(ss, tab, header, rows, keyOf, keep) {
  if (!rows.length) return;
  const sh = ss.getSheetByName(tab) || ss.insertSheet(tab);
  const n = sh.getLastRow();
  const cur = n > 1 ? sh.getRange(2, 1, n - 1, header.length).getValues() : [];
  const merged = studyMergeRows_(cur, rows, keyOf, keep);
  const all = [header].concat(merged);
  sh.getRange(1, 1, all.length, header.length).setValues(all);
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
  let slimNote = '';   // 轉檔時拿掉了幾張圖（slidesToPdf_ 寫在 PDF 的說明欄）
  try { if (office && job.pdfId) slimNote = (String(DriveApp.getFileById(job.pdfId).getDescription() || '').match(/簡報超過 100 MB.*/) || [''])[0]; } catch (e) {}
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
      appendBlocks_(pg.id, [nb_('divider', {}), nb_('heading_2', { rich_text: richText_('📎 投影片原檔') })].concat(slimNote ? textBlocks_('paragraph', '⚠️ ' + slimNote) : [], tail));
    } catch (e) {
      if (i === 0) throw e;
      s.off[k] = 1;
      targetAlert_(c.t, e);
    }
  });
  useTarget_(ctxs[0].t);
}

// ---------- 院內 AI（BOOK_ENGINE: 'hai'）：細節萃取交給院內電腦上的「🤖 院內 AI」書籤 ----------
// 院內 AI 只在院內網路、只收文字，Apps Script 連不到：
//   1. 結構導覽、核心重點、考點卡照舊用 Gemini（每章 3 次）；逐段的細節萃取改成「等院內 AI」。
//   2. 院內電腦打開院內 AI 網頁、點書籤「🤖 院內 AI」→「📚 筆記」：用連線碼（HAI_NOTES_KEY）呼叫 hai_next 領 Task 與 prompt、
//      hai_pdf 分段下載 PDF（瀏覽器用 pdf.js 取出每頁文字與粗體），一段一段問院內 AI，hai_put 把回答送回來。
//   3. 回答存成「已處理」資料夾裡「院內AI暫存」的檔案（一段一個檔，書籤和排程不會互相蓋掉），排程每 10 分鐘接著寫進 Notion。
// 等太久（BOOK_HAI_FALLBACK_HOURS）沒有新的回答 → 剩下的段落改回 Gemini。

const HAI_DIR = '院內AI暫存';

// 指令碼屬性 BOOK_ENGINE（控制台切換）優先，其次 CONFIG.BOOK_ENGINE
function bookEngine_() {
  return (secretOrEmpty_('BOOK_ENGINE') || CONFIG.BOOK_ENGINE || 'gemini') === 'hai' ? 'hai' : 'gemini';
}

function haiJobId_(job) {
  return `${job.createdAt}_${job.cur || 0}`;
}

function haiFolder_(create) {
  const parent = DriveApp.getFolderById(secret_('PROCESSED_FOLDER_ID'));
  const it = parent.getFoldersByName(HAI_DIR);
  if (it.hasNext()) return it.next();
  return create ? parent.createFolder(HAI_DIR) : null;
}

function haiFileName_(jobId, n) {
  return `hai_${jobId}_${n}.json`;
}

function haiResultFile_(jobId, n, folder) {
  const d = folder || haiFolder_(false);
  if (!d) return null;
  const it = d.getFilesByName(haiFileName_(jobId, n));
  return it.hasNext() ? it.next() : null;
}

// 院內 AI 的回答 → 區塊：可能多段（原文太長，書籤分成好幾次問），每段可能是 JSON、包在 ``` 裡、前後多了說明文字，或直接是 Markdown
function haiParseBlocks_(parts) {
  const out = [];
  (Array.isArray(parts) ? parts : [parts]).forEach(t => {
    const s = String(t || '').trim();
    if (!s) return;
    let list = null;
    try { const j = parseJsonLoose_(s); if (j && Array.isArray(j.blocks)) list = j.blocks; } catch (e) {}
    if (!list) {
      const a = s.indexOf('{'), b = s.lastIndexOf('}');
      if (a >= 0 && b > a) { try { const j = JSON.parse(s.slice(a, b + 1)); if (j && Array.isArray(j.blocks)) list = j.blocks; } catch (e) {} }
    }
    if (!list) list = markdownToJsonBlocks_(s.replace(/^\s*```(?:json|markdown)?\s*/i, '').replace(/\s*```\s*$/, ''));
    // 後面幾段開頭重複前一段的 h1：去掉
    const lastH1 = out.filter(b => b && b.t === 'h1').map(b => b.x).pop();
    out.push.apply(out, dropRepeatedH1_(list, lastH1 || '').blocks);
  });
  return out;
}

// 寫筆記時每個 Task：有院內 AI 的回答就用；還沒有 → null（等下次排程）；等太久 → 改回 Gemini
function bookHaiTask_(job, s, task) {
  const n = s.tasks.indexOf(task);
  const f = haiResultFile_(haiJobId_(job), n);
  if (!f) {
    const h = CONFIG.BOOK_HAI_FALLBACK_HOURS;
    if (h && Date.now() - (job.hai.last || job.hai.at) > h * 3600e3) {
      job.hai.off = 1;
      Logger.log(`院內 AI 超過 ${h} 小時沒有送回新的段落，剩下的段落改用 Gemini。`);
      return runBookDetail_(job, s, task);
    }
    job.hai.wait = 1;
    return null;
  }
  let j = {};
  try { j = JSON.parse(f.getBlob().getDataAsString('UTF-8')) || {}; } catch (e) {}
  job.hai.last = Date.now();
  job.hai.wait = 0;
  const blocks = haiParseBlocks_(j.parts || []);
  if (!blocks.length) Logger.log(`⚠️ 院內 AI 送回的 Task ${n + 1} 是空的，這段略過。`);
  return bookDetailFinish_(job, s, task, blocks, false);
}

// 院內 AI 的 prompt：和 Gemini 一樣的筆記規則，最後接上書籤取出的原文（{{TEXT}} 由書籤換掉）
function bookHaiPrompt_(job, s, task) {
  return bookDetailPrompt_(job, s, task, null) + '\n' + fill_(PROMPTS.BOOK_HAI_SUFFIX, { FROM: task.f, TO: task.e, TEXT: '{{TEXT}}' });
}

// 書籤用的 API（不用科務入口登入，用連線碼）：hai_next／hai_pdf／hai_put
function haiNotesApi_(b) {
  const key = secretOrEmpty_('HAI_NOTES_KEY');
  if (!key || String(b.key || '') !== key) throw new Error('連線碼不對或已更換：請到科務入口「📝 筆記」控制台按「📋 院內 AI 連線碼」重新複製');
  const sp = PropertiesService.getScriptProperties();
  const job = loadJson_(sp, JOB_KEY, null);
  const s = job && job.sessions && job.sessions[job.cur];
  const waiting = !!(job && job.mode === 'book' && job.hai && !job.hai.off && job.stage === 'notes' && s && s.next < s.tasks.length);
  if (b.op === 'hai_next') {
    if (!waiting) {
      return { none: true, msg: job ? `目前在處理「${job.fileName}」，不需要院內 AI。` : (bookEngine_() === 'hai' ? '目前沒有等院內 AI 的章節。' : '筆記目前用 Gemini（控制台可以切換成院內 AI）。') };
    }
    const id = haiJobId_(job);
    const d = haiFolder_(false);
    const f = DriveApp.getFileById(pdfIdOf_(job));
    return {
      id: id, file: job.fileName, title: s.title, kind: s.kind, size: f.getSize(),
      max: CONFIG.BOOK_HAI_MAX_CHARS || 20000,
      tasks: s.tasks.map((t, i) => {
        const done = i < s.next || !!haiResultFile_(id, i, d);
        return { n: i, t: t.t, f: t.f, e: t.e, done: done, prompt: done ? '' : bookHaiPrompt_(job, s, t) };
      })
    };
  }
  if (!waiting || String(b.id || '') !== haiJobId_(job)) throw new Error('這一章已經不在等院內 AI（可能已完成或改用 Gemini），請重新按「領取」');
  if (b.op === 'hai_pdf') {
    const size = DriveApp.getFileById(pdfIdOf_(job)).getSize();
    const off = Math.max(0, Math.floor(+b.off || 0));
    if (off >= size) return { size: size, b64: '' };
    const len = Math.min(4 * 1024 * 1024, size - off);
    return { size: size, b64: Utilities.base64Encode(driveBytes_(pdfIdOf_(job), off, len)) };
  }
  if (b.op === 'hai_put') {
    const n = Math.floor(+b.n);
    if (!(n >= 0 && n < s.tasks.length)) throw new Error('沒有這個 Task');
    const parts = (Array.isArray(b.parts) ? b.parts : [b.text]).map(x => String(x || '')).filter(x => x.trim());
    if (!parts.length) throw new Error('院內 AI 的回答是空的');
    const body = JSON.stringify({ parts: parts, at: Date.now() });
    if (body.length > 400000) throw new Error('回答太長');
    const d = haiFolder_(true);
    const old = haiResultFile_(haiJobId_(job), n, d);
    if (old) old.setContent(body);
    else d.createFile(haiFileName_(haiJobId_(job), n), body, 'application/json');
    const left = s.tasks.filter((t, i) => i >= s.next && i !== n && !haiResultFile_(haiJobId_(job), i, d)).length;
    return { ok: true, left: left };
  }
  throw new Error('未知的操作：' + b.op);
}

// 控制台「📋 院內 AI 連線碼」：HAN1:＋base64({u: 這個網頁應用程式的網址, k: 金鑰})；第一次自動產生金鑰，reset 換一組（舊的連線碼失效）
function haiNotesCode_(reset) {
  const sp = PropertiesService.getScriptProperties();
  let key = secretOrEmpty_('HAI_NOTES_KEY');
  if (!key || reset) {
    key = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, '');
    sp.setProperty('HAI_NOTES_KEY', key);
  }
  const url = secretOrEmpty_('NOTES_API_URL') || ScriptApp.getService().getUrl();
  if (!url) throw new Error('找不到這個 Apps Script 的網頁應用程式網址：請先部署成網頁應用程式，或在指令碼屬性設 NOTES_API_URL');
  return 'HAN1:' + Utilities.base64Encode(JSON.stringify({ u: url, k: key }), Utilities.Charset.UTF_8);
}

// 做完（或清除進度）：刪掉這個檔案的院內 AI 暫存
function haiCleanup_(job) {
  if (!job || !job.hai) return;
  try {
    const d = haiFolder_(false);
    if (!d) return;
    const pre = `hai_${job.createdAt}_`;
    const it = d.getFiles();
    while (it.hasNext()) { const f = it.next(); if (f.getName().indexOf(pre) === 0) f.setTrashed(true); }
  } catch (e) { Logger.log('清除院內 AI 暫存失敗：' + e); }
}
