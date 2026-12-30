// 交班網站伺服器端（Code.gs 的 hoApi_）整合測試：用假的 DocumentApp／SpreadsheetApp 實際跑一遍。
// 只用假資料。執行：node test/handoff-server.js
const vm=require('vm'),fs=require('fs'),path=require('path'),assert=require('assert');
const ctx={console};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','Code.gs'),'utf8'),ctx);
/* ---- 假 Google 文件（和真的一樣：寫入空白文字會報錯，清空要用 clear） ---- */
const noEmpty=v=>{if(v==='')throw new Error('Cannot insert an empty text element')};
const mkCell=t=>{const c={t,bg:[],getText(){return this.t},setText(v){noEmpty(v);this.t=v;this.bg=[]},clear(){c.t='';c.bg=[]},removeChild(p){p.removeFromParent()},
  getNumChildren(){return c.t.split('\n').length},
  getChildIndex(p){return p._i},
  getChild(i){const para={_i:i,getType:()=>'P',asParagraph:()=>para,getText:()=>c.t.split('\n')[i],clear(){const L=c.t.split('\n');L[i]='';c.t=L.join('\n');return para},setText:v=>{noEmpty(v);const L=c.t.split('\n');L[i]=v;c.t=L.join('\n');return para},
    editAsText:()=>({getText:()=>c.t.split('\n')[i],getFontFamily:()=>c.ff||null,getBackgroundColor:()=>c.bg[i]||null,setBackgroundColor(x,y,col){c.bg[i]=col},
      insertText(at,v){const L=c.t.split('\n');L[i]=L[i].slice(0,at)+v+L[i].slice(at);c.t=L.join('\n')},deleteText(a,b){const L=c.t.split('\n');L[i]=L[i].slice(0,a)+L[i].slice(b+1);c.t=L.join('\n')}}),
    removeFromParent(){const L=c.t.split('\n');L.splice(i,1);c.bg.splice(i,1);c.t=L.join('\n')}};return para},
  appendParagraph(v){c.t+='\n'+v;return c.getChild(c.t.split('\n').length-1)},
  editAsText(){return{getText:()=>c.t,setFontSize(n){c.fs=n},setFontFamily(f){c.ff=f}}}};return c};
const mkRow=cells=>({cells:cells.map(mkCell),getNumCells(){return this.cells.length},getCell(j){return this.cells[j]},appendTableCell(t){noEmpty(t);this.cells.push(mkCell(t==null?'':t));return this},copy(){return mkRow(this.cells.map(c=>c.t))}});
const mkTable=rows=>({rows:rows.map(mkRow),setBorderColor(x){this.bc=x},setBorderWidth(x){this.bw=x},getNumRows(){return this.rows.length},getRow(i){return this.rows[i]},appendTableRow(r){const x=r||mkRow([]);this.rows.push(x);return x},insertTableRow(i){const x=mkRow([]);this.rows.splice(i,0,x);return x},removeRow(i){if(this.rows.length<=1)throw new Error('last row');this.rows.splice(i,1)}});
const mkBody=(tables,paras)=>({tables,paras:paras||[],getTables(){return this.tables},getNumChildren(){return this.paras.length},getChild(i){const p=this.paras[i];return{getType:()=>'P',asText:()=>({getText:()=>p})}}});
const mkTab=(title,body,kids)=>({getTitle:()=>title,asDocumentTab:()=>({getBody:()=>body}),getChildTabs:()=>kids||[]});
const H=['# 黃','Past history','Present illness','Drain','Treatment','Exam, lab','Plan'];
const cur=mkTable([H,['101\n測試甲 70M\n10000001','HTN','9/1 PSA 8.1','','11/24 RaRP\n08:30','11/23 W6 H13 C0.9','Hold Plavix']]);
const up=mkTable([H,['12/2\n測試乙\n10000002','','','','','','']]);
const m11=mkTable([H,['102\n測試丙 80M\n10000009','CKD','UTI','F','10/1 TURP','','10/5 MBD']]);
const doc={tabs:[mkTab('目前住院中',mkBody([cur],['備註'])),mkTab('即將入院名單',mkBody([up],['10000002 測試乙 討論會備註'])),mkTab('已出院名單',mkBody([]),[mkTab('2026-11',mkBody([m11]))])],
 getTabs(){return this.tabs},saveAndClose(){}};
