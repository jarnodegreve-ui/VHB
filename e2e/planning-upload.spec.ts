import { test, expect, type Page } from '@playwright/test';
import { gunzipSync } from 'node:zlib';
import * as XLSX from 'xlsx';
import { ADMIN, seed } from './helpers';

/**
 * Planning uploaden met een werkmap boven het breekpunt van 29-09. Het .xls
 * ging als base64 in JSON en werd 4/3 groter: boven de 4,5 MB request body die
 * een Vercel-functie aanneemt, en het platform weigerde met een 413 zonder
 * JSON ("Maak het bestand kleiner"). De browser pakt het bestand nu in met
 * gzip (src/lib/bestandInpakken.ts). De API is hier nagebootst; de server-kant
 * staat in src/apiIntegratie/ (planning-import, ingepakt met gzip).
 */

const MB = ' MB';

/** Synthetische werkmap zoals die van de planning (tabblad "praktijk" plus
 *  vulbladen), als .xls boven 4 MiB. Verzonnen namen, vaste inhoud. */
let grootXlsCache: Buffer | null = null;
const grootXls = (): Buffer => {
  if (grootXlsCache) return grootXlsCache;
  let x = 20260929;
  const kans = () => { x = (Math.imul(x, 1103515245) + 12345) >>> 0; return x / 2 ** 32; };
  const CODES = ['2101', '2102', '2103', 'V', ''];
  const kies = () => CODES[Math.floor(kans() * CODES.length)];
  const chauffeurs = Array.from({ length: 24 }, (_, i) => `Testchauffeur ${String(i + 1).padStart(2, '0')}`);
  const praktijk: unknown[][] = [['datum', 'dagtype', ...chauffeurs, 'aantal']];
  // 47727 = 01/09/2030 als Excel-serial (dagen sinds 30/12/1899).
  for (let d = 0; d < 123; d++) praktijk.push([47727 + d, 'schooldag', ...chauffeurs.map(kies), 0]);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(praktijk), 'praktijk');
  for (let s = 1; s <= 8; s++) {
    const blad: unknown[][] = [Array.from({ length: 20 }, (_, c) => `kolom ${c + 1}`)];
    for (let r = 0; r < 1500; r++) blad.push(Array.from({ length: 20 }, (_, c) => (c % 3 === 0 ? kies() : Math.round(kans() * 100000) / 100)));
    XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(blad), `vulblad ${s}`);
  }
  grootXlsCache = XLSX.write(wb, { type: 'buffer', bookType: 'biff8' }) as Buffer;
  return grootXlsCache;
};

const VOORBEELD = {
  importedDays: 123, detectedDrivers: 24, generatedShifts: 1800, matchedServices: 1800, skippedAbsences: 0,
  startDate: '2030-09-01', endDate: '2031-01-01', fileStartDate: '2030-09-01', fileEndDate: '2031-01-01',
  importedDates: [], existingStart: null, existingEnd: null, replacedExistingDays: 0, retainedDays: 0,
  unknownCodes: [], unmatchedDrivers: [], verlofConflicts: [], ziekteDiensten: [], servicesWithoutSegments: [],
  perDriver: [], parserWaarschuwingen: [], chauffeursNieuw: [], chauffeursVerdwenen: [], ziekTeRegistreren: [], verwachtingsCheck: [],
};

const openBeheerPlanning = async (page: Page) => {
  await seed(page, { user: ADMIN });
  await page.goto('/beheer/planning');
  await expect(page.getByRole('heading', { name: 'Beheer planning', level: 1 })).toBeVisible({ timeout: 15_000 });
};
const kiesBestand = (page: Page, buffer: Buffer) =>
  page.locator('input[type="file"][accept*=".xls"]').setInputFiles({ name: 'Dienstregeling test.xls', mimeType: 'application/vnd.ms-excel', buffer });
const foutmelding = (page: Page) => page.getByRole('status').filter({ hasText: 'Excel-voorbeeld maken is mislukt.' });

test('een .xls boven 4 MB gaat gecomprimeerd onder de 4,5 MB, en het voorbeeld opent', async ({ page }) => {
  const bestand = grootXls();
  expect(bestand.length).toBeGreaterThanOrEqual(4 * 1024 * 1024);
  const verzoeken: Array<{ bytes: number; velden: string[]; uitgepakt: Buffer | null }> = [];
  await openBeheerPlanning(page);
  // Na seed geregistreerd, dus deze route wint van de algemene mock.
  await page.route('**/api/planning-matrix/preview', async (route) => {
    const body = route.request().postDataBuffer() ?? Buffer.alloc(0);
    const json = JSON.parse(body.toString('utf8'));
    verzoeken.push({
      bytes: body.length,
      velden: Object.keys(json),
      uitgepakt: typeof json.xlsxGzipBase64 === 'string' ? gunzipSync(Buffer.from(json.xlsxGzipBase64, 'base64')) : null,
    });
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(VOORBEELD) });
  });

  await kiesBestand(page, bestand);
  await expect(page.getByRole('dialog').getByText('Controleer voor je deze periode vervangt')).toBeVisible({ timeout: 15_000 });
  expect(verzoeken).toHaveLength(1);
  expect(verzoeken[0].velden).toEqual(['xlsxGzipBase64']);
  expect(verzoeken[0].bytes).toBeLessThan(4_500_000);
  // Wat de browser inpakte, is uitgepakt exact het gekozen bestand.
  expect(verzoeken[0].uitgepakt?.equals(bestand)).toBe(true);
});

test('een 413 van het platform zonder JSON zegt dat het ook gecomprimeerd te groot is, met de grens', async ({ page }) => {
  await openBeheerPlanning(page);
  await page.route('**/api/planning-matrix/preview', (route) =>
    route.fulfill({ status: 413, contentType: 'text/plain', body: 'Request Entity Too Large\n\nFUNCTION_PAYLOAD_TOO_LARGE\n' }));

  await kiesBestand(page, Buffer.from('synthetische werkmap'));
  await expect(foutmelding(page)).toContainText(`De server weigerde het bestand: ook gecomprimeerd is het verzoek groter dan de 4,5${MB} die hij aanneemt.`);
  await expect(foutmelding(page)).not.toContainText('Maak het bestand kleiner');
  await expect(page.getByRole('dialog')).toHaveCount(0);
});

test('zonder CompressionStream vertrekt een te groot bestand niet, en de melding noemt grootte, grens en wat te doen', async ({ page }) => {
  await page.addInitScript(() => { delete (window as { CompressionStream?: unknown }).CompressionStream; });
  let verstuurd = 0;
  await openBeheerPlanning(page);
  await page.route('**/api/planning-matrix/preview', (route) => {
    verstuurd += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(VOORBEELD) });
  });

  await kiesBestand(page, grootXls());
  await expect(foutmelding(page)).toContainText(`zonder compressie neemt de server hoogstens 3,3${MB} aan.`);
  await expect(foutmelding(page)).toContainText('Gebruik een recente browser of bewaar het bestand als .xlsx');
  expect(verstuurd).toBe(0);
});

// --- Het plan per chauffeur per dag in het voorbeeld (ronde 6, punt 18) ------
//
// De server rekent het plan (src/apiIntegratie/planning.test.ts bewijst dat het
// is wat de import doet); hier alleen wat het scherm ermee doet.

const dienst = (nr: string, van: string, tot: string) => `dienst ${nr}, ${van} tot ${tot}`;
const PLAN = {
  diensten: 1800, dagenInMatrix: 123, periode: { van: '2030-09-01', tot: '2031-01-01' },
  ruilen: { toegepast: 0, nietToepasbaar: 1 },
  chauffeurs: [
    { id: 'c1', naam: 'Testchauffeur 01', dagen: [{ dag: '2030-09-16', was: [dienst('2101', '05:42', '13:10')], wordt: [], soort: 'weg' }] },
    { id: 'c2', naam: 'Testchauffeur 02', dagen: [{ dag: '2030-09-16', was: [], wordt: [dienst('2101', '05:42', '13:10')], soort: 'erbij' }] },
    { id: 'c3', naam: 'Testchauffeur 03', dagen: [
      { dag: '2030-09-17', was: [dienst('2102', '06:10', '14:02')], wordt: [dienst('2103', '13:55', '21:40')], soort: 'gewijzigd' },
      { dag: '2030-09-18', was: [dienst('2102', '06:10', '14:02')], wordt: [dienst('2103', '13:55', '21:40')], soort: 'gewijzigd' },
    ] },
  ],
  totaal: { chauffeurs: 3, dagen: 4, erbij: 1, weg: 1, gewijzigd: 2 },
};
const GEEN_WIJZIGINGEN = { ...PLAN, chauffeurs: [], totaal: { chauffeurs: 0, dagen: 0, erbij: 0, weg: 0, gewijzigd: 0 } };

