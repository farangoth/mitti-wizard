// Cleaning rules that are pure functions: generic site endings, initials, email checks, seat words, people name similarity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const src = html.slice(html.indexOf('function normKey'), html.indexOf('/* ========================================================================\n   State'));
const { sim, nameRel, cluster, emailChecks, isSeatWord, nameLike, osa } = new Function('const GROUP_MAX=30;' + src + '\nreturn { sim, nameRel, cluster, emailChecks, isSeatWord, nameLike, osa };')();

test('A1: "Leeds Office" is proposed as "Leeds" (0.8, never automatic); two buildings in one place are not', () => {
  const { issues, map } = cluster([{ v: 'Leeds', count: 5 }, { v: 'Leeds Office', count: 2 }], 0.72, { generic: true });
  assert.equal(issues.length, 1); assert.equal(issues[0].to, 'Leeds'); assert.ok(issues[0].sim >= 0.72 && issues[0].sim < 0.85, String(issues[0].sim)); assert.equal(map['Leeds Office'], 'Leeds');
  const two = cluster([{ v: 'Leeds Depot', count: 3 }, { v: 'Leeds Office', count: 3 }], 0.72, { generic: true });
  assert.equal(two.issues.length, 0, 'Leeds Depot and Leeds Office stay two sites');
  const off = cluster([{ v: 'Leeds', count: 5 }, { v: 'Leeds Office', count: 2 }], 0.72);
  assert.equal(off.issues.length, 0, 'without the option nothing changes (groups and roles)');
});
test('A5: initials and extra translations are proposals; different words never match', () => {
  for (const [a, b] of [['HSE', 'Health Safety and Environment'], ['HR', 'Human Resources'], ['IT', 'Information Technology'], ['Assistant Manager', 'Asst Manager'], ['Sr Operator', 'Senior Operator'], ['Chauffeur', 'Driver'], ['Infirmière', 'Nurse']]) {
    assert.ok(nameRel(a, b), a + ' ~ ' + b); assert.ok(sim(a, b) >= 0.72 && sim(a, b) < 0.9, a + ' ~ ' + b + ' ' + sim(a, b));
  }
  for (const [a, b] of [['GT Sales', 'PT Sales'], ['HSE', 'Health Safety'], ['Senior Operator', 'Junior Operator']]) assert.equal(nameRel(a, b), null, a + ' != ' + b);
});
test('A5: an initials match can be a coincidence ("HR" / "Hot Rolling"), so it stays below the automatic threshold (0.85)', () => {
  assert.ok(sim('HR', 'Hot Rolling') < 0.85);
});
test('A3b: real personal domains of UK, FR, US, AU, DE, PT and ES are never called typos', () => {
  const real = ['a@hotmail.co.uk','b@yahoo.co.uk','c@btinternet.com','d@sfr.fr','e@laposte.net','f@comcast.net','g@bigpond.com','h@t-online.de','i@gmx.net','j@sapo.pt','k@hotmail.es','l@telefonica.net','m@googlemail.com'];
  assert.deepEqual(emailChecks(real).items, {});
  assert.equal(emailChecks(['y@gmial.com']).items['y@gmial.com'].propose, 'y@gmail.com', 'a real typo is still shown');
});
test('A3: a rare typo of the company domain is fixed, a bigger one is only proposed, free-provider typos are proposed', () => {
  const ok = Array.from({ length: 30 }, (_, i) => 'p' + i + '@acme.com');
  const r = emailChecks([...ok, 'x@acme.cmo', 'y@gmial.com', 'z@acme.com']);
  assert.equal(r.dominant, 'acme.com'); assert.equal(r.items['x@acme.cmo'].fix, 'x@acme.com'); assert.equal(r.items['y@gmial.com'].propose, 'y@gmail.com'); assert.equal(r.items['z@acme.com'], undefined);
  const sub = emailChecks([...ok, ...Array.from({ length: 5 }, (_, i) => 's' + i + '@acme-us.com'), ...Array.from({ length: 3 }, (_, i) => 'u' + i + '@acme-uk.com')]);
  assert.ok(sub.items['u0@acme-uk.com'] === undefined || sub.items['u0@acme-uk.com'].propose, 'a subsidiary domain is never fixed automatically');
  assert.ok(!Object.values(sub.items).some((x) => x.fix));
  assert.equal(emailChecks(['a@b.co', 'c@d.fr']).dominant, null, 'no dominant domain without 3 addresses');
  assert.equal(osa('acme.cmo', 'acme.com'), 1);
});
test('A6: seat names are not groups, real titles are', () => {
  for (const v of ['Basic', 'Full', 'Lite', 'Guest', 'Collaborator', 'Premium', 'Full seat', 'Seat']) assert.ok(isSeatWord(v), v);
  for (const v of ['Full Stack Developer', 'Basic Operator', 'Guest Services Manager', 'Light Vehicle Driver']) assert.ok(!isSeatWord(v), v);
});
test('A2: name similarity for duplicate people', () => {
  assert.ok(nameLike('Marie Dupont', 'Marie Dupond') >= 0.9); assert.ok(nameLike('Marie Dupont', 'Pierre Martin') < 0.6); assert.equal(nameLike('José Núñez', 'Jose Nunez'), 1);
});
test('B3: site kinds from built-in lists (EN, FR, ES, DE); one level that mixes kinds is flagged, a level of unknown places is one type', async () => {
  const { siteKind, levelKinds, roleHint } = new Function('const GROUP_MAX=30;' + src + '\nreturn { siteKind, levelKinds, roleHint };')();
  for (const [n, k] of [['France', 'country'], ['Allemagne', 'country'], ['España', 'country'], ['Österreich', 'country'], ['United Kingdom', 'country'], ['The Netherlands', 'country'], ['EMEA', 'continent'], ['Europe', 'continent'], ['Amérique du Nord', 'continent'], ['HSE', 'team'], ['Finance Team', 'team'], ['Leeds', 'place'], ['Depot 9', 'place'], ['PL - Ruda', 'place'], ['PL - France', 'country']]) assert.equal(siteKind(n), k, n);
  const r = levelKinds({ 1: ['France', 'Spain', 'Germany'], 2: ['Leeds', 'Hull', 'Bay 1'], 3: ['France', 'Spain', 'Leeds'], 4: ['Finance', 'HR', 'Leeds'] });
  assert.equal(r.find((x) => x.level === 1).consistent, true); assert.equal(r.find((x) => x.level === 2).consistent, true, 'unknown places are one type');
  const l3 = r.find((x) => x.level === 3); assert.equal(l3.consistent, false); assert.deepEqual(l3.outliers, ['Leeds']); assert.match(l3.note, /mixes countries and places/);
  assert.equal(r.find((x) => x.level === 4).consistent, false, 'two teams and a place');
});
test('A14: a role hint comes from the job title; it is a hint only', async () => {
  const { roleHint } = new Function('const GROUP_MAX=30;' + src + '\nreturn { roleHint };')();
  assert.equal(roleHint('Site Manager').role, 'Lead'); assert.equal(roleHint('Responsable qualité').role, 'Lead'); assert.equal(roleHint('Chef de partie'), null); assert.equal(roleHint('Contractor').role, 'Guest'); assert.equal(roleHint('Sous-traitant').role, 'Guest'); assert.equal(roleHint('IT Administrator').role, 'Admin'); assert.equal(roleHint('Forklift Operator'), null); assert.equal(roleHint(''), null);
  assert.match(roleHint('IT Administrator').text, /Never set for you/); assert.match(roleHint('Director').text, /paid seat/);
});
