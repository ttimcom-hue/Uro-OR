/* 各醫院自己的科務入口、刀房版、排班、行事曆與科會：portal.html、index.html、roster.html、calendar.html、meeting.html 加 ?site=代碼（從 open.html「刀房版」進來）。沒有 ?site= 時什麼都不做，原本的調度板完全不受影響。
   - 設定（主治、住院醫師、房間、術式時間…）從平台讀（Open.gs 的 op.site），記在這台裝置，下次直接打開。
   - 刀表不經過平台：預設只存在這台裝置；那家醫院有自己的 Google 試算表（open-backend.gs）就同步到那裡。
   - 本機儲存整個換成 site:<代碼>: 開頭的另一區；送往我們科 Apps Script 的請求一律在這裡擋下。
   - 設定和刀表都是外人寫的：讀進來時字串裡的 < > " ' ` & \ 一律去掉，避免變成網頁程式（和科內網站同一個網域，會拿得到登入憑證）。
   一定要在 demo.js 和主程式之前載入。測試：node test/open-test.js */
(function(){
var code='';try{code=new URLSearchParams(location.search).get('site')||''}catch(e){}
if(!code||window.OR_HOST==='gas')return;
code=code.replace(/[^\w-]/g,'').slice(0,40);
var TRY=code==='try';
var API=((typeof location!=='undefined'&&/^(localhost|127\.0\.0\.1)$/.test(location.hostname))?'https://script.google.com/macros/s/LOCAL-TEST/exec':'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec');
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

var isP=function(p){return new RegExp('/'+p+'\\.html$').test(location.pathname)},ROS=isP('roster'),CAL=isP('calendar'),MTG=isP('meeting'),HUB=isP('portal');
var PARTS=['cal','mtg','hub'],PK=CAL?'cal':MTG?'mtg':HUB?'hub':'';   // 平台設定裡逐筆合併的部分：行事曆、科會、科務入口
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
 var x=cfgOf(cur);Object.keys(x).forEach(function(k){if(k==='roster'||PARTS.indexOf(k)>=0)return;if(k==='set')Object.assign(c.set,x.set);else if(x[k]!=null)c[k]=x[k]});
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
/* 試用（?site=try）：不連平台，用內建的假醫院；資料只存在這台裝置（site:try: 開頭），不能存回平台。人名都是假的 */
function trySite(){var t=new Date().setHours(0,0,0,0),u=U36(t-864e5),d=function(n){var x=new Date();x.setDate(x.getDate()+n);return x.getFullYear()+'-'+p2(x.getMonth()+1)+'-'+p2(x.getDate())},i=0,id=function(){return 'try'+(++i)};
 return{code:'try',name:'示範醫院',dept:'外科',be:'',ts:t,cfg:{rooms:[{id:'1',tower:'',need:1,opn:1},{id:'2',tower:'',need:1,opn:1},{id:'3',tower:'',need:1,opn:0,robot:true}],set:{start:'08:30'},duty:(function(){var o={};for(var k=-3;k<21;k++)o[d(k)]=['rt'+((k+9)%4)+':w1','rt'+((k+10)%4)+':tot'];return o})(),leaves:[{id:'tl1',r:'rt3',from:d(0),to:d(1),ts:t}],
  sur:['王主治','李主治','陳主治'].map(function(n){return{n:n,p:5,sp:1}}),res:[['王小明','R4'],['李小華','R3'],['陳小美','R2'],['林小芬','R1']].map(function(x,k){return{id:'rt'+k,n:x[0],lv:x[1],on:true}}),
  hub:{links:[{id:id(),u:u,title:'院內網站',url:'https://example.com/',g:'常用'},{id:id(),u:u,title:'衛教單',url:'https://example.com/edu',g:'常用'},{id:id(),u:u,title:'學會網站',url:'https://example.org/',g:'學會'}],info:[{id:id(),u:u,title:'分機',note:'護理站 1234\n值班室 5678'},{id:id(),u:u,title:'新人須知',note:'第一天 8:00 到科辦報到'}]},
  mtg:{items:[{id:id(),u:u,title:'病房規定更新：交班改 7:30 開始',d:d(-2),t:'notice'}],todos:[{id:id(),u:u,title:'整理上個月手術統計',who:'李小華',due:d(5),st:'todo'}]},
  cal:{events:[{id:id(),u:u,title:'期刊討論會',date:d(0),time:'12:30',place:'會議室'},{id:id(),u:u,title:'學會年會',date:d(3)},{id:id(),u:u,title:'病例討論',date:d(5),time:'07:30'}]}}}}
function api(b){if(TRY)return b.action==='op.site'?Promise.resolve(trySite()):Promise.reject(new Error('試用不能存回平台，建立你們醫院的版本就可以'));return of(API,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(auth&&auth.token?Object.assign({sess:auth.token},b):b)}).then(function(r){return r.json()}).then(function(j){if(!j.ok)throw new Error(j.err||'fail');return j.value})}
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
function apply(s){put('__site',s);applyR(s);var c=raw('or:config/main',null),k=c&&c.cfg||{},n=Object.assign({},clean(cfgOf(s)));delete n.roster;PARTS.forEach(function(f){delete n[f]});['duty','leaves','vsLeaves'].forEach(function(f){if(k[f])n[f]=k[f]});
 if(!n.v)n.v=23;(n.res||[]).forEach(function(r){if(!r.ab)r.ab=ab(r.lv)});put('or:config/main',{cfg:n,ts:s.ts||Date.now()});put('__ts',s.ts||0)}
put('or:gsync',{url:cur.be,token:raw('__tok',''),on:!!cur.be});
var pend=null;
/* ---- 行事曆、科會、科務入口：放在平台的 cfg.cal／mtg／hub，逐筆合併，不整份取代，也不算「刀房設定有改」 ----
   每筆有 id 和時間：本機是 ts（毫秒），平台是 u（36 進位的秒，因為後端會擋 7 位以上數字）；刪除的留 del。
   s＝文字、t＝時間、d＝日期（! 必填）、a＝名單、b＝勾選、n＝數字、f＝允許的值（第一個是預設）、req＝沒有就不收、on＝可停用 */
var DT=/^\d{4}-\d\d-\d\d$/,TM=/^\d\d:\d\d$/,LONG=/\d{7,}|09\d{2}[-\s]?\d{3}/,U36=function(t){return Math.floor((+t||0)/1e3).toString(36)},ms=function(u){return(parseInt(u,36)||0)*1e3};
var evF={s:['title','cat','place','note','aud'],t:['time','tend'],a:['ppl','who'],b:['attOn'],req:'title'};
var SPEC={cal:{key:'calendar/events',maps:['skip'],lists:{events:Object.assign({d:['date!','end']},evF),rules:Object.assign({d:['from','until'],n:['dow'],on:1,f:{freq:['w','2w','m1','m2','m3','m4','ml']}},evF)}},
 mtg:{key:'meeting/plan',maps:['hideAuto'],pins:1,lists:{items:{s:['title','who','note','t'],d:['d'],req:'title'},rules:{s:['title','t','who'],d:['from'],on:1,f:{freq:['w','2w','1','2','3','4','last']},req:'title'},
  events:{s:['title','place','note','preWho'],t:['time'],d:['date!','end'],b:['pre'],req:'title'},todos:{s:['title','who','note','src','from'],d:['due','d','fin'],f:{st:['todo','doing','done']},req:'title'},subs:{s:['conf','who','title','sup','st'],req:'conf'}}},
 hub:{key:'hub/site',maps:[],lists:{links:{s:['title','url','g'],req:'title'},info:{s:['title','note'],req:'title'}}}};
var day0=function(){var d=new Date();return d.getFullYear()+'-'+p2(d.getMonth()+1)+'-'+p2(d.getDate())};
function unp(o,sp){var e={id:String(o.id),ts:ms(o.u)};if(o.del){e.del=true;if(o.src)e.src=String(o.src);return e}
 (sp.s||[]).forEach(function(f){e[f]=String(o[f]||'')});(sp.t||[]).forEach(function(f){e[f]=TM.test(o[f]||'')?o[f]:''});(sp.a||[]).forEach(function(f){e[f]=Array.isArray(o[f])?o[f].map(String):[]});(sp.b||[]).forEach(function(f){e[f]=!!o[f]});
 var bad=false;(sp.d||[]).forEach(function(f){var n=f.replace('!','');e[n]=DT.test(o[n]||'')?o[n]:'';if(n!==f&&!e[n])bad=true});(sp.n||[]).forEach(function(f){e[f]=Math.min(6,Math.max(0,+o[f]||0))});
 Object.keys(sp.f||{}).forEach(function(f){e[f]=sp.f[f].indexOf(String(o[f]))>=0?String(o[f]):sp.f[f][0]});if(sp.on)e.on=!o.off;if('aud' in e&&!e.aud)e.aud='all';if(sp.n&&!e.from)e.from=day0();
 return bad||!e[sp.req]?null:e}
/* 把平台那份 x 併進本機那份 C：同一筆以比較新的為準，不會蓋掉還沒存回的 */
function merge(part,C,x){var sp=SPEC[part],ch=false;if(!x||typeof x!=='object')return false;
 Object.keys(sp.lists).forEach(function(k){var L=C[k]=C[k]||[];(Array.isArray(x[k])?x[k]:[]).forEach(function(o){if(!o||!o.id)return;var l=L.filter(function(y){return y.id===o.id})[0];if(l&&ms(U36(l.ts))>=ms(o.u))return;var e=unp(o,sp.lists[k]);if(!e)return;
  if(l){if(e.del){l.del=true;l.ts=e.ts}else Object.assign(l,e,{del:false})}else if(!e.del||e.src)L.push(e);else return;ch=true})});
 sp.maps.forEach(function(k){C[k]=C[k]||{};Object.keys(x[k]||{}).forEach(function(i){if(!C[k][i]){C[k][i]=1;ch=true}})});
 if(sp.pins){C.pins=C.pins||{};Object.keys(x.pins||{}).forEach(function(i){var o=x.pins[i]||{},l=C.pins[i];if(l&&ms(U36(l.ts))>=ms(o.u))return;C.pins[i]={on:!!o.on,until:DT.test(o.until||'')?o.until:'',ts:ms(o.u)};ch=true})}
 if(x.opt&&typeof x.opt==='object'&&ms(x.opt.u)>ms(U36((C.opt||{}).ts))){C.opt=Object.assign({},x.opt,{ts:ms(x.opt.u)});delete C.opt.u;ch=true}
 return ch}
/* 打包成平台的格式。keep(清單名,一筆)＝要不要帶；有 7 位以上數字或電話的欄位不帶（cut＝幾筆） */
function pack(part,C,keep){var sp=SPEC[part],v={},cut=0;
 Object.keys(sp.lists).forEach(function(k){var q=sp.lists[k];v[k]=(C[k]||[]).filter(function(x){return x&&x.id&&!LONG.test(x.id)&&(!keep||keep(k,x))}).map(function(x){var o={id:x.id,u:U36(x.ts)},c=0;if(x.del){o.del=1;if(x.src&&!LONG.test(x.src))o.src=x.src;return o}
  if(!x[q.req])return null;if(LONG.test(x[q.req])){cut++;return null}
  (q.s||[]).concat(q.t||[],(q.d||[]).map(function(f){return f.replace('!','')}),Object.keys(q.f||{})).forEach(function(f){if(!x[f])return;if(f!=='url'&&LONG.test(x[f])){c=1;return}o[f]=x[f]});cut+=c;
  (q.a||[]).forEach(function(f){var L=(x[f]||[]).filter(function(i){return !LONG.test(i)});if(L.length)o[f]=L});(q.b||[]).forEach(function(f){if(x[f])o[f]=1});(q.n||[]).forEach(function(f){o[f]=+x[f]||0});if(q.on&&x.on===false)o.off=1;return o}).filter(Boolean)});
 sp.maps.forEach(function(k){v[k]={};Object.keys(C[k]||{}).filter(function(i){return !LONG.test(i)&&(!keep||keep(k,i))}).slice(0,300).forEach(function(i){v[k][i]=1})});
 if(sp.pins){v.pins={};Object.keys(C.pins||{}).forEach(function(i){var p=C.pins[i];if(!LONG.test(i)&&p&&(!keep||keep('pins',i))){v.pins[i]={on:p.on?1:0,until:p.until||'',u:U36(p.ts)}}})}
 if(C.opt&&C.opt.ts){var o=Object.assign({},C.opt);delete o.ts;delete o.id;if(LONG.test(JSON.stringify(o)))cut++;else v.opt=Object.assign(o,{u:U36(C.opt.ts)})}
 return{val:v,cut:cut}}
/* 逐筆合併看時間：剛改的一定要比改之前新（同事的時鐘快幾分鐘、一秒內改兩次也不會輸）；順便在標語列記「還沒存回」 */
function newer(part,mut){return function(C){var all=function(){var L=C.opt?[C.opt]:[];Object.keys(SPEC[part].lists).forEach(function(k){L=L.concat(C[k]||[])});return L},id=function(x){return x===C.opt?'opt':x.id},was={};
 all().forEach(function(x){was[id(x)]=[JSON.stringify(x),+x.ts||0]});var r=mut(C);all().forEach(function(x){var w=was[id(x)];if(w&&w[0]!==JSON.stringify(x)&&(+x.ts||0)<w[1]+1000)x.ts=w[1]+1000});if(!cur.be){put('__d:'+part,1);if(part===PK)bar()}return r}}
/* 科會什麼時候開（科會、科務入口共用）：meeting/plan.opt＝{nm 名稱, dow 星期幾（可多天）, wk 多久一次 w／2w／1–4／last, from 每兩週從哪天算, tm 時間, types, sub} */
function mtgOpt(o){o=o||{};return Object.assign({},o,{nm:String(o.nm||'晨會').slice(0,12),dow:Array.isArray(o.dow)&&o.dow.length?o.dow.map(Number):[2],wk:o.wk||'w',tm:TM.test(o.tm||'')?o.tm:'07:30'})}
function wkN(d){return Math.floor(Math.round((Date.UTC(+d.slice(0,4),d.slice(5,7)-1,+d.slice(8))-Date.UTC(2026,0,4))/864e5)/7)}
function isMtg(o,d){var x=new Date(+d.slice(0,4),d.slice(5,7)-1,+d.slice(8)),n=x.getDate();if(o.dow.indexOf(x.getDay())<0)return false;if(o.wk==='w')return true;if(o.wk==='2w')return(wkN(d)-wkN(DT.test(o.from||'')?o.from:'2026-01-04'))%2===0;
 if(o.wk==='last')return new Date(x.getFullYear(),x.getMonth(),n+7).getMonth()!==x.getMonth();return Math.ceil(n/7)===+o.wk}
isMtg.wk=wkN;
var noPart=function(s){var x=Object.assign({},cfgOf(s));PARTS.forEach(function(k){delete x[k]});return JSON.stringify(x)};
/* 只有這幾部分變了：記下新的平台版本，這台還沒存回的刀房設定要維持「還沒存回」 */
function partOnly(s){var t=raw('__ts',0)||0,c=raw('or:config/main',null);if(c&&(+c.ts||0)>t){c.ts=Math.max(+c.ts,(s.ts||0)+1);put('or:config/main',c)}put('__ts',s.ts||0);put('__site',s);site=s}
/* 沒接試算表：把平台上的併進這台裝置（別頁的也併，科務入口、科會才看得到行事曆的活動） */
function absorb(s){if(cur.be)return false;var any=false;PARTS.forEach(function(k){var x=clean(cfgOf(s)[k]||null),K='or:'+SPEC[k].key,C=raw(K,null)||{};if(x&&merge(k,C,x)){C.ts=C.ts||1;put(K,C);any=true}});return any}
if(site)absorb(site);
/* 接了試算表：以試算表為準，還是空的才拿平台那份當起點 */
function seed(part){var x=clean(cfgOf(site).hasOwnProperty(part)?cfgOf(site)[part]:null),C={};return x&&merge(part,C,x)?C:null}
api({action:'op.site',code:code}).then(function(s){
 if(!site){apply(s);location.reload();return}
 var meta=s.be!==site.be||s.name!==site.name||s.dept!==site.dept;if(meta&&s.ts===site.ts){put('__site',s);location.reload();return}
 if(absorb(s)&&window.OR_SITE.redraw)window.OR_SITE.redraw();
 if((s.ts||0)>(raw('__ts',0)||0)&&noPart(s)===noPart(site)){partOnly(s);return}
 if((s.ts||0)>(raw('__ts',0)||0)){var c=raw('or:config/main',null);if((!c||(+c.ts||0)<=(raw('__ts',0)||0))&&(cur.be||!rDirty())){apply(s);location.reload()}else{pend=s;if(cur.cfg)cur.cfg.cols=clean(cfgOf(s).cols||null);bar()}}
},function(e){if(!site){var t='打不開這家醫院的版本：'+(e&&e.message||'連不上');var f=function(){document.body.innerHTML='<div style="font:16px/1.7 system-ui;padding:40px 20px;text-align:center"><p>'+esc(t)+'</p><a href="open.html#board">回Uro 工具箱</a></div>'};document.body?f():addEventListener('DOMContentLoaded',f)}});

window.OR_SITE={code:code,name:cur.name,dept:cur.dept,be:cur.be,base:base,parse:parse,clean:clean,ab:ab,merge:merge,pack:pack,mtgOpt:mtgOpt,isMtg:isMtg,newer:newer,seed:seed,LONG:LONG,
 opn:function(){return(cfgOf(cur).nurses||[]).map(function(n){return{n:String(n),on:true,room:''}}).concat([{n:'支援專責',on:false,room:'',auto:true}])}};
window.SITE=Object.assign(window.SITE||{},{shareLink:function(){return location.origin+location.pathname+'?site='+code}});

/* ---- 畫面：標語、換掉我們科的字、站內連結改回平台 ---- */
var PT=CAL?' 行事曆':MTG?' 科會':HUB?' 科務入口':ROS?' '+(clean(String((raw('or:roster/cfg',{}).nm||{}).m||'')).slice(0,8)||'住院醫師')+'排班':' 刀房調度板';
var WORDS=[[/泌尿科科會/g,'科會'],[/泌尿科 ?科內行事曆/g,title+' 行事曆'],[/晨會、癌症討論會、Seminar、學會與科內活動/g,'會議、教學與科內活動'],[/泌尿科刀房調度板/g,title+' 刀房調度板'],[/泌尿科 ?住院醫師排班/g,title+' 住院醫師排班'],[/外科部值班表/g,'部科值班表'],[/黃部長/g,'部長'],[/奇美醫院|奇美/g,cur.name||'本院'],[/曾華緯/g,'指定的人'],[/陳正宇醫師/g,'王小明醫師'],[/黃冠華/g,'王主治'],[/洪順興\/謝昆霖/g,'王主治/李主治']];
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
 var WH=CAL?'行事曆':MTG?'科會資料':HUB?'公告和連結':ROS?'班表':'刀表',L=[['portal','🏠 入口'],['index','🗓️ 刀房'],['roster','🧮 排班'],['calendar','📆 行事曆'],['meeting','📋 科會']];
 d.innerHTML=TRY?'<b>🧪 試用</b><span>資料都是假的，只存在這台裝置</span>'+L.filter(function(x){return !isP(x[0])}).map(function(x){return '<a href="'+x[0]+'.html?site=try" '+A+'>'+x[1]+'</a>'}).join('')+'<a href="open.html#board" '+A+'>建立我們醫院的版本</a>':'<b>🏥 '+esc(title)+'</b><span>'+(cur.be?WH+'同步到你們自己的試算表':WH+'只存在這台裝置'+(PK?'，存回平台後同事就看得到':''))+'</span>'+(HUB?[]:L).filter(function(x){return !isP(x[0])&&!(x[0]==='index'&&/\/$/.test(location.pathname))}).map(function(x){return '<a href="'+x[0]+'.html?site='+code+'" '+A+'>'+x[1]+'</a>'}).join('')+(pend?'<a href="#" data-sget '+A+'>⬇ 套用同事改的新設定</a>':'')+(PK&&cur.be?'':'<a href="#" data-sput '+A+'>💾 '+(PK?'存回平台'+(raw('__d:'+PK,0)?'（有還沒存回的）':''):'把設定存回平台')+'</a>')+'<a href="open.html#board" '+A+'>Uro 工具箱</a><span id="siteMsg"></span>'}
