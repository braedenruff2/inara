// Compiles the Java side against android.jar and runs tests/java (plain JVM). Needs ANDROID_JAR (see tools/build-apk.sh).
'use strict';
const { execFileSync } = require('child_process');
const fs = require('fs'), path = require('path'), os = require('os');
const jar = process.env.ANDROID_JAR;
if (!jar || !fs.existsSync(jar)) { console.log('java: SKIPPED (set ANDROID_JAR)'); process.exit(process.env.REQUIRE_ALL ? 1 : 0); }
const root = path.join(__dirname, '..'), out = fs.mkdtempSync(path.join(os.tmpdir(), 'inara-java-'));
const src = [];
(function walk(d) { for (const f of fs.readdirSync(d)) { const p = path.join(d, f); if (fs.statSync(p).isDirectory()) walk(p); else if (f.endsWith('.java')) src.push(p); } })(path.join(root, 'android', 'src'));
src.push(path.join(root, 'tests', 'java', 'app', 'inara', 'JavaTest.java'));
// R.java stand-in (aapt2 makes the real one when building the APK)
const r = path.join(out, 'R.java');
fs.writeFileSync(r, 'package app.inara; public final class R { public static final class drawable { public static final int ic_note = 0; } }');
src.push(r);
execFileSync('javac', ['-nowarn', '-encoding', 'UTF-8', '-source', '8', '-target', '8', '-cp', jar, '-d', out].concat(src), { stdio: ['ignore', 'ignore', 'inherit'] });
const res = execFileSync('java', ['-cp', out + path.delimiter + jar, 'app.inara.JavaTest'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] });
process.stdout.write(res);
