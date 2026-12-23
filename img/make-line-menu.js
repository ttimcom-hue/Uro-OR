// 產生 LINE 機器人底部選單的圖片 img/line-menu.png（2500×1686，3×3，LINE 規定要小於 1 MB）。
// 用法：node img/make-line-menu.js（要 Playwright）。按鈕順序要跟 Line.gs 的 LINE_MENU_ACTS 一樣；改完把 LINE_MENU_VER 加一。
const path = require('path'), fs = require('fs'), { chromium } = require('playwright');
const I = {
  sun: '<circle cx="12" cy="12" r="4.2"/><path d="M12 2.5v2.4M12 19.1v2.4M2.5 12h2.4M19.1 12h2.4M5.3 5.3 7 7M17 17l1.7 1.7M5.3 18.7 7 17M17 7l1.7-1.7"/>',
  moon: '<path d="M20 14.2A8.2 8.2 0 0 1 9.8 4a8.2 8.2 0 1 0 10.2 10.2Z"/>',
  me: '<circle cx="12" cy="8" r="4"/><path d="M4.5 20.5c.8-4 3.8-6 7.5-6s6.700 2 7.500 6"/>',
  check: '<circle cx="12" cy="12" r="9"/><path d="m7.800 12.300 2.900 2.900 5.600-6"/>',
  cal: '<rect x="3.500" y="5" width="17" height="15.500" rx="2.500"/><path d="M3.500 10h17M8 2.800V7M16 2.800V7"/>',
  mtg: '<rect x="3" y="4" width="18" height="11.500" rx="2"/><path d="M12 15.500v2.500M8 21l4-3 4 3M7.500 11.500l3-3 2.500 2 3.500-3.500"/>',
  horn: '<path d="M4 10v4a1.500 1.500 0 0 0 1.500 1.500H8L17 20V4L8 8.500H5.500A1.500 1.500 0 0 0 4 10ZM8.500 15.500 10 21M20 9.500a4 4 0 0 1 0 5"/>',
  pic: '<rect x="3" y="4.500" width="18" height="15" rx="2.500"/><circle cx="8.500" cy="9.500" r="1.700"/><path d="m4 17.500 5-4.500 3.500 3 3.500-3.500 4.500 4.500"/>',
  more: '<circle cx="5.500" cy="12" r="1.300"/><circle cx="12" cy="12" r="1.300"/><circle cx="18.500" cy="12" r="1.300"/>',
};
const B = [['sun', '今天', '值班・活動・公告'], ['moon', '值班', '今晚，可換日期'], ['me', '我的', '值班・報告・待辦'], ['check', '出席', '回覆參加或不參加'], ['cal', '行程', '接下來兩週'], ['mtg', '晨會', '下次議程'], ['horn', '發公告', '同步到網站'], ['pic', '傳會議圖', '自動進行事曆'], ['more', '更多', '讀書・網站・說明']];
const html = `<style>*{box-sizing:border-box;margin:0}body{width:2500px;height:1686px;background:#d5e0e3;font-family:"Noto Sans CJK TC","Noto Sans TC","Noto Sans CJK SC",sans-serif;display:grid;grid-template-columns:833px 834px 833px;grid-template-rows:repeat(3,562px);gap:0}
div{background:#fff;margin:5px;display:flex;flex-direction:column;align-items:center;justify-content:center;color:#0c4f5c}svg{width:190px;height:190px;fill:none;stroke:#0c4f5c;stroke-width:1.7;stroke-linecap:round;stroke-linejoin:round}
b{font-size:104px;line-height:1.2;margin-top:26px}span{font-size:56px;color:#4c6870;margin-top:10px}.k{background:#0c4f5c;color:#fff}.k svg{stroke:#fff}.k span{color:#cfe3e7}</style>`
  + B.map(([i, t, s]) => `<div class="${t === '出席' ? 'k' : ''}"><svg viewBox="0 0 24 24">${I[i]}</svg><b>${t}</b><span>${s}</span></div>`).join('');
(async () => {
  const b = await chromium.launch(), p = await b.newPage({ viewport: { width: 2500, height: 1686 } }), f = path.join(__dirname, 'line-menu.png');
  await p.setContent(html); await p.screenshot({ path: f }); await b.close();
  console.log(f, Math.round(fs.statSync(f).size / 1024) + ' KB');
})();