/* ---- 假試算表 ---- */
const mkSheet=vals=>({v:vals,getLastRow(){return this.v.length},getRange(r,c,nr,nc){const S=this;return{getValues:()=>S.v.slice(r-1,r-1+(nr||1)).map(x=>x.slice(c-1,c-1+(nc||1))),getDisplayValues(){return this.getValues().map(x=>x.map(String))},
  setValues(a){a.forEach((row,i)=>{S.v[r-1+i]=S.v[r-1+i]||[];row.forEach((x,j)=>S.v[r-1+i][c-1+j]=x)})},setValue(x){this.setValues([[x]])},clearContent(){for(let i=0;i<(nr||1);i++)if(S.v[r-1+i])for(let j=0;j<(nc||1);j++)S.v[r-1+i][c-1+j]='';S.v=S.v.filter((x,k)=>k<1||x.some(y=>y!==''))},getValue(){return(S.v[r-1]||[])[c-1]}}},deleteRow(r){this.v.splice(r-1,1)},hideSheet(){}});
const trk=Array(17).fill('');Object.assign(trk,{0:'已排入',2:'10000002',4:'RaRP',5:'11/20',9:'PC GS4+3',10:'建議 RaRP',14:'術前停 Aspirin'});
const dv=Array(19).fill('');Object.assign(dv,{3:'10000002',8:'9.8',12:'PI-RADS 5',17:'有疝氣補片'});
const cancerSS={getSheetByName:n=>n==='個案追蹤'?mkSheet([['h'],trk]):n==='達文西術前'?mkSheet([['h'],dv]):null};
const sheets={};const active={getSheetByName:n=>sheets[n]||null,insertSheet:n=>(sheets[n]=mkSheet([]))};
const cache={},props={},lk={docBusy:false};
Object.assign(ctx,{DocumentApp:{openById:()=>doc,ElementType:{PARAGRAPH:'P',LIST_ITEM:'L'}},
 SpreadsheetApp:{getActiveSpreadsheet:()=>active,openById:id=>id===vm.runInContext('CANCER_ID',ctx)?cancerSS:active},
 CacheService:{getScriptCache:()=>({get:k=>cache[k]||null,put:(k,v)=>{cache[k]=v},remove:k=>{delete cache[k]},removeAll:ks=>ks.forEach(k=>delete cache[k])})},
 // script lock 被自動更新（Updater）佔住時，交班寫入用 user lock（網頁以管理者身分執行，等於全站一把）不受影響；docBusy＝別人正在存交班單
 LockService:{getScriptLock:()=>({waitLock(){throw new Error('Lock timeout')},tryLock:()=>false,releaseLock(){}}),getUserLock:()=>({tryLock:()=>!lk.docBusy,releaseLock(){}})},
 PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]==null?null:props[k],setProperty:(k,v)=>{props[k]=v}})}});
