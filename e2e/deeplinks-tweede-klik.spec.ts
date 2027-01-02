import { test, expect, type Locator, type Page } from '@playwright/test';
import { ADMIN, USERS, gaIntern, historiekOpgeruimd, seed, wachtOpAnimaties, type Extra } from './helpers';
import { vandaagIso as dag } from './deeplinkHulp';

/**
 * De tweede klik beslist niet (02-01). Een klik op een rij opent een paneel, en
 * een tweede klik op dezelfde plek viel daar op een knop die in één klik beslist
 * of wist. De eerste 0,7 s na het openen nemen die knoppen daarom niets aan,
 * langs welke weg het paneel ook openging (`useNetOpen` in src/lib/lagen.ts).
 *
 * De tijd telt altijd vanaf het paneel: op de klok van de proef (`tweedeKlik`) of
 * met wat de pagina zelf bijhield (`volgKnoppen`). Nooit vanaf de eerste klik, tenzij
 * het paneel al openstond (`alOpen`): dan verschijnt er niets om vanaf te tellen.
 * Alle klikken zijn kaal: Playwright wacht nergens tot een knop ze aanneemt.
 */

const HERSTELD = 'Hersteld, vandaag was de laatste ziektedag';
const VERWIJDEREN = 'Melding verwijderen (foutief geregistreerd)';
const ZET_OVER = 'Zet over';

type Rij = { id: string; userId?: string; status: string } & Record<string, unknown>;
const MENSEN = ['Anna', 'Bram', 'Cato', 'Dirk', 'Emma', 'Fons', 'Gust', 'Hanne', 'Ines', 'Joris', 'Karel', 'Lotte', 'Mia', 'Nele']
  .map((naam, i) => ({ id: `v${i}`, name: `${naam} Voorbeeld`, employeeId: `9${i}`, role: 'chauffeur', isActive: true }));
const gisteren = `${dag(-1)}T06:00:00Z`;
const ZIEK: Rij[] = MENSEN.map((u, i) => ({ id: `z${i}`, userId: u.id, startDate: dag(-2 - i), endDate: dag(3), status: 'approved', type: 'ziekte', createdAt: gisteren }));
const VERLOF: Rij[] = MENSEN.map((u, i) => ({ id: `a${i}`, userId: u.id, startDate: dag(20 + i), endDate: dag(21 + i), status: 'pending', type: 'betaald_verlof', createdAt: gisteren }));
const RUILEN: Rij[] = MENSEN.slice(0, 12).map((u, i) => {
  const [naar, dienst, op] = [MENSEN[i + 1].id, `21${10 + i}`, dag(5 + i)];
  return {
    id: `r${i}`, status: 'accepted', type: 'takeover', requesterId: u.id, requesterid: u.id, targetDriverId: naar, targetdriverid: naar,
    shiftId: `s${i}`, shiftid: `s${i}`, shiftDate: op, shiftdate: op, shiftLine: dienst, shiftline: dienst, createdAt: gisteren, createdat: gisteren,
  };
});

