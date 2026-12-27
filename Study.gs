// ================= 泌尿專科讀書系統（study.html 的後端） =================
// 說明：study/開發說明.md；規格：study/規格.md。測試：node test/study-test.js
// 題庫是一份 Google 試算表，ID 放指令碼屬性 STUDY_SHEET_ID（repo 是公開的，不寫進程式）。
// 只放考試用的題目與作答紀錄，不放任何病人資料。使用者以登入的 email 區分。
// 誰能用：任何登入的 Google 帳號（外院也可以）。科內帳號＝核可帳號（黃部長交班單共用對象）、管理員、指令碼屬性 STUDY_USERS 列出的 email；
// 其他帳號是「外院帳號」：公用題庫、自己上傳的私人題庫都能用，但不能改全科共用的資料（標待查、章節已讀、AI 出卡），AI 功能每天有上限（STUDY_OUT_AI，預設 30 次）。
// 動作（POST action=study.*，Code.gs 的 doPost 轉過來）：
//   study.today  今日題目、到期數、連續天數、考試倒數
//   study.answer 寫入「作答」，更新「狀態」（Leitner 盒號）與「每日」
//   study.flag   題目標「待查」（附一句原因）
//   study.anki   當日勾「Anki 已完成」（可附讀書分鐘、備註）
//   study.mock   開始模考（mode＝real 真題重考／sim 仿真模考 150 題／quiz 小考；抽題，不含答案）；study.mockInfo 可選的年度；study.mockSubmit 交卷：照正式規則計分、寫模考與作答、答錯歸 1 盒
//   study.progress 進度分頁：總覽、章節進度、最弱主題、每週趨勢、模考分數、讀書階段
//   study.explain 考卷題目沒有解析時，按「產生解析」才呼叫 AI，存回題目分頁
//   study.wrong 錯題本：自己答錯過的題目（錯幾次、最近錯的日期、盒號、自己寫的盲點），依類別統計；study.note 存「我的盲點」；study.related 一題的相關必背、口訣與章節筆記連結；study.mnemos 口訣一覽
//   study.classify 沒有主題（或主題不在 12 類）的題目請 AI 分類，寫回「主題」欄：一次最多 30 題（公用題只有管理員能補，個人題只補自己的）
//   study.plan   讀書計畫：本週該讀的章與目標、進度、預計讀完日；study.read 標章節讀完／取消；study.planSet 調整每週目標
//   study.oral   口試模擬：開始（AI 產生病例）、每階段作答（AI 評分、最多追問一次）、結束寫「口試」分頁
//   study.qgen   一鍵 AI 出題（指引庫 File Search，沒有就用 Notion 知識庫＋必背；ref:true 只用「參考筆記」分頁的試驗與指引筆記）→ 題目分頁狀態「待審」；study.qdrafts 待審清單；study.qdecide 採用／刪除
//   study.cards  單字卡：今天到期與新卡、統計；study.cardCands 候選卡；study.cardDecide 保留／不要；study.cardReview 評分（SM-2）；study.cardChs／cardGen 從 Notion 知識庫某章產生卡片
// AI 的依據（解析、口試病例、單字卡）只取 Notion 知識庫（設了 STUDY_NOTION_TOKEN 時）與必背、題目，見檔案最後「Notion 知識庫」一節；
// 解析與口試病例另外可查 Drive 指引 PDF（Gemini File Search，設了 STUDY_FS_FOLDER 時），見最後「指引 PDF 庫」一節

// ---------- 口試模擬的 prompt（要調整口試委員的問法、評分方式改這裡；改了請同步 study/開發說明.md） ----------
// 病例只能用下面送去的教科書／指引資料產生，不送也不收任何真實病例（Gemini 免費方案的內容可能被拿去改善產品）。
// 考古題沒有解析時，按「產生解析」才呼叫 AI（只送題目、選項、答案與該主題的必背，不送任何個人資料）。要調整解析的寫法改這裡
const STUDY_EXPLAIN_PROMPT = `你是泌尿科專科醫師，幫準備台灣泌尿專科筆試的住院醫師寫解析。
題目：{{q}}
選項：
{{opts}}
正確答案：{{ans}}
資料（Notion 知識庫的教科書筆記與必背重點，每筆有編號）：
{{material}}{{fs}}
請用繁體中文寫解析：1) 為什麼正確答案對；2) 其他選項各一句為什麼不對；3) 一個值得記的重點。
規則：只能根據上面的資料寫，引用的句子後面標編號（例如 [S2]）；資料沒有提到的部分寫「知識庫沒有這部分，請查原文」，不要用資料以外的知識補，不要編數字或指引建議。控制在 300 字內。只輸出 JSON。`;
const STUDY_CLASSIFY_SCHEMA = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['id', 'cat'], properties: { id: { type: 'string' }, cat: { type: 'string' } } } } } };
// 有指引庫（studyFsOn_）時插在資料後面
const STUDY_FS_EXPLAIN_NOTE = '\n另外可以用 file_search 工具查科內指引庫（指引、試驗論文 PDF），也算資料；引用指引的句子標 [指引]。指引和教科書不一致時以較新的指引為準，並說明差異。';
const STUDY_FS_ORAL_NOTE = '\n[G] 用 file_search 工具查到的科內指引庫內容（指引、試驗論文 PDF）：引用時 refs 寫 "G"。病例的處置建議以指引庫為優先。';
const STUDY_EXPLAIN_SCHEMA = { type: 'object', additionalProperties: false, required: ['explanation'], properties: { explanation: { type: 'string' } } };
const STUDY_ORAL_STAGES = ['鑑別診斷', '檢查', '判讀與分期', '治療選擇與理由', '併發症處理'];
const STUDY_ORAL_GENERAL = '一般臨床原則，請查證';
const STUDY_ORAL_CASE_PROMPT = `你是台灣泌尿科專科醫師口試的口試委員。請只根據下面【資料】（Notion 知識庫的教科書筆記、必背重點與考題，每筆有編號 S1、S2…）出一題口試病例，主題：{{topic}}。{{focus}}
規則：
1. 病例是虛構的教學病例，只給主訴和基本資料（年齡層、性別、相關病史、生命徵象），不要寫出診斷，也不要出現任何真實姓名、病歷號、日期、醫院。
2. 依序設計 5 個階段的提問：${STUDY_ORAL_STAGES.map((x, i) => (i + 1) + '. ' + x).join('、')}。每階段一句口試委員會問的話；後面階段可以補上前一階段的檢查結果（例如「CT 顯示…」），但不要提前透露答案。
3. 每階段列 3–6 個「期望答到的重點」（key_points）。每個重點的 refs 寫出根據的資料編號（例如 ["S3"]）；資料裡找不到根據、屬於一般臨床常識的，refs 留空、general 設 true。
4. 只用資料裡有的內容，不要自己編數字或指引建議。
5. 繁體中文，醫學名詞可保留英文。只輸出 JSON。

【資料】
{{material}}{{fs}}`;
const STUDY_ORAL_EVAL_PROMPT = `你是台灣泌尿科專科醫師口試的口試委員，正在評一位住院醫師的回答。
病例：{{case}}
{{role}}目前階段：{{stage}}
你問的問題：{{question}}
期望答到的重點（只給你看，不可以說給考生聽）：
{{points}}
考生的回答：
{{answer}}
規則：
1. 依期望重點評 0–10 分（全部答到且理由正確 10 分；講錯或有危險的處置要扣分）。hit 列出答到的重點，missed 列出沒答到的重點（照抄上面的重點文字與 refs、general）。
2. {{followup_rule}}
3. comment 用一兩句話講評，像口試委員的口吻；不要把 missed 的內容直接講出來以外的新知識。
4. 只根據上面的期望重點評分，不要另外加入資料外的建議。繁體中文。只輸出 JSON。
5. 另外評兩個 0–10 的整數：comm＝溝通（條理清楚、用詞適當，知情同意與向病人解釋說得好不好；這個回答沒有涉及就給 5）；hx＝病史與身體檢查（只有「鑑別診斷」「檢查」階段才評：有沒有提到該問的關鍵病史、危險因子、該做的理學檢查）。其他階段 hx 填 -1。`;
const STUDY_ORAL_FOLLOWUP_YES = '如果回答明顯不完整，complete 設 false，followup 寫一句追問，引導考生補充，但不可以說出答案或關鍵字（例如問「還有什麼要排除的？」「治療前還需要確認什麼？」）。回答已經夠完整就 complete 設 true、followup 留空。';
const STUDY_ORAL_FOLLOWUP_DEFER = '這是考完之後的延後評分，不能追問：complete 設 true、followup 留空，直接評分；沒有作答的部分視為沒答到。';
const STUDY_ORAL_DIMS = ['病史', '鑑別診斷', '檢查', '治療', '併發症', '溝通'];
const STUDY_PACK_MAX = 20000;     // 送給 AI 的依據包總字數上限（規格 9.8）
const STUDY_ORAL_FOLLOWUP_NO = '這已經是追問後的回答（下面包含第一次與追問後的回答），不能再追問：complete 設 true、followup 留空，直接評分。';
const STUDY_ORAL_CASE_SCHEMA = { type: 'object', additionalProperties: false, required: ['title', 'chief_complaint', 'basics', 'stages'], properties: {
  title: { type: 'string' }, chief_complaint: { type: 'string' }, basics: { type: 'string' },
  stages: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stage', 'question', 'key_points'], properties: {
    stage: { type: 'string' }, question: { type: 'string' },
    key_points: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['point', 'refs', 'general'], properties: {
      point: { type: 'string' }, refs: { type: 'array', items: { type: 'string' } }, general: { type: 'boolean' } } } } } } } } };
const STUDY_ORAL_EVAL_SCHEMA = { type: 'object', additionalProperties: false, required: ['complete', 'followup', 'score', 'hx', 'comm', 'hit', 'missed', 'comment'], properties: {
  complete: { type: 'boolean' }, followup: { type: 'string' }, score: { type: 'integer' }, hx: { type: 'integer' }, comm: { type: 'integer' }, hit: { type: 'array', items: { type: 'string' } },
  missed: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['point', 'refs', 'general'], properties: {
    point: { type: 'string' }, refs: { type: 'array', items: { type: 'string' } }, general: { type: 'boolean' } } } }, comment: { type: 'string' } } };

// 各分頁的欄位（第一次執行時自動建立）。「題目」「必背」的前面幾欄要和 notes/Lib.gs 的 STUDY_QUIZ_HEADERS 一致
const STUDY_TABS = {
  '題目': ['id', '類型', '章號', '章名', '主題', '題目', '選項', '答案', '解析', '頁碼', '來源', '建立日期', '狀態', '待查原因', '年度', '原題號', '區段', '出現年度', '釋疑', '擁有者'],
  '口試題庫': ['擁有者', '類別', '題目', '要點', '出處', '年份', '建立日期'],
  '必背': ['章號', '項目', '內容', '頁碼', '來源', '主題'],   // 主題：沒有章號的條目（整理的必背、口訣）用；筆記流程只寫前 5 欄
  '章節': ['章號', '章名', '主題', '優先級', '已讀', '已匯入 Anki', '考點卡題數', '近 30 天正確率', '筆記連結', '讀完日期'],
  '狀態': ['使用者', '題目 id', '盒號', '下次日期', '作答次數', '答對次數'],
  '作答': ['時間', '使用者', '題目 id', '模式', '作答', '對錯', '用時秒'],
  '每日': ['日期', '使用者', '完成題數', '正確率', 'Anki 已完成', '讀書分鐘', '備註'],
  '模考': ['時間', '使用者', '題數', '分數', '各主題分數', '用時', '模式', '分區與信心'],
  '計畫': ['使用者', '每週章數', '每週題數', '已讀章節', '我的考試日期', '考點打勾'],
  '考點': ['主題', '梯隊', '難度', '投報率', '準備', '考點', '提醒'],   // 前輩的準備經驗（考點一行一個）；只給科內帳號看，內容不進 repo
  '口試': ['時間', '使用者', '主題', '病例摘要', '問答紀錄', '5 項分數', '總評', '病例id', '模式', '6 項分數'],
  '錯題筆記': ['使用者', '題目 id', '盲點', '更新日期'],
  '重點': ['id', '使用者', '章號', '內容', '註記', '段落', '建立時間'],   // 「筆記」分頁邊讀邊記的重點，各人只看得到自己的
  '影像': ['id', '圖片連結', '類別', '影像種類', '題目', '答案', '出處', '建立者', '狀態', '建立日期'],
  // 有版權的圖（教科書、考古題），只給科內帳號；圖片連結填 drive:檔案ID 或 drive:壓縮檔ID/檔名.jpg（檔案不分享連結，由後端讀出來）
  '科內影像': ['id', '圖片連結', '類別', '影像種類', '題目', '答案', '出處', '建立者', '狀態', '建立日期'],
  '病例': ['id', '類別', '標題', '主訴與病史', '鑑別診斷', '檢查與理由', '影像／檢驗判讀', '分期分級', '治療選擇', '併發症處理', '追蹤', '出處', '建立者', '狀態', '建立日期'],
  '設定': ['考試日期', '每日題數', '每日新題上限', '模考題數', '每題秒數', '主題權重', '口試每站分鐘', '口試站數', '口試考官人數', '每日新卡數'],
  '卡片': ['id', '類型', '正面', '背面', '主題', '章號', '出處', '建立日期', '建立者'],   // 速記（筆記的一頁速記表）、AI、分享＝全科共用；自製＝只有建立者看得到；類型改「停用」就不再出現
  '卡片狀態': ['使用者', '卡片 id', '決定', '難度係數', '間隔天數', '下次日期', '複習次數', '忘記次數', '最後複習', '標籤'],
  '卡片紀錄': ['時間', '使用者', '卡片 id', '評分'],
  '參考筆記': ['主題', '名稱', 'Notion 連結'],   // AI 出題與口試出病例另外要讀的 Notion 頁（試驗、指引筆記）；一頁屬於兩類就寫兩列
  '新證據': ['id', '種類', '名稱', '主題', '日期', '內容', '更新時間']   // 科內同事的 UroTrial 週報快照（公開資料），程式自動更新，不要手改
};
const STUDY_DEFAULTS = { examDate: '2028-08-01', daily: 10, newMax: 5, mockN: 50, mockSec: 60, weights: '', oralMin: 15, oralN: 1, oralEx: 1, cardNew: 20 };
const STUDY_BOX_DAYS = [0, 1, 3, 7, 14, 30, 60];          // 盒號 0～6 對應的間隔天數
// 學會筆試的 12 類與新題題數（study/規格.md 1.1）。「主題」一律用這 12 類
const STUDY_CATS = [['結石', 12], ['前列腺疾病含癌症', 12], ['腎臟／輸尿管／膀胱腫瘤', 13], ['腎上腺＆外生殖器腫瘤', 9], ['生理解剖', 9], ['排尿功能障礙＆女性泌尿', 13],
  ['男性學（含生殖）', 12], ['小兒泌尿', 9], ['移植', 7], ['感染', 8], ['手術及併發症', 10], ['外傷', 6]];
// 舊的細分主題 → 12 類（舊版章節分頁、筆記標籤用的主題）
const STUDY_TOPIC_MAP = { '攝護腺癌': '前列腺疾病含癌症', 'BPH': '前列腺疾病含癌症', '膀胱癌': '腎臟／輸尿管／膀胱腫瘤', '腎腫瘤': '腎臟／輸尿管／膀胱腫瘤', 'UTUC': '腎臟／輸尿管／膀胱腫瘤',
  '睪丸／陰莖／腎上腺腫瘤': '腎上腺＆外生殖器腫瘤', '腎生理與梗阻': '生理解剖', '基礎與診斷': '生理解剖', '排尿障礙': '排尿功能障礙＆女性泌尿', '男科': '男性學（含生殖）',
  '小兒': '小兒泌尿', '手術基本原則': '手術及併發症', '其他': '手術及併發症',
  // 筆記系統（notes/Config.gs 的 UROLOGY_CATEGORIES）的分類 → 12 類
  '腫瘤': '腎臟／輸尿管／膀胱腫瘤', '男性學': '男性學（含生殖）', '排尿障礙與婦女泌尿': '排尿功能障礙＆女性泌尿', '微創與達文西手術': '手術及併發症', '腎臟移植': '移植' };
// 考卷 Word 檔的 Symbol／Wingdings 字型字元（私用區）→ 一般字元，不然網頁上是空白方塊
const STUDY_PUA = { '\uf061': 'α', '\uf062': 'β', '\uf067': 'γ', '\uf064': 'δ', '\uf044': 'Δ', '\uf06d': 'μ', '\uf0b3': '≥', '\uf0a3': '≤', '\uf0b1': '±', '\uf0b4': '×', '\uf0e0': '→', '\uf0e8': '→', '\uf022': '→', '\uf0ae': '→' };
function studyFixText_(s) { return String(s || '').replace(/[\ue000-\uf8ff]/g, c => STUDY_PUA[c] || ''); }
// 答案：單一字母，或更正後「A/C」（任一個都算對）。raw 可以是 A、A/C、A or C、A,C、AC；超出選項數就不算
function studyAnsNorm_(raw, n) {
  const t = String(raw || '').toUpperCase().replace(/[Ａ-Ｅ]/g, c => 'ABCDE'[c.charCodeAt(0) - 0xFF21]).replace(/\s*(OR|或|\/|,|，|、|\s)\s*/g, '');
  if (!/^[A-E]{1,4}$/.test(t)) return '';
  const L = Array.from(new Set(t.split(''))).sort();
  return L.every(x => 'ABCDE'.indexOf(x) < (n || 5)) ? L.join('/') : '';
}
function studyRight_(c, ans) { return !!c && String(ans || '').split('/').indexOf(c) >= 0; }
// 優先級依「每章分到的題數」：題數多、章數少的類別最划算 → 高（結石 6 章 12 題、移植 2 章 7 題、感染 6 章 8 題、外傷 2 章 6 題）；
// 章數最多的類別（腫瘤、排尿）要挑考古題常出的章節改成高（匯入考古題後自己在章節分頁調）；Ch 1、9、10 幾乎不考 → 低
const STUDY_PRIORITY = { '結石': '高', '移植': '高', '感染': '高', '外傷': '高' };   // 其他類別：中
const STUDY_LOW_CH = [1, 9, 10];
// 舊版預設的優先級（遷移用：只有還是舊預設的章節才改，自己調過的不動）
// 準備順序（前輩經驗的梯隊）：同一級優先的章節先讀投報率高的類別；沒列的算 3
const STUDY_TIER = { '外傷': 1, '結石': 1, '移植': 1, '前列腺疾病含癌症': 2, '腎上腺＆外生殖器腫瘤': 2, '腎臟／輸尿管／膀胱腫瘤': 2, '小兒泌尿': 4 };
const STUDY_OLD_PRIORITY = { '攝護腺癌': '高', 'BPH': '高', '膀胱癌': '高', '腎腫瘤': '高', 'UTUC': '高', '結石': '高', '排尿障礙': '高', '小兒': '中', '男科': '中', '感染': '中', '外傷': '中' };
const STUDY_TZ = 'Asia/Taipei';

// Campbell-Walsh-Wein Urology 目錄（章號｜章名｜主題）：「章節」分頁是空的時候建好
const STUDY_CAMPBELL=[
  '1|Personal and Professional Development of the Urologist|基礎與診斷',
  '2|Evaluation of the Urologic Patient: History and Physical Examination|基礎與診斷',
  '3|Indications and Interpretation of Laboratory Testing|基礎與診斷',
  '4|Urinary Tract Imaging: Basic Principles of Urologic Ultrasonography|基礎與診斷',
  '5|Principles of CT and Radiographic Imaging|基礎與診斷',
  '6|Magnetic Resonance Imaging|基礎與診斷',
  '7|Genitourinary Tract Imaging: Basic Principles of Nuclear Medicine|基礎與診斷',
  '8|Evaluation and Management of Hematuria|基礎與診斷',
  '9|Occupational Health in Urology|手術基本原則',
  '10|Ethics and Informed Consent|手術基本原則',
  '11|Perioperative Care in Urologic Surgery|手術基本原則',
  '12|Fundamentals of Intraoperative Patient Safety|手術基本原則',
  '13|Incisions, Exposure, and Drains|手術基本原則',
  '14|Sutures and Suturing|手術基本原則',
  '15|Lower Urinary Tract Catheterization|手術基本原則',
  '16|Fundamentals of Upper Urinary Tract Drainage|手術基本原則',
  '17|Principles of Urologic Endoscopy|手術基本原則',
  '18|Fundamentals of Laparoscopic and Robotic Urologic Surgery|手術基本原則',
  '19|Energy Modalities in Urology|手術基本原則',
  '20|Complications of Urologic Surgery|手術基本原則',
  '21|Urologic Considerations in Pregnancy|其他',
  '22|Intraoperative Consultations|手術基本原則',
  '23|Assessment of Urologic and Surgical Outcomes|手術基本原則',
  '24|Basic Principles of Immunology and Immunotherapy in Urologic Oncology|基礎與診斷',
  '25|Molecular Genetics and Cancer Biology|基礎與診斷',
  '26|Infections of the Urinary Tract|感染',
  '27|Inflammatory and Pain Conditions of the Lower Genitourinary Tract: Prostatitis and Related Pain Conditions, Orchitis, and Epididymitis|感染',
  '28|Interstitial Cystitis/Bladder Pain Syndrome and Related Disorders|感染',
  '29|Sexually Transmitted Diseases|感染',
  '30|Cutaneous Diseases of the External Genitalia|感染',
  '31|Tuberculosis and Parasitic Infections of the Genitourinary Tract|感染',
  '32|Embryology of the Human Genitourinary Tract|小兒',
  '33|Urologic Aspects of Pediatric Nephrology|小兒',
  '34|Perinatal Urology|小兒',
  '35|Urologic Evaluation of the Child|小兒',
  '36|Pediatric Urogenital Imaging|小兒',
  '37|Infection and Inflammation of the Pediatric Genitourinary Tract|小兒',
  '38|Core Principles of Perioperative Management in Children|小兒',
  '39|Principles of Laparoscopic and Robotic Surgery in Children|小兒',
  '40|Clinical and Urodynamic Evaluation of Lower Urinary Tract Dysfunction in Children|小兒',
  '41|Management Strategies for Vesicoureteral Reflux|小兒',
  '42|Bladder Anomalies in Children|小兒',
  '43|Exstrophy-Epispadias Complex|小兒',
  '44|Prune-Belly Syndrome|小兒',
  '45|Posterior Urethral Valves|小兒',
  '46|Neuromuscular Dysfunction of the Lower Urinary Tract in Children|小兒',
  '47|Functional Disorders of the Bladder and Bowel in Children|小兒',
  '48|Lower Urinary Tract Reconstruction in Children|小兒',
  '49|Anomalies of the Kidney and Collecting System|小兒',
  '50|Renal Dysgenesis and Cystic Disease of the Kidney|小兒',
  '51|Pathophysiology of Urinary Tract Obstruction|小兒',
  '52|Ectopic Ureter, Ureterocele, and Ureteral Anomalies|小兒',
  '53|Surgery of the Ureter in Children: Ureteropelvic Junction, Megaureter, and Vesicoureteral Reflux|小兒',
  '54|Management of Pediatric Kidney Stone Disease|小兒',
  '55|Management of Abnormalities of the External Genitalia in Males|小兒',
  '56|Hypospadias|小兒',
  '57|Etiology, Diagnosis, and Management of the Undescended Testis|小兒',
  '58|Management of Abnormalities of the Genitalia in Girls|小兒',
  '59|Differences of Sexual Development: Etiology, Evaluation, and Medical Management|小兒',
  '60|Surgical Management of Differences of Sexual Differentiation and Cloacal and Anorectal Malformations|小兒',
  '61|Urologic Considerations in Pediatric Renal Transplantation|小兒',
  '62|Pediatric Genitourinary Trauma|小兒',
  '63|Pediatric Urologic Oncology: Renal and Adrenal|小兒',
  '64|Pediatric Urologic Oncology: Pelvis, Bladder, Testis, and Genitalia|小兒',
  '65|Adolescent and Transitional Urology|小兒',
  '66|Surgical, Radiographic, and Endoscopic Anatomy of the Male Reproductive System|男科',
  '67|Male Reproductive Physiology|男科',
  '68|Integrated Men\'s Health: Androgen Deficiency, Cardiovascular Risk, and Metabolic Syndrome|男科',
  '69|Male Infertility|男科',
  '70|Surgical Management of Male Infertility|男科',
  '71|Physiology of Penile Erection and Pathophysiology of Erectile Dysfunction|男科',
  '72|Evaluation and Management of Erectile Dysfunction|男科',
  '73|Priapism|男科',
  '74|Disorders of Male Orgasm and Ejaculation|男科',
  '75|Surgery for Erectile Dysfunction|男科',
  '76|Diagnosis and Management of Peyronie Disease|男科',
  '77|Sexual Function and Dysfunction in the Female|男科',
  '78|Surgical, Radiographic, and Endoscopic Anatomy of the Retroperitoneum|睪丸／陰莖／腎上腺腫瘤',
  '79|Neoplasms of the Testis|睪丸／陰莖／腎上腺腫瘤',
  '80|Surgery of Testicular Tumors|睪丸／陰莖／腎上腺腫瘤',
  '81|Minimally Invasive Retroperitoneal Lymph Node Dissection|睪丸／陰莖／腎上腺腫瘤',
  '82|Tumors of the Penis|睪丸／陰莖／腎上腺腫瘤',
  '83|Tumors of the Urethra|睪丸／陰莖／腎上腺腫瘤',
  '84|Inguinal Node Dissection|睪丸／陰莖／腎上腺腫瘤',
  '85|Benign Disorders of the Penis and Urethra|男科',
  '86|Urethral Stricture Disease|男科',
  '87|Surgery of the Scrotum and Seminal Vesicles|男科',
  '88|Surgical, Radiologic, and Endoscopic Anatomy of the Kidney and Ureter|腎生理與梗阻',
  '89|Physiology and Pharmacology of the Renal Pelvis and Ureter|腎生理與梗阻',
  '90|Fundamentals of Nephrology|腎生理與梗阻',
  '91|Renal Transplantation|移植',
  '92|Urologic Complications of Renal Transplantation|移植',
  '93|Management of Upper Urinary Tract Obstruction|腎生理與梗阻',
  '94|Upper Urinary Tract Trauma|外傷',
  '95|Urinary Lithiasis: Etiology, Epidemiology, and Pathogenesis|結石',
  '96|Acute Care of Urinary Lithiasis|結石',
  '97|Surgical Management of Ureteral Calculi|結石',
  '98|Surgical Management of Upper Urinary Tract Calculi|結石',
  '99|Prevention of Urinary Stone Disease|結石',
  '100|Lower Urinary Tract Calculi|結石',
  '101|Surgical, Radiographic, and Endoscopic Anatomy of the Female Pelvis|排尿障礙',
  '102|Surgical, Radiographic, and Endoscopic Anatomy of the Male Pelvis|排尿障礙',
  '103|Physiology and Pharmacology of the Bladder and Urethra|排尿障礙',
  '104|Pathophysiology and Classification of Lower Urinary Tract Dysfunction|排尿障礙',
  '105|Evaluation and Management of Women With Urinary Incontinence and Pelvic Organ Prolapse|排尿障礙',
  '106|Evaluation and Management of Males With Urinary Incontinence|排尿障礙',
  '107|Urodynamic and Videourodynamic Evaluation of the Lower Urinary Tract|排尿障礙',
  '108|Urinary Incontinence and Pelvic Prolapse: Epidemiology and Pathophysiology|排尿障礙',
  '109|Neuromuscular Dysfunction of the Lower Urinary Tract|排尿障礙',
  '110|Overactive Bladder|排尿障礙',
  '111|Underactive Detrusor|排尿障礙',
  '112|Nocturia|排尿障礙',
  '113|Pharmacologic Management of Lower Urinary Tract Storage and Emptying Failure|排尿障礙',
  '114|Conservative Management of Urinary Incontinence|排尿障礙',
  '115|Electrical Stimulation and Neuromodulation in Storage and Emptying Failure|排尿障礙',
  '116|Retropubic Suspension Surgery for Incontinence in Females|排尿障礙',
  '117|Vaginal and Abdominal Reconstructive Surgery for Pelvic Organ Prolapse|排尿障礙',
  '118|Slings: Autologous, Biologic, Synthetic, and Mid-Urethral|排尿障礙',
  '119|Genitourinary Complications of Mesh and Their Repair|排尿障礙',
  '120|Aging and Geriatric Urology|排尿障礙',
  '121|Urinary Tract Fistulae|排尿障礙',
  '122|Bladder and Female Urethral Diverticula|排尿障礙',
  '123|Surgical Procedures for Sphincteric Incontinence in the Male|排尿障礙',
  '124|Bladder Surgery for Benign Disease|其他',
  '125|Genital and Lower Urinary Tract Trauma|外傷',
  '126|Management and Considerations in Transgender and Nonbinary Individuals|其他',
  '127|Male-to-Female Gender-Affirming Surgery: Vaginoplasty|其他',
  '128|Special Urologic Considerations in Transmasculine Individuals|其他',
  '129|Tumors of the Urinary Bladder|膀胱癌',
  '130|Management Strategies for Non-Muscle-Invasive Bladder Cancer|膀胱癌',
  '131|Management of Muscle-Invasive and Metastatic Bladder Cancer|膀胱癌',
  '132|Surgical Management of Bladder Cancer|膀胱癌',
  '133|Use of Intestinal Segments in Urinary Diversion|膀胱癌',
  '134|Continent Urinary Diversion|膀胱癌',
  '135|Minimally Invasive Urinary Diversion|膀胱癌',
  '136|Benign Renal Tumors|腎腫瘤',
  '137|Malignant Renal Tumors|腎腫瘤',
  '138|Urothelial Tumors of the Upper Urinary Tract and Ureter|UTUC',
  '139|Surgical Management of Upper Urinary Tract Urothelial Tumors|UTUC',
  '140|Retroperitoneal Tumors|腎腫瘤',
  '141|Contemporary Open Surgery of the Kidney|腎腫瘤',
  '142|Laparoscopic and Robotic Surgery of the Kidney|腎腫瘤',
  '143|Focal Therapy for Renal Tumors|腎腫瘤',
  '144|Treatment of Advanced Renal Cell Carcinoma|腎腫瘤',
  '145|Surgical and Radiographic Anatomy of the Adrenals|睪丸／陰莖／腎上腺腫瘤',
  '146|Pathophysiology, Evaluation, and Medical Management of Adrenal Disorders|睪丸／陰莖／腎上腺腫瘤',
  '147|Surgery of the Adrenal Glands|睪丸／陰莖／腎上腺腫瘤',
  '148|Anatomy and Development of the Prostate|BPH',
  '149|Benign Prostatic Hyperplasia: Etiology, Pathophysiology, Epidemiology, and Natural History|BPH',
  '150|Evaluation and Nonsurgical Management of Benign Prostatic Hyperplasia|BPH',
  '151|Minimally Invasive and Endoscopic Management of Benign Prostatic Hyperplasia|BPH',
  '152|Simple Prostatectomy: Open, Laparoscopic, and Robotic Approaches|BPH',
  '153|Epidemiology, Etiology, and Prevention of Prostate Cancer|攝護腺癌',
  '154|Prostate Cancer Biomarkers|攝護腺癌',
  '155|Prostate Biopsy: Techniques and Imaging|攝護腺癌',
  '156|Pathology of Prostatic Neoplasia|攝護腺癌',
  '157|Diagnosis and Staging of Prostate Cancer|攝護腺癌',
  '158|Active Management Strategies for Localized Prostate Cancer|攝護腺癌',
  '159|Active Surveillance of Prostate Cancer|攝護腺癌',
  '160|Open Radical Prostatectomy|攝護腺癌',
  '161|Laparoscopic and Robotic-Assisted Laparoscopic Radical Prostatectomy|攝護腺癌',
  '162|Radiation Therapy for Prostate Cancer|攝護腺癌',
  '163|Focal Therapy of Prostate Cancer|攝護腺癌',
  '164|Treatment of Locally Advanced Prostate Cancer|攝護腺癌',
  '165|Management of Recurrent and Newly Metastatic Prostate Cancer|攝護腺癌',
  '166|Management of Castration-Resistant Prostate Cancer|攝護腺癌'
];
// ---------- 純函式（node test/study-test.js 直接測） ----------

// 日期統一成 yyyy-MM-dd（試算表讀出來可能是 Date）
function studyD_(v) {
  if (v instanceof Date || (v && typeof v.getTime === 'function' && !isNaN(v.getTime()))) return new Date(v.getTime() + 8 * 36e5).toISOString().slice(0, 10);
  const s = String(v == null ? '' : v).trim();
  const m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
  return m ? `${m[1]}-${m[2].padStart(2, '0')}-${m[3].padStart(2, '0')}` : '';
}
function studyAddDays_(d, n) {
  const t = Date.parse(studyD_(d) + 'T00:00:00Z') + n * 864e5;
  return new Date(t).toISOString().slice(0, 10);
}
function studyDiff_(a, b) {   // b − a（天）
  return Math.round((Date.parse(studyD_(b) + 'T00:00:00Z') - Date.parse(studyD_(a) + 'T00:00:00Z')) / 864e5);
}
function studyYes_(v) { return v === true || /^(true|是|v|✓|✔|y|yes|1)$/i.test(String(v == null ? '' : v).trim()); }

// Leitner：答對盒號 +1（最多 6），下次＝今天＋間隔；答錯歸 1，明天再出
function studyNext_(st, correct, today) {
  const s = st || { box: 0, n: 0, ok: 0 };
  const box = correct ? Math.min(6, (+s.box || 0) + 1) : 1;
  return { box: box, next: studyAddDays_(today, correct ? STUDY_BOX_DAYS[box] : 1), n: (+s.n || 0) + 1, ok: (+s.ok || 0) + (correct ? 1 : 0) };
}

function studySettings_(row) {
  const r = row || [];
  const num = (v, d) => (+v > 0 ? Math.round(+v) : d);
  let w = {};
  try { w = r[5] ? JSON.parse(r[5]) : {}; } catch (e) { w = {}; }
  return { examDate: studyD_(r[0]) || STUDY_DEFAULTS.examDate, daily: num(r[1], STUDY_DEFAULTS.daily), newMax: num(r[2], STUDY_DEFAULTS.newMax),
    mockN: num(r[3], STUDY_DEFAULTS.mockN), mockSec: num(r[4], STUDY_DEFAULTS.mockSec), weights: w && typeof w === 'object' ? w : {},
    oralMin: Math.max(3, Math.min(60, num(r[6], STUDY_DEFAULTS.oralMin))), oralN: Math.max(1, Math.min(5, num(r[7], STUDY_DEFAULTS.oralN))), oralEx: num(r[8], 1) === 2 ? 2 : 1, cardNew: Math.min(200, num(r[9], STUDY_DEFAULTS.cardNew)) };
}

// 試算表列 → 物件
function studyQ_(r) {
  let opts = [];
  try { opts = JSON.parse(r[6] || '[]'); } catch (e) { opts = []; }
  return { id: String(r[0] || ''), type: String(r[1] || '').trim(), ch: +r[2] || 0, chName: String(r[3] || ''), topic: String(r[4] || ''), q: studyFixText_(r[5]),
    opts: Array.isArray(opts) ? opts.map(studyFixText_) : [], ans: String(r[7] || '').trim().toUpperCase(), exp: String(r[8] || ''), pg: +r[9] || 0,
    ansRaw: String(r[7] || '').trim(), src: String(r[10] || ''), status: String(r[12] || '啟用').trim() || '啟用',
    year: String(r[14] || '').trim(), no: +r[15] || 0, zone: String(r[16] || '').trim(), seen: String(r[17] == null ? '' : r[17]).split(/[,，\s]+/).filter(Boolean), disputed: studyYes_(r[18]), owner: String(r[19] || '').trim().toLowerCase() };
}
// 這個人看得到的題目：公用題庫（擁有者空白）＋自己上傳的個人題庫。別人上傳的題目永遠看不到
function studyQs_(ss, email) {
  const me = em_(email);
  return studyTab_(ss, '題目').rows.map(studyQ_).filter(q => q.id && (!q.owner || q.owner === me));
}
function studyCh_(r) {
  const ch = +r[0] || 0;
  return { ch: ch, name: String(r[1] || ''), topic: String(r[2] || ''), pri: String(r[3] || '低').trim() || '低', read: studyYes_(r[4]), anki: studyYes_(r[5]), link: String(r[8] || '').trim() || studyChNotionUrl_(ch), doneOn: studyD_(r[9]) };
}
// 章節沒填「筆記連結」時，連到 Notion 知識庫（Campbell 目錄頁底下的「Ch N : …」頁）；沒設定 Notion 就空白
let studyNchMem_ = null;
function studyChNotionUrl_(ch) {
  if (!ch) return '';
  if (studyNchMem_ === null) {
    studyNchMem_ = {};
    try { if (studyProp_('STUDY_NOTION_TOKEN') && studyProp_('STUDY_NOTION_ROOT')) studyNchMem_ = studyNotionChapters_(); } catch (e) { console.log('Notion 章節目錄讀不到', e); }
  }
  const id = studyNchMem_[ch];
  return id ? 'https://www.notion.so/' + id : '';
}
// 題目的主題：章節分頁的主題（12 類）優先，沒有才用題目自己的（舊的細分主題轉成 12 類）
function studyTopic_(q, chMap) {
  const c = chMap && chMap[q.ch];
  const f = String(q.topic || '').split(/[、,，]/)[0];
  return (c && c.topic) || STUDY_TOPIC_MAP[f] || f || '手術及併發症';
}
function studyUsable_(q) { return q.type === 'mcq' && q.opts.length >= 2 && /^[A-E](\/[A-E]){0,3}$/.test(q.ans) && ['暫停', '待查', '待審'].indexOf(q.status) < 0; }

