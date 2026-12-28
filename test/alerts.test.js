const test = require('node:test'), assert = require('node:assert');
const SC = require('../js/core.js'); require('../js/flow.js'); require('../js/alerts.js');
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);
const DAYS = ['2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25'], TODAY = '2026-12-26', SINCE = '2026-12-22';
/* A day of 5-minute readings up to `end`. f(minute) gives the figures that differ from a plain sunny day. */
function day(f = () => ({}), end = 1440) {
  const min = [], kw = { pv: [], load: [], buy: [], feed: [], chg: [], dis: [] }, soc = [];
  for (let m = 0; m < end; m += 5) {
    const sun = m >= 480 && m < 960, r = { pv: sun ? 6 : 0, load: 1, buy: 0, feed: 0, chg: sun ? 5 : 0, dis: sun ? 0 : 1, soc: 50, ...f(m) };
    min.push(m); for (const k of Object.keys(kw)) kw[k].push(r[k]); soc.push(r.soc);
  }
  return { min, kw, soc };
}
const model = (today, past = DAYS.map(() => day())) => SC.Model({ curves: { ...Object.fromEntries(past.map((c, i) => [DAYS[i], c])), [TODAY]: today } });
const live = (c, d = TODAY) => { const i = c.min.length - 1; return { day: d, min: c.min[i], at: SC.readingTime(d, c.min[i]), soc: c.soc[i], kw: Object.fromEntries(Object.keys(c.kw).map(f => [f, c.kw[f][i]])) }; };
const run = (c, o = {}) => { const l = live(c); return SC.alerts({ model: model(c, o.past), live: l, low: 20, now: l.at + (o.late || 0) * 6e4, since: SINCE, expect: true, ...o }); };
const kinds = a => a.map(x => x.kind).join();

test('a normal sunny day raises nothing', () => assert.equal(kinds(run(day(undefined, 1000))), ''));
test('battery alert: above the limit no, at and below it yes, with the time it got there', () => {
  const down = to => day(m => ({ soc: m >= 1270 ? to : 60, buy: m >= 1270 ? 1 : 0, dis: 0 }), 1325);
  assert.equal(kinds(run(down(21))), '');
  const at = run(down(20))[0]; assert.equal(at.title, 'Battery is at your 20% limit'); assert.equal(at.text, 'Since 9:10 PM. Your home is using the grid now.');
  assert.equal(run(down(12))[0].title, 'Battery is at 12%, below your 20% limit');
  assert.equal(kinds(run(down(20), { low: 15 })), '');
});
test('battery alert: after midnight it is still the same night, so a hidden alert stays hidden', () => {
  const eve = day(m => ({ soc: m >= 1270 ? 20 : 60 })), past = [day(), day(), day(), eve], early = day(() => ({ soc: 20, buy: 1 }), 185);
  const a = run(early, { past })[0]; assert.match(a.text, /^Since 9:10 PM yesterday\./); assert.equal(a.id, 'battery:2026-12-25');
});
test('battery alert: no time is claimed when readings are missing, and an old reading raises none', () => {
  const c = day(m => ({ soc: m >= 1270 ? 20 : 60 }), 1325), cut = i => c.min[i] < 1200 || c.min[i] >= 1290, pick = a => a.filter((_, i) => cut(i));
  const holed = { min: pick(c.min), kw: Object.fromEntries(Object.entries(c.kw).map(([k, v]) => [k, pick(v)])), soc: pick(c.soc) };
  assert.doesNotMatch(run(holed)[0].text, /Since/);
  assert.equal(kinds(run(c, { late: 16 })), '');
});
test('no reading: silent at 29 minutes, alert at 30, and it names the last reading', () => {
  const c = day(undefined, 1000);
  assert.equal(kinds(run(c, { late: 29 })), ''); const a = run(c, { late: 30 }); assert.equal(kinds(a), 'old'); assert.equal(a[0].title, 'No new reading since 4:35 PM');
  assert.equal(kinds(run(c, { late: 300, expect: false })), ''); // another message already says why
  const l = live(c); assert.match(SC.alerts({ model: model(c), live: null, low: 20, now: l.at + 864e5, since: SINCE, expect: true })[0].title, /4:35 PM on 2026-12-26/);
});
test('solar alert: 60% of usual is fine, less is not', () => {
  const at = kw => run(day(m => (m >= 480 && m < 960 ? { pv: kw } : {}), 965));
  assert.equal(kinds(at(3.6)), ''); const a = at(3.5)[0]; assert.equal(a.kind, 'solar');
  near(a.check.made, 28); near(a.check.usual, 48); near(a.check.hours, 8); assert.match(a.text, /28\.0 kWh .* 48\.0 kWh.*weather, dirty panels or a fault/);
  assert.equal(at(0)[0].kind, 'solar'); // panels making nothing at all
});
test('solar alert: a full battery holds the panels back, and that is not a fault', () => {
  const full = m => (m >= 660 && m < 960 ? { pv: 0.6, load: 0.6, chg: 0, soc: 100 } : {});
  const c = day(full, 965); assert.equal(kinds(run(c)), ''); near(SC.solarCheck(model(c), TODAY, SINCE).hours, 3); // only 8 to 11 AM is judged
  // full, but the battery has to help the home: the panels were free and still weak
  assert.equal(kinds(run(day(m => (m >= 480 && m < 960 ? { pv: 0.6, load: 2, chg: 0, dis: 1.4, soc: 99 } : {}), 965))), 'solar');
});
test('solar alert: waits for noon, 2 hours of readings and 3 earlier days', () => {
  const weak = end => day(m => (m >= 480 && m < 960 ? { pv: 1 } : {}), end);
  assert.equal(kinds(run(weak(700))), ''); assert.equal(kinds(run(weak(725))), 'solar');
  assert.equal(kinds(run(weak(725), { past: [day(), day()] })), '');
  assert.equal(SC.solarCheck(model(weak(565)), TODAY, SINCE), null);
  assert.equal(SC.solarCheck(model(weak(965)), TODAY, '2026-12-24'), null); // days before the system do not count
});
test('solar alert: before noon yesterday is still shown, under its own name', () => {
  const past = [day(), day(), day(), day(m => (m >= 480 && m < 960 ? { pv: 1 } : {}))], a = run(day(undefined, 485), { past });
  assert.equal(a[0].id, 'solar:2026-12-25'); assert.match(a[0].title, /yesterday/); assert.equal(kinds(run(day(undefined, 725), { past })), '');
});
test('missing power figures raise no solar alert', () => { const c = day(() => ({ pv: 0 }), 965); delete c.kw.chg; assert.equal(SC.solarCheck(model(c), TODAY, SINCE), null); });
