import { test, expect, type Page } from '@playwright/test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { ADMIN, seed } from './helpers';

/**
 * Controle van de ritbladen op de kaart van een dienstregeling (12-2026), met
 * echte pdfjs op zelfgemaakte PDF's (verzonnen nummers en haltes). De API is
 * nagebootst; de regels zelf staan in src/lib/ritbladControle.test.ts.
 */

const PDF_PAD = '/__test__/ritblad-controle.pdf';
const HUIDIG = { id: 'v-nov', naam: null, geldigVanaf: '2026-11-09', geldigTot: '2030-12-31', status: 'huidig' };
const TOEKOMST = { id: 'v-jan', naam: null, geldigVanaf: '2031-01-01', geldigTot: null, status: 'toekomstig' };
const DIENSTEN = ['2101', '2102', '2103', '2104', '2105', '4511', 'EEK6'].map((serviceNumber, i) => ({ id: `s${i}`, serviceNumber, startTime: '06:00', endTime: '14:00' }));

/** Eén blad per ingang: de kop, haltes, en eventueel een regel onderaan.
 *  `null` = een blad zonder tekst, zoals een scan. */
const maakPdf = async (bladen: ({ kop: string; onderaan?: string } | null)[]) => {
  const pdf = await PDFDocument.create();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  for (const inhoud of bladen) {
    const blad = pdf.addPage([595, 842]);
    if (!inhoud) {
      blad.drawRectangle({ x: 40, y: 400, width: 500, height: 300 });
      continue;
    }
    blad.drawText(inhoud.kop, { x: 40, y: 780, size: 18, font });
    for (let r = 0; r < 14; r++) blad.drawText('Garage - Station - Markt - School - Kerk', { x: 40, y: 740 - r * 24, size: 12, font });
    if (inhoud.onderaan) blad.drawText(inhoud.onderaan, { x: 40, y: 120, size: 12, font });
  }
  return Buffer.from(await pdf.save());
};
const dienst = (nummer: string, onderaan?: string) => ({ kop: `Ritblad dienst ${nummer}`, onderaan });

async function openRitbladen(page: Page, baseURL: string, opties: { thema: 'light' | 'dark'; bewaard?: Buffer }) {
  const url = new URL(PDF_PAD, baseURL).href;
  const bundel = (storagePath: string) => ({ filename: 'ritbladen.pdf', storagePath, uploadedAt: '2026-12-30T08:00:00Z', uploadedBy: 'Test', sizeBytes: 2048, dienstregelingId: null, url });
  let bewaard = opties.bewaard ? 'v-jan-oud.pdf' : null;
  const vragen: string[] = [];
  const fouten: string[] = [];
  page.on('pageerror', (err) => fouten.push(String(err)));
  await page.route(`**${PDF_PAD}`, (route) => { vragen.push('pdf'); return route.fulfill({ contentType: 'application/pdf', body: opties.bewaard }); });
  await seed(page, {
    user: ADMIN, view: 'ritblaadjes', thema: opties.thema,
    extra: (pad, request) => {
      const zoek = new URL(request.url()).searchParams;
      if (pad.endsWith('/api/services') && zoek.get('versie')) { vragen.push(`diensten ${zoek.get('versie')}`); return DIENSTEN; }
      if (pad.endsWith('/api/ritblaadje')) {
        if (request.method() === 'POST') { bewaard = 'v-jan-nieuw.pdf'; return { ...bundel(bewaard), versie: TOEKOMST }; }
        vragen.push(`bundel ${zoek.get('datum')}`);
        return bewaard ? { ...bundel(bewaard), versie: TOEKOMST, terugval: false } : null;
      }
      if (pad.endsWith('/api/ritbladen')) {
        return { datum: '2026-12-30', versie: HUIDIG, bundel: null, vorige: null, bundels: [{ versie: HUIDIG, bundel: null }, { versie: TOEKOMST, bundel: bewaard ? bundel(bewaard) : null }] };
      }
      return undefined;
    },
  });
  await page.goto('/ritbladen');
  const kaart = page.getByRole('region', { name: 'Vanaf 01/01/2031' });
  await expect(kaart).toBeVisible({ timeout: 15_000 });
  return { kaart, vragen, fouten };
}

