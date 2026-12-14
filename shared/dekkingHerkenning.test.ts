import { describe, it, expect } from 'vitest';
import { maakLijstHerkenner, opmerkingBij, type LijstHerkenning } from './dekkingHerkenning';
import type { DayTypeBron } from './coverageGaps';

/**
 * De dag herkent zijn lijst uit de planning (14-12). De lijsten hieronder zijn
 * klein maar volgen de echte: een schooldinsdag, dezelfde dinsdag met de
 * zwemrit (7216 in de plaats van 2103), een vakantiedag en een zondag.
 * 2030-09-03 is een dinsdag.
 */
const LIJSTEN: Record<string, string[]> = {
  'schooldag dinsdag': ['2101', '2102', '2103', 'EEK1'],
  'dinsdag-zwemrit': ['2101', '2102', '7216', 'EEK1'],
  vakantie: ['4101', '4102'],
  zondag: ['5101'],
};
const WEEKDAGEN = ['zondag', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'vakantie', 'zondag'];
const PERIODEN = [{ vanaf: '2026-09-01', weekdays: ['zondag', 'schooldag dinsdag', 'schooldag dinsdag', 'schooldag dinsdag', 'schooldag dinsdag', 'schooldag dinsdag', 'zondag'] }];
const DINSDAG = '2030-09-03';
const PERIODE: DayTypeBron = { soort: 'periode', vanaf: '2026-09-01' };

const herkenner = (lijsten: Record<string, unknown> = LIJSTEN) => maakLijstHerkenner({ lijsten, weekdays: WEEKDAGEN, perioden: PERIODEN });
const herken = (cellen: unknown, dayType = 'schooldag dinsdag', bron: DayTypeBron = PERIODE, lijsten?: Record<string, unknown>) =>
  herkenner(lijsten)(DINSDAG, { dayType, bron }, cellen);

describe('maakLijstHerkenner, de voorspelde lijst blijft', () => {
  it('zolang er niets gepland staat wat ze niet kent: een dag met een open dienst werkt zoals vroeger', () => {
    expect(herken(['2101', '2102', 'EEK1'])).toEqual({ dayType: 'schooldag dinsdag', soort: 'voorspeld', voorspeld: 'schooldag dinsdag', vreemd: [] });
    // Ook een lege dag en een volledig ingevulde dag.
    expect(herken([]).soort).toBe('voorspeld');
    expect(herken(['2101', '2102', '2103', 'EEK1']).soort).toBe('voorspeld');
  });

  it('schoolritten, bureau, garage en korte codes tellen niet mee voor het herkennen', () => {
    for (const cel of ['EEK9', 'BUR', 'GAR', 'vrij', '12', '21017', '2101a', '']) {
      expect(herken(['2101', '2102', cel]).soort, cel).toBe('voorspeld');
    }
  });

  it('een uitzondering of een naam in kolom B wordt nooit vervangen: alleen de opmerking', () => {
    const cellen = ['2101', '2102', '7216', 'EEK1'];
    const uitzondering = herken(cellen, 'schooldag dinsdag', { soort: 'uitzondering', from: DINSDAG, to: DINSDAG });
    expect(uitzondering).toEqual({ dayType: 'schooldag dinsdag', soort: 'vast', voorspeld: 'schooldag dinsdag', vreemd: ['7216'] });
    expect(herken(cellen, 'schooldag dinsdag', { soort: 'excel' })).toMatchObject({ dayType: 'schooldag dinsdag', soort: 'vast', vreemd: ['7216'] });
  });

  it('is ze volledig ingevuld, dan rijdt er iets bij', () => {
    expect(herken(['2101', '2102', '2103', 'EEK1', '4111', '4112'])).toEqual({ dayType: 'schooldag dinsdag', soort: 'extra', voorspeld: 'schooldag dinsdag', vreemd: ['4111', '4112'] });
  });

  it('kent geen enkele lijst alle geplande diensten, dan blijft ze met haar open diensten', () => {
    expect(herken(['2101', '9999'])).toEqual({ dayType: 'schooldag dinsdag', soort: 'geenLijst', voorspeld: 'schooldag dinsdag', vreemd: ['9999'] });
    // 7216 staat op de zwemritlijst, 4101 op de vakantielijst: samen op geen enkele.
    expect(herken(['2101', '7216', '4101'])).toMatchObject({ soort: 'geenLijst', vreemd: ['4101', '7216'] });
  });

  it('een lijst die meer open laat dan de voorspelde wordt niet gekozen', () => {
    const lijsten = { kort: ['2101', '2102'], lang: ['2101', '7216', '3001', '3002'] };
    // "kort" laat 2102 open (1), "lang" kent alles maar laat 3001 en 3002 open (2).
    expect(herken(['2101', '7216'], 'kort', PERIODE, lijsten)).toMatchObject({ dayType: 'kort', soort: 'geenLijst', vreemd: ['7216'] });
  });
});

