/* Invented figures, used only by "Try it with sample data". Never saved. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  SC.demo = function () {
    let seed = 42;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const out = { year: {}, month: {}, day: {}, curves: {} };
    const start = Date.UTC(2025, 8, 1), days = 122, step = 15;
    let soc = 5;
    for (let d = 0; d < days; d++) {
      const key = new Date(start + d * 864e5).toISOString().slice(0, 10);
      const sun = 0.35 + 0.65 * Math.sqrt(rnd()), busy = 0.8 + rnd() * 0.5;
      const c = { min: [], kw: { pv: [], load: [], buy: [], feed: [], chg: [], dis: [] }, soc: [], total: {} };
      for (let m = 0; m < 1440; m += step) {
        const hr = m / 60, up = hr > 5.6 && hr < 17.8 ? Math.pow(Math.sin((hr - 5.6) / 12.2 * Math.PI), 1.3) : 0;
        const pv = 4.6 * up * sun * (0.8 + rnd() * 0.2);
        const load = busy * (0.35 + 0.25 * rnd() + 0.9 * Math.exp(-((hr - 19.5) ** 2) / 5) + 0.45 * Math.exp(-((hr - 7) ** 2) / 2) + (hr > 21 || hr < 5 ? 0.45 : 0));
        const net = pv - load, k = step / 60;
        const chg = net > 0 ? Math.min(net, 2.5, (10 - soc) / k) : 0, dis = net < 0 ? Math.min(-net, 2.5, (soc - 1) / k) : 0;
        soc += (chg * 0.95 - dis) * k;
        c.min.push(m); c.soc.push(Math.round(soc * 10));
        const v = { pv, load, chg, dis, feed: Math.max(net - chg, 0), buy: Math.max(-net - dis, 0) };
        for (const f of SC.FIELDS) c.kw[f].push(+v[f].toFixed(3));
      }
      for (const f of SC.FIELDS) c.total[f] = c.kw[f].reduce((a, v) => a + v, 0) * step / 60;
      out.day[key] = Object.assign({}, c.total);
      out.curves[key] = c;
    }
    // One moment of the last day, so the Home screen has something to show.
    const day = Object.keys(out.curves).pop(), c = out.curves[day], i = c.min.indexOf(630), total = {};
    for (const f of SC.FIELDS) total[f] = c.kw[f].slice(0, i).reduce((a, v) => a + v, 0) * step / 60;
    out.live = { at: SC.readingTime(day, 630), day, min: 630, soc: c.soc[i], kw: Object.fromEntries(SC.FIELDS.map(f => [f, c.kw[f][i]])), total, lines: null };
    return out;
  };
})(globalThis);
