import { expect, type Page } from '@playwright/test';
import { DEFECTEN, TECHNIEKER } from '../scripts/audit-fixtures.mjs';
import { CHAUFFEUR, seed, type Fixture } from './helpers';

/**
 * Een server die foto's bij defecten kent, voor defect-foto.spec.ts en
 * defect-foto-safari.spec.ts. De gewone fixtures (`seed`) geven geen kop
 * `X-Defect-Foto`: daar bestaat het fotoveld dus niet, zoals bij een server
 * waar de kolom nog ontbreekt.
 */
export const GEHEIM = 'GPS 51.0000 N, 3.0000 E';

export type Verkeer = { meldingen: Fixture[]; fotos: { pad: string; groot: string; klein: string }[]; gevraagd: string[]; gewist: string[] };

export async function zetFotoServer(page: Page, opties: { user?: Fixture; view?: string; thema?: 'light' | 'dark'; defecten?: Fixture[]; fotoLukt?: () => boolean; bestandWeg?: boolean } = {}): Promise<Verkeer> {
  const { user = CHAUFFEUR, defecten = DEFECTEN, fotoLukt = () => true } = opties;
  const verkeer: Verkeer = { meldingen: [], fotos: [], gevraagd: [], gewist: [] };
  await seed(page, {
    user, view: opties.view ?? 'mijn-dag', thema: opties.thema,
    extra: (pad, verzoek) => {
      if (!pad.endsWith('/api/defecten')) return undefined;
      if (verzoek.method() !== 'POST') return defecten;
      const melding = JSON.parse(verzoek.postData() ?? 'null') as Fixture;
      verkeer.meldingen.push(melding);
      return { ...DEFECTEN[0], id: 'nieuw', ...melding, foto: false };
    },
  });
  // Na seed: de laatste route wint. Alleen de vraag van het meldvenster krijgt de kop.
  await page.route(/\/api\/defecten\?.*mijn=1/, (route) => route.fulfill({ json: defecten.filter((d) => d.gemeldDoor === user.id), headers: { 'X-Defect-Foto': '1' } }));
  await page.route(/\/api\/defecten\/[^/]+\/foto/, async (route) => {
    const verzoek = route.request();
    const adres = new URL(verzoek.url());
    if (verzoek.method() === 'POST') {
      verkeer.fotos.push({ pad: adres.pathname, ...(JSON.parse(verzoek.postData()!) as { groot: string; klein: string }) });
      return fotoLukt() ? route.fulfill({ status: 201, json: { ok: true } }) : route.abort('internetdisconnected');
    }
    if (verzoek.method() === 'DELETE') { verkeer.gewist.push(adres.pathname); return route.fulfill({ json: { ok: true } }); }
    verkeer.gevraagd.push(`${adres.pathname.split('/')[3]} ${adres.searchParams.get('maat')}`);
    if (opties.bestandWeg) return route.fulfill({ status: 404, json: { error: 'Geen foto.' } });
    return route.fulfill({ contentType: 'image/jpeg', body: await maakJpg(page, 640, 480), headers: { 'Cache-Control': 'no-store' } });
  });
  return verkeer;
}

/** Een echte jpg, getekend door de browser zelf: links rood, rechts blauw. */
export async function maakJpg(page: Page, breed: number, hoog: number): Promise<Buffer> {
  const url = await page.evaluate(([b, h]) => {
    const doek = document.createElement('canvas');
    doek.width = b; doek.height = h;
    const pen = doek.getContext('2d')!;
    pen.fillStyle = '#c03030'; pen.fillRect(0, 0, b / 2, h);
    pen.fillStyle = '#3050c0'; pen.fillRect(b / 2, 0, b / 2, h);
    return doek.toDataURL('image/jpeg', 0.9);
  }, [breed, hoog]);
  return Buffer.from(url.split(',')[1], 'base64');
}

/** Zoals een telefoon ze maakt: liggend bewaard, met "draai een kwartslag" en de plaats in Exif. */
export function alsTelefoonfoto(jpg: Buffer): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 'latin1'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); // één veld: draaiing (0x0112), kort getal, waarde 6
  tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(6, 18);
  const inhoud = Buffer.concat([Buffer.from('Exif\0\0', 'latin1'), tiff, Buffer.from(GEHEIM, 'latin1')]);
  const kop = Buffer.from([0xff, 0xe1, (inhoud.length + 2) >> 8, (inhoud.length + 2) & 0xff]);
  return Buffer.concat([jpg.subarray(0, 2), kop, inhoud, jpg.subarray(2)]);
}

/** Maten van een data-URL, plus de kleur bovenaan en onderaan in het midden. */
export const bekijk = (page: Page, url: string) => page.evaluate(async (bron) => {
  const beeld = new Image();
  beeld.src = bron;
  await beeld.decode();
  const doek = document.createElement('canvas');
  doek.width = beeld.naturalWidth; doek.height = beeld.naturalHeight;
  const pen = doek.getContext('2d')!;
  pen.drawImage(beeld, 0, 0);
  const kleur = (y: number) => { const [r, , b] = pen.getImageData(Math.floor(doek.width / 2), y, 1, 1).data; return r > b ? 'rood' : 'blauw'; };
  return { breed: doek.width, hoog: doek.height, boven: kleur(5), onder: kleur(doek.height - 5) };
}, url);

export async function openMelden(page: Page) {
  await page.getByRole('button', { name: 'Defect melden' }).first().click();
  const venster = page.getByRole('dialog', { name: 'Defect melden' });
  await expect(venster).toBeVisible();
  return venster;
}
export const vul = async (page: Page, tekst = 'Kras rechts achter') => {
  await page.getByRole('combobox', { name: 'Bus' }).selectOption({ label: '613 026' });
  await page.getByRole('textbox', { name: /Wat is er mis/ }).fill(tekst);
};
export const kiesFoto = async (page: Page, buffer: Buffer, name = 'foto.jpg') => {
  const kiezer = page.waitForEvent('filechooser');
  await page.getByText(/^(Foto toevoegen|Andere foto)$/).click();
  await (await kiezer).setFiles({ name, mimeType: 'image/jpeg', buffer });
};
export const meld = (page: Page) => page.getByRole('button', { name: 'Melden', exact: true }).click();

export { TECHNIEKER, DEFECTEN };
