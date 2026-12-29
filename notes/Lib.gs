// ================= 錄音筆記：純函式（不碰 Apps Script 服務） =================
// 這個檔案的函式都不呼叫 UrlFetchApp／DriveApp 等服務，可以用 `node notes/test.js` 測試。
// 函式名稱結尾加 _：Apps Script 網頁的 google.script.run 叫不到，執行選單也不會出現。

const NOTION_TEXT_MAX = 2000;   // Notion 每段 rich_text 上限
const NOTION_RT_ITEMS = 100;    // 每個 rich_text 陣列最多 100 段
const NOTION_EQ_MAX = 1000;     // equation 長度上限

// ---------- 文字工具 ----------

// 把文字切成 ≤ max 字的片段，盡量在換行、句號處切
function chunkText_(text, max) {
  const s = String(text == null ? '' : text);
  if (s.length <= max) return [s];
  const out = [];
  let rest = s;
  while (rest.length > max) {
    const win = rest.slice(0, max);
    let cut = -1;
    for (const ch of ['\n', '。', '；', '. ', '，', ', ', ' ']) {
      const k = win.lastIndexOf(ch);
      if (k > max * 0.5) { cut = k + ch.length; break; }
    }
    if (cut < 0) cut = max;
    out.push(rest.slice(0, cut));
    rest = rest.slice(cut);
  }
  if (rest) out.push(rest);
  return out;
}

// 拿掉句尾引用標記，例如 [1]、[2, 3]、[4-6]
function stripCitations_(s) {
  return String(s == null ? '' : s).replace(/\s*\[\d+(?:\s*[,，、\-–]\s*\d+)*\](?=[\s。，、；：.,;:)）]|$)/g, '');
}

// 簡單的比較、範圍、單位不用公式，直接轉成一般文字；含分數、根號、上下標才回 null（保留成公式）
function simplifyMath_(expr) {
  let t = String(expr || '')
    .replace(/\\(?:geqslant|geq|ge)(?![a-zA-Z])/g, '≥')
    .replace(/\\(?:leqslant|leq|le)(?![a-zA-Z])/g, '≤')
    .replace(/\\neq?(?![a-zA-Z])/g, '≠')
    .replace(/\\approx(?![a-zA-Z])/g, '≈')
    .replace(/\\times(?![a-zA-Z])/g, '×')
    .replace(/\\pm(?![a-zA-Z])/g, '±')
    .replace(/\\(?:to|rightarrow)(?![a-zA-Z])/g, '→')
    .replace(/\\%/g, '%')
    .replace(/\\[,;: ]/g, ' ')
    .replace(/\\(?:text|mathrm)\{([^{}]*)\}/g, '$1');
  if (/[\\^_{}]/.test(t)) return null;
  return t.replace(/\s+/g, ' ').trim();
}

// 一段文字裡的 $公式$／$$公式$$ 拆開
function inlineMath_(s) {
  const out = [];
  const re = /(\$\$[^$\n]+?\$\$|\$(?!\s)[^$\n]+?(?<!\s)\$)/g;
  String(s).split(re).forEach(part => {
    if (!part) return;
    const dbl = part.length > 4 && part.startsWith('$$') && part.endsWith('$$');
    const sgl = !dbl && part.length > 2 && part.startsWith('$') && part.endsWith('$');
    if (dbl || sgl) {
      const expr = part.slice(dbl ? 2 : 1, dbl ? -2 : -1).trim();
      const plain = simplifyMath_(expr);
      if (plain !== null) out.push({ text: plain });
      else if (expr.length <= NOTION_EQ_MAX) out.push({ eq: expr });
      else out.push({ text: expr });
    } else {
      out.push({ text: part });
    }
  });
  return out;
}

const HIGHLIGHT_COLOR = 'yellow_background';   // ==螢光筆== 的顏色（Notion 預設的黃色螢光筆）

function withStyle_(item, bold, hl) {
  if (bold || hl) {
    item.annotations = {};
    if (bold) item.annotations.bold = true;
    if (hl) item.annotations.color = HIGHLIGHT_COLOR;
  }
  return item;
}

// 文字 → Notion rich_text 陣列（支援 **粗體**、==螢光筆==、$公式$；每段 ≤ 2000 字，不會截斷內容）
// 落單的 ** 或 == 直接拿掉（不會讓後面整段變粗體）
function richText_(text) {
  let s = stripCitations_(text);
  ['**', '=='].forEach(mk => {
    const n = s.split(mk).length - 1;
    if (n % 2) { const k = s.lastIndexOf(mk); s = s.slice(0, k) + s.slice(k + 2); }
  });
  const items = [];
  let bold = false;
  let hl = false;
  s.split(/(\*\*|==)/g).forEach(part => {
    if (part === '**') { bold = !bold; return; }
    if (part === '==') { hl = !hl; return; }
    if (!part) return;
    inlineMath_(part).forEach(it => {
      if (it.eq) {
        items.push(withStyle_({ type: 'equation', equation: { expression: it.eq } }, bold, hl));
      } else {
        chunkText_(it.text, NOTION_TEXT_MAX).forEach(c => {
          if (c) items.push(withStyle_({ type: 'text', text: { content: c } }, bold, hl));
        });
      }
    });
  });
  return items;
}

// ---------- 筆記區塊（Gemini JSON）→ Notion 區塊 ----------
// Gemini 輸出：{ blocks: [{ t: 'h1'|'h2'|'h3'|'p'|'ul'|'ol'|'quote'|'eq'|'table'|'fig', x: 文字, lv: 0|1, rows: [[儲存格]] }] }
// fig＝圖像描述（教科書模式）：轉成灰底 🖼️ Callout，方便之後在這裡貼上 PDF 截圖

function nb_(type, data) {
  return { object: 'block', type: type, [type]: data };
}

// rich_text 超過 100 段時拆成多個同類型區塊
function textBlocks_(type, text) {
  const rt = richText_(text);
  if (rt.length === 0) return [];
  const out = [];
  for (let i = 0; i < rt.length; i += NOTION_RT_ITEMS) {
    out.push(nb_(type, { rich_text: rt.slice(i, i + NOTION_RT_ITEMS) }));
  }
  return out;
}

// 表格：第一列是標題；超過 100 列拆成多個表格（每個都重複標題列）
function tablesFromRows_(rows) {
  const clean = (Array.isArray(rows) ? rows : [])
    .map(r => (Array.isArray(r) ? r : [r]).map(c => String(c == null ? '' : c).replace(/<br\s*\/?>/gi, '\n').trim()))
    .filter(r => r.some(c => c));
  if (clean.length === 0) return [];
  const width = Math.max.apply(null, clean.map(r => r.length));
  const toRow = r => {
    const cells = [];
    for (let c = 0; c < width; c++) cells.push(richText_(r[c] || '').slice(0, NOTION_RT_ITEMS));
    return { object: 'block', type: 'table_row', table_row: { cells: cells } };
  };
  const header = clean[0];
  const body = clean.slice(1);
  const tables = [];
  const per = 99;
  for (let i = 0; i === 0 || i < body.length; i += per) {
    const chunk = body.slice(i, i + per);
    tables.push(nb_('table', {
      table_width: width,
      has_column_header: true,
      has_row_header: false,
      children: [toRow(header)].concat(chunk.map(toRow))
    }));
  }
  return tables;
}

function jsonBlocksToNotion_(list) {
  const out = [];
  let lastList = null;
  (Array.isArray(list) ? list : []).forEach(b => {
    if (!b || !b.t) return;
    const t = String(b.t).toLowerCase();
    let x = String(b.x == null ? '' : b.x).trim();

    if (t === 'raw') {               // 已經是 Notion 區塊（例如上傳好的圖片）
      lastList = null;
      if (b.block) out.push(b.block);
      return;
    }

    if (t === 'toggle') {            // 可收合區塊（考點卡的答案）：kids 是收在裡面的區塊
      lastList = null;
      const rt = richText_(x || '答案').slice(0, NOTION_RT_ITEMS);
      out.push(nb_('toggle', { rich_text: rt, children: jsonBlocksToNotion_(b.kids || []).slice(0, 100) }));
      return;
    }

    if (/^h[1-6]$/.test(t)) {
      lastList = null;
      x = x.replace(/^#+\s*/, '').replace(/^Task\s*\d+\s*[:：.、\-]?\s*/i, '').trim();
      if (!x) return;
      const n = +t[1];
      if (n <= 3) textBlocks_('heading_' + n, x).forEach(k => out.push(k));
      else textBlocks_('paragraph', '**' + x.replace(/\*\*/g, '') + '**').forEach(k => out.push(k));   // H4 以下 → 整行粗體
      return;
    }

    if (t === 'ul' || t === 'ol' || t === 'li') {
      if (!x) return;
      const type = t === 'ol' ? 'numbered_list_item' : 'bulleted_list_item';
      const blks = textBlocks_(type, x.replace(/^([-*+]|\d+[.)])\s+/, ''));
      if ((+b.lv || 0) >= 1 && lastList) {
        const d = lastList[lastList.type];
        d.children = d.children || [];
        if (d.children.length + blks.length <= 100) {
          blks.forEach(k => d.children.push(k));
          return;
        }
      }
      blks.forEach(k => out.push(k));
      lastList = blks[blks.length - 1] || null;
      return;
    }

    lastList = null;
    if (t === 'table') {
      tablesFromRows_(b.rows).forEach(k => out.push(k));
      return;
    }
    if (t === 'divider' || t === 'hr') {
      out.push(nb_('divider', {}));
      return;
    }
    if (t === 'eq') {
      const e = x.replace(/^\$+|\$+$/g, '').trim();
      if (!e) return;
      const plain = simplifyMath_(e);
      if (plain !== null) textBlocks_('paragraph', plain).forEach(k => out.push(k));
      else if (e.length <= NOTION_EQ_MAX) out.push(nb_('equation', { expression: e }));
      else textBlocks_('paragraph', e).forEach(k => out.push(k));
      return;
    }
    if (!x) return;
    if (t === 'warn') {              // 臨床警示框：絕對禁忌、急症處理順序、紅旗 → 紅底 ⚠️ Callout
      const rt = richText_(x.replace(/^⚠️\s*/, ''));
      for (let i = 0; i < rt.length; i += NOTION_RT_ITEMS) {
        out.push(nb_('callout', { rich_text: rt.slice(i, i + NOTION_RT_ITEMS), icon: { type: 'emoji', emoji: '⚠️' }, color: 'red_background' }));
      }
      return;
    }
    if (t === 'fig') {
      const rt = richText_('[圖像描述：' + x.replace(/^\[?\s*圖像描述\s*[:：]\s*/, '').replace(/\]\s*$/, '') + ']');
      for (let i = 0; i < rt.length; i += NOTION_RT_ITEMS) {
        out.push(nb_('callout', { rich_text: rt.slice(i, i + NOTION_RT_ITEMS), icon: { type: 'emoji', emoji: '🖼️' }, color: 'gray_background' }));
      }
      return;
    }
    textBlocks_(t === 'quote' ? 'quote' : 'paragraph', x).forEach(k => out.push(k));
  });
  return out;
}

// ---------- Markdown → 區塊（Gemini 沒照 JSON 回答時的備案） ----------

function isTableSeparatorLine_(line) {
  return /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(String(line).trim());
}

function splitTableRow_(line) {
  let s = String(line).trim();
  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|')) s = s.slice(0, -1);
  return s.split('|').map(c => c.trim());
}

