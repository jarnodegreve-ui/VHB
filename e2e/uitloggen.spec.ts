import { test, expect, type Page, type Route } from '@playwright/test';
import { apiFixtures, CHAUFFEUR, SESSION_KEY, USERS, dayOffset, sessieInitScript } from '../scripts/audit-fixtures.mjs';
import { logIn } from './deeplinkHulp';

/**
 * Afmelden op een gedeeld toestel (beveiligingsscan 01-10): wie zich na een
 * ander aanmeldt, ziet niets van de vorige. Eén afronding voor de knop, de
 * gedwongen uitlog en de sessie die Supabase zelf beëindigt (App.tsx,
 * `rondAfmeldingAf`): state en toasts weg, de privé-caches weg, en de pagina
 * herladen zodra er een profiel geladen was.
 *
 * Twee gebruikers, elk met een eigen auth-id en token; de API-mock kiest de
 * gegevens op het token in de Authorization-kop, zoals de server. Aanmelden
 * gaat via het echte formulier (geen sessie vooraf in localStorage): een
 * init-script zou de sessie na de herlaad opnieuw zetten.
 *
 * Zonder service worker (die is hier geblokkeerd); de cache van de service
 * worker zelf, het profiel uit die cache en afmelden zonder bereik staan in
 * e2e/pwa.spec.ts.
 */

type Wie = 'a' | 'b';
const A = CHAUFFEUR;
const B = USERS[2] as typeof CHAUFFEUR;
const GEBRUIKER = { a: A, b: B };
const NOTITIE_A = 'Notitie alleen voor de eerste chauffeur';
const MELDINGEN_A = {
  ongelezen: 2,
  meldingen: [
    { id: 'a1', titel: 'Verlof goedgekeurd', tekst: 'Betaald verlof, beslist door Planning.', soort: 'verlof', doel: 'verlof', createdAt: new Date().toISOString() },
    { id: 'a2', titel: 'Rooster bijgewerkt', tekst: 'Je rooster is gewijzigd.', soort: 'planning', doel: 'rooster', createdAt: new Date().toISOString() },
  ],
};

const sessie = (wie: Wie) => ({
  access_token: `tok-${wie}`,
  refresh_token: `ververs-${wie}`,
  token_type: 'bearer',
  expires_in: 3600,
  expires_at: Math.floor(Date.now() / 1000) + 3600,
  user: { id: `auth-${wie}`, email: GEBRUIKER[wie].email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {} },
});

type Staat = {
  /** Wie de volgende aanmelding oplevert. */
  volgende: Wie;
  /** Houd de meldingen en de notities van A vast tot `laatLos`. */
  houdVast: boolean;
  wachtend: Array<() => void>;
  /** Aantal keren dat het document geladen is (1 = nooit herladen). */
  geladen: number;
};

// Een ververst token van B (tok-b-2) blijft van B.
const wieVan = (route: Route): Wie => ((route.request().headers().authorization ?? '').startsWith('Bearer tok-b') ? 'b' : 'a');

async function zetOp(page: Page, begin: Partial<Staat> = {}): Promise<Staat> {
  const staat: Staat = { volgende: 'a', houdVast: false, wachtend: [], geladen: 0, ...begin };
  page.on('load', () => { staat.geladen += 1; });

  await page.route('**/auth/v1/token**', (route) => route.fulfill({ json: sessie(staat.volgende) }));
  await page.route('**/auth/v1/logout**', (route) => route.fulfill({ status: 204, body: '' }));
  await page.route('**/auth/v1/user**', (route) => route.fulfill({ json: sessie(wieVan(route)).user }));

  const eigen = (wie: Wie) => (pad: string) => {
    if (pad.endsWith('/api/auth/session')) return GEBRUIKER[wie];
    if (pad.endsWith('/api/meldingen')) return wie === 'a' ? MELDINGEN_A : { meldingen: [], ongelezen: 0 };
    if (pad.endsWith('/api/planning-notes')) return wie === 'a' ? [{ date: dayOffset(0), note: NOTITIE_A }] : [];
    return undefined;
  };
  const fixtures = { a: apiFixtures(A, eigen('a')), b: apiFixtures(B, eigen('b')) };
  await page.route('**/api/**', async (route) => {
    const wie = wieVan(route);
    const pad = new URL(route.request().url()).pathname;
    if (wie === 'a' && staat.houdVast && route.request().method() === 'GET' && (pad === '/api/meldingen' || pad === '/api/planning-notes')) {
      await new Promise<void>((los) => staat.wachtend.push(los));
    }
    // Na een herlaad bestaat het verzoek niet meer: het antwoord kan dan nergens heen.
    await fixtures[wie](route).catch(() => undefined);
  });
  return staat;
}

const laatLos = (staat: Staat) => {
  staat.houdVast = false;
  for (const los of staat.wachtend.splice(0)) los();
};

const meldAf = async (page: Page) => {
  await page.getByRole('button', { name: 'Accountmenu' }).click();
  await page.getByRole('menuitem', { name: 'Uitloggen' }).click();
};

const loginKnop = (page: Page) => page.getByRole('button', { name: 'Inloggen' });
/** De bel in de topbar (het menu-item "Meldingen" in de zijbalk heet net zo). */
const bel = (page: Page, naam: string | RegExp) => page.locator('button[aria-haspopup="menu"]').and(page.getByRole('button', { name: naam, exact: true }));

/** De kop van het dashboard: "Goedemorgen, <voornaam>". */
const begroeting = (page: Page, wie: { name: string }) => page.getByRole('heading', { level: 1, name: new RegExp(`, ${wie.name.split(' ')[0]}$`) });

/** Een merkteken op het document: weg = de pagina is herladen. */
const merk = (page: Page) => page.evaluate(() => { (window as unknown as { __zelfdePagina?: boolean }).__zelfdePagina = true; });
const gemerkt = (page: Page) => page.evaluate(() => (window as unknown as { __zelfdePagina?: boolean }).__zelfdePagina === true);

