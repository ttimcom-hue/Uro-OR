// ===== Uro 工具箱（open.html）：作品交流（大家用 AI 寫的網頁、小工具、讀書方式）、自己建的讀書網站、各院刀房版與排班設定 =====
// 前端 open.html、open-run.html、surg-site.js、or-site.js（POST action=op.*）。資料存在 data 工作表的 open/ 鍵（Code.gs 的 PRIVATE_KEY 擋掉公開讀寫，只能經過這裡）。
// 小工具的程式碼放另一份試算表（指令碼屬性 OPEN_APP_SS，第一次用時自動建立），不放 data，免得科內網站變慢；讀書網站每站一份題庫試算表。
// 誰能用：看公開的工具、用代碼打開刀房版不用登入；新增、修改要登入（任何 Google 帳號）。
// 隱私：只存「設定」與「程式碼」。各院的刀表不經過這裡（存在使用者的裝置，或那家醫院自己的 Google 試算表）。
//   文字一律擋身分證號、電話、7 位以上數字；值班、請假不收；email 不回傳給別人。
// 安全：各院設定是外人寫的，又和科內網站同一個網域，所以字串裡的 < > " ' ` & \ 一律去掉（or-site.js 讀取時再清一次）。

const OP_MAX = { tools: 400, perUser: 30, hosp: 200, perHosp: 3, members: 30, html: 400000, how: 1500, say: 60, like: 200, cfg: 160000, quiz: 150, perQuiz: 3, exams: 8, cats: 40 };
const OP_CATS = ['臨床', '護理', '藥師', '醫技', '刀房', '值班', '研究', '教學', '行政', '讀書方式', '其他'];   // 讀書方式＝可以拿到題庫的作品（open-run.html?exam=，見 docs/Uro 工具箱.md）
const OP_VIS = ['public', 'grp', 'hosp', 'me'];
const OP_GRP = { code: 'grp', name: '奇美', key: 'open/group', max: 2000 };   // 院內群組：用管理員的邀請連結加入，成員看得到 vis==='grp' 的作品（只能改自己的）。{inv, mem:[email]}，成員名單不回傳
const OP_QUIZ = 'open/quiz';   // 讀書網站目錄（題庫在 q.ss 那份試算表）
const OP_TOOLS = 'open/tools', OP_HOSP = 'open/hosp';   // OP_HOSP＝目錄（沒有設定內容）；每家的設定在 open/cfg/<代碼>

