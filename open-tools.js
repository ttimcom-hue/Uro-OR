/* 醫院共用工具站（open.html）的清單。這裡只放「程式」，不放提示詞（使用者 2026-12-22 要求）。
   - PROGS：作品交流列出的我們科作品。只放使用者自己做過、在用的（使用者 2026-12-24 要求），不要自己加示範用的小工具。
     g＝分組、i＝圖示（沒有就用名稱第一個字）、u＝點名稱打開（?demo=1＝假資料）、make＝可以填資料建立自己的版本、src＝程式碼。綁我們醫院病歷系統的不列（2026-12-23 要求）。
   - MODES：讀書網站「🎨 讀法」內建的三種，程式在 apps/<id>.html；作品交流不列，只給「改成我的」找得到。
   - PRESETS：建讀書網站時的科目範本（可以改）。 */
(function(root){
var MODES=[
 {id:'b-sprint',t:'25 分鐘衝刺',d:'設一段時間連續刷題，不會的和到期的先出，看連對幾題'},
 {id:'b-weak',t:'弱點優先輪讀',d:'從最弱的主題開始，題目直接看、點開才有答案'},
 {id:'b-plan',t:'考前倒數計畫',d:'填考試日和休息日，把還不會的題目分到每一天'}].map(function(x){return Object.assign({by:'內建',builtin:1,app:true,cat:'讀書方式'},x)});
var SRC='https://github.com/ttimcom-hue/Uro-OR/blob/main/',TREE='https://github.com/ttimcom-hue/Uro-OR/tree/main/';
var PROGS=[
 {g:'讀書與教學',t:'泌尿專科讀書',i:'study-icon-192.png',d:'歷屆筆試題、影像判讀、單字卡、模考、甄審加分試算',u:'study.html',src:SRC+'study.html'},
 {g:'讀書與教學',t:'外科讀書',i:'surg-icon-192.png',d:'外專、ATLS 的背題、刷題、模考、錯題本',u:'surg.html',make:'study',src:SRC+'surg.html'},
 {g:'科務網站',t:'刀房調度板',i:'icon-192.png',d:'時間軸、接刀順序、人力分派、急診刀',u:'index.html?demo=1',make:'board',src:SRC+'index.html'},
 {g:'科務網站',t:'住院醫師排班',i:'roster-icon-192.png',d:'一鍵排班、換班、公平性統計；值班方式和規則各院自己設',u:'roster.html?demo=1',make:'board',src:SRC+'roster.html'},
 {g:'讀書與教學',t:'錄音轉筆記',d:'錄音加投影片，轉成逐字稿和筆記。用自己的 Gemini 金鑰',u:'gemini-notes.html',src:SRC+'gemini-notes.html'},
 {g:'科務網站',t:'行事曆',i:'calendar-icon-192.png',d:'晨會、討論會、學會，出席回覆和加入手機日曆；分類和例行會議各院自己設',u:'calendar.html?demo=1',make:'board',src:SRC+'calendar.html'},
 {g:'科務網站',t:'科會網站',i:'meeting-icon-192.png',d:'公告與規定、開會議程、事項追蹤；開會時間和議程類型各院自己設',u:'meeting.html?demo=1',make:'board',src:SRC+'meeting.html'},
 {g:'科務網站',t:'科務入口',i:'hub-icon-192.png',d:'今日總覽、人員名冊、常用連結、手機通知',u:'portal.html?site=try',make:'board',src:SRC+'hub.html'},
 {g:'讀書與教學',t:'研究論文追蹤',i:'research-icon-192.png',d:'IRB 文件清單、論文進度、資料集目錄（只分享程式）',src:SRC+'research.html'},
 {g:'科務',t:'交班網站',i:'handoff-icon-192.png',d:'住院交班、即將入院、出院（只分享程式）',src:SRC+'handoff.html'},
 {g:'科務',t:'癌症討論會追蹤',i:'cancer-icon-192.png',d:'名單、注意事項、統計（只分享程式）',src:TREE+'cancer'}];
/* 科目照現行考試的分科整理，題數與及格線是練習用的預設，建立後都能改 */
var ex=function(name,cats,mockN,pass){return{name:name,cats:cats,mockN:mockN||80,pass:pass||60}};
var PRESETS=[
 {id:'',t:'自己填',exams:[ex('專科筆試',[],50)]},
 {id:'md1',t:'醫師國考 一階',exams:[ex('醫學（一）',['解剖學','胚胎及發育學','組織學','生理學','生物化學'],100),ex('醫學（二）',['微生物免疫學','寄生蟲學','藥理學','病理學','公共衛生學'],100)]},
 {id:'md2',t:'醫師國考 二階',exams:[ex('醫學（三）',['內科','家庭醫學科'],80),ex('醫學（四）',['小兒科','皮膚科','神經科','精神科'],80),ex('醫學（五）',['外科','骨科','泌尿科'],80),ex('醫學（六）',['麻醉科','眼科','耳鼻喉科','婦產科','復健科'],80)]},
 {id:'rn',t:'護理師國考',exams:[ex('基礎醫學',['解剖學','生理學','病理學','藥理學','微生物學與免疫學'],50),ex('基本護理學與護理行政',['基本護理學','護理行政'],50),ex('內外科護理學',['內科護理','外科護理'],50),ex('產兒科護理學',['產科護理','兒科護理'],50),ex('精神科與社區衛生護理學',['精神科護理','社區衛生護理'],50)]},
 {id:'np',t:'專科護理師',exams:[ex('專科護理師通論',['政策法規與倫理','病歷書寫','臨床推理']),ex('進階專科護理',['健康問題與疾病處置','檢查與檢驗判讀','藥物治療'])]}];
var A={MODES:MODES,PROGS:PROGS,PRESETS:PRESETS};
if(typeof module!=='undefined'&&module.exports)module.exports=A;root.OPEN_TOOLS=A;
})(typeof window!=='undefined'?window:globalThis);
