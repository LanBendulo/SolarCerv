/* Where live figures come from. The page only ever sees this shape, so another source (for example direct
   inverter readings) can be added in the helper or here without touching the screens:
     status: null | {connected, state, error, progress, plant, live, lost, ...}
       live: null | {at, day, min, soc, kw: {pv, load, buy, feed, chg, dis}, total: {same, kWh today}, lines}
       lines: the power on each line if the source measures it, otherwise null and the page works it out
     locked:  null | {ready}: online, nobody has signed in yet (ready is false when no family password is set)
     offline: true while the helper (or, online, the internet) cannot be reached
     data:   null | {version, day: {day: kWh}, curves: {day: {min, kw, soc, total}}} */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  SC.Source = function () {
    const src = { available: /^https?:$/.test(location.protocol), status: null, data: null, offline: false, locked: null, call, refresh };
    async function call(url, body) {
      const r = await fetch(url, body && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      const j = await r.json();
      if (!r.ok) throw Object.assign(new Error(j.error), { locked: j.locked ? { ready: j.ready } : null });
      return url === '/api/status' || body ? tidy(j) : j;
    }
    function tidy(st) {
      if (st.live) st.live = Object.assign({ lines: null }, st.live, { at: SC.readingTime(st.live.day, st.live.min) });
      return st;
    }
    /* Asks the helper on this computer, not Sungrow. True when there are new figures. */
    async function refresh() {
      if (!src.available) return false;
      try {
        src.status = await call('/api/status');
        src.offline = false; src.locked = null;
        if (!src.data || src.data.version !== src.status.version) {
          const c = await call('/api/data' + (src.data ? '?after=' + src.data.version : ''));
          for (const k of Object.keys(c.curves)) { const x = c.curves[k]; x.total = {}; for (const f of Object.keys(x.kw)) x.total[f] = SC.integrate(x.min, x.kw[f]); }
          if (c.partial) for (const k of ['day', 'curves']) c[k] = Object.assign({}, src.data[k], c[k]); // only what changed was sent
          src.data = c;
          return true;
        }
      } catch (e) {
        if (e.locked) { const news = !src.locked || src.data; Object.assign(src, { locked: e.locked, offline: false, status: null, data: null }); return !!news; } // signed out: the figures go too
        const was = src.offline;
        src.offline = e instanceof TypeError || !!(src.status && src.status.lost); // no answer at all, not a page without live data
        if (src.status && !src.status.lost) { src.status.lost = src.offline = true; return true; }
        if (was !== src.offline) return true;
      }
      return false;
    }
    return src;
  };
})(globalThis);
