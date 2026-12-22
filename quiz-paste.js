/* 把考古題文字（從 PDF、Word 複製）拆成一題一題，在瀏覽器用固定規則拆，不用 AI、不上傳原文。surg.html「題庫」分頁用。
   題目：每題開頭是題號（1. 1、 1) （1）），選項 A～E（(A)、A.、Ａ、 都可以；考選部 PDF 複製出來的特殊符號也認）。
   答案：寫在題號前「(B)1.」、題目後「答案：B」，或另外貼一份（1.A 2.B、1-5 ABCDA、ABCDA…、考選部答案表）。測試：node test/quiz-paste-test.js */
(function(root){
var FW=function(s){return String(s||'').replace(/\r\n?/g,'\n').replace(/[\uE18C-\uE190]/g,function(c){return '\n('+'ABCDE'[c.charCodeAt(0)-0xE18C]+')'})
 .replace(/[Ａ-Ｚａ-ｚ０-９]/g,function(c){return String.fromCharCode(c.charCodeAt(0)-0xFEE0)}).replace(/[　\u00a0]/g,' ')};
var one=function(s){return s.replace(/\s*\n\s*/g,function(m,i,t){var a=t[i-1]||'',b=t[i+m.length]||'';return /[\x21-\x7e]/.test(a)&&/[\x21-\x7e]/.test(b)?' ':''}).replace(/[ \t]+/g,' ').trim()};
// 選項：找一串 A→B→C→D(→E)；A 取最靠近 B 的那個，避免題幹裡的「Hepatitis A.」
function opts(t){var re=/(^|[\s，。；？?:：、)）])[(（]?([A-E])\s?[)）.．、:：]\s*/g,m,L=[];while((m=re.exec(t))){L.push({k:m[2],a:m.index+m[1].length,b:m.index+m[0].length});re.lastIndex=Math.max(m.index+1,m.index+m[0].length-1)}
 var i=L.findIndex(function(x,n){return x.k==='A'&&L.slice(n+1).some(function(y){return y.k==='B'})});if(i<0)return null;
 var ch=[],want=0;for(var n=i;n<L.length;n++){if(L[n].k==='ABCDE'[want]){ch.push(L[n]);want++}else if(want===1&&L[n].k==='A')ch[0]=L[n];if(want>4)break}
 if(ch.length<2)return null;
 return{stem:t.slice(0,ch[0].a),list:ch.map(function(x,j){return t.slice(x.b,j+1<ch.length?ch[j+1].a:t.length)})}}
function answers(s){s=FW(s).toUpperCase();var A={},m;if(!s.trim())return A;
 // 考選部答案表：「答案 B C D A」一列一列接下去；# 是更正或送分，留空讓人自己補
 var rows=s.split('\n').filter(function(l){return /^\s*(標準)?答\s*案/.test(l)&&/[A-E#]/.test(l)&&!/\d/.test(l)});
 if(rows.length){var n=0;rows.forEach(function(l){(l.replace(/^\s*(標準)?答\s*案\s*[:：]?/,'').match(/[A-E#]/g)||[]).forEach(function(c){n++;if(c!=='#')A[n]=c})});return A}
 s=s.replace(/(\d{1,3})\s*[-~～–]\s*(\d{1,3})\s*[.:：、)]?\s*([A-E#](?:\s*[A-E#])*)(?![A-Z])/g,function(x,a,b,c){var L=c.match(/[A-E#]/g);if(L.length!==b-a+1)return x;L.forEach(function(k,i){if(k!=='#')A[+a+i]=k});return ' '});
 var re=/(\d{1,3})\s*[.:：、)）-]?\s*[(（]?\s*([A-E](?:\/[A-E]|[A-E])*)(?![A-Z])/g;while((m=re.exec(s)))A[+m[1]]=m[2];
 if(!Object.keys(A).length&&!/\d/.test(s)){(s.match(/[A-E#]/g)||[]).forEach(function(c,i){if(c!=='#')A[i+1]=c})}
 return A}
function parse(text,ans,meta){meta=meta||{};var t='\n'+FW(text).replace(/^\s*(?:代號|頁次|等別|類科名稱|類科|科目名稱|考試時間|座號|全一頁|全一張|[(（]請接背面[)）]).*$/gm,'')+'\n',re=/\n\s*(?:[(（]\s*([A-E]{0,5})\s*[)）]\s*)?[(（]?(\d{1,3})\s*[.．、)）]\s*(?!\d)/g,m,H=[],last=0;
 while((m=re.exec(t))){var no=+m[2];re.lastIndex=m.index+m[0].length-1;   // 題號要接續（跳號最多 5），題幹裡的數字才不會被當成新的一題
  if(!H.length||no>last&&no-last<=5){H.push({no:no,a:m.index,b:m.index+m[0].length,ans:m[1]||''});last=no}}
 var K=answers(ans),rows=[],bad=[];
 H.forEach(function(h,i){var s=t.slice(h.b,i+1<H.length?H[i+1].a:t.length),a=h.ans,x='';
  s=s.replace(/\n\s*(?:【?解析】?|詳解|說明)\s*[:：]?\s*([\s\S]*)$/,function(_,e){x=one(e);return ''});
  s=s.replace(/\n?\s*[(（【]?\s*(?:正確)?(?:答案|答|ans(?:wer)?)\s*[】]?\s*[:：]\s*[(（]?\s*([A-E](?:\/[A-E]|[A-E])*)\s*[)）]?/i,function(_,v){a=a||v.toUpperCase();return ''});
  var o=opts(s);if(!o||!one(o.stem)){bad.push(h.no);return}
  rows.push({q:one(o.stem),opts:o.list.map(one),ans:K[h.no]||a||'',exp:x,topic:meta.topic||'',year:meta.year||'',no:String(h.no),src:meta.src||'',type:''})});
 return{rows:rows,bad:bad,noAns:rows.filter(function(r){return !r.ans}).map(function(r){return +r.no})}}
var A={parse:parse,answers:answers};if(typeof module!=='undefined'&&module.exports)module.exports=A;root.QPASTE=A;
})(typeof window!=='undefined'?window:globalThis);
