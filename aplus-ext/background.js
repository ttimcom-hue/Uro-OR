/* A+ 交班小幫手：代面板連 Apps Script（和交班網站同一個網址、同一個 action:'ho'）。
   放在背景是為了避開醫院網頁的跨網域限制；不存任何病人資料。 */
const SYNC_URL = 'https://script.google.com/macros/s/AKfycbyW-2Q_et8fXF4M45GVlxj8fJuCbRhTixBEg7UWA-xCku2AVWGCuvFE9M_W0WJoKayvAg/exec';

chrome.runtime.onMessage.addListener((m, sender, reply) => {
  if (!m || m.type !== 'gs') return;
  fetch(SYNC_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'text/plain;charset=utf-8' },
    body: JSON.stringify(Object.assign({ token: '' }, m.body || {}))
  })
    .then(r => r.json())
    .then(j => reply(j))
    .catch(e => reply({ ok: false, err: '連不到 Apps Script：' + (e && e.message || e) }));
  return true; // 非同步回覆
});
