// Run with: node --test
const test = require('node:test'), assert = require('node:assert');
globalThis.XLSX = require('../vendor/xlsx.full.min.js');
const SC = require('../js/core.js');
const HEAD = 'Time,PV(kWh),Energy purchase(kWh),Feed-in(kWh),Battery charge(kWh),Battery discharge(kWh),Load(kWh)';
const csv = (...rows) => new TextEncoder().encode('\ufeff' + rows.join('\n'));
const near = (a, b, tol = 1e-6) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);

test('overall report: one yearly row, plant name from file name', () => {
  const p = SC.readFile('Overall report_My House_20261228081723.csv', csv(HEAD, '2026,200,100,2,80,70,288'));
  assert.deepEqual(p.year, { 2026: { pv: 200, buy: 100, feed: 2, chg: 80, dis: 70, load: 288 } });
  assert.equal(p.site, 'My House');
});
test('xlsx with text cells and re-saved xlsx with numbers read the same', () => {
  for (const row of [['2026', '200', '100', '2', '80', '70', '288'], [2026, 200, 100, 2, 80, 70, 288]]) {
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet([HEAD.split(','), row]), 's');
    assert.equal(SC.readFile('a.xlsx', XLSX.write(wb, { type: 'array', bookType: 'xlsx' })).year['2026'].load, 288);
  }
});
test('time column spellings', () => {
  const k = (v, o) => { const t = SC.parseTime(v, o); return t && [t.level, t.key, t.min].filter(x => x != null).join(' '); };
  assert.equal(k('2026-12'), 'month 2026-12'); assert.equal(k('Dec-26'), 'month 2026-12'); assert.equal(k('12/2026'), 'month 2026-12');
  assert.equal(k('2026-12-05'), 'day 2026-12-05'); assert.equal(k('12/5/2026'), 'day 2026-12-05'); assert.equal(k('5/12/2026', { dmy: true }), 'day 2026-12-05');
  assert.equal(k(46361), 'day 2026-12-05'); assert.equal(k('2026-12-05 13:05:00'), 'reading 2026-12-05 785'); assert.equal(k('12/5/2026 1:05 PM'), 'reading 2026-12-05 785');
  assert.equal(k('Total'), null); assert.equal(k('2026-13'), null); assert.equal(k('2026-02-30'), null);
});
test('totals roll up, and the more complete source wins', () => {
  const y = SC.readFile('y.csv', csv(HEAD, '2026,200,100,2,80,70,288')), d = SC.readFile('d.csv', csv(HEAD, '2026-12-01,10,5,0,4,3,14', '2026-12-02,12,4,1,4,3,14', 'Total,22,9,1,8,6,28'));
  assert.equal(d.skipped, 1);
  let m = SC.Model({ year: y.year, day: d.day });
  assert.equal(m.get('month', '2026-12').pv, 22); assert.equal(m.get('year', '2026').pv, 200);
  m = SC.Model({ year: { 2026: { pv: 5, load: 5 } }, day: d.day });
  assert.equal(m.get('year', '2026').pv, 22);
});
test('split adds back up to home use and solar', () => {
  const r = { pv: 200, buy: 100, feed: 2, chg: 80, dis: 70, load: 288 }, s = SC.split(r);
  assert.deepEqual(s.home, [118, 70, 100]); assert.deepEqual(s.solar, [118, 80, 2]); near(s.selfPct, 188 / 288 * 100);
  assert.deepEqual(SC.money(r, 10, 5), { saved: 1890, spent: 1000 });
});
test('daily power readings integrate to kWh, with either grid sign', () => {
  for (const g of [1, -1]) {
    const rows = ['Time,PV power(W),Load power(W),Grid power(W),SOC(%)'];
    for (let h = 0; h < 24; h++) { const pv = h >= 8 && h <= 16 ? 2000 : 0; rows.push(`2026-12-05 ${String(h).padStart(2, '0')}:00,${pv},1000,${(1000 - pv) * g},50`); }
    const t = SC.readFile('d.csv', csv(...rows)).curves['2026-12-05'].total;
    near(t.load, 23); near(t.pv, 18); near(t.buy - t.feed, 5);
    assert.ok(t.buy > t.feed);
  }
});
test('kWh readings: running totals are not added up twice', () => {
  const run = SC.readFile('d.csv', csv(HEAD, ...[0, 1, 3, 6, 6].map((v, i) => `2026-12-05 ${10 + i}:00,${v},0,0,0,0,${v}`)));
  assert.equal(run.curves['2026-12-05'].total.pv, 6);
  const each = SC.readFile('d.csv', csv(HEAD, ...[1, 3, 2, 1, 0].map((v, i) => `2026-12-05 ${10 + i}:00,${v},0,0,0,0,${v}`)));
  assert.equal(each.curves['2026-12-05'].total.pv, 7);
});
test('unreadable files say why', () => {
  assert.throws(() => SC.readFile('x.csv', csv('Name,Age', 'Bo,3')), /No solar columns.*Name, Age/);
  assert.throws(() => SC.readFile('x.csv', csv(HEAD, 'soon,1,1,1,1,1,1')), /No dates recognised.*soon/);
  assert.throws(() => SC.readFile('x.csv', csv(HEAD, '08:00,1,1,1,1,1,1')), e => e.needsDate);
  assert.equal(Object.keys(SC.readFile('x.csv', csv(HEAD, '08:00,1,1,1,1,1,1'), { baseDate: '2026-12-05' }).curves)[0], '2026-12-05');
});
test('night load runs 6 PM to 6 AM across midnight; battery time is the first drop to 20%', () => {
  const day = (d, soc) => ['Time,Load(W),Grid(W),Battery level(%)', ...Array.from({ length: 288 }, (_, i) => `${d} ${String(i / 12 | 0).padStart(2, '0')}:${String(i % 12 * 5).padStart(2, '0')},${i >= 216 ? 2000 : i < 72 ? 1000 : 5000},0,${soc(i)}`)];
  const a = SC.readFile('a.csv', csv(...day('2026-12-05', i => (i < 120 ? 15 : 90)))), b = SC.readFile('b.csv', csv(...day('2026-12-06', i => (i < 30 ? 60 : 20))));
  const both = SC.Model({ curves: { ...a.curves, ...b.curves } }), n = both.night('2026-12-05');
  near(n.load, 18, 0.2); near(n.avg, 1.5, 0.02); assert.ok(n.complete);
  assert.deepEqual(both.batteryLow('2026-12-05', 20), { hit: true, key: '2026-12-06', min: 150 });
  const one = SC.Model({ curves: a.curves }), h = one.night('2026-12-05');
  assert.equal(h.complete, false); near(h.avg, 2, 0.01); assert.equal(one.batteryLow('2026-12-05', 20).hit, false);
  assert.equal(one.night('2026-12-04'), null);
  // readings missing overnight: say so instead of claiming it stayed charged
  const late = (soc) => SC.Model({ curves: { ...a.curves, '2026-12-06': { min: [555, 560], kw: {}, soc: [soc, soc], total: {} } } }).batteryLow('2026-12-05', 20);
  assert.deepEqual(late(60), { hit: false, gap: [1435, 555] });
  assert.deepEqual(late(20), { hit: true, key: '2026-12-06', min: 555, late: true });
});
test('a bad reading cannot change the pesos: Sungrow\'s own daily total wins', () => {
  const day = { '2026-12-26': { pv: 40, load: 50, buy: 10, feed: 0, chg: 9, dis: 8 }, '2026-12-27': { pv: 5, load: 6, buy: 1 } };
  const bad = { min: [0, 5], kw: {}, soc: null, total: { pv: 60, load: 90, buy: 30, feed: 1, chg: 9, dis: 8 } };
  const curves = { '2026-12-26': bad, '2026-12-27': bad };
  const live = SC.Model({ day, curves, official: day });
  assert.equal(SC.money(live.get('day', '2026-12-26'), 13.48).saved, 40 * 13.48);
  assert.equal(live.get('day', '2026-12-27').load, 6); assert.equal(live.get('day', '2026-12-27').feed, 1); // only what Sungrow left out comes from readings
  assert.equal(live.get('month', '2026-12').buy, 11);
  const files = SC.Model({ day, curves });
  assert.equal(files.get('day', '2026-12-26').load, 50); assert.equal(files.get('day', '2026-12-27').load, 90); // newest imported day may be half finished
});
