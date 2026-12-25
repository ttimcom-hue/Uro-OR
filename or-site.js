/* 各醫院自己的刀房版、排班與行事曆：index.html、roster.html、calendar.html 加 ?site=代碼（從 open.html「刀房版」進來）。沒有 ?site= 時什麼都不做，原本的調度板完全不受影響。
   - 設定（主治、住院醫師、房間、術式時間…）從平台讀（Open.gs 的 op.site），記在這台裝置，下次直接打開。
   - 刀表不經過平台：預設只存在這台裝置；那家醫院有自己的 Google 試算表（open-backend.gs）就同步到那裡。
   - 本機儲存整個換成 site:<代碼>: 開頭的另一區；送往我們科 Apps Script 的請求一律在這裡擋下。
   - 設定和刀表都是外人寫的：讀進來時字串裡的 < > " ' ` & \ 一律去掉，避免變成網頁程式（和科內網站同一個網域，會拿得到登入憑證）。
   一定要在 demo.js 和主程式之前載入。測試：node test/open-test.js */
(function(){
var code='';try{code=new URLSearchParams(location.search).get('site')||''}catch(e){}
if(!code||window.OR_HOST==='gas')return;
code=code.replace(/[^\w-]/g,'').slice(0,40);
var API='https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';
var BE=/^https:\/\/script\.google\.com\/macros\/s\/[\w-]{20,}\/exec$/;
var SP=Storage.prototype,G=SP.getItem,S=SP.setItem,R=SP.removeItem,K=SP.key,LEN=Object.getOwnPropertyDescriptor(SP,'length').get,PRE='site:'+code+':';
try{R.call(sessionStorage,'uroDemo')}catch(e){}
function clean(v,d){d=d||0;if(v==null||typeof v==='boolean'||typeof v==='number')return v;if(typeof v==='string')return v.replace(/[<>"'`&\\]/g,'');if(d>12||typeof v!=='object')return null;
 if(Array.isArray(v))return v.map(function(x){return clean(x,d+1)});
 var o={};Object.keys(v).forEach(function(k){var c=k.replace(/[<>"'`&\\]/g,'');if(c&&!/^(__proto__|constructor|prototype)$/.test(c))o[c]=clean(v[k],d+1)});return o}
var raw=function(k,d){try{return JSON.parse(G.call(localStorage,PRE+k))||d}catch(e){return d}},put=function(k,v){try{S.call(localStorage,PRE+k,JSON.stringify(v))}catch(e){}};
var auth=null;try{auth=JSON.parse(G.call(localStorage,'or:auth'))}catch(e){}
if(auth&&auth.exp&&auth.exp<Date.now())auth=null;

/* ---- 本機儲存換成另一區 ---- */
function keys(st){var a=[];for(var i=0;i<LEN.call(st);i++){var k=K.call(st,i);if(k&&k.indexOf(PRE)===0)a.push(k.slice(PRE.length))}return a}
SP.getItem=function(k){return G.call(this,PRE+k)};
SP.setItem=function(k,v){return S.call(this,PRE+k,v)};
SP.removeItem=function(k){return R.call(this,PRE+k)};
SP.key=function(i){var a=keys(this);return i<a.length?a[i]:null};
SP.clear=function(){var self=this;keys(this).forEach(function(k){R.call(self,PRE+k)})};
try{Object.defineProperty(SP,'length',{configurable:true,get:function(){return keys(this).length}})}catch(e){}

var site=raw('__site',null),cur=site?clean(site):{name:'',dept:'',be:'',ts:0,cfg:{}};
if(!BE.test(cur.be||''))cur.be='';
var esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return{'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]})};
var title=(cur.name+' '+cur.dept).trim()||'醫院',cfgOf=function(s){return s&&s.cfg&&typeof s.cfg==='object'?s.cfg:{}};

/* ---- 沒有任何人名的預設設定（術式時間、規則沿用我們的） ---- */
var CK=['minor','urs','tur','laser','pcnl','lap','robot','sp','open','bx','eswl','tx'];
function ab(lv){var n=/CR|R5|R4/.test(lv)?3:/R3/.test(lv)?2:1,o={};CK.forEach(function(k){o[k]=/^(minor|urs|tur)$/.test(k)?Math.min(3,n+1):n});return o}
function base(c){c.sur=[];c.res=[];c.wl=[];c.help=[];c.leaves=[];c.vsLeaves=[];c.duty={};c.topSur='';c.roomRules=[];c.equip=[];
 c.tpl={};['1','2','3','4','5','6o','6e'].forEach(function(k){c.tpl[k]={}});
 c.rooms=[{id:'1',tower:'',need:1,opn:1},{id:'2',tower:'',need:1,opn:1}];
 c.prepRules=(c.prepRules||[]).filter(function(r){return !r.s});c.set.cancerAuto=false;
 var x=cfgOf(cur);Object.keys(x).forEach(function(k){if(k==='roster'||k==='cal')return;if(k==='set')Object.assign(c.set,x.set);else if(x[k]!=null)c[k]=x[k]});
 c.res.forEach(function(r){if(!r.ab)r.ab=ab(r.lv)});return c}

/* ---- 各院的刀表：從 Excel／網頁表格複製貼上，認欄位名稱（可以自訂） ---- */
var COLS={date:['手術日期','手術日','日期','date'],time:['預定時間','開始時間','手術時間','時間','時段','台序','刀序','順序','time'],surgeon:['主刀醫師','主刀','手術醫師','手術師','主治醫師','主治','醫師','surgeon'],
 room:['手術房','手術室','刀房','房號','房間','房別','手術位置','房','room'],name:['手術名稱','術式','手術','處置','procedure','operation'],special:['特殊器械','備註','特殊需求','說明','note'],
 anes:['麻醉方式','麻醉','anesthesia'],src:['來源','住門','類別'],pid:['病歷號','病歷號碼','mrn']};
var nk=function(s){return String(s||'').replace(/[\s：:（）()*]/g,'').toLowerCase()};
function headMap(cells){var m={},map=cfgOf(cur).cols||{},used={};
 Object.keys(COLS).forEach(function(f){var L=String(map[f]||'').split(/[,，、]/).filter(Boolean).concat(COLS[f]).map(nk);
  for(var p=0;p<2&&m[f]==null;p++)for(var j=0;j<L.length&&m[f]==null;j++)for(var i=0;i<cells.length;i++){var c=nk(cells[i]);if(!used[i]&&c&&(p?c.length<=10&&L[j].length>1&&c.indexOf(L[j])>=0:c===L[j])){m[f]=i;used[i]=1;break}}});
 return m.name!=null&&m.surgeon!=null?m:null}
var p2=function(n){return('0'+n).slice(-2)};
function dateOf(s,fb){s=String(s||'').trim();var m=s.match(/^(\d{4})\D(\d{1,2})\D(\d{1,2})/)||s.match(/^(\d{4})(\d{2})(\d{2})$/);if(m)return m[1]+'-'+p2(m[2])+'-'+p2(m[3]);
 m=s.match(/^(\d{2,3})\D(\d{1,2})\D(\d{1,2})/)||s.match(/^(\d{3})(\d{2})(\d{2})$/);if(m)return(+m[1]+1911)+'-'+p2(m[2])+'-'+p2(m[3]);
 m=s.match(/^(\d{1,2})[\/月.-](\d{1,2})/);return m?String(fb).slice(0,4)+'-'+p2(m[1])+'-'+p2(m[2]):fb}
function timeOf(s,n){s=String(s||'').trim().replace('：',':');var m=s.match(/(\d{1,2}):(\d{2})/);if(m)return p2(m[1])+':'+m[2];
 if(/夜/.test(s))return '小夜';m=s.match(/^(\d{2})(\d{2})$/);if(m&&+m[1]<24&&+m[2]<60)return m[1]+':'+m[2];
 m=s.match(/(\d+)/);if(m)return +m[1]<=1&&!/TF/i.test(s)?'08:30':'TF'+m[1];return n===0?'08:30':'TF'+(n+1)}
function roomIn(s,rooms){s=String(s||'').trim();var hit=rooms.filter(function(r){return [r.id].concat(String(r.alias||'').split(/[,，]/)).some(function(a){return a&&nk(a)===nk(s)})})[0];if(hit)return String(hit.id);
 var m=s.match(/[A-Za-z]*0*(\d+)/);if(m){hit=rooms.filter(function(r){return String(r.id)===m[1]})[0];if(hit)return String(hit.id)}return s.replace(/\s/g,'').slice(0,12)||'?'}
function cells(l){return(l.indexOf('\t')>=0?l.split('\t'):l.indexOf('|')>=0?l.replace(/^\s*\||\|\s*$/g,'').split('|'):l.indexOf(',')>=0?l.split(','):l.split(/\s{2,}/)).map(function(x){return x.replace(/[<>"'`&\\]/g,'').trim()})}
function parse(txt,fb,cfg){var L=String(txt||'').split(/\r?\n/).filter(function(x){return x.trim()}),H=null,out=[],seq={},last={},start=(cfg.set&&cfg.set.start)||'08:30';
 L.forEach(function(l){var c=cells(l),h=headMap(c);if(h&&!H||h&&nk(c[h.name])&&COLS.name.map(nk).indexOf(nk(c[h.name]))>=0){H=h;return}if(!H||/^[-|:\s]+$/.test(l))return;
  var v=function(f){return H[f]==null?'':String(c[H[f]]||'')};if(!v('name'))return;
  var d=v('date')?dateOf(v('date'),fb):last.d||fb,rm=v('room')?roomIn(v('room'),cfg.rooms):last.r||'?',s=v('surgeon')||last.s||'';last={d:d,r:rm,s:s};if(!s)return;
  var hit=(cfg.sur||[]).map(function(x){return x.n}).filter(function(n){return s.indexOf(n)>=0})[0];
  var k=d+'|'+rm,n=seq[k]||0;seq[k]=n+1;var t=timeOf(v('time'),n);
  out.push({date:d,time:t==='08:30'?start:t,surgeon:hit||s,room:rm,name:v('name'),special:v('special'),anes:v('anes').split(' ')[0],src:/急/.test(v('src'))?'急':/門/.test(v('src'))?'門':v('src')?'住':'',pid:v('pid')})});
 return out}

/* ---- 對外請求：我們科的 Apps Script 一律擋下；那家醫院自己的試算表放行，內容清過才交給頁面 ---- */
var of=window.fetch.bind(window),J=function(o){return new Response(JSON.stringify(o),{headers:{'Content-Type':'application/json'}})};
function api(b){return of(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(auth&&auth.token?Object.assign({sess:auth.token},b):b)}).then(function(r){return r.json()}).then(function(j){if(!j.ok)throw new Error(j.err||'fail');return j.value})}
window.fetch=function(u,o){var url=typeof u==='string'?u:(u&&u.url)||'';
 if(!/^https:\/\/script\.google(usercontent)?\.com\//.test(url))return of(u,o);
 if(cur.be&&url.split('?')[0]===cur.be)return of(u,o).then(function(r){return r.json()}).then(function(j){if(j&&j.err==='token')askTok();return J(clean(j))});
 return Promise.resolve(J(/action=authcfg/.test(url)?{ok:true,value:{on:false,client:''}}:/^post$/i.test(o&&o.method||'')?{ok:false,err:'這個版本沒有這個功能'}:{ok:true,value:null}))};
/* 離開頁面時的背景存檔（sendBeacon）不走 fetch，也要擋：只能送到那家醫院自己的試算表 */
var ob=navigator.sendBeacon&&navigator.sendBeacon.bind(navigator);
try{Object.defineProperty(navigator,'sendBeacon',{configurable:true,value:function(u,d){u=String(u||'');return cur.be&&u.split('?')[0]===cur.be&&ob?ob(u,d):false}})}catch(e){}
var asked=false;function askTok(){if(asked)return;asked=true;setTimeout(function(){var t=prompt('這家醫院的刀表要通行碼才能看（向設定的同事要）：');if(t){put('__tok',t.trim());location.reload()}},300)}

/* ---- 套用平台上的設定 ---- */
/* 排班規則（roster/cfg）跟刀房設定一起存在平台的 cfg.roster。各院有自己的試算表時以試算表為準，只有這台還沒有規則時才拿平台的 */
var rDirty=function(){return(+raw('or:roster/cfg',{}).ts||0)>(+raw('__rts',0)||0)};
function applyR(s){var x=clean(cfgOf(s).roster||null),c=raw('or:roster/cfg',null);if(!x||c&&cur.be)return;x.ts=s.ts||1;if(c&&c.rlog)x.rlog=c.rlog;if(c&&c.lv)x.lv=c.lv;put('or:roster/cfg',x);put('__rts',x.ts)}
function apply(s){put('__site',s);applyR(s);var c=raw('or:config/main',null),k=c&&c.cfg||{},n=Object.assign({},clean(cfgOf(s)));delete n.roster;delete n.cal;['duty','leaves','vsLeaves'].forEach(function(f){if(k[f])n[f]=k[f]});
 if(!n.v)n.v=23;(n.res||[]).forEach(function(r){if(!r.ab)r.ab=ab(r.lv)});put('or:config/main',{cfg:n,ts:s.ts||Date.now()});put('__ts',s.ts||0)}
put('or:gsync',{url:cur.be,token:raw('__tok',''),on:!!cur.be});
var pend=null;
/* 行事曆（calendar.html）：活動和分類放在平台的 cfg.cal，逐筆合併（calIn），不用整份取代，也不算「刀房設定有改」 */
var noCal=function(s){var x=Object.assign({},cfgOf(s));delete x.cal;return JSON.stringify(x)};
/* 只有行事曆變了：記下新的平台版本，這台還沒存回的刀房設定要維持「還沒存回」 */
function calOnly(s){var t=raw('__ts',0)||0,c=raw('or:config/main',null);if(c&&(+c.ts||0)>t){c.ts=Math.max(+c.ts,(s.ts||0)+1);put('or:config/main',c)}put('__ts',s.ts||0);put('__site',s);site=s}
var calS=null,calOk=false;function calGo(){if(calS&&calOk&&window.OR_SITE.cal){var x=clean(cfgOf(calS).cal||null);window.OR_SITE.cal.in(x)}}
if(site)calS=site;
api({action:'op.site',code:code}).then(function(s){
 if(!site){apply(s);location.reload();return}
 var meta=s.be!==site.be||s.name!==site.name||s.dept!==site.dept;if(meta&&s.ts===site.ts){put('__site',s);location.reload();return}
 calS=s;calGo();
 if((s.ts||0)>(raw('__ts',0)||0)&&noCal(s)===noCal(site)){calOnly(s);return}
 if((s.ts||0)>(raw('__ts',0)||0)){var c=raw('or:config/main',null);if((!c||(+c.ts||0)<=(raw('__ts',0)||0))&&(cur.be||!rDirty())){apply(s);location.reload()}else{pend=s;if(cur.cfg)cur.cfg.cols=clean(cfgOf(s).cols||null);bar()}}
},function(e){if(!site){var t='打不開這家醫院的版本：'+(e&&e.message||'連不上');var f=function(){document.body.innerHTML='<div style="font:16px/1.7 system-ui;padding:40px 20px;text-align:center"><p>'+esc(t)+'</p><a href="open.html#board">回共用工具站</a></div>'};document.body?f():addEventListener('DOMContentLoaded',f)}});

window.OR_SITE={code:code,name:cur.name,dept:cur.dept,be:cur.be,base:base,parse:parse,clean:clean,ab:ab,calReady:function(){calOk=true;calGo()},
 opn:function(){return(cfgOf(cur).nurses||[]).map(function(n){return{n:String(n),on:true,room:''}}).concat([{n:'支援專責',on:false,room:'',auto:true}])}};
window.SITE=Object.assign(window.SITE||{},{shareLink:function(){return location.origin+location.pathname+'?site='+code}});

/* ---- 畫面：標語、換掉我們科的字、站內連結改回平台 ---- */
var ROS=/roster\.html$/.test(location.pathname),CAL=/calendar\.html$/.test(location.pathname),PT=CAL?' 行事曆':ROS?' '+(clean(String((raw('or:roster/cfg',{}).nm||{}).m||'')).slice(0,8)||'住院醫師')+'排班':' 刀房調度板';
var WORDS=[[/泌尿科 ?科內行事曆/g,title+' 行事曆'],[/晨會、癌症討論會、Seminar、學會與科內活動/g,'會議、教學與科內活動'],[/泌尿科刀房調度板/g,title+' 刀房調度板'],[/泌尿科 ?住院醫師排班/g,title+' 住院醫師排班'],[/外科部值班表/g,'部科值班表'],[/黃部長/g,'部長'],[/奇美醫院|奇美/g,cur.name||'本院'],[/曾華緯/g,'指定的人'],[/陳正宇醫師/g,'王小明醫師'],[/黃冠華/g,'王主治'],[/洪順興\/謝昆霖/g,'王主治/李主治']];
/* 說明圖、輸入框提示裡的範例人名（只換這兩種地方，才不會動到各院自己的醫師名字） */
var EX=[[/謝育哲|林才揚|蘇家震|劉建良|李高漢|洪順興|謝昆霖|曾文歆|王致丞|陳致豪|陳俊豪|黃冠華/g,'王主治'],[/亭易|佳駤/g,'小美'],[/正宇/g,'小明'],[/華緯/g,'小華'],[/宛妤|悅文|仁傑|偉鈞|又瑄/g,'小芬']];
function rep(s,L){L.forEach(function(w){s=s.replace(w[0],w[1])});return s}
function walk(n){if(n.nodeType===3){var s=rep(n.data,WORDS);if(n.parentNode&&n.parentNode.closest&&n.parentNode.closest('svg'))s=rep(s,EX);if(s!==n.data)n.data=s;return}
 if(n.nodeType===1&&n.placeholder){var h=rep(rep(n.placeholder,EX),WORDS);if(h!==n.placeholder)n.placeholder=h}
 if(n.nodeType!==1||/^(SCRIPT|STYLE|TEXTAREA)$/.test(n.nodeName))return;for(var c=n.firstChild;c;c=c.nextSibling)walk(c)}
function bar(){if(!document.body)return;   // 設定比網頁先回來：start() 會再畫
 var d=document.getElementById('siteBar');if(!d){d=document.createElement('div');d.id='siteBar';document.body.insertBefore(d,document.body.firstChild);d.addEventListener('click',click)}
 d.style.cssText='background:#e8f1fb;color:#123a5c;border-bottom:1px solid #b9d3ea;padding:6px 12px;font:13.5px/1.6 system-ui,sans-serif;display:flex;gap:4px 12px;align-items:center;justify-content:center;flex-wrap:wrap';
 var A='style="color:#0b4a7a;font-weight:700"';
 var WH=CAL?'行事曆':ROS?'班表':'刀表';
 d.innerHTML='<b>🏥 '+esc(title)+'</b><span>'+(cur.be?WH+'同步到你們自己的試算表':WH+'只存在這台裝置'+(CAL?'，存回平台後同事就看得到':''))+'</span>'+(ROS||CAL?'<a href="index.html?site='+code+'" '+A+'>🗓️ 刀房</a>':'')+(ROS?'':'<a href="roster.html?site='+code+'" '+A+'>🧮 排班</a>')+(CAL?'':'<a href="calendar.html?site='+code+'" '+A+'>📆 行事曆</a>')+(pend?'<a href="#" data-sget '+A+'>⬇ 套用同事改的新設定</a>':'')+(CAL&&cur.be?'':'<a href="#" data-sput '+A+'>💾 '+(CAL?'存回平台':'把設定存回平台')+'</a>')+'<a href="open.html#board" '+A+'>共用工具站</a><span id="siteMsg"></span>'}
/* 行事曆存回平台：先讀平台最新的併進來，再整份存回，兩個人同時改也不會互相蓋掉 */
function sputCal(m){var K=window.OR_SITE.cal;if(!K||!confirm('把活動、例行會議和分類存回平台？同事下次打開就會看到，知道你們網址的人也看得到。（出席、休假、值班不會上傳）'))return;m.textContent='儲存中…';var o,s0;
 api({action:'op.site',code:code}).then(function(s){s0=s;K.in(clean(cfgOf(s).cal||null));o=K.out();return api({action:'op.hospSave',code:code,cfg:{cal:o.cal},merge:true})}).then(function(r){
  if((s0.ts||0)<=(raw('__ts',0)||0)||noCal(s0)===noCal(site))calOnly(Object.assign({},s0,{cfg:Object.assign({},cfgOf(s0),{cal:o.cal}),ts:r.ts}));
  m.textContent='✓ 已存回平台'+(o.cut?'。'+o.cut+' 筆的會議連結或電話（7 位以上數字）沒有上傳':'')+(o.over?'。只存最近 300 筆活動':'')},function(er){m.textContent=/auth/.test(er.message)?'登入已過期，請到共用工具站重新登入':'沒有成功：'+er.message})}
function click(e){var t=e.target.closest('a');if(!t)return;var m=document.getElementById('siteMsg');
 if(t.hasAttribute('data-sget')){e.preventDefault();if(confirm('用平台上的新設定取代這台裝置的設定？（刀表、值班、請假不受影響）')){apply(pend);location.reload()}}
 if(t.hasAttribute('data-sput')){e.preventDefault();if(!auth){m.textContent='要先到共用工具站登入';return}if(CAL){sputCal(m);return}var c=raw('or:config/main',null),ro=raw('or:roster/cfg',null);if(!c||!c.cfg){m.textContent='設定還沒有修改';return}
  if(!confirm('把這台裝置的刀房設定、人員和排班規則存回平台？同事下次打開就會看到，知道你們網址的人也看得到。（刀表、班表、請假不會上傳）'))return;m.textContent='儲存中…';
  var x=Object.assign({},c.cfg);delete x.duty;delete x.leaves;delete x.vsLeaves;delete x.dutyRoster;delete x.cfg;delete x.ts;delete x.cols;   // 欄位名稱在平台上改
  if(ro){x.roster=Object.assign({},ro);delete x.roster.rlog;delete x.roster.lv;delete x.roster.ts}   // ts 是 13 位數字，後端會當成病歷號擋下
  api({action:'op.hospSave',code:code,cfg:x,merge:true}).then(function(r){put('__ts',r.ts);put('__site',Object.assign({},site,{cfg:Object.assign({},cfgOf(site),x),ts:r.ts}));delete c.cfg.roster;put('or:config/main',Object.assign(c,{ts:r.ts}));if(ro)put('__rts',ro.ts||0);m.textContent='✓ 已存回平台'},function(er){m.textContent=/auth/.test(er.message)?'登入已過期，請到共用工具站重新登入':'沒有成功：'+er.message})}}
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.closest('#siteBar'))return;
 var h=a.getAttribute('href'),g=h.match(/^(?:\.\/)?(index\.html|roster\.html|calendar\.html|)(?:\?[^#]*)?(#.*)?$/);
 if(g&&(g[1]||/^\.\//.test(h))&&!location.pathname.endsWith('/'+(g[1]||'index.html'))){e.preventDefault();e.stopPropagation();location.href=(g[1]||'index.html')+'?site='+code+(g[1]==='roster.html'&&g[2]||'');return}
 if(/^(\.\/)?(hub|handoff|cancer|aplus|research|meeting)\.html/.test(a.getAttribute('href'))){e.preventDefault();e.stopPropagation();location.href='open.html'}},true);
function start(){var l=document.querySelector('link[rel=manifest]');if(l)l.remove();   // manifest 的首頁是我們科的調度板；拿掉後「加到主畫面」會用現在這個網址
 var st=document.createElement('style');st.textContent='.ibox:has(.siteimp) .ihead+ol{display:none}.hub a[href^="hub.html"],.hub a[href^="roster.html"],.hub a[href^="calendar.html"],section.cc,label:has([data-cauto]){display:none!important}'+(ROS?'.tabs .ext[href^="hub.html"],nav .ext[href^="hub.html"]{display:none!important}':'');document.head.appendChild(st);
 document.title=title+PT;bar();walk(document.body);
 if(!site){var o=document.createElement('div');o.style.cssText='position:fixed;inset:0;z-index:99999;background:#f4f7f7;color:#123a5c;display:flex;align-items:center;justify-content:center;font:17px system-ui';o.textContent='讀取你們醫院的設定…';document.body.appendChild(o)}
 new MutationObserver(function(ms){ms.forEach(function(m){if(m.type==='characterData')walk(m.target);else m.addedNodes.forEach(walk)})}).observe(document.body,{childList:true,subtree:true,characterData:true})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
