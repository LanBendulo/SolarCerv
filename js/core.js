/* Reads inverter reports and answers "how much, in which period". No DOM in here. */
(function (root) {
  'use strict';
  const SC = root.SC = root.SC || {};
  const FIELDS = ['pv', 'load', 'buy', 'feed', 'chg', 'dis'];
  const LEVELS = ['year', 'month', 'day'];
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const pad = n => String(n).padStart(2, '0');

  /* ---------- reading cells ---------- */

  function num(v) {
    if (typeof v === 'number') return isFinite(v) ? v : null;
    if (v == null) return null;
    let s = String(v).trim().replace(/\s*(mwh|kwh|wh|mw|kw|w|%)$/i, '');
    if (/^[-+]?\d+,\d{1,2}$/.test(s)) s = s.replace(',', '.');
    else s = s.replace(/,/g, '');
    return /^[-+]?(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(s) ? Number(s) : null;
  }

  const UNITS = { wh: ['energy', 0.001], kwh: ['energy', 1], mwh: ['energy', 1000], w: ['power', 0.001], kw: ['power', 1], mw: ['power', 1000], '%': ['soc', 1] };

  /* "Energy purchase(kWh)" -> {field:'buy', kind:'energy', scale:1} */
  function classify(header) {
    const raw = String(header == null ? '' : header).trim();
    if (!raw) return null;
    const m = raw.match(/[(\[（]\s*(mwh|kwh|wh|mw|kw|w|%)\s*[)\]）]/i) || raw.match(/\b(mwh|kwh|wh|kw)\b/i);
    const unit = m ? m[1].toLowerCase() : null;
    const name = raw.replace(/[(\[（].*?[)\]）]/g, ' ').toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (/^(date|time|date ?\/? ?time|updated? time|period|day|month|year|statistical period)$/.test(name)) return { field: 'time' };
    if (/\bsoc\b|state of charge/.test(name)) return { field: 'soc', kind: 'soc', scale: 1 };
    if (/self|rate|ratio|income|revenue|co2|voltage|current|temperature|frequency/.test(name)) return null;
    if (unit === '%') return /batter|level|capacity/.test(name) ? { field: 'soc', kind: 'soc', scale: 1 } : null;
    let field = null;
    if (/batter|charg/.test(name)) field = /discharg/.test(name) && !/\bcharg/.test(name) ? 'dis' : /\bcharg/.test(name) && !/discharg/.test(name) ? 'chg' : 'bat';
    else if (/feed|export|sell|sold|to grid/.test(name)) field = 'feed';
    else if (/purchas|import|bought|buy|from grid/.test(name)) field = 'buy';
    else if (/grid|meter/.test(name)) field = 'grid';
    else if (/load|consum|home|usage/.test(name)) field = 'load';
    else if (/\bpv\b|solar|generat|product|yield/.test(name)) field = 'pv';
    if (!field) return null;
    const u = UNITS[unit || (/power/.test(name) ? 'w' : 'kwh')];
    if (u[0] === 'soc') return null;
    return { field, kind: u[0], scale: u[1] };
  }

  const validDate = (y, m, d) => m >= 1 && m <= 12 && d >= 1 && d <= new Date(Date.UTC(y, m, 0)).getUTCDate();

  /* Returns {level, key, min} where level is year | month | day | reading. */
  function parseTime(v, opts) {
    const dmy = opts && opts.dmy, baseDate = opts && opts.baseDate;
    if (v == null || v === '') return null;
    let s = String(v).trim();
    if (/^\d+(\.\d+)?$/.test(s)) {
      const n = Number(s);
      if (Number.isInteger(n) && n >= 2000 && n <= 2099) return { level: 'year', key: String(n) };
      if (n > 36500 && n < 73050) { // Excel date number
        const d = new Date(Math.round((n - 25569) * 1440) * 60000);
        const key = d.toISOString().slice(0, 10), min = d.getUTCHours() * 60 + d.getUTCMinutes();
        return Number.isInteger(n) ? { level: 'day', key } : { level: 'reading', key, min };
      }
      if (typeof v === 'number' && n >= 0 && n < 1 && baseDate) return { level: 'reading', key: baseDate, min: Math.round(n * 1440) % 1440 };
      return null;
    }
    let min = null;
    const t = s.match(/(?:^|[ T])(\d{1,2}):(\d{2})(?::\d{2}(?:\.\d+)?)?\s*(am|pm)?/i);
    if (t) {
      let h = Number(t[1]);
      if (t[3]) h = h % 12 + (/pm/i.test(t[3]) ? 12 : 0);
      if (h > 24 || Number(t[2]) > 59) return null;
      min = Math.min(h * 60 + Number(t[2]), 1439);
      s = s.slice(0, t.index).trim();
      if (!s) return baseDate ? { level: 'reading', key: baseDate, min } : { level: 'timeonly', min };
    }
    let y, mo, d, m;
    if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = s.match(/^(\d{4})[-\/.](\d{1,2})$/))) { y = +m[1]; mo = +m[2]; }
    else if ((m = s.match(/^(\d{1,2})[-\/.](\d{4})$/))) { y = +m[2]; mo = +m[1]; }
    else if ((m = s.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4}|\d{2})$/))) {
      y = +m[3] + (m[3].length === 2 ? 2000 : 0);
      mo = +(dmy ? m[2] : m[1]); d = +(dmy ? m[1] : m[2]);
    } else if ((m = s.match(/^([a-z]{3})[a-z]*[ -](\d{4}|\d{2})$/i))) { // Excel turns "2026-12" into "Dec-26"
      y = +m[2] + (m[2].length === 2 ? 2000 : 0); mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
    } else return null;
    if (!validDate(y, mo, d || 1)) return null;
    if (d == null) return min == null ? { level: 'month', key: `${y}-${pad(mo)}` } : null;
    const key = `${y}-${pad(mo)}-${pad(d)}`;
    return min == null ? { level: 'day', key } : { level: 'reading', key, min };
  }

  /* 28/12/2026 or 12/28/2026? Decide from the whole column; month-first when it could be either. */
  function isDayFirst(values) {
    for (const v of values) {
      const m = String(v == null ? '' : v).match(/^\s*(\d{1,2})[-\/.](\d{1,2})[-\/.]\d{2,4}/);
      if (m && +m[1] > 12) return true;
      if (m && +m[2] > 12) return false;
    }
    return false;
  }

  /* ---------- one table -> records ---------- */

  function parseTable(rows, opts) {
    opts = opts || {};
    let head = -1, cols = [];
    for (let i = 0; i < Math.min(rows.length, 30); i++) {
      const c = (rows[i] || []).map(classify);
      if (c.some(x => x && x.field === 'time') && c.some(x => x && x.field !== 'time')) { head = i; cols = c; break; }
    }
    if (head < 0) {
      const first = (rows.find(r => r && r.some(c => c != null && c !== '')) || []).filter(c => c != null && c !== '');
      throw new Error(first.length ? `No solar columns recognised. The first row reads: ${first.slice(0, 8).join(', ')}` : 'The file is empty.');
    }
    const tc = cols.findIndex(c => c && c.field === 'time');
    const seen = {};
    cols = cols.map((c, i) => { // first column wins if two mean the same thing
      if (!c || i === tc || c.field === 'time') return null;
      const id = c.field + c.kind;
      if (seen[id]) return null;
      seen[id] = true;
      return Object.assign({ i }, c);
    }).filter(Boolean);

    const body = rows.slice(head + 1).filter(r => r && r.some(c => c != null && c !== ''));
    const dmy = isDayFirst(body.map(r => r[tc]));
    const out = { year: {}, month: {}, day: {}, curves: {}, skipped: 0 };
    const readings = {};
    let timeOnly = 0;
    for (const r of body) {
      const t = parseTime(r[tc], { dmy, baseDate: opts.baseDate });
      if (!t) { out.skipped++; continue; }
      if (t.level === 'timeonly') { timeOnly++; continue; }
      if (t.level === 'reading') { (readings[t.key] = readings[t.key] || new Map()).set(t.min, r); continue; }
      const rec = {};
      for (const c of cols) if (c.kind === 'energy') setSigned(rec, c.field, scaled(r[c.i], c.scale), { grid: 1, bat: 1 });
      if (FIELDS.some(f => rec[f] != null)) out[t.level][t.key] = rec; else out.skipped++;
    }
    if (timeOnly) { const e = new Error('This file has times but no date.'); e.needsDate = true; throw e; }
    const signs = guessSigns(cols, Object.values(readings).flatMap(m => [...m.values()]));
    for (const key of Object.keys(readings)) out.curves[key] = curve(cols, readings[key], signs);
    out.rows = body.length - out.skipped;
    if (!out.rows) throw new Error(`No dates recognised in the time column${body.length ? ` (it starts with "${body[0][tc]}")` : ''}.`);
    return out;
  }

  const scaled = (v, k) => { const n = num(v); return n == null ? null : Math.round(n * k * 1e6) / 1e6; };

  /* One signed column (grid, battery) becomes two one-way flows. */
  function setSigned(rec, field, v, signs) {
    if (v == null) return;
    if (field === 'grid') { v *= signs.grid; rec.buy = Math.max(v, 0); rec.feed = Math.max(-v, 0); }
    else if (field === 'bat') { v *= signs.bat; rec.dis = Math.max(v, 0); rec.chg = Math.max(-v, 0); }
    else rec[field] = field === 'pv' || field === 'load' ? Math.max(v, 0) : Math.abs(v);
  }

  /* Brands disagree on whether + means buying or selling. Pick the reading where supply equals demand. */
  function guessSigns(cols, rows) {
    const col = f => cols.find(c => c.field === f && c.kind === 'power');
    const best = { grid: 1, bat: 1 };
    if (!col('pv') || !col('load') || !(col('grid') || col('bat'))) return best;
    let bestErr = Infinity;
    for (const g of [1, -1]) for (const b of [1, -1]) {
      let err = 0;
      for (const r of rows) {
        const v = f => (col(f) ? scaled(r[col(f).i], col(f).scale) || 0 : 0);
        const x = { };
        setSigned(x, 'grid', v('grid'), { grid: g }); setSigned(x, 'bat', v('bat'), { bat: b });
        const buy = col('grid') ? x.buy - x.feed : v('buy') - v('feed');
        const dis = col('bat') ? x.dis - x.chg : v('dis') - v('chg');
        err += Math.abs(v('pv') + buy + dis - v('load'));
      }
      if (err < bestErr - 1e-9) { bestErr = err; best.grid = g; best.bat = b; }
    }
    return best;
  }

  const typicalGap = min => { const g = min.slice(1).map((m, i) => m - min[i]).sort((a, b) => a - b); return g.length ? g[g.length >> 1] : 60; };
  /* kW readings -> kWh, not counting across long gaps. */
  function integrate(min, kw) {
    const limit = Math.max(typicalGap(min) * 4, 20);
    let sum = 0;
    for (let i = 1; i < min.length; i++) {
      const gap = min[i] - min[i - 1];
      if (gap <= limit && kw[i] != null && kw[i - 1] != null) sum += (kw[i] + kw[i - 1]) / 2 * gap / 60;
    }
    return sum;
  }

  /* Readings of one day -> kW at each minute, plus the day's kWh. */
  function curve(cols, byMin, signs) {
    const min = [...byMin.keys()].sort((a, b) => a - b), n = min.length;
    const step = typicalGap(min);
    const c = { min, kw: {}, soc: null, total: {} };
    const pull = kind => {
      const out = {};
      min.forEach((m, i) => {
        const rec = {};
        for (const col of cols) if (col.kind === kind) setSigned(rec, col.field, scaled(byMin.get(m)[col.i], col.scale), signs);
        for (const f of FIELDS) if (rec[f] != null) (out[f] = out[f] || Array(n).fill(null))[i] = rec[f];
      });
      return out;
    };
    const kw = pull('power'), kwh = pull('energy');
    for (const f of Object.keys(kw)) {
      c.kw[f] = kw[f];
      c.total[f] = integrate(min, kw[f]);
    }
    // kWh columns either count up through the day or give each interval on its own.
    const ks = Object.keys(kwh);
    const rising = n > 3 && ks.every(f => kwh[f].every((v, i, a) => !i || v == null || a[i - 1] == null || v >= a[i - 1]));
    for (const f of ks) {
      const each = rising ? kwh[f].map((v, i, a) => (v == null ? null : i ? v - (a[i - 1] || 0) : 0)) : kwh[f];
      c.total[f] = rising ? Math.max(...kwh[f].map(v => v || 0)) : each.reduce((a, v) => a + (v || 0), 0);
      if (!c.kw[f]) c.kw[f] = each.map(v => (v == null ? null : v / (step / 60)));
    }
    const sc = cols.find(x => x.field === 'soc');
    if (sc) c.soc = min.map(m => num(byMin.get(m)[sc.i]));
    return c;
  }

  /* ---------- file -> records ---------- */

  function readFile(name, bytes, opts) {
    const XLSX = root.XLSX, u8 = new Uint8Array(bytes);
    const binary = (u8[0] === 0x50 && u8[1] === 0x4b) || (u8[0] === 0xd0 && u8[1] === 0xcf);
    let wb;
    if (binary) wb = XLSX.read(u8, { type: 'array' });
    else {
      const enc = u8[0] === 0xff && u8[1] === 0xfe ? 'utf-16le' : 'utf-8';
      wb = XLSX.read(new TextDecoder(enc).decode(u8), { type: 'string', raw: true });
    }
    const merged = { year: {}, month: {}, day: {}, curves: {}, rows: 0, skipped: 0 };
    let ok = 0, firstErr = null;
    for (const s of wb.SheetNames) {
      try {
        const p = parseTable(XLSX.utils.sheet_to_json(wb.Sheets[s], { header: 1, raw: true, defval: null }), opts);
        for (const l of LEVELS.concat('curves')) Object.assign(merged[l], p[l]);
        merged.rows += p.rows; merged.skipped += p.skipped; ok++;
      } catch (e) { if (e.needsDate) throw e; firstErr = firstErr || e; }
    }
    if (!ok) throw firstErr || new Error('The file is empty.');
    const site = name.match(/report[_ ](.+?)[_ ]\d{8,14}/i);
    merged.site = site ? site[1] : null;
    return merged;
  }

  /* ---------- answering questions ---------- */

  function Model(data) {
    data = data || {};
    const own = { year: data.year || {}, month: data.month || {}, day: data.day || {} };
    const curves = data.curves || {};
    const memo = {};
    const official = data.official || {}; // days whose totals came straight from Sungrow
    const weight = r => (r ? (r.pv || 0) + (r.load || 0) : 0);
    const newest = Object.keys(own.day).filter(k => weight(own.day[k]) > 0).sort().pop();

    function keys(level) {
      const id = 'k' + level;
      if (memo[id]) return memo[id];
      const len = { year: 4, month: 7, day: 10 }[level], set = new Set();
      for (const l of LEVELS.slice(LEVELS.indexOf(level))) for (const k of Object.keys(own[l])) set.add(k.slice(0, len));
      for (const k of Object.keys(curves)) set.add(k.slice(0, len));
      return (memo[id] = [...set].sort());
    }
    const childLevel = l => LEVELS[LEVELS.indexOf(l) + 1] || null;
    function children(level, key) {
      const cl = childLevel(level);
      return cl ? keys(cl).filter(k => k.startsWith(key + '-')) : [];
    }
    function rollup(level, key) {
      if (level === 'day') return curves[key] ? curves[key].total : null;
      const kids = children(level, key).map(k => get(childLevel(level), k)).filter(Boolean);
      return kids.length ? sum(kids) : null;
    }
    /* A period can be known twice: its own row, and the sum of its parts. Energy only
       ever adds up, so the bigger one is the more complete one (1% slack for rounding,
       5% when the parts are power readings, which only approximate kWh).
       Sungrow's own total for a day always wins over its readings, so a bad reading cannot change the pesos.
       Only the newest imported day may be half finished, so there the bigger one is still used. */
    function get(level, key) {
      const id = level + key;
      if (id in memo) return memo[id];
      const a = own[level][key] || null, b = rollup(level, key);
      if (a && level === 'day' && (official[key] || (key < newest && weight(a) > 0))) {
        const r = Object.assign({}, b);
        for (const f of FIELDS) if (a[f] != null) r[f] = a[f];
        return (memo[id] = r);
      }
      return (memo[id] = a && (!b || weight(b) <= weight(a) * (level === 'day' ? 1.05 : 1.01)) ? a : b);
    }
    /* This day and the next as one run of minutes, so a night can cross midnight. */
    function twoDays(key) {
      const pts = [];
      [key, nextDay(key)].forEach((k, d) => {
        const c = curves[k];
        if (c) c.min.forEach((m, i) => pts.push({ t: m + d * 1440, load: c.kw.load ? c.kw.load[i] : null, buy: c.kw.buy ? c.kw.buy[i] : null, soc: c.soc ? c.soc[i] : null }));
      });
      return pts;
    }
    /* 6 PM on this day to 6 AM the next: kWh used and bought, and the average kW. */
    function night(key) {
      if (!curves[key]) return null;
      const pts = twoDays(key), from = 1080, to = 1800;
      const area = f => {
        const p = pts.filter(x => x[f] != null), gaps = p.slice(1).map((x, i) => x.t - p[i].t).sort((a, b) => a - b);
        const limit = Math.max((gaps[gaps.length >> 1] || 0) * 4, 20);
        let kwh = 0, mins = 0;
        for (let i = 1; i < p.length; i++) {
          const a = p[i - 1], b = p[i], s = Math.max(a.t, from), e = Math.min(b.t, to);
          if (e <= s || b.t - a.t > limit) continue;
          const at = t => a[f] + (b[f] - a[f]) * (t - a.t) / (b.t - a.t);
          kwh += (at(s) + at(e)) / 2 * (e - s) / 60; mins += e - s;
        }
        return mins ? { kwh, hours: mins / 60 } : null;
      };
      const l = area('load'), b = area('buy');
      return l && { load: l.kwh, avg: l.kwh / l.hours, hours: l.hours, bought: b ? b.kwh : null, complete: l.hours >= 11.5 };
    }
    /* First time the battery falls to `level` % between noon and the next noon. */
    function batteryLow(key, level) {
      if (!curves[key]) return null;
      const p = twoDays(key).filter(x => x.soc != null && x.t >= 720 && x.t <= 2160);
      if (p.length < 2) return null;
      let gap = null;
      for (let i = 1; i < p.length; i++) {
        const hole = p[i].t - p[i - 1].t > 30; // readings missing: it may have dropped in between
        if (p[i - 1].soc > level && p[i].soc <= level) return Object.assign({ hit: true, key: p[i].t >= 1440 ? nextDay(key) : key, min: p[i].t % 1440 }, hole ? { late: true } : {});
        if (hole && !gap) gap = [p[i - 1].t % 1440, p[i].t % 1440];
      }
      if (gap) return { hit: false, gap };
      return { hit: false, below: p[0].soc <= level, until: p[p.length - 1].t };
    }
    /* Is this day over and complete? The newest imported day may have been exported before it ended. */
    function settled(key) {
      if (own.day[key]) return !!official[key] || key < newest;
      const m = curves[key] && curves[key].min;
      return !!m && m[0] <= 30 && m[m.length - 1] >= 1410;
    }
    return { settled, twoDays, night, batteryLow, keys, get, children, childLevel, rollup, curve: k => curves[k] || null, empty: !keys('year').length };
  }

  const nextDay = key => new Date(Date.parse(key + 'T00:00:00Z') + 864e5).toISOString().slice(0, 10);

  function sum(recs) {
    const out = {};
    for (const f of FIELDS) {
      const v = recs.map(r => r[f]).filter(x => x != null);
      if (v.length) out[f] = v.reduce((a, b) => a + b, 0);
    }
    return out;
  }

  /* Split home use by source, and solar by destination. */
  function split(r) {
    if (!r) return null;
    const pos = x => Math.max(x, 0), o = { home: null, solar: null, selfPct: null };
    const dis = r.dis || 0, chg = r.chg || 0;
    if (r.load != null && r.buy != null) {
      const grid = Math.min(r.buy, r.load), own = r.load - grid, bat = Math.min(dis, own);
      o.home = [own - bat, bat, grid];
      o.selfPct = r.load > 0 ? own / r.load * 100 : null;
    }
    if (r.pv != null) {
      const feed = Math.min(r.feed || 0, r.pv), stored = Math.min(chg, r.pv - feed);
      o.solar = [pos(r.pv - feed - stored), stored, feed];
    }
    return o;
  }

  /* What solar was worth: grid power you did not have to buy, plus anything you were paid for.
     rate: one price, or {buy, own} when a period has days with different prices (see periodRate). */
  function money(r, rate, credit) {
    if (!r || !rate || r.load == null || r.buy == null) return null;
    const p = typeof rate === 'number' ? { buy: rate, own: rate } : rate;
    return { saved: Math.max(r.load - r.buy, 0) * p.own + (r.feed || 0) * (credit || 0), spent: r.buy * p.buy };
  }

  /* The price per kWh on a day (or, for YYYY-MM, in the middle of that month). A day inside a bill has the price of that
     bill. After it, the price stays until the next bill. Before the first bill it is the usual rate from Settings.
     bills: [{from, to, rate}]. `to` is the day the meter was read, which already belongs to the next bill. */
  function rateOf(usual, bills) {
    const list = [...(bills || [])].filter(b => b.rate > 0).sort((a, b) => (a.from < b.from ? -1 : 1));
    return key => { const d = key.length === 7 ? key + '-15' : key; let r = usual; for (const b of list) if (b.from <= d) r = b.rate; return r; };
  }
  /* o: {rate, rateOf}. rateOf is left out when there is one price for everything. */
  const rateOn = (o, key) => (o.rateOf ? o.rateOf(key) : o.rate);
  /* The price for a whole period: a number when it never changed, else the average weighted by the kWh of each day. */
  function periodRate(model, level, key, o) {
    if (level === 'day' || !o.rateOf) return rateOn(o, key);
    const days = model.keys('day').filter(d => d.startsWith(key)), months = level === 'year' ? model.keys('month').filter(m => m.startsWith(key) && !days.some(d => d.startsWith(m))) : [];
    const list = [...days.map(d => ['day', d]), ...months.map(m => ['month', m])];
    if (!list.length) return rateOn(o, level === 'year' ? key + '-06' : key);
    const all = list.map(([, k]) => rateOn(o, k));
    if (all.every(r => r === all[0])) return all[0];
    const mean = f => { let kwh = 0, sum = 0; list.forEach(([l, k], i) => { const r = model.get(l, k), v = r && r.load != null && r.buy != null ? f(r) : 0; kwh += v; sum += v * all[i]; }); return kwh > 0 ? sum / kwh : all[all.length - 1]; };
    return { buy: mean(r => r.buy), own: mean(r => Math.max(r.load - r.buy, 0)) };
  }

  const daysIn = m => new Date(Date.UTC(+m.slice(0, 4), +m.slice(5, 7), 0)).getUTCDate();
  /* The period before: 2026-12-22 -> 2026-12-21, 2026-01 -> 2025-12, 2026 -> 2025. */
  function before(level, key) {
    if (level === 'year') return String(+key - 1);
    if (level === 'day') return new Date(Date.parse(key) - 864e5).toISOString().slice(0, 10);
    return new Date(Date.UTC(+key.slice(0, 4), +key.slice(5) - 2, 1)).toISOString().slice(0, 7);
  }
  /* kWh on an average full day of a period, so a half-finished month can be compared with a whole one.
     o: {since, today}. Days before `since` and today itself are left out. Null when there is no full day. */
  function perDay(model, level, key, o) {
    const sums = {}, n = {};
    let days = 0;
    const add = (r, c) => { if (!r) return; days += c; for (const f of FIELDS) if (r[f] != null) { sums[f] = (sums[f] || 0) + r[f]; n[f] = (n[f] || 0) + c; } };
    for (const m of level === 'day' ? [key.slice(0, 7)] : level === 'month' ? [key] : model.children('year', key)) {
      const kids = model.children('month', m).filter(d => d.startsWith(key) && d >= o.since && d < o.today && model.settled(d));
      if (kids.length) for (const d of kids) add(model.get('day', d), 1);
      else if (level !== 'day' && !model.children('month', m).length && m > o.since.slice(0, 7) && m < o.today.slice(0, 7)) add(model.get('month', m), daysIn(m));
    }
    if (!days) return null;
    const rec = {};
    for (const f of Object.keys(sums)) rec[f] = sums[f] / n[f];
    return { days, rec };
  }

  /* The three best full days for each record, best first. */
  function records(model, o) {
    const days = model.keys('day').filter(d => d >= o.since && d < o.today && model.settled(d)).map(d => ({ key: d, r: model.get('day', d) }));
    const top = (f, way) => days.filter(d => d.r && d.r[f] != null).map(d => ({ key: d.key, value: d.r[f] })).sort((a, b) => way * (a.value - b.value) || (a.key < b.key ? -1 : 1)).slice(0, 3);
    return { days: days.length, solar: top('pv', -1), home: top('load', -1), grid: top('buy', 1) };
  }

  /* One day, 12 AM to 12 AM. The kWh are Sungrow's own daily totals where it gives them, not a sum of readings.
     o: {since, today}. complete: a whole day, over, with the system in. hours: what the average is taken over. */
  function dayUse(model, key, o) {
    const r = model.get('day', key), c = model.curve(key);
    if (!r || r.load == null) return null;
    const complete = key >= o.since && key < o.today && model.settled(key);
    let mins = 0;
    if (c) c.min.forEach((m, i) => { const gap = m - (i ? c.min[i - 1] : 0); if (gap <= 30) mins += gap; });
    const hours = complete ? 24 : mins / 60;
    return { load: r.load, bought: r.buy == null ? null : r.buy, hours, avg: hours ? r.load / hours : null, complete };
  }
  /* Every time the battery fell to `level` % on this day. It counts again only after charging well above it. */
  function dayLow(model, key, level) {
    const c = model.curve(key), p = c && c.soc ? c.min.map((m, i) => ({ m, soc: c.soc[i] })).filter(x => x.soc != null) : [];
    if (!p.length) return null;
    const hits = [];
    let above = p[0].soc > level, gap = null, holes = p[0].m > 30;
    for (let i = 1; i < p.length; i++) {
      const hole = p[i].m - p[i - 1].m > 30; // readings missing: it may have dropped in between
      if (hole) holes = true;
      if (above && p[i].soc <= level) { hits.push({ min: p[i].m, late: hole }); above = false; } else if (hole && above && !gap) gap = [p[i - 1].m, p[i].m];
      if (p[i].soc >= level + 5) above = true;
    }
    return { hits, gap: hits.length ? null : gap, below: p[0].soc <= level, from: p[0].m, least: Math.min(...p.map(x => x.soc)), holes };
  }
  /* The average of the full days before this one (up to 7). Null when there are none. */
  function compareDay(model, key, o) {
    const past = model.keys('day').filter(d => d >= o.since && d < key).map(d => [d, dayUse(model, d, o)]).filter(x => x[1] && x[1].complete).slice(-7);
    if (!past.length) return null;
    const mean = f => { const v = past.map(x => x[1][f]).filter(x => x != null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null; };
    const least = past.map(x => dayLow(model, x[0], o.low)).filter(l => l && !l.holes).map(l => l.least);
    return { days: past.length, load: mean('load'), avg: mean('avg'), bought: mean('bought'), least: least.length ? least.reduce((a, b) => a + b, 0) / least.length : null };
  }

  /* Money saved since the system went in. o: {since, today, rate, rateOf, credit, cost, bill}; days are YYYY-MM-DD.
     Adds up day by day. A month that only has its own total counts too, unless it is the month of the installation. */
  function savings(model, o) {
    if (!(rateOn(o, o.today) > 0)) return null;
    const since = o.since || '', list = [];
    let total = 0, days = 0, fullDays = 0, savedFull = 0, spentFull = 0, month = null, monthDays = 0;
    const net = (r, m) => Math.max(0, m.spent - (r.feed || 0) * (o.credit || 0));
    const add = (key, r, n, whole) => {
      const m = money(r, rateOn(o, key), o.credit);
      if (!m) return;
      total += m.saved; days += n;
      if (whole) { fullDays += n; savedFull += m.saved; spentFull += net(r, m); }
      if (key.slice(0, 7) === o.today.slice(0, 7)) { month = (month || 0) + m.saved; monthDays += n; }
      return m;
    };
    for (const k of model.keys('month')) {
      const kids = model.children('month', k).filter(d => d >= since && d <= o.today);
      if (kids.length) {
        for (const d of kids) { const m = add(d, model.get('day', d), 1, d < o.today); if (m) list.push({ key: d, saved: m.saved }); }
      } else if (k > since.slice(0, 7) && k < o.today.slice(0, 7)) add(k, model.get('month', k), new Date(Date.UTC(+k.slice(0, 4), +k.slice(5), 0)).getUTCDate(), true);
    }
    const first = since || (list[0] && list[0].key), span = first ? Math.round((Date.parse(o.today) - Date.parse(first)) / 864e5) + 1 : 0;
    const perDay = fullDays ? savedFull / fullDays : null, payback = o.cost > 0 ? total / o.cost : null;
    const date = payback != null && payback < 1 && fullDays >= 30 && perDay > 0 ? new Date(Date.parse(o.today) + Math.ceil((o.cost - total) / perDay) * 864e5).toISOString().slice(0, 10) : null;
    const t = list.find(d => d.key === o.today);
    return { total, days, list, fullDays, perDay, payback, date, month, monthDays, today: t ? t.saved : null, missing: Math.max(0, span - days - (t ? 0 : 1)), spentFull, before: o.bill > 0 ? o.bill * 12 / 365 : null, after: fullDays ? spentFull / fullDays : null };
  }

  /* The grid bill of each month since the system went in, next to what the same home use would have cost without solar.
     o: {since, today, rate, rateOf, credit}. `usual` is a whole month at the pace of the last full days (30 at most) and today's rate, from 3 days on. */
  function bills(model, o) {
    const rate = rateOn(o, o.today);
    if (!(rate > 0)) return null;
    const since = o.since || '', days = [], pay = (r, spent) => Math.max(0, spent - (r.feed || 0) * (o.credit || 0));
    const fits = r => r && r.load != null && r.buy != null, months = [];
    for (const k of model.keys('month')) {
      const kids = model.children('month', k).filter(d => d >= since && d <= o.today && fits(model.get('day', d)));
      const whole = !kids.length && k > since.slice(0, 7) && k < o.today.slice(0, 7) && fits(model.get('month', k)) ? model.get('month', k) : null;
      if (!kids.length && !whole) continue;
      const r = whole || sum(kids.map(d => model.get('day', d)));
      for (const d of kids) if (d < o.today && model.settled(d)) days.push(model.get('day', d));
      const cost = f => (whole ? r[f] * rateOn(o, k) : kids.reduce((a, d) => a + model.get('day', d)[f] * rateOn(o, d), 0));
      months.push({ key: k, days: whole ? daysIn(k) : kids.length, from: whole || kids[0].endsWith('-01') ? null : kids[0], load: r.load, buy: r.buy, without: cost('load'), paid: pay(r, cost('buy')) });
    }
    const last = days.slice(-30), all = last.length >= 3 ? sum(last) : null, up = v => v / last.length * 365 / 12;
    return { months, usual: all && { days: last.length, without: up(all.load * rate), paid: up(pay(all, all.buy * rate)) } };
  }

  Object.assign(SC, { before, perDay, records, dayUse, dayLow, compareDay, savings, bills, FIELDS, LEVELS, num, classify, parseTime, parseTable, readFile, integrate, Model, split, money, rateOf, rateOn, periodRate, daysIn, sum });
  if (typeof module !== 'undefined') module.exports = SC;
})(globalThis);
