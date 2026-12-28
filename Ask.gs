// 🤖 問 AI：科務入口（hub.html#ask）與 LINE「🤖 問 AI」共用。說明在 docs/LINE與手機通知.md「問 AI」。
// 隱私：交給 AI 的只有非病人資料（行程、值班、休假、公告、科會待辦、晨會議程、出席調查、名冊上的名字），
//       刀表只送白名單欄位（askOr_：房間、台序、時間、主刀、術式、器材；使用者 2026-12-28：刀表已去識別，可以接外部 AI），
//       病人代碼、備註、原始文字不送；交班、癌症討論會、病歷都不讀；問題裡有像病歷號（7–10 位數字）或身分證字號的就不送。
// 更新資料：AI 只「擬」（發公告、放進行事曆、週六不能上班、回覆活動出席），內容放快取 1 小時，
//           本人按「確認」才用原本的函式寫入（lineNotice_、meetingText_、lineSat_、lineAtt_），權限照原本的。
// 只用免費 AI，不用 Claude（使用者 2026-12-28：不要用到自己的 Claude 額度）：有 GROQ_KEY 先用 Groq（GROQ_MODEL，預設 openai/gpt-oss-120b），
//   不行再用 GEMINI_KEY 的免費 Gemini；額度用完就說明天再問，不會改用 CLAUDE_API_KEY。「放進行事曆」的辨識也強制用 Gemini（AI_FREE）。
// 同仁名字送出前換成代號（askMask_），回來再換回名字：免費 Gemini 的內容可能被人工審閱，條款要求不要送個人資料。
// 用量：每人每天 ASK_DAY 次（指令碼屬性，預設 30）；預設 Gemini Flash-Lite（ASK_GEM_MODELS），ASK_GEMINI_MODEL 可改成別的模型。

const ASK_MAX = 300;
const ASK_PHI = /(^|[^\d])\d{7,10}(?!\d)|[A-Z][12]\d{8}/i;
const ASK_SCHEMA = { type: 'object', additionalProperties: false, required: ['answer', 'act'], properties: {
  answer: { type: 'string', description: '給問的人看的回答，繁體中文，簡短（300 字內）。要幫忙更新時，說明會做什麼、請對方按確認' },
  act: { type: 'object', additionalProperties: false, required: ['type', 'text', 'mo', 'days', 'okDays', 'key', 'v'], properties: {
    type: { type: 'string', enum: ['none', 'notice', 'cal', 'sat', 'att'], description: 'none＝只回答；notice＝發公告；cal＝放進行事曆；sat＝登記週六不能上班；att＝回覆活動出席' },
    text: { type: 'string', description: 'notice：公告全文；cal：活動的完整描述（日期、時間、地點、名稱、負責人）；其他留空' },
    mo: { type: 'string', description: 'sat：月份 YYYY-MM；其他留空' },
    days: { type: 'array', items: { type: 'integer' }, description: 'sat：要登記「不能上班」的週六（幾號）' },
    okDays: { type: 'array', items: { type: 'integer' }, description: 'sat：改成「可以上班」的週六（幾號）；說「都可以」就放那個月全部的週六' },
    key: { type: 'string', description: 'att：活動代碼（資料裡方括號內的 e:…）' },
    v: { type: 'string', enum: ['', 'y', 'n', 'm'], description: 'att：y 參加、n 不參加、m 未定' } } } } };
const ASK_RULES = [
  '你是奇美醫院泌尿科的科務小幫手。只根據下面「科部資料」回答同事的問題；資料裡沒有的就說不知道，並告訴對方去哪個網站看，不要猜。',
  '回答用繁體中文，口語、簡短，日期寫成 1/9（五）這種格式。',
  '同事要你幫忙更新資料時，act 選對應的種類，answer 說明會做什麼並請他按確認；你不能直接寫入。只能做這四種：發公告、放進行事曆、登記週六不能上班（只有住院醫師）、回覆活動出席。其他的更新（排刀、交班、排班規則等）請他到對應網站自己改。',
  '只是問問題時 act.type 用 none。刀表只有房間、台序、時間、主刀、術式、器材，沒有病人資料；同事問到病人的事（姓名、病歷、病情），請他用院內 AI。刀表的改動請他到刀房調度板改。',
].join('\n');
const ASK_SITES = [
  '科務入口 hub.html：今天值班、公告、行程、各網站入口、我的今天、調查結果',
  '刀房調度板 index.html：每天的刀表、排刀、住院醫師分派',
  '行事曆 calendar.html：科內活動、學會、Seminar 出席',
  '住院醫師排班 roster.html：值班表、預班、換班、週六上班、報告排程',
  '泌尿科科會 meeting.html：科會議程、事項追蹤',
  '交班網站 handoff.html（核可帳號）、癌症討論會 cancer.html、專科讀書 study.html、研究論文 research.html、院內小工具 aplus.html',
].join('\n');

