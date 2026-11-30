// ================= 錄音筆記：當日統整（拆場／講者介紹／Q&A 歸位） =================
// 邏輯沿用原本版本：讀當天所有頁面 → 依標題與分隔線切段 → AI 規劃 → 先建新頁、全部成功才封存舊頁（30 天內可還原）

/** 手動：統整今天的筆記（每個 Notion 目標各自統整） */
function reconcileTodayNotes() {
  return withLock_(() => reconcileNotesByDate(Utilities.formatDate(new Date(), Session.getScriptTimeZone(), 'yyyy-MM-dd'), true));
}

/** 手動：統整主要目標裡最近一個上課日期（每個目標都統整那一天） */
function reconcileLatestDateNotes() {
  return withLock_(() => {
    const ctxs = openTargets_();
    const P = ctxs[0];
    if (!P.schema.dateProp) throw new Error('Notion 資料庫缺少日期欄位。');
    const dates = getRecentNotionDates_(P.dbId, P.schema, 1);
    if (!dates.length) return Logger.log('找不到有上課日期的筆記。');
    ctxs.forEach(c => reconcileInternal_(c, dates[0], PropertiesService.getScriptProperties(), true));
  });
}

/** 手動：逐日統整最近 14 個上課日期（沒變動的會略過） */
function reconcileAllRecentDates() {
  return withLock_(() => {
    RUN_START = Date.now();
    const sp = PropertiesService.getScriptProperties();
    for (const c of openTargets_()) {
      if (!c.schema.dateProp) continue;
      useTarget_(c.t);
      for (const d of getRecentNotionDates_(c.dbId, c.schema, 14)) {
        if (elapsed_() > MAX_RUN_MS - 25000) return Logger.log(`時間快到了，停在「${c.t.label}」${d} 之前；再執行一次繼續。`);
        reconcileInternal_(c, d, sp, false);
      }
    }
    Logger.log('近期上課日期統整完成。');
  });
}

/** 統整指定日期（'YYYY-MM-DD'），每個 Notion 目標各自統整 */
function reconcileNotesByDate(targetDate, force) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(targetDate || '').trim())) throw new Error('日期格式要是 YYYY-MM-DD');
  const sp = PropertiesService.getScriptProperties();
  return openTargets_().map(c => reconcileInternal_(c, String(targetDate).trim(), sp, force === undefined ? true : !!force));
}

function withLock_(fn) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(10000)) throw new Error('自動筆記正在執行中，請稍後再試。');
  try { return fn(); } finally { lock.releaseLock(); }
}

function enqueueReconcileDate_(sp, d) {
  const list = loadJson_(sp, PENDING_RECONCILE_KEY, []);
  if (list.indexOf(d) < 0) list.push(d);
  saveJson_(sp, PENDING_RECONCILE_KEY, list.slice(-20));
}

function processPendingReconciliations_(ctxs, sp) {
  const pending = loadJson_(sp, PENDING_RECONCILE_KEY, []);
  if (!pending.length) return false;
  const remaining = [];
  let ran = false;
  pending.forEach(d => {
    if (remaining.length || elapsed_() > MAX_RUN_MS - 30000) { remaining.push(d); return; }
    let ok = true;
    ctxs.forEach((c, i) => {
      if (!ok && i === 0) return;
      try {
        reconcileInternal_(c, d, sp, false);   // 已統整、沒變動的目標會直接略過
        ran = true;
      } catch (e) {
        if (e.kind === 'quota' || i === 0) ok = false;
        Logger.log(`[當日統整｜${c.t.label}] ${d} 失敗${i === 0 || e.kind === 'quota' ? '，留到下次' : ''}：${e}`);
      }
    });
    useTarget_(ctxs[0].t);
    if (!ok) remaining.push(d);
  });
  if (remaining.length) saveJson_(sp, PENDING_RECONCILE_KEY, remaining);
  else sp.deleteProperty(PENDING_RECONCILE_KEY);
  return ran;
}

