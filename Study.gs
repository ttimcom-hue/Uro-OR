// ================= 泌尿專科讀書系統（study.html 的後端） =================
// 說明：study/開發說明.md；規格：study/規格.md。測試：node test/study-test.js
// 題庫是一份 Google 試算表，ID 放指令碼屬性 STUDY_SHEET_ID（repo 是公開的，不寫進程式）。
// 只放考試用的題目與作答紀錄，不放任何病人資料。使用者以登入的 email 區分。
// 誰能用：核可帳號（黃部長交班單共用對象）、管理員，以及指令碼屬性 STUDY_USERS 列出的 email（逗號分隔）。
// 動作（POST action=study.*，Code.gs 的 doPost 轉過來）：
//   study.today  今日題目、到期數、連續天數、考試倒數
//   study.answer 寫入「作答」，更新「狀態」（Leitner 盒號）與「每日」
//   study.flag   題目標「待查」（附一句原因）
//   study.anki   當日勾「Anki 已完成」（可附讀書分鐘、備註）
//   study.mock   開始模考（抽題，不含答案）；study.mockSubmit 交卷：計分、寫模考與作答、答錯歸 1 盒
//   study.progress 進度分頁：總覽、章節進度、最弱主題、每週趨勢、模考分數、讀書階段
//   study.plan   讀書計畫：本週該讀的章與目標、進度、預計讀完日；study.read 標章節讀完／取消；study.planSet 調整每週目標
//   study.oral   口試模擬：開始（AI 產生病例）、每階段作答（AI 評分、最多追問一次）、結束寫「口試」分頁

// ---------- 口試模擬的 prompt（要調整口試委員的問法、評分方式改這裡；改了請同步 study/開發說明.md） ----------
// 病例只能用下面送去的教科書／指引資料產生，不送也不收任何真實病例（Gemini 免費方案的內容可能被拿去改善產品）。
const STUDY_ORAL_STAGES = ['鑑別診斷', '檢查', '判讀與分期', '治療選擇與理由', '併發症處理'];
const STUDY_ORAL_GENERAL = '一般臨床原則，請查證';
const STUDY_ORAL_CASE_PROMPT = `你是台灣泌尿科專科醫師口試的口試委員。請只根據下面【資料】（教科書、指引整理出的必背重點與考題，每筆有編號 S1、S2…）出一題口試病例，主題：{{topic}}。
規則：
1. 病例是虛構的教學病例，只給主訴和基本資料（年齡層、性別、相關病史、生命徵象），不要寫出診斷，也不要出現任何真實姓名、病歷號、日期、醫院。
2. 依序設計 5 個階段的提問：${STUDY_ORAL_STAGES.map((x, i) => (i + 1) + '. ' + x).join('、')}。每階段一句口試委員會問的話；後面階段可以補上前一階段的檢查結果（例如「CT 顯示…」），但不要提前透露答案。
3. 每階段列 3–6 個「期望答到的重點」（key_points）。每個重點的 refs 寫出根據的資料編號（例如 ["S3"]）；資料裡找不到根據、屬於一般臨床常識的，refs 留空、general 設 true。
4. 只用資料裡有的內容，不要自己編數字或指引建議。
5. 繁體中文，醫學名詞可保留英文。只輸出 JSON。

【資料】
{{material}}`;
const STUDY_ORAL_EVAL_PROMPT = `你是台灣泌尿科專科醫師口試的口試委員，正在評一位住院醫師的回答。
病例：{{case}}
目前階段：{{stage}}
你問的問題：{{question}}
期望答到的重點（只給你看，不可以說給考生聽）：
{{points}}
考生的回答：
{{answer}}
規則：
1. 依期望重點評 0–10 分（全部答到且理由正確 10 分；講錯或有危險的處置要扣分）。hit 列出答到的重點，missed 列出沒答到的重點（照抄上面的重點文字與 refs、general）。
2. {{followup_rule}}
3. comment 用一兩句話講評，像口試委員的口吻；不要把 missed 的內容直接講出來以外的新知識。
4. 只根據上面的期望重點評分，不要另外加入資料外的建議。繁體中文。只輸出 JSON。`;
const STUDY_ORAL_FOLLOWUP_YES = '如果回答明顯不完整，complete 設 false，followup 寫一句追問，引導考生補充，但不可以說出答案或關鍵字（例如問「還有什麼要排除的？」「治療前還需要確認什麼？」）。回答已經夠完整就 complete 設 true、followup 留空。';
const STUDY_ORAL_FOLLOWUP_NO = '這已經是追問後的回答（下面包含第一次與追問後的回答），不能再追問：complete 設 true、followup 留空，直接評分。';
const STUDY_ORAL_CASE_SCHEMA = { type: 'object', additionalProperties: false, required: ['title', 'chief_complaint', 'basics', 'stages'], properties: {
  title: { type: 'string' }, chief_complaint: { type: 'string' }, basics: { type: 'string' },
  stages: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['stage', 'question', 'key_points'], properties: {
    stage: { type: 'string' }, question: { type: 'string' },
    key_points: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['point', 'refs', 'general'], properties: {
      point: { type: 'string' }, refs: { type: 'array', items: { type: 'string' } }, general: { type: 'boolean' } } } } } } } } };