/* 科務入口的帳號 → 名冊上的人（「👤 我的帳號」選過自己才有） */
function askMe_(email) {
  const id = email ? ((userGet_(email).prefs || {}).me || '') : '';
  return id ? linePeopleW_().find(p => p.id === id) || null : null;
}

/* 給 AI 的科部資料（純文字）。大多是 Line.gs 原本給 LINE 看的摘要；刀表另外用 askOr_ 只取白名單欄位 */
function askCtx_(me, uid) {
  const d = lineToday_(), z = lineToday_(60), out = [];
  lineWarm_(['days/' + d, 'common/people', 'config/main', 'meeting/cal', 'calendar/events', 'meeting/plan', 'line/notices', 'line/polls', 'roster/rep'].concat(lineMonths_()));
  const tryAdd = f => { try { const t = f(); if (t) out.push(t); } catch (e) { console.log('askCtx', e); } };
  out.push(`今天是 ${d}（星期${lineDow_(d)}）`);
  tryAdd(lineTodayText_);
  tryAdd(() => '🌙 接下來 7 天的值班\n' + [1, 2, 3, 4, 5, 6, 7].map(n => lineDuty_(lineToday_(n))).join('\n'));
  tryAdd(() => { const L = lineEvents_(d, z); return '🗓 接下來 60 天的活動\n' + (L.length ? L.slice(0, 60).map(x => `${x.d}（${lineDow_(x.d)}）${x.t ? x.t + ' ' : ''}${x.title}${x.place ? '＠' + x.place : ''}`).join('\n') : '沒有登記的活動'); });
  tryAdd(askOr_);
  tryAdd(lineMorning_);
  tryAdd(lineNotices_);
  tryAdd(() => { const T = ((lineJson_('meeting/plan') || {}).todos || []).filter(x => x && !x.del && x.title && x.st !== 'done'); return T.length ? '📝 科會待辦（還沒完成）\n' + T.slice(0, 40).map(x => `・${x.title}${x.who ? '（' + x.who + '）' : ''}${x.due ? ' 期限 ' + x.due : ''}`).join('\n') : ''; });
  tryAdd(() => { const L = lineRsvpEvents_(); return L.length ? '✅ 可以回覆出席的活動（代碼在方括號）\n' + L.map(x => `[${x.key}] ${x.e.date} ${x.e.title}`).join('\n') : ''; });
  tryAdd(() => { const mo = lineSatMo_(); return `🙅 週六上班調查：${mo} 的週六是 ${lineSatDays_(mo).join('、')} 號（只有住院醫師填）`; });
  tryAdd(() => '👥 名冊\n' + linePeopleW_().map(p => (p.full || p.n) + (p.role ? '（' + p.role + '）' : '')).join('、'));
  if (me) tryAdd(() => { const r = lineMine_(uid || '', me); return '🙋 問的人：' + (me.full || me.n) + (me.role ? '（' + me.role + '）' : '') + '\n' + ((r.msgs || [])[0] || {}).text; });
  else out.push('🙋 問的人：還沒選自己是誰（要登記週六或出席，請他先選）');
  out.push('🔗 網站\n' + ASK_SITES);
  return out.join('\n\n').slice(0, 30000);
}