describe('maakLijstHerkenner, een andere lijst herkennen', () => {
  it('kiest de lijst die alle geplande diensten kent', () => {
    expect(herken(['2101', '2102', '7216', 'EEK1'])).toEqual({ dayType: 'dinsdag-zwemrit', soort: 'herkend', voorspeld: 'schooldag dinsdag', vreemd: ['7216'] });
    // Ook als er op de herkende lijst nog een dienst open staat (niet meer dan op de voorspelde).
    expect(herken(['2101', '7216', 'EEK1'])).toMatchObject({ dayType: 'dinsdag-zwemrit', soort: 'herkend' });
  });

  it('een feestdag in de week: de vakantie- of zondaglijst uit wat er rijdt', () => {
    expect(herken(['5101'])).toMatchObject({ dayType: 'zondag', soort: 'herkend', vreemd: ['5101'] });
    expect(herken(['4101'])).toMatchObject({ dayType: 'vakantie', soort: 'herkend', vreemd: ['4101'] });
  });

  it('de cellen van een matrixrij (naam → code) tellen zoals een lijst, hoofdletters en spaties maken niet uit', () => {
    expect(herken({ 'Chauffeur A': ' 2101 ', 'Chauffeur B': '7216', 'Chauffeur C': 'eek1', 'Chauffeur D': '2102' })).toMatchObject({ dayType: 'dinsdag-zwemrit', soort: 'herkend' });
  });

  it('het minst open wint; bij gelijke stand de lijst van die weekdag, dan de kortste naam, dan het alfabet', () => {
    const basis = { voorspeld: ['2101', '2102'] };
    const cellen = ['2101', '7216'];
    // Minst open: "ruim" laat 1 open, "krap" niets.
    expect(herken(cellen, 'voorspeld', PERIODE, { ...basis, ruim: ['2101', '7216', '3001'], krap: ['2101', '7216'] }).dayType).toBe('krap');
    // Gelijke stand: "vakantie" is een lijst van de dinsdag (basis-toewijzing), "aaa" niet.
    expect(herken(cellen, 'voorspeld', PERIODE, { ...basis, aaa: ['2101', '7216'], vakantie: ['2101', '7216'] }).dayType).toBe('vakantie');
    // Geen van beide een weekdaglijst: de kortste naam.
    expect(herken(cellen, 'voorspeld', PERIODE, { ...basis, 'een lange naam': ['2101', '7216'], kort: ['2101', '7216'] }).dayType).toBe('kort');
    // Even lang: het alfabet.
    expect(herken(cellen, 'voorspeld', PERIODE, { ...basis, bbb: ['2101', '7216'], aaa: ['2101', '7216'] }).dayType).toBe('aaa');
  });

  it('een dag zonder voorspelde lijst (of met een lijst die niet bestaat) kan toch herkend worden', () => {
    expect(herken(['4101', '4102'], '', { soort: 'geen' })).toEqual({ dayType: 'vakantie', soort: 'herkend', voorspeld: '', vreemd: ['4101', '4102'] });
    expect(herken(['9999'], '', { soort: 'geen' })).toMatchObject({ dayType: '', soort: 'geenLijst', vreemd: ['9999'] });
  });
});

