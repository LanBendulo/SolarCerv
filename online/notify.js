/* Which notification is due for which device. Decisions only: nothing is fetched or sent here.
   Each device has {wants, low, sent}. `sent` holds the last event of each kind, so one event is told once. */
'use strict';
for (const f of [() => require('../js/core'), () => require('../js/flow'), () => require('../js/alerts'), () => require('../js/bills'), () => require('../js/sky')]) f();
const SC = globalThis.SC;
const KINDS = ['battery', 'old', 'solar', 'budget', 'month', 'sky'];
const QUIET_MIN = 45; // readings can be a little late, so the phone waits longer than the screen
const NOTHING = SC.Model({}), MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

const cash = v => '₱' + Math.round(v).toLocaleString('en-US');

/* o: {live, now, gone, since, model, rate, rateOf, budget, sky, capacity}. gone: why Sungrow no longer lets us in. From model
   on: only on the bigger runs, which know the past days (about 2 AM, 8 AM, 2 PM and 8 PM).
   Returns [{kind, id, title, body, url, hours, done}]. done: what to note as sent; the kind and id unless given. */
function due(device, o) {
  const { live, now } = o, sent = device.sent || {}, out = [], t = SC.manila(now), wants = k => device.wants.includes(k);
  const add = (kind, id, m) => { if (sent[kind] !== id) out.push({ kind, id, url: '/#home', ...m }); };
  if (wants('old')) {
    if (o.gone) add('access', t.day, { title: 'SolarCerv needs you to reconnect', body: 'Sungrow no longer lets it in, so there are no new figures. Open SolarCerv on the home computer and press Reconnect.', hours: 24 });
    const open = sent.old && sent.back !== sent.old; // told that readings stopped, not yet that they are back
    if (live && now - live.at >= QUIET_MIN * 6e4 && !open) {
      const r = SC.manila(live.at);
      add('old', String(live.at), { title: 'Solar readings have stopped', body: `The last one was at ${SC.clock(r.min)}${r.day === t.day ? '' : ' on ' + r.day}. Check that the Wi-Fi logger has power and the internet at home works.`, hours: 12 });
    } else if (live && open && SC.isFresh(live.at, now)) add('back', sent.old, { title: 'Solar readings are back', body: live.soc == null ? 'New figures are arriving again.' : `The battery is at ${Math.round(live.soc)}%.`, hours: 3 });
  }
  const awake = t.min >= 420 && t.min < 1290, all = { ...o, today: t.day, low: device.low }, budget = o.model && awake ? SC.budget(o.model, all) : null;
  const alerts = SC.alerts({ model: o.model || NOTHING, live, low: device.low, now, since: o.since, budget });
  for (const a of alerts) if ((['battery', 'budget'].includes(a.kind) || (a.kind === 'solar' && a.check.day === t.day)) && wants(a.kind)) add(a.kind, a.id, { title: a.title, body: a.text, hours: a.kind === 'battery' ? 2 : 6, ...(a.kind === 'budget' ? { url: '/#savings' } : {}) });
  if (o.model && awake && wants('month') && t.day.endsWith('-01')) {
    const key = SC.before('month', t.day.slice(0, 7)), f = SC.monthFacts(o.model, key, all);
    if (f && f.saved != null) add('month', key, { title: `${MONTHS[+key.slice(5) - 1]}: you saved ${cash(f.saved)}`, body: `${f.pv == null ? '' : `Solar made ${Math.round(f.pv).toLocaleString('en-US')} kWh. `}Grid power cost about ${cash(f.paid)} instead of ${cash(f.without)}.`, url: '/#savings', hours: 24 });
  }
  if (o.model && wants('sky') && t.min >= 1140 && t.min < 1320) {
    const x = SC.outlook({ ...all, model: o.model, now });
    if (x && x.tomorrow) { const w = SC.skyWords(x.tomorrow); add('sky', t.day, { title: `Tomorrow: about ${Math.round(x.tomorrow.kwh)} kWh of solar`, body: [w.sun && w.sun[0].toUpperCase() + w.sun.slice(1), w.fill, w.best && `Best time for big appliances: ${w.best}`].filter(Boolean).join('. ') + '.', hours: 12 }); }
  }
  return out;
}
module.exports = { KINDS, due };
