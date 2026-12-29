// 測試錄音筆記的純函式（notes/Lib.gs）。用法：node notes/test.js
// 只用假資料。
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const assert = require('assert');

const ctx = vm.createContext({});
vm.runInContext(fs.readFileSync(path.join(__dirname, 'Lib.gs'), 'utf8'), ctx);
vm.runInContext(fs.readFileSync(path.join(__dirname, 'Prompts.gs'), 'utf8'), ctx);
const L = ctx;
L.PROMPTS = vm.runInContext('PROMPTS', ctx);
L.SCHEMAS = vm.runInContext('SCHEMAS', ctx);
L.STUDY_QUIZ_HEADERS = vm.runInContext('STUDY_QUIZ_HEADERS', ctx);
L.BOOK_KIND_RULES = vm.runInContext('BOOK_KIND_RULES', ctx);
L.BOOK_CITE_RULE = vm.runInContext('BOOK_CITE_RULE', ctx);
let n = 0;
const t = (name, fn) => { fn(); n++; console.log('✓ ' + name); };

t('簡單比較符號轉成一般文字，複雜公式保留', () => {
  assert.strictEqual(L.simplifyMath_('PSA \\le 4 \\text{ ng/mL}'), 'PSA ≤ 4 ng/mL');
  assert.strictEqual(L.simplifyMath_('p < 0.05'), 'p < 0.05');
  assert.strictEqual(L.simplifyMath_('\\frac{a}{b}'), null);
  assert.strictEqual(L.simplifyMath_('\\left( x \\right)'), null);
  const rt = L.richText_('風險 $p < 0.05$，密度 $\\frac{PSA}{volume}$');
  assert.ok(rt.some(x => x.type === 'equation' && x.equation.expression === '\\frac{PSA}{volume}'));
  assert.ok(!rt.some(x => x.type === 'equation' && /0\.05/.test(x.equation.expression)));
});

t('粗體、引用標記、多餘星號', () => {
  const rt = L.richText_('**RARP** 的優點 [1]。剩下 ** 星號');
  assert.strictEqual(rt[0].text.content, 'RARP');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(rt[0].annotations)), { bold: true });
  const all = rt.map(x => x.text ? x.text.content : '').join('');
  assert.ok(!all.includes('[1]') && !all.includes('**'));
});

t('超過 2000 字不截斷，切成多段', () => {
  const long = '甲'.repeat(4500);
  const rt = L.richText_(long);
  assert.strictEqual(rt.map(x => x.text.content).join('').length, 4500);
  assert.ok(rt.every(x => x.text.content.length <= 2000));
});

t('JSON 區塊轉 Notion：標題、巢狀條列、H4、Task 標題', () => {
  const out = L.jsonBlocksToNotion_([
    { t: 'h1', x: 'Task 1：攝護腺癌篩檢' },
    { t: 'ul', x: 'PSA' },
    { t: 'ul', x: 'free/total', lv: 1 },
    { t: 'h4', x: '細項' },
    { t: 'eq', x: 'x \\ge 3' },
    { t: 'eq', x: '\\sqrt{x}' }
  ]);
  assert.strictEqual(out[0].type, 'heading_1');
  assert.strictEqual(out[0].heading_1.rich_text[0].text.content, '攝護腺癌篩檢');
  assert.strictEqual(out[1].bulleted_list_item.children.length, 1);
  assert.strictEqual(out[2].type, 'paragraph');
  assert.ok(out[2].paragraph.rich_text[0].annotations.bold);
  assert.strictEqual(out[3].type, 'paragraph');           // 簡單比較不用公式
  assert.strictEqual(out[4].type, 'equation');
});

t('表格超過 100 列自動拆開並重複標題', () => {
  const rows = [['項目', '數值']];
  for (let i = 0; i < 150; i++) rows.push(['a' + i, String(i)]);
  const tb = L.tablesFromRows_(rows);
  assert.strictEqual(tb.length, 2);
  assert.ok(tb.every(x => x.table.children.length <= 100));
  assert.strictEqual(tb[1].table.children[0].table_row.cells[0][0].text.content, '項目');
  const total = tb.reduce((s, x) => s + x.table.children.length - 1, 0);
  assert.strictEqual(total, 150);
});

t('Markdown 備案：表格、#### 粗體、縮排條列、$$ 公式、ASCII 圖不輸出', () => {
  const md = [
    '# 大標', '#### 小標', '- 第一層', '  - 第二層',
    '| A | B |', '|---|:--:|', '| 1 | 2 |',
    '$$', '\\frac{1}{2}', '$$',
    '```', '┌──┐', '│  │', '└──┘', '```'
  ].join('\n');
  const out = L.markdownToNotionBlocks_(md);
  const types = out.map(b => b.type);
  assert.deepStrictEqual(Array.from(types), ['heading_1', 'paragraph', 'bulleted_list_item', 'table', 'equation']);
  assert.strictEqual(out[2].bulleted_list_item.children.length, 1);
});

t('分批：頂層 ≤ 100、連子區塊 ≤ 900', () => {
  const blocks = [];
  for (let i = 0; i < 30; i++) blocks.push(L.tablesFromRows_(Array.from({ length: 50 }, (_, k) => ['r' + k]))[0]);
  const batches = L.batchBlocks_(blocks);
  assert.ok(batches.length > 1);
  batches.forEach(b => assert.ok(b.reduce((s, x) => s + L.blockWeight_(x), 0) <= 900));
  assert.strictEqual(batches.reduce((s, b) => s + b.length, 0), 30);
});

t('逐字稿分段與範圍修正（不重疊、不遺漏）', () => {
  const lines = [];
  for (let i = 0; i < 40; i++) lines.push(`[00:${String(i).padStart(2, '0')}:00] ${'講課內容'.repeat(40)}`);
  const segs = L.segmentTranscript_(lines.join('\n'), 700);
  assert.ok(segs.length >= 8);
  assert.strictEqual(segs[0].ts, '00:00:00');
  const r = L.repairRanges_([{ from: 3, to: 5 }, { from: 1, to: 2 }, { from: 8, to: 99 }, { from: 4, to: 4 }], 1, 12);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.map(x => [x.from, x.to]))), [[1, 2], [3, 5], [6, 12]]);
});

t('太長的 Task 拆成 Part', () => {
  const segs = Array.from({ length: 10 }, (_, k) => ({ i: k + 1, ts: '', text: 'x'.repeat(1000) }));
  const out = L.splitBigTasks_([{ title: '主題', from: 1, to: 10 }], segs, 4000);
  assert.strictEqual(out.length, 3);
  assert.strictEqual(out[0].from, 1);
  assert.strictEqual(out[out.length - 1].to, 10);
  for (let k = 1; k < out.length; k++) assert.strictEqual(out[k].from, out[k - 1].to + 1);
  assert.ok(/Part 1/.test(out[0].title));
});

t('字幕檔轉逐字稿、截斷接續', () => {
  const srt = '1\n00:00:01,000 --> 00:00:03,000\n大家好\n\n2\n00:01:05,500 --> 00:01:08,000\n今天講結石\n';
  assert.strictEqual(L.srtToTranscript_(srt), '[00:00:01] 大家好\n[00:01:05] 今天講結石');
  const cut = L.trimToLastTs_('[00:00:01] a\n[00:05:00] b\n[00:09:00] 不完整');
  assert.strictEqual(cut.ts, '00:09:00');
  assert.ok(!cut.text.includes('不完整'));
  const merged = L.mergeContinuation_(cut.text, '[00:05:00] b\n[00:09:00] 完整句子\n[00:10:00] c', cut.ts);
  assert.ok(merged.endsWith('[00:09:00] 完整句子\n[00:10:00] c'));
  assert.strictEqual((merged.match(/\[00:05:00\]/g) || []).length, 1);
});

t('查核修正套用到文字與表格', () => {
  const blocks = [{ t: 'p', x: 'tamsulosin 4 mg' }, { t: 'table', rows: [['藥', '劑量'], ['tamsulosin', '4 mg']] }];
  const n2 = L.applyCorrections_(blocks, [{ wrong: '4 mg', right: '0.4 mg' }, { wrong: 'x', right: 'y' }]);
  assert.strictEqual(n2, 2);
  assert.strictEqual(blocks[0].x, 'tamsulosin 0.4 mg');
  assert.strictEqual(blocks[1].rows[1][1], '0.4 mg');
});

t('Gemini 429 判讀：每分鐘、每日、limit: 0', () => {
  const minute = JSON.stringify({ error: { code: 429, message: 'Quota exceeded. Please retry in 12.5s.', details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerMinutePerProjectPerModel-FreeTier' }] },
    { '@type': 'type.googleapis.com/google.rpc.RetryInfo', retryDelay: '12s' }] } });
  assert.strictEqual(L.parseGeminiError_(429, minute).kind, 'minute');
  assert.strictEqual(L.parseGeminiError_(429, minute).retrySec, 12);
  const day = JSON.stringify({ error: { message: 'Quota exceeded, limit: 20', details: [
    { '@type': 'type.googleapis.com/google.rpc.QuotaFailure', violations: [{ quotaId: 'GenerateRequestsPerDayPerProjectPerModel-FreeTier' }] }] } });
  assert.strictEqual(L.parseGeminiError_(429, day).kind, 'day');
  const zero = JSON.stringify({ error: { message: 'Quota exceeded for metric: x, limit: 0, model: gemini-x-pro' } });
  assert.strictEqual(L.parseGeminiError_(429, zero).kind, 'zero');
  assert.strictEqual(L.parseGeminiError_(500, 'oops').kind, 'other');
});

