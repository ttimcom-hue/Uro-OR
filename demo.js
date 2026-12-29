/* 展示版（給外院看）：網址帶 ?demo=1 打開任何一個網站，或從醫院共用工具站（open.html）的「試用」進來。
   - 這一個分頁之後都在展示模式（sessionStorage 的 uroDemo），離開按標語上的「離開試用」。
   - 不連科內的 Apps Script：所有 script.google.com 的請求由這裡的假伺服器回答，資料是假的，存在這台裝置（localStorage 的 demo: 區）。
   - 本機儲存整個換成 demo: 開頭的另一區，展示時的修改不會混進真正的調度板資料。
   - 有病人資料或院內系統的網站（交班、癌症討論會、院內小工具、研究論文）直接轉到 open.html#board 的說明；讀書（study、surg）對外開放，打開時直接離開展示版。
   - 畫面上的真實姓名、醫院名稱換成假的（程式裡的預設值仍有真名，只在畫面上替換）。
   每個網站 <head> 在主程式之前用一小段判斷程式載入這個檔：網址有 ?demo= 或分頁在展示模式時才載入（平常不下載），見 node test/lazy-load-test.js。 */
(function(){
var SP=Storage.prototype,G=SP.getItem,S=SP.setItem,R=SP.removeItem,K=SP.key,LEN=Object.getOwnPropertyDescriptor(SP,'length').get,FLAG='uroDemo';
try{var q=new URLSearchParams(location.search);if(q.get('demo')==='1')S.call(sessionStorage,FLAG,'1');if(q.get('demo')==='0')R.call(sessionStorage,FLAG)}catch(e){}
if(window.OR_HOST==='gas')return;
var on=false;try{on=G.call(sessionStorage,FLAG)==='1'}catch(e){}
if(!on)return;
window.URO_DEMO=true;
var page=location.pathname.split('/').pop()||'index.html';
if(/^(study|surg|open)\.html$/.test(page)){R.call(sessionStorage,FLAG);delete window.URO_DEMO;return}   // 讀書兩站對外開放：直接離開展示版，用真的網站
if(/^(handoff|cancer|aplus|research)\.html$/.test(page)){location.replace('open.html#board');return}

/* ---- 本機儲存換成另一區 ---- */
var PRE='demo:';
function keys(st){var a=[];for(var i=0;i<LEN.call(st);i++){var k=K.call(st,i);if(k&&k.indexOf(PRE)===0)a.push(k.slice(PRE.length))}return a}
SP.getItem=function(k){return G.call(this,PRE+k)};
SP.setItem=function(k,v){return S.call(this,PRE+k,v)};
SP.removeItem=function(k){return R.call(this,PRE+k)};
SP.key=function(i){var a=keys(this);return i<a.length?a[i]:null};
SP.clear=function(){var self=this;keys(this).forEach(function(k){R.call(self,PRE+k)})};
try{Object.defineProperty(SP,'length',{configurable:true,get:function(){return keys(this).length}})}catch(e){}

/* ---- 假資料 ---- */
var iso=function(d){return d.getFullYear()+'-'+('0'+(d.getMonth()+1)).slice(-2)+'-'+('0'+d.getDate()).slice(-2)};
var addD=function(s,n){var d=new Date(s+'T00:00:00');d.setDate(d.getDate()+n);return iso(d)};
var T=iso(new Date());
var VS=['王大明','李小華','張志明','陳建國','林正雄'];
var RES=[['jia','一凡','林一凡','CR'],['ting','二玲','周二玲','CR'],['zy','三元','陳三元','R4'],['hw','四方','吳四方','R4'],['wy','五月','許五月','R3'],['yw','六安','鄭六安','R1'],['wj','七海','高七海','R3']];
function cases(date,list){var by={};return list.map(function(c,i){var r=c[0];by[r]=(by[r]||0)+1;return{id:'d'+date.replace(/-/g,'')+i,date:date,room:r,hisRoom:r,pt:'x'+i,hk:r+'|'+c[1]+'|'+i,surgeon:c[1],procs:c[2],spec:[],time:c[3]||'',eve:false,clock:!!c[3],opd:!!c[3],fixed:by[r]===1,md:null,anes:c[4]||'GA',cancer:!!c[5],src:c[3]?'門':'住',order:by[r]}})}
function dayObj(date,list){return{date:date,cases:cases(date,list),st:{},notes:{},opn:[{n:'護理師甲',on:true,room:''},{n:'護理師乙',on:true,room:''},{n:'支援專責',on:false,room:'',auto:true}],inst:{am:'',pm:''},tower:{},open:[],lineExtra:true,er:[],chk:{},ts:Date.now()}}
function seed(){var db={},M=addD(T,1),duty={},rot=['zy','hw','wy','yw','wj','jia','ting'];
 for(var i=-3;i<21;i++){var d=addD(T,i);duty[d]=[rot[(i+21)%7]+':sec',rot[(i+23)%7]+':w1',rot[(i+25)%7]+':tot']}
 db['common/people']={ts:1,people:VS.map(function(n,i){return{id:'vs_'+n,n:n,full:n,role:'VS',lv:i?'主治醫師':'部長',on:true,ts:1}}).concat(RES.map(function(r){return{id:r[0],n:r[1],full:r[2],role:'R',lv:r[3],on:true,ts:1}}),[{id:'np1',n:'護理師甲',full:'護理師甲',role:'NP',lv:'專科護理師',on:true,ts:1}])};
 db['config/main']={ts:1,cfg:{sur:[{n:'王大明',p:10,sp:1,t:'部長',minR:'R4'},{n:'李小華',p:5,sp:1},{n:'張志明',p:5,sp:1},{n:'陳建國',p:5,sp:1},{n:'林正雄',p:5,sp:1}],wl:[],help:[],tpl:{},duty:duty,leaves:[{r:'hw',from:T,to:addD(T,2),type:'年休',half:'all'}]}};
 db['days/'+T]=dayObj(T,[['23','王大明',['Da Vinci Radical Prostatectomy','Pelvic lymph node dissection'],'','GA',1],['23','王大明',['Da Vinci Partial Nephrectomy'],'','GA',1],['6','李小華',['TURP']],['6','李小華',['TURBT'],'','GA',1],['6','李小華',['URS + DJ insertion']],['16','張志明',['RIRS (left)']],['16','張志明',['PCNL (right)']],['26','陳建國',['HoLEP']],['29','林正雄',['Cystoscopy'],'09:00','LA'],['29','林正雄',['Prostate biopsy (fusion)'],'10:00','LA',1]]);
 db['days/'+M]=dayObj(M,[['23','王大明',['Da Vinci Radical Cystectomy','Ileal conduit'],'','GA',1],['6','張志明',['TURBT'],'','GA',1],['6','張志明',['Ureteroscopy']],['16','陳建國',['RIRS (right)']],['26','李小華',['Laparoscopic nephroureterectomy'],'','GA',1]]);
 db['er/list']={ts:1,items:[{id:'e1',t:'urgent',s:'李小華',p:'URS + DJ（假資料）',bed:'',ad:T,at:'08:40',npo:'',st:'wait',ts:1,n:''},{id:'e2',t:'general',s:'張志明',p:'Cystoscopy + clot evacuation（假資料）',bed:'',ad:T,at:'10:15',npo:'',st:'wait',ts:1,n:''}]};
 var tue=T;for(var j=0;j<7&&new Date(tue+'T00:00:00').getDay()!==2;j++)tue=addD(tue,1);
 db['meeting/plan']={ts:1,items:[{id:'m1',d:tue,t:'mm',title:'MM 報告',who:'zy',ts:1},{id:'m2',d:addD(tue,7),t:'journal',title:'Journal reading：EAU guideline update',who:'wy',ts:1}],
  todos:[{id:'td1',title:'週六刀房人力改由 R3 輪值（假資料）',who:'許五月',due:addD(T,7),st:'doing',d:addD(tue,-7),note:'',ts:1},{id:'td2',title:'整理新進住院醫師手冊（假資料）',who:'陳三元、高七海',due:addD(T,-2),st:'todo',d:addD(tue,-14),note:'',ts:1},{id:'td3',title:'更新達文西術前衛教單（假資料）',who:'林一凡',due:addD(T,-10),st:'done',d:addD(tue,-21),fin:addD(T,-12),note:'',ts:1}]};
 db['calendar/events']={ts:1,events:[{id:'c1',title:'南區泌尿科月會（示範）',cat:'conf',date:addD(T,5),time:'18:30',place:'示範醫院 第一會議室',ts:1},{id:'c2',title:'Seminar：攝護腺癌新藥（示範）',cat:'sem',date:addD(T,9),time:'12:00',ts:1},{id:'c3',title:'科務會議',cat:'admin',date:addD(T,12),time:'17:30',ts:1}]};
 db['common/links']={done:['https://urotrial-weekly-tw.shady-knoll-9572.chatgpt.site'],items:[{n:'AUA Guidelines',u:'https://www.auanet.org/guidelines-and-quality/guidelines',d:'美國泌尿科醫學會指引'},{n:'EAU Guidelines',u:'https://uroweb.org/guidelines',d:'歐洲泌尿科醫學會指引'},{n:'PubMed',u:'https://pubmed.ncbi.nlm.nih.gov/',d:'文獻搜尋'}]};
 db['feedback/list']={ts:1,items:[{id:'f1',name:'示範',cat:'刀房調度板',text:'希望時間軸可以顯示麻醉科人力（示範回饋）',at:T+'T09:00',st:'new'}]};
 db.__seed=T;return db}
var DBK='__demodb',db=null;
try{db=JSON.parse(localStorage.getItem(DBK)||'null')}catch(e){}
if(!db||db.__ver!==1){db=seed();db.__ver=1;try{localStorage.setItem('or:calMe','"zy"')}catch(e){}}   // 科務入口「我的今天」先選好一位假住院醫師
else if(!db['days/'+T]){var s=seed();db['days/'+T]=s['days/'+T];db['days/'+addD(T,1)]=db['days/'+addD(T,1)]||s['days/'+addD(T,1)];db['config/main']=db['config/main']||s['config/main']}
function save(){try{localStorage.setItem(DBK,JSON.stringify(db))}catch(e){}}
save();
window.URO_DEMO_RESET=function(){try{localStorage.clear()}catch(e){}location.reload()};

/* ---- 假的 Apps Script ---- */
function nextThu(){var d=T;for(var i=0;i<7&&new Date(d+'T00:00:00').getDay()!==4;i++)d=addD(d,1);return d.replace(/-/g,'/')}
function handle(url,o){var u=new URL(url,location.href),p=u.searchParams,post=o&&String(o.method||'').toUpperCase()==='POST',b={};
 if(post){try{b=JSON.parse(o.body||'{}')}catch(e){}}
 var a=post?b.action:p.get('action');
 if(post){if(a==='setMany'){(b.items||[]).forEach(function(x){db[x.key]=x.value});save();return{ok:true}}
  if(!a&&b.key){db[b.key]=b.value;save();return{ok:true}}
  return{ok:false,err:'試用時不支援這個功能'}}
 if(a==='authcfg')return{ok:true,value:{on:false,client:''}};
 if(a==='cancerStatus')return{ok:true,value:{listed:4,cnt:{'待討論':6,'已討論-待手術':3},mtg:nextThu(),newN:1,warn:1,late:0,gid:{}}};
 if(a)return{ok:true,value:null};
 if(p.get('keys')){var v={};p.get('keys').split(',').forEach(function(k){v[k]=db[k]===undefined?null:db[k]});return{ok:true,value:v}}
 if(p.get('key')){var k=p.get('key');return{ok:true,value:db[k]===undefined?null:db[k]}}
 return{ok:true,value:null}}
var of=window.fetch&&window.fetch.bind(window);
window.fetch=function(u,o){var url=typeof u==='string'?u:(u&&u.url)||'';
 if(!/^https:\/\/script\.google(usercontent)?\.com\//.test(url))return of(u,o);
 return new Promise(function(res){setTimeout(function(){res(new Response(JSON.stringify(handle(url,o)),{headers:{'Content-Type':'application/json'}}))},150)})};
// 關頁時的背景存檔（排班 roster.html 的 pagehide 用 sendBeacon）也不能送到科內 Apps Script：展示版的假資料不能寫進正式試算表
var ob=navigator.sendBeacon&&navigator.sendBeacon.bind(navigator);
if(ob)navigator.sendBeacon=function(u,d){if(/^https:\/\/script\.google(usercontent)?\.com\//.test(String(u)))return false;return ob(u,d)};

/* ---- 畫面上的真名換成假名 ---- */
var NAMES={'Steven K. Huang':'David M. Wang','Allen W. Chiu':'Kevin C. Lee','黃冠華':'王大明','黃國勛':'趙志強','黃部長':'王部長','蘇家震':'李小華','劉建良':'張志明','李高漢':'陳建國','洪順興':'林正雄','謝昆霖':'吳文彬','曾文歆':'周子豪','王致丞':'鄭家豪','林才揚':'許志成','陳致豪':'楊明哲','陳俊豪':'蔡宗翰',
 '謝佳駤':'林一凡','謝佳駐':'林一凡','佳駤':'一凡','亭易':'二玲','陳正宇':'陳三元','正宇':'三元','華緯':'四方','宛妤':'五月','悅文':'六安','高偉鈞':'高七海','偉鈞':'七海','仁傑':'八方','又瑄':'九如',
 '謝育哲':'趙甲生','蔡易辰':'錢乙生','黃詩孟':'孫丙生','許庭偉':'李丁生','莊惠娟':'周戊生','黃聖淇':'吳己生','蔡悅文':'朱六安',
 '蔡勝閔':'趙十全','勝閔':'十全','王煥凱':'錢百川','煥凱':'百川','名谷':'護理師甲','育甄':'護理師乙','奇美醫院':'示範醫院','奇美':'示範','奇 美':'示 範'};
var RX=new RegExp(Object.keys(NAMES).sort(function(a,b){return b.length-a.length}).join('|'),'g');
function fix(s){return s.replace(RX,function(m){return NAMES[m]})}
function walk(n){if(n.nodeType===3){if(RX.test(n.data)){RX.lastIndex=0;n.data=fix(n.data)}RX.lastIndex=0;return}
 if(n.nodeType!==1||/^(SCRIPT|STYLE|TEXTAREA)$/.test(n.nodeName))return;
 if((n.nodeName==='INPUT'||n.nodeName==='OPTION')&&n.value&&RX.test(n.value)){RX.lastIndex=0;try{n.value=fix(n.value)}catch(e){}}RX.lastIndex=0;
 if(n.title&&RX.test(n.title)){RX.lastIndex=0;n.title=fix(n.title)}RX.lastIndex=0;
 for(var c=n.firstChild;c;c=c.nextSibling)walk(c)}
document.title=fix(document.title);

/* ---- 標語 ---- */
function banner(){if(document.getElementById('demoBar'))return;var d=document.createElement('div');d.id='demoBar';
 d.style.cssText='position:sticky;top:0;z-index:1000;background:#fff4dc;color:#7a4b00;border-bottom:1px solid #f0d49a;padding:6px 12px;font:13.5px/1.5 system-ui,sans-serif;display:flex;gap:10px;align-items:center;justify-content:center;flex-wrap:wrap';
 d.innerHTML='<style>@media(max-width:700px){#demoBar .lg{display:none}}@media(min-width:701px){#demoBar .sm{display:none}}</style><b>🧪 試用</b><span class="lg">資料都是假的，修改只存在這台裝置，不會影響任何醫院</span><span class="sm">假資料</span><a href="open.html?demo=0#board" style="color:#7a4b00">回醫院共用工具站</a><a href="#" data-demoreset style="color:#7a4b00">重設資料</a><a href="open.html?demo=0" style="color:#7a4b00">離開試用</a>';
 document.body.insertBefore(d,document.body.firstChild);
 d.addEventListener('click',function(e){if(e.target.closest('[data-demoreset]')){e.preventDefault();if(confirm('把試用的假資料重設回一開始的樣子？'))window.URO_DEMO_RESET()}})}
function start(){banner();walk(document.body);
 try{new MutationObserver(function(ms){ms.forEach(function(m){if(m.type==='characterData')walk(m.target);else m.addedNodes.forEach(walk)})}).observe(document.body,{childList:true,subtree:true,characterData:true})}catch(e){}}
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',start);else start();
})();
