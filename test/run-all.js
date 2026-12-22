// 一次平行跑完全部測試（約 20–40 秒），最後列出沒過的和錯誤訊息。
// 用法：node test/run-all.js            全部
//       node test/run-all.js hub study  只跑檔名含這些字的
// GitHub 上每個 PR 也會自動跑這支（.github/workflows/test.yml）。新增測試檔放在 test/ 就會自動加入（*-env.js 是共用工具，不算測試）。
const fs = require('fs'), path = require('path'), os = require('os'), { spawn } = require('child_process');
const ROOT = path.join(__dirname, '..'), want = process.argv.slice(2);
const files = fs.readdirSync(__dirname).filter(f => /\.js$/.test(f) && !/-env\.js$/.test(f) && f !== 'run-all.js').map(f => 'test/' + f)
  .concat(['notes/test.js', 'notes/sim.js']).filter(f => !want.length || want.some(w => f.includes(w)));
if (!files.length) { console.error('找不到符合的測試：' + want.join(' ')); process.exit(1) }
const jobs = Math.max(2, Math.min(4, os.cpus().length)), LIMIT = 240e3, bad = [], skip = [], t0 = Date.now(); let i = 0, live = 0;
function next() {
  while (live < jobs && i < files.length) {
    const f = files[i++], t = Date.now(); let out = ''; live++;
    const p = spawn(process.execPath, [f], { cwd: ROOT }), k = setTimeout(() => { out += '\n超過 ' + LIMIT / 1000 + ' 秒，停止'; p.kill('SIGKILL') }, LIMIT);
    p.stdout.on('data', d => out += d); p.stderr.on('data', d => out += d);
    p.on('close', code => { clearTimeout(k); live--; const s = ((Date.now() - t) / 1000).toFixed(1) + ' 秒';
      if (code !== 0) bad.push([f, out]); else if (/沒有 ?(playwright|jsdom)|沒裝 ?(playwright|jsdom)/i.test(out)) skip.push(f);
      console.log((code === 0 ? '✓ ' : '✗ ') + f + '（' + s + '）'); next() });
  }
  if (!live && i >= files.length) done();
}
function done() {
  for (const [f, out] of bad) console.log('\n===== ✗ ' + f + ' =====\n' + out.trim().split('\n').slice(-40).join('\n'));
  if (skip.length) console.log('\n有部分略過（沒裝 playwright 或 jsdom）：' + skip.join('、'));
  console.log('\n' + (bad.length ? '✗ ' + bad.length + ' 支沒過：' + bad.map(x => x[0]).join('、') : '✓ 全部通過') + '（' + files.length + ' 支，' + ((Date.now() - t0) / 1000).toFixed(0) + ' 秒）');
  process.exit(bad.length ? 1 : 0);
}
next();
