// Pure checks of the decision ledger: what a call said against what the file contains.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const src = html.slice(html.indexOf('const LEDGER_TOPICS'), html.indexOf('/* ========================================================================\n   State'));
const { ledgerChecks, ledgerFileRows } = new Function(src + '\nreturn { ledgerChecks, ledgerFileRows };')();
const F = { sites: 12, leaves: 9, groups: 4, users: 200, emailless: 0, groupSource: 'teams', mode: 'new', allowRestructure: false, moveUsers: false };
const row = (kind, value, extra = {}) => ({ id: kind + value, topic: 'x', kind, value, statement: 's', status: 'proposed', ...extra });

test('counts: a gap above 25% and 3 items is a conflict; a small gap is not', () => {
  assert.equal(ledgerChecks([row('siteCount', '3')], F).length, 1);
  assert.match(ledgerChecks([row('siteCount', '3')], F)[0].text, /3 sites.*12/);
  assert.equal(ledgerChecks([row('siteCount', '11')], F).length, 0);
  assert.equal(ledgerChecks([row('siteCount', '2')], { ...F, sites: 3 }).length, 0, 'a difference of 1 is noise');
  assert.equal(ledgerChecks([row('userCount', '1000')], F).length, 1);
  assert.equal(ledgerChecks([row('userCount', '190')], F).length, 0);
  assert.equal(ledgerChecks([row('groupCount', '20')], F).length, 1);
});
test('email-less: the call and the file must agree', () => {
  assert.equal(ledgerChecks([row('emailless', 'yes')], F).length, 1);
  assert.equal(ledgerChecks([row('emailless', 'no')], { ...F, emailless: 5 }).length, 1);
  assert.equal(ledgerChecks([row('emailless', 'yes')], { ...F, emailless: 5 }).length, 0);
});
test('groups source: teams vs jobs and "no groups" are conflicts; both is not', () => {
  assert.equal(ledgerChecks([row('groupsFrom', 'jobs')], F).length, 1);
  assert.equal(ledgerChecks([row('groupsFrom', 'teams')], F).length, 0);
  assert.equal(ledgerChecks([row('groupsFrom', 'none')], F).length, 1);
  assert.equal(ledgerChecks([row('groupsFrom', 'both')], F).length, 0);
});
test('migration: restructure and replace need the account and the optional step', () => {
  assert.equal(ledgerChecks([row('migration', 'add')], F).length, 0);
  assert.equal(ledgerChecks([row('migration', 'restructure')], F).length, 1, 'no existing structure');
  const M = { ...F, mode: 'migration' };
  assert.match(ledgerChecks([row('migration', 'restructure')], M)[0].text, /optional step is off/);
  assert.equal(ledgerChecks([row('migration', 'restructure')], { ...M, allowRestructure: true }).length, 0);
  assert.equal(ledgerChecks([row('migration', 'replace')], { ...M, moveUsers: true }).length, 0);
});
test('rejected rows and free-text rows never conflict; file rows describe the plan', () => {
  assert.equal(ledgerChecks([row('siteCount', '3', { status: 'rejected' }), row('none', 'whatever')], F).length, 0);
  const t = ledgerFileRows({ ...F, emailless: 3 }).map((r) => r.statement).join('|');
  assert.match(t, /12 sites/); assert.match(t, /3 without email/);
});
