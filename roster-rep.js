/* ===== 排報告（roster.html 的「🎤 報告」分頁；說明在 docs/排班.md「排報告」） =====
   資料鍵 roster/rep {ts, types:{類別id:{改過的欄位}}, share:{人員id:份量}, win 看幾個月, backMax 回科優先幾場,
     m:{'YYYY-MM':{items:[{id,t 類別,d 日期（空＝未定）,who:[人員id 或 'p:PGY名字'],n 自訂名稱,topic,c 人數,lk 鎖定,dm 日期手動改過,del}],
        st:{人員id:'in'|'back'|'out'|'na'}（手動）, sn:{人員id:'in'|'out'}（當月存檔時的在科狀況）, pgy:[名字],
        pub:時間, out:[{d,t,who,kw}]（公告後給科務入口、科會、LINE 讀）}}}
   會議日期讀 meeting/cal（行程表）與 calendar/events。只放姓名、日期、題目，不放病人資料。
   RP＝純函式（node test/roster-rep-test.js）；後半是畫面，用 roster.html 的共用函式。 */
const RP=(()=>{
/* f：w 每週、m 每月、h 半年輪一次（行事曆有才提醒）、x 臨時；pri：回科的人優先；out：外run中也可以排；auto:false 不自動挑人；pool:'pgy' 給 PGY、'vs' 給主治；per 每月幾場；w:0 不算報告份量（週四討論會 2026-12-25 Tim 確認不算） */
const TYPES=[
 {id:'cc',n:'週四影像／癌症討論會',f:'w',dow:4,w:0,kw:'combined conference|多專科討論'},
 {id:'tri',n:'三院區',f:'m',pri:true,kw:'三院區'},
 {id:'vid',n:'AUA video',f:'m',pri:true,kw:'AUA ?video',cw:true},
 {id:'upd',n:'AUA update series',f:'m',pri:true,kw:'AUA ?update|book (and journal )?reading',cw:true},
 {id:'mm',n:'月底科內 MM',f:'m',dow:2,nth:'L',kw:'(^|[^a-z])MM([^a-z]|$)'},
 {id:'sev',n:'七院討論會',f:'h',kw:'七院'},
 {id:'ccc',n:'CCC',f:'h',out:true,kw:'CCC',cw:true},
 {id:'vsl',n:'VS lecture',f:'m',per:3,pool:'vs',w:0,kw:'VS ?lecture|主治.{0,4}(lecture|教學)',cw:true},
 {id:'gmm',n:'大外科 MM',f:'x'},
 {id:'eth',n:'大外倫理',f:'x'},
 {id:'conf',n:'南區月會／年會／半年會預報',f:'x',auto:false},
 {id:'trip',n:'開會心得報告',f:'x',auto:false},
 {id:'ask',n:'臨時指派',f:'x'},
 {id:'jr',n:'Journal reading',f:'x',pool:'pgy',w:0,kw:'journal reading'}];
const typesOf=R=>TYPES.map(t=>Object.assign({c:1,w:1,on:true},t,(R.types||{})[t.id]||{}));
const pad=n=>String(n).padStart(2,'0');
const addM=(ym,n)=>{const d=new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5)-1+n,1));return d.toISOString().slice(0,7)};
const dowOf=ds=>new Date(ds+'T00:00:00Z').getUTCDay();
const gap=(a,b)=>Math.abs(Date.parse(a)-Date.parse(b))/864e5;
const monDays=ym=>{const n=new Date(Date.UTC(+ym.slice(0,4),+ym.slice(5),0)).getUTCDate();return[...Array(n)].map((_,i)=>ym+'-'+pad(i+1))};
const items=(R,ym)=>(((R.m||{})[ym]||{}).items||[]);
const live=(R,ym)=>items(R,ym).filter(x=>!x.del);
/* 行事曆裡這個月、這一類的會議 [{d,who}]（同一天只留一筆） */
function calHits(T,ym,cal){if(!T.kw)return[];const re=new RegExp(T.kw,'i'),o={};
 (cal||[]).forEach(x=>{if(!x||!x.d||x.d.slice(0,7)!==ym||!re.test(x.title||'')||/截止|截稿|繳交|預報/.test(x.title))return;
  if(T.id==='mm'&&/大外科/.test(x.title)||T.id==='jr'&&/AUA/i.test(x.title))return;if(!o[x.d]||(!o[x.d].who&&x.who))o[x.d]={d:x.d,who:x.who||''}});
 return Object.values(o).sort((a,b)=>a.d<b.d?-1:1)}
/* 這個月應該有哪幾場：行事曆有就照行事曆；沒有就每週固定星期幾（國定假日不排）／每月第幾個星期幾；都沒有就「日期未定」 */
function expected(T,ym,cal,isHol){if(T.on===false||(T.f!=='w'&&T.f!=='m'))return[];const c=calHits(T,ym,cal),k=+T.per||1;if(T.f==='m'&&k>1){const o=c.slice(0,k);while(o.length<k)o.push({d:''});return o}if(c.length)return T.f==='w'?c:c.slice(0,1);
 if(T.dow==null||T.dow==='')return T.f==='m'?[{d:''}]:[];const L=monDays(ym).filter(d=>dowOf(d)===+T.dow);if(T.f==='w')return L.filter(d=>!(isHol&&isHol(d))).map(d=>({d}));
 const d=T.nth==='L'?L[L.length-1]:L[+T.nth-1];return[{d:d||''}]}
/* 把應有的場次併進現有清單：日期相同的不動；自動產生的跟著行事曆改日期；手動改過日期或刪掉的算已處理，不會再長出來。
   回傳要新增／修改的項目（原資料不動） */
function sync(R,ym,cal,isHol,newId){const out=[];typesOf(R).forEach(T=>{let E=expected(T,ym,cal,isHol),X=items(R,ym).filter(x=>x.t===T.id);
  X=X.filter(x=>{const i=E.findIndex(e=>e.d===x.d);if(i<0)return true;E.splice(i,1);return false});
  X.sort((a,b)=>(a.d||'9')<(b.d||'9')?-1:1).forEach(x=>{if(!E.length)return;let i=0;if(T.f==='w'){i=E.findIndex(e=>x.d&&gap(e.d,x.d)<=3);if(i<0)return}const e=E.splice(i,1)[0];if(!x.del&&!x.dm&&e.d)out.push(Object.assign({},x,{d:e.d}))});
  E.forEach(e=>out.push({id:newId(),t:T.id,d:e.d,who:[],cw:T.cw?e.who||'':''}))});return out}
/* 某人某月的狀況：手動設的優先；過去看當月存的紀錄；現在和未來先看年度 run 表（p.run），沒填再看名冊在不在科。R1、R2 一年只有 3～4 個月在泌尿科，在科的月份都算「回科」；其他級別是上個月外run、這個月在科才算 */
function status(R,p,ym,cur,dep=0){const M=(R.m||{})[ym]||{},s=(M.st||{})[p.id];if(s)return s;const prev=dep<12?status(R,p,addM(ym,-1),cur,dep+1):'in';
 if(prev==='na')return'na';let v;
 const rn=(p.run||{})[ym];if(ym<cur&&M.sn)v=M.sn[p.id]||'new';else if(rn!=null)v=rn?'in':'out';else if(ym<cur)v='in';else v=p.on===false?'out':'in';return v==='in'&&(prev==='out'||/R[12]$/.test(p.lv||''))?'back':v}
/* 沒填份量時：跟主治規則設「不配」的主治＝0，VS lecture 也不排（要排就自己填份量） */
const share=(R,p)=>{const s=(R.share||{})[p.id];return s!=null&&s!==''?+s:((R.fw||{})[p.id]||{}).k==='x'?0:p.lv==='CR'?.3:p.r0?1.5:1};
/* 每人累計：n 份量、by 各類次數、act 在科月數、mon 這個月幾場、last 最近一次；rate＝平均到每個月、除以份量（比誰做得多） */
function load(R,ym,ppl,cur){const win=+R.win||6,W=Object.fromEntries(typesOf(R).map(t=>[t.id,+t.w])),ms=[];for(let i=win-1;i>=0;i--)ms.push(addM(ym,-i));
 const first=ms.find(m=>live(R,m).length)||ym,o={};ppl.forEach(p=>{const a={n:0,by:{},act:0,mon:0,last:''};
  ms.forEach(m=>{if(m>=first&&(m===ym||!/out|na|new/.test(status(R,p,m,cur))))a.act++;live(R,m).forEach(x=>{if(!(x.who||[]).includes(p.id))return;a.n+=W[x.t]??1;a.by[x.t]=(a.by[x.t]||0)+1;if(m===ym)a.mon++;if((x.d||m)>a.last)a.last=x.d||m})});
  a.act=a.act||1;a.sh=share(R,p);a.rate=a.sh>0?a.n/(a.sh*a.act):0;o[p.id]=a});return o}
/* 自動挑人。I={R, ym, cur, ppl（住院醫師）, mode:'all'|'fill', today, leave:{id:{日期:1}}, night:{id:{日期:1}}（前一晚值班）}
   all：沒鎖定、還沒過的重新挑；fill：只補空的。回傳 {項目id:[人]} */