for (const moment of ['voorbeeld', 'bevestiging']) {
  test(`heropbouw bij dubbele dienst tijdens ${moment} toont de reden en trekt het plan in`, async ({ page }) => {
    await openBeheerPlanning(page);
    const fout = 'De roosters blijven ongewijzigd. Testchauffeur 04 zou op 16/09/2030 de diensten 2101, 2102 krijgen. Controleer de matrix en de ruilen.';
    const verzoeken: string[] = [];
    await page.route('**/api/planning/sync-from-matrix*', route => {
      const droog = new URL(route.request().url()).searchParams.get('droog') === '1';
      verzoeken.push(droog ? 'voorbeeld' : 'bevestiging');
      if (droog && moment === 'bevestiging') {
        return route.fulfill({ json: { droog: true, plan: { ...PLAN, ruilen: { toegepast: 1, nietToepasbaar: 0 } } } });
      }
      return route.fulfill({ status: 400, json: { blocked: true, error: fout, unknownCodes: [], unmatchedDrivers: [] } });
    });
    await page.getByRole('button', { name: 'Planning opnieuw opbouwen', exact: true }).click();
    const dialoog = page.getByRole('dialog', { name: 'Planning opnieuw opbouwen' });
    const bevestig = dialoog.getByRole('button', { name: 'Opnieuw opbouwen', exact: true });
    if (moment === 'bevestiging') await bevestig.click();
    await expect(dialoog.getByRole('alert')).toContainText(fout);
    await expect(bevestig).toBeDisabled();
    await expect(dialoog.getByText('Testchauffeur 01', { exact: true })).toHaveCount(0);
    await dialoog.getByRole('button', { name: 'Annuleren' }).click();
    await expect(dialoog).toHaveCount(0);
    expect(verzoeken).toEqual(moment === 'voorbeeld' ? ['voorbeeld'] : ['voorbeeld', 'bevestiging']);
  });
}
const planVan = (naam: string) => ({
  ...PLAN,
  chauffeurs: [{ id: naam, naam, dagen: [{ dag: '2030-09-16', was: [], wordt: [dienst('2101', '05:42', '13:10')], soort: 'erbij' }] }],
  totaal: { chauffeurs: 1, dagen: 1, erbij: 1, weg: 0, gewijzigd: 0 },
});
const RUIL = { id: 's-1', van: 'Testchauffeur 04', naar: 'Testchauffeur 01', dienst: '2101', dag: '2030-09-16', been: 'aangeboden', dienstBij: ['Testchauffeur 02'], handmatig: false };

const voorbeeldMet = (page: Page, antwoord: Record<string, unknown>) =>
  page.route('**/api/planning-matrix/preview', (route) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(antwoord) }));
const venster = (page: Page) => page.getByRole('dialog').filter({ hasText: 'Controleer voor je deze periode vervangt' });
const planVak = (page: Page) => venster(page).getByRole('region', { name: 'Wat verandert voor de chauffeurs' });
const importKnop = (page: Page) => venster(page).getByRole('button', { name: 'Vervang deze periode' });
const KLEIN = Buffer.from('synthetische werkmap');

// --- De importperiode start leeg (regel van de eigenaar, 22-11) ---------------
//
// Na het kiezen van een bestand staan Van en Tot en met leeg: er vertrekt geen
// import zolang de planner de periode niet zelf gekozen heeft, en het plan
// staat pas in beeld als het voorbeeld voor precies die periode berekend is.
// De proeven kiezen de periode daarom zoals een gebruiker: typen en het veld
// verlaten. De periode is bewust NIET het hele bestand (01/09/2030 t/m
// 01/01/2031): dan zou het voorbeeld van de upload al "van die periode" zijn
// en bewees een proef niets over de herberekening of over wat de import stuurt.
const PERIODE = { van: '2030-09-02', tot: '2030-09-30' };
const ANDERE_VAN = '2030-09-03';
const dmj = (iso: string) => iso.split('-').reverse().join('/');
const veldVan = (page: Page) => venster(page).getByLabel('Van', { exact: true });
const veldTot = (page: Page) => venster(page).getByLabel('Tot en met', { exact: true });
/** De importknop, welk label hij ook draagt. */
const importKnopElk = (page: Page) => venster(page).getByRole('button', { name: /^(Vervang deze periode|Kies eerst de periode|Eerst fouten oplossen|Importeren…)$/ });
const geenPeriodeRegel = (page: Page) => venster(page).getByText(/^Nog geen periode gekozen\. Kies Van en Tot en met: zonder periode wordt er niets geïmporteerd\./);
const periodeBerekend = (page: Page) => venster(page).getByText(/geselecteerd\. Alleen dit bereik wordt vervangen/);
const typDatum = async (veld: ReturnType<typeof veldVan>, iso: string) => {
  await veld.fill(iso ? dmj(iso) : '');
  await veld.blur();
};
/** Kiest Van en Tot en met zoals een gebruiker (typen, veld verlaten) en wacht
 *  tot het voorbeeld voor die periode in beeld staat. `wacht: false` voor een
 *  proef waarin die herberekening vastgehouden wordt of mislukt. */
const kiesPeriode = async (page: Page, periode: { van: string; tot: string } = PERIODE, opties: { wacht?: boolean } = {}) => {
  await typDatum(veldVan(page), periode.van);
  await typDatum(veldTot(page), periode.tot);
  await expect(veldVan(page)).toHaveValue(dmj(periode.van));
  await expect(veldTot(page)).toHaveValue(dmj(periode.tot));
  if (opties.wacht !== false) await expect(periodeBerekend(page)).toBeVisible();
};
/** Na het kiezen van een bestand: lege velden, de amber regel, de knop uit. */
const verwachtGeenPeriode = async (page: Page) => {
  await expect(veldVan(page)).toHaveValue('');
  await expect(veldTot(page)).toHaveValue('');
  await expect(geenPeriodeRegel(page)).toBeVisible();
  await expect(importKnopElk(page)).toHaveText('Kies eerst de periode');
  await expect(importKnopElk(page)).toBeDisabled();
  await expect(importKnop(page)).toHaveCount(0);
};
const GRENS = 'Schoolritten, bureau en garage zonder uren staan apart bij Codediensten.';
const codeVak = (page: Page) => venster(page).getByRole('region', { name: 'Codediensten', exact: true });

test('codediensten tonen alle houders per datum, ook zonder wijziging in uren, alleen voor de actuele periode', async ({ page }) => {
  await openBeheerPlanning(page);
  const codeWijzigingen = [
    { dag: PERIODE.van, code: 'BUR', nu: [], straks: ['Chauffeur D'] },
    { dag: PERIODE.van, code: 'EEK6', nu: ['Chauffeur A'], straks: [] },
    { dag: PERIODE.van, code: 'GAR', nu: ['Chauffeur A', 'Chauffeur B'], straks: ['Chauffeur B', 'Chauffeur C'] },
    ...[4, 5, 6, 7].map(n => ({ dag: '2030-09-0' + n, code: 'EEK7', nu: ['Chauffeur B'], straks: ['Chauffeur C'] })),
  ];
  await voorbeeldMet(page, { ...VOORBEELD, plan: GEEN_WIJZIGINGEN, codeWijzigingen });
  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await expect(codeVak(page)).toHaveCount(0);
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Geen wijzigingen in de diensten met uren.');
  const vak = codeVak(page);
  const rijen = vak.getByRole('listitem');
  await expect(rijen).toHaveCount(6);
  await expect(rijen.first()).toContainText('02/09/2030 · BUR · Toegevoegd');
  await expect(rijen.first().locator('dd')).toHaveText(['Niemand', 'Chauffeur D']);
  await expect(rijen.nth(1)).toContainText('EEK6 · Verwijderd');
  await expect(rijen.nth(1).locator('dd')).toHaveText(['Chauffeur A', 'Niemand']);
  await expect(rijen.nth(2)).toContainText('GAR · Verdeling gewijzigd');
  await expect(rijen.nth(2).locator('dd')).toHaveText(['Chauffeur A, Chauffeur B', 'Chauffeur B, Chauffeur C']);
  await vak.getByRole('button', { name: /Toon 1 meer/ }).click();
  await expect(rijen.last()).toContainText('07/09/2030 · EEK7');
  await expect(importKnop(page)).toBeEnabled();
  await typDatum(veldVan(page), '');
  await expect(vak).toHaveCount(0);
});

test('een ontbrekende vergelijking van de uren verbergt het resultaat voor codediensten niet', async ({ page }) => {
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, plan: null, codeWijzigingen: [] });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Het verschil per chauffeur kon niet berekend worden.');
  await expect(codeVak(page)).toContainText('Geen wijzigingen in de codediensten.');
});

test('een onvolledige vergelijking geeft geen vals geruststellend bericht', async ({ page }) => {
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, plan: PLAN, codeWijzigingen: [{ dag: PERIODE.van, code: 'GAR', nu: [] }] });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  await expect(codeVak(page)).toContainText('De codediensten konden niet vergeleken worden.');
  await expect(codeVak(page)).not.toContainText('Geen wijzigingen');
  await expect(importKnop(page)).toBeEnabled();
});