function reconcileInternal_(c, classDate, sp, force) {
  useTarget_(c.t);
  const dbId = c.dbId;
  const schema = c.schema;
  const sigKey = RECONCILE_SIG_KEY + (c.t.key === 'main' ? '' : '_' + c.t.key);
  const tag = `[當日統整｜${c.t.label}]`;
  const sigOf = list => list.map(p => `${p.id}:${p.lastEditedTime}`).sort().join('|');
  if (!schema.dateProp) return { changed: false, reason: 'no_date_prop' };
  const pages = getSameDayPagesFull_(dbId, schema, classDate);
  if (!pages.length) return { changed: false, reason: 'no_pages' };

  const sigs = loadJson_(sp, sigKey, {});
  if (!force && sigs[classDate] === sigOf(pages)) {
    Logger.log(`${tag} ${classDate} 沒有變動，略過。`);
    return { changed: false, reason: 'already_reconciled' };
  }

  let result = { changed: false, reason: 'no_changes_needed' };
  // 有上傳檔案或圖片的頁面（投影片筆記、原檔附件）不參與重組：Notion 的上傳檔案沒辦法複製到新頁面
  const locked = {};
  const fetched = pages.map(page => ({ page: page, blocks: fetchBlocksRecursive_(page.id, 0) }));
  fetched.forEach(x => { if (x.blocks.some(b => ['file', 'image', 'pdf', 'video', 'audio'].indexOf(b.type) >= 0)) locked[x.page.id] = 1; });
  if (Object.keys(locked).length) Logger.log(`${tag} ${Object.keys(locked).length} 頁有上傳的檔案或圖片，不參與重組。`);
  const records = fetched.filter(x => !locked[x.page.id]).map((x, idx) => {
    const key = `P${idx + 1}`;
    const seg = segmentPageBlocks_(key, x.blocks);
    return { pageKey: key, page: x.page, sourceCallouts: seg.sourceCallouts, segments: seg.segments };
  });
  const total = records.reduce((n, r) => n + r.segments.length, 0);
  if (total) {
    Logger.log(`${tag} ${classDate}：${pages.length} 頁、${total} 段，呼叫 AI 規劃…`);
    const prompt = fill_(PROMPTS.RECONCILE, {
      CLASS_DATE: classDate,
      CATEGORIES: CONFIG.UROLOGY_CATEGORIES.join(', '),
      DAY_PAGES_DIGEST: records.map(r =>
        `=== 頁面 ${r.pageKey} | 標題：${r.page.title} | 目前 Speaker：${r.page.speaker || '未填'} | 目前分類：${r.page.tags || '未填'} ===\n`
        + r.segments.map(segmentDigest_).join('\n')).join('\n\n')
    });
    const res = callGemini_([{ text: prompt }], { tier: 'quality', schema: SCHEMAS.RECONCILE, temperature: 0.1, tag: '當日統整' });
    const plan = parseJsonLoose_(res.text);
    if (!plan || !plan.needs_reorganization || !Array.isArray(plan.courses) || !plan.courses.length) {
      Logger.log(`${tag} ${classDate} 結構完整，不需重組。${(plan && plan.reason) || ''}`);
    } else {
      Logger.log(`${tag} ${classDate} 需要重組成 ${plan.courses.length} 堂：${plan.reason || ''}`);
      result = Object.assign({ changed: true }, applyReconcilePlan_(dbId, schema, classDate, records, plan));
      Logger.log(`${tag} ${classDate} 完成：新建 ${result.createdCount}、保留 ${result.keptCount}、封存 ${result.archivedCount}、去除重複 ${result.duplicateCount}。`);
    }
  }

  // 每一頁只留一段核心重點，插在 Q&A 之前（舊的、空的、重複的會刪掉重做）
  getSameDayPagesFull_(dbId, schema, classDate).forEach(p => {
    if (locked[p.id]) return;   // 投影片筆記已經有自己的核心重點
    try {
      if (ensureKeyPoints_(c, p.id, p)) Logger.log(`${tag} 「${p.title}」已整理核心重點。`);
    } catch (e) {
      if (e.kind === 'quota') throw e;
      Logger.log(`${tag} 「${p.title}」核心重點失敗：${e}`);
    }
  });
  saveSig_(sp, sigKey, classDate, sigOf(getSameDayPagesFull_(dbId, schema, classDate)));
  return result;
}