/* 刀表（今天起 4 天）：只送白名單欄位。pt（病人代碼）、note（自由備註）、raw（原始文字）、spec 等其他欄位一律不送 */
const ASK_OR_DAYS = 4;
function askOr_() {
  const D = [], keys = [];
  for (let i = 0; i < ASK_OR_DAYS; i++) { D.push(lineToday_(i)); keys.push('days/' + lineToday_(i)); }
  const M = dataGetMany_(keys), cut = (x, n) => String(x == null ? '' : x).replace(/\s+/g, ' ').trim().slice(0, n), out = [];
  D.forEach((d, i) => {
    const cs = ((M[keys[i]] || {}).cases || []).filter(Boolean);
    if (!cs.length) return out.push(`${d}（${lineDow_(d)}）：刀表還沒匯入`);
    const L = cs.slice().sort((a, b) => String(a.room).localeCompare(String(b.room), 'zh', { numeric: true }) || (+a.order || 0) - (+b.order || 0)).map(c => {
      const eq = (Array.isArray(c.equip) ? c.equip : []).map(e => cut(e && (e.n || e), 20)).filter(Boolean).join('、');
      return `・${cut(c.room, 8)} 房${c.order ? ' 第' + cut(c.order, 3) + '台' : ''}${c.eve ? '（小夜）' : ''}${c.time ? ' ' + cut(c.time, 11) : ''} ${cut(c.surgeon, 12)}：${(Array.isArray(c.procs) ? c.procs : []).map(x => cut(x, 80)).join('＋') || '術式未填'}${eq ? '［器材 ' + eq + '］' : ''}`;
    });
    out.push(`${d}（${lineDow_(d)}）${cs.length} 台\n` + L.slice(0, 60).join('\n'));
  });
  return '🔪 刀表（去識別，只有房間、台序、時間、主刀、術式、器材）\n' + out.join('\n');
}

/* 問一題 → {answer, act:{id,type,say}|null}。owner＝'l:LINE 使用者' 或 'w:email'，確認時要同一人 */
function askRun_(q, me, owner, uid, help) {   // help：科務入口送來的使用教學（hub.html 的 GUIDE，公開的說明文字）
  q = String(q || '').replace(/\r/g, '').trim();
  if (q.length < 2) return { answer: '請打要問的事。' };
  if (q.length > ASK_MAX) return { answer: `問題太長了（最多 ${ASK_MAX} 字）。` };
  if (ASK_PHI.test(q)) return { answer: '問題裡好像有病歷號或身分證字號，為了隱私沒有送出。請拿掉再問；病人的事請用院內 AI。' };
  if (!askKey_()) return { answer: 'Apps Script 還沒設定免費 AI 的金鑰（GEMINI_KEY 或 GROQ_KEY），暫時不能問。' };
  const C = CacheService.getScriptCache(), nk = 'askn:' + lineToday_() + ':' + owner, n = +(C.get(nk) || 0), lim = +(aiProp_('ASK_DAY') || 30);
  if (n >= lim) return { answer: `今天已經問了 ${n} 次，明天再問。` };
  C.put(nk, String(n + 1), 86400);
  const M = askMask_();
  const r0 = askAI_(M.enc(ASK_RULES + '\n名字都換成代號（例如 同仁A01），回答時照樣用代號。\n\n=== 科部資料 ===\n' + askCtx_(me, uid) + (help ? '\n\n=== 網站使用教學 ===\n' + String(help).slice(0, 8000) : '') + '\n\n=== 同事的問題 ===\n' + q)) || {};
  const r = { answer: M.dec(r0.answer), act: r0.act && Object.assign({}, r0.act, { text: M.dec(r0.act.text) }) };
  const answer = String(r.answer || '').trim().slice(0, 1500) || '（AI 沒有回答，請換個說法再問一次）';
  const a = askAct_(r.act, me);
  if (!a) return { answer };
  if (a.err) return { answer: answer + '\n\n⚠️ ' + a.err };
  const id = Utilities.getUuid().replace(/-/g, '').slice(-16);
  C.put('askdraft:' + id, JSON.stringify({ o: owner, a }), 3600);
  return { answer, act: { id, type: a.type, say: a.say } };
}

