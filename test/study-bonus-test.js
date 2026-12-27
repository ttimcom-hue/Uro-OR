const B=require('../study-bonus.js');let n=0;const eq=(a,b,m)=>{if(JSON.stringify(a)!==JSON.stringify(b)){console.error('FAIL',m,a,b);process.exit(1)}n++};
const st=B.defaults(),R=()=>B.calc(st);
const one=it=>{st.items=[it];return R().total};
eq(one({sec:'journal',kind:0,cat:0,authors:1}),3,'前34%原著 3');
eq(one({sec:'journal',kind:1,cat:1,authors:1}),1.33,'中段文獻回顧 1.33');
eq(one({sec:'journal',kind:2,cat:5,authors:1}),0.33,'後段短評 0.33');
eq(one({sec:'journal',kind:0,cat:0,authors:2}),1.5,'共同作者除以人數');
eq(one({sec:'journal',kind:0,cat:0,authors:1,cites:5}),4,'引用 UROLOGICAL SCIENCE 每篇上限1分');
eq(one({sec:'journal',kind:0,cat:0,authors:1,cites:2}),3.6,'引用2篇 0.6');
eq(one({sec:'journal',kind:0,cat:0,dup:true}),0,'重複不計');
eq(one({sec:'intl',mode:0}),2,'AUA口頭 2');eq(one({sec:'intl',mode:1}),1.5,'AUA海報 1.5');eq(one({sec:'intl',mode:2}),2,'EAU海報 2');
eq(one({sec:'intl',mode:0,half:true}),1,'會議與期刊同篇折半');
// 簡章第十點的範例：其它國際 1.5 ＋ 國內 2.0 → 合計上限 3；AUA/EAU 8 不受限；總計 10
const M=(sec,mode,meet,year)=>({sec,mode,meet,year});
st.items=[M('intl',0),M('intl',1),M('intl',0),M('intl',1),M('intl',2),M('intl',2),
 M('other',0,'ISTUA','2016'),M('other',0,'ISTUA','2016'),M('other',0,'JUA','2017'),M('other',0,'JUA','2017'),M('other',0,'WCE','2017'),M('other',0,'WCE','2017'),
 M('local',0,'TUA年會','2016'),M('local',1,'TUA年會','2016'),M('local',2,'TUA年會','2016'),
 M('local',1,'TUA半年會','2017'),M('local',1,'TUA半年會','2017'),M('local',2,'TUA半年會','2017'),
 M('local',1,'TUA年會','2017'),M('local',1,'TUA年會','2017'),M('local',0,'外科年會','2018'),M('local',1,'外科年會','2018'),M('local',2,'外科年會','2018'),
 M('local',0,'TUA年會','2019'),M('local',3,'TUA年會','2019')];
