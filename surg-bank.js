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
function noteTemplate(exam,cats){var e=cats?{t1:cats[0]||'主題一',t2:cats[1]||cats[0]||'主題二'}:EX[exam]||EX.surg;return csv([['主題','重點','出處'],
 [e.t1,'（範例假重點）一句話一個重點，可以換行寫成條列','自己的筆記 p.1'],
 [e.t2,'（範例假重點）口訣、數字、分級表都可以放','']])}
var api={noteFromCsv:noteFromCsv,mcqTemplate:mcqTemplate,noteTemplate:noteTemplate,csv:csv,mcqTypes:mcqTypes,ansSet:ansSet,patLabel:patLabel,optCores:optCores,negRanges:negRanges,hints:hints};
if(typeof module!=='undefined'&&module.exports)module.exports=api;else root.SBANK=api;
})(typeof window!=='undefined'?window:this);
