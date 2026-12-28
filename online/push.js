/* Phone notifications. The message is encrypted for one device (RFC 8291), so Google, Apple, Mozilla or Microsoft, who pass
   it on, cannot read it. The site proves who it is with its own key (RFC 8292). Nothing here can reach the inverter. */
'use strict';
const crypto = require('node:crypto');
const b64 = b => Buffer.from(b).toString('base64url'), raw = s => Buffer.from(s, 'base64url');

/* Only the delivery services of the browsers, so a made-up address cannot make the server call something else. */
const SERVICES = /^(fcm\.googleapis\.com|(?:[\w-]+\.)*push\.services\.mozilla\.com|(?:[\w-]+\.)*push\.apple\.com|(?:[\w-]+\.)*notify\.windows\.com)$/;
function readDevice(s) {
  try {
    const u = new URL(s.endpoint), p = raw(s.keys.p256dh), a = raw(s.keys.auth);
    if (u.protocol !== 'https:' || u.port || u.username || !SERVICES.test(u.hostname) || s.endpoint.length > 1000 || p.length !== 65 || p[0] !== 4 || a.length !== 16) return null;
    crypto.ECDH.convertKey(p, 'prime256v1'); // refuses a point that is not on the curve
    return { endpoint: u.href, p256dh: b64(p), auth: b64(a) };
  } catch (e) { return null; }
}

/* The site's key pair, always the same for the same 32 secret bytes. */
function keysFrom(secret) {
  const e = crypto.createECDH('prime256v1'); e.setPrivateKey(secret);
  const pub = e.getPublicKey();
  return { pub: b64(pub), sign: crypto.createPrivateKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', d: b64(secret), x: b64(pub.subarray(1, 33)), y: b64(pub.subarray(33)) } }) };
}
function seal(device, text, { salt = crypto.randomBytes(16), own } = {}) {
  const e = crypto.createECDH('prime256v1'), ua = raw(device.p256dh);
  if (own) e.setPrivateKey(own); else e.generateKeys();
  const as = e.getPublicKey(), info = s => Buffer.from(s + '\0'), derive = (k, s, i, n) => Buffer.from(crypto.hkdfSync('sha256', k, s, i, n));
  const ikm = derive(e.computeSecret(ua), raw(device.auth), Buffer.concat([info('WebPush: info'), ua, as]), 32);
  const c = crypto.createCipheriv('aes-128-gcm', derive(ikm, salt, info('Content-Encoding: aes128gcm'), 16), derive(ikm, salt, info('Content-Encoding: nonce'), 12));
  return Buffer.concat([salt, Buffer.from([0, 0, 16, 0, as.length]), as, c.update(text), c.update(Buffer.from([2])), c.final(), c.getAuthTag()]);
}
function ticket(keys, endpoint, from, now) {
  const part = o => b64(JSON.stringify(o)), head = `${part({ typ: 'JWT', alg: 'ES256' })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + 12 * 3600, sub: from })}`;
  return `vapid t=${head}.${b64(crypto.sign('sha256', Buffer.from(head), { key: keys.sign, dsaEncoding: 'ieee-p1363' }))}, k=${keys.pub}`;
}

/* msg: {title, body, tag, url, hours}. from: the address of this site. Returns 'ok', 'gone' (the device no longer wants them) or 'failed'. */
async function send({ keys, device, msg, from, now, post = fetch, pause = 1500 }) {
  const { hours = 6, ...text } = msg;
  for (let i = 0; i < 3; i++) {
    if (i) await new Promise(r => setTimeout(r, pause * i));
    try {
      const r = await post(device.endpoint, { method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000), body: seal(device, JSON.stringify(text)),
        headers: { Authorization: ticket(keys, device.endpoint, from, now), 'Content-Encoding': 'aes128gcm', 'Content-Type': 'application/octet-stream', TTL: String(hours * 3600), Urgency: 'high' } });
      if (r.ok) return 'ok';
      if (r.status === 404 || r.status === 410) return 'gone';
      if (r.status < 500 && r.status !== 429) return 'failed';
    } catch (e) { /* no answer: try again */ }
  }
  return 'failed';
}
module.exports = { readDevice, keysFrom, seal, ticket, send };
