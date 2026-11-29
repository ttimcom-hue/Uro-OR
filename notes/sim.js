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
const TOKENS = { db1: 'Bearer test-token', db2: 'Bearer dept-token', db3: 'Bearer test-token' };
if (opt.book) props.BOOK_FOLDER_ID = 'book';
if (opt.bookDb) props.NOTION_BOOK_DATABASE_ID = 'db3';
const sent = [];
const calls = { gen: [], upload: 0, chunks: 0 };

// ---------- Drive ----------
let fid = 0;
const files = {};
function mkFile(name, folder, size, content, mime) {
  const id = 'f' + (++fid);
  const f = {
    id, name, folder, size, content: content || '', mime: mime || 'application/octet-stream', created: new Date('2026-11-28T09:00:00+08:00'),
    getId: () => id, getName: () => f.name, setName: n => { f.name = n; }, getSize: () => f.size, getMimeType: () => f.mime,
    getDateCreated: () => f.created, getUrl: () => 'https://drive.example/' + id,
    getBlob: () => ({ getDataAsString: () => f.content }), setContent: c => { f.content = c; f.size = c.length; },
    moveTo: folderObj => { f.folder = folderObj.id; }
  };
  files[id] = f;
  return f;
}
function folder(id) {
  return {
    id, getName: () => id,
    getFiles: () => { const l = Object.values(files).filter(f => f.folder === id); let i = 0; return { hasNext: () => i < l.length, next: () => l[i++] }; },
    createFile: (name, content, mime) => mkFile(name, id, content.length, content, mime)
  };
}
if (opt.book) {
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
let bid = 0;
const blockParent = {};
const withIds = (pageId, list) => (list || []).map(b => { const x = Object.assign({ id: 'b' + (++bid) }, b); blockParent[x.id] = pageId; return x; });
function notion(method, url, body, auth) {
  const p = url.replace('https://api.notion.com/v1', '');
  let m;
  const pageDb = id => (pages[id] ? pages[id].db : blockParent[id] && pages[blockParent[id]] ? pages[blockParent[id]].db : '');
  const db = (m = p.match(/^\/databases\/(db\d)/)) ? m[1] : (m = p.match(/^\/(?:pages|blocks)\/(\w+)/)) ? pageDb(m[1]) : (body && body.parent ? body.parent.database_id : '');
  if (db) assert.strictEqual(auth, TOKENS[db], '用錯 token 寫到 ' + db);
  if (db === 'db2' && method === 'patch' && /children$/.test(p) && opt.deptFailAt && ++deptAppends >= opt.deptFailAt) {
    const e = new Error('dept down'); e.code = 400; throw e;
  }
  if (method === 'get' && (m = p.match(/^\/databases\/(db\d)$/))) return { id: m[1], title: [{ plain_text: '課程筆記' }], properties: dbProps };
  if (method === 'post' && (m = p.match(/^\/databases\/(db\d)\/query$/))) {
    const qdb = m[1];
    let list = Object.values(pages).filter(x => !x.archived && x.db === qdb);
    const f = body.filter;
    if (f && f.date && f.date.equals) list = list.filter(x => x.properties['上課日期'].date && x.properties['上課日期'].date.start === f.date.equals);
    if (f && f.title) list = list.filter(x => x.properties.Name.title[0].plain_text === f.title.equals);
    return { results: list, has_more: false };
  }
  if (method === 'post' && p === '/pages') {
    const id = 'p' + (++pid);
    const pr = JSON.parse(JSON.stringify(body.properties));
    pr.Name.title[0].plain_text = pr.Name.title[0].text.content;
    if (!pr['上課日期']) pr['上課日期'] = { date: null };
    pages[id] = { id, db: body.parent.database_id, url: 'https://notion.example/' + id, properties: pr, last_edited_time: String(Date.now()) };
    checkBlocks(body.children || []);
    children[id] = withIds(id, body.children);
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
  if ((m = p.match(/^\/blocks\/(\w+)\/children/)) && method === 'get') {
    return { results: (children[m[1]] || []).map(b => Object.assign({ has_children: false }, b)), has_more: false };
  }
  if ((m = p.match(/^\/blocks\/(\w+)$/)) && method === 'delete') {
    const pgId = blockParent[m[1]];
    children[pgId] = children[pgId].filter(b => b.id !== m[1]);
    pages[pgId].last_edited_time = String(++bid);
    return {};
  }
  if ((m = p.match(/^\/pages\/(\w+)$/))) {
    if (method === 'get') return pages[m[1]];
    if (body.archived) pages[m[1]].archived = true;
    return pages[m[1]];
  }
  throw new Error('未模擬的 Notion API：' + method + ' ' + p);
}

// ---------- Gemini ----------
let transcribeCalls = 0;
let detailOk = 0;
let kpCalls = 0;
let dayLimited = false;
let minuteLimited = false;
const TRANSCRIPT_A = Array.from({ length: 30 }, (_, i) => `[00:${String(i * 2).padStart(2, '0')}:00] ${i === 5 ? '【強調】' : ''}今天介紹攝護腺癌的篩檢與治療，第 ${i + 1} 段，tamsulosin 0.4 mg。${'講課內容'.repeat(30)}`).join('\n');
function gemini(model, body) {
  const text = body.contents[0].parts.map(x => x.text || '').join('');
  calls.gen.push({ model, kind: text.slice(0, 20) });
  const ok = (t, fr) => ({ code: 200, body: { candidates: [{ content: { parts: [{ text: t }] }, finishReason: fr || 'STOP' }] } });
  const hasPdf = body.contents[0].parts.some(x => x.file_data && x.file_data.mime_type === 'application/pdf');
  if (text.includes('請掃描附上 PDF 的全文')) {
    assert.ok(hasPdf, '結構導覽要附 PDF');
    return ok(JSON.stringify({ chapter_title: 'Chapter 12 Evaluation', tags: ['腫瘤', '亂寫'], total_pages: 20, tasks: [
      { title: 'Task 1：History', sections: ['Chief complaint', 'Pain'], from_page: 1, to_page: 4 },
      { title: 'Imaging', sections: ['CT', 'MRI'], from_page: 5, to_page: 12 },
      { title: 'Laboratory', sections: ['Urinalysis'], from_page: 13, to_page: 20 }] }));
  }
  if (text.includes('學術筆記整理專家') && text.includes('極度詳細的整理')) {
    assert.ok(hasPdf, '細節萃取要附 PDF');
    const m = text.match(/PDF 第 (\d+)–(\d+) 頁/);
    if (m[1] === '5' && m[2] === '12') return ok('{"blocks":[{"t":"h1","x":"被截', 'MAX_TOKENS');
    return ok(JSON.stringify({ blocks: [
      { t: 'h1', x: 'Chapter 12 Evaluation' }, { t: 'h2', x: `第 ${m[1]} 頁起` },
      { t: 'ul', x: '==**Hematuria**== 劑量 2 mg' }, { t: 'fig', x: `Figure 12-${m[1]}（p.${m[1]}）：流程圖` }
    ] }));
  }
  if (text.includes('教科書筆記的校對編輯')) {
    return ok(JSON.stringify({ corrections: [{ wrong: '劑量 2 mg', right: '劑量 0.2 mg' }], missing: [{ term: 'Pneumaturia', note: '尿中有氣體' }, { term: 'hematuria', note: '重複' }], tables: [] }));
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
  if (url.startsWith('https://www.googleapis.com/drive/v3/files/')) {
    const [a, b] = opt.headers.Range.replace('bytes=', '').split('-').map(Number);
    return resp(206, new Array(b - a + 1));
  }
  let m;
  if ((m = url.match(/v1beta\/models\/([\w.-]+):generateContent/))) {
    const r = gemini(m[1], JSON.parse(opt.payload));
    return resp(r.code, r.body);
  }
  if (url.includes('/v1beta/models?')) return resp(200, { models: [] });
  if (url.match(/v1beta\/files\//)) return resp(200, method === 'delete' ? {} : { state: 'ACTIVE' });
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
  CacheService: { getScriptCache: () => ({ get: () => null, put: () => {}, remove: () => {} }) },
  DriveApp: { getFolderById: folder, getFileById: id => { if (!files[id]) throw new Error('no file'); return files[id]; } },
  DocumentApp: {},
  UrlFetchApp: { fetch: fetchMock },
  Utilities: { sleep: () => {}, formatDate: (d) => new Date(d).toISOString().slice(0, 16).replace('T', ' ').replace(/^(\d{4}-\d{2}-\d{2}) 00:00$/, '$1') },
  Session: { getScriptTimeZone: () => 'Asia/Taipei', getEffectiveUser: () => ({ getEmail: () => 'owner@example.com' }), getActiveUser: () => ({ getEmail: () => 'owner@example.com' }) },
  MailApp: { sendEmail: (to, subj, body) => sent.push({ to, subj, body }) },
  ScriptApp: { getOAuthToken: () => 'tok', getService: () => ({ getUrl: () => '' }) },
  MimeType: { GOOGLE_DOCS: 'application/vnd.google-apps.document', PLAIN_TEXT: 'text/plain' }
});
['Lib.gs', 'Prompts.gs', 'Config.gs', 'Notes.gs', 'Book.gs', 'Reconcile.gs', 'WebApp.gs', 'NotesUpdater.gs'].forEach(f =>
  vm.runInContext(fs.readFileSync(path.join(__dirname, f), 'utf8'), ctx, { filename: f }));
// Utilities.formatDate 給 yyyy-MM-dd 用：日期
ctx.Utilities.formatDate = (d, tz, fmt) => fmt === 'yyyy-MM-dd' ? '2026-11-28' : new Date(d).toISOString();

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
props['FM_f1'] = JSON.stringify({ email: 'resident@example.com', title: '', speaker: '', date: '', tags: [], slides: [] });

for (let i = 0; i < 20 && (i === 0 || props.NOTE_JOB_V3 || (opt.book && i < 4)); i++) ctx.processFilesToNotes();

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
  assert.ok(pg.every(p => p.properties.Name.title[0].plain_text === 'Chapter 12 Evaluation'), '標題用章節大標題');
  assert.ok(pg.every(p => JSON.stringify(p.properties['分類'].multi_select.map(x => x.name)) === '["腫瘤"]'), '分類只留清單內的');
  pg.forEach(p => {
    const blocks = children[p.id];
    const flat = JSON.stringify(blocks);
    const h1 = blocks.filter(b => b.type === 'heading_1').map(b => b.heading_1.rich_text.map(r => r.text.content).join(''));
    assert.deepStrictEqual(h1, ['Chapter 12 Evaluation', '核心重點 (Key Points)'], '同一個章節大標題只出現一次');
    assert.ok(blocks.some(b => b.type === 'callout' && b.callout.icon.emoji === '🖼️'), '圖像描述 Callout');
    assert.ok(flat.includes('yellow_background'), '原文粗體加螢光筆');
    assert.ok(flat.includes('劑量 0.2 mg') && !flat.includes('劑量 2 mg'), '補漏檢查修正數據');
    assert.ok(flat.includes('補充：原文粗體與表格') && flat.includes('Pneumaturia'), '補上漏抓的粗體字');
    assert.ok((flat.match(/尿中有氣體/g) || []).length === 4 && !flat.includes('重複'), '已經有的粗體字不重複補');
    const kpAt = blocks.findIndex(b => b.type === 'heading_1' && JSON.stringify(b).includes('核心重點'));
    const kp = blocks.slice(kpAt + 1);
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

const out = logs.join('\n');
if (process.argv.includes('-v')) console.log(out);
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
runScenario({ name: '科內 workspace 中途失敗，主要照常完成', deptFailAt: 2 });
runScenario({ name: '教科書 PDF（資料夾與 [書] 檔名）', book: true });
runScenario({ name: '教科書 PDF 寫進另外的教科書資料庫', book: true, bookDb: true });
