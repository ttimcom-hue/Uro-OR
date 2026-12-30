// 讓網站可加到主畫面。網頁和程式先抓最新版；離線，或訊號很差等超過 2.5 秒（WAIT）時先用上次存的版本，背景繼續抓，下次打開就是新的。
// 圖片（圖示、教學截圖）先用手機裡存好的，背景再抓新版，下次打開就換上：少等網路、少用流量。
const C='uro-v1',WAIT=2500;
self.addEventListener('install',e=>self.skipWaiting());
self.addEventListener('activate',e=>e.waitUntil(self.clients.claim()));
const isImg=r=>r.destination==='image'||/\.(png|jpe?g|webp|gif|svg|ico)$/i.test(new URL(r.url).pathname);
self.addEventListener('fetch',e=>{const r=e.request;if(r.method!=='GET'||new URL(r.url).origin!==location.origin)return;
 // 網頁和程式要跟伺服器確認有沒有新版（no-cache），不然瀏覽器自己的快取可能給 10 分鐘前的舊版（2026-12-30 急診刀分頁看起來變回舊的）
 const net=()=>(isImg(r)?fetch(r):r.mode==='navigate'?fetch(r.url,{cache:'no-cache',credentials:'same-origin'}):fetch(r,{cache:'no-cache'})).then(res=>{if(res.ok){const cp=res.clone();caches.open(C).then(c=>c.put(r,cp))}return res});
 if(isImg(r)){e.respondWith(caches.match(r).then(m=>{const n=net();if(m){e.waitUntil(n.catch(()=>{}));return m}return n}));return}
 // 開刀房、電梯訊號差時不用一直等白畫面：等超過 WAIT 就先給上次的；沒存過就只能等網路
 const n=net(),old=()=>caches.match(r);e.waitUntil(n.catch(()=>{}));
 e.respondWith(new Promise((ok,no)=>{let done=0;const t=setTimeout(()=>old().then(m=>{if(m&&!done){done=1;ok(m)}}).catch(()=>{}),WAIT);
  n.then(x=>{clearTimeout(t);if(!done){done=1;ok(x)}},err=>{clearTimeout(t);if(!done)old().then(m=>m||(r.mode==='navigate'?caches.match('./'):null)).then(m=>m?ok(m):no(err),no)})}))});
// 🔔 手機通知（Push.gs）：推播本身沒有內容。收到後用這台裝置的訂閱代號（推播網址的 SHA-256）去問伺服器這則寫什麼，
// 伺服器只回一般文字（例如「科務入口有 1 則新公告」），沒有病人資料；問不到就顯示通用文字。伺服器網址由科務入口開通知時存進 uro-push 快取。
const b64u=b=>btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
self.addEventListener('push',e=>e.waitUntil((async()=>{let m=null;
 try{const r0=await (await caches.open('uro-push')).match('cfg'),cfg=r0&&await r0.json(),sub=await self.registration.pushManager.getSubscription();
  if(cfg&&/^https:\/\/script\.google\.com\//.test(cfg.url)&&sub){const id=b64u(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(sub.endpoint))).slice(0,22);
   const j=await (await fetch(cfg.url+(cfg.url.includes('?')?'&':'?')+'action=pushmsg&id='+id+'&token='+encodeURIComponent(cfg.token||''))).json();
   if(j&&j.ok&&j.value&&Date.now()-(j.value.ts||0)<36e5)m=j.value}}catch(x){}
 m=m||{t:'泌尿科網站有新通知',b:'點開查看',u:'hub.html'};
 return self.registration.showNotification(String(m.t).slice(0,80),{body:String(m.b||'').slice(0,120),icon:'hub-icon-192.png',badge:'hub-icon-192.png',tag:'uro-'+(m.u||''),renotify:true,data:{u:m.u}})})()));
self.addEventListener('notificationclick',e=>{e.notification.close();let u=new URL('hub.html',self.registration.scope);
 try{const x=new URL((e.notification.data&&e.notification.data.u)||'hub.html',self.registration.scope);if(x.origin===location.origin)u=x}catch(x){}
 e.waitUntil(clients.matchAll({type:'window',includeUncontrolled:true}).then(L=>{const w=L.find(c=>c.url.split(/[?#]/)[0]===u.href.split(/[?#]/)[0]);return w?w.focus():clients.openWindow(u.href)}))});
