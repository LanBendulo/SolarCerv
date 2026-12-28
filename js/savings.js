/* The Savings screen. The sums are in core.js (SC.savings). */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, s, glide } = SC;
  const DAY = 864e5, MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const nice = d => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)} ${d.slice(0, 4)}`;
  const plural = (n, word) => `${n.toLocaleString('en-US')} ${word}${n === 1 ? '' : 's'}`;

  /* ctx: {explain, settings(), open(day), share(month), book: the cards for the budget and the real bills} */
  SC.Savings = function (ctx) {
    let st = null, x = null, b = null;
    const how = (title, ...text) => h('button', { class: 'link how', onclick: () => ctx.explain(title, text.map(t => (typeof t === 'function' ? t() : t)).filter(Boolean)) }, 'How is this calculated?');
    /* The rate in words: bills can bring a different one for some days. */
    const price = () => (st.book && st.book.bills.length ? 'the rate of that day' : st.cash(st.rate));
    const rule = () => `Each day: (home use − bought from the grid) × ${price()}, never below zero.${st.credit ? ` Net metering is on, so power sent back adds ${st.cash(st.credit)} per kWh.` : ' Power sent back to the grid is not counted, because net metering is off.'}`;

    const total = h('div', { class: 'huge' }), since = h('p', { class: 'muted' });
    const fill = h('i', {}), sun = s('svg', { viewBox: '0 0 24 24', class: 'pay-sun', 'aria-hidden': 'true' });
    sun.append(s('circle', { cx: 12, cy: 12, r: 5.2 }), s('path', { d: 'M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1' }));
    const bar = h('div', { class: 'pay-bar', role: 'img' }, fill, sun), goal = h('b', {}), left = h('p', { class: 'pay-left' }), date = h('p', { class: 'muted' }), noCost = h('p', { class: 'muted' }, 'Add your system cost in ', h('button', { class: 'link', onclick: ctx.settings }, 'Settings'), ' to see the payback.');
    const payback = h('section', { class: 'card payback sun-card' },
      h('h2', {}, 'Saved so far'), total, since,
      h('div', { class: 'pay' }, h('div', { class: 'pay-ends' }, h('span', {}, 'Payback'), goal), bar, left, date), noCost,
      how('Saved so far and payback', rule, () => (st.cost == null ? null : `Payback: ${st.cash(x.total)} saved ÷ ${st.cash(st.cost)} system cost = ${x.payback == null ? '—' : pct(x.payback)}.`),
        () => (st.cost == null ? null : x.date ? `Date: your average over ${plural(x.fullDays, 'full day')}, ${st.cash(x.perDay)} a day, carried on until the cost is reached. Rainy months, rate changes and repairs will move it.` : 'A payback date is only worked out after 30 full days of figures.'),
        () => (st.since ? `Days before ${nice(st.since)} are left out, because the system was put in the night before.` : null)));

    const tile = (name, icon) => { const v = h('div', { class: 'v' }), sub = h('p', { class: 'muted' }), t = h('h2', {}, name); return { v, sub, t, el: h('section', { class: 'card tile' }, t, v, sub) }; };
    const today = tile('Today'), month = tile('This month');
    const row = (cls, name) => { const v = h('b', {}), i = h('i', { class: cls }); return { v, i, el: h('div', { class: 'cmp' }, h('div', { class: 'pay-ends' }, h('span', {}, name), v), h('div', { class: 'cmp-track' }, i)) }; };
    const was = row('was', 'Before solar'), now = row('now', 'With solar'), verdict = h('div', { class: 'answer' });
    const bill = h('section', { class: 'card compare' }, h('div', { class: 'row' }, h('h2', {}, 'Your Davao Light cost per day'), h('span', { class: 'tag' }, 'Estimate')), verdict, was.el, now.el,
      how('Your Davao Light cost per day', () => `Before solar: ${st.cash(st.bill)} a month × 12 ÷ 365 = ${st.cash(x.before)} a day.`, () => `With solar: ${st.cash(x.spentFull)} of grid power over ${plural(x.fullDays, 'full day')} = ${st.cash(x.after)} a day.`, 'It only counts energy at your rate. Fixed charges on the bill are not included, and today is left out because it is not over yet.'));
    const no = row('was', 'Without solar'), yes = row('now', 'With solar'), when = h('p', { class: 'muted' }), less = h('div', { class: 'answer' }), fullBox = h('div', { class: 'full-month' }), monthBox = h('div', {});
    const monthly = h('section', { class: 'card compare monthly' }, h('div', { class: 'row' }, h('h2', {}, 'Your Davao Light bill'), h('button', { onclick: () => ctx.share() }, 'Share a month')), when, less, no.el, yes.el, fullBox, monthBox,
      how('Your Davao Light bill', () => `Without solar: all the power your home used × ${price()}.`, () => `With solar: only the power you bought from the grid × ${price()}${st.credit ? `, minus ${st.cash(st.credit)} for each kWh sent back` : ''}.`,
        () => (b.usual ? `A full month: your average over the last ${plural(b.usual.days, 'full day')}, for a month of 30.4 days. Weather and aircon use will move it.` : 'A full-month estimate shows after 3 full days of figures.'),
        'Without solar assumes you would have used the same amount of power. Your real bill also has its own meter-reading dates and may have fixed charges, so it will not match exactly.'));
    const chartBox = h('div', {}), chartHead = h('h2', {}, 'Saved each day');
    const chart = h('section', { class: 'card' }, h('div', { class: 'chart-head' }, chartHead, h('p', {}, 'Tap a bar to open that day')), chartBox);
    const body = h('div', {}, h('div', { class: 'save-grid' }, payback, h('div', { class: 'home-side' }, h('div', { class: 'big-tiles' }, today.el, month.el), bill)), monthly, ctx.book.el, chart);
    const empty = h('section', { class: 'card empty' });
    const el = h('div', { class: 'savings' }, h('h2', { class: 'say' }, 'Savings'), empty, body);

    const pct = v => (v > 0 && v < 0.001 ? 'under 0.1%' : (v * 100).toFixed(v < 0.1 ? 1 : 0) + '%');
    /* s: {model, rate, rateOf, book, credit, cost, bill, since, today, live, cash, currency} */
    function update(o) {
      st = o; x = SC.savings(o.model, o);
      const none = !x || !x.days, rate = SC.rateOn(o, o.today);
      empty.hidden = !none; body.hidden = none;
      if (none) {
        empty.replaceChildren(h('h2', {}, !rate ? 'Set your electric rate first' : 'No daily figures yet'),
          h('p', {}, !rate ? 'Savings are worked out from your Davao Light price per kWh.' : 'Savings need daily totals for home use and grid power. They come with live data, or from a Monthly report.'),
          h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: ctx.settings }, 'Open Settings')));
        return;
      }
      glide(total, x.total, v => o.cash(v));
      since.textContent = `${o.since ? `Since ${nice(o.since)}, ` : ''}${plural(x.days, 'day')} of figures${x.missing ? `. ${plural(x.missing, 'day')} without figures not counted` : ''}`;
      const has = x.payback != null, p = has ? Math.min(1, x.payback) : 0;
      payback.querySelector('.pay').hidden = !has; noCost.hidden = o.cost != null;
      goal.textContent = has ? o.cash(o.cost).replace(/\.00$/, '') : '';
      bar.style.setProperty('--p', p);
      bar.setAttribute('aria-label', has ? `${pct(x.payback)} of the system cost paid back` : '');
      if (has) left.replaceChildren(h('b', {}, x.payback >= 1 ? 'Fully paid back' : `${pct(x.payback || 0)} paid back`), x.payback >= 1 ? '' : `, ${o.cash(o.cost - x.total)} to go`);
      date.textContent = x.payback >= 1 ? '' : x.date ? `At this pace, around ${MONTHS[+x.date.slice(5, 7) - 1]} ${x.date.slice(0, 4)} (estimate)` : x.fullDays < 30 ? `A payback date shows after 30 full days of figures. You have ${x.fullDays}.` : 'No payback date yet, because the average day saved nothing.';
      glide(today.v, x.today, v => (v == null ? '—' : o.cash(v)));
      today.sub.textContent = x.today == null ? 'No figures for today yet' : 'So far';
      month.t.textContent = MONTHS[+o.today.slice(5, 7) - 1];
      glide(month.v, x.month, v => (v == null ? '—' : o.cash(v)));
      month.sub.textContent = x.month == null ? 'No figures this month yet' : `From ${plural(x.monthDays, 'day')}`;
      bill.hidden = x.before == null || x.after == null;
      if (!bill.hidden) {
        const top = Math.max(x.before, x.after) || 1, cut = Math.round((1 - x.after / x.before) * 100);
        verdict.textContent = cut > 0 ? `About ${cut}% lower` : cut < 0 ? `About ${-cut}% higher` : 'About the same';
        was.v.textContent = o.cash(x.before); now.v.textContent = o.cash(x.after);
        was.i.style.width = x.before / top * 100 + '%'; now.i.style.width = x.after / top * 100 + '%';
      }
      drawBills(); ctx.book.update(o); drawChart();
    }
    const round = v => st.cash(Math.round(v)).replace(/\.00$/, '');
    function drawBills() {
      b = SC.bills(st.model, st);
      const m = b && b.months[b.months.length - 1];
      monthly.hidden = !m;
      if (!m) return;
      const label = k => `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`, now = m.key === st.today.slice(0, 7), cut = m.without > 0 ? Math.round((1 - m.paid / m.without) * 100) : 0, top = Math.max(m.without, m.paid) || 1;
      when.textContent = `${label(m.key)}${now ? ' so far' : ''}${m.from ? `, from ${nice(m.from)}` : ''}`;
      less.textContent = cut > 0 ? `${st.cash(m.without - m.paid)} lower with solar` : cut < 0 ? `${st.cash(m.paid - m.without)} higher with solar` : 'About the same';
      no.v.textContent = st.cash(m.without); yes.v.textContent = st.cash(m.paid);
      no.i.style.width = m.without / top * 100 + '%'; yes.i.style.width = m.paid / top * 100 + '%';
      const u = b.usual, fact = (name, v) => h('div', {}, h('p', { class: 'muted' }, name), h('div', { class: 'v' }, v));
      fullBox.hidden = !u;
      if (u) fullBox.replaceChildren(h('div', { class: 'row' }, h('h3', {}, 'A full month at this pace'), h('span', { class: 'tag' }, 'Estimate')), h('div', { class: 'facts two' }, fact('Without solar', round(u.without)), fact('With solar', round(u.paid))),
        ...(st.bill && u.without > st.bill * 1.1 ? [h('p', { class: 'muted fine' }, `Without solar this would be more than your old bill of ${round(st.bill)}, because your home uses more power now.`)] : []));
      monthBox.hidden = b.months.length < 2;
      if (monthBox.hidden) return;
      const line = (name, w, p, tag = 'td') => h('tr', {}, h('th', { scope: 'row' }, name), h(tag, {}, st.cash(w)), h(tag, {}, st.cash(p))), all = f => b.months.reduce((a, q) => a + q[f], 0);
      monthBox.replaceChildren(h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, ['Month', 'Without solar', 'With solar'].map(t => h('th', { scope: 'col' }, t)))),
        h('tbody', {}, [...b.months].reverse().slice(0, 12).map(q => line(label(q.key) + (q.key === st.today.slice(0, 7) ? ', so far' : ''), q.without, q.paid)), line(b.months.length > 12 ? 'Total, all months' : 'Total', all('without'), all('paid')))));
    }
    function drawChart() {
      if (!st || body.hidden) return;
      const list = x.list.filter(d => d.key.startsWith(x.list[x.list.length - 1].key.slice(0, 7))), key = list[0].key.slice(0, 7);
      const from = list.length && key === st.since.slice(0, 7) ? +st.since.slice(8) : 1, last = new Date(Date.UTC(+key.slice(0, 4), +key.slice(5), 0)).getUTCDate();
      const by = Object.fromEntries(list.map(d => [d.key, d]));
      chartHead.textContent = `Saved each day in ${MONTHS[+key.slice(5) - 1]}`;
      const buckets = [];
      for (let d = from; d <= last; d++) {
        const k = `${key}-${String(d).padStart(2, '0')}`, r = by[k];
        buckets.push({ key: k, label: String(d), name: nice(k) + (k === st.today ? ' (so far)' : ''), vals: r ? [r.saved] : null });
      }
      SC.bars(chartBox, { buckets, series: [{ name: 'saved', color: '--solar' }], unit: st.currency, format: st.cash, label: 'Saved each day', onPick: b => ctx.open(b.key), height: 220 });
    }
    return { el, update, redraw: drawChart };
  };
})(globalThis);
