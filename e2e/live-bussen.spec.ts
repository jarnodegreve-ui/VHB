import AxeBuilder from '@axe-core/playwright';
import { expect, test, type Page } from '@playwright/test';
import { liveBussen, TECHNIEKER } from '../scripts/audit-fixtures.mjs';
import { AXE_TAGS, CHAUFFEUR, seed, volgPaginafouten } from './helpers';

/**
 * Live voertuigen (28-12): de kaart en de lijst in echte browsers. De regels zelf
 * (welke dienst, welke volgorde, waar een nummer komt) hebben hun eigen
 * proeven zonder browser. De vloot is verzonnen, en geen enkele proef raakt De
 * Lijn of een kaartdienst: `seed` vangt beide kaarten op.
 */
type Antwoord = ReturnType<typeof liveBussen>;
/** Het scherm is voorlopig alleen voor planner en admin; deze planner rijdt ook zelf. */
const PLANNER = { ...CHAUFFEUR, role: 'planner' };
/** De bussen van de fixture als voertuig, zonder nummerplaat. Alleen 990003 heeft open defecten, en een keuring die bijna vervalt. */
const over = (dagen: number) => new Date(Date.now() + dagen * 864e5).toISOString();
const VOERTUIGEN = Array.from({ length: 9 }, (_, i) => ({ id: `p${i + 1}`, busnr: `990 00${i + 1}`, type: 'lijnbus', categorie: 'bus', status: 'actief' }));
const KEURINGEN = [{ vehicleId: 'p3', soort: 'keuring', validUntil: over(10).slice(0, 10) }, { vehicleId: 'p1', soort: 'keuring', validUntil: over(300).slice(0, 10) }];
const DEFECTEN = [['T', 'Achterdeur sluit traag bij koud weer', 2], ['I', 'Lader op rij 4 werkt niet', 8]].map(([werktype, omschrijving, geleden], i) => ({
  id: `d${i}`, vehicleId: 'p3', busnr: '990 003', werktype, omschrijving, status: 'open', gemeldOp: over(-Number(geleden)), gemeldDoor: '55', gemeldDoorNaam: 'Technieker A', opmerking: 'Technieker A kijkt ernaar',
}));
/** Begin januari zijn dit meldingen van vorig jaar: dan, en alleen dan, staat het jaar erbij. */
const jaarErbij = ({ gemeldOp }: { gemeldOp: string }) => {
  const [toen, nu] = [new Date(gemeldOp), new Date()].map((d) => d.toLocaleDateString('en-CA', { timeZone: 'Europe/Brussels' }).slice(0, 4));
  return toen === nu ? '' : ` ${toen}`;
};
const techniek = (pad: string) => (pad.endsWith('/api/vehicles') ? VOERTUIGEN : pad.endsWith('/api/vehicle-expiries') ? KEURINGEN : pad.endsWith('/api/defecten') ? DEFECTEN : undefined);
const KAART_IN_KLEUR = 'https://tiles.openfreemap.org';

/** Opent het scherm; `antwoord` maakt elk antwoord van de server (de eerste keer is 1). */
async function open(page: Page, antwoord: (keer: number) => Antwoord = () => liveBussen(), thema?: 'light' | 'dark', stuk?: (page: Page) => Promise<unknown>) {
  const buiten: string[] = [];
  const fouten = volgPaginafouten(page);
  let keer = 0;
  page.on('request', (r) => { const u = new URL(r.url()); if (/^https?:$/.test(u.protocol) && u.hostname !== 'localhost') buiten.push(r.url()); });
  await page.clock.install();
  // Telt een antwoord pas als het scherm het verwerkt heeft: het bericht komt na
  // alles wat op `json()` wachtte. Zolang dat loopt slaat het scherm een beurt over.
  await page.addInitScript(() => {
    const venster = window as unknown as { liveVerwerkt: number };
    venster.liveVerwerkt = 0;
    const lees = Response.prototype.json;
    Response.prototype.json = async function () {
      const inhoud = await lees.call(this);
      if (this.url.endsWith('/api/live-bussen')) {
        const { port1, port2 } = new MessageChannel();
        port1.onmessage = () => { venster.liveVerwerkt += 1; port1.close(); };
        port2.postMessage(0);
      }
      return inhoud;
    };
  });
  await seed(page, { user: PLANNER, view: 'live-bussen', thema, extra: (pad) => (pad.endsWith('/api/live-bussen') ? antwoord((keer += 1)) : techniek(pad)) });
  await stuk?.(page);
  await page.goto('/live-voertuigen');
  await expect(page.getByRole('list', { name: 'Bussen' })).toBeVisible({ timeout: 15_000 });
  const verwerkt = () => expect.poll(() => page.evaluate(() => (window as unknown as { liveVerwerkt: number }).liveVerwerkt)).toBe(keer);
  /** Twintig seconden verder, tot en met het verwerken van dat ene antwoord. */
  const beurt = async () => {
    await verwerkt();
    const n = keer;
    await page.clock.fastForward(20_000);
    await expect.poll(() => keer).toBe(n + 1);
    await verwerkt();
  };
  return { buiten, fouten, beurt };
}
const kaart = (page: Page) => page.getByRole('region', { name: 'Kaart met de bussen' });
/** De tegels van de kaart in kleur; de uitwijkkaart heeft beelden (`img`). */
const ondergrond = (page: Page) => kaart(page).locator('canvas.leaflet-tile-loaded');
/** Wat de schakelaar van het portaal met de pagina doet. */
const zetThema = (page: Page, thema: 'light' | 'dark') => page.evaluate((d) => { document.documentElement.classList.toggle('dark', d); }, thema === 'dark');
/** Hoe licht de ondergrond echt getekend is, 0 tot 255. */
const grond = async (page: Page) => {
  const tegels = await ondergrond(page).evaluateAll((doeken) => doeken.map((d) => {
    const [r, g, b] = (d as HTMLCanvasElement).getContext('2d')!.getImageData(20, 20, 1, 1).data;
    return (r! + g! + b!) / 3;
  }));
  // Elke tegel dezelfde stand, anders is ze nog bezig.
  return tegels.length && Math.max(...tegels) - Math.min(...tegels) < 1 ? tegels[0]! : NaN;
};
/** Wat er in elke tegel getekend staat: de weg en het water, en hoeveel punten van
 *  de naam in het midden de kleur van een naam hebben. Naast de kleuren van kaart.css. */
const getekend = (page: Page) => kaart(page).evaluate((vak) => {
  const css = getComputedStyle(vak);
  const kleur = (naam: string) => (css.getPropertyValue(`--kaart-${naam}`).trim().slice(1).match(/../g) ?? []).map((h) => parseInt(h, 16));
  const lijkt = (punt: ArrayLike<number>, soll: readonly number[]) => soll.length === 3 && soll.every((v, i) => Math.abs(v - punt[i]!) <= 6);
  const doeken = [...vak.querySelectorAll<HTMLCanvasElement>('canvas.leaflet-tile-loaded')];
  return doeken.map((d) => {
    const vlak = (x: number, y: number, b: number, h: number) => d.getContext('2d')!.getImageData(Math.round(x * d.width), Math.round(y * d.height), Math.max(1, Math.round(b * d.width)), Math.max(1, Math.round(h * d.height))).data;
    const naam = vlak(0.3, 0.42, 0.4, 0.16);
    let punten = 0;
    for (let i = 0; i < naam.length; i += 4) if (lijkt(naam.subarray(i, i + 3), kleur('stad'))) punten += 1;
    return { water: lijkt(vlak(0.5, 0.9, 0, 0), kleur('water')), weg: lijkt(vlak(0.5, 0.25, 0, 0), kleur('snelweg')), naam: punten > 20 };
  });
});
/** Elke tegel klaar en volledig getekend. */
const volledig = async (page: Page) => {
  const tegels = await getekend(page);
  const alle = await kaart(page).locator('canvas.leaflet-tile').count();
  return tegels.length > 0 && tegels.length === alle && tegels.every((t) => t.water && t.weg && t.naam);
};
const bus = (page: Page, nummer: string) => kaart(page).getByRole('button', { name: new RegExp(`^Bus ${nummer}\\b`) });
const rij = (page: Page, nummer: string) => page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').filter({ hasText: nummer });
/** De rij zelf als knop; in een open rij staat er op een telefoon nog een, naar de kaart. */
const kop = (page: Page, nummer: string) => rij(page, nummer).getByRole('button').first();
const midden = async (page: Page, nummer: string) => { const v = (await bus(page, nummer).boundingBox())!; return { x: v.x + v.width / 2, y: v.y + v.height / 2 }; };

