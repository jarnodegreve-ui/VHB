// VHB Portaal service worker — offline-shell + ritblaadje-cache.
// Strategie:
// - HTML/navigatie: network-first (zodat nieuwe deploys direct laden), met
//   cache-fallback bij offline
// - Assets (JS/CSS/fonts/images): cache-first (snel laden)
// - Ritblaadje-metadata (/api/ritblaadje): network-first met offline-fallback.
//   De signed URL verloopt na een uur: eerst de cache tonen leverde een
//   verlopen PDF-link op, die pas bij een tweede bezoek werd vernieuwd.
// - Ritblaadje-PDF (ondertekende storage-URL met /ritblaadjes/ in pad):
//   cache-first zonder revalidate (een nieuwe upload = nieuw pad), zodat de
//   PDF offline blijft werken en niet bij elke weergave opnieuw wordt
//   gedownload. Cache-key = URL zónder query: signed URLs wisselen per fetch
//   van token en zouden anders blob na blob opstapelen.
// - Rooster (/api/planning): stale-while-revalidate — chauffeur ziet z'n
//   diensten ook zonder signaal. Gecachet per volledige URL (incl.
//   ?driverId=&month=), dus per gebruiker/maand geïsoleerd.
// - Overige /api/*: network-only (geen stale-data risico).
// - Bijlagen van omleidingen en updates: niet via deze handler. De viewer in
//   de app bewaart ze zelf in 'vhb-bijlagen-v1'; de SW houdt die cache aan
//   bij een deploy en ruimt op bij een verse lijst (sw-bijlagen.js).
// v5: cache-hardening — v4-caches kunnen door de SPA-rewrite index.html
// onder asset-URLs bevatten (cache-first = blijvend kapot); bump ruimt op.
// v8: logo-SVG's gewijzigd (tagline 'SINDS 1922' verwijderd) — bump zodat
// cache-first de nieuwe logo's serveert i.p.v. de oude gecachte.
// v11: ritblad-PDF krijgt query-loze cache-key (signed URLs) — bump ruimt de
// oude per-URL-entries op.
// v12: nieuw app-icoon (VHB-inline op carbon) — app-icoon-PNG's/SVG gewijzigd
// onder dezelfde bestandsnamen, bump zodat cache-first het nieuwe icoon serveert.
// v13: favicon = app-icoon, én afgeronde hoeken op de tab-/app-iconen
// (vhb-icoon.svg/192/512, vhb-favicon.svg/-64.png, favicon.ico). apple-touch
// + maskable blijven vol (iOS/Android ronden die zelf). Bump = asset-wissel.
// v14: theme-color/manifest naar carbon (#0D0D0F) — manifest.json gewijzigd
// (cache-first), bump zodat de nieuwe PWA-chrome geserveerd wordt.
// v15: message-handler GET_VERSION toegevoegd (versie-indicator in Systeem-
// status); bump zodat clients de nieuwe SW oppikken.
// v16: /api/me stale-while-revalidate (koude offline start bleef hangen op
// 'Profiel laden…'), ritblad-PDF met cors-mode (geen opaque-fout meer cachen),
// notificationclick herlaadt een al-open portaal niet meer.
// v17: /api/me network-first-met-cache-fallback (SWR toonde op een gedeeld
// toestel het profiel van de vorige gebruiker); ritblad-PDF valt bij een
// cors-fout terug op no-cors zodat een koude weergave nooit breekt.
// v19: vhb-logo-wit.svg (oude lockup mét "Van Hoorebeke & Zoon") verwijderd —
// de pre-app-schermen gebruiken nu hetzelfde logo als login/sidebar. Bump
// zodat toestellen het oude bestand niet uit de cache blijven serveren.
// v20: overal de primary-lockup (vhb-logo-primair(-wit).svg, mét naamregel);
// de sidebar-varianten zonder naamregel zijn verwijderd.
// v21: primair-lockup herbalanceerd (monogram 14% kleiner, meer lucht boven
// de naamregel) — zelfde bestandsnamen, dus bump om de oude uit cache te duwen.
// v22: shape-rendering uit de primair-logo's (WebKit rendert 'auto' strakker)
// — zelfde bestandsnamen, dus bump om de oude uit cache te duwen.
// v23: hele dagoplevering 03/04-08 (ziekte-keten, dashboard, dekking) — een
// standalone PWA die uit de app-switcher hervat doet géén navigatie-fetch en
// herlaadt alleen op controllerchange, en die vuurt alleen als sw.js zélf
// wijzigt. Bump dus bij elke betekenisvolle release, ook zonder sw-wijziging.
// Sinds 06-08: de versie wordt bij élke build gestempeld — vite.config.ts
// vervangt __VHB_BUILD_ID__ door de commit-SHA (of buildtijd). Handmatig
// bumpen hoeft niet meer: elke deploy wijzigt sw.js zelf en triggert dus de
// SW-update; het terugkerende "14 releases zonder bump"-gat kan niet meer.
// (In `vite dev` blijft de placeholder staan — daar is geen SW-cache-zorg.)
const CACHE_NAME = 'vhb-portaal-__VHB_BUILD_ID__';
// Ritbladen + Mijn-dag-API: build-ONAFHANKELIJKE cache 'vhb-ritbladen'
// (next-level 2, 06-09). Overleeft deploys — de app-cache hierboven wordt bij
// elke activate vervangen, en dan was het ritblad offline weg tot de eerste
// online opening. Pure helpers (sleutel, snoei, welke API-paden) staan in
// sw-ritbladen.js zodat vitest ze kan testen. Uitgaan van het bestand: geen
// try/catch — zonder dit script is de SW kapot en dat moet zichtbaar zijn.
importScripts('/sw-ritbladen.js');
const RITBLADEN_CACHE = self.VHB_RITBLADEN.RITBLADEN_CACHE;
// Bijlagen van omleidingen en updates (29-09): eigen build-onafhankelijke
// cache 'vhb-bijlagen-v1', gevuld door de viewer in de app zelf
// (src/lib/bijlageCache.ts) en hier alleen bewaard bij activate en opgeruimd
// zodra een verse lijst van de server zegt dat een bijlage weg of vervangen
// is. De PDF's zelf komen van de storage-origin en lopen NIET door deze
// fetch-handler (alleen /ritblaadjes/ doet dat); de regels staan in
// sw-bijlagen.js. De lijsten waaruit de bijlagen komen, op exact pad:
importScripts('/sw-bijlagen.js');
const BIJLAGEN_LIJST = { '/api/diversions': 'omleiding', '/api/updates': 'update' };
// Lazy chunks die óók zonder eerste online-gebruik in de cache horen: de
// pdfjs-viewer + worker voor "Ritblad van vandaag". Ze staan niet in
// index.html (precacheShell ziet ze niet) en krijgen per build een nieuwe
// hash, dus na een deploy werkte het ritblad offline pas na één online
// opening (controle-ronde 05-09, bevinding 15). vite.config.ts stempelt de
// komma-gescheiden asset-paden uit de build-output; in `vite dev` blijft de
// placeholder staan → lege lijst. xlsx blijft bewust buiten de lijst: alleen
// beheer-import/-export, achter een bureau mét netwerk — geen offline-behoefte.
const PRECACHE_EXTRA_RAW = '__VHB_PRECACHE_EXTRA__';
const PRECACHE_EXTRA = PRECACHE_EXTRA_RAW.startsWith('__') ? [] : PRECACHE_EXTRA_RAW.split(',').filter(Boolean);
// Trage netwerken: na zoveel ms navigatie-fetch de gecachte shell tonen.
const NAV_TIMEOUT_MS = 3000;
// Afmelden of een andere gebruiker op hetzelfde toestel (02-10): de pagina
// stuurt 'wis-prive' (src/lib/afmelden.ts). Elk API-verzoek onthoudt de
// generatie van zijn start; is die bij het antwoord verhoogd, dan was het
// een verzoek van de vorige gebruiker en gaat het antwoord niet meer in de
// cache. Zonder dit kon een traag antwoord de pas gewiste cache opnieuw
// vullen, op een URL die de volgende gebruiker ook opvraagt (/api/me,
// /api/meldingen). In het geheugen van deze worker: stopt de browser hem,
// dan zijn de lopende verzoeken ook weg.
let priveGeneratie = 0;
const ME_API = '/api/me';
const PLANNING_API = '/api/planning';
const RITBLAADJE_PDF_MARKER = '/ritblaadjes/';