test('het voorbeeld toont per chauffeur de dagen die veranderen, de waarschuwing over de ruil en de knop blijven', async ({ page }) => {
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, ruilenNietToepasbaar: [RUIL], plan: PLAN });
  await kiesBestand(page, KLEIN);

  const vak = planVak(page);
  await expect(vak).toBeVisible({ timeout: 15_000 });
  // Zonder gekozen periode staat er nog geen plan.
  await expect(vak).toContainText('Kies eerst de importperiode hierboven.');
  await expect(vak.getByRole('listitem')).toHaveCount(0);
  await kiesPeriode(page);
  await expect(vak).toContainText('3 chauffeurs, 4 dagen veranderen (1 erbij, 1 weg, 2 gewijzigd).');
  // De ruil die de import zou terugdraaien: de dienst gaat weg bij wie hem kreeg en komt bij een derde.
  const rijen = vak.getByRole('listitem');
  await expect(rijen.filter({ hasText: 'Testchauffeur 01' }).first()).toContainText('16/09/2030');
  await expect(rijen.filter({ hasText: 'Testchauffeur 01' }).first()).toContainText('weg');
  await expect(rijen.filter({ hasText: 'Testchauffeur 02' }).first()).toContainText('erbij');
  await expect(rijen.filter({ hasText: 'Testchauffeur 03' }).first()).toContainText('dienst 2102, 06:10 tot 14:02, wordt dienst 2103, 13:55 tot 21:40');
  await expect(vak.getByRole('button', { name: /Toon/ })).toHaveCount(0);
  // Ook bij een oudere server blijft de grens van het overzicht met uren duidelijk.
  await expect(codeVak(page)).toContainText('De codediensten konden niet vergeleken worden.');
  await expect(vak).toContainText(GRENS);
  // De bestaande waarschuwing en de knop staan er zoals altijd.
  await expect(venster(page).getByText('Doorgevoerde ruilen die niet in deze Excel passen')).toBeVisible();
  await expect(venster(page).getByText('Controle nodig vóór import')).toBeVisible();
  await expect(importKnop(page)).toBeEnabled();
});

test('verandert er niets, dan zegt het voorbeeld dat; zonder plan staat er één neutrale regel en kan de import gewoon door', async ({ page }) => {
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, plan: GEEN_WIJZIGINGEN });
  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  // Het plan vergelijkt de rijen van de planning: de lege staat belooft dus
  // alleen iets over de diensten met uren, en zegt erbij wat er niet in staat
  // (een schoolrit of bureaudag die van chauffeur wisselt; tegenlezing ronde 6).
  await expect(planVak(page)).toContainText('Geen wijzigingen in de diensten met uren.');
  await expect(planVak(page)).not.toContainText('Geen wijzigingen voor de chauffeurs');
  await expect(planVak(page)).toContainText(GRENS);
  await expect(importKnop(page)).toBeEnabled();
  await venster(page).getByRole('button', { name: 'Annuleren' }).click();
  await expect(venster(page)).toHaveCount(0);

  // Geen plan in het antwoord, een plan dat null is, of een plan in een
  // onverwachte vorm: nooit "geen wijzigingen", nooit een halve lijst.
  const kapot = [
    VOORBEELD,
    { ...VOORBEELD, plan: null },
    { ...VOORBEELD, plan: { chauffeurs: [], totaal: {} } },
    { ...VOORBEELD, plan: { ...PLAN, totaal: { ...PLAN.totaal, chauffeurs: 0 } } },
    { ...VOORBEELD, plan: { ...PLAN, chauffeurs: [{ id: 'c1', naam: 'Testchauffeur 01', dagen: [{ dag: 'morgen', was: [], wordt: ['x'], soort: 'erbij' }] }], totaal: { chauffeurs: 1, dagen: 1, erbij: 1, weg: 0, gewijzigd: 0 } } },
  ];
  for (const antwoord of kapot) {
    await page.unroute('**/api/planning-matrix/preview');
    await voorbeeldMet(page, antwoord);
    await kiesBestand(page, KLEIN);
    await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
    // De periode is gekozen en het voorbeeld is ervoor berekend (kiesPeriode
    // wacht daarop): de neutrale regel gaat dus over het plan, niet over een
    // periode die nog ontbreekt.
    await kiesPeriode(page);
    await expect(planVak(page)).toContainText('Het verschil per chauffeur kon niet berekend worden.');
    await expect(planVak(page)).not.toContainText('Geen wijzigingen');
    // Zonder plan ook geen regel over wat er niet in staat.
    await expect(planVak(page)).not.toContainText(GRENS);
    await expect(planVak(page).getByRole('listitem')).toHaveCount(0);
    await expect(importKnop(page)).toBeEnabled();
    await venster(page).getByRole('button', { name: 'Annuleren' }).click();
    await expect(venster(page)).toHaveCount(0);
  }
});

test('een geblokkeerde import toont geen plan', async ({ page }) => {
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, unknownCodes: ['xyz'], plan: null });
  await kiesBestand(page, KLEIN);
  await expect(venster(page).getByText('Import geblokkeerd')).toBeVisible({ timeout: 15_000 });
  await expect(planVak(page)).toHaveCount(0);
  await expect(venster(page).getByText('Het verschil per chauffeur kon niet berekend worden.')).toHaveCount(0);
});

const dubbel = {
  date: '2030-09-16', driverId: '4', driverName: 'Chauffeur B', diensten: ['2101', '2102'],
  ruilen: [{ id: 's1', dienst: '2101', van: 'Chauffeur A', naar: 'Chauffeur B' }],
};

const gedeeld = (dienst: string) => ({
  date: dubbel.date, dienst, kolommen: ['Chauffeur A', 'Chauffeur B'],
  ruilen: [{ ...dubbel.ruilen[0], dienst }],
});

for (const stap of ['voorbeeld', 'bevestiging']) {
  test(`dezelfde schoolrit na de ruil blokkeert bij ${stap}, een andere periode kan wel`, async ({ page }) => {
    await openBeheerPlanning(page);
    const { dienst, kolommen, ruilen } = gedeeld('EEK6');
    const conflict = { ...dubbel, diensten: [dienst], ruilen, dubbeleSchoolritten: [{ dienst, kolommen }] };
    await page.route('**/api/planning-matrix/preview', route => {
      const blok = stap === 'voorbeeld' && route.request().postDataJSON().periode?.van !== '2030-09-17';
      return route.fulfill({ json: { ...VOORBEELD, dienstConflicten: blok ? [conflict] : [], plan: blok ? null : PLAN } });
    });
    await page.route('**/api/planning-matrix/import', route => route.fulfill({
      status: 400, json: { error: 'Import geblokkeerd', blocked: true, dienstConflicten: [conflict] },
    }));
    await kiesBestand(page, KLEIN);
    await kiesPeriode(page);
    if (stap === 'bevestiging') await importKnop(page).click();
    const vak = venster(page).getByRole('region', { name: 'Dubbele diensten' });
    await expect(vak).toContainText('Schoolrit EEK6 staat in Excel bij Chauffeur A, Chauffeur B.');
    await expect(vak).toContainText('Chauffeur B · 16/09/2030');
    await expect(vak.getByText('Ruil van EEK6 · Chauffeur A → Chauffeur B')).toHaveCount(1);
    await expect(importKnopElk(page)).toBeDisabled();
    await expect(planVak(page)).toHaveCount(0);
    await typDatum(veldVan(page), '2030-09-17');
    await expect(importKnop(page)).toBeEnabled();
    await expect(vak).toHaveCount(0);
  });
}

for (const dienst of ['BUR', 'GAR', 'BD']) {
  test(`dezelfde ${dienst} na de ruil geeft alleen een waarschuwing en laat de import toe`, async ({ page }) => {
    await openBeheerPlanning(page);
    const gedeeldeCodediensten = [gedeeld(dienst)];
    await voorbeeldMet(page, { ...VOORBEELD, gedeeldeCodediensten, plan: PLAN });
    await page.route('**/api/planning-matrix/import', route => route.fulfill({ json: {
      success: true, importedDays: 1, generatedShifts: 0, gedeeldeCodediensten,
    } }));
    await kiesBestand(page, KLEIN);
    await kiesPeriode(page);
    await expect(venster(page).getByText('Controle nodig vóór import')).toBeVisible();
    await expect(venster(page).getByText(dienst + ' · 16/09/2030', { exact: true })).toBeVisible();
    await expect(venster(page).getByText('Ruil van ' + dienst + ' · Chauffeur A → Chauffeur B')).toBeVisible();
    await importKnop(page).click();
    await expect(venster(page)).toHaveCount(0);
    await expect(page.getByRole('status').filter({ hasText: 'Controleer na de ruil wie ' + dienst })).toContainText('Chauffeur A, Chauffeur B');
  });
}

test('dubbele tijdvakken van één gesplitste dienst tonen de uren en de ruil één keer', async ({ page }) => {
  await openBeheerPlanning(page);
  const conflict = { ...dubbel, diensten: ['2101'], dubbeleTijdvakken: [
    { dienst: '2101', startTime: '06:10', endTime: '09:15' },
    { dienst: '2101', startTime: '14:20', endTime: '17:30' },
  ] };
  await voorbeeldMet(page, { ...VOORBEELD, dienstConflicten: [conflict], plan: null });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  const vak = venster(page).getByRole('region', { name: 'Dubbele diensten' });
  await expect(vak).toContainText('Chauffeur B · 16/09/2030');
  await expect(vak.getByText('Twee keer dienst 2101 (06:10–09:15)')).toBeVisible();
  await expect(vak.getByText('Twee keer dienst 2101 (14:20–17:30)')).toBeVisible();
  await expect(vak.getByText('Ruil van 2101 · Chauffeur A → Chauffeur B')).toHaveCount(1);
  await expect(vak).not.toContainText('Dienstnummers');
  await expect(importKnopElk(page)).toBeDisabled();
  await expect(planVak(page)).toHaveCount(0);
});