function assign(I){const R=JSON.parse(JSON.stringify(I.R)),{ym,cur,ppl}=I,TT=Object.fromEntries(typesOf(R).map(t=>[t.id,t])),L=live(R,ym),res={},leave=I.leave||{},night=I.night||{},pgy=((R.m||{})[ym]||{}).pgy||[];
 const todo=L.filter(x=>{const T=TT[x.t];if(!T||T.auto===false||x.d&&x.d<I.today)return false;if(x.lk&&(x.who||[]).length)return false;if(I.mode==='all')x.who=[];return(x.who||[]).length<(+x.c||+T.c||1)});
 const st=Object.fromEntries(ppl.map(p=>[p.id,status(R,p,ym,cur)])),bm=R.backMax==null||R.backMax===''?2:+R.backMax,rot=(+ym.slice(0,4)*12+ +ym.slice(5))%(ppl.length||1);
 const rank=x=>TT[x.t].pri?0:+TT[x.t].w>1?1:2;todo.sort((a,b)=>rank(a)-rank(b)||((a.d||'9')<(b.d||'9')?-1:1));
 todo.forEach(x=>{const T=TT[x.t],need=+x.c||+T.c||1;x.who=x.who||[];
  while(x.who.length<need){let best=null,bc=Infinity;
   if(T.pool==='vs'){/* 主治：近 vsWin 個月上過幾堂 ÷ 份量，少的先；「未上課」不算，自然會優先補排；同一個月不排兩堂 */
    const cnt={},vs=I.vs||[];for(let i=0;i<(+R.vsWin||12);i++)live(R,addM(ym,-i)).forEach(y=>{if(y.t===x.t&&y.k!=='no')(y.who||[]).forEach(id=>cnt[id]=(cnt[id]||0)+1)});
    vs.forEach((p,i)=>{if(x.who.includes(p.id)||!(p.sh>0)||x.d&&(leave[p.id]||{})[x.d])return;const c=(cnt[p.id]||0)/p.sh*10+L.filter(y=>y!==x&&y.t===x.t&&(y.who||[]).includes(p.id)).length*100+((i+rot)%(vs.length||1))*.01;if(c<bc){bc=c;best=p.id}})}
   else if(T.pool==='pgy'){pgy.forEach(n=>{const id='p:'+n;if(x.who.includes(id))return;const c=L.filter(y=>(y.who||[]).includes(id)).length;if(c<bc){bc=c;best=id}})}
   else{const A=load(R,ym,ppl,cur);ppl.forEach((p,i)=>{const a=A[p.id],s=st[p.id];if(x.who.includes(p.id)||!(a.sh>0)||s==='na'||s==='new'||s==='out'&&!T.out||p.lv==='CR'&&T.cr===false||x.d&&(leave[p.id]||{})[x.d])return;
     const mine=L.filter(y=>y!==x&&(y.who||[]).includes(p.id));let c=(a.n+(+T.w||0))/(a.sh*a.act)*10+(a.by[x.t]||0)/a.sh*2+a.mon/a.sh*3;
     if(x.d){if(mine.some(y=>y.d&&gap(y.d,x.d)<7))c+=6;if((night[p.id]||{})[x.d])c+=3}
     if(s==='back'&&T.pri&&mine.filter(y=>TT[y.t]&&TT[y.t].pri).length<bm)c-=1000;
     c+=((i+rot)%ppl.length)*.01;if(c<bc){bc=c;best=p.id}})}
   if(!best)break;x.who.push(best)}
  res[x.id]=x.who});return res}
/* 公告過的月份：算好給其他網站讀的清單 */
function norm(R){const TT=Object.fromEntries(typesOf(R).map(t=>[t.id,t]));Object.values(R.m||{}).forEach(M=>{if(!M.pub){delete M.out;return}
 M.out=(M.items||[]).filter(x=>!x.del&&x.d&&(x.who||[]).length&&x.k!=='no').map(x=>({d:x.d,t:(x.n||(TT[x.t]||{}).n||'報告')+(x.k==='jr'?'（Journal）':'')+(x.topic?'：'+x.topic:''),k:x.t,who:x.who,kw:(TT[x.t]||{}).kw||''})).sort((a,b)=>a.d<b.d?-1:1)});return R}
/* ===== 這個月所有晨會與會議（報告＋科會晨會規劃＋開會行程表＋行事曆，排的當下就看得到主講人請假） ===== */
const nrm=t=>String(t||'').toLowerCase().replace(/\([^)]*\)|（[^）]*）|20\d\d|第\s*\d+\s*屆/g,'').replace(/[\s\-–—+＋、,，.:：/／|｜]/g,'');
const near=(a,b)=>{const x=nrm(a),y=nrm(b);return!!(x&&y&&(x.includes(y)||y.includes(x)))},kwOk=(kw,t)=>{try{return!!kw&&new RegExp(kw,'i').test(t)}catch(e){return false}};
/* L=[{d,title,who:[人],src,rid 報告項目id,kw}]（報告放前面）：同一天、名稱相近（或符合報告種類的 kw）的併成一筆，主講人合併；兩場報告不互併。
   res＝住院醫師：併進報告的那一場以報告排的住院醫師為準（行程表上舊的名字不算），主治照列 */
function agMerge(L,res){const out=[];(L||[]).filter(x=>x&&x.d&&x.title).forEach(x=>{const y=out.find(o=>o.d===x.d&&!(o.rid&&x.rid)&&(near(o.title,x.title)||kwOk(o.kw,x.title)||kwOk(x.kw,o.title)));
  if(!y){out.push({d:x.d,title:x.title,who:[...new Set(x.who||[])],src:[x.src],rid:x.rid||'',kw:x.kw||''});return}
  (x.who||[]).forEach(w=>{if(!y.who.includes(w)&&!(y.rid&&!x.rid&&res&&res.has(w)))y.who.push(w)});if(!y.src.includes(x.src))y.src.push(x.src);if(x.rid&&!y.rid)Object.assign(y,{rid:x.rid,title:x.title,kw:x.kw||''})});
 return out.sort((a,b)=>a.d<b.d?-1:a.d>b.d?1:0)}
/* 科會的例行項目（meeting/plan.rules，週二晨會）在這個月的哪幾天；規則同 meeting.html 的 ruleHit，國定假日不算 */
function ruleDays(r,ym,isHol){if(!r||r.del||r.on===false)return[];const D=monDays(ym);return D.filter(d=>{if(dowOf(d)!==2||(r.from&&d<r.from)||(isHol&&isHol(d)))return false;
 if(r.freq==='2w')return Math.round(gap(r.from||'2026-12-01',d))%14===0;return r.freq==='w'||(r.freq==='last'?+d.slice(8)+7>D.length:+r.freq===Math.ceil(+d.slice(8)/7))})}
/* 預報排在會議日前 14–20 天的那個週二（同 meeting.html 的 preMtg） */
const preDay=d=>{let t=Date.parse(d+'T00:00:00Z')-14*864e5;for(let i=0;i<7;i++){const s=new Date(t).toISOString().slice(0,10);if(dowOf(s)===2)return s;t-=864e5}return''};
/* lv=[{k 人,a,b,why}] */
const onLeave=(lv,k,d)=>(lv||[]).find(l=>l&&l.k===k&&l.a<=d&&(l.b||l.a)>=d);
const agCheck=(A,lv)=>A.map(x=>Object.assign({},x,{off:x.who.map(k=>{const l=onLeave(lv,k,x.d);return l?{k,why:l.why||'休假'}:null}).filter(Boolean)}));
/* 主講人都沒請假的其他日期：同月、同星期幾、不是國定假日、還沒過 */
const altDates=(ym,d,ks,lv,isHol,today)=>monDays(ym).filter(x=>x!==d&&dowOf(x)===dowOf(d)&&x>=(today||'')&&!(isHol&&isHol(x))&&!ks.some(k=>onLeave(lv,k,x)));
/* 可以代替的人：照自動安排的順序挑 n 個（I 同 assign，skip＝不要的人） */
function cands(I,id,n){const out=[];for(let i=0;i<(n||3);i++){const R=JSON.parse(JSON.stringify(I.R)),M=(R.m||{})[I.ym];if(!M)break;
  (M.items||[]).forEach(y=>{if(y.id===id)Object.assign(y,{who:[],lk:0,c:1});else if(!(y.who||[]).length)y.del=1});
  const r=assign(Object.assign({},I,{R,mode:'fill',today:'',ppl:(I.ppl||[]).filter(p=>!out.includes(p.id)&&!(I.skip||[]).includes(p.id)),vs:(I.vs||[]).filter(p=>!out.includes(p.id)&&!(I.skip||[]).includes(p.id))}))[id];if(!r||!r.length||out.includes(r[0])||(I.skip||[]).includes(r[0]))break;out.push(r[0])}return out}
/* ===== R 跟哪位主治（每位主治每月一人；R.m[月].fw={主治id:{w:人,lk}}，規則 R.fw={主治id:{k:'r' 只配住院醫師|'p' 以 PGY 為主|'x' 不配|'', min 最低級別, no:[不配的人]}}） ===== */
const lvn=p=>p.lv==='CR'?9:+((/R(\d)/.exec(p.lv||'')||[])[1]||0),isP=w=>/^p:/.test(w||''),gen=w=>/^p:PGY\d?$/.test(w||'');
/* 這個人可不可以跟這位主治：有最低級別的，也不配「視為 R0」（不能獨立）的人 */
const fwOk=(c,w,P)=>{c=c||{};if(!w||c.k==='x')return false;if(isP(w))return c.k!=='r'&&!(+c.min);if((c.no||[]).includes(w))return false;const p=P[w];return!!p&&!(+c.min&&(lvn(p)<+c.min||p.r0))&&!(+c.max&&lvn(p)>+c.max)};
/* I={vs:[{id,c 規則}], ppl:[{id,lv,r0}], pgy:['p:名字'], cur:{主治:{w,lk}}, hist:[上個月的 {主治:人},上上個月…], mode:'all'|'fill', off:[這個月有請假的人]} → {主治:人}
   規則 c：k 配誰、min／max 級別、no 不含、one＝跟他的人這個月不再跟別的主治、lv＝盡量不要配這個月有請假的人 */