/** Waar de rij van een bus op het scherm staat. */
const plaats = (page: Page, nummer: string) => page.evaluate((n) => { const v = document.getElementById(`live-bus-${n}`)!.getBoundingClientRect(); return { top: v.top, onder: v.bottom }; }, nummer);
/** Wacht tot de pagina uitgeschoven is, en geeft de plaats dan: twaalf getekende beelden
 *  én een halve seconde op dezelfde hoogte. Een trage machine laat een lopende schuif
 *  soms even stilvallen, en dan lijkt ze klaar. De tijd komt van de kijker zelf:
 *  `requestAnimationFrame` en `performance.now` lopen hier op de klok van de proef.
 *  Ook nodig voor een tik op de kaart meteen na het openen: schuift het scherm nog
 *  binnen, dan verschuift Playwright zelf het kaartvak en tikt het ernaast. */
const staatStil = async (page: Page, nummer: string) => {
  await page.evaluate(async (n) => {
    const beeld = () => new Promise<number>((klaar) => { const kijker = new IntersectionObserver(([b]) => { kijker.disconnect(); klaar(b!.time); }); kijker.observe(document.documentElement); });
    for (let hoogte = NaN, sinds = 0, beelden = 0, tijd = 0; beelden < 12 || tijd - sinds < 500; beelden += 1) {
      tijd = await beeld();
      const nu = document.getElementById(`live-bus-${n}`)!.getBoundingClientRect().top;
      if (nu !== hoogte) [hoogte, sinds, beelden] = [nu, tijd, 0];
    }
  }, nummer);
  return plaats(page, nummer);
};
/** De hele rij is te zien: niets van de schil (bovenbalk, onderbalk) ligt erover. */
const heelInBeeld = (page: Page, nummer: string) => page.evaluate((n) => {
  const li = document.getElementById(`live-bus-${n}`)!;
  const v = li.getBoundingClientRect();
  return [v.top + 2, v.bottom - 2].every((y) => li.contains(document.elementFromPoint(v.left + 24, y)));
}, nummer);
/** Schuift tot de rij op deze hoogte staat: op een telefoon de pagina, op een computer de lijst op de kaart. */
const zetOp = (page: Page, nummer: string, y: number) => page.evaluate(([n, top]) => {
  const li = document.getElementById(`live-bus-${n}`)!;
  li.closest('[data-live-lijst], [data-scroll-root]')!.scrollTop += li.getBoundingClientRect().top - Number(top);
}, [nummer, y] as const);

/** Zoals in een Safari die bij een wijziging hogerop niet zelf meeschuift: dan moet het scherm het doen. */
const zonderMeeschuiven = (page: Page) => page.addStyleTag({ content: '*, *::before { overflow-anchor: none !important; }' });

/** Het menu: op een telefoon achter "Meer". */
const naarMenu = async (page: Page, isMobile: boolean) => {
  await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible({ timeout: 15_000 });
  if (isMobile) await page.getByRole('navigation', { name: 'Hoofdnavigatie' }).getByRole('button', { name: 'Meer', exact: true }).click();
  const menu = page.getByRole('navigation', { name: 'Zijbalk' });
  await expect(menu.getByRole('button', { name: 'Filmnummers', exact: true })).toBeVisible();
  return menu;
};

/** Het vak dat op een computer op de kaart ligt: de lijst, of dicht alleen haar knop. */
const lijstVak = (page: Page) => page.locator('[data-lijst-op-kaart]');
/** Het stuk van de kaart dat te zien is: op een computer links van de lijst. */
const vrij = async (page: Page) => {
  const vak = (await kaart(page).boundingBox())!;
  const lijst = await lijstVak(page).filter({ has: page.getByRole('list') }).boundingBox({ timeout: 500 }).catch(() => null);
  return lijst ? { ...vak, width: lijst.x - vak.x } : vak;
};
const inVrij = async (page: Page, nummer: string) => {
  const [v, p] = [await vrij(page), await midden(page, nummer)];
  return p.x > v.x + 9 && p.x < v.x + v.width - 9 && p.y > v.y + 9 && p.y < v.y + v.height - 9;
};
/** Alles wat over elkaar staat: nummers, de knoppen, de naam van de bron en de lijst. */
const overElkaar = (page: Page) => page.evaluate(() => {
  const vakken = [...document.querySelectorAll<HTMLElement>('.live-bus-nummer')].map((el) => ({ naam: el.textContent ?? '', r: el.getBoundingClientRect() }));
  for (const naam of ['Dichterbij', 'Verder weg', 'Toon alle bussen']) vakken.push({ naam, r: document.querySelector(`button[aria-label="${naam}"]`)!.getBoundingClientRect() });
  vakken.push({ naam: 'bron', r: document.querySelector('[data-kaartbron]')!.getBoundingClientRect() });
  const lijst = document.querySelector('[data-lijst-op-kaart]');
  if (lijst) vakken.push({ naam: 'lijst', r: lijst.getBoundingClientRect() });
  const uit: string[] = [];
  vakken.forEach((a, i) => vakken.slice(i + 1).forEach((b) => {
    if (/^(Toon alle bussen|Dichterbij|Verder weg)$/.test(a.naam) && /^(Toon alle bussen|Dichterbij|Verder weg)$/.test(b.naam)) return;
    if (a.r.left < b.r.right - 0.5 && a.r.right > b.r.left + 0.5 && a.r.top < b.r.bottom - 0.5 && a.r.bottom > b.r.top + 0.5) uit.push(`${a.naam} over ${b.naam}`);
  }));
  return uit;
});

/** Wacht tot de kaart stilstaat. Tijdens het inzoomen schuift een nummer heel even
 *  over een knop, en op een trage machine duurt dat langer dan een vaste tijd.
 *  Meet daarna één keer: wat dan nog over elkaar staat, blijft zo staan. */
const kaartStil = async (page: Page) => {
  await kaart(page).evaluate((vak) => new Promise<void>((klaar) => {
    // Na de kaart zelf: haar waarnemer van de maat bestond eerder dan deze.
    const maat = new ResizeObserver(() => {
      maat.disconnect();
      // De beweging begint pas in het beeld na de tik.
      requestAnimationFrame(() => requestAnimationFrame(() => klaar()));
    });
    maat.observe(vak);
  }));
  await expect(kaart(page).locator('.leaflet-zoom-anim')).toHaveCount(0);
  // Leaflet telt een kwart seconde en haalt dan die klasse weg. Kwam het eerste
  // beeld laat, dan glijden de bussen op dat moment nog: wacht tot ze er zijn.
  await kaart(page).evaluate(async (vak) => { await Promise.allSettled(vak.getAnimations({ subtree: true }).map((a) => a.finished)); });
  // Schuift ze zonder te zoomen (de lijst ging open of dicht), dan zegt geen klasse
  // of animatie dat: wacht tot haar laag tien beelden op dezelfde plaats ligt.
  await kaart(page).evaluate(async (vak) => {
    const laag = vak.querySelector('.leaflet-map-pane');
    if (!laag) return;
    for (let plek = '', gelijk = 0; gelijk < 10; gelijk += 1) {
      await new Promise((klaar) => { requestAnimationFrame(klaar); });
      const { x, y } = laag.getBoundingClientRect();
      if (`${x} ${y}` !== plek) [plek, gelijk] = [`${x} ${y}`, 0];
    }
  });
};

test('elke bus staat op de kaart en in de lijst, en geen twee nummers staan over elkaar', async ({ page }) => {
  const { buiten, fouten } = await open(page);
  await expect(kaart(page).getByRole('button')).toHaveCount(10);
  await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem')).toHaveCount(10);
  await expect(bus(page, '990001')).toHaveAccessibleName('Bus 990001, Oosterdam Markt naar Westhoek Station, 7 minuten te laat');
  await expect(bus(page, '990001').locator('.live-bus-nummer')).toHaveAttribute('data-laat', '+7');
  await expect(bus(page, '990001')).toHaveText('990001');
  await expect(bus(page, '990004').locator('.live-bus-nummer')).not.toHaveAttribute('data-laat');
  expect(await overElkaar(page)).toEqual([]);
  // Ook na inzoomen en uitzoomen niet.
  for (const knop of ['Dichterbij', 'Verder weg', 'Verder weg', 'Verder weg']) {
    await page.getByRole('button', { name: knop }).click();
    await kaartStil(page);
    expect(await overElkaar(page), knop).toEqual([]);
  }
  // Het raakvlak is minstens 44 px, en de pagina schuift nooit opzij.
  const vak = (await bus(page, '990001').boundingBox())!;
  expect(Math.min(vak.width, vak.height)).toBeGreaterThanOrEqual(44);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
  for (const naam of ['© OpenMapTiles', '© OpenStreetMap-bijdragers']) await expect(page.getByRole('link', { name: naam })).toBeInViewport();
  // Alleen de kaartdienst, en die is hier onderschept. Ze krijgt welk stuk kaart
  // iemand bekijkt en verder niets: geen bus, geen dienst, geen loop.
  await expect(ondergrond(page).first()).toBeVisible();
  // Scherper dan twee keer tekent ze nooit, ook niet op een telefoon met een fijner scherm.
  expect(await ondergrond(page).first().evaluate((d) => [(d as HTMLCanvasElement).width <= 512, d.getAttribute('lang')])).toEqual([true, 'nl']);
  expect(new Set(buiten.map((u) => new URL(u).origin))).toEqual(new Set([KAART_IN_KLEUR]));
  expect(buiten.filter((u) => !/\/planet(\/20260101_000000_xx\/\d+\/\d+\/\d+\.pbf)?$/.test(u))).toEqual([]);
  expect(fouten).toEqual([]);
});

