import { test, expect, type Page } from '@playwright/test';
import { ADMIN, seed } from './helpers';

/**
 * Eigen onderbalk van de admin (14-12, keuze Jarno): Dashboard vast links,
 * Meer vast rechts, vier eigen schermen ertussen, gekozen in Instellingen ›
 * Weergave › Onderbalk. De balk van planner, chauffeur en technieker blijft
 * zoals hij was (dock.spec bewaakt die).
 *
 * Een eigen keuze mag namen hebben die afkappen (Beheer omleidingen heeft
 * geen korte naam); wat wel moet, op elke breedte: elke tab blijft binnen de
 * kaart en minstens 44 px breed, en Dashboard, Meer en een korte naam staan
 * voluit.
 */

/** De vier schermen met de langste namen in de balk. */
const LANGSTE = ['beheer-omleidingen', 'werkprestaties', 'beheer-updates', 'dekking'];
/** Drie lange namen en een korte: de tabs krijgen ruimte naar de breedte van
 *  hun naam, dus krimpt de korte (Loon) hier het hardst mee. */
const KORT_TUSSEN_LANG = ['beheer-omleidingen', 'werkprestaties', 'beheer-updates', 'looncontrole'];
const COMBINATIES = [
  { naam: 'de langste namen', plekken: LANGSTE, tabs: ['Dashboard', 'Beheer omleidingen', 'Werkprestaties', 'Beheer updates', 'Open diensten', 'Meer'], voluit: ['Dashboard', 'Meer'] },
  { naam: 'een korte naam tussen lange', plekken: KORT_TUSSEN_LANG, tabs: ['Dashboard', 'Beheer omleidingen', 'Werkprestaties', 'Beheer updates', 'Loon', 'Meer'], voluit: ['Dashboard', 'Meer', 'Loon'] },
];
const STANDAARD = ['Dashboard', 'Live', 'Verlof', 'Dienstruil', 'Vervaldata', 'Meer'];

const adminMetBalk = (onderbalk?: string[]) => ({ ...ADMIN, dashboardVoorkeuren: { verborgen: [], volgorde: [], ...(onderbalk ? { onderbalk } : {}) } });

const balk = (page: Page) => page.locator('nav[aria-label="Hoofdnavigatie"]');
const tabs = (page: Page) => balk(page).getByRole('button').evaluateAll((knoppen) => knoppen.map((k) => k.getAttribute('aria-label')));
const teller = (page: Page, naam: string) => balk(page).getByRole('button', { name: naam, exact: true }).locator('[data-teller]').getAttribute('data-teller', { timeout: 2_000 }).catch(() => null);

async function meetBalk(page: Page, voluit: string[]) {
  await page.evaluate(() => (document as Document & { fonts: FontFaceSet }).fonts.ready);
  return page.evaluate((voluit) => {
    const nav = document.querySelector('nav[aria-label="Hoofdnavigatie"]')!;
    const navR = nav.getBoundingClientRect();
    const knoppen = Array.from(nav.querySelectorAll('button'));
    const label = (b: Element) => (Array.from(b.children) as HTMLElement[]).filter((el) => el.tagName === 'SPAN' && !el.querySelector('svg')).pop();
    return {
      geclipt: knoppen.filter((b) => {
        const r = b.getBoundingClientRect();
        return r.right > navR.right + 1 || r.left < navR.left - 1;
      }).map((b) => b.getAttribute('aria-label')),
      // 44 px: de kleinste tikmaat; elke tab haalt ze, ook met vier lange namen.
      smal: knoppen.filter((b) => b.getBoundingClientRect().width < 44).map((b) => b.getAttribute('aria-label')),
      // Deze namen staan voluit (een sr-only label is 1 px breed en telt niet).
      afgekapt: knoppen.filter((b) => voluit.includes(b.getAttribute('aria-label') ?? '')).filter((b) => {
        const l = label(b);
        return l && l.offsetWidth > 2 && l.scrollWidth > l.clientWidth + 1;
      }).map((b) => b.getAttribute('aria-label')),
      minHoogte: Math.min(...knoppen.map((b) => b.getBoundingClientRect().height)),
      overflowX: document.documentElement.scrollWidth > document.documentElement.clientWidth,
    };
  }, voluit);
}