function opRead_(k, d) { try { const v = dataGet_(k); return v ? JSON.parse(v) : d; } catch (e) { return d; } }
function opWrite_(k, v) { dataSet_(k, JSON.stringify(v)); }
function opStr_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n); }
function opPlain_(v, n) { return opStr_(v, n).replace(/[<>"'`&\\]/g, ''); }
function opId_(n) { return (Utilities.getUuid() + Utilities.getUuid()).replace(/-/g, '').slice(0, n); }
function opLock_(f) { const L = LockService.getScriptLock(); L.waitLock(20000); try { return f(); } finally { L.releaseLock(); } }
function opPHI_(t) {
  t = String(t || '').replace(/https?:\/\/\S+/g, ' ');
  if (/[A-Za-z][12]\d{8}/.test(t)) return '身分證號';
  if (/(?:^|\D)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/.test(t)) return '電話';
  if (/(?:^|\D)\d{7,}(?!\d)/.test(t)) return '7 位以上數字（像病歷號）';
  return '';
}
function opNoPHI_(t) { const w = opPHI_(t); if (w) throw new Error('內容疑似有' + w + '，這裡不能放病人資料'); }
function opUser_(b) { const e = sessEmail_(b.sess); if (!e) throw new Error('auth'); return em_(e); }
// 設定內容：遞迴清掉可以變成網頁程式的字元；太深、太多就丟掉
function opClean_(v, d) {
  d = d || 0;
  if (v == null || typeof v === 'boolean') return v;
  if (typeof v === 'number') return isFinite(v) ? v : 0;
  if (typeof v === 'string') return opPlain_(v, 2000);
  if (d > 7 || typeof v !== 'object') return null;
  if (Array.isArray(v)) return v.slice(0, 500).map(x => opClean_(x, d + 1));
  const o = {};
  Object.keys(v).slice(0, 500).forEach(k => { const c = opPlain_(k, 80); if (c && !/^(__proto__|constructor|prototype)$/.test(c)) o[c] = opClean_(v[k], d + 1); });
  return o;
}
function opCfg_(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('設定格式不對');
  c = Object.assign({}, c);
  ['duty', 'leaves', 'vsLeaves'].forEach(k => { delete c[k]; });   // 值班、請假是個人資料，不放平台
  c = opClean_(c);
  const s = JSON.stringify(c);
  if (s.length > OP_MAX.cfg) throw new Error('設定太大');
  opNoPHI_(s.replace(/"/g, ' " '));   // 引號前後加空白：檢查時會略過網址，不隔開的話網址後面的內容也會被略過
  return c;
}
// 給別院當範本：拿掉所有人名與每週刀房分配
function opTpl_(c) {
  c = Object.assign({}, c);
  ['sur', 'res', 'wl', 'help', 'leaves', 'vsLeaves', 'duty', 'tpl', 'topSur', 'nurses', 'cal', 'mtg', 'hub'].forEach(k => { delete c[k]; });
  if (c.roster) { c.roster = Object.assign({}, c.roster); ['res', 'xr', 'disp', 'run'].forEach(k => { delete c.roster[k]; }); }   // 排班：只留值班方式和規則，不帶個人設定和文字約定
  if (Array.isArray(c.prepRules)) c.prepRules = c.prepRules.filter(r => r && !r.s);
  return c;
}

function opApi_(b) {
  const op = String(b.action || '').replace(/^op\./, '');
  if (op === 'list') return opList_(b);
  if (op === 'site') return opSite_(b);
  if (op === 'tpl') return opTplGet_(b);
  if (op === 'app') return opAppGet_(b);
  if (op === 'quiz') return opQuizPub_(b);
  if (op === 'talk') return opTalk_(b);
  const email = opUser_(b);
  if (op === 'toolSave') return opToolSave_(email, b);
  if (op === 'toolDel') return opToolDel_(email, b);
  if (op === 'toolFlag') return opToolFlag_(email, b);
  if (op === 'toolLike') return opToolLike_(email, b);
  if (op === 'say') return opSay_(email, b);
  if (op === 'sayDel') return opSayDel_(email, b);
  if (op === 'toolOk') return opToolOk_(email, b);
  if (op === 'grpJoin') return opGrpJoin_(email, b);
  if (op === 'grpLink') return opGrpLink_(email, b);
  if (op === 'hospNew') return opHospNew_(email, b);
  if (op === 'hospSave') return opHospSave_(email, b);
  if (op === 'hospJoin') return opHospJoin_(email, b);
  if (op === 'hospDel') return opHospDel_(email, b);
  if (op === 'quizNew') return opQuizNew_(email, b);
  if (op === 'quizSave') return opQuizSave_(email, b);
  if (op === 'quizJoin') return opQuizJoin_(email, b);
  if (op === 'quizDel') return opQuizDel_(email, b);
  if (op === 'quizFlag') return opQuizFlag_(email, b);
  throw new Error('未知的動作：' + op);
}

// 首頁：公開的工具＋（有登入）我的、我們醫院的；我的醫院；可以套用的範本
function opList_(b) {
  const e0 = b.sess ? sessEmail_(b.sess) : '', email = e0 ? em_(e0) : '', adm = !!email && admin_(email);
  const hs = opRead_(OP_HOSP, []), mine = email ? hs.filter(h => h.mem.indexOf(email) >= 0) : [], codes = mine.map(h => h.code), grp = !!email && opInGrp_(email);
  if (grp) codes.push(OP_GRP.code);
  const nameOf = {};
  hs.forEach(h => { nameOf[h.code] = h.name + (h.dept ? ' ' + h.dept : ''); });
  const tools = opRead_(OP_TOOLS, []).filter(t => (t.app || t.url) && opSeeTool_(t, email, codes, adm))
    .map(t => ({ id: t.id, t: t.t, cat: t.cat, d: t.d, app: !!t.app, url: t.url || '', base: t.base || '', by: t.by || nameOf[t.hosp] || '', hosp: codes.indexOf(t.hosp) >= 0 ? t.hosp : '', vis: t.vis, ts: t.ts, how: t.how || '', like: (t.like || []).length, liked: !!email && (t.like || []).indexOf(email) >= 0, say: t.say || 0,
      wait: !!t.wait, flags: adm ? (t.flag || []).length : 0, own: !!email && t.own === email, can: opCanTool_(t, email, codes) }));
  return { me: !!email, admin: adm, grp: grp ? OP_GRP.name : '', cats: OP_CATS, tools: tools, quiz: opQuizList_(email, adm),
    hosp: mine.map(h => ({ code: h.code, name: h.name, dept: h.dept, be: h.be || '', share: !!h.share, inv: h.inv, n: h.mem.length, own: h.mem[0] === email, ts: h.ts })),
    tpls: hs.filter(h => h.share).map(h => ({ tid: h.tid, name: h.name, dept: h.dept })) };
}
// 看得到這個工具嗎：自己的、醫院的、公開而且審核過的；管理員看得到公開的（含待審、被檢舉）
function opSeeTool_(t, email, codes, adm) {
  if ((email && t.own === email) || (adm && (t.vis === 'public' || t.vis === 'grp'))) return true;
  if (t.vis === 'grp') return codes.indexOf(OP_GRP.code) >= 0 && !t.wait && (t.flag || []).length < 3;
  if (t.vis === 'hosp') return codes.indexOf(t.hosp) >= 0;
  return t.vis === 'public' && !t.wait && (t.flag || []).length < 3;
}
function opCanTool_(t, email, codes) { return !!email && (t.own === email || (t.vis === 'hosp' && codes.indexOf(t.hosp) >= 0)); }
function opCodes_(email) { return opRead_(OP_HOSP, []).filter(h => h.mem.indexOf(email) >= 0).map(h => h.code).concat(opInGrp_(email) ? [OP_GRP.code] : []); }
function opInGrp_(email) { return admin_(email) || (opRead_(OP_GRP.key, {}).mem || []).indexOf(email) >= 0; }

function opToolSave_(email, b) {
  const x = b.tool || {}, t = opStr_(x.t, 60), html = String(x.html == null ? '' : x.html), url = opStr_(x.url, 300);
  if (!t) throw new Error('要填工具名稱');
  if (!html.trim() && !url && !x.id) throw new Error('要放程式碼或網址');
  if (html.length > OP_MAX.html) throw new Error('程式太大（上限 ' + Math.round(OP_MAX.html / 1000) + ' KB）');
  if (url && !/^https:\/\/[^\s"'<>]+$/.test(url)) throw new Error('網址要用 https:// 開頭');
  const vis = OP_VIS.indexOf(x.vis) >= 0 ? x.vis : 'me';
  opNoPHI_([t, x.d, x.by, x.how].join(' '));
  if (/[^A-Za-z0-9][A-Z][12]\d{8}(?!\d)|(?:^|[^\d.])09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/.test(html)) throw new Error('程式裡疑似有身分證號或電話，這裡不能放病人資料');
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), codes = opCodes_(email), hosp = x.hosp !== OP_GRP.code && codes.indexOf(String(x.hosp || '')) >= 0 ? String(x.hosp) : '';
    if (vis === 'hosp' && !hosp) throw new Error('要先建立或加入醫院');
    if (vis === 'grp' && codes.indexOf(OP_GRP.code) < 0) throw new Error('要先用邀請連結加入' + OP_GRP.name);
    const i = x.id ? L.findIndex(q => q.id === String(x.id)) : -1;
    if (x.id && i < 0) throw new Error('找不到這個工具');
    if (i >= 0 && !opCanTool_(L[i], email, codes)) throw new Error('只能改自己或自己醫院的工具，請用「改成我們的版本」');
    if (i < 0 && L.length >= OP_MAX.tools) throw new Error('工具數量已達上限，請聯絡管理者');
    if (i < 0 && L.filter(q => q.own === email).length >= OP_MAX.perUser) throw new Error('每個帳號最多 ' + OP_MAX.perUser + ' 個工具');
    const old = i >= 0 ? L[i] : {};
    const o = { id: old.id || 't' + opId_(10), own: old.own || email, t: t, cat: OP_CATS.indexOf(x.cat) >= 0 ? x.cat : '其他', d: opStr_(x.d, 200), how: x.how == null ? old.how || '' : opStr_(x.how, OP_MAX.how), like: old.like || [], say: old.say || 0, app: html.trim() ? 1 : old.app || 0, url: url,
      by: opStr_(x.by, 40), base: old.base || opStr_(x.base, 40), hosp: hosp, vis: vis, ts: Date.now(), flag: old.flag || [] };
    if (!o.app && !o.url) throw new Error('要放程式碼或網址');
    // 公開的程式和外部連結要管理員看過才給大家用；內容沒改就不用重審
    const same = old.vis === 'public' && !old.wait && old.url === url && (!html.trim() || html === opAppRead_(o.id));
    // 給群組看的程式不用審（隔離框裡跑）；外部連結還是要審
    const okUrl = !url || (!old.wait && (old.vis === 'public' || old.vis === 'grp') && old.url === url);
    if (!admin_(email) && (vis === 'public' ? !same : vis === 'grp' && !okUrl)) o.wait = 1;
    if (html.trim()) opAppWrite_(o.id, html);
    if (i >= 0) L[i] = o; else L.push(o);
    opWrite_(OP_TOOLS, L);
    if (o.wait && !old.wait) opTell_(o.t);
    return { id: o.id, wait: !!o.wait };
  });
}
function opToolDel_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), i = L.findIndex(t => t.id === String(b.id));
    if (i < 0) return { n: 0 };
    if (L[i].own !== email && !admin_(email)) throw new Error('只有作者可以刪除');
    if (L[i].app) opAppWrite_(L[i].id, '');
    if (L[i].say) opWrite_('open/say/' + L[i].id, []);
    L.splice(i, 1);
    opWrite_(OP_TOOLS, L);
    return { n: 1 };
  });
}
// 檢舉：3 個不同帳號檢舉就先下架，等管理員看
function opToolFlag_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), t = L.filter(q => q.id === String(b.id) && (q.vis === 'public' || q.vis === 'grp') && opSeeTool_(q, email, opCodes_(email), admin_(email)))[0];
    if (!t) throw new Error('找不到這個工具');
    t.flag = t.flag || [];
    if (t.flag.indexOf(email) < 0) t.flag.push(email);
    opWrite_(OP_TOOLS, L);
    return { ok: 1 };
  });
}
// 有作品等審核：寄信給管理員，1 小時最多一封
function opTell_(name) {
  try {
    const C = CacheService.getScriptCache();
    if (C.get('open:tell')) return;
    const to = notifyTo_();
    if (!to.length) return;
    MailApp.sendEmail({ to: to.join(','), subject: '【Uro 工具箱】有作品等你審核：' + name, body: '「' + name + '」要公開給大家用，請先打開試用、看過程式再按「審核通過」。\n\nhttps://ttimcom-hue.github.io/Uro-OR/open.html#tools' });
    C.put('open:tell', '1', 3600);
  } catch (e) { console.log('opTell_：' + e.message); }
}
function opToolLike_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), t = L.filter(q => q.id === String(b.id) && opSeeTool_(q, email, opCodes_(email), false))[0];
    if (!t) throw new Error('找不到這個作品');
    t.like = t.like || [];
    const i = t.like.indexOf(email);
    if (i >= 0) t.like.splice(i, 1); else if (t.like.length < OP_MAX.like) t.like.push(email);
    opWrite_(OP_TOOLS, L);
    return { like: t.like.length, liked: i < 0 };
  });
}
// 留言：看得到作品的人都看得到；登入才能留。每個作品一個鍵（open/say/<id>），滿了就丟掉最舊的
function opTalk_(b) {
  const e = b.sess ? sessEmail_(b.sess) : '', email = e ? em_(e) : '', adm = !!email && admin_(email);
  const t = opRead_(OP_TOOLS, []).filter(q => q.id === String(b.id || '') && opSeeTool_(q, email, email ? opCodes_(email) : [], adm))[0];
  if (!t) throw new Error('找不到這個作品');
  return { list: opRead_('open/say/' + t.id, []).map(s => ({ id: s.id, by: s.by, x: s.x, ts: s.ts, au: s.e === t.own, can: !!email && (s.e === email || t.own === email || adm) })) };
}
function opSay_(email, b) {
  const x = opStr_(b.x, 500), by = opStr_(b.by, 30);
  if (!x) throw new Error('要寫留言內容');
  opNoPHI_(x + ' ' + by);
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), t = L.filter(q => q.id === String(b.id) && opSeeTool_(q, email, opCodes_(email), admin_(email)))[0];
    if (!t) throw new Error('找不到這個作品');
    const k = 'open/say/' + t.id, S = opRead_(k, []);
    if (S.filter(s => s.e === email && Date.now() - s.ts < 3600000).length >= 10) throw new Error('留言太多次了，請晚一點再試');
    S.push({ id: opId_(8), e: email, by: by || '匿名', x: x, ts: Date.now() });
    while (S.length > OP_MAX.say) S.shift();
    opWrite_(k, S); t.say = S.length; opWrite_(OP_TOOLS, L);
    return { n: S.length };
  });
}
function opSayDel_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), t = L.filter(q => q.id === String(b.id))[0];
    if (!t) throw new Error('找不到這個作品');
    const k = 'open/say/' + t.id, S = opRead_(k, []), i = S.findIndex(s => s.id === String(b.sid));
    if (i < 0) return { n: S.length };
    if (S[i].e !== email && t.own !== email && !admin_(email)) throw new Error('只能刪自己的留言');
    S.splice(i, 1); opWrite_(k, S); t.say = S.length; opWrite_(OP_TOOLS, L);
    return { n: S.length };
  });
}
function opToolOk_(email, b) {
  if (!admin_(email)) throw new Error('只有管理員可以審核');
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), t = L.filter(q => q.id === String(b.id))[0];
    if (!t) throw new Error('找不到這個工具');
    delete t.wait; t.flag = [];
    opWrite_(OP_TOOLS, L);
    return { ok: 1 };
  });
}