for (const [wat, stuk] of [
  ['het adres van de kaart niet komt', (page: Page) => page.route(`${KAART_IN_KLEUR}/planet`, (r) => r.abort())],
  ['de kaartdienst een foutcode geeft', (page: Page) => page.route(`${KAART_IN_KLEUR}/planet`, (r) => r.fulfill({ status: 503, body: '' }))],
  ['geen enkele tegel van het eerste beeld lukt', (page: Page) => page.route(`${KAART_IN_KLEUR}/planet/**`, (r) => r.fulfill({ status: 503, body: '' }))],
] as const) {
  test(`als ${wat}, komt de uitwijkkaart eronder, met haar eigen bron`, async ({ page }) => {
    const { buiten, fouten } = await open(page, undefined, 'light', stuk);
    await expect(kaart(page).locator('img.leaflet-tile-loaded').first()).toBeVisible({ timeout: 10_000 });
    await expect(ondergrond(page)).toHaveCount(0);
    await expect(page.getByRole('link', { name: '© OpenStreetMap-bijdragers' })).toBeInViewport();
    await expect(page.getByRole('link', { name: /OpenMapTiles|OpenFreeMap/ })).toHaveCount(0);
    expect(new Set(buiten.map((u) => new URL(u).origin))).toEqual(new Set([KAART_IN_KLEUR, 'https://tile.openstreetmap.org']));
    await expect(kaart(page).locator('img.leaflet-tile-loaded').first()).toHaveCSS('width', '257px');
    // In kleur: over een lichte kaart ligt geen filter, donker kleurt ze mee.
    const beeld = kaart(page).locator('.leaflet-tile-pane');
    await expect(beeld).toHaveCSS('filter', 'none');
    await zetThema(page, 'dark');
    await expect(beeld).toHaveCSS('filter', /invert\(1\) hue-rotate/);
    await expect(kaart(page).getByRole('button')).toHaveCount(10);
    await page.getByRole('button', { name: 'Dichterbij' }).click();
    await kaartStil(page);
    expect(await overElkaar(page)).toEqual([]);
    expect(fouten).toEqual([]);
  });
}

test('het eerste beeld wacht op de lettertypes', async ({ page }) => {
  await open(page, undefined, undefined, (p) => p.addInitScript(() => {
    Object.getPrototypeOf(document.fonts).load = () => new Promise((klaar) => { setTimeout(() => { (window as unknown as { lettersKlaar: boolean }).lettersKlaar = true; klaar([]); }, 1_000); });
  }));
  const eerste = await page.waitForFunction(() => document.querySelector('canvas.leaflet-tile-loaded') && { metLetters: (window as unknown as { lettersKlaar?: boolean }).lettersKlaar === true });
  expect(await eerste.jsonValue()).toEqual({ metLetters: true });
});

test('dichtbij vraagt de kaart geen tegels die niet bestaan, en tekent ze verder', async ({ page }) => {
  const { buiten } = await open(page);
  await kop(page, '990008').click();
  await page.waitForTimeout(900);
  for (let i = 0; i < 4; i += 1) { await page.getByRole('button', { name: 'Dichterbij' }).click(); await page.waitForTimeout(450); }
  await expect(ondergrond(page).first()).toBeVisible();
  const stappen = buiten.flatMap((u) => /_xx\/(\d+)\//.exec(u)?.[1] ?? []).map(Number);
  expect(Math.max(...stappen)).toBe(14);
});

test('open- en dichtknijpen tijdens het laden laat geen leeg vlak achter', async ({ page, browserName, isMobile }) => {
  test.skip(browserName !== 'chromium' || !isMobile, 'twee vingers kan alleen hier');
  await open(page, undefined, 'light', (p) => p.route(`${KAART_IN_KLEUR}/planet/**`, async (route) => { await new Promise((klaar) => { setTimeout(klaar, 900); }); await route.fallback(); }));
  await expect(kaart(page).locator('canvas.leaflet-tile').first()).toBeAttached();
  await kaart(page).scrollIntoViewIfNeeded();
  const vak = (await kaart(page).boundingBox())!;
  const x = vak.x + vak.width / 2;
  const y = vak.y + vak.height / 2;
  const cdp = await page.context().newCDPSession(page);
  const vingers = (type: 'touchStart' | 'touchMove' | 'touchEnd', a = 0) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: x - a, y, id: 1 }, { x: x + a, y, id: 2 }] });
  await vingers('touchStart', 40);
  for (const a of [...Array.from({ length: 12 }, (_, i) => 40 + i * 10), ...Array.from({ length: 11 }, (_, i) => 150 - i * 11)]) { await vingers('touchMove', a); await page.waitForTimeout(16); }
  await vingers('touchEnd');
  await expect.poll(() => volledig(page), { timeout: 8_000 }).toBe(true);
});

/** Sleept de kaart, zonder een bus te raken. */
const schuif = async (page: Page, dx: number, dy: number) => {
  await kaart(page).scrollIntoViewIfNeeded();
  const vak = (await kaart(page).boundingBox())!;
  const x = vak.x + vak.width * 0.4;
  const y = vak.y + vak.height * 0.5;
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + dx, y + dy, { steps: 8 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(600);
};

test('mislukte een deel van de tegels, dan komt dat bij het verschuiven alsnog', async ({ page }) => {
  let stuk = true;
  let mis = 0;
  await open(page, undefined, 'light', (p) => p.route(`${KAART_IN_KLEUR}/planet/**`, (route) => {
    if (!stuk || Number(/(\d+)\/\d+\.pbf$/.exec(route.request().url())![1]) % 2 === 0) return route.fallback();
    mis += 1;
    return route.fulfill({ status: 503, body: '' });
  }));
  await expect.poll(async () => (await getekend(page)).some((t) => t.weg)).toBe(true);
  expect(mis).toBeGreaterThan(0);
  expect(await volledig(page)).toBe(false);
  stuk = false;
  await schuif(page, 24, 12);
  await expect.poll(() => volledig(page)).toBe(true);
});

test('op een groot scherm staan alle plaatsnamen er nog na verschuiven en een ander thema', async ({ page, isMobile }) => {
  test.skip(isMobile, 'gaat over een groot scherm');
  // Hoog genoeg om van bij het eerste beeld meer dan zestien stukken kaart te tonen.
  await page.setViewportSize({ width: 2560, height: 2000 });
  await open(page, undefined, 'light');
  await expect.poll(() => volledig(page)).toBe(true);
  for (const [dx, dy] of [[-400, -300], [-400, -300], [300, 200]] as const) await schuif(page, dx, dy);
  await expect.poll(() => volledig(page)).toBe(true);
  await zetThema(page, 'dark');
  await expect.poll(() => volledig(page)).toBe(true);
  await schuif(page, 300, 250);
  await expect.poll(() => volledig(page)).toBe(true);
});

test('de naam van de bron past in de kaart, op elke breedte en met elke letter', async ({ page, isMobile }) => {
  await open(page);
  /** Elke naam die niet volledig in de kaart staat, of waar iets anders bovenop ligt. */
  const fout = () => page.evaluate(() => {
    const vak = document.querySelector('.live-kaart')!.getBoundingClientRect();
    return [...document.querySelectorAll('[data-kaartbron] a')].filter((a) => a.getClientRects().length > 0).filter((a) => {
      const r = a.getBoundingClientRect();
      const binnen = r.left >= vak.left && r.right <= vak.right && r.top >= vak.top && r.bottom <= vak.bottom;
      return !binnen || document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2) !== a;
    }).map((a) => a.textContent);
  });
  // Niet elk toestel tekent onze letter even breed: op Linux scheelt het 14 pixels.
  for (const extra of ['0px', '0.6px']) {
    await page.locator('[data-kaartbron]').evaluate((el, e) => { (el as HTMLElement).style.letterSpacing = e; }, extra);
    for (const breed of isMobile ? [320, 360, 390] : [768, 1024, 1100, 1280, 1440]) {
      const waar = `${breed}, letter ${extra} breder`;
      await page.setViewportSize({ width: breed, height: 800 });
      await expect(kaart(page)).toBeVisible();
      await kaart(page).evaluate((el) => el.scrollIntoView({ block: 'center' }));
      await kaartStil(page);
      expect(await fout(), waar).toEqual([]);
      for (const naam of ['© OpenMapTiles', '© OpenStreetMap-bijdragers']) await expect(page.getByRole('link', { name: naam }), waar).toBeInViewport();
      // Ook een vak van twee regels ligt over geen enkel nummer.
      expect(await overElkaar(page), waar).toEqual([]);
    }
  }
});

