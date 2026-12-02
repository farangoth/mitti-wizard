// Column header detection in 5 languages, run against the wizard's own guessCol (plural forms, accents, combined names).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync('docs/mitti-onboarding-wizard.html', 'utf8');
const norm = html.slice(html.indexOf('function normKey'), html.indexOf('\n', html.indexOf('function normKey')));
const body = html.slice(html.indexOf('const GENERIC_SHEET='), html.indexOf('async function readFile'));
const { guessCol } = new Function(norm + '\n' + body + '\nreturn { guessCol };')();
const as = (h, vals = ['x', 'y', 'z']) => guessCol(h, vals).as;

const CASES = {
  empid: ['MATRICULES', 'Matricule', 'N° matricule', 'Employee ID', 'Employee Numbers', 'Staff ID', 'Matrícula', 'Legajo', 'Nº de empleado', 'Personalnummer', 'Mitarbeiternummer', 'ID Colaborador', 'Número do colaborador', 'DNI', 'Identifiant'],
  first: ['PRENOMS', 'Prénom', 'First name', 'Given names', 'Vorname', 'Primeiro nome', 'Nombre de pila'],
  last: ['Surname', 'Last Names', 'Nom de famille', 'Apellidos', 'Nachname', 'Sobrenome'],
  full: ['Full name', 'Nom complet', 'Nom et prénom', 'Prénom Nom', 'Nombre completo', 'Nombre y apellidos', 'Name und Vorname', 'Nome completo', 'Mitarbeiter'],
  email: ['Email', 'E-mail', 'Courriel', 'Correo electrónico', 'Adresse mail', 'E-Mail-Adresse'],
};
for (const [role, heads] of Object.entries(CASES)) {
  test('headers read as ' + role, () => {
    for (const h of heads) {
      const vals = role === 'email' ? ['a@b.co', 'c@d.fr', 'e@f.de'] : ['Ab', 'Cd', 'Ef', 'Gh'];
      const got = as(h, vals); const ok = role === 'last' || role === 'full' ? ['last', 'full', 'last_or_full'].includes(got) && (role === 'full' ? got !== 'last' || /nom$/i.test(h) : true) : got === role;
      assert.ok(ok, h + ' -> ' + got + ' (wanted ' + role + ')');
    }
  });
}
test('NOMS alone is a last name or full name, never ignored', () => { assert.notEqual(as('NOMS'), 'ignore'); });
test('site, group, role and job headers, plural and multilingual', () => {
  assert.equal(as('SITE D\'INTERVENTION', ['Lyon', 'Paris', 'Lille', 'Nice']), 'site');
  assert.equal(as('Départements', ['RH', 'IT', 'Ops', 'RH']), 'group');
  assert.equal(as('Emplois et qualifications', ['Chef', 'Aide', 'Chef']), 'job');
  assert.equal(as('Standorte', ['Berlin', 'Köln', 'Bonn', 'Ulm']), 'site');
  assert.equal(as('Equipos', ['A', 'B', 'A', 'C']), 'group');
  assert.equal(as('Perfis', ['Admin', 'User', 'Admin']), 'role');
});
test('status and phone stay ignored even in plural', () => { assert.equal(as('Statuses', ['a', 'b', 'c']), 'ignore'); assert.equal(as('Téléphones', ['1', '2', '3']), 'ignore'); });

test('B2: a manager or supervisor email column is never the person\'s email', () => {
  const v = ['boss@acme.com', 'boss@acme.com', 'chief@acme.com'];
  for (const h of ['Manager Email', 'Supervisor E-mail', 'Reports To Email', 'Line manager email', 'Courriel du responsable']) assert.equal(as(h, v), 'ignore', h);
  assert.equal(as('Email', ['a@acme.com', 'b@acme.com', 'c@acme.com']), 'email');
});
