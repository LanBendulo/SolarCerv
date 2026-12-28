/* What the sun will bring. Sums only: no page, no network. The weather service gives the sunlight for each hour, past and
   coming; the past hours show how much these panels make of it. sky: {at, days: {day: [24 hourly W/m²]}}, where hour 9 is
   the average from 9 to 10 AM. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const FROM = 5, TO = 19, MIN_DAYS = 3, MIN_USE = 5, KEEP = 0.95, EXTRA = 0.5; // KEEP: what is left after charging or discharging. EXTRA: kW worth mentioning
  const shift = (d, n) => new Date(Date.parse(d + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const inHour = (c, h) => c.min.map((m, i) => i).filter(i => c.min[i] >= h * 60 && c.min[i] < h * 60 + 60);
  const mean = v => v.reduce((a, b) => a + b, 0) / v.length;

  /* kW of solar for each W/m² of sunlight, from hours when nothing held the panels back. Null until 3 days can be compared. */
  function yieldOf(model, sky, since, today) {
    let kw = 0, sun = 0, days = 0, top = 0;
    for (const d of Object.keys(sky.days).filter(d => d >= (since || '') && d < today).sort().slice(-14)) {
      const c = model.curve(d);
      if (!c || !c.kw.pv) continue;
      let hours = 0;
      for (let h = FROM; h < TO; h++) {
        const at = inHour(c, h), w = sky.days[d][h];
        if (at.length < 10 || !(w >= 50) || !at.every(i => SC.heldBack(c, i) === false)) continue;
        const v = mean(at.map(i => c.kw.pv[i]));
        kw += v; sun += w; top = Math.max(top, v); hours++;
      }
      if (hours >= 3) days++;
    }
    return days >= MIN_DAYS && sun > 0 && kw > 0 ? { k: kw / sun, top, days } : null;
  }
  /* What the home really used, kW for each hour, on up to 7 full days. */
  function realUse(model, since, today) {
    const past = model.keys('day').filter(d => d >= (since || '') && d < today && model.settled(d) && model.curve(d) && model.curve(d).kw.load).slice(-7), list = [];
    for (const d of past) {
      const c = model.curve(d), v = Array.from({ length: 24 }, (_, h) => { const x = inHour(c, h).map(i => c.kw.load[i]).filter(q => q != null); return x.length ? mean(x) : null; });
      if (v.every(x => x != null)) list.push(v);
    }
    return list.length >= MIN_USE ? list : null;
  }

  /* o: {model, sky, live, now, since, low, capacity}. Returns null or {missing} when it cannot be worked out honestly, else
     {today, tomorrow, extraNow, days}: each day {day, hours, kwh, left, sun, best, fill}.
     hours: kWh for each hour. kwh: what the panels could make in all. sun: against the last days, 1 is the same. best: {from, to}, the hours with the strongest sun.
     fill: how likely the battery gets full, 0 to 1: the share of the last days of real use on which this much sun would fill it.
     How much the home uses differs a lot from day to day, so no time is given. */
  function outlook(o) {
    const { model, sky, live, now, low, capacity } = o, t = SC.manila(now), next = shift(t.day, 1);
    if (!sky || !sky.days || !sky.days[t.day] || !sky.days[next]) return null;
    const y = yieldOf(model, sky, o.since, t.day);
    if (!y) return { missing: 'The forecast starts after 3 full days with solar.' };
    const solar = (d, h) => Math.min((sky.days[d][h] || 0) * y.k, y.top * 1.1), sum = a => a.reduce((x, z) => x + z, 0), hours = [...Array(24).keys()];
    const past = Object.keys(sky.days).filter(d => d < t.day).sort().slice(-14).map(d => sum(sky.days[d])), usual = past.length ? mean(past) : null, hour = Math.floor(t.min / 60), rest = 1 - (t.min % 60) / 60;
    const strongest = d => { // the hours around the peak with at least three quarters of its power
      const v = hours.map(h => solar(d, h)), peak = Math.max(...v);
      if (peak < 0.5) return null;
      let from = v.indexOf(peak), to = from; while (v[from - 1] >= peak * 0.75) from--; while (v[to + 1] >= peak * 0.75) to++;
      return { from: from * 60, to: (to + 1) * 60 };
    };
    const day = d => ({ day: d, hours: hours.map(h => solar(d, h)), kwh: sum(hours.map(h => solar(d, h))), left: null, sun: usual ? sum(sky.days[d]) / usual : null, best: strongest(d), fill: null });
    const out = { today: day(t.day), tomorrow: day(next), extraNow: null, days: y.days };
    out.today.left = sum(hours.map(h => (h < hour ? 0 : solar(t.day, h) * (h === hour ? rest : 1))));

    const fresh = !!live && live.soc != null && SC.isFresh(live.at, now), use = capacity > 0 && fresh ? realUse(model, o.since, t.day) : null;
    if (use) { // hour by hour from the battery's level now: solar runs the home first, then charges
      const full = [0, 0], floor = Math.min(low, live.soc);
      for (const load of use) {
        let soc = live.soc;
        [out.today, out.tomorrow].forEach((x, i) => {
          let top = i ? 0 : soc;
          for (let h = i ? 0 : hour; h < 24; h++) {
            const net = (solar(x.day, h) - load[h]) * (!i && h === hour ? rest : 1);
            soc = Math.max(floor, Math.min(100, soc + net * (net > 0 ? KEEP : 1 / KEEP) / capacity * 100)); top = Math.max(top, soc);
          }
          if (top >= 98) full[i]++;
        });
      }
      out.today.fill = full[0] / use.length; out.tomorrow.fill = full[1] / use.length;
    }
    if (fresh) { // power that could be used right now without touching the grid or the battery
      const k = live.kw, c = { kw: Object.fromEntries(Object.keys(k).map(f => [f, [k[f]]])), soc: [live.soc] };
      const extra = (k.feed || 0) + (SC.heldBack(c, 0) ? Math.max(0, solar(t.day, hour) - k.pv) : 0);
      if (extra >= EXTRA) out.extraNow = extra;
    }
    return out;
  }
  /* The same words on the screen, in notifications and for Sol. */
  const hr = m => SC.clock(m % 1440).replace(':00', '');
  const skyWords = d => ({
    sun: d.sun == null ? '' : d.sun > 1.1 ? 'more sun than usual' : d.sun < 0.9 ? 'less sun than usual' : 'about the usual sun',
    fill: d.fill == null ? '' : d.fill >= 0.8 ? 'The battery should get full' : d.fill <= 0.2 ? 'The battery will probably not get full' : 'Whether the battery gets full depends on how much power you use',
    best: d.best ? `${hr(d.best.from)} to ${hr(d.best.to)}` : '' });
  Object.assign(SC, { outlook, skyWords });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
