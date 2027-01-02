#!/usr/bin/env node
// 離線測試：開始前勾選清單的「勾選 → -Cats 參數」邏輯（對應 run-report-batch.ps1 的 Get-CatArg）。
// 全勾＝空字串（所有檢查，每位讀自己的選單）；勾一部分＝逗號清單（只收那幾類）；都沒勾＝None（視窗會擋下、要求至少勾一個）。
'use strict';
let fail = 0;
const ok = (c, m) => { if (c) console.log('  OK  ' + m); else { console.log('  FAIL ' + m); fail++; } };

const ALL = ['Ｘ光', '病理', 'CT', '超音', '微生', '核醫'];   // 代表性子集即可
function getCatArg(checked, all) {
  const c = (checked || []).filter(Boolean);
  const a = (all || []).filter(Boolean);
  if (!c.length) return { arg: '', none: true, all: false };
  let allChecked = c.length >= a.length;
  for (const x of a) { if (!c.includes(x)) { allChecked = false; break; } }
  if (allChecked) return { arg: '', none: false, all: true };
  return { arg: c.join(','), none: false, all: false };
}

const gAll = getCatArg(ALL.slice(), ALL);
ok(gAll.arg === '' && gAll.all, '全勾＝空字串（所有檢查）');
const gSub = getCatArg(['CT', '病理'], ALL);
ok(gSub.arg === 'CT,病理' && !gSub.all, '勾一部分＝逗號清單（只收那幾類）');
const gNone = getCatArg([], ALL);
ok(gNone.none && gNone.arg === '', '都沒勾＝None（視窗會要求至少勾一個）');
const gMicro = getCatArg(['微生'], ALL);
ok(gMicro.arg === '微生' && !gMicro.all, '只勾微生＝只收微生');

if (fail) { console.error(`\n${fail} 項失敗`); process.exit(1); }
console.log('\n全部通過');