function follow(I){const P=Object.fromEntries(I.ppl.map(p=>[p.id,p])),V=I.vs.filter(v=>(v.c||{}).k!=='x'),H=I.hist||[],o={},fix={},C=I.ppl.map(p=>p.id).concat(I.pgy||[]);
 V.forEach(v=>{const x=(I.cur||{})[v.id];if(x&&x.w&&(x.lk||I.mode==='fill')){o[v.id]=x.w;fix[v.id]=1}});
 const pair=(v,w)=>{let c=isP(w)?8:(v.c||{}).k==='p'?40:0;if((v.c||{}).lv&&(I.off||[]).includes(w))c+=60;if(gen(w))return c;H.forEach((h,i)=>{if((h||{})[v.id]===w)c+=3+(i===0?50:i===1?5:0)});return c};
 const cost=()=>{const n={};let c=0;V.forEach(v=>{const w=o[v.id];if(!w){c+=500;return}c+=pair(v,w);n[w]=(n[w]||0)+1});Object.entries(n).forEach(([w,k])=>{c+=isP(w)?[0,0,8,24,60][k]??200:[0,0,12,72,250][k]??900});V.forEach(v=>{const w=o[v.id];if(w&&(v.c||{}).one&&n[w]>1)c+=2000});return c};
 const free=V.filter(v=>!fix[v.id]),can=Object.fromEntries(free.map(v=>[v.id,C.filter(w=>fwOk(v.c,w,P))]));free.sort((a,b)=>can[a.id].length-can[b.id].length);
 const best=v=>{let b=o[v.id],bc=cost(),ch=0;can[v.id].forEach(w=>{o[v.id]=w;const c=cost();if(c<bc){bc=c;b=w;ch=1}});o[v.id]=b;return ch};
 free.forEach(best);for(let r=0;r<20;r++){let ch=0;free.forEach(v=>ch|=best(v));
  free.forEach((a,i)=>free.slice(i+1).forEach(b=>{const x=o[a.id],y=o[b.id];if(!x||!y||x===y||!can[a.id].includes(y)||!can[b.id].includes(x))return;const c=cost();o[a.id]=y;o[b.id]=x;if(cost()<c)ch=1;else{o[a.id]=x;o[b.id]=y}}));if(!ch)break}
 Object.keys(o).forEach(k=>{if(!o[k])delete o[k]});return o}
/* 貼上過去的表格（從 Excel／Notion 複製，欄位用 Tab 分開）：表頭是月份（2027-01，或「1月」由新到舊），每列一位主治；「規則」開頭的列是規則。
   vsId、who：名字 → id（找不到回空字串）。回傳 {m:{月:{主治:人}}, rule:{主治:規則}, bad:[找不到的名字]} */
function fwParse(t,today,vsId,who){const out={m:{},rule:{},bad:[],pgy:{},st:{}};let H=null;const bad=n=>{if(!out.bad.includes(n))out.bad.push(n)};
 String(t||'').split(/\r?\n/).forEach(line=>{const c=line.split('\t').map(x=>x.trim());if(c.length<2)return;
  if(c[0]==='規則'){const v=vsId(c[1]);if(!v){bad(c[1]);return}const x=c.slice(2).join(' '),r={k:/不配$|不配 /.test(x+' ')&&!/不配：/.test(x)?'x':/只配住院醫師/.test(x)?'r':/PGY/.test(x)?'p':''},m=/R(\d)以上/.exec(x),n=/不含[:： ]*([^ ]+)/.exec(x);if(m)r.min=+m[1];const mx=/最高\s*R(\d)|R\d\s*[-～~、]?\s*R(\d)(?!\d)/.exec(x);if(mx)r.max=+(mx[1]||mx[2]);if(/只跟他|只跟這位|不再跟別人/.test(x))r.one=1;if(/避開請假|不配有請假/.test(x))r.lv=1;if(n)r.no=n[1].split(/[、,，]/).map(y=>{const i=who(y);if(!i)bad(y);return i}).filter(Boolean);out.rule[v]=r;return}
  if(/^(PGY|在科|外run)$/i.test(c[0])&&/^\d{4}-\d{2}$/.test(c[1]||'')){const L=(c[2]||'').split(/[、,，\s]+/).filter(Boolean);if(/^PGY$/i.test(c[0]))out.pgy[c[1]]=L;else L.forEach(n=>{const i=who(n);if(!i){bad(n);return}(out.st[c[1]]=out.st[c[1]]||{})[i]=c[0]==='在科'?'in':'out'});return}
  if(c.length>2&&/^(\d{4}-\d{2}|\d{1,2}月)$/.test(c[0]))c.unshift('');/* 複製時掉了左上角的空白格 */
  const ms=c.map(x=>/^\d{4}-\d{2}$/.test(x)?x:/^(\d{1,2})月$/.test(x)?+x.slice(0,-1):'');
  if(ms.filter(Boolean).length>=2){let y=0,last=0;H=ms.map(x=>{if(!x||typeof x==='string')return x;if(!y){const T=+today.slice(0,4)*12+ +today.slice(5,7);y=[-1,0,1].map(k=>+today.slice(0,4)+k).sort((a,b)=>Math.abs(a*12+x-T)-Math.abs(b*12+x-T))[0]}else if(x>last)y--;last=x;return y+'-'+pad(x)});return}
  if(!H)return;const v=vsId(c[0]);if(!v){if(c[0])bad(c[0]);return}
  c.forEach((x,i)=>{if(!i||!x||!H[i])return;x=x.replace(/^R\d(?=[^\d\s])/,'');const g=/^PGY\d?\s+(\S+)$/i.exec(x),w=g?'p:'+g[1]:/^PGY\d?$/i.test(x)?'p:'+x.toUpperCase():who(x);if(!w){bad(x);return}(out.m[H[i]]=out.m[H[i]]||{})[v]=w})});return out}
/* 跟主治的人這個月請長假（預設連續 3 天以上，不含「不可值班」）：列出還沒有人代理的期間。dp＝{id 代理人,a,b} */
const fwGap=(lv,w,ym,dp,min)=>{if(!w||/^p:/.test(w))return[];const D=monDays(ym),off=D.filter(d=>(lv||[]).some(l=>l&&l.k===w&&l.why!=='不可值班'&&l.a<=d&&(l.b||l.a)>=d)),R=[];
 off.forEach(d=>{const r=R[R.length-1];if(r&&D.indexOf(d)===D.indexOf(r.b)+1)r.b=d;else R.push({a:d,b:d})});
 return R.filter(r=>D.indexOf(r.b)-D.indexOf(r.a)+1>=(min||3)).map(r=>{const l=(lv||[]).find(x=>x&&x.k===w&&x.why!=='不可值班'&&x.a<=r.a&&(x.b||x.a)>=r.a);return Object.assign(r,{why:(l&&l.why)||'休假'})}).filter(r=>!(dp&&dp.id&&dp.a<=r.a&&dp.b>=r.b))};
return{TYPES,typesOf,addM,expected,calHits,sync,status,share,load,assign,norm,live,agMerge,ruleDays,preDay,onLeave,agCheck,altDates,cands,fwOk,follow,fwParse,fwGap}})();
if(typeof module!=='undefined')module.exports=RP;

/* ---------- 畫面 ---------- */
const ST_N={in:'在科',back:'回科',out:'外run中',na:'不列入',new:'—'};
const repR=()=>S.rep||(S.rep=LS.get('roster/rep')||{}),repM=()=>((repR().m||{})[ym])||{},repOf=R=>{R.m=R.m||{};const M=R.m[ym0(R)]=R.m[ym0(R)]||{};M.items=M.items||[];return M};
let repYm='';const ym0=()=>repYm;
const repCur=()=>TODAY.slice(0,7),repPpl=()=>allPeople().filter(p=>p.role==='R').map(p=>Object.assign({},p,{run:runOf(p.id),r0:isR0(p)||rc(p).solo===false})).sort((a,b)=>LVO.indexOf(a.lv)-LVO.indexOf(b.lv)||String(a.n).localeCompare(String(b.n)));
const repSt=p=>RP.status(repR(),p,ym,repCur()),repIn=()=>repPpl().filter(p=>!/na|new/.test(repSt(p)));
const repName=id=>String(id).startsWith('p:')?String(id).slice(2)+'（PGY）':nameOf(id);
const repCal=()=>((S.mcal||{}).items||[]).concat((((S.cale||{}).events)||[]).filter(e=>e&&!e.del).map(e=>({d:e.date,title:e.title,who:(e.who||[]).map(nameOf).join('、')})));
const repVS=()=>allPeople().filter(p=>p.role==='VS'&&p.on!==false).map(p=>({id:p.id,sh:RP.share(repR(),p)}));
const repWho=t=>[...new Set(String(t||'').split(/[、,，\/／\s]+/).map(idByName).filter(Boolean))];
const repIsHol=d=>!!(RE.HOL&&RE.HOL[d]),repId=()=>'q'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);
const repMd=d=>d?`${+d.slice(5,7)}/${+d.slice(8)}（${DOW[RE.dowOf(d)]}）`:'日期未定';
const repSort=L=>L.slice().sort((a,b)=>(a.d||'9')<(b.d||'9')?-1:(a.d||'9')>(b.d||'9')?1:0);
/* ---------- 這個月所有晨會與會議 ---------- */
/* 名字 → 人員 id（主治、Fellow、住院醫師都找）；名冊沒有的用 'n:名字' */
const repKey=n=>{n=String(n||'').replace(/醫師|主任|部長|教授|院長|\s/g,'').trim();if(!n)return'';const P=allPeople(),p=P.find(x=>x.full===n||x.n===n)||P.find(x=>x.full&&x.full.length>n.length&&x.full.endsWith(n));return p?p.id:'n:'+n};
const repKeys=s=>[...new Set((Array.isArray(s)?s:String(s||'').split(/[、,，\/／&]/)).map(repKey).filter(Boolean))];
const repKN=k=>String(k).startsWith('n:')?String(k).slice(2):repName(k);
/* 休假：調度板休假登記（住院醫師）＋人力表下方的休假（主治也有）＋排班已登記的不可值班 */
function repLv(){const L=[];((S.board||{}).leaves||[]).forEach(l=>{if(l&&l.r&&l.from)L.push({k:l.r,a:l.from,b:l.to||l.from,why:(l.type||'休假')+(l.half&&l.half!=='all'?'（半天）':'')})});
 ((S.mcal||{}).leaves||[]).forEach(l=>{const k=l&&l.from&&repKey(l.name);if(k)L.push({k,a:l.from,b:l.to||l.from,why:l.reason||'休假'})});
 Object.entries(offDays()).forEach(([k,o])=>Object.keys(o).forEach(d=>{const ds=ym+'-'+pad(+d);if(!L.some(l=>l.k===k&&l.a<=ds&&l.b>=ds))L.push({k,a:ds,b:ds,why:'不可值班'})}));return L}
