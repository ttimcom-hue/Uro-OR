// ===== 研究論文（research.html）：論文進度、資料集目錄、研究構想、投稿截止日 =====
// 前端在 research.html（POST action=rs.load／rs.save／rs.cfg）。資料存在 data 工作表的 research/ 鍵（Code.gs PRIVATE_KEY 擋掉公開讀寫，只能經過這裡）。
// 誰能用：核可帳號（黃部長交班單共用對象）、管理員，以及指令碼屬性 RESEARCH_USERS、STUDY_USERS 列出的 email（逗號分隔）。
// 隱私：這裡只存「目錄」：題目、負責人、階段、期限、IRB 編號、資料集的收案期間／人數／變項名稱／檔案放哪裡（文字）。
//   不存病人資料、不收檔案；每個欄位擋 7–8 位數字（像病歷號）和身分證字號格式，前端也擋一次。
//   原始 Excel 留在有權限控管的地方（例如科內共用雲端硬碟），要用的人找負責人申請。

const RS_STAGES = ['構想', 'IRB 準備', 'IRB 送審', 'IRB 通過', '收案中', '分析', '撰寫', '投稿', '修稿', '接受', '發表', '暫停'];
const RS_TYPES = ['原著', '病例報告', '病例系列', '回顧', '系統性回顧／統合分析', 'Letter', '研討會摘要', '其他'];
const RS_KINDS = {
  papers: { max: 500, req: 'title',
    f: { title: 200, who: 60, vs: 60, type: 20, st: 20, due: 10, irb: 40, irbExp: 10, journal: 120, data: 40, abs: 300, cite: 300, note: 600 },
    en: { type: RS_TYPES, st: RS_STAGES }, date: ['due', 'irbExp'] },
  data: { max: 500, req: 'title',
    f: { title: 200, purpose: 300, period: 60, n: 20, vars: 1200, irb: 40, irbExp: 10, who: 60, loc: 300, deid: 20, note: 600 },
    en: { deid: ['已去識別', '編碼（對照表另存）', '含識別資料', '未確認'] }, date: ['irbExp'] },
  ideas: { max: 300, req: 'title',
    f: { title: 200, who: 60, need: 300, st: 20, note: 600 },
    en: { st: ['構想', '找人中', '已成案', '暫緩'] } },
  dl: { max: 300, req: 'title',
    f: { title: 200, date: 10, kind: 20, url: 300, note: 300 },
    en: { kind: ['學會摘要', '期刊特刊', '獎項', '研究計畫', '其他'] }, date: ['date'], url: ['url'] }
};
const RS_CFG_F = { tpl: 300, irbSite: 300, note: 300 };   // 管理員設定：範本資料夾、IRB 網站等連結

// 擋病人可辨識資料：7–8 位連續數字（病歷號、電話）、身分證字號、電話格式
//   網址、DOI、PMID 裡的長數字不算（論文出處、雲端硬碟連結常有）
function rsPHI_(s) {
  const t = String(s || '').replace(/https?:\/\/\S+/g, ' ').replace(/\b10\.\d{4,9}\/\S+/g, ' ').replace(/PMID[:：\s]*\d+/gi, ' ').replace(/PMC\d+/gi, ' ');
  if (/(^|[^\d])\d{7,8}(?!\d)/.test(t)) return '7–8 位數字（像病歷號或電話）';
  if (/[A-Za-z][12]\d{8}/.test(t)) return '身分證字號格式';
  return '';
}
function rsStr_(v, n) { return String(v == null ? '' : v).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '').trim().slice(0, n); }

