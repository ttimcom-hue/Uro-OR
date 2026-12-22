/* 外科讀書（surg.html）的上傳檔案處理：重點 CSV、下載範本。筆試題 CSV 共用 study-bank.js 的 mcqFromCsv。
   只在瀏覽器處理，範本只放假題目。格式說明見 surg/說明.md */
(function(root){
// study-bank.js 可能比這個檔晚載入（Google 網址版從 jsDelivr 補載），用到時才找
var bank=function(){return root.BANK||(typeof require!=='undefined'?require('./study-bank.js'):null)};
var norm=function(s){return String(s||'').replace(/[\s　()（）*＊]/g,'').toUpperCase()};
function findCol(head,names){for(var i=0;i<head.length;i++){var h=norm(head[i]);for(var j=0;j<names.length;j++)if(h===norm(names[j]))return i}return -1}
function noteFromCsv(text){
 var rows=bank().parseCsv(text);if(rows.length<2)return{rows:[],err:'檔案裡沒有資料（第一列要是欄位名稱）'};
 var h=rows[0],cx=findCol(h,['重點','內容','必背','筆記']);
 if(cx<0)return{rows:[],err:'缺少欄位：重點（第一列欄位名稱寫「主題、重點、出處」）'};
 var ct=findCol(h,['主題','類別','分類','章節']),cs=findCol(h,['出處','來源','頁碼']);
 var g=function(r,i){return i>=0&&r[i]!=null?String(r[i]).trim():''};
 return{rows:rows.slice(1).map(function(r){return{topic:g(r,ct),text:g(r,cx),src:g(r,cs)}}),err:''}}
var q=function(v){v=String(v==null?'':v);return /[",\r\n]/.test(v)?'"'+v.replace(/"/g,'""')+'"':v};
function csv(rows){return '﻿'+rows.map(function(r){return r.map(q).join(',')}).join('\r\n')+'\r\n'}
var EX={
 surg:{t1:'上消化道',t2:'外傷與重症'},
 atls:{t1:'初步評估與處置',t2:'休克'}};
function mcqTemplate(exam,cats){var e=cats?{t1:cats[0]||'主題一',t2:cats[1]||cats[0]||'主題二'}:EX[exam]||EX.surg;return csv([['題目','A','B','C','D','E','答案','題型','主題','年度','題號','解析','來源'],
 ['（範例假題）下列何者正確？','甲說法','乙說法','丙說法','丁說法','','B','單選',e.t1,'114','1','（假解析）乙說法正確，因為……','範例'],
 ['（範例假題）學會更正後兩個答案都給分的寫法','甲','乙','丙','丁','戊','A/C','單選',e.t2,'','','',''],
 ['（範例假題）複選題：答案連著寫','甲','乙','丙','丁','戊','ABDE','複選',e.t1,'','','',''],
 ['（範例假題）複選題只有一個答案也要標複選','甲','乙','丙','丁','','C','複選',e.t2,'','','','']])}
// 題型欄（單選／複選），和 BANK.mcqFromCsv 的列一一對應；沒有這一欄就全部空白
function mcqTypes(rows){if(!rows||rows.length<2)return [];var h=rows[0].map(function(x){return String(x||'').replace(/[\s　]/g,'')}),c=-1;
 for(var i=0;i<h.length;i++)if(/^(題型|單複選|類型)$/.test(h[i])){c=i;break}
 return rows.slice(1).map(function(r){return c>=0?String(r[c]||'').trim():''})}

// ---------- 背題的關鍵字提示（在瀏覽器即時算，不存題目） ----------
// 答案的字母集合：A/C（兩個都給分）或 ABD（複選）
function ansSet(ans){ans=String(ans||'');return ans.indexOf('/')>=0?ans.split('/'):ans.split('')}
// 答案型態的一句話：只選 B、全選、只有 C 不選……
function patLabel(ans,n,multi){var A=ansSet(ans),L='ABCDE'.slice(0,n).split('');
 if(String(ans).indexOf('/')>=0)return A.join(' 或 ')+' 都給分';
 if(!multi&&A.length===1)return '答案 '+A[0];
 if(A.length===1)return '複選・只選 '+A[0];
 if(A.length===n)return '複選・全選';
 var no=L.filter(function(x){return A.indexOf(x)<0});
 if(no.length===1)return '複選・只有 '+no[0]+' 不選';
 return '複選・選 '+A.join('')+'（不選 '+no.join('')+'）'}
// 每個選項和其他選項不一樣的那一段（去掉共同的開頭和結尾），回傳 [起, 迄]
function optCores(opts){var n=opts.length;if(n<2)return opts.map(function(o){return [0,o.length]});
 var m=Math.min.apply(null,opts.map(function(o){return o.length})),p=0,s=0;
 while(p<m&&opts.every(function(o){return o[p]===opts[0][p]}))p++;
 while(s<m-p&&opts.every(function(o){return o[o.length-1-s]===opts[0][opts[0].length-1-s]}))s++;
 var W=/[A-Za-z0-9.]/;
 return opts.map(function(o){var a=p,b=o.length-s;
  while(a>0&&W.test(o[a-1])&&W.test(o[a]||''))a--;
  while(b<o.length&&b>0&&W.test(o[b])&&W.test(o[b-1]))b++;
  while(a<b&&/\s/.test(o[a]))a++;while(b>a&&/\s/.test(o[b-1]))b--;
  return b-a<1?[0,o.length]:[a,b]})}
// 題幹裡要特別注意的否定字（何者錯誤、除外、EXCEPT……）
var NEG=/(不正確|不適當|不恰當|不合適|不建議|錯誤|有誤|除外|不包括|不包含|不屬於|不是|不會|不常見|最不|較不|何者非|EXCEPT|NOT|FALSE|INCORRECT|LEAST)/gi;
function negRanges(text){var out=[],m;NEG.lastIndex=0;while((m=NEG.exec(String(text||''))))out.push([m.index,m.index+m[0].length]);return out}
function hints(q){var opts=q.opts||[],A=ansSet(q.ans),C=optCores(opts);
 return{label:patLabel(q.ans,opts.length,q.multi),neg:negRanges(q.q),cores:C,
  words:opts.map(function(o,k){return A.indexOf('ABCDE'[k])>=0?o.slice(C[k][0],C[k][1]).trim():''}).filter(Boolean)}}
// ---------- 自動分類：CSV 沒寫主題時，用題目和選項裡的關鍵字猜主題（題目權重 3、選項 1），猜不到回空白（未分類） ----------
// 主題名稱要和 Surg.gs 的 SURG_EXAMS.cats 一致（test/surg-test.js 會檢查）
var TOPIC_KEYS={
 surg:{
  '上消化道':/食道(?!閉鎖)|胃(?!造口)|十二指腸|幽門(?!狹窄)|賁門|esophag|gastr(?!oschisis)|duoden|pylor(?!ic stenosis)|H\.? ?pylori|achalasia|bariatric|減重手術|小腸|small bowel/gi,
  '肝膽胰脾':/肝(?!素)|膽|胰(?!島素)|脾|hepat|liver|bile|biliary|gallbladder|cholecyst|cholang|pancrea|splee|splen|portal hypertension/gi,
  '大腸直腸肛門':/大腸|直腸|結腸|肛|痔|闌尾|盲腸|憩室|colon|colorect|rectal|rectum|\banal\b|hemorrhoid|appendic|diverticul|crohn|ulcerative colitis/gi,
  '乳房':/乳房|乳癌|乳頭(?!狀)|乳腺|前哨淋巴|breast|mastectomy|mammo|HER-?2|BRCA|DCIS|LCIS/gi,
  '內分泌（甲狀腺、副甲狀腺、腎上腺）':/甲狀腺|腎上腺|嗜鉻|內分泌|thyroid|adrenal|pheochromocytoma|\bMEN ?[12I]|cushing|aldosteron/gi,
  '疝氣與腹壁':/疝|腹壁|hernia|abdominal wall/gi,
  '外傷與重症':/外傷|創傷|休克|車禍|槍傷|刺傷|重症|敗血|呼吸器|trauma|shock|sepsis|septic|ARDS|FAST\b|腔室症候群|compartment syndrome|damage control/gi,
  '心臟血管外科':/冠狀動脈|瓣膜|主動脈|心臟|體外循環|葉克膜|靜脈曲張|深部靜脈|頸動脈|周邊動脈|aort|coronary|CABG|valve|ECMO|varicose|carotid|aneurysm|tetralogy/gi,
  '胸腔外科':/肺|縱膈|縱隔|胸腺|氣胸|膿胸|肋膜|胸膜|胸腔鏡|lung|pulmonary nodule|mediastin|thymom|pneumothorax|empyema|pleura|VATS/gi,
  '小兒外科':/小兒|新生兒|嬰兒|兒童|早產|先天性(?!心)|腸套疊|膽道閉鎖|食道閉鎖|幽門狹窄|neonat|infant|pediatric|hirschsprung|gastroschisis|omphalocele|intussusception|biliary atresia|wilms|neuroblastoma/gi,
  '整形與燒燙傷':/燒傷|燙傷|燒燙|皮瓣|植皮|顯微重建|唇裂|顎裂|疤痕|壓瘡|黑色素瘤|burn|flap|skin graft|cleft|keloid|melanoma|parkland/gi,
  '神經外科':/顱內|腦|硬膜|水腦|脊髓|昏迷指數|椎間盤|glasgow|GCS|intracranial|epidural hematoma|subdural|subarachnoid|glio|hydroceph|brain|spinal cord/gi,
  '骨科':/骨折|關節|脫臼|韌帶|骨髓炎|骨肉瘤|肌腱|股骨|脛骨|肱骨|fracture|dislocation|osteo|ligament|femur|tibia|humer/gi,
  '泌尿科':/泌尿|膀胱|攝護腺|前列腺|輸尿管|尿道|睪丸|陰囊|腎臟癌|腎細胞癌|尿路|腎結石|urolog|bladder(?! cancer of gall)|prostat|ureter|urethr|testic|testis|renal cell/gi,
  '移植':/移植(?!皮)|排斥|器官捐|腦死|免疫抑制|transplant|rejection|graft-versus|cyclosporin|tacrolimus|donor/gi,
  '腫瘤學':/腫瘤標記|化學治療|化療|放射治療|標靶|免疫治療|肉瘤|致癌|抑癌|oncogene|chemotherap|radiotherap|sarcoma|tumor marker|immunotherapy/gi,
  '外科基本原則與基礎醫學（生理、營養、感染、輸液與輸血）':/營養|輸血|輸液|電解質|低血鉀|高血鉀|低血鈉|高血鈉|低血鈣|高血鈣|酸中毒|鹼中毒|傷口癒合|抗生素|感染|凝血|縫線|nutrition|TPN|transfusion|electrolyte|acidosis|alkalosis|wound healing|antibiotic|coagul|hypokal|hyperkal|hyponat|cytokine|collagen/gi,
  '麻醉與圍手術期':/麻醉|圍手術|術前評估|惡性高熱|止痛|anesthe|anaesthe|ASA class|malignant hyperthermia|propofol|lidocaine|succinylcholine|perioperative/gi},
 atls:{
  '初步評估與處置':/初步評估|初級評估|次級評估|二級評估|primary survey|secondary survey|triage|檢傷|ABCDE|adjunct/gi,
  '呼吸道與通氣':/呼吸道|氣道|插管|環甲|通氣|airway|intubat|cricothyr|ventilat|laryng|喉部|capnograph/gi,
  '休克':/休克|出血量|輸血|輸液|失血|shock|hemorrhag|transfusion|crystalloid|resuscitation|base deficit|tranexamic|intraosseous/gi,
  '胸部創傷':/胸|心包|連枷|肋骨|主動脈|chest|thora|tamponade|flail|rib|aort|pulmonary contusion/gi,
  '腹部與骨盆創傷':/腹|骨盆|脾|肝|abdom|pelvi|spleen|splenic|liver|laparotomy|DPL|FAST\b|尿道/gi,
  '頭部創傷':/頭部|顱|腦|硬膜|瞳孔|昏迷指數|head|brain|intracranial|GCS|glasgow|subdural|epidural|pupil|mannitol|cushing/gi,
  '脊椎與脊髓創傷':/脊椎|脊髓|頸椎|胸椎|腰椎|神經性休克|spin(?:e|al)|cervical|neurogenic|dermatome|log-?roll/gi,
  '肌肉骨骼創傷':/骨折|肢體|脫臼|腔室|截肢|橫紋肌|壓砸|extremit|fracture|dislocation|compartment|amputat|rhabdo|crush|tourniquet|止血帶/gi,
  '熱傷害（燒燙傷、凍傷）':/燒傷|燙傷|燒燙|凍傷|失溫|電擊|吸入性|burn|frostbite|hypotherm|inhalation|escharotomy|electrical/gi,
  '兒童創傷':/兒童|小兒|幼兒|嬰兒|歲男童|歲女童|child|pediatric|infant|broselow/gi,
  '老年創傷':/老年|老人|高齡|elder|geriatric|older adult/gi,
  '孕婦創傷與親密暴力':/孕|胎|親密|子宮|pregnan|fetal|fetus|Rh ?immun|uter|intimate partner|placent/gi,
  '轉送至確定性治療':/轉送|轉院|轉診|transfer|definitive care/gi}};
function guessTopic(exam,r){var T=TOPIC_KEYS[exam]||{},best='',top=0,o=(r.opts||[]).join(' ');
 var cnt=function(s,re){var m=String(s||'').match(re);return m?m.length:0};
 Object.keys(T).forEach(function(k){var s=cnt(r.q,T[k])*3+cnt(o,T[k]);if(s>top){top=s;best=k}});return best}
// ---------- 貼上匯入：Quizlet 匯出或整頁複製的「題目＋A～E 選項」加答案，轉成題目列 ----------
// 一張卡的結尾＝「Tab＋答案」（Quizlet 匯出預設格式）或單獨一行只有答案字母；看不懂的放 bad，不會默默丟掉
var ANS='[A-E](?:[\\s,，、/+]*[A-E]){0,4}';
function splitOpts(t){var best=null,re=/(^|[^A-Za-z0-9])[(（]?A(?:[.．)）、:：]|(?=[ \t]))/g,m;
 var lab=function(L,from){var r=new RegExp('(^|[^A-Za-z0-9])[(（]?'+L+'[.．)）、:：]\\s*|(^|\\n)[ \\t]*'+L+'[ \\t]+','g');r.lastIndex=from;var x=r.exec(t);
  return x?{at:x.index+(x[1]||x[2]||'').length,end:x.index+x[0].length}:null};
 while((m=re.exec(t))){var P=[],p=lab('A',m.index);if(!p)break;P.push(p);
  for(var i=1;i<5;i++){p=lab('ABCDE'[i],P[i-1].end);if(!p)break;P.push(p)}
  if(P.length>=2&&(!best||P.length>=best.length))best=P;
  re.lastIndex=Math.max(m.index+1,P[0].end)}
 if(!best)return null;
 return{q:t.slice(0,best[0].at).trim(),opts:best.map(function(p,i){return t.slice(p.end,i+1<best.length?best[i+1].at:t.length).replace(/\s+/g,' ').trim()})}}
function mcqFromPaste(text){
 var s=String(text||'').replace(/\r\n?/g,'\n').replace(/[Ａ-Ｅ]/g,function(c){return 'ABCDE'[c.charCodeAt(0)-0xFF21]});
 var rows=[],bad=[],buf=[],tab=new RegExp('^(.*)\\t\\s*[(（]?('+ANS+')[)）]?(?![A-Za-z])[.．:：]?\\s*(.*)$'),solo=new RegExp('^\\s*(?:答案?|Ans(?:wer)?)?[\\s:：]*[(（]?('+ANS+')[)）]?\\s*$','i');
 var end=function(ans,exp){var t=buf.join('\n').trim();buf=[];if(!t)return;var o=splitOpts(t);
  if(!o||!o.q||o.opts.some(function(x){return !x})){bad.push(t.slice(0,60));return}
  var n=o.q.match(/^(\d{1,3})\s*[.．、)）]\s*(?!\d)/);
  var a=ans.toUpperCase();a=/\//.test(a)?a.replace(/[^A-E/]/g,''):a.replace(/[^A-E]/g,'');
  rows.push({q:n?o.q.slice(n[0].length):o.q,opts:o.opts,ans:a,topic:'',year:'',no:n?n[1]:'',exp:exp||'',src:'貼上匯入'})};
 s.split('\n').forEach(function(l){var m=l.match(tab);
  if(m){buf.push(m[1]);end(m[2],m[3].trim());return}
  m=l.match(solo);if(m&&buf.length){end(m[1],'');return}
  buf.push(l)});
 var rest=buf.join('\n').trim();if(rest)bad.push(rest.slice(0,60));
 return{rows:rows,bad:bad}}
function noteTemplate(exam,cats){var e=cats?{t1:cats[0]||'主題一',t2:cats[1]||cats[0]||'主題二'}:EX[exam]||EX.surg;return csv([['主題','重點','出處'],
 [e.t1,'（範例假重點）一句話一個重點，可以換行寫成條列','自己的筆記 p.1'],
 [e.t2,'（範例假重點）口訣、數字、分級表都可以放','']])}
var api={noteFromCsv:noteFromCsv,mcqTemplate:mcqTemplate,noteTemplate:noteTemplate,csv:csv,mcqTypes:mcqTypes,ansSet:ansSet,patLabel:patLabel,optCores:optCores,negRanges:negRanges,guessTopic:guessTopic,mcqFromPaste:mcqFromPaste,TOPIC_KEYS:TOPIC_KEYS,hints:hints};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.SBANK=api;
})(typeof window!=='undefined'?window:this);
