// ===== LINE 機器人（科內群組小幫手）=====
// 設定：管理員在科務入口「🤖 LINE 機器人設定」（hub.html#line）貼一次 Channel ID 和 Channel secret，其他由 lineSetup_ 自動完成。
// 存在指令碼屬性（**不要寫進 repo**，網頁也讀不回來）：
//   LINE_CID、LINE_SECRET  LINE 官方帳號後台 › 設定 › Messaging API。用它換 30 天的金鑰，記在 LINE_TK，25 天換一次（lineTok_）
//   LINE_TOKEN  選填：改用 Channel access token（長期）時才有，有它就優先用
//   LINE_HOOK   程式自動產生的秘密字串，Webhook URL＝Apps Script 網址/exec?line=這串字（也由程式透過 LINE 的 API 填好）
//   LINE_PUSH   選填，填 1 才允許「主動推播」（回覆逾時時補送結果、lineDaily 每日提醒、Study.gs 的讀書提醒與週報）。推播會用掉官方帳號每月免費則數，預設不推
// 為什麼要 LINE_HOOK：Apps Script 讀不到 LINE 的簽章標頭，沒辦法驗證訊息真的來自 LINE，只能靠這串秘密參數擋掉亂打的人。
// 隱私：群組裡只處理「#公告」「#會議」與指令；其他對話不讀、不存。圖片只在標了 #會議（或私訊機器人）時才交給 AI，
//       沒讀到會議或班表就什麼都不留。綁定只存「LINE 使用者 ID → 人員名冊 id」（指令碼屬性 LINE_USERS）。
// 測試：node test/line-test.js（假資料、不連網）

const LINE_API = 'https://api.line.me/v2/bot/';
const LINE_SITE = 'https://ttimcom-hue.github.io/Uro-OR/';
const LINE_HELP = [
  '🤖 泌尿科小幫手：全部用按的，不用記指令。',
  '',
  '・私訊我：下面一直有選單，按「更多」還有第二頁，「全部功能」列出每一項。',
  '・在群組：打 @ 選我，或打「選單」，按鈕就會出來。',
  '・調查人數：按「調查」。可以回覆活動出席、週六上班，也可以自己發一題。在群組按了只登記、不洗版。',
  '・發公告：按「發公告」，直接打內容送出，再按確認。',
  '・會議、班表：按「傳會議圖」，傳照片、PDF、網址或貼上公告文字。',
  '・私訊我直接貼一段文字，我會問要發公告還是放進行事曆。',
  '・問 AI：按「全部功能 › 🤖 問 AI」再打問題，例如「下週三有什麼活動」；也可以請它發公告、放進行事曆、登記週六不能上班、回覆出席，按確認才會改。',
  '',
  '請不要傳病人資料。',
].join('\n');

/* 一次 webhook 只讀一次全部屬性（每讀一次約 0.05 秒）；改了屬性要設 LINE_P = null */
let LINE_P = null, LINE_MEM = null, LINE_T0 = 0;
function lineProp_(k) { if (LINE_P) return LINE_P[k] || ''; try { return PropertiesService.getScriptProperties().getProperty(k) || ''; } catch (e) { return ''; } }
function lineToday_(n) { return Utilities.formatDate(new Date(Date.now() + (n || 0) * 864e5), 'Asia/Taipei', 'yyyy-MM-dd'); }
const lineMd_ = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
const lineDow_ = d => '日一二三四五六'[new Date(d + 'T12:00:00Z').getUTCDay()];
function lineFresh_(k) { try { return JSON.parse(dataGet_(k) || 'null'); } catch (e) { return null; } }   // 要改資料時用：一定讀試算表
/* 只看不改時用：先看快取，沒有才讀試算表。回傳的物件不能改 */
function lineJson_(k) { lineWarm_([k]); return LINE_MEM[k]; }
function lineCal_() { return lineJson_('meeting/cal') || {}; }
/* 一次備好多個資料鍵。快取鍵 ln:鍵 ＝{v,d,j}：v 要等於 lnv:鍵（資料一改就換，見 lineStale_）、d 是今天（內容會依日期精簡） */
const LINE_TTL = 7200, LINE_CACHED = /^(common\/people|calendar\/events|config\/main|meeting\/(plan|cal|drive)|line\/(notices|polls)|days\/|roster\/)/;
function lineWarm_(keys, force) {
  LINE_MEM = LINE_MEM || {};
  const need = keys.filter((k, i) => !(k in LINE_MEM) && keys.indexOf(k) === i);
  if (!need.length) return;
  const C = CacheService.getScriptCache(), d = lineToday_(), miss = [], put = {};
  let hit = {};
  try { hit = C.getAll([].concat(...need.map(k => ['ln:' + k, 'lnv:' + k]))) || {}; } catch (e) { }
  const ver = k => hit['lnv:' + k] || '0';
  need.forEach(k => {
    try { const x = force ? null : JSON.parse(hit['ln:' + k] || 'null'); if (x && x.v === ver(k) && x.d === d) { LINE_MEM[k] = x.j; return; } } catch (e) { }
    miss.push(k);
  });
  const plain = miss.filter(k => k !== 'meeting/cal' && k !== 'meeting/drive'), many = plain.length > 1 ? dataGetMany_(plain) : null;
  miss.forEach(k => {
    let j = null;
    try { j = k === 'meeting/cal' ? meetingCalRead() : k === 'meeting/drive' ? meetingRead() : many ? many[k] : JSON.parse(dataGet_(k) || 'null'); } catch (e) { LINE_MEM[k] = null; return; }   // 讀失敗不放快取
    LINE_MEM[k] = j = lineSlim_(k, j === undefined ? null : j, d);
    if (!LINE_CACHED.test(k)) return;
    const s = JSON.stringify({ v: ver(k), d, j });
    if (s.length < 32000 || Utilities.newBlob(s).getBytes().length < 98000) put['ln:' + k] = s;   // 快取一格最多 100 KB
  });
  if (Object.keys(put).length) try { C.putAll(put, LINE_TTL); } catch (e) { }
}
/* 只留機器人用得到的欄位：快取小、讀得快，刀的內容也不進快取 */
function lineSlim_(k, j, d) {
  if (!j) return j;
  const pick = (x, f) => { const o = {}; f.forEach(n => { if (x[n] !== undefined) o[n] = x[n]; }); return o; };
  if (k.indexOf('days/') === 0) return { cases: (j.cases || []).filter(Boolean).map(x => pick(x, ['room', 'eve'])) };
  if (k === 'roster/rep') { const L = []; Object.keys(j.m || {}).forEach(m => { const x = j.m[m]; if (x && x.pub) (x.out || []).forEach(y => { if (y && y.d >= d) L.push(y); }); }); return { list: L }; }  // 🎤 報告：只留公告過、還沒到的
  if (k.indexOf('roster/') === 0) return pick(j, ['pub', 'out']);
  if (k === 'config/main') { const c = j.cfg || {}; return { cfg: { res: (c.res || []).map(r => pick(r, ['id', 'n'])), duty: c.duty || {}, leaves: c.leaves || [], vsLeaves: c.vsLeaves || [] } }; }
  if (k === 'meeting/cal') { const duty = {}; Object.keys(j.duty || {}).forEach(m => { duty[m] = pick(j.duty[m], ['er', 'ward']); }); return { duty, leaves: j.leaves || [], items: (j.items || []).filter(x => x && x.d >= d).map(x => pick(x, ['d', 't', 'title', 'place', 'kind', 'who'])) }; }
  if (k === 'meeting/drive') return { weeks: (j.weeks || []).filter(w => w && w.d >= d).map(w => pick(w, ['d', 'outline'])) };
  return j;
}
/* 資料改了：那幾個鍵的快取作廢（Code.gs 的 dataSetMany_、calWrite_、meetingWrite_ 會叫） */
function lineStale_(keys) {
  const L = keys.filter(k => LINE_CACHED.test(k));
  if (!L.length) return;
  L.forEach(k => { if (LINE_MEM) delete LINE_MEM[k]; });
  SpreadsheetApp.flush();   // 先真的寫進試算表再換版本，不然別的執行會把舊內容當成新的放進快取
  const o = {}, v = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  L.forEach(k => { o['lnv:' + k] = v; });
  CacheService.getScriptCache().putAll(o, 21600);   // 比 LINE_TTL 久，舊內容過期前都認得出來
}
/* 每小時（ghAutoUpdate）先備好，白天第一個按的人也不用等 */
function lineWarmAll_() {
  if (!lineProp_('LINE_HOOK')) return;
  LINE_MEM = null;
  lineWarm_(['common/people', 'calendar/events', 'config/main', 'meeting/plan', 'line/notices', 'line/polls', 'meeting/cal', 'meeting/drive', 'roster/rep', 'days/' + lineToday_()].concat(lineMonths_()), true);
}
// 今天到 61 天後（「我的值班」看 62 天、「我的」看 60 天）經過的每個月；用月份逐月加，月底時 +31／+61 天才不會跳過二月
function lineMonths_() { const a = lineToday_().slice(0, 7), z = lineToday_(61).slice(0, 7), out = []; let y = +a.slice(0, 4), m = +a.slice(5, 7); for (let k = 0; k < 4; k++) { const s = y + '-' + String(m).padStart(2, '0'); if (s > z) break; out.push('roster/' + s); if (++m > 12) { m = 1; y++; } } return out; }

// Code.gs 的 doPost 看到 ?line= 就轉來這裡；一律回 200，避免 LINE 一直重送
function lineHook_(e) {
  LINE_T0 = Date.now(); LINE_MEM = null;
  try { LINE_P = PropertiesService.getScriptProperties().getProperties(); } catch (x) { LINE_P = null; }
  try { return lineHookRun_(e); } finally { LINE_P = null; }
}
function lineHookRun_(e) {
  const ok = HtmlService.createHtmlOutput('ok');   // 不能用 ContentService：它會先回 302 轉址，LINE 會當成失敗
  const hook = lineProp_('LINE_HOOK');
  if (!hook || String((e.parameter || {}).line || '') !== hook) return ok;
  let b = {};
  try { b = JSON.parse(e.postData.contents || '{}'); } catch (x) { return ok; }
  (b.events || []).forEach(ev => { try { lineEvent_(ev); } catch (x) { console.log('LINE', x); } });
  lineNote_(b.events && b.events.length ? 'msg' : 'ping', 1);   // 先回覆再記
  if (b.events && b.events.length) lineMenuAuto_();   // 還沒裝底部選單（或選單改版）就裝一次
  return ok;
}

function lineEvent_(ev) {
  const src = ev.source || {}, uid = src.userId || '', dm = src.type === 'user';
  if (src.groupId || src.roomId) lineRemember_(src.groupId || src.roomId);
  if (ev.type === 'join' || ev.type === 'follow') return lineReply_(ev, [lineText_('大家好，我是泌尿科小幫手。按下面的按鈕就能用；群組裡打 @ 選我，選單就會再出來。'), lineMenuCard_()]);
  if (ev.type === 'postback') return linePostback_(ev);
  if (ev.type !== 'message') return;
  const m = ev.message || {};
  if (m.type === 'image' || (m.type === 'file' && /\.pdf$/i.test(m.fileName || ''))) {
    if (dm) return lineDoc_(ev, m.id, m.fileName || '');
    const C = CacheService.getScriptCache(), w = lineWaitKey_(src);
    if (C.get(w) === '1') { C.remove(w); return lineDoc_(ev, m.id, m.fileName || ''); }   // 這個人剛按過「傳會議圖」
    C.put('lineimg:' + uid, JSON.stringify({ id: m.id, name: m.fileName || '' }), 900);   // 群組：之後按「傳會議圖」可以選「用剛剛那張」（15 分鐘內）
    return;
  }
  if (m.type !== 'text') return;
  const at = lineMention_(m);   // 群組裡 @機器人：後面的字當指令，沒有字就出選單
  const t = at === null ? String(m.text || '').trim() : at || '選單';
  const r = lineCommand_(t, uid, dm, at !== null, src) || linePlain_(t, uid, dm, src) || (at === null ? null : { msgs: [lineMenuCard_()] });
  if (!r) return;
  return lineOut_(ev, r);
}
function lineOut_(ev, r) {
  if (r.doc) return lineDoc_(ev, r.doc.id, r.doc.name);
  if (r.url) return lineUrl_(ev, r.url);
  if (r.text) return lineTextCal_(ev, r.text);
  return lineReply_(ev, lineQuick_(r.msgs, r.q));
}
/* 訊息裡有 @機器人 → 去掉 @ 之後的文字；沒有 → null */
function lineMention_(m) {
  const L = ((m.mention || {}).mentionees || []).filter(x => x && x.isSelf);
  if (!L.length) return null;
  let t = String(m.text || '');
  L.sort((a, b) => b.index - a.index).forEach(x => { t = t.slice(0, x.index) + t.slice(x.index + x.length); });
  return t.trim();
}

/* 打字指令（給習慣打字的人；全部都有按鈕，不必記）。每列：[文字, 對應的按鈕動作（do|…）, 群組要 @機器人 或加 / 才算, 有參數時的處理]
   規則：新功能一定先有按鈕。這裡每列的動作、lineDo_ 的每個動作，都要能從選單一路按到，test/line-test.js 會自動按遍檢查 */
