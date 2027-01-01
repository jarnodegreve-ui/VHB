import { nummerSleutel, STAND_OUD_MS, STAND_WEG_MS, type LiveBus, type LiveBussenAntwoord, type Uren } from "../../../shared/liveBussen.js";
import { formatHHMM } from "../../../shared/dienst/tijd.js";
import { dagVoor } from "../../../shared/dienstregeling.js";
import { klokMinuutOpDag } from "../../../shared/uurwissel.js";
import { brusselsDay } from "../helpers.js";
import { leesDagen, leesVloot, type EigenVloot } from "./bronnen.js";
import { dienstOpNu, koppel, RIT_OUD_MIN, type DagStand, type Reden } from "./dienst.js";
import { EIGEN_CODE, eigenBussen, geschrapteRitten, jongstePlaats, ritVanDag, type FeedBus } from "./feed.js";

/**
 * De stand van de eigen bussen, in het geheugen van de server. Er wordt niets
 * bewaard: geen tabel, geen gedeelde store, geen logregel met een bus of een
 * plaats. Haalt alleen iets op als iemand kijkt.
 *
 * - Een stand van minder dan 15 s oud gaat meteen terug. Bewust korter dan de
 *   20 s van het scherm: anders krijgt wie alleen kijkt om de andere keer
 *   dezelfde stand.
 * - Daarna haalt één verzoek tegelijk een nieuwe op, en dat verzoek wacht tot
 *   ze er is. Nooit antwoorden en op de achtergrond verder halen: na het
 *   antwoord kan de functie stilvallen, en dan komt de stand nooit binnen.
 * - Wie intussen vraagt krijgt de stand die er is, als ze nog jong is of als de
 *   vorige poging mislukte. Anders wacht hij op hetzelfde antwoord.
 * - Lukt het niet, dan blijft de laatste stand nog 5 min staan, met haar uur, en
 *   de volgende poging komt pas 15 s later.
 * - Op een poging die na 15 s nog bezig is wacht niemand meer: de volgende lezer
 *   begint opnieuw. Alles eronder heeft een kortere grens.
 */
export const FEED_URL = "https://api.delijn.be/gtfs/v3/realtime?json=true&position=true&delay=true";
const VERS_MS = 15_000;
const FEED_LIMIET_MS = 8_000;
/** Zo lang mag een lezing uit de database duren; erna gaat de stand door zonder. */
const LEES_LIMIET_MS = 3_000;
/** De dienstregeling van de dag wijzigt zelden: vijf minuten in het geheugen. */
const DIENSTEN_MS = 5 * 60_000;

export type LiveAfhankelijk = {
  sleutel: () => string;
  haal: (url: string, init: RequestInit) => Promise<Response>;
  vloot: () => Promise<EigenVloot>;
  dagen: (dagen: readonly string[]) => Promise<Map<string, DagStand>>;
  nu: () => number;
  wacht: (ms: number) => Promise<void>;
  meld: (regel: string) => void;
  /** De regel met aantallen: geen storing, wel nuttig om bij te sturen. */
  tel: (regel: string) => void;
};

type Stand = Pick<LiveBussenAntwoord, "bussen" | "laatstGemeten"> & { op: number; telling: string };

/** Zo vaak hoogstens de regel met aantallen. */
const TEL_MS = 15 * 60_000;
type ZonderDienst = Reden | "geen leesbare rit" | "rit van een ander" | "geen zeker dagtype" | "geen uur" | "zelfde dienst twee keer";
/** Een bus met de reden waarom ze geen dienst heeft (null = ze heeft er een).
 *  `bezig` = haar rit loopt of is net gedaan, of we weten welke rit er nog volgt.
 *  `stil` = De Lijn geeft geen uren, en de dienst komt van het uur van nu. */
type Gekoppeld = { bus: LiveBus; waarom: ZonderDienst | null; bezig: boolean; stil: boolean };
const REDENEN: readonly ZonderDienst[] = [
  "rit van een ander", "geen zeker dagtype", "geen uur", "loop niet gekend", "niet in de planning", "bronnen spreken elkaar tegen",
  "meer dan één dienst", "te weinig bronnen", "rit voorbij", "zelfde dienst twee keer",
];

