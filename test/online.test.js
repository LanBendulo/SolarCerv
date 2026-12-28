const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const fake = require('./fake-sungrow'), { createSite } = require('../online/site'), { createHelper } = require('../helper/server');
const NOW = Date.parse('2026-12-28T10:00:00+08:00'), URL0 = 'https://solar.example';
const HOME = { since: '2026-12-22', cost: 1000, bill: 200, capacity: 10, rate: 9 };
const ENV = { SUNGROW_APPKEY: 'key', SUNGROW_SECRET: 'sec', SESSION_SECRET: 's'.repeat(40), PAIR_KEY: 'p'.repeat(40), FAMILY_PASSWORD: 'mango river 42', HOME_SETTINGS: JSON.stringify({ ...HOME, note: 'private' }) };
const PLANT = { id: '77', name: 'Test House', type: 14, keys: ['77_14_1_1'] };

function memory() { // stand-in for the private storage, with the same "only if unchanged" rule
  const files = {}; let n = 0;
  return { files, puts: 0, async get(k) { await null; return files[k] ? { ...files[k] } : null; },
    async put(k, body, tag) { await null; if (tag && (files[k] || {}).tag !== tag) throw Object.assign(new Error('changed'), { conflict: true }); this.puts++; files[k] = { body: Buffer.from(body), tag: 't' + ++n }; return files[k].tag; } };
}
function shared() { const m = new Map(); return { m, get: async k => m.get(k), set: async (k, v) => { m.set(k, v); } }; }
async function rig(t, opt = {}) {
  const sun = await fake({ n: 1, access: 'acc1', refresh: 'ref1' }), clock = { now: NOW }, store = memory(), cache = shared(), jobs = [], logs = [];
  t.after(() => sun.close());
  const make = (o = {}) => createSite({ env: { ...ENV, ...opt.env }, store, cache, later: p => jobs.push(p), host: sun.url, gap: 0, slow: 0, now: () => clock.now, log: m => logs.push(m), ...o });
  const site = make(), ask = (s, p, o = {}) => s.handle(new Request(URL0 + p, o));
  const post = (p, b, head = {}, s = site) => ask(s, p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: URL0, ...head }, body: JSON.stringify(b) });
  const get = (p, c, s = site) => ask(s, p, { headers: c ? { Cookie: c } : {} });
  const link = (b, s) => post('/api/pass', b, { Authorization: 'Bearer ' + ENV.PAIR_KEY, Origin: '' }, s);
  const login = async s => (await post('/api/login', { password: ENV.FAMILY_PASSWORD }, {}, s)).headers.get('set-cookie').split(';')[0];
  const set = (more = {}) => link({ set: { token: 'acc1', refresh: 'ref1', expires: clock.now + 40 * 36e5, plant: PLANT, ...more } });
  const done = async () => { while (jobs.length) await jobs.shift(); };
  return { sun, clock, store, cache, logs, site, make, post, get, link, login, set, done, count: n => sun.seen.filter(x => x.name === n).length };
}

