const test = require('node:test'), assert = require('node:assert'), crypto = require('node:crypto');
const { rig, NOW, URL0, ENV } = require('./online-rig'), { readDevice, seal, send, keysFrom } = require('../online/push'), { due } = require('../online/notify');
const raw = s => Buffer.from(s, 'base64url'), b64 = b => Buffer.from(b).toString('base64url');

/* A phone: its browser's keys, and what it does with a message. */
function phone(name = 'a') {
  const e = crypto.createECDH('prime256v1'); e.generateKeys(); const auth = crypto.randomBytes(16), got = [];
  const open = body => {
    const salt = body.subarray(0, 16), as = body.subarray(21, 86), hk = (k, s, i, n) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, n));
    const ikm = hk(e.computeSecret(as), auth, Buffer.concat([Buffer.from('WebPush: info\0'), e.getPublicKey(), as]), 32);
    const d = crypto.createDecipheriv('aes-128-gcm', hk(ikm, salt, 'Content-Encoding: aes128gcm\0', 16), hk(ikm, salt, 'Content-Encoding: nonce\0', 12)); d.setAuthTag(body.subarray(-16));
    const t = Buffer.concat([d.update(body.subarray(86, -16)), d.final()]); assert.equal(t[t.length - 1], 2); return t.subarray(0, -1).toString();
  };
  return { got, open, device: { endpoint: 'https://fcm.googleapis.com/fcm/send/' + name, expirationTime: null, keys: { p256dh: b64(e.getPublicKey()), auth: b64(auth) } } };
}
/* The delivery service. answer: the status it gives. */
function service(...phones) {
  const s = { answer: 201, calls: [] };
  s.post = async (url, o) => { s.calls.push({ url, o }); if (s.answer < 300) { const p = phones.find(x => x.device.endpoint === url); p.got.push(JSON.parse(p.open(o.body))); } return { ok: s.answer < 300, status: s.answer }; };
  return s;
}
async function setup(t, phones = [phone()], wants = ['battery', 'old', 'solar']) {
  const r = await rig(t), sv = service(...phones), make = o => r.make({ post: sv.post, ...o }), site = make(); await r.set();
  const c = await r.login(site), ask = (b, h = { Cookie: c }, s = site) => r.post('/api/push', b, h, s);
  for (const p of phones) assert.equal((await ask({ device: p.device, wants, low: 20 })).status, 200);
  const at = (min, soc, s = site) => { r.clock.now = NOW + (min - 600) * 6e4; r.sun.s.nowMin = min; if (soc !== undefined) r.sun.s.soc = soc; return s.watch(); };
  return { ...r, sv, make, site, ask, at, c };
}

