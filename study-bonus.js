/* 專科甄審「筆試加分」試算（附件4 論文發表清單及自評分數表）
   只在瀏覽器計算，資料存在本機 localStorage，不上傳。
   各項分數依甄審簡章填，程式不內建數字。 */
(function(root){
var SEC={
 journal:{name:'壹、期刊投稿',kinds:['JCR 前 34%（含 Urological Science）','JCR 34%～67%','JCR 後 33%'],cats:['原著論文','文獻回顧','病例分析','致編輯函','病例報告','短評'],grp:[0,1,1,2,2,2],grpNames:['原著論文','文獻回顧／病例分析','致編輯函／病例報告／短評']},
 intl:{name:'貳、國際（AUA、EAU）會議',modes:['AUA 口頭報告／影片','AUA 討論式海報','EAU 討論式海報（含 EPT）','EAU 口頭報告／影片（簡章未列）']},
 other:{name:'參、其它國際會議',modes:['口頭報告','上台發表之討論式海報','影片發表','非討論式海報（不計分）']},
 local:{name:'肆、國內會議',modes:['口頭報告','討論式海報','非討論式海報','Senior Resident Debate 辯士','治療指引住院醫師擂台賽']}
};
function defaults(){return{
 // 預設值＝115 年甄審簡章第七點；簡章改版時在畫面上改
 pts:{journal:[[3,2,1],[2,1.33,0.67],[1,0.67,0.33]],intl:[2,1.5,2,0],other:[0.5,0.5,0.5,0],local:[0.3,0.2,0.1,0.3,0.3],cite:0.3},
 caps:{total:10,ol:3,otherMeeting:0.5,localMeeting:0.4,cite:1},  // 0＝沒有上限；ol＝其它國際＋國內合計
 items:[]}}
var num=function(x){x=parseFloat(x);return isFinite(x)&&x>0?x:0};
// 共同（第一／通訊）作者人數；勾了「共同第一作者」卻沒填人數，至少當 2 位
function share(it){return Math.max(it.cofirst?2:1,Math.floor(num(it.authors))||1)}
function itemPts(it,pts,caps){caps=caps||{};
 var p=0;
 if(it.sec==='journal'){var c=Math.min(num(pts.cite)*num(it.cites),num(caps.cite)||1e9);
  p=(num(((pts.journal||[])[it.kind]||[])[SEC.journal.grp[it.cat]])+c)/share(it)}
 else p=num((pts[it.sec]||[])[it.mode]);
 if(it.dup)return 0;            // 重複送審：皆不計分
 if(it.half)p/=2;               // 會議報告與雜誌同一篇：會議折半
 return p}
// 回傳 {secs:{journal,intl,other,local:{raw,capped}},rows:[{...,pts,used}],total,raw}
function calc(st){
 var pts=st.pts,caps=st.caps||{},rows=st.items.map(function(it){return Object.assign({},it,{pts:itemPts(it,pts,st.caps),used:0})});
 var secs={};
 ['journal','intl','other','local'].forEach(function(s){
  var list=rows.filter(function(r){return r.sec===s}),raw=0,capped;
  list.forEach(function(r){raw+=r.pts});
  if(s==='other'||s==='local'){
   var mc=num(s==='other'?caps.otherMeeting:caps.localMeeting),by={};
   list.forEach(function(r){var k=(r.meet||'').trim()+'|'+(r.year||'');
    var left=mc?Math.max(0,mc-(by[k]||0)):r.pts;r.used=Math.min(r.pts,left);by[k]=(by[k]||0)+r.used});
   capped=0;list.forEach(function(r){capped+=r.used})}
  else{list.forEach(function(r){r.used=r.pts});capped=raw}
  secs[s]={raw:raw,capped:capped}});
 var olc=num(caps.ol),ol=secs.other.capped+secs.local.capped;
 if(olc&&ol>olc){var f=olc/ol;secs.other.capped*=f;secs.local.capped*=f}  // 兩區合計上限，按比例顯示
 var raw=0;for(var k in secs)raw+=secs[k].capped;
 var tc=num(caps.total),total=tc&&raw>tc?tc:raw;
 var r2=function(x){return Math.round(x*100)/100};
 for(var s2 in secs){secs[s2].raw=r2(secs[s2].raw);secs[s2].capped=r2(secs[s2].capped)}
 return{secs:secs,rows:rows,raw:r2(raw),total:r2(total)}}
// 會議名稱＋錄取結果 → 加分表的哪一類、哪一種（AUA／EAU 國際、TUA 與國內學會、其它國際），之後要自己確認
function meetSec(conf,st){var c=String(conf||''),oral=/口頭|oral|podium/i.test(String(st||'')),nd=/非討論/.test(String(st||''));
 if(/(^|[^a-z])AUA(?![a-z])|American Urological/i.test(c))return{sec:'intl',mode:oral?0:1};
 if(/(^|[^a-z])EAU(?![a-z])|European Association of Urology/i.test(c))return{sec:'intl',mode:oral?3:2};
 if(/TUA|台灣|臺灣|中華民國|泌尿科醫學會|半年會/.test(c)&&!/International|World|Asia|國際/i.test(c))return{sec:'local',mode:oral?0:nd?2:1};
 return{sec:'other',mode:oral?0:nd?3:1}}
// 從研究論文（已接受／發表）與科會投稿狀況（已錄取）挑出自己的，轉成加分項目；已經在表上的不重複帶
// o={papers,subs,names,email,items}；回傳 {papers:[{title,journal,cite}], meets:[加分項目]}
function fromShared(o){o=o||{};
 var names=(o.names||[]).map(function(x){return String(x||'').trim()}).filter(Boolean),em=String(o.email||'').trim().toLowerCase();
 var isMe=function(s){s=String(s||'').trim();return !!s&&names.some(function(n){return s===n||(n.length>=2&&s.indexOf(n)>=0)})};
 var key=function(t){return String(t||'').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'')};
 var seen={};(o.items||[]).forEach(function(it){var k=key(it.title);if(k)seen[(it.sec==='journal'?'j':'m')+k]=1});
 var papers=[],meets=[];
 (o.papers||[]).forEach(function(p){if(!p||p.del||!/^(接受|發表)$/.test(p.st||''))return;
  if(!(isMe(p.who)||(!p.who&&em&&String(p.by||'').toLowerCase()===em)))return;
  var k=key(p.title);if(!k||seen['j'+k])return;seen['j'+k]=1;
  papers.push({title:String(p.title||''),journal:String(p.journal||''),cite:String(p.cite||''),who:String(p.who||'')})});
 (o.subs||[]).forEach(function(x){if(!x||x.del||!/^接受/.test(x.st||'')||!isMe(x.who))return;
  var k=key(x.title);if(!k||seen['m'+k])return;seen['m'+k]=1;
  var m=meetSec(x.conf,x.st),y=String(x.conf||'').match(/(20\d\d)/);
  meets.push({sec:m.sec,mode:m.mode,title:String(x.title||''),meet:String(x.conf||''),year:y?y[1]:'',place:'',src:'科會投稿狀況'})});
 return{papers:papers,meets:meets}}
/* ---- 大家目前的加分（估算）：從過去學會題目與刊登（research-past.js 的 RSPAST）、研究論文目錄、科會投稿狀況整理每個人的項目 ---- */
// 期刊 JCR 分級（JIF 排名百分位，2026-12 查公開網頁：Life Biology 22/106、J Endourol 34/134、Front Nutr Nutrition Q1、Sci Rep Multidisciplinary Q1、BMC Urol 約 45%、Int Arch Allergy Immunol Allergy 24/40、
// Toxins Toxicology Q2、Neurourol Urodyn 約 54%、Int Urol Nephrol 只查到約中段）；沒列到的先當最低一級。都要本人用當年 JCR 確認（ju），Urological Science 依簡章固定前 34%
var JCR=[[/^urol(ogical)?\.? sci/i,0,1],[/^life\b/i,0],[/^j(ournal of)? endourol/i,0],[/^front(iers in)? nutr/i,0],[/^sci(entific)? rep/i,0],[/^toxins/i,1],[/^neurourol/i,1],[/^bmc urol/i,1],[/^int(ernational)? arch(ives of)? allergy/i,1],[/^int(ernational)? urol(ogy and)? nephrol/i,1]];
function jcrOf(j){j=String(j||'').trim();for(var i=0;i<JCR.length;i++)if(JCR[i][0].test(j))return{kind:JCR[i][1],ju:!JCR[i][2]};return{kind:2,ju:true}}
function catByTitle(t){t=String(t||'');return/systematic review|scoping review|meta-analysis|literature review|文獻回顧/i.test(t)?1:/case report|a case of|a rare case|病例報告/i.test(t)?4:0}
var SW=/^(the|and|for|with|from|after|case|report|series|review|literature|study|rare|patients|patient|our|during|following|using|initial|early|experience|clinical|outcomes)$/;
function kw(t){var o={};(String(t||'').toLowerCase().match(/[a-z0-9]{3,}|[\u4e00-\u9fff]{2}/g)||[]).forEach(function(w){if(!SW.test(w))o[w]=1});return Object.keys(o)}
function same(a,b){if(!a||!b)return false;var A=kw(a),B=kw(b),m=Math.min(A.length,B.length),c=A.filter(function(w){return B.indexOf(w)>=0}).length;
 return String(a).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'')===String(b).toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'')||m>=3&&c>=3&&c/m>=.7}
