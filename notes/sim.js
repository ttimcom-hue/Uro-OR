// 模擬整條流程（假的 Drive／Gemini／Notion，只用假資料）：node notes/sim.js
// 檢查：大檔分段上傳、逐字稿截斷接續、教科書 PDF（結構導覽、H1 不重複、螢光筆、補漏、Key Points）、429 切換／等待、Task 範圍修正、查核修正、Notion 寫入限制、歸檔、通知信、當日統整
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

function runScenario(opt) {
const logs = [];
const props = {
  GEMINI_API_KEY: 'test-key', NOTION_TOKEN: 'test-token', NOTION_DATABASE_ID: 'db1',
  INPUT_FOLDER_ID: 'in', PROCESSED_FOLDER_ID: 'done',
  NOTION_DEPT_TOKEN: 'dept-token', NOTION_DEPT_DATABASE_ID: 'db2'
};
const TOKENS = { db1: 'Bearer test-token', db2: 'Bearer dept-token', db3: 'Bearer test-token', db4: 'Bearer dept-token' };
const VS_PROPS = { '主題': { type: 'title' }, Date: { type: 'date' }, VS: { type: 'select', select: { options: [{ name: '曾文歆' }, { name: '陳致豪' }] } }, '類別': { type: 'select', select: { options: [{ name: '腫瘤' }, { name: '功能泌尿' }, { name: '小兒' }] } } };
if (opt.book) props.BOOK_FOLDER_ID = 'book';
if (opt.bookDb) props.NOTION_BOOK_DATABASE_ID = 'db3';
const sent = [];
const calls = { gen: [], upload: 0, chunks: 0 };
const video = { screen: [], transcribe: [], detail: [], verify: [], deleted: [] };   // 影片情境：記下送給 Gemini 的內容

// ---------- Drive ----------
let fid = 0;
const files = {};
function mkFile(name, folder, size, content, mime) {
  const id = 'f' + (++fid);
  const f = {
    id, name, folder, size, content: content || '', mime: mime || 'application/octet-stream', created: new Date('2026-11-28T09:00:00+08:00'),
    getId: () => id, getName: () => f.name, setName: n => { f.name = n; }, getSize: () => f.size, getMimeType: () => f.mime,
    getDateCreated: () => f.created, getLastUpdated: () => f.created, getUrl: () => 'https://drive.example/' + id, isTrashed: () => !!f.trashed,
    getBlob: () => { const b = { getDataAsString: () => f.content, mime: f.mime }; b.setName = () => b; return b; },
    getAs: mime => { const b = { _n: f.name, size: Math.round(f.size / 3), mime }; b.setName = n => { b._n = n; return b; }; b.getName = () => b._n; return b; }, setContent: c => { f.content = c; f.size = c.length; }, setTrashed: v => { f.trashed = v; }, getDescription: () => f.desc || '', setDescription: d => { f.desc = d; },
    moveTo: folderObj => { f.folder = folderObj.id; },
    makeCopy: (name, folderObj) => mkFile(name, folderObj.id, f.size, f.content, f.mime),
    getParents: () => { let d = false; return { hasNext: () => !d, next: () => { d = true; return { getId: () => f.folder }; } }; }
  };
  files[id] = f;
  return f;
}
const subfolders = {};
const drv = {};
function folder(id) {
  return {
    id, getId: () => id, getName: () => (subfolders[id] ? subfolders[id].name : id),
    getParents: () => { const p = subfolders[id] && subfolders[id].parent; let d = !p; return { hasNext: () => !d, next: () => { d = true; return folder(p); } }; },
    createShortcut: tid => { const sc = mkFile(files[tid].name, id, 0, '', 'application/vnd.google-apps.shortcut'); sc.getTargetId = () => tid; sc.getTargetMimeType = () => files[tid].mime; return sc; },
    getFiles: () => { const l = Object.values(files).filter(f => f.folder === id); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    getFolders: () => { const l = Object.keys(subfolders).filter(k => subfolders[k].parent === id).map(folder); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    getFoldersByName: n => { const l = Object.keys(subfolders).filter(k => subfolders[k].parent === id && subfolders[k].name === n).map(folder); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    createFolder: n => { const k = 'sub' + (Object.keys(subfolders).length + 1); subfolders[k] = { name: n, parent: id }; return folder(k); },
    getFilesByName: n => { const l = Object.values(files).filter(f => f.folder === id && f.name === n); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    createFile: (name, content, mime) => (typeof name === 'object'
      ? mkFile(name.getName(), id, name.size || 1000, '', name.mime)          // createFile(blob)：簡報轉好的 PDF
      : mkFile(name, id, content.length, content, mime))
  };
}
const PDF = require('./testpdf.js').makeTestPdf({ compress: true });
if (opt.shelf) {
  // 模仿實際結構：PDF 資料夾裡是 Chapter (N).pdf；圖片資料夾每章一個子資料夾（p頁碼_img序號）
  props.BOOK_FOLDER_ID = 'book';
  props.BOOK_IMAGE_FOLDER_ID = 'imgs';
  props.NOTION_PDF_PAGE_ID = 'root';
  props.NOTION_DEPT_PDF_PAGE_ID = 'droot';
  delete props.NOTION_DEPT_DATABASE_ID;            // 科內只設頁面、沒有資料庫：只寫 PDF 筆記
  mkFile('Chapter (11).pdf', 'book', PDF.latin1.length, PDF.latin1, 'application/pdf');
  if (opt.quizMode) {
    props.STUDY_SHEET_ID = 'sheet1';
    if (opt.quizFull) props.BOOK_QUIZ_DAY = JSON.stringify({ d: '2026-11-28', n: 5 });
    mkFile('Chapter (1).pdf', 'book', PDF.latin1.length, PDF.latin1, 'application/pdf');
  }
  mkFile('Chapter (12).pdf', 'book', PDF.latin1.length, PDF.latin1, 'application/pdf');
  if (!opt.quizMode) {
    mkFile('Chapter (13).pdf', 'book', PDF.latin1.length, PDF.latin1, 'application/pdf');   // Notion 上是 NotebookLM 草稿 → 補強
    mkFile('Chapter (14).pdf', 'book', PDF.latin1.length, PDF.latin1, 'application/pdf');   // Notion 上已人工整理 → 只補考點卡
    mkFile('Chapter (16).pdf', 'book', PDF.latin1.length, PDF.latin1, 'application/pdf');   // Notion 上是過度簡略的草稿 → 備份後重做
    const c20 = mkFile('Chapter (20).pdf', 'book', 1024, '', 'application/pdf');                 // 上傳時選成「只有投影片」（實際發生過）
    props['FM_' + c20.id] = JSON.stringify({ email: 'resident@example.com', bookKind: 'slides', title: '', speaker: '', date: '', tags: [], slides: [] });
    const c21 = mkFile('Chapter (21).pdf', 'book', 1024, '', 'application/pdf');                 // 科務入口「🔁 重跑 → 整章重做」
    props['FM_' + c21.id] = JSON.stringify({ email: 'r1@example.com', redo: true, title: '', speaker: '', date: '', tags: [], slides: [] });
  }
  mkFile('[paper] NEJM 2026.pdf', 'book', 1024, '', 'application/pdf');
  subfolders.if11 = { name: 'Chapter (11)', parent: 'imgs' };
  subfolders.if12 = { name: 'Chapter (12)', parent: 'imgs' };
  subfolders.if13 = { name: 'Chapter (13)', parent: 'imgs' };
  mkFile('p1_img0.jpeg', 'if13', 3000, '', 'image/jpeg');
  subfolders.if120 = { name: 'Chapter (120)', parent: 'imgs' };
  mkFile('p1_img0.png', 'if12', 2000, '', 'image/png');
  mkFile('p3_img0.jpeg', 'if12', 3000, '', 'image/jpeg');
  mkFile('說明.txt', 'if12', 10, '', 'text/plain');
  mkFile('p1_img0.jpeg', 'if120', 3000, '', 'image/jpeg');
} else if (opt.api) {
  // 檔案都從 API 上傳
} else if (opt.slides) {
  const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  mkFile('20261201 攝護腺癌新知.pptx', 'in', 25 * 1024 * 1024, '', PPTX);          // 只有投影片，25 MB → Notion 分段上傳
  const form = mkFile('院際研討會.pptx', 'in', 2 * 1024 * 1024, '', PPTX);          // 表單上傳、沒有錄音
  props['FM_' + form.id] = JSON.stringify({ email: 'resident@example.com', title: '院際研討會：BPH 新藥', speaker: '王醫師', date: '2026-12-02', tags: ['排尿障礙與婦女泌尿'], bookKind: 'slides', slides: [] });
  mkFile('20261203 結石治療.m4a', 'in', 5 * 1024 * 1024, '', 'audio/mp4');         // 錄音＋同名簡報：簡報當作錄音的投影片
  mkFile('20261203 結石治療.pptx', 'in', 1024 * 1024, '', PPTX);
  // 課程講義檔名開頭是數字：以前會配到 Campbell 第 3 章的圖片資料夾（2026-12-23 實際發生過）
  props.BOOK_FOLDER_ID = 'book';
  props.BOOK_IMAGE_FOLDER_ID = 'imgs';
  subfolders.if3 = { name: 'Chapter (3)', parent: 'imgs' };
  mkFile('p1_img0.png', 'if3', 2000, '', 'image/png');
  const deckPdf = require('./testpdf.js').makeSlidePdf();
  const lec = mkFile('03_講者_老年尿失禁機轉_v3.pdf', 'book', deckPdf.latin1.length, deckPdf.latin1, 'application/pdf');
  lec.raw = deckPdf.buf;
  props['FM_' + lec.id] = JSON.stringify({ email: 'r2@example.com', bookKind: 'slides', redo: true, title: '', speaker: '', date: '', tags: [], slides: [] });
} else if (opt.drive) {
  // 雲端硬碟裡別人的檔案：用捷徑、資料夾捷徑放進 PDF 資料夾；也可以直接放子資料夾
  props.BOOK_FOLDER_ID = 'book';
  const mkShortcut = (name, folder, tid, tmime) => {
    const f = mkFile(name, folder, 0, '', 'application/vnd.google-apps.shortcut');
    f.getTargetId = () => tid;
    f.getTargetMimeType = () => tmime;
    return f;
  };
  subfolders.volA = { name: 'Volume I', parent: 'otherDrive' };
  subfolders.volB = { name: 'Volume II', parent: 'otherDrive' };
  subfolders.subX = { name: '我拖進來的資料夾', parent: 'book' };
  subfolders.ankiX = { name: 'Anki', parent: 'book' };
  drv.ch21 = mkFile('Chapter (21).pdf', 'volA', 1024, '', 'application/pdf');
  drv.ch22 = mkFile('Chapter (22).pdf', 'volA', 1024, '', 'application/pdf');      // 沒有捷徑：不處理
  drv.ch31 = mkFile('Chapter (31).pdf', 'volB', 1024, '', 'application/pdf');
  drv.ch32 = mkFile('Chapter (32).pdf', 'volB', 1024, '', 'application/pdf');
  mkFile('說明.docx', 'volB', 10, '', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
  drv.ch41 = mkFile('Chapter (41).pdf', 'subX', 1024, '', 'application/pdf');
  mkFile('Ch 1.csv', 'ankiX', 10, 'q;a', 'text/csv');
  drv.sc21 = mkShortcut('Chapter (21).pdf', 'book', drv.ch21.id, 'application/pdf');
  drv.scB = mkShortcut('Volume II', 'book', 'volB', 'application/vnd.google-apps.folder');
  mkShortcut('壞掉的捷徑.pdf', 'book', 'nope', 'application/pdf');
} else if (opt.video) {
  if (opt.video === 'mov') mkFile('20261203 影片課.mov', 'in', 9 * 1024 * 1024, '', 'video/quicktime');
  else mkFile('20261203 影片課.mp4', 'in', 9 * 1024 * 1024, '', 'video/mp4');
} else if (opt.book) {
  mkFile('[腫瘤] Campbell ch12.pdf', 'book', 2 * 1024 * 1024, '', 'application/pdf');
  mkFile('[書] Smith ch3.pdf', 'in', 1024 * 1024, '', 'application/pdf');
} else {
  mkFile('20261128 攝護腺癌新進展.m4a', 'in', 20 * 1024 * 1024 + 123, '', 'audio/mp4');
  mkFile('20261128 攝護腺癌新進展.pdf', 'in', 3 * 1024 * 1024, '', 'application/pdf');
}

// ---------- Notion ----------
const pages = {};
const children = {};
let pid = 0;
const dbProps = { Name: { type: 'title' }, '上課日期': { type: 'date' }, Speaker: { type: 'multi_select' }, '分類': { type: 'multi_select' } };
function checkBlocks(list) {
  assert.ok(list.length <= 100, '頂層超過 100');
  let total = 0;
  const walk = b => {
    total++;
    const d = b[b.type];
    (d.rich_text || []).forEach(rt => { if (rt.text) assert.ok(rt.text.content.length <= 2000, 'rich_text > 2000'); });
    assert.ok(!d.rich_text || d.rich_text.length <= 100, 'rich_text 超過 100 段');
    if (d.cells) d.cells.forEach(c => assert.ok(c.length <= 100));
    (d.children || []).forEach(walk);
  };
  list.forEach(walk);
  assert.ok(total <= 1000, '一次超過 1000 個區塊');
}
let deptAppends = 0;
if (opt.shelf) {
  const mk = (id, title, kids, db) => {
    pages[id] = { id, db: db || 'db1', url: 'https://notion.example/' + id, properties: { title: { type: 'title', title: [{ plain_text: title }] } } };
    children[id] = kids || [];
  };
  const cp = (id, title) => ({ id, type: 'child_page', child_page: { title } });
  const tg = (id, kids, db) => { pages[id] = { id, db: db || 'db1' }; children[id] = kids; return { id, type: 'toggle', has_children: true, toggle: { rich_text: [] } }; };
  const h1 = t => ({ type: 'heading_1', heading_1: { rich_text: [{ plain_text: t }] } });
  // 我的 workspace：泌尿醫學知識庫 → Campbell Urology（章節在 toggle 裡）、EAU guideline、Phase III RCTs…
  mk('root', '泌尿醫學知識庫', [h1('教科書'), cp('cu', 'Campbell Urology'), cp('sm', 'Smith’s general urology'), cp('hin', 'Hinman\'s Atlas of Urologic Surgery'), h1('Guidelines'), cp('eau', 'EAU guideline'),
    h1('文獻研讀'), cp('rct', 'Phase III Randomized Controlled Trials (RCTs)'), cp('meta', 'Meta-analysis / Systematic Reviews')]);
  mk('cu', 'Campbell Urology', [cp('cupdf', 'Campbell Urology PDF 檔'), tg('tgA', [cp('c1', 'Ch 1 : Personal and Professional Development of the Urologist'), cp('c11', 'Ch 11 : Perioperative Care in Urologic Surgery')]),
    tg('tgB', [cp('c12', 'Ch 12 : Fundamentals of Intraoperative Patient Safety'), cp('c120', 'Ch 120 : Aging and Geriatric Urology'),
      cp('c13', 'Ch 13 : Incisions, Exposure, and Drains'), cp('c14', 'Ch 14 : Sutures and Suturing'), cp('c16', 'Ch 16 : Fundamentals of Upper Urinary Tract Drainage'), cp('c21', 'Ch 21 : Urologic Considerations in Pregnancy')])]);
  mk('c1', 'Ch 1 : …', opt.quizMode ? [{ type: 'paragraph', paragraph: { rich_text: [{ plain_text: '舊筆記' }] } }, h1('🧠 考點卡')] : []);
  // Notion 讀回來的 rich_text 格式
  const rt = (t, ann) => ({ type: 'text', plain_text: t, href: null, text: { content: t, link: null },
    annotations: Object.assign({ bold: false, italic: false, strikethrough: false, underline: false, code: false, color: 'default' }, ann || {}) });
  const bk = (id, type, parts) => ({ id, type, [type]: { rich_text: parts.map(x => (typeof x === 'string' ? rt(x) : x)) } });
  // 第 11 章：人工整理過（有圖、有螢光筆）也已經有考點卡 → 整份略過
  if (opt.quizMode) mk('c11', 'Ch 11 : Perioperative Care in Urologic Surgery', [{ type: 'heading_1', heading_1: { rich_text: [{ plain_text: '舊筆記' }] } }]);
  else mk('c11', 'Ch 11 : Perioperative Care in Urologic Surgery', [bk('c11_1', 'heading_1', ['舊筆記']), { id: 'c11_2', type: 'image', image: {} },
    bk('c11_3', 'paragraph', [rt('重點一', { color: 'yellow_background' }), rt('重點二', { color: 'yellow_background' }), rt('重點三', { color: 'yellow_background' })]), bk('c11_4', 'heading_1', ['🧠 考點卡'])]);
  // 第 13 章：NotebookLM 草稿（純文字、**字** 沒變粗體、有圖像描述、已有核心重點）
  mk('c13', 'Ch 13 : Incisions, Exposure, and Drains', [
    bk('c13_1', 'heading_1', ['切口、暴露與引流']),
    bk('c13_2', 'heading_2', ['個人發展']),
    bk('c13_3', 'paragraph', ['**習慣（Habits）**的養成很重要；之後再提到習慣（Habits）']),
    bk('c13_4', 'bulleted_list_item', ['Bloom 的分類學 [圖像描述：金字塔圖，從記憶到創造]']),
    bk('c13_5', 'paragraph', ['倦怠率 40%']),
    bk('c13_6', 'heading_2', ['核心重點 (Key Points)']),
    bk('c13_7', 'bulleted_list_item', ['KP 一'])]);
  // 第 21 章：人工整理過（有圖），但使用者指定整章重做
  mk('c21', 'Ch 21 : Urologic Considerations in Pregnancy', [bk('c21_1', 'heading_1', ['妊娠']), { id: 'c21_2', type: 'image', image: {} }, bk('c21_3', 'paragraph', ['人工整理的舊內容'])]);
  // 第 16 章：NotebookLM 草稿，但只剩一點點（過度簡略）
  mk('c16', 'Ch 16 : Fundamentals of Upper Urinary Tract Drainage', [bk('c16_1', 'heading_1', ['上尿路引流']), bk('c16_2', 'heading_2', ['概述']),
    bk('c16_3', 'paragraph', ['過度簡化的舊內容，只有一句。']), bk('c16_4', 'bulleted_list_item', ['[圖像描述：腎造口]'])]);
  // 第 14 章：人工整理過（3 段螢光筆），還沒有考點卡 → 只補考點卡
  mk('c14', 'Ch 14 : Sutures and Suturing', [bk('c14_1', 'heading_1', ['縫線']),
    bk('c14_2', 'paragraph', [rt('a', { color: 'yellow_background' }), rt('b', { color: 'blue_background' }), rt('c', { color: 'yellow_background' })])]);
  mk('c12', 'Ch 12 : Fundamentals of Intraoperative Patient Safety', [{ type: 'paragraph', paragraph: { rich_text: [] } }]);
  mk('c120', 'Ch 120 : Aging and Geriatric Urology', []);
  ['sm', 'eau', 'rct', 'meta', 'cupdf'].forEach(id => mk(id, id, []));
  mk('hin', 'Hinman\'s Atlas of Urologic Surgery', [cp('hin12', 'Ch 12 : Radical Cystectomy')]);   // 同章號、不同章名：不能寫進來
  mk('hin12', 'Ch 12 : Radical Cystectomy', [{ id: 'hin12_1', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', plain_text: 'Hinman 的筆記', text: { content: 'Hinman 的筆記' }, annotations: {} }] } }]);
  // 科內 workspace（只有頁面）：Campbell Urology 裡有第 12 章
  mk('droot', '泌尿醫學知識庫', [cp('dcu', 'Campbell Urology')], 'db2');
  mk('dcu', 'Campbell Urology', [cp('dc12', 'Ch 12 : Fundamentals of Intraoperative Patient Safety')], 'db2');
  mk('dc12', 'Ch 12', [], 'db2');
}
if (opt.slides) {
  // 上次做的投影片筆記（圖貼錯）和同一堂課的錄音筆記，標題相同
  const seed = (id, emoji, text) => {
    pages[id] = { id, db: 'db1', url: 'u/' + id, icon: { type: 'emoji', emoji }, last_edited_time: '1', properties: { Name: { type: 'title', title: [{ plain_text: '老年尿失禁機轉', text: { content: '老年尿失禁機轉' } }] }, '上課日期': { date: null } } };
    children[id] = [{ id: id + '_1', type: 'paragraph', paragraph: { rich_text: [{ type: 'text', plain_text: text, text: { content: text }, annotations: {} }] } }];
  };
  seed('oldrec', '🎙️', '錄音筆記內容');
  seed('oldlec', '📊', '舊的投影片筆記');
}
const sheets = { '工作表1': [] };
const uploads = [];
const patched = [];
const completes = [];
const cacheMap = {};
let uuidN = 0;
const driveUploads = {};
const meCalls = [];
const partsSent = [];
const converted = [];
let bid = 0;
const blockParent = {};
const withIds = (pageId, list) => (list || []).map(b => { const x = Object.assign({ id: 'b' + (++bid) }, b); blockParent[x.id] = pageId; return x; });
function notion(method, url, body, auth) {
  const p = url.replace('https://api.notion.com/v1', '');
  let m;
  const pageDb = id => (pages[id] ? pages[id].db : blockParent[id] && pages[blockParent[id]] ? pages[blockParent[id]].db
    : (id.split('_')[0] && pages[id.split('_')[0]] ? pages[id.split('_')[0]].db : ''));
  const db = (m = p.match(/^\/databases\/(db\d)/)) ? m[1] : (m = p.match(/^\/(?:pages|blocks)\/(\w+)/)) ? pageDb(m[1])
    : (body && body.parent ? body.parent.database_id || pageDb(body.parent.page_id) : '');
  if (method === 'post' && p === '/file_uploads') { uploads.push({ auth, name: body.filename, mode: body.mode, parts: body.number_of_parts }); return { id: 'fu' + uploads.length }; }
  if (method === 'post' && /^\/file_uploads\/fu\d+\/complete$/.test(p)) { completes.push(p); return { status: 'uploaded' }; }
  if (db) assert.strictEqual(auth, TOKENS[db], '用錯 token 寫到 ' + db);
  if (db === 'db2' && method === 'patch' && /children$/.test(p) && opt.deptFailAt && ++deptAppends >= opt.deptFailAt) {
    const e = new Error('dept down'); e.code = 400; throw e;
  }
  if (method === 'get' && (m = p.match(/^\/databases\/(db\d)$/))) return { id: m[1], title: [{ plain_text: '課程筆記' }], properties: m[1] === 'db4' ? VS_PROPS : m[1] === 'db2' && opt.deptNoDate ? { Name: { type: 'title' } } : dbProps };
  if (method === 'post' && (m = p.match(/^\/databases\/(db\d)\/query$/))) {
    const qdb = m[1];
    let list = Object.values(pages).filter(x => !x.archived && x.db === qdb);
    const f = body.filter;
    if (f && f.date && f.date.equals) list = list.filter(x => { const d = (x.properties[f.property] || x.properties['上課日期'] || {}).date; return d && d.start === f.date.equals; });
    if (f && f.title) list = list.filter(x => x.properties.Name && x.properties.Name.title[0].plain_text === f.title.equals);
    return { results: list, has_more: false };
  }
  if (method === 'post' && p === '/pages') {
    const id = 'p' + (++pid);
    const pr = JSON.parse(JSON.stringify(body.properties));
    const tk = pr.Name ? 'Name' : Object.keys(pr).find(k => pr[k].title) || 'title';
    pr[tk].title[0].plain_text = pr[tk].title[0].text.content;
    if (!pr['上課日期'] && tk === 'Name') pr['上課日期'] = { date: null };
    pages[id] = { id, db: body.parent.database_id || pageDb(body.parent.page_id), parentPage: body.parent.page_id, url: 'https://notion.example/' + id, icon: body.icon, properties: pr, last_edited_time: String(Date.now()) };
    checkBlocks(body.children || []);
    children[id] = withIds(id, body.children);
    // 真的 Notion：建在頁面底下的子頁面會出現在上層頁面的區塊裡（child_page）
    if (body.parent.page_id) (children[body.parent.page_id] = children[body.parent.page_id] || []).push({ id, type: 'child_page', child_page: { title: pr[tk].title[0].plain_text } });
    return pages[id];
  }
  if ((m = p.match(/^\/blocks\/(\w+)\/children$/)) && method === 'patch') {
    checkBlocks(body.children);
    const list = children[m[1]] || [];
    const add = withIds(m[1], body.children);
    const at = body.after ? list.findIndex(b => b.id === body.after) + 1 : list.length;
    assert.ok(at > 0 || !body.after, 'after 找不到區塊');
    list.splice(at, 0, ...add);
    children[m[1]] = list;
    pages[m[1]].last_edited_time = String(++bid);
    return { results: add };
  }
  if ((m = p.match(/^\/blocks\/(\w+)$/)) && method === 'patch') {     // 更新區塊的 rich_text（補強）
    const hit = Object.keys(children).map(k => (children[k] || []).find(b => b.id === m[1])).find(Boolean);
    assert.ok(hit, '更新的區塊不存在：' + m[1]);
    assert.ok(body[hit.type] && Array.isArray(body[hit.type].rich_text), '更新要帶同類型的 rich_text');
    body[hit.type].rich_text.forEach(r => { assert.ok(!('plain_text' in r) && !('href' in r), '寫回去不能帶 plain_text／href'); r.plain_text = r.text ? r.text.content : ''; });
    hit[hit.type].rich_text = body[hit.type].rich_text;
    patched.push(m[1]);
    return hit;
  }
  if ((m = p.match(/^\/blocks\/(\w+)\/children/)) && method === 'get' && opt.shelf) {
    return { results: (children[m[1]] || []).map((b, i) => Object.assign({ id: m[1] + '_' + i, has_children: false }, b)), has_more: false };
  }
  if ((m = p.match(/^\/blocks\/(\w+)\/children/)) && method === 'get') {
    return { results: (children[m[1]] || []).map(b => Object.assign({ has_children: false }, b)), has_more: false };
  }
  if ((m = p.match(/^\/blocks\/(\w+)$/)) && method === 'delete') {
    const pgId = blockParent[m[1]] || Object.keys(children).find(k => (children[k] || []).some(b => b.id === m[1]));
    children[pgId] = children[pgId].filter(b => b.id !== m[1]);
    pages[pgId].last_edited_time = String(++bid);
    return {};
  }
  if ((m = p.match(/^\/pages\/(\w+)$/))) {
    if (method === 'get') return pages[m[1]];
    if (body.archived) pages[m[1]].archived = true;
    if (body.properties && body.properties.title) pages[m[1]].properties.title = { type: 'title', title: body.properties.title.title.map(x => ({ plain_text: x.text.content })) };
    return pages[m[1]];
  }
  throw new Error('未模擬的 Notion API：' + method + ' ' + p);
}

// ---------- Gemini ----------
let transcribeCalls = 0;
let outlineN = 0;
let quizCalls = 0;
let enhanceCalls = 0;
const boldRanges = [];
const detailPrompts = [];
const haiGemDetail = [];   // 院內 AI 模式：哪個檔案還用了 Gemini 細節萃取
const quizPrompts = [];
let detailOk = 0;
let kpCalls = 0;
let dayLimited = false;
let minuteLimited = false;
const checkPrompts = [];
const TRANSCRIPT_A = Array.from({ length: 30 }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}:00] ${i === 5 ? '【強調】' : ''}今天介紹攝護腺癌的篩檢與治療，第 ${i + 1} 段，tamsulosin 0.4 mg。${'講課內容'.repeat(30)}`).join('\n');
function gemini(model, body) {
  const text = body.contents[0].parts.map(x => x.text || '').join('');
  calls.gen.push({ model, kind: text.slice(0, 20) });
  if (text.includes('考點卡')) quizPrompts.push(text);
  if (opt.video) {
    const part = body.contents[0].parts[0];
    if (text.includes('只看「畫面」')) {
      video.screen.push({ part: part, res: body.generationConfig.mediaResolution, text: text });
      if (opt.video === 'fail') return { code: 400, body: { error: { message: 'bad video' } } };
      const n = video.screen.length;                                  // 第 2 段故意用「這一段裡」的時間
      const body2 = ['[00:00:30] 投影片甲：PSA density 0.15\n欄1 | 欄2', '[02:00] 投影片乙：Gleason 4+3\n[00:15:00] 投影片丙：docetaxel 75 mg/m2'][n - 1] || '無';
      return { code: 200, body: { candidates: [{ content: { parts: [{ text: body2 }] }, finishReason: 'STOP' }] } };
    }
    if (text.includes('專業聽打員')) video.transcribe.push(part);
    if (text.includes('極度詳細的整理')) video.detail.push(text);
    else if (text.includes('醫學筆記的校對編輯')) video.verify.push(text);
  }
  const ok = (t, fr) => ({ code: 200, body: { candidates: [{ content: { parts: [{ text: t }] }, finishReason: fr || 'STOP' }] } });
  const hasPdf = body.contents[0].parts.some(x => x.file_data && x.file_data.mime_type === 'application/pdf');
  if (text.includes('請掃描附上 PDF 的全文') && opt.slides) {
    assert.ok(text.includes('使用者已指定是 slides'), '簡報檔直接指定是投影片');
    if (/^03_/.test(JSON.parse(props.NOTE_JOB_V3 || '{}').fileName || '')) return ok(JSON.stringify({ doc_type: 'slides', doc_title: 'AI 這次取了別的標題', book_title: '', speaker: '', chapter_number: 3, short_cite: '',
      tags: ['腫瘤'], total_pages: 3, tasks: [{ title: '機轉', main: '致病機轉', sections: ['DO'], from_page: 1, to_page: 2 }, { title: '機轉二', main: '致病機轉', sections: ['DU'], from_page: 3, to_page: 3 }] }));
    return ok(JSON.stringify({ doc_type: 'slides', doc_title: '攝護腺癌新知', book_title: 'GU 年會', speaker: '陳醫師', chapter_number: 0, short_cite: '',
      tags: ['腫瘤'], total_pages: 12, tasks: [{ title: '診斷', sections: ['PSA', 'MRI'], from_page: 1, to_page: 6 }, { title: '治療', sections: ['ADT'], from_page: 7, to_page: 12 }] }));
  }
  if (text.includes('請掃描附上 PDF 的全文') && opt.shelf) {
    if (text.includes('使用者已指定是 paper')) {
      return ok(JSON.stringify({ doc_type: 'paper', doc_title: 'Trial of Something in Prostate Cancer', book_title: 'Randomized Controlled Trial', chapter_number: 0, short_cite: 'Wang et al. NEJM 2026',
        tags: ['腫瘤'], total_pages: 3, tasks: [{ title: 'Methods', sections: ['Methods'], from_page: 1, to_page: 3 }] }));
    }
    outlineN = (outlineN || 0) + 1;
    // 看目前處理的檔名決定章號（AI 會讀到各章自己的章名）
    const fnow = (JSON.parse(props.NOTE_JOB_V3 || '{}').fileName) || '';
    const ch = +((fnow.match(/\((\d+)\)/) || [])[1]) || 12;
    const titles = { 1: 'Personal and Professional Development of the Urologist', 11: 'Perioperative Care in Urologic Surgery', 12: 'Fundamentals of Intraoperative Patient Safety',
      120: 'Aging and Geriatric Urology', 13: 'Incisions, Exposure, and Drains', 14: 'Sutures and Suturing', 16: 'Fundamentals of Upper Urinary Tract Drainage', 20: 'Complications of Urologic Surgery', 21: 'Urologic Considerations in Pregnancy' };
    return ok(JSON.stringify({ doc_type: 'textbook', doc_title: titles[ch] || titles[12],
      book_title: ch === 12 ? 'Basics of Urologic Surgery' : 'Campbell-Walsh-Wein Urology', speaker: ch === 20 ? 'Jonathan T. Wingate MD' : '',   // 第 12 章：AI 把分篇名稱當成書名（實際發生過）
      chapter_number: 0, short_cite: '', tags: ['其他'], total_pages: 3, tasks: [{ title: 'History', sections: ['History'], from_page: 1, to_page: 2 }, { title: 'Imaging', sections: ['CT'], from_page: 3, to_page: 3 }] }));
  }
  if (text.includes('請掃描附上 PDF 的全文')) {
    assert.ok(hasPdf, '結構導覽要附 PDF');
    return ok(JSON.stringify({ chapter_title: 'Chapter 12 Evaluation', tags: ['腫瘤', '亂寫'], total_pages: 20, tasks: [
      { title: 'Task 1：History', sections: ['Chief complaint', 'Pain'], from_page: 1, to_page: 4 },
      { title: 'Imaging', sections: ['CT', 'MRI'], from_page: 5, to_page: 12 },
      { title: 'Laboratory', sections: ['Urinalysis'], from_page: 13, to_page: 20 }] }));
  }
  if (text.includes('學術筆記整理專家') && text.includes('極度詳細的整理')) {
    assert.ok(hasPdf, '細節萃取要附 PDF');
    detailPrompts.push(text);
    if (opt.hai) haiGemDetail.push((JSON.parse(props.NOTE_JOB_V3 || '{}').fileName) || '');
    const m = text.match(/PDF 第 (\d+)–(\d+) 頁/);
    if (m[1] === '5' && m[2] === '12') return ok('{"blocks":[{"t":"h1","x":"被截', 'MAX_TOKENS');
    return ok(JSON.stringify({ blocks: [
      { t: 'h1', x: 'Chapter 12 Evaluation' }, { t: 'h2', x: `第 ${m[1]} 頁起` },
      { t: 'ul', x: '==**Hematuria**== 劑量 2 mg' }, { t: 'fig', x: `Figure 12-${m[1]}：流程圖`, pg: +m[1] }, { t: 'ol', x: '若 PSA > 10 → MRI' }
    ] }));
  }
  if (text.includes('教科書筆記的校對編輯')) {
    checkPrompts.push(text);
    return ok(JSON.stringify({ extras: ['若 PSA > 10 → MRI'], corrections: [{ wrong: '劑量 2 mg', right: '劑量 0.2 mg' }], missing: [{ term: 'Pneumaturia', note: '尿中有氣體' }, { term: 'hematuria', note: '重複' }], tables: [] }));
  }
  if (text.includes('還沒人工補強的筆記')) {
    assert.ok(hasPdf, '補強分析要附 PDF');
    assert.ok(text.includes('〔F1〕') && text.includes('〔S1〕'), '筆記全文帶編號');
    enhanceCalls++;
    return ok(JSON.stringify({ kp_total: 3, kp_missing: ['**倦怠**與自殺意念相關（12–14%）', 'KP 一'], figs: [{ i: 1, pg: 1 }], sections: [{ i: 1, from: 1, to: 2 }, { i: 2, from: 3, to: 3 }],
      tables: [], issues: [{ quote: '倦怠率 40%', reason: '原文 p.2 是 50%' }] }));
  }
  if (text.includes('把這個範圍內「所有」以粗體印刷的詞句列出來')) {
    assert.ok(hasPdf, '原文粗體清單要附 PDF');
    const m = text.match(/PDF 第 (\d+)–(\d+) 頁/);
    boldRanges.push(m[1] + '-' + m[2]);
    return ok(JSON.stringify({ bold: m[1] === '1'
      ? [{ term: 'Habits', pg: 1, note_text: '習慣（Habits）', note: '' }, { term: 'Pneumaturia', pg: 1, note_text: '', note: '尿中有氣體' }]
      : [{ term: 'habits', pg: 3, note_text: '習慣（Habits）', note: '' }, { term: 'Burnout rate', pg: 3, note_text: '倦怠率 40%', note: '' }] }));
  }
  if (text.includes('出題老師')) {
    assert.ok(hasPdf, '考點卡要附 PDF');
    quizCalls++;
    return ok(JSON.stringify({
      facts: [{ item: 'NMIBC 高風險', content: 'T1 high grade', pg: 2 }],
      mcq: [{ q: '血尿下一步？', options: ['UA', 'CTU', 'MRI', 'PSA', 'KUB'], answer: 'B', explanation: '原文建議 CTU', pg: 3 }],
      cloze: [{ q: 'BCG 誘導 ___ 週', a: '6', pg: 1 }, { q: 'A;B ___', a: 'x', pg: 2 }]
    }));
  }
  if (text.includes('完整提取原文重點')) {
    assert.ok(hasPdf, '核心重點要附 PDF');
    return ok(JSON.stringify({ blocks: [{ t: 'ul', x: '**PSA** 是重點' }, { t: 'ul', x: '第二點' }] }));
  }
  if (model === 'gemini-3.5-flash-lite' && !dayLimited) {
    dayLimited = true;
    return { code: 429, body: { error: { message: 'Quota exceeded, limit: 500', details: [{ '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } } };
  }
  if (text.includes('專業聽打員')) {
    transcribeCalls++;
    const lines = TRANSCRIPT_A.split('\n');
    if (transcribeCalls === 1) return ok(lines.slice(0, 16).join('\n') + '\n[00:32:00] 被截斷的半', 'MAX_TOKENS');
    assert.ok(text.includes('[00:32:00]'), '接續時要帶入時間點');
    return ok(lines.slice(14).join('\n'));
  }
  if (text.includes('分析這份逐字稿包含')) {
    const n = +text.match(/共 (\d+) 段/)[1];
    return ok(JSON.stringify({ sessions: [{ merge_page_id: '', title: 'AI 取的標題', speaker: '王醫師', tags: ['腫瘤', '不存在的分類'], from_seg: 1, to_seg: n - 2,
      tasks: [{ title: 'Task 1：篩檢', from_seg: 1, to_seg: 3 }, { title: '治療', from_seg: 5, to_seg: n }] }] }));
  }
  if (text.includes('極度詳細的整理')) {
    if (model === 'gemini-3.1-flash-lite' && !minuteLimited) {
      minuteLimited = true;
      return { code: 429, body: { error: { message: 'retry', details: [{ '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '2s' }] } } };
    }
    detailOk++;
    const qa = detailOk === 2 ? [{ t: 'h2', x: '空的小節' }, { t: 'h2', x: 'Q&A 與討論' }, { t: 'p', x: '聽眾問：停藥多久？答：三週。' }] : [];
    return ok(JSON.stringify({ blocks: [
      { t: 'h1', x: 'Task 2：攝護腺癌篩檢' }, { t: 'h2', x: '沒有內容的標題' }, { t: 'p', x: '**PSA** ≥ 4 ng/mL 要進一步評估 [1]。' + '甲'.repeat(2600) },
      { t: 'ul', x: 'tamsulosin 4 mg' }, { t: 'ul', x: '第二層', lv: 1 },
      { t: 'table', rows: [['藥物', '劑量']].concat(Array.from({ length: 120 }, (_, i) => ['藥' + i, i + ' mg'])) },
      { t: 'eq', x: '\\frac{PSA}{volume}' }
    ].concat(qa) }));
  }
  if (text.includes('校對編輯')) return ok(JSON.stringify({ corrections: [{ wrong: 'tamsulosin 4 mg', right: 'tamsulosin 0.4 mg', reason: '逐字稿 0.4 mg' }] }));
  if (text.includes('總編輯')) return ok(JSON.stringify({ needs_reorganization: false, reason: '完整', duplicate_segments: [], courses: [] }));
  if (text.includes('為整堂課整理一次')) {
    kpCalls++;
    return ok(JSON.stringify({ blocks: [{ t: 'ul', x: '' }, { t: 'ul', x: '**重點** 一' }, { t: 'h3', x: 'Take-home message' }, { t: 'ul', x: '早期篩檢' }] }));
  }
  throw new Error('未模擬的 prompt：' + text.slice(0, 60));
}

function fetchMock(url, opt) {
  opt = opt || {};
  const method = (opt.method || 'get').toLowerCase();
  const resp = (code, body, headers) => ({
    getResponseCode: () => code,
    getContentText: () => (typeof body === 'string' ? body : JSON.stringify(body)),
    getContent: () => body,
    getHeaders: () => headers || {}, getAllHeaders: () => headers || {}
  });
  if (/\/file_uploads\/fu\d+\/send$/.test(url)) {
    assert.ok(opt.payload.file, '圖片用 multipart 上傳');
    if (opt.payload.part_number) partsSent.push(opt.payload.part_number);
    return resp(200, { status: 'uploaded' });
  }
  if (url.startsWith('https://api.notion.com')) {
    try { return resp(200, notion(method, url, opt.payload ? JSON.parse(opt.payload) : undefined, opt.headers.Authorization)); }
    catch (e) { if (e.code) return resp(e.code, { message: e.message }); throw e; }
  }
  if (url.includes('/upload/v1beta/files')) { calls.upload++; return resp(200, {}, { 'X-Goog-Upload-URL': 'https://upload.example/s' + calls.upload }); }
  if (url.startsWith('https://upload.example/')) {
    calls.chunks++;
    if (opt.headers['X-Goog-Upload-Command'].includes('finalize')) return resp(200, { file: { name: 'files/x' + calls.upload, uri: 'https://gem.example/x' + calls.upload } });
    return resp(200, {});
  }
  if (url.includes('/macros/s/') && url.includes('action=me')) {                 // 主程式驗證登入
    const sess = decodeURIComponent(url.match(/sess=([^&]*)/)[1]);
    meCalls.push(sess);
    const who = { staff: { email: 'r1@example.com', ok: true }, admin: { email: 'owner@example.com', ok: true, admin: true }, guest: { email: 'someone@gmail.com', ok: false } }[sess];
    return resp(200, { ok: true, value: who || null });
  }
  if (url.startsWith('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable')) {
    const meta = JSON.parse(opt.payload);
    const sid = 's' + (Object.keys(driveUploads).length + 1);
    driveUploads[sid] = { meta, size: +opt.headers['X-Upload-Content-Length'], got: 0, keep: /^轉檔暫存_/.test(meta.name) ? [] : null };
    return resp(200, {}, { Location: 'https://drive-up.example/' + sid });
  }
  if (url.startsWith('https://drive-up.example/')) {
    const u = driveUploads[url.split('/').pop()];
    const [, a, b, total] = opt.headers['Content-Range'].match(/bytes (\d+)-(\d+)\/(\d+)/).map(Number);
    assert.strictEqual(a, u.got, '分段要接著上一段');
    assert.strictEqual(b - a + 1, opt.payload.length, 'Content-Range 和資料長度一致');
    assert.strictEqual(opt.followRedirects, false, '308 不能當成轉址');
    u.got = b + 1;
    if (u.keep) u.keep.push(Buffer.from(opt.payload));
    if (u.got < total) { assert.strictEqual((b + 1) % 262144, 0, '分段要是 256 KB 的倍數'); return resp(308, ''); }
    const f = mkFile(u.meta.name, u.meta.parents[0], total, '', 'application/octet-stream');
    return resp(200, { id: f.id });
  }
  let cm;
  if ((cm = url.match(/drive\/v3\/files\/(\w+)\/copy/))) {        // 簡報轉成 Google 簡報
    const body = JSON.parse(opt.payload);
    if (files[cm[1]].size > 100 * 1024 * 1024) return resp(413, { error: { code: 413, message: 'Request Too Large' } });
    const g = mkFile(body.name, (body.parents && body.parents[0]) || files[cm[1]].folder, 1000, '', body.mimeType);
    converted.push(g.id);
    return resp(200, { id: g.id });
  }
  if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
    const [a, b] = opt.headers.Range.replace('bytes=', '').split('-').map(Number);
    const src = files[url.split('/files/')[1].split('?')[0]];
    if (src && src.raw) return resp(206, Array.from(src.raw.subarray(a, b + 1)).map(x => (x > 127 ? x - 256 : x)));
    return resp(206, new Array(b - a + 1));
  }
  let m;
  if ((m = url.match(/v1beta\/models\/([\w.-]+):generateContent/))) {
    const r = gemini(m[1], JSON.parse(opt.payload));
    return resp(r.code, r.body);
  }
  if (url.includes('/v1beta/models?')) return resp(200, { models: [] });
  if (url.match(/v1beta\/files\//)) { if (method === 'delete') video.deleted.push(url.split('/').pop()); return resp(200, method === 'delete' ? {} : { state: 'ACTIVE' }); }
  throw new Error('未模擬的網址：' + url);
}

const ctx = vm.createContext({
  console,
  Logger: { log: s => logs.push(String(s)) },
  PropertiesService: { getScriptProperties: () => ({
    getProperty: k => (k in props ? props[k] : null), setProperty: (k, v) => { assert.ok(String(v).length < 9000, k + ' 超過 9KB'); props[k] = String(v); },
    deleteProperty: k => { delete props[k]; }, getProperties: () => Object.assign({}, props)
  }) },
  LockService: { getScriptLock: () => ({ tryLock: () => true, releaseLock: () => {} }) },
  CacheService: { getScriptCache: () => ({ get: k => (opt.api && k in cacheMap ? cacheMap[k] : null), put: (k, v) => { cacheMap[k] = v; }, remove: k => { delete cacheMap[k]; } }) },
  ContentService: { MimeType: { JSON: 'json' }, createTextOutput: t => { const o = { text: t, mime: 'text' }; o.setMimeType = m => { o.mime = m; return o; }; return o; } },
  DriveApp: { getFolderById: folder, getFileById: id => { if (!files[id]) throw new Error('no file'); return files[id]; } },
  DocumentApp: {},
  SpreadsheetApp: { openById: id => {
    assert.strictEqual(id, 'sheet1');
    const sheet = t => ({
      getLastRow: () => sheets[t].length,
      getRange: (r, c, nr, nc) => ({
        getValues: () => sheets[t].slice(r - 1, r - 1 + nr).map(x => x.slice(c - 1, c - 1 + nc)),
        setValues: v => { assert.strictEqual(v.length, nr); v.forEach((row, i) => { assert.strictEqual(row.length, nc); sheets[t][r - 1 + i] = row.slice(); }); }
      })
    });
    return { getSheetByName: t => (t in sheets ? sheet(t) : null), insertSheet: t => { sheets[t] = []; return sheet(t); } };
  } },
  UrlFetchApp: { fetch: fetchMock },
  Utilities: { getUuid: () => 'uuid' + (++uuidN), computeDigest: (a, s) => Array.from(Buffer.from(String(s))), DigestAlgorithm: { SHA_256: 'sha' },
    base64EncodeWebSafe: b => Buffer.from(b).toString('base64'), base64Encode: b => Buffer.from(typeof b === 'string' ? b : b.map(x => x || 0)).toString('base64'), Charset: { UTF_8: 'utf8' }, base64Decode: s => Array.from(Buffer.from(s, 'base64')),
    sleep: () => {}, newBlob: (bytes, mime, name) => ({ bytes, mime, name, getName: () => name, getBytes: () => bytes }),
    gzip: b => ({ getBytes: () => Array.from(require('zlib').gzipSync(Buffer.from(b.bytes))).map(x => (x > 127 ? x - 256 : x)) }), formatDate: (d) => new Date(d).toISOString().slice(0, 16).replace('T', ' ').replace(/^(\d{4}-\d{2}-\d{2}) 00:00$/, '$1') },
  Session: { getScriptTimeZone: () => 'Asia/Taipei', getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }), getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
  MailApp: { sendEmail: (to, subj, body) => sent.push({ to, subj, body }) },
  ScriptApp: { getOAuthToken: () => 'tok', getService: () => ({ getUrl: () => '' }) },
  MimeType: { GOOGLE_DOCS: 'application/vnd.google-apps.document', PLAIN_TEXT: 'text/plain' }
});
['Lib.gs', 'Prompts.gs', 'Config.gs', 'Notes.gs', 'Book.gs', 'Reconcile.gs', 'WebApp.gs', 'NotesUpdater.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f }));
// Utilities.formatDate 給 yyyy-MM-dd 用：日期
ctx.Utilities.formatDate = (d, tz, fmt) => fmt === 'yyyy-MM-dd' ? '2026-11-28' : new Date(d).toISOString();
if (opt.shelf) vm.runInContext('CONFIG.BOOK_DETAIL_CHAPTERS = [11, 12, 16, 21];', ctx);   // 只有第 11、12 章做細節萃取
if (opt.shelf || opt.bookDb) vm.runInContext('CONFIG.BOOK_PAGE_TAGS = true;', ctx);   // 這個情境測頁碼標記（預設關閉）
if (opt.quizMode) vm.runInContext("CONFIG.BOOK_EXISTING_PAGE = 'quiz';", ctx);   // 已有筆記的章節只補考點卡
// 院內 AI 模式：控制台切換、拿連線碼；書籤（haiSim）只回答 Campbell 那章，另一章等太久改回 Gemini
const hai = { key: '', rounds: 0, prompts: [], waitSeen: false, fellBack: false };
if (opt.hai) {
  props.NOTES_API_URL = 'https://script.example/exec';
  assert.ok(/院內 AI 模式/.test(ctx.executeAction_('hai_on')) && props.BOOK_ENGINE === 'hai', '控制台切換成院內 AI 模式');
  const code = ctx.executeAction_('hai_code').split('\n').pop();
  assert.ok(/^HAN1:/.test(code), '連線碼 ' + code);
  const c = JSON.parse(Buffer.from(code.slice(5), 'base64').toString('utf8'));
  assert.ok(c.u === 'https://script.example/exec' && c.k && c.k === props.HAI_NOTES_KEY, '連線碼含網址與金鑰');
  assert.strictEqual(ctx.executeAction_('hai_code').split('\n').pop(), code, '再按一次是同一組');
  hai.key = c.k;
}
function haiPost(body) { const o = ctx.doPost({ postData: { contents: JSON.stringify(body) } }); return JSON.parse(o.text); }
function haiSim() {
  const bad = haiPost({ op: 'hai_next', key: 'wrong' });
  assert.ok(!bad.ok && /連線碼不對/.test(bad.err), '連線碼錯誤要擋');
  const r = haiPost({ op: 'hai_next', key: hai.key });
  assert.ok(r.ok, JSON.stringify(r));
  const v = r.value;
  if (v.none) return;
  const st = ctx.statusObj_(true);
  assert.ok(st.current.hai && /等院內 AI/.test(st.current.stage) && st.engine === 'hai', '處理狀態顯示等院內 AI ' + JSON.stringify(st.current));
  hai.waitSeen = true;
  if (!/Campbell/.test(v.file)) {
    // 這一章書籤沒來：假裝已經等了 73 小時 → 下次排程剩下的段落改用 Gemini
    const j = JSON.parse(props.NOTE_JOB_V3);
    j.hai.at = Date.now() - 73 * 3600e3;
    props.NOTE_JOB_V3 = JSON.stringify(j);
    hai.fellBack = true;
    return;
  }
  hai.rounds++;
  assert.ok(v.tasks.length === 3 && v.max > 0 && v.size > 0, JSON.stringify(v).slice(0, 300));
  const pdf = haiPost({ op: 'hai_pdf', key: hai.key, id: v.id, off: 0 });
  assert.ok(pdf.ok && pdf.value.size === v.size && pdf.value.b64.length > 0, '分段下載 PDF');
  const wrong = haiPost({ op: 'hai_put', key: hai.key, id: 'old', n: 0, parts: ['x'] });
  assert.ok(!wrong.ok && /重新按「領取」/.test(wrong.err), '舊的章節不能寫入');
  const todo = v.tasks.filter(t => !t.done);
  todo.forEach(t => {
    assert.ok(t.prompt.includes('{{TEXT}}') && t.prompt.includes('沒有附 PDF') && t.prompt.includes(`PDF 第 ${t.f}–${t.e} 頁`) && t.prompt.includes('**整理表：'), '院內 AI 的 prompt：同樣的筆記規則＋原文位置');
    assert.ok(t.n === 0 ? t.prompt.includes('這是第一個 Task') : t.prompt.includes('就算和上一個 Task 相同也照寫'), '一次領全部 Task：h1 交給程式去重複');
    hai.prompts.push(t.prompt);
    const json = { blocks: [{ t: 'h1', x: 'Chapter 12 Evaluation' }, { t: 'h2', x: `第 ${t.f} 頁起（院內 AI）` }, { t: 'ul', x: '==**Hematuria**== 劑量 2 mg' }, { t: 'fig', x: `Figure 12-${t.f}：流程圖`, pg: t.f }] };
    const parts = t.n === 1
      ? ['好的，以下是整理好的筆記：\n```json\n' + JSON.stringify(json) + '\n```', JSON.stringify({ blocks: [{ t: 'h1', x: 'Chapter 12 Evaluation' }, { t: 'p', x: '第二部分（院內 AI）' }] })]   // 原文太長分兩次問；多了說明文字
      : t.n === 2 ? ['## 第 13 頁起（院內 AI）\n- **Urinalysis** 很重要']   // 沒照格式、回 Markdown
        : [JSON.stringify(json)];
    const put = haiPost({ op: 'hai_put', key: hai.key, id: v.id, n: t.n, parts: parts });
    assert.ok(put.ok, JSON.stringify(put));
  });
  if (todo.length) assert.strictEqual(haiPost({ op: 'hai_next', key: hai.key }).value.tasks.filter(t => !t.done).length, 0, '送完之後再領：全部標成已完成');
}
function checkHai(out) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  assert.ok(hai.waitSeen && hai.rounds >= 1 && hai.fellBack, '有等院內 AI、書籤有來、另一章改回 Gemini');
  const pg = Object.values(pages).filter(x => x.db === 'db1');
  const camp = pg.find(p => children[p.id] && JSON.stringify(children[p.id]).includes('院內 AI'));
  assert.ok(camp, 'Campbell 那章用院內 AI 的回答');
  const blocks = children[camp.id];
  const flat = JSON.stringify(blocks);
  const h1 = blocks.filter(b => b.type === 'heading_1').map(b => b.heading_1.rich_text.map(r => r.text.content).join(''));
  assert.deepStrictEqual(h1, ['Chapter 12 Evaluation', '核心重點 (Key Points)', '🧠 考點卡'], '院內 AI 每段都寫 h1，程式去掉重複 ' + JSON.stringify(h1));
  assert.ok(flat.includes('第 1 頁起（院內 AI）') && flat.includes('第 5 頁起（院內 AI）') && flat.includes('第二部分（院內 AI）') && flat.includes('Urinalysis'), '三段都寫入：分兩次問的合併、Markdown 也轉換');
  assert.ok(flat.includes('yellow_background') && blocks.some(b => b.type === 'callout' && b.callout.icon.emoji === '🖼️'), '螢光筆、圖像描述照常');
  assert.ok(flat.includes('劑量 2 mg') && !flat.includes('Pneumaturia'), '院內 AI 模式不跑 Gemini 補漏檢查');
  assert.ok(!haiGemDetail.some(f => /Campbell/.test(f)) && haiGemDetail.some(f => /Smith/.test(f)), 'Campbell 沒用 Gemini 細節萃取；另一章等太久改用 Gemini ' + JSON.stringify(haiGemDetail));
  assert.ok(out.includes('等院內 AI') && out.includes('改用 Gemini'), '紀錄寫清楚');
  assert.ok(!Object.values(files).some(f => /^hai_/.test(f.name) && !f.trashed), '做完刪掉院內 AI 暫存');
  const after = haiPost({ op: 'hai_next', key: hai.key });
  assert.ok(after.ok && after.value.none, '做完之後沒有要領的');
  console.log(`✓ ${opt.name}：院內 AI 段落 ${hai.prompts.length}，Gemini 呼叫 ${calls.gen.length} 次（細節萃取只有改回 Gemini 的那章 ${haiGemDetail.length}）`);
}


if (opt.api) {
  // 科務入口「📝 筆記」：登入驗證、分段上傳、送出、狀態、控制台權限
  const post = body => { const o = ctx.doPost({ postData: { contents: JSON.stringify(body) } }); assert.strictEqual(o.mime, 'json'); return JSON.parse(o.text); };
  const fail = (body, re, label) => { const r = post(body); assert.ok(!r.ok && re.test(r.err), label + '：' + JSON.stringify(r)); };
  assert.ok(typeof ctx.doGet({ parameter: {} }).text === 'string', 'doGet 只回純文字，不回 HtmlService 網頁');
  fail({ op: 'status' }, /auth/, '沒登入');
  fail({ op: 'status', sess: 'bad' }, /auth/, '登入憑證無效');
  const wg = post({ op: 'whoami', sess: 'guest' }).value;
  assert.deepStrictEqual(JSON.parse(JSON.stringify(wg.types)).map(x => x.name), ['VS lecture', 'Journal reading', 'Book reading', '七院聯合討論會'], '上傳選單：預設的筆記分類');
  delete wg.types;
  assert.deepStrictEqual(wg, { email: 'someone@gmail.com', staff: false, admin: false, owner: 'owner@example.com' });
  // 筆記清單：核可帳號才能看；一般人沒有「我的 workspace」的連結；自己上傳的標出來
  fail({ op: 'notes', sess: 'guest' }, /沒有權限/, '非核可帳號不能看筆記清單');
  const NP = (id, db, t, d) => { pages[id] = { id, db, url: 'https://notion.example/' + id, created_time: '2026-12-05T10:00:00.000Z', properties: { Name: { title: [{ plain_text: t }] }, '上課日期': { date: { start: d } }, Speaker: { multi_select: [{ name: '陳醫師' }] }, '分類': { multi_select: [] } } }; };
  NP('nm1', 'db1', '私人筆記', '2026-12-05'); NP('nd1', 'db2', '科內筆記', '2026-12-05');
  props.NOTE_HISTORY_V1 = JSON.stringify([{ at: Date.now(), m: 'r1@example.com', n: 'x.m4a', t: '科內筆記', d: '2026-12-05', k: 'audio', u: { dept: 'https://notion.example/nd1' } }, { at: 1, m: 'r1@example.com', n: '壞檔.m4a', f: 1 }]);
  const nl = post({ op: 'notes', sess: 'staff' }).value;
  assert.deepStrictEqual(nl.items.map(x => x.title), ['科內筆記'], JSON.stringify(nl));
  assert.ok(nl.items[0].mine && nl.items[0].speaker === '陳醫師' && nl.failed[0].name === '壞檔.m4a' && nl.labels.every(l => l.key !== 'main') && !nl.errors.length);
  const na = post({ op: 'notes', sess: 'admin' }).value;
  assert.deepStrictEqual(na.items.map(x => x.title).sort(), ['私人筆記', '科內筆記'].sort());
  delete pages.nm1; delete pages.nd1; delete props.NOTE_HISTORY_V1;
  // 筆記分類：只有管理員能改；新增「南區月會」（關鍵字＋Notion 連結），刪掉 Book reading
  fail({ op: 'routes', sess: 'staff' }, /只有管理員/, '一般人不能看分類設定');
  fail({ op: 'routes_save', sess: 'staff', types: [] }, /只有管理員/, '一般人不能改分類');
  const rt = post({ op: 'routes', sess: 'admin' }).value;
  assert.ok(rt.types.find(x => x.key === 'vs').ids.dept === '215297bd59bd8034bc3ef8687dd6112c' && rt.targets.length === 2, '預設：科內 VS lecture 資料庫');
  fail({ op: 'routes_save', sess: 'admin', types: [{ name: '' }] }, /沒有名稱/, '名稱必填');
  fail({ op: 'routes_save', sess: 'admin', types: [{ name: '南區月會', links: { dept: 'https://example.com/abc' } }] }, /看不懂/, '連結要是 Notion 的');
  const keep = JSON.parse(JSON.stringify(rt.types)).filter(x => x.key !== 'book').map(x => ({ key: x.key, name: x.name, words: x.words, links: x.ids }));
  const sv = post({ op: 'routes_save', sess: 'admin', types: keep.concat([{ name: '南區月會', words: '南區月會、南區聯合', links: { dept: 'https://www.notion.so/shengmin/南區月會-1234567890abcdef1234567890abcdef?v=ffffffffffffffffffffffffffffffff&pvs=4' } }]) });
  assert.ok(sv.ok, JSON.stringify(sv));
  const nk = sv.value.types.find(x => x.name === '南區月會');
  assert.strictEqual(nk.ids.dept, '1234567890abcdef1234567890abcdef', '連結取資料庫 ID（不是 ?v= 檢視 ID）');
  assert.ok(Array.isArray(sv.value.report) && sv.value.report.some(l => /南區月會/.test(l)), '存檔後馬上檢查每個位置');
  assert.strictEqual(ctx.detectType_('20261210 南區聯合 攝護腺癌'), nk.key, '自己加的關鍵字判斷分類');
  assert.strictEqual(ctx.detectType_('Book reading AUA update'), '', '刪掉的分類不再使用');
  assert.ok(ctx.sessionsTypeText_().includes(nk.key + '＝南區月會') && ctx.sessionsSchema_().properties.sessions.items.properties.lecture_type.enum.includes(nk.key), 'AI 場次拆解也用新的分類清單');
  assert.strictEqual(post({ op: 'whoami', sess: 'staff' }).value.types.length, 4, '上傳選單跟著更新');
  // 自動偵測：在 Notion「教學相關事務」底下新增頁面 → 變成分類
  const ROOT = 'a'.repeat(32);
  const H = (lv, t) => ({ type: 'heading_' + lv, ['heading_' + lv]: { rich_text: [{ plain_text: t }] } });
  const CP = (id, t) => ({ id, type: 'child_page', child_page: { title: t } });
  const CD = (id, t) => ({ id, type: 'child_database', child_database: { title: t } });
  pages[ROOT] = { id: ROOT, db: 'db2', properties: { Name: { title: [{ plain_text: '奇美泌尿科' }] }, '上課日期': { date: null } } };
  children[ROOT] = [{ id: 'cl', type: 'column_list', has_children: true }, H(1, '住院醫師工作規範'), CP('pduty', '值班check list')];
  children.cl = [{ id: 'c1', type: 'column', has_children: true }];
  children.c1 = [H(2, '一般性作業'), CP('pclerk', 'Clerk注意事項'), H(2, '教學相關事務'), CP('pkb', '泌尿醫學知識庫 💯'), CP('pvs', 'VS lecture'), CP('pnm', '南區月會'), CD('dsc', 'Special Case')];
  children.pvs = [CD('dvs', 'VS lecture')];
  children.pnm = [];
  const cur = post({ op: 'routes', sess: 'admin' }).value;
  const sv2 = post({ op: 'routes_save', sess: 'admin', types: cur.types.filter(x => x.name !== '南區月會').map(x => ({ key: x.key, name: x.name, words: x.words, links: x.ids })),
    scan: { dept: { page: 'https://www.notion.so/' + ROOT, heading: '教學相關事務' } }, off: ['泌尿醫學知識庫 💯'] });
  assert.ok(sv2.ok, JSON.stringify(sv2));
  const auto = JSON.parse(JSON.stringify(sv2.value.auto));
  assert.deepStrictEqual(auto.map(a => a.name).sort(), ['Special Case', 'VS lecture', '南區月會', '泌尿醫學知識庫 💯'].sort(), '只取「教學相關事務」底下（欄位裡也找得到），不含其他段落 ' + JSON.stringify(auto));
  assert.ok(auto.find(a => a.name === 'VS lecture').dup, 'VS lecture 已有手動設定：以手動為準');
  assert.ok(auto.find(a => a.name === '泌尿醫學知識庫 💯').off, '關掉的不用');
  const types = ctx.routeTypes_();
  const nm = types.find(x => x.name === '南區月會');
  assert.ok(nm && nm.auto && nm.ids.dept === 'pnm', '新增的「南區月會」頁面自動變成分類（沒有資料庫：在頁面底下建子頁面）');
  assert.ok(types.find(x => x.name === 'Special Case').ids.dept === 'dsc', '資料庫直接用');
  assert.ok(!types.some(x => /知識庫/.test(x.name)), '知識庫不變成分類');
  assert.strictEqual(types.filter(x => x.name === 'VS lecture').length, 1);
  assert.strictEqual(ctx.detectType_('20261220 南區月會 BPH 新藥'), nm.key, '標題有頁面名稱就自動分過去');
  assert.ok(post({ op: 'whoami', sess: 'staff' }).value.types.some(x => x.name === '南區月會'), '上傳選單也出現');
  delete props.NOTE_ROUTES_V1;
  delete props.NOTE_ROUTES_AUTO_V1;
  fail({ op: 'upInit', sess: 'guest', name: 'a.m4a', size: 10 }, /沒有權限/, '非核可帳號不能上傳');
  fail({ op: 'upInit', sess: 'staff', name: 'virus.exe', size: 10 }, /不支援/, '只收錄音、投影片、PDF、逐字稿');
  // 上傳：錄音 9 MB（3 段）＋同一堂課的投影片
  const upload = (name, size) => {
    const init = post({ op: 'upInit', sess: 'staff', name, size, mime: 'audio/mp4' }).value;
    let off = 0, id = '';
    while (off < size) {
      const n = Math.min(init.chunk, size - off);
      const r = post({ op: 'upChunk', token: init.token, offset: off, data: Buffer.alloc(n, 7).toString('base64') });
      assert.ok(r.ok, JSON.stringify(r));
      off += n;
      if (r.value.fileId) id = r.value.fileId; else assert.strictEqual(r.value.next, off);
    }
    return id;
  };
  const a = upload('20261205 新進展.m4a', 9 * 1024 * 1024 + 5);
  const s = upload('20261205 新進展.pptx', 1024 * 1024);
  assert.ok(files[a].name.startsWith('[上傳中] ') && files[a].folder === 'in', '傳完還沒送出：檔名標 [上傳中]、在待整理資料夾');
  assert.strictEqual(ctx.getSortedCandidateFiles_().length, 0, '[上傳中] 的檔案不會被處理');
  const other = mkFile('別人的檔案.pdf', 'done', 10, '', 'application/pdf');
  fail({ op: 'upCommit', sess: 'staff', files: { pdf: [other.id] } }, /不是剛剛上傳/, '不能拿別的檔案 ID 來改名');
  const c = post({ op: 'upCommit', sess: 'staff', files: { audio: [a], slides: [s] }, meta: { title: '攝護腺癌新進展', speaker: '陳醫師', date: '2026-12-05', tags: ['腫瘤', '亂寫'] } });
  assert.ok(c.ok && c.value.audio === 1 && c.value.slides === 1, JSON.stringify(c));
  assert.strictEqual(files[a].name, '20261205 新進展.m4a');
  const fm = JSON.parse(props['FM_' + a]);
  assert.strictEqual(fm.email, 'r1@example.com', '上傳者＝登入帳號（完成後寄信）');
  assert.deepStrictEqual(fm.tags, ['腫瘤']);
  assert.deepStrictEqual(fm.slides, [s], '投影片掛在錄音底下');
  const q = ctx.getSortedCandidateFiles_();
  assert.ok(q.length === 1 && q[0].slidesIds[0] === s && q[0].classDate === '2026-12-05', '送出後排進處理，投影片配對錄音');
  // 狀態、控制台
  const st = post({ op: 'status', sess: 'staff' }).value;
  assert.ok(st.queue.length === 1 && !('lastError' in st), '一般人看得到佇列，看不到錯誤細節');
  fail({ op: 'action', sess: 'staff', action: 'reset_pause' }, /管理員/, '一般人不能按控制台');
  props.NOTE_BREAKER_V3 = JSON.stringify({ paused: true, pausedAt: 'x', lastError: '測試錯誤' });
  assert.strictEqual(post({ op: 'status', sess: 'admin' }).value.lastError, '測試錯誤');
  assert.ok(post({ op: 'action', sess: 'admin', action: 'reset_pause' }).ok && !props.NOTE_BREAKER_V3, '管理員可以解除暫停');
  fail({ op: 'action', sess: 'admin', action: 'reconcile_date', date: 'x' }, /日期/, '日期檢查');
  // 從雲端硬碟複製：檔案連結、資料夾連結、讀不到的連結
  const mine = mkFile('Grand Round 錄音.m4a', 'mydrive', 300 * 1024 * 1024, '', 'audio/mp4');
  subfolders.mf = { name: '本週課程', parent: 'mydrive' };
  mkFile('BPH 新藥.pptx', 'mf', 2048, '', 'application/vnd.openxmlformats-officedocument.presentationml.presentation');
  mkFile('筆記.docx', 'mf', 100, '', 'application/msword');
  const realFolder = ctx.DriveApp.getFolderById;
  ctx.DriveApp.getFolderById = id => { if (['in', 'done', 'mf'].indexOf(id) < 0) throw new Error('no folder'); return realFolder(id); };
  assert.strictEqual(post({ op: 'whoami', sess: 'staff' }).value.owner, 'owner@example.com', '告訴使用者要共用給哪個帳號');
  fail({ op: 'driveCopy', sess: 'guest', links: ['https://drive.google.com/file/d/' + mine.id + 'xxxxxxxxxxxxxxxxxxxx/view'] }, /沒有權限/, '非核可帳號不能複製');
  fail({ op: 'driveCopy', sess: 'staff', links: ['https://drive.google.com/file/d/abcdefghijklmnopqrstuvwx/view'] }, /共用給 owner@example\.com/, '讀不到的檔案要說明怎麼共用');
  fail({ op: 'driveCopy', sess: 'staff', links: ['亂打的字'] }, /看不懂/, '不是連結');
  // mock 的檔案 ID 很短，補成 Drive 長度：直接用 ID 本身（20 碼以上）
  const longId = id => { files['x'.repeat(20) + id] = files[id]; return 'x'.repeat(20) + id; };
  const dc = post({ op: 'driveCopy', sess: 'staff', links: ['https://drive.google.com/file/d/' + longId(mine.id) + '/view?usp=sharing'] });
  assert.ok(dc.ok && dc.value.files.length === 1, JSON.stringify(dc));
  const copy = files[dc.value.files[0].id];
  assert.ok(copy.folder === 'in' && copy.name === '[上傳中] Grand Round 錄音.m4a' && copy.size === mine.size && mine.folder === 'mydrive', '在 Drive 裡複製到待整理（原檔不動、不受上傳大小拖累）');
  ctx.DriveApp.getFolderById = id => { if (id === 'y'.repeat(20) + 'mf') return realFolder('mf'); if (['in', 'done'].indexOf(id) < 0) throw new Error('no folder'); return realFolder(id); };
  const df = post({ op: 'driveCopy', sess: 'staff', links: ['https://drive.google.com/drive/folders/' + 'y'.repeat(20) + 'mf?usp=sharing'] });
  assert.ok(df.ok && df.value.files.length === 1 && df.value.files[0].name === 'BPH 新藥.pptx', '資料夾：只複製支援的檔案 ' + JSON.stringify(df));
  const c2 = post({ op: 'upCommit', sess: 'staff', files: { audio: [copy.id], slides: [df.value.files[0].id] }, meta: { title: 'Grand Round', date: '2026-12-06' } });
  assert.ok(c2.ok && copy.name === 'Grand Round 錄音.m4a', '複製的檔案一樣用送出排進處理');
  ctx.DriveApp.getFolderById = realFolder;
  // 🔁 重跑（管理員）：列出已處理的檔案、搬回去重新整理
  fail({ op: 'recent', sess: 'staff' }, /管理員/, '一般人不能重跑');
  const recR = post({ op: 'recent', sess: 'admin' }); assert.ok(recR.ok, JSON.stringify(recR)); const rec = recR.value.files;
  const odd = rec.find(x => x.name === '別人的檔案.pdf');
  assert.ok(odd && odd.kind === 'pdf' && odd.where === 'processed', '列出已處理資料夾裡的 PDF ' + JSON.stringify(rec));
  assert.ok(!rec.some(x => /^逐字稿_/.test(x.name)), '逐字稿等中間檔不列');
  const rr = post({ op: 'rerun', sess: 'admin', id: odd.id, mode: 'redo' });
  assert.ok(rr.ok && other.folder === 'in' && other.name === '[書] 別人的檔案.pdf', '搬回待整理、標成 PDF 筆記 ' + JSON.stringify(rr));
  const rq = ctx.getSortedCandidateFiles_().find(x => x.file.getId() === other.id);
  assert.ok(rq && rq.info.kind === 'book' && rq.meta.redo === true && rq.meta.email === 'owner@example.com', '排進處理、記下整章重做與通知對象');
  fail({ op: 'rerun', sess: 'admin', id: mine.id }, /不在「已處理」/, '不能拿別的檔案來重跑');
  // 從雲端硬碟選檔案：只能瀏覽 NOTE_BROWSE_ROOTS 底下；PDF 用捷徑加入（原檔不動）
  fail({ op: 'driveBrowse', sess: 'staff' }, /NOTE_BROWSE_ROOTS/, '還沒設定開放的資料夾');
  props.NOTE_BROWSE_ROOTS = 'camp';
  subfolders.camp = { name: 'Campbell', parent: 'mydrive' };
  subfolders.vol1 = { name: 'Volume I (1-65)', parent: 'camp' };
  subfolders.secret = { name: '私人', parent: 'mydrive' };
  const ch15 = mkFile('Chapter (15).pdf', 'vol1', 2048, '', 'application/pdf');
  mkFile('Chapter (2).pdf', 'vol1', 2048, '', 'application/pdf');
  mkFile('說明.docx', 'vol1', 10, '', 'application/msword');
  const priv = mkFile('私人檔案.pdf', 'secret', 10, '', 'application/pdf');
  fail({ op: 'driveBrowse', sess: 'guest' }, /沒有權限/, '非核可帳號不能瀏覽');
  assert.deepStrictEqual(post({ op: 'driveBrowse', sess: 'staff' }).value.folders, [{ id: 'camp', name: 'Campbell' }], '最上層只列開放的資料夾');
  const v1 = post({ op: 'driveBrowse', sess: 'staff', folder: 'vol1' }).value;
  assert.deepStrictEqual(v1.path.map(x => x.name), ['Campbell', 'Volume I (1-65)'], '路徑（麵包屑）');
  assert.deepStrictEqual(v1.files.map(x => x.name), ['Chapter (2).pdf', 'Chapter (15).pdf'], '只列支援的檔案，依章號排序');
  fail({ op: 'driveBrowse', sess: 'staff', folder: 'secret' }, /範圍/, '範圍外的資料夾不能看');
  fail({ op: 'drivePick', sess: 'staff', type: 'pdf', ids: [priv.id] }, /範圍/, '範圍外的檔案不能選');
  const pk = post({ op: 'drivePick', sess: 'staff', type: 'pdf', ids: [ch15.id] });
  assert.ok(pk.ok, JSON.stringify(pk));
  const sc = files[pk.value.files[0].id];
  assert.ok(sc.mime === 'application/vnd.google-apps.shortcut' && sc.getTargetId() === ch15.id && sc.folder === 'in' && sc.name === '[上傳中] Chapter (15).pdf', 'PDF 用捷徑加入待整理');
  const c3 = post({ op: 'upCommit', sess: 'staff', files: { pdf: [sc.id] }, pdfKind: 'textbook', meta: {} });
  assert.ok(c3.ok && c3.value.pdf === 1 && ch15.folder === 'vol1', '送出：原檔不動 ' + JSON.stringify(c3));
  const qe = ctx.getSortedCandidateFiles_().find(x => x.file.getId() === ch15.id);
  assert.ok(qe && qe.info.kind === 'book' && qe.meta && qe.meta.email === 'r1@example.com', '排進 PDF 筆記，完成後寄信給選檔的人');
  assert.ok(post({ op: 'driveBrowse', sess: 'staff', folder: 'vol1' }).value.files.find(x => x.name === 'Chapter (15).pdf').queued, '已排進處理的檔案標示出來');
  const before = meCalls.length;
  post({ op: 'status', sess: 'staff' });
  assert.strictEqual(meCalls.length, before, '登入驗證有快取');
  console.log(`✓ ${opt.name}：上傳 ${Object.keys(driveUploads).length} 個檔案，驗證登入 ${meCalls.length} 次`);
  return;
}

if (opt.legacy) {
  const T = x => ({ rich_text: [{ type: 'text', text: { content: x }, plain_text: x }] });
  const id = 'p' + (++pid);
  pages[id] = { id, db: 'db1', url: 'https://notion.example/' + id, last_edited_time: '1',
    properties: { Name: { title: [{ plain_text: '舊頁面', text: { content: '舊頁面' } }] }, '上課日期': { date: { start: '2026-11-28' } } } };
  children[id] = withIds(id, [
    { type: 'heading_1', heading_1: T('結石治療') }, { type: 'paragraph', paragraph: T('結石內容'.repeat(80)) },
    { type: 'divider', divider: {} }, { type: 'heading_1', heading_1: T('核心重點 (Key Points)') },
    { type: 'heading_1', heading_1: T('第二段') }, { type: 'paragraph', paragraph: T('第二段內容'.repeat(40)) },
    { type: 'heading_1', heading_1: T('核心重點 (Key Points)') }, { type: 'heading_3', heading_3: T('Take-home message') },
    { type: 'divider', divider: {} }, { type: 'heading_2', heading_2: T('Q&A 與討論環節') }, { type: 'paragraph', paragraph: T('問答') }
  ]);
}

// 表單上傳者的通知信
if (opt.shelf) {
  // PDF 轉筆記表單：上傳者選「教科書」
  const up = mkFile('Chapter (120).pdf', 'formUploads', PDF.latin1.length, PDF.latin1, 'application/pdf');
  const item = (t, v) => ({ getItem: () => ({ getTitle: () => t }), getResponse: () => v });
  ctx.onNoteFormSubmit({ response: { getRespondentEmail: () => 'resident@example.com', getItemResponses: () => [item('PDF 檔', [up.id]), item('文件類型', '教科書')] } });
  assert.strictEqual(up.folder, 'book', '表單上傳的 PDF 搬到 PDF 資料夾');
} else {
  props['FM_f1'] = JSON.stringify({ email: 'resident@example.com', title: '', speaker: '', date: '', tags: [], slides: [] });
  if (opt.route) {
    props.NOTION_DEPT_ROUTE_VS = 'db4';
    props['FM_f1'] = JSON.stringify({ email: 'resident@example.com', title: '', speaker: '陳致豪醫師', date: '', tags: ['排尿障礙與婦女泌尿', '男性學'], ltype: 'vs', slides: [] });
  }
}

for (let i = 0; i < 30 && (i === 0 || props.NOTE_JOB_V3 || ((opt.book || opt.slides) && i < 8) || (opt.shelf && i < 16) || (opt.drive && i < 14)); i++) { ctx.processFilesToNotes(); if (opt.hai) haiSim(); }

function checkSlides(out) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  assert.ok(!props.NOTE_BREAKER_V3 || !JSON.parse(props.NOTE_BREAKER_V3).paused, '不應該暫停');
  const T = p => (p.properties.Name || p.properties.title).title[0].plain_text;
  const deck = Object.values(pages).filter(p => p.db === 'db1' && T(p) === '攝護腺癌新知');
  const form = Object.values(pages).filter(p => p.db === 'db1' && T(p) === '院際研討會：BPH 新藥');
  assert.strictEqual(deck.length, 1, '只有投影片也能做成課程筆記');
  assert.strictEqual(form.length, 1, '表單只上傳投影片：用表單填的課程名稱');
  // 科內：放在指定頁面（CONFIG.SLIDES_PAGE_DEFAULT）底下的會議分頁「GU 年會」裡，會議分頁只建一次
  const meets = Object.values(pages).filter(p => p.parentPage === '33c297bd59bd8035af1de7aaa0e4589d' && T(p) === 'GU 年會');
  assert.strictEqual(meets.length, 1, '科內自動建會議分頁「GU 年會」（只建一次）');
  assert.ok(Object.values(pages).some(p => p.parentPage === meets[0].id && T(p) === '攝護腺癌新知'), '科內 workspace 也有，放在會議分頁裡');
  // 新會議記進會議清單，日期用檔名的
  const ml = JSON.parse(props.NOTE_MEETINGS_V1 || '[]');
  assert.ok(ml.some(m => m.n === 'GU 年會' && m.d === '2026-12-01'), '新會議自動記進清單：' + props.NOTE_MEETINGS_V1);
  // 我的 workspace：分類加上會議名稱
  assert.ok(deck[0].properties['分類'].multi_select.some(x => x.name === 'GU 年會'), '分類用會議名稱');
  assert.strictEqual(deck[0].properties['上課日期'].date.start, '2026-12-01', '投影片筆記填上課日期（檔名）');
  assert.strictEqual(form[0].properties['上課日期'].date.start, '2026-12-02', '表單填的日期');
  assert.deepStrictEqual(deck[0].properties.Speaker.multi_select.map(x => x.name), ['陳醫師'], '講者：投影片封面');
  assert.deepStrictEqual(form[0].properties.Speaker.multi_select.map(x => x.name), ['王醫師'], '講者：表單優先');
  assert.ok(!Object.values(pages).some(p => /結石/.test(T(p)) && p.icon && p.icon.emoji === '📊'), '錄音的同名簡報不單獨做成投影片筆記');
  [deck[0], form[0]].forEach(p => {
    const b = children[p.id];
    const last = b[b.length - 1];
    assert.strictEqual(last.type, 'file', '頁面最後附上簡報原檔');
    assert.ok(/^fu\d+$/.test(last.file.file_upload.id));
    assert.ok(JSON.stringify(b[b.length - 2]).includes('📎 投影片原檔'));
    assert.ok(JSON.stringify(b).includes('核心重點 (Key Points)'), '有核心重點');
  });
  assert.ok(uploads.some(u => u.name === '20261201 攝護腺癌新知.pptx' && u.mode === 'multi_part' && u.parts === 3), '25 MB 簡報分 3 段上傳');
  assert.ok(partsSent.length >= 3 && completes.length >= 1, '分段上傳完要 complete');
  assert.ok(uploads.some(u => u.name === '院際研討會.pptx' && u.mode === 'single_part'), '小檔一次上傳');
  assert.ok(detailPrompts.some(t => t.includes('課程／演講投影片') && t.includes('每一頁是一張投影片')), '投影片用投影片的整理規則');
  // 03 開頭的講義：圖從自己的 PDF 拆，不拿 Campbell 第 3 章的；重做寫回原本那頁，不多一頁、不動同名錄音筆記
  const old = pages.oldlec;
  const same = Object.values(pages).filter(p => p.db === 'db1' && T(p) === '老年尿失禁機轉');
  assert.deepStrictEqual(same.map(p => p.id).sort(), ['oldlec', 'oldrec'], '重做不多一頁');
  const lb = JSON.stringify(children.oldlec);
  assert.ok(!lb.includes('舊的投影片筆記') && lb.includes('核心重點'), '舊內容換成新的');
  assert.ok(JSON.stringify(children.oldrec).includes('錄音筆記內容'), '同名的錄音筆記不動');
  assert.ok(Object.values(pages).some(p => p.parentPage === 'oldlec' && JSON.stringify(children[p.id]).includes('舊的投影片筆記')), '舊內容有備份');
  const lh1 = children.oldlec.filter(b => b.type === 'heading_1').map(b => b.heading_1.rich_text.map(r => r.text.content).join(''));
  assert.deepStrictEqual(lh1, ['致病機轉', '核心重點 (Key Points)'], '大主題固定、只出現一次 ' + lh1);
  assert.strictEqual(children.oldlec.filter(b => b.type === 'table_of_contents').length, 1, '最上面有一個目錄');
  assert.ok(children.oldlec.findIndex(b => b.type === 'table_of_contents') < children.oldlec.findIndex(b => b.type === 'heading_1'), '目錄在最前面');
  assert.ok(detailPrompts.some(t => t.includes('大主題「致病機轉」') && t.includes('前面 Task 已經寫過的小節')), '後面的 Task 知道前面寫過什麼');
  const imgs = children.oldlec.filter(b => b.type === 'image');
  assert.strictEqual(imgs.length, 3, '三頁的圖都從講義本身拆出來');
  const up = uploads.filter(u => /^p\d+_\d+\.(png|jpg)$/.test(u.name)).map(u => u.name);
  assert.deepStrictEqual([...new Set(up)], ['p1_1.png', 'p2_2.png', 'p3_3.jpg'], '沒有 Campbell 資料夾的圖 ' + up);
  assert.ok(!out.includes('圖片來自資料夾'), '投影片不用圖片資料夾');
  assert.ok(detailPrompts.every(t => t.includes('嚴格依照來源') && !t.includes('整理表')), '投影片：嚴格依照來源、不另外做整理表');
  assert.ok(checkPrompts.length && checkPrompts.every(t => t.includes('extras')), '檢查有沒有來源以外的內容');
  assert.ok(!lb.includes('若 PSA > 10'), '來源沒有的內容拿掉');
  const pdfs = Object.values(files).filter(f => f.name.startsWith('投影片PDF_'));
  assert.ok(pdfs.length === 3 && pdfs.every(f => f.folder === 'done'), '三份簡報都轉成 PDF（含錄音附的）');
  assert.ok(converted.length === 3 && converted.every(id => files[id].trashed), '暫存的 Google 簡報刪掉');
  // 超過 100 MB 的 .pptx（2026-12-23 實際發生：105 MB → 413）：影片換成空檔再轉，原檔不動
  const zip = list => {
    const parts = []; const cds = []; let at = 0;
    list.forEach(([name, data]) => {
      const n = Buffer.from(name); const h = Buffer.alloc(30); h.writeUInt32LE(0x04034b50, 0); h.writeUInt32LE(data.length, 18); h.writeUInt32LE(data.length, 22); h.writeUInt16LE(n.length, 26);
      const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt32LE(data.length, 20); c.writeUInt32LE(data.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(at, 42);
      parts.push(h, n, data); cds.push(c, n); at += 30 + n.length + data.length;
    });
    const cd = Buffer.concat(cds); const e = Buffer.alloc(22); e.writeUInt32LE(0x06054b50, 0); e.writeUInt16LE(list.length, 8); e.writeUInt16LE(list.length, 10); e.writeUInt32LE(cd.length, 12); e.writeUInt32LE(at, 16);
    return Buffer.concat(parts.concat([cd, e]));
  };
  const M = 1024 * 1024;
  const PPTX2 = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
  const big = (name, list) => { const raw = zip(list); const f = mkFile(name, 'in', raw.length, '', PPTX2); f.raw = raw; return f; };
  const b1 = big('大檔.pptx', [['ppt/slides/slide1.xml', Buffer.from('<p:sld>內容</p:sld>')], ['ppt/media/media1.mp4', Buffer.alloc(92 * M)], ['ppt/media/image1.png', Buffer.alloc(9 * M, 7)]]);
  assert.ok(ctx.slidesToPdf_(b1.id), '超過 100 MB 也轉得出 PDF');
  const slimUp = Object.values(driveUploads).filter(u => u.keep).pop();
  const slim = Buffer.concat(slimUp.keep);
  assert.ok(slim.length === slimUp.size && slim.length > 9 * M && slim.length < 10 * M, '只拿掉影片 ' + slim.length);
  assert.ok(slim.includes(Buffer.from('<p:sld>內容</p:sld>')) && slim.includes(Buffer.alloc(9 * M, 7)), '文字和圖原封不動');
  assert.strictEqual(b1.size, b1.raw.length, '原檔不動');
  assert.ok(Object.values(files).filter(f => /^轉檔暫存_大檔/.test(f.name)).every(f => f.trashed), '暫存檔都刪掉');
  const b2 = big('都是文字.pptx', [['ppt/slides/slide1.xml', Buffer.alloc(101 * M)]]);
  assert.throws(() => ctx.slidesToPdf_(b2.id), /另存新檔/, '真的縮不下來：告訴使用者改存 PDF');
  delete files[b1.id];
  delete files[b2.id];
  assert.ok(Object.values(files).filter(f => /\.pptx$/.test(f.name)).every(f => f.folder === 'done'), '簡報原檔歸檔');
  const mail = sent.find(m => m.to === 'resident@example.com' && m.subj.includes('院際研討會'));
  assert.ok(mail && mail.subj.includes('課程筆記完成') && mail.body.includes('原始簡報檔附在頁面最後'), '通知上傳者');
  console.log(`✓ ${opt.name}：Gemini 呼叫 ${calls.gen.length} 次，Notion 檔案上傳 ${uploads.length} 個（分段 ${partsSent.length}）`);
}

function checkBook(out) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  assert.ok(!props.NOTE_BREAKER_V3 || !JSON.parse(props.NOTE_BREAKER_V3).paused, '不應該暫停');
  const mainDb = opt.bookDb ? 'db3' : 'db1';
  const pg = Object.values(pages).filter(x => x.db === mainDb);
  const pg2 = Object.values(pages).filter(x => x.db === 'db2');
  assert.strictEqual(pg.length, 2, '兩份 PDF 各一頁');
  assert.strictEqual(pg2.length, 2, '科內 workspace 也要有');
  if (opt.bookDb) assert.ok(!Object.values(pages).some(x => x.db === 'db1'), '有教科書資料庫就不寫進課程筆記資料庫');
  pg.forEach(p => assert.strictEqual(!!p.properties['上課日期'].date, !!opt.bookDb, opt.bookDb ? '教科書資料庫要填日期' : '同一個資料庫時不填日期'));
  pg2.forEach(p => assert.ok(!p.properties['上課日期'].date, '科內沒有教科書資料庫：不填日期'));
  assert.deepStrictEqual(pg.map(p => p.properties.Name.title[0].plain_text).sort(), ['Ch 12 : Evaluation', 'Ch 3 : Evaluation'], '標題：檔名章號＋章節大標題（Ch N : 標題）');
  assert.ok(pg.every(p => JSON.stringify(p.properties['分類'].multi_select.map(x => x.name)) === '["腫瘤"]'), '分類只留清單內的');
  pg.forEach(p => {
    const blocks = children[p.id];
    const flat = JSON.stringify(blocks);
    const h1 = blocks.filter(b => b.type === 'heading_1').map(b => b.heading_1.rich_text.map(r => r.text.content).join(''));
    assert.deepStrictEqual(h1, ['Chapter 12 Evaluation', '核心重點 (Key Points)', '🧠 考點卡'], '同一個章節大標題只出現一次；最後是考點卡');
    if (opt.bookDb) assert.ok(flat.includes('第 1 頁起（p.1–4）') && flat.includes('第 13 頁起（p.13–20）'), 'BOOK_PAGE_TAGS 開啟：h2 後面加頁碼');
    else assert.ok(flat.includes('第 1 頁起') && !/（p\.\d/.test(flat) && !/"caption":\[\{[^\]]*p\.\d/.test(flat), 'BOOK_PAGE_TAGS 預設關閉：標題、圖說、考點卡都不寫頁碼');
    assert.ok(blocks.some(b => b.type === 'callout' && b.callout.icon.emoji === '🖼️'), '圖像描述 Callout');
    assert.ok(flat.includes('yellow_background'), '原文粗體加螢光筆');
    assert.ok(flat.includes('劑量 0.2 mg') && !flat.includes('劑量 2 mg'), '補漏檢查修正數據');
    assert.ok(flat.includes('補充：原文粗體與表格') && flat.includes('Pneumaturia'), '補上漏抓的粗體字');
    assert.ok((flat.match(/尿中有氣體/g) || []).length === 1 && !flat.includes('重複'), '已經有的粗體字不重複補；前面 Task 補過的不再補');
    const kpAt = blocks.findIndex(b => b.type === 'heading_1' && JSON.stringify(b).includes('核心重點'));
    const kpEnd = blocks.findIndex((b, i) => i > kpAt && b.type === 'divider');
    const kp = blocks.slice(kpAt + 1, kpEnd);
    const quiz = blocks.slice(kpEnd);
    assert.ok(quiz.filter(b => b.type === 'toggle').length === 3 && quiz.some(b => b.type === 'table'), '考點卡：必背表、單選題與填空卡的答案收在 toggle');
    assert.ok(!JSON.stringify(quiz.filter(b => b.type !== 'toggle')).includes('原文建議 CTU'), '答案只在 toggle 裡');
    assert.ok(kp.length === 2 && kp.every(b => b.bulleted_list_item.rich_text.every(r => r.annotations && r.annotations.color === 'yellow_background')), '核心重點整段螢光筆');
    assert.ok(flat.includes('第 5 頁起') && flat.includes('第 9 頁起'), '被截斷的 Task 依頁碼拆半重做');
  });
  const noIdsB = l => JSON.stringify(l, (k, v) => (k === 'id' ? undefined : v));
  assert.strictEqual(noIdsB(children[pg2[0].id]), noIdsB(children[pg[0].id]), '兩邊內容相同');
  assert.ok(Object.values(files).filter(f => f.name.endsWith('.pdf')).every(f => f.folder === 'done'), 'PDF 都歸檔');
  assert.ok(!Object.values(files).some(f => f.name.startsWith('逐字稿_')), '教科書不產生逐字稿檔');
  assert.ok(!out.includes('當日統整'), '教科書不跑當日統整');
  const detail = calls.gen.filter(c => c.kind.includes('你現在是一位專業的學術筆記')).length;
  console.log(`✓ ${opt.name}：Gemini 呼叫 ${calls.gen.length} 次（結構導覽＋細節萃取＋核心重點 ${detail}），Notion 頁面 ${pg.length}`);
}

function checkShelf(out) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  assert.ok(!props.NOTE_BREAKER_V3 || !JSON.parse(props.NOTE_BREAKER_V3).paused, '不應該暫停');
  const txt = id => JSON.stringify(children[id]);
  assert.strictEqual(children.c11.length, 4, '人工整理過、也有考點卡的第 11 章不動');
  assert.ok(out.includes('已經人工整理過也有考點卡，略過'), '記錄略過原因');
  // 第 14 章：人工整理過 → 只在最後補考點卡，原本的區塊不動
  assert.strictEqual(children.c14[1].paragraph.rich_text.length, 3, '人工整理過的內容不動');
  assert.ok(txt('c14').includes('🧠 考點卡') && !txt('c14').includes('核心重點') && !txt('c14').includes('自動補強'), '第 14 章只補考點卡');
  assert.ok(!patched.some(id => /^c14/.test(id)), '第 14 章沒有任何區塊被改');
  // 第 13 章：NotebookLM 草稿 → 補強（只加不刪）
  const c13 = children.c13;
  const p3 = c13.find(b => b.id === 'c13_3').paragraph.rich_text;
  const habit = p3.find(r => r.text.content === '習慣（Habits）');
  assert.ok(habit && habit.annotations.bold && habit.annotations.color === 'yellow_background', '**字** 變真粗體，原文粗體加螢光筆');
  assert.strictEqual(p3.map(r => r.text.content).join(''), '習慣（Habits）的養成很重要；之後再提到習慣（Habits）', '文字沒變（只去掉 **）');
  assert.strictEqual(p3.filter(r => r.annotations.color === 'yellow_background').length, 1, '同一個詞只標第一次');
  assert.strictEqual(c13.find(b => b.id === 'c13_2').heading_2.rich_text.map(r => r.text.content).join(''), '個人發展（p.1–2）', 'h2 加頁碼');
  const figAt = c13.findIndex(b => b.id === 'c13_4');
  assert.strictEqual(c13[figAt + 1].type, 'image', '圖片插在圖像描述後面');
  assert.ok(c13.find(b => b.id === 'c13_7').bulleted_list_item.rich_text.every(r => r.annotations.color === 'yellow_background'), '舊的核心重點加螢光筆');
  assert.strictEqual(c13.find(b => b.id === 'c13_6').heading_2.rich_text.map(r => r.text.content).join(''), '核心重點 (Key Points)', '核心重點標題不加頁碼');
  assert.ok(txt('c13').includes('倦怠率 40%') && txt('c13').includes('⚠️ 可能和原文不一致') && txt('c13').includes('原文 p.2 是 50%'), '可能錯的只列出來，原句不改');
  assert.ok(boldRanges.includes('1-2') && boldRanges.includes('3-3'), '原文粗體每個 Task 範圍各查一次');
  const ids13 = c13.map(b => b.id);
  const pneu = c13.findIndex(b => JSON.stringify(b).includes('Pneumaturia'));
  assert.ok(pneu > ids13.indexOf('c13_5') && pneu < ids13.indexOf('c13_6'), '漏掉的粗體插在對應小節（p.1–2）最後、核心重點之前');
  assert.ok(JSON.stringify(c13[pneu]).includes('yellow_background') && JSON.stringify(c13[pneu]).includes('📌'), '補上的粗體加螢光筆、標 📌');
  const kpAdd = c13.findIndex(b => JSON.stringify(b).includes('自殺意念相關'));
  assert.ok(kpAdd === ids13.indexOf('c13_7') + 1, '漏掉的 Key Point 插在核心重點最後');
  assert.strictEqual(c13.filter(b => JSON.stringify(b).includes('KP 一')).length, 1, '已經有的 Key Point 不重複');
  assert.ok(txt('c13').includes('完整性檢查') && txt('c13').includes('原文粗體 3 個 → 筆記原有 2 個') && txt('c13').includes('補上 1 個') && txt('c13').includes('框格 3 點 → 補上 1 點'), '頁尾完整性檢查');
  assert.strictEqual(c13.filter(b => /^heading_/.test(b.type) && /核心重點/.test(JSON.stringify(b))).length, 1, '已有核心重點就不再補');
  assert.ok(txt('c13').includes('🧠 考點卡'), '草稿最後補考點卡');
  assert.ok(out.includes('但在「Campbell Urology」找到同章號、同章名的分頁'), '書名判斷錯（分篇名稱）時，用章號＋章名在其他書找到正確分頁');
  assert.strictEqual(children.hin12.length, 1, 'Hinman 同章號、不同章名的分頁不動');
  assert.ok(!Object.values(pages).some(p => p.parentPage === 'hin'), '不在 Hinman 底下新建');
  assert.strictEqual(enhanceCalls, 2, '補強分析每章一次（第 13、16 章）');
  // 第 16 章：NotebookLM 草稿但過度簡略（Key Points、原文粗體都不到六成）→ 備份後重做
  assert.ok(out.includes('舊筆記過度簡略'), '判斷過度簡略');
  const bak = Object.values(pages).find(p => p.parentPage === 'c16');
  assert.ok(bak && bak.properties.title.title[0].plain_text.startsWith('【備份】重做前的舊筆記') && !/備份中/.test(bak.properties.title.title[0].plain_text), '備份子頁建在章節頁裡、做完才改名');
  assert.ok(JSON.stringify(children[bak.id]).includes('過度簡化的舊內容') && JSON.stringify(children[bak.id]).includes('只有一句'), '舊內容完整複製到備份');
  assert.ok(!txt('c16').includes('過度簡化的舊內容'), '原頁的舊內容清掉');
  assert.ok(txt('c16').includes('第 1 頁起') && txt('c16').includes('核心重點 (Key Points)') && txt('c16').includes('🧠 考點卡'), '原頁重做完整筆記');
  assert.ok(!txt('c16').includes('自動補強'), '重做就不補強');
  // 第 20 章：上傳時選成投影片 → 檔名是章節格式，改當教科書，寫進 Campbell（不進課程筆記資料庫、不填講者）
  assert.ok(out.includes('「Chapter (20).pdf」看起來是教科書章節'), '投影片改回教科書');
  const p20 = Object.values(pages).find(p => p.parentPage === 'cu' && /^Ch 20 : /.test(p.properties.title.title[0].plain_text));
  assert.ok(p20, '第 20 章新建在 Campbell 底下，標題 Ch 20 : …');
  assert.ok(!Object.values(pages).some(p => p.properties && p.properties.Name && /Chapter/.test(p.properties.Name.title[0].plain_text)), '沒有寫進課程筆記資料庫');
  // 第 21 章：人工整理過，但指定整章重做 → 備份後重寫
  const bak21 = Object.values(pages).find(p => p.parentPage === 'c21');
  assert.ok(bak21 && JSON.stringify(children[bak21.id]).includes('人工整理的舊內容'), '指定整章重做：舊內容先備份');
  assert.ok(!txt('c21').includes('人工整理的舊內容') && txt('c21').includes('第 1 頁起') && txt('c21').includes('核心重點'), '整章重寫');
  assert.ok(!Object.values(pages).some(p => p.parentPage === 'dcu' && /Ch 1[34]/.test(p.properties.title.title[0].plain_text)), '科內沒有這兩章的舊筆記：不新建');
  const c12 = children.c12;
  assert.ok(c12.length > 5 && txt('c12').includes('第 1 頁起') && txt('c12').includes('核心重點 (Key Points)'), '第 12 章寫進 toggle 裡既有的空白分頁');
  assert.ok(!Object.values(pages).some(p => (p.parentPage === 'cu' && !/^Ch 20 : /.test(p.properties.title.title[0].plain_text)) || p.parentPage === 'root'), '找到分頁就不新建（第 20 章本來就沒有分頁）');
  const imgs = c12.map((b, i) => [b, i]).filter(([b]) => b.type === 'image');
  assert.strictEqual(imgs.length, 2, '用圖片資料夾 Chapter (12) 的兩張圖（不是從 PDF 拆）');
  imgs.forEach(([b, i]) => {
    assert.strictEqual(c12[i - 1].type, 'callout', '圖片緊接在圖像描述後面');
    assert.ok(/^fu\d+$/.test(b.image.file_upload.id) && b.image.caption[0].text.content.startsWith('p.'));
  });
  assert.ok(uploads.some(u => /\.png$/.test(u.name)), 'PNG 也能貼');
  assert.ok(txt('c12').includes('若 PSA > 10 → MRI'), '流程圖轉成步驟');
  assert.ok(detailPrompts.some(t => t.includes('流程圖、演算法、決策樹')), 'prompt 有流程圖規則');
  const paper = Object.values(pages).find(p => p.parentPage === 'rct');
  assert.ok(paper && paper.properties.title.title[0].plain_text === 'Trial of Something in Prostate Cancer', '論文建在 Phase III RCTs 底下');
  assert.ok(txt(paper.id).includes('Wang et al. NEJM 2026'), '論文附出處');
  assert.ok(detailPrompts.some(t => t.includes('期刊論文') && t.includes('研究設計')), '論文用論文的規則');
  assert.ok(JSON.stringify(children.dc12).includes('"image"') && children.dc12.length === c12.length - 1, '科內（只有頁面的目標）也寫進對應分頁、有圖（原本是空頁，不加分隔線）');
  assert.ok(Object.values(pages).some(p => p.parentPage === 'droot'), '科內沒有研究類型分頁：論文建在上層頁面底下');
  assert.ok(!Object.values(pages).some(p => p.db === 'db2' && !p.parentPage && !/^d/.test(p.id)), '科內沒有資料庫就不寫資料庫');
  assert.strictEqual(uploads.filter(u => u.auth === 'Bearer test-token').length, 5, '第 12 章 2 張＋第 13 章補強 1 張＋第 16 章重做 2 張（第 120 章沒做細節萃取，不貼圖）');
  assert.strictEqual(uploads.filter(u => u.auth === 'Bearer dept-token').length, 2, '每個 workspace 用自己的 token 上傳');
  assert.ok(Object.values(files).filter(f => f.name.startsWith('圖片索引_')).every(f => f.trashed), '圖片索引用完刪掉');
  assert.ok(txt('c12').includes('🧠 考點卡'), '教科書有考點卡');
  assert.ok(txt(paper.id).includes('考點卡'), '論文也有考點卡');
  assert.ok(quizPrompts.some(t => t.includes('期刊論文') && t.includes('3 題單選題') && t.includes('5 張填空卡')), '論文用 BOOK_QUIZ_COUNTS：3 題＋5 張');
  assert.ok(quizPrompts.some(t => t.includes('教科書章節') && t.includes('10 題單選題')), '教科書照 BOOK_QUIZ_MCQ');
  assert.ok(detailPrompts.some(t => t.includes('期刊論文') && t.includes('PICO 摘要') && !t.includes('需核對原檔') && t.includes('warn 區塊') && t.includes('**小標籤**') && t.includes('**整理表：')), '論文細節萃取有 PICO、整理表、警示框、易讀格式規則；數值出處預設關閉');
  const anki = Object.keys(subfolders).find(k => subfolders[k].name === 'Anki');
  assert.ok(anki && subfolders[anki].parent === 'book', 'Anki 資料夾建在 BOOK_FOLDER_ID 底下');
  const csv12 = Object.values(files).find(f => f.folder === anki && f.name === 'Ch 12.csv');
  assert.strictEqual(csv12 && csv12.content, 'BCG 誘導 ___ 週;6;Ch 12 p.1\n"A;B ___";x;Ch 12 p.2\n', 'Anki CSV 檔名用章號、每行 q;a;Ch N p.X');
  assert.ok(Object.values(files).some(f => f.folder === anki && f.name === 'Ch 120.csv'), '第 120 章也有 Anki CSV');
  assert.ok(!txt('c120').includes('第 1 頁起') && txt('c120').includes('核心重點') && txt('c120').includes('🧠 考點卡'), 'BOOK_DETAIL_CHAPTERS 沒列的第 120 章只做核心重點與考點卡');
  assert.ok(out.includes('不在 BOOK_DETAIL_CHAPTERS'), '記錄跳過細節萃取');
  assert.ok(JSON.stringify(children.c120).includes('核心重點'), '表單上傳的第 120 章寫進對應分頁（只有核心重點與考點卡，不貼圖）');
  const mail = sent.find(m => m.to === 'resident@example.com' && m.body.includes('notion.example/c120'));
  assert.ok(mail && mail.subj.includes('教科書筆記完成') && mail.body.includes('https://notion.example/c120'), '寄 Notion 連結給上傳者');
  assert.ok(!Object.keys(props).some(k => k.startsWith('FM_')), '表單資料用完刪掉');
  assert.ok(Object.values(files).filter(f => f.name.endsWith('.pdf')).every(f => f.folder === 'done'), 'PDF 都歸檔（含略過的）');
  console.log(`✓ ${opt.name}：Gemini 呼叫 ${calls.gen.length} 次，圖片上傳 ${uploads.length} 張，第 12 章 ${c12.length} 個區塊`);
}

function checkVideo(out) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  assert.ok(Object.values(pages).length, '有寫出筆記');
  assert.ok(Object.values(files).find(f => /影片課\.(mp4|mov)$/.test(f.name)).folder === 'done', '原檔移到已處理');
  assert.ok(/筆記完成：\d{4}-\d{2}-\d{2}/.test(Object.values(files).find(f => /影片課\.(mp4|mov)$/.test(f.name)).desc || ''), '原檔說明記下完成日期（30 天後移到垃圾桶用）');
  assert.ok(!Object.values(files).some(f => f.trashed && /影片課\.(mp4|mov)$/.test(f.name)), '剛做完的原檔不會被清掉');
  const t = video.transcribe[0];
  if (opt.video === 'mov') {
    assert.ok(t.file_data.mime_type === 'video/mov' && t.video_metadata.fps === 0.1, 'mov：整支上傳、畫面幾乎不取樣');
    assert.strictEqual(calls.upload, 1, 'mov 只上傳一次');
  } else {
    assert.ok(t.file_data.mime_type === 'audio/mp4' && !t.video_metadata, 'mp4 逐字稿做法不變');
    assert.strictEqual(calls.upload, 2, 'mp4：聲音一次、看畫面一次');
  }
  assert.strictEqual(new Set(video.deleted).size, calls.upload, 'Gemini 上的暫存檔都刪掉');
  const s = video.screen[0];
  assert.ok(/^video\//.test(s.part.file_data.mime_type) && s.part.video_metadata.fps === 0.2 && s.res === 'MEDIA_RESOLUTION_HIGH', '看畫面：影片類型、5 秒一格、高解析度');
  if (opt.video === 'fail') {
    assert.ok(out.includes('影片畫面沒有看完') && !video.detail.some(x => x.includes('影片畫面上的投影片')), '看不了畫面：照舊只用聲音整理');
    assert.strictEqual(video.screen[video.screen.length - 1].res, undefined, '失敗後改用預設解析度再試');
    return console.log(`✓ ${opt.name}：看畫面呼叫 ${video.screen.length} 次後跳過`);
  }
  assert.deepStrictEqual(video.screen.map(x => [x.part.video_metadata.start_offset, x.part.video_metadata.end_offset]),
    [[undefined, '1200s'], ['1200s', undefined]], '超過 20 分鐘分段看，最後一段看到結束');
  const txt = Object.values(files).find(f => /^畫面投影片_/.test(f.name));
  assert.ok(txt && txt.folder === 'done' && txt.content.includes('[00:22:00] 投影片乙') && txt.content.includes('欄1 | 欄2'), '畫面投影片存檔，段內時間換成整支影片的時間');
  assert.ok(video.detail.some(x => x.includes('投影片甲')) && video.detail.some(x => x.includes('投影片丙')), '細節萃取附上畫面投影片');
  assert.ok(!video.detail[0].includes('投影片丙'), '只附這個 Task 時間範圍的畫面');
  assert.ok(video.verify.some(x => x.includes('影片畫面上的投影片')), '查核也看得到畫面內容');
  console.log(`✓ ${opt.name}：看畫面 ${video.screen.length} 次，細節萃取 ${video.detail.length} 次`);
}

function checkQuizMode(out) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  const txt = id => JSON.stringify(children[id]);
  assert.strictEqual(children.c1.length, 2, '已經有考點卡的第 1 章不動');
  assert.ok(out.includes('已經有考點卡，略過'), '記錄略過原因');
  assert.ok(txt('c11').includes('舊筆記') && txt('c11').includes('🧠 考點卡'), '第 11 章舊筆記後面補上考點卡');
  assert.ok(!txt('c11').includes('第 1 頁起') && !txt('c11').includes('核心重點'), '只補考點卡：不重做細節萃取與核心重點');
  assert.strictEqual(children.c11.filter(b => b.type === 'divider').length, 1, '只加一條分隔線');
  assert.ok(txt('c12').includes('第 1 頁起') && txt('c12').includes('🧠 考點卡'), '空白的第 12 章照常做完整筆記');
  assert.ok(out.includes('只補考點卡'), '記錄補做模式');
  assert.strictEqual(JSON.parse(props.BOOK_QUIZ_DAY).n, 1, '補做計數 1 份');
  const q = sheets['題目'];
  assert.deepStrictEqual(Array.from(q[0]), ['id', '類型', '章號', '章名', '主題', '題目', '選項', '答案', '解析', '頁碼', '來源', '建立日期', '狀態']);
  const ids = q.slice(1).map(r => r[0]);
  assert.strictEqual(new Set(ids).size, ids.length, 'id 不重複');
  assert.ok(ids.some(x => x.startsWith('ch11-')) && ids.some(x => x.startsWith('ch12-')), '第 11、12 章的題目都寫入題庫');
  const m11 = q.find(r => r[0].startsWith('ch11-') && r[1] === 'mcq');
  assert.ok(m11 && m11[7] === 'B' && JSON.parse(m11[6]).length === 5 && m11[10] === 'Campbell-Walsh-Wein Urology', '選擇題：答案、5 個選項、來源');
  assert.ok(sheets['必背'].length >= 3 && sheets['必背'][0][0] === '章號', '必背表寫入「必背」分頁');
  const j11 = JSON.stringify(children.c11);
  assert.ok(txt('c11').includes('考點卡（在專科讀書網站）') && j11.includes('study.html#cards') && !txt('c11').includes('看答案'), '有題庫試算表：Notion 只放連到讀書網站的一行，不放題目');
  console.log(`✓ ${opt.name}：題庫 ${q.length - 1} 題、必背 ${sheets['必背'].length - 1} 項`);
}

const out = logs.join('\n');
if (process.argv.includes('-v')) console.log(out);
if (opt.video) return checkVideo(out);
if (opt.route) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  const main = Object.values(pages).filter(x => x.db === 'db1');
  const vs = Object.values(pages).filter(x => x.db === 'db4');
  assert.strictEqual(main.length, 1, '我的 workspace 沒設子頁面：照常寫進課程筆記資料庫');
  assert.ok(!Object.values(pages).some(x => x.db === 'db2'), '科內 VS lecture 不寫進上課會議記錄總表');
  assert.strictEqual(vs.length, 1, '科內 VS lecture 寫進 VS lecture 資料庫');
  const pr = vs[0].properties;
  assert.strictEqual(pr['主題'].title[0].plain_text, '攝護腺癌新進展');
  assert.strictEqual(pr.Date.date.start, '2026-11-28');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(pr.VS)), { select: { name: '陳致豪' } }, 'VS 選單：「陳致豪醫師」對到既有選項「陳致豪」');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(pr['類別'])), { select: { name: '功能泌尿' } }, '類別：排尿障礙與婦女泌尿 → 功能泌尿（男性學沒有這個選項就不填）');
  const vsBlocks = children[vs[0].id];
  assert.strictEqual(vsBlocks.filter(b => /^heading_/.test(b.type) && JSON.stringify(b).includes('核心重點')).length, 1, '子頁面不參加當日統整，檔案完成就補一次核心重點');
  assert.ok(out.includes('「VS lecture」資料庫建立頁面'), '紀錄寫到哪裡');
  console.log(`✓ ${opt.name}：VS lecture 頁 ${vsBlocks.length} 個區塊`);
  return;
}
if (opt.quizFull) {
  assert.ok(Object.values(files).filter(f => /^Chapter/.test(f.name)).every(f => f.folder !== 'done'), '今天已補滿 5 份：PDF 留到明天');
  assert.ok(out.includes('BOOK_QUIZ_BATCH') && !calls.gen.length, '不呼叫 Gemini');
  return console.log(`✓ ${opt.name}`);
}
if (opt.drive) {
  assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
  const titles = Object.values(pages).filter(x => x.db === 'db1').map(x => x.properties.Name.title[0].plain_text).sort();
  assert.deepStrictEqual(titles.map(t => t.split(' :')[0]), ['Ch 21', 'Ch 31', 'Ch 32', 'Ch 41'], '捷徑、資料夾捷徑、子資料夾裡的 PDF 都處理，各一次（沒有捷徑的第 22 章不處理）');
  assert.strictEqual(drv.ch21.folder, 'volA', '捷徑的原檔不動');
  assert.strictEqual(drv.sc21.folder, 'done', '捷徑移到已處理');
  assert.ok(drv.ch31.folder === 'volB' && drv.ch32.folder === 'volB' && drv.scB.folder === 'book', '資料夾捷徑裡的原檔不動，資料夾捷徑留著');
  const doneList = JSON.parse(props.NOTE_DONE_IDS_V1);
  assert.ok(doneList.includes(drv.ch31.id) && doneList.includes(drv.ch32.id) && !doneList.includes(drv.ch21.id), '資料夾捷徑裡做過的記在已處理清單');
  assert.strictEqual(drv.ch41.folder, 'done', '子資料夾裡的檔案做完移到已處理');
  assert.strictEqual(drv.ch22.folder, 'volA');
  assert.ok(out.includes('指向的檔案打不開') && out.includes('PDF 資料夾只處理 PDF，略過：說明.docx'), '壞掉的捷徑與非 PDF 只記錄、不中斷');
  assert.ok(!out.includes('Ch 1.csv'), 'Anki 資料夾不看');
  ctx.clearDoneList();
  assert.ok(!props.NOTE_DONE_IDS_V1, 'clearDoneList 清掉已處理清單');
  return console.log(`✓ ${opt.name}：處理 ${titles.length} 份`);
}
if (opt.quizMode) return checkQuizMode(out);
if (opt.shelf) return checkShelf(out);
if (opt.slides) return checkSlides(out);
if (opt.hai) return checkHai(out);
if (opt.book) return checkBook(out);
assert.ok(!props.NOTE_JOB_V3, '流程沒有跑完：\n' + out.slice(-2000));
assert.ok(!props.NOTE_BREAKER_V3 || !JSON.parse(props.NOTE_BREAKER_V3).paused, '不應該暫停');
assert.ok(calls.chunks >= 4, '20 MB 錄音要分段上傳');
assert.strictEqual(transcribeCalls, 2, '逐字稿應該接續一次');
const tr = Object.values(files).find(f => f.name.startsWith('逐字稿_'));
assert.ok(tr && tr.folder === 'done' && !tr.content.includes('被截斷的半'), '逐字稿存到已處理且沒有殘句');
assert.strictEqual((tr.content.match(/\[00:28:00\]/g) || []).length, 1, '接續處不重複');
assert.ok(files.f1.folder === 'done' && files.f2.folder === 'done', '錄音與同名投影片都歸檔');
const pg = Object.values(pages).filter(x => x.db === 'db1' && x.properties.Name.title[0].plain_text !== '舊頁面');
const pg2 = Object.values(pages).filter(x => x.db === 'db2');
assert.strictEqual(pg.length, 1);
assert.strictEqual(pg2.length, 1, '科內 workspace 也要有一頁');
const mail = sent.find(x => x.to === 'resident@example.com');
if (opt.deptFailAt) {
  assert.ok(children[pg2[0].id].length < children[pg[0].id].length, '科內那頁中途失敗後不再寫');
  assert.ok(sent.some(x => x.subj.includes('科內 workspace 無法寫入')), '寄出副目標失敗通知');
  assert.ok(!mail.body.includes(pg2[0].url), '失敗的目標不放進通知連結');
} else if (opt.deptNoDate) {
  assert.ok(!out.includes('[當日統整｜科內 workspace]'), '科內沒有日期欄位：不做當日統整');
} else {
  const noIds = l => JSON.stringify(l, (k, v) => (k === 'id' ? undefined : v));
  assert.strictEqual(noIds(children[pg2[0].id]), noIds(children[pg[0].id]), '兩邊內容相同');
  assert.ok(mail.body.includes(pg[0].url) && mail.body.includes(pg2[0].url), '通知信附兩邊連結');
  assert.ok(out.includes('[當日統整｜我的 workspace]') && out.includes('[當日統整｜科內 workspace]'), '兩邊各自統整');
}
assert.strictEqual(pg[0].properties.Name.title[0].plain_text, '攝護腺癌新進展', '檔名標題優先');
assert.deepStrictEqual(pg[0].properties['分類'].multi_select.map(x => x.name), ['腫瘤'], '只留清單內分類');
const blocks = children[pg[0].id];
const flat = JSON.stringify(blocks);
assert.ok(!flat.includes('callout'), '頁面開頭不放 Callout');
assert.ok(!flat.includes('Task 2'), '標題去掉 Task 字樣');
assert.ok(flat.includes('tamsulosin 0.4 mg') && !flat.includes('tamsulosin 4 mg'), '查核修正已套用');
assert.ok(!flat.includes('[1]'), '去掉引用標記');
assert.ok(blocks.some(b => b.type === 'equation'), '複雜公式轉 equation');
assert.ok(blocks.filter(b => b.type === 'table').length >= 2, '長表格拆開');
// 核心重點：整頁只有一段、有條列、在 Q&A 之前；沒有空標題
const txt = b => ((b[b.type] && b[b.type].rich_text) || []).map(t => t.text.content).join('');
function checkKp(list, label) {
  const kp = list.map((b, i) => (/^heading_/.test(b.type) && /核心重點/.test(txt(b)) ? i : -1)).filter(i => i >= 0);
  assert.strictEqual(kp.length, 1, label + '：核心重點只出現一次');
  const qa = list.findIndex(b => /^heading_[12]$/.test(b.type) && /^Q&A/.test(txt(b)));
  const between = list.slice(kp[0] + 1, qa < 0 ? list.length : qa);
  assert.ok(between.some(b => b.type === 'bulleted_list_item' && txt(b)), label + '：核心重點有條列內容');
  assert.ok(!between.some(b => /^heading_[12]$/.test(b.type)), label + '：核心重點緊接在 Q&A 之前');
  assert.ok(!between.some(b => b.type === 'bulleted_list_item' && !txt(b)), label + '：沒有空白條列');
  list.forEach((b, i) => {
    const lv = /^heading_(\d)$/.exec(b.type);
    if (!lv) return;
    const n = list[i + 1];
    const nl = n && /^heading_(\d)$/.exec(n.type);
    assert.ok(n && n.type !== 'divider' && !(nl && +nl[1] <= +lv[1]), label + '：空標題「' + txt(b) + '」');
  });
}
checkKp(blocks, '新頁面');
if (opt.deptNoDate) checkKp(children[pg2[0].id], '科內（資料庫沒有日期欄位，檔案完成就補核心重點）');
if (opt.legacy) {
  const old = Object.values(pages).find(x => x.properties.Name.title[0].plain_text === '舊頁面');
  checkKp(children[old.id], '舊頁面');
  assert.ok(JSON.stringify(children[old.id]).includes('第二段內容'), '舊頁面內容保留');
}
assert.ok(out.includes('今日額度用完') && out.includes('每分鐘上限'), '429 判讀');
assert.ok(sent.some(s => s.to === 'resident@example.com' && s.subj.includes('課程筆記完成')), '寄通知給上傳者');
assert.ok(out.includes('結構完整，不需重組'), '當日統整有跑');
const detailCalls = calls.gen.filter(c => c.kind.includes('你正在為泌尿科醫師整理')).length;
console.log(`✓ ${opt.name}：Gemini 呼叫 ${calls.gen.length} 次（細節萃取 ${detailCalls}），上傳分段 ${calls.chunks}，Notion 區塊 ${blocks.length}`);

}

runScenario({ name: '兩個 workspace 都寫入、舊頁面的核心重點重整', legacy: true });
runScenario({ name: '科內資料庫沒有日期欄位：照常寫入、直接補核心重點', deptNoDate: true });
runScenario({ name: '依課程類型分到子頁面：科內 VS lecture 資料庫、選單只填既有選項', route: true });
runScenario({ name: '科內 workspace 中途失敗，主要照常完成', deptFailAt: 2 });
runScenario({ name: '教科書 PDF（資料夾與 [書] 檔名）', book: true });
runScenario({ name: '教科書 PDF 寫進另外的教科書資料庫', book: true, bookDb: true });
runScenario({ name: '院內 AI 模式：逐段交給院內電腦的書籤、等太久改回 Gemini', book: true, hai: true });
runScenario({ name: '投影片（PPT）轉筆記：只有投影片、表單上傳、錄音附同名簡報', slides: true });
runScenario({ name: '科務入口「📝 筆記」API：登入、分段上傳、送出、狀態、控制台權限', api: true });
runScenario({ name: '泌尿醫學知識庫：toggle 裡的章節分頁、論文分頁、圖片資料夾、已有筆記略過、科內只有頁面', shelf: true });
runScenario({ name: '已有筆記的章節只補考點卡（BOOK_EXISTING_PAGE: quiz）＋寫入題庫試算表', shelf: true, quizMode: true });
runScenario({ name: '補做考點卡每天上限 BOOK_QUIZ_BATCH', shelf: true, quizMode: true, quizFull: true });
runScenario({ name: '雲端硬碟的檔案直接放進 PDF 資料夾：捷徑、資料夾捷徑、子資料夾', drive: true });
runScenario({ name: '影片（mp4）：逐字稿照舊，另外看畫面的投影片', video: 'mp4' });
runScenario({ name: '影片（mov）：上傳一次，逐字稿和看畫面共用', video: 'mov' });
runScenario({ name: '影片畫面看不了：跳過，照舊只用聲音', video: 'fail' });