self.addEventListener('install', (event) => {
  // GEEN automatische skipWaiting meer: sinds de build-stempel is er bij
  // élke deploy een nieuwe SW, en skipWaiting + de controllerchange-reload
  // in index.html herlaadde de app dan hard — ook midden in een half
  // ingevuld verlof- of ruilformulier. De nieuwe SW wacht nu netjes tot de
  // gebruiker via de "Vernieuw"-knop toestemming geeft (message
  // SKIP_WAITING hieronder) of tot alle vensters dicht zijn.
  //
  // Wél de shell alvast in de nieuwe cache zetten: index.html plus de assets
  // die hij direct laadt (entry-chunk, css, modulepreloads). Zonder dat stond
  // de nieuwe cache leeg tot de eerste geslaagde navigatie, terwijl activate
  // de oude cache al wiste — "Vernieuw" zonder netwerk gaf zo een wit scherm
  // (controle-ronde 27-08, bevinding 6). Best-effort: mislukt de precache
  // (offline), dan houdt activate de oude cache aan.
  event.waitUntil(precacheShell().catch(() => {}));
});

async function precacheShell() {
  const cache = await caches.open(CACHE_NAME);
  const res = await fetch(new Request('/', { cache: 'reload' }));
  if (!res.ok) return;
  const html = await res.clone().text();
  await cache.put('/', res);
  // De chunks en css onder /assets/, plus de twee fonts onder /fonts/ die
  // index.html vooraf laadt. Die zijn ongehasht en stonden tot 05-11 niet in
  // de precache: na een stille activatie zonder bereik (de oude cache is dan
  // al weg) stond de app even in de terugvalletter.
  const assets = [...new Set(html.match(/\/(assets|fonts)\/[A-Za-z0-9._-]+/g) || [])];
  // Gehashte assets zijn onveranderlijk: staat dezelfde bestandsnaam al in een
  // oudere cache, dan kopiëren we die i.p.v. hem opnieuw te downloaden. Elke
  // deploy stempelt alleen index-*.js opnieuw; de vendor-chunks (react, ui,
  // supabase: ±180 kB gzip) en css houden meestal hun hash en werden toch bij
  // élke deploy op 4G opnieuw binnengehaald (ronde 3, 19-09). Zelfde patroon
  // als de pdf-chunks (±1,7 MB) uit PRECACHE_EXTRA; de ongehashte fonts gaan
  // gewoon opnieuw over de lijn. De navigatie-strategie (network-first)
  // verandert hier niet door.
  const extra = PRECACHE_EXTRA.filter((pad) => !assets.includes(pad));
  // Eerst het portaal zelf, dan pas de lijst (12-2026): valt het bereik
  // onderweg weg, dan ontbreekt er een scherm en niet het hele portaal.
  await Promise.all(assets.map((pad) => precacheAsset(cache, pad)));
  await Promise.all(extra.map((pad) => precacheAsset(cache, pad)));
}

