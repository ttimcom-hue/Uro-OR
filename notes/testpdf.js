// 測試用的假 PDF（test.js、sim.js 共用）：只有結構，沒有真正的內容
// 第 1 頁：大 JPEG（Figure）＋頁首 logo；第 2 頁：CMYK JPEG（不收）＋ logo；第 3 頁：Form 裡的 JPEG ＋ logo ＋ 小圖示（不收）
// compress：頁面物件放進物件串流（ObjStm，FlateDecode），像新版 PDF 一樣
const zlib = require('zlib');

function fakeJpeg(w, h, comps, fill, blank) {
  const sof = [0xFF, 0xC0, 0, 8 + 3 * comps, 8, h >> 8, h & 255, w >> 8, w & 255, comps];
  for (let i = 0; i < comps; i++) sof.push(i + 1, 0x11, 0);
  const app0 = [0xFF, 0xE0, 0, 16, 0x4A, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0];
  const body = Buffer.alloc(blank ? 300 : Math.ceil(600 + w * h * 0.05), fill || 0x55);   // blank：純色圖，壓縮後很小
  return Buffer.concat([Buffer.from([0xFF, 0xD8]), Buffer.from(app0), Buffer.from(sof), body, Buffer.from([0xFF, 0xD9])]);
}

// 投影片用：第 1 頁 RGB＋透明遮罩（PNG predictor）、第 2 頁調色盤圖、第 3 頁 JPEG；全部是 FlateDecode 為主的簡報 PDF
function makeSlidePdf() {
  const parts = [Buffer.from('%PDF-1.7\n', 'latin1')];
  const obj = (n, body) => parts.push(Buffer.from(`${n} 0 obj\n${body}\nendobj\n`, 'latin1'));
  const stream = (n, dict, data) => parts.push(Buffer.from(`${n} 0 obj\n<< ${dict} /Length ${data.length} >>\nstream\n`, 'latin1'), data, Buffer.from('\nendstream\nendobj\n', 'latin1'));
  const W = 200;
  const H = 160;
  const rgb = Buffer.alloc(W * H * 3);
  const mask = Buffer.alloc(W * H);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    rgb[(y * W + x) * 3] = x; rgb[(y * W + x) * 3 + 1] = y; rgb[(y * W + x) * 3 + 2] = (x * y) & 255;
    mask[y * W + x] = x < 100 ? 255 : 0;
  }
  // 五種 PNG 濾鏡輪流用
  const row = W * 3;
  const pred = Buffer.alloc((row + 1) * H);
  for (let y = 0; y < H; y++) {
    const f = y % 5;
    pred[y * (row + 1)] = f;
    for (let x = 0; x < row; x++) {
      const a = x >= 3 ? rgb[y * row + x - 3] : 0;
      const b = y ? rgb[(y - 1) * row + x] : 0;
      const c = x >= 3 && y ? rgb[(y - 1) * row + x - 3] : 0;
      const q = a + b - c;
      const paeth = Math.abs(q - a) <= Math.abs(q - b) && Math.abs(q - a) <= Math.abs(q - c) ? a : Math.abs(q - b) <= Math.abs(q - c) ? b : c;
      pred[y * (row + 1) + 1 + x] = rgb[y * row + x] - [0, a, b, (a + b) >> 1, paeth][f];
    }
  }
  const pal = Buffer.alloc((W / 4) * H, 0x1B);   // 2 bit：0,1,2,3 重複；下半部放雜點（不然會被當成純色圖）
  for (let i = pal.length / 2; i < pal.length; i++) pal[i] = (i * 7919 >> 3) & 255;
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');
  [[3, 10], [4, 12], [5, 13]].forEach(([n, im]) => obj(n, `<< /Type /Page /Parent 2 0 R /Resources << /XObject << /X${im} ${im} 0 R /Shadow${im} ${im + 10} 0 R >> >> >>`));
  stream(10, `/Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceRGB /BitsPerComponent 8 /SMask 11 0 R /Filter /FlateDecode /DecodeParms << /Predictor 15 /Colors 3 /Columns ${W} >>`, zlib.deflateSync(pred));
  stream(11, `/Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /FlateDecode`, zlib.deflateSync(mask));
  stream(12, `/Type /XObject /Subtype /Image /Width ${W} /Height ${H} /ColorSpace [/Indexed /DeviceRGB 3 <000000FF000000FF000000FF>] /BitsPerComponent 2 /Filter /FlateDecode`, zlib.deflateSync(pal));
  stream(13, '/Type /XObject /Subtype /Image /Width 400 /Height 300 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', fakeJpeg(400, 300, 3, 0x77));
  [20, 22, 23].forEach(n => stream(n, '/Type /XObject /Subtype /Image /Width 1000 /Height 298 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', fakeJpeg(1000, 298, 3, 0, true)));   // 文字框陰影：全黑，不收
  parts.push(Buffer.from('trailer\n<< /Root 1 0 R >>\n%%EOF\n', 'latin1'));
  const buf = Buffer.concat(parts);
  return { buf: buf, latin1: buf.toString('latin1'), rgb: rgb, W: W, H: H };
}

