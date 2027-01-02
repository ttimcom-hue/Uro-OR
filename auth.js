/* 泌尿科網站共用：Google 帳號登入、核可狀態、個人偏好（刀房調度板、科務入口、晨會都載入這個檔）
   - 伺服器（Code.gs）決定是否啟用登入：?action=authcfg → {on, client}。沒啟用時一切照舊。
   - 登入：Google Identity Services 按鈕 → ID token → POST action=login → 30 天登入憑證（存本機 or:auth，同網站各頁共用）。
     有在用就自動延長（action=me 回 x＝新到期時間），常用的人不用重登；登入時勾「共用電腦」＝存 sessionStorage、12 小時、關掉瀏覽器就登出。
   - 之後每個請求帶 sess（AUTH.q() 加在網址、AUTH.body() 加在 POST）。
   - 刀房調度板所有功能都不用登入。
   - 核可帳號（黃部長交班單的共用對象）才看得到交班單、癌症討論會與術前數值（AUTH.need()）。
   - 偏好 prefs（主題、我是誰、入口預設分頁、調度板預設模式…）存在伺服器 user/<email>，本機也留一份。
   使用：AUTH.init(syncUrl, token).then(...)；監聽 window 'auth:change'。 */
(function(){
const LSK='or:auth',CFGK='or:authcfg';
const lsGet=k=>{try{return JSON.parse(localStorage.getItem(k))}catch(e){return null}},lsSet=(k,v)=>{try{v==null?localStorage.removeItem(k):localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const ssGet=k=>{try{return JSON.parse(sessionStorage.getItem(k))}catch(e){return null}},ssSet=(k,v)=>{try{v==null?sessionStorage.removeItem(k):sessionStorage.setItem(k,JSON.stringify(v))}catch(e){}};
let url='',tok='',cfg=lsGet(CFGK),S=lsGet(LSK)||ssGet(LSK);if(S&&S.exp&&S.exp<Date.now())S=null;
// 存登入：共用電腦（S.tmp）只放這個分頁的 sessionStorage，關掉就沒了；一般放 localStorage（記住 30 天，有在用就延長）
const save=()=>{if(!S){lsSet(LSK,null);ssSet(LSK,null)}else if(S.tmp){lsSet(LSK,null);ssSet(LSK,S)}else{ssSet(LSK,null);lsSet(LSK,S)}};
const TMPK='or:authtmp',tmpBox=m=>{const b=m&&m.querySelector('#atmp');return !!(b&&b.checked)};
const qs=()=>(url.includes('?')?'&':'?');
const emit=()=>{applyTheme();window.dispatchEvent(new CustomEvent('auth:change'))};
async function api(action,extra){const r=await fetch(url,{method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},body:JSON.stringify(Object.assign({token:tok,action},extra||{}))});const j=await r.json();if(!j.ok)throw new Error(j.err||'fail');return j.value}
function applyTheme(){const t=(AUTH.prefs().theme)||'';document.documentElement.style.colorScheme=t==='light'?'light':t==='dark'?'dark':''}
let gisP=null;
const loadGIS=()=>gisP||(gisP=new Promise((ok,no)=>{const s=document.createElement('script');s.src='https://accounts.google.com/gsi/client';s.async=true;s.onload=ok;s.onerror=()=>{gisP=null;no(new Error('gis'))};document.head.appendChild(s)}));
const inApp=()=>/Line\/|FBAN|FBAV|Instagram|MicroMessenger/i.test(navigator.userAgent);
const extLink=()=>location.origin+location.pathname+'?openExternalBrowser=1'+location.hash;
// Apps Script 版網頁（OR_HOST==='gas'）在 googleusercontent.com 的 iframe 裡，彈出式 Google 登入會 origin_mismatch：
// 改成整頁跳到 Google 登入，Google 把 id_token POST 回 /exec（Code.gs 的 oauthReturn_），再帶一次性登入碼 ?lc= 回來（init 時換成正式登入）
const isGas=()=>window.OR_HOST==='gas'&&!!window.OR_EXEC;
function gasLoginUrl(){const n=Array.from(crypto.getRandomValues(new Uint8Array(12)),b=>b.toString(16).padStart(2,'0')).join('');
 const st=JSON.stringify({pg:window.OR_PAGE||'hub',h:location.hash.slice(1).slice(0,200),n});
 return 'https://accounts.google.com/o/oauth2/v2/auth?'+new URLSearchParams({client_id:cfg.client,response_type:'id_token',scope:'openid email profile',redirect_uri:window.OR_EXEC,response_mode:'form_post',nonce:n,state:st,prompt:'select_account'}).toString()}
function done(v,tmp){S={token:v.token,exp:v.exp,me:v.me};if(tmp)S.tmp=1;save();emit()}
function modal(){const old=document.querySelector('.authm');if(old)old.remove();
 const m=document.createElement('div');m.className='authm';m.style.cssText='position:fixed;inset:0;background:rgba(0,0,0,.45);display:flex;align-items:center;justify-content:center;z-index:10001;padding:12px';
 m.innerHTML=`<div style="background:var(--card,#fff);color:var(--ink,#0f262b);border-radius:16px;max-width:400px;width:100%;padding:18px 20px;font-size:15px;line-height:1.6;box-shadow:0 10px 40px rgba(0,0,0,.3)">
  <b style="font-size:18px">🔑 用 Google 帳號登入</b>
  <p style="margin:6px 0 12px;color:var(--mut,#587076);font-size:13.5px">${esc(window.AUTH_NOTE||'登入後：黃部長交班單有共用的帳號可以看交班單、癌症討論會；也會記住你的偏好設定。')}</p>
  ${isGas()?`<a id="gbtn" target="_top" href="${esc(gasLoginUrl())}" style="display:inline-block;background:#0b5563;color:#fff;border-radius:10px;padding:10px 18px;text-decoration:none;font-weight:bold">🔑 用 Google 帳號登入</a><p style="font-size:12.5px;color:var(--mut,#587076);margin:6px 0 0">會先跳到 Google 登入頁，登入後自動回到這一頁。</p>`:inApp()?`<p><b>你現在在 LINE 裡面</b>，Google 不允許在這裡登入，請先改用手機瀏覽器開啟。</p><a href="${esc(extLink())}" style="display:inline-block;background:#0b5563;color:#fff;border-radius:10px;padding:8px 14px;text-decoration:none">用瀏覽器開啟</a>`:`<div id="gbtn" style="min-height:44px">載入 Google 登入中…</div>`}
  <label style="display:flex;gap:6px;align-items:flex-start;margin-top:12px;font-size:13.5px;cursor:pointer"><input type="checkbox" id="atmp" style="margin-top:4px"><span>這是<b>共用電腦</b>（醫院公用電腦）：關掉瀏覽器就登出，最多 12 小時。<span style="color:var(--mut,#587076)">自己的手機、電腦不用勾，會一直記住登入。</span></span></label>
  <details style="margin-top:12px"><summary style="cursor:pointer;font-size:13.5px">在主畫面 App 裡跳不出 Google 登入？用登入碼</summary>
   <p style="font-size:13px;color:var(--mut,#587076);margin:6px 0">先在瀏覽器登入，到科務入口「👤 我的帳號」按「產生登入碼」，再把 8 碼輸入這裡（10 分鐘內有效）。</p>
   <div style="display:flex;gap:6px"><input id="acode" placeholder="例：AB12CD34" maxlength="9" autocomplete="one-time-code" style="flex:1;font:inherit;padding:6px 8px;border:1px solid var(--line,#ccc);border-radius:8px;text-transform:uppercase;background:var(--card,#fff);color:inherit"><button data-aclaim style="font:inherit;border:1px solid #0b5563;background:#0b5563;color:#fff;border-radius:8px;padding:6px 12px">登入</button></div></details>
  <p id="amsg" style="color:#c0392b;font-size:13.5px;margin:8px 0 0"></p>
  <button data-aclose style="font:inherit;margin-top:10px;border:1px solid var(--line,#ccc);background:transparent;color:inherit;border-radius:10px;padding:6px 14px">關閉</button></div>`;
 document.body.appendChild(m);const msg=t=>{const e=m.querySelector('#amsg');if(e)e.textContent=t};
 const fail=e=>msg(/token|aud/.test(e.message)?'Google 登入驗證失敗，請再試一次':/off/.test(e.message)?'登入功能尚未啟用':'登入失敗：'+e.message);
 m.addEventListener('click',async e=>{if(e.target===m||e.target.closest('[data-aclose]'))m.remove();
  if(e.target.closest('#gbtn')&&isGas())ssSet(TMPK,tmpBox(m)?1:null);   // 整頁跳去 Google 登入，回來時（同分頁）才知道有沒有勾共用電腦
  if(e.target.closest('[data-aclaim]')){msg('');try{const t=tmpBox(m);done(await api('claim',{code:m.querySelector('#acode').value,tmp:t?1:0}),t);m.remove()}catch(x){msg(/code/.test(x.message)?'登入碼錯誤或已過期':'登入失敗：'+x.message)}}});
 if(!inApp()&&!isGas())loadGIS().then(()=>{const g=window.google&&google.accounts&&google.accounts.id;if(!g)throw new Error('gis');
   g.initialize({client_id:cfg.client,callback:async r=>{msg('驗證中…');try{const t=tmpBox(m);done(await api('login',{id_token:r.credential,tmp:t?1:0}),t);m.remove()}catch(x){fail(x)}},ux_mode:'popup',itp_support:true});
   const b=m.querySelector('#gbtn');b.textContent='';g.renderButton(b,{theme:'filled_blue',size:'large',text:'signin_with',shape:'pill',locale:'zh-TW',width:280})})
  .catch(()=>{const b=m.querySelector('#gbtn');if(b)b.textContent='Google 登入載入失敗，請確認網路後再試'})}
const AUTH=window.AUTH={
 ready:null,
 init(u,t){url=u||'';tok=t||'';applyTheme();if(!url&&!cfg)cfg={on:false};
  try{const sp=new URLSearchParams(location.search),lc=sp.get('lc');if(lc&&url){sp.delete('lc');history.replaceState(null,'',location.pathname+(sp.toString()?'?'+sp:'')+location.hash);
   const t=!!ssGet(TMPK);ssSet(TMPK,null);api('claim',{code:lc,tmp:t?1:0}).then(v=>done(v,t),()=>{})}}catch(e){}
  this.ready=(async()=>{if(!url)return;const was=!!(cfg&&cfg.on);try{const r=await fetch(url+qs()+'action=authcfg&token='+encodeURIComponent(tok));const j=await r.json();if(j.ok&&j.value){cfg=j.value;lsSet(CFGK,cfg)}else if(!cfg)cfg={on:false}}catch(e){if(!cfg)cfg={on:false}}
   if(was!==!!cfg.on)emit();if(cfg.on&&S)this.refresh()})();
  return this.ready},
 on:()=>!!(cfg&&cfg.on),
 clientId:()=>(cfg&&cfg.client)||'',   // Google OAuth client ID（科務入口「📝 筆記」開 Google Picker 選使用者自己的雲端硬碟檔案時用）
 known:()=>!!cfg,
 signedIn:()=>!!(S&&S.token),
 me:()=>(S&&S.me)||null,
 /* 需要登入／核可才能看交班單等病人資料：啟用登入且（沒登入或不是核可帳號） */
 need:()=>!!(cfg&&cfg.on)&&!(S&&S.me&&S.me.ok),
 /* 能不能用排刀模式：沒啟用登入＝可以；有啟用＝刀表編輯者 */
 canEdit:()=>!(cfg&&cfg.on)||!!(S&&S.me&&S.me.edit),
 isAdmin:()=>!!(S&&S.me&&S.me.admin),
 q:()=>S&&S.token?'&sess='+encodeURIComponent(S.token):'',
 body:o=>(S&&S.token?Object.assign(o,{sess:S.token}):o),
 prefs:()=>(S&&S.me&&S.me.prefs)||lsGet('or:prefs')||{},
 name:()=>{const m=S&&S.me;return m?(m.name||m.email.split('@')[0]):''},
 login(){if(!cfg||!cfg.on){alert('登入功能尚未啟用');return}modal()},
 async logout(){if(!confirm('登出這個裝置？'))return;const t=S&&S.token;S=null;save();if(t)api('logout',{sess:t}).catch(()=>{});emit()},
 async refresh(){if(!S)return;try{const r=await fetch(url+qs()+'action=me&token='+encodeURIComponent(tok)+this.q());const j=await r.json();if(!j.ok)return;
   if(!j.value){S=null;save();emit();return}const v=j.value;if(v.x){S.exp=v.x;delete v.x}S.me=v;save();emit()}catch(e){}},
 async savePrefs(p,name){lsSet('or:prefs',Object.assign({},this.prefs(),p));if(!S){applyTheme();return}const v=await api('prefs',{sess:S.token,prefs:Object.assign({},this.prefs(),p),name});S.me=v;save();emit();return v},
 /* 跟著帳號的個人網址（院內 AI 網址）：每次從伺服器讀，不存在這台電腦；set 有給就存回去（值給空字串＝刪掉） */
 async mine(set){if(!S)throw new Error('auth');return(await api('mine',Object.assign({sess:S.token},set?{set}:{})))||{}},
 async code(){if(!S)throw new Error('auth');return api('code',{sess:S.token})},
 /* 管理員：讀／改刀表編輯者名單 */
 async editors(list){if(!S)throw new Error('auth');if(list)return api('editors',{sess:S.token,list});const r=await fetch(url+qs()+'action=editors&token='+encodeURIComponent(tok)+this.q());const j=await r.json();if(!j.ok)throw new Error(j.err||'fail');return j.value},
 /* 伺服器回 err:'auth'（登入過期或權限被取消）時呼叫：清掉登入並請使用者重新登入 */
 expired(){if(S){S=null;save()}emit();if(cfg&&cfg.on)modal()},
 /* 標題列的小按鈕：已登入顯示頭像＋名字（連到我的帳號），沒登入顯示「登入」 */
 badge(hubHref){if(!cfg||!cfg.on)return '';const m=this.me();const st='display:inline-flex;align-items:center;gap:6px;color:#fff;background:rgba(255,255,255,.14);border:1px solid rgba(255,255,255,.3);border-radius:99px;padding:2px 10px 2px 3px;font-size:13px;text-decoration:none;white-space:nowrap';
  if(!m)return `<a href="#" class="abadge" data-alogin style="${st};padding:3px 12px">🔑 登入</a>`;
  const pic=m.pic?`<img src="${esc(m.pic)}" alt="" width="22" height="22" referrerpolicy="no-referrer" style="border-radius:50%">`:'<span style="width:22px;text-align:center">👤</span>';
  return `<a href="${esc(hubHref||'hub.html#me')}" class="abadge" style="${st}" title="${esc(m.email)}">${pic}<span class="abn">${esc(this.name())}</span></a>`},
 /* 沒有深色標題列的簡單頁面（餘命計算、調查結果）：在頁面最上面右邊放一顆深色底的登入／頭像，登入狀態改變時自動更新 */
 corner(hubHref){let d=document.getElementById('acorner');if(!d){d=document.createElement('div');d.id='acorner';d.style.cssText='display:flex;justify-content:flex-end;max-width:900px;margin:0 auto 6px';document.body.insertBefore(d,document.body.firstChild);addEventListener('auth:change',()=>this.corner(hubHref))}
  const h=this.badge(hubHref);d.innerHTML=h?`<span style="background:#0b5563;border-radius:99px;display:inline-flex">${h}</span>`:''},
 /* 鎖住的內容：給頁面放在需要核可的區塊 */
 /* 鎖住的內容：給頁面放在需要核可的區塊。沒登入：說明兩個步驟＋登入按鈕；登入但沒權限：「📨 申請存取權」（寄信通知管理者） */
 lockCard(what){const m=this.me(),W=esc(what||'這裡有病人資料'),B='font:inherit;border:1px solid var(--line,#ccc);background:transparent;color:inherit;border-radius:10px;padding:8px 14px;margin-top:6px';
  const step=(n,t,on)=>`<li style="margin:4px 0;${on?'font-weight:700':'color:var(--mut,#587076)'}">${t}</li>`;
  const steps=`<ol style="text-align:left;display:inline-block;margin:6px 0 10px;padding-left:20px;font-size:14px">${step(1,'用 Google 帳號登入',!m)}${step(2,'沒有權限的話按「📨 申請存取權」，管理者會收到通知',!!m)}${step(3,'管理者把黃部長交班單共用給你後，約 10 分鐘就能看',false)}</ol>`;
  let act;
  if(!m)act=`<p>這一頁只開放<b>黃部長交班單有共用的 Google 帳號</b>。</p>${steps}<br><button data-alogin style="font:inherit;border:0;background:#0b5563;color:#fff;border-radius:10px;padding:10px 18px">🔑 用 Google 帳號登入</button>`;
  else{const sent=m.req&&Date.now()-m.req<12*36e5,d=sent?new Date(m.req):null;
   act=`<p>你用 <b>${esc(m.email)}</b> 登入，但這個帳號<b>還沒有權限</b>。</p>${steps}<br>`
    +(sent?`<p style="color:#1f8a5b;font-weight:700">✓ 已在 ${d.getMonth()+1}/${d.getDate()} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')} 送出申請，等管理者共用後按「重新檢查」</p>`
     :`<textarea data-areqnote rows="2" maxlength="300" placeholder="留言給管理者（選填）：例如 R2 王小明，要看交班單" style="width:100%;max-width:420px;font:inherit;padding:6px 8px;border:1px solid var(--line,#ccc);border-radius:8px;background:var(--card,#fff);color:inherit"></textarea><br><button data-areq="${W}" style="font:inherit;border:0;background:#0b5563;color:#fff;border-radius:10px;padding:10px 18px;margin-top:6px">📨 申請存取權</button> `)
    +`<button data-arefresh style="${B}">重新檢查</button> <button data-alogout style="${B}">換帳號</button>`}
  return `<section style="background:var(--card,#fff);border:1px solid var(--line,#d8e2e3);border-radius:14px;padding:18px;max-width:560px;margin:10px auto;text-align:center">
  <div style="font-size:36px">🔒</div><h2 style="margin:4px 0 8px;justify-content:center">${W}</h2>${act}</section>`},
 /* 申請存取權：寄信通知管理者（伺服器 12 小時內同一人只寄一次） */
 async request(page,note){if(!S)throw new Error('auth');const v=await api('request',{sess:S.token,page,note});if(v.at||v.dup){S.me.req=v.at;save();emit()}if(v.already)this.refresh();return v},
 /* 管理員：申請列表；clear＝移除一筆 */
 async requests(clear){if(!S)throw new Error('auth');if(clear)return api('requests',{sess:S.token,clear});const r=await fetch(url+qs()+'action=requests&token='+encodeURIComponent(tok)+this.q());const j=await r.json();if(!j.ok)throw new Error(j.err||'fail');return j.value}
};
document.addEventListener('click',async e=>{const q=e.target.closest&&e.target.closest('[data-areq]');if(!q)return;e.preventDefault();e.stopPropagation();if(q.disabled)return;
 const box=q.closest('section'),n=box&&box.querySelector('[data-areqnote]');q.disabled=true;q.textContent='送出中…';
 try{const v=await AUTH.request(q.getAttribute('data-areq'),n?n.value:'');if(v.already)alert('你的帳號已經有權限了，重新整理就能看。');else if(v.mailed===false)alert('已記錄你的申請，管理者打開科務入口就會看到（通知信暫時寄不出去）。')}
 catch(x){q.disabled=false;q.textContent='📨 申請存取權';alert(/auth/.test(x.message)?'登入已過期，請重新登入後再申請':'送出失敗，請稍後再試：'+x.message)}},true);
document.addEventListener('click',e=>{const t=e.target.closest&&e.target.closest('[data-alogin],[data-alogout],[data-arefresh]');if(!t)return;e.preventDefault();e.stopPropagation();
 if(t.hasAttribute('data-alogin'))AUTH.login();else if(t.hasAttribute('data-alogout')){const t0=S&&S.token;S=null;save();if(t0)api('logout',{sess:t0}).catch(()=>{});emit();AUTH.login()}else AUTH.refresh()},true);
applyTheme();
})();
