// 科務入口「🔄 立即更新 Apps Script」：Updater.gs 的 ghStatus_／ghWebUpdate_（假的 Google 服務，不連網）
const fs=require('fs'),vm=require('vm'),assert=require('assert');
const SHA_OLD='a'.repeat(40),SHA_NEW='b'.repeat(40);
function make(o){
  const props={ghSha:SHA_OLD,ghLastUpdate:'舊紀錄'},removed=[];let locked=false,updates=0;
  const ctx={console:{log(){}},
    PropertiesService:{getScriptProperties:()=>({getProperty:k=>props[k]==null?null:props[k],setProperty:(k,v)=>{props[k]=String(v)}})},
    LockService:{getScriptLock:()=>({tryLock:()=>{if(o.busy)return false;locked=true;return true},releaseLock:()=>{locked=false}})},
    CacheService:{getScriptCache:()=>({removeAll:ks=>removed.push(...ks)})},
    UrlFetchApp:{fetch:(u)=>{if(/api\.github\.com/.test(u))return{getResponseCode:()=>o.apiFail?403:200,getContentText:()=>SHA_NEW};throw new Error('unexpected '+u)}},
    Utilities:{formatDate:()=>'2026/12/17 10:00'},
    GAS_PAGES:{hub:['hub.html','x'],board:['index.html','y']},
  };
  vm.createContext(ctx);vm.runInContext(fs.readFileSync(__dirname+'/../Updater.gs','utf8'),ctx);
  ctx.updateFromGitHub=(w)=>{assert.strictEqual(w,false,'網頁更新不能改權限');updates++;if(o.fail)throw new Error('API 壞了');ctx.ghLog_('已更新：Code.gs',SHA_NEW);return '已更新：Code.gs'};
  ctx.ghDocScript_=()=>'';
  return {ctx,props,removed,get updates(){return updates},get locked(){return locked}};
}
// 狀態：裝的是舊版、main 有新版
let t=make({});let st=t.ctx.ghStatus_();
assert.deepStrictEqual([st.sha,st.main,st.behind],['aaaaaaa','bbbbbbb',true]);
// 更新成功：清網頁快取、記錄誰按的、釋放鎖
let r=t.ctx.ghWebUpdate_('dr@x.org');
assert.ok(r.ok&&/已更新/.test(r.msg));assert.strictEqual(r.behind,false);assert.strictEqual(t.updates,1);
assert.ok(t.removed.includes('gh:hub.html:n')&&t.removed.includes('gh:auth.js:n')&&t.removed.includes('gh:site.js:n'));
assert.ok(/dr@x\.org/.test(t.props.ghWebBy));assert.strictEqual(t.locked,false);
// 1 分鐘內再按：不重跑
r=t.ctx.ghWebUpdate_('dr@x.org');assert.strictEqual(t.updates,1);assert.ok(/1 分鐘內/.test(r.msg));
// 別人正在更新
t=make({busy:true});r=t.ctx.ghWebUpdate_('a@x.org');assert.ok(r.busy);assert.strictEqual(t.updates,0);
// 更新失敗：回報錯誤、不丟例外、鎖有放開
t=make({fail:true});r=t.ctx.ghWebUpdate_('a@x.org');assert.ok(!r.ok&&/更新失敗/.test(r.msg));assert.strictEqual(t.locked,false);
// GitHub API 抓不到 sha：狀態不判斷是否落後
t=make({apiFail:true});st=t.ctx.ghStatus_();assert.strictEqual(st.main,'');assert.strictEqual(st.behind,false);
// Code.gs：更新要登入核可帳號
const code=fs.readFileSync(__dirname+'/../Code.gs','utf8');
assert.ok(/p\.action==='ghUpdate'\)\{const em=sessEmail_\(p\.sess\);if\(authOn\(\)&&!approved_\(em\)\)return deny\(\)/.test(code),'ghUpdate 要檢查登入');
console.log('立即更新 Apps Script 測試通過');
