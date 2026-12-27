// ================= 錄音筆記：Prompt 與 JSON 格式 =================
// 流程：① 逐字稿（只有這一步聽錄音）→ ② 場次與 Task 拆解 → ③ 每個 Task 細節萃取 → ④ 數據查核 → ⑤ 核心重點 →（同日檔案都做完）⑥ 當日統整
// 教科書／論文／指引 PDF（Book.gs）：⑦ 考點卡在核心重點之後（BOOK_QUIZ）；① 結構導覽（Task Blocks）→ ② 每個 Task 細節萃取 → ③ 補漏檢查（數據、粗體、表格）→ ④ 核心重點 (Key Points)
// {{變數}} 由 Notes.gs／Book.gs 代入。

const PRIVACY_RULE = '病人隱私：內容提到病人姓名、病歷號、床號、身分證號、電話、生日、住址時，一律改寫成【病人】【病歷號】等，不要寫出原本的資料；個案只保留臨床上有意義的資訊（年齡層、性別、診斷、處置、結果）。';

const FAITHFUL_RULE = '忠實原文：只整理逐字稿裡講者真的講到的內容，不要用你自己的知識補充、推論或更新；逐字稿標【聽不清】或「〔?〕」的地方，如果無法從上下文確定，就在筆記裡保留「〔?〕」，不要猜。數字、劑量、單位、百分比、年份、分期分級、試驗名稱必須和逐字稿一字不差。';

const BOOK_ROLE = '你現在是一位專業的學術筆記整理專家，擅長將複雜的教科書內容轉化為結構清晰、易於理解的筆記，並確保內容完整、不遺漏細節。';

// 文件類型（教科書／論文／指引）各自的結構與重點規則，代入 BOOK_DETAIL 的 {{STRUCTURE}}、{{KIND_RULES}} 與 BOOK_KEYPOINTS 的 {{KP_RULES}}
const BOOK_KIND_RULES = {
  textbook: {
    name: '教科書章節',
    structure: '請直接從 PDF 的章節大標題開始，並將其設定為 h1，寫成「原文英文標題 (中文)」（例如「RENAL CYSTS (腎囊腫)」）。章節內的次級小標（Section）設定為 h2，內文中的細項子標題設定為 h3，h2／h3 寫成「中文 (English)」（例如「影像學評估 (Evaluation)」）。',
    rules: '條列細節：包含所有定義、分類、理論依據與變數。解剖構造與生理／病生理機轉要寫完整（位置、相鄰關係、血管神經、機轉的因果順序）。原文有鑑別診斷時整理成 table（欄位例如：疾病｜特徵｜檢查｜鑑別重點）。手術或處置的適應症、禁忌症、步驟與併發症處置要分開寫清楚；併發症處置、處理流程依順序用 ol 寫成步驟。這些都只在原文有寫時才整理，原文沒有的不要補。',
    kp: '請先掃描全文，將 PDF 內標註為「Key Points」或「Summary」框格中的所有內容提取出來，不得遺漏任何一項，翻譯成中文、整理成簡短易讀的條列重點。',
    kpNone: '原文沒有 Key Points／Summary 框格，以下依各節重點整理。'
  },
  paper: {
    name: '期刊論文',
    structure: '依論文原本的大段落設定 h1（例如 Background／Introduction、Methods、Results、Discussion、Conclusion，照原文標題），段落內的小節設定為 h2，細項設定為 h3。',
    rules: '研究設計：研究類型（RCT、前瞻／回溯世代、病例對照、統合分析…）、族群與收案條件、介入與對照、主要與次要終點、追蹤時間、統計方法都要寫。原創研究（RCT、世代研究、病例對照）在 Methods 的第一個區塊放 h2「PICO 摘要」與 table（欄位：項目｜內容；列：研究類型、族群 (P)、介入 (I)、對照 (C)、主要終點 (O)、次要終點、追蹤時間、樣本數）；綜論 (review) 不用。結果：所有數據（人數、事件數、HR／OR／RR、95% CI、p 值、NNT）一律保留；主要與次要終點用 table 整理（欄位：終點｜介入組｜對照組｜效果值 (95% CI)｜p 值）；原文有次族群 (subgroup) 分析時，把有意義或作者特別提到的次族群結果整理成 table；原文有不良事件 (AE) 資料時，Grade ≥3 不良事件整理成 table（欄位：不良事件｜介入組｜對照組）。討論：作者的解讀、與其他研究的比較、研究限制（限制獨立一個 h2「研究限制」）。',
    kp: '請整理這篇論文的重點：研究問題、研究設計與族群、主要結果（附關鍵數據：效果值、95% CI、p 值）、作者結論、研究限制。最後一點用「**是否改變臨床決策**：」開頭，只根據作者自己的說法（作者認為應改變／支持現行做法／需要更多研究，以及適用的族群）；作者沒有明確表示就寫「原文未明確說明」，不要自己判斷。若原文有「Key Points」「Take-home message」「Highlights」「Patient summary」等框格，先完整提取框格內容，不得遺漏任何一項。',
    kpNone: ''
  },
  guideline: {
    name: '臨床指引',
    structure: '依指引原本的大章節設定 h1，章節內的小節設定為 h2，細項設定為 h3。',
    rules: '建議條文：每一條建議（Recommendation／Statement）都要寫，文字忠實原文，並附上建議強度（Strong／Weak、Grade A／B／C…）與證據等級（Level of evidence），同一節的建議用 table 整理（欄位：建議｜強度｜證據等級）。支持建議的關鍵證據與數據也要保留。原文有標示本版新增或修改的內容（New、Changed、Updated、「與前版差異」「What is new」等標記或段落）時，該條建議在 table 的建議欄開頭加「🆕」；原文沒有標示的不要自己判斷哪些是新的。',
    kp: '請先掃描全文，將 PDF 內「Summary of recommendations」「Key recommendations」「Key Points」「Summary」等框格或總表的所有內容提取出來，不得遺漏任何一項；建議條文附上強度與證據等級，以條列或 table 呈現。原文有「What is new」「Summary of changes」或標示本版新增／修改的建議時，最後加 h3「🆕 與前版差異／本版更新重點」並完整列出；原文沒有標示就不要寫這一段。',
    kpNone: '原文沒有建議總表或 Key Points 框格，以下依各章節的主要建議整理。'
  },
  slides: {
    name: '課程／演講投影片',
    structure: 'PDF 的每一頁是一張投影片。h1 由程式放，不要輸出 h1，直接從 h2 開始。h2 是「臨床主題」不是投影片標題：講同一件事的連續幾張投影片一定要合併成一個 h2（例如五張講同一種藥的不同研究 → 一個 h2，各研究用 h3 或一張 table），一個 Task 通常 2～5 個 h2；h2 用 20 字以內的主題名稱，不要用整句結論當標題，不要逐張寫「第 N 張投影片」。同一個 h2 內容多時用 h3 分組。',
    rules: '投影片文字多半只是關鍵字：把每張投影片的重點完整寫成筆記（條列，不要延伸成投影片沒寫的說明），保留定義、分類、適應症、步驟、劑量與數據；圖表、表格、影像要寫出它呈現的數據與結論；講者備忘稿（如果 PDF 裡有）也要整理。只根據投影片內容，不要補充投影片沒有的知識；投影片上看不清楚或只有圖、無法判讀的地方，用 fig 區塊描述圖上看得到的內容即可。封面、議程、致謝、參考文獻頁不用整理；「Summary」「Take-home message」這類總結頁也不用整理（程式會另外完整提取到最後的核心重點，這裡再寫就重複了）。',
    kp: '請先找投影片裡的「Summary」「Conclusion」「Take-home message」「Key Points」等總結頁，完整提取所有內容，不得遺漏；再補上整份投影片最重要的核心觀念與臨床結論。',
    kpNone: '投影片沒有總結頁，以下依各段落重點整理。'
  }
};

