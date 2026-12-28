/* The online version: shows live figures only to someone who knows the family password, and looks after the access to
   Sungrow so it keeps working when the home computer is off. Everything secret comes from environment variables.
     store: private file storage, {get(name) -> {body, tag} | null, put(name, body, tag) -> tag}. put fails with
            .conflict when the file is no longer the one with that tag.
     cache: short memory shared between running copies, {get(key), set(key, value, seconds)}. It may forget.
     later: keeps work going after the answer was sent.
     ai: sends one request to the AI model and returns its message. Sol's own rules are in sol.js.
     post: sends one notification to the delivery service of a phone's browser, like fetch.
     weather: asks the weather service, like fetch. */
'use strict';
const crypto = require('node:crypto'), zlib = require('node:zlib');
const { Client, ApiError } = require('../helper/isolarcloud');
const { Collector, LIVE_MS, dayOf } = require('../helper/collector');
const { Sol, SolError, modelOf } = require('./sol');
const { readDevice, keysFrom, send: deliver } = require('./push'), { KINDS, due } = require('./notify');
const { readingTime } = require('../js/flow'), { editBook, rateOf } = require('../js/bills');

const COOKIE = '__Host-solarcerv', STAY = 90 * 86400, HOUR = 36e5;
const TRIES = 8, TRY_WINDOW = 15 * 60; // wrong passwords per address, per 15 minutes
const RUN_MS = 200000, SAVE_MS = HOUR, WAIT_MS = 7000;
const NEEDED = ['SUNGROW_APPKEY', 'SUNGROW_SECRET', 'SESSION_SECRET', 'FAMILY_PASSWORD'];
const ASKS = 150; // questions to the AI a day, for the whole family
const DEVICES = 20; // phones and computers that get notifications
const SKY_MS = 3 * HOUR; // how often the weather service is asked, at most
const HOME = ['since', 'cost', 'bill', 'capacity', 'rate'];
const sleep = ms => new Promise(r => setTimeout(r, ms));