// 發表資訊 → [PMID, 小寫 DOI]
function keyOf(c){return[(String(c).match(/PMID:?\s*(\d+)/i)||String(c).match(/pubmed\.ncbi\.nlm\.nih\.gov\/(\d+)/i)||String(c).match(/^\s*(\d{7,8})\s*$/)||[])[1]||'',((String(c).match(/10\.\d{4,}\/[^\s，。；]+/)||[])[0]||'').toLowerCase().replace(/[.,;]+$/,'').replace(/^([^(]*)\)[.,;]*$/,'$1')]}
// 是不是同一篇論文（k＝[PMID, DOI]）：DOI 或 PMID 一樣就是；兩邊都有 DOI（或都有 PMID）卻不一樣，篇名再像也是兩篇，除非篇名完全相同（預印本、DOI 打錯）；缺編號才用篇名相近判斷
function samePaper(k1,t1,k2,t2){var f=function(t){return String(t||'').toLowerCase().replace(/[^a-z0-9\u4e00-\u9fff]/g,'')};
 if(k1[1]&&k1[1]===k2[1]||k1[0]&&k1[0]===k2[0]||f(t1)&&f(t1)===f(t2))return true;
 if(k1[1]&&k2[1]||k1[0]&&k2[0])return false;return same(t1,t2)}