t('額度重置時間＝太平洋午夜', () => {
  // 2026-11-29 10:00 台灣（02:00 UTC）→ 太平洋 11/28 18:00 PST → 重置在 11/29 08:00 UTC
  assert.strictEqual(new Date(L.nextPacificMidnightMs_(Date.UTC(2026, 10, 29, 2))).toISOString(), '2026-11-29T08:00:00.000Z');
  // 夏令時間 7/1 → 07:00 UTC
  assert.strictEqual(new Date(L.nextPacificMidnightMs_(Date.UTC(2026, 6, 1, 12))).toISOString(), '2026-07-02T07:00:00.000Z');
});

t('檔名：日期、分類、預設檔名', () => {
  assert.strictEqual(L.extractDateFromName_('20261128 TUA 半年會.m4a'), '2026-11-28');
  assert.strictEqual(L.extractDateFromName_('251301 錄音.m4a'), '');
  // 只有月日：用檔案建立日期的年份補；跨年（1/3 上傳 12/19 的課）算前一年；沒有 ref 不猜
  assert.strictEqual(L.extractDateFromName_('1_吳俊賢_Pathophysiology of geriatric LUTD_1219.pptx', new Date(2026, 11, 23)), '2026-12-19');
  assert.strictEqual(L.extractDateFromName_('講座_1219.pptx', new Date(2027, 0, 3)), '2026-12-19');
  assert.strictEqual(L.extractDateFromName_('講座_1219.pptx'), '');
  assert.strictEqual(L.extractDateFromName_('Chapter 1234.pdf', new Date(2026, 11, 23)), '');
  // 亂碼修正：JSON 吃掉的 \neq、俄文、簡體字；正常文字不動
  const NL = String.fromCharCode(10), TAB = String.fromCharCode(9), BS = String.fromCharCode(92);
  assert.strictEqual(L.fixNoteText_('沒有明顯收縮 $' + NL + 'eq$ DU'), '沒有明顯收縮 ≠ DU');
  assert.strictEqual(L.fixNoteText_('$5 ' + TAB + 'imes 2$'), '$5 ' + BS + 'times 2$');
  assert.strictEqual(L.fixNoteText_('第一行' + NL + 'urine $x$'), '第一行' + NL + 'urine $x$');
  assert.strictEqual(L.fixNoteText_('радикаль盆腔手術 (Radical pelvic surgery)'), '盆腔手術 (Radical pelvic surgery)');
  assert.strictEqual(L.fixNoteText_('拟交感神經劑'), '擬交感神經劑');
  assert.strictEqual(L.fixNoteText_('α1-阻斷劑、β3 致效劑，PVR > 150 mL'), 'α1-阻斷劑、β3 致效劑，PVR > 150 mL');
  const kb = [{ t: 'table', rows: [['疾患'], ['радикаль盆腔']] }, { t: 'ul', x: '拟' }];
  assert.strictEqual(L.fixNoteBlocks_(kb), 2);
  assert.strictEqual(kb[0].rows[1][0], '盆腔');
  // 核心重點只有第一點在第一層：拉平
  const kp = L.flattenLoneKeyPoint_([{ t: 'ul', x: '**DO**：所有患者皆進行行為治療；藥物失敗時用 Botox 或 SNM。' }, { t: 'ul', lv: 1, x: 'BOO：…' }, { t: 'ul', lv: 1, x: 'DU：…' }]);
  assert.deepStrictEqual(kp.map(b => +b.lv || 0), [0, 0, 0]);
  const grp = L.flattenLoneKeyPoint_([{ t: 'ul', x: '**腎囊腫 (Renal Cysts)**' }, { t: 'ul', lv: 1, x: 'a' }, { t: 'ul', lv: 1, x: 'b' }]);
  assert.deepStrictEqual(grp.map(b => +b.lv || 0), [0, 1, 1]);
  // 會議清單：名稱或別名出現在檔名、標題裡（不分大小寫、去空白年份標點），取最長的
  const ML = [{ n: 'UroNext', d: '2026-12-19', a: ['泌尿新知'] }, { n: 'TUA 年會', d: '', a: [] }];
  assert.strictEqual(L.findMeeting_('3_江元宏_2026_UroNext_DO_BOO.pptx', ML).n, 'UroNext');
  assert.strictEqual(L.findMeeting_('2026 泌尿新知研討會', ML).n, 'UroNext');
  assert.strictEqual(L.findMeeting_('2026tua年會 結石', ML).n, 'TUA 年會');
  assert.strictEqual(L.findMeeting_('7_許竣凱_Myelomeningocele.pptx', ML), null);
  const PM = L.parseMeetings_('UroNext｜2026-12-19｜泌尿新知、UN\n\nTUA 年會\nuronext｜2027-01-01');
  assert.strictEqual(JSON.stringify(PM.map(m => m.n)), JSON.stringify(['UroNext', 'TUA 年會']), '重複的會議只留第一個');
  assert.strictEqual(JSON.stringify(PM[0].a), JSON.stringify(['泌尿新知']), '太短的別名（UN）不要，免得誤配');
  assert.strictEqual(L.meetingsText_(PM), 'UroNext｜2026-12-19｜泌尿新知\nTUA 年會');
  // 同一批上傳：一個檔名有日期／會議，整批都用
  assert.strictEqual(JSON.stringify(L.batchGuess_(['1_吳俊賢_LUTD_1219.pptx', '7_許竣凱_NLUTD.pptx', '4_姜秉均_UroNext_2026_UI.pptx'], ML, new Date(2026, 11, 23))), JSON.stringify({ date: '2026-12-19', meeting: 'UroNext' }));
  // 封面日期：上傳前 400 天內才用
  assert.strictEqual(L.coverDate_('2026-12-19', new Date(2026, 11, 23)), '2026-12-19');
  assert.strictEqual(L.coverDate_('2027-03-01', new Date(2026, 11, 23)), '');
  assert.strictEqual(L.coverDate_('12/19', new Date(2026, 11, 23)), '');
  // 會議名稱當分類
  assert.strictEqual(L.meetingTag_('UroNext 2026'), 'UroNext');
  assert.strictEqual(L.meetingTag_('2026 TUA 年會'), 'TUA 年會');
  assert.strictEqual(L.meetingTag_(''), '');
  // 投影片標題：像檔名的不當課名
  assert.strictEqual(L.fileLikeTitle_('DO_BOO_DU_treatment'), true);
  assert.strictEqual(L.fileLikeTitle_('Myelomeningocele _ NLUTD'), true);
  assert.strictEqual(L.fileLikeTitle_('Detrusor Overactivity, Bladder Outlet Obstruction, and Detrusor Underactivity – treatment options'), false);
  assert.strictEqual(L.tidyFileTitle_('4_姜秉均_UroNext_2026_Geriatric_UI_EN R.pptx'), '姜秉均 UroNext 2026 Geriatric UI EN R');
  const m = L.parseFilenameMeta_('[腫瘤, 微創與達文西手術] RARP 技巧 part2.m4a');
  assert.strictEqual(m.userTitle, 'RARP 技巧');
  assert.deepStrictEqual(Array.from(m.userTags), ['腫瘤', '微創與達文西手術']);
  assert.strictEqual(L.parseFilenameMeta_('新錄音 12.m4a').userTitle, null);
});

t('Prompt 範本：變數都有填到', () => {
  const p = L.fill_(L.PROMPTS.DETAIL, { SESSION_TITLE: 'A', SESSION_SPEAKER: 'B', TASK_TITLE: 'C', BODY: 'D', BEFORE: '', AFTER: '', OUTLINE: 'E', SLIDES_NOTE: '', GLOSSARY: '' });
  assert.ok(!/\{\{\w+\}\}/.test(p));
  Object.keys(L.PROMPTS).forEach(k => assert.ok(L.PROMPTS[k].length > 50, k));
  ['BLOCKS', 'SESSIONS', 'VERIFY', 'RECONCILE'].forEach(k => assert.ok(L.SCHEMAS[k], k));
});

t('重複內容判斷、接續轉錄去重', () => {
  assert.ok(L.textSim_('[00:01:00] 71歲女士腫瘤14公分使用 sunitinib', '[00:30:00] 71歲的女士，腫瘤約14公分，使用sunitinib') > 0.45);
  assert.ok(L.textSim_('今天講結石的雷射碎石', '攝護腺癌的荷爾蒙治療') < 0.1);
  const prev = '[00:10:00] 第一個個案是七十一歲女性，腫瘤十四公分，侵犯肝臟與大血管，分期 T4M1，使用 sunitinib 四個月後縮小。'.repeat(3);
  const add = prev + '\n[00:40:00] 接下來討論手術前停藥三週、術後二到三週恢復用藥，以及免疫治療是否需要停藥的問題，這是全新的內容。'.repeat(3);
  const r = L.dedupeAgainst_(prev, add);
  assert.ok(r.dropped >= 1 && r.text.includes('停藥三週') && !r.text.includes('七十一歲'));
});

