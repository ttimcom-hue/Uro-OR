// ===== 醫院共用工具站（open.html）：各院自己版本的 AI 工具（提示詞）、各院刀房版設定 =====
// 前端 open.html、or-site.js（POST action=op.*）。資料存在 data 工作表的 open/ 鍵（Code.gs 的 PRIVATE_KEY 擋掉公開讀寫，只能經過這裡）。
// 誰能用：看公開的工具、用代碼打開刀房版不用登入；新增、修改要登入（任何 Google 帳號）。
// 隱私：只存「設定」與「提示詞」。各院的刀表不經過這裡（存在使用者的裝置，或那家醫院自己的 Google 試算表）。
//   文字一律擋身分證號、電話、7 位以上數字；值班、請假不收；email 不回傳給別人。
// 安全：各院設定是外人寫的，又和科內網站同一個網域，所以字串裡的 < > " ' ` & \ 一律去掉（or-site.js 讀取時再清一次）。

const OP_MAX = { tools: 400, perUser: 30, hosp: 200, perHosp: 3, members: 30, prompt: 6000, cfg: 120000 };
const OP_CATS = ['病歷', '交班', '刀房', '衛教', '研究', '教學', '行政', '其他'];
const OP_VIS = ['public', 'hosp', 'me'];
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
  opNoPHI_(s);
  return c;
}
// 給別院當範本：拿掉所有人名與每週刀房分配
function opTpl_(c) {
  c = Object.assign({}, c);
  ['sur', 'res', 'wl', 'help', 'leaves', 'vsLeaves', 'duty', 'tpl', 'topSur', 'nurses'].forEach(k => { delete c[k]; });
  if (Array.isArray(c.prepRules)) c.prepRules = c.prepRules.filter(r => r && !r.s);
  return c;
}

function opApi_(b) {
  const op = String(b.action || '').replace(/^op\./, '');
  if (op === 'list') return opList_(b);
  if (op === 'site') return opSite_(b);
  if (op === 'tpl') return opTplGet_(b);
  const email = opUser_(b);
  if (op === 'toolSave') return opToolSave_(email, b);
  if (op === 'toolDel') return opToolDel_(email, b);
  if (op === 'toolFlag') return opToolFlag_(email, b);
  if (op === 'toolOk') return opToolOk_(email, b);
  if (op === 'hospNew') return opHospNew_(email, b);
  if (op === 'hospSave') return opHospSave_(email, b);
  if (op === 'hospJoin') return opHospJoin_(email, b);
  if (op === 'hospDel') return opHospDel_(email, b);
  throw new Error('未知的動作：' + op);
}

// 首頁：公開的工具＋（有登入）我的、我們醫院的；我的醫院；可以套用的範本
function opList_(b) {
  const e0 = b.sess ? sessEmail_(b.sess) : '', email = e0 ? em_(e0) : '', adm = !!email && admin_(email);
  const hs = opRead_(OP_HOSP, []), mine = email ? hs.filter(h => h.mem.indexOf(email) >= 0) : [], codes = mine.map(h => h.code);
  const nameOf = {};
  hs.forEach(h => { nameOf[h.code] = h.name + (h.dept ? ' ' + h.dept : ''); });
  const tools = opRead_(OP_TOOLS, []).filter(t => {
    const own = email && t.own === email, inH = t.hosp && codes.indexOf(t.hosp) >= 0;
    if (own || adm && t.vis === 'public') return true;
    if (t.vis === 'hosp') return inH;
    return t.vis === 'public' && !t.wait && (t.flag || []).length < 3;
  }).map(t => ({ id: t.id, t: t.t, cat: t.cat, d: t.d, p: t.p, url: t.url || '', base: t.base || '', by: t.by || nameOf[t.hosp] || '', hosp: codes.indexOf(t.hosp) >= 0 ? t.hosp : '', vis: t.vis, ts: t.ts,
    wait: !!t.wait, flags: adm ? (t.flag || []).length : 0, can: opCanTool_(t, email, codes) || adm }));
  return { me: !!email, admin: adm, cats: OP_CATS, tools: tools,
    hosp: mine.map(h => ({ code: h.code, name: h.name, dept: h.dept, be: h.be || '', share: !!h.share, inv: h.inv, n: h.mem.length, own: h.mem[0] === email, ts: h.ts })),
    tpls: hs.filter(h => h.share).map(h => ({ tid: h.tid, name: h.name, dept: h.dept })) };
}
function opCanTool_(t, email, codes) { return !!email && (t.own === email || (t.vis === 'hosp' && codes.indexOf(t.hosp) >= 0)); }
function opCodes_(email) { return opRead_(OP_HOSP, []).filter(h => h.mem.indexOf(email) >= 0).map(h => h.code); }

