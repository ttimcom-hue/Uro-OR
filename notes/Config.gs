// ================= 錄音筆記：使用者設定 =================
// ⚠️ 金鑰與資料夾／資料庫 ID 不要寫在這裡（這個 repo 是公開的）。
// 到 Apps Script「專案設定（齒輪）→ 指令碼屬性」新增：
//   必填：GEMINI_API_KEY、INPUT_FOLDER_ID、PROCESSED_FOLDER_ID，以及至少一個 Notion 目標（見下方 NOTION_TARGETS）
//   Notion 目標：NOTION_TOKEN＋NOTION_DATABASE_ID（我的 workspace）、NOTION_DEPT_TOKEN＋NOTION_DEPT_DATABASE_ID（科內 workspace）
//   選填：FAILED_FOLDER_ID（處理失敗的檔案搬到這裡）、FORM_ID（Google 表單上傳）、NOTIFY_EMAIL（異常通知收件人，預設自己）
//   教科書／論文／指引 PDF（選填）：BOOK_FOLDER_ID（這個資料夾的 PDF 都走 PDF 筆記，AI 判斷類型）、BOOK_IMAGE_FOLDER_ID（事先拆好的圖，每章一個資料夾）
//     寫到哪裡（前綴 NOTION／NOTION_DEPT，類型 TEXTBOOK／PAPER／GUIDELINE）：前綴_PDF_PAGE_ID 或 前綴_類型_PAGE_ID（上層頁面，自動找書／學會分頁與章節分頁）
//     或 前綴_類型_DATABASE_ID（資料庫）；通用 前綴_BOOK_DATABASE_ID；都沒設就寫進課程筆記資料庫、不填日期
//   專科讀書題庫（選填）：STUDY_SHEET_ID（Google 試算表 ID；⑦ 考點卡的選擇題、填空卡寫入「題目」分頁，必背表寫入「必背」分頁）