test('de schoolrit staat bij de ruil in de blokkade, ook zonder tijdregels', async ({ page }) => {
  await openBeheerPlanning(page);
  const conflict = { ...dubbel, diensten: ['2102', 'EEK8'], ruilen: [{ ...dubbel.ruilen[0], dienst: 'EEK8' }] };
  await voorbeeldMet(page, { ...VOORBEELD, dienstConflicten: [conflict], plan: null });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  const vak = venster(page).getByRole('region', { name: 'Dubbele diensten' });
  await expect(vak).toContainText('Dienstnummers 2102, EEK8');
  await expect(vak).toContainText('Ruil van EEK8 · Chauffeur A → Chauffeur B');
  await expect(importKnopElk(page)).toBeDisabled();
});

test('gepland verlof bij GAR toont de details en laat importeren toe', async ({ page }) => {
  await openBeheerPlanning(page);
  const verlofBijCodediensten = [{ driverId: '4', driverName: 'Chauffeur B', date: '2030-09-16', serviceNumber: 'GAR' }];
  await voorbeeldMet(page, { ...VOORBEELD, verlofBijCodediensten, plan: PLAN });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  await expect(venster(page).getByText('Controle nodig vóór import')).toBeVisible();
  await expect(venster(page).getByText('Chauffeur B · 16/09/2030 · GAR')).toBeVisible();
  await expect(venster(page).getByText(/Gepland verlof bij een codedienst/)).toBeVisible();
  await expect(importKnop(page)).toBeEnabled();
});

test('verlof bij codediensten telt elke opdracht en blijft een waarschuwing bij dicht- en openklappen', async ({ page }) => {
  await openBeheerPlanning(page);
  const verlofBijCodediensten = [
    { driverId: '4', driverName: 'Chauffeur B', date: '2030-09-16', serviceNumber: 'BUR' },
    { driverId: '3', driverName: 'Chauffeur A', date: '2030-09-17', serviceNumber: 'EEK6' },
  ];
  await voorbeeldMet(page, { ...VOORBEELD, verlofBijCodediensten, plan: PLAN });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  const kop = venster(page).getByRole('button', { name: /Gepland verlof bij een codedienst\s*2/i });
  const uitleg = venster(page).getByText('Dit verlof houdt de import niet tegen. Controleer wie deze opdrachten uitvoert.');
  await expect(kop).toHaveAttribute('aria-expanded', 'true');
  await expect(uitleg).toBeVisible();
  await expect(venster(page).getByText('Chauffeur B · 16/09/2030 · BUR')).toBeVisible();
  await expect(venster(page).getByText('Chauffeur A · 17/09/2030 · EEK6')).toBeVisible();
  await kop.click();
  await expect(kop).toHaveAttribute('aria-expanded', 'false');
  await expect(importKnop(page)).toBeEnabled();
  await kop.press('Enter');
  await expect(kop).toHaveAttribute('aria-expanded', 'true');
  await expect(uitleg).toBeVisible();
  await expect(importKnop(page)).toBeEnabled();
});

test('een waarschuwing voor GAR laat een verlofconflict bij een gewone dienst geblokkeerd', async ({ page }) => {
  await openBeheerPlanning(page);
  const verlofBijCodediensten = [{ driverId: '4', driverName: 'Chauffeur B', date: '2030-09-16', serviceNumber: 'GAR' }];
  const verlofConflicts = [{
    driverId: '3', driverName: 'Chauffeur A', date: '2030-09-17', serviceNumber: '2101',
    leaveStart: '2030-09-17', leaveEnd: '2030-09-18',
  }];
  await voorbeeldMet(page, { ...VOORBEELD, verlofBijCodediensten, verlofConflicts, plan: null });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  await expect(venster(page).getByText('Import geblokkeerd')).toBeVisible();
  await expect(venster(page).getByText('Chauffeur B · 16/09/2030 · GAR')).toBeVisible();
  await expect(venster(page).getByText(/17\/09\/2030, dienst 2101/)).toBeVisible();
  await expect(importKnopElk(page)).toBeDisabled();
});

test('ontbrekende uren blijven een waarschuwing en geven geen groen oordeel', async ({ page }) => {
  await openBeheerPlanning(page);
  const controleMelding = 'Controleer de diensten zonder geldige uren in het Dienstoverzicht (2102).';
  await voorbeeldMet(page, { ...VOORBEELD, servicesWithoutSegments: ['2102'], controleMelding, plan: PLAN });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  await expect(venster(page).getByText('Controle nodig vóór import')).toBeVisible();
  await expect(venster(page).getByText(controleMelding)).toBeVisible();
  await expect(venster(page).getByText('Klaar voor import')).toHaveCount(0);
  await expect(importKnop(page)).toBeEnabled();
});

test('heropbouw zonder gewijzigde regels blijft waarschuwen voor ontbrekende uren', async ({ page }) => {
  await openBeheerPlanning(page);
  const controleMelding = 'Controleer de diensten zonder geldige uren in het Dienstoverzicht (2102).';
  const plan = { ...GEEN_WIJZIGINGEN, controleMelding, ruilen: { toegepast: 0, nietToepasbaar: 0 } };
  await page.route('**/api/planning/sync-from-matrix*', route => route.fulfill({ json: { droog: true, plan } }));
  await page.getByRole('button', { name: 'Planning opnieuw opbouwen', exact: true }).click();
  const dialoog = page.getByRole('dialog', { name: 'Planning opnieuw opbouwen' });
  await expect(dialoog.getByText(controleMelding)).toBeVisible();
  await expect(dialoog.getByText('Niets te doen')).toHaveCount(0);
});

test('dubbele diensten tonen de ruil en blokkeren alleen de betrokken periode', async ({ page }) => {
  await openBeheerPlanning(page);
  let aanvragen = 0;
  await page.route('**/api/planning-matrix/import', route => {
    aanvragen++;
    return route.fulfill({ json: { success: true } });
  });
  await page.route('**/api/planning-matrix/preview', route => {
    const vrij = route.request().postDataJSON().periode?.van === '2030-09-17';
    return route.fulfill({ json: { ...VOORBEELD, dienstConflicten: vrij ? [] : [dubbel], plan: vrij ? PLAN : null } });
  });
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  const vak = venster(page).getByRole('region', { name: 'Dubbele diensten' });
  await expect(vak).toContainText('Chauffeur B · 16/09/2030');
  await expect(vak).toContainText('Dienstnummers 2101, 2102');
  await expect(vak).toContainText('Ruil van 2101 · Chauffeur A → Chauffeur B');
  for (const veld of [veldVan(page), veldTot(page)]) {
    expect(await veld.evaluate(el => el.scrollWidth <= el.clientWidth + 1)).toBe(true);
  }
  await expect(importKnopElk(page)).toBeDisabled();
  await expect(planVak(page)).toHaveCount(0);
  await typDatum(veldVan(page), '2030-09-17');
  await expect(importKnop(page)).toBeEnabled();
  await expect(vak).toHaveCount(0);
  await expect(venster(page).getByText(/Ook schoolritten, bureau en garage tellen mee/)).toBeVisible();
  expect(aanvragen).toBe(0);
});

test('een nieuwe dubbele dienst bij bevestiging trekt het oude plan in en laat de reden in beeld', async ({ page }) => {
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, dienstConflicten: [], plan: PLAN });
  await page.route('**/api/planning-matrix/import', route => route.fulfill({
    status: 400, json: { error: 'Import geblokkeerd door een nieuwe ruil.', blocked: true, dienstConflicten: [dubbel] },
  }));
  await kiesBestand(page, KLEIN);
  await kiesPeriode(page);
  await expect(planVak(page)).toBeVisible();
  await importKnop(page).click();
  await expect(venster(page).getByText('Import geblokkeerd', { exact: true })).toBeVisible();
  await expect(venster(page).getByRole('region', { name: 'Dubbele diensten' })).toContainText('Chauffeur B · 16/09/2030');
  await expect(importKnopElk(page)).toBeDisabled();
  await expect(planVak(page)).toHaveCount(0);
});

test('bij meerdere dubbele diensten blijft elke conflictdag bereikbaar', async ({ page }) => {
  await openBeheerPlanning(page);
  const dienstConflicten = Array.from({ length: 5 }, (_, i) => ({ ...dubbel, date: '2030-09-' + (16 + i) }));
  await voorbeeldMet(page, { ...VOORBEELD, dienstConflicten, plan: null });
  await kiesBestand(page, KLEIN);
  const vak = venster(page).getByRole('region', { name: 'Dubbele diensten' });
  await expect(vak.getByRole('listitem')).toHaveCount(4);
  await vak.getByRole('button', { name: /Toon 1 meer/ }).click();
  await expect(vak.getByRole('listitem')).toHaveCount(5);
  await expect(vak).toContainText('Chauffeur B · 20/09/2030');
  await expect(importKnopElk(page)).toBeDisabled();
});

