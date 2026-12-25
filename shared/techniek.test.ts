import { describe, expect, it } from 'vitest';
import {
  AANDRIJVINGEN, AANDRIJVING_LABEL, DEFECT_OMSCHRIJVING_MAX, DEFECT_STATUSSEN, DEFECT_STATUS_LABEL, VOERTUIG_CATEGORIEEN, VOERTUIG_CATEGORIE_LABEL,
  VOERTUIG_CATEGORIE_MEERVOUD, VOERTUIG_STATUSSEN, VOERTUIG_STATUS_LABEL, VOERTUIG_TYPES, VOERTUIG_TYPE_LABEL, VOERTUIG_VERVAL_LABEL, VOERTUIG_VERVAL_SOORTEN,
  WERKCODES, WERKCODE_LABEL, WERKTYPES, WERKTYPE_LABEL, WERK_OMSCHRIJVING_MAX, voertuigNaam,
} from './techniek';
import { valideer } from './schemas/basis';
import { defectMeldingBodySchema, defectPatchSchema, vehicleBodySchema, vehicleExpiryBodySchema, werkprestatieBodySchema } from './schemas/techniek';

/**
 * Wat het scherm en de server van Techniek delen: hoe een voertuig heet, en
 * wat er in een formulier mag staan, met de tekst bij het veld. De gewone
 * gevallen staan al in schemas/schemas.test.ts, hier komen de grenzen, de
 * lege velden en de overige teksten erbij.
 */
/** De fouten per veld, of niets als alles klopt. */
const fouten = (schema: Parameters<typeof valideer>[0], invoer: unknown) => {
  const uit = valideer(schema, invoer);
  return uit.ok ? {} : uit.fouten;
};
const waarde = (schema: Parameters<typeof valideer>[0], invoer: unknown) => {
  const uit = valideer(schema, invoer);
  if (!uit.ok) throw new Error(JSON.stringify(uit.fouten));
  return uit.data;
};
const lang = (tekens: number) => 'x'.repeat(tekens);

describe('de naam van een voertuig', () => {
  it.each([[26, 'Bus 26'], [0, 'Bus 0'], [3004, 'Bus 3004'], [null, 'Schoolbus T'], [undefined, 'Schoolbus T']])('kort nummer %s: %s', (kortNr, naam) => {
    expect(voertuigNaam({ busnr: 'Schoolbus T', kortNr })).toBe(naam);
  });

  it('een voertuig zonder veld voor het kort nummer', () => {
    expect(voertuigNaam({ busnr: 'Schoolbus T' })).toBe('Schoolbus T');
  });
});

