/* The Day screen: 12 AM to 12 AM, next to the days before it. Sums are in core.js. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, fmt, power, clock } = SC;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /* ctx: {explain, name(day), short(day)} */
  SC.Day = function (ctx) {
    let st = null, picked = null, list = [], key = null, cmp = null;
    const how = (title, ...text) => h('button', { class: 'link how', onclick: () => ctx.explain(title, text.map(t => (typeof t === 'function' ? t() : t)).filter(Boolean)) }, 'How is this calculated?');
    const pick = k => { picked = k === list[list.length - 1] ? null : k; update(st); };

    const back = h('button', { 'aria-label': 'Previous day', onclick: () => pick(list[list.indexOf(key) - 1]) }, '‹'), next = h('button', { 'aria-label': 'Next day', onclick: () => pick(list[list.indexOf(key) + 1]) }, '›');
    const choose = h('select', { 'aria-label': 'Choose day', onchange: e => pick(e.target.value) });

    const title = h('h2', {}), total = h('div', { class: 'huge' }), verdict = h('p', { class: 'verdict' }), part = h('p', { class: 'muted' });
    const kwBox = h('div', {}), socBox = h('div', {}), li = (name, c) => h('li', {}, h('i', { class: 'ln', style: `background:var(${c})` }), name);
    const sky = h('section', { class: 'card day-hero' }, h('div', {}, title, total, verdict, part),
      h('div', {}, h('ul', { class: 'legend' }, li('Solar', '--solar'), li('Home use', '--home'), li('Bought from grid', '--gridc')), kwBox, h('h3', { class: 'mini' }, 'Battery level'), socBox));

    const tile = name => { const v = h('div', { class: 'v' }), sub = h('p', { class: 'muted' }), t = h('h2', {}, name); return { v, sub, t, el: h('section', { class: 'card tile' }, t, v, sub) }; };
    const avg = tile('Average load'), bought = tile('Bought from grid'), cost = tile('Cost'), low = tile('Battery reached limit');
    const fill = (t, [n, u], sub) => { t.v.replaceChildren(n, u ? h('small', {}, u) : ''); t.sub.textContent = sub || ''; };

    const cmpBody = h('div', {});
    const compare = h('section', { class: 'card' }, h('h2', {}, 'Compared with earlier days'), cmpBody,
      how('Compared with earlier days', () => (cmp ? `“Usual” is the average of the ${plural(cmp.days, 'full day')} before this one, 7 at most.` : '“Usual” is the average of up to 7 full days before the one shown.'),
        'A day runs from 12 AM to 12 AM. Its kWh are Sungrow’s own daily totals. Average load is the home use divided by the hours.', () => (st.since ? `Days before ${ctx.short(st.since)} are left out of the average.` : null)));
    const barBox = h('div', {}), recent = h('section', { class: 'card' }, h('div', { class: 'chart-head' }, h('h2', {}, 'Recent days'), h('p', {}, 'Tap a day to see it'),
      h('ul', { class: 'legend' }, h('li', {}, h('i', { style: 'background:var(--battery)' }), 'Battery and solar'), h('li', {}, h('i', { style: 'background:var(--gridc)' }), 'Grid'))), barBox);
    const allBox = h('div', { class: 'facts' }), all = h('section', { class: 'card' }, h('h2', {}, 'All your days'), allBox);

    const body = h('div', {}, h('div', { class: 'nav' }, h('div', { class: 'step' }, back, choose, next)), sky, h('div', { class: 'big-tiles four' }, avg.el, bought.el, cost.el, low.el), h('div', { class: 'save-grid' }, compare, recent), all);
    const empty = h('section', { class: 'card state' }, h('h2', {}, 'No daily figures yet'), h('p', {}, 'They come by themselves with live data, or import a Daily or Monthly report.'));
    const el = h('div', { class: 'day' }, h('h2', { class: 'say' }, 'Day, 12 AM to 12 AM'), empty, body);

    /* s: {model, rate, rateOf, cash, low, since, today} */
    function update(s) {
      st = s;
      const { model } = s, seen = Object.fromEntries(model.keys('day').map(d => [d, SC.dayUse(model, d, s)]).filter(x => x[1]));
      list = Object.keys(seen);
      empty.hidden = list.length > 0; body.hidden = !list.length;
      if (!list.length) return;
      key = picked && seen[picked] ? picked : list[list.length - 1];
      const i = list.indexOf(key), n = seen[key], l = SC.dayLow(model, key, s.low), running = key === s.today;
      cmp = SC.compareDay(model, key, s); st.price = SC.rateOn(s, key);
      back.disabled = i <= 0; next.disabled = i >= list.length - 1;
      const opts = [...list].reverse().join();
      if (choose._k !== opts) { choose._k = opts; choose.replaceChildren(...[...list].reverse().map(k => h('option', { value: k }, ctx.name(k)))); }
      choose.value = key;

      title.textContent = running ? 'Home use today so far' : `Home use on ${ctx.short(key)}`;
      SC.glide(total, n.load, v => [fmt(v), h('small', {}, 'kWh')]);
      const d = n.complete && cmp && cmp.load ? Math.round((n.load / cmp.load - 1) * 100) : null;
      verdict.textContent = d == null ? '' : Math.abs(d) < 3 ? 'About the same as usual' : `${Math.abs(d)}% ${d > 0 ? 'more' : 'less'} than usual`;
      part.textContent = n.complete ? '' : running ? `${fmt(n.hours)} of 24 hours so far` : key < s.since ? 'The system was only put in that night, so this is not a full day.' : `Only ${fmt(n.hours)} of 24 hours have readings, so the real total may be higher.`;

      const sofar = n.complete ? '' : running ? 'So far' : n.hours ? `From ${fmt(n.hours)} of 24 hours` : 'Not a full day';
      fill(avg, power(n.avg), sofar);
      fill(bought, n.bought == null ? ['—'] : [fmt(n.bought), 'kWh'], n.bought == null ? 'No grid readings' : sofar || (n.load > 0 ? `${Math.round(Math.min(1, n.bought / n.load) * 100)}% of the day’s load` : ''));
      fill(cost, n.bought == null || !st.price ? ['—'] : [s.cash(n.bought * st.price)], !st.price ? 'Set the electric rate in Settings' : n.bought == null ? 'No grid readings' : sofar || `At ${s.cash(st.price)} per kWh`);
      low.t.textContent = `Battery reached ${s.low}%`;
      fill(low, [lowText(l, running)], !l ? 'No battery readings' : l.hits.length > 1 ? `Again at ${l.hits.slice(1).map(x => clock(x.min)).join(' and ')}` : l.hits.length ? (l.below ? `It also started the day at ${st.low}% or lower` : '') : l.gap ? `No readings ${clock(l.gap[0])} to ${clock(l.gap[1])}` : l.below ? `It started the day at ${st.low}% or lower` : '');
      low.el.classList.toggle('words', !!l && !(l.hits.length && !l.hits[0].late));

      drawCompare(n, l); drawAll(seen); draw(seen);
    }

    const lowText = (l, running) => (!l ? '—' : l.hits.length ? (l.hits[0].late ? 'Before ' : '') + clock(l.hits[0].min) : l.gap ? 'Not known' : l.below ? `Before ${clock(l.from <= 10 ? 0 : l.from)}` : running ? 'Not yet' : `Stayed above ${st.low}%`);

    function drawCompare(n, l) {
      if (!cmp) { cmpBody.replaceChildren(h('p', { class: 'muted' }, 'There are no earlier full days to compare with yet.')); return; }
      /* The change between the two numbers as shown, so the row adds up. */
      const diff = (a, b, show, step) => { if (a == null || b == null) return '—'; const x = Math.round(a / step) - Math.round(b / step); return x ? `${x > 0 ? '▲' : '▼'} ${show(Math.abs(x) * step)}` : 'Same'; };
      const kwh = v => (v == null ? '—' : `${fmt(v)} kWh`), kw = v => power(v).join(' ').trim(), m = v => (v == null || !st.price ? '—' : st.cash(v * st.price));
      const pct = v => (v == null ? '—' : Math.round(v) + '%');
      const rows = [['Total load', kwh(n.load), kwh(cmp.load), diff(n.load, cmp.load, kwh, 0.1)], ['Average load', kw(n.avg), kw(cmp.avg), diff(n.avg, cmp.avg, kw, Math.max(n.avg, cmp.avg) >= 1 ? 0.01 : 0.001)],
        ['Bought', kwh(n.bought), kwh(cmp.bought), diff(n.bought, cmp.bought, kwh, 0.1)], ['Cost', m(n.bought), m(cmp.bought), st.price && cmp.bought != null && n.bought != null ? diff(n.bought * st.price, cmp.bought * st.price, st.cash, 0.01) : '—'],
        ['Lowest battery', pct(l && l.least), pct(cmp.least), diff(l && l.least, cmp.least, pct, 1)]];
      cmpBody.replaceChildren(h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, ['', n.complete ? 'This day' : 'So far', 'Usual', ...(n.complete ? ['Change'] : [])].map(x => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, rows.map(r => h('tr', {}, r.slice(0, n.complete ? 4 : 3).map((c, i) => h(i ? 'td' : 'th', { scope: i ? null : 'row' }, c)))))),
        ...(n.complete ? [] : [h('p', { class: 'muted fine' }, '“Usual” is for a full day. The change shows once this day is over.')]));
    }

    function drawAll(seen) {
      const { model, since } = st, full = Object.entries(seen).filter(([k, n]) => k >= since && n.complete);
      all.hidden = !full.length;
      if (!full.length) return;
      const sum = f => full.reduce((a, x) => a + (x[1][f] || 0), 0), lows = full.map(([k]) => SC.dayLow(model, k, st.low)).filter(l => l && (l.hits.length || !l.gap));
      const fact = (v, u, text) => h('div', {}, h('div', { class: 'v' }, v, u && h('small', {}, u)), h('p', { class: 'muted' }, text));
      allBox.replaceChildren(...[fact(String(full.length), null, `full ${full.length === 1 ? 'day' : 'days'}${since ? ` since ${ctx.short(since)}` : ''}`), fact(fmt(sum('load') / full.length), 'kWh', `a day, ${fmt(sum('load'))} kWh in all`), fact(...power(sum('load') / sum('hours')), 'average load'),
        st.price && fact(st.cash(full.reduce((a, [k, x]) => a + (x.bought || 0) * SC.rateOn(st, k), 0) / full.length), null, 'bought a day'), lows.length && fact(`${lows.filter(l => l.hits.length || l.below).length} of ${lows.length}`, null, `days at or below ${st.low}%`)].filter(Boolean));
    }

    function draw(seen) {
      const c = st.model.curve(key), pts = [];
      if (c) c.min.forEach((t, i) => {
        const q = pts[pts.length - 1], at = v => (v ? v[i] : null);
        if (q && t - q.t > 30) pts.push({ t: (t + q.t) / 2, hole: true });
        pts.push({ t, solar: at(c.kw.pv), load: at(c.kw.load), buy: at(c.kw.buy), soc: at(c.soc) });
      });
      const get = f => pts.map(p => (p.hole || p[f] == null ? null : p[f])), soc = get('soc');
      const xs = pts.map(p => ({ label: '', name: p.hole ? 'Between readings' : clock(p.t) })), pos = pts.map(p => p.t / 1440);
      const xTicks = [0, 6, 12, 18, 24].map((x, i) => ({ at: x / 24, label: ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][i] })), say = v => power(v).join(' ');
      SC.lines(kwBox, { xs, pos, xTicks, unit: 'kW', height: 200, left: 38, label: 'Solar, home use and grid power through the day', format: say, none: 'No readings here',
        series: [{ name: 'solar', color: '--solar', vals: get('solar') }, { name: 'home use', color: '--home', vals: get('load'), area: true }, { name: 'bought from grid', color: '--gridc', vals: get('buy') }], also: i => (soc[i] == null ? [] : [{ name: 'battery', color: '--battery', value: Math.round(soc[i]) + '%' }]) });
      SC.lines(socBox, { xs, pos, xTicks, unit: '%', height: 140, left: 38, max: 100, digits: 0, label: 'Battery level through the day', none: 'No readings here', mark: { at: st.low, text: `${st.low}% limit` }, series: [{ name: 'battery', color: '--battery', vals: soc, area: true }] });
      const end = Math.max(list.indexOf(key) + 1, Math.min(14, list.length)), show = list.slice(Math.max(0, end - 14), end);
      SC.bars(barBox, { chosen: show.indexOf(key), buckets: show.map(k => { const n = seen[k], g = Math.min(n.bought || 0, n.load); return { key: k, label: String(+k.slice(8)), name: ctx.name(k) + (n.complete ? '' : ` (${fmt(n.hours)} of 24 hours)`), vals: [n.load - g, g] }; }),
        series: [{ name: 'battery and solar', color: '--battery' }, { name: 'grid', color: '--gridc' }], unit: 'kWh', totalName: 'used', label: 'Home use of recent days', onPick: b => { pick(b.key); el.scrollIntoView({ block: 'start' }); }, height: 220 });
    }
    return { el, update, redraw: () => { if (st && !body.hidden) update(st); } };
  };
})(globalThis);
