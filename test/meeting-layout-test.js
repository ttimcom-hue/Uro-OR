// 泌尿科科會網站（meeting.html）版面測試（Playwright，假資料、假後端）：重複會議合併、規劃併頁、收合狀態、舊網址、預報與事項去重。
// 執行：node test/meeting-layout-test.js（沒有 playwright 就略過）
let chromium;try{({chromium}=require('playwright'))}catch(e){console.log('沒有 playwright，略過');process.exit(0)}
const assert=require('assert'),fs=require('fs'),path=require('path');
const html=fs.readFileSync(path.join(__dirname,'..','meeting.html'),'utf8');
const DAY='2026-12-23',conf='TUA 半年會（第12屆半年會暨學術演講會）';
const store={
 'common/people':{people:[['甲一','R4'],['乙二','R3'],['丙三','R2']].map(([n,lv],i)=>({id:'p'+i,n,full:'測'+n,role:'R',lv,on:true}))},
 'meeting/drive':{ts:1,left:0,weeks:[{d:'2026-12-15',mn:'x',files:[],outline:['‹#›','刀房計價碼更動','論文進度報告 - 測甲一醫師'],notes:[{title:'刀房計價碼更動',lines:['1/1 起適用']},{title:'論文進度報告 - 測甲一醫師',lines:['‹#›','收案中']}],
   img:[{d:'2027-01-16',t:'16:50',title:'TUA 2027 半年會',place:'台北',kind:'醫學會'},{d:'2027-01-08',t:'07:00',title:'住院醫師臨床能力評核CCC',place:'554',kind:'科內會議'}],
   todos:[{title:'進行 TUA 2027 半年會口頭報告科內預報',who:'測甲一',due:'2026-12-29',note:''},{title:'繳交年度教學時數表',who:'測乙二',due:'2026-12-29',note:''}]}]},
 'meeting/cal':{ts:1,items:[
  {sk:'tua',src:'TUA 學會行事曆（AI 挑選）',kind:'醫學會',title:'2027 TUA 半年會',d:'2027-01-16'},
  {sk:'conf',ck:'tua_mid',src:'學會（內建）',kind:'醫學會',title:conf,d:'2027-01-16',place:'新光醫院'},
  {sk:'conf',ck:'eau',src:'學會（內建）',kind:'醫學會',title:'EAU27 年會',d:'2027-03-19',end:'2027-03-22'},
  {sk:'conf',ck:'eau',src:'學會（內建）',kind:'投稿截止',title:'EAU27 年會 late-breaking 投稿截止',d:'2027-01-23'},
  {sk:'conf',ck:'x',src:'學會（內建）',kind:'課程',title:'EAU 內視鏡課程',d:'2027-01-23'},
  {sk:'u:1',src:'文字：很長的貼上內容',kind:'科內會議',title:'CCC報告',d:'2027-01-08',who:'測乙二'},
  {sk:'u:1',src:'文字：很長的貼上內容',kind:'其他',title:'CCC資料繳交截止',d:'2027-01-05',who:'測乙二'}]},
 'roster/rep':{m:{'2026-12':{pub:1,out:[{d:'2026-12-29',t:'月底科內 MM',k:'mm',who:['p2']}]}}},
 'meeting/plan':{ts:1,items:[],events:[{id:'e1',title:'科內聚餐',date:'2027-01-16',ts:1}],
  todos:[{id:'t1',title:'TUA 半年會口頭報告預報（12/29 晨會）',who:'測甲一',due:'2026-12-29',st:'todo',d:'2026-12-15',ts:1}],
  subs:[['測甲一','接受－口頭'],['測乙二','接受－非討論式海報']].map(([who,st],i)=>({id:'s'+i,ck:'tua_mid',conf,who,title:'Fake title '+i,sup:'',st,ts:1}))}};
