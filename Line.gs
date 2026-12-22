// ===== LINE 機器人（科內群組小幫手）=====
// 設定：管理員在科務入口「🤖 LINE 機器人設定」（hub.html#line）貼一次 Channel ID 和 Channel secret，其他由 lineSetup_ 自動完成。
// 存在指令碼屬性（**不要寫進 repo**，網頁也讀不回來）：
//   LINE_CID、LINE_SECRET  LINE 官方帳號後台 › 設定 › Messaging API。要用時換成 15 分鐘的金鑰（lineTok_）
//   LINE_TOKEN  選填：改用 Channel access token（長期）時才有，有它就優先用
//   LINE_HOOK   程式自動產生的秘密字串，Webhook URL＝Apps Script 網址/exec?line=這串字（也由程式透過 LINE 的 API 填好）
//   LINE_PUSH   選填，填 1 才允許「主動推播」（回覆逾時時補送結果、lineDaily 每日提醒、Study.gs 的讀書提醒與週報）。推播會用掉官方帳號每月免費則數，預設不推
// 為什麼要 LINE_HOOK：Apps Script 讀不到 LINE 的簽章標頭，沒辦法驗證訊息真的來自 LINE，只能靠這串秘密參數擋掉亂打的人。
// 隱私：群組裡只處理「#公告」「#會議」與指令；其他對話不讀、不存。圖片只在標了 #會議（或私訊機器人）時才交給 AI，
//       沒讀到會議或班表就什麼都不留。綁定只存「LINE 使用者 ID → 人員名冊 id」（指令碼屬性 LINE_USERS）。
// 測試：node test/line-test.js（假資料、不連網）

const LINE_API = 'https://api.line.me/v2/bot/';
const LINE_HELP = [
  '🤖 泌尿科小幫手 指令',
  '・出席：近期要調查的活動，按按鈕回覆參加／不參加',
  '・我是 王小明：第一次先綁定自己',
  '・值班／明天值班：病房、泌尿科急診值班與休假代理',
  '・我的值班：我這個月與下個月的值班日',
  '・行程：接下來兩週的活動與醫學會',
  '・晨會：下次晨會議程',
  '・讀書：專科讀書今日待做；讀書提醒 開／關：每天 7 點私訊提醒、週日週報',
  '・#公告 內容：同步到科務入口與泌尿科科會',
  '・傳會議圖片後打 #會議（私訊我可以直接傳圖或貼網址）：AI 放進行事曆',
  '・#會議 後面直接貼公告文字（例：半年會預報、CCC 時間）：AI 讀出日期放進行事曆',
  '・網站：https://ttimcom-hue.github.io/Uro-OR/hub.html',
].join('\n');

function lineProp_(k) { try { return PropertiesService.getScriptProperties().getProperty(k) || ''; } catch (e) { return ''; } }
function lineToday_(n) { return Utilities.formatDate(new Date(Date.now() + (n || 0) * 864e5), 'Asia/Taipei', 'yyyy-MM-dd'); }
const lineMd_ = d => `${+d.slice(5, 7)}/${+d.slice(8)}`;
const lineDow_ = d => '日一二三四五六'[new Date(d + 'T12:00:00Z').getUTCDay()];
function lineJson_(k) { try { return JSON.parse(dataGet_(k) || 'null'); } catch (e) { return null; } }

// Code.gs 的 doPost 看到 ?line= 就轉來這裡；一律回 200，避免 LINE 一直重送
function lineHook_(e) {
  const ok = HtmlService.createHtmlOutput('ok');   // 不能用 ContentService：它會先回 302 轉址，LINE 會當成失敗
  const hook = lineProp_('LINE_HOOK');
  if (!hook || String((e.parameter || {}).line || '') !== hook) return ok;
  let b = {};
  try { b = JSON.parse(e.postData.contents || '{}'); } catch (x) { return ok; }
  lineNote_(b.events && b.events.length ? 'msg' : 'ping', 1);
  (b.events || []).forEach(ev => { try { lineEvent_(ev); } catch (x) { console.log('LINE', x); } });
  return ok;
}

