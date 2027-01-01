// 從 GitHub 自動更新本 Apps Script 專案（不用再手動貼程式）
// 第一次：照「docs/共用架構.md › Apps Script 自動更新」設定好後，在編輯器執行 setupAutoUpdate() 一次並授權。
// 之後：每小時檢查 GitHub main 分支，有變更就自動
//   1) 更新專案裡的 Code、CancerSheet、Line、Study、Surg、Push、Open、Updater、index（其他檔案與 appsscript.json 不動）
//   2) 建立新版本並更新現有的網頁應用程式部署（/exec 網址不變）
//   3) CancerSheet 有變就在 1 分鐘後自動執行 setupCancerSheet()
// 也可以在試算表選單「🔄 程式更新」手動立即更新。
// 需要：script.google.com/home/usersettings 開啟「Google Apps Script API」，
//       appsscript.json 列出 oauthScopes（見 docs/共用架構.md）。

const GH_RAW = 'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/';
// [repo 路徑, 專案內檔名, 類型, 用來找舊檔的特徵（行首的函式宣告；用 ^ 避免比對到本檔這幾行字）]
const GH_FILES = [
  ['Code.gs', 'Code', 'SERVER_JS', /^function doGet\b/m],
  ['cancer/CancerSheet.gs', 'CancerSheet', 'SERVER_JS', /^function setupCancerSheet\b/m],
  ['Line.gs', 'Line', 'SERVER_JS', /^function lineHook_\b/m],
  ['Study.gs', 'Study', 'SERVER_JS', /^function studyApi_\b/m],
  ['StudyImg.gs', 'StudyImg', 'SERVER_JS', /^function studyImgSeed_\b/m],  // 專科讀書內建的公開影像題
  ['Surg.gs', 'Surg', 'SERVER_JS', /^function surgApi_\b/m],
  ['Push.gs', 'Push', 'SERVER_JS', /^function pushApi_\b/m],
  ['Ask.gs', 'Ask', 'SERVER_JS', /^function askApi_\b/m],  // 🤖 問 AI（科務入口與 LINE）
  ['Research.gs', 'Research', 'SERVER_JS', /^function rsApi_\b/m],
  ['Open.gs', 'Open', 'SERVER_JS', /^function opApi_\b/m],
  ['Updater.gs', 'Updater', 'SERVER_JS', /^function updateFromGitHub\b/m],
  ['index.html', 'index', 'HTML', null],
];
const GH_API = 'https://script.googleapis.com/v1/projects/';
// appsscript.json 需要的權限。只在手動執行（updateNow／setupAutoUpdate）時補上，
// 因為加了權限之後要有人當場重新授權，否則網頁應用程式與排程會停擺。
const GH_SCOPES = [
  'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/script.external_request',
  'https://www.googleapis.com/auth/script.projects',
  'https://www.googleapis.com/auth/script.deployments',
  'https://www.googleapis.com/auth/script.scriptapp',
  'https://www.googleapis.com/auth/script.container.ui',
  'https://www.googleapis.com/auth/documents',
  'https://www.googleapis.com/auth/drive.readonly',
  'https://www.googleapis.com/auth/drive.file',   // 癌症討論會：PDF 暫時轉成文件讀文字，讀完刪除
  'https://www.googleapis.com/auth/script.send_mail',  // 申請存取權：寄信通知管理者
  'https://www.googleapis.com/auth/userinfo.email',
  'https://www.googleapis.com/auth/calendar',   // 行事曆：建立公開的 Google 日曆並同步活動（gcalSync_）    // 申請存取權：沒設 AUTH_NOTIFY 時寄給執行 Apps Script 的帳號
];

function onOpen() {
  SpreadsheetApp.getUi().createMenu('🔄 程式更新')
    .addItem('立即從 GitHub 更新', 'updateNow')
    .addItem('重新套用癌症討論會表格式', 'ghRunCancerSetup')
    .addItem('開啟每小時自動更新', 'setupAutoUpdate')
    .addItem('授權 Google 日曆同步', 'gcalAuth')
    .addItem('設定交班單小幫手自動更新', 'ghDocScriptSetup')
    .addToUi();
}

// 第一次設定：建立每小時自動更新，並馬上更新一次
function setupAutoUpdate() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'ghAutoUpdate')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('ghAutoUpdate').timeBased().everyHours(1).create();
  return updateNow();
}

