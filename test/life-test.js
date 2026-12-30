// 攝護腺癌餘命計算（life.html）：生命表數值、健康狀況調整、10 年判斷、科務入口常用連結
const fs=require('fs'),path=require('path'),assert=require('assert');
const R=path.join(__dirname,'..'),html=fs.readFileSync(path.join(R,'life.html'),'utf8');
const js=html.match(/<script>([\s\S]*?)<\/script>/)[1].split('const $=')[0];
const {LT,lifeExp,maxAge}=new Function(js+';return{LT,lifeExp,maxAge}')();
assert.strictEqual(LT.m.length,86,'男性 0–84 歲＋85 歲以上');assert.strictEqual(LT.f.length,86);
for(const t of [LT.m,LT.f])for(let i=1;i<t.length;i++)assert(t[i]<t[i-1],'餘命應隨年齡遞減 '+i);
// 114 年生命表抽查
assert.strictEqual(LT.m[0],77.93);assert.strictEqual(LT.m[65],18.77);assert.strictEqual(LT.m[78],10.15);assert.strictEqual(LT.m[85],6.02);assert.strictEqual(LT.f[0],84.75);
let r=lifeExp(70,'m','avg');assert.strictEqual(r.le,15.2);assert(r.over10);
r=lifeExp(70,'m','poor');assert.strictEqual(r.le,7.6);assert(!r.over10);
r=lifeExp(80,'m','good');assert.strictEqual(r.le,13.4);assert(r.over10);
r=lifeExp(79,'m','avg');assert(!r.over10,'79 歲男性 9.55 年');
r=lifeExp(95,'m','avg');assert.strictEqual(r.base,6.02);assert(r.old);
assert.strictEqual(lifeExp(72.9,'m','avg').base,LT.m[72],'小數年齡取整數');
assert.strictEqual(lifeExp('', 'm','avg'),null);assert.strictEqual(lifeExp(-1,'m','avg'),null);
assert.strictEqual(maxAge('m','avg'),78);assert.strictEqual(maxAge('m','poor'),63);assert.strictEqual(maxAge('m','good'),83);
assert(!/fetch\(|localStorage|XMLHttpRequest/.test(html),'純計算，不連網、不存資料');
assert(/u:'life\.html'/.test(fs.readFileSync(path.join(R,'hub.html'),'utf8')),'科務入口常用連結要有 life.html');
console.log('✓ life-test 通過');
