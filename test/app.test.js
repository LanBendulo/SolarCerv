const test = require('node:test'), assert = require('node:assert'), fs = require('node:fs'), os = require('node:os'), path = require('node:path');
const { createHelper } = require('../helper/server'), ROOT = path.join(__dirname, '..'), read = f => fs.readFileSync(path.join(ROOT, f), 'utf8');
const listed = JSON.parse(read('sw.js').match(/FILES = (\[.*?\])/s)[1].replace(/'/g, '"'));

test('the offline copy holds every file the page needs, and never figures', () => {
  const used = [...read('index.html').matchAll(/(?:src|href)="([^"#]+)"/g)].map(m => '/' + m[1]).filter(f => !f.includes('apple-touch')); // only used while adding the icon
  for (const f of used) assert.ok(listed.includes(f), f + ' is missing from sw.js');
  for (const f of listed) { assert.ok(!f.startsWith('/api')); if (f !== '/') assert.ok(fs.existsSync(path.join(ROOT, f)), f); }
});
test('app icons exist in the sizes the manifest promises', () => {
  const m = JSON.parse(read('manifest.webmanifest'));
  for (const i of m.icons) { const b = fs.readFileSync(path.join(ROOT, i.src)); assert.equal(`${b.readUInt32BE(16)}x${b.readUInt32BE(20)}`, i.sizes); }
  assert.ok(m.icons.some(i => i.purpose === 'maskable')); assert.equal(m.display, 'standalone');
  assert.equal(fs.readFileSync(path.join(ROOT, 'icons/apple-touch-icon.png')).readUInt32BE(16), 180);
});
test('the helper serves the app files with the same security policy as the site, and nothing else', async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'solarcerv-')), h = createHelper({ dir });
  await new Promise(r => h.server.listen(0, '127.0.0.1', r)); const base = `http://127.0.0.1:${h.server.address().port}`;
  t.after(() => { h.stop(); fs.rmSync(dir, { recursive: true, force: true }); });
  const csp = JSON.parse(read('vercel.json')).headers[0].headers.find(x => x.key === 'Content-Security-Policy').value;
  for (const f of [...listed, '/sw.js', '/icons/icon-512.png', '/icons/maskable-512.png', '/icons/apple-touch-icon.png']) { const r = await fetch(base + f); assert.equal(r.status, 200, f); assert.equal(r.headers.get('content-security-policy'), csp); }
  assert.match((await fetch(base + '/manifest.webmanifest')).headers.get('content-type'), /manifest\+json/);
  for (const f of ['/vercel.json', '/README.md', '/helper/server.js', '/test/app.test.js', '/icons/', '/icons/..%2fREADME.md']) assert.equal((await fetch(base + f)).status, 404, f);
});