const LINE_CMDS = [
  [/^(選單|menu|小幫手)$/i, 'menu'], [/^(說明|help|指令|\?|？)$/i, 'help'], [/^(更多|全部功能)$/, 'more', 1],
  [/^(今天|今日|總覽)$/, 'today', 1], [/^我的$/, 'mine', 1], [/^(公告|公告列表|看公告)$/, 'note', 1],
  [/^(調查|投票)$/, 'poll', 1], [/^(新調查|發調查)$/, 'newpoll', 1], [/^(出席|活動|報名)$/, 'att'], [/^(值班|今晚值班|今天值班)$/, 'duty'], [/^(明天值班|明晚值班)$/, 'duty', 0, (m, x) => lineDo_('duty', lineToday_(1), x.uid, x.src, x.dm)],
  [/^我的值班$/, 'myduty'], [/^(行程|行事曆|近期活動)$/, 'cal'], [/^晨會$/, 'mtg'], [/^我是誰$/, 'who', 1], [/^我是\s*(.+)$/, 'who', 0, (m, x) => ({ msgs: [lineText_(lineBind_(x.uid, m[1].trim()))] })],
  [/^讀書$/, 'study'], [/^讀書提醒$/, 'remind'], [/^讀書提醒\s*(開|關|on|off)$/i, 'remind', 0, (m, x) => lineDo_('remind', /^(開|on)$/i.test(m[1]) ? 'on' : 'off', x.uid, x.src, x.dm)],
  [/^週六(調查|統計)\s*(\d{1,2})?\s*月?$/, 'sat', 0, (m, x) => { const mo = lineSatMo_(m[2]); return m[1] === '統計' ? { msgs: [lineText_(lineSatSum_(mo))], q: lineSatQ_(mo) } : lineDo_('sat', mo, x.uid, x.src, x.dm); }],
  [/^週六\s*(不能|無法|都可以|都能)(?:出勤)?[:：\s]*([\d\/、,，\s]*)$/, 'sat', 0, (m, x) => lineSatSay_(x.uid, /都/.test(m[1]), m[2], x.dm)],
  [/^廠商備機$/, 'vd', 1],
  [/^(問\s*AI|AI)$/i, 'ask', 1], [/^(?:問\s*AI|AI|問)[:：\s]+([\s\S]{2,})$/i, 'ask', 1, (m, x) => lineAsk_(m[1], x.uid)],
  [/^發公告$/, 'post', 1], [/^(?:[#＃]公告|【公告】)[:：\s]*([\s\S]*)$/, 'post', 0, (m, x) => m[1].trim() ? { msgs: [lineText_(lineNotice_(m[1], x.uid))] } : lineDo_('post', '', x.uid, x.src, x.dm)],
  [/^(傳會議圖|傳圖)$/, 'img', 1], [/^[#＃]會議[:：\s]*([\s\S]*)$/, 'img', 0, (m, x) => lineMeet_(m[1].trim()) || lineLastImg_(x.uid) || lineDo_('img', '', x.uid, x.src, x.dm)],
];
/* 文字 → {msgs}｜{doc}｜{url}｜{text}｜null（不是指令） */
function lineCommand_(t, uid, dm, called, src) {
  const sure = dm || called || /^[\/／!！]/.test(t);   // 「今天」「我的」「公告」平常聊天也會單獨出現
  const c = t.replace(/^[\/／!！]/, '').trim(), x = { uid, dm, src: src || {} };
  for (const [re, op, only, f] of LINE_CMDS) {
    const m = c.match(re);
    if (m && (sure || !only)) return f ? f(m, x) : lineDo_(op, '', uid, x.src, dm);
  }
  return dm && /^https?:\/\/\S+$/.test(c) ? { url: c } : null;
}
/* 會議文字：有網址而且沒什麼其他字 → 讀網址；夠長 → 當公告文字 */
function lineMeet_(t) {
  const u = t.match(/https?:\/\/\S+/);
  if (u && t.replace(u[0], '').trim().length < 10) return { url: u[0] };
  return t.length >= 10 ? { text: t } : null;
}
/* 這個人 15 分鐘內傳到群組的圖 → {doc} */
function lineLastImg_(uid) {
  const C = CacheService.getScriptCache(), p = C.get('lineimg:' + uid);
  if (!p) return null;
  C.remove('lineimg:' + uid);
  return { doc: JSON.parse(p) };
}
/* 不是指令的文字：剛按過「發公告」「傳會議圖」→ 這就是內容；私訊貼一段文字 → 問要做什麼；群組一般聊天 → 不理 */
function linePlain_(t, uid, dm, src) {
  const C = CacheService.getScriptCache(), k = lineWaitKey_(src), w = C.get(k);
  if (w === 'post' && t.length >= 2) { C.remove(k); return { msgs: [lineDraft_(uid, t, '要發這則公告嗎？')] }; }
  if (w === 'ask' && t.length >= 2) { C.remove(k); return lineAsk_(t, uid); }
  if (w === 'poll' && t.length >= 2) { C.remove(k); return { msgs: [lineDraft_(uid, t, '要發這個調查嗎？', 1)] }; }
  if (w === '1') { const r = lineMeet_(t); if (r) { C.remove(k); return r; } }
  if (!dm) return null;
  return t.length >= 6 ? { msgs: [lineDraft_(uid, t, '這段文字要做什麼？', 0, 1)] } : { msgs: [lineText_('請按下面的按鈕。'), lineMenuCard_()] };
}
/* 內容先放快取 1 小時，按了確認才發布或交給 AI。按鈕 draft|編號|post／cal／poll／no */
function lineDraft_(uid, t, title, poll, ask) {   // ask：私訊貼的文字，多一顆「🤖 問 AI」（300 字內）
  const id = Utilities.getUuid().replace(/-/g, '').slice(-16);
  CacheService.getScriptCache().put('linedraft:' + id, JSON.stringify({ u: uid, t: t.slice(0, 5000) }), 3600);
  if (poll) { const p = linePollParse_(t); return lineCard_(title, p.q + '\n' + p.o.map(x => '・' + x).join('\n'), [[lineBtn_('✓ 發調查', 'draft|' + id + '|poll', 'primary'), lineBtn_('✕ 取消', 'draft|' + id + '|no')]]); }
  return lineCard_(title, t.length > 200 ? t.slice(0, 200) + '…' : t, [[lineBtn_('📢 發公告', 'draft|' + id + '|post', 'primary'), lineBtn_('🗓 放進行事曆', 'draft|' + id + '|cal')], [lineBtn_('📊 做成調查', 'draft|' + id + '|poll'), lineBtn_('✕ 都不要', 'draft|' + id + '|no')]].concat(ask && t.length <= ASK_MAX ? [[lineBtn_('🤖 問 AI', 'draft|' + id + '|ask')]] : []));
}
function lineDraftDo_(ev, id, act, uid) {
  const C = CacheService.getScriptCache(), k = 'linedraft:' + id, o = JSON.parse(C.get(k) || 'null');
  const say = (t, q) => lineReply_(ev, lineQuick_([lineText_(t)], q));
  if (!o) return say('這則已經處理過或超過 1 小時，請再傳一次內容。');
  if (o.u !== uid) return say('這則要由傳內容的人自己按。');
  if (act === 'no') { C.remove(k); return say('好，沒有發布也沒有存。'); }
  if (o[act]) return say('這則已經處理過了。');
  if (act === 'ask') { o.ask = 1; C.put(k, JSON.stringify(o), 3600); const r = lineAsk_(o.t, uid); return lineReply_(ev, lineQuick_(r.msgs, r.q)); }   // 問完還可以按其他按鈕
  if (['post', 'cal', 'poll'].indexOf(act) < 0) return;
  o[act] = 1; C.put(k, JSON.stringify(o), 3600);   // 先記，連按兩下不會發兩次；另一顆還可以按
  if (act === 'poll') {
    const dm = (ev.source || {}).type === 'user', r = linePollNew_(o.t, uid);
    if (r.err) return say(r.err);
    return lineReply_(ev, lineQuick_((dm ? [lineText_('✓ 調查建好了。要給群組填：在群組叫出選單，按「調查」再選這一題。')] : []).concat([linePollCard_(r.id, uid, dm)]), [lineQ_('📊 調查', 'do|poll'), lineQ_('📋 選單', 'do|menu')]));
  }
  if (act === 'cal') { const r = lineMeet_(o.t); return r && r.url ? lineUrl_(ev, r.url) : lineTextCal_(ev, o.t); }
  return say(lineNotice_(o.t, uid), (o.cal ? [] : [lineQ_('🗓 也放進行事曆', 'draft|' + id + '|cal')]).concat([lineQ_('📢 看公告', 'do|note'), lineQ_('📋 選單', 'do|menu')]));
}

/* 🤖 問 AI（Ask.gs）：回答＋要改資料時附確認卡（ask|編號|ok／no，只有問的人能按） */
function lineAsk_(q, uid) {
  let r;
  try { r = askRun_(q, lineWho_(uid), 'l:' + uid, uid); } catch (e) { console.log('ask', e); r = { answer: 'AI 暫時沒有回應（' + String(e && e.message || e).slice(0, 80) + '），請稍後再問。' }; }
  const msgs = [lineText_('🤖 ' + r.answer)];
  if (r.act) msgs.push(lineCard_('要幫你做這件事嗎？', r.act.say.slice(0, 300), [[lineBtn_('✓ 確認', 'ask|' + r.act.id + '|ok', 'primary'), lineBtn_('✕ 不用', 'ask|' + r.act.id + '|no')]]));
  return { msgs, q: [lineQ_('🤖 再問', 'do|ask'), lineQ_('📋 選單', 'do|menu')] };
}

// ---------- 綁定 ----------
function linePeople_() { const R = lineJson_('common/people'); return ((R && R.people) || []).filter(p => p && p.on !== false); }
const lineNear1_ = (a, b) => a.length === b.length && a.length >= 3 && [...a].filter((c, i) => c !== b[i]).length === 1;
/* 綁定、週六調查用：名冊上「不在科」的 R1、R2（外run 中）也要能回答 */
function linePeopleW_() { const R = lineJson_('common/people'); return ((R && R.people) || []).filter(p => p && (p.on !== false || (p.role === 'R' && /R[12]$/.test(p.lv || '')))); }
function lineFind_(name, P) {
  name = String(name || '').replace(/\s|醫師|主任|部長|專師/g, '').replace(/悦/g, '悅');
  if (!name) return null;
  const L = P || linePeople_();
  return L.find(p => p.full === name || p.n === name) || L.find(p => p.full && name.length >= 2 && p.full.endsWith(name))
    || L.find(p => p.n && p.n.length >= 2 && name.length > p.n.length && name.endsWith(p.n)) || L.find(p => p.full && lineNear1_(name, p.full)) || null;
}
function lineUsers_() { try { return JSON.parse(lineProp_('LINE_USERS') || '{}'); } catch (e) { return {}; } }
function lineBind_(uid, name) {
  if (!uid) return '讀不到你的 LINE 帳號，請私訊我再試一次。';
  const p = lineFind_(name, linePeopleW_());
  if (!p) return `人員名冊裡找不到「${name}」。請用名冊上的名字，或請總醫師先把你加進科務入口的人員名冊。`;
  return lineBindId_(uid, p);
}
function lineBindId_(uid, p) {
  const L = LockService.getScriptLock(); L.waitLock(15000);   // 大家同時綁定時不要互相蓋掉
  LINE_P = null;   // 拿到鎖之後重讀最新的
  try { const U = lineUsers_(); U[uid] = p.id; PropertiesService.getScriptProperties().setProperty('LINE_USERS', JSON.stringify(U)); } finally { L.releaseLock(); }
  return `✓ 已綁定：${p.full || p.n}。之後按出席按鈕就會登記在你名下。`;
}
function lineWho_(uid) { const id = lineUsers_()[uid]; return id ? linePeopleW_().find(p => p.id === id) || null : null; }

// ---------- 出席 ----------
/* 近 45 天內、要調查出席的單次活動（行事曆分類 學會／研討會、Seminar；晚上或週末；對象不是「不調查」） */
/* 與 calendar.html offHours 相同：晚上 17:00 後開始、或任一天是週六日、或勾了「平日白天也統計」才調查 */
function lineOffHours_(e) {
  if (e.attOn || (e.time && e.time >= '17:00')) return true;
  const t0 = new Date(e.date + 'T00:00:00'), t1 = new Date((e.end && e.end > e.date ? e.end : e.date) + 'T00:00:00');
  for (let t = new Date(t0), i = 0; t <= t1 && i < 31; t.setDate(t.getDate() + 1), i++) { const w = t.getDay(); if (w === 0 || w === 6) return true; }
  return false;
}
function lineRsvpEvents_() {
  const C = lineJson_('calendar/events') || {}, a = lineToday_(), b = lineToday_(45);
  return (C.events || []).filter(e => e && !e.del && e.date && e.date >= a && e.date <= b && ['conf', 'sem'].indexOf(e.cat) >= 0 && e.aud !== 'none' && lineOffHours_(e))
    .sort((x, y) => (x.date + (x.time || '') < y.date + (y.time || '') ? -1 : 1)).slice(0, 10)
    .map(e => ({ key: 'e:' + e.id + '@' + e.date, e, att: ((C.att || {})['e:' + e.id + '@' + e.date]) || {} }));
}
function lineRsvpCards_(uid, dm) {
  lineWarm_(['calendar/events', 'common/people']);
  const L = lineRsvpEvents_(), me = lineWho_(uid);
  if (!L.length) return [lineText_('近期沒有要調查出席的活動。\n（在科務入口 › 📆 行事曆新增活動時，分類選「Seminar」或「學會／研討會」）')];
  const bubbles = L.map(({ key, e, att }) => {
    const v = Object.values(att), y = v.filter(x => x === 'y').length, n = v.filter(x => x === 'n').length, mine = me && dm ? att[me.id] : '';
    const btn = (label, s, style) => ({ type: 'button', style, height: 'sm', ...(s === 'y' ? { color: LINE_TEAL } : {}), action: { type: 'postback', label, data: 'att|' + key + '|' + s, ...(dm ? { displayText: label + '：' + e.title.slice(0, 20) } : {}) } });
    const row = L => ({ type: 'box', layout: 'horizontal', spacing: 'sm', contents: L });
    return { type: 'bubble', size: 'kilo',
      body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [
        { type: 'text', text: e.title.slice(0, 60), weight: 'bold', wrap: true },
        { type: 'text', text: `${lineMd_(e.date)}（${lineDow_(e.date)}）${e.time || ''}${e.place ? '＠' + e.place : ''}`, size: 'sm', color: '#666666', wrap: true },
        { type: 'text', text: `參加 ${y}・不參加 ${n}${mine ? '｜我：' + ({ y: '參加', n: '不參加', m: '未定' }[mine] || '') : ''}`, size: 'xs', color: '#888888' }].concat(dm ? [] : [{ type: 'text', text: LINE_QUIET, size: 'xs', color: '#888888', wrap: true }]) },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [row([btn('參加', 'y', 'primary'), btn('不參加', 'n', 'secondary')]), row([btn('未定', 'm', 'secondary'), dm ? lineBtn_('📋 看結果', 'nr|' + key) : lineSvBtn_(key)])] } };
  });
  const msgs = [{ type: 'flex', altText: '出席調查：' + L.map(x => x.e.title).join('、').slice(0, 300), contents: { type: 'carousel', contents: bubbles } }];
  if (!me && dm) msgs.unshift(lineText_('第一次按的時候會請你選「我是誰」，之後就記住了。'));
  return msgs;
}
function linePostback_(ev) {
  const pb = ev.postback || {}, d = String(pb.data || '').split('|'), src = ev.source || {}, uid = src.userId || '', dm = src.type === 'user';
  const say = (t, q) => lineReply_(ev, lineQuick_([lineText_(t)], q));
  if (!dm && uid && lineIsAns_(d)) return lineQuiet_(ev, d, uid, src);   // 群組：默默登記，不洗版
  if (d[0] === 'att' && d[1]) {
    const me = lineWho_(uid);
    if (!{ y: 1, n: 1, m: 1 }[d[2]]) return;
    if (!me) return lineReply_(ev, lineWhoCards_('先選你是誰，選完會直接幫你登記。', '|' + d[1] + '|' + d[2]));
    return say(lineAtt_(me, d[1], d[2]), [lineQ_('📋 看結果', 'nr|' + d[1]), lineQ_('✅ 其他活動', 'do|att'), lineQ_('📋 選單', 'do|menu')]);
  }
  if (d[0] === 'poll' && d[1]) {   // 自訂調查：poll|編號|第幾個選項｜show 卡片｜sum 結果｜end 結束
    if (d[2] === 'show') return lineReply_(ev, lineQuick_([linePollCard_(d[1], uid, dm)], [lineQ_('📊 調查', 'do|poll'), lineQ_('📋 選單', 'do|menu')]));
    const me = lineWho_(uid);
    if (d[2] === 'sum') return say(linePollSum_(d[1]), (linePollMine_(d[1], me) ? [lineQ_('🔒 結束調查', 'poll|' + d[1] + '|end')] : []).concat([lineQ_('📊 調查', 'do|poll'), lineQ_('📋 選單', 'do|menu')]));
    if (d[2] === 'end') return say(linePollEnd_(d[1], me), [lineQ_('📊 調查', 'do|poll')]);
    if (!me) return lineReply_(ev, lineWhoCards_('先選你是誰，選完會直接幫你登記。', '|poll|' + d[1] + '|' + d[2]));
    return say(linePollAns_(me, d[1], d[2]), [lineQ_('📋 看結果', 'poll|' + d[1] + '|sum'), lineQ_('📊 調查', 'do|poll')]);
  }
  if (d[0] === 'nr' && d[1]) return say(lineNoReply_(d[1]), [lineQ_('✅ 出席', 'do|att'), lineQ_('📋 選單', 'do|menu')]);
  if ((d[0] === 'who' || d[0] === 'who!') && d[1]) {   // 用選的綁定；後面可以帶要登記的出席 who|人員id|場次鍵|y
    const p = linePeopleW_().find(x => x.id === d[1]), cur = lineWho_(uid);
    if (!uid) return say('讀不到你的 LINE 帳號，請私訊我再試一次。');
    if (!p) return say('人員名冊裡已經沒有這個人了。');
    if (d[0] === 'who' && cur && cur.id !== p.id) {   // 群組裡別人的「我是誰」卡片被誤按：先問一次
      return lineReply_(ev, [lineCard_(`你現在是「${cur.full || cur.n}」`, `要改成「${p.full || p.n}」嗎？不是的話不用理這則。`, [[lineBtn_('改成' + (p.full || p.n), 'who!|' + d.slice(1).join('|'), 'primary')]])]);
    }
    const t = lineBindId_(uid, p), did = linePendDo_(uid, p);
    if (did.length) return dm ? say(t + '\n' + did.join('\n')) : did.some(x => x[0] !== '✓') ? say(did.filter(x => x[0] !== '✓').join('\n')) : undefined;   // 群組：剛剛按的已補登，不另外回
    if (d[2] === 'poll' && d[3]) return say(t + '\n' + linePollAns_(p, d[3], d[4]));
    if (d[2] === 'sat' && /^\d{4}-\d{2}$/.test(d[3] || '')) return say(t + '\n' + lineSat_(p, d[3], d[4]), lineSatQ_(d[3]));
    return say(d[2] && { y: 1, n: 1, m: 1 }[d[3]] ? t + '\n' + lineAtt_(p, d[2], d[3]) : t);
  }
  if (d[0] === 'sat' && /^\d{4}-\d{2}$/.test(d[1] || '')) {   // 週六調查：sat|月|日（再按一次取消）｜ok 都可以｜sum 統計
    if (d[2] === 'sum') return say(lineSatSum_(d[1]), lineSatQ_(d[1]));
    const me = lineWho_(uid);
    if (!me) return lineReply_(ev, lineWhoCards_('先選你是誰，選完會直接幫你登記。', '|sat|' + d[1] + '|' + d[2]));
    return say(lineSat_(me, d[1], d[2]), lineSatQ_(d[1]));
  }
  if (d[0] === 'draft' && d[1]) return lineDraftDo_(ev, d[1], d[2], uid);
  if (d[0] === 'ask' && d[1]) return say(d[2] === 'ok' ? askDo_(d[1], 'l:' + uid, lineWho_(uid), '', uid) : askNo_(d[1], 'l:' + uid), [lineQ_('🤖 再問', 'do|ask'), lineQ_('📋 選單', 'do|menu')]);
  if (d[0] !== 'do') return;
  const r = lineDo_(d[1], d[2] || (pb.params || {}).date || '', uid, src, dm);
  if (r) return lineOut_(ev, r);
}
/* 登記出席，回傳要說的話 */
function lineAtt_(me, key, v) {
  const L = LockService.getScriptLock(); L.waitLock(15000);
  try {
    const C = lineFresh_('calendar/events') || {}; C.att = C.att || {};
    const e = (C.events || []).find(x => 'e:' + x.id + '@' + x.date === key);
    if (!e || e.del) return '這個活動已經不在行事曆上了。';
    (C.att[key] = C.att[key] || {})[me.id] = v; C.ts = Date.now();
    dataSet_('calendar/events', JSON.stringify(C));
    return `✓ ${me.full || me.n}：${{ y: '參加', n: '不參加', m: '未定' }[v]}「${e.title}」`;
  } finally { L.releaseLock(); }
}
/* 出席名單＋誰還沒回覆。邀請對象、休假／值班自動算無法參加，跟 calendar.html 的 invited／stOf 同規則 */
function lineNoReply_(key) {
  lineWarm_(['calendar/events', 'common/people', 'config/main', 'meeting/cal', 'roster/' + String(key).split('@').pop().slice(0, 7)]);
  const C = lineJson_('calendar/events') || {}, e = (C.events || []).find(x => 'e:' + x.id + '@' + x.date === key);
  if (!e || e.del) return '這個活動已經不在行事曆上了。';
  const A = (C.att || {})[key] || {}, P = linePeople_(), nm = p => p.full || p.n, G = { y: [], n: [], m: [], L: [], D: [], '': [] }, away = lineAway_(e.date);
  const inv = p => e.aud === 'VS' ? p.role === 'VS' : e.aud === 'R' ? p.role === 'R' || p.role === 'F' : e.aud === 'NP' ? p.role === 'NP' : e.aud === 'pick' ? (e.ppl || []).indexOf(p.id) >= 0 : true;
  P.filter(p => inv(p) || A[p.id]).forEach(p => { (G[A[p.id] || away(p)] || G['']).push(nm(p)); });
  const row = (t, k) => G[k].length ? `${t} ${G[k].length}：${G[k].join('、')}` : '';
  return [`📋 ${lineMd_(e.date)}（${lineDow_(e.date)}）${e.title}`, row('參加', 'y'), row('不參加', 'n'), row('未定', 'm'), row('休假', 'L'), row('值班', 'D'),
    G[''].length ? `\n還沒回覆 ${G[''].length}：${G[''].join('、')}` : '\n大家都回覆了 🎉'].filter(Boolean).join('\n');
}
/* 那天休假 → 'L'、值班 → 'D'、都沒有 → '' */
function lineAway_(d) {
  const cfg = ((lineJson_('config/main') || {}).cfg) || {}, rd = lineRosterDay_(d, {}), at = (a, b) => a <= d && (b || a) >= d;
  let mc = {};
  try { mc = lineCal_(); } catch (e) { }
  const D = ((mc.duty || {})[d.slice(0, 7)]) || {}, dd = d.slice(8), er = (D.er || {})[dd] || {}, wd = (D.ward || {})[dd] || {};
  const names = [er.er1, er.er2, er.vs, wd.w1, wd.sec, wd.tot].concat(wd.icu || []);
  return p => {
    if ((mc.leaves || []).some(l => lineIs_(p, l.name) && at(l.from, l.to))) return 'L';
    if (p.role === 'VS' ? (cfg.vsLeaves || []).some(l => lineIs_(p, l.s) && at(l.from, l.to)) : (cfg.leaves || []).some(l => l.r === p.id && at(l.from, l.to))) return 'L';
    if (rd && ((rd.or || []).indexOf(p.id) >= 0 || Object.keys(rd.icu || {}).some(u => rd.icu[u] === p.id) || rd.er === p.id)) return 'D';
    if (((cfg.duty || {})[d] || []).some(x => { const [id, ro] = String(x).split(':'); return id === p.id && (!rd || ro === 'w1' || ro === 'tot'); })) return 'D';
    return names.some(x => lineIs_(p, x)) ? 'D' : '';
  };
}
/* 同一人：全名、簡稱、結尾相同、或三個字以上只差一個字（AI 讀錯字） */
function lineIs_(p, x) {
  return !!x && (x === p.n || x === p.full || (!!p.full && x.length >= 2 && p.full.endsWith(x)) || (!!p.n && p.n.length >= 2 && x.length > p.n.length && x.endsWith(p.n)) || (!!p.full && lineNear1_(x, p.full)));
}

// ---------- 週六出勤調查（住院醫師排班 roster.html 的「🚫 週六不能」） ----------
/* 存在每個人自己的 roster/月/p/人員id：sx {日:1}＝不能、sa＝回答的時間；總醫師在網站填的 roster/月.sx 優先 */
function lineSatMo_(n) { const t = lineToday_(); let y = +t.slice(0, 4), m = +t.slice(5, 7); if (n && +n >= 1 && +n <= 12) { if (+n < m) y++; m = +n; } else if (++m > 12) { m = 1; y++; } return y + '-' + String(m).padStart(2, '0'); }   // 沒寫幾月＝下個月
function lineSatDays_(mo) { const L = [], n = new Date(Date.UTC(+mo.slice(0, 4), +mo.slice(5), 0)).getUTCDate(); for (let d = 1; d <= n; d++) if (new Date(Date.UTC(+mo.slice(0, 4), +mo.slice(5) - 1, d)).getUTCDay() === 6) L.push(d); return L; }
const lineSatD_ = (mo, d) => mo + '-' + String(d).padStart(2, '0');
function lineSatQ_(mo) { return [lineQ_('📋 週六統計', 'sat|' + mo + '|sum'), lineQ_('🙅 週六調查', 'do|sat'), lineQ_('📋 選單', 'do|menu')]; }
function lineSatCard_(mo, dm) {
  const ev = {}; ((lineCal_() || {}).items || []).forEach(x => { const m = String(x.title || '').match(/半年會|忘年會|尾牙|春酒/); if (m && !/截止|預報|預演|投稿/.test(x.title + (x.kind || ''))) ev[x.d] = m[0]; });
  const b = lineSatDays_(mo).map(d => lineBtn_(`${+mo.slice(5)}/${d} 不能${ev[lineSatD_(mo, d)] ? '（' + ev[lineSatD_(mo, d)] + '）' : ''}`, `sat|${mo}|${d}`)), rows = [];
  for (let i = 0; i < b.length; i += 2) rows.push(b.slice(i, i + 2));
  rows.push([lineBtn_('👌 都可以', `sat|${mo}|ok`, 'primary'), dm ? lineBtn_('📋 看結果', `sat|${mo}|sum`) : lineSvBtn_('sat:' + mo)]);
  const mv = n => new Date(Date.UTC(+mo.slice(0, 4), +mo.slice(5) - 1 + n, 1)).toISOString().slice(0, 7), nav = [-1, 1].map(mv).filter(x => x >= lineToday_().slice(0, 7) && x <= lineToday_(330).slice(0, 7));
  if (nav.length) rows.push(nav.map(x => lineBtn_((x < mo ? '◀ ' : '') + +x.slice(5) + ' 月' + (x > mo ? ' ▶' : ''), 'do|sat|' + x)));   // 換月份
  return lineCard_(`🗓 ${+mo.slice(5)} 月星期六，哪天無法出勤？`, (dm ? '按不能來的日期，再按一次取消。' : '按不能來的日期，可以按好幾天。按錯就按「都可以」重來。\n' + LINE_QUIET) + '\n不在科內的學弟妹建議星期六來刀房增加經驗，都會給補休。', rows);
}
/* 登記一個人；v＝日（切換）、'ok'＝都可以、[日…]＝這幾天不能（取代原本填的） */
function lineSat_(me, mo, v, add) {
  if (me.role !== 'R') return '週六調查只需要住院醫師填。';
  const S = lineSatDays_(mo), days = Array.isArray(v) ? v : v === 'ok' ? [] : [+v];
  if (mo < lineToday_().slice(0, 7)) return '這個月份已經過了。';
  if (days.some(d => S.indexOf(d) < 0)) return '這天不是星期六，請看卡片上的日期。';
  const L = LockService.getScriptLock(); L.waitLock(15000);
  try {
    const key = 'roster/' + mo + '/p/' + me.id, raw = dataGet_(key), p = raw ? JSON.parse(raw) : {}, sx = {};
    Object.keys(p.sx || {}).forEach(d => { if (p.sx[d]) sx[d] = 1; });
    if (v === 'ok' || Array.isArray(v)) { Object.keys(sx).forEach(d => delete sx[d]); days.forEach(d => { sx[d] = 1; }); }
    else if (sx[days[0]] && !add) delete sx[days[0]]; else sx[days[0]] = 1;
    p.sx = sx; p.sa = p.ts = Date.now();
    dataSet_(key, JSON.stringify(p));
    const m0 = ((lineFresh_('roster/' + mo) || {}).sx || {})[me.id] || {}, out = S.filter(d => sx[d]), dif = S.filter(d => m0[d] !== undefined && !!m0[d] !== !!sx[d]);
    return `✓ ${me.full || me.n}：${+mo.slice(5)} 月${out.length ? '無法出勤 ' + out.map(d => +mo.slice(5) + '/' + d).join('、') : '星期六都可以'}`
      + (dif.length ? `\n（${dif.map(d => +mo.slice(5) + '/' + d).join('、')} 總醫師在排班網站填的不一樣，要改請告訴總醫師）` : '');
  } finally { L.releaseLock(); }
}
/* 打字登記：「週六不能 1/9 1/16」「週六都可以」（可接月份） */
function lineSatSay_(uid, all, s, dm) {
  const D = (String(s || '').match(/\d{1,2}\/\d{1,2}/g) || []).map(x => x.split('/').map(Number)), mo = lineSatMo_(D.length ? D[0][0] : 0), one = t => ({ msgs: [lineText_(t)], q: lineSatQ_(mo) });
  if (!all && !D.length) return { msgs: [lineSatCard_(mo, dm)], q: lineSatQ_(mo) };
  if (D.some(x => x[0] !== D[0][0])) return one('一次請只填同一個月。');
  const me = lineWho_(uid);
  if (!me) return { msgs: lineWhoCards_('先選你是誰，選完再按一次週六調查。') };
  return one(lineSat_(me, mo, all ? 'ok' : D.map(x => x[1])));
}
function lineSatSum_(mo) {
  const P = linePeopleW_().filter(p => p.role === 'R'), keys = P.map(p => 'roster/' + mo + '/p/' + p.id), V = dataGetMany_(keys.concat('roster/' + mo)), M = ((V['roster/' + mo] || {}).sx) || {};   // 直接讀試算表，不用快取
  const no = (i, d) => { const m = (M[P[i].id] || {})[d]; return m !== undefined ? m : ((V[keys[i]] || {}).sx || {})[d]; }, nm = p => p.full || p.n;
  const wait = P.filter((p, i) => { const v = V[keys[i]] || {}; return !v.sa && !Object.keys(v.sx || {}).some(d => v.sx[d]) && !Object.keys(M[p.id] || {}).some(d => M[p.id][d]); });
  return [`🗓 ${+mo.slice(5)} 月星期六無法出勤`].concat(lineSatDays_(mo).map(d => `${mo.slice(5)}/${String(d).padStart(2, '0')}: ` + (P.map((p, i) => { const v = no(i, d); return v ? nm(p) + (typeof v === 'string' ? '(' + v + ')' : '') : ''; }).filter(Boolean).join(' ') || '—')),
    wait.length ? `\n還沒回覆 ${wait.length}：${wait.map(nm).join('、')}\n（沒有不能的日子也請按「都可以」）` : '\n大家都回覆了 🎉').join('\n');
}

// ---------- 群組調查不洗版 ----------
/* 群組裡按調查的按鈕：只登記，不回覆也不出現文字；看結果開 survey.html。私訊才逐則回覆 */
const LINE_QUIET = '按了就登記，不會另外回覆。';
function lineIsAns_(d) { return !!d[1] && (d[0] === 'att' ? /^[ynm]$/.test(d[2]) : d[0] === 'sat' ? /^\d{4}-\d{2}$/.test(d[1]) && /^(ok|\d{1,2})$/.test(d[2]) : d[0] === 'poll' && /^\d$/.test(d[2])); }
function lineAns_(me, d) { return d[0] === 'att' ? lineAtt_(me, d[1], d[2]) : d[0] === 'sat' ? lineSat_(me, d[1], d[2], 1) : linePollAns_(me, d[1], d[2]); }
function lineQuiet_(ev, d, uid, src) {
  const me = lineWho_(uid), C = CacheService.getScriptCache(), g = src.groupId || src.roomId || '';
  const once = (k, sec) => { const x = 'lineonce:' + k + ':' + g; if (C.get(x)) return false; C.put(x, '1', sec); return true; };
  if (!me) {   // 第一次：先記著，選了名字就補登。名字卡大家共用一張，10 分鐘內不再貼
    linePendAdd_(uid, d.join('|'));
    return once('who', 600) ? lineReply_(ev, lineWhoCards_('第一次填的人，在這裡選自己的名字（大家共用這張，選一次就好）。剛剛按的會自動登記。')) : undefined;
  }
  let t;
  try { t = lineAns_(me, d); } catch (e) { console.log('調查', e); t = '剛剛有人按的沒存到，請再按一次。'; }
  if (/^✓/.test(t) && !/總醫師/.test(t)) return;
  if (once('err:' + t.slice(0, 60), 300)) return lineReply_(ev, lineQuick_([lineText_(t)]));   // 出錯才說，同樣的話 5 分鐘一次
}
/* 還沒選名字就按的答案：指令碼屬性 LINE_PEND {LINE 使用者 ID:{t,a:[按鈕…]}}，留 7 天 */
function linePend_() { let o = {}; try { o = JSON.parse(lineProp_('LINE_PEND') || '{}') || {}; } catch (e) { } Object.keys(o).forEach(u => { if (Date.now() - o[u].t > 7 * 864e5) delete o[u]; }); return o; }
function linePendSet_(f) {
  const L = LockService.getScriptLock(); L.waitLock(15000); LINE_P = null;
  try {
    const o = linePend_(), r = f(o), k = Object.keys(o).sort((a, b) => o[a].t - o[b].t);
    while (k.length && JSON.stringify(o).length > 8000) delete o[k.shift()];   // 屬性一格最多 9 KB
    PropertiesService.getScriptProperties().setProperty('LINE_PEND', JSON.stringify(o)); return r;
  } finally { L.releaseLock(); }
}
function linePendAdd_(uid, a) { linePendSet_(o => { const x = o[uid] = o[uid] || { a: [] }; x.t = Date.now(); x.a = x.a.filter(y => y !== a).concat(a).slice(-12); }); }
function linePendDo_(uid, me) {
  if (!linePend_()[uid]) return [];
  const a = linePendSet_(o => { const x = (o[uid] || {}).a || []; delete o[uid]; return x; });
  return a.map(x => { try { return lineAns_(me, x.split('|')); } catch (e) { return '剛剛按的沒存到，請再按一次。'; } });
}
/* 看結果：網頁 survey.html?k=鍵&s=簽章（不用登入，要有卡片上的連結才看得到）。鍵：活動場次鍵｜sat:年-月｜poll:編號 */
function lineSvSig_(k) { return Utilities.base64EncodeWebSafe(Utilities.computeHmacSha256Signature('sv:' + k, lineProp_('LINE_HOOK'))).slice(0, 22); }
function lineSvBtn_(k) { return lineBtn_('📋 看結果', { type: 'uri', label: '📋 看結果', uri: LINE_SITE + 'survey.html?k=' + encodeURIComponent(k) + '&s=' + lineSvSig_(k) }); }
function lineSv_(k, s) {
  k = String(k || '');
  if (!lineProp_('LINE_HOOK') || !k || String(s || '') !== lineSvSig_(k)) throw new Error('這個連結已經失效，請在 LINE 重新叫出調查卡');
  if (/^sat:\d{4}-\d{2}$/.test(k)) return lineSatSum_(k.slice(4));
  return /^poll:/.test(k) ? linePollSum_(k.slice(5)) : lineNoReply_(k);
}

/* line/surveys（算出來的，不存）：科務入口「📊 調查結果」用。文字跟 LINE「看結果」同一套計算 → {ts, items:[{k, kind:att｜sat｜poll, t 標題, text, end, by}]}
   活動：未來 45 天＋過去 30 天有人回過的；週六：下個月＋這個月有人填過的；自訂調查：存著的全部 */
function lineSvAll_() {
  lineWarm_(['calendar/events', 'common/people', 'config/main', 'meeting/cal', 'line/polls']);
  const C = lineJson_('calendar/events') || {}, a = lineToday_(), old = lineToday_(-30), now = lineRsvpEvents_().map(x => x.e), out = [];
  const past = (C.events || []).filter(e => e && !e.del && e.date && e.date < a && e.date >= old && Object.keys((C.att || {})['e:' + e.id + '@' + e.date] || {}).length).sort((x, y) => (x.date < y.date ? 1 : -1)).slice(0, 10);
  const add = (k, kind, f, o) => { let L; try { L = f().split('\n').map(x => x.trim()).filter(Boolean); } catch (e) { console.log('調查結果', k, e); return; } out.push(Object.assign({ k, kind, t: L[0], text: L.slice(1).join('\n') }, o)); };
  now.forEach(e => add('e:' + e.id + '@' + e.date, 'att', () => lineNoReply_('e:' + e.id + '@' + e.date)));
  past.forEach(e => add('e:' + e.id + '@' + e.date, 'att', () => lineNoReply_('e:' + e.id + '@' + e.date), { end: 1 }));
  const mo = lineSatMo_(), cur = a.slice(0, 7);
  add('sat:' + mo, 'sat', () => lineSatSum_(mo));
  add('sat:' + cur, 'sat', () => lineSatSum_(cur), { end: 1 });
  if (!/\d: [^—\n]/.test(out[out.length - 1].text)) out.pop();   // 這個月沒人填過就不列
  (((lineJson_('line/polls') || {}).items) || []).forEach(x => add('poll:' + x.id, 'poll', () => linePollSum_(x.id), { by: x.by || '', at: x.t, ...(x.end || Date.now() - x.t >= 30 * 864e5 ? { end: 1 } : {}) }));
  return { ts: Date.now(), items: out };
}

// ---------- 自訂調查 ----------
/* line/polls {ts, items:[{id,t,q 問題,o:[選項],by 發的人,bi 名冊 id,a:{名冊 id:第幾個選項},end}]}，最多 30 題；「調查」列出 30 天內還沒結束的 */
function linePollParse_(t) {
  const L = String(t).split(/\n/).map(x => x.trim()).filter(Boolean), o = L.slice(1).map(x => x.replace(/^(?:[・\-•*]|\d{1,2}[.、)）])\s*/, '').slice(0, 20)).filter((x, i, a) => x && a.indexOf(x) === i).slice(0, 8);
  return { q: (L[0] || '').slice(0, 120), o: o.length >= 2 ? o : ['參加', '不參加', '未定'] };
}
function linePollOpen_() { return (((lineJson_('line/polls') || {}).items) || []).filter(x => x && !x.end && Date.now() - x.t < 30 * 864e5).slice(0, 6); }
function linePollGet_(id) { return (((lineJson_('line/polls') || {}).items) || []).find(x => x.id === id); }
function linePollMine_(id, me) { const x = linePollGet_(id); return !!x && !x.end && (!x.bi || (!!me && x.bi === me.id)); }
function linePollSet_(f) {
  const L = LockService.getScriptLock(); L.waitLock(15000);
  try { const S = lineFresh_('line/polls') || {}; S.items = S.items || []; const r = f(S); S.items = S.items.slice(0, 30); S.ts = Date.now(); dataSet_('line/polls', JSON.stringify(S)); return r; } finally { L.releaseLock(); }
}
function linePollNew_(t, uid) {
  if (/\b\d{7,8}\b/.test(t)) return { err: '內容裡好像有病歷號（7–8 位數字），沒有發出去。請拿掉後再試一次。' };
  const p = linePollParse_(t), me = lineWho_(uid), id = Utilities.getUuid().replace(/-/g, '').slice(-10);
  linePollSet_(S => { S.items.unshift({ id, t: Date.now(), q: p.q, o: p.o, by: me ? me.full || me.n : '', bi: me ? me.id : '', a: {} }); });
  return { id };
}
function linePollAns_(me, id, n) {
  return linePollSet_(S => {
    const x = S.items.find(y => y.id === id);
    if (!x || x.end) return '這個調查已經結束了。';
    if (x.o[+n] === undefined) return '沒有這個選項。';
    (x.a = x.a || {})[me.id] = +n;
    return `✓ ${me.full || me.n}：${x.o[+n]}「${x.q}」`;
  });
}
function linePollEnd_(id, me) {
  if (!linePollMine_(id, me)) return '只有發調查的人可以結束。';
  linePollSet_(S => { S.items.forEach(x => { if (x.id === id) x.end = Date.now(); }); });
  return linePollSum_(id);
}
function linePollCard_(id, uid, dm) {
  const x = linePollGet_(id), me = dm ? lineWho_(uid) : null;
  if (!x) return lineText_('這個調查已經不在了。');
  if (x.end) return lineText_(linePollSum_(id));
  const b = x.o.map((t, i) => { const y = lineBtn_(t, 'poll|' + id + '|' + i, i ? '' : 'primary'); if (dm) y.action.displayText = t; return y; }), rows = [], one = x.o.some(t => t.length > 7);
  for (let i = 0; i < b.length; i += one ? 1 : 2) rows.push(b.slice(i, i + (one ? 1 : 2)));
  rows.push([dm ? lineBtn_('📋 看結果', 'poll|' + id + '|sum') : lineSvBtn_('poll:' + id)]);
  const mine = me && (x.a || {})[me.id];
  return lineCard_('📊 ' + x.q, (dm ? (mine === undefined || mine === null ? '你還沒回答。' : '你選了：' + x.o[mine]) : LINE_QUIET) + (x.by ? '　發起：' + x.by : ''), rows);
}
function linePollSum_(id) {
  const x = linePollGet_(id);
  if (!x) return '這個調查已經不在了。';
  const P = linePeopleW_(), nm = p => p.full || p.n, A = x.a || {}, wait = linePeople_().filter(p => A[p.id] === undefined);
  return ['📊 ' + x.q + (x.end ? '（已結束）' : '')].concat(x.o.map((t, i) => { const L = P.filter(p => A[p.id] === i); return `${t} ${L.length}` + (L.length ? '：' + L.map(nm).join('、') : ''); }),
    wait.length ? `\n還沒回覆 ${wait.length}：${wait.map(nm).join('、')}` : '\n大家都回覆了 🎉').join('\n');
}
/* 「調查」：現在可以填的都在這 */
function linePollHub_(uid, dm) {
  lineWarm_(['calendar/events', 'common/people', 'line/polls']);
  const me = dm ? lineWho_(uid) : null, n = lineRsvpEvents_().length, mo = lineSatMo_();
  const rows = linePollOpen_().map(x => [lineBtn_((me && (x.a || {})[me.id] !== undefined ? '✓ ' : '📊 ') + x.q, 'poll|' + x.id + '|show')]);
  rows.push([lineBtn_(`✅ 活動出席（${n}）`, 'do|att'), lineBtn_(`🙅 ${+mo.slice(5)} 月週六上班`, 'do|sat')], [lineBtn_('＋ 發新調查', 'do|newpoll', 'primary')]);
  return lineCard_('📊 調查', dm ? '選要填的。' : '選一個，我貼一張卡片，大家按那張就好，按了不會洗版。', rows);
}

// ---------- 按鈕 ----------
/* 每個按鈕送回 postback：do|動作|參數。選單卡片、底部選單、快速按鈕都用同一組動作 */
function lineDo_(op, arg, uid, src, dm) {
  const nt = (t, q) => ({ msgs: [lineText_(t)], q });
  if (op === 'menu') return { msgs: [lineMenuCard_()] };
  if (op === 'today') return nt(lineTodayText_());
  if (op === 'duty') { const d = /^\d{4}-\d{2}-\d{2}$/.test(arg) ? arg : lineToday_(); return nt(lineDuty_(d), lineDutyQ_(d)); }
  if (op === 'mine') return lineMine_(uid);
  if (op === 'myduty') lineWarm_(['common/people', 'config/main', 'meeting/cal'].concat(lineMonths_()));
  if (op === 'myduty') return lineWho_(uid) ? nt(lineMyDuty_(uid)) : { msgs: lineWhoCards_('先選你是誰，之後就記住了。') };
  if (op === 'poll') return { msgs: [linePollHub_(uid, dm)] };
  if (op === 'ask') {
    CacheService.getScriptCache().put(lineWaitKey_(src), 'ask', 600);
    return nt((dm ? '' : '請剛剛按按鈕的人，') + '直接打要問的事送出（10 分鐘內），例如：\n下週三晚上有什麼活動？\n這週六誰值班？\n幫我登記 1 月 9 號週六不能上班\n\nAI 只看行程、值班、公告、科會待辦、去識別的刀表這些科部資料；要改資料會先給你確認。請不要打病人資料。');
  }
  if (op === 'newpoll') {
    CacheService.getScriptCache().put(lineWaitKey_(src), 'poll', 600);
    return nt((dm ? '' : '請剛剛按按鈕的人，') + '直接打要問的事送出（10 分鐘內），例如：\n週五聚餐誰要來？\n\n選項會是「參加／不參加／未定」。要自己訂選項，就在問題下面一行寫一個，最多 8 個。');
  }
  if (op === 'att') return { msgs: lineRsvpCards_(uid, dm) };
  if (op === 'sat') { const mo = /^\d{4}-\d{2}$/.test(arg) ? arg : lineSatMo_(); return { msgs: [lineSatCard_(mo, dm)], q: lineSatQ_(mo) }; }
  if (op === 'cal') return nt(lineAgenda_());
  if (op === 'mtg') return nt(lineMorning_());
  if (op === 'note') return nt(lineNotices_());
  if (op === 'who') return { msgs: lineWhoCards_('選你是誰：') };
  if (op === 'more') return { msgs: [lineMoreCard_()] };
  if (op === 'vd') return lineVd_(uid, dm, arg);
  if (op === 'help') return { msgs: [lineText_(LINE_HELP), lineMenuCard_()] };
  if (op === 'study' || op === 'remind') {
    const me = lineWho_(uid), on = (studyLineMap_()[uid] || {}).on;
    if (!me && !studyLineMap_()[uid]) return { msgs: lineWhoCards_('先選你是誰，選完再按一次「讀書」。') };
    if (op === 'study') return nt(studyLineCmd_(uid, '', me), [on ? lineQ_('🔕 關掉每日提醒', 'do|remind|off') : lineQ_('🔔 每日提醒', 'do|remind'), lineQ_('📋 選單', 'do|menu')]);
    if (arg === 'on' || arg === 'off') return nt(studyLineCmd_(uid, arg === 'on' ? '開' : '關', me));
    return { msgs: [lineCard_('🔔 讀書提醒' + (on ? '（現在：開）' : '（現在：關）'), '每天早上 7 點私訊今日待做，週日晚上 9 點送週報。', [[lineBtn_('開', 'do|remind|on', 'primary'), lineBtn_('關', 'do|remind|off')]])] };
  }
  if (op === 'last') return lineLastImg_(uid) || nt('找不到你剛剛傳的圖（只留 15 分鐘），請再傳一次。', [lineQ_('🖼 傳會議圖', 'do|img'), lineQ_('📋 選單', 'do|menu')]);
  if (op === 'post') {
    CacheService.getScriptCache().put(lineWaitKey_(src), 'post', 600);
    return nt((dm ? '' : '請剛剛按按鈕的人，') + '直接打公告內容送出（10 分鐘內），我會先給你確認再發布到科務入口和泌尿科科會。\n請不要寫病人資料。');
  }
  if (op === 'img') {
    CacheService.getScriptCache().put(lineWaitKey_(src), '1', 600);
    const last = !dm && CacheService.getScriptCache().get('lineimg:' + uid);
    return nt((dm ? '' : '請剛剛按按鈕的人，') + '傳會議公告或班表的照片、PDF，或貼上網址、公告文字' + (dm ? '。' : '，10 分鐘內有效，一次一則。') + '\nAI 會讀出日期放進行事曆。請不要傳有病人資料的照片。',
      (last ? [lineQ_('✅ 用剛剛那張', 'do|last')] : []).concat([{ type: 'action', action: { type: 'cameraRoll', label: '🖼 選照片' } }, { type: 'action', action: { type: 'camera', label: '📷 拍照' } }, lineQ_('📋 選單', 'do|menu')]));
  }
  return null;
}
const lineWaitKey_ = s => 'linewait:' + (s.groupId || s.roomId || '') + ':' + (s.userId || '');
/* 發公告：手機按了直接打開鍵盤，下一則文字就是公告內容（linePlain_），按確認才發布 */
const LINE_TEAL = '#0f7d86';
const LINE_ASK_ACT = { type: 'postback', label: '🤖 問 AI', data: 'do|ask', inputOption: 'openKeyboard' };
const LINE_POST_ACT = { type: 'postback', label: '📢 發公告', data: 'do|post', inputOption: 'openKeyboard' };
function lineBtn_(label, data, style) { return { type: 'button', style: style || 'secondary', height: 'sm', ...(style === 'primary' ? { color: LINE_TEAL } : {}), action: typeof data === 'string' ? { type: 'postback', label: label.slice(0, 20), data } : data }; }
function lineQ_(label, data) { return { type: 'action', action: { type: 'postback', label: label.slice(0, 20), data } }; }
/* 在最後一則訊息下面加快速按鈕（只有手機看得到，有新訊息就消失；電腦版請用選單卡片） */
function lineQuick_(msgs, q) {
  if (!msgs || !msgs.length) return msgs;
  const items = q || [lineQ_('☀️ 今天', 'do|today'), lineQ_('🌙 值班', 'do|duty'), lineQ_('👤 我的', 'do|mine'), lineQ_('📊 調查', 'do|poll'), lineQ_('🗓 行程', 'do|cal'), lineQ_('📋 選單', 'do|menu')];
  msgs[msgs.length - 1].quickReply = { items: items.slice(0, 13) };
  return msgs;
}
function lineDutyQ_(d) {
  const add = n => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  return [lineQ_('◀ ' + lineMd_(add(-1)), 'do|duty|' + add(-1)), lineQ_(lineMd_(add(1)) + ' ▶', 'do|duty|' + add(1)),
    { type: 'action', action: { type: 'datetimepicker', label: '📅 選日期', data: 'do|duty', mode: 'date', initial: d } }, lineQ_('👤 我的值班', 'do|myduty'), lineQ_('📋 選單', 'do|menu')];
}
function lineCard_(title, sub, rows) {
  return { type: 'flex', altText: title.slice(0, 300), contents: { type: 'bubble', size: 'mega', body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [
    { type: 'text', text: title, weight: 'bold', size: 'md', wrap: true }].concat(sub ? [{ type: 'text', text: sub, size: 'xs', color: '#666666', wrap: true }] : [],
    rows.map(r => ({ type: 'box', layout: 'horizontal', spacing: 'sm', contents: r }))) } } };
}
function lineMenuCard_() {
  const E = { 今天: ['☀️', '#fdf1d8'], 值班: ['🌙', '#e6e8f7'], 我的: ['👤', '#dcf0f1'], 調查: ['📊', '#e0f2e7'], 行程: ['🗓', '#eee7fa'], 晨會: ['🕣', '#fbe8dc'], 發公告: ['📢', '#fae2e5'], 傳會議圖: ['📷', '#e0eef7'], 更多: ['⋯', '#e9eef0'] };
  const tile = ([label, a]) => ({ type: 'box', layout: 'vertical', flex: 1, backgroundColor: E[label][1], cornerRadius: '12px', paddingTop: '10px', paddingBottom: '10px', alignItems: 'center', action: typeof a === 'string' ? { type: 'postback', label, data: a } : a,
    contents: [{ type: 'text', text: E[label][0], size: 'xl', align: 'center' }, { type: 'text', text: label, size: 'sm', weight: 'bold', color: '#1c343a', align: 'center', margin: 'sm' }] });
  const rows = [0, 3, 6].map(i => ({ type: 'box', layout: 'horizontal', spacing: 'sm', contents: LINE_MENU_ACTS.slice(i, i + 3).map(tile) }));
  return { type: 'flex', altText: '泌尿科小幫手選單', contents: { type: 'bubble', size: 'mega',
    hero: { type: 'image', url: LINE_SITE + 'img/line-hero.png?v=' + LINE_MENU_VER, size: 'full', aspectRatio: '1040:400', aspectMode: 'cover', action: { type: 'uri', label: '科務入口', uri: LINE_SITE + 'hub.html?openExternalBrowser=1' } },
    body: { type: 'box', layout: 'vertical', spacing: 'sm', paddingAll: '12px', contents: rows } } };
}
function lineMoreCard_() {
  const u = (label, f) => lineBtn_(label, { type: 'uri', label, uri: LINE_SITE + f + (f.indexOf('?') < 0 ? '?' : '&') + 'openExternalBrowser=1' });
  return lineCard_('全部功能', '', [[lineBtn_('✅ 活動出席', 'do|att'), lineBtn_('＋ 發調查', 'do|newpoll')], [lineBtn_('📢 看公告', 'do|note'), lineBtn_('📚 讀書', 'do|study')], [lineBtn_('🌙 我的值班', 'do|myduty'), lineBtn_('🔔 讀書提醒', 'do|remind')], [lineBtn_('🙅 週六調查', 'do|sat'), lineBtn_('📋 週六統計', 'sat|' + lineSatMo_() + '|sum')], [lineBtn_('🙋 我是誰', 'do|who'), lineBtn_('🔧 廠商備機', 'do|vd')], [lineBtn_('🤖 問 AI', LINE_ASK_ACT, 'primary'), lineBtn_('❓ 說明', 'do|help')],
    [u('科務入口', 'hub.html'), u('行事曆', 'calendar.html')], [u('排班', 'roster.html'), u('科會', 'meeting.html')], [u('刀房調度板', 'index.html')]]);
}
/* 選「我是誰」：人員名冊分組，兩欄一列。after＝選完接著登記的出席（|場次鍵|y） */
function lineWhoCards_(text, after) {
  const P = linePeopleW_(), B = [];
  [['R', '住院醫師'], ['F', 'Fellow'], ['NP', '專科護理師'], ['VS', '主治醫師']].forEach(([k, t]) => {
    const L = P.filter(p => (p.role || 'R') === k);
    for (let i = 0; i < L.length; i += 12) {
      const g = L.slice(i, i + 12), rows = [];
      for (let j = 0; j < g.length; j += 2) rows.push({ type: 'box', layout: 'horizontal', spacing: 'sm', contents: g.slice(j, j + 2).map(p => lineBtn_(p.full || p.n, 'who|' + p.id + (after || ''))) });
      B.push({ type: 'bubble', size: 'kilo', body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [{ type: 'text', text: t, weight: 'bold' }].concat(rows) } });
    }
  });
  if (!B.length) return [lineText_('人員名冊是空的，請先到科務入口建立名冊。')];
  return [lineText_(text), { type: 'flex', altText: '選你是誰', contents: { type: 'carousel', contents: B.slice(0, 12) } }];
}

