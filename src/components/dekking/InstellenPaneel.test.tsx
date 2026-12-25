import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { rijSleutel } from '../../lib/dekkingRijen';
import { InstellenPaneel, type InstellenActies, type InstellenStaat } from './InstellenPaneel';

/**
 * Het paneel Instellen met een vaste toestand en acties die alleen meeschrijven: elk deel
 * staat op zijn plaats, en elke knop, lijst of datum roept zijn eigen actie met de rij waar
 * ze bij hoort. Wat zo'n actie daarna doet, staat in src/views/CoverageView.instellen.test.tsx.
 */
const VOORSTELLEN = [
  { dayType: 'Schooldag', dagen: 4, codes: [{ code: '2203', dagen: 4 }] },
  { dayType: 'zaterdag', dagen: 1, codes: [{ code: '2203', dagen: 1 }, { code: '2102', dagen: 1 }] },
  { dayType: 'zondag', dagen: 2, codes: [{ code: '2203', dagen: 2 }] },
];
const WEEK = ['', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'zaterdag'];
// De bewaarde volgorde. Op datum is het de tweede, de derde en dan de eerste.
const FEESTDAG = { _k: 5, from: '2027-05-06', to: '2027-05-06', dayType: 'zaterdag' };
const VOORBIJ = { _k: 6, from: '2020-02-03', to: '2020-02-07', dayType: 'zaterdag' };
const WEEKVAKANTIE = { _k: 7, from: '2027-05-03', to: '2027-05-07', dayType: 'schooldag' };

const staat = (anders: Partial<InstellenStaat> = {}, fouten: Record<string, string> = {}): InstellenStaat => ({
  config: { services: ['2102', '2203'], dayTypes: [], weekdays: [], weekdayPeriods: [], overrides: [] },
  dayTypes: [{ _k: 1, name: 'schooldag', services: ['2102'] }, { _k: 2, name: 'zaterdag', services: ['2102', '2203'] }],
  dayTypeNames: ['schooldag', 'zaterdag'],
  weekdays: WEEK,
  weekdayPeriods: [{ _k: 3, vanaf: '2027-01-04', weekdays: WEEK }, { _k: 4, vanaf: '2027-09-01', weekdays: WEEK }],
  overrides: [FEESTDAG, VOORBIJ, WEEKVAKANTIE],
  gesorteerdeOverrides: [{ o: VOORBIJ, i: 1, verlopen: true }, { o: WEEKVAKANTIE, i: 2, verlopen: false }, { o: FEESTDAG, i: 0, verlopen: false }],
  verlopenAantal: 1,
  openDayTypes: new Set([0, 1]),
  weekdagenOpen: true, uitzonderingenOpen: true, kalenderOpen: true, voorstelOpen: true,
  kalFeest: '', kalMaDiWo: 'schooldag', kalDo: '', kalVr: '', kalFout: '',
  voorstelLaden: false, voorstellen: VOORSTELLEN, saving: false,
  rijFouten: { fouten } as InstellenStaat['rijFouten'],
  rijSleutel, year: 2027, monthIndex: 1,
  instellingenRef: null, firstNameRef: null,
  ...anders,
});

/** Een tik geeft het klikgebeuren mee, een kop die open- of dichtklapt een omkering. */
const TIK = 'tik'; const KEERT_OM = 'keert om';
let geroepen: unknown[][];
const acties = new Proxy({}, {
  get: (_, naam) => (...mee: unknown[]) => {
    geroepen.push([naam, ...mee.map((x) => {
      if (typeof x === 'function') return x(true) === false && x(false) === true ? KEERT_OM : 'keert niet om';
      return x && typeof x === 'object' && 'nativeEvent' in x ? TIK : x;
    })]);
  },
}) as InstellenActies;
const toon = (...bij: Parameters<typeof staat>) => render(<InstellenPaneel staat={staat(...bij)} acties={acties} />);
beforeEach(() => { geroepen = []; });
afterEach(cleanup);

type Naam = string | RegExp;
const klik = (name: Naam, nr = 0) => () => { fireEvent.click(screen.getAllByRole('button', { name })[nr]); };
const kies = (name: Naam, value: string, nr = 0) => () => { fireEvent.change(screen.getAllByRole('combobox', { name })[nr], { target: { value } }); };
const typ = (name: Naam, value: string, nr = 0) => () => {
  const veld = screen.getAllByRole('textbox', { name })[nr];
  fireEvent.change(veld, { target: { value } });
  fireEvent.blur(veld);
};