function opToolSave_(email, b) {
  const x = b.tool || {}, t = opStr_(x.t, 60), p = opStr_(x.p, OP_MAX.prompt), url = opStr_(x.url, 300);
  if (!t) throw new Error('要填工具名稱');
  if (!p && !url) throw new Error('要填提示詞或網址');
  if (url && !/^https:\/\/[^\s"'<>]+$/.test(url)) throw new Error('網址要用 https:// 開頭');
  const vis = OP_VIS.indexOf(x.vis) >= 0 ? x.vis : 'me';
  opNoPHI_([t, x.d, p, x.by].join(' '));
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), codes = opCodes_(email), hosp = codes.indexOf(String(x.hosp || '')) >= 0 ? String(x.hosp) : '';
    if (vis === 'hosp' && !hosp) throw new Error('要先建立或加入醫院');
    const i = x.id ? L.findIndex(q => q.id === String(x.id)) : -1;
    if (x.id && i < 0) throw new Error('找不到這個工具');
    if (i >= 0 && !opCanTool_(L[i], email, codes)) throw new Error('只能改自己或自己醫院的工具，請用「改成我們的版本」');
    if (i < 0 && L.length >= OP_MAX.tools) throw new Error('工具數量已達上限，請聯絡管理者');
    if (i < 0 && L.filter(q => q.own === email).length >= OP_MAX.perUser) throw new Error('每個帳號最多 ' + OP_MAX.perUser + ' 個工具');
    const old = i >= 0 ? L[i] : {};
    const o = { id: old.id || 't' + opId_(10), own: old.own || email, t: t, cat: OP_CATS.indexOf(x.cat) >= 0 ? x.cat : '其他', d: opStr_(x.d, 200), p: p, url: url,
      by: opStr_(x.by, 40), base: old.base || opStr_(x.base, 40), hosp: hosp, vis: vis, ts: Date.now(), flag: old.flag || [] };
    // 公開的外部連結要管理員看過才給大家看（避免釣魚網站）；連結沒改就不用重審
    if (vis === 'public' && url && !admin_(email) && !(old.vis === 'public' && old.url === url && !old.wait)) o.wait = 1;
    if (i >= 0) L[i] = o; else L.push(o);
    opWrite_(OP_TOOLS, L);
    return { id: o.id, wait: !!o.wait };
  });
}
function opToolDel_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), i = L.findIndex(t => t.id === String(b.id));
    if (i < 0) return { n: 0 };
    if (L[i].own !== email && !admin_(email)) throw new Error('只有作者可以刪除');
    L.splice(i, 1);
    opWrite_(OP_TOOLS, L);
    return { n: 1 };
  });
}
// 檢舉：3 個不同帳號檢舉就先下架，等管理員看
function opToolFlag_(email, b) {
  return opLock_(() => {
    const L = opRead_(OP_TOOLS, []), t = L.filter(q => q.id === String(b.id) && q.vis === 'public')[0];
    if (!t) throw new Error('找不到這個工具');
    t.flag = t.flag || [];
    if (t.flag.indexOf(email) < 0) t.flag.push(email);
    opWrite_(OP_TOOLS, L);
    return { ok: 1 };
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
