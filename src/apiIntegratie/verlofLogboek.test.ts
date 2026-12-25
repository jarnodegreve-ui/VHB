// @vitest-environment node
import { api, mem } from './harnas';
import { expect, it, vi } from 'vitest';

const zet = (wat: string, body: unknown) => api('PUT', '/api/verlof/' + wat, { token: 'tok-admin', body });
const lijst = (body: unknown, token = 'tok-planner') => api('POST', '/api/leave', { token, body });
const logboek = () => mem.activity.filter(r => r.domain === 'leave').map(r => [r.action, r.message]);

it('alleen de echte sluiting en heropening komen in het logboek', async () => {
  for (const dicht of [true, true, false, false]) {
    const res = await zet('toegang', { dicht });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ dicht });
  }
  expect(logboek()).toEqual([
    ['Verlof dichtgezet voor chauffeurs en techniekers',
      'Zij zien op het verlofscherm alleen een melding en kunnen niets aanvragen, intrekken of inkijken. Planning en beheer werken door.'],
    ['Verlof opengezet voor chauffeurs en techniekers',
      'Zij kunnen weer verlof aanvragen en hun aanvragen, saldo en de bezetting bekijken.'],
  ]);
});

const mei = { id: 'm', naam: 'Mei', van: '2026-05-01', tot: '2026-05-03', max: 1 };
const juni = { id: 'j', naam: 'Juni', van: '2026-06-02', tot: '2026-06-04', max: 3 };

it.each([
  { periodes: [], tekst: 'geen uitzonderingsperiodes' },
  { periodes: [mei], tekst: '1 uitzonderingsperiode: Mei (1)' },
  { periodes: [juni, mei], tekst: '2 uitzonderingsperiodes: Mei (1), Juni (3)' },
])('het logboek vermeldt de limiet en $tekst', async ({ periodes, tekst }) => {
  expect((await zet('limieten', { standaard: 2, periodes })).status).toBe(200);
  expect(logboek()).toEqual([['Verloflimieten aangepast', 'Standaard 2 tegelijk vrij, ' + tekst + '.']]);
});

const brug = { id: 'b', naam: 'Brugdag', datum: '2026-05-15' };
const sluit = { id: 's', naam: 'Sluiting', datum: '2026-12-24' };

it.each([
  { extra: [], tekst: 'Geen extra vrije dagen meer naast de wettelijke feestdagen.' },
  { extra: [brug], tekst: '1 extra vrije dag: Brugdag (2026-05-15).' },
  { extra: [sluit, brug], tekst: '2 extra vrije dagen: Brugdag (2026-05-15), Sluiting (2026-12-24).' },
])('extra vrije dagen in het logboek ($tekst)', async ({ extra, tekst }) => {
  expect((await zet('feestdagen', { extra })).status).toBe(200);
  expect(logboek()).toEqual([['Extra vrije dagen aangepast', tekst]]);
});

const een = ['Verlof ingetrokken', '1 verlofaanvraag ingetrokken/verwijderd.'];
const twee = ['Verlof ingetrokken', '2 verlofaanvragen ingetrokken/verwijderd.'];
const eenZiek = ['Ziekmelding verwijderd', '1 ziekmelding verwijderd.'];
const tweeZiek = ['Ziekmelding verwijderd', '2 ziekmeldingen verwijderd.'];

it.each([
  { verlof: 1, ziek: 0, regels: [een] },
  { verlof: 2, ziek: 0, regels: [twee] },
  { verlof: 0, ziek: 2, regels: [tweeZiek] },
  { verlof: 2, ziek: 1, regels: [twee, eenZiek] },
  { verlof: 1, ziek: 2, regels: [een, tweeZiek] },
])('apart geteld bij verwijderen ($verlof verlof, $ziek ziek)', async ({ verlof, ziek, regels }) => {
  const basis = mem.leave[0];
  mem.leave = Array.from({ length: verlof + ziek }, (_, i) => ({
    ...basis, id: 'rij-' + i, userId: String(i + 2),
    type: i < verlof ? 'betaald_verlof' : 'ziekte', status: i < verlof ? 'pending' : 'approved',
  }));
  expect((await lijst([])).status).toBe(200);
  expect(mem.leave).toEqual([]);
  expect(logboek()).toEqual(regels);
});

it('opnieuw bewaren trekt een ziekmelding geen tweede keer in', async () => {
  Object.assign(mem.leave[0], { type: 'ziekte', status: 'cancelled' });
  expect((await lijst(mem.leave)).status).toBe(200);
  expect(logboek()).toEqual([]);
});