t('空標題刪除、核心重點只留一段並插在 Q&A 之前', () => {
  const types = L.removeEmptyHeadings_([{ type: 'heading_1' }, { type: 'heading_1' }, { type: 'paragraph' }, { type: 'heading_2' }, { type: 'heading_2' }, { type: 'heading_3' }]).map(b => b.type);
  assert.deepStrictEqual(Array.from(types), ['heading_1', 'paragraph']);
  const B = (type, text) => ({ type, text });
  const page = [B('heading_1', 'RCC'), B('paragraph'), B('divider'), B('heading_1', '核心重點 (Key Points)'), B('heading_1', '個案'), B('bulleted_list_item'),
    B('heading_1', '核心重點 (Key Points)'), B('heading_3', 'Take-home message'), B('heading_1', '綜合討論'), B('paragraph'), B('divider'), B('heading_2', 'Q&A 與討論環節'), B('paragraph')];
  const p = L.planKeyPoints_(page);
  assert.strictEqual(p.ok, false);
  assert.deepStrictEqual(Array.from(p.del), [2, 3, 6, 7]);
  assert.strictEqual(p.insertBefore, 11);
  const good = [B('heading_1', 'RCC'), B('paragraph'), B('divider'), B('heading_1', '核心重點 (Key Points)'), B('bulleted_list_item'), B('heading_3', 'Take-home message'),
    B('bulleted_list_item'), B('divider'), B('heading_2', 'Q&A 與討論'), B('paragraph')];
  assert.strictEqual(L.planKeyPoints_(good).ok, true);
  assert.strictEqual(L.planKeyPoints_(good.slice(0, 7)).ok, true);   // 沒有 Q&A：在頁尾也算對
});

t('==螢光筆== 與粗體可以並用，落單的 == 拿掉', () => {
  const rt = JSON.parse(JSON.stringify(L.richText_('一般 ==**renal colic**== 與 ==hematuria== 結束 ==')));
  const colic = rt.find(x => x.text.content === 'renal colic');
  assert.deepStrictEqual(colic.annotations, { bold: true, color: 'yellow_background' });
  assert.deepStrictEqual(rt.find(x => x.text.content === 'hematuria').annotations, { color: 'yellow_background' });
  assert.ok(!rt.some(x => x.text.content.includes('==')));
  assert.ok(!rt.find(x => x.text.content.includes('結束')).annotations, '落單的 == 不會讓後面變色');
});

t('圖像描述 fig → 🖼️ Callout；Markdown 備案也認得', () => {
  const b = JSON.parse(JSON.stringify(L.jsonBlocksToNotion_([{ t: 'fig', x: 'Figure 12-3（p.5）：PSA 與年齡的關係' }])));
  assert.strictEqual(b[0].type, 'callout');
  assert.strictEqual(b[0].callout.icon.emoji, '🖼️');
  assert.ok(b[0].callout.rich_text[0].text.content.startsWith('[圖像描述：Figure 12-3'));
  const md = L.markdownToJsonBlocks_('# 標題\n[圖像描述：流程圖]\n內文');
  assert.strictEqual(md[1].t, 'fig');
  assert.strictEqual(md[1].x, '流程圖');
  assert.ok(L.blocksToText_([{ t: 'fig', x: 'A' }]).includes('[圖像描述：A]'));
});

t('教科書檔名標記', () => {
  assert.ok(L.isBookFileName_('[書] Campbell ch12.pdf'));
  assert.ok(L.isBookFileName_('【教科書】Smith.pdf'));
  assert.ok(L.isBookFileName_('[Textbook] x.pdf'));
  assert.ok(L.isBookFileName_('[paper] x.pdf'));
  assert.ok(!L.isBookFileName_('[腫瘤] 攝護腺癌.pdf'));
  const fm = L.parseFilenameMeta_(L.stripBookMark_('[書][腫瘤] Campbell ch12.pdf'));
  assert.deepStrictEqual(JSON.parse(JSON.stringify(fm.userTags)), ['腫瘤']);
  assert.strictEqual(fm.userTitle, 'Campbell ch12');
});

t('結構導覽：頁碼修正、去掉 Task 字樣', () => {
  const r = JSON.parse(JSON.stringify(L.normalizeBookTasks_([
    { title: 'History', sections: ['Chief complaint'], from_page: 1, to_page: 4 },
    { title: 'Pain Part 1', sections: ['Pain'], from_page: 5, to_page: 5 },
    { title: 'Pain Part 2', sections: ['Pain'], from_page: 5, to_page: 3 },
    { title: 'Task 2：Imaging', sections: ['CT', 'MRI'], from_page: 8, to_page: 12 },
    { title: '', sections: [] },
    { title: 'Appendix', sections: ['Tables'], from_page: 0, to_page: 99 }
  ], 20)));
  assert.deepStrictEqual(r.map(x => x.t), ['History', 'Pain Part 1', 'Pain Part 2', 'Imaging', 'Appendix']);
  assert.deepStrictEqual(r[2], { t: 'Pain Part 2', sec: 'Pain', f: 5, e: 5 });
  assert.strictEqual(r[3].sec, 'CT／MRI');
  assert.deepStrictEqual([r[4].f, r[4].e], [12, 20], '缺起頁接在前一個後面、迄頁不超過總頁數');
});

t('教科書 Task 截斷時拆半', () => {
  const a = L.splitBookTask_({ t: 'X', sec: 'A／B', f: 3, e: 8 });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(a.map(x => [x.f, x.e]))), [[3, 5], [6, 8]]);
  const b = L.splitBookTask_({ t: 'X', sec: 'A／B／C', f: 4, e: 4 });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(b.map(x => x.sec))), ['A／B', 'C']);
  assert.strictEqual(L.splitBookTask_({ t: 'X', sec: 'A', f: 4, e: 4 }), null);
});

t('同一個 H1 不重複；核心重點加螢光筆；補漏區塊', () => {
  const d = L.dropRepeatedH1_([{ t: 'h1', x: '**Chapter 1** Evaluation' }, { t: 'h2', x: 'History' }], 'Chapter 1 evaluation');
  assert.strictEqual(d.blocks[0].t, 'h2');
  assert.strictEqual(d.lastH1, 'Chapter 1 evaluation');
  const d2 = L.dropRepeatedH1_([{ t: 'h1', x: 'Imaging' }, { t: 'p', x: 'a' }], 'Chapter 1');
  assert.strictEqual(d2.blocks.length, 2);
  assert.strictEqual(d2.lastH1, 'Imaging');
  const hl = L.highlightBlocks_([{ t: 'ul', x: '**PSA** ==重要==' }, { t: 'h3', x: '分組' }]);
  assert.strictEqual(hl[0].x, '==**PSA** 重要==');
  assert.strictEqual(hl[1].x, '分組');
  const sup = L.bookSupplementBlocks_([{ t: 'p', x: '**Hematuria** 是…' }],
    [{ term: 'hematuria', note: '已經有了' }, { term: 'Pneumaturia', note: '尿中有氣體' }],
    [{ title: 'Table 1-1', rows: [['A', 'B'], ['1', '2']] }, { title: '只有標題列', rows: [['A']] }]);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(sup.map(b => b.t))), ['h3', 'ul', 'p', 'table']);
  assert.strictEqual(sup[1].x, '==**Pneumaturia**==：尿中有氣體');
  assert.strictEqual(L.bookSupplementBlocks_([], [], []).length, 0);
});

t('教科書 Prompt 變數都有填到', () => {
  const v = { TASK_WORDS: 2000, CATEGORIES: 'a', CHAPTER: 'c', OUTLINE: 'o', N: 1, FROM: 1, TO: 2, SECTIONS: 's', PREV_H1: '', LANGUAGE: 'zh', NOTES: 'n', HIGHLIGHT_RULE: 'h', SEEN_HEADS: '' };
  ['BOOK_OUTLINE', 'BOOK_DETAIL', 'BOOK_CHECK', 'BOOK_KEYPOINTS'].forEach(k => assert.ok(!/\{\{\w+\}\}/.test(L.fill_(L.PROMPTS[k], v)), k));
  ['BOOK_OUTLINE', 'BOOK_CHECK'].forEach(k => assert.ok(L.SCHEMAS[k], k));
  assert.ok(L.SCHEMAS.BLOCKS.properties.blocks.items.properties.t.enum.includes('fig'));
  assert.ok(L.SCHEMAS.BLOCKS.properties.blocks.items.properties.t.enum.includes('warn'));
  assert.ok(L.PROMPTS.BOOK_DETAIL.includes('{{EXTRA_RULES}}'));
  assert.ok(/\[p\.X\]/.test(L.BOOK_CITE_RULE) && L.BOOK_CITE_RULE.includes('需核對原檔'));
  assert.ok(L.BOOK_KIND_RULES.paper.rules.includes('PICO') && L.BOOK_KIND_RULES.paper.kp.includes('是否改變臨床決策'));
  assert.ok(L.BOOK_KIND_RULES.guideline.kp.includes('與前版差異'));
});

t('補充去重：中文 (English) 任一部分寫過、或前面 Task 寫過同一張表就不補', () => {
  const prev = L.seenKeysFromBlocks_([{ t: 'h2', x: '引流導尿管 (Drain Catheters)' }, { t: 'table', rows: [['法國號', '直徑'], ['3', '1'], ['4', '1.33']] }]);
  const sup = L.bookSupplementBlocks_([{ t: 'p', x: '**彎頭導尿管**很好用' }],
    [{ term: 'Drain Catheters', note: '已寫過' }, { term: '彎頭導尿管 (Coudé catheter)', note: '中文寫過' }, { term: '保險套導尿管 (Condom catheters)', note: '新的' }],
    [{ title: 'Table 15.3：French 換算', rows: [['FRENCH', 'DIAMETER'], ['3', '1'], ['4', '1.33']] }, { title: 'Table 15.2：兒童', rows: [['年齡', '號數'], ['新生兒', '6']] }], prev);
  const txt = sup.map(b => b.x || '').join('|');
  assert.ok(txt.includes('保險套導尿管') && !txt.includes('已寫過') && !txt.includes('中文寫過'), txt);
  assert.strictEqual(sup.filter(b => b.t === 'table').length, 1, '同一張表（第一欄相同）不重複');
});

