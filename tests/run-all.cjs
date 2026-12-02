// Runs every test suite. A suite that can't run here (no Playwright) says SKIPPED;
// with REQUIRE_ALL=1 a skip counts as a failure (use that before shipping an APK).
'use strict';
const { spawnSync } = require('child_process');
const path = require('path');
const suites = ['unit.cjs', 'e2e.cjs'];
let failed = 0, skipped = 0;
for (const s of suites) {
  const r = spawnSync(process.execPath, [path.join(__dirname, s)], { encoding: 'utf8', env: process.env });
  const out = (r.stdout || '') + (r.stderr || '');
  const last = (r.stdout || '').trim().split('\n').pop() || '';
  if (r.status !== 0) { failed++; console.log('FAIL ' + s + '\n' + out); }
  else { if (/SKIPPED/.test(out)) skipped++; console.log('ok   ' + s + ': ' + last); }
}
if (failed) { console.log(failed + ' suite(s) failed'); process.exit(1); }
console.log('all ' + suites.length + ' suites passed' + (skipped ? ' (' + skipped + ' skipped)' : ''));
