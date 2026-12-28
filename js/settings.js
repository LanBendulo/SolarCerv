/* The Settings screen. Every change is checked, then saved at once on this device. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h } = SC;

  /* Which numbers make sense. Returns {value} or {error}. */
  const LIMITS = {
    rate: { min: 0.01, max: 1000, say: 'Enter a price above 0, for example 13.48.' },
    credit: { min: 0, max: 1000, blank: true, say: 'Enter 0 or more, or leave it empty.' },
    cost: { min: 1, max: 1e9, blank: true, say: 'Enter the full price you paid, for example 300000.' },
    bill: { min: 1, max: 1e8, blank: true, say: 'Enter your usual monthly bill, for example 9000.' },
    capacity: { min: 0.1, max: 10000, blank: true, say: 'Enter the battery size in kWh, for example 10.' },
    low: { min: 1, max: 99, say: 'Enter a number from 1 to 99.' }
  };
  SC.checkSetting = function (key, text) {
    const l = LIMITS[key], t = String(text).trim().replace(/[₱,\s]/g, '');
    if (t === '') return l.blank ? { value: null } : { error: l.say };
    const n = /^\d*\.?\d+$|^\d+\.$/.test(t) ? Number(t) : NaN;
    return n >= l.min && n <= l.max ? { value: n } : { error: l.say };
  };

  /* ctx: {prefs, changed(key), rows(), push: the notifications card or null} */
  SC.Settings = function (ctx) {
    const { prefs } = ctx, said = h('span', { class: 'saved-tag', role: 'status' });
    let timer;
    const save = key => { ctx.changed(key); said.textContent = 'Saved'; said.classList.add('show'); clearTimeout(timer); timer = setTimeout(() => said.classList.remove('show'), 1800); };
    function field(key, label, hint, unit, before) {
      const id = 'set-' + key, err = h('p', { class: 'form-err', id: id + '-err', role: 'alert' });
      const show = v => (v == null ? '' : v >= 1000 ? v.toLocaleString('en-US') : String(v));
      const input = h('input', { id, inputmode: 'decimal', autocomplete: 'off', value: show(prefs[key]), 'aria-describedby': id + '-hint ' + id + '-err' });
      input.addEventListener('change', () => {
        const r = SC.checkSetting(key, input.value);
        err.textContent = r.error || ''; input.setAttribute('aria-invalid', String(!!r.error));
        if (r.error) return; // the old value stays in use
        prefs[key] = r.value; input.value = show(r.value); save(key);
      });
      input.addEventListener('keydown', e => { if (e.key === 'Enter') input.blur(); });
      return h('div', { class: 'field' }, h('div', {}, h('label', { for: id }, label), h('p', { class: 'muted', id: id + '-hint' }, hint), err),
        h('div', { class: 'unit-box' }, before && h('span', {}, before), input, unit && h('span', {}, unit)));
    }
    const group = (title, ...rows) => h('section', { class: 'card group' }, h('h2', {}, title), rows);

    const credit = field('credit', 'Credit per kWh sent back', 'What Davao Light pays you. It is on your bill.', 'per kWh', prefs.currency);
    const net = h('input', { type: 'checkbox', role: 'switch', id: 'set-net', class: 'switch', checked: !!prefs.net });
    credit.hidden = !prefs.net;
    net.addEventListener('change', () => { prefs.net = net.checked; credit.hidden = !net.checked; save('net'); });
    const theme = h('div', { class: 'seg', role: 'group', 'aria-label': 'Theme' }, [['auto', 'Auto'], ['light', 'Light'], ['dark', 'Dark']].map(([v, t]) => h('button', { 'aria-pressed': String(prefs.theme === v), onclick: e => {
      prefs.theme = v; theme.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === e.currentTarget))); save('theme');
    } }, t)));
    const cur = h('input', { id: 'set-cur', maxlength: 4, value: prefs.currency, class: 'short' });
    cur.addEventListener('change', () => { prefs.currency = cur.value.trim(); save('currency'); });

    const el = h('div', { class: 'settings' }, h('div', { class: 'say-row' }, h('h2', { class: 'say' }, 'Settings'), said), ctx.notes,
      h('div', { class: 'set-grid' },
        group('Electricity',
          field('rate', 'Electric rate', 'Your Davao Light price, used until your first real bill in Savings. Each bill then brings its own rate.', 'per kWh', prefs.currency),
          field('bill', 'Monthly bill before solar', 'Used to compare with what you pay now.', 'a month', prefs.currency),
          h('div', { class: 'field' }, h('div', {}, h('label', { for: 'set-net' }, 'Net metering'), h('p', { class: 'muted' }, 'Turn on only if Davao Light pays you for power you send back.')), net), credit),
        group('Solar system',
          field('cost', 'System cost', 'Used for the payback bar.', null, prefs.currency),
          field('capacity', 'Total battery capacity', 'Used to estimate if the battery lasts the night.', 'kWh'),
          field('low', 'Low-battery limit', 'Alerts use this: in the app, and on phones with notifications on.', '%')),
        ctx.push,
        group('Look',
          h('div', { class: 'field' }, h('div', {}, h('b', {}, 'Theme'), h('p', { class: 'muted' }, 'Auto follows this device.')), theme),
          h('div', { class: 'field' }, h('div', {}, h('label', { for: 'set-cur' }, 'Currency symbol')), cur)),
        h('section', { class: 'card group' }, h('h2', {}, 'Data'), h('div', { class: 'data-rows' }))),
      h('p', { class: 'muted fine' }, 'Settings are saved on this device only.'));
    /* Only the parts that can change by themselves, so nobody loses what they are typing. */
    function update() {
      if (!ctx.notes.isConnected || ctx.notes.parentNode !== el) el.firstChild.after(ctx.notes); // the alerts move from screen to screen
      const key = JSON.stringify(ctx.rows().map(r => r.slice(0, 3)));
      if (update.key === key) return;
      update.key = key;
      el.querySelector('.data-rows').replaceChildren(...ctx.rows().map(([title, text, label, go, main]) => h('div', { class: 'field' }, h('div', {}, h('b', {}, title), h('p', { class: 'muted' }, text)), label && h('button', { class: main ? 'primary' : null, onclick: go }, label))));
    }
    return { el, update };
  };
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