async function precacheAsset(cache, pad) {
  try {
    if (self.VHB_RITBLADEN.isOnveranderlijkAsset(pad)) {
      const bestaand = await caches.match(pad, { ignoreVary: true });
      // Nooit een HTML-antwoord onder een asset-URL meenemen (SPA-rewrite).
      if (self.VHB_RITBLADEN.bruikbaarUitCache(bestaand)) return await cache.put(pad, bestaand);
    }
    const r = await fetch(new Request(pad, { cache: 'reload' }));
    const contentType = r.headers.get('content-type') || '';
    if (r.ok && !contentType.includes('text/html')) await cache.put(pad, r);
  } catch (_) { /* best-effort: de eerste online opening cachet hem alsnog */ }
}

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      // Oude caches pas wissen als de nieuwe een shell heeft. Anders (precache
      // mislukt, bv. offline) blijven ze staan: caches.match() zoekt over álle
      // caches, dus de oude shell blijft bruikbaar tot de volgende activate.
      const cache = await caches.open(CACHE_NAME);
      const heeftShell = Boolean(await cache.match('/'));
      if (heeftShell) {
        const keys = await caches.keys();
        // De ritbladen-cache is build-onafhankelijk en blijft staan, net als
        // de bijlagen-cache van de huidige versie. Een bijlagen-cache met een
        // ander versienummer staat niet op deze lijst en gaat dus weg.
        const bijlagenCache = self.VHB_BIJLAGEN.BIJLAGEN_CACHE;
        await Promise.all(keys.filter((k) => k !== CACHE_NAME && k !== RITBLADEN_CACHE && k !== bijlagenCache).map((k) => caches.delete(k)));
      }
      await self.clients.claim();
    })(),
  );
});

