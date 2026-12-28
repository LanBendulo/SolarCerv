/* Copies only the page itself into public/. Nothing else in this folder can be opened on the site. */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const PAGE = ['index.html', 'sw.js', 'manifest.webmanifest', 'css', 'js', 'vendor', 'icons'];
function build(root, out) {
  fs.rmSync(out, { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true });
  for (const f of PAGE) fs.cpSync(path.join(root, f), path.join(out, f), { recursive: true });
}
if (require.main === module) build(path.join(__dirname, '..'), path.join(__dirname, '..', 'public'));
module.exports = { build };
