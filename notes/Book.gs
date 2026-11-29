// ================= 教科書 PDF → Notion 筆記 =================
// 和錄音筆記共用排程、Gemini 呼叫、Notion 寫入與失敗處理（Notes.gs），這裡只放教科書專用的步驟。
// 哪些 PDF 走這裡：放在 BOOK_FOLDER_ID 資料夾的 PDF，或待整理資料夾裡檔名開頭標 [書]／[教科書]／[課本] 的 PDF。
// 階段：prepare（上傳 PDF 到 Gemini）→ outline（結構導覽：拆 Task Blocks）→ notes（逐 Task 細節萃取 → 補漏檢查 → 寫入；最後核心重點）→ finish
// 和原本 NotebookLM 手動流程的對應：
//   1. 結構導覽 → BOOK_OUTLINE（程式記住每個 Task 的頁碼與章節，不用手動改 Task 編號）
//   2. 細節萃取 → BOOK_DETAIL（每個 Task 一次；同一個章節大標題只出現一次 H1）
//   3. 人工作業：粗體字螢光筆 → 原文粗體用 ==…== 自動轉螢光筆；漏抓的粗體字、沒做的表格 → BOOK_CHECK 自動補在 Task 最後
//      圖片 → 🖼️ 圖像描述 Callout（寫圖號與頁碼，截圖貼在旁邊即可）
//   4. 核心重點 → BOOK_KEYPOINTS（提取 Key Points／Summary 框格，整段加螢光筆）

// 每個 Notion 目標可以另外指定教科書資料庫（指令碼屬性 前綴_BOOK_DATABASE_ID）；沒指定就寫進課程筆記資料庫、不填日期
// （不填日期，當日統整就不會把教科書筆記和同一天的課程混在一起）
function bookCtxs_(ctxs) {
  const out = [];
  ctxs.forEach((c, i) => {
    const id = secretOrEmpty_(c.t.prefix + '_BOOK_DATABASE_ID');
    if (!id) { out.push(Object.assign({}, c, { sepDb: false })); return; }
    useTarget_(c.t);
    try {
      const db = resolveNotionDatabase_(id, c.t.prefix + '_BOOK_DATABASE_ID');
      out.push({ t: c.t, dbId: db.id, schema: resolveDatabaseSchema_(db.properties || {}), sepDb: true });
    } catch (e) {
      if (i === 0) throw e;
      targetAlert_(c.t, e);
    }
  });
  useTarget_(out[0].t);
  return out;
}

function bookInfo_() {
  return { kind: 'book', mimeType: 'application/pdf', label: '教科書 PDF' };
}

// ---------- prepare ----------

function prepareBook_(job) {
  const f = DriveApp.getFileById(job.fileId);
  if (f.getSize() > (CONFIG.BOOK_MAX_MB || 50) * 1024 * 1024) throw fileError_(`PDF 超過 ${CONFIG.BOOK_MAX_MB || 50} MB，請先拆成單章`);
  job.gem = uploadDriveFileToGemini_(job.fileId, 'application/pdf', f.getSize(), job.fileName);
  job.stage = 'outline';
}

// Gemini 暫存檔 46 小時後失效：失效就重傳
function bookPdfPart_(job) {
  if (!geminiFileValid_(job.gem)) {
    const f = DriveApp.getFileById(job.fileId);
    job.gem = uploadDriveFileToGemini_(job.fileId, 'application/pdf', f.getSize(), job.fileName);
  }
  return { file_data: { mime_type: 'application/pdf', file_uri: job.gem.uri } };
}

// ---------- outline：結構導覽（Task Blocks） ----------

function planBook_(job) {
  const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_OUTLINE, {
    TASK_WORDS: CONFIG.BOOK_TASK_WORDS || 2000,
    CATEGORIES: CONFIG.UROLOGY_CATEGORIES.join(', ')
  }) }], { tier: 'quality', schema: SCHEMAS.BOOK_OUTLINE, temperature: 0.2, tag: '結構導覽' });
  let o = {};
  try { o = parseJsonLoose_(r.text) || {}; } catch (e) { throw new Error('結構導覽 JSON 解析失敗：' + e); }
  const pages = Math.round(+o.total_pages || 0);
  if (CONFIG.BOOK_MAX_PAGES && pages > CONFIG.BOOK_MAX_PAGES) {
    throw fileError_(`PDF 有 ${pages} 頁，超過 ${CONFIG.BOOK_MAX_PAGES} 頁：請先拆成單章再上傳（每個 Task 都要附上整份 PDF，太大會很快用完額度）`);
  }
  const tasks = normalizeBookTasks_(o.tasks, pages);
  if (!tasks.length) throw fileError_('無法拆解這份 PDF 的結構（可能是掃描圖片、沒有文字）');

  const fm = parseFilenameMeta_(stripBookMark_(job.fileName));
  const allowed = CONFIG.UROLOGY_CATEGORIES;
  const userTags = (job.meta.tags && job.meta.tags.length) ? job.meta.tags : fm.userTags.filter(t => allowed.indexOf(t) >= 0);
  const aiTags = (o.tags || []).map(String).filter(t => allowed.indexOf(t) >= 0);
  const title = job.meta.title || String(o.chapter_title || '').replace(/^#+\s*/, '').trim() || fm.userTitle || fm.rawBaseName;
  job.sessions = [{
    title: title.slice(0, 120),
    speaker: '',
    tags: userTags.length ? userTags : aiTags,
    merge: '',
    pages: {},
    off: {},
    tasks: tasks,
    next: 0,
    kp: false,
    h1: ''
  }];
  job.totalPages = pages;
  job.cur = 0;
  job.stage = 'notes';
  Logger.log(`結構導覽完成：「${title}」${pages ? pages + ' 頁，' : ''}${tasks.length} 個 Task｜`
    + tasks.map((t, i) => `${i + 1}. ${t.t}（p.${t.f}–${t.e}）`).join('；').slice(0, 600));
}

// ---------- 細節萃取 → 補漏檢查 ----------

function runBookDetail_(job, s, task) {
  const n = s.tasks.indexOf(task) + 1;
  const prompt = fill_(PROMPTS.BOOK_DETAIL, {
    CHAPTER: s.title,
    OUTLINE: s.tasks.map((t, i) => `Task ${i + 1}：${t.t}（p.${t.f}–${t.e}）${t.sec ? '：' + t.sec : ''}`).join('\n'),
    N: n,
    FROM: task.f,
    TO: task.e,
    SECTIONS: task.sec || task.t,
    PREV_H1: s.h1 ? `上一個 Task 的章節大標題（h1）是「${s.h1}」：本 Task 如果還在同一個大標題底下，第一個區塊照樣寫這個 h1（程式會自動去掉重複），接著從 h2 開始。` : '這是第一個 Task：第一個區塊是整章的章節大標題 h1。',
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
  return { blocks: blocks, h1: d.lastH1 };
}

// ---------- 核心重點 (Key Points) ----------

function bookKeyPointBlocks_(job, s) {
  const r = callGemini_([bookPdfPart_(job), { text: fill_(PROMPTS.BOOK_KEYPOINTS, {
    CHAPTER: s.title,
    LANGUAGE: CONFIG.BOOK_LANGUAGE || '繁體中文'
  }) }], { tier: 'bulk', schema: SCHEMAS.BLOCKS, temperature: 0.2, tag: '核心重點' });
  let blocks = parseBlocks_(r.text);
  if (CONFIG.BOOK_HIGHLIGHT_KEYPOINTS !== false) blocks = highlightBlocks_(blocks);
  return blocks;
}
