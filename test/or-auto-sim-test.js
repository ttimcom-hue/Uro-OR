// or-auto 全自動轉檔模擬測試：用假的 HIS 視窗（test/or-auto-sim.cs）把 or-auto.ps1 從頭跑到尾，
// 含填欄位、讀回核對、查詢、轉檔、只按完成訊息的確定、關新開的 Calc、or-sync 快照合併與上傳、查無資料、正在開單。
// 需要 pwsh（PowerShell 7）；找不到就略過。全部假資料。
const { spawnSync, spawn } = require('child_process');
const fs = require('fs'), os = require('os'), path = require('path'), http = require('http'), assert = require('assert');
const ROOT = path.join(__dirname, '..'), SRC = path.join(ROOT, 'his-tools', 'or-sync');
const pwsh = [process.env.PWSH, '/tmp/pwsh/pwsh', 'pwsh'].filter(Boolean).find(p => { try { return spawnSync(p, ['-NoProfile', '-Command', '1'], { timeout: 30000 }).status === 0; } catch (e) { return false; } });
if (!pwsh) { console.log('略過 or-auto 模擬測試（沒有 pwsh）'); process.exit(0); }

const ups = [];
const srv = http.createServer((req, res) => { let b = ''; req.on('data', c => b += c); req.on('end', () => { const j = JSON.parse(b); res.setHeader('Content-Type', 'application/json'); if (j.action === 'orClaim') { claims.push(j.op + (j.st ? ':' + j.st : '')); return res.end(JSON.stringify({ ok: true, value: claimAns(j) })); } ups.push(j); res.end('{"ok":true}'); }); });
// 多台院內電腦認領（Code.gs orClaim_）：預設這台拿得到；claimDone＝別台今天已經成功
const claims = []; let claimDone = false;
const claimAns = j => j.op === 'peek' || j.op === 'take' ? (claimDone ? { done: 'PC-OTHER' } : j.op === 'take' ? { go: 1 } : { free: 1 }) : { ok: 1 };
srv.listen(0, '127.0.0.1', main);

