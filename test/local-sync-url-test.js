// 網頁在本機（localhost、127.0.0.1）打開時，同步網址一律換成不存在的 LOCAL-TEST：
// 測試關頁時瀏覽器用 keepalive 送出的存檔，Playwright 攔不到，會直接寫進正式的試算表（2026-12-30 調度板明天刀表被測試資料蓋掉）。
// 檢查每個寫死正式 Apps Script 網址的地方都有本機判斷。用法：node test/local-sync-url-test.js
const fs = require('fs'), path = require('path'), assert = require('assert');
const ROOT = path.join(__dirname, '..');
const ID = 'AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA';
let n = 0;
for (const f of fs.readdirSync(ROOT).filter(f => /\.(html|js)$/.test(f))) {
  const s = fs.readFileSync(path.join(ROOT, f), 'utf8');
  let i = -1;
  while ((i = s.indexOf(ID, i + 1)) >= 0) {
    n++;
    const before = s.slice(Math.max(0, i - 200), i);
    assert.ok(/localhost\|127\\\.0\\\.0\\\.1\)\$\/\.test\(location\.hostname\)\)\?'https:\/\/script\.google\.com\/macros\/s\/LOCAL-TEST\/exec':'https:\/\/script\.google\.com\/macros\/s\/$/.test(before), f + '：正式同步網址前面要有本機判斷（本機改用 LOCAL-TEST）');
  }
}
assert.ok(n >= 10, '找不到同步網址：' + n);
console.log('本機打開不會寫到正式資料測試通過（' + n + ' 處）');