test('een lang plan: de eerste tien chauffeurs, de rest met Toon meer', async ({ page }) => {
  const chauffeurs = Array.from({ length: 12 }, (_, i) => ({
    id: `c${i + 1}`, naam: `Testchauffeur ${String(i + 1).padStart(2, '0')}`,
    dagen: [{ dag: '2030-09-16', was: [], wordt: [dienst('2101', '05:42', '13:10')], soort: 'erbij' }],
  }));
  await openBeheerPlanning(page);
  await voorbeeldMet(page, { ...VOORBEELD, plan: { ...PLAN, chauffeurs, totaal: { chauffeurs: 12, dagen: 12, erbij: 12, weg: 0, gewijzigd: 0 } } });
  await kiesBestand(page, KLEIN);

  const vak = planVak(page);
  await expect(vak).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await expect(vak).toContainText('12 chauffeurs, 12 dagen veranderen (12 erbij).');
  await expect(vak.getByText('Testchauffeur 10', { exact: true })).toBeVisible();
  await expect(vak.getByText('Testchauffeur 11', { exact: true })).toHaveCount(0);
  const meer = vak.getByRole('button', { name: /Toon 2 meer/ });
  await expect(meer).toContainText('10 van 12');
  await meer.click();
  await expect(vak.getByText('Testchauffeur 12', { exact: true })).toBeVisible();
  await expect(vak.getByRole('button', { name: /Toon/ })).toHaveCount(0);
  // Meer tonen is geen beslissing: de knop Importeren staat waar hij stond.
  await expect(importKnop(page)).toBeEnabled();
});

type PlanDag = { dag: string; was: string[]; wordt: string[]; soort: 'erbij' | 'weg' | 'gewijzigd' };
/** Een plan waarvan de totalen bij de lijst passen, anders weigert het scherm het. */
const planMet = (chauffeurs: Array<{ id: string; naam: string; dagen: PlanDag[] }>) => {
  const dagen = chauffeurs.flatMap((c) => c.dagen);
  const tel = (soort: PlanDag['soort']) => dagen.filter((d) => d.soort === soort).length;
  return { ...PLAN, chauffeurs, totaal: { chauffeurs: chauffeurs.length, dagen: dagen.length, erbij: tel('erbij'), weg: tel('weg'), gewijzigd: tel('gewijzigd') } };
};

test('de telling van het plan: enkelvoud en meervoud, alleen de soorten die voorkomen, de dagen in de volgorde van de server', async ({ page }) => {
  const a = dienst('2101', '05:42', '13:10');
  const b = dienst('2102', '06:10', '14:02');
  const gevallen = [
    {
      plan: planMet([{ id: 'c1', naam: 'Testchauffeur 01', dagen: [{ dag: '2030-09-16', was: [], wordt: [a], soort: 'erbij' }] }]),
      regel: '1 chauffeur, 1 dag verandert (1 erbij).',
      rijen: [['16/09/2030', 'erbij', a]],
    },
    {
      // De regel noemt altijd eerst erbij, dan weg, dan gewijzigd; de dagen eronder staan op datum.
      plan: planMet([{ id: 'c1', naam: 'Testchauffeur 01', dagen: [
        { dag: '2030-09-16', was: [a], wordt: [b], soort: 'gewijzigd' },
        { dag: '2030-09-17', was: [a], wordt: [], soort: 'weg' },
        { dag: '2030-09-18', was: [], wordt: [b], soort: 'erbij' },
      ] }]),
      regel: '1 chauffeur, 3 dagen veranderen (1 erbij, 1 weg, 1 gewijzigd).',
      rijen: [['16/09/2030', 'gewijzigd', `${a}, wordt ${b}`], ['17/09/2030', 'weg', a], ['18/09/2030', 'erbij', b]],
    },
    {
      plan: planMet(['Testchauffeur 02', 'Testchauffeur 01'].map((naam) => ({ id: naam, naam, dagen: [{ dag: '2030-09-16', was: [a], wordt: [], soort: 'weg' }] }))),
      regel: '2 chauffeurs, 2 dagen veranderen (2 weg).',
      rijen: [['16/09/2030', 'weg', a], ['16/09/2030', 'weg', a]],
    },
  ];
  await openBeheerPlanning(page);
  for (const { plan, regel, rijen } of gevallen) {
    await voorbeeldMet(page, { ...VOORBEELD, plan });
    await kiesBestand(page, KLEIN);
    await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
    await kiesPeriode(page);
    await expect(planVak(page).getByRole('status')).toHaveText(regel);
    // De namen in de volgorde van de server: het scherm sorteert niet zelf.
    await expect(planVak(page).getByText(/^Testchauffeur \d\d$/)).toHaveText(plan.chauffeurs.map((c) => c.naam));
    const dagen = planVak(page).locator('ul ul > li');
    await expect(dagen).toHaveCount(rijen.length);
    for (const [i, cellen] of rijen.entries()) await expect(dagen.nth(i).locator('span')).toHaveText(cellen);
    await venster(page).getByRole('button', { name: 'Annuleren' }).click();
    await expect(venster(page)).toHaveCount(0);
    await page.unroute('**/api/planning-matrix/preview');
  }
});

test('Toon meer in het plan houdt teller en focus bij, en een andere periode of een ander bestand begint weer bij tien', async ({ page }) => {
  await openBeheerPlanning(page);
  // Het bestand loopt zelf precies over de gekozen periode. Bij een tweede
  // bestand met datzelfde bereik verschilt alleen nog de bestandsnaam.
  const bereik = { startDate: PERIODE.van, endDate: PERIODE.tot, fileStartDate: PERIODE.van, fileEndDate: PERIODE.tot };
  const plan = planMet(Array.from({ length: 23 }, (_, i) => ({
    id: `c${i + 1}`, naam: `Testchauffeur ${String(i + 1).padStart(2, '0')}`,
    dagen: [{ dag: '2030-09-16', was: [], wordt: [dienst('2101', '05:42', '13:10')], soort: 'erbij' }],
  })));
  await voorbeeldMet(page, { ...VOORBEELD, ...bereik, plan });
  const namen = planVak(page).getByText(/^Testchauffeur \d\d$/);
  const meer = planVak(page).getByRole('button', { name: /^Toon \d+ meer/ });
  const verwachtStand = async (getoond: number, volgende: number) => {
    await expect(namen).toHaveCount(getoond);
    await expect(meer).toContainText(`Toon ${volgende} meer`);
    await expect(meer).toContainText(`${getoond} van 23`);
  };
  /** Met het toetsenbord: de knop blijft dezelfde, dus de focus blijft erop staan. */
  const toonMeer = async () => {
    await meer.focus();
    await page.keyboard.press('Enter');
  };

  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await verwachtStand(10, 10);
  await toonMeer();
  await verwachtStand(20, 3);
  await expect(meer).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(namen).toHaveCount(23);
  await expect(meer).toHaveCount(0);

  // Een andere periode van hetzelfde bestand.
  await kiesPeriode(page, { van: ANDERE_VAN, tot: PERIODE.tot });
  await verwachtStand(10, 10);
  await kiesPeriode(page);
  await verwachtStand(10, 10);
  await toonMeer();
  await verwachtStand(20, 3);

  // Een ander bestand over dezelfde periode. Escape wist niets bij het sluiten.
  await page.keyboard.press('Escape');
  await expect(venster(page)).toHaveCount(0);
  await page.locator('input[type="file"][accept*=".xls"]').setInputFiles({ name: 'Dienstregeling ander.xls', mimeType: 'application/vnd.ms-excel', buffer: KLEIN });
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await verwachtStand(10, 10);
  await expect(importKnop(page)).toBeEnabled();
});

test('een ander bestand terwijl het vorige nog rekent: alleen het antwoord van het laatste bestand telt', async ({ page }) => {
  await openBeheerPlanning(page);
  let laatLos: () => void = () => {};
  const vastgehouden = new Promise<void>((klaar) => { laatLos = klaar; });
  let uploads = 0;
  let laatAntwoordVerstuurd = false;
  await page.route('**/api/planning-matrix/preview', async (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.periode?.van === ANDERE_VAN) {
      // De herberekening van het EERSTE bestand: komt pas terug nadat het tweede bestand er al staat.
      await vastgehouden;
      await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, startDate: body.periode.van, generatedShifts: 111, plan: planVan('Vorig Bestand') }) });
      laatAntwoordVerstuurd = true;
      return;
    }
    // Het bestand zelf, of de eerste periode die de planner kiest: meteen een
    // antwoord, met het plan van het bestand dat er op dat moment staat.
    if (!body.periode) uploads += 1;
    await route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, plan: planVan(uploads === 1 ? 'Eerste Bestand' : 'Tweede Bestand') }) });
  });

  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Eerste Bestand');
  // Een andere periode: het plan van de vorige periode verdwijnt meteen.
  const van = veldVan(page);
  await van.fill(dmj(ANDERE_VAN));
  await van.press('Enter');
  await expect(planVak(page)).toContainText('Het verschil per chauffeur wordt opnieuw berekend…');
  await expect(planVak(page)).not.toContainText('Eerste Bestand');
  await expect(codeVak(page)).toHaveCount(0);
  await expect(importKnop(page)).toBeDisabled();

  // Het venster sluiten en een ander bestand kiezen terwijl die herberekening nog loopt.
  await van.blur();
  await page.keyboard.press('Escape');
  await expect(venster(page)).toHaveCount(0);
  await kiesBestand(page, Buffer.from('een andere werkmap'));
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  // Het nieuwe bestand begint zonder periode, ook al stond er net een (Escape
  // wist niets), en wacht niet op de herberekening van het vorige bestand die
  // nog altijd onderweg is: geen "Bijwerken…", geen "wordt opnieuw berekend".
  await verwachtGeenPeriode(page);
  await expect(venster(page).getByText('Bijwerken…')).toHaveCount(0);
  await expect(planVak(page)).toContainText('Kies eerst de importperiode hierboven.');
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Tweede Bestand');

  // Nu pas komt het antwoord van het eerste bestand: het raakt niets meer.
  laatLos();
  await expect.poll(() => laatAntwoordVerstuurd).toBe(true);
  await page.waitForTimeout(400);
  await expect(planVak(page)).toContainText('Tweede Bestand');
  await expect(venster(page)).not.toContainText('Vorig Bestand');
  await expect(veldVan(page)).toHaveValue(dmj(PERIODE.van));
  await expect(veldTot(page)).toHaveValue(dmj(PERIODE.tot));
  // En de knop wacht niet eeuwig op een herberekening die niet meer meetelt.
  await expect(importKnop(page)).toBeEnabled();
});