// 可讀性（接在 BOOK_DETAIL 第 4 條後面）：照使用者人工整理過的 Ch 136／137 格式——條列為主、粗體小標籤開頭、一行一個細節
const BOOK_READABLE_RULE = '易讀格式（照人工整理過的筆記樣式）：以條列為主，每個 h2／h3 底下最多一句導言（p），其餘一律用 ul。第一層 ul 開頭用「**小標籤**：」概括這一點（例如「**盛行率**：」「**適應症**：」「**禁忌症**：」「**併發症**：」），後面只寫一件事；同一點有多個細節（數據、分類、例外、各組數值）時拆到第二層（lv: 1），一行一個細節。每個條列一兩句、約 80 字以內；禁止三句以上的長段落，原文的長段落要拆成多個條列（數據、名詞、條件都要保留，不是刪減）。步驟、處置順序、手術流程用 ol；機轉或因果用「A → B → C」寫在同一行。兩種以上東西的比較（類型、材質、優缺點、適應症差異）做成 table，table 前一行用 p 寫「**表格：標題**」。歷史沿革也用條列（年份＋人物＋貢獻）。括號裡的文獻出處（例如 (Feneley et al., 2015)）與網址不要寫；試驗名稱與指引名稱照寫。';

// 層次與篇幅（接在 BOOK_READABLE_RULE 後面）：內容一樣完整，但先看得到架構。使用者 2026-12-23 反映「內容完整，但有時太多、架構不清楚」
const BOOK_LAYOUT_RULE = '層次清楚（內容要完整，但讀者要能先看架構、再看細節）：(1) 每個 h2 底下第一個區塊用 p 寫「**重點**：」加一句話（40 字以內），直接講這一節的結論，不要寫「以下為…」「本節探討…」這種沒有資訊的導言；原文沒有明確結論就不寫這一句。(2) 同一個 h2 或 h3 底下第一層條列最多 7 點；超過就依性質分組（例如定義、診斷、治療、併發症），用 h3 或把相關的併成一點、細節放第二層（lv: 1），不可以刪掉內容。(3) 重要的放前面：先結論與處置，再數據與研究細節；研究的作者、年份、人數、追蹤時間集中成一個第二層條列，不要散在各點。(4) 同一件事只寫一次：已經放進 table 的數據不要再用條列重寫一遍；前面 Task 寫過的內容不要重複。{{SEEN_HEADS}}';

// 原文粗體畫重點（代入 BOOK_DETAIL 第 5 條）。投影片幾乎每行都是粗體，照畫會整頁都是黃色，所以另外規定
const BOOK_BOLD_RULE = '原文粗體畫重點：PDF 原文以粗體印刷的詞句（常常是一整句重點），在筆記中把「對應的那一整句」（同一句話或同一個條列項目，到句號、分號或項目結尾）用 ==…== 包起來，整句加螢光筆，就像人工對照原文畫重點；句子裡的關鍵詞再用 **粗體**。例如：==在放射影像學上，腫塊主要分類為**單純囊性 (Simple cystic)**、**複雜囊性 (Complex cystic)** 與**實體 (Solid)**。== 原文不是粗體的內容不要加 ==。';
const BOOK_SLIDE_BOLD_RULE = '畫重點：投影片的標題和關鍵字常常整頁都是粗體，不要照著畫。每個 h2 只挑 1～2 句講者最強調、會影響臨床決策的話用 ==…== 加螢光筆，其他重要的詞用 **粗體** 就好；表格裡不要加 ==。';

// 數值出處（BOOK_CITE_NUMBERS 開啟時代入 BOOK_DETAIL 的 {{EXTRA_RULES}}）
const BOOK_CITE_RULE = '數值出處：藥物劑量、檢驗切點、TNM 分期與風險分組條件、HR／OR／RR、95% CI、p 值這類數值，在那一句或那一格後面標出處：[p.X]（X＝PDF 頁碼，第一頁＝1），數值來自原文表格時寫 [Table 編號]（例如 [Table 15.2]）。看不清楚、跨頁斷行接不起來、或圖表上無法確定的數值，禁止猜測，照看得到的寫並在後面標「⚠️ 需核對原檔 [p.X]」。';

// AI 自己整理的比較表（BOOK_SUMMARY_TABLES 開啟時代入 BOOK_DETAIL 的 {{EXTRA_RULES}}）：照 Ch 136 每節最後的「結構化表格」
const BOOK_SUMMARY_TABLE_RULE = '自行整理的比較表：除了原文本來的表格，請主動分析這個 Task 的內容，把散在不同段落、可以並排比較的東西整理成表格——例如兩種以上疾病或腫瘤的鑑別（病因、影像、病理、染色、預後）、各種治療或處置選項（適應症、優缺點、成功率、併發症）、分類或分級系統的各級差異、各種器械或術式的比較。放在相關小節的最後，table 前一行用 p 寫「**整理表：標題**」（和原文表格的「**表格：**」區分），欄位最後可加一欄「臨床意義／備註」。表格內容只能來自原文（數字照原文，原文沒寫的格子填「—」，不要用自己的知識補）。一個 Task 通常 1～2 個，沒有值得比較的東西就不要硬做；已經做成原文表格的內容不要重複。';