// 這個人在這篇論文是什麼作者（論文目錄自動加入的不一定是第一作者）。P＝RSPAST，k＝[PMID, DOI]，authors＝PubMed 的作者（Chiang TY），full＝中文姓名（英文拼法查 P.en），alias＝自己填的英文名
// 回傳 {st:'first'｜'cf'｜'corr'｜'no'（確定不是，不計分）｜'ask'（查不到，要本人確認）, pos:第幾作者, n:作者數}
function authorPos(P,authors,full,alias){var L=((P.en||{})[full]||[]).map(function(x){var a=x.split(',');return[a[0],String(a[1]||'').split(/[\s-]+/).map(function(w){return w.charAt(0)}).join('')]});
 if(alias){var m=String(alias).trim().match(/^(.*\S)[\s,]+([A-Za-z]{1,4})$/);if(m)L.push([m[1],m[2]])}
 var z=function(x){return String(x||'').toLowerCase().replace(/[^a-z]/g,'')},hit=[];
 (authors||[]).forEach(function(a,i){var q=String(a||'').trim().match(/^(.*\S)\s+(\S+)$/);if(!q)return;
  if(L.some(function(l){var x=z(l[1]),y=z(q[2]);return z(l[0])===z(q[1])&&x&&y&&(x===y||(x.length===1||y.length===1)&&x.charAt(0)===y.charAt(0))}))hit.push(i+1)});
 return hit.length===1?hit[0]:0} // 同姓同縮寫有兩位就分不出來