vm.runInContext('canPHI_=()=>true;authOn=()=>false;dataGet_=()=>null;',ctx);
const api=b=>ctx.hoApi_(Object.assign({sess:'x'},b));
/* ---- 測試 ---- */
let r=api({op:'load'});assert.ok(r.doc,'load 有 doc：'+r.docErr);assert.strictEqual(r.doc.cur.length,1);assert.strictEqual(r.doc.up.length,1);
assert.strictEqual(JSON.stringify(r.doc.months),'["2026-11"]');assert.ok(r.doc.cancer['10000002'],'癌症資料用病歷號對到');assert.ok(Array.isArray(r.items));
r=api({op:'row',row:{tab:'up',op:'add',next:['11/30\n測試丁\n10000003','','','','','','']}});assert.strictEqual(r.doc.up[0].c[0].split('\n')[0],'11/30','即將入院依日期排序');
r=api({op:'row',row:{tab:'cur',op:'edit',orig:cur.rows[1].cells.map(c=>c.t),next:['101\n測試甲 70M\n10000001','HTN','9/1 PSA 8.1','','11/24 RaRP\n08:30','11/23 W6 H13 C0.9','Hold Plavix\n拔 Foley']}});assert.ok(cur.rows[1].cells[6].t.includes('拔 Foley'));
assert.throws(()=>api({op:'row',row:{tab:'cur',op:'edit',orig:['不存在'],next:[]}}),/conflict/);
r=api({op:'row',row:{tab:'up',op:'admit',orig:up.rows[2].cells.map(c=>c.t),bed:'6050'}});assert.strictEqual(r.doc.cur.length,2);assert.ok(r.doc.cur[1].c[0].startsWith('6050'));
r=api({op:'row',row:{tab:'cur',op:'dc',orig:cur.rows[1].cells.map(c=>c.t),meta:{dcd:'2026-11-30',note:'OPD 1 週'}}});assert.strictEqual(r.note,'moved:2026-11');assert.strictEqual(m11.rows.length,3);assert.ok(m11.rows[2].cells[6].t.includes('出院後：OPD 1 週'));
r=api({op:'row',row:{tab:'cur',op:'dc',orig:cur.rows[1].cells.map(c=>c.t),meta:{dcd:'2026-12-01'}}});assert.strictEqual(r.note,'site:2026-12','沒有月份分頁 → 網站出院紀錄');assert.ok(r.items.some(x=>x.kind==='dc'));
r=api({op:'put',item:{id:'vs1',kind:'vs',vs:'測試主治',pt:'測試戊',tag:'Critical'}});assert.ok(r.items.some(x=>x.id==='vs1'));
r=api({op:'put',item:{id:'vs1',kind:'dc',vs:'測試主治',pt:'測試戊',dcd:'2026-11-30'}});assert.strictEqual(r.items.filter(x=>x.id==='vs1').length,1);
r=api({op:'del',id:'vs1'});assert.ok(!r.items.some(x=>x.id==='vs1'));
r=api({op:'dcdoc',force:true});assert.strictEqual(r.rows[0].m,'2026-11');
r=api({op:'lookup',mrn:'10000009'});assert.strictEqual(r.prev.length,1);assert.strictEqual(r.cancer,null);
r=api({op:'lookup',mrn:'10000002'});assert.ok(r.cancer&&r.cancer.dv.psa==='9.8');
r=api({op:'row',row:{tab:'up',op:'del',orig:up.rows[1].cells.map(c=>c.t)}});assert.strictEqual(r.doc.up.length,0);
assert.strictEqual(ctx.hoParse([['1\n測\n10000001','','9/1 PSA 3','','11/24 RaRP\nTF2','','']],['2026-11-24'])[0].slot,2);
/* ---- A+ 建議（黃底）：寫入、網站讀到、接受、拒絕 ---- */
{api({op:'row',row:{tab:'cur',op:'add',next:['6001\n測試庚 60M\n10000007','HTN','# 測試','F','','12/1 Cr1.0','12/3 lab']}});
 const row=cur.rows[cur.rows.length-1],orig=row.cells.map(c=>c.t),next=orig.slice();next[3]=(next[3]?next[3]+'\n':'')+'F: 900->600(200)';next[6]=next[6]+'\n12/4 拔F\n12/5 MBD';
 let v=api({op:'row',row:{tab:'cur',op:'edit',orig,next,hl:true}});let rr=v.doc.cur.find(x=>x.c[0]===orig[0]);
 assert.strictEqual(rr.hl.length,3,'網站讀得到 3 行黃底');assert.deepStrictEqual(Array.from(rr.hl,x=>x.j),[3,6,6]);
 v=api({op:'sug',tab:'cur',orig:rr.c,items:[rr.hl[0]],ok:true});assert.strictEqual(v.sug.n,1);rr=v.doc.cur.find(x=>x.c[0]===orig[0]);
 assert.strictEqual(rr.hl.length,2,'接受後去黃底');assert.ok(rr.c[3].includes('F: 900->600(200)'),'接受的字留著');
 v=api({op:'sug',tab:'cur',orig:rr.c,items:rr.hl.slice().reverse(),ok:false});assert.strictEqual(v.sug.n,2);rr=v.doc.cur.find(x=>x.c[0]===orig[0]);
 assert.ok(!rr.hl,'都處理完');assert.ok(!/拔F|MBD/.test(rr.c[6]),'拒絕的行刪掉了');assert.strictEqual(rr.c[6],orig[6]);
 assert.throws(()=>api({op:'sug',tab:'cur',orig:['不存在'],items:[],ok:true}),/conflict/);
 v=api({op:'row',row:{tab:'cur',op:'edit',orig:rr.c,next:rr.c.map((x,j)=>j===5?x+'\n12/5 Cr1.0':x),hl:true}});rr=v.doc.cur.find(x=>x.c[0]===orig[0]);
 const stale=Object.assign({},rr.hl[0],{text:'被改過'});assert.strictEqual(api({op:'sug',tab:'cur',orig:rr.c,items:[stale],ok:true}).sug.skip,1,'文字對不上就略過');
 v=api({op:'row',row:{tab:'cur',op:'edit',orig:rr.c,next:rr.c.map((x,j)=>j===2?x+'\n直接寫入':x)}});rr=v.doc.cur.find(x=>x.c[0]===orig[0]);assert.strictEqual(rr.hl.length,1,'沒標 hl 的不算建議');}