// ---------- 院內群組 ----------
// 邀請連結：只有管理員拿得到；reset＝換新的（舊連結失效，已加入的人不受影響）
function opGrpLink_(email, b) {
  if (!admin_(email)) throw new Error('只有管理員可以發邀請連結');
  return opLock_(() => {
    const g = opRead_(OP_GRP.key, {});
    g.mem = g.mem || [];
    if (!g.inv || b.reset) { g.inv = opId_(20); opWrite_(OP_GRP.key, g); }
    return { inv: g.inv, n: g.mem.length };
  });
}
function opGrpJoin_(email, b) {
  const C = CacheService.getScriptCache(), K = 'op:gjoin:' + email, n = +C.get(K) || 0;
  if (n >= 8) throw new Error('試太多次了，請 10 分鐘後再試');
  return opLock_(() => {
    const g = opRead_(OP_GRP.key, {}), inv = String(b.inv || '');
    if (!g.inv || inv !== g.inv) { C.put(K, String(n + 1), 600); throw new Error('邀請連結不對或已經換新，請向同事要新的連結'); }
    if (g.mem.indexOf(email) < 0) {
      if (g.mem.length >= OP_GRP.max) throw new Error('成員已達上限，請聯絡管理者');
      g.mem.push(email);
      opWrite_(OP_GRP.key, g);
    }
    return { name: OP_GRP.name };
  });
}

