// The shared name matcher (sites, groups, roles): typo / accent / translation / abbreviation match, a different whole word never does.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const src = html.slice(html.indexOf('function normKey'), html.indexOf('/* ========================================================================\n   State'));
const { sim, nameRel, cluster, siteRel } = new Function(src + '\nreturn { sim, nameRel, cluster, siteRel };')();
const yes = [['Sales Ops', 'Sales Operations'], ['Sales Manager', 'Sales Managers'], ['Maintenance', 'Maintenence'], ['Qualité', 'Quality'], ['Équipe Nord', 'Team North'], ['Sécurité', 'Safety'], ['Ventes Ops', 'Sales Operations'], ['Mantenimiento', 'Maintenance'], ['Warehouse', 'Entrepôt'], ['Customer Support', 'Clients Support'], ['HR', 'RH'], ['Department of Finance', 'Finance Department']];
const no = [['Sales Ops', 'Sales Managers'], ['Depot 1', 'Depot 2'], ['Zone A', 'Zone B'], ['Lyon Nord', 'Lyon Sud'], ['Quality', 'Quantity'], ['HR Managers', 'HR Operations'], ['Maintenance Team', 'Maintenance'], ['North', 'South'], ['Finance', 'Financial Controllers'], ['Safety Officers', 'Safety Managers'], ['Region 1', 'Region 11']];
test('names that are the same concept reach the proposal threshold (0.72)', () => { for (const [a, b] of yes) assert.ok(sim(a, b) >= 0.72, a + ' ~ ' + b + ' = ' + sim(a, b)); });
test('typos and plurals are merged for you (0.85 or more); translations and abbreviations are proposed', () => { assert.ok(sim('Sales Manager', 'Sales Managers') >= 0.85); assert.ok(sim('Maintenance', 'Maintenence') >= 0.85); const t = sim('Sales Ops', 'Sales Operations'); assert.ok(t >= 0.72 && t < 0.85, String(t)); });
test('different categories never reach the proposal threshold (0.72)', () => { for (const [a, b] of no) assert.ok(sim(a, b) < 0.72, a + ' != ' + b + ' = ' + sim(a, b)); });
test('Sales Ops is Sales Operations, not Sales Managers', () => { assert.ok(nameRel('Sales Ops', 'Sales Operations')); assert.equal(nameRel('Sales Ops', 'Sales Managers'), null); });
test('cluster merges only real variants', () => {
  const { map, issues } = cluster([{ v: 'Sales Operations', count: 5 }, { v: 'Sales Ops', count: 2 }, { v: 'Sales Managers', count: 4 }, { v: 'Sales Manager', count: 1 }], 0.72);
  assert.equal(map['Sales Manager'], 'Sales Managers'); assert.equal(map['Sales Managers'], 'Sales Managers'); assert.equal(issues.length, 2);
  assert.ok(issues.find((i) => i.from === 'Sales Ops' && i.to === 'Sales Operations' && i.sim < 0.85), 'Sales Ops is proposed, not auto-merged'); assert.ok(!issues.some((i) => /Managers?$/.test(i.to) && i.from === 'Sales Ops'));
});
test('sites: a generic or legal word at the end of a place name is the same place; a different word is not', () => {
  for (const [a, b] of [['Pottstown', 'Pottstown, PA'], ['Cardiff', 'Cardiff Plant'], ['Springfield', 'Springfield SC'], ['Acme GmbH', 'Acme']]) assert.ok(siteRel(a, b), a + ' ~ ' + b);
  for (const [a, b] of [['UK', 'UK Field Rail'], ['Brazil', 'Brazil Fields'], ['Depot', 'Depot North'], ['Leeds', 'Leeds Hull']]) assert.equal(siteRel(a, b), null, a + ' != ' + b);
  const { issues } = cluster([{ v: 'Pottstown', count: 5 }, { v: 'Pottstown, PA', count: 2 }], 0.72, { generic: true }); assert.equal(issues.length, 1);
  assert.equal(sim('Pottstown', 'Pottstown, PA'), 0, 'groups and roles are not affected');
});

test('gender and language pairs are one role (FR EN ES PT DE); a different role never matches', () => {
  for (const [a, b] of [['Vendeur', 'Vendeuse'], ['Vendeuse', 'Vendedora'], ['Verkäuferin', 'Vendeur'], ['Salesperson', 'Vendedor'], ['Directeur', 'Directrice'], ['Technicienne', 'Technician'], ['Mécanicienne', 'Mechaniker'], ['Ouvrière', 'Operario'], ['Employée', 'Mitarbeiterin'], ['Gérant', 'Responsable'], ['Kassiererin', 'Caissière'], ['Enfermeira', 'Infirmière'], ['Responsable de magasin', 'Store Manager']]) assert.ok(sim(a, b) >= 0.72, a + ' ~ ' + b + ' = ' + sim(a, b));
  for (const [a, b] of [['Vendeur', 'Directeur'], ['Ouvrier', 'Technicien'], ['Caissier', 'Comptable'], ['Employé', 'Responsable']]) assert.ok(sim(a, b) < 0.72, a + ' != ' + b + ' = ' + sim(a, b));
});
test('B9: one letter apart with both spellings common = two names, proposed and never merged by default; a rare typo still merges', () => {
  const c = cluster([{ v: 'Oak Hill', count: 12 }, { v: 'Oak Hall', count: 9 }, { v: 'Park Place', count: 6 }, { v: 'Mark Place', count: 5 }], 0.72);
  assert.equal(c.issues.length, 2); for (const i of c.issues) assert.ok(i.sim >= 0.72 && i.sim < 0.85, i.from + ' ' + i.sim);
  const typo = cluster([{ v: 'Maintenance', count: 12 }, { v: 'Maintenence', count: 1 }], 0.72);
  assert.equal(typo.issues.length, 1); assert.ok(typo.issues[0].sim >= 0.85, 'a rare typo is still merged for you');
});
