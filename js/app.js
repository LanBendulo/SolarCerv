(function () {
  'use strict';
  const { h, fmt, bars, lines, splitBar, hideTip, split, money, Model, LEVELS } = SC;
  const $ = id => document.getElementById(id);
  const main = $('main'), dlg = $('dlg');
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const LONG = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const NAMES = { pv: 'Solar', load: 'Home use', buy: 'Bought', feed: 'Sent to grid', chg: 'Battery in', dis: 'Battery out' };
  const blank = () => ({ year: {}, month: {}, day: {}, curves: {} });

  /* ---------- storage: everything stays in this browser ---------- */
  let db = null;
  const openDb = () => new Promise((res, rej) => {
    const r = indexedDB.open('solarcerv', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('rows'); // key: "level|period"
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  });
  const tx = (mode, fn) => new Promise((res, rej) => {
    const t = db.transaction('rows', mode);
    fn(t.objectStore('rows'));
    t.oncomplete = () => res();
    t.onerror = t.onabort = () => rej(t.error);
  });
  async function loadAll() {
    const out = blank();
    await tx('readonly', st => {
      st.openCursor().onsuccess = e => {
        const c = e.target.result;
        if (!c) return;
        const [l, k] = c.key.split('|');
        out[l][k] = c.value;
        c.continue();
      };
    });
    return out;
  }
  const saveRows = p => tx('readwrite', st => { for (const l of LEVELS.concat('curves')) for (const k of Object.keys(p[l])) st.put(p[l][k], l + '|' + k); });

  /* What this house paid and when its system went in are not in the page. They come from the helper, or online after
     signing in, and count until somebody changes them in Settings. */
  const BASE = { currency: '₱', rate: 13.48, low: 20, capacity: null, cost: null, bill: null, net: null, credit: null, theme: 'auto', site: '' };
  let own = read(), house = {};
  const prefs = Object.assign({}, BASE, own), usual = k => (house[k] != null ? house[k] : BASE[k]);
  function setHouse(v) {
    if (!v || JSON.stringify(v) === JSON.stringify(house)) return false;
    house = v;
    for (const k of ['cost', 'bill', 'capacity', 'rate']) if (!(k in own)) prefs[k] = usual(k);
    setPage = null; // its boxes were filled with the old values
    return true;
  }
  const firstDay = () => (demo ? '' : house.since || ''); // first full day with solar
  if (prefs.net == null) prefs.net = prefs.credit > 0; // a credit saved earlier means it was on
  const credit = () => (prefs.net ? prefs.credit : null);
  /* Real bills and the grid budget, shared by the family. Null without the helper or the online version. */
  const book = () => (!demo && helper && helper.book) || null;
  const prices = () => ({ rate: prefs.rate, rateOf: SC.rateOf(prefs.rate, book() ? book().bills : []), credit: credit() });
  function read() { try { return JSON.parse(localStorage.getItem('solarcerv') || '{}'); } catch (e) { return {}; } }
  function savePrefs() { // only what differs from the usual values
    const out = {};
    for (const k of Object.keys(prefs)) if ((k in own && own[k] === prefs[k]) || prefs[k] !== usual(k)) out[k] = prefs[k];
    own = out;
    try { localStorage.setItem('solarcerv', JSON.stringify(out)); } catch (e) { /* private window */ } }

  /* ---------- state ---------- */
  let data = blank(), demo = null, model = Model(data);
  let helper = null, cloud = null; // helper: its status, when the app is opened through it. cloud: figures from iSolarCloud
  let view = { level: 'year', key: null };

  function name(level, key) {
    const [y, m, d] = key.split('-');
    if (level === 'year') return y;
    if (level === 'month') return `${LONG[m - 1]} ${y}`;
    const wd = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
    return `${wd}, ${+d} ${MON[m - 1]} ${y}`;
  }
  const cash = v => prefs.currency + v.toLocaleString('en-US', { maximumFractionDigits: 2, minimumFractionDigits: 2 });

  /* Imported files plus live figures. Live wins where both know the same field. */
  function rebuild() {
    if (!cloud) { model = Model(data); return; }
    const day = Object.assign({}, data.day);
    for (const k of Object.keys(cloud.day)) day[k] = Object.assign({}, day[k], cloud.day[k]);
    model = Model({ year: data.year, month: data.month, day, curves: Object.assign({}, data.curves, cloud.curves), official: cloud.day });
  }

  /* ---------- helper program (live data) ---------- */
  const source = SC.Source(), served = source.available, api = source.call;
  async function refresh() {
    const fresh = await source.refresh();
    helper = source.status; cloud = source.data;
    return setHouse(helper && helper.home) || fresh;
  }
  async function poll() {
    const was = JSON.stringify(helper);
    const fresh = await refresh();
    if (demo || dlg.open || (!fresh && was === JSON.stringify(helper))) return tick();
    const first = model.empty;
    rebuild();
    if (first && !model.empty) start();
    render();
  }

  /* Open on today when live, otherwise the latest period that has something to plot. */
  function start() {
    if (helper && helper.live && model.keys('day').includes(helper.live.day)) { view = { level: 'day', key: helper.live.day }; return; }
    const last = l => model.keys(l).slice(-1)[0];
    if (model.keys('day').length > 1) view = { level: 'month', key: last('month') };
    else if (model.keys('day').length) view = { level: 'day', key: last('day') };
    else view = { level: 'year', key: last('year') };
  }

  /* ---------- import ---------- */
  async function importFiles(files) {
    const good = [], bad = [];
    for (const f of files) {
      try {
        const bytes = await f.arrayBuffer();
        let p;
        try { p = SC.readFile(f.name, bytes); } catch (e) {
          if (!e.needsDate) throw e;
          const date = await askDate(f.name);
          if (!date) throw new Error('Skipped, because no date was given.');
          p = SC.readFile(f.name, bytes, { baseDate: date });
        }
        good.push({ f, p });
      } catch (e) { bad.push(`${f.name}: ${e.message}`); }
    }
    let unsaved = false;
    for (const { p } of good) {
      for (const l of LEVELS.concat('curves')) Object.assign(data[l], p[l]);
      if (p.site) prefs.site = p.site;
      try { if (!db) throw 0; await saveRows(p); } catch (e) { unsaved = true; }
    }
    if (good.length) { savePrefs(); demo = null; rebuild(); start(); }
    render();
    const notes = [];
    if (good.length) {
      const count = l => new Set(good.flatMap(g => Object.keys(g.p[l]))).size;
      const what = [['year', 'yearly total'], ['month', 'monthly total'], ['day', 'daily total'], ['curves', 'day of detailed readings']]
        .map(([l, t]) => [count(l), t]).filter(x => x[0]).map(([n, t]) => `${n} ${n > 1 ? (t.startsWith('day of') ? t.replace('day', 'days') : t + 's') : t}`);
      const skipped = good.reduce((a, g) => a + g.p.skipped, 0);
      notes.push(note('Imported', what.join(', ') + (skipped ? `. ${skipped} rows without a usable date or figures were skipped.` : '.')));
    }
    if (unsaved) notes.push(note('Not saved', 'This browser blocked storage, so the data will be gone when you close the page.', true));
    for (const b of bad) notes.push(note('Could not import', b, true));
    $('msg').replaceChildren(...notes);
  }
  function note(title, text, err) {
    const n = h('div', { class: 'note' + (err ? ' err' : '') }, h('div', {}, h('b', {}, title), ' ', text), h('button', { class: 'link', onclick: () => n.remove() }, 'Dismiss'));
    return n;
  }

  /* ---------- dialogs ---------- */
  function openDialog(title, body, buttons) {
    dlg.replaceChildren(h('h2', {}, title), ...body, h('div', { class: 'actions' }, buttons));
    dlg.returnValue = '';
    dlg.showModal();
  }
  function askDate(file) {
    return new Promise(res => {
      const input = h('input', { type: 'date' });
      let val = null;
      dlg.addEventListener('close', () => res(val), { once: true });
      openDialog('Which day is this?', [h('label', {}, 'Date of these readings', h('span', {}, `${file} has times but no date.`), input)], [
        h('button', { onclick: () => dlg.close() }, 'Skip file'),
        h('button', { class: 'primary', onclick: () => { if (input.value) { val = input.value; dlg.close(); } else input.focus(); } }, 'Use this date')]);
    });
  }
  const settings = () => { location.hash = '#settings'; };
  function dataDialog() {
    const span = o => { const k = Object.keys(o).sort(); return k.length ? [k.length, k[0] === k[k.length - 1] ? k[0] : `${k[0]} to ${k[k.length - 1]}`] : [0, '—']; };
    openDialog('Imported data', [
      h('p', { class: 'muted' }, 'Kept only in this browser on this device. Importing a period again replaces it.'),
      h('table', {}, h('tbody', {}, [['Yearly totals', 'year'], ['Monthly totals', 'month'], ['Daily totals', 'day'], ['Detailed days', 'curves']].map(([t, l]) => {
        const [n, r] = span(data[l]);
        return h('tr', {}, h('td', {}, t), h('td', {}, n), h('td', {}, r));
      })))], [
      h('button', { class: 'danger', onclick: async () => {
        if (!confirm('Delete all imported data from this browser? Your report files are not touched.')) return;
        if (db) await tx('readwrite', st => st.clear());
        data = blank(); rebuild(); prefs.site = ''; savePrefs(); $('msg').replaceChildren(); dlg.close(); render();
      } }, 'Delete all'),
      h('button', { class: 'primary', onclick: () => dlg.close() }, 'Close')]);
  }
  function applyTheme() {
    if (prefs.theme === 'auto') delete document.documentElement.dataset.theme;
    else document.documentElement.dataset.theme = prefs.theme;
    document.querySelector('meta[name=theme-color]').content = getComputedStyle(document.documentElement).getPropertyValue('--page').trim(); // the bar around an installed app
  }

  /* ---------- dashboard ---------- */
  let draws = [];
  const pickFile = () => $('file').click();

  /* ---------- tabs ---------- */
  const TABS = ['home', 'day', 'history', 'savings', 'records', 'settings'];
  const explain = (title, text) => openDialog(title, text.map(t => h('p', { class: 'intro' }, t)), [h('button', { class: 'primary', onclick: () => dlg.close() }, 'Close')]);
  const screen = SC.Home({ explain });
  let shown = null, setPage = null;
  const tab = () => { const t = location.hash.slice(1).replace(/^night$/, 'day'); return TABS.includes(t) ? t : (helper && helper.connected) || demo || model.empty ? 'home' : 'history'; };

  /* Sol, the chat. The buttons are answered on this device; typed questions go to the AI online. */
  const sol = SC.Sol({ ask: b => api('/api/ask', b), figures: () => ({ model, live: (helper && helper.live) || null, lost: !!(helper && helper.lost), now: Date.now(), since: firstDay(), ...prices(), budget: book() && book().budget, sky: helper && helper.sky, low: prefs.low, capacity: prefs.capacity, cost: prefs.cost, bill: prefs.bill, currency: prefs.currency }) });
  document.body.append(sol.button, sol.panel);

  function render() {
    sol.show(!demo && !source.locked && !model.empty && !!helper);
    try { show(); } catch (e) {
      console.error(e);
      main.replaceChildren(stateCard('warn', 'This screen could not be shown', 'Your figures are safe. Reload the page, or try another screen.', h('button', { class: 'primary', onclick: () => location.reload() }, 'Reload')));
    }
  }
  function show() {
    hideTip(); draws = [];
    const t = tab();
    if (t !== shown) { scrollTo(0, 0); shown = t; }
    document.querySelectorAll('.tabs a').forEach(a => (a.hash === '#' + t ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
    $('site').textContent = demo ? 'Sample data' : (helper && helper.plant) || prefs.site || '';
    if (t === 'home') return renderHome();
    if (t === 'savings') return renderSavings();
    if (t === 'day') return renderDay();
    if (t === 'records') return renderRecords();
    if (t === 'settings') return renderSettings();
    renderHistory();
  }
  const demoNote = () => demo && h('div', { class: 'note' }, h('div', {}, h('b', {}, 'Sample data.'), ' These figures are invented, not from your house.'), h('button', { class: 'link', onclick: leaveDemo }, 'Close sample'));

  function renderHome() {
    const live = demo ? demo.live : (helper && helper.live) || null, on = helper && helper.connected;
    if (!demo && !live && (model.empty || source.locked)) return renderEmpty();
    if (!screen.el.isConnected) main.replaceChildren(h('div', { id: 'demo-note' }), screen.el);
    $('demo-note').replaceChildren(...[demoNote()].filter(Boolean));
    screen.slot.replaceChildren(notes); drawNotes();
    const todayRate = SC.rateOn(prices(), span().today);
    screen.update({ live, model, prefs, cash, now: Date.now(), demo: !!demo, lost: !!(helper && helper.lost), trouble: !demo && !!trouble(), waiting: !!on && !helper.error, progress: !demo && helper ? helper.progress : null,
      since: firstDay(), sky: helper && helper.sky, rate: todayRate, money: t => money(t, todayRate, credit()), none: on ? 'No reading has arrived yet.' : source.locked ? 'Sign in to see live figures.' : served ? 'Connect iSolarCloud in Settings to see live figures.' : 'Live figures only show on the computer running SolarCerv. Imported reports are in History.' });
  }

  const ICONS = {
    plug: 'M9 3v5M15 3v5M6.5 8h11v3.5a5.5 5.5 0 0 1-11 0zM12 17v4', key: 'M14.5 9.5a4 4 0 1 1-1.2-2.8M12 11l8 8M17 16l2-2', warn: 'M12 4 2.8 20h18.4zM12 10v4.5M12 17.2v.1',
    old: 'M12 3.5a8.5 8.5 0 1 0 0 17 8.5 8.5 0 0 0 0-17M12 7.5V12l3 2', battery: 'M3 8h15v8H3zM21 11v2M6 11v2', solar: 'M12 8a4 4 0 1 0 0 8 4 4 0 0 0 0-8M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M5 19l2-2M17 7l2-2',
    budget: 'M7.5 20V4.5H13a4.5 4.5 0 0 1 0 9H7.5M4.5 7.5h15M4.5 10.5h15',
    cloud: 'M7 18.5a4.5 4.5 0 0 1-.5-9A6 6 0 0 1 18 11a3.8 3.8 0 0 1-.5 7.5zM4 4l16 17', chart: 'M4 20h16M7 16v-4M12 16V6M17 16V9' };
  function icon(id) { const v = SC.s('svg', { viewBox: '0 0 24 24', class: 'ico', 'aria-hidden': 'true' }); v.append(SC.s('path', { d: ICONS[id] })); return v; }
  /* One centred card for loading, empty, offline and error screens: what is going on, and what to do next. */
  function stateCard(kind, title, text, ...buttons) {
    return h('section', { class: 'card state' }, kind === 'wait' ? h('div', { class: 'spin', 'aria-hidden': 'true' }) : icon(kind), h('h2', {}, title), h('p', {}, text), buttons.length ? h('div', { class: 'actions' }, buttons) : null);
  }
  const here = /^(localhost|127\.0\.0\.1)$/.test(location.hostname); // on the computer that runs the helper

  /* What went wrong with live data, and the next step. */
  function trouble() {
    const bar = (kind, title, text, ...more) => h('div', { class: 'note err alert' }, icon(kind), h('div', {}, h('b', {}, title), h('p', {}, text)), more);
    if (source.offline) return here ? bar('plug', 'Live data has stopped.', 'The SolarCerv window is closed. Open “Start SolarCerv” again and this page carries on by itself.') : bar('cloud', 'You are offline.', 'New figures show when the internet is back.');
    if (source.locked && !model.empty && source.locked.ready) return bar('key', 'You are signed out.', 'Sign in to see live figures.', h('button', { class: 'primary', onclick: () => { location.hash = '#home'; } }, 'Sign in'));
    if (!helper || !helper.connected) return null;
    if (helper.state === 'login' && online()) return bar('key', 'Live data has stopped.', `${helper.error || ''} ${AT_HOME}`);
    if (helper.state === 'login') return bar('key', 'Reconnect to Sungrow.', helper.error || '', h('button', { class: 'primary', onclick: cloudDialog }, 'Reconnect'));
    return helper.error ? bar('cloud', 'Live data has stopped.', helper.error + ' It tries again every 5 minutes.') : null;
  }

  /* Problems and alerts. One element that moves to whichever screen is open, redrawn only when the words change. */
  const notes = h('div', { class: 'alerts', role: 'status' });
  const HOW = c => ['How is this calculated?', [`Solar is compared with the same hours of up to 7 days before, from 8 AM to 4 PM. This covers ${c.hours} hours.`,
    'Only times when the panels were free to work count. When the battery is full and the home needs little, the inverter holds the panels back, which is normal.', `The alert shows below ${Math.round(SC.LOW_SUN * 100)}% of usual. This was ${Math.round(c.share * 100)}%.`]];
  function drawNotes() {
    const bad = demo ? null : trouble(), live = demo ? demo.live : (helper && helper.live) || null, off = prefs.hidden || [];
    const list = model.empty ? [] : SC.alerts({ model, live, low: prefs.low, now: demo ? demo.live.at : Date.now(), since: firstDay(), sample: !!demo, expect: !bad && !!helper && helper.connected && helper.state === 'on', budget: book() && book().budget ? SC.budget(model, { ...span(), ...prices(), budget: book().budget }) : null }).filter(a => !off.includes(a.id));
    const key = JSON.stringify([bad && bad.textContent, list]);
    if (notes._k === key) return;
    notes._k = key;
    notes.replaceChildren(...[bad, ...list.map(a => h('div', { class: 'note alert ' + a.kind }, icon(a.kind), h('div', {}, h('b', {}, a.title), a.text && h('p', {}, a.text), a.check && h('button', { class: 'link how', onclick: () => explain(...HOW(a.check)) }, 'How is this calculated?')),
      a.kind !== 'old' && h('button', { 'aria-label': `Hide: ${a.title}`, onclick: () => { prefs.hidden = [...off, a.id].slice(-20); savePrefs(); drawNotes(); } }, 'Hide')))].filter(Boolean));
  }
  /* Readings get old by themselves, without anything new arriving. */
  function tick() { drawNotes(); if (tab() === 'home') screen.tick(Date.now()); }

  /* Add to the home screen. Chrome offers a button; Safari only has its own menu. */
  let installer = null;
  addEventListener('beforeinstallprompt', e => { e.preventDefault(); installer = e; if (tab() === 'settings') renderSettings(); });
  addEventListener('appinstalled', () => { installer = null; if (tab() === 'settings') renderSettings(); });
  const installed = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  async function install() {
    if (installer) { const p = installer; installer = null; p.prompt(); await p.userChoice; return renderSettings(); }
    const ua = navigator.userAgent, apple = /iPhone|iPad|iPod/.test(ua) || (/Mac/.test(ua) && navigator.maxTouchPoints > 1);
    explain('Add SolarCerv to your home screen', apple ? ['Open this page in Safari.', 'Tap the Share button, then “Add to Home Screen”, then Add.']
      : /Android/.test(ua) ? ['Open this page in Chrome.', 'Tap the ⋮ menu, then “Add to Home screen” or “Install app”.']
        : ['In Chrome or Edge, use the install button at the right end of the address bar, or the browser menu. It then opens in its own window.', here && 'On a phone this needs the online version, because this address only works on this computer.'].filter(Boolean));
  }

  /* Phone notifications. The address of this device's browser is known only to the online version. */
  const push = SC.Push({ call: api, key: () => helper && helper.pushKey, low: () => prefs.low, online: () => online(), here, installed, install: () => install(), read: () => prefs.push, write: v => { prefs.push = v; savePrefs(); } });
  if (served && navigator.serviceWorker) navigator.serviceWorker.addEventListener('message', e => { if (e.data && typeof e.data.open === 'string' && e.data.open.startsWith('#')) location.hash = e.data.open; }); // a tapped notification

  const makeSettings = () => SC.Settings({ prefs, notes, push: served ? push.el : null, changed: key => { savePrefs(); if (key === 'theme') applyTheme(); if (key === 'low') push.sync(); drawNotes(); },
    rows: () => {
      const has = !demo && LEVELS.concat('curves').some(l => Object.keys(data[l]).length), on = helper && helper.connected, login = on && helper.state === 'login';
      return [
        source.locked && source.locked.ready && ['Live figures', 'Sign in with the family password to see them.', 'Sign in', () => { location.hash = '#home'; }, true],
        online() && ['Signed in', 'Live figures show on this device.', 'Sign out', signOut],
        served && helper && !online() && ['iSolarCloud', !on ? 'Not connected' : login ? 'Access has expired' : `Connected${helper.plant ? ` to ${helper.plant}` : ''}, read-only`, !on ? 'Connect' : login ? 'Reconnect' : 'Details', cloudDialog, !on || login],
        ['Import report', 'Excel or CSV files from iSolarCloud. You can also drop them anywhere on the page.', 'Choose files', pickFile],
        !model.empty && !demo && ['Download everything', 'All days, months, bills and readings in one Excel file, for safekeeping', 'Download', () => SC.saveAll(model, { ...span(), ...prices(), low: prefs.low, book: book() })],
        has && ['Imported data', 'Kept only in this browser on this device', 'View', dataDialog],
        served && !installed() && ['App on this device', 'Opens from its own icon, like other apps', installer ? 'Install' : 'Show me how', install]].filter(Boolean);
    } });
  function renderSettings() {
    setPage = setPage || makeSettings();
    if (!setPage.el.isConnected) main.replaceChildren(setPage.el);
    setPage.update(); push.draw(); drawNotes();
  }

  const short = d => `${+d.slice(8)} ${MON[+d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
  const span = () => ({ since: firstDay(), today: demo ? demo.live.day : SC.manila(Date.now()).day }); // which days count
  /* A screen that stays on the page and only gets new figures. */
  function showPage(page, figures) {
    if (model.empty) return renderEmpty();
    if (!page.el.isConnected) main.replaceChildren(h('div', { class: 'top-note' }), page.el);
    main.querySelector('.top-note').replaceChildren(...[demoNote(), notes].filter(Boolean)); drawNotes();
    page.update(figures);
  }
  const openDay = d => { view = { level: 'day', key: d }; location.hash = '#history'; };
  const dayPage = SC.Day({ explain, short, name: d => name('day', d) });
  const renderDay = () => showPage(dayPage, Object.assign(span(), { model, cash, ...prices(), low: prefs.low }));
  const recordPage = SC.Records({ short, name: d => name('day', d), open: openDay });
  const renderRecords = () => showPage(recordPage, Object.assign(span(), { model }));
  const closeDialog = () => dlg.close();
  async function saveBook(change) { const v = await api('/api/home', change); if (helper) { helper.book = v.book; helper.sky = v.sky; } render(); }
  const books = SC.BillBook({ dialog: openDialog, close: closeDialog, explain, save: saveBook });
  function shareMonth() {
    const o = Object.assign(span(), prices()), b = SC.bills(model, o);
    if (b && b.months.length) SC.shareMonth({ sample: !!demo, dialog: openDialog, close: closeDialog, cash, months: () => b.months.map(m => m.key).reverse(), facts: k => SC.monthFacts(model, k, o) }, b.months[b.months.length - 1].key);
  }
  const savePage = SC.Savings({ explain, settings, open: openDay, share: shareMonth, book: books });
  const renderSavings = () => showPage(savePage, Object.assign(span(), { model, cash, currency: prefs.currency, ...prices(), book: book(), cost: prefs.cost, bill: prefs.bill }));

  function renderHistory() {
    if (model.empty) return renderEmpty();

    const { level, key } = view, rec = model.get(level, key), sp = split(rec);
    const out = [];
    if (demo) out.push(demoNote());
    const kids = model.children(level, key);
    out.push(notes); drawNotes();
    out.push(h('h2', { class: 'say' }, 'History'), nav(), hero(rec, sp), tiles(rec, sp), changes(level, key, rec), level === 'day' && nights(key));
    if (level === 'day') out.push(...dayCharts(key));
    else if (kids.length) out.push(...periodCharts(kids, rec));
    else out.push(missing(level));
    main.replaceChildren(...out.filter(Boolean));
    draws.forEach(f => f());
  }

  function cloudDialog() {
    if (helper.connected && helper.state !== 'login') {
      openDialog('iSolarCloud', [h('p', {}, `Connected${helper.plant ? ` to ${helper.plant}` : ''}.`), h('p', { class: 'muted' }, `Your ${helper.mode === 'oauth' ? 'keys and access pass (not your password)' : 'sign-in details'} are kept in a file in your Windows user folder. Disconnecting deletes that file but keeps the figures already fetched.`)], [
        h('button', { class: 'danger', onclick: async () => { try { helper = await api('/api/disconnect', {}); } catch (e) { alert(e.message); } dlg.close(); render(); } }, 'Disconnect'),
        h('button', { class: 'primary', onclick: () => dlg.close() }, 'Close')]);
      return;
    }
    if (helper.reconnect) return reconnect();
    const box = (label, hint, type) => { const i = h('input', { type: type || 'text', autocomplete: 'off', spellcheck: 'false' }); return [i, h('label', {}, label, hint && h('span', {}, hint), i)]; };
    const [appkey, a] = box('Appkey', 'From your app on the Sungrow developer portal. Use its copy button.');
    const [secret, b] = box('Secret key', 'Same page, next to the Appkey.', 'password');
    const [authUrl, u] = box('Authorization URL', 'Same page. It appears after the redirect address is saved.');
    const [account, c] = box('iSolarCloud account', 'The email or username you use in the iSolarCloud app.');
    const [password, d] = box('iSolarCloud password', null, 'password');
    const err = h('p', { class: 'form-err', role: 'alert' }), intro = h('p', { class: 'muted intro' });
    const swap = h('button', { class: 'link', onclick: () => { oauth = !oauth; mode(); } });
    let oauth = true;
    const mode = () => {
      u.hidden = !oauth; c.hidden = d.hidden = oauth; err.textContent = '';
      intro.textContent = oauth ? 'Next you sign in and approve SolarCerv on Sungrow’s own page, so your password is never seen or saved here.' : 'Only works if OAuth 2.0 is set to No. These details stay on this computer and are sent only to Sungrow.';
      swap.textContent = oauth ? 'Use my password instead (OAuth 2.0 off)' : 'Approve on Sungrow’s page instead (OAuth 2.0 on)';
      ok.textContent = oauth ? 'Continue to Sungrow' : 'Connect';
    };
    const ok = h('button', { class: 'primary', onclick: async () => {
      ok.disabled = true; ok.textContent = 'Connecting…'; err.textContent = '';
      try {
        if (oauth) {
          await toSungrow({ appkey: appkey.value, secret: secret.value, authUrl: authUrl.value });
          return;
        }
        helper = await api('/api/setup', { appkey: appkey.value, secret: secret.value, account: account.value, password: password.value });
        dlg.close(); $('msg').replaceChildren(note('Connected.', 'Your past days are being fetched now.')); render(); quick();
      } catch (e) { mode(); err.textContent = e.message; ok.disabled = false; }
    } }, '');
    mode();
    openDialog('Connect iSolarCloud', [intro, a, b, u, c, d, err, swap], [h('button', { onclick: () => dlg.close() }, 'Cancel'), ok]);
  }

  /* Access ran out. The keys are still in the helper, so only Sungrow's approval is needed. */
  function reconnect() {
    const url = h('input', { type: 'text', autocomplete: 'off', spellcheck: 'false' }), err = h('p', { class: 'form-err', role: 'alert' });
    const ok = h('button', { class: 'primary', onclick: async () => {
      ok.disabled = true; err.textContent = '';
      try { await toSungrow({ reconnect: true, authUrl: url.value }); } catch (e) { err.textContent = e.message; ok.disabled = false; }
    } }, 'Continue to Sungrow');
    openDialog('Reconnect to Sungrow', [
      h('p', { class: 'intro' }, 'Your access has expired. Sign in on Sungrow’s own page and approve SolarCerv again. Your past figures are kept.'),
      helper.reconnect === 'needs-url' && h('label', {}, 'Authorization URL', h('span', {}, 'From your app on the Sungrow developer portal. Only needed this once.'), url), err].filter(Boolean),
    [h('button', { onclick: () => dlg.close() }, 'Cancel'), ok]);
  }
  async function toSungrow(body) {
    const { url } = await api('/api/oauth/start', body);
    if (!url.startsWith('https://web3.isolarcloud.com.hk/')) throw new Error('Unexpected address.');
    location.assign(url);
  }

  /* ---------- the online version: one family password, checked on the server ---------- */
  const online = () => !!(helper && helper.online);
  const AT_HOME = 'On the home computer, open SolarCerv and press Reconnect. It then works again here too.';
  function signIn() {
    const pw = h('input', { type: 'password', id: 'family', name: 'password', autocomplete: 'current-password', autocapitalize: 'none', spellcheck: 'false', enterkeyhint: 'go', required: true, 'aria-describedby': 'family-err' });
    const err = h('p', { class: 'form-err', id: 'family-err', role: 'alert' }), ok = h('button', { class: 'primary', type: 'submit' }, 'Sign in');
    const show = h('button', { type: 'button', 'aria-pressed': 'false', onclick: () => { const on = pw.type === 'password'; pw.type = on ? 'text' : 'password'; show.textContent = on ? 'Hide' : 'Show'; show.setAttribute('aria-pressed', String(on)); pw.focus(); } }, 'Show');
    const form = h('form', { class: 'card state sign-in', onsubmit: async e => {
      e.preventDefault();
      if (!pw.value.trim()) return;
      ok.disabled = true; ok.textContent = 'Signing in…'; err.textContent = '';
      try {
        await source.call('/api/login', { password: pw.value });
        main.replaceChildren(stateCard('wait', 'Getting your figures…', 'This usually takes a few seconds.'));
        push.forget(); await poll(); render(); push.sync(); if (helper) quick(); // a new family password starts notifications afresh
      } catch (x) { err.textContent = x instanceof TypeError ? 'No connection. Check your internet, then try again.' : x.message; ok.disabled = false; ok.textContent = 'Sign in'; pw.select(); }
    } }, icon('key'), h('h2', {}, 'Family sign-in'), h('p', {}, 'Enter the family password to see your solar figures. This device then stays signed in.'),
    h('input', { type: 'text', name: 'username', autocomplete: 'username', value: 'SolarCerv', hidden: true }),
    h('label', { for: 'family' }, 'Family password'), h('div', { class: 'pw' }, pw, show), err, h('div', { class: 'actions' }, ok),
    h('p', { class: 'muted fine' }, 'No password? You can still ', h('button', { type: 'button', class: 'link', onclick: pickFile }, 'open a report file'), ' or ', h('button', { type: 'button', class: 'link', onclick: openDemo }, 'see sample data'), '.'));
    return form;
  }
  async function signOut() {
    try { await push.stop(); await source.call('/api/logout', {}); } catch (e) { return $('msg').replaceChildren(note('Not signed out.', 'Check your internet, then try again.', true)); }
    await poll(); house = {}; Object.assign(prefs, BASE, own); setPage = null; location.hash = '#home'; render();
  }

  const again = () => h('button', { class: 'primary', onclick: async e => { const b = e.currentTarget; b.disabled = true; b.textContent = 'Trying…'; await poll(); if (b.isConnected) { b.disabled = false; b.textContent = 'Try again'; if (source.offline) $('msg').replaceChildren(note('Still no connection.', here ? 'Check that the SolarCerv window is open.' : 'Check your internet.', true)); } else $('msg').replaceChildren(); } }, 'Try again');
  function renderEmpty() {
    const files = h('button', { onclick: pickFile }, 'Import files');
    if (source.offline && here) return main.replaceChildren(stateCard('plug', 'SolarCerv is not running', 'Open “Start SolarCerv” in the SolarCerv folder on this computer, then try again. Keep its window open.', again()));
    if (source.offline) return main.replaceChildren(stateCard('cloud', 'You are offline', 'Check your internet, then try again. You can still open report files saved on this device.', again(), files));
    if (source.locked && source.locked.ready) { if (!main.querySelector('.sign-in')) main.replaceChildren(signIn()); return; }
    if (helper && helper.connected) {
      if (helper.state === 'login' && online()) return main.replaceChildren(stateCard('key', 'Access to Sungrow has expired', AT_HOME));
      if (helper.state === 'login') return main.replaceChildren(stateCard('key', 'Reconnect to Sungrow', helper.error || '', h('button', { class: 'primary', onclick: cloudDialog }, 'Reconnect')));
      if (helper.error) return main.replaceChildren(stateCard('cloud', 'Could not get your figures', `${helper.error} It tries again by itself every 5 minutes.`, files));
      return main.replaceChildren(stateCard('wait', 'Getting your first figures…', helper.progress || 'The first reading usually arrives within a minute. Past days follow.'));
    }
    if (served && helper) return main.replaceChildren(stateCard('solar', 'Connect your solar system', 'Sign in to iSolarCloud once and your figures fill in by themselves. You can also import report files.', h('button', { class: 'primary', onclick: cloudDialog }, 'Connect iSolarCloud'), files));
    main.replaceChildren(stateCard('chart', 'Import a report from iSolarCloud', 'Drop the Excel (.xlsx) or CSV file here, or choose it. Everything is read on this device and nothing is uploaded.',
      h('button', { class: 'primary', onclick: pickFile }, 'Choose files'), h('button', { onclick: openDemo }, 'Try it with sample data')));
  }
  function openDemo() { demo = SC.demo(); model = Model(demo); start(); location.hash = '#home'; render(); }
  function leaveDemo() { demo = null; rebuild(); if (!model.empty) start(); render(); }

  function go(level, key) { view = { level, key }; render(); }
  function nav() {
    const { level, key } = view, keys = model.keys(level), i = keys.indexOf(key);
    const jump = l => {
      if (l === level) return;
      const len = { year: 4, month: 7, day: 10 }[l];
      const all = model.keys(l), up = key.slice(0, len);
      go(l, up.length === len ? up : all.filter(k => k.startsWith(key)).slice(-1)[0] || all[all.length - 1]);
    };
    return h('nav', { class: 'nav', 'aria-label': 'Period' },
      h('div', { class: 'seg' }, LEVELS.map(l => h('button', { 'aria-pressed': String(l === level), disabled: !model.keys(l).length, title: model.keys(l).length ? null : `No ${l} figures imported yet`, onclick: () => jump(l) }, l[0].toUpperCase() + l.slice(1)))),
      h('div', { class: 'step' },
        h('button', { 'aria-label': `Previous ${level}`, disabled: i <= 0, onclick: () => go(level, keys[i - 1]) }, '‹'),
        h('select', { 'aria-label': `Choose ${level}`, onchange: e => go(level, e.target.value) }, [...keys].reverse().map(k => h('option', { value: k, selected: k === key }, name(level, k)))),
        h('button', { 'aria-label': `Next ${level}`, disabled: i >= keys.length - 1, onclick: () => go(level, keys[i + 1]) }, '›')));
  }

  /* All six figures, next to the period before. Months and years are compared per day, so a half-finished one is not judged against a full one. */
  function changes(level, key, rec) {
    const o = span(), last = SC.before(level, key), mine = SC.perDay(model, level, key, o), prev = SC.perDay(model, level, last, o), daily = level !== 'day';
    const COLORS = { pv: '--solar', load: '--home', buy: '--gridc', feed: '--gridc', chg: '--battery', dis: '--battery' }, num = v => (v == null ? '—' : fmt(v));
    const first = last < o.since.slice(0, last.length);
    const why = !mine ? (level === 'day' && key === o.today ? 'Today is not over yet, so the change is not shown.' : key < o.since.slice(0, key.length) ? 'The system was only put in that night, so this day is not compared.' : 'There is no full day here yet to compare.')
      : !prev ? (first ? `This is your first ${level} with solar, so there is nothing before it to compare with.` : `There are no full days in ${name(level, last)} to compare with.`) : null;
    const change = f => {
      const a = mine.rec[f], b = prev.rec[f];
      if (a == null || b == null) return '—';
      const d = a - b;
      if (Math.abs(d) < 0.05) return 'Same';
      return `${d > 0 ? '▲' : '▼'} ${b >= 1 ? Math.round(Math.abs(d) / b * 100) + '%' : num(Math.abs(d))}`;
    };
    const lastName = level === 'day' ? short(last).slice(0, -5) : level === 'month' ? MON[+last.slice(5) - 1] : last, head = ['', 'Total', ...(daily && mine ? ['Per day'] : []), ...(prev ? [`${lastName}${daily ? ', per day' : ''}`] : []), ...(why ? [] : ['Change'])];
    return h('section', { class: 'card changes' }, h('h2', {}, why ? 'All figures' : `Compared with ${name(level, last)}`, h('small', {}, ' in kWh')),
      h('div', { class: 'scroll' }, h('table', { class: 'plain' }, h('thead', {}, h('tr', {}, head.map(x => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, SC.FIELDS.map(f => h('tr', {}, h('th', { scope: 'row' }, h('i', { style: `background:var(${COLORS[f]})` }), NAMES[f]), h('td', {}, num(rec[f])), daily && mine && h('td', {}, num(mine.rec[f])), prev && h('td', {}, num(prev.rec[f])), !why && h('td', {}, change(f))))))),
      h('p', { class: 'muted fine' }, why || (daily ? `Per day, from ${mine.days} full ${mine.days === 1 ? 'day' : 'days'} against ${prev.days}.${o.today.startsWith(key) ? ' Today is left out.' : ''}` : 'Whole days, from Sungrow’s daily totals.')));
  }

  function hero(r, sp) {
    const block = (title, vals, names) => {
      const box = h('div', {});
      const cols = [['--solar', '--on-solar'], ['--battery'], ['--gridc']];
      if (vals) draws.push(() => splitBar(box, vals.map((v, i) => ({ name: names[i], value: v, color: cols[i][0], ink: cols[i][1] }))));
      else box.append(h('p', { class: 'muted' }, 'This report does not include the figures for this.'));
      return h('div', {}, h('h2', {}, title), box);
    };
    return h('section', { class: 'card hero' },
      h('div', {}, h('h2', {}, 'Solar produced'), h('div', { class: 'big' }, fmt(r.pv), h('small', {}, 'kWh'))),
      block('Where your home’s power came from', sp.home, ['Solar, used directly', 'Battery', 'Grid']),
      block('Where your solar went', sp.solar, ['Used directly', 'Into the battery', 'Sent to grid']));
  }

  function tiles(r, sp) {
    const t = (label, v, unit, sub) => h('div', { class: 'card tile' }, h('h2', {}, label), h('div', { class: 'v' }, v, unit && h('small', {}, unit)), sub && h('p', { class: 'muted' }, sub));
    const avg = view.level !== 'day' && SC.perDay(model, view.level, view.key, span()), per = f => (avg && avg.rec[f] != null ? `${fmt(avg.rec[f])} kWh a day` : null);
    const p = SC.periodRate(model, view.level, view.key, prices()), m = money(r, p, credit());
    const list = [
      m && t('Davao Light cost', cash(m.spent), null, typeof p === 'number' ? `${fmt(r.buy)} kWh × ${cash(p)}` : `${fmt(r.buy)} kWh, ${cash(p.buy)} on average`),
      r.buy != null && t('Bought from grid', fmt(r.buy), 'kWh', per('buy')),
      sp.selfPct != null && t('Own power', Math.round(sp.selfPct) + '%', null, 'of what your home used'),
      r.load != null && t('Home used', fmt(r.load), 'kWh', per('load')),
      (r.chg != null || r.dis != null) && t('Battery gave back', fmt(r.dis), 'kWh', r.chg != null ? `${fmt(r.chg)} kWh went in` : null)
    ];
    if (m) list.push(t('Saved', cash(m.saved), null, 'by not buying from the grid'));
    else if (r.load != null && r.buy != null) list.push(h('div', { class: 'card tile' }, h('h2', {}, 'Davao Light cost'), h('p', { class: 'muted' }, 'Add the price per kWh to see this.'), h('button', { class: 'link', onclick: settings }, 'Set price')));
    return h('section', { class: 'tiles' }, list);
  }

  const clock = SC.clock, watts = SC.power;
  const lowText = l => (!l ? null : l.hit ? (l.late ? 'Before ' : '') + clock(l.min) : l.gap ? 'Not known yet' : l.below ? `Already below ${prefs.low}%` : l.until < 1800 ? 'Not yet' : `Stayed above ${prefs.low}%`);

  /* The night that starts on this day. */
  function nights(d) {
    const n = model.night(d), l = model.batteryLow(d, prefs.low);
    if (!model.curve(d)) return null;
    const t = (label, v, unit, sub) => h('div', { class: 'card tile' }, h('h2', {}, label), h('div', { class: 'v' }, v, unit && h('small', {}, unit)), sub && h('p', { class: 'muted' }, sub));
    const wrap = (sub, body) => h('section', { class: 'nights' }, h('div', { class: 'chart-head' }, h('h2', {}, 'Night, 6 PM to 6 AM'), sub && h('p', {}, sub)), body);
    if (helper && helper.live && helper.live.day === d && helper.live.min < 1080) return wrap(null, h('div', { class: 'note' }, `Tonight’s load and the time the battery reaches ${prefs.low}% will build up here from 6 PM.`));
    const sub = !n ? null : n.complete ? 'From this evening to the next morning' : `Only ${fmt(n.hours)} of 12 hours are here. ${cloud ? 'The rest fills in as readings arrive.' : 'Add the next day’s report for the full night.'}`;
    const w = n && watts(n.avg);
    return wrap(sub, h('div', { class: 'tiles' }, [
      n ? t('Total night load', fmt(n.load), 'kWh') : t('Total night load', '—', null, 'No load readings in this report'),
      n && t('Average night load', w[0], w[1]),
      n && n.bought != null && t('Bought at night', fmt(n.bought), 'kWh', SC.rateOn(prices(), d) ? cash(n.bought * SC.rateOn(prices(), d)) : null),
      t(`Battery reached ${prefs.low}%`, lowText(l) || '—', null, !l ? 'No battery level in this report' : l.hit ? name('day', l.key) : l.gap ? `No readings from ${clock(l.gap[0])} to ${clock(l.gap[1])}` : l.until < 1800 ? `Readings end ${clock(l.until % 1440)}` : null)]));
  }

  function missing(level) {
    const [now, next, rep] = level === 'year' ? ['yearly total', 'month by month', 'yearly report (one row per month)'] : ['monthly total', 'day by day', 'monthly report (one row per day)'];
    return h('section', { class: 'card empty' }, h('h2', {}, `Only the ${now} is here so far`),
      h('p', {}, `To see graphs ${next}, export the ${rep} from iSolarCloud and import it. It adds to what you already have.`),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: pickFile }, 'Import report')));
  }

  function card(title, sub, legend, draw, line) {
    const box = h('div', {});
    draws.push(() => draw(box));
    return h('section', { class: 'card' }, h('div', { class: 'chart-head' }, h('h2', {}, title), sub && h('p', {}, sub),
      legend && legend.length > 1 && h('ul', { class: 'legend' }, legend.map(x => h('li', {}, h('i', { class: line ? 'ln' : null, style: `background:var(${x.color})` }), x.name)))), box);
  }

  function periodCharts(kids, rec) {
    const { level, key } = view, cl = model.childLevel(level), out = [];
    const n = level === 'year' ? 12 : new Date(Date.UTC(+key.slice(0, 4), +key.slice(5, 7), 0)).getUTCDate();
    const pay = prices(), flat = SC.periodRate(model, level, key, pay);
    const slots = Array.from({ length: n }, (_, i) => {
      const k = `${key}-${String(i + 1).padStart(2, '0')}`, r = kids.includes(k) ? model.get(cl, k) : null;
      return { key: k, night: cl === 'day' && r ? model.night(k) : null, low: cl === 'day' && r ? model.batteryLow(k, prefs.low) : null, label: level === 'year' ? MON[i] : String(i + 1), name: name(cl, k), r, sp: split(r), m: money(r, SC.periodRate(model, cl, k, pay), credit()) };
    });
    const every = level === 'year' ? 'month' : 'day', onPick = b => go(cl, b.key);
    const mk = f => slots.map(x => ({ key: x.key, label: x.label, name: x.name, vals: x.r ? f(x) : null }));

    const sumKids = model.rollup(level, key);
    if (rec.pv && sumKids && (sumKids.pv || 0) < rec.pv * 0.97) out.push(h('div', { class: 'note' }, h('div', {}, h('b', {}, 'Some of this period is missing.'), ` The graphs below cover ${fmt(sumKids.pv || 0)} of ${fmt(rec.pv)} kWh of solar. Import the remaining ${every}s to fill the gaps.`)));

    const charts = [];
    const src = [{ name: 'Solar, used directly', color: '--solar' }, { name: 'Battery', color: '--battery' }, { name: 'Grid', color: '--gridc' }];
    const dst = [{ name: 'Used directly', color: '--solar' }, { name: 'Into the battery', color: '--battery' }, { name: 'Sent to grid', color: '--gridc' }];
    if (slots.some(x => x.sp && x.sp.solar)) charts.push(card(`Solar produced each ${every}`, 'Split by where it went', dst, el => bars(el, { buckets: mk(x => x.sp.solar), series: dst, unit: 'kWh', label: `Solar produced each ${every}`, totalName: 'produced', onPick })));
    if (slots.some(x => x.sp && x.sp.home)) {
      charts.push(card(`Home use each ${every}`, 'Split by where it came from', src, el => bars(el, { buckets: mk(x => x.sp.home), series: src, unit: 'kWh', label: `Home use each ${every}`, totalName: 'used', onPick })));
      charts.push(card('Powered by your own system', 'Share of home use you did not buy from the grid', null, el => lines(el, { xs: slots, series: [{ name: 'own power', color: '--home', vals: slots.map(x => (x.sp ? x.sp.selfPct : null)), area: true }], unit: '%', digits: 0, max: 100, label: `Share of own power each ${every}` })));
    }
    if (slots.some(x => x.m)) charts.push(card(`Davao Light cost each ${every}`, typeof flat === 'number' ? `Bought from grid × ${cash(flat)} per kWh` : 'Bought from grid × the rate of each day', null, el => bars(el, { buckets: mk(x => (x.m ? [x.m.spent] : null)), series: [{ name: 'cost', color: '--gridc' }], unit: prefs.currency, format: cash, label: `Davao Light cost each ${every}`, onPick })));
    out.push(h('div', { class: 'charts' }, charts));

    const have = slots.filter(x => x.r), total = f => (sumKids ? sumKids[f] : null);
    const col = (head, f, foot, show) => ({ head, vals: have.map(f), foot, show });
    const cols = [];
    if (have.some(x => x.m)) cols.push(col(`Davao Light cost (${prefs.currency})`, x => x.m && x.m.spent, have.reduce((a, x) => a + (x.m ? x.m.spent : 0), 0), cash));
    if (have.some(x => x.night)) cols.push(col('Night load (kWh)', x => x.night && x.night.load), col('Night average (W)', x => x.night && x.night.avg * 1000, null, v => Math.round(v).toLocaleString('en-US')));
    if (have.some(x => x.low)) cols.push(col(`Battery at ${prefs.low}%`, x => lowText(x.low)));
    for (const f of ['buy', 'load', 'pv', 'feed', 'chg', 'dis']) if (have.some(x => x.r[f] != null)) cols.push(col(NAMES[f] + ' (kWh)', x => x.r[f], total(f)));
    cols.push(col('Own power (%)', x => x.sp.selfPct, split(sumKids).selfPct, v => String(Math.round(v))));
    out.push(table(`Every ${every}`, level === 'year' ? 'Month' : 'Day', have.map(x => ({ id: x.key, name: x.name, open: () => go(cl, x.key) })), cols, true));
    return out;
  }

  function dayCharts(key) {
    const c = model.curve(key);
    if (!c) return [h('section', { class: 'card empty' }, h('h2', {}, 'Only the daily total is here so far'),
      h('p', {}, `Night load (6 PM to 6 AM), the time the battery reached ${prefs.low}% and the power graphs need readings through the day. Export the daily report from iSolarCloud for this date and the next, then import both.`),
      h('div', { class: 'actions' }, h('button', { class: 'primary', onclick: pickFile }, 'Import report')))];
    const xs = c.min.map(m => ({ label: clock(m), name: clock(m) })), pos = c.min.map(m => m / 1440);
    const xTicks = [0, 6, 12, 18, 24].map(x => ({ at: x / 24, label: ['12 AM', '6 AM', '12 PM', '6 PM', '12 AM'][x / 6] }));
    const charts = [], add = (title, sub, defs, unit, max) => {
      const series = defs.filter(d => d.vals && d.vals.some(v => v != null));
      if (series.length) charts.push(card(title, sub, series, el => lines(el, { xs, pos, xTicks, series, unit, max, digits: unit === '%' ? 0 : 2, label: title }), true));
    };
    add('Solar and home use', 'Power through the day', [{ name: 'Solar', color: '--solar', vals: c.kw.pv, area: true }, { name: 'Home use', color: '--home', vals: c.kw.load }], 'kW');
    add('Power taken from battery and grid', 'What filled the gap when solar was not enough', [{ name: 'Battery', color: '--battery', vals: c.kw.dis }, { name: 'Grid', color: '--gridc', vals: c.kw.buy }], 'kW');
    add('Extra solar', 'What went into the battery or back to the grid', [{ name: 'Into the battery', color: '--battery', vals: c.kw.chg }, { name: 'Sent to grid', color: '--gridc', vals: c.kw.feed }], 'kW');
    add('Battery level', 'Charge remaining', [{ name: 'Battery level', color: '--battery', vals: c.soc, area: true }], '%', 100);
    const two = v => fmt(v, 2);
    const cols = SC.FIELDS.filter(f => c.kw[f]).map(f => ({ head: NAMES[f] + ' (kW)', vals: c.kw[f], show: two }));
    if (c.soc) cols.push({ head: 'Battery level (%)', vals: c.soc, show: v => String(Math.round(v)) });
    return [h('div', { class: 'charts' }, charts), table('Every reading', 'Time', c.min.map(m => ({ id: `${key} ${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`, name: clock(m) })), cols)];
  }

  /* cols: [{head, vals, foot, show}] with one value per row */
  function table(title, first, rows, cols, foot) {
    const text = (c, v) => (v == null ? '—' : typeof v === 'string' ? v : (c.show || fmt)(v));
    const download = () => {
      const q = v => { v = v == null ? '' : typeof v === 'number' ? String(+v.toFixed(3)) : v; return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v; };
      const out = [[first, ...cols.map(c => c.head)], ...rows.map((r, i) => [r.id, ...cols.map(c => c.vals[i])])];
      const a = h('a', { href: URL.createObjectURL(new Blob(['\ufeff' + out.map(r => r.map(q).join(',')).join('\r\n')], { type: 'text/csv' })), download: `solarcerv-${view.key}.csv` });
      a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    return h('section', { class: 'card' },
      h('div', { class: 'table-head' }, h('h2', {}, title), h('button', { onclick: download }, 'Download CSV')),
      h('div', { class: 'scroll', tabindex: 0, role: 'region', 'aria-label': title }, h('table', {},
        h('thead', {}, h('tr', {}, h('th', { scope: 'col' }, first), cols.map(c => h('th', { scope: 'col' }, c.head)))),
        h('tbody', {}, rows.map((r, i) => h('tr', {}, h('td', {}, r.open ? h('button', { class: 'link', onclick: r.open }, r.name) : r.name), cols.map(c => h('td', {}, text(c, c.vals[i])))))),
        foot && h('tfoot', {}, h('tr', {}, h('td', {}, 'Total'), cols.map(c => h('td', {}, c.foot == null ? '' : text(c, c.foot))))))));
  }

  /* ---------- wiring ---------- */
  addEventListener('hashchange', render);
  setInterval(() => { if (!document.hidden) tick(); }, 20000);
  $('file').onchange = e => { const f = [...e.target.files]; e.target.value = ''; if (f.length) importFiles(f); };
  let depth = 0;
  const hasFiles = e => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
  addEventListener('dragenter', e => { if (hasFiles(e)) { depth++; $('drop').hidden = false; } });
  addEventListener('dragleave', e => { if (hasFiles(e) && --depth <= 0) { depth = 0; $('drop').hidden = true; } });
  addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  addEventListener('drop', e => { if (!hasFiles(e)) return; e.preventDefault(); depth = 0; $('drop').hidden = true; importFiles([...e.dataTransfer.files]); });
  let raf, width = innerWidth;
  addEventListener('resize', () => { if (innerWidth === width) return; width = innerWidth; cancelAnimationFrame(raf); raf = requestAnimationFrame(() => { draws.forEach(f => f()); if (tab() === 'home') screen.redraw(); if (tab() === 'savings') savePage.redraw(); if (tab() === 'day') dayPage.redraw(); }); });

  /* While past days are still arriving, look more often. */
  async function quick() {
    for (let i = 0; i < 200; i++) {
      await new Promise(r => setTimeout(r, 3000));
      await poll();
      if (!helper || helper.lost || (helper.state !== 'starting' && !helper.progress)) break;
    }
  }

  (async () => {
    applyTheme();
    try { db = await openDb(); data = await loadAll(); } catch (e) { db = null; }
    if (served) await refresh();
    rebuild();
    if (!model.empty) start();
    render();
    const back = new URLSearchParams(location.search).get('connected'); // just returned from Sungrow's page
    if (served && back) {
      history.replaceState(null, '', '/#home');
      $('msg').replaceChildren(back === '1' ? note('Connected.', 'Your past days are being fetched now.') : note('Not connected.', (helper && helper.connectError) || 'Try again.', true));
    }
    if (served) {
      let turn = 0;
      setInterval(() => { if (here || (!document.hidden && ++turn % 2 === 0)) poll(); }, 30000); // online: once a minute, and only while somebody looks
      document.addEventListener('visibilitychange', () => { if (!here && !document.hidden) poll(); });
    }
    if (helper && helper.connected) quick();
    if (served && navigator.serviceWorker) navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).catch(() => {}); // for opening without a connection, and for notifications
    if (online()) push.sync();
  })().catch(e => {
    console.error(e);
    main.replaceChildren(stateCard('warn', 'SolarCerv could not open', 'Reload the page. If this keeps happening, close SolarCerv and start it again.', h('button', { class: 'primary', onclick: () => location.reload() }, 'Reload')));
  });
})();