// 320: alleen iconen (onder 340 px); 340: de smalste breedte met namen.
for (const breedte of [320, 340, 375, 390]) {
  test.describe(`eigen onderbalk op ${breedte}px`, () => {
    test.use({ viewport: { width: breedte, height: 740 } });

    for (const combinatie of COMBINATIES) test(`${combinatie.naam}: elke tab binnen de kaart en tikbaar`, async ({ page }) => {
      await seed(page, { user: adminMetBalk(combinatie.plekken) });
      await page.goto('/');
      await expect(balk(page)).toBeVisible({ timeout: 15_000 });
      await expect.poll(() => tabs(page)).toEqual(combinatie.tabs);
      const meting = await meetBalk(page, combinatie.voluit);
      expect(meting.geclipt, 'tabs buiten de kaart').toEqual([]);
      expect(meting.smal, 'tabs smaller dan 44 px').toEqual([]);
      expect(meting.afgekapt, 'namen die voluit horen, afgekapt').toEqual([]);
      expect(meting.minHoogte, 'touch-hoogte').toBeGreaterThanOrEqual(44);
      expect(meting.overflowX, 'horizontale pagina-overflow').toBe(false);
      // Meer blijft het volledige menu openen.
      const zijbalk = page.locator('aside[aria-label="Zijbalk"]');
      await expect(zijbalk).toHaveAttribute('inert');
      await balk(page).getByRole('button', { name: 'Meer', exact: true }).click();
      await expect(zijbalk).not.toHaveAttribute('inert');
    });
  });
}

test('aanpassen in Instellingen: de balk volgt meteen, het getal schuift naar Meer, de eindstand wordt bewaard', async ({ page }) => {
  const patches: unknown[] = [];
  await seed(page, {
    user: adminMetBalk(),
    extra: (pad, request) => {
      if (pad.endsWith('/api/me/voorkeuren') && request.method() === 'PATCH') {
        const body = request.postDataJSON() as { dashboard: Record<string, unknown> };
        patches.push(body);
        return { success: true, dashboardVoorkeuren: { verborgen: [], volgorde: [], ...body.dashboard } };
      }
      return undefined;
    },
  });
  await page.goto('/instellingen');
  await expect(balk(page)).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => tabs(page)).toEqual(STANDAARD);
  const verlofGetal = await teller(page, 'Verlof');
  expect(verlofGetal, 'de fixtures hebben een wachtende verlofaanvraag').not.toBeNull();
  expect(await teller(page, 'Meer')).toBeNull();

  const inhoud = page.locator('#hoofdinhoud');
  await expect(inhoud.getByText('Onderbalk', { exact: true })).toBeVisible();
  await inhoud.getByRole('button', { name: 'Aanpassen' }).click();
  const venster = page.getByRole('dialog', { name: 'Onderbalk aanpassen' });
  await expect(venster).toBeVisible();

  // Het voorbeeld is even breed als de echte balk: een naam kapt er pas af
  // waar ze dat ook onderaan doet. Gemeten na de inloop van het venster
  // (die schaalt even).
  await expect.poll(() => page.evaluate(() => {
    const voorbeeld = document.querySelector('[role="dialog"] .bottom-dock')!.getBoundingClientRect().width;
    const echt = document.querySelector('nav[aria-label="Hoofdnavigatie"]')!.getBoundingClientRect().width;
    return Math.round(Math.abs(voorbeeld - echt) * 10) / 10;
  })).toBeLessThanOrEqual(0.5);

  await venster.getByRole('button', { name: 'Verlof uit de balk halen' }).click();
  await venster.getByRole('button', { name: 'Maandplanning toevoegen' }).click();
  await expect(venster.getByRole('button', { name: 'Looncontrole toevoegen' })).toBeDisabled();
  await venster.getByRole('button', { name: 'Klaar' }).click();
  await expect(venster).toHaveCount(0);

  await expect.poll(() => tabs(page)).toEqual(['Dashboard', 'Live', 'Dienstruil', 'Vervaldata', 'Maandplan', 'Meer']);
  await expect.poll(() => teller(page, 'Meer')).toBe(verlofGetal);
  expect(await teller(page, 'Dienstruil'), 'Dienstruil houdt zijn eigen getal').not.toBeNull();

  // Bewaard wordt 400 ms na de laatste keuze, en Klaar bewaart meteen wat
  // nog wacht. Liggen de twee tikken verder dan 400 ms uit elkaar (een trage
  // machine: WebKit in CI op 14-12), dan vertrekt eerst de tussenstand. Dat
  // mag; wat moet: de laatste PATCH is de eindstand en er gaat niets dubbel of
  // extra. Dat twee keuzes vlak na elkaar één PATCH geven, legt de unitproef
  // vast (src/views/instellingen/OnderbalkAanpassen.test.tsx).
  const tussenstand = { dashboard: { onderbalk: ['live-bussen', 'ruil-verzoeken', 'vervaldata'] } };
  const eindstand = { dashboard: { onderbalk: ['live-bussen', 'ruil-verzoeken', 'vervaldata', 'bezetting'] } };
  const toegelaten = [[eindstand], [tussenstand, eindstand]];
  await expect.poll(() => patches[patches.length - 1]).toEqual(eindstand);
  expect(toegelaten).toContainEqual(patches);
  await expect(inhoud.getByText(/staan Dashboard, Live voertuigen, Dienstruil, Vervaldata, Maandplanning en Meer\./)).toBeVisible();

  await balk(page).getByRole('button', { name: 'Maandplan', exact: true }).click();
  await expect(page).toHaveURL(/\/maandplanning/);
  // Instellingen verlaten bewaart niets meer: alles was al weg.
  expect(toegelaten).toContainEqual(patches);
});