t('考點卡不寫頁碼（pages: false）；Key Points 分組名稱不加螢光筆', () => {
  const q = { facts: [{ item: 'A', content: 'B', pg: 3 }], mcq: [{ q: '題', options: ['x', 'y'], answer: 'A', pg: 2 }], cloze: [{ q: '___', a: '1', pg: 4 }] };
  const on = JSON.stringify(L.quizBlocks_(q));
  const off = JSON.stringify(L.quizBlocks_(q, { pages: false }));
  assert.ok(on.includes('（p.2）') && on.includes('PDF 頁碼'));
  assert.ok(!/p\.\d/.test(off) && !off.includes('PDF 頁碼'), off);
  const hl = L.highlightBlocks_([{ t: 'ul', x: '**腎囊腫 (Renal Cysts)**' }, { t: 'ul', lv: 1, x: '**Bosniak** 分類' }]);
  assert.strictEqual(hl[0].x, '**腎囊腫 (Renal Cysts)**');
  assert.strictEqual(hl[1].x, '==**Bosniak** 分類==');
});

t('臨床警示框：warn → 紅底 ⚠️ Callout；Markdown 備案也認得', () => {
  const nb = L.jsonBlocksToNotion_([{ t: 'warn', x: '⚠️ **疑似尿道損傷**禁止盲目置入導尿管' }]);
  assert.strictEqual(nb.length, 1);
  assert.strictEqual(nb[0].type, 'callout');
  assert.strictEqual(nb[0].callout.color, 'red_background');
  assert.strictEqual(nb[0].callout.icon.emoji, '⚠️');
  assert.ok(!nb[0].callout.rich_text[0].text.content.startsWith('⚠️'));
  assert.ok(nb[0].callout.rich_text.some(r => r.annotations && r.annotations.bold));
  assert.strictEqual(L.blocksToText_([{ t: 'warn', x: 'A' }]), '⚠️ A');
  const md = L.markdownToJsonBlocks_ ? L.markdownToJsonBlocks_('> ⚠️ 急症\n> 一般引述') : null;
  if (md) assert.strictEqual(md.map(b => b.t).join(), 'warn,quote');
});

t('文件類型標記：教科書／論文／指引', () => {
  assert.strictEqual(L.bookKindFromName_('[書] Campbell ch12.pdf'), 'textbook');
  assert.strictEqual(L.bookKindFromName_('[Paper] NEJM 2024.pdf'), 'paper');
  assert.strictEqual(L.bookKindFromName_('【指引】EAU prostate.pdf'), 'guideline');
  assert.strictEqual(L.bookKindFromName_('攝護腺癌.pdf'), '');
  assert.strictEqual(L.stripBookMark_('[guideline] AUA BPH.pdf'), 'AUA BPH.pdf');
});

t('inflate 解得開 zlib（固定、動態、未壓縮區塊）', () => {
  const zlib = require('zlib');
  const text = Buffer.from('3 0 4 70 << /Type /Page /Parent 2 0 R >>\n'.repeat(50) + Array.from({ length: 3000 }, (_, i) => String.fromCharCode(i * 7 % 256)).join(''), 'latin1');
  [zlib.deflateSync(text), zlib.deflateSync(text, { level: 0 }), zlib.deflateSync(Buffer.from('ab'), { strategy: zlib.constants.Z_FIXED })].forEach((z, i) => {
    const out = L.inflate_(Array.from(z).map(b => (b > 127 ? b - 256 : b)));   // Apps Script 的位元組是有號的
    const want = i === 2 ? Buffer.from('ab') : text;
    assert.strictEqual(Buffer.from(out).toString('latin1'), want.toString('latin1'));
  });
  assert.throws(() => L.inflate_([0x78, 0x9c, 0x01]));
});

t('PDF 內嵌圖片：頁碼、Form 裡的圖、排除 CMYK／logo／小圖示，物件串流也讀得到', () => {
  const { makeTestPdf } = require('./testpdf.js');
  [false, true].forEach(compress => {
    const pdf = makeTestPdf({ compress: compress });
    const r = JSON.parse(JSON.stringify(L.pdfImageIndex_(pdf.latin1)));
    assert.strictEqual(r.pages, 3, compress ? '物件串流' : '一般');
    assert.deepStrictEqual(r.images.map(x => [x.p, x.w, x.h]), [[1, 800, 600], [3, 400, 300]]);
    const big = pdf.buf.slice(r.images[0].o, r.images[0].o + r.images[0].l);
    assert.ok(big.equals(pdf.jpegs.big), '位移與長度正確');
    const form = pdf.buf.slice(r.images[1].o, r.images[1].o + r.images[1].l);
    assert.ok(form.equals(pdf.jpegs.inForm), '間接長度也正確');
  });
  assert.deepStrictEqual(JSON.parse(JSON.stringify(L.pdfImageIndex_('not a pdf'))), { pages: 0, images: [] });
});

t('圖片插在對應的圖像描述後面', () => {
  const r = JSON.parse(JSON.stringify(L.interleaveImages_([
    { t: 'h2', x: 'A' }, { t: 'fig', x: 'Fig 1', pg: 5 }, { t: 'p', x: 'b' }, { t: 'fig', x: 'Fig 2', pg: 5 }, { t: 'fig', x: '沒有圖', pg: 9 }
  ], [{ k: 0, p: 5 }, { k: 1, p: 5 }, { k: 2, p: 5 }, { k: 3, p: 6 }])));
  assert.deepStrictEqual(r.blocks.map(b => b.t === 'img' ? 'img' + b.k : b.t), ['h2', 'fig', 'img0', 'p', 'fig', 'img1', 'img2', 'fig', 'img3']);
  assert.deepStrictEqual(r.used, [0, 1, 2, 3]);
  const raw = JSON.parse(JSON.stringify(L.jsonBlocksToNotion_([{ t: 'raw', block: { object: 'block', type: 'image', image: {} } }, { t: 'img', k: 1 }])));
  assert.deepStrictEqual(raw.map(b => b.type), ['image'], 'raw 原樣輸出、沒換成圖片的 img 忽略');
});

t('章節配對既有分頁', () => {
  const pages = [{ id: 'a', title: 'Chapter 11 Urinary Tract Infections' }, { id: 'b', title: '12. Evaluation of the Urologic Patient' }, { id: 'c', title: 'Benign Prostatic Hyperplasia' }];
  assert.strictEqual(L.matchChapterPage_(pages, 12, 'Evaluation of the Urologic Patient: History and Physical').id, 'b');
  assert.strictEqual(L.matchChapterPage_(pages, 0, 'Chapter 11: Infections of the Urinary Tract').id, 'a');
  assert.strictEqual(L.matchChapterPage_(pages, 0, 'Benign prostatic hyperplasia — evaluation').id, 'c');
  assert.strictEqual(L.matchChapterPage_(pages, 13, 'Urinary Tract Infections'), null, '章號不同不算');
  assert.strictEqual(L.matchChapterPage_(pages, 0, 'Kidney transplantation'), null);
  assert.strictEqual(L.chapterNo_('第 12 章 泌尿評估'), 12);
});

t('實際命名：Chapter (9).pdf、Ch 9 : 標題、書／學會／研究類型頁、圖檔名', () => {
  assert.strictEqual(L.chapterNo_('Chapter (9).pdf'), 9);
  assert.strictEqual(L.chapterNo_('Ch 120 : Aging and Geriatric Urology'), 120);
  const ch = [{ id: 'a', title: 'Ch 12 : Fundamentals of Intraoperative Patient Safety' }, { id: 'b', title: 'Ch 120 : Aging and Geriatric Urology' }, { id: 'c', title: 'Campbell Urology PDF 檔' }];
  assert.strictEqual(L.matchChapterPage_(ch, 12, 'whatever').id, 'a');
  assert.strictEqual(L.matchChapterPage_(ch, 120, '').id, 'b');
  const top = [{ id: 'cu', title: 'Campbell Urology' }, { id: 'sm', title: 'Smith’s general urology' }, { id: 'ox', title: 'Oxford handbook of urology' },
    { id: 'eau', title: 'EAU guideline' }, { id: 'aua', title: 'AUA guideline' }, { id: 'rct', title: 'Phase III Randomized Controlled Trials (RCTs)' }, { id: 'ma', title: 'Meta-analysis / Systematic Reviews' }];
  assert.strictEqual(L.matchContainerPage_(top, 'Campbell-Walsh-Wein Urology').id, 'cu');
  assert.strictEqual(L.matchContainerPage_(top, "Smith & Tanagho's General Urology").id, 'sm');
  assert.strictEqual(L.matchContainerPage_(top, 'EAU').id, 'eau');
  assert.strictEqual(L.matchContainerPage_(top, 'Randomized Controlled Trial').id, 'rct');
  assert.strictEqual(L.matchContainerPage_(top, 'Meta-analysis / Systematic Review').id, 'ma');
  assert.strictEqual(L.matchContainerPage_(top, 'Cohort Study'), null);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(L.imageFileInfo_('p8_img0.jpeg'))), { p: 8, k: 0, mime: 'image/jpeg' });
  assert.strictEqual(L.imageFileInfo_('p3_img1.PNG').mime, 'image/png');
  assert.strictEqual(L.imageFileInfo_('cover.jpg'), null);
});

