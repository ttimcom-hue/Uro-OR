// 交班網站「🩺 把交班小幫手裝到我自己的交班單」（handoff.html 的 barBox）測試：先讀出文件名稱，畫面寫明會裝到哪一份，按「✅ 裝到這份」才建立。只用假資料。node test/handoff-bar-test.js
const fs = require('fs'), path = require('path'), assert = require('assert'), vm = require('vm');
const html = fs.readFileSync(path.join(__dirname, '..', 'handoff.html'), 'utf8');
const src = html.slice(html.indexOf('let BAR='), html.indexOf('/* A+ 建議：A+ 交班小幫手'));
const ctx = { calls: [], esc: s => String(s == null ? '' : s).replace(/[&<>"']/g, c => '&#' + c.charCodeAt(0) + ';'), render() {}, AUTH: { expired() {} } };
vm.createContext(ctx);
vm.runInContext('async function api(op,extra){calls.push([op,extra]);if(op==="cfgput")return{doc:"FAKEID123",title:"測試<主治>交班單",bar:false};if(op==="sidebar")return{doc:"FAKEID123",title:"測試<主治>交班單",bar:true,made:true};return{doc:"",title:"",bar:false}}\n' + src + '\nthis.B=()=>BAR;', ctx);
let n = 0; const ok = (c, m) => { assert(c, m); n++; };
(async () => {
  const B = ctx.B();
  ok(!/barmk/.test(ctx.barBox()) && !/<ol/.test(ctx.barBox()), '收合時不顯示內容');
  B.open = true; await ctx.barCall('cfg');
  let h = ctx.barBox();
  ok(/data-act="barchk"/.test(h) && !/data-act="barmk"/.test(h), '還沒設定：只有貼網址＋下一步，沒有安裝鈕');
  ok(/編輯者/.test(h), '步驟寫到要共用給科務入口（編輯者）');
  await ctx.barCall('cfgput', { doc: 'https://docs.google.com/document/d/FAKEID123/edit' });
  h = ctx.barBox();
  ok(/會裝到：<b>《測試&#60;主治&#62;交班單》<\/b>/.test(h), '安裝前顯示文件名稱（已跳脫）: ' + h.slice(0, 200));
  ok(/docs\.google\.com\/document\/d\/FAKEID123\/edit/.test(h) && /data-act="barmk"/.test(h) && /✅ 裝到這份/.test(h), '有開啟文件連結與「✅ 裝到這份」');
  ok(!ctx.calls.some(c => c[0] === 'sidebar'), '還沒按確認前不建立側邊欄');
  await ctx.barCall('sidebar');
  h = ctx.barBox();
  ok(/已經裝好/.test(h) && /重新安裝／更新/.test(h), '裝好後顯示已裝好、可更新');
  B.edit = true; h = ctx.barBox();
  ok(/data-act="barchk"/.test(h) && /data-act="barback"/.test(h), '換一份文件：回到貼網址，可取消');
  ctx.api = async () => { throw new Error('科務入口帳號打不開這份交班單：請在 Google 文件「共用」加入 x@example.com（編輯者）'); };
  B.edit = true; await ctx.barCall('cfgput', { doc: 'bad' });
  ok(/x@example\.com/.test(ctx.barBox()), '錯誤訊息（要共用給哪個帳號）顯示在畫面上');
  // 點擊處理都在
  ['barsum', 'baredit', 'barback', 'barchk', 'barmk'].forEach(a => ok(html.includes(`a==='${a}'`), '有點擊處理 ' + a));
  console.log('✓ handoff-bar-test 通過 ' + n + ' 項');
})().catch(e => { console.error('✗', e.message); process.exit(1); });