// ---------- 醫院與刀房版設定 ----------
function opBe_(u) {
  u = opStr_(u, 200);
  if (u && !/^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/.test(u)) throw new Error('試算表網址要是 https://script.google.com/macros/s/…/exec');
  return u;
}
function opHospNew_(email, b) {
  const name = opPlain_(b.name, 30), dept = opPlain_(b.dept, 20);
  if (!name) throw new Error('要填醫院名稱');
  opNoPHI_(name + ' ' + dept);
  const cfg = opCfg_(b.cfg || {});
  return opLock_(() => {
    const L = opRead_(OP_HOSP, []);
    if (L.length >= OP_MAX.hosp) throw new Error('醫院數量已達上限，請聯絡管理者');
    if (L.filter(h => h.mem[0] === email).length >= OP_MAX.perHosp) throw new Error('每個帳號最多建立 ' + OP_MAX.perHosp + ' 個');
    const h = { code: opId_(12), tid: opId_(10), inv: opId_(8).toUpperCase(), name: name, dept: dept, be: '', share: false, mem: [email], ts: Date.now() };
    L.push(h);
    opWrite_('open/cfg/' + h.code, cfg);
    opWrite_(OP_HOSP, L);
    return { code: h.code };
  });
}
function opMine_(L, email, code) {
  const h = L.filter(x => x.code === String(code || ''))[0];
  if (!h) throw new Error('找不到這家醫院');
  if (h.mem.indexOf(email) < 0) throw new Error('你不是這家醫院的成員，請向同事要邀請碼');
  return h;
}
function opHospSave_(email, b) {
  const cfg = b.cfg ? opCfg_(b.cfg) : null;
  return opLock_(() => {
    const L = opRead_(OP_HOSP, []), h = opMine_(L, email, b.code);
    if (b.name != null) { const n = opPlain_(b.name, 30); if (!n) throw new Error('要填醫院名稱'); opNoPHI_(n); h.name = n; }
    if (b.dept != null) { const d = opPlain_(b.dept, 20); opNoPHI_(d); h.dept = d; }
    if (b.be != null) h.be = opBe_(b.be);
    if (b.share != null) h.share = !!b.share;
    if (b.newInv) h.inv = opId_(8).toUpperCase();
    if (cfg) { opWrite_('open/cfg/' + h.code, b.merge ? Object.assign(opRead_('open/cfg/' + h.code, {}), cfg) : cfg); h.ts = Date.now(); }
    opWrite_(OP_HOSP, L);
    return { ts: h.ts };
  });
}
function opHospJoin_(email, b) {
  const inv = String(b.inv || '').trim().toUpperCase();
  // 猜邀請碼：同一帳號 10 分鐘內錯 8 次就先擋
  const C = CacheService.getScriptCache(), K = 'op:join:' + email, n = +C.get(K) || 0;
  if (n >= 8) throw new Error('試太多次了，請 10 分鐘後再試');
  return opLock_(() => {
    const L = opRead_(OP_HOSP, []), h = L.filter(x => inv.length === 8 && x.inv === inv)[0];
    if (!h) { C.put(K, String(n + 1), 600); throw new Error('邀請碼不對'); }
    if (h.mem.indexOf(email) < 0) {
      if (h.mem.length >= OP_MAX.members) throw new Error('成員已達上限');
      h.mem.push(email);
      opWrite_(OP_HOSP, L);
    }
    return { code: h.code };
  });
}
// 建立者刪除整家；其他成員＝退出
function opHospDel_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_HOSP, []), h = opMine_(L, email, b.code);
    if (h.mem[0] !== email) { h.mem = h.mem.filter(m => m !== email); opWrite_(OP_HOSP, L); return { left: 1 }; }
    opWrite_(OP_HOSP, L.filter(x => x !== h));
    opWrite_('open/cfg/' + h.code, {});
    const T = opRead_(OP_TOOLS, []);
    T.filter(t => t.hosp === h.code && t.vis === 'hosp' && t.app).forEach(t => opAppWrite_(t.id, ''));
    opWrite_(OP_TOOLS, T.filter(t => !(t.hosp === h.code && t.vis === 'hosp')));
    return { gone: 1 };
  });
}
// 刀房版打開時讀設定：知道代碼就能讀（像「知道連結的人」），不用登入
function opSite_(b) {
  const h = opRead_(OP_HOSP, []).filter(x => x.code === String(b.code || ''))[0];
  if (!h) throw new Error('找不到這家醫院，請確認網址');
  return { code: h.code, name: h.name, dept: h.dept, be: h.be || '', ts: h.ts, cfg: opRead_('open/cfg/' + h.code, {}) };
}
function opTplGet_(b) {
  const h = opRead_(OP_HOSP, []).filter(x => x.share && x.tid === String(b.tid || ''))[0];
  if (!h) throw new Error('這份範本已經不分享了');
  return { name: h.name, cfg: opTpl_(opRead_('open/cfg/' + h.code, {})) };
}

