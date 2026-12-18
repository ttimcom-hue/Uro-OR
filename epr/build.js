// 產生病歷匯出工具的可執行程式：node epr/build.js
//  輸出 epr/exporter.js＝hook.js（網路攔截）＋ content.js（擷取與匯出）合併成一支程式。
//  安裝頁（含兩種書籤）在 aplus.html 的「📋 病歷匯出」區塊：
//   - 自動更新版（載入器）每次從 raw/jsDelivr/Pages 抓最新的 exporter.js 執行。
//   - 固定版由 aplus.html 在載入時從 exporter.js 即時組出來，所以改完只要重跑這支、commit exporter.js 即可。
const fs = require('fs');
const path = require('path');
const dir = __dirname;

let hook = fs.readFileSync(path.join(dir, 'hook.js'), 'utf8');
const swaps = [
  ['XMLHttpRequest.prototype', 'window.XMLHttpRequest.prototype'],
  ["window.postMessage({ [TAG]: true, type, ...data }, '*')", "window.top.postMessage({ [TAG]: true, type, frame: FID, ...data }, '*')"]
];
for (const [a, b] of swaps) {
  if (!hook.includes(a)) throw new Error('hook.js 結構改變，找不到：' + a);
  hook = hook.split(a).join(b);
}
hook = `function installHook(window) {\n  const FID = Math.random().toString(36).slice(2);\n${hook}\n}\n`;

const research = fs.readFileSync(path.join(dir, 'research.js'), 'utf8') + '\n' + fs.readFileSync(path.join(dir, '..', 'aplus-ext', 'remind.js'), 'utf8') + '\n' + fs.readFileSync(path.join(dir, 'handoff.js'), 'utf8') + '\n' + fs.readFileSync(path.join(dir, 'formfill.js'), 'utf8');   // 研究擷取、入院提醒（和 A+ 交班小幫手共用）、交班單、研究表單 AI 填寫（純函式）
const content = fs.readFileSync(path.join(dir, 'content.js'), 'utf8');
// 版本號：程式內容有改才換（台北時間 年.月.日 時:分），內容沒變就沿用舊的，避免每次 build 都產生差異
const hash = require('crypto').createHash('sha1').update(hook + research + content).digest('hex').slice(0, 8);
let stamp = '';
try { const m = /build:([^#*\n]+)#(\w+)/.exec(fs.readFileSync(path.join(dir, 'exporter.js'), 'utf8').slice(0, 300)); if (m && m[2] === hash) stamp = m[1]; } catch (e) {}
if (!stamp) { const t = new Date(Date.now() + 8 * 3600e3).toISOString(); stamp = `${t.slice(0, 4)}.${t.slice(5, 7)}.${t.slice(8, 10)} ${t.slice(11, 16)}`; }
if (!content.includes("'__EPR_BUILD__'")) throw new Error('content.js 找不到 __EPR_BUILD__');
const body = content.replace("'__EPR_BUILD__'", JSON.stringify(stamp));
const exporter = `/* 病歷匯出工具 build:${stamp}#${hash}（自動由 epr/build.js 產生，請改 epr/content.js 與 epr/hook.js）*/\n(function(){\n${hook}\n${research}\n${body}\n})();`;
fs.writeFileSync(path.join(dir, 'exporter.js'), exporter);

console.log('已產生 epr/exporter.js（' + exporter.length + ' 字元，版本 ' + stamp + '）');