it('een open aanvraag van de planner is geen meteen goedgekeurde registratie', async () => {
  const nieuw = { ...mem.leave[0], id: 'nieuw', startDate: '2026-09-10', endDate: '2026-09-10' };
  const res = await lijst([...mem.leave, nieuw]);
  expect(res.status).toBe(200);
  const vers = await api('GET', '/api/leave', { token: 'tok-planner' });
  expect(vers.status).toBe(200);
  expect(vers.headers.get('x-collection-revision')).toBeTruthy();
  expect(res.headers.get('x-collection-revision')).toBe(vers.headers.get('x-collection-revision'));
  expect(logboek()).toEqual([['Verlof aangevraagd', 'Chauffeur A vroeg Betaald verlof aan voor 10/09/2026.']]);
});

it('de planning ontvangt alleen de aanvraaggegevens en de link, zonder de toelichting', async () => {
  const nieuw = {
    ...mem.leave[0], id: 'aanvraag-nieuw', startDate: '2026-09-10', endDate: '2026-09-10',
    comment: 'Privétekst bij de aanvraag',
  };
  expect((await lijst([...mem.leave.filter(r => r.userId === '3'), nieuw], 'tok-a')).status).toBe(200);
  expect(mem.pushesSent).toEqual([{
    userIds: ['1', '2'],
    payload: {
      title: 'Nieuwe verlofaanvraag', soort: 'verlof',
      body: 'Chauffeur A vroeg Betaald verlof aan voor 10/09/2026.', url: '/verlof/aanvraag-nieuw',
    },
  }]);
});

it.each([
  ['tok-a', true], ['tok-planner', false],
] as const)('bij intrekken door %s bewaakt de opslag de open status waar nodig', async (token, alleenPending) => {
  mem.leave = mem.leave.filter(r => r.id === 'l-a1');
  const bewaar = vi.spyOn(await import('../../api/_lib/storage.js'), 'saveLeaveData');
  try {
    expect((await lijst([], token)).status).toBe(200);
    expect(bewaar).toHaveBeenCalledExactlyOnceWith([], ['l-a1'], { alleenPending });
  } finally {
    bewaar.mockRestore();
  }
});

it('een chauffeur mag bij een nieuwe aanvraag geen beslismoment meegeven', async () => {
  const voor = structuredClone(mem.leave);
  const nieuw = { ...mem.leave[0], id: 'nieuw', decidedAt: '2026-06-15T10:00:00Z' };
  const res = await lijst([...mem.leave, nieuw], 'tok-a');
  expect(res.status).toBe(403);
  expect(res.json.error).toBe('Niet toegestaan: nieuwe aanvraag mag geen beslismoment hebben.');
  expect(mem.leave).toEqual(voor);
});

it('een losse aanvraag is geen lijst', async () => {
  const res = await lijst(mem.leave[0]);
  expect(res.status).toBe(400);
  expect(res.json.error).toBe('Ongeldig formaat: lijst verwacht.');
});

it.each([
  { wijziging: { type: 'onbekend' }, fout: 'Ongeldig verloftype.' },
  { wijziging: { endDate: '2026-06-30' }, fout: 'De einddatum ligt vóór de startdatum.' },
  { wijziging: { comment: 'x'.repeat(1001) }, fout: 'De toelichting is te lang (maximaal 1000 tekens).' },
])('de planner wijzigt een bestaand veld ($fout)', async ({ wijziging, fout }) => {
  const voor = structuredClone(mem.leave);
  const res = await lijst(mem.leave.map(r => r.id === 'l-a1' ? { ...r, ...wijziging } : r));
  expect(res.status).toBe(400);
  expect(res.json.error).toBe(fout);
  expect(mem.leave).toEqual(voor);
  expect(logboek()).toEqual([]);
});

it('een ongewijzigde lange toelichting van vroeger verhindert de beslissing niet', async () => {
  const comment = 'x'.repeat(1001);
  mem.leave[0].comment = comment;
  const res = await lijst(mem.leave.map(r => r.id === 'l-a1' ? { ...r, status: 'approved' } : r));
  expect(res.status).toBe(200);
  expect(mem.leave.find(r => r.id === 'l-a1')).toMatchObject({ status: 'approved', comment });
});

it('bij uitstel moet ook de bewaarde begindatum in het juiste formaat staan', async () => {
  mem.leave[0].startDate = '01/07/2026';
  const voor = structuredClone(mem.leave);
  const res = await lijst(mem.leave.map(r => r.id === 'l-a1' ? { ...r, endDate: '2026-07-04' } : r));
  expect(res.status).toBe(400);
  expect(res.json.error).toBe('Ongeldige datum in de aanvraag.');
  expect(mem.leave).toEqual(voor);
  expect(logboek()).toEqual([]);
});
