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
assert.ok(!/90000001/.test(o.replace(/RESULT[^\n]*/, '')), '畫面輸出不能有病歷號');
o = run('two');
assert.ok(/RESULT collected=90000001,90000002 lab=2 /.test(o), '兩位都要收到\n' + o);
o = run('twolab');
assert.ok(/RESULT collected= lab=0 /.test(o) && /「檢驗」找到 2 個/.test(o), '「檢驗」不只一個要跳過並寫明找到幾個\n' + o);
o = run('preset');
assert.ok(/RESULT collected=90000001 lab=1 /.test(o), '申請單預設勾著別的理由時，要改勾 Tim 選的那個再確認\n' + o);
o = run('nocheck');
assert.ok(/RESULT collected= lab=0 state=form/.test(o) && /讀不到已勾選/.test(o), '真的沒勾到就整批停、不按確認\n' + o);
console.log('病歷彙總模擬 ✓');
