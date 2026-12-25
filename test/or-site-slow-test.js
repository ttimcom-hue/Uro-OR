// 各院刀房版（or-site.js）：網路慢，雲端設定先到、網頁本體後到。執行：node test/or-site-slow-test.js
const {chromium}=require('playwright'),http=require('http'),fs=require('fs'),path=require('path');assert=require('assert'),errs=[];(async()=>{
const srv=http.createServer((q,r)=>{const u=new URL(q.url,'http://x');const f=path.join(__dirname,'..',u.pathname);if(!fs.existsSync(f)||fs.statSync(f).isDirectory()){r.writeHead(404);return r.end()}
 const t=fs.readFileSync(f);r.writeHead(200,{'Content-Type':/html/.test(f)?'text/html; charset=utf-8':/js$/.test(f)?'text/javascript; charset=utf-8':'application/octet-stream'});
 if(/index\.html/.test(f)){const i=t.indexOf('<body');r.write(t.slice(0,i));setTimeout(()=>r.end(t.slice(i)),1200)}else r.end(t)}).listen(0);const P=srv.address().port;
const b=await chromium.launch(),c=await b.newContext({serviceWorkers:'block'}),p=await c.newPage();let ts=1;p.on('pageerror',e=>errs.push(e.message));
await c.route(/^https?:\/\/(?!localhost)/,r=>/script\.google/.test(r.request().url())&&/op\.site/.test(r.request().postData()||'')?r.fulfill({contentType:'application/json',headers:{'access-control-allow-origin':'*'},body:JSON.stringify({ok:true,value:{code:'abc',name:'假醫院',dept:'假科',be:'',ts,cfg:ts>1?{topSur:'同事改的'}:{}}})}):r.abort());
const U=`http://localhost:${P}/index.html?site=abc`;await p.goto(U).catch(()=>{});await p.waitForTimeout(3500);
const k=await p.evaluate(()=>{const k=Object.keys(localStorage).find(k=>/config\/main$/.test(k));const o=JSON.parse(localStorage[k]);o.ts=9e15;localStorage[k]=JSON.stringify(o);return k});ts=5;
await p.goto(U).catch(()=>{});await p.waitForTimeout(2500);assert.deepStrictEqual(errs,[],'沒有 JS 錯誤');assert.ok(/假醫院[^]*套用同事改的新設定/.test(await p.textContent('#siteBar')),'標語列有畫，也有提醒新設定');
await b.close();srv.close();console.log('✓ 各院刀房版：雲端設定比網頁本體先回來也不會出錯')})().catch(e=>{console.error(e);process.exit(1)})