describe('maakLijstHerkenner, gooit nooit', () => {
  it('rommel in de cellen, de lijsten of de datum geeft de voorspelde lijst terug', () => {
    for (const cellen of [null, undefined, 'tekst', 42, [null, undefined, 7216]]) {
      expect(() => herken(cellen)).not.toThrow();
    }
    expect(herken(null).soort).toBe('voorspeld');
    // Een getal in een cel telt als zijn tekst.
    expect(herken([2101, 2102, 7216, 'EEK1'])).toMatchObject({ dayType: 'dinsdag-zwemrit', soort: 'herkend' });
    // Een lijst in een onverwachte vorm doet niet mee.
    expect(herken(['2101', '7216'], 'schooldag dinsdag', PERIODE, { ...LIJSTEN, kapot: 'geen lijst', leeg: null })).toMatchObject({ dayType: 'dinsdag-zwemrit' });
    // Een dag die niet bestaat: niets herkennen.
    expect(herkenner()('2030-02-30', { dayType: 'schooldag dinsdag', bron: PERIODE }, ['7216'])).toMatchObject({ dayType: 'schooldag dinsdag', soort: 'voorspeld', vreemd: [] });
    expect(() => maakLijstHerkenner({ lijsten: null as never, weekdays: null as never, perioden: null as never })('2030-09-03', { dayType: 'x', bron: PERIODE }, ['7216'])).not.toThrow();
  });

  it('zonder één verwachte dienst valt er niets te herkennen: geen opmerking op elke dag', () => {
    expect(herken(['2101', '7216'], 'schooldag', PERIODE, {})).toMatchObject({ dayType: 'schooldag', soort: 'voorspeld', vreemd: [] });
    expect(herken(['2101', '7216'], 'schooldag', PERIODE, { schooldag: [], vakantie: ['', ' '] })).toMatchObject({ soort: 'voorspeld', vreemd: [] });
  });
});

describe('opmerkingBij', () => {
  const basis: LijstHerkenning = { dayType: 'schooldag dinsdag', soort: 'voorspeld', voorspeld: 'schooldag dinsdag', vreemd: [] };

  it('geen opmerking zolang de voorspelde lijst gewoon geldt', () => {
    expect(opmerkingBij(basis, true)).toBeUndefined();
  });

  it('zegt welke lijst herkend is en wat kolom B of de kalender gaf', () => {
    const herkend: LijstHerkenning = { ...basis, dayType: 'dinsdag-zwemrit', soort: 'herkend', vreemd: ['7216'] };
    expect(opmerkingBij(herkend, true)).toEqual({ soort: 'herkend', tekst: 'Herkend uit de planning: “dinsdag-zwemrit”. Kolom B gaf “schooldag dinsdag”.' });
    expect(opmerkingBij(herkend, false)?.tekst).toBe('Herkend uit de planning: “dinsdag-zwemrit”. De kalender gaf “schooldag dinsdag”.');
    expect(opmerkingBij({ ...herkend, voorspeld: '' }, false)?.tekst).toBe('Herkend uit de planning: “dinsdag-zwemrit”.');
  });

  it('noemt de diensten bij een uitzondering, een volledige lijst en een dag waar geen lijst past', () => {
    expect(opmerkingBij({ ...basis, soort: 'vast', vreemd: ['7216'] }, true)).toEqual({ soort: 'vast', tekst: 'Gepland maar niet op deze lijst: 7216.' });
    expect(opmerkingBij({ ...basis, soort: 'extra', vreemd: ['4111', '4112'] }, true)).toEqual({ soort: 'extra', tekst: 'Ook gepland: 4111, 4112.' });
    expect(opmerkingBij({ ...basis, soort: 'geenLijst', vreemd: ['9999'] }, true)).toEqual({ soort: 'geenLijst', tekst: 'Geen lijst past bij deze dag, onbekend: 9999.' });
  });

  it('noemt hoogstens acht diensten en telt de rest; nooit een em dash', () => {
    const vreemd = ['4101', '4102', '4103', '4104', '4105', '4106', '4107', '4108', '4109', '4110'];
    const tekst = opmerkingBij({ ...basis, soort: 'geenLijst', vreemd }, true)!.tekst;
    expect(tekst).toBe('Geen lijst past bij deze dag, onbekend: 4101, 4102, 4103, 4104, 4105, 4106, 4107, 4108 en nog 2.');
    expect(tekst).not.toContain('—');
  });

  it('de vreemde diensten staan oplopend op nummer, niet op tekst', () => {
    expect(herken(['2101', '2102', '2103', 'EEK1', '4111', '990', '10000', '0412']).vreemd).toEqual(['0412', '990', '4111']);
  });
});