function authorRole(P,k,authors,full,alias){P=P||{};full=String(full||'').replace(/悦/g,'悅').replace(/醫師|\s/g,'');var get=function(o){o=o||{};return k[0]&&o[k[0]]||k[1]&&o[k[1]]},pos=authorPos(P,authors,full,alias),n=(authors||[]).length,out=function(st){return{st:st,pos:pos,n:n}},has=function(L){return!!L&&L.indexOf(full)>=0},cf=get(P.cf),corr=get(P.corr);
 if(cf&&cf.length>1&&has(cf))return out('cf');if(pos===1)return out('first');if(has(corr))return out('corr');
 return out(pos&&corr?'no':'ask')}
// 學會場次 [會議, 形式] → 加分項目；待確認的回 null，只寫「海報」「已報告」看不出有沒有上台的不計分並註明
function meetItem(conf,how,title){how=String(how||'');if(/待確認|已投稿/.test(how))return null;
 var m=meetSec(conf,how),y=(String(conf).match(/20\d\d/)||[])[0]||'',amb=!/口頭|影片|討論|壁報|oral|poster|podium|video/i.test(how);
 if(/影片/.test(how))m.mode=m.sec==='other'?2:0;
 if(amb&&m.sec==='other')m.mode=3;if(amb&&m.sec==='local')m.mode=2;
 return{sec:m.sec,mode:m.mode,title:title,meet:String(conf).replace(/（.*$/,''),year:y,place:'',note:amb?'報告形式不清楚，先算最低，請本人確認':''}}
/* o={past:RSPAST, papers:rs.load 的論文, subs:meeting/plan.subs, who:{full,n}, now:毫秒, pts}
   規則（甄審簡章）：論文要第一或通訊作者，共同第一（past.cf）或共同通訊（past.co）除以人數；SCI 論文引用 Urological Science 每篇加分（past.us，被引用不算；登在 Urol Sci 本身的不是 SCI，不加）；同一篇在不同會議只算最高的一場；和自己計分的論文同一篇，會議折半。論文只收筆試當日前 5 年內的（七(六)1）：有給 o.exam（考試年，筆試在 9 月）就從那年往回算，過期的標 exp、不計分，會議也就不用折半；沒給就從今年算。
   回傳加分項目，soon＝已錄取但還沒報告，chk＝目錄裡有、但不是（或查不到是不是）第一或通訊作者，不計分（ask＝要本人確認） */
