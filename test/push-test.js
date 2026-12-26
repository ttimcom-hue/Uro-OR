// 手機推播（Push.gs）測試：node test/push-test.js
// 1) RFC 6979 P-256/SHA-256 測試向量（k 與簽章 r,s）  2) 產生的公鑰、JWT 簽章用 Node crypto 驗證
// 3) 訂閱（要登入、只收瀏覽器推播網址）、退訂、測試推播  4) er/list／line/notices 新項目才推播，通知文字不含資料內容
const fs = require('fs'), path = require('path'), vm = require('vm'), crypto = require('crypto'), assert = require('assert');
const src = fs.readFileSync(path.join(__dirname, '..', 'Push.gs'), 'utf8');
assert(!/\d+n\b/.test(src.replace(/\/\/.*$/gm, '').replace(/'[^']*'/g, "''")), 'Push.gs 不能用 BigInt 字面值（1n）');
const s8 = b => Array.from(b, x => x > 127 ? x - 256 : x), u8 = a => Buffer.from(a.map(x => (x + 256) % 256));
function mk() {
  const props = {}, cache = {}, data = {}, fetched = []; let codes = () => 201;
  const ctx = {
    console, BigInt, PAGES_URL: 'https://ttimcom-hue.github.io/Uro-OR/', authOn: () => true,
    sessEmail_: s => s === 'good' ? 'a@x.com' : '',
    dataGet_: k => data[k] || '', dataSet_: (k, v) => { data[k] = v },
    Utilities: {
      DigestAlgorithm: { SHA_256: 'sha256' },
      computeDigest: (alg, b) => s8(crypto.createHash('sha256').update(u8(b)).digest()),
      computeHmacSha256Signature: (v, k) => s8(crypto.createHmac('sha256', u8(k)).update(u8(v)).digest()),
      newBlob: s => ({ getBytes: () => s8(Buffer.from(s, 'utf8')) }),
      base64EncodeWebSafe: b => u8(b).toString('base64').replace(/\+/g, '-').replace(/\//g, '_'),
      getUuid: () => crypto.randomUUID(),
    },
    PropertiesService: { getScriptProperties: () => ({ getProperty: k => props[k] ?? null, setProperty: (k, v) => { props[k] = String(v) }, setProperties: o => Object.assign(props, o) }) },
    CacheService: { getScriptCache: () => ({ get: k => cache[k] ?? null, put: (k, v) => { cache[k] = v }, putAll: o => Object.assign(cache, o) }) },
    LockService: { getScriptLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }), getUserLock: () => ({ waitLock() {}, tryLock: () => true, releaseLock() {} }) },
    UrlFetchApp: { fetchAll: rs => rs.map(r => { fetched.push(r); const c = codes(r); return { getResponseCode: () => c, getContentText: () => '' } }) },
  };
  vm.createContext(ctx); vm.runInContext(src, ctx);
  return { ctx, props, cache, data, fetched, setCodes: f => { codes = f } };
}
// --- 1) RFC 6979 A.2.5 P-256 SHA-256 message "sample"
{ const { ctx } = mk();
  const d = BigInt('0xC9AFA9D845BA75166B5C215767B1D6934E50C3DB36E89B127B8A622B120F6721');
  const sig = Buffer.from(ctx.ecSign_(d, [...Buffer.from('sample')])).toString('hex').toUpperCase();
  assert.strictEqual(sig, 'EFD48B2AACB6A8FD1140DD9CD45E81D69D2C877B56AAF991C34D0EA84EAF3716' + 'F7CB1C942D657C41D436C7A1B6E29F65F3E900DBB9AFF4064DC4AB2F843ACDA8', 'RFC 6979 sample');
  const sig2 = Buffer.from(ctx.ecSign_(d, [...Buffer.from('test')])).toString('hex').toUpperCase();
  assert.strictEqual(sig2, 'F1ABB023518351CD71D881567B1EA663ED3EFCF6C5132B354F28D3B0B7D38367' + '019F4113742A2B14BD25926B49C649155F267E60D3814B4C0CC84250E46F0083', 'RFC 6979 test');
  const pub = Buffer.from(ctx.ecPub_(d)).toString('hex').toUpperCase();
  assert.strictEqual(pub, '04' + '60FED4BA255A9D31C961EB74C6356D68C049B8923B61FA6CE669622E60F29FB6' + '7903FE1008B8BC99A41AE9E95628BC64F2F1B20C2D7E9F5177A3C294D4462299', 'RFC 6979 public key');
  console.log('✓ RFC 6979 測試向量（簽章、公鑰）');
}
// --- 2) 產生金鑰、JWT 用 Node 驗章
const { ctx, props, cache, data, fetched, setCodes } = mk();
const pub = ctx.pushPub_(); assert(props.VAPID_D && props.VAPID_PUB === pub, '金鑰存在指令碼屬性');
assert.strictEqual(ctx.pushPub_(), pub, '第二次用同一組');
const pubBuf = Buffer.from(pub, 'base64url'); assert.strictEqual(pubBuf.length, 65); assert.strictEqual(pubBuf[0], 4);
const ecdh = crypto.createECDH('prime256v1'); ecdh.setPrivateKey(Buffer.from(props.VAPID_D, 'hex'));
assert(ecdh.getPublicKey().equals(pubBuf), '公鑰和 Node 算的一樣');
const jwk = { kty: 'EC', crv: 'P-256', x: pubBuf.subarray(1, 33).toString('base64url'), y: pubBuf.subarray(33).toString('base64url') };
const jwt = ctx.pushJwt_('https://fcm.googleapis.com', ctx.pushKeys_()); const [h, c, sg] = jwt.split('.');
assert(crypto.verify('sha256', Buffer.from(h + '.' + c), { key: jwk, format: 'jwk', dsaEncoding: 'ieee-p1363' }, Buffer.from(sg, 'base64url')), 'JWT 簽章驗證');
const claim = JSON.parse(Buffer.from(c, 'base64url')); assert.strictEqual(claim.aud, 'https://fcm.googleapis.com'); assert(claim.exp > Date.now() / 1000 + 11 * 3600); assert(!/@/.test(claim.sub), 'sub 不放 email');
for (let i = 0; i < 5; i++) { const dd = ctx.pushKeys_().d, m = [...crypto.randomBytes(40)], s = Buffer.from(ctx.ecSign_(dd, m));
  assert(crypto.verify('sha256', Buffer.from(m), { key: jwk, format: 'jwk', dsaEncoding: 'ieee-p1363' }, s), '隨機訊息驗章') }
console.log('✓ VAPID 金鑰與 JWT 簽章（Node crypto 驗證通過）');
// --- 3) 訂閱
const EP = 'https://fcm.googleapis.com/fcm/send/abc123', EP2 = 'https://web.push.apple.com/QXyz';
assert.throws(() => ctx.pushApi_({ action: 'push.sub', ep: EP }), /登入/, '沒登入不能訂閱');
assert.throws(() => ctx.pushApi_({ action: 'push.sub', sess: 'good', ep: 'https://evil.example.com/x' }), /不支援/, '只收推播伺服器網址');
assert.throws(() => ctx.pushApi_({ action: 'push.sub', sess: 'good', ep: 'http://fcm.googleapis.com/x' }), /不支援/);
assert.throws(() => ctx.pushApi_({ action: 'push.sub', sess: 'good', ep: 'https://fcm.googleapis.com.evil.com/x' }), /不支援/);
assert.deepStrictEqual(JSON.parse(JSON.stringify(ctx.pushApi_({ action: 'push.sub', sess: 'good', ep: EP }))), { on: true, n: 1 });
ctx.pushApi_({ action: 'push.sub', sess: 'good', ep: EP }); ctx.pushApi_({ action: 'push.sub', sess: 'good', ep: EP2 });
assert.strictEqual(JSON.parse(data['push/subs']).items.length, 2, '同一個網址不重複');
assert.strictEqual(ctx.pushApi_({ action: 'push.state', sess: 'good', ep: EP }).on, true);
fetched.length = 0; const tr = ctx.pushApi_({ action: 'push.test', sess: 'good', ep: EP });
assert.strictEqual(tr.sent, 1); assert.strictEqual(fetched.length, 1, '測試只送自己');
const rq = fetched[0]; assert.strictEqual(rq.url, EP); assert.strictEqual(rq.payload, '', '空白推播');
assert(/^vapid t=[\w-]+\.[\w-]+\.[\w-]+, k=[\w-]+$/.test(rq.headers.Authorization)); assert.strictEqual(rq.headers.TTL, '3600');
const id = vm.runInContext('pushId_', ctx)(EP); assert.strictEqual(id, crypto.createHash('sha256').update(EP).digest('base64url').slice(0, 22), '訂閱代號算法和 sw.js 一樣');
assert.strictEqual(ctx.pushMsg_(id).t, '🔔 測試通知'); assert.strictEqual(ctx.pushMsg_('nope'), null);
console.log('✓ 訂閱、退訂限制、測試推播');
// --- 4) 觸發
const er = items => [['er/list', JSON.stringify({ items, hosp: {} })]];
fetched.length = 0;
ctx.pushHook_(er([{ id: 'e1', s: '王醫師', p: 'TURP 病人甲' }, { id: 'e2' }])); assert.strictEqual(fetched.length, 0, '第一次只記下、不推');
ctx.pushHook_(er([{ id: 'e1' }, { id: 'e2' }])); assert.strictEqual(fetched.length, 0, '沒有新項目不推');
// 急診刀通知目前關閉（PUSH_TOPICS['er/list'].off）：新項目只記下、不推
assert.strictEqual(vm.runInContext("PUSH_TOPICS['er/list'].off", ctx), true, '急診刀通知目前關閉');
ctx.pushHook_(er([{ id: 'e1' }, { id: 'e2' }, { id: 'e0', s: '王醫師' }])); assert.strictEqual(fetched.length, 0, '急診刀關閉時不推');
assert(JSON.parse(props.PUSH_SEEN_ER).includes('e0'), '關閉時仍記下已看過的項目');
vm.runInContext("PUSH_TOPICS['er/list'].off = false", ctx);   // 下面測打開時的行為
ctx.pushHook_(er([{ id: 'e1' }, { id: 'e2' }, { id: 'e0' }])); assert.strictEqual(fetched.length, 0, '打開後不會把關閉期間的舊項目推出去');
ctx.pushHook_(er([{ id: 'e1' }, { id: 'e2' }, { id: 'e3', s: '王醫師', p: 'PCNL 病人乙', bed: '12A' }]));
assert.strictEqual(fetched.length, 2, '新急診刀推給 2 個訂閱');
const m = ctx.pushMsg_(id); assert.strictEqual(m.t, '🚑 新增 1 台急診刀'); assert.strictEqual(m.u, 'index.html');
assert(!/王|PCNL|病人|12A/.test(JSON.stringify(m)), '通知不含醫師、術式、病人、床號');
fetched.length = 0; ctx.pushHook_(er([{ id: 'e1' }, { id: 'e3' }])); ctx.pushHook_(er([{ id: 'e1' }, { id: 'e2' }, { id: 'e3' }])); assert.strictEqual(fetched.length, 0, '同時編輯造成的暫時消失再出現不重推');
ctx.pushHook_(er([{ id: 'e1' }, { id: 'e4', del: 1 }])); assert.strictEqual(fetched.length, 0, '已刪除的不推');
ctx.pushHook_(er(Array.from({ length: 15 }, (_, i) => ({ id: 'm' + i })))); assert.strictEqual(fetched.length, 0, '一次超過 10 項（匯入）不推');
ctx.pushHook_([['days/2026-12-17', '{"cases":[]}']]); assert.strictEqual(fetched.length, 0, '其他鍵不管');
ctx.pushHook_([['line/notices', JSON.stringify({ items: [{ id: 'n1', text: '舊' }] })]]); assert.strictEqual(fetched.length, 0);
ctx.pushHook_([['line/notices', JSON.stringify({ items: [{ id: 'n2', text: '週五停診 病歷號1234567' }, { id: 'n1' }] })]]);
assert.strictEqual(fetched.length, 2); assert.strictEqual(ctx.pushMsg_(id).t, '📢 科務入口有 1 則新公告'); assert(!/停診|1234567/.test(JSON.stringify(ctx.pushMsg_(id))), '公告內容不進通知');
// 失效的訂閱自動移除
setCodes(r => r.url === EP2 ? 410 : 201); fetched.length = 0;
ctx.pushHook_(er([{ id: 'e1' }, { id: 'e5' }])); assert.strictEqual(fetched.length, 2);
assert.deepStrictEqual(JSON.parse(data['push/subs']).items.map(x => x.ep), [EP], '410 的訂閱移除');
assert.strictEqual(ctx.pushApi_({ action: 'push.unsub', ep: EP }), true); assert.strictEqual(JSON.parse(data['push/subs']).items.length, 0, '退訂');
console.log('✓ 急診刀通知預設關閉；打開時新項目才推、公告才推、通知不含內容、失效訂閱移除');
// --- 5) Code.gs：push/ 是私密鍵、路由存在
const code = fs.readFileSync(path.join(__dirname, '..', 'Code.gs'), 'utf8');
const pk = eval(code.match(/const PRIVATE_KEY=(\/.*?\/);/)[1]);
['push/subs', 'user/a@x.com', 'sess:abc'].forEach(k => assert(pk.test(k), k + ' 要是私密鍵'));
['er/list', 'line/notices', 'days/2026-12-17', 'config/main'].forEach(k => assert(!pk.test(k), k + ' 不該被擋'));
assert(/pushHook_\(pairs\)/.test(code) && /pushApi_\(b\)/.test(code) && /action==='vapid'/.test(code) && /action==='pushmsg'/.test(code));
assert(/\['Push\.gs', 'Push', 'SERVER_JS'/.test(fs.readFileSync(path.join(__dirname, '..', 'Updater.gs'), 'utf8')), 'Updater 會部署 Push.gs');
console.log('✓ Code.gs：push/ 私密、其他鍵不受影響；Updater 會部署 Push.gs');
console.log('push-test 全部通過');