// 臨床警示框（BOOK_WARN_CALLOUT 開啟時代入 BOOK_DETAIL 的 {{EXTRA_RULES}}）
const BOOK_WARN_RULE = '臨床警示框：原文的絕對禁忌症、急症處理順序、不可錯過的臨床紅旗（例如「疑似尿道損傷禁止盲目置入導尿管，先做逆行性尿道造影」）用 warn 區塊寫，一個區塊一件事、寫成完整的一句或一小段（可用 **粗體** 與 ==螢光筆==）；同樣的內容不要在條列裡再寫一次。只用在真正的警訊，一個 Task 通常 0～3 個，不要把一般重點都做成警示框。';

const BOOK_FAITHFUL_RULE = '保持客觀：請忠實反映原文，不要用你自己的知識補充、推論或更新；數字、劑量、單位、百分比、年份、分期分級、研究與藥物名稱必須和原文一致。';

// Campbell 以外的檔案（課程講義、投影片、論文、指引、其他書）：嚴格依照來源，接在 BOOK_DETAIL 的 {{EXTRA_RULES}} 第一條
const BOOK_STRICT_RULE = '嚴格依照來源：每一句、每個表格的每一格都必須能在附上的 PDF 指定頁碼裡找到根據。不要補充教科書、指引或你自己知道的背景知識、機轉、劑量、數據、臨床建議或解釋，就算來源很簡短或你認為不完整、過時也一樣；來源只有關鍵字就照關鍵字寫，不要自己延伸成說明。來源看不清楚的寫「（投影片看不清楚）」，不要猜。每一張有照片、影像、圖表、流程圖或示意圖的頁面都要插入 fig 區塊並填對 pg（程式會把那一頁的原圖貼在後面），放在講到那一頁內容的條列後面；純裝飾的圖不用。';

// 補漏檢查另外要列出來源沒有根據的內容（Campbell 以外），代入 BOOK_CHECK 的 {{STRICT}}
const BOOK_CHECK_STRICT = '4. extras：筆記裡有、但 PDF 這個範圍內「完全找不到根據」的內容（AI 自己補充的知識、數字、建議或解釋）。x 要把筆記那一整個條列項目或段落一字不差抄出來（不含開頭的條列符號）。翻譯、換句話說、把縮寫寫成全名、整理成條列都不算；不確定就不要列。\n';

