// ================= 錄音筆記：控制台網頁與 Google 表單上傳 =================
// 網頁應用程式請部署成「執行身分：我」「誰可以存取：只有我自己」。
// 科內其他人不用這個網頁，改用 Google 表單上傳（onNoteFormSubmit）。
// 注意：HtmlService 網頁裡的 google.script.run 叫得到所有「不以 _ 結尾」的函式，所以內部函式都以 _ 結尾，
// 對外的 doGet／panelAction 也會先確認是擁有者本人。

function doGet(e) {
  if (!isOwner_()) {
    return HtmlService.createHtmlOutput('<p style="font-family:sans-serif;padding:24px">沒有權限。課程錄音請用科務入口的「🎙️ 錄音轉筆記」表單上傳。</p>').setTitle('課程筆記');
  }
  const p = (e && e.parameter) || {};
  if (p.code || p.error) {
    let ok = true;
    let msg = '';
    try { msg = notionOAuthCallback_(p); } catch (err) { ok = false; msg = 'Notion 授權失敗：' + err; }
    return HtmlService.createHtmlOutput(resultHtml_(ok, msg)).setTitle('課程筆記');
  }
  if (p.action) {
    let ok = true;
    let msg = '';
    try { msg = executeAction_(p.action, p); } catch (err) { ok = false; msg = '執行時發生錯誤：' + err; }
    return HtmlService.createHtmlOutput(resultHtml_(ok, msg)).setTitle('課程筆記');
  }
  return HtmlService.createHtmlOutput(panelHtml_()).setTitle('課程筆記控制台')
    .setXFrameOptionsMode(HtmlService.XFrameOptionsMode.ALLOWALL);
}

/** 控制台按鈕（google.script.run 呼叫） */
function panelAction(action, params) {
  if (!isOwner_()) throw new Error('沒有權限');
  return executeAction_(action, params || {});
}

function isOwner_() {
  try {
    const a = Session.getActiveUser().getEmail();
    return !!a && a === Session.getEffectiveUser().getEmail();
  } catch (e) {
    return false;
  }
}

function executeAction_(action, p) {
  if (action === 'process_now') { processFilesToNotes(); return '已執行一次處理（詳細進度看 Apps Script「執行項目」紀錄）。'; }
  if (action === 'reconcile_latest') { reconcileLatestDateNotes(); return '已統整最近一個上課日期的筆記。'; }
  if (action === 'reconcile_today') { reconcileTodayNotes(); return '已統整今天的筆記。'; }
  if (action === 'reconcile_date') {
    const d = String(p.date || '');
    withLock_(() => reconcileNotesByDate(d, true));
    return `已統整 ${d} 的筆記。`;
  }
  if (action === 'reconcile_all_recent') { reconcileAllRecentDates(); return '已統整最近 14 個上課日期。'; }
  if (action === 'reset_pause') { resetErrorPause(); return '已解除自動暫停。'; }
  if (action === 'status') return statusText_();
  if (action === 'notion_auth_url') return notionAuthorizeUrl_();
  throw new Error('未知的指令：' + action);
}

function statusText_() {
  const sp = PropertiesService.getScriptProperties();
  const job = loadJson_(sp, JOB_KEY, null);
  const br = loadJson_(sp, BREAKER_KEY, {});
  const ms = loadJson_(sp, MODEL_STATE_KEY, {});
  const lines = [];
  if (br.paused) lines.push(`⛔ 自動暫停中（${br.pausedAt}）：${(br.lastError || '').slice(0, 200)}`);
  else if (br.until && br.until > Date.now()) lines.push(`⏸ 額度用完，${fmtTime_(br.until)} 後自動接續`);
  if (job) {
    const s = job.sessions && job.sessions[job.cur];
    lines.push(`處理中：${job.fileName}｜階段 ${job.stage}${s ? `｜場次 ${job.cur + 1}/${job.sessions.length}，Task ${s.next}/${s.tasks.length}` : ''}${job.fails ? `｜失敗 ${job.fails} 次` : ''}`);
  } else {
    lines.push('目前沒有進行中的檔案。');
  }
  const waiting = Object.keys(ms).filter(m => ms[m] > Date.now()).map(m => `${m}（${fmtTime_(ms[m])}）`);
  if (waiting.length) lines.push('暫停使用的模型：' + waiting.join('、'));
  try { lines.push(`待整理：${getSortedCandidateFiles_().length} 個檔案`); } catch (e) {}
  return lines.join('\n');
}

