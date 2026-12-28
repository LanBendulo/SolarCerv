const test = require('node:test'), assert = require('node:assert');
for (const f of ['core', 'flow', 'alerts', 'bills', 'sky', 'summary']) require('../js/' + f + '.js');
const SC = globalThis.SC, { due } = require('../online/notify'), { rig, NOW, ENV } = require('./online-rig');
const near = (a, b, d = 1e-6) => assert.ok(Math.abs(a - b) < d, `${a} is not ${b}`);
const T = { since: '2026-11-28', today: '2026-12-05' }, range = (from, n) => Array.from({ length: n }, (_, i) => new Date(Date.parse(from) + i * 864e5).toISOString().slice(0, 10));
const days = (from, n, r) => Object.fromEntries(range(from, n).map(d => [d, { pv: 30, load: 40, buy: 10, feed: 0, ...r }])), model = d => SC.Model({ day: d, official: d });

test('each bill brings its own rate, which stays until the next bill', () => {
  const at = SC.rateOf(13, [{ from: '2026-12-10', to: '2027-01-10', rate: 15 }, { from: '2026-11-10', to: '2026-12-10', rate: 14 }]);
  assert.deepEqual(['2026-11-09', '2026-11-10', '2026-12-09', '2026-12-10', '2027-03-01', '2026-11', '2026-10'].map(at), [13, 14, 14, 15, 15, 14, 13]);
  assert.equal(SC.rateOf(13, [])('2026-01-01'), 13);
});
test('savings and bills use the rate of each day, checked by hand', () => {
  // 28 Nov to 5 Dec, 40 used and 10 bought a day. 10 pesos until 2 Dec, 20 from 3 Dec on.
  const m = model(days('2026-11-28', 8)), o = { ...T, rate: 10, rateOf: SC.rateOf(10, [{ from: '2026-12-03', to: '2027-01-03', rate: 20 }]), cost: 1e5 };
  const s = SC.savings(m, o); near(s.total, 30 * (5 * 10 + 3 * 20)); near(s.spentFull, 10 * (5 * 10 + 2 * 20)); assert.equal(s.today, 600);
  const b = SC.bills(m, o); assert.deepEqual(b.months.map(x => [x.key, x.without, x.paid]), [['2026-11', 3 * 400, 3 * 100], ['2026-12', 2 * 400 + 3 * 800, 2 * 100 + 3 * 200]]);
  near(b.usual.paid, 200 * 365 / 12); // a coming month is counted at today's rate
  assert.equal(SC.periodRate(m, 'month', '2026-11', o), 10); assert.deepEqual(SC.periodRate(m, 'month', '2026-12', o), { buy: 16, own: 16 }); assert.equal(SC.periodRate(m, 'day', '2026-12-03', o), 20);
  near(SC.money(m.get('month', '2026-12'), SC.periodRate(m, 'month', '2026-12', o)).spent, b.months[1].paid);
});
test('without bills nothing changes: one rate gives the same figures as before', () => {
  const m = model(days('2026-11-28', 8)), a = { ...T, rate: 13.48 }, b = { ...a, rateOf: SC.rateOf(13.48, []) };
  assert.deepEqual(SC.savings(m, a), SC.savings(m, b)); assert.deepEqual(SC.bills(m, a), SC.bills(m, b)); assert.equal(SC.periodRate(m, 'year', '2026', b), 13.48);
});
test('a bill is checked before it is kept', () => {
  const ok = { from: '2026-11-01', to: '2026-12-01', kwh: 200, pesos: 2700 }, c = (v, others) => SC.checkBill({ ...ok, ...v }, others, '2026-12-05');
  assert.equal(c({}).bill.rate, 13.5); assert.equal(c({ rate: 12.9 }).bill.rate, 12.9); assert.equal(c({ kwh: null, pesos: null, rate: 13 }).bill.rate, 13);
  for (const v of [{ from: '' }, { to: '2026-02-30' }, { to: '2026-12-06' }, { to: '2026-11-01' }, { from: '2026-01-01' }, { kwh: -1 }, { kwh: 0 }, { pesos: null }, { pesos: 9e9 }, { pesos: 27 }, { rate: 'x' }, { from: ['2026-11-01'] }]) assert.ok(c(v).error, JSON.stringify(v));
  assert.match(c({}, [{ id: 'a', from: '2026-10-01', to: '2026-11-02' }]).error, /overlap/); assert.ok(c({}, [{ id: 'a', from: '2026-10-01', to: '2026-11-01' }]).bill); assert.ok(c({ id: 'a' }, [{ id: 'a', from: '2026-11-01', to: '2026-12-01' }]).bill);
});
test('a bill is compared only when every one of its days has figures', () => {
  const m = model(days('2026-11-28', 7)), b = { from: '2026-11-28', to: '2026-12-03', kwh: 40, rate: 10 }, c = SC.billCheck(m, b, T);
  assert.deepEqual([c.days, c.have, c.kwh, c.pesos], [5, 5, 50, 500]); near(c.off, 0.25);
  const early = SC.billCheck(m, { ...b, from: '2026-11-20' }, T); assert.equal(early.have, 5); assert.equal(early.full, false); assert.equal(early.off, null);
  assert.equal(SC.billCheck(model({}), b, T).kwh, null);
});
test('budget: spent, expected at the end of the month, and when it warns', () => {
  const d = days('2026-11-28', 8); d['2026-12-05'] = { pv: 10, load: 15, buy: 4, feed: 0 };
  const m = model(d), g = budget => SC.budget(m, { ...T, rate: 10, budget }), b = g(3200);
  // 4 full days at 100 and 40 today; then 60 more today and 26 days at 100
  near(b.spent, 440); assert.equal(b.left, 26); near(b.expected, 440 + 60 + 2600); assert.ok(!b.over && !b.likely);
  assert.ok(g(2900).likely); assert.ok(g(400).over); assert.ok(!g(400).likely); assert.equal(g(null), null);
  assert.ok(!SC.budget(m, { ...T, today: '2026-12-04', rate: 10, budget: 2900 }).likely); // too early in the month to judge
  const a = SC.alerts({ model: m, live: null, low: 20, now: Date.parse('2026-12-05T12:00:00+08:00'), since: T.since, budget: g(2900) }); assert.equal(a[0].id, 'budget:likely:2026-12'); assert.match(a[0].text, /₱440 of ₱2,900.+₱3,100/);
});
test('the month on one picture has the same figures as the screens', () => {
  const d = days('2026-11-28', 8); d['2026-12-02'].pv = 44; const o = { ...T, rate: 10 }, f = SC.monthFacts(model(d), '2026-12', o);
  assert.deepEqual([f.days, f.from, f.ongoing, f.pv, f.load, f.buy, f.paid, f.without, f.saved, f.own], [5, null, true, 164, 200, 50, 500, 2000, 1500, 75]); assert.deepEqual(f.best, { day: '2026-12-02', kwh: 44 });
  assert.equal(SC.monthFacts(model(d), '2026-11', o).from, '2026-11-28'); assert.equal(SC.monthFacts(model(d), '2026-10', o), null);
});
test('the Excel file holds every day with its own rate, and gaps stay empty', () => {
  const d = days('2026-11-28', 8), m = SC.Model({ day: d, official: d, curves: { '2026-12-01': { min: [0, 5], kw: { load: [1, null] }, soc: [50, 49] } } });
  const s = SC.sheets(m, { ...T, rate: 10, rateOf: SC.rateOf(10, [{ from: '2026-12-03', to: '2027-01-03', rate: 20 }]), low: 20, book: { bills: [{ from: '2026-10-28', to: '2026-11-28', kwh: 1, pesos: 2, rate: 3 }] } });
  assert.deepEqual(Object.keys(s), ['Days', 'Months', 'Real bills', 'Readings']); assert.equal(s.Days.length, 9);
  assert.deepEqual(s.Days[8].slice(0, 12), ['2026-12-05', 'No', 30, 40, 10, 0, null, null, 20, 200, 600, 75].map((v, i) => (i === 6 || i === 7 ? s.Days[8][i] : v))); assert.equal(s.Days[1][8], 10);
  assert.deepEqual(s.Readings.slice(1).map(r => [r[0], r[1], r[3], r[8]]), [['2026-12-01', '00:00', 1, 50], ['2026-12-01', '00:05', null, 49]]);
});