test('a message is sealed exactly as in the example of the standard (RFC 8291)', () => {
  const device = { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' };
  assert.equal(b64(seal(device, 'When I grow up, I want to be a watermelon', { salt: raw('DGv6ra1nlYgDCS1FRnbzlw'), own: raw('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw') })),
    'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});
test('the site signs each message for one delivery service, and only real ones are called', async () => {
  const p = phone(), sv = service(p), keys = keysFrom(crypto.randomBytes(32));
  assert.equal(await send({ keys, device: readDevice(p.device), msg: { title: 'x', hours: 2 }, from: URL0, now: NOW, post: sv.post }), 'ok');
  const { o } = sv.calls[0], [, jwt, k] = o.headers.Authorization.match(/^vapid t=(.+), k=(.+)$/), [h, c, s] = jwt.split('.'), pub = raw(k);
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key: crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } }), dsaEncoding: 'ieee-p1363' }, raw(s)));
  assert.deepEqual(JSON.parse(raw(c)), { aud: 'https://fcm.googleapis.com', exp: NOW / 1000 + 43200, sub: URL0 }); assert.equal(o.headers.TTL, '7200');
  const ok = u => !!readDevice({ ...p.device, endpoint: u });
  for (const u of ['https://web.push.apple.com/Qx', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-pn1p.notify.windows.com/w/?token=x']) assert.ok(ok(u), u);
  for (const u of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://evilpush.apple.com/x', 'https://127.0.0.1/x', 'https://fcm.googleapis.com:8443/x', 'https://a@fcm.googleapis.com/x', 'x', null]) assert.ok(!ok(u), String(u));
  for (const keys2 of [undefined, { p256dh: 'AA', auth: 'AA' }, { ...p.device.keys, p256dh: b64(Buffer.concat([Buffer.from([4]), Buffer.alloc(64, 1)])) }]) assert.equal(readDevice({ ...p.device, keys: keys2 }), null);
});
test('battery at the limit is told once a night, and again the next night', async t => {
  const p = phone(), r = await setup(t, [p]);
  await r.at(1200, 0.4); assert.equal(p.got.length, 0);
  assert.equal(await r.at(1215, 0.2), '1 sent'); assert.equal(p.got[0].title, 'Battery is at your 20% limit'); assert.equal(p.got[0].url, '/#home');
  for (const m of [1230, 1245, 1260]) await r.at(m, 0.18); assert.equal(p.got.length, 1);
  assert.equal(await r.at(1275, 0.18, r.make()), '0 sent'); // another copy of the program knows it too
  r.sun.s.today = '2026-12-29'; r.clock.now = NOW + 864e5; r.sun.s.nowMin = 600; r.sun.s.soc = 0.9; await r.site.watch(); assert.equal(p.got.length, 1);
  r.clock.now = NOW + 864e5 + 600 * 6e4; r.sun.s.nowMin = 1200; r.sun.s.soc = 0.19; await r.site.watch(); assert.equal(p.got.length, 2);
});
test('each device has its own limit and its own choice', async t => {
  const a = phone('a'), b = phone('b'), r = await setup(t, [a, b]);
  await r.ask({ device: a.device, wants: ['battery'], low: 35 }); await r.ask({ device: b.device, wants: ['old'], low: 35 });
  await r.at(1200, 0.33); assert.equal(a.got.length, 1); assert.match(a.got[0].title, /33%, below your 35% limit/); assert.equal(b.got.length, 0);
  await r.ask({ device: a.device, wants: ['battery'], low: 34 }); await r.at(1215, 0.33); assert.equal(a.got.length, 1); // saving again does not repeat it
});
test('readings that stop are told once, and once more when they are back', async t => {
  const p = phone(), r = await setup(t, [p]), late = min => { r.clock.now = NOW + (min - 600) * 6e4; return r.site.watch(); };
  await r.at(600, 0.9); for (const m of [615, 630, 640]) await late(m); assert.equal(p.got.length, 0);
  await late(645); assert.equal(p.got.length, 1); assert.match(p.got[0].body, /10:00 AM/);
  for (const m of [660, 900, 1300]) await late(m); assert.equal(p.got.length, 1);
  await r.at(1395, 0.9); assert.equal(p.got.length, 2); assert.equal(p.got[1].title, 'Solar readings are back'); assert.equal(p.got[1].tag, p.got[0].tag);
  await late(1439 + 30); assert.equal(p.got.length, 3); // a new stop is a new event
});
test('Sungrow not answering is not an alarm, but losing the access is', async t => {
  const p = phone(), r = await setup(t, [p]); await r.at(600, 0.9);
  const off = r.make({ host: 'http://127.0.0.1:9' }); r.clock.now += 36e5; assert.equal(await off.watch(), 'no answer'); assert.equal(p.got.length, 0);
  r.sun.s.revoked = true; r.clock.now += 6e5; await r.site.watch(); await r.site.watch(); assert.equal(p.got.length, 1); assert.match(p.got[0].title, /reconnect/);
});
test('low solar is told from the afternoon run, which knows the past days', async t => {
  const SC = globalThis.SC, was = SC.alerts, dev = { wants: ['solar'], low: 20, sent: {} };
  t.after(() => { SC.alerts = was; });
  SC.alerts = () => [{ id: 'solar:2026-12-28', kind: 'solar', title: 'low', text: 'x', check: { day: '2026-12-28' } }];
  assert.equal(due(dev, { now: NOW, live: null })[0].id, 'solar:2026-12-28');
  assert.equal(due(dev, { now: NOW + 864e5, live: null }).length, 0); // yesterday's is old news
  assert.equal(due({ ...dev, wants: ['battery'] }, { now: NOW, live: null }).length, 0);
});
test('with nobody to tell, Sungrow is not asked and storage is hardly read', async t => {
  const r = await rig(t); await r.set(); let reads = 0; const get = r.store.get; r.store.get = function (k) { reads++; return get.call(this, k); };
  for (let i = 0; i < 20; i++) { r.clock.now += 9e5; assert.equal(await r.make().watch(), 'nobody asked'); }
  assert.equal(r.sun.seen.length, 0); assert.ok(reads <= 1, `${reads} reads`);
});
test('a day of checks reads storage a few times, asks Sungrow once per check and writes only for news', async t => {
  const p = phone(), r = await setup(t, [p]); let reads = 0; const get = r.store.get, puts = r.store.puts; r.store.get = function (k) { reads++; return get.call(this, k); };
  for (let i = 1; i <= 40; i++) await r.at(600 + i * 15, i < 30 ? 0.6 : 0.2, r.make({ }));
  assert.equal(r.count('getDeviceRealTimeData'), 40); assert.ok(reads <= 4, `${reads} reads`); assert.equal(r.store.puts - puts, 1); assert.equal(p.got.length, 1);
});
test('a device that is gone is dropped, and a failed delivery is not repeated every 15 minutes', async t => {
  const p = phone(), r = await setup(t, [p]); r.sv.answer = 500; await r.at(1200, 0.2); const n = r.sv.calls.length; assert.equal(n, 3); await r.at(1215, 0.2); assert.equal(r.sv.calls.length, n);
  r.sv.answer = 410; await r.ask({ device: p.device, test: true }); await r.ask({ device: p.device, wants: ['battery'], low: 50 });
  r.sun.s.today = '2026-12-29'; r.clock.now = NOW + 864e5 + 600 * 6e4; r.sun.s.nowMin = 1200; await r.site.watch(); assert.equal(await r.site.watch(), 'nobody asked');
});
test('only signed-in devices can turn them on, a new password stops them, and addresses stay encrypted', async t => {
  const p = phone(), r = await setup(t, [p]);
  assert.equal((await r.ask({ device: p.device, wants: ['battery'], low: 20 }, {})).status, 401); assert.equal((await r.ask({ device: p.device }, { Cookie: r.c, Origin: 'https://evil.example' })).status, 403);
  assert.equal((await r.ask({ device: { ...p.device, endpoint: 'https://evil.example/x' }, wants: [] })).status, 400);
  assert.ok(!r.store.files.push.body.toString('latin1').includes('googleapis')); assert.ok(![...r.cache.m.values()].some(v => String(v).includes('googleapis')));
  assert.equal(await r.at(1200, 0.2, r.make({ env: { ...ENV, FAMILY_PASSWORD: 'another one 99' } })), 'nobody asked'); assert.equal(p.got.length, 0);
  assert.equal((await r.ask({ device: p.device, test: true })).status, 200); assert.equal(p.got.length, 1);
  await r.ask({ off: p.device.endpoint }); assert.equal((await r.ask({ device: p.device, test: true })).status, 404); assert.equal(await r.at(1215, 0.2), 'nobody asked');
});
test('no more than 20 devices', async t => {
  const r = await setup(t, Array.from({ length: 20 }, (_, i) => phone('p' + i))); assert.equal((await r.ask({ device: phone('x').device, wants: ['battery'], low: 20 })).status, 409);
});
