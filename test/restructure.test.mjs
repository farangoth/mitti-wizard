// The restructure helper: what to rename, move, create and retire so an existing account matches a new structure.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const src = html.slice(html.indexOf('function planSiteRestructure'), html.indexOf('/* ========================================================================\n   State'));
const { planSiteRestructure } = new Function(src + '\nreturn { planSiteRestructure };')();
const lev = (a, b) => { const m = a.length, n = b.length; let p = Array.from({ length: n + 1 }, (_, i) => i); for (let i = 1; i <= m; i++) { const c = [i]; for (let j = 1; j <= n; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[n]; };
const sim = (a, b) => { a = a.toLowerCase(); b = b.toLowerCase(); return a === b ? 1 : 1 - lev(a, b) / Math.max(a.length, b.length); };
const E = (id, path, level, members = 0) => ({ id, name: path[path.length - 1], path, level, members });
const T = (path, level) => ({ path, level });

test('same structure: nothing to do', () => {
  const r = planSiteRestructure([E('a', ['UK'], 1), E('b', ['UK', 'Leeds'], 2)], [T(['UK'], 1), T(['UK', 'Leeds'], 2)], { sim });
  assert.equal(r.keep, 2); assert.equal(r.renames.length + r.moves.length + r.creates.length + r.retire.length, 0);
});
test('a site renamed in place is a rename, not a new site and an old one', () => {
  const r = planSiteRestructure([E('a', ['UK'], 1), E('b', ['UK', 'Leeds Depot'], 5, 12)], [T(['UK'], 1), T(['UK', 'Leeds Depots'], 5)], { sim });
  assert.deepEqual(r.renames.map((x) => [x.id, x.name]), [['b', 'Leeds Depots']]); assert.equal(r.creates.length, 0); assert.equal(r.retire.length, 0);
});
test('regrouping: a bottom site moves to another parent on the level above, with its parent created first', () => {
  const ex = [E('uk', ['UK'], 1), E('n', ['UK', 'North'], 2), E('l', ['UK', 'North', 'Leeds'], 3)];
  const r = planSiteRestructure(ex, [T(['UK'], 1), T(['UK', 'North'], 2), T(['UK', 'Yorkshire'], 2), T(['UK', 'Yorkshire', 'Leeds'], 3)], { sim });
  assert.equal(r.moves.length, 1); assert.deepEqual(r.moves[0].newParentPath, ['UK', 'Yorkshire']); assert.equal(r.moves[0].newParentId, '');
  assert.deepEqual(r.creates.map((c) => c.path.join('>')), ['UK>Yorkshire']);
  assert.equal(r.retire.length, 0, 'North is still in the target');
});
test('moving a parent moves what is below it: the children are kept, not moved again', () => {
  const ex = [E('uk', ['UK'], 1), E('n', ['UK', 'North'], 2), E('l', ['UK', 'North', 'Leeds'], 3), E('s', ['UK', 'South'], 2)];
  const r = planSiteRestructure(ex, [T(['UK'], 1), T(['UK', 'South'], 2), T(['UK', 'South', 'North'], 3), T(['UK', 'South', 'North', 'Leeds'], 4)], { sim });
  assert.ok(r.blocked.length >= 1, 'North cannot go from level 2 to level 3');
  assert.ok(r.retire.some((x) => x.id === 'n'));
});
test('a site cannot change level: it is retired and a new one is created', () => {
  const r = planSiteRestructure([E('h', ['Hull'], 3, 5)], [T(['UK'], 1), T(['UK', 'Humber'], 2), T(['UK', 'Humber', 'Hull'], 3), T(['UK', 'Humber', 'Hull', 'Hull'], 4), T(['UK', 'Humber', 'Hull', 'Hull', 'Hull'], 5)], { sim });
  assert.equal(r.moves.length, 1, 'same level 3 as in the target: it can move under a new parent');
  assert.equal(r.blocked.length, 0);
  const r2 = planSiteRestructure([E('h', ['Hull'], 3, 5)], [T(['Hull'], 5)], { sim });
  assert.equal(r2.blocked[0].wantLevel, 5); assert.equal(r2.retire[0].members, 5); assert.match(r2.retire[0].reason, /level cannot change/); assert.equal(r2.creates.length, 1);
});
test('a branch that ends above level 5 is padded with same-name sites, flagged as padding', () => {
  const r = planSiteRestructure([], [T(['UK'], 1), T(['UK', 'Leeds'], 4), T(['UK', 'Leeds', 'Leeds'], 5)], { sim });
  assert.deepEqual(r.creates.map((c) => c.pad), [false, false, true]);
});
test('sites missing from the new structure are listed to empty, never deleted', () => {
  const r = planSiteRestructure([E('o', ['Old depot'], 5, 3), E('k', ['Keep'], 5)], [T(['Keep'], 5)], { sim });
  assert.deepEqual(r.retire.map((x) => [x.id, x.members, x.reason]), [['o', 3, 'Not in the new structure']]); assert.equal(r.keep, 1);
});