/* ---- A+ 再整理一次（op aplus）：同一欄的舊黃底建議換成新的，不會疊上去 ---- */
{api({op:'row',row:{tab:'cur',op:'add',next:['6002\n測試辛 66F\n10000008','DM','# 測試','F','12/1 Cefazolin D1','12/1 Cr1.0','12/3 lab']}});
 const row=cur.rows[cur.rows.length-1],find=v=>v.doc.cur.find(x=>x.c[0]===row.cells[0].t);
 let v=api({op:'row',row:{tab:'cur',op:'edit',orig:row.cells.map(c=>c.t),next:row.cells.map((x,j)=>j===3?x.t+'\nF: 900->600(200)':j===6?x.t+'\n12/4 拔F\n12/5 MBD':x.t),hl:true}});
 let rr=find(v);assert.strictEqual(rr.hl.length,3,'第一輪 3 行黃底');
 const old6=rr.hl.filter(h=>h.j===6);
 v=api({op:'row',row:{tab:'cur',op:'aplus',orig:rr.c,drop:old6.concat([{j:6,i:0,text:'12/3 lab'}]),add:{6:['12/4 拔 Foley','12/6 MBD']},hl:true}});rr=find(v);
 assert.strictEqual(rr.c[6],'12/3 lab\n12/4 拔 Foley\n12/6 MBD','第二輪換掉同一欄的舊黃底，不疊上去；不是黃底的舊行不刪');
 assert.deepStrictEqual(Array.from(rr.hl,h=>h.text),['F: 900->600(200)','12/4 拔 Foley','12/6 MBD'],'沒寫到的欄位舊黃底留著');
 const stale=[{j:6,i:1,text:'被改過'}];
 v=api({op:'row',row:{tab:'cur',op:'aplus',orig:rr.c,drop:stale,add:{6:['12/7 出院']},hl:true}});rr=find(v);
 assert.ok(rr.c[6].includes('12/4 拔 Foley')&&rr.c[6].includes('12/7 出院'),'文字對不上的舊建議不刪');
 v=api({op:'row',row:{tab:'cur',op:'aplus',orig:rr.c,drop:rr.hl.filter(h=>h.j===4),add:{4:['Cefazolin D3']},hl:false}});rr=find(v);
 assert.strictEqual(rr.c[4],'12/1 Cefazolin D3','直接寫入：抗生素只更新天數');
 v=api({op:'row',row:{tab:'cur',op:'aplus',orig:rr.c,drop:rr.hl.filter(h=>h.j===3),add:{3:['F: 600->400(150)']},hl:true}});rr=find(v);
 assert.strictEqual(rr.c[3],'F\nF: 600->400(150)');assert.strictEqual(rr.hl.filter(h=>h.j===3).length,1,'Drain 只剩最新一行黃底');
 api({op:'row',row:{tab:'cur',op:'add',next:['6003\n測試壬 50M\n10000010','','','','','','']}});
 const r3=cur.rows[cur.rows.length-1];v=api({op:'row',row:{tab:'cur',op:'edit',orig:r3.cells.map(c=>c.t),next:r3.cells.map((x,j)=>j===2?'# 第一輪':x.t),hl:true}});
 let r3r=v.doc.cur.find(x=>x.c[0]===r3.cells[0].t);assert.strictEqual(r3r.hl.length,1);
 v=api({op:'row',row:{tab:'cur',op:'aplus',orig:r3r.c,drop:r3r.hl,add:{2:['# 第二輪']},hl:true}});r3r=v.doc.cur.find(x=>x.c[0]===r3.cells[0].t);
 assert.strictEqual(r3r.c[2],'# 第二輪','整格只有舊黃底：清空後填新的，不留空行');
 assert.throws(()=>api({op:'row',row:{tab:'cur',op:'aplus',orig:['不存在'],add:{}}}),/conflict/);}
