/* One month on one picture, to share with the family, and every figure in one Excel file. Both are made on this device. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const { h, fmt } = SC;
  const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'], label = k => `${MONTHS[+k.slice(5) - 1]} ${k.slice(0, 4)}`;
  const nice = d => `${+d.slice(8)} ${MONTHS[+d.slice(5, 7) - 1].slice(0, 3)}`;

  /* The lines on the picture, also read out by screen readers. */
  function lines(f, cash, sample) {
    const kwh = v => (v == null ? '—' : `${fmt(v)} kWh`), peso = v => (v == null ? '—' : cash(Math.round(v)).replace(/\.00$/, ''));
    return { title: label(f.key), sub: `${sample ? 'Sample data, not a real home. ' : ''}${f.days} ${f.days === 1 ? 'day' : 'days'} of figures${f.from ? `, from ${nice(f.from)}` : ''}${f.ongoing ? ', so far' : ''}`, saved: peso(f.saved),
      rows: [['Solar made', kwh(f.pv)], ['Home used', kwh(f.load)], ['Bought from the grid', kwh(f.buy)], ['Own power', f.own == null ? '—' : `${Math.round(f.own)}%`], ['Best solar day', f.best ? `${nice(f.best.day)}, ${fmt(f.best.kwh)} kWh` : '—'], ['Grid power cost', peso(f.paid)], ['Without solar', peso(f.without)]] };
  }
  function paint(canvas, t) {
    const W = canvas.width = 1080, H = canvas.height = 1350, c = canvas.getContext('2d'), font = (size, weight = 400) => { c.font = `${weight} ${size}px system-ui, -apple-system, "Segoe UI", Roboto, sans-serif`; };
    const sky = c.createLinearGradient(0, 0, 0, 640); sky.addColorStop(0, '#ffe7b0'); sky.addColorStop(1, '#ffffff');
    c.fillStyle = '#fff'; c.fillRect(0, 0, W, H); c.fillStyle = sky; c.fillRect(0, 0, W, 640);
    c.fillStyle = c.strokeStyle = '#f2a600'; c.lineWidth = 14; c.lineCap = 'round'; c.beginPath(); c.arc(940, 150, 50, 0, 7); c.fill();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; c.beginPath(); c.moveTo(940 + Math.cos(a) * 76, 150 + Math.sin(a) * 76); c.lineTo(940 + Math.cos(a) * 98, 150 + Math.sin(a) * 98); c.stroke(); }
    c.textAlign = 'left'; c.fillStyle = '#16202c'; font(66, 650); c.fillText(t.title, 80, 160); c.fillStyle = '#566273'; font(34); for (let s = 34; c.measureText(t.sub).width > 730 && s > 20;) font(--s); c.fillText(t.sub, 80, 216); font(34);
    c.fillText('Saved with solar', 80, 350); c.fillStyle = '#16202c'; let size = 150; do font(size, 700); while (c.measureText(t.saved).width > 920 && (size -= 6)); c.fillText(t.saved, 74, 490);
    t.rows.forEach(([name, v], i) => { const y = 640 + i * 92; c.fillStyle = '#e4e9ef'; if (i) c.fillRect(80, y - 60, 920, 2); c.textAlign = 'left'; c.fillStyle = '#566273'; font(36); c.fillText(name, 80, y); c.textAlign = 'right'; c.fillStyle = '#16202c'; font(40, 600); c.fillText(v, 1000, y); });
    c.textAlign = 'left'; c.fillStyle = '#566273'; font(28); c.fillText('SolarCerv. Pesos are grid power at the rate, without fixed charges.', 80, 1296);
  }

  /* ctx: {sample, dialog, close, months() -> [key], facts(key), cash} */
  SC.shareMonth = function (ctx, first) {
    const canvas = h('canvas', { class: 'month-card', role: 'img' }), err = h('p', { class: 'form-err', role: 'alert' }), pick = h('select', { 'aria-label': 'Choose month' }, ctx.months().map(k => h('option', { value: k, selected: k === first }, label(k))));
    const draw = () => { const f = ctx.facts(pick.value), t = lines(f, ctx.cash, ctx.sample); paint(canvas, t); canvas.setAttribute('aria-label', `${t.title}, ${t.sub}. Saved ${t.saved}. ${t.rows.map(r => r.join(' ')).join('. ')}.`); };
    pick.addEventListener('change', draw);
    const file = () => new Promise(r => canvas.toBlob(b => r(new File([b], `solar-${pick.value}.png`, { type: 'image/png' })), 'image/png'));
    const can = (() => { try { return !!navigator.canShare && navigator.canShare({ files: [new File(['x'], 'x.png', { type: 'image/png' })] }); } catch (e) { return false; } })();
    const share = h('button', { class: 'primary', onclick: async () => { try { await navigator.share({ files: [await file()] }); } catch (e) { if (e.name !== 'AbortError') err.textContent = 'It could not be shared. Save the picture instead.'; } } }, 'Share');
    draw();
    ctx.dialog('Monthly summary', [pick, canvas, err], [h('button', { onclick: ctx.close }, 'Close'), h('button', { class: can ? null : 'primary', onclick: async () => SC.saveFile(await file()) }, 'Save picture'), can && share].filter(Boolean));
  };
  SC.saveFile = file => { const a = h('a', { href: URL.createObjectURL(file), download: file.name }); a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };

  /* Every figure as sheets of rows. o: {since, today, rate, rateOf, credit, low, book}. Numbers stay numbers, so Excel can add them up. */
  SC.sheets = function (model, o) {
    const r2 = v => (v == null ? null : Math.round(v * 1000) / 1000), hm = m => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, F = SC.FIELDS;
    const NAMES = { pv: 'Solar', load: 'Home use', buy: 'Bought from grid', feed: 'Sent to grid', chg: 'Into battery', dis: 'Out of battery' };
    const days = [['Date', 'Whole day', ...F.map(f => `${NAMES[f]} (kWh)`), 'Rate per kWh', 'Grid cost', 'Saved', 'Own power (%)', 'Lowest battery (%)', `Battery at ${o.low}%`, 'Night use 6 PM to 6 AM (kWh)', 'Night average (W)']];
    for (const d of model.keys('day')) {
      const r = model.get('day', d) || {}, rate = SC.rateOn(o, d), m = SC.money(r, rate, o.credit), sp = SC.split(r), l = SC.dayLow(model, d, o.low), n = model.night(d), full = n && n.complete;
      days.push([d, d < o.today && model.settled(d) ? 'Yes' : 'No', ...F.map(f => r2(r[f])), rate, m && r2(m.spent), m && d >= (o.since || '') ? r2(m.saved) : null, sp && r2(sp.selfPct), l && l.least, l && l.hits.length ? hm(l.hits[0].min) : null, full ? r2(n.load) : null, full ? Math.round(n.avg * 1000) : null]);
    }
    const months = [['Month', 'Days', 'Home use (kWh)', 'Bought (kWh)', 'Cost with solar', 'Cost without solar']], b = SC.bills(model, o);
    if (b) for (const m of b.months) months.push([m.key, m.days, r2(m.load), r2(m.buy), r2(m.paid), r2(m.without)]);
    const readings = [['Date', 'Time', ...F.map(f => `${NAMES[f]} (kW)`), 'Battery (%)']];
    for (const d of model.keys('day')) { const c = model.curve(d); if (c) c.min.forEach((m, i) => readings.push([d, hm(m), ...F.map(f => (c.kw[f] ? r2(c.kw[f][i]) : null)), c.soc ? c.soc[i] : null])); }
    const out = { Days: days, Months: months };
    if (o.book && o.book.bills.length) out['Real bills'] = [['From', 'To', 'kWh', 'Total', 'Rate per kWh'], ...o.book.bills.map(x => [x.from, x.to, x.kwh, x.pesos, x.rate])];
    out.Readings = readings;
    return out;
  };
  SC.saveAll = function (model, o) {
    const X = root.XLSX, wb = X.utils.book_new(), all = SC.sheets(model, o);
    for (const n of Object.keys(all)) { const ws = X.utils.aoa_to_sheet(all[n]); ws['!cols'] = all[n][0].map(x => ({ wch: Math.max(10, String(x).length + 1) })); X.utils.book_append_sheet(wb, ws, n); }
    SC.saveFile(new File([X.write(wb, { type: 'array', bookType: 'xlsx', compression: true })], `solarcerv-${o.today}.xlsx`, { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
  };
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
