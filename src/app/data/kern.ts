import { useCallback, useRef, useState } from 'react';
import type { Session } from '@supabase/supabase-js';
import type { User } from '../../types';
import { apiFetch } from '../../lib/api';
import { veldfoutenUitAntwoord } from '../../lib/valideer';
import { laatSchrijffout } from '../../lib/foutenLui';
import type { Toast, ToastOpties } from '../../components/ToastStack';

/**
 * Gedeelde kern van de datalaag: wat elke domeinmodule (planning, verlof,
 * ruil, mensen, communicatie, activiteit) nodig heeft, maar dat maar één
 * keer mag bestaan — de laadvangrails, de revisie-administratie voor
 * optimistic-concurrency en de generieke per-record-saver.
 *
 * `useDataKern` bouwt hieruit één `DataCtx` die de domeinhooks meekrijgen.
 * `fetchActivityLog` zit in de basis (de activiteit-module heeft zelf geen
 * kern nodig en wordt daarom als eerste opgebouwd), zodat de savers na een
 * geslaagde opslag het logboek van een admin kunnen verversen — zonder
 * circulaire imports tussen de domeinen.
 */

export type ShowToast = (message: string, tone?: Toast['tone'], action?: Toast['action'], opties?: ToastOpties) => void;

export type DataBasis = {
  session: Session | null;
  currentUser: User | null;
  /** Mag er met de API gepraat worden: sessie én gebruiker, geen
   *  toestel-wachtscherm, geen tweede stap (App.tsx). Achtergrondpolls hangen
   *  hieraan, niet aan `currentUser` alleen: na een toestelblokkade bleef de
   *  gebruiker staan en liep elke poll in een 403-lus (05-11). */
  dataKlaar: boolean;
  showToast: ShowToast;
  meldLaadfout: (bron: string, fout?: unknown) => void;
  fetchActivityLog: (accessToken?: string) => Promise<void>;
};

/** Collecties met per-record-revisies (`_rev` uit de GET-respons). */
export type RecordKey = 'users' | 'diversions' | 'updates';

/** Ontvanger van server-veldfouten (400 'Ongeldige invoer' → { veld: tekst }). */
export type OpVeldfouten = (fouten: Record<string, string>) => void;

/** Onderwerp van `perRecord`: één PUT / POST …/one / DELETE. */
export type PerRecordOpts<T extends { id: string }> = {
  key: RecordKey;
  /** Onderwerp voor de toasts, bv. 'Deze gebruiker'. */
  label: string;
  method: 'PUT' | 'POST' | 'DELETE';
  url: string;
  id: string;
  body?: unknown;
  /** Extra request-headers (bv. `X-Herstel: 1` bij ongedaan maken). */
  headers?: Record<string, string>;
  /** Sleutel van het record in de respons-JSON ('user' | 'diversion' | 'update'). */
  responseKey: string;
  setList: React.Dispatch<React.SetStateAction<T[]>>;
  optimistic: (prev: T[]) => T[];
  /** Canoniek record uit de respons in de lijst zetten (PUT/POST). */
  applySaved?: (prev: T[], saved: T) => T[];
  refetch: () => Promise<void> | void;
  successToast?: string;
  /** Na een geslaagde PUT of POST, met het canonieke record uit het
   *  antwoord (null als de server er geen meegaf). Voor wie zijn melding uit
   *  dat record afleidt, zoals het herstel na "Ongedaan maken". */
  naOpslaan?: (saved: T | null) => void;
  /** Veldfouten van een 400 terug naar het formulier (Field error-prop)
   *  i.p.v. een toast; zonder callback blijft de toast het gedrag. */
  opVeldfouten?: OpVeldfouten;
};

/**
 * Responsheader die de service worker zet wanneer een API-antwoord uit de
 * offline-cache komt (public/sw.js, helper `markeerUitCache` in
 * public/sw-ritbladen.js). Zo weet de datalaag dat "geladen" niet "vers" is:
 * `lastSyncedAt` blijft dan op de datum van het gecachte antwoord staan en
 * Mijn dag toont "gegevens van hh:mm" i.p.v. het moment van openen.
 */
export const CACHE_BRON_HEADER = 'x-vhb-bron';
export const antwoordUitCache = (response: Response): boolean => response.headers.get(CACHE_BRON_HEADER) === 'cache';
/** Tijdstip van het (oorspronkelijke) antwoord uit de Date-header; null als onbekend. */
export const antwoordDatum = (response: Response): number | null => {
  const d = response.headers.get('date');
  const t = d ? Date.parse(d) : Number.NaN;
  return Number.isFinite(t) ? t : null;
};