/* ---- A+ 記憶：刪掉／拒絕過的內容（load mem、memput） ---- */
const hoMemOf=m=>JSON.parse(JSON.stringify(api({op:'load',mem:true}).mem[m]||null));
{let v=api({op:'load'});assert.strictEqual(v.mem,undefined,'沒要就不回');
 v=api({op:'load',mem:true});{const g=JSON.parse(JSON.stringify(v.mem));assert.deepStrictEqual(Object.keys(g).sort(),['10000002','10000003'],'讀交班單時記下即將入院名單上的病人');assert.ok(g['10000002'].up>0&&!g['10000002'].snap[1])}
 const up1=v.mem['10000002'].up;api({op:'load',force:true,mem:true});assert.strictEqual(hoMemOf('10000002').up,up1,'已經記過就不重寫');
 api({op:'memput',mem:{'10000002':{snap:{1:['x']},gone:[]}}});assert.strictEqual(hoMemOf('10000002').up,up1,'外掛存的舊資料沒有 up 也不會蓋掉');assert.deepStrictEqual(hoMemOf('10000002').snap,{1:['x']});
 const m1={snap:{5:['12/17 CXR: no active lesion']},gone:[{j:5,t:'12/16 KUB: no stone',at:Date.now()}]};
 assert.strictEqual(api({op:'memput',mem:{'00001234':m1,'abc':m1,'99999999':{snap:{},gone:[]}}}).n,2,'病歷號不對的略過');
 v=api({op:'load',mem:true});assert.deepStrictEqual(JSON.parse(JSON.stringify(v.mem['00001234'])),m1,'病歷號開頭的 0 留著');
 api({op:'memput',mem:{'00001234':{snap:{},gone:[]}}});v=api({op:'load',mem:true});assert.strictEqual(v.mem['00001234'].gone.length,0,'同一位覆蓋，不會多一列');
 assert.strictEqual(sheets['A+記憶'].v.length,5);
 sheets['A+記憶'].v.find(x=>/99999999/.test(x[0]))[2]=new Date(Date.now()-31*864e5);api({op:'memput',mem:{'00001234':m1}});
 assert.ok(!api({op:'load',mem:true}).mem['99999999'],'30 天沒更新的刪掉');
 api({op:'memput',mem:{'00001234':Object.assign({ok:123,up:4,full:5,x:6},m1)}});{const g=api({op:'load',mem:true}).mem['00001234'];assert.deepStrictEqual([g.ok,g.up,g.full,g.x],[123,4,5,undefined],'讀成功過、預住院過、寫過完整交班的時間留著')}
 assert.throws(()=>api({op:'memput',mem:null}),/bad mem/);}
