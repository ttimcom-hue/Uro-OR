// 產生 LINE 機器人的圖片（自己畫的，不用醫院院徽或網路照片）：
//   img/line-menu.png  底部選單 2500×1686（LINE 規定小於 1 MB；上面橫幅＋3×3，格子位置要跟 Line.gs 的 lineMenuBody_、順序跟 LINE_MENU_ACTS 一樣，改完把 LINE_MENU_VER 加一）
//   img/line-menu2.png 按「更多」換到的第二頁（順序跟 LINE_MENU_PAGES[1] 一樣）
//   img/line-bot.png   機器人大頭貼 640×640（LINE 後台要自己上傳）；img/line-icon-192.png 是科務入口用的小圖
//   img/line-hero.png  選單卡片上面的橫幅 1040×400
// 用法：npm i --no-save playwright @fontsource/huninn，再 node img/make-line-menu.js（字型在別的資料夾：FONTS=那個 node_modules）
const path = require('path'), fs = require('fs'), { chromium } = require('playwright');
const FD = path.join(process.env.FONTS || path.join(__dirname, '..', 'node_modules'), '@fontsource/huninn');
const css = fs.readFileSync(path.join(FD, 'index.css'), 'utf8').replace(/url\(\.\/(files\/[^)]+\.woff2)\)/g, (m, f) => `url(data:font/woff2;base64,${fs.readFileSync(path.join(FD, f)).toString('base64')})`);
// 吉祥物「小腎」：腎臟造型、戴頭燈的小機器人，胸前是輸尿管接到小水滴
const BOT = `<svg viewBox="0 0 240 240" xmlns="http://www.w3.org/2000/svg">
 <defs><linearGradient id="k" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#ff9e8c"/><stop offset="1" stop-color="#e8604f"/></linearGradient></defs>
 <path d="M160 132c14 6 14 22 8 34-5 11-4 20 6 27" fill="none" stroke="#f7c948" stroke-width="11" stroke-linecap="round"/>
 <path d="M178 192c9 11 14 18 14 25a14 14 0 0 1-28 0c0-7 5-14 14-25Z" fill="#ffd65a"/>
 <path d="M112 32c46-8 86 18 86 58 0 24-18 30-30 38-11 8-10 22-6 36 6 22-16 46-52 46-48 0-78-42-78-92 0-46 32-78 80-86Z" fill="url(#k)"/>
 <path d="M58 112c2-30 20-50 46-57" fill="none" stroke="#fff" stroke-opacity=".5" stroke-width="10" stroke-linecap="round"/>
 <path d="M46 84c34-27 100-36 144-14" fill="none" stroke="#0c4f5c" stroke-width="15" stroke-linecap="round"/>
 <circle cx="122" cy="58" r="21" fill="#0c4f5c"/><circle cx="122" cy="58" r="13" fill="#fff3b8"/>
 <circle cx="88" cy="118" r="11" fill="#22343a"/><circle cx="138" cy="113" r="11" fill="#22343a"/><circle cx="92" cy="114" r="4" fill="#fff"/><circle cx="142" cy="109" r="4" fill="#fff"/>
 <path d="M100 138c8 10 21 9 28-3" fill="none" stroke="#22343a" stroke-width="7" stroke-linecap="round"/>
 <circle cx="69" cy="139" r="9" fill="#ff7d8f" opacity=".55"/><circle cx="151" cy="136" r="8" fill="#ff7d8f" opacity=".55"/>
 <path d="M34 146c-14 4-20 16-18 28M100 208v14M128 206v14" fill="none" stroke="#e8604f" stroke-width="12" stroke-linecap="round"/></svg>`;
