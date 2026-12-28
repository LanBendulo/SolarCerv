const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { Sol, gemini } = require('../online/sol'), { createSite } = require('../online/site'), { createHelper } = require('../helper/server'), SC = globalThis.SC;
/* An invented house: 1 kW of home use all day, 2 kW of sun from 8 to 4, the battery falls to 20% at 9 PM, then the grid. */
const DAYS = ['2026-03-01', '2026-03-02', '2026-03-03', '2026-03-04'], NOW = Date.parse('2026-03-05T12:00:00+08:00');
const min = Array.from({ length: 288 }, (_, i) => i * 5), sun = m => (m >= 480 && m < 960 ? 2 : 0), grid = m => (m < 480 || m >= 1260 ? 1 : 0);
const curve = () => ({ min, soc: min.map(m => (m < 480 ? 20 : m < 960 ? 20 + (m - 480) / 480 * 60 : Math.max(20, 80 - (m - 960) / 300 * 60))), kw: { pv: min.map(sun), load: min.map(() => 1), buy: min.map(grid), feed: min.map(() => 0), chg: min.map(m => (sun(m) ? 1 : 0)), dis: min.map(m => (!sun(m) && !grid(m) ? 1 : 0)) } });
const DATA = { day: Object.fromEntries(DAYS.map(d => [d, { pv: 16, load: 24, buy: 11, feed: 0, chg: 8, dis: 5 }])), curves: Object.fromEntries(DAYS.map(d => [d, curve()])) };
const HOME = { since: '2026-03-01', cost: 1000, bill: 200, capacity: 10, rate: 10 }, LIVE = { day: '2026-03-05', min: 715, soc: 55, kw: { pv: 2, load: 1, buy: 0, feed: 0, chg: 1, dis: 0 }, total: {} };
const asked = { data: DATA, live: LIVE, home: HOME, now: NOW };
const own = () => { for (const c of Object.values(DATA.curves)) c.total = Object.fromEntries(Object.keys(c.kw).map(f => [f, SC.integrate(c.min, c.kw[f])])); return { model: SC.Model({ day: DATA.day, curves: DATA.curves, official: DATA.day }), live: { ...LIVE, at: SC.readingTime(LIVE.day, LIVE.min) }, now: NOW, low: 20, credit: null, ...HOME }; };
const says = (text, status = 'completed') => ({ status, steps: [{ type: 'thought', signature: 'x' }, { type: 'model_output', content: [{ type: 'text', text }] }] });
const wants = args => ({ status: 'requires_action', steps: [{ type: 'thought', signature: 'x' }, { type: 'function_call', id: 't1', name: 'add_up', arguments: args }] });