type Schrijf = { methode: string; pad: string; body: unknown };
/** Een server in het klein: past toe wat hij krijgt, en onthoudt elke schrijfactie op verlof, ziekte, ruilen en diensten. */
function server(eigen: { verlof?: Rij[]; antwoorden?: Record<string, (q: URLSearchParams) => unknown> } = {}) {
  const verlof = (eigen.verlof ?? [...ZIEK, ...VERLOF]).map((r) => ({ ...r }));
  const ruilen = RUILEN.map((r) => ({ ...r }));
  const schrijf: Schrijf[] = [];
  const extra: Extra = (pad, r) => {
    const [, soort, id] = /\/api\/(leave|swaps|admin\/shift-swap)(?:\/([^/]+))?$/.exec(pad) ?? [];
    const lijst = soort === 'swaps' ? ruilen : verlof;
    if (r.method() !== 'GET') {
      if (!soort) return undefined;
      const body = r.postDataJSON();
      schrijf.push({ methode: r.method(), pad, body });
      const rij = lijst.find((x) => x.id === id);
      if (rij) { rij.status = body.status; return { leave: rij, swap: rij }; }
      if (soort === 'leave') lijst.splice(0, lijst.length, ...body);
      return { success: true, ok: true };
    }
    if (soort) return lijst;
    if (pad.endsWith('/api/users')) return [...USERS, ...MENSEN];
    return eigen.antwoorden?.[pad]?.(new URL(r.url()).searchParams);
  };
  return { schrijf, extra };
}
/** Wat één klik op deze knop hoort te sturen: dit en niets anders. */
function verzoek(knop: string, id: string): Schrijf {
  if (id.startsWith('z')) {
    const body = [...ZIEK, ...VERLOF].flatMap((r) => (r.id !== id ? [r] : knop === HERSTELD ? [{ ...r, endDate: dag(0) }] : []));
    return { methode: 'POST', pad: '/api/leave', body };
  }
  const [lijst, ifStatus] = id.startsWith('r') ? ['swaps', 'accepted'] : ['leave', 'pending'];
  return { methode: 'PATCH', pad: `/api/${lijst}/${id}`, body: { status: knop === 'Goedkeuren' ? 'approved' : 'rejected', ifStatus } };
}

type Beeld = { stand: 'weg' | 'dicht' | 'vrij'; t: number };
/**
 * Houdt in de pagina zelf bij wat elke beslisknop in een paneel deed: weg, dicht
 * (neemt geen klik aan) of vrij. De waarnemer loopt meteen na elke tekening van
 * React, dus vóór de browser ze toont: wat hier "vrij" heet, kon iemand aanklikken.
 */