t('投影片：簡報檔判斷與 [投影片] 標記', () => {
  assert.ok(L.isPresentationFile_('課程.pptx', ''));
  assert.ok(L.isPresentationFile_('old.PPT', ''));
  assert.ok(L.isPresentationFile_('無副檔名', 'application/vnd.google-apps.presentation'));
  assert.ok(!L.isPresentationFile_('講義.pdf', 'application/pdf'));
  assert.strictEqual(L.bookKindFromName_('[投影片] 攝護腺癌.pdf'), 'slides');
  assert.strictEqual(L.bookKindFromName_('【slides】BPH.pdf'), 'slides');
  assert.strictEqual(L.stripBookMark_('[投影片] 攝護腺癌.pdf'), '攝護腺癌.pdf');
  assert.strictEqual(L.normBookKind_('slides'), 'slides');
});

t('h2 加頁碼標記（BOOK_PAGE_TAGS）', () => {
  const r = JSON.parse(JSON.stringify(L.addPageTags_([{ t: 'h1', x: 'Ch' }, { t: 'h2', x: 'History' }, { t: 'h2', x: 'CT（p.3）' }, { t: 'h3', x: 'x' }], 5, 9)));
  assert.deepStrictEqual(r.map(b => b.x), ['Ch', 'History（p.5–9）', 'CT（p.3）', 'x']);
  assert.strictEqual(L.addPageTags_([{ t: 'h2', x: 'A' }], 4, 4)[0].x, 'A（p.4）');
});

t('考點卡：必背表、單選題與填空卡的答案收在 toggle', () => {
  const quiz = {
    facts: [{ item: 'NMIBC 高風險', content: 'T1 high grade、CIS', pg: 7 }, { item: '', content: '空的不收' }],
    mcq: [{ q: '65 歲男性血尿，下一步？', options: ['UA', 'CT urography', 'MRI', 'PSA', 'KUB'], answer: 'B', explanation: '原文建議 CTU', pg: 3 },
      { q: '選項不夠', options: ['A'], answer: 'A' }],
    cloze: [{ q: 'BCG 誘導治療每週一次共 ___ 週', a: '6', pg: 12 }]
  };
  const b = JSON.parse(JSON.stringify(L.quizBlocks_(quiz)));
  assert.deepStrictEqual(b.map(x => x.t), ['h1', 'h2', 'table', 'h2', 'p', 'ul', 'ul', 'ul', 'ul', 'ul', 'toggle', 'h2', 'toggle']);
  assert.strictEqual(b[0].x, '🧠 考點卡');
  assert.deepStrictEqual(b[2].rows, [['項目', '內容', 'PDF 頁碼'], ['NMIBC 高風險', 'T1 high grade、CIS', 'p.7']]);
  assert.ok(b[4].x.includes('（p.3）') && b[5].x === 'A. UA' && b[9].x === 'E. KUB');
  assert.ok(!JSON.stringify(b.slice(0, 10)).includes('原文建議 CTU'), '答案不在題目外面');
  assert.strictEqual(b[10].kids[0].x, '**B**　原文建議 CTU');
  assert.ok(b[12].x.includes('___') && b[12].kids[0].x === '6');
  const n = JSON.parse(JSON.stringify(L.jsonBlocksToNotion_(b)));
  const tg = n.filter(x => x.type === 'toggle');
  assert.strictEqual(tg.length, 2);
  assert.strictEqual(tg[0].toggle.children[0].type, 'paragraph', '答案是 toggle 的子區塊');
  assert.strictEqual(L.quizBlocks_({}).length, 0);
});

t('Anki CSV：題目;答案;出處，分號與引號要包起來', () => {
  const csv = L.ankiCsv_([{ q: 'BCG 每週 ___ 次', a: '1', pg: 12 }, { q: 'A;B 是 "什麼"', a: 'x', pg: 0 }, { q: '', a: '空的' }], 'Ch 130');
  assert.strictEqual(csv, 'BCG 每週 ___ 次;1;Ch 130 p.12\n"A;B 是 ""什麼""";x;Ch 130\n');
  assert.strictEqual(L.ankiCsv_([], 'Ch 1'), '');
});

t('考點卡 Prompt 變數都有填到', () => {
  const p = L.fill_(L.PROMPTS.BOOK_QUIZ, { KIND_NAME: '教科書', CHAPTER: 'c', MCQ: 10, CLOZE: 20, LANGUAGE: 'zh' });
  assert.ok(!/\{\{\w+\}\}/.test(p) && p.includes('10 題單選題') && p.includes('20 張填空卡'));
  assert.ok(L.SCHEMAS.BOOK_QUIZ.properties.mcq);
});

t('題庫試算表：考點卡轉成題目與必背列，同一題 id 相同', () => {
  const meta = { chapter: 130, chapterTitle: 'Bladder Cancer', tags: ['腫瘤'], source: 'Campbell-Walsh-Wein Urology', date: '2026-12-03' };
  const quiz = {
    facts: [{ item: 'BCG 誘導', content: '每週 1 次 × 6 週', pg: 5 }, { item: '', content: '空的' }],
    mcq: [{ q: '血尿下一步？', options: ['A. UA', 'CTU', 'MRI', 'PSA', 'KUB'], answer: 'b', explanation: '原文建議 CTU', pg: 3 }, { q: '缺選項', options: [], answer: 'A' }],
    cloze: [{ q: 'BCG 誘導 ___ 週', a: '6', pg: 1 }]
  };
  const r = L.studyQuizRows_(quiz, meta);
  const H = L.STUDY_QUIZ_HEADERS;
  assert.strictEqual(r.questions.length, 2);
  r.questions.forEach(row => assert.strictEqual(row.length, H['題目'].length));
  const m = r.questions[0];
  assert.strictEqual(m[1], 'mcq');
  assert.deepStrictEqual(JSON.parse(m[6]), ['UA', 'CTU', 'MRI', 'PSA', 'KUB'], '選項去掉 A. 編號');
  assert.strictEqual(m[7], 'B', '答案統一成大寫字母');
  assert.strictEqual(m[12], '啟用');
  assert.ok(/^ch130-[0-9a-f]{8}$/.test(m[0]));
  assert.strictEqual(L.studyQuizRows_(quiz, meta).questions[0][0], m[0], '重跑 id 一樣');
  assert.strictEqual(L.studyQuestionId_(130, 'x', '血尿下一步？ '), m[0], '空白不影響 id');
  assert.strictEqual(r.questions[1][1], 'cloze');
  assert.strictEqual(r.facts.length, 1);
  assert.deepStrictEqual(Array.from(r.facts[0]), [130, 'BCG 誘導', '每週 1 次 × 6 週', 5, 'Campbell-Walsh-Wein Urology']);
  assert.ok(/^s[0-9a-f]{6}-/.test(L.studyQuestionId_(0, 'EAU guideline', 'q')), '沒有章號用來源');
});

t('題庫試算表：同 id 覆蓋並保留建立日期與狀態', () => {
  const old = [['a', 'mcq', '舊題', '2026-01-01', '暫停'], ['b', 'mcq', 'B', '2026-01-01', '啟用']];
  const out = L.studyMergeRows_(old, [['a', 'mcq', '新題', '2026-12-03', '啟用'], ['c', 'mcq', 'C', '2026-12-03', '啟用']], r => r[0], [3, 4]);
  assert.deepStrictEqual(out.map(r => Array.from(r)), [['a', 'mcq', '新題', '2026-01-01', '暫停'], ['b', 'mcq', 'B', '2026-01-01', '啟用'], ['c', 'mcq', 'C', '2026-12-03', '啟用']]);
});

t('補強：螢光筆跨段套用、保留連結與原有樣式、已經是同樣式就不動', () => {
  const R = (t, ann, link) => ({ type: 'text', plain_text: t, href: link || null, text: { content: t, link: link ? { url: link } : null }, annotations: Object.assign({ bold: false, color: 'default' }, ann || {}) });
  const items = [R('前文 習'), R('慣（Habits）', { bold: true }, 'https://x'), R(' 後文')].map(L.rtClean_);
  const out = JSON.parse(JSON.stringify(L.rtApplyRange_(items, 3, 13, { color: 'yellow_background' })));
  assert.strictEqual(out.map(x => x.text.content).join(''), '前文 習慣（Habits） 後文', '文字一字不變');
  assert.deepStrictEqual(out.filter(x => x.annotations.color === 'yellow_background').map(x => x.text.content), ['習', '慣（Habits）']);
  assert.ok(out[2].text.link && out[2].annotations.bold, '連結與粗體保留');
  assert.strictEqual(L.rtApplyRange_(out, 3, 13, { color: 'yellow_background' }), out, '已經是同樣式：原樣回傳');
});

t('補強：**字** 變真粗體、落單的 ** 拿掉', () => {
  const r = JSON.parse(JSON.stringify(L.fixMarkdownRt_([L.rtClean_({ type: 'text', plain_text: '', text: { content: '**習慣**的養成 *Bloom**' }, annotations: {} })])));
  assert.deepStrictEqual(r.map(x => [x.text.content, !!x.annotations.bold]), [['習慣', true], ['的養成 *Bloom', false]]);
});

t('補強：頁面狀態判斷（人工整理過 vs 草稿）', () => {
  const rt = (t, c) => ({ plain_text: t, annotations: { color: c || 'default' } });
  assert.ok(L.pageStats_([{ type: 'image', rt: [] }]).finished, '有圖片＝整理過');
  assert.ok(L.pageStats_([{ type: 'paragraph', rt: [rt('a', 'yellow_background'), rt('b', 'red_background'), rt('c', 'yellow_background')] }]).finished, '3 段螢光筆＝整理過');
  const d = L.pageStats_([{ type: 'paragraph', rt: [rt('a', 'yellow_background'), rt('文字')] }, { type: 'heading_2', rt: [rt('核心重點 (Key Points)')] }]);
  assert.ok(!d.finished && d.hasKP && !d.hasQuiz, '1 段螢光筆＝草稿；有核心重點');
  assert.ok(!L.pageStats_([{ type: 'paragraph', rt: [rt('x', 'red')] }]).finished, '文字顏色（不是底色）不算螢光筆');
});

