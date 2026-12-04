// ================= 錄音筆記：從 GitHub 自動更新（不用再手動貼程式） =================
// 第一次：新專案只要貼 appsscript.json 和這個檔，執行 notesSetupAutoUpdate() 並授權，其他檔案會自動抓下來。
// 之後：每小時檢查 GitHub main 分支的 notes/ 資料夾，有變更就
//   1) 更新專案裡的 Lib、Prompts、Config、Notes、Book、Reconcile、WebApp、NotesUpdater（其他檔案不動）
//   2) 建新版本並更新網頁應用程式部署（/exec 網址不變，OAuth Redirect URI 不用改）
// 需要：script.google.com/home/usersettings 開啟「Google Apps Script API」。
// ⚠️ 不要在 Apps Script 編輯器直接改這些檔，下次更新會被 GitHub 版本蓋掉；金鑰放指令碼屬性，不受影響。

const NU_RAW = 'https://raw.githubusercontent.com/ttimcom-hue/Uro-OR/main/notes/';
// [repo 檔名, 專案內檔名, 特徵（確認抓到的是正確內容）]
const NU_FILES = [
  ['Lib.gs', 'Lib', /^function richText_\b/m],
  ['Prompts.gs', 'Prompts', /^const PROMPTS\b/m],
  ['Config.gs', 'Config', /^const CONFIG\b/m],
  ['Notes.gs', 'Notes', /^function processFilesToNotes\b/m],
  ['Book.gs', 'Book', /^function planBook_\b/m],
  ['Reconcile.gs', 'Reconcile', /^function reconcileInternal_\b/m],
  ['WebApp.gs', 'WebApp', /^function doGet\b/m],
  ['NotesUpdater.gs', 'NotesUpdater', /^function notesUpdateFromGitHub\b/m]
];
const NU_API = 'https://script.googleapis.com/v1/projects/';

/** 第一次設定：建立每小時自動更新與每 10 分鐘處理排程，並馬上更新一次 */
function notesSetupAutoUpdate() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'notesAutoUpdate').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('notesAutoUpdate').timeBased().everyHours(1).create();
  const msg = notesUpdateNow();
  if (!ScriptApp.getProjectTriggers().some(t => t.getHandlerFunction() === 'processFilesToNotes')) {
    ScriptApp.newTrigger('processFilesToNotes').timeBased().everyMinutes(10).create();
  }
  return msg;
}

/** 手動立即更新（也會同步 appsscript.json 的權限；權限有變要重新授權） */
function notesUpdateNow() {
  return notesUpdateFromGitHub(true);
}

function notesAutoUpdate() {
  try { notesUpdateFromGitHub(false); } catch (e) { console.log(e); nuLog_('更新失敗：' + e.message); }
}

function notesUpdateFromGitHub(withManifest) {
  const id = ScriptApp.getScriptId();
  const cur = nuApi_('get', id + '/content').files;

  // 1) 抓 GitHub 新版：任何一個抓不到或內容不對就整個放棄（避免把專案改壞）
  const bust = '?t=' + Date.now();
  const fresh = NU_FILES.map(([path, name, sig]) => {
    const r = UrlFetchApp.fetch(NU_RAW + path + bust, { muteHttpExceptions: true });
    if (r.getResponseCode() !== 200) throw new Error(`抓不到 GitHub 的 notes/${path}（${r.getResponseCode()}），請確認已合併到 main`);
    const src = r.getContentText();
    if (!sig.test(src)) throw new Error(`notes/${path} 內容不對，已停止更新`);
    return { name: name, src: src };
  });

  // 2) 依檔名對應；沒有就新增
  const files = cur.map(f => ({ name: f.name, type: f.type, source: f.source }));
  const changed = [];
  fresh.forEach(n => {
    let f = files.find(x => x.type === 'SERVER_JS' && x.name.toLowerCase() === n.name.toLowerCase());
    if (!f) {
      f = { name: n.name, type: 'SERVER_JS', source: '' };
      files.push(f);
    }
    if (f.source.trim() !== n.src.trim()) {
      f.source = n.src;
      changed.push(n.name);
    }
  });

  let needAuth = false;
  if (withManifest) {
    const r = UrlFetchApp.fetch(NU_RAW + 'appsscript.json' + bust, { muteHttpExceptions: true });
    const m = files.find(f => f.type === 'JSON' && f.name === 'appsscript');
    if (r.getResponseCode() === 200 && m) {
      const want = JSON.parse(r.getContentText());
      const have = JSON.parse(m.source);
      const add = (want.oauthScopes || []).filter(s => (have.oauthScopes || []).indexOf(s) < 0);
      if (add.length) {
        have.oauthScopes = (have.oauthScopes || []).concat(add);
        m.source = JSON.stringify(have, null, 2);
        changed.push('appsscript.json（新增權限）');
        needAuth = true;
      }
    }
  }
  if (!changed.length) { nuLog_('已是最新'); return '已是最新，不用更新'; }

  // 3) 寫回專案、建新版本、更新網頁應用程式部署
  nuApi_('put', id + '/content', { files: files });
  let deps = [];
  let ver = '';
  try {
    deps = (nuApi_('get', id + '/deployments').deployments || []).filter(d => d.deploymentConfig && d.deploymentConfig.versionNumber
      && (d.entryPoints || []).some(e => e.entryPointType === 'WEB_APP'));
    if (deps.length) {
      ver = nuApi_('post', id + '/versions', { description: 'GitHub 自動更新 ' + nuNow_() }).versionNumber;
      deps.forEach(d => nuApi_('put', id + '/deployments/' + d.deploymentId, {
        deploymentConfig: { scriptId: id, versionNumber: ver, manifestFileName: 'appsscript', description: d.deploymentConfig.description || ('GitHub 自動更新 v' + ver) }
      }));
    }
  } catch (e) {
    nuLog_('程式已更新，但網頁部署更新失敗：' + e.message);
  }
  const msg = '已更新：' + changed.join('、') + (deps.length ? `（版本 ${ver}，網頁部署 ${deps.length} 個）` : '')
    + (needAuth ? '；⚠ 權限有變，請馬上在編輯器執行 checkSetup 並允許授權' : '');
  nuLog_(msg);
  return msg;
}

