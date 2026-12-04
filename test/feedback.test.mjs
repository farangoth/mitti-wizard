// Offline tests: the test-page builder and the feedback report (fictional values only).
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { makeTestPage } from '../build-test.mjs';
import { readDocs, summarise, toMarkdown } from '../feedback-report.mjs';

const LIVE = readFileSync(new URL('../docs/mitti-onboarding-wizard.html', import.meta.url), 'utf8');

test('the live page ships with Feedback mode off', () => {
  assert.equal(LIVE.split('const FEEDBACK_MODE=false;').length - 1, 1);
});
test('the test page is the live page with the flag on and a TEST title, nothing else', () => {
  const t = makeTestPage(LIVE);
  assert.ok(t.includes('const FEEDBACK_MODE=true;') && !t.includes('const FEEDBACK_MODE=false;'));
  assert.ok(t.includes('<title>Onboarding Wizard TEST</title>'));
  assert.equal(t.length - LIVE.length, 'true'.length - 'false'.length + '<title>Onboarding Wizard TEST</title>'.length - '<title>Mitti Onboarding Wizard</title>'.length);
});
test('the builder stops if the flag line is missing', () => {
  assert.throws(() => makeTestPage('<title>Mitti Onboarding Wizard</title>'), /expected one match/);
});
test('the report counts verdicts per rule and ranks the most disputed first', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fb-'));
  const w = (n, d) => writeFileSync(path.join(dir, n + '.json'), JSON.stringify(d));
  w('a1', { rule: 'inactive', title: 'Inactive people', verdict: 'changed', act: 'keepinactive', v: '', label: 'test-A', note: 'we keep leavers' });
  w('a2', { rule: 'inactive', title: 'Inactive people', verdict: 'kept', label: 'test-B' });
  w('b1', { rule: 'allsites', title: 'All-sites access', verdict: 'accepted', label: 'test-A' });
  w('meta', { run: 'x', count: 3 });
  w('wrapped', { id: 'c', data: { rule: 'allsites', title: 'All-sites access', verdict: 'refused', label: 'test-B', note: 'ALL means one region | not all' } });
  const rows = summarise(readDocs(dir));
  assert.equal(rows.length, 2);
  const inactive = rows.find(r => r.rule === 'inactive'), all = rows.find(r => r.rule === 'allsites');
  assert.deepEqual([inactive.kept, inactive.changed, inactive.disagreed, inactive.total], [1, 1, 1, 2]);
  assert.deepEqual([all.accepted, all.refused, all.agreed, all.disagreed], [1, 1, 1, 1]);
  assert.deepEqual(inactive.labels, ['test-A', 'test-B']);
  const md = toMarkdown(rows, '2026-12-04');
  assert.match(md, /Inactive people \(`inactive`\) \| 2 \| 1 \| 0 \| 1 \| 0 \| 1\/2 \| test-A: we keep leavers/);
  assert.ok(!/\| not all/.test(md.split('\n').find(l => l.includes('allsites'))), 'a pipe in a note cannot break the table');
});
test('an empty folder gives an empty table, not an error', () => {
  const dir = mkdtempSync(path.join(tmpdir(), 'fb-'));
  assert.match(toMarkdown(summarise(readDocs(dir)), '2026-12-04'), /no verdicts yet/);
});