let r=R();
eq(r.secs.other.capped+r.secs.local.capped,3,'其它國際＋國內合計 3');
eq(r.secs.intl.capped,11,'AUA/EAU 不受上限');
eq(r.total,10,'總上限 10');
st.items=[M('other',0,'X','2026'),M('other',1,'X','2026'),M('other',0,'Y','2026')];
eq(R().total,1,'同一次會議 0.5');
st.items=[M('local',0,'L','1'),M('local',3,'L','1')];eq(R().total,0.4,'國內同一次會議 0.4');
// 從研究論文、科會投稿狀況帶入（假資料）
eq(B.meetSec('AUA 2026','接受－口頭'),{sec:'intl',mode:0},'AUA 口頭');
eq(B.meetSec('AUA 2026','接受－壁報'),{sec:'intl',mode:1},'AUA 壁報');
eq(B.meetSec('EAU26','接受－壁報'),{sec:'intl',mode:2},'EAU 壁報');
eq(B.meetSec('EAU26','接受－口頭'),{sec:'intl',mode:3},'EAU 口頭');
eq(B.meetSec('TUA 半年會','接受－口頭'),{sec:'local',mode:0},'TUA 國內');
eq(B.meetSec('台灣泌尿科醫學會年會','接受－壁報'),{sec:'local',mode:1},'國內壁報');
eq(B.meetSec('SIU 2026','接受－口頭'),{sec:'other',mode:0},'其它國際');
{const papers=[{title:'Fake A study',who:'王小明',st:'發表',journal:'Urol Sci',cite:''},{title:'Fake B',who:'李大華',st:'發表'},{title:'Fake C',who:'王小明',st:'撰寫'},
  {title:'Fake D',who:'',by:'r3@example.com',st:'接受'},{title:'Fake E',who:'',by:'x@example.com',st:'接受'},{title:'Fake A Study!',who:'王小明',st:'接受'}];
 const subs=[{title:'Fake talk',who:'小明',conf:'AUA 2026',st:'接受－口頭'},{title:'Fake poster',who:'李大華',conf:'TUA 半年會',st:'接受－壁報'},
  {title:'Fake wait',who:'小明',conf:'EAU26',st:'已投稿'},{title:'Fake del',who:'小明',conf:'EAU26',st:'接受－壁報',del:1}];
 let F=B.fromShared({papers,subs,names:['王小明','小明'],email:'R3@example.com',items:[]});
 eq(F.papers.map(x=>x.title),['Fake A study','Fake D'],'只帶自己、接受或發表、同名不重複');
 eq(F.meets,[{sec:'intl',mode:0,title:'Fake talk',meet:'AUA 2026',year:'2026',place:'',src:'科會投稿狀況'}],'會議報告只帶已錄取的自己');
 F=B.fromShared({papers,subs,names:['王小明','小明'],email:'r3@example.com',items:[{sec:'journal',title:'fake a STUDY'},{sec:'intl',mode:0,title:'Fake talk'}]});
 eq([F.papers.map(x=>x.title),F.meets.length],[['Fake D'],0],'已經在表上的不再帶');
 eq(B.fromShared({papers,subs,names:['', ' '],email:'',items:[]}),{papers:[],meets:[]},'不知道我是誰就不帶')}
