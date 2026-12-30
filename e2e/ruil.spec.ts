import { test, expect, type Page } from '@playwright/test';
import { uitgeklapt } from './helpers';

/**
 * E2E op de tweede schrijf-flow: dienstruil. De verlofflow heeft al een spec;
 * dit dekt de 3-staps ruilwizard (eigen dienst → collega → tegenprestatie,
 * met de availability-matching) en het accepteren door de collega (PATCH met
 * ifStatus-guard). Zelfde opzet als dashboard/verlof: sessie in localStorage,
 * alle /api/** gemockt.
 */

const SESSION_KEY = 'sb-localhost-auth-token';

const CHAUFFEUR = {
  id: '42',
  name: 'Test Chauffeur',
  role: 'chauffeur',
  employeeId: 'VHB-000042',
  email: 'test@vhb.be',
  isActive: true,
  verlofBudget: 20,
};

const COLLEGA = {
  id: '7',
  name: 'Collega E2E',
  role: 'chauffeur',
  employeeId: 'VHB-000007',
  email: 'collega@vhb.be',
  isActive: true,
  verlofBudget: 20,
};

const PLANNER = {
  id: '2',
  name: 'Planner E2E',
  role: 'planner',
  employeeId: 'VHB-000002',
  email: 'planner@vhb.be',
  isActive: true,
};

const dayOffset = (n: number) => {
  const d = new Date();
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const seedSession = async (page: Page, user: { email: string }) => {
  await page.addInitScript(
    ([key, u]) => {
      const inAnHour = Math.floor(Date.now() / 1000) + 3600;
      window.localStorage.setItem(
        key as string,
        JSON.stringify({
          access_token: 'e2e-access-token',
          refresh_token: 'e2e-refresh-token',
          token_type: 'bearer',
          expires_in: 3600,
          expires_at: inAnHour,
          user: { id: 'auth-e2e', email: (u as { email: string }).email, aud: 'authenticated' },
        }),
      );
      window.localStorage.setItem('vhb-current-view', 'ruil-verzoeken');
    },
    [SESSION_KEY, user] as const,
  );
};

test('chauffeur stelt een ruil voor via de 3-staps wizard', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  const eigenDienst = {
    id: 's1', date: dayOffset(3), startTime: '08:00', endTime: '16:00',
    line: '2101', busNumber: '', driverId: CHAUFFEUR.id,
  };
  // Collega is vrij op de dag van de eigen dienst (stap 2 toont "vrij") en
  // rijdt dienst 2202 op +10 (stap 3 biedt die als tegenprestatie aan).
  const availability = {
    days: [
      { date: dayOffset(3), working: [CHAUFFEUR.id], leave: [], free: [COLLEGA.id], lines: { [CHAUFFEUR.id]: '2101' } },
      { date: dayOffset(10), working: [COLLEGA.id], leave: [], free: [], lines: { [COLLEGA.id]: '2202' } },
    ],
  };

  // `null as …`: toegewezen in een route-callback, zie verlof.spec.ts.
  let postedSwaps = null as any[] | null;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/planning')) return json([eigenDienst]);
    if (path.endsWith('/api/availability')) return json(availability);
    if (path.endsWith('/api/swaps') && req.method() === 'POST') {
      postedSwaps = JSON.parse(req.postData() ?? 'null');
      return json({});
    }
    return json([]);
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Dienstruil aanvragen' }).click();
  await expect(page.getByText('Stap 1 van 3')).toBeVisible();

  // Stap 1: eigen dienst kiezen.
  await page.getByRole('button', { name: /Dienst 2101/ }).click();
  await expect(page.getByText('Stap 2 van 3')).toBeVisible();

  // Stap 2: de vrije collega kiezen.
  await page.getByRole('button', { name: /Collega E2E/ }).click();
  await expect(page.getByText('Stap 3 van 3')).toBeVisible();

  // Stap 3: zonder tegenprestatie kan hier niet — de collega staat niet op
  // vrij/bv/tk/ta (geen takeover-lijst in het availability-antwoord).
  await expect(page.getByRole('button', { name: /Zonder tegenprestatie/ })).toBeDisabled();

  // Stap 3: tegenprestatie kiezen en versturen.
  await page.getByRole('button', { name: /Dienst 2202/ }).click();
  await page.getByRole('button', { name: 'Ruilverzoek versturen' }).click();

  // De wizard sluit en de POST bevat exact de gekozen ruil.
  await expect(page.getByText('Stap 3 van 3')).toBeHidden();
  expect(postedSwaps, 'POST /api/swaps is nooit verstuurd').not.toBeNull();
  const nieuw = (postedSwaps ?? []).at(-1);
  expect(nieuw).toMatchObject({
    shiftId: 's1',
    requesterId: CHAUFFEUR.id,
    targetDriverId: COLLEGA.id,
    status: 'pending',
    returnDate: dayOffset(10),
    returnCode: '2202',
  });

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('stap 2: alfabetisch, wie niet beschikbaar is apart met de reden', async ({ page }) => {
  await seedSession(page, CHAUFFEUR);
  const collega = (id: string, name: string) => ({ ...COLLEGA, id, name, email: `${id}@vhb.be`, employeeId: `VHB-0000${id}` });
  const ZOE = collega('81', 'Zoë Verhaeghe');
  const ANNA = collega('82', 'Anna Baert');
  const BERT = collega('83', 'Bert Claeys');
  const CARL = collega('84', 'Carl Dhondt');
  const eigenDienst = { id: 's1', date: dayOffset(3), startTime: '08:00', endTime: '16:00', line: '2101', busNumber: '', driverId: CHAUFFEUR.id };
  const availability = {
    days: [{
      date: dayOffset(3), working: [CHAUFFEUR.id, BERT.id], leave: [CARL.id], free: [ZOE.id],
      lines: { [CHAUFFEUR.id]: '2101', [BERT.id]: '2303' }, takeover: { [ANNA.id]: 'bv' }, reden: { [CARL.id]: 'Verlof' },
    }],
  };
  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, ZOE, CARL, BERT, ANNA]);
    if (path.endsWith('/api/planning')) return json([eigenDienst]);
    if (path.endsWith('/api/availability')) return json(availability);
    return json([]);
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Dienstruil aanvragen' }).click();
  await page.getByRole('button', { name: /Dienst 2101/ }).click();
  await expect(page.getByText('Stap 2 van 3')).toBeVisible();

  const wizard = page.getByRole('dialog');
  const opties = wizard.getByRole('button', { name: /Verhaeghe|Baert|Claeys|Dhondt/ });
  // Eén alfabetische lijst van wie kiesbaar is (BV/TK/TA, vrij, of met een
  // dienst voor een 1-op-1), daaronder apart wie niet beschikbaar is, met de
  // reden van de server in plaats van "Bezet" (Jarno 07-10).
  await expect(opties).toHaveText([
    /^Anna Baert\s*BV$/,
    /^Bert Claeys\s*Dienst 2303$/,
    /^Zoë Verhaeghe\s*Vrij$/,
    /^Carl Dhondt\s*Verlof$/,
  ]);
  await expect(wizard.getByText(/^Niet beschikbaar op /)).toBeVisible();
  // Wie niet beschikbaar is blijft kiesbaar (1-op-1 op een andere dag).
  await opties.last().click();
  await expect(page.getByText('Stap 3 van 3')).toBeVisible();
});

