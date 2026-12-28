// The online version with stand-ins for storage, shared memory and Sungrow.
const fake = require('./fake-sungrow'), { createSite } = require('../online/site');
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
module.exports = { rig, shared, NOW, URL0, HOME, ENV, PLANT };
