import { describe, expect, it } from 'vitest';
import type { LeaveRequest } from '../types';
import { haalWeg, voegToe, zetEinde } from './verlofOpdracht';

const rij = (id: string, extra: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id, userId: 'c1', type: 'betaald_verlof', status: 'pending', startDate: '2026-12-07', endDate: '2026-12-09', createdAt: '2026-11-01T08:00:00.000Z', ...extra,
});
const ANDER = rij('ander', { userId: 'c2', status: 'approved' });
const GEZIEN = rij('een');
const VERS = [ANDER, GEZIEN, rij('derde', { userId: 'c3' })];
const NAAR = '2026-12-11';
/** Wat een collega aan een aanvraag kan wijzigen. */
const WIJZIGINGEN = [
  ['een andere status', { status: 'approved' }],
  ['een andere start', { startDate: '2026-12-06' }],
  ['een ander einde', { endDate: '2026-12-10' }],
  ['een ander type', { type: 'klein_verlet' }],
  ['een andere toelichting', { comment: 'nieuw' }],
] as const;

describe('één aanvraag aanpassen of weghalen', () => {
  it('raakt alleen die aanvraag, op haar plaats, en laat de verse lijst zelf ongemoeid', () => {
    const kopie = structuredClone(VERS);
    expect(zetEinde(GEZIEN, NAAR, VERS)(VERS)).toEqual([VERS[0], { ...GEZIEN, endDate: NAAR }, VERS[2]]);
    expect(haalWeg(GEZIEN)(VERS)).toEqual([VERS[0], VERS[2]]);
    expect(VERS).toEqual(kopie);
  });

  it('vertrekt van de verse rij: wat de server erbij zette, blijft', () => {
    const vers = [{ ...GEZIEN, createdAt: '2026-11-01T08:00:07.000Z', decidedAt: '2026-11-02T08:00:00.000Z' }];
    expect(zetEinde(GEZIEN, NAAR, [GEZIEN])(vers)).toEqual([{ ...vers[0], endDate: NAAR }]);
    expect(haalWeg(GEZIEN)(vers)).toEqual([]);
  });

  it.each(WIJZIGINGEN)('%s intussen: niets bewaren', (_wat, wijziging) => {
    const vers = [ANDER, { ...GEZIEN, ...wijziging }];
    // Langer en korter: ook wie inkort, hoort eerst de versie van de collega te zien.
    expect(zetEinde(GEZIEN, NAAR, VERS)(vers)).toBeNull();
    expect(zetEinde(GEZIEN, GEZIEN.startDate, VERS)(vers)).toBeNull();
    expect(haalWeg(GEZIEN)(vers)).toBeNull();
  });

  it('intussen verdwenen: niets bewaren', () => {
    expect(zetEinde(GEZIEN, NAAR, VERS)([ANDER])).toBeNull();
    expect(haalWeg(GEZIEN)([ANDER])).toBeNull();
  });

  it('een lege toelichting en geen toelichting zijn hetzelfde, in beide richtingen', () => {
    expect(haalWeg({ ...GEZIEN, comment: '' })([GEZIEN])).toEqual([]);
    expect(haalWeg(GEZIEN)([{ ...GEZIEN, comment: '' }])).toEqual([]);
  });
});

describe('een aanvraag toevoegen of terugzetten', () => {
  const NIEUW = rij('nieuw', { startDate: '2027-01-11', endDate: '2027-01-15' });

  it('komt achteraan bij de verse lijst, ook wat het scherm nog niet kende blijft', () => {
    expect(voegToe(NIEUW, [ANDER])(VERS)).toEqual([...VERS, NIEUW]);
  });

  it('staat ze er al, dan geen tweede keer, ook als het scherm ze kende of een collega ze wijzigde', () => {
    expect(voegToe(NIEUW, [])([ANDER, NIEUW])).toBeNull();
    expect(voegToe(NIEUW, [NIEUW])([{ ...NIEUW, userId: 'c2', startDate: '2026-01-01', endDate: '2026-01-01' }])).toBeNull();
  });
});