// 整頁的核心重點：只有一段、有內容、在 Q&A 之前（或頁尾）。不符合就刪掉舊的，依整頁筆記重新產生。回傳是否有改
function ensureKeyPoints_(c, pageId, info) {
  useTarget_(c.t);
  const blocks = fetchBlocksRecursive_(pageId, 0);
  const plan = planKeyPoints_(blocks.map(b => ({ type: b.type, text: /^heading_/.test(b.type) ? blockPlainText_(b) : '' })));
  if (plan.ok) return false;
  const del = new Set(plan.del);
  const notes = blocks.filter((b, i) => !del.has(i)).map(blockPlainText_).filter(Boolean).join('\n');
  if (notes.replace(/\s/g, '').length < 200) return false;

  const prompt = fill_(PROMPTS.KEYPOINTS, { TITLE: (info && info.title) || '', SPEAKER: (info && info.speaker) || '未提及', NOTES: notes.slice(0, 80000) });
  const hasList = list => list.some(b => (b.t === 'ul' || b.t === 'ol') && String(b.x || '').trim());
  let kp = parseBlocks_(callGemini_([{ text: prompt }], { tier: 'bulk', schema: SCHEMAS.BLOCKS, temperature: 0.3, tag: '核心重點' }).text);
  if (!hasList(kp)) {
    Logger.log('核心重點 JSON 沒有條列內容，改用 Markdown 重試。');
    kp = markdownToJsonBlocks_(callGemini_([{ text: prompt + '\n\n（這次請直接用 Markdown 條列輸出，不要 JSON。）' }], { tier: 'bulk', temperature: 0.3, tag: '核心重點（重試）' }).text);
  }
  kp = kp.filter(b => b.t === 'table' || String(b.x || '').trim());
  if (!hasList(kp)) {
    Logger.log('核心重點沒有產生內容，保留原狀。');
    return false;
  }

  plan.del.forEach(i => {
    try { notion_('delete', `/blocks/${blocks[i].id}`); } catch (e) { Logger.log('刪除舊核心重點失敗：' + e); }
    Utilities.sleep(250);
  });
  const add = [nb_('divider', {}), nb_('heading_1', { rich_text: richText_(KP_TITLE) })].concat(removeEmptyHeadings_(jsonBlocksToNotion_(kp)));
  let anchor = plan.insertBefore - 1;
  while (anchor >= 0 && (del.has(anchor) || blocks[anchor].type === 'divider')) anchor--;   // 插在 Q&A 前的分隔線之前
  if (plan.insertBefore >= 0 && anchor >= 0) {
    let after = blocks[anchor].id;
    batchBlocks_(add).forEach(b => {
      const r = notion_('patch', `/blocks/${pageId}/children`, { children: b, after: after });
      const res = (r && r.results) || [];
      if (res.length) after = res[res.length - 1].id;
      Utilities.sleep(350);
    });
  } else {
    appendBlocks_(pageId, add);
  }
  return true;
}

function saveSig_(sp, sigKey, d, sig) {
  const map = loadJson_(sp, sigKey, {});
  map[d] = sig;
  const keys = Object.keys(map).sort();
  keys.slice(0, Math.max(0, keys.length - 30)).forEach(k => delete map[k]);
  saveJson_(sp, sigKey, map);
}

