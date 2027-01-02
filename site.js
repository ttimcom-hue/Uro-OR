/* 各網站共用（調度板、科務入口、晨會、行事曆、排班、癌症討論會）：📲 加到主畫面、🔗 一鍵分享、提示訊息 toast()、複製 copyText()、service worker。
   每頁在主程式裡設定：window.SITE=Object.assign(window.SITE||{},{page:'meeting.html',title:'泌尿科科會',icon:'meeting-apple-touch-icon.png?v=3'})；
   同一頁有好幾個入口時加 q:'exam=atls'；分享連結和預設不同（例如排班要帶月份）時再加 shareLink:()=>網址；安裝視窗要多一段說明時加 installNote。
   頁面上的按鈕：<a data-inst>📲 加到主畫面</a>、<a data-share>🔗 分享</a>。
   Google 網址版（Code.gs 的 gasPage_）會把這個檔直接嵌進頁面；嵌不進去時頁面會改從 jsDelivr 載入。 */
(function(){
if(window.__siteJs)return;window.__siteJs=1;
const SITE=window.SITE=window.SITE||{};
const dir=()=>location.origin+location.pathname.replace(/[^/]*$/,'');
const page=()=>SITE.page||location.pathname.split('/').pop()||'index.html';
const title=()=>SITE.title||document.title;
/* 樣式：安裝視窗 */
try{const st=document.createElement('style');st.textContent='.imodal{position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:flex-end;justify-content:center;z-index:9999;padding:12px}.ibox{background:var(--card,#fff);color:var(--ink,#0f262b);border-radius:16px;max-width:420px;width:100%;padding:16px 18px;font-size:15px;line-height:1.6;box-shadow:0 10px 40px rgba(0,0,0,.3)}.ihead{display:flex;gap:12px;align-items:center;margin-bottom:8px}.ihead img{border-radius:11px}.ibox ol{padding-left:22px;margin:8px 0}.ibox li{margin:4px 0}.ik{display:inline-block;border:1px solid var(--line,#ccc);border-radius:6px;padding:0 6px;font-weight:700}.inote{color:var(--mut,#587076);font-size:13px;margin:4px 0}.ishare{border-top:1px solid var(--line,#ddd);margin-top:10px;padding-top:10px}.ishare input{width:100%;font-size:13px;margin:4px 0}.ibtn{border:1px solid var(--line,#ccc);background:var(--card,#fff);color:inherit;border-radius:10px;padding:8px 14px;font:inherit;min-height:40px;margin:4px 6px 0 0;cursor:pointer}.ibtn.p{background:var(--scrub,#0b5563);color:#fff;border-color:var(--scrub,#0b5563)}@media(min-width:700px){.imodal{align-items:center}}';(document.head||document.documentElement).appendChild(st)}catch(e){}
/* ===== 介面共用（手機與電腦）=====
   手機（≤700px）：標題列的「分享」「加到主畫面」只留圖示、標題字小一點、副標題只佔一行，內容不會被標題列擠到下面；
   輸入框字 16px（iPhone 點輸入框不會自動放大）；調度板的人員名冊、常用連結連結省略（科務入口就有）。
   分頁列：在標題列下面；手機放不下時可以左右滑，右邊淡出提示，目前分頁不在畫面內時自動捲過去；不顯示捲軸。鍵盤操作有清楚的焦點框。 */
try{const st=document.createElement('style');st.textContent=`
:focus-visible{outline:2px solid #2f80ed;outline-offset:2px}
/* 內文連結用各站主色（--lnk，深色模式自動變亮）；:where 不搶頁面自己的設定 */
:where(main,#app) :where(a:not([class])){color:var(--lnk,var(--acc,#0b5563))}
/* 外觀統一（所有網站）：卡片淡淡的陰影、可點的卡片滑過會浮起、按鈕滑過／按下有回饋、標題列淡淡的漸層；系統設定「減少動態效果」時不做動畫 */
.card,.kpi,.tool{box-shadow:0 1px 2px rgba(15,38,43,.04),0 6px 20px rgba(15,38,43,.045)}
a.kpi,a.tool,.tool{transition:box-shadow .15s,transform .15s,border-color .15s}
a.kpi:hover,a.tool:hover,.tool:hover{box-shadow:0 6px 18px rgba(15,38,43,.10);transform:translateY(-1px)}
.btn,.hbtn,.tabs a,.tabs button{transition:filter .12s,background-color .15s,transform .08s}
.btn:hover:not(:disabled){filter:brightness(.96)}.hbtn:hover{background-color:rgba(255,255,255,.24)}
.btn:active:not(:disabled),.hbtn:active{transform:scale(.97)}
.btn:disabled{opacity:.55;cursor:not-allowed}
/* 標題列：同一個顏色由亮到深的斜漸層（深色模式再壓暗，晚上不刺眼）；標題前面是這個網站的 App 圖示（--ico，下面依檔名設定） */
header{background-image:linear-gradient(135deg,light-dark(rgba(255,255,255,.12),rgba(0,0,0,.22)),light-dark(rgba(0,0,0,.22),rgba(0,0,0,.58)))}
header h1{letter-spacing:.02em}header .hrow{align-items:center}
.hasico header h1{position:relative;padding-left:50px;min-height:40px;display:flex;align-items:center;font-size:clamp(22px,2.6vw,29px)}
.hasico header h1::before{content:'';position:absolute;left:0;top:50%;width:40px;height:40px;margin-top:-20px;border-radius:10px;background:var(--ico) center/cover;box-shadow:0 0 0 1.5px rgba(255,255,255,.35),0 2px 8px rgba(0,0,0,.25)}
.hasico header h1 .logo{display:none}.hasico header h1+.sub{margin-top:3px}
/* 卡片：圓角大一點、框線淡一點、陰影柔和；重點卡用淡淡的底色，不用左邊的粗色條 */
.card,.kpi{border-radius:16px;border-color:color-mix(in srgb,var(--line) 75%,transparent)}
.hero,.mine,.lead{border-left-width:1px!important;background-image:linear-gradient(165deg,var(--soft),transparent 55%)}
.kpi b,.big{font-variant-numeric:tabular-nums}
@media (prefers-reduced-motion:reduce){*{transition:none!important;scroll-behavior:auto!important}}
.tabs{scrollbar-width:none;scroll-behavior:smooth}.tabs::-webkit-scrollbar{display:none}
/* 電腦：分頁多時按鈕窄一點，還是放不下就換行，不會被切掉找不到 */
@media (min-width:701px){header .tabs{flex-wrap:wrap}header .tabs a,header .tabs button{padding-left:12px;padding-right:12px}}
@media (max-width:700px){
 header h1{font-size:21px!important;line-height:1.15!important}.hasico header h1{padding-left:38px;min-height:30px}.hasico header h1::before{width:30px;height:30px;margin-top:-15px;border-radius:8px}header .hrow{gap:8px!important}
 header #sub{white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:calc(100vw - 32px)}
 header [data-share],header [data-inst]{font-size:0!important;padding:4px 11px!important;min-height:34px;display:inline-flex!important;align-items:center;justify-content:center;gap:0!important}
 header [data-share]::before{content:'🔗';font-size:17px}
 header [data-inst]::before{content:'📲';font-size:17px}
 /* 手指好按：標題列按鈕、分類篩選至少 36px 高 */
 header .hbtn,.cats .cat{min-height:36px}header a.hbtn{display:inline-flex;align-items:center}
 input:not([type=checkbox]):not([type=radio]):not([type=range]),select,textarea{font-size:16px!important}
 .hub a[href="hub.html#people"],.hub a[href="hub.html#links"]{display:none!important}
 /* 分頁列在標題列下面（2026-12-24 從畫面最下面移回來）；放不下時可以左右滑，右邊淡出 */
 header .tabs{margin-top:10px!important}
 header .tabs a,header .tabs button{padding:9px 12px!important;font-size:14px!important}
 .tabs.tabs-more{-webkit-mask-image:linear-gradient(to right,#000 calc(100% - 36px),transparent);mask-image:linear-gradient(to right,#000 calc(100% - 36px),transparent)}
}`;(document.head||document.documentElement).appendChild(st)}catch(e){}
/* 標題列圖示：檔名對應的 App 圖示；Google 網址版（OR_PAGE）改從 jsDelivr 拿同一張圖 */
try{const G=window.OR_HOST==='gas',f=G?({board:'index'})[window.OR_PAGE]||window.OR_PAGE:(location.pathname.split('/').pop()||'index.html').replace('.html',''),p={index:'',hub:'hub-',portal:'hub-',meeting:'meeting-',calendar:'calendar-',roster:'roster-',cancer:'cancer-',handoff:'handoff-',study:'study-',surg:'surg-',research:'research-'}[f];
 if(p!==undefined&&/^http/.test(location.protocol)&&(G||!/google/.test(location.hostname))){const h=document.documentElement;h.classList.add('hasico');h.style.setProperty('--ico','url('+(G?'https://cdn.jsdelivr.net/gh/ttimcom-hue/Uro-OR@main/':dir())+p+'icon-192.png)')}}catch(e){}
let tabsT=0;
function tabsFix(){document.querySelectorAll('.tabs').forEach(t=>{const upd=()=>t.classList.toggle('tabs-more',t.scrollLeft+t.clientWidth<t.scrollWidth-6);
 if(!t.__tf){t.__tf=1;t.addEventListener('scroll',upd,{passive:true})}
 const a=t.querySelector('[aria-current=page],[aria-selected=true]');
 if(a&&t.scrollWidth>t.clientWidth){const L=a.offsetLeft-t.offsetLeft,R=L+a.offsetWidth;if(L<t.scrollLeft||R>t.scrollLeft+t.clientWidth)t.scrollLeft=Math.max(0,L-24)}
 upd()})}
try{new MutationObserver(()=>{clearTimeout(tabsT);tabsT=setTimeout(()=>{tabsFix();try{navFix()}catch(e){}},60)}).observe(document.documentElement,{childList:true,subtree:true});addEventListener('resize',()=>{clearTimeout(tabsT);tabsT=setTimeout(tabsFix,120)})}catch(e){}
/* 📥 上傳排隊（科務入口 upCard、行事曆「每月開會行程」）：一次選好幾個檔，照選的順序一個一個讀；讀的時候還可以再加。
   每個檔記住加入當時選的「班表月份」。失敗、只讀到一部分或沒讀到的旁邊有「重跑」，不用重選；也可以「重跑全部」。
   班表不存檔，檔案只留在這一頁的記憶體，關掉就要重選（還沒讀完離開會提醒）。同一個檔重跑，伺服器用檔案內容 MD5 當代號蓋過，不會重複。
   AI 額度用完、太忙、沒登入：這個標失敗並說明原因，後面的先不送，不自動重試。o.send(f,mo)→回傳值、o.result(name,v)→說明、o.draw() 重畫 */
SITE.upQueue=function(o){const Q=[];let run=false,n=0;
 const STOP=/429|額度|quota|RESOURCE_EXHAUSTED|overload|529|太忙|rate.?limit|請先登入|API_KEY|GEMINI_KEY/i;
 const E=t=>String(t==null?'':t).replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';'),bad=x=>x.st==='fail'||x.st==='part'||x.st==='none';
 const draw=()=>{try{o.draw()}catch(e){}};
 async function go(){if(run)return;run=true;try{for(;;){const it=Q.find(x=>x.st==='wait');if(!it)break;it.st='run';it.msg='';draw();
   try{const v=(await o.send(it.f,it.mo))||{};it.st=v.err?'part':(v.n||v.duty||v.lv)?'ok':'none';it.msg=o.result(it.f.name,v)}
   catch(e){const m=String(e&&e.message||e).slice(0,160);it.st='fail';
    if(STOP.test(m)){it.msg=(/登入/.test(m)?'':'AI 額度用完或太忙：')+m+'。後面的先不送，過一段時間再按「重跑全部」。';Q.forEach(x=>{if(x.st==='wait'){x.st='fail';x.msg='還沒送出（前一個檔失敗，先暫停）'}})}
    else it.msg='失敗：'+m}
   draw()}}finally{run=false;draw()}}
 const api={
  add(files,mo){[].slice.call(files||[]).forEach(f=>{const it={id:++n,f,mo:mo||'',st:'wait',msg:''};if(f.size>20*1024*1024){it.st='big';it.msg='檔案太大（上限 20 MB），請壓縮或拆開後再選'}Q.push(it)});draw();go()},
  redo(id){Q.forEach(x=>{if((id==null?bad(x):x.id===+id)&&x.st!=='run'&&x.st!=='big'){x.st='wait';x.msg=''}});draw();go()},
  del(id){const i=Q.findIndex(x=>x.id===+id&&x.st!=='run');if(i>=0)Q.splice(i,1);draw()},
  clear(){for(let i=Q.length-1;i>=0;i--)if(Q[i].st==='ok')Q.splice(i,1);draw()},
  /* 選檔用的 <input type=file> 放在 body 最後、不跟著畫面重畫：手機選檔時頁面會先被藏起來，回來時網頁重新整理首頁（load→render），
     原本放在卡片裡的 input 被換掉，選好的檔案就沒人收到、畫面什麼都不寫。o.id 給測試用，o.accept 預設 PDF 與圖片 */
  pick(mo){let i=document.getElementById(o.id||'upqFile');if(!i){i=document.createElement('input');i.type='file';i.id=o.id||'upqFile';i.multiple=true;i.accept=o.accept||'application/pdf,image/*';i.hidden=true;
    i.addEventListener('change',()=>{const F=[].slice.call(i.files||[]);i.value='';if(F.length)api.add(F,typeof i.__mo==='function'?i.__mo():i.__mo)});document.body.appendChild(i)}
   i.__mo=mo;i.click()},
  pending:()=>Q.some(x=>x.st==='wait'||x.st==='run'),items:()=>Q.slice(),
  html(){if(!Q.length)return'';const L={wait:'⏳ 等待中',run:'🔄 讀取中…',ok:'✓ 完成',part:'⚠ 讀到一部分',none:'✗ 沒讀到',fail:'✗ 失敗',big:'✗ 太大'},nb=Q.filter(bad).length,mo=m=>m?`（班表 ${+m.slice(0,4)}/${+m.slice(5)}）`:'';
   return `<div class="upq" style="margin-top:6px;border:1px solid var(--line,#ddd);border-radius:8px;padding:4px 8px">${Q.map(x=>`<div class="row" data-uqid="${x.id}" style="gap:6px;padding:4px 0;border-bottom:1px solid var(--line,#eee);align-items:flex-start"><span style="flex:1;min-width:0"><b>${L[x.st]}</b> ${E(x.f.name)}<span class="note">${mo(x.mo)}</span>${x.msg?`<br><span class="note">${E(x.msg)}</span>`:''}</span>${bad(x)?`<button class="btn s" data-uq="redo" data-id="${x.id}">🔁 重跑</button>`:''}${x.st!=='run'&&x.st!=='wait'?`<button class="btn s" data-uq="del" data-id="${x.id}" aria-label="從清單移除">✕</button>`:''}</div>`).join('')}
    <div class="row" style="gap:6px;padding-top:4px;flex-wrap:wrap"><span class="note" style="flex:1">${api.pending()?'正在一個一個讀，可以先做別的事，但先不要關掉這一頁。':'檔案只留在這一頁（班表不存檔），關掉或重新整理後要重跑就得重選。'}</span>${nb>1?`<button class="btn s" data-uq="redo">🔁 重跑全部（${nb}）</button>`:''}${Q.some(x=>x.st==='ok')?'<button class="btn s" data-uq="clear">清掉完成的</button>':''}</div></div>`}};
 document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-uq]');if(!b)return;const a=b.dataset.uq;if(a==='redo')api.redo(b.dataset.id);else if(a==='del')api.del(b.dataset.id);else if(a==='clear')api.clear()});
 addEventListener('beforeunload',e=>{if(api.pending()){e.preventDefault();e.returnValue='還有檔案沒讀完'}});
 return api};
