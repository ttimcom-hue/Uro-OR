// 病歷彙總（report-batch -Summary）假網頁模擬：從還沒查詢的起始畫面走到收報告。要 pwsh，沒有就略過。全部假資料。
const { spawnSync } = require('child_process');
const path = require('path');
const assert = require('assert');
const pwsh = [process.env.PWSH, '/tmp/pwsh/pwsh', 'pwsh'].filter(Boolean).find(p => { try { return spawnSync(p, ['-NoProfile', '-Command', '1'], { timeout: 30000 }).status === 0; } catch (e) { return false; } });
if (!pwsh) { console.log('略過病歷彙總模擬測試（沒有 pwsh）'); process.exit(0); }
function run(sc) {
  const r = spawnSync(pwsh, ['-NoProfile', '-File', path.join(__dirname, 'report-batch-sum-sim.ps1'), '-Scenario', sc], { encoding: 'utf8', timeout: 150000, env: Object.assign({}, process.env, { POWERSHELL_TELEMETRY_OPTOUT: '1' }) });
  return (r.stdout || '') + (r.stderr || '');
}
let o = run('ok');
assert.ok(/RESULT collected=90000001 lab=1 /.test(o), '起始畫面沒有「檢驗」也要能查詢、選理由、按檢驗收報告（Tim 2026-12-29）\n' + o);
assert.ok(/①[\s\S]*②[\s\S]*③/.test(o), '每一步要印出來');
assert.ok(!/90000001/.test(o.replace(/(RESULT|DONE)[^\n]*/g, '')), '畫面輸出不能有病歷號');
o = run('two');
assert.ok(/RESULT collected=90000001,90000002 lab=2 /.test(o), '兩位都要收到\n' + o);
o = run('twolab');
assert.ok(/RESULT collected= lab=0 /.test(o) && /「檢驗」找到 2 個/.test(o), '「檢驗」不只一個要跳過並寫明找到幾個\n' + o);
o = run('preset');
assert.ok(/RESULT collected=90000001 lab=1 /.test(o), '申請單預設勾著別的理由時，要改勾 Tim 選的那個再確認\n' + o);
o = run('nocheck');
assert.ok(/RESULT collected= lab=0 closed=\d+ state=form/.test(o) && /讀不到已勾選/.test(o), '真的沒勾到就整批停、不按確認\n' + o);
o = run('stale');
assert.ok(/RESULT collected=90000001 lab=1 /.test(o), 'qrylab 剛打開還留著上一位的病歷號時要等它換成這位（Tim 2026-12-29）\n' + o);
o = run('zero');
assert.ok(/RESULT collected=90000001 lab=1 /.test(o), 'qrylab 病歷號前面補 0 也算同一位\n' + o);
o = run('other');
assert.ok(/RESULT collected= lab=1 /.test(o) && /和名單這位不同/.test(o) && /沒有核對成功的/.test(o), '真的是別人要跳過，並說明讀到什麼格式\n' + o);
assert.ok(!/90000099/.test(o.replace(/(RESULT|DONE)[^\n]*/g, '')), '對不上時也不能印出病歷號');
o = run('oldopen');
assert.ok(/RESULT collected=90000001 lab=1 closed=[2-9]/.test(o), '已經開著的 qrylab 要先關掉\n' + o);
o = run('ok');
assert.ok(/ROWS ok=3 full=3 nocat=0 cats=全部類別/.test(o), '每位都選「全部類別」、存整份全文（Tim 2026-12-29）\n' + o);
o = run('idname');
assert.ok(/RESULT collected=90000001 /.test(o) && /核對方式 id\+name/.test(o), 'qrylab 只顯示身分證號時比身分證號＋姓名（Tim 2026-12-29）\n' + o);
for (const sc of ['idwrong', 'namewrong']) { o = run(sc); assert.ok(/RESULT collected= /.test(o) && /對不上/.test(o), sc + '：身分證號或姓名不同要跳過\n' + o); }
o = run('noid');
assert.ok(/整批停止：病歷彙總上找不到剛好 1 個身分證號/.test(o), '彙總表讀不到身分證號要整批停，不放寬\n' + o);
assert.ok(!/A123456789|B234567890|C187654321/.test(o.replace(/(RESULT|DONE)[^\n]*/g, '')), '畫面不能印身分證號');
o = run('cats');
assert.ok(/ROWS ok=1 full=1 nocat=1 cats=病理/.test(o) && /沒有「CT」這類檢查/.test(o), '只選某幾類；沒有那類記 NO_CATEGORY\n' + o);
o = run('noall');
assert.ok(/RESULT collected= /.test(o) && /沒有「全部類別」/.test(o), '選單沒有全部類別要略過\n' + o);
o = run('nosel');
assert.ok(/RESULT collected= /.test(o) && /沒有選到/.test(o), '選了種類沒選到要停止這位\n' + o);
o = run('resume');
assert.ok(/RESULT collected=90000002 /.test(o) && /DONE 90000001,90000002/.test(o) && /已經完成 1 位/.test(o), '重跑同一份名單從沒做完的接著跑\n' + o);
console.log('病歷彙總模擬 ✓');