function lineEvent_(ev) {
  const src = ev.source || {}, uid = src.userId || '', dm = src.type === 'user';
  if (src.groupId || src.roomId) lineRemember_(src.groupId || src.roomId);
  if (ev.type === 'join' || ev.type === 'follow') return lineReply_(ev, [lineText_('大家好，我是泌尿科小幫手。\n\n' + LINE_HELP)]);
  if (ev.type === 'postback') return linePostback_(ev);
  if (ev.type !== 'message') return;
  const m = ev.message || {};
  if (m.type === 'image' || (m.type === 'file' && /\.pdf$/i.test(m.fileName || ''))) {
    if (dm) return lineDoc_(ev, m.id, m.fileName || '');
    CacheService.getScriptCache().put('lineimg:' + uid, JSON.stringify({ id: m.id, name: m.fileName || '' }), 900);   // 群組：等 #會議 再處理（15 分鐘內）
    return;
  }
  if (m.type !== 'text') return;
  const r = lineCommand_(String(m.text || '').trim(), uid, dm);
  if (!r) return;
  if (r.doc) return lineDoc_(ev, r.doc.id, r.doc.name);
  if (r.url) return lineUrl_(ev, r.url);
  if (r.text) return lineTextCal_(ev, r.text);
  return lineReply_(ev, r.msgs);
}