test('nothing is shown, and Sungrow is not asked, without the family password', async t => {
  const r = await rig(t); await r.set();
  for (const c of [null, '__Host-solarcerv=x', `__Host-solarcerv=${NOW / 1000 + 9999}.${'A'.repeat(43)}`, 'solarcerv=1']) for (const p of ['/api/status', '/api/data', '/api/data?after=x', '/api/site', '/api/status/']) {
    const a = await r.get(p, c), text = await a.text(); assert.equal(a.status, 401, p);
    for (const x of ['Test House', '2026-12-22', '1000', 'acc1']) assert.ok(!text.includes(x)); assert.match(a.headers.get('cache-control'), /no-store/);
  }
  assert.equal(r.sun.seen.length, 0);
});
test('it stays locked when a secret is missing or the password is too short', async t => {
  for (const env of [{ FAMILY_PASSWORD: '' }, { FAMILY_PASSWORD: 'short' }, { SESSION_SECRET: undefined }]) {
    const r = await rig(t, { env });
    for (const a of [await r.post('/api/login', { password: env.FAMILY_PASSWORD || '' }), await r.get('/api/data')]) { assert.equal(a.status, 401); assert.equal((await a.json()).ready, false); assert.equal(a.headers.get('set-cookie'), null); }
    await assert.rejects(r.site.keep());
  }
});
test('signing in shows live figures, past days and the house settings, and no secrets', async t => {
  const r = await rig(t); await r.set();
  const a = await r.post('/api/login', { password: ' mango river 42 ' }); assert.equal(a.status, 200);
  assert.match(a.headers.get('set-cookie'), /^__Host-solarcerv=\d+\.[\w-]{43}; Path=\/; Max-Age=7776000; HttpOnly; Secure; SameSite=Strict$/);
  const c = await r.login(); let st = await (await r.get('/api/status', c)).json();
  assert.equal(st.live.soc, 90); assert.equal(st.live.kw.pv, 4); assert.deepEqual(st.home, HOME); assert.equal(st.plant, 'Test House');
  await r.done(); st = await (await r.get('/api/status', c)).json(); assert.equal(st.state, 'on'); assert.equal(st.error, null);
  const d = await (await r.get('/api/data', c)).json();
  assert.equal(d.curves['2026-12-27'].min.length, 288); assert.equal(d.curves['2026-12-28'].min.length, 121); assert.equal(d.day['2026-12-27'].load, 43.3);
  for (const x of ['acc1', 'ref1', '"sec"', 'mango', 'sssss', 'ppppp', 'private']) assert.ok(!JSON.stringify([st, d]).includes(x), x);
  // at most one live request every 5 minutes, however often the page asks
  for (let i = 0; i < 5; i++) await r.get('/api/status', c); assert.equal(r.count('getDeviceRealTimeData'), 1);
  r.clock.now += 3e5; r.sun.s.nowMin = 605; await r.get('/api/status', c); await r.done(); assert.equal(r.count('getDeviceRealTimeData'), 2);
  // only what changed is sent again
  const n = await (await r.get('/api/data?after=' + d.version, c)).json(); assert.equal(n.partial, true); assert.deepEqual(Object.keys(n.curves), ['2026-12-28']);
  assert.equal((await (await r.get('/api/data?after=other-5', c)).json()).partial, undefined);
});
test('wrong passwords are slowed down and then blocked, also on another copy', async t => {
  const r = await rig(t), two = r.make(), bad = (ip, s) => r.post('/api/login', { password: 'nope' }, { 'x-real-ip': ip }, s);
  for (let i = 0; i < 8; i++) { const a = await bad('1.1.1.1', i % 2 ? two : r.site); assert.equal(a.status, 403); assert.equal(a.headers.get('set-cookie'), null); }
  assert.equal((await bad('1.1.1.1')).status, 429); assert.equal((await r.post('/api/login', { password: ENV.FAMILY_PASSWORD }, { 'x-real-ip': '1.1.1.1' }, two)).status, 429);
  assert.equal((await r.post('/api/login', { password: ENV.FAMILY_PASSWORD }, { 'x-real-ip': '2.2.2.2' })).status, 200);
  r.clock.now += 16 * 6e4; assert.equal((await r.post('/api/login', { password: ENV.FAMILY_PASSWORD }, { 'x-real-ip': '1.1.1.1' })).status, 200);
});
test('other websites cannot sign in or out', async t => {
  const r = await rig(t);
  for (const h of [{ Origin: 'https://evil.example' }, { Origin: 'null' }, { Origin: '' }]) assert.equal((await r.post('/api/login', { password: ENV.FAMILY_PASSWORD }, h)).status, 403);
  assert.equal((await r.post('/api/login', { password: ENV.FAMILY_PASSWORD }, { 'Content-Type': 'text/plain' })).status, 400);
  for (const b of [{}, null, { password: ['mango river 42'] }, { password: 5 }]) assert.ok((await r.post('/api/login', b)).status >= 400);
});
test('a sign-in ends after 90 days, on sign-out, and when the password changes', async t => {
  const r = await rig(t); await r.set(); const c = await r.login();
  const other = r.make({ env: { ...ENV, FAMILY_PASSWORD: 'another one 99' } }); assert.equal((await r.get('/api/data', c, other)).status, 401);
  assert.match((await r.post('/api/logout', {})).headers.get('set-cookie'), /Max-Age=0/);
  r.clock.now += 40 * 864e5; assert.match((await r.get('/api/status', c)).headers.get('set-cookie'), /Max-Age=7776000/); // still used: stays signed in
  r.clock.now += 51 * 864e5; assert.equal((await r.get('/api/data', c)).status, 401); await r.done();
});
test('the pass is encrypted in storage and only the home computer can set or ask for it', async t => {
  const r = await rig(t); assert.equal((await r.set()).status, 200);
  const raw = r.store.files.pass.body.toString('latin1'); for (const x of ['acc1', 'ref1', 'Test House']) assert.ok(!raw.includes(x));
  assert.deepEqual(await (await r.link({})).json(), { token: 'acc1', expires: NOW + 40 * 36e5 }); // never the renewal code
  assert.equal((await r.post('/api/pass', {}, { Authorization: 'Bearer wrong' })).status, 403); assert.equal((await r.post('/api/pass', {})).status, 403);
  assert.equal((await r.get('/api/pass', await r.login())).status, 405);
  assert.equal((await r.link({ set: { token: 'x' } })).status, 400); assert.equal((await r.set({ plant: { ...PLANT, id: '78' } })).status, 409);
});
test('the pass is renewed once, even when two copies need it at the same moment', async t => {
  const r = await rig(t); await r.set({ expires: NOW + 60000 }); const two = r.make();
  const [a, b] = await Promise.all([r.link({}).then(x => x.json()), r.link({}, two).then(x => x.json())]);
  assert.equal(r.count('refreshToken'), 1); assert.equal(a.token, 'acc2'); assert.equal(b.token, 'acc2');
  assert.equal((await (await r.link({ bad: 'acc1' })).json()).token, 'acc2'); assert.equal(r.count('refreshToken'), 1); // an old pass was refused: nothing to renew
  assert.equal((await (await r.link({ bad: 'acc2' })).json()).token, 'acc3');
});
test('the scheduled run renews in time and saves; a new copy then starts from what was saved', async t => {
  const r = await rig(t); await r.set(); await r.site.keep(); assert.equal(r.count('refreshToken'), 0);
  r.clock.now += 12 * 36e5; r.sun.s.nowMin = 1320; await r.site.keep(); assert.equal(r.count('refreshToken'), 1);
  const asked = r.count('getDevicePointMinuteDataList'), fresh = r.make(), c = await r.login(fresh);
  await r.get('/api/status', c, fresh); await r.done();
  const d = await (await r.get('/api/data', c, fresh)).json(); assert.equal(d.curves['2026-12-27'].min.length, 288); assert.equal(r.count('getDevicePointMinuteDataList'), asked); // past days are not fetched again
});
test('looking all day writes to storage about once an hour', async t => {
  const r = await rig(t); await r.set(); const c = await r.login(); await r.get('/api/status', c); await r.done(); const start = r.store.puts;
  for (let i = 1; i <= 24; i++) { r.clock.now += 3e5; r.sun.s.nowMin = 600 + i * 5; await r.get('/api/status', c); await r.done(); }
  assert.ok(r.store.puts - start <= 4, `${r.store.puts - start} writes in 2 hours`);
});
test('two copies that save keep each other’s readings', async t => {
  const r = await rig(t); await r.set(); const two = r.make({ cache: shared() });
  await Promise.all([r.site.keep(), two.keep()]);
  const s = JSON.parse(require('node:zlib').gunzipSync(r.store.files.state.body)); assert.equal(Object.keys(s.curves['2026-12-27']).length, 288); assert.ok(s.sync.done['2026-12-26'] && s.sync.done['2026-12-27']);
});
test('expired access says so, keeps the figures, and stops asking Sungrow', async t => {
  const r = await rig(t); await r.set(); const c = await r.login(); await r.get('/api/status', c); await r.done();
  r.sun.s.revoked = true; r.clock.now += 3e5; await r.get('/api/status', c); await r.done();
  const st = await (await r.get('/api/status', c)).json(); assert.equal(st.state, 'login'); assert.match(st.error, /expired/);
  assert.ok(Object.keys((await (await r.get('/api/data', c)).json()).day).length);
  const n = r.sun.seen.length; r.clock.now += 3e5; await r.get('/api/status', c); await r.done(); assert.equal(r.sun.seen.length, n);
  const no = await r.link({}); assert.equal(no.status, 503); assert.equal((await no.json()).gone, true);
  r.sun.s.revoked = false; await r.set(); await r.get('/api/status', c); await r.done(); assert.equal((await (await r.get('/api/status', c)).json()).state, 'on');
});
test('the home computer hands its pass over once, then borrows it and never renews by itself', async t => {
  const r = await rig(t), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solarcerv-')), real = global.fetch; let down = false;
  t.after(() => { global.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); });
  global.fetch = (u, o) => (String(u).startsWith(URL0) ? (down ? Promise.reject(new TypeError('no')) : r.site.handle(new Request(u, { ...o, signal: undefined, redirect: undefined }))) : real(u, o));
  const put = (n, v) => fs.writeFileSync(path.join(dir, n), JSON.stringify(v)), read = n => JSON.parse(fs.readFileSync(path.join(dir, n)));
  put('settings.json', { mode: 'oauth', appkey: 'key', secret: 'sec', token: 'acc1', refresh: 'ref1', expires: NOW + 40 * 36e5, plant: PLANT }); put('online.json', { url: URL0, key: ENV.PAIR_KEY }); put('home.json', HOME);
  const make = () => createHelper({ dir, host: r.sun.url, gap: 0, now: () => r.clock.now });
  down = true; const h = make(); await new Promise(x => h.server.listen(0, '127.0.0.1', x)); t.after(() => h.stop()); await h.run(); assert.equal(h.status().state, 'on'); assert.ok(!read('online.json').sent); // not reachable: carries on alone
  down = false; await h.run(); assert.equal(read('online.json').sent, true); assert.deepEqual(h.status().home, HOME); assert.equal(r.count('refreshToken'), 0);
  r.clock.now += 39.5 * 36e5; await h.run(); assert.equal(h.status().state, 'on'); assert.equal(r.count('refreshToken'), 1);
  assert.equal(read('settings.json').token, 'acc2'); assert.equal(read('settings.json').refresh, 'ref1'); // the renewal happened online
  r.sun.s.revoked = true; await h.run(); assert.equal(h.status().state, 'login'); assert.match(h.status().error, /Reconnect/);
});
test('the site folder holds only the page, and the page holds nothing about this house', t => {
  const out = fs.mkdtempSync(path.join(os.tmpdir(), 'solarcerv-')); t.after(() => fs.rmSync(out, { recursive: true, force: true }));
  require('../online/build').build(path.join(__dirname, '..'), out);
  assert.deepEqual(fs.readdirSync(out).sort(), ['css', 'icons', 'index.html', 'js', 'manifest.webmanifest', 'sw.js', 'vendor']);
  const v = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'vercel.json'), 'utf8')); assert.equal(v.outputDirectory, 'public');
  const listed = JSON.parse(fs.readFileSync(path.join(out, 'sw.js'), 'utf8').match(/FILES = (\[.*?\])/s)[1].replace(/'/g, '"')); for (const f of listed) if (f !== '/') assert.ok(fs.existsSync(path.join(out, f)), f);
  assert.match(fs.readFileSync(path.join(out, 'js/app.js'), 'utf8'), /capacity: null, cost: null, bill: null/);
});
