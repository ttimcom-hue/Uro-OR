// ================= 錄音筆記：Prompt 與 JSON 格式 =================
// 流程：① 逐字稿（只有這一步聽錄音）→ ② 場次與 Task 拆解 → ③ 每個 Task 細節萃取 → ④ 數據查核 → ⑤ 核心重點 →（同日檔案都做完）⑥ 當日統整
// {{變數}} 由 Notes.gs 代入。

const PRIVACY_RULE = '病人隱私：內容提到病人姓名、病歷號、床號、身分證號、電話、生日、住址時，一律改寫成【病人】【病歷號】等，不要寫出原本的資料；個案只保留臨床上有意義的資訊（年齡層、性別、診斷、處置、結果）。';

const FAITHFUL_RULE = '忠實原文：只整理逐字稿裡講者真的講到的內容，不要用你自己的知識補充、推論或更新；逐字稿標【聽不清】或「〔?〕」的地方，如果無法從上下文確定，就在筆記裡保留「〔?〕」，不要猜。數字、劑量、單位、百分比、年份、分期分級、試驗名稱必須和逐字稿一字不差。';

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
{{DAY_PAGES_DIGEST}}`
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
            t: { type: 'STRING', enum: ['h1', 'h2', 'h3', 'p', 'ul', 'ol', 'quote', 'eq', 'table'] },
            x: { type: 'STRING' },
            lv: { type: 'INTEGER' },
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
          required: ['merge_page_id', 'title', 'speaker', 'tags', 'from_seg', 'to_seg', 'tasks']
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
