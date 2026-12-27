// 專科讀書「加分」：按「帶入我的成果」從研究論文（rs.load）與科會投稿狀況（meeting/plan）帶入自己的論文與會議報告。
// 用 jsdom（沒有就略過），後端回應是假的，全部假資料，不連網。用法：node test/study-bonus-import-test.js
const path = require('path'), fs = require('fs'), assert = require('assert');
let JSDOM, ResourceLoader;
try { ({ JSDOM, ResourceLoader } = require('jsdom')); } catch (e) { console.log('（沒有 jsdom，略過加分帶入測試）'); process.exit(0); }
const root = path.join(__dirname, '..'), HOST = 'https://uro.test/';
const sleep = ms => new Promise(r => setTimeout(r, ms));
class Local extends ResourceLoader {
  fetch(url) {
    if (!url.startsWith(HOST)) return null;
    const f = path.join(root, decodeURIComponent(new URL(url).pathname.slice(1)));
    if (!f.startsWith(root) || !fs.existsSync(f)) return null;
    const p = Promise.resolve(fs.readFileSync(f)); p.abort = () => {}; return p;
  }
}
const people = { people: [{ id: 'p1', n: '小明', full: '王小明', on: true, role: 'R', lv: 'R4' }, { id: 'p2', n: '大華', full: '李大華', on: true }] };
const plan = { subs: [{ id: 's1', conf: 'AUA 2026', who: '小明', title: 'Fake AUA talk', st: '接受－口頭' }, { id: 's2', conf: 'TUA 半年會', who: '小明', title: 'Fake TUA poster', st: '接受－壁報' },
  { id: 's3', conf: 'EAU26', who: '大華', title: 'Other person', st: '接受－壁報' }, { id: 's4', conf: 'EAU26', who: '小明', title: 'Waiting', st: '已投稿' }] };
const papers = [{ id: 'a', title: 'Fake published paper', who: '王小明', st: '發表', journal: 'Fake Journal', cite: '' },
  { id: 'd', title: 'Middle author paper', who: '王小明', st: '發表', journal: 'Fake J', cite: 'Fake J 2025. PMID: 11111111 doi:10.5555/mid' },
  { id: 'b', title: 'Someone else', who: '李大華', st: '發表' }, { id: 'c', title: 'Still writing', who: '王小明', st: '撰寫' }];
(async () => {
  const calls = [];
  const dom = await new Promise(res => {
    const d = new JSDOM(fs.readFileSync(path.join(root, 'study.html'), 'utf8'), {
      url: HOST + 'study.html#bonus', runScripts: 'dangerously', resources: new Local(), pretendToBeVisual: true,
      beforeParse(w) {
        w.localStorage.setItem('or:auth', JSON.stringify({ token: 'sess1', exp: Date.now() + 864e5, me: { email: 'r3@example.com', name: '測試', ok: true, prefs: { me: 'p1' } } }));
        w.localStorage.setItem('or:authcfg', JSON.stringify({ on: true, client: 'fake' }));
        w.RSPAST = { items: [], en: { 王小明: ['Wang,Hsiao-Ming'] }, corr: { 11111111: [] } };
        w.TextEncoder = TextEncoder; w.TextDecoder = TextDecoder; w.confirm = () => true; w.alert = () => {}; w.scrollTo = () => {};
        w.matchMedia = () => ({ matches: false, addEventListener() {}, removeEventListener() {} });
        w.fetch = async (u, o) => {
          const url = new URL(String(u), HOST), body = o && o.body ? JSON.parse(o.body) : null;
          if (url.href.startsWith(HOST)) return { ok: false, status: 404, json: async () => ({}), arrayBuffer: async () => new ArrayBuffer(0) };
          calls.push(body ? body.action : url.searchParams.get('action') || url.searchParams.get('keys') || url.searchParams.get('key'));
          let j = { ok: true, value: {} };
          if (/eutils/.test(url.host)) { const res = /esearch/.test(url.pathname) ? { esearchresult: { idlist: ['11111111'] } } : { result: { 11111111: { title: 'Middle author paper', source: 'Fake J', pubdate: '2025', authors: [{ name: 'Lee A' }, { name: 'Wang HM' }, { name: 'Wu B' }], articleids: [{ idtype: 'doi', value: '10.5555/mid' }] } } }; return { ok: true, status: 200, json: async () => res } }
          if (url.searchParams.get('action') === 'authcfg') j = { ok: true, value: { on: true, client: 'fake' } };
          else if (url.searchParams.get('action') === 'me') j = { ok: true, value: { email: 'r3@example.com', name: '測試', ok: true, prefs: { me: 'p1' } } };
          else if (url.searchParams.get('keys')) j = { ok: true, value: { 'common/people': people, 'meeting/plan': plan } };
          else if (body && body.action === 'rs.load') j = { ok: true, value: { papers } };
          else if (body) j = { ok: false, err: 'fake' };
          return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(j)) };
        };
      }
    });
    d.window.addEventListener('load', () => res(d));
  });
  const w = dom.window, $ = s => w.document.querySelector(s);
  for (let i = 0; i < 50 && !$('[data-b=imp]'); i++) await sleep(20);
  assert.ok($('[data-b=imp]'), '加分頁有「帶入我的成果」');
  $('[data-b=imp]').click();
  for (let i = 0; i < 100 && !/帶入 \d+ 篇/.test($('#main').textContent); i++) await sleep(20);
  const BS = JSON.parse(w.localStorage.getItem('study:bonus'));
  assert.deepStrictEqual(BS.items.map(x => [x.sec, x.mode == null ? x.kind : x.mode, x.title]),
    [['journal', 0, 'Fake published paper'], ['intl', 0, 'Fake AUA talk'], ['local', 1, 'Fake TUA poster']], JSON.stringify(BS.items));
  assert.ok(/帶入 1 篇論文、2 場會議報告/.test($('#main').textContent));
  assert.ok(/1 篇你不是第一或通訊作者，沒有帶入/.test($('#main').textContent), '不是第一或通訊作者的要說沒帶入');
  assert.ok(/從研究論文帶入，請確認類別/.test($('#main').textContent) && /從科會投稿狀況帶入/.test($('#main').textContent));
  assert.ok(calls.includes('rs.load') && calls.includes('common/people,meeting/plan'), calls.join());
  console.log('✓ 帶入自己已發表的論文、已錄取的 AUA 口頭與 TUA 壁報，別人的和還沒錄取的不帶');
  $('[data-b=imp]').click();
  for (let i = 0; i < 100 && !/沒有新的可以帶/.test($('#main').textContent); i++) await sleep(20);
  assert.strictEqual(JSON.parse(w.localStorage.getItem('study:bonus')).items.length, 3, '再按一次不重複');
  console.log('✓ 再按一次不會重複');
  for (let i = 0; i < 100 && !$('[data-b=bbo]'); i++) await sleep(20);
  $('[data-b=bbo]').click(); await sleep(30);
  const bt = $('.bbd').textContent;
  assert.ok(/Middle author paper/.test(bt) && /第 2 作者（共 3 位），不是第一或通訊作者，不計分/.test(bt), bt);
  assert.deepStrictEqual(JSON.parse(w.localStorage.getItem('study:bbau')), { 11111111: ['Lee A', 'Wang HM', 'Wu B'] }, '作者記在本機，下次不用再查');
  console.log('✓ 大家目前的加分：不是第一或通訊作者的列出來、不計分');
  w.close();
  console.log('\n全部通過（3 項）');
})().catch(e => { console.error(e); process.exit(1); });