/* ---- 手機遙控 A+ 交班小幫手 ---- */
{let v=api({op:'load'});assert.deepStrictEqual(JSON.parse(JSON.stringify(v.agent)),{},'還沒連線過');
 v=api({op:'apoll',ver:'0.2.4'});assert.strictEqual(v.cmd,null,'沒有指令');v=api({op:'load'});assert.ok(v.agent.seen>0&&v.agent.ver==='0.2.4','網站看得到最後連線');
 v=api({op:'arun'});const id=v.agent.cmd.id;assert.ok(id>0);
 assert.strictEqual(api({op:'arun'}).agent.cmd.id,id,'還沒接到前重按不會重送');
 assert.strictEqual(api({op:'apoll'}).cmd.id,id,'外掛拿到指令');
 api({op:'astat',id,st:'run',msg:'整理中：3 位'});assert.strictEqual(api({op:'apoll'}).cmd,null,'開始跑之後不再發');
 assert.strictEqual(api({op:'arun'}).agent.cmd.id,id,'跑的時候重按不會重送');
 api({op:'astat',id,st:'done',msg:'黃底寫進交班單 2 位'});v=api({op:'load'});assert.strictEqual(v.agent.st.st,'done');assert.strictEqual(v.agent.st.msg,'黃底寫進交班單 2 位');
 const id2=api({op:'arun'}).agent.cmd.id;assert.ok(id2>=id,'跑完可以再叫一次');
 assert.throws(()=>api({op:'astat',id:id2,st:'<x>'}),/bad st/);
 assert.ok(JSON.stringify(props).length<1000&&!/10000/.test(JSON.stringify(props)),'只存指令與狀態，沒有病歷號');}
/* ---- 格式一致：寫到的那一列字 12、字型跟表格多數一樣；表格線黑色 1 pt；空格子不動 ---- */
{cur.rows.slice(1).forEach(r=>r.cells.forEach(c=>{if(c.t)c.ff='Arial'}));
 api({op:'row',row:{tab:'cur',op:'add',next:['6009\n測試格式 55M\n10000011','','# 格式','','','','12/9 lab']}});
 const row=cur.rows[cur.rows.length-1];
 assert.strictEqual(cur.bc,'#000000','表格線黑色');assert.strictEqual(cur.bw,1,'表格線寬 1');
 assert.strictEqual(row.cells[0].fs,12,'字型大小 12');assert.strictEqual(row.cells[0].ff,'Arial','字型跟表格其他列一樣');
 assert.strictEqual(row.cells[1].fs,undefined,'空格子不動');
 row.cells[6].fs=20;api({op:'row',row:{tab:'cur',op:'aplus',orig:row.cells.map(c=>c.t),drop:[],add:{6:['12/10 MBD']},hl:true}});
 assert.strictEqual(row.cells[6].fs,12,'A+ 寫入後也統一成 12');}
/* ---- 鎖：自動更新佔住 script lock 時照樣能存；交班單本身忙碌時回 busy、什麼都沒寫 ---- */
{const n=cur.rows.length;lk.docBusy=true;
 assert.throws(()=>api({op:'row',row:{tab:'cur',op:'add',next:['6010\n測試鎖\n10000012','','','','','','']}}),/^Error: busy$/);
 assert.strictEqual(cur.rows.length,n,'busy 時沒有寫入');lk.docBusy=false;
 api({op:'row',row:{tab:'cur',op:'add',next:['6010\n測試鎖\n10000012','','','','','','']}});assert.strictEqual(cur.rows.length,n+1,'鎖空出來就存得進去');}
{const h=fs.readFileSync(path.join(__dirname,'..','handoff.html'),'utf8');assert.ok(/lock timeout/i.test(h)&&/busy/.test(h)&&/api\(op,extra,\(_n\|\|0\)\+1\)/.test(h),'網頁遇到 busy 會自動再送');}
console.log('交班網站伺服器測試：全部通過');
