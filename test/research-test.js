// 研究論文（Research.gs、research.html）測試：後端的白名單、擋病人資料、合併、權限，
// 以及網頁每個分頁都畫得出來（用假的 DOM，不開瀏覽器）。只用假資料。
// 用法：node test/research-test.js
const fs = require('fs'), vm = require('vm'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
let n = 0; const t = (name, fn) => { fn(); n++; console.log('✓ ' + name); };
const plain = x => JSON.parse(JSON.stringify(x));

/* ---- 後端 ---- */
const store = {}, props = {};
const ctx = {
  console,
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => (k in props ? props[k] : null) }) },
  LockService: { getScriptLock: () => ({ waitLock() {}, releaseLock() {} }) },
  dataGet_: k => (k in store ? store[k] : ''), dataSet_: (k, v) => { store[k] = v; },
  sessEmail_: s => ({ r1: 'r1@example.com', vs: 'vs@example.com', guest: 'x@gmail.com', friend: 'f@gmail.com' }[s] || ''),
  approved_: e => /@example\.com$/.test(e), admin_: e => e === 'vs@example.com',
  em_: e => String(e || '').trim().toLowerCase(),
  emails_: s => String(s || '').split(/[,;\s]+/).map(x => x.trim().toLowerCase()).filter(x => /@/.test(x))
};
vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(ROOT, 'Research.gs'), 'utf8'), ctx, { filename: 'Research.gs' });
const api = (sess, action, body) => plain(ctx.rsApi_(Object.assign({ sess, action: 'rs.' + action }, body || {})));
const throws = (fn, re) => assert.throws(fn, e => re.test(e.message), '應該丟出 ' + re);