const I = {
  sun: '<circle cx="12" cy="12" r="4.200" fill="currentColor" stroke="none"/><path d="M12 2.500v2.400M12 19.100v2.400M2.500 12h2.400M19.100 12h2.400M5.300 5.300 7 7M17 17l1.700 1.700M5.300 18.700 7 17M17 7l1.700-1.700"/>',
  moon: '<path d="M20 14.200A8.200 8.200 0 0 1 9.800 4a8.200 8.200 0 1 0 10.200 10.200Z" fill="currentColor"/>',
  me: '<circle cx="12" cy="8" r="4" fill="currentColor" stroke="none"/><path d="M4.500 20.500c.8-4 3.800-6 7.500-6s6.700 2 7.500 6Z" fill="currentColor"/>',
  check: '<path d="m5 12.800 4.600 4.700L19.300 7" stroke-width="3.200"/>',
  cal: '<rect x="3.500" y="5" width="17" height="15.500" rx="2.500"/><path d="M3.500 10h17M8 2.800V7M16 2.800V7"/><circle cx="8.500" cy="14.800" r="1.300" fill="currentColor" stroke="none"/><circle cx="13" cy="14.800" r="1.300" fill="currentColor" stroke="none"/>',
  mtg: '<rect x="3" y="4" width="18" height="11.500" rx="2"/><path d="M12 15.500V18M8 21l4-3 4 3M7.500 11.500l3-3 2.500 2 3.500-3.500"/>',
  horn: '<path d="M4 10v4a1.500 1.500 0 0 0 1.500 1.500H8L17 20V4L8 8.500H5.500A1.500 1.500 0 0 0 4 10Z" fill="currentColor"/><path d="M8.500 15.500 10 21M20 9.500a4 4 0 0 1 0 5"/>',
  pic: '<path d="M4 8.500A2 2 0 0 1 6 6.500h2L9.500 4h5L16 6.500h2a2 2 0 0 1 2 2V18a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2Z"/><circle cx="12" cy="13" r="3.600"/>',
  more: '<g fill="currentColor" stroke="none"><rect x="4" y="4" width="6.800" height="6.800" rx="2"/><rect x="13.200" y="4" width="6.800" height="6.800" rx="2"/><rect x="4" y="13.200" width="6.800" height="6.800" rx="2"/><rect x="13.200" y="13.200" width="6.800" height="6.800" rx="2"/></g>',
};
const B = [['sun', '今天', '#e39a1b'], ['moon', '值班', '#4a56b0'], ['me', '我的', '#0f7d86'], ['poll', '調查', '#2f8f5b'], ['cal', '行程', '#7a57c2'], ['mtg', '晨會', '#d9702b'], ['horn', '發公告', '#cf4a5a'], ['pic', '傳會議圖', '#2f7fb8'], ['more', '更多', '#5d6f76']];
const B2 = [['horn', '看公告', '#cf4a5a'], ['moon', '我的值班', '#4a56b0'], ['book', '讀書', '#b5476f'], ['cal', '行事曆', '#7a57c2'], ['grid', '排班', '#2f8f5b'], ['mtg', '科會', '#d9702b'], ['room', '刀房調度板', '#0f7d86'], ['no', '週六調查', '#2f7fb8'], ['more', '全部功能', '#5d6f76']];
Object.assign(I, {
  book: '<path d="M12 6.500C10 5 7 4.500 3.500 4.800V18c3.500-.3 6.500.2 8.500 1.700 2-1.500 5-2 8.500-1.700V4.800C17 4.500 14 5 12 6.500ZM12 6.500v13.200"/>',
  grid: '<rect x="3.500" y="4" width="17" height="16" rx="2.500"/><path d="M3.500 9.500h17M3.500 14.700h17M9.300 4v16M14.900 4v16"/>',
  room: '<path d="M3 20.500h18M5 20.500V9M19 20.500V9M3 9h18M12 3v6"/><path d="M8.500 13.500h7v3h-7z" fill="currentColor"/>',
  poll: '<path d="M5 20v-7M12 20V5M19 20v-10" stroke-width="4.200"/>',
  no: '<rect x="3.500" y="5" width="17" height="15.500" rx="2.500"/><path d="M3.500 10h17M8 2.800V7M16 2.800V7M9.500 13l5 5M14.500 13l-5 5"/>',
  ask: '<path d="M8.300 9a3.800 3.800 0 1 1 5.500 3.400c-1.200.6-1.800 1.300-1.800 2.600" stroke-width="2.600"/><circle cx="12" cy="19" r="1.700" fill="currentColor" stroke="none"/>',
});
const base = `<meta charset="utf-8"><style>${css}*{box-sizing:border-box;margin:0}body{font-family:Huninn,sans-serif;overflow:hidden}b{font-weight:400;-webkit-text-stroke:2.500px currentColor}</style>`;
const drops = [[1180, 60, 46], [1330, 190, 30], [1520, 80, 24], [1660, 210, 40], [2030, 40, 28]].map(([x, y, r]) => `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" opacity=".07"/>`).join('');
const page = (title, pill, L) => base + `<style>body{width:2500px;height:1686px;background:#e4eef0}.h{height:306px;background:linear-gradient(100deg,#0c4f5c,#13808a);color:#fff;position:relative;display:flex;align-items:center;padding-left:360px}.h .m{position:absolute;left:56px;top:18px;width:272px}.h b{font-size:118px}.h span{margin-left:auto;margin-right:70px;font-size:74px;background:#fff;color:#0c4f5c;border-radius:70px;padding:16px 54px 20px}
.h>svg.d{position:absolute;inset:0;width:100%;height:100%}.g{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(3,1fr);gap:26px;padding:30px;height:1380px}.g div{background:#fff;border-radius:56px;display:flex;flex-direction:column;align-items:center;justify-content:center;box-shadow:0 8px 0 #cbdadd}
i{width:196px;height:196px;border-radius:62px;display:flex;align-items:center;justify-content:center;color:#fff}i svg{width:122px;height:122px;fill:none;stroke:currentColor;stroke-width:2;stroke-linecap:round;stroke-linejoin:round}.g b{font-size:122px;color:#1c343a;margin-top:22px;line-height:1.150}</style>
<div class="h"><svg class="d" viewBox="0 0 2500 306">${drops}</svg><div class="m">${BOT}</div><b>${title}</b><span>${pill}</span></div><div class="g">`
  + L.map(([i, t, c]) => `<div><i style="background:${c}"><svg viewBox="0 0 24 24">${I[i]}</svg></i><b>${t}</b></div>`).join('') + '</div>';
