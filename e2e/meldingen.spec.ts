import { test, expect, type Page } from '@playwright/test';
import { CHAUFFEUR, historiekOpgeruimd, seed } from './helpers';

/**
 * Meldingencentrum (06-09, paneel sinds 21-09): bel met ongelezen-teller in de
 * topbar opent een paneel met de laatste meldingen; van daaruit naar het doel,
 * naar het volledige scherm, of een melding weg met het kruisje. Op het scherm
 * zelf: lijst per dag met filterchips, tik = gelezen + navigatie, "Markeer
 * alles als gelezen" en hetzelfde kruisje. "Alles wissen" (29-11) in het
 * paneel en op het scherm, telkens na de vraag "Alle meldingen wissen?". API
 * gemockt; de body's van POST en DELETE worden vastgelegd.
 */
const nu = Date.now();
const iso = (msTerug: number) => new Date(nu - msTerug).toISOString();
// "Vandaag" moet vandaag blijven, ook net na middernacht (24-09: om 00:10
// viel "een uur geleden" op gisteren en ontbrak de kop Vandaag). Node rekent
// in dezelfde zone als de browser (playwright.config.ts).
const middernacht = new Date(nu).setHours(0, 0, 0, 0);
const vandaagGeleden = (msTerug: number) => new Date(Math.max(nu - msTerug, middernacht + 60e3)).toISOString();
const MELDINGEN = [
  { id: 'm1', titel: 'Verlof goedgekeurd', tekst: 'Betaald verlof (10 – 12 aug), beslist door Planning.', soort: 'verlof', doel: 'verlof', createdAt: vandaagGeleden(3600e3) },
  { id: 'm2', titel: 'Rooster bijgewerkt', tekst: 'Je rooster is gewijzigd, bekijk je diensten.', soort: 'planning', doel: 'rooster', createdAt: iso(5 * 3600e3) },
  { id: 'm3', titel: 'Nieuwe update', tekst: 'Nieuwe zomeruniformen beschikbaar', soort: 'update', doel: 'updates', createdAt: iso(3 * 864e5), gelezenOp: iso(2 * 864e5) },
];

/**
 * Mock voor "Alles wissen" (29-11): de server onthoudt wat gewist is, zodat de
 * refetch na het wissen de lege lijst geeft en niet de oude. `faalt` = de
 * DELETE geeft een 500 en er verdwijnt niets.
 */
async function seedMetWissen(page: Page, view?: string, opties: { faalt?: boolean } = {}) {
  const deletes: unknown[] = [];
  let opServer = [...MELDINGEN];
  await seed(page, {
    user: CHAUFFEUR,
    ...(view ? { view } : {}),
    extra: (pad, request) => {
      if (pad.endsWith('/api/meldingen') && request.method() === 'DELETE') {
        const body = request.postDataJSON() as { ids: string[] };
        deletes.push(body);
        opServer = opServer.filter((m) => !body.ids.includes(m.id));
        return { success: true, verwijderd: body.ids.length };
      }
      if (pad.endsWith('/api/meldingen')) return { meldingen: opServer, ongelezen: opServer.filter((m) => !m.gelezenOp).length };
      return undefined;
    },
  });
  // De mock van seed antwoordt altijd 200: een latere route gaat voor.
  if (opties.faalt) {
    await page.route('**/api/meldingen', (route) => {
      if (route.request().method() !== 'DELETE') return route.fallback();
      deletes.push(route.request().postDataJSON());
      return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: 'Meldingen verwijderen is mislukt.' }) });
    });
  }
  return { deletes };
}

