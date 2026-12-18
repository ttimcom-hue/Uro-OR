// 研究表單 AI 填寫（epr/formfill.js）測試：node test/epr-form-test.js
// 全部用假資料，不需要院內 AI。
const assert = require('assert');
const F = require('../epr/formfill.js');
let n = 0;
const ok = (c, m) => { assert.ok(c, m); n++; };
const eq = (a, b, m) => { assert.deepStrictEqual(a, b, m); n++; };

(async () => {
  // ---- 表單範本 ----
  const def = F.parseForm(F.DEFAULT_FORM);
  eq(def.errors, [], '預設範本沒有錯誤');
  ok(def.fields.some(f => f.how === 'rule') && def.fields.some(f => f.how === 'ai'), '預設範本有規則與 AI 欄位');
  const bad = F.parseForm('A | 規則:亂寫\nB | AI\nA | AI | x\nC | 隨便');
  eq(bad.errors.length, 4, '範本錯誤都抓到');
  const opt = F.parseForm('骨轉移 | AI | 有沒有骨轉移 | 選項 有/無/疑似/未記載').fields[0];
  eq(opt.type, { kind: 'opt', opts: ['有', '無', '疑似', '未記載'] });
  eq(F.parseForm('ECOG | AI | 分數 | 數字 0-4').fields[0].type, { kind: 'num', min: 0, max: 4 });
  eq(F.parseForm('PSA | AI | 最近一次 PSA | 數字').fields[0].pick, 'last');

  // ---- 去識別 ----
  const raw = '姓名：王大明\n病歷號 0012345678 身分證 A123456789\n電話 0912-345-678\n王大明 主訴血尿，chart 12345678';
  const d = F.deid(raw, { no: '0012345678', id: 'R001', name: '王大明' });
  ok(!/王大明|A123456789|0912|0012345678|12345678/.test(d), '去識別：姓名、身分證、電話、病歷號（含去掉前面 0）都拿掉');
  ok(d.includes('R001') && d.includes('主訴血尿'), '去識別：留下研究編號和內容');

  // ---- 擷取結果 → 填表檔 ----
  const rows = [
    { no: '0012345678', date: '2023-01-05', type: '病理', src: '病理報告', text: 'Prostate, biopsy: adenocarcinoma, Gleason score 4+3=7, Grade Group 3.\n身分證 A123456789' },
    { no: '0012345678', date: '2023-02-10', type: '門診', src: '門診 2023-02-10', text: 'Bone scan: multiple bone metastases. No liver or lung metastasis. ECOG 1.\nStart Zoladex.' },
    { no: '0012345678', date: '2023-08-01', type: '門診', src: '門診 2023-08-01', text: 'PSA rising, CRPC. r/o visceral metastasis. Start abiraterone on 2023/8/1.' },
    { no: '0099999999', date: '2022-05-03', type: '門診', src: '門診', text: 'Denied bone pain. Bone scan negative for metastasis.' }
  ];
  const summaries = [
    { no: '0012345678', basics: { birth: '1950-03-01', sex: '男', bmi: '24.1', height: '170', weight: '70', followUp: '2023-01-05 ~ 2024-06-01', stage: 'cT3aN0M1b', death: '' }, anchors: { ADT: '2023-02-10', ARPI: '2023-08-01' },
      labRows: [{ date: '2023-01-04', item: 'PSA', val: '85.2', src: 'lab' }, { date: '2023-05-02', item: 'PSA', val: '0.8', src: 'lab' }, { date: '2023-07-20', item: 'PSA', val: '5.1', src: 'lab' }, { date: '2023-11-01', item: 'PSA', val: '<0.01', src: 'lab' }],
      medRows: [{ name: 'Zoladex', start: '2023-02-10', last: '2024-05-01' }, { name: 'Abiraterone', start: '2023-08-01', last: '2024-05-01' }] },
    { no: '0099999999', basics: { birth: '', sex: '男' }, anchors: {}, labRows: [], medRows: [] }
  ];
  const made = F.makeTask(rows, summaries, { now: '2026-12-18T00:00:00Z' });
  const js = JSON.stringify(made.task);
  ok(!/0012345678|0099999999|1950-03-01|A123456789/.test(js), '填表檔沒有病歷號、生日、身分證');
  eq(made.task.patients.map(p => p.id), ['R001', 'R002']);
  eq(made.task.patients[0].ages, { 首次: '72', ADT: '72', ARPI: '73' });
  ok(made.keyCsv.includes('R001,0012345678') && made.keyCsv.startsWith('\ufeff研究編號'), '對照表有編號與病歷號');
  const pt = made.task.patients[0];
  eq(pt.docs.map(x => x.d), ['D1', 'D2', 'D3']);

  // ---- 規則欄位 ----
  const rule = k => F.ruleValue({ how: 'rule', key: k }, pt);
  eq(rule('年齡@ADT').val, '72');
  eq(rule('ARPI').val, '2023-08-01');
  eq(rule('檢驗:PSA@ARPI前').val, '5.1');
  eq(rule('檢驗:PSA@首次').val, '85.2');
  eq(rule('檢驗:PSA@最低').val, '<0.01');
  eq(rule('檢驗:PSA@ARPI後首次').val, '<0.01');
  const adtPre = rule('檢驗:PSA@ADT前');
  eq(adtPre.val, '85.2'); eq(adtPre.flags, []);
  eq(rule('用藥開始:abira').val, '2023-08-01');
  const gl = rule('病理:Gleason');
  eq(gl.val, '4+3=7'); eq(gl.d, 'D1'); ok(gl.quote.includes('Gleason score 4+3=7'), 'Gleason 附原句');
  eq(rule('病理:ISUP').val, '3');
  eq(rule('病理:pT').val, F.MISSING, '沒寫 pT 就是未記載');
  eq(F.ruleValue({ how: 'rule', key: '檢驗:PSA@ARPI前' }, made.task.patients[1]).flags.length, 1, '沒有開始日要標黃');
  ok(F.ruleKnown('檢驗:Cr@最近') && !F.ruleKnown('檢驗:Cr@亂寫'), 'ruleKnown');

  // ---- prompt ----
  const fields = F.parseForm([
    '年齡 | 規則:年齡@ADT',
    'Gleason | 規則:病理:Gleason',
    '骨轉移 | AI | 有沒有骨轉移 | 選項 有/無/疑似/未記載',
    '內臟轉移 | AI | 有沒有內臟轉移 | 選項 有/無/疑似/未記載',
    'ECOG | AI | ECOG 分數 | 數字 0-4',
    'CRPC 日期 | AI | 第一次寫 CRPC 的日期 | 日期',
    '放射治療 | AI | 有沒有放療 | 選項 有/無/未記載'
  ].join('\n')).fields;
  const ai = fields.filter(f => f.how === 'ai');
  const p = F.prompt(ai, pt.docs);
  ok(/未記載/.test(p) && /否定/.test(p) && /疑似/.test(p) && /原句/.test(p), 'prompt 要求原句、未記載、否定與疑似');
  ok(p.includes('[D2]') && p.includes('欄位名｜值｜文件編號｜原句'), 'prompt 有文件編號與格式');

  // ---- 解析與核對 ----
  const answer = [
    '骨轉移｜有｜D2｜Bone scan: multiple bone metastases.',
    '- 內臟轉移 | 有 | D3 | r/o visceral metastasis.',
    'ECOG｜1｜D2｜ECOG 1.',
    'CRPC 日期｜2023-08-01｜D3｜PSA rising, CRPC.',
    '放射治療｜有｜D2｜Patient received radiotherapy to spine.'
  ].join('\n');
  const parsed = F.parseAnswer(answer, ai);
  eq(Object.keys(parsed).length, 5, '解析五欄（含 | 與條列符號）');
  const c = name => F.check(ai.find(f => f.name === name), parsed[name], pt.docs);
  eq(c('骨轉移').flags, [], '有原句的正確答案不標黃');
  ok(c('內臟轉移').flags.some(x => /疑似/.test(x)), 'r/o 寫成有要標黃');
  eq(c('ECOG').val, '1'); eq(c('ECOG').flags, []);
  eq(c('CRPC 日期').flags, [], '日期等於文件日期不標黃');
  ok(c('放射治療').flags.some(x => /找不到/.test(x)), '編造的原句要標黃');
  const noQuote = F.check(ai[0], { val: '有', d: '', quote: '' }, pt.docs);
  ok(noQuote.flags.some(x => /沒有附/.test(x)), '沒附原句要標黃');
  const outRange = F.check(ai.find(f => f.name === 'ECOG'), { val: '7', d: 'D2', quote: 'ECOG 1.' }, pt.docs);
  ok(outRange.flags.some(x => /範圍/.test(x)) && outRange.flags.some(x => /數字在原句/.test(x)), '超出範圍、數字不在原句');
  const neg = F.check(ai[0], { val: '有', d: 'D2', quote: 'No liver or lung metastasis.' }, pt.docs);
  ok(neg.flags.some(x => /否定/.test(x)), '否定句寫成有要標黃');
  const notOpt = F.check(ai[0], { val: '很多', d: 'D2', quote: 'Bone scan: multiple bone metastases.' }, pt.docs);
  ok(notOpt.flags.some(x => /選項/.test(x)), '不是選項要標黃');
  eq(F.check(ai[0], { val: 'yes', d: 'D2', quote: 'Bone scan: multiple bone metastases.' }, pt.docs).val, '有', 'yes 換成選項「有」');
  eq(F.check(ai[0], { val: '未記載', d: '', quote: '' }, pt.docs).val, F.MISSING);
  eq(F.check(ai[0], undefined, pt.docs).flags, ['AI 沒有回答這欄']);
  const wrongDoc = F.check(ai[0], { val: '有', d: 'D1', quote: 'multiple bone metastases' }, pt.docs);
  eq(wrongDoc.d, 'D2'); ok(wrongDoc.flags.some(x => /其實在 D2/.test(x)), '文件編號錯要標黃');
  const badDate = F.check(ai.find(f => f.name === 'CRPC 日期'), { val: '2022-01-01', d: 'D3', quote: 'PSA rising, CRPC.' }, pt.docs);
  ok(badDate.flags.some(x => /日期/.test(x)), '日期對不上要標黃');
  const json = F.parseAnswer('[{"欄位":"ECOG","值":"1","文件編號":"D2","原句":"ECOG 1."}]', ai);
  eq(json.ECOG.val, '1', 'JSON 回覆也能讀');

  // 合併：不同文件答案不同
  const m = F.merge(ai[0], [F.check(ai[0], { val: '有', d: 'D2', quote: 'multiple bone metastases' }, pt.docs), F.check(ai[0], { val: '無', d: 'D1', quote: 'adenocarcinoma, Gleason score 4+3=7' }, pt.docs)]);
  ok(m.flags.some(x => /不同文件答案不同/.test(x)), '不同段落答案不同要標黃');

  // ---- 分段 ----
  const big = [{ d: 'D1', date: '2023-01-01', type: '門診', text: 'x'.repeat(30000) }, { d: 'D2', date: '2023-01-02', type: '門診', text: 'short' }];
  const parts = F.chunks(big, 12000);
  ok(parts.length >= 3 && parts.every(g => g.reduce((a, x) => a + x.text.length, 0) <= 12000), '長文件分段');

  // ---- 一位病人（假的院內 AI）----
  const asked = [];
  const fakeAsk = async q => { asked.push(q); return answer; };
  const res = await F.fillPatient(pt, fields, fakeAsk, {});
  eq(asked.length, 1, '文件短只問一次');
  ok(!asked[0].includes('0012345678'), '送出去的 prompt 沒有病歷號');
  eq(res.cells['年齡'].val, '72'); eq(res.cells['年齡'].how, 'rule');
  eq(res.cells['骨轉移'].val, '有');
  ok(res.cells['放射治療'].flags.length, '放射治療標黃');
  const fail = await F.fillPatient(pt, fields, async () => { throw new Error('逾時'); }, {});
  ok(fail.cells['骨轉移'].flags.some(x => /沒有回覆/.test(x)) && fail.errors.length, 'AI 沒回應要標黃並記錯誤');
  const empty = await F.fillPatient(made.task.patients[1], fields, async () => '骨轉移｜無｜D1｜Bone scan negative for metastasis.', {});
  eq(empty.cells['骨轉移'].val, '無', '「無」配否定句不標黃'); eq(empty.cells['骨轉移'].flags, []);

  // ---- 抽樣 ----
  const ids = Array.from({ length: 50 }, (_, i) => 'R' + String(i + 1).padStart(3, '0'));
  eq(F.sample(ids, 20, 's').length, 20);
  eq(F.sample(ids, 20, 's'), F.sample(ids, 20, 's'), '同 seed 抽到一樣');
  eq(F.sample(['R001', 'R002'], 20, 's'), ['R001', 'R002']);

  // ---- Excel 往返 ----
  const results = [res, empty];
  const files = F.workbook(results, fields, { seed: 'x', now: '2026-12-18 08:00' });
  const bytes = F.zip(files);
  const wb = await F.readXlsx(bytes);
  eq(Object.keys(wb), ['研究表單', '出處', '手填核對', '欄位說明', '說明']);
  eq(wb['研究表單'][0], ['研究編號', ...fields.map(f => f.name)]);
  eq(wb['研究表單'][1][0], 'R001');
  eq(wb['手填核對'].length, 3, '少於 20 位就全部列入手填核對');
  const sheet1 = new TextDecoder().decode(files.find(f => f.name === 'xl/worksheets/sheet1.xml') ? new TextEncoder().encode(files.find(f => f.name === 'xl/worksheets/sheet1.xml').text) : new Uint8Array());
  ok(/s="3"/.test(sheet1), '研究表單有黃格');
  ok(wb['出處'].some(r => r[1] === 'Gleason' && /4\+3=7/.test(r[7])), '出處有原句');
  ok(!/0012345678/.test(JSON.stringify(wb)), 'Excel 沒有病歷號');

  // ---- 對答案 ----
  const aiTab = [['研究編號', '骨轉移', 'ECOG', 'CRPC 日期', 'PSA'], ['R001', '有', '1', '2023-08-01', '5.1'], ['R002', '未記載', '0', '', '3'], ['R003', '無', '2', '2024-01-01', '1']];
  const manTab = [['研究編號', '骨轉移', 'ECOG', 'CRPC 日期', 'PSA'], ['R001', 'Yes', '1', '45139', '5.10 ng/mL'], ['R002', '無', '0', 'NA', '3'], ['R003', '無', '1', '2024/1/1', '1'], ['R009', '有', '', '', '']];
  const cmp = F.compare(manTab, aiTab, { threshold: 0.1 });
  const st = Object.fromEntries(cmp.fields.map(f => [f.name, f]));
  eq(st['骨轉移'].ok, 2); eq(st['骨轉移'].miss, 1, 'AI 未記載但手填有 → 漏抓');
  eq(st['ECOG'].diff, 1);
  eq(st['CRPC 日期'].ok, 3, 'Excel 日期序號、NA、斜線日期都算對');
  eq(st['PSA'].ok, 3, '帶單位的數字算對');
  eq(st['骨轉移'].advice, '建議改回人工');
  eq(cmp.notFound, ['R009']);
  eq(cmp.diffs.length, 2);
  // xlsx 對答案：在「手填核對」填入值後重新打包
  const filled = F.workbook(results, fields, { seed: 'x' });
  const man = filled.find(f => f.name === 'xl/worksheets/sheet3.xml');
  man.text = man.text.replace(/(<c r="B2"[^>]*><is><t xml:space="preserve">)(<\/t>)/, '$172$2');
  const cx = await F.compareXlsx(F.zip(filled));
  ok(cx.ids.length === 1 && cx.fields.find(f => f.name === '年齡').ok === 1, '從 xlsx 對答案');
  await assert.rejects(F.compareXlsx(F.zip(F.xlsxFiles([{ name: 'x', table: [['a']] }]))), /手填核對/);

  // 貼上表格
  eq(F.parseTable('研究編號\t骨轉移\nR001\t有\n'), [['研究編號', '骨轉移'], ['R001', '有']]);
  eq(F.parseTable('a,"b,c"\n1,"x""y"'), [['a', 'b,c'], ['1', 'x"y']]);

  // 壓縮過的 xlsx（Excel 另存的）也讀得到
  const zlib = require('zlib');
  const deflated = F.zip(files.map(f => ({ name: f.name, text: f.text })));
  // 手動做一個 deflate 版本
  const enc = new TextEncoder();
  const parts2 = [], cen = []; let off = 0;
  for (const f of files) {
    const nm = enc.encode(f.name), data = enc.encode(f.text), comp = zlib.deflateRawSync(data), crc = F.crc32(data);
    const L = Buffer.alloc(30); L.writeUInt32LE(0x04034b50, 0); L.writeUInt16LE(20, 4); L.writeUInt16LE(0x0800, 6); L.writeUInt16LE(8, 8); L.writeUInt32LE(crc, 14); L.writeUInt32LE(comp.length, 18); L.writeUInt32LE(data.length, 22); L.writeUInt16LE(nm.length, 26);
    parts2.push(L, nm, comp);
    const C = Buffer.alloc(46); C.writeUInt32LE(0x02014b50, 0); C.writeUInt16LE(20, 4); C.writeUInt16LE(20, 6); C.writeUInt16LE(0x0800, 8); C.writeUInt16LE(8, 10); C.writeUInt32LE(crc, 16); C.writeUInt32LE(comp.length, 20); C.writeUInt32LE(data.length, 24); C.writeUInt16LE(nm.length, 28); C.writeUInt32LE(off, 42);
    cen.push(C, nm); off += 30 + nm.length + comp.length;
  }
  const csz = cen.reduce((a, b) => a + b.length, 0), E = Buffer.alloc(22);
  E.writeUInt32LE(0x06054b50, 0); E.writeUInt16LE(files.length, 8); E.writeUInt16LE(files.length, 10); E.writeUInt32LE(csz, 12); E.writeUInt32LE(off, 16);
  const wb2 = await F.readXlsx(new Uint8Array(Buffer.concat([...parts2, ...cen, E])));
  eq(wb2['研究表單'][1][0], 'R001', '讀壓縮過的 xlsx');
  ok(deflated.length > 0);

  // 共享字串（Excel 存檔的格式）
  eq(F.normDate('112/3/5'), '2023-03-05', '民國年');
  eq(F.normDate('20230305'), '2023-03-05');

  // 病歷頁 → 院內 AI 分頁
  ok(F.isChimei('https://intraportal.chimei.org.tw') && F.isChimei('https://emr.chimei.org.tw:8443'), '院內來源');
  ok(!F.isChimei('https://chimei.org.tw.evil.com') && !F.isChimei('https://evilchimei.org.tw') && !F.isChimei('null'), '假冒的來源擋掉');
  ok(F.isTask(made.task) && !F.isTask({ patients: [] }), '只收填表檔');
  ok(F.AI_PAGE.startsWith(F.AI_ORIGIN + '/'), 'AI 頁面在院內 AI 網站');

  console.log(`epr-form-test：${n} 項通過`);
})().catch(e => { console.error(e); process.exit(1); });