(async()=>{const b=await chromium.launch(process.env.CHROMIUM?{executablePath:process.env.CHROMIUM}:{});const p=await b.newPage({viewport:{width:390,height:800}});const errs=[];p.on('pageerror',e=>errs.push(e.message));
 await p.route(/^https?:/,async r=>{const q=r.request(),u=new URL(q.url());if(u.host==='x.test')return u.pathname==='/m.html'?r.fulfill({contentType:'text/html; charset=utf-8',body:html}):r.abort();if(u.host!=='script.google.com')return r.abort();
  const h={'access-control-allow-origin':'*'};if(q.method()==='POST'){const j=JSON.parse(q.postData());if(j.key)store[j.key]=j.value;return r.fulfill({headers:h,body:'{"ok":true,"value":true}'})}
  const ks=u.searchParams.get('keys');if(ks){const v={};ks.split(',').forEach(k=>v[k]=store[k]??null);return r.fulfill({headers:h,body:JSON.stringify({ok:true,value:v})})}
  r.fulfill({headers:h,body:JSON.stringify({ok:true,value:store[u.searchParams.get('key')]??null})})});
 await p.addInitScript(d=>{const O=Date,T=new O(d+'T10:00:00').getTime();globalThis.Date=class extends O{constructor(...a){super(...(a.length?a:[T]))}static now(){return T}}},DAY);
 const ok=m=>console.log('✓ '+m),txt=()=>p.locator('#app').innerText(),go=async h=>{await p.goto('https://x.test/m.html'+h);await p.reload();await p.waitForFunction(()=>!/讀取中/.test(document.querySelector('#app').innerText)&&document.querySelector('#app section'))};
 await go('#events');const ev=await p.locator('#events').evaluate(e=>[...e.querySelectorAll('.evb>b')].map(x=>x.textContent));
 assert.strictEqual(ev.filter(t=>/半年會/.test(t)).length,1,'三個來源的半年會併成一筆：'+ev);assert(ev.includes('科內聚餐'),'同一天手動登記的別場不會被蓋掉');
 assert(ev.includes('EAU 內視鏡課程')&&ev.some(t=>/late-breaking/.test(t)),'同一天的課程與截稿不會併在一起');assert.strictEqual(ev.filter(t=>/CCC/.test(t)).length,2,'CCC 評核一筆、繳交截止一筆：'+ev);
 const half=await p.locator('#events .evb',{hasText:'半年會'}).innerText();assert(/16:50/.test(half)&&/台北|新光/.test(half),'合併後時間地點都有：'+half);ok('同一個會議只列一次，時間地點補齊，不同的會議不會被併掉');
 let t=await txt();const pre=(await p.locator('li.todo').allInnerTexts()).filter(x=>/^預報/.test(x.trim()));
 assert.strictEqual(pre.length,1,'預報只建議一次：'+pre);assert(/半年會/.test(pre[0])&&/測甲一/.test(pre[0])&&!/測乙二/.test(pre[0]),'只有口頭要預報：'+pre);ok('預報：一個會議一次，截止日與 CCC 不排');
 await go('#next');assert.strictEqual(await p.locator('#tabs a[aria-current=page]').innerText(),'晨會規劃');assert(/建議安排/.test(await txt())&&/之後的晨會/.test(await txt()));
 await go('#stat');assert(/個人報告次數/.test(await txt()));await go('#log');t=await txt();assert(/歷次紀錄/.test(t)&&!/‹#›/.test(t),'頁碼符號不是議程');
 await go('#paper');assert(await p.locator('#paper').evaluate(e=>e.getBoundingClientRect().top<innerHeight),'捲到論文進度');t=await p.locator('#paper').innerText();assert(/收案中/.test(t)&&!/#/.test(t.replace(/\n/g,'')),'不顯示頁碼符號');ok('舊網址 #next、#stat、#paper 都到得了');
 await go('#home');t=await txt();assert(/刀房計價碼更動/.test(t),'計價碼更動算公告');ok('首頁列出計價碼這類公告');
 await go('#todo');t=await txt();assert(!/進行 TUA 2027/.test(t)&&/繳交年度教學時數表/.test(t),'同一件事不重複，不同的事還在：'+t.slice(0,400));ok('AI 抓到的事項和自己登記的是同一件就不重複列');
 await go('#plan');await p.click('[data-act=edit]');const wk=p.locator('details[data-det="w:2027-01-12"]');await wk.locator('summary').first().click();await wk.locator('[data-act=add]').click();await p.waitForFunction(()=>document.querySelector('details[data-det="w:2027-01-12"] input[data-f=title]'));
 assert(await wk.evaluate(e=>e.open),'加項目後那一週還是開著');assert.strictEqual(store['meeting/plan'].items[0].d,'2027-01-12');ok('點開一週加項目，存檔後維持展開');
 await p.locator('#events .ev',{hasText:'半年會'}).locator('[data-act=evhide]').click();await p.waitForFunction(()=>![...document.querySelectorAll('#events .evb>b')].some(x=>/半年會/.test(x.textContent)));ok('按「不顯示」，同一會議的其他來源也一起不顯示');
 await go('#plan');assert(/MM[^\n]*測丙三/.test(await txt()),'排班公告的 MM 報告人');ok('排班「🎤 報告」公告的 MM 報告人會帶進規劃');
 for(const h of['#home','#plan','#notice','#todo','#subs','#log','#stat']){await go(h);assert(await p.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),h+' 手機左右不會超出')}ok('手機每個分頁都不會左右捲');
 assert.deepStrictEqual(errs,[]);await b.close();console.log('全部通過')})().catch(e=>{console.error(e);process.exit(1)});
