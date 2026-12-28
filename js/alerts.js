/* What needs attention right now. Sums only: no page, no network. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const OLD_MIN = 30; // no reading for this long is an alert
  const LOW_SUN = 0.6, SUN_FROM = 480, SUN_TO = 960, SLOT = 30, MIN_SLOTS = 4, MIN_DAYS = 3, JUDGE_AT = 720;
  const dayBefore = d => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);

  /* The inverter holds the panels back when the battery is full and the home needs little: solar then only matches
     home use. That is normal, so those readings say nothing about the panels. Null when a figure is missing. */
  function heldBack(c, i) {
    const v = f => (c.kw[f] ? c.kw[f][i] : null), soc = c.soc ? c.soc[i] : null;
    if (soc == null || ['pv', 'buy', 'chg', 'dis'].some(f => v(f) == null)) return null;
    return soc >= 90 && v('dis') < 0.1 && v('buy') < 0.1 && (v('chg') < 0.1 || soc >= 97);
  }
  /* Average solar kW in each half hour from 8 AM to 4 PM, from the readings when the panels were free to work. */
  function freeSun(c) {
    const out = {};
    if (!c || !c.kw.pv) return out;
    c.min.forEach((m, i) => { if (m >= SUN_FROM && m < SUN_TO && heldBack(c, i) === false) (out[Math.floor(m / SLOT)] = out[Math.floor(m / SLOT)] || []).push(c.kw.pv[i]); });
    for (const k of Object.keys(out)) { if (out[k].length < 3) delete out[k]; else out[k] = out[k].reduce((a, b) => a + b, 0) / out[k].length; }
    return out;
  }
  /* One day against the same half hours of up to 7 days before it. Null when there is not enough to compare. */
  function solarCheck(model, day, since) {
    const mine = freeSun(model.curve(day)), past = model.keys('day').filter(d => d >= (since || '') && d < day).slice(-7).map(d => freeSun(model.curve(d)));
    let made = 0, usual = 0, slots = 0, days = Infinity;
    for (const k of Object.keys(mine)) {
      const v = past.map(p => p[k]).filter(x => x != null);
      if (v.length < MIN_DAYS) continue;
      made += mine[k] * SLOT / 60; usual += v.reduce((a, b) => a + b, 0) / v.length * SLOT / 60; slots++; days = Math.min(days, v.length);
    }
    if (slots < MIN_SLOTS || !(usual > 0)) return null;
    return { day, made, usual, hours: slots * SLOT / 60, share: made / usual, low: made / usual < LOW_SUN };
  }

  /* When the battery came down to the limit and stayed there. Null when readings are missing around that moment. */
  function lowSince(model, live, low) {
    const list = [];
    for (const [d, add] of [[dayBefore(live.day), -1440], [live.day, 0]]) {
      const c = model.curve(d);
      if (c && c.soc) c.min.forEach((m, i) => { if (c.soc[i] != null && m + add <= live.min) list.push([m + add, c.soc[i]]); });
    }
    let i = list.length - 1;
    if (i < 0 || list[i][1] > low) return null;
    while (i > 0 && list[i - 1][1] <= low && list[i][0] - list[i - 1][0] <= 30) i--;
    return i > 0 && list[i - 1][1] > low && list[i][0] - list[i - 1][0] <= 30 ? list[i][0] : null; // minutes; below 0 is yesterday
  }
  /* The newest reading there is, live or from an earlier run. */
  function lastReading(model, live) {
    if (live) return live.at;
    const d = model.keys('day').filter(k => model.curve(k) && model.curve(k).min.length).slice(-1)[0];
    return d ? SC.readingTime(d, model.curve(d).min.slice(-1)[0]) : null;
  }

  /* o: {model, live, low, now, since, sample, expect, budget}. budget: from SC.budget, when one is set. expect: readings should be arriving.
     Returns [{id, kind, title, text, check}], most urgent first. id changes with the event, so hiding one does not hide the next. */
  function alerts(o) {
    const { model, live, low, now } = o, t = SC.manila(now), out = [];
    const at = o.expect ? lastReading(model, live) : null;
    if (!o.sample && at != null && now - at >= OLD_MIN * 6e4) {
      const r = SC.manila(at), when = r.day === t.day ? SC.clock(r.min) : `${SC.clock(r.min)} on ${r.day}`;
      out.push({ id: 'old', kind: 'old', title: `No new reading since ${when}`, text: 'Check that the inverter’s Wi-Fi logger has power and that the internet at home is working. This clears by itself when readings return.' });
    }
    if (live && live.soc != null && live.soc <= low && (o.sample || SC.isFresh(live.at, now))) {
      const m = lowSince(model, live, low), pct = Math.round(live.soc), k = live.kw || {};
      out.push({ id: 'battery:' + (live.min < 720 ? dayBefore(live.day) : live.day), kind: 'battery', title: live.soc < low ? `Battery is at ${pct}%, below your ${low}% limit` : `Battery is at your ${low}% limit`,
        text: [m == null ? '' : `Since ${SC.clock((m + 1440) % 1440)}${m < 0 ? ' yesterday' : ''}.`, k.chg >= SC.IDLE ? 'It is charging again.' : k.buy >= SC.IDLE ? 'Your home is using the grid now.' : ''].filter(Boolean).join(' ') });
    }
    // Judged from noon. Before that, yesterday's result is still the latest one.
    const c = t.min >= JUDGE_AT ? solarCheck(model, t.day, o.since) : dayBefore(t.day) >= (o.since || '') ? solarCheck(model, dayBefore(t.day), o.since) : null;
    if (c && c.low) out.push({ id: 'solar:' + c.day, kind: 'solar', check: c, title: c.day === t.day ? 'Solar is well below your recent days' : 'Solar was well below your recent days yesterday',
      text: `It made ${c.made.toFixed(1)} kWh in hours that usually give ${c.usual.toFixed(1)} kWh. It may be the weather, dirty panels or a fault. If it stays low on a sunny day, have the system checked.` });
    const b = o.budget;
    if (b && (b.over || b.likely)) out.push({ id: `budget:${b.over ? 'over' : 'likely'}:${b.month}`, kind: 'budget', title: b.over ? 'You are over your grid budget' : 'You may go over your grid budget',
      text: `${b.say(b.spent)} of ${b.say(b.budget)} so far this month.${b.expected != null && !b.over ? ` At this pace it ends near ${b.say(b.expected)}.` : ''}` });
    return out;
  }

  Object.assign(SC, { heldBack, OLD_MIN, LOW_SUN, solarCheck, lowSince, alerts });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
