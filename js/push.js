/* Phone notifications for this device: the card in Settings. What to send, and when, is decided online (online/notify.js). */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h } = SC;
  const KINDS = [['battery', 'Battery at your limit', low => `When it comes down to ${low}%`], ['old', 'Readings stop', () => 'After 45 minutes without a new one, and again when they are back'], ['solar', 'Solar is unusually low', () => 'Checked once a day, around 2:30 PM'],
    ['budget', 'Grid budget', () => 'When you may go over the budget set in Savings, and when you do'], ['month', 'Monthly summary', () => 'What you saved, on the 1st of each month'], ['sky', 'Solar forecast for tomorrow', () => 'Every evening, around 8:30 PM']], USUAL = KINDS.map(k => k[0]).filter(k => k !== 'sky');
  const WEEK = 7 * 864e5, bytes = s => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0));

  /* ctx: {call(url, body), key(), low(), online(), here, installed(), install(), read(), write(v)}. read/write: what this device chose. */
  SC.Push = function (ctx) {
    const able = 'serviceWorker' in navigator && 'PushManager' in root && 'Notification' in root;
    const said = h('p', { class: 'muted' }), err = h('p', { class: 'form-err', role: 'alert' }), main = h('button', {}), test = h('button', { onclick: tryIt }, 'Send a test');
    let on = false, busy = false;
    const chosen = () => { const w = ctx.read(); return w && Array.isArray(w.wants) ? w.wants : USUAL; };
    const rows = KINDS.map(([id, name, hint]) => {
      const box = h('input', { type: 'checkbox', role: 'switch', class: 'switch', id: 'push-' + id }), sub = h('p', { class: 'muted' });
      box.addEventListener('change', () => { ctx.write({ ...ctx.read(), wants: KINDS.map(k => k[0]).filter(k => (k === id ? box.checked : chosen().includes(k))) }); save(); });
      return { id, box, sub, hint, el: h('div', { class: 'field' }, h('div', {}, h('label', { for: 'push-' + id }, name), sub), box) };
    });
    const list = h('div', {}, rows.map(r => r.el), h('div', { class: 'field' }, h('div', {}, h('b', {}, 'Check that it works'), h('p', { class: 'muted' }, 'One should arrive within a few seconds.')), test));
    const el = h('section', { class: 'card group push' }, h('h2', {}, 'Phone notifications'), h('div', { class: 'field' }, h('div', {}, h('b', {}, 'On this device'), said, err), main), list);

    function draw() {
      const apple = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.userAgent) && navigator.maxTouchPoints > 1), blocked = able && Notification.permission === 'denied';
      const need = !ctx.online() ? (ctx.here ? 'Turn these on from the phone itself, in the online version of SolarCerv.' : 'Sign in first, then turn them on here.')
        : !able ? (apple && !ctx.installed() ? 'On an iPhone or iPad, first add SolarCerv to the home screen, then open it from there.' : 'This browser does not support notifications. Try Chrome, Edge, Firefox or Safari.')
          : blocked ? 'Notifications are blocked for this site. Allow them in your browser or phone settings, then open this page again.' : null;
      said.textContent = need || (on ? 'On. They arrive even when SolarCerv is closed.' : 'Off. You will be asked to allow them.');
      const install = ctx.online() && !able && apple && !ctx.installed();
      main.hidden = !!need && !install; main.onclick = install ? ctx.install : () => (on ? off() : turnOn());
      main.textContent = install ? 'Show me how' : busy ? 'One moment…' : on ? 'Turn off' : 'Turn on'; main.className = on || install ? '' : 'primary'; main.disabled = test.disabled = busy;
      list.hidden = !on || !!need;
      for (const r of rows) { r.box.checked = chosen().includes(r.id); r.sub.textContent = r.hint(ctx.low()); }
    }
    const sub = async () => (await navigator.serviceWorker.ready).pushManager.getSubscription();
    const why = e => (e instanceof TypeError ? 'No connection. Check your internet, then try again.' : e.message);
    async function doing(f) { if (busy) return; busy = true; err.textContent = ''; draw(); try { await f(); } catch (e) { err.textContent = why(e); } busy = false; draw(); }

    const turnOn = () => doing(async () => {
      if (await Notification.requestPermission() !== 'granted') throw new Error('You did not allow notifications, so they stay off.');
      const reg = await navigator.serviceWorker.ready, key = ctx.key(), old = await reg.pushManager.getSubscription();
      if (old && !sameKey(old, key)) await old.unsubscribe();
      let s;
      try { s = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(key) }); } catch (e) { throw new Error('This browser could not set up notifications. If it is a private window or has them switched off, use a normal window.'); }
      try { await post(s); } catch (e) { await s.unsubscribe().catch(() => {}); throw e; }
      on = true;
    });
    const off = () => doing(stop);
    async function stop() {
      const s = able && await sub();
      if (s) { await s.unsubscribe(); await ctx.call('/api/push', { off: s.endpoint }).catch(() => {}); } // a device that stopped listening is also dropped by itself
      on = false; ctx.write({ ...ctx.read(), told: null });
    }
    function tryIt() { return doing(async () => { await ctx.call('/api/push', { test: true, device: (await sub()).toJSON() }); }); }
    const sameKey = (s, key) => { const k = s.options && s.options.applicationServerKey; return !k || String(new Uint8Array(k)) === String(bytes(key)); };
    const facts = () => ({ wants: chosen(), low: ctx.low() });
    async function post(s) { const f = facts(); await ctx.call('/api/push', { device: s.toJSON(), ...f }); ctx.write({ ...ctx.read(), told: { is: JSON.stringify([s.endpoint, f, ctx.key()]), at: Date.now() } }); }
    const save = () => doing(async () => { const s = await sub(); if (s) await post(s); });
    /* On opening the app and after a change in Settings: tells the site again only when something is new, or once a week. */
    async function sync() {
      if (!able || !ctx.online() || !ctx.key() || busy) return draw();
      try {
        const s = await sub();
        on = !!s && Notification.permission === 'granted' && sameKey(s, ctx.key());
        const t = (ctx.read() || {}).told;
        if (on && (!t || t.is !== JSON.stringify([s.endpoint, facts(), ctx.key()]) || Date.now() - t.at > WEEK)) await post(s);
      } catch (e) { /* next time */ }
      draw();
    }
    return { el, draw, sync, stop, forget: () => ctx.write({ ...ctx.read(), told: null }) };
  };
})(globalThis);
