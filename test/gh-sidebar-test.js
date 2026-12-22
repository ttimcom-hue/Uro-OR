// 其他主治「🩺 在我的交班單建立側邊欄」：Updater.gs 的 ghSidebarFor_／ghDocPush_／ghDocScript_（假的 Google 服務，不連網）
// 建立綁定交班單的 Apps Script 專案、放 HandoffDoc.gs（不放連線金鑰）、記在 HD_EXTRA、之後每小時跟黃部長交班單一起更新
const fs = require('fs'), vm = require('vm'), assert = require('assert');
const props = { HD_SCRIPT_ID: 'MAINSID' }, calls = [], projects = { MAINSID: [{ name: 'appsscript', type: 'JSON', source: '{"timeZone":"Asia/Taipei"}' }] };
let src = 'function hdHere() {}\n// v1';
const ctx = {
  console: { log() {} },
  PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] == null ? null : props[k], setProperty: (k, v) => { props[k] = String(v); } }) },
  ScriptApp: { getOAuthToken: () => 'TOK' },
  Utilities: { formatDate: () => '2026/12/22 10:00', getUuid: () => '1234-5678' },
  UrlFetchApp: { fetch: (u, o) => {
    if (/raw\.githubusercontent|HandoffDoc\.gs/.test(u)) return { getResponseCode: () => 200, getContentText: () => src };
    const m = (o && o.method) || 'get', path = u.replace('https://script.googleapis.com/v1/projects', ''); calls.push(m + ' ' + (path || '/'));
    const ok = v => ({ getResponseCode: () => 200, getContentText: () => JSON.stringify(v) });
    if (m === 'post' && !path) { const b = JSON.parse(o.payload); const sid = 'SID-' + b.parentId; projects[sid] = [{ name: 'appsscript', type: 'JSON', source: '{"timeZone":"Asia/Taipei"}' }]; return ok({ scriptId: sid, parentId: b.parentId }); }
    const g = path.match(/^\/([^/]+)(\/content)?$/); if (!g || !projects[g[1]]) return { getResponseCode: () => 404, getContentText: () => '{}' };
    if (m === 'get') return ok(g[2] ? { files: JSON.parse(JSON.stringify(projects[g[1]])) } : { scriptId: g[1] });
    if (m === 'put') { projects[g[1]] = JSON.parse(o.payload).files; return ok({}); }
    throw new Error('unexpected ' + m + ' ' + u);
  } }
};
vm.createContext(ctx); vm.runInContext(fs.readFileSync(__dirname + '/../Updater.gs', 'utf8'), ctx);
const file = (sid, n) => (projects[sid] || []).find(f => f.name === n);
// 第一次：建立綁定交班單的專案（parentId＝交班單 id），放程式與權限，不放連線金鑰
let r = ctx.ghSidebarFor_('DOC_B');
assert.deepStrictEqual([r.sid, r.made], ['SID-DOC_B', true]);
assert.ok(calls.includes('post /'), '用 POST /v1/projects 建立');
assert.strictEqual(file('SID-DOC_B', 'HandoffDoc').source, src, '放交班單小幫手程式');
assert.ok(!file('SID-DOC_B', 'HandoffLink'), '其他主治的交班單不放連線金鑰');
assert.ok(JSON.parse(file('SID-DOC_B', 'appsscript').source).oauthScopes.includes('https://www.googleapis.com/auth/script.container.ui'), '補側邊欄需要的權限');
assert.deepStrictEqual(JSON.parse(props.HD_EXTRA), { DOC_B: 'SID-DOC_B' });
assert.ok(!/已更新交班單小幫手/.test(props.ghLastUpdate || ''), '不寫進科務入口的更新紀錄');
// 再按一次：不重建，只更新
calls.length = 0; r = ctx.ghSidebarFor_('DOC_B'); assert.deepStrictEqual([r.made, r.msg], [false, '已是最新']); assert.ok(!calls.includes('post /'));
// 專案被刪掉：重建
delete projects['SID-DOC_B']; r = ctx.ghSidebarFor_('DOC_B'); assert.strictEqual(r.made, true);
// 每小時：程式改了，黃部長交班單和其他主治的都更新；黃部長的有連線金鑰
src = 'function hdHere() {}\n// v2'; ctx.ghDocScript_();
assert.strictEqual(file('SID-DOC_B', 'HandoffDoc').source, src); assert.strictEqual(file('MAINSID', 'HandoffDoc').source, src);
assert.ok(/HD_LINK_KEY/.test(file('MAINSID', 'HandoffLink').source)); assert.ok(!file('SID-DOC_B', 'HandoffLink'));
// 其他主治的專案壞了，不影響黃部長交班單
src = 'function hdHere() {}\n// v3'; delete projects['SID-DOC_B']; ctx.ghDocScript_(); assert.strictEqual(file('MAINSID', 'HandoffDoc').source, src);
console.log('其他主治的交班單側邊欄測試通過');