/**
 * Vingerafdruk van een GET-antwoord voor de gelijkheidscheck hieronder: de
 * ETag als de server er een meegeeft (Express zet een inhouds-hash op elke
 * res.json), samen met de URL zodat twee filters van dezelfde collectie nooit
 * op elkaar lijken; anders de geserialiseerde payload. Goedkoop én stabiel:
 * dezelfde server-JSON geeft dezelfde string.
 */
export const antwoordAfdruk = (response: Pick<Response, 'headers' | 'url'> | null | undefined, payload: unknown): string => {
  const etag = response?.headers.get('etag');
  if (etag) return `etag:${response?.url ?? ''}:${etag}`;
  try {
    return `json:${JSON.stringify(payload)}`;
  } catch {
    // Niet te serialiseren (kringverwijzing): nooit gelijk, dus altijd zetten.
    return `uniek:${Math.random()}`;
  }
};

/**
 * Zei de server dat de LIJST intussen door iemand anders gewijzigd is? Alleen
 * het antwoord van `revisionCheck` (api/_lib/collectie.ts) zegt dat: 409 met
 * `conflict: 'revision'`, of 428 als de revisie ontbrak. Elke andere 409 is
 * een regel over de inhoud (de dienst loopt al, de collega staat die dag niet
 * vrij, de aanvraag is al afgehandeld) en voor een chauffeur bestaat de
 * revisiecheck niet eens. Wie "status 409" las als "iemand anders was je voor"
 * verving de echte reden door een toast die vroeg opnieuw te proberen, en dat
 * liep in een kringetje (dienstruil, 03-11-2026).
 */
export const isRevisieConflict = (status: number, body: unknown): boolean => {
  if (status === 428) return true;
  if (status !== 409) return false;
  const conflict = (body as { conflict?: unknown } | null | undefined)?.conflict;
  return conflict === 'revision' || conflict === 'revision-missing';
};

/**
 * Collectie-state met gelijkheidscheck (ronde 3, 19-09). Een catch-up na het
 * heropenen van het tabblad haalt ±10 collecties opnieuw op; elke fetcher deed
 * blind `setX(data)`, en omdat `response.json()` altijd een nieuwe array geeft
 * betekende dat ±10 volledige tree-renders, ook als er niets gewijzigd was.
 *
 * - `zetUitAntwoord(response, payload, volgende)`: alleen voor een GET. Slaat de
 *   setState over wanneer het antwoord inhoudelijk gelijk is aan het vorige
 *   toegepaste antwoord (`antwoordAfdruk`); geeft terug of er gezet is.
 * - `zet`: de gewone setter, voor alles wat de lokale staat los van de server
 *   wijzigt (optimistische stap, overnemen na een save, reset). Die maakt de
 *   afdruk ongeldig: daarna kan de lokale staat afwijken van het laatste
 *   antwoord, dus de eerstvolgende GET wordt altijd toegepast, ook als hij
 *   gelijk is aan de vorige (bv. een collega draaide jouw wijziging terug).
 *
 * Nieuwe collectie-fetcher = deze hook, nooit een kale useState + setX(data).
 */
export function useCollectieState<T>(initieel: T | (() => T)) {
  const [waarde, setWaarde] = useState<T>(initieel);
  const afdrukRef = useRef<string | null>(null);
  const zet = useCallback<React.Dispatch<React.SetStateAction<T>>>((volgende) => {
    afdrukRef.current = null;
    setWaarde(volgende);
  }, []);
  const zetUitAntwoord = useCallback((response: Pick<Response, 'headers' | 'url'> | null | undefined, payload: unknown, volgende: T): boolean => {
    const afdruk = antwoordAfdruk(response, payload);
    if (afdrukRef.current === afdruk) return false;
    afdrukRef.current = afdruk;
    setWaarde(volgende);
    return true;
  }, []);
  return [waarde, zet, zetUitAntwoord] as const;
}

/** `mislukt`: de planning of het verlof kwam in deze ronde niet binnen. */
export type BronMeting = { uitCache: number; vers: number; oudste: number | null; mislukt?: boolean };

