const test = require('node:test'), assert = require('node:assert');
const SC = require('../js/core.js'); require('../js/flow.js');
const kw = (pv, load, buy, feed, chg, dis) => ({ pv, load, buy, feed, chg, dis });
const lines = k => Object.fromEntries(Object.entries(SC.flows(k)).filter(x => x[1]));

test('power flow in each situation', () => {
  assert.deepEqual(lines(kw(6.4, 0.3, 0, 0, 5.9, 0)), { solarHome: 0.3, solarBattery: 5.9 }); // the rest is lost in the inverter
  assert.deepEqual(lines(kw(7.2, 0.9, 0, 2.1, 4, 0)), { solarHome: 0.9, solarBattery: 4, solarGrid: 2.1 });
  assert.deepEqual(lines(kw(0, 1.5, 0, 0, 0, 1.58)), { batteryHome: 1.5 });
  assert.deepEqual(lines(kw(0, 1.72, 1.74, 0, 0, 0.004)), { gridHome: 1.72 });
  assert.deepEqual(lines(kw(0.4, 1.9, 3.1, 0, 1.5, 0)), { solarHome: 0.4, gridHome: 1.5, gridBattery: 1.5 });
  assert.deepEqual(lines(kw(1, 3, 1.1, 0, 0, 1)), { solarHome: 1, batteryHome: 1, gridHome: 1 });
  assert.deepEqual(lines(kw(0.019, 0.019, 0.01, 0, 0, 0)), {}); // under 20 W is idle
});
test('missing figures give no lines instead of guesses', () => {
  assert.equal(SC.flows({ pv: 3, load: 1 }), null); assert.equal(SC.flows(null), null);
  assert.equal(SC.describe({ pv: 3, load: 1 }, 50, 20), null); assert.equal(SC.balance({ pv: 1 }), null);
});
test('status line in plain words', () => {
  const say = (k, soc) => SC.describe(k, soc, 20);
  assert.equal(say(kw(6.869, 0.341, 0, 0, 6.209, 0), 60), 'Running on solar, battery charging');
  assert.equal(say(kw(0, 1.5, 0, 0, 0, 1.58), 62), 'Running on battery');
  assert.equal(say(kw(0, 1.72, 1.74, 0, 0, 0), 20), 'Running on the grid, battery at your 20% limit');
  assert.equal(say(kw(0, 0.85, 0.86, 0, 0, 0), 0), 'Running on the grid, battery empty');
  assert.equal(say(kw(5.1, 1.2, 0, 3.7, 0, 0), 100), 'Running on solar, sending extra to the grid, battery full');
  assert.equal(say(kw(0.4, 1.9, 3.1, 0, 1.5, 0), 35), 'Running on solar and the grid, battery charging from the grid');
  assert.equal(say(kw(2, 2, 0.05, 0, 0, 0), 50), 'Running on solar'); // a 50 W trickle from the grid is not worth a mention
});
test('W and kW, balance, pulse speed', () => {
  assert.deepEqual([null, 0, 0.341, 0.9994, 0.9996, 6.209].map(v => SC.power(v).join(' ')), ['— ', '0 W', '341 W', '999 W', '1.00 kW', '6.21 kW']);
  assert.ok(SC.balance(kw(6.869, 0.341, 0, 0, 6.209, 0)).ok); // 319 W of 6,869 W lost in the inverter
  assert.ok(!SC.balance(kw(0, 1.32, 0, 0, 0, 0.48)).ok);
  assert.ok(SC.pulse(0.1) > SC.pulse(1) && SC.pulse(1) > SC.pulse(6));
});
test('Manila time on any device, and the age of a reading', () => {
  assert.deepEqual(SC.manila(Date.parse('2026-12-27T17:30:00Z')), { day: '2026-12-28', min: 90 });
  const at = SC.readingTime('2026-12-28', 555); assert.equal(new Date(at).toISOString(), '2026-12-28T01:15:00.000Z');
  assert.equal(SC.ago(130e3), '2 min ago'); assert.equal(SC.ago(3 * 36e5), '3 hr ago');
  assert.ok(SC.isFresh(at, at + 15 * 6e4)); assert.ok(!SC.isFresh(at, at + 16 * 6e4)); assert.ok(!SC.isFresh(null, at));
});

