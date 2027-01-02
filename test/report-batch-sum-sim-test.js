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
assert.ok(/ROWS ok=3 full=3 nocat=0 lab=1 cats=病理\/Ｘ光\s/.test(o) && /跳過檢驗類「生化」/.test(o), '每位讀自己的種類選單，逐類收檢查、跳過檢驗類，存整份全文（Tim 2027-01-02，PR 735／738）\n' + o);
o = run('idname');
assert.ok(/RESULT collected=90000001 /.test(o) && /核對方式 id=1/.test(o), 'qrylab 只顯示身分證號時比 10 碼身分證號（Tim 2027-01：只比身分證號）\n' + o);
o = run('idwrong'); assert.ok(/RESULT collected= /.test(o) && /對不上/.test(o), '身分證號不同要跳過\n' + o);
o = run('namewrong'); assert.ok(/RESULT collected=90000001 /.test(o), '身分證號相同就收，不再比姓名（qrylab 讀不到姓名，PR 726）\n' + o);
o = run('noid');
assert.ok(/RESULT collected= /.test(o) && /彙總表還沒出現剛好 1 個身分證號/.test(o), '彙總表讀不到身分證號要等，逾時跳過並說明，不放寬\n' + o);
o = run('twowin');
assert.ok(/找到 2 個「病歷彙總」視窗/.test(o) && /RESULT collected= lab=0 /.test(o), '兩個病歷彙總視窗要整批停\n' + o);
assert.ok(!/A123456789|B234567890|C187654321/.test(o.replace(/(RESULT|DONE)[^\n]*/g, '')), '畫面不能印身分證號');
o = run('cats');
assert.ok(/ROWS ok=1 full=1 nocat=1 lab=0 cats=病理\s/.test(o) && /沒有「CT」這類檢查/.test(o), '只選某幾類；沒有那類記 NO_CATEGORY\n' + o);
o = run('noall');
assert.ok(/RESULT collected=90000001 /.test(o) && /ROWS ok=3 /.test(o), '選單沒有「全部類別」也照樣逐類收（不再選全部類別）\n' + o);
o = run('nosel');
assert.ok(/RESULT collected= /.test(o) && /沒有選到/.test(o), '選了種類沒選到要停止這位\n' + o);
o = run('resume');
assert.ok(/RESULT collected=90000002 /.test(o) && /DONE 90000001,90000002/.test(o) && /已經完成 1 位/.test(o), '重跑同一份名單從沒做完的接著跑\n' + o);
// branches：讓 CI 真的把「讀選單→收完一位」整條跑過，含空白列、檢驗表格列、同句重讀、影像類重複去重
// （2027-01-02 院內當機就是收報告主流程沒在 PS 5.1 實跑過；這個情境會執行 Report-TableRows 等分支）
o = run('branches');
assert.ok(/RESULT collected=90000001 /.test(o), 'branches：整條流程要能收完這一位不當掉\n' + o);
assert.ok(/STAT[^\n]*\bOK=/.test(o), 'branches：要有正常收到的 OK 列\n' + o);
assert.ok(/STAT[^\n]*\bNO_TEXT=/.test(o), 'branches：真的沒報告的列要標 NO_TEXT\n' + o);
assert.ok(/STAT[^\n]*\bLAB_TABLE=/.test(o), 'branches：全文空但有檢驗表格的列要標 LAB_TABLE（會執行到 Report-TableRows）\n' + o);
assert.ok(/STAT[^\n]*\bDUP=/.test(o), 'branches：同句重讀後重複的列要標 DUP\n' + o);
assert.ok(/STAT[^\n]*DUP_影像類=/.test(o), 'branches：影像類和單項重複的只留單項、標 DUP_影像類\n' + o);
assert.ok(/STAT[^\n]*NOTEXT_SKIP=/.test(o), 'branches：本來就沒文字的種類（牙X）只查列數、標 NOTEXT_SKIP，不逐列讀\n' + o);
assert.ok(/沒有文字，已跳過/.test(o), 'branches：牙X 摘要印「N 列，沒有文字，已跳過」\n' + o);
assert.ok(/整類都沒有文字/.test(o), 'branches：核醫整類沒文字時提示一句（只提示）\n' + o);
assert.ok(!/ERROR/.test(o), 'branches：整條流程不得丟 ERROR（收報告主流程要在 PS 5.1 跑得過）\n' + o);
// residue：全文格延遲更新、換列後先殘留上一列的字（Tim 2027-01-02 婦科第2列≠第1列卻被記成第1列、當成 DUP）。
// 這個情境讓假全文格頭幾次讀還回上一列的字，之後才換成這列的；修好後第2列要記成自己的報告、ok=2、不得是 DUP。
o = run('residue');
assert.ok(/RESULT collected=90000001 /.test(o) && /ROWS ok=2 /.test(o) && !/\bDUP=[1-9]/.test(o), 'residue：全文格延遲更新時，第2列要記成自己的報告、ok=2、不得有重複（DUP 要為 0；婦科回歸，收報告主流程在 PS 5.1 實跑）\n' + o);
console.log('病歷彙總模擬 ✓');
