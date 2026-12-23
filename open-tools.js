/* 醫院共用工具站（open.html）的內建清單。這裡只放「程式」，不放提示詞（使用者 2026-12-22 要求：不要讓人覺得只是提供提示詞的地方）。
   - APPS：內建的作品，程式在 apps/<id>.html（單一檔、不連網、不用 AI，在 open-run.html 的隔離框裡跑）；cat:'讀書方式' 的拿得到題庫。有 url 的是我們自己的整頁網站（錄音轉筆記要連 Gemini，不能放進隔離框）。
   - PROGS：我們科網站的程式碼連結（use＝假資料試用）；綁我們醫院病歷系統的程式不列（使用者 2026-12-23 要求）。
   - PRESETS：建讀書網站時的科目範本（可以改）。
*/
(function(root){
var APPS=[
 {id:'b-check',t:'檢查清單',cat:'臨床',d:'術前準備、值班交接、開診前都能用，清單自己改'},
 {id:'b-days',t:'術後天數與回診日',cat:'臨床',d:'選手術日，算 POD 和各次回診是哪一天'},
 {id:'b-calc',t:'臨床計算機',cat:'臨床',d:'PSA density、攝護腺體積、肌酸酐清除率、BMI，可以加自己科的公式'},
 {id:'b-deid',t:'去識別化檢查',cat:'研究',d:'貼上文字，找出身分證號、電話、病歷號、姓名欄並換成代號'},
 {id:'b-sprint',t:'25 分鐘衝刺',cat:'讀書方式',d:'設一段時間連續刷題，不會的和到期的先出，看連對幾題'},
 {id:'b-weak',t:'弱點優先輪讀',cat:'讀書方式',d:'從最弱的主題開始，題目直接看、點開才有答案'},
 {id:'b-plan',t:'考前倒數計畫',cat:'讀書方式',d:'填考試日和休息日，把還不會的題目分到每一天'},
 {id:'b-gnotes',t:'錄音轉筆記',cat:'教學',d:'上課錄音加投影片，轉成逐字稿和筆記。用自己的 Gemini 金鑰，有免費額度',url:'gemini-notes.html',src:'https://github.com/ttimcom-hue/Uro-OR/blob/main/gemini-notes.html'}].map(function(x){return Object.assign({by:'內建',builtin:1,app:!x.url},x)});
var SRC='https://github.com/ttimcom-hue/Uro-OR/blob/main/',TREE='https://github.com/ttimcom-hue/Uro-OR/tree/main/';
var PROGS=[
 {n:'讀書網站',d:'背題、刷題、模考、錯題本、重點',src:SRC+'surg.html'},
 {n:'刀房調度板',d:'時間軸、接刀順序、人力分派',use:'index.html?demo=1',src:SRC+'index.html'},
 {n:'住院醫師排班',d:'一鍵排班、換班、公平性統計',use:'roster.html?demo=1',src:SRC+'roster.html'},
 {n:'科內行事曆',d:'晨會、討論會、學會，出席回覆和加入手機日曆。',use:'calendar.html?demo=1',src:SRC+'calendar.html'},
 {n:'科會網站',d:'公告與規定、晨會時程、事項追蹤。',use:'meeting.html?demo=1',src:SRC+'meeting.html'},
 {n:'科務入口',d:'今日總覽、人員名冊、常用連結、手機通知、許願與回報。',use:'hub.html?demo=1',src:SRC+'hub.html'},
 {n:'研究論文追蹤',d:'IRB 文件清單、論文進度、資料集目錄。',src:SRC+'research.html'},
 {n:'交班網站',d:'住院交班、即將入院、出院，和 Google 文件同步。只分享程式，沒有任何病人資料。',src:SRC+'handoff.html'},
 {n:'癌症討論會追蹤',d:'Google 試算表加手機頁：名單、注意事項、統計。只分享程式。',src:TREE+'cancer'}];
/* 科目照現行考試的分科整理，題數與及格線是練習用的預設，建立後都能改 */
var ex=function(name,cats,mockN,pass){return{name:name,cats:cats,mockN:mockN||80,pass:pass||60}};
var PRESETS=[
 {id:'',t:'自己填',exams:[ex('專科筆試',[],50)]},
 {id:'md1',t:'醫師國考 一階',exams:[ex('醫學（一）',['解剖學','胚胎及發育學','組織學','生理學','生物化學'],100),ex('醫學（二）',['微生物免疫學','寄生蟲學','藥理學','病理學','公共衛生學'],100)]},
 {id:'md2',t:'醫師國考 二階',exams:[ex('醫學（三）',['內科','家庭醫學科'],80),ex('醫學（四）',['小兒科','皮膚科','神經科','精神科'],80),ex('醫學（五）',['外科','骨科','泌尿科'],80),ex('醫學（六）',['麻醉科','眼科','耳鼻喉科','婦產科','復健科'],80)]},
 {id:'rn',t:'護理師國考',exams:[ex('基礎醫學',['解剖學','生理學','病理學','藥理學','微生物學與免疫學'],50),ex('基本護理學與護理行政',['基本護理學','護理行政'],50),ex('內外科護理學',['內科護理','外科護理'],50),ex('產兒科護理學',['產科護理','兒科護理'],50),ex('精神科與社區衛生護理學',['精神科護理','社區衛生護理'],50)]},
 {id:'np',t:'專科護理師',exams:[ex('專科護理師通論',['政策法規與倫理','病歷書寫','臨床推理']),ex('進階專科護理',['健康問題與疾病處置','檢查與檢驗判讀','藥物治療'])]}];
var A={APPS:APPS,PROGS:PROGS,PRESETS:PRESETS};
if(typeof module!=='undefined'&&module.exports)module.exports=A;root.OPEN_TOOLS=A;
})(typeof window!=='undefined'?window:globalThis);
