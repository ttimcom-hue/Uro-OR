// 網站快速切換（site.js 的 NAV：點標題列的網站名稱跳出所有網站）測試：清單和科務入口的 TOOLS 一致、手機與電腦打開／關閉、外院版本不顯示。
// 執行：node test/site-nav-test.js（沒有 playwright 只跑清單比對）
const assert=require('assert'),fs=require('fs'),path=require('path'),R=f=>fs.readFileSync(path.join(__dirname,'..',f),'utf8');
const site=R('site.js'),hub=R('hub.html');
const NAV=eval(site.match(/const NAV=(\[\[.*?\]\]);/)[1]),urls=NAV.map(x=>x[0]);
const tools=[...hub.slice(hub.indexOf('const TOOLS=['),hub.indexOf('const SOON=')).matchAll(/u:'([^'#][^']*)'/g)].map(m=>m[1]).filter(u=>!/^https?:/.test(u));
assert(tools.length>=10,'讀得到科務入口的 TOOLS：'+tools);
tools.forEach(u=>assert(urls.includes(u),'科務入口的「'+u+'」也要加進 site.js 的 NAV（網站快速切換）'));
assert(urls.includes('hub.html'),'清單有科務入口');
console.log('✓ 快速切換清單和科務入口的網站一致（'+NAV.length+' 個）');
let chromium;try{({chromium}=require('playwright'))}catch(e){console.log('沒有 playwright，略過瀏覽器測試');process.exit(0)}
const page=(extra='')=>`<!DOCTYPE html><meta charset="utf-8"><body><header><div class="hrow"><div><h1>泌尿科 住院醫師排班</h1><div class="hub row"><a href="hub.html#people">人員名冊</a></div></div><div><a class="hbtn" data-share href="#">🔗 分享</a></div></div></header><main id="app">內容</main><script>${extra}</script><script src="site.js"></script>`;
(async()=>{const b=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{});const errs=[];
 const open=async(vp,file,qs='',extra='')=>{const p=await b.newPage({viewport:vp});p.on('pageerror',e=>errs.push(e.message));
  await p.route(/^https?:/,r=>{const u=new URL(r.request().url());if(u.host!=='x.test')return r.abort();
   if(u.pathname==='/site.js')return r.fulfill({contentType:'text/javascript',body:site});if(/\.html$/.test(u.pathname))return r.fulfill({contentType:'text/html; charset=utf-8',body:page(extra)});return r.fulfill({status:404,body:''})});
  await p.goto('https://x.test/'+file+qs);await p.waitForTimeout(150);return p};
 // 電腦
 let p=await open({width:1200,height:800},'roster.html');
 assert(await p.evaluate(()=>document.documentElement.classList.contains('hasnav')),'有 ▾');
 assert.strictEqual(await p.getAttribute('header h1','role'),'button');
 await p.click('header h1');assert.strictEqual(await p.locator('#navMenu .nvg a').count(),NAV.length,'列出全部網站');
 assert.deepStrictEqual((await p.locator('#navMenu .nvo a').allInnerTexts()).map(t=>t.replace(/\s/g,'')),['👥人員名冊','🔖常用連結','💬意見回饋','🔗分享這一頁','📲加到主畫面'],'其他：名冊、連結、回饋、分享、加到主畫面');
 assert(!await p.locator('header [data-share]').isVisible(),'標題列的分享收進選單');
 assert.strictEqual((await p.locator('#navMenu a[aria-current]').innerText()).replace(/\s/g,''),'🧮住院醫師排班','標出現在這個網站');
 const box=await p.locator('#navMenu').boundingBox(),hb=await p.locator('header h1').boundingBox();assert(box.y>=hb.y+hb.height-1,'選單在標題下面');
 await p.click('main');assert.strictEqual(await p.locator('#navMenu').count(),0,'點別的地方就關');
 await p.focus('header h1');await p.keyboard.press('Enter');assert.strictEqual(await p.locator('#navMenu').count(),1,'鍵盤 Enter 打開');
 await p.keyboard.press('ArrowDown');await p.keyboard.press('Escape');assert.strictEqual(await p.locator('#navMenu').count(),0,'Esc 關閉');
 assert.strictEqual(await p.getAttribute('header h1 .navHome','href'),'hub.html','標題旁有 🏠 首頁');assert(/首頁/.test(await p.innerText('header h1 .navHome')),'電腦版寫「首頁」');
 await p.click('header h1 .navHome');await p.waitForURL(/hub\.html/);assert.strictEqual(await p.locator('#navMenu').count(),0,'點首頁直接回去，不開選單');
 assert.strictEqual(await p.locator('header h1 .navHome').count(),0,'科務入口本身不放首頁按鈕');ok('🏠 首頁按鈕：一點回科務入口，科務入口本身沒有');
 p=await open({width:1200,height:800},'roster.html');
 await p.click('header h1');await p.click('#navMenu [data-share]');await p.waitForTimeout(50);assert.strictEqual(await p.locator('#navMenu').count(),0,'按了分享選單就收起來');
 await p.click('header h1');await p.click('#navMenu a[href="calendar.html"]');await p.waitForURL(/calendar\.html/);ok('電腦：點標題打開、標出目前網站、點別處或 Esc 關閉、點了直接換網站');
 // 手機
 p=await open({width:390,height:800},'surg.html','?exam=atls');await p.tap?.('header h1').catch(()=>{});
 if(!await p.locator('#navMenu').count())await p.click('header h1');
 assert.strictEqual((await p.locator('#navMenu a[aria-current]').innerText()).replace(/\s/g,''),'🚑ATLS讀書','同一頁不同考試分得出來');
 const mb=await p.locator('#navMenu').boundingBox();assert(mb.x>=7&&mb.x+mb.width<=383,'手機選單不超出畫面');ok('手機：選單整排在畫面內、ATLS 與外專分開');
 // 不顯示
 for(const [f,q,x,why] of [['meeting.html','?site=abc','','外院版本（?site=）'],['portal.html','','','各院科務入口'],['study.html','','window.SITE={noNav:()=>true}','外院帳號']]){
  p=await open({width:1200,height:800},f,q,x);assert(!await p.evaluate(()=>document.documentElement.classList.contains('hasnav')),why+'不顯示 ▾');
  assert(await p.locator('header [data-share]').isVisible(),why+'標題列的分享照舊');
  assert.strictEqual(await p.locator('header h1 .navHome').count(),0,why+'沒有首頁按鈕');
  await p.click('header h1');assert.strictEqual(await p.locator('#navMenu').count(),0,why+'點標題不會跳出選單')}
 ok('外院版本、各院入口、外院帳號不顯示科內網站清單');
 // Google 網址版（院內電腦）：iframe 在 googleusercontent.com，OR_HOST='gas'
 p=await open({width:1280,height:800},'roster.html','','window.OR_HOST="gas";window.OR_PAGE="roster";window.OR_EXEC="https://script.google.com/macros/s/x/exec"');
 assert(await p.evaluate(()=>document.documentElement.classList.contains('hasnav')),'Google 網址版也顯示');
 assert(/所有網站/.test(await p.evaluate(()=>getComputedStyle(document.querySelector('header h1'),'::after').content)),'電腦版標題旁有「所有網站」按鈕');
 await p.click('header h1');assert.strictEqual((await p.locator('#navMenu a[aria-current]').innerText()).replace(/\s/g,''),'🧮住院醫師排班','Google 網址版也標出目前網站');
 assert.strictEqual(await p.getAttribute('#navMenu a:has-text("醫院共用工具站")','href'),'https://ttimcom-hue.github.io/Uro-OR/open.html','Google 網址版不認得的頁連到 GitHub Pages');
 assert.strictEqual(await p.getAttribute('header h1 .navHome','href'),'hub.html','Google 網址版也有首頁（gasPage_ 改成 Google 網址）');
 assert.strictEqual(await p.getAttribute('#navMenu a:has-text("交班")','href'),'handoff.html','站內頁用相對連結（gasPage_ 會改成 Google 網址）');
 ok('Google 網址版也能用，電腦版有「所有網站」按鈕');
 assert.deepStrictEqual(errs,[],'沒有錯誤：'+errs);await b.close();console.log('全部通過')})().catch(e=>{console.error('✗',e.message);process.exit(1)});
function ok(m){console.log('✓ '+m)}
