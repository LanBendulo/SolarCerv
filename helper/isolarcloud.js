/* Talks to Sungrow's iSolarCloud Open API, signing in with OAuth 2.0 or with an account password. Read-only. */
'use strict';
const HOST = 'https://gateway.isolarcloud.com.hk'; // International server
const FIELDS = ['pv', 'load', 'buy', 'feed', 'chg', 'dis'];
const STORAGE = 14, PLANT = 11; // device types

// Measuring points, from "Common Energy Storage Inverter Measuring Points" and "Common Plant Measuring Points".
const POINTS = {
  [STORAGE]: { power: { pv: 13003, load: 13119, buy: 13149, feed: 13121, chg: 13126, dis: 13150 }, energy: { pv: 13112, load: 13199, buy: 13147, feed: 13122, chg: 13028, dis: 13029 }, soc: 13141 },
  [PLANT]: { power: { pv: 83067, load: 83106 }, energy: { pv: 83022, load: 83118, buy: 83102, feed: 83072 }, soc: 83252 }
};

/* The Sungrow app key could also change inverter and battery settings (Grid Control).
   SolarCerv must never do that, so only these reading calls can leave this file. */
const PATHS = {
  password: { login: '/openapi/login', plants: '/openapi/getPowerStationList', devices: '/openapi/getDeviceList', live: '/openapi/getDeviceRealTimeData', minutes: '/openapi/getDevicePointMinuteDataList', days: '/openapi/getDevicePointsDayMonthYearDataList' },
  oauth: { token: '/openapi/apiManage/token', refresh: '/openapi/apiManage/refreshToken', plants: '/openapi/platform/queryPowerStationList', devices: '/openapi/platform/getDeviceListByPsId', live: '/openapi/platform/getDeviceRealTimeData', minutes: '/openapi/platform/getDevicePointMinuteDataList', days: '/openapi/platform/getDevicePointDayMonthYearDataList' }
};
const READ_ONLY = Object.freeze(Object.values(PATHS).flatMap(p => Object.values(p)));

const MESSAGES = {
  E00000: 'Sungrow does not recognise the app key. Copy it again from the developer portal.',
  E00001: 'Your access on the developer portal has expired. Renew it there.',
  E900: 'Sungrow has not authorised this app for that data. Check the app on the developer portal.',
  E902: 'Sungrow says this app must use encrypted calls, which this helper does not do yet.',
  E903: 'Sungrow saw too many network changes. It will try again shortly.',
  E912: 'Sungrow does not recognise the secret key. Copy it again from the developer portal.',
  E914: 'The app key and secret key do not belong together. Copy both again from the developer portal.',
  E916: 'Too many sign-ins in a short time. Wait a while, then try again.',
  E918: 'The developer portal only allows certain IP addresses. Check "Whitelist configuration".',
  E919: 'The developer portal only allows certain users. Check "Whitelist configuration".',
  E998: 'This month\'s limit of requests to Sungrow is used up.',
  E999: 'This hour\'s limit of requests to Sungrow is used up. It will continue later.'
};
const LOGIN = {
  '-1': 'That iSolarCloud account does not exist.',
  0: 'The iSolarCloud password is wrong. Sungrow locks accounts after several wrong tries, so check it before trying again.',
  2: 'Sungrow locked this account after too many wrong passwords. Unlock it in the iSolarCloud app first.',
  5: 'This account is locked by an administrator.'
};
const NEEDS_USER = new Set(['E00000', 'E00001', 'E912', 'E914']);

class ApiError extends Error {
  constructor(message, code, fatal) { super(message); this.code = code; this.fatal = !!fatal; } // fatal: only the user can fix it
}

const num = v => { const n = v == null || v === '' ? NaN : Number(v); return Number.isFinite(n) ? n : null; };
const kilo = v => { const n = num(v); return n == null ? null : Math.round(n) / 1000; };
const percent = v => { const n = num(v); return n == null ? null : Math.round((n <= 1 ? n * 100 : n) * 10) / 10; }; // some plants report 0.85 for 85%
const sleep = ms => new Promise(r => setTimeout(r, ms));

/* creds: {mode:'oauth', appkey, secret, token, refresh, expires} or {mode:'password', appkey, secret, account, password, token} */
class Client {
  constructor({ creds, host, gap, now, onToken }) {
    Object.assign(this, { creds, host: host || HOST, gap: gap == null ? 400 : gap, now: now || Date.now, onToken: onToken || (() => {}), last: 0 });
    this.oauth = creds.mode === 'oauth';
    this.paths = PATHS[this.oauth ? 'oauth' : 'password'];
  }