/**
 * Stabiele functie-identiteiten voor de acties van de datalaag (punt 19,
 * 15-09). De domeinhooks maken hun fetchers/savers per render opnieuw aan
 * (gewone const-functies met verse closures); dat is prima voor de logica,
 * maar maakte de contextwaarde bij élke render van App een nieuw object en
 * dus elke context-lezer een re-render, ook bij een scroll of een toast.
 * Hier krijgt elke sleutel één blijvende wrapper die altijd de laatste
 * implementatie aanroept. De sleutelset moet per hook vast zijn (dat is ze).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function useStabieleActies<T extends Record<string, (...args: any[]) => any>>(acties: T): T {
  const laatste = useRef(acties);
  laatste.current = acties;
  const stabiel = useRef<T | null>(null);
  if (!stabiel.current) {
    const uit: Record<string, unknown> = {};
    for (const sleutel of Object.keys(acties)) {
      uit[sleutel] = (...args: unknown[]) => (laatste.current[sleutel] as (...a: unknown[]) => unknown)(...args);
    }
    stabiel.current = uit as T;
  }
  return stabiel.current;
}

export type DataCtx = DataBasis & {
  /** Is de collectie aantoonbaar geladen? Alleen lezen, zonder toast. */
  isGeladen: (key: string) => boolean;
  /** Herkomst van een GET-antwoord bijhouden (vers of uit de SW-cache), voor
   *  de versheid van de lopende dataload. */
  noteerAntwoord: (response: Response) => void;
  /** Meting van de herkomst starten (telt vanaf nu). `zelf`: iemand start
   *  deze ronde zelf (openen, opnieuw proberen, omlaag trekken), dus een
   *  storing die blijft duren mag dan opnieuw gemeld worden. */
  beginBronMeting: (zelf?: boolean) => void;
  /** Meting afsluiten: aantallen + het oudste gecachte antwoord. */
  sluitBronMeting: () => BronMeting;
  /** false (+ fout-toast) zolang de collectie nooit geladen is — opslaan
   *  vanuit een lege staat zou de server alles laten verwijderen. */
  guardCollectionLoaded: (key: string, label: string) => boolean;
  /** Reactieve laadstaat per collectie (release-safety, 24-09): een fetcher
   *  meldt `geslaagd` na een gelukte GET en `fout` na een mislukte. Views
   *  lezen dit via `useCollectieStaat` en tonen bij een fout zonder
   *  geslaagde laad een Foutkaart in plaats van een lege staat. */
  collectieStaat: Record<string, CollectieStaat>;
  /** Uitkomst van een GET melden: geslaagd of mislukt. Geslaagd zet ook de
   *  vangrail open: pas dan mag de collectie opgeslagen worden. De tekst van
   *  de melding hoort bij de view (useCollectieStaat), niet in de startbundel. */
  noteerCollectie: (key: string, geslaagd: boolean) => void;
  /** Een mislukte GET (26-12): `noteerCollectie(key, false)`, en met een
   *  `bron` (planning, verlof) ook de toast, maar alleen de eerste keer. De
   *  app ververst vaak uit zichzelf, en dezelfde storing hoort niet telkens
   *  opnieuw in beeld. */
  noteerLaadfout: (key: string, fout: unknown, bron?: string) => void;
  /** Collectie-revisie uit de responsheader bewaren, zonder respons wissen. */
  captureRevision: (key: string, response?: Response) => void;
  /** Header met de laatst geladen collectie-revisie (leeg als onbekend). */
  revisionHeader: (key: string) => Record<string, string>;
  /** `_rev` per record uit een GET-lijst halen en bewaren; geeft de schone lijst. */
  stripRecordRevisions: <T extends { id: string }>(key: RecordKey, rows: Array<T & { _rev?: string }>) => T[];
  /** Generieke per-record-saver (optimistisch, met 409/404-afhandeling). */
  perRecord: <T extends { id: string }>(opts: PerRecordOpts<T>) => Promise<boolean>;
  /** Delta-beslissing (PATCH) op één verlof- of ruilrecord met seenStatus-guard. */
  decideViaPatch: (
    kind: 'leave' | 'swaps',
    id: string,
    status: string,
    ifStatus: string | undefined,
    refetch: () => Promise<void> | void,
    applyLocal: (updated: any) => void,
    /** Extra body-velden naast status/ifStatus (bv. de weigerreden). */
    extra?: Record<string, unknown>,
    /** Is deze beslissing nog van de huidige sessie? */
    isActueel?: () => boolean,
  ) => Promise<boolean>;
  /** Alle laadvangrails wissen (uitloggen). */
  clearLoadedCollections: () => void;
};