t('補強計畫：只加不刪，再跑一次不會重複改（可以中斷後接續）', () => {
  const R = t => ({ type: 'text', plain_text: t, href: null, text: { content: t, link: null }, annotations: { bold: false, color: 'default' } });
  const flat = [
    { id: 'h', type: 'heading_2', parent: 'P', rt: [R('個人發展')] },
    { id: 'p', type: 'paragraph', parent: 'P', rt: [R('**倦怠（Burnout）**很常見，倦怠（Burnout）')] },
    { id: 'f', type: 'bulleted_list_item', parent: 'P', rt: [R('Bloom [圖像描述：金字塔]')] },
    { id: 'k', type: 'heading_2', parent: 'P', rt: [R('核心重點 (Key Points)')] },
    { id: 'kp', type: 'bulleted_list_item', parent: 'P', rt: [R('KP 一')] }
  ];
  const dg = L.enhanceDigest_(flat, 0);
  assert.ok(dg.text.includes('## 〔S1〕個人發展') && dg.text.includes('〔F1〕Bloom'), '全文帶編號');
  const an = L.enhanceAnalysis_({ bold: ['倦怠（Burnout）'], figs: [{ i: 1, pg: 4 }], sections: [{ i: 1, from: 2, to: 3 }, { i: 2, from: 9, to: 9 }] }, dg);
  an.bold = ['倦怠（Burnout）'];
  const opt = { fixMd: true, hlKP: true, tags: true };
  const plan = JSON.parse(JSON.stringify(L.planEnhance_(flat, an, opt)));
  assert.deepStrictEqual(plan.updates.map(u => u.id), ['h', 'p', 'kp']);
  assert.strictEqual(plan.updates[0].rt.map(x => x.text.content).join(''), '個人發展（p.2–3）');
  assert.ok(!plan.updates.some(u => u.id === 'k'), '核心重點標題不加頁碼');
  assert.deepStrictEqual(plan.figs, [{ id: 'f', parent: 'P', pg: 4, hasImg: false }]);
  plan.updates.forEach(u => u.rt.forEach(r => assert.ok(!('plain_text' in r) && !('href' in r))));
  // 套用之後再規劃一次：沒有要改的
  const applied = flat.map(b => { const u = plan.updates.find(x => x.id === b.id); return u ? Object.assign({}, b, { rt: u.rt.map(r => Object.assign({ plain_text: r.text.content }, r)) }) : b; });
  applied.splice(3, 0, { id: 'img', type: 'image', parent: 'P', rt: [] });
  const again = L.planEnhance_(applied, an, opt);
  assert.strictEqual(again.updates.length, 0, '第二次不重複改');
  assert.strictEqual(again.figs[0].hasImg, true, '圖已經貼過就不再貼');
  assert.strictEqual(L.assignFigImages_(again.figs, [{ k: 0, p: 4 }]).length, 0);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(L.assignFigImages_(plan.figs, [{ k: 0, p: 4 }, { k: 1, p: 4 }, { k: 2, p: 5 }]).map(a => a.ks))), [[0, 1]], '沒有描述的頁不貼');
});

t('補強：原文粗體合併（重複只算一次、筆記找得到才算原有、找不到就要補）', () => {
  const m = JSON.parse(JSON.stringify(L.mergeBold_([
    { term: 'Burnout', pg: 2, note_text: '倦怠（Burnout）', note: '' },
    { term: 'burnout', pg: 5, note_text: '倦怠（Burnout）', note: '' },
    { term: 'Moral injury', pg: 3, note_text: '道德損傷', note: '' },          // 筆記裡沒有這個字串 → AI 說錯了，也要補
    { term: 'TeamSTEPPS', pg: 4, note_text: '', note: '團隊合作訓練架構' }
  ], '近年倦怠（Burnout）上升')));
  assert.strictEqual(m.total, 3);
  assert.deepStrictEqual(m.bold, ['倦怠（Burnout）']);
  assert.deepStrictEqual(m.missing.map(x => [x.term, x.pg]), [['Moral injury', 3], ['TeamSTEPPS', 4]]);
  assert.strictEqual(m.missing[0].note, '道德損傷', '沒有 note 時至少留下 AI 給的對應文字');
});

t('補強：漏掉的粗體插在對應小節最後、漏掉的 Key Points 插在核心重點最後、已插過不重複', () => {
  const R = t => ({ type: 'text', plain_text: t, text: { content: t }, annotations: {} });
  const B = (id, type, t, parent) => ({ id, type, parent: parent || 'P', rt: t == null ? [] : [R(t)] });
  const flat = [
    B('h1', 'heading_1', '章'), B('s1', 'heading_2', '個人發展'), B('a', 'paragraph', '內容 A'), B('a1', 'bulleted_list_item', '子項', 'a'),
    B('s2', 'heading_2', '溝通'), B('b', 'paragraph', '內容 B'), B('h3', 'heading_3', '細項'), B('b2', 'paragraph', '內容 B2'),
    B('k', 'heading_2', '核心重點 (Key Points)'), B('k1', 'bulleted_list_item', '舊的一點'), B('q', 'heading_1', '🧠 考點卡')
  ];
  const dg = L.enhanceDigest_(flat, 0);
  const an = L.enhanceAnalysis_({ kp_total: 5, kp_missing: ['**倦怠**與自殺意念相關', '舊的一點'], sections: [{ i: 1, from: 1, to: 3 }, { i: 2, from: 4, to: 6 }] }, dg);
  an.boldMissing = [{ term: 'Habit', pg: 2, note: '三週養成' }, { term: 'SBAR', pg: 5, note: '溝通格式' }, { term: 'X', pg: 0, note: '沒有頁碼' }, { term: '內容 A', pg: 1, note: '已經有' }];
  const r = JSON.parse(JSON.stringify(L.planInsertions_(flat, 'P', an)));
  assert.deepStrictEqual(r.groups.map(g => [g.after, g.blocks.length]), [['a', 1], ['b2', 1], ['k1', 1]], '小節最後（h3 不算小節結束）；子區塊不算');
  assert.ok(r.groups[0].blocks[0].x.startsWith('📌 ==**Habit**==：三週養成（p.2）'));
  assert.strictEqual(r.groups[2].blocks[0].x, '📌 ==**倦怠**與自殺意念相關==', '核心重點整段螢光筆');
  assert.strictEqual(r.kpPlaced, 1, '已經寫在頁面上的 Key Point 不重複補');
  assert.deepStrictEqual(r.leftover.map(x => x.term), ['X'], '沒有頁碼的放頁尾');
  // 插進去之後再規劃一次：什麼都不插
  const after = flat.concat([B('n1', 'bulleted_list_item', '📌 Habit：三週養成'), B('n2', 'bulleted_list_item', '📌 SBAR：溝通格式'), B('n3', 'bulleted_list_item', '📌 X'), B('n4', 'bulleted_list_item', '倦怠與自殺意念相關')]);
  const again = L.planInsertions_(after, 'P', an);
  assert.strictEqual(again.groups.length + again.leftover.length + again.kpPlaced, 0);
});

t('補強：頁面最後的完整性檢查與補充', () => {
  const b = JSON.parse(JSON.stringify(L.enhanceSupplementBlocks_({ tables: [], issues: [{ quote: '倦怠率 40%', reason: '原文 50%' }] },
    [{ x: '📌 ==**X**==' }], { boldTotal: 30, boldHad: 22, boldAdded: 8, kpTotal: 6, kpAdded: 2 })));
  assert.deepStrictEqual(b.map(x => x.t), ['divider', 'h2', 'p', 'ul', 'h3', 'ul']);
  assert.ok(b[2].x.includes('原文粗體 30 個 → 筆記原有 22 個') && b[2].x.includes('補上 8 個') && b[2].x.includes('框格 6 點 → 補上 2 點'));
  assert.strictEqual(b[5].x, '「倦怠率 40%」：原文 50%');
  assert.strictEqual(L.enhanceSupplementBlocks_({}, [], null).length, 0);
});


t('補強 Prompt 變數都有填到', () => {
  const p = L.fill_(L.PROMPTS.BOOK_ENHANCE, { KIND_NAME: '教科書', CHAPTER: 'c', LANGUAGE: 'zh', NOTES: 'n' });
  assert.ok(!/\{\{\w+\}\}/.test(p) && L.SCHEMAS.BOOK_ENHANCE.properties.issues);
});

t('嚴格章節配對：章號與章名都要對（跨書搜尋用）', () => {
  const camp = [{ id: 'c15', title: 'Ch 15 : Lower Urinary Tract Catheterization' }, { id: 'c150', title: 'Ch 150 : Evaluation and Nonsurgical Management of BPH' }];
  const hin = [{ id: 'h15', title: 'Ch 15 : Radical Cystectomy' }, { id: 'h16', title: 'Ch 16' }];
  assert.strictEqual(L.strongChapterMatch_(camp, 15, 'Lower Urinary Tract Catheterization').id, 'c15');
  assert.strictEqual(L.strongChapterMatch_(hin, 15, 'Lower Urinary Tract Catheterization'), null, '同章號、不同章名不算');
  assert.strictEqual(L.strongChapterMatch_(hin, 16, 'Whatever').id, 'h16', '分頁只有章號時章號相同就算');
  assert.strictEqual(L.strongChapterMatch_(camp, 0, 'Lower urinary tract catheterization').id, 'c15', '沒有章號時標題要很像');
});