/* 提示訊息與複製（頁面直接呼叫 toast()、copyText()） */
/* 🔁 AI 功能斷線拿回結果（Code.gs 的 jobKeep_／jobGet_）：AI（Gemini／Claude）要等 20 秒到幾分鐘，手機切 App、醫院網路或 Google 中途斷線時
   瀏覽器只會說「Failed to fetch」，但伺服器其實還在跑。送出時自動帶隨機代號 job；斷線就每 4 秒用 ?action=job&id= 拿回同一份結果（從送出算起最多 6.5 分鐘，不重跑 AI）。 */
const AI_POST=/^(meetingText|meetingUpload|meetingUrl|rosterDoc|ask|study\.(explain|classify|qgen|oral|oralAnswer|oralEnd|oralFeedback|caseGen|cardGen|cardChs|cardNote|hlCard))$/,AI_GET=/^(meetingScan|meetingCal|confRefresh)$/;
const GAS_EXEC=/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec/;
SITE.aiJob={post:AI_POST,get:AI_GET,wait:4000,max:39e4};
if(window.fetch&&!window.fetch.__aiJob){const F=window.fetch.bind(window);
 const jid=()=>{let t='';for(let i=0;i<24;i++)t+='abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random()*36)];return t};
 /* 拿回結果時畫面下方一直顯示狀態與已等幾秒（不只閃一下 toast），結束就收起來 */
 const bar=t=>{try{if(typeof document==='undefined'||!document.body)return;let d=document.getElementById('aiJobBar');
  if(t==null){if(d)d.remove();return}if(!d){d=document.createElement('div');d.id='aiJobBar';d.setAttribute('role','status');d.style.cssText='position:fixed;left:50%;bottom:calc(24px + env(safe-area-inset-bottom));transform:translateX(-50%);background:#0f262b;color:#fff;padding:10px 18px;border-radius:12px;font-size:14px;z-index:10001;box-shadow:0 6px 24px rgba(0,0,0,.3);max-width:90vw;text-align:center';document.body.appendChild(d)}d.textContent=t}catch(e){}};
 const back=async(u,tok,job,err,ts0)=>{const J=SITE.aiJob,q=u.split('?')[0]+'?action=job&id='+job+'&token='+encodeURIComponent(tok||'');
  /* Apps Script 一次最多跑 6 分鐘：從送出算起 J.max（6.5 分鐘）還沒有結果，就是伺服器那邊也中斷了 */
  try{while(Date.now()-ts0<J.max){bar('🔁 連線中斷，AI 還在處理，正在拿回結果…（已等 '+Math.round((Date.now()-ts0)/1000)+' 秒，最多約 6 分鐘）');await new Promise(r=>setTimeout(r,J.wait));
   try{const r=await F(q),j=await r.clone().json();if(j&&j.ok===false&&j.err==='pending')continue;if(j&&j.ok===false&&j.err==='job')break;return r}catch(e){}}}finally{bar(null)}
  const x=new Error('連線中斷，AI 結果也拿不回來（可能網路不穩、AI 太忙或檔案太大）：上傳的檔案請重新整理頁面，看「已上傳／讀到的檔案」有沒有讀到；沒有再傳一次');x.cause=err;throw x};
 const W=async function(u,o){const url=typeof u==='string'?u:(u&&u.url)||'';if(!GAS_EXEC.test(url))return F(u,o);
  if(o&&String(o.method||'').toUpperCase()==='POST'&&typeof o.body==='string'){let b=null;try{b=JSON.parse(o.body)}catch(e){}
   if(!b||typeof b!=='object'||!SITE.aiJob.post.test(String(b.action||''))||b.job)return F(u,o);
   b.job=jid();const ts0=Date.now();try{return await F(u,Object.assign({},o,{body:JSON.stringify(b)}))}catch(e){if(e&&e.name==='AbortError')throw e;return back(url,b.token,b.job,e,ts0)}}
  if(typeof u==='string'&&(!o||!o.method||String(o.method).toUpperCase()==='GET')){const m=u.match(/[?&]action=([^&#]*)/);
   if(m&&SITE.aiJob.get.test(decodeURIComponent(m[1]))&&!/[?&]job=/.test(u)){const job=jid(),tk=(u.match(/[?&]token=([^&#]*)/)||[])[1]||'';
    const ts0=Date.now();try{return await F(u+'&job='+job,o)}catch(e){if(e&&e.name==='AbortError')throw e;return back(url,decodeURIComponent(tk),job,e,ts0)}}}
  return F(u,o)};
 W.__aiJob=1;window.fetch=W}
window.toast=function(t){const d=document.createElement('div');d.textContent=t;d.setAttribute('role','status');d.style.cssText='position:fixed;left:50%;bottom:'+(matchMedia('(max-width:700px)').matches?'calc(24px + env(safe-area-inset-bottom))':'24px')+';transform:translateX(-50%);background:#0f262b;color:#fff;padding:10px 18px;border-radius:99px;font-size:14px;z-index:10000;box-shadow:0 6px 24px rgba(0,0,0,.3);max-width:90vw;text-align:center';document.body.appendChild(d);setTimeout(()=>d.remove(),2600)};
window.copyText=async function(t){try{await navigator.clipboard.writeText(t);return true}catch(e){const a=document.createElement('textarea');a.value=t;a.style.cssText='position:fixed;opacity:0';document.body.appendChild(a);a.select();let ok=false;try{ok=document.execCommand('copy')}catch(x){}a.remove();return ok}};
/* 刀房分配的指紋：調度板存刀表時算好每位住院醫師的刀房（days/日期.out={sig,r}），科務入口「我的今天」用同一個算法比對；
   刀表、名單、值班、休假或設定之後又改過就對不上，入口改寫「請看調度板」，不會顯示過期的分配。 */
window.daySig=function(d,c){const ad=n=>{const x=new Date(d.date+'T00:00:00Z');x.setUTCDate(x.getUTCDate()+n);return x.toISOString().slice(0,10)},k={},cov=l=>l&&l.from<=ad(1)&&(l.to||l.from)>=ad(-1);
 for(const f in c)if(!/^(duty|leaves|vsLeaves|dutyRoster|exRes)$/.test(f))k[f]=c[f];
 const o={cases:d.cases,st:d.st,cfg:k,duty:[-1,0,1].map(n=>(c.duty||{})[ad(n)]||[]),lv:(c.leaves||[]).filter(cov),vl:(c.vsLeaves||[]).filter(cov)};
 const s=JSON.stringify(o,(q,v)=>q[0]==='_'?undefined:v&&typeof v==='object'&&!Array.isArray(v)?Object.keys(v).sort().reduce((a,z)=>(a[z]=v[z],a),{}):v);
 let h=5381;for(let i=0;i<s.length;i++)h=(h*33^s.charCodeAt(i))>>>0;return h.toString(36)+s.length.toString(36)};
/* ===== 📲 加到主畫面 ===== */
let bip=null;addEventListener('beforeinstallprompt',e=>{e.preventDefault();bip=e});
try{if('serviceWorker' in navigator&&/^https:/.test(location.protocol)&&!/claude|googleusercontent/.test(location.host))navigator.serviceWorker.register('sw.js').catch(()=>{})}catch(e){}
const instLink=()=>(window.OR_HOST==='gas'||location.protocol==='file:'?'https://ttimcom-hue.github.io/Uro-OR/':dir())+page()+'?'+(SITE.q?SITE.q+'&':'')+'openExternalBrowser=1';   // SITE.q：同一頁有兩個入口時要帶的參數（surg.html?exam=atls）
function showInstall(){const ua=navigator.userAgent,inApp=/Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(ua),ios=/iPhone|iPad|iPod/i.test(ua)||(/Macintosh/.test(ua)&&navigator.maxTouchPoints>1),and=/Android/i.test(ua);
 const steps=inApp?`<p><b>你現在是在 LINE 裡面開啟的</b>，要先換到手機瀏覽器才能加到主畫面。</p><button class="ibtn p" data-iext>用 ${ios?'Safari':'Chrome'} 開啟</button><p class="inote">開啟後再按一次「📲 加到主畫面」。</p>`
  :ios?`<ol><li>點 Safari 下方（或上方）的<b>分享</b>按鈕 <span class="ik">⬆︎</span></li><li>往下滑，點<b>「加入主畫面」</b> <span class="ik">＋</span></li><li>右上角按<b>「新增」</b></li></ol><p class="inote">要用 Safari 開才有這個選項；Chrome 也可以從「分享」裡找到。</p>`
  :and?`<ol><li>點 Chrome 右上角 <span class="ik">⋮</span></li><li>點<b>「新增至主畫面」</b>或<b>「安裝應用程式」</b></li><li>按<b>「安裝」</b></li></ol>`
  :`<ol><li>Chrome／Edge：網址列右邊的 <span class="ik">⊕</span> 安裝圖示，或選單 →「安裝」</li><li>手機上用 Safari／Chrome 開這個網址，再按「📲 加到主畫面」</li></ol>`;
 const m=document.createElement('div');m.className='imodal';
 m.innerHTML=`<div class="ibox"><div class="ihead">${SITE.icon?`<img src="${SITE.icon}" alt="" width="48" height="48">`:''}<div><b>加到主畫面</b><div class="inote">之後點圖示就能直接打開，像 App 一樣</div></div></div>${steps}${SITE.installNote?`<p class="inote">${SITE.installNote}</p>`:''}
 <div class="ishare"><b>分享給大家</b><p class="inote">把這個連結貼到 LINE 群組，大家點開會自動用手機瀏覽器開啟，再按「📲 加到主畫面」即可。</p><input readonly value="${instLink()}"><button class="ibtn" data-icopy>複製安裝連結</button></div><button class="ibtn" data-iclose>關閉</button></div>`;
 document.body.appendChild(m);
 m.addEventListener('click',async e=>{if(e.target===m||e.target.closest('[data-iclose]'))m.remove();if(e.target.closest('[data-iext]'))location.href=instLink();
  if(e.target.closest('[data-icopy]')){if(await copyText(title()+'（點開後按「📲 加到主畫面」）\n'+instLink()))e.target.textContent='已複製 ✓';else{const ip=m.querySelector('.ishare input');ip.select()}}})}
document.addEventListener('click',async e=>{const a=e.target.closest&&e.target.closest('[data-inst]');if(!a)return;e.preventDefault();e.stopPropagation();
 if(bip){bip.prompt();try{await bip.userChoice}catch(x){}bip=null;return}showInstall()},true);
/* ===== 🔗 一鍵分享（[data-share]）=====
   手機：叫出系統分享選單（LINE、訊息、複製…）；電腦或不支援時：直接複製連結並顯示提示。
   預設連結＝目前這一頁（含分頁 #），加 openExternalBrowser=1 讓 LINE 用手機瀏覽器開啟。 */
const defLink=()=>{const h=location.hash&&!/^#(home)?$/.test(location.hash)?location.hash:'';return instLink()+h};
document.addEventListener('click',async e=>{const a=e.target.closest&&e.target.closest('[data-share]');if(!a)return;e.preventDefault();e.stopPropagation();
 const url=(SITE.shareLink||defLink)(),text=title()+'（點開後可按「📲 加到主畫面」）';
 if(navigator.share&&/Android|iPhone|iPad|iPod/i.test(navigator.userAgent)){try{await navigator.share({title:title(),text,url});return}catch(x){if(x&&x.name==='AbortError')return}}
 if(await copyText(text+'\n'+url))toast('✓ 已複製連結，貼到 LINE 或訊息就能分享');else prompt('複製這個連結分享給大家：',url)},true);
/* ===== ▾ 網站快速切換（2026-12-29 使用者要求：不用每次回科務入口）=====
   點標題列的網站名稱（旁邊有「所有網站」按鈕，手機只有九宮格圖示）就跳出所有網站的清單，下面「其他」是人員名冊、常用連結、意見回饋、分享、加到主畫面（標題列原本那幾顆收起來），直接換過去；不另外佔版面。新增網站要加進 NAV（test/site-nav-test.js 會比對科務入口的 TOOLS）。
   外院版本（?site=）、展示版、外院帳號（頁面設 SITE.noNav=()=>true）不顯示。Google 網址版（院內電腦常用）也有：Code.gs 的 gasPage_ 會把站內連結改成 Google 網址，它不認得的頁（open.html）連到 GitHub Pages。 */
const NAV=[['hub.html','🏠','科務入口'],['./','🗓️','刀房調度板'],['handoff.html','📝','交班'],['cancer.html','🎗️','癌症討論會'],['meeting.html','🕣','科會'],['calendar.html','📆','行事曆'],['roster.html','🧮','住院醫師排班'],['study.html','📚','專科讀書'],['surg.html?exam=surg','🩺','外專讀書'],['surg.html?exam=atls','🚑','ATLS 讀書'],['research.html','📑','研究論文'],['aplus.html','🧰','院內小工具'],['open.html','🏥','Uro 工具箱']];
/* 選單下面的「其他」：原本調度板標題下那排連結和各頁的分享、加到主畫面（2026-12-30 使用者要求收進來，頁首更簡潔） */
const NAV_MORE=[['hub.html#people','👥','人員名冊'],['hub.html#links','🔖','常用連結'],['hub.html#fb','💬','意見回饋'],['','🔗','分享這一頁','share'],['','📲','加到主畫面','inst']];
SITE.nav=NAV;
const GAS=()=>window.OR_HOST==='gas'&&!!window.OR_EXEC;
const navOn=()=>{try{if(!/^https?:$/.test(location.protocol)||(/google/.test(location.hostname)&&!GAS())||window.URO_DEMO)return false;
 const fn=location.pathname.split('/').pop();if(/[?&]site=/.test(location.search)||/^(portal|demo|open-run|gemini-notes)\.html$/.test(fn))return false;
 /* Uro 工具箱是給各醫院用的：只有本科核可帳號登入後才顯示通往本科網站的「首頁」「所有網站」（2027-01-02） */
 if(fn==='open.html'&&!(window.AUTH&&AUTH.me&&AUTH.me()&&AUTH.me().ok))return false;
 const n=SITE.noNav;return !(typeof n==='function'?n():n)}catch(e){return false}};
const GPG={board:'index.html',hub:'hub.html',calendar:'calendar.html',meeting:'meeting.html',handoff:'handoff.html',cancer:'cancer.html',roster:'roster.html',aplus:'aplus.html',study:'study.html',surg:'surg.html',research:'research.html'};
const GPG_HAS=u=>{const p=u.split('?')[0];return p==='./'||Object.values(GPG).includes(p)};
const navCur=([u])=>{const f=(GAS()?GPG[window.OR_PAGE]:location.pathname.split('/').pop())||'index.html',[p,q]=u.split('?');
 if(p==='./')return f==='index.html';if(p!==f)return false;return !q||location.search.includes(q)||(q==='exam=surg'&&!/exam=/.test(location.search))};
function navFix(){const on=navOn();document.documentElement.classList.toggle('hasnav',on);
 document.querySelectorAll('header h1').forEach(h=>{if(on&&!h.hasAttribute('role')){h.setAttribute('role','button');h.tabIndex=0;h.setAttribute('aria-haspopup','menu');h.title='換到其他網站'}
  else if(!on&&h.getAttribute('role')==='button'){h.removeAttribute('role');h.removeAttribute('tabindex');h.removeAttribute('aria-haspopup');h.removeAttribute('title')}
  /* 🏠 首頁（科務入口）：放在「所有網站」前面，一點就回去（2026-12-30 使用者要求保留）；科務入口本身不放 */
  const home=h.querySelector('.navHome'),want=on&&!navCur(NAV[0]);
  if(want&&!home){const a=document.createElement('a');a.className='navHome';a.href=NAV[0][0];a.title='回科務入口';a.innerHTML='<span aria-hidden="true">🏠</span><b>首頁</b>';h.appendChild(a)}
  else if(!want&&home)home.remove();
  /* 🔑 登入／頭像：和「首頁」「所有網站」同一排（2027-01-02 使用者要求），各頁標題列原本那顆在有選單時藏起來（.abadge） */
  let au=h.querySelector('.navAuth');const bh=on&&window.AUTH&&AUTH.badge?AUTH.badge('hub.html#me'):'';
  if(!bh){if(au)au.remove()}else{if(!au){au=document.createElement('span');au.className='navAuth';h.appendChild(au)}if(au.dataset.h!==bh){au.dataset.h=bh;au.innerHTML=bh}}})}
addEventListener('auth:change',()=>{try{navFix()}catch(e){}});
function navClose(){const m=document.getElementById('navMenu');if(m)m.remove();document.querySelectorAll('header h1[aria-expanded]').forEach(h=>h.removeAttribute('aria-expanded'))}
function navOpen(h){if(document.getElementById('navMenu')){navClose();return}
 const m=document.createElement('nav');m.id='navMenu';m.setAttribute('aria-label','換到其他網站');
 const gh=x=>GAS()&&!GPG_HAS(x[0])?' href="https://ttimcom-hue.github.io/Uro-OR/'+x[0]+'" target="_top"':' href="'+x[0]+'"';
 const stand=(()=>{try{return matchMedia('(display-mode: standalone)').matches||!!navigator.standalone}catch(e){return false}})();
 m.innerHTML='<div class="nvh">所有網站</div><div class="nvg">'+NAV.map(x=>`<a${gh(x)}${navCur(x)?' aria-current="page"':''}><span aria-hidden="true">${x[1]}</span>${x[2]}</a>`).join('')+'</div>'
  +'<div class="nvh">其他</div><div class="nvo">'+NAV_MORE.filter(x=>!(x[3]==='inst'&&stand)).map(x=>x[3]?`<a href="#" data-${x[3]}><span aria-hidden="true">${x[1]}</span>${x[2]}</a>`:`<a href="${x[0]}"><span aria-hidden="true">${x[1]}</span>${x[2]}</a>`).join('')+'</div>';
 document.body.appendChild(m);const r=h.getBoundingClientRect();
 if(innerWidth>700){m.style.left=Math.max(8,Math.min(r.left,innerWidth-m.offsetWidth-8))+'px';m.style.top=(r.bottom+6)+'px'}
 h.setAttribute('aria-expanded','true');const c=m.querySelector('[aria-current]')||m.querySelector('a');if(c)c.focus({preventScroll:true})}
document.addEventListener('click',e=>{const t=e.target;if(t.closest&&t.closest('#navMenu [data-share],#navMenu [data-inst]'))setTimeout(navClose,0)},true);
document.addEventListener('click',e=>{const t=e.target;if(!t.closest)return;
 const h=t.closest('header h1');if(h&&navOn()&&!t.closest('a,button,input,select')){e.preventDefault();navOpen(h);return}
 if(!t.closest('#navMenu'))navClose()});
document.addEventListener('keydown',e=>{const m=document.getElementById('navMenu');
 if(e.key==='Escape'&&m){const h=document.querySelector('header h1[aria-expanded]');navClose();if(h)h.focus();return}
 if((e.key==='Enter'||e.key===' ')&&e.target.matches&&e.target.matches('header h1[role=button]')){e.preventDefault();navOpen(e.target);return}
 if(m&&(e.key==='ArrowDown'||e.key==='ArrowUp')){const L=[...m.querySelectorAll('a')],i=L.indexOf(document.activeElement);e.preventDefault();L[(i+(e.key==='ArrowDown'?1:L.length-1))%L.length].focus()}});
addEventListener('scroll',()=>{if(innerWidth>700)navClose()},{passive:true});
try{const st=document.createElement('style');st.textContent=`
.hasnav header h1[role=button]{cursor:pointer;-webkit-tap-highlight-color:transparent}
.hasnav header h1[role=button]::after{content:'所有網站';display:inline-flex;align-items:center;vertical-align:middle;flex:none;margin-left:12px;padding:4px 12px 4px 30px;border-radius:99px;border:1px solid rgba(255,255,255,.45);background:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12' fill='%23fff'%3E%3Ccircle cx='2' cy='2' r='1.3'/%3E%3Ccircle cx='6' cy='2' r='1.3'/%3E%3Ccircle cx='10' cy='2' r='1.3'/%3E%3Ccircle cx='2' cy='6' r='1.3'/%3E%3Ccircle cx='6' cy='6' r='1.3'/%3E%3Ccircle cx='10' cy='6' r='1.3'/%3E%3Ccircle cx='2' cy='10' r='1.3'/%3E%3Ccircle cx='6' cy='10' r='1.3'/%3E%3Ccircle cx='10' cy='10' r='1.3'/%3E%3C/svg%3E") 11px center/12px no-repeat,rgba(255,255,255,.14);color:#fff;font:600 13px/1.3 system-ui,sans-serif;letter-spacing:.02em;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.12);transition:background-color .15s,border-color .15s}
.hasnav header h1[role=button]:hover::after,.hasnav header h1[aria-expanded]::after{background-color:rgba(255,255,255,.28);border-color:rgba(255,255,255,.7)}
.hasnav header h1 .navHome{display:inline-flex;align-items:center;gap:4px;vertical-align:middle;flex:none;margin-left:12px;padding:4px 12px;border-radius:99px;border:1px solid rgba(255,255,255,.45);background:rgba(255,255,255,.14);color:#fff!important;text-decoration:none;font:600 13px/1.3 system-ui,sans-serif;letter-spacing:.02em;white-space:nowrap;box-shadow:0 1px 3px rgba(0,0,0,.12);transition:background-color .15s,border-color .15s}
.hasnav header h1 .navHome span{font-size:13px}.hasnav header h1 .navHome b{font-weight:600}
.hasnav header h1 .navHome:hover{background-color:rgba(255,255,255,.28);border-color:rgba(255,255,255,.7)}
.hasnav header h1 .navHome+*,.hasnav header h1:has(.navHome)::after{margin-left:6px}
/* 標題下那排連結（調度板）和標題列的分享、加到主畫面都收進選單 */
.hasnav header .abadge{display:none!important}.hasnav header h1 .navAuth{display:inline-flex;vertical-align:middle;margin-left:6px;font-weight:400;letter-spacing:0}.hasnav header h1 .navAuth .abadge{display:inline-flex!important;padding-top:3px!important;padding-bottom:3px!important}
@media (max-width:700px){.hasnav header h1 .navAuth .abn{display:none}.hasnav header h1 .navAuth .abadge:has(img){padding-right:3px!important}}
.hasnav header .hub.row,.hasnav header [data-share],.hasnav header [data-inst]{display:none!important}
@media (max-width:700px){.hasnav header h1 .navHome{margin-left:8px;padding:0;width:32px;height:28px;justify-content:center}.hasnav header h1 .navHome b{display:none}.hasnav header h1 .navHome span{font-size:14px}}
@media (max-width:700px){.hasnav header h1[role=button]::after{content:'';width:32px;height:28px;padding:0;margin-left:8px;background-position:center;background-size:13px}}
#navMenu{position:fixed;z-index:9990;background:var(--card,#fff);color:var(--ink,#0f262b);border:1px solid var(--line,#d5dde0);border-radius:14px;box-shadow:0 12px 36px rgba(0,0,0,.22);padding:8px;min-width:320px;max-width:calc(100vw - 16px);max-height:calc(100vh - 16px);overflow:auto}
#navMenu .nvh{font-size:12px;font-weight:700;color:var(--mut,#587076);padding:4px 10px 2px;letter-spacing:.05em}
#navMenu .nvg{display:grid;grid-template-columns:1fr 1fr;gap:2px}
#navMenu .nvo{display:flex;flex-wrap:wrap;gap:4px;padding:4px 6px 2px;margin-top:2px}
#navMenu .nvh+.nvo{border-top:0}#navMenu .nvg+.nvh{border-top:1px solid var(--line,#e3e8ea);margin-top:6px;padding-top:8px}
#navMenu .nvo a{font-size:13px;padding:6px 10px;border:1px solid var(--line,#d5dde0);border-radius:99px;gap:5px}#navMenu .nvo a span{width:auto}
#navMenu a{display:flex;align-items:center;gap:8px;padding:9px 10px;border-radius:9px;color:inherit!important;text-decoration:none;font-size:15px;white-space:nowrap}
#navMenu a span{width:1.4em;text-align:center}
#navMenu a:hover,#navMenu a:focus-visible{background:var(--soft,rgba(11,85,99,.08))}
#navMenu a[aria-current]{background:var(--soft,rgba(11,85,99,.1));font-weight:700}
@media (max-width:700px){#navMenu{left:8px;right:8px;top:calc(8px + env(safe-area-inset-top));min-width:0}#navMenu a{padding:12px 10px;min-height:44px}}`;(document.head||document.documentElement).appendChild(st)}catch(e){}
/* ===== ❓ 第一次使用的導覽（每個網站各一套）=====
   按右下角「?」才啟動（2026-12-19 起不再第一次打開就自動播放）：畫面變暗，一次圈出一個按鈕並說明，按「下一步」。網址加 ?tour=1 也會播放（科務入口教學頁的「▶ 看導覽」）。
   右下角「❓」隨時再看一次；網址加 ?tour=1 也會直接開始（科務入口「📖 教學」頁的按鈕用這個）。
   步驟寫在下面的 TOURS：s＝要圈的元素（CSS 選擇器，可用逗號列好幾個，取第一個看得到的；沒有 s＝置中說明），t＝標題，d＝說明。
   畫面上找不到的步驟自動跳過（例如沒登入時的按鈕）。改了網站的按鈕要記得更新這裡。 */
const TOURS={
 'index.html':[
  {t:'👋 這是刀房調度板',d:'每天的刀序、人力、急診刀都在這裡。平常看就好，不用改任何東西。'},
  {s:'.dnav',t:'看哪一天',d:'按 ‹ › 換到前一天、後一天；點中間的日期可以直接選。'},
  {s:'section.kpis',t:'今天的重點',d:'今天開幾間房、最晚幾點結束、要不要加班人力。'},
  {s:'.tabs',t:'分頁',d:'「今日排程」看刀序和人力，「急診刀」看預估幾點接，「術前準備」看明天要準備什麼，「📖 教學」有圖文說明。'},
  {s:'[data-imp]',t:'📥 匯入刀表（總醫師）',d:window.OR_SITE?'把刀表連標題列一起複製，按這裡貼上，就會自動排好刀序和人力。':'刀表每天下午 4:30 會自動更新，平常不用按。想馬上更新，登入後按這裡，再按「🔄 馬上從 HIS 更新」。'},
  {s:'[data-edmode]',t:'✏️ 排刀模式（總醫師）',d:'要調整刀序、房間、人力時才按；按「✓ 完成排刀」回到看刀表的畫面。'}],
 'hub.html':[
  {t:'👋 這是科務入口',d:'全科共用的首頁：今天的刀房、值班、休假、公告，和所有網站的入口。'},
  {s:'#q',t:'🔎 全站搜尋',d:'找人員、公告、會議、待辦、教學、連結，打幾個字就出來。電腦按「/」可以直接開始打字。'},
  {s:'#mine',t:'👤 我的今天',d:'選一次自己的名字，之後打開就看到自己今天和明天的刀、值班和要報告的會議。'},
  {s:'#dept',t:'🏥 今日科內',d:'今天和明天的刀房、急診刀、晨會、癌症討論會，還有今晚值班和休假。點數字就會打開那個網站。'},
  {s:'#sites',t:'🧰 工具',d:'所有網站和院內小工具都在這裡，點圖示就打開。'},
  {s:'#tabs a[href="#people"]',t:'人員名冊',d:'全科的名字、級別、在職都在這裡改，所有網站會一起更新。'},
  {s:'#tabs a[href="#fb"]',t:'💬 回饋・更新',d:'有問題、想要新功能就寫在這裡；也看得到每次網站更新了什麼。'},
  {s:'#tabs a[href="#guide"]',t:'📖 教學',d:'每個網站怎麼用的簡單說明，也可以從這裡重看每個網站的導覽。'},
  {s:'#inst [data-alogin],#inst a[href="#me"]',t:'🔑 登入',d:'交班、癌症討論會要用 Google 帳號登入才看得到。沒有權限的話，登入後按「📨 申請存取權」。'}],
 'meeting.html':[
  {t:window.OR_SITE?'👋 這是你們的科會':'👋 這是泌尿科科會',d:(window.OR_SITE?'':'每週二的科部晨會：')+'下次報告什麼、誰報告、重要公告與會議。'},
  {s:'section.hero',t:'下次晨會',d:'下次開會的日期和議程，按「看規劃」看完整內容和之後的安排。'},
  {s:'.tabs',t:'分頁',d:'「晨會規劃」看之後每週誰報告，「事項追蹤」看誰要做什麼，其他是公告、規定、投稿和過去的紀錄。'},
  {s:'.calm>summary',t:'加入自己的行事曆',d:'按「＋日曆」可以把會議加到 Google 日曆或 iPhone 行事曆，前一天會提醒。'},
  {s:'[data-act=edit]',t:'✏️ 編輯（總醫師）',d:'要排晨會、改公告時才按。'}],
 'portal.html':[
  {t:'👋 這是你們的科務入口',d:'今天誰值班、有什麼會、公告和常用連結，都在這一頁。'},
  {s:'.tools',t:'其他功能',d:'刀房、排班、行事曆、科會從這裡進去。'},
  {s:'#me',t:'先選「我是」',d:'選好之後，「今天」會列出你接下來兩週的值班。'},
  {s:'[data-a=edit]',t:'✏️ 編輯',d:'加常用連結、科內資訊，或調整版面順序。改好按最上面的「💾 存回平台」，同事就看得到。'}],
 'calendar.html':[
  {t:'👋 這是科內行事曆',d:'晨會、癌症討論會、Seminar、學會與科內活動，都在同一個月曆。'},
  {s:'select[data-ch=me]',t:'先選「我是」',d:'選好自己之後，就能回覆要不要參加，也會標出自己的值班。'},
  {s:'.mgrid',t:'點一天看活動',d:'點月曆上的某一天，下面會列出那天的所有活動。'},
  {s:'.cats',t:'分類',d:'點分類可以只看某一種活動，例如只看學會。'},
  {s:'[data-act=gsync]',t:'📅 訂閱到 Google 日曆',d:'自己要參加的會議和值班會自動出現在你的 Google 日曆。'},
  {s:'[data-act=edit]',t:'✏️ 編輯',d:'要新增或修改活動時才按。'}],
 'roster.html':[
  {t:'👋 這是住院醫師排班',d:'每個月的值班、門診、輪訓班表，排好後會自動帶進刀房調度板。沒登入只能看班表；要預班、換班或排班請先登入。'},
  {s:'select[data-ch=me]',t:'先選「我是」',d:'選好自己，班表會標出你那一欄。'},
  {s:'.bar',t:'換月份',d:'按 ◀ ▶ 換月份；旁邊會顯示這個月是「草稿」還是「已公告」。'},
  {s:'#tabs [data-v=my]',t:'🙋 預班・換班',d:'在這裡填不能值、想值的日子，也在這裡看自己的班、找人換班。有人找你換班會出現紅色數字。'},
  {s:'#tabs [data-v=rep]',t:'🎤 報告',d:'每個月誰報告什麼。自己的報告可以在這裡填題目。'},
  {s:'[data-act=edit]',t:'✏️ 編輯',d:'總醫師排班時按這裡。上面會出現進度列，照順序一個一個點，紅字是還沒做完的。'},
  {s:'.tabs',t:'分頁',d:'「班表」裡還有週六人力、年休和統計。「匯出・公告」可以把班表貼到 LINE。'}],
 'cancer.html':[
  {t:'👋 這是癌症討論會',d:'每週四的 GU 癌症討論會：下次要討論的個案、討論後的注意事項、統計。需要登入才看得到。'},
  {s:'.tabs',t:'分頁',d:'照順序用：「討論會」挑個案、填結論，再到「待手術」，「要確認」是資料還缺的。'},
  {s:'#mlist',t:'病人名單',d:'一人一列，點開就能看細節、填結論，按「儲存」會同步到交班單。按「＋ 排入」排進下次討論會。'},
  {s:'.more>summary',t:'⋯ 更新與同步',d:'從 Drive 讀最新的討論會名單與紀錄單、馬上同步交班單。'}],
 'handoff.html':[
  {t:'👋 這是交班網站',d:'住院、即將入院、出院和特殊個案的交班。要登入才看得到。'},
  {s:'.tabs',t:'分頁',d:'依病人類別分開；數字是目前的人數。'},
  {s:'#tools a.hbtn[href*="docs.google"]',t:'📄 黃部長交班單',d:'打開原本的 Google 文件交班單。'}],
 'study.html':[
  {t:'👋 這是專科讀書',d:'專科考試的題庫、單字卡、模考與讀書計畫，每個人有自己的進度。需要登入。'},
  {s:'.gbar',t:'等級與經驗值',d:'答題、單字卡、模考、口試都會加經驗值。點這條看成就。不想看可以到「進度」最下面關掉。'},
  {s:'.gboss',t:'每週弱點魔王',d:'每週一挑你最弱的一類。按「出戰」就直接練那一類。'},
  {s:'.tabs',t:'分頁',d:'每天先做「今日」就好。想多練再用單字卡、模考、口試，做錯的會收在「錯題」。其他的在「更多」。'}],
 'surg.html':[
  {t:'👋 這是外科讀書',d:'外專與 ATLS 的背題、刷題、模考。需要登入。'},
  {s:'[data-exam],#tabs a[href*="exam="]',t:'外專或 ATLS',d:'兩個考試的題庫和進度分開，從這裡切換。'},
  {s:'a[href="#fast"]',t:'⚡ 速背',d:'時間不夠就用這個。一輪 10 題：先看答案，馬上考一遍，錯的會自動再考。'},
  {s:'.tabs',t:'分頁',d:'背題、刷題、模考都在這裡，做錯的會收在「錯題」。'},
  {s:'#fyear',t:'選年度',d:'只背、只考某一年的考古題。上傳的題目有寫年度才會出現。'}],
 'research.html':[
  {t:'👋 這是研究論文',d:'IRB 怎麼申請、論文怎麼寫、大家的論文進度，都在這裡。進度和資料集要登入才看得到。'},
  {s:'.tabs',t:'分頁',d:'第一次做研究，先看「IRB」和「寫作」。找現成資料看「資料集」。'},
  {s:'a[href="#us"]',t:'🎯 投 Urological Science',d:'為什麼先投 Urological Science、投稿系統步驟、編輯初審常被退回的地方。'},
  {s:'[data-act=edit]',t:'✏️ 編輯',d:'要新增或修改論文、資料集，先按這裡打開編輯。'},
  {s:'a[href="#irb"]',t:'📝 IRB',d:'送審文件清單和 IRB 草稿產生器：填研究資訊，複製提示詞給 AI 起草計畫書。'}]};
const ENDSTEP={s:'#tourBtn',t:'❓ 隨時再看一次',d:'忘記怎麼用，按右下角的問號就會再跑一次導覽。'};
let TS=null;
function tourSteps(){const L=TOURS[page()];return L?L.concat([ENDSTEP]):null}
const tvis=e=>{if(!e)return false;const r=e.getBoundingClientRect();return r.width>0&&r.height>0&&getComputedStyle(e).visibility!=='hidden'};
function tfind(s){if(!s)return null;for(const x of s.split(',')){const L=[...document.querySelectorAll(x.trim())];const e=L.find(tvis);if(e)return e}return null}
function tourEnd(done){if(!TS)return;TS.el.remove();TS=null;try{localStorage.setItem('or:tour:'+page(),'v1')}catch(e){}removeEventListener('resize',tourPos);removeEventListener('keydown',tourKey,true)}
function tourKey(e){if(!TS)return;if(e.key==='Escape')tourEnd();else if(e.key==='ArrowRight'||e.key==='Enter'){e.preventDefault();tourGo(1)}else if(e.key==='ArrowLeft')tourGo(-1)}
function tourPos(){if(!TS)return;const st=TS.L[TS.i],hl=TS.el.querySelector('.tr-hl'),bx=TS.el.querySelector('.tr-box'),phone=innerWidth<=700;
 const e=st.s?tfind(st.s):null;
 if(e){const r=e.getBoundingClientRect(),p=6;Object.assign(hl.style,{display:'block',left:(r.left-p)+'px',top:(r.top-p)+'px',width:(r.width+2*p)+'px',height:(r.height+2*p)+'px'})}
 else{Object.assign(hl.style,{display:'block',left:'50%',top:'50%',width:'0px',height:'0px'})}
 bx.style.left=bx.style.right=bx.style.top=bx.style.bottom='';
 if(!e){Object.assign(bx.style,{left:'50%',top:'50%',transform:'translate(-50%,-50%)'});return}
 bx.style.transform='';const r=e.getBoundingClientRect(),bh=bx.offsetHeight,bw=bx.offsetWidth;
 if(phone){if(r.top+r.height/2>innerHeight/2){bx.style.top='12px'}else{bx.style.bottom='calc(12px + env(safe-area-inset-bottom))'}bx.style.left='12px';bx.style.right='12px';return}
 let top=r.bottom+14;if(top+bh>innerHeight-10)top=Math.max(10,r.top-bh-14);
 let left=Math.min(Math.max(10,r.left),innerWidth-bw-10);Object.assign(bx.style,{top:top+'px',left:left+'px'})}
function tourShow(){if(!TS)return;const st=TS.L[TS.i],e=st.s?tfind(st.s):null;
 if(st.s&&!e){TS.i+=TS.dir;if(TS.i<0||TS.i>=TS.L.length)return tourEnd(true);return tourShow()}
 const n=TS.L.length,bx=TS.el.querySelector('.tr-box');
 bx.innerHTML=`<div class="tr-n">${TS.i+1} / ${n}</div><b class="tr-t">${st.t}</b><p class="tr-d">${st.d}</p><div class="tr-b"><button data-tr="x" class="tr-skip">${TS.i===n-1?'':'略過'}</button><span>${TS.i?'<button data-tr="p">上一步</button>':''}<button data-tr="n" class="tr-go">${TS.i===n-1?'完成 👍':'下一步'}</button></span></div>`;
 if(e){const r=e.getBoundingClientRect();if(r.top<70||r.bottom>innerHeight-90)e.scrollIntoView({block:'center'})}
 requestAnimationFrame(()=>requestAnimationFrame(tourPos))}
function tourGo(d){if(!TS)return;TS.dir=d;TS.i+=d;if(TS.i>=TS.L.length)return tourEnd(true);if(TS.i<0)TS.i=0;tourShow()}
function tourStart(){const L=tourSteps();if(!L)return;if(TS)tourEnd();const tb=document.getElementById('tourBtn');if(tb)tb.classList.remove('off');
 const el=document.createElement('div');el.className='tr';el.innerHTML='<div class="tr-bk"></div><div class="tr-hl"></div><div class="tr-box" role="dialog" aria-live="polite"></div>';document.body.appendChild(el);
 TS={el,L,i:0,dir:1};el.addEventListener('click',ev=>{const b=ev.target.closest('[data-tr]');if(!b)return;const k=b.dataset.tr;if(k==='x')tourEnd();else tourGo(k==='n'?1:-1)});
 addEventListener('resize',tourPos);addEventListener('keydown',tourKey,true);tourShow()}
window.SITE.tour=tourStart;
try{const st=document.createElement('style');st.textContent=`
.tr{position:fixed;inset:0;z-index:10010}.tr-bk{position:absolute;inset:0}
.tr-hl{position:fixed;border-radius:12px;box-shadow:0 0 0 9999px rgba(10,20,25,.62);transition:all .25s ease;pointer-events:none;outline:3px solid #ffd27a}
.tr-box{position:fixed;max-width:360px;background:var(--card,#fff);color:var(--ink,#0f262b);border-radius:16px;padding:14px 16px 12px;box-shadow:0 12px 40px rgba(0,0,0,.35);font:15px/1.6 "Noto Sans TC","PingFang TC","Microsoft JhengHei",system-ui,sans-serif}
.tr-n{font-size:12px;color:var(--mut,#587076)}.tr-t{display:block;font-size:17px;margin:2px 0 4px}.tr-d{margin:0 0 10px}
.tr-b{display:flex;justify-content:space-between;align-items:center;gap:8px}.tr-b span{display:flex;gap:8px}
.tr-b button{font:inherit;border:1px solid var(--line,#ccc);background:transparent;color:inherit;border-radius:10px;padding:7px 14px;min-height:40px;cursor:pointer}
.tr-b .tr-go{background:var(--scrub,#0b5563);border-color:var(--scrub,#0b5563);color:#fff;font-weight:700}.tr-b .tr-skip{border:0;color:var(--mut,#587076);padding-left:0}
#tourBtn{position:fixed;right:18px;bottom:18px;z-index:950;width:44px;height:44px;border-radius:50%;border:0;background:var(--scrub,#0b5563);color:#fff;font:700 20px/1 system-ui,sans-serif;box-shadow:0 4px 14px rgba(0,0,0,.25);cursor:pointer;opacity:.85}
#tourBtn:hover{opacity:1}#tourBtn.off{transform:translateX(70px);opacity:0;pointer-events:none}#tourBtn{transition:transform .2s,opacity .2s}
@media (max-width:700px){.tr-box{max-width:none;width:calc(100% - 24px)}#tourBtn{bottom:calc(16px + env(safe-area-inset-bottom));right:12px;width:40px;height:40px;font-size:18px}}
@media print{#tourBtn{display:none}}`;(document.head||document.documentElement).appendChild(st)}catch(e){}
function tourInit(){if(!TOURS[page()])return;
 if(!document.getElementById('tourBtn')){const b=document.createElement('button');b.id='tourBtn';b.type='button';b.textContent='?';b.title='使用導覽';b.setAttribute('aria-label','使用導覽');b.addEventListener('click',tourStart);b.addEventListener('focus',()=>b.classList.remove('off'));document.body.appendChild(b);
  // 手機往下捲時收起「?」，不擋內容；往上捲一點就回來
  let y0=scrollY;addEventListener('scroll',()=>{const y=scrollY,d=y-y0;if(Math.abs(d)<8)return;y0=y;b.classList.toggle('off',!TS&&d>0&&y>80&&innerWidth<=700)},{passive:true})}
 let want=false;try{want=new URLSearchParams(location.search).get('tour')==='1'||false}catch(e){}   // 只有 ?tour=1 才自動播放，其他時候按「?」
 if(want)setTimeout(()=>{if(!TS&&!document.querySelector('.imodal,.authm'))tourStart()},1600)}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',tourInit);else tourInit();
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',navFix);else navFix();
})();