const STUDY_ORAL_EVAL_SCHEMA = { type: 'object', additionalProperties: false, required: ['complete', 'followup', 'score', 'hit', 'missed', 'comment'], properties: {
  complete: { type: 'boolean' }, followup: { type: 'string' }, score: { type: 'integer' }, hit: { type: 'array', items: { type: 'string' } },
  missed: { type: 'array', items: { type: 'object', additionalProperties: false, required: ['point', 'refs', 'general'], properties: {
    point: { type: 'string' }, refs: { type: 'array', items: { type: 'string' } }, general: { type: 'boolean' } } } }, comment: { type: 'string' } } };

// 各分頁的欄位（第一次執行時自動建立）。「題目」「必背」的前面幾欄要和 notes/Lib.gs 的 STUDY_QUIZ_HEADERS 一致
const STUDY_TABS = {
  '題目': ['id', '類型', '章號', '章名', '主題', '題目', '選項', '答案', '解析', '頁碼', '來源', '建立日期', '狀態', '待查原因'],
  '必背': ['章號', '項目', '內容', '頁碼', '來源'],
  '章節': ['章號', '章名', '主題', '優先級', '已讀', '已匯入 Anki', '考點卡題數', '近 30 天正確率', '筆記連結', '讀完日期'],
  '狀態': ['使用者', '題目 id', '盒號', '下次日期', '作答次數', '答對次數'],
  '作答': ['時間', '使用者', '題目 id', '模式', '作答', '對錯', '用時秒'],
  '每日': ['日期', '使用者', '完成題數', '正確率', 'Anki 已完成', '讀書分鐘', '備註'],
  '模考': ['時間', '使用者', '題數', '分數', '各主題分數', '用時'],
  '計畫': ['使用者', '每週章數', '每週題數'],
  '口試': ['時間', '使用者', '主題', '病例摘要', '問答紀錄', '5 項分數', '總評'],
  '設定': ['考試日期', '每日題數', '每日新題上限', '模考題數', '每題秒數', '主題權重']
};
const STUDY_DEFAULTS = { examDate: '2028-08-01', daily: 10, newMax: 5, mockN: 50, mockSec: 60, weights: '' };
const STUDY_BOX_DAYS = [0, 1, 3, 7, 14, 30, 60];          // 盒號 0～6 對應的間隔天數
const STUDY_PRIORITY = { '攝護腺癌': '高', 'BPH': '高', '膀胱癌': '高', '腎腫瘤': '高', 'UTUC': '高', '結石': '高', '排尿障礙': '高',
  '小兒': '中', '男科': '中', '感染': '中', '外傷': '中' };   // 其他主題：低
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
    mockN: num(r[3], STUDY_DEFAULTS.mockN), mockSec: num(r[4], STUDY_DEFAULTS.mockSec), weights: w && typeof w === 'object' ? w : {} };
}

