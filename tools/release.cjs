// Stamps a new version on the web app before publishing: app/www/version.js and sw.js get the same version
// (0.2.YYYYMMDD.HHMM, UTC), and sw.js's FILES list is rebuilt from what is in app/www, so the phone keeps every file
// for offline use. Run after the tests pass: node tools/release.cjs   (prints the version)
'use strict';
const fs = require('fs'), path = require('path');
const www = path.join(__dirname, '..', 'app', 'www');
const d = new Date(), p = n => String(n).padStart(2, '0');
const v = process.argv[2] || `0.2.${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}.${p(d.getUTCHours())}${p(d.getUTCMinutes())}`;
if (!/^\d+\.\d+\.[\w.]+$/.test(v)) throw new Error('bad version ' + v);
const files = [];
(function walk(dir, rel) {
  for (const f of fs.readdirSync(dir).sort()) {
    const full = path.join(dir, f), r = rel ? rel + '/' + f : f;
    if (fs.statSync(full).isDirectory()) walk(full, r);
    else if (r !== 'sw.js' && !f.startsWith('.')) files.push(r);
  }
})(www, '');
const order = ['index.html', 'style.css', 'version.js', 'replies.js', 'core.js', 'store.js', 'app.js'];
files.sort((a, b) => (order.indexOf(a) + 1 || 99) - (order.indexOf(b) + 1 || 99) || a.localeCompare(b));
const vjs = path.join(www, 'version.js');
fs.writeFileSync(vjs, fs.readFileSync(vjs, 'utf8').replace(/INARA_VERSION = '[^']*'/, `INARA_VERSION = '${v}'`));
const swp = path.join(www, 'sw.js');
let sw = fs.readFileSync(swp, 'utf8');
sw = sw.replace(/var VERSION = '[^']*';/, `var VERSION = '${v}';`);
const list = ["'./'"].concat(files.map(f => `'${f}'`));
const lines = []; let line = 'var FILES = [';
for (const item of list) {
  const add = (line.endsWith('[') ? '' : ', ') + item;
  if ((line + add).length > 118) { lines.push(line + ','); line = '  ' + item; } else line += add;
}
lines.push(line + '];');
sw = sw.replace(/var FILES = \[[\s\S]*?\];/, lines.join('\n'));
fs.writeFileSync(swp, sw);
console.log(v);