  async send(path, body) {
    if (!READ_ONLY.includes(path)) throw new ApiError('Blocked: SolarCerv only reads data and never changes settings.', 'READONLY');
    const wait = this.last + this.gap - Date.now();
    if (wait > 0) await sleep(wait);
    this.last = Date.now();
    const c = this.creds, headers = { 'Content-Type': 'application/json;charset=UTF-8', 'x-access-key': c.secret };
    if (!this.oauth) headers.sys_code = '901';
    else if (c.token && path.startsWith('/openapi/platform/')) headers.Authorization = 'Bearer ' + c.token;
    let res, text;
    try {
      res = await fetch(this.host + path, { method: 'POST', signal: AbortSignal.timeout(30000), redirect: 'error', headers, body: JSON.stringify({ ...body, appkey: c.appkey, lang: '_en_US' }) });
      text = await res.text();
    } catch (e) { throw new ApiError('Could not reach Sungrow. Check the internet connection.', 'NETWORK'); }
    try { return JSON.parse(text); } catch (e) { throw new ApiError(`Sungrow sent an unexpected answer (HTTP ${res.status}).`, 'HTTP'); }
  }

  async post(path, body) {
    const j = await this.send(path, body);
    if (j.error === 'invalid_token') throw new ApiError('The access pass ran out.', 'E00003');
    if (String(j.result_code) !== '1') throw new ApiError(MESSAGES[j.result_code] || `Sungrow refused the request: ${j.result_msg || j.error_description || j.error || 'no reason given'} (${j.result_code || 'no code'})`, String(j.result_code), NEEDS_USER.has(j.result_code));
    return j.result_data || {};
  }

  /* One attempt only. Repeating a wrong password gets the account locked. */
  async login() {
    const d = await this.post(this.paths.login, { user_account: this.creds.account, user_password: this.creds.password });
    if (String(d.login_state) !== '1' || !d.token) throw new ApiError(LOGIN[d.login_state] || `Sign-in failed: ${d.msg || 'no reason given'}`, 'LOGIN', true);
    this.creds.token = d.token;
    this.onToken();
  }

  keep(d) {
    Object.assign(this.creds, { token: d.access_token, refresh: d.refresh_token || this.creds.refresh, expires: this.now() + (Number(d.expires_in) || 3600) * 1000 });
    this.onToken(); // the old refresh token may stop working, so save at once
  }
  /* Swap the one-time code from Sungrow's approval page for an access pass. */
  async exchange(code, redirect) {
    const j = await this.send(this.paths.token, { grant_type: 'authorization_code', code, redirect_uri: redirect });
    const d = j.result_data || j;
    if (!d.access_token) throw new ApiError(MESSAGES[j.result_code] || { 2: 'Sungrow says the approval has run out. Try connecting again.', 4: 'Sungrow does not recognise the app key or secret key. Copy both again.', 5: 'The redirect address does not match the one saved on the developer portal.' }[j.result_code] || `Sungrow did not accept the approval: ${j.result_msg || j.error_description || 'no reason given'}`, 'OAUTH', true);
    this.keep(d);
  }
  /* borrow: someone else looks after the pass, so ask there instead. It gets the pass that stopped working. */
  async renew() {
    if (this.borrow) { const { token, expires } = await this.borrow(this.creds.token); Object.assign(this.creds, { token, expires }); return this.onToken(); }
    const j = await this.send(this.paths.refresh, { refresh_token: this.creds.refresh });
    const d = j.result_data || j;
    if (d.access_token) return this.keep(d);
    const gone = ['2', '-2', '4', '5'].includes(String(d.code));
    throw new ApiError(gone ? 'Access to Sungrow has expired. Reconnect to approve SolarCerv again.' : 'Sungrow could not renew the access pass. It will try again shortly.', 'OAUTH', gone);
  }

  async call(name, body) {
    const path = this.paths[name], c = this.creds;
    if (this.oauth) {
      if (c.expires - this.now() < 36e5) await this.renew();
    } else if (!c.token) await this.login();
    const go = () => this.post(path, this.oauth ? body : { ...body, token: c.token });
    try { return await go(); } catch (e) {
      if (e.code !== 'E00003' && e.code !== '002') throw e;
      await (this.oauth ? this.renew() : this.login());
      return go();
    }
  }
  page(size) { return this.oauth ? { page: 1, size } : { curPage: 1, size }; }

