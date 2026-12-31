import { test, expect, type Page } from '@playwright/test';
import { createServer, type RequestListener } from 'node:http';
import type { AddressInfo } from 'node:net';
import { volgPaginafouten } from './helpers';

/**
 * Bewaakt `volgPaginafouten` (helpers.ts): één melding van WebKit telt niet
 * mee, al de rest wel. Alleen in WebKit, want alleen die engine maakt van een
 * geweigerd verzoek een paginafout. Lege pagina's van een eigen kleine server,
 * zonder de app: wat hier gemeld wordt komt dus van de proef zelf.
 */
const luister = async (antwoord: RequestListener) => {
  const server = createServer(antwoord);
  await new Promise<void>((klaar) => { server.listen(0, '127.0.0.1', klaar); });
  return { adres: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, stop: () => { server.close(); server.closeAllConnections(); } };
};

/** Een andere oorsprong die het portaal geen toestemming geeft (geen CORS-kop). */
let elders: Awaited<ReturnType<typeof luister>>;
/** Het "portaal": lege pagina's; `/api/doorverwezen` stuurt door naar `elders`. */
let portaal: Awaited<ReturnType<typeof luister>>;

test.beforeAll(async () => {
  elders = await luister((_vraag, antwoord) => { antwoord.end('{}'); });
  portaal = await luister((vraag, antwoord) => {
    if (vraag.url === '/api/doorverwezen') {
      antwoord.writeHead(302, { location: `${elders.adres}/api/onderhoud` }).end();
      return;
    }
    if (vraag.url === '/streng') antwoord.setHeader('content-security-policy', "connect-src 'none'");
    antwoord.setHeader('content-type', 'text/html');
    antwoord.end('<!doctype html><title>leeg</title>');
  });
});
test.afterAll(() => { portaal.stop(); elders.stop(); });

/** Elke melding, ongefilterd: het bewijs dat de browser echt iets meldde. */
const volgAlles = (page: Page) => {
  const alles: string[] = [];
  page.on('pageerror', (fout) => { alles.push(fout.message); });
  return alles;
};

/** Vraagt `pad` op in het moment dat de pagina verdwijnt, en gaat dan weg. */
async function vraagBijVertrek(page: Page, pad: string) {
  await page.goto(`${portaal.adres}/`);
  await page.evaluate((p) => { addEventListener('pagehide', () => { void fetch(p).catch(() => {}); }); }, pad);
  await page.goto(`${portaal.adres}/volgende`);
}

test('de onderhoudsvraag die vertrekt terwijl de pagina verdwijnt telt niet mee', async ({ page }) => {
  const alles = volgAlles(page);
  const fouten = volgPaginafouten(page);
  await vraagBijVertrek(page, '/api/onderhoud');
  await expect.poll(() => alles).toEqual([expect.stringContaining('/api/onderhoud due to access control checks.')]);
  expect(fouten).toEqual([]);
});

test('dezelfde melding over een ander adres van het portaal telt wel mee', async ({ page }) => {
  const fouten = volgPaginafouten(page);
  for (const pad of ['/api/planning', '/api/onderhoud/extra', '/api/onderhoud?x=1']) await vraagBijVertrek(page, pad);
  await expect.poll(() => fouten).toEqual([
    expect.stringContaining('/api/planning due to access control checks.'),
    expect.stringContaining('/api/onderhoud/extra due to access control checks.'),
    expect.stringContaining('/api/onderhoud?x=1 due to access control checks.'),
  ]);
});

test('een echte weigering door een andere oorsprong telt mee, ook voor /api/onderhoud en na een doorverwijzing', async ({ page }) => {
  const fouten = volgPaginafouten(page);
  await page.goto(`${portaal.adres}/`);
  for (const adres of [`${elders.adres}/api/onderhoud`, '/api/doorverwezen']) {
    await page.evaluate((a) => fetch(a).then(() => { throw new Error('niet geweigerd'); }, () => {}), adres);
  }
  await expect.poll(() => fouten).toEqual([
    expect.stringContaining(`${elders.adres.slice('http:/'.length)}/api/onderhoud due to access control checks.`),
    expect.stringContaining(`${elders.adres.slice('http:/'.length)}/api/onderhoud due to access control checks.`),
  ]);
});

test('een verzoek dat de CSP weigert en niemand opvangt, en een gewone fout, tellen mee', async ({ page }) => {
  const fouten = volgPaginafouten(page);
  await page.goto(`${portaal.adres}/streng`);
  await page.evaluate(() => { setTimeout(() => { void fetch('/api/onderhoud'); }, 0); });
  await expect.poll(() => fouten).toEqual(['TypeError: Load failed']);
  await page.evaluate(() => { setTimeout(() => { throw new Error('stuk'); }, 0); });
  await expect.poll(() => fouten).toEqual(['TypeError: Load failed', 'stuk']);
});