function repAg(){const R=repR(),TT=Object.fromEntries(RP.typesOf(R).map(t=>[t.id,t])),L=[],inM=d=>d&&String(d).slice(0,7)===ym,MP=S.mplan||{};
 RP.live(R,ym).forEach(x=>{const T=TT[x.t]||{};if(x.d)L.push({d:x.d,title:(x.n||T.n||'報告')+(x.topic?'：'+x.topic:''),who:x.who||[],src:'報告',rid:x.id,kw:T.kw||''})});
 (MP.items||[]).forEach(x=>{if(x&&!x.del&&inM(x.d)&&x.t!=='notice'&&x.title)L.push({d:x.d,title:x.title,who:repKeys(x.who),src:'科會'})});
 const DR=[{id:'r_mm',title:'MM 報告',freq:'last'},{id:'r_new',title:'新進人員自我介紹（PGY、clerk）',freq:'1'},{id:'r_paper',title:'論文進度報告',who:'陳正宇',freq:'2w',from:'2026-12-01'}];/* 同 meeting.html 的 DEF_RULES */
 (MP.rules||[]).concat(DR.filter(r=>!(MP.rules||[]).some(y=>y.id===r.id))).forEach(r=>RP.ruleDays(r,ym,repIsHol).forEach(d=>L.push({d,title:r.title,who:repKeys(r.who),src:'科會'})));
 const pre=(d,t,w)=>{const p=d&&w&&RP.preDay(d);if(inM(p))L.push({d:p,title:`${+d.slice(5,7)}/${+d.slice(8)} ${t} 預報`,who:repKeys(w),src:'預報'})};
 (MP.events||[]).forEach(e=>{if(!e||e.del)return;if(inM(e.date))L.push({d:e.date,title:e.title,who:[],src:'科會'});if(e.pre)pre(e.date,e.title,e.preWho)});
 ((S.mcal||{}).items||[]).forEach(x=>{if(x&&inM(x.d)&&x.title&&!/截止|截稿|繳交|報名|錄取/.test(x.title+(x.kind||'')))L.push({d:x.d,title:x.title,who:repKeys(x.who),src:'行程表'})});
 ((S.cale||{}).events||[]).forEach(e=>{if(!e||e.del)return;if(inM(e.date)&&e.title)L.push({d:e.date,title:e.title,who:repKeys(e.who),src:'行事曆'});if(e.pre)pre(e.date,e.title,e.preWho)});
 return RP.agCheck(RP.agMerge(L,new Set(repPpl().map(p=>p.id))),repLv())}
/* 給 roster.html：主講人請假的場數、編輯時進度列的兩步 */
const repOffN=()=>S.loading?0:repAg().filter(x=>x.off.length&&x.d>=TODAY).length;
function repSteps(){const L=RP.live(repR(),ym),n=L.filter(x=>!(x.who||[]).length).length,F=fwOf(ym),V=fwVS().filter(v=>v.c.k!=='x'),k=V.filter(v=>!(F[v.id]||{}).w).length;
 return[['rep','報告',!!L.length&&!n&&!!repM().pub,!L.length?'還沒排':n?`${n} 場沒人`:'還沒公告'],['fw','跟主治',!!V.length&&!k,k===V.length?'還沒排':`缺 ${k} 位`]]}
function agCard(){const A=repAg(),lv=repLv(),bad=A.filter(x=>x.off.length),R=repR(),M=repM();if(!A.length)return'<p class="card note">這個月還沒有晨會或會議。</p>';
 const row=x=>{let sug='';if(x.off.length&&x.d>=TODAY){const it=x.rid&&(M.items||[]).find(y=>y.id===x.rid),offK=x.off.map(o=>o.k).filter(k=>it&&(it.who||[]).includes(k));
   const alt=RP.altDates(ym,x.d,x.who,lv,repIsHol,TODAY).filter(d=>!A.some(y=>y!==x&&y.d===d&&y.rid&&it&&(M.items||[]).find(z=>z.id===y.rid&&z.t===it.t))).slice(0,3);
   let who=[];if(it&&offK.length){const leave={};lv.forEach(l=>{if(l.a<=x.d&&l.b>=x.d)(leave[l.k]=leave[l.k]||{})[x.d]=1});who=RP.cands({R,ym,cur:repCur(),ppl:repIn(),vs:repVS(),leave,today:TODAY,skip:it.who||[]},it.id,3)}
   const b=(k,a,t)=>edit&&it?`<button class="btn s" data-rp="${k}" data-id="${esc(it.id)}" ${a}>${esc(t)}</button>`:esc(t);
   sug=`<div class="note agsug">💡 ${who.length?`可以換成 ${who.map(w=>b('rsw',`data-from="${esc(offK[0])}" data-to="${esc(w)}"`,repName(w))).join(' ')}`:''}${who.length&&alt.length?'　或 ':''}${alt.length?`改到 ${alt.map(d=>b('rmv',`data-d="${d}"`,repMd(d))).join(' ')}`:''}${!who.length&&!alt.length?'這個月找不到同星期幾主講人都在的日子，請另外協調':''}${it?'':'（這場在科會網站或行事曆，請到那邊改）'}</div>`}
  return `<li class="rpi ${x.off.length?'agbad':''} ${x.d<TODAY?'past':''}"><span class="t">${repMd(x.d)}</span><b>${esc(x.title)}</b><span>${x.who.length?esc(x.who.map(repKN).join('、')):'<span class="note">—</span>'}</span>${x.src.map(s=>`<span class="chip">${esc(s)}</span>`).join('')}${x.off.map(o=>`<span class="chip r">${esc(repKN(o.k))} 當天${esc(o.why)}</span>`).join('')}${sug}</li>`};
 return `<section class="card" id="agCard"><h2>📅 ${+ym.slice(5)} 月所有晨會與會議 <small>${A.length} 場${bad.length?`，<span class="chip r">⚠️ ${bad.length} 場主講人請假</span>`:'，主講人都沒有請假'}</small></h2>
  <p class="note">合併「報告」、科會網站的晨會規劃（例行項目、預報）、開會行程表和行事曆，同一場只列一次。休假讀調度板休假登記與人力表；請假的會標紅並建議可以換的人或日期，不會自動改掉已經排好或鎖定的場次。</p>
  <ul class="rpl">${A.map(row).join('')}</ul></section>`}
/* 存檔：先改畫面，再讀最新的、套用同一個修改後存回；沒存成功的留在 repQ 之後再試 */
const repQ=[];let repBusy=false,repTm=null;
function mutRep(fn){if(typeof RO==='function'&&RO()){msg=roMsg;render();return}const m=ym,f=R=>{repYm=m;const M=repOf(R);fn(R,M);const c=repCur();if(S.people)(R.m[c]=R.m[c]||{}).sn=Object.fromEntries(repPpl().map(p=>[p.id,inDept(p,c)?'in':'out']));RP.norm(R);R.ts=Date.now()};
 f(repR());LS.set('roster/rep',repR());render();if(on()){repQ.push(f);repFlush()}}
async function repFlush(){if(repBusy)return;repBusy=true;clearTimeout(repTm);saving++;render0();
 try{while(repQ.length){const n=repQ.length,R=(await get('roster/rep'))||{};repQ.slice(0,n).forEach(f=>f(R));await set('roster/rep',R);repQ.splice(0,n);repQ.forEach(f=>f(R));S.rep=R;LS.set('roster/rep',R)}if(S.err==='save')S.err=''}
 catch(e){S.err='save';repTm=setTimeout(repFlush,15000)}
 saving--;repBusy=false;render0();if(isRep()&&!/^(INPUT|TEXTAREA|SELECT)$/.test((document.activeElement||{}).tagName||''))render()}
function repLoaded(v){if(v&&!repQ.length&&!repBusy){S.rep=v;if(!v._ro)LS.set('roster/rep',v)}}  // 沒登入拿到的唯讀版本（_ro）不存本機
if(typeof window!=='undefined')addEventListener('beforeunload',e=>{if(repQ.length){e.preventDefault();e.returnValue=''}});

