/**
 * Live voertuigen (28-12-2026): wat de server en het scherm delen. De vorm van het
 * antwoord van `GET /api/live-bussen`, en op één plek de grenzen voor laat, te
 * vroeg en verouderd. Zuiver: geen zod, geen I/O. Uitleg:
 * docs/regels/live-bussen.md.
 *
 * In het antwoord staat nooit een naam: niet van wie rijdt en niet van wie de
 * dienst in de planning heeft.
 */

/** Vanaf zoveel minuten te laat krijgt een bus kleur en een plaats bovenaan. */
export const LAAT_VANAF_MIN = 5;
/** Vanaf zoveel minuten te vroeg krijgt een bus dezelfde kleur. */
export const VROEG_VANAF_MIN = 2;
/** Een plaats die ouder is, staat er grijs met haar leeftijd. */
export const PLAATS_OUD_MS = 3 * 60_000;
/** Een bus met een plaats die ouder is, verdwijnt van het scherm. */
export const PLAATS_WEG_MS = 15 * 60_000;
/** Een stand die ouder is, is niet meer van nu: het scherm zegt van wanneer ze is. */
export const STAND_OUD_MS = 60_000;
/** Een stand die ouder is, tonen we niet meer. */
export const STAND_WEG_MS = 5 * 60_000;
/** Om de zoveel tijd vraagt het scherm nieuwe gegevens, zolang het in beeld is. */
export const LIVE_VERVERS_MS = 20_000;

export type VolgendeRit = { vertrek: string; naar: string | null };
/** Een begin en een einde ('UU:MM'). */
export type Uren = { van: string; tot: string };

export type LiveBus = {
  /** Het volledige busnummer, alleen cijfers. */
  bus: string;
  /** De dienstdag van de rit ('JJJJ-MM-DD'); na middernacht nog die van gisteren. */
  dag: string | null;
  lat: number;
  lon: number;
  /** Rijrichting in graden (0 = noord), of null als De Lijn ze niet meegeeft. */
  richting: number | null;
  /** Wanneer de bus zijn plaats doorgaf (ISO). */
  gemeten: string;
  loop: string | null;
  /** Alleen als de server het zeker weet, anders null. */
  dienst: string | null;
  van: string | null;
  naar: string | null;
  /** Gepland vertrek en gepland einde van deze rit ('UU:MM'). */
  vertrek: string | null;
  aankomst: string | null;
  /** Hele minuten: positief = te laat, negatief = te vroeg, null = onbekend. */
  vertraging: number | null;
  /** De bus staat klaar voor zijn rit: het geplande vertrek ('UU:MM'). */
  vertrektOm: string | null;
  volgende: VolgendeRit | null;
  /** Na deze rit rijdt de loop niet meer. Zonder `volgende` en zonder dit weten we het niet. */
  laatsteRit: boolean;
  // Wat er bij een aangeklikte bus staat. Deze velden mogen ontbreken: tijdens
  // een uitrol antwoordt soms nog de vorige server.
  /** Het ritnummer van De Lijn, alleen op een rit van ons. */
  rit?: string | null;
  /** De lijn van de gevonden rit, uit de dienstopbouw. */
  lijn?: string | null;
  /** Elk deel van `dienst` met deze loop op die dag; leeg zonder dienst. */
  dienstUren?: Uren[];
  /** Merk of type, met de aandrijving. Nooit een nummerplaat of een chassisnummer. */
  voertuig?: string | null;
};

/**
 * vers = net opgehaald, oud = De Lijn antwoordt niet en dit is de laatste stand
 * die er was, geen_antwoord = er is ook geen stand meer, niet_gekoppeld = de
 * server heeft geen sleutel.
 */
export type LiveStaat = 'vers' | 'oud' | 'geen_antwoord' | 'niet_gekoppeld';

export type LiveBussenAntwoord = {
  staat: LiveStaat;
  /** Het uur van de server bij het antwoord: een telefoon kan voor- of achterlopen. */
  nu: string;
  /** Wanneer deze stand bij De Lijn opgehaald is. */
  opgehaald: string | null;
  bussen: LiveBus[];
  /** Alleen als er geen enkele bus staat en De Lijn wel nog een oude plaats van een van
   *  ons doorgeeft: het moment van de jongste (ISO), nooit van welke bus. Ontbreekt het,
   *  dan staat er geen bus van ons in de lijst, of antwoordt nog de vorige server. */
  laatstGemeten?: string;
  /** Altijd leeg, het scherm leest het niet meer. Een tabblad dat nog met de vorige
   *  versie openstaat loopt zonder dit veld vast; bij een latere wijziging mag het weg. */
  zonderPlaats: [];
};

export type Stiptheid = 'laat' | 'vroeg' | 'op_tijd' | 'onbekend';

export const stiptheid = (minuten: number | null): Stiptheid => {
  if (minuten === null) return 'onbekend';
  if (minuten >= LAAT_VANAF_MIN) return 'laat';
  if (minuten <= -VROEG_VANAF_MIN) return 'vroeg';
  return 'op_tijd';
};

export type PlaatsLeeftijd = 'vers' | 'oud' | 'weg';

/** Hoe oud is de plaats van een bus? `nuMs` is het uur van de server. */
export const plaatsLeeftijd = (gemeten: string, nuMs: number): PlaatsLeeftijd => {
  const oud = nuMs - Date.parse(gemeten);
  if (!Number.isFinite(oud) || oud > PLAATS_WEG_MS) return 'weg';
  return oud > PLAATS_OUD_MS ? 'oud' : 'vers';
};

/** Een busnummer om mee te vergelijken: alleen de cijfers, zonder nullen vooraan ("880 001" = "0880001"). */
export const busCijfers = (nummer: unknown): string => String(nummer ?? '').replace(/\D/g, '').replace(/^0+/, '');

type InVloot = { busnr: string; categorie?: string; status?: string };
/** Een bus van ons die in dienst is: geen bedrijfswagen, geen privéwagen. */
export const isEigenBus = (v: InVloot): boolean => v.categorie === 'bus' && v.status !== 'uit_dienst' && busCijfers(v.busnr) !== '';

/**
 * Welk voertuig er met dit busnummer rijdt, of null als we het niet zeker weten:
 * dragen twee voertuigen dezelfde cijfers, ook een wagen of een bus uit dienst,
 * dan kan het elk van de twee zijn. Geef dus altijd de hele lijst mee.
 */
export const zekerVoertuig = <V extends InVloot>(alle: readonly V[], nummer: string): V | null => {
  const zelfde = alle.filter((v) => busCijfers(v.busnr) === busCijfers(nummer));
  return zelfde.length === 1 && isEigenBus(zelfde[0]!) ? zelfde[0]! : null;
};

/** Een loop- of ritnummer om mee te vergelijken. */
export const nummerSleutel = (v: unknown): string => String(v ?? '').trim().toLowerCase().replace(/^0+(?=\d)/, '');