/* 文字指令 → {msgs}｜{doc}｜{url}｜null（不是指令：群組裡不回應） */
function lineCommand_(t, uid, dm) {
  const c = t.replace(/^[\/／!！]/, '').trim(), low = c.toLowerCase();
  const nt = s => ({ msgs: [lineText_(s)] });
  if (/^(說明|help|指令|\?|？)$/i.test(c)) return nt(LINE_HELP);
  let m = c.match(/^我是\s*(.+)$/);
  if (m) return nt(lineBind_(uid, m[1].trim()));
  if (/^(#|＃)公告/.test(c) || /^【公告】/.test(c)) return nt(lineNotice_(c.replace(/^(#|＃)公告[:：\s]*/, '').replace(/^【公告】\s*/, ''), uid));
  if (/^(#|＃)會議/.test(c)) {
    const u = c.match(/https?:\/\/\S+/);
    if (u) return { url: u[0] };
    const body = c.replace(/^(#|＃)會議[:：\s]*/, '').trim();
    if (body.length >= 10) return { text: body };   // 「#會議」後面直接貼公告文字
    const p = CacheService.getScriptCache().get('lineimg:' + uid);
    if (p) { CacheService.getScriptCache().remove('lineimg:' + uid); return { doc: JSON.parse(p) }; }
    return nt('請先傳會議的圖片或 PDF，再打 #會議（15 分鐘內）；也可以打「#會議 網址」。');
  }
  if (dm && /^https?:\/\/\S+$/.test(c)) return { url: c };
  if (/^(出席|活動|報名)$/.test(c)) return { msgs: lineRsvpCards_(uid) };
  if (/^(值班|今晚值班|今天值班)$/.test(c)) return nt(lineDuty_(lineToday_()));
  if (/^(明天值班|明晚值班)$/.test(c)) return nt(lineDuty_(lineToday_(1)));
  if (/^我的值班$/.test(c)) return nt(lineMyDuty_(uid));
  if (/^(行程|行事曆|近期活動)$/.test(c)) return nt(lineAgenda_());
  if (/^晨會$/.test(c)) return nt(lineMorning_());
  m = c.match(/^讀書提醒\s*(開|關|on|off)$/i);
  if (m) return nt(studyLineCmd_(uid, /^(開|on)$/i.test(m[1]) ? '開' : '關', lineWho_(uid)));
  if (/^讀書$/.test(c)) return nt(studyLineCmd_(uid, '', lineWho_(uid)));
  return dm ? nt('看不懂這個指令。\n\n' + LINE_HELP) : null;
}

// ---------- 綁定 ----------
function linePeople_() { const R = lineJson_('common/people'); return ((R && R.people) || []).filter(p => p && p.on !== false); }
const lineNear1_ = (a, b) => a.length === b.length && a.length >= 3 && [...a].filter((c, i) => c !== b[i]).length === 1;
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
  const p = lineFind_(name);
  if (!p) return `人員名冊裡找不到「${name}」。請用名冊上的名字，或請總醫師先把你加進科務入口的人員名冊。`;
  const U = lineUsers_(); U[uid] = p.id;
  PropertiesService.getScriptProperties().setProperty('LINE_USERS', JSON.stringify(U));
  return `✓ 已綁定：${p.full || p.n}。之後按出席按鈕就會登記在你名下。`;
}
function lineWho_(uid) { const id = lineUsers_()[uid]; return id ? linePeople_().find(p => p.id === id) || null : null; }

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
function lineRsvpCards_(uid) {
  const L = lineRsvpEvents_(), me = lineWho_(uid);
  if (!L.length) return [lineText_('近期沒有要調查出席的活動。\n（在科務入口 › 📆 行事曆新增活動時，分類選「Seminar」或「學會／研討會」）')];
  const bubbles = L.map(({ key, e, att }) => {
    const v = Object.values(att), y = v.filter(x => x === 'y').length, n = v.filter(x => x === 'n').length, mine = me ? att[me.id] : '';
    const btn = (label, s, style) => ({ type: 'button', style, height: 'sm', action: { type: 'postback', label, data: 'att|' + key + '|' + s, displayText: label + '：' + e.title.slice(0, 20) } });
    return { type: 'bubble', size: 'kilo',
      body: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [
        { type: 'text', text: e.title.slice(0, 60), weight: 'bold', wrap: true },
        { type: 'text', text: `${lineMd_(e.date)}（${lineDow_(e.date)}）${e.time || ''}${e.place ? '＠' + e.place : ''}`, size: 'sm', color: '#666666', wrap: true },
        { type: 'text', text: `參加 ${y}・不參加 ${n}${mine ? '｜我：' + ({ y: '參加', n: '不參加', m: '未定' }[mine] || '') : ''}`, size: 'xs', color: '#888888' }] },
      footer: { type: 'box', layout: 'vertical', spacing: 'sm', contents: [btn('參加', 'y', 'primary'), btn('不參加', 'n', 'secondary'), btn('未定', 'm', 'secondary')] } };
  });
  const msgs = [{ type: 'flex', altText: '出席調查：' + L.map(x => x.e.title).join('、').slice(0, 300), contents: { type: 'carousel', contents: bubbles } }];
  if (!me) msgs.unshift(lineText_('第一次使用請先打「我是 你的名字」（例如：我是 王小明），按鈕才知道是誰。'));
  return msgs;
}
function linePostback_(ev) {
  const d = String((ev.postback || {}).data || '').split('|');
  if (d[0] !== 'att' || !d[1]) return;
  const me = lineWho_((ev.source || {}).userId || ''), v = { y: 'y', n: 'n', m: 'm' }[d[2]];
  if (!me) return lineReply_(ev, [lineText_('請先打「我是 你的名字」（例如：我是 王小明）綁定，再按一次按鈕。')]);
  if (!v) return;
  const L = LockService.getScriptLock(); L.waitLock(15000);
  let title = '';
  try {
    const C = lineJson_('calendar/events') || {}; C.att = C.att || {};
    const e = (C.events || []).find(x => 'e:' + x.id + '@' + x.date === d[1]);
    if (!e || e.del) return lineReply_(ev, [lineText_('這個活動已經不在行事曆上了。')]);
    title = e.title;
    (C.att[d[1]] = C.att[d[1]] || {})[me.id] = v; C.ts = Date.now();
    dataSet_('calendar/events', JSON.stringify(C));
  } finally { L.releaseLock(); }
  lineReply_(ev, [lineText_(`✓ ${me.full || me.n}：${{ y: '參加', n: '不參加', m: '未定' }[v]}「${title}」`)]);
}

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
  try { mc = meetingCalRead(); } catch (e) { }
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
  if (!me) return '請先打「我是 你的名字」綁定。';
  const cfg = ((lineJson_('config/main') || {}).cfg) || {}, out = [];
  let mc = {};
  try { mc = meetingCalRead(); } catch (e) { }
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
  return out.length ? `📅 ${me.full || me.n} 接下來的值班\n` + out.join('\n') : `${me.full || me.n}：接下來兩個月還沒有排到值班（或班表還沒上傳）。`;
}
function lineAgenda_() {
  const a = lineToday_(), b = lineToday_(14), C = lineJson_('calendar/events') || {}, M = lineJson_('meeting/plan') || {}, L = [];
  (C.events || []).filter(e => e && !e.del && e.date >= a && e.date <= b).forEach(e => L.push({ d: e.date, t: e.time || '', title: e.title, place: e.place || '' }));
  (M.events || []).filter(e => e && !e.del && e.date >= a && e.date <= b && !L.some(x => x.d === e.date && x.title === e.title)).forEach(e => L.push({ d: e.date, t: e.time || '', title: e.title, place: e.place || '' }));
  let mc = {};
  try { mc = meetingCalRead(); } catch (e) { }
  (mc.items || []).filter(x => x.d >= a && x.d <= b && x.kind !== '科內會議' && x.kind !== '投稿截止' && !L.some(y => y.d === x.d && y.title === x.title)).forEach(x => L.push({ d: x.d, t: x.t || '', title: x.title, place: x.place || '' }));
  L.sort((x, y) => (x.d + x.t < y.d + y.t ? -1 : 1));
  return L.length ? '🗓 接下來兩週\n' + L.slice(0, 20).map(x => `${lineMd_(x.d)}（${lineDow_(x.d)}）${x.t ? x.t + ' ' : ''}${x.title}${x.place ? '＠' + x.place : ''}`).join('\n') : '接下來兩週沒有登記的活動。';
}
function lineMorning_() {
  let d = lineToday_();
  for (let i = 0; i < 8 && lineDow_(d) !== '二'; i++) d = lineToday_(i + 1);
  let W = {};
  try { W = meetingRead(); } catch (e) { }
  const w = (W.weeks || []).find(x => x.d === d), M = lineJson_('meeting/plan') || {};
  const its = ((w && w.outline) || []).concat((M.items || []).filter(x => x && !x.del && x.d === d).map(x => x.title + (x.who ? ' - ' + x.who : '')));
  return `🕣 ${lineMd_(d)}（二）晨會` + (its.length ? '\n' + its.slice(0, 15).map((t, i) => `${i + 1}. ${t}`).join('\n') : '\n還沒有議程（簡報還沒上傳）。');
}

// ---------- 公告 ----------
/* line/notices {ts, items:[{id,t,text,by}]}：科務入口首頁與晨會網站顯示最近 30 天；最多留 50 則 */
function lineNotice_(text, uid) {
  text = String(text || '').trim();
  if (text.length < 2) return '公告內容是空的。用法：#公告 12/5 晚上科內聚餐，請回覆是否參加';
  if (/\b\d{7,8}\b/.test(text)) return '公告裡好像有病歷號（7–8 位數字），為了隱私沒有同步。請拿掉後再傳一次。';
  const me = lineWho_(uid), by = me ? (me.full || me.n) : lineName_(uid);
  const L = LockService.getScriptLock(); L.waitLock(15000);
  try {
    const N = lineJson_('line/notices') || { items: [] }; N.items = N.items || [];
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
  lineReply_(ev, [lineText_(msg)]);
}
function lineTextCal_(ev, text) {
  let msg;
  try { const v = meetingText_({ text }, true); msg = v.n ? lineResult_(v.n, 0, '', 0, '公告') + '\n' + v.items.slice(0, 8).map(x => `・${x.d.slice(5).replace('-', '/')} ${x.title}${x.who ? '（' + x.who + '）' : ''}`).join('\n') : '這段文字沒有讀到會議或日期。'; } catch (e) { msg = '辨識失敗：' + String(e.message || e).slice(0, 120); }
  lineReply_(ev, [lineText_(msg)]);
}
function lineUrl_(ev, url) {
  let msg;
  try { const v = meetingUrl_({ url }, true); msg = lineResult_(v.n, 0, '', v.lv, url.replace(/^https?:\/\//, '').slice(0, 40)); } catch (e) { msg = '讀不到這個網址：' + String(e.message || e).slice(0, 120); }
  lineReply_(ev, [lineText_(msg)]);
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
  return p.length ? `✓ ${label ? label + '：' : ''}${p.join('、')}，已更新科務入口與行事曆。讀錯的話到科務入口「已上傳的檔案」刪除。` : '沒有讀到會議、班表或休假。';
}

// ---------- 傳送 ----------
function lineText_(t) { return { type: 'text', text: String(t).slice(0, 4900) }; }
/* 先用回覆（免費）；回覆失敗（例如辨識太久、reply token 過期）且 LINE_PUSH=1 才改用推播 */
function lineReply_(ev, msgs) {
  if (!msgs || !msgs.length) return;
  const tk = lineTok_();
  if (!tk) { lineNote_('reply', 401); return; }
  const send = (path, body) => UrlFetchApp.fetch(LINE_API + path, { method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true, payload: JSON.stringify(body) });
  const r = ev.replyToken ? send('message/reply', { replyToken: ev.replyToken, messages: msgs.slice(0, 5) }) : null;
  if (r) lineNote_('reply', r.getResponseCode());
  if ((!r || r.getResponseCode() >= 300) && lineProp_('LINE_PUSH') === '1') {
    const s = ev.source || {}, to = s.groupId || s.roomId || s.userId;
    if (to) send('message/push', { to, messages: msgs.slice(0, 5) });
  }
}
function lineRemember_(gid) {
  const G = (lineProp_('LINE_GROUPS') || '').split(',').filter(Boolean);
  if (G.indexOf(gid) < 0) { G.push(gid); PropertiesService.getScriptProperties().setProperty('LINE_GROUPS', G.slice(-5).join(',')); }
}


// ---------- 金鑰與管理員設定（科務入口 hub.html#line）----------
/* 目前可用的 access token：有長期的 LINE_TOKEN 就用它；不然用 Channel ID＋secret 換 15 分鐘的（快取 13 分鐘） */
function lineTok_() {
  const t = lineProp_('LINE_TOKEN');
  if (t) return t;
  const id = lineProp_('LINE_CID'), sec = lineProp_('LINE_SECRET');
  if (!id || !sec) return '';
  const C = CacheService.getScriptCache(), c = C.get('linetok');
  if (c) return c;
  try { const k = lineIssue_(id, sec); C.put('linetok', k, 780); return k; } catch (e) { console.log('LINE 金鑰', String(e.message || e)); return ''; }
}
function lineIssue_(id, sec) {
  const r = UrlFetchApp.fetch('https://api.line.me/oauth2/v3/token', { method: 'post', muteHttpExceptions: true, payload: { grant_type: 'client_credentials', client_id: id, client_secret: sec } });
  let k = '';
  if (r.getResponseCode() < 300) try { k = JSON.parse(r.getContentText()).access_token || ''; } catch (e) { }
  if (!k) throw new Error(r.getResponseCode() >= 500 ? 'LINE 暫時沒有回應，請過幾分鐘再試一次' : 'LINE 不接受這組 Channel ID 和 Channel secret，請重新複製一次');
  return k;
}
/* 最近一次：msg 收到訊息、ping LINE 的連線測試、reply 回覆結果。只記時間和代碼，不記內容 */
function lineNote_(k, v) { try { CacheService.getScriptCache().put('linelast:' + k, JSON.stringify({ t: Date.now(), v }), 21600); } catch (e) { } }
function lineLast_(k) { try { return JSON.parse(CacheService.getScriptCache().get('linelast:' + k) || 'null'); } catch (e) { return null; } }
function lineCall_(tk, method, path, body) {
  const o = { method, headers: { Authorization: 'Bearer ' + tk }, muteHttpExceptions: true };
  if (body) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); }
  const r = UrlFetchApp.fetch(LINE_API + path, o);
  let j = {};
  try { j = JSON.parse(r.getContentText()) || {}; } catch (e) { }
  return { code: r.getResponseCode(), j };
}
/* doPost 的 line.*：一定要登入而且是管理員。回傳只有狀態，金鑰和秘密字串都不回傳 */
function lineAdmin_(b) {
  if (!authOn() || !admin_(sessEmail_(b.sess))) throw new Error('admin');
  const op = String(b.action || '').slice(5);
  if (op === 'save') return lineSetup_(b);
  if (op === 'off') {
    const P = PropertiesService.getScriptProperties();
    ['LINE_TOKEN', 'LINE_CID', 'LINE_SECRET', 'LINE_HOOK'].forEach(k => P.deleteProperty(k));
    CacheService.getScriptCache().remove('linetok');
    return lineState_(false);
  }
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
    CacheService.getScriptCache().remove('linetok');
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
  if (test && o.url) {
    const t0 = Date.now(), t = lineCall_(tk, 'post', 'channel/webhook/test', {}), p = lineLast_('ping');
    o.test = { ok: t.j.success === true || !!(p && p.t >= t0), code: t.j.statusCode || 0, why: String(t.j.reason || '').slice(0, 40) };   // 有收到測試就算通，即使 LINE 說轉址
  }
  return o;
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