function repAuto(mode){const R=JSON.parse(JSON.stringify(repR()));repYm=ym;const M=repOf(R),up=RP.sync(R,ym,repCal(),repIsHol,repId);
 up.forEach(x=>{if(x.cw){const w=x.t==='vsl'?repKeys(x.cw).filter(k=>!k.startsWith('n:')):repWho(x.cw);if(w.length){x.who=w;x.lk=1}}delete x.cw;const i=M.items.findIndex(y=>y.id===x.id);if(i<0)M.items.push(x);else M.items[i]=x});
 const redo=mode==='all'?M.items.filter(x=>!x.del&&!x.lk&&(x.who||[]).length&&!(x.d&&x.d<TODAY)&&(RP.typesOf(R).find(t=>t.id===x.t)||{}).auto!==false).length:0;
 if(redo&&!confirm(`${redo} 場還沒鎖定的會重新挑人（鎖定的、已經報告過的不動）。繼續？`))return;
 const leave={},night={};Object.entries(offDays()).forEach(([id,o])=>{leave[id]={};Object.keys(o).forEach(d=>leave[id][ym+'-'+pad(+d)]=1)});
 DAYS().forEach(dy=>{const a=(MON().asg||{})[dy.d];if(a)Object.values(a.icu||{}).concat(a.or||[]).forEach(id=>{if(id)(night[id]=night[id]||{})[ym+'-'+pad(dy.d+1)]=1})});
 const rs=new Set(repPpl().map(p=>p.id));repLv().forEach(l=>{if(rs.has(l.k))return;for(let d=1;d<=RE.daysIn(ym);d++){const ds=ym+'-'+pad(d);if(l.a<=ds&&l.b>=ds)(leave[l.k]=leave[l.k]||{})[ds]=1}});
 const res=RP.assign({R,ym,cur:repCur(),ppl:repIn(),vs:repVS(),mode,today:TODAY,leave,night});M.items.forEach(x=>{if(res[x.id])x.who=res[x.id]});
 const put=M.items.map(x=>({id:x.id,t:x.t,d:x.d,who:x.who||[],lk:x.lk||0,add:up.some(y=>y.id===x.id)})).filter(x=>x.add||res[x.id]);
 const left=M.items.filter(x=>!x.del&&!(x.who||[]).length).length,nod=M.items.filter(x=>!x.del&&!x.d).length;
 msg=`✓ 已安排 ${ym.slice(0,4)} 年 ${+ym.slice(5)} 月的報告。${left?`還有 ${left} 場沒有人選，請手動選。`:''}${nod?`${nod} 場日期未定，行事曆有了日期後再按一次「只補空的」會自動帶入。`:''}`;
 mutRep((R,M)=>put.forEach(({add,...x})=>{const y=M.items.find(z=>z.id===x.id);if(y)Object.assign(y,x);else if(add)M.items.push(Object.assign({},x))}))}
function repText(){const TT=Object.fromEntries(RP.typesOf(repR()).map(t=>[t.id,t])),M=repM(),L=[`🎤 ${+ym.slice(5)} 月報告安排${M.pub?'':'（草稿）'}`];
 repSort(RP.live(repR(),ym)).forEach(x=>L.push(`${repMd(x.d)} ${x.n||(TT[x.t]||{}).n||'報告'}：${(x.who||[]).map(repName).join('、')||'待定'}${x.topic?'｜'+x.topic:''}`));
 const F=fwOf(ym),V=fwVS().filter(v=>(F[v.id]||{}).w);if(V.length){L.push('','👨‍⚕️ 跟主治');V.forEach(v=>L.push(`${nameOf(v.id)}：${fwN(F[v.id].w)}`))}
 return L.join('\n')}

/* ---------- R 跟哪位主治 ---------- */
const fwRuleTxt=c=>[(FWK.find(x=>x[0]===(c.k||''))||FWK[0])[1],+c.min?`R${c.min} 以上`:'',+c.max?`最高 R${c.max}`:'',(c.no||[]).length?'不含 '+c.no.map(repKN).join('、'):'',c.one?'跟他的人不再跟別人':'',c.lv?'盡量不配有請假的人':''].filter(Boolean).join('、'),FWK=[['','都可以'],['r','只配住院醫師'],['p','以 PGY 為主'],['x','不配']];
/* 沒設定過的：部長只配 R3 以上（Tim 2026-12-26） */
const fwC=p=>((repR().fw||{})[p.id])||(p.lv==='部長'?{k:'r',min:3}:{}),fwVS=()=>allPeople().filter(p=>p.role==='VS'&&p.on!==false).map(p=>({id:p.id,c:fwC(p)}));
const fwPgy=()=>{const L=(repM().pgy||[]).map(n=>'p:'+n);return L.length?L:['p:PGY1','p:PGY2']},fwN=w=>/^p:PGY\d?$/.test(w)?w.slice(2):repKN(w),/* 上傳的人力表「病房工作責任表」（meeting/cal.duty[月].staff.fw）先帶入，這裡改過的優先（清掉的存 {w:''}）；名冊沒有的人當作 PGY */
 fwSheet=m=>{const o={};((((((S.mcal||{}).duty||{})[m]||{}).staff||{}).fw)||[]).forEach(x=>{const v=repKey(x.vs),w=repKey(x.r),p=allPeople().find(y=>y.id===v);if(p&&p.role==='VS'&&w)o[v]={w:w.replace(/^n:/,'p:'),lk:1}});return o},
 fwOf=m=>Object.assign(fwSheet(m),((repR().m||{})[m]||{}).fw);
/* 總醫師不配主治（人力表上總醫師是另外一欄）；要的話可以手動選 */
const fwOff=()=>[...new Set(repLv().filter(l=>l.why!=='不可值班'&&l.a<=ym+'-31'&&(l.b||l.a)>=ym+'-01').map(l=>l.k))],fwPpl=()=>repIn().filter(p=>repSt(p)!=='out'&&p.lv!=='CR'),fwHist=()=>[...Array(12)].map((_,i)=>Object.fromEntries(Object.entries(fwOf(RP.addM(ym,-1-i))).map(([v,x])=>[v,x.w])));
function fwRun(mode){const o=RP.follow({off:fwOff(),vs:fwVS(),ppl:fwPpl(),pgy:fwPgy(),cur:fwOf(ym),hist:fwHist(),mode});const C=fwOf(ym);mutRep((R,M)=>{const F=M.fw=M.fw||{};fwVS().forEach(v=>{const x=F[v.id]||C[v.id];if(x&&x.w&&(x.lk||mode==='fill'))return;if(o[v.id])F[v.id]={w:o[v.id]};else delete F[v.id]})})}
function fwImp(){const el=$('#fwTxt'),t=(el||{}).value||'',r=RP.fwParse(t,TODAY,n=>{const k=repKey(n),p=allPeople().find(x=>x.id===k);return p&&p.role==='VS'?k:''},n=>repKey(n)),ms=Object.keys(r.m).sort(),nr=Object.keys(r.rule).length,pg=Object.keys(r.pgy),st=Object.keys(r.st);
 if(!ms.length&&!nr&&!pg.length&&!st.length){toast('讀不到：第一列要有月份，每列一位主治，欄位用 Tab 分開');return}
 const ch=Object.entries(r.rule).map(([v,c])=>`・${nameOf(v)}：${fwRuleTxt(c)}（原本：${fwRuleTxt(fwC({id:v}))}）`).concat(pg.map(m=>`・${m} 的 PGY：${r.pgy[m].join('、')}`),st.flatMap(m=>Object.entries(r.st[m]).map(([i,v])=>`・${m} ${nameOf(i)}：${v==='in'?'在科':'外run'}`)));
 if(!confirm(`匯入 ${ms.length?`${ms[0]}～${ms[ms.length-1]} 共 ${ms.length} 個月`:''}${nr?`${ms.length?'、':''}${nr} 位主治的規則`:''}${pg.length||st.length?'、PGY 名單與在科狀況':''}？同一個月、同一位主治會被取代，其他不動。${ch.length?'\n'+ch.join('\n'):''}${r.bad.length?'\n名冊找不到、略過：'+r.bad.join('、'):''}`))return;
 msg=`✓ 已匯入跟主治的紀錄${ms.length?`（${ms.length} 個月）`:''}${nr?`、${nr} 條規則`:''}${pg.length||st.length?'、PGY 名單與在科狀況':''}。${r.bad.length?'略過：'+r.bad.join('、')+'。':''}`;
 mutRep(R=>{ms.forEach(m=>{const M=R.m[m]=R.m[m]||{},F=M.fw=M.fw||{};Object.entries(r.m[m]).forEach(([v,w])=>F[v]={w,lk:1})});if(nr)R.fw=Object.assign({},R.fw,r.rule);pg.forEach(m=>{(R.m[m]=R.m[m]||{}).pgy=r.pgy[m]});st.forEach(m=>{const M=R.m[m]=R.m[m]||{};M.st=Object.assign({},M.st,r.st[m])})})}