const CONFIG = {
  // 1. 模型（依序嘗試；遇到每日額度用完、limit: 0 會自動記住並跳過，到重置時間再用）
  //    QUALITY：逐字稿、場次拆解、當日統整（次數少、最影響準確度）
  //    BULK：細節萃取、查核、核心重點（次數多，用高配額模型）
  MODELS_QUALITY: ['gemini-3-flash-preview', 'gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-2.5-flash'],
  MODELS_BULK: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'],
  AUTO_DISCOVER_MODELS: true,      // 另外從 models.list 補上其他 flash 模型（排除 pro／live／image 等免費版不能用的）
  MAX_OUTPUT_TOKENS: 32768,

  // 2. 準確度
  VERIFY: true,                    // 每個 Task 寫入前，再用一次 AI 比對數字、劑量、試驗名稱（多一次呼叫，用 BULK 模型）
  USE_SLIDES_IN_NOTES: true,       // 有同名投影片 PDF 時，細節萃取也附上投影片（補足講者口述的數據與表格）
  VIDEO_SCREEN: true,              // 影片（mp4／mov／webm）：逐字稿照舊聽聲音，另外看畫面把投影片抄下來一起整理（看不了就只用聲音）
  VIDEO_SCREEN_SECONDS_PER_FRAME: 5,   // 每幾秒看一格畫面
  VIDEO_SCREEN_WINDOW_MIN: 20,     // 一次看幾分鐘的畫面（一次太長會超過免費版每分鐘上限）
  SEGMENT_CHARS: 700,              // 逐字稿每段字數（Task 範圍以段為單位）
  TASK_MAX_CHARS: 9000,            // 每個 Task 最多字數（約 20～25 分鐘中文講課）；超過自動拆 Part
  GLOSSARY: [
    'PSA', 'PSA density', 'free/total PSA', 'PHI', '4Kscore', 'mpMRI', 'bpMRI', 'PI-RADS', 'PSMA PET', 'Gleason score', 'ISUP grade group',
    'active surveillance', 'RARP', 'RALP', 'radical prostatectomy', 'ADT', 'abiraterone', 'enzalutamide', 'apalutamide', 'darolutamide', 'docetaxel', 'Lu-177 PSMA',
    'mHSPC', 'nmCRPC', 'mCRPC', 'BCR', 'NMIBC', 'MIBC', 'TURBT', 'en bloc resection', 'BCG', 'cystectomy', 'RARC', 'ileal conduit', 'neobladder',
    'UTUC', 'RNU', 'RCC', 'partial nephrectomy', 'RAPN', 'trifecta', 'pembrolizumab', 'nivolumab', 'enfortumab vedotin',
    'PCNL', 'mini-PCNL', 'RIRS', 'fURS', 'URSL', 'ESWL', 'holmium laser', 'thulium fiber laser', 'stone-free rate',
    'BPH', 'LUTS', 'IPSS', 'TURP', 'HoLEP', 'ThuLEP', 'PVP', 'Rezum', 'UroLift', 'tamsulosin', 'silodosin', 'dutasteride', 'mirabegron', 'vibegron',
    'OAB', 'IC/BPS', 'SUI', 'mid-urethral sling', 'urodynamics', 'botulinum toxin',
    'ED', 'PDE5 inhibitor', 'tadalafil', 'penile prosthesis', 'Peyronie\'s disease', 'varicocele', 'TESE', 'micro-TESE',
    'VUR', 'hypospadias', 'cryptorchidism', 'UPJO', 'pyeloplasty', 'kidney transplantation', 'UTI', 'Fournier\'s gangrene'
  ],

  // 3. Notion 目標：同一份筆記同時寫進這些 workspace（指令碼屬性有填 前綴_TOKEN 與 前綴_DATABASE_ID 的才會啟用）
  //    第一個啟用的是「主要目標」：場次合併判斷以它為準；它寫入失敗會重試，其他目標失敗只寄信通知、不影響主要目標
  //    兩個目標都用 integration 的 secret（API token）。要改用 OAuth 授權時才在目標加上 oauth: true（見 notes/開發說明.md 方案 A2）
  NOTION_TARGETS: [
    { key: 'main', prefix: 'NOTION', label: '我的 workspace' },
    { key: 'dept', prefix: 'NOTION_DEPT', label: '科內 workspace' }
  ],

  // 4. Notion 資料庫欄位（每個目標各自讀資料庫結構自動對齊；名稱不同時改這裡）（會先讀資料庫結構自動對齊；名稱不同時改這裡）
  NOTION_TITLE_PROP: 'Name',
  NOTION_DATE_PROP: '上課日期',
  NOTION_SPEAKER_PROP: 'Speaker',
  NOTION_TAGS_PROP: '分類',
  NOTION_SOURCE_PROP: '',          // 選填：URL 類型欄位（例如「原始檔」），放 Drive 原檔連結；頁面內容不放原檔 Callout
  AUTO_RECONCILE_SAME_DAY: true,   // 同日檔案都處理完後，自動拆場／講者介紹／Q&A 歸位

  // 依課程類型分到 Notion 的子頁面（指令碼屬性，每個目標各自設定；沒設的類型照常寫進課程筆記資料庫）
  //   前綴_ROUTE_VS／_ROUTE_JOURNAL／_ROUTE_BOOK／_ROUTE_SEVEN＝資料庫 ID（建一筆）或頁面 ID（在底下建子頁面）
  //   例：NOTION_DEPT_ROUTE_VS＝科內「VS lecture」資料庫。課程類型＝上傳時選的 > 標題／檔名關鍵字 > AI 判斷
  //   選單欄位（例如 VS lecture 的「VS」「類別」）只填既有選項；分類用 TAG_ALIASES 對應
  // 預設的子頁面位置（指令碼屬性有設就以指令碼屬性為準；指令碼屬性填 off 可以關掉某一項）
  NOTION_ROUTES: {
    dept: {
      vs: '215297bd59bd8034bc3ef8687dd6112c',        // 科內「VS lecture」資料庫（主題、Date、VS、類別）
      journal: '2c0297bd59bd80148a3fe4366237cdcf',   // 科內「Journal reading」頁的「Journal」資料庫
      book: '215297bd59bd80dc97e5fa8130e5b5bf',      // 科內「Book reading」頁「其他報告檔案」資料庫
      seven: '208297bd59bd80b499e1e635e06cea08'      // 科內「七院聯合討論會」頁面（底下建子頁面）
    }
  },
  // 只有投影片的課程（醫學會、研討會）放哪一頁：底下依會議名稱分頁（例如「UroNext」，沒有就自動建），筆記建在會議分頁裡
  //   指令碼屬性 前綴_SLIDES_PAGE_ID 有設就以它為準（填 off＝關掉，改寫資料庫）；Tim 2026-12-27 指定科內這一頁
  SLIDES_PAGE_DEFAULT: { dept: '33c297bd59bd8035af1de7aaa0e4589d' },
  // 自動偵測筆記分類：在 Notion 這一頁（標題底下）新增頁面或資料庫，就自動變成一類（每小時重新掃描；科務入口「📂 筆記分類」可以改、可以關掉某一類）
  //   page＝上層頁面 ID；heading＝只看這個標題底下（空白＝整頁）；skip＝不要變成分類的頁面名稱
  NOTION_ROUTE_SCAN: {
    dept: { page: 'a40ece61b33441b8950284c54ab01f55', heading: '教學相關事務', skip: ['泌尿醫學知識庫'] }   // 科內首頁「教學相關事務」
  },
  TAG_ALIASES: {
    '排尿障礙與婦女泌尿': ['功能泌尿', '功能性泌尿學', '排尿障礙'],
    '小兒泌尿': ['小兒'],
    '微創與達文西手術': ['微創', '手術', '達文西'],
    '腎臟移植': ['移植']
  },

  // 5. 泌尿科分類（AI 只會從這裡挑）
  UROLOGY_CATEGORIES: ['腫瘤', '結石', '男性學', '排尿障礙與婦女泌尿', '微創與達文西手術', '感染', '小兒泌尿', '腎臟移植', '其他'],

  // 6. Google 表單上傳（題目名稱要和表單一致；見 notes/開發說明.md）
  FORM_FIELDS: {
    title: '課程名稱',
    speaker: '講者',
    date: '上課日期',
    tags: '分類',
    audio: '錄音檔',
    slides: '投影片（選填）',
    pdf: 'PDF 檔',                 // PDF 轉筆記表單（PDF_FORM_ID）：教科書章節、論文、指引
    pdfKind: '文件類型',           // 選項：自動判斷／教科書／論文／指引／投影片
    meeting: '會議名稱',          // 選填：醫學會、研討會的名稱（例如 UroNext）；不同天上傳的投影片靠它歸在同一場
    ltype: '課程類型'              // 選填，選項：VS lecture／Journal reading／Book reading／七院聯合討論會／其他課程或演講（決定分到 Notion 哪個子頁面）
  },

  // 7. 檔案與執行
  MAX_FILE_MB: 500,                // Gemini File API 上限 2 GB；錄音超過約 90 分鐘建議分檔
  TRASH_DONE_DAYS: 30,             // 「已處理」裡讀完超過幾天的原檔（錄音、投影片、PDF）移到雲端硬碟垃圾桶（30 天內可救回）；0＝不清
  MAX_FILE_FAILS: 3,               // 同一個檔案失敗幾次就移到「失敗」，不再卡住後面的檔案
  MAX_SYSTEM_FAILS: 3,
  SLIDES_ATTACH_ORIGINAL: true,    // 投影片筆記最後附上原始簡報檔（Notion 免費版單檔 ≤ 5 MB，太大會改寫一行說明）             // 非檔案問題（Notion 權限、網路）連續幾次就暫停並寄信

  // 8. 教科書／論文／指引 PDF → Notion 筆記（Book.gs；BOOK_FOLDER_ID 資料夾的 PDF，或檔名開頭 [書]／[paper]／[指引] 等的 PDF）
  BOOK_TASK_WORDS: 2000,           // 結構導覽：每個 Task 涵蓋的原文上限（字／英文單字）
  BOOK_LANGUAGE: '以繁體中文為主：句子、說明、條列與表格內容一律用中文寫，不要整句英文；專有名詞第一次出現寫成「中文 (English)」（例如「惡性 (Malignant)」「血管平滑肌脂肪瘤 (Angiomyolipoma, AML)」），之後用中文或常用英文縮寫（RCC、CT、eGFR）；藥名、基因、試驗名稱、分期分級系統保留英文原文，藥名不要音譯（寫 desmopressin、silodosin，不要寫成中文譯音）；雷射照元素寫：Holmium＝鈥雷射（HoLEP）、Thulium＝銩雷射（ThuLEP）；只用繁體中文和英文，不要出現簡體字或其他語言',
  BOOK_SCAN_BOOKS: 15,             // 書名對應的那本書裡找不到章節時，最多再到幾本書（上層頁面底下的分頁）用章號＋章名找
  BOOK_ENGINE: 'gemini',           // 'hai'＝逐段的細節萃取交給院內 AI（院內電腦點書籤「🤖 院內 AI」→「📚 筆記」），Gemini 只做結構導覽、核心重點、考點卡；控制台「🏥 院內 AI 模式」切換（存在指令碼屬性 BOOK_ENGINE，優先於這裡）
  BOOK_HAI_FALLBACK_HOURS: 72,     // 院內 AI 模式：超過幾小時沒有送回新的段落，剩下的改用 Gemini（0＝一直等）
  BOOK_HAI_MAX_CHARS: 20000,       // 院內 AI 模式：一次送給院內 AI 的原文最多幾個字，超過書籤自動分成幾次問
  BOOK_CHECK: true,                // 每個 Task 寫入前補漏檢查：數據比對、補上漏抓的原文粗體字、補做原文表格（多一次呼叫）
  BOOK_HIGHLIGHT_KEYPOINTS: true,  // 核心重點整段加螢光筆（原文粗體一律加螢光筆）
  BOOK_QUIZ: true,                 // ⑦ 考點卡：核心重點之後加「🧠 考點卡」（必背表、單選題、填空卡；答案收在 toggle），填空卡另存 Anki CSV
  BOOK_QUIZ_MCQ: 10,               // 每章單選題題數
  BOOK_QUIZ_CLOZE: 20,             // 每章填空卡張數
  BOOK_QUIZ_KINDS: ['textbook', 'guideline', 'paper'],   // 哪些文件類型做考點卡（textbook／paper／guideline／slides）
  BOOK_QUIZ_TO_NOTION: false,      // false：考點卡寫進題庫試算表（STUDY_SHEET_ID）後，Notion 只放一行連到專科讀書網站；沒設題庫才照舊寫在 Notion。true：照舊整份寫進 Notion
  STUDY_SITE_URL: 'https://ttimcom-hue.github.io/Uro-OR/study.html',   // 專科讀書網站（Notion 那一行的連結）
  BOOK_QUIZ_COUNTS: { paper: { mcq: 3, cloze: 5 } },   // 個別類型的題數（沒列的用上面兩個）：論文只出 3 題自測＋5 張填空卡
  BOOK_PAGE_TAGS: false,           // true：每個 h2 後面加「（p.起頁–迄頁）」、圖片圖說寫頁碼、考點卡題目附（p.X）與頁碼欄；false＝筆記裡都不寫頁碼
  BOOK_CITE_NUMBERS: false,        // 劑量、切點、分期條件、HR／CI／p 值後面標 [p.X] 或 [Table X]；看不清楚的數值標「⚠️ 需核對原檔 [p.X]」不猜
  BOOK_SUMMARY_TABLES: true,       // 除了原文表格，AI 自己把可並排比較的內容（鑑別、治療選項、分級、器械）整理成「整理表」，放在小節最後；內容只來自原文
  BOOK_TOC: true,                  // 筆記最上面放 Notion 目錄（點標題直接跳過去）
  BOOK_WARN_CALLOUT: true,         // 絕對禁忌症、急症處理順序、臨床紅旗做成紅底 ⚠️ 警示框（Notion Callout）
  BOOK_DETAIL_CHAPTERS: [],        // 空陣列＝全部章節照舊；有列章號（例如 [12, 130]）時，不在清單的章節跳過 ③④，只做 ⑥⑦
  BOOK_MAX_MB: 50,                 // Gemini 讀 PDF 的上限是 50 MB
  BOOK_MAX_PAGES: 120,             // 每個 Task 都要附整份 PDF：太多頁會很快用完額度，請先拆成單章
  BOOK_EXISTING_PAGE: 'auto',      // 對應的章節分頁已經有內容時：
                                   // 'auto' 自動判斷：有圖片或螢光筆（≥ BOOK_FINISHED_MIN_HIGHLIGHTS 段）＝人工整理過 → 只補考點卡；
                                   //        其他（NotebookLM 草稿）→ 補強：原文粗體加螢光筆、貼圖、h2 頁碼、補充漏抓的粗體與表格、列出可能不一致處，
                                   //        沒有核心重點就補，最後考點卡。只加不刪，不改原本的字
                                   // 'skip' 整份略過；'append' 新筆記接在後面；'quiz' 一律只補考點卡
  BOOK_FINISHED_MIN_HIGHLIGHTS: 3, // 'auto'：螢光筆（任何底色）幾段以上算人工整理過
  BOOK_ENHANCE_FIX_MARKDOWN: true, // 'auto' 補強時，把 NotebookLM 複製過來沒變粗體的 **字** 改成真的粗體
  BOOK_REDO_SIMPLIFIED: true,      // 'auto' 草稿：舊筆記的 Key Points 或原文粗體涵蓋率低於 BOOK_REDO_MIN_COVERAGE＝過度簡略 →
                                   //   舊內容備份到章節頁裡的「📦【備份】」子頁，整章重做完整筆記（false＝一律只補強）
  BOOK_REDO_MIN_COVERAGE: 0.6,     // 涵蓋率門檻（0.6＝原文 Key Points 與粗體都要有六成以上寫在舊筆記裡，才只補強）
  BOOK_QUIZ_BATCH: 5,              // 'quiz'／'auto' 模式每天最多補做幾份舊章節（避免 Gemini 額度用完；做滿了 PDF 留到明天）
  BOOK_CHAPTER_TITLE: 'Ch {{N}} : {{TITLE}}',   // 新建章節分頁的標題格式（和 Campbell Urology 現有分頁一致）
  BOOK_IMAGES: true,               // 自動貼圖：Campbell 用 BOOK_IMAGE_FOLDER_ID 裡事先拆好的圖（p8_img0.jpeg）；其他檔案一律從原檔拆圖（JPEG、PNG）
  BOOK_IMAGE_BOOKS: ['Campbell'],  // 只有這些教科書可以用圖片資料夾（檔名或書名有這個字，或檔名只有章號如 Chapter (12).pdf）
  BOOK_IMAGE_MAX_EDGE: 1200,       // 原檔裡的 PNG 類圖片轉檔時，長邊最多幾個像素（太大 Apps Script 會太慢）
  BOOK_IMAGE_PAGE_BASE: 1,         // 事先拆好的圖檔名 p 後面的數字：1＝第一頁是 p1；0＝第一頁是 p0
  BOOK_IMAGE_MAX_UPLOAD_MB: 5,     // 單張圖上限（Notion 免費版 5 MB，付費版可改 20）
  BOOK_IMAGE_MIN_PX: 150,          // 寬或高小於這個像素的圖（圖示、裝飾）不貼
  BOOK_IMAGE_MAX_MB: 30            // PDF 超過這個大小就不拆圖（Apps Script 記憶體有限）
};