/* ---------- the forecast: panels that make 8 kW in 1,000 W/m², a home that uses 1 kW ---------- */
const sun = h => (h >= 6 && h < 18 ? Math.round(900 * Math.sin((h - 5.5) / 12.5 * Math.PI)) : 0), DAYS = range('2026-12-22', 7), TODAY = '2026-12-29';
function curve(o = {}) {
  const c = { min: [], kw: { pv: [], load: [], buy: [], feed: [], chg: [], dis: [] }, soc: [], total: {} };
  for (let m = 0; m < 1440; m += 5) { const pv = o.held && m >= 660 ? 1 : sun(Math.floor(m / 60)) * 0.008, load = o.load || 1; c.min.push(m); c.kw.pv.push(pv); c.kw.load.push(load); c.kw.buy.push(0); c.kw.feed.push(0); c.kw.chg.push(Math.max(0, pv - load)); c.kw.dis.push(Math.max(0, load - pv)); c.soc.push(o.held && m >= 660 ? 100 : 50); }
  if (o.held) c.kw.chg = c.kw.chg.map((v, i) => (c.min[i] >= 660 ? 0 : v)); return c;
}
const skyOf = (tomorrow = 1) => ({ at: 0, days: Object.fromEntries([...DAYS, TODAY, '2026-12-30'].map(d => [d, Array.from({ length: 24 }, (_, h) => Math.round(sun(h) * (d === '2026-12-30' ? tomorrow : 1)))])) });
const past = (n = 7, o) => { const d = DAYS.slice(-n), t = { pv: 60, load: 24, buy: 0 }; return SC.Model({ curves: Object.fromEntries(d.map(k => [k, curve(o)])), day: Object.fromEntries(d.map(k => [k, t])), official: Object.fromEntries(d.map(k => [k, t])) }); };
const look = (o = {}) => { const min = o.min == null ? 420 : o.min, live = { day: TODAY, min, at: SC.readingTime(TODAY, min), soc: 40, kw: { pv: 1, load: 1, buy: 0, feed: 0, chg: 0, dis: 0 }, ...o.live }; return SC.outlook({ model: past(), sky: skyOf(), now: live.at, since: DAYS[0], low: 20, capacity: 16, live, ...o.more }); };
const full = Array.from({ length: 24 }, (_, h) => sun(h) * 0.008).reduce((a, b) => a + b, 0);