function fwCard(P){const F=fwOf(ym),last=fwOf(RP.addM(ym,-1)),V=fwVS().filter(v=>v.c.k!=='x'||(F[v.id]||{}).w),PM=Object.fromEntries(repPpl().map(p=>[p.id,p])),has=V.some(v=>(F[v.id]||{}).w);if(!edit&&!has)return'';
 const n={};V.forEach(v=>{const w=(F[v.id]||{}).w;if(w)n[w]=(n[w]||0)+1});const L=P.filter(p=>repSt(p)!=='out').map(p=>p.id).concat(fwPgy());
 const lvA=repLv(),md=d=>+d.slice(5,7)+'/'+ +d.slice(8),rg=r=>md(r.a)+(r.b!==r.a?'–'+md(r.b):'');
 const dpv=v=>{const x=F[v.id]||{},g=RP.fwGap(lvA,x.w,ym,x.dp),c=g.map(r=>`<span class="chip r">${esc(fwN(x.w))} ${rg(r)} ${esc(r.why)}，要找人代理</span>`);if(x.dp&&x.dp.id)c.push(`<span class="chip g">${rg(x.dp)} 由 ${esc(fwN(x.dp.id))} 代理</span>`);
  if(!edit||!(g.length||x.dp))return c.join('');const O=L.filter(w=>w!==x.w);return c.join('')+`<select data-rpc="fwdp" data-id="${esc(v.id)}" aria-label="${esc(nameOf(v.id))}的代理人"><option value="">（代理人）</option>${O.map(w=>`<option value="${esc(w)}" ${x.dp&&x.dp.id===w?'selected':''}>${esc(fwN(w))}</option>`).join('')}</select>`};
 const warn=v=>{const w=(F[v.id]||{}).w;if(!w)return'';const c=[];if((last[v.id]||{}).w===w&&!/^p:PGY\d?$/.test(w))c.push('連續兩個月');if(!RP.fwOk(v.c,w,PM))c.push('不符合這位主治的規則');if(v.c.one&&n[w]>1)c.push('這位主治的人不能再跟別人');if(v.c.lv&&fwOff().includes(w))c.push('這個月有請假');return c.map(x=>`<span class="chip a">${x}</span>`).join('')};
 const row=v=>{const x=F[v.id]||{},pr=(last[v.id]||{}).w,l=pr?`<span class="note">上個月 ${esc(fwN(pr))}</span>`:'';
  if(!edit)return `<li class="rpi ${me&&x.w===me?'me':''}"><b>${esc(nameOf(v.id))}</b><span>${x.w?esc(fwN(x.w)):'<span class="chip a">待定</span>'}</span>${warn(v)}${dpv(v)}</li>`;
  const O=(x.w&&!L.includes(x.w)?[x.w]:[]).concat(L);
  return `<li class="rpi"><b>${esc(nameOf(v.id))}</b><select data-rpc="fw" data-id="${esc(v.id)}" aria-label="跟${esc(nameOf(v.id))}的人"><option value="">（選人）</option>${O.map(w=>`<option value="${esc(w)}" ${w===x.w?'selected':''}>${esc(fwN(w))}${n[w]?`（${n[w]} 位）`:''}${RP.fwOk(v.c,w,PM)?'':'・不符規則'}</option>`).join('')}</select><button class="btn s" data-rp="fwlk" data-id="${esc(v.id)}" ${x.w?'':'disabled'}>${x.lk?'📌 已鎖定':'鎖定'}</button>${l}${warn(v)}${dpv(v)}</li>`};
 return `<section class="card" id="fwCard"><h2>👨‍⚕️ ${+ym.slice(5)} 月 R 跟哪位主治</h2>
  ${edit?`<div class="row noprint" style="margin-bottom:8px"><button class="btn p" data-rp="fwall">⚡ 自動配對</button><button class="btn" data-rp="fwfill">➕ 只補空的</button><label class="row" style="flex:1 1 240px">這個月的 PGY<input data-rpc="pgy" value="${esc((repM().pgy||[]).join('、'))}" placeholder="名字用、分隔；沒填就寫 PGY1、PGY2" style="flex:1"></label></div><p class="note">每位主治一個人，盡量不連續兩個月跟同一位；跟的人請假 3 天以上會提醒找人代理；住院醫師先各跟一位，不夠再用 PGY 或一人跟兩位；總醫師不配。鎖定的不動。上傳的人力表有這張表時會直接帶入。</p>`:''}
  <ul class="rpl">${V.map(row).join('')}</ul>${edit?'':'<p class="note noprint">要改規則、填 PGY 或貼上表格：先按上面的「✏️ 編輯」，這張卡最下面會出現「⚙️ 每位主治的規則」和「📥 貼上過去的表格或設定」。</p>'}
  ${edit?`<details style="margin-top:8px" data-rpd="fw" ${repDet.fw?'open':''}><summary>⚙️ 每位主治的規則</summary><ul class="rpl">${fwVS().map(v=>`<li class="rpi"><b>${esc(nameOf(v.id))}</b><select data-rpc="fwk" data-id="${esc(v.id)}" aria-label="${esc(nameOf(v.id))}配誰">${FWK.map(([k,t])=>`<option value="${k}" ${(v.c.k||'')===k?'selected':''}>${t}</option>`).join('')}</select><select data-rpc="fwm" data-id="${esc(v.id)}" aria-label="最低級別"><option value="">級別不限</option>${[2,3,4,5].map(k=>`<option value="${k}" ${+v.c.min===k?'selected':''}>R${k} 以上</option>`).join('')}</select><select data-rpc="fwx" data-id="${esc(v.id)}" aria-label="最高級別"><option value="">最高不限</option>${[2,3,4,5].map(k=>`<option value="${k}" ${+v.c.max===k?'selected':''}>最高 R${k}</option>`).join('')}</select><label class="row"><input type="checkbox" style="flex:0 0 auto;width:18px;height:18px" data-rpc="fwone" data-id="${esc(v.id)}" ${v.c.one?'checked':''}>跟他的人不再跟別人</label><label class="row"><input type="checkbox" style="flex:0 0 auto;width:18px;height:18px" data-rpc="fwlv" data-id="${esc(v.id)}" ${v.c.lv?'checked':''}>盡量不配有請假的人</label><label class="row">不含<input data-rpc="fwno" data-id="${esc(v.id)}" value="${esc((v.c.no||[]).map(repKN).join('、'))}" placeholder="名字用、分隔"></label></li>`).join('')}</ul><p class="note">有設最低級別的主治，也不會配到「視為 R0」（不能獨立）的人。</p></details>
  <details style="margin-top:8px" data-rpd="fwi" ${repDet.fwi?'open':''}><summary>📥 貼上過去的表格或設定（規則、PGY、在科）</summary><p class="note">從 Excel 或 Notion 整張複製貼上：第一列是月份，每列一位主治。有過去的紀錄才能避開連續、輪流得更平均。</p><textarea id="fwTxt" rows="5" style="width:100%" aria-label="過去跟主治的表格"></textarea><button class="btn" data-rp="fwimp">匯入</button></details>`:''}</section>`}

