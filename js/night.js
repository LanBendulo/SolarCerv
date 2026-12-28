/* The Night screen: 6 PM to 6 AM, next to the nights before it. Sums are in core.js. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, fmt, power, clock } = SC;
  const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

  /* ctx: {explain, name(day), short(day), lowText(low)} */
  SC.Night = function (ctx) {
    let st = null, picked = null, list = [], key = null, cmp = null;
    const how = (title, ...text) => h('button', { class: 'link how', onclick: () => ctx.explain(title, text.map(t => (typeof t === 'function' ? t() : t)).filter(Boolean)) }, 'How is this calculated?');
    const pick = k => { picked = k === list[list.length - 1] ? null : k; update(st); };

    const back = h('button', { 'aria-label': 'Previous night', onclick: () => pick(list[list.indexOf(key) - 1]) }, '‹'), next = h('button', { 'aria-label': 'Next night', onclick: () => pick(list[list.indexOf(key) + 1]) }, '›');
    const choose = h('select', { 'aria-label': 'Choose night', onchange: e => pick(e.target.value) });

    const title = h('h2', {}), total = h('div', { class: 'huge' }), verdict = h('p', { class: 'verdict' }), part = h('p', { class: 'muted' });
    const kwBox = h('div', {}), socBox = h('div', {}), li = (name, c) => h('li', {}, h('i', { class: 'ln', style: `background:var(${c})` }), name);
    const sky = h('section', { class: 'card sky-night night-hero' }, h('div', {}, title, total, verdict, part),
      h('div', {}, h('ul', { class: 'legend' }, li('Home use', '--home'), li('Bought from grid', '--gridc')), kwBox, h('h3', { class: 'mini' }, 'Battery level'), socBox));

    const tile = name => { const v = h('div', { class: 'v' }), sub = h('p', { class: 'muted' }), t = h('h2', {}, name); return { v, sub, t, el: h('section', { class: 'card tile' }, t, v, sub) }; };
    const avg = tile('Average load'), bought = tile('Bought from grid'), cost = tile('Cost'), low = tile('Battery reached limit');
    const fill = (t, [n, u], sub) => { t.v.replaceChildren(n, u ? h('small', {}, u) : ''); t.sub.textContent = sub || ''; };

    const cmpHead = h('h2', {}, 'Compared with earlier nights'), cmpBody = h('div', {});
    const compare = h('section', { class: 'card' }, cmpHead, cmpBody,
      how('Compared with earlier nights', () => (cmp ? `“Usual” is the average of the ${plural(cmp.nights, 'full night')} before this one, 7 at most. The usual battery time is the middle one of the nights that reached ${st.low}%.` : '“Usual” is the average of up to 7 full nights before the one shown.'),
        'A night counts as full with at least 11.5 of its 12 hours of readings.', 'Sungrow only gives totals for whole days, so night figures are added up from its 5-minute readings.', () => (st.since ? `Nights before ${ctx.short(st.since)} are left out of the average.` : null)));
    const barBox = h('div', {}), recent = h('section', { class: 'card' }, h('div', { class: 'chart-head' }, h('h2', {}, 'Recent nights'), h('p', {}, 'Tap a night to see it'),
      h('ul', { class: 'legend' }, h('li', {}, h('i', { style: 'background:var(--battery)' }), 'Battery and solar'), h('li', {}, h('i', { style: 'background:var(--gridc)' }), 'Grid'))), barBox);
    const allBox = h('div', { class: 'facts' }), all = h('section', { class: 'card' }, h('h2', {}, 'All your nights'), allBox);

    const body = h('div', {}, h('div', { class: 'nav' }, h('div', { class: 'step' }, back, choose, next)), sky, h('div', { class: 'big-tiles four' }, avg.el, bought.el, cost.el, low.el), h('div', { class: 'save-grid' }, compare, recent), all);
    const empty = h('section', { class: 'card state' }, h('h2', {}, 'No night readings yet'), h('p', {}, 'Nights need readings through the evening. They come by themselves with live data, or import the Daily reports for two days in a row.'));
    const el = h('div', { class: 'night' }, h('h2', { class: 'say' }, 'Nights, 6 PM to 6 AM'), empty, body);

    /* s: {model, rate, cash, low, since, now} */
    function update(s) {
      st = s;
      const { model } = s, seen = Object.fromEntries(model.keys('day').map(d => [d, model.night(d)]).filter(x => x[1]));
      list = Object.keys(seen);
      empty.hidden = list.length > 0; body.hidden = !list.length;
      if (!list.length) return;
      key = picked && seen[picked] ? picked : list[list.length - 1];
      const i = list.indexOf(key), n = seen[key], l = model.batteryLow(key, s.low), t = SC.manila(s.now);
      const running = (t.min >= 1080 && key === t.day) || (t.min < 360 && key === SC.before('day', t.day));
      cmp = SC.compareNight(model, key, s);
      back.disabled = i <= 0; next.disabled = i >= list.length - 1;
      const opts = [...list].reverse().join();
      if (choose._k !== opts) { choose._k = opts; choose.replaceChildren(...[...list].reverse().map(k => h('option', { value: k }, ctx.name(k)))); }
      choose.value = key;

      title.textContent = running ? 'Tonight so far' : `Night of ${ctx.short(key)}`;
      SC.glide(total, n.load, v => [fmt(v), h('small', {}, 'kWh')]);
      const d = n.complete && cmp && cmp.load ? Math.round((n.load / cmp.load - 1) * 100) : null;
      verdict.textContent = d == null ? '' : Math.abs(d) < 3 ? 'About the same as usual' : `${Math.abs(d)}% ${d > 0 ? 'more' : 'less'} than usual`;
      part.textContent = n.complete ? '' : running ? `${fmt(n.hours)} of 12 hours so far` : `Only ${fmt(n.hours)} of 12 hours have readings, so the real total is higher.${key === SC.before('day', t.day) ? ' SolarCerv asks Sungrow for the rest every hour.' : ''}`;

      const sofar = n.complete ? '' : running ? 'So far' : `From ${fmt(n.hours)} of 12 hours`;
      fill(avg, power(n.avg), sofar);
      fill(bought, n.bought == null ? ['—'] : [fmt(n.bought), 'kWh'], n.bought == null ? 'No grid readings' : sofar || (n.load > 0 ? `${Math.round(Math.min(1, n.bought / n.load) * 100)}% of the night’s load` : ''));
      fill(cost, n.bought == null || !s.rate ? ['—'] : [s.cash(n.bought * s.rate)], !s.rate ? 'Set the electric rate in Settings' : n.bought == null ? 'No grid readings' : sofar || `At ${s.cash(s.rate)} per kWh`);
      low.t.textContent = `Battery reached ${s.low}%`;
      const words = !l ? '—' : ctx.lowText(l);
      fill(low, [words], !l ? 'No battery readings' : l.hit ? (l.key === key && l.min < 1080 ? 'Already low before 6 PM' : l.key === key ? 'Same evening' : 'Next morning') : l.gap ? `No readings ${clock(l.gap[0])} to ${clock(l.gap[1])}` : '');
      low.el.classList.toggle('words', !(l && l.hit && !l.late) && !!l);

      drawCompare(n, l); drawAll(seen); draw(seen);
    }

    function drawCompare(n, l) {
      if (!cmp) { cmpBody.replaceChildren(h('p', { class: 'muted' }, 'There are no earlier full nights to compare with yet.')); return; }
      /* The change between the two numbers as shown, so the row adds up. */
      const diff = (a, b, show, step) => { if (a == null || b == null) return '—'; const x = Math.round(a / step) - Math.round(b / step); return x ? `${x > 0 ? '▲' : '▼'} ${show(Math.abs(x) * step)}` : 'Same'; };
      const kwh = v => (v == null ? '—' : `${fmt(v)} kWh`), kw = v => power(v).join(' '), m = v => (v == null || !st.rate ? '—' : st.cash(v * st.rate));
      const mine = l && l.hit && !l.late ? l.min + (l.key === key ? 0 : 1440) : null, gap = mine != null && cmp.low != null ? mine - cmp.low : null;
      const span = x => (x >= 60 ? `${Math.floor(x / 60)}h${x % 60 ? ` ${x % 60}m` : ''}` : `${x} min`);
      const rows = [['Total load', kwh(n.load), kwh(cmp.load), diff(n.load, cmp.load, kwh, 0.1)], ['Average load', kw(n.avg), kw(cmp.avg), diff(n.avg, cmp.avg, kw, Math.max(n.avg, cmp.avg) >= 1 ? 0.01 : 0.001)],
        ['Bought', kwh(n.bought), kwh(cmp.bought), diff(n.bought, cmp.bought, kwh, 0.1)], ['Cost', m(n.bought), m(cmp.bought), st.rate && cmp.bought != null && n.bought != null ? diff(n.bought * st.rate, cmp.bought * st.rate, st.cash, 0.01) : '—'],
        [`Battery at ${st.low}%`, l ? ctx.lowText(l) : '—', cmp.low == null ? 'Not reached' : clock(cmp.low % 1440), gap == null ? '—' : gap ? `${span(Math.abs(gap))} ${gap > 0 ? 'later' : 'earlier'}` : 'Same']];
      cmpBody.replaceChildren(h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, ['', n.complete ? 'This night' : 'So far', 'Usual', ...(n.complete ? ['Change'] : [])].map(x => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, rows.map(r => h('tr', {}, r.slice(0, n.complete ? 4 : 3).map((c, i) => h(i ? 'td' : 'th', { scope: i ? null : 'row' }, c)))))),
        ...(n.complete ? [] : [h('p', { class: 'muted fine' }, '“Usual” is for a full night. The change shows once this night is complete.')]));
    }

    function drawAll(seen) {
      const { model, since } = st, full = Object.entries(seen).filter(([k, n]) => k >= since && n.complete);
      all.hidden = !full.length;
      if (!full.length) return;
      const sum = f => full.reduce((a, x) => a + (x[1][f] || 0), 0), lows = full.map(([k]) => model.batteryLow(k, st.low)).filter(l => l && (l.hit || !l.gap));
      const fact = (v, u, text) => h('div', {}, h('div', { class: 'v' }, v, u && h('small', {}, u)), h('p', { class: 'muted' }, text));
      allBox.replaceChildren(...[fact(String(full.length), null, `full ${full.length === 1 ? 'night' : 'nights'}${since ? ` since ${ctx.short(since)}` : ''}`), fact(fmt(sum('load') / full.length), 'kWh', `a night, ${fmt(sum('load'))} kWh in all`), fact(...power(sum('load') / sum('hours')), 'average load'),
        st.rate && fact(st.cash(sum('bought') * st.rate / full.length), null, 'bought a night'), lows.length && fact(`${lows.filter(l => l.hit).length} of ${lows.length}`, null, `nights reached ${st.low}%`)].filter(Boolean));
    }

    function draw(seen) {
      const { model } = st, raw = model.twoDays(key).filter(p => p.t >= 1080 && p.t <= 1800), pts = [];
      for (const p of raw) { const q = pts[pts.length - 1]; if (q && p.t - q.t > 30) pts.push({ t: (p.t + q.t) / 2, hole: true }); pts.push(p); }
      const get = f => pts.map(p => (p.hole || p[f] == null ? null : p[f])), soc = get('soc');
      const xs = pts.map(p => ({ label: '', name: p.hole ? 'Between readings' : clock(p.t % 1440) })), pos = pts.map(p => (p.t - 1080) / 720);
      const xTicks = [0, 3, 6, 9, 12].map((x, i) => ({ at: x / 12, label: ['6 PM', '9 PM', '12 AM', '3 AM', '6 AM'][i] })), say = v => power(v).join(' ');
      SC.lines(kwBox, { xs, pos, xTicks, unit: 'kW', height: 200, left: 38, label: 'Home use and grid power through the night', format: say, none: 'No readings here',
        series: [{ name: 'home use', color: '--home', vals: get('load'), area: true }, { name: 'bought from grid', color: '--gridc', vals: get('buy') }], also: i => (soc[i] == null ? [] : [{ name: 'battery', color: '--battery', value: Math.round(soc[i]) + '%' }]) });
      SC.lines(socBox, { xs, pos, xTicks, unit: '%', height: 140, left: 38, max: 100, digits: 0, label: 'Battery level through the night', none: 'No readings here', mark: { at: st.low, text: `${st.low}% limit` }, series: [{ name: 'battery', color: '--battery', vals: soc, area: true }] });
      const end = Math.max(list.indexOf(key) + 1, Math.min(14, list.length)), show = list.slice(Math.max(0, end - 14), end);
      SC.bars(barBox, { chosen: show.indexOf(key), buckets: show.map(k => { const n = seen[k], g = Math.min(n.bought || 0, n.load); return { key: k, label: String(+k.slice(8)), name: ctx.name(k) + (n.complete ? '' : ` (${fmt(n.hours)} of 12 hours)`), vals: [n.load - g, g] }; }),
        series: [{ name: 'battery and solar', color: '--battery' }, { name: 'grid', color: '--gridc' }], unit: 'kWh', totalName: 'used', label: 'Load of recent nights', onPick: b => { pick(b.key); el.scrollIntoView({ block: 'start' }); }, height: 220 });
    }
    return { el, update, redraw: () => { if (st && !body.hidden) update(st); } };
  };
})(globalThis);