describe('staat er voor dezelfde persoon op die dagen iets dat het scherm niet zo toonde, dan eerst dat', () => {
  const NIEUW = rij('nieuw', { startDate: '2027-01-11', endDate: '2027-01-15' });
  const MELDING = rij('melding', { startDate: '2027-01-11', endDate: '2027-01-12', type: 'ziekte', status: 'approved' });
  /** Dezelfde dagen op twee manieren: nieuw vastleggen, of een melding verlengen tot en met de vijftiende. */
  const MANIEREN = [
    ['toevoegen', [] as LeaveRequest[], [NIEUW], (scherm: LeaveRequest[]) => voegToe(NIEUW, scherm)],
    ['verlengen', [MELDING], [{ ...MELDING, endDate: '2027-01-15' }], (scherm: LeaveRequest[]) => zetEinde(MELDING, '2027-01-15', scherm)],
  ] as const;

  describe.each(MANIEREN)('%s', (_naam, ervoor, erna, opdracht) => {
    it.each([
      ['dezelfde dagen', '2027-01-11', '2027-01-15', true],
      ['alleen de eerste dag', '2027-01-04', '2027-01-11', true],
      ['alleen de laatste dag', '2027-01-15', '2027-01-20', true],
      ['er middenin', '2027-01-13', '2027-01-13', true],
      ['er helemaal omheen', '2027-01-01', '2027-01-31', true],
      ['tot de dag ervoor', '2027-01-04', '2027-01-10', false],
      ['vanaf de dag erna', '2027-01-16', '2027-01-20', false],
    ])('%s: %s t/m %s', (_wat, startDate, endDate, eerstTonen) => {
      const scherm = [...VERS, ...ervoor];
      const erbij = rij('erbij', { startDate, endDate });
      const na = (extra: LeaveRequest) => [...VERS, extra, ...erna];
      expect(opdracht(scherm)([...VERS, erbij, ...ervoor])).toEqual(eerstTonen ? null : na(erbij));
      // Stond het al zo op het scherm, dan zag de planning het en is het een keuze.
      expect(opdracht([...scherm, erbij])([...VERS, erbij, ...ervoor])).toEqual(na(erbij));
      expect(opdracht([...scherm, { ...erbij, comment: '' }])([...VERS, erbij, ...ervoor])).toEqual(na(erbij));
      // Van iemand anders: nooit een reden om te wachten.
      const vanAnder = { ...erbij, userId: 'c2' };
      expect(opdracht(scherm)([...VERS, vanAnder, ...ervoor])).toEqual(na(vanAnder));
    });

    it.each(WIJZIGINGEN)('stond het op het scherm, maar kreeg het intussen %s, dan ook', (_wat, wijziging) => {
      const erbij = rij('erbij', { startDate: '2026-12-05', endDate: '2027-01-31' });
      const vers = [...VERS, { ...erbij, ...wijziging, ...('endDate' in wijziging ? { endDate: '2027-01-30' } : {}) }, ...ervoor];
      expect(opdracht([...VERS, ...ervoor, erbij])(vers)).toBeNull();
    });
  });

  it.each([
    ['op een dag die blijft', '2027-01-11'],
    ['op een dag die wegvalt', '2027-01-14'],
  ])('inkorten gaat gewoon door, ook als er net iets bijkwam %s', (_waar, dag) => {
    const lang = { ...MELDING, endDate: '2027-01-15' };
    const erbij = rij('erbij', { startDate: dag, endDate: dag });
    expect(zetEinde(lang, MELDING.endDate, [lang])([lang, erbij])).toEqual([MELDING, erbij]);
    expect(zetEinde(lang, lang.endDate, [lang])([lang, erbij])).toEqual([lang, erbij]);
  });
});
