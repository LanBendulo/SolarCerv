/* Real Davao Light bills, the monthly grid budget and the figures of one month. Sums only: no page, no network.
   The family shares one "book": {bills: [{id, from, to, kwh, pesos, rate}], budget}. The online version keeps it. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  if (!SC.rateOf && typeof require === 'function') require('./core');
  const DAY = /^\d{4}-\d\d-\d\d$/, real = d => typeof d === 'string' && DAY.test(d) && !isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;
  const span = (a, b) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), next = (d, n = 1) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10);
  const say = d => `${+d.slice(8)} ${['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'][+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  const peso = v => '₱' + Math.round(v).toLocaleString('en-US');

  /* A bill as typed in. Returns {bill} or {error}. kwh and pesos may be left out when only the rate is known. */
  function checkBill(v, others, today) {
    const n = x => (x == null || x === '' ? null : Number(x)), b = { from: v.from, to: v.to, kwh: n(v.kwh), pesos: n(v.pesos), rate: n(v.rate) };
    if (!real(b.from) || !real(b.to)) return { error: 'Choose both dates.' };
    if (b.to > today) return { error: 'The second date is still to come.' };
    const days = span(b.from, b.to);
    if (days < 1) return { error: 'The second date must be after the first.' };
    if (days > 100) return { error: 'That is more than 100 days. Enter one bill at a time.' };
    if (b.kwh != null && !(b.kwh >= 0 && b.kwh <= 1e5)) return { error: 'Check the kWh.' };
    if (b.pesos != null && !(b.pesos >= 0 && b.pesos <= 1e7)) return { error: 'Check the amount.' };
    if (b.rate == null && b.kwh > 0 && b.pesos > 0) b.rate = Math.round(b.pesos / b.kwh * 1e4) / 1e4;
    if (b.rate == null) return { error: 'Enter the kWh and the amount, or the rate.' };
    if (!(b.rate >= 1 && b.rate <= 100)) return { error: `A rate of ${Math.round(b.rate * 100) / 100} per kWh is not likely. Check the figures.` };
    const hit = (others || []).find(o => o.id !== v.id && b.from < o.to && o.from < b.to);
    if (hit) return { error: `These dates overlap the bill of ${say(hit.from)} to ${say(hit.to)}.` };
    return { bill: b };
  }
  /* One bill next to SolarCerv's own figures for the same days. A meter is read during a day, so the first date counts and the last does not. */
  function billCheck(model, b, o) {
    const days = span(b.from, b.to); let have = 0, kwh = 0;
    for (let i = 0, d = b.from; i < days; i++, d = next(d)) {
      const r = d >= (o.since || '') && d < o.today && model.settled(d) ? model.get('day', d) : null;
      if (r && r.buy != null) { have++; kwh += r.buy; }
    }
    const full = have === days;
    return { days, have, full, kwh: have ? kwh : null, pesos: have ? kwh * b.rate : null, off: full && b.kwh > 0 ? (kwh - b.kwh) / b.kwh : null };
  }

  /* This calendar month against the budget. expected: what is paid so far, plus the average of the last full days for each day left. */
  function budget(model, o) {
    if (!(o.budget > 0)) return null;
    const month = o.today.slice(0, 7), x = SC.bills(model, o), m = x && x.months.find(q => q.key === month);
    if (!m) return null;
    const left = SC.daysIn(month) - Number(o.today.slice(8)), pace = x.usual ? x.usual.paid * 12 / 365 : null, r = model.get('day', o.today);
    const now = r && r.buy != null ? Math.max(0, r.buy * SC.rateOn(o, o.today) - (r.feed || 0) * (o.credit || 0)) : 0;
    const expected = pace == null ? null : m.paid + left * pace + Math.max(0, pace - now); // today is not over either
    const over = m.paid > o.budget;
    return { month, budget: o.budget, spent: m.paid, from: m.from, left, expected, over, likely: !over && expected != null && Number(o.today.slice(8)) >= 5 && expected > o.budget * 1.05, say: peso };
  }

  /* Everything the monthly summary shows. Null when the month has no figures. */
  function monthFacts(model, key, o) {
    const x = SC.bills(model, o), m = x && x.months.find(q => q.key === key);
    if (!m) return null;
    const days = model.children('month', key).filter(d => d >= (o.since || '') && d <= o.today), recs = days.map(d => [d, model.get('day', d)]).filter(q => q[1]);
    const r = recs.length ? SC.sum(recs.map(q => q[1])) : model.get('month', key), full = recs.filter(q => q[0] < o.today && model.settled(q[0]) && q[1].pv != null);
    const best = full.length ? full.reduce((a, b) => (b[1].pv > a[1].pv ? b : a)) : null, sv = SC.savings(model, o);
    const saved = sv && sv.list.filter(q => q.key.startsWith(key)).reduce((a, q) => a + q.saved, 0);
    const money = recs.length ? saved : (SC.money(r, SC.rateOn(o, key), o.credit) || {}).saved;
    return { key, days: m.days, from: m.from, ongoing: key === o.today.slice(0, 7), pv: r.pv, load: r.load, buy: r.buy, paid: m.paid, without: m.without, saved: money == null ? null : money, own: SC.split(r).selfPct, best: best && { day: best[0], kwh: best[1].pv } };
  }
  /* One change to the shared book: {bill}, {remove: id} or {budget: number or null}. Returns {book} or {error}. */
  function editBook(book, b, today, id) {
    const now = { bills: [], budget: null, ...book };
    if (b.bill && typeof b.bill === 'object') {
      const old = now.bills.find(x => x.id === b.bill.id), r = checkBill(b.bill, now.bills, today);
      if (r.error) return r;
      if (!old && now.bills.length >= 240) return { error: 'There is no room for more bills.' };
      return { book: { ...now, bills: [...now.bills.filter(x => x !== old), { id: old ? old.id : id, ...r.bill }].sort((x, y) => (x.from < y.from ? -1 : 1)) } };
    }
    if (typeof b.remove === 'string') return { book: { ...now, bills: now.bills.filter(x => x.id !== b.remove) } };
    if (b.budget === null || (typeof b.budget === 'number' && b.budget >= 1 && b.budget <= 1e7)) return { book: { ...now, budget: b.budget } };
    return { error: 'Not allowed.' };
  }
  Object.assign(SC, { editBook, checkBill, billCheck, budget, monthFacts });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
