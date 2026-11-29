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
    } else if ((m = tr.match(/^>\s?(.*)$/))) out.push({ t: 'quote', x: m[1] });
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

// 檔名開頭標 [書]／[教科書]／[課本]／[book]／[textbook] 的 PDF 走教科書模式
const BOOK_MARK_RE = /^\s*[\[【]\s*(?:書|教科書|課本|book|textbook)\s*[\]】]\s*/i;

function isBookFileName_(name) {
  return BOOK_MARK_RE.test(String(name || ''));
}

function stripBookMark_(name) {
  return String(name || '').replace(BOOK_MARK_RE, '');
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
    out.push({ t: (title || secs[0]).slice(0, 60), sec: secs.join('／').slice(0, 160), f: f, e: e });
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
function dropRepeatedH1_(blocks, lastH1) {
  const list = (Array.isArray(blocks) ? blocks : []).filter(b => b && b.t);
  if (list.length && list[0].t === 'h1' && lastH1 && normHeading_(list[0].x) === normHeading_(lastH1)) list.shift();
  let h = lastH1 || '';
  list.forEach(b => { if (b.t === 'h1' && String(b.x || '').trim()) h = String(b.x).trim(); });
  return { blocks: list, lastH1: h.slice(0, 120) };
}

// 核心重點整段加螢光筆（原本流程第 5 步：Key point 也要用螢光筆標註）
function highlightBlocks_(blocks) {
  return (Array.isArray(blocks) ? blocks : []).map(b => {
    if (!b || ['ul', 'ol', 'p'].indexOf(b.t) < 0 || !String(b.x || '').trim()) return b;
    return Object.assign({}, b, { x: '==' + String(b.x).replace(/==/g, '').trim() + '==' });
  });
}

// 補漏檢查的結果 → 區塊：筆記裡沒出現的原文粗體詞句（簡短筆記）、沒做成表格的原文表格
function bookSupplementBlocks_(blocks, missing, tables) {
  const text = normHeading_(blocksToText_(blocks));
  const terms = (Array.isArray(missing) ? missing : [])
    .filter(m => m && String(m.term || '').trim() && String(m.note || '').trim())
    .filter(m => text.indexOf(normHeading_(m.term)) < 0);
  const tbls = (Array.isArray(tables) ? tables : []).filter(t => t && Array.isArray(t.rows) && t.rows.length >= 2);
  if (!terms.length && !tbls.length) return [];
  const out = [{ t: 'h3', x: '補充：原文粗體與表格' }];
  terms.forEach(m => out.push({ t: 'ul', x: `==**${String(m.term).replace(/[*=]/g, '').trim()}**==：${String(m.note).trim()}` }));
  tbls.forEach(t => {
    if (String(t.title || '').trim()) out.push({ t: 'p', x: '**' + String(t.title).replace(/\*\*/g, '').trim() + '**' });
    out.push({ t: 'table', rows: t.rows });
  });
  return out;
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
function extractDateFromName_(name) {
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