// Versie-indicator: de app vraagt via een MessageChannel naar de actieve
// cache-naam, zodat Systeem-status toont of de PWA nog op een oude SW draait.
self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'GET_VERSION' && event.ports && event.ports[0]) {
    event.ports[0].postMessage({ version: CACHE_NAME });
  }
  // De gebruiker koos "Vernieuw" in de update-toast: nú pas activeren.
  // De controllerchange-listener in index.html doet daarna de herlaad.
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
  // Mijn dag / dashboard melden de ritblad-bundel van vandaag/morgen aan:
  // alvast ophalen en bewaren (query-loze sleutel), daarna snoeien tot
  // MAX_RITBLADEN. Best-effort: offline = gewoon niets doen.
  if (event.data && event.data.type === 'cache-ritbladen') {
    const bewaar = cacheRitbladen(self.VHB_RITBLADEN.ritbladUrlsUitBericht(event.data)).catch(() => {});
    if (typeof event.waitUntil === 'function') event.waitUntil(bewaar);
  }
  // Afmelding of gebruikerswissel: eerst de generatie omhoog (synchroon, zodat
  // geen lopend antwoord er nog tussen glipt), dan de privé-caches weg. De
  // pagina wist ze zelf ook; de schil (CACHE_NAME) blijft, daarmee opent het
  // inlogscherm ook zonder bereik.
  if (event.data && event.data.type === 'wis-prive') {
    priveGeneratie += 1;
    const wis = Promise.all([caches.delete(RITBLADEN_CACHE), caches.delete(self.VHB_BIJLAGEN.BIJLAGEN_CACHE)]).catch(() => {});
    if (typeof event.waitUntil === 'function') event.waitUntil(wis);
  }
});

async function cacheRitbladen(items) {
  if (items.length === 0) return;
  const cache = await caches.open(RITBLADEN_CACHE);
  for (const { url, key } of items) {
    try {
      // Al aanwezig = niets doen (dezelfde bundel wisselt niet van inhoud
      // onder hetzelfde pad; een nieuwe upload krijgt een nieuw pad).
      if (await cache.match(key)) continue;
      const res = await fetch(url, { mode: 'cors' });
      if (res && res.ok) await cache.put(key, res);
    } catch (_) { /* geen bereik of cors-fout — de fetch-handler cachet hem bij de eerste weergave */ }
  }
  await snoeiRitbladen(cache);
}

// Hooguit MAX_RITBLADEN PDF's; de API-antwoorden in dezelfde cache tellen
// niet mee (sw-ritbladen.js). Cache.keys() geeft de invoegvolgorde, dus de
// oudste bundels gaan eerst.
async function snoeiRitbladen(cache) {
  const keys = await cache.keys();
  const weg = self.VHB_RITBLADEN.snoeiSleutels(keys.map((r) => r.url));
  await Promise.all(weg.map((k) => cache.delete(k)));
}

