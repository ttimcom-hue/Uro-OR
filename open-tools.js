/* 醫院共用工具站（open.html）的內建 AI 工具與「別人做的」清單。
   - 內建工具沿用 hai-core.js 的範本（把「泌尿科」換成 {{科別}}），再加下面幾個；使用者自己的版本存在伺服器（Open.gs）。
   - {{TEXT}}＝使用者貼的內容；{{醫院}}、{{科別}}＝使用者的醫院，自動帶入。
   - EXT 只放查得到公開網頁的；授權沒查到就寫「未確認」，不要寫成開源。不要把別人的程式或內容複製進來，只放連結。 */
(function(root){
var CAT={handoff:'交班',handoff7:'',soap:'病歷',discharge:'病歷',report:'病歷',cancer:'病歷',path:'研究',english:'病歷',plain:'衛教',free:''};
var DESC={handoff:'病歷內容變成交班摘要',soap:'零散紀錄整理成 SOAP',discharge:'住院紀錄寫成出院病摘草稿',report:'影像、病理報告抓重點',cancer:'多專科討論會用的病例摘要',path:'病理報告抽成一欄一值，方便貼進研究表格',english:'中文或中英混雜改成英文病歷寫法',plain:'把醫療內容改寫成病人看得懂的話'};
var EXTRA=[
 {id:'b-orlist',t:'刀表轉標準格式',cat:'刀房',d:'任何醫院的刀表轉成刀房版讀得懂的表格',p:'請把下面的手術排程整理成表格，用 Tab 分隔，第一列是標題：\n日期\t時間\t房間\t主刀\t手術名稱\t麻醉\t來源\t備註\n規則：\n1. 一台手術一列，照原本順序。日期寫 YYYY-MM-DD，時間寫 HH:MM；沒有時間、只有台序就寫 TF 加數字，例如 TF2。\n2. 來源只寫 住、門、急 其中一個，看不出來就留空。\n3. 不要輸出病人姓名、病歷號、床號、生日。\n4. 只根據原文，看不清楚的欄位留空，不要猜。\n5. 只輸出表格，不要加說明，不要用 Markdown。\n\n手術排程：\n{{TEXT}}'},
 {id:'b-orname',t:'術式名稱與時間對照表',cat:'刀房',d:'把你們科常見的術式整理成代碼、分類、平均時間',p:'你是{{醫院}}{{科別}}的刀房排程助手。下面是我們科過去的手術清單（術式與實際時間，沒有病人資料）。請整理成表格：術式（統一名稱）、常見寫法（逗號分隔）、台數、平均時間（分鐘）、最短、最長。\n規則：只用清單裡的數字計算，台數少於 3 台的在備註寫「台數少」；沒有時間的不要列入平均。\n\n清單：\n{{TEXT}}'},
 {id:'b-leaflet',t:'衛教單張草稿',cat:'衛教',d:'手術或檢查的病人說明單',p:'請替{{醫院}}{{科別}}寫一張給病人看的衛教單張，繁體中文，國中程度看得懂，A4 一頁以內。\n段落：這是什麼／為什麼要做／事前準備／當天流程／回家後注意事項／什麼情況要馬上回診。\n規則：只根據下面我提供的重點寫，沒提供的數字、藥物、時間不要自己加，寫「請問醫師」。最後一行寫「本單張為一般說明，請以主治醫師的指示為準」。\n\n重點：\n{{TEXT}}'},
 {id:'b-mcq',t:'自己的筆記出成選擇題',cat:'教學',d:'輸出 CSV，可以直接上傳共用題庫',p:'請根據下面我自己寫的讀書筆記出 10 題單選題，輸出 CSV，第一列是：\n題目,A,B,C,D,答案,主題,解析,來源\n規則：\n1. 只考筆記裡有寫的內容，解析要說明為什麼對、其他選項為什麼錯。\n2. 四個選項長度相近，答案平均分布在 A～D。\n3. 不要照抄教科書或考古題的句子。\n4. 欄位裡有逗號就用雙引號包起來。只輸出 CSV。\n\n筆記：\n{{TEXT}}'},
 {id:'b-review',t:'審稿意見回覆草稿',cat:'研究',d:'逐點回覆 reviewer 的英文草稿',p:'下面是期刊審稿意見和我打算怎麼處理。請寫成英文 point-by-point response letter，每點分成 Reviewer comment（照抄）、Response、Changes in the manuscript。\n規則：語氣禮貌、直接；只寫我已經說明的處理方式，沒提到的寫 [需要補充]；不要編造數據、頁碼或文獻。\n\n內容：\n{{TEXT}}'},
 {id:'b-minutes',t:'會議記錄整理',cat:'行政',d:'科務會議筆記變成決議與待辦',p:'請把下面的會議筆記整理成{{科別}}會議記錄，繁體中文：\n一、決議（條列）\n二、待辦（事項／負責人／期限，沒寫的填「未定」）\n三、下次要討論\n規則：只根據原文，不要加上原文沒有的決議或人名。\n\n筆記：\n{{TEXT}}'}];
function builtins(){var H=root.HAI&&root.HAI.TEMPLATES||[];
 return EXTRA.concat(H.filter(function(x){return CAT[x.id]}).map(function(x){return{id:'b-'+x.id,t:x.t,cat:CAT[x.id],d:DESC[x.id]||'',p:x.p.replace(/泌尿科/g,'{{科別}}')}})).map(function(x){return Object.assign({by:'內建',builtin:1},x)})}
/* 2026-12-22 用網路搜尋整理；標「未確認」的是搜尋結果沒寫，使用前請自己到原網站看 */
var EXT=[
 {g:'台灣醫院自己的 AI 平台',n:'醫點家（中山附醫）',u:'https://aic.csh.org.tw/cshGPT/intro',d:'醫療人員不用寫程式就能建自己的 AI 小幫手，並在社群共享。和這裡最像。',l:'院方平台；外院能不能用未確認，要洽中山附醫人工智慧中心'},
 {g:'台灣醫院自己的 AI 平台',n:'醫智匯 WAI（萬芳醫院）',u:'https://yizhihui-story.apps.wanfangai.tw/',d:'院內 AI 製作平台，成果依設定的範圍分享。北醫三院各有自己的平台，主要交流經驗。',l:'院方平台；外院能不能用未確認'},
 {g:'醫師做的開源工具',n:'lecture-to-notes',u:'https://github.com/drpwchen/lecture-to-notes',d:'台灣復健科醫師做的：演講錄影變成有投影片的筆記和逐字稿，在自己的電腦上跑，要有顯示卡。',l:'MIT，可以修改'},
 {g:'醫師做的開源工具',n:'PySchedulerForDoctors',u:'https://github.com/nps798/PySchedulerForDoctors',d:'用 Google 試算表填條件，自動排科內醫師班表。',l:'授權未確認'},
 {g:'醫師做的開源工具',n:'clinic-scheduler',u:'https://github.com/drhao/clinic-scheduler',d:'旅遊醫學門診排班，Google Apps Script 加試算表，和我們的做法一樣。',l:'授權未確認'},
 {g:'國外',n:'MedPromptHub',u:'https://www.producthunt.com/products/medprompthub',d:'醫師設計的提示詞目錄，2026 年 1 月上線。',l:'是否開源未確認'},
 {g:'國外',n:'MedicalResidentScheduling（RWTH）',u:'https://github.com/CombiRWTH/MedicalResidentScheduling',d:'住院醫師排班最佳化，要另外有 Gurobi 授權才能算。',l:'MIT'},
 {g:'國外',n:'OpenMRS Operation Theater',u:'https://openmrs.atlassian.net/wiki/spaces/docs/pages/25509923/Operation+Theater+Module',d:'開源病歷系統的手術室模組，要整套 OpenMRS 才能用。',l:'開源；條款請看原網站'}];
var A={builtins:builtins,EXT:EXT,EXTRA:EXTRA};
if(typeof module!=='undefined'&&module.exports)module.exports=A;root.OPEN_TOOLS=A;
})(typeof window!=='undefined'?window:globalThis);