test('na een oplading zegt de kaart welke diensten geen blad hebben, uit het gekozen bestand', async ({ page, baseURL }) => {
  const { kaart, vragen, fouten } = await openRitbladen(page, baseURL!, { thema: 'light' });
  await kaart.getByRole('button', { name: 'Upload PDF', exact: true }).click();
  await page.locator('input[type="file"][accept*=".pdf"]').setInputFiles({
    name: 'ritbladen.pdf', mimeType: 'application/pdf',
    // 2104 en 2105 ontbreken, 4511 staat alleen als loop op het blad van 2102.
    buffer: await maakPdf([dienst('2101'), dienst('2102', 'Loop 4511'), dienst('2103', 'Aflossing dienst 2101'), null]),
  });
  const uitslag = kaart.getByRole('status');
  await expect(uitslag).toContainText('4 van 6 diensten hebben een blad.', { timeout: 20_000 });
  await expect(uitslag).toContainText('Zonder herkenbaar blad: 2104, 2105');
  await expect(uitslag).toContainText('kijk na: 4511');
  await expect(uitslag).toContainText('1 bladzijde niet te lezen (4). Een dienst zonder herkenbaar blad kan daarop staan');
  await expect(uitslag).toContainText('Niet meegeteld, geen nummer van drie of vier cijfers: EEK6.');
  // De diensten van die dienstregeling, en geen tweede keer downloaden.
  expect(vragen).toEqual(['diensten v-jan']);
  expect(await kaart.evaluate((el) => el.scrollWidth <= el.clientWidth), 'niets steekt buiten de kaart').toBe(true);
  expect(fouten).toEqual([]);
});

test('de knop leest de bewaarde bundel, en de viewer opent intussen gewoon', async ({ page, baseURL }) => {
  const bewaard = await maakPdf(Array.from({ length: 40 }, (_, i) => dienst(i < 5 ? String(2101 + i) : i === 5 ? '4511' : '2101')));
  const { kaart, vragen, fouten } = await openRitbladen(page, baseURL!, { thema: 'dark', bewaard });
  await expect(kaart.getByRole('button', { name: 'Bladen nakijken', exact: true })).toBeVisible();
  await expect(kaart.getByRole('status')).toHaveCount(0);
  expect(vragen).toEqual([]);
  await kaart.getByRole('button', { name: 'Bladen nakijken', exact: true }).click();
  await kaart.getByRole('button', { name: 'Openen', exact: true }).click();
  const viewer = page.getByRole('dialog');
  await expect(viewer.getByRole('img', { name: 'Pagina 1 van de ritblad-bundel' })).toBeVisible({ timeout: 20_000 });
  await viewer.getByRole('button', { name: 'Sluiten', exact: true }).click();
  await expect(kaart.getByRole('status')).toHaveText(/^6 van 6 diensten hebben een blad\./, { timeout: 20_000 });
  expect(vragen).toContain('bundel 2031-01-01');
  await expect(kaart.getByRole('button', { name: 'Opnieuw nakijken', exact: true })).toBeEnabled();
  expect(fouten).toEqual([]);
});

test('een scan is niet te controleren en geeft geen lijst; een kapot bestand zegt dat de controle niet lukte', async ({ page, baseURL }) => {
  const { kaart } = await openRitbladen(page, baseURL!, { thema: 'light' });
  const kies = async (knop: string, buffer: Buffer) => {
    await kaart.getByRole('button', { name: knop, exact: true }).click();
    await page.locator('input[type="file"][accept*=".pdf"]').setInputFiles({ name: 'scan.pdf', mimeType: 'application/pdf', buffer });
  };
  const uitslag = kaart.getByRole('status');
  await kies('Upload PDF', await maakPdf([null, null, null]));
  await expect(uitslag).toContainText('Niet te controleren.', { timeout: 20_000 });
  await expect(uitslag).not.toContainText('2101');
  await kies('Vervangen', Buffer.from('%PDF-1.4 dit is geen echte pdf'));
  await expect(uitslag).toContainText('De controle lukte niet.', { timeout: 20_000 });
  await expect(uitslag).toContainText('De ritbladen zijn bewaard.');
});
