/* The "Solar forecast" card on Home and its shortcut at the top. The sums are in sky.js; this only draws them. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, s } = SC;
  const FROM = 5, TO = 19, N = TO - FROM, at = hour => (hour - FROM) / N * 100 + '%';
  const short = x => SC.clock(x * 60 % 1440).replace(':00', ''), big = t => t[0].toUpperCase() + t.slice(1);

  /* A picture of the day: sun, sun behind a cloud, or cloud. It shows sunlight against the last days, not rain. */
  function weather(sun) {
    const v = s('svg', { viewBox: '0 0 48 48', class: 'fc-sky', 'aria-hidden': 'true' }), kind = sun == null || sun >= 0.9 ? 'sun' : sun >= 0.6 ? 'part' : 'cloud';
    if (kind !== 'cloud') {
      const [x, y, r] = kind === 'sun' ? [24, 24, 9] : [30, 17, 7], rays = Array.from({ length: 8 }, (_, i) => { const a = i * Math.PI / 4, p = q => `${(x + Math.cos(a) * q).toFixed(1)},${(y + Math.sin(a) * q).toFixed(1)}`; return `M${p(r + 4)}L${p(r + 8)}`; });
      v.append(s('path', { class: 'ray', d: rays.join('') }), s('circle', { class: 'disc', cx: x, cy: y, r }));
    }
    if (kind !== 'sun') v.append(s('path', { class: 'puff', d: 'M14 40a8 8 0 0 1-1-15.9A11 11 0 0 1 34 22a9 9 0 0 1 1 18Z' }));
    return v;
  }
  function battery(level) { // how full it is drawn: 1, 0.6 or 0.3
    const v = s('svg', { viewBox: '0 0 34 18', class: 'fc-bat', 'aria-hidden': 'true' });
    v.append(s('rect', { class: 'shell', x: 1, y: 1, width: 28, height: 16, rx: 4 }), s('rect', { class: 'knob', x: 30.5, y: 6, width: 2.5, height: 6, rx: 1 }), s('rect', { class: 'juice', x: 4, y: 4, width: 22 * level, height: 10, rx: 2 }));
    return v;
  }

  /* One day: hour bars from 5 AM to 7 PM. The best hours stand in a band, hours that are over are grey. */
  function plot(name, d, top, min) {
    const now = min == null || min < FROM * 60 || min > TO * 60 ? null : min / 60, w = SC.skyWords(d), list = d.hours.slice(FROM, TO);
    const bars = list.map((v, i) => { const x = FROM + i, best = d.best && x * 60 >= d.best.from && x * 60 < d.best.to; return h('i', { class: (min != null && (x + 1) * 60 <= min ? 'over' : best ? 'best' : ''), style: `height:${v > 0.02 ? Math.max(2, v / top * 100) : 0}%` }); });
    const el = h('div', { class: 'fc-plot', role: 'img', tabindex: 0, 'aria-label': `${name}: about ${Math.round(d.kwh)} kWh of solar, hour by hour from ${short(FROM)} to ${short(TO)}.${w.best ? ` Strongest sun from ${w.best}.` : ''} Use the arrow keys for each hour.` },
      d.best && h('div', { class: 'fc-band', style: `left:${at(d.best.from / 60)};right:${100 - parseFloat(at(d.best.to / 60))}%` }, h('span', {}, 'Best hours')),
      h('div', { class: 'fc-bars' }, bars), now != null && h('b', { class: 'fc-now', style: `left:${at(now)}` }, h('span', {}, 'Now')));
    const axis = h('div', { class: 'fc-axis', 'aria-hidden': 'true' }, [6, 9, 12, 15, 18].filter(x => now == null || Math.abs(x - now) > 1.6).map(x => h('span', { style: `left:${at(x)}` }, short(x))));
    const wide = () => el.clientWidth / N;
    SC.interact(el, N, i => wide() * (i + 0.5), (i, x) => {
      bars.forEach((b, j) => b.classList.toggle('on', i === j));
      if (i >= 0) SC.showTip(x, el.getBoundingClientRect().top - 12, `${short(FROM + i)} to ${short(FROM + i + 1)}`, [{ name: 'solar expected', color: '--solar', value: SC.fmt(list[i]) + ' kWh' }]);
    });
    return h('div', { class: 'fc-chart' }, el, axis);
  }

  SC.Forecast = function (how) {
    const lead = h('div', { class: 'answer' }), days = h('div', { class: 'fc-days' }), note = h('p', { class: 'muted fine' }, 'Tap a bar for its hour. Weather from ', h('a', { class: 'link', href: 'https://open-meteo.com/', target: '_blank', rel: 'noopener noreferrer' }, 'Open-Meteo.com'));
    const el = h('section', { class: 'card ahead', hidden: true, tabindex: -1 }, h('div', { class: 'row' }, h('h2', {}, 'Solar forecast'), h('span', { class: 'tag' }, 'Estimate')), lead, days, how, note);
    const chipIcon = h('span', {}), chipText = h('span', {});
    const chip = h('button', { class: 'fc-chip', hidden: true, onclick: () => { el.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth', block: 'start' }); el.focus({ preventScroll: true }); } }, chipIcon, chipText);
    let drawn = '';

    /* sun: from SC.outlook, or null. o: {now, full: the battery was already full today} */
    function update(sun, o) {
      el.hidden = chip.hidden = !sun || !!sun.missing;
      if (el.hidden) { drawn = ''; return; }
      const min = SC.manila(o.now).min, a = sun.today, b = sun.tomorrow, late = a.left < 1, spare = sun.extraNow ? sun.extraNow.toFixed(1) : null;
      const id = JSON.stringify([a.day, Math.floor(min / 5), a.hours, b.hours, a.fill, b.fill, o.full, late, spare]);
      if (id === drawn) return; // so a value being read stays on the screen
      drawn = id;
      const wa = SC.skyWords(a), wb = SC.skyWords(b), end = a.best ? short(a.best.to / 60) : '';
      lead.textContent = spare ? `Good time for big appliances: about ${spare}\u00a0kW to spare now`
        : a.best && min < a.best.from ? `Run big appliances today, ${wa.best}` : a.best && min < a.best.to ? `Best time for big appliances: now until ${end}`
          : b.best ? `Next best time for big appliances: tomorrow, ${wb.best}` : 'Little sun ahead';
      const top = Math.max(0.5, ...(late ? [] : a.hours), ...b.hours);
      const day = (name, d, w, isToday) => {
        const done = isToday && o.full, fill = done ? 'The battery got full today' : w.fill;
        return h('div', { class: 'fc-day' },
          h('div', { class: 'fc-head' }, weather(d.sun), h('div', {}, h('h3', {}, name), h('p', { class: 'muted' }, w.sun ? big(w.sun) : '')), h('div', { class: 'fc-sum' }, h('div', { class: 'v' }, String(Math.round(d.kwh)), h('small', {}, 'kWh')), isToday && d.left < d.kwh - 1 && h('p', { class: 'muted' }, `${Math.round(d.left)} still to come`))),
          plot(name, d, top, isToday ? min : null),
          fill && h('p', { class: 'fc-fill' }, battery(done || d.fill >= 0.8 ? 1 : d.fill <= 0.2 ? 0.3 : 0.6), fill));
      };
      days.replaceChildren(...[!late && day('Today', a, wa, true), day('Tomorrow', b, wb, false)].filter(Boolean));
      const d = late ? b : a;
      chipIcon.replaceChildren(weather(d.sun)); chipText.textContent = `Solar forecast: ${Math.round(d.kwh)} kWh ${late ? 'tomorrow' : 'today'}`;
    }
    return { el, chip, update };
  };
})(globalThis);