test('mislukt de herberekening voor een andere periode, dan staat er geen plan van de vorige periode', async ({ page }) => {
  await openBeheerPlanning(page);
  await page.route('**/api/planning-matrix/preview', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    // Het bestand en de eerste gekozen periode slagen; de andere periode mislukt.
    return body.periode?.van === ANDERE_VAN
      ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Import-voorbeeld maken is mislukt.' }) })
      : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, plan: PLAN }) });
  });
  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Testchauffeur 03');

  const van = veldVan(page);
  await van.fill(dmj(ANDERE_VAN));
  await van.press('Enter');
  await expect(planVak(page)).toContainText('Het verschil per chauffeur kon niet berekend worden.');
  await expect(planVak(page)).not.toContainText('Testchauffeur');
  await expect(planVak(page)).not.toContainText(GRENS);
  // Beide datums staan er, maar het voorbeeld in beeld is van de vorige
  // periode: de import blijft dicht, en het scherm zegt waarom (niet "kies
  // eerst de periode": die is gekozen).
  await expect(importKnop(page)).toBeDisabled();
  await expect(geenPeriodeRegel(page)).toHaveCount(0);
  await expect(venster(page).getByText('Het voorbeeld voor deze periode is niet berekend. Tot dan wordt er niets geïmporteerd.')).toBeVisible();
});

test('na een mislukte herberekening brengt Opnieuw berekenen het voorbeeld van de gekozen periode terug', async ({ page }) => {
  await openBeheerPlanning(page);
  const periodes: Array<{ van: string; tot: string }> = [];
  let pogingen = 0;
  await page.route('**/api/planning-matrix/preview', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.periode) periodes.push(body.periode);
    if (body.periode?.van === ANDERE_VAN && (pogingen += 1) === 1) {
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Import-voorbeeld maken is mislukt.' }) });
    }
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, plan: planVan(body.periode?.van === ANDERE_VAN ? 'Andere Periode' : 'Eerste Periode') }) });
  });
  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Eerste Periode');

  const van = veldVan(page);
  await van.fill(dmj(ANDERE_VAN));
  await van.press('Enter');
  const opnieuw = venster(page).getByRole('button', { name: 'Opnieuw berekenen' });
  await expect(opnieuw).toBeVisible();
  await expect(importKnop(page)).toBeDisabled();
  // Dezelfde datum opnieuw intikken geeft niets door: zonder deze knop zat de
  // planner vast zodra de melding met "Opnieuw proberen" weg is.
  await van.blur();
  await opnieuw.click();
  await expect(planVak(page)).toContainText('Andere Periode');
  await expect(opnieuw).toHaveCount(0);
  await expect(importKnop(page)).toBeEnabled();
  expect(periodes).toEqual([PERIODE, { van: ANDERE_VAN, tot: PERIODE.tot }, { van: ANDERE_VAN, tot: PERIODE.tot }]);
});

test('Opnieuw proberen van een mislukte herberekening raakt het voorbeeld van een ander bestand niet', async ({ page }) => {
  await openBeheerPlanning(page);
  let uploads = 0;
  let herberekeningen = 0;
  await page.route('**/api/planning-matrix/preview', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    if (body.periode?.van === ANDERE_VAN) {
      herberekeningen += 1;
      // De eerste herberekening mislukt; een volgende zou het plan van het EERSTE bestand geven.
      return herberekeningen === 1
        ? route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Import-voorbeeld maken is mislukt.' }) })
        : route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, startDate: body.periode.van, generatedShifts: 111, plan: planVan('Vorig Bestand') }) });
    }
    // Het bestand zelf, of de eerste periode die de planner kiest: het plan
    // van het bestand dat er op dat moment staat.
    if (!body.periode) uploads += 1;
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, plan: planVan(uploads === 1 ? 'Eerste Bestand' : 'Tweede Bestand') }) });
  });

  await kiesBestand(page, KLEIN);
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Eerste Bestand');
  const van = veldVan(page);
  await van.fill(dmj(ANDERE_VAN));
  await van.press('Enter');
  const opnieuw = page.getByRole('button', { name: 'Opnieuw proberen' });
  await expect(opnieuw).toBeVisible();

  // Het venster sluiten en een ander bestand kiezen; de melding van het vorige bestand staat er nog.
  await van.blur();
  await page.keyboard.press('Escape');
  await expect(venster(page)).toHaveCount(0);
  await kiesBestand(page, Buffer.from('een andere werkmap'));
  await expect(planVak(page)).toBeVisible({ timeout: 15_000 });
  await verwachtGeenPeriode(page);
  await kiesPeriode(page);
  await expect(planVak(page)).toContainText('Tweede Bestand');
  await expect(opnieuw).toBeVisible();
  await opnieuw.click();

  // Die knop hoort bij het vorige bestand: er vertrekt niets en er verandert niets.
  await page.waitForTimeout(400);
  expect(herberekeningen).toBe(1);
  await expect(planVak(page)).toContainText('Tweede Bestand');
  await expect(venster(page)).not.toContainText('Vorig Bestand');
  await expect(veldVan(page)).toHaveValue(dmj(PERIODE.van));
  await expect(veldTot(page)).toHaveValue(dmj(PERIODE.tot));
  await expect(importKnop(page)).toBeEnabled();
});

// --- Zonder zelf gekozen periode vertrekt er geen import (eigenaar, 22-11) ----
//
// "Zolang ik niet expliciet aanduid … mag er niks geimporteerd worden, enkel de
// gekozen periode." De server is hier nagebootst: de proeven tellen elke POST
// naar /api/planning-matrix/import en lezen wat erin staat.

const volgVerzoeken = async (page: Page) => {
  const voorbeelden: Array<{ periode?: { van: string; tot: string } }> = [];
  const imports: Array<Record<string, unknown>> = [];
  await page.route('**/api/planning-matrix/preview', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    voorbeelden.push(body.periode ? { periode: body.periode } : {});
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ ...VOORBEELD, importedDays: body.periode ? 29 : 123, plan: PLAN }) });
  });
  await page.route('**/api/planning-matrix/import', (route) => {
    const body = JSON.parse(route.request().postData() ?? '{}');
    imports.push(body);
    return route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify({ importedDays: 29, generatedShifts: 400, startDate: body.periode?.van, endDate: body.periode?.tot, unknownCodes: [], unmatchedDrivers: [] }) });
  });
  return { voorbeelden, imports };
};

test('na het kiezen van een bestand zijn Van en Tot en met leeg, staat de knop uit en vertrekt er geen import', async ({ page }) => {
  await openBeheerPlanning(page);
  const { voorbeelden, imports } = await volgVerzoeken(page);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });

  await verwachtGeenPeriode(page);
  await expect(geenPeriodeRegel(page)).toContainText('De cijfers op dit scherm gelden tot dan voor het hele bestand.');
  // Geen plan van het hele bestand in beeld, en geen regel die doet alsof er al een periode is.
  await expect(planVak(page)).toContainText('Kies eerst de importperiode hierboven.');
  await expect(planVak(page).getByRole('listitem')).toHaveCount(0);
  await expect(periodeBerekend(page)).toHaveCount(0);
  // Een klik op de uitgeschakelde knop doet niets (de browser geeft hem niet door).
  await importKnopElk(page).click({ force: true });
  await page.waitForTimeout(300);
  expect(imports).toHaveLength(0);
  // Het voorbeeld van het bestand is één keer gevraagd, zonder periode.
  expect(voorbeelden).toEqual([{}]);
  await expect(venster(page)).toBeVisible();
});

