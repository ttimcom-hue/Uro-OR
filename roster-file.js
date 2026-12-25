/* ===== 排班上傳檔案（roster.html 用；說明在 docs/排班.md「上傳」） =====
   外科部 ICU 缺、年度 run 表：Excel／CSV 在瀏覽器裡直接讀；照片、PDF 交給 Apps Script 的 AI（action=rosterDoc）轉成文字。
   RF＝純函式（node test/roster-file-test.js）。只讀日期、單位、住院醫師姓名，不放病人資料。 */
const RF=(()=>{
const xml=s=>String(s||'').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&apos;/g,"'").replace(/&#(\d+);/g,(m,n)=>String.fromCodePoint(+n)).replace(/&#x([0-9a-f]+);/gi,(m,n)=>String.fromCodePoint(parseInt(n,16))).replace(/&amp;/g,'&');
async function unzip(ab){const u=new Uint8Array(ab),v=new DataView(u.buffer,u.byteOffset,u.byteLength),out={};let e=u.length-22;while(e>=0&&v.getUint32(e,true)!==0x06054b50)e--;if(e<0)throw new Error('不是 xlsx 檔');
 let p=v.getUint32(e+16,true);for(let i=v.getUint16(e+10,true);i>0;i--){const m=v.getUint16(p+10,true),cs=v.getUint32(p+20,true),nl=v.getUint16(p+28,true),xl=v.getUint16(p+30,true),cl=v.getUint16(p+32,true),lo=v.getUint32(p+42,true),name=new TextDecoder().decode(u.subarray(p+46,p+46+nl));
  if(/\.(xml|rels)$/.test(name)){const st=lo+30+v.getUint16(lo+26,true)+v.getUint16(lo+28,true),d=u.subarray(st,st+cs);out[name]=m===0?new TextDecoder().decode(d):await new Response(new Blob([d]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()}
  p+=46+nl+xl+cl}return out}
const colN=r=>{let n=0;for(const c of r.match(/^[A-Z]+/)[0])n=n*26+c.charCodeAt(0)-64;return n-1};
/* xlsx → [{name,rows:[[文字]]}]；合併儲存格每格都填同一個值；沒有標註解的樣式不管 */
async function xlsx(ab){const Z=await unzip(ab),ss=(Z['xl/sharedStrings.xml']||'').match(/<si>[\s\S]*?<\/si>|<si\/>/g)||[],S=ss.map(x=>(x.replace(/<rPh[\s\S]*?<\/rPh>/g,'').match(/<t[^>]*>[\s\S]*?<\/t>/g)||[]).map(t=>xml(t.replace(/<[^>]+>/g,''))).join(''));
 const rel={};(Z['xl/_rels/workbook.xml.rels']||'').replace(/<Relationship\b[^>]*>/g,t=>{const a=(t.match(/Id="([^"]+)"/)||[])[1],b=(t.match(/Target="([^"]+)"/)||[])[1];rel[a]=b;return t});
 const L=[];(Z['xl/workbook.xml']||'').replace(/<sheet\b[^>]*>/g,t=>{L.push({name:xml((t.match(/name="([^"]*)"/)||[])[1]),f:rel[(t.match(/r:id="([^"]+)"/)||[])[1]]});return t});
 return L.map(s=>{const f=String(s.f||''),x=Z[f[0]==='/'?f.slice(1):'xl/'+f]||'',rows=[];
  x.replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g,(m,a,b)=>{const r=(a.match(/\br="([A-Z]+\d+)"/)||[])[1];if(!r||!b)return m;const t=(a.match(/\bt="(\w+)"/)||[])[1],v=(b.match(/<v>([\s\S]*?)<\/v>/)||[])[1],i=+r.match(/\d+/)[0]-1;
   (rows[i]=rows[i]||[])[colN(r)]=t==='s'?S[+v]||'':t==='inlineStr'?xml((b.match(/<t[^>]*>[\s\S]*?<\/t>/g)||[]).join('').replace(/<[^>]+>/g,'')):xml(v||'');return m});
  x.replace(/<mergeCell\b[^>]*ref="([A-Z]+\d+):([A-Z]+\d+)"/g,(m,a,b)=>{const r0=+a.match(/\d+/)[0]-1,r1=Math.min(+b.match(/\d+/)[0]-1,r0+400),c0=colN(a),c1=Math.min(colN(b),c0+60),v=(rows[r0]||[])[c0];if(v)for(let i=r0;i<=r1;i++)for(let j=c0;j<=c1;j++)(rows[i]=rows[i]||[])[j]=v;return m});
  return{name:s.name,rows:Array.from(rows,r=>Array.from(r||[],c=>c==null?'':String(c)))}})}
const tsv=t=>String(t||'').replace(/\r/g,'').split('\n').map(l=>l.includes('\t')?l.split('\t'):l.split(','));
const norm=s=>String(s==null?'':s).normalize('NFKC').trim();
/* Excel 日期序號 → 年/月/日 */
const cell=s=>{s=norm(s);if(/^\d{5}(\.\d+)?$/.test(s)&&+s>43000&&+s<55000){const d=new Date(Date.UTC(1899,11,30)+Math.floor(+s)*864e5);return d.getUTCFullYear()+'/'+(d.getUTCMonth()+1)+'/'+d.getUTCDate()}return s};
const pad=n=>String(n).padStart(2,'0'),EN=['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
const roc=y=>y<200?y+1911:y;
/* 一格日期 → 這個月的幾號；別的月份回 0；不是日期回 null */
function dayOf(s,ym){s=cell(s).replace(/[（(].*$|星期.*$|週.*$/,'').trim();let m;if((m=s.match(/^(\d{2,4})\s*[\/.\-年]\s*(\d{1,2})\s*[\/.\-月]\s*(\d{1,2})\s*日?/)))return roc(+m[1])+'-'+pad(+m[2])===ym?+m[3]:0;
 if((m=s.match(/^(\d{1,2})\s*[\/.\-月]\s*(\d{1,2})\s*日?$/)))return +m[1]===+ym.slice(5)?+m[2]:0;if((m=s.match(/^(\d{1,2})\s*日?$/))&&+m[1]>=1&&+m[1]<=31)return +m[1];return null}
const OWN=/泌尿|\bGU\b|\bURO/i;
/* 外科部 ICU 缺（表格）→ {days:{日:[單位]},how}。兩種表：①一欄日期、每個單位一欄（格子寫泌尿／GU 或打勾、缺）②每列寫日期、單位、科別 */
function gaps(rows,units,ym,parseText,n){const R=rows.map(r=>r.map(cell)),key=s=>norm(s).replace(/\s/g,'').toLowerCase(),U=units.map(key),days={},add=(d,u)=>{if(d>=1&&d<=n){const a=days[d]=days[d]||[];if(!a.includes(u))a.push(u)}};
 const hi=R.findIndex(r=>r.filter(c=>U.includes(key(c))).length>=1&&!r.some(c=>dayOf(c,ym)));
 if(hi>=0){const cols=R[hi].map((c,j)=>[j,U.indexOf(key(c))]).filter(x=>x[1]>=0),B=[];R.slice(hi+1).forEach(r=>{const j=r.findIndex((c,j)=>!cols.some(x=>x[0]===j)&&dayOf(c,ym)!=null),d=j<0?0:dayOf(r[j],ym);if(d)cols.forEach(([c,u])=>{if(r[c])B.push([d,units[u],r[c]])})});
  const own=B.filter(x=>OWN.test(x[2])),mark=B.filter(x=>/^(v|✓|✔|○|●|◎|1|缺|需|\*)$/i.test(x[2]));(own.length?own:mark).forEach(x=>add(x[0],x[1]));if(Object.keys(days).length)return{days,how:own.length?'泌尿／GU 的格子':'有打勾或寫「缺」的格子'}}
 const own=R.filter(r=>OWN.test(r.join(' '))),use=own.length?own:R;
 const txt=use.map(r=>{let skip=false;const o=r.map(c=>{const d=/\D/.test(c)?dayOf(c,ym):null;if(d===0)skip=true;return d||c}).filter(c=>c!=='').join(' ').replace(/泌尿外?科?|GU|URO/gi,'');return skip?'':o}).join('\n'),g=parseText(txt,units,n);return{days:g.days,how:own.length?'泌尿／GU 的那幾列':'每列的日期和單位'}}
const gapText=(days,units)=>units.map(u=>[u,Object.keys(days).filter(d=>days[d].includes(u)).sort((a,b)=>a-b)]).filter(x=>x[1].length).map(x=>x[0]+'：'+x[1].join('、')).join('\n');
/* 月份：學年 ay＝8 月到隔年 7 月；沒寫年的月份落在這個學年 */
const ymOf=(m,ay)=>(m>=8?ay:ay+1)+'-'+pad(m);
function monTok(s,ay){s=cell(s).replace(/\s/g,'');let m;if((m=s.match(/^(\d{2,4})[\/.\-年](\d{1,2})(月|\/\d{1,2})?$/))&&+m[2]>=1&&+m[2]<=12&&+m[1]>=100)return roc(+m[1])+'-'+pad(+m[2]);
 if((m=s.match(/^(\d{1,2})(月份?)?$/))&&+m[1]>=1&&+m[1]<=12)return ymOf(+m[1],ay);const e=EN.indexOf(s.slice(0,3).toLowerCase());return e>=0&&/^[a-z]{3,9}\.?$/i.test(s)?ymOf(e+1,ay):null}
const IN=/泌尿|\bGU\b|\bURO|科內|回科|在科/i,MARK=/^(v|✓|✔|○|●|◎|1)$/i;
/* 年度 run 表 → {run:{id:{'YYYY-MM':1在科|0外run}},unknown:[對不到的名字]}。表格（一人一列或一人一欄）或一行一人「王小明：1-3、8月」 */
function run(rows,idOf,ay){const nm=s=>idOf(cell(s).replace(/[（(].*?[)）]|\bR\d\b|R\d$/gi,'').trim()),go=R=>{const o={},bad=[];const hi=R.findIndex(r=>new Set(r.map(c=>monTok(c,ay)).filter(Boolean)).size>=3);if(hi<0)return null;
   const cols=R[hi].map((c,j)=>[j,monTok(c,ay)]).filter(x=>x[1]),c0=cols[0][0];const body=R.slice(hi+1),any=body.some(r=>cols.some(([j])=>IN.test(r[j]||'')));
   body.forEach(r=>{const L=r.slice(0,Math.max(1,c0)).filter(Boolean),id=L.map(nm).find(Boolean),v=cols.map(([j,m])=>[m,cell(r[j])]);if(!v.some(x=>x[1]))return;if(!id){if(L.length)bad.push(L[L.length-1]);return}
    v.forEach(([m,x])=>{(o[id]=o[id]||{})[m]=(any?IN.test(x):MARK.test(x))?1:0})});return Object.keys(o).length?{run:o,unknown:bad}:null};
 const T=[];rows.forEach((r,i)=>r.forEach((c,j)=>{(T[j]=T[j]||[])[i]=c}));const g=go(rows)||go(Array.from(T,r=>Array.from(r||[],c=>c||'')));if(g)return g;
 const o={},bad=[];rows.map(r=>r.map(cell).filter(Boolean).join('、')).filter(Boolean).forEach(l=>{l=l.replace(/[（(]?R\d[)）]?/gi,' ');const m=l.match(/^([^\d:：、\s]+)[\s:：、]*(.*)$/);if(!m)return;const id=nm(m[1]);let s=m[2],L=[],y=0;if(!id){if(/\d/.test(s))bad.push(m[1]);return}
  s.replace(/(?:(20\d\d|1\d\d)\s*[\/.年]\s*)?(\d{1,2})\s*月?(?:\s*[-~～–至到]\s*(?:(?:20\d\d|1\d\d)\s*[\/.年]\s*)?(\d{1,2}))?/g,(x,Y,a,b)=>{a=+a;if(a<1||a>12||(b&&(+b<1||+b>12)))return x;let c=Y?roc(+Y)+'-'+pad(a):ymOf(a,ay);L.push(c);for(let k=0,q=a;b&&q!==+b&&k<12;k++){q=q%12+1;c=(+c.slice(0,4)+(q===1?1:0))+'-'+pad(q);L.push(c)}return x});
  if(!L.length)return;const e=o[id]=o[id]||{};for(let i=0;i<12;i++){const k=ymOf((7+i)%12+1,ay);if(e[k]==null)e[k]=0}L.forEach(k=>e[k]=1)});return{run:o,unknown:bad}}
/* LINE 週六調查「01/02: 甲 乙(年休)」→ [{m,d,names:[{n,why}]}]；不是「日期：」開頭的行略過，日期後面空白＝沒有人 */
function satOff(t){const out=[];String(t||'').split(/\r?\n/).forEach(l=>{const m=l.match(/^[\s・•*-]*(\d{1,2})\s*[\/.月]\s*(\d{1,2})\s*日?\s*(?:[（(][^）)]*[）)])?\s*[:：]\s*(.*)$/);if(!m||+m[1]<1||+m[1]>12)return;
 const names=m[3].replace(/\s+(?=[（(])/g,'').replace(/[（(]([^）)]*)[）)]/g,(x,w)=>'('+w.replace(/[\s、,，;；]+/g,'')+')').split(/[\s、,，;；]+/).map(w=>{const k=w.match(/^@?([^(]+)(?:\((.*)\))?$/);return k&&!/^(無|沒有|都可以?|-+)$/.test(k[1])?{n:k[1],why:(k[2]||'').slice(0,8)}:null}).filter(Boolean);out.push({m:+m[1],d:+m[2],names})});return out}
const names=(s,nm,bad)=>s.replace(/[（(][^）)]*[）)]/g,' ').replace(/(醫師|年休|特休|休假|名單|過年班?|春節|值班|住院|學年|抽籤|結果)/g,' ').replace(/\bR\d\b/gi,' ').split(/[\s、,，;；:：.／/|~～–-]+/).filter(w=>/[A-Za-z\u4e00-\u9fff]{2,}/.test(w)).map(w=>{const i=nm(w);if(!i)bad.push(w);return i}).filter(Boolean);
/* 過年班結果：「前段：甲、乙」「後段：丙」（可以同一行、也可以標題下一行一個名字），或「甲 前段」→ {g:{id:'a'|'b'}} */
function halves(t,nm){const g={},bad=[];let cur='';String(t||'').split(/\r?\n/).forEach(l=>{l=l.replace(/(20\d\d|1\d\d)\s*年?/g,' ').replace(/\d{1,2}\s*[\/.月]\s*\d{1,2}日?(?:\s*[-~～–至到]\s*(?:\d{1,2}\s*[\/.月]\s*)?\d{1,2}日?)?/g,' ').replace(/^[\s:：・•*-]*(?:(?:過年班?|春節|名單|值班|抽籤|結果)[\s:：]*)*/,'');
 const P=l.split(/(前段|後段|前半段?|後半段?)/),h=x=>/^前/.test(x)?'a':'b';if(P.length===1){if(cur)names(l,nm,bad).forEach(i=>g[i]=cur);return}
 if(P[0].trim()){for(let i=1;i<P.length;i+=2)names(P[i-1],nm,bad).forEach(x=>g[x]=h(P[i]));return}
 for(let i=1;i<P.length;i+=2){cur=h(P[i]);names(P[i+1]||'',nm,bad).forEach(x=>g[x]=cur)}});return{g,unknown:[...new Set(bad)]}}
/* 年休結果：「甲 3/1-3/14」（也收 3/1～14、2027/3/1-2027/3/14、日期在前）→ [{id,a,b}]。沒寫年份：兩個月以前的日期當成明年 */
function leaves(t,nm,today){const list=[],bad=[],iso=(y,m,d)=>{const s=y+'-'+pad(m)+'-'+pad(d);return +m>=1&&+m<=12&&+d>=1&&+d<=new Date(Date.UTC(+y,+m,0)).getUTCDate()?s:null},Y=+today.slice(0,4),old=new Date(Date.parse(today)-60*864e5).toISOString().slice(0,10);
 String(t||'').split(/\r?\n/).forEach(l=>{const R=[],rest=l.replace(/(20\d\d)-(\d{1,2})-(\d{1,2})/g,'$1/$2/$3').replace(/(?:(20\d\d|1\d\d)\s*[\/.年]\s*)?(\d{1,2})\s*[\/.月]\s*(\d{1,2})\s*日?(?:\s*[-~～–至到]\s*(?:(?:(20\d\d|1\d\d)\s*[\/.年]\s*)?(\d{1,2})\s*[\/.月]\s*)?(\d{1,2})\s*日?)?/g,(x,y,m,d,y2,m2,d2)=>{
  let yy=y?roc(+y):Y,a=iso(yy,m,d);if(a&&!y&&a<old)a=iso(++yy,m,d);if(!a)return ' ';let b=d2?iso(y2?roc(+y2):yy,m2||m,d2):a;if(b&&b<a&&!y2)b=iso(yy+1,m2||m,d2);if(b&&b>=a&&Date.parse(b)-Date.parse(a)<=92*864e5)R.push([a,b]);return ' '});
  if(!R.length)return;names(rest,nm,bad).forEach(id=>R.forEach(([a,b])=>list.push({id,a,b})))});return{list,unknown:[...new Set(bad)]}}
return{halves,leaves,satOff,xlsx,tsv,gaps,gapText,run,dayOf,monTok,ymOf}})();
if(typeof module!=='undefined')module.exports=RF;