// 級別 → 考試年（推算）：本科 R5（總醫師）考，念完 R5 的那個夏天到 9 月（規格.md：2026 學年的 R4 是 2028 年考）；學年 8 月開始
function examYear(lv,now){var n={CR:0,R5:0,R4:1,R3:2,R2:3,R1:4}[lv];if(n===undefined)return 0;var d=new Date(now||Date.now());return d.getFullYear()+(d.getMonth()>=7?1:0)+n}
function records(o){var P=o.past||{},now=o.now||Date.now(),Y=new Date(now).getFullYear(),nn=[o.who.full,o.who.n].map(function(x){return String(x||'').replace(/悦/g,'悅').replace(/醫師|\s/g,'')}).filter(function(x){return x.length>1});
 var me=function(s){s=String(s||'').replace(/悦/g,'悅').replace(/醫師|\s/g,'');return!!s&&nn.some(function(n){return s.indexOf(n)>=0})},pts=o.pts||defaults().pts,old=function(y){return y&&+y<Y-5};
 var J=[],M=[],hasPub=[],C=[],cnt=[];
 var paper=function(t,cite,jn,first,own,extra){var k=keyOf(cite),corr=(P.corr||{})[k[0]]||(P.corr||{})[k[1]]||[],c=corr.some(me),cf=(P.cf||{})[k[0]]||(P.cf||{})[k[1]],eq=!!cf&&cf.length>1&&cf.some(me),us=(P.us||{})[k[0]];if(us===undefined)us=(P.us||{})[k[1]];first=first||eq;if(!first&&!c)return false;
  var y=(String(cite).match(/\b20\d\d\b/)||[])[0]||'';if(!o.exam&&old(y))return false;var d0=J.filter(function(x){return samePaper(x.k,x.title,k,t)})[0];if(d0)return!d0.exp;
  var ym=String((P.ym||{})[k[0]]||(P.ym||{})[k[1]]||y||'').split('/'),cut=o.exam?(o.exam-5)+'-09':'',last=ym[ym.length-1],exp=!!cut&&!!last&&(last.length>4?last<cut:last<cut.slice(0,4)),edge=!!cut&&!!last&&!exp&&(ym[0]<=cut);
  var g=jcrOf(jn),n=first?(eq?cf.length:1):((P.co||{})[k[0]]||(P.co||{})[k[1]]||1),uj=/^urol(ogical)?\.? sci/i.test(jn);
  J.push(Object.assign({sec:'journal',kind:g.kind,cat:catByTitle(own||t),authors:n,cofirst:eq,cites:uj?0:us||0,title:t,jname:jn,year:y,k:k,cite:cite,role:eq?'共同第一作者':first?'第一作者':'通訊作者',exp:exp,note:[exp?'考試時已超過 5 年，不計分':edge?'剛好在 5 年期限邊緣，看學會認哪個日期':'',g.ju?'JCR 分級待確認':'',!uj&&us===undefined?'引用 Urol Sci 的篇數沒查到，先算 0':'',first&&!cf?'有沒有共同第一作者還沒查到，有的話要除以人數':''].filter(Boolean).join('；')},extra||{}));return!exp};
 var add=function(list,half,pub){var b=null;list.forEach(function(x){if(!x||old(x.year))return;var p=itemPts(x,pts);if(!b||p>b.p)b={p:p,x:x}});if(b){if(half)b.x.half=true;if(list.filter(Boolean).length>1)b.x.note=[b.x.note,'同一題報告多場，只算最高的一場'].filter(Boolean).join('；');M.push(b.x);if(pub)hasPub.push(b.x)}};
 var past=(P.items||[]).slice(),subs=(o.subs||[]).filter(function(s){return s&&!s.del&&/^接受/.test(s.st||'')&&me(s.who)}),used={};
 past.forEach(function(x){var u=x.pub,got=false;if(u)got=paper(u.t,u.cite,String(u.cite).replace(/\s+20\d\d.*$/,'').trim(),me((u.au||[])[0]),u.t);
  if(!me(x.who))return;var L=(x.at||[]).map(function(a){return meetItem(a[0],a[1],x.title)});
  subs.forEach(function(s,i){if(!used[i]&&same(s.title,x.title)){used[i]=1;L.push(subItem(s))}});add(L,got,!!u)});
 function subItem(s){var m=meetItem(s.conf,s.st,s.title),y=(String(s.conf).match(/20\d\d/)||[])[0];if(m&&(y?+y>=Y:now-(+s.ts||0)<270*864e5))m.soon=true;return m}
 (o.papers||[]).forEach(function(p){if(!p||p.del||!/^(接受|發表)$/.test(p.st||'')||!me(p.who))return;
  var k=keyOf(p.cite),u=past.filter(function(x){if(!x.pub)return false;var q=keyOf(x.pub.cite);return samePaper([q[0],q[1]||String(x.pub.doi||'').toLowerCase()],x.pub.t,k,p.title)})[0];if(u){var uk=keyOf(u.pub.cite);if(J.some(function(j){return!j.exp&&samePaper(j.k,j.title,uk,u.pub.t)}))cnt.push(p);return}
  // 有 PMID／DOI 的要確認是第一或通訊作者才計分（o.auth＝{PMID 或 DOI:[作者]}，study.html 查 PubMed）；沒有編號的（剛接受、手動登錄）照登錄的當第一作者
  var ro=k[0]||k[1]?authorRole(P,k,(o.auth||{})[k[0]]||(o.auth||{})[k[1]],String(o.who.full||'')):{st:'first'};
  if(ro.st==='no'||ro.st==='ask'){var y=(String(p.cite||'').match(/\b20\d\d\b/)||[])[0]||'';if(y&&+y<(o.exam||Y)-5||C.some(function(x){return samePaper(x.k,x.title,k,p.title)}))return;
   C.push({sec:'journal',chk:true,ask:ro.st==='ask',title:p.title,jname:p.journal||'',year:y,k:k,note:ro.st==='no'?'第 '+ro.pos+' 作者（共 '+ro.n+' 位），不是第一或通訊作者，不計分':ro.pos?'第 '+ro.pos+' 作者（共 '+ro.n+' 位），是不是通訊作者還沒查到，先不計分，請本人確認':'作者順序還沒查到，先不計分，請本人確認是不是第一或通訊作者'});return}
  var got=paper(p.title,p.cite||'',p.journal||String(p.cite||'').replace(/\s*20\d\d.*$/,''),ro.st==='first',p.title+' '+(p.type||''),p.st==='接受'?{acc:1}:null);if(!got)return;cnt.push(p);
  // 已知刊登在別篇的報告（hasPub），不因為篇名像這篇就折半；目錄有寫「醫學會報告的題目」（abs）的照寫的
  M.forEach(function(m){if(hasPub.indexOf(m)<0&&same(m.title,p.title)||same(m.title,p.abs))m.half=true})});
 subs.forEach(function(s,i){if(used[i])return;var t=s.title,h=J.some(function(j){return same(j.title,t)})||cnt.some(function(p){return same(p.title,t)||same(p.abs,t)});add([subItem(s)],h)});
 return J.concat(M,C)}