test('tegels overlappen elkaar één pixel, zodat er geen lijntjes tussen staan', async ({ page }) => {
  await open(page);
  await expect(ondergrond(page).first()).toHaveCSS('width', '257px');
  await expect(ondergrond(page).first()).toHaveCSS('height', '257px');
});

/** Hoe de ondergrond op het scherm staat: hoeveel ze uitgerekt is, en hoeveel beeldpunten ze per punt tekent. */
const scherpte = (page: Page) => kaart(page).evaluate((vak) => {
  const lagen = [...vak.querySelectorAll<HTMLElement>('.leaflet-tile-container')].filter((l) => l.querySelector('canvas.leaflet-tile-loaded'));
  return {
    uitgerekt: [...new Set(lagen.map((l) => new DOMMatrix(getComputedStyle(l).transform).a))],
    punten: [...new Set(lagen.flatMap((l) => [...l.querySelectorAll('canvas.leaflet-tile-loaded')].map((d) => (d as HTMLCanvasElement).width / 256)))],
  };
});

test('de kaart is scherp: dubbel getekend, en op een computer nergens uitgerekt', async ({ page, isMobile }) => {
  await open(page);
  await expect.poll(() => volledig(page)).toBe(true);
  expect((await scherpte(page)).punten).toEqual([2]);
  if (isMobile) return;
  expect(await page.evaluate(() => window.devicePixelRatio)).toBe(1);
  // Bij het openen, op elke maat van het scherm, en na het wiel en de knoppen.
  for (const [width, height] of [[1024, 768], [1920, 1080], [1688, 1251], [1440, 900]] as const) {
    await page.setViewportSize({ width, height });
    await kaartStil(page);
    await expect.poll(() => scherpte(page), { message: `${width} x ${height}` }).toEqual({ uitgerekt: [1], punten: [2] });
    expect(await overElkaar(page), `${width} x ${height}`).toEqual([]);
    for (const naam of ['990001', '990005', '990008']) expect(await inVrij(page, naam), `${naam} in beeld op ${width} x ${height}`).toBe(true);
  }
  const vak = (await kaart(page).boundingBox())!;
  await page.mouse.move(vak.x + vak.width * 0.45, vak.y + vak.height * 0.3);
  const afstand = async () => { const [a, b] = [await midden(page, '990001'), await midden(page, '990003')]; return Math.hypot(a.x - b.x, a.y - b.y); };
  for (const [doe, keer] of [[() => page.mouse.wheel(0, -100), 2], [() => page.mouse.wheel(0, -100), 2], [() => page.getByRole('button', { name: 'Verder weg' }).click(), 0.5]] as const) {
    const voor = await afstand();
    await doe();
    await expect.poll(async () => await afstand() / voor).toBeCloseTo(keer, 1);
    await page.waitForTimeout(300);
    await expect(kaart(page).locator('.leaflet-zoom-anim')).toHaveCount(0);
    await expect.poll(() => scherpte(page)).toEqual({ uitgerekt: [1], punten: [2] });
  }
});

test('blijven de lettertypes uit, dan komt de kaart toch', async ({ page }) => {
  await open(page, undefined, undefined, (p) => p.addInitScript(() => { Object.getPrototypeOf(document.fonts).load = () => new Promise(() => {}); }));
  await expect(ondergrond(page).first()).toBeVisible({ timeout: 8_000 });
});

test('wisselt het thema terwijl de kaart openstaat, dan tekent ze zich opnieuw', async ({ page }) => {
  await open(page, undefined, 'light');
  await expect.poll(() => grond(page)).toBeGreaterThan(200);
  // Water, wegen en namen in de kleuren van dat thema.
  await expect.poll(() => volledig(page)).toBe(true);
  const plek = await midden(page, '990003');
  await zetThema(page, 'dark');
  await expect.poll(() => grond(page)).toBeLessThan(60);
  await expect.poll(() => volledig(page)).toBe(true);
  const na = await midden(page, '990003');
  expect(Math.hypot(na.x - plek.x, na.y - plek.y)).toBeLessThan(1);
  await zetThema(page, 'light');
  await expect.poll(() => grond(page)).toBeGreaterThan(200);
});

for (const thema of ['light', 'dark'] as const) {
  test(`defecten en keuring staan bij de open bus, de lijst pas na een tik (${thema})`, async ({ page, isMobile }) => {
    const gevraagd: string[] = [];
    page.on('request', (r) => { const pad = new URL(r.url()).pathname; if (/^\/api\/(vehicles|vehicle-expiries|defecten)$/.test(pad)) gevraagd.push(pad); });
    const { beurt, fouten } = await open(page, (keer) => liveBussen(Date.now() + (keer - 1) * 20_000), thema);
    expect(gevraagd).toEqual([]);
    await kop(page, '990003').click();
    const tegel = rij(page, '990003').getByRole('button', { name: /^Defecten/ });
    await expect(tegel).toHaveText('Defecten2 open');
    await expect(rij(page, '990003').getByText(/^vervalt \w\w \d+ \w+$/)).toBeVisible();
    await staatStil(page, '990003');
    expect(await heelInBeeld(page, '990003')).toBe(true);
    const lijst = page.getByRole('list', { name: 'Open defecten' });
    await expect(lijst).toHaveCount(0);
    // Onderaan het scherm: de lijst schuift bij die ene tik zelf in beeld.
    await tegel.evaluate((el) => { const vak = el.closest('[data-live-lijst], [data-scroll-root]')!; const onder = el.closest('[data-live-lijst]')?.getBoundingClientRect().bottom ?? window.innerHeight; vak.scrollTop -= onder - 170 - el.getBoundingClientRect().bottom; });
    await staatStil(page, '990003');
    await tegel.click();
    await expect(lijst.getByRole('listitem')).toHaveText(['Achterdeur sluit traag bij koud weerTechniek', 'Lader op rij 4 werkt nietInterieur'].map((tekst, i) => new RegExp(`^${tekst}gemeld \\w\\w \\d+ \\w+${jaarErbij(DEFECTEN[i])}$`)));
    await staatStil(page, '990003');
    const fiche = page.getByRole('button', { name: 'Open de fiche van deze bus' });
    expect(await fiche.evaluate((el) => { const r = el.getBoundingClientRect(); return [r.top + 3, r.bottom - 3].every((y) => el.contains(document.elementFromPoint(r.left + 30, y))); })).toBe(true);
    await expect(page.locator('main')).not.toContainText('Technieker');
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('main').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
    // Verversen vraagt ze niet opnieuw, en laat de lijst open.
    for (let i = 0; i < 3; i += 1) await beurt();
    await expect(lijst).toBeVisible();
    expect(gevraagd.sort()).toEqual(['/api/defecten', '/api/vehicle-expiries', '/api/vehicles']);
    // Een bus zonder defecten, en een die niet in Voertuigen staat.
    await kop(page, '990001').click();
    await expect(rij(page, '990001').getByText('In orde')).toBeVisible();
    await expect(rij(page, '990001').getByText('Geen', { exact: true })).toBeVisible();
    await expect(rij(page, '990001').getByRole('button', { name: /^Defecten/ })).toHaveCount(0);
    await kop(page, '880010').click();
    await expect(kop(page, '880010')).toHaveAttribute('aria-expanded', 'true');
    await expect(page.getByText('Keuring', { exact: true })).toHaveCount(0);
    if (isMobile) await expect(rij(page, '880010').getByRole('button', { name: 'Toon op de kaart' })).toBeVisible();
    expect(fouten).toEqual([]);
  });
}

test('van de defecten naar de fiche van dat voertuig', async ({ page }) => {
  await open(page);
  await kop(page, '990003').click();
  await rij(page, '990003').getByRole('button', { name: /^Defecten/ }).click();
  await page.getByRole('button', { name: 'Open de fiche van deze bus' }).click();
  await expect(page).toHaveURL(/\/techniek\/voertuigen\/p3$/);
});

test('konden defecten en keuring niet laden, dan staat dat er, met Opnieuw', async ({ page }) => {
  let stuk = true;
  await open(page, undefined, undefined, (p) => p.route('**/api/defecten?*', (route) => (stuk ? route.fulfill({ status: 500, contentType: 'application/json', body: '{"error":"kapot"}' }) : route.fallback())));
  await kop(page, '990001').click();
  await expect(rij(page, '990001').getByText('Defecten en keuring konden niet laden.')).toBeVisible();
  await expect(rij(page, '990001').getByText(/^(Geen|In orde|geen datum)$/)).toHaveCount(0);
  stuk = false;
  await rij(page, '990001').getByRole('button', { name: 'Opnieuw' }).click();
  await expect(rij(page, '990001').getByText('Geen', { exact: true })).toBeVisible();
});

