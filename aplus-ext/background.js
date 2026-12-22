/* A+ 交班小幫手：背景程式（不存任何病人資料）
   1. 代面板連 Apps Script（和交班網站同一個網址、同一個 action:'ho'），避開醫院網頁的跨網域限制。
   2. 定時自動整理：面板設定的時間（chrome.storage 的 sched）到了，就叫開著的 A+巡房大聯盟分頁自動跑一輪，跑完跳通知。
      只產生建議，不會自動寫入交班單（一定要人確認）。
   3. 自動更新：update.ps1（Windows 排程）把新版檔案下載到外掛資料夾後，這裡發現磁碟上的版本號變了，
      等面板沒有在跑、也沒有待確認的建議時，自己重新載入外掛並重新整理 A+ 分頁。
   4. 手機遙控：每分鐘問 Apps Script 有沒有交班網站按的「▶ 叫 A+ 現在整理」（順便讓網站知道這台電腦還開著），
      有就叫 A+ 分頁跑一輪、黃底寫進交班單，跑完由面板回報結果（只有人數，沒有病人資料）。 */
importScripts('core.js');
const SYNC_URL = 'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';
const AP_URLS = ['https://intranet.chimei.org.tw/hasWeb/*', 'http://intranet.chimei.org.tw/hasWeb/*'];
const isAP = u => /巡房大聯盟|%E5%B7%A1%E6%88%BF%E5%A4%A7%E8%81%AF%E7%9B%9F/.test(u || '');
const LATE = 2 * 3600e3; // 電腦睡著錯過時間超過 2 小時就不補跑

async function apTabs() { return (await chrome.tabs.query({ url: AP_URLS })).filter(t => isAP(t.url)); }
function notify(title, message) {
  chrome.notifications.create('', { type: 'basic', iconUrl: 'icon-128.png', title, message, priority: 2 }, () => void chrome.runtime.lastError);
}
async function showTab(t) {
  try { const w = await chrome.windows.get(t.windowId); if (w.state === 'minimized') await chrome.windows.update(t.windowId, { state: 'normal' }); } catch (e) { /* ignore */ }
  await chrome.tabs.update(t.id, { active: true });
}
const ask = (tabId, msg) => new Promise(r => chrome.tabs.sendMessage(tabId, msg, v => { void chrome.runtime.lastError; r(v); }));

// ---------- 排程 ----------
async function schedule() {
  const all = await chrome.alarms.getAll();
  await Promise.all(all.filter(a => a.name.startsWith('run:')).map(a => chrome.alarms.clear(a.name)));
  const { sched } = await chrome.storage.local.get('sched');
  if (sched && sched.on) HOX.parseTimes(sched.times).forEach(t => chrome.alarms.create('run:' + t, { when: HOX.nextAt(t), periodInMinutes: 1440 }));
  if (!all.some(a => a.name === 'selfcheck')) chrome.alarms.create('selfcheck', { delayInMinutes: 1, periodInMinutes: 30 });
  if (!all.some(a => a.name === 'poll')) chrome.alarms.create('poll', { delayInMinutes: 1, periodInMinutes: 1 });
}
// cmd＝交班網站遙控的指令編號（有的話跑完一定黃底寫進交班單，結果回報給網站）
async function autorun(cmd) {
  const tabs = await apTabs();
  const fail = m => { notify('A+ 交班小幫手：沒有自動整理', m); if (cmd) report(cmd, 'err', m); };
  if (!tabs.length) return fail('找不到開著的 A+巡房大聯盟分頁。要讓 A+巡房大聯盟頁面一直開著（虛擬桌面被登出的話要重新登入、打開 A+）。');
  await showTab(tabs[0]); // 分頁在背景時 Chrome 會把計時器放慢，先切到前面
  const v = await ask(tabs[0].id, cmd ? { type: 'autorun', cmd } : { type: 'autorun' });
  if (!v || !v.ok) fail((v && v.err) || 'A+ 頁面沒有回應，請重新整理 A+巡房大聯盟頁面。');
}

// ---------- Apps Script ----------
function gsPost(body) {
  return fetch(SYNC_URL, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(Object.assign({ token: '' }, body || {})) })
    .then(r => r.json())
    .catch(e => ({ ok: false, err: '連不到 Apps Script：' + (e && e.message || e) }));
}
async function report(id, st, msg) {
  const { auth } = await chrome.storage.local.get('auth');
  if (auth) await gsPost({ action: 'ho', op: 'astat', sess: auth.token, id, st, msg });
}
// 每分鐘：有沒有手機遙控的指令
async function poll() {
  const { auth, mine } = await chrome.storage.local.get(['auth', 'mine']);
  if (!auth || !(auth.exp > Date.now())) return;
  if (mine) return;   // 用自己的交班單：手機遙控只給黃部長交班單
  const j = await gsPost({ action: 'ho', op: 'apoll', sess: auth.token, ver: chrome.runtime.getManifest().version });
  const cmd = j && j.ok && j.value && j.value.cmd;
  if (!cmd) return;
  const { lastCmd } = await chrome.storage.local.get('lastCmd');
  if (lastCmd === cmd.id) return;
  await chrome.storage.local.set({ lastCmd: cmd.id });
  await autorun(cmd.id);
}

// ---------- 自動更新：磁碟上的 manifest 版本變了就重新載入 ----------
async function selfcheck() {
  let disk;
  try { disk = (await (await fetch(chrome.runtime.getURL('manifest.json'), { cache: 'no-store' })).json()).version; } catch (e) { return; }
  if (!disk || disk === chrome.runtime.getManifest().version) return;
  for (const t of await apTabs()) { const v = await ask(t.id, { type: 'busy?' }); if (v && v.busy) return; } // 正在跑或有待確認的建議：下次再更新
  await chrome.storage.local.set({ reloadTabs: chrome.runtime.getManifest().version + '→' + disk });
  chrome.runtime.reload();
}
// 重新載入後：把 A+ 分頁重新整理，新版的面板才會出現
chrome.storage.local.get('reloadTabs', async ({ reloadTabs }) => {
  if (!reloadTabs) return;
  await chrome.storage.local.remove('reloadTabs');
  for (const t of await apTabs()) chrome.tabs.reload(t.id);
  notify('A+ 交班小幫手已更新', '已更新到 v' + chrome.runtime.getManifest().version + '。');
});

chrome.alarms.onAlarm.addListener(a => {
  if (a.name === 'selfcheck') return selfcheck();
  if (a.name === 'poll') return poll();
  if (a.name.startsWith('run:') && Date.now() - a.scheduledTime < LATE) autorun();
});
chrome.storage.onChanged.addListener((c, area) => { if (area === 'local' && c.sched) schedule(); });
chrome.runtime.onInstalled.addListener(schedule);
chrome.runtime.onStartup.addListener(schedule);
chrome.notifications.onClicked.addListener(async () => { const t = (await apTabs())[0]; if (t) showTab(t); });

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m) return;
  if (m.type === 'notify') { notify(m.title, m.message); return; }
  if (m.type === 'runNow') { autorun(); return; }
  if (m.type !== 'gs') return;
  gsPost(m.body).then(reply);
  return true; // 非同步回覆
});