/** Alleen aantallen, nooit een busnummer, een loop, een dienst of een plaats. */
function telRegel(alle: readonly Gekoppeld[]): string {
  const aantal = (reden: ZonderDienst | null) => alle.filter((g) => g.waarom === reden).length;
  const zonder = REDENEN.flatMap((r) => (aantal(r) > 0 ? [`${aantal(r)} ${r}`] : []));
  return `Live voertuigen: ${alle.length} bussen, ${alle.length - aantal("geen leesbare rit")} met een leesbare rit, ${aantal(null)} met een dienst.`
    + (zonder.length > 0 ? ` Zonder dienst: ${zonder.join(", ")}.` : "");
}

const klok = (minuut: number) => formatHHMM(minuut, { wrap24: true });

/** De uren van elk deel van deze dienst met deze loop. */
const urenVan = (stand: DagStand, dienst: string, loop: string): Uren[] =>
  stand.diensten.filter((d) => d.nummer.trim() === dienst).flatMap((d) => d.delen)
    .filter((p) => p.loop === nummerSleutel(loop)).map((p) => ({ van: klok(p.begin), tot: klok(p.einde) }));

/** Eén bus zoals ze de server verlaat. Veld per veld opgebouwd: zo komt er
 *  nooit ongemerkt iets mee uit de feed, een voertuig of een dienst. */
function naarLiveBus(b: FeedBus, stand: DagStand | undefined, geschrapt: ReadonlySet<string>, voertuigen: EigenVloot["voertuigen"], nuMs: number): Gekoppeld {
  const eigenRit = b.code?.code === EIGEN_CODE ? b.code : null;
  const minuut = b.dag && b.gepland !== null ? klokMinuutOpDag(b.gepland, b.dag) : null;
  const nuMinuut = b.dag ? klokMinuutOpDag(nuMs, b.dag) : null;
  const gekoppeld = eigenRit && stand && minuut !== null ? koppel(stand, eigenRit.loop, eigenRit.rit, minuut, b.klaar ? nuMinuut : null) : null;
  // Geen uren van De Lijn: alleen de dienst, op het uur van nu. Rijdt een andere
  // bus haar rit, dan is het haar dienst niet.
  const stil = eigenRit && stand && minuut === null && nuMinuut !== null && !b.vanAndere ? dienstOpNu(stand, eigenRit.loop, nuMinuut) : null;
  const waarom: ZonderDienst | null = gekoppeld ? gekoppeld.waarom : stil ? null
    : !b.code ? "geen leesbare rit" : !eigenRit ? "rit van een ander" : b.dag && !stand ? "geen zeker dagtype" : "geen uur";
  const dienst = gekoppeld ? gekoppeld.dienst : stil;
  const rit = gekoppeld?.rit ?? null;
  // Is de volgende geschrapt, dan weten we niet welke dan wel komt.
  const straks = gekoppeld?.volgende ?? null;
  const volgende = straks && !geschrapt.has(ritVanDag(b.dag!, straks.loop, straks.rit)) ? straks : null;
  const wachtTot = b.wachtTotMs !== null && b.dag ? klokMinuutOpDag(b.wachtTotMs, b.dag) : null;
  const vertrektOm = wachtTot ?? (rit && nuMinuut !== null && nuMinuut < rit.begin ? rit.begin : null);
  const bus: LiveBus = {
    bus: b.bus,
    dag: b.dag,
    lat: b.lat,
    lon: b.lon,
    richting: b.richting,
    gemeten: new Date(b.gemetenMs).toISOString(),
    loop: eigenRit?.loop ?? null,
    dienst,
    van: rit?.van ?? null,
    naar: rit?.naar ?? null,
    vertrek: rit ? klok(rit.begin) : null,
    aankomst: rit ? klok(rit.einde) : null,
    vertraging: b.vertragingS === null ? null : Math.trunc(b.vertragingS / 60) || 0,
    vertrektOm: vertrektOm === null ? null : klok(vertrektOm),
    volgende: volgende ? { vertrek: klok(volgende.begin), naar: volgende.naar } : null,
    laatsteRit: gekoppeld?.laatste ?? false,
    rit: eigenRit?.rit ?? null,
    lijn: rit?.lijn ?? null,
    dienstUren: stand && dienst && eigenRit ? urenVan(stand, dienst, eigenRit.loop) : [],
    voertuig: voertuigen.get(b.bus) ?? null,
  };
  const langKlaar = minuut === null || (b.klaar && nuMinuut !== null && nuMinuut > minuut + RIT_OUD_MIN);
  return { bus, waarom, bezig: bus.vertrek !== null || !langKlaar, stil: stil !== null };
}

