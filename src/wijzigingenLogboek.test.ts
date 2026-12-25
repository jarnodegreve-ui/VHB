// @vitest-environment node
import { expect, it, vi } from 'vitest';
import type { AppUser } from '../api/_lib/types';
import {
  diffDiversionChanges, diffUpdateChanges, diffUserChanges,
  summarizeDiversionChanges, summarizeTokens, summarizeUpdateChanges, summarizeUserChanges,
} from '../api/_lib/storage';

vi.mock('../api/_lib/db.js', () => ({ db: null, supabaseAdmin: null }));

const gebruiker: AppUser = { id: 'a', name: 'Proef A', role: 'chauffeur', employeeId: 'test-a' };
const ander = { ...gebruiker, id: 'b', name: 'Proef B', employeeId: 'test-b', isActive: true };
const zonder = 'geen details';
const samenvatting = (rol = zonder, status = zonder) =>
  'toegevoegd: geen details · verwijderd: geen details · rolwijzigingen: ' + rol + ' · statuswijzigingen: ' + status;

it.each([
  [{}, { name: 'Proef C' }, 'naam: Proef A→Proef C'],
  [{}, { email: 'proef@example.invalid' }, 'email'],
  [{}, { role: 'planner' }, 'rol: chauffeur→planner'],
  [{}, { ookTechnieker: true }, 'ook technieker: uit→aan'],
  [{ ookTechnieker: true }, {}, 'ook technieker: aan→uit'],
  [{}, { verlofBudget: 0 }, 'verlofBudget: standaard→0'],
  [{ verlofBudget: 23 }, {}, 'verlofBudget: 23→standaard'],
  [{}, { verlofBudgetten: { 2027: 22 } }, 'verlofbudget per jaar: geen→2027: 22'],
  [{ verlofBudgetten: { 2027: 24 } }, {}, 'verlofbudget per jaar: 2027: 24→geen'],
] as const)('noemt alleen het gewijzigde veld van de juiste gebruiker (%s naar %s)', (oud, nieuw, tekst) => {
  const uit = diffUserChanges([{ ...gebruiker, ...oud }, ander], [ander, { ...gebruiker, ...nieuw }]);
  expect(uit.changed.map(r => [r.user.id, r.fields])).toEqual([['a', [tekst]]]);
});

it('spaties rond het bewaarde telefoonnummer leveren geen logregel op', () => {
  const voor = { ...gebruiker, phone: ' 000 00 00 00 ' };
  const na = { ...gebruiker, phone: '000 00 00 00' };
  expect(diffUserChanges([voor], [na]).changed).toEqual([]);
});

it('noemt een rolwijziging ook zonder statuswijziging', () => {
  expect(summarizeUserChanges([gebruiker, ander], [ander, { ...gebruiker, role: 'planner' }]))
    .toBe(samenvatting('Proef A chauffeur->planner'));
});

it.each([
  [undefined, false, 'actief', 'inactief'],
  [true, false, 'actief', 'inactief'],
  [false, true, 'inactief', 'actief'],
] as const)('meldt status %s naar %s in het overzicht en bij de gebruiker', (oud, nieuw, van, tot) => {
  const voor = [{ ...gebruiker, isActive: oud }, ander];
  const na = [ander, { ...gebruiker, isActive: nieuw }];
  expect(summarizeUserChanges(voor, na)).toBe(samenvatting(zonder, 'Proef A ' + van + '->' + tot));
  expect(diffUserChanges(voor, na).changed.map(r => r.fields)).toEqual([['status: ' + van + '→' + tot]]);
});

it('een ontbrekende status bij een actieve gebruiker geeft geen wijziging', () => {
  const na = [{ ...gebruiker, isActive: true }];
  expect(diffUserChanges([gebruiker], na).changed).toEqual([]);
  expect(summarizeUserChanges([gebruiker], na)).toBe(samenvatting());
});

it.each([[4, ''], [5, ' +1']] as const)('toont bij %i nieuwe gebruikers maximaal vier namen', (aantal, rest) => {
  const nieuw = ['A', 'B', 'C', 'D', 'E'].slice(0, aantal).map(id => ({
    ...gebruiker, id, employeeId: id, name: 'Proef ' + id,
  }));
  expect(summarizeUserChanges([], nieuw)).toBe('toegevoegd: Proef A, Proef B, Proef C, Proef D' + rest
    + ' · verwijderd: geen details · rolwijzigingen: geen details · statuswijzigingen: geen details');
});

it('telt een dubbele naam maar één keer, ook bij het aantal weggelaten namen', () => {
  expect(summarizeTokens(['Proef A', 'Proef A', 'Proef B', 'Proef C', 'Proef C'], 2))
    .toBe('Proef A, Proef B +1');
});

const gewijzigd = (titel: string) => 'toegevoegd: geen details · verwijderd: geen details · gewijzigd: ' + titel;
const bericht = { id: 'u', title: 'Proefbericht', content: 'Start', category: 'algemeen', isUrgent: false };
it.each([
  { title: 'Ander bericht' }, { content: 'Einde' }, { category: 'planning' }, { isUrgent: true },
])('ziet één gewijzigd veld van een update in beide logregels (%j)', veld => {
  const nieuw = { ...bericht, ...veld };
  const gelijk = { ...bericht, id: 'v', title: 'Ongewijzigd' };
  const voor = [bericht, gelijk];
  const na = [gelijk, nieuw];
  expect(diffUpdateChanges(voor, na)).toEqual({ added: [], removed: [], changed: [nieuw] });
  expect(summarizeUpdateChanges(voor, na)).toBe(gewijzigd(nieuw.title));
});

const omleiding = {
  id: 'o', title: 'Proefrit', description: 'Omweg', startDate: '2027-01-03', endDate: '2027-01-06',
  line: '71', location: 'Proefplein', bijlagen: [{ slot: 1, filename: 'plan.pdf', url: 'oud' }],
};
it.each([
  { title: 'Nieuwe rit' }, { description: 'Langere weg' }, { startDate: '2027-01-04' }, { endDate: '2027-01-08' },
])('ziet één gewijzigd veld van een omleiding in beide logregels (%j)', veld => {
  const nieuw = { ...omleiding, ...veld };
  const gelijk = { ...omleiding, id: 'p', title: 'Ongewijzigd' };
  const voor = [omleiding, gelijk];
  const na = [gelijk, nieuw];
  expect(diffDiversionChanges(voor, na)).toEqual({ added: [], removed: [], changed: [nieuw] });
  expect(summarizeDiversionChanges(voor, na)).toBe(gewijzigd(nieuw.title));
});

it.each([
  { line: '72' }, { location: 'Teststraat' },
  { bijlagen: [{ slot: 2, filename: 'plan.pdf' }] }, { bijlagen: [{ slot: 1, filename: 'kaart.pdf' }] },
])('de afzonderlijke omleiding vermeldt ook wijzigingen aan lijn, plaats en bijlage (%j)', veld => {
  const nieuw = { ...omleiding, ...veld };
  expect(diffDiversionChanges([omleiding], [nieuw]).changed).toEqual([nieuw]);
});

it('een vernieuwde link naar dezelfde bijlage geeft geen wijziging', () => {
  const nieuw = { ...omleiding, bijlagen: [{ ...omleiding.bijlagen[0], url: 'nieuw' }] };
  expect(diffDiversionChanges([omleiding], [nieuw]).changed).toEqual([]);
});
