// 交班網站伺服器端（Code.gs 的 hoApi_）整合測試：用假的 DocumentApp／SpreadsheetApp 實際跑一遍。
// 只用假資料。執行：node test/handoff-server.js
const vm=require('vm'),fs=require('fs'),path=require('path'),assert=require('assert');
const ctx={console};vm.createContext(ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname,'..','Code.gs'),'utf8'),ctx);
/* ---- 假 Google 文件 ---- */
const mkCell=t=>{const c={t,getText(){return this.t},setText(v){this.t=v},
  getNumChildren(){return c.t.split('\n').length},
  getChild(i){const para={getType:()=>'P',asParagraph:()=>para,getText:()=>c.t.split('\n')[i],setText:v=>{const L=c.t.split('\n');L[i]=v;c.t=L.join('\n');return para},editAsText:()=>({setBackgroundColor(){}})};return para},
  appendParagraph(v){c.t+='\n'+v;return{editAsText:()=>({setBackgroundColor(){}})}}};return c};
const mkRow=cells=>({cells:cells.map(mkCell),getNumCells(){return this.cells.length},getCell(j){return this.cells[j]},appendTableCell(t){this.cells.push(mkCell(t));return this},copy(){return mkRow(this.cells.map(c=>c.t))}});
const mkTable=rows=>({rows:rows.map(mkRow),getNumRows(){return this.rows.length},getRow(i){return this.rows[i]},appendTableRow(r){const x=r||mkRow([]);this.rows.push(x);return x},insertTableRow(i){const x=mkRow([]);this.rows.splice(i,0,x);return x},removeRow(i){if(this.rows.length<=1)throw new Error('last row');this.rows.splice(i,1)}});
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
  setValues(a){a.forEach((row,i)=>{S.v[r-1+i]=S.v[r-1+i]||[];row.forEach((x,j)=>S.v[r-1+i][c-1+j]=x)})},setValue(x){this.setValues([[x]])},getValue(){return(S.v[r-1]||[])[c-1]}}},deleteRow(r){this.v.splice(r-1,1)},hideSheet(){}});
const trk=Array(17).fill('');Object.assign(trk,{0:'已排入',2:'10000002',4:'RaRP',5:'11/20',9:'PC GS4+3',10:'建議 RaRP',14:'術前停 Aspirin'});
const dv=Array(19).fill('');Object.assign(dv,{3:'10000002',8:'9.8',12:'PI-RADS 5',17:'有疝氣補片'});
const cancerSS={getSheetByName:n=>n==='個案追蹤'?mkSheet([['h'],trk]):n==='達文西術前'?mkSheet([['h'],dv]):null};
const sheets={};const active={getSheetByName:n=>sheets[n]||null,insertSheet:n=>(sheets[n]=mkSheet([]))};
const cache={};
Object.assign(ctx,{DocumentApp:{openById:()=>doc,ElementType:{PARAGRAPH:'P',LIST_ITEM:'L'}},
 SpreadsheetApp:{getActiveSpreadsheet:()=>active,openById:id=>id===vm.runInContext('CANCER_ID',ctx)?cancerSS:active},
 CacheService:{getScriptCache:()=>({get:k=>cache[k]||null,put:(k,v)=>{cache[k]=v},remove:k=>{delete cache[k]},removeAll:ks=>ks.forEach(k=>delete cache[k])})},
 LockService:{getScriptLock:()=>({waitLock(){},releaseLock(){}})}});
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
console.log('交班網站伺服器測試：全部通過');