test('met alleen Van of alleen Tot en met blijft de import dicht', async ({ page }) => {
  await openBeheerPlanning(page);
  const { voorbeelden, imports } = await volgVerzoeken(page);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });

  await typDatum(veldVan(page), PERIODE.van);
  await expect(veldVan(page)).toHaveValue(dmj(PERIODE.van));
  await expect(veldTot(page)).toHaveValue('');
  await expect(geenPeriodeRegel(page)).toBeVisible();
  await expect(importKnopElk(page)).toHaveText('Kies eerst de periode');
  await expect(importKnopElk(page)).toBeDisabled();

  // Omgekeerd: alleen Tot en met.
  await typDatum(veldVan(page), '');
  await typDatum(veldTot(page), PERIODE.tot);
  await expect(veldVan(page)).toHaveValue('');
  await expect(veldTot(page)).toHaveValue(dmj(PERIODE.tot));
  await expect(geenPeriodeRegel(page)).toBeVisible();
  await expect(importKnopElk(page)).toHaveText('Kies eerst de periode');
  await expect(importKnopElk(page)).toBeDisabled();
  await expect(planVak(page)).toContainText('Kies eerst de importperiode hierboven.');

  await importKnopElk(page).click({ force: true });
  await page.waitForTimeout(300);
  expect(imports).toHaveLength(0);
  // Een halve periode vraagt ook geen nieuw voorbeeld.
  expect(voorbeelden).toEqual([{}]);
});

test('met beide datums gaat de knop aan en draagt de import precies de periode van de velden', async ({ page }) => {
  await openBeheerPlanning(page);
  const { voorbeelden, imports } = await volgVerzoeken(page);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });
  await verwachtGeenPeriode(page);

  await kiesPeriode(page);
  await expect(geenPeriodeRegel(page)).toHaveCount(0);
  await expect(periodeBerekend(page)).toContainText('29 dagen geselecteerd.');
  await expect(planVak(page)).toContainText('3 chauffeurs, 4 dagen veranderen');
  await expect(importKnopElk(page)).toHaveText('Vervang deze periode');
  await expect(importKnop(page)).toBeEnabled();
  // Het voorbeeld in beeld is voor dezelfde periode gevraagd.
  expect(voorbeelden).toEqual([{}, { periode: PERIODE }]);
  expect(imports).toHaveLength(0);

  // Een veld weer leegmaken sluit de import opnieuw, en de regel zegt over
  // welke periode de cijfers in beeld dan nog gaan (niet meer het hele bestand).
  await typDatum(veldTot(page), '');
  await expect(importKnopElk(page)).toHaveText('Kies eerst de periode');
  await expect(importKnopElk(page)).toBeDisabled();
  await expect(geenPeriodeRegel(page)).toContainText('De cijfers op dit scherm gelden tot dan voor 02/09/2030 t/m 30/09/2030.');
  await expect(planVak(page)).toContainText('Kies eerst de importperiode hierboven.');
  await typDatum(veldTot(page), PERIODE.tot);
  await expect(periodeBerekend(page)).toBeVisible();
  await expect(importKnop(page)).toBeEnabled();
  await expect.poll(() => voorbeelden).toEqual([{}, { periode: PERIODE }, { periode: PERIODE }]);

  await importKnop(page).click();
  await expect(venster(page)).toHaveCount(0);
  expect(imports).toHaveLength(1);
  expect(imports[0].periode).toEqual({ van: PERIODE.van, tot: PERIODE.tot });
  expect(imports[0].filename).toBe('Dienstregeling test.xls');
  await expect(page.getByRole('status').filter({ hasText: 'Matrixplanning geïmporteerd' })).toContainText('02/09/2030 t/m 30/09/2030 vervangen');
});

// Zoals een planner het doet: in het veld staan, de oude datum overtypen en verder gaan, met de muis of met Tab.
const SEPTEMBER = { van: '2030-09-01', tot: '2030-09-30' };
const OKTOBER = { van: '2030-10-01', tot: '2030-10-31' };
const typOver = async (veld: ReturnType<typeof veldVan>, tekst: string, verder: 'klik' | 'tab') => {
  await veld.click();
  await veld.press('ControlOrMeta+a');
  await veld.pressSequentially(tekst);
  if (verder === 'klik') { await venster(veld.page()).getByText('Importperiode', { exact: true }).click(); return; }
  // Tab gaat eerst naar de kalenderknop van het veld, en dan pas verder.
  await veld.press('Tab');
  await veld.page().keyboard.press('Tab');
};

for (const verder of ['klik', 'tab'] as const) {
  for (const [hoe, eerst, dan, volgorde] of [
    ['een maand later, eerst Van', SEPTEMBER, OKTOBER, ['van', 'tot']],
    ['een maand vroeger, eerst Tot en met', OKTOBER, SEPTEMBER, ['tot', 'van']],
  ] as const) {
    test(`${hoe}, en verder met ${verder}: de import vertrekt met de datums die in de velden staan`, async ({ page }) => {
      await openBeheerPlanning(page);
      const { imports } = await volgVerzoeken(page);
      await kiesBestand(page, KLEIN);
      await expect(venster(page)).toBeVisible({ timeout: 15_000 });
      await kiesPeriode(page, eerst);
      await expect(importKnop(page)).toBeEnabled();

      for (const welk of volgorde) await typOver(welk === 'van' ? veldVan(page) : veldTot(page), dmj(dan[welk]), verder);
      await expect(veldVan(page)).toHaveValue(dmj(dan.van));
      await expect(veldTot(page)).toHaveValue(dmj(dan.tot));
      await expect(importKnop(page)).toBeEnabled();
      await importKnop(page).click();
      await expect(venster(page)).toHaveCount(0);
      expect(imports.map((een) => een.periode)).toEqual([dan]);
      await expect(page.getByRole('status').filter({ hasText: 'Matrixplanning geïmporteerd' })).toContainText(`${dmj(dan.van)} t/m ${dmj(dan.tot)} vervangen`);
    });
  }
}

test('een datum telt ook als de kalender erna open en weer dicht gaat zonder keuze', async ({ page }) => {
  await openBeheerPlanning(page);
  const { imports } = await volgVerzoeken(page);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page, SEPTEMBER);
  await veldTot(page).click();
  await veldTot(page).press('ControlOrMeta+a');
  await veldTot(page).pressSequentially(dmj('2030-10-15'));
  await venster(page).getByRole('button', { name: /kalender/i }).last().click();
  await expect(page.locator('[data-iso="2030-10-15"]')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.locator('[data-iso="2030-10-15"]')).toHaveCount(0);
  await expect(veldTot(page)).toHaveValue('15/10/2030');
  await expect(importKnop(page)).toBeEnabled();
  await importKnop(page).click();
  await expect(venster(page)).toHaveCount(0);
  expect(imports.map((een) => een.periode)).toEqual([{ van: SEPTEMBER.van, tot: '2030-10-15' }]);
});

test('een datum die niet telt blijft in het veld staan, houdt de import tegen en zegt waarom', async ({ page }) => {
  await openBeheerPlanning(page);
  const { voorbeelden, imports } = await volgVerzoeken(page);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page, SEPTEMBER);
  const regel = venster(page).getByText('Vervangt alleen 01/09/2030 t/m 30/09/2030.');
  await expect(regel).toBeVisible();

  for (const [tekst, reden] of [['31/09/2030', /bestaat niet/], ['31/08/2030', /Vroegst 01\/09\/2030/]] as const) {
    await typOver(veldVan(page), tekst, 'klik');
    await expect(veldVan(page)).toHaveValue(tekst);
    await expect(venster(page).getByRole('alert').filter({ hasText: reden })).toBeVisible();
    await expect(geenPeriodeRegel(page)).toBeVisible();
    await expect(regel).toHaveCount(0);
    await expect(importKnopElk(page)).toHaveText('Kies eerst de periode');
    await importKnopElk(page).click({ force: true });
  }
  expect(imports).toHaveLength(0);
  expect(voorbeelden).toEqual([{}, { periode: SEPTEMBER }]);
});

test('Annuleren of Escape en hetzelfde bestand opnieuw kiezen: de periode is weer leeg', async ({ page }) => {
  await openBeheerPlanning(page);
  const { voorbeelden, imports } = await volgVerzoeken(page);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });
  await kiesPeriode(page);
  await expect(importKnop(page)).toBeEnabled();

  await venster(page).getByRole('button', { name: 'Annuleren' }).click();
  await expect(venster(page)).toHaveCount(0);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });
  await verwachtGeenPeriode(page);
  await expect(planVak(page)).toContainText('Kies eerst de importperiode hierboven.');

  // Escape wist niets bij het sluiten; het volgende bestand begint toch leeg.
  await kiesPeriode(page);
  await expect(importKnop(page)).toBeEnabled();
  await page.keyboard.press('Escape');
  await expect(venster(page)).toHaveCount(0);
  await kiesBestand(page, KLEIN);
  await expect(venster(page)).toBeVisible({ timeout: 15_000 });
  await verwachtGeenPeriode(page);

  // Elk bestand is zonder periode gevraagd, en er is niets geïmporteerd.
  expect(voorbeelden).toEqual([{}, { periode: PERIODE }, {}, { periode: PERIODE }, {}]);
  expect(imports).toHaveLength(0);
});

