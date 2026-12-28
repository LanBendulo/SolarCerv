/* What Sol knows. Sums only: no page, no network. The figures are the same ones the screens show, from the same functions.
   The page uses `answers` for the common questions. The online version gives `facts` and `addUp` to the AI. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], WEEK = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  const NAMES = { pv: 'solar', load: 'homeUse', buy: 'bought', feed: 'sentToGrid', chg: 'intoBattery', dis: 'outOfBattery' };
  const round = (v, d = 2) => (v == null ? null : Math.round(v * 10 ** d) / 10 ** d);
  const yesterday = d => new Date(Date.parse(d + 'T00:00:00Z') - 864e5).toISOString().slice(0, 10);
  const nice = d => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}`;
  const weekday = d => WEEK[new Date(d + 'T00:00:00Z').getUTCDay()];
  const many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

  /* o: {model, live, now, since, rate, credit, low, capacity, cost, bill, lost}. Everything below starts from this. */
  function base(o) {
    const t = SC.manila(o.now), since = o.since || '', span = { since, today: t.day, low: o.low }, all = Object.assign({}, o, span);
    return { t, since, span, all, fresh: !!o.live && !o.lost && SC.isFresh(o.live.at, o.now), days: o.model.keys('day').filter(d => d >= since && d <= t.day) };
  }
  const cost = (r, o, d) => SC.money(r, SC.rateOn(o, d), o.credit); // at the price of day d

  /* ---------- the common questions, answered on the spot ---------- */
  const ASK = [
    ['now', 'What is powering the house now?'], ['tonight', 'Will the battery last tonight?'], ['sun', 'How much sun is coming?'], ['yesterday', 'How much did we use yesterday?'], ['saved', 'How much have we saved?'],
    ['bill', 'What is our bill this month?'], ['low', 'When did the battery run low?'], ['payback', 'When will solar pay for itself?']];
  /* Returns the answer as text, or a plain reason why there is none. Never a guess. */
  function answer(id, o) {
    const { model, live } = o, b = base(o), { t } = b, cash = v => (o.currency || '₱') + v.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
    const kwh = v => v.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 }) + ' kWh', w = v => SC.power(v).join(' '), w0 = v => `${v.toFixed(1)} kW`;
    if (id === 'now') {
      const say = live && SC.describe(live.kw, live.soc, o.low);
      if (!say) return 'I have no complete live reading right now, so I can’t tell.';
      const k = live.kw, when = live.day === t.day ? SC.clock(live.min) : `${SC.clock(live.min)} on ${nice(live.day)}`;
      return [b.fresh ? `${say}.` : `My last reading is old, from ${when}. It said: ${say}.`, `- Solar: ${w(k.pv)}`, `- Home use: ${w(k.load)}`, k.buy >= SC.IDLE && `- Bought from the grid: ${w(k.buy)}`, live.soc != null && `- Battery: ${Math.round(live.soc)}%`, b.fresh && `Read at ${when}.`].filter(Boolean).join('\n');
    }
    if (id === 'tonight') {
      const e = SC.tonight({ model, now: o.now, live: o.lost ? null : live, low: o.low, capacity: o.capacity, since: b.since });
      if (e.missing) return `I can’t work that out yet. ${e.missing}`;
      const from = e.expected ? `This expects about ${Math.round(e.soc)}% at 6 PM` : `This starts from the ${Math.round(e.soc)}% it has now`;
      return `${e.already ? `The battery is already ${e.already} your ${o.low}% limit.` : e.lasts ? 'Yes, it should last until 6 AM.' : `Not all night. It should reach ${o.low}% around ${SC.clock(e.at)}.`}\n${from}, and your usual night use of ${w(e.avg)}. It is an estimate.`;
    }
    if (id === 'sun') {
      const x = SC.outlook({ ...o, since: b.since, live: o.lost ? null : live });
      if (!x || x.missing) return x ? x.missing : 'I have no weather forecast right now.';
      const line = (name, d) => { const w = SC.skyWords(d); return `- ${name}: the panels could make about ${Math.round(d.kwh)} kWh${w.sun ? `, ${w.sun}` : ''}${w.best ? `. Strongest from ${w.best}` : ''}`; }, w = SC.skyWords(x.tomorrow);
      return [x.extraNow ? `You have about ${w0(x.extraNow)} of spare solar right now, so it is a good time for big appliances.` : 'This is an estimate from the weather forecast.', line('Today', x.today), line('Tomorrow', x.tomorrow), w.fill && `${w.fill} tomorrow.`].filter(Boolean).join('\n');
    }
    if (id === 'yesterday') {
      const d = yesterday(t.day), u = d >= b.since && SC.dayUse(model, d, b.span);
      if (!u) return `I have no figures for yesterday, ${nice(d)}.`;
      const r = model.get('day', d), m = cost(r, o, d);
      return [`Yesterday, ${nice(d)}, the house used ${kwh(u.load)}${u.complete ? '' : ', but the figures for that day are not complete'}.`, r.pv != null && `- Solar made: ${kwh(r.pv)}`, u.bought != null && `- Bought from the grid: ${kwh(u.bought)}${m ? `, which cost ${cash(m.spent)}` : ''}`, m && `- Saved: ${cash(m.saved)}`].filter(Boolean).join('\n');
    }
    if (id === 'saved') {
      const x = SC.savings(model, b.all);
      if (!x || !x.days) return SC.rateOn(o, t.day) ? 'I have no daily figures yet, so I can’t add up savings.' : 'Set your electric rate in Settings first.';
      return [`You have saved ${cash(x.total)}${b.since ? ` since ${nice(b.since)} ${b.since.slice(0, 4)}` : ''}.`, x.month != null && `- ${MONTHS[+t.day.slice(5, 7) - 1]}: ${cash(x.month)}`, x.today != null && `- Today so far: ${cash(x.today)}`, x.perDay != null && `- An average full day: ${cash(x.perDay)}`].filter(Boolean).join('\n');
    }
    if (id === 'bill') {
      const x = SC.bills(model, b.all), m = x && x.months.find(q => q.key === t.day.slice(0, 7));
      if (!m) return 'I have no figures for this month yet.';
      return [`${MONTHS[+m.key.slice(5) - 1]} so far${m.from ? `, counted from ${nice(m.from)}` : ''}: ${cash(m.paid)} with solar.`, `- Without solar it would be ${cash(m.without)}`, x.usual && `- A full month at this pace: about ${cash(Math.round(x.usual.paid)).replace(/\.00$/, '')} with solar, from ${many(x.usual.days, 'full day')}`, 'This is energy at your rate only. The real bill can have fixed charges and other reading dates.'].filter(Boolean).join('\n');
    }
    if (id === 'low') {
      const said = [];
      for (const [d, name] of [[t.day, 'Today'], [yesterday(t.day), 'Yesterday']]) {
        const l = d >= b.since && SC.dayLow(model, d, o.low);
        if (!l) { said.push(`- ${name}: no battery readings`); continue; }
        const at = l.hits.map(x => `${x.late ? 'by ' : ''}${SC.clock(x.min)}`), first = l.below ? `it was already at or below ${o.low}% at ${SC.clock(l.from)}` : '';
        said.push(`- ${name}: ${[first, at.length && `reached ${o.low}% at ${at.join(' and ')}`].filter(Boolean).join(', then ') || (l.holes ? `no reading at ${o.low}%, but some readings are missing` : `never reached ${o.low}%`)}. Lowest: ${Math.round(l.least)}%`);
      }
      return [`Your low-battery limit is ${o.low}%.`, ...said].join('\n');
    }
    if (id === 'payback') {
      const x = SC.savings(model, b.all);
      if (!x || !x.days) return 'I have no savings to count yet.';
      if (x.payback == null) return 'Add your system cost in Settings first.';
      if (x.payback >= 1) return `It already has. You saved ${cash(x.total)}, more than the ${cash(o.cost)} it cost.`;
      return `${(x.payback * 100).toFixed(x.payback < 0.1 ? 1 : 0)}% is paid back: ${cash(x.total)} of ${cash(o.cost)}.\n${x.date ? `At this pace it is done around ${MONTHS[+x.date.slice(5, 7) - 1]} ${x.date.slice(0, 4)}. That is an estimate.` : x.fullDays < 30 ? `I only give a date after 30 full days of figures. There are ${x.fullDays} so far.` : 'There is no date yet, because the average day saved nothing.'}`;
    }
    return null;
  }

  /* ---------- for the AI ---------- */
  const named = r => { const out = {}; for (const f of SC.FIELDS) if (r && r[f] != null) out[NAMES[f]] = round(r[f]); return out; };
  const HEAD = 'date,weekday,complete,solar,homeUse,bought,sentToGrid,intoBattery,outOfBattery,costPesos,savedPesos,ownPowerPct,lowestBatteryPct,reachedLimitAt,nightUse6pmTo6am,nightBought,nightAverageW';
  function dayRow(d, o, b) {
    const r = o.model.get('day', d) || {}, m = cost(r, o, d), sp = SC.split(r), l = SC.dayLow(o.model, d, o.low), n = o.model.night(d), full = n && n.complete;
    return [d, weekday(d), d < b.t.day && o.model.settled(d) ? 'yes' : d === b.t.day ? 'today so far' : 'no', ...SC.FIELDS.map(f => round(r[f])), m && round(m.spent), m && round(m.saved), sp && round(sp.selfPct, 0),
      l && Math.round(l.least), l && (l.below ? ['from ' + SC.clock(l.from)] : []).concat(l.hits.map(x => SC.clock(x.min))).join(' & '), full ? round(n.load) : null, full ? round(n.bought) : null, full ? Math.round(n.avg * 1000) : null].map(v => (v == null || v === '' ? '-' : v)).join(',');
  }
  function forecast(o, b) {
    const x = SC.outlook({ ...o, since: b.since, live: o.lost ? null : o.live });
    if (!x) return null;
    if (x.missing) return { unknown: x.missing };
    const one = d => { const w = SC.skyWords(d); return { date: d.day, panelsCouldMakeKwh: Math.round(d.kwh), ...(d.left == null ? {} : { ofWhichStillToComeKwh: Math.round(d.left) }), sunlight: w.sun || null, battery: w.fill || null, bestHoursForBigAppliances: w.best || null }; };
    return { estimate: true, today: one(x.today), tomorrow: one(x.tomorrow), spareSolarRightNowKw: round(x.extraNow, 1) };
  }
  function facts(o) {
    const b = base(o), { model, live } = o, { t } = b, x = SC.savings(model, b.all), bl = SC.bills(model, b.all), e = SC.tonight({ model, now: o.now, live, low: o.low, capacity: o.capacity, since: b.since }), rec = SC.records(model, b.span), k = live && live.kw, bg = SC.budget(model, b.all);
    const watts = v => (v == null ? null : Math.round(v * 1000)), best = l => l.map(q => `${q.key}: ${round(q.value)}`);
    return {
      now: `${weekday(t.day)} ${t.day} ${SC.clock(t.min)}`,
      settings: { pesosPerKwhNow: SC.rateOn(o, t.day), netMeteringCreditPerKwh: o.credit || 'off', lowBatteryLimitPct: o.low, batteryCapacityKwh: o.capacity, systemCostPesos: o.cost, monthlyBillBeforeSolarPesos: o.bill, firstFullDayWithSolar: b.since || null },
      live: live ? { readAt: `${live.day} ${SC.clock(live.min)}`, minutesAgo: Math.max(0, Math.round((o.now - live.at) / 6e4)), old: !b.fresh, summary: SC.describe(k, live.soc, o.low), batteryPct: round(live.soc, 0), watts: { solar: watts(k.pv), homeUse: watts(k.load), buyingFromGrid: watts(k.buy), sendingToGrid: watts(k.feed), chargingBattery: watts(k.chg), batteryPoweringHome: watts(k.dis) } } : null,
      batteryTonight: e.missing ? { unknown: e.missing } : { estimate: true, startsAtPct: Math.round(e.soc), from: e.expected ? 'expected level at 6 PM' : 'level now', usualNightLoadW: Math.round(e.avg * 1000), result: e.already ? `already ${e.already} the limit` : e.lasts ? 'lasts until 6 AM' : `reaches the limit around ${SC.clock(e.at)}` },
      savings: x && x.days ? { totalPesos: round(x.total), thisMonthPesos: round(x.month), todaySoFarPesos: round(x.today), averageFullDayPesos: round(x.perDay), paidBackPct: x.payback == null ? null : round(x.payback * 100, 1), paybackDateEstimate: x.date || `not given before 30 full days, there are ${x.fullDays}`, daysMissing: x.missing } : null,
      monthlyBills: bl ? bl.months.map(m => ({ month: m.key, countedFrom: m.from || 'the 1st', homeUse: round(m.load), bought: round(m.buy), pesosWithoutSolar: round(m.without), pesosWithSolar: round(m.paid) })) : null,
      fullMonthEstimate: bl && bl.usual ? { fromFullDays: bl.usual.days, pesosWithoutSolar: Math.round(bl.usual.without), pesosWithSolar: Math.round(bl.usual.paid) } : null,
      records: { mostSolarKwh: best(rec.solar), mostHomeUseKwh: best(rec.home), leastBoughtKwh: best(rec.grid) },
      solarForecast: forecast(o, b), gridBudget: bg ? { budgetPesos: bg.budget, paidThisMonthPesos: round(bg.spent), expectedAtMonthEndPesos: bg.expected == null ? null : Math.round(bg.expected) } : null,
      alerts: SC.alerts({ model, live, low: o.low, now: o.now, since: b.since, expect: true, budget: bg }).map(a => [a.title, a.text].filter(Boolean).join('. ')),
      daysKwh: [HEAD, ...b.days.slice(-62).map(d => dayRow(d, o, b))].join('\n'), firstDayWithFigures: b.days[0] || null
    };
  }

  const DATE = /^\d{4}-\d\d-\d\d$/, TIME = /^([01]\d|2[0-3]):[0-5]\d$/, mins = s => +s.slice(0, 2) * 60 + +s.slice(3);
  /* Adds up whole days, or the same hours of each day. Hours that end before they start run past midnight.
     q: {from, to, start, end}. Hours come from the 5-minute readings, whole days from Sungrow's own daily totals. */
  function addUp(o, q) {
    const real = s => DATE.test(s) && !isNaN(Date.parse(s)) && new Date(s).toISOString().slice(0, 10) === s;
    if (!q || !real(q.from) || !real(q.to) || q.from > q.to) return { error: 'from and to must be real dates, YYYY-MM-DD, from not after to.' };
    const hours = q.start != null || q.end != null;
    if (hours && !(TIME.test(q.start) && TIME.test(q.end))) return { error: 'start and end must both be HH:MM in 24 hours.' };
    const { model } = o, b = base(o), days = model.keys('day').filter(d => d >= q.from && d <= q.to), list = [], notes = [];
    if (q.from < b.since) notes.push(`Days before ${b.since} are from before the solar system worked for a full day.`);
    if (!hours) { for (const d of days) { const r = model.get('day', d); if (r) list.push([d, r]); } if (q.to >= b.t.day) notes.push('Today is not over yet.'); } else {
      const s = mins(q.start); let e = mins(q.end); if (e <= s) e += 1440;
      for (const d of days) {
        const r = {}, pts = [[d, 0], [new Date(Date.parse(d) + 864e5).toISOString().slice(0, 10), 1440]].flatMap(([k, add]) => { const c = model.curve(k); return c ? c.min.map((m, i) => ({ t: m + add, c, i })) : []; });
        let covered = 0;
        for (const f of SC.FIELDS) {
          const p = pts.map(x => ({ t: x.t, v: x.c.kw[f] ? x.c.kw[f][x.i] : null })).filter(x => x.v != null); let kwh = 0, m = 0;
          for (let i = 1; i < p.length; i++) {
            const a = p[i - 1], z = p[i], x = Math.max(a.t, s), y = Math.min(z.t, e);
            if (y <= x || z.t - a.t > 30) continue;
            const at = t => a.v + (z.v - a.v) * (t - a.t) / (z.t - a.t); kwh += (at(x) + at(y)) / 2 * (y - x) / 60; m += y - x;
          }
          if (m) { r[f] = kwh; covered = Math.max(covered, m); }
        }
        if (covered) { list.push([d, r]); if (covered < (e - s) * 0.95) notes.push(`${d}: only ${round(covered / 60, 1)} of ${round((e - s) / 60, 1)} hours have readings.`); }
      }
      notes.push('Added up from 5-minute readings, so slightly less exact than daily totals.');
    }
    if (!list.length) return { error: 'There are no figures for that period.', firstDayWithFigures: b.days[0] || null };
    const total = SC.sum(list.map(x => x[1])), m = cost(total, o, q.to), each = list.map(x => cost(x[1], o, x[0]));
    return { daysCounted: list.length, daysAsked: Math.round((Date.parse(q.to) - Date.parse(q.from)) / 864e5) + 1, totalKwh: named(total), averageKwhPerDay: named(Object.fromEntries(Object.entries(total).map(([f, v]) => [f, v / list.length]))), costPesos: m && round(each.reduce((a, x) => a + (x ? x.spent : 0), 0)), savedPesos: m && round(each.reduce((a, x) => a + (x ? x.saved : 0), 0)),
      ...(list.length > 1 && list.length <= 31 ? { eachDay: list.map(([d, r]) => ({ date: d, ...named(r) })) } : {}), notes };
  }

  Object.assign(SC, { SOL_ASK: ASK, solAnswer: answer, solFacts: facts, solAddUp: addUp });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