describe('InstellenPaneel, elke bediening roept haar eigen actie', () => {
  it.each<[string, () => void, unknown[][]]>([
    ['Opslaan', klik('Opslaan'), [['handleSave', TIK]]],
    ['een dag-type erbij', klik('Dag-type'), [['addDayType', TIK]]],
    ['de naam van het tweede dag-type', typ('Naam dag-type', 'zondag', 1), [['updateDayTypeName', 1, 'zondag']]],
    ['het tweede dag-type dichtklappen', klik('Dag-type zaterdag inklappen'), [['toggleDayTypeOpen', 1]]],
    ['een dienst van het tweede dag-type', klik('2203', 1), [['toggleService', 1, '2203']]],
    ['het tweede dag-type weg', klik('Dag-type verwijderen', 1), [['removeDayType', 1]]],
    ['het voorstel dichtklappen', klik(/^Lijsten uit de planning/), [['setVoorstelOpen', KEERT_OM]]],
    ['het voorstel ophalen', klik('Haal voorstel op (februari 2027)'), [['haalVoorstelOp']]],
    ['een lijst vervangen', klik('Vervang lijst (nu 1)'), [['pasVoorstelToe', VOORSTELLEN[0]]]],
    ['een dag-type maken uit het voorstel', klik('Maak dag-type met deze lijst'), [['pasVoorstelToe', VOORSTELLEN[2]]]],
    ['de weekdagen dichtklappen', klik(/^Standaard per weekdag/), [['setWeekdagenOpen', KEERT_OM]]],
    ['zondag in de basis', kies('Dag-type voor Zondag', 'zaterdag'), [['setWeekday', 0, 'zaterdag']]],
    ['een periode erbij', klik('Periode'), [['addWeekdayPeriod', TIK]]],
    ['de datum van de tweede periode', typ('Ingangsdatum van deze weekdag-toewijzing', '06/09/2027', 1), [['setPeriodVanaf', 1, '2027-09-06']]],
    ['woensdag in de tweede periode', kies('Dag-type voor Woensdag vanaf 2027-09-01', 'zaterdag'), [['setPeriodWeekday', 1, 3, 'zaterdag']]],
    ['de tweede periode weg', klik('Periode verwijderen', 1), [['removeWeekdayPeriod', 1]]],
    ['de uitzonderingen dichtklappen', klik(/^Uitzonderingen/), [['setUitzonderingenOpen', KEERT_OM]]],
    ['de verlopen uitzonderingen opruimen', klik('Ruim 1 verlopen op'), [['ruimVerlopenOp', TIK]]],
    ['een uitzondering erbij', klik('Uitzondering'), [['addOverride', TIK]]],
    ['het begin van de onderste rij', typ('Van', '05/05/2027', 2), [['updateOverride', 0, 'from', '2027-05-05']]],
    ['het einde van de onderste rij', typ('Tot en met', '08/05/2027', 2), [['updateOverride', 0, 'to', '2027-05-08']]],
    ['het dag-type van de onderste rij', kies('Dag-type', 'schooldag', 2), [['updateOverride', 0, 'dayType', 'schooldag']]],
    ['de middelste rij weg', klik('Uitzondering verwijderen', 1), [['removeOverride', 2]]],
    ['de kalender dichtklappen', klik(/^Kalender 2026/), [['setKalenderOpen', KEERT_OM]]],
    ['de feestdagen', kies('Dag-type voor feestdagen', 'zaterdag'), [['setKalFeest', 'zaterdag'], ['setKalFout', '']]],
    ['maandag tot woensdag in een vakantie', kies('Dag-type voor vakantie ma/di/wo', ''), [['setKalMaDiWo', ''], ['setKalFout', '']]],
    ['donderdag in een vakantie', kies('Dag-type voor vakantie donderdag', 'zaterdag'), [['setKalDo', 'zaterdag'], ['setKalFout', '']]],
    ['vrijdag in een vakantie', kies('Dag-type voor vakantie vrijdag', 'schooldag'), [['setKalVr', 'schooldag'], ['setKalFout', '']]],
    ['de kalender voorzetten', klik('Zet voor in de lijst'), [['voegKalenderToe', TIK]]],
  ])('%s', (_wat, doe, verwacht) => {
    toon();
    doe();
    expect(geroepen).toEqual(verwacht);
  });
});