// Een VERSE lijst omleidingen of updates is binnen: gecachete bijlagen van
// die soort die er niet meer in staan (record weg, plaats weg) of vervangen
// zijn (andere versie) gaan uit de cache. Alleen aangeroepen vanuit de
// netwerk-tak hieronder, met een geslaagd antwoord van de server zelf; een
// antwoord uit de cache of een mislukte ophaling komt hier nooit, anders
// gooide een chauffeur zonder bereik zijn offline PDF's weg.
async function ruimBijlagenOp(soort, antwoord) {
  const B = self.VHB_BIJLAGEN;
  // Nog nooit een bijlage bewaard: niets te doen, en geen lege cache aanmaken.
  if (!(await caches.has(B.BIJLAGEN_CACHE))) return;
  const lijst = await antwoord.json();
  if (!Array.isArray(lijst)) return;
  const cache = await caches.open(B.BIJLAGEN_CACHE);
  const entries = [];
  for (const sleutel of await cache.keys()) {
    const bewaard = await cache.match(sleutel);
    if (bewaard) entries.push(B.leesEntry(sleutel.url, bewaard));
  }
  await Promise.all(B.teVerwijderen(soort, entries, lijst).map((k) => cache.delete(k)));
}

self.addEventListener('fetch', (event) => {
  const req = event.request;
  const url = new URL(req.url);

  if (req.method !== 'GET') return;

  // === Ritblaadje-PDF (cross-origin storage) — cache-first, zonder revalidate ===
  // Match op het pad-segment /ritblaadjes/ ongeacht de (Supabase-)origin.
  // Een bundel wisselt nooit van inhoud onder hetzelfde pad (een nieuwe
  // upload krijgt een nieuw pad, zie cacheRitbladen), dus een cache-treffer
  // is definitief: geen achtergrond-download meer bij elke weergave
  // (controle 16-09, nr. 6: dat kostte per opening de hele bundel aan data).
  if (url.pathname.includes(RITBLAADJE_PDF_MARKER)) {
    // Query strippen: het signed-URL-token wisselt per fetch, maar het is
    // hetzelfde PDF-bestand — één cache-entry per pad. In de build-
    // onafhankelijke ritbladen-cache (overleeft deploys), gesnoeid tot
    // MAX_RITBLADEN zodra er een nieuwe bundel bijkomt.
    const cacheKey = self.VHB_RITBLADEN.ritbladCacheKey(url.href);
    event.respondWith(
      caches.open(RITBLADEN_CACHE).then((cache) =>
        cache.match(cacheKey).then((cached) => {
          if (cached) return cached;
          // Met cors-mode i.p.v. de opaque originele request: zo is de status
          // leesbaar en cachen we alléén een echte 200. Een verlopen signed
          // URL (Supabase-400) is óók opaque en overschreef anders de goede PDF.
          return fetch(url.href, { mode: 'cors' })
            .then((res) => {
              if (res && res.ok) {
                const copy = res.clone();
                cache.put(cacheKey, copy).then(() => snoeiRitbladen(cache)).catch(() => {});
              }
              return res;
            })
            // Cors-fout (geen CORS-headers/redirect): de originele (opaque)
            // request zodat een koude weergave nooit breekt.
            .catch(() => fetch(req));
        }),
      ),
    );
    return;
  }

  // Vanaf hier alleen same-origin.
  if (url.origin !== self.location.origin) return;

  // === Profiel (/api/me) + rooster (/api/planning) — network-first ===
  // Online altijd vers, offline terugvallen op de laatst gecachte versie zodat
  // de koude start blijft werken.
  //
  // /api/me stond hier al (stale-while-revalidate toonde op een gedeeld
  // toestel het profiel van de vorige gebruiker). /api/planning is gevolgd om
  // dezelfde reden: met SWR kreeg je eerst de gecachte body en pas bij een
  // vólgende fetch de verse, dus het rooster liep structureel één generatie
  // achter — ook na een pull-to-refresh en zelfs na een harde reload. Sinds een
  // goedgekeurde ruil de planning echt doorvoert, is dat niet cosmetisch meer:
  // de chauffeur zag dan nog zijn oude dienst. Een dienst is te belangrijk om
  // uit een oude cache te serveren.
  //
  // Sinds 06-09 (Mijn dag offline) geldt hetzelfde voor /api/diversions en
  // /api/planning-notes, en staan deze antwoorden in de build-onafhankelijke
  // ritbladen-cache: na een deploy bleef de koude offline start anders
  // hangen tot de eerste online opening (de app-cache wordt dan vervangen).
  // Sinds 15-09 (punt 19) ook /api/users, /api/updates, /api/swaps,
  // /api/leave en /api/meldingen: de startlading haalde die óók op, buiten
  // de lijst, en dat gaf bij een koude offline start één rode toast met zes
  // bronnen en een lege ruil-badge. Sinds 09-10 (punt 12) ook
  // /api/month-planning en /api/availability: Maandplanning en ruilwizard
  // halen hun gegevens zelf op en openden zonder bereik leeg. De lijst staat
  // in sw-ritbladen.js (OFFLINE_API). De sleutel is de volledige URL (incl.
  // ?driverId=&month= / ?from=&to=), zonder gebruiker erin: uitloggen en een
  // gebruikerswissel wissen deze cache (src/lib/afmelden.ts), en een antwoord
  // dat pas daarna binnenkomt gaat er niet meer in (priveGeneratie). Een
  // antwoord uit de cache draagt `X-VHB-Bron: cache` (markeerUitCache),
  // zodat de app de versheid niet op "nu" zet.
  // Ritblad-metadata volgt dezelfde strategie: de PDF-link is tijdelijk,
  // dus iedere online opening krijgt een vers ondertekende URL. Offline
  // blijft de PDF beschikbaar onder zijn query-loze cache-sleutel.
  if (url.pathname === ME_API || url.pathname === PLANNING_API || self.VHB_RITBLADEN.isOfflineApi(url.pathname, url.search)) {
    const generatie = priveGeneratie;
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res && res.ok && generatie === priveGeneratie) {
            const copy = res.clone();
            // Nog eens bij het schrijven: het openen van de cache is zelf een stap.
            caches.open(RITBLADEN_CACHE).then((cache) => (generatie === priveGeneratie ? cache.put(req, copy) : undefined));
            // Bijlagen opruimen op deze verse lijst (zie ruimBijlagenOp).
            // Zonder querystring: een gefilterde lijst zou bijlagen "missen"
            // die er gewoon nog zijn. Best-effort, het antwoord wacht er niet op.
            // In een try: wat hier ook misgaat, het antwoord aan de app
            // blijft het verse antwoord van de server.
            const soort = url.search ? undefined : BIJLAGEN_LIJST[url.pathname];
            if (soort) {
              try {
                const opruimen = ruimBijlagenOp(soort, res.clone()).catch(() => {});
                if (typeof event.waitUntil === 'function') event.waitUntil(opruimen);
              } catch (_) { /* opruimen kan wachten tot de volgende verse lijst */ }
            }
          }
          return res;
        })
        .catch(() => caches.open(RITBLADEN_CACHE).then((cache) => cache.match(req)).then((c) => self.VHB_RITBLADEN.markeerUitCache(c) || Response.error())),
    );
    return;
  }

  // Overige API: nooit cachen
  if (url.pathname.startsWith('/api/')) return;

  // HTML navigatie: network-first met timeout — op een traag netwerk (bus
  // onderweg) na NAV_TIMEOUT_MS de gecachte shell tonen i.p.v. op een
  // hangende fetch te blijven wachten. Zonder cache wachten we gewoon door.
  if (req.mode === 'navigate' || (req.headers.get('accept') || '').includes('text/html')) {
    event.respondWith(
      (async () => {
        const network = fetch(req).then((res) => {
          // Alleen een gezonde shell cachen — een 500/503 tijdens een deploy
          // mag de werkende offline-shell niet overschrijven.
          if (res.ok) {
            const copy = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
          }
          return res;
        });
        const slowOrDown = await Promise.race([
          network.then(() => false).catch(() => true),
          new Promise((resolve) => setTimeout(() => resolve(true), NAV_TIMEOUT_MS)),
        ]);
        if (slowOrDown) {
          const cached = (await caches.match(req)) || (await caches.match('/'));
          if (cached) return cached;
        }
        return network.catch(async () => (await caches.match(req)) || caches.match('/'));
      })(),
    );
    return;
  }

  // Assets: cache-first. NOOIT html cachen onder een asset-URL: de Vercel
  // SPA-rewrite beantwoordt onbestaande paden met 200 + index.html, en
  // cache-first zou die vergissing voor eeuwig vastzetten (JS-URL die HTML
  // serveert = blijvend kapotte app tot een cache-bump).
  // `ignoreVary`: een asset is voor elke aanvrager hetzelfde bestand. Stuurt
  // de server `Vary: Origin` mee (de previewserver van de e2e doet dat,
  // Vercel vandaag niet), dan vond de import van een lui scherm (met een
  // Origin-header) zijn chunk uit de precache (zonder) niet terug, en opende
  // dat scherm zonder bereik niet (01-10).
  event.respondWith(
    caches.match(req, { ignoreVary: true }).then((cached) => {
      if (cached) return cached;
      return fetch(req).then((res) => {
        const contentType = res.headers.get('content-type') || '';
        if (
          res.ok &&
          (res.type === 'basic' || res.type === 'opaque') &&
          !contentType.includes('text/html')
        ) {
          const copy = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, copy));
        }
        return res;
      });
    }),
  );
});