/** Een dienst en een loop rijden met één bus. Staan ze bij twee bussen (een
 *  wissel van bus, of een bus die nog op haar vorige rit aangemeld is), dan weten
 *  we niet welke van de twee verder rijdt. Een bus waarvan de rit lang voorbij is
 *  telt daarbij niet mee: die neemt niets weg bij de bus die rijdt.
 *
 *  Rijdt er een andere bus op haar loop, dan krijgt een bus zonder uren geen
 *  dienst, ook als die andere er zelf geen heeft. */
function elkEenKeer(alle: Gekoppeld[]): Gekoppeld[] {
  const keren = new Map<string, number>();
  const sleutels = (b: LiveBus) => ({ dienst: b.dienst && `${b.dag}|d${b.dienst}`, loop: b.loop && `${b.dag}|l${b.loop}` });
  const tel = (s: string) => keren.set(s, (keren.get(s) ?? 0) + 1);
  for (const { bus, bezig } of alle) for (const s of Object.values(sleutels(bus))) if (s) tel(`${bezig ? "bezig" : "klaar"}|${s}`);
  return alle.map(({ bus, waarom, bezig, stil }) => {
    const { dienst, loop } = sleutels(bus);
    const aantal = (soort: string, s: string | null) => keren.get(`${soort}|${s}`) ?? 0;
    const dubbel = (s: string | null) => (bezig ? aantal("bezig", s) > 1 : aantal("bezig", s) > 0 || aantal("klaar", s) > 1);
    const weg = dubbel(dienst) || (stil && aantal("bezig", loop) > 0);
    return {
      bezig,
      stil,
      bus: { ...bus, ...(weg ? { dienst: null, dienstUren: [] } : {}), ...(dubbel(loop) ? { volgende: null, laatsteRit: false } : {}) },
      waarom: !weg ? waarom : stil ? "geen uur" : "zelfde dienst twee keer",
    };
  });
}

/** Een lezing die vijf minuten in het geheugen blijft; een fout nooit. Wat later
 *  begon wint: een lezing die bleef hangen zet geen nieuwere terug. */
function onthoud<T>(nu: () => number) {
  let bewaard: { sleutel: string; op: number; waarde: T } | null = null;
  return async (sleutel: string, lees: () => Promise<T>): Promise<T> => {
    if (bewaard && bewaard.sleutel === sleutel && nu() - bewaard.op < DIENSTEN_MS) return bewaard.waarde;
    const op = nu();
    const waarde = await lees();
    if (!bewaard || op >= bewaard.op) bewaard = { sleutel, op, waarde };
    return waarde;
  };
}

/** Wat er in een logregel mag staan. Nooit de tekst van de fout: die kan het
 *  verzoek met de sleutel herhalen. */
const soortFout = (err: unknown) => (err instanceof FeedFout ? err.message : String((err as { name?: unknown })?.name ?? "fout"));
class FeedFout extends Error {}