// --- Het herstel van een import noemt overal hetzelfde moment (ronde 6, punt 8, deel 3) ---
//
// De importlijst, de bevestiging van "Zet terug" en de melding erna noemen de
// import waarnaar de planning teruggaat. Ze schreven dat moment elk anders
// ("05/11/2026, 00:30" in de lijst en de bevestiging, "05/11, 00:30" in de
// melding) en de laatste import stond er als "9/11/2026, 08:15". Nu overal het
// ene tijdstip van src/lib/format.ts op dezelfde createdAt: de Brusselse dag
// en het Brusselse uur, ook voor een import om 23:30 UTC (bij ons al de
// volgende dag).

const importRij = (id: string, createdAt: string, filename: string) => ({
  id, createdAt, importedDays: 61, detectedDrivers: 24, generatedShifts: 1349, matchedServices: 1349, skippedAbsences: 0,
  unknownCodes: [], unmatchedDrivers: [], filename, importedBy: 'Jarno De Greve', periodStart: null, periodEnd: null,
  snapshotPath: `herstel/${id}.json`,
});
// De vorm van de server (PostgREST: microseconden en +00:00), het nieuwste eerst.
const IMPORTS = [
  importRij('i3', '2026-11-09T07:15:00.123456+00:00', 'november v2.xlsx'),
  // Wat Zet terug doet, zegt de server er per import bij.
  { ...importRij('i2', '2026-11-04T23:30:00.000000+00:00', 'november v1.xlsx'), terugzetUitleg: 'Alleen 01/11/2026 t/m 30/11/2026 gaat terug.' },
  importRij('i1', '2026-10-08T12:02:00.123456+00:00', 'oktober.xlsx'),
];

test('herstel: de importlijst, de bevestiging en de melding erna noemen hetzelfde moment, ook voor een import rond middernacht', async ({ page }) => {
  // Vaste klok in 2026: het jaartal staat er alleen buiten het lopende jaar bij.
  await page.clock.setFixedTime(new Date('2026-11-12T08:00:00Z'));
  const herstelVerzoeken: unknown[] = [];
  await seed(page, {
    user: ADMIN,
    extra: (pad, request) => {
      if (pad.endsWith('/api/planning-matrix/history')) return IMPORTS;
      if (pad.endsWith('/api/planning-matrix/changes-since-import')) return { lastImport: { createdAt: IMPORTS[0].createdAt, importedDays: 61 }, approvedLeave: [], approvedSwaps: [] };
      if (pad.endsWith('/api/planning-matrix/restore')) { herstelVerzoeken.push(request.postDataJSON()); return { ok: true }; }
      return undefined;
    },
  });
  await page.goto('/beheer/planning');
  await expect(page.getByRole('heading', { name: 'Beheer planning', level: 1 })).toBeVisible({ timeout: 15_000 });

  // De laatste import staat in dezelfde vorm, niet meer als "9/11/2026, 08:15".
  await expect(page.getByText(/Laatste import: /)).toContainText('Laatste import: ma 9 nov, 08:15.');

  // De importlijst: één rij per import, elk met haar moment.
  const rij = (bestand: string) => page.locator('div.surface-muted').filter({ hasText: bestand }).filter({ has: page.getByRole('button', { name: 'Zet terug' }) }).last();
  const momentVan = (bestand: string) => rij(bestand).locator('p.tabular-nums').first();
  await expect(momentVan('oktober.xlsx')).toHaveText('do 8 okt, 14:02');
  // 23:30 UTC op woensdag 4 november is in Brussel donderdag 5 november, 00:30.
  await expect(momentVan('november v1.xlsx')).toHaveText('do 5 nov, 00:30');
  const moment = (await momentVan('november v1.xlsx').innerText()).trim();

  // De bevestiging noemt de import waarnaar de planning teruggaat: exact dat moment.
  await rij('november v1.xlsx').getByRole('button', { name: 'Zet terug' }).click();
  const bevestiging = page.getByRole('dialog').filter({ hasText: 'Planning terugzetten?' });
  await expect(bevestiging).toContainText(`Het gaat om de import van ${moment} (november v1.xlsx). Alleen 01/11/2026 t/m 30/11/2026 gaat terug.`);
  await expect(bevestiging).toContainText('de import van do 5 nov, 00:30 (november v1.xlsx)');

  // En de melding na het herstel ook.
  await bevestiging.getByRole('button', { name: 'Zet terug' }).click();
  const melding = page.getByRole('status').filter({ hasText: 'Planning teruggezet' });
  await expect(melding).toContainText(`Planning teruggezet naar de stand van vóór de import van ${moment}.`);
  await expect(melding).toContainText('de import van do 5 nov, 00:30.');
  expect(herstelVerzoeken).toEqual([{ historyId: 'i2', uitleg: 'Alleen 01/11/2026 t/m 30/11/2026 gaat terug.' }]);
  await expect(bevestiging).toHaveCount(0);
});

// ── Ronde 17U: de rij van één import in Recente matriximports. Wat er in een rij
//    staat, wie de knop ziet en wat een tik in gang zet, ligt vast in
//    src/views/admin/ManageSchedulesView.test.tsx; hier wat een echte browser
//    toevoegt, ook in Safari's engine: de plaats van het toetsenbord, een dubbele
//    tik op bevestigen, en de knoppen zolang de server niet antwoordt. ──
test('herstel: annuleren zet het toetsenbord terug op dezelfde knop, een dubbele tik op bevestigen verstuurt één verzoek, en tot het antwoord er is staan alle knoppen Zet terug uit', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await page.clock.setFixedTime(new Date('2026-11-12T08:00:00Z'));
  let lijst = IMPORTS;
  const verstuurd: unknown[] = [];
  let antwoord: (status: number, inhoud: unknown) => void = () => {};
  await seed(page, { user: ADMIN, extra: (pad) => (pad.endsWith('/api/planning-matrix/history') ? lijst : undefined) });
  // Na seed geregistreerd, dus deze route wint van de algemene mock. Het antwoord komt pas als de test het zegt.
  await page.route('**/api/planning-matrix/restore', (route) => {
    verstuurd.push(route.request().postDataJSON());
    antwoord = (status, inhoud) => { void route.fulfill({ status, contentType: 'application/json', body: JSON.stringify(inhoud) }); };
  });
  await page.goto('/beheer/planning');

  // Alleen de knoppen in de lijst: het venster met de bevestiging ligt buiten de inhoud van de pagina.
  const knoppen = page.locator('#hoofdinhoud').getByRole('button', { name: 'Zet terug' });
  await expect(knoppen).toHaveCount(3, { timeout: 15_000 });
  const staan = async (aan: boolean[]) => { for (const [i, ja] of aan.entries()) await expect(knoppen.nth(i)).toBeEnabled({ enabled: ja }); };
  const venster = page.getByRole('dialog');
  const bevestig = venster.getByRole('button', { name: 'Zet terug' });
  const knop = knoppen.nth(1);

  for (const sluit of [() => page.keyboard.press('Escape'), () => venster.getByRole('button', { name: 'Annuleren' }).press('Enter')]) {
    await knop.focus();
    await page.keyboard.press('Enter');
    await expect(venster).toContainText('(november v1.xlsx)');
    await expect(knop).not.toBeFocused();
    await sluit();
    await expect(venster).toHaveCount(0);
    await expect(knop).toBeFocused();
  }
  expect(verstuurd).toEqual([]);

  // Na de eerste tik is het venster op slot. De tweede valt op de pagina eronder, en daar staat elke knop Zet terug uit.
  await knop.click();
  await bevestig.dblclick();
  await expect(venster).toHaveCount(0);
  await staan([false, false, false]);
  await knoppen.first().click({ force: true });
  await expect(venster).toHaveCount(0);
  await expect.poll(() => verstuurd).toEqual([{ historyId: 'i2', uitleg: 'Alleen 01/11/2026 t/m 30/11/2026 gaat terug.' }]);

  antwoord(500, { error: 'Het herstelpunt kon niet gelezen worden.' });
  await expect(page.getByRole('status').filter({ hasText: 'Terugzetten is mislukt.' })).toBeVisible();
  await staan([true, true, true]);
  // Het toetsenbord staat dan niet meer op een knop: toen het venster sloot, stond de knop uit en kon de browser er niet
  // naar terug. Enter opent of verstuurt dus niets.
  expect(await page.evaluate(() => document.activeElement?.closest('button')?.textContent ?? null)).toBeNull();
  await page.keyboard.press('Enter');
  await expect(venster).toHaveCount(0);
  expect(verstuurd).toHaveLength(1);

  // Opnieuw, en nu lukt het. De lijst ververst terwijl ze in beeld staat.
  lijst = [importRij('i4', '2026-11-12T07:55:00.123456+00:00', 'december.xlsx'), ...IMPORTS];
  await knop.click();
  await bevestig.click();
  await expect.poll(() => verstuurd).toEqual([{ historyId: 'i2', uitleg: 'Alleen 01/11/2026 t/m 30/11/2026 gaat terug.' }, { historyId: 'i2', uitleg: 'Alleen 01/11/2026 t/m 30/11/2026 gaat terug.' }]);
  await staan([false, false, false]);
  antwoord(200, { success: true });
  await expect(knoppen).toHaveCount(4);
  await staan([true, true, true, true]);
  await expect(page.getByText('4 imports', { exact: true })).toBeVisible();
  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});