const PROMPTS = {
  // ① 逐字稿：只有這一步會把錄音送給 Gemini，之後都用文字（省額度，也能精準切段）
  TRANSCRIBE: `你是醫學會議的專業聽打員。請把這段泌尿科課程／演講／會議錄音轉成「繁體中文逐字稿」。
規則：
1. 每 30～60 秒或換段落時另起一行，行首標錄音時間 [hh:mm:ss]（從錄音開頭起算，例如 [00:12:05]）。
2. 忠實逐字：保留講者的內容與順序；「呃、那個、就是」等贅字可以刪，但數據、劑量、單位、百分比、年份、試驗名稱、分期分級一個字都不能漏或改。
3. 英文專有名詞、藥名、術式、臨床試驗、指引名稱一律保留英文原文（例如 RARP、enzalutamide、PI-RADS 4、EAU guideline），不要音譯成中文。
4. 換人說話時標註身分，例如【主持人】【講者：黃醫師】【聽眾提問】【座長】。
5. 講者特別強調、重複、語氣加重，或說「這很重要」「重點是」「take-home message」的句子，句首加【強調】。
6. 聽不清楚的字詞寫【聽不清】；不確定的專有名詞寫成「詞〔?〕」。不要自行猜測或補寫。
7. ${PRIVACY_RULE}
8. 只輸出逐字稿本身，不要摘要、標題、前言或結語。
{{GLOSSARY}}
{{SLIDES_NOTE}}
{{CONTINUE}}`,

  // 影片：只看畫面，把投影片抄下來（聲音已經在逐字稿裡）
  SCREEN: `這是一段泌尿科課程／演講／會議的影片{{RANGE}}。只看「畫面」，不要聽寫聲音：把畫面上出現的投影片、簡報或螢幕分享內容抄下來。
規則：
1. 每換一張投影片（或畫面內容明顯改變）輸出一段，段首標這個畫面開始出現的時間 [hh:mm:ss]（整部影片的時間）。
2. 照畫面抄：標題、條列、數字、劑量、單位、百分比、試驗名稱；表格用「欄1 | 欄2」逐列寫；統計圖寫標題、座標軸和看得清楚的數值；照片、影像、手術畫面只用一句話描述。
3. 看不清楚寫〔?〕，不要猜，也不要補充畫面上沒有的內容。
4. 同一張投影片只寫一次（動畫逐條出現時寫完整的那一版）。
5. ${PRIVACY_RULE}
6. 只輸出抄下來的內容；整段都沒有投影片或文字畫面就只輸出「無」。`,

  // 影片畫面抄下來的投影片，附給細節萃取
  SCREEN_NOTE: `【影片畫面上的投影片】（本段時間畫面上出現的文字，也算原文，不受「只整理逐字稿」限制）
{{SCREEN}}
把上面投影片裡和本 Task 主題有關的定義、分類、數據、劑量、表格整理進筆記，講者沒唸出來的也要，和口述重複的合併；專有名詞的寫法以投影片為準；講者說的數字和投影片不同時兩個都寫，並註明哪個是投影片。`,

  // ① 逐字稿（PDF 版：逐字稿 PDF 或講義）
  DOC_EXTRACT: `請把這份 PDF 的文字內容完整轉成純文字（繁體中文，英文專有名詞保留原文）。
規則：
1. 依原本順序與段落輸出，不要摘要、不要改寫、不要加標題或說明。
2. 表格逐列寫成「欄位：內容」；圖片只寫圖說文字。
3. ${PRIVACY_RULE}`,

  // ② 場次與 Task 拆解（看整份逐字稿，輸出段號範圍）
  SESSIONS: `你是一位專業的泌尿科醫學研究與學習助理。下面是一份課程／演講／會議的逐字稿，已切成段落，每段開頭標〔S段號 時間〕，共 {{SEG_COUNT}} 段。
請分析這份逐字稿包含「幾場獨立的演講／會議」，以及是否屬於「同天既有筆記的延續」，輸出 JSON。

【同天已存在於 Notion 的筆記清單】
{{EXISTING_PAGES}}

規則：
1. 1 拆多：整份屬於同一場就只回 1 個 session；明顯包含多場獨立演講（不同講者、主持人串場介紹下一位、主題完全切換）就依時間順序拆開。
2. 多合 1：每個 session 和上面清單比對，明顯是某一頁的延續（同講者同主題的下半場、Part 2、接續的 Q&A），merge_page_id 填那一頁的完整 ID；全新或不確定就填 ""。
3. 每個 session：
   - from_seg／to_seg：這場涵蓋的段號（所有 session 依序接起來要涵蓋 S1～S{{SEG_COUNT}}，不重疊、不遺漏）。
   - title：精準簡潔的臨床或學術標題（25 字以內，不含 # 或 Markdown 符號）。
   - speaker：主講者姓名或職稱（例如「黃冠華醫師」「Prof. Smith」）；沒提到填 ""。
   - tags：嚴格只從指定分類清單挑 1～2 個。
   - lecture_type：課程類型，只能填下面其中一個代碼：{{LECTURE_TYPES}}。看主持人開場、標題與內容判斷，不確定就填 other。
   - tasks：依臨床邏輯與長度平衡拆成「分次總結任務 (Task Blocks)」，每個 Task 填 title（章節標題）與 from_seg／to_seg。每個 Task 約 15～20 分鐘（約 {{TASK_SEGS}} 段）；單一主題太長時拆成「Part 1」「Part 2」。Task 依序接起來要剛好涵蓋這個 session 的全部段落。
4. 錄音邊界：
   - 錄音尾端錄到「主持人介紹下一位講者」但還沒進入下一場正題，不要把下一位講者填成本場 speaker；把那幾段放在最後一個 Task，title 標「片尾：下一場講者介紹」。
   - 整份只有某場的 Q&A／綜合討論：優先比對清單填 merge_page_id；同天還沒有對應頁面，title 開頭加「【Q&A】」。

指定分類清單：[{{CATEGORIES}}]

【逐字稿】
{{TRANSCRIPT}}`,

  // ③ 細節萃取（只給這個 Task 的逐字稿段落）
  DETAIL: `你正在為泌尿科醫師整理課程筆記。本場次：「{{SESSION_TITLE}}」（講者：{{SESSION_SPEAKER}}）。
本場次的結構導覽（只供參考，不要輸出）：
{{OUTLINE}}

現在請「只針對」Task「{{TASK_TITLE}}」的逐字稿進行極度詳細的整理。

【前一段（只用來理解上下文，不要整理）】
{{BEFORE}}

【本 Task 逐字稿（請整理這一段）】
{{BODY}}

【後一段（只用來理解上下文，不要整理）】
{{AFTER}}

整理要求：
1. 結構：第一個區塊是章節大標題 h1（直接寫主題，不要寫「Task 1」「細節萃取」等任務描述）；章節內的次級小標用 h2；細項子標題用 h3；不要用 h4 以下。
2. 條列細節：包含所有定義、分類、理論依據、適應症／禁忌症、步驟與變數。
3. 數據／案例：講者提到的具體數據、研究結果、臨床試驗、案例務必保留，保留英文專有名詞、藥名與試驗名稱。
4. 重點強調：核心術語用 **粗體**；重要的邏輯推導用條列；逐字稿標【強調】的內容一定要寫進筆記。
5. 比較概念（A 與 B 的差異、利弊權衡、分級標準、劑量表）一律用 table。
6. 講者介紹與 Q&A：若本段包含講者介紹／主持人開場（含片尾介紹下一位講者）或 Q&A／聽眾提問／專家討論，各自獨立成一個 h2（例如「講者介紹：某某醫師」「Q&A 與討論」），不要和正課混在同一節。
7. ${FAITHFUL_RULE}
8. ${PRIVACY_RULE}
9. 不要寫句尾引用標記（例如 [1]），不要畫 ASCII 文字圖、方框圖、用斜線拼的圖。
{{SLIDES_NOTE}}
{{GLOSSARY}}

輸出格式（JSON）：blocks 陣列，每個區塊：
- t：h1／h2／h3（標題）、p（段落）、ul（項目符號）、ol（編號清單）、quote（引述）、eq（獨立公式）、table（表格）
- x：文字內容（每個區塊都要有；table 的 x 寫表格標題或空字串）。行內只用 **粗體** 與 $公式$；簡單比較直接寫符號（PSA ≤ 4 ng/mL、p < 0.05、風險上升 > 300%），不要用 $ 包起來；只有分數、根號、上下標才用 LaTeX。
- lv：條列層級，0＝第一層，1＝第二層（只有 ul／ol 用）
- rows：只有 table 用，二維陣列，第一列是欄位名稱`,

  // ④ 數據查核（筆記 vs 逐字稿）
  VERIFY: `你是醫學筆記的校對編輯。下面是一段逐字稿，以及根據它整理出的筆記。請逐項比對筆記裡的：數字、劑量、單位、百分比、年份、分期分級、臨床試驗與藥物名稱、比較方向（較高／較低、增加／減少、建議／不建議）。

只列出「筆記與逐字稿明確不一致」的地方：
- wrong：筆記中錯誤的片段，必須是筆記裡一字不差、連續出現的字串（越短越好，但要能唯一辨識）
- right：依逐字稿修正後的片段
- reason：一句話說明（引用逐字稿的依據）
逐字稿本身也不確定、或只是用字風格不同，都不要列。完全沒有錯誤就回傳空陣列。

【逐字稿】
{{TRANSCRIPT}}

【筆記】
{{NOTES}}`,

  // ⑤ 核心重點：整頁（同一堂課）筆記都完成、當日統整後只做一次，插在 Q&A 之前
  KEYPOINTS: `下面是一堂泌尿科課程「{{TITLE}}」（講者：{{SPEAKER}}）整理好的完整筆記。請為整堂課整理一次「核心重點 (Key Points)」。
重要與結論：講者重複強調、語氣加重或總結性的發言，整理成本次課程最重要的核心觀念與臨床結論。
要求：
1. 先用 5～10 個 ul 條列核心重點，每點 1～2 句，關鍵詞 **粗體**；同一個觀念只寫一次（筆記裡重複出現的個案或討論，合併成一點）。
2. 最後一個標題用 h3「Take-home message」，下面接 1～3 個 ul。
3. 每個區塊都要有 x（文字內容），不要輸出空白的條列。
4. 不需開場白，不要重複課程標題，不要寫 Q&A 的問答細節。
5. 只根據筆記內容，不要加入筆記沒有的知識；數字、劑量、試驗名稱照筆記原文。
6. ${PRIVACY_RULE}
7. 輸出格式：JSON blocks，t 只用 h3／ul／p。簡單比較直接寫 ≥ ≤ > <，不要加 $ 符號。

【筆記】
{{NOTES}}`,

  // ⑥ 當日統整（沿用原本規則）
  RECONCILE: `你是一位專業的泌尿科醫學會議總編輯。以下提供同一天（{{CLASS_DATE}}）在 Notion 中已生成的所有筆記頁面，以及每頁拆解後的內容段落（Segment ID 格式如 P1_S1、P2_S3）。

請以「整天會議的完整脈絡」重新審視，檢查並修正以下常見錄音與分場問題：
1. 【單頁誤合多場（1 拆多）】：某一頁其實包含了兩場或多場不同講者／不同主題的獨立演講，應拆分為各自獨立的課程。
2. 【講者介紹錯位】：錄音 A 沒錄到自己的講者介紹，反而在尾端錄到下一場（錄音 B）的講者介紹，甚至導致錄音 A 的講者名稱誤植、錄音 B 缺少講者名稱。請把該段講者介紹移到正確課程的 intro_segments，並修正兩場課程正確的 speaker 姓名。
3. 【獨立 Q&A 或跨場次 Q&A 歸位】：某頁只有單場的 Q&A、或某頁開頭／結尾錄到別場的 Q&A，請將其移入對應課程的 qa_segments。若確實為跨多場且無法歸屬單一課程的「綜合討論」，可保留為獨立課程。
4. 【漏合併的同場筆記（多合 1）】：兩頁其實是同一場演講的上／下半場，應合併至同一課程。
5. 【重複內容】：同一個個案、同一段講解或同一組 Q&A 在不同段落（同一頁或不同頁）重複出現時，只保留內容最完整的那一段，其他重複段落放進 duplicate_segments（不要放進任何課程）。只有「明顯是同一段內容」才算重複，主題相近但內容不同的不算。

【嚴格規則】
- 有重複內容（第 5 點）就要 needs_reorganization = true。
- 若當天所有頁面都已經各自是獨立且完整的課程、也沒有重複內容，請回傳 needs_reorganization = false，courses 回傳空陣列 []。
- 若需要重組（needs_reorganization = true）：
  1. 每個原始 Segment ID 只能出現一次（課程或 duplicate_segments 其中之一），且不可遺漏任何一個，也不可捏造不存在的 ID。
  2. 每堂課程填入：title（25 字以內，不含 # 或 Markdown 符號）、speaker（無資訊填 ""）、tags（嚴格只從指定分類清單挑 1～2 個）、intro_segments、main_segments、qa_segments（各依時間排序，無則 []）、source_page_keys（例如 ["P1", "P3"]）。

指定分類清單：[{{CATEGORIES}}]

【本日（{{CLASS_DATE}}）Notion 現有筆記與段落清單】
{{DAY_PAGES_DIGEST}}`,

  // ================= 教科書 PDF =================
  // ① 結構導覽：整份 PDF 拆成 Task Blocks（每個 Task 原文不超過 {{TASK_WORDS}} 字）
  BOOK_OUTLINE: `${BOOK_ROLE}

請掃描附上 PDF 的全文，將本 PDF 的內容依照臨床邏輯與長度平衡，拆解成「分次總結任務 (Task Blocks)」，輸出 JSON。
規則：
1. 每個 Task 填：title（這個 Task 的簡短名稱，通常就是主要的章節標題，不要寫「Task 1」）、sections（包含的章節標題，照 PDF 原文、英文保留原文）、from_page／to_page（PDF 檔案的第幾頁，第一頁＝1，不是書上印的頁碼）。
2. 字數限制：確保每個 Task 所涵蓋的原文內容絕對不超過 {{TASK_WORDS}} 字（英文以單字計）。
3. 如果某個子標題內文過長，請將其進一步拆分為「Part 1」「Part 2」（title 寫「子標題 Part 1」，sections 寫同一個子標題）。
4. Task 依原文順序排列，全部接起來要涵蓋整份 PDF 的正文，不重疊、不遺漏；目錄、參考文獻、索引、版權頁、廣告不用列。
5. doc_type：這份 PDF 是 textbook（教科書章節）、paper（期刊論文、研究、綜論）、guideline（臨床指引、共識聲明）還是 slides（課程或演講投影片，每頁一張投影片）。{{KIND_HINT}}
6. doc_title：教科書填章節大標題（例如「Evaluation of the Urologic Patient」，不含章號）；論文填論文標題；指引填指引名稱（含學會與年份，例如「EAU Guidelines on Prostate Cancer 2025」）。照原文。
7. chapter_number：教科書的章號（沒有填 0）。book_title：教科書填書名（例如「Campbell-Walsh-Wein Urology」）；指引填發布的學會（例如 EAU、AUA、NCCN、TUA）；論文填研究類型（例如 Randomized Controlled Trial、Meta-analysis / Systematic Review、Cohort Study、Review）。
8. short_cite：論文填「第一作者 et al. 期刊縮寫 年份」，其他填 ""。
9. tags：嚴格只從指定分類清單挑 1～2 個。
10. total_pages：PDF 總頁數。
11. speaker：投影片封面或結尾寫的講者姓名與職稱（例如「黃冠華醫師」）；不是投影片或沒有寫就填 ""。投影片的 doc_title 填封面上的演講題目（照原文；不要用檔名，不要有底線），book_title 填會議或課程名稱（封面、頁首頁尾或浮水印上的，例如「UroNext 2026」；沒有就填 ""），cover_date 填封面或頁尾寫的演講日期（YYYY-MM-DD，只有月日就依會議年份補；沒有就填 ""）。
12. main：只有投影片用，這個 Task 屬於整場演講的哪一個大主題（中文，15 字以內，不要加編號或「第一部分」）。先看完整份投影片，把全部內容分成 3～6 個大主題，再把每個 Task 歸到其中一個；同一個大主題的 Task 要連在一起、main 寫得一字不差，一個 Task 不要跨兩個大主題。不是投影片就填 ""。

指定分類清單：[{{CATEGORIES}}]`,

  // ② 細節萃取（每個 Task 一次；附整份 PDF，只整理指定頁碼與章節）
  BOOK_DETAIL: `${BOOK_ROLE}

附上的 PDF 是{{KIND_NAME}}「{{CHAPTER}}」。全文的 Task 導覽（只供參考，不要輸出）：
{{OUTLINE}}

請針對 Task {{N}} 的內容進行極度詳細的整理：PDF 第 {{FROM}}–{{TO}} 頁，包含章節：{{SECTIONS}}。
只整理這些章節；同一頁上屬於前後 Task 的內容不要整理。
{{PREV_H1}}

要求如下：
1. 結構：禁止將任何任務描述設為標題（不要寫「Task {{N}}」「細節萃取」）。{{STRUCTURE}}不要用 h4 以下；更細的層次用條列的第二層（lv: 1）。
2. {{KIND_RULES}}
3. 數據／案例：若原文中有提到具體的數據、實驗結果或案例，請務必保留。
4. 重點強調：核心術語請用 **粗體** 標示，重要的邏輯推導請用條列呈現。${BOOK_READABLE_RULE}
   ${BOOK_LAYOUT_RULE}
5. {{HIGHLIGHT_RULE}}
6. 圖片標註：若該部分有圖表（如流程圖、數據圖、影像、示意圖），請在對應位置插入一個 fig 區塊：x 寫「圖號與圖名：描述該圖表的變數關係與關鍵意義」，pg 填這張圖所在的 PDF 頁碼（程式會把 PDF 裡的圖片貼在這裡）。
   流程圖、演算法、決策樹：fig 區塊後面接著把整張圖轉成筆記——依序用 ol 寫步驟，分支用第二層（lv: 1）寫「若 條件 → 處置／下一步」；分支多時改用 table（欄位：條件｜處置｜下一步）。圖中每個方框、箭頭上的條件與數值都要寫到。
7. 結構化表格：針對複雜的比較概念（如 A 與 B 的差異），請製作 table 呈現。針對文章內已有的表格也製作成簡易好讀的 table（數據都要保留）。
8. ${BOOK_FAITHFUL_RULE}
9. 語言：{{LANGUAGE}}
10. 不要寫參考文獻的引用編號（例如 [1]、[12–14]），不要畫 ASCII 文字圖、方框圖。
{{EXTRA_RULES}}

輸出格式（JSON）：blocks 陣列，每個區塊：
- t：h1／h2／h3（標題）、p（段落）、ul（項目符號）、ol（編號清單）、quote（引述）、eq（獨立公式）、table（表格）、fig（圖像描述）、warn（臨床警示框）
- x：文字內容。行內只用 **粗體**、==螢光筆== 與 $公式$；簡單比較直接寫符號（≥ ≤ > <），只有分數、根號、上下標才用 LaTeX。
- lv：條列層級，0＝第一層，1＝第二層（只有 ul／ol 用）
- rows：只有 table 用，二維陣列，第一列是欄位名稱
- pg：fig 填圖所在的 PDF 頁碼；h2、h3 填這一段內容從 PDF 第幾頁開始（程式用來把圖放在對的小節，不會印出來）`,

  // 院內 AI 模式（BOOK_ENGINE: 'hai'）：接在 BOOK_DETAIL 後面；院內 AI 看不到 PDF，{{TEXT}} 由院內電腦的書籤換成 pdf.js 取出的原文
  BOOK_HAI_SUFFIX: `
【這次沒有附 PDF 檔】下面是程式從 PDF 第 {{FROM}}–{{TO}} 頁取出的文字，上面說的「PDF」就是指這些文字：
- 【第 N 頁】是頁碼標記：fig 的 pg 填圖說所在的那一頁。
- **…** 是原文以粗體印刷的字：照規則 5 把筆記裡對應的整句用 ==…== 畫重點。
- 表格的欄位可能被打散成一行一行，請依內容還原成 table；看不到圖片本身，只能依圖說（Figure、Table 開頭的文字）寫 fig。
- 頁首頁尾、頁碼、參考文獻清單不要整理。
只輸出 JSON：{"blocks":[…]}，第一個字是 {、最後一個字是 }，不要加任何說明，也不要用 \`\`\` 包起來。

【原文】
{{TEXT}}`,

  // ③ 補漏檢查（取代原本人工作業的第 4 步）：數據比對、原文粗體沒抓到的、重要表格沒做的
  BOOK_CHECK: `你是醫學教科書筆記的校對編輯。附上的 PDF 是原文；下面是根據 PDF 第 {{FROM}}–{{TO}} 頁（章節：{{SECTIONS}}）整理的筆記。請只檢查這個範圍，輸出 JSON：
1. corrections：筆記與原文「明確不一致」的數字、劑量、單位、百分比、分期分級、研究與藥物名稱、比較方向。wrong 必須是筆記裡一字不差、連續出現的字串（越短越好但要能唯一辨識）；right 是依原文修正後的片段；reason 一句話。只是用字風格不同不要列。
2. missing：原文以粗體印刷、但筆記裡完全沒有出現的詞句（筆記用中文寫到、或標題裡已經有這個詞，都算已經出現，不要列）。term 寫成「中文 (原文粗體字)」，note 是根據原文那一段製作的盡量簡短筆記（1～2 句，一定要用中文寫：{{LANGUAGE}}）。
3. tables：原文中看起來重要、但筆記沒有做成表格的表格。筆記裡已經有同樣內容的表格（就算欄位名稱是中文、排法不同）就不要列。title 寫成「表號：中文表名」，rows 是簡易好讀的中文版本（第一列是欄位名稱，數據都要保留）。
{{STRICT}}沒有就回傳空陣列。${BOOK_FAITHFUL_RULE}

【筆記】
{{NOTES}}`,

  // ④ 核心重點：提取 PDF 內 Key Points／Summary 框格
  BOOK_KEYPOINTS: `${BOOK_ROLE}

針對附上{{KIND_NAME}}「{{CHAPTER}}」的內容，請執行以下總結任務：
完整提取原文重點 (Key Points Extraction)：{{KP_RULES}}
要求：
1. 用 ul 條列，關鍵詞 **粗體**。原文框格有分組或小標時，第一層 ul 只寫分組名稱「**中文 (English)**」（例如「**腎囊腫 (Renal Cysts)**」），該組的每一點放第二層（lv: 1）；沒有分組就全部用第一層。框格內容要翻譯成中文寫（專有名詞依語言規則保留英文），不要直接貼英文原句；每一點都要保留，不能合併或省略，數字與條件照原文。
2. 不要輸出「核心重點 (Key Points)」這個標題（程式會加），也不要重複寫章節標題。
3. {{KP_NONE}}
4. ${BOOK_FAITHFUL_RULE}
5. 語言：{{LANGUAGE}}
6. 輸出格式與筆記相同（JSON blocks，t 只用 h3／ul／p／table）。`,

  // ⑦ 考點卡：每章一次，附整份 PDF（BOOK_QUIZ 開啟、類型在 BOOK_QUIZ_KINDS 裡才做）
  // 補強既有筆記（BOOK_EXISTING_PAGE: 'auto'，頁面是還沒人工整理的 NotebookLM 草稿）：附整份 PDF＋筆記全文，每章一次
  BOOK_ENHANCE: `你是醫學教科書筆記的編輯。附上的 PDF 是{{KIND_NAME}}「{{CHAPTER}}」的原文；下面是根據它整理、還沒人工補強的筆記（常常被過度簡化）。筆記裡的小標標了〔S編號〕、圖像描述標了〔F編號〕。
請對照原文，輸出 JSON（程式只會「加」內容、螢光筆、圖片與頁碼，不會刪改筆記原本的文字）：
1. kp_total：原文所有「Key Points」「Summary」框格（指引是建議總表）合計有幾點。
2. kp_missing：框格裡的每一點，只要筆記（特別是核心重點段落）沒有「完整」寫到——包括被簡化到漏掉數字、條件、例外或分類——就列出來，寫成完整的一點（忠實原文、保留所有數字與條件，{{LANGUAGE}}，關鍵詞用 **粗體**）。寧可多列，不可遺漏。
3. figs：每個〔F編號〕圖像描述對應的圖在 PDF 第幾頁（i＝編號數字，pg＝PDF 頁碼，第一頁＝1）。
4. sections：每個〔S編號〕小標涵蓋的 PDF 頁碼範圍（i＝編號數字，from／to）。
5. tables：原文中重要、但筆記沒有做成表格的表格：title（表號與表名）、rows（簡易好讀的版本，第一列是欄位名稱，數據都要保留）。
6. issues：筆記和原文「明確不一致」的地方（數字、劑量、分期分級、比較方向、名稱）：quote（筆記裡的原句片段）、reason（一句話說明原文怎麼寫、在第幾頁）。只是用字風格不同、或只是寫得比較簡略，不要列。
沒有就回傳空陣列。${BOOK_FAITHFUL_RULE}

【筆記】
{{NOTES}}`,

  // 補強：原文粗體清單（每個 Task 的頁碼範圍一次，確保不遺漏）
  BOOK_BOLD: `附上的 PDF 是{{KIND_NAME}}「{{CHAPTER}}」的原文；下面是根據它整理的筆記。
請「逐頁」檢查 PDF 第 {{FROM}}–{{TO}} 頁（章節：{{SECTIONS}}），把這個範圍內「所有」以粗體印刷的詞句列出來，一個都不能漏（內文、表格、圖說、框格裡的粗體都算；只是標題的不算）。每個輸出：
- term：原文粗體詞句（照原文，英文保留原文）
- pg：所在的 PDF 頁碼（第一頁＝1）
- note_text：筆記裡對應這句原文粗體的「整句」——同一句話或同一個條列項目的文字（到句號、分號或項目結尾為止，不要跨段），程式會把這整句加螢光筆，就像人工對照原文畫重點。必須是筆記裡一字不差、連續出現的字串；筆記沒寫到這個重點就填 ""
- note：note_text 是 "" 時，依原文那一段寫成完整的 1～2 句筆記（定義、數字、條件照原文，{{LANGUAGE}}）；有 note_text 時填 ""
${BOOK_FAITHFUL_RULE}

【筆記】
{{NOTES}}`,

  BOOK_QUIZ: `你是泌尿科專科醫師考試的出題老師。附上的 PDF 是{{KIND_NAME}}「{{CHAPTER}}」。請根據原文製作考點卡，輸出 JSON：
1. facts：必背數字與分類表。只收分期、風險分組、劑量、百分比、時程、定義（例如 TNM 分期、風險分組條件、藥物劑量、追蹤間隔、診斷切點）。每筆 item（項目）、content（內容，數字與單位照原文）、pg（所在的 PDF 頁碼，第一頁＝1）。
2. mcq：{{MCQ}} 題單選題，每題 5 個選項（options，不要自己加 A. B. 編號），偏重臨床決策與鑑別診斷（給情境、問下一步處置或最可能的診斷），不要只考記憶定義。每題附 answer（正確選項的字母，例如 "C"）、explanation（一句話說明為什麼，引用原文的依據）、pg（依據所在的 PDF 頁碼）。錯誤選項要合理、不要一眼就能排除。
3. cloze：{{CLOZE}} 張填空卡，每張 q（題目，挖空處寫 ___）、a（答案，只寫挖掉的字詞或數字）、pg（PDF 頁碼）。挖空處選最值得記的關鍵詞、數字或分類，一張卡只挖一個空。
規則：
- 原文沒有的不要出題，題目、答案、數字都要能在原文找到依據；不夠題數就少出，不要硬湊。
- ${BOOK_FAITHFUL_RULE}
- 語言：{{LANGUAGE}}
- 不要出和病人個資有關的題目。`,
};