/* 免費 AI：Groq（有 GROQ_KEY）→ 免費 Gemini；不用 Claude */
const ASK_GEM_MODELS = ['gemini-flash-lite-latest', 'gemini-2.5-flash-lite'].concat(GEM_MODELS);   // 使用者 2026-12-28：改用 Flash-Lite（免費一天約 500 次，Flash 約 20 次）
function askKey_() { return aiProp_('GROQ_KEY') || aiProp_('GEMINI_KEY'); }
function askAI_(text) {
  const o = { schema: ASK_SCHEMA, max: 8000, gmodel: aiProp_('ASK_GEMINI_MODEL') || ASK_GEM_MODELS };   // 預設 Flash-Lite：免費額度比 Flash 多很多
  if (aiProp_('GROQ_KEY')) { try { return groqCall_(text, o); } catch (e) { if (!aiProp_('GEMINI_KEY')) throw e; console.log('groq', e); } }
  return gemCall_([{ type: 'text', text }], o);
}
function groqCall_(text, o) {
  const body = { model: aiProp_('GROQ_MODEL') || 'openai/gpt-oss-120b', temperature: 0, max_completion_tokens: o.max || 8000, response_format: { type: 'json_object' },
    messages: [{ role: 'user', content: text + '\n\n只輸出一個 JSON 物件，符合這個 JSON Schema（每個欄位都要有，沒有就用空字串或空陣列）：' + JSON.stringify(o.schema) }] };
  const r = UrlFetchApp.fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'post', contentType: 'application/json', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + aiProp_('GROQ_KEY') }, payload: JSON.stringify(body) });
  const code = r.getResponseCode();
  if (code === 429) throw new Error('Groq 429：免費額度用完或太頻繁，下次再試');
  if (code >= 300) throw new Error('Groq ' + code + '：' + String(r.getContentText()).slice(0, 160));
  const t = ((((JSON.parse(r.getContentText() || '{}').choices || [])[0] || {}).message || {}).content || '').replace(/^\s*```(?:json)?/, '').replace(/```\s*$/, '').trim();
  return JSON.parse(t);
}
/* 名冊上的名字 ↔ 同仁A01（全名、簡稱都換；長的先換）。只換 2 個字以上的名字 */
function askMask_() {
  const P = linePeopleW_(), L = [];
  P.forEach((p, i) => { const c = '同仁' + String.fromCharCode(65 + Math.floor(i / 99) % 26) + String(i % 99 + 1).padStart(2, '0'); [p.full, p.n].forEach(n => { n = String(n || '').trim(); if (n.length >= 2 && !L.some(x => x[0] === n)) L.push([n, c, p.full || p.n]); }); });
  L.sort((a, b) => b[0].length - a[0].length);
  const esc = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = L.length ? new RegExp(L.map(x => esc(x[0])).join('|'), 'g') : null, back = {};
  L.forEach(x => { back[x[1]] = x[2]; });
  return { enc: s => re ? String(s || '').replace(re, m => L.find(x => x[0] === m)[1]) : String(s || ''), dec: s => String(s || '').replace(/同仁[A-Z]\d{2}/g, m => back[m] || m) };
}