// 試算表列 → 物件
function studyQ_(r) {
  let opts = [];
  try { opts = JSON.parse(r[6] || '[]'); } catch (e) { opts = []; }
  return { id: String(r[0] || ''), type: String(r[1] || '').trim(), ch: +r[2] || 0, chName: String(r[3] || ''), topic: String(r[4] || ''), q: String(r[5] || ''),
    opts: Array.isArray(opts) ? opts.map(String) : [], ans: String(r[7] || '').trim().toUpperCase(), exp: String(r[8] || ''), pg: +r[9] || 0,
    src: String(r[10] || ''), status: String(r[12] || '啟用').trim() || '啟用' };
}
function studyCh_(r) {
  return { ch: +r[0] || 0, name: String(r[1] || ''), topic: String(r[2] || ''), pri: String(r[3] || '低').trim() || '低', read: studyYes_(r[4]), anki: studyYes_(r[5]), link: String(r[8] || ''), doneOn: studyD_(r[9]) };
}
// 題目的主題：章節分頁的主題優先（攝護腺癌、結石…），沒有才用題目自己的
function studyTopic_(q, chMap) {
  const c = chMap && chMap[q.ch];
  return (c && c.topic) || q.topic.split(/[、,，]/)[0] || '其他';
}
function studyUsable_(q) { return q.type === 'mcq' && q.opts.length >= 2 && /^[A-E]$/.test(q.ans) && ['暫停', '待查'].indexOf(q.status) < 0; }

// 洗牌（rand 可換成固定的，測試用）
function studyShuffle_(a, rand) {
  const r = rand || Math.random;
  const x = a.slice();
  for (let i = x.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); const t = x[i]; x[i] = x[j]; x[j] = t; }
  return x;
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
  const due = pool.filter(q => st[q.id] && studyD_(st[q.id].next) <= o.today)
    .sort((a, b) => (studyD_(st[a.id].next) < studyD_(st[b.id].next) ? -1 : studyD_(st[a.id].next) > studyD_(st[b.id].next) ? 1 : (+st[a.id].box || 0) - (+st[b.id].box || 0)));
  const tier = q => { const c = (o.ch || {})[q.ch]; if (!c || !c.read) return 2; return c.pri === '高' ? 0 : c.pri === '中' ? 1 : 2; };
  const fresh = [[], [], []];
  pool.filter(q => !st[q.id]).forEach(q => fresh[tier(q)].push(q));
  const freshAll = [].concat(...fresh.map(t => studyShuffle_(t, o.rand)));
  const oldLeft = Math.max(0, set.daily - oldDone);
  const newLeft = Math.max(0, set.newMax - newDone);
  return { due: due.slice(0, oldLeft), fresh: freshAll.slice(0, newLeft), dueTotal: due.length, freshTotal: freshAll.length, doneToday: doneIds.length, newDone: newDone, oldDone: oldDone };
}

// 連續天數：每日分頁有作答或勾了 Anki 的日子；今天還沒做就從昨天算起
function studyStreak_(days, today) {
  const on = d => { const x = days[d]; return !!x && ((+x.n || 0) > 0 || !!x.anki); };
  let d = on(today) ? today : studyAddDays_(today, -1);
  let n = 0;
  while (on(d) && n < 3000) { n++; d = studyAddDays_(d, -1); }
  return n;
}

// Campbell 目錄 → 章節分頁的列
function studyCampbellRows_() {
  return STUDY_CAMPBELL.map(l => {
    const p = l.split('|');
    return [+p[0], p[1], p[2], STUDY_PRIORITY[p[2]] || '低', false, false, '', '', '', ''];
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
function studyEnsure_(ss) {
  const C = CacheService.getScriptCache();
  if (C.get('study:ok:' + ss.getId())) return;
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
    }
    if (t === '設定' && sh.getLastRow() < 2) {
      const D = STUDY_DEFAULTS;
      sh.getRange(2, 1, 1, H.length).setValues([[D.examDate, D.daily, D.newMax, D.mockN, D.mockSec, D.weights]]);
    }
  });
  C.put('study:ok:' + ss.getId(), '1', 21600);
}

function studyTab_(ss, t) {
  const sh = ss.getSheetByName(t);
  const n = sh.getLastRow();
  const w = STUDY_TABS[t].length;
  return { sh: sh, rows: n > 1 ? sh.getRange(2, 1, n - 1, w).getValues() : [] };
}
// 只讀最後 max 列（作答紀錄會越來越多）
function studyTail_(ss, t, max) {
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
  studyUser_ok_(e);
  return em_(e);
}

