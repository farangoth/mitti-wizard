#!/usr/bin/env node
// Builds the TEST page from the live page: same file, with Feedback mode on.
//   node build-test.mjs <out.html>
// The live page is never changed. Each replacement must apply exactly once, or the build stops.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), 'docs', 'mitti-onboarding-wizard.html');
export const EDITS = [
  ['const FEEDBACK_MODE=false;', 'const FEEDBACK_MODE=true;'],
  ['<title>Mitti Onboarding Wizard</title>', '<title>Onboarding Wizard TEST</title>'],
];
export function makeTestPage(html) {
  let s = html;
  for (const [a, b] of EDITS) {
    const n = s.split(a).length - 1;
    if (n !== 1) throw new Error('build-test: expected one match, found ' + n + ' for: ' + a);
    s = s.replace(a, b);
  }
  return s;
}
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const out = process.argv[2];
  if (!out) { console.error('Usage: node build-test.mjs <out.html>'); process.exit(2); }
  writeFileSync(out, makeTestPage(readFileSync(SRC, 'utf8')));
  console.log('Test page written to ' + out);
}