async function volgKnoppen(page: Page) {
  await page.addInitScript((namen) => {
    const beelden: Record<string, Array<{ stand: string; t: number }>> = Object.fromEntries(namen.map((n) => [n, []]));
    Object.assign(window, { __beelden: beelden });
    const neemtNiets = (k: HTMLButtonElement) => k.disabled || !!k.closest('[inert]') || getComputedStyle(k).pointerEvents === 'none';
    new MutationObserver(() => {
      const knoppen = [...document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button, section[aria-label] button')];
      for (const naam of namen) {
        const deze = knoppen.filter((k) => k.textContent?.trim() === naam);
        const stand = deze.length === 0 ? 'weg' : deze.every(neemtNiets) ? 'dicht' : 'vrij';
        if (beelden[naam].at(-1)?.stand !== stand) beelden[naam].push({ stand, t: performance.now() });
      }
    }).observe(document, { childList: true, subtree: true, attributes: true, attributeFilter: ['inert', 'class', 'disabled'] });
  }, [HERSTELD, VERWIJDEREN, ZET_OVER, 'Afwijzen', 'Goedkeuren']);
}
/** Alles wat de pagina sinds het laden van deze knop zag. */
const beelden = (page: Page, knop: string): Promise<Beeld[]> =>
  page.evaluate((k) => (window as unknown as { __beelden?: Record<string, Beeld[]> }).__beelden?.[k] ?? [], knop);
const standVan = (page: Page, knop: string) => beelden(page, knop).then((b) => b.at(-1)?.stand ?? 'weg');
/** De beelden sinds de knop het laatst verscheen: haar eerste beeld voorop. */
const sindsOpen = (page: Page, knop: string) => beelden(page, knop).then((b) => b.slice(b.map((x) => x.stand).lastIndexOf('weg') + 1));
const wordtVrij = (page: Page, knop: string, weg = 'het paneel staat open') =>
  expect.poll(() => standVan(page, knop), { message: `${weg}: "${knop}" neemt een klik aan`, timeout: 15_000 }).toBe('vrij');

/** Deze opening begon op slot, bleef dat 0,7 s vanaf het eerste beeld, en daarna werkt de knop. Zacht, zodat één proef elke weg toont die zakt. */
async function verwachtRem(page: Page, knoppen: readonly string[], weg: string) {
  for (const knop of knoppen) {
    await wordtVrij(page, knop, weg);
    const [eerste, tweede] = await sindsOpen(page, knop);
    expect.soft(eerste.stand, `${weg}: "${knop}" nam in het eerste beeld al een klik aan`).toBe('dicht');
    if (eerste.stand === 'dicht') expect.soft(tweede.t - eerste.t, `${weg}: zo lang bleef "${knop}" op slot`).toBeGreaterThanOrEqual(690);
  }
}
/** Het paneel is dicht, ook in de historiek: pas dan mag de proef vorige, volgende of Enter geven. */
const verwachtDicht = async (page: Page, knoppen: readonly string[]) => {
  for (const knop of knoppen) await expect.poll(() => standVan(page, knop), `"${knop}" is weg`).toBe('weg');
  await historiekOpgeruimd(page);
};

type Punt = { x: number; y: number };
const telefoon = (page: Page) => page.viewportSize()!.width < 768;
const raak = (page: Page, { x, y }: Punt) => (telefoon(page) ? page.touchscreen.tap(x, y) : page.mouse.click(x, y));
const knopIn = (page: Page, naam: string) =>
  page.locator('[role="dialog"] button, section[aria-label] button').filter({ hasText: new RegExp(`^${naam.replace(/[()]/g, '\\$&')}$`) });
/** Het vak van iets dat stilstaat (twee beelden op dezelfde plek). */
async function vakVan(doel: Locator) {
  const greep = (await doel.elementHandle())!;
  await greep.waitForElementState('stable');
  return (await greep.boundingBox())!;
}
type Vak = Awaited<ReturnType<typeof vakVan>>;
const midden = (v: Vak): Punt => ({ x: v.x + v.width / 2, y: v.y + v.height / 2 });
/** Ligt dit punt in het vak, met zoveel px speling aan elke kant? */
const ligtIn = (v: Vak, { x, y }: Punt, speling = 0) =>
  x > v.x + speling && x < v.x + v.width - speling && y > v.y + speling && y < v.y + v.height - speling;
/**
 * Ligt op dit punt het venster of paneel van de knop? Ernaast ligt de achtergrond,
 * en een tik daarop sluit het. Kijk niet naar de knop zelf: op slot slaat
 * `elementFromPoint` hem over en geeft het wat eronder ligt.
 */
const inPaneel = (knop: Locator, punt: Punt) => knop.evaluate(
  (el, { x, y }) => !!el.closest('[role="dialog"], section[aria-label]')?.contains(document.elementFromPoint(x, y)), punt);

/** Schuift de lijst tot er een rij ligt op de plek van de knop. Ligt er nergens een, dan zakt de proef: dan zou ze niets bewijzen. */
async function rijOnder(page: Page, rijen: string, vak: Vak): Promise<Punt> {
  const plek = midden(vak);
  const gevonden = await page.evaluate(({ rijen, x, y }) => {
    const rol = document.querySelector('[data-scroll-root]')!;
    for (let s = 0; s < rol.scrollHeight; s += 20) {
      rol.scrollTop = s;
      const rij = document.elementFromPoint(x, y)?.closest(rijen)?.getBoundingClientRect();
      if (rij && y - rij.top > 8 && rij.bottom - y > 8) return true;
    }
    return false;
  }, { rijen, ...plek });
  expect(gevonden, 'er ligt een rij op de plek van de knop').toBe(true);
  return plek;
}

const zetStil = async (page: Page) => page.clock.pauseAt(await page.evaluate(() => Date.now() + 1000));
/** Zet de stilstaande klok op zoveel ms na `t`, beeld per beeld: zo komt ook een paneel dat nog op zijn plaats moet gewoon aan. */
const klokVanaf = (page: Page, t: number) => async (ms: number) => {
  for (;;) {
    const nog = t + ms - await page.evaluate(() => performance.now());
    if (nog <= 0) return;
    await page.clock.runFor(Math.min(nog, 20));
  }
};
/** Schuift de stilstaande klok op tot de knop er is; geeft de klok vanaf haar eerste beeld. React werkt in echte tijd: die krijgt het na elke stap. */
async function eersteBeeld(page: Page, knop: string) {
  await expect.poll(async () => {
    if ((await standVan(page, knop)) !== 'weg') return true;
    await page.clock.runFor(20);
    return false;
  }, { message: `"${knop}" verschijnt`, intervals: [20], timeout: 15_000 }).toBe(true);
  await page.waitForTimeout(50);
  return klokVanaf(page, (await sindsOpen(page, knop))[0].t);
}
/**
 * Het paneel stond al open: geeft de klok vanaf de klik van zonet. De pagina rolt ernaartoe
 * in echte tijd, terwijl de klok op 100 ms stilstaat: wacht tot de knop onder de muis ligt.
 */
async function teruggerold(page: Page, knop: string, plek: Punt) {
  const klokOp = klokVanaf(page, await page.evaluate(() => performance.now()));
  await page.waitForTimeout(50);
  await klokOp(100);
  await expect.poll(async () => ligtIn(await vakVan(knopIn(page, knop)), plek), { message: `de pagina rolt terug tot "${knop}" onder de muis ligt`, timeout: 15_000 }).toBe(true);
  return klokOp;
}

/**
 * De kern. Opent met een klik op `openen`, klikt daarna nog vier keer (op dezelfde
 * plek, of met `opKnop` op de knop zelf) terwijl ze er net is, tot en met 0,699 s:
 * er vertrekt niets. Op 0,75 s beslist één klik. Geeft het record terug.
 * `alOpen`: de klik zet iets anders in een paneel dat al openstond.
 */
async function tweedeKlik(page: Page, { openen, knop, schrijf, opKnop = false, alOpen = false }: { openen: Punt; knop: string; schrijf: Schrijf[]; opKnop?: boolean; alOpen?: boolean }) {
  const vertrokken = () => schrijf.map((s) => `${s.methode} ${s.pad}`);
  await zetStil(page);
  await raak(page, openen);
  const klokOp = alOpen ? await teruggerold(page, knop, openen) : await eersteBeeld(page, knop);
  let plek = openen;
  for (const ms of [120, 250, 450, 699]) {
    await klokOp(ms);
    const doel = knopIn(page, knop);
    // Een venster dat schuift kan de knop half afsnijden: eerst helemaal in beeld, dan pas meten.
    // Niet bij een paneel in de pagina: dat schuift zichzelf in beeld, en dat zou dit afbreken.
    if (opKnop) await doel.evaluate((el) => el.closest('[role="dialog"]') && el.scrollIntoView({ block: 'nearest' }));
    const vak = await vakVan(doel);
    if (opKnop) plek = midden(vak);
    expect(ligtIn(vak, plek), `${ms} ms na het openen ligt "${knop}" onder de klik`).toBe(true);
    expect(await inPaneel(doel, plek), `${ms} ms na het openen valt de klik op "${knop}" in het paneel, niet ernaast`).toBe(true);
    await raak(page, plek);
    await page.waitForTimeout(ms === 699 ? 300 : 30);
    expect(vertrokken(), `een klik ${ms} ms na het openen stuurt niets`).toEqual([]);
  }
  const record = new URL(page.url()).pathname.split('/').at(-1)!;
  await klokOp(750);
  await raak(page, plek);
  await page.clock.resume();
  await expect.poll(vertrokken, `daarna is één klik op "${knop}" genoeg`).toHaveLength(1);
  await page.waitForTimeout(300);
  expect(vertrokken(), 'één klik, één verzoek').toHaveLength(1);
  return record;
}
/** Zonder beweging staat een paneel er meteen: het zwaarste geval. De klok is die van de proef. */
async function opDeKlok(page: Page, extra: Extra) {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.clock.install();
  await volgKnoppen(page);
  await seed(page, { user: ADMIN, extra });
}

const SCHERMEN = [
  { scherm: 'Ziekte', lijst: '/beheer/ziekte', id: 'z3', api: '**/api/leave', rij: 'button[aria-label^="Bekijk ziekmelding van Dirk"]', knoppen: [HERSTELD, VERWIJDEREN] },
  { scherm: 'Dienstruil', lijst: '/dienstruil', id: 'r3', api: '**/api/swaps', rij: 'table[aria-label="Dienstruilen"] tr:has-text("Dienst 2113") button[title="Details bekijken"]', knoppen: ['Afwijzen', 'Goedkeuren'] },
  { scherm: 'Verlof', lijst: '/verlof', id: 'a3', api: '**/api/leave', rij: '[data-vasthoud-vak="a3"] button', knoppen: ['Afwijzen', 'Goedkeuren'] },
] as const;

test.describe('elke weg naar het paneel begint op slot', () => {
  for (const { scherm, lijst, id, api, knoppen } of SCHERMEN) {
    test(`${scherm}: via het adres, na herladen en met vorige en volgende`, async ({ page }) => {
      await volgKnoppen(page);
      await seed(page, { user: ADMIN, extra: server().extra });
      // De lijst komt ruim na het scherm: de tijd telt vanaf het paneel, niet vanaf het adres.
      await page.route(api, async (route) => { await new Promise((klaar) => setTimeout(klaar, 900)); await route.fallback(); }, { times: 1 });
      await page.goto(`${lijst}/${id}`);
      await verwachtRem(page, knoppen, 'via het adres');
      await page.reload();
      await verwachtRem(page, knoppen, 'na herladen');

      await gaIntern(page, '/overzicht');
      await verwachtDicht(page, knoppen);
      await page.goBack();
      await verwachtRem(page, knoppen, 'met vorige');
      await page.goBack();
      await verwachtDicht(page, knoppen);
      await page.goForward();
      await verwachtRem(page, knoppen, 'met volgende');
    });
  }

  for (const { scherm, lijst, rij, knoppen } of SCHERMEN) {
    // Met het toetsenbord kan dat al tijdens het dichtschuiven: de focus staat dan
    // weer op de rij. Bij Verlof op de telefoon komt zo hetzelfde paneel terug, met
    // dezelfde knoppen. Ook dat is opnieuw openen.
    test(`${scherm}: sluiten en meteen weer openen`, async ({ page }) => {
      test.skip(scherm === 'Dienstruil' && telefoon(page), 'op de telefoon klapt een rij van Dienstruil alleen uit, ze opent geen paneel');
      await page.clock.install();
      await volgKnoppen(page);
      await seed(page, { user: ADMIN, extra: server().extra });
      await page.goto(lijst);
      const opener = page.locator(rij).first();
      await opener.focus({ timeout: 15_000 });
      await page.keyboard.press('Enter');
      for (const knop of knoppen) await wordtVrij(page, knop);
      const vorige = (await knopIn(page, knoppen[1]).elementHandle())!;

      await zetStil(page);
      await page.keyboard.press('Escape');
      await expect.poll(() => standVan(page, knoppen[1]), 'het paneel gaat dicht').not.toBe('vrij');
      await page.clock.runFor(60);
      await historiekOpgeruimd(page);
      await expect(opener).toBeFocused();
      if (scherm === 'Verlof' && telefoon(page)) expect(await vorige.isVisible(), 'het paneel schuift nog').toBe(true);

      const klokOp = klokVanaf(page, await page.evaluate(() => performance.now()));
      await page.keyboard.press('Enter');
      await expect(knopIn(page, knoppen[1])).toBeVisible();
      if (scherm === 'Verlof' && telefoon(page)) expect(await knopIn(page, knoppen[1]).evaluate((el, v) => el === v, vorige), 'hetzelfde paneel komt terug').toBe(true);
      for (const [ms, stand] of [[20, 'dicht'], [699, 'dicht'], [750, 'vrij']] as const) {
        await klokOp(ms);
        await page.waitForTimeout(50);
        for (const knop of knoppen) expect(await standVan(page, knop), `${ms} ms na het heropenen: "${knop}"`).toBe(stand);
      }
    });
  }
});

test.describe('een tweede klik op de plek van de rij beslist niets', () => {
  for (const knop of [HERSTELD, VERWIJDEREN]) {
    test(`Ziekte: de rij onder "${knop}"`, async ({ page }) => {
      const { schrijf, extra } = server();
      await opDeKlok(page, extra);
      await page.goto('/beheer/ziekte');
      const rijen = 'button[aria-label^="Bekijk ziekmelding van"]';
      // Waar ligt de knop? Open een rij, meet, sluit.
      await page.locator(rijen).first().click({ timeout: 15_000 });
      await wordtVrij(page, knop);
      const vak = await vakVan(knopIn(page, knop));
      await page.keyboard.press('Escape');
      await expect(page.getByRole('dialog')).toHaveCount(0);
      await historiekOpgeruimd(page);

      const id = await tweedeKlik(page, { openen: await rijOnder(page, rijen, vak), knop, schrijf });
      expect(schrijf).toEqual([verzoek(knop, id)]);
    });
  }

  for (const { soort, scherm, knop } of [
    { soort: 'ruil', scherm: 'Dienstruil', knop: 'Afwijzen' },
    { soort: 'ruil', scherm: 'Dienstruil', knop: 'Goedkeuren' },
    { soort: 'verlof', scherm: 'Verlof', knop: 'Goedkeuren' },
  ]) {
    test(`Overzicht naar ${scherm}: de rij onder "${knop}"`, async ({ page }) => {
      test.skip(telefoon(page), 'op de telefoon ligt op de plek van die knoppen altijd de onderbalk, nooit een rij');
      const { schrijf, extra } = server();
      await opDeKlok(page, extra);
      await page.goto(`/overzicht?soort=${soort}`);
      const rijen = 'table[aria-label="Werkvoorraad"] tbody tr';
      // Een rij uit het midden: het paneel van de eerste aanvraag is korter dan de rest.
      await page.locator(rijen).nth(4).click({ timeout: 15_000 });
      await wordtVrij(page, knop);
      const vak = await vakVan(knopIn(page, knop));
      await page.goto(`/overzicht?soort=${soort}`);
      await expect(page.locator(rijen).first()).toBeVisible({ timeout: 15_000 });

      const id = await tweedeKlik(page, { openen: await rijOnder(page, rijen, vak), knop, schrijf });
      expect(schrijf).toEqual([verzoek(knop, id)]);
    });
  }

  test('Ziekte: "Zet over" onthoudt de gekozen vervanger na het sluiten, en neemt bij het heropenen ook eerst niets aan', async ({ page }) => {
    const [zieke, vervanger] = [MENSEN[0], MENSEN[13]];
    const maand = (m: string) => {
      const [jaar, nr] = m.split('-').map(Number);
      const dates = Array.from({ length: new Date(jaar, nr, 0).getDate() }, (_, i) => `${m}-${String(i + 1).padStart(2, '0')}`);
      return { month: m, dates, drivers: MENSEN.map((u) => ({ id: u.id, name: u.name })), cells: { [zieke.id]: { [dag(0)]: { code: 'ziek', kind: 'absence', label: 'Ziek', segments: [], hiddenService: '2101' } } }, geimporteerd: { eerste: dag(-90), laatste: dag(90) } };
    };
    const { schrijf, extra } = server({
      verlof: [ZIEK[0]],
      antwoorden: {
        '/api/planning': () => [{ id: 'p1', date: dag(0), startTime: '05:30', endTime: '13:45', line: '2101', busNumber: '', driverId: zieke.id }],
        '/api/month-planning': (q) => maand(q.get('month') ?? dag(0).slice(0, 7)),
      },
    });
    await opDeKlok(page, extra);
    await page.goto('/beheer/ziekte');
    const rij = page.getByRole('button', { name: new RegExp(`^Bekijk ziekmelding van ${zieke.name}`) });
    await rij.click({ timeout: 15_000 });
    const keuze = page.getByRole('combobox', { name: /^Vervanger voor dienst 2101 op / });
    await keuze.selectOption(vervanger.id);
    await wordtVrij(page, ZET_OVER);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await historiekOpgeruimd(page);

    await tweedeKlik(page, { openen: midden(await vakVan(rij)), knop: ZET_OVER, schrijf, opKnop: true });
    expect(schrijf).toEqual([{ methode: 'POST', pad: '/api/admin/shift-swap', body: { date: dag(0), line: '2101', fromDriverId: zieke.id, toDriverId: vervanger.id, reason: 'Ziekte' } }]);
  });
});

test.describe('Verlofkalender', () => {
  const MAAND = dag(40).slice(0, 7);
  const AANVRAAG: Rij = { id: 'a7', userId: MENSEN[7].id, startDate: `${MAAND}-15`, endDate: `${MAAND}-16`, status: 'pending', type: 'betaald_verlof', createdAt: gisteren };
  /** De weg die de beoordeling meteen opent: de cel in de tabel, op de telefoon de regel in de lijst. */
  const opener = (page: Page) => (telefoon(page)
    ? page.getByRole('button', { name: /in behandeling/ })
    : page.getByRole('button', { name: new RegExp(`^${MENSEN[7].name}, .*: beoordelen$`) }).first());

  for (const weg of ['via "Beoordelen" in het dagoverzicht', 'rechtstreeks uit de kalender'] as const) {
    test(`${weg}: de voet neemt eerst niets aan, daarna is één klik één beslissing`, async ({ page }) => {
      const { schrijf, extra } = server({ verlof: [AANVRAAG] });
      await opDeKlok(page, extra);
      await page.goto(`/beheer/verlofkalender/${MAAND}`);
      await opener(page).evaluate((el) => el.scrollIntoView({ block: 'center' }), undefined, { timeout: 15_000 });
      let openen = opener(page);
      if (weg !== 'rechtstreeks uit de kalender') {
        await openen.click();
        await page.getByRole('button', { name: 'Terug naar de dag' }).click();
        openen = knopIn(page, 'Beoordelen');
      }
      await tweedeKlik(page, { openen: midden(await vakVan(openen)), knop: 'Goedkeuren', schrijf, opKnop: true });
      expect(schrijf).toEqual([verzoek('Goedkeuren', AANVRAAG.id)]);
    });
  }

  // De balk van een lange aanvraag loopt in de tabel onder Goedkeuren door. Wie daar een
  // andere dag kiest, ziet de pagina terugrollen naar het paneel, met de knop onder de muis.
  test('een andere dag van dezelfde aanvraag: ook dan neemt de voet eerst niets aan', async ({ page }) => {
    test.skip(telefoon(page), 'op de telefoon ligt het paneel over de kalender: een andere dag kies je daar pas na het sluiten');
    // Anna staat hoog in de tabel: zo blijft er onder haar balk genoeg pagina over om te rollen.
    const lang: Rij = { ...AANVRAAG, id: 'a0', userId: MENSEN[0].id, startDate: `${MAAND}-08`, endDate: `${MAAND}-24` };
    const { schrijf, extra } = server({ verlof: [lang] });
    await opDeKlok(page, extra);
    await page.goto(`/beheer/verlofkalender/${MAAND}`);
    /** De cel van deze dag in de balk, die op de 8e begint. */
    const cel = (d: number) => page.getByRole('button', { name: new RegExp(`^${MENSEN[0].name}, .*: beoordelen$`) }).nth(d - 8);
    const knop = knopIn(page, 'Goedkeuren');
    await cel(8).click({ timeout: 15_000 });
    await wordtVrij(page, 'Goedkeuren');

    // Waar ligt de knop na het terugrollen? Kies de 9e met het paneel uit beeld, meet.
    await cel(9).evaluate((el) => el.scrollIntoView({ block: 'center' }));
    await cel(9).click();
    await expect.poll(async () => (await vakVan(knop.locator('xpath=ancestor::section'))).y, 'de pagina rolt terug naar het paneel').toBeGreaterThan(-1);
    const vak = await vakVan(knop);
    await wordtVrij(page, 'Goedkeuren');

    // Leg de 20e midden op die plek. Lukt dat niet, dan zakt de proef: dan zou ze niets bewijzen.
    await cel(20).evaluate((el, y) => {
      const { top, height } = el.getBoundingClientRect();
      document.querySelector('[data-scroll-root]')!.scrollTop += top + height / 2 - y;
    }, midden(vak).y);
    const openen = midden(await vakVan(cel(20)));
    expect(ligtIn(vak, openen, 8), 'er ligt een andere dag van de aanvraag op de plek van de knop').toBe(true);

    await tweedeKlik(page, { openen, knop: 'Goedkeuren', schrijf, alOpen: true });
    expect(schrijf).toEqual([verzoek('Goedkeuren', lang.id)]);
    await expect(page.locator('table[aria-label="Verlofkalender"] button[aria-pressed="true"]'), 'de eerste klik koos de 20e').toHaveAttribute('aria-label', /^\S+ 20 /);
  });
});

test.describe('wat blijft zoals het was', () => {
  for (const { scherm, lijst, id, knoppen } of SCHERMEN) {
    test(`${scherm}: het slot is niet te zien`, async ({ page }) => {
      await opDeKlok(page, server().extra);
      await page.goto('/overzicht');
      await expect(page.getByText('Anna Voorbeeld').locator('visible=true').first()).toBeVisible({ timeout: 15_000 });
      await zetStil(page);
      await gaIntern(page, `${lijst}/${id}`);
      const klokOp = await eersteBeeld(page, knoppen[0]);
      const uiterlijk = async () => Promise.all(knoppen.map((knop) => knopIn(page, knop).evaluate((el) => {
        const { backgroundColor, color, borderColor, boxShadow, filter } = getComputedStyle(el);
        const { x, y, width, height } = el.getBoundingClientRect();
        let dekking = 1;
        for (let op: Element | null = el; op; op = op.parentElement) dekking *= Number(getComputedStyle(op).opacity);
        return { naam: el.textContent, dekking, backgroundColor, color, borderColor, boxShadow, filter, vak: [x, y, width, height] };
      })));
      await klokOp(500);
      await wachtOpAnimaties(page);
      for (const knop of knoppen) expect(await standVan(page, knop), `"${knop}" zit nog op slot`).toBe('dicht');
      const opSlot = await uiterlijk();
      await klokOp(750);
      await wachtOpAnimaties(page);
      for (const knop of knoppen) expect(await standVan(page, knop), `"${knop}" is vrij`).toBe('vrij');
      expect(await uiterlijk(), 'zelfde plek, dekking en kleur').toEqual(opSlot);
      expect(opSlot.map((k) => k.dekking)).toEqual(knoppen.map(() => 1));
    });

    // Afwijzen van verlof vraagt eerst een reden: daar telt Goedkeuren met allebei de toetsen.
    for (const [toets, knop] of [['Enter', scherm === 'Verlof' ? 'Goedkeuren' : knoppen[0]], ['Space', knoppen[1]]]) {
      test(`${scherm}: na het slot beslist ${toets} op "${knop}"`, async ({ page }) => {
        const { schrijf, extra } = server();
        await volgKnoppen(page);
        await seed(page, { user: ADMIN, extra });
        await page.goto(`${lijst}/${id}`);
        await wordtVrij(page, knop);
        await knopIn(page, knop).focus();
        await page.keyboard.press(toets);
        await expect.poll(() => schrijf.length, `${toets} beslist`).toBe(1);
        await page.waitForTimeout(300);
        expect(schrijf, 'één toets, één verzoek').toEqual([verzoek(knop, id)]);
      });
    }
  }

  test('Verlof op de pc: het eerste openen laat de focus op de rij en de pagina op haar plaats', async ({ page }) => {
    test.skip(telefoon(page), 'op de telefoon is het een paneel over de pagina, dat zelf de focus krijgt');
    await volgKnoppen(page);
    await seed(page, { user: ADMIN, extra: server().extra });
    await page.goto('/verlof');
    const rij = page.locator('[data-vasthoud-vak="a1"] button');
    await rij.focus({ timeout: 15_000 });
    const gerold = () => page.locator('[data-scroll-root]').evaluate((el) => el.scrollTop);
    await page.locator('[data-scroll-root]').evaluate((el) => { el.scrollTop = 60; });
    const voor = await gerold();
    expect(voor, 'de pagina staat een stuk gerold').toBe(60);
    await page.keyboard.press('Enter');
    await expect(knopIn(page, 'Goedkeuren')).toBeVisible();
    await expect(rij).toBeFocused();
    await verwachtRem(page, ['Afwijzen', 'Goedkeuren'], 'via de rij');
    await expect(rij, 'ook na het slot').toBeFocused();
    expect(await gerold(), 'de pagina schoof niet').toBe(voor);
  });
});
