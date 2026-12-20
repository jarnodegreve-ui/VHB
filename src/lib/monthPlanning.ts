import { apiLijst } from './api';
import { antwoordDatum, antwoordUitCache } from '../app/data/kern';

/**
 * Read-only maandplanning — de geïmporteerde planning-matrix (chauffeur ×
 * datum met codes) zoals die in het chauffeurslokaal hangt. De server
 * resolved per cel het type, hier tonen we 't enkel.
 */
export type CellKind = 'service' | 'absence' | 'leave' | 'training' | 'unknown';

export type MonthCell = {
  code: string;
  kind: CellKind;
  /** mensleesbaar label, bv. "Dienst 4101" of de omschrijving van een code */
  label: string;
  /** uren-segmenten "HH:MM - HH:MM" (enkel bij diensten, anders leeg) */
  segments: string[];
  /** Alleen een planningscode voor werk, geen dienst uit de dagversie. */
  codeDienst?: true;
  /** Dienstcode die door een afwezigheids-overlay (ziek/bv/kv) overdekt wordt.
   *  Ziek melden haalt de dienst niet uit de planning — hij staat nog op naam
   *  van deze chauffeur en moet herverdeeld worden. */
  hiddenService?: string;
  /** Deze cel is hier terechtgekomen door een doorgevoerde ruil/wissel — de
   *  planning wijkt dus af van de geïmporteerde Excel. */
  swapId?: string;
  /** true = handmatige wissel door een admin (i.p.v. een ruil tussen collega's). */
  swapManual?: boolean;
  /** Naam van de chauffeur die de dienst afstond. */
  swapFrom?: string;
  /** Deze chauffeur stond zijn dienst juist af en is daardoor vrij (de
   *  tegenkant van de wissel) — in het maandbeeld rood, zodat een
   *  weggeruilde dag niet op een gewone vrije dag lijkt (Jarno 17-09). */
  swapAway?: boolean;
  /** Naam van de chauffeur die de dienst overnam (alleen bij `swapAway`). */
  swapTo?: string;
  /** De ontvanger staat niet (meer) op het bord: uit dienst of verwijderd.
   *  Niemand op het bord rijdt deze dienst (05-11). */
  swapToBuitenBord?: boolean;
  /** De ruil is afgehandeld: de wissel blijft staan, terugdraaien kan niet meer. */
  swapDone?: boolean;
};

export type MonthPlanning = {
  month: string;
  /** datums (yyyy-mm-dd) die een planning-rij hebben deze maand, oplopend */
  dates: string[];
  /** actieve chauffeurs, gesorteerd op sectie → naam; section null = geen sectie */
  drivers: { id: string; name: string; section?: string | null }[];
  /** cells[driverId][date] = { code, kind } — alleen niet-lege cellen */
  cells: Record<string, Record<string, MonthCell>>;
  /** Per dag het De Lijn-dagtype (10-10): de code (bv. "23"), het volledige
   *  label ("Woensdag schooldag") en de periode als woord ("schooldag");
   *  null = onbekend. Ouder cachemateriaal mist dit veld. */
  dagtypes?: Record<string, { code: string; label: string; periode: string } | null>;
  /** Eerste en laatste dag waarvoor er planning geïmporteerd is; het bord
   *  bladert niet voorbij deze grenzen. null = nog niets geïmporteerd. */
  geimporteerd?: { eerste: string | null; laatste: string | null };
  /** Alleen voor wie geen staf is: de eerste dag die hij ziet (de maandag van
   *  de lopende week, shared/maandplanningTerugblik.ts). De server stuurt geen
   *  dag of cel van vroeger mee en `geimporteerd.eerste` ligt nooit vóór deze
   *  dag. Bij staf ontbreekt het veld. */
  zichtbaarVanaf?: string;
};

/** Waar het antwoord vandaan kwam: de server, of de cache van de service
 *  worker; bij een antwoord uit de cache ook het tijdstip van het
 *  oorspronkelijke antwoord (de Date-kop, null als onbekend). */
export type Herkomst = { uitCache?: boolean; datum?: number | null };

/**
 * Zonder bereik komt het antwoord uit de cache van de service worker (sinds
 * 09-10 in OFFLINE_API, public/sw-ritbladen.js), gesleuteld op deze URL mét
 * `?month=`: elke maand die met bereik bekeken is, opent daarna ook zonder.
 * Zo'n antwoord draagt `X-VHB-Bron: cache` (`antwoordUitCache` van de datalaag);
 * wie een `herkomst` meegeeft, hoort het daarin (`uitCache`, met `datum`). De
 * Maandplanning onthoudt het niet (src/lib/schermGeheugen.ts), laat het geen
 * bord van de server vervangen en noemt er nooit het uur van nu bij: het is
 * het bord van een vorige keer, mogelijk uren oud. Een niet-ok antwoord
 * gooit zoals altijd een Error met de servermelding (`foutUitAntwoord`).
 */
export async function fetchMonthPlanning(month: string, herkomst?: Herkomst): Promise<MonthPlanning> {
  const { response, data } = await apiLijst<MonthPlanning>(`/api/month-planning?month=${month}`);
  if (herkomst) {
    herkomst.uitCache = antwoordUitCache(response);
    herkomst.datum = herkomst.uitCache ? antwoordDatum(response) : null;
  }
  return data;
}