test('de rij toont dienst, loop en stand op één regel, en de rit pas na een tik', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1024, height: 768 });
  await open(page);
  for (const nummer of ['990001', '990004', '990009']) {
    await expect(kop(page, nummer)).toHaveText(/^\d{6}Dienst \d+loop \d+(\+\d+\u202Fmin te laat|vertrekt 16:58)$/);
    // Eén regel hoog, ook met de langste stand ernaast.
    expect((await kop(page, nummer).boundingBox())!.height, nummer).toBeLessThan(isMobile ? 47 : 56);
  }
  await expect(kop(page, '880010')).toHaveText('880010Geen rit');
  await expect(page.getByRole('list', { name: 'Bussen' })).not.toContainText(/Westhoek|daarna|laatste rit/);
  await kop(page, '990003').click();
  await expect(rij(page, '990003')).toContainText(/Lindedorp Sint-Pietersplein\s+naar\s+Molenwijkdaarna 17:25 naar Oosterdam Markt/);
  await kop(page, '990001').click();
  await expect(rij(page, '990001')).toContainText(/Oosterdam Markt\s+naar\s+Westhoek Stationlaatste rit van deze loop/);
});

test('de dichte rij blijft één regel met bredere letters en op een smaller toestel', async ({ page, isMobile }) => {
  await open(page);
  const eenRegel = async (wat: string) => {
    for (const nummer of ['990001', '990002', '990004', '990009']) expect((await kop(page, nummer).boundingBox())!.height, `${nummer}, ${wat}`).toBeLessThan(isMobile ? 47 : 56);
  };
  // Op Linux zijn dezelfde letters ongeveer 5 % breder dan op een Mac of een iPhone. Zonder
  // speling zie je dat hier niet, en springt de loop daar naar een tweede regel.
  const breder = await page.addStyleTag({ content: '[id^="live-bus-"] button * { letter-spacing: 0.028em; }' });
  await eenRegel('letters ruim 5 % breder');
  if (!isMobile) {
    // Op Windows neemt een schuifbalk daar nog eens 15 punten van de lijst.
    await page.addStyleTag({ content: '[data-live-lijst] { padding-right: 15px; }' });
    await eenRegel('bredere letters en een schuifbalk');
    return;
  }
  await breder.evaluate((stijl) => (stijl as Element).remove());
  await page.setViewportSize({ width: 375, height: 667 });
  await eenRegel('375 breed');
});

test('telefoon: de dichte rijen zijn laag, maar groot genoeg om te tikken en te lezen', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'op een computer houden de rijen hun hoogte');
  await open(page);
  const rijen = await page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').evaluateAll((lijst) => lijst.map((li) => {
    const knop = li.querySelector('button')!;
    const letters = [...knop.querySelectorAll('*')].filter((e) => !e.closest('.sr-only') && [...e.childNodes].some((n) => n.nodeType === 3 && n.textContent!.trim()));
    // Afgerond: zolang het scherm nog inschuift meet 44 als 43,99994.
    return { hoog: Math.round(knop.getBoundingClientRect().height * 100) / 100, tweede: /jouw|geleden/.test(knop.textContent!), letter: Math.min(...letters.map((e) => parseFloat(getComputedStyle(e).fontSize))) };
  }));
  expect(rijen).toHaveLength(10);
  for (const r of rijen) {
    expect(r.hoog).toBeGreaterThanOrEqual(44);
    expect(r.hoog).toBeLessThan(r.tweede ? 67 : 47);
    expect(r.letter).toBeGreaterThanOrEqual(12);
  }
});

/** Zoals vanaf het beginscherm van een iPhone: Playwright kent de veilige zones van iOS niet.
 *  De onderbalk zet de zijne in het script. Vervang daar alleen die ene: in een klassenaam
 *  zou ze de klasse stukmaken. */
const metInsets = (page: Page, boven: number, onder: number) => page.route(/\/assets\/index-[^/]*\.(css|js)$/, async (route) => {
  const response = await route.fetch();
  const inhoud = await response.text();
  await route.fulfill({
    response,
    body: route.request().url().endsWith('.js')
      ? inhoud.replaceAll('max(0.75rem, env(safe-area-inset-bottom))', `max(0.75rem, ${onder}px)`)
      : inhoud.replace(/env\(safe-area-inset-top(?:,[^)]*)?\)/g, `${boven}px`).replace(/env\(safe-area-inset-bottom(?:,[^)]*)?\)/g, `${onder}px`),
  });
});
/** Hoe hoog het eerste laadvlak van de kaart en van een rij was. */
const metSkelet = (page: Page) => page.addInitScript(() => {
  new MutationObserver((_, kijker) => {
    const [vak, rijen] = document.querySelector('[aria-label="De bussen laden"]')?.children ?? [];
    if (!vak || !rijen) return;
    (window as unknown as { skelet: number[] }).skelet = [vak, rijen.children[0]!].map((e) => e.getBoundingClientRect().height);
    kijker.disconnect();
  }).observe(document, { childList: true, subtree: true });
});
/** De ruimte waarin de pagina te zien is: onder de bovenbalk en boven de onderbalk. */
const zichtbaar = (page: Page) => page.evaluate(() => {
  const balk = document.querySelector('nav[aria-label="Hoofdnavigatie"]')?.getBoundingClientRect();
  return { boven: document.querySelector('.topbar')!.getBoundingClientRect().bottom, onder: balk?.height ? balk.top : window.innerHeight };
});

for (const [toestel, width, height, boven, onder, rijen] of [
  ['390 x 844', 390, 844, 0, 0, 2],
  // Vanaf het beginscherm: de statusbalk staat boven de pagina, of ligt eroverheen.
  ['390 x 844 als app, statusbalk erboven', 390, 797, 0, 34, 2],
  ['390 x 844 als app, statusbalk eroverheen', 390, 844, 47, 34, 2],
  ['390 x 664, in Safari met zijn balken', 390, 664, 0, 0, 1],
  ['375 x 667', 375, 667, 0, 0, 1],
  ['375 x 667 als app, statusbalk erboven', 375, 647, 0, 0, 1],
] as const) {
  test(`telefoon ${toestel}: een ruime kaart, en toch rijen in beeld`, async ({ page, isMobile }) => {
    test.skip(!isMobile, 'op een computer staat de kaart naast de lijst');
    await page.setViewportSize({ width, height });
    await open(page, undefined, undefined, async (p) => { await metInsets(p, boven, onder); await metSkelet(p); });
    await staatStil(page, '990006');
    const vak = (await kaart(page).boundingBox())!;
    const ruimte = await zichtbaar(page);
    // De proef zelf: de balken laten de veilige zones vrij.
    expect(ruimte.boven).toBeCloseTo(65 + boven, 0);
    expect(height - (await page.getByRole('navigation', { name: 'Hoofdnavigatie' }).boundingBox().then((b) => b!.y + b!.height))).toBeCloseTo(Math.max(12, onder), 0);
    expect(vak.height).toBeGreaterThan(280);
    expect(vak.height / (ruimte.onder - ruimte.boven)).toBeLessThan(0.62);
    const heel = await page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').evaluateAll((lijst, grens) => lijst.filter((li) => li.getBoundingClientRect().bottom <= grens).length, ruimte.onder);
    expect(heel).toBeGreaterThanOrEqual(rijen);
    // Wat laadt is even hoog als wat erna komt: er verspringt niets.
    const skelet = await page.evaluate(() => (window as unknown as { skelet: number[] }).skelet);
    expect(skelet[0]).toBeCloseTo(vak.height, 0);
    expect(Math.abs(skelet[1]! - (await kop(page, '990004').boundingBox())!.height)).toBeLessThan(3);
    await kaartStil(page);
    expect(await overElkaar(page)).toEqual([]);
    // Een rij laag in de lijst klapt helemaal open boven de onderbalk, en de kaart is van daar te vinden.
    await kop(page, '990008').click();
    await staatStil(page, '990008');
    expect(await heelInBeeld(page, '990008')).toBe(true);
    await rij(page, '990008').getByRole('button', { name: 'Toon op de kaart' }).click();
    await staatStil(page, '990008');
    const terug = (await kaart(page).boundingBox())!;
    expect(terug.y).toBeGreaterThanOrEqual(ruimte.boven);
    expect(terug.y + terug.height).toBeLessThanOrEqual(ruimte.onder);
  });
}

