/* SolarCerv helper: serves the web app on this computer and keeps it filled from iSolarCloud.
   Run "Start SolarCerv.cmd", or: node helper/server.js */
'use strict';
const http = require('node:http'), fs = require('node:fs'), path = require('node:path'), os = require('node:os'), crypto = require('node:crypto');
const { Client } = require('./isolarcloud');
const { Collector, LIVE_MS, dayOf } = require('./collector');
const { balance, clock } = require('../js/flow');
const { editBook } = require('../js/bills');

const ROOT = path.join(__dirname, '..');
const TYPES = { '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml' };
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'"; // the same as in vercel.json

function createHelper(opt = {}) {
  const dir = opt.dir || path.join(process.env.LOCALAPPDATA || os.homedir(), 'SolarCerv');
  const now = opt.now || Date.now, log = opt.log || (() => {});
  const file = n => path.join(dir, n);
  const load = (n, def) => { try { return JSON.parse(fs.readFileSync(file(n), 'utf8')); } catch (e) { return def; } };
  const save = (n, v) => { // write beside, then swap, so a crash never leaves half a file
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(file(n) + '.tmp', JSON.stringify(v), { mode: 0o600 });
    fs.renameSync(file(n) + '.tmp', file(n));
  };

  let conf = load('settings.json', null);        // app key, secret, account, password, token, plant
  let online = load('online.json', null);        // {url, key, sent}: the online version, once it looks after the access pass
  let shared = load('shared.json', { book: { bills: [], budget: null }, sky: null }), sharedAt = 0; // real bills, the budget and the forecast. The online version keeps them once there is one
  const home = load('home.json', null);          // install date, price and so on: starting values for Settings
  let client = null, timer = null, running = null;
  const st = { state: conf ? 'starting' : 'off', error: null, connectError: null, updated: null, progress: null };
  const box = Collector({ now, progress: t => { st.progress = t; }, save: what => { for (const w of what) if (w === 'curves') saveCurves(); else save(w + '.json', box[w]); } });
  box.load({ days: load('days.json', {}), curves: load('curves.json', {}), sync: load('sync.json', {}) });
  /* Readings where power in and power out are far apart, for looking into later. Totals and pesos do not use them. */
  function saveCurves() {
    const { curves } = box;
    save('curves.json', curves);
    const out = [];
    for (const d of Object.keys(curves).sort()) for (const m of Object.keys(curves[d]).map(Number).sort((a, b) => a - b)) {
      const b = balance(curves[d][m].kw);
      if (b && !b.ok) out.push(`${d} ${clock(m)}: ${Math.round(b.in * 1000)} W in, ${Math.round(b.out * 1000)} W out`);
    }
    if (out.length !== mismatches) log(`${out.length} readings do not add up. They are listed in ${file('mismatches.log')}`);
    mismatches = out.length;
    fs.writeFileSync(file('mismatches.log'), out.join('\r\n') + (out.length ? '\r\n' : ''));
  }
  let mismatches = 0;

  function connect(c) {
    const client = new Client({ creds: c, host: opt.host, gap: opt.gap, now, onToken: () => { if (c === conf) save('settings.json', conf); } });
    if (c.mode === 'oauth' && online && online.sent) client.borrow = bad => askOnline({ bad });
    return client;
  }

  /* Only one place may renew the access pass, because each renewal replaces the old one. Once there is an online
     version it does that, day and night, and this computer asks it for the current pass. */
  async function askOnline(body, to = '/api/pass', wait = 40000) {
    let r, j;
    try {
      r = await fetch(online.url + to, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(wait), headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + online.key }, body: JSON.stringify(body) });
      j = await r.json();
    } catch (e) { throw new Error('Could not reach the online version of SolarCerv, which this needs. Check the internet connection.'); }
    if (!r.ok) throw Object.assign(new Error(j.error || 'The online version refused the request.'), { fatal: !!j.gone });
    return j;
  }
  /* Asked only while the page is open here, and every 10 minutes at most. */
  function refreshShared() {
    if (!online || !online.sent || now() - sharedAt < 6e5) return;
    sharedAt = now(); askOnline({}, '/api/home').then(keepShared).catch(e => log(e.message));
  }
  function keepShared(v) { if (v && v.book) { shared = { book: v.book, sky: v.sky || null }; save('shared.json', shared); } return shared; }
  async function changeShared(b) {
    if (online && online.sent) return keepShared(await askOnline(b, '/api/home'));
    const r = editBook(shared.book, b, dayOf(now()), crypto.randomBytes(6).toString('hex'));
    if (r.error) throw new Error(r.error);
    return keepShared({ ...shared, book: r.book });
  }
  async function handOver() {
    if (!online || online.sent || !conf || conf.mode !== 'oauth' || !conf.plant) return;
    const { token, refresh, expires, plant } = conf;
    await askOnline({ set: { token, refresh, expires, plant } });
    online.sent = true; save('online.json', online); client = null; log('The online version now looks after the access.');
  }

  async function cycle() {
    if (!conf || st.state === 'login') return;
    try {
      await handOver().catch(e => log(e.message)); // not reached: carry on alone and try again next time
      client = client || connect(conf);
      if (!conf.plant) { conf.plant = await client.discover(); save('settings.json', conf); }
      const { plant } = conf, today = dayOf(now());
      await box.pullLive(client, plant);
      if (box.live) st.updated = now();
      st.state = 'on'; st.error = null;
      await box.pullToday(client, plant);
      await box.pullDays(client, plant, today);
      await box.pullDetail(client, plant, today);
    } catch (e) {
      st.state = e.fatal ? 'login' : 'retry'; // "login": wait for the user, do not hammer Sungrow
      st.error = e.message; log(e.message);
    }
    st.progress = null; box.touch();
  }
  function run() { return (running = running || cycle().finally(() => { running = null; })); }
  function start() { clearInterval(timer); timer = setInterval(run, LIVE_MS); return run(); }

  const fields = (b, names) => {
    const c = {};
    for (const k of names) {
      c[k] = typeof b[k] === 'string' ? (k === 'password' ? b[k] : b[k].trim()) : '';
      if (!c[k]) throw new Error('Please fill in every box.');
    }
    return c;
  };
  async function setup(b) {
    const c = { mode: 'password', ...fields(b, ['appkey', 'secret', 'account', 'password']) };
    if (running) await running;
    const probe = connect(c);
    await probe.login();
    await adopt(c, probe);
  }

  /* OAuth: send the user to Sungrow's page, then wait for them to come back with a one-time code. */
  let pending = null;
  const redirect = () => `http://localhost:${server.address().port}/oauth/callback`;
  function oauthStart(b) {
    const again = b.reconnect && conf && conf.mode === 'oauth'; // access ran out: use the keys already saved here
    const c = again ? { appkey: conf.appkey, secret: conf.secret, authUrl: conf.appId ? '' : fields(b, ['authUrl']).authUrl } : fields(b, ['appkey', 'secret', 'authUrl']);
    const id = (again && conf.appId) || (c.authUrl.match(/[?&]applicationId=(\d+)/i) || [])[1];
    if (!id) throw new Error('That is not the Authorization URL. It appears on the developer portal after you save, and contains "applicationId".');
    const state = crypto.randomBytes(24).toString('hex');
    pending = { state, until: now() + 15 * 60000, creds: { mode: 'oauth', appkey: c.appkey, secret: c.secret, appId: id } };
    return `https://web3.isolarcloud.com.hk/?state=${state}#/authorized-app?cloudId=2&applicationId=${id}&redirectUrl=${encodeURIComponent(redirect())}`;
  }
  async function oauthFinish(q) {
    const p = pending;
    if (!p || p.until < now() || q.get('state') !== p.state) throw new Error('This approval was not started from SolarCerv, or took too long. Try connecting again.');
    pending = null;
    if (!q.get('code')) throw new Error('Sungrow did not approve the connection.');
    if (running) await running;
    const probe = connect(p.creds);
    await probe.exchange(q.get('code'), redirect());
    await adopt(p.creds, probe);
  }

  async function adopt(c, probe) {
    c.plant = await probe.discover();
    if (conf && conf.plant && conf.plant.id !== c.plant.id) box.reset();
    if (online) { online.sent = false; save('online.json', online); } // a new approval: hand it over again
    conf = c; client = null; st.state = 'starting'; st.error = null;
    save('settings.json', conf); box.touch();
    start();
  }
  async function disconnect() {
    clearInterval(timer);
    if (running) await running;
    conf = null; client = null; box.live = null;
    fs.rmSync(file('settings.json'), { force: true });
    st.state = 'off'; st.error = null; box.touch();
  }

  const status = () => ({ version: box.version(), ...st, connected: !!conf, mode: conf ? conf.mode : null, reconnect: conf && conf.mode === 'oauth' ? (conf.appId ? 'ready' : 'needs-url') : null, redirect: redirect(), plant: conf && conf.plant ? conf.plant.name : null, live: box.live, home, ...shared });
  const data = after => box.data(after);

  /* ---------- web server, for this computer only ---------- */
  const server = http.createServer(async (req, res) => {
    const send = (code, body, type) => { res.writeHead(code, { 'Content-Type': type || 'application/json', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': CSP }); res.end(type ? body : JSON.stringify(body)); };
    try {
      const { port } = server.address(), hosts = [`localhost:${port}`, `127.0.0.1:${port}`];
      if (!hosts.includes(req.headers.host)) return send(403, { error: 'This page only works on the computer running SolarCerv.' });
      const url = req.url.split('?')[0];
      if (req.method === 'POST') { // other websites must not be able to press our buttons
        if (!hosts.some(h => req.headers.origin === 'http://' + h) || !/^application\/json/.test(req.headers['content-type'] || '')) return send(403, { error: 'Not allowed.' });
        let raw = '';
        for await (const c of req) { raw += c; if (raw.length > 30000) return send(413, { error: 'Too large.' }); }
        try {
          if (url === '/api/setup') await setup(JSON.parse(raw || '{}'));
          else if (url === '/api/oauth/start') return send(200, { url: oauthStart(JSON.parse(raw || '{}')) });
          else if (url === '/api/ask') { // Sol's AI lives online, where its access is
            if (!online || !online.sent) throw new Error('Typed questions need the online version of SolarCerv. The buttons work here.');
            const { question, past, settings } = JSON.parse(raw || '{}');
            return send(200, { answer: (await askOnline({ question, past, settings }, '/api/ask', 120000)).answer });
          } else if (url === '/api/home') return send(200, await changeShared(JSON.parse(raw || '{}')));
          else if (url === '/api/disconnect') await disconnect();
          else return send(404, { error: 'Not found.' });
          return send(200, status());
        } catch (e) { return send(400, { error: e.message }); }
      }
      if (req.method !== 'GET') return send(405, { error: 'Not allowed.' });
      if (url === '/oauth/callback') {
        let to = '/?connected=1';
        try { await oauthFinish(new URL(req.url, 'http://localhost').searchParams); st.connectError = null; } catch (e) { st.connectError = e.message; to = '/?connected=0'; }
        res.writeHead(302, { Location: to, 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' });
        return res.end();
      }
      if (url === '/api/status') { refreshShared(); return send(200, status()); }
      if (url === '/api/data') return send(200, data(new URL(req.url, 'http://localhost').searchParams.get('after')));
      const rel = url === '/' ? 'index.html' : url.slice(1);
      if (!/^(index\.html|sw\.js|manifest\.webmanifest|(css|js|vendor)\/[\w.-]+\.(css|js)|icons\/[\w-]+\.(png|svg))$/.test(rel)) return send(404, 'Not found', 'text/plain');
      fs.readFile(path.join(ROOT, rel), (e, b) => (e ? send(404, 'Not found', 'text/plain') : send(200, b, TYPES[path.extname(rel)])));
    } catch (e) { log(e.message); if (!res.headersSent) send(500, { error: 'Something went wrong in the helper.' }); }
  });
  return { server, start, run, status, data, stop: () => { clearInterval(timer); server.close(); server.closeAllConnections(); } };
}

if (require.main === module) {
  const port = 8765, url = `http://localhost:${port}`;
  const open = () => { if (!process.argv.includes('--no-open') && process.platform === 'win32') require('node:child_process').spawn('cmd', ['/c', 'start', '', url], { detached: true, stdio: 'ignore' }).unref(); };
  const helper = createHelper({ log: m => console.log(new Date().toLocaleTimeString(), m) });
  helper.server.on('error', async e => {
    if (e.code !== 'EADDRINUSE') throw e;
    const ours = await fetch(url + '/api/status').then(r => r.json()).then(j => 'connected' in j).catch(() => false);
    console.log(ours ? 'SolarCerv is already running. Opening it.' : `Another program is using port ${port}, so SolarCerv cannot start.`);
    if (ours) open(); else process.exitCode = 1;
  });
  helper.server.listen(port, '127.0.0.1', () => {
    console.log(`SolarCerv is running at ${url}\nKeep this window open (you can minimise it). Close it to stop.`);
    helper.start(); open();
  });
}
module.exports = { createHelper };