function updateNow() {
  let msg = updateFromGitHub(true);
  try { const d = ghDocScript_(); if (d) msg += '；' + d; } catch (e) { msg += '；交班單小幫手更新失敗：' + e.message; }
  ghToast_(msg);
  return msg;
}

function ghAutoUpdate() {
  try { updateFromGitHub(false); } catch (e) { console.log(e); }
  try { ghDocScript_(); } catch (e) { console.log(e); }
  // 每日備份（很快，放最前面，避免後面的 Drive 掃描超過 6 分鐘時沒做到；每天第一次執行時把 data 工作表複製到「泌尿科網站備份」試算表，保留 30 天）
  try { if (typeof dailyBackup === 'function') dailyBackup(); } catch (e) { console.log(e); }
  // 🆕 新功能通知：版本紀錄有新的就在傍晚推一則（每天最多一則，Push.gs pushNewFeaturesRun_）
  try { if (typeof pushNewFeaturesRun_ === 'function') pushNewFeaturesRun_(); } catch (e) { console.log(e); }
  // 每小時順便做癌症討論會表的自動加入與交班單同步（編輯時沒觸發到的也會補上）
  // 先同步交班單（快），再讀 Drive（慢），讀完再同步一次；避免整個排程超過 6 分鐘時交班單沒同步到
  try { if (typeof cancerSync === 'function') cancerSync(); } catch (e) { console.log(e); }
  try { if (typeof cancerDriveScan === 'function') cancerDriveScan(); } catch (e) { console.log(e); }
  try { if (typeof cancerSync === 'function') cancerSync(); } catch (e) { console.log(e); }
  // 晨會：掃 Drive「W2 科部晨會」資料夾，更新 meeting/drive（入口「晨會」分頁）
  try { if (typeof meetingScan === 'function') meetingScan(); } catch (e) { console.log(e); }
  // 行事曆補充：Drive 裡的每月開會行程 PDF／班表（含科務收件匣）、重要醫學會日期（要有 CLAUDE_API_KEY 或 GEMINI_KEY）
  try { if (typeof meetingCal === 'function') meetingCal(); } catch (e) { console.log(e); }
  // 行事曆：同步到大家訂閱的 Google 日曆（Code.gs gcalSyncAll_，要先授權日曆權限）
  try { if (typeof gcalSyncAll_ === 'function') gcalSyncAll_(); } catch (e) { console.log(e); }
  // LINE 機器人：先把班表、行程備進快取，按按鈕才快（Line.gs，沒設定機器人就不做）
  try { if (typeof lineWarmAll_ === 'function') lineWarmAll_(); } catch (e) { console.log(e); }
}

// 交班單小幫手（HandoffDoc.gs）裝在交班單 Google 文件自己的 Apps Script 專案；
// 在指令碼屬性 HD_SCRIPT_ID 填那個專案的 ID（專案設定 › ID），就會跟著每小時一起從 GitHub 更新。
// 交班單專案需要的權限：getIdentityToken（openid、email）與連科務入口（external_request）是「⚡ A+ 交班書籤」用的。
// 原本沒列 oauthScopes（自動偵測）時要整份列出。加了權限後，下次開側邊欄要重新授權一次
const HD_SCOPES_ADD = ['https://www.googleapis.com/auth/script.external_request', 'openid', 'https://www.googleapis.com/auth/userinfo.email'];
const HD_SCOPES_ALL = ['https://www.googleapis.com/auth/documents.currentonly', 'https://www.googleapis.com/auth/spreadsheets',
  'https://www.googleapis.com/auth/script.container.ui'].concat(HD_SCOPES_ADD);