/* 行事曆、科會、入口存回平台：先讀平台最新的併進來，再存回這一部分，兩個人同時改也不會互相蓋掉 */
var ASK={cal:'把活動、例行會議和分類存回平台？同事下次打開就會看到，知道你們網址的人也看得到。（出席、休假、值班不會上傳）',mtg:'把公告、議程、事項和投稿狀況存回平台？同事下次打開就會看到，知道你們網址的人也看得到，不能公開的內容請先拿掉。',hub:'把常用連結、科內資訊和版面存回平台？同事下次打開就會看到，知道你們網址的人也看得到。'};
function sputPart(m){var out=window.OR_SITE.out;if(!out||!confirm(ASK[PK]))return;m.textContent='儲存中…';var o,s0,c={};
 api({action:'op.site',code:code}).then(function(s){s0=s;if(absorb(s)&&window.OR_SITE.redraw)window.OR_SITE.redraw();o=out();c[PK]=o.val;return api({action:'op.hospSave',code:code,cfg:c,merge:true})}).then(function(r){
  if((s0.ts||0)<=(raw('__ts',0)||0)||noPart(s0)===noPart(site))partOnly(Object.assign({},s0,{cfg:Object.assign({},cfgOf(s0),c),ts:r.ts}));
  put('__d:'+PK,0);bar();document.getElementById('siteMsg').textContent='✓ 已存回平台'+(o.cut?'。'+o.cut+' 筆的會議連結或電話（7 位以上數字）沒有上傳':'')+(o.over?'。太舊的 '+o.over+' 筆沒有上傳，還在這台裝置':'')},function(er){m.textContent=/auth/.test(er.message)?'登入已過期，請到Uro 工具箱重新登入':'沒有成功：'+er.message})}