test('liggend en op een tablet: de kaart vult nooit het hele scherm', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await open(page);
  for (const [width, height] of [[844, 390], [844, 338], [740, 304], [667, 331], [768, 1024], [1023, 768]] as const) {
    await page.setViewportSize({ width, height });
    await staatStil(page, '990006');
    const vak = (await kaart(page).boundingBox())!;
    const ruimte = await zichtbaar(page);
    // Wie de kaart helemaal in beeld heeft, moet de pagina ernaast of eronder nog kunnen schuiven.
    const eronder = ruimte.onder - ruimte.boven - vak.height;
    const ernaast = width - vak.x - vak.width;
    expect(Math.max(eronder, ernaast), `${width} x ${height}`).toBeGreaterThanOrEqual(64);
    if (height > 700) expect(vak.height / (ruimte.onder - ruimte.boven), `${width} x ${height}`).toBeGreaterThan(0.45);
    // De knoppen en de naam van de bron passen erin, boven elkaar.
    const [knop, bron] = [(await page.getByRole('button', { name: 'Toon alle bussen' }).boundingBox())!, (await page.locator('[data-kaartbron]').boundingBox())!];
    expect(knop.y + knop.height, `${width} x ${height}`).toBeLessThanOrEqual(bron.y);
    await kaartStil(page);
    expect(await overElkaar(page), `${width} x ${height}`).toEqual([]);
  }
});

test('jouw dienst staat bovenaan, met het streepje', async ({ page }) => {
  await open(page);
  await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').first()).toContainText(/990006.*jouw dienst/);
});

test('een tik op een rij brengt de kaart naar die bus, een tik op een bus licht haar rij op', async ({ page, isMobile }) => {
  await open(page);
  await kop(page, '990008').click();
  await expect(rij(page, '990008')).toHaveAttribute('aria-current', 'true');
  // Op een telefoon blijft de pagina bij de open rij; een tweede tik gaat naar de kaart.
  await staatStil(page, '990008');
  expect(await heelInBeeld(page, '990008')).toBe(true);
  if (isMobile) await kop(page, '990008').click();
  await expect(kaart(page)).toBeInViewport({ ratio: 0.9 });
  if (isMobile) {
    // De knop in de open rij doet hetzelfde.
    await zetOp(page, '990008', 160);
    await staatStil(page, '990008');
    await expect(kaart(page)).not.toBeInViewport();
    await rij(page, '990008').getByRole('button', { name: 'Toon op de kaart' }).click();
    await expect(kaart(page)).toBeInViewport({ ratio: 0.9 });
  } else await expect(page.getByRole('button', { name: 'Toon op de kaart' })).toHaveCount(0);
  await expect(kop(page, '990008')).toHaveAttribute('aria-expanded', 'true');
  await expect(async () => {
    const vak = await vrij(page);
    const b = await midden(page, '990008');
    expect(Math.hypot(b.x - (vak.x + vak.width / 2), b.y - (vak.y + vak.height / 2))).toBeLessThan(4);
  }).toPass({ timeout: 5_000 });

  await page.getByRole('button', { name: 'Toon alle bussen' }).click();
  await page.waitForTimeout(600);
  // Op het nummer tikken telt ook, niet alleen op de pijl.
  await bus(page, '990003').locator('.live-bus-nummer').click();
  await expect(rij(page, '990003')).toHaveAttribute('aria-current', 'true');
  await expect(rij(page, '990008')).not.toHaveAttribute('aria-current', 'true');
  await expect(bus(page, '990003')).toHaveAttribute('aria-pressed', 'true');
  if (isMobile) await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').first()).toContainText('990003');
  else await expect(rij(page, '990003')).toBeInViewport();
});

test('klapt er hogerop een rij dicht, dan blijft de aangetikte rij staan waar ze staat', async ({ page, isMobile }) => {
  await open(page);
  // De volgorde in de lijst is die van de vertraging: 990001 staat boven 990002.
  await kop(page, '990001').click();
  await staatStil(page, '990001');
  // Bovenaan, zodat de open rij eronder past: anders schuift ze terecht nog op. Een
  // rij lager in de lijst komt niet zo hoog, want dan is de lijst al ten einde.
  await zetOp(page, '990002', isMobile ? 80 : (await page.locator('[data-live-lijst]').boundingBox())!.y + 10);
  const voor = await staatStil(page, '990002');
  await kop(page, '990002').click();
  await expect(kop(page, '990002')).toHaveAttribute('aria-expanded', 'true');
  await expect(kop(page, '990001')).toHaveAttribute('aria-expanded', 'false');
  const na = await staatStil(page, '990002');
  expect(Math.abs(na.top - voor.top)).toBeLessThan(1.5);
  expect(await heelInBeeld(page, '990002')).toBe(true);
});

test('een rij onderaan het scherm schuift net ver genoeg omhoog om helemaal te lezen', async ({ page, isMobile }) => {
  await open(page);
  const hoog = page.viewportSize()!.height;
  await zetOp(page, '990004', hoog - (isMobile ? 190 : 90));
  await staatStil(page, '990004');
  await kop(page, '990004').click();
  await staatStil(page, '990004');
  expect(await heelInBeeld(page, '990004')).toBe(true);
  await expect(rij(page, '990004').getByText('Proefmerk 9, diesel')).toBeInViewport({ ratio: 0.99 });
});

test('een tik op de kaart toont de hele rij, ook wat openklapt', async ({ page, isMobile }) => {
  test.skip(isMobile, 'op een telefoon staat haar rij dan bovenaan de lijst');
  await page.setViewportSize({ width: 1280, height: 800 });
  await open(page);
  await staatStil(page, '990008');
  for (const nummer of ['990008', '990001']) {
    await bus(page, nummer).click();
    await expect(rij(page, nummer)).toHaveAttribute('aria-current', 'true');
    await staatStil(page, nummer);
    expect(await heelInBeeld(page, nummer), nummer).toBe(true);
  }
  // Een laag venster: ze past niet in haar geheel in de lijst, en staat er dan vanaf haar begin. Van onder en van boven.
  await page.setViewportSize({ width: 1280, height: 620 });
  for (const nummer of ['990008', '990001']) {
    await page.getByRole('button', { name: 'Toon alle bussen' }).click();
    await kaartStil(page);
    await bus(page, nummer).click();
    await expect(rij(page, nummer)).toHaveAttribute('aria-current', 'true');
    const { top } = await staatStil(page, nummer);
    expect(Math.abs(top - (await page.locator('[data-live-lijst]').boundingBox())!.y), nummer).toBeLessThan(2);
  }
});