test('Bekijk als chauffeur toont de balk van de chauffeur, daarna komt de eigen balk terug', async ({ page }) => {
  await seed(page, { user: adminMetBalk(['bezetting', 'looncontrole']) });
  await page.goto('/');
  await expect.poll(() => tabs(page), { timeout: 15_000 }).toEqual(['Dashboard', 'Maandplan', 'Loon', 'Meer']);
  await page.getByRole('button', { name: 'Bekijk als chauffeur' }).click();
  await expect.poll(() => tabs(page)).toEqual(['Dashboard', 'Mijn dag', 'Rooster', 'Omleidingen', 'Verlof', 'Meer']);
  await page.getByRole('button', { name: 'Chauffeurs-weergave uit' }).click();
  await expect.poll(() => tabs(page)).toEqual(['Dashboard', 'Maandplan', 'Loon', 'Meer']);
});

test('een planner: geen rij Onderbalk en altijd de standaardbalk', async ({ page }) => {
  // Een planner kan geen onderbalk bewaren (de server weigert); staat er
  // toch een in zijn profiel, dan telt ze niet.
  await seed(page, { user: { ...adminMetBalk(['bezetting']), name: 'Pieter Planner', role: 'planner' } });
  await page.goto('/instellingen');
  await expect.poll(() => tabs(page), { timeout: 15_000 }).toEqual(STANDAARD);
  const inhoud = page.locator('#hoofdinhoud');
  await expect(inhoud.getByRole('combobox', { name: 'Startscherm' })).toBeVisible();
  await expect(inhoud.getByText('Onderbalk', { exact: true })).toHaveCount(0);
});

test('een bewaarde plek van het verdwenen scherm Vandaag toont Live voertuigen (30-12)', async ({ page }) => {
  await seed(page, { user: adminMetBalk(['bezetting', 'vandaag', 'verlof']) });
  await page.goto('/');
  await expect.poll(() => tabs(page), { timeout: 15_000 }).toEqual(['Dashboard', 'Maandplan', 'Live', 'Verlof', 'Meer']);
  await balk(page).getByRole('button', { name: 'Live', exact: true }).click();
  await expect(page).toHaveURL(/\/live-voertuigen$/);
  await expect(page.getByRole('heading', { level: 1, name: 'Live voertuigen' })).toBeVisible();
});

test('Live voertuigen in de standaardbalk: Bekijk als chauffeur toont het nergens, en een chauffeur evenmin', async ({ page }) => {
  await seed(page, { user: ADMIN });
  await page.goto('/');
  await expect.poll(() => tabs(page), { timeout: 15_000 }).toEqual(STANDAARD);
  await page.getByRole('button', { name: 'Bekijk als chauffeur' }).click();
  await expect.poll(() => tabs(page)).toEqual(['Dashboard', 'Mijn dag', 'Rooster', 'Omleidingen', 'Verlof', 'Meer']);
  await expect(page.locator('aside[aria-label="Zijbalk"]').getByText('Live voertuigen')).toHaveCount(0);
});

test('de balk tonen haalt niets van Live voertuigen op: de kaart en de stand van de bussen komen pas bij het openen (30-12)', async ({ page }) => {
  // De kaartbibliotheek (chunk `kaart-*`), de kaartdienst en de oproep naar de
  // server die bij De Lijn aanklopt. `scherm` = de code van het scherm zelf:
  // die mag al komen bij het aanraken van de tab, zoals bij elke tab.
  const zwaar: string[] = [];
  const scherm: string[] = [];
  let warm = 0;
  page.on('request', (r) => {
    const u = new URL(r.url());
    if (u.pathname.endsWith('/api/live-bussen') || /\/assets\/kaart-/.test(u.pathname) || /openfreemap|openstreetmap/.test(u.hostname)) zwaar.push(r.url());
    if (/\/assets\/LiveBussenView-/.test(u.pathname)) scherm.push(r.url());
    if (/\/assets\/(CoverageView|VerlofKalenderView|SwapRequestsView)-.*\.js/.test(u.pathname)) warm += 1;
  });
  await seed(page, { user: ADMIN });
  await page.goto('/');
  await expect.poll(() => tabs(page), { timeout: 15_000 }).toEqual(STANDAARD);
  // Het stille opwarmen na het inloggen (uiterlijk 4 s na het laden) is voorbij.
  await expect.poll(() => warm, { timeout: 20_000 }).toBeGreaterThanOrEqual(3);
  await page.waitForTimeout(1_000);
  expect(zwaar, 'bij het opstarten en het tonen van de balk').toEqual([]);
  expect(scherm, 'ook de code van het scherm wacht').toEqual([]);

  await balk(page).getByRole('button', { name: 'Live', exact: true }).click();
  await expect(page.getByRole('list', { name: 'Bussen' })).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => zwaar.some((u) => u.endsWith('/api/live-bussen'))).toBe(true);
  await expect.poll(() => zwaar.some((u) => /\/assets\/kaart-/.test(u))).toBe(true);
});
