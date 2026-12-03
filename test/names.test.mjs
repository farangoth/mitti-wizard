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

test('B16: the plan text is cut into pieces that join back exactly and never split an emoji', () => {
  const html2 = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
  const a = html2.indexOf('function chunkPlanText'); const { chunkPlanText } = new Function(html2.slice(a, html2.indexOf('\n', a)) + '\nreturn { chunkPlanText };')();
  const s = ('ab' + '😀' + 'é').repeat(1000);
  for (const ch of [3, 4, 5, 7, 90000]) { const parts = chunkPlanText(s, ch); assert.equal(parts.join(''), s); for (const p of parts) assert.ok(!/[\uD800-\uDBFF]$/.test(p) && !/^[\uDC00-\uDFFF]/.test(p), 'no split pair at size ' + ch); }
  assert.deepEqual(chunkPlanText(''), ['']);
  const big = JSON.stringify({ users: Array.from({ length: 15000 }, (_, i) => ({ email: 'u' + i + '@acme.com', name: 'Нина Иванова', sites: ['Россия > Москва > Склад ' + (i % 50)] })) });
  const worst = Math.max(...chunkPlanText(big).map((p) => Buffer.byteLength(JSON.stringify({ i: 99, text: p }))));
  assert.ok(worst < 200 * 1024, 'worst Cyrillic piece ' + worst + ' bytes stays well under 256 KiB');
});