export function maakLiveBussen(deps: LiveAfhankelijk) {
  let laatste: Stand | null = null;
  let onderweg: Promise<void> | null = null;
  let mislukt = false;
  let poging = -Infinity;
  let dienstenGemeld = false;
  let geteld = -Infinity;
  const vlootGeheugen = onthoud<EigenVloot>(deps.nu);
  const dagenGeheugen = onthoud<Map<string, DagStand>>(deps.nu);

  /** Een lezing die blijft hangen telt als mislukt: anders wacht elke lezer mee. */
  const opTijd = <T,>(lezing: Promise<T>): Promise<T> =>
    Promise.race([lezing, deps.wacht(LEES_LIMIET_MS).then((): never => { throw new FeedFout("te traag"); })]);

  const haalFeed = async (): Promise<unknown> => {
    const res = await deps.haal(FEED_URL, {
      headers: { "Ocp-Apim-Subscription-Key": deps.sleutel(), Accept: "application/json" },
      signal: AbortSignal.timeout(FEED_LIMIET_MS),
      redirect: "error",
    });
    if (!res.ok) throw new FeedFout(`status ${res.status}`);
    return res.json();
  };

  const leesStand = async (): Promise<Stand> => {
    const [feed, vloot] = await Promise.all([
      haalFeed(),
      // Zonder de lijst van de voertuigen blijven de bussen met onze ritcode over.
      opTijd(vlootGeheugen("vloot", deps.vloot)).catch((): EigenVloot => ({ nummers: new Set(), voertuigen: new Map() })),
    ]);
    const nuMs = deps.nu();
    const eigen = eigenBussen(feed, vloot.nummers, nuMs);
    // Geen verse plaats is iets anders dan geen bus: het scherm zegt dan van wanneer de laatste is.
    const jongste = eigen.length === 0 ? jongstePlaats(feed, vloot.nummers, nuMs) : null;
    // Alleen de dienstdagen die nu kunnen lopen: vandaag, en gisteren voor de
    // ritten na middernacht.
    const vandaag = brusselsDay(new Date(nuMs).toISOString());
    const dagen = [dagVoor(vandaag), vandaag];
    const stand = await opTijd(dagenGeheugen(dagen.join(), () => deps.dagen(dagen))).then(
      (m) => { dienstenGemeld = false; return m; },
      (err) => {
        // Zonder zekerheid over de dag geen enkele dienst, wel de bussen.
        if (!dienstenGemeld) deps.meld(`Live voertuigen: de diensten van de dag niet gelezen (${soortFout(err)}).`);
        dienstenGemeld = true;
        return new Map<string, DagStand>();
      },
    );
    const geschrapt = geschrapteRitten(feed);
    const gekoppeld = elkEenKeer(eigen.map((b) => naarLiveBus(b, b.dag ? stand.get(b.dag) : undefined, geschrapt, vloot.voertuigen, nuMs)));
    const bussen = gekoppeld.map((g) => g.bus);
    return { op: nuMs, bussen, telling: telRegel(gekoppeld), ...(jongste === null ? {} : { laatstGemeten: new Date(jongste).toISOString() }) };
  };

  const ververs = (): Promise<void> => {
    poging = deps.nu();
    const mijn: Promise<void> = leesStand()
      .then((s) => {
        if (!laatste || s.op >= laatste.op) laatste = s;
        mislukt = false;
        if (s.op - geteld < TEL_MS) return;
        geteld = s.op;
        deps.tel(s.telling);
      }, (err) => {
        // Een poging die intussen vervangen is zegt niets meer.
        if (onderweg !== mijn) return;
        // Eén regel per storing, niet één per poging.
        if (!mislukt) deps.meld(`Live voertuigen: geen antwoord van De Lijn (${soortFout(err)}).`);
        mislukt = true;
      })
      .finally(() => { if (onderweg === mijn) onderweg = null; });
    onderweg = mijn;
    return mijn;
  };

  return async (): Promise<LiveBussenAntwoord> => {
    const antwoord = (staat: LiveBussenAntwoord["staat"], s: Stand | null): LiveBussenAntwoord => ({
      staat,
      nu: new Date(deps.nu()).toISOString(),
      opgehaald: s ? new Date(s.op).toISOString() : null,
      bussen: s?.bussen ?? [],
      ...(s?.laatstGemeten ? { laatstGemeten: s.laatstGemeten } : {}),
      zonderPlaats: [],
    });
    if (!deps.sleutel()) return antwoord("niet_gekoppeld", null);
    const leeftijd = () => (laatste ? deps.nu() - laatste.op : Infinity);
    if (leeftijd() >= VERS_MS) {
      const pasGeprobeerd = deps.nu() - poging < VERS_MS;
      if (onderweg && pasGeprobeerd) {
        if (!mislukt && leeftijd() >= STAND_OUD_MS) await onderweg;
      } else if (!mislukt || !pasGeprobeerd) {
        // Na een mislukte poging even geen nieuwe, hoeveel mensen er ook kijken.
        await ververs();
      }
    }
    if (leeftijd() >= STAND_WEG_MS) laatste = null;
    if (!laatste) return antwoord("geen_antwoord", null);
    return antwoord(leeftijd() < STAND_OUD_MS ? "vers" : "oud", laatste);
  };
}

export const liveBussen = maakLiveBussen({
  sleutel: () => String(process.env.DELIJN_REALTIME_KEY ?? "").trim(),
  haal: (url, init) => fetch(url, init),
  vloot: leesVloot,
  dagen: leesDagen,
  nu: () => Date.now(),
  wacht: (ms) => new Promise((klaar) => { setTimeout(klaar, ms).unref?.(); }),
  meld: (regel) => console.warn(regel),
  tel: (regel) => console.info(regel),
});