eq(B.calc(B.defaults()).total,0,'空表');
{const h=require('fs').readFileSync(require('path').join(__dirname,'..','study.html'),'utf8');eq(/學會報告要拍照/.test(h)&&/資料不全不計分/.test(h),true,'加分頁有學會報告拍照提醒')}
{ // 大家目前的加分（board）：全部假資料
 const now=Date.UTC(2026,11,22),P={corr:{'11':['（假）乙']},co:{'11':2},items:[
  {id:'1',who:'（假）甲',title:'Alpha Beta Gamma stone removal',at:[['TUA 年會 2025','口頭 PD1'],['UAA 2025','口頭']],pub:{t:'Alpha Beta Gamma stone removal published',cite:'Urol Sci 2026;1:1. doi:10.1/a',doi:'10.1/a',au:['（假）甲']}},
  {id:'2',who:'（假）甲',title:'Delta Epsilon Zeta bladder',at:[['TUA 半年會 2026','非討論式海報 N1'],['UAA 2026','已投稿，是否報告待確認']]},
  {id:'3',who:'（假）甲',title:'Old Topic Too Early',at:[['TUA 年會 2019','口頭 PD1']]},
  {id:'4',who:'（假）乙',title:'Eta Theta Iota kidney',at:[],pub:{t:'Eta Theta Iota kidney: a systematic review',cite:'BMC Urol 2025;2:2. PMID: 11 doi:10.1/b',doi:'10.1/b',au:['（假）別人','（假）乙','（假）甲']}}]};
 const subs=[{who:'（假）甲',conf:'EAU 2027',title:'Kappa Lambda Mu prostate',st:'接受－討論式海報',ts:now},{who:'（假）甲',conf:'EAU 2027',title:'Waiting',st:'已投稿',ts:now}];
 const R=B.board({past:P,papers:[{who:'（假）乙',st:'接受',title:'Nu Xi Omicron: a case report',journal:'Fake J',cite:''},{who:'（假）乙',st:'撰寫',title:'x'}],subs,now,people:[{full:'（假）甲',n:'甲甲'},{full:'（假）乙',n:'乙乙'}]});
 eq([R[0].now.total,R[0].now.secs.journal.capped,R[0].now.secs.other.capped,R[0].now.secs.local.capped],[3.35,3,0.25,0.1],'第一作者 Urol Sci 3 分；同題兩場取最高並折半；待確認和過期不算；只是共同作者的不算');
 eq(R[0].all.total,5.35,'已錄取還沒報告的 EAU 海報另外加 2 分');eq(R[0].items.filter(x=>x.soon).length,1,'已錄取未報告有標記');
 eq([R[1].now.total,R[1].items[0].role,R[1].items[0].authors],[1,'通訊作者',2],'共同通訊除以人數：1.33/2＋病例報告最低級 0.33');
 eq(B.meetSec('TUA 半年會','接受－非討論式海報'),{sec:'local',mode:2},'非討論式海報是 0.1 分那一種');
 eq([B.jcrOf('Urol Sci').ju,B.jcrOf('Unknown J')],[false,{kind:2,ju:true}],'沒列到的期刊先算最低並要確認');
}
{ // 共同第一作者除以人數、引用 Urol Sci 加分（全部假資料）
 const now=Date.UTC(2026,11,22),pub=(pmid,j,au,t)=>({id:pmid,who:'（假）外人',title:t,at:[],pub:{t,cite:j+' 2025;1:1. PMID: '+pmid+' doi:10.1/x'+pmid,doi:'10.1/x'+pmid,au}});
 const P={corr:{},co:{},cf:{'21':['（假）甲','（假）乙'],'22':[]},us:{'21':1,'22':5,'23':4},items:[pub('21','BMC Urol',['（假）甲','（假）乙'],'Shared first kidney tumor paper'),pub('22','BMC Urol',['（假）甲'],'Solo bladder stone laser'),pub('23','Urol Sci',['（假）甲'],'Prostate enucleation learning curve')]};
 const R=B.board({past:P,papers:[],subs:[],now,people:[{full:'（假）甲'},{full:'（假）乙'}]}),pts=r=>r.now.rows.map(x=>Math.round(x.pts*100)/100);
 eq(pts(R[0]),[1.15,3,3],'共同第一 (2+0.3)/2；引用 5 篇封頂 1 分；Urol Sci 本身不是 SCI，不加引用分');
 eq([pts(R[1]),R[1].items[0].role,R[1].items[0].authors],[[1.15],'共同第一作者',2],'掛第二位的共同第一作者也算到');
 eq([/共同第一作者還沒查到/.test(R[0].items[0].note),/共同第一作者還沒查到/.test(R[0].items[1].note),/共同第一作者還沒查到/.test(R[0].items[2].note)],[false,false,true],'沒查到全文的才提醒');
 const d=B.defaults();eq(B.itemPts({sec:'journal',kind:0,cat:0,authors:1,cofirst:true},d.pts,d.caps),1.5,'勾共同第一作者但沒填人數，當 2 位');
}
{ // 筆試當日前 5 年：從每個人的考試年往回算
 const now=Date.UTC(2026,11,24);eq(['CR','R4','R1','VS'].map(l=>B.examYear(l,now)),[2027,2028,2031,0],'級別推算考試年');eq(B.examYear('CR',Date.UTC(2027,5,1)),2027,'8 月前還是同一個學年');
 const mk=(id,t,y)=>({id,who:'（假）丙',title:t,at:[['TUA 年會 2025','口頭 PD1']],pub:{t,cite:'BMC Urol '+y+';1:1. PMID: '+id+' doi:10.2/'+id,doi:'10.2/'+id,au:['（假）丙']}});
 const P={corr:{},co:{},cf:{},us:{},ym:{'31':'2024-06','32':'2025-03/2025-09'},items:[mk('31','Expired ureter stent paper',2024),mk('32','Borderline adrenal gland paper',2025)]},who=[{id:'c',full:'（假）丙',lv:'R2'}];
 const R=B.board({past:P,papers:[],subs:[],now,people:who})[0];
 eq([R.exam,R.items.filter(x=>x.sec==='journal').length,R.exp.length],[2030,1,1],'2030 考：2024 的過期、2025-09 還算');
 eq(/期限邊緣/.test(R.items.find(x=>x.sec==='journal').note),true,'邊緣要提醒');
 eq(R.items.filter(x=>x.sec==='local').map(x=>!!x.half).sort(),[false,true],'論文過期就不報，會議不用折半');
 eq(R.today>R.now.total,true,'今天就考的總分比較高');
 eq(B.board({past:P,papers:[],subs:[],now,people:who,exams:{c:2028}})[0].exp.length,0,'可以改考試年');
}
{ // 篇名很像但 DOI 不同是兩篇；真的同一篇才去重（全部假資料，篇名重疊 7/10）
 const now=Date.UTC(2026,11,27),T1='Comparative outcomes of retroperitoneal partial nephrectomy for aa1 and bb2 renal tumors: a single-center experience',T2='Early Postoperative Outcomes of Retroperitoneal Partial Nephrectomy of Anterior and Posterior Renal Tumors: A 5-Year Experience in a Single Center';
 const mk=(id,t,cite,doi,at)=>({id,who:'（假）丁',title:'Meeting '+id,at:at||[],pub:{t,cite,doi,au:['（假）丁']}}),who=[{full:'（假）丁'}];
 const run=(items,papers,subs)=>B.board({past:{items,en:{'（假）丁':['Ding,Fake-Name']}},auth:{'10.1234/a':['Ding FN','Wu A'],'10.1234/b':['Ding FN','Wu A'],'41':['Ding FN']},papers:papers||[],subs:subs||[],now,people:who})[0],nJ=r=>r.items.filter(x=>x.sec==='journal').length;
 const a=mk('a',T1,'BMC Urol 2025;25:1. PMID: 41 doi:10.1234/a','10.1234/a'),b=mk('b',T2,'J Endourol 2023;37:5. PMID: 42 doi:10.1234/b','10.1234/b');
 const R=run([a,b]);eq([nJ(R),R.now.total],[2,5],'兩篇 DOI 不同、篇名相近，都要算');eq(nJ(run([b,a])),2,'順序反過來也一樣');
 eq(nJ(run([a,mk('a2','Totally different words here','BMC Urol 2025;25:1. doi:10.1234/A.','10.1234/A')])),1,'DOI 一樣（大小寫、句點不同）是同一篇');
 eq(nJ(run([a,mk('a3',T1.toUpperCase(),'medRxiv 2024. doi:10.9999/pre','10.9999/pre')])),1,'篇名完全一樣（預印本）是同一篇');
 const p=(title,cite,abs)=>({who:'（假）丁',st:'發表',title,journal:'J Endourol',cite,abs});
 eq(nJ(run([a],[p(T2,'J Endourol 2023. doi:10.1234/b')])),2,'論文目錄：DOI 不同就是新的一篇');
 eq(nJ(run([a],[p('Retitled paper','(doi: 10.1234/a), 2025')])),1,'論文目錄：DOI 一樣不重複，後面的標點不影響');
 eq(nJ(run([a],[p('Retitled paper','BMC Urol 2025. PMID: 41')])),1,'論文目錄：只寫 PMID 也認得');
 eq(nJ(run([a],[p(T1.replace('Comparative ',''),'')])),1,'論文目錄：沒寫 DOI 時照篇名相近判斷');
 eq(nJ(run([],[p(T1,'doi:10.1234/a'),p(T2,'doi:10.1234/b')])),2,'論文目錄裡兩篇相近的也不互相吃掉');
 // 報告已知刊登在別人掛第一的那篇（自己不計分），不因為自己另一篇篇名很像就折半
 const c={id:'c',who:'（假）丁',title:T1,at:[['TUA 年會 2025','口頭 PD1']],pub:{t:'Published by someone else',cite:'BMC Urol 2025. doi:10.1234/c',doi:'10.1234/c',au:['（假）別人']}},half=r=>r.items.filter(x=>x.sec==='local').map(x=>!!x.half);
 eq(half(run([c],[p(T2,'doi:10.1234/b')])),[false],'已知刊登在別篇的報告不折半');
 eq(half(run([c],[p(T2,'doi:10.1234/b',T1)])),[true],'目錄寫明是這個報告的才折半');
 eq(half(run([Object.assign({},c,{pub:undefined})],[p(T2,'doi:10.1234/b')])),[true],'沒查到刊登的報告，篇名相近照舊折半');
}
{ // 真的資料：research-past.js 裡每一篇都不會被別篇吃掉
 global.window={};require('../research-past.js');const past=window.RSPAST;delete global.window;const now=Date.UTC(2026,11,27);
 const J=B.board({past,papers:[],subs:[],now,people:[{full:'謝佳駤',lv:'CR'}]})[0];
 eq(['10.1089/end.2022.0692','10.1186/s12894-025-01786-8'].map(d=>J.items.filter(x=>x.k&&x.k[1]===d).length),[1,1],'J Endourol 2023 和 BMC Urol 2025 兩篇都算到');eq(J.now.total,10,'加總到上限 10 分');
 const all=past.items.filter(x=>x.pub).map(x=>x.pub.doi.toLowerCase()),one=B.records({past:Object.assign({},past,{items:past.items.filter(x=>x.pub).map(x=>Object.assign({},x,{pub:Object.assign({},x.pub,{au:['（假）戊']})}))}),papers:[],subs:[],now,who:{full:'（假）戊'},exam:2027}).filter(x=>x.sec==='journal').map(x=>x.k[1]);
 eq(one.sort(),all.sort(),'整份資料假設同一個人寫的，一篇都不能少');
}
{ // 論文目錄的論文要看作者順序：自動加入的負責人不一定是第一或通訊作者（全部假資料）
 const now=Date.UTC(2026,11,27),P={items:[],en:{'（假）己':['Ji,Fake-Name']},corr:{'51':[],'52':['（假）己'],'56':[]},cf:{'54':['（假）別人','（假）己']}},who=[{full:'（假）己'}];
 const pp=(id,title,o)=>Object.assign({who:'（假）己',st:'發表',title,journal:'Fake J',cite:id?'Fake J 2025. PMID: '+id+' doi:10.5555/'+id:''},o),A=['Wu A','Ji FN','Li B'];
 const run=(papers,auth,o)=>B.board(Object.assign({past:P,papers,subs:[],now,auth:auth||{},people:who},o))[0],J=r=>r.items.filter(x=>x.sec==='journal'),C=r=>r.chk.map(x=>!!x.ask);
 let R=run([pp('51','Fifth author paper on sleep'),pp('51','Fifth author paper on sleep')],{'51':A});
 eq([J(R).length,R.now.total,R.today,C(R)],[0,0,0,[false]],'不是第一也不是通訊作者：不計分，重複登錄只列一次');eq(/第 2 作者（共 3 位）/.test(R.chk[0].note),true,'寫出第幾作者');
 R=run([pp('51','First author paper')],{'51':['Ji FN','Wu A']});eq([J(R).length,J(R)[0].role,C(R)],[1,'第一作者',[]],'第一作者照算');
 R=run([pp('52','Corresponding paper')],{'52':A});eq([J(R).length,J(R)[0].role],[1,'通訊作者'],'通訊作者照算');
 R=run([pp('54','Shared first paper')],{'54':A});eq([J(R)[0].role,J(R)[0].authors],['共同第一作者',2],'共同第一作者照算、除以人數');
 R=run([pp('53','Unknown corresponding')],{'53':A});eq([J(R).length,C(R)],[0,[true]],'第 2 作者、通訊作者還沒查：先不計分，要本人確認');
 R=run([pp('51','No author list')]);eq([J(R).length,C(R)],[0,[true]],'PubMed 查不到作者：先不計分，要本人確認');
 R=run([pp('51','Same abbreviation twice')],{'51':['Ji FN','Ji FN']});eq(C(R),[true],'同姓同縮寫有兩位：要本人確認');
 R=run([pp('','Accepted without PMID',{st:'接受',journal:'Urological Science'})]);eq([R.now.total,C(R)],[3,[]],'手動登錄、還沒有 PMID 的照舊計分');
 R=run([pp('','Url cite',{cite:'https://pubmed.ncbi.nlm.nih.gov/51/'})],{'51':A});eq(C(R),[false],'貼 PubMed 網址也看作者順序');
 R=run([pp('56','Old paper',{cite:'Fake J 2015. PMID: 56'})],{'56':A});eq([J(R).length,C(R)],[0,[]],'過期的不用確認');
 // 不計分的論文，同一題的會議報告不折半
 const sub=[{who:'（假）己',conf:'TUA 半年會 2026',title:'Fifth author paper on sleep',st:'接受－口頭',ts:now}],h=a=>run([pp('51','Fifth author paper on sleep')],{'51':a},{subs:sub}).items.filter(x=>x.sec==='local').map(x=>!!x.half);
 eq([h(A),h(['Ji FN'])],[[false],[true]],'會議只和自己計分的論文折半');
 eq([B.authorPos({},['Lin JC','Lin CH'],'','Lin CH'),B.authorPos({},['Lin JC'],'','Lin CH'),B.authorPos({},['De La Cruz M'],'','De La Cruz M')],[2,0,1],'自己填的英文名');
}
console.log('study-bonus-test: '+n+' 項通過');
