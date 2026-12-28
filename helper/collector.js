/* Collects the figures from iSolarCloud: the latest reading, the missing hours of today, daily totals and past days.
   The helper on the home computer and the online version both use it. They only differ in where the figures are kept. */
'use strict';
const { fillLoad } = require('./isolarcloud');
const { manila } = require('../js/flow');

const LIVE_MS = 5 * 60000, RETRY_MS = 60 * 60000; // Sungrow refreshes about every 5 minutes
const DETAIL_DAYS = 90, DAY = 864e5;
const FLOWS = ['pv', 'load', 'buy', 'feed', 'chg', 'dis'];
const dayOf = ms => manila(ms).day; // the house is in Manila time, whatever this computer is set to
const shift = (day, n) => new Date(Date.parse(day + 'T00:00:00Z') + n * DAY).toISOString().slice(0, 10);
const noSync = () => ({ done: {}, official: '', history: false }); // which days are finished

/* kept: {days: day -> kWh totals, curves: day -> minute -> {kw, soc}, sync}. save(what, final): "final" is true for figures of finished days. */
function Collector({ now, save, progress }) {
  const c = { days: {}, curves: {}, sync: noSync(), live: null, liveAt: 0, n: 1 };
  const again = {}, touched = {}, boot = Math.random().toString(36).slice(2, 8); // again: when to ask for a day again
  let dailyAt = 0;
  const touch = day => { c.n++; if (day) touched[day] = c.n; };
  const version = () => `${boot}-${c.n}`;

  function load(kept) {
    for (const k of ['days', 'curves', 'sync']) if (kept && kept[k]) c[k] = kept[k];
    c.sync = { ...noSync(), ...c.sync };
    Object.values(c.days).forEach(fillLoad);
    for (const d of new Set([...Object.keys(c.days), ...Object.keys(c.curves)])) touch(d);
  }
  const reset = () => { c.days = {}; c.curves = {}; c.sync = noSync(); c.live = null; dailyAt = 0; for (const o of [again, touched]) for (const k of Object.keys(o)) delete o[k]; c.n += 1e6; };

  function setLive(r) {
    c.live = r;
    (c.curves[r.day] = c.curves[r.day] || {})[r.min] = { kw: r.kw, soc: r.soc };
    if (Object.keys(r.total).length) c.days[r.day] = r.total;
    touch(r.day);
  }
  async function pullLive(client, plant) {
    c.liveAt = now();
    const r = await client.live(plant);
    if (!r) return;
    setLive(r); save(['curves', 'days'], false);
  }

  /* Hours of today when nobody was collecting. Only the missing 3-hour stretches are asked for, once an hour at most. */
  async function pullToday(client, plant) {
    if (!c.live) return;
    const { day, min } = c.live, have = Object.keys(c.curves[day]).map(Number).filter(m => m <= min).sort((a, b) => a - b), hours = new Set();
    have.forEach((m, i) => {
      const from = i ? have[i - 1] : -5;
      if (m - from > 15) for (let t = from + 5; t < m; t += 5) hours.add(Math.floor(t / 180) * 3);
    });
    const ask = [...hours].filter(h => now() >= (again[`${day} ${h}`] || 0));
    if (!ask.length) return;
    for (const h of ask) again[`${day} ${h}`] = now() + RETRY_MS;
    progress('Fetching the missing hours of today');
    const got = await client.minutes(plant, day, ask);
    for (const m of Object.keys(got)) if (Number(m) <= min && Object.keys(got[m].kw).length) c.curves[day][m] = got[m];
    touch(day); save(['curves'], false);
  }

  async function pullDays(client, plant, today) {
    const { sync, days } = c, yesterday = shift(today, -1);
    if (sync.history && sync.official >= yesterday) return;
    if (now() - dailyAt < RETRY_MS) return;
    dailyAt = now();
    let to = yesterday;
    for (let i = 0; i < 40; i++) { // back in 100-day steps until a stretch is empty
      const got = await client.days(plant, shift(to, -99), to);
      const keys = Object.keys(got).filter(k => k < today && Object.values(got[k]).some(v => v > 0)).sort();
      for (const k of keys) { days[k] = { ...days[k], ...got[k] }; touch(k); }
      if (keys.length && keys[keys.length - 1] > sync.official) sync.official = keys[keys.length - 1];
      if (!keys.length || sync.history) break;
      to = shift(to, -100);
    }
    sync.history = true;
    touch(); save(['days', 'sync'], true);
  }

  /* until: stop before this time and carry on next time. Online, one run may only take a few minutes. */
  async function pullDetail(client, plant, today, until = Infinity) {
    const { sync, curves } = c, oldest = shift(today, -DETAIL_DAYS), yesterday = shift(today, -1);
    const todo = [...new Set([yesterday, ...Object.keys(c.days)])].filter(d => d < today && d >= oldest && !sync.done[d] && now() >= (again[d] || 0)).sort().reverse();
    for (let i = 0; i < todo.length && now() < until; i++) {
      const d = todo[i];
      progress(todo.length > 1 ? `Fetching past days: ${i + 1} of ${todo.length}` : null);
      if (now() - c.liveAt >= LIVE_MS) await pullLive(client, plant);
      const got = await client.minutes(plant, d), mins = Object.keys(got).map(Number);
      if (mins.length) curves[d] = { ...curves[d], ...got };
      // Late data can still arrive for a few days; after that take what there is.
      if ((mins.length && Math.max(...mins) >= 1410) || d < shift(today, -3)) sync.done[d] = true; else again[d] = now() + RETRY_MS;
      touch(d); save(['curves', 'sync'], true);
    }
  }

  /* What the page needs. With `after`, a version this same run gave out earlier, only the days that changed since. */
  function data(after) {
    const [b, n] = String(after || '').split('-'), part = b === boot && Number(n) <= c.n, since = part ? Number(n) : -1, day = {}, curves = {};
    const fresh = d => !part || touched[d] > since;
    for (const d of Object.keys(c.days)) if (fresh(d)) day[d] = c.days[d];
    for (const d of Object.keys(c.curves)) {
      if (!fresh(d)) continue;
      const rows = c.curves[d], min = Object.keys(rows).map(Number).sort((x, y) => x - y), out = { min, kw: {}, soc: min.map(m => rows[m].soc) };
      for (const f of FLOWS) {
        const v = min.map(m => { const x = rows[m].kw[f]; return x == null ? null : x; });
        if (v.some(x => x != null)) out.kw[f] = v;
      }
      if (out.soc.every(x => x == null)) out.soc = null;
      curves[d] = out;
    }
    return { version: version(), ...(part ? { partial: true } : {}), day, curves };
  }
  return Object.assign(c, { load, reset, setLive, touch, version, pullLive, pullToday, pullDays, pullDetail, data });
}
module.exports = { Collector, LIVE_MS, dayOf, shift };