// 洗牌（rand 可換成固定的，測試用）
function studyShuffle_(a, rand) {
  const r = rand || Math.random;
  const x = a.slice();
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = x[i]; x[i] = x[j]; x[j] = t; }
  return x;
}

// 近 14 天某一類的作答數低於它在考試比例（STUDY_CATS 題數 ÷ 120）的一半，就算「缺的類別」。
// recent：{主題: 近 14 天作答數}；沒有作答紀錄（總數 0）時不判斷
function studyStarved_(recent, chMap, qs) {
  const r = recent || {};
  const tot = Object.keys(r).reduce((a, k) => a + r[k], 0);
  const out = {};
  if (!tot) return out;
  STUDY_CATS.forEach(c => { if ((r[c[0]] || 0) / tot < (c[1] / 120) / 2) out[c[0]] = true; });
  return out;
}

// 個人設定：全科共用的「設定」＋自己在計畫分頁填的考試日期（mine: true）
function studyMySet_(ss, email) {
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
  const r = studyTab_(ss, '計畫').rows.find(x => em_(x[0]) === email), d = r ? studyD_(r[4]) : '';
  return d ? Object.assign(set, { examDate: d, mine: true }) : set;
}

// 考前衝刺：考前 90 天起複習間隔最長只到「剩下天數的 1/3」；最後 30 天是總複習，做過的每一題都再排一次。
// 不在衝刺期（或考完了）回傳 null。只在出題時換算，不改「狀態」分頁記的日期，考試日期改了馬上照新的算。
const STUDY_SPRINT = 90, STUDY_FINAL = 30, STUDY_FINAL_MAX = 60;   // 總複習每天最多加幾題
function studySprint_(today, exam) {
  const days = exam ? studyDiff_(today, exam) : 0;
  if (!(days > 0 && days <= STUDY_SPRINT)) return null;
  return { days: days, final: days <= STUDY_FINAL, from: studyAddDays_(exam, -STUDY_FINAL), cap: Math.max(1, Math.ceil(days / 3)) };
}

// 今日題目：到期的舊題（最多 每日題數）＋新題（最多 每日新題上限）；今天已經做過的扣掉
// o：{ qs, st: {id: 狀態}, ch: {章號: 章節}, set, today, log: 今天「每日」模式作答的題目 id（可重複）, rand, topic }
function studyPlan_(o) {
  const set = o.set || studySettings_([]);
  const st = o.st || {};
  const cnt = {};
  (o.log || []).forEach(id => { cnt[id] = (cnt[id] || 0) + 1; });
  const doneIds = Object.keys(cnt);
  const newDone = doneIds.filter(id => st[id] && (+st[id].n || 0) <= cnt[id]).length;   // 第一次作答就在今天＝今天的新題
  const oldDone = doneIds.length - newDone;
  const pool = (o.qs || []).filter(studyUsable_).filter(q => !cnt[q.id] && (!o.topic || studyTopic_(q, o.ch) === o.topic));
  const sp = o.topic || o.one ? null : studySprint_(o.today, set.examDate);
  const last = id => studyAddDays_(st[id].next, -(STUDY_BOX_DAYS[+st[id].box || 0] || 1));   // 上次做的日期＝下次日期－間隔
  const next = {};
  pool.forEach(q => { const s = st[q.id]; if (!s) return; next[q.id] = studyD_(s.next);
    if (sp && !sp.final && next[q.id]) { const c = studyAddDays_(last(q.id), sp.cap); if (c < next[q.id]) next[q.id] = c; } });
  const due0 = pool.filter(q => st[q.id] && next[q.id] <= o.today)
    .sort((a, b) => (next[a.id] < next[b.id] ? -1 : next[a.id] > next[b.id] ? 1 : (+st[a.id].box || 0) - (+st[b.id].box || 0)));
  let due = due0, oldMax = set.daily, sprint = null;
  if (sp && sp.final) {   // 總複習：總複習開始後還沒再做過的，平均分到剩下的每一天，最不熟的先
    const acc = q => (+st[q.id].n ? (+st[q.id].ok || 0) / st[q.id].n : 0);
    const F = pool.filter(q => st[q.id] && st[q.id].next && last(q.id) < sp.from).sort((a, b) => (+st[a.id].box || 0) - (+st[b.id].box || 0) || acc(a) - acc(b));
    const need = Math.ceil((F.length + oldDone) / sp.days), quota = Math.min(STUDY_FINAL_MAX, need);
    const inF = {}; F.forEach(q => { inF[q.id] = 1; });
    due = F.slice(0, Math.max(0, quota - oldDone)).concat(due0.filter(q => !inF[q.id]));
    oldMax = set.daily + quota;
    sprint = { final: true, days: sp.days, left: F.length, quota: quota, over: need > quota };
  } else if (sp) {        // 間隔縮短會多出到期題：積太多時每天最多做到平常的 2 倍
    oldMax = Math.max(set.daily, Math.min(set.daily * 2, Math.ceil((due.length + oldDone) / 7)));
    sprint = { final: false, days: sp.days, cap: sp.cap, from: sp.from, quota: oldMax };
  }
  const tier = q => { const c = (o.ch || {})[q.ch]; if (!c || !c.read) return 2; return c.pri === '高' ? 0 : c.pri === '中' ? 1 : 2; };
  // 新題挑選（規格 5.2）：①至少一半來自考古題（區段＝考古題，或出現年度 ≥ 2 次）②近 14 天作答太少的類別優先 ③已讀且優先級高的章節優先 ④同級隨機
  const starved = studyStarved_(o.recent, o.ch, o.qs);
  const isExam = q => q.zone === '考古題' || (q.seen || []).length >= 2;
  const rank = q => (starved[studyTopic_(q, o.ch)] ? 0 : 3) + tier(q);
  const cand = studyShuffle_(pool.filter(q => !st[q.id]), o.rand).sort((a, b) => rank(a) - rank(b));
  const newLeft0 = Math.max(0, set.newMax - newDone);
  const examFirst = cand.filter(isExam).slice(0, Math.ceil(newLeft0 / 2));
  const taken = {};
  examFirst.forEach(q => { taken[q.id] = 1; });
  const freshAll = examFirst.concat(cand.filter(q => !taken[q.id]));
  const oldLeft = Math.max(0, oldMax - oldDone);
  const newLeft = Math.max(0, set.newMax - newDone);
  return { due: due.slice(0, oldLeft), fresh: freshAll.slice(0, newLeft), dueTotal: due.length, freshTotal: freshAll.length, doneToday: doneIds.length, newDone: newDone, oldDone: oldDone, sprint: sprint };
}

// 連續天數：每日分頁有作答或勾了 Anki 的日子；今天還沒做就從昨天算起；漏一天有值班保護（studyRun_）
function studyStreak_(days, today) {
  const on = d => { const x = days[d]; return !!x && ((+x.n || 0) > 0 || !!x.anki); };
  return studyRun_(Object.keys(days || {}).filter(on), today).cur;
}
// 連續天數＋值班保護：只漏一天、而且 7 天內沒用過保護，就不會斷（漏的那天不算進天數）。
// 回傳 cur 目前連續、max 最長、at {日期: 當天連續幾天}、shields 用掉保護的日期、ready 保護現在能不能用
function studyRun_(dates, today) {
  const at = {}, shields = [];
  let n = 0, max = 0, prev = '';
  const free = miss => !shields.length || studyDiff_(shields[shields.length - 1], miss) >= 7;
  dates.filter(d => d && d <= today).sort().forEach(d => {
    const gap = prev ? studyDiff_(prev, d) : 0, miss = prev ? studyAddDays_(prev, 1) : '';
    if (gap === 1) n++;
    else if (gap === 2 && free(miss)) { n++; shields.push(miss); }
    else n = 1;
    prev = d; at[d] = n; max = Math.max(max, n);
  });
  const y = studyAddDays_(today, -1);
  let cur = prev && (prev === today || prev === y) ? n : 0;
  if (prev && prev === studyAddDays_(today, -2) && free(y)) { cur = n; shields.push(y); }
  return { cur: cur, max: max, at: at, shields: shields, ready: free(today) };
}

function studyDefaultPri_(ch, topic) { return STUDY_LOW_CH.indexOf(ch) >= 0 ? '低' : (STUDY_PRIORITY[topic] || '中'); }
// 舊版章節分頁（17 種細分主題）→ 12 類。回傳 {rows, changed}；優先級只有還是舊預設值才改
function studyMigrateChapters_(rows) {
  let changed = 0;
  const out = rows.map(r => {
    const old = String(r[2] || '');
    const nt = STUDY_TOPIC_MAP[old];
    if (!nt) return r;
    const x = r.slice();
    const oldPri = STUDY_LOW_CH.indexOf(+r[0]) >= 0 ? '低' : (STUDY_OLD_PRIORITY[old] || '低');
    x[2] = nt;
    if (String(r[3] || '').trim() === oldPri) x[3] = studyDefaultPri_(+r[0], nt);
    changed++;
    return x;
  });
  return { rows: out, changed: changed };
}

// Campbell 目錄 → 章節分頁的列
function studyCampbellRows_() {
  return STUDY_CAMPBELL.map(l => {
    const p = l.split('|');
    const tp = STUDY_TOPIC_MAP[p[2]] || p[2];
    return [+p[0], p[1], tp, studyDefaultPri_(+p[0], tp), false, false, '', '', '', ''];
  });
}

// ---------- 試算表 ----------

function studySS_() {
  const id = PropertiesService.getScriptProperties().getProperty('STUDY_SHEET_ID');
  if (!id) throw new Error('還沒設定題庫試算表（指令碼屬性 STUDY_SHEET_ID）');
  const ss = SpreadsheetApp.openById(id);
  studyEnsure_(ss);
  return ss;
}

// 缺少的分頁與標題列補上；章節分頁是空的就依 Campbell 目錄建好；設定分頁放預設值（6 小時檢查一次）
// 快取鍵含分頁結構的長度：程式新增分頁或欄位後，自動更新上線就會馬上補，不用等 6 小時或手動執行 studySetup
function studyOkKey_(id) { return 'study:ok:' + id + ':' + JSON.stringify(STUDY_TABS).length; }
function studyEnsure_(ss) {
  const C = CacheService.getScriptCache();
  if (C.get(studyOkKey_(ss.getId()))) return;
  Object.keys(STUDY_TABS).forEach(t => {
    const H = STUDY_TABS[t];
    const sh = ss.getSheetByName(t) || ss.insertSheet(t);
    const cur = sh.getLastRow() ? sh.getRange(1, 1, 1, H.length).getValues()[0] : [];
    if (H.some((h, i) => String(cur[i] || '') !== h)) {
      sh.getRange(1, 1, 1, H.length).setValues([H]).setFontWeight('bold');
      sh.setFrozenRows(1);
    }
    if (t === '章節' && sh.getLastRow() < 2) {
      const rows = studyCampbellRows_();
      sh.getRange(2, 1, rows.length, H.length).setValues(rows);
      sh.getRange(2, 5, rows.length, 2).insertCheckboxes();
    } else if (t === '章節') {
      const cur2 = sh.getRange(2, 1, sh.getLastRow() - 1, H.length).getValues();
      const M = studyMigrateChapters_(cur2);
      if (M.changed) sh.getRange(2, 3, M.rows.length, 2).setValues(M.rows.map(r => [r[2], r[3]]));
    }
    if (t === '設定' && sh.getLastRow() < 2) {
      const D = STUDY_DEFAULTS;
      sh.getRange(2, 1, 1, H.length).setValues([[D.examDate, D.daily, D.newMax, D.mockN, D.mockSec, D.weights, D.oralMin, D.oralN, D.oralEx, D.cardNew]]);
    }
  });
  C.put(studyOkKey_(ss.getId()), '1', 21600);
}

// 只讀的 API（今日、計畫、遊戲化）同一次請求裡同一個分頁只讀一次：今日題目原本「章節」「計畫」「作答」各讀兩三次，每次 0.2–1 秒
// 會寫入的動作不開（寫完再讀要讀到新的）；studyApi_ 每次請求開頭重設
let studyMemo_ = null;
const STUDY_MEMO_OPS = { today: 1, plan: 1, game: 1 };
function studyTab_(ss, t) {
  const mk = 'tab:' + t;
  if (studyMemo_ && studyMemo_[mk]) return studyMemo_[mk];
  const R = studyTabRead_(ss, t);
  if (studyMemo_) studyMemo_[mk] = R;
  return R;
}
function studyTabRead_(ss, t) {
  const sh = ss.getSheetByName(t);
  const n = sh.getLastRow();
  const w = STUDY_TABS[t].length;
  return { sh: sh, rows: n > 1 ? sh.getRange(2, 1, n - 1, w).getValues() : [] };
}
// 只讀最後 max 列（作答紀錄會越來越多）
function studyTail_(ss, t, max) {
  const mk = 'tail:' + t + ':' + max;
  if (studyMemo_ && studyMemo_[mk]) return studyMemo_[mk];
  const R = studyTailRead_(ss, t, max);
  if (studyMemo_) studyMemo_[mk] = R;
  return R;
}
function studyTailRead_(ss, t, max) {
  const sh = ss.getSheetByName(t);
  const n = sh.getLastRow();
  const from = Math.max(2, n - max + 1);
  return n >= from ? sh.getRange(from, 1, n - from + 1, STUDY_TABS[t].length).getValues() : [];
}

function studyToday_() { return Utilities.formatDate(new Date(), STUDY_TZ, 'yyyy-MM-dd'); }
function studyNow_() { return Utilities.formatDate(new Date(), STUDY_TZ, 'yyyy-MM-dd HH:mm:ss'); }

function studyUser_(sess) {
  const e = sessEmail_(sess);
  if (!e) throw new Error('auth');
  return em_(e);
}

// ---------- 外院帳號（不是科內帳號）的限制 ----------
// 科內＝核可帳號、管理員、STUDY_USERS；其他登入的帳號都能讀書，但不能動全科共用的資料
let studyInMem_ = {};
function studyInside_(email) {
  const k = em_(email);
  if (!(k in studyInMem_)) { try { studyUser_ok_(k); studyInMem_[k] = true; } catch (e) { studyInMem_[k] = false; } }
  return studyInMem_[k];
}
// 外院帳號的章節「已讀」記在自己的「計畫」列第 4 欄（JSON {章號: 讀完日期}），不改全科共用的章節分頁
function studyMyRead_(ss, email) {
  const g = studyTab_(ss, '計畫').rows.find(r => em_(r[0]) === email) || [];
  try { const m = JSON.parse(String(g[3] || '') || '{}'); return m && typeof m === 'object' ? m : {}; } catch (e) { return {}; }
}
function studyMyChs_(ss, email, chs) {
  if (studyInside_(email)) return chs;
  const m = studyMyRead_(ss, email);
  return chs.map(c => Object.assign({}, c, { read: !!m[c.ch], doneOn: m[c.ch] || '' }));
}
// 外院帳號的 AI 次數：每天 STUDY_OUT_AI 次（預設 30；AI 費用由管理者付）。科內帳號不限
function studyAiTick_(email) {
  if (studyInside_(email)) return;
  const max = +(PropertiesService.getScriptProperties().getProperty('STUDY_OUT_AI') || 30);
  const C = CacheService.getScriptCache(), k = 'study:ai:' + studyToday_() + ':' + em_(email);
  const n = +(C.get(k) || 0);
  if (n >= max) throw new Error('今天的 AI 次數用完了（外院帳號每天 ' + max + ' 次），明天再試');
  C.put(k, String(n + 1), 21600);
}

// 讀出這個使用者算今日題目需要的資料
function studyLoad_(ss, email, today) {
  const qs = studyQs_(ss, email);
  const chMap = {};
  studyMyChs_(ss, email, studyTab_(ss, '章節').rows.map(studyCh_)).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const st = {};
  studyTab_(ss, '狀態').rows.forEach(r => { if (em_(r[0]) === email) st[String(r[1])] = { box: +r[2] || 0, next: studyD_(r[3]), n: +r[4] || 0, ok: +r[5] || 0 }; });
  const set = studyMySet_(ss, email);
  const days = {};
  studyTab_(ss, '每日').rows.forEach(r => { if (em_(r[1]) === email) days[studyD_(r[0])] = { n: +r[2] || 0, acc: +r[3] || 0, anki: studyYes_(r[4]), min: +r[5] || 0, note: String(r[6] || '') }; });
  const mine = studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email);
  const log = mine.filter(r => studyD_(r[0]) === today && String(r[3]) === '每日').map(r => String(r[2]));
  const qMap = {};
  qs.forEach(q => { qMap[q.id] = q; });
  const since = studyAddDays_(today, -13), recent = {};
  mine.forEach(r => { if (studyD_(r[0]) < since) return; const q = qMap[String(r[2])]; if (!q) return; const tp = studyTopic_(q, chMap); recent[tp] = (recent[tp] || 0) + 1; });
  return { qs: qs, ch: chMap, st: st, set: set, days: days, log: log, today: today, recent: recent };
}

function studyItem_(q, chMap) {
  const c = chMap[q.ch];
  return { id: q.id, ch: q.ch, chName: q.chName || (c && c.name) || '', topic: studyTopic_(q, chMap), q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, pg: q.pg, src: q.src, link: (c && c.link) || '', seen: q.seen, zone: q.zone };
}

// ---------- API ----------

function studyApi_(b) {
  const op = String(b.action || '').replace(/^study\./, '');
  studyMemo_ = STUDY_MEMO_OPS[op] ? {} : null;
  try { return studyApiRun_(b, op); } finally { studyMemo_ = null; }
}
function studyApiRun_(b, op) {
  studyInMem_ = {};
  const email = studyUser_(b.sess);
  if ((op === 'cardGen' || op === 'cardChs' || op === 'cardNote') && !studyInside_(email)) throw new Error('AI 出卡會加進全科共用的卡片，只開放科內帳號');
  if (op === 'oral' || op === 'caseGen' || op === 'qgen' || op === 'classify' || op === 'hlCard') studyAiTick_(email);
  if (op === 'today') return studyTodayApi_(email, b);
  if (op === 'answer') return studyAnswer_(email, b);
  if (op === 'guess') return studyGuess_(email, b);
  if (op === 'flag') return studyFlag_(email, b);
  if (op === 'anki') return studyAnki_(email, b);
  if (op === 'progress') return studyProgressApi_(email);
  if (op === 'mock') return studyMockStart_(email, b);
  if (op === 'mockSubmit') return studyMockSubmit_(email, b);
  if (op === 'mockInfo') return studyMockInfo_(email);
  if (op === 'explain') return studyExplain_(email, b);
  if (op === 'classify') return studyClassify_(email, b);
  if (op === 'wrong') return studyWrong_(email, b);
  if (op === 'note') return studyNote_(email, b);
  if (op === 'related') return studyRelated_(email, b);
  if (op === 'mnemos') return studyMnemos_(email);
  if (op === 'plan') return studyPlanApi_(email);
  if (op === 'read') return studyReadApi_(email, b);
  if (op === 'planSet') return studyPlanSet_(email, b);
  if (op === 'bank') return studyBankInfo_(email);
  if (op === 'img') return studyImgNext_(email, b);
  if (op === 'imgPic') return studyImgPic_(email, b);
  if (op === 'imgAnswer') return studyImgAnswer_(email, b);
  if (op === 'upload') return studyUpload_(email, b);
  if (op === 'qgen') return studyQGen_(email, b);
  if (op === 'qdrafts') return studyQDrafts_(email);
  if (op === 'qdecide') return studyQDecide_(email, b);
  if (op === 'bankDelete') return studyBankDelete_(email, b);
  if (op === 'oral') return studyOralStart_(email, b);
  if (op === 'oralAnswer') return studyOralAnswer_(email, b);
  if (op === 'oralEnd') return studyOralEnd_(email, b);
  if (op === 'oralFeedback') return studyOralFeedback_(email, b);
  if (op === 'oralInfo') return studyOralInfo_(email);
  if (op === 'cases') return studyCasesApi_(email);
  if (op === 'caseGen') return studyCaseGen_(email, b);
  if (op === 'caseSet') return studyCaseSet_(email, b);
  if (op === 'cards') return studyCardsApi_(email, b);
  if (op === 'cardCands') return studyCardCands_(email, b);
  if (op === 'cardDecide') return studyCardDecide_(email, b);
  if (op === 'cardReview') return studyCardReview_(email, b);
  if (op === 'cardChs') return studyCardChs_(email);
  if (op === 'cardGen') return studyCardGen_(email, b);
  if (op === 'cardNote') return studyNoteCardApi_(email, b);
  if (op === 'noteRead') return studyNoteRead_(email, b);
  if (op === 'hlList') return studyHlList_(email);
  if (op === 'hlSave') return studyHlSave_(email, b);
  if (op === 'hlDelete') return studyHlDelete_(email, b);
  if (op === 'hlCard') return studyHlCard_(email, b);
  if (op === 'kbList') return studyKbList_(email, b);
  if (op === 'cardTag') return studyCardTag_(email, b);
  if (op === 'cardSave') return studyCardSave_(email, b);
  if (op === 'cardDelete') return studyCardDelete_(email, b);
  if (op === 'game') return studyGameApi_(email);
  if (op === 'news') return studyNewsApi_();
  if (op === 'focus') return studyFocusApi_(email);
  if (op === 'focusTick') return studyFocusTick_(email, b);
  throw new Error('未知的動作：' + op);
}

function studyTodayApi_(email, b) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const ch = D.ch[+b.ch] ? +b.ch : 0, topic = !ch && b.topic ? String(b.topic) : '';
  let set = D.set, qs = D.qs;
  // 只練一章（Notion 筆記的「✏️ 練這章的模擬題」）：這章的題目＋自己請 AI 出、還沒核對的（待審；只在這裡練得到，不進每日練習和模考）
  if (ch) qs = D.qs.filter(q => q.ch === ch).map(q => (q.status === '待審' && q.owner === em_(email) ? Object.assign({}, q, { status: '啟用', draft: 1 }) : q));
  if (topic || ch) {   // 「去練這個主題」：不受每日題數限制，再多出 20 題舊題＋10 題新題
    const p0 = studyPlan_({ qs: [], st: D.st, set: D.set, today: today, log: D.log });
    set = Object.assign({}, D.set, { daily: p0.oldDone + 20, newMax: p0.newDone + 10 });
  }
  const plan = studyPlan_({ qs: qs, st: D.st, ch: D.ch, set: set, today: today, log: D.log, topic: topic, one: ch, recent: D.recent });
  const day = D.days[today] || {};
  const items = plan.due.map(q => Object.assign(studyItem_(q, D.ch), { box: D.st[q.id].box, draft: q.draft }))
    .concat(plan.fresh.map(q => Object.assign(studyItem_(q, D.ch), { box: 0, isNew: 1, draft: q.draft })));
  return {
    today: today, email: email, inside: studyInside_(email),
    exam: { date: D.set.examDate, days: studyDiff_(today, D.set.examDate) }, sprint: plan.sprint,
    streak: studyStreak_(D.days, today),
    anki: !!day.anki, minutes: day.min || 0, note: day.note || '',
    done: day.n || 0, acc: day.acc || 0,
    dueTotal: plan.dueTotal, freshTotal: plan.freshTotal, items: items,
    bank: D.qs.filter(studyUsable_).length, topic: topic,
    chap: ch ? { ch: ch, name: D.ch[ch].name, link: D.ch[ch].link, topic: studyTopic_({ ch: ch }, D.ch), all: qs.filter(studyUsable_).length } : null,
    week: studyWeekBrief_(studyPlanLoad_(ss, email, today, D))
  };
}

function studyLock_(f) {
  const L = LockService.getScriptLock();
  L.waitLock(20000);
  try { return f(); } finally { L.releaseLock(); }
}

// 作答：寫「作答」、更新「狀態」與「每日」
function studyAnswer_(email, b) {
  const id = String(b.id || '');
  const choice = String(b.choice || '').trim().toUpperCase().slice(0, 1);
  const mode = b.mode === '模考' ? '模考' : '每日';
  const sec = Math.max(0, Math.min(3600, Math.round(+b.sec || 0)));
  if (!id) throw new Error('沒有題目 id');
  return studyLock_(() => {
    const ss = studySS_();
    const today = studyToday_();
    const q = studyQs_(ss, email).find(x => x.id === id);
    if (!q) throw new Error('找不到這題（可能已被刪除）');
    const correct = studyRight_(choice, q.ans);
    ss.getSheetByName('作答').appendRow([studyNow_(), email, id, mode, choice, correct ? '對' : '錯', sec]);
    const st = studySaveState_(ss, email, id, correct, today, correct && b.guess === true);
    if (mode === '每日') studyDayRecount_(ss, email, today);
    return { correct: correct, ans: q.ans, box: st.box, next: st.next };
  });
}

// 「其實是猜的」：今天答對的題目改成盒 1、明天再出（作答紀錄照樣算答對，只改複習排程）
function studyGuess_(email, b) {
  const id = String(b.id || '');
  if (!id) throw new Error('沒有題目 id');
  return studyLock_(() => {
    const ss = studySS_(), today = studyToday_();
    const last = studyTail_(ss, '作答', 2000).filter(r => em_(r[1]) === email && String(r[2]) === id && studyD_(r[0]) === today).pop();
    if (!last || String(last[5]) !== '對') throw new Error('今天沒有答對這題的紀錄');
    const T = studyTab_(ss, '狀態'), i = T.rows.findIndex(r => em_(r[0]) === email && String(r[1]) === id);
    if (i < 0) throw new Error('找不到這題的複習狀態');
    const next = studyAddDays_(today, 1);
    T.sh.getRange(i + 2, 3, 1, 2).setValues([[1, next]]);
    return { box: 1, next: next };
  });
}

function studySaveState_(ss, email, id, correct, today, guess) {
  const T = studyTab_(ss, '狀態');
  const i = T.rows.findIndex(r => em_(r[0]) === email && String(r[1]) === id);
  const old = i >= 0 ? { box: +T.rows[i][2] || 0, n: +T.rows[i][4] || 0, ok: +T.rows[i][5] || 0 } : null;
  const s = studyNext_(old, correct, today);
  if (guess) { s.box = 1; s.next = studyAddDays_(today, 1); }   // 猜對的不算會：明天再出
  const row = [email, id, s.box, s.next, s.n, s.ok];
  if (i >= 0) T.sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
  else T.sh.appendRow(row);
  return s;
}

// 「每日」分頁：(日期, 使用者) 一列。patch 只改有給的欄位
function studyDayUpsert_(ss, email, today, patch) {
  const T = studyTab_(ss, '每日');
  const i = T.rows.findIndex(r => em_(r[1]) === email && studyD_(r[0]) === today);
  const row = i >= 0 ? T.rows[i].slice() : [today, email, 0, '', false, '', ''];
  row[0] = today;
  Object.keys(patch).forEach(k => { row[+k] = patch[k]; });
  if (i >= 0) T.sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
  else T.sh.appendRow(row);
  return row;
}

function studyDayRecount_(ss, email, today) {
  const L = studyTail_(ss, '作答', 2000).filter(r => em_(r[1]) === email && studyD_(r[0]) === today && String(r[3]) === '每日');
  const ok = L.filter(r => String(r[5]) === '對').length;
  studyDayUpsert_(ss, email, today, { 2: L.length, 3: L.length ? Math.round(ok / L.length * 100) : '' });
}

function studyFlag_(email, b) {
  const id = String(b.id || '');
  const why = String(b.reason || '').replace(/\s+/g, ' ').trim().slice(0, 200);
  return studyLock_(() => {
    const ss = studySS_();
    const T = studyTab_(ss, '題目');
    const i = T.rows.findIndex(r => String(r[0]) === id);
    if (i < 0 || (String(T.rows[i][19] || '').trim() && em_(T.rows[i][19]) !== em_(email))) throw new Error('找不到這題');
    const note = `${studyToday_()} ${email.split('@')[0]}：${why || '（沒寫原因）'}`;
    if (!String(T.rows[i][19] || '').trim() && !studyInside_(email)) {   // 外院帳號回報公用題：只記原因，不把題目停掉（管理者看「待查原因」決定）
      T.sh.getRange(i + 2, 14, 1, 1).setValues([[(String(T.rows[i][13] || '') + '｜外院回報 ' + note).replace(/^｜/, '').slice(-500)]]);
      return { reported: true };
    }
    T.sh.getRange(i + 2, 13, 1, 2).setValues([['待查', note]]);
    return true;
  });
}

function studyAnki_(email, b) {
  return studyLock_(() => {
    const ss = studySS_();
    const today = studyToday_();
    const patch = { 4: !!b.done };
    if (b.minutes != null && b.minutes !== '') patch[5] = Math.max(0, Math.min(1440, Math.round(+b.minutes || 0)));
    if (b.note != null) patch[6] = String(b.note).slice(0, 300);
    const row = studyDayUpsert_(ss, email, today, patch);
    return { anki: studyYes_(row[4]), minutes: +row[5] || 0, note: String(row[6] || '') };
  });
}

// 在編輯器手動執行：建立分頁、標題列、章節目錄（第一次設定用）
function studySetup() {
  CacheService.getScriptCache().remove(studyOkKey_(PropertiesService.getScriptProperties().getProperty('STUDY_SHEET_ID')));
  const ss = studySS_();
  Logger.log('題庫試算表已就緒：' + ss.getName() + '（' + Object.keys(STUDY_TABS).join('、') + '）');
}

// ---------- 統計（LINE 週報、進度分頁共用） ----------

// 作答列 → 各主題正確率（since 之後，含當天）；回傳依正確率由低到高
function studyTopicStats_(answers, qMap, chMap, since) {
  const T = {};
  (answers || []).forEach(r => {
    if (since && studyD_(r[0]) < since) return;
    const q = qMap[String(r[2])];
    const tp = q ? studyTopic_(q, chMap) : '手術及併發症';
    const x = T[tp] = T[tp] || { topic: tp, n: 0, ok: 0 };
    x.n++;
    if (String(r[5]) === '對') x.ok++;
  });
  return Object.keys(T).map(k => Object.assign(T[k], { acc: Math.round(T[k].ok / T[k].n * 100) }))
    .sort((a, b) => a.acc - b.acc || b.n - a.n);
}

function studyAcc_(rows) {
  const ok = rows.filter(r => String(r[5]) === '對').length;
  return rows.length ? Math.round(ok / rows.length * 100) : 0;
}

// ---------- LINE：每日提醒與週報（Line.gs 的指令轉來；推播要 LINE_PUSH=1） ----------
const STUDY_URL = 'https://ttimcom-hue.github.io/Uro-OR/study.html';

function studyDailyText_(s) {
  return [`📚 專科倒數 ${s.days} 天`,
    `今日：到期 ${s.due} 題＋新題 ${s.fresh} 題｜Anki ${s.anki ? '已完成 ✓' : '記得刷'}`,
    s.yN ? `昨天：${s.yN} 題，正確率 ${s.yAcc}%｜連續 ${s.streak} 天` : `昨天沒有作答｜連續 ${s.streak} 天`,
    `👉 ${STUDY_URL}`].join('\n');
}

function studyWeekText_(w) {
  const L = [`📊 本週讀書週報（${w.from.slice(5).replace('-', '/')}–${w.to.slice(5).replace('-', '/')}）`,
    `作答 ${w.n} 題，正確率 ${w.n ? w.acc + '%' : '—'}｜作答 ${w.days} 天｜Anki ${w.anki} 天`];
  if (w.weak.length) L.push('最弱主題：' + w.weak.map(x => `${x.topic} ${x.acc}%`).join('、'));
  if (w.unread.length) L.push(`高優先未讀 ${w.unreadN} 章：` + w.unread.map(c => 'Ch ' + c).join('、') + (w.unreadN > w.unread.length ? '…' : ''));
  if (w.oral && (w.oral.n || w.oral.lowest)) L.push(`口試練習 ${w.oral.n} 站` + (w.oral.lowest ? `｜最弱一項：${w.oral.lowest}（近 5 次平均 ${w.oral.low}）` : ''));
  L.push(w.mock ? `上次模考：${w.mock.score} 分（${w.mock.date.slice(5).replace('-', '/')}，${w.mock.n} 題）` : '還沒有模考紀錄');
  L.push(`👉 ${STUDY_URL}#prog`);
  return L.join('\n');
}

function studySummary_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const plan = studyPlan_({ qs: D.qs, st: D.st, ch: D.ch, set: D.set, today: today, log: D.log, recent: D.recent });
  const y = D.days[studyAddDays_(today, -1)] || {};
  return { days: studyDiff_(today, D.set.examDate), due: plan.due.length, fresh: plan.fresh.length, anki: !!(D.days[today] || {}).anki,
    yN: y.n || 0, yAcc: y.acc || 0, streak: studyStreak_(D.days, today) };
}

function studyWeek_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const from = studyAddDays_(today, -6);
  const qMap = {};
  studyQs_(ss, email).forEach(q => { qMap[q.id] = q; });
  const chMap = {};
  const chs = studyTab_(ss, '章節').rows.map(studyCh_);
  chs.forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const mine = studyTail_(ss, '作答', 20000).filter(r => em_(r[1]) === email);
  const week = mine.filter(r => studyD_(r[0]) >= from);
  const days = studyTab_(ss, '每日').rows.filter(r => em_(r[1]) === email && studyD_(r[0]) >= from);
  const weak = studyTopicStats_(mine, qMap, chMap, studyAddDays_(today, -29)).filter(x => x.n >= 3).slice(0, 5);
  const unread = chs.filter(c => c.pri === '高' && !c.read).map(c => c.ch);
  const mocks = studyTab_(ss, '模考').rows.filter(r => em_(r[1]) === email);
  const last = mocks[mocks.length - 1];
  const oralRows = studyTab_(ss, '口試').rows, ot = studyOralTrend_(oralRows, email);
  const oral = { n: oralRows.filter(r => em_(r[1]) === email && studyD_(r[0]) >= from).length, lowest: ot.lowest, low: ot.lowest ? ot.avg[ot.lowest] : null };
  return { from: from, to: today, oral: oral, n: week.length, acc: studyAcc_(week), days: new Set(week.map(r => studyD_(r[0]))).size,
    anki: days.filter(r => studyYes_(r[4])).length, weak: weak, unread: unread.slice(0, 8), unreadN: unread.length,
    mock: last ? { date: studyD_(last[0]), n: +last[2] || 0, score: +last[3] || 0 } : null };
}

// LINE 使用者 → 讀書系統的 email：指令碼屬性 STUDY_LINE（{LINE id: email}）
function studyLineMap_() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('STUDY_LINE') || '{}') || {}; } catch (e) { return {}; } }
function studyLineSave_(m) { PropertiesService.getScriptProperties().setProperty('STUDY_LINE', JSON.stringify(m)); }

// 名冊 id → email：科務入口「👤 我的帳號」選了「我是誰」的帳號（user/<email> 的 prefs.me）
function studyEmailOfPerson_(rid) {
  if (!rid) return '';
  const keys = studyUserKeys_();
  for (let i = 0; i < keys.length; i++) {
    try { const u = JSON.parse(dataGet_(keys[i]) || '{}'); if (u && u.prefs && u.prefs.me === rid) return keys[i].slice(5); } catch (e) {}
  }
  return '';
}
function studyUserKeys_() {
  const s = sh(), n = s.getLastRow();
  return n ? s.getRange(1, 1, n, 1).getValues().map(r => String(r[0] || '')).filter(k => /^user\/.+@/.test(k)) : [];
}