test.describe('computer: de lijst ligt op de kaart', () => {
  test.skip(({ isMobile }) => isMobile, 'op een telefoon staat ze eronder');
  const ALLE = ['990001', '990002', '990003', '990004', '990005', '990006', '990007', '990008', '990009', '880010'];
  const knop = (page: Page, naam: 'Verberg lijst' | 'Toon lijst') => page.getByRole('button', { name: naam });
  const lijst = (page: Page) => page.getByRole('list', { name: 'Bussen' });
  const nietVrij = async (page: Page) => { const uit: string[] = []; for (const n of ALLE) if (!(await inVrij(page, n))) uit.push(n); return uit; };

  for (const [width, height] of [[1024, 768], [1280, 720], [1440, 900], [1920, 1080]] as const) {
    test(`${width} x ${height}: de kaart vult het venster, en past de bussen telkens in naast wat er ligt`, async ({ page }) => {
      await page.setViewportSize({ width, height });
      await open(page);
      await kaartStil(page);
      const maat = await page.evaluate(() => {
        const rol = document.querySelector('[data-scroll-root]')!;
        const k = document.querySelector('.live-kaart')!.getBoundingClientRect();
        return { schuift: rol.scrollHeight - rol.clientHeight, naast: Math.round(document.querySelector('h1')!.getBoundingClientRect().left - k.left), breed: k.width / rol.clientWidth };
      });
      expect(maat.schuift).toBeLessThanOrEqual(0);
      expect(Math.abs(maat.naast)).toBeLessThan(3);
      expect(maat.breed).toBeGreaterThan(0.9);
      const vrijEnLeesbaar = async (wat: string) => {
        expect(await nietVrij(page), wat).toEqual([]);
        expect(await overElkaar(page), wat).toEqual([]);
      };
      await vrijEnLeesbaar('bij het openen');
      await knop(page, 'Verberg lijst').click();
      await kaartStil(page);
      await expect(lijst(page)).toHaveCount(0);
      await expect(knop(page, 'Toon lijst')).toBeFocused();
      await vrijEnLeesbaar('dicht');
      await knop(page, 'Toon lijst').click();
      await kaartStil(page);
      await expect(knop(page, 'Verberg lijst')).toBeFocused();
      await vrijEnLeesbaar('weer open');
    });
  }

  test('de keuze blijft op dat toestel', async ({ page }) => {
    await open(page);
    await knop(page, 'Verberg lijst').click();
    await page.reload();
    await expect(knop(page, 'Toon lijst')).toBeVisible({ timeout: 15_000 });
    await expect(bus(page, '990001')).toBeVisible();
    await expect(lijst(page)).toHaveCount(0);
  });

  test('verschoof iemand de kaart, dan beweegt ze niet als de lijst dicht of open gaat', async ({ page }) => {
    await open(page);
    await kaartStil(page);
    await schuif(page, -30, -20);
    const voor = await midden(page, '990001');
    for (const naam of ['Verberg lijst', 'Toon lijst'] as const) {
      await knop(page, naam).click();
      await kaartStil(page);
      const na = await midden(page, '990001');
      expect(Math.hypot(na.x - voor.x, na.y - voor.y), naam).toBeLessThan(1);
      expect(await overElkaar(page), naam).toEqual([]);
    }
  });

  test('een bus op de kaart kiezen terwijl de lijst dicht is: ze gaat open op die bus, en de bus blijft te zien', async ({ page }) => {
    await open(page);
    await knop(page, 'Verberg lijst').click();
    await kaartStil(page);
    // Op haar plaats van dat moment ligt 990002 straks onder de lijst.
    const strook = (await kaart(page).boundingBox())!;
    expect((await midden(page, '990002')).x).toBeGreaterThan(strook.x + strook.width - 400);
    for (const nummer of ['990002', '990008']) {
      await bus(page, nummer).click();
      await expect(rij(page, nummer)).toHaveAttribute('aria-current', 'true');
      await staatStil(page, nummer);
      expect(await heelInBeeld(page, nummer), nummer).toBe(true);
      await expect.poll(() => inVrij(page, nummer), nummer).toBe(true);
      expect(await overElkaar(page), nummer).toEqual([]);
      await knop(page, 'Verberg lijst').click();
      await kaartStil(page);
    }
    // Haar gegevens weer lezen kan met nog een tik op dezelfde bus.
    await bus(page, '990008').click();
    await expect(rij(page, '990008')).toHaveAttribute('aria-current', 'true');
  });

  test('met Tab: eerst de bussen op de kaart, dan haar knoppen, de bron en de lijst', async ({ page }) => {
    await open(page);
    await kaartStil(page);
    await page.getByRole('button', { name: 'Dichterbij' }).focus();
    const gezien: string[] = [];
    for (let i = 0; i < 7; i += 1) {
      await page.keyboard.press('Tab');
      gezien.push(await page.evaluate(() => document.activeElement!.getAttribute('aria-label') ?? document.activeElement!.textContent!.slice(0, 13)));
    }
    expect(gezien).toEqual(['Verder weg', 'Toon alle bussen', 'OpenFreeMap', '© OpenMapTile', '© OpenStreetM', 'Verberg lijst', '990006Dienst ']);
    // Een bus die onder de lijst ligt komt er met Tab naast.
    await schuif(page, 330, 0);
    await page.getByRole('button', { name: 'Dichterbij' }).focus();
    for (let i = 0; i < 10; i += 1) {
      await page.keyboard.press('Shift+Tab');
      await page.waitForTimeout(350);
      const nummer = await page.evaluate(() => document.activeElement!.textContent!);
      expect(await inVrij(page, nummer), nummer).toBe(true);
    }
  });

  test('laadt de kaart niet, dan staat dat naast de lijst en niet eronder', async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.route(/\/assets\/kaart-[^/]*\.js/, (route) => route.abort());
    await open(page);
    await page.clock.fastForward(2_000);
    const tekst = page.getByText('De kaart kon niet laden. De lijst werkt gewoon verder.');
    await expect(tekst).toBeVisible({ timeout: 10_000 });
    const [t, l] = [(await tekst.boundingBox())!, (await lijstVak(page).boundingBox())!];
    expect(t.x + t.width).toBeLessThan(l.x);
    await expect(page.getByRole('button', { name: 'Opnieuw' })).toBeVisible();
  });
});

test('op de kaart gekozen, dan op haar rij getikt: ze blijft bovenaan staan', async ({ page, isMobile }) => {
  test.skip(!isMobile);
  await open(page);
  const eerste = page.getByRole('list', { name: 'Bussen' }).getByRole('listitem').first();
  await staatStil(page, '990003');
  await bus(page, '990003').click();
  await expect(eerste).toContainText('990003');
  await eerste.getByRole('button').first().click();
  await staatStil(page, '990003');
  await expect(eerste).toContainText('990003');
  await expect(eerste.getByRole('button').first()).toHaveAttribute('aria-expanded', 'true');
  // Een andere rij, terwijl deze van boven naar haar gewone plaats gaat: die andere blijft staan.
  await zetOp(page, '990001', 80);
  const voor = await staatStil(page, '990001');
  await kop(page, '990001').click();
  await expect(eerste).not.toContainText('990003');
  expect(Math.abs((await staatStil(page, '990001')).top - voor.top)).toBeLessThan(1.5);
});

test('verversen sluit de open rij niet en verschuift niets', async ({ page }) => {
  const { beurt } = await open(page, (keer) => liveBussen(Date.now() + (keer - 1) * 20_000));
  await kop(page, '990003').click();
  const voor = await staatStil(page, '990003');
  const uur = rij(page, '990003').getByText(/^\d\d:\d\d:\d\d$/);
  const eerst = await uur.innerText();
  for (let i = 0; i < 2; i += 1) await beurt();
  await expect(uur).not.toHaveText(eerst);
  await expect(kop(page, '990003')).toHaveAttribute('aria-expanded', 'true');
  expect(await staatStil(page, '990003')).toEqual(voor);
});

/** De fixture, met andere vertragingen vanaf het tweede antwoord: dan wijzigt de volgorde. */
const later = (vertraging: Record<string, number>) => (keer: number) => {
  const s = liveBussen(Date.now() + (keer - 1) * 20_000);
  return keer === 1 ? s : { ...s, bussen: s.bussen.map((b) => (String(b.bus) in vertraging ? { ...b, vertraging: vertraging[String(b.bus)]! } : b)) } as typeof s;
};
const rang = (page: Page, nummer: string) => page.evaluate((n) => { const li = document.getElementById(`live-bus-${n}`)!; return [...li.parentElement!.children].indexOf(li); }, nummer);

test('wijzigt de volgorde bij een verversing, dan blijft de open rij op haar plaats op het scherm', async ({ page, isMobile }) => {
  if (!isMobile) await page.setViewportSize({ width: 1280, height: 620 });
  // Eerst wordt de open bus zelf te laat en klimt ze, dan komt er een andere boven haar.
  const { beurt } = await open(page, (keer) => later(keer > 2 ? { 990008: 9, 990005: 9, 990009: 9 } : { 990007: 9 })(keer));
  await zonderMeeschuiven(page);
  await kop(page, '990007').click();
  await staatStil(page, '990007');
  // Niet te hoog op een computer: onderaan de pagina valt er niets meer te schuiven.
  await zetOp(page, '990007', isMobile ? 100 : 260);
  const voor = await staatStil(page, '990007');
  let plek = await rang(page, '990007');
  for (let i = 0; i < 2; i += 1) {
    await beurt();
    await expect.poll(() => rang(page, '990007')).not.toBe(plek);
    plek = await rang(page, '990007');
    expect(Math.abs((await staatStil(page, '990007')).top - voor.top), `beurt ${i + 1}`).toBeLessThan(1.5);
    await expect(kop(page, '990007')).toHaveAttribute('aria-expanded', 'true');
  }
});

test('telefoon: is de kaart in beeld, dan verschuift een verversing de pagina niet', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'op een computer staat de kaart vast naast de lijst');
  const { beurt } = await open(page, later({ 990004: 9 }));
  const vak = () => page.evaluate(() => document.querySelector('[data-scroll-root]')!.scrollTop);
  await kop(page, '990002').click();
  await staatStil(page, '990002');
  await kop(page, '990002').click();
  await expect(kaart(page)).toBeInViewport({ ratio: 0.9 });
  await staatStil(page, '990002');
  const [stond, plek] = [await vak(), await rang(page, '990002')];
  await beurt();
  await expect.poll(() => rang(page, '990002')).not.toBe(plek);
  await staatStil(page, '990002');
  expect(await vak()).toBe(stond);
});

test('met het toetsenbord: Enter op een rij klapt ze open, de focus blijft op de rij', async ({ page }) => {
  await open(page);
  const knop = kop(page, '990002');
  await expect(knop).toHaveAttribute('aria-expanded', 'false');
  await knop.focus();
  await page.keyboard.press('Enter');
  await expect(knop).toHaveAttribute('aria-expanded', 'true');
  await expect(knop).toBeFocused();
  await expect(rij(page, '990002').getByRole('term')).toHaveText(['Ritnummer', 'Lijn', 'Deze rit', 'Dienst rijdt', 'Voertuig', 'Plaats van']);
});