function repPage(){const lvAll=repLv(),vsN={};for(let i=0;i<(+repR().vsWin||12);i++)RP.live(repR(),RP.addM(ym,-i)).forEach(y=>{if(y.t==='vsl'&&y.k!=='no')(y.who||[]).forEach(id=>vsN[id]=(vsN[id]||0)+1)});
 const R=repR(),M=repM(),TY=RP.typesOf(R),TT=Object.fromEntries(TY.map(t=>[t.id,t])),P=repIn(),A=RP.load(R,ym,P,repCur()),L=repSort(RP.live(R,ym)),win=+R.win||6;
 const by=P.slice().sort((a,b)=>A[a.id].rate-A[b.id].rate),off=offDays(),pg=M.pgy||[];
 const opt=(x,cur)=>{const T=TT[x.t]||{};if(T.pool==='vs'){const V=repVS().map(p=>p.id);if(cur&&!V.includes(cur))V.unshift(cur);return `<option value="">（選主治）</option>`+V.map(id=>`<option value="${esc(id)}" ${id===cur?'selected':''}>${esc(nameOf(id))}${vsN[id]?`（${vsN[id]} 堂）`:''}${x.d&&RP.onLeave(lvAll,id,x.d)?'・休假':''}</option>`).join('')}const pgO=pg.map(n=>'p:'+n);if(String(cur).startsWith('p:')&&!pgO.includes(cur))pgO.push(cur);const g=pgO.map(id=>`<option value="${esc(id)}" ${id===cur?'selected':''}>${esc(repName(id))}</option>`).join('');
  const r=(cur&&!String(cur).startsWith('p:')&&!P.some(p=>p.id===cur)?[{id:cur,lv:''}]:[]).concat(by).map(p=>`<option value="${esc(p.id)}" ${p.id===cur?'selected':''}>${esc(nameOf(p.id))}${A[p.id]?`（${esc(p.lv)}・${A[p.id].n} 份${/back|out/.test(repSt(p))?'・'+ST_N[repSt(p)]:''}${x.d&&(off[p.id]||{})[+x.d.slice(8)]?'・休假':''}）`:''}</option>`).join('');
  return `<option value="">（選人）</option>${T.pool==='pgy'?g+r:r+g}`};
 const row=x=>{const T=TT[x.t]||{n:'報告',c:1},w=x.who||[],mine=me&&w.includes(me),bad=x.d?w.filter(id=>(off[id]||{})[+x.d.slice(8)]):[],same=x.d?w.filter(id=>L.some(y=>y!==x&&y.d===x.d&&(y.who||[]).includes(id))):[];
  const warn=(bad.length?`<span class="chip r">${esc(bad.map(repName).join('、'))} 當天休假</span>`:'')+(same.length?`<span class="chip a">${esc(same.map(repName).join('、'))} 同一天兩場</span>`:'');
  const noL=T.pool==='vs'&&x.k!=='no'?w.filter(id=>(repVS().find(v=>v.id===id)||{}).sh===0):[],warnL=noL.length?`<span class="chip r">${esc(noL.map(repName).join('、'))} 設定不排課，請換人</span>`:'';
  const topic=edit||mine?`<input data-rpc="topic" data-id="${esc(x.id)}" value="${esc(x.topic||'')}" maxlength="80" placeholder="題目（可空白）" aria-label="題目">`:x.topic?`<span class="note">${esc(x.topic)}</span>`:'';
  if(!edit)return `<li class="rpi ${mine?'me':''} ${x.d&&x.d<TODAY?'past':''}"><span class="t">${repMd(x.d)}</span><b>${esc(x.n||T.n)}</b>${x.k==='jr'?'<span class="chip">Journal</span>':x.k==='no'?'<span class="chip a">未上課（會補排）</span>':''}<span>${w.length?esc(w.map(repName).join('、')):'<span class="chip a">待定</span>'}</span>${topic}${warnL}${warn}</li>`;
  const n=Math.max(+x.c||+T.c||1,w.length);
  return `<li class="rpi ed"><input type="date" data-rpc="d" data-id="${esc(x.id)}" value="${esc(x.d||'')}" min="${ym}-01" max="${ym}-${pad(RE.daysIn(ym))}" aria-label="日期">${T.f==='x'?`<input data-rpc="n" data-id="${esc(x.id)}" value="${esc(x.n||'')}" maxlength="40" placeholder="${esc(T.n)}" aria-label="名稱">`:`<b>${esc(T.n)}</b>`}${T.pool==='vs'?`<select data-rpc="k" data-id="${esc(x.id)}" aria-label="上課方式">${[['','上課'],['jr','Journal'],['no','未上課']].map(([v,n])=>`<option value="${v}" ${(x.k||'')===v?'selected':''}>${n}</option>`).join('')}</select>`:''}
   <span class="rpw">${[...Array(n)].map((_,i)=>`<select data-rpc="who" data-id="${esc(x.id)}" data-i="${i}" aria-label="報告人">${opt(x,w[i]||'')}</select>`).join('')}<button class="btn s" data-rp="more" data-id="${esc(x.id)}" title="這一場再加一個人" aria-label="加一個人">＋</button></span>${topic}
   <span class="rpb"><button class="btn s" data-rp="lk" data-id="${esc(x.id)}" title="鎖定後自動安排不會換掉">${x.lk?'📌 已鎖定':'鎖定'}</button><button class="btn s d" data-rp="del" data-id="${esc(x.id)}" aria-label="刪除">✕</button></span>${warnL}${warn}</li>`};
 /* 行事曆有、但這裡還沒有的半年輪一次的會議與 Journal reading */
 const sug=edit?TY.filter(t=>t.on!==false&&(t.f==='h'||t.pool==='pgy')).flatMap(t=>RP.calHits(t,ym,repCal()).filter(c=>!((M.items||[]).some(x=>x.t===t.id&&x.d===c.d))).map(c=>({t,c}))):[];
 const warnN=L.filter(x=>!(x.who||[]).length).length;
 const list=`<section class="card"><h2>🎤 ${+ym.slice(5)} 月報告 ${M.pub?'<span class="chip g">✓ 報告已公告</span>':L.length?'<span class="chip a">報告草稿</span>':''} <small>${L.length?`${L.length} 場${warnN?`，${warnN} 場待定`:''}`:''}</small></h2>
  ${edit?`<div class="row noprint" style="margin-bottom:10px">${ym===repCur()?`<button class="btn" data-rp="next">➡️ 排下個月（${+RE.addMonth(ym,1).slice(5)} 月）</button>`:''}<button class="btn p" data-rp="auto">⚡ 自動安排</button><button class="btn" data-rp="fill">➕ 只補空的</button>
   <select id="rpNew" aria-label="要新增的報告">${TY.filter(t=>t.on!==false).sort((a,b)=>(b.f==='x')-(a.f==='x')).map(t=>`<option value="${t.id}">${esc(t.n)}</option>`).join('')}</select><button class="btn" data-rp="add">＋ 新增一場</button></div>`:''}
  ${sug.length?`<div class="card" style="margin-bottom:10px">📆 行事曆上有：${sug.map(s=>`<button class="btn s" data-rp="sug" data-t="${s.t.id}" data-d="${esc(s.c.d)}">＋ ${repMd(s.c.d)} ${esc(s.t.n)}</button>`).join(' ')}</div>`:''}
  ${L.length?`<ul class="rpl">${L.map(row).join('')}</ul>`:`<p class="note">這個月還沒有安排報告。${edit?'按「⚡ 自動安排」會列出每週、每月固定的報告並挑好人，再自己調整。':'總醫師按「✏️ 編輯」就可以開始排。'}</p>`}
  ${edit&&TT.vsl&&TT.vsl.on!==false?`<details style="margin-top:10px" data-rpd="vs" ${repDet.vs?'open':''}><summary>👨‍⚕️ VS lecture：近 ${+R.vsWin||12} 個月每位主治上了幾堂（未上課不算，會優先補排）</summary><div class="row" style="margin-top:8px">${repVS().map(p=>`<label class="row">${esc(nameOf(p.id))} <b>${vsN[p.id]||0}</b> 堂・份量<input type="number" min="0" step="0.1" style="width:60px" data-rpc="share" data-id="${esc(p.id)}" value="${esc(String((R.share||{})[p.id]??''))}" placeholder="${p.sh}"></label>`).join('')}</div><p class="note">份量 0＝不排；「R 跟主治」設成不配的主治自動算 0，要排就自己填份量。0.5＝一半。每月幾堂在「⚖️ 累計・規則」改。</p></details>`:''}
  <div class="row noprint" style="margin-top:10px">${edit&&L.length?`<button class="btn ${M.pub?'':'p'}" data-rp="pub">${M.pub?'取消公告':'📣 公告報告'}</button>`:''}${L.length?'<button class="btn" data-rp="copy">📋 複製 LINE 訊息</button>':''}</div>
  ${edit?'<p class="note">公告後，每個人的「我要報告」（科務入口、LINE 機器人）和科會的 MM 報告人會跟著顯示。題目請不要寫病人資料。</p>':''}</section>`;
 const cols=TY.filter(t=>t.on!==false&&t.pool!=='pgy'&&P.some(p=>A[p.id].by[t.id]));
 const all=edit?repPpl():P;
 const bal=`<section class="card"><h2>⚖️ 每人累計 <small>到 ${+ym.slice(5)} 月為止的 ${win} 個月</small></h2><div class="gwrap" style="max-height:none"><table class="sx"><thead><tr><th class="l">名字</th><th>狀況</th><th>本月</th><th>合計</th><th title="合計 ÷ 在科月數 ÷ 份量；數字越小越先排">每月平均</th><th>份量</th>${cols.map(t=>`<th>${esc(t.n)}</th>`).join('')}</tr></thead><tbody>${all.map(p=>{const a=A[p.id]||{by:{}},s=repSt(p),v=((M.st||{})[p.id])||'';
  return `<tr><td class="l">${esc(nameOf(p.id))} <span class="note">${esc(p.lv||'')}</span></td><td>${edit?`<select data-rpc="st" data-id="${esc(p.id)}" aria-label="${esc(nameOf(p.id))} 這個月的狀況"><option value="">自動（${ST_N[RP.status(Object.assign({},R,{m:Object.assign({},R.m,{[ym]:Object.assign({},M,{st:{}})})}),p,ym,repCur())]}）</option>${['in','back','out','na'].map(k=>`<option value="${k}" ${v===k?'selected':''}>${ST_N[k]}</option>`).join('')}</select>`:s==='in'?'在科':`<span class="chip ${s==='back'?'g':''}">${ST_N[s]}</span>`}</td><td>${a.mon||''}</td><td><b>${a.n||''}</b></td><td>${a.rate?a.rate.toFixed(1):''}</td><td>${edit?`<input type="number" step="0.1" min="0" max="3" style="width:64px" data-rpc="share" data-id="${esc(p.id)}" value="${RP.share(R,p)}" aria-label="${esc(nameOf(p.id))} 份量">`:RP.share(R,p)}</td>${cols.map(t=>`<td>${a.by[t.id]||''}</td>`).join('')}</tr>`}).join('')}</tbody></table></div>
  <p class="note">「每月平均」低的人先排。份量 1＝一般，總醫師預設 0.3（很少排到），不能獨立值班的人預設 1.5（週六難排，多分一點報告）。「回科」＝R1、R2 在泌尿科的月份，或剛外run回來的人，優先排三院區、AUA video、AUA update series。</p></section>`;
 const set=edit?`<section class="card"><details data-rpd="set" ${repDet.set?'open':''}><summary><b>⚙️ 報告種類與規則</b></summary><div class="row" style="margin:10px 0"><label class="row">累計看幾個月<select data-rpc="win">${[3,6,12].map(n=>`<option ${n===win?'selected':''}>${n}</option>`).join('')}</select></label><label class="row">回科的人每月優先排<select data-rpc="backMax">${[0,1,2,3].map(n=>`<option ${n===(R.backMax==null?2:+R.backMax)?'selected':''}>${n}</option>`).join('')}</select>場固定報告</label><label class="row">VS lecture 每月<select data-rpc="ty" data-id="vsl" data-f="per">${[1,2,3,4,5,6].map(n=>`<option ${n===(+TT.vsl.per||3)?'selected':''}>${n}</option>`).join('')}</select>堂</label></div>
  <div class="gwrap" style="max-height:none"><table class="sx"><thead><tr><th>使用</th><th class="l">報告</th><th>多久一次</th><th>預設日期</th><th>一場幾人</th><th title="一場算幾份">算幾份</th><th>回科優先</th><th>外run中也排</th><th>總醫師也排</th></tr></thead><tbody>${TY.map(t=>{const ck=(f,v)=>`<input type="checkbox" data-rpc="ty" data-id="${t.id}" data-f="${f}" ${v?'checked':''} aria-label="${esc(t.n)} ${f}">`,q=t.pool==='pgy';
   return `<tr><td>${ck('on',t.on!==false)}</td><td class="l">${esc(t.n)}${q?' <span class="note">PGY</span>':t.auto===false?' <span class="note">手動選人</span>':''}</td><td>${{w:'每週',m:'每月',h:'半年輪到',x:'臨時'}[t.f]}</td><td>${t.f==='m'||t.f==='w'?`${t.f==='m'?`<select data-rpc="ty" data-id="${t.id}" data-f="nth" aria-label="第幾個">${[['1','第 1 個'],['2','第 2 個'],['3','第 3 個'],['4','第 4 個'],['L','最後一個']].map(([k,n])=>`<option value="${k}" ${String(t.nth||'1')===k?'selected':''}>${n}</option>`).join('')}</select>`:''}<select data-rpc="ty" data-id="${t.id}" data-f="dow" aria-label="星期幾">${t.f==='m'?'<option value="">照行事曆</option>':''}${[1,2,3,4,5,6].map(d=>`<option value="${d}" ${String(t.dow??'')===String(d)?'selected':''}>週${DOW[d]}</option>`).join('')}</select>`:''}</td><td><input type="number" min="1" max="6" style="width:56px" data-rpc="ty" data-id="${t.id}" data-f="c" value="${t.c}" aria-label="${esc(t.n)} 人數"></td><td><input type="number" min="0" max="5" step="0.5" style="width:60px" data-rpc="ty" data-id="${t.id}" data-f="w" value="${t.w}" aria-label="${esc(t.n)} 份量"></td><td>${q?'':ck('pri',t.pri)}</td><td>${q?'':ck('out',t.out)}</td><td>${q?'':ck('cr',t.cr!==false)}</td></tr>`}).join('')}</tbody></table></div><p class="note">會議日期先看科內行事曆（上傳的行程表）；行事曆還沒有時才用這裡的預設日期，國定假日的週四不排。</p></details></section>`:'';
 const offN=repOffN(),tip=offN?`<p class="card agtip">⚠️ 這個月有 ${offN} 場主講人當天請假。 <button class="btn s" data-act="tab" data-v="ag">看是哪幾場、可以換誰</button></p>`:'';
 return tab==='ag'?agCard():tab==='fw'?fwCard(P)||'<p class="card note">這個月還沒有排 R 跟哪位主治。總醫師按「✏️ 編輯」就可以開始排。</p>':tab==='bal'?bal+set:tip+list}