// ---------- 小工具的程式碼 ----------
function opAppSheet_(make) {
  const P = PropertiesService.getScriptProperties();
  let id = P.getProperty('OPEN_APP_SS');
  if (!id) {
    if (!make) return null;
    id = SpreadsheetApp.create('Uro 工具箱：小工具程式碼').getId();
    P.setProperty('OPEN_APP_SS', id);
  }
  const ss = SpreadsheetApp.openById(id);
  return ss.getSheetByName('apps') || ss.insertSheet('apps');
}
function opAppRow_(sh, id) {
  const n = sh.getLastRow(), v = n ? sh.getRange(1, 1, n, 1).getValues() : [];
  for (let i = 0; i < n; i++) if (String(v[i][0]) === id) return i + 1;
  return 0;
}
// 一格最多 5 萬字，分成 9 格；前面加 ~ 才不會被當成公式
function opAppRead_(id) {
  const sh = opAppSheet_(false), r = sh ? opAppRow_(sh, id) : 0;
  return r ? sh.getRange(r, 2, 1, 9).getValues()[0].map(x => String(x == null ? '' : x).replace(/^~/, '')).join('') : '';
}
function opAppWrite_(id, html) {
  const sh = opAppSheet_(true), r = opAppRow_(sh, id) || sh.getLastRow() + 1;
  sh.getRange(r, 1, 1, 10).setValues([[id].concat([0, 1, 2, 3, 4, 5, 6, 7, 8].map(i => '~' + html.slice(i * 45000, (i + 1) * 45000)))]);
}
function opAppGet_(b) {
  const e = b.sess ? sessEmail_(b.sess) : '', email = e ? em_(e) : '', codes = email ? opCodes_(email) : [];
  const t = opRead_(OP_TOOLS, []).filter(q => q.id === String(b.id || '') && q.app && opSeeTool_(q, email, codes, !!email && admin_(email)))[0];
  if (!t) throw new Error(email ? '找不到這個工具，可能還沒公開或已經刪除' : '找不到這個工具。如果是還沒公開的，請先登入');
  return { id: t.id, t: t.t, d: t.d, by: t.by || '', cat: t.cat, vis: t.vis, wait: !!t.wait, html: opAppRead_(t.id) };
}