function nuApi_(method, path, body) {
  const opt = { method: method, muteHttpExceptions: true, contentType: 'application/json', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } };
  if (body) opt.payload = JSON.stringify(body);
  const r = UrlFetchApp.fetch(NU_API + path, opt);
  const t = r.getContentText();
  if (r.getResponseCode() >= 300) {
    let hint = /has not been used|disabled|usersettings/i.test(t) ? '請到 script.google.com/home/usersettings 開啟「Google Apps Script API」' : '';
    if (/ACCESS_TOKEN_SCOPE_INSUFFICIENT|insufficient authentication scopes/i.test(t)) hint = nuAuthHint_();
    throw new Error('Apps Script API 錯誤 ' + r.getResponseCode() + '\n' + hint + '\n' + t.slice(0, 300));
  }
  return t ? JSON.parse(t) : {};
}

// 診斷用：失敗不丟錯（避免在 403 的錯誤處理裡又遞迴）
function nuApiRaw_(method, path) {
  const r = UrlFetchApp.fetch(NU_API + path, { method: method, muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } });
  return r.getResponseCode() < 300 ? JSON.parse(r.getContentText() || '{}') : {};
}

function nuNow_() {
  return Utilities.formatDate(new Date(), 'Asia/Taipei', 'yyyy/MM/dd HH:mm');
}

function nuLog_(m) {
  console.log(m);
  PropertiesService.getScriptProperties().setProperty('notesLastUpdate', nuNow_() + ' ' + m);
}

// ---------- 授權診斷（Apps Script API 回 403「insufficient authentication scopes」時） ----------
const NU_NEED_SCOPES = ['https://www.googleapis.com/auth/script.projects', 'https://www.googleapis.com/auth/script.deployments'];

/** 自動更新一直 403 時執行：檢查是「還沒授權」還是「appsscript.json 少了權限」，並印出怎麼修 */
function notesDiagnoseAuth() {
  const msg = nuAuthHint_();
  console.log(msg);
  return msg;
}

function nuAuthHint_() {
  const lines = ['【授權診斷】'];
  try {
    const info = ScriptApp.getAuthorizationInfo(ScriptApp.AuthMode.FULL);
    if (info.getAuthorizationStatus() === ScriptApp.AuthorizationStatus.REQUIRED) {
      lines.push('有權限還沒授權。打開下面的網址，選帳號 →「進階」→「前往（不安全）」→ 清單「全部勾選」→ 允許，再執行一次 notesUpdateNow：');
      lines.push(info.getAuthorizationUrl());
      return lines.join('\n');
    }
  } catch (e) {}
  let have = [];
  try {
    const r = UrlFetchApp.fetch('https://oauth2.googleapis.com/tokeninfo?access_token=' + ScriptApp.getOAuthToken(), { muteHttpExceptions: true });
    have = String((JSON.parse(r.getContentText() || '{}').scope) || '').split(/\s+/);
  } catch (e) {}
  // appsscript.json 列的全部權限（讀得到專案內容時）＋自動更新一定要的權限
  let want = NU_NEED_SCOPES.slice();
  try {
    const man = (nuApiRaw_('get', ScriptApp.getScriptId() + '/content').files || []).find(f => f.type === 'JSON' && f.name === 'appsscript');
    if (man) want = Array.from(new Set(want.concat(JSON.parse(man.source).oauthScopes || [])));
  } catch (e) {}
  const missing = want.filter(x => have.indexOf(x) < 0);
  if (!missing.length) {
    lines.push('權限看起來都有了。請再執行一次 notesUpdateNow；還是 403 的話，到 https://myaccount.google.com/connections 移除這個專案的存取權，再執行 notesUpdateNow 重新授權（全部勾選）。');
    return lines.join('\n');
  }
  lines.push('目前的授權少了：' + missing.join('、'));
  lines.push('原因是這個專案的 appsscript.json 沒有列這些權限（或授權時被取消勾選）。修法：');
  lines.push('1. 專案設定（齒輪）→ 勾「在編輯器中顯示 appsscript.json」。');
  lines.push('2. 打開 appsscript.json，整個換成 GitHub 上 notes/appsscript.json 的內容（https://github.com/ttimcom-hue/Uro-OR/blob/main/notes/appsscript.json ），存檔。');
  lines.push('3. 執行 notesDiagnoseAuth：會印出授權網址，打開後「全部勾選」允許。');
  lines.push('4. 再執行 notesUpdateNow。');
  return lines.join('\n');
}