function applyReconcilePlan_(dbId, schema, classDate, records, plan) {
  const pageMap = {};
  const segMap = {};
  const allIds = [];
  records.forEach(r => {
    pageMap[r.pageKey] = r;
    r.segments.forEach(s => { segMap[s.id] = s; allIds.push(s.id); });
  });
  const used = {};
  const pick = arr => (Array.isArray(arr) ? arr : []).map(x => String(x || '').trim()).filter(id => {
    if (!segMap[id] || used[id]) return false;
    used[id] = true;
    return true;
  });
  const allowed = CONFIG.UROLOGY_CATEGORIES;

  const courses = [];
  plan.courses.forEach((c, idx) => {
    const intro = pick(c.intro_segments);
    const main = pick(c.main_segments);
    const qa = pick(c.qa_segments);
    if (!intro.length && !main.length && !qa.length) return;
    const src = {};
    (c.source_page_keys || []).forEach(k => { if (pageMap[k]) src[k] = true; });
    intro.concat(main, qa).forEach(id => { src[segMap[id].pageKey] = true; });
    courses.push({
      title: String(c.title || '').replace(/^#+\s*/, '').trim() || `${classDate} 課程 ${idx + 1}`,
      speaker: String(c.speaker || '').trim(),
      tags: (c.tags || []).map(String).filter(t => allowed.indexOf(t) >= 0),
      intro: intro, main: main, qa: qa,
      src: Object.keys(src).sort()
    });
  });
  // AI 判定重複的段落：不放進任何課程（已被放進課程的以課程為準）
  const dups = pick(plan.duplicate_segments);
  if (dups.length) Logger.log(`[當日統整] 去除重複段落：${dups.map(id => `${id}「${(segMap[id].heading || segMap[id].plainText).slice(0, 30)}」`).join('、')}`);
  if (!courses.length) {
    Logger.log('[當日統整] AI 規劃沒有有效段落，取消變更。');
    return { createdCount: 0, keptCount: records.length, archivedCount: 0, duplicateCount: 0 };
  }

  // 防遺漏：AI 漏掉的段落補回原頁所屬的課程
  allIds.filter(id => !used[id]).forEach(id => {
    const seg = segMap[id];
    const target = courses.find(c => c.src.indexOf(seg.pageKey) >= 0) || courses[courses.length - 1];
    target.main.push(id);
    if (target.src.indexOf(seg.pageKey) < 0) target.src.push(seg.pageKey);
  });

  const kept = {};
  const toCreate = [];
  courses.forEach(c => {
    const ids = c.intro.concat(c.main, c.qa);
    const only = c.src.length === 1 ? c.src[0] : null;
    const orig = only ? pageMap[only] : null;
    const same = !!(orig && !kept[only] && !c.intro.length && !c.qa.length
      && ids.length === orig.segments.length && ids.every((id, i) => orig.segments[i].id === id));
    if (same) {
      kept[only] = true;
      updatePageMeta_(orig.page, schema, c);
    } else {
      toCreate.push(c);
    }
  });

  let created = 0;
  toCreate.forEach(c => {
    const blocks = [];
    const seen = {};
    c.src.forEach(k => (pageMap[k].sourceCallouts || []).forEach(cb => {   // 舊版頁面的原檔 Callout（新版不再產生）
      const u = calloutUrl_(cb) || blockPlainText_(cb);
      if (u && !seen[u]) { seen[u] = true; const x = cloneBlock_(cb, 0); if (x) blocks.push(x); }
    }));
    const push = id => segMap[id].blocks.forEach(b => { const x = cloneBlock_(b, 0); if (x) blocks.push(x); });
    if (c.intro.length) {
      const hasIntroHeading = c.intro.some(id => segMap[id].blocks.some(b => headingLevel_(b) && /講者介紹|主講人介紹|speaker/i.test(blockPlainText_(b))));
      if (!hasIntroHeading) blocks.push(nb_('heading_1', { rich_text: richText_('講者介紹') }));
      c.intro.forEach(push);
      if (c.main.length || c.qa.length) blocks.push(nb_('divider', {}));
    }
    c.main.forEach(push);
    if (c.qa.length) {
      if (c.intro.length || c.main.length) blocks.push(nb_('divider', {}));
      const hasQaHeading = c.qa.some(id => segMap[id].blocks.some(b => headingLevel_(b) && /q\s*&\s*a|qa|問答|綜合討論|提問/i.test(blockPlainText_(b))));
      if (!hasQaHeading) blocks.push(nb_('heading_1', { rich_text: richText_('Q&A 與討論') }));
      c.qa.forEach(push);
    }
    let tags = c.tags;
    if (!tags.length && pageMap[c.src[0]]) tags = pageMap[c.src[0]].page.tagsList;
    createNotionPage_(dbId, buildProps_(schema, c.title, classDate, tags, c.speaker, ''), removeEmptyHeadings_(blocks));
    created++;
    Logger.log(`[當日統整] 新頁「${c.title}」講者介紹 ${c.intro.length}／正課 ${c.main.length}／Q&A ${c.qa.length}`);
  });

  let archived = 0;
  records.forEach(r => {
    if (kept[r.pageKey]) return;
    archiveNotionPage_(r.page.id);
    archived++;
    Utilities.sleep(350);
  });
  return { createdCount: created, keptCount: Object.keys(kept).length, archivedCount: archived, duplicateCount: dups.length };
}

function updatePageMeta_(p, schema, c) {
  const patch = {};
  if (c.title && c.title !== p.title) patch[schema.titleProp] = { title: [{ text: { content: c.title } }] };
  if (schema.speakerProp && c.speaker && c.speaker !== p.speaker) {
    const v = buildSingleValuePayload_(c.speaker, schema.speakerProp.type);
    if (v) patch[schema.speakerProp.name] = v;
  }
  if (schema.tagsProp && c.tags.length && c.tags.join(', ') !== p.tags) {
    const v = buildTagsPayload_(c.tags, schema.tagsProp.type);
    if (v) patch[schema.tagsProp.name] = v;
  }
  if (Object.keys(patch).length) {
    try { notion_('patch', `/pages/${p.id}`, { properties: patch }); } catch (e) { Logger.log('更新頁面屬性失敗：' + e); }
  }
}

function getSameDayPagesFull_(dbId, schema, classDate) {
  const out = [];
  let cursor = null;
  do {
    const body = { page_size: 50, filter: { property: schema.dateProp, date: { equals: classDate } }, sorts: [{ timestamp: 'created_time', direction: 'ascending' }] };
    if (cursor) body.start_cursor = cursor;
    const j = notion_('post', `/databases/${dbId}/query`, body);
    (j.results || []).forEach(page => {
      if (page.archived || page.in_trash) return;
      const props = page.properties || {};
      const tp = schema.tagsProp ? props[schema.tagsProp.name] : null;
      let tagsList = [];
      if (tp && tp.multi_select) tagsList = tp.multi_select.map(m => m.name);
      else if (tp && tp.select && tp.select.name) tagsList = [tp.select.name];
      out.push({
        id: page.id,
        title: extractPropPlainText_(props[schema.titleProp]) || '（未命名）',
        speaker: schema.speakerProp ? extractPropPlainText_(props[schema.speakerProp.name]) : '',
        tags: tagsList.join(', '),
        tagsList: tagsList,
        lastEditedTime: page.last_edited_time || ''
      });
    });
    cursor = j.has_more ? j.next_cursor : null;
  } while (cursor);
  return out;
}

function getRecentNotionDates_(dbId, schema, max) {
  const dates = [];
  let cursor = null;
  while (dates.length < max) {
    const body = { page_size: 50, filter: { property: schema.dateProp, date: { is_not_empty: true } }, sorts: [{ property: schema.dateProp, direction: 'descending' }] };
    if (cursor) body.start_cursor = cursor;
    const j = notion_('post', `/databases/${dbId}/query`, body);
    (j.results || []).forEach(p => {
      const d = p.properties && p.properties[schema.dateProp] && p.properties[schema.dateProp].date;
      const s = d && d.start ? String(d.start).slice(0, 10) : '';
      if (s && dates.indexOf(s) < 0 && dates.length < max) dates.push(s);
    });
    if (!j.has_more) break;
    cursor = j.next_cursor;
  }
  return dates;
}

function fetchBlocksRecursive_(blockId, depth) {
  const out = [];
  let cursor = null;
  do {
    const j = notion_('get', `/blocks/${blockId}/children?page_size=100${cursor ? '&start_cursor=' + encodeURIComponent(cursor) : ''}`);
    (j.results || []).forEach(b => {
      if (b.archived || b.in_trash) return;
      if (b.has_children && depth < 2 && ['table', 'bulleted_list_item', 'numbered_list_item', 'toggle', 'to_do', 'callout', 'quote'].indexOf(b.type) >= 0) {
        Utilities.sleep(120);
        b._children = fetchBlocksRecursive_(b.id, depth + 1);
      }
      out.push(b);
    });
    cursor = j.has_more ? j.next_cursor : null;
  } while (cursor);
  return out;
}

function segmentPageBlocks_(pageKey, blocks) {
  const sourceCallouts = [];
  const segments = [];
  let cur = [];
  let heading = '';
  const flush = () => {
    if (!cur.length) return;
    const text = cur.map(blockPlainText_).filter(Boolean).join('\n').trim();
    if (text && !isKeyPointsHeading_(heading)) segments.push({ id: `${pageKey}_S${segments.length + 1}`, pageKey: pageKey, heading: heading, blocks: cur, plainText: text });
    cur = [];
    heading = '';
  };
  blocks.forEach(b => {
    if (isDriveSourceCallout_(b)) { sourceCallouts.push(b); return; }
    if (b.type === 'divider') { flush(); return; }
    if (/^heading_[123]$/.test(b.type)) { flush(); heading = blockPlainText_(b); cur.push(b); return; }
    if (!heading && cur.length >= 10) flush();
    cur.push(b);
  });
  flush();
  return { sourceCallouts: sourceCallouts, segments: segments };
}

function isDriveSourceCallout_(b) {
  if (!b || b.type !== 'callout') return false;
  const u = calloutUrl_(b);
  return blockPlainText_(b).indexOf('點擊開啟 Google Drive 原檔') >= 0 || (u && /drive\.google\.com|docs\.google\.com/i.test(u));
}

function calloutUrl_(b) {
  const rt = (b && b.callout && b.callout.rich_text) || [];
  for (const it of rt) {
    if (it && it.href) return it.href;
    if (it && it.text && it.text.link && it.text.link.url) return it.text.link.url;
  }
  return '';
}

function blockPlainText_(b) {
  if (!b || !b.type || !b[b.type]) return '';
  const d = b[b.type];
  if (b.type === 'equation') return d.expression || '';
  if (b.type === 'table') {
    return (b._children || []).map(r => ((r.table_row && r.table_row.cells) || []).map(c => c.map(x => x.plain_text || '').join('')).join(' | ')).join('\n');
  }
  let t = Array.isArray(d.rich_text) ? d.rich_text.map(x => x.plain_text || (x.text && x.text.content) || '').join('') : '';
  if (b._children && b._children.length) {
    const ct = b._children.map(blockPlainText_).filter(Boolean).join('\n');
    if (ct) t = t ? t + '\n' + ct : ct;
  }
  return t.trim();
}

function segmentDigest_(s) {
  const t = s.plainText.replace(/\s+/g, ' ').trim();
  const preview = t.length > 650 ? `${t.slice(0, 450)} ... ${t.slice(-180)}` : t;
  return `- ${s.id}: ${s.heading ? `[標題: ${s.heading}] ` : ''}${preview}`;
}

function cloneRichText_(rt) {
  const out = [];
  (rt || []).forEach(it => {
    if (!it) return;
    const ann = it.annotations ? {
      bold: !!it.annotations.bold, italic: !!it.annotations.italic, strikethrough: !!it.annotations.strikethrough,
      underline: !!it.annotations.underline, code: !!it.annotations.code, color: it.annotations.color || 'default'
    } : null;
    if (it.type === 'equation' && it.equation && it.equation.expression) {
      const eq = { type: 'equation', equation: { expression: String(it.equation.expression).slice(0, NOTION_EQ_MAX) } };
      if (ann) eq.annotations = ann;
      out.push(eq);
      return;
    }
    const content = it.text && it.text.content !== undefined ? String(it.text.content) : String(it.plain_text || '');
    if (!content) return;
    const link = (it.text && it.text.link && it.text.link.url) || it.href;
    chunkText_(content, NOTION_TEXT_MAX).forEach(c => {
      const x = { type: 'text', text: { content: c } };
      if (link) x.text.link = { url: link };
      if (ann) x.annotations = ann;
      out.push(x);
    });
  });
  return out.slice(0, NOTION_RT_ITEMS);
}

function cloneBlock_(b, depth) {
  if (!b || !b.type) return null;
  const type = b.type;
  const d = b[type] || {};
  if (type === 'divider') return nb_('divider', {});
  if (type === 'equation') return d.expression ? nb_('equation', { expression: String(d.expression).slice(0, NOTION_EQ_MAX) }) : null;
  if (type === 'table') {
    const rows = b._children || [];
    if (!rows.length) return null;
    const w = d.table_width || 1;
    return nb_('table', {
      table_width: w,
      has_column_header: !!d.has_column_header,
      has_row_header: !!d.has_row_header,
      children: rows.slice(0, 100).map(r => {
        const cells = (r.table_row && r.table_row.cells) || [];
        const out = [];
        for (let i = 0; i < w; i++) out.push(cloneRichText_(cells[i] || []));
        return { object: 'block', type: 'table_row', table_row: { cells: out } };
      })
    });
  }
  if (type === 'code') return nb_('code', { rich_text: cloneRichText_(d.rich_text), language: d.language || 'plain text' });
  if (type === 'callout') {
    const c = { rich_text: cloneRichText_(d.rich_text) };
    if (d.icon && d.icon.type === 'emoji') c.icon = { type: 'emoji', emoji: d.icon.emoji };
    return nb_('callout', c);
  }
  if (['paragraph', 'heading_1', 'heading_2', 'heading_3', 'bulleted_list_item', 'numbered_list_item', 'quote', 'toggle', 'to_do'].indexOf(type) >= 0) {
    const p = { rich_text: cloneRichText_(d.rich_text) };
    if (type === 'to_do') p.checked = !!d.checked;
    if (depth < 1 && b._children && b._children.length && ['bulleted_list_item', 'numbered_list_item', 'toggle', 'to_do', 'quote'].indexOf(type) >= 0) {
      const kids = b._children.map(x => cloneBlock_(x, depth + 1)).filter(Boolean).slice(0, 100);
      if (kids.length) p.children = kids;
    }
    return nb_(type, p);
  }
  const t = blockPlainText_(b);
  return t ? nb_('paragraph', { rich_text: richText_(t) }) : null;
}