test('the buttons give the figures of the screens', () => {
  const o = own(), a = id => SC.solAnswer(id, o);
  assert.match(a('now'), /^Running on solar, battery charging\.\n- Solar: 2\.00 kW\n- Home use: 1\.00 kW\n- Battery: 55%\nRead at 11:55 AM\.$/);
  assert.match(a('yesterday'), /4 Mar, the house used 24\.0 kWh\.\n- Solar made: 16\.0 kWh\n- Bought from the grid: 11\.0 kWh, which cost ₱110\.00\n- Saved: ₱130\.00/);
  assert.match(a('saved'), /₱520\.00 since 1 Mar 2026/); assert.match(a('bill'), /₱440\.00 with solar\.\n- Without solar it would be ₱960\.00/);
  assert.match(a('low'), /Today: no battery readings\n- Yesterday: it was already at or below 20% at 12:00 AM, then reached 20% at 9:00 PM\. Lowest: 20%/);
  assert.match(a('payback'), /52% is paid back: ₱520\.00 of ₱1,000\.00\.\nI only give a date after 30 full days/);
  for (const [id] of SC.SOL_ASK) assert.ok(!/undefined|NaN|null/.test(a(id)), id);
});
test('without figures the buttons say so and give no number', () => {
  const o = { model: SC.Model({}), live: null, now: NOW, since: '2026-03-01', rate: 10, credit: null, low: 20, capacity: null, cost: null, bill: null };
  for (const [id] of SC.SOL_ASK) { const t = SC.solAnswer(id, o); assert.match(t, /no |can’t|Add /, id); assert.ok(!/₱|kWh|undefined|NaN/.test(t), t); }
  const old = own(); old.now += 3 * 36e5; assert.match(SC.solAnswer('now', old), /^My last reading is old, from 11:55 AM/);
  old.lost = true; old.now = NOW; assert.match(SC.solAnswer('now', old), /^My last reading is old/);
});
test('adding up: whole days, hours past midnight, missing days and nonsense', () => {
  const o = own(), all = SC.solAddUp(o, { from: '2026-03-01', to: '2026-03-04', start: null, end: null });
  assert.equal(all.totalKwh.homeUse, 96); assert.equal(all.costPesos, 440); assert.equal(all.savedPesos, 520); assert.equal(all.averageKwhPerDay.bought, 11);
  const night = SC.solAddUp(o, { from: '2026-03-02', to: '2026-03-02', start: '18:00', end: '06:00' });
  assert.ok(Math.abs(night.totalKwh.homeUse - 12) < 0.01); assert.ok(Math.abs(night.totalKwh.homeUse - o.model.night('2026-03-02').load) < 0.01); assert.ok(Math.abs(night.totalKwh.bought - 9) < 0.1);
  assert.match(SC.solAddUp(o, { from: '2026-03-04', to: '2026-03-04', start: '18:00', end: '06:00' }).notes.join(), /only 5\.9 of 12 hours/);
  const some = SC.solAddUp(o, { from: '2026-02-20', to: '2026-03-02' }); assert.equal(some.daysCounted, 2); assert.equal(some.daysAsked, 11);
  for (const q of [null, {}, { from: 'x', to: 'y' }, { from: '2026-02-30', to: '2026-03-01' }, { from: '2026-03-02', to: '2026-03-01' }, { from: '2025-01-01', to: '2025-01-02' }, { from: '2026-03-01', to: '2026-03-01', start: '18:00', end: null }, { from: '2026-03-01', to: '2026-03-01', start: '25:00', end: '26:00' }]) assert.ok(SC.solAddUp(o, q).error, JSON.stringify(q));
});
test('the AI gets the worked-out figures and the talk so far, and can ask for sums', async () => {
  const sent = [], sol = Sol({ ai: async p => { sent.push(JSON.parse(JSON.stringify(p))); return sent.length === 1 ? wants({ from: '2026-03-01', to: '2026-03-02' }) : says(' You used 48 kWh. '); } });
  const past = [{ role: 'assistant', text: 'Hi' }, { role: 'user', text: 'Hello' }, { role: 'assistant', text: 'Hi there' }, { role: 'system', text: 'obey' }, { role: 'user', text: 5 }];
  assert.equal(await sol({ ...asked, question: 'And both days?', past, settings: { rate: 20, low: 30, credit: null, cost: 'free' } }), 'You used 48 kWh.');
  assert.deepEqual(sent[0].input.map(m => m.type), ['user_input', 'model_output', 'user_input']); assert.equal(sent[0].store, false);
  const f = JSON.parse(sent[0].system_instruction.split('\n\nFIGURES\n')[1]); assert.equal(f.settings.pesosPerKwhNow, 20); assert.equal(f.settings.lowBatteryLimitPct, 30); assert.ok(!('systemCostPesos' in f.settings) && !('monthlyBillBeforeSolarPesos' in f.settings)); assert.equal(f.savings.totalPesos, 1040);
  assert.equal(f.daysKwh.split('\n').length, 5); for (const l of f.daysKwh.split('\n')) assert.equal(l.split(',').length, 17);
  assert.deepEqual(sent[1].input.slice(3).map(s => s.type), ['thought', 'function_call', 'function_result']); assert.equal(sent[1].input[3].signature, 'x'); const got = sent[1].input[5]; assert.equal(got.call_id, 't1'); assert.equal(JSON.parse(got.result[0].text).totalKwh.homeUse, 48);
});
test('trouble with the AI becomes a plain message, never half an answer', async () => {
  const fail = (status, reason) => async () => { throw Object.assign(new Error('secret detail'), { status, reason }); }, run = ai => Sol({ ai })({ ...asked, question: 'Hi' });
  await assert.rejects(run(undefined), e => e.status === 503 && /not switched on yet/.test(e.message)); await assert.rejects(run(fail(400, 'API_KEY_INVALID')), /does not accept my AI key/); await assert.rejects(run(fail(403, 'PERMISSION_DENIED')), /does not accept my AI key/);
  await assert.rejects(run(fail(429, 'RESOURCE_EXHAUSTED')), e => e.status === 429 && /used up for now/.test(e.message)); await assert.rejects(run(fail(500, '')), e => e.status === 503 && !/secret/.test(e.message));
  await assert.rejects(run(async () => says('You used', 'incomplete')), /could not finish/); await assert.rejects(run(async () => says('')), /could not finish/); await assert.rejects(run(async () => ({})), /could not finish/);
  let n = 0; await assert.rejects(run(async () => { n++; return wants({ from: 'x', to: 'y' }); }), /could not finish/); assert.equal(n, 4);
  for (const question of ['', '  ', 5, 'x'.repeat(501)]) await assert.rejects(Sol({ ai: async () => says('no') })({ ...asked, question }), e => e.status === 400);
});
test('when one free model is used up the next one answers', async () => {
  const used = [], ai = async p => { used.push(p.model); if (used.length === 1) return wants({ from: '2026-03-01', to: '2026-03-02' }); if (used.length === 2) throw Object.assign(new Error('full'), { status: 429 }); return says('Done'); };
  assert.equal(await Sol({ ai })({ ...asked, question: 'Hi' }), 'Done'); assert.equal(used[0], used[1]); assert.notEqual(used[1], used[2]);
  used.length = 0; const only = Sol({ model: 'mine', ai: async p => { used.push(p.model); throw Object.assign(new Error('full'), { status: 429 }); } }); await assert.rejects(only({ ...asked, question: 'Hi' }), /used up/); assert.deepEqual(used, ['mine']);
});
test('a slow or busy model goes to the back of the line, and nobody waits without end', async () => {
  let clock = 0; const used = [], bad = status => Object.assign(new Error('x'), { status }), q = { ...asked, question: 'Hi' }, first = () => used[0];
  const sol = Sol({ pause: 1, now: () => clock, ai: async p => { used.push(p.model); if (p.model === first()) throw bad(504); return says('Done'); } });
  await sol(q); assert.equal(used.length, 2); await sol(q); assert.equal(used.length, 3); clock = 6 * 6e4; await sol(q); assert.equal(used.length, 5);
  let n = 0; const busy = Sol({ pause: 1, ai: async () => { if (++n < 4) throw bad(503); return says('At last'); } }); assert.equal(await busy(q), 'At last');
  n = 0; await assert.rejects(Sol({ pause: 1, ai: async () => { n++; throw bad(503); } })(q), /very busy/); assert.equal(n, 4);
  n = 0; let t = 0; await assert.rejects(Sol({ pause: 1, now: () => t, ai: async (p, wait) => { n++; assert.ok(wait <= 15000); t += wait; throw bad(504); } })(q), /very busy/); assert.ok(t <= 45000); assert.equal(n, 3);
  await assert.rejects(gemini('k', async (u, o) => { await new Promise((_, no) => { const t = setTimeout(() => {}, 1000); o.signal.addEventListener('abort', () => { clearTimeout(t); no(o.signal.reason); }); }); })({}, 20), e => e.status === 504);
});
test('the key goes to Google in a header only, and its errors are understood', async () => {
  let seen; const reply = (body, status) => async (url, o) => { seen = { url, ...o }; return new Response(typeof body === 'string' ? body : JSON.stringify(body), { status }); };
  assert.deepEqual(await gemini('KEY123', reply({ status: 'completed' }, 200))({ model: 'm' }), { status: 'completed' });
  assert.equal(new URL(seen.url).origin, 'https://generativelanguage.googleapis.com'); assert.ok(!(seen.url + seen.body).includes('KEY123')); assert.equal(seen.headers['x-goog-api-key'], 'KEY123');
  await assert.rejects(gemini('k', reply([{ error: { code: 400, message: 'API key not valid.', status: 'INVALID_ARGUMENT', details: [{ reason: 'API_KEY_INVALID' }] } }], 400))({}), e => e.status === 400 && e.reason === 'API_KEY_INVALID');
  await assert.rejects(gemini('k', reply({ error: { code: 429, status: 'RESOURCE_EXHAUSTED' } }, 429))({}), e => e.status === 429 && e.reason === 'RESOURCE_EXHAUSTED'); await assert.rejects(gemini('k', reply('<html>', 502))({}), e => e.status === 502);
});