/* Days with a flat 1 kW night on battery, 10 kWh battery, `six` % at 6 PM. ratio: home kWh per rated kWh. */
function days(list, ratio = 1) {
  const curves = {};
  for (const [d, six] of list) {
    const c = { min: [], kw: { pv: [], load: [], buy: [], feed: [], chg: [], dis: [] }, soc: [], total: {} };
    for (let m = 0; m < 1440; m += 5) {
      const s = m >= 1080 ? six - (m - 1080) / 60 * 10 / ratio : m < 360 ? 20 : six, alone = m >= 1080 && s > 20;
      c.min.push(m); c.soc.push(Math.max(20, s));
      for (const [f, v] of Object.entries(kw(m >= 360 && m < 1080 ? 1 : 0, 1, alone || (m >= 360 && m < 1080) ? 0 : 1, 0, 0, alone ? 1 : 0))) c.kw[f].push(v);
    }
    curves[d] = c;
  }
  return SC.Model({ curves });
}
const D = ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25', '2026-12-26'];
const T = (time, model, o = {}) => {
  const now = Date.parse(`2026-12-26T${time}:00+08:00`), min = +time.slice(0, 2) * 60 + +time.slice(3);
  return SC.tonight({ model, now, low: 20, capacity: 10, since: '2026-12-22', live: o.live === undefined ? { at: now - (o.age || 0) * 6e4, day: '2026-12-26', min, soc: o.soc, kw: o.kw || kw(0, 1, 0, 0, 0, 1) } : o.live });
};
test('tonight, before 6 PM: uses the usual 6 PM level, not the level now', () => {
  const m = days(D.map((d, i) => [d, [10, 60, 70, 80, 90, 0][i]])); // 21 Dec is before the first full day
  const r = T('09:00', m, { soc: 30 });
  assert.equal(r.soc, 75); assert.equal(r.typical, 75); assert.equal(r.days, 4); assert.equal(r.charging, false);
  assert.ok(Math.abs(r.energy - 5.5) < 1e-9); assert.ok(Math.abs(r.avg - 1) < 0.01);
  const sun = kw(5, 1, 0, 0, 3.8, 0);
  assert.equal(T('09:00', m, { soc: 30, kw: sun }).soc, 75); // charging, still below the usual level
  assert.equal(T('15:00', m, { soc: 95, kw: sun }).soc, 95); assert.equal(T('15:00', m, { soc: 95, kw: sun }).charging, true); // charging and already above it
  assert.equal(T('15:00', m, { soc: 95 }).soc, 75); // not charging: may be used before 6 PM
  assert.equal(T('15:00', m, { soc: 95, kw: kw(0.4, 1, 3, 0, 2, 0) }).charging, false); // charging from the grid is not solar
  assert.equal(T('15:00', m, { soc: 95, kw: sun, age: 40 }).soc, 75); // an old reading is not used
});
test('tonight, from 6 PM: uses the latest reading', () => {
  const m = days(D.map(d => [d, 70]));
  const r = T('21:00', m, { soc: 50 }); // 3 kWh at 1 kW
  assert.equal(r.soc, 50); assert.equal(r.expected, false); assert.equal(r.lasts, false); assert.ok(Math.abs(r.at - 0) <= 5 || r.at >= 1435);
  assert.equal(T('02:00', m, { soc: 70 }).lasts, true); assert.equal(T('02:00', m, { soc: 40 }).at, 240);
  assert.equal(T('21:00', m, { soc: 20 }).already, 'at'); assert.equal(T('21:00', m, { soc: 5 }).already, 'below'); assert.equal(T('21:00', m, { soc: 5 }).energy, 0);
  assert.match(T('21:00', m, { soc: 50, age: 16 }).missing, /fresh/); assert.match(T('21:00', m, { live: null }).missing, /fresh/);
});
test('tonight: 10 kWh at 100% leaves 8 kWh; hidden without enough data', () => {
  const m = days(D.map(d => [d, 70]));
  const r = SC.tonight({ model: m, now: Date.parse('2026-12-26T18:00:00+08:00'), low: 20, capacity: 10, since: '2026-12-22', live: { at: Date.parse('2026-12-26T18:00:00+08:00'), min: 1080, soc: 100, kw: kw(0, 1, 0, 0, 0, 1) } });
  assert.ok(Math.abs(r.energy - 8) < 1e-9);
  assert.match(T('09:00', days(D.slice(3).map(d => [d, 70])), { soc: 50 }).missing, /3 full nights/);
  assert.match(SC.tonight({ model: m, now: Date.now(), low: 20, capacity: null }).missing, /capacity/);
});
test('tonight: 5% losses at first, then what real nights show, never above the rating', () => {
  const f = (ratio, n) => T('09:00', days(D.slice(5 - n, 5).concat('2026-12-26').map(d => [d, 70]), ratio), { soc: 50 });
  assert.ok(Math.abs(f(0.9, 4).factor - 0.9) < 0.01); assert.equal(f(0.9, 4).adjusted, 4);
  assert.equal(f(1.2, 4).factor, 1);
  const noBattery = SC.Model({ curves: Object.fromEntries(D.map(d => [d, { min: [...Array(288).keys()].map(i => i * 5), kw: { load: Array(288).fill(1), pv: Array(288).fill(0), buy: Array(288).fill(1), dis: Array(288).fill(0) }, soc: Array(288).fill(60), total: {} }])) });
  assert.equal(T('09:00', noBattery, { soc: 50 }).factor, 0.95);
});
