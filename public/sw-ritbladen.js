// Ritbladen-cache van de service worker — pure helpers, los van sw.js zodat
// ze in vitest te testen zijn (src/lib/swRitbladen.test.ts laadt dit bestand
// met een nep-`self`). Geladen in sw.js via importScripts('/sw-ritbladen.js').
//
// De cache 'vhb-ritbladen' is BUILD-ONAFHANKELIJK: hij overleeft deploys
// (activate wist alleen de build-gestempelde app-cache) en bevat:
//  - de ritblad-PDF('s) die de app na Mijn dag/dashboard aanmeldt
//    (postMessage {type:'cache-ritbladen', urls}) — hooguit MAX_RITBLADEN,
//    cache-first zónder revalidate: hetzelfde pad is altijd dezelfde bundel;
//  - de API-antwoorden die de koude offline start nodig heeft (profiel,
//    eigen planning, omleidingen, dienstnotities, ritblad-metadata, en
//    sinds punt 19 (15-09) ook gebruikerslijst, updates, dienstruilen,
//    verlof en meldingen) — network-first met cache-fallback, zodat Mijn dag
//    zonder bereik opent met de laatst bekende gegevens én de startlading
//    (loadAppData) geen rode toast met zes bronnen geeft. Die tellen niet
//    mee in de snoei. Een antwoord uit de cache krijgt de header
//    `X-VHB-Bron: cache` (markeerUitCache), zodat de app weet dat "geladen"
//    niet "vers" is.
(function (root) {
  var RITBLADEN_CACHE = 'vhb-ritbladen';
  var MAX_RITBLADEN = 6;
  var RITBLAADJE_PDF_MARKER = '/ritblaadjes/';
  var CACHE_BRON_HEADER = 'X-VHB-Bron';
  // Zelfde paden als de fetch-handler in sw.js; alleen GET, exact pad (geen
  // subpaden zoals /api/planning/assign-service). Gesleuteld op de volledige
  // URL mét querystring (?month=, ?from=&to=), zonder gebruiker erin: een
  // chauffeur krijgt dus alleen terug wat hij zelf al eens opvroeg, en
  // uitloggen en een gebruikerswissel wissen deze cache (src/lib/afmelden.ts).
  // /api/users zit erbij: de lijst is klein (±100 rijen, tientallen kB) en
  // voedt de contacten en de ruil-badge ("Geruild met X").
  // Sinds 09-10 (punt 12) ook de Maandplanning (/api/month-planning?month=,
  // één antwoord per bekeken maand) en de beschikbaarheid van de ruilwizard
  // (/api/availability?from=&to=, één antwoord per opgevraagd venster): die
  // schermen haalden hun gegevens buiten de datalaag om en openden zonder
  // bereik dus leeg, terwijl het rooster ernaast wél uit de cache kwam.
  // Antwoorden met een querystring stapelen zich op (geen snoei, zoals bij
  // /api/planning?month=); een afmelding ruimt alles op.
  var OFFLINE_API = [
    '/api/me', '/api/planning', '/api/planning/codediensten', '/api/diversions', '/api/planning-notes', '/api/ritblaadje',
    '/api/users', '/api/updates', '/api/swaps', '/api/leave', '/api/meldingen',
    '/api/month-planning', '/api/availability',
  ];

  /** Is dit de (ondertekende) storage-URL van een ritblad-bundel? */
  function isRitbladUrl(url) {
    try {
      return new URL(url).pathname.indexOf(RITBLAADJE_PDF_MARKER) !== -1;
    } catch (_) {
      return false;
    }
  }

  /** Cache-sleutel zónder query: het signed-URL-token wisselt per fetch,
   *  maar het is hetzelfde bestand — één entry per pad. */
  function ritbladCacheKey(url) {
    var u = new URL(url);
    return u.origin + u.pathname;
  }

  /**
   * Same-origin API-pad dat offline uit de cache mag komen? `search` is de
   * querystring: de Excel-export en het maandoverzicht van de staf
   * (/api/month-planning?…&format=xlsx|summary) zijn geen scherm dat zonder
   * bereik moet openen en blijven buiten de cache (de export is bovendien
   * een binair bestand van honderden kB).
   */
  function isOfflineApi(pathname, search) {
    if (OFFLINE_API.indexOf(pathname) === -1) return false;
    if (pathname === '/api/month-planning' && /[?&]format=/.test(String(search || ''))) return false;
    return true;
  }

  /**
   * Gecacht antwoord markeren als "uit de cache": zelfde status, body en
   * headers (incl. de oorspronkelijke Date, waarmee de app de versheid
   * toont), plus `X-VHB-Bron: cache`. De headers van een Cache-match zijn
   * onveranderlijk, vandaar een nieuwe Response. null/undefined blijft null.
   */
  function markeerUitCache(response) {
    if (!response) return null;
    var headers = new Headers(response.headers);
    headers.set(CACHE_BRON_HEADER, 'cache');
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers: headers });
  }

  /**
   * Snoei: welke sleutels moeten weg zodat er hooguit `max` ritblad-PDF's
   * overblijven? `keys` in cache-volgorde (oudste eerst — Cache.keys() geeft
   * de invoegvolgorde); API-antwoorden tellen niet mee en blijven staan.
   * Geeft de te verwijderen sleutels (oudste eerst).
   */
  function snoeiSleutels(keys, max) {
    var limiet = typeof max === 'number' ? max : MAX_RITBLADEN;
    var pdfs = [];
    for (var i = 0; i < keys.length; i++) {
      var k = typeof keys[i] === 'string' ? keys[i] : keys[i].url;
      if (isRitbladUrl(k)) pdfs.push(k);
    }
    var teveel = pdfs.length - limiet;
    return teveel > 0 ? pdfs.slice(0, teveel) : [];
  }

  /** URL-lijst uit een cache-ritbladen-bericht: alleen geldige ritblad-URL's, uniek per sleutel. */
  function ritbladUrlsUitBericht(data) {
    var urls = data && Array.isArray(data.urls) ? data.urls : [];
    var gezien = {};
    var uit = [];
    for (var i = 0; i < urls.length; i++) {
      var u = String(urls[i] || '');
      if (!isRitbladUrl(u)) continue;
      var key = ritbladCacheKey(u);
      if (gezien[key]) continue;
      gezien[key] = true;
      uit.push({ url: u, key: key });
    }
    return uit;
  }

  /**
   * Build-asset met een inhouds-hash in de naam (Vite: /assets/naam-HASH.ext)?
   * Zo'n bestand is onveranderlijk: dezelfde naam = dezelfde bytes. De
   * precache van een nieuwe versie mag het daarom uit een oudere cache
   * kopiëren i.p.v. opnieuw te downloaden (vendor-chunks wijzigen zelden,
   * de build-stempel wijzigt alleen index-*.js). Alleen same-origin paden.
   */
  function isOnveranderlijkAsset(pad) {
    return /^\/assets\/[A-Za-z0-9._-]+-[A-Za-z0-9_-]{8,}\.[a-z0-9]+$/.test(String(pad || ''));
  }

  /**
   * Mag dit gecachte antwoord naar de nieuwe cache gekopieerd worden? Alleen
   * een geslaagd antwoord dat geen HTML is: de SPA-rewrite beantwoordt een
   * onbestaand asset-pad met 200 + index.html, en zo'n vergissing (v4-caches)
   * mag nooit van cache naar cache meereizen.
   */
  function bruikbaarUitCache(response) {
    if (!response || !response.ok) return false;
    var type = (response.headers && response.headers.get('content-type')) || '';
    return type.indexOf('text/html') === -1;
  }

  root.VHB_RITBLADEN = {
    RITBLADEN_CACHE: RITBLADEN_CACHE,
    MAX_RITBLADEN: MAX_RITBLADEN,
    OFFLINE_API: OFFLINE_API,
    CACHE_BRON_HEADER: CACHE_BRON_HEADER,
    isRitbladUrl: isRitbladUrl,
    ritbladCacheKey: ritbladCacheKey,
    isOfflineApi: isOfflineApi,
    markeerUitCache: markeerUitCache,
    snoeiSleutels: snoeiSleutels,
    ritbladUrlsUitBericht: ritbladUrlsUitBericht,
    isOnveranderlijkAsset: isOnveranderlijkAsset,
    bruikbaarUitCache: bruikbaarUitCache,
  };
})(typeof self !== 'undefined' ? self : globalThis);
