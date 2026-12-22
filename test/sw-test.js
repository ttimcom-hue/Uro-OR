// 離線快取（sw.js）測試：網頁和程式網路優先；圖片先給快取、背景更新；跨網域不管。假的 caches／fetch，不連網。
// 用法：node test/sw-test.js
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const store=new Map();let netOK=true,netCalls=0;
const cache={put:async(r,res)=>store.set(r.url,res),match:async r=>store.get(typeof r==='string'?new URL(r,'https://x.io/').href:r.url)};
const L={};const self={addEventListener:(t,f)=>L[t]=f,skipWaiting(){},clients:{claim(){}}};
let slow=0;
const ctx={self,setTimeout:(f,ms)=>setTimeout(f,ms/50),clearTimeout,location:{origin:'https://x.io'},URL,caches:{open:async()=>cache,match:r=>cache.match(r)},
 fetch:async r=>{netCalls++;if(slow)await new Promise(s=>setTimeout(s,slow));if(!netOK)throw new Error('off');return {ok:true,body:'net:'+r.url+':'+netCalls,clone(){return this}}}};
vm.runInNewContext(fs.readFileSync(require('path').join(__dirname,'..','sw.js'),'utf8'),ctx);
async function go(url,dest){let p,w=[];const r={method:'GET',url,destination:dest};L.fetch({request:r,respondWith:x=>p=x,waitUntil:x=>w.push(x)});if(!p)return null;const res=await p;await Promise.all(w);await new Promise(s=>setTimeout(s,5));return res.body}
(async()=>{
 assert.match(await go('https://x.io/icon.png','image'),/net:.*:1/);           // 第一次：網路
 assert.match(await go('https://x.io/icon.png','image'),/:1$/);                 // 第二次：先給快取（舊的）
 assert.equal(netCalls,2);                                                       // 同時背景更新
const t3=await go("https://x.io/icon.png","image");assert.match(t3,/:2$/); //拿到更新版
 netOK=false;assert.match(await go("https://x.io/icon.png","image"),/:3$/);     // 離線：快取
 netOK=true;const a=await go('https://x.io/hub.html','document');assert.match(a,/net:/); // 網頁：網路優先
 netOK=false;assert.equal(await go('https://x.io/hub.html','document'),a);       // 離線：快取
 // 訊號差：等超過 WAIT（2.5 秒，測試縮成 50 毫秒）先給上次的，背景抓到的下次就用得到；沒存過的頁面等網路
 netOK=true;slow=150;const t0=Date.now();let p;const w=[];L.fetch({request:{method:'GET',url:'https://x.io/hub.html',destination:'document'},respondWith:x=>p=x,waitUntil:x=>w.push(x)});
 assert.equal((await p).body,a);assert(Date.now()-t0<130,'不等慢的網路');await Promise.all(w);await new Promise(s=>setTimeout(s,5));
 assert.match(await go('https://x.io/first.html','document'),/first/);slow=0;
 netOK=false;assert.notEqual(await go('https://x.io/hub.html','document'),a,'背景抓到的新版已存好');
 assert.equal(await go('https://y.io/a.png','image'),null);                      // 跨網域不管
 netOK=false;let err=0;try{await go('https://x.io/new.png','image')}catch(e){err=1}assert.equal(err,1); // 沒快取又離線：失敗
 console.log('sw 測試通過')})().catch(e=>{console.error(e);process.exit(1)});