const repDet={};
if(typeof document!=='undefined'){
document.addEventListener('toggle',e=>{const k=e.target.dataset&&e.target.dataset.rpd;if(k)repDet[k]=e.target.open},true);
document.addEventListener('click',e=>{const b=e.target.closest('[data-rp]');if(!b)return;const k=b.dataset.rp,id=b.dataset.id,x=RP.live(repR(),ym).find(y=>y.id===id);
 const up=f=>mutRep((R,M)=>{const y=M.items.find(z=>z.id===id);if(y)f(y)});
 if(k==='copy'){copyText(repText());return}
 if(!edit)return;
 if(k==='auto'||k==='fill')repAuto(k==='auto'?'all':'fill');
 else if(k==='add'){const it={id:repId(),t:$('#rpNew').value,d:'',who:[],dm:1};mutRep((R,M)=>{if(!M.items.some(y=>y.id===it.id))M.items.push(Object.assign({},it))})}
 else if(k==='sug'){const t=b.dataset.t,T=RP.typesOf(repR()).find(y=>y.id===t),c=RP.calHits(T,ym,repCal()).find(y=>y.d===b.dataset.d)||{},w=T.cw?(T.pool==='vs'?repKeys(c.who).filter(k=>!k.startsWith('n:')):repWho(c.who)):[],it={id:repId(),t,d:b.dataset.d,who:w,lk:w.length?1:0};mutRep((R,M)=>M.items.push(Object.assign({},it,{who:w.slice()})))}
 else if(k==='fwall'||k==='fwfill')fwRun(k==='fwall'?'all':'fill');
 else if(k==='fwimp')fwImp();
 else if(k==='fwlk'){const x0=fwOf(ym)[id]||{},w0=x0.w||'',v=x0.lk?0:1;mutRep((R,M)=>{const F=M.fw=M.fw||{},y=F[id]||(F[id]={w:w0});y.lk=v})}
 else if(k==='next'){goMonth(1);return}
 else if(!x&&/^(more|lk|del|rsw|rmv)$/.test(k))return;
 else if(k==='rsw'){const f=b.dataset.from,t=b.dataset.to;if((x.who||[]).includes(t)){toast('這個人已經在這一場');return}up(y=>{const w=(y.who||[]).slice(),i=w.indexOf(f);if(i<0)return;w[i]=t;y.who=w;y.lk=1});toast('✓ 已換人（已鎖定）')}
 else if(k==='rmv'){const d=b.dataset.d;up(y=>{y.d=d;y.dm=1});toast('✓ 已改日期')}
 else if(k==='more'){const T=RP.typesOf(repR()).find(y=>y.id===x.t)||{c:1},n=Math.max(+x.c||+T.c||1,(x.who||[]).length)+1;up(y=>{y.c=n})}
 else if(k==='lk'){const v=x.lk?0:1;up(y=>{y.lk=v})}
 else if(k==='del'){if(((x.who||[]).length||x.topic)&&!confirm('刪除這一場？'))return;up(y=>{y.del=1})}
 else if(k==='pub'){const v=repM().pub?0:Date.now(),n=RP.live(repR(),ym).filter(y=>!(y.who||[]).length||!y.d).length;if(v&&n&&!confirm(`還有 ${n} 場沒有人選或日期未定，仍要公告？`))return;mutRep((R,M)=>{if(v)M.pub=v;else delete M.pub});toast(v?'✓ 已公告':'已改回草稿')}});
document.addEventListener('change',e=>{const el=e.target,k=el.dataset&&el.dataset.rpc;if(!k)return;const id=el.dataset.id,f=el.dataset.f,v=el.type==='checkbox'?el.checked:String(el.value).trim(),x=RP.live(repR(),ym).find(y=>y.id===id);
 const up=g=>mutRep((R,M)=>{const y=M.items.find(z=>z.id===id);if(y)g(y)});
 if((k==='topic'||k==='n')&&/\d{6,}/.test(v)){toast('題目不要放病歷號或長串數字');render();return}
 if(k==='topic'){if(!x||!edit&&!(me&&(x.who||[]).includes(me)))return;up(y=>{y.topic=v});return}
 if(!edit)return;
 if(k==='n')up(y=>{y.n=v});
 else if(k==='k')up(y=>{if(v)y.k=v;else delete y.k});
 else if(k==='d'){if(v&&v.slice(0,7)!==ym){toast('日期要在這個月；別的月份請先換月份再新增');render();return}up(y=>{y.d=v;y.dm=1})}
 else if(k==='who'){if(!x)return;const w=(x.who||[]).slice(),i=+el.dataset.i;if(v&&w.includes(v)){toast('這個人已經在這一場');render();return}if(v)w[i<w.length?i:w.length]=v;else w.splice(i,1);up(y=>{y.who=w.slice();y.lk=w.length?1:0})}
 else if(k==='fwdp'){const x0=fwOf(ym)[id]||{},g=RP.fwGap(repLv(),x0.w,ym,null),r=(x0.dp&&x0.dp.a?x0.dp:g[0])||{};mutRep((R,M)=>{const F=M.fw=M.fw||{},y=F[id]=Object.assign({w:x0.w||'',lk:x0.lk||0},F[id]);if(v&&r.a)y.dp={id:v,a:r.a,b:r.b};else delete y.dp})}
 else if(k==='fw')mutRep((R,M)=>{M.fw=M.fw||{};if(v)M.fw[id]={w:v,lk:1};else M.fw[id]={w:''}});
 else if(/^fw(k|m|no|x|one|lv)$/.test(k)){const c=Object.assign({},fwC(allPeople().find(p=>p.id===id)||{id}));if(k==='fwk')c.k=v;else if(k==='fwm')c.min=+v||0;else if(k==='fwx')c.max=+v||0;else if(k==='fwone'||k==='fwlv'){if(v)c[k.slice(2)]=1;else delete c[k.slice(2)]}else{const L=repKeys(v),b=L.filter(x=>x.startsWith('n:'));if(b.length)toast('名冊找不到：'+b.map(repKN).join('、'));c.no=L.filter(x=>!x.startsWith('n:'))}mutRep(R=>{R.fw=Object.assign({},R.fw,{[id]:c})})}
 else if(k==='st')mutRep((R,M)=>{M.st=M.st||{};if(v)M.st[id]=v;else delete M.st[id]});
 else if(k==='share')mutRep(R=>{R.share=R.share||{};R.share[id]=v===''?'':Math.max(0,+v||0)});
 else if(k==='win'||k==='backMax')mutRep(R=>{R[k]=+v});
 else if(k==='ty')mutRep(R=>{R.types=R.types||{};const o=R.types[id]=R.types[id]||{};o[f]=el.type==='checkbox'?v:f==='nth'||v===''?v:+v;if(f==='dow'&&!o.nth&&v!==''&&!RP.TYPES.find(t=>t.id===id).nth)o.nth='1'});
 else if(k==='pgy'){const L=[...new Set(v.split(/[、,，\/\s]+/).map(s=>s.replace(/^PGY\d?/i,'').slice(0,12)).filter(Boolean))];mutRep((R,M)=>{M.pgy=L.slice()})}});
}