// 其他主治的交班單另外要：🔄 A+ 自動同步的時間觸發（script.scriptapp）與取消共用後小幫手自己更新（script.projects，HandoffDoc.gs 的 hdBrSelfUpdate_）
const HD_SCOPES_BR = ['https://www.googleapis.com/auth/script.scriptapp', 'https://www.googleapis.com/auth/script.projects'];
// 連線金鑰：交班單側邊欄跟科務入口換書籤登入憑證時，證明請求來自交班單的 Apps Script（Code.gs 的 authHdTok_ 檢查）。只存在兩邊的 Apps Script，不在 GitHub
function ghLinkKey_() {
  const P = PropertiesService.getScriptProperties();
  let k = P.getProperty('HD_LINK_KEY');
  if (!k) { k = Utilities.getUuid().replace(/-/g, '') + Utilities.getUuid().replace(/-/g, ''); P.setProperty('HD_LINK_KEY', k); }
  return k;
}
// 每小時：黃部長交班單（HD_SCRIPT_ID）＋其他主治自己建立的側邊欄（HD_EXTRA＝{交班單 id: 指令碼 id}，ghSidebarFor_ 建的）都更新
function ghDocScript_() {
  const P = PropertiesService.getScriptProperties(), id = P.getProperty('HD_SCRIPT_ID'), ex = ghExtra_();
  if (!id && !Object.keys(ex).length) return '';
  const src = ghDocSrc_();
  if (!src) return '';
  let out = '';
  Object.keys(ex).forEach(d => { try { ghDocPush_(ex[d], src, true); } catch (e) { console.log('其他主治的交班單側邊欄更新失敗', d, e); } });
  if (id) out = ghDocPush_(id, src);
  return out;
}
function ghExtra_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('HD_EXTRA') || '{}') || {}; } catch (e) { return {}; } }
function ghDocSrc_() {
  const r = UrlFetchApp.fetch(GH_RAW + 'HandoffDoc.gs', { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) return '';
  const src = r.getContentText();
  return /^function hdHere\b/m.test(src) ? src : '';
}
// 其他主治「🩺 在我的交班單建立側邊欄」（Code.gs 的 hoApi_ op:'sidebar'）：在他的交班單建立綁定的 Apps Script 專案（科務入口帳號要是那份文件的編輯者），
// 放進交班單小幫手（HandoffDoc.gs＋連線金鑰），記在 HD_EXTRA，之後每小時跟著更新。已經建過就只更新。回傳 {sid, made, msg}
function ghSidebarFor_(docId) {
  const P = PropertiesService.getScriptProperties(), ex = ghExtra_();
  const src = ghDocSrc_();
  if (!src) throw new Error('讀不到 GitHub 上的交班單小幫手程式，請稍後再試');
  let sid = ex[docId], made = false;
  if (sid) { try { ghApi_('get', sid); } catch (e) { sid = ''; } }   // 被刪掉了就重建
  if (!sid) {
    const p = ghApi_('post', '', { title: '交班單小幫手', parentId: docId });
    if (!p.scriptId) throw new Error('建立 Apps Script 專案失敗');
    sid = p.scriptId; made = true; ex[docId] = sid; P.setProperty('HD_EXTRA', JSON.stringify(ex));
  }
  const ch = ghDocPush_(sid, src, true);
  return { sid, made, msg: made ? '已建立' : (ch || '已是最新') };
}
// extra＝其他主治的交班單：不放連線金鑰（他們是那份文件的編輯者，看得到專案內容；⚡ 書籤請用科務入口院內小工具頁產生），不寫更新紀錄
function ghDocPush_(id, src, extra) {
  const sig = /^function hdHere\b/m;
  const files = ghApi_('get', id + '/content').files, ch = [];
  let f = files.find(x => x.type === 'SERVER_JS' && ghName_(x.name) === 'handoffdoc') || files.find(x => x.type === 'SERVER_JS' && sig.test(x.source));
  if (!f) { f = { name: 'HandoffDoc', type: 'SERVER_JS', source: '' }; files.push(f); }
  if (f.source.trim() !== src.trim()) { f.source = src; ch.push('程式'); }
  if (!extra) {
  const ksrc = '// 科務入口 Updater 自動產生：交班單側邊欄「⚡ A+ 交班書籤」跟科務入口換登入憑證用的連線金鑰。不要分享、不要放到 GitHub。\n' +
    "const HD_LINK_KEY = '" + ghLinkKey_() + "';\n";
  let kf = files.find(x => x.type === 'SERVER_JS' && x.name === 'HandoffLink');
  if (!kf) { kf = { name: 'HandoffLink', type: 'SERVER_JS', source: '' }; files.push(kf); }
  if (kf.source.trim() !== ksrc.trim()) { kf.source = ksrc; ch.push('連線金鑰'); }
  }
  const m = files.find(x => x.type === 'JSON' && x.name === 'appsscript');
  if (!m) { files.push({ name: 'appsscript', type: 'JSON', source: JSON.stringify({ timeZone: 'Asia/Taipei', exceptionLogging: 'STACKDRIVER', runtimeVersion: 'V8', oauthScopes: HD_SCOPES_ALL.concat(extra ? HD_SCOPES_BR : []) }, null, 2) }); ch.push('權限'); }
  else {
    const j = JSON.parse(m.source), have = j.oauthScopes || [], add = (j.oauthScopes ? HD_SCOPES_ADD : HD_SCOPES_ALL).concat(extra ? HD_SCOPES_BR : []).filter(x => have.indexOf(x) < 0);
    if (add.length) { j.oauthScopes = have.concat(add); m.source = JSON.stringify(j, null, 2); ch.push('權限（開側邊欄時要重新授權一次）'); }
  }
  if (!ch.length) return '';
  ghApi_('put', id + '/content', { files });
  if (!extra) ghLog_('已更新交班單小幫手：' + ch.join('、'));
  return '已更新交班單小幫手：' + ch.join('、');
}
function ghDocScriptSetup() {
  const ui = SpreadsheetApp.getUi();
  const a = ui.prompt('交班單小幫手自動更新', '貼上交班單 Apps Script 的「指令碼 ID」（交班單 › 擴充功能 › Apps Script › 專案設定 › ID）：', ui.ButtonSet.OK_CANCEL);
  if (a.getSelectedButton() !== ui.Button.OK) return;
  const id = a.getResponseText().trim();
  if (!/^[\w-]{20,}$/.test(id)) { ui.alert('ID 格式不對'); return; }
  PropertiesService.getScriptProperties().setProperty('HD_SCRIPT_ID', id);
  let m; try { m = ghDocScript_() || '已是最新'; } catch (e) { m = '更新失敗：' + e.message; }
  ui.alert('已設定。' + m);
}

function ghRunCancerSetup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'ghRunCancerSetup')
    .forEach(t => ScriptApp.deleteTrigger(t));
  setupCancerSheet();
  ghLog_('已套用癌症討論會表格式');
}

