const test = require('node:test'), assert = require('node:assert');
const SC = require('../js/core.js');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const O = { since: '2026-12-22', today: '2026-12-28' };
const model = (day, more = {}) => SC.Model({ day, official: day, ...more });
const WEEK = { '2026-12-21': { pv: 0, load: 5, buy: 1 }, '2026-12-22': { pv: 25, load: 30, buy: 8 }, '2026-12-23': { pv: 31, load: 18.5, buy: 3 }, '2026-12-24': { pv: 33, load: 36, buy: 6 }, '2026-12-25': { pv: 34, load: 41, buy: 12 }, '2026-12-26': { pv: 36, load: 52, buy: 20 }, '2026-12-27': { pv: 32, load: 17, buy: 7 }, '2026-12-28': { pv: 99, load: 99, buy: 0 } };

test('the period before, across month and year ends', () => {
  assert.equal(SC.before('day', '2027-01-01'), '2026-12-31'); assert.equal(SC.before('day', '2028-03-01'), '2028-02-29');
  assert.equal(SC.before('month', '2027-01'), '2026-12'); assert.equal(SC.before('month', '2026-12'), '2026-11'); assert.equal(SC.before('year', '2027'), '2026');
});
test('records rank full days only: not today, not the installation day', () => {
  const r = SC.records(model(WEEK), O);
  assert.equal(r.days, 6);
  assert.deepEqual(r.solar.map(x => x.key), ['2026-12-26', '2026-12-25', '2026-12-24']); near(r.solar[0].value, 36);
  assert.deepEqual(r.home.map(x => x.key), ['2026-12-26', '2026-12-25', '2026-12-24']); near(r.home[0].value, 52);
  assert.deepEqual(r.grid.map(x => x.key), ['2026-12-23', '2026-12-24', '2026-12-27']); near(r.grid[0].value, 3);
});
test('records: a tie goes to the earlier day, and missing figures are skipped, not zero', () => {
  const r = SC.records(model({ '2026-12-22': { pv: 10, load: 5 }, '2026-12-23': { pv: 10, load: 6, buy: 3 } }), O);
  assert.equal(r.solar[0].key, '2026-12-22'); assert.deepEqual(r.grid.map(x => x.key), ['2026-12-23']);
  const none = SC.records(model({ '2026-12-28': { pv: 1, load: 1, buy: 1 } }), O); assert.equal(none.days, 0); assert.equal(none.solar.length, 0);
});
test('the newest imported day may be half a day, so it waits for the next one', () => {
  const day = { '2026-12-25': { pv: 5 }, '2026-12-26': { pv: 9 } }, m = SC.Model({ day });
  assert.equal(m.settled('2026-12-25'), true); assert.equal(m.settled('2026-12-26'), false);
  assert.equal(SC.records(m, O).solar[0].key, '2026-12-25');
});
test('per day averages leave out today and the days before the system', () => {
  const p = SC.perDay(model(WEEK), 'month', '2026-12', O);
  assert.equal(p.days, 6); near(p.rec.load, 194.5 / 6); near(p.rec.buy, 56 / 6);
  assert.deepEqual(SC.perDay(model(WEEK), 'year', '2026', O), p);
  near(SC.perDay(model(WEEK), 'day', '2026-12-26', O).rec.pv, 36);
  assert.equal(SC.perDay(model(WEEK), 'day', '2026-12-28', O), null); assert.equal(SC.perDay(model(WEEK), 'day', '2026-12-21', O), null);
  assert.equal(SC.perDay(model(WEEK), 'month', '2026-11', O), null);
});
test('a month with only its own total is spread over its days, but not the month of installation', () => {
  const m = SC.Model({ month: { '2026-12': { pv: 310 }, '2027-01': { pv: 1240 }, '2027-02': { pv: 840 } } }), o = { since: '2026-12-22', today: '2027-03-05' };
  const y = SC.perDay(m, 'year', '2027', o); assert.equal(y.days, 59); near(y.rec.pv, 2080 / 59);
  near(SC.perDay(m, 'month', '2027-01', o).rec.pv, 40); assert.equal(SC.perDay(m, 'month', '2026-12', o), null);
});

/* A day of readings every 5 minutes; load(min) and soc(min) say what they were. */
const day = (load, soc, buy = () => 0) => { const min = [...Array(288)].map((_, i) => i * 5); return { min, kw: { load: min.map(load), buy: min.map(buy) }, soc: min.map(soc) }; };
test('usual is the average of up to 7 full nights before, never the night itself', () => {
  const at = n => new Date(Date.parse('2026-12-22') + n * 864e5).toISOString().slice(0, 10), curves = {};
  for (let i = 0; i < 10; i++) curves[at(i)] = day(() => i + 1, m => (m < 720 ? 10 : m < 1200 + i * 10 ? 80 : 15), () => 0.5);
  const m = SC.Model({ curves }), o = { since: '2026-12-22', low: 20 }, r = SC.compareNight(m, at(8), o);
  assert.equal(r.nights, 7); // nights 1 to 7; night i is i+1 kW until midnight, then i+2
  const mean = [1, 2, 3, 4, 5, 6, 7].reduce((a, i) => a + m.night(at(i)).load, 0) / 7;
  near(r.load, mean); assert.ok(Math.abs(r.load - 12 * 5.5) < 0.5); assert.ok(Math.abs(r.bought - 6) < 1e-6);
  assert.equal(r.lows, 7); assert.equal(r.low, 1240); // the middle one, night 4: 8:40 PM
  assert.equal(SC.compareNight(m, at(0), o), null); assert.equal(SC.compareNight(m, at(1), { since: at(1), low: 20 }), null);
});
test('a night that ends early is not part of usual', () => {
  const full = day(() => 1, () => 50), cut = day(() => 9, () => 50), short = { min: cut.min.slice(0, 250), kw: { load: cut.kw.load.slice(0, 250), buy: cut.kw.buy.slice(0, 250) }, soc: cut.soc.slice(0, 250) };
  const m = SC.Model({ curves: { '2026-12-22': full, '2026-12-23': full, '2026-12-25': short, '2026-12-27': full } });
  assert.equal(m.night('2026-12-25').complete, false);
  const r = SC.compareNight(m, '2026-12-27', { since: '2026-12-22', low: 20 }); assert.equal(r.nights, 1); near(r.load, 12); assert.equal(r.low, null);
});