test('forecast: the sunlight and what these panels made of it before', () => {
  const x = look(); near(x.today.kwh, full, 0.01); near(x.tomorrow.kwh, full, 0.01); near(x.tomorrow.sun, 1); assert.equal(x.days, 7); assert.equal(x.tomorrow.hours.length, 24); near(x.tomorrow.hours.reduce((a, b) => a + b, 0), x.tomorrow.kwh); assert.equal(x.tomorrow.hours[2], 0);
  near(look({ more: { sky: skyOf(0.5) } }).tomorrow.kwh, full / 2, 0.1); assert.equal(SC.skyWords(look({ more: { sky: skyOf(0.5) } }).tomorrow).sun, 'less sun than usual');
  near(look({ more: { model: past(7, { held: true }) } }).tomorrow.kwh, full, full * 0.25); // hours when a full battery held the panels back do not count
  assert.equal(SC.skyWords(x.tomorrow).best, '9 AM to 3 PM'); assert.ok(look({ min: 900 }).today.left < full / 4);
});
test('forecast: battery likely full with much sun, not with little, and no claim without a fresh reading', () => {
  assert.equal(look().tomorrow.fill, 1); assert.equal(look({ more: { sky: skyOf(0.1) }, min: 1200, live: { soc: 30 } }).tomorrow.fill, 0);
  assert.equal(look({ more: { live: null } }).tomorrow.fill, null); assert.equal(look({ more: { capacity: null } }).tomorrow.fill, null); assert.equal(look({ more: { model: past(4) } }).tomorrow.fill, null);
  assert.ok(look({ more: { model: past(2) } }).missing); assert.equal(look({ more: { sky: null } }), null); assert.equal(look({ more: { sky: { days: {} } } }), null);
});
test('forecast: spare solar now is only what neither home, battery nor grid needs', () => {
  assert.equal(look({ min: 720 }).extraNow, null); near(look({ min: 720, live: { kw: { pv: 5, load: 1, buy: 0, feed: 2, chg: 2, dis: 0 } } }).extraNow, 2);
  const held = look({ min: 720, live: { soc: 100, kw: { pv: 1, load: 1, buy: 0, feed: 0, chg: 0, dis: 0 } } }); near(held.extraNow, sun(12) * 0.008 - 1, 0.01);
});