// LINE 指令：讀書提醒 開／關、讀書（回今日摘要）
function studyLineCmd_(uid, cmd, person) {
  const map = studyLineMap_();
  let email = map[uid] && map[uid].e;
  if (!email) {
    if (!person) return '請先按「我是誰」選自己。';
    email = studyEmailOfPerson_(person.id);
    if (!email) return `找不到「${person.full || person.n}」的讀書帳號：請先用 Google 帳號登入科務入口，在「👤 我的帳號」選「我是 ${person.full || person.n}」，並打開過專科讀書（${STUDY_URL}）。`;
  }
  try { studyUser_ok_(email); } catch (e) { return '這個帳號還沒開放專科讀書（請管理者加進 STUDY_USERS）。'; }
  if (cmd === '開' || cmd === '關') {
    map[uid] = { e: email, on: cmd === '開' };
    studyLineSave_(map);
    return cmd === '開' ? '✅ 已開啟讀書提醒：每天 07:00 私訊今日待做，週日 21:00 送週報。\n（要管理者開啟推播 LINE_PUSH 才會收到）' : '已關閉讀書提醒。';
  }
  if (!map[uid]) { map[uid] = { e: email, on: false }; studyLineSave_(map); }
  return studyDailyText_(studySummary_(email));
}
function studyUser_ok_(email) {
  const extra = emails_(PropertiesService.getScriptProperties().getProperty('STUDY_USERS'));
  if (!(approved_(email) || admin_(email) || extra.indexOf(em_(email)) >= 0)) throw new Error('study-denied');
}

function studyLinePush_(uid, text) {
  const tk = typeof lineTok_ === 'function' ? lineTok_() : '';   // Line.gs：長期金鑰，或用 Channel ID＋secret 換的
  if (!tk) return false;
  const r = UrlFetchApp.fetch('https://api.line.me/v2/bot/message/push', { method: 'post', contentType: 'application/json', headers: { Authorization: 'Bearer ' + tk },
    muteHttpExceptions: true, payload: JSON.stringify({ to: uid, messages: [{ type: 'text', text: String(text).slice(0, 4900) }] }) });
  return r.getResponseCode() < 300;
}

// 每天 07:00：開啟提醒的人各送一則（一天只送一次）。只送數字與連結，不在 LINE 裡出題
function studyLineDaily() { return studyLineRun_('daily', studyDailyText_, studySummary_); }
// 每週日 21:00：週報
function studyLineWeekly() { return studyLineRun_('weekly', studyWeekText_, studyWeek_); }
function studyLineRun_(kind, fmt, get) {
  const P = PropertiesService.getScriptProperties();
  if (P.getProperty('LINE_PUSH') !== '1') return 0;
  const today = studyToday_();
  const key = 'STUDY_LINE_SENT_' + kind;
  let sent = {};
  try { sent = JSON.parse(P.getProperty(key) || '{}'); } catch (e) {}
  if (sent.d !== today) sent = { d: today, u: [] };
  const map = studyLineMap_();
  let n = 0;
  Object.keys(map).forEach(uid => {
    const m = map[uid];
    if (!m || !m.on || sent.u.indexOf(uid) >= 0) return;
    try {
      if (studyLinePush_(uid, fmt(get(m.e)))) { sent.u.push(uid); n++; }
    } catch (e) { console.log('讀書提醒失敗', e); }
  });
  P.setProperty(key, JSON.stringify(sent));
  return n;
}

// 在編輯器執行一次：每天 07:00 提醒、每週日 21:00 週報（要 LINE_PUSH=1 才會送出）
function studyLineSetup() {
  ScriptApp.getProjectTriggers().filter(t => ['studyLineDaily', 'studyLineWeekly'].indexOf(t.getHandlerFunction()) >= 0).forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('studyLineDaily').timeBased().everyDays(1).atHour(7).inTimezone(STUDY_TZ).create();
  ScriptApp.newTrigger('studyLineWeekly').timeBased().onWeekDay(ScriptApp.WeekDay.SUNDAY).atHour(21).inTimezone(STUDY_TZ).create();
  return '已設定讀書提醒：每天 07:00、週日 21:00（要指令碼屬性 LINE_PUSH=1 才會送出）';
}

// ---------- 進度分頁 ----------

// 讀書階段（規格 study/規格.md）：每階段的目標＝到階段結束要完成的量，按經過天數算「現在應完成」
const STUDY_PHASES = [
  { name: '第一輪主題閱讀', from: '2026-12-01', to: '2027-08-31', goal: 'read1', desc: '高、中優先的章節讀完一輪' },
  { name: '第二輪＋guideline', from: '2027-09-01', to: '2028-01-31', goal: 'read', desc: '全部章節讀完（含低優先），搭配 guideline' },
  { name: '大量寫題', from: '2028-02-01', to: '2028-05-31', goal: 'bank', desc: '題庫每一題至少做過一次' },
  { name: '衝刺', from: '2028-06-01', to: '2028-08-31', goal: 'mock', desc: '每週一次模考，補最弱主題' }
];

// 階段日期照 2028-08-01 考試排；自己填了考試日期就整組平移
function studyPhases_(set) {
  const n = set && set.mine ? studyDiff_(STUDY_DEFAULTS.examDate, set.examDate) : 0;
  return n ? STUDY_PHASES.map(p => Object.assign({}, p, { from: studyAddDays_(p.from, n), to: studyAddDays_(p.to, n) })) : STUDY_PHASES;
}

// 現在的階段與「應完成 vs 實際完成」；chs：章節陣列，seen：做過的題目 id 數，bank：題庫可用題數，mocks：階段內模考次數
function studyPhase_(today, o) {
  const P = studyPhases_(o.set);
  let i = P.findIndex(p => today >= p.from && today <= p.to);
  if (i < 0) i = today < P[0].from ? 0 : P.length - 1;
  const p = P[i];
  const span = studyDiff_(p.from, p.to) + 1;
  const frac = Math.max(0, Math.min(1, (studyDiff_(p.from, today) + 1) / span));
  const chs = o.chs || [];
  let total, done, unit;
  if (p.goal === 'read1') { const L = chs.filter(c => c.pri === '高' || c.pri === '中'); total = L.length; done = L.filter(c => c.read).length; unit = '章'; }
  else if (p.goal === 'read') { total = chs.length; done = chs.filter(c => c.read).length; unit = '章'; }
  else if (p.goal === 'bank') { total = o.bank || 0; done = Math.min(total, o.seen || 0); unit = '題'; }
  else { total = Math.max(1, Math.ceil(span / 7)); done = o.mocks || 0; unit = '次模考'; }
  return { idx: i, name: p.name, from: p.from, to: p.to, desc: p.desc, unit: unit, total: total, done: done, expect: Math.round(total * frac),
    phases: P.map(x => ({ name: x.name, from: x.from, to: x.to })) };
}

// 週一開始的那週
function studyWeekStart_(d) {
  const t = new Date(d + 'T00:00:00Z');
  return studyAddDays_(d, -((t.getUTCDay() + 6) % 7));
}

// 進度資料（純函式，測試用）：o = { qs, ch: 章節陣列, answers: 我的作答列, days: {日期: 每日}, mocks: 我的模考列, set, today }
function studyProgress_(o) {
  const today = o.today;
  const qMap = {}, chMap = {}, cards = {};
  (o.qs || []).forEach(q => { qMap[q.id] = q; if (studyUsable_(q) && q.ch) cards[q.ch] = (cards[q.ch] || 0) + 1; });
  (o.ch || []).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const A = o.answers || [];
  const since = n => A.filter(r => studyD_(r[0]) >= studyAddDays_(today, -(n - 1)));
  const a7 = since(7), a30 = since(30);
  // 每章近 30 天
  const chAcc = {};
  a30.forEach(r => { const q = qMap[String(r[2])]; if (!q || !q.ch) return; const x = chAcc[q.ch] = chAcc[q.ch] || { n: 0, ok: 0 }; x.n++; if (String(r[5]) === '對') x.ok++; });
  const groups = {}, order = [];
  (o.ch || []).forEach(c => {
    if (!c.ch) return;
    const tp = c.topic || '手術及併發症';
    if (!groups[tp]) { groups[tp] = { topic: tp, pri: c.pri, chs: [] }; order.push(tp); }
    const x = chAcc[c.ch];
    groups[tp].chs.push({ ch: c.ch, name: c.name, pri: c.pri, read: c.read, anki: c.anki, cards: cards[c.ch] || 0, n30: x ? x.n : 0, acc30: x ? Math.round(x.ok / x.n * 100) : null, link: c.link });
  });
  const priRank = { '高': 0, '中': 1, '低': 2 };
  const chapters = order.map(k => groups[k]).map(g => Object.assign(g, { read: g.chs.filter(c => c.read).length }))
    .sort((a, b) => (a.pri in priRank ? priRank[a.pri] : 2) - (b.pri in priRank ? priRank[b.pri] : 2));
  // 每週趨勢（最近 12 週）
  const weeks = [];
  let w = studyWeekStart_(today);
  for (let i = 0; i < 12; i++) { weeks.unshift({ wk: w, n: 0, ok: 0 }); w = studyAddDays_(w, -7); }
  const wIdx = {};
  weeks.forEach((x, i) => { wIdx[x.wk] = i; });
  A.forEach(r => { const i = wIdx[studyWeekStart_(studyD_(r[0]))]; if (i == null) return; weeks[i].n++; if (String(r[5]) === '對') weeks[i].ok++; });
  const mocks = (o.mocks || []).map(r => ({ date: studyD_(r[0]), n: +r[2] || 0, score: +r[3] || 0 }));
  const dayKeys = Object.keys(o.days || {});
  const seen = new Set(A.map(r => String(r[2])).filter(id => qMap[id] && studyUsable_(qMap[id]))).size;
  const pStart = studyPhases_(o.set).find(p => today >= p.from && today <= p.to);
  return {
    today: today,
    exam: { date: o.set.examDate, days: studyDiff_(today, o.set.examDate) },
    total: A.length, acc7: studyAcc_(a7), n7: a7.length, acc30: studyAcc_(a30), n30: a30.length,
    streak: studyStreak_(o.days || {}, today), ankiDays: dayKeys.filter(d => o.days[d].anki).length,
    chapters: chapters,
    weak: studyTopicStats_(A, qMap, chMap, studyAddDays_(today, -29)).filter(x => x.n >= 3).slice(0, 5),
    weeks: weeks.map(x => ({ wk: x.wk, n: x.n, acc: x.n ? Math.round(x.ok / x.n * 100) : null })),
    mocks: mocks,
    cats: studyCatScores_(A, qMap, chMap, studyAddDays_(today, -29)),
    pastExam: studyExamMastery_(o.qs || [], A, today, o.set),
    phase: studyPhase_(today, { set: o.set, chs: o.ch || [], bank: (o.qs || []).filter(studyUsable_).length, seen: seen,
      mocks: pStart ? mocks.filter(m => m.date >= pStart.from).length : 0 })
  };
}

// 12 類的近 30 天正確率與「預估得分」（規格 7）：
// 預估得分＝Σ（題數 × 正確率 × 2/3 − 題數 × 錯誤率 × 1/3），只算新題 120 題區；還沒作答的類別算 0 分並列在 missing。滿分 80（120 × 2/3）
function studyCatScores_(answers, qMap, chMap, since) {
  const T = {};
  studyTopicStats_(answers, qMap, chMap, since).forEach(x => { T[x.topic] = x; });
  let est = 0;
  const missing = [];
  const L = STUDY_CATS.map(c => {
    const x = T[c[0]];
    const acc = x && x.n ? x.ok / x.n : null;
    if (acc == null) missing.push(c[0]); else est += c[1] * acc * 2 / 3 - c[1] * (1 - acc) / 3;
    return { topic: c[0], q: c[1], n: x ? x.n : 0, acc: acc == null ? null : Math.round(acc * 100) };
  });
  return { list: L, est: Math.round(est * 10) / 10, max: 80, missing: missing };
}

// 考古題掌握度：考古題（有年度的題目）中「連續答對 2 次」的比例，目標 2028/6 前 90%（規格 7）
function studyExamMastery_(qs, answers, today, set) {
  const dl = studyPhases_(set)[3].from;   // 期限＝衝刺階段開始（預設 2028-06-01）
  const ex = (qs || []).filter(q => q.year && studyUsable_(q));
  const run = {};
  (answers || []).forEach(r => { const id = String(r[2]); run[id] = String(r[5]) === '對' ? (run[id] || 0) + 1 : 0; });
  const mastered = ex.filter(q => (run[q.id] || 0) >= 2).length;
  const tried = ex.filter(q => run[q.id] != null).length;
  return { total: ex.length, mastered: mastered, tried: tried, pct: ex.length ? Math.round(mastered / ex.length * 100) : 0, target: 90, deadline: dl, left: studyDiff_(today, dl) };
}

function studyProgressApi_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const chs = studyMyChs_(ss, email, studyTab_(ss, '章節').rows.map(studyCh_));
  const all = studyTail_(ss, '作答', 20000);
  const mine = all.filter(r => em_(r[1]) === email);
  const mocks = studyTab_(ss, '模考').rows.filter(r => em_(r[1]) === email);
  try { studyFillChapters_(ss, D.qs.filter(q => !q.owner), all, today); } catch (e) { console.log('章節統計失敗', e); }
  const R = studyProgress_({ qs: D.qs, ch: chs, answers: mine, days: D.days, mocks: mocks, set: D.set, today: today });
  R.oral = studyOralTrend_(studyTail_(ss, '口試', 2000), email);
  return R;
}

// 章節分頁的「考點卡題數」「近 30 天正確率」由程式填（所有使用者合計；一小時最多一次）
function studyFillChapters_(ss, qs, answers, today) {
  const C = CacheService.getScriptCache(), key = 'study:chfill:' + ss.getId();
  if (C.get(key)) return;
  const qCh = {}, cards = {}, acc = {};
  qs.forEach(q => { qCh[q.id] = q.ch; if (studyUsable_(q) && q.ch) cards[q.ch] = (cards[q.ch] || 0) + 1; });
  const since = studyAddDays_(today, -29);
  answers.forEach(r => { if (studyD_(r[0]) < since) return; const ch = qCh[String(r[2])]; if (!ch) return; const x = acc[ch] = acc[ch] || [0, 0]; x[0]++; if (String(r[5]) === '對') x[1]++; });
  const t = studyTab_(ss, '章節');
  if (!t.rows.length) return;
  const out = t.rows.map(r => { const ch = +r[0] || 0; const x = acc[ch]; return [cards[ch] || '', x ? Math.round(x[1] / x[0] * 100) + '%' : '']; });
  t.sh.getRange(2, 7, out.length, 2).setValues(out);
  C.put(key, '1', 3600);
}

// ---------- 筆試模考 ----------

// 依主題權重分配題數（最大餘數法）；權重沒設就照題庫各主題的題數比例。某主題題目不夠，剩下的分給其他主題
function studyMockQuota_(avail, n, weights) {
  const topics = Object.keys(avail).filter(t => avail[t] > 0);
  const w = {};
  const hasW = weights && Object.keys(weights).some(t => +weights[t] > 0 && avail[t] > 0);
  topics.forEach(t => { w[t] = hasW ? Math.max(0, +weights[t] || 0) : avail[t]; });
  const q = {};
  topics.forEach(t => { q[t] = 0; });
  let left = Math.min(n, topics.reduce((a, t) => a + avail[t], 0));
  let open = topics.filter(t => w[t] > 0);
  if (!open.length) open = topics.slice();   // 有設權重的主題都沒題目：改照題數比例
  while (left > 0 && open.length) {
    const W = open.reduce((a, t) => a + (w[t] || avail[t]), 0);
    const share = open.map(t => ({ t: t, x: left * (w[t] || avail[t]) / W }));
    let given = 0;
    share.forEach(o => { const k = Math.min(Math.floor(o.x), avail[o.t] - q[o.t]); q[o.t] += k; given += k; o.r = o.x - Math.floor(o.x); });
    share.sort((a, b) => b.r - a.r || (w[b.t] || 0) - (w[a.t] || 0));
    for (let i = 0; i < share.length && given < left; i++) { if (q[share[i].t] < avail[share[i].t]) { q[share[i].t]++; given++; } }
    left -= given;
    open = open.filter(t => q[t] < avail[t]);
    if (!given) break;
  }
  return q;
}

// 抽題：o = { qs, ch: chMap, recent: 近 7 天做過的 id, n, topic, weights, rand }
function studyMockPick_(o) {
  const recent = {};
  (o.recent || []).forEach(id => { recent[id] = 1; });
  const by = {};
  (o.qs || []).filter(studyUsable_).filter(q => !recent[q.id]).forEach(q => {
    const tp = studyTopic_(q, o.ch);
    if (o.topic && tp !== o.topic) return;
    (by[tp] = by[tp] || []).push(q);
  });
  const avail = {};
  Object.keys(by).forEach(t => { avail[t] = by[t].length; });
  const quota = studyMockQuota_(avail, o.n, o.topic ? {} : o.weights);
  let out = [];
  Object.keys(quota).forEach(t => { out = out.concat(studyShuffle_(by[t], o.rand).slice(0, quota[t])); });
  return studyShuffle_(out, o.rand);
}

// 仿真模考抽題（規格 8）：第 1～120 題照 12 類題數（STUDY_CATS）抽新題，依類別順序排；第 121～150 題從考古題抽 30 題（出現年度越多次越容易被抽到）
// o = { qs, ch, recent, rand }；回傳 [{q 物件}]，題目的 zone 依位置設成 新題／考古題
function studySimPick_(o) {
  const rand = o.rand || Math.random;
  const recent = {};
  (o.recent || []).forEach(id => { recent[id] = 1; });
  const ok = (o.qs || []).filter(studyUsable_).filter(q => !recent[q.id]);
  const isOld = q => q.zone === '考古題';
  const by = {};
  ok.filter(q => !isOld(q)).forEach(q => { const t = studyTopic_(q, o.ch); (by[t] = by[t] || []).push(q); });
  const catNames = STUDY_CATS.map(c => c[0]);
  const avail = {}, want = {};
  catNames.forEach(t => { avail[t] = (by[t] || []).length; want[t] = STUDY_CATS.find(c => c[0] === t)[1]; });
  const quota = studyMockQuota_(avail, 120, want);
  let newQ = [];
  catNames.forEach(t => { newQ = newQ.concat(studyShuffle_(by[t] || [], rand).slice(0, quota[t] || 0)); });
  // 不夠 120 題：用其他主題（不在 12 類的）或還沒抽到的新題補
  if (newQ.length < 120) {
    const used = {};
    newQ.forEach(q => { used[q.id] = 1; });
    newQ = newQ.concat(studyShuffle_(ok.filter(q => !isOld(q) && !used[q.id]), rand).slice(0, 120 - newQ.length));
  }
  const w = q => Math.max(1, (q.seen || []).length);
  const oldQ = ok.filter(isOld).map(q => ({ q: q, k: -Math.log(rand() || 1e-9) / w(q) })).sort((a, b) => a.k - b.k).slice(0, 30).map(x => x.q);
  return newQ.map(q => Object.assign({}, q, { zone: '新題' })).concat(oldQ.map(q => Object.assign({}, q, { zone: '考古題' })));
}

// 真題重考：某年度的題目（有原題號的）照原順序。1–120＝新題、121 起＝考古題（決定倒扣 1/3 或 2/3）
function studyRealPick_(qs, year) {
  return (qs || []).filter(studyUsable_).filter(q => q.year === String(year) && q.no > 0).sort((a, b) => a.no - b.no)
    .map(q => Object.assign({}, q, { zone: q.no > 120 ? '考古題' : '新題' }));
}

// 交卷計分（純函式，照正式規則）：答對 +2/3；答錯 新題區 −1/3、考古題區 −2/3；沒作答 0 分。
// items 依出題順序（含 zone），answers {id: 'A'}，conf {id: 'sure'|'two'|'guess'}
const STUDY_CONF = [['sure', '確定'], ['two', '刪去 2 個'], ['guess', '猜'], ['', '沒標']];
function studyMockScore_(items, answers, chMap, conf) {
  const T = {}, Z = { new: { n: 0, ok: 0, wrong: 0, skip: 0, pts: 0 }, old: { n: 0, ok: 0, wrong: 0, skip: 0, pts: 0 } }, C = {};
  STUDY_CONF.forEach(c => { C[c[0]] = { key: c[0], label: c[1], n: 0, ok: 0 }; });
  let ok = 0, wrong = 0, skip = 0, raw = 0, guessPts = 0, guessN = 0;
  const rows = items.map(q => {
    const c = String((answers || {})[q.id] || '').trim().toUpperCase().slice(0, 1);
    const right = studyRight_(c, q.ans);
    const pen = q.zone === '考古題' ? 2 / 3 : 1 / 3;
    const pts = !c ? 0 : right ? 2 / 3 : -pen;
    const cf = c ? ((conf || {})[q.id] || '') : null;
    if (right) ok++; else if (c) wrong++; else skip++;
    raw += pts;
    const z = Z[q.zone === '考古題' ? 'old' : 'new'];
    z.n++; z.pts += pts; if (right) z.ok++; else if (c) z.wrong++; else z.skip++;
    if (cf != null) { const k = C[cf] ? cf : ''; C[k].n++; if (right) C[k].ok++; if (k === 'guess') { guessPts += pts; guessN++; } }
    const tp = studyTopic_(q, chMap);
    const x = T[tp] = T[tp] || { topic: tp, n: 0, ok: 0 };
    x.n++; if (right) x.ok++;
    return { id: q.id, choice: c, correct: right, skipped: !c, pts: pts, conf: cf || '' };
  });
  const n = items.length, max = n * 2 / 3;
  const r1 = v => Math.round(v * 10) / 10;
  const pct = v => (max ? r1(v / max * 100) : 0);
  const topics = Object.keys(T).map(k => Object.assign(T[k], { score: Math.round(T[k].ok / T[k].n * 100) })).sort((a, b) => a.score - b.score);
  const zone = z => ({ n: z.n, ok: z.ok, wrong: z.wrong, skip: z.skip, pts: r1(z.pts), max: r1(z.n * 2 / 3) });
  return { n: n, ok: ok, wrong: wrong, skip: skip, raw: r1(raw), max: r1(max), score: pct(raw), topics: topics, rows: rows,
    zones: { new: zone(Z.new), old: zone(Z.old) },
    conf: STUDY_CONF.map(c => C[c[0]]).filter(c => c.n).map(c => Object.assign(c, { acc: Math.round(c.ok / c.n * 100) })),
    guess: { n: guessN, pts: r1(guessPts), scoreIfSkipped: pct(raw - guessPts), delta: r1(pct(raw - guessPts) - pct(raw)) } };
}

// 可選的模考內容：各年度考卷在題庫有幾題、題庫可出題數
function studyMockInfo_(email) {
  const ss = studySS_();
  const qs = studyQs_(ss, email).filter(studyUsable_);
  const Y = {};
  qs.forEach(q => { if (q.year && q.no > 0) Y[q.year] = (Y[q.year] || 0) + 1; });
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
  return { years: Object.keys(Y).sort().map(y => ({ year: y, n: Y[y] })), bank: qs.length, exam: qs.filter(q => q.zone === '考古題').length, sec: set.mockSec };
}

function studyMockStart_(email, b) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const mode = ['real', 'sim', 'quiz'].indexOf(b.mode) >= 0 ? b.mode : 'quiz';
  const since = studyAddDays_(today, -6);
  const recent = studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email && studyD_(r[0]) >= since).map(r => String(r[2]));
  const topic = mode === 'quiz' && b.topic ? String(b.topic) : '';
  let items, want;
  if (mode === 'real') {
    items = studyRealPick_(D.qs, b.year);
    if (!items.length) throw new Error('題庫裡沒有 ' + b.year + ' 年的考題（用 study/import-exams.js 匯入）');
    want = 150;
  } else if (mode === 'sim') {
    items = studySimPick_({ qs: D.qs, ch: D.ch, recent: recent });
    want = 150;
  } else {
    want = [20, 50].indexOf(+b.n) >= 0 ? +b.n : D.set.mockN;
    items = studyMockPick_({ qs: D.qs, ch: D.ch, recent: recent, n: want, topic: topic, weights: D.set.weights });
  }
  if (!items.length) throw new Error('題庫沒有可出的題目（近 7 天做過的不再出）');
  const mid = 'm' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  CacheService.getScriptCache().put('study:mock:' + mid, JSON.stringify({ e: email, ids: items.map(q => q.id), z: items.map(q => (q.zone === '考古題' ? 1 : 0)), t: Date.now(), topic: topic, mode: mode, year: mode === 'real' ? String(b.year) : '' }), 6 * 3600);
  return { mid: mid, mode: mode, year: mode === 'real' ? String(b.year) : '', n: items.length, want: want, sec: D.set.mockSec, limit: items.length * D.set.mockSec, topic: topic,
    items: items.map(q => { const it = studyItem_(q, D.ch); return { id: it.id, ch: it.ch, topic: it.topic, q: it.q, opts: it.opts, zone: q.zone === '考古題' ? '考古題' : '新題' }; }) };
}

function studyMockSubmit_(email, b) {
  const C = CacheService.getScriptCache();
  const raw = C.get('study:mock:' + String(b.mid || ''));
  if (!raw) throw new Error('找不到這次模考（超過 6 小時或已交卷）');
  const M = JSON.parse(raw);
  if (M.e !== email) throw new Error('找不到這次模考（超過 6 小時或已交卷）');
  const answers = b.answers && typeof b.answers === 'object' ? b.answers : {};
  const conf = b.conf && typeof b.conf === 'object' ? b.conf : {};
  const used = Math.max(0, Math.min(6 * 3600, Math.round(+b.sec || (Date.now() - M.t) / 1000)));
  return studyLock_(() => {
    const ss = studySS_();
    const today = studyToday_();
    const qMap = {}, chMap = {};
    studyQs_(ss, email).forEach(q => { qMap[q.id] = q; });
    studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
    const items = [];
    M.ids.forEach((id, i) => { if (qMap[id]) items.push(Object.assign({}, qMap[id], { zone: M.z && M.z[i] ? '考古題' : '新題' })); });
    const R = studyMockScore_(items, answers, chMap, conf);
    const now = studyNow_();
    const per = Math.round(used / Math.max(1, items.length));
    const logRows = R.rows.map(r => [now, email, r.id, '模考', r.choice, r.correct ? '對' : '錯', per]);
    const A = ss.getSheetByName('作答');
    A.getRange(A.getLastRow() + 1, 1, logRows.length, logRows[0].length).setValues(logRows);
    const topicStr = JSON.stringify(R.topics.reduce((o, t) => { o[t.topic] = t.score; return o; }, {}));
    const extra = JSON.stringify({ zones: R.zones, conf: R.conf, guess: R.guess, year: M.year || '' });
    ss.getSheetByName('模考').appendRow([now, email, R.n, R.score, topicStr, used, M.mode || 'quiz', extra]);
    studySaveStates_(ss, email, R.rows, today);
    C.remove('study:mock:' + b.mid);
    return { mode: M.mode || 'quiz', year: M.year || '', score: R.score, raw: R.raw, max: R.max, n: R.n, ok: R.ok, wrong: R.wrong, skip: R.skip, used: used, topics: R.topics, zones: R.zones, conf: R.conf, guess: R.guess,
      review: items.map((q, i) => Object.assign(studyItem_(q, chMap), { choice: R.rows[i].choice, correct: R.rows[i].correct, skipped: R.rows[i].skipped, conf: R.rows[i].conf, zone: q.zone, no: q.no })) };
  });
}

// 一次更新多題的狀態（模考交卷）：讀一次、改過的列寫回、新的列一次加在後面
function studySaveStates_(ss, email, rows, today) {
  const T = studyTab_(ss, '狀態');
  const idx = {};
  T.rows.forEach((r, i) => { if (em_(r[0]) === email) idx[String(r[1])] = i; });
  const add = [];
  rows.forEach(x => {
    const i = idx[x.id];
    const old = i != null ? { box: +T.rows[i][2] || 0, n: +T.rows[i][4] || 0, ok: +T.rows[i][5] || 0 } : null;
    const s = studyNext_(old, x.correct, today);
    const row = [email, x.id, s.box, s.next, s.n, s.ok];
    if (i != null) { T.rows[i] = row; T.sh.getRange(i + 2, 1, 1, row.length).setValues([row]); }
    else { idx[x.id] = -1; add.push(row); }
  });
  if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
}

// ---------- 口試模擬 ----------

// 隱私檢查（和 notes 的 PRIVACY_RULE 同一套：病歷號、身分證號、電話不送出）。回傳擋下的原因，空陣列＝可以送
function studyPrivacy_(text) {
  const t = String(text || '');
  const why = [];
  if (/[A-Za-z][12]\d{8}/.test(t)) why.push('身分證號');
  if (/(?:^|\D)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/.test(t) || /(?:^|\D)0\d{1,2}[-\s)]\d{3,4}[-\s]?\d{4}(?!\d)/.test(t)) why.push('電話');
  const rest = t.replace(/[A-Za-z][12]\d{8}/g, ' ').replace(/(?:^|\D)09\d{2}[-\s]?\d{3}[-\s]?\d{3}(?!\d)/g, ' ');
  if (/(?:^|\D)\d{7,}(?!\d)/.test(rest)) why.push('病歷號（7 位以上數字）');
  return why;
}

// 主題：指定的，或隨機（越弱的主題機會越大）；只挑有資料的主題
function studyOralTopic_(want, avail, weak, rand) {
  if (want) return avail.indexOf(want) >= 0 ? want : '';
  if (!avail.length) return '';
  const acc = {};
  (weak || []).forEach(x => { acc[x.topic] = x.acc; });
  const w = avail.map(t => (t in acc ? 1 + (100 - acc[t]) / 20 : 1));
  let r = (rand || Math.random)() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < avail.length; i++) { r -= w[i]; if (r < 0) return avail[i]; }
  return avail[avail.length - 1];
}

// 送給 AI 的資料：該主題的必背（最多 20）＋選擇題（湊到 30），每筆編號 S1…
function studyOralMaterial_(facts, qs, rand) {
  const F = studyShuffle_(facts, rand).slice(0, 20);
  const Q = studyShuffle_(qs, rand).slice(0, 30 - F.length);
  const src = x => [x.ch ? 'Ch ' + x.ch : '', x.pg ? 'p.' + x.pg : '', x.src].filter(Boolean).join(' ');
  const items = F.map(f => ({ text: `${f.item}：${f.content}`, src: src(f), ch: f.ch }))
    .concat(Q.map(q => ({ text: `${q.q}（答：${q.opts['ABCDE'.indexOf(q.ans)] || q.ans}）${q.exp ? '。' + q.exp : ''}`, src: src(q), ch: q.ch })));
  return items.map((x, i) => Object.assign(x, { id: 'S' + (i + 1) }));
}

// AI 回的病例 JSON → 檢查、整理（固定 5 階段；refs 只留存在的編號，沒根據就標一般原則）
function studyOralParse_(raw, material) {
  let j = raw;
  if (typeof j === 'string') { const m = j.match(/\{[\s\S]*\}/); j = m ? JSON.parse(m[0]) : null; }
  if (!j || !Array.isArray(j.stages) || j.stages.length < STUDY_ORAL_STAGES.length) throw new Error('AI 回傳的病例格式不對，請再試一次');
  const ids = {};
  (material || []).forEach(x => { ids[x.id] = 1; });
  const kp = L => (Array.isArray(L) ? L : []).map(p => {
    const refs = (Array.isArray(p.refs) ? p.refs : []).map(String).filter(r => ids[r]);
    return { point: String(p.point || '').slice(0, 300), refs: refs, general: !refs.length };
  }).filter(p => p.point);
  return {
    title: String(j.title || '').slice(0, 80), cc: String(j.chief_complaint || '').slice(0, 300), basics: String(j.basics || '').slice(0, 600),
    stages: STUDY_ORAL_STAGES.map((name, i) => ({ stage: name, q: String((j.stages[i] || {}).question || '').slice(0, 500), points: kp((j.stages[i] || {}).key_points) }))
  };
}

// AI 的評分 JSON → 整理（分數 0–10 整數；追問用過就不能再追問）
function studyOralEvalParse_(raw, canFollow) {
  let j = raw;
  if (typeof j === 'string') { const m = j.match(/\{[\s\S]*\}/); j = m ? JSON.parse(m[0]) : null; }
  if (!j || typeof j !== 'object') throw new Error('AI 回傳的評分格式不對，請再送一次');
  const follow = canFollow && j.complete === false && String(j.followup || '').trim() ? String(j.followup).trim().slice(0, 300) : '';
  const dim = v => (v == null || v === '' || !isFinite(+v) || +v < 0 ? null : Math.max(0, Math.min(10, Math.round(+v))));
  return { follow: follow, score: Math.max(0, Math.min(10, Math.round(+j.score || 0))), hx: dim(j.hx), comm: dim(j.comm), hit: (j.hit || []).map(String),
    missed: (j.missed || []).map(p => ({ point: String(p.point || ''), refs: (p.refs || []).map(String), general: !!p.general || !(p.refs || []).length })).filter(p => p.point),
    comment: String(j.comment || '').slice(0, 500) };
}

// 總結：5 項分數、總分（滿分 50 → 百分）、漏掉的重點附出處、要回去讀的章
function studyOralSummary_(O) {
  const map = {};
  O.mat.forEach(x => { map[x.id] = x; });
  const scores = STUDY_ORAL_STAGES.map((_, i) => (O.res[i] ? O.res[i].score : 0));
  const missed = [];
  const chs = {};
  STUDY_ORAL_STAGES.forEach((_, i) => (O.res[i] ? O.res[i].missed : ((O.c.stages[i] || {}).points || [])).forEach(p => {
    const src = p.refs.map(id => map[id]).filter(Boolean);
    src.forEach(x => { if (x.ch) chs[x.ch] = 1; });
    missed.push({ stage: STUDY_ORAL_STAGES[i], point: p.point, src: src.map(x => x.src).filter(Boolean), general: p.general || !src.length });
  }));
  const dims = studyOralDims_(O);
  return { dims: dims, scores: scores, total: scores.reduce((a, b) => a + b, 0), pct: Math.round(scores.reduce((a, b) => a + b, 0) / (scores.length * 10) * 100),
    missed: missed, chapters: Object.keys(chs).map(Number).sort((a, b) => a - b) };
}

// 6 項評分表（規格 9.6）：病史、鑑別診斷、檢查（含判讀與分期）、治療、併發症、溝通；各 0–10。
// 病史、溝通由 AI 在每階段另外評，沒有資料就是 null（不算分）；沒作答的階段 0 分
function studyOralDims_(O) {
  const sc = i => (O.res[i] ? O.res[i].score : 0);
  const avg = L => { const x = L.filter(v => v != null); return x.length ? Math.round(x.reduce((a, b) => a + b, 0) / x.length * 10) / 10 : null; };
  const answered = O.res.filter(Boolean);
  const v = [avg(answered.map(r => r.hx)), sc(0), Math.round((sc(1) + sc(2)) / 2 * 10) / 10, sc(3), sc(4), avg(answered.map(r => r.comm))];
  return STUDY_ORAL_DIMS.map((k, i) => ({ k: k, v: v[i] }));
}
// 趨勢：最近幾場的 6 項分數；最弱的一項（最近 5 場平均）
function studyOralTrend_(rows, email) {
  const me = em_(email);
  const L = [];
  rows.forEach(r => {
    if (em_(r[1]) !== me || !r[9]) return;
    let d; try { d = JSON.parse(r[9]); } catch (e) { return; }
    if (d && typeof d === 'object') L.push({ date: studyD_(r[0]), topic: String(r[2] || ''), dims: d });
  });
  const recent = L.slice(-12);
  const last5 = L.slice(-5), avg = {};
  STUDY_ORAL_DIMS.forEach(k => { const x = last5.map(e => e.dims[k]).filter(v => v != null && isFinite(v)); if (x.length) avg[k] = Math.round(x.reduce((a, b) => a + b, 0) / x.length * 10) / 10; });
  let low = '';
  Object.keys(avg).forEach(k => { if (!low || avg[k] < avg[low]) low = k; });
  return { recent: recent, avg: avg, lowest: L.length >= 2 ? low : '', n: L.length };
}