function click(e){var t=e.target.closest('a');if(!t)return;var m=document.getElementById('siteMsg');
 if(t.hasAttribute('data-sget')){e.preventDefault();if(confirm('用平台上的新設定取代這台裝置的設定？（刀表、值班、請假不受影響）')){apply(pend);location.reload()}}
 if(t.hasAttribute('data-sput')){e.preventDefault();if(!auth){m.textContent='要先到Uro 工具箱登入';return}if(PK){sputPart(m);return}var c=raw('or:config/main',null),ro=raw('or:roster/cfg',null);if(!c||!c.cfg){m.textContent='設定還沒有修改';return}
  if(!confirm('把這台裝置的刀房設定、人員和排班規則存回平台？同事下次打開就會看到，知道你們網址的人也看得到。（刀表、班表、請假不會上傳）'))return;m.textContent='儲存中…';
  var x=Object.assign({},c.cfg);delete x.duty;delete x.leaves;delete x.vsLeaves;delete x.dutyRoster;delete x.cfg;delete x.ts;delete x.cols;   // 欄位名稱在平台上改
  if(ro){x.roster=Object.assign({},ro);delete x.roster.rlog;delete x.roster.lv;delete x.roster.ts}   // ts 是 13 位數字，後端會當成病歷號擋下
  api({action:'op.hospSave',code:code,cfg:x,merge:true}).then(function(r){put('__ts',r.ts);put('__site',Object.assign({},site,{cfg:Object.assign({},cfgOf(site),x),ts:r.ts}));delete c.cfg.roster;put('or:config/main',Object.assign(c,{ts:r.ts}));if(ro)put('__rts',ro.ts||0);m.textContent='✓ 已存回平台'},function(er){m.textContent=/auth/.test(er.message)?'登入已過期，請到Uro 工具箱重新登入':'沒有成功：'+er.message})}}
