/* The Records screen. The ranking is in core.js (SC.records). */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, fmt } = SC;
  /* ctx: {open(day), name(day), short(day)} */
  SC.Records = function (ctx) {
    const lead = h('p', { class: 'muted lead' }), grid = h('div', { class: 'rec-grid' }), el = h('div', { class: 'records' }, h('h2', { class: 'say' }, 'Records'), lead, grid);
    const icon = d => { const v = SC.s('svg', { viewBox: '0 0 24 24', class: 'rec-ico', 'aria-hidden': 'true' }); v.append(SC.s('path', { d })); return v; };
    const KINDS = [
      ['solar', 'Best solar day', '--solar', 'gold', 'M12 7.5a4.5 4.5 0 1 0 0 9 4.5 4.5 0 0 0 0-9M12 1.5v3M12 19.5v3M1.5 12h3M19.5 12h3M4.6 4.6l2.1 2.1M17.3 17.3l2.1 2.1M4.6 19.4l2.1-2.1M17.3 6.7l2.1-2.1'],
      ['home', 'Highest home use', '--home', 'blue', 'M4 11.5 12 4l8 7.5V20h-5.5v-5h-5v5H4z'],
      ['grid', 'Lowest grid use', '--gridc', 'red', 'M8 22 11 3h2l3 19M6 8h12M5 13h14M9.5 14l5.5 8M14.5 14 9 22']];
    /* s: {model, since, today} */
    function update(s) {
      const r = SC.records(s.model, s);
      lead.textContent = !r.days ? '' : `From ${r.days.toLocaleString('en-US')} full ${r.days === 1 ? 'day' : 'days'}${s.since ? ` since ${ctx.short(s.since)}` : ''}. Today counts once it is over.${r.days < 30 ? ' Expect these to change often in the first weeks.' : ''}`;
      if (!r.days) { grid.replaceChildren(h('section', { class: 'card state' }, h('h2', {}, 'No full days yet'), h('p', {}, 'Records start after the first full day of figures.'))); return; }
      grid.replaceChildren(...KINDS.map(([id, title, color, tint, d]) => {
        const top = r[id], max = Math.max(...top.map(x => x.value), 1e-9);
        if (!top.length) return h('section', { class: 'card rec ' + tint }, h('h2', {}, icon(d), title), h('div', { class: 'huge' }, '—'), h('p', { class: 'muted' }, 'These figures are not in your data.'));
        return h('section', { class: 'card rec ' + tint, style: `--c:var(${color})` }, h('h2', {}, icon(d), title), h('div', { class: 'huge' }, fmt(top[0].value), h('small', {}, 'kWh')),
          h('ol', {}, top.map(x => h('li', {}, h('button', { onclick: () => ctx.open(x.key) }, h('span', {}, ctx.name(x.key)), h('b', {}, `${fmt(x.value)} kWh`), h('i', { style: `width:${Math.max(2, x.value / max * 100)}%` }))))));
      }));
    }
    return { el, update };
  };
})(globalThis);