function markdownToJsonBlocks_(md) {
  const lines = String(md || '').replace(/\r/g, '').split('\n');
  const out = [];
  let i = 0;
  while (i < lines.length) {
    const raw = lines[i];
    const tr = raw.trim();
    if (!tr) { i++; continue; }

    if (tr.startsWith('```')) {                       // 程式碼框：逐行當一般段落（不輸出 ASCII 圖框）
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        const c = lines[i].trim();
        if (c && !/^[\s─│┌┐└┘├┤┬┴┼═║|+\-\\/_=*<>^v.]+$/.test(c)) out.push({ t: 'p', x: c });
        i++;
      }
      i++;
      continue;
    }

    if (tr.startsWith('$$')) {
      if (tr.length > 4 && tr.endsWith('$$')) { out.push({ t: 'eq', x: tr.slice(2, -2) }); i++; continue; }
      const buf = [tr.slice(2)];
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) { buf.push(lines[i].trim()); i++; }
      if (i < lines.length) buf.push(lines[i].trim().slice(0, -2));
      out.push({ t: 'eq', x: buf.join(' ').trim() });
      i++;
      continue;
    }

    if (tr.includes('|') && i + 1 < lines.length && isTableSeparatorLine_(lines[i + 1])) {
      const rows = [splitTableRow_(tr)];
      i += 2;
      while (i < lines.length && lines[i].trim().includes('|') && !isTableSeparatorLine_(lines[i])) {
        rows.push(splitTableRow_(lines[i]));
        i++;
      }
      out.push({ t: 'table', rows: rows });
      continue;
    }

    let m;
    if (/^([-*_])\1{2,}$/.test(tr.replace(/\s/g, ''))) out.push({ t: 'divider' });
    else if ((m = tr.match(/^(#{1,6})\s+(.*)$/))) out.push({ t: 'h' + m[1].length, x: m[2] });
    else if ((m = tr.match(/^\[\s*圖像描述\s*[:：]\s*(.*?)\]?$/))) out.push({ t: 'fig', x: m[1] });
    else if ((m = raw.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/))) {
      out.push({ t: /\d/.test(m[2]) ? 'ol' : 'ul', x: m[3], lv: m[1].replace(/\t/g, '  ').length >= 2 ? 1 : 0 });
    } else if ((m = tr.match(/^>\s?⚠️\s*(.*)$/))) out.push({ t: 'warn', x: m[1] });
    else if ((m = tr.match(/^>\s?(.*)$/))) out.push({ t: 'quote', x: m[1] });
    else out.push({ t: 'p', x: tr });
    i++;
  }
  return out;
}

function markdownToNotionBlocks_(md) {
  return jsonBlocksToNotion_(markdownToJsonBlocks_(md));
}

// ---------- Notion 寫入分批 ----------
// 每次 append：最多 100 個頂層區塊，連子區塊合計 ≤ 1000（保守用 900）

function blockWeight_(b) {
  const d = (b && b[b.type]) || {};
  return 1 + (Array.isArray(d.children) ? d.children.reduce((s, c) => s + blockWeight_(c), 0) : 0);
}

function batchBlocks_(blocks, maxTop, maxWeight) {
  maxTop = maxTop || 100;
  maxWeight = maxWeight || 900;
  const batches = [];
  let cur = [];
  let w = 0;
  (blocks || []).forEach(b => {
    const bw = blockWeight_(b);
    if (cur.length && (cur.length >= maxTop || w + bw > maxWeight)) {
      batches.push(cur);
      cur = [];
      w = 0;
    }
    cur.push(b);
    w += bw;
  });
  if (cur.length) batches.push(cur);
  return batches;
}

// ---------- 查核：筆記區塊轉回文字、套用修正 ----------

function blocksToText_(list) {
  return (Array.isArray(list) ? list : []).map(b => {
    const x = String(b.x == null ? '' : b.x);
    if (/^h[1-6]$/.test(b.t)) return '#'.repeat(+b.t[1]) + ' ' + x;
    if (b.t === 'ul') return ((+b.lv || 0) ? '  ' : '') + '- ' + x;
    if (b.t === 'ol') return ((+b.lv || 0) ? '  ' : '') + '1. ' + x;
    if (b.t === 'table') return (b.rows || []).map(r => '| ' + (r || []).join(' | ') + ' |').join('\n');
    if (b.t === 'eq') return '$$' + x + '$$';
    if (b.t === 'fig') return '[圖像描述：' + x + ']';
    if (b.t === 'warn') return '⚠️ ' + x;
    return x;
  }).filter(Boolean).join('\n');
}

// corrections：[{ wrong: 筆記中錯的原文片段, right: 修正後 }]；回傳實際修正的處數
function applyCorrections_(list, corrections) {
  let n = 0;
  (corrections || []).forEach(c => {
    const wrong = String((c && c.wrong) || '');
    const right = String((c && c.right) == null ? '' : c.right);
    if (wrong.length < 2 || wrong === right) return;
    (list || []).forEach(b => {
      if (typeof b.x === 'string' && b.x.includes(wrong)) {
        b.x = b.x.split(wrong).join(right);
        n++;
      }
      if (Array.isArray(b.rows)) {
        b.rows = b.rows.map(r => (r || []).map(cell => {
          const s = String(cell == null ? '' : cell);
          if (s.includes(wrong)) { n++; return s.split(wrong).join(right); }
          return s;
        }));
      }
    });
  });
  return n;
}

// ---------- 教科書 PDF ----------

// 檔名開頭的標記決定文件類型：[書]／[教科書]／[課本]／[book]／[textbook] → 教科書；[paper]／[文獻]／[論文]／[期刊] → 論文；[guideline]／[指引]／[指南] → 指引
const BOOK_KINDS = {
  textbook: ['書', '教科書', '課本', 'book', 'textbook'],
  paper: ['paper', '文獻', '論文', '期刊', 'article'],
  guideline: ['guideline', 'guidelines', '指引', '指南'],
  slides: ['投影片', '簡報', 'slides', 'slide', 'ppt', 'pptx']
};
const BOOK_MARK_RE = new RegExp('^\\s*[\\[【]\\s*(' + [].concat(BOOK_KINDS.textbook, BOOK_KINDS.paper, BOOK_KINDS.guideline, BOOK_KINDS.slides).join('|') + ')\\s*[\\]】]\\s*', 'i');

// PowerPoint／Keynote 以外的簡報檔：.pptx、.ppt、.odp、Google 簡報（轉成 PDF 給 Gemini 讀）
function isPresentationFile_(name, mime) {
  return /\.(pptx?|ppsx?|odp)$/i.test(String(name || ''))
    || /presentationml|ms-powerpoint|opendocument\.presentation|google-apps\.presentation/.test(String(mime || ''));
}

// 回傳 'textbook'／'paper'／'guideline'／'slides'；沒有標記回傳 ''
function bookKindFromName_(name) {
  const m = String(name || '').match(BOOK_MARK_RE);
  if (!m) return '';
  const w = m[1].toLowerCase();
  return Object.keys(BOOK_KINDS).find(k => BOOK_KINDS[k].indexOf(w) >= 0) || 'textbook';
}

function isBookFileName_(name) {
  return !!bookKindFromName_(name);
}

function stripBookMark_(name) {
  return String(name || '').replace(BOOK_MARK_RE, '');
}

function normBookKind_(k) {
  k = String(k || '').toLowerCase();
  return BOOK_KINDS[k] ? k : 'textbook';
}

// Gemini 拆好的 Task → [{ t: 標題, sec: 包含的章節, f: 起頁, e: 迄頁 }]
// 照 AI 給的順序；頁碼夾在 1～總頁數，缺起頁就接在前一個 Task 的結尾頁
function normalizeBookTasks_(raw, totalPages) {
  const N = +totalPages >= 1 ? Math.round(+totalPages) : 9999;
  let prevEnd = 1;
  const out = [];
  (Array.isArray(raw) ? raw : []).forEach(r => {
    if (!r) return;
    const title = String(r.title || '').replace(/^#+\s*/, '').replace(/^Task\s*\d+\s*[:：.、\-]?\s*/i, '').trim();
    const secs = (Array.isArray(r.sections) ? r.sections : []).map(x => String(x || '').trim()).filter(Boolean);
    if (!title && !secs.length) return;
    let f = Math.round(+r.from_page);
    let e = Math.round(+r.to_page);
    if (!(f >= 1)) f = prevEnd;
    if (!(e >= f)) e = f;
    f = Math.min(f, N);
    e = Math.min(Math.max(e, f), N);
    const o = { t: (title || secs[0]).slice(0, 60), sec: secs.join('／').slice(0, 160), f: f, e: e };
    const main = String(r.main || '').replace(/[#*=]/g, '').trim().slice(0, 24);
    if (main) o.m = main;   // 投影片：所屬的大主題（h1）
    out.push(o);
    prevEnd = e;
  });
  return out;
}

// 細節萃取輸出被截斷：多頁就依頁碼對半，同一頁就依章節對半；不能再拆回傳 null
function splitBookTask_(task) {
  if (task.e > task.f) {
    const mid = Math.floor((task.f + task.e) / 2);
    return [Object.assign({}, task, { t: `${task.t}（上）`, e: mid }), Object.assign({}, task, { t: `${task.t}（下）`, f: mid + 1 })];
  }
  const secs = String(task.sec || '').split('／').filter(Boolean);
  if (secs.length >= 2) {
    const h = Math.ceil(secs.length / 2);
    return [Object.assign({}, task, { t: `${task.t}（上）`, sec: secs.slice(0, h).join('／') }),
      Object.assign({}, task, { t: `${task.t}（下）`, sec: secs.slice(h).join('／') })];
  }
  return null;
}

function normHeading_(x) {
  return String(x || '').replace(/[*=#]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// 每個 Task 都從章節大標題 h1 開始：和上一個 Task 的 h1 相同就拿掉，避免同一個 H1 重複出現
// 回傳 { blocks, lastH1 }
// 投影片：h1 固定用結構導覽決定的大主題（各 Task 分開做，讓 AI 自己寫會出現兩個「第三部分」）；AI 寫的 h1 降成 h2，和大主題同名就拿掉
function applyMainHeading_(blocks, main) {
  const list = (Array.isArray(blocks) ? blocks : []).filter(b => b && b.t);
  if (!main || !list.length) return list;
  return [{ t: 'h1', x: main }].concat(list
    .filter(b => !(b.t === 'h1' && normHeading_(b.x) === normHeading_(main)))
    .map(b => (b.t === 'h1' ? Object.assign({}, b, { t: 'h2' }) : b))
    .filter((b, i, a) => !(b.t === 'h2' && a[i + 1] && a[i + 1].t === 'h2')));   // 降級後底下沒有內容的標題
}

// 投影片的螢光筆：一節裡超過 3 處、又超過一半都畫了，等於沒畫 → 只留第一處；表格不畫
function thinHighlights_(blocks) {
  const list = Array.isArray(blocks) ? blocks : [];
  const strip = x => String(x == null ? '' : x).replace(/==/g, '');
  const out = [];
  let sec = [];
  const flush = () => {
    const body = sec.filter(b => ['p', 'ul', 'ol', 'quote'].indexOf(b.t) >= 0);
    const hl = body.filter(b => /==/.test(b.x || ''));
    const over = hl.length > 3 && hl.length > body.length / 2;
    sec.forEach(b => out.push(over && hl.indexOf(b) > 0 ? Object.assign({}, b, { x: strip(b.x) })
      : b.t === 'table' ? Object.assign({}, b, { rows: (b.rows || []).map(r => (r || []).map(strip)) }) : b));
    sec = [];
  };
  list.forEach(b => { if (b && /^h[12]$/.test(b.t)) flush(); if (b) sec.push(b); });
  flush();
  return out;
}

function dropRepeatedH1_(blocks, lastH1) {
  const list = (Array.isArray(blocks) ? blocks : []).filter(b => b && b.t);
  if (list.length && list[0].t === 'h1' && lastH1 && normHeading_(list[0].x) === normHeading_(lastH1)) list.shift();
  let h = lastH1 || '';
  list.forEach(b => { if (b.t === 'h1' && String(b.x || '').trim()) h = String(b.x).trim(); });
  return { blocks: list, lastH1: h.slice(0, 120) };
}

// 核心重點整段加螢光筆（原本流程第 5 步：Key point 也要用螢光筆標註）
// ---------- 補強既有筆記（BOOK_EXISTING_PAGE: 'auto'：NotebookLM 草稿只加不刪） ----------

const RT_BLOCK_TYPES = ['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'quote', 'callout', 'toggle', 'to_do'];

function rtPlain_(rt) {
  return (rt || []).map(r => (r.plain_text != null ? r.plain_text : r.type === 'text' ? ((r.text && r.text.content) || '') : r.type === 'equation' ? ((r.equation && r.equation.expression) || '') : '')).join('');
}

// Notion 讀回來的 rich_text → 可以寫回去的格式（拿掉 plain_text、href）
function rtClean_(it) {
  const ann = Object.assign({}, it.annotations || {});
  if (it.type === 'text' || !it.type) {
    const t = it.text || {};
    return { type: 'text', text: { content: t.content != null ? t.content : (it.plain_text || ''), link: t.link || null }, annotations: ann };
  }
  const o = { type: it.type, annotations: ann };
  o[it.type] = it[it.type];
  if (it.type === 'mention') o.plain_text = it.plain_text;   // 只用來算長度，寫回前會拿掉
  return o;
}

function rtForWrite_(items) {
  return items.map(it => { if (it.plain_text == null) return it; const o = Object.assign({}, it); delete o.plain_text; return o; });
}

function rtLen_(it) {
  return it.type === 'text' ? it.text.content.length : it.type === 'equation' ? ((it.equation && it.equation.expression) || '').length : String(it.plain_text || '').length;
}

// 對 [start, end) 的文字套上 annotations（例如 { color: 'yellow_background' }）；已經全部是這個樣式就原樣回傳
function rtApplyRange_(items, start, end, patch) {
  const keys = Object.keys(patch);
  let pos = 0;
  let need = false;
  items.forEach(it => {
    const len = rtLen_(it);
    if (pos < end && pos + len > start && keys.some(k => it.annotations[k] !== patch[k])) need = true;
    pos += len;
  });
  if (!need) return items;
  const out = [];
  pos = 0;
  items.forEach(it => {
    const len = rtLen_(it);
    const a = Math.max(start, pos) - pos;
    const b = Math.min(end, pos + len) - pos;
    if (b <= 0 || a >= len) { out.push(it); pos += len; return; }
    if (it.type !== 'text') { out.push(Object.assign({}, it, { annotations: Object.assign({}, it.annotations, patch) })); pos += len; return; }
    const c = it.text.content;
    const piece = (s, ann) => ({ type: 'text', text: { content: s, link: it.text.link }, annotations: ann });
    if (a > 0) out.push(piece(c.slice(0, a), Object.assign({}, it.annotations)));
    out.push(piece(c.slice(a, b), Object.assign({}, it.annotations, patch)));
    if (b < len) out.push(piece(c.slice(b), Object.assign({}, it.annotations)));
    pos += len;
  });
  return out;
}

// NotebookLM 複製過來沒轉成粗體的 **字**：改成真的粗體；落單的 ** 拿掉
function fixMarkdownRt_(items) {
  const out = [];
  items.forEach(it => {
    if (it.type !== 'text' || it.text.content.indexOf('**') < 0) { out.push(it); return; }
    it.text.content.split(/(\*\*[^*\n]+?\*\*)/g).forEach(part => {
      if (!part) return;
      const bold = part.length > 4 && part.startsWith('**') && part.endsWith('**');
      const s = bold ? part.slice(2, -2) : part.replace(/\*\*/g, '');
      if (!s) return;
      out.push({ type: 'text', text: { content: s, link: it.text.link }, annotations: Object.assign({}, it.annotations, bold ? { bold: true } : {}) });
    });
  });
  return out;
}

function isFigText_(t) {
  return /\[\s*圖像描述/.test(String(t || ''));
}

function normKey_(t) {
  return String(t || '').replace(/[\s*\\=_#\[\]（）()：:，,。.]/g, '').slice(0, 40);
}

function figKey_(t) {
  const s = String(t || '');
  return normKey_(s.slice(Math.max(0, s.indexOf('圖像描述'))));
}

function headingKey_(t) {
  return normKey_(String(t || '').replace(/[（(]p\.\s*\d+(?:\s*[–\-]\s*\d+)?[）)]\s*$/, ''));
}

// 頁面狀態：圖片幾張、螢光筆（各種底色）幾段、有沒有核心重點與考點卡
// 有圖片或螢光筆 ≥ minHighlights 段＝人工整理過（finished）
function pageStats_(flat, minHighlights) {
  let images = 0;
  let highlights = 0;
  let hasKP = false;
  let hasQuiz = false;
  (flat || []).forEach(b => {
    if (b.type === 'image') images++;
    (b.rt || []).forEach(r => { if (r.annotations && /_background$/.test(r.annotations.color || '')) highlights++; });
    if (/^heading_/.test(b.type)) {
      const t = rtPlain_(b.rt);
      if (/核心重點|key\s*points?/i.test(t)) hasKP = true;
      if (t.indexOf('考點卡') >= 0) hasQuiz = true;
    }
  });
  const min = minHighlights == null ? 3 : minHighlights;
  return { images: images, highlights: highlights, hasKP: hasKP, hasQuiz: hasQuiz, finished: images > 0 || highlights >= min };
}

// 給 AI 看的筆記全文：小標標〔S編號〕、圖像描述標〔F編號〕；回傳 { text, figs: [key], secs: [key] }
function enhanceDigest_(flat, maxChars) {
  const figs = [];
  const secs = [];
  const lines = [];
  (flat || []).forEach(b => {
    if (RT_BLOCK_TYPES.indexOf(b.type) < 0) return;
    const t = rtPlain_(b.rt).trim();
    if (!t) return;
    let pre = { heading_1: '# ', heading_2: '## ', heading_3: '### ', bulleted_list_item: '- ', numbered_list_item: '1. ', quote: '> ' }[b.type] || '';
    if (b.type === 'heading_2') { secs.push(headingKey_(t)); pre += `〔S${secs.length}〕`; }
    if (isFigText_(t)) { figs.push(figKey_(t)); pre += `〔F${figs.length}〕`; }
    lines.push(pre + t);
  });
  let text = lines.join('\n');
  if (maxChars && text.length > maxChars) text = text.slice(0, maxChars) + '\n…（後面省略）';
  return { text: text, figs: figs, secs: secs };
}


// 每個區塊要怎麼改（只加樣式與頁碼，不刪字）：{ updates: [{ id, type, rt }], figs: [{ id, parent, pg, hasImg }] }
// opt：fixMd（修 **字**）、hlKP（核心重點整段螢光筆）、tags（h2 頁碼）
function planEnhance_(flat, an, opt) {
  opt = opt || {};
  const updates = [];
  const figs = [];
  const done = {};
  let inKP = false;
  (flat || []).forEach((b, i) => {
    if (RT_BLOCK_TYPES.indexOf(b.type) < 0) return;
    let items = (b.rt || []).map(rtClean_);
    const orig = JSON.stringify(rtForWrite_(items));
    const plain0 = rtPlain_(items);
    if (/^heading_/.test(b.type)) {
      const isKP = /核心重點|key\s*points?/i.test(plain0);
      if (b.type === 'heading_1') inKP = isKP;
      else if (isKP) inKP = true;
    }
    if (opt.fixMd) items = fixMarkdownRt_(items);
    const plain = rtPlain_(items);
    (an.bold || []).forEach(ph => {
      if (done[ph]) return;
      const k = plain.indexOf(ph);
      if (k < 0) return;
      done[ph] = 1;
      items = rtApplyRange_(items, k, k + ph.length, { color: HIGHLIGHT_COLOR });
    });
    if (inKP && opt.hlKP && !/^heading_/.test(b.type) && plain.trim()) items = rtApplyRange_(items, 0, plain.length, { color: HIGHLIGHT_COLOR });
    if (b.type === 'heading_2' && opt.tags && !/[（(]p\.\s*\d/.test(plain) && !/核心重點|key\s*points?|考點卡/i.test(plain)) {
      const sec = (an.secMap || {})[headingKey_(plain)];
      if (sec) items.push({ type: 'text', text: { content: sec.from === sec.to ? `（p.${sec.from}）` : `（p.${sec.from}–${sec.to}）`, link: null }, annotations: {} });
    }
    items = rtForWrite_(items);
    if (JSON.stringify(items) !== orig && items.length <= 100) updates.push({ id: b.id, type: b.type, rt: items });
    if (isFigText_(plain)) {
      let next = null;
      for (let j = i + 1; j < flat.length; j++) if (flat[j].parent === b.parent) { next = flat[j]; break; }
      figs.push({ id: b.id, parent: b.parent, pg: (an.figMap || {})[figKey_(plain)] || 0, hasImg: !!(next && next.type === 'image') });
    }
  });
  return { updates: updates, figs: figs };
}

// 圖片分給圖像描述：同一頁有幾個描述就依序各配一張，最後一個拿走那頁剩下的；沒有描述的頁不貼（不打亂既有筆記）
function assignFigImages_(figs, imgs) {
  const byPage = {};
  (imgs || []).forEach(im => { (byPage[im.p] = byPage[im.p] || []).push(im); });
  const cnt = {};
  (figs || []).forEach(f => { if (f.pg && !f.hasImg) cnt[f.pg] = (cnt[f.pg] || 0) + 1; });
  const seen = {};
  const out = [];
  (figs || []).forEach(f => {
    if (!f.pg || f.hasImg || !byPage[f.pg] || !byPage[f.pg].length) return;
    seen[f.pg] = (seen[f.pg] || 0) + 1;
    const take = seen[f.pg] >= cnt[f.pg] ? byPage[f.pg].splice(0) : byPage[f.pg].splice(0, 1);
    if (take.length) out.push({ fig: f, ks: take.map(x => x.k) });
  });
  return out;
}

// AI 回傳（編號）→ 用文字當 key（同一份分析可以套到兩個 workspace 的頁面）；原文粗體另外由 mergeBold_ 補進來
function enhanceAnalysis_(j, digest) {
  const figMap = {};
  const secMap = {};
  (j.figs || []).forEach(f => { const k = digest.figs[(+f.i || 0) - 1]; if (k && +f.pg > 0) figMap[k] = +f.pg; });
  (j.sections || []).forEach(x => { const k = digest.secs[(+x.i || 0) - 1]; if (k && +x.from > 0) secMap[k] = { from: +x.from, to: +x.to >= +x.from ? +x.to : +x.from }; });
  return {
    bold: [], boldMissing: [], boldTotal: 0,
    kpTotal: Math.max(0, Math.round(+j.kp_total || 0)),
    kpMissing: (j.kp_missing || []).map(String).map(x => x.trim()).filter(Boolean),
    figMap: figMap, secMap: secMap,
    tables: j.tables || [], issues: j.issues || []
  };
}

// 各頁碼範圍的原文粗體清單合併：同一個詞只算一次；note_text 在筆記裡找得到 → 加螢光筆，找不到 → 要補
// 回傳 { bold: [筆記裡的字串], missing: [{ term, pg, note }], total }
function mergeBold_(parts, pageText) {
  const seen = {};
  const bold = [];
  const missing = [];
  (parts || []).forEach(b => {
    const term = String((b && b.term) || '').trim();
    if (!term) return;
    const key = normHeading_(term);
    if (seen[key]) return;
    seen[key] = 1;
    const nt = String(b.note_text || '').trim();
    if (nt.length >= 2 && String(pageText || '').indexOf(nt) >= 0) { bold.push(nt); return; }
    missing.push({ term: term, pg: +b.pg || 0, note: String(b.note || '').trim() || (nt ? nt : '') });
  });
  return { bold: bold, missing: missing, total: Object.keys(seen).length };
}

function isKPText_(t) {
  return /核心重點|key\s*points?/i.test(String(t || ''));
}

// 把漏掉的原文粗體插在「頁碼對應的小節」最後、漏掉的 Key Points 插在核心重點段落最後（都只看頁面最上層的區塊）
// 回傳 { groups: [{ after: 區塊 id, blocks: 筆記區塊 }], leftover: [放不進小節的粗體], kpPlaced: 數量, hasKP }
// 已經寫進頁面的（頁面文字裡找得到那個詞）不再插，所以重跑不會重複
function planInsertions_(flat, pageId, an) {
  const top = (flat || []).filter(b => b.parent === pageId);
  const pageText = normHeading_((flat || []).map(b => rtPlain_(b.rt)).join('\n'));
  const headLevel = b => (/^heading_([123])$/.exec(b.type) || [])[1];
  const sectionEnd = i => {
    const lv = +headLevel(top[i]);
    let end = i;
    for (let j = i + 1; j < top.length; j++) {
      const l = +headLevel(top[j]);
      if (l && l <= Math.max(lv, 2)) break;
      end = j;
    }
    return top[end].id;
  };
  const groups = {};
  const order = [];
  const add = (after, block) => { if (!groups[after]) { groups[after] = []; order.push(after); } groups[after].push(block); };
  // 小節（h2）頁碼
  const secs = [];
  top.forEach((b, i) => {
    if (b.type !== 'heading_2') return;
    const t = rtPlain_(b.rt);
    if (isKPText_(t) || t.indexOf('考點卡') >= 0 || t.indexOf('自動補強') >= 0) return;
    const r = (an.secMap || {})[headingKey_(t)];
    if (r) secs.push({ i: i, from: r.from, to: r.to });
  });
  const leftover = [];
  (an.boldMissing || []).forEach(m => {
    if (!m.term || pageText.indexOf(normHeading_(m.term)) >= 0) return;
    const x = `📌 ==**${String(m.term).replace(/[*=]/g, '').trim()}**==${m.note ? '：' + m.note : ''}${m.pg ? `（p.${m.pg}）` : ''}`;
    let s = secs.find(z => m.pg && z.from <= m.pg && m.pg <= z.to);
    if (!s && m.pg) s = secs.filter(z => z.from <= m.pg).pop();
    if (s) add(sectionEnd(s.i), { t: 'ul', x: x });
    else leftover.push(Object.assign({}, m, { x: x }));
  });
  // Key Points
  const kpIdx = top.findIndex(b => headLevel(b) && isKPText_(rtPlain_(b.rt)));
  let kpPlaced = 0;
  if (kpIdx >= 0) {
    const end = sectionEnd(kpIdx);
    (an.kpMissing || []).forEach(k => {
      const probe = normHeading_(k).slice(0, 24);
      if (probe && pageText.indexOf(probe) >= 0) return;
      add(end, { t: 'ul', x: `📌 ==${k.replace(/==/g, '')}==` });
      kpPlaced++;
    });
  }
  return { groups: order.map(a => ({ after: a, blocks: groups[a] })), leftover: leftover, kpPlaced: kpPlaced, hasKP: kpIdx >= 0 };
}

// 舊筆記涵蓋率：Key Points（AI 說漏掉、而且頁面文字裡也找不到的才算漏）與原文粗體
function enhanceCoverage_(an, pageText) {
  const text = normHeading_(pageText || '');
  const kpTotal = +an.kpTotal || 0;
  const kpMiss = (an.kpMissing || []).filter(k => { const p = normHeading_(k).slice(0, 24); return !(p && text.indexOf(p) >= 0); }).length;
  const kpHad = Math.max(0, kpTotal - kpMiss);
  const boldTotal = +an.boldTotal || 0;
  const boldHad = (an.bold || []).length;
  const kp = kpTotal ? kpHad / kpTotal : 1;
  const bold = boldTotal ? boldHad / boldTotal : 1;
  return { kp: kp, bold: bold, min: Math.min(kp, bold), kpTotal: kpTotal, kpHad: kpHad, boldTotal: boldTotal, boldHad: boldHad };
}

// 頁面最後：完整性檢查（原文粗體、Key Points 各補了多少）、放不進小節的粗體、漏做的表格、可能和原文不一致的地方（只列出來請人核對，不自動改字）
function enhanceSupplementBlocks_(an, leftover, stat) {
  const tbls = (an.tables || []).filter(t => t && Array.isArray(t.rows) && t.rows.length >= 2);
  const iss = (an.issues || []).filter(x => x && String(x.quote || '').trim() && String(x.reason || '').trim());
  const out = [{ t: 'divider' }, { t: 'h2', x: '補充：原文粗體與表格（自動補強）' }];
  if (stat) {
    out.push({ t: 'p', x: `📊 **完整性檢查**：原文粗體 ${stat.boldTotal} 個 → 筆記原有 ${stat.boldHad} 個（已加螢光筆）、補上 ${stat.boldAdded} 個（📌，放在對應小節最後）`
      + (stat.kpTotal ? `；Key Points／Summary 框格 ${stat.kpTotal} 點 → 補上 ${stat.kpAdded} 點（📌，放在核心重點最後）` : '') });
  }
  (leftover || []).forEach(m => out.push({ t: 'ul', x: m.x }));
  tbls.forEach(t => {
    if (String(t.title || '').trim()) out.push({ t: 'p', x: '**' + String(t.title).replace(/\*\*/g, '').trim() + '**' });
    out.push({ t: 'table', rows: t.rows });
  });
  if (iss.length) {
    out.push({ t: 'h3', x: '⚠️ 可能和原文不一致（請核對，程式沒有改原本的字）' });
    iss.forEach(x => out.push({ t: 'ul', x: `「${String(x.quote).trim()}」：${String(x.reason).trim()}` }));
  }
  return out.length > 2 ? out : [];
}

// ---------- 頁碼標記與考點卡 ----------

// 每個 h2 標題後面加「（p.FROM–TO）」（BOOK_PAGE_TAGS）；已經有頁碼標記的不重複加
function addPageTags_(blocks, from, to) {
  const tag = +from === +to || !to ? `（p.${from}）` : `（p.${from}–${to}）`;
  return (Array.isArray(blocks) ? blocks : []).map(b => {
    if (!b || b.t !== 'h2' || !String(b.x || '').trim() || /[（(]p\.\s*\d+/.test(b.x)) return b;
    return Object.assign({}, b, { x: String(b.x).trim() + tag });
  });
}

function pageRef_(pg) {
  return +pg > 0 ? `（p.${+pg}）` : '';
}

// 考點卡 JSON（facts／mcq／cloze）→ 筆記區塊：h1「🧠 考點卡」、facts 用表格、mcq 與 cloze 的答案收在 toggle 裡
function quizBlocks_(quiz, opts) {
  const q = quiz || {};
  const pages = !opts || opts.pages !== false;   // false：題目後面不加（p.X）、必背表不放頁碼欄
  const ref_ = pg => pages && +pg > 0 ? `（p.${+pg}）` : '';
  const facts = (Array.isArray(q.facts) ? q.facts : []).filter(f => f && String(f.item || '').trim() && String(f.content || '').trim());
  const mcq = (Array.isArray(q.mcq) ? q.mcq : []).filter(m => m && String(m.q || '').trim() && Array.isArray(m.options) && m.options.length >= 2 && String(m.answer || '').trim());
  const cloze = (Array.isArray(q.cloze) ? q.cloze : []).filter(c => c && String(c.q || '').trim() && String(c.a || '').trim());
  if (!facts.length && !mcq.length && !cloze.length) return [];
  const out = [{ t: 'h1', x: '🧠 考點卡' }];
  if (facts.length) {
    out.push({ t: 'h2', x: '必背數字與分類' });
    out.push({ t: 'table', rows: pages
      ? [['項目', '內容', 'PDF 頁碼']].concat(facts.map(f => [String(f.item).trim(), String(f.content).trim(), +f.pg > 0 ? 'p.' + (+f.pg) : '']))
      : [['項目', '內容']].concat(facts.map(f => [String(f.item).trim(), String(f.content).trim()])) });
  }
  if (mcq.length) {
    out.push({ t: 'h2', x: '單選題' });
    mcq.forEach((m, i) => {
      out.push({ t: 'p', x: `**Q${i + 1}.** ${String(m.q).trim()}${ref_(m.pg)}` });
      m.options.forEach((o, k) => {
        const label = String.fromCharCode(65 + k);
        out.push({ t: 'ul', x: /^[A-Ea-e][.．、)）]\s*/.test(String(o)) ? String(o).trim() : `${label}. ${String(o).trim()}` });
      });
      const ans = String(m.answer).trim();
      out.push({ t: 'toggle', x: '看答案', kids: [{ t: 'p', x: `**${ans}**${String(m.explanation || '').trim() ? '　' + String(m.explanation).trim() : ''}` }] });
    });
  }
  if (cloze.length) {
    out.push({ t: 'h2', x: '填空卡' });
    cloze.forEach((c, i) => {
      out.push({ t: 'toggle', x: `**C${i + 1}.** ${String(c.q).trim()}${ref_(c.pg)}`, kids: [{ t: 'p', x: String(c.a).trim() }] });
    });
  }
  return out;
}

// 填空卡 → Anki 匯入用 CSV：每行「題目;答案;出處」（分號分隔；欄位裡有分號、引號、換行時用雙引號包起來）
function ankiCsv_(cloze, label) {
  const cell = v => {
    const x = String(v == null ? '' : v).replace(/\r?\n/g, ' ').trim();
    return /[;"]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x;
  };
  const lines = (Array.isArray(cloze) ? cloze : [])
    .filter(c => c && String(c.q || '').trim() && String(c.a || '').trim())
    .map(c => [cell(c.q), cell(c.a), cell(`${label}${+c.pg > 0 ? ' p.' + (+c.pg) : ''}`)].join(';'));
  return lines.length ? lines.join('\n') + '\n' : '';
}

function highlightBlocks_(blocks) {
  return (Array.isArray(blocks) ? blocks : []).map(b => {
    if (!b || ['ul', 'ol', 'p'].indexOf(b.t) < 0 || !String(b.x || '').trim()) return b;
    if (/^\*\*[^*]+\*\*[:：]?$/.test(String(b.x).trim())) return b;   // 只有粗體的分組名稱（例如「**腎囊腫 (Renal Cysts)**」）不加
    return Object.assign({}, b, { x: '==' + String(b.x).replace(/==/g, '').trim() + '==' });
  });
}

// 已寫過的內容的指紋（跨 Task 去重用）：粗體詞、括號裡的英文名詞、表格（第一欄）、表號
function seenKeysFromBlocks_(blocks) {
  const keys = [];
  const add = k => { k = normHeading_(k).replace(/[^a-z0-9\u4e00-\u9fff.]+/g, ' ').trim().slice(0, 40); if (k.length >= 3 && keys.indexOf(k) < 0) keys.push(k); };
  (Array.isArray(blocks) ? blocks : []).forEach(b => {
    if (!b) return;
    const x = String(b.x || '');
    (x.match(/\*\*([^*]+)\*\*/g) || []).forEach(m => add(m));
    (x.match(/\(([A-Za-z][^()（）]{2,60})\)/g) || []).forEach(m => add(m.slice(1, -1)));
    (x.match(/table\s*\d+[.\-]\d+/ig) || []).forEach(m => add(m.replace(/\s+/g, ' ')));
    if (b.t === 'table') add('tbl ' + tableSig_(b.rows));
  });
  return keys;
}

// 表格指紋：第一欄（跳過標題列）的英數字串起來；中英文欄名不同也比得到
function tableSig_(rows) {
  return (Array.isArray(rows) ? rows : []).slice(1, 7).map(r => String((r || [])[0] || '').replace(/[^0-9a-z.]/gi, '').toLowerCase()).join('|');
}

// 補漏檢查的結果 → 區塊：筆記裡沒出現的原文粗體詞句（簡短筆記）、沒做成表格的原文表格
// seen：前面 Task 已寫過的指紋（seenKeysFromBlocks_），寫過的粗體詞與表格不再補
function bookSupplementBlocks_(blocks, missing, tables, seen) {
  const text = normHeading_(blocksToText_(blocks));
  const prev = (Array.isArray(seen) ? seen : []).concat(seenKeysFromBlocks_(blocks));
  const known = k => { k = normHeading_(k).replace(/[^a-z0-9\u4e00-\u9fff.]+/g, ' ').trim().slice(0, 40); return k.length >= 3 && prev.indexOf(k) >= 0; };
  const termParts = t => {   // 「中文 (English)」拆成兩部分，任一部分寫過就算有
    const m = String(t).replace(/[*=]/g, '').match(/^(.*?)\s*[(（]\s*(.+?)\s*[)）]\s*$/);
    return m ? [m[1], m[2], String(t)] : [String(t)];
  };
  const terms = (Array.isArray(missing) ? missing : [])
    .filter(m => m && String(m.term || '').trim() && String(m.note || '').trim())
    .filter(m => !termParts(m.term).some(p => String(p).trim() && (text.indexOf(normHeading_(p)) >= 0 || known(p))));
  const tbls = (Array.isArray(tables) ? tables : []).filter(t => t && Array.isArray(t.rows) && t.rows.length >= 2)
    .filter(t => {
      const sig = tableSig_(t.rows);
      if (sig.replace(/\|/g, '').length >= 2 && known('tbl ' + sig)) return false;
      const no = String(t.title || '').match(/table\s*\d+[.\-]\d+/i);
      return !(no && known(no[0].replace(/\s+/g, ' ')));
    });
  if (!terms.length && !tbls.length) return [];
  const out = [{ t: 'h3', x: '補充：原文粗體與表格' }];
  terms.forEach(m => out.push({ t: 'ul', x: `==**${String(m.term).replace(/[*=]/g, '').trim()}**==：${String(m.note).trim()}` }));
  tbls.forEach(t => {
    if (String(t.title || '').trim()) out.push({ t: 'p', x: '**' + String(t.title).replace(/\*\*/g, '').trim() + '**' });
    out.push({ t: 'table', rows: t.rows });
  });
  return out;
}

// ---------- 圖片：插在對應的圖像描述後面 ----------
// imgs：[{ k: 索引, p: 頁碼 }]（本 Task 頁碼範圍內、還沒用過的圖）；fig 區塊用 pg（PDF 頁碼）對應
// 同一頁有幾個 fig 就依序各配一張，最後一個 fig 拿走那頁剩下的；沒有 fig 對應的頁面，圖放在 Task 最後
// 回傳 { blocks: 插入 { t: 'img', k } 之後的區塊, used: [索引] }
function interleaveImages_(blocks, imgs) {
  const byPage = {};
  (imgs || []).forEach(im => { (byPage[im.p] = byPage[im.p] || []).push(im); });
  const figCount = {};
  (blocks || []).forEach(b => { if (b && b.t === 'fig' && +b.pg) figCount[+b.pg] = (figCount[+b.pg] || 0) + 1; });
  const seen = {};
  const used = [];
  const out = [];
  (blocks || []).forEach(b => {
    out.push(b);
    if (!b || b.t !== 'fig' || !+b.pg || !byPage[+b.pg]) return;
    const pg = +b.pg;
    seen[pg] = (seen[pg] || 0) + 1;
    const take = seen[pg] >= figCount[pg] ? byPage[pg].splice(0) : byPage[pg].splice(0, 1);
    take.forEach(im => { out.push({ t: 'img', k: im.k, p: im.p }); used.push(im.k); });
  });
  // 沒有對到圖像描述的圖：放在涵蓋那一頁的小節最後（h2／h3 的 pg＝那一節從第幾頁開始）；沒有頁碼資訊才放整段最後
  const rest = [];
  Object.keys(byPage).map(Number).sort((a, b) => a - b).forEach(pg => byPage[pg].forEach(im => rest.push(im)));
  const heads = [];
  out.forEach((b, i) => { if (b && /^h[23]$/.test(b.t) && +b.pg > 0) heads.push({ i: i, pg: +b.pg }); });
  const at = {};
  rest.forEach(im => {
    let best = null;
    heads.forEach(h => { if (h.pg <= im.p && (!best || h.pg >= best.pg)) best = h; });
    let end = out.length;
    if (best) { for (end = best.i + 1; end < out.length && !(out[end] && /^h[123]$/.test(out[end].t)); end++); }
    (at[end] = at[end] || []).push({ t: 'img', k: im.k, p: im.p });
    used.push(im.k);
  });
  const placed = [];
  for (let i = 0; i <= out.length; i++) {
    (at[i] || []).forEach(x => placed.push(x));
    if (i < out.length) placed.push(out[i]);
  }
  return { blocks: placed, used: used };
}

// ---------- Notion 頁面配對（教科書章節 → 既有分頁） ----------

function chapterNo_(title) {
  const m = String(title || '').match(/(?:chapter|chap\.?|ch\.?)\s*[(（]?\s*(\d{1,3})\b|第\s*(\d{1,3})\s*章|^\s*(\d{1,3})(?=[\s.:：、\-_)）]|$)/i);
  return m ? +(m[1] || m[2] || m[3]) : 0;
}

// 檔名整個就是章號（「Chapter (15).pdf」「Ch 15」，拆好的教科書單章）；「Ch 3 腎臟生理 王醫師.pdf」不算
function isBareChapterName_(fileName) {
  return /^\s*(?:chapter|chap\.?|ch\.?)\s*[(（]?\s*\d{1,3}\s*[)）]?(?:\s*\(\d+\))?\s*$/i.test(baseNameKey_(fileName));
}

// 這份教科書是不是事先拆好圖片的那本（CONFIG.BOOK_IMAGE_BOOKS，預設只有 Campbell）：
// 檔名或 AI 讀到的書名有書名關鍵字；或檔名只有章號、而且書名不是其他書（AI 常把分篇名稱當成書名）
function isImageFolderBook_(fileName, bookTitle, books) {
  const has = t => (books || []).some(b => b && String(t || '').toLowerCase().includes(String(b).toLowerCase()));
  if (has(fileName) || has(bookTitle)) return true;
  return isBareChapterName_(fileName) && !/smith|tanagho|hinman|oxford|glenn|wein.?s voiding|handbook|atlas|課程|講義|lecture|course/i.test(String(bookTitle || ''));
}

// 補漏檢查列出「來源沒有根據」的內容 → 拿掉。x 要和筆記的一個區塊（或區塊裡的一段）一字不差；標題、圖不刪；
// 有下一層條列的項目不刪（會讓下一層變成孤兒）；列出的超過三成時不可信，整批不刪
function removeUnsupported_(blocks, extras) {
  const norm = t => String(t == null ? '' : t).replace(/\*\*|==/g, '').replace(/\s+/g, ' ').trim();
  const list = (extras || []).map(norm).filter(x => x.length >= 6);
  if (!list.length) return { blocks: blocks, removed: [] };
  const removed = [];
  const out = [];
  (blocks || []).forEach((b, i) => {
    if (!b || typeof b.x !== 'string' || ['p', 'ul', 'ol', 'quote', 'warn'].indexOf(b.t) < 0) { out.push(b); return; }
    const next = blocks[i + 1];
    const parent = next && (next.t === 'ul' || next.t === 'ol') && (+next.lv || 0) > (+b.lv || 0);
    if (!parent && list.indexOf(norm(b.x)) >= 0) { removed.push(norm(b.x)); return; }
    out.push(b);
  });
  if (removed.length > Math.max(3, (blocks || []).length * 0.3)) return { blocks: blocks, removed: [], distrust: removed.length };
  return { blocks: out, removed: removed };
}

// 標題（去掉空白、底線、連字號後 ≥ 6 個字）整段出現在檔名裡的頁面，取最長的；一樣長的有兩頁就不猜
function pickPageByFileName_(pages, fileName) {
  const key = t => String(t || '').toLowerCase().replace(/[\s_\-]+/g, '');
  const f = key(fileName);
  const hits = (pages || []).filter(p => key(p.title).length >= 6 && f.indexOf(key(p.title)) >= 0)
    .sort((a, b) => key(b.title).length - key(a.title).length);
  if (!hits.length || (hits[1] && key(hits[1].title).length === key(hits[0].title).length)) return null;
  return hits[0];
}

function titleWords_(t) {
  return String(t || '').toLowerCase()
    .replace(/(?:chapter|chap\.?|ch\.?)\s*[(（]?\s*\d+[)）]?|第\s*\d+\s*章|^\s*\d+[\s.:：、\-_]*/gi, ' ')
    .split(/[^a-z0-9一-鿿]+/).filter(w => w.length > 1 && ['the', 'and', 'of', 'in', 'for', 'to', 'a', 'on'].indexOf(w) < 0)
    .map(w => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w));   // 簡單的複數 → 單數（trials → trial）
}

// 兩個標題的相似度 0～1（字詞重疊比例，以較短的為分母）
function titleSimilarity_(a, b) {
  const A = titleWords_(a);
  const B = titleWords_(b);
  if (!A.length || !B.length) return 0;
  const set = {};
  B.forEach(w => { set[w] = 1; });
  const hit = A.filter(w => set[w]).length;
  return hit / Math.min(A.length, B.length);
}

// 在分頁清單裡找對應章節：章號相同（兩邊都有章號時不同就不算）或標題相似度 ≥ 0.6
function matchChapterPage_(pages, chapterNumber, chapterTitle) {
  const n = +chapterNumber || chapterNo_(chapterTitle);
  let best = null;
  let bestScore = 0;
  (pages || []).forEach(p => {
    const pn = chapterNo_(p.title);
    const sim = titleSimilarity_(p.title, chapterTitle);
    let score = 0;
    if (n && pn) score = pn === n ? 2 + sim : 0;
    else if (sim >= 0.6) score = sim;
    if (score > bestScore) { best = p; bestScore = score; }
  });
  return best;
}

// 嚴格的章節配對：章號相同「而且」標題相近（≥ 0.5）；分頁標題只有章號（沒有其他字）時章號相同就算
// 用來跨書搜尋：書名判斷錯（例如 PDF 頁首的分篇名稱「Basics of Urologic Surgery」被當成書名）時，靠章號＋章名找到正確的書
function strongChapterMatch_(pages, chapterNumber, chapterTitle) {
  const n = +chapterNumber || chapterNo_(chapterTitle);
  let best = null;
  let bestSim = -1;
  (pages || []).forEach(p => {
    const pn = chapterNo_(p.title);
    const sim = titleSimilarity_(p.title, chapterTitle);
    const ok = n ? (pn === n && (sim >= 0.5 || !titleWords_(p.title).length)) : sim >= 0.8;
    if (ok && sim > bestSim) { best = p; bestSim = sim; }
  });
  return best;
}

// 事先拆好的圖片檔名：p8_img0.jpeg → { p: 8, k: 0 }（頁碼的起點看 CONFIG.BOOK_IMAGE_PAGE_BASE）
function imageFileInfo_(name) {
  const m = String(name || '').match(/^p(\d+)[_-]img(\d+)\.(jpe?g|png|gif|webp)$/i);
  if (!m) return null;
  const ext = m[3].toLowerCase();
  return { p: +m[1], k: +m[2], mime: ext === 'png' ? 'image/png' : ext === 'gif' ? 'image/gif' : ext === 'webp' ? 'image/webp' : 'image/jpeg' };
}

// 在上層頁面的分頁裡挑「書／學會／研究類型」對應的那一頁（相似度 ≥ 0.5 取最高）
function matchContainerPage_(pages, name) {
  let best = null;
  let score = 0;
  (pages || []).forEach(p => {
    const sc = titleSimilarity_(p.title, name);
    if (sc >= 0.5 && sc > score) { best = p; score = sc; }
  });
  return best;
}

// ---------- PDF 內嵌圖片（只取 JPEG：Notion 可以直接顯示，不用解碼） ----------

// zlib／deflate 解壓（PDF 的 FlateDecode）：物件串流（ObjStm）與 PNG 類的圖。
// size：已知解開後的位元組數（圖片）→ 寫進 Uint8Array，滿了就停，比陣列快、省記憶體
function inflate_(src, size) {
  const d = src;
  let pos = 0;
  if (d.length > 2 && ((d[0] & 255) & 0x0f) === 8 && ((((d[0] & 255) << 8) | (d[1] & 255)) % 31 === 0)) pos = 2;
  let bitbuf = 0;
  let bitcnt = 0;
  const typed = size > 0 ? new Uint8Array(size) : null;
  const out = typed || [];
  let op = 0;
  const bits = n => {
    while (bitcnt < n) {
      if (pos >= d.length) throw new Error('inflate：資料不完整');
      bitbuf |= (d[pos++] & 255) << bitcnt;
      bitcnt += 8;
    }
    const v = bitbuf & ((1 << n) - 1);
    bitbuf >>>= n;
    bitcnt -= n;
    return v;
  };
  const build = lengths => {
    const count = new Array(16).fill(0);
    lengths.forEach(l => { count[l]++; });
    count[0] = 0;
    const offs = new Array(16).fill(0);
    for (let i = 1; i < 15; i++) offs[i + 1] = offs[i] + count[i];
    const symbol = [];
    lengths.forEach((l, sym) => { if (l) symbol[offs[l]++] = sym; });
    return { count: count, symbol: symbol };
  };
  const decode = h => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let len = 1; len < 16; len++) {
      code |= bits(1);
      const c = h.count[len];
      if (code - c < first) return h.symbol[index + (code - first)];
      index += c;
      first += c;
      first <<= 1;
      code <<= 1;
    }
    throw new Error('inflate：編碼錯誤');
  };
  const LB = [3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131, 163, 195, 227, 258];
  const LE = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 0];
  const DB = [1, 2, 3, 4, 5, 7, 9, 13, 17, 25, 33, 49, 65, 97, 129, 193, 257, 385, 513, 769, 1025, 1537, 2049, 3073, 4097, 6145, 8193, 12289, 16385, 24577];
  const DE = [0, 0, 0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 5, 5, 6, 6, 7, 7, 8, 8, 9, 9, 10, 10, 11, 11, 12, 12, 13, 13];
  let fixedL = null;
  let fixedD = null;
  let last = 0;
  while (!last) {
    last = bits(1);
    const type = bits(2);
    if (type === 0) {
      bitbuf = 0;
      bitcnt = 0;
      if (pos + 4 > d.length) throw new Error('inflate：資料不完整');
      const len = (d[pos] & 255) | ((d[pos + 1] & 255) << 8);
      pos += 4;
      for (let i = 0; i < len; i++) out[op++] = d[pos++] & 255;
      continue;
    }
    let lh;
    let dh;
    if (type === 1) {
      if (!fixedL) {
        const l = [];
        for (let i = 0; i < 288; i++) l.push(i < 144 ? 8 : i < 256 ? 9 : i < 280 ? 7 : 8);
        fixedL = build(l);
        fixedD = build(new Array(30).fill(5));
      }
      lh = fixedL;
      dh = fixedD;
    } else if (type === 2) {
      const nlen = bits(5) + 257;
      const ndist = bits(5) + 1;
      const ncode = bits(4) + 4;
      const ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];
      const cl = new Array(19).fill(0);
      for (let i = 0; i < ncode; i++) cl[ORDER[i]] = bits(3);
      const ch = build(cl);
      const lens = [];
      while (lens.length < nlen + ndist) {
        const sym = decode(ch);
        if (sym < 16) lens.push(sym);
        else if (sym === 16) {
          if (!lens.length) throw new Error('inflate：編碼錯誤');
          const prev = lens[lens.length - 1];
          for (let r = 3 + bits(2); r > 0; r--) lens.push(prev);
        } else if (sym === 17) { for (let r = 3 + bits(3); r > 0; r--) lens.push(0); }
        else { for (let r = 11 + bits(7); r > 0; r--) lens.push(0); }
      }
      lh = build(lens.slice(0, nlen));
      dh = build(lens.slice(nlen, nlen + ndist));
    } else {
      throw new Error('inflate：區塊類型錯誤');
    }
    for (;;) {
      if (typed && op >= size) return out;
      const sym = decode(lh);
      if (sym < 256) out[op++] = sym;
      else if (sym === 256) break;
      else {
        const li = sym - 257;
        if (li >= 29) throw new Error('inflate：編碼錯誤');
        const len = LB[li] + bits(LE[li]);
        const ds = decode(dh);
        const dist = DB[ds] + bits(DE[ds]);
        if (dist > op) throw new Error('inflate：距離錯誤');
        for (let i = 0; i < len; i++) { out[op] = out[op - dist]; op++; }
      }
    }
  }
  return out;
}

function bytesToLatin1_(arr) {
  let s = '';
  for (let i = 0; i < arr.length; i += 8192) s += String.fromCharCode.apply(null, arr.slice(i, i + 8192));
  return s;
}

// 陣列的結尾（支援巢狀 [ ]、字串 ( )）
function pdfArrayEnd_(s, i) {
  let depth = 0;
  for (let j = i; j < s.length; j++) {
    const c = s[j];
    if (c === '(') {
      let p = 0;
      for (; j < s.length; j++) {
        if (s[j] === '\\') j++;
        else if (s[j] === '(') p++;
        else if (s[j] === ')' && !--p) break;
      }
    } else if (c === '[') depth++;
    else if (c === ']' && !--depth) return j + 1;
  }
  return s.length;
}

// 取出 dict 字串裡某個 key 的值（巢狀 << >>、[ ]、間接參照 n g R、數字、名稱）
function pdfDictValue_(dict, key) {
  const re = new RegExp('/' + key + '(?![A-Za-z0-9])\\s*', 'g');
  const m = re.exec(dict);
  if (!m) return null;
  let i = re.lastIndex;
  if (dict.startsWith('<<', i)) {
    let depth = 0;
    for (let j = i; j < dict.length - 1; j++) {
      if (dict.startsWith('<<', j)) { depth++; j++; } else if (dict.startsWith('>>', j)) { depth--; j++; if (!depth) return dict.slice(i, j + 1); }
    }
    return dict.slice(i);
  }
  if (dict[i] === '[') {
    return dict.slice(i, pdfArrayEnd_(dict, i));
  }
  const ref = dict.slice(i).match(/^(\d+)\s+(\d+)\s+R/);
  if (ref) return ref[0];
  const tok = dict.slice(i).match(/^[^\s/<>\[\]()]+|^\/[^\s/<>\[\]()]+/);
  return tok ? tok[0] : null;
}

function pdfRefs_(s) {
  const out = [];
  const re = /(\d+)\s+\d+\s+R\b/g;
  let m;
  while ((m = re.exec(String(s || '')))) out.push(+m[1]);
  return out;
}

// 掃描整份 PDF 的物件（含物件串流 ObjStm 裡的）：{ 物件號: { dict, so: 串流起點, sl: 串流長度 } }
function pdfObjects_(s) {
  const objs = {};
  const re = /(\d+)\s+(\d+)\s+obj\b/g;
  let m;
  while ((m = re.exec(s))) {
    const num = +m[1];
    const start = re.lastIndex;
    const endobj = s.indexOf('endobj', start);
    let st = s.indexOf('stream', start);
    if (st >= 0 && (endobj < 0 || st < endobj) && s.slice(st - 3, st) !== 'end') {
      const dict = s.slice(start, st);
      let so = st + 6;
      if (s[so] === '\r') so++;
      if (s[so] === '\n') so++;
      // 直接寫的 /Length 後面要接 endstream；間接長度或對不上就改用搜尋 endstream
      let sl = -1;
      const lv = pdfDictValue_(dict, 'Length');
      if (lv && /^\d+$/.test(lv)) {
        sl = +lv;
        if (!s.slice(so + sl, so + sl + 16).replace(/^\s+/, '').startsWith('endstream')) sl = -1;
      }
      if (sl < 0) {
        const es = s.indexOf('endstream', so);
        sl = es < 0 ? s.length - so : es - so;
        while (sl > 0 && /[\r\n]/.test(s[so + sl - 1])) sl--;
      }
      objs[num] = { dict: dict, so: so, sl: sl };
      re.lastIndex = so + sl;
    } else {
      objs[num] = { dict: s.slice(start, endobj < 0 ? s.length : endobj) };
      if (endobj >= 0) re.lastIndex = endobj + 6;
    }
  }
  // 物件串流
  Object.keys(objs).forEach(k => {
    const o = objs[k];
    if (o.so == null || !/\/Type\s*\/ObjStm/.test(o.dict)) return;
    try {
      if (!/FlateDecode/.test(pdfDictValue_(o.dict, 'Filter') || '')) return;
      const raw = [];
      for (let i = 0; i < o.sl; i++) raw.push(s.charCodeAt(o.so + i) & 255);
      const txt = bytesToLatin1_(inflate_(raw));
      const n = +pdfDictValue_(o.dict, 'N');
      const first = +pdfDictValue_(o.dict, 'First');
      const nums = txt.slice(0, first).trim().split(/\s+/).map(Number);
      for (let i = 0; i < n; i++) {
        const on = nums[2 * i];
        const a = first + nums[2 * i + 1];
        const b = i + 1 < n ? first + nums[2 * i + 3] : txt.length;
        if (!objs[on]) objs[on] = { dict: txt.slice(a, b) };
      }
    } catch (e) {}
  });
  return objs;
}

// JPEG 標頭：找 SOF 取得寬高與色版數
function jpegInfo_(s, so, sl) {
  const end = Math.min(so + sl, so + 65536);
  if ((s.charCodeAt(so) & 255) !== 0xFF || (s.charCodeAt(so + 1) & 255) !== 0xD8) return null;
  let i = so + 2;
  while (i + 9 < end) {
    if ((s.charCodeAt(i) & 255) !== 0xFF) { i++; continue; }
    const mk = s.charCodeAt(i + 1) & 255;
    if (mk >= 0xC0 && mk <= 0xCF && [0xC4, 0xC8, 0xCC].indexOf(mk) < 0) {
      return { h: ((s.charCodeAt(i + 5) & 255) << 8) | (s.charCodeAt(i + 6) & 255), w: ((s.charCodeAt(i + 7) & 255) << 8) | (s.charCodeAt(i + 8) & 255), c: s.charCodeAt(i + 9) & 255 };
    }
    if (mk === 0xD8 || mk === 0x01 || (mk >= 0xD0 && mk <= 0xD7)) { i += 2; continue; }
    i += 2 + (((s.charCodeAt(i + 2) & 255) << 8) | (s.charCodeAt(i + 3) & 255));
  }
  return null;
}

// ---------- PDF 裡的 PNG 類圖片（FlateDecode）→ PNG ----------

// 色彩空間 → { n: 每點幾個分量（1 灰階、3 RGB、4 CMYK）, pal: 調色盤（RGB 十六進位字串） }；不支援回傳 null
function pdfColorSpace_(s, objs, v, depth) {
  v = String(v || '').trim();
  if ((depth || 0) > 4 || !v) return null;
  const ref = v.match(/^(\d+)\s+\d+\s+R$/);
  if (ref) return objs[+ref[1]] ? pdfColorSpace_(s, objs, objs[+ref[1]].dict, (depth || 0) + 1) : null;
  if (/^\[?\s*\/(DeviceRGB|RGB|CalRGB)\b/.test(v)) return { n: 3 };
  if (/^\[?\s*\/(DeviceGray|G|CalGray)\b/.test(v)) return { n: 1 };
  if (/^\[?\s*\/(DeviceCMYK|CMYK)\b/.test(v)) return { n: 4 };
  const icc = v.match(/^\[\s*\/ICCBased\s+(\d+)\s+\d+\s+R/);
  if (icc) { const n = objs[+icc[1]] ? +pdfDictValue_(objs[+icc[1]].dict, 'N') : 0; return [1, 3, 4].indexOf(n) >= 0 ? { n: n } : null; }
  const ix = v.match(/^\[\s*\/(?:Indexed|I)\s*/);
  if (!ix) return null;
  let rest = v.slice(ix[0].length);
  let base;
  if (rest[0] === '[') { const e = pdfArrayEnd_(rest, 0); base = rest.slice(0, e); rest = rest.slice(e); }
  else { const m = rest.match(/^(\d+\s+\d+\s+R|\/\w+)/); if (!m) return null; base = m[0]; rest = rest.slice(m[0].length); }
  const bc = pdfColorSpace_(s, objs, base, (depth || 0) + 1);
  const hm = rest.match(/^\s*(\d+)\s*/);
  if (!bc || bc.pal || !hm) return null;
  const count = +hm[1] + 1;
  let look = rest.slice(hm[0].length);
  let bytes = null;
  const lr = look.match(/^(\d+)\s+\d+\s+R/);
  if (lr) {
    const lo = objs[+lr[1]];
    if (!lo) return null;
    if (lo.so != null) {
      const raw = pdfBytes_(s, lo.so, lo.sl);
      const lf = pdfDictValue_(lo.dict, 'Filter') || '';
      if (lf && !/^\[?\s*\/FlateDecode\s*\]?$/.test(lf.trim())) return null;
      bytes = lf ? inflate_(raw) : raw;
    } else look = lo.dict.trim();
  }
  if (!bytes) bytes = pdfStringBytes_(look);
  if (!bytes) return null;
  let pal = '';
  for (let i = 0; i < count && i < 256; i++) pal += pdfRgb_(bytes, i * bc.n, bc.n).map(x => (x < 16 ? '0' : '') + x.toString(16)).join('');
  return { n: 1, pal: pal };
}

function pdfBytes_(s, o, l) {
  const a = new Uint8Array(l);
  for (let i = 0; i < l; i++) a[i] = s.charCodeAt(o + i) & 255;
  return a;
}

// <hex> 或 (literal) 字串 → 位元組
function pdfStringBytes_(t) {
  t = String(t || '');
  if (t[0] === '<') {
    const h = t.slice(1, t.indexOf('>')).replace(/\s+/g, '');
    const a = [];
    for (let i = 0; i < h.length; i += 2) a.push(parseInt((h.substr(i, 2) + '0').slice(0, 2), 16));
    return a;
  }
  if (t[0] !== '(') return null;
  const ESC = { n: 10, r: 13, t: 9, b: 8, f: 12 };
  const a = [];
  let depth = 1;
  for (let i = 1; i < t.length; i++) {
    let c = t[i];
    if (c === '\\') {
      c = t[++i];
      const oct = t.slice(i, i + 3).match(/^[0-7]{1,3}/);
      if (oct) { a.push(parseInt(oct[0], 8) & 255); i += oct[0].length - 1; }
      else if (c === '\r') { if (t[i + 1] === '\n') i++; }
      else if (c !== '\n') a.push(ESC[c] || t.charCodeAt(i) & 255);
      continue;
    }
    if (c === '(') depth++;
    if (c === ')' && !--depth) break;
    a.push(t.charCodeAt(i) & 255);
  }
  return a;
}

function pdfRgb_(a, i, n) {
  const v = k => a[i + k] || 0;
  if (n === 1) return [v(0), v(0), v(0)];
  if (n === 3) return [v(0), v(1), v(2)];
  return [0, 1, 2].map(k => 255 - Math.min(255, v(k) + v(3)));
}

// FlateDecode 圖片的解碼參數（存進圖片索引）；不支援回傳 null。m＝透明遮罩（SMask）的位置與參數
function pdfFlateInfo_(s, objs, o, isMask) {
  const d = o.dict;
  const num = k => {
    const v = String(pdfDictValue_(d, k) || '');
    const r = v.match(/^(\d+)\s+\d+\s+R$/);
    return +(r ? (objs[+r[1]] ? objs[+r[1]].dict.trim() : 0) : v) || 0;
  };
  if (/\/ImageMask\s+true/.test(d)) return null;
  const dec = pdfDictValue_(d, 'Decode');
  const w = num('Width');
  const h = num('Height');
  const bpc = num('BitsPerComponent') || 8;
  const cs = pdfColorSpace_(s, objs, pdfDictValue_(d, 'ColorSpace'));
  if (!cs || !w || !h || [1, 2, 4, 8].indexOf(bpc) < 0) return null;
  if (dec && !/^\[\s*(0(\.0*)?\s+1(\.0*)?\s*)+\]$/.test(dec) && !(cs.pal && /^\[\s*0\s+\d+\s*\]$/.test(dec))) return null;
  if (w * h * cs.n * bpc / 8 > 24e6) return null;                 // 太大：Apps Script 記憶體不夠
  let parm = pdfDictValue_(d, 'DecodeParms') || '';
  const pr = parm.match(/^\[?\s*(\d+)\s+\d+\s+R/);
  if (pr) parm = objs[+pr[1]] ? objs[+pr[1]].dict : '';
  const z = { w: w, h: h, b: bpc, n: cs.n, r: +((parm.match(/\/Predictor\s+(\d+)/) || [])[1] || 1) };
  if (z.r === 2 && bpc !== 8) return null;
  if (cs.pal) z.pal = cs.pal;
  if (!isMask) {
    const sm = pdfRefs_(pdfDictValue_(d, 'SMask'))[0];
    const mo = sm && objs[sm];
    if (mo && mo.so != null && /^\[?\s*\/FlateDecode\s*\]?$/.test(String(pdfDictValue_(mo.dict, 'Filter') || '').trim())) {
      const mz = pdfFlateInfo_(s, objs, mo, true);
      if (mz && mz.n === 1 && !mz.pal) z.m = { o: mo.so, l: mo.sl, z: mz };
    }
  }
  return z;
}

// 解壓、還原 predictor → 每點每分量一個位元組（調色盤是索引，灰階放大到 0–255）
function pdfFlatePixels_(bytes, z) {
  const row = Math.ceil(z.w * z.n * z.b / 8);
  const png = z.r >= 10;
  const raw = inflate_(bytes, (row + (png ? 1 : 0)) * z.h);
  const bpp = Math.max(1, z.n * z.b >> 3);
  const px = new Uint8Array(row * z.h);
  for (let y = 0; y < z.h; y++) {
    const src = y * (row + (png ? 1 : 0)) + (png ? 1 : 0);
    const f = png ? raw[src - 1] : z.r === 2 ? 1 : 0;
    const at = y * row;
    for (let x = 0; x < row; x++) {
      const a = x >= bpp ? px[at + x - bpp] : 0;
      const b = y ? px[at + x - row] : 0;
      const c = x >= bpp && y ? px[at + x - row - bpp] : 0;
      let add = 0;
      if (f === 1) add = a;
      else if (f === 2) add = b;
      else if (f === 3) add = (a + b) >> 1;
      else if (f === 4) {
        const p = a + b - c;
        const pa = Math.abs(p - a);
        const pb = Math.abs(p - b);
        const pc = Math.abs(p - c);
        add = pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
      }
      px[at + x] = (raw[src + x] + add) & 255;
    }
  }
  if (z.b === 8) return px;
  const out = new Uint8Array(z.w * z.h * z.n);
  const max = (1 << z.b) - 1;
  const per = z.w * z.n;
  for (let y = 0; y < z.h; y++) {
    for (let x = 0; x < per; x++) {
      const v = (px[y * row + (x * z.b >> 3)] >> (8 - z.b - (x * z.b & 7))) & max;
      out[y * per + x] = z.pal ? v : v * 255 / max;
    }
  }
  return out;
}

// 圖片位元組（mask＝遮罩位元組，可省略）→ PNG（Uint8Array）。長邊超過 maxEdge 會縮小；透明的地方墊白底
// deflate(Uint8Array) 回傳 raw deflate（不含標頭）的位元組
function pdfFlatePng_(bytes, z, mask, maxEdge, deflate) {
  const px = pdfFlatePixels_(bytes, z);
  let mp = null;
  if (mask && z.m) { try { mp = pdfFlatePixels_(mask, z.m.z); } catch (e) {} }
  const k = Math.max(1, Math.ceil(Math.max(z.w, z.h) / (maxEdge || 1200)));
  const W = Math.max(1, Math.floor(z.w / k));
  const H = Math.max(1, Math.floor(z.h / k));
  const pal = z.pal ? pdfStringBytes_('<' + z.pal + '>') : null;
  const line = 1 + W * 3;
  const out = new Uint8Array(line * H);
  const c = [0, 0, 0];
  for (let y = 0; y < H; y++) {
    out[y * line] = 1;                                              // PNG 的 Sub 濾鏡：比較好壓
    let l0 = 0; let l1 = 0; let l2 = 0;
    for (let x = 0; x < W; x++) {
      c[0] = c[1] = c[2] = 0;
      for (let dy = 0; dy < k; dy++) {
        for (let dx = 0; dx < k; dx++) {
          const sx = x * k + dx;
          const sy = y * k + dy;
          const i = (sy * z.w + sx) * z.n;
          let r; let g; let b;
          if (pal) { const q = px[i] * 3; r = pal[q] || 0; g = pal[q + 1] || 0; b = pal[q + 2] || 0; }
          else if (z.n === 3) { r = px[i]; g = px[i + 1]; b = px[i + 2]; }
          else if (z.n === 1) { r = g = b = px[i]; }
          else { const q = pdfRgb_(px, i, 4); r = q[0]; g = q[1]; b = q[2]; }
          if (mp) {
            const mz = z.m.z;
            const al = mp[Math.floor(sy * mz.h / z.h) * mz.w + Math.floor(sx * mz.w / z.w)];
            r = 255 + (r - 255) * al / 255; g = 255 + (g - 255) * al / 255; b = 255 + (b - 255) * al / 255;
          }
          c[0] += r; c[1] += g; c[2] += b;
        }
      }
      const r = Math.round(c[0] / (k * k));
      const g = Math.round(c[1] / (k * k));
      const b = Math.round(c[2] / (k * k));
      const at = y * line + 1 + x * 3;
      out[at] = r - l0; out[at + 1] = g - l1; out[at + 2] = b - l2;   // Uint8Array 自動取 mod 256
      l0 = r; l1 = g; l2 = b;
    }
  }
  return pngBytes_(W, H, out, deflate);
}

let CRC_T_ = null;
function crc32_(parts) {
  if (!CRC_T_) {
    CRC_T_ = [];
    for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; CRC_T_[n] = c >>> 0; }
  }
  let c = 0xFFFFFFFF;
  parts.forEach(a => { for (let i = 0; i < a.length; i++) c = CRC_T_[(c ^ a[i]) & 255] ^ (c >>> 8); });
  return (c ^ 0xFFFFFFFF) >>> 0;
}

function pngBytes_(w, h, scan, deflate) {
  const be = n => [n >>> 24 & 255, n >>> 16 & 255, n >>> 8 & 255, n & 255];
  let a = 1;
  let b = 0;
  for (let i = 0; i < scan.length; i++) { a = (a + scan[i]) % 65521; b = (b + a) % 65521; }
  const body = deflate(scan);
  const chunk = (type, datas) => {
    const t = type.split('').map(c => c.charCodeAt(0));
    return [be(datas.reduce((n, d) => n + d.length, 0)), t].concat(datas, [be(crc32_([t].concat(datas)))]);
  };
  const parts = [[137, 80, 78, 71, 13, 10, 26, 10]].concat(
    chunk('IHDR', [be(w).concat(be(h), [8, 2, 0, 0, 0])]),
    chunk('IDAT', [[0x78, 0x9C], body, be(((b << 16) | a) >>> 0)]),
    chunk('IEND', []));
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0;
  parts.forEach(p => { for (let i = 0; i < p.length; i++) out[at + i] = p[i] & 255; at += p.length; });
  return out;
}

// 純色的 JPEG（簡報轉 PDF 時，文字框陰影會變成一張張全黑底圖）：扣掉標頭後每點不到 0.025 byte。
// 用真的講義量過：陰影都 < 0.021，最簡單的圓餅圖、長條圖 > 0.04
function blankJpeg_(len, w, h) {
  return (len - 600) / (w * h) < 0.025;
}

// ---------- 太大的 .pptx 瘦身（.pptx 就是 zip）：影片、聲音換成空檔，其他原封不動搬過去 ----------

// 讀 zip 目錄。read(offset, length) 回傳位元組（可以是有號的）。[{ name, off, end, csize, cd: 目錄項目的位元組 }]
function zipDirectory_(read, size) {
  const tailLen = Math.min(size, 65557);
  const u = a => { const b = new Uint8Array(a.length); for (let i = 0; i < a.length; i++) b[i] = a[i] & 255; return b; };
  const tail = u(read(size - tailLen, tailLen));
  const n2 = (b, i) => b[i] | (b[i + 1] << 8);
  const n4 = (b, i) => (n2(b, i) + n2(b, i + 2) * 65536);
  let e = tail.length - 22;
  while (e >= 0 && n4(tail, e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('不是有效的 .pptx（可能有密碼或檔案損壞）');
  const cdSize = n4(tail, e + 12);
  const cdOff = n4(tail, e + 16);
  if (cdOff === 0xFFFFFFFF || n2(tail, e + 10) === 0xFFFF) throw new Error('zip64 格式不支援');
  const cd = u(read(cdOff, cdSize));
  const list = [];
  for (let i = 0; i + 46 <= cd.length && n4(cd, i) === 0x02014b50;) {
    const nl = n2(cd, i + 28);
    const len = 46 + nl + n2(cd, i + 30) + n2(cd, i + 32);
    let name = '';
    for (let k = 0; k < nl; k++) name += String.fromCharCode(cd[i + 46 + k]);
    list.push({ name: name, off: n4(cd, i + 42), csize: n4(cd, i + 20), cd: cd.slice(i, i + len) });
    i += len;
  }
  if (!list.length || list.length !== n2(tail, e + 10)) throw new Error('.pptx 的目錄讀不完整');
  const byOff = list.slice().sort((a, b) => a.off - b.off);
  byOff.forEach((x, i) => { x.end = i + 1 < byOff.length ? byOff[i + 1].off : cdOff; });
  return byOff;
}

// 決定換掉哪些：影片、聲音全部；還是太大才換圖（先找一張就夠的裡面最小的，沒有就從最大的開始）
function planSlimZip_(dir, size, limit) {
  const drop = {};
  let total = size;
  const take = (x, kind) => { drop[x.name] = kind; total -= x.end - x.off; };
  dir.forEach(x => { if (/^ppt\/media\/.+\.(mp4|m4v|mov|avi|wmv|mpe?g|mkv|webm|flv|3gp|asf|ts|mp3|m4a|wav|wma|aac|aiff?|ogg|au)$/i.test(x.name)) take(x, 'av'); });
  const imgs = dir.filter(x => /^ppt\/media\/.+\.(png|jpe?g|gif|bmp|tiff?|emf|wmf|wdp|hdp)$/i.test(x.name)).sort((a, b) => a.csize - b.csize);
  while (total > limit && imgs.length) {
    const i = imgs.findIndex(x => x.end - x.off >= total - limit);
    take(imgs.splice(i < 0 ? imgs.length - 1 : i, 1)[0], 'img');
  }
  const kinds = Object.keys(drop).map(k => drop[k]);
  return { drop: drop, ok: total <= limit, av: kinds.filter(k => k === 'av').length, img: kinds.filter(k => k === 'img').length };
}

// 新 zip 的內容：[{ from, len }（照抄原檔這一段）或 { bytes }]，size＝總長度
function slimZipSegments_(dir, drop) {
  const PNG1 = [137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1, 0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 13, 73, 68, 65, 84,
    120, 156, 99, 248, 255, 255, 255, 127, 0, 9, 251, 3, 253, 5, 67, 69, 202, 0, 0, 0, 0, 73, 69, 78, 68, 174, 66, 96, 130];   // 1×1 白點
  const le = (n, k) => { const a = []; for (let i = 0; i < k; i++) { a.push(n % 256); n = Math.floor(n / 256); } return a; };
  const segs = [];
  const cds = [];
  let at = 0;
  const push = (seg, len) => {
    const last = segs[segs.length - 1];
    if (seg.from != null && last && last.from != null && last.from + last.len === seg.from) last.len += len;
    else segs.push(seg.from != null ? { from: seg.from, len: len } : seg);
    at += len;
  };
  dir.forEach(x => {
    const cd = Array.from(x.cd);
    const put = (i, a) => a.forEach((v, k) => { cd[i + k] = v; });
    put(42, le(at, 4));
    if (drop[x.name]) {
      const data = drop[x.name] === 'img' ? PNG1 : [0];
      const crc = le(crc32_([data]), 4);
      const len = le(data.length, 4);
      const name = cd.slice(46, 46 + cd[28] + cd[29] * 256);
      const flag = [0, cd[9] & 8];                                  // 只留 UTF-8 檔名的標記
      put(8, flag); put(10, [0, 0]); put(16, crc); put(20, len); put(24, len);
      const head = [0x50, 0x4b, 3, 4, 20, 0].concat(flag, [0, 0], cd.slice(12, 16), crc, len, len, le(name.length, 2), [0, 0], name, data);
      push({ bytes: head }, head.length);
    } else push({ from: x.off }, x.end - x.off);
    cds.push(cd);
  });
  const cdAt = at;
  const dirBytes = [].concat.apply([], cds);
  const tail = dirBytes.concat([0x50, 0x4b, 5, 6, 0, 0, 0, 0], le(dir.length, 2), le(dir.length, 2), le(dirBytes.length, 4), le(cdAt, 4), [0, 0]);
  push({ bytes: tail }, tail.length);
  return { segs: segs, size: at };
}

// PDF（latin1 字串）→ { pages: 頁數, images: [{ p: 頁碼, o: 位移, l: 長度, w, h }] }
// 收 JPEG（DCTDecode，RGB／灰階）與 PNG 類（FlateDecode，多一個 z＝解碼要用的參數，貼圖時由 pdfFlatePng_ 轉成 PNG）；
// 寬高 ≥ minPx；同一張圖出現在 ≥ 3 頁（頁首 logo、簡報背景）不收
function pdfImageIndex_(s, opt) {
  opt = opt || {};
  const minPx = opt.minPx || 150;
  const maxBytes = opt.maxBytes || 5 * 1024 * 1024;
  const objs = pdfObjects_(s);
  const dictOf = v => {
    if (!v) return '';
    const r = String(v).match(/^(\d+)\s+\d+\s+R$/);
    return r ? (objs[+r[1]] ? objs[+r[1]].dict : '') : String(v);
  };
  const roots = s.match(/\/Root\s+(\d+)\s+\d+\s+R/g) || [];
  const rootNum = roots.length ? +roots[roots.length - 1].match(/(\d+)/)[1] : 0;
  const pages = [];
  const visit = (num, inheritedRes, depth) => {
    if (depth > 30 || !objs[num]) return;
    const d = objs[num].dict;
    const res = pdfDictValue_(d, 'Resources') || inheritedRes;
    if (/\/Type\s*\/Pages\b/.test(d)) pdfRefs_(pdfDictValue_(d, 'Kids')).forEach(k => visit(k, res, depth + 1));
    else if (/\/Type\s*\/Page\b/.test(d)) pages.push({ res: res });
  };
  if (rootNum && objs[rootNum]) {
    const pv = pdfDictValue_(objs[rootNum].dict, 'Pages');
    pdfRefs_(pv).slice(0, 1).forEach(n => visit(n, null, 0));
  }
  const pagesOf = {};
  const imageRefs = (res, depth, acc) => {
    if (depth > 3) return;
    const xo = dictOf(pdfDictValue_(dictOf(res), 'XObject'));
    pdfRefs_(xo).forEach(n => {
      const o = objs[n];
      if (!o) return;
      if (/\/Subtype\s*\/Image/.test(o.dict)) acc[n] = 1;
      else if (/\/Subtype\s*\/Form/.test(o.dict)) imageRefs(pdfDictValue_(o.dict, 'Resources'), depth + 1, acc);
    });
  };
  pages.forEach((pg, i) => {
    const acc = {};
    imageRefs(pg.res, 0, acc);
    Object.keys(acc).forEach(n => { (pagesOf[n] = pagesOf[n] || []).push(i + 1); });
  });
  const images = [];
  Object.keys(pagesOf).forEach(n => {
    const o = objs[n];
    if (pagesOf[n].length >= 3 || o.so == null) return;
    const f = pdfDictValue_(o.dict, 'Filter') || '';
    if (/^\[?\s*\/(FlateDecode|Fl)\s*\]?$/.test(f.trim())) {
      let z = null;
      try { z = pdfFlateInfo_(s, objs, o); } catch (e) {}
      if (!z || z.w < minPx || z.h < minPx || o.sl > maxBytes * 2 || o.sl < z.w * z.h * z.n * 0.002) return;   // 最後一項：純色（色塊、陰影）
      images.push({ p: pagesOf[n][0], o: o.so, l: o.sl, w: z.w, h: z.h, mime: 'image/png', z: z });
      return;
    }
    if (!/DCTDecode/.test(f) || /\[.*\/(?!DCTDecode)\w+.*\]/.test(f.replace('/DCTDecode', '')) || /\/Decode\s*\[/.test(o.dict)) return;
    if (o.sl > maxBytes) return;
    const info = jpegInfo_(s, o.so, o.sl);
    if (!info || info.c === 4 || info.w < minPx || info.h < minPx || blankJpeg_(o.sl, info.w, info.h)) return;
    images.push({ p: pagesOf[n][0], o: o.so, l: o.sl, w: info.w, h: info.h });
  });
  images.sort((a, b) => a.p - b.p || a.o - b.o);
  return { pages: pages.length, images: images };
}

// ---------- 逐字稿 ----------

function normTs_(ts) {
  const p = String(ts || '').split(':').map(x => x.trim());
  if (p.length < 2 || p.some(x => !/^\d+$/.test(x))) return '';
  if (p.length === 2) p.unshift('0');
  return p.map(x => String(+x).padStart(2, '0')).join(':');
}

function tsToSec_(ts) {
  const n = normTs_(ts);
  if (!n) return -1;
  const p = n.split(':').map(Number);
  return p[0] * 3600 + p[1] * 60 + p[2];
}

const TS_LINE_RE = /^\[(\d{1,2}:\d{2}(?::\d{2})?)\]\s*(.*)$/;

// 字幕檔（.srt／.vtt）→「[hh:mm:ss] 文字」逐行
function srtToTranscript_(text) {
  const s = String(text || '').replace(/\r/g, '');
  if (!/-->/.test(s)) return s;
  const out = [];
  s.split(/\n\s*\n/).forEach(block => {
    const L = block.split('\n').map(x => x.trim()).filter(Boolean);
    const k = L.findIndex(x => x.includes('-->'));
    if (k < 0) return;
    const start = L[k].split('-->')[0].trim().replace(',', '.').split('.')[0];
    const body = L.slice(k + 1).join(' ').replace(/<[^>]+>/g, '').trim();
    if (body) out.push(`[${normTs_(start)}] ${body}`);
  });
  return out.join('\n');
}

// 逐字稿切成段落（每段約 target 字），段號從 1 開始；盡量在有時間戳記的行切
function segmentTranscript_(text, target) {
  target = target || 700;
  const lines = [];
  String(text || '').replace(/\r/g, '').split('\n').forEach(l => {
    const t = l.trim();
    if (!t) return;
    if (t.length > target * 1.5) chunkText_(t, target).forEach(c => c.trim() && lines.push(c.trim()));
    else lines.push(t);
  });
  const hasTs = lines.some(l => TS_LINE_RE.test(l));
  const segs = [];
  let cur = null;
  let lastTs = '';
  const flush = () => { if (cur && cur.lines.length) segs.push({ i: segs.length + 1, ts: cur.ts, text: cur.lines.join('\n') }); cur = null; };
  lines.forEach(l => {
    const m = l.match(TS_LINE_RE);
    const ts = m ? normTs_(m[1]) : '';
    if (cur && cur.len >= target && (!hasTs || ts || cur.len >= target * 2)) flush();
    if (!cur) cur = { ts: ts || lastTs, lines: [], len: 0 };
    cur.lines.push(l);
    cur.len += l.length;
    if (ts) lastTs = ts;
  });
  flush();
  return segs;
}

function formatSegments_(segs, from, to) {
  return (segs || []).slice(Math.max(0, from - 1), to)
    .map(s => `〔S${s.i}${s.ts ? ' ' + s.ts : ''}〕\n${s.text}`)
    .join('\n\n');
}

function segmentsChars_(segs, from, to) {
  return (segs || []).slice(Math.max(0, from - 1), to).reduce((n, s) => n + s.text.length, 0);
}

// AI 給的範圍（from／to 段號）整理成「從 lo 到 hi 連續、不重疊、不遺漏」
function repairRanges_(items, lo, hi) {
  const list = (items || []).map(x => Object.assign({}, x, { from: Math.round(+x.from), to: Math.round(+x.to) }))
    .filter(x => isFinite(x.from) && isFinite(x.to));
  list.forEach(x => {
    x.from = Math.max(lo, Math.min(hi, x.from));
    x.to = Math.max(lo, Math.min(hi, x.to));
    if (x.to < x.from) { const t = x.from; x.from = x.to; x.to = t; }
  });
  list.sort((a, b) => a.from - b.from || a.to - b.to);
  const out = [];
  let next = lo;
  for (const x of list) {
    if (next > hi) break;
    if (x.to < next) continue;          // 完全被前一個涵蓋
    x.from = next;                      // 中間有缺口就併到這一段
    out.push(x);
    next = x.to + 1;
  }
  if (out.length) out[out.length - 1].to = hi;
  return out;
}

// 太長的 Task（字數 > maxChars）平均拆成 Part 1、Part 2…
function splitBigTasks_(tasks, segs, maxChars) {
  const out = [];
  (tasks || []).forEach(t => {
    const total = segmentsChars_(segs, t.from, t.to);
    const n = Math.min(t.to - t.from + 1, Math.ceil(total / maxChars));
    if (n <= 1) { out.push(t); return; }
    const per = total / n;
    let start = t.from;
    let acc = 0;
    let part = 1;
    for (let i = t.from; i <= t.to; i++) {
      acc += segs[i - 1].text.length;
      const remainingSegs = t.to - i;
      const remainingParts = n - part;
      if ((acc >= per * part && remainingParts > 0 && remainingSegs >= remainingParts) || i === t.to) {
        out.push(Object.assign({}, t, { title: `${t.title}（Part ${part}）`, from: start, to: i }));
        start = i + 1;
        part++;
        if (i === t.to) break;
      }
    }
  });
  return out;
}

// 截斷的逐字稿：去掉最後一個（可能不完整的）時間戳記行之後的內容，回傳要接續的時間
function trimToLastTs_(text) {
  const L = String(text || '').replace(/\s+$/, '').split('\n');
  for (let k = L.length - 1; k >= 0; k--) {
    const m = L[k].trim().match(TS_LINE_RE);
    if (m && k > 0) return { text: L.slice(0, k).join('\n'), ts: normTs_(m[1]) };
  }
  return { text: String(text || ''), ts: '' };
}

// 接續轉錄：丟掉早於接續點的行
function mergeContinuation_(prev, next, fromTs) {
  const from = tsToSec_(fromTs);
  const L = String(next || '').replace(/\r/g, '').split('\n');
  let started = from < 0;
  const kept = [];
  L.forEach(l => {
    const m = l.trim().match(TS_LINE_RE);
    if (!started && m && tsToSec_(m[1]) >= from) started = true;
    if (started) kept.push(l);
  });
  const add = kept.join('\n').trim();
  return add ? String(prev || '').replace(/\s+$/, '') + '\n' + add : String(prev || '');
}

// ---------- 影片：畫面上的投影片 ----------

const VIDEO_MIME = { mp4: 'video/mp4', mov: 'video/mov', webm: 'video/webm' };

// 檔名是影片就回傳給 Gemini 用的類型；雲端硬碟標成 audio/ 的 mp4、webm 是純錄音
function videoMime_(name, driveMime) {
  const ext = (String(name || '').toLowerCase().match(/\.([a-z0-9]+)$/) || [])[1];
  if (!VIDEO_MIME[ext] || /^audio\//.test(driveMime || '')) return '';
  return VIDEO_MIME[ext];
}

// 影片分段看：[{from, to}]（秒）；to = 0 是看到影片結束。lastSec 是逐字稿最後一個時間點，每段起點都在它之前
function screenWindows_(lastSec, windowSec) {
  const n = Math.max(1, Math.ceil((lastSec || 0) / windowSec));
  return Array.from({ length: n }, (_, i) => ({ from: i * windowSec, to: i === n - 1 ? 0 : (i + 1) * windowSec }));
}

// AI 抄回來的投影片 → [{s: 秒, text}]。分段看時 AI 可能用「這一段裡」的時間：全部都比起點早就加上起點
function parseScreen_(text, offsetSec) {
  const out = [];
  String(text || '').replace(/\r/g, '').split('\n').forEach(l => {
    const m = l.trim().match(TS_LINE_RE);
    if (m) out.push({ s: tsToSec_(m[1]), text: m[2] });
    else if (out.length && l.trim()) out[out.length - 1].text += '\n' + l.replace(/\s+$/, '');
  });
  const list = out.map(x => ({ s: x.s, text: x.text.trim() })).filter(x => x.text && x.text !== '無');
  if (offsetSec && list.length && list.every(x => x.s < offsetSec - 5)) list.forEach(x => { x.s += offsetSec; });
  return list;
}

function formatScreen_(entries) {
  const two = n => String(n).padStart(2, '0');
  return (entries || []).map(e => `[${two(Math.floor(e.s / 3600))}:${two(Math.floor(e.s / 60) % 60)}:${two(e.s % 60)}] ${e.text}`).join('\n');
}

// from～to 秒之間畫面上的投影片，加上開始時正停在畫面上的那一張
function screenForRange_(entries, from, to, max) {
  const list = (entries || []).slice().sort((a, b) => a.s - b.s);
  let first = 0;
  list.forEach((e, i) => { if (e.s <= from) first = i; });
  const s = formatScreen_(list.filter((e, i) => i >= first && e.s < to));
  return s.length > max ? s.slice(0, max) + '…' : s;
}

// ---------- Gemini 錯誤判讀 ----------
// 回傳 kind：minute（每分鐘上限，等一下就好）／day（今天用完）／zero（免費版不能用，limit: 0）／other

function parseGeminiError_(code, body) {
  let msg = '';
  let details = [];
  try {
    const j = JSON.parse(body);
    msg = (j.error && j.error.message) || '';
    details = (j.error && j.error.details) || [];
  } catch (e) {
    msg = String(body || '');
  }
  let retrySec = 0;
  let perDay = false;
  let perMin = false;
  details.forEach(d => {
    const ty = String(d['@type'] || '');
    if (/RetryInfo/.test(ty) && d.retryDelay) retrySec = parseFloat(d.retryDelay) || 0;
    if (/QuotaFailure/.test(ty)) {
      (d.violations || []).forEach(v => {
        const q = String(v.quotaId || '') + ' ' + String(v.quotaMetric || '');
        if (/PerDay/i.test(q)) perDay = true;
        if (/PerMinute/i.test(q)) perMin = true;
      });
    }
  });
  if (!retrySec) {
    const m = msg.match(/retry in ([\d.]+)\s*s/i);
    if (m) retrySec = parseFloat(m[1]);
  }
  let kind = 'other';
  if (code === 429) {
    if (/limit:\s*0(?!\.\d)\b/.test(msg)) kind = 'zero';
    else if (perDay) kind = 'day';
    else kind = 'minute';
  }
  return { kind: kind, retrySec: retrySec, perMin: perMin, message: msg };
}

// Gemini 免費額度在太平洋時間午夜重置（台灣 15:00 或 16:00）
function nextPacificMidnightMs_(now) {
  const y = new Date(now).getUTCFullYear();
  const mar8 = new Date(Date.UTC(y, 2, 8)).getUTCDay();
  const nov1 = new Date(Date.UTC(y, 10, 1)).getUTCDay();
  const dstStart = Date.UTC(y, 2, 8 + (7 - mar8) % 7, 10);   // 3 月第二個週日 02:00 PST
  const dstEnd = Date.UTC(y, 10, 1 + (7 - nov1) % 7, 9);     // 11 月第一個週日 02:00 PDT
  const off = (now >= dstStart && now < dstEnd) ? 7 : 8;
  const local = new Date(now - off * 3600e3);
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + 1) + off * 3600e3;
}

// ---------- 檔名 ----------

function isValidIsoDate_(iso) {
  const p = String(iso).split('-').map(Number);
  const d = new Date(Date.UTC(p[0], p[1] - 1, p[2]));
  return d.getUTCFullYear() === p[0] && d.getUTCMonth() + 1 === p[1] && d.getUTCDate() === p[2];
}

// 檔名裡的日期（20261128、2026-11-28、261128）；找不到回 ''
// ---------- AI 文字的機械修正（寫進 Notion 前） ----------
// 只修一定是錯的：JSON 把 LaTeX 的 \neq、\times、\beta… 吃成換行／tab／退格；俄文、韓文、日文假名等不該出現的文字；簡體字（只收繁體不會用的字）
const NOTE_S2T_ = { '拟': '擬', '们': '們', '这': '這', '个': '個', '为': '為', '与': '與', '时': '時', '说': '說', '应': '應', '发': '發', '对': '對', '门': '門',
  '药': '藥', '疗': '療', '术': '術', '肾': '腎', '输': '輸', '剂': '劑', '胆': '膽', '检': '檢', '压': '壓', '张': '張', '肿': '腫', '尔': '爾', '诊': '診',
  '断': '斷', '经': '經', '缩': '縮', '证': '證', '据': '據', '议': '議', '试': '試', '验': '驗', '较': '較', '变': '變', '会': '會', '后': '後', '见': '見' };
const NOTE_ODD_SCRIPT_ = /[\u0400-\u052F\u0590-\u05FF\u0600-\u06FF\u0E00-\u0E7F\u3040-\u30FF\u1100-\u11FF\uAC00-\uD7AF]+/g;

function fixNoteText_(x) {
  let s = String(x == null ? '' : x);
  if (s.indexOf('$') >= 0) {
    s = s.replace(/\$\s*\n\s*eq\s*\$/g, '≠').replace(/\n(eq|eq|abla|ot|u)(?=[\s$\\{}^_]|$)/g, '\\n$1')
      .replace(/\t(imes|ext|heta|au|o)(?=[\s$\\{}^_]|$)/g, '\\t$1').replace(/\x08(eta)/g, '\\b$1').replace(/\f(rac)/g, '\\f$1').replace(/\r(ight|ho)/g, '\\r$1');
  }
  s = s.replace(NOTE_ODD_SCRIPT_, '');
  return s.replace(/[\u4E00-\u9FFF]/g, c => NOTE_S2T_[c] || c);
}

// 整份 JSON 區塊（x 文字、表格 cells、kids）都過一次 fixNoteText_；回傳修了幾處，給執行紀錄用
function fixNoteBlocks_(list) {
  let n = 0;
  const fix = v => { const f = fixNoteText_(v); if (f !== String(v)) n++; return f; };
  const walk = arr => (Array.isArray(arr) ? arr : []).forEach(b => {
    if (!b || typeof b !== 'object') return;
    if (typeof b.x === 'string') b.x = fix(b.x);
    ['rows', 'cells', 'header'].forEach(k => {
      if (Array.isArray(b[k])) b[k] = b[k].map(r => Array.isArray(r) ? r.map(c => typeof c === 'string' ? fix(c) : c) : typeof r === 'string' ? fix(r) : r);
    });
    if (b.kids) walk(b.kids);
  });
  walk(list);
  return n;
}

// 核心重點只有第一點在第一層、其他全掉到第二層（AI 把第一點當成分組標題）：第一點是完整句子就整組拉回第一層
function flattenLoneKeyPoint_(list) {
  const arr = Array.isArray(list) ? list : [];
  const lis = arr.filter(b => b && /^(ul|ol|li)$/i.test(String(b.t || '')));
  const top = lis.filter(b => !(+b.lv >= 1));
  if (top.length !== 1 || lis.length < 3) return arr;
  const first = String(top[0].x || '').replace(/\*\*/g, '');
  if (first.length < 30 || !/[：:，。；]/.test(first)) return arr;
  lis.forEach(b => { if (+b.lv >= 1) b.lv = 0; });
  return arr;
}

// ---------- 會議清單（名稱、日期、別名）：同一場會議不同天上傳的投影片歸在一起 ----------
// 清單：[{ n: 'UroNext', d: '2026-12-19', a: ['泌尿新知'] }]，存在指令碼屬性 NOTE_MEETINGS_V1（Notes.gs）
function meetNorm_(s) {
  return String(s || '').toLowerCase().replace(/(?:19|20)\d{2}年?/g, '').replace(/[\s_\-–—.,，、:：;；()（）\[\]【】「」『』'"&＆/\\|｜]+/g, '');
}

// 檔名、標題、封面會議名裡出現會議名稱或別名（去掉空白、年份、標點後比對，至少 3 個字）；多個符合取最長的
function findMeeting_(text, list) {
  const t = meetNorm_(text);
  let best = null;
  let bl = 0;
  if (!t) return null;
  (list || []).forEach(m => {
    [m.n].concat(m.a || []).forEach(w => {
      const k = meetNorm_(w);
      if (k.length >= 3 && t.indexOf(k) >= 0 && k.length > bl) { best = m; bl = k.length; }
    });
  });
  return best;
}

// 控制台編輯用：一行一場「名稱｜日期｜別名、別名」（日期、別名可空白）
function parseMeetings_(text) {
  const out = [];
  String(text || '').split(/\n/).forEach(line => {
    const p = line.split(/[｜|]/).map(x => x.trim());
    const n = (p[0] || '').slice(0, 40);
    if (!n || out.some(m => meetNorm_(m.n) === meetNorm_(n))) return;
    const d = /^\d{4}-\d{2}-\d{2}$/.test(p[1] || '') ? p[1] : '';
    const a = (p[2] || '').split(/[,，、;；]/).map(x => x.trim().slice(0, 40)).filter(x => x && meetNorm_(x).length >= 3).slice(0, 8);
    out.push({ n: n, d: d, a: a });
  });
  return out.slice(0, 100);
}

function meetingsText_(list) {
  return (list || []).map(m => [m.n, m.d || '', (m.a || []).join('、')].join('｜').replace(/｜+$/, '')).join('\n');
}

// 同一批上傳：任何一個檔名有日期或會議名稱，整批都用（ref＝上傳時間，給只有月日的檔名補年份）
function batchGuess_(names, list, ref) {
  let date = '';
  let meeting = null;
  (names || []).forEach(n => {
    if (!date) date = extractDateFromName_(n, ref);
    if (!meeting) meeting = findMeeting_(n, list);
  });
  return { date: date, meeting: meeting ? meeting.n : '' };
}

// AI 讀到的封面日期：格式對、在上傳前 400 天到上傳後 1 天內才用
function coverDate_(s, ref) {
  const v = String(s || '').trim();
  if (!/^\d{4}-\d{2}-\d{2}$/.test(v) || !isValidIsoDate_(v)) return '';
  const t = new Date(v + 'T12:00:00').getTime();
  const r = ref ? new Date(ref).getTime() : Date.now();
  return t <= r + 864e5 && t >= r - 400 * 864e5 ? v : '';
}

// 會議名稱 → 分類：「UroNext 2026」→「UroNext」，「2026 TUA 年會」→「TUA 年會」；拿掉年份、括號、逗號
function meetingTag_(name) {
  return String(name || '').replace(/[（(][^）)]*[）)]/g, ' ').replace(/(?:^|\s)(?:19|20)\d{2}(?:年)?(?=\s|$)/g, ' ')
    .replace(/[,，]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40);
}

// 標題看起來像檔名（有底線或副檔名）：真正的課名、章名幾乎不會有底線
function fileLikeTitle_(t) {
  const s = String(t || '').trim();
  return !!s && (/_/.test(s) || /\.(pptx?|pdf|key|docx?)$/i.test(s));
}

// 檔名整理成標題：拿掉副檔名、開頭的「3_」「投影片PDF_」，底線換空白
function tidyFileTitle_(t) {
  return String(t || '').replace(/\.(pptx?|pdf|key)$/i, '').replace(/^(?:投影片PDF_)?\d{1,2}_/, '')
    .replace(/_+/g, ' ').replace(/\s+/g, ' ').trim();
}

// ref（選填，檔案建立時間）：檔名只有月日（例如「_1219」）時用 ref 的年份補，補出來比 ref 晚超過 31 天就算前一年
function extractDateFromName_(name, ref) {
  const s = String(name || '');
  const full = s.match(/(?:^|\D)(20\d{2})[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])(?:\D|$)/);
  if (full) {
    const iso = `${full[1]}-${full[2]}-${full[3]}`;
    if (isValidIsoDate_(iso)) return iso;
  }
  const short = s.match(/(?:^|\D)(\d{2})(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?:\D|$)/);
  if (short) {
    const iso = `20${short[1]}-${short[2]}-${short[3]}`;
    if (isValidIsoDate_(iso)) return iso;
  }
  const md = ref ? s.match(/(?:^|[_\-\s.(（])(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01])(?=[_\-\s.)）]|$)/) : null;
  if (md) {
    const r = new Date(ref);
    if (!isNaN(r.getTime())) {
      let y = r.getFullYear();
      if (new Date(y, +md[1] - 1, +md[2]).getTime() - r.getTime() > 31 * 864e5) y--;
      const iso = `${y}-${md[1]}-${md[2]}`;
      if (isValidIsoDate_(iso)) return iso;
    }
  }
  return '';
}

// 「[分類] 課程名稱 part2.m4a」→ { userTitle, userTags }；預設檔名（新錄音 12）回傳 userTitle=null
function parseFilenameMeta_(fileName) {
  const rawBaseName = String(fileName || '').replace(/\.[^/.]+$/, '').trim();
  let w = rawBaseName;
  let userTags = [];
  const tag = w.match(/^\[([^\]]+)\]\s*(.*)$/);
  if (tag) {
    userTags = tag[1].split(/[,，、]/).map(t => t.trim()).filter(Boolean);
    w = tag[2].trim();
  }
  // 日期已經另外存在「上課日期」欄位，標題不用重複
  w = w.replace(/(^|[\s_\-])(20\d{2}[-_.]?(0[1-9]|1[0-2])[-_.]?(0[1-9]|[12]\d|3[01])|\d{2}(0[1-9]|1[0-2])(0[1-9]|[12]\d|3[01]))(?=$|[\s_\-])/g, ' ')
    .replace(/^[\s_\-]+|[\s_\-]+$/g, '').trim();
  w = w
    .replace(/[\s_-]*(?:part|pt|p|段|節)[\s_-]*\d+$/i, '')
    .replace(/[\s_-]*[（(]\s*\d+\s*[）)]$/, '')
    .replace(/[\s_-]+[上中下]$/, '')
    .trim();
  const isDefault = /^(新錄音|錄音|語音備忘錄|語音|recording|voice|audio|memo|track|rec)[\s_-]*[\d_-]*$/i.test(w)
    || /^[\d\s_-]+$/.test(w)
    || w.length === 0;
  return { rawBaseName: rawBaseName, userTitle: isDefault ? null : w, userTags: userTags };
}

// 去副檔名、去 Google 表單加上的「 - 上傳者」以外的部分，用來配對同名的錄音與投影片
function baseNameKey_(fileName) {
  return String(fileName || '').replace(/\.[^/.]+$/, '').trim().toLowerCase();
}

// 範本代換 {{KEY}}
function fill_(tpl, vars) {
  return String(tpl).replace(/\{\{(\w+)\}\}/g, (m, k) => (vars && vars[k] != null ? String(vars[k]) : ''));
}

// 解析 Gemini 回傳的 JSON（去掉 ``` 包裝）
function parseJsonLoose_(text) {
  const s = String(text || '').replace(/^\s*```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  return JSON.parse(s);
}

// ---------- 重複內容、空標題、核心重點位置 ----------

// 兩段文字的相似度（字元 3-gram Jaccard，忽略空白、標點、時間戳記）
function textSim_(a, b) {
  const norm = s => String(s || '').replace(/\[\d{1,2}:\d{2}(?::\d{2})?\]|【[^】]*】|〔[^〕]*〕/g, '').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();
  const grams = s => { const g = new Set(); for (let i = 0; i + 3 <= s.length; i++) g.add(s.slice(i, i + 3)); return g; };
  const A = grams(norm(a));
  const B = grams(norm(b));
  if (!A.size || !B.size) return 0;
  let inter = 0;
  A.forEach(x => { if (B.has(x)) inter++; });
  return inter / (A.size + B.size - inter);
}

// 接續轉錄的新內容：和前面逐字稿重複（相似度 ≥ th）的段落丟掉
function dedupeAgainst_(prev, add, th) {
  th = th || 0.45;
  const chunks = s => {
    const out = [];
    let cur = [];
    let len = 0;
    String(s || '').split('\n').forEach(l => {
      if (!l.trim()) return;
      cur.push(l);
      len += l.length;
      if (len >= 300) { out.push(cur.join('\n')); cur = []; len = 0; }
    });
    if (cur.length) out.push(cur.join('\n'));
    return out;
  };
  const P = chunks(prev);
  let dropped = 0;
  const kept = chunks(add).filter(c => {
    const dup = P.some(p => textSim_(p, c) >= th);
    if (dup) dropped++;
    return !dup;
  });
  return { text: kept.join('\n'), dropped: dropped };
}

function headingLevel_(b) {
  const m = b && /^heading_([123])$/.exec(b.type);
  return m ? +m[1] : 0;
}

// 刪掉沒有內容的標題（後面緊接同級或更高級標題、分隔線、或結尾）
function removeEmptyHeadings_(blocks) {
  let list = (blocks || []).slice();
  for (let changed = true; changed;) {
    changed = false;
    list = list.filter((b, i) => {
      const lv = headingLevel_(b);
      if (!lv) return true;
      const n = list[i + 1];
      const nl = headingLevel_(n);
      const empty = !n || n.type === 'divider' || (nl && nl <= lv);
      if (empty) changed = true;
      return !empty;
    });
  }
  return list;
}

const KP_TITLE = '核心重點 (Key Points)';

function isKeyPointsHeading_(text) {
  return /核心重點|key\s*points|take[-\s]?home/i.test(String(text || ''));
}

function isQaHeading_(text) {
  return /^\s*(Q\s*&\s*A|QA\b|問答|聽眾提問|現場提問|提問與討論)/i.test(String(text || ''));
}

// blocks：[{ type, text }]（頂層）。回傳要刪掉的核心重點區段索引、以及核心重點應該插入的位置（插在這個索引之前；-1＝最後）
function planKeyPoints_(blocks) {
  const del = new Set();
  let kpRegions = 0;
  let kpHasList = false;
  let kpStart = -1;
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i];
    const lv = headingLevel_(b);
    if (!lv || !isKeyPointsHeading_(b.text)) continue;
    if (lv === 1 || !kpRegions || kpStart < 0) { kpRegions++; kpStart = i; }
    if (i > 0 && blocks[i - 1].type === 'divider') del.add(i - 1);
    del.add(i);
    let j = i + 1;
    for (; j < blocks.length; j++) {
      const nb = blocks[j];
      const nlv = headingLevel_(nb);
      if (nb.type === 'divider') break;
      if (nlv && !isKeyPointsHeading_(nb.text) && nlv <= Math.max(lv, 2)) break;
      if (/list_item$/.test(nb.type)) kpHasList = true;
      del.add(j);
    }
    i = j - 1;
  }
  const rest = blocks.map((b, i) => ({ b: b, i: i })).filter(x => !del.has(x.i));
  const qa = rest.find(x => headingLevel_(x.b) && headingLevel_(x.b) <= 2 && isQaHeading_(x.b.text));
  const insertBefore = qa ? qa.i : -1;
  // 已經是「剛好一段、有內容、位置正確」就不用重做
  let ok = false;
  if (kpRegions === 1 && kpHasList) {
    const first = Math.min.apply(null, Array.from(del));
    const last = Math.max.apply(null, Array.from(del));
    const after = blocks.slice(last + 1).find(b => b.type !== 'divider');
    ok = qa ? (after && after === qa.b) : last === blocks.length - 1 || blocks.slice(last + 1).every(b => b.type === 'divider');
    if (first < 0) ok = false;
  }
  return { ok: ok, del: Array.from(del).sort((a, b) => a - b), insertBefore: insertBefore };
}

// ---------- 題庫試算表（STUDY_SHEET_ID）：考點卡寫入「題目」與「必背」分頁 ----------
// 欄位要和主專案 Study.gs 的 STUDY_TABS 一致（test/study-test.js 會比對）

const STUDY_QUIZ_HEADERS = {
  '題目': ['id', '類型', '章號', '章名', '主題', '題目', '選項', '答案', '解析', '頁碼', '來源', '建立日期', '狀態'],
  '必背': ['章號', '項目', '內容', '頁碼', '來源']
};

// 短雜湊（FNV-1a 32 位元，8 碼十六進位）：同一題重跑得到同一個 id
function studyHash_(s) {
  let h = 0x811c9dc5;
  const x = String(s == null ? '' : s);
  for (let i = 0; i < x.length; i++) {
    h ^= x.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return ('0000000' + h.toString(16)).slice(-8);
}

// 題目 id＝章號（沒有章號用來源的雜湊）＋題目文字的雜湊
function studyQuestionId_(chapter, source, text) {
  const norm = String(text || '').replace(/\s+/g, ' ').trim();
  return (+chapter > 0 ? 'ch' + (+chapter) : 's' + studyHash_(source).slice(0, 6)) + '-' + studyHash_(norm);
}

// 考點卡 JSON → 試算表列。meta：{ chapter, chapterTitle, tags, source, date }
function studyQuizRows_(quiz, meta) {
  const q = quiz || {};
  const m = meta || {};
  const ch = +m.chapter > 0 ? +m.chapter : '';
  const topic = (m.tags || []).join('、');
  const src = String(m.source || '').trim();
  const pg = v => (+v > 0 ? +v : '');
  const strip = o => String(o).replace(/^\s*[A-Ea-e][.．、)）]\s*/, '').trim();
  const questions = [];
  (Array.isArray(q.mcq) ? q.mcq : []).forEach(x => {
    if (!x || !String(x.q || '').trim() || !Array.isArray(x.options) || x.options.length < 2 || !String(x.answer || '').trim()) return;
    const text = String(x.q).trim();
    const ans = String(x.answer).trim().replace(/^([A-Ea-e]).*$/, '$1').toUpperCase();
    questions.push([studyQuestionId_(ch, src, text), 'mcq', ch, m.chapterTitle || '', topic, text, JSON.stringify(x.options.map(strip)), ans,
      String(x.explanation || '').trim(), pg(x.pg), src, m.date || '', '啟用']);
  });
  (Array.isArray(q.cloze) ? q.cloze : []).forEach(x => {
    if (!x || !String(x.q || '').trim() || !String(x.a || '').trim()) return;
    const text = String(x.q).trim();
    questions.push([studyQuestionId_(ch, src, text), 'cloze', ch, m.chapterTitle || '', topic, text, '', String(x.a).trim(), '', pg(x.pg), src, m.date || '', '啟用']);
  });
  const facts = (Array.isArray(q.facts) ? q.facts : [])
    .filter(f => f && String(f.item || '').trim() && String(f.content || '').trim())
    .map(f => [ch, String(f.item).trim(), String(f.content).trim(), pg(f.pg), src]);
  return { questions: questions, facts: facts };
}

// 把新列併進既有資料（不含標題列）：key 相同就覆蓋，keep 列出的欄位保留舊值（例如建立日期、狀態），其他接在最後
function studyMergeRows_(existing, rows, keyOf, keep) {
  const out = (existing || []).map(r => r.slice());
  const at = {};
  out.forEach((r, i) => { const k = keyOf(r); if (k) at[k] = i; });
  (rows || []).forEach(r => {
    const k = keyOf(r);
    if (k in at) {
      const old = out[at[k]];
      const nr = r.slice();
      (keep || []).forEach(c => { if (old[c] !== '' && old[c] != null) nr[c] = old[c]; });
      out[at[k]] = nr;
    } else {
      at[k] = out.length;
      out.push(r.slice());
    }
  });
  return out;
}

// ---------- 課程類型：決定寫到科內 Notion 的哪個子頁面（VS lecture、Journal reading…） ----------

const LECTURE_TYPES = { vs: 'VS lecture', journal: 'Journal reading', book: 'Book reading', seven: '七院聯合討論會', other: '其他課程／演講' };

function normLectureType_(k) {
  k = String(k || '').trim().toLowerCase();
  return LECTURE_TYPES[k] ? k : '';
}

// 從標題、檔名、表單選項文字判斷；看不出來回傳 ''
function lectureTypeFromText_(t) {
  const s = String(t || '');
  if (/七院/.test(s)) return 'seven';
  if (/\bvs\s*(lecture|課|教學)|主治(醫師)?(教學|授課|課程)|VS\s*lecture/i.test(s)) return 'vs';
  if (/journal|期刊|文獻(研讀|導讀)|paper\s*reading/i.test(s)) return 'journal';
  if (/book\s*reading|讀書會|AUA\s*update/i.test(s)) return 'book';
  if (/其他課程|學會演講|研討會/.test(s)) return 'other';
  return '';
}

// 選單欄位（select／multi_select）只填既有選項：「陳致豪醫師」對到「陳致豪」、「排尿障礙與婦女泌尿」用別名對到「功能泌尿」；對不到回傳 ''
function matchOption_(value, options, aliases) {
  const norm = x => String(x || '').replace(/醫師|醫生|主任|教授|副院長|院長|Dr\.?|Prof\.?/gi, '').replace(/[\s·・.,，]/g, '').toLowerCase();
  const v = norm(value);
  if (!v || !options || !options.length) return '';
  const cands = [value].concat((aliases && aliases[value]) || []);
  for (const c of cands) {
    const n = norm(c);
    const hit = options.find(o => norm(o) === n);
    if (hit) return hit;
  }
  return options.find(o => { const n = norm(o); return n.length >= 2 && (v.indexOf(n) >= 0 || n.indexOf(v) >= 0); }) || '';
}

// 管理者自己加的分類：關鍵字（逗號、頓號、換行分隔）出現在標題或檔名就算；types＝[{ key, words }]
function lectureTypeFromWords_(t, types) {
  const s = String(t || '').toLowerCase();
  for (const x of types || []) {
    const ws = String(x.words || '').split(/[,，、;；\n]/).map(w => w.trim().toLowerCase()).filter(w => w.length >= 2);
    if (ws.some(w => s.indexOf(w) >= 0)) return x.key;
  }
  return '';
}

// Notion 連結 → 頁面／資料庫 ID（32 碼）；網址的 ?v=… 是檢視的 ID，不要
function notionIdFromLink_(s) {
  const path = String(s || '').trim().split('?')[0].split('#')[0].replace(/-/g, '');
  const all = path.match(/[0-9a-f]{32}/gi);
  return all ? all[all.length - 1].toLowerCase() : '';
}

// ---------- 自動偵測筆記分類：Notion 指定區塊裡的每個頁面／資料庫＝一類 ----------

function routeNorm_(s) {
  return String(s || '').replace(/[\u{1F000}-\u{1FAFF}☀-➿️]/gu, '').replace(/\s+/g, ' ').trim().toLowerCase();
}

// items：依頁面上的順序攤平 [{ kind: 'h', level, text } | { kind: 'page'|'db', id, title }]
// heading 空白＝全部；有填＝只取標題含這幾個字的那一段（到下一個同級或更大的標題為止）
function pickUnderHeading_(items, heading) {
  const want = routeNorm_(heading);
  if (!want) return (items || []).filter(x => x.kind !== 'h');
  const out = [];
  let on = false;
  let lv = 0;
  (items || []).forEach(x => {
    if (x.kind === 'h') {
      if (routeNorm_(x.text).indexOf(want) >= 0) { on = true; lv = x.level; }
      else if (on && x.level <= lv) on = false;
      return;
    }
    if (on) out.push(x);
  });
  return out;
}

// 頁面裡有內嵌資料庫：只有一個就用它；好幾個就挑名稱和頁面名稱對得上的；都對不上回傳 ''（在頁面底下建子頁面）
function chooseRouteDb_(pageTitle, dbs) {
  const list = (dbs || []).filter(d => d && d.id);
  if (list.length === 1) return list[0].id;
  const p = routeNorm_(pageTitle);
  const hit = list.find(d => routeNorm_(d.title) && (routeNorm_(d.title) === p || p.indexOf(routeNorm_(d.title)) >= 0 || routeNorm_(d.title).indexOf(p) >= 0));
  return hit ? hit.id : '';
}

// 名稱 → 固定的分類代碼（同一個頁面名稱每次都一樣）
function autoRouteKey_(name) {
  let h = 5381;
  const s = routeNorm_(name);
  for (let i = 0; i < s.length; i++) h = ((h * 33) ^ s.charCodeAt(i)) >>> 0;
  return 'a' + h.toString(36);
}

// 手動設定的分類＋自動偵測到的（同名以手動為準；off＝不要使用的名稱）
function mergeRoutes_(manual, auto, off) {
  const offSet = {};
  (off || []).forEach(n => { offSet[routeNorm_(n)] = 1; });
  const have = {};
  (manual || []).forEach(r => { have[routeNorm_(r.name)] = 1; });
  const out = (manual || []).slice();
  (auto || []).forEach(a => {
    const n = routeNorm_(a.name);
    if (!n || have[n] || offSet[n]) return;
    have[n] = 1;
    out.push({ key: autoRouteKey_(a.name), name: a.name, words: a.name.replace(/[\u{1F000}-\u{1FAFF}☀-➿️]/gu, '').trim(), ids: a.ids || {}, auto: true });
  });
  return out;
}

// ---------- 研究論文頁（research.html）：Notion 頁面區塊 → 簡化 JSON，網頁自己畫 ----------
// 輸入：Notion API 的區塊陣列，子區塊放在 b._kids；輸出：[{t, r(文字段落), k(子區塊), …}]。
// t：p h1 h2 h3 ul ol todo q co code hr tg page img bm file table eq；r：[{s 文字, b 粗, i 斜, c 程式, x 刪除線, h 連結}]
function notionRt_(rt) {
  return (Array.isArray(rt) ? rt : []).map(r => {
    const a = (r && r.annotations) || {};
    const o = { s: String((r && r.plain_text) || '') };
    if (a.bold) o.b = 1;
    if (a.italic) o.i = 1;
    if (a.code) o.c = 1;
    if (a.strikethrough) o.x = 1;
    const h = (r && r.href) || (r && r.text && r.text.link && r.text.link.url) || '';
    if (/^https?:\/\//.test(h)) o.h = h;
    return o;
  }).filter(o => o.s);
}
function notionFileUrl_(f) { return (f && ((f.file && f.file.url) || (f.external && f.external.url))) || ''; }
function notionToDoc_(blocks) {
  const T = { paragraph: 'p', heading_1: 'h1', heading_2: 'h2', heading_3: 'h3', bulleted_list_item: 'ul', numbered_list_item: 'ol', to_do: 'todo', quote: 'q', callout: 'co', toggle: 'tg', code: 'code' };
  const out = [];
  (Array.isArray(blocks) ? blocks : []).forEach(b => {
    if (!b || !b.type || b.archived || b.in_trash) return;
    const v = b[b.type] || {};
    const kids = b._kids ? notionToDoc_(b._kids) : [];
    let o = null;
    if (T[b.type]) {
      o = { t: T[b.type], r: notionRt_(v.rich_text) };
      if (b.type === 'to_do' && v.checked) o.ck = 1;
      if (b.type === 'callout' && v.icon && v.icon.emoji) o.ic = v.icon.emoji;
      if (/^heading_/.test(b.type) && v.is_toggleable) o.tg = 1;
    } else if (b.type === 'divider') o = { t: 'hr' };
    else if (b.type === 'equation') o = { t: 'eq', s: String(v.expression || '') };
    else if (b.type === 'child_page') o = { t: 'page', id: String(b.id || '').replace(/-/g, ''), s: String(v.title || '（未命名）') };
    else if (b.type === 'link_to_page' && v.page_id) o = { t: 'page', id: String(v.page_id).replace(/-/g, ''), s: '' };
    else if (b.type === 'child_database') o = { t: 'p', r: [{ s: '📊 ' + String(v.title || '資料庫') + '（請在 Notion 打開）' }] };
    else if (b.type === 'image') { const u = notionFileUrl_(v); if (u) o = { t: 'img', u: u, r: notionRt_(v.caption) }; }
    else if (b.type === 'bookmark' || b.type === 'embed' || b.type === 'link_preview' || b.type === 'video') { const u = v.url || notionFileUrl_(v); if (u) o = { t: 'bm', u: u, r: notionRt_(v.caption) }; }
    else if (b.type === 'file' || b.type === 'pdf') { const u = notionFileUrl_(v); if (u) o = { t: 'file', u: u, s: String(v.name || (b.type === 'pdf' ? 'PDF' : '檔案')), r: notionRt_(v.caption) }; }
    else if (b.type === 'table') o = { t: 'table', head: !!v.has_column_header, rows: (b._kids || []).filter(r => r && r.type === 'table_row').map(r => (r.table_row.cells || []).map(c => notionRt_(c).map(x => x.s).join(''))) };
    else if (b.type === 'column_list' || b.type === 'column' || b.type === 'synced_block') { kids.forEach(k => out.push(k)); return; }
    if (!o) return;
    if (kids.length && o.t !== 'table') o.k = kids;
    out.push(o);
  });
  return out;
}

// ---------- 筆記清單：Notion 讀到的＋處理紀錄 → 一堂課一筆 ----------
// rows：[{ id, k 目標, title, date, made, speaker, tags, type, url }]；hist：recordHistory_ 存的 [{ at, m, n, t, s, d, k, u } 或 { at, m, n, f:1 }]
// o：{ email, admin, see(目標 key), q }。兩個 workspace 同標題同日期算同一堂；失敗的只給上傳者與管理員看，之後重跑成功就不列
function mergeNotes_(rows, hist, o) {
  const idOf = u => { const m = String(u || '').split('?')[0].replace(/-/g, '').match(/[0-9a-f]{32}(?=$|[^0-9a-f])/gi); return m ? m[m.length - 1].toLowerCase() : String(u || ''); };
  const by = {};
  const byId = {};
  const out = [];
  const put = r => {
    const k = `${String(r.title).replace(/\s+/g, '').toLowerCase()}|${r.date || ''}`;
    let x = by[k];
    if (!x) { x = by[k] = { title: r.title, date: r.date || '', made: r.made || '', speaker: '', tags: '', type: '', kind: '', links: {}, mine: false }; out.push(x); }
    ['speaker', 'tags', 'type', 'kind'].forEach(f => { if (!x[f] && r[f]) x[f] = r[f]; });
    if (r.made && r.made > x.made) x.made = r.made;
    return x;
  };
  (rows || []).forEach(r => {
    const x = put(r);
    if (r.url && !x.links[r.k]) x.links[r.k] = r.url;
    byId[r.id] = x;
  });
  const ok = {};
  const failed = [];
  (Array.isArray(hist) ? hist : []).forEach(h => {      // 新的在前
    const mine = !!(o.email && h.m === o.email);
    if (h.f) {
      if ((mine || o.admin) && !ok[h.n]) failed.push({ name: h.n, at: h.at, mine: mine });
      ok[h.n] = 1;
      return;
    }
    ok[h.n] = 1;
    if (o.q && String(h.t || '').toLowerCase().indexOf(o.q.toLowerCase()) < 0) return;
    const ks = Object.keys(h.u || {});
    const hit = ks.map(k => byId[idOf(h.u[k])]).find(Boolean);
    const x = hit || put({ title: h.t || h.n, date: h.d, speaker: h.s, made: new Date(h.at).toISOString().slice(0, 16) });
    ks.filter(o.see).forEach(k => { if (!x.links[k]) x.links[k] = h.u[k]; });
    x.kind = x.kind || h.k || '';
    x.mine = x.mine || mine;
  });
  const at = x => (x.date && x.date > x.made.slice(0, 10) ? x.date : x.made || x.date);
  out.sort((a, b) => String(at(b)).localeCompare(String(at(a))));
  // 沒有看得到的連結就不列（自己上傳的照列，才知道做完了）
  return { items: out.filter(x => x.mine || Object.keys(x.links).length), failed: failed };
}

// ---------- 讀完很久的原檔移到垃圾桶（Notes.gs 的 tidyProcessed_）----------
// 只挑「已處理」資料夾裡程式帳號自己的錄音、影片、投影片、PDF；失敗的、捷徑、逐字稿等產出檔不動。
// 完成時間：finishJob_ 寫在檔案說明的「筆記完成：YYYY-MM-DD」；舊檔沒有這行就用最後修改時間。
function tidyPickOld_(files, now, days, me) {
  const cut = now - days * 86400000;
  const owner = String(me || '').toLowerCase();
  return (files || []).filter(f => {
    if (!f || !f.id || !f.kind || f.shortcut || !owner) return false;
    if (String(f.owner || '').toLowerCase() !== owner) return false;
    if (/^\[失敗\]/.test(f.name || '')) return false;
    if (/^(逐字稿_|圖片索引_|補強分析_|轉檔暫存_|畫面投影片_)/.test(f.name || '')) return false;
    const m = String(f.desc || '').match(/筆記完成：(\d{4}-\d{2}-\d{2})/);
    const done = m ? Date.parse(m[1] + 'T00:00:00+08:00') : +f.updated || 0;
    return done > 0 && done < cut;
  }).map(f => f.id);
}