const bot = base + `<style>body{width:640px;height:640px;background:radial-gradient(circle at 35% 25%,#dff3f3,#8fd0d3);display:flex;align-items:center;justify-content:center}svg{width:470px}</style>${BOT}`;
const hero = base + `<style>body{width:1040px;height:400px;background:linear-gradient(100deg,#0c4f5c,#13808a);color:#fff;display:flex;align-items:center;gap:36px;padding:0 46px}svg{width:310px;flex:none}b{font-size:86px;display:block;line-height:1.250;-webkit-text-stroke-width:1.500px}span{font-size:44px;opacity:.9}</style>${BOT}<div><b>奇美泌尿科<br>小幫手</b><span>按一下就會回覆</span></div>`;
(async () => {
  const b = await chromium.launch();
  await Promise.all([['line-menu', page('奇美泌尿科小幫手', '打開科務入口', B), 2500, 1686], ['line-menu2', page('更多功能', '‹ 回主選單', B2), 2500, 1686], ['line-bot', bot, 640, 640], ['line-hero', hero, 1040, 400], ['line-icon-192', bot.replace(/640px/g, '192px').replace('470px', '150px'), 192, 192]].map(async ([n, h, w, ht]) => {
    const p = await b.newPage({ viewport: { width: w, height: ht } }), f = path.join(__dirname, n + '.png');
    await p.setContent(h); await p.evaluate(() => document.fonts.ready); await p.screenshot({ path: f });
    console.log(n, Math.round(fs.statSync(f).size / 1024) + ' KB', await p.evaluate(() => document.fonts.check('20px Huninn', '泌')));
  }));
  await b.close();
})();