// 讀出這個使用者算今日題目需要的資料
function studyLoad_(ss, email, today) {
  const qs = studyTab_(ss, '題目').rows.map(studyQ_).filter(q => q.id);
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const st = {};
  studyTab_(ss, '狀態').rows.forEach(r => { if (em_(r[0]) === email) st[String(r[1])] = { box: +r[2] || 0, next: studyD_(r[3]), n: +r[4] || 0, ok: +r[5] || 0 }; });
  const setRows = studyTab_(ss, '設定').rows;
  const set = studySettings_(setRows[0]);
  const days = {};
  studyTab_(ss, '每日').rows.forEach(r => { if (em_(r[1]) === email) days[studyD_(r[0])] = { n: +r[2] || 0, acc: +r[3] || 0, anki: studyYes_(r[4]), min: +r[5] || 0, note: String(r[6] || '') }; });
  const log = studyTail_(ss, '作答', 2000).filter(r => em_(r[1]) === email && studyD_(r[0]) === today && String(r[3]) === '每日').map(r => String(r[2]));
  return { qs: qs, ch: chMap, st: st, set: set, days: days, log: log, today: today };
}

function studyItem_(q, chMap) {
  const c = chMap[q.ch];
  return { id: q.id, ch: q.ch, chName: q.chName || (c && c.name) || '', topic: studyTopic_(q, chMap), q: q.q, opts: q.opts, ans: q.ans, exp: q.exp, pg: q.pg, src: q.src, link: (c && c.link) || '' };
}

// ---------- API ----------

function studyApi_(b) {
  const op = String(b.action || '').replace(/^study\./, '');
  const email = studyUser_(b.sess);
  if (op === 'today') return studyTodayApi_(email, b);
  if (op === 'answer') return studyAnswer_(email, b);
  if (op === 'flag') return studyFlag_(email, b);
  if (op === 'anki') return studyAnki_(email, b);
  if (op === 'progress') return studyProgressApi_(email);
  if (op === 'mock') return studyMockStart_(email, b);
  if (op === 'mockSubmit') return studyMockSubmit_(email, b);
  if (op === 'plan') return studyPlanApi_(email);
  if (op === 'read') return studyReadApi_(email, b);
  if (op === 'planSet') return studyPlanSet_(email, b);
  if (op === 'oral') return studyOralStart_(email, b);
  if (op === 'oralAnswer') return studyOralAnswer_(email, b);
  throw new Error('未知的動作：' + op);
}

function studyTodayApi_(email, b) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const topic = b.topic ? String(b.topic) : '';
  let set = D.set;
  if (topic) {   // 「去練這個主題」：不受每日題數限制，再多出 20 題舊題＋10 題新題
    const p0 = studyPlan_({ qs: [], st: D.st, set: D.set, today: today, log: D.log });
    set = Object.assign({}, D.set, { daily: p0.oldDone + 20, newMax: p0.newDone + 10 });
  }
  const plan = studyPlan_({ qs: D.qs, st: D.st, ch: D.ch, set: set, today: today, log: D.log, topic: topic });
  const day = D.days[today] || {};
  const items = plan.due.map(q => Object.assign(studyItem_(q, D.ch), { box: D.st[q.id].box }))
    .concat(plan.fresh.map(q => Object.assign(studyItem_(q, D.ch), { box: 0, isNew: 1 })));
  return {
    today: today, email: email,
    exam: { date: D.set.examDate, days: studyDiff_(today, D.set.examDate) },
    streak: studyStreak_(D.days, today),
    anki: !!day.anki, minutes: day.min || 0, note: day.note || '',
    done: day.n || 0, acc: day.acc || 0,
    dueTotal: plan.dueTotal, freshTotal: plan.freshTotal, items: items,
    bank: D.qs.filter(studyUsable_).length, topic: topic,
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
    const q = studyTab_(ss, '題目').rows.map(studyQ_).find(x => x.id === id);
    if (!q) throw new Error('找不到這題（可能已被刪除）');
    const correct = !!choice && choice === q.ans;
    ss.getSheetByName('作答').appendRow([studyNow_(), email, id, mode, choice, correct ? '對' : '錯', sec]);
    const st = studySaveState_(ss, email, id, correct, today);
    if (mode === '每日') studyDayRecount_(ss, email, today);
    return { correct: correct, ans: q.ans, box: st.box, next: st.next };
  });
}