t('舊筆記涵蓋率（決定補強或重做）', () => {
  const an = { kpTotal: 10, kpMissing: ['French size 越大管徑越大', '血尿用 three-way catheter', '已經寫在頁面上的一點'], boldTotal: 18, bold: Array(5).fill('x') };
  const cv = JSON.parse(JSON.stringify(L.enhanceCoverage_(an, '……已經寫在頁面上的一點……')));
  assert.deepStrictEqual([cv.kpHad, cv.kpTotal, cv.boldHad, cv.boldTotal], [8, 10, 5, 18], 'AI 說漏、但頁面上找得到的不算漏');
  assert.ok(Math.abs(cv.min - 5 / 18) < 1e-9, '取 Key Points 與粗體涵蓋率較低的');
  assert.strictEqual(L.enhanceCoverage_({}, '').min, 1, '原文沒有框格、沒有粗體：不判定為簡略');
});

t('課程類型判斷與 Notion 選單對應', () => {
  assert.strictEqual(L.lectureTypeFromText_('20261205 VS lecture 攝護腺癌'), 'vs');
  assert.strictEqual(L.lectureTypeFromText_('Journal reading：NEJM 2026'), 'journal');
  assert.strictEqual(L.lectureTypeFromText_('Book reading AUA update'), 'book');
  assert.strictEqual(L.lectureTypeFromText_('114 年七院聯合討論會'), 'seven');
  assert.strictEqual(L.lectureTypeFromText_('BPH 新藥'), '');
  assert.strictEqual(L.normLectureType_('VS'), 'vs');
  assert.strictEqual(L.normLectureType_('亂寫'), '');
  assert.strictEqual(L.matchOption_('陳致豪醫師', ['曾文歆', '陳致豪']), '陳致豪');
  assert.strictEqual(L.matchOption_('排尿障礙與婦女泌尿', ['腫瘤', '功能泌尿'], { '排尿障礙與婦女泌尿': ['功能泌尿'] }), '功能泌尿');
  assert.strictEqual(L.matchOption_('王小明醫師', ['陳致豪']), '');
  assert.strictEqual(L.matchOption_('腫瘤', []), '');
});

t('自動偵測筆記分類：標題底下的頁面、挑資料庫、和手動分類合併', () => {
  const items = [{ kind: 'h', level: 2, text: '一般性作業' }, { kind: 'page', id: 'p0', title: 'Clerk注意事項' },
    { kind: 'h', level: 2, text: '教學相關事務' }, { kind: 'page', id: 'p1', title: 'VS lecture' }, { kind: 'page', id: 'p2', title: '🩺 南區月會' }, { kind: 'db', id: 'd3', title: 'Special Case' },
    { kind: 'h', level: 3, text: '小標' }, { kind: 'page', id: 'p4', title: '總醫師教學' },
    { kind: 'h', level: 1, text: '住院醫師工作規範' }, { kind: 'page', id: 'p5', title: '值班check list' }];
  assert.deepStrictEqual(Array.from(L.pickUnderHeading_(items, '教學相關事務').map(x => x.id)), ['p1', 'p2', 'd3', 'p4'], '到下一個同級或更大的標題為止（小標不算）');
  assert.strictEqual(L.pickUnderHeading_(items, '').length, 6, '沒填標題＝全部');
  assert.strictEqual(L.chooseRouteDb_('VS lecture', [{ id: 'x', title: 'VS lecture' }]), 'x');
  assert.strictEqual(L.chooseRouteDb_('Journal reading', [{ id: 'a', title: 'AUA videos' }, { id: 'j', title: 'Journal' }]), 'j');
  assert.strictEqual(L.chooseRouteDb_('Book reading', [{ id: 'a', title: '' }, { id: 'b', title: '' }]), '');
  assert.strictEqual(L.autoRouteKey_('🩺 南區月會'), L.autoRouteKey_('南區月會'), '代碼固定、不受表情符號影響');
  const m = L.mergeRoutes_([{ key: 'vs', name: 'VS lecture', ids: { dept: 'db' } }],
    [{ name: 'VS lecture', ids: { dept: 'p1' } }, { name: '🩺 南區月會', ids: { dept: 'p2' } }, { name: '泌尿醫學知識庫', ids: { dept: 'k' } }], ['泌尿醫學知識庫']);
  assert.deepStrictEqual(Array.from(m.map(x => x.name)), ['VS lecture', '🩺 南區月會'], '同名以手動為準；關掉的不用');
  assert.strictEqual(m[0].ids.dept, 'db');
  assert.ok(m[1].auto && m[1].words === '南區月會' && /^a/.test(m[1].key), '自動分類：關鍵字＝頁面名稱');
});

t('研究論文頁：Notion 區塊轉成網頁用的 JSON', () => {
  const rt = (s, x) => [Object.assign({ plain_text: s, annotations: {} }, x || {})];
  const out = L.notionToDoc_([
    { type: 'heading_2', heading_2: { rich_text: rt('IRB 送審') } },
    { type: 'paragraph', paragraph: { rich_text: [{ plain_text: '看', annotations: {} }, { plain_text: '官網', annotations: { bold: true }, href: 'https://example.org/irb' }, { plain_text: 'x', annotations: {}, href: 'javascript:alert(1)' }] } },
    { type: 'bulleted_list_item', bulleted_list_item: { rich_text: rt('計畫書') }, _kids: [{ type: 'bulleted_list_item', bulleted_list_item: { rich_text: rt('背景') } }] },
    { type: 'to_do', to_do: { rich_text: rt('訓練時數'), checked: true } },
    { type: 'callout', callout: { rich_text: rt('提醒'), icon: { emoji: '💡' } } },
    { type: 'child_page', id: 'abcd-ef', child_page: { title: '論文寫作' } },
    { type: 'column_list', column_list: {}, _kids: [{ type: 'column', column: {}, _kids: [{ type: 'paragraph', paragraph: { rich_text: rt('左欄') } }] }] },
    { type: 'table', table: { has_column_header: true }, _kids: [{ type: 'table_row', table_row: { cells: [rt('文件'), rt('簽名')] } }, { type: 'table_row', table_row: { cells: [rt('聲明書'), rt('要')] } }] },
    { type: 'image', image: { type: 'external', external: { url: 'https://example.org/a.png' }, caption: [] } },
    { type: 'divider', divider: {} },
    { type: 'unsupported', unsupported: {} },
    { type: 'paragraph', archived: true, paragraph: { rich_text: rt('刪掉的') } }
  ]);
  const types = out.map(x => x.t).join(',');
  assert.strictEqual(types, 'h2,p,ul,todo,co,page,p,table,img,hr');
  assert.strictEqual(out[1].r[1].b, 1);
  assert.strictEqual(out[1].r[1].h, 'https://example.org/irb');
  assert.ok(!out[1].r[2].h, '只留 http(s) 連結');
  assert.strictEqual(out[2].k[0].r[0].s, '背景');
  assert.strictEqual(out[3].ck, 1);
  assert.strictEqual(out[4].ic, '💡');
  assert.strictEqual(out[5].id, 'abcdef');
  assert.strictEqual(out[6].r[0].s, '左欄', '欄位攤平');
  assert.deepStrictEqual(JSON.parse(JSON.stringify(out[7].rows)), [['文件', '簽名'], ['聲明書', '要']]);
});

t('筆記清單：兩個 workspace 合成一筆、處理紀錄補上教科書、失敗只給本人與管理員', () => {
  const A = 'a'.repeat(32), B = 'b'.repeat(32), C = 'c'.repeat(32), D = 'd'.repeat(32);
  const rows = [{ id: A, k: 'main', title: 'BPH 新藥', date: '2026-12-05', made: '2026-12-05T10:00', speaker: '甲', tags: '', type: '', url: 'https://n.so/x-' + A },
    { id: B, k: 'dept', title: 'BPH  新藥', date: '2026-12-05', made: '2026-12-05T10:01', speaker: '', tags: '功能泌尿', type: 'VS lecture', url: 'https://n.so/x-' + B }];
  const hist = [{ at: Date.UTC(2026, 11, 6), m: 'me@x', n: 'ch12.pdf', t: 'Ch 12', k: 'textbook', d: '', u: { main: 'https://n.so/' + C, dept: 'https://n.so/' + D } },
    { at: 3, m: 'me@x', n: 'bph.m4a', t: '改過的標題', k: 'audio', d: '2026-12-05', u: { dept: 'https://n.so/x-' + B } },
    { at: 2, m: 'other@x', n: 'bad.m4a', f: 1 }, { at: 1, m: 'me@x', n: 'ch12.pdf', f: 1 }];
  const run = o => JSON.parse(JSON.stringify(L.mergeNotes_(rows.filter(r => o.admin || r.k === 'dept'), hist, o)));
  const me = run({ email: 'me@x', admin: false, see: k => k === 'dept' });
  assert.deepStrictEqual(me.items.map(x => x.title), ['Ch 12', 'BPH  新藥'], '新的在前；標題改過的用頁面 ID 對到同一筆');
  assert.ok(me.items.every(x => !x.links.main) && me.items[1].mine && me.items[1].kind === 'audio', '一般人看不到 main 的連結');
  assert.deepStrictEqual(me.failed, [], '別人的失敗不給看；重跑成功的不再列失敗');
  const ad = run({ email: 'boss@x', admin: true, see: () => true });
  assert.strictEqual(ad.items.length, 2);
  assert.ok(ad.items[1].links.main && ad.items[1].links.dept && ad.items[1].speaker === '甲' && ad.items[1].type === 'VS lecture', '兩邊合成一筆、欄位互補');
  assert.deepStrictEqual(ad.failed.map(x => x.name), ['bad.m4a']);
  assert.deepStrictEqual(run({ email: 'me@x', admin: false, see: k => k === 'dept', q: 'bph' }).items.map(x => x.title), ['BPH  新藥'], '搜尋時處理紀錄也要符合');
});