test.describe('afmelden op een gedeeld toestel', () => {
  test('afmelden herlaadt de pagina; een laat antwoord van de eerste gebruiker komt niet bij de tweede', async ({ page }) => {
    // A meldt aan; zijn meldingen en notities zijn nog onderweg als hij afmeldt.
    const staat = await zetOp(page, { houdVast: true });
    await page.goto('/');
    await logIn(page);
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => staat.wachtend.length, { message: 'meldingen en notities van A zijn onderweg' }).toBeGreaterThanOrEqual(2);
    await merk(page);

    staat.volgende = 'b';
    await meldAf(page);
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    expect(await gemerkt(page), 'de pagina is herladen').toBe(false);

    // B meldt aan in de herladen pagina en ziet zijn eigen, lege stand.
    await logIn(page);
    await expect(bel(page, 'Meldingen')).toBeVisible({ timeout: 15_000 });
    await expect(begroeting(page, B)).toBeVisible();

    // Nu pas komen de antwoorden voor A binnen.
    laatLos(staat);
    await page.waitForTimeout(1000);
    await expect(bel(page, /Meldingen \(\d+ ongelezen\)/)).toHaveCount(0);
    await expect(bel(page, 'Meldingen')).toBeVisible();
    await expect(page.getByText(NOTITIE_A)).toHaveCount(0);
    await expect(begroeting(page, B)).toBeVisible();
    await expect(begroeting(page, A)).toHaveCount(0);
    // Eén herlaad, geen tweede: aanmelden als B herlaadt niets.
    expect(staat.geladen).toBe(2);
  });

  test('A ziet zijn eigen meldingen en notitie, B na hem niets daarvan', async ({ page }) => {
    const staat = await zetOp(page);
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(NOTITIE_A).first()).toBeVisible();

    staat.volgende = 'b';
    await meldAf(page);
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    await logIn(page);
    await expect(bel(page, 'Meldingen')).toBeVisible({ timeout: 15_000 });
    await expect(bel(page, /ongelezen/)).toHaveCount(0);
    await expect(page.getByText(NOTITIE_A)).toHaveCount(0);
  });

  // 05-10: tot dan meldde de knop elke sessie van het account af, dus wie zich
  // op een computer afmeldde, was ook op zijn telefoon afgemeld.
  test('de knop Uitloggen meldt alleen dit toestel af', async ({ page }) => {
    await zetOp(page);
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    const afmelding = page.waitForRequest('**/auth/v1/logout**');
    await meldAf(page);
    expect(new URL((await afmelding).url()).searchParams.get('scope')).toBe('local');
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
  });

  test('op een gedeeld toestel meldt de knop Uitloggen elke sessie van het account af', async ({ page }) => {
    await zetOp(page);
    await page.addInitScript(() => window.localStorage.setItem('vhb-gedeeld-toestel', '1'));
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    const afmelding = page.waitForRequest('**/auth/v1/logout**');
    await meldAf(page);
    expect(new URL((await afmelding).url()).searchParams.get('scope')).toBe('global');
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
  });

  test('de sessie eindigt elders: privé-caches weg, de schil blijft, en de pagina herlaadt naar het inlogscherm', async ({ page }) => {
    const staat = await zetOp(page);
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await merk(page);
    await page.evaluate(async () => {
      const zet = async (naam: string, sleutel: string) => (await caches.open(naam)).put(sleutel, new Response('{}', { headers: { 'content-type': 'application/json' } }));
      await zet('vhb-ritbladen', '/api/me');
      await zet('vhb-bijlagen-v1', 'https://opslag.test/plan.pdf');
      await zet('vhb-portaal-e2e', '/');
    });

    // Een ander tabblad meldde af: de sessie is uit de opslag en Supabase
    // kondigt SIGNED_OUT af op zijn kanaal. Geen 401, geen klik op de knop.
    await page.evaluate((sleutel) => {
      window.localStorage.removeItem(sleutel);
      new BroadcastChannel(sleutel).postMessage({ event: 'SIGNED_OUT', session: null });
    }, SESSION_KEY);

    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    expect(await gemerkt(page), 'de pagina is herladen').toBe(false);
    expect(await page.evaluate(() => caches.keys())).toEqual(['vhb-portaal-e2e']);
    // Niet zelf afgemeld: het inlogscherm zegt waarom je hier staat.
    await expect(page.getByText(/sessie is verlopen omdat je een tijdje weg was/i)).toBeVisible();
    // Het inlogscherm van de herladen pagina staat er soms al vóór haar load-event.
    await expect.poll(() => staat.geladen).toBe(2);
  });

  test('gedwongen uitlog midden in de app: de uitleg staat na de herlaad op het inlogscherm', async ({ page }) => {
    const staat = await zetOp(page);
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await merk(page);

    // De sessie is op: elke call geeft 401 en verversen lukt niet. Een tik
    // op een melding stuurt een POST, die loopt daar als eerste tegenaan.
    await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: 'Sessie verlopen' } }));
    await page.route('**/auth/v1/token**', (route) => route.fulfill({ status: 400, json: { error: 'invalid_grant', error_description: 'Invalid Refresh Token' } }));
    // Een verzoek dat het portaal zelf op de achtergrond stuurt, kan de tik
    // voor zijn: dan is de sessie al op en de bel al weg, en dat is precies
    // wat hieronder getoetst wordt. Wachten op een bel die niet terugkomt
    // liet de proef op een trage runner tot haar tijdslimiet hangen (op main
    // in 4 van 14 rondes; lokaal onder belasting 4 op 40).
    await bel(page, 'Meldingen (2 ongelezen)').click({ timeout: 3000 }).catch(() => undefined);
    // Het paneel haalt bij het openen zelf al op; staat het er nog, dan de tik.
    await page.getByRole('menu', { name: 'Meldingen' }).getByRole('menuitem', { name: /Verlof goedgekeurd/ }).click({ timeout: 3000 }).catch(() => undefined);

    await expect(page.getByText(/sessie is verlopen omdat je een tijdje weg was/i)).toBeVisible({ timeout: 15_000 });
    await expect(loginKnop(page)).toBeVisible();
    expect(await gemerkt(page), 'de pagina is herladen').toBe(false);
    // Het inlogscherm van de herladen pagina staat er soms al vóór haar load-event.
    await expect.poll(() => staat.geladen).toBe(2);
    // Geen stapel rode meldingen van de calls die mee strandden.
    await expect(page.getByText(/Kon .* niet laden/)).toHaveCount(0);
  });

  test('gedeeld toestel: na een half uur zonder activiteit staat de uitleg na de herlaad op het inlogscherm', async ({ page }) => {
    const staat = await zetOp(page);
    await page.addInitScript(() => window.localStorage.setItem('vhb-gedeeld-toestel', '1'));
    await page.clock.install();
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await merk(page);

    await page.clock.fastForward('31:00');
    await expect(page.getByText(/Automatisch afgemeld: dit is een gedeeld toestel/)).toBeVisible({ timeout: 15_000 });
    await expect(loginKnop(page)).toBeVisible();
    expect(await gemerkt(page), 'de pagina is herladen').toBe(false);
    // Het inlogscherm van de herladen pagina staat er soms al vóór haar load-event.
    await expect.poll(() => staat.geladen).toBe(2);
  });

  test('verlopen token en de aanmeldserver onbereikbaar: afmelden haalt de sessie toch uit de opslag', async ({ page }) => {
    const staat = await zetOp(page);
    await page.clock.install();
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await merk(page);

    // Het token is verlopen en verversen lukt niet (geen verbinding met de
    // aanmeldserver): signOut kan de sessie dan niet lezen en laat ze staan.
    await page.evaluate((key) => {
      const sessie = JSON.parse(window.localStorage.getItem(key)!);
      window.localStorage.setItem(key, JSON.stringify({ ...sessie, expires_at: Math.floor(Date.now() / 1000) - 60 }));
    }, SESSION_KEY);
    const geenAuth = (route: Route) => route.abort('connectionfailed');
    await page.route('**/auth/v1/**', geenAuth);

    await meldAf(page);
    // Supabase probeert het verversen een halve minuut opnieuw, met oplopende
    // pauzes: de klok vooruit tot het inlogscherm er staat.
    await expect(async () => {
      await page.clock.fastForward(35_000);
      await expect(loginKnop(page)).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 40_000 });
    expect(await gemerkt(page), 'de pagina is herladen').toBe(false);
    expect(await page.evaluate((key) => window.localStorage.getItem(key), SESSION_KEY), 'geen sessie meer in de opslag').toBeNull();

    // De aanmeldserver is terug: herladen brengt de vorige gebruiker niet terug.
    await page.unroute('**/auth/v1/**', geenAuth);
    await page.reload();
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    await page.clock.fastForward(5_000);
    await expect(loginKnop(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toHaveCount(0);
    void staat;
  });

  test('het portaal weet zich zonder bereik en er is geen service worker: het inlogscherm komt op zijn plaats, zonder herlaad, en niets van A voor wie daarna aanmeldt', async ({ page }) => {
    const staat = await zetOp(page);
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await merk(page);
    // Een toast met een actie die een bestand van A vasthoudt (de terugval
    // van een download in de geïnstalleerde app blijft twintig seconden staan).
    await page.evaluate(() => window.dispatchEvent(new CustomEvent('vhb-toast', {
      detail: { message: '"back-up van A.json" is klaar.', tone: 'info', action: { label: 'Bewaren', run: () => {} }, opties: { duurMs: 20_000 } },
    })));
    await expect(page.getByText('"back-up van A.json" is klaar.')).toBeVisible();

    // Het portaal hoort van de browser dat het bereik weg is (het offline-event
    // zet de online-store van de app om). Bewust niet met context.setOffline:
    // wat hier getest wordt is de beslissing van de afronding (geen bereik en
    // geen service worker = niet herladen), niet de netwerkemulatie van de
    // browser. Met een echt afgesloten netwerk mislukt bovendien het voorladen
    // van de account-overlays zodra het accountmenu opent, en dan herlaadt
    // lazyRetry de pagina 0,8 s later (bestaand gedrag, los van het afmelden):
    // op de Linux-runner viel die herlaad in WebKit midden in de aanmelding
    // van B.
    // De bereikproef van de app (HEAD /api/health) mislukt zolang dit duurt:
    // mocht iets de store opnieuw laten kijken, dan blijft het antwoord nee.
    const geenBereik = (route: Route) => route.abort('internetdisconnected');
    await page.route('**/api/health**', geenBereik);
    await page.evaluate(() => window.dispatchEvent(new Event('offline')));
    staat.volgende = 'b';
    await meldAf(page);
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    // Ook even later nog dezelfde pagina: er staat geen herlaad meer klaar.
    await page.waitForTimeout(1500);
    await expect(loginKnop(page)).toBeVisible();
    expect(await gemerkt(page), 'niet herladen').toBe(true);
    expect(staat.geladen).toBe(1);
    await expect(page.getByText(NOTITIE_A)).toHaveCount(0);
    // Wel gewist, ook zonder herlaad.
    expect(await page.evaluate(() => window.localStorage.getItem('vhb-last-auth-id'))).toBe('-');

    // Het bereik is terug en B meldt aan, in dezelfde pagina: de toast van A
    // is weg, en B krijgt zijn eigen, lege stand.
    await page.unroute('**/api/health**', geenBereik);
    await page.evaluate(() => window.dispatchEvent(new Event('online')));
    await logIn(page);
    await expect(begroeting(page, B)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText('"back-up van A.json" is klaar.')).toHaveCount(0);
    await expect(page.getByText(NOTITIE_A)).toHaveCount(0);
    await expect(bel(page, /ongelezen/)).toHaveCount(0);
    expect(await gemerkt(page), 'niet herladen').toBe(true);
    expect(staat.geladen).toBe(1);
  });
});