function createSite({ env, store, cache, later, ai, post, weather = fetch, host, gap, now = Date.now, wait = WAIT_MS, slow = 600, log = () => {} }) {
  const ready = NEEDED.every(k => env[k]) && env.FAMILY_PASSWORD.length >= 10 && env.SESSION_SECRET.length >= 32;
  const derive = use => crypto.createHmac('sha256', env.SESSION_SECRET).update(use).digest();
  const same = (a, b) => { const h = x => crypto.createHash('sha256').update(String(x)).digest(); return crypto.timingSafeEqual(h(a), h(b)); };

  /* ---------- who is asking ---------- */
  const sign = until => crypto.createHmac('sha256', derive('session|' + env.FAMILY_PASSWORD)).update('v1|' + until).digest('base64url'); // a new password signs everyone out
  const cookie = (value, age) => `${COOKIE}=${value}; Path=/; Max-Age=${age}; HttpOnly; Secure; SameSite=Strict`;
  const pass = () => { const until = Math.floor(now() / 1000) + STAY; return cookie(`${until}.${sign(until)}`, STAY); };
  /* When the sign-in runs out (in seconds), or 0. */
  function signedIn(req) {
    const m = (req.headers.get('cookie') || '').match(/(?:^|;\s*)__Host-solarcerv=(\d{1,12})\.([\w-]{43})(?:;|$)/);
    return m && same(m[2], sign(m[1])) && Number(m[1]) > now() / 1000 ? Number(m[1]) : 0;
  }
  const mine = new Map(); // also counted here, in case the shared memory forgets
  const who = req => 'tries:' + crypto.createHash('sha256').update(req.headers.get('x-real-ip') || 'unknown').digest('hex').slice(0, 24);
  async function tries(req) {
    const k = who(req), a = mine.get(k), b = await cache.get(k).catch(() => null);
    return Math.max(...[a, b].map(x => (x && x.until > now() ? x.n : 0)));
  }
  async function wrong(req) {
    const k = who(req), v = { n: (await tries(req)) + 1, until: now() + TRY_WINDOW * 1000 };
    if (mine.size > 5000) mine.clear();
    mine.set(k, v); await cache.set(k, v, TRY_WINDOW).catch(() => {});
    await sleep(slow);
  }

  /* ---------- the access pass, encrypted in storage ---------- */
  const seal = v => { const iv = crypto.randomBytes(12), c = crypto.createCipheriv('aes-256-gcm', derive('pass'), iv), b = Buffer.concat([c.update(JSON.stringify(v)), c.final()]); return Buffer.concat([iv, c.getAuthTag(), b]); };
  const unseal = b => { const d = crypto.createDecipheriv('aes-256-gcm', derive('pass'), b.subarray(0, 12)); d.setAuthTag(b.subarray(12, 28)); return JSON.parse(Buffer.concat([d.update(b.subarray(28)), d.final()])); };
  const none = () => new ApiError('The access to Sungrow has not been handed over yet.', 'OAUTH', true);
  let held = null; // {token, refresh, expires, plant, gone, lock} as last read
  async function readPass() { const f = await store.get('pass'); held = f && Object.assign(unseal(f.body), { tag: f.tag }); await remember('pass', f && f.body); return held; }
  async function writePass(p, tag) { const { tag: _, ...v } = p, body = seal(v); held = { ...v, tag: await store.put('pass', body, tag) }; await remember('pass', body); return held; }
  /* Reading storage is limited each month, so an encrypted copy also waits in the shared memory. Only for reading: whoever
     wants to change a file reads the real one first. */
  const remember = (name, body) => cache.set('kept:' + name, body ? b64(body) : 'none', 6 * 3600).catch(() => {});
  const b64 = b => Buffer.from(b).toString('base64');
  async function recall(name) {
    const s = await cache.get('kept:' + name).catch(() => null);
    try { return !s ? undefined : s === 'none' ? null : unseal(Buffer.from(s, 'base64')); } catch (e) { return undefined; }
  }
  /* A working pass. Each renewal replaces the old pass, so only one copy of this program may renew at a time.
     bad: a pass that Sungrow refused. least: how long it must still work. */
  async function freshPass({ bad, least = HOUR } = {}) {
    const fine = p => p && !p.gone && p.token !== bad && p.expires - now() > least;
    if (fine(held)) return held;
    const copy = bad ? null : await recall('pass');
    if (fine(copy)) return (held = copy);
    for (let i = 0; i < 12; i++) {
      const p = await readPass();
      if (!p) throw none();
      if (p.gone) throw new ApiError(p.gone, 'OAUTH', true);
      if (fine(p)) return p;
      if (p.lock > now()) { await sleep(gap === 0 ? 20 : 2500); continue; } // another copy is renewing it now
      let got;
      try { got = await writePass({ ...p, lock: now() + 60000 }, p.tag); } catch (e) { if (e.conflict) continue; throw e; }
      const creds = { mode: 'oauth', appkey: env.SUNGROW_APPKEY, secret: env.SUNGROW_SECRET, token: got.token, refresh: got.refresh, expires: got.expires };
      try { await new Client({ creds, host, gap, now }).renew(); } catch (e) {
        await writePass({ ...got, lock: 0, ...(e.fatal ? { gone: e.message } : {}) }, got.tag);
        throw e;
      }
      const next = { token: creds.token, refresh: creds.refresh, expires: creds.expires, plant: got.plant };
      for (let t = 0; ; t++) try { return await writePass(next); } catch (e) { if (t === 4) throw e; await sleep(500 * t); } // the old one is used up, so do not lose this
    }
    throw new ApiError('Sungrow could not renew the access pass. It will try again shortly.', 'OAUTH');
  }

  /* ---------- small shared files, encrypted ---------- */
  async function read(name) {
    const v = await recall(name);
    if (v !== undefined) return v;
    const f = await store.get(name); await remember(name, f && f.body);
    return f && unseal(f.body);
  }
  /* edit(value) returns the new value, or null to leave it. It runs again when another copy changed the file meanwhile. */
  async function change(name, edit) {
    for (let i = 0; i < 6; i++) {
      const f = await store.get(name), v = edit(f ? unseal(f.body) : null);
      if (!v) return;
      const body = seal(v);
      try { await store.put(name, body, f ? f.tag : undefined); await remember(name, body); return; } catch (e) { if (!e.conflict) throw e; }
    }
    throw new Error(`Could not save ${name}.`);
  }

  /* ---------- the weather ---------- */
  /* Sunlight for each hour from Open-Meteo, free and without a key. PLACE is "latitude,longitude" with one decimal at most,
     which is about 11 km, so the house itself is never told. Without it there is simply no forecast. */
  let skyTried = 0;
  async function sky() {
    if (!/^-?\d{1,2}(\.\d)?,-?\d{1,3}(\.\d)?$/.test(env.PLACE || '')) return null;
    const kept = await cache.get('sky').catch(() => null);
    if ((!kept || now() - kept.at >= SKY_MS) && now() - skyTried >= 6e5) { skyTried = now(); const p = askSky().catch(e => { log('Weather: ' + e.message); return null; }); later(p); if (!kept) return Promise.race([p, sleep(wait / 2)]).then(v => v || null); }
    return kept || null;
  }
  async function askSky() {
    const [lat, lon] = env.PLACE.split(','), r = await weather(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}&hourly=shortwave_radiation&timezone=Asia%2FManila&past_days=14&forecast_days=3`, { signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error(`answer ${r.status}`);
    const j = (await r.json()).hourly, v = j.shortwave_radiation, days = {};
    j.time.forEach((t, i) => { if (Number.isFinite(v[i + 1])) (days[t.slice(0, 10)] = days[t.slice(0, 10)] || Array(24).fill(0))[+t.slice(11, 13)] = Math.round(v[i + 1]); }); // each value is the average of the hour before its time
    if (Object.keys(days).length < 3) throw new Error('an unexpected answer');
    const out = { at: now(), days };
    await cache.set('sky', out, 86400).catch(() => {});
    return out;
  }

  /* ---------- what the family fills in together: real bills and the budget ---------- */
  const book = async () => ({ bills: [], budget: null, ...await read('book') });
  async function house(b) {
    if (['bill', 'remove', 'budget'].some(k => k in b)) {
      let error;
      await change('book', v => { const r = editBook(v, b, dayOf(now()), crypto.randomBytes(6).toString('hex')); error = r.error; return r.book || null; });
      if (error) return send(400, { error });
    }
    return send(200, { book: await book(), sky: await sky() });
  }

  /* ---------- the figures ---------- */
  const st = { state: 'starting', error: null, updated: null, progress: null };
  let dirty = false, final = false, savedAt = 0, tag, loading = null, running = null;
  const box = Collector({ now, progress: t => { st.progress = t; }, save: (what, done) => { dirty = true; final = final || done; } });
  const unpack = f => JSON.parse(zlib.gunzipSync(f.body));
  const load = () => (loading = loading || (async () => {
    const f = await store.get('state');
    if (f) { box.load(unpack(f)); tag = f.tag; }
    savedAt = now();
  })().catch(e => { loading = null; throw e; }));
  /* Writing is limited each month, so today's readings wait up to an hour. What was not saved yet can be fetched again. */
  async function save() {
    if (!dirty || (!final && now() - savedAt < SAVE_MS)) return;
    for (let i = 0; i < 4; i++) try {
      tag = await store.put('state', zlib.gzipSync(JSON.stringify({ days: box.days, curves: box.curves, sync: box.sync })), tag);
      dirty = final = false; savedAt = now(); return;
    } catch (e) {
      if (!e.conflict) throw e;
      const f = await store.get('state'); // another copy saved first: keep what either of them knows
      if (!f) { tag = undefined; continue; }
      const o = unpack(f); tag = f.tag;
      for (const d of Object.keys(o.days)) if (!box.days[d]) { box.days[d] = o.days[d]; box.touch(d); }
      for (const d of Object.keys(o.curves)) { const a = box.curves[d] || {}, extra = Object.keys(o.curves[d]).some(m => !a[m]); if (extra) { box.curves[d] = { ...o.curves[d], ...a }; box.touch(d); } }
      Object.assign(box.sync.done, o.sync.done); box.sync.history = box.sync.history || o.sync.history; if (o.sync.official > box.sync.official) box.sync.official = o.sync.official;
    }
  }
  async function cycle(first, least) {
    const until = now() + RUN_MS;
    try {
      const p = await freshPass({ least }), creds = { mode: 'oauth', appkey: env.SUNGROW_APPKEY, secret: env.SUNGROW_SECRET, token: p.token, expires: p.expires };
      const client = new Client({ creds, host, gap, now });
      client.borrow = bad => freshPass({ bad });
      const seen = await cache.get('live').catch(() => null); // another copy may have asked a moment ago
      if (seen && now() - seen.at < LIVE_MS && seen.live) { if (seen.at > box.liveAt) { box.setLive(seen.live); box.liveAt = seen.at; dirty = true; } } else {
        await box.pullLive(client, p.plant);
        if (box.live) await cache.set('live', { at: box.liveAt, live: box.live }, LIVE_MS / 1000).catch(() => {});
      }
      if (box.live) st.updated = now();
      st.state = 'on'; st.error = null; first();
      const today = dayOf(now());
      await box.pullToday(client, p.plant);
      await box.pullDays(client, p.plant, today);
      await box.pullDetail(client, p.plant, today, until);
    } catch (e) { st.state = e.fatal ? 'login' : 'retry'; st.error = e instanceof ApiError ? e.message : 'Something went wrong online.'; log(e.message); }
    st.progress = null; box.touch(); first();
    await save().catch(e => log('Not saved: ' + e.message));
  }
  let ranAt = 0;
  function run(least) {
    if (running) return running;
    ranAt = now();
    let first; const live = new Promise(r => { first = r; }), all = cycle(first, least).finally(() => { running = null; });
    return (running = { live, all });
  }
  /* Sungrow is asked only while somebody signed in is looking, and at most every 5 minutes. */
  async function look() {
    await load();
    if (now() - ranAt < LIVE_MS && ranAt) return running && !box.live ? Promise.race([running.live, sleep(wait)]) : null;
    const r = run(); later(r.all);
    await Promise.race([r.live, sleep(wait)]);
  }
  /* ---------- phone notifications ---------- */
  const keys = ready ? keysFrom(derive('push')) : null;
  const mark = () => crypto.createHmac('sha256', derive('session|' + env.FAMILY_PASSWORD)).update('push').digest('base64url').slice(0, 22); // a new password also stops the notifications of devices that do not have it
  async function tell(device, msg, from) {
    const { kind, id, ...text } = msg;
    const r = await deliver({ keys, device, from, now: now(), post, pause: slow, msg: { ...text, tag: kind === 'back' ? 'old' : kind } });
    if (r !== 'ok') log(`Notification ${kind}: ${r}`);
    return r;
  }
  /* Tells each device what is new to it. It is noted as told first, so a failure can never repeat a message all day. */
  async function notify(o) {
    const p = await read('push'), at = now(), mine = mark();
    const list = d => (d.mark === mine ? due(d, { ...o, now: at, since: home().since }) : []);
    if (!p || !p.devices.some(d => list(d).length)) return 0;
    let jobs = [];
    await change('push', v => {
      jobs = [];
      if (!v) return null;
      for (const d of v.devices) for (const m of list(d)) { d.sent = { ...d.sent, [m.kind]: m.id }; jobs.push([d, m]); }
      return jobs.length ? v : null;
    });
    const gone = new Set();
    await Promise.all(jobs.map(async ([d, m]) => { if (await tell(d, m, p.from) === 'gone') gone.add(d.endpoint); }));
    if (gone.size) await change('push', v => v && { ...v, devices: v.devices.filter(d => !gone.has(d.endpoint)) });
    return jobs.length;
  }
  /* Every 15 minutes, day and night: one reading, and only when some device wants to be told. */
  async function watch() {
    if (!ready) throw new Error('Not set up.');
    const p = await read('push'), mine = mark();
    if (!p || !p.devices.some(d => d.mark === mine && d.wants.length)) return 'nobody asked';
    let live = null, gone = null;
    try {
      const seen = await cache.get('live').catch(() => null);
      if (seen && seen.live && now() - seen.at < LIVE_MS) live = seen.live; else {
        const pass = await freshPass(), client = new Client({ creds: { mode: 'oauth', appkey: env.SUNGROW_APPKEY, secret: env.SUNGROW_SECRET, token: pass.token, expires: pass.expires }, host, gap, now });
        client.borrow = bad => freshPass({ bad });
        live = await client.live(pass.plant);
        if (live) await cache.set('live', { at: now(), live }, LIVE_MS / 1000).catch(() => {});
      }
    } catch (e) { log(e.message); if (!e.fatal) return 'no answer'; gone = e.message; } // no answer from Sungrow says nothing about the house
    return `${await notify({ gone, live: live && { ...live, at: readingTime(live.day, live.min) } })} sent`;
  }
  /* What a signed-in device asks for. Every request names the device by the address its browser was given. */
  async function devices(b, from) {
    if (typeof b.off === 'string') { await change('push', v => v && { ...v, devices: v.devices.filter(d => d.endpoint !== b.off) }); return send(200, { ok: true }); }
    const dev = readDevice(b.device);
    if (!dev) return send(400, { error: 'This browser’s notifications are not supported.' });
    if (b.test) {
      const p = await read('push');
      if (!p || !p.devices.some(d => d.endpoint === dev.endpoint)) return send(404, { error: 'Notifications are not on for this device. Turn them off and on again.' });
      const r = await tell(dev, { kind: 'test', title: 'SolarCerv notifications work', body: 'This is how alerts will look on this device.', url: '/#home', hours: 1 }, from);
      return r === 'ok' ? send(200, { ok: true }) : send(502, { error: r === 'gone' ? 'This device no longer accepts them. Turn notifications off and on again.' : 'It could not be delivered. Try again in a minute.' });
    }
    const wants = KINDS.filter(k => Array.isArray(b.wants) && b.wants.includes(k)), low = typeof b.low === 'number' && b.low >= 1 && b.low <= 99 ? b.low : 20;
    let full = false;
    await change('push', v => {
      const all = (v ? v.devices : []).filter(d => d.mark === mark()), old = all.find(d => d.endpoint === dev.endpoint), rest = all.filter(d => d !== old);
      full = rest.length >= DEVICES;
      return full ? null : { from, devices: [...rest, { ...dev, wants, low, mark: mark(), sent: old ? old.sent : {} }] };
    });
    return full ? send(409, { error: `Notifications are already on for ${DEVICES} devices.` }) : send(200, { ok: true });
  }

  const home = () => { try { const j = JSON.parse(env.HOME_SETTINGS || '{}'), out = {}; for (const k of HOME) if (j[k] != null) out[k] = j[k]; return out; } catch (e) { return {}; } };
  const status = () => ({ version: box.version(), ...st, online: true, connected: true, plant: held && held.plant ? held.plant.name : null, live: box.live, home: home(), pushKey: keys.pub });
  const known = () => book().catch(e => { log('Bills: ' + e.message); return null; }); // the live figures still show without it
  const whole = async () => ({ ...status(), book: await known(), sky: await sky() });

  /* ---------- answers ---------- */
  function send(code, body, headers, req) {
    let b = JSON.stringify(body); const h = { 'Content-Type': 'application/json', 'Cache-Control': 'private, no-store', Vary: 'Cookie', 'X-Content-Type-Options': 'nosniff', ...headers };
    if (b.length > 2000 && req && /\bgzip\b/.test(req.headers.get('accept-encoding') || '')) { b = zlib.gzipSync(b); h['Content-Encoding'] = 'gzip'; }
    return new Response(b, { status: code, headers: h });
  }
  async function readBody(req) {
    if (!/^application\/json/.test(req.headers.get('content-type') || '') || Number(req.headers.get('content-length')) > 30000) return null;
    const raw = await req.text();
    try { const j = raw.length <= 30000 ? JSON.parse(raw) : null; return j && typeof j === 'object' ? j : null; } catch (e) { return null; }
  }
  const paired = req => !!env.PAIR_KEY && env.PAIR_KEY.length >= 32 && same((req.headers.get('authorization') || '').replace(/^Bearer /, ''), env.PAIR_KEY);

  /* ---------- Sol, the chat ---------- */
  const sol = Sol({ ai, model: env.SOL_MODEL, log });
  let asks = { day: '', n: 0 };
  async function ask(b) {
    const day = dayOf(now()), seen = await cache.get('asks').catch(() => null);
    if (asks.day !== day) asks = { day, n: 0 };
    if (seen && seen.day === day) asks.n = Math.max(asks.n, seen.n);
    if (asks.n >= ASKS) return send(429, { error: `Sol has answered ${ASKS} questions today. Ask again tomorrow, or use the buttons.` });
    asks.n++; await cache.set('asks', asks, 86400).catch(() => {});
    await look();
    try { return send(200, { answer: await sol({ ...b, home: home(), book: await known(), sky: await sky(), data: box.data(), live: box.live, now: now() }) }); } catch (e) {
      if (!(e instanceof SolError)) throw e;
      return send(e.status, { error: e.message });
    }
  }
  const tooMany = () => send(429, { error: 'Too many wrong tries. Wait 15 minutes, then try again.' });

  async function handle(req) {
    try {
      const url = new URL(req.url), path = url.pathname, post = req.method === 'POST';
      if (!post && req.method !== 'GET') return send(405, { error: 'Not allowed.' });
      if (!ready) return send(401, { locked: true, ready: false, error: 'Live figures are switched off, because no family password has been set.' });
      if (path === '/api/pass') return post ? await handPass(req) : send(405, { error: 'Not allowed.' });
      if (['/api/ask', '/api/home'].includes(path) && post && req.headers.get('authorization')) { // from the home computer, which has no sign-in here
        if (await tries(req) >= TRIES) return tooMany();
        if (!paired(req)) { await wrong(req); return send(403, { error: 'This computer is not linked to the online version.' }); }
        const b = await readBody(req);
        return !b ? send(400, { error: 'Not allowed.' }) : path === '/api/ask' ? await ask(b) : await house(b);
      }
      if (post) { // other websites must not be able to press our buttons
        if (req.headers.get('origin') !== url.origin) return send(403, { error: 'Not allowed.' });
        const b = await readBody(req);
        if (!b) return send(400, { error: 'Not allowed.' });
        if (path === '/api/logout') return send(200, { ok: true }, { 'Set-Cookie': cookie('', 0) });
        const doors = { '/api/ask': ask, '/api/push': x => devices(x, url.origin), '/api/home': house };
        if (Object.hasOwn(doors, path)) return signedIn(req) ? await doors[path](b) : send(401, { locked: true, ready: true, error: 'Sign in with the family password.' });
        if (path !== '/api/login') return send(404, { error: 'Not found.' });
        if (await tries(req) >= TRIES) return tooMany();
        if (typeof b.password !== 'string' || !same(b.password.trim(), env.FAMILY_PASSWORD)) { await wrong(req); return send(403, { error: 'That is not the family password.' }); }
        return send(200, { ok: true }, { 'Set-Cookie': pass() });
      }
      const until = signedIn(req);
      if (!until) return send(401, { locked: true, ready: true, error: 'Sign in with the family password.' });
      if (path === '/api/status') { await look(); return send(200, await whole(), until - now() / 1000 < STAY * 2 / 3 ? { 'Set-Cookie': pass() } : {}, req); }
      if (path === '/api/data') { await load(); return send(200, box.data(url.searchParams.get('after')), {}, req); }
      return send(404, { error: 'Not found.' });
    } catch (e) { log(e.message); return send(500, { error: 'Something went wrong online. Try again in a minute.' }); }
  }

  /* For the helper on the home computer only: it hands the pass over once, and later asks for the current one. */
  async function handPass(req) {
    if (await tries(req) >= TRIES) return tooMany();
    if (!paired(req)) { await wrong(req); return send(403, { error: 'This computer is not linked to the online version.' }); }
    const b = await readBody(req);
    if (!b) return send(400, { error: 'Not allowed.' });
    if (b.set) {
      const { token, refresh, expires, plant } = b.set;
      if (![token, refresh].every(x => typeof x === 'string' && x) || !Number.isFinite(expires) || !plant || typeof plant.id !== 'string' || !Array.isArray(plant.keys)) return send(400, { error: 'That is not a complete access pass.' });
      const old = await readPass();
      if (old && old.plant.id !== plant.id) return send(409, { error: 'The online version belongs to another plant.' });
      await writePass({ token, refresh, expires, plant }); st.state = 'starting'; st.error = null; ranAt = 0;
      return send(200, { ok: true });
    }
    try { const p = await freshPass({ bad: typeof b.bad === 'string' ? b.bad : undefined }); return send(200, { token: p.token, expires: p.expires }); } catch (e) { return send(503, { error: e.message, gone: !!e.fatal }); }
  }

  /* Runs a few times a day, also when nobody is looking: renews the pass well before its two days are over, and saves the readings so far. */
  async function keep() {
    if (!ready) throw new Error('Not set up.');
    await load(); final = true;
    await run(30 * HOUR).all;
    const l = st.state === 'on' && box.live, h = home(), k = await book().catch(() => ({ bills: [], budget: null })), rate = h.rate || 13.48;
    await notify({ gone: st.state === 'login' ? st.error : null, live: l && { ...l, at: readingTime(l.day, l.min) }, ...(l ? { model: modelOf(box.data()), rate, rateOf: rateOf(rate, k.bills), budget: k.budget, capacity: h.capacity, sky: await sky() } : {}) }).catch(e => log('Not notified: ' + e.message));
    if (st.state !== 'on') throw new Error(st.error);
  }
  return { handle, keep, watch, status };
}
module.exports = { createSite };
