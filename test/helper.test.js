const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path'), http = require('node:http');
const fake = require('./fake-sungrow'), { createHelper } = require('../helper/server'), SC = require('../js/core.js');
const NOW = Date.parse('2026-12-28T10:00:00+08:00');
const CREDS = { appkey: ' key ', secret: 'sec', account: 'me@example.com', password: 'right' };

async function rig(t, opt = {}) {
  const sun = await fake(opt), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solarcerv-')), clock = { now: NOW };
  const make = () => createHelper({ dir, host: sun.url, gap: 0, now: () => clock.now });
  const h = make();
  await new Promise(r => h.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${h.server.address().port}`;
  t.after(() => { h.stop(); sun.close(); fs.rmSync(dir, { recursive: true, force: true }); });
  const post = (p, b, head) => fetch(base + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: base, ...head }, body: JSON.stringify(b) });
  const get = async p => (await fetch(base + p)).json();
  return { sun, dir, clock, h, base, post, get, make, count: n => sun.seen.filter(x => x.name === n).length };
}

test('connect, then live reading, past days, night load and 20% time', async t => {
  const r = await rig(t);
  assert.equal((await r.post('/api/setup', CREDS)).status, 200);
  await r.h.run();
  const st = await r.get('/api/status'), d = await r.get('/api/data');
  assert.equal(st.state, 'on'); assert.equal(st.error, null); assert.equal(st.plant, 'Test House');
  assert.equal(st.live.kw.pv, 4); assert.equal(st.live.soc, 90); assert.equal(st.live.min, 600);
  assert.deepEqual(d.day['2026-12-27'], { pv: 40, load: 43.3, buy: 4.5, feed: 0.2, chg: 12, dis: 11 });
  assert.equal(d.curves['2026-12-27'].min.length, 288);
  const curves = {}; for (const [k, c] of Object.entries(d.curves)) curves[k] = { ...c, total: Object.fromEntries(Object.entries(c.kw).map(([f, v]) => [f, SC.integrate(c.min, v)])) };
  const m = SC.Model({ day: d.day, curves }), n = m.night('2026-12-26');
  assert.ok(n.complete); assert.ok(Math.abs(n.load - 18) < 0.05); assert.ok(Math.abs(n.avg - 1.5) < 0.01);
  assert.deepEqual(m.batteryLow('2026-12-26', 20), { hit: true, key: '2026-12-27', min: 115 });
  // finished days are not fetched twice
  const before = r.count('getDevicePointMinuteDataList'); r.clock.now += 3e5; await r.h.run();
  assert.equal(r.count('getDevicePointMinuteDataList'), before); assert.equal(r.count('login'), 1);
});
test('secrets stay out of every answer and off the web', async t => {
  const r = await rig(t); await r.post('/api/setup', CREDS); await r.h.run();
  const all = JSON.stringify([await r.get('/api/status'), await r.get('/api/data')]);
  for (const x of ['right', '"sec"', 'me@example.com', '"t1"']) assert.ok(!all.includes(x), x);
  for (const p of ['/helper/server.js', '/settings.json', '/js/../helper/server.js', '/js/..%2fhelper%2fserver.js', '/README.md', '/.git/config']) assert.equal((await fetch(r.base + p)).status, 404, p);
  assert.equal((await fetch(r.base + '/')).status, 200);
});
test('other websites cannot use the helper', async t => {
  const r = await rig(t);
  assert.equal((await r.post('/api/setup', CREDS, { Origin: 'https://evil.example' })).status, 403);
  assert.equal((await r.post('/api/disconnect', {}, { 'Content-Type': 'text/plain' })).status, 403);
  const code = await new Promise(res => http.get({ port: new URL(r.base).port, host: '127.0.0.1', path: '/api/data', headers: { Host: 'evil.example' } }, x => { x.resume(); res(x.statusCode); }));
  assert.equal(code, 403); assert.equal(r.sun.seen.length, 0);
});
test('a wrong password is tried once, reported, and not saved', async t => {
  const r = await rig(t), a = await r.post('/api/setup', { ...CREDS, password: 'nope' });
  assert.equal(a.status, 400); assert.match((await a.json()).error, /password is wrong/);
  await r.h.run(); await r.h.run();
  assert.equal(r.count('login'), 1); assert.ok(!fs.existsSync(path.join(r.dir, 'settings.json')));
});
test('expired token signs in again once; a changed password stops all calls', async t => {
  const r = await rig(t); await r.post('/api/setup', CREDS); await r.h.run();
  r.sun.s.token = 't2'; r.clock.now += 3e5; await r.h.run();
  assert.equal(r.h.status().state, 'on'); assert.equal(r.count('login'), 2);
  r.sun.s.token = 't3'; r.sun.s.password = 'changed'; await r.h.run();
  assert.equal(r.h.status().state, 'login');
  const n = r.sun.seen.length; await r.h.run(); await r.h.run(); assert.equal(r.sun.seen.length, n);
});
test('restart keeps the data and the sign-in; losing the internet recovers', async t => {
  const r = await rig(t); await r.post('/api/setup', CREDS); await r.h.run();
  const again = r.make(); await new Promise(x => again.server.listen(0, '127.0.0.1', x)); t.after(() => again.stop()); assert.equal(Object.keys(again.data().day).length, 3);
  await again.run(); assert.equal(again.status().state, 'on'); assert.equal(r.count('login'), 1);
  r.sun.close(); await again.run(); assert.equal(again.status().state, 'retry'); assert.match(again.status().error, /Could not reach/);
});
test('without a hybrid inverter it falls back to plant figures', async t => {
  const r = await rig(t, { noHybrid: true }); await r.post('/api/setup', CREDS); await r.h.run();
  const c = r.sun.seen.find(x => x.name === 'getDeviceRealTimeData').b;
  assert.equal(c.device_type, 11); assert.deepEqual(c.ps_key_list, ['77_11_0_0']);
});
test('read-only: control calls are blocked before anything is sent', async t => {
  const { Client, READ_ONLY } = require('../helper/isolarcloud');
  const r = await rig(t); await r.post('/api/setup', CREDS); await r.h.run();
  assert.ok(r.sun.seen.every(x => READ_ONLY.includes('/openapi/' + x.name)));
  const n = r.sun.seen.length;
  for (const mode of ['oauth', 'password']) {
    const c = new Client({ creds: { ...CREDS, mode, token: 't1', expires: 9e15 }, host: r.sun.url, gap: 0 });
    for (const p of ['/openapi/platform/paramSetting', '/openapi/paramSetting', '/openapi/platform/paramSettingCheck', '/openapi/getDeviceList/../paramSetting', '/openapi/getDeviceList?x=1']) await assert.rejects(c.post(p, {}), /only reads data/);
    await assert.rejects(c.call('paramSetting', {}), /only reads data/);
  }
  assert.equal(r.sun.seen.length, n);
  assert.ok(READ_ONLY.every(p => /\/(login|token|refreshToken|queryPowerStationList|get\w+)$/.test(p)));
});

const OAUTH = { appkey: 'key', secret: 'sec', authUrl: 'https://web3.isolarcloud.com.hk/#/authorized-app?cloudId=2&applicationId=5417&redirectUrl=x' };
async function approve(r, change = {}) {
  r.sun.s.redirect = (await r.get('/api/status')).redirect;
  const { url } = await (await r.post('/api/oauth/start', OAUTH)).json();
  const q = { code: 'goodcode', state: new URL(url).searchParams.get('state'), ...change };
  return { url, res: await fetch(`${r.base}/oauth/callback?${new URLSearchParams(q)}`, { redirect: 'manual' }) };
}
test('OAuth: approve, fetch everything, and never hold a password', async t => {
  const r = await rig(t), { url, res } = await approve(r);
  assert.match(url, /^https:\/\/web3\.isolarcloud\.com\.hk\/\?state=[0-9a-f]{48}#\/authorized-app\?cloudId=2&applicationId=5417&redirectUrl=http%3A%2F%2Flocalhost%3A\d+%2Foauth%2Fcallback$/);
  assert.equal(res.headers.get('location'), '/?connected=1');
  await r.h.run();
  const st = await r.get('/api/status'), d = await r.get('/api/data');
  assert.equal(st.state, 'on'); assert.equal(st.error, null); assert.equal(st.live.soc, 90);
  assert.equal(d.curves['2026-12-27'].min.length, 288); assert.equal(d.day['2026-12-27'].buy, 4.5);
  assert.equal(r.count('login'), 0);
  const saved = JSON.parse(fs.readFileSync(path.join(r.dir, 'settings.json')));
  assert.ok(!('password' in saved) && !('account' in saved));
  for (const x of ['acc1', 'ref1', '"sec"']) assert.ok(!JSON.stringify([st, d]).includes(x));
});
test('OAuth: a forged or reused return is refused', async t => {
  const r = await rig(t);
  assert.equal((await approve(r, { state: 'forged' })).res.headers.get('location'), '/?connected=0');
  assert.equal(r.count('token'), 0);
  assert.equal((await approve(r, { code: 'old' })).res.headers.get('location'), '/?connected=0');
  assert.match((await r.get('/api/status')).connectError, /run out/);
  assert.equal((await r.get('/api/status')).connected, false);
  assert.equal((await fetch(r.base + '/oauth/callback?code=goodcode', { redirect: 'manual' })).headers.get('location'), '/?connected=0');
  assert.equal((await r.post('/api/oauth/start', { ...OAUTH, authUrl: 'https://example.com' })).status, 400);
});
test('OAuth: the pass renews itself and survives a restart; removing access stops calls', async t => {
  const r = await rig(t); await approve(r); await r.h.run();
  r.clock.now += 47.5 * 36e5; await r.h.run();
  assert.equal(r.count('refreshToken'), 1); assert.equal(r.h.status().state, 'on');
  const again = r.make(); await new Promise(x => again.server.listen(0, '127.0.0.1', x)); t.after(() => again.stop());
  await again.run(); assert.equal(again.status().state, 'on');
  r.sun.s.revoked = true; await again.run();
  assert.equal(again.status().state, 'login'); assert.match(again.status().error, /approve SolarCerv again/);
  const n = r.sun.seen.length; await again.run(); assert.equal(r.sun.seen.length, n);
});
test('OAuth: after access runs out, Reconnect needs only Sungrow\u2019s approval', async t => {
  const r = await rig(t); await approve(r); await r.h.run();
  assert.equal((await r.get('/api/status')).reconnect, 'ready');
  r.sun.s.revoked = true; r.clock.now += 3e5; await r.h.run();
  const st = await r.get('/api/status');
  assert.equal(st.state, 'login'); assert.match(st.error, /expired. Reconnect/); assert.ok(Object.keys((await r.get('/api/data')).day).length); // figures stay
  r.sun.s.revoked = false;
  const { url } = await (await r.post('/api/oauth/start', { reconnect: true })).json();
  assert.match(url, /applicationId=5417/); assert.ok(!/key|sec/.test(url.replace('applicationId', '')));
  const res = await fetch(`${r.base}/oauth/callback?${new URLSearchParams({ code: 'goodcode', state: new URL(url).searchParams.get('state') })}`, { redirect: 'manual' });
  assert.equal(res.headers.get('location'), '/?connected=1'); await r.h.run();
  assert.equal(r.h.status().state, 'on');
});
test('Reconnect without a saved connection is refused', async t => {
  const r = await rig(t);
  assert.equal((await r.post('/api/oauth/start', { reconnect: true })).status, 400);
});
test('readings that do not add up are listed in a file', async t => {
  const r = await rig(t); await r.post('/api/setup', CREDS); await r.h.run();
  const text = fs.readFileSync(path.join(r.dir, 'mismatches.log'), 'utf8');
  assert.match(text, /^2026-12-27 3:00 AM: 3000 W in, 1500 W out\r$/m); // the stand-in has grid and battery both feeding the home here
  assert.ok(!/12:00 PM/.test(text)); // 4,000 in and 4,000 out
});

test('hours missed today are fetched at once, only the missing stretches, and not over and over', async t => {
  const r = await rig(t), asks = () => r.sun.seen.filter(x => x.name === 'getDevicePointMinuteDataList' && x.b.start_time_stamp.startsWith('20261228')).map(x => x.b.start_time_stamp.slice(8, 10));
  await r.post('/api/setup', CREDS); await r.h.run();
  assert.deepEqual(asks(), ['00', '03', '06', '09']); // it is 10 AM
  let c = (await r.get('/api/data')).curves['2026-12-28']; assert.equal(c.min.length, 121); assert.equal(c.min[0], 0); assert.equal(c.min[120], 600);
  r.sun.s.nowMin = 605; r.clock.now += 3e5; await r.h.run(); assert.equal(asks().length, 4); // nothing is missing now
  r.sun.s.nowMin = 845; r.clock.now += 240 * 6e4; await r.h.run(); // off from 10:05 AM to 2:05 PM
  assert.deepEqual(asks().slice(4), ['09', '12']); c = (await r.get('/api/data')).curves['2026-12-28']; assert.equal(c.min.length, 170);
});
test('when Sungrow has nothing for the missing hours, it waits an hour before asking again', async t => {
  const r = await rig(t, { noToday: true }), n = () => r.sun.seen.filter(x => x.name === 'getDevicePointMinuteDataList' && x.b.start_time_stamp.startsWith('20261228')).length;
  await r.post('/api/setup', CREDS); await r.h.run(); assert.equal(n(), 4);
  r.sun.s.nowMin = 605; r.clock.now += 3e5; await r.h.run(); assert.equal(n(), 4);
  r.sun.s.nowMin = 665; r.clock.now += 36e5; await r.h.run(); assert.equal(n(), 8);
  assert.equal((await r.get('/api/status')).state, 'on');
});