test.describe('geen herlaad waar het niet hoort', () => {
  test('koude start zonder sessie: het inlogscherm, één keer geladen', async ({ page }) => {
    const staat = await zetOp(page);
    await page.goto('/');
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    expect(staat.geladen).toBe(1);
    await expect(loginKnop(page)).toBeVisible();
  });

  test('start met een verlopen sessie: gedwongen uitlog zonder herlaad, ook als de sessie telkens terugkomt', async ({ page }) => {
    // Het init-script zet de sessie bij elke laadbeurt opnieuw: zou de
    // gedwongen uitlog hier herladen, dan liep dit eindeloos rond.
    let geladen = 0;
    page.on('load', () => { geladen += 1; });
    await page.addInitScript(sessieInitScript, { key: SESSION_KEY, user: A, view: '', thema: '' });
    await page.route('**/api/**', (route) => route.fulfill({ status: 401, json: { error: 'Sessie verlopen' } }));
    await page.route('**/auth/v1/**', (route) => route.fulfill({ status: 401, json: { error: 'invalid refresh token' } }));
    await page.goto('/');
    await expect(page.getByText(/sessie is verlopen omdat je een tijdje weg was/i)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1500);
    expect(geladen).toBe(1);
    await expect(loginKnop(page)).toBeVisible();
  });

  test('uitnodiging: afmelden en meteen aanmelden zonder herlaad ertussen', async ({ page }) => {
    const staat = await zetOp(page);
    await page.route('**/auth/v1/verify**', (route) => route.fulfill({ json: sessie('a') }));
    await page.route('**/api/uitnodiging/openen', (route) => route.fulfill({ json: { naam: A.name, email: A.email, tokenHash: 'hash-e2e' } }));
    await page.route('**/api/uitnodiging/afronden', (route) => route.fulfill({ json: { success: true } }));

    await page.goto('/#uitnodiging=42.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');
    await expect(page.getByRole('heading', { name: `Welkom, ${A.name}` })).toBeVisible({ timeout: 15_000 });
    await merk(page);
    await page.getByLabel('Kies een wachtwoord').fill('een-goed-wachtwoord');
    await page.getByRole('button', { name: /Wachtwoord opslaan/ }).click();

    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    expect(await gemerkt(page), 'niet herladen').toBe(true);
    expect(staat.geladen).toBe(1);
  });

  test('wachtwoordherstel: na het opslaan blijft de bevestiging staan en kan je meteen aanmelden', async ({ page }) => {
    const staat = await zetOp(page);
    // Supabase haalt bij een herstellink eerst de gebruiker op en kondigt
    // PASSWORD_RECOVERY daarna één keer af. Met een antwoord in nul
    // milliseconden (alleen in een mock) kan dat vóór de app luistert, en dan
    // opent de link de app in plaats van het herstelscherm; een echte
    // auth-server doet er altijd langer over.
    await page.route('**/auth/v1/user**', async (route) => {
      if (route.request().method() === 'GET') await new Promise((klaar) => setTimeout(klaar, 400));
      await route.fulfill({ json: sessie('a').user }).catch(() => undefined);
    });
    // De herstellink uit de mail: Supabase leest de sessie uit de hash.
    await page.goto('/#access_token=tok-a&refresh_token=ververs-a&expires_in=3600&token_type=bearer&type=recovery');
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toBeVisible({ timeout: 15_000 });
    await merk(page);
    // Het profiel van deze sessie is intussen geladen: zonder de uitzondering
    // voor het herstelscherm zou de afmelding hieronder de pagina herladen.
    await page.waitForTimeout(1000);

    await page.getByLabel('Nieuw wachtwoord').fill('een-goed-wachtwoord');
    await page.getByRole('button', { name: 'Wachtwoord opslaan' }).click();
    await expect(page.getByText('Wachtwoord bijgewerkt. Log opnieuw in met je nieuwe wachtwoord.')).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(500);
    expect(await gemerkt(page), 'niet herladen').toBe(true);
    expect(staat.geladen).toBe(1);

    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
  });
});

