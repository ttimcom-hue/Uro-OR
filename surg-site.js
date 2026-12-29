/* 自己建的讀書網站：surg.html?site=代碼（從 open.html「讀書網站」建立）。沒有 ?site= 時什麼都不做，外科讀書不受影響。
   名稱、顏色、考試清單從平台讀（Open.gs 的 op.quiz），記在這台裝置；題目、作答走 Surg.gs，考試代號是 s:<網站代碼>:<考試>。
   名稱是外人寫的：這裡先去掉 < > " ' ` & \，畫面上再跳脫一次。要在主程式之前載入。測試：node test/open-test.js */
(function(){
var code='';try{code=(new URLSearchParams(location.search).get('site')||'').replace(/[^\w-]/g,'').slice(0,40)}catch(e){}
if(!code||window.OR_HOST==='gas')return;
var API=((typeof location!=='undefined'&&/^(localhost|127\.0\.0\.1)$/.test(location.hostname))?'https://script.google.com/macros/s/LOCAL-TEST/exec':'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec'),K='qsite:'+code;
var c=function(s,n){return String(s==null?'':s).replace(/[<>"'`&\\]/g,'').slice(0,n||60)};
function norm(s){if(!s||!Array.isArray(s.exams)||!s.exams.length)return null;
 return{code:code,ts:+s.ts||0,name:c(s.name),by:c(s.by),d:c(s.d,120),color:/^#[0-9a-f]{6}$/i.test(s.color)?s.color:'#17616e',
  exams:s.exams.map(function(e){return{id:'s:'+code+':'+c(e.k,6),name:c(e.name),cats:(e.cats||[]).map(function(x){return c(x)})}})}}
var raw=null;try{raw=localStorage.getItem(K)}catch(e){}
var cur=null;try{cur=norm(JSON.parse(raw))}catch(e){}
fetch(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify({action:'op.quiz',code:code})}).then(function(r){return r.json()}).then(function(j){
 if(!j.ok)throw new Error(j.err||'連不上');var t=JSON.stringify(j.value);if(!norm(j.value))throw new Error('網站設定不完整');if(t!==raw){localStorage.setItem(K,t);location.reload()}
}).catch(function(e){if(/找不到/.test(e.message))try{localStorage.removeItem(K)}catch(x){}if(!cur||/找不到/.test(e.message))msg('打不開這個讀書網站：'+e.message)});
function msg(t){var f=function(){document.body.innerHTML='<div style="font:16px/1.7 system-ui;padding:40px 20px;text-align:center"><p></p><a href="open.html#study">看其他讀書網站</a></div>';document.querySelector('p').textContent=t};document.body?f():addEventListener('DOMContentLoaded',f)}
/* 第一次打開還沒有設定：主程式先不執行，讀到後重新整理 */
if(!cur){document.write('<p style="font:16px system-ui;padding:40px 20px;text-align:center">讀取讀書網站…</p><plaintext style="display:none">');return}
window.QSITE=cur;
/* 標題的圖示：書本，不用外科讀書的 */
var ICO='data:image/svg+xml,'+encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24"><rect width="24" height="24" fill="'+cur.color+'"/><path d="M12 7.5C10 6 7.5 5.7 5 6v11c2.5-.3 5 0 7 1.500 2-1.500 4.500-1.800 7-1.500V6c-2.500-.3-5 0-7 1.500zV18" fill="none" stroke="#fff" stroke-width="1.600" stroke-linejoin="round"/></svg>');
function start(){var l=document.querySelector('link[rel=manifest]');if(l)l.remove();   // manifest 的首頁是外科讀書；拿掉後「加到主畫面」會用現在這個網址
 var m=document.querySelector('meta[name=apple-mobile-web-app-title]');if(m)m.content=cur.name;
 var st=document.createElement('style');st.textContent=':root{--scrub:'+cur.color+';--acc:light-dark('+cur.color+',color-mix(in srgb,'+cur.color+' 55%,#fff));--soft:color-mix(in srgb,'+cur.color+' 12%,var(--card))}.ex button.on{color:'+cur.color+'}.ex{flex-wrap:wrap;border-radius:18px}.hasico header h1::before{background:url("'+ICO+'") center/cover!important}';document.head.appendChild(st);
 document.title=cur.name;var h=document.querySelector('h1');if(h)h.textContent=cur.name}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