t('PNG 類內嵌圖片（投影片常見）：濾鏡、透明遮罩、調色盤都還原正確，轉出的 PNG 有效', () => {
  const zlib = require('zlib');
  const pdf = require('./testpdf.js').makeSlidePdf();
  const r = L.pdfImageIndex_(pdf.latin1);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.images.map(x => [x.p, x.w, x.h, x.mime || 'jpg']))), [[1, 200, 160, 'image/png'], [2, 200, 160, 'image/png'], [3, 400, 300, 'jpg']]);
  const cut = o => pdf.buf.subarray(o.o, o.o + o.l);
  const signed = b => Array.from(b).map(x => (x > 127 ? x - 256 : x));   // Apps Script 的位元組是有號的
  const png = (im, edge) => {
    const z = JSON.parse(JSON.stringify(im.z));                          // 索引會存成 JSON 再讀回來
    const out = Buffer.from(L.pdfFlatePng_(signed(cut(im)), z, z.m ? signed(cut(z.m)) : null, edge, u => signed(zlib.deflateRawSync(u))));
    assert.strictEqual(out.slice(1, 4).toString(), 'PNG');
    const w = out.readUInt32BE(16);
    const h = out.readUInt32BE(20);
    const len = out.readUInt32BE(33);
    if (zlib.crc32) assert.strictEqual(out.readUInt32BE(41 + len), zlib.crc32(out.subarray(37, 41 + len)), 'CRC');
    const raw = zlib.inflateSync(out.subarray(41, 41 + len));            // 同時檢查 adler32
    const px = (x, y) => [0, 1, 2].map(c => { let v = 0; for (let i = 0; i <= x; i++) v += raw[y * (w * 3 + 1) + 1 + i * 3 + c]; return v & 255; });
    return { w: w, h: h, px: px };
  };
  const a = png(r.images[0], 1200);
  for (let y = 0; y < 160; y += 7) {
    assert.deepStrictEqual(a.px(37, y), [37, y, (37 * y) & 255], '第 ' + y + ' 列');
    assert.deepStrictEqual(a.px(150, y), [255, 255, 255], '透明的地方是白底');
  }
  const b = png(r.images[1], 1200);
  assert.deepStrictEqual([0, 1, 2, 3].map(x => b.px(x, 5)), [[0, 0, 0], [255, 0, 0], [0, 255, 0], [0, 0, 255]], '調色盤');
  const small = png(r.images[0], 100);
  assert.deepStrictEqual([small.w, small.h], [100, 80], '太大會縮小');
});

t('圖片資料夾只給 Campbell：課程講義檔名開頭有數字也不會配到', () => {
  const ok = (f, b) => L.isImageFolderBook_(f, b, ['Campbell']);
  assert.ok(ok('Chapter (15).pdf', 'Campbell-Walsh-Wein Urology'));
  assert.ok(ok('Chapter (12).pdf', 'Basics of Urologic Surgery'), 'AI 把分篇名稱當書名');
  assert.ok(ok('[腫瘤] Campbell ch12.pdf', ''));
  assert.ok(!ok('Chapter (12).pdf', 'Hinman Atlas of Urologic Surgery'));
  assert.ok(!ok('Smith ch3.pdf', 'Smith & Tanagho'));
  assert.ok(!ok('03 老年尿失禁.pdf', 'GU 年會'));
  assert.ok(!ok('Ch 3 腎臟生理 王醫師.pdf', '住院醫師課程'));
  assert.ok(L.isBareChapterName_('Ch 15.pdf') && L.isBareChapterName_('Chapter (15) (1).pdf') && !L.isBareChapterName_('15.pdf'));
});

t('嚴格依照來源：補漏檢查列出沒有根據的內容才拿掉', () => {
  const base = [{ t: 'h2', x: '治療' }, { t: 'ul', x: '**Mirabegron** 50 mg' }, { t: 'ul', lv: 1, x: '每日一次服用' }, { t: 'p', x: 'AI 自己補的背景知識' },
    { t: 'ul', x: '投影片有寫的第二點' }, { t: 'fig', x: 'AI 自己補的背景知識', pg: 2 }];
  const r = L.removeUnsupported_(base, ['AI  自己補的背景知識', 'Mirabegron 50 mg', '治療', '筆記裡沒有這句話']);
  assert.deepStrictEqual(JSON.parse(JSON.stringify(r.removed)), ['AI 自己補的背景知識'], '標題、圖、有下一層的項目不刪');
  assert.strictEqual(r.blocks.length, 5);
  const many = Array.from({ length: 10 }, (_, i) => ({ t: 'ul', x: '這是第 ' + i + ' 個重點' }));
  assert.strictEqual(L.removeUnsupported_(many, many.map(b => b.x)).blocks.length, 10, '比例太高不可信，不刪');
});

t('架構：投影片大主題固定當 h1、螢光筆不會整頁都是、圖放進對的小節', () => {
  const j = x => JSON.parse(JSON.stringify(x));
  const a = L.applyMainHeading_([{ t: 'h1', x: '第三部分：DU' }, { t: 'h2', x: '診斷' }, { t: 'ul', x: 'a' }, { t: 'h1', x: '治療' }, { t: 'ul', x: 'b' }], '逼尿肌無力');
  assert.deepStrictEqual(j(a.map(b => b.t + b.x)), ['h1逼尿肌無力', 'h2診斷', 'ula', 'h2治療', 'ulb']);
  assert.strictEqual(L.applyMainHeading_([{ t: 'h1', x: 'X' }], '').length, 1, '沒有大主題（教科書）不動');
  const five = [1, 2, 3, 4, 5].map(i => ({ t: 'ul', x: `==重點 ${i}==` }));
  const th = L.thinHighlights_([{ t: 'h2', x: 'A' }].concat(five, [{ t: 'h2', x: 'B' }, { t: 'ul', x: '==唯一重點==' }, { t: 'table', rows: [['==x==']] }]));
  assert.strictEqual(th.filter(b => /==/.test(b.x || '')).length, 2, '畫太多只留第一處，正常的不動');
  assert.strictEqual(th[8].rows[0][0], 'x');
  assert.strictEqual(th.length, 9, '不刪內容');
  const il = L.interleaveImages_([{ t: 'h2', x: 'A', pg: 1 }, { t: 'ul', x: 'a' }, { t: 'h2', x: 'B', pg: 4 }, { t: 'ul', x: 'b' }], [{ k: 0, p: 2 }, { k: 1, p: 5 }]);
  assert.deepStrictEqual(j(il.blocks.map(b => b.t + (b.t === 'img' ? b.k : ''))), ['h2', 'ul', 'img0', 'h2', 'ul', 'img1']);
  assert.strictEqual(j(L.normalizeBookTasks_([{ title: 'x', main: '**診斷**', from_page: 1, to_page: 2 }], 5))[0].m, '診斷');
});

t('整章重做：標題只是檔名的一部分也找得到原本那頁', () => {
  const ps = [{ id: 'a', title: 'DO_BOO_DU_treatment' }, { id: 'b', title: 'Geriatric_UI' }, { id: 'c', title: 'DU' }];
  assert.strictEqual(L.pickPageByFileName_(ps, '3_講者_2026_DO_BOO_DU_treatment_Send_clear').id, 'a');
  assert.strictEqual(L.pickPageByFileName_(ps, '5_DU'), null, '太短不配');
  assert.strictEqual(L.pickPageByFileName_(ps.concat({ id: 'd', title: 'DO BOO DU treatment' }), '3_DO_BOO_DU_treatment'), null, '兩頁一樣就不猜');
});

t('讀完超過 30 天的原檔才移到垃圾桶：失敗、捷徑、別人的檔案、產出檔不動', () => {
  const now = Date.parse('2026-12-29T12:00:00+08:00'), day = 86400000, me = 'bot@example.com';
  const F = [
    { id: 'a', name: '課程.m4a', kind: 'audio', owner: me, desc: '上傳者：x\n筆記完成：2026-11-01', updated: now },
    { id: 'b', name: '新課.m4a', kind: 'audio', owner: me, desc: '筆記完成：2026-12-20', updated: now - 90 * day },
    { id: 'c', name: '[失敗] 壞檔.m4a', kind: 'audio', owner: me, updated: now - 90 * day },
    { id: 'd', name: 'Chapter 3.pdf', kind: '', shortcut: true, owner: me, updated: now - 90 * day },
    { id: 'e', name: '別人的.pdf', kind: 'pdf', owner: 'other@example.com', updated: now - 90 * day },
    { id: 'f', name: '逐字稿_課程.txt', kind: 'pdf', owner: me, updated: now - 90 * day },
    { id: 'g', name: '舊簡報.pptx', kind: 'slides', owner: 'BOT@example.com', desc: '', updated: now - 31 * day },
    { id: 'h', name: '說明.txt', kind: '', owner: me, updated: now - 90 * day }
  ];
  assert.deepStrictEqual(L.tidyPickOld_(F, now, 30, me), ['a', 'g']);
  assert.deepStrictEqual(L.tidyPickOld_(F, now, 30, ''), []);
});

console.log(`\n全部通過（${n} 項）`);