t('沒登入、非科內帳號不能用；指令碼屬性 RESEARCH_USERS 可以加人', () => {
  throws(() => api('', 'load'), /^auth$/);
  throws(() => api('guest', 'load'), /rs-denied/);
  props.RESEARCH_USERS = 'f@gmail.com';
  assert.strictEqual(api('friend', 'load').me, 'f@gmail.com');
  const v = api('r1', 'load');
  assert.deepStrictEqual(plain(v.papers), []);
  assert.ok(v.stages.length > 5 && !v.admin);
});
t('論文：只留白名單欄位、列舉和日期不對的丟掉', () => {
  const v = api('r1', 'save', { kind: 'papers', items: [{ id: 'p0001', title: '（假）TURBT 回溯研究', st: '收案中', type: '奇怪類型', due: '明天', irb: '11312-L01', hack: 'x', who: '（假）住院醫師甲' }] });
  const p = v.list[0];
  assert.strictEqual(p.st, '收案中');
  assert.ok(!('type' in p) && !('due' in p) && !('hack' in p));
  assert.strictEqual(p.by, 'r1@example.com');
  assert.ok(p.ts > 0 && p.at === p.ts);
});
t('擋病歷號、電話、身分證字號；DOI、PMID、網址裡的數字不擋', () => {
  throws(() => api('r1', 'save', { kind: 'papers', items: [{ id: 'p0002', title: '病人 12345678 追蹤' }] }), /病人資料/);
  throws(() => api('r1', 'save', { kind: 'data', items: [{ id: 'd0001', title: '（假）資料', note: '聯絡 0912345' }] }), /病人資料/);
  throws(() => api('r1', 'save', { kind: 'ideas', items: [{ id: 'i0001', title: 'A123456789' }] }), /身分證/);
  const v = api('r1', 'save', { kind: 'papers', items: [{ id: 'p0003', title: '（假）已發表', st: '發表', cite: 'Urol Sci 2026. doi:10.1234/abcd.12345678 PMID: 41234567' }] });
  assert.ok(v.list.find(x => x.id === 'p0003').cite.includes('41234567'));
});
t('資料集：目錄欄位、去識別狀態列舉', () => {
  const v = api('r1', 'save', { kind: 'data', items: [{ id: 'd0002', title: '（假）膀胱癌 2015–2024', n: '約 300', vars: '年齡、性別、病理分期', deid: '已去識別', loc: '科內電腦' }] });
  const d = v.list[0];
  assert.strictEqual(d.deid, '已去識別');
  throws(() => api('r1', 'save', { kind: 'data', items: [{ id: 'd0003', n: '3' }] }), /資料集名稱/);
});
t('截止日：網址要 https，不然丟掉', () => {
  const v = api('r1', 'save', { kind: 'dl', items: [{ id: 'l0001', title: '（假）年會摘要', date: '2027-01-15', url: 'javascript:alert(1)' }, { id: 'l0002', title: '（假）特刊', url: 'https://example.com/x' }] });
  assert.ok(!('url' in v.list.find(x => x.id === 'l0001')));
  assert.strictEqual(v.list.find(x => x.id === 'l0002').url, 'https://example.com/x');
});
t('合併：別人剛改過的那筆不覆蓋，回報 stale；刪除留墓碑、清單不顯示', () => {
  const old = api('r1', 'load').papers.find(x => x.id === 'p0001');
  api('vs', 'save', { kind: 'papers', items: [Object.assign({}, old, { st: '分析' })] });
  const v = api('r1', 'save', { kind: 'papers', items: [Object.assign({}, old, { ts: old.ts - 1, st: '撰寫' })] });
  assert.deepStrictEqual(plain(v.stale), ['p0001']);
  assert.strictEqual(v.list.find(x => x.id === 'p0001').st, '分析');
  const cur = v.list.find(x => x.id === 'p0003');
  const w = api('r1', 'save', { kind: 'papers', items: [{ id: 'p0003', ts: cur.ts, del: 1 }] });
  assert.ok(!w.list.find(x => x.id === 'p0003'));
  assert.ok(JSON.parse(store['research/papers']).find(x => x.id === 'p0003').del);
});
t('設定只有管理員能改，連結要 https', () => {
  throws(() => api('r1', 'cfg', { cfg: { note: '（假）' } }), /管理員/);
  throws(() => api('vs', 'cfg', { cfg: { tpl: 'http://x' } }), /https/);
  assert.deepStrictEqual(api('vs', 'cfg', { cfg: { tpl: 'https://drive.google.com/x', note: '（假）公告' } }), { tpl: 'https://drive.google.com/x', note: '（假）公告' });
});
t('Code.gs：research/ 鍵不能公開讀寫、rs.* 接到 Research.gs、Google 網址版有這一頁', () => {
  const code = fs.readFileSync(path.join(ROOT, 'Code.gs'), 'utf8');
  const m = code.match(/PRIVATE_KEY\s*=\s*(\/.+\/)/);
  const re = eval(m[1]);
  assert.ok(re.test('research/papers') && !re.test('meeting/x'));
  assert.ok(/\/\^rs\\\.\/.test[\s\S]{0,200}rsApi_\(b\)/.test(code));
  assert.ok(/research:\s*\['research\.html'/.test(code) && /"research\.html":"research"/.test(code));
  assert.ok(/'Research\.gs'/.test(fs.readFileSync(path.join(ROOT, 'Updater.gs'), 'utf8')));
});

/* ---- 網頁：每個分頁畫得出來 ---- */
const html = fs.readFileSync(path.join(ROOT, 'research.html'), 'utf8');
const main = [...html.matchAll(/<script>([\s\S]*?)<\/script>/g)].map(x => x[1]).pop();
function page(opt) {
  const els = {}, ls = {}, sent = [];
  const el = id => (els[id] = els[id] || { innerHTML: '', textContent: '', value: '', focus() {}, setSelectionRange() {}, scrollIntoView() {} });
  const me = { email: 'r1@example.com', name: '（假）住院醫師甲' };
  const w = {
    console, JSON, Math, Date, Object, Array, String, Number, Promise, Error, RegExp, URL, isFinite, setTimeout: f => f(), encodeURIComponent,
    localStorage: { getItem: k => (k in ls ? ls[k] : null), setItem: (k, v) => { ls[k] = String(v); } },
    location: { hash: opt.hash || '' },
    document: { querySelector: s => el(s.replace(/^#/, '')), querySelectorAll: () => [], addEventListener() {}, createElement: () => ({}) },
    addEventListener() {}, scrollTo() {}, matchMedia: () => ({ matches: false }), navigator: {}, toast() {}, copyText: async () => true, confirm: () => true,
    AUTH: { known: () => true, on: () => true, signedIn: () => !!opt.signed, me: () => me, isAdmin: () => !!opt.admin, badge: () => '', body: o => Object.assign(o, { sess: 'r1' }),
      lockCard: w => 'LOCK:' + w, expired() {}, init: () => new Promise(() => {}) },
    fetch: async (url, o) => { if (/eutils\.ncbi/.test(url)) { sent.push({ pm: url }); return { ok: !(opt.pmFail && /efetch/.test(url)), text: async () => (opt.pmXml || ''), json: async () => (opt.pubmed ? opt.pubmed(url) : { esearchresult: { idlist: [] } }) }; }
      if (!o) { sent.push({ get: url }); return { json: async () => ({ ok: true, value: opt.shared || {} }) }; }
      const b = JSON.parse(o.body); sent.push(b);
      if (/AKfycbz8/.test(url)) return { json: async () => ({ ok: true, value: opt.doc }) };
      try { return { json: async () => ({ ok: true, value: plain(ctx.rsApi_(Object.assign(b, { sess: opt.admin ? 'vs' : 'r1' }))) }) }; } catch (e) { return { json: async () => ({ ok: false, err: e.message }) }; } }
  };
  w.window = w;
  if (opt.past) w.RSPAST = opt.past;
  vm.createContext(w);
  vm.runInContext(main + '\nthis.__={render,load,pmAuto,route,loadDoc,phi,calc,genPrompt,genSkill,AI_STEPS,PAPER_TYPES,SUBMIT_STAGES,setTab:x=>{tab=x},setT:o=>Object.assign(T,o),setEdit:v=>{edit=v},setForm:f=>{form=f},near,topicsOf,topDone,topAct,STAGES,PHASES,stName,stCode,phase,residents,others,parseImp,R:()=>R};', w, { filename: 'research.html' });
  return { w, els, ls, sent, X: w.__, main: () => els.main.innerHTML, tabs: () => els.tabs.innerHTML };
}
const tick = () => new Promise(r => setImmediate(r));

(async () => {
  t('沒登入：IRB、寫作、工具看得到；資料分頁要登入', () => {
    const P = page({ hash: '#papers' });
    assert.ok(/論文進度、資料集目錄要先登入/.test(P.main()));
    for (const k of ['irb', 'write', 'us', 'tools']) { P.X.setTab(k); P.X.render(); assert.ok(!/要先登入/.test(P.main()), k); }
    P.X.setTab('irb'); P.X.render();
    assert.ok(/IRB 草稿產生器/.test(P.main()) && /計畫主持人聲明書/.test(P.main()) && /chimei\.org\.tw/.test(P.main()));
    assert.ok(/範例檔/.test(P.main()));
    assert.ok(/依研究類型：IRB 怎麼送/.test(P.main()) && /免審/.test(P.main()) && /人體生物資料庫收案證明/.test(P.main()) && /href="#types"/.test(P.main()));
    assert.ok(/PTMS 線上送審：一步步/.test(P.main()) && /新增新案審查/.test(P.main()) && /35\. 其他/.test(P.main()) && /「IRB 新案送審」/.test(P.main()) && /href="#ptms"/.test(P.main()));
    assert.ok(/主持人資格/.test(P.main()) && /教育學分查詢/.test(P.main()) && /輻射防護管理委員會核准函/.test(P.main()) && !/分機|@mail\.chimei/.test(P.main()));
    P.X.setTab('us'); P.X.render();
    assert.ok(/Urological Science/.test(P.main()) && !/拍照/.test(P.main()) && /study\.html#bonus/.test(P.main()) && /Paperpal/.test(P.main()));
    assert.ok(/#us/.test(P.tabs()));
    assert.ok(/id="authors"/.test(P.main()) && /Steven K\. Huang¹, Allen W\. Chiu²/.test(P.main()) && /Shin Kong Wu Ho-Su Memorial Hospital/.test(P.main()) && /id="usrev"/.test(P.main()) && /Response to Reviewers/.test(P.main()));
    assert.strictEqual((P.main().match(/data-act="ucopy"/g) || []).length, 2);
    assert.ok(!/備用信箱|密碼是/.test(P.main()));
    P.X.setTab('write'); P.X.render();
    assert.ok(/TriNetX/.test(P.main()) && /統計研究室/.test(P.main()) && /#us/.test(P.main()));
    assert.strictEqual((P.main().match(/data-act="pcopy"/g) || []).length, 6);
    assert.ok(/AI 輔助：一步步示範/.test(P.main()) && /看示範/.test(P.main()));
    assert.strictEqual((P.main().match(/data-act="tcopy"/g) || []).length, 4);
    assert.strictEqual((P.main().match(/data-act="scopy"/g) || []).length, 3);
    for (const k of ['投稿流程：期刊選擇、Submission、Revision', 'JANE', 'Master Journal List', 'Guide for Authors', 'submit revision', 'Major revision', 'proof']) assert.ok(P.main().includes(k), k);
    for (const [, , p] of P.X.SUBMIT_STAGES) assert.ok(/【/.test(p) && !P.X.phi(p) && /不要|查證/.test(p), p.slice(0, 30));
    for (const k of ['病例報告', '病例系列', '回溯世代研究', 'TriNetX', 'CARE', 'PROCESS', 'STROBE', 'RECORD']) assert.ok(P.main().includes(k), k);
    for (const k of ['「依研究類型分類教學」', '「投稿流程」', '「院內研究資源怎麼申請」']) assert.ok(P.main().includes(k), k);
    for (const k of ['Browse Network', 'Query Builder', 'Related Group', 'Number of Instances', 'Compare Outcomes', 'Index Event', 'TriNetX 操作教學']) assert.ok(P.main().includes(k), k);
    for (const [, , p] of P.X.PAPER_TYPES) assert.ok(/【/.test(p) && !P.X.phi(p), p.slice(0, 30));
    assert.ok(/院內研究資源/.test(P.main()) && /病理切片/.test(P.main()) && /癌症登記/.test(P.main()) && /健保資料庫/.test(P.main()) && /衛生福利資料科學中心/.test(P.main()));
    for (const u of ['sub.chimei.org.tw/54000/index.php/download/27-d06', 'sub.chimei.org.tw/54000/index.php/nbct/nbct03', 'sub.chimei.org.tw/54020/index.php/download/10-download', 'sub.chimei.org.tw/54020/index.php/download/17-trinetx']) assert.ok(P.main().includes('href="https://' + u + '"'), u);
    assert.ok(/檢體暨資訊提領表/.test(P.main()) && /專案規格書/.test(P.main()) && /院內研究計畫補助/.test(P.main()) && /TriNetX 帳號申請表單/.test(P.main()) && (P.main().match(/docs\.google\.com\/forms/g) || []).length === 1 && !/forms\.gle|分機/.test(P.main()));
    for (const [, , p, ex] of P.X.AI_STEPS) assert.ok(/【/.test(p) && !P.X.phi(p) && !P.X.phi(ex) && /範例/.test(ex), p.slice(0, 30));
    P.X.setTab('notion'); P.X.render();
    assert.ok(/shengmin\.notion\.site\/208297bd59bd801fa470f96a86fc1da3/.test(P.main()));
    assert.ok(/科務入口/.test(P.tabs()));
  });
  t('#types、#res 直接開寫作分頁', () => {
    { const Q = page({ hash: '#ptms' }); assert.ok(/PTMS 線上送審/.test(Q.main()) && /IRB 草稿產生器/.test(Q.main())); }
    { const Q = page({ hash: '#submit' }); assert.ok(/投稿流程/.test(Q.main()) && /依研究類型分類教學/.test(Q.main())); }
    for (const h of ['#types', '#res']) { const Q = page({ hash: h }); assert.ok(/依研究類型分類教學/.test(Q.main()) && /院內研究資源/.test(Q.main()), h); }
  });
  const P = page({ hash: '#home', signed: 1, admin: 1 });
  await P.X.load(); await tick();
  t('登入後：首頁、進度、資料集、構想、成果都畫得出來', () => {
    assert.ok(/接下來 60 天/.test(P.main()) && /管理員設定/.test(P.main()), P.main().slice(0, 300));
    assert.ok(/（假）公告/.test(P.main()));
    P.X.setTab('papers'); P.X.render();
    assert.ok(/TURBT 回溯研究/.test(P.main()) && /class="prog"/.test(P.main()));
    P.X.setTab('data'); P.X.render();
    assert.ok(/膀胱癌 2015–2024/.test(P.main()) && /只登錄目錄/.test(P.main()));
    P.X.setTab('ideas'); P.X.render();
    assert.ok(/年會摘要/.test(P.main()));
    P.X.setTab('wins'); P.X.render();
    assert.ok(/已接受、發表的論文/.test(P.main()));
  });
  {
    const soon = new Date(Date.now() + 20 * 864e5).toISOString().slice(0, 10);
    const shared = {
      'common/people': { people: [{ id: 'r1', n: '甲', full: '（假）住院醫師甲', role: 'R', on: true }, { id: 'v1', n: '乙', full: '（假）主治乙', role: 'VS', on: true }, { id: 'x', n: '丙', full: '（假）已離開丙', role: 'R', on: false }] },
      'meeting/cal': { items: [{ kind: '醫學會', title: '（假）AUA 年會', d: '2099-05-01', ck: 'aua' }, { kind: '投稿截止', title: '（假）AUA 年會 投稿截止', d: soon, ck: 'aua', url: 'https://example.com/aua' }, { kind: '投稿截止', title: '（假）年會摘要', d: '2099-01-15' }] },
      'meeting/plan': { subs: [{ id: 's1', ck: 'aua', conf: '（假）AUA 年會', who: '（假）住院醫師甲', sup: '（假）主治乙', title: '（假）TURBT 摘要', st: '接受－壁報' }, { id: 's2', ck: 'aua', conf: '（假）AUA 年會', who: '（假）住院醫師甲', title: '（假）沒上', st: '未錄取' }, { id: 's3', ck: 'aua', title: '（假）刪掉的', del: 1 }] }
    };
    const S = page({ hash: '#ideas', signed: 1, shared });
    await S.X.load(); await tick(); await tick();
    t('科內共用資料：讀名冊、行事曆醫學會截止、科會投稿狀況（公開鍵），不用再登錄一次', () => {
      const g = S.sent.find(b => b.get);
      assert.ok(g && /keys=common%2Fpeople%2Cmeeting%2Fcal%2Cmeeting%2Fplan/.test(g.get), JSON.stringify(S.sent));
      S.X.setTab('ideas'); S.X.render();
      assert.ok(/（假）AUA 年會 投稿截止/.test(S.main()) && /行事曆自動/.test(S.main()) && /科會已登記 2 篇投稿/.test(S.main()) && /meeting\.html#subs/.test(S.main()), S.main());
      assert.strictEqual((S.main().match(/（假）年會摘要/g) || []).length, 1, '自己登錄過同名的截止日就不重複');
      S.X.setTab('home'); S.X.render();
      assert.ok(/（假）AUA 年會 投稿截止/.test(S.main()) && /科會登記 2 篇/.test(S.main()));
      S.X.setTab('wins'); S.X.render();
      assert.ok(/醫學會報告/.test(S.main()) && /（假）TURBT 摘要/.test(S.main()) && !/（假）沒上/.test(S.main()) && !/刪掉的/.test(S.main()));
      S.X.setTab('papers'); S.X.setEdit(true); S.X.render();
      assert.ok(!/datalist/.test(S.main()));
    });
    t('每位住院醫師的進度：學會報告和論文合成一題，未發表的進行中、發表的進成就', () => {
      const { near, topicsOf, R } = S.X, who = { full: '（假）住院醫師甲', n: '甲' };
      assert.ok(near('Longitudinal Hormone Dynamics, Depth, and Impact of Recovery', 'Longitudinal Hormone Dynamics and the Impact of Recovery in Disease'));
      assert.ok(!near('A Rare Case Report of Kidney Tumor', 'A Rare Case Report of Bladder Stone') && !near('', ''));
      const keep = R().papers, base = topicsOf(who).length;
      assert.ok(topicsOf(who).some(t => !t.p && t.title === '（假）TURBT 摘要'));
      R().papers = keep.concat({ id: 'px', title: '（假）中文題目', abs: '（假）TURBT 摘要', who: '（假）住院醫師甲', st: '發表' });
      assert.strictEqual(topicsOf(who).length, base, '同一題不重複算');
      const x = topicsOf(who).find(t => t.p && t.p.id === 'px'); assert.strictEqual(x.subs.length, 1);
      S.X.setTab('papers'); S.X.render();
      assert.ok(/每位住院醫師的進度/.test(S.main()) && /成就 1/.test(S.main()) && /登錄成論文/.test(S.main()) && !/已離開/.test(S.main()));
      S.X.setTab('wins'); S.X.render();
      assert.ok(/每位住院醫師的篇數/.test(S.main()) && /（假）中文題目/.test(S.main()));
      R().papers = keep;
      S.X.setTab('irb'); S.X.render();
      assert.ok(/不用付費/.test(S.main()) && /院內課程免費/.test(S.main()) && /建議寫同一個人/.test(S.main()));
      S.X.setTab('papers'); S.X.render();
    });
    const T = '（假）Alpha Beta Gamma Delta Outcome', U = '（假）Kidney Stone Laser Trial';
    const past = { src: { '（假）TUA 年會 2024': 'https://example.com/tua' }, items: [
      { id: 'past-1', who: '（假）住院醫師甲', title: T, at: [['（假）TUA 年會 2024', '口頭 PD01'], ['（假）UAA 2024', '已投稿，是否報告待確認']], note: '（假）備註' },
      { id: 'past-2', who: '（假）住院醫師甲', title: U, at: [['（假）UAA 2023', '海報']], pub: { t: '（假）Laser for Kidney Stone', cite: 'Fake J 2023;1:1. doi:10.1234/fake.1', doi: '10.1234/fake.1', au: ['（假）別人', '（假）住院醫師甲'] } },
      { id: 'past-3', who: '（假）住院醫師甲', title: '（假）TURBT 摘要', at: [['（假）JUA 2023', '口頭']] },
      { id: 'past-4', who: '（假）離開的人', title: '（假）Bladder Rupture Rare Event Story', at: [['（假）TUA 年會 2024', '海報']] }] };
    const Z = page({ hash: '#papers', signed: 1, shared, past });
    await Z.X.load(); await tick(); await tick();
    t('過去的學會題目：沒刊登的進行中、有刊登的成就，和已登記的同題合併', () => {
      const { topicsOf, topDone, topAct, R } = Z.X, who = { full: '（假）住院醫師甲', n: '甲' }, f = x => topicsOf(who).find(t => t.subs.some(s => s.id === x));
      assert.ok(topAct(f('past-1')) && !topDone(f('past-1')) && f('past-1').subs.length === 2);
      assert.ok(topDone(f('past-2')) && !topAct(f('past-2')));
      assert.ok(f('past-3').subs.some(s => s.id === 's1'), '和科會登記的同一題合併');
      const A1 = 'Longitudinal Testosterone Dynamics, Castration Depth, and the Prognostic Impact of Testosterone Recovery in High-Risk Metastatic Hormone-Sensitive Prostate Cancer', A2 = 'Predictive Factors for Treatment Outcomes in Metastatic Hormone-Sensitive Prostate Cancer';
      assert.ok(!Z.X.near(A1, A2, .7), '同一種癌症的不同研究不能合併');
      Z.X.setEdit(true); Z.X.render();
      assert.ok(/報告過，沒查到刊登/.test(Z.main()) && /href="https:\/\/example\.com\/tua"/.test(Z.main()) && /（假）備註/.test(Z.main()) && /（假）離開的人/.test(Z.main()) && /data-id="past-1"/.test(Z.main()));
      Z.X.setTab('wins'); Z.X.render();
      assert.ok(/（假）Laser for Kidney Stone/.test(Z.main()) && /doi\.org\/10\.1234\/fake\.1/.test(Z.main()) && /第一作者 （假）別人/.test(Z.main()) && /2023（1）/.test(Z.main()));
      const keep = R().papers;
      R().papers = keep.concat({ id: 'pz', title: '（假）中文', cite: 'doi:10.1234/FAKE.1', who: '（假）住院醫師甲', st: '發表' }); Z.X.render();
      assert.ok(!/（假）Laser for Kidney Stone/.test(Z.main()), '目錄已有同一篇就不重複列');
      assert.strictEqual(f('past-2').p.id, 'pz');
      R().papers = keep.concat({ id: 'py', title: T, who: '（假）住院醫師甲', st: '暫停' });
      assert.ok(!topAct(f('past-1')), '登錄成暫停就不算進行中');
      R().papers = keep;
    });
    {
      const sh = plain(shared); sh['common/people'].people.push({ id: 'aw', n: '丁丁', full: '（假）停用丁丁', role: 'R', lv: 'R1', on: false }, { id: 'aw2', n: '戊戊', full: '（假）停用戊戊', role: 'R', lv: 'R1', on: false });
      sh['meeting/plan'].subs.push({ id: 's9', ck: 'aua', conf: '（假）AUA 年會', who: '（假）停用丁丁', title: '（假）Prostate Abscess Drainage Story', st: '已投稿' });
      const past2 = { src: {}, corr: {}, cf: {}, items: [{ id: 'past-9', who: '（假）離開的人', title: '（假）Renal Tumor Freeze', at: [], pub: { t: '（假）Renal Tumor Freeze', cite: 'Fake J 2024. doi:10.1234/fake.9', doi: '10.1234/fake.9', au: ['（假）離開的人', '（假）住院醫師甲'] } }] };
      const Y = page({ hash: '#papers', signed: 1, shared: sh, past: past2 }); await Y.X.load(); await tick(); await tick();
      t('名冊停用但科會有投稿的住院醫師列入主名單；共同作者的論文也算成就', () => {
        const R0 = Y.X.residents().map(p => p.n); assert.ok(R0.includes('丁丁') && !R0.includes('戊戊'), R0.join());
        assert.ok(!Y.X.others(1).some(p => /丁丁/.test(p.n)));
        assert.ok(Y.X.topicsOf({ full: '（假）住院醫師甲', n: '甲' }).some(t => Y.X.topDone(t) && t.pub && t.pub.doi === '10.1234/fake.9'));
        Y.X.setTab('wins'); Y.X.render(); assert.ok(/共同作者 （假）住院醫師甲/.test(Y.main()) && !/🎤 ・/.test(Y.main()));
        const row = m => (m.match(/<tr><td><b>[^<]*住院醫師甲[\s\S]*?<\/tr>/) || [''])[0].replace(/<[^>]+>/g, '|').replace(/\|+/g, '|');
        const k2 = Y.X.R().papers; Y.X.R().papers = [{ id: 'q1', title: '（假）自己的', who: '（假）住院醫師甲', st: '接受' }]; Y.X.render();
        assert.ok(/\|1\|0\|1\|1\|/.test(row(Y.main())), '第一 1、通訊 0、合計 1、其他掛名 1：' + row(Y.main()));
        assert.ok(/通訊作者查不到的 2 篇/.test(Y.main()));
        Y.w.RSPAST.corr['10.1234/fake.9'] = ['（假）住院醫師甲']; Y.X.render();
        assert.ok(/\|1\|1\|2\|0\|/.test(row(Y.main())), row(Y.main()));
        Y.w.RSPAST.cf['10.1234/fake.9'] = ['（假）離開的人', '（假）住院醫師甲']; Y.X.render();
        assert.ok(/\|2\|1\|2\|0\|/.test(row(Y.main())), '共同第一作者也算第一：' + row(Y.main())); Y.X.R().papers = k2;
      });
      t('貼上匯入：相近的更新、其他新增，格式錯和像病人資料的擋下', () => {
        const { parseImp, R } = Y.X, keep = R().papers;
        R().papers = [{ id: 'old1', title: 'Alpha Beta Gamma Delta', who: '（假）住院醫師甲', st: '投稿', irb: 'IRB-1', ts: 5 }];
        const v = parseImp('負責人｜（假）住院醫師甲\n修稿｜Alpha Beta Gamma Delta Study｜（假）期刊｜月底回覆\n撰寫｜（假）新的一篇｜｜｜病例報告｜Kidney Abstract');
        assert.deepStrictEqual(plain(v.bad), []);
        assert.ok(v.items[0].x.id === 'old1' && v.items[0].x.st === '修稿' && v.items[0].x.irb === 'IRB-1' && v.items[0].x.ts === 5);
        assert.ok(!v.items[1].old && v.items[1].x.type === '病例報告' && v.items[1].x.abs === 'Kidney Abstract' && !v.items[1].x.journal);
        const m = parseImp('負責人｜甲甲\n撰寫｜（假）一\n負責人｜乙乙\n分析｜（假）二'); assert.deepStrictEqual(plain(m.items.map(i => i.x.who)), ['甲甲', '乙乙']);
        assert.strictEqual(parseImp('撰寫｜（假）一\n負責人｜乙乙\n分析｜（假）二').bad.length, 1);
        assert.deepStrictEqual(plain(parseImp('負責人｜甲甲\n有題目｜（假）一\n開始收案｜（假）二\n統計中｜（假）三\n撰寫中｜（假）四\n投稿中｜（假）五').items.map(i => i.x.st)), ['構想', '收案中', '分析', '撰寫', '投稿']);
        assert.strictEqual(parseImp('撰寫｜x').bad.length, 1); assert.strictEqual(parseImp('負責人｜甲甲\n亂寫｜x').bad.length, 1);
        assert.ok(/病歷號/.test(parseImp('負責人｜甲甲\n撰寫｜病人 12345678').bad[0]));
        R().papers = keep;
      });
    t('階段：每個存的值都有顯示名稱、換得回來，依階段分組', () => {
      const { STAGES, PHASES, stName, stCode, phase, R } = Y.X;
      assert.deepStrictEqual(plain(PHASES.flatMap(p => p.slice(1)).concat('暫停')), plain(STAGES));
      STAGES.forEach(s => assert.strictEqual(stCode(stName(s)), s));
      assert.ok(phase('IRB 送審') === 'IRB 申請中' && phase('分析') === '統計中' && phase('') === '還沒填階段' && stCode('亂寫') === '');
      const keep = R().papers; R().papers = [{ id: 'g1', title: '（假）分組用題目', who: '（假）住院醫師甲', st: '分析' }];
      Y.X.setTab('papers'); Y.X.render(); assert.ok(/<h3>統計中（1）/.test(Y.main()) && /data-pf="g:統計中"/.test(Y.main())); R().papers = keep;
    });
    }
    t('research-past.js：欄位齊全、id 不重複、沒有像病人資料的數字', () => {
      const w = { window: {} }; vm.runInNewContext(fs.readFileSync(path.join(ROOT, 'research-past.js'), 'utf8'), w);
      const { src, items, cf, us } = w.window.RSPAST; assert.ok(items.length > 50);
      for (const k in cf) assert.ok(Array.isArray(cf[k]) && cf[k].length !== 1, '共同第一作者要列全部：' + k);
      for (const k in us) assert.ok(Number.isInteger(us[k]) && us[k] >= 0, k);
      assert.strictEqual(new Set(items.map(x => x.id)).size, items.length);
      for (const x of items) {
        assert.ok(x.who && x.title && !/@@/.test(x.title) && (x.at.length || x.pub) && x.at.every(a => a.length === 2 && (!/^TUA/.test(a[0]) || src[a[0]])), x.id);
        if (x.pub) assert.ok(x.pub.t && /^10\.\d+\//.test(x.pub.doi) && x.pub.cite.includes(x.pub.doi) && x.pub.au.length && /\b20\d\d\b/.test(x.pub.cite), x.id);
        assert.ok(!Z.X.phi(x.title) && !Z.X.phi(x.note || ''), x.id);
      }
    });
    t('表單：負責人從名冊選（只列在職）、指導主治只列主治', () => {
      S.X.setForm({ kind: 'papers', x: { id: '', st: '構想' } }); S.X.render();
      const m = S.main();
      assert.ok(/data-f="who"[^>]*list="rppl"/.test(m) && /data-f="vs"[^>]*list="rvs"/.test(m), m);
      const rppl = m.match(/<datalist id="rppl">([\s\S]*?)<\/datalist>/)[1], rvs = m.match(/<datalist id="rvs">([\s\S]*?)<\/datalist>/)[1];
      assert.ok(/住院醫師甲/.test(rppl) && /主治乙/.test(rppl) && !/已離開/.test(rppl));
      assert.ok(/主治乙/.test(rvs) && !/住院醫師甲/.test(rvs));
      S.X.setForm(null);
    });
  }
  {
    api('r1', 'save', { kind: 'papers', items: [{ id: 'pm001', title: 'Fake ureteral stent outcomes after ureteroscopy', st: '投稿', who: '（假）住院醫師甲', journal: 'Urol Sci' },
      { id: 'pm002', title: 'Fake old listed paper on BCG', st: '發表', cite: 'PMID: 40000003' }] });
    const SUM = { '40000001': { uid: '40000001', title: 'Fake ureteral stent outcomes after ureteroscopy.', source: 'Urol Sci', pubdate: '2026 Nov', articleids: [{ idtype: 'doi', value: '10.1234/fake.1' }], authors: [{ name: 'Jia A' }] },
      '40000002': { uid: '40000002', title: 'Fake new department paper on HIFU', source: 'BJU Int', pubdate: '2026', articleids: [], authors: [{ name: 'Yi B' }, { name: 'Jia A' }] },
      '40000003': { uid: '40000003', title: 'Fake old listed paper on BCG', source: 'J Urol', pubdate: '2025', articleids: [], authors: [] },
      '40000004': { uid: '40000004', title: 'Fake attending only paper', source: 'Eur Urol', pubdate: '2025', articleids: [], authors: [] },
      '40000005': { uid: '40000005', title: 'Fake nephrology paper', source: 'Kidney', pubdate: '2025', articleids: [], authors: [] } };
    const CM = 'Department of Urology, Chi Mei Medical Center, Tainan, Taiwan.', au = (l, f, ...a) => `<Author ValidYN="Y"><LastName>${l}</LastName><ForeName>${f}</ForeName>${a.map(x => `<AffiliationInfo><Affiliation>${x}</Affiliation></AffiliationInfo>`).join('')}</Author>`;
    const art = (id, ...a) => `<PubmedArticle><MedlineCitation><PMID Version="1">${id}</PMID><AuthorList>${a.join('')}</AuthorList></MedlineCitation></PubmedArticle>`;
    const pmXml = art('40000001', au('Fake', 'Jia-A', CM)) + art('40000002', au('Boss', 'Big', CM), au('Fake', 'Jia-A', CM)) + art('40000003', au('Fake', 'Jia-A', CM)) + art('40000004', au('Boss', 'Big', 'Department of Surgery, Chi Mei Medical Center. fake@example.com')) +
      art('40000005', au('Kid', 'Ney', 'Department of Nephrology, Chi Mei Medical Center'), au('Oth', 'Er', 'Department of Urology, Other Hospital'), au('Neu', 'Ro', 'Department of Neurology, Chi Mei Medical Center'));
    const past = { src: {}, items: [], en: { '（假）住院醫師甲': ['Fake,Jia-A'], '（假）主治乙': ['Boss,Big'] } };
    const sh = { 'common/people': { people: [{ id: 'a', n: '甲甲', full: '（假）住院醫師甲', role: 'R', lv: 'R3' }, { id: 'vsb', n: '主治乙', full: '（假）主治乙', role: 'VS' }] } };
    const pubmed = url => {
      const u = new URL(url), term = u.searchParams.get('term') || '';
      if (/esearch/.test(url)) return { esearchresult: { idlist: /\[Title\]/.test(term) ? ['40000001'] : /Chi Mei\[ad\]/.test(term) ? ['40000001', '40000002', '40000003', '40000004', '40000005'] : [] } };
      const ids = u.searchParams.get('id').split(','); const result = { uids: ids }; ids.forEach(i => result[i] = SUM[i]); return { result };
    };
    const Q = page({ hash: '#papers', signed: 1, pubmed, pmXml, past, shared: sh });
    await Q.X.load(); for (let i = 0; i < 20; i++) await tick();
    t('PubMed：我投稿中的論文被收錄，自動改成「發表」並填 PMID、DOI', () => {
      const p = Q.X.R().papers.find(x => x.id === 'pm001');
      assert.strictEqual(p.st, '發表'); assert.ok(/PMID: 40000001/.test(p.cite) && /10\.1234\/fake\.1/.test(p.cite), p.cite);
      assert.ok(Q.sent.some(x => x.pm && /Chi%20Mei%5Bad%5D|Chi\+Mei%5Bad%5D|Chi Mei/.test(decodeURIComponent(x.pm))));
    });
    t('PubMed：本科還沒在目錄的論文列出來，一鍵加入；已在目錄的不列', () => {
      Q.X.setTab('papers'); Q.X.render();
      const m = Q.main();
      assert.ok(/PubMed 上本科的論文/.test(m) && /Fake new department paper on HIFU/.test(m) && /data-act="pmadd" data-id="40000002"/.test(m), m.slice(0, 600));
      assert.ok(!/data-id="40000003"/.test(m) && !/data-id="40000001"/.test(m), '已在目錄、剛改成發表的不再列');
    });
    t('PubMed：只有主治掛名的不列，放成就統計；別科和別院合寫的不算本科', () => {
      Q.X.setTab('papers'); Q.X.render(); const m = Q.main();
      assert.ok(!/data-id="40000004"/.test(m) && !/data-id="40000005"/.test(m) && /（假）住院醫師甲（第 2 作者）/.test(m));
      Q.X.setTab('wins'); Q.X.render(); const w = Q.main();
      assert.ok(/主治醫師的論文/.test(w) && /（假）主治乙<\/b><\/td><td>2<\/td><td>1<\/td><td><b>2<\/b><\/td><td class="muted">0</.test(w), w.slice(0, 1500));
      assert.ok(/Fake attending only paper/.test(w) && !/Fake nephrology paper/.test(w) && /通訊作者查不到的 1 篇/.test(w) && /（假）主治乙（第一、通訊）/.test(w));
      assert.ok(!/fake@example/.test(JSON.stringify(Q.ls)), 'email 不存');
    });
    {
      const F = page({ hash: '#papers', signed: 1, pubmed, pmXml, past, shared: sh, pmFail: 1 }); await F.X.load(); for (let i = 0; i < 20; i++) await tick();
      t('PubMed 查作者失敗：不列、不當成今天查過，下次再試', () => {
        assert.ok(!/PubMed 上本科的論文/.test(F.main())); const n0 = F.sent.filter(x => x.pm).length; F.X.pmAuto(); assert.ok(F.sent.filter(x => x.pm).length > n0);
      });
    }
    t('PubMed 一天只查一次', () => {
      const n0 = Q.sent.filter(x => x.pm).length; Q.X.pmAuto();
      assert.strictEqual(Q.sent.filter(x => x.pm).length, n0);
    });
  }
  t('編輯模式才有新增按鈕', () => {
    P.X.setTab('papers'); P.X.setEdit(false); P.X.render();
    assert.ok(!/data-new/.test(P.main()));
    P.X.setEdit(true); P.X.render();
    assert.ok(/data-new="papers"/.test(P.main()) && /data-ed="papers"/.test(P.main()));
  });
  t('前端也擋病人資料（和後端同一套規則）', () => {
    assert.ok(P.X.phi('病人 12345678'));
    assert.ok(P.X.phi('A123456789'));
    assert.ok(!P.X.phi('doi:10.1016/j.eururo.2024.12345678 PMID: 41234567 https://x.org/12345678'));
    assert.ok(!P.X.phi('2015–2024，約 300 人'));
  });
  t('IRB 草稿產生器：提示詞有規則和填的資訊，SKILL.md 有名稱和說明', () => {
    const p = P.X.genPrompt();
    assert.ok(/不要編造/.test(p) && /計畫書/.test(p));
    const s = P.X.genSkill();
    assert.ok(/^---\nname: chimei-irb-draft\ndescription: .+\n---/.test(s));
    assert.ok(/病歷資料收集說明書/.test(s) && /不要幫使用者送出 IRB/.test(s));
  });
  t('樣本數：兩組比例 30% vs 15%、α 0.05、power 0.8 約每組 121 人', () => {
    P.X.setT({ mode: 'p2', alpha: 0.05, power: 0.8, p1: 0.3, p2: 0.15 });
    assert.ok(/每組 <b>121<\/b>/.test(P.X.calc()), P.X.calc());
    P.X.setT({ mode: 'p1', p: 0.5, d: 0.05 });
    assert.ok(/<b>385<\/b>/.test(P.X.calc()), P.X.calc());
    P.X.setT({ mode: 'epv', vars: 5, events: 37 });
    assert.ok(/<b>50<\/b>/.test(P.X.calc()) && /<b>3<\/b>/.test(P.X.calc()));
  });
  const doc = { id: '208297bd59bd801fa470f96a86fc1da3', title: '（假）研究教學', edited: '2026-12-01T00:00:00Z', blocks: [
    { t: 'h1', r: [{ s: '（假）第一章' }] }, { t: 'p', r: [{ s: '粗體', b: 1 }, { s: '連結', h: 'https://example.com' }] },
    { t: 'ul', r: [{ s: '甲' }] }, { t: 'ul', r: [{ s: '乙' }], k: [{ t: 'p', r: [{ s: '子項' }] }] }, { t: 'page', id: 'abcdefabcdefabcdefabcdefabcdefab', s: '（假）子頁' },
    { t: 'table', head: true, rows: [['欄', '值'], ['<b>', 'x']] }, { t: 'tg', r: [{ s: '展開' }], k: [{ t: 'p', r: [{ s: '裡面' }] }] }] };
  const Q = page({ hash: '#notion', signed: 1, doc });
  Q.X.route(); await tick(); await tick();
  t('科內教學：讀筆記程式的 research_doc，Notion 區塊轉成網頁、子頁可以點', () => {
    assert.ok(Q.sent.some(b => b.op === 'research_doc' && b.id === '208297bd59bd801fa470f96a86fc1da3'));
    const h = Q.main();
    assert.ok(/<h2>（假）第一章<\/h2>/.test(h) && /<b>粗體<\/b>/.test(h) && /href="https:\/\/example\.com"/.test(h));
    assert.ok(/<ul><li>甲<\/li><li>乙<p>子項<\/p><\/li><\/ul>/.test(h), h);
    assert.ok(/data-doc="abcdefabcdefabcdefabcdefabcdefab"/.test(h) && /&lt;b&gt;/.test(h) && /<details><summary>展開/.test(h));
  });
  console.log('\n全部通過（' + n + ' 項）');
})().catch(e => { console.error(e); process.exit(1); });