function studySaveState_(ss, email, id, correct, today) {
  const T = studyTab_(ss, '狀態');
  const i = T.rows.findIndex(r => em_(r[0]) === email && String(r[1]) === id);
  const old = i >= 0 ? { box: +T.rows[i][2] || 0, n: +T.rows[i][4] || 0, ok: +T.rows[i][5] || 0 } : null;
  const s = studyNext_(old, correct, today);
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
    if (i < 0) throw new Error('找不到這題');
    T.sh.getRange(i + 2, 13, 1, 2).setValues([['待查', `${studyToday_()} ${email.split('@')[0]}：${why || '（沒寫原因）'}`]]);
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
  CacheService.getScriptCache().remove('study:ok:' + PropertiesService.getScriptProperties().getProperty('STUDY_SHEET_ID'));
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
    const tp = q ? studyTopic_(q, chMap) : '其他';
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
  L.push(w.mock ? `上次模考：${w.mock.score} 分（${w.mock.date.slice(5).replace('-', '/')}，${w.mock.n} 題）` : '還沒有模考紀錄');
  L.push(`👉 ${STUDY_URL}#prog`);
  return L.join('\n');
}

function studySummary_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const plan = studyPlan_({ qs: D.qs, st: D.st, ch: D.ch, set: D.set, today: today, log: D.log });
  const y = D.days[studyAddDays_(today, -1)] || {};
  return { days: studyDiff_(today, D.set.examDate), due: plan.due.length, fresh: plan.fresh.length, anki: !!(D.days[today] || {}).anki,
    yN: y.n || 0, yAcc: y.acc || 0, streak: studyStreak_(D.days, today) };
}

function studyWeek_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const from = studyAddDays_(today, -6);
  const qMap = {};
  studyTab_(ss, '題目').rows.map(studyQ_).forEach(q => { qMap[q.id] = q; });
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
  return { from: from, to: today, n: week.length, acc: studyAcc_(week), days: new Set(week.map(r => studyD_(r[0]))).size,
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
    if (!person) return '請先綁定自己：打「我是 王小明」。';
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
  const tk = PropertiesService.getScriptProperties().getProperty('LINE_TOKEN');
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

// 現在的階段與「應完成 vs 實際完成」；chs：章節陣列，seen：做過的題目 id 數，bank：題庫可用題數，mocks：階段內模考次數
function studyPhase_(today, o) {
  const P = STUDY_PHASES;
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
    const tp = c.topic || '其他';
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
  const pStart = STUDY_PHASES.find(p => today >= p.from && today <= p.to);
  return {
    today: today,
    exam: { date: o.set.examDate, days: studyDiff_(today, o.set.examDate) },
    total: A.length, acc7: studyAcc_(a7), n7: a7.length, acc30: studyAcc_(a30), n30: a30.length,
    streak: studyStreak_(o.days || {}, today), ankiDays: dayKeys.filter(d => o.days[d].anki).length,
    chapters: chapters,
    weak: studyTopicStats_(A, qMap, chMap, studyAddDays_(today, -29)).filter(x => x.n >= 3).slice(0, 5),
    weeks: weeks.map(x => ({ wk: x.wk, n: x.n, acc: x.n ? Math.round(x.ok / x.n * 100) : null })),
    mocks: mocks,
    phase: studyPhase_(today, { chs: o.ch || [], bank: (o.qs || []).filter(studyUsable_).length, seen: seen,
      mocks: pStart ? mocks.filter(m => m.date >= pStart.from).length : 0 })
  };
}

function studyProgressApi_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const chs = studyTab_(ss, '章節').rows.map(studyCh_);
  const all = studyTail_(ss, '作答', 20000);
  const mine = all.filter(r => em_(r[1]) === email);
  const mocks = studyTab_(ss, '模考').rows.filter(r => em_(r[1]) === email);
  try { studyFillChapters_(ss, D.qs, all, today); } catch (e) { console.log('章節統計失敗', e); }
  return studyProgress_({ qs: D.qs, ch: chs, answers: mine, days: D.days, mocks: mocks, set: D.set, today: today });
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

// 交卷計分（純函式）：items 依出題順序，answers {id: 'A'}；未作答算錯
function studyMockScore_(items, answers, chMap) {
  const T = {};
  let ok = 0;
  const rows = items.map(q => {
    const c = String((answers || {})[q.id] || '').trim().toUpperCase().slice(0, 1);
    const right = !!c && c === q.ans;
    if (right) ok++;
    const tp = studyTopic_(q, chMap);
    const x = T[tp] = T[tp] || { topic: tp, n: 0, ok: 0 };
    x.n++; if (right) x.ok++;
    return { id: q.id, choice: c, correct: right };
  });
  const topics = Object.keys(T).map(k => Object.assign(T[k], { score: Math.round(T[k].ok / T[k].n * 100) })).sort((a, b) => a.score - b.score);
  return { n: items.length, ok: ok, score: items.length ? Math.round(ok / items.length * 100) : 0, topics: topics, rows: rows };
}

function studyMockStart_(email, b) {
  const ss = studySS_();
  const today = studyToday_();
  const D = studyLoad_(ss, email, today);
  const n = [50, 100].indexOf(+b.n) >= 0 ? +b.n : (+b.n > 0 ? Math.min(200, Math.round(+b.n)) : D.set.mockN);
  const since = studyAddDays_(today, -6);
  const recent = studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email && studyD_(r[0]) >= since).map(r => String(r[2]));
  const topic = b.topic ? String(b.topic) : '';
  const items = studyMockPick_({ qs: D.qs, ch: D.ch, recent: recent, n: n, topic: topic, weights: D.set.weights });
  if (!items.length) throw new Error('題庫沒有可出的題目（近 7 天做過的不再出）');
  const mid = 'm' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  CacheService.getScriptCache().put('study:mock:' + mid, JSON.stringify({ e: email, ids: items.map(q => q.id), t: Date.now(), topic: topic }), 6 * 3600);
  return { mid: mid, n: items.length, want: n, sec: D.set.mockSec, limit: items.length * D.set.mockSec, topic: topic,
    items: items.map(q => { const it = studyItem_(q, D.ch); return { id: it.id, ch: it.ch, topic: it.topic, q: it.q, opts: it.opts }; }) };
}