describe('een voertuig', () => {
  const BUS = { busnr: '900 001', type: 'lijnbus' };
  it('met alleen een busnummer en een type is het een actieve bus', () => {
    expect(waarde(vehicleBodySchema, { ...BUS, busnr: ' 900 001 ' })).toEqual({ busnr: '900 001', type: 'lijnbus', categorie: 'bus', status: 'actief' });
  });

  it('spaties rondom een tekst vallen weg', () => {
    const tekst = { nummerplaat: '9-TST-001', chassisnr: 'TEST0001', merk: 'Merk T', opmerking: 'Reserve' };
    const metSpaties = Object.fromEntries(Object.entries(tekst).map(([veld, w]) => [veld, ` ${w} `]));
    expect(waarde(vehicleBodySchema, { ...BUS, ...metSpaties })).toMatchObject(tekst);
    expect(waarde(defectPatchSchema, { uitgevoerdWerk: ' Lamp vervangen ', opmerking: ' Stuk besteld ' })).toEqual({ uitgevoerdWerk: 'Lamp vervangen', opmerking: 'Stuk besteld' });
    expect(waarde(vehicleExpiryBodySchema, { soort: 'keuring', opmerking: ' Nog plannen ' })).toEqual({ soort: 'keuring', opmerking: 'Nog plannen' });
  });

  it('een leeg veld maakt de tekst en de datum leeg, en laat een getal weg', () => {
    expect(waarde(vehicleBodySchema, { ...BUS, kortNr: null, nummerplaat: '', chassisnr: '', merk: '', aandrijving: '', inDienst: '', uitDienst: null, zitplaatsen: null, opmerking: '' })).toEqual({
      ...BUS, categorie: 'bus', status: 'actief', kortNr: undefined, nummerplaat: null, chassisnr: null, merk: null, aandrijving: undefined, inDienst: null, uitDienst: null, zitplaatsen: undefined, opmerking: null,
    });
  });

  it.each([
    [{ busnr: undefined }, { busnr: 'Vul het busnummer in' }], [{ busnr: lang(21) }, { busnr: 'Hooguit 20 tekens' }],
    [{ categorie: 'trein' }, { categorie: 'Kies een categorie' }], [{ aandrijving: 'stoom' }, { aandrijving: 'Kies een aandrijving' }],
    [{ kortNr: '26' }, { kortNr: 'Vul een getal in' }], [{ kortNr: 2.5 }, { kortNr: 'Geheel getal' }], [{ zitplaatsen: 40.5 }, { zitplaatsen: 'Geheel getal' }],
    [{ nummerplaat: lang(21) }, { nummerplaat: 'Hooguit 20 tekens' }], [{ chassisnr: lang(41) }, { chassisnr: 'Hooguit 40 tekens' }], [{ merk: lang(61) }, { merk: 'Hooguit 60 tekens' }], [{ opmerking: lang(301) }, { opmerking: 'Hooguit 300 tekens' }],
    [{ inDienst: '2026-02-30' }, { inDienst: 'Ongeldige datum' }], [{ uitDienst: '1/2/2026' }, { uitDienst: 'Ongeldige datum' }],
  ])('%j geeft %j', (anders, verwacht) => {
    expect(fouten(vehicleBodySchema, { ...BUS, ...anders })).toEqual(verwacht);
  });

  it('precies op de grens mag nog', () => {
    for (const goed of [
      { busnr: lang(20), nummerplaat: lang(20), chassisnr: lang(40), merk: lang(60), opmerking: lang(300) }, { kortNr: 0, zitplaatsen: 0 }, { kortNr: 99999, zitplaatsen: 300 },
    ]) expect(fouten(vehicleBodySchema, { ...BUS, ...goed })).toEqual({});
    for (const [veld, getal] of [['kortNr', -1], ['kortNr', 100000], ['zitplaatsen', -1], ['zitplaatsen', 301]] as const) {
      expect(Object.keys(fouten(vehicleBodySchema, { ...BUS, [veld]: getal })), `${veld} ${getal}`).toEqual([veld]);
    }
  });
});