function escHtml_(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

function resultHtml_(ok, msg) {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="font-family:-apple-system,sans-serif;background:#f8fafc;padding:24px">
<div style="max-width:520px;margin:auto;background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:24px">
<h2 style="color:${ok ? '#059669' : '#dc2626'};margin-top:0">${ok ? '✅ 完成' : '❌ 失敗'}</h2>
<p style="white-space:pre-wrap;line-height:1.6">${escHtml_(msg)}</p>
<a href="${escHtml_(ScriptApp.getService().getUrl() || '?')}">返回控制台</a></div></body></html>`;
}

function panelHtml_() {
  return `<!DOCTYPE html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<style>
body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif;background:#f8fafc;color:#0f172a;margin:0;padding:20px 14px}
.c{max-width:620px;margin:auto}.card{background:#fff;border:1px solid #e2e8f0;border-radius:14px;padding:18px;margin-bottom:14px}
h1{font-size:22px;text-align:center}h3{margin:0 0 12px;font-size:16px}
.g{display:grid;grid-template-columns:1fr 1fr;gap:10px}@media(max-width:480px){.g{grid-template-columns:1fr}}
button{border:1px solid #e2e8f0;background:#f1f5f9;border-radius:10px;padding:12px;text-align:left;font-size:14px;cursor:pointer}
button b{display:block;margin-bottom:3px}button small{color:#475569}button.p{background:#eff6ff;border-color:#bfdbfe;color:#1d4ed8}
#st{white-space:pre-wrap;font-size:13px;line-height:1.6;background:#f8fafc;border:1px solid #e2e8f0;border-radius:8px;padding:10px;margin-top:12px}
input{padding:9px;border:1px solid #e2e8f0;border-radius:8px;font-size:14px}
</style></head><body><div class="c">
<h1>🩺 課程筆記控制台</h1>
<div class="card"><h3>📊 狀態</h3><button onclick="go('status','讀取狀態')"><b>🔄 重新整理狀態</b></button><div id="st">讀取中…</div></div>
<div class="card"><h3>⚡ 當日筆記統整（拆場、講者介紹、Q&A 歸位）</h3><div class="g">
<button class="p" onclick="go('reconcile_latest','統整最近上課日')"><b>🎯 最近一個上課日</b><small>自動找 Notion 最新日期</small></button>
<button onclick="go('reconcile_today','統整今天')"><b>📅 今天</b><small>校對今天的筆記</small></button></div>
<p style="margin:12px 0 0">指定日期：<input type="date" id="d"> <button style="padding:9px 14px" onclick="go('reconcile_date','統整 '+document.getElementById('d').value,{date:document.getElementById('d').value})">統整</button></p></div>
<div class="card"><h3>🛠 其他</h3><div class="g">
<button onclick="go('process_now','處理待整理檔案')"><b>🚀 立即處理新檔</b><small>不用等排程</small></button>
<button onclick="go('reconcile_all_recent','統整近兩週')"><b>📚 近兩週全部統整</b><small>沒變動的會略過</small></button>
<button onclick="go('reset_pause','解除暫停')"><b>🔓 解除自動暫停</b><small>排除問題後再按</small></button>
${(CONFIG.NOTION_TARGETS || []).some(t => t.oauth) ? `<button onclick="google.script.run.withSuccessHandler(function(u){window.open(u,'_blank')}).withFailureHandler(function(e){document.getElementById('st').textContent='❌ '+(e&&e.message||e)}).panelAction('notion_auth_url',{})"><b>🔗 連結 Notion（OAuth）</b><small>科內 workspace 不能建 API token 時用</small></button>` : ''}</div></div>
</div><script>
document.getElementById('d').value=new Date().toISOString().slice(0,10);
function go(a,desc,p){var st=document.getElementById('st');st.textContent='⏳ '+desc+'中…（可能要 30 秒以上）';
google.script.run.withSuccessHandler(function(m){st.textContent=(a==='status'?'':'✅ ')+m}).withFailureHandler(function(e){st.textContent='❌ '+(e&&e.message||e)}).panelAction(a,p||{});}
go('status','讀取狀態');
</script></body></html>`;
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
    else if (title === F.tags) meta.tags = (Array.isArray(v) ? v : String(v || '').split(/[,，、]/)).map(x => String(x).trim()).filter(x => CONFIG.UROLOGY_CATEGORIES.indexOf(x) >= 0);
    else if (title === F.audio) audio = [].concat(v || []);
    else if (title === F.slides) slides = [].concat(v || []);
    else if (title === F.pdf) pdfs = [].concat(v || []);
    else if (title === F.pdfKind) bookKind = formBookKind_(v);
  });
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
  Logger.log(`表單上傳：${meta.title || '(未填名稱)'}，錄音 ${audio.length}、投影片 ${slides.length}`);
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