// 整理一筆：只留白名單欄位、限制長度、檢查列舉值與日期；有病人資料嫌疑丟錯
function rsClean_(kind, x) {
  const K = RS_KINDS[kind];
  if (!K) throw new Error('不認得的資料類別：' + kind);
  if (!x || typeof x !== 'object') throw new Error('資料格式不對');
  const id = rsStr_(x.id, 40);
  if (!/^[\w-]{4,40}$/.test(id)) throw new Error('缺少 id');
  const o = { id: id, ts: Math.max(0, Math.round(+x.ts || 0)) };
  if (x.del) { o.del = 1; return o; }
  Object.keys(K.f).forEach(k => {
    const v = rsStr_(x[k], K.f[k]);
    if (!v) return;
    const bad = rsPHI_(v);
    if (bad) throw new Error('「' + v.slice(0, 20) + '」看起來有' + bad + '，這裡不能存病人資料');
    if (K.en && K.en[k] && K.en[k].indexOf(v) < 0) return;
    if (K.date && K.date.indexOf(k) >= 0 && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return;
    if (K.url && K.url.indexOf(k) >= 0 && !/^https:\/\/[^\s"'<>]+$/.test(v)) return;
    o[k] = v;
  });
  if (!o[K.req]) throw new Error('要填' + (kind === 'data' ? '資料集名稱' : '題目'));
  return o;
}

// 逐筆合併：同一個 id 以時間（ts）新的為準；刪除的留 30 天墓碑，讓其他裝置也知道被刪了
function rsMerge_(cur, inc, email, now) {
  const map = {};
  (cur || []).forEach(x => { if (x && x.id) map[x.id] = x; });
  const keep = [];
  (inc || []).forEach(x => {
    const old = map[x.id];
    if (old && (+old.ts || 0) > (+x.ts || 0)) { keep.push(x.id); return; }   // 別人剛改過，保留新的
    const y = Object.assign({}, x, { ts: now, by: email });
    if (!y.del && old && old.at) y.at = old.at;
    if (!y.del && !y.at) y.at = now;
    map[x.id] = y;
  });
  const cut = now - 30 * 864e5;
  return { list: Object.keys(map).map(k => map[k]).filter(x => !(x.del && (+x.ts || 0) < cut)), stale: keep };
}

function rsUser_(sess) {
  const e = sessEmail_(sess);
  if (!e) throw new Error('auth');
  const P = PropertiesService.getScriptProperties();
  const extra = emails_(P.getProperty('RESEARCH_USERS')).concat(emails_(P.getProperty('STUDY_USERS')));
  if (!(approved_(e) || admin_(e) || extra.indexOf(em_(e)) >= 0)) throw new Error('rs-denied');
  return em_(e);
}
function rsGet_(kind) { try { return JSON.parse(dataGet_('research/' + kind) || '[]') || []; } catch (e) { return []; } }

function rsApi_(b) {
  const op = String(b.action || '').replace(/^rs\./, '');
  const email = rsUser_(b.sess);
  if (op === 'load') {
    const out = { me: email, admin: admin_(email), stages: RS_STAGES, types: RS_TYPES };
    Object.keys(RS_KINDS).forEach(k => { out[k] = rsGet_(k).filter(x => !x.del); });
    try { out.cfg = JSON.parse(dataGet_('research/cfg') || '{}') || {}; } catch (e) { out.cfg = {}; }
    return out;
  }
  if (op === 'save') {
    const kind = String(b.kind || '');
    if (!RS_KINDS[kind]) throw new Error('不認得的資料類別：' + kind);
    const items = (Array.isArray(b.items) ? b.items : []).slice(0, 50).map(x => rsClean_(kind, x));
    const lock = LockService.getScriptLock();
    lock.waitLock(20000);
    try {
      const r = rsMerge_(rsGet_(kind), items, email, Date.now());
      if (r.list.filter(x => !x.del).length > RS_KINDS[kind].max) throw new Error('筆數超過上限 ' + RS_KINDS[kind].max);
      dataSet_('research/' + kind, JSON.stringify(r.list));
      return { list: r.list.filter(x => !x.del), stale: r.stale };
    } finally { lock.releaseLock(); }
  }
  if (op === 'cfg') {
    if (!admin_(email)) throw new Error('只有管理員可以改設定');
    const c = {};
    Object.keys(RS_CFG_F).forEach(k => {
      const v = rsStr_((b.cfg || {})[k], RS_CFG_F[k]);
      if (!v) return;
      if (k !== 'note' && !/^https:\/\/[^\s"'<>]+$/.test(v)) throw new Error('連結要是 https:// 開頭');
      if (rsPHI_(v)) throw new Error('設定裡不能有病人資料');
      c[k] = v;
    });
    dataSet_('research/cfg', JSON.stringify(c));
    return c;
  }
  throw new Error('未知的操作：' + op);
}