/* ---------- online ---------- */
test('bills and the budget are shared, encrypted, and only for the family', async t => {
  const r = await rig(t); await r.set(); const c = await r.login(), two = r.make(), H = { Cookie: c }, bill = { from: '2026-11-20', to: '2026-12-20', kwh: 321, pesos: 4333.5 };
  assert.equal((await r.post('/api/home', { budget: 5 })).status, 401); assert.equal((await r.post('/api/home', { budget: 5 }, { ...H, Origin: 'https://evil.example' })).status, 403);
  assert.deepEqual((await (await r.get('/api/status', c)).json()).book, { bills: [], budget: null });
  const j = await (await r.post('/api/home', { bill }, H)).json(); assert.equal(j.book.bills[0].rate, 13.5); await r.post('/api/home', { budget: 3000 }, H, two);
  const st = await (await r.get('/api/status', c)).json(); assert.equal(st.book.budget, 3000); assert.equal(st.book.bills.length, 1);
  assert.deepEqual((await (await r.post('/api/home', {}, { Authorization: 'Bearer ' + ENV.PAIR_KEY, Origin: '' })).json()).book, st.book); assert.equal((await r.post('/api/home', {}, { Authorization: 'Bearer x', Origin: '' })).status, 403);
  assert.ok(!r.store.files.book.body.toString('latin1').includes('4333'));
  for (const b of [{ bill }, { bill: 5 }, { budget: -1 }, { budget: 'x' }]) assert.equal((await r.post('/api/home', b, H)).status, 400, JSON.stringify(b));
  await r.post('/api/home', { bill: { ...bill, id: j.book.bills[0].id, kwh: 300 } }, H); await r.post('/api/home', { budget: null }, H);
  const e = (await (await r.get('/api/status', c)).json()).book; assert.equal(e.bills.length, 1); assert.equal(e.bills[0].rate, 14.445); assert.equal(e.budget, null);
  assert.equal((await (await r.post('/api/home', { remove: e.bills[0].id }, H)).json()).book.bills.length, 0); await r.done();
});
test('the weather is asked for a rough place only, every 3 hours at most, and may fail', async t => {
  const r = await rig(t); await r.set(); const c = await r.login(), asked = []; let bad = false;
  const weather = async u => { asked.push(u); if (bad) return { ok: false, status: 500 }; const time = [], v = []; for (const d of range('2026-12-27', 4)) for (let h = 0; h < 24; h++) { time.push(`${d}T${String(h).padStart(2, '0')}:00`); v.push(h * 10); } return { ok: true, json: async () => ({ hourly: { time, shortwave_radiation: v } }) }; };
  const s = r.make({ weather, env: { ...ENV, PLACE: '1.2,103.4' } }), sky = async () => { const j = (await (await r.get('/api/status', c, s)).json()).sky; await r.done(); return j; };
  const a = await sky(); assert.equal(a.days['2026-12-28'][9], 100); assert.match(asked[0], /latitude=1\.2&longitude=103\.4&/); // the value for 10:00 is the hour from 9 to 10
  for (let i = 0; i < 5; i++) { r.clock.now += 6e5; await sky(); } assert.equal(asked.length, 1);
  bad = true; r.clock.now += 3 * 36e5; assert.ok(await sky()); assert.equal(asked.length, 2); assert.ok(await sky()); assert.equal(asked.length, 2); // the old one stays, and it does not keep asking
  for (const PLACE of [undefined, '', '1.2345,103.4567', 'x']) { const q = r.make({ weather, cache: { get: async () => null, set: async () => {} }, env: { ...ENV, PLACE } }); assert.equal((await (await r.get('/api/status', c, q)).json()).sky, null); } assert.equal(asked.length, 2); await r.done();
});
test('budget, monthly summary and tomorrow’s sun are told at the right time, once', () => {
  const m = model(days('2026-11-28', 8)), dev = { wants: ['budget', 'month', 'sky'], low: 20, sent: {} }, at = s => Date.parse(s + '+08:00'), o = { live: null, model: m, since: T.since, rate: 10 };
  const run = (time, more) => due(dev, { ...o, ...more, now: at(time) });
  assert.equal(run('2026-12-05T14:20', { budget: 400 })[0].id, 'budget:over:2026-12'); assert.equal(run('2026-12-05T02:20', { budget: 400 }).length, 0); // not at night
  const s = run('2026-12-01T08:20'); assert.equal(s[0].id, '2026-11'); assert.match(s[0].title, /November: you saved ₱900/); assert.match(s[0].body, /₱300 instead of ₱1,200/); assert.equal(run('2026-12-02T08:20').length, 0);
  assert.equal(due({ ...dev, sent: { month: '2026-11' } }, { ...o, now: at('2026-12-01T14:20') }).length, 0); assert.equal(due(dev, { live: null, now: at('2026-12-01T08:20') }).length, 0);
  const eve = { model: past(), sky: skyOf(), since: DAYS[0], capacity: 16 }, w = run('2026-12-29T20:20', eve); assert.match(w[0].title, /Tomorrow: about \d+ kWh/); assert.match(w[0].body, /^About the usual sun\. Best time for big appliances: 9 AM to 3 PM\.$/); assert.equal(run('2026-12-29T14:20', eve).length, 0);
});