// --- Push-notificaties ---
self.addEventListener('push', (event) => {
  let payload = { title: 'VHB Portaal', body: '', url: '/' };
  try {
    if (event.data) payload = { ...payload, ...event.data.json() };
  } catch {
    // geen geldige JSON — toon de generieke titel
  }
  event.waitUntil(
    self.registration.showNotification(payload.title, {
      body: payload.body,
      icon: '/vhb-icoon-192.png',
      badge: '/vhb-icoon-192.png',
      data: { url: payload.url || '/' },
    }),
  );
});

// De push-service kan een abonnement vervangen (verlopen, sleutelrotatie).
// Zonder handler bleef het oude endpoint in de database en kreeg het toestel
// stilletjes nooit meer een melding (controle 16-09, nr. 8). Opnieuw
// abonneren met de VAPID-sleutel van het oude abonnement; de SW heeft geen
// bearer-token, dus de app (App.tsx, PUSH_SUBSCRIPTION_CHANGED) registreert
// het nieuwe abonnement bij /api/push/subscribe. Staat er geen venster open,
// dan vangt de hersync bij de volgende start het op (ander endpoint dan de
// lokale stempel = meteen opnieuw sturen).
self.addEventListener('pushsubscriptionchange', (event) => {
  const oud = event.oldSubscription;
  const sleutel = event.newSubscription?.options?.applicationServerKey || oud?.options?.applicationServerKey || null;
  const opnieuw = event.newSubscription
    ? Promise.resolve(event.newSubscription)
    : sleutel
      ? self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: sleutel })
      : Promise.resolve(null);
  event.waitUntil(
    opnieuw
      .catch(() => null)
      .then((sub) => clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
        const bericht = { type: 'PUSH_SUBSCRIPTION_CHANGED', subscription: sub ? sub.toJSON() : null };
        for (const win of wins) {
          try { win.postMessage(bericht); } catch (_) { /* oude client */ }
        }
      })),
  );
});

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const url = event.notification.data?.url || '/';
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      // Bestaand tabblad focussen als het portaal al open staat.
      for (const win of wins) {
        if ('focus' in win) {
          // Alleen navigeren bij een écht ander pad — anders herlaadt een tik
          // op de melding het al-open portaal (open formulierinvoer weg).
          try {
            const target = new URL(url, self.location.origin);
            const current = new URL(win.url);
            if (target.pathname !== current.pathname || target.search !== current.search) {
              // Geen herlaad: de app luistert naar dit bericht en wisselt
              // zelf van view (App.tsx, deeplink) — een open formulier blijft
              // staan. Zonder postMessage (oude client) blijft navigate over.
              if (typeof win.postMessage === 'function') {
                win.postMessage({ type: 'NAVIGATE', url: target.pathname + target.search });
              } else {
                win.navigate?.(url);
              }
            }
          } catch (_) { /* URL-parse faalt → gewoon focussen */ }
          return win.focus();
        }
      }
      return clients.openWindow(url);
    }),
  );
});
