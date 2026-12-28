/* The parts of the Savings screen that the family fills in together: the grid budget and the real Davao Light bills.
   The sums are in bills.js. Everything is checked again where it is kept. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, fmt } = SC;
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'], nice = d => `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;

  /* ctx: {dialog(title, body, buttons), close(), explain(title, paragraphs), save(change) -> Promise} */
  SC.BillBook = function (ctx) {
    let st = null;
    const how = (title, ...text) => h('button', { class: 'link how', onclick: () => ctx.explain(title, text) }, 'How is this calculated?');
    const say = h('div', { class: 'answer' }), line = h('p', { class: 'muted' }), fill = h('i', {}), track = h('div', { class: 'cmp-track budget-bar', role: 'img' }, fill), set = h('button', { onclick: askBudget });
    const budget = h('section', { class: 'card compare' }, h('div', { class: 'row' }, h('h2', {}, 'Grid budget this month'), set), say, track, line,
      how('Grid budget', 'What you paid so far this month, plus your average of the last full days (30 at most) for each day that is left.', 'It counts grid power at your rate. Fixed charges on the real bill are not in it.', 'A warning shows from the 5th of the month when the month is likely to end over the budget. It also comes as a notification on phones that have them on.'));
    const list = h('div', { class: 'bill-list' }), bills = h('section', { class: 'card' }, h('div', { class: 'row' }, h('h2', {}, 'Your real bills'), h('button', { onclick: () => askBill() }, 'Add a bill')), list,
      how('Your real bills', 'Each bill sets the rate for its own days, and for the days after it until your next bill. Days before your first bill use the rate in Settings.', 'SolarCerv’s figure is the grid power it counted from the first date up to the day before the second. A meter is read at some hour of the day, so a difference of a day’s use is normal.', 'Bills are shared with everybody who signs in to SolarCerv.'));
    const el = h('div', { class: 'save-grid book' }, budget, bills);

    /* s: what the Savings screen gets, plus {book} */
    function update(s) {
      st = s; el.hidden = !s.book;
      if (!s.book) return;
      const b = SC.budget(s.model, { ...s, budget: s.book.budget }), round = v => s.cash(Math.round(v)).replace(/\.00$/, '');
      set.textContent = s.book.budget ? 'Change' : 'Set a budget'; track.hidden = !b; say.hidden = !b;
      if (b) {
        say.textContent = b.over ? `${round(b.spent - b.budget)} over your budget` : b.likely ? 'Likely to go over' : 'Within your budget';
        fill.style.width = Math.min(100, b.spent / b.budget * 100) + '%'; fill.className = b.over ? 'now' : b.likely ? 'warn' : 'good';
        track.setAttribute('aria-label', `${Math.round(b.spent / b.budget * 100)}% of the budget used`);
      }
      line.textContent = !s.book.budget ? 'Choose how much you want to spend on grid power each month. SolarCerv warns you when you are likely to go over.' : !b ? 'No figures for this month yet.'
        : `${round(b.spent)} of ${round(b.budget)} so far${b.from ? `, counted from ${nice(b.from)}` : ''}.${b.expected == null ? ' An estimate for the whole month shows after 3 full days.' : ` The month should end near ${round(b.expected)} (estimate).`}`;
      const all = [...s.book.bills].reverse();
      list.replaceChildren(...(all.length ? all.map(x => item(x, s)) : [h('p', { class: 'muted' }, 'Add your Davao Light bills to use the right rate for each month, and to see how close SolarCerv is to the meter.')]));
    }
    function item(b, s) {
      const c = SC.billCheck(s.model, b, s), off = c.off == null ? null : Math.round(Math.abs(c.off) * 100);
      const mine = c.full ? [`SolarCerv counted ${fmt(c.kwh)} kWh`, off == null ? '.' : off < 1 ? ', the same as the meter.' : `, ${off}% ${c.off > 0 ? 'more' : 'less'} than the meter.`].join('') : `Not compared: SolarCerv has figures for ${c.have} of its ${c.days} days.`;
      return h('div', { class: 'field' }, h('div', {}, h('b', {}, `${nice(b.from)} to ${nice(b.to)}`), h('p', {}, [b.kwh != null && `${fmt(b.kwh)} kWh`, b.pesos != null && s.cash(b.pesos), `${s.cash(b.rate)} per kWh`].filter(Boolean).join(', ')), h('p', { class: 'muted' }, mine)), h('button', { onclick: () => askBill(b), 'aria-label': `Change the bill of ${nice(b.from)} to ${nice(b.to)}` }, 'Change'));
    }

    /* A dialog that stays open, with the reason, when something could not be saved. */
    function form(title, body, read, more) {
      const err = h('p', { class: 'form-err', role: 'alert' }), ok = h('button', { class: 'primary' }, 'Save');
      const go = async (b, what) => { const was = b.textContent; err.textContent = ''; b.disabled = true; b.textContent = 'Saving…'; try { await ctx.save(what()); ctx.close(); } catch (e) { err.textContent = e instanceof TypeError ? 'No connection. Check your internet, then try again.' : e.message; b.disabled = false; b.textContent = was; } };
      ok.addEventListener('click', () => go(ok, read));
      ctx.dialog(title, [...body, err], [more && h('button', { class: 'danger', onclick: e => go(e.currentTarget, more[1]) }, more[0]), h('button', { onclick: ctx.close }, 'Cancel'), ok].filter(Boolean));
    }
    const box = (label, hint, attrs) => { const i = h('input', { autocomplete: 'off', ...attrs }); return [i, h('label', {}, label, hint && h('span', {}, hint), i)]; };
    const number = (i, name) => { const t = i.value.trim().replace(/[₱,\s]/g, ''); if (!t) return null; if (!/^\d*\.?\d+$|^\d+\.$/.test(t)) throw new Error(`Check the ${name}. Use only numbers.`); return Number(t); };
    function askBudget() {
      const had = st.book.budget, [i, l] = box('Monthly budget in pesos', 'For grid power only, for example 3000.', { inputmode: 'decimal', value: had || '' });
      form('Grid budget', [l], () => { const v = number(i, 'budget'); if (!(v >= 1)) throw new Error('Enter an amount above 0.'); return { budget: v }; }, had && ['Remove budget', () => ({ budget: null })]);
    }
    function askBill(b) {
      const last = st.book.bills[st.book.bills.length - 1], v = b || { from: last ? last.to : '' };
      const [from, a] = box('Previous reading date', 'Both dates are on the bill, near “Billing period”.', { type: 'date', max: st.today, value: v.from }), [to, c] = box('Present reading date', null, { type: 'date', max: st.today, value: v.to });
      const [kwh, d] = box('kWh billed', null, { inputmode: 'decimal', value: v.kwh == null ? '' : v.kwh }), [pesos, e] = box('Total for this bill', 'Without any unpaid amount from before.', { inputmode: 'decimal', value: v.pesos == null ? '' : v.pesos });
      const [rate, f] = box('Rate per kWh', 'Leave empty to use total ÷ kWh. If the bill shows a rate per kWh, that is more exact.', { inputmode: 'decimal', value: v.rate == null ? '' : v.rate });
      form(b ? 'Change this bill' : 'Add a bill', [h('div', { class: 'pair' }, a, c), h('div', { class: 'pair' }, d, e), f], () => {
        const bill = { id: b && b.id, from: from.value, to: to.value, kwh: number(kwh, 'kWh'), pesos: number(pesos, 'amount'), rate: number(rate, 'rate') }, r = SC.checkBill(bill, st.book.bills, st.today);
        if (r.error) throw new Error(r.error);
        return { bill };
      }, b && ['Delete', () => ({ remove: b.id })]);
    }
    return { el, update };
  };
})(globalThis);