/* 檢查 AI 擬的更新，整理成確認時要做的事；不合格 → {err} */
function askAct_(x, me) {
  const t = x && x.type;
  if (!t || t === 'none') return null;
  const who = '先選你是誰（LINE 按「我是誰」，科務入口在「👤 我的帳號」選自己），才能幫你登記。';
  if (t === 'notice' || t === 'cal') {
    const s = String(x.text || '').trim().slice(0, 1000);
    if (s.length < (t === 'cal' ? 6 : 2)) return { err: '內容太短，請再說清楚一點。' };
    if (ASK_PHI.test(s)) return { err: '內容裡好像有病歷號，為了隱私不能發。' };
    return { type: t, text: s, say: (t === 'notice' ? '📢 發公告到科務入口和科會網站：\n' : '🗓 放進行事曆：\n') + s };
  }
  if (t === 'sat') {
    if (!me) return { err: who };
    if (me.role !== 'R') return { err: '週六調查只需要住院醫師填。' };
    const mo = String(x.mo || ''), S = /^\d{4}-\d{2}$/.test(mo) ? lineSatDays_(mo) : [];
    if (!S.length || mo < lineToday_().slice(0, 7)) return { err: '月份不對，請說是幾月。' };
    const pick = L => (Array.isArray(L) ? L : []).map(Number).filter(n => S.indexOf(n) >= 0);
    let cur = [];
    try { const p = JSON.parse(dataGet_('roster/' + mo + '/p/' + me.id) || '{}'); cur = Object.keys(p.sx || {}).filter(k => p.sx[k]).map(Number); } catch (e) { }
    const add = pick(x.days), ok = pick(x.okDays), days = cur.concat(add).filter((n, i, A) => A.indexOf(n) === i && ok.indexOf(n) < 0).sort((p, q) => p - q);
    if (!add.length && !ok.length) return { err: '這些日子不是 ' + (+mo.slice(5)) + ' 月的週六，請看日期再說一次。' };
    return { type: 'sat', mo, days, say: `🙅 ${me.full || me.n} ${+mo.slice(5)} 月週六` + (days.length ? '不能上班：' + days.map(n => n + ' 號').join('、') : '都可以上班') };
  }
  if (t === 'att') {
    if (!me) return { err: who };
    const e = lineRsvpEvents_().find(y => y.key === x.key), v = { y: '參加', n: '不參加', m: '未定' }[x.v];
    if (!e || !v) return { err: '找不到這個活動，請到行事曆回覆。' };
    return { type: 'att', key: e.key, v: x.v, say: `✅ ${me.full || me.n}：${v}「${e.e.title}」（${lineMd_(e.e.date)}）` };
  }
  return null;
}

/* 按「確認」→ 寫入，回傳要說的話。by＝科務入口的發布人名字；uid＝LINE 使用者（LINE 才有） */
function askDo_(id, owner, me, by, uid) {
  const C = CacheService.getScriptCache(), k = 'askdraft:' + String(id || '').replace(/\W/g, ''), o = JSON.parse(C.get(k) || 'null');
  if (!o) return '這則已經處理過或超過 1 小時，請再問一次。';
  if (o.o !== owner) return '這則要由問的人自己按。';
  C.remove(k);   // 先刪，連按兩下不會做兩次
  const a = o.a;
  if (a.type === 'notice') return lineNotice_(a.text, uid || '', by);
  if (a.type === 'cal') {
    let r; AI_FREE = true; try { r = meetingText_({ text: a.text }, true); } finally { AI_FREE = false; }   // 辨識也用免費 Gemini
    return r.n ? `✓ 已放進行事曆 ${r.n} 筆：\n` + r.items.slice(0, 5).map(x => `・${lineMd_(x.d)}${x.t ? ' ' + x.t : ''} ${x.title}`).join('\n') : '沒有讀到日期，沒有放進行事曆。請寫清楚日期再問一次。';
  }
  if (!me) return '先選你是誰，才能幫你登記。';
  if (a.type === 'sat') return lineSat_(me, a.mo, a.days);
  if (a.type === 'att') return lineAtt_(me, a.key, a.v);
  return '不認得的動作。';
}
function askNo_(id, owner) {
  const C = CacheService.getScriptCache(), k = 'askdraft:' + String(id || '').replace(/\W/g, ''), o = JSON.parse(C.get(k) || 'null');
  if (o && o.o === owner) C.remove(k);
  return '好，沒有改任何資料。';
}

/* 科務入口：{action:'ask', op:'q', q} 問；{op:'do'|'no', id} 確認或取消。要登入、核可帳號 */
function askApi_(b) {
  const email = sessEmail_(b.sess);
  if (authOn() && !email) throw new Error('請先登入');
  if (authOn() && !approved_(email)) throw new Error('問 AI 只開放核可帳號，請在科務入口按「📨 申請存取權」');
  const me = askMe_(email), owner = 'w:' + (email || 'anon');
  if (b.op === 'q') return askRun_(b.q, me, owner, '', b.help);
  if (b.op === 'do') return { say: askDo_(b.id, owner, me, me ? (me.full || me.n) : String(email || '').split('@')[0], '') };
  if (b.op === 'no') return { say: askNo_(b.id, owner) };
  throw new Error('不認得的動作');
}
