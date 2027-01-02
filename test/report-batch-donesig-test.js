'use strict';
// 已完成紀錄「類別簽章」的契約測試（離線模型）。
// 真正執行的是 report-batch.ps1 的 Cat-Sig（CI 自我測試 11o 驗），這裡用 JS 模型在本機也擋住回歸。
// 重點：done 檔名要按「勾了哪些類別」分開，才不會發生「先只收 CT、之後改勾病理再跑被當已完成跳過、漏收病理」。
const crypto = require('crypto');
const assert = require('assert');

// 和 report-batch.ps1 的 Resolve-CatMode + Normalize-Opt + Cat-Sig 對齊的模型
function normalizeOpt(s) { return String(s == null ? '' : s).replace(/\s+/g, '').trim(); }
function resolveMode(catsStr, allCats) {
  const list = String(catsStr || '').replace(/[，、]/g, ',').split(',').map(x => x.trim()).filter(x => x);
  if (allCats || list.length === 0) return { mode: 'allExam', want: [] };
  return { mode: 'only', want: list };
}
function hashShort(s) { return crypto.createHash('md5').update(Buffer.from(String(s), 'utf8')).digest('hex').slice(0, 8); }
function catSig(catsStr, allCats, imaging) {
  const cm = resolveMode(catsStr, allCats);
  let base = cm.mode === 'only'
    ? 'only_' + hashShort(cm.want.map(normalizeOpt).sort().join(','))
    : 'all';
  if (imaging) base += '_img';
  return base;
}
const doneFile = (catsStr, allCats, imaging) => `topic_summary_clinical_done_v8_${catSig(catsStr, allCats, imaging)}.txt`;

let fail = 0;
const ok = (c, m) => { if (c) { console.log('  OK  ' + m); } else { console.log('  FAIL ' + m); fail++; } };

// 全收 vs 只收 CT vs CT+病理 vs 影像類：四種勾選四個不同的 done 檔
const all = doneFile('', true, false);
const ct = doneFile('CT', false, false);
const ctPath = doneFile('CT,病理', false, false);
const allImg = doneFile('', true, true);
ok(new Set([all, ct, ctPath, allImg]).size === 4, '全收／只收CT／CT+病理／影像類 各自用不同的已完成檔');

// coordinator 指定情境：先只收 CT，之後改勾病理（CT,病理）→ 不同檔名 → 會補收病理、不被當已完成跳過
ok(ct !== ctPath, '先只收 CT、之後改勾病理再跑＝不同已完成檔＝會補收病理不跳過');

// 同一組勾選穩定、順序無關（重跑同一份名單仍從沒做完的接著跑）
ok(doneFile('CT', false, false) === ct, '同一組勾選每次算出同一個已完成檔（可續跑）');
ok(doneFile('病理、CT', false, false) === ctPath, '類別順序不影響已完成檔（CT,病理＝病理、CT）');

// 勾影像類和不勾是不同檔（改勾影像類再跑會補收影像類那份）
ok(doneFile('', true, false) !== allImg, '加勾影像類＝不同已完成檔＝會補收影像類');

// 簽章長相（和 PS 版一致，方便和 11o 對照）
ok(catSig('', true, false) === 'all', '全收簽章＝all');
ok(catSig('', true, true) === 'all_img', '全收＋影像類簽章＝all_img');
ok(/^only_[0-9a-f]{8}$/.test(catSig('CT', false, false)), '只收幾類簽章＝only_ 加 8 碼雜湊');

if (fail) { console.log(`\n✗ ${fail} 項沒過`); process.exit(1); }
console.log('\n已完成紀錄類別簽章模型測試 全部通過');