function studyMockSubmit_(email, b) {
  const C = CacheService.getScriptCache();
  const raw = C.get('study:mock:' + String(b.mid || ''));
  if (!raw) throw new Error('找不到這次模考（超過 6 小時或已交卷）');
  const M = JSON.parse(raw);
  if (M.e !== email) throw new Error('找不到這次模考（超過 6 小時或已交卷）');
  const answers = b.answers && typeof b.answers === 'object' ? b.answers : {};
  const used = Math.max(0, Math.min(6 * 3600, Math.round(+b.sec || (Date.now() - M.t) / 1000)));
  return studyLock_(() => {
    const ss = studySS_();
    const today = studyToday_();
    const qMap = {}, chMap = {};
    studyTab_(ss, '題目').rows.map(studyQ_).forEach(q => { qMap[q.id] = q; });
    studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
    const items = M.ids.map(id => qMap[id]).filter(Boolean);
    const R = studyMockScore_(items, answers, chMap);
    const now = studyNow_();
    const per = Math.round(used / Math.max(1, items.length));
    const logRows = R.rows.map(r => [now, email, r.id, '模考', r.choice, r.correct ? '對' : '錯', per]);
    const A = ss.getSheetByName('作答');
    A.getRange(A.getLastRow() + 1, 1, logRows.length, logRows[0].length).setValues(logRows);
    const topicStr = JSON.stringify(R.topics.reduce((o, t) => { o[t.topic] = t.score; return o; }, {}));
    ss.getSheetByName('模考').appendRow([now, email, R.n, R.score, topicStr, used]);
    studySaveStates_(ss, email, R.rows, today);
    C.remove('study:mock:' + b.mid);
    return { score: R.score, n: R.n, ok: R.ok, used: used, topics: R.topics,
      review: items.map((q, i) => Object.assign(studyItem_(q, chMap), { choice: R.rows[i].choice, correct: R.rows[i].correct })) };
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
  return { follow: follow, score: Math.max(0, Math.min(10, Math.round(+j.score || 0))), hit: (j.hit || []).map(String),
    missed: (j.missed || []).map(p => ({ point: String(p.point || ''), refs: (p.refs || []).map(String), general: !!p.general || !(p.refs || []).length })).filter(p => p.point),
    comment: String(j.comment || '').slice(0, 500) };
}

// 總結：5 項分數、總分（滿分 50 → 百分）、漏掉的重點附出處、要回去讀的章
function studyOralSummary_(O) {
  const map = {};
  O.mat.forEach(x => { map[x.id] = x; });
  const scores = O.res.map(r => (r ? r.score : 0));
  const missed = [];
  const chs = {};
  O.res.forEach((r, i) => (r ? r.missed : []).forEach(p => {
    const src = p.refs.map(id => map[id]).filter(Boolean);
    src.forEach(x => { if (x.ch) chs[x.ch] = 1; });
    missed.push({ stage: STUDY_ORAL_STAGES[i], point: p.point, src: src.map(x => x.src).filter(Boolean), general: p.general || !src.length });
  }));
  return { scores: scores, total: scores.reduce((a, b) => a + b, 0), pct: Math.round(scores.reduce((a, b) => a + b, 0) / (scores.length * 10) * 100),
    missed: missed, chapters: Object.keys(chs).map(Number).sort((a, b) => a - b) };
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
    q: i < STUDY_ORAL_STAGES.length ? (O.follow || O.c.stages[i].q) : '', follow: !!O.follow, log: O.log };
}

function studyOralStart_(email, b) {
  const ss = studySS_();
  const today = studyToday_();
  const chMap = {};
  studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
  const qs = studyTab_(ss, '題目').rows.map(studyQ_).filter(studyUsable_);
  const facts = studyTab_(ss, '必背').rows.map(r => ({ ch: +r[0] || 0, item: String(r[1] || ''), content: String(r[2] || ''), pg: +r[3] || 0, src: String(r[4] || '') })).filter(f => f.item || f.content);
  const topicOf = x => (chMap[x.ch] && chMap[x.ch].topic) || String(x.topic || '').split(/[、,，]/)[0] || '其他';
  const avail = [];
  facts.concat(qs).forEach(x => { const t = topicOf(x); if (avail.indexOf(t) < 0) avail.push(t); });
  let weak = [];
  if (!b.topic) {
    const qMap = {};
    qs.forEach(q => { qMap[q.id] = q; });
    weak = studyTopicStats_(studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email), qMap, chMap, studyAddDays_(today, -29)).filter(x => x.n >= 3);
  }
  const topic = studyOralTopic_(b.topic ? String(b.topic) : '', avail, weak);
  if (!topic) throw new Error(b.topic ? '題庫裡還沒有「' + b.topic + '」的必背或考題，換個主題' : '題庫還沒有必背或考題，無法出口試題');
  const mat = studyOralMaterial_(facts.filter(f => topicOf(f) === topic), qs.filter(q => topicOf(q) === topic));
  const prompt = STUDY_ORAL_CASE_PROMPT.replace('{{topic}}', topic).replace('{{material}}', mat.map(x => `[${x.id}] ${x.text}（出處：${x.src || '—'}）`).join('\n'));
  const c = studyOralParse_(aiCall_([{ type: 'text', text: prompt }], { schema: STUDY_ORAL_CASE_SCHEMA, max: 8000, effort: 'medium' }), mat);
  const oid = 'o' + Date.now().toString(36) + Math.floor(Math.random() * 1e6).toString(36);
  const O = { e: email, topic: topic, c: c, mat: mat.map(x => ({ id: x.id, src: x.src, ch: x.ch })), stage: 0, follow: '', first: '', res: [], log: [], t: Date.now() };
  studyOralPut_(oid, O);
  return studyOralPublic_(O, oid);
}