const STUDY_ORAL_KEY = 'study:oral:';
function studyOralGet_(email, oid) {
  const raw = CacheService.getScriptCache().get(STUDY_ORAL_KEY + String(oid || ''));
  const O = raw ? JSON.parse(raw) : null;
  if (!O || O.e !== email) throw new Error('找不到這場口試（超過 6 小時或已結束）');
  return O;
}
function studyOralPut_(oid, O) { CacheService.getScriptCache().put(STUDY_ORAL_KEY + oid, JSON.stringify(O), 6 * 3600); }
function studyOralPublic_(O, oid) {
  const i = O.stage;
  return { oid: oid, topic: O.topic, title: O.c.title, cc: O.c.cc, basics: O.c.basics, stage: i, stages: STUDY_ORAL_STAGES,
    q: i < STUDY_ORAL_STAGES.length ? (O.follow || O.c.stages[i].q) : '', follow: !!O.follow, log: O.log,
    src: O.src || 'AI', defer: !!O.defer, pending: !!O.pending, formal: O.f || null, deadline: O.deadline || 0, examiner: i < STUDY_ORAL_STAGES.length ? studyOralExaminer_(O, i) : '' };
}

// ---------- 口試：病例庫與正式格式（規格 9.4、9.5） ----------
// 必考急症：每月至少各出一次（用 口試 分頁的紀錄判斷這個月練過沒）。key＝比對用的關鍵字，topic＝AI 出題時用的主題
const STUDY_EMERGENCIES = [
  { name: '睪丸扭轉', keys: ['睪丸扭轉', '睪丸扭', 'torsion'], topic: '男性學（含生殖）' },
  { name: '缺血性陰莖異常勃起', keys: ['異常勃起', 'priapism'], topic: '男性學（含生殖）' },
  { name: 'Fournier 壞疽', keys: ['fournier', '壞死性筋膜炎'], topic: '感染' },
  { name: '阻塞合併尿路敗血症', keys: ['尿路敗血症', '阻塞性腎盂腎炎', '梗阻性腎盂腎炎', 'urosepsis', 'obstructive pyelonephritis'], topic: '感染' },
  { name: '腎臟外傷', keys: ['腎臟外傷', '腎外傷', 'renal trauma', 'kidney trauma'], topic: '外傷' },
  { name: '骨盆骨折合併尿道損傷', keys: ['尿道損傷', '骨盆骨折', 'urethral injury', 'pelvic fracture'], topic: '外傷' }];
function studyEmergDue_(rows, email, today) {
  const me = em_(email), month = String(today).slice(0, 7);
  const text = rows.filter(r => em_(r[1]) === me && studyD_(r[0]).slice(0, 7) === month).map(r => (String(r[2] || '') + ' ' + String(r[3] || '')).toLowerCase()).join('\n');
  return STUDY_EMERGENCIES.filter(e => !e.keys.some(k => text.indexOf(k.toLowerCase()) >= 0));
}

function studyCase_(r) {
  const g = i => String(r[i] == null ? '' : r[i]).trim();
  return { id: g(0), topic: g(1), title: g(2), hx: g(3), ddx: g(4), work: g(5), img: g(6), stage: g(7), tx: g(8), comp: g(9), fu: g(10), src: g(11), owner: g(12).toLowerCase(), status: g(13) || '草稿', date: g(14) };
}
// 這個人看得到的病例：公用（建立者空白）＋自己的
function studyCases_(ss, email) {
  const me = em_(email);
  return studyTab_(ss, '病例').rows.map(studyCase_).filter(c => c.id && c.title && (!c.owner || c.owner === me));
}
// 卡片欄位的文字 → 要點（換行、分號、項目符號切開）
function studyPoints_(text) {
  return String(text || '').split(/[\n；;]+/).map(x => x.replace(/^\s*(?:[-•・*●]|\d+[.、)）]|[(（]\d+[)）])\s*/, '').trim()).filter(Boolean).slice(0, 10).map(x => x.slice(0, 300));
}
// 病例卡 → 口試用的病例（5 個階段的題目是固定句型，要點取自卡片；出處就是卡片的出處）
function studyCaseToO_(c) {
  const hx = c.hx.replace(/\s+/g, ' ');
  const cut = hx.search(/[。.]/);
  const src = c.src || '病例庫';
  const kp = text => studyPoints_(text).map(p => ({ point: p, refs: ['S1'], general: false }));
  const stages = [
    { stage: STUDY_ORAL_STAGES[0], q: '根據目前的資訊，你的鑑別診斷有哪些？請依可能性排序。', points: kp(c.ddx) },
    { stage: STUDY_ORAL_STAGES[1], q: '你會安排哪些檢查？理由是什麼？', points: kp(c.work) },
    { stage: STUDY_ORAL_STAGES[2], q: (c.img ? '檢查結果：' + c.img.replace(/\s+/g, ' ').slice(0, 400) + '。' : '') + '請判讀這些結果，並說明分期或分級。', points: kp([c.img, c.stage].filter(Boolean).join('\n')) },
    { stage: STUDY_ORAL_STAGES[3], q: '你的治療選擇與理由是什麼？', points: kp(c.tx) },
    { stage: STUDY_ORAL_STAGES[4], q: '治療過程中可能出現哪些併發症？要怎麼處理？後續怎麼追蹤？', points: kp([c.comp, c.fu].filter(Boolean).join('\n')) }];
  return { c: { title: c.title.slice(0, 80), cc: (cut > 0 ? hx.slice(0, cut + 1) : hx).slice(0, 300), basics: (cut > 0 ? hx.slice(cut + 1).trim() : '').slice(0, 600), stages: stages },
    mat: [{ id: 'S1', src: src, ch: 0 }] };
}
// 從病例庫挑一張：只出「已審」、可指定類別或必考急症關鍵字、30 天內練過的不重複、回憶錄加權
function studyCasePick_(cases, history, o) {
  const since = studyAddDays_(o.today, -30), me = em_(o.email);
  const used = {};
  history.forEach(r => { if (em_(r[1]) === me && studyD_(r[0]) >= since && r[7]) used[String(r[7])] = 1; });
  let L = cases.filter(c => c.status === '已審' && !used[c.id]);
  if (o.topic) L = L.filter(c => studyCatName_(c.topic) === o.topic);
  if (o.keys && o.keys.length) L = L.filter(c => { const t = (c.title + ' ' + c.hx + ' ' + c.topic).toLowerCase(); return o.keys.some(k => t.indexOf(k.toLowerCase()) >= 0); });
  if (!L.length) return null;
  const w = L.map(c => (/回憶錄/.test(c.src) ? 3 : 1));
  let r = (o.rand || Math.random)() * w.reduce((a, b) => a + b, 0);
  for (let i = 0; i < L.length; i++) { r -= w[i]; if (r < 0) return L[i]; }
  return L[L.length - 1];
}

// 依據包（規格 9.8）：該類的必背、選擇題、已審病例、口試題，總長不超過 STUDY_PACK_MAX 字；超過就從後面刪
function studyPackTrim_(items, max) {
  const out = [];
  let n = 0;
  for (let i = 0; i < items.length; i++) {
    const len = String(items[i].text || '').length + String(items[i].src || '').length + 12;
    if (n + len > max) break;
    n += len; out.push(items[i]);
  }
  return out.map((x, i) => Object.assign({}, x, { id: 'S' + (i + 1) }));
}
function studyCaseText_(c) {
  const f = (k, t) => (t ? '｜' + k + '：' + String(t).replace(/\s+/g, ' ').slice(0, 200) : '');
  return '病例「' + c.title + '」：' + c.hx.replace(/\s+/g, ' ').slice(0, 200) + f('鑑別', c.ddx) + f('檢查', c.work) + f('治療', c.tx) + f('併發症', c.comp);
}

// 用題庫資料請 AI 出一個病例（口試與「產生病例草稿」共用）。回傳 { topic, c, mat }
function studyOralAi_(ss, email, wantTopic, focus, scope, weakDim) {
  const today = studyToday_();
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const qs = studyQs_(ss, email).filter(studyUsable_);
  const myOral = studyOralBank_(ss, email).filter(o => scope === 'mine' ? o.mine : scope === 'public' ? !o.mine : true);
  const facts = studyTab_(ss, '必背').rows.map(studyFact_).filter(f => f.item || f.content);
  const topicOf = x => studyTopic_(x, chMap);
  const avail = [];
  facts.concat(qs).concat(myOral).forEach(x => { const t = topicOf(x); if (avail.indexOf(t) < 0) avail.push(t); });
  let weak = [];
  if (!wantTopic) {
    const qMap = {};
    qs.forEach(q => { qMap[q.id] = q; });
    weak = studyTopicStats_(studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email), qMap, chMap, studyAddDays_(today, -29)).filter(x => x.n >= 3);
  }
  const topic = studyOralTopic_(wantTopic, avail, weak);
  if (!topic) throw new Error(wantTopic ? '題庫裡還沒有「' + wantTopic + '」的必背或考題，換個主題' : '題庫還沒有必背或考題，無法出口試題');
  let mat = studyOralMaterial_(facts.filter(f => topicOf(f) === topic && !studyIsMnemo_(f)), qs.filter(q => topicOf(q) === topic));
  // Notion 知識庫：同主題隨機 2 章的段落放最前面（出病例的主要依據）
  mat = studyKb_(chMap, { topic: topic, nCh: 2, max: STUDY_KB_ORAL }).concat(mat);
  // 參考筆記（試驗、指引）放在教科書前面，處置與治療才考得到最近的試驗；只給科內帳號
  if (studyInside_(email)) mat = studyRefKb_(ss, topic).concat(mat);
  // 使用者的口試題：當成「考官曾經問過的題目」（最多 8 題）；同類已審病例（最多 4 張）
  studyShuffle_(myOral.filter(o => topicOf(o) === topic)).slice(0, 8).forEach(o => mat.push({ text: '考官曾問過：' + o.q + (o.pts ? '。要點：' + o.pts : ''), src: '個人口試題' + (o.year ? ' ' + o.year : '') + (o.src ? ' ' + o.src : ''), ch: 0 }));
  studyShuffle_(studyCases_(ss, email).filter(c => c.status === '已審' && studyCatName_(c.topic) === topic)).slice(0, 4).forEach(c => mat.push({ text: studyCaseText_(c), src: '病例庫 ' + (c.src || c.title), ch: 0 }));
  mat = studyPackTrim_(mat, STUDY_PACK_MAX);
  const prompt = STUDY_ORAL_CASE_PROMPT.replace('{{topic}}', topic).replace('{{focus}}', (focus ? '\n病例的疾病必須是：' + focus + '（這是口試必考的急症）。' : '') + (weakDim ? '\n設計提問時請特別加強考核「' + weakDim + '」這一項（這是考生最近最弱的一項）。' : '')).replace('{{material}}', mat.map(x => `[${x.id}] ${x.text}（出處：${x.src || '—'}）`).join('\n'));
  let c = null;
  if (studyFsOn_()) {
    try {
      const x = studyFsCall_(prompt.replace('{{fs}}', STUDY_FS_ORAL_NOTE), STUDY_ORAL_CASE_SCHEMA, 8000);
      const g = { id: 'G', text: '科內指引庫', src: '指引庫' + (x.cites.length ? ' ' + studyFsCiteText_(x.cites) : ''), ch: 0 };
      c = studyOralParse_(x.obj, mat.concat([g]));
      mat = mat.concat([g]);
    } catch (e) { console.log('指引庫出病例失敗，改用 Notion 知識庫', e); c = null; }
  }
  if (!c) c = studyOralParse_(aiCall_([{ type: 'text', text: prompt.replace('{{fs}}', '') }], { schema: STUDY_ORAL_CASE_SCHEMA, max: 8000, effort: 'medium' }), mat);
  return { topic: topic, c: c, mat: mat.map(x => ({ id: x.id, src: x.src, ch: x.ch })) };
}

function studyOralInfo_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
  const cases = studyCases_(ss, email);
  return { min: set.oralMin, n: set.oralN, ex: set.oralEx,
    due: studyEmergDue_(studyTail_(ss, '口試', 2000), email, today).map(e => e.name),
    cases: { ok: cases.filter(c => c.status === '已審').length, draft: cases.filter(c => c.status !== '已審').length },
    weak: studyOralTrend_(studyTail_(ss, '口試', 2000), email).lowest };
}

function studyOralStart_(email, b) {
  const ss = studySS_();
  const today = studyToday_();
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
  const formal = !!b.formal;
  const F = formal ? { min: set.oralMin, ex: b.examiners === 2 || b.examiners === '2' ? 2 : (b.examiners ? 1 : set.oralEx), n: Math.max(1, Math.min(5, +b.stations || set.oralN)), k: Math.max(0, +b.station || 0) } : null;
  const hist = studyTail_(ss, '口試', 2000);
  const weakDim = studyOralTrend_(hist, email).lowest;
  // 沒指定主題時，本月還沒出過的必考急症優先
  let emerg = null;
  if (!b.topic) { const due = studyEmergDue_(hist, email, today); if (due.length) emerg = due[0]; }
  const wantTopic = b.topic ? String(b.topic) : (emerg ? emerg.topic : '');
  let topic, c, mat, caseId = '';
  const scope = ['mine', 'public'].indexOf(b.scope) >= 0 ? b.scope : 'all';
  if (b.source === 'bank') {
    const me = em_(email);
    const all = studyCases_(ss, email).filter(x => scope === 'mine' ? x.owner === me : scope === 'public' ? !x.owner : true);
    const pick = em => studyCasePick_(all, hist, { today: today, email: email, topic: !em && wantTopic ? wantTopic : '', keys: em ? em.keys : null });
    let card = pick(emerg);
    if (!card && emerg) { emerg = null; card = pick(null); }     // 病例庫沒有這個急症就照一般方式出
    if (!card) throw new Error('病例庫裡沒有符合的「已審」病例' + (wantTopic && !emerg ? '（' + wantTopic + '）' : '') + '，30 天內練過的不會重複。可以到「題庫」分頁新增、把草稿改成已審，或改用 AI 產生');
    const x = studyCaseToO_(card);
    c = x.c; mat = x.mat; caseId = card.id; topic = studyCatName_(card.topic) || wantTopic || '手術及併發症';
  } else {
    let r;
    try { r = studyOralAi_(ss, email, wantTopic, emerg ? emerg.name : '', scope, weakDim); }
    catch (err) { if (!emerg) throw err; r = studyOralAi_(ss, email, '', '', scope, weakDim); }   // 急症主題還沒有資料就照一般方式出
    topic = r.topic; c = r.c; mat = r.mat;
  }
  const oid = 'o' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  const O = { e: email, topic: topic, c: c, mat: mat, stage: 0, follow: '', first: '', res: [], log: [], t: Date.now(), caseId: caseId, src: b.source === 'bank' ? '病例庫' : 'AI' };
  if (F) { O.f = F; O.deadline = Date.now() + F.min * 60000; O.defer = !!b.defer; O.ans = []; }
  studyOralPut_(oid, O);
  return studyOralPublic_(O, oid);
}

function studyOralExaminer_(O, i) { return O.f && O.f.ex === 2 ? (i < 4 ? '考官甲（診斷與治療）' : '考官乙（併發症與溝通）') : ''; }

function studyOralAnswer_(email, b) {
  const text = String(b.text || '').trim().slice(0, 3000);
  if (!text) throw new Error('請先回答');
  const bad = studyPrivacy_(text);
  if (bad.length) throw new Error('回答裡好像有' + bad.join('、') + '，為了隱私沒有送出。口試只用虛構病例，請拿掉後再送。');
  const oid = String(b.oid || '');
  const O = studyOralGet_(email, oid);
  const i = O.stage;
  if (i >= STUDY_ORAL_STAGES.length) throw new Error('這場口試已經結束');
  // 正式格式：時間到（寬限 60 秒）就直接結束，沒答的階段 0 分
  if (O.deadline && Date.now() > O.deadline + 60000) return studyOralEnd_(email, { oid: oid });
  if (O.defer) {   // 延後評分：考試中不呼叫 AI，只記下回答；考完按「產生回饋」才送出（規格 9.5）
    O.ans[i] = text; O.log.push({ s: i, q: O.c.stages[i].q, a: text }); O.stage = i + 1;
    if (O.stage >= STUDY_ORAL_STAGES.length) O.pending = true;
    studyOralPut_(oid, O);
    return Object.assign(studyOralPublic_(O, oid), { comment: '' });
  }
  const st = O.c.stages[i];
  const canFollow = !O.follow;
  const answer = canFollow ? text : `第一次回答：${O.first}\n追問：${O.follow}\n追問後的回答：${text}`;
  const ev = studyOralEvalParse_(studyOralEval_(O, i, answer, canFollow ? STUDY_ORAL_FOLLOWUP_YES : STUDY_ORAL_FOLLOWUP_NO), canFollow);
  O.log.push({ s: i, q: O.follow || st.q, a: text });
  if (ev.follow) {
    O.first = text; O.follow = ev.follow;
    studyOralPut_(oid, O);
    return Object.assign(studyOralPublic_(O, oid), { comment: '' });
  }
  O.res[i] = ev; O.stage = i + 1; O.follow = ''; O.first = '';
  O.log[O.log.length - 1].score = ev.score; O.log[O.log.length - 1].c = ev.comment;
  const out = studyOralPublic_(O, oid);
  out.comment = ev.comment; out.score = ev.score;
  if (O.stage >= STUDY_ORAL_STAGES.length) return studyOralFinish_(email, oid, O, out, false);
  studyOralPut_(oid, O);
  return out;
}

// 請 AI 評一個階段（回傳 AI 原始 JSON）；answer＝考生的回答（可含追問前後）
function studyOralEval_(O, i, answer, rule) {
  const st = O.c.stages[i];
  const role = studyOralExaminer_(O, i);
  const prompt = STUDY_ORAL_EVAL_PROMPT.replace('{{case}}', `${O.c.cc}；${O.c.basics}`).replace('{{role}}', role ? `你的角色：${role}，用這個身分的口吻追問與講評。\n` : '').replace('{{stage}}', st.stage).replace('{{question}}', st.q)
    .replace('{{points}}', st.points.map(p => `- ${p.point}（refs: ${p.refs.join(',') || '無'}${p.general ? '，一般原則' : ''}）`).join('\n'))
    .replace('{{answer}}', answer).replace('{{followup_rule}}', rule);
  return aiCall_([{ type: 'text', text: prompt }], { schema: STUDY_ORAL_EVAL_SCHEMA, max: 4000 });
}

// 延後評分的場次：按「產生回饋」才把逐字稿送 AI，一個階段一次，沒答的階段 0 分
function studyOralFeedback_(email, b) {
  const oid = String(b.oid || '');
  const O = studyOralGet_(email, oid);
  if (!O.defer) throw new Error('這場不是延後評分');
  if (!O.pending) throw new Error('還沒考完，不能產生回饋');
  STUDY_ORAL_STAGES.forEach((n, i) => {
    if (O.res[i]) return;
    const text = O.ans[i];
    if (!text) { O.res[i] = null; return; }
    O.res[i] = studyOralEvalParse_(studyOralEval_(O, i, text, STUDY_ORAL_FOLLOWUP_DEFER), false);
    O.log.forEach(l => { if (l.s === i) { l.score = O.res[i].score; l.c = O.res[i].comment; } });
    studyOralPut_(oid, O);   // 中途失敗再按一次，已評的階段不重評
  });
  const out = studyOralPublic_(O, oid);
  out.stage = STUDY_ORAL_STAGES.length;
  return studyOralFinish_(email, oid, O, out, !!O.timedOut);
}

// 結束這一站：算總結、寫「口試」分頁、清掉暫存。timeout＝時間到，沒答的階段 0 分、要點全算漏掉
function studyOralFinish_(email, oid, O, out, timeout) {
  const S = studyOralSummary_(O);
  const ss = studySS_();
  const mode = O.f ? `正式 ${O.f.k + 1}/${O.f.n} 站${O.f.ex === 2 ? '・兩位考官' : ''}${timeout ? '・時間到' : ''}` : (O.src || 'AI');
  ss.getSheetByName('口試').appendRow([studyNow_(), email, O.topic, `${O.c.title}｜${O.c.cc}`.slice(0, 500),
    JSON.stringify(O.log).slice(0, 45000), S.scores.join('/'), `${S.total}/50；` + STUDY_ORAL_STAGES.map((n, k) => n + '：' + (O.res[k] ? O.res[k].comment : '（沒作答）')).join('｜').slice(0, 2000), O.caseId || '', mode,
    JSON.stringify(S.dims.reduce((o, d) => { o[d.k] = d.v; return o; }, {}))]);
  CacheService.getScriptCache().remove(STUDY_ORAL_KEY + oid);
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  out.summary = Object.assign(S, { chapters: S.chapters.map(ch => ({ ch: ch, name: (chMap[ch] || {}).name || '', link: (chMap[ch] || {}).link || '' })),
    comments: STUDY_ORAL_STAGES.map((n, k) => (O.res[k] ? O.res[k].comment : '（沒作答）')), general: STUDY_ORAL_GENERAL, timeout: !!timeout, k: O.f ? O.f.k : 0, n: O.f ? O.f.n : 1 });
  out.stage = STUDY_ORAL_STAGES.length;
  return out;
}

// 時間到：前端倒數歸零時呼叫，沒答完的階段 0 分
function studyOralEnd_(email, b) {
  const oid = String(b.oid || '');
  const O = studyOralGet_(email, oid);
  if (O.defer) {   // 延後評分：時間到只是收卷，按「產生回饋」才評分
    O.pending = true; O.timedOut = O.stage < STUDY_ORAL_STAGES.length; O.stage = STUDY_ORAL_STAGES.length;
    studyOralPut_(oid, O);
    return Object.assign(studyOralPublic_(O, oid), { comment: '' });
  }
  return studyOralFinish_(email, oid, O, studyOralPublic_(O, oid), true);
}

// ---------- 讀書計畫（站內，不用推播） ----------

// 本週的計畫（純函式）。o = { chs, today, goalCh, goalQ（0＝自動）, set, qDone（本週作答題數） }
// 讀書階段 1、2 排章節（高、中、低優先依序）；階段 3、4 沒有章節要讀，只有題數目標
function studyPlanBuild_(o) {
  const today = o.today;
  const wk = studyWeekStart_(today);
  const P = studyPhases_(o.set);
  let pi = P.findIndex(p => today >= p.from && today <= p.to);
  if (pi < 0) pi = today < P[0].from ? 0 : P.length - 1;
  const ph = P[pi];
  const reading = ph.goal === 'read1' || ph.goal === 'read';
  const rank = { '高': 0, '中': 1, '低': 2 };
  const pool = (o.chs || []).filter(c => c.ch && (ph.goal === 'read' || c.pri === '高' || c.pri === '中'));
  const queue = pool.filter(c => !c.read).sort((a, b) => (rank[a.pri] != null ? rank[a.pri] : 2) - (rank[b.pri] != null ? rank[b.pri] : 2) || (STUDY_TIER[a.topic] || 3) - (STUDY_TIER[b.topic] || 3) || a.ch - b.ch);
  const doneWk = pool.filter(c => c.read && c.doneOn && c.doneOn >= wk).sort((a, b) => a.ch - b.ch);
  const weeksLeft = Math.max(1, Math.ceil((studyDiff_(wk, ph.to) + 1) / 7));
  const auto = Math.ceil((queue.length + doneWk.length) / weeksLeft);
  const goal = reading ? (o.goalCh > 0 ? o.goalCh : auto) : 0;
  const todo = queue.slice(0, Math.max(0, goal - doneWk.length));
  const rest = queue.slice(todo.length);
  const upcoming = [];
  for (let i = 0; goal > 0 && i < 4 && rest.length > i * goal; i++) upcoming.push({ wk: studyAddDays_(wk, 7 * (i + 1)), chs: rest.slice(i * goal, (i + 1) * goal).map(x => ({ ch: x.ch, name: x.name, pri: x.pri })) });
  const moreWeeks = goal > 0 ? Math.ceil(rest.length / goal) : 0;
  const finish = reading && queue.length ? (goal > 0 ? studyAddDays_(wk, 7 * (moreWeeks + (todo.length ? 1 : 0)) - 1) : '') : '';
  const qAuto = (o.set && o.set.daily ? o.set.daily : 10) * 7;
  const qGoal = o.goalQ > 0 ? o.goalQ : qAuto;
  const day = studyDiff_(wk, today) + 1;   // 本週第幾天（1～7）
  const row = c => ({ ch: c.ch, name: c.name, topic: c.topic, pri: c.pri, read: !!c.read, link: c.link || '' });
  return {
    weekStart: wk, weekEnd: studyAddDays_(wk, 6), day: day,
    phase: { name: ph.name, desc: ph.desc, from: ph.from, to: ph.to, reading: reading, left: studyDiff_(today, ph.to) },
    ch: { goal: goal, done: doneWk.length, auto: auto, custom: o.goalCh > 0, unread: queue.length, total: pool.length, weeksLeft: weeksLeft,
      expect: Math.round(goal * day / 7), list: doneWk.map(row).concat(todo.map(row)), finish: finish, late: !!finish && finish > ph.to },
    q: { goal: qGoal, done: o.qDone || 0, auto: qAuto, custom: o.goalQ > 0, expect: Math.round(qGoal * day / 7) },
    upcoming: upcoming
  };
}

function studyWeekBrief_(P) {
  return { chGoal: P.ch.goal, chDone: P.ch.done, qGoal: P.q.goal, qDone: P.q.done, reading: P.phase.reading,
    behind: (P.ch.goal > 0 && P.ch.done < P.ch.expect) || P.q.done < P.q.expect };
}

function studyPlanLoad_(ss, email, today, D) {
  const wk = studyWeekStart_(today);
  const chs = studyMyChs_(ss, email, studyTab_(ss, '章節').rows.map(studyCh_));
  const qDone = studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email && studyD_(r[0]) >= wk).length;
  const g = studyTab_(ss, '計畫').rows.find(r => em_(r[0]) === email) || [];
  const set = D ? D.set : studySettings_([]);
  const R = studyPlanBuild_({ chs: chs, today: today, goalCh: +g[1] || 0, goalQ: +g[2] || 0, set: set, qDone: qDone });
  R.exam = { date: set.examDate, days: studyDiff_(today, set.examDate), mine: !!set.mine, sprint: studyAddDays_(set.examDate, -STUDY_SPRINT), final: studyAddDays_(set.examDate, -STUDY_FINAL) };
  return R;
}

function studyPlanApi_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const set = studyMySet_(ss, email);
  return studyPlanLoad_(ss, email, today, { set: set });
}

// 標章節讀完／取消（寫章節分頁的「已讀」與「讀完日期」；章節分頁是全科共用，不分使用者）
function studyReadApi_(email, b) {
  const ch = +b.ch || 0;
  if (!ch) throw new Error('沒有章號');
  return studyLock_(() => {
    const ss = studySS_();
    const T = studyTab_(ss, '章節');
    const i = T.rows.findIndex(r => +r[0] === ch);
    if (i < 0) throw new Error('找不到第 ' + ch + ' 章');
    const done = b.done !== false && b.done !== 'false' && b.done !== 0;
    if (studyInside_(email)) {
      T.sh.getRange(i + 2, 5, 1, 1).setValues([[done]]);
      T.sh.getRange(i + 2, 10, 1, 1).setValues([[done ? studyToday_() : '']]);
    } else {   // 外院帳號：只記在自己的「計畫」列
      const m = studyMyRead_(ss, email);
      if (done) m[ch] = studyToday_(); else delete m[ch];
      const P = studyTab_(ss, '計畫'), j = P.rows.findIndex(r => em_(r[0]) === email);
      if (j >= 0) P.sh.getRange(j + 2, 4, 1, 1).setValues([[JSON.stringify(m)]]); else P.sh.appendRow([email, 0, 0, JSON.stringify(m)]);
    }
    const today = studyToday_();
    const set = studyMySet_(ss, email);
    return studyPlanLoad_(ss, email, today, { set: set });
  });
}

// 調整每週目標（0＝自動）
function studyPlanSet_(email, b) {
  const num = v => Math.max(0, Math.min(500, Math.round(+v || 0)));
  let exam = null;   // 沒帶 exam 就不動；空字串＝改回全科共用的日期
  if (b.exam !== undefined) {
    exam = String(b.exam || '').trim();
    if (exam && (!/^\d{4}-\d{2}-\d{2}$/.test(exam) || isNaN(Date.parse(exam)) || exam <= studyToday_() || studyDiff_(studyToday_(), exam) > 3650)) throw new Error('考試日期要是今天以後的日期');
  }
  return studyLock_(() => {
    const ss = studySS_();
    const T = studyTab_(ss, '計畫');
    const i = T.rows.findIndex(r => em_(r[0]) === email);
    const old = i >= 0 ? T.rows[i] : [], keep = (k, j) => (b[k] === undefined ? num(old[j]) : num(b[k]));
    const row = [email, keep('chapters', 1), keep('questions', 2)];
    if (i >= 0) T.sh.getRange(i + 2, 1, 1, 3).setValues([row]); else T.sh.appendRow(row);
    if (exam !== null) T.sh.getRange((i >= 0 ? i : T.rows.length) + 2, 5, 1, 1).setValues([[exam]]);
    const set = studyMySet_(ss, email);
    return studyPlanLoad_(ss, email, studyToday_(), { set: set });
  });
}

// ---------- 前輩考點清單（「考點」分頁；計畫分頁顯示，每個人自己打勾「講得出來」） ----------
function studyFocusList_(ss) {
  return studyTab_(ss, '考點').rows.filter(r => String(r[0]).trim()).map(r => {
    const topic = studyCatName_(r[0]) || String(r[0]).trim();
    return { topic: topic, tier: +r[1] || 3, hard: String(r[2] || ''), roi: String(r[3] || ''), prep: String(r[4] || ''), tip: String(r[6] || ''),
      points: String(r[5] || '').split('\n').map(x => x.trim()).filter(Boolean).map(x => ({ id: studyHash_(topic + studyNorm_(x)), t: x })) };
  }).sort((a, b) => a.tier - b.tier);   // 同梯隊照分頁裡的順序
}
function studyFocusMine_(r) { try { const m = JSON.parse(String((r || [])[5] || '') || '{}'); return m && typeof m === 'object' && !Array.isArray(m) ? m : {}; } catch (e) { return {}; } }
function studyFocusApi_(email) {
  if (!studyInside_(email)) return { list: [], done: {} };
  const ss = studySS_();
  return { list: studyFocusList_(ss), done: studyFocusMine_(studyTab_(ss, '計畫').rows.find(r => em_(r[0]) === email)) };
}
function studyFocusTick_(email, b) {
  if (!studyInside_(email)) throw new Error('只開放科內帳號');
  const id = String(b.id || '');
  return studyLock_(() => {
    const ss = studySS_(), known = {};
    studyFocusList_(ss).forEach(x => x.points.forEach(p => { known[p.id] = 1; }));
    if (!known[id]) throw new Error('找不到這個考點，請重新整理');
    const T = studyTab_(ss, '計畫'), i = T.rows.findIndex(r => em_(r[0]) === email), m = studyFocusMine_(T.rows[i]);
    if (b.on) m[id] = studyToday_(); else delete m[id];
    Object.keys(m).forEach(k => { if (!known[k]) delete m[k]; });   // 考點改了字，舊的勾清掉
    if (i < 0) T.sh.appendRow([email, 0, 0, '', '', JSON.stringify(m)]);
    else T.sh.getRange(i + 2, 6, 1, 1).setValues([[JSON.stringify(m)]]);
    return { done: m };
  });
}

// ---------- 產生解析（考古題只有答案沒有解析） ----------
function studyExplain_(email, b) {
  const id = String(b.id || '');
  const ss = studySS_();
  const T = studyTab_(ss, '題目');
  const i = T.rows.findIndex(r => String(r[0]) === id);
  if (i < 0 || (String(T.rows[i][19] || '').trim() && em_(T.rows[i][19]) !== em_(email))) throw new Error('找不到這題');
  const q = studyQ_(T.rows[i]);
  if (q.exp) return { exp: q.exp, cached: true };
  if (!studyUsable_(q)) throw new Error('這題的答案或選項不完整，不能產生解析');
  studyAiTick_(email);
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const topic = studyTopic_(q, chMap);
  const topicOf = x => studyTopic_(x, chMap);
  const facts = studyTab_(ss, '必背').rows.map(studyFact_).filter(f => (f.item || f.content) && topicOf(f) === topic && !studyIsMnemo_(f));
  const key = studyKeys_(q.q + ' ' + q.opts.join(' '));
  // 必背挑和題目最相關的 15 筆；知識庫挑題目所在章（或同主題最像的章）最相關的段落
  const fs = facts.map(f => ({ f: f, s: studyOverlap_(key, studyKeys_(f.item + ' ' + f.content)) })).sort((a, b) => b.s - a.s).slice(0, 15).map(x => x.f);
  const kb = studyKb_(chMap, { ch: q.ch, topic: topic, key: key, max: STUDY_KB_EXPLAIN });
  const mat = studyPackTrim_(kb.concat(studyOralMaterial_(fs, [])), STUDY_PACK_MAX);
  const prompt = STUDY_EXPLAIN_PROMPT.replace('{{q}}', q.q).replace('{{opts}}', q.opts.map((o, k) => 'ABCDE'[k] + '. ' + o.replace(/^[A-E][.．、)）]\s*/, '')).join('\n'))
    .replace('{{ans}}', q.ans).replace('{{material}}', mat.length ? mat.map(x => `[${x.id}] ${x.text}${x.src ? '（' + x.src + '）' : ''}`).join('\n') : '（沒有）');
  let r = null, cites = [];
  if (studyFsOn_()) {
    try { const x = studyFsCall_(prompt.replace('{{fs}}', STUDY_FS_EXPLAIN_NOTE), STUDY_EXPLAIN_SCHEMA, 3000); r = x.obj; cites = x.cites; }
    catch (e) { console.log('指引庫解析失敗，改用 Notion 知識庫', e); }
  }
  if (!r || !r.explanation) r = aiCall_([{ type: 'text', text: prompt.replace('{{fs}}', '') }], { schema: STUDY_EXPLAIN_SCHEMA, max: 3000 });
  const text = String((r && r.explanation) || '').trim().slice(0, 1500);
  if (!text) throw new Error('AI 沒有回傳解析，請再試一次');
  const srcs = [];
  kb.forEach(x => { const t = 'Ch ' + x.ch; if (srcs.indexOf(t) < 0) srcs.push(t); });
  const by = [];
  if (srcs.length) by.push('Notion 知識庫 ' + srcs.join('、'));
  if (srcs.length && fs.length) by[0] += '＋必背';
  if (cites.length) by.push('指引庫 ' + studyFsCiteText_(cites));
  const exp = '【AI 解析，待查證】' + text + (by.length ? '\n（依據：' + by.join('；') + '）' : '');
  return studyLock_(() => {
    const T2 = studyTab_(ss, '題目');
    const j = T2.rows.findIndex(x => String(x[0]) === id);
    if (j >= 0 && !String(T2.rows[j][8] || '').trim()) { T2.sh.getRange(j + 2, 9, 1, 1).setValues([[exp]]); return { exp: exp }; }
    return { exp: String((T2.rows[j] || [])[8] || exp), cached: true };
  });
}