test('een dienst met een lopende ruil is niet opnieuw aanvraagbaar', async ({ page }) => {
  // De server weigert een tweede verzoek op dezelfde dienst met een 409, en
  // sinds 18-09 geldt dat voor de héle dienst (ook het andere deel van een
  // gesplitste dienst). De wizard toont dat vooraf i.p.v. te laten doodlopen.
  await seedSession(page, CHAUFFEUR);
  const deel1 = { id: 's1', date: dayOffset(3), startTime: '05:00', endTime: '09:00', line: '2101', busNumber: '', driverId: CHAUFFEUR.id };
  const deel2 = { id: 's1b', date: dayOffset(3), startTime: '15:00', endTime: '19:00', line: '2101', busNumber: '', driverId: CHAUFFEUR.id };
  const vrijeDienst = { id: 's2', date: dayOffset(4), startTime: '08:00', endTime: '16:00', line: '2202', busNumber: '', driverId: CHAUFFEUR.id };
  const lopend = {
    id: 'sw-open', shiftId: deel1.id, requesterId: CHAUFFEUR.id, targetDriverId: COLLEGA.id,
    status: 'pending', reason: '', createdAt: new Date().toISOString(),
    shiftDate: deel1.date, shiftLine: deel1.line,
  };

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/planning')) return json([deel1, deel2, vrijeDienst]);
    if (path.endsWith('/api/swaps')) return json([lopend]);
    return json([]);
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Dienstruil aanvragen' }).click();
  await expect(page.getByText('Stap 1 van 3')).toBeVisible();

  // Eén kaart per dienst: 2101 staat in 2 delen en is geblokkeerd, 2202 niet.
  // Binnen de wizard zoeken; de lijst eronder heeft dezelfde dienstnummers.
  const wizard = page.getByRole('dialog');
  const geblokkeerd = wizard.getByRole('button', { name: /Dienst 2101/ });
  await expect(geblokkeerd).toBeDisabled();
  await expect(geblokkeerd).toContainText('Ruil loopt al');
  await expect(wizard.getByRole('button', { name: /Dienst 2202/ })).toBeEnabled();
});