function studyOralAnswer_(email, b) {
  const text = String(b.text || '').trim().slice(0, 3000);
  if (!text) throw new Error('請先回答');
  const bad = studyPrivacy_(text);
  if (bad.length) throw new Error('回答裡好像有' + bad.join('、') + '，為了隱私沒有送出。口試只用虛構病例，請拿掉後再送。');
  const oid = String(b.oid || '');
  const O = studyOralGet_(email, oid);
  const i = O.stage;
  if (i >= STUDY_ORAL_STAGES.length) throw new Error('這場口試已經結束');
  const st = O.c.stages[i];
  const canFollow = !O.follow;
  const answer = canFollow ? text : `第一次回答：${O.first}\n追問：${O.follow}\n追問後的回答：${text}`;
  const prompt = STUDY_ORAL_EVAL_PROMPT.replace('{{case}}', `${O.c.cc}；${O.c.basics}`).replace('{{stage}}', st.stage).replace('{{question}}', st.q)
    .replace('{{points}}', st.points.map(p => `- ${p.point}（refs: ${p.refs.join(',') || '無'}${p.general ? '，一般原則' : ''}）`).join('\n'))
    .replace('{{answer}}', answer).replace('{{followup_rule}}', canFollow ? STUDY_ORAL_FOLLOWUP_YES : STUDY_ORAL_FOLLOWUP_NO);
  const ev = studyOralEvalParse_(aiCall_([{ type: 'text', text: prompt }], { schema: STUDY_ORAL_EVAL_SCHEMA, max: 4000 }), canFollow);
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
  if (O.stage >= STUDY_ORAL_STAGES.length) {
    const S = studyOralSummary_(O);
    const ss = studySS_();
    ss.getSheetByName('口試').appendRow([studyNow_(), email, O.topic, `${O.c.title}｜${O.c.cc}`.slice(0, 500),
      JSON.stringify(O.log).slice(0, 45000), S.scores.join('/'), `${S.total}/50；` + O.res.map((r, k) => STUDY_ORAL_STAGES[k] + '：' + (r ? r.comment : '')).join('｜').slice(0, 2000)]);
    CacheService.getScriptCache().remove(STUDY_ORAL_KEY + oid);
    const chMap = {};
    studyTab_(ss, '章節').rows.map(studyCh_).forEach(c => { if (c.ch) chMap[c.ch] = c; });
    out.summary = Object.assign(S, { chapters: S.chapters.map(ch => ({ ch: ch, name: (chMap[ch] || {}).name || '', link: (chMap[ch] || {}).link || '' })),
      comments: O.res.map(r => (r ? r.comment : '')), general: STUDY_ORAL_GENERAL });
  } else studyOralPut_(oid, O);
  return out;
}