test.describe('meldingencentrum', () => {
  test('paneel onder de bel: lijst, doel, alles gelezen en de weg naar het scherm', async ({ page }) => {
    const posts: unknown[] = [];
    await seed(page, {
      user: CHAUFFEUR,
      extra: (pad, request) => {
        if (pad.endsWith('/api/meldingen/gelezen')) {
          posts.push(request.postDataJSON());
          return { success: true, gelezen: 1 };
        }
        if (pad.endsWith('/api/meldingen')) return { meldingen: MELDINGEN, ongelezen: 2 };
        return undefined;
      },
    });
    await page.goto('/');

    const bel = page.getByRole('button', { name: 'Meldingen (2 ongelezen)' });
    await expect(bel).toBeVisible({ timeout: 15_000 });
    await bel.click();

    // Het paneel, niet meteen het scherm.
    const paneel = page.getByRole('menu', { name: 'Meldingen' });
    await expect(paneel).toBeVisible();
    await expect(paneel.getByRole('menuitem', { name: /Verlof goedgekeurd/ })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toHaveCount(0);

    // Een rij in het paneel brengt je naar het doel en markeert gelezen.
    await paneel.getByRole('menuitem', { name: /Verlof goedgekeurd/ }).click();
    await expect(page.getByRole('heading', { name: /Verlof/, level: 1 })).toBeVisible();
    expect(posts).toEqual([{ ids: ['m1'] }]);
    await expect(page.getByRole('button', { name: 'Meldingen (1 ongelezen)' })).toBeVisible();

    // Alles gelezen vanuit het paneel = POST zonder ids; de teller valt weg.
    await page.getByRole('button', { name: 'Meldingen (1 ongelezen)' }).click();
    await page.getByRole('menu', { name: 'Meldingen' }).getByRole('button', { name: 'Alles gelezen' }).click();
    expect(posts).toEqual([{ ids: ['m1'] }, {}]);
    // Scope op de topbar: de zijbalk heeft óók een 'Meldingen'-knop.
    await expect(page.locator('header').getByRole('button', { name: 'Meldingen', exact: true })).toBeVisible();

    // Het paneel blijft open na "Alles gelezen"; de voet brengt je naar het
    // volledige scherm.
    await page.getByRole('menuitem', { name: 'Alle meldingen' }).click();
    await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toBeVisible();
  });

  test('scherm: lijst per dag, filterchip en markeer alles als gelezen', async ({ page }) => {
    const posts: unknown[] = [];
    await seed(page, {
      user: CHAUFFEUR,
      view: 'meldingen',
      extra: (pad, request) => {
        if (pad.endsWith('/api/meldingen/gelezen')) {
          posts.push(request.postDataJSON());
          return { success: true, gelezen: 1 };
        }
        if (pad.endsWith('/api/meldingen')) return { meldingen: MELDINGEN, ongelezen: 2 };
        return undefined;
      },
    });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('heading', { name: 'Vandaag', level: 2 })).toBeVisible();
    await expect(page.getByRole('button', { name: 'Ongelezen · 2' })).toBeVisible();

    // Filterchip op soort.
    await page.getByRole('button', { name: 'Planning', exact: true }).click();
    await expect(page.getByRole('button', { name: /Verlof goedgekeurd/ })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Rooster bijgewerkt/ })).toBeVisible();
    await page.getByRole('button', { name: 'Alles', exact: true }).click();

    await page.getByRole('button', { name: 'Markeer alles als gelezen' }).click();
    expect(posts).toEqual([{}]);
    await expect(page.getByRole('button', { name: 'Markeer alles als gelezen' })).toHaveCount(0);
  });

  test('verwijderen: meteen weg, DELETE pas na de ongedaan-toast, ongedaan houdt hem', async ({ page }) => {
    const deletes: unknown[] = [];
    await seed(page, {
      user: CHAUFFEUR,
      view: 'meldingen',
      extra: (pad, request) => {
        if (pad.endsWith('/api/meldingen') && request.method() === 'DELETE') {
          deletes.push(request.postDataJSON());
          return { success: true, verwijderd: 1 };
        }
        if (pad.endsWith('/api/meldingen')) return { meldingen: MELDINGEN, ongelezen: 2 };
        return undefined;
      },
    });
    await page.goto('/');

    const rij = page.getByRole('button', { name: /Rooster bijgewerkt/ });
    await expect(rij).toBeVisible({ timeout: 15_000 });

    // Ongedaan maken: de melding komt terug en er vertrekt geen DELETE.
    await page.getByRole('button', { name: 'Melding verwijderen' }).nth(1).click();
    await expect(rij).toHaveCount(0);
    await page.getByRole('button', { name: 'Ongedaan maken' }).click();
    await expect(rij).toBeVisible();

    // Echt verwijderen: weg uit de lijst, DELETE volgt als de toast verlopen
    // is. Die wachttijd is 6 s toast plus 1,5 s marge, dus de poll krijgt
    // ruim het dubbele: op een trage runner start de timer later.
    await page.getByRole('button', { name: 'Melding verwijderen' }).nth(1).click();
    await expect(rij).toHaveCount(0);
    await expect.poll(() => deletes, { timeout: 25_000 }).toEqual([{ ids: ['m2'] }]);
  });

  test('alles wissen vanuit het paneel: eerst de vraag, Annuleren wist niets, bevestigen wel', async ({ page }) => {
    const { deletes } = await seedMetWissen(page);
    await page.goto('/');

    const bel = page.getByRole('button', { name: 'Meldingen (2 ongelezen)' });
    await expect(bel).toBeVisible({ timeout: 15_000 });
    await bel.click();
    await page.getByRole('menu', { name: 'Meldingen' }).getByRole('button', { name: 'Alles wissen' }).click();

    // Het paneel gaat dicht, de vraag staat er (en blijft staan: een klik in
    // de vraag is voor het paneel een klik erbuiten).
    const vraag = page.getByRole('dialog', { name: 'Alle meldingen wissen?' });
    await expect(vraag).toBeVisible();
    await expect(page.getByRole('menu', { name: 'Meldingen' })).toHaveCount(0);
    await expect(vraag).toContainText('De 3 meldingen in je lijst gaan weg');

    // Annuleren: niets gewist, de focus terug op de bel.
    await vraag.getByRole('button', { name: 'Annuleren' }).click();
    await expect(vraag).toHaveCount(0);
    await expect(bel).toBeFocused();
    expect(deletes).toEqual([]);

    // Bevestigen: één DELETE met de ids van de lijst, toast, bel zonder teller.
    await bel.click();
    await page.getByRole('menu', { name: 'Meldingen' }).getByRole('button', { name: 'Alles wissen' }).click();
    await vraag.getByRole('button', { name: 'Alles wissen' }).click();
    await expect(vraag).toHaveCount(0);
    expect(deletes).toEqual([{ ids: ['m1', 'm2', 'm3'] }]);
    await expect(page.getByText('3 meldingen gewist.')).toBeVisible();
    const lege = page.locator('header').getByRole('button', { name: 'Meldingen', exact: true });
    await expect(lege).toBeVisible();
    await lege.click();
    const paneel = page.getByRole('menu', { name: 'Meldingen' });
    await expect(paneel.getByText('Geen meldingen')).toBeVisible();
    await expect(paneel.getByRole('button', { name: 'Alles wissen' })).toHaveCount(0);
  });

  test('alles wissen op de telefoon: de terugknop sluit de vraag, de pagina blijft', async ({ page }) => {
    const { deletes } = await seedMetWissen(page);
    await page.goto('/');

    const bel = page.getByRole('button', { name: 'Meldingen (2 ongelezen)' });
    await expect(bel).toBeVisible({ timeout: 15_000 });
    await bel.click();
    await page.getByRole('menu', { name: 'Meldingen' }).getByRole('button', { name: 'Alles wissen' }).click();
    const vraag = page.getByRole('dialog', { name: 'Alle meldingen wissen?' });
    await expect(vraag).toBeVisible();

    // De vraag nam de terugstap van het paneel over: één keer terug sluit
    // haar en laat de pagina staan, zonder dode stap eronder.
    await page.goBack();
    await expect(vraag).toHaveCount(0);
    await historiekOpgeruimd(page);
    await expect(bel).toBeVisible();
    expect(deletes).toEqual([]);
  });

  test.describe('op desktopbreedte', () => {
    test.use({ viewport: { width: 1280, height: 800 } });

    test('alles wissen vanuit het paneel werkt ook zonder terugstap van het paneel', async ({ page }) => {
      const { deletes } = await seedMetWissen(page);
      await page.goto('/');

      const bel = page.locator('header').getByRole('button', { name: 'Meldingen (2 ongelezen)' });
      await expect(bel).toBeVisible({ timeout: 15_000 });
      await bel.click();
      await page.getByRole('menu', { name: 'Meldingen' }).getByRole('button', { name: 'Alles wissen' }).click();
      const vraag = page.getByRole('dialog', { name: 'Alle meldingen wissen?' });
      await expect(vraag).toBeVisible();

      // Escape sluit precies de vraag; daarna nog eens en dan bevestigen.
      await page.keyboard.press('Escape');
      await expect(vraag).toHaveCount(0);
      expect(deletes).toEqual([]);

      await bel.click();
      await page.getByRole('menu', { name: 'Meldingen' }).getByRole('button', { name: 'Alles wissen' }).click();
      await vraag.getByRole('button', { name: 'Alles wissen' }).click();
      await expect(vraag).toHaveCount(0);
      expect(deletes).toEqual([{ ids: ['m1', 'm2', 'm3'] }]);
      await historiekOpgeruimd(page);
    });
  });

  test('alles wissen op het scherm: vraag, één DELETE en de lege staat', async ({ page }) => {
    const { deletes } = await seedMetWissen(page, 'meldingen');
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toBeVisible({ timeout: 15_000 });
    // Ook onder een filter wist de knop de hele lijst.
    await page.getByRole('button', { name: 'Planning', exact: true }).click();
    await page.getByRole('button', { name: 'Alles wissen' }).click();
    const vraag = page.getByRole('dialog', { name: 'Alle meldingen wissen?' });
    await expect(vraag).toContainText('De 3 meldingen in je lijst gaan weg');
    await vraag.getByRole('button', { name: 'Alles wissen' }).click();

    await expect(page.getByText('Nog geen meldingen')).toBeVisible();
    expect(deletes).toEqual([{ ids: ['m1', 'm2', 'm3'] }]);
    await expect(page.getByRole('button', { name: 'Alles wissen' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Markeer alles als gelezen' })).toHaveCount(0);
  });

  test('alles wissen bij een volle lijst van 100: de vraag zegt dat er oudere kunnen volgen', async ({ page }) => {
    const VOL = Array.from({ length: 100 }, (_, i) => ({ id: `v${i}`, titel: `Melding ${i}`, soort: 'planning', doel: 'rooster', createdAt: iso((i + 1) * 60e3) }));
    await seed(page, { user: CHAUFFEUR, view: 'meldingen', extra: (pad) => (pad.endsWith('/api/meldingen') ? { meldingen: VOL, ongelezen: 100 } : undefined) });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Alles wissen' }).click();
    const vraag = page.getByRole('dialog', { name: 'Alle meldingen wissen?' });
    await expect(vraag).toContainText('De 100 nieuwste meldingen gaan weg');
    await expect(vraag).toContainText('Heb je er meer, dan komen de oudere daarna in de lijst.');
  });

  test('alles wissen dat mislukt: de lijst blijft staan en de reden komt in beeld', async ({ page }) => {
    const { deletes } = await seedMetWissen(page, 'meldingen', { faalt: true });
    await page.goto('/');

    await expect(page.getByRole('heading', { name: 'Meldingen', level: 1 })).toBeVisible({ timeout: 15_000 });
    await page.getByRole('button', { name: 'Alles wissen' }).click();
    const vraag = page.getByRole('dialog', { name: 'Alle meldingen wissen?' });
    await vraag.getByRole('button', { name: 'Alles wissen' }).click();

    await expect(page.getByText(/Wissen is mislukt\./)).toBeVisible();
    expect(deletes).toEqual([{ ids: ['m1', 'm2', 'm3'] }]);
    await expect(page.getByRole('button', { name: /Rooster bijgewerkt/ })).toBeVisible();
  });

  test('lege staat zonder meldingen', async ({ page }) => {
    await seed(page, { user: CHAUFFEUR, view: 'meldingen', extra: (pad) => (pad.endsWith('/api/meldingen') ? { meldingen: [], ongelezen: 0 } : undefined) });
    await page.goto('/');
    await expect(page.getByText('Nog geen meldingen')).toBeVisible({ timeout: 15_000 });
  });
});