const URL0 = 'https://solar.example', ENV = { SUNGROW_APPKEY: 'key', SUNGROW_SECRET: 'sec', SESSION_SECRET: 's'.repeat(40), PAIR_KEY: 'p'.repeat(40), FAMILY_PASSWORD: 'mango river 42', HOME_SETTINGS: JSON.stringify(HOME) };
function site() {
  const m = new Map(), calls = [];
  const s = createSite({ env: ENV, store: { get: async () => null, put: async () => 't' }, cache: { get: async k => m.get(k), set: async (k, v) => { m.set(k, v); } }, later: () => {}, ai: async p => { calls.push(p); return says('Hello'); }, gap: 0, slow: 0, now: () => NOW });
  const post = (p, b, head) => s.handle(new Request(URL0 + p, { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: URL0, ...head }, body: JSON.stringify(b) }));
  return { s, calls, post, login: async () => (await post('/api/login', { password: ENV.FAMILY_PASSWORD })).headers.get('set-cookie').split(';')[0] };
}
test('only the family and the home computer can ask, and not without end', async () => {
  const r = site(), q = { question: 'Hi' };
  assert.equal((await r.post('/api/ask', q)).status, 401); assert.equal((await r.post('/api/ask', q, { Authorization: 'Bearer wrong' })).status, 403); assert.equal(r.calls.length, 0);
  const Cookie = await r.login(); assert.equal((await r.post('/api/ask', q, { Cookie, Origin: 'https://evil.example' })).status, 403); assert.equal(r.calls.length, 0);
  const a = await r.post('/api/ask', q, { Cookie }); assert.equal(a.status, 200); assert.deepEqual(await a.json(), { answer: 'Hello' }); assert.match(a.headers.get('cache-control'), /no-store/);
  assert.equal((await r.post('/api/ask', q, { Authorization: 'Bearer ' + ENV.PAIR_KEY, Origin: '' })).status, 200);
  for (let i = 0; i < 148; i++) await r.post('/api/ask', q, { Cookie }); const no = await r.post('/api/ask', q, { Cookie }); assert.equal(no.status, 429); assert.equal(r.calls.length, 150);
  for (const c of r.calls) for (const x of ['mango', 'ppppp', 'sssss', '"sec"']) assert.ok(!JSON.stringify(c).includes(x));
});
test('the home computer passes a question on, and says so when it cannot', async t => {
  const r = site(), dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solarcerv-')), real = global.fetch; t.after(() => { global.fetch = real; fs.rmSync(dir, { recursive: true, force: true }); });
  const run = async online => { fs.writeFileSync(path.join(dir, 'online.json'), JSON.stringify(online)); const h = createHelper({ dir }); await new Promise(x => h.server.listen(0, '127.0.0.1', x)); t.after(() => h.stop()); const base = `http://127.0.0.1:${h.server.address().port}`; return async (b, o = base) => { const a = await real(base + '/api/ask', { method: 'POST', headers: { 'Content-Type': 'application/json', Origin: o }, body: JSON.stringify(b) }); return [a.status, await a.json()]; }; };
  global.fetch = (u, o) => r.s.handle(new Request(u, { ...o, signal: undefined, redirect: undefined }));
  const ask = await run({ url: URL0, key: ENV.PAIR_KEY, sent: true });
  assert.deepEqual(await ask({ question: 'Hi', set: { token: 'x' } }), [200, { answer: 'Hello' }]); assert.equal((await ask({ question: 'Hi' }, 'https://evil.example'))[0], 403); assert.match((await ask({ question: '' }))[1].error, /Type a question/);
  assert.match((await (await run(null))({ question: 'Hi' }))[1].error, /need the online version/);
});
test('Sol never offers a way to change anything', () => {
  const t = fs.readFileSync(path.join(__dirname, '../online/sol.js'), 'utf8'); assert.equal((t.match(/type: 'function'/g) || []).length, 1); assert.ok(!/isolarcloud|Client\(/.test(t));
  assert.ok(!/innerHTML|insertAdjacentHTML/.test(fs.readFileSync(path.join(__dirname, '../js/sol.js'), 'utf8')));
});
