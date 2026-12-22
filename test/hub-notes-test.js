// 科務入口「📝 筆記」頁（hub.html#notes）瀏覽器測試：檔案類型自動判斷、上傳與續傳、筆記清單篩選、管理分頁只給管理員。假資料、不連網。
// 用法：node test/hub-notes-test.js（SHOT=資料夾 會另存畫面）
const assert = require('assert'), hub = require('./hub-env.js');
hub(async ({ p, B, errs, ctx }) => {
  p.setDefaultTimeout(6000); let admin = false, calls = [], failCommit = 1, n = 0;
  const E = 'r1@example.com', now = new Date(), Y = now.getFullYear();
  const notes = Array.from({ length: 14 }, (_, i) => ({ title: ['假課程：攝護腺肥大的藥物治療', '假 Chapter 12 腎臟生理', '假論文導讀'][i % 3] + ' ' + (i + 1), date: `${Y}-11-${String(28 - i).padStart(2, '0')}`, made: '', speaker: i % 3 ? '' : '測試講者', tags: i % 3 ? '' : '排尿障礙與婦女泌尿', type: ['VS lecture', '', 'Journal reading'][i % 3], kind: ['audio', 'textbook', 'audio'][i % 3], mine: i === 1, links: { dept: 'https://notion.example/d' + i } }));
  notes[2].title = '<img src=x onerror=window.XSS=1>假標題';
  const V = { whoami: () => ({ owner: 'bot@example.com', pickerKey: 'k', browse: true, types: [{ key: 'vs', name: 'VS lecture' }, { key: 'south', name: '假南區月會' }] }),
    status: () => ({ paused: admin, lastError: '假錯誤', until: '', engine: 'gemini', models: [], current: { name: '假錄音.m4a', stage: '整理筆記', progress: '場次 1/2，第 3/8 段', pct: 46, fails: 0, mine: true }, queue: [{ name: '假投影片.pptx', date: '' }], lastUpdate: '12/22 10:00' }),
    notes: b => b.q ? { items: [{ title: '很久以前的 ' + b.q, date: '2025-01-02', made: '', links: { dept: 'https://notion.example/old' } }], failed: [], errors: [], labels: [] }
      : { items: admin ? notes.map(x => ({ ...x, links: { ...x.links, main: 'https://notion.example/m' } })) : notes, failed: [{ name: '假壞檔.wav', mine: true }], errors: [], labels: [{ key: 'main', label: '我的 workspace' }, { key: 'dept', label: '科內 workspace' }] },
    upInit: () => ({ token: 't' + (++n), chunk: 4e6 }), upChunk: b => ({ fileId: 'F' + b.token }), driveCopy: () => ({ files: [{ id: 'L1', name: '講義.pdf', kind: 'pdf' }] }),
    driveBrowse: b => b.folder ? { path: [{ id: 'd', name: '假教科書' }], folders: [], files: [{ id: 'p1', name: 'Chapter (1).pdf', size: 5e6, kind: 'pdf' }, { id: 'p2', name: 'Chapter (2).pdf', size: 5e6, kind: 'pdf', done: true }] } : { path: [], folders: [{ id: 'd', name: '假教科書' }], files: [] },
    drivePick: b => ({ files: b.ids.map(i => ({ id: 'S' + i, name: i })) }), upCommit: () => { if (failCommit-- > 0) throw new Error('假的斷線'); return {} },
    action: b => '做完 ' + b.action, recent: () => ({ files: [{ id: 'r', name: '假 Chapter 3.pdf', kind: 'pdf', where: 'processed', at: '12/20' }] }), routes: () => ({ types: [{ key: 'vs', name: 'VS lecture', words: 'VS', ids: {} }], auto: [], scan: {}, errors: [], targets: [{ key: 'dept', label: '科內' }] }) };
  await ctx.route(/script\.google/, async r => { const q = r.request(), u = new URL(q.url()), J = o => r.fulfill({ contentType: 'application/json', body: JSON.stringify(o) });
    const b = q.method() === 'POST' ? JSON.parse(q.postData() || '{}') : {};
    if (b.op) { calls.push(b); try { return J({ ok: true, value: V[b.op](b) }) } catch (e) { return J({ ok: false, err: e.message }) } }
    const a = u.searchParams.get('action') || b.action; if (a === 'authcfg') return J({ ok: true, value: { on: true, client: '1-x.apps.googleusercontent.com' } });
    if (a === 'me') return J({ ok: true, value: { email: E, name: '測試', ok: true, admin, editor: true } }); return J({ ok: true, value: u.searchParams.get('keys') ? {} : null }) });
  const open = async a => { admin = a; calls = []; await p.goto('about:blank'); await p.goto(B + 'sw.js'); await p.evaluate(([e, a]) => { localStorage.setItem('or:authcfg', JSON.stringify({ on: true, client: '1-x.apps.googleusercontent.com' })); localStorage.setItem('or:auth', JSON.stringify({ token: 's', exp: Date.now() + 9e8, me: { email: e, name: '測試', ok: true, admin: a, editor: true } })) }, [E, a]); await p.goto(B + 'hub.html#notes'); await p.waitForSelector('.nt-nl li') };
  const shot = async f => { if (process.env.SHOT) await p.screenshot({ path: process.env.SHOT + '/' + f + '.png', fullPage: true }) };
  const F = (name, type) => ({ name, mimeType: type || 'application/octet-stream', buffer: Buffer.from('假') }), add = l => p.setInputFiles('#nt-file', l), T = s => p.innerText(s), vis = s => p.isVisible(s);

  await open(false); await shot('a');
  assert(!await vis('#nt-form') && !await p.$('[data-v=admin]') && !await p.$('[data-nt=act]'), '一般人沒有管理功能；沒選檔案時不出現表單');
  assert(/46/.test(await p.getAttribute('#nt-st [role=progressbar]', 'aria-valuenow')) && /假壞檔/.test(await T('#nt-st')) && /我的/.test(await T('.nt-cur')));
  // 類型自動判斷
  await add([F('ch12.pdf')]); assert(/知識庫/.test(await T('#nt-plan')) && await vis('#nt-kindrow') && !await vis('#nt-sp'));
  await p.selectOption('#nt-kind', 'slides'); assert(/投影片筆記/.test(await T('#nt-plan')) && await vis('#nt-sp'), 'PDF 可以改成課程投影片');
  await add([F('a.m4a'), F('b.txt'), F('x.exe')]); assert(/2 段錄音合成同一堂課.*1 份投影片當參考/.test(await T('#nt-plan')) && !await vis('#nt-kindrow') && /不支援：x\.exe/.test(await T('#nt-msg')));
  await p.click('[data-nt=lk]'); await p.fill('#nt-link', 'https://drive.google.com/file/d/abcdefghijklmnopqrstuvwx/view'); await p.click('[data-nt=lkadd]'); assert.strictEqual(await p.locator('#nt-files li').count(), 4);
  assert.deepStrictEqual(await p.$$eval('#nt-lt option', o => o.map(x => x.text)), ['自動判斷', 'VS lecture', '假南區月會', '其他課程／演講']);
  await p.fill('#nt-title', '假課程'); await p.selectOption('#nt-lt', 'south'); await shot('b');
  // 送出：第一次登記失敗 → 再按一次不重傳
  await p.click('[data-nt=up]'); await p.waitForFunction(() => /沒有傳完/.test(document.querySelector('#nt-msg').innerText)); const up = calls.filter(c => c.op === 'upChunk').length; assert.strictEqual(up, 3);
  await p.click('[data-nt=up]'); await p.waitForFunction(() => /已經排進處理/.test(document.querySelector('#nt-msg').innerText)); assert.strictEqual(calls.filter(c => c.op === 'upChunk').length, 3, '不重傳'); assert.strictEqual(calls.filter(c => c.op === 'driveCopy').length, 1);
  const c = calls.filter(c => c.op === 'upCommit').pop(); assert.deepStrictEqual([c.files.audio.length, c.files.slides.length, c.files.pdf.length, c.meta.title, c.meta.ltype, c.pdfKind], [2, 2, 0, '假課程', 'south', '']); assert(!await vis('#nt-form'));
  // 科內共用資料夾
  await p.click('#nt-brbtn'); await p.click('#nt-br [data-f=d]'); await p.waitForSelector('#nt-br input'); await p.check('#nt-br [data-id=p1]'); assert(/Chapter \(1\)/.test(await T('#nt-files'))); await p.click('.nt-x'); assert(!await p.isChecked('#nt-br [data-id=p1]'));
  await p.check('#nt-br [data-id=p1]'); await p.click('[data-nt=up]'); await p.waitForFunction(() => /已經排進處理/.test(document.querySelector('#nt-msg').innerText)); const d = calls.filter(c => c.op === 'upCommit').pop(); assert.deepStrictEqual(d.files.pdf, ['Sp1']); assert.strictEqual(d.meta.date, '');
  // 清單
  assert.strictEqual(await p.locator('.nt-nl li').count(), 12); await p.click('[data-nt=more]'); assert.strictEqual(await p.locator('.nt-nl li').count(), 14); assert(!await p.evaluate(() => window.XSS), '標題要跳脫');
  await p.click('[data-nt=nf][data-f="*"]'); assert.strictEqual(await p.locator('.nt-nl li').count(), 1); await p.click('[data-nt=nf][data-f=""]');
  await p.fill('#nt-q', '測試講者'); assert.strictEqual(await p.locator('.nt-nl li').count(), 5); await p.fill('#nt-q', '膀胱'); assert(/沒有「膀胱」/.test(await T('#nt-ns'))); await p.click('[data-nt=old]'); await p.waitForFunction(() => /很久以前的 膀胱/.test(document.querySelector('#nt-ns').innerText)); await p.click('[data-nt=oldx]'); await p.waitForFunction(() => document.querySelectorAll('.nt-nl li').length === 12);
  await p.setViewportSize({ width: 390, height: 844 }); await add([F('a.m4a')]); assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '手機不能左右捲'); await shot('c');
  // 管理員
  await open(true); assert.strictEqual(await p.locator('.nt-nl li:first-child .nt-ls a').count(), 2); await p.click('[data-v=admin]'); assert(!await vis('#nt-up')); await p.click('[data-nt=rec]'); await p.waitForSelector('[data-nt=rr]'); await p.click('[data-nt=rt]'); await p.waitForSelector('.nt-rt'); await p.click('[data-view=admin] [data-a=check_setup]'); await p.waitForFunction(() => /做完 check_setup/.test(document.querySelector('#nt-root').innerText)); assert(/現在用 Gemini/.test(await T('#nt-eng')));
  assert(await p.evaluate(() => document.documentElement.scrollWidth <= innerWidth), '手機管理頁不能左右捲'); await shot('d'); await p.setViewportSize({ width: 1200, height: 900 }); await shot('e'); await p.click('[data-v=main]'); await shot('f'); assert(/自動暫停中/.test(await T('#nt-st')));
  assert.deepStrictEqual(errs, []); console.log('科務入口筆記頁測試通過');
});