describe('InstellenPaneel, wat er staat', () => {
  it('de delen staan in hun vaste volgorde, met onderaan de herinnering aan Opslaan', () => {
    const tekst = toon().container.textContent!;
    const plaatsen = ['Dekkingsinstellingen', 'Dag-types & verwachte diensten', 'Lijsten uit de planning', 'Standaard per weekdag', 'Uitzonderingen', 'Kalender 2026', 'Vergeet niet op Opslaan te klikken.'].map((kop) => tekst.indexOf(kop));
    expect(plaatsen).not.toContain(-1);
    expect(plaatsen).toEqual([...plaatsen].sort((a, b) => a - b));
  });

  it('elke week loopt van maandag tot zondag, en elke dag kiest alleen voor zichzelf', () => {
    toon();
    const lijsten = screen.getAllByRole<HTMLSelectElement>('combobox', { name: /^Dag-type voor \w+dag( vanaf .+)?$/ });
    const week = ['Maandag', 'Dinsdag', 'Woensdag', 'Donderdag', 'Vrijdag', 'Zaterdag', 'Zondag'];
    expect(lijsten.map((lijst) => lijst.getAttribute('aria-label')!.split(' ')[2])).toEqual([...week, ...week, ...week]);
    // Elke keuzelijst krijgt een andere waarde dan ze al had, anders gebeurt er niets.
    const nieuw = lijsten.map((lijst) => (lijst.value === 'zaterdag' ? 'schooldag' : 'zaterdag'));
    lijsten.forEach((lijst, i) => fireEvent.change(lijst, { target: { value: nieuw[i] } }));
    const nummers = [1, 2, 3, 4, 5, 6, 0];
    expect(geroepen).toEqual(lijsten.map((_, i) => (i < 7
      ? ['setWeekday', nummers[i], nieuw[i]]
      : ['setPeriodWeekday', Math.floor(i / 7) - 1, nummers[i % 7], nieuw[i]])));
  });

  it('zonder geladen instellingen staat Opslaan uit en is er nog niets te kiezen', () => {
    toon({ config: null });
    expect(screen.getAllByRole<HTMLButtonElement>('button').map((k) => [k.textContent, k.disabled])).toEqual([['Opslaan', true]]);
    cleanup();
    toon({ config: { ...staat().config!, services: [] } });
    expect(screen.getByText('Geen diensten in het dienstoverzicht om uit te kiezen.')).toBeTruthy();
    expect(screen.getAllByRole<HTMLButtonElement>('button').map((k) => [k.textContent, k.disabled])).toEqual([['Opslaan', false]]);
    cleanup();
    toon({ saving: true });
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Opslaan…' }).disabled).toBe(true);
  });

  it('een lijst die al klopt heeft geen knop, en tijdens het rekenen staat ophalen uit', () => {
    toon({ voorstelLaden: true });
    expect(screen.getByText('Lijst klopt al')).toBeTruthy();
    expect(screen.getByRole<HTMLButtonElement>('button', { name: 'Berekenen…' }).disabled).toBe(true);
    cleanup();
    toon({ voorstellen: [] });
    expect(screen.getByText(/^Geen voorstel mogelijk/)).toBeTruthy();
  });

  it('een uitzondering zegt zelf of ze verlopen is, achter een eerdere komt of omgekeerde datums heeft', () => {
    toon();
    expect(screen.getAllByText('Verlopen')).toHaveLength(1);
    expect(screen.getByText('Op 06/05/2027 gaat de eerder toegevoegde uitzondering naar “zaterdag” voor.')).toBeTruthy();
    cleanup();
    const o = { ...FEESTDAG, to: '2027-05-01' };
    toon({ overrides: [o], gesorteerdeOverrides: [{ o, i: 0, verlopen: false }], verlopenAantal: 0 });
    expect(screen.getByRole('textbox', { name: 'Van' }).getAttribute('aria-describedby')).toBe(screen.getByText('Tot en met ligt vóór Van.').id);
    expect(screen.queryByRole('button', { name: /verlopen op$/ })).toBeNull();
  });

  it('een fout staat bij haar eigen rij, en die van de kalender onder haar keuzes', () => {
    toon({ kalFout: 'Kies eerst een dag-type.' }, { [rijSleutel.dagtype(2)]: 'Geef een naam.', [rijSleutel.periode(4)]: 'Kies een datum.', [rijSleutel.uitzondering(5)]: 'Kies een type.' });
    const hoortBij = (rol: string, name: string) => screen.getAllByRole(rol, { name }).map((veld) => document.getElementById(veld.getAttribute('aria-describedby') ?? '')?.textContent ?? '');
    expect(hoortBij('textbox', 'Naam dag-type')).toEqual(['', 'Geef een naam.']);
    expect(hoortBij('textbox', 'Ingangsdatum van deze weekdag-toewijzing')).toEqual(['', 'Kies een datum.']);
    expect(hoortBij('combobox', 'Dag-type')).toEqual(['', '', 'Kies een type.']);
    expect(hoortBij('combobox', 'Dag-type voor feestdagen')).toEqual(['Kies eerst een dag-type.']);
    expect(screen.getByRole('alert').textContent).toBe('Kies eerst een dag-type.');
  });

  it('geeft het scherm de kaart en het bovenste naamveld in handen, om erheen te gaan', () => {
    const kaart = createRef<HTMLElement>(); const naam = createRef<HTMLInputElement>();
    const { container } = toon({ instellingenRef: kaart, firstNameRef: naam });
    expect(kaart.current).toBe(container.firstElementChild);
    expect(naam.current).toBe(screen.getAllByRole('textbox', { name: 'Naam dag-type' })[0]);
  });
});
