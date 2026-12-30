import { zekerVoertuig } from '../../shared/liveBussen';
import type { Defect, Vehicle, VehicleExpiry } from '../../shared/schemas/techniek';
import { formatShortDay } from './format';
import { laadDefecten, laadVoertuigen, laadVoertuigVervaldata } from './techniek';
import { dagenTotVerval, vervalToon } from './verval';

/**
 * De open defecten en de keuring van een bus op Live voertuigen (Jarno 30-12).
 * Ze staan niet in `/api/live-bussen` maar komen uit de routes die er al waren,
 * op het moment dat iemand een bus openklapt. Wat hier niet genoemd wordt gaat
 * het scherm niet in: geen nummerplaat, en nooit wie een defect meldde.
 */

/** Wie de tegels krijgt. Apart van wie het scherm ziet: gaat dat later open voor
 *  de chauffeurs, dan blijven de defecten van planner en admin. */
export const BUS_TECHNIEK_ROLLEN = ['planner', 'admin'] as const;

export type BusDefect = Pick<Defect, 'id' | 'werktype' | 'omschrijving' | 'gemeldOp'>;
/** `id` is het voertuig, `keuring` de dag waarop ze vervalt (null = geen datum bekend). */
export type BusTechniek = { id: string; keuring: string | null; defecten: BusDefect[] };

/** Zo lang geldt een antwoord: het scherm ververst elke 20 seconden, een keuring niet. */
export const TECHNIEK_VERS_MS = 5 * 60_000;
export type TechniekGeheugen = Map<string, { belofte: Promise<unknown>; op: number }>;

const onthoud = <T>(geheugen: TechniekGeheugen, sleutel: string, vraag: () => Promise<T>): Promise<T> => {
  const vorig = geheugen.get(sleutel);
  if (vorig && Date.now() - vorig.op < TECHNIEK_VERS_MS) return vorig.belofte as Promise<T>;
  const belofte = vraag();
  geheugen.set(sleutel, { belofte, op: Date.now() });
  // Een fout telt niet als antwoord: de volgende vraag gaat weer naar de server.
  belofte.catch(() => { if (geheugen.get(sleutel)?.belofte === belofte) geheugen.delete(sleutel); });
  return belofte;
};

const kort = ({ id, busnr, categorie, status }: Vehicle) => ({ id, busnr, categorie, status });
const keuringen = (rijen: readonly VehicleExpiry[]) => new Map(rijen.filter((r) => r.soort === 'keuring').map((r) => [r.vehicleId, r.validUntil]));
const open = (rijen: readonly Defect[], vehicleId: string): BusDefect[] => rijen
  .filter((d) => d.status === 'open' && d.vehicleId === vehicleId)
  .map(({ id, werktype, omschrijving, gemeldOp }) => ({ id, werktype, omschrijving, gemeldOp }));

/** Null = we weten niet zeker welk voertuig dit is, en tonen dus niets. Mislukt een lezing, dan gooit ze. */
export async function laadBusTechniek(geheugen: TechniekGeheugen, busnr: string): Promise<BusTechniek | null> {
  const voertuig = zekerVoertuig(await onthoud(geheugen, 'voertuigen', async () => (await laadVoertuigen()).map(kort)), busnr);
  if (!voertuig) return null;
  const { id } = voertuig;
  const [vervalt, defecten] = await Promise.all([
    onthoud(geheugen, 'keuringen', async () => keuringen(await laadVoertuigVervaldata())),
    onthoud(geheugen, `defecten ${id}`, async () => open(await laadDefecten({ status: 'open', vehicleId: id }), id)),
  ]);
  return { id, keuring: vervalt.get(id) ?? null, defecten };
}

/** De keuring in woorden, met dezelfde termijnen als Voertuigen en Vervaldata. */
export function keuringStand(datum: string | null, vandaag: string) {
  if (!datum) return { tekst: 'geen datum', toon: 'slate' } as const;
  const dagen = dagenTotVerval(datum, vandaag);
  const toon = vervalToon(dagen);
  if (toon === 'emerald') return { tekst: 'In orde', toon };
  if (dagen < 0) return { tekst: `vervallen sinds ${formatShortDay(datum, datum.slice(0, 4) !== vandaag.slice(0, 4))}`, toon };
  return { tekst: dagen === 0 ? 'vervalt vandaag' : `vervalt ${formatShortDay(datum)}`, toon };
}