// ---------- 自己建的讀書網站（surg.html?site=代碼；出題、作答在 Surg.gs） ----------
function opQuizFind_(code) { return opRead_(OP_QUIZ, []).filter(q => q.code === String(code || ''))[0] || null; }
function opQuizView_(q) { return { code: q.code, name: q.name, by: q.by, d: q.d, color: q.color, copy: !!q.copy, vis: q.vis, ts: q.ts, exams: q.exams }; }
function opQuizPub_(b) {
  const q = opQuizFind_(b.code);
  if (!q) throw new Error('找不到這個讀書網站，請確認網址');
  return opQuizView_(q);
}
function opQuizList_(email, adm) {
  return opRead_(OP_QUIZ, []).filter(q => (email && q.mem.indexOf(email) >= 0) || (q.vis === 'public' && (adm || (q.flag || []).length < 3))).map(q => {
    const mine = !!email && q.mem.indexOf(email) >= 0, o = opQuizView_(q);
    o.can = mine; o.own = !!email && q.mem[0] === email; o.flags = adm ? (q.flag || []).length : 0;
    if (mine) { o.inv = q.inv; o.n = q.mem.length; }
    return o;
  });
}
function opExams_(list, old) {
  const L = (Array.isArray(list) ? list : []).slice(0, OP_MAX.exams), used = {};
  const have = (old || []).map(e => e.k);
  const out = L.map(x => {
    x = x || {};
    const name = opPlain_(x.name, 30);
    let k = have.indexOf(String(x.k)) >= 0 && !used[x.k] ? String(x.k) : '';
    if (!k) for (let i = 1; !k; i++) if (have.indexOf('e' + i) < 0 && !used['e' + i]) k = 'e' + i;   // 代號不重複用，刪掉的考試不會和新的混在一起
    used[k] = 1;
    const p = +x.pass;
    return { k: k, name: name, mockN: Math.max(5, Math.min(200, Math.round(+x.mockN) || 50)), pass: p > 0 && p <= 1 ? p : p > 1 && p <= 100 ? p / 100 : 0.6,
      cats: (Array.isArray(x.cats) ? x.cats : []).map(c => opPlain_(c, 60)).filter(Boolean).slice(0, OP_MAX.cats) };
  }).filter(x => x.name);
  if (!out.length) throw new Error('至少要有一個考試或科目');
  opNoPHI_(out.map(x => x.name + ' ' + x.cats.join(' ')).join(' '));
  return out;
}
function opQuizFill_(q, x) {
  if (x.name != null) q.name = opPlain_(x.name, 30);
  if (!q.name) throw new Error('要填網站名稱');
  if (x.by != null) q.by = opPlain_(x.by, 40);
  if (x.d != null) q.d = opPlain_(x.d, 120);
  if (x.color != null) q.color = /^#[0-9a-f]{6}$/i.test(x.color) ? String(x.color) : '#17616e';
  if (x.vis != null) q.vis = x.vis === 'public' ? 'public' : 'link';
  if (x.copy != null) q.copy = !!x.copy;
  if (x.exams != null) q.exams = opExams_(x.exams, (q.all || []).concat(q.exams || []));
  // 用過的考試代號都記著（刪掉的也算）
  q.all = (q.all || []).concat(q.exams.filter(e => !(q.all || []).some(a => a.k === e.k)).map(e => ({ k: e.k })));
  opNoPHI_([q.name, q.by, q.d].join(' '));
  return q;
}
function opQuizRoom_(L, email) {
  if (L.length >= OP_MAX.quiz) throw new Error('讀書網站數量已達上限，請聯絡管理者');
  if (L.filter(q => q.mem[0] === email).length >= OP_MAX.perQuiz) throw new Error('每個帳號最多建立 ' + OP_MAX.perQuiz + ' 個');
}
function opQuizNew_(email, b) {
  const L0 = opRead_(OP_QUIZ, []);
  opQuizRoom_(L0, email);
  let src = null;
  if (b.from) {
    src = opQuizFind_(b.from);
    if (!src || !(src.copy || src.mem.indexOf(email) >= 0)) throw new Error('這個網站沒有開放複製');
  }
  const x = Object.assign({ by: '', d: '', color: '#17616e', vis: 'link', copy: false }, b.quiz || {});
  if (src) x.exams = src.exams;
  const q = opQuizFill_({ code: opId_(12), inv: opId_(8).toUpperCase(), mem: [email] }, x);
  if (src) { q.exams = src.exams; q.all = src.exams.map(e => ({ k: e.k })); }   // 代號要一樣，題目才對得上
  // 建試算表、複製題目要好幾秒，不放在鎖裡
  q.ss = surgSiteSheet_(q.name);
  const n = src ? surgSiteCopy_(src, q) : 0;
  return opLock_(() => {
    const L = opRead_(OP_QUIZ, []);
    opQuizRoom_(L, email);
    q.ts = Date.now();
    L.push(q);
    opWrite_(OP_QUIZ, L);
    return { code: q.code, n: n };
  });
}
function opQuizMine_(L, email, code) {
  const q = L.filter(x => x.code === String(code || ''))[0];
  if (!q) throw new Error('找不到這個讀書網站');
  if (q.mem.indexOf(email) < 0) throw new Error('你不是這個網站的編輯，請向建立的人要邀請碼');
  return q;
}
function opQuizSave_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_QUIZ, []), q = opQuizMine_(L, email, b.code);
    opQuizFill_(q, b.quiz || {});
    if (b.newInv) q.inv = opId_(8).toUpperCase();
    q.ts = Date.now();
    opWrite_(OP_QUIZ, L);
    return { ts: q.ts };
  });
}
function opQuizJoin_(email, b) {
  const inv = String(b.inv || '').trim().toUpperCase(), C = CacheService.getScriptCache(), K = 'op:join:' + email, n = +C.get(K) || 0;
  if (n >= 8) throw new Error('試太多次了，請 10 分鐘後再試');
  return opLock_(() => {
    const L = opRead_(OP_QUIZ, []), q = L.filter(x => inv.length === 8 && x.inv === inv)[0];
    if (!q) { C.put(K, String(n + 1), 600); throw new Error('邀請碼不對'); }
    if (q.mem.indexOf(email) < 0) {
      if (q.mem.length >= OP_MAX.members) throw new Error('編輯人數已達上限');
      q.mem.push(email);
      opWrite_(OP_QUIZ, L);
    }
    return { code: q.code };
  });
}
// 建立者（或平台管理員）刪除整站：只從目錄拿掉，題庫試算表留在管理者的雲端硬碟，誤刪可以救；其他編輯＝退出
function opQuizDel_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_QUIZ, []), q = L.filter(x => x.code === String(b.code || ''))[0];
    if (!q) throw new Error('找不到這個讀書網站');
    if (q.mem[0] === email || (admin_(email) && q.mem.indexOf(email) < 0)) { opWrite_(OP_QUIZ, L.filter(x => x !== q)); return { gone: 1 }; }
    opQuizMine_(L, email, b.code);
    q.mem = q.mem.filter(m => m !== email);
    opWrite_(OP_QUIZ, L);
    return { left: 1 };
  });
}
// 檢舉（例如放了有著作權的題庫）：3 個人就先從公開清單拿掉
function opQuizFlag_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_QUIZ, []), q = L.filter(x => x.code === String(b.code || '') && x.vis === 'public')[0];
    if (!q) throw new Error('找不到這個讀書網站');
    q.flag = q.flag || [];
    if (q.flag.indexOf(email) < 0) q.flag.push(email);
    opWrite_(OP_QUIZ, L);
    return { ok: 1 };
  });
}
