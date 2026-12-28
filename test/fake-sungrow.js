// Stand-in for Sungrow's server, using the request and answer formats from their documentation.
const http = require('node:http');
module.exports = function fake(opt) {
  const seen = [], s = { password: 'right', token: 't1', today: '2026-12-28', nowMin: 600, ...opt };
  const kw = m => { const pv = m > 420 && m < 1020 ? 4000 : 0; return { p13003: pv, p13119: 1500, p13149: m < 360 && m >= 180 ? 1500 : 0, p13121: 0, p13126: pv ? 2500 : 0, p13150: pv ? 0 : 1500 }; };
  const soc = m => (m < 420 ? Math.max(0.1, 0.37 - m / 60 * 0.09) : m < 1020 ? 0.9 : 1 - (m - 1020) / 60 * 0.09);
  const row = m => ({ ...Object.fromEntries(Object.entries(kw(m)).map(([k, v]) => [k, String(v)])), p13141: (s.soc == null ? soc(m) : s.soc).toFixed(3) });
  const totals = { p13112: 40000, p13199: 43300, p13147: 4500, p13122: 200, p13028: 12000, p13029: 11000 };
  const server = http.createServer(async (req, res) => {
    let raw = ''; for await (const c of req) raw += c;
    const b = JSON.parse(raw), name = req.url.split('/').pop();
    seen.push({ name, b, h: req.headers });
    const ok = d => res.end(JSON.stringify({ result_code: '1', result_msg: 'success', result_data: d }));
    const bad = c => res.end(JSON.stringify({ result_code: c, result_msg: 'er', result_data: null }));
    const plat = req.url.startsWith('/openapi/platform/') || req.url.startsWith('/openapi/apiManage/');
    if (req.headers['x-access-key'] !== 'sec' || (!plat && req.headers.sys_code !== '901')) return bad('E912');
    if (b.appkey !== 'key') return bad('E00000');
    if (name === 'login') return ok(b.user_password === s.password ? { login_state: '1', token: s.token } : { login_state: '0' });
    const pass = () => { s.n = (s.n || 0) + 1; s.access = 'acc' + s.n; s.refresh = 'ref' + s.n; return { access_token: s.access, refresh_token: s.refresh, token_type: 'bearer', expires_in: 172799 }; };
    if (name === 'token') return b.code === 'goodcode' && b.redirect_uri === s.redirect ? ok(pass()) : bad(b.code === 'goodcode' ? '5' : '2');
    if (name === 'refreshToken') return ok(b.refresh_token === s.refresh && !s.revoked ? { code: '1', ...pass() } : { code: '5' });
    if (plat) { if (s.revoked || req.headers.authorization !== 'Bearer ' + s.access) return res.end(JSON.stringify({ error: 'invalid_token', error_description: 'Invalid access token' })); }
    else if (b.token !== s.token) return bad('E00003');
    if (name === 'getPowerStationList' || name === 'queryPowerStationList') return ok({ rowCount: 1, pageList: [{ ps_id: 77, ps_name: 'Test House' }] });
    if (name === 'getDeviceList' || name === 'getDeviceListByPsId') return ok({ pageList: s.noHybrid ? [{ device_type: 1, ps_key: '77_1_1_1' }] : [{ device_type: 22, ps_key: '77_22_1_1' }, { device_type: 14, ps_key: '77_14_1_1' }] });
    const d8 = s.today.replace(/-/g, ''), hm = m => String(m / 60 | 0).padStart(2, '0') + String(m % 60).padStart(2, '0');
    if (name === 'getDeviceRealTimeData') return ok({ device_point_list: [{ device_point: { ps_key: b.ps_key_list[0], device_time: d8 + hm(s.nowMin) + '00', ...row(s.nowMin), ...Object.fromEntries(Object.entries(totals).map(([k, v]) => [k, String(v / 10)])) } }] });
    if (name === 'getDevicePointMinuteDataList') {
      const day = b.start_time_stamp.slice(0, 8), mins = t => +t.slice(8, 10) * 60 + +t.slice(10, 12);
      if (day > d8 || day < '20261226' || mins(b.end_time_stamp) - mins(b.start_time_stamp) > 180) return ok({});
      const out = []; for (let m = mins(b.start_time_stamp); m <= mins(b.end_time_stamp) && (day < d8 || (m <= s.nowMin && !s.noToday)); m += 5) out.push({ ...row(m), time_stamp: day + hm(m) + '00' });
      return ok({ '77_14_1_1': out });
    }
    if (/^getDevicePoints?DayMonthYearDataList$/.test(name)) {
      if (b.query_type !== (plat ? 'day' : '1')) return bad('010');
      const ds = ['20261226', '20261227'].filter(d => d >= b.start_time && d <= b.end_time);
      return ok(ds.length ? { '77_14_1_1': Object.fromEntries(b.data_point.split(',').filter(p => p !== 'p13199').map(p => [p, ds.map(d => ({ 2: totals[p] + '.0000', time_stamp: d }))])) } : {});
    }
    bad('E996');
  });
  return new Promise(r => server.listen(0, '127.0.0.1', () => r({ s, seen, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.close(); server.closeAllConnections(); } })));
};
