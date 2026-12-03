// Runs every browser suite (test/*.e2e.cjs), one after the other, and keeps going after a failure.
//   npm run test:e2e              all suites
//   npm run test:e2e -- inference  only suites whose file name contains "inference"
// Prints one line per suite and a summary; exit code 1 if any suite failed. A new suite is picked up by its name.
import { readdirSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const dir = path.dirname(fileURLToPath(import.meta.url));
const filters = process.argv.slice(2);
const suites = readdirSync(dir).filter(f => f.endsWith('.e2e.cjs')).sort()
  .filter(f => !filters.length || filters.some(x => f.includes(x)));
if (!suites.length) { console.error('No suite matches: ' + filters.join(', ')); process.exit(2); }

const failed = [];
for (const f of suites) {
  const t0 = Date.now();
  const r = spawnSync(process.execPath, [path.join(dir, f)], { cwd: path.resolve(dir, '..'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  const out = (r.stdout || '') + (r.stderr || '');
  const fails = out.split('\n').filter(l => /^FAIL /.test(l));
  const ok = r.status === 0 && !fails.length;
  console.log((ok ? 'ok   ' : 'FAIL ') + f + ' (' + ((Date.now() - t0) / 1000).toFixed(1) + 's)');
  if (!ok) { failed.push(f); fails.forEach(l => console.log('       ' + l.slice(0, 300))); if (!fails.length) console.log(out.split('\n').slice(-8).join('\n')); }
}
console.log('\n' + (suites.length - failed.length) + '/' + suites.length + ' suites passed' + (failed.length ? '; failed: ' + failed.join(', ') : ''));
process.exit(failed.length ? 1 : 0);