document.addEventListener('click',function(e){var a=e.target.closest&&e.target.closest('a[href]');if(!a||a.closest('#siteBar'))return;
 var h=a.getAttribute('href'),g=h.match(/^(?:\.\/)?(index\.html|roster\.html|calendar\.html|meeting\.html|portal\.html|hub\.html|)(?:\?[^#]*)?(#.*)?$/);
 if(g&&(g[1]||/^\.\//.test(h))&&!location.pathname.endsWith('/'+(g[1]||'index.html'))){e.preventDefault();e.stopPropagation();location.href=(g[1]||'index.html').replace('hub.html','portal.html')+'?site='+code+(/^(roster|calendar|meeting)/.test(g[1])&&g[2]||'');return}
 if(/^(\.\/)?(handoff|cancer|aplus|research)\.html/.test(a.getAttribute('href'))){e.preventDefault();e.stopPropagation();location.href='open.html'}},true);
function start(){var l=document.querySelector('link[rel=manifest]');if(l)l.remove();   // manifest 的首頁是我們科的調度板；拿掉後「加到主畫面」會用現在這個網址
 var st=document.createElement('style');st.textContent='.ibox:has(.siteimp) .ihead+ol{display:none}.hub a[href^="hub.html"],.hub a[href^="roster.html"],.hub a[href^="calendar.html"],section.cc,label:has([data-cauto]){display:none!important}'+(ROS?'.tabs .ext[href^="hub.html"],nav .ext[href^="hub.html"]{display:none!important}':'');document.head.appendChild(st);
 document.title=title+PT;bar();walk(document.body);
 if(!site){var o=document.createElement('div');o.style.cssText='position:fixed;inset:0;z-index:99999;background:#f4f7f7;color:#123a5c;display:flex;align-items:center;justify-content:center;font:17px system-ui';o.textContent='讀取你們醫院的設定…';document.body.appendChild(o)}
 new MutationObserver(function(ms){ms.forEach(function(m){if(m.type==='characterData')walk(m.target);else m.addedNodes.forEach(walk)})}).observe(document.body,{childList:true,subtree:true,characterData:true})}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