test('met het toetsenbord: Enter op een bus kiest ze', async ({ page }) => {
  await open(page);
  await bus(page, '990002').focus();
  await page.keyboard.press('Enter');
  await expect(rij(page, '990002')).toHaveAttribute('aria-current', 'true');
  await page.keyboard.press('Space');
  await expect(rij(page, '990002')).not.toHaveAttribute('aria-current', 'true');
});

test('na verschuiven blijft de kaart staan bij elke verversing, en "Toon alle bussen" past ze weer in beeld', async ({ page }) => {
  // Elk volgend antwoord rijdt 990004 verder naar het noorden, tot buiten de kaart.
  const { beurt } = await open(page, (keer) => {
    const s = liveBussen();
    return { ...s, bussen: s.bussen.map((b) => (b.bus === '990004' ? { ...b, lat: Number(b.lat) + (keer - 1) * 0.12 } : b)) };
  });
  await expect(bus(page, '990004')).toBeVisible();
  const vak = (await kaart(page).boundingBox())!;
  const inBeeld = async (nummer: string) => { const b = await midden(page, nummer); return b.x > vak.x && b.x < vak.x + vak.width && b.y > vak.y && b.y < vak.y + vak.height; };

  // Nog niets aangeraakt: rijdt een bus uit beeld, dan schuift de kaart mee.
  await beurt();
  await expect.poll(() => inBeeld('990004')).toBe(true);

  const [x, y] = [vak.x + vak.width * 0.45, vak.y + vak.height * 0.62];
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x - 40, y - 30, { steps: 6 });
  await page.mouse.move(x - 60, y - 40, { steps: 4 });
  await page.waitForTimeout(150);
  await page.mouse.up();
  await page.waitForTimeout(600);
  const voor = await midden(page, '990003');
  for (let i = 0; i < 3; i += 1) await beurt();
  await page.waitForTimeout(300);
  const na = await midden(page, '990003');
  expect(Math.hypot(na.x - voor.x, na.y - voor.y)).toBeLessThan(1);
  expect(await inBeeld('990004')).toBe(false);

  await page.getByRole('button', { name: 'Toon alle bussen' }).click();
  await expect.poll(() => inBeeld('990004')).toBe(true);
  await page.waitForTimeout(500);
  expect(await overElkaar(page)).toEqual([]);
});

test('ruim vijf minuten geen gegevens: komt de kaart terug, dan staat ze waar ze stond en verspringt de pagina niet', async ({ page }) => {
  let weg = false;
  // Het uur van de server loopt mee met de klok van de browser.
  const { beurt, fouten } = await open(page, (keer) => {
    const s = liveBussen(Date.now() + (keer - 1) * 20_000);
    return weg ? { ...s, staat: 'geen_antwoord', opgehaald: null as never, bussen: [] } : s;
  });
  await kop(page, '990008').click();
  await page.waitForTimeout(600);
  await page.getByRole('button', { name: 'Verder weg' }).click();
  await page.waitForTimeout(600);
  const plek = async () => { const vak = (await kaart(page).boundingBox())!; const b = await midden(page, '990003'); return { x: b.x - vak.x, y: b.y - vak.y }; };
  const voor = await plek();
  weg = true;
  for (let i = 0; i < 17; i += 1) await beurt();
  await expect(page.getByText('Geen gegevens van De Lijn')).toBeVisible();
  weg = false;
  await beurt();
  await expect(bus(page, '990003')).toBeVisible();
  await page.waitForTimeout(700);
  const na = await plek();
  expect(Math.hypot(na.x - voor.x, na.y - voor.y)).toBeLessThan(3);
  expect(fouten).toEqual([]);
});

test('omlaag slepen op de kaart start geen "trekken om te verversen"', async ({ page, isMobile, browserName }) => {
  test.skip(!isMobile || browserName !== 'chromium', 'aanrakingen nabootsen kan alleen in Chromium');
  await open(page);
  // Pas als de kaart er is houdt ze de vinger bij zich.
  await expect(bus(page, '990003')).toBeVisible();
  const verschuiving = await kaart(page).evaluate((el) => {
    const r = el.getBoundingClientRect();
    const stuur = (soort: string, dy: number) => {
      const t = new Touch({ identifier: 1, target: el, clientX: r.left + 150, clientY: r.top + 60 + dy });
      el.dispatchEvent(new TouchEvent(soort, { bubbles: true, cancelable: true, touches: [t], targetTouches: [t], changedTouches: [t] }));
    };
    stuur('touchstart', 0); stuur('touchmove', 40); stuur('touchmove', 120);
    return document.querySelector<HTMLElement>('[data-scroll-root]')!.style.transform;
  });
  expect(verschuiving).toBe('');
});

test('laadt de kaart niet, dan blijft de lijst volledig bruikbaar', async ({ page }) => {
  await page.route(/\/assets\/kaart-[^/]*\.js/, (route) => route.abort());
  let navigaties = 0;
  page.on('framenavigated', () => { navigaties += 1; });
  await open(page);
  await expect(page.getByRole('list', { name: 'Bussen' }).getByRole('listitem')).toHaveCount(10);
  const voor = navigaties;
  await page.clock.fastForward(2_000);
  await expect(page.getByText('De kaart kon niet laden. De lijst werkt gewoon verder.')).toBeVisible({ timeout: 10_000 });
  await kop(page, '990002').click();
  await expect(rij(page, '990002')).toHaveAttribute('aria-current', 'true');
  expect(navigaties).toBe(voor);
});

test('donker: contrast en namen kloppen, ook met een gekozen en een verouderde bus', async ({ page, isMobile }) => {
  await open(page, undefined, 'dark');
  await staatStil(page, '990001');
  await bus(page, '990001').click();
  await expect(rij(page, '990001')).toHaveAttribute('aria-current', 'true');
  await page.waitForTimeout(400);
  const kijk = async () => {
    const { violations } = await new AxeBuilder({ page }).withTags(AXE_TAGS).include('main').analyze();
    expect(violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
  };
  await kijk();
  if (isMobile) return;
  await page.getByRole('button', { name: 'Verberg lijst' }).click();
  await page.waitForTimeout(400);
  await kijk();
});

test('planner: in het menu, en van daar te openen', async ({ page, isMobile }) => {
  await seed(page, { user: PLANNER, view: 'verlof' });
  await page.goto('/verlof');
  await naarMenu(page, isMobile).then((menu) => menu.getByRole('button', { name: 'Live voertuigen', exact: true }).click());
  await expect(page).toHaveURL(/\/live-voertuigen$/);
  await expect(page.getByRole('list', { name: 'Bussen' })).toBeVisible({ timeout: 15_000 });
});

for (const [wie, user] of [['chauffeur', CHAUFFEUR], ['technieker', TECHNIEKER], ['chauffeur met Ook technieker', { ...CHAUFFEUR, ookTechnieker: true }]] as const) {
  test(`${wie}: niet in het menu, en het adres gaat terug naar het dashboard zonder iets te vragen`, async ({ page, isMobile }) => {
    const gevraagd: string[] = [];
    page.on('request', (r) => { if (/live-bussen|openstreetmap|openfreemap/.test(r.url())) gevraagd.push(r.url()); });
    await seed(page, { user, view: 'verlof' });
    await page.goto('/verlof');
    const menu = await naarMenu(page, isMobile);
    await expect(menu.getByRole('button', { name: 'Live voertuigen' })).toHaveCount(0);

    await page.goto('/live-voertuigen');
    await expect(page.getByText('Dit scherm is niet beschikbaar voor jouw rol.')).toBeVisible({ timeout: 15_000 });
    await expect(page).not.toHaveURL(/live-voertuigen/);
    expect(gevraagd).toEqual([]);
  });
}

test('mag het ineens niet meer terwijl het scherm openstaat: geen afmelding, geen reeks meldingen, geen foutrapport', async ({ page }) => {
  const { fouten } = await open(page);
  const vertrokken: string[] = [];
  let geweigerd = 0;
  page.on('request', (r) => { const u = new URL(r.url()); if (/client-errors|auth/.test(u.pathname)) vertrokken.push(u.pathname); });
  await page.route('**/api/live-bussen', (route) => {
    geweigerd += 1;
    return route.fulfill({ status: 403, contentType: 'application/json', body: JSON.stringify({ error: 'Onvoldoende rechten.' }) });
  });
  for (let i = 0; i < 17; i += 1) {
    const n = geweigerd;
    // Een beurt die nog bezig was telt niet, de volgende dan wel.
    await expect(async () => { await page.clock.fastForward(20_000); await expect.poll(() => geweigerd, { timeout: 1_000 }).toBeGreaterThan(n); }).toPass();
    await expect(page.getByText('Onvoldoende rechten')).toHaveCount(0);
  }
  await expect(page.getByText('Geen gegevens van De Lijn')).toBeVisible();
  await expect(page).toHaveURL(/live-voertuigen/);
  expect([vertrokken, fouten]).toEqual([[], []]);
});
