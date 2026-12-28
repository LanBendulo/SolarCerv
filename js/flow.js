/* What the house is doing now, and what the battery will do tonight. Sums only: no page, no network.
   Power is in kW. The helper uses this file too, to log readings that do not add up. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const IDLE = 0.02; // under 20 W counts as nothing
  const FRESH_MIN = 15, STEP = 36e5 * 8; // Manila is UTC+8 all year
  const on = v => v != null && v >= IDLE;

  /* ---------- time, always Asia/Manila whatever this device is set to ---------- */
  const manila = ms => { const d = new Date(ms + STEP); return { day: d.toISOString().slice(0, 10), min: d.getUTCHours() * 60 + d.getUTCMinutes() }; };
  const readingTime = (day, min) => Date.parse(day + 'T00:00:00Z') - STEP + min * 6e4;
  const shiftDay = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * 864e5).toISOString().slice(0, 10);
  const clock = m => `${Math.floor(m / 60) % 12 || 12}:${String(m % 60).padStart(2, '0')} ${m % 1440 < 720 ? 'AM' : 'PM'}`;
  function ago(ms) {
    const m = Math.floor(ms / 6e4);
    if (m < 1) return 'just now';
    if (m < 60) return `${m} min ago`;
    const hr = Math.floor(m / 60);
    return hr < 24 ? `${hr} hr ago` : `${Math.floor(hr / 24)} day${hr < 48 ? '' : 's'} ago`;
  }
  const isFresh = (at, now) => at != null && now - at <= FRESH_MIN * 6e4;

  /* 341 -> ["341","W"], 6209 -> ["6.21","kW"]. Changes at 1,000 W. */
  function power(kw) {
    if (kw == null) return ['—', ''];
    const w = Math.round(kw * 1000);
    return Math.abs(w) < 1000 ? [String(w), 'W'] : [(w / 1000).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }), 'kW'];
  }

  /* ---------- where the power goes ---------- */
  const NEED = ['pv', 'load', 'buy', 'feed', 'chg', 'dis'];
  /* Sungrow gives six totals but not the power on each line. Solar goes to the home first, then the battery, then
     the grid. The battery covers what the home still needs, then the grid does; grid power left over charges the battery. */
  function flows(kw) {
    if (!kw || NEED.some(f => kw[f] == null)) return null;
    const v = {};
    for (const f of NEED) v[f] = on(kw[f]) ? kw[f] : 0;
    const take = (from, to) => { const x = Math.min(v[from], v[to]); v[from] -= x; v[to] -= x; return Math.round(x * 1000) / 1000; };
    return { solarHome: take('pv', 'load'), solarBattery: take('pv', 'chg'), solarGrid: take('pv', 'feed'), batteryHome: take('dis', 'load'), gridHome: take('buy', 'load'), gridBattery: take('buy', 'chg') };
  }
  /* Power in should be power out plus a little lost in the inverter. */
  function balance(kw) {
    if (!kw || NEED.some(f => kw[f] == null)) return null;
    const into = kw.pv + kw.buy + kw.dis, out = kw.load + kw.feed + kw.chg;
    return { in: into, out, ok: Math.abs(into - out) <= Math.max(0.3, into * 0.1) };
  }

  function describe(kw, soc, low) {
    const f = flows(kw);
    if (!f) return null;
    const share = v => v >= Math.max(IDLE, kw.load * 0.05);
    const src = [[f.solarHome, 'solar'], [f.batteryHome, 'battery'], [f.gridHome, 'the grid']].filter(x => share(x[0])).map(x => x[1]);
    const said = !src.length ? 'The home is using almost nothing' : 'Running on ' + (src.length > 2 ? 'solar, battery and the grid' : src.join(' and '));
    const more = [];
    if (on(kw.chg)) more.push(f.gridBattery > f.solarBattery ? 'battery charging from the grid' : 'battery charging');
    if (on(kw.feed)) more.push('sending extra to the grid');
    if (!on(kw.chg) && !on(kw.dis) && soc != null) {
      if (soc >= 99.5) more.push('battery full');
      else if (soc < 0.5) more.push('battery empty');
      else if (soc <= low) more.push(`battery at your ${low}% limit`);
    }
    return [said, ...more].join(', ');
  }
  /* Seconds for one pulse: less for more power. */
  const pulse = kw => Math.round(Math.max(1, 4.5 / Math.pow(1 + kw, 0.65)) * 100) / 100;

  /* ---------- tonight ---------- */
  const EVENING = 1080, MORNING = 1800, LOSS = 0.95;
  const median = a => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

  /* How much of the battery's rated energy really reached the home, from nights when it ran the home alone. */
  function delivered(model, days, capacity) {
    let kwh = 0, drop = 0, nights = 0;
    for (const d of days) {
      let e = 0, s = 0;
      [[d, 0], [shiftDay(d, 1), 1440]].forEach(([k, add]) => {
        const c = model.curve(k);
        if (!c || !c.soc) return;
        const at = (f, i) => (c.kw[f] ? c.kw[f][i] : null);
        const alone = i => c.soc[i] != null && at('load', i) != null && on(at('dis', i)) && !on(at('buy', i)) && !on(at('pv', i));
        for (let i = 1; i < c.min.length; i++) {
          const a = c.min[i - 1], b = c.min[i];
          if (a + add < EVENING || b + add > MORNING || b - a > 15 || !alone(i - 1) || !alone(i)) continue;
          e += (at('load', i - 1) + at('load', i)) / 2 * (b - a) / 60;
          s += c.soc[i - 1] - c.soc[i];
        }
      });
      if (s >= 10) { kwh += e; drop += s; nights++; }
    }
    if (nights < 3) return { factor: LOSS, nights: 0 };
    return { factor: Math.min(1, Math.max(0.7, kwh / (drop / 100 * capacity))), nights }; // never promise more than the battery's rating
  }

  /* o: {model, now, live, low, capacity, since}. Returns null, or {missing}, when it cannot be worked out honestly. */
  function tonight(o) {
    const { model, live, low, capacity } = o, t = manila(o.now);
    if (!(capacity > 0)) return { missing: 'Add the total battery capacity in Settings.' };
    const past = model.keys('day').filter(d => d >= (o.since || '') && d < t.day);
    const nights = past.map(d => [d, model.night(d)]).filter(x => x[1] && x[1].complete).slice(-14);
    if (nights.length < 3) return { missing: 'This needs at least 3 full nights of readings.' };
    const avg = nights.reduce((a, x) => a + x[1].load, 0) / nights.reduce((a, x) => a + x[1].hours, 0);
    const real = delivered(model, past.slice(-14), capacity);

    const fresh = !!live && live.soc != null && isFresh(live.at, o.now);
    const night = t.min >= EVENING || t.min < 360;
    let soc, from, typical = null, charging = false, days = 0;
    if (night) { // the battery's real level counts now
      if (!fresh) return { missing: 'This needs a fresh battery reading.' };
      soc = live.soc; from = live.min < 360 ? live.min + 1440 : live.min;
    } else {
      const six = past.slice(-7).map(d => {
        const c = model.curve(d);
        if (!c || !c.soc) return null;
        let best = -1;
        c.min.forEach((m, i) => { if (c.soc[i] != null && Math.abs(m - EVENING) <= 15 && (best < 0 || Math.abs(m - EVENING) < Math.abs(c.min[best] - EVENING))) best = i; });
        return best < 0 ? null : c.soc[best];
      }).filter(x => x != null);
      if (six.length < 3) return { missing: 'This needs the 6 PM battery level from at least 3 days.' };
      days = six.length; typical = Math.round(median(six)); // whole number, so the sum on screen can be checked by hand
      const f = fresh && (live.lines || flows(live.kw));
      charging = !!f && on(f.solarBattery); // charging from the grid does not count
      soc = charging ? Math.max(typical, live.soc) : typical;
      from = EVENING;
    }
    const energy = Math.max(0, capacity * (soc - low) / 100), use = energy * real.factor;
    const end = from + (avg > 0 ? use / avg * 60 : Infinity);
    return { soc, typical, days, expected: !night, charging, energy, avg, nights: nights.length, factor: real.factor, adjusted: real.nights, from, end, already: soc < low ? 'below' : soc <= low ? 'at' : null, lasts: end >= MORNING, at: end >= MORNING ? null : Math.round(end / 5) * 5 % 1440 };
  }

  Object.assign(SC, { IDLE, FRESH_MIN, manila, readingTime, clock, ago, isFresh, power, flows, balance, describe, pulse, tonight });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
