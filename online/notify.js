/* Which notification is due for which device. Decisions only: nothing is fetched or sent here.
   Each device has {wants, low, sent}. `sent` holds the last event of each kind, so one event is told once. */
'use strict';
for (const f of [() => require('../js/core'), () => require('../js/flow'), () => require('../js/alerts')]) f();
const SC = globalThis.SC;
const KINDS = ['battery', 'old', 'solar'];
const QUIET_MIN = 45; // readings can be a little late, so the phone waits longer than the screen
const NOTHING = SC.Model({});

/* o: {live, now, gone, model, since}. gone: why Sungrow no longer lets us in. model: past days, only on the bigger runs.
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
  const alerts = SC.alerts({ model: o.model || NOTHING, live, low: device.low, now, since: o.since });
  for (const a of alerts) if ((a.kind === 'battery' || (a.kind === 'solar' && a.check.day === t.day)) && wants(a.kind)) add(a.kind, a.id, { title: a.title, body: a.text, hours: a.kind === 'battery' ? 2 : 6 });
  return out;
}
module.exports = { KINDS, due };