function makeTestPdf(opt) {
  opt = opt || {};
  const parts = [Buffer.from('%PDF-1.7\n%\xE2\xE3\xCF\xD3\n', 'latin1')];
  const add = b => parts.push(Buffer.isBuffer(b) ? b : Buffer.from(b, 'latin1'));
  const obj = (n, body) => add(`${n} 0 obj\n${body}\nendobj\n`);
  const stream = (n, dict, data, indirectLen) => {
    add(`${n} 0 obj\n<< ${dict} /Length ${indirectLen ? indirectLen + ' 0 R' : data.length} >>\nstream\n`);
    add(data);
    add('\nendstream\nendobj\n');
  };
  const big = fakeJpeg(800, 600, 3, 0x11);
  const cmyk = fakeJpeg(800, 600, 4, 0x22);
  const inForm = fakeJpeg(400, 300, 1, 0x33);
  const logo = fakeJpeg(300, 200, 3, 0x44);
  const icon = fakeJpeg(40, 40, 3, 0x66);

  const pageDicts = {
    3: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Im1 10 0 R /Logo 11 0 R >> >> /MediaBox [0 0 612 792] >>',
    4: '<< /Type /Page /Parent 2 0 R /Resources 20 0 R >>',
    5: '<< /Type /Page /Parent 2 0 R /Resources << /XObject << /Fm1 13 0 R /Logo 11 0 R /Ic 15 0 R >> >> >>'
  };
  obj(1, '<< /Type /Catalog /Pages 2 0 R >>');
  obj(2, '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>');
  obj(20, '<< /XObject << /Im2 12 0 R /Logo 11 0 R >> >>');
  if (opt.compress) {
    const nums = [3, 4, 5];
    let header = '';
    let bodyTxt = '';
    nums.forEach(n => { header += `${n} ${bodyTxt.length} `; bodyTxt += pageDicts[n] + '\n'; });
    const raw = Buffer.from(header + bodyTxt, 'latin1');
    stream(30, `/Type /ObjStm /N 3 /First ${header.length} /Filter /FlateDecode`, zlib.deflateSync(raw));
  } else {
    Object.keys(pageDicts).forEach(n => obj(n, pageDicts[n]));
  }
  stream(10, '/Type /XObject /Subtype /Image /Width 800 /Height 600 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', big);
  stream(11, '/Type /XObject /Subtype /Image /Width 300 /Height 200 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', logo);
  stream(12, '/Type /XObject /Subtype /Image /Width 800 /Height 600 /ColorSpace /DeviceCMYK /BitsPerComponent 8 /Filter /DCTDecode', cmyk);
  stream(13, '/Type /XObject /Subtype /Form /BBox [0 0 100 100] /Resources << /XObject << /Im3 14 0 R >> >>', Buffer.from('q /Im3 Do Q'));
  stream(14, '/Type /XObject /Subtype /Image /Width 400 /Height 300 /ColorSpace /DeviceGray /BitsPerComponent 8 /Filter /DCTDecode', inForm, 16);
  obj(16, String(inForm.length));
  stream(15, '/Type /XObject /Subtype /Image /Width 40 /Height 40 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', icon);
  add('trailer\n<< /Root 1 0 R /Size 31 >>\n%%EOF\n');
  const buf = Buffer.concat(parts);
  return { latin1: buf.toString('latin1'), buf: buf, jpegs: { big: big, inForm: inForm } };
}

module.exports = { makeTestPdf: makeTestPdf, makeSlidePdf: makeSlidePdf };