// ---------- 錯題本：答錯過的題目、盲點筆記、相關必背 ----------
// 錯題依「錯的次數」排，同次數最近錯的在前；答對次數多於答錯次數、且盒號 ≥ 4（已經穩定記住）的不列，除非寫了盲點
function studyWrong_(email, b) {
  const ss = studySS_();
  const me = em_(email);
  const qMap = {};
  studyQs_(ss, me).forEach(q => { qMap[q.id] = q; });
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const st = {};
  studyTab_(ss, '狀態').rows.forEach(r => { if (em_(r[0]) === me) st[String(r[1])] = +r[2] || 0; });
  const notes = {};
  studyTab_(ss, '錯題筆記').rows.forEach(r => { if (em_(r[0]) === me && String(r[2] || '').trim()) notes[String(r[1])] = String(r[2]); });
  const agg = {};
  studyTail_(ss, '作答', 20000).forEach(r => {
    if (em_(r[1]) !== me) return;
    const id = String(r[2]);
    const a = agg[id] || (agg[id] = { n: 0, wrong: 0, last: '' });
    a.n++;
    if (String(r[5]) === '錯') { a.wrong++; const d = studyD_(r[0]); if (d > a.last) a.last = d; }
  });
  const topic = String((b && b.topic) || '');
  const all = Object.keys(agg).filter(id => qMap[id] && (agg[id].wrong > 0 || notes[id])).map(id => {
    const q = qMap[id], a = agg[id];
    return Object.assign(studyItem_(q, chMap), { wrong: a.wrong, n: a.n, last: a.last, box: st[id] || 0, note: notes[id] || '' });
  }).filter(x => x.note || !(x.box >= 4 && x.n - x.wrong > x.wrong));
  Object.keys(notes).forEach(id => { if (!agg[id] && qMap[id]) all.push(Object.assign(studyItem_(qMap[id], chMap), { wrong: 0, n: 0, last: '', box: st[id] || 0, note: notes[id] })); });
  const topics = {};
  all.forEach(x => { const t = topics[x.topic] || (topics[x.topic] = { topic: x.topic, n: 0, hard: 0 }); t.n++; if (x.wrong >= 2) t.hard++; });
  const list = all.filter(x => !topic || x.topic === topic).sort((x, y) => (y.wrong - x.wrong) || (y.last > x.last ? 1 : y.last < x.last ? -1 : 0));
  return { total: all.length, hard: all.filter(x => x.wrong >= 2).length, topics: Object.keys(topics).map(k => topics[k]).sort((x, y) => y.n - x.n), list: list.slice(0, Math.max(1, Math.min(300, +(b && b.max) || 150))) };
}
// 「我的盲點」：每人每題一則，空白就刪掉
function studyNote_(email, b) {
  const id = String(b.id || '');
  const note = String(b.note || '').replace(/\r/g, '').trim().slice(0, 500);
  if (!id) throw new Error('沒有題目 id');
  const pv = studyPrivacy_(note);
  if (pv.length) throw new Error('筆記疑似含' + pv.join('、') + '，沒有存');
  return studyLock_(() => {
    const ss = studySS_();
    const me = em_(email);
    if (!studyQs_(ss, me).some(q => q.id === id)) throw new Error('找不到這題');
    const T = studyTab_(ss, '錯題筆記');
    const i = T.rows.findIndex(r => em_(r[0]) === me && String(r[1]) === id);
    if (!note) { if (i >= 0) T.sh.deleteRow(i + 2); return { note: '' }; }
    if (i >= 0) T.sh.getRange(i + 2, 3, 1, 2).setValues([[note, studyToday_()]]);
    else T.sh.appendRow([me, id, note, studyToday_()]);
    return { note: note };
  });
}
// 關鍵字：英文 4 個字母以上的字、中文兩字詞（去掉常見的題目用語）
const STUDY_STOP = '下列敘述何者錯誤正確不正確以下關於有關病人患者治療可能常見最常應該是否以上皆非為非為是選項';
function studyKeys_(s) {
  const t = String(s || '').toLowerCase(), k = {};
  (t.match(/[a-z][a-z0-9\-]{3,}/g) || []).forEach(w => { k[w] = 1; });
  const zh = t.replace(/[^一-鿿]+/g, ' ');
  zh.split(' ').forEach(seg => { for (let i = 0; i + 1 < seg.length; i++) { const w = seg.substr(i, 2); if (STUDY_STOP.indexOf(w) < 0) k[w] = 1; } });
  return k;
}
// 必背的一列；項目以「🧠」開頭的是口訣
function studyFact_(r) { return { ch: +r[0] || 0, item: String(r[1] || ''), content: String(r[2] || ''), pg: +r[3] || 0, src: String(r[4] || ''), topic: studyCatName_(r[5]) || String(r[5] || '').trim() }; }
function studyIsMnemo_(f) { return /^\s*🧠/.test(f.item); }
// 口訣一覽：依 12 類分組
function studyMnemos_(email) {
  const ss = studySS_();
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const by = {};
  studyTab_(ss, '必背').rows.map(studyFact_).filter(studyIsMnemo_).forEach(f => { const t = studyTopic_(f, chMap); (by[t] = by[t] || []).push({ item: f.item.replace(/^\s*🧠\s*/, ''), content: f.content, src: f.src }); });
  return { topics: STUDY_CATS.map(c => c[0]).filter(t => by[t]).map(t => ({ topic: t, list: by[t] })) };
}
function studyOverlap_(a, b) { let n = 0; Object.keys(a).forEach(w => { if (b[w]) n += /^[a-z]/.test(w) ? 2 : 1; }); return n; }
function studyRelated_(email, b) {
  const id = String(b.id || '');
  const ss = studySS_();
  const q = studyQs_(ss, email).find(x => x.id === id);
  if (!q) throw new Error('找不到這題');
  const chMap = {};
  const chs = studyTab_(ss, '章節').rows.map(studyCh_);
  chs.forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const topic = studyTopic_(q, chMap);
  const L = q.ans.split('/').map(x => q.opts['ABCDE'.indexOf(x)] || '').join(' ');
  const key = studyKeys_(q.q + ' ' + q.opts.join(' ') + ' ' + L + ' ' + L);   // 正解選項的字多算一次
  const facts = studyTab_(ss, '必背').rows.map(studyFact_)
    .filter(f => f.item || f.content)
    .map(f => ({ f: f, s: studyOverlap_(key, studyKeys_(f.item + ' ' + f.content)) + (studyTopic_(f, chMap) === topic ? 2 : 0) }))
    // 同主題重疊 3 分、跨主題要 5 分才算（必背表大了以後避免張冠李戴）
    .filter(x => x.s >= 5).sort((x, y) => y.s - x.s);
  const pickF = x => ({ item: x.f.item.replace(/^\s*🧠\s*/, ''), content: x.f.content.slice(0, 600), ch: x.f.ch, pg: x.f.pg, src: x.f.src, link: (chMap[x.f.ch] || {}).link || '' });
  const mnemos = facts.filter(x => studyIsMnemo_(x.f)).slice(0, 2).map(pickF);
  const plainF = facts.filter(x => !studyIsMnemo_(x.f)).slice(0, 5).map(pickF);
  const chapters = chs.filter(c => c.ch && c.topic && (STUDY_TOPIC_MAP[c.topic] || c.topic) === topic)
    .map(c => ({ c: c, s: studyOverlap_(key, studyKeys_(c.name)) + (c.ch === q.ch ? 10 : 0) + (c.link ? 1 : 0) }))
    .filter(x => x.s >= 2).sort((x, y) => y.s - x.s).slice(0, 3)
    .map(x => ({ ch: x.c.ch, name: x.c.name, link: x.c.link }));
  let trials = [];
  try { trials = studyNewsMatch_(studyNewsRows_(ss), topic, q.q + ' ' + q.opts.join(' ')); } catch (e) { }   // 新證據只是附加，讀不到不影響相關必背
  return { topic: topic, facts: plainF, mnemos: mnemos, chapters: chapters, trials: trials };
}

// ---------- 補主題（考卷第 121～150 題、筆記系統的題目常沒有 12 類主題，統計會全算到「手術及併發症」） ----------
const STUDY_CLASSIFY_N = 30;
// 這個人能補的題目：自己上傳的；管理員另外可以補公用題庫
function studyNoTopic_(rows, email) {
  const me = em_(email), adm = typeof admin_ === 'function' && admin_(email);
  const out = [];
  rows.forEach((r, i) => {
    const q = studyQ_(r);
    if (!q.id || q.type !== 'mcq' || studyCatName_(String(q.topic).split(/[、,，]/)[0])) return;
    if (q.owner ? q.owner !== me : !adm) return;
    out.push({ i: i, q: q });
  });
  return out;
}
function studyClassify_(email, b) {
  const ss = studySS_();
  const todo = studyNoTopic_(studyTab_(ss, '題目').rows, email);
  if (!todo.length) return { done: 0, left: 0 };
  const batch = todo.slice(0, Math.max(1, Math.min(STUDY_CLASSIFY_N, +(b && b.n) || STUDY_CLASSIFY_N)));
  const cats = STUDY_CATS.map(c => c[0]);
  const prompt = '把下面台灣泌尿科專科考試的選擇題，各分到這 12 類其中一類（只能用這 12 個名稱，一字不差）：\n' + cats.join('、') +
    '\n腫瘤類：腎、輸尿管、膀胱腫瘤歸「腎臟／輸尿管／膀胱腫瘤」；腎上腺、睪丸、陰莖腫瘤歸「腎上腺＆外生殖器腫瘤」；前列腺增生與癌都歸「前列腺疾病含癌症」。基礎生理、解剖、影像、腎功能歸「生理解剖」。\n\n' +
    batch.map(x => `[${x.q.id}] ${x.q.q.slice(0, 300)}｜${x.q.opts.map(o => o.slice(0, 60)).join('／')}`).join('\n');
  const r = aiCall_([{ type: 'text', text: prompt }], { schema: STUDY_CLASSIFY_SCHEMA, max: 4000 });
  const got = {};
  ((r && r.items) || []).forEach(x => { const c = studyCatName_(x && x.cat); if (c && x.id) got[String(x.id)] = c; });
  return studyLock_(() => {
    const T = studyTab_(ss, '題目');
    let done = 0;
    batch.forEach(x => {
      const c = got[x.q.id];
      if (!c) return;
      const j = String((T.rows[x.i] || [])[0]) === x.q.id ? x.i : T.rows.findIndex(r2 => String(r2[0]) === x.q.id);   // 期間有人上傳／刪除，列號可能變了
      if (j < 0 || studyCatName_(String(T.rows[j][4] || '').split(/[、,，]/)[0])) return;
      T.sh.getRange(j + 2, 5, 1, 1).setValues([[c]]);
      done++;
    });
    return { done: done, left: Math.max(0, todo.length - done) };
  });
}