// ---------- 🔧 廠商備機：開刀前幾天提醒廠商準備機器 ----------
/* 名冊存在指令碼屬性 LINE_VENDORS（**不進 repo、不放公開的資料鍵**），管理員在科務入口「🔧 廠商備機名冊」（hub.html#vendor）改：
   { days 預設提前幾天, who 誰可以在 LINE 用（名字，逗號分隔；空白＝綁定過名字的人）,
     list: [{ id, n 廠商, c 聯絡人, tel 電話, line LINE ID, kw 機器關鍵字（逗號分隔，比對刀表的術式）, d 這家提前幾天（空白＝預設）}] }
   要用哪些機器：調度板存檔時寫的 days/日期.vd（index.html 的 dayVd：機器、房間、預估時段、刀的 id）；舊存檔沒有 vd 就從術式的 (廠) 推，沒有時段。
   擬好的訊息只有日期、房間、預估時間、機器和台數，**不放病人、主治**；小幫手不會自己傳給廠商，由使用者按「分享」或長按轉傳。
   已傳記在 LINE_VDSENT（日期|廠商 id → 那天訊息的指紋），刀表改了會變回「要再傳」；調度板「廠商備機」全部打勾的也算已聯絡。 */
const LINE_VD_MAX = 14;
function lineVdCfg_() {
  let o = {};
  try { o = JSON.parse(lineProp_('LINE_VENDORS') || '{}') || {}; } catch (e) { }
  return { days: Math.min(LINE_VD_MAX, Math.max(1, +o.days || 3)), who: String(o.who || ''), list: Array.isArray(o.list) ? o.list.filter(v => v && v.id && v.n) : [] };
}
const lineVdKw_ = v => String(v.kw || '').split(/[,，、;；\n]+/).map(s => s.trim().toLowerCase()).filter(Boolean);
const lineVdLead_ = (v, C) => Math.min(LINE_VD_MAX, Math.max(1, +v.d || C.days));
const lineHM_ = m => String(Math.floor(m / 60)).padStart(2, '0') + ':' + String(Math.round(m % 60)).padStart(2, '0');
const lineVdUri_ = () => ({ type: 'uri', label: '打開廠商名冊', uri: LINE_SITE + 'hub.html?openExternalBrowser=1#vendor' });
/* null＝還沒選名字；false＝不在名單 */
function lineVdOk_(uid, C) {
  const me = lineWho_(uid);
  if (!me) return null;
  const W = String(C.who || '').split(/[,，、\s]+/).map(x => x.replace(/醫師|主任|部長/g, '')).filter(Boolean);
  return !W.length || W.some(x => lineIs_(me, x)) ? me : false;
}
/* 某天要用的廠商機器：[{ it 機器, k 術式文字, r 房間, s／e 預估開始／結束（分鐘）, eve 小夜, c 刀 id, ok 調度板已打勾 }] */
function lineVdDay_(D) {
  if (!D || !Array.isArray(D.cases)) return [];
  const chk = D.chk || {};
  const L = Array.isArray(D.vd) ? D.vd : D.cases.filter(c => c && c.room !== 'ESWL' && !(c.procs || []).some(p => /davinci|達文西/i.test(p))).map(c => {
    const P = (c.procs || []).filter(p => /[（(]廠/.test(p));
    if (!P.length) return null;
    const k = P.join('+').replace(/[（(]廠[）)]/g, '').trim(), it = k.replace(/[（(][^）)]*[）)]/g, '').trim() || k;
    return { it: it.slice(0, 30), k, r: c.room, eve: c.eve ? 1 : 0, c: c.id };
  });
  return L.filter(x => x && x.it).map(x => Object.assign({}, x, { r: String(x.r || ''), ok: !!(x.c && (chk[x.c] || {}).vd) }));
}
/* 同一種機器最多同時幾台：n 與時段 at–to；eve＝小夜用到的房間數；guess＝沒有時段但白天在不同房間（可能同時） */
function lineVdPeak_(L) {
  const T = L.filter(x => !x.eve && x.s != null && x.e != null), ev = [];
  T.forEach(x => { ev.push([+x.s, 1]); ev.push([+x.e, -1]); });
  ev.sort((a, b) => a[0] - b[0] || a[1] - b[1]);   // 同一刻先結束再開始，接著用不算同時
  let n = 0, best = 0, at = null;
  ev.forEach(([t, d]) => { n += d; if (n > best) { best = n; at = t; } });
  const to = best > 1 ? Math.min.apply(null, T.filter(x => x.s <= at && x.e > at).map(x => +x.e)) : null;
  const day = L.filter(x => !x.eve), rooms = new Set(day.map(x => x.r)).size;
  return { n: best, at, to, eve: new Set(L.filter(x => x.eve).map(x => x.r)).size, guess: day.some(x => x.s == null || x.e == null) && rooms > 1 ? rooms : 0 };
}
const lineVdSig_ = s => { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 + s.charCodeAt(i)) >>> 0; return h.toString(36); };
function lineVdSent_() {
  let o = {};
  try { o = JSON.parse(lineProp_('LINE_VDSENT') || '{}') || {}; } catch (e) { }
  const t = lineToday_();
  Object.keys(o).forEach(k => { if (k.slice(0, 10) < t) delete o[k]; });
  return o;
}
/* 一家廠商：每天一段文字＋狀態（todo 待傳／chg 刀表改了／sent 已傳／board 調度板已打勾） */
function lineVdOne_(v, byDay, sent) {
  const days = Object.keys(byDay).sort().map(d => {
    const G = {};
    byDay[d].forEach(x => (G[x.it] = G[x.it] || []).push(x));
    const lines = Object.keys(G).map(it => {
      const L = G[it].sort((a, b) => (a.eve ? 1e4 : a.s == null ? 5e3 : +a.s) - (b.eve ? 1e4 : b.s == null ? 5e3 : +b.s)), P = lineVdPeak_(L);
      const n = Math.max(1, P.n, P.eve, P.guess);
      let s = `・${it} ${n} 台：` + L.map(x => 'R' + x.r + (x.eve ? ' 小夜' : x.s != null ? ' 約 ' + lineHM_(+x.s) : '')).join('、');
      if (P.n > 1) s += `\n  ⚠️ 約 ${lineHM_(P.at)}–${lineHM_(P.to)} 同時用 ${P.n} 台，請準備 ${P.n} 台`;
      else if (P.eve > 1) s += `\n  ⚠️ 小夜 ${P.eve} 間同時用，請準備 ${P.eve} 台`;
      else if (P.guess > 1) s += `\n  ⚠️ 可能同時用到 ${P.guess} 台（還沒有預估時間），請準備 ${P.guess} 台`;
      return { s, two: n > 1 };
    });
    const txt = `${lineMd_(d)}（${lineDow_(d)}）\n` + lines.map(x => x.s).join('\n'), sig = lineVdSig_(txt), was = sent[d + '|' + v.id];
    return { d, txt, sig, two: lines.some(x => x.two), st: byDay[d].every(x => x.ok) ? 'board' : was === sig ? 'sent' : was ? 'chg' : 'todo' };
  });
  return { v, days };
}
/* 接下來幾天每家廠商要準備什麼；miss＝刀表上有 (廠) 但名冊對不到廠商的機器 */
function lineVdPlan_() {
  const C = lineVdCfg_(), far = Math.max.apply(null, [C.days].concat(C.list.map(v => lineVdLead_(v, C)))), ds = [];
  for (let i = 1; i <= far; i++) ds.push(lineToday_(i));
  const M = dataGetMany_(ds.map(d => 'days/' + d)) || {}, sent = lineVdSent_(), V = {}, miss = [];
  ds.forEach((d, i) => {
    let D = M['days/' + d];
    if (typeof D === 'string') { try { D = JSON.parse(D); } catch (e) { D = null; } }
    lineVdDay_(D).forEach(x => {
      const t = (x.it + ' ' + (x.k || '')).toLowerCase(), v = C.list.find(y => lineVdKw_(y).some(k => t.indexOf(k) >= 0));
      if (!v) { if (i < C.days) miss.push(Object.assign({ d }, x)); return; }
      if (i >= lineVdLead_(v, C)) return;
      const o = V[v.id] = V[v.id] || {};
      (o[d] = o[d] || []).push(x);
    });
  });
  return { C, miss, vs: C.list.filter(v => V[v.id]).map(v => lineVdOne_(v, V[v.id], sent)) };
}
const lineVdTodo_ = o => o.days.some(x => x.st === 'todo' || x.st === 'chg');
function lineVdMsg_(o) {
  const D = o.days.filter(x => x.st === 'todo' || x.st === 'chg'), use = D.length ? D : o.days;
  return { use, text: `${o.v.c ? o.v.c + ' ' : ''}您好，泌尿科接下來預計使用貴公司的機器，麻煩協助準備：\n\n` + use.map(x => x.txt).join('\n\n') + '\n\n時間是預估，以當天刀房進度為準。謝謝！' };
}
const LINE_VD_ST = { todo: '待傳', chg: '刀表改了，要再傳', sent: '已傳', board: '調度板已聯絡' };
function lineVd_(uid, dm, arg) {
  const nt = (t, q) => ({ msgs: [lineText_(t)], q });
  const q = [lineQ_('🔧 廠商備機', 'do|vd'), lineQ_('📋 選單', 'do|menu')];
  if (!dm) return nt('廠商備機有廠商的聯絡方式，請私訊小幫手，按「更多 › 全部功能 › 🔧 廠商備機」。');
  const C = lineVdCfg_(), me = lineVdOk_(uid, C);
  if (me === null) return { msgs: lineWhoCards_('先選你是誰，選完再按一次「廠商備機」。') };
  if (!me) return nt('廠商備機只開放給負責聯絡廠商的人（管理員在科務入口「🔧 廠商備機名冊」設定）。');
  if (!C.list.length) return { msgs: [lineCard_('🔧 廠商備機', '還沒有廠商名冊。管理員在科務入口加廠商、聯絡方式和機器關鍵字後，這裡會依刀表整理要提醒哪些廠商。', [[lineBtn_('打開廠商名冊', lineVdUri_())]])] };
  let head = '';
  if (/^ok:/.test(arg)) {
    const id = arg.slice(3), L = LockService.getScriptLock();
    L.waitLock(10000);
    try {
      const o = lineVdPlan_().vs.find(x => x.v.id === id);
      if (o) {
        const s = lineVdSent_();
        lineVdMsg_(o).use.forEach(x => { s[x.d + '|' + id] = x.sig; });
        PropertiesService.getScriptProperties().setProperty('LINE_VDSENT', JSON.stringify(s)); LINE_P = null;
        head = `✓ 記下了：已傳給 ${o.v.n}。刀表改了會再提醒你。`;
      }
    } finally { L.releaseLock(); }
    arg = '';
  }
  const P = lineVdPlan_();
  if (arg) {
    const o = P.vs.find(x => x.v.id === arg);
    if (!o) return nt('這家廠商接下來沒有要用的機器。', q);
    const m = lineVdMsg_(o), v = o.v, B = [], tel = String(v.tel || '').replace(/[^\d+#*]/g, ''), lid = String(v.line || '').trim();
    if (tel) B.push(lineBtn_('📞 打電話', { type: 'uri', label: '📞 打電話', uri: 'tel:' + tel }));
    if (/^@?[\w.\-]{2,40}$/.test(lid)) B.push(lineBtn_('💬 開 LINE', { type: 'uri', label: '💬 開 LINE', uri: 'https://line.me/R/ti/p/' + (lid[0] === '@' ? encodeURIComponent(lid) : '~' + encodeURIComponent(lid)) }));
    const share = 'https://line.me/R/share?text=' + encodeURIComponent(m.text);
    const rows = [];
    if (share.length <= 1000) rows.push([lineBtn_('📤 分享給廠商', { type: 'uri', label: '📤 分享給廠商', uri: share }, 'primary')]);
    if (B.length) rows.push(B);
    rows.push([lineBtn_('✓ 已傳', 'do|vd|ok:' + v.id), lineBtn_('◀ 全部廠商', 'do|vd')]);
    const who = [v.c, v.tel, lid ? 'LINE ' + lid : ''].filter(Boolean).join('・');
    return { msgs: [lineCard_('🔧 ' + v.n, (who ? who + '\n' : '') + o.days.map(x => `${lineMd_(x.d)} ${LINE_VD_ST[x.st]}`).join('、') + '\n\n' + (share.length <= 1000 ? '按「分享給廠商」選聊天室，或' : '') + '長按下面那則訊息轉傳。小幫手不會自己傳。傳完按「✓ 已傳」。', rows), lineText_(m.text)], q };
  }
  const rows = P.vs.slice(0, 10).map(o => [{ type: 'text', flex: 3, size: 'sm', wrap: true, text: `${lineVdTodo_(o) ? '🔴' : '✅'} ${o.v.n}${o.days.some(x => x.two) ? ' ⚠️兩台' : ''}\n` + o.days.map(x => `${lineMd_(x.d)} ${LINE_VD_ST[x.st]}`).join('、') }, Object.assign(lineBtn_('看訊息', 'do|vd|' + o.v.id), { flex: 2 })]);
  const miss = P.miss.map(x => `${lineMd_(x.d)} R${x.r} ${x.it}`).filter((x, i, a) => a.indexOf(x) === i);
  if (miss.length) rows.push([{ type: 'text', size: 'xs', color: '#b3261e', wrap: true, text: '名冊找不到廠商：' + miss.slice(0, 8).join('、') + '（到名冊加機器關鍵字）' }], [lineBtn_('打開廠商名冊', lineVdUri_())]);
  const n = P.vs.filter(lineVdTodo_).length;
  const card = lineCard_(`🔧 廠商備機（接下來 ${P.C.days} 天）`, P.vs.length ? (n ? `${n} 家還沒提醒。` : '都提醒過了。') + '⚠️兩台＝同一時段要用兩台以上。' : '接下來沒有要用廠商機器的刀。', rows);
  return { msgs: head ? [lineText_(head), card] : [card], q };
}
/* 「我的」裡提醒還沒傳的廠商（只給可以用的人，名冊空的不讀刀表） */
function lineVdMine_(uid) {
  const C = lineVdCfg_();
  if (!C.list.length || !lineVdOk_(uid, C)) return '';
  const L = lineVdPlan_().vs.filter(lineVdTodo_);
  return L.length ? '🔧 廠商備機還沒提醒\n' + L.map(o => `・${o.v.n}${o.days.some(x => x.two) ? '（⚠️ 同時兩台）' : ''}`).join('\n') : '';
}
/* 管理員（hub.html#vendor）：讀／存名冊，順便回傳接下來幾天的整理結果給頁面預覽 */
function lineVdAdmin_(x) {
  if (x) {
    const s = (v, n) => String(v == null ? '' : v).trim().slice(0, n), C = lineVdCfg_();
    const list = (Array.isArray(x.list) ? x.list : []).slice(0, 40).map(v => ({ id: /^[\w-]{1,20}$/.test(String(v.id || '')) ? v.id : 'v' + Utilities.getUuid().replace(/-/g, '').slice(0, 8),
      n: s(v.n, 40), c: s(v.c, 30), tel: s(v.tel, 30).replace(/[^\d+#*\-\s()]/g, ''), line: s(v.line, 40).replace(/[^\w.@\-]/g, ''), kw: s(v.kw, 150), d: Math.min(LINE_VD_MAX, Math.max(0, parseInt(v.d, 10) || 0)) || '' })).filter(v => v.n);
    const j = JSON.stringify({ days: Math.min(LINE_VD_MAX, Math.max(1, parseInt(x.days, 10) || C.days)), who: s(x.who, 200), list });
    if (j.length > 8500) throw new Error('名冊太長了，請刪掉一些廠商或縮短關鍵字');
    PropertiesService.getScriptProperties().setProperty('LINE_VENDORS', j); LINE_P = null;
  }
  const P = lineVdPlan_();
  return { cfg: P.C, up: P.vs.map(o => ({ id: o.v.id, n: o.v.n, days: o.days.map(d => ({ d: d.d, st: d.st, two: d.two, txt: d.txt })) })), miss: P.miss.map(m => ({ d: m.d, it: m.it, r: m.r })) };
}

// ---------- 今天、我的、公告列表 ----------
/* 只放台數、值班、活動與公告，不放刀的內容（病人資料） */
function lineTodayText_() {
  lineWarm_(['days/' + lineToday_(), 'common/people', 'config/main', 'meeting/cal', 'calendar/events', 'meeting/plan', 'line/notices', 'roster/' + lineToday_().slice(0, 7)]);
  const d = lineToday_(), t = lineToday_(1), D = lineJson_('days/' + d) || {}, cs = (D.cases || []).filter(x => x && !x.eve), out = [`☀️ 今天 ${lineMd_(d)}（${lineDow_(d)}）`];
  if (cs.length) { const rooms = {}; cs.forEach(x => { if (x.room && x.room !== 'ESWL') rooms[x.room] = 1; }); out.push(`🔪 刀房 ${cs.length} 台${Object.keys(rooms).length ? '（' + Object.keys(rooms).length + ' 間房）' : ''}`); }
  out.push(lineDuty_(d));
  const L = lineEvents_(d, t), sh = (h, day) => { const x = L.filter(e => e.d === day); if (x.length) out.push(h + '\n' + x.map(e => '・' + (e.t ? e.t + ' ' : '') + e.title + (e.place ? '＠' + e.place : '')).join('\n')); };
  sh('📌 今天的活動', d); sh('📌 明天的活動', t);
  const N = (((lineJson_('line/notices') || {}).items) || []).filter(x => x && x.text && Date.now() - x.t < 3 * 864e5).slice(0, 3);
  if (N.length) out.push('📢 最近公告\n' + N.map(x => '・' + String(x.text).replace(/\s+/g, ' ').slice(0, 60)).join('\n'));
  return out.join('\n\n');
}
function lineNotices_() {
  const L = (((lineJson_('line/notices') || {}).items) || []).filter(x => x && x.text && Date.now() - x.t < 30 * 864e5).slice(0, 5);
  return L.length ? '📢 最近 30 天的公告\n\n' + L.map(x => `${lineMd_(Utilities.formatDate(new Date(x.t), 'Asia/Taipei', 'yyyy-MM-dd'))}${x.by ? ' ' + x.by : ''}\n${String(x.text).slice(0, 400)}`).join('\n\n') : '最近 30 天沒有公告。';
}
/* 我的：接下來的值班、要報告的、科會待辦、還沒回覆的活動 */
function lineMine_(uid, me0) {   // me0：科務入口「問 AI」直接給名冊上的人
  lineWarm_(['common/people', 'config/main', 'meeting/cal', 'calendar/events', 'meeting/plan', 'roster/rep', 'line/polls'].concat(lineMonths_()));
  const me = me0 || lineWho_(uid);
  if (!me) return { msgs: lineWhoCards_('先選你是誰，之後就記住了。') };
  const a = lineToday_(), z = lineToday_(60), M = lineJson_('meeting/plan') || {}, has = s => String(s || '').split(/[、,，\/／&]/).some(x => lineIs_(me, x.replace(/醫師|主任|部長/g, '').trim())), out = [`👤 ${me.full || me.n}`];
  const duty = lineMyDutyList_(me);
  out.push('🌙 接下來的值班\n' + (duty.length ? duty.slice(0, 6).join('\n') + (duty.length > 6 ? `\n（還有 ${duty.length - 6} 天，按「我的值班」看全部）` : '') : '還沒有排到'));
  const R = [], add = (d, t) => { if (d >= a && d <= z && !R.some(x => x.d === d && x.t === t)) R.push({ d, t }); };
  (M.items || []).filter(x => x && !x.del && x.d && has(x.who)).forEach(x => add(x.d, x.title));
  const C = lineJson_('calendar/events') || {};
  (M.events || []).concat(C.events || []).filter(e => e && !e.del && e.date && e.pre && has(e.preWho)).forEach(e => { add(linePreDay_(e.date), '預報：' + e.title); add(e.date, e.title); });
  let mc = {};
  try { mc = lineCal_(); } catch (e) { }
  (mc.items || []).filter(x => x && x.d && has(x.who) && !/科務會議|新知介紹|Combined|多專科/i.test(x.title)).forEach(x => add(x.d, x.title));
  // 排班網站「🎤 報告」公告過的；行事曆同一天已經有同一場就不重複
  ((lineJson_('roster/rep') || {}).list || []).filter(x => (x.who || []).indexOf(me.id) >= 0).forEach(x => { let re = null; try { re = x.kw ? new RegExp(x.kw, 'i') : null; } catch (e) { } if (!R.some(y => y.d === x.d && ((re && re.test(y.t)) || y.t.indexOf(x.t) >= 0))) add(x.d, x.t); });
  R.sort((x, y) => (x.d < y.d ? -1 : 1));
  if (R.length) out.push('🎤 要報告的\n' + R.slice(0, 6).map(x => `${lineMd_(x.d)}（${lineDow_(x.d)}）${x.t}`).join('\n'));
  const T = (M.todos || []).filter(x => x && !x.del && x.title && x.st !== 'done' && has(x.who)).sort((x, y) => ((x.due || '9') < (y.due || '9') ? -1 : 1));
  if (T.length) out.push('📝 科會待辦\n' + T.slice(0, 6).map(x => `・${x.title}${x.due ? `（${lineMd_(x.due)}${x.due < a ? ' 已過期' : ''}）` : ''}`).join('\n'));
  const W = lineRsvpEvents_().filter(x => !x.att[me.id]);
  if (W.length) out.push('✅ 還沒回覆的活動\n' + W.map(x => `・${lineMd_(x.e.date)} ${x.e.title}`).join('\n'));
  const PW = linePollOpen_().filter(x => (x.a || {})[me.id] === undefined);
  if (PW.length) out.push('📊 還沒回答的調查\n' + PW.map(x => '・' + x.q).join('\n'));
  let vd = '';
  try { vd = lineVdMine_(uid); } catch (e) { }
  if (vd) out.push(vd);
  return { msgs: [lineText_(out.join('\n\n'))], q: (vd ? [lineQ_('🔧 廠商備機', 'do|vd')] : []).concat(PW.length ? [lineQ_('📊 回答調查', 'do|poll')] : []).concat(W.length ? [lineQ_('✅ 回覆出席', 'do|att')] : []).concat([lineQ_('🌙 我的值班', 'do|myduty'), lineQ_('🙋 換人', 'do|who'), lineQ_('☀️ 今天', 'do|today'), lineQ_('📋 選單', 'do|menu')]) };
}
/* 預報日：會議前 14–20 天的那個週二（同 meeting.html 的 preMtg） */
function linePreDay_(d) { let t = Date.parse(d + 'T00:00:00Z') - 14 * 864e5; while (new Date(t).getUTCDay() !== 2) t -= 864e5; return new Date(t).toISOString().slice(0, 10); }

// ---------- 值班、行程、晨會 ----------
// 住院醫師排班（roster.html）已公告的那天：{or:[id], icu:{單位:id}, er:id}；沒公告回 null（改用調度板 config/main 的 duty）
function lineRosterDay_(d, cache) {
  const mo = d.slice(0, 7);
  if (!(mo in cache)) cache[mo] = lineJson_('roster/' + mo);
  const r = cache[mo];
  if (!r || !r.pub || !r.out) return null;
  return r.out[+d.slice(8)] || r.out[d.slice(8)] || {};
}
function lineDuty_(d) {
  lineWarm_(['common/people', 'config/main', 'meeting/cal', 'roster/' + d.slice(0, 7)]);
  const P = linePeople_(), cfg = ((lineJson_('config/main') || {}).cfg) || {}, nm = id => { const p = P.find(x => x.id === id) || (cfg.res || []).find(x => x.id === id); return p ? (p.full || p.n) : id; };
  const L = (cfg.duty || {})[d] || [], R = { sec: '二線', icu: 'ICU', w1: '一線', tot: '總值', '': '值班' }, out = [], rd = lineRosterDay_(d, {});
  if (rd) {
    if ((rd.or || []).length) out.push('刀 ' + rd.or.map(nm).join('、'));
    const ic = Object.keys(rd.icu || {}).map(u => nm(rd.icu[u]) + '（' + u + '）');
    if (ic.length) out.push('ICU ' + ic.join('、'));
    if (rd.er) out.push('急診 ' + nm(rd.er));
  }
  Object.keys(R).forEach(k => { if (rd && k !== 'w1' && k !== 'tot') return; const n = L.filter(x => (String(x).split(':')[1] || '') === k).map(x => nm(String(x).split(':')[0])); if (n.length) out.push(R[k] + ' ' + n.join('、')); });
  let mc = {};
  try { mc = lineCal_(); } catch (e) { }
  const D = ((mc.duty || {})[d.slice(0, 7)]) || {}, dd = d.slice(8), er = (D.er || {})[dd], wd = (D.ward || {})[dd];   // 碎石值班有讀，但不顯示
  const lab = a => a.filter(x => x[1]).map(x => x[0] + ' ' + x[1]).join('、');
  const lines = [`🌙 ${lineMd_(d)}（${lineDow_(d)}）值班`];
  if (out.length) lines.push('病房（本科）：' + out.join('　'));
  else if (wd) lines.push('病房：' + lab([['GU 一線', wd.w1], ['二線', wd.sec], ['總值', wd.tot]]));
  if (er) lines.push('泌尿科急診：' + lab([['一線', er.er1], ['二線', er.er2], ['主治', er.vs], ['總值', er.tot]]));
  const lv = (mc.leaves || []).filter(l => l.from <= d && l.to >= d).map(l => { const s = (l.subs || []).filter(x => x.from <= d && x.to >= d).map(x => x.name); return l.name + (l.reason ? '（' + l.reason + '）' : '') + (s.length ? '→代理 ' + s.join('、') : ''); });
  (cfg.vsLeaves || []).filter(l => l.from <= d && (l.to || l.from) >= d).forEach(l => lv.push(l.s + ' 主治休假' + (l.sub ? '→代理 ' + l.sub : '')));
  (cfg.leaves || []).filter(l => l.from <= d && (l.to || l.from) >= d).forEach(l => { const n = nm(l.r); if (!lv.some(x => x.indexOf(n) === 0)) lv.push(n + ' ' + (l.type || '休假')); });
  if (lv.length) lines.push('休假：' + lv.join('；'));
  if (lines.length === 1) lines.push('還沒有班表（把班表傳給我並打 #會議，或在科務入口上傳）。');
  return lines.join('\n');
}
function lineMyDuty_(uid) {
  const me = lineWho_(uid);
  if (!me) return '請先按「我是誰」選自己。';
  const out = lineMyDutyList_(me);
  return out.length ? `📅 ${me.full || me.n} 接下來的值班\n` + out.join('\n') : `${me.full || me.n}：接下來兩個月還沒有排到值班（或班表還沒上傳）。`;
}
function lineMyDutyList_(me) {
  lineWarm_(['config/main', 'meeting/cal'].concat(lineMonths_()));
  const cfg = ((lineJson_('config/main') || {}).cfg) || {}, out = [];
  let mc = {};
  try { mc = lineCal_(); } catch (e) { }
  const is = x => !!x && (x === me.full || x === me.n || (me.full && lineNear1_(x, me.full))), rc = {};
  for (let i = 0; i < 62; i++) {   // 今天起約兩個月
    const d = lineToday_(i);
    const tags = [];
    const rd = lineRosterDay_(d, rc);
    if (rd) {
      if ((rd.or || []).indexOf(me.id) >= 0) tags.push('值（刀）');
      Object.keys(rd.icu || {}).forEach(u => { if (rd.icu[u] === me.id) tags.push('ICU ' + u); });
      if (rd.er === me.id) tags.push('急診');
    }
    ((cfg.duty || {})[d] || []).forEach(x => { const [id, ro] = String(x).split(':'); if (id === me.id && (!rd || ro === 'w1' || ro === 'tot')) tags.push({ sec: '二線', icu: 'ICU', w1: '一線', tot: '總值' }[ro] || '值班'); });
    const D = ((mc.duty || {})[d.slice(0, 7)]) || {}, dd = d.slice(8), er = (D.er || {})[dd] || {};
    if (is(er.er1)) tags.push('急診一線'); if (is(er.er2)) tags.push('急診二線'); if (is(er.vs)) tags.push('急診主治');
    if (tags.length) out.push(`${lineMd_(d)}（${lineDow_(d)}）${[...new Set(tags)].join('、')}`);
  }
  return out;
}
/* a～b 的活動：行事曆＋科會網站＋AI 讀到的學會（不含科內例行與投稿截止） */
function lineEvents_(a, b) {
  lineWarm_(['calendar/events', 'meeting/plan', 'meeting/cal']);
  const C = lineJson_('calendar/events') || {}, M = lineJson_('meeting/plan') || {}, L = [];
  (C.events || []).filter(e => e && !e.del && e.date >= a && e.date <= b).forEach(e => L.push({ d: e.date, t: e.time || '', title: e.title, place: e.place || '' }));
  (M.events || []).filter(e => e && !e.del && e.date >= a && e.date <= b && !L.some(x => x.d === e.date && x.title === e.title)).forEach(e => L.push({ d: e.date, t: e.time || '', title: e.title, place: e.place || '' }));
  let mc = {};
  try { mc = lineCal_(); } catch (e) { }
  (mc.items || []).filter(x => x.d >= a && x.d <= b && x.kind !== '科內會議' && x.kind !== '投稿截止' && !L.some(y => y.d === x.d && y.title === x.title)).forEach(x => L.push({ d: x.d, t: x.t || '', title: x.title, place: x.place || '' }));
  return L.sort((x, y) => (x.d + x.t < y.d + y.t ? -1 : 1));
}
function lineAgenda_() {
  const L = lineEvents_(lineToday_(), lineToday_(14));
  return L.length ? '🗓 接下來兩週\n' + L.slice(0, 20).map(x => `${lineMd_(x.d)}（${lineDow_(x.d)}）${x.t ? x.t + ' ' : ''}${x.title}${x.place ? '＠' + x.place : ''}`).join('\n') : '接下來兩週沒有登記的活動。';
}
function lineMorning_() {
  let d = lineToday_();
  for (let i = 0; i < 8 && lineDow_(d) !== '二'; i++) d = lineToday_(i + 1);
  let W = {};
  try { W = lineJson_('meeting/drive') || {}; } catch (e) { }
  const w = (W.weeks || []).find(x => x.d === d), M = lineJson_('meeting/plan') || {};
  const its = ((w && w.outline) || []).concat((M.items || []).filter(x => x && !x.del && x.d === d).map(x => x.title + (x.who ? ' - ' + x.who : '')));
  return `🕣 ${lineMd_(d)}（二）晨會` + (its.length ? '\n' + its.slice(0, 15).map((t, i) => `${i + 1}. ${t}`).join('\n') : '\n還沒有議程（簡報還沒上傳）。');
}

// ---------- 公告 ----------
/* line/notices {ts, items:[{id,t,text,by}]}：科務入口首頁與晨會網站顯示最近 30 天；最多留 50 則 */
function lineNotice_(text, uid, byName) {   // byName：科務入口「問 AI」發的（沒有 LINE 帳號）
  text = String(text || '').trim();
  if (text.length < 2) return '公告內容是空的。用法：#公告 12/5 晚上科內聚餐，請回覆是否參加';
  if (/\b\d{7,8}\b/.test(text)) return '公告裡好像有病歷號（7–8 位數字），為了隱私沒有同步。請拿掉後再傳一次。';
  const me = uid ? lineWho_(uid) : null, by = byName || (me ? (me.full || me.n) : uid ? lineName_(uid) : '');
  const L = LockService.getScriptLock(); L.waitLock(15000);
  try {
    const N = lineFresh_('line/notices') || { items: [] }; N.items = N.items || [];
    N.items.unshift({ id: 'n' + Date.now().toString(36), t: Date.now(), text: text.slice(0, 1000), by: by || '' });
    N.items = N.items.slice(0, 50); N.ts = Date.now();
    dataSet_('line/notices', JSON.stringify(N));
  } finally { L.releaseLock(); }
  return '✓ 已同步到科務入口與泌尿科科會的公告。';
}
function lineName_(uid) {
  try { const r = UrlFetchApp.fetch(LINE_API + 'profile/' + uid, { headers: { Authorization: 'Bearer ' + lineTok_() }, muteHttpExceptions: true }); return r.getResponseCode() < 300 ? JSON.parse(r.getContentText()).displayName || '' : ''; } catch (e) { return ''; }
}

// ---------- 會議圖片／PDF／網址 → 行事曆 ----------
function lineDoc_(ev, id, name) {
  if (!aiKey_()) return lineReply_(ev, [lineText_('Apps Script 還沒設定 AI 金鑰（GEMINI_KEY），暫時不能辨識。')]);
  let msg;
  lineLoad_(ev);
  try {
    const r = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/message/' + id + '/content', { headers: { Authorization: 'Bearer ' + lineTok_() }, muteHttpExceptions: true });
    if (r.getResponseCode() >= 300) throw new Error('下載不到檔案（' + r.getResponseCode() + '），可能已過期，請重傳');
    const bl = r.getBlob(), mt = String(bl.getContentType() || 'image/jpeg').split(';')[0], bytes = bl.getBytes();
    if (bytes.length > 20 * 1024 * 1024) throw new Error('檔案太大（上限 20 MB）');
    const b64 = Utilities.base64Encode(bytes);
    const doc = /pdf/i.test(mt) ? { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: b64 } } : { type: 'image', source: { type: 'base64', media_type: mt, data: b64 } };
    const fname = name || ('LINE-' + lineToday_() + (/pdf/i.test(mt) ? '.pdf' : '.jpg'));
    const got = calDocRun_(doc, fname, {});
    msg = lineSave_('l:' + id, 'LINE：' + fname, got, () => attSave_(bytes, mt, fname));
  } catch (e) { msg = '辨識失敗：' + String(e.message || e).slice(0, 120); }
  lineReply_(ev, lineQuick_([lineText_(msg)], [lineQ_('🗓 看行程', 'do|cal'), lineQ_('🖼 再傳一張', 'do|img'), lineQ_('📋 選單', 'do|menu')]));
}
function lineTextCal_(ev, text) {
  let msg;
  lineLoad_(ev);
  try { const v = meetingText_({ text }, true); msg = v.n ? lineResult_(v.n, 0, '', 0, '公告') + '\n' + v.items.slice(0, 8).map(x => `・${x.d.slice(5).replace('-', '/')} ${x.title}${x.who ? '（' + x.who + '）' : ''}`).join('\n') : (v.replaced || []).length ? '✓ 已更新行事曆' : '這段文字沒有讀到會議或日期。';
    if ((v.replaced || []).length) msg += '\n取代舊的 ' + v.replaced.length + ' 筆：\n' + v.replaced.slice(0, 8).map(x => `・${x.d.slice(5).replace('-', '/')} ${x.title}${x.who ? '（' + x.who + '）' : ''}`).join('\n'); } catch (e) { msg = '辨識失敗：' + String(e.message || e).slice(0, 120); }
  lineReply_(ev, lineQuick_([lineText_(msg)], [lineQ_('🗓 看行程', 'do|cal'), lineQ_('🖼 再傳一張', 'do|img'), lineQ_('📋 選單', 'do|menu')]));
}
function lineUrl_(ev, url) {
  let msg;
  lineLoad_(ev);
  try { const v = meetingUrl_({ url }, true); msg = lineResult_(v.n, 0, '', v.lv, url.replace(/^https?:\/\//, '').slice(0, 40)); } catch (e) { msg = '讀不到這個網址：' + String(e.message || e).slice(0, 120); }
  lineReply_(ev, lineQuick_([lineText_(msg)], [lineQ_('🗓 看行程', 'do|cal'), lineQ_('🖼 再傳一張', 'do|img'), lineQ_('📋 選單', 'do|menu')]));
}
/* 存進 meeting_cal（跟網站上傳同一套）；什麼都沒讀到就不存。有會議、不是班表才存附件 */
function lineSave_(k, src, got, saveFile) {
  const n = got.items.length, dutyN = got.duty ? dutyMax_(got.duty) : 0, lv = (got.leaves || []).length;
  if (!n && !dutyN && !lv) return '沒有讀到會議、班表或休假，什麼都沒存。（照片要拍正、整張入鏡）';
  let file = null;
  if (n && !got.duty && !lv) { try { file = saveFile(); } catch (e) { console.log('附件', e); } }
  calWrite_(k, { src, v: 2, file, ...got });
  return lineResult_(n, dutyN, got.duty ? got.duty.year + '/' + got.duty.month : '', lv, '');
}
function lineResult_(n, dutyN, mo, lv, label) {
  const p = [];
  if (dutyN) p.push(`值班 ${dutyN} 天（${mo}）`);
  if (lv) p.push(`休假代理 ${lv} 筆`);
  if (n) p.push(`會議 ${n} 場`);
  return p.length ? `✓ ${label ? label + '：' : ''}${p.join('、')}，已更新科務入口與行事曆。讀錯的話到科務入口「已上傳／讀到的檔案」刪除。` : '沒有讀到會議、班表或休假。';
}

// ---------- 傳送 ----------
function lineText_(t) { return { type: 'text', text: String(t).slice(0, 4900) }; }
/* 先用回覆（免費）；回覆失敗（例如辨識太久、reply token 過期）且 LINE_PUSH=1 才改用推播 */
function lineReply_(ev, msgs) {
  if (!msgs || !msgs.length) return;
  let tk = lineTok_();
  if (!tk) { lineNote_('reply', 401); return; }
  const send = (path, body) => UrlFetchApp.fetch(LINE_API + path, { method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true, payload: JSON.stringify(body) });
  const re = () => send('message/reply', { replyToken: ev.replyToken, messages: msgs.slice(0, 5) });
  let r = ev.replyToken ? re() : null;
  if (r && r.getResponseCode() === 401 && lineTokBad_()) { tk = lineTok_(); if (tk) r = re(); }   // 金鑰被換掉：重換一次再送
  if (r) lineNote_('reply', r.getResponseCode(), LINE_T0 ? Date.now() - LINE_T0 : 0);
  if ((!r || r.getResponseCode() >= 300) && lineProp_('LINE_PUSH') === '1') {
    const s = ev.source || {}, to = s.groupId || s.roomId || s.userId;
    if (to) send('message/push', { to, messages: msgs.slice(0, 5) });
  }
}
/* 私訊時顯示「輸入中」動畫（免費，群組不支援），AI 辨識要 10～60 秒 */
function lineLoad_(ev) {
  const s = ev.source || {};
  if (s.type !== 'user' || !s.userId) return;
  try { lineCall_(lineTok_(), 'post', 'chat/loading/start', { chatId: s.userId, loadingSeconds: 60 }); } catch (e) { }
}
function lineRemember_(gid) {
  const G = (lineProp_('LINE_GROUPS') || '').split(',').filter(Boolean);
  if (G.indexOf(gid) < 0) { G.push(gid); PropertiesService.getScriptProperties().setProperty('LINE_GROUPS', G.slice(-5).join(',')); LINE_P = null; }
}


// ---------- 金鑰與管理員設定（科務入口 hub.html#line）----------
/* 目前可用的 access token：有長期的 LINE_TOKEN 就用它；不然用 Channel ID＋secret 換 30 天的，記在指令碼屬性 LINE_TK 用 25 天
   （以前每 13 分鐘換一次，平常隔很久才按，幾乎每次都多等）。30 天的換不到就退回 15 分鐘的 */
function lineTok_() {
  const t = lineProp_('LINE_TOKEN');
  if (t) return t;
  const id = lineProp_('LINE_CID'), sec = lineProp_('LINE_SECRET');
  if (!id || !sec) return '';
  try { const x = JSON.parse(lineProp_('LINE_TK') || 'null'); if (x && x.k && x.id === id && Date.now() - x.t < 25 * 864e5) return x.k; } catch (e) { }
  const C = CacheService.getScriptCache(), c = C.get('linetok');
  if (c) return c;
  try {
    const r = UrlFetchApp.fetch('https://api.line.me/v2/oauth/accessToken', { method: 'post', muteHttpExceptions: true, payload: { grant_type: 'client_credentials', client_id: id, client_secret: sec } });
    const k = r.getResponseCode() < 300 ? JSON.parse(r.getContentText()).access_token || '' : '';
    if (k) { PropertiesService.getScriptProperties().setProperty('LINE_TK', JSON.stringify({ k, id, t: Date.now() })); LINE_P = null; return k; }
  } catch (e) { }
  try { const k = lineIssue_(id, sec); C.put('linetok', k, 780); return k; } catch (e) { console.log('LINE 金鑰', String(e.message || e)); return ''; }
}
/* LINE 說金鑰無效：丟掉換來的金鑰，回傳有沒有得重換（自己貼的 LINE_TOKEN 不動） */
function lineTokBad_() {
  if (lineProp_('LINE_TOKEN') || !lineProp_('LINE_CID')) return false;
  PropertiesService.getScriptProperties().deleteProperty('LINE_TK'); CacheService.getScriptCache().remove('linetok'); LINE_P = null;
  return true;
}
function lineIssue_(id, sec) {
  const r = UrlFetchApp.fetch('https://api.line.me/oauth2/v3/token', { method: 'post', muteHttpExceptions: true, payload: { grant_type: 'client_credentials', client_id: id, client_secret: sec } });
  let k = '';
  if (r.getResponseCode() < 300) try { k = JSON.parse(r.getContentText()).access_token || ''; } catch (e) { }
  if (!k) throw new Error(r.getResponseCode() >= 500 ? 'LINE 暫時沒有回應，請過幾分鐘再試一次' : 'LINE 不接受這組 Channel ID 和 Channel secret，請重新複製一次');
  return k;
}
/* 最近一次：msg 收到訊息、ping LINE 的連線測試、reply 回覆結果。只記時間和代碼，不記內容 */
function lineNote_(k, v, ms) { try { CacheService.getScriptCache().put('linelast:' + k, JSON.stringify({ t: Date.now(), v, ms }), 21600); } catch (e) { } }
function lineLast_(k) { try { return JSON.parse(CacheService.getScriptCache().get('linelast:' + k) || 'null'); } catch (e) { return null; } }
function lineCall_(tk, method, path, body) {
  const o = { method, headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true };
  if (body) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); }
  const r = UrlFetchApp.fetch(LINE_API + path, o);
  let j = {};
  try { j = JSON.parse(r.getContentText()) || {}; } catch (e) { }
  return { code: r.getResponseCode(), j };
}
/* 給科務入口「LINE 小幫手」頁：只有名稱和加好友用的 ID（本來就公開），不用登入。第一次問 LINE，之後記在指令碼屬性 */
function linePub_() {
  if (!lineProp_('LINE_HOOK') || !(lineProp_('LINE_TOKEN') || lineProp_('LINE_CID'))) return { on: false };
  let bid = lineProp_('LINE_BID'), name = lineProp_('LINE_NAME');
  const C = CacheService.getScriptCache();
  if (!bid && !C.get('linepubtry')) {
    C.put('linepubtry', '1', 600);   // 問不到就 10 分鐘後再問，不讓外面的人一直觸發
    const tk = lineTok_(), me = tk ? lineCall_(tk, 'get', 'info') : { code: 401, j: {} };
    if (me.code < 300 && me.j.basicId) { bid = me.j.basicId; name = me.j.displayName || ''; const P = PropertiesService.getScriptProperties(); P.setProperty('LINE_BID', bid); P.setProperty('LINE_NAME', name); }
  }
  return bid ? { on: true, bid, name } : { on: false };
}
/* doPost 的 line.*：一定要登入而且是管理員。回傳只有狀態，金鑰和秘密字串都不回傳 */
function lineAdmin_(b) {
  if (!authOn() || !admin_(sessEmail_(b.sess))) throw new Error('admin');
  const op = String(b.action || '').slice(5);
  if (op === 'save') return lineSetup_(b);
  if (op === 'off') {
    const P = PropertiesService.getScriptProperties();
    ['LINE_TOKEN', 'LINE_CID', 'LINE_SECRET', 'LINE_HOOK', 'LINE_TK'].forEach(k => P.deleteProperty(k));
    ['LINE_MENU_V', 'LINE_MENU_ID', 'LINE_BID', 'LINE_NAME'].forEach(k => P.deleteProperty(k)); CacheService.getScriptCache().remove('linepubtry');
    CacheService.getScriptCache().remove('linetok');
    return lineState_(false);
  }
  if (op === 'vd' || op === 'vdsave') return lineVdAdmin_(op === 'vdsave' ? b.vd || {} : null);
  return lineState_(op === 'test');
}
/* 先確認金鑰能用，才存起來並把 Webhook 網址填進 LINE。每存一次就換一組 LINE_HOOK（舊網址失效） */
function lineSetup_(b) {
  const tk = String(b.token || '').trim(), id = String(b.id || '').trim(), sec = String(b.secret || '').trim();
  if (!tk && !/^\d{6,15}$/.test(id)) throw new Error('Channel ID 應該是一串數字，請重新複製');
  if (!tk && !/^[0-9a-f]{32}$/i.test(sec)) throw new Error('Channel secret 應該是 32 個英數字，請重新複製');
  if (tk && !/^[\w+\/=.-]{60,1000}$/.test(tk)) throw new Error('Channel access token 看起來不完整，請重新複製');
  const url = String(ScriptApp.getService().getUrl() || '');
  if (!/\/exec$/.test(url)) throw new Error('找不到正式的 Apps Script 網址，請從科務入口操作');
  const L = LockService.getScriptLock(); L.waitLock(15000);
  try {
    const use = tk || lineIssue_(id, sec), me = lineCall_(use, 'get', 'info');
    if (me.code >= 300) throw new Error(me.code >= 500 ? 'LINE 暫時沒有回應，請過幾分鐘再試一次' : 'LINE 不接受這組金鑰，請重新複製一次');
    const P = PropertiesService.getScriptProperties(), old = lineProp_('LINE_HOOK'), hook = (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '');
    P.setProperty('LINE_HOOK', hook);
    const w = lineCall_(use, 'put', 'channel/webhook/endpoint', { endpoint: url + '?line=' + hook });
    if (w.code >= 300) {
      if (old) P.setProperty('LINE_HOOK', old); else P.deleteProperty('LINE_HOOK');
      throw new Error('金鑰正確，但 Webhook 網址填不進去（LINE 回 ' + w.code + '），請過幾分鐘再按一次');
    }
    if (tk) { P.setProperty('LINE_TOKEN', tk); P.deleteProperty('LINE_CID'); P.deleteProperty('LINE_SECRET'); }
    else { P.setProperty('LINE_CID', id); P.setProperty('LINE_SECRET', sec); P.deleteProperty('LINE_TOKEN'); }
    P.deleteProperty('LINE_TK'); P.deleteProperty('LINE_BID'); P.deleteProperty('LINE_NAME'); CacheService.getScriptCache().remove('linepubtry');
    P.deleteProperty('LINE_MENU_V');   // 可能換了一個機器人：底部選單重裝一次
    CacheService.getScriptCache().remove('linetok'); CacheService.getScriptCache().remove('linemenutry');
  } finally { L.releaseLock(); }
  return lineState_(true);
}
function lineState_(test) {
  const n = s => String(s || '').split(',').filter(Boolean).length;
  const o = { set: !!(lineProp_('LINE_TOKEN') || (lineProp_('LINE_CID') && lineProp_('LINE_SECRET'))), hook: !!lineProp_('LINE_HOOK'), push: lineProp_('LINE_PUSH') === '1',
    users: Object.keys(lineUsers_()).length, groups: n(lineProp_('LINE_GROUPS')), msg: lineLast_('msg'), reply: lineLast_('reply') };
  if (!o.set) return o;
  const tk = lineTok_(), me = tk ? lineCall_(tk, 'get', 'info') : { code: 401, j: {} };
  if (me.code >= 300) { o.bad = me.code; return o; }
  o.name = me.j.displayName || ''; o.bid = me.j.basicId || '';
  const w = lineCall_(tk, 'get', 'channel/webhook/endpoint');
  o.url = w.code < 300 && !!o.hook && String(w.j.endpoint || '').slice(-(6 + lineProp_('LINE_HOOK').length)) === '?line=' + lineProp_('LINE_HOOK');
  o.active = w.code < 300 && w.j.active === true;
  if (test) { CacheService.getScriptCache().remove('linemenutry'); lineMenuAuto_(); }   // 「重新檢查」順便裝底部選單
  o.menu = lineProp_('LINE_MENU_V') === LINE_MENU_VER; if (!o.menu) o.menuWhy = String((lineLast_('menu') || {}).v || '');
  if (test && o.url) {
    const t0 = Date.now(), t = lineCall_(tk, 'post', 'channel/webhook/test', {}), p = lineLast_('ping');
    o.test = { ok: t.j.success === true || !!(p && p.t >= t0), code: t.j.statusCode || 0, why: String(t.j.reason || '').slice(0, 40) };   // 有收到測試就算通，即使 LINE 說轉址
  }
  return o;
}

// ---------- 底部選單（圖文選單，只在私訊出現；群組用「選單」卡片）----------
/* 兩頁，圖片 img/line-menu.png、img/line-menu2.png（2500×1686，上面橫幅＋3×3），用 node img/make-line-menu.js 產生。
   換頁（richmenuswitch）和開網站（uri）在手機上直接完成，不用等伺服器。改圖或改按鈕要把 LINE_MENU_VER 加一，機器人收到下一則訊息時自動換上 */
const LINE_MENU_VER = '5';
const lineUri_ = (label, f) => ({ type: 'uri', label, uri: LINE_SITE + f + (f.indexOf('?') < 0 ? '?' : '&') + 'openExternalBrowser=1' });
const lineSwitch_ = (label, to) => ({ type: 'richmenuswitch', label, richMenuAliasId: to, data: 'do|sw' });
const LINE_MENU_ACTS = [['今天', 'do|today'], ['值班', 'do|duty'], ['我的', 'do|mine'], ['調查', 'do|poll'], ['行程', 'do|cal'], ['晨會', 'do|mtg'], ['發公告', LINE_POST_ACT], ['傳會議圖', 'do|img'], ['更多', 'do|more']];
const LINE_MENU_PAGES = [
  { alias: 'uro-main', img: 'line-menu.png', top: lineUri_('科務入口', 'hub.html'), acts: LINE_MENU_ACTS.slice(0, 8).concat([['更多', lineSwitch_('更多', 'uro-more')]]) },
  { alias: 'uro-more', img: 'line-menu2.png', top: lineSwitch_('回主選單', 'uro-main'), acts: [['看公告', 'do|note'], ['我的值班', 'do|myduty'], ['讀書', 'do|study'],
    ['行事曆', lineUri_('行事曆', 'calendar.html')], ['排班', lineUri_('排班', 'roster.html')], ['科會', lineUri_('科會', 'meeting.html')],
    ['刀房調度板', lineUri_('刀房調度板', 'index.html')], ['週六調查', 'do|sat'], ['全部功能', 'do|more']] }];
/* displayText：私訊時按了馬上在對話裡出現按了什麼，等回覆時不會以為沒反應 */
function lineMenuBody_(pg) {
  const X = [0, 834, 1666, 2500], Y = [306, 772, 1221, 1686];
  return { size: { width: 2500, height: 1686 }, selected: true, name: pg.alias + '-' + LINE_MENU_VER, chatBarText: '選單',
    areas: [{ bounds: { x: 0, y: 0, width: 2500, height: 306 }, action: pg.top }].concat(pg.acts.map(([label, a], i) => { const c = i % 3, r = Math.floor(i / 3); return { bounds: { x: X[c], y: Y[r], width: X[c + 1] - X[c], height: Y[r + 1] - Y[r] }, action: typeof a === 'string' ? { type: 'postback', label, data: a, displayText: label } : a }; })) };
}
function lineMenuAuto_() {
  if (lineProp_('LINE_MENU_V') === LINE_MENU_VER) return;
  const C = CacheService.getScriptCache();
  if (C.get('linemenutry')) return;   // 裝不起來就 30 分鐘後再試，不拖慢每一則訊息
  C.put('linemenutry', '1', 1800);
  try { lineMenuInstall_(); } catch (e) { lineNote_('menu', String(e.message || e).slice(0, 80)); console.log('LINE 選單', String(e.message || e)); }
}
function lineMenuInstall_() {
  const tk = lineTok_();
  if (!tk) throw new Error('沒有金鑰');
  const ids = [];
  try {
    LINE_MENU_PAGES.forEach(pg => {
      const img = UrlFetchApp.fetch(GH_RAW + 'img/' + pg.img, { muteHttpExceptions: true });
      if (img.getResponseCode() !== 200) throw new Error('讀不到選單圖片（' + img.getResponseCode() + '）');
      const m = lineCall_(tk, 'post', 'richmenu', lineMenuBody_(pg)), id = m.j.richMenuId;
      if (m.code >= 300 || !id) throw new Error('建立選單失敗（' + m.code + '）');
      ids.push(id);
      const up = UrlFetchApp.fetch('https://api-data.line.me/v2/bot/richmenu/' + id + '/content', { method: 'post', contentType: 'image/png', headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true, payload: img.getBlob().getBytes() });
      if (up.getResponseCode() >= 300) throw new Error('上傳選單圖片失敗（' + up.getResponseCode() + '）');
    });
    LINE_MENU_PAGES.forEach((pg, i) => {   // 換頁用的別名：已經有就改指到新的
      let r = lineCall_(tk, 'post', 'richmenu/alias', { richMenuAliasId: pg.alias, richMenuId: ids[i] });
      if (r.code >= 300) r = lineCall_(tk, 'post', 'richmenu/alias/' + pg.alias, { richMenuId: ids[i] });
      if (r.code >= 300) throw new Error('設定換頁失敗（' + r.code + '）');
    });
    const def = lineCall_(tk, 'post', 'user/all/richmenu/' + ids[0]);
    if (def.code >= 300) throw new Error('套用選單失敗（' + def.code + '）');
  } catch (e) { ids.forEach(id => lineCall_(tk, 'delete', 'richmenu/' + id)); throw e; }
  const P = PropertiesService.getScriptProperties();
  lineProp_('LINE_MENU_ID').split(',').filter(x => x && ids.indexOf(x) < 0).forEach(x => lineCall_(tk, 'delete', 'richmenu/' + x));
  P.setProperty('LINE_MENU_ID', ids.join(',')); P.setProperty('LINE_MENU_V', LINE_MENU_VER); LINE_P = null;
}

// ---------- 每日提醒（選用，會用掉推播則數）----------
// 在編輯器執行 lineDailySetup() 一次：每天 18 點把「明天的值班＋明天的活動」推到機器人所在的群組（要 LINE_PUSH=1）
function lineDailySetup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'lineDaily').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('lineDaily').timeBased().everyDays(1).atHour(18).inTimezone('Asia/Taipei').create();
  return '已設定每天 18 點推播（要指令碼屬性 LINE_PUSH=1 才會真的送出）';
}
function lineDaily() {
  if (lineProp_('LINE_PUSH') !== '1') return;
  const d = lineToday_(1), C = lineJson_('calendar/events') || {};
  const ev = (C.events || []).filter(e => e && !e.del && e.date === d).map(e => '・' + (e.time ? e.time + ' ' : '') + e.title + (e.place ? '＠' + e.place : ''));
  const text = lineDuty_(d) + (ev.length ? '\n\n📌 明天的活動\n' + ev.join('\n') : '');
  (lineProp_('LINE_GROUPS') || '').split(',').filter(Boolean).forEach(g => lineReply_({ source: { groupId: g } }, [lineText_(text)]));
}