/** Wat een view over een collectie mag weten: is ze ooit met succes geladen
 *  en is de laatste laad mislukt. `mislukt` zonder `geslaagd` = nooit gelukt,
 *  dus leeg betekent dan niets. */
export type CollectieStaat = { geslaagd: boolean; mislukt: boolean };
export const COLLECTIE_ONBEKEND: CollectieStaat = { geslaagd: false, mislukt: false };

export const replaceById = <T extends { id: string }>(prev: T[], record: T): T[] =>
  prev.map((r) => (r.id === record.id ? record : r));
export const withoutId = <T extends { id: string }>(prev: T[], id: string): T[] => prev.filter((r) => r.id !== id);

export function useDataKern(basis: DataBasis): DataCtx {
  const { showToast, currentUser, fetchActivityLog, meldLaadfout } = basis;

  // Vangrail tegen dataverlies: het write-model POST telkens de volledige
  // collectie — opslaan vanuit een nooit-geladen staat zou de server alle
  // "ontbrekende" records laten verwijderen. Een collectie is pas
  // beschrijfbaar nadat haar GET aantoonbaar geslaagd is.
  const loadedCollectionsRef = useRef<Set<string>>(new Set());
  const isGeladen = (key: string) => loadedCollectionsRef.current.has(key);
  // `label` draagt zijn eigen werkwoord ("De planning is", "De dienstruilen
  // zijn"): tot 29-11 plakte de bewaker er nog " is" achter ("zijn is").
  const guardCollectionLoaded = (key: string, label: string): boolean => {
    if (loadedCollectionsRef.current.has(key)) return true;
    showToast(`${label} nog niet geladen, opslaan is geblokkeerd om dataverlies te voorkomen. Vernieuw de pagina en probeer het opnieuw.`, 'error');
    return false;
  };
  // Reactieve tegenhanger van de ref hierboven: de ref beschermt het
  // schrijven, deze staat stuurt wat de view toont (Foutkaart + retry, of
  // Opslaan uit). Eén object per collectie, alleen vervangen bij een wissel.
  const [collectieStaat, setCollectieStaat] = useState<Record<string, CollectieStaat>>({});
  const gemeldRef = useRef(new Set<string>());
  const noteerCollectie = useCallback((key: string, geslaagd: boolean) => {
    if (geslaagd) {
      loadedCollectionsRef.current.add(key);
      gemeldRef.current.delete(key);
    }
    setCollectieStaat((vorige) => {
      const oud = vorige[key] ?? COLLECTIE_ONBEKEND;
      const g = geslaagd || oud.geslaagd;
      return oud.geslaagd === g && oud.mislukt === !geslaagd ? vorige : { ...vorige, [key]: { geslaagd: g, mislukt: !geslaagd } };
    });
  }, []);
  const clearLoadedCollections = () => {
    loadedCollectionsRef.current.clear();
    gemeldRef.current.clear();
    setCollectieStaat({});
  };

  // Herkomst van de antwoorden in de lopende dataload: komt er ook maar één
  // uit de SW-cache (offline of net buiten bereik), dan is de load niet
  // "vers" en houdt loadAppData de datum van het oudste gecachte antwoord aan.
  const bronRef = useRef<BronMeting>({ uitCache: 0, vers: 0, oudste: null });
  const noteerAntwoord = (response: Response) => {
    const b = bronRef.current;
    if (!antwoordUitCache(response)) { b.vers += 1; return; }
    b.uitCache += 1;
    const t = antwoordDatum(response);
    if (t !== null && (b.oudste === null || t < b.oudste)) b.oudste = t;
  };
  const noteerLaadfout = (key: string, fout: unknown, bron?: string) => {
    console.error(key, fout);
    noteerCollectie(key, false);
    if (!bron) return;
    bronRef.current.mislukt = true;
    if (!gemeldRef.current.has(key)) meldLaadfout(bron, fout);
    gemeldRef.current.add(key);
  };
  const beginBronMeting = (zelf?: boolean) => {
    if (zelf) gemeldRef.current.clear();
    bronRef.current = { uitCache: 0, vers: 0, oudste: null };
  };
  const sluitBronMeting = (): BronMeting => {
    const uit = bronRef.current;
    bronRef.current = { uitCache: 0, vers: 0, oudste: null };
    return uit;
  };

  // Optimistic-concurrency: per collectie de laatst geladen revisie bewaren
  // (ondoorzichtige token uit de X-Collection-Revision-header). Bij opslaan
  // sturen we 'm mee; matcht hij niet meer met de serverstaat, dan heeft een
  // collega ondertussen opgeslagen → 409, wij verversen i.p.v. te overschrijven.
  const REVISION_HEADER = 'x-collection-revision';
  const collectionRevisionsRef = useRef<Record<string, string>>({});
  const captureRevision = (key: string, response?: Response) => {
    if (!response) { delete collectionRevisionsRef.current[key]; return; }
    const rev = response.headers.get(REVISION_HEADER);
    if (rev) collectionRevisionsRef.current[key] = rev;
  };
  const revisionHeader = (key: string): Record<string, string> => {
    const rev = collectionRevisionsRef.current[key];
    return rev ? { [REVISION_HEADER]: rev } : {};
  };

  // Per-record-revisies (gebruikers, omleidingen, updates): de server hangt
  // aan elk record een `_rev` (hash van het record zoals hij het serveert;
  // records hebben geen updatedAt). We halen hem uit de GET-respons, bewaren
  // hem hier per id en sturen hem bij PUT/DELETE /api/<collectie>/:id terug
  // in X-Record-Revision. De views zien `_rev` nooit — de state blijft het
  // gewone User/Diversion/Update-type.
  const RECORD_REVISION_HEADER = 'x-record-revision';
  const recordRevisionsRef = useRef<Record<RecordKey, Record<string, string>>>({ users: {}, diversions: {}, updates: {} });
  const stripRecordRevisions = <T extends { id: string }>(key: RecordKey, rows: Array<T & { _rev?: string }>): T[] => {
    const map: Record<string, string> = {};
    const clean = rows.map(({ _rev, ...rest }) => {
      if (typeof _rev === 'string') map[String(rest.id)] = _rev;
      return rest as T;
    });
    recordRevisionsRef.current[key] = map;
    return clean;
  };
  const captureRecordRevision = <T extends { id: string }>(key: RecordKey, record: (T & { _rev?: string }) | null | undefined): T | null => {
    if (!record) return null;
    const { _rev, ...rest } = record;
    if (typeof _rev === 'string') recordRevisionsRef.current[key][String(rest.id)] = _rev;
    return rest as T;
  };
  const forgetRecordRevision = (key: RecordKey, id: string) => {
    delete recordRevisionsRef.current[key][id];
  };

  // --- Per-record opslaan (gebruikers, omleidingen, updates) ---
  // Eerste stap weg van "POST de hele collectie": bewerken/toevoegen/
  // verwijderen gaat per record (PUT / POST …/one / DELETE). Optimistisch:
  // de lokale lijst wordt meteen aangepast; slaagt de call, dan vervangt
  // het canonieke serverrecord (mét verse `_rev`) de optimistische versie;
  // bij een 409 (iemand anders wijzigde het record) of een fout verversen
  // we de collectie — dat draait de optimistische stap vanzelf terug.
  // De collectie-savers (saveUsers e.d.) blijven bestaan voor import/bulk.
  const perRecord = async <T extends { id: string }>(opts: PerRecordOpts<T>): Promise<boolean> => {
    if (!guardCollectionLoaded(opts.key, opts.label + ' is')) return false;
    const needsRevision = opts.method !== 'POST';
    const rev = recordRevisionsRef.current[opts.key][opts.id];
    if (needsRevision && !rev) {
      // Geen revisie bekend (lijst nooit vers geladen sinds een bulk-save):
      // eerst verversen, dan opnieuw proberen — nooit blind overschrijven.
      showToast(`${opts.label} is nog niet vers geladen, ik ververs de lijst, probeer het daarna opnieuw.`, 'info');
      await opts.refetch();
      return false;
    }
    opts.setList(opts.optimistic);
    // "Opslaan van deze omleiding is mislukt. <vervolgstap>"
    const actie = `${opts.method === 'DELETE' ? 'Verwijderen' : 'Opslaan'} van ${opts.label.charAt(0).toLowerCase()}${opts.label.slice(1)}`;
    try {
      const response = await apiFetch(opts.url, {
        method: opts.method,
        headers: { ...(opts.headers ?? {}), ...(needsRevision && rev ? { [RECORD_REVISION_HEADER]: rev } : {}) },
        body: opts.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const data = await response.json().catch(() => ({} as any));
      if (response.ok) {
        captureRevision(opts.key, response);
        if (opts.method === 'DELETE') {
          forgetRecordRevision(opts.key, opts.id);
        } else {
          const saved = captureRecordRevision<T>(opts.key, data?.[opts.responseKey]);
          if (saved && opts.applySaved) opts.setList((prev) => opts.applySaved!(prev, saved));
          if (opts.naOpslaan) opts.naOpslaan(saved);
        }
        if (currentUser?.role === 'admin') void fetchActivityLog();
        if (opts.successToast) showToast(opts.successToast, 'success');
        return true;
      }
      if (response.status === 409 || response.status === 404) {
        // Na een mislukte DELETE brengt de refetch het record terug in de
        // lijst; op desktop herstelt useStandaardKeuze (DetailPaneel.tsx)
        // dan de keuze die de optimistische verwijdering had weggeschoven.
        showToast(
          response.status === 404
            ? `${opts.label} is intussen door iemand anders verwijderd, ik ververs de lijst.`
            : data?.conflict === 'record' || data?.conflict === 'revision'
              ? `${opts.label} is intussen door iemand anders gewijzigd, ik ververs de lijst, probeer je wijziging opnieuw.`
              : (data?.details || data?.error || `${opts.label} kon niet opgeslagen worden.`),
          'info',
        );
        await opts.refetch();
        return false;
      }
      // Validatiefout (400 met veldfouten): bij het veld tonen, niet als
      // toast. De refetch draait de optimistische lijstwijziging terug.
      const veldfouten = veldfoutenUitAntwoord(data);
      if (veldfouten && opts.opVeldfouten) {
        opts.opVeldfouten(veldfouten);
        await opts.refetch();
        return false;
      }
      laatSchrijffout(actie, { status: response.status, message: data?.details || data?.error }, (tekst) => showToast(tekst, 'error'));
      await opts.refetch();
      return false;
    } catch (error) {
      console.error(`Error saving ${opts.key} record:`, error);
      laatSchrijffout(actie, error, (tekst) => showToast(tekst, 'error'));
      await opts.refetch();
      return false;
    }
  };

  /** Delta-beslissing op één record (PATCH) met optimistic-concurrency:
   *  bij een 409/404 is een collega ons voor geweest — verse lijst ophalen
   *  i.p.v. stilletjes overschrijven. Geldt voor verlof én dienstruil. */
  const decideViaPatch = async (
    kind: 'leave' | 'swaps',
    id: string,
    status: string,
    ifStatus: string | undefined,
    refetch: () => Promise<void> | void,
    applyLocal: (updated: any) => void,
    extra: Record<string, unknown> = {},
    isActueel: () => boolean = () => true,
  ): Promise<boolean> => {
    const toonSchrijffout = (tekst: string) => { if (isActueel()) showToast(tekst, 'error'); };
    try {
      if (!isActueel()) return false;
      const response = await apiFetch(`/api/${kind}/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        body: JSON.stringify({ ...extra, status, ifStatus }),
      });
      if (!isActueel()) return false;
      const data = await response.json().catch(() => ({} as any));
      if (!isActueel()) return false;
      if (response.ok) {
        captureRevision(kind, response);
        applyLocal(data?.leave ?? data?.swap ?? { status });
        if (currentUser?.role === 'admin') void fetchActivityLog();
        // Wat er bij een teruggedraaide dienstruil echt gebeurde, weet alleen de server.
        if (data?.melding) showToast(data.melding, data.duurMs ? 'info' : 'success', undefined, data);
        return true;
      }
      if (response.status === 409 || response.status === 404) {
        // `data.duurMs`: zegt een weigering eerst wat er moet gebeuren, dan laat de server ze langer staan.
        showToast(data.error || 'Dit is intussen al behandeld door een collega, de lijst is ververst.', 'info', undefined, data);
        void refetch();
        return false;
      }
      laatSchrijffout('Beslissing opslaan', { status: response.status, message: data?.details || data?.error }, toonSchrijffout);
      return false;
    } catch (error) {
      if (!isActueel()) return false;
      console.error(`Error deciding ${kind}:`, error);
      laatSchrijffout('Beslissing opslaan', error, toonSchrijffout);
      return false;
    }
  };

  return {
    ...basis,
    isGeladen,
    noteerAntwoord,
    beginBronMeting,
    sluitBronMeting,
    guardCollectionLoaded,
    collectieStaat,
    noteerCollectie,
    noteerLaadfout,
    captureRevision,
    revisionHeader,
    stripRecordRevisions,
    perRecord,
    decideViaPatch,
    clearLoadedCollections,
  };
}
