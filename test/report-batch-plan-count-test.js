#!/usr/bin/env node
// 離線測試：only 模式（使用者只勾了一部分種類）的「沒勾的單項也只查列數計入核對」規畫（對應 report-batch.ps1 Plan-Cats 的 only 分支）。
// Tim 2027-01-02 只勾檢查類、沒勾一堆檢驗類，結果各單項加總 < 全部類別 → 每位都誤報需核對、完成 0 位。
// 修法：only 模式把「沒勾到的單項種類」也加進計畫、只查列數計入核對（Reason=count）；
//   但勾了「全部類別」就不補（本身即全集）；影像類、檢驗搜尋/彙總等合併檢視會和單項重疊，不補。只用假種類名。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

const norm = s => String(s).trim();
const isImaging = s => /影像/.test(s);
const isSkip = (s, all) => { const t = norm(s); return !t || t === all || /請選擇/.test(t); };

// label: '檢驗' | '不收'(搜尋/彙總合併檢視) | '' | '檢查'…；menu=這位選單；want=勾的；all=全部類別名
function planOnly(menu, want, labels, all) {
  const plan = [];
  for (const w of want) {
    const ww = norm(w); if (!ww) continue;
    if (ww === all) { plan.push({ name: ww, do: true, reason: 'all' }); continue; }
    const here = menu.some(m => norm(m) === ww);
    if (!here) plan.push({ name: ww, do: false, reason: 'nothere' });
    else if (isImaging(ww)) plan.push({ name: ww, do: true, reason: 'imaging' });
    else plan.push({ name: ww, do: true, reason: 'collect' });
  }
  const wantAll = want.some(w => norm(w) === all);
  if (!wantAll) {
    const inPlan = plan.map(p => norm(p.name));
    for (const m of menu) {
      if (isSkip(m, all)) continue;
      const name = norm(m);
      if (inPlan.includes(name)) continue;
      if (isImaging(name)) continue;
      const lab = labels[name];
      if (lab === '不收' || /搜尋|彙總/.test(name)) continue;
      plan.push({ name, do: false, reason: 'count' });
    }
  }
  return plan;
}

// 這位的選單（假名）：檢查類 + 一堆檢驗類 + 影像類/檢驗搜尋（合併檢視）
const menu = ['全部類別', 'Ｘ光', 'CT', '超音', '生化', '血液', '尿液', '影像類', '檢驗搜尋'];
const labels = { '生化': '檢驗', '血液': '檢驗', '尿液': '檢驗', '影像類': '不收', '檢驗搜尋': '不收' };

// 只勾檢查類 Ｘ光、CT、超音（沒勾檢驗類）
const p = planOnly(menu, ['Ｘ光', 'CT', '超音'], labels, '全部類別');
const count = p.filter(x => x.reason === 'count').map(x => x.name);
ok(p.filter(x => x.reason === 'collect').length === 3, '勾的檢查類照收（collect 3 類）');
ok(count.includes('生化') && count.includes('血液') && count.includes('尿液'), '沒勾的檢驗類也查列數計入核對（count）');
ok(!count.includes('影像類'), '影像類是合併檢視：不補 count（免得和單項重複計）');
ok(!count.includes('檢驗搜尋'), '檢驗搜尋是合併檢視：不補 count');
ok(!count.includes('全部類別') && !count.includes('Ｘ光'), 'count 不含全部類別、也不含已勾的');

// 勾了「全部類別」→ 不補 count（本身即全集）
const pAll = planOnly(menu, ['全部類別'], labels, '全部類別');
ok(pAll.filter(x => x.reason === 'count').length === 0, '勾全部類別時不補 count（不會變成 28 類清單）');
ok(pAll.length === 1 && pAll[0].reason === 'all', '勾全部類別＝單一 all 項');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