function updateFromGitHub(withScopes) {
  const id = ScriptApp.getScriptId();
  const cur = ghApi_('get', id + '/content').files;
  // 用 main 最新 commit 的固定網址抓，避免 raw.githubusercontent.com 的 CDN 快取（剛合併的幾分鐘內可能還是舊檔）
  const sha = ghMainSha_(), base = sha ? GH_RAW.replace(/main\/$/, sha + '/') : GH_RAW;

  // 1) 抓 GitHub 上的新版，任何一個抓不到就整個放棄（避免把專案改壞）
  //    檔案清單用 GitHub 上新版 Updater.gs 的 GH_FILES（加上本檔的），新增的 .gs 一次就裝好，不用更新兩次
  const fresh = ghFileList_(base).map(([path, name, type, sig]) => {
    const r = UrlFetchApp.fetch(base + path, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error('抓不到 GitHub 的 ' + path + '（' + r.getResponseCode() + '），請確認已合併到 main');
    const src = r.getContentText();
    if (sig && !sig.test(src)) throw new Error(path + ' 內容不對，已停止更新');
    return { path, name, type, sig, src };
  });

  // 2) 對應到專案裡現有的檔案：先比檔名，再比特徵字串；找不到就新增
  const files = cur.map(f => ({ name: f.name, type: f.type, source: f.source }));
  const used = new Set();
  let changed = [], cancerChanged = false;
  fresh.forEach(n => {
    const same = f => ghName_(f.name) === ghName_(n.name);
    // 順序：同名同類型 → 內容有特徵字串 → 同名但類型不同（多半是建錯成 HTML，直接接管）→ 新增
    let i = files.findIndex((f, k) => !used.has(k) && f.type === n.type && same(f));
    if (i < 0 && n.sig) i = files.findIndex((f, k) => !used.has(k) && f.type === n.type && n.sig.test(f.source));
    if (i < 0) i = files.findIndex((f, k) => !used.has(k) && same(f));
    if (i < 0) {
      if (files.some(same)) throw new Error('專案裡已有同名檔「' + n.name + '」無法對應，現有檔案：' + ghList_(files));
      files.push({ name: n.name, type: n.type, source: '' }); i = files.length - 1;
    }
    used.add(i);
    if (files[i].type !== n.type) { files[i].type = n.type; files[i].source = ''; }
    if (files[i].source.trim() !== n.src.trim()) {
      files[i].source = n.src;
      changed.push(n.path);
      if (n.name === 'CancerSheet') cancerChanged = true;
    }
  });
  let needAuth = false;
  if (withScopes) {
    const m = files.find(f => f.type === 'JSON' && f.name === 'appsscript');
    if (m) {
      const j = JSON.parse(m.source);
      const have = j.oauthScopes || [];
      const add = GH_SCOPES.filter(x => have.indexOf(x) < 0);
      if (add.length) {
        j.oauthScopes = have.concat(add);
        m.source = JSON.stringify(j, null, 2);
        changed.push('appsscript.json（新增權限）');
        needAuth = true;
      }
      /* Calendar 進階服務（行事曆同步到真正的 Google 日曆） */
      const dep = j.dependencies = j.dependencies || {}, adv = dep.enabledAdvancedServices = dep.enabledAdvancedServices || [];
      if (!adv.some(x => x.serviceId === 'calendar')) {
        adv.push({ userSymbol: 'Calendar', serviceId: 'calendar', version: 'v3' });
        m.source = JSON.stringify(j, null, 2);
        changed.push('appsscript.json（開啟日曆服務）');
        needAuth = true;
      }
    }
  }
  if (!changed.length) { ghLog_('已是最新', sha); return '已是最新，不用更新'; }

  // 3) 寫回專案、建新版本、更新網頁應用程式部署
  try { ghApi_('put', id + '/content', { files }); }
  catch (e) { throw new Error(e.message + '\n現有檔案：' + ghList_(cur)); }
  const ver = ghApi_('post', id + '/versions', { description: 'GitHub 自動更新 ' + ghNow_() }).versionNumber;
  const deps = (ghApi_('get', id + '/deployments').deployments || [])
    .filter(d => d.deploymentConfig && d.deploymentConfig.versionNumber &&
      (d.entryPoints || []).some(e => e.entryPointType === 'WEB_APP'));
  deps.forEach(d => ghApi_('put', id + '/deployments/' + d.deploymentId, {
    deploymentConfig: { scriptId: id, versionNumber: ver, manifestFileName: 'appsscript',
      description: d.deploymentConfig.description || ('GitHub 自動更新 v' + ver) },
  }));

  // 4) 新程式要在下一次執行才生效，所以 1 分鐘後再跑 setupCancerSheet
  if (cancerChanged) ScriptApp.newTrigger('ghRunCancerSetup').timeBased().after(60 * 1000).create();

  const msg = '已更新：' + changed.join('、') + '（版本 ' + ver + '，部署 ' + deps.length + ' 個）' +
    (cancerChanged ? '；1 分鐘後自動套用癌症討論會表格式' : '') +
    (needAuth ? '；⚠ 權限有變，請重新開啟試算表，按選單「🔄 程式更新 › 授權 Google 日曆同步」並允許授權（或在編輯器執行 cancerSync）' : '');
  ghLog_(msg, sha);
  return msg;
}

// 要更新的檔案：本檔 GH_FILES，加上 GitHub 新版 Updater.gs 裡多出來的（只收 repo 內的 .gs／.html）
function ghFileList_(base) {
  const list = GH_FILES.slice();
  try {
    const r = UrlFetchApp.fetch(base + 'Updater.gs', { muteHttpExceptions: true });
    if (r.getResponseCode() === 200) ghParseFiles_(r.getContentText()).forEach(e => {
      if (!list.some(x => x[0] === e[0] || x[1] === e[1])) list.splice(list.length - 2, 0, e);
    });
  } catch (e) { console.log(e); }
  return list;
}
function ghParseFiles_(src) {
  const m = /^const GH_FILES = \[\n([\s\S]*?)\n\];/m.exec(src), out = [];
  if (!m) return out;
  const re = /^\s*\['([\w./-]+\.(?:gs|html))',\s*'(\w+)',\s*'(SERVER_JS|HTML)',\s*(?:\/(.+)\/([a-z]*)|null)\],?\s*$/;
  m[1].split('\n').forEach(line => {
    const x = re.exec(line);
    if (!x || x[1].indexOf('..') >= 0) return;
    let sig = null;
    if (x[4]) { try { sig = new RegExp(x[4], x[5]); } catch (e) { return; } }
    out.push([x[1], x[2], x[3], sig]);
  });
  return out;
}

function ghApi_(method, path, body) {
  const opt = { method, muteHttpExceptions: true, contentType: 'application/json',
    headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) opt.payload = JSON.stringify(body);
  const r = UrlFetchApp.fetch(path ? GH_API + path : GH_API.replace(/\/$/, ''), opt);   // path 空白＝建立新專案（POST /v1/projects）
  const t = r.getContentText();
  if (r.getResponseCode() >= 300) {
    const hint = /has not been used|disabled|usersettings/i.test(t)
      ? '請到 script.google.com/home/usersettings 開啟「Google Apps Script API」' : '';
    throw new Error('Apps Script API 錯誤 ' + r.getResponseCode() + ' ' + hint + '\n' + t.slice(0, 500));
  }
  return t ? JSON.parse(t) : {};
}
function ghName_(s) { return String(s || '').trim().replace(/\.(gs|html)$/i, '').toLowerCase(); }
function ghList_(files) { return files.map(f => f.name + (f.type === 'HTML' ? '.html' : f.type === 'JSON' ? '.json' : '.gs')).join('、'); }
function ghNow_() { return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm'); }
function ghLog_(m, sha) {
  console.log(m);
  const P = PropertiesService.getScriptProperties();
  P.setProperty('ghLastUpdate', ghNow_() + ' ' + m);
  if (sha) P.setProperty('ghSha', sha);
}
// GitHub main 目前的 commit（40 碼）；抓不到（例如 GitHub API 次數用完）回傳空字串，改用 main 網址
function ghMainSha_() {
  try {
    const r = UrlFetchApp.fetch('https://api.github.com/repos/ttimcom-hue/Uro-OR/commits/main',
      { muteHttpExceptions: true, headers: { Accept: 'application/vnd.github.sha' } });
    const t = r.getResponseCode() === 200 ? r.getContentText().trim() : '';
    return /^[0-9a-f]{40}$/.test(t) ? t : '';
  } catch (e) { return ''; }
}

// ===== 科務入口「🔄 立即更新 Apps Script」（Code.gs doGet 的 ?action=ghStatus／ghUpdate）=====
// 同事合併到 main 後不用等每小時的自動更新：按一下就從 GitHub main 更新 Apps Script，並清掉 Google 網址版網頁的快取。
// 只會裝 main 上的程式（本來一小時內也會自動裝），不會改權限（withScopes=false）。
// 要登入核可帳號（登入功能沒啟用時不用）；同一時間只跑一個，成功或失敗後 1 分鐘內再按只回傳上次結果。
function ghStatus_() {
  const P = PropertiesService.getScriptProperties();
  const sha = P.getProperty('ghSha') || '', main = ghMainSha_();
  return { last: P.getProperty('ghLastUpdate') || '', by: P.getProperty('ghWebBy') || '',
    sha: sha.slice(0, 7), main: main.slice(0, 7), behind: !!(sha && main && sha !== main) };
}
function ghWebUpdate_(email) {
  const P = PropertiesService.getScriptProperties(), lock = LockService.getScriptLock();
  if (!lock.tryLock(1000)) return Object.assign(ghStatus_(), { busy: true, msg: '別人正在更新，請稍候 1 分鐘再看' });
  try {
    const t = +P.getProperty('ghWebTs') || 0;
    if (Date.now() - t < 60 * 1000) return Object.assign(ghStatus_(), { msg: '1 分鐘內剛更新過：' + (P.getProperty('ghLastUpdate') || '') });
    P.setProperty('ghWebTs', String(Date.now()));
    let msg;
    try { msg = updateFromGitHub(false); } catch (e) { msg = '更新失敗：' + e.message; ghLog_(msg); }
    try { const d = ghDocScript_(); if (d) msg += '；' + d; } catch (e) { msg += '；交班單小幫手更新失敗：' + e.message; }
    ghClearPageCache_();
    P.setProperty('ghWebBy', (email || '（未登入）') + ' ' + ghNow_());
    return Object.assign(ghStatus_(), { msg, ok: !/^更新失敗/.test(msg) });
  } finally { lock.releaseLock(); }
}
// 清掉 Code.gs ghFile_ 的網頁快取（Google 網址版網頁下次打開就抓新的 HTML）
function ghClearPageCache_() {
  try {
    const C = CacheService.getScriptCache();
    const paths = (typeof GAS_PAGES === 'object' ? Object.keys(GAS_PAGES).map(k => GAS_PAGES[k][0]) : []).concat(['auth.js', 'site.js']);
    C.removeAll(paths.map(p => 'gh:' + p + ':n'));
  } catch (e) { console.log(e); }
}
function ghToast_(m) {
  try { SpreadsheetApp.getActiveSpreadsheet().toast(m, '程式更新', 10); } catch (e) { /* 從編輯器執行時沒有試算表畫面 */ }
}
