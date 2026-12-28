/* The Home screen. Built once, then only its figures change. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, power, clock } = SC;
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  /* Count from the old figure to the new one. */
  function glide(el, to, show) {
    const from = el._v;
    el._v = to; cancelAnimationFrame(el._f);
    if (to == null || from == null || from === to || calm.matches || document.hidden) { el.replaceChildren(...[].concat(show(to))); return; }
    const t0 = performance.now();
    const step = t => {
      const p = Math.min(1, (t - t0) / 700), e = 1 - Math.pow(1 - p, 3);
      el.replaceChildren(...[].concat(show(p < 1 ? from + (to - from) * e : to)));
      if (p < 1) el._f = requestAnimationFrame(step);
    };
    el._f = requestAnimationFrame(step);
  }
  const unit = (n, u) => [n, u ? h('small', {}, u) : ''];

  SC.glide = glide;
  const skyAt = min => (min >= 420 && min < 1020 ? 'day' : min >= 300 && min < 1110 ? 'dusk' : 'night');

  /* ctx: {explain(title, paragraphs), actions(), open(day)} */
  SC.Home = function (ctx) {
    const pic = SC.Picture();
    const say = h('h2', { class: 'say' }), age = h('span', { class: 'age' }), extra = h('span', {}), slot = h('div', {}), banner = h('div', {});
    const why = h('p', { class: 'flow-why' });
    const how = (title, ...text) => h('button', { class: 'link how', onclick: () => ctx.explain(title, text.map(t => (typeof t === 'function' ? t() : t)).filter(Boolean)) }, 'How is this calculated?');
    let st = null, chartKey = '', est = null, sun = null;

    const tile = (name, help, cls) => {
      const v = h('div', { class: 'v' }), sub = h('p', { class: 'muted' }), more = h('div', {});
      return { v, sub, more, el: h('section', { class: 'card tile ' + cls }, h('h2', {}, name), v, more, sub, help) };
    };
    const bat = tile('Battery', null, 't-battery'), fill = h('i', {}), mark = h('b', {});
    bat.more.append(h('div', { class: 'gauge', 'aria-hidden': 'true' }, fill, mark));
    const saved = tile('Saved today', how('Saved today', () => `Home use minus what you bought from the grid, times your electric rate: (${st.total ? `${SC.fmt(st.total.load)} − ${SC.fmt(st.total.buy)}` : 'home use − bought'}) kWh × ${st.cash(st.rate)}.`, 'It never goes below zero. It uses Sungrow’s own energy totals for today, not the single readings.'), 't-saved');
    const own = tile('Self-sufficiency today', how('Self-sufficiency today', 'The part of your home use that did not come from the grid: (home use − bought) ÷ home use.', '100% means nothing was bought from Davao Light so far today.'), 't-own');

    const answer = h('div', { class: 'answer' }), facts = h('div', {}), past = h('i', { class: 'past' }), span = h('i', {}), spanEnd = h('span', {});
    const nightBar = h('div', { class: 'night-bar', role: 'img' }, h('div', {}, past, span), h('div', { class: 'pay-ends' }, h('span', {}, '6 PM'), spanEnd, h('span', {}, '6 AM')));
    const night = h('section', { class: 'card tonight' },
      h('div', { class: 'row' }, h('h2', {}, 'Will the battery last tonight?'), h('span', { class: 'tag' }, 'Estimate')), answer, nightBar, facts,
      how('Will the battery last tonight?',
        () => (est.expected ? `Start: the usual 6 PM battery level over the last ${est.days} days is ${Math.round(est.typical)}%.${est.charging && est.soc > est.typical ? ` It is already at ${Math.round(est.soc)}%, so that is used instead.` : ''}` : `Start: the latest battery reading, ${Math.round(est.soc)}%.`),
        () => `Energy left before your limit: ${st.prefs.capacity} kWh × (${Math.round(est.soc)}% − ${st.prefs.low}%) = ${SC.fmt(est.energy)} kWh.`,
        () => (est.adjusted ? `Losses: checked against ${est.adjusted} real nights when the battery ran the house alone, ${Math.round(est.factor * 100)}% of that energy reached the home.` : 'Losses: 5% is taken off until there are 3 real nights to check against.'),
        () => `Use: your average load from 6 PM to 6 AM over the last ${est.nights} full nights, ${power(est.avg).join(' ')}.`,
        'A night with more aircon than usual will end sooner. “Until morning” means 6 AM.'));

    const spare = h('div', { class: 'answer' }), suns = h('div', { class: 'facts two' }), fills = h('p', {}), skyNote = h('p', { class: 'muted fine' }, 'Weather from ', h('a', { class: 'link', href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Open-Meteo.com'));
    const ahead = h('section', { class: 'card tonight ahead', hidden: true }, h('div', { class: 'row' }, h('h2', {}, 'Sun ahead'), h('span', { class: 'tag' }, 'Estimate')), spare, suns, fills,
      how('Sun ahead', () => `The weather forecast gives the sunlight for each hour. Your last ${sun.days} days show how much your panels make from it when nothing holds them back.`, 'It is what the panels could make. When the battery is full and the home needs little, they make less.',
        'The battery part tries the expected sun on each of your last days of real power use.', 'Best time means the hours with the strongest sun. Big appliances used then take the least from the battery and the grid.', 'Weather forecasts can be wrong, mostly on days with passing rain.'), skyNote);

    const kwBox = h('div', {}), socBox = h('div', {}), chartNote = h('p', { class: 'muted' });
    const key = (name, c) => h('li', {}, h('i', { class: 'ln', style: `background:var(${c})` }), name);
    const chart = h('section', { class: 'card today' }, h('div', { class: 'chart-head' }, h('h2', {}, 'Today'), h('p', {}, 'Tap the graph for exact values'),
      h('ul', { class: 'legend' }, key('Solar', '--solar'), key('Home use', '--home'), key('Bought from grid', '--gridc'), key('Battery level', '--battery'))), kwBox, h('h3', { class: 'mini' }, 'Battery level'), socBox, chartNote);

    const sky = h('section', { class: 'card flow-card' }, pic.el, why);
    const el = h('div', { class: 'home' },
      h('section', { class: 'status', 'aria-live': 'polite' }, say, h('p', { class: 'muted' }, age, extra)), slot, banner,
      h('div', { class: 'home-grid' },
        sky,
        h('div', { class: 'home-side' }, h('div', { class: 'big-tiles' }, bat.el, saved.el, own.el), night), ahead),
      chart);

    /* s: {live, total, model, prefs, rate, sky, cash, now, demo, trouble, waiting, none} */
    function update(s) {
      st = s;
      tick(s.now);
      drawChart(false);
    }
    /* Runs on its own too, because a reading gets old without anything new arriving. */
    function tick(now) {
      if (!st) return;
      st.now = now;
      const { live, prefs, model } = st, fresh = !!live && (st.demo || SC.isFresh(live.at, now)) && !st.lost;
      const today = !!live && (st.demo || live.day === SC.manila(now).day), when = live && (today ? clock(live.min) : `${clock(live.min)} on ${live.day}`);
      const lines = live && (live.lines || SC.flows(live.kw));
      el.classList.toggle('old', !!live && !fresh);
      sky.className = 'card flow-card sky-' + skyAt(SC.manila(st.demo && live ? live.at : now).min);

      say.textContent = !live ? (st.waiting ? 'Getting the first reading…' : 'No live figures yet') : !fresh ? `No new reading since ${when}` : SC.describe(live.kw, live.soc, prefs.low) || 'Some live figures are missing';
      age.textContent = !live ? (st.waiting ? '' : st.none) : st.demo ? 'Sample figures, not your house' : `Updated ${SC.ago(now - live.at)}`;
      age.className = 'age' + (fresh && !st.demo ? ' live' : '');
      extra.textContent = st.progress ? ` · ${st.progress}` : '';
      const old = live && !fresh && !st.trouble && now - live.at < SC.OLD_MIN * 6e4 ? h('div', { class: 'note err' }, h('div', {}, h('b', {}, 'These figures are old.'), ' Sungrow has sent nothing newer. The logger may be offline, or the internet at home may be down.')) : null;
      banner.replaceChildren(...[old].filter(Boolean));

      pic.update({ kw: live && live.kw, soc: live ? live.soc : null, lines, moving: fresh });
      const sum = live && SC.balance(live.kw);
      why.replaceChildren(...(!live ? [st.waiting ? 'Figures appear here with the first reading, usually within 5 minutes.' : st.none] : !fresh ? [`Last known figures, from ${when}. Movement stops when readings are over ${SC.FRESH_MIN} minutes old.`]
        : !lines ? ['Lines need all six power figures, and Sungrow did not send them all.']
          : [sum && !sum.ok ? 'This reading does not add up, so the lines may be off. ' : live.lines ? '' : 'Power on each line is estimated. ', live.lines ? '' : how('Power on each line', 'Sungrow gives the power of the solar, home, battery and grid, but not of each line between them.', 'So solar is counted for the home first, then the battery, then the grid. What the home still needs comes from the battery, then the grid.', 'Anything under 20 W counts as idle. A little power is always lost in the inverter, so the lines add up to slightly less than the solar.')]));

      glide(bat.v, live ? live.soc : null, v => (v == null ? ['—'] : unit(String(Math.round(v)), '%')));
      const soc = live && live.soc != null ? live.soc : 0;
      fill.style.width = soc + '%'; mark.style.left = prefs.low + '%';
      const k = live ? live.kw : {};
      bat.sub.textContent = !live || live.soc == null ? 'No battery reading' : !fresh ? `At ${when}` : k.chg >= SC.IDLE ? `Charging at ${power(k.chg).join(' ')}` : k.dis >= SC.IDLE ? `Powering the home at ${power(k.dis).join(' ')}` : k.chg == null && k.dis == null ? '' : 'Idle';

      const t = st.total = today && live.total && live.total.load != null && live.total.buy != null ? live.total : null, m = t && st.money(t);
      const none = !live ? 'No reading yet' : !today ? 'No readings yet today' : 'Sungrow did not send today’s totals';
      glide(saved.v, m ? m.saved : null, v => (v == null ? '—' : st.cash(v)));
      saved.sub.textContent = !t ? none : !m ? 'Set the electric rate in Settings' : fresh ? 'So far' : `Up to ${when}`;
      const pct = t ? SC.split(t).selfPct : null;
      glide(own.v, pct, v => (v == null ? ['—'] : unit(String(Math.round(v)), '%')));
      own.sub.textContent = !t ? none : pct == null ? 'No home use yet today' : fresh ? 'So far' : `Up to ${when}`;

      est = SC.tonight({ model, now: st.demo && live ? live.at : now, live, low: prefs.low, capacity: prefs.capacity, since: st.since });
      night.hidden = !!est.missing;
      if (!est.missing) {
        answer.textContent = est.already ? `Already ${est.already} your ${prefs.low}% limit` : est.lasts ? 'Yes, until morning' : `Reaches ${prefs.low}% around ${clock(est.at).replace(' ', '\u00a0')}`;
        const at = v => Math.max(0, Math.min(100, (v - 1080) / 7.2)), a = at(est.from), b = Math.max(a, at(Math.min(est.end, 1800)));
        past.style.width = a + '%'; span.style.left = a + '%'; span.style.width = b - a + '%';
        spanEnd.textContent = est.already ? 'Grid only' : 'Battery, then grid'; if (est.lasts) spanEnd.textContent = 'Battery all night';
        nightBar.setAttribute('aria-label', `${answer.textContent}. Bar from 6 PM to 6 AM.`);
        facts.replaceChildren(...[
          h('p', {}, est.expected ? [h('b', {}, 'Expected tonight: '), `starts at about ${Math.round(est.soc)}% at 6\u00a0PM`] : `From ${Math.round(est.soc)}% now`),
          h('p', { class: 'muted' }, `${SC.fmt(est.energy)} kWh above your limit, usual night load ${power(est.avg).join('\u00a0')}`),
          est.charging && h('p', { class: 'muted' }, 'Solar is still charging the battery, so this may improve.')].filter(Boolean));
      }
      drawAhead(live, now);
    }

    function drawAhead(live, now) {
      sun = st.demo ? null : SC.outlook({ model: st.model, sky: st.sky, live: st.lost ? null : live, now, since: st.since, low: st.prefs.low, capacity: st.prefs.capacity });
      ahead.hidden = !sun || !!sun.missing;
      if (ahead.hidden) return;
      spare.hidden = !sun.extraNow;
      if (sun.extraNow) spare.textContent = `Good time for big appliances: about ${sun.extraNow.toFixed(1)}\u00a0kW to spare now`;
      const late = sun.today.left < 1, block = (name, d) => { const w = SC.skyWords(d), past = d === sun.today && d.best && d.best.to <= SC.manila(now).min;
        return h('div', {}, h('p', { class: 'muted' }, name), h('div', { class: 'v' }, String(Math.round(d.kwh)), h('small', {}, 'kWh')), w.sun && h('p', {}, w.sun[0].toUpperCase() + w.sun.slice(1)), d === sun.today && d.left < d.kwh - 1 && h('p', { class: 'muted' }, `About ${Math.round(d.left)} kWh still to come`), w.best && !past && h('p', { class: 'muted' }, `Best for appliances: ${w.best}`)); };
      suns.replaceChildren(...[!late && block('Today', sun.today), block('Tomorrow', sun.tomorrow)].filter(Boolean));
      const f = SC.skyWords(sun.tomorrow).fill;
      fills.textContent = f ? `${f} tomorrow.` : '';
    }

    function drawChart(force) {
      const { live, model } = st, day = live ? live.day : null, c = day && model.curve(day);
      chart.hidden = !c;
      if (!c) { chartKey = ''; return; }
      const id = [day, live.min, c.min.length, st.demo].join();
      if (!force && id === chartKey) return;
      chartKey = id;
      chart.querySelector('h2').textContent = st.demo || day === SC.manila(st.now).day ? 'Today' : `Last readings, ${day}`;
      // Leave a hole where readings are missing, instead of drawing a line across it.
      const at = [], from = [];
      c.min.forEach((m, i) => {
        if (m > live.min) return;
        if (at.length && m - at[at.length - 1] > 30) { at.push((m + at[at.length - 1]) / 2); from.push(-1); }
        at.push(m); from.push(i);
      });
      const pull = a => from.map(i => (i < 0 || !a ? null : a[i]));
      const xs = at.map((m, i) => ({ label: '', name: from[i] < 0 ? 'Between readings' : clock(m) })), pos = at.map(m => m / 1440);
      const xTicks = [0, 6, 12, 18, 24].map(x => ({ at: x / 24, label: ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][x / 6] }));
      const soc = pull(c.soc), feed = pull(c.kw.feed);
      const say2 = v => power(v).join(' ');
      SC.lines(kwBox, { xs, pos, xTicks, unit: 'kW', height: 220, left: 38, label: 'Solar, home use and grid power today', format: say2, none: 'No readings here',
        series: [{ name: 'solar', color: '--solar', vals: pull(c.kw.pv), area: true }, { name: 'home use', color: '--home', vals: pull(c.kw.load) }, { name: 'bought from grid', color: '--gridc', vals: pull(c.kw.buy) }],
        also: i => [feed[i] >= SC.IDLE && { name: 'sent to grid', value: say2(feed[i]) }, soc[i] != null && { name: 'battery', color: '--battery', value: Math.round(soc[i]) + '%' }].filter(Boolean) });
      SC.lines(socBox, { xs, pos, xTicks, unit: '%', height: 130, left: 38, max: 100, digits: 0, label: 'Battery level today', none: 'No readings here', series: [{ name: 'battery', color: '--battery', vals: soc, area: true }] });
      const hole = from.indexOf(-1);
      chartNote.textContent = st.demo ? '' : at[0] > 30 ? `There are no readings before ${clock(at[0])} yet. SolarCerv asks Sungrow for them again every hour.` : hole > 0 ? 'Gaps are times without readings. SolarCerv asks Sungrow for them again every hour.' : '';
    }
    return { el, slot, update, tick, redraw: () => { if (st) drawChart(true); } };
  };
})(globalThis);