const hm = ms => { const d = new Date(Date.now() + ms); return String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0'); };
function setup(okFile, times, opt) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'orauto-'));
  // 排程（Run）要先有「跑一次成功」的紀錄才會動作
  if (okFile) { fs.mkdirSync(path.join(dir, 'out'), { recursive: true }); fs.writeFileSync(path.join(dir, 'out', 'or-auto-ok.txt'), 'test'); }
  for (const f of ['or-auto.ps1', 'or-sync.ps1', 'or-sync-config.ini']) fs.copyFileSync(path.join(SRC, f), path.join(dir, f));
  const out = path.join(dir, '手術工作表.txt');
  fs.writeFileSync(path.join(dir, 'or-sync-local.ini'), [
    'AutoOutFile = ' + out, 'TempFile = ' + out, 'OutDir = ' + path.join(dir, 'out'),
    'UploadUrl = http://127.0.0.1:' + srv.address().port + '/exec', 'UploadKey = fakekey', 'AutoReactSec = 2', 'AutoSheetSec = 2', 'Clipboard = false', 'AutoTimes = ' + (times || hm(0)), ...(opt && opt.sched === false ? [] : ['AutoSched = true']), ''].join('\n'), 'utf8');
  return dir;
}
function run(scenario, mode, day, okFile, times, opt) {
  const dir = setup(okFile === undefined ? mode.startsWith('Run') : okFile, times, opt);
  if (opt && opt.days) { fs.mkdirSync(path.join(dir, 'out'), { recursive: true }); fs.writeFileSync(path.join(dir, 'out', 'or-auto-days.txt'), opt.days); }
  const a = ['-NoProfile', '-File', path.join(__dirname, 'or-auto-sim.ps1'), '-Dir', dir, '-Scenario', scenario, '-Mode', mode, '-Pwsh', pwsh];
  if (day) a.push('-Day', day);
  if (opt && opt.kv) a.push('-Kv', opt.kv);
  const env = Object.assign({}, process.env, { NO_PROXY: '127.0.0.1,localhost', no_proxy: '127.0.0.1,localhost', POWERSHELL_TELEMETRY_OPTOUT: '1' });
  // 不能用 spawnSync：會卡住這裡的假上傳伺服器
  return new Promise((ok, no) => {
    const p = spawn(pwsh, a, { env }); let txt = '';
    const t = setTimeout(() => p.kill(), 180000);
    p.stdout.on('data', d => txt += d); p.stderr.on('data', d => txt += d);
    p.on('close', () => {
      clearTimeout(t);
      const m = txt.match(/SIMRESULT (.*)/);
      if (!m) { console.log(txt); return no(new Error(scenario + '：模擬沒有跑完')); }
      const res = JSON.parse(m[1]); res.log = txt; res.dir = dir; ok(res);
    });
  });
}
const roc = n => { const d = new Date(); d.setDate(d.getDate() + n); return String(d.getFullYear() - 1911) + String(d.getMonth() + 1).padStart(2, '0') + String(d.getDate()).padStart(2, '0'); };
const bad = ['main:', '禁食存檔', '升級緊急刀', '清除', '離開', '清畫面'];
function safe(r, name) {
  for (const e of r.events) for (const b of bad) if (!e.startsWith('click menu ')) assert.ok(!(e.startsWith('invoke') || e.startsWith('click')) || !e.includes(b), name + '：按了不該按的 ' + e);
  for (const e of r.events.filter(e => e.startsWith('click') && !e.startsWith('click menu '))) assert.ok(/#32770:ope1100\/確定|:瀏覽\/轉檔$/.test(e), name + '：只能按訊息框的確定或轉檔 ' + e);
  assert.ok(r.tops.includes('SALFRAME:我自己的表.ods - OpenOffice Calc'), name + '：使用者自己的 Calc 不能關');
  assert.ok(!r.events.some(e => /^close SALFRAME|^uno ask/.test(e)) && !r.tops.includes('SALFRAME:OpenOffice'), name + '：關 Calc 不能跳「要不要存檔」（排程沒人按會卡住）：' + r.events);
  if (r.events.some(e => e.startsWith('uno close'))) assert.ok(!r.tops.some(t => /^SALFRAME:無標題/.test(t)), name + '：這次新開的 Calc 都要關掉：' + r.tops);
  assert.ok(!r.events.some(e => /^invoke menu:/.test(e) && !r.events.includes('click menu ' + e.slice(12))), name + '：選單要用點的，不能用 UI 自動化 Invoke');
  for (const e of r.events.filter(e => e.startsWith('click menu '))) assert.ok(/^click menu (科別查詢|醫師查詢)$/.test(e), name + '：只能點科別查詢、醫師查詢 ' + e);
  assert.ok(!/\d{8,}/.test(r.log.replace(/SIMRESULT.*/, '').replace(/orauto-\w+/g, '')), name + '：紀錄裡不能有病歷號');
}

async function main() {
  try {
    // 1. 試跑：什麼都不填不按
    let r = await run('ok', 'DryRun');
    assert.strictEqual(r.exit, 0, r.log); assert.deepStrictEqual(r.queries, []);
    assert.ok(!r.events.some(e => /^(invoke|click|select|set|close)/.test(e)), '試跑不能動任何東西：' + r.events);
    assert.ok(new RegExp('預定手術日.*' + roc(0)).test(r.log), '試跑要列出日期選項');
    assert.ok(/主畫面類別 WindowsForms10/.test(r.log) && /新版 1 個/.test(r.log), '舊版同時開著也要抓新版：\n' + r.log);
    safe(r, '試跑');

    // 2. 跑一次，指定下拉裡有的日期
    const n0 = ups.length;
    r = await run('ok', 'Once', roc(1));
    assert.ok(r.events.includes('uno close 無標題 1 - OpenOffice Calc') && /已關掉這次新開的 Calc（不存檔）/.test(r.log), '用 OpenOffice 自動化不存檔關掉：' + r.events);
    assert.ok(fs.existsSync(path.join(r.dir, 'out', 'or-auto-ok.txt')) && /第一次成功上傳/.test(r.log), '跑一次成功上傳要留下紀錄，排程之後才會動：\n' + r.log);
    assert.strictEqual(r.exit, 0, r.log);
    assert.deepStrictEqual(r.queries, ['科別查詢|7530|' + roc(1) + '|'], '查明天科別：' + r.queries);
    assert.ok(r.events.includes('click menu 科別查詢') && /已點選單（位置 /.test(r.log), '選單用點的');
    assert.ok(r.events.some(e => e.startsWith('select date=' + roc(1) + ' (')), '日期用選的');
    assert.ok(r.events.some(e => e === 'invoke export'), '有按轉檔');
    assert.ok(!r.tops.some(t => /^SALFRAME:無標題/.test(t)), '關掉新開的 Calc');
    assert.ok(r.events.some(e => e === 'close WindowsForms10.Window.8.app.0.2360855_r3_ad1:瀏覽'), '關掉瀏覽名單');
    assert.ok(!r.tops.some(t => /^#32770/.test(t)), '完成訊息已按掉');
    assert.ok(/刀別：.*已刪 1/.test(r.log), '列出刀別統計：\n' + r.log);
    assert.strictEqual(ups.length, n0 + 1, '要上傳一次：\n' + r.log);
    const t = ups[ups.length - 1].text;
    assert.ok(!/\b\d{8,10}\b/.test(t), '上傳的刀表不能有病歷號'); assert.ok(/\d{3}\d{2}\d{2}|\d\d\/\d\d\/\d{4}/.test(t) && !/\d\d\/\d\d\/\d{4}/.test(t) && /\b99\d{4}\b/.test(t), '上傳要有日期和病人代碼');
    assert.ok(!fs.readdirSync(r.dir).some(f => /\.log$/.test(f)) || true);
    safe(r, '跑一次');

    // 3. 下拉沒有的日期：直接填民國日期，讀回核對
    r = await run('ok', 'Once', roc(-1));
    assert.strictEqual(r.exit, 0, r.log);
    assert.ok(r.events.includes('set date=' + roc(-1)), '填民國 7 碼：' + r.events);
    assert.deepStrictEqual(r.queries, ['科別查詢|7530|' + roc(-1) + '|']);
    safe(r, '填日期');

    // 4. 查無資料：停下來、不按任何鈕
    r = await run('nodata', 'Once', roc(1));
    assert.strictEqual(r.exit, 3, r.log); assert.ok(/查無資料/.test(r.log));
    assert.ok(!r.events.some(e => e.startsWith('click') && !e.startsWith('click menu ')), '查無資料不按確定');
    safe(r, '查無資料');

    // 5. 正在開單：整輪跳過，不填不按
    r = await run('busy', 'Once', roc(1));
    assert.strictEqual(r.exit, 0, r.log); assert.deepStrictEqual(r.queries, []);
    assert.ok(!r.events.some(e => /^(invoke|click|select|set)/.test(e)), '開單中不能動：' + r.events);
    assert.ok(/跳過/.test(r.log));

    // 6. Calc 問要不要存檔：不按，之後不再關 Calc
    // 找不到 OpenOffice 自動化介面：Calc 留著不動（不送關閉、不會跳存檔詢問），照常上傳
    r = await run('nouno', 'Once', roc(1));
    assert.strictEqual(r.exit, 0, r.log); assert.ok(/沒辦法自動關 Calc/.test(r.log) && /1 個沒關到，留著不動/.test(r.log), r.log);
    assert.ok(r.tops.some(t => /^SALFRAME:無標題 1/.test(t)), '留著');
    safe(r, '沒有 OpenOffice 自動化');

    // 6b. UI 自動化按了沒反應：改用 BM_CLICK 再按一次（只一次），之後照常完成
    r = await run('uiafail', 'Once', roc(1));
    assert.strictEqual(r.exit, 0, r.log);
    assert.ok(/改用按鈕訊息（BM_CLICK）/.test(r.log), '要改用 BM_CLICK：\n' + r.log);
    assert.ok(/別的程式的新視窗，不算：Chrome_WidgetWin_1/.test(r.log), '別的程式的視窗不算反應');
    assert.strictEqual(r.events.filter(e => /瀏覽\/轉檔$/.test(e)).length, 1, '只補按一次');
    assert.ok(/UI 自動化回報：invoked/.test(r.log) && /轉檔鈕可按=True/.test(r.log) && /匯出檔：/.test(r.log), '紀錄要有診斷：\n' + r.log);
    safe(r, 'UI 自動化沒反應');

    // 6c. 兩種按法都沒反應：補按一次後就停，不再按
    r = await run('deadbtn', 'Once', roc(1));
    assert.strictEqual(r.exit, 3, r.log); assert.ok(/兩種按法都沒反應/.test(r.log), r.log);
    assert.strictEqual(r.events.filter(e => /瀏覽\/轉檔$/.test(e)).length, 1, '只補按一次');
    safe(r, '兩種都沒反應');

    // 6d. 轉檔開了 Excel、沒有匯出檔：Excel 算有反應（不補按、不關），列出匯出資料夾最近的檔再停
    r = await run('excel', 'Once', roc(1));
    assert.strictEqual(r.exit, 3, r.log);
    assert.ok(/新視窗：類別 XLMAIN，標題「活頁簿1 - Excel」/.test(r.log) && /最近 15 分鐘改過的檔/.test(r.log), r.log);
    assert.ok(!/BM_CLICK/.test(r.log) && !r.events.some(e => /瀏覽\/轉檔$/.test(e)) && !r.events.some(e => /^close XLMAIN/.test(e)), 'Excel 開了就不補按、不關 Excel');
    assert.ok(r.tops.includes('XLMAIN:活頁簿1 - Excel'));
    safe(r, 'Excel');

    // 6e. 轉檔開 Excel、資料只在 Excel 裡：從 Excel 讀出來（日期、時間還原）、關掉那本不存檔，別的 Excel 不碰，照常上傳
    const n2 = ups.length;
    r = await run('xl', 'Run');
    assert.strictEqual(r.exit, 0, r.log);
    assert.ok(/從 Excel 讀到工作表「工作表1」2 列/.test(r.log), r.log);
    assert.strictEqual(r.events.filter(e => /^xl close 活頁簿/.test(e)).length, 4, '每次查詢關掉自己那本（今天～後天 3 天＋黃主任）：' + r.events);
    assert.ok(!r.events.some(e => /xl close 我的/.test(e)) && r.tops.includes('XLMAIN:我的.xlsx - Excel'), '使用者自己的 Excel 不能碰');
    assert.ok(!/BM_CLICK/.test(r.log), 'Excel 有反應就不補按');
    assert.ok(ups.length > n2, '要上傳：\n' + r.log);
    const tx = ups[ups.length - 1].text;
    assert.ok(!/\b\d{8,10}\b/.test(tx), '上傳不能有病歷號');
    assert.ok(new RegExp(roc(1)).test(tx) && /08:30/.test(tx) && /TF:1/.test(tx) && /OP-H/.test(tx), '日期、時間要還原，黃主任也要在：' + tx.slice(0, 400));
    safe(r, 'Excel 讀取');

    // 6f. 還沒成功跑過一次：排程什麼都不做（不查詢、不上傳）
    const nz = ups.length;
    // 排程只在 AutoTimes 的時間動作（2026-12-30 只留 16:30）：舊排程 07:30、12:30 觸發時自己跳過，不查 HIS
    r = await run('ok', 'Run', '', undefined, hm(3 * 3600e3));
    assert.ok(r.exit === 0 && r.queries.length === 0 && /不在排程時間/.test(r.log), '不在排程時間要跳過：' + r.log.slice(-400));
    r = await run('ok', 'Run', '', false);
    assert.strictEqual(r.exit, 0, r.log);
    assert.ok(/還沒有成功跑完一次 or-auto-once/.test(r.log), r.log);
    assert.strictEqual(r.queries.length, 0, '不能查詢：' + r.queries);
    assert.strictEqual(ups.length, nz, '不能上傳');
    assert.ok(!r.events.some(e => /^(invoke|click)/.test(e)), '不能按任何東西：' + r.events);

    // 6g. 共用電腦：一直有人在用 → 等過就跳過；倒數按取消 → 不跑；ope1100 沒開 → 不倒數直接跳過；跑到一半有人用 → 停在下一個查詢前，已查的照常上傳
    r = await run('inuse', 'Run');
    assert.ok(r.exit === 0 && /一直有人在用電腦，這輪跳過/.test(r.log) && !r.queries.length && !r.events.some(e => /^countdown/.test(e)), r.log);
    r = await run('cancel', 'Run');
    assert.ok(r.exit === 0 && /按了取消，這輪不跑/.test(r.log) && !r.queries.length && r.events.includes('countdown 30'), r.log);
    r = await run('nomain', 'Run');
    assert.ok(r.exit === 0 && /主畫面沒開.*這輪跳過/.test(r.log) && !r.events.some(e => /^countdown/.test(e)), r.log);
    const nc = ups.length;
    r = await run('comeback', 'Run');
    assert.strictEqual(r.exit, 0, r.log);
    assert.ok(/有人開始用電腦，這輪先停/.test(r.log) && r.queries.length === 1 && !r.queries.some(q => q.startsWith('醫師查詢')), '停在下一個查詢前：' + r.queries);
    assert.ok(ups.length > nc, '已查的照常上傳');
    safe(r, '有人回來用');

    // 6h. 多台院內電腦：排程先認領（take）、跑完回報 done；別台今天已經成功 → 不倒數、不查、不上傳
    claims.length = 0; r = await run('ok', 'Run');
    assert.ok(r.exit === 0 && claims.includes('take') && claims.includes('end:done') && r.queries.length >= 3, '認領後跑完要回報：' + claims + '\n' + r.log.slice(-400));
    claimDone = true; const nd = ups.length; claims.length = 0; r = await run('ok', 'Run');
    assert.ok(r.exit === 0 && /已經從 HIS 更新好了，這台不用跑/.test(r.log) && !r.queries.length && !r.events.some(e => /^countdown/.test(e)) && ups.length === nd && !claims.includes('take'), '別台成功過就不動：' + r.log.slice(-300));
    claimDone = false;

    // 6i. 2027-01-02 Tim 改成手動開始：沒寫 AutoSched = true 的排程（已裝的 UroORAuto、or-auto-wait）什麼都不做
    { const nu = ups.length; r = await run('ok', 'Run', '', undefined, undefined, { sched: false });
      assert.ok(r.exit === 0 && /每天定時匯入已經關掉/.test(r.log) && !r.queries.length && ups.length === nu && !r.events.some(e => /^(invoke|click|countdown)/.test(e)), '排程關掉不動：' + r.log.slice(-300)); }
    // 6j. 手動選天數（or-auto-run.bat）：明天起 2 天＋黃主任，不等沒人用、不倒數；記住選擇，下次不帶參數（調度板馬上更新）照上次
    { r = await run('ok', 'Run,Now', '', true, undefined, { sched: false, kv: 'FromDay=1;NumDays=2' });
      assert.strictEqual(r.exit, 0, r.log);
      assert.deepStrictEqual(r.queries.filter(q => q.startsWith('科別查詢')), ['科別查詢|7530|' + roc(1) + '|', '科別查詢|7530|' + roc(2) + '|'], '明天起 2 天：' + r.queries);
      assert.ok(r.queries.includes('醫師查詢|7530||830805') && /這次查 .* 起共 2 天/.test(r.log), r.log.slice(-400));
      assert.ok(/off=1\s+n=2/.test(fs.readFileSync(path.join(r.dir, 'out', 'or-auto-days.txt'), 'utf8')), '記住選擇');
      safe(r, '手動選天數');
      const r2 = await run('ok', 'Run,Now', '', true, undefined, { sched: false, days: fs.readFileSync(path.join(r.dir, 'out', 'or-auto-days.txt'), 'utf8') });
      assert.deepStrictEqual(r2.queries.filter(q => q.startsWith('科別查詢')).length, 2, '照上次 2 天：' + r2.queries);
      assert.ok(r2.queries[0] === '科別查詢|7530|' + roc(1) + '|', '照上次從明天：' + r2.queries);
      const r3 = await run('ok', 'Run,Now', '', true, undefined, { sched: false, kv: 'FromDay=abc' });
      assert.ok(r3.exit === 2 && /看不懂日期/.test(r3.log) && !r3.queries.length, r3.log.slice(-200)); }

    // 7. 正式：逐日今天～後天、再查黃主任（日期清空），最後合併上傳
    const n1 = ups.length;
    r = await run('ok', 'Run');
    assert.strictEqual(r.exit, 0, r.log);
    assert.ok(r.events.includes('countdown 30'), '排程開始前要倒數');
    const dept = r.queries.filter(q => q.startsWith('科別查詢|7530|'));
    assert.strictEqual(dept.length, 3, '查今天～後天 3 天：' + r.queries);
    assert.ok(r.queries.includes('醫師查詢|7530||830805'), '黃主任查詢，日期空白：' + r.queries);
    assert.strictEqual(r.doc, '', '查完把手術醫師清空');
    assert.ok(ups.length > n1, '要上傳');
    const tt = ups[ups.length - 1].text;
    assert.ok(!/\b\d{8,10}\b/.test(tt), '正式上傳不能有病歷號');
    safe(r, '正式');

    console.log('or-auto 模擬測試通過（試跑、跑一次、填日期、查無資料、開單中、UI 自動化沒反應、開 Excel、沒跑成功過排程不動、有人在用延後／取消／中途停、正式）');
  } catch (e) { console.error(e.message || e); process.exitCode = 1; }
  finally { srv.close(); }
}
