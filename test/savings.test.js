const test = require('node:test'), assert = require('node:assert');
const SC = require('../js/core.js'); require('../js/settings.js');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const O = { since: '2026-12-22', today: '2026-12-28', rate: 13.48, credit: null, cost: 300000, bill: 9000 };
const at = (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
const run = (day, o = {}, more = {}) => SC.savings(SC.Model({ day, official: day, ...more }), { ...O, ...o });

test('savings on a first week, checked by hand', () => {
  const r = run({ '2026-12-21': { load: 5, buy: 5, feed: 0 }, '2026-12-22': { load: 30, buy: 8, feed: 0.1 }, '2026-12-23': { load: 18.5, buy: 3, feed: 0.2 }, '2026-12-24': { load: 36, buy: 6, feed: 0.2 }, '2026-12-25': { load: 41, buy: 12, feed: 0.1 }, '2026-12-26': { load: 52, buy: 20, feed: 0 }, '2026-12-27': { load: 17, buy: 7, feed: 0.5 }, '2026-12-28': { load: 4.5, buy: 0.5, feed: 0.2 } });
  near(r.total, 142.5 * 13.48); near(r.today, 4 * 13.48); near(r.month, r.total);
  assert.equal(r.days, 7); assert.equal(r.fullDays, 6); assert.equal(r.missing, 0); // 21 Dec is not counted, today is not a full day
  near(r.payback, 142.5 * 13.48 / 300000); assert.equal(r.date, null);
  near(r.before, 9000 * 12 / 365); near(r.after, 56 * 13.48 / 6);
});
test('a day never saves less than zero, and missing days are reported', () => {
  const r = run({ '2026-12-23': { load: 5, buy: 8 }, '2026-12-25': { load: 10, buy: 2 } });
  near(r.total, 8 * 13.48); assert.equal(r.today, null); assert.equal(r.days, 2); assert.equal(r.missing, 4); // 22, 24, 26, 27; today may still come
});
test('export credit counts only with net metering', () => {
  const day = { '2026-12-22': { load: 10, buy: 4, feed: 5 } };
  near(run(day).total, 6 * 13.48); near(run(day, { credit: 6 }).total, 6 * 13.48 + 30); near(run(day, { credit: 6 }).after, 4 * 13.48 - 30);
});
test('payback date only after 30 full days, and never after it is paid', () => {
  const make = n => Object.fromEntries([...Array(n)].map((_, i) => [at('2026-12-22', i), { load: 20, buy: 10, feed: 0 }]));
  const o = n => ({ today: at('2026-12-22', n), rate: 10, cost: 10000 }); // 100 a day
  assert.equal(run(make(29), o(29)).date, null);
  assert.equal(run(make(30), o(30)).date, at(at('2026-12-22', 30), 70)); // 3,000 of 10,000 saved, 70 more days
  const done = run(make(30), { ...o(30), cost: 3000 }); assert.equal(done.date, null); assert.equal(done.payback, 1);
  assert.equal(run(make(30), { ...o(30), cost: null }).payback, null);
});
test('a past month with only its own total counts; the installation month alone does not', () => {
  const month = { '2026-12': { load: 100, buy: 50 }, '2027-01': { load: 900, buy: 300 } };
  const r = run({ '2027-02-01': { load: 10, buy: 4 } }, { today: '2027-02-02', rate: 10 }, { month });
  near(r.total, 6060); assert.equal(r.days, 32); near(r.month, 60); assert.equal(r.fullDays, 32);
});
test('no rate, no figures', () => {
  assert.equal(run({}, { rate: null }), null); assert.equal(run({}).days, 0); assert.equal(run({}).total, 0);
});
test('settings accept sensible numbers and explain the rest', () => {
  const v = (k, t) => SC.checkSetting(k, t);
  assert.deepEqual(v('rate', ' ₱13.48 '), { value: 13.48 }); assert.deepEqual(v('cost', '300,000'), { value: 300000 }); assert.deepEqual(v('capacity', '.5'), { value: 0.5 });
  for (const [k, t] of [['rate', ''], ['rate', '0'], ['rate', '-5'], ['rate', 'abc'], ['rate', '1e3'], ['low', '0'], ['low', '100'], ['low', ''], ['cost', '0'], ['bill', '12 thousand']]) assert.ok(v(k, t).error, k + ' ' + t);
  assert.deepEqual(v('bill', ''), { value: null }); assert.deepEqual(v('credit', '0'), { value: 0 });
});

test('bills: without solar is all home use, with solar only what was bought, month by month', () => {
  const day = { '2026-12-21': { load: 50, buy: 50 }, '2026-12-22': { load: 30, buy: 8, feed: 2 }, '2026-12-31': { load: 20, buy: 4, feed: 0 }, '2027-01-01': { load: 40, buy: 10, feed: 1 }, '2027-01-02': { load: 6, buy: 1, feed: 0 } };
  const m = SC.Model({ day, official: day }), o = { since: '2026-12-22', today: '2027-01-02', rate: 10, credit: null }, r = SC.bills(m, o);
  assert.deepEqual(r.months.map(x => [x.key, x.days, x.from, x.without, x.paid]), [['2026-12', 2, '2026-12-22', 500, 120], ['2027-01', 2, null, 460, 110]]); // the day before the system does not count
  assert.equal(r.usual.days, 3); near(r.usual.without, 900 / 3 * 365 / 12); near(r.usual.paid, 220 / 3 * 365 / 12); // today is not a full day
  assert.equal(SC.bills(m, { ...o, today: '2027-01-01' }).usual, null); assert.equal(SC.bills(m, { ...o, rate: null }), null);
  near(SC.bills(m, { ...o, credit: 5 }).months[0].paid, 110); near(SC.bills(m, { ...o, credit: 1000 }).months[0].paid, 0); // never below zero
});
test('bills: a month known only by its total counts, but not the month of installation', () => {
  const m = SC.Model({ month: { '2026-12': { load: 900, buy: 800 }, '2027-01': { load: 600, buy: 100 } } }), r = SC.bills(m, { since: '2026-12-22', today: '2027-02-05', rate: 10 });
  assert.deepEqual(r.months.map(x => [x.key, x.days, x.without, x.paid]), [['2027-01', 31, 6000, 1000]]); assert.equal(r.usual, null);
});