// ---------- 個人題庫（使用者自己上傳，只有本人看得到） ----------
// 筆試題寫進「題目」分頁，「擁有者」欄填上傳者的 email；口試題寫進「口試題庫」分頁。
// 所有讀題的地方都走 studyQs_／studyOralBank_，只會看到公用題庫＋自己的，別人的看不到、也不會算進任何人的統計。
const STUDY_UP_MAX = 1500, STUDY_UP_TOTAL = 5000;
function studyHash_(s) { let h = 2166136261; for (let i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619) >>> 0; } return h.toString(36); }
function studyNorm_(s) { return String(s || '').replace(/[\s\u3000]+/g, '').replace(/[，。、；：？！（）()「」『』,.;:?!"'\-]/g, ''); }
function studyCatName_(t) {
  const s = String(t || '').trim();
  if (!s) return '';
  for (let i = 0; i < STUDY_CATS.length; i++) if (STUDY_CATS[i][0] === s) return s;
  if (STUDY_TOPIC_MAP[s]) return STUDY_TOPIC_MAP[s];
  const k = studyNorm_(s);
  for (let i = 0; i < STUDY_CATS.length; i++) if (studyNorm_(STUDY_CATS[i][0]).indexOf(k) === 0 || k.indexOf(studyNorm_(STUDY_CATS[i][0])) === 0) return STUDY_CATS[i][0];
  return '';
}
function studyOralBank_(ss, email) {
  const me = em_(email);
  return studyTab_(ss, '口試題庫').rows.filter(r => (!String(r[0] || '').trim() || em_(r[0]) === me) && String(r[2] || '').trim())
    .map(r => ({ topic: String(r[1] || ''), q: String(r[2] || ''), pts: String(r[3] || ''), src: String(r[4] || ''), year: String(r[5] || ''), ch: 0, mine: !!String(r[0] || '').trim() }));
}

// 檢查上傳的列：回傳 { rows: 可寫入的列, bad: [{no, why}] }。mcq 列＝{ q, opts[], ans, topic, year, no, exp, src }
function studyUploadCheck_(kind, list) {
  const rows = [], bad = [], seen = {};
  (list || []).forEach((x, i) => {
    const no = i + 1;
    let q = String((x && x.q) || '').replace(/\s+/g, ' ').trim();
    if (!q && kind === 'img') q = '這張影像的重點發現與診斷？';
    if (!q) { bad.push({ no, why: '沒有題目' }); return; }
    if (q.length > 3000) { bad.push({ no, why: '題目太長' }); return; }
    const text = kind === 'img' ? [q, x.ans].join(' ') : kind === 'mcq' ? q + ' ' + ((x.opts || []).join(' ')) : kind === 'case' ? [q, x.hx, x.ddx, x.work, x.img, x.stage, x.tx, x.comp, x.fu].join(' ') : q + ' ' + String(x.pts || '');
    const pv = studyPrivacy_(text);
    if (pv.length) { bad.push({ no, why: '疑似含' + pv.join('、') + '，沒有上傳' }); return; }
    const key = kind === 'img' ? String(x.url || '').trim() : studyNorm_(q).slice(0, 60);
    if (seen[key]) { bad.push({ no, why: '和第 ' + seen[key] + ' 列重複' }); return; }
    seen[key] = no;
    if (kind === 'mcq') {
      const opts = (x.opts || []).map(o => String(o || '').replace(/^\s*[(（]?[A-Ea-e][)）.．、]\s*/, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
      if (opts.length < 2 || opts.length > 5) { bad.push({ no, why: '選項要 2～5 個（現在 ' + opts.length + '）' }); return; }
      const raw = String(x.ans || '').trim().toUpperCase();
      const ans = studyAnsNorm_(raw, opts.length);
      rows.push({ q, opts, ans, ansRaw: raw, topic: studyCatName_(x.topic), topicRaw: String(x.topic || ''), year: String(x.year || '').trim().slice(0, 8), no: +x.no || 0, exp: String(x.exp || '').trim().slice(0, 2000), src: String(x.src || '').trim().slice(0, 100) });
    } else if (kind === 'img') {
      const url = studyImgUrl_(x.url);
      if (!url) { bad.push({ no, why: '圖片連結要是 https 網址（不能是 IP 或院內網址）' }); return; }
      if (!String(x.ans || '').trim()) { bad.push({ no, why: '沒有答案' }); return; }
      rows.push({ q, url, topic: studyCatName_(x.topic), kind: studyImgKind_(x.kind), ans: String(x.ans).replace(/\s+/g, ' ').trim().slice(0, 1000), src: String(x.src || '').trim().slice(0, 100) });
    } else if (kind === 'case') {
      const f = k => String(x[k] || '').replace(/[ \t]+/g, ' ').trim().slice(0, 2000);
      if (!f('hx')) { bad.push({ no, why: '沒有「主訴與病史」' }); return; }
      rows.push({ q, topic: studyCatName_(x.topic), topicRaw: String(x.topic || ''), hx: f('hx'), ddx: f('ddx'), work: f('work'), img: f('img'), stage: f('stage'), tx: f('tx'), comp: f('comp'), fu: f('fu'), src: String(x.src || '').trim().slice(0, 100), status: /草稿/.test(x.status || '') ? '草稿' : '已審' });
    } else {
      rows.push({ q, pts: String(x.pts || '').replace(/\s+/g, ' ').trim().slice(0, 1500), topic: studyCatName_(x.topic), topicRaw: String(x.topic || ''), year: String(x.year || '').trim().slice(0, 8), src: String(x.src || '').trim().slice(0, 100) });
    }
  });
  return { rows, bad };
}

function studyUpload_(email, b) {
  const kind = ['oral', 'case', 'img'].indexOf(b.kind) >= 0 ? b.kind : 'mcq';
  const list = Array.isArray(b.rows) ? b.rows : [];
  if (!list.length) throw new Error('沒有收到任何題目');
  if (list.length > STUDY_UP_MAX) throw new Error('一次最多上傳 ' + STUDY_UP_MAX + ' 題，請分成幾個檔案');
  const chk = studyUploadCheck_(kind, list);
  return studyLock_(() => {
    const ss = studySS_();
    // 管理員可以勾「放進公用題庫」（筆試題、口試題）：擁有者欄空白，所有人都練得到
    const pub = !!b.public && (kind === 'mcq' || kind === 'oral') && typeof admin_ === 'function' && admin_(email);
    const me = pub ? '' : em_(email), today = studyToday_();
    let added = 0, updated = 0, review = 0;
    if (kind === 'mcq') {
      const T = studyTab_(ss, '題目');
      const mineIdx = {};
      let mineN = 0;
      T.rows.forEach((r, i) => { if (em_(r[19]) === me) { mineIdx[String(r[0])] = i; mineN++; } });
      if (pub) mineN = 0;
      const add = [];
      chk.rows.forEach(x => {
        const id = 'u' + studyHash_(me + '|' + studyNorm_(x.q).slice(0, 60));
        const status = x.ans ? '啟用' : '待查';
        const why = x.ans ? '' : (x.ansRaw ? '答案「' + x.ansRaw + '」不是單一字母（送分或更正？）' : '沒有答案');
        if (!x.ans) review++;
        const zone = x.no > 120 ? '考古題' : (x.no > 0 ? '新題' : '');
        const row = [id, 'mcq', '', '', x.topic, x.q, JSON.stringify(x.opts), x.ans, x.exp, '', x.src || (pub ? '公用題庫' : '個人題庫'), today, status, why, x.year, x.no || '', zone, x.year, '', me];
        if (id in mineIdx) { T.sh.getRange(mineIdx[id] + 2, 1, 1, row.length).setValues([row]); updated++; }
        else add.push(row);
      });
      if (mineN + add.length > STUDY_UP_TOTAL) throw new Error('個人題庫最多 ' + STUDY_UP_TOTAL + ' 題，請先刪掉一些再上傳');
      if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
      added = add.length;
    } else if (kind === 'img') {
      const T = studyTab_(ss, '影像');
      const mineIdx = {};
      let mineN = 0;
      T.rows.forEach((r, i) => { if (em_(r[7]) === me) { mineIdx[String(r[0])] = i; mineN++; } });
      const add = [];
      chk.rows.forEach(x => {
        const id = 'i' + studyHash_(me + '|' + x.url);
        const row = [id, x.url, x.topic, x.kind, x.q, x.ans, x.src, me, '啟用', today];
        if (id in mineIdx) { T.sh.getRange(mineIdx[id] + 2, 1, 1, row.length).setValues([row]); updated++; } else add.push(row);
      });
      if (mineN + add.length > 1000) throw new Error('個人影像最多 1000 張，請先刪掉一些再上傳');
      if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
      added = add.length;
    } else if (kind === 'case') {
      const T = studyTab_(ss, '病例');
      const mineIdx = {};
      let mineN = 0;
      T.rows.forEach((r, i) => { if (em_(r[12]) === me) { mineIdx[String(r[0])] = i; mineN++; } });
      const add = [];
      chk.rows.forEach(x => {
        const id = 'c' + studyHash_(me + '|' + studyNorm_(x.q));
        const row = [id, x.topic, x.q, x.hx, x.ddx, x.work, x.img, x.stage, x.tx, x.comp, x.fu, x.src, me, x.status, today];
        if (id in mineIdx) { T.sh.getRange(mineIdx[id] + 2, 1, 1, row.length).setValues([row]); updated++; } else add.push(row);
      });
      if (mineN + add.length > 500) throw new Error('個人病例庫最多 500 張，請先刪掉一些再上傳');
      if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
      added = add.length;
    } else {
      const T = studyTab_(ss, '口試題庫');
      const have = {};
      let mineN = 0;
      T.rows.forEach((r, i) => { if (em_(r[0]) === me) { have[studyNorm_(r[2]).slice(0, 60)] = i; mineN++; } });
      if (pub) mineN = 0;
      const add = [];
      chk.rows.forEach(x => {
        const row = [me, x.topic, x.q, x.pts, x.src, x.year, today];
        const k = studyNorm_(x.q).slice(0, 60);
        if (k in have) { T.sh.getRange(have[k] + 2, 1, 1, row.length).setValues([row]); updated++; }
        else add.push(row);
      });
      if (mineN + add.length > STUDY_UP_TOTAL) throw new Error('個人口試題庫最多 ' + STUDY_UP_TOTAL + ' 題，請先刪掉一些再上傳');
      if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
      added = add.length;
    }
    const noTopic = chk.rows.filter(x => !x.topic).length;
    return { kind: kind, public: pub, added: added, updated: updated, review: review, noTopic: noTopic, bad: chk.bad.slice(0, 30), badN: chk.bad.length };
  });
}

function studyBankInfo_(email) {
  const ss = studySS_();
  const me = em_(email);
  const mine = studyTab_(ss, '題目').rows.map(studyQ_).filter(q => q.owner === me);
  const oralAll = studyOralBank_(ss, me), cases = studyCases_(ss, me);
  const years = {};
  mine.forEach(q => { if (q.year) years[q.year] = (years[q.year] || 0) + 1; });
  return { admin: typeof admin_ === 'function' && !!admin_(email), mcq: mine.length, usable: mine.filter(studyUsable_).length, review: mine.filter(q => q.status === '待查').length, oral: oralAll.filter(o => o.mine).length, oralPublic: oralAll.filter(o => !o.mine).length,
    cases: cases.filter(c => c.owner === me).length, casesPublic: cases.filter(c => !c.owner).length,
    imgs: studyImgs_(ss, me).filter(x => x.owner === me).length, imgsPublic: studyImgs_(ss, me).filter(x => !x.owner).length,
    years: Object.keys(years).sort().map(y => ({ year: y, n: years[y] })), max: STUDY_UP_TOTAL, noTopic: studyNoTopic_(studyTab_(ss, '題目').rows, email).length };
}

// 刪除自己上傳的題目（不會動公用題庫，也不會動別人的）。kind: mcq／oral／all
function studyBankDelete_(email, b) {
  const kind = ['oral', 'mcq', 'case', 'img'].indexOf(b.kind) >= 0 ? b.kind : 'all';
  return studyLock_(() => {
    const ss = studySS_();
    const me = em_(email);
    const out = { mcq: 0, oral: 0, cases: 0, imgs: 0 };
    const wipe = (tab, col) => {
      const T = studyTab_(ss, tab);
      const keep = T.rows.filter(r => em_(r[col]) !== me);
      const gone = T.rows.length - keep.length;
      if (!gone) return 0;
      const w = STUDY_TABS[tab].length;
      T.sh.getRange(2, 1, T.rows.length, w).clearContent();
      if (keep.length) T.sh.getRange(2, 1, keep.length, w).setValues(keep);
      return gone;
    };
    if (kind === 'mcq' || kind === 'all') out.mcq = wipe('題目', 19);
    if (kind === 'oral' || kind === 'all') out.oral = wipe('口試題庫', 0);
    if (kind === 'case' || kind === 'all') out.cases = wipe('病例', 12);
    if (kind === 'img' || kind === 'all') out.imgs = wipe('影像', 7);
    return out;
  });
}

// ---------- 病例庫管理（study.cases／caseGen／caseSet） ----------
function studyCasesApi_(email) {
  const ss = studySS_(), me = em_(email);
  return { list: studyCases_(ss, me).map(c => ({ id: c.id, topic: c.topic, title: c.title, status: c.status, src: c.src, mine: c.owner === me })) };
}

// AI 依題庫資料產生病例，存成「草稿」（要自己看過改成「已審」才會進練習）
function studyCaseGen_(email, b) {
  const topic = b.topic ? String(b.topic) : '';
  const r = studyOralAi_(studySS_(), email, topic, String(b.focus || '').slice(0, 40));
  const P = i => r.c.stages[i].points.map(p => p.point).join('\n');
  const srcs = [];
  r.c.stages.forEach(st => st.points.forEach(p => p.refs.forEach(id => { const m = r.mat.find(x => x.id === id); if (m && m.src && srcs.indexOf(m.src) < 0) srcs.push(m.src); })));
  const row = ['c' + studyHash_(em_(email) + '|' + Date.now() + '|' + r.c.title), r.topic, r.c.title, [r.c.cc, r.c.basics].filter(Boolean).join(' '), P(0), P(1), '', P(2), P(3), P(4), '',
    ('AI 產生（待查證）' + (srcs.length ? '：' + srcs.slice(0, 4).join('；') : '')).slice(0, 100), em_(email), '草稿', studyToday_()];
  return studyLock_(() => {
    const T = studyTab_(studySS_(), '病例');
    T.sh.getRange(T.sh.getLastRow() + 1, 1, 1, row.length).setValues([row]);
    return { id: row[0], title: row[2], topic: row[1] };
  });
}

// 改自己病例的狀態（已審／草稿）或刪除；公用病例不能改
function studyCaseSet_(email, b) {
  const id = String(b.id || ''), me = em_(email);
  return studyLock_(() => {
    const T = studyTab_(studySS_(), '病例');
    const i = T.rows.findIndex(r => String(r[0]) === id && em_(r[12]) === me);
    if (i < 0) throw new Error('找不到這張病例（公用病例不能修改）');
    if (b.status === '刪除') {
      const keep = T.rows.filter((r, k) => k !== i), w = STUDY_TABS['病例'].length;
      T.sh.getRange(2, 1, T.rows.length, w).clearContent();
      if (keep.length) T.sh.getRange(2, 1, keep.length, w).setValues(keep);
    } else if (b.status === '已審' || b.status === '草稿') T.sh.getRange(i + 2, 14, 1, 1).setValues([[b.status]]);
    else throw new Error('狀態只能是已審、草稿或刪除');
    return true;
  });
}

// ---------- 影像判讀練習（規格 9.7） ----------
// 圖片連結只存網址（放在使用者自己的 Drive 或公開教學網站），不存圖片本身。只用教科書圖片或公開教學影像；醫院 PACS 影像不得上傳。
const STUDY_IMG_KINDS = ['KUB', '尿路攝影', 'VCUG', '超音波', 'CT', 'MRI', '血管攝影', '尿路動力學', '核醫', '病理', '結石分析', '尿液鏡檢', '內視鏡', '圖表'];
function studyImgKind_(t) {
  const k = String(t || '').trim().toLowerCase();
  for (let i = 0; i < STUDY_IMG_KINDS.length; i++) if (STUDY_IMG_KINDS[i].toLowerCase() === k) return STUDY_IMG_KINDS[i];
  if (/動力學|urodynamic/.test(k)) return '尿路動力學';
  if (/核醫|nuclear|scan|dmsa|mag3/.test(k)) return '核醫';
  if (/病理|patholog/.test(k)) return '病理';
  if (/結石|stone|crystal|繞射|xrd|紅外線|ftir/.test(k)) return '結石分析';
  if (/尿沉渣|尿液|鏡檢|urinalysis|sediment/.test(k)) return '尿液鏡檢';
  if (/內視鏡|膀胱鏡|輸尿管鏡|cystosc|ureterosc|endosc/.test(k)) return '內視鏡';
  if (/超音波|ultraso|sono/.test(k)) return '超音波';
  if (/血管攝影|angiogra/.test(k)) return '血管攝影';
  if (/尿路攝影|尿道攝影|腎盂攝影|ivu|ivp|urogra|pyelogra|urethrogra|^r[up]g$/.test(k)) return '尿路攝影';
  return k ? '其他' : '';
}
// 網址整理：只收 https；不收 IP 或沒有網域的院內網址（醫院 PACS）；Google Drive 分享連結轉成可顯示的縮圖網址。不合格回傳 ''
function studyImgUrl_(u) {
  const t = String(u || '').trim();
  if (!/^https:\/\//i.test(t) || t.length > 600) return '';
  const host = (t.match(/^https:\/\/([^\/?#:]+)/i) || [])[1] || '';
  if (!/\./.test(host) || /^\d{1,3}(\.\d{1,3}){3}$/.test(host) || /(^|\.)(local|lan|intra|internal|corp)$/i.test(host) || /pacs/i.test(host)) return '';
  const m = t.match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([\w-]{10,})/i);
  return m ? 'https://drive.google.com/thumbnail?id=' + m[1] + '&sz=w1200' : t;
}
function studyImg_(r) {
  const g = i => String(r[i] == null ? '' : r[i]).trim();
  return { id: g(0), url: g(1), topic: g(2), kind: g(3), q: g(4), ans: g(5), src: g(6), owner: g(7).toLowerCase(), status: g(8) || '啟用' };
}
// 試算表的影像題＋內建的公開影像題（StudyImg.gs；還沒裝到專案時略過）。試算表有同一個 id 時以試算表為準（要停用某張內建的，加一列同 id、狀態「暫停」）
function studyImgs_(ss, email) {
  const me = em_(email), rows = studyTab_(ss, '影像').rows.map(studyImg_), has = {};
  rows.forEach(x => { if (!x.owner) has[x.id] = 1; });
  const seed = typeof studyImgSeed_ === 'function' ? studyImgSeed_().filter(x => !has[x.id]) : [];
  // 科內影像：外院帳號只看得到狀態「公開」的（考古題）；教科書的圖有版權，狀態留「啟用」
  const isIn = studyInside_(email), inside = studyTab_(ss, '科內影像').rows.map(studyImg_).filter(x => studyImgDrive_(x.url) && (isIn || x.status === '公開'));
  return inside.concat(rows, seed).filter(x => x.id && x.url && x.status !== '暫停' && (!x.owner || x.owner === me));
}
// 科內影像的圖片位置：drive:檔案ID 或 drive:壓縮檔ID/檔名
function studyImgDrive_(u) { return String(u || '').match(/^drive:([\w-]{10,})(?:\/([\w.-]+\.(?:jpe?g|png)))?$/i); }
// 科內影像的圖：檔案不開分享，由後端讀出來（外院帳號在 studyImgs_ 只看得到狀態「公開」的題）。只讀資料夾「專科讀書 科內影像…」裡的圖
const STUDY_IMG_DIR = '專科讀書 科內影像';
function studyImgPic_(email, b) {
  // 只認「科內影像」分頁的 drive: 連結，「影像」分頁就算被填了 drive: 也不讀
  const ss = studySS_(), x = studyImgs_(ss, email).find(y => y.id === String(b.id || '')), m = x && studyTab_(ss, '科內影像').rows.some(r => String(r[0]) === x.id && String(r[1]).trim() === x.url) && studyImgDrive_(x.url);
  if (!m) throw new Error('找不到這張影像');
  let blob;
  try {
    const f = DriveApp.getFileById(m[1]), P = f.getParents();
    let ok = false;
    while (P.hasNext()) if (P.next().getName().indexOf(STUDY_IMG_DIR) === 0) ok = true;
    if (!ok) throw new Error('不在科內影像資料夾');
    blob = f.getBlob();
    if (m[2]) blob = Utilities.unzip(blob.setContentType('application/zip')).find(z => z.getName().split('/').pop() === m[2]);
  } catch (e) { throw new Error('圖片讀取失敗：' + e.message); }
  if (!blob) throw new Error('圖片讀取失敗：壓縮檔裡沒有 ' + m[2]);
  const type = /\.png$/i.test(m[2] || blob.getName()) ? 'image/png' : 'image/jpeg';
  if (!m[2] && !/^image\/(png|jpe?g)$/.test(blob.getContentType())) throw new Error('圖片讀取失敗：不是圖片檔');
  return { id: x.id, src: 'data:' + type + ';base64,' + Utilities.base64Encode(blob.getBytes()) };
}
// 下一張影像：到期的優先（Leitner，沿用「狀態」分頁），其次沒做過的，最後最早到期的。答案要按「看答案」才給
function studyImgNext_(email, b) {
  const ss = studySS_(), today = studyToday_();
  const kind = b.kind ? String(b.kind) : '', topic = b.topic ? String(b.topic) : '';
  let L = studyImgs_(ss, email);
  if (kind) L = L.filter(x => x.kind === kind);
  if (topic) L = L.filter(x => studyCatName_(x.topic) === topic);
  if (!L.length) throw new Error('沒有符合的影像。換個影像種類或類別，或到「題庫」分頁上傳影像（圖片連結）');
  const st = {};
  studyTab_(ss, '狀態').rows.forEach(r => { if (em_(r[0]) === em_(email)) st[String(r[1])] = { box: +r[2] || 0, next: studyD_(r[3]) }; });
  const due = L.filter(x => st[x.id] && st[x.id].next <= today).sort((a, b2) => st[a.id].next < st[b2.id].next ? -1 : 1);
  const fresh = studyShuffle_(L.filter(x => !st[x.id]));
  const rest = L.filter(x => st[x.id] && st[x.id].next > today).sort((a, b2) => st[a.id].next < st[b2.id].next ? -1 : 1);
  const x = (due.concat(fresh, rest))[0];
  const pic = !!studyImgDrive_(x.url);
  return { id: x.id, url: pic ? '' : x.url, pic: pic, topic: x.topic, kind: x.kind, q: x.q, total: L.length, due: due.length, fresh: fresh.length };
}
function studyImgAnswer_(email, b) {
  const id = String(b.id || '');
  return studyLock_(() => {
    const ss = studySS_();
    const x = studyImgs_(ss, email).find(y => y.id === id);
    if (!x) throw new Error('找不到這張影像');
    let st = null;
    if (b.ok === true || b.ok === false) st = studySaveState_(ss, email, id, !!b.ok, studyToday_());
    return { ans: x.ans, src: x.src, box: st ? st.box : null, next: st ? st.next : null };
  });
}

// ================= Notion 知識庫：AI 只從這裡取材（解析、口試病例、單字卡） =================
// 指令碼屬性（都不寫進 repo）：
//   STUDY_NOTION_TOKEN  Notion 內部整合（integration）的密鑰；要在 Notion 把「泌尿醫學知識庫」頁面分享（Connections）給這個整合
//   STUDY_NOTION_ROOT   Campbell 目錄頁的網址或 ID：底下「Ch N : 章名」的子頁就是各章的知識庫頁（章節分頁「筆記連結」填 Notion 網址的優先）
//   STUDY_NOTION_FACTS  「📌 專科必背與口訣」資料庫的網址或 ID：有設才會把必背分頁同步過去（studyNotionSyncFacts）
// 沒設 STUDY_NOTION_TOKEN 時一切照舊（解析與口試只用必背與題目），單字卡仍可用必背卡。
const STUDY_NOTION_VER = '2022-06-28';
const STUDY_NOTION_MAX = 80000;    // 一頁最多抓的字數（整章；長章節約 3～6 萬字）
const STUDY_NOTION_CALLS = 400;    // 一頁最多呼叫 Notion 幾次（每個有子項目的條列、表格各一次）
const STUDY_NOTION_MS = 60000;     // 有人在等（解析、口試、AI 出題）時最多讀多久
const STUDY_NOTION_MS_CARD = 150000; // 出單字卡可以讀久一點
const STUDY_KB_EXPLAIN = 6000;     // 解析時送給 AI 的知識庫字數
const STUDY_KB_ORAL = 6000;        // 口試出題時送給 AI 的知識庫字數
const STUDY_KB_REF = 12000;        // 只用參考筆記出題時送給 AI 的字數
function studyProp_(k) { return PropertiesService.getScriptProperties().getProperty(k) || ''; }
// 網址或 ID → 32 碼頁面 ID
function studyNotionId_(s) {
  s = String(s || '');
  const u = s.match(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i);
  if (u) return u[0].replace(/-/g, '').toLowerCase();
  const m = s.match(/(?:^|[^0-9a-f])([0-9a-f]{32})(?![0-9a-f])/i);
  return m ? m[1].toLowerCase() : '';
}
function studyNotion_(method, path, body) {
  const tok = studyProp_('STUDY_NOTION_TOKEN').replace(/^\s*(?:Bearer\s+)?["']?|["']?\s*$/g, '');
  if (!tok) throw new Error('還沒設定 Notion 知識庫（指令碼屬性 STUDY_NOTION_TOKEN）');
  const o = { method: method, muteHttpExceptions: true, contentType: 'application/json', headers: { Authorization: 'Bearer ' + tok, 'Notion-Version': STUDY_NOTION_VER } };
  if (body) o.payload = JSON.stringify(body);
  for (let k = 0; k < 3; k++) {
    const r = UrlFetchApp.fetch('https://api.notion.com/v1/' + path, o);
    const c = r.getResponseCode();
    if (c === 429 || c >= 500) { Utilities.sleep(1000 * (k + 1)); continue; }
    let j = {};
    try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { j = {}; }
    if (c >= 300) throw new Error('Notion：' + (c === 404 ? '找不到頁面（請在 Notion 把知識庫分享給整合）' : c === 401 ? '密鑰不對（STUDY_NOTION_TOKEN 要整串貼上，開頭是 ntn_ 或 secret_；重新產生過金鑰的話要用新的）' : (j.message || c)));
    return j;
  }
  throw new Error('Notion 忙線中，請稍後再試');
}
function studyRich_(a) { return (a || []).map(x => (x && x.plain_text) || '').join(''); }
function studyBlockText_(b) {
  const v = b[b.type] || {};
  const t = studyRich_(v.rich_text);
  if (/^heading_[123]$/.test(b.type)) return '#'.repeat(+b.type.slice(-1)) + ' ' + t;
  if (/list_item$|^to_do$/.test(b.type)) return '- ' + t;
  if (b.type === 'table_row') return (v.cells || []).map(studyRich_).join(' | ');
  if (b.type === 'equation') return v.expression || '';
  if (b.type === 'child_page' || b.type === 'child_database') return '';
  return t;
}
// 一頁的文字（往下最多 3 層；子頁不展開；6 小時快取）。整章都讀；超過時間或次數上限就先用讀到的部分（只快取 1 小時）
// ms：這次最多讀多久；上次沒讀完、這次給的時間比較長就重讀
function studyNotionText_(id, ms) {
  ms = ms || STUDY_NOTION_MS;
  const C = CacheService.getScriptCache(), key = 'study:nt2:' + id;
  const hit = studyCacheText_(C, key);
  if (hit && (hit.full || hit.ms >= ms)) return hit.text;
  const out = [];
  let n = 0, calls = 0, full = true;
  const t0 = Date.now();
  const walk = (bid, depth) => {
    let cur = '';
    do {
      if (n >= STUDY_NOTION_MAX) return;
      if (calls >= STUDY_NOTION_CALLS || Date.now() - t0 >= ms) { full = false; return; }
      calls++;
      const j = studyNotion_('get', 'blocks/' + bid + '/children?page_size=100' + (cur ? '&start_cursor=' + encodeURIComponent(cur) : ''));
      (j.results || []).forEach(b => {
        if (n >= STUDY_NOTION_MAX) return;
        const s = studyBlockText_(b).trim();
        if (s) { out.push(s); n += s.length + 1; }
        if (b.has_children && depth < 3 && b.type !== 'child_page' && b.type !== 'child_database') walk(b.id, depth + 1);
      });
      cur = j.has_more ? j.next_cursor : '';
    } while (cur);
  };
  walk(id, 0);
  const text = out.join('\n').slice(0, STUDY_NOTION_MAX);
  studyCachePutText_(C, key, text, full, ms);
  return text;
}
// 快取一格最多 100KB（中文一字 3 bytes），長章節切成幾格存
function studyCacheText_(C, key) {
  const head = C.get(key);
  if (head == null) return null;
  const m = JSON.parse(head);
  let text = '';
  for (let i = 0; i < m.parts; i++) {
    const p = C.get(key + ':' + i);
    if (p == null) return null;
    text += p;
  }
  return { text: text, full: m.full, ms: m.ms };
}
function studyCachePutText_(C, key, text, full, ms) {
  const SIZE = 30000, ttl = full ? 21600 : 3600;
  const parts = Math.ceil(text.length / SIZE);
  try {
    for (let i = 0; i < parts; i++) C.put(key + ':' + i, text.slice(i * SIZE, (i + 1) * SIZE), ttl);
    C.put(key, JSON.stringify({ parts: parts, full: full, ms: ms }), ttl);
  } catch (e) { /* 存不進去就不快取 */ }
}
// Campbell 目錄頁底下「Ch N : 章名」的子頁 → { N: 頁面 ID }（12 小時快取）
// 每題都會用到（章節連結），所以這裡絕不能卡住今日題目：最多花 8 秒；讀失敗或沒讀完也存快取，1 小時後再試，不會每次載入都重跑
function studyNotionChapters_(ms) {
  const C = CacheService.getScriptCache();
  const root = studyNotionId_(studyProp_('STUDY_NOTION_ROOT')), ck = 'study:nch:' + root;   // 換了目錄頁（例如改用科部共用的知識庫）就不用舊的快取
  const hit = C.get(ck);
  if (hit) return JSON.parse(hit);
  const map = {}, t0 = Date.now(), limit = ms || 8000;
  let full = true;
  if (root && studyProp_('STUDY_NOTION_TOKEN')) {
    let calls = 0;
    const walk = (bid, depth) => {
      let cur = '';
      do {
        if (calls++ >= 30 || Date.now() - t0 > limit) { full = false; return; }
        let j;
        try { j = studyNotion_('get', 'blocks/' + bid + '/children?page_size=100' + (cur ? '&start_cursor=' + encodeURIComponent(cur) : '')); }
        catch (e) { full = false; console.log('Notion 章節目錄', bid, e); return; }
        (j.results || []).forEach(b => {
          if (b.type === 'child_page') {
            const m = String((b.child_page || {}).title || '').match(/^\s*Ch(?:apter)?\.?\s*(\d+)\b/i);
            if (m && !map[m[1]]) map[m[1]] = String(b.id).replace(/-/g, '');
          } else if (b.has_children && depth < 2 && b.type !== 'child_database') walk(b.id, depth + 1);
        });
        cur = j.has_more ? j.next_cursor : '';
      } while (cur);
    };
    walk(root, 0);
  }
  C.put(ck, JSON.stringify(map), full ? 43200 : 3600);
  return map;
}
// 一章的知識庫頁 ID：先用目錄頁（STUDY_NOTION_ROOT）找到的「Ch N」子頁；找不到才用章節分頁「筆記連結」的 Notion 網址
// （換成科部共用的知識庫後，舊的筆記連結指到個人工作區，新金鑰讀不到，所以目錄頁優先）
function studyChPage_(ch, chMap) {
  let dir = '';
  try { dir = studyNotionChapters_()[ch] || ''; } catch (e) { dir = ''; }
  if (dir) return dir;
  const c = chMap[ch];
  return c && /notion\.(so|site|com)/.test(c.link) ? studyNotionId_(c.link) : '';
}
function studyChMap_(ss) {
  const m = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) m[c.ch] = c; });
  return m;
}
// 頁面文字切段（每段約 800 字，照標題與換行切）
function studyChunks_(text, size) {
  size = size || 800;
  const out = [];
  let cur = '';
  String(text || '').split('\n').forEach(line => {
    if (cur && (cur.length + line.length > size || (/^#/.test(line) && cur.length > size / 3))) { out.push(cur); cur = ''; }
    cur += (cur ? '\n' : '') + line;
  });
  if (cur.trim()) out.push(cur);
  return out;
}
// 知識庫依據：題目所在章（沒有章號就用同主題裡章名和題目最像的 2 章）的頁面，挑和題目最相關的段落，維持原本順序
// 回傳 [{ text, src, ch }]；沒設定或抓不到回傳 []（呼叫端照舊用必背）
function studyKb_(chMap, o) {
  if (!studyProp_('STUDY_NOTION_TOKEN')) return [];
  let chs = o.ch && chMap[o.ch] ? [o.ch] : [];
  if (!chs.length && o.topic) {
    chs = Object.keys(chMap).map(Number).filter(n => (STUDY_TOPIC_MAP[chMap[n].topic] || chMap[n].topic) === o.topic)
      .map(n => ({ n: n, s: o.key ? studyOverlap_(o.key, studyKeys_(chMap[n].name)) : 0, r: (o.rand || Math.random)() }))
      .sort((a, b) => b.s - a.s || a.r - b.r).slice(0, o.nCh || 2).map(x => x.n);
  }
  const items = [];
  const t0 = Date.now();
  chs.forEach(n => {
    let id = '';
    try { id = studyChPage_(n, chMap); } catch (e) { id = ''; }
    if (!id) return;
    let text = '';
    try { text = studyNotionText_(id, Math.max(STUDY_NOTION_MS - (Date.now() - t0), 15000)); } catch (e) { text = ''; } // 兩章共用時間
    studyChunks_(text).forEach((t, i) => items.push({ text: t, src: '知識庫 Ch ' + n + ' ' + (chMap[n].name || ''), ch: n, i: items.length, s: o.key ? studyOverlap_(o.key, studyKeys_(t)) : (o.rand || Math.random)() }));
  });
  const pick = [];
  let len = 0;
  items.slice().sort((a, b) => b.s - a.s).forEach(x => { if (len + x.text.length <= (o.max || STUDY_KB_EXPLAIN)) { pick.push(x); len += x.text.length; } });
  return pick.sort((a, b) => a.i - b.i).map(x => ({ text: x.text, src: x.src, ch: x.ch }));
}

// 「參考筆記」分頁：某一類主題的試驗、指引筆記頁（筆記改了，快取過期後就讀到新的，不用改程式）
function studyRefs_(ss, topic) {
  if (!studyProp_('STUDY_NOTION_TOKEN')) return [];
  return studyTab_(ss, '參考筆記').rows.map(r => ({ topic: studyCatName_(r[0]), name: String(r[1] || '').trim(), id: studyNotionId_(r[2]) }))
    .filter(x => x.id && (!topic || x.topic === topic));
}
// 隨機挑 o.n 頁（預設 1），每頁隨機取幾段（維持原本順序），合計不超過 o.max 字。讀不到的頁換下一頁；都讀不到回傳 []
function studyRefKb_(ss, topic, o) {
  o = o || {};
  const max = o.max || STUDY_KB_ORAL, want = o.n || 1, t0 = Date.now(), out = [];
  let got = 0, len = 0;
  studyShuffle_(studyRefs_(ss, topic)).forEach(p => {
    if (got >= want || Date.now() - t0 >= STUDY_NOTION_MS) return;
    let text = '';
    try { text = studyNotionText_(p.id, Math.max(STUDY_NOTION_MS - (Date.now() - t0), 15000)); } catch (e) { console.log('參考筆記讀不到', p.name, e); }
    if (!text.trim()) return;
    got++;
    const room = Math.floor(max * got / want), pick = [];
    studyShuffle_(studyChunks_(text).map((t, i) => ({ t: t, i: i }))).forEach(x => { if (len + x.t.length <= room) { pick.push(x); len += x.t.length; } });
    pick.sort((a, b) => a.i - b.i).forEach(x => out.push({ text: x.t, src: 'Notion ' + p.name, ch: 0 }));
  });
  return out;
}

// 把必背分頁同步到 Notion「📌 專科必背與口訣」資料庫：用「項目」比對，只新增 Notion 還沒有的（不刪、不改 Notion 上的）
// 在編輯器執行，或用 studyNotionSetup 裝每日排程。一次最多跑 4.5 分鐘，沒做完的下次接著做
function studyNotionSyncFacts() { return studyNotionSyncFacts_({}); }
function studyNotionCat_(t) { return String(t || '').replace(/／/g, '/').replace(/＆/g, '&').replace(/（.*?）/g, '').trim(); }
function studyNotionTexts_(s) {
  const out = [];
  s = String(s || '');
  for (let i = 0; i < s.length && out.length < 50; i += 1900) out.push({ text: { content: s.slice(i, i + 1900) } });
  return out;
}
function studyNotionSyncFacts_(o) {
  const db = studyNotionId_(studyProp_('STUDY_NOTION_FACTS'));
  if (!db) throw new Error('還沒設定必背資料庫（指令碼屬性 STUDY_NOTION_FACTS）');
  const t0 = Date.now(), limit = o.ms || 270000;
  const have = {};
  let cur = '';
  do {
    const j = studyNotion_('post', 'databases/' + db + '/query', cur ? { page_size: 100, start_cursor: cur } : { page_size: 100 });
    (j.results || []).forEach(p => { have[studyNorm_(studyRich_(((p.properties || {})['項目'] || {}).title))] = 1; });
    cur = j.has_more ? j.next_cursor : '';
  } while (cur);
  const ss = studySS_();
  const chMap = studyChMap_(ss);
  const facts = studyTab_(ss, '必背').rows.map(studyFact_).filter(f => f.item && f.content);
  let added = 0, left = 0;
  facts.forEach(f => {
    const mn = studyIsMnemo_(f), title = f.item.replace(/^\s*🧠\s*/, '').trim(), k = studyNorm_(title);
    if (!k || have[k]) return;
    if (Date.now() - t0 > limit) { left++; return; }
    const page = { parent: { database_id: db }, properties: {
      '項目': { title: [{ text: { content: title.slice(0, 1900) } }] },
      '內容': { rich_text: studyNotionTexts_(f.content) },
      '主題': { select: { name: studyNotionCat_(studyTopic_(f, chMap)) } },
      '類型': { select: { name: mn ? '口訣' : '必背' } },
      '章號': { rich_text: f.ch ? studyNotionTexts_(String(f.ch)) : [] },
      '來源': { rich_text: studyNotionTexts_(f.src) } } };
    if (mn) page.icon = { type: 'emoji', emoji: '🧠' };
    studyNotion_('post', 'pages', page);
    have[k] = 1; added++;
  });
  return { added: added, left: left, total: facts.length };
}
// 在編輯器執行一次：每天清晨同步必背到 Notion、替知識庫的章節自動產生單字卡
function studyNotionSetup() {
  ['studyNotionSyncFacts', 'studyCardsAuto'].forEach((fn, i) => {
    ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === fn).forEach(t => ScriptApp.deleteTrigger(t));
    ScriptApp.newTrigger(fn).timeBased().everyDays(1).atHour(4 + i).inTimezone(STUDY_TZ).create();
  });
  return '已設定每日 04:00 同步必背、05:00 產生單字卡';
}

// ================= 單字卡（網站內建的 Anki）=================
// 卡片來源：1) 必背分頁每一列自動是一張卡（正面＝項目，背面＝內容；🧠 口訣也是）；
//           2) 「卡片」分頁：AI 從 Notion 知識庫某一章產生的問答卡（全科共用，study.cardGen 或每日排程 studyCardsAuto）。
// 每個人只要決定「保留／不要」，保留的卡用 SM-2 排程（再一次／困難／普通／簡單）。決定與排程存「卡片狀態」，每次評分記「卡片紀錄」。
// 卡片 id：必背卡＝'f'＋項目雜湊（改了項目文字就變成新卡）；AI 卡＝'c'＋正面雜湊。
const STUDY_CARD_PROMPT = `你是泌尿科專科醫師，幫準備台灣泌尿專科筆試的住院醫師做單字卡（問答卡）。
只能根據下面【資料】（Notion 知識庫裡 Campbell 第 {{ch}} 章「{{name}}」的筆記）出卡；資料沒有寫的內容不要出，不要用自己的知識補。
規則：
- 最多 {{n}} 張，挑最常考、最容易混淆的：數字與分級、分類、第一線治療、禁忌、機轉、試驗名稱與結果。
- 【已經有的卡】已經涵蓋「一頁速記」的重點，所以改從內文挑：比較與鑑別、機轉的為什麼、決策流程的下一步、容易搞混的數字。
- 正面是一個明確的問題（繁體中文，專有名詞保留英文）；背面是簡短答案（60 字內，可分點）。
- 一張卡只考一件事，不要出選擇題，不要出和【已經有的卡】重複的。
只輸出 JSON。
【已經有的卡】
{{have}}
【資料】
{{material}}`;
const STUDY_CARD_SCHEMA = { type: 'object', additionalProperties: false, required: ['cards'], properties: { cards: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['front', 'back'], properties: { front: { type: 'string' }, back: { type: 'string' } } } } } };
const STUDY_CARD_N = 15;          // 一章一次最多產生幾張
const STUDY_CARD_NEW = 20;        // 每天新卡上限（設定分頁「每日新卡數」可改）
function studyCardId_(p, s) { return p + studyHash_(studyNorm_(s)); }
// me：自己的 email；「自製」卡只有建立者看得到
function studyCards_(ss, chMap, me) {
  const out = [], seen = {};
  studyTab_(ss, '必背').rows.map(studyFact_).forEach(f => {
    if (!f.item || !f.content) return;
    const id = studyCardId_('f', f.item);
    if (seen[id]) return;
    seen[id] = 1;
    out.push({ id: id, kind: studyIsMnemo_(f) ? '口訣' : '必背', front: f.item.replace(/^\s*🧠\s*/, ''), back: f.content, topic: studyTopic_(f, chMap), ch: f.ch, src: f.src || '必背' });
  });
  // 筆記 ⑦ 考點卡的填空卡（題目分頁類型 cloze、公用、啟用）：正面＝挖空的題目，背面＝答案
  studyQs_(ss, '').forEach(q => {
    if (q.type !== 'cloze' || q.owner || !q.q || !q.ansRaw || ['暫停', '待查', '待審'].indexOf(q.status) >= 0) return;
    const id = 'z' + q.id;
    if (seen[id]) return;
    seen[id] = 1;
    out.push({ id: id, kind: '填空', front: q.q, back: q.ansRaw, topic: studyTopic_(q, chMap), ch: q.ch, src: q.src || '筆記考點卡' });
  });
  studyTab_(ss, '卡片').rows.forEach(r => {
    const id = String(r[0] || '');
    if (!id || seen[id] || !String(r[2] || '').trim() || /^(停用|已移除)$/.test(String(r[1]))) return;
    const mine = !!me && em_(r[8]) === me && /^(自製|分享)$/.test(String(r[1]));
    if (String(r[1]) === '自製' && !mine) return;
    seen[id] = 1;
    const ch = +r[5] || 0;
    out.push({ mine: mine, id: id, kind: String(r[1] || 'AI'), front: String(r[2]), back: String(r[3] || ''), topic: studyCatName_(r[4]) || studyTopic_({ ch: ch, topic: '' }, chMap), ch: ch, src: String(r[6] || '') });
  });
  return out;
}
function studyCardSt_(r) { return { id: String(r[1]), keep: String(r[2] || ''), ease: +r[3] || 2.5, ivl: +r[4] || 0, due: studyD_(r[5]), reps: +r[6] || 0, lapses: +r[7] || 0, last: studyD_(r[8]), tags: studyCardTags_(r[9]) }; }
function studyCardTags_(x) { return (Array.isArray(x) ? x : String(x || '').split(/[,，、]/)).map(t => String(t).replace(/[,，、<>=#]/g, '').trim().slice(0, 12)).filter((t, i, a) => t && a.indexOf(t) === i).slice(0, 6); }
function studyCardRow_(email, s) { return [email, s.id, s.keep, s.ease, s.ivl, s.due, s.reps, s.lapses, s.last || '', (s.tags || []).join('、')]; }
// 畫面要的欄位（含自己的決定與標籤）
function studyCardPub_(c, s, chMap) { return { id: c.id, kind: c.kind, front: c.front, back: c.back, topic: c.topic, ch: c.ch, src: c.src, mine: !!c.mine, keep: (s && s.keep) || '', tags: (s && s.tags) || [], link: (chMap[c.ch] && chMap[c.ch].link) || '' }; }
// 篩選：主題、章、種類、標籤（自己貼的）、關鍵字
function studyCardFilter_(b, st) {
  const topic = String(b.topic || ''), ch = +b.ch || 0, kind = String(b.kind || ''), tag = String(b.tag || ''), q = String(b.q || '').trim().toLowerCase();
  const f = c => (!topic || c.topic === topic) && (!ch || c.ch === ch) && (!kind || c.kind === kind) && (!tag || !!st[c.id] && st[c.id].tags.indexOf(tag) >= 0) && (!q || (c.front + ' ' + c.back).toLowerCase().indexOf(q) >= 0);
  f.deck = !!(ch || kind || tag);   // 有指定一疊卡：還沒決定的也直接拿來練，不受每天新卡上限
  return f;
}
// SM-2（簡化，接近 Anki）：g＝0 再一次（今天再出）、1 困難、2 普通、3 簡單
function studyCardNext_(s, g, today) {
  s = Object.assign({ ease: 2.5, ivl: 0, reps: 0, lapses: 0 }, s || {});
  let ease = s.ease, ivl;
  if (g === 0) { ease = Math.max(1.3, ease - 0.2); ivl = 0; }
  else if (g === 1) { ease = Math.max(1.3, ease - 0.15); ivl = s.ivl ? Math.max(s.ivl + 1, Math.round(s.ivl * 1.2)) : 1; }
  else if (g === 2) { ivl = !s.ivl ? 1 : s.ivl < 3 ? 3 : Math.round(s.ivl * ease); }
  else { ease += 0.15; ivl = !s.ivl ? 4 : Math.round(s.ivl * ease * 1.3); }
  ivl = Math.min(365, ivl);
  return Object.assign({}, s, { ease: Math.round(ease * 100) / 100, ivl: ivl, due: studyAddDays_(today, ivl), reps: s.reps + 1, lapses: s.lapses + (g === 0 && s.ivl ? 1 : 0), last: today });
}
function studyCardMine_(ss, me) {
  const st = {};
  studyTab_(ss, '卡片狀態').rows.forEach((r, i) => { if (em_(r[0]) === me) { st[String(r[1])] = studyCardSt_(r); st[String(r[1])].row = i + 2; } });
  return st;
}
// 今天要複習的卡、新卡、候選數與統計
function studyCardsApi_(email, b) {
  const ss = studySS_(), today = studyToday_(), me = em_(email);
  const chMap = studyChMap_(ss);
  const cards = studyCards_(ss, chMap, me);
  const st = studyCardMine_(ss, me);
  const inT = studyCardFilter_(b, st);
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
  const log = studyTail_(ss, '卡片紀錄', 8000).filter(r => em_(r[1]) === me);
  const first = {};
  log.forEach(r => { const id = String(r[2]), d = studyD_(r[0]); if (!first[id] || d < first[id]) first[id] = d; });
  const newToday = Object.keys(first).filter(id => first[id] === today).length;
  const since = studyAddDays_(today, -29), recent = log.filter(r => studyD_(r[0]) >= since);
  const pub = c => studyCardPub_(c, st[c.id], chMap);
  const kept = cards.filter(c => st[c.id] && st[c.id].keep === '保留');
  const due = kept.filter(c => inT(c) && st[c.id].reps && st[c.id].due && st[c.id].due <= today).sort((x, y) => (st[x.id].due < st[y.id].due ? -1 : st[x.id].due > st[y.id].due ? 1 : 0));
  const unseen = (inT.deck ? cards.filter(c => !st[c.id] || st[c.id].keep !== '不要') : kept).filter(c => inT(c) && !(st[c.id] && st[c.id].reps));
  if (inT.deck) unseen.sort((x, y) => (x.kind === '速記' ? 0 : 1) - (y.kind === '速記' ? 0 : 1));   // 先考一頁速記
  const fresh = unseen.slice(0, inT.deck ? 20 : Math.max(0, set.cardNew - newToday));
  const chs = {}, tags = {}, kinds = {};
  cards.forEach(c => {
    const s = st[c.id], on = s && s.keep === '保留';
    kinds[c.kind] = (kinds[c.kind] || 0) + 1;
    if (s && s.keep !== '不要') s.tags.forEach(t => { tags[t] = (tags[t] || 0) + 1; });
    if (!c.ch) return;
    const x = chs[c.ch] = chs[c.ch] || { ch: c.ch, name: (chMap[c.ch] && chMap[c.ch].name) || '', topic: c.topic, link: (chMap[c.ch] && chMap[c.ch].link) || '', all: 0, note: 0, seen: 0, mature: 0, due: 0 };
    x.all++;
    if (c.kind === '速記') x.note++;
    if (on && s.reps) { x.seen++; if (s.ivl >= 21) x.mature++; if (s.due <= today) x.due++; }
  });
  // 有筆記頁、還沒有卡的章也列出來（點了才從筆記帶入）
  Object.keys(chMap).forEach(k => { const c = chMap[k]; if (!chs[k] && c.link) chs[k] = { ch: +k, name: c.name, topic: studyTopic_({ ch: +k }, chMap), link: c.link, all: 0, note: 0, seen: 0, mature: 0, due: 0 }; });
  const by = {};
  cards.forEach(c => {
    const x = by[c.topic] = by[c.topic] || { topic: c.topic, all: 0, cand: 0, kept: 0, mature: 0, due: 0 };
    const s = st[c.id];
    x.all++;
    if (!s || !s.keep) x.cand++;
    else if (s.keep === '保留') { x.kept++; if (s.ivl >= 21) x.mature++; if (s.reps && s.due <= today) x.due++; }
  });
  return {
    due: due.slice(0, 200).map(pub), dueTotal: due.length, fresh: fresh.map(pub), freshTotal: unseen.length,
    chs: Object.keys(chs).map(k => chs[k]).sort((a, b) => a.ch - b.ch), tags: Object.keys(tags).map(t => ({ tag: t, n: tags[t] })), kinds: Object.keys(kinds), newToday: newToday, newMax: set.cardNew,
    reviewedToday: log.filter(r => studyD_(r[0]) === today).length,
    retention: recent.length ? Math.round(recent.filter(r => +r[3] > 0).length / recent.length * 100) : null,
    stats: { all: cards.length, kept: kept.length, learned: kept.filter(c => st[c.id].reps).length, mature: kept.filter(c => st[c.id].ivl >= 21).length, cand: cards.filter(c => !st[c.id] || !st[c.id].keep).length },
    topics: STUDY_CATS.map(c => by[c[0]]).filter(Boolean),
    kb: !!studyProp_('STUDY_NOTION_TOKEN')
  };
}
// 整理卡片。which：cand 還沒決定的（預設）、kept 保留的、skipped 按過「不要」的、mine 我做的、all 全部（不要的除外）；另可用主題、章、種類、標籤、關鍵字篩選
function studyCardCands_(email, b) {
  const ss = studySS_(), me = em_(email);
  const chMap = studyChMap_(ss);
  const st = studyCardMine_(ss, me);
  const inT = studyCardFilter_(b, st), which = b.skipped ? 'skipped' : String(b.which || 'cand'), max = Math.max(1, Math.min(200, +b.max || 30));
  const keepOf = c => (st[c.id] && st[c.id].keep) || '';
  const L = studyCards_(ss, chMap, me).filter(c => inT(c) && (which === 'skipped' ? keepOf(c) === '不要' : which === 'kept' ? keepOf(c) === '保留' : which === 'mine' ? c.mine : which === 'all' ? keepOf(c) !== '不要' : !keepOf(c)));
  // 筆記的卡（速記、AI）排前面，再依章號
  const o = c => (c.kind === '速記' ? 0 : c.kind === 'AI' ? 1 : 2);
  L.sort((x, y) => o(x) - o(y) || (x.ch || 999) - (y.ch || 999));
  return { total: L.length, list: L.slice(0, max).map(c => studyCardPub_(c, st[c.id], chMap)) };
}
// 保留／不要（可一次很多張）
function studyCardDecide_(email, b) {
  const me = em_(email), keep = b.keep === false || b.keep === 'false' ? '不要' : '保留';
  const ids = (Array.isArray(b.ids) ? b.ids : [b.id]).map(String).filter(Boolean).slice(0, 500);
  if (!ids.length) throw new Error('沒有卡片');
  return studyLock_(() => {
    const ss = studySS_();
    const known = {};
    studyCards_(ss, studyChMap_(ss), me).forEach(c => { known[c.id] = 1; });
    const st = studyCardMine_(ss, me);
    const sh = ss.getSheetByName('卡片狀態'), add = [];
    let n = 0;
    ids.forEach(id => {
      if (!known[id]) return;
      n++;
      const s = st[id];
      if (s) { if (s.keep !== keep) sh.getRange(s.row, 3, 1, 1).setValues([[keep]]); }
      else { const ns = { id: id, keep: keep, ease: 2.5, ivl: 0, due: '', reps: 0, lapses: 0, last: '' }; st[id] = ns; add.push(studyCardRow_(me, ns)); }
    });
    if (add.length) sh.getRange(sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
    return { n: n, keep: keep };
  });
}
// 評分一張卡：g＝0～3
function studyCardReview_(email, b) {
  const me = em_(email), id = String(b.id || ''), g = Math.round(+b.grade);
  if (!(g >= 0 && g <= 3)) throw new Error('評分要 0～3');
  return studyLock_(() => {
    const ss = studySS_(), today = studyToday_();
    if (!studyCards_(ss, studyChMap_(ss), me).some(c => c.id === id)) throw new Error('找不到這張卡');
    const st = studyCardMine_(ss, me);
    const sh = ss.getSheetByName('卡片狀態');
    const s = studyCardNext_(st[id] || { id: id }, g, today);
    s.id = id; s.keep = '保留';
    const row = studyCardRow_(me, s);
    if (st[id]) sh.getRange(st[id].row, 1, 1, row.length).setValues([row]); else sh.appendRow(row);
    ss.getSheetByName('卡片紀錄').appendRow([studyNow_(), me, id, g]);
    return { id: id, ivl: s.ivl, due: s.due, again: g === 0 };
  });
}
// 貼／拿掉自己的標籤（分類用，例如「易錯」「考前再看」）；貼了就算保留
function studyCardTag_(email, b) {
  const me = em_(email), id = String(b.id || ''), tag = studyCardTags_([b.tag])[0], on = b.on !== false;
  if (!tag) throw new Error('標籤是空的');
  return studyLock_(() => {
    const ss = studySS_();
    if (!studyCards_(ss, studyChMap_(ss), me).some(c => c.id === id)) throw new Error('找不到這張卡');
    const s = studyCardMine_(ss, me)[id], sh = ss.getSheetByName('卡片狀態');
    const had = (s && s.tags) || [], tags = on ? had.filter(t => t !== tag).concat([tag]) : had.filter(t => t !== tag);
    if (tags.length > 6) throw new Error('一張卡最多 6 個標籤');
    if (s) { sh.getRange(s.row, 10, 1, 1).setValues([[tags.join('、')]]); if (on && s.keep !== '保留') sh.getRange(s.row, 3, 1, 1).setValues([['保留']]); }
    else if (on) sh.appendRow(studyCardRow_(me, { id: id, keep: '保留', ease: 2.5, ivl: 0, due: '', reps: 0, lapses: 0, last: '', tags: tags }));
    return { id: id, tags: tags };
  });
}
// 自己做卡（id 空白）或改自己做的卡。share＝全科共用（只開放科內）；做好直接算保留
function studyCardSave_(email, b) {
  const me = em_(email), f = String(b.front || '').trim().slice(0, 300), bk = String(b.back || '').trim().slice(0, 1000), share = !!b.share;
  if (!f || !bk) throw new Error('正面和背面都要填');
  const why = studyPrivacy_(f + ' ' + bk);
  if (why.length) throw new Error('卡片不能有病人資料：' + why.join('、'));
  if (share && !studyInside_(email)) throw new Error('分享給全科只開放科內帳號');
  return studyLock_(() => {
    const ss = studySS_(), chMap = studyChMap_(ss), T = studyTab_(ss, '卡片');
    const ch = chMap[+b.ch] ? +b.ch : 0, topic = ch ? studyTopic_({ ch: ch }, chMap) : studyCatName_(b.topic) || '';
    if (!topic) throw new Error('請選主題或章節');
    const mineRow = r => em_(r[8]) === me && /^(自製|分享)$/.test(String(r[1]));
    let id = String(b.id || ''), i = -1;
    if (id) { i = T.rows.findIndex(r => String(r[0]) === id && mineRow(r)); if (i < 0) throw new Error('只能改自己做的卡'); }
    else {
      if (T.rows.filter(mineRow).length >= 1000) throw new Error('自己做的卡最多 1000 張');
      id = studyCardId_('u', me + '|' + f);
      const j = T.rows.findIndex(r => String(r[0]) === id);
      if (j >= 0 && String(T.rows[j][1]) !== '停用') throw new Error('你已經有一張正面一樣的卡');
      i = j;
    }
    const row = [id, share ? '分享' : '自製', studyNewsCell_(f), studyNewsCell_(bk), topic, ch || '', share ? '同事自製' : '自製', studyToday_(), me];
    if (i >= 0) T.sh.getRange(i + 2, 1, 1, row.length).setValues([row]); else T.sh.appendRow(row);
    const s = studyCardMine_(ss, me)[id], tags = studyCardTags_(b.tags), sh = ss.getSheetByName('卡片狀態');
    if (s) { sh.getRange(s.row, 3, 1, 1).setValues([['保留']]); sh.getRange(s.row, 10, 1, 1).setValues([[tags.join('、')]]); }
    else sh.appendRow(studyCardRow_(me, { id: id, keep: '保留', ease: 2.5, ivl: 0, due: '', reps: 0, lapses: 0, last: '', tags: tags }));
    return { id: id };
  });
}
function studyCardDelete_(email, b) {
  const me = em_(email);
  return studyLock_(() => {
    const T = studyTab_(studySS_(), '卡片'), i = T.rows.findIndex(r => String(r[0]) === String(b.id || '') && em_(r[8]) === me && /^(自製|分享)$/.test(String(r[1])));
    if (i < 0) throw new Error('只能刪自己做的卡');
    T.sh.getRange(i + 2, 2, 1, 1).setValues([['停用']]);
    return { ok: true };
  });
}

// ---------- 邊讀邊記：在網站裡讀一章的 Notion 筆記，點一段就記進自己的「重點」 ----------
// 文字變成 [文字, 樣式]：b 粗體、i 斜體、h 螢光標記、s 刪除線（畫面端再跳脫）
function studyRichSeg_(a) {
  return (a || []).map(x => { const n = x.annotations || {}; return [String(x.plain_text || ''), (n.bold ? 'b' : '') + (n.italic ? 'i' : '') + (/_background$/.test(n.color || '') ? 'h' : '') + (n.strikethrough ? 's' : '')]; }).filter(x => x[0]);
}
function studyNode_(b) {
  const v = b[b.type] || {}, o = { i: b.id, t: b.type };
  if (b.type === 'table_row') o.r = (v.cells || []).map(studyRichSeg_);
  else if (b.type === 'equation') o.x = [[String(v.expression || ''), '']];
  else if (b.type === 'image') { o.u = String((v.file || v.external || {}).url || ''); o.x = studyRichSeg_(v.caption); }
  else o.x = studyRichSeg_(v.rich_text);
  if (b.type === 'table' && v.has_column_header) o.h = 1;
  return o;
}
// 一層一層往下讀，同一層一次送幾個請求（表格、縮排很多的章一個一個讀會太慢）。full:false＝時間到，有些內層沒讀到
function studyNoteTree_(id, ms) {
  const t0 = Date.now(), tok = studyProp_('STUDY_NOTION_TOKEN').replace(/^\s*(?:Bearer\s+)?["']?|["']?\s*$/g, ''), root = { c: [] };
  let todo = [{ n: root, id: id, cur: '', d: 0 }], full = true;
  while (todo.length) {
    if (Date.now() - t0 > ms) { full = false; break; }
    const batch = todo.splice(0, 6), path = x => 'blocks/' + x.id + '/children?page_size=100' + (x.cur ? '&start_cursor=' + encodeURIComponent(x.cur) : '');
    let R = [];
    if (batch.length > 1 && UrlFetchApp.fetchAll) R = UrlFetchApp.fetchAll(batch.map(x => ({ url: 'https://api.notion.com/v1/' + path(x), method: 'get', muteHttpExceptions: true, headers: { Authorization: 'Bearer ' + tok, 'Notion-Version': STUDY_NOTION_VER } })));
    batch.forEach((x, k) => {
      let j = null;
      if (R[k] && R[k].getResponseCode() === 200) try { j = JSON.parse(R[k].getContentText()); } catch (e) { j = null; }
      if (!j) j = studyNotion_('get', path(x));   // 忙線（429）時這裡會等一下再試
      (j.results || []).forEach(b => {
        if (b.type === 'child_page' || b.type === 'child_database') return;
        const o = studyNode_(b); x.n.c.push(o);
        if (b.has_children && x.d < 4) { o.c = []; todo.push({ n: o, id: b.id, cur: '', d: x.d + 1 }); }
      });
      if (j.has_more) todo.unshift({ n: x.n, id: x.id, cur: j.next_cursor, d: x.d });
    });
  }
  return { blocks: root.c, full: full };
}
// 圖片網址 1 小時就失效，所以只快取 40 分鐘；b.fresh＝重新讀
function studyNoteRead_(email, b) {
  if (!studyInside_(email)) throw new Error('章節筆記只開放科內帳號');
  const pg = !+b.ch && studyNotionId_(b.page);
  let ch = +b.ch || 0, page, info;
  if (pg) {   // 知識庫裡其他頁（Smith、指引、核心課程、考前重點…）：只能讀知識庫底下的頁
    if (!studyKbOk_(pg)) throw new Error('這一頁不在泌尿醫學知識庫裡');
    page = pg; info = { ch: 0, pg: pg, name: studyKbTitle_(pg), link: 'https://www.notion.so/' + pg };
  } else {
    const chMap = studyChMap_(studySS_());
    page = chMap[ch] && studyChPage_(ch, chMap);
    if (!page) throw new Error('找不到這一章的筆記');
    info = { ch: ch, name: chMap[ch].name, link: chMap[ch].link };
  }
  const C = CacheService.getScriptCache(), key = 'study:rd1:' + page;
  const n = b.fresh ? 0 : +C.get(key) || 0, parts = [];
  for (let k = 0; k < n; k++) parts.push(C.get(key + ':' + k));
  if (n && parts.every(Boolean)) try { return Object.assign(JSON.parse(parts.join('')), info); } catch (e) { console.log('筆記快取壞掉，重讀', e); }
  const T = studyNoteTree_(page, 60000), s = JSON.stringify(T);
  if (T.full) try {
    const m = Math.ceil(s.length / 30000);
    for (let k = 0; k < m; k++) C.put(key + ':' + k, s.slice(k * 30000, (k + 1) * 30000), 2400);
    C.put(key, String(m), 2400);
  } catch (e) { console.log('筆記太長，不快取', e); }
  return Object.assign(T, info);
}
// 「章號」欄：數字＝Campbell 章；「p<頁 ID> 頁名」＝知識庫其他頁
function studyHlRow_(r) { const m = String(r[2]).match(/^p([0-9a-f]{32})\s*(.*)$/); return { id: String(r[0]), ch: m ? 0 : +r[2] || 0, pg: m ? m[1] : '', pn: m ? m[2] : '', text: String(r[3]).trim(), note: String(r[4]).trim(), block: String(r[5]), at: String(r[6]) }; }
function studyHlList_(email) {
  const ss = studySS_(), me = em_(email), chMap = studyChMap_(ss);
  return { inside: studyInside_(email), list: studyTab_(ss, '重點').rows.filter(r => em_(r[1]) === me).map(studyHlRow_),
    chs: Object.keys(chMap).map(k => ({ ch: +k, name: chMap[k].name, link: chMap[k].link, topic: studyTopic_({ ch: +k }, chMap) })).sort((a, b) => a.ch - b.ch) };
}
// 沒有 id＝新的重點（同一段記過就回傳原本那筆）；有 id＝改註記
function studyHlSave_(email, b) {
  const me = em_(email), text = String(b.text || '').trim().slice(0, 3000), note = String(b.note || '').trim().slice(0, 2000), block = String(b.block || '').slice(0, 40), pg = studyNotionId_(b.page);
  const ch = pg ? 'p' + pg + ' ' + String(b.pn || '').replace(/[\r\n]+/g, ' ').trim().slice(0, 80) : +b.ch || 0;
  if (!b.id && !text) throw new Error('內容是空的');
  const why = studyPrivacy_((b.id || block ? '' : text) + ' ' + note);
  if (why.length) throw new Error('筆記不能有病人資料：' + why.join('、'));
  return studyLock_(() => {
    const T = studyTab_(studySS_(), '重點'), id = String(b.id || '') || 'h' + studyHash_([me, ch, block, text].join('|'));
    const i = T.rows.findIndex(r => String(r[0]) === id && em_(r[1]) === me);
    if (b.id) {
      if (i < 0) throw new Error('找不到這條重點');
      T.sh.getRange(i + 2, 5, 1, 1).setValues([[studyNewsCell_(note)]]);
      return { id: id };
    }
    if (i >= 0) return { id: id };
    if (T.rows.filter(r => em_(r[1]) === me).length >= 3000) throw new Error('重點最多 3000 條');
    T.sh.appendRow([id, me, ch || '', studyNewsCell_(text), studyNewsCell_(note), block, studyNow_()]);
    return { id: id };
  });
}
function studyHlDelete_(email, b) {
  const me = em_(email);
  return studyLock_(() => {
    const T = studyTab_(studySS_(), '重點'), i = T.rows.findIndex(r => String(r[0]) === String(b.id || '') && em_(r[1]) === me);
    if (i < 0) throw new Error('找不到這條重點');
    T.sh.deleteRow(i + 2);
    return { ok: true };
  });
}

// ---------- 泌尿醫學知識庫：Campbell 以外的筆記（教科書、指引、文獻、核心課程、考前重點…） ----------
// 知識庫首頁＝指令碼屬性 STUDY_NOTION_KB；沒設就用 STUDY_NOTION_ROOT（Campbell 目錄頁）的上一層
function studyKbRoot_() {
  const own = studyNotionId_(studyProp_('STUDY_NOTION_KB'));
  if (own) return own;
  const root = studyNotionId_(studyProp_('STUDY_NOTION_ROOT')), C = CacheService.getScriptCache(), hit = C.get('study:kbroot:' + root);
  if (hit) return hit;
  if (!root) throw new Error('還沒設定 Notion 知識庫（指令碼屬性 STUDY_NOTION_ROOT）');
  const p = studyNotion_('get', 'pages/' + root).parent || {}, up = studyNotionId_(p.page_id || '') || root;
  C.put('study:kbroot:' + root, up, 43200);
  return up;
}
function studyKbTitle_(id) {
  const C = CacheService.getScriptCache(), hit = C.get('study:kbt:' + id);
  if (hit != null) return hit;
  let t = '';
  try { const pr = studyNotion_('get', 'pages/' + id).properties || {}; Object.keys(pr).forEach(k => { if (pr[k] && pr[k].type === 'title') t = studyRich_(pr[k].title); }); } catch (e) { t = ''; }
  C.put('study:kbt:' + id, t.slice(0, 100), 21600);
  return t.slice(0, 100);
}
// 這頁在知識庫底下嗎（列過的頁直接算；否則往上找爸爸，最多 8 層）
function studyKbOk_(id) {
  const C = CacheService.getScriptCache(), root = studyKbRoot_();
  if (id === root || C.get('study:kbok:' + id)) return true;
  let cur = { type: 'page_id', id: id };
  for (let k = 0; k < 8; k++) {
    let j;
    try { j = studyNotion_('get', (cur.type === 'block_id' ? 'blocks/' : 'pages/') + cur.id); } catch (e) { return false; }
    const p = j.parent || {}, up = studyNotionId_(p.page_id || p.block_id || '');
    if (!up) return false;
    if (up === root || C.get('study:kbok:' + up)) { C.put('study:kbok:' + id, '1', 21600); return true; }
    cur = { type: p.type === 'block_id' ? 'block_id' : 'page_id', id: up };
  }
  return false;
}
// 列出一頁底下的子頁（照頁面上的標題分組）：{page, title, own: 這頁自己有幾段內容, items:[{h: 分組標題} | {id, t, ch}]}
function studyKbList_(email, b) {
  if (!studyInside_(email)) throw new Error('知識庫只開放科內帳號');
  const root = studyKbRoot_(), page = studyNotionId_(b.page) || root;
  if (!studyKbOk_(page)) throw new Error('這一頁不在泌尿醫學知識庫裡');
  const C = CacheService.getScriptCache(), key = 'study:kbl:' + page, hit = !b.fresh && C.get(key);
  if (hit) try { return JSON.parse(hit); } catch (e) { /* 重讀 */ }
  const chMap = studyChMap_(studySS_()), items = [];
  let own = 0, calls = 0;
  const walk = (bid, depth) => {
    let cur = '';
    do {
      if (calls++ >= 20) return;
      const j = studyNotion_('get', 'blocks/' + bid + '/children?page_size=100' + (cur ? '&start_cursor=' + encodeURIComponent(cur) : ''));
      (j.results || []).forEach(x => {
        if (x.type === 'child_page') {
          const id = String(x.id).replace(/-/g, ''), t = String((x.child_page || {}).title || '').trim(), m = t.match(/^\s*Ch(?:apter)?\.?\s*(\d+)\b/i);
          if (/^【?備份/.test(t)) return;
          items.push({ id: id, t: t.slice(0, 120), ch: m && chMap[+m[1]] ? +m[1] : 0 });
          C.put('study:kbok:' + id, '1', 21600);
        } else if (/^heading_[123]$/.test(x.type)) { const t = studyRich_((x[x.type] || {}).rich_text).trim(); if (t) items.push({ h: t.slice(0, 80) }); }
        else if (x.type !== 'divider' && x.type !== 'child_database') {
          if (depth === 0 && x.type !== 'column_list' && x.type !== 'column') own++;
          if (x.has_children && depth < 2) walk(x.id, depth + 1);
        }
      });
      cur = j.has_more ? j.next_cursor : '';
    } while (cur);
  };
  walk(page, 0);
  // 沒有子頁的分組標題拿掉
  const out = items.filter((x, i) => !x.h || (items[i + 1] && !items[i + 1].h));
  const R = { page: page, root: page === root, title: page === root ? '泌尿醫學知識庫' : studyKbTitle_(page), own: own, items: out };
  try { C.put(key, JSON.stringify(R), 3600); } catch (e) { /* 太大不快取 */ }
  return R;
}

// 一鍵把重點做成單字卡（「筆記」分頁）：AI 只根據那一條重點出一個問題，背面就是重點本身的答案；沒有 AI 金鑰就用段落標題當正面。
// items: [{id: 重點 id, ctx: 那段上面的標題（前端從 Notion 樹找）}]；存成自製卡（標籤「重點」），回傳 {made:[{id, card}], fail:[{id, err}]}
const STUDY_HL_CARD_PROMPT = `你是泌尿科專科醫師，幫準備台灣泌尿專科筆試的住院醫師把讀書時畫的重點做成單字卡（問答卡）。
【重點】每一條做一張卡，只能根據那一條的內容（和它的段落標題），不要用自己的知識補，也不要合併。
- 正面是一個明確、只有一個答案的問題（繁體中文，專有名詞保留英文），要看得出在問哪個主題，不要把答案寫在正面。
- 背面是簡短答案（80 字內，可分點），內容要在那條重點裡找得到。
- topic 選最接近的考試類別。
- i 填那條重點的編號。只輸出 JSON。
【重點】
{{items}}`;
const STUDY_HL_CARD_SCHEMA = { type: 'object', additionalProperties: false, required: ['cards'], properties: { cards: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['i', 'front', 'back', 'topic'], properties: { i: { type: 'number' }, front: { type: 'string' }, back: { type: 'string' }, topic: { type: 'string', enum: STUDY_CATS.map(c => c[0]) } } } } } };
function studyHlCard_(email, b) {
  const me = em_(email), want = (Array.isArray(b.items) ? b.items : []).slice(0, 20);
  if (!want.length) throw new Error('沒有選重點');
  const ss = studySS_(), rows = studyTab_(ss, '重點').rows.filter(r => em_(r[1]) === me).map(studyHlRow_), chMap = studyChMap_(ss);
  const L = want.map(w => { const h = rows.find(x => x.id === String(w.id || '')); return h && { h: h, ctx: String(w.ctx || '').replace(/\s+/g, ' ').trim().slice(0, 80), tp: studyCatName_(w.tp) }; }).filter(Boolean);
  if (!L.length) throw new Error('找不到這些重點');
  let ai = null;
  try {
    const items = L.map((x, i) => '[' + (i + 1) + '] ' + (x.ctx ? '（' + x.ctx + '）' : '') + (x.h.ch ? 'Ch ' + x.h.ch + ' ' + ((chMap[x.h.ch] || {}).name || '') + '：' : x.h.pn ? x.h.pn + '：' : '') + x.h.text.slice(0, 1500) + (x.h.note ? '\n  我的註記：' + x.h.note.slice(0, 300) : '')).join('\n');
    ai = aiCall_([{ type: 'text', text: STUDY_HL_CARD_PROMPT.replace('{{items}}', items) }], { schema: STUDY_HL_CARD_SCHEMA, max: 4000 });
  } catch (e) { console.log('重點做卡沒有用 AI：' + e.message); }
  const made = [], fail = [];
  L.forEach((x, i) => {
    const c = ai && Array.isArray(ai.cards) && ai.cards.find(k => +k.i === i + 1);
    let front = c && String(c.front || '').trim(), back = c && String(c.back || '').trim();
    if (!front || !back) {   // 沒有 AI：正面用段落標題（或章名），背面是重點全文
      front = (x.ctx || (x.h.ch ? 'Ch ' + x.h.ch + ' ' + ((chMap[x.h.ch] || {}).name || '') : x.h.pn || '我的重點')) + '：' + x.h.text.replace(/\s+/g, ' ').slice(0, 14) + '…？';
      back = x.h.text + (x.h.note ? '\n📝 ' + x.h.note : '');
    }
    const topic = x.h.ch ? '' : studyCatName_(c && c.topic) || x.tp || '生理解剖';   // 知識庫其他頁沒有章號：用 AI 判斷的類別
    try { made.push({ id: x.h.id, card: studyCardSave_(email, { front: front, back: back.slice(0, 1000), ch: x.h.ch, topic: topic, tags: ['重點'] }).id }); }
    catch (e) { fail.push({ id: x.h.id, err: e.message }); }
  });
  return { made: made, fail: fail, ai: !!ai };
}

// ---------- 速記卡：Notion 每章開頭「一頁速記」表，一列一張（不用 AI；筆記改了，卡片跟著改，複習進度留著） ----------
// 回傳 [{k: 第一欄, back}]；找不到表回傳 []
function studyNoteTable_(id) {
  const kids = bid => (studyNotion_('get', 'blocks/' + bid + '/children?page_size=100').results || []);
  const top = kids(id), at = top.findIndex(b => { const t = studyBlockText_(b); return t.length < 40 && /一頁速記/.test(t); });
  if (at < 0) return { title: '', rows: [] };
  const near = (top[at].has_children ? kids(top[at].id) : []).concat(top.slice(at + 1, at + 6));
  const tb = near.find(b => b.type === 'table');
  if (!tb) return { title: '', rows: [] };
  const R = kids(tb.id).filter(b => b.type === 'table_row').map(b => ((b.table_row || {}).cells || []).map(c => studyRich_(c).trim()));
  const head = R.shift() || [], m = {}, out = [];
  R.forEach(r => {
    if (!r[0]) return;
    const cells = r.slice(1).map((c, j) => (c && r.length > 2 && head[j + 1] ? head[j + 1] + '：' : '') + c).filter(Boolean);
    if (!cells.length) return;
    if (m[r[0]]) m[r[0]].back += '\n' + cells.join('\n'); else out.push(m[r[0]] = { k: r[0], back: cells.join('\n') });
  });
  const h = top.slice(0, at).filter(b => b.type === 'heading_1').map(studyBlockText_)[0] || '', zh = h.match(/[（(]([^（()）]*[\u4e00-\u9fff][^（()）]*)[)）]/);
  return { title: zh ? zh[1].trim() : '', rows: out };
}
// 一章的速記卡寫進「卡片」分頁：新的列加上、改過的更新、筆記刪掉的標「已移除」。讀不到表就什麼都不動
function studyNoteCardCh_(ss, chMap, ch) {
  const page = studyChPage_(ch, chMap);
  if (!page) return { n: 0, changed: 0 };
  const N = studyNoteTable_(page);
  if (!N.rows.length) return { n: 0, changed: 0 };
  const name = N.title || (chMap[ch] && chMap[ch].name) || 'Ch ' + ch, topic = studyTopic_({ ch: ch }, chMap), src = '筆記一頁速記 Ch ' + ch + ' ' + ((chMap[ch] && chMap[ch].name) || '');
  const want = {};
  N.rows.forEach(x => { if (!studyPrivacy_(x.k + ' ' + x.back).length) want[studyCardId_('n', ch + '|' + x.k)] = [studyNewsCell_(name + '：' + x.k), studyNewsCell_(x.back.slice(0, 1500))]; });
  return studyLock_(() => {
    const T = studyTab_(ss, '卡片'), today = studyToday_(), left = Object.assign({}, want);
    let changed = 0;
    T.rows.forEach((r, i) => {
      const id = String(r[0]);
      if (id[0] !== 'n' || +r[5] !== ch) return;
      const w = want[id]; delete left[id];
      if (String(r[1]) === '停用') return;   // 有人手動停用的不再打開
      if (!w) { if (String(r[1]) !== '已移除') { T.sh.getRange(i + 2, 2, 1, 1).setValues([['已移除']]); changed++; } return; }
      if (String(r[1]) === '速記' && String(r[2]).trim() === w[0].trim() && String(r[3]).trim() === w[1].trim()) return;
      T.sh.getRange(i + 2, 2, 1, 3).setValues([['速記', w[0], w[1]]]); changed++;
    });
    const add = Object.keys(left).map(id => [id, '速記', left[id][0], left[id][1], topic, ch, src, today, '筆記同步']);
    if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
    return { n: Object.keys(want).length, changed: changed + add.length };
  });
}
function studyNoteCardApi_(email, b) {
  const ch = +b.ch || 0, ss = studySS_(), chMap = studyChMap_(ss);
  if (!chMap[ch]) throw new Error('沒有這一章');
  if (!studyProp_('STUDY_NOTION_TOKEN')) return { n: 0, changed: 0 };
  return studyNoteCardCh_(ss, chMap, ch);
}
// 每天同步：還沒有速記卡的章先做（優先級高的先），再輪流檢查其他章有沒有改；最多跑 ms 毫秒，隔天接著做
function studyNoteSync_(ss, chMap, ms) {
  const t0 = Date.now(), P = PropertiesService.getScriptProperties(), has = {};
  studyTab_(ss, '卡片').rows.forEach(r => { if (String(r[0])[0] === 'n') has[+r[5]] = 1; });
  let pages = {}; try { pages = studyNotionChapters_(); } catch (e) { return ''; }
  const all = Object.keys(chMap).map(Number).filter(c => pages[c] || /notion\.(so|site|com)/.test(chMap[c].link)), cur = +studyProp_('STUDY_NOTE_CUR') || 0;
  const neu = all.filter(c => !has[c]).sort((a, b) => studyPriRank_(chMap[a].pri) - studyPriRank_(chMap[b].pri) || a - b);
  const old = all.filter(c => has[c]).sort((a, b) => (a > cur ? 0 : 1) - (b > cur ? 0 : 1) || a - b);
  let nCh = 0, nCard = 0, last = 0;
  // 沒有「一頁速記」的章每天都會重試，所以新章最多用掉三分之二的時間，剩下的留給輪流檢查
  const run = (L, until, keep) => { for (const c of L) { if (Date.now() - t0 > until) return; try { const r = studyNoteCardCh_(ss, chMap, c); if (r.changed) { nCh++; nCard += r.changed; } } catch (e) { console.log('速記卡', c, e); } if (keep) last = c; } };
  run(neu, ms * 2 / 3, false); run(old, ms, true);
  if (last) P.setProperty('STUDY_NOTE_CUR', String(last));
  return nCard ? '速記卡：' + nCh + ' 章、更新 ' + nCard + ' 張' : '';
}
function studyPriRank_(p) { return p === '高' ? 0 : p === '中' ? 1 : 2; }
// 有知識庫頁的章節，與各章已有幾張 AI 卡（產生卡片的下拉選單用）
function studyCardChs_(email) {
  const ss = studySS_();
  const chMap = studyChMap_(ss);
  if (!studyProp_('STUDY_NOTION_TOKEN')) return { kb: false, list: [], refs: [] };
  const n = {};
  studyTab_(ss, '卡片').rows.forEach(r => { const c = +r[5] || 0; if (c && String(r[1]) === 'AI') n[c] = (n[c] || 0) + 1; });
  let pages = {};
  try { pages = studyNotionChapters_(); } catch (e) { pages = {}; }
  const list = Object.keys(chMap).map(Number).filter(c => pages[c] || /notion\.(so|site|com)/.test(chMap[c].link))
    .map(c => ({ ch: c, name: chMap[c].name, topic: STUDY_TOPIC_MAP[chMap[c].topic] || chMap[c].topic, read: chMap[c].read, cards: n[c] || 0 }));
  return { kb: true, list: list, refs: Array.from(new Set(studyRefs_(ss, '').map(x => x.topic))) };
}
// AI 從知識庫某一章產生問答卡，存進「卡片」分頁（全科共用），回傳新增的卡
function studyCardGen_(email, b) {
  const ch = +b.ch || 0;
  if (!ch) throw new Error('沒有章號');
  const ss = studySS_();
  const chMap = studyChMap_(ss);
  if (!chMap[ch]) throw new Error('找不到第 ' + ch + ' 章');
  return studyCardGenCh_(ss, chMap, ch, email);
}
function studyCardGenCh_(ss, chMap, ch, who) {
  const id = studyChPage_(ch, chMap);
  if (!id) throw new Error('第 ' + ch + ' 章在知識庫找不到頁面（目錄頁的子頁要叫「Ch ' + ch + ' : 章名」，或在章節分頁填 Notion 筆記連結）');
  const text = studyNotionText_(id, STUDY_NOTION_MS_CARD);
  if (text.replace(/\s/g, '').length < 200) throw new Error('第 ' + ch + ' 章的知識庫頁面還沒有內容');
  // 筆記改版前出的 AI 卡（stale）：出新卡成功後停用，但有人保留的留著
  const rows0 = studyTab_(ss, '卡片').rows, kept = {};
  studyTab_(ss, '卡片狀態').rows.forEach(r => { if (String(r[2]) === '保留') kept[String(r[1])] = 1; });
  const stale = r => +r[5] === ch && String(r[1]) === 'AI' && studyCardStale_(r) && !kept[String(r[0])];
  const old = rows0.filter(r => +r[5] === ch && !/^(停用|已移除|自製)$/.test(String(r[1])) && !stale(r)).map(r => String(r[2]));
  const prompt = STUDY_CARD_PROMPT.replace('{{ch}}', ch).replace('{{name}}', chMap[ch].name || '').replace('{{n}}', STUDY_CARD_N)
    .replace('{{have}}', old.length ? old.slice(-60).map(x => '- ' + x).join('\n') : '（沒有）').replace('{{material}}', text);
  const r = aiCall_([{ type: 'text', text: prompt }], { schema: STUDY_CARD_SCHEMA, max: 6000 });
  const seen = {};
  rows0.forEach(r => { if (+r[5] === ch && !stale(r)) seen[String(r[0])] = 1; });
  const today = studyToday_(), topic = STUDY_TOPIC_MAP[chMap[ch].topic] || chMap[ch].topic || '';
  const src = '知識庫 Ch ' + ch + ' ' + (chMap[ch].name || '');
  const rows = ((r && r.cards) || []).slice(0, STUDY_CARD_N).map(c => ({ f: String(c.front || '').trim().slice(0, 300), b: String(c.back || '').trim().slice(0, 600) }))
    .filter(c => c.f && c.b && !studyPrivacy_(c.f + ' ' + c.b).length).map(c => [studyCardId_('c', c.f), 'AI', c.f, c.b, topic, ch, src, today, who || ''])
    .filter(x => !seen[x[0]] && (seen[x[0]] = 1));
  if (rows.length) studyLock_(() => {
    const T = studyTab_(ss, '卡片'), left = {};
    rows.forEach(x => { left[x[0]] = x; });
    T.rows.forEach((r, i) => {
      if (!stale(r)) return;
      const x = left[String(r[0])];   // 新卡和舊卡正面一樣：直接更新那一列
      if (x) { T.sh.getRange(i + 2, 1, 1, x.length).setValues([x]); delete left[x[0]]; } else T.sh.getRange(i + 2, 2, 1, 1).setValues([['停用']]);
    });
    const add = Object.keys(left).map(k => left[k]);
    if (add.length) T.sh.getRange(T.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
  });
  return { added: rows.length, cards: rows.map(x => ({ id: x[0], kind: 'AI', front: x[2], back: x[3], topic: x[4], ch: ch, src: src })) };
}
// 2026-12 筆記依教科書原文重做：之前出的 AI 卡用新筆記重出一次
const STUDY_NOTES_REDO = '2026-12-27';
function studyCardStale_(r) { const d = studyD_(r[7]); return !!d && d < STUDY_NOTES_REDO && studyToday_() >= STUDY_NOTES_REDO; }
// 每日排程：先同步速記卡，再替還沒有 AI 卡（或卡是舊筆記出的）的章節產生卡片（已讀的章、優先級高的先），一次最多 3 章
function studyCardsAuto() {
  if (!studyProp_('STUDY_NOTION_TOKEN')) return '沒設定 STUDY_NOTION_TOKEN';
  const ss = studySS_();
  const chMap = studyChMap_(ss);
  const have = {};
  const t0 = Date.now(), out = [], note = studyNoteSync_(ss, chMap, 80000);
  if (note) out.push(note);
  studyTab_(ss, '卡片').rows.forEach(r => { if (String(r[1]) === 'AI' && !studyCardStale_(r)) have[+r[5] || 0] = 1; });
  const pages = studyNotionChapters_();
  const todo = Object.keys(chMap).map(Number).filter(c => !have[c] && (pages[c] || /notion\.(so|site|com)/.test(chMap[c].link)))
    .sort((a, b) => (chMap[b].read ? 1 : 0) - (chMap[a].read ? 1 : 0) || studyPriRank_(chMap[a].pri) - studyPriRank_(chMap[b].pri) || a - b).slice(0, 3);
  todo.forEach(c => { if (Date.now() - t0 > 130000) return; try { out.push('Ch ' + c + '：' + studyCardGenCh_(ss, chMap, c, '每日排程').added + ' 張'); } catch (e) { out.push('Ch ' + c + '：' + e.message); } });
  return out.join('\n') || '沒有要產生的章節';
}

// ================= 指引 PDF 庫（Gemini File Search） =================
// Drive 一個資料夾（底下可以分次專科子資料夾）放指引、試驗論文 PDF → 每天同步到 Gemini 的 File Search Store。
// 解析與口試病例除了 Notion 知識庫，還會用 file_search 工具去翻這些 PDF，出處附檔名與頁碼。
// 指令碼屬性：GEMINI_KEY（Code.gs 共用）、STUDY_FS_FOLDER（Drive 資料夾網址或 ID）；STUDY_FS_STORE 第一次同步時自動建立並存起來。
// 沒設定或呼叫失敗時，照舊只用 Notion 知識庫＋必背（不影響現有功能）。
// 只放公開指引、期刊論文、教科書；不放病人資料、考古題（Gemini 免費方案的內容可能被拿去改善產品）。
const STUDY_FS_API = 'https://generativelanguage.googleapis.com/';
const STUDY_FS_MAX_MB = 45;   // UrlFetchApp 一次最多送 50 MB
const STUDY_FS_TYPES = { 'application/pdf': 1, 'text/plain': 1, 'text/markdown': 1, 'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 1 };

function studyFsKey_() { return studyProp_('GEMINI_KEY'); }
function studyFsOn_() { return !!(studyFsKey_() && studyProp_('STUDY_FS_STORE')); }
function studyFsReq_(method, path, body, extra) {
  const o = Object.assign({ method: method, muteHttpExceptions: true, headers: { 'x-goog-api-key': studyFsKey_() } }, extra || {});
  if (body !== undefined && body !== null) { o.contentType = 'application/json'; o.payload = JSON.stringify(body); }
  for (let k = 0; k < 3; k++) {
    const r = UrlFetchApp.fetch(/^https:/.test(path) ? path : STUDY_FS_API + path, o);
    const c = r.getResponseCode();
    if (c === 429 || c >= 500) { Utilities.sleep(2000 * (k + 1)); continue; }
    let j = {};
    try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) { j = {}; }
    if (c >= 300) throw new Error('Gemini 指引庫 ' + c + '：' + String((j.error && j.error.message) || r.getContentText()).slice(0, 160));
    return { j: j, r: r };
  }
  throw new Error('Gemini 忙線中，請稍後再試');
}
function studyFsFolderId_(s) {
  s = String(s || '').trim();
  const m = s.match(/folders\/([\w-]{10,})/) || s.match(/[?&]id=([\w-]{10,})/) || s.match(/^([\w-]{10,})$/);
  return m ? m[1] : '';
}
// 資料夾底下（含子資料夾，最多 3 層）的檔案：{id, name, folder, mime, size, mod}
function studyFsDriveFiles_(folderId) {
  const out = [];
  const walk = (f, path, depth) => {
    const it = f.getFiles();
    while (it.hasNext()) {
      let x = it.next(), mime = x.getMimeType();
      // 捷徑（別人分享的檔案「新增捷徑」到這個資料夾）：用原始檔，不用另外複製一份
      if (mime === 'application/vnd.google-apps.shortcut') {
        try { x = DriveApp.getFileById(x.getTargetId()); mime = x.getMimeType(); } catch (e) { continue; }
      }
      if (!STUDY_FS_TYPES[mime] && mime !== 'application/vnd.google-apps.document') continue;
      out.push({ id: x.getId(), name: x.getName(), folder: path, mime: mime, size: x.getSize(), mod: String(x.getLastUpdated().getTime()), file: x });
    }
    if (depth >= 3) return;
    const sub = f.getFolders();
    while (sub.hasNext()) { const s = sub.next(); walk(s, path ? path + '/' + s.getName() : s.getName(), depth + 1); }
  };
  walk(DriveApp.getFolderById(folderId), '', 0);
  return out;
}
// 指引庫裡已有的文件：{driveId: {name, mod}}
function studyFsDocs_(store) {
  const out = {};
  let tok = '';
  do {
    const j = studyFsReq_('get', 'v1beta/' + store + '/documents?pageSize=20' + (tok ? '&pageToken=' + encodeURIComponent(tok) : '')).j;
    (j.documents || []).forEach(d => {
      const md = {};
      (d.customMetadata || []).forEach(m => { md[m.key] = m.stringValue; });
      if (md.driveId) out[md.driveId] = { name: d.name, mod: md.modified || '', state: d.state || '' };
    });
    tok = j.nextPageToken || '';
  } while (tok);
  return out;
}
function studyFsStore_() {
  let s = studyProp_('STUDY_FS_STORE');
  if (s) return s;
  s = studyFsReq_('post', 'v1beta/fileSearchStores', { displayName: '泌尿專科指引庫' }).j.name;
  if (!s) throw new Error('建立 Gemini 指引庫失敗');
  PropertiesService.getScriptProperties().setProperty('STUDY_FS_STORE', s);
  return s;
}
// 上傳一個檔案（resumable：先送中繼資料拿上傳網址，再送檔案）；回傳 operation 名稱
function studyFsUpload_(store, f) {
  const blob = f.mime === 'application/vnd.google-apps.document' ? f.file.getAs('application/pdf') : f.file.getBlob();
  const mime = f.mime === 'application/vnd.google-apps.document' ? 'application/pdf' : f.mime;
  const bytes = blob.getBytes();
  const meta = { displayName: String(f.name).slice(0, 500), mimeType: mime,
    customMetadata: [{ key: 'driveId', stringValue: f.id }, { key: 'modified', stringValue: f.mod }, { key: 'folder', stringValue: String(f.folder || '').slice(0, 200) }] };
  const start = studyFsReq_('post', 'upload/v1beta/' + store + ':uploadToFileSearchStore', meta, {
    headers: { 'x-goog-api-key': studyFsKey_(), 'X-Goog-Upload-Protocol': 'resumable', 'X-Goog-Upload-Command': 'start',
      'X-Goog-Upload-Header-Content-Length': String(bytes.length), 'X-Goog-Upload-Header-Content-Type': mime } });
  const H = start.r.getAllHeaders();
  const url = H['X-Goog-Upload-URL'] || H['x-goog-upload-url'] || Object.keys(H).filter(k => k.toLowerCase() === 'x-goog-upload-url').map(k => H[k])[0];
  if (!url) throw new Error('Gemini 沒有回傳上傳網址');
  const r = UrlFetchApp.fetch(url, { method: 'post', muteHttpExceptions: true, contentType: mime, payload: bytes,
    headers: { 'X-Goog-Upload-Command': 'upload, finalize', 'X-Goog-Upload-Offset': '0' } });
  if (r.getResponseCode() >= 300) throw new Error('上傳「' + f.name + '」失敗 ' + r.getResponseCode() + '：' + r.getContentText().slice(0, 160));
  let j = {};
  try { j = JSON.parse(r.getContentText() || '{}'); } catch (e) {}
  return j.name || '';
}
function studyFsDelete_(docName) { studyFsReq_('delete', 'v1beta/' + docName + '?force=true'); }

// 同步：新檔上傳、改過的重傳、Drive 刪掉的從指引庫移除。一次最多約 4.5 分鐘，沒做完的下次接著做
function studyFsSync() {
  const r = studyFsSync_({ ms: 270000 });
  Logger.log(JSON.stringify(r));
  return r;
}
function studyFsSync_(o) {
  o = o || {};
  const t0 = Date.now(), ms = o.ms || 270000;
  if (!studyFsKey_()) throw new Error('還沒設定 GEMINI_KEY');
  const folder = studyFsFolderId_(studyProp_('STUDY_FS_FOLDER'));
  if (!folder) throw new Error('還沒設定指引資料夾（指令碼屬性 STUDY_FS_FOLDER＝Drive 資料夾網址）');
  const store = studyFsStore_();
  const have = studyFsDocs_(store);
  const files = studyFsDriveFiles_(folder);
  const res = { added: 0, updated: 0, removed: 0, left: 0, skipped: [], failed: [], total: files.length };
  const seen = {};
  files.forEach(f => {
    seen[f.id] = 1;
    const h = have[f.id];
    if (h && h.mod === f.mod && h.state !== 'STATE_FAILED') return;
    if (f.size > STUDY_FS_MAX_MB * 1048576) { res.skipped.push(f.name + '（超過 ' + STUDY_FS_MAX_MB + ' MB，請拆檔）'); return; }
    if (Date.now() - t0 > ms) { res.left++; return; }
    try {
      if (h) studyFsDelete_(h.name);
      studyFsUpload_(store, f);
      if (h) res.updated++; else res.added++;
    } catch (e) { res.failed.push(f.name + '：' + e.message); }
  });
  Object.keys(have).forEach(id => {
    if (seen[id] || Date.now() - t0 > ms) return;
    try { studyFsDelete_(have[id].name); res.removed++; } catch (e) { res.failed.push('移除 ' + id + '：' + e.message); }
  });
  return res;
}
// 每天 03:00 自動同步（在編輯器執行一次就好）
function studyFsSetup() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'studyFsSync').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('studyFsSync').timeBased().everyDays(1).atHour(3).create();
  return studyFsSync();
}

// 帶 file_search 工具呼叫 Gemini：回傳 { obj: 解析後的 JSON, cites: [{title, page}] }
function studyFsCall_(prompt, schema, max) {
  const store = studyProp_('STUDY_FS_STORE');
  const parts = [{ text: prompt }];
  if (schema) parts.push({ text: '只輸出一個 JSON 物件，符合這個 JSON Schema（每個欄位都要有）：' + JSON.stringify(schema) });
  const body = { contents: [{ role: 'user', parts: parts }], tools: [{ file_search: { file_search_store_names: [store], top_k: 8 } }],
    generationConfig: { temperature: 0.2, maxOutputTokens: max || 4000 } };
  const pick = studyProp_('GEMINI_MODEL');
  const models = pick ? [pick] : (typeof GEM_MODELS !== 'undefined' ? GEM_MODELS : ['gemini-flash-latest']);
  let why = '';
  for (let i = 0; i < models.length; i++) {
    let res;
    try { res = studyFsReq_('post', 'v1beta/models/' + models[i] + ':generateContent', body); } catch (e) {
      if (/ 404：/.test(e.message)) { why += models[i] + ' 不存在；'; continue; }
      throw e;
    }
    const cand = ((res.j.candidates || [])[0]) || {};
    const txt = ((cand.content || {}).parts || []).map(x => x.text || '').join('').replace(/^\s*```(?:json)?/, '').replace(/```\s*$/, '').trim();
    const m = txt.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('Gemini 沒有回傳 JSON');
    const cites = [], seen = {};
    ((cand.groundingMetadata || {}).groundingChunks || []).forEach(g => {
      const c = g.retrievedContext || g.retrieved_context;
      if (!c || !c.title) return;
      const page = c.pageNumber || c.page_number || '';
      const k = c.title + '|' + page;
      if (!seen[k]) { seen[k] = 1; cites.push({ title: String(c.title), page: page }); }
    });
    return { obj: JSON.parse(m[0]), cites: cites };
  }
  throw new Error('找不到可用的 Gemini 模型（' + why + '）');
}
// 出處文字：「AUA BPH 2026.pdf p.12、p.15；EAU PCa.pdf p.3」
// 拆章上傳的教科書：檔名「Campbell Ch045 p1234 ….pdf」→ 引用寫「Campbell Ch.45」、頁碼換成原書頁（起始頁＋檔內頁−1）
function studyFsBook_(title) {
  const t = String(title || '');
  const ch = t.match(/(?:^|[\s_\-])ch(?:apter)?[\s._]*0*(\d{1,3})(?=$|[\s_\-.])/i);
  if (!ch) return null;
  const pg = t.match(/(?:^|[\s_\-])p(?:age)?[\s._]*(\d{1,5})(?=$|[\s_\-.])/i);
  const book = t.slice(0, ch.index).replace(/[\s_\-]+$/, '').replace(/[\s_\-]+\d{1,2}(?:e|th|ed)$/i, '') || '教科書';
  return { label: book + ' Ch.' + Number(ch[1]), ch: Number(ch[1]), start: pg ? Number(pg[1]) : 0 };
}
function studyFsCiteText_(cites) {
  const by = {}, order = [];
  (cites || []).forEach(c => {
    const b = studyFsBook_(c.title), key = b ? b.label : c.title;
    const page = c.page && b && b.start ? b.start + Number(c.page) - 1 : c.page;
    if (!by[key]) { by[key] = []; order.push(key); }
    if (page && by[key].indexOf(page) < 0) by[key].push(page);
  });
  return order.slice(0, 4).map(t => t + (by[t].length ? ' ' + by[t].slice(0, 4).map(p => 'p.' + p).join('、') : '')).join('；');
}


// ================= 一鍵 AI 出題（取代「複製指令到 NotebookLM」） =================
// 依據：有指引庫就用 Gemini File Search 翻 PDF，沒有就用 Notion 知識庫該主題 2 章＋必背。
// 出好的題目寫進題目分頁、狀態「待審」（不會被抽到），使用者核對出處後按「採用」才變「啟用」。
// 管理員勾 public：擁有者空白，採用後全科都練得到；其他人只進自己的題庫。
const STUDY_QGEN_MAX = 5;   // 一次呼叫最多出幾題（前端會連續呼叫）
const STUDY_QGEN_PROMPT = `你是台灣泌尿科專科醫師甄審筆試的出題委員。請出 {{n}} 題單選題（A～E 五個選項，只有一個正確答案），主題：{{topic}}。
規則：
1. 每題都要能在資料裡找到根據，不能用資料以外的知識；考臨床重點、指引建議、數字門檻、試驗結論，避免冷僻細節。
2. 選項要有鑑別度（常見的誤解當誘答），不要出「以上皆是／皆非」。
3. explanation 用繁體中文 2～3 句：為什麼正確、其他選項錯在哪。
4. source 寫根據的文件名稱與頁碼或章節（例如「EAU Prostate Cancer 2026 p.45」「Campbell Ch 97」）。
5. 不要出現任何真實病人姓名、病歷號、日期、醫院。不要和下面「已經有的題目」重複。
已經有的題目：
{{have}}
資料：
{{material}}{{fs}}`;
const STUDY_QGEN_SCHEMA = { type: 'object', additionalProperties: false, required: ['items'], properties: { items: { type: 'array', items: { type: 'object', additionalProperties: false,
  required: ['question', 'options', 'answer', 'explanation', 'source'], properties: { question: { type: 'string' }, options: { type: 'array', items: { type: 'string' } }, answer: { type: 'string' }, explanation: { type: 'string' }, source: { type: 'string' } } } } } };
const STUDY_FS_QGEN_NOTE = '\n另外用 file_search 工具查科內指引庫（指引、試驗論文 PDF），出題以指引庫為主要依據。';

const STUDY_REF_QGEN_NOTE = `
這次只從「參考筆記」（試驗與指引筆記）出題：
- 考試驗的收案對象、比較的治療、主要終點有沒有達到、關鍵數字，以及對臨床處置的意義；也可以用短病例考「依這個試驗該怎麼做」。不要考作者、期刊或年份。
- 資料是指引筆記時，改考建議的做法、強度、分級和數字門檻，source 寫指引名稱與版本。
- 筆記標「待查」或沒寫數字的不要出。explanation 要寫出試驗名稱和關鍵數字。source 寫試驗名稱、期刊與年份，照筆記抄，不要自己補。
- 五個選項長度相近，正確答案不要總是最長的。`;
// b.ref：只從「參考筆記」分頁裡這一類的試驗、指引筆記出題（科內帳號）
// b.ch（選填）：只從這一章的 Notion 知識庫筆記與必背出題；章節內容長時每次隨機挑不同段落，加上避開已有題目，每次出的都不一樣
function studyQGen_(email, b) {
  const ss = studySS_();
  const chMap = studyChMap_(ss);
  const ch = +b.ch || 0;
  if (ch && !chMap[ch]) throw new Error('找不到第 ' + ch + ' 章');
  const chTopic = ch ? studyTopic_({ ch: ch, topic: '' }, chMap) : '';
  const topic = chTopic || (STUDY_CATS.map(c => c[0]).indexOf(String(b.topic || '')) >= 0 ? String(b.topic) : '');
  if (!topic) throw new Error('請選主題');
  const n = Math.max(1, Math.min(STUDY_QGEN_MAX, +b.n || STUDY_QGEN_MAX));
  const pub = !!b.public && typeof admin_ === 'function' && admin_(email);
  const owner = pub ? '' : em_(email);
  const topicOf = x => studyTopic_(x, chMap);
  const mine = studyQs_(ss, email).filter(q => (q.owner === owner || !q.owner) && (ch ? q.ch === ch : topicOf(q) === topic));
  const have = studyShuffle_(mine.map(q => q.q)).slice(0, 40);
  const inside = studyInside_(email), ref = !!b.ref && !ch;
  if (ref && !inside) throw new Error('試驗與指引筆記只開放科內帳號');
  const facts = ref ? [] : studyTab_(ss, '必背').rows.map(studyFact_).filter(f => (f.item || f.content) && (ch ? +f.ch === ch : topicOf(f) === topic) && !studyIsMnemo_(f));
  const refs = !ch && inside ? studyRefKb_(ss, topic, { max: ref ? STUDY_KB_REF : STUDY_KB_ORAL }) : [];
  if (ref && !refs.length) throw new Error('「' + topic + '」還沒有讀得到的試驗或指引筆記（在試算表「參考筆記」分頁加上 Notion 連結，並確認那一頁有分享給整合）');
  let mat = ref ? refs : refs.concat(studyKb_(chMap, ch ? { ch: ch, max: STUDY_KB_ORAL } : { topic: topic, nCh: 2, max: STUDY_KB_ORAL })).concat(studyOralMaterial_(studyShuffle_(facts).slice(0, 30), []));
  mat = studyPackTrim_(mat, STUDY_PACK_MAX);
  const useFs = studyFsOn_() && !ch && !ref;   // 指定章節或只用參考筆記時不查指引庫
  const label = ch ? `${topic}（Campbell Ch ${ch} ${chMap[ch].name || ''}，只根據這一章的資料出題）` : topic;
  if (!mat.length && !useFs) throw new Error('「' + (ch ? 'Ch ' + ch : topic) + '」還沒有知識庫或必背可以出題（先設定指引庫或 Notion 知識庫）');
  const prompt = STUDY_QGEN_PROMPT.replace('{{n}}', String(n)).replace('{{topic}}', label)
    .replace('{{have}}', have.length ? have.map(x => '- ' + String(x).slice(0, 80)).join('\n') : '（沒有）')
    .replace('{{material}}', mat.length ? mat.map(x => `[${x.id}] ${x.text}（出處：${x.src || '—'}）`).join('\n') : '（只用指引庫）') + (ref ? STUDY_REF_QGEN_NOTE : '');
  let out = null, cites = [], via = '';
  if (useFs) {
    try { const x = studyFsCall_(prompt.replace('{{fs}}', STUDY_FS_QGEN_NOTE), STUDY_QGEN_SCHEMA, 8000); out = x.obj; cites = x.cites; via = '指引庫'; }
    catch (e) { console.log('指引庫出題失敗，改用 Notion 知識庫', e); }
  }
  if (!out) {
    if (!mat.length) throw new Error('指引庫出題失敗，「' + topic + '」也沒有知識庫或必背可以用');
    out = aiCall_([{ type: 'text', text: prompt.replace('{{fs}}', '') }], { schema: STUDY_QGEN_SCHEMA, max: 8000, effort: 'medium' }); via = ref ? '試驗與指引筆記' : 'Notion 知識庫';
  }
  const seen = {};
  mine.forEach(q => { seen[studyNorm_(q.q).slice(0, 60)] = 1; });
  const today = studyToday_(), cite = studyFsCiteText_(cites);
  const rows = [];
  ((out && out.items) || []).forEach(it => {
    const q = String(it.question || '').trim().slice(0, 1000);
    const opts = (Array.isArray(it.options) ? it.options : []).map(o => String(o || '').replace(/^\s*[(（]?[A-Ea-e][)）.．、:]\s*/, '').trim()).filter(Boolean).slice(0, 5);
    const ans = String(it.answer || '').trim().toUpperCase().replace(/[^A-E]/g, '').slice(0, 1);
    const k = studyNorm_(q).slice(0, 60);
    if (!q || opts.length < 4 || !ans || 'ABCDE'.indexOf(ans) >= opts.length || seen[k]) return;
    if (studyPrivacy_(q + ' ' + opts.join(' ') + ' ' + it.explanation).length) return;
    seen[k] = 1;
    const src = 'AI 出題（' + via + '）｜' + String(it.source || cite || '').slice(0, 200);
    rows.push(['g' + studyHash_(owner + '|' + k), 'mcq', ch || '', ch ? (chMap[ch].name || '') : '', topic, q, JSON.stringify(opts), ans, '【AI 出題，待核對】' + String(it.explanation || '').slice(0, 800), '', src, today, '待審', 'AI 出題，核對出處後採用', '', '', '', '', '', owner]);
  });
  if (rows.length) studyLock_(() => { const sh = ss.getSheetByName('題目'); sh.getRange(sh.getLastRow() + 1, 1, rows.length, rows[0].length).setValues(rows); });
  return { added: rows.length, via: via, public: pub };
}
// 待審清單：自己的；管理員另外看公用的
function studyQDrafts_(email) {
  const ss = studySS_(), me = em_(email), adm = typeof admin_ === 'function' && admin_(email);
  const list = studyTab_(ss, '題目').rows.map(studyQ_).filter(q => q.status === '待審' && (q.owner === me || (adm && !q.owner)))
    .map(q => ({ id: q.id, topic: q.topic, q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, src: q.src, pub: !q.owner }));
  return { list: list.slice(0, 200), total: list.length };
}
// 採用（ok:true）→ 啟用、解析改標「待查證」；不要 → 刪掉這列
function studyQDecide_(email, b) {
  const id = String(b.id || ''), me = em_(email), adm = typeof admin_ === 'function' && admin_(email);
  const ss = studySS_();
  return studyLock_(() => {
    const T = studyTab_(ss, '題目');
    const i = T.rows.findIndex(r => String(r[0]) === id);
    if (i < 0) throw new Error('找不到這題');
    const q = studyQ_(T.rows[i]);
    if (q.status !== '待審' || !(q.owner === me || (adm && !q.owner))) throw new Error('不能改這題');
    if (b.ok) { T.sh.getRange(i + 2, 9, 1, 1).setValues([[q.exp.replace('【AI 出題，待核對】', '【AI 出題，已核對】')]]); T.sh.getRange(i + 2, 13, 1, 2).setValues([['啟用', '']]); }
    else T.sh.deleteRow(i + 2);
    return { ok: true };
  });
}


// ================= 遊戲化：經驗值、等級、連續天數、每日任務、成就、每日寶箱 =================
// 全部從既有紀錄（作答、卡片紀錄、模考、口試、每日）算出來，不另外存分數：換手機、重新整理都一樣。
// 前端答題當下先用 rule／next 自己加分跳動畫，背景再呼叫 study.game 校正、跳出新成就。
const STUDY_BOSS_HP = 15;     // 每週魔王血量：那一類答對幾題就打倒（最多是題庫那類題數的一半，免得一週內湊不到）
const STUDY_XP = { boss: 100, ans: 2, ok: 8, combo3: 2, combo10: 4, card: 1, mock: 40, oral: 60, goal: 30, quest: 20, dayMax: 7, day: 5 };
// 等級稱號（從這一級開始）
const STUDY_RANKS = [[1, '醫學生'], [3, '實習醫師'], [5, 'R1'], [8, 'R2'], [12, 'R3'], [16, 'R4'], [20, '總醫師'], [25, '專科醫師'], [32, '主治醫師'], [40, '教授'], [50, '泌尿之神']];
function studyLvXp_(L) { return 50 * (L - 1) * L; }        // 升到第 L 級要的累計經驗值：2 級 100、5 級 1000、10 級 4500、20 級 19000
function studyLevel_(xp) { let L = 1; while (studyLvXp_(L + 1) <= xp) L++; return L; }
function studyRank_(L) { let t = STUDY_RANKS[0][1]; STUDY_RANKS.forEach(r => { if (L >= r[0]) t = r[1]; }); return t; }
// 成就：[id, 圖示, 名稱, 說明, 判斷(s)]
const STUDY_ACH = [
  ['first', '🌱', '初試身手', '答完第一題', s => s.n >= 1],
  ['n100', '💯', '百題斬', '累計答 100 題', s => s.n >= 100],
  ['n500', '📚', '五百題', '累計答 500 題', s => s.n >= 500],
  ['n1000', '🏯', '千題達人', '累計答 1000 題', s => s.n >= 1000],
  ['n3000', '🐉', '題海蛟龍', '累計答 3000 題', s => s.n >= 3000],
  ['s3', '🔥', '三日不輟', '連續 3 天讀書', s => s.maxStreak >= 3],
  ['s7', '🔥', '一週全勤', '連續 7 天讀書', s => s.maxStreak >= 7],
  ['s30', '🌋', '月月不斷', '連續 30 天讀書', s => s.maxStreak >= 30],
  ['s100', '☄️', '百日築基', '連續 100 天讀書', s => s.maxStreak >= 100],
  ['c10', '⚡', '連對 10 題', '一口氣連續答對 10 題', s => s.maxCombo >= 10],
  ['c25', '🌩️', '連對 25 題', '一口氣連續答對 25 題', s => s.maxCombo >= 25],
  ['perfect', '🎯', '神準', '一天答 20 題以上、正確率 90% 以上', s => s.perfect],
  ['big', '🏃', '衝刺日', '一天答 50 題', s => s.bigDay >= 50],
  ['comeback', '🩹', '錯題剋星', '把 20 題曾經答錯的題目答對', s => s.comeback >= 20],
  ['allcat', '🗺️', '全科制霸', '12 類都各答對 10 題', s => s.cats >= 12],
  ['night', '🦉', '夜貓子', '半夜 0～4 點還在答題', s => s.night],
  ['early', '🐓', '早起鳥', '清晨 5～7 點就在答題', s => s.early],
  ['card100', '🃏', '卡片收藏家', '複習 100 張單字卡', s => s.cards >= 100],
  ['card1000', '🗂️', '卡片大師', '複習 1000 張單字卡', s => s.cards >= 1000],
  ['mock1', '📝', '模考首航', '完成第一次模考', s => s.mocks >= 1],
  ['mock80', '🏅', '模考 80 分', '模考拿到 80 分以上', s => s.mockBest >= 80],
  ['boss1', '⚔️', '初次屠魔', '打倒第一隻每週弱點魔王', s => s.bosses >= 1],
  ['boss10', '🐲', '屠魔專家', '打倒 10 隻每週弱點魔王', s => s.bosses >= 10],
  ['oral1', '🎤', '口試首站', '完成第一次口試模擬', s => s.orals >= 1],
  ['oral10', '🎙️', '口試老手', '完成 10 次口試模擬', s => s.orals >= 10],
  ['lv10', '🩺', 'R2 上任', '升到第 8 級（R2）', s => s.level >= 8],
  ['lv20', '👑', '總醫師', '升到第 20 級', s => s.level >= 20]
];
function studyHour_(v) {
  if (v instanceof Date || (v && typeof v.getTime === 'function')) return new Date(v.getTime() + 8 * 36e5).getUTCHours();
  const m = String(v || '').match(/[ T](\d{1,2}):/); return m ? +m[1] : -1;
}
// 純計算（測試直接呼叫）：o = { ans: 作答列, cards: 卡片紀錄列, mocks: 模考列, orals: 口試列, days: 每日列, qTopic: id→12 類, daily: 每日題數, today }
function studyGameCalc_(o) {
  const X = STUDY_XP, today = o.today, byDay = {}, xpDay = {}, add = (d, v) => { xpDay[d] = (xpDay[d] || 0) + v; };
  let n = 0, ok = 0, combo = 0, maxCombo = 0, lastDay = '', night = false, early = false, comeback = 0;
  const wrongOnce = {}, fixed = {}, catOk = {}, B7 = studyBossRun_(o.topicN);
  (o.ans || []).forEach(r => {
    const d = studyD_(r[0]); if (!d) return;
    if (d !== lastDay) { combo = 0; lastDay = d; }
    const good = String(r[5]) === '對', id = String(r[2]), h = studyHour_(r[0]);
    n++; if (good) ok++;
    const B = byDay[d] = byDay[d] || { n: 0, ok: 0, combo: 0, cards: 0 };
    B.n++; if (good) B.ok++;
    let v = X.ans;
    if (good) { v += X.ok; combo++; if (combo >= 10) v += X.combo10; else if (combo >= 3) v += X.combo3; } else combo = 0;
    maxCombo = Math.max(maxCombo, combo); B.combo = Math.max(B.combo, combo);
    add(d, v);
    if (h >= 0 && h < 4) night = true; if (h >= 5 && h < 7) early = true;
    if (!good) wrongOnce[id] = 1; else if (wrongOnce[id] && !fixed[id]) { fixed[id] = 1; comeback++; }
    if (good && o.qTopic && o.qTopic[id]) catOk[o.qTopic[id]] = (catOk[o.qTopic[id]] || 0) + 1;
    if (B7.hit(d, (o.qTopic || {})[id], good)) add(d, X.boss);
  });
  (o.cards || []).forEach(r => { const d = studyD_(r[0]); if (!d) return; add(d, X.card); (byDay[d] = byDay[d] || { n: 0, ok: 0, combo: 0, cards: 0 }).cards++; });
  let mockBest = 0;
  (o.mocks || []).forEach(r => { const d = studyD_(r[0]); if (!d) return; add(d, X.mock); mockBest = Math.max(mockBest, +r[3] || 0); });
  (o.orals || []).forEach(r => { const d = studyD_(r[0]); if (d) add(d, X.oral); });
  const daily = Math.max(1, +o.daily || 10), goalDays = {};
  (o.days || []).forEach(r => { const d = studyD_(r[0]); if (d && (+r[2] || 0) >= daily) goalDays[d] = 1; });
  Object.keys(byDay).forEach(d => { if (byDay[d].n >= daily) goalDays[d] = 1; });
  // 每日任務：達成每日題數、連對 5 題、單字卡 20 張
  const quests = d => { const B = byDay[d] || { n: 0, combo: 0, cards: 0 };
    return [{ id: 'goal', t: '完成今天的每日題數', cur: Math.min(B.n, daily), max: daily, xp: X.goal },
      { id: 'combo', t: '連續答對 5 題', cur: Math.min(B.combo, 5), max: 5, xp: X.quest },
      { id: 'cards', t: '複習 20 張單字卡', cur: Math.min(B.cards, 20), max: 20, xp: X.quest }]; };
  // 活躍日（有作答、卡片、模考、口試）＋連續天數加成
  const active = Object.keys(xpDay).sort();
  const run = studyRun_(active, today), maxStreak = run.max, cur = run.cur;
  active.forEach(d => {
    add(d, X.day * Math.min(run.at[d] || 1, X.dayMax));
    if (goalDays[d]) add(d, X.goal);
    quests(d).slice(1).forEach(q => { if (q.cur >= q.max) add(d, q.xp); });
  });
  let xp = 0; Object.keys(xpDay).forEach(d => { xp += xpDay[d]; });
  const level = studyLevel_(xp), boss = B7.now(today);
  let perfect = false, bigDay = 0;
  Object.keys(byDay).forEach(d => { const B = byDay[d]; if (B.n >= 20 && B.ok / B.n >= 0.9) perfect = true; bigDay = Math.max(bigDay, B.n); });
  const s = { n: n, ok: ok, maxCombo: maxCombo, maxStreak: maxStreak, perfect: perfect, bigDay: bigDay, comeback: comeback, night: night, early: early, bosses: B7.wins(),
    cards: (o.cards || []).length, mocks: (o.mocks || []).length, mockBest: mockBest, orals: (o.orals || []).length,
    cats: Object.keys(catOk).filter(k => catOk[k] >= 10).length, level: level };
  const hist = []; for (let i = 13; i >= 0; i--) { const d = studyAddDays_(today, -i); hist.push({ d: d, xp: xpDay[d] || 0 }); }
  // 熱力圖：從 17 週前的週一到今天，每天幾題（作答＋單字卡）
  const heat = { from: studyWeekStart_(studyAddDays_(today, -112)), n: [] };
  for (let d = heat.from; d <= today; d = studyAddDays_(d, 1)) { const B = byDay[d]; heat.n.push(B ? B.n + B.cards : 0); }
  let week = 0; for (let i = 0; i < 7; i++) week += xpDay[studyAddDays_(today, -i)] || 0;
  return { xp: xp, level: level, rank: studyRank_(level), cur: studyLvXp_(level), next: studyLvXp_(level + 1), nextRank: studyRank_(level + 1),
    ranks: STUDY_RANKS.map(r => ({ lv: r[0], t: r[1] })), levels: [1, 2, 3, 4, 5, 6].map(k => studyLvXp_(level + k)),
    boss: boss, heat: heat, shield: { ready: run.ready, used: run.shields.slice(-1)[0] || '' },
    streak: cur, maxStreak: maxStreak, today: xpDay[today] || 0, week: week, hist: hist, quests: quests(today),
    goalDone: !!goalDays[today], stats: s, rule: X,
    ach: STUDY_ACH.map(a => ({ id: a[0], icon: a[1], name: a[2], desc: a[3], got: !!a[4](s) })) };
}
// 每週弱點魔王：每週一換一隻＝前 4 週正確率最低的那一類（至少 5 題才算；都不夠就依週次輪流），打倒過的下一週不連任。
// 那一週在這一類答對 1 題扣 1 滴血。全部從作答紀錄推，不另外存。topicN：{12 類: 題庫可出題數}
function studyBossRun_(topicN) {
  const N = topicN || {}, cats = STUDY_CATS.map(c => c[0]).filter(t => (N[t] || 0) >= 5), W = {}, memo = {};
  let cur = null, last = '', wins = 0;
  const wk = d => memo[d] || (memo[d] = studyWeekStart_(d));
  const open = w => {
    if (!cats.length || (cur && cur.wk === w)) return;
    if (cur && cur.hp <= 0) last = cur.topic; else last = '';
    const S = {};
    for (let i = 1; i <= 4; i++) { const b = W[studyAddDays_(w, -7 * i)] || {}; Object.keys(b).forEach(t => { S[t] = S[t] || [0, 0]; S[t][0] += b[t][0]; S[t][1] += b[t][1]; }); }
    const acc = t => S[t][1] / S[t][0];
    const list = cats.length > 1 ? cats.filter(t => t !== last) : cats;
    const known = list.filter(t => S[t] && S[t][0] >= 5).sort((a, b) => acc(a) - acc(b));
    const t = known.length ? known[0] : list[Math.floor(studyDiff_('2024-01-01', w) / 7) % list.length];
    const max = Math.min(STUDY_BOSS_HP, Math.ceil(N[t] / 2));
    cur = { wk: w, topic: t, max: max, hp: max, acc: known.length ? Math.round(acc(t) * 100) : null };
  };
  return {
    // 回傳 true＝這一題打倒了魔王
    hit: (d, topic, good) => {
      const w = wk(d); open(w);
      if (topic) { const b = W[w] = W[w] || {}; b[topic] = b[topic] || [0, 0]; b[topic][0]++; if (good) b[topic][1]++; }
      if (!cur || !good || topic !== cur.topic || cur.hp <= 0) return false;
      cur.hp--; if (cur.hp) return false;
      wins++; return true;
    },
    now: d => { open(wk(d)); return cur && Object.assign({ left: 7 - studyDiff_(cur.wk, d) }, cur); },
    wins: () => wins
  };
}
function studyGameApi_(email) {
  const ss = studySS_(), today = studyToday_(), mine = t => studyTail_(ss, t, 30000).filter(r => em_(r[1]) === email);
  const qTopic = {}, chMap = {}, topicN = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  studyQs_(ss, email).forEach(q => { const t = qTopic[q.id] = studyTopic_(q, chMap); if (studyUsable_(q)) topicN[t] = (topicN[t] || 0) + 1; });
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
  const g = studyGameCalc_({ ans: mine('作答'), cards: mine('卡片紀錄'), mocks: mine('模考'), orals: mine('口試'), days: mine('每日'),
    qTopic: qTopic, topicN: topicN, daily: set.daily, today: today });
  // 每日寶箱：今天完成每日題數就開一個，裡面是一條隨機的必背或口訣（同一天同一個人固定同一條）
  if (g.goalDone) {
    const F = studyTab_(ss, '必背').rows.filter(r => String(r[1] || '').trim() && String(r[2] || '').trim());
    if (F.length) { let h = 0; String(email + today).split('').forEach(c => { h = (h * 31 + c.charCodeAt(0)) >>> 0; });
      const r = F[h % F.length]; g.gift = { title: String(r[1]), body: String(r[2]).slice(0, 400), topic: String(r[5] || '') }; }
  }
  return g;
}

// ---------- 新證據（科內同事做的 UroTrial 泌尿臨床試驗週報） ----------
// 來源網站的公開 JSON（沒有開放跨網域，所以由這裡抓）→「新證據」分頁存一份快照 → 網頁、單字卡、錯題本都讀快照。
// 有人打開「新證據」分頁而且距離上次超過 6 小時才去抓；來源網站停擺就繼續用上次的快照，30 分鐘後再試。
const STUDY_NEWS_URL = 'https://urotrial-weekly-tw.shady-knoll-9572.chatgpt.site';
const STUDY_NEWS_KEY = 'study:news:try';
function studyNewsCat_(d) {
  const s = String(d || '');
  const M = [[/小兒/, '小兒泌尿'], [/射精|男性生殖|性功能|不孕/, '男性學（含生殖）'], [/膀胱功能|尿失禁|過動/, '排尿功能障礙＆女性泌尿'], [/手術安全|尿道重建/, '手術及併發症'],
    [/感染/, '感染'], [/結石/, '結石'], [/攝護腺|前列腺|骨盆疼痛/, '前列腺疾病含癌症'], [/睪丸|陰莖|腎上腺/, '腎上腺＆外生殖器腫瘤'], [/移植/, '移植'], [/外傷/, '外傷'], [/膀胱|MIBC|腎癌|尿上皮/i, '腎臟／輸尿管／膀胱腫瘤']];
  // 「尿路結石｜…無感染結石疑慮」這類標題以｜前面的疾病為準
  const h = s.split(/[｜|]/)[0];
  for (let i = 0; i < M.length; i++) if (M[i][0].test(h)) return M[i][1];
  for (let i = 0; i < M.length; i++) if (M[i][0].test(s)) return M[i][1];
  return '';
}
function studyNewsTxt_(v, n) { return v == null || typeof v === 'object' ? '' : String(v).trim().slice(0, n || 1500); }
function studyNewsSrc_(L) {
  return (Array.isArray(L) ? L : []).filter(x => x && /^https:\/\/[^\s"'<>]+$/.test(String(x.url || ''))).slice(0, 6).map(x => ({ label: studyNewsTxt_(x.label, 60) || '來源', url: String(x.url) }));
}
function studyNewsTrial_(t, core) {
  const o = { name: studyNewsTxt_(t.name, 120), disease: studyNewsTxt_(t.disease, 40), date: studyNewsTxt_(t.date, 10), core: core ? 1 : 0, sources: studyNewsSrc_(t.sources) };
  ['title', 'phase', 'n', 'inclusion', 'exclusion', 'intervention', 'control', 'followup', 'result', 'caveat', 'metric', 'publication'].forEach(k => { o[k] = studyNewsTxt_(t[k]); });
  o.unit = studyNewsTxt_(t.unit, 20);
  const v = Array.isArray(t.values) ? t.values : [], a = Array.isArray(t.arms) ? t.arms : [];
  if (v.length && v.length === a.length && v.every(x => typeof x === 'number' && isFinite(x) && x >= 0)) { o.values = v.slice(0, 5); o.arms = a.slice(0, 5).map(x => studyNewsTxt_(x, 80)); }
  o.topic = studyNewsCat_(o.disease);
  return o;
}
function studyNewsGuide_(g) {
  const o = { id: studyNewsTxt_(g.id, 80), sources: studyNewsSrc_(g.sources), trials: (Array.isArray(g.trials) ? g.trials : []).slice(0, 6).map(x => studyNewsTxt_(x, 120)) };
  ['org', 'prev', 'version'].forEach(k => { o[k] = studyNewsTxt_(g[k], 40); });
  ['question', 'before', 'after', 'evidence', 'attribution', 'pearl'].forEach(k => { o[k] = studyNewsTxt_(g[k]); });
  o.disease = studyNewsTxt_(g.topic, 80);
  o.topic = studyNewsCat_(o.disease);
  o.card = 'g' + studyHash_(o.id);
  return o;
}
// 三份 JSON → 分頁的列（純計算）
function studyNewsBuild_(T, G, H, now) {
  const rows = [], seen = {};
  const add = (t, core) => {
    if (!t || !t.name || !t.title) return;
    const o = studyNewsTrial_(t, core);
    if (seen[o.name]) { if (core) seen[o.name].core = 1; return; }
    seen[o.name] = o;
  };
  ((T && T.trials) || []).forEach(t => add(t, false));
  (Array.isArray(H) ? H : []).forEach(t => add(t, true));   // 精華（經典試驗）
  const wk = (T && T.weeklyReviews) || {}, last = Object.keys(wk).sort().pop(), names = last && Array.isArray(wk[last].currentWeek || wk[last].records) ? (wk[last].currentWeek || wk[last].records) : [];
  const meta = { reviewed: studyNewsTxt_(T && T.reviewed, 10), week: studyNewsTxt_(last, 10), added: names.slice(0, 50).map(x => studyNewsTxt_(x, 120)) };
  rows.push(['meta', '說明', 'UroTrial', '', meta.reviewed, JSON.stringify(meta), now]);
  Object.keys(seen).forEach(k => { const o = seen[k]; rows.push(['t' + studyHash_(k), '試驗', o.name, o.topic, o.date, JSON.stringify(o), now]); });
  ((G && G.items) || []).forEach(g => { if (!g || !g.id || !g.question || !g.after) return; const o = studyNewsGuide_(g); rows.push([o.card, '指引', o.question, o.topic, '', JSON.stringify(o), now]); });
  return rows.map(r => r.map(studyNewsCell_));
}
// 文字開頭是 = + - @ 會被試算表當公式，前面補一個空格
function studyNewsCell_(x) { return /^[=+\-@]/.test(String(x)) ? ' ' + x : x; }
function studyNewsFetch_(path) {
  const r = UrlFetchApp.fetch(STUDY_NEWS_URL + path, { muteHttpExceptions: true });
  if (r.getResponseCode() !== 200) throw new Error('UroTrial ' + path + ' ' + r.getResponseCode());
  return JSON.parse(r.getContentText('UTF-8'));
}
function studyNewsSync_() {
  const T = studyNewsFetch_('/api/trials'), G = studyNewsFetch_('/api/guidelines');
  let H = []; try { H = studyNewsFetch_('/highlight-details.json'); } catch (e) { }
  const rows = studyNewsBuild_(T, G, H, studyNow_());
  return studyLock_(() => {
    const ss = studySS_(), cur = studyTab_(ss, '新證據'), W = STUDY_TABS['新證據'].length;
    // 抓到的突然少一半以上＝對方網站改版或壞掉，不蓋掉舊快照
    const n = (L, k) => L.filter(r => r[1] === k).length;
    ['試驗', '指引'].forEach(k => { if (!n(rows, k) || n(rows, k) * 2 < n(cur.rows, k)) throw new Error('UroTrial 的' + k + '資料不完整，保留上次的'); });
    cur.sh.getRange(2, 1, rows.length, W).setValues(rows);
    if (cur.rows.length > rows.length) cur.sh.getRange(2 + rows.length, 1, cur.rows.length - rows.length, W).clearContent();
    studyNewsCards_(ss, rows);
    return rows.length;
  });
}
// 指引更新 → 單字卡（卡片分頁，類型「指引」，id 固定：內容更新就改同一張，複習進度不變；被停用的不動）
function studyNewsCards_(ss, rows) {
  const tab = studyTab_(ss, '卡片'), at = {}, add = [];
  tab.rows.forEach((r, i) => { at[String(r[0])] = i; });
  rows.filter(r => r[1] === '指引').forEach(r => {
    const g = JSON.parse(r[5]);
    const front = '【' + (g.version || g.org) + '】' + g.question;
    const back = studyNewsCell_(g.after) + (g.pearl ? '\n重點：' + g.pearl : '') + (g.before ? '\n' + (g.prev || '前版') + '：' + g.before : '');
    const row = [g.card, '指引', front, back, g.topic, '', 'UroTrial 週報' + (g.version ? '｜' + g.version : ''), studyToday_(), 'UroTrial'];
    const i = at[g.card];
    if (i == null) add.push(row);
    else if (String(tab.rows[i][1]) !== '停用' && (String(tab.rows[i][2]) !== front || String(tab.rows[i][3]) !== back)) tab.sh.getRange(i + 2, 1, 1, row.length).setValues([row]);
  });
  if (add.length) tab.sh.getRange(tab.sh.getLastRow() + 1, 1, add.length, add[0].length).setValues(add);
}
function studyNewsRows_(ss) {
  const o = { meta: null, trials: [], guides: [], synced: '' };
  studyTab_(ss, '新證據').rows.forEach(r => {
    if (!r[0]) return;
    let j; try { j = JSON.parse(String(r[5])); } catch (e) { return; }
    if (r[1] === '說明') { o.meta = j; o.synced = studyD_(r[6]); } else if (r[1] === '試驗') o.trials.push(j); else if (r[1] === '指引') o.guides.push(j);
  });
  return o;
}
function studyNewsApi_() {
  const C = CacheService.getScriptCache();
  let err = '';
  if (!C.get(STUDY_NEWS_KEY)) {
    C.put(STUDY_NEWS_KEY, '1', 1800);   // 先佔住，避免同時很多人一起抓；失敗也等 30 分鐘
    try { studyNewsSync_(); C.put(STUDY_NEWS_KEY, '1', 21600); } catch (e) { err = String(e.message || e); Logger.log('新證據更新失敗：' + err); }
  }
  const o = studyNewsRows_(studySS_());
  if (!o.trials.length) throw new Error('還沒有資料，請半小時後再試' + (err ? '（' + err + '）' : ''));
  o.trials.sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0));
  const m = o.meta || {};
  return { site: STUDY_NEWS_URL, reviewed: m.reviewed || '', week: m.week || '', added: m.added || [], synced: o.synced, stale: err ? 1 : 0, trials: o.trials, guides: o.guides };
}
// 錯題對應的試驗：同一主題，而且題目（含選項）和試驗的治療／對照提到同一種藥才算，最多 2 個；寧可沒有也不要張冠李戴
const STUDY_NEWS_DRUG = /^(bcg|psma|thiazide|\w*(mab|nib|lutamide|terone|platin|taxel|vedotin|relix|rolimus|rafenib|citabine|thiazide|begron|parib|rubicin|mycin|cabtagene|osin|asteride|nacin|dafil|citrate|purinol|leuprolide|goserelin|zifan|zutifan))$/;
function studyNewsDrugs_(s) {
  const o = {};
  (String(s || '').toLowerCase().match(/[a-z]{3,}/g) || []).forEach(w => { if (STUDY_NEWS_DRUG.test(w)) o[w] = 1; });
  return o;
}
// 同一類主題裡有好幾種癌：題目要提到試驗的那一種病
const STUDY_NEWS_DIS = [[/腎癌/, /腎(細胞)?癌|腎(臟)?(惡性)?腫瘤|\bRCC\b|renal (cell|mass|tumor|cancer)/i], [/上泌尿/, /上泌尿|腎盂|輸尿管.{0,4}(癌|腫瘤)|UTUC|upper tract/i], [/膀胱癌|晚期泌尿上皮/, /膀胱.{0,6}(癌|腫瘤)|尿路?上皮|[MB]IBC|bladder (cancer|tumor)|urothelial|\bBCG\b/i],
  [/攝護腺癌/, /(攝護|前列|摄护)腺.{0,4}癌|prostat\w+ (cancer|adenocarcinoma)|CRPC|HSPC|Gleason|\bADT\b/i], [/攝護腺肥大/, /肥大|增生|BPH|LUTS|hyperplasia/i]];
function studyNewsSameDis_(d, text) { const m = STUDY_NEWS_DIS.find(x => x[0].test(d)); return !m || m[1].test(text); }
function studyNewsMatch_(N, topic, text) {
  const k = studyNewsDrugs_(text);
  if (!Object.keys(k).length) return [];
  return N.trials.filter(t => t.topic === topic && studyNewsSameDis_(t.disease, text)).map(t => ({ t: t, s: Object.keys(studyNewsDrugs_([t.name, t.title, t.intervention].join(' '))).filter(w => k[w]).length }))
    .filter(x => x.s).sort((a, b) => b.s - a.s || (b.t.core || 0) - (a.t.core || 0) || (a.t.date < b.t.date ? 1 : -1)).slice(0, 2)
    .map(x => ({ name: x.t.name, title: x.t.title, result: x.t.result, date: x.t.date }));
}
