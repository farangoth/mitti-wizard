// cleanName: the numbers it removes are reported (so the page can keep two places apart), and long names are cut at a word.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const src = html.slice(html.indexOf('const ID_RES'), html.indexOf('function normKey'));
const { cleanName } = new Function(src + '\nreturn { cleanName };')();

test('B3: removed numbers and counters are reported, and opts.keep leaves them in', () => {
  assert.equal(cleanName('Store 1042').name, 'Store'); assert.deepEqual(cleanName('Store 1042').dropped, ['1042']);
  assert.equal(cleanName('Warehouse (2)').name, 'Warehouse'); assert.deepEqual(cleanName('Warehouse (2)').dropped, ['(2)']);
  assert.equal(cleanName('Store 1042', { keep: true }).name, 'Store 1042');
  assert.equal(cleanName('Warehouse (2)', { keep: true }).name, 'Warehouse (2)');
  assert.deepEqual(cleanName('Leeds').dropped, []);
});
test('B8: a long role name is cut at a word, within 36 characters; a suffix keeps two cut names apart', () => {
  const a = cleanName('Regional Operations Manager (North West)', { max: 36 }).name, b = cleanName('Regional Operations Manager (North East)', { max: 36 }).name;
  assert.ok(a.length <= 36); assert.equal(a, b, 'both cut to the same text, so the page numbers them');
  const c = cleanName('Regional Operations Manager (North East)', { max: 36, suffix: ' 2' }).name;
  assert.ok(c.length <= 36 && c.endsWith(' 2') && c !== a, c);
  const full = 'Regional Operations Manager (North West)'; assert.ok(full.startsWith(a) && full[a.length] === ' ', 'cut at a word boundary: ' + a);
});