test('chauffeur geeft een dienst door zonder tegenprestatie', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  const eigenDienst = {
    id: 's1', date: dayOffset(3), startTime: '08:00', endTime: '16:00',
    line: '2101', busNumber: '', driverId: CHAUFFEUR.id,
  };
  // De collega staat die dag op 'bv': niet "vrij" (verlof), maar wél iemand
  // die de dienst zonder tegenprestatie mag overnemen — de server zet hem
  // daarom in `takeover`.
  const availability = {
    days: [
      {
        date: dayOffset(3), working: [CHAUFFEUR.id], leave: [COLLEGA.id], free: [],
        lines: { [CHAUFFEUR.id]: '2101' }, takeover: { [COLLEGA.id]: 'bv' },
      },
    ],
  };

  // `null as …`: toegewezen in een route-callback, zie verlof.spec.ts.
  let postedSwaps = null as any[] | null;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/planning')) return json([eigenDienst]);
    if (path.endsWith('/api/availability')) return json(availability);
    if (path.endsWith('/api/swaps') && req.method() === 'POST') {
      postedSwaps = JSON.parse(req.postData() ?? 'null');
      return json({});
    }
    return json([]);
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Dienstruil aanvragen' }).click();
  await page.getByRole('button', { name: /Dienst 2101/ }).click();

  // Stap 2: de collega staat op 'bv' en blijft dus kiesbaar, mét die code.
  await page.getByRole('button', { name: /Collega E2E/ }).click();
  await expect(page.getByText('Stap 3 van 3')).toBeVisible();

  // Stap 3: zonder tegenprestatie — geen dienstenlijst meer, direct versturen.
  await page.getByRole('button', { name: /Zonder tegenprestatie/ }).click();
  await page.getByRole('button', { name: 'Vraag om over te nemen' }).click();

  await expect(page.getByText('Stap 3 van 3')).toBeHidden();
  const nieuw = (postedSwaps ?? []).at(-1);
  expect(nieuw).toMatchObject({
    shiftId: 's1',
    requesterId: CHAUFFEUR.id,
    targetDriverId: COLLEGA.id,
    status: 'pending',
    swapType: 'overname',
  });
  expect(nieuw?.returnDate).toBeUndefined();
  expect(nieuw?.returnCode).toBeUndefined();

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('collega accepteert een aan hem gerichte ruil (PATCH met ifStatus-guard)', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  const ruil = {
    id: 'w1',
    shiftId: 'r1',
    requesterId: COLLEGA.id,
    targetDriverId: CHAUFFEUR.id,
    status: 'pending',
    createdAt: new Date().toISOString(),
    returnDate: dayOffset(9),
    returnCode: 'vrij',
  };
  const collegaDienst = {
    id: 'r1', date: dayOffset(5), startTime: '06:00', endTime: '14:00',
    line: '2323', busNumber: '', driverId: COLLEGA.id,
  };

  let patched: { path: string; body: any } | null = null;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/planning')) return json([collegaDienst]);
    if (path.endsWith('/api/swaps') && req.method() === 'GET') return json([ruil]);
    if (path.includes('/api/swaps/') && req.method() === 'PATCH') {
      patched = { path, body: JSON.parse(req.postData() ?? 'null') };
      // De server geeft het bijgewerkte verloop mee (zie PATCH /api/swaps/:id).
      return json({ swap: { ...ruil, status: 'accepted', verloop: [
        { soort: 'aangevraagd', op: ruil.createdAt, door: 'aanvrager' },
        { soort: 'geaccepteerd', op: new Date().toISOString(), door: 'collega', van: 'pending' },
      ] } });
    }
    return json([]);
  });

  await page.goto('/');
  await expect(page.getByText('Jouw antwoord')).toBeVisible({ timeout: 15_000 });

  // Verloop per persoon: de collega (ik) is aan zet, de planner nog niet.
  const verloop = page.getByRole('region', { name: 'Verloop per persoon' });
  await expect(verloop.getByRole('listitem')).toHaveCount(3);
  await expect(verloop.getByRole('listitem').nth(0)).toContainText(COLLEGA.name);
  await expect(verloop.getByRole('listitem').nth(0)).toContainText('Aangevraagd');
  await expect(verloop.getByRole('listitem').nth(1)).toContainText('(jij)');
  await expect(verloop.getByRole('listitem').nth(1)).toContainText('Wacht op antwoord');
  await expect(verloop.getByRole('listitem').nth(1)).toContainText('Krijgt dienst 2323');
  await expect(verloop.getByRole('listitem').nth(2)).toContainText('Wacht op collega');

  // Accepteren → bevestigingsmodal → bevestigen (zelfde label, dus .last()).
  await page.getByRole('button', { name: 'Accepteren' }).click();
  await expect(page.getByText('De planner beoordeelt ze daarna nog')).toBeVisible();
  await page.getByRole('button', { name: 'Accepteren' }).last().click();

  await expect.poll(() => patched).not.toBeNull();
  expect(patched!.path).toMatch(/\/api\/swaps\/w1$/);
  expect(patched!.body).toMatchObject({ status: 'accepted', ifStatus: 'pending' });

  // Lokale update: de tussenstand "wacht op de planner" verschijnt.
  await expect(page.getByText('Je accepteerde deze ruil, de planner valideert nog (rij-/rusttijden).')).toBeVisible();
  // En het verloop volgt mee: ik accepteerde, nu is de planner aan zet.
  await expect(verloop.getByRole('listitem').nth(1)).toContainText('Geaccepteerd');
  await expect(verloop.getByRole('listitem').nth(2)).toContainText('Te beoordelen');

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('de collega opent het ruilscherm, de aanvrager ziet daarna "Bekeken" in het verloop', async ({ page }) => {
  // Eén gedeelde "server": COLLEGA vroeg de ruil aan, CHAUFFEUR is de
  // aangezochte collega. `wie` bepaalt wie er ingelogd is; de bekeken-regel die
  // de ene schrijft, komt bij de andere terug in GET /api/swaps › verloop.
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  // Vast aanmaakmoment ná BEKEKEN_BIJGEHOUDEN_SINDS (shared/ruilVerloop.ts):
  // alleen dan mag er "Nog niet bekeken" staan.
  const ruil = {
    id: 'w9',
    shiftId: 'r9',
    requesterId: COLLEGA.id,
    targetDriverId: CHAUFFEUR.id,
    status: 'pending',
    createdAt: '2026-10-05T06:00:00.000Z',
    shiftDate: dayOffset(5),
    shiftLine: '2323',
    returnDate: dayOffset(9),
    returnCode: 'vrij',
  };
  const BEKEKEN_OP = '2026-10-05T07:40:00.000Z'; // 09:40 in België
  let wie: typeof CHAUFFEUR = COLLEGA;
  const bekekenAanroepen: Array<{ methode: string; pad: string; door: string }> = [];
  const foutAanroepen: string[] = [];

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/api/me')) return json(wie);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/bekeken')) {
      bekekenAanroepen.push({ methode: req.method(), pad: path, door: wie.id });
      return json({ success: true, nieuw: bekekenAanroepen.length === 1 });
    }
    // Het bestaande bevestig-endpoint betekent iets anders en mag hier nooit vuren.
    if (path.endsWith('/gezien')) { foutAanroepen.push(path); return json({ success: true }); }
    if (path.endsWith('/api/swaps') && req.method() === 'GET') {
      return json([{
        ...ruil,
        verloop: [
          { soort: 'aangevraagd', op: ruil.createdAt, door: 'aanvrager' },
          ...(bekekenAanroepen.length > 0 ? [{ soort: 'bekeken', op: BEKEKEN_OP, door: 'collega' }] : []),
        ],
      }]);
    }
    return json([]);
  });

  const verloop = page.getByRole('region', { name: 'Verloop per persoon' });
  const opCollegaRegel = () => verloop.getByRole('listitem').nth(1);

  // 1. De aanvrager kijkt eerst: nog niemand heeft de aanvraag gezien.
  await page.goto('/');
  await page.getByRole('button', { name: /Dienst 2323/ }).click();
  await expect(opCollegaRegel()).toContainText(CHAUFFEUR.name);
  await expect(opCollegaRegel()).toContainText('Nog niet bekeken');
  // De aanvrager zelf registreert niets, ook niet na het verblijf in beeld.
  await page.waitForTimeout(1200);
  expect(bekekenAanroepen).toEqual([]);

  // 2. De collega opent het ruilscherm: de kaart staat in beeld → één melding.
  wie = CHAUFFEUR;
  await page.reload();
  await expect(page.getByText('Jouw antwoord')).toBeVisible({ timeout: 15_000 });
  await expect.poll(() => bekekenAanroepen.length, { timeout: 10_000 }).toBe(1);
  expect(bekekenAanroepen[0]).toEqual({ methode: 'POST', pad: '/api/swaps/w9/bekeken', door: CHAUFFEUR.id });
  // Zijn eigen regel zegt gewoon dat hij nog moet antwoorden.
  await expect(opCollegaRegel()).toContainText('(jij)');
  await expect(opCollegaRegel()).toContainText('Wacht op antwoord');
  await expect(verloop).not.toContainText('ekeken');

  // Opnieuw openen: de server kent de regel al, dus er vuurt niets meer.
  await page.reload();
  await expect(page.getByText('Jouw antwoord')).toBeVisible({ timeout: 15_000 });
  await page.waitForTimeout(1500);
  expect(bekekenAanroepen).toHaveLength(1);

  // 3. Terug bij de aanvrager: bekeken, met het tijdstip (korte dag, komma, uur, 24-uurs).
  wie = COLLEGA;
  await page.reload();
  await page.getByRole('button', { name: /Dienst 2323/ }).click();
  await expect(opCollegaRegel()).toContainText('Bekeken, nog geen antwoord');
  // (formatTijdstip zet het jaartal na de maand zodra het niet meer dit jaar is.)
  await expect(opCollegaRegel()).toContainText(/ma 5 okt( 2026)?, 09:40/);
  await expect(verloop).not.toContainText('Nog niet bekeken');
  // De planner wacht nog altijd op de collega: bekeken is geen antwoord.
  await expect(verloop.getByRole('listitem').nth(2)).toContainText('Wacht op collega');

  expect(foutAanroepen, 'het bevestig-endpoint /gezien hoort hier niet te vuren').toEqual([]);
  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('de wizard biedt geen dag aan waarop de collega twee diensten rijdt', async ({ page }) => {
  // Blok 3 (#21): rijdt de collega die dag twee verschillende diensten, dan
  // plakt /api/availability ze samen tot "2202/2303". Zo'n code matcht geen
  // enkele planning-rij, dus de terugruil zou bij de doorvoer stil niets
  // verplaatsen — de 1-op-1 ruil werd dan feitelijk een eenzijdige overname.
  // De server weigert hem nu; hier controleren we dat de wizard hem niet eens
  // aanbiedt, zodat de aanvrager geen doodlopend pad in gaat.
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  const eigenDienst = {
    id: 's1', date: dayOffset(3), startTime: '08:00', endTime: '16:00',
    line: '2101', busNumber: '', driverId: CHAUFFEUR.id,
  };
  const availability = {
    days: [
      { date: dayOffset(3), working: [CHAUFFEUR.id], leave: [], free: [COLLEGA.id], lines: { [CHAUFFEUR.id]: '2101' } },
      // Twee diensten op één dag → samengestelde code, mag niet aangeboden.
      { date: dayOffset(10), working: [COLLEGA.id], leave: [], free: [], lines: { [COLLEGA.id]: '2202/2303' } },
      // Eén dienst op een andere dag → moet er wél staan.
      { date: dayOffset(11), working: [COLLEGA.id], leave: [], free: [], lines: { [COLLEGA.id]: '2404' } },
    ],
  };

  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/planning')) return json([eigenDienst]);
    if (path.endsWith('/api/availability')) return json(availability);
    return json([]);
  });

  await page.goto('/');
  await page.getByRole('button', { name: 'Dienstruil aanvragen' }).click();
  await page.getByRole('button', { name: /Dienst 2101/ }).click();
  await page.getByRole('button', { name: /Collega E2E/ }).click();
  await expect(page.getByText('Stap 3 van 3')).toBeVisible();

  // De enkelvoudige dienst staat er; de samengestelde niet.
  await expect(page.getByRole('button', { name: /Dienst 2404/ })).toBeVisible();
  await expect(page.getByRole('button', { name: /2202\/2303/ })).toHaveCount(0);

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('planner keurt een geaccepteerde ruil goed (PATCH met ifStatus accepted)', async ({ page }) => {
  // Blok 3 (#15/#18): de goedkeuring gaat via PATCH met een ifStatus-guard, en
  // de server voert de planning pas door ná die guard. Hier controleren we de
  // kant die de planner echt aanraakt: de knop stuurt status+ifStatus mee.
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, PLANNER);

  const dienst = {
    id: 'p1', date: dayOffset(4), startTime: '06:00', endTime: '14:00',
    line: '2505', busNumber: '', driverId: CHAUFFEUR.id,
  };
  const ruil = {
    id: 'a1',
    shiftId: 'p1',
    requesterId: CHAUFFEUR.id,
    targetDriverId: COLLEGA.id,
    status: 'accepted',
    createdAt: new Date().toISOString(),
    shiftDate: dienst.date,
    shiftLine: '2505',
    returnDate: dayOffset(9),
    returnCode: 'vrij',
  };

  let patched: { path: string; body: any } | null = null;
  await page.route('**/api/**', async (route) => {
    const req = route.request();
    const path = new URL(req.url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });

    if (path.endsWith('/api/me')) return json(PLANNER);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([PLANNER, CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/planning')) return json([dienst]);
    if (path.endsWith('/api/swaps') && req.method() === 'GET') return json([ruil]);
    if (path.includes('/api/swaps/') && req.method() === 'PATCH') {
      patched = { path, body: JSON.parse(req.postData() ?? 'null') };
      return json({ swap: { ...ruil, status: 'approved' } });
    }
    return json([]);
  });

  await page.goto('/');
  // De ruil staat in "Beheer dienstruilen" — dienst-info komt van shiftDate/
  // shiftLine op de ruil zelf (blok 1 #13), niet uit de eigen planning.
  await expect(page.getByText('Beheer dienstruilen')).toBeVisible({ timeout: 15_000 });

  // Op de telefoon staat elke ruil dicht in de beheerlijst (28-09): eerst openklappen.
  const beheer = page.getByRole('list', { name: 'Beheer dienstruilen' });
  await beheer.getByRole('button', { name: /Dienst 2505/ }).click();
  const goedkeuren = beheer.getByRole('button', { name: 'Goedkeuren' });
  await uitgeklapt(goedkeuren);
  await goedkeuren.click();
  await expect.poll(() => patched).not.toBeNull();
  expect(patched!.path).toMatch(/\/api\/swaps\/a1$/);
  expect(patched!.body).toMatchObject({ status: 'approved', ifStatus: 'accepted' });

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('de collega ziet vóór het accepteren dat hij te weinig rust overhoudt', async ({ page }) => {
  // Rusttijd bij een dienstruil (22-09): de server rekent per ruil na hoeveel
  // rust er overblijft en stuurt de collega alleen de regel over hemzelf.
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  const dag = dayOffset(5);
  const ruil = {
    id: 'rust1', shiftId: 'r1', requesterId: COLLEGA.id, targetDriverId: CHAUFFEUR.id,
    status: 'pending', createdAt: new Date().toISOString(),
    shiftDate: dag, shiftLine: '2101', returnDate: dayOffset(9), returnCode: 'vrij',
    rust: [{ wie: 'collega', datum: dag, dienst: '2101', rustVoor: 340, rustNa: null, teKort: true }],
  };

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/swaps') && route.request().method() === 'GET') return json([ruil]);
    return json([]);
  });

  await page.goto('/');
  await expect(page.getByText('Jouw antwoord')).toBeVisible({ timeout: 15_000 });

  const rust = page.getByRole('region', { name: 'Rusttijd' });
  await expect(rust.getByRole('listitem')).toHaveCount(1);
  await expect(rust).toContainText('Te weinig rust: Jij, dienst 2101');
  await expect(rust).toContainText('5u40 na de dienst van de dag ervoor');
  await expect(rust).toContainText('(minimum 8u)');
  // Een waarschuwing, geen blokkade: accepteren blijft mogelijk.
  await expect(page.getByRole('button', { name: 'Accepteren' })).toBeEnabled();

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('de planner ziet de rust van beide chauffeurs bij een te beoordelen ruil', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, PLANNER);

  const dag = dayOffset(4);
  const terug = dayOffset(9);
  const ruil = {
    id: 'rust2', shiftId: 'p1', requesterId: CHAUFFEUR.id, targetDriverId: COLLEGA.id,
    status: 'accepted', createdAt: new Date().toISOString(),
    shiftDate: dag, shiftLine: '2101', returnDate: terug, returnCode: '2230',
    rust: [
      { wie: 'collega', datum: dag, dienst: '2101', rustVoor: 340, rustNa: null, teKort: true },
      { wie: 'aanvrager', datum: terug, dienst: '2230', rustVoor: null, rustNa: 660, teKort: false },
    ],
  };

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/api/me')) return json(PLANNER);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([PLANNER, CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/swaps') && route.request().method() === 'GET') return json([ruil]);
    return json([]);
  });

  await page.goto('/');
  await expect(page.getByText('Beheer dienstruilen')).toBeVisible({ timeout: 15_000 });

  // Dicht (28-09): de waarschuwing staat al op de rij, de details nog niet.
  const beheer = page.getByRole('list', { name: 'Beheer dienstruilen' });
  const rij = beheer.getByRole('button', { name: /Dienst 2101/ });
  await expect(rij).toContainText('Te weinig rust');
  await expect(beheer.getByRole('region', { name: 'Rusttijd' })).toHaveCount(0);
  await rij.click();

  const rust = beheer.getByRole('region', { name: 'Rusttijd' });
  await expect(rust.getByRole('listitem')).toHaveCount(2);
  await expect(rust.getByRole('listitem').nth(0)).toContainText(`Te weinig rust: ${COLLEGA.name}, dienst 2101`);
  await expect(rust.getByRole('listitem').nth(1)).toContainText(`${CHAUFFEUR.name}, dienst 2230`);
  await expect(rust.getByRole('listitem').nth(1)).toContainText('11u tot de dienst van de dag erna');
  await expect(rust.getByRole('listitem').nth(1)).not.toContainText('Te weinig rust');
  // De planner beslist: goedkeuren blijft beschikbaar.
  await expect(beheer.getByRole('button', { name: 'Goedkeuren' })).toBeEnabled();

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('beheerlijst op de telefoon: wat op een beslissing wacht bovenaan, elke ruil dicht tot je hem opent', async ({ page }) => {
  // Jarno 28-09: de lijst volgde de database (op id) en elke kaart stond
  // volledig open. Nu: collega akkoord, wacht op collega, goedgekeurd; per
  // groep de vroegste dienst eerst; dicht tot je erop tikt.
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, PLANNER);

  const basis = { requesterId: CHAUFFEUR.id, targetDriverId: COLLEGA.id, createdAt: new Date().toISOString(), returnDate: dayOffset(20), returnCode: 'vrij' };
  const ruilen = [
    { ...basis, id: 'g-laat', shiftId: 'x1', status: 'approved', shiftDate: dayOffset(8), shiftLine: '2303' },
    { ...basis, id: 'wacht', shiftId: 'x2', status: 'pending', shiftDate: dayOffset(6), shiftLine: '2202' },
    {
      ...basis, id: 'akkoord', shiftId: 'x3', status: 'accepted', shiftDate: dayOffset(10), shiftLine: '2505', reason: 'Trouwfeest van mijn zus',
      rust: [{ wie: 'collega', datum: dayOffset(10), dienst: '2505', rustVoor: 340, rustNa: null, teKort: true }],
    },
    { ...basis, id: 'g-vroeg', shiftId: 'x4', status: 'approved', shiftDate: dayOffset(3), shiftLine: '2101' },
  ];

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/api/me')) return json(PLANNER);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([PLANNER, CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/swaps') && route.request().method() === 'GET') return json(ruilen);
    return json([]);
  });

  await page.goto('/');
  const beheer = page.getByRole('list', { name: 'Beheer dienstruilen' });
  await expect(beheer).toBeVisible({ timeout: 15_000 });

  const rijen = beheer.locator(':scope > li');
  await expect(rijen).toHaveCount(4);
  await expect(rijen.nth(0)).toContainText('Dienst 2505');
  await expect(rijen.nth(1)).toContainText('Dienst 2202');
  await expect(rijen.nth(2)).toContainText('Dienst 2101');
  await expect(rijen.nth(3)).toContainText('Dienst 2303');

  // Dicht: wie, welke dienst en de stand, plus de rustwaarschuwing; geen verloop, geen knoppen.
  await expect(rijen.nth(0)).toContainText(`${CHAUFFEUR.name} → ${COLLEGA.name}`);
  await expect(rijen.nth(0)).toContainText('Te weinig rust');
  await expect(beheer.getByRole('region', { name: 'Verloop per persoon' })).toHaveCount(0);
  await expect(beheer.getByRole('button', { name: 'Goedkeuren' })).toHaveCount(0);

  // Open: verloop, toelichting en de knoppen, afwijzen links (C, 24-09).
  const eerste = rijen.nth(0).getByRole('button', { name: /Dienst 2505/ });
  await eerste.click();
  await expect(eerste).toHaveAttribute('aria-expanded', 'true');
  await expect(rijen.nth(0).getByRole('region', { name: 'Verloop per persoon' })).toBeVisible();
  await expect(rijen.nth(0)).toContainText('Trouwfeest van mijn zus');
  await expect(rijen.nth(0).getByRole('button', { name: /^(Afwijzen|Goedkeuren)$/ })).toHaveText(['Afwijzen', 'Goedkeuren']);
  await expect(rijen.nth(1).getByRole('button', { name: /Dienst 2202/ })).toHaveAttribute('aria-expanded', 'false');

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});