const SCHEMAS = {
  BLOCKS: {
    type: 'OBJECT',
    properties: {
      blocks: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            t: { type: 'STRING', enum: ['h1', 'h2', 'h3', 'p', 'ul', 'ol', 'quote', 'eq', 'table', 'fig', 'warn'] },
            x: { type: 'STRING' },
            lv: { type: 'INTEGER' },
            pg: { type: 'INTEGER' },
            rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } }
          },
          required: ['t', 'x']
        }
      }
    },
    required: ['blocks']
  },

  SESSIONS: {
    type: 'OBJECT',
    properties: {
      sessions: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            merge_page_id: { type: 'STRING' },
            title: { type: 'STRING' },
            speaker: { type: 'STRING' },
            tags: { type: 'ARRAY', items: { type: 'STRING' } },
            from_seg: { type: 'INTEGER' },
            to_seg: { type: 'INTEGER' },
            lecture_type: { type: 'STRING', enum: ['other'] },   // 實際的選項由 sessionsSchema_() 依分類設定填入
            tasks: {
              type: 'ARRAY',
              items: {
                type: 'OBJECT',
                properties: {
                  title: { type: 'STRING' },
                  from_seg: { type: 'INTEGER' },
                  to_seg: { type: 'INTEGER' }
                },
                required: ['title', 'from_seg', 'to_seg']
              }
            }
          },
          required: ['merge_page_id', 'title', 'speaker', 'tags', 'from_seg', 'to_seg', 'lecture_type', 'tasks']
        }
      }
    },
    required: ['sessions']
  },

  VERIFY: {
    type: 'OBJECT',
    properties: {
      corrections: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            wrong: { type: 'STRING' },
            right: { type: 'STRING' },
            reason: { type: 'STRING' }
          },
          required: ['wrong', 'right']
        }
      }
    },
    required: ['corrections']
  },

  BOOK_OUTLINE: {
    type: 'OBJECT',
    properties: {
      doc_type: { type: 'STRING', enum: ['textbook', 'paper', 'guideline', 'slides'] },
      speaker: { type: 'STRING' },
      cover_date: { type: 'STRING' },
      doc_title: { type: 'STRING' },
      book_title: { type: 'STRING' },
      chapter_number: { type: 'INTEGER' },
      short_cite: { type: 'STRING' },
      tags: { type: 'ARRAY', items: { type: 'STRING' } },
      total_pages: { type: 'INTEGER' },
      tasks: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            title: { type: 'STRING' },
            main: { type: 'STRING' },
            sections: { type: 'ARRAY', items: { type: 'STRING' } },
            from_page: { type: 'INTEGER' },
            to_page: { type: 'INTEGER' }
          },
          required: ['title', 'sections', 'from_page', 'to_page']
        }
      }
    },
    required: ['doc_type', 'doc_title', 'book_title', 'chapter_number', 'short_cite', 'tags', 'total_pages', 'tasks']
  },

  BOOK_ENHANCE: {
    type: 'OBJECT',
    properties: {
      kp_total: { type: 'INTEGER' },
      kp_missing: { type: 'ARRAY', items: { type: 'STRING' } },
      figs: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, pg: { type: 'INTEGER' } }, required: ['i', 'pg'] } },
      sections: { type: 'ARRAY', items: { type: 'OBJECT', properties: { i: { type: 'INTEGER' }, from: { type: 'INTEGER' }, to: { type: 'INTEGER' } }, required: ['i', 'from', 'to'] } },
      tables: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { title: { type: 'STRING' }, rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } } }, required: ['title', 'rows'] }
      },
      issues: { type: 'ARRAY', items: { type: 'OBJECT', properties: { quote: { type: 'STRING' }, reason: { type: 'STRING' } }, required: ['quote', 'reason'] } }
    },
    required: ['kp_total', 'kp_missing', 'figs', 'sections', 'tables', 'issues']
  },

  BOOK_BOLD: {
    type: 'OBJECT',
    properties: {
      bold: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { term: { type: 'STRING' }, pg: { type: 'INTEGER' }, note_text: { type: 'STRING' }, note: { type: 'STRING' } }, required: ['term', 'pg', 'note_text', 'note'] }
      }
    },
    required: ['bold']
  },


  BOOK_QUIZ: {
    type: 'OBJECT',
    properties: {
      facts: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { item: { type: 'STRING' }, content: { type: 'STRING' }, pg: { type: 'INTEGER' } }, required: ['item', 'content', 'pg'] }
      },
      mcq: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            q: { type: 'STRING' },
            options: { type: 'ARRAY', items: { type: 'STRING' } },
            answer: { type: 'STRING' },
            explanation: { type: 'STRING' },
            pg: { type: 'INTEGER' }
          },
          required: ['q', 'options', 'answer', 'explanation', 'pg']
        }
      },
      cloze: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { q: { type: 'STRING' }, a: { type: 'STRING' }, pg: { type: 'INTEGER' } }, required: ['q', 'a', 'pg'] }
      }
    },
    required: ['facts', 'mcq', 'cloze']
  },

  BOOK_CHECK: {
    type: 'OBJECT',
    properties: {
      corrections: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { wrong: { type: 'STRING' }, right: { type: 'STRING' }, reason: { type: 'STRING' } },
          required: ['wrong', 'right']
        }
      },
      missing: {
        type: 'ARRAY',
        items: { type: 'OBJECT', properties: { term: { type: 'STRING' }, note: { type: 'STRING' } }, required: ['term', 'note'] }
      },
      tables: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: { title: { type: 'STRING' }, rows: { type: 'ARRAY', items: { type: 'ARRAY', items: { type: 'STRING' } } } },
          required: ['title', 'rows']
        }
      },
      extras: { type: 'ARRAY', items: { type: 'STRING' } }
    },
    required: ['corrections', 'missing', 'tables']
  },

  RECONCILE: {
    type: 'OBJECT',
    properties: {
      needs_reorganization: { type: 'BOOLEAN' },
      reason: { type: 'STRING' },
      duplicate_segments: { type: 'ARRAY', items: { type: 'STRING' } },
      courses: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            title: { type: 'STRING' },
            speaker: { type: 'STRING' },
            tags: { type: 'ARRAY', items: { type: 'STRING' } },
            intro_segments: { type: 'ARRAY', items: { type: 'STRING' } },
            main_segments: { type: 'ARRAY', items: { type: 'STRING' } },
            qa_segments: { type: 'ARRAY', items: { type: 'STRING' } },
            source_page_keys: { type: 'ARRAY', items: { type: 'STRING' } }
          },
          required: ['title', 'speaker', 'tags', 'intro_segments', 'main_segments', 'qa_segments', 'source_page_keys']
        }
      }
    },
    required: ['needs_reorganization', 'reason', 'duplicate_segments', 'courses']
  }
};