// 每個人的總分：now＝已報告、已刊登的；all＝再加上已錄取還沒報告的
// exam＝推算（或 o.exams[id] 指定）的考試年，超過 5 年的論文放 exp；today＝不管考試年、今天就考的總分
function board(o){return(o.people||[]).map(function(p){var ex=+(o.exams||{})[p.id]||examYear(p.lv,o.now),L0=records(Object.assign({},o,{who:p,exam:ex})),it=L0.filter(function(x){return!x.exp&&!x.chk}),d=defaults(),c=function(L){return calc({pts:d.pts,caps:d.caps,items:L})};
 return{p:p,exam:ex,items:it,exp:L0.filter(function(x){return x.exp}),chk:L0.filter(function(x){return x.chk}),now:c(it.filter(function(x){return!x.soon})),all:c(it),today:c(records(Object.assign({},o,{who:p,exam:0})).filter(function(x){return!x.soon&&!x.chk})).total}})}
var api={keyOf:keyOf,authorPos:authorPos,authorRole:authorRole,examYear:examYear,share:share,records:records,board:board,jcrOf:jcrOf,SEC:SEC,defaults:defaults,calc:calc,itemPts:itemPts,meetSec:meetSec,fromShared:fromShared};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.BONUS=api;
})(typeof window!=='undefined'?window:this);