test('chauffeur: wat op zijn antwoord wacht bovenaan, lopende verzoeken boven afgeronde', async ({ page }) => {
  const pageErrors: string[] = [];
  page.on('pageerror', (err) => pageErrors.push(err.message));
  await seedSession(page, CHAUFFEUR);

  const nu = new Date().toISOString();
  const ruilen = [
    // Mijn verzoeken: een afgeronde en een lopende.
    { id: 'mv-klaar', shiftId: 'm1', requesterId: CHAUFFEUR.id, targetDriverId: COLLEGA.id, status: 'completed', createdAt: nu, decidedAt: nu, shiftDate: dayOffset(-10), shiftLine: '2101', returnDate: dayOffset(-9), returnCode: 'vrij' },
    { id: 'mv-lopend', shiftId: 'm2', requesterId: CHAUFFEUR.id, targetDriverId: COLLEGA.id, status: 'pending', createdAt: nu, shiftDate: dayOffset(12), shiftLine: '2202', returnDate: dayOffset(13), returnCode: 'vrij' },
    // Aan hem gericht: een die bij de planner ligt (vroegere dienst) en een die op zijn antwoord wacht.
    { id: 'os-planner', shiftId: 'o1', requesterId: COLLEGA.id, targetDriverId: CHAUFFEUR.id, status: 'accepted', createdAt: nu, shiftDate: dayOffset(2), shiftLine: '2303', returnDate: dayOffset(4), returnCode: 'vrij' },
    { id: 'os-antwoord', shiftId: 'o2', requesterId: COLLEGA.id, targetDriverId: CHAUFFEUR.id, status: 'pending', createdAt: nu, shiftDate: dayOffset(9), shiftLine: '2404', returnDate: dayOffset(11), returnCode: 'vrij' },
  ];

  await page.route('**/api/**', async (route) => {
    const path = new URL(route.request().url()).pathname;
    const json = (body: unknown) =>
      route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(body) });
    if (path.endsWith('/api/me')) return json(CHAUFFEUR);
    if (path.endsWith('/api/devices/register')) return json({ status: 'approved' });
    if (path.endsWith('/api/users')) return json([CHAUFFEUR, COLLEGA]);
    if (path.endsWith('/api/swaps') && route.request().method() === 'GET') return json(ruilen);
    return json([]);
  });

  await page.goto('/');
  await expect(page.getByText('Jouw antwoord')).toBeVisible({ timeout: 15_000 });
  // Op de telefoon staat eerst wat op zijn antwoord wacht, dan zijn eigen
  // verzoeken (ronde 6, punt 12; tot dan stond Mijn verzoeken eerst). Deze spec
  // draait alleen op de telefoon; de volgorde op desktop (ongewijzigd) en in
  // WebKit staat in e2e/deeplinks-ruil.spec.ts.
  await expect.poll(() => page.locator('[data-record]').evaluateAll((els) => els.map((e) => e.getAttribute('data-record'))))
    .toEqual(['os-antwoord', 'os-planner', 'mv-lopend', 'mv-klaar']);
  // De inhoud van de blokken is dezelfde gebleven.
  await expect(page.getByRole('list', { name: 'Mijn verzoeken' }).getByRole('listitem')).toHaveCount(2);

  expect(pageErrors, `page errors:\n${pageErrors.join('\n')}`).toEqual([]);
});