describe('een melding in het gele boek', () => {
  const MELDING = { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' };
  it('een omschrijving telt 3 tot 500 tekens, spaties rondom niet meegerekend', () => {
    expect(DEFECT_OMSCHRIJVING_MAX).toBe(500);
    for (const goed of ['abc', lang(500), ` ${lang(500)} `]) expect(fouten(defectMeldingBodySchema, { ...MELDING, omschrijving: goed })).toEqual({});
    expect(fouten(defectMeldingBodySchema, { ...MELDING, omschrijving: ' ab ' })).toEqual({ omschrijving: 'Beschrijf het probleem' });
    expect(fouten(defectMeldingBodySchema, { ...MELDING, omschrijving: lang(501) })).toEqual({ omschrijving: 'Hooguit 500 tekens' });
    // Ook als iemand de melding achteraf wijzigt.
    expect(fouten(defectPatchSchema, { omschrijving: lang(500) })).toEqual({});
    expect(fouten(defectPatchSchema, { omschrijving: lang(501) })).toEqual({ omschrijving: 'Hooguit 500 tekens' });
    expect(fouten(defectPatchSchema, { omschrijving: 'ab' })).toEqual({ omschrijving: 'Beschrijf het probleem' });
  });

  it('zonder bus, soort of omschrijving staat de fout bij elk veld', () => {
    const drie = { vehicleId: 'Kies een bus', werktype: 'Kies een soort', omschrijving: 'Beschrijf het probleem' };
    expect(fouten(defectMeldingBodySchema, {})).toEqual(drie);
    expect(fouten(defectMeldingBodySchema, { vehicleId: ' ', werktype: 'X', omschrijving: '' })).toEqual(drie);
  });

  it('bij een wijziging is een leeg veld iets anders dan een veld dat er niet is', () => {
    expect(waarde(defectPatchSchema, {})).toEqual({});
    expect(waarde(defectPatchSchema, { uitgevoerdOp: '', uitgevoerdWerk: '', opmerking: '', manuren: 0 })).toEqual({ uitgevoerdOp: null, uitgevoerdWerk: null, opmerking: null, manuren: 0 });
    // Vandaag niet voor een getal: een leeg veld voor de manuren telt als niet meegestuurd.
    expect((waarde(defectPatchSchema, { manuren: null }) as { manuren?: unknown }).manuren).toBeUndefined();
  });

  it.each([
    [{ status: 'klaar' }, { status: 'Kies een status' }], [{ werktype: 'X' }, { werktype: 'Kies een soort' }],
    [{ uitgevoerdWerk: lang(1001) }, { uitgevoerdWerk: 'Hooguit 1000 tekens' }], [{ opmerking: lang(301) }, { opmerking: 'Hooguit 300 tekens' }],
    [{ manuren: 1000 }, { manuren: 'Hooguit 999' }], [{ manuren: '2' }, { manuren: 'Vul een getal in' }],
  ])('een wijziging met %j geeft %j', (invoer, verwacht) => {
    expect(fouten(defectPatchSchema, invoer)).toEqual(verwacht);
  });

  it('een wijziging precies op de grens', () => {
    expect(fouten(defectPatchSchema, { uitgevoerdWerk: lang(1000), opmerking: lang(300), manuren: 999 })).toEqual({});
  });
});

describe('een werk van de garage', () => {
  const WERK = { datum: '2026-06-15', werkcode: 'H', omschrijving: 'Lamp vervangen', werkuren: 1 };
  it('een omschrijving telt 2 tot 1000 tekens, spaties rondom niet meegerekend', () => {
    expect(WERK_OMSCHRIJVING_MAX).toBe(1000);
    for (const goed of ['ab', lang(1000), ` ${lang(1000)} `]) expect(fouten(werkprestatieBodySchema, { ...WERK, omschrijving: goed })).toEqual({});
    expect(fouten(werkprestatieBodySchema, { ...WERK, omschrijving: ' a ' })).toEqual({ omschrijving: 'Beschrijf het werk' });
    expect(fouten(werkprestatieBodySchema, { ...WERK, omschrijving: lang(1001) })).toEqual({ omschrijving: 'Hooguit 1000 tekens' });
  });

  it('zonder bus is het de garage, en een lege tijd is geen tijd', () => {
    expect(waarde(werkprestatieBodySchema, { ...WERK, vehicleId: '', beginTijd: '', eindeTijd: '', defectId: '', kmstand: null, mecanicienId: '' })).toEqual({
      ...WERK, vehicleId: null, beginTijd: null, eindeTijd: null, defectId: null, kmstand: undefined, mecanicienId: undefined,
    });
  });

  it.each([
    [{ datum: undefined }, { datum: 'Vul een datum in' }], [{ datum: '2026-13-01' }, { datum: 'Ongeldige datum' }], [{ werkcode: 'h' }, { werkcode: 'Kies een werkcode' }], [{ omschrijving: undefined }, { omschrijving: 'Beschrijf het werk' }],
    [{ beginTijd: '24:00' }, { beginTijd: 'Ongeldige tijd, verwacht uu:mm' }], [{ eindeTijd: '8:00' }, { eindeTijd: 'Ongeldige tijd, verwacht uu:mm' }], [{ kmstand: 1.5 }, { kmstand: 'Geheel getal' }],
    [{ werkuren: undefined }, { werkuren: 'Vul de uren in' }], [{ werkuren: '1' }, { werkuren: 'Vul de uren in' }], [{ werkuren: -0.25 }, { werkuren: 'Niet negatief' }], [{ werkuren: 24.25 }, { werkuren: 'Hooguit 24 uur per dag' }],
  ])('%j geeft %j', (anders, verwacht) => {
    expect(fouten(werkprestatieBodySchema, { ...WERK, ...anders })).toEqual(verwacht);
  });

  it('precies op de grens mag nog', () => {
    for (const goed of [{ werkuren: 0 }, { werkuren: 24 }, { beginTijd: '00:00', eindeTijd: '23:59' }, { kmstand: 0 }, { kmstand: 9999999 }]) expect(fouten(werkprestatieBodySchema, { ...WERK, ...goed })).toEqual({});
    for (const km of [-1, 10000000]) expect(Object.keys(fouten(werkprestatieBodySchema, { ...WERK, kmstand: km })), String(km)).toEqual(['kmstand']);
  });
});

describe('een vervaldatum', () => {
  it('een lege datum mag: daarmee gaat ze weg', () => {
    expect(waarde(vehicleExpiryBodySchema, { soort: 'keuring', validUntil: '', opmerking: '' })).toEqual({ soort: 'keuring', validUntil: null, opmerking: null });
    expect(waarde(vehicleExpiryBodySchema, { soort: 'tachograaf' })).toEqual({ soort: 'tachograaf' });
  });

  it.each([
    [{ soort: 'banden' }, { soort: 'Onbekende soort vervaldatum' }], [{ validUntil: '2027-02-29' }, { validUntil: 'Ongeldige datum' }], [{ opmerking: lang(121) }, { opmerking: 'Hooguit 120 tekens' }], [{ opmerking: lang(120) }, {}],
  ])('%j geeft %j', (anders, verwacht) => {
    expect(fouten(vehicleExpiryBodySchema, { soort: 'keuring', validUntil: '2027-01-31', ...anders })).toEqual(verwacht);
  });
});

describe('de keuzes, zoals ze in de database staan', () => {
  it('elke keuze die het formulier kent, en in welke volgorde', () => {
    expect([VOERTUIG_TYPES, VOERTUIG_CATEGORIEEN, AANDRIJVINGEN, VOERTUIG_STATUSSEN, WERKTYPES, DEFECT_STATUSSEN, WERKCODES, VOERTUIG_VERVAL_SOORTEN]).toEqual([
      ['lijnbus', 'schoolbus', 'sprinter', 'privevoertuig', 'ander'], ['bus', 'bedrijfswagen', 'privewagen'], ['elektrisch', 'diesel', 'hybride', 'ander'], ['actief', 'reserve', 'uit_dienst'],
      ['T', 'I', 'C', 'L'], ['open', 'uitgevoerd', 'geannuleerd'], ['H', 'O', 'G', 'Kb', 'Kv', 'D', 'E', 'L', 'A'], ['keuring', 'brandblussers', 'tachograaf'],
    ]);
    expect(VOERTUIG_STATUS_LABEL).toEqual({ actief: 'Actief', reserve: 'Reserve', uit_dienst: 'Uit dienst' });
    expect(DEFECT_STATUS_LABEL).toEqual({ open: 'Open', uitgevoerd: 'Uitgevoerd', geannuleerd: 'Geannuleerd' });
    expect(VOERTUIG_TYPE_LABEL).toEqual({ lijnbus: 'Lijnbus', schoolbus: 'Schoolbus', sprinter: 'Sprinter', privevoertuig: 'Privévoertuig', ander: 'Ander' });
    expect(VOERTUIG_CATEGORIE_LABEL).toEqual({ bus: 'Bus', bedrijfswagen: 'Bedrijfswagen', privewagen: 'Privéwagen' });
    expect(VOERTUIG_CATEGORIE_MEERVOUD).toEqual({ bus: 'Bussen', bedrijfswagen: 'Bedrijfswagens', privewagen: 'Privéwagens' });
    expect(AANDRIJVING_LABEL).toEqual({ elektrisch: 'Elektrisch', diesel: 'Diesel', hybride: 'Hybride', ander: 'Ander' });
    expect(WERKTYPE_LABEL).toEqual({ T: 'Techniek', I: 'Interieur', C: 'Carrosserie', L: 'Lijn' });
    expect(WERKCODE_LABEL).toEqual({
      H: 'Herstelling', O: 'Onderhoud', G: 'Garantieherstelling', Kb: 'Keuring, bezoek SBAT', Kv: 'Keuring, voorbereiding',
      D: 'Depannage', E: 'Externe herstelling', L: 'Stukken leveren of afhalen', A: 'Administratie',
    });
    expect(VOERTUIG_VERVAL_LABEL).toEqual({ keuring: 'Keuring SBAT', brandblussers: 'Brandblussers', tachograaf: 'Tachograaf en snelheidsbegrenzer' });
  });
});