/**
 * Gedeeld toestel, het half uur loopt door als de pagina dicht is (04-12).
 * Tot dan stond de teller alleen in het geheugen: wie het tabblad sloot of de
 * app wegveegde, liet een sessie achter die bij de volgende start weer
 * openging, voor wie het toestel dan ook vasthad. Het moment van de laatste
 * activiteit staat nu ook in localStorage (src/lib/inactiviteit.ts) en de
 * start leest het één keer (useSessie). Het moment wordt hier met de hand
 * teruggezet en daarna herlaadt de pagina; de schrijfkant staat in
 * src/lib/inactiviteit.test.tsx.
 */
test.describe('gedeeld toestel: de start na een stilte', () => {
  const ACTIVITEIT_KEY = 'vhb-laatste-activiteit';
  const LAATSTE_AUTH_KEY = 'vhb-last-auth-id';
  const PRIVE_CACHE = 'vhb-ritbladen';
  const SCHIL_CACHE = 'vhb-portaal-proef';
  const UITLEG = /Automatisch afgemeld: dit is een gedeeld toestel/;

  const gedeeld = (page: Page) => page.addInitScript(() => window.localStorage.setItem('vhb-gedeeld-toestel', '1'));
  const lees = (page: Page, sleutel: string) => page.evaluate((k) => window.localStorage.getItem(k), sleutel);
  const zetActiviteit = (page: Page, minutenGeleden: number) => page.evaluate(
    ([sleutel, minuten]) => window.localStorage.setItem(sleutel as string, String(Date.now() - (minuten as number) * 60_000)),
    [ACTIVITEIT_KEY, minutenGeleden],
  );
  /** Wat de vorige gebruiker in Cache Storage achterliet, plus een schil die moet blijven. */
  const vulCaches = (page: Page) => page.evaluate(async ([prive, schil]) => {
    await (await caches.open(prive)).put('/api/me', new Response('{"name":"de vorige gebruiker"}'));
    await (await caches.open(schil)).put('/', new Response('<html></html>'));
  }, [PRIVE_CACHE, SCHIL_CACHE]);
  const heeftCache = (page: Page, naam: string) => page.evaluate((n) => caches.has(n), naam);
  /** Elk API-verzoek met het token van A dat ná de eerstvolgende navigatie vertrekt. */
  const metTokenVanA = (page: Page) => {
    const paden: string[] = [];
    let genavigeerd = false;
    page.on('request', (verzoek) => {
      if (verzoek.isNavigationRequest()) { genavigeerd = true; return; }
      if (genavigeerd && verzoek.url().includes('/api/') && verzoek.headers().authorization === 'Bearer tok-a') paden.push(new URL(verzoek.url()).pathname);
    });
    return paden;
  };
  const afmeldingen = (page: Page) => {
    const bereiken: Array<string | null> = [];
    page.on('request', (verzoek) => {
      if (verzoek.url().includes('/auth/v1/logout')) bereiken.push(new URL(verzoek.url()).searchParams.get('scope'));
    });
    return bereiken;
  };
  const meldAanAlsA = async (page: Page) => {
    await page.goto('/');
    await logIn(page);
    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
  };
  /**
   * Het token in de opslag is verlopen zodra het volgende document start, en
   * pas dan. Schrijf het niet in de open pagina: die ververst een verlopen
   * token zelf zodra ze het leest, via de aanmeldserver die op dat moment nog
   * antwoordt, en dan start de herlaad met een geldig token (gemeten in WebKit
   * onder belasting: 21 van de 120 keer stond er vlak voor de herlaad weer een
   * uur op).
   */
  const MERK_VERLOOPT = 'proef-token-verloopt';
  const verlooptBijDeVolgendeStart = async (page: Page) => {
    await page.addInitScript(([sleutel, merk]) => {
      if (window.localStorage.getItem(merk) !== '1') return;
      window.localStorage.removeItem(merk);
      const bewaard = JSON.parse(window.localStorage.getItem(sleutel) ?? 'null');
      if (bewaard) window.localStorage.setItem(sleutel, JSON.stringify({ ...bewaard, expires_at: Math.floor(Date.now() / 1000) - 60 }));
    }, [SESSION_KEY, MERK_VERLOOPT]);
    await page.evaluate((merk) => window.localStorage.setItem(merk, '1'), MERK_VERLOOPT);
  };

  test('meer dan een half uur stil: de start meldt af, laadt niets van het account, en wie daarna aanmeldt komt binnen', async ({ page }) => {
    const staat = await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    // De hook bewaarde het moment toen de app openging.
    expect(Number(await lees(page, ACTIVITEIT_KEY))).toBeGreaterThan(Date.now() - 60_000);

    await zetActiviteit(page, 31);
    await vulCaches(page);
    const paden = metTokenVanA(page);
    const bereiken = afmeldingen(page);
    await page.reload();

    await expect(page.getByText(UITLEG)).toBeVisible({ timeout: 15_000 });
    await expect(loginKnop(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toHaveCount(0);
    expect(bereiken, 'elke sessie van het account, zoals de afmelding na een half uur in een open pagina').toEqual(['global']);
    expect(paden, 'geen enkel verzoek met het token van de vorige gebruiker').toEqual([]);
    expect(await lees(page, SESSION_KEY), 'geen sessie meer in de opslag').toBeNull();
    expect(await lees(page, ACTIVITEIT_KEY), 'het moment hoorde bij die sessie').toBeNull();
    expect(await lees(page, LAATSTE_AUTH_KEY)).toBe('-');
    await expect.poll(() => heeftCache(page, PRIVE_CACHE)).toBe(false);
    expect(await heeftCache(page, SCHIL_CACHE), 'de schil blijft').toBe(true);
    // Geen profiel in deze pagina, dus geen tweede herlaad.
    expect(staat.geladen).toBe(2);

    // De volgende meldt zich aan op dezelfde pagina en wordt niet op het oude
    // moment buitengezet.
    staat.volgende = 'b';
    await logIn(page);
    await expect(begroeting(page, B)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(NOTITIE_A)).toHaveCount(0);
    await page.waitForTimeout(1000);
    await expect(begroeting(page, B)).toBeVisible();
    expect(bereiken).toEqual(['global']);
    expect(staat.geladen).toBe(2);
    expect(Number(await lees(page, ACTIVITEIT_KEY))).toBeGreaterThan(Date.now() - 60_000);
  });

  test('binnen het half uur opent de app gewoon, en het moment staat daarna weer op nu', async ({ page }) => {
    const staat = await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 20);
    const bereiken = afmeldingen(page);
    await page.reload();

    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(UITLEG)).toHaveCount(0);
    expect(bereiken).toEqual([]);
    expect(Number(await lees(page, ACTIVITEIT_KEY))).toBeGreaterThan(Date.now() - 60_000);
    expect(staat.geladen).toBe(2);
  });

  test('zonder de schakelaar telt een oud moment niet: een eigen toestel blijft aangemeld', async ({ page }) => {
    await zetOp(page);
    await meldAanAlsA(page);
    // Zonder de schakelaar schrijft de app het moment nooit zelf.
    expect(await lees(page, ACTIVITEIT_KEY)).toBeNull();
    await zetActiviteit(page, 8 * 60);
    const oud = await lees(page, ACTIVITEIT_KEY);
    const bereiken = afmeldingen(page);
    await page.reload();

    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    expect(bereiken).toEqual([]);
    expect(await lees(page, ACTIVITEIT_KEY)).toBe(oud);
  });

  test('gedeeld toestel zonder bewaard moment (de schakelaar stond al aan vóór deze regel): de start blijft zoals vroeger', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await page.evaluate((k) => window.localStorage.removeItem(k), ACTIVITEIT_KEY);
    const bereiken = afmeldingen(page);
    await page.reload();

    await expect(bel(page, 'Meldingen (2 ongelezen)')).toBeVisible({ timeout: 15_000 });
    expect(bereiken).toEqual([]);
  });

  test('een herstellink opent het herstelscherm, ook als er nog een oude sessie met een oud moment op het toestel stond', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    const bereiken = afmeldingen(page);
    // Zie de proef "wachtwoordherstel" hierboven: een echte auth-server doet
    // er langer over dan een mock.
    await page.route('**/auth/v1/user**', async (route) => {
      if (route.request().method() === 'GET') await new Promise((klaar) => setTimeout(klaar, 400));
      await route.fulfill({ json: sessie(wieVan(route)).user }).catch(() => undefined);
    });
    await page.goto('about:blank');
    await page.goto('/#access_token=tok-b&refresh_token=ververs-b&expires_in=3600&token_type=bearer&type=recovery');

    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toBeVisible();
    await expect(page.getByText(UITLEG)).toHaveCount(0);
    expect(bereiken, 'de verse, eenmalige herstelsessie is niet afgemeld').toEqual([]);
  });

  /**
   * Alleen de sessie uit de link start gewoon (10-12). Mislukt de aanmelding
   * met de link, dan houdt supabase-js de sessie die er al stond (zie
   * `_initialize` in @supabase/auth-js), en die valt onder de regel van het
   * half uur zoals bij elke start. src/lib/inactiviteit.ts vergelijkt daarom
   * het token van de sessie met dat van de link.
   */
  const aanmeldingMislukt = (page: Page, token: string) => page.route('**/auth/v1/user**', async (route) => {
    if (route.request().headers().authorization === `Bearer ${token}`) {
      await route.fulfill({ status: 401, json: { code: 401, error_code: 'bad_jwt', msg: 'invalid JWT' } }).catch(() => undefined);
      return;
    }
    await route.fulfill({ json: sessie(wieVan(route)).user }).catch(() => undefined);
  });
  const LINK_ONBEKEND = '/#access_token=tok-onbekend&refresh_token=ververs-onbekend&expires_in=3600&token_type=bearer&type=recovery';

  test('een herstellink waarvan de aanmelding mislukt: de sessie die er al stond gaat er na de stilte uit', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    await aanmeldingMislukt(page, 'tok-onbekend');
    const paden = metTokenVanA(page);
    const bereiken = afmeldingen(page);
    await page.goto('about:blank');
    await page.goto(LINK_ONBEKEND);

    await expect(page.getByText(UITLEG)).toBeVisible({ timeout: 15_000 });
    await expect(loginKnop(page)).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toHaveCount(0);
    expect(bereiken).toEqual(['global']);
    expect(paden, 'geen enkel verzoek met het token van de vorige gebruiker').toEqual([]);
    await expect.poll(() => lees(page, SESSION_KEY)).toBeNull();
  });

  test('dezelfde link terwijl de opgeslagen sessie verlopen is: ook de ververste sessie, met een nieuw token, gaat eruit', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    await verlooptBijDeVolgendeStart(page);
    // De verversing bij de start geeft een ander token dan dat in de opslag:
    // nog altijd de sessie van de vorige gebruiker.
    const verversingen: string[] = [];
    await page.route('**/auth/v1/token**', async (route) => {
      verversingen.push(new URL(route.request().url()).searchParams.get('grant_type') ?? '');
      await route.fulfill({ json: { ...sessie('a'), access_token: 'tok-a-vers' } });
    });
    await aanmeldingMislukt(page, 'tok-onbekend');
    const bereiken = afmeldingen(page);
    await page.goto('about:blank');
    await page.goto(LINK_ONBEKEND);

    await expect(page.getByText(UITLEG)).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toHaveCount(0);
    expect(verversingen, 'de start verving het verlopen token').toContain('refresh_token');
    expect(bereiken).toEqual(['global']);
    await expect.poll(() => lees(page, SESSION_KEY)).toBeNull();
  });

  test('een herstellink met het token van de sessie die al op het toestel stond: geen herstelscherm, de sessie gaat eruit', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    // Zie de proef "wachtwoordherstel" hierboven: een echte auth-server doet
    // er langer over dan een mock.
    await page.route('**/auth/v1/user**', async (route) => {
      if (route.request().method() === 'GET') await new Promise((klaar) => setTimeout(klaar, 400));
      await route.fulfill({ json: sessie(wieVan(route)).user }).catch(() => undefined);
    });
    const bereiken = afmeldingen(page);
    await page.goto('about:blank');
    await page.goto('/#access_token=tok-a&refresh_token=ververs-a&expires_in=3600&token_type=bearer&type=recovery');

    await expect(page.getByText(UITLEG)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toHaveCount(0);
    await expect(loginKnop(page)).toBeVisible();
    expect(bereiken).toEqual(['global']);
  });

  /**
   * Verscheen de kop van het herstelscherm ooit, ook maar even? Een waarnemer
   * in de pagina zelf, vanaf de eerste regel van elk document: ook een kop die
   * tussen twee lezingen van de proef komt en weer gaat, telt. De vlag staat
   * in sessionStorage, zodat een herlaad haar niet wist.
   */
  const HERSTEL_GEZIEN = 'proef-herstelscherm-gezien';
  const bewaakHerstelscherm = (page: Page) => page.addInitScript((vlag) => {
    new MutationObserver(() => {
      if (!Array.from(document.querySelectorAll('h1, h2, h3')).some((kop) => kop.textContent?.trim() === 'Nieuw wachtwoord')) return;
      try { window.sessionStorage.setItem(vlag, '1'); } catch { /* about:blank */ }
    }).observe(document, { childList: true, subtree: true, characterData: true });
  }, HERSTEL_GEZIEN);
  const herstelschermGezien = (page: Page) => page.evaluate((vlag) => window.sessionStorage.getItem(vlag) === '1', HERSTEL_GEZIEN);

  test('dezelfde link terwijl de afmelding bij de start traag antwoordt: ook in die tijd geen herstelscherm', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    // Zie de proef "wachtwoordherstel" hierboven: een echte auth-server doet
    // er langer over dan een mock.
    await page.route('**/auth/v1/user**', async (route) => {
      if (route.request().method() === 'GET') await new Promise((klaar) => setTimeout(klaar, 400));
      await route.fulfill({ json: sessie(wieVan(route)).user }).catch(() => undefined);
    });
    // De afmelding duurt een seconde: zo lang staat de sessie nog in de
    // opslag, en in die tijd kondigt supabase-js het herstel af.
    await page.route('**/auth/v1/logout**', async (route) => {
      await new Promise((klaar) => setTimeout(klaar, 1000));
      await route.fulfill({ status: 204, body: '' }).catch(() => undefined);
    });
    await bewaakHerstelscherm(page);
    const paden = metTokenVanA(page);
    const bereiken = afmeldingen(page);
    await page.goto('about:blank');
    const afmelding = page.waitForRequest('**/auth/v1/logout**');
    await page.goto('/#access_token=tok-a&refresh_token=ververs-a&expires_in=3600&token_type=bearer&type=recovery');
    await afmelding;
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' }), 'terwijl de afmelding loopt').toHaveCount(0);

    await expect(page.getByText(UITLEG)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    await expect(page.getByRole('heading', { name: 'Nieuw wachtwoord' })).toHaveCount(0);
    await expect(loginKnop(page)).toBeVisible();
    expect(await herstelschermGezien(page), 'het herstelscherm verscheen geen enkele keer').toBe(false);
    expect(paden, 'geen enkel verzoek met het token van de vorige gebruiker').toEqual([]);
    expect(bereiken).toEqual(['global']);
    await expect.poll(() => lees(page, SESSION_KEY)).toBeNull();
  });

  test('een sessie uit een aanmeldlink blijft aangemeld als ze later ververst wordt', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    // Een link die geen herstel is: supabase-js meldt SIGNED_IN, en de app
    // start gewoon voor B.
    await page.route('**/auth/v1/token**', (route) => route.fulfill({ json: { ...sessie('b'), access_token: 'tok-b-2' } }));
    const bereiken = afmeldingen(page);
    await page.goto('about:blank');
    await page.goto('/#access_token=tok-b&refresh_token=ververs-b&expires_in=3600&token_type=bearer&type=magiclink');
    await expect(bel(page, 'Meldingen')).toBeVisible({ timeout: 15_000 });
    expect(bereiken).toEqual([]);

    // Het token loopt bijna af; supabase-js ververst het zodra de pagina weer
    // in beeld komt, en dan draagt de sessie een ander token dan de link.
    const ververst = page.waitForRequest('**/auth/v1/token**');
    await page.evaluate((sleutel) => {
      const bewaard = JSON.parse(window.localStorage.getItem(sleutel) ?? 'null');
      window.localStorage.setItem(sleutel, JSON.stringify({ ...bewaard, expires_at: Math.floor(Date.now() / 1000) + 60 }));
      window.dispatchEvent(new Event('visibilitychange'));
    }, SESSION_KEY);
    await ververst;
    await expect.poll(() => page.evaluate((sleutel) => JSON.parse(window.localStorage.getItem(sleutel) ?? 'null')?.access_token, SESSION_KEY)).toBe('tok-b-2');
    await page.waitForTimeout(1000);
    await expect(bel(page, 'Meldingen')).toBeVisible();
    await expect(page.getByText(UITLEG)).toHaveCount(0);
    expect(bereiken, 'de ververste sessie uit de link is niet afgemeld').toEqual([]);
  });

  test('een uitnodiging op een toestel met een oude sessie: de vorige gaat eruit en de landing opent', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await meldAanAlsA(page);
    await zetActiviteit(page, 45);
    const bereiken = afmeldingen(page);
    await page.route('**/api/uitnodiging/openen', (route) => route.fulfill({ json: { naam: B.name, email: B.email, tokenHash: 'hash-e2e' } }));
    await page.goto('about:blank');
    await page.goto('/#uitnodiging=42.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA');

    await expect(page.getByRole('heading', { name: `Welkom, ${B.name}` })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByText(/Uitnodiging niet geopend/)).toHaveCount(0);
    expect(bereiken).toEqual(['global']);
    await expect.poll(() => lees(page, SESSION_KEY)).toBeNull();
    // De uitleg van de afmelding wacht niet op een later inlogscherm.
    expect(await page.evaluate(() => window.sessionStorage.getItem('vhb-login-melding'))).toBeNull();
  });

  test('start zonder sessie: de privé-cache van de vorige gebruiker gaat weg, de schil blijft', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await page.goto('/');
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    // De sessie verliep terwijl de app dicht was: er staat geen sessie meer,
    // wel nog wat de vorige gebruiker achterliet.
    await vulCaches(page);
    await zetActiviteit(page, 3 * 60);
    await page.evaluate((k) => window.localStorage.setItem(k, 'auth-a'), LAATSTE_AUTH_KEY);
    await page.reload();

    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    await expect.poll(() => heeftCache(page, PRIVE_CACHE)).toBe(false);
    expect(await heeftCache(page, SCHIL_CACHE)).toBe(true);
    expect(await lees(page, ACTIVITEIT_KEY)).toBeNull();
    expect(await lees(page, LAATSTE_AUTH_KEY)).toBe('-');
    // Niemand is hier afgemeld: geen uitleg.
    await expect(page.getByText(UITLEG)).toHaveCount(0);
  });

  test('start zonder sessie op een eigen toestel: er wordt niets gewist', async ({ page }) => {
    await zetOp(page);
    await page.goto('/');
    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    await vulCaches(page);
    await page.evaluate((k) => window.localStorage.setItem(k, 'auth-a'), LAATSTE_AUTH_KEY);
    await page.reload();

    await expect(loginKnop(page)).toBeVisible({ timeout: 15_000 });
    await page.waitForTimeout(1000);
    expect(await heeftCache(page, PRIVE_CACHE)).toBe(true);
    expect(await lees(page, LAATSTE_AUTH_KEY)).toBe('auth-a');
  });

  test('het bereik komt terug terwijl het inlogscherm openstaat en het half uur is intussen om: de sessie van de vorige gaat eruit', async ({ page }) => {
    await zetOp(page);
    await gedeeld(page);
    await page.clock.install();
    await meldAanAlsA(page);
    await verlooptBijDeVolgendeStart(page);
    await zetActiviteit(page, 10);
    await vulCaches(page);
    const geenAuth = (route: Route) => route.abort('connectionfailed');
    await page.route('**/auth/v1/**', geenAuth);
    await page.reload();
    // Binnen het half uur en geen bereik: het inlogscherm, alles blijft staan.
    await expect(async () => {
      await page.clock.fastForward(35_000);
      await expect(loginKnop(page)).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 25_000 });
    expect(await lees(page, SESSION_KEY), 'de sessie staat er nog').not.toBeNull();

    const paden: string[] = [];
    page.on('request', (verzoek) => {
      if (verzoek.url().includes('/api/') && verzoek.headers().authorization === 'Bearer tok-a') paden.push(new URL(verzoek.url()).pathname);
    });
    const bereiken = afmeldingen(page);
    // Het bereik is terug en de klok staat voorbij het half uur: supabase-js
    // ververst de sessie die er nog stond en reikt ze aan.
    await page.unroute('**/auth/v1/**', geenAuth);
    await expect(async () => {
      await page.clock.fastForward(25 * 60_000);
      await expect(page.getByText(UITLEG)).toBeVisible({ timeout: 1500 });
    }).toPass({ timeout: 25_000 });

    await expect(loginKnop(page)).toBeVisible();
    await expect(page.getByRole('button', { name: 'Accountmenu' })).toHaveCount(0);
    expect(bereiken).toEqual(['global']);
    expect(paden, 'geen enkel verzoek met het token van de vorige gebruiker').toEqual([]);
    await expect.poll(() => lees(page, SESSION_KEY), { message: 'geen sessie meer in de opslag' }).toBeNull();
    await expect.poll(() => heeftCache(page, PRIVE_CACHE)).toBe(false);
    expect(await heeftCache(page, SCHIL_CACHE), 'de schil blijft').toBe(true);
    expect(await lees(page, ACTIVITEIT_KEY)).toBeNull();
    expect(await lees(page, LAATSTE_AUTH_KEY)).toBe('-');
  });

  for (const geval of [
    { naam: 'na het half uur gaat de sessie toch uit de opslag', minuten: 31, weg: true },
    { naam: 'binnen het half uur blijft alles staan voor als het bereik terug is', minuten: 10, weg: false },
  ]) {
    test(`verlopen token en de aanmeldserver onbereikbaar bij de start: ${geval.naam}`, async ({ page }) => {
      await zetOp(page);
      await gedeeld(page);
      await page.clock.install();
      await meldAanAlsA(page);
      await verlooptBijDeVolgendeStart(page);
      await zetActiviteit(page, geval.minuten);
      await vulCaches(page);
      let verversingen = 0;
      await page.route('**/auth/v1/**', (route) => {
        if (route.request().url().includes('grant_type=refresh_token')) verversingen += 1;
        return route.abort('connectionfailed');
      });
      await page.reload();

      // Supabase probeert het verversen een halve minuut opnieuw: de klok
      // vooruit tot het inlogscherm er staat (en, na het half uur, de uitleg).
      await expect(async () => {
        await page.clock.fastForward(35_000);
        await expect(geval.weg ? page.getByText(UITLEG) : loginKnop(page)).toBeVisible({ timeout: 1500 });
      }).toPass({ timeout: 25_000 });
      await expect(loginKnop(page)).toBeVisible();
      // De proef gaat over een token dat bij de start verlopen was: de client
      // probeerde het te verversen en kreeg geen antwoord.
      expect(verversingen, 'de start probeerde het verlopen token te verversen').toBeGreaterThan(0);

      if (geval.weg) {
        await expect.poll(() => lees(page, SESSION_KEY), { message: 'geen sessie meer in de opslag' }).toBeNull();
        await expect.poll(() => heeftCache(page, PRIVE_CACHE)).toBe(false);
        expect(await lees(page, ACTIVITEIT_KEY)).toBeNull();
      } else {
        await page.clock.fastForward(35_000);
        await expect(page.getByText(UITLEG)).toHaveCount(0);
        expect(await lees(page, SESSION_KEY), 'de sessie staat er nog').not.toBeNull();
        expect(await heeftCache(page, PRIVE_CACHE)).toBe(true);
        expect(await lees(page, ACTIVITEIT_KEY), 'het moment blijft: komt het bereik later terug, dan telt het half uur nog').not.toBeNull();
      }
      expect(await heeftCache(page, SCHIL_CACHE)).toBe(true);
    });
  }
});