  /* Which plant, and which devices hold the full energy picture. */
  async discover() {
    const plants = (await this.call('plants', this.page(10))).pageList || [];
    if (!plants.length) throw new ApiError('This iSolarCloud account has no plant the app may read.', 'NOPLANT', true);
    const id = String(plants[0].ps_id);
    const devices = (await this.call('devices', { ps_id: id, ...this.page(100) })).pageList || [];
    const hybrids = devices.filter(d => Number(d.device_type) === STORAGE && d.ps_key);
    return hybrids.length
      ? { id, name: plants[0].ps_name || '', type: STORAGE, keys: hybrids.map(d => d.ps_key) }
      : { id, name: plants[0].ps_name || '', type: PLANT, keys: [`${id}_11_0_0`] };
  }

  /* Latest reading: {day, min, kw:{..}, soc, total:{..}} */
  async live(plant) {
    const p = POINTS[plant.type];
    const ids = [...Object.values(p.power), ...Object.values(p.energy), p.soc].map(String);
    const d = await this.call('live', { device_type: plant.type, point_id_list: ids, ps_key_list: plant.keys });
    const list = (d.device_point_list || []).map(x => x.device_point).filter(x => x && /^\d{12}/.test(String(x.device_time)));
    if (!list.length) return null;
    const newest = list.map(x => String(x.device_time)).sort().pop();
    return { ...stamp(newest), kw: pick(list, p.power), soc: soc(list, p.soc), total: pick(list, p.energy) };
  }

  /* 5-minute readings of one day: {minute: {kw, soc}}. Sungrow allows 3 hours per request; `hours` are the starts to
     ask for. Its documentation says today is not included, but it is (checked on 28 Dec 2026). */
  async minutes(plant, day, hours = [0, 3, 6, 9, 12, 15, 18, 21]) {
    const p = POINTS[plant.type], d8 = day.replace(/-/g, ''), byMin = {};
    const points = [...Object.values(p.power), p.soc].map(x => 'p' + x).join(',');
    for (const h of hours) {
      const hh = x => String(x).padStart(2, '0');
      const d = await this.call('minutes', { start_time_stamp: `${d8}${hh(h)}0000`, end_time_stamp: `${d8}${hh(h + 2)}5500`, minute_interval: '5', points, ps_key_list: plant.keys });
      for (const k of plant.keys) for (const row of d[k] || []) {
        const t = /^\d{12}/.test(String(row.time_stamp)) && stamp(String(row.time_stamp));
        if (t && t.day === day) (byMin[t.min] = byMin[t.min] || []).push(row);
      }
    }
    const out = {};
    for (const m of Object.keys(byMin)) out[m] = { kw: pick(byMin[m], p.power), soc: soc(byMin[m], p.soc) };
    return out;
  }

  /* Daily kWh totals between two dates (100 days at most): {day: {pv, load, ...}} */
  async days(plant, from, to) {
    const p = POINTS[plant.type].energy, out = {};
    const d = await this.call('days', { query_type: this.oauth ? 'day' : '1', data_type: '2', order: 0, start_time: from.replace(/-/g, ''), end_time: to.replace(/-/g, ''), data_point: Object.values(p).map(x => 'p' + x).join(','), ps_key_list: plant.keys });
    for (const k of plant.keys) for (const f of Object.keys(p)) for (const row of (d[k] && d[k]['p' + p[f]]) || []) {
      const v = kilo(row['2']), s = String(row.time_stamp);
      if (v == null || !/^\d{8}/.test(s)) continue;
      const key = `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`;
      out[key] = out[key] || {};
      out[key][f] = Math.round(((out[key][f] || 0) + v) * 1000) / 1000;
    }
    Object.values(out).forEach(fillLoad);
    return out;
  }
}

/* Sungrow leaves home use out of past daily totals. It is everything that came in minus everything that went elsewhere;
   on real data this gives exactly the figure in iSolarCloud's own report. */
function fillLoad(d) {
  if (d.load == null && ['pv', 'buy', 'dis', 'feed', 'chg'].every(f => d[f] != null)) d.load = Math.max(0, Math.round((d.pv + d.buy + d.dis - d.feed - d.chg) * 1000) / 1000);
  return d;
}
const stamp = s => ({ day: `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}`, min: Number(s.slice(8, 10)) * 60 + Number(s.slice(10, 12)) });
/* Add up several inverters; leave a field out when nobody reports it. */
function pick(rows, points) {
  const out = {};
  for (const f of Object.keys(points)) {
    const v = rows.map(r => kilo(r['p' + points[f]])).filter(x => x != null);
    if (v.length) out[f] = Math.round(v.reduce((a, b) => a + b, 0) * 1000) / 1000;
  }
  return out;
}
function soc(rows, point) {
  const v = rows.map(r => percent(r['p' + point])).filter(x => x != null);
  return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length * 10) / 10 : null;
}

module.exports = { Client, ApiError, fillLoad, FIELDS, POINTS, READ_ONLY };