// ---------- 讀書計畫（站內，不用推播） ----------

// 本週的計畫（純函式）。o = { chs, today, goalCh, goalQ（0＝自動）, set, qDone（本週作答題數） }
// 讀書階段 1、2 排章節（高、中、低優先依序）；階段 3、4 沒有章節要讀，只有題數目標
function studyPlanBuild_(o) {
  const today = o.today;
  const wk = studyWeekStart_(today);
  const P = STUDY_PHASES;
  let pi = P.findIndex(p => today >= p.from && today <= p.to);
  if (pi < 0) pi = today < P[0].from ? 0 : P.length - 1;
  const ph = P[pi];
  const reading = ph.goal === 'read1' || ph.goal === 'read';
  const rank = { '高': 0, '中': 1, '低': 2 };
  const pool = (o.chs || []).filter(c => c.ch && (ph.goal === 'read' || c.pri === '高' || c.pri === '中'));
  const queue = pool.filter(c => !c.read).sort((a, b) => (rank[a.pri] != null ? rank[a.pri] : 2) - (rank[b.pri] != null ? rank[b.pri] : 2) || a.ch - b.ch);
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
  const chs = studyTab_(ss, '章節').rows.map(studyCh_);
  const qDone = studyTail_(ss, '作答', 5000).filter(r => em_(r[1]) === email && studyD_(r[0]) >= wk).length;
  const g = studyTab_(ss, '計畫').rows.find(r => em_(r[0]) === email) || [];
  return studyPlanBuild_({ chs: chs, today: today, goalCh: +g[1] || 0, goalQ: +g[2] || 0, set: D ? D.set : studySettings_([]), qDone: qDone });
}

function studyPlanApi_(email) {
  const ss = studySS_();
  const today = studyToday_();
  const set = studySettings_(studyTab_(ss, '設定').rows[0]);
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
    T.sh.getRange(i + 2, 5, 1, 1).setValues([[done]]);
    T.sh.getRange(i + 2, 10, 1, 1).setValues([[done ? studyToday_() : '']]);
    const today = studyToday_();
    const set = studySettings_(studyTab_(ss, '設定').rows[0]);
    return studyPlanLoad_(ss, email, today, { set: set });
  });
}

// 調整每週目標（0＝自動）
function studyPlanSet_(email, b) {
  const num = v => Math.max(0, Math.min(500, Math.round(+v || 0)));
  const row = [email, num(b.chapters), num(b.questions)];
  return studyLock_(() => {
    const ss = studySS_();
    const T = studyTab_(ss, '計畫');
    const i = T.rows.findIndex(r => em_(r[0]) === email);
    if (i >= 0) T.sh.getRange(i + 2, 1, 1, 3).setValues([row]); else T.sh.appendRow(row);
    const set = studySettings_(studyTab_(ss, '設定').rows[0]);
    return studyPlanLoad_(ss, email, studyToday_(), { set: set });
  });
}
