/**
 * De telling achter *Werkprestaties › Statistiek*: de server telt
 * (`maakWerkRapport`), het scherm filtert (`rekenWerk`). Eén bestand, zodat
 * beide kanten dezelfde afspraken lezen. Los van shared/techniek.ts: dat laden
 * ook de schermen van de chauffeurs, en dit hoort alleen bij dat ene tabblad.
 *
 * Afspraken:
 * - een bus en een technieker tellen op hun id, nooit op hun naam. Dragen er
 *   twee dezelfde naam, dan krijgt elk er het busnummer of het nummer bij;
 * - een lopend jaar vergelijkt met dezelfde periode van vorig jaar: tot en met
 *   dezelfde kalenderdag. Die grens zit in elke rij (`binnen`), zodat ze ook
 *   klopt na een filter. 29 februari telt mee zodra de grens 29/02 of later is;
 * - werk met een datum na vandaag telt mee in het totaal (zoals altijd), maar
 *   niet in de vergelijking.
 */
import { voertuigNaam } from './techniek.js';

/** Eén vakje: de uren van één maand, bus, technieker en soort werk samen. */
export type TelRij = [
  /** 0 = januari. */
  maand: number,
  /** Plaats in `bussen`; -1 = garage of algemeen werk. */
  bus: number,
  /** Plaats in `techniekers`. */
  wie: number,
  soort: string,
  /** De laatste dag van de maand waarop dit werk gebeurde. */
  dag: number,
  uren: number,
  aantal: number,
  /** 1 = telt mee in de vergelijking tussen de twee jaren. */
  binnen: 0 | 1,
];

type MetNaam = { id: string; label: string };
export type WerkTelling = {
  /** Vandaag in Brussel, volgens de server. */
  vandaag: string;
  /** Lopend jaar: de vergelijking loopt tot en met deze dag ('MM-DD'). Null = twee hele jaren. */
  totMet: string | null;
  bussen: MetNaam[];
  techniekers: MetNaam[];
  dit: TelRij[];
  vorig: TelRij[];
};

export type KruisRij = { label: string; uren: number; aantal: number; perKwartaal: number[] };
export type WerkRapport = {
  jaar: number;
  totaalUren: number;
  aantal: number;
  perBus: KruisRij[];
  perMecanicien: KruisRij[];
  perWerkcode: Array<{ werkcode: string; uren: number; aantal: number }>;
  telling: WerkTelling;
};

type Werk = { datum: string; vehicleId?: string | null; busnr?: string | null; kortNr?: number | null; mecanicienId: string; werkcode: string; werkuren: number };

export const ZONDER_BUS = 'Garage / algemeen';
const rond = (n: number) => Math.round(n * 100) / 100;
const maandVan = (w: Werk) => Number(w.datum.slice(5, 7)) - 1;

/** De naam per id. Een naam die twee keer voorkomt, krijgt het eigen nummer erbij. */
const namenVan = (werken: Werk[], van: (w: Werk) => { id: string; label: string; eigen: string } | null): MetNaam[] => {
  const perId = new Map<string, { id: string; label: string; eigen: string }>();
  for (const w of werken) { const n = van(w); if (n && !perId.has(n.id)) perId.set(n.id, n); }
  const alle = [...perId.values()];
  return alle.map(({ id, label, eigen }) => ({ id, label: alle.some((a) => a.id !== id && a.label === label) ? `${label} (${eigen})` : label }));
};

/**
 * Het jaarrapport uit de rijen van dit jaar en die van vorig jaar. De velden
 * naast `telling` zijn die van vóór de statistiek: de tabellen onderaan lezen
 * ze, en een tabblad dat nog open stond ook.
 */
export function maakWerkRapport({ jaar, vandaag, dit, vorig, naamVan }: {
  jaar: number;
  vandaag: string;
  dit: Werk[];
  vorig: Werk[];
  naamVan: (mecanicienId: string) => string | undefined;
}): WerkRapport {
  const totMet = vandaag.slice(0, 4) === String(jaar) ? vandaag.slice(5) : null;
  const samen = [...dit, ...vorig];
  const bussen = namenVan(samen, (w) => (w.vehicleId ? { id: w.vehicleId, label: voertuigNaam({ busnr: w.busnr ?? w.vehicleId, kortNr: w.kortNr }), eigen: w.busnr ?? w.vehicleId } : null));
  const techniekers = namenVan(samen, (w) => ({ id: w.mecanicienId, label: naamVan(w.mecanicienId) ?? w.mecanicienId, eigen: w.mecanicienId }));
  const plaats = (lijst: MetNaam[]) => new Map(lijst.map((x, i) => [x.id, i]));
  const busPlaats = plaats(bussen);
  const wiePlaats = plaats(techniekers);
  const busVan = (w: Werk) => (w.vehicleId ? busPlaats.get(w.vehicleId)! : -1);

  const tel = (werken: Werk[]): TelRij[] => {
    const vakjes = new Map<string, TelRij>();
    for (const w of werken) {
      const binnen = totMet === null || w.datum.slice(5, 10) <= totMet ? 1 : 0;
      const plek = [maandVan(w), busVan(w), wiePlaats.get(w.mecanicienId)!, w.werkcode] as const;
      const sleutel = [...plek, binnen].join('|');
      const vak = vakjes.get(sleutel) ?? [...plek, 0, 0, 0, binnen];
      vak[4] = Math.max(vak[4], Number(w.datum.slice(8, 10)));
      vak[5] += w.werkuren;
      vak[6] += 1;
      vakjes.set(sleutel, vak);
    }
    return [...vakjes.values()].map((v) => { v[5] = rond(v[5]); return v; });
  };

  const kruis = (plek: (w: Werk) => number, label: (plek: number) => string): KruisRij[] => {
    const rijen = new Map<number, KruisRij>();
    for (const w of dit) {
      const p = plek(w);
      const r = rijen.get(p) ?? { label: label(p), uren: 0, aantal: 0, perKwartaal: [0, 0, 0, 0] };
      r.uren += w.werkuren;
      r.aantal += 1;
      r.perKwartaal[Math.floor(maandVan(w) / 3)] += w.werkuren;
      rijen.set(p, r);
    }
    return [...rijen.values()].map((r) => ({ ...r, uren: rond(r.uren), perKwartaal: r.perKwartaal.map(rond) })).sort((a, b) => b.uren - a.uren);
  };

  const perCode = new Map<string, { werkcode: string; uren: number; aantal: number }>();
  for (const w of dit) {
    const c = perCode.get(w.werkcode) ?? { werkcode: w.werkcode, uren: 0, aantal: 0 };
    c.uren += w.werkuren;
    c.aantal += 1;
    perCode.set(w.werkcode, c);
  }

  return {
    jaar,
    totaalUren: rond(dit.reduce((s, w) => s + w.werkuren, 0)),
    aantal: dit.length,
    perBus: kruis(busVan, (p) => bussen[p]?.label ?? ZONDER_BUS),
    perMecanicien: kruis((w) => wiePlaats.get(w.mecanicienId)!, (p) => techniekers[p].label),
    perWerkcode: [...perCode.values()].map((c) => ({ ...c, uren: rond(c.uren) })).sort((a, b) => b.uren - a.uren),
    telling: { vandaag, totMet, bussen, techniekers, dit: tel(dit), vorig: tel(vorig) },
  };
}

// ---- Het scherm: filteren zonder nieuwe vraag ----

/** Wat er gekozen is; een veld dat ontbreekt, filtert niet. */
export type WerkKeuze = { maand?: number; bus?: string; wie?: string; soort?: string };
export type Rang = { id: string; label: string; uren: number };
export type BusRij = Rang & {
  /** Vorig jaar, in dezelfde periode als dit jaar. */
  toen: number;
  /** Per maand, los van de gekozen maand. */
  maanden: number[];
  maandenToen: number[];
};

type Vak = { maand: number; bus: string | null; wie: string; soort: string; dag: number; uren: number; aantal: number; binnen: boolean };

/**
 * Alle cijfers van het tabblad voor één keuze. Een lijst volgt de keuzes van de
 * andere lijsten, niet die van zichzelf: wie een bus kiest, ziet de andere
 * bussen nog staan en kan er meteen een andere kiezen.
 */
export function rekenWerk(t: WerkTelling, keuze: WerkKeuze) {
  const uitpakken = (rijen: TelRij[]): Vak[] => rijen.map(([maand, bus, wie, soort, dag, uren, aantal, binnen]) => ({
    maand, bus: t.bussen[bus]?.id ?? null, wie: t.techniekers[wie].id, soort, dag, uren, aantal, binnen: binnen === 1,
  }));
  const dit = uitpakken(t.dit);
  const vorig = uitpakken(t.vorig);
  const past = (v: Vak, ...zonder: Array<keyof WerkKeuze>) =>
    (['maand', 'bus', 'wie', 'soort'] as const).every((k) => zonder.includes(k) || keuze[k] === undefined || v[k] === keuze[k]);
  const som = (vakken: Vak[]) => rond(vakken.reduce((s, v) => s + v.uren, 0));
  const tel = (vakken: Vak[]) => vakken.reduce((s, v) => s + v.aantal, 0);
  const perMaand = (vakken: Vak[]) => Array.from({ length: 12 }, (_, m) => som(vakken.filter((v) => v.maand === m)));
  const opUren = (a: Rang, b: Rang) => b.uren - a.uren || a.label.localeCompare(b.label, 'nl', { numeric: true });

  const gekozen = dit.filter((v) => past(v));
  const inPeriode = gekozen.filter((v) => v.binnen);

  const bussen: BusRij[] = t.bussen.map(({ id, label }) => {
    const nu = dit.filter((v) => v.bus === id && past(v, 'bus', 'maand'));
    const toen = vorig.filter((v) => v.bus === id && past(v, 'bus', 'maand'));
    return {
      id, label,
      uren: som(nu.filter((v) => past(v, 'bus'))),
      toen: som(toen.filter((v) => v.binnen && past(v, 'bus'))),
      maanden: perMaand(nu),
      maandenToen: perMaand(toen),
    };
  }).filter((b) => b.uren > 0 || b.id === keuze.bus).sort(opUren);

  const rang = (veld: 'wie' | 'soort', labelVan: (id: string) => string): Rang[] => {
    const eigen = dit.filter((v) => past(v, veld));
    return [...new Set([...eigen.map((v) => v[veld]), ...(keuze[veld] === undefined ? [] : [keuze[veld]])])]
      .map((id) => ({ id, label: labelVan(id), uren: som(eigen.filter((v) => v[veld] === id)) })).sort(opUren);
  };

  // Het laatste werk en de vaakste soort: wat de tegels tonen bij één bus.
  const laatste = inPeriode.reduce<Vak | null>((b, v) => (!b || v.maand > b.maand || (v.maand === b.maand && v.dag > b.dag) ? v : b), null);
  const vaakst = [...new Set(gekozen.map((v) => v.soort))]
    .map((soort) => ({ soort, aantal: tel(gekozen.filter((v) => v.soort === soort)) })).sort((a, b) => b.aantal - a.aantal)[0] ?? null;

  return {
    uren: som(gekozen),
    aantal: tel(gekozen),
    /** De vergelijking: beide jaren in dezelfde periode. */
    vergelijk: { nu: som(inPeriode), toen: som(vorig.filter((v) => v.binnen && past(v))) },
    zonderBus: som(gekozen.filter((v) => v.bus === null)),
    maanden: perMaand(dit.filter((v) => past(v, 'maand'))),
    maandenToen: perMaand(vorig.filter((v) => past(v, 'maand'))),
    bussen,
    techniekers: rang('wie', (id) => t.techniekers.find((x) => x.id === id)?.label ?? id),
    soorten: rang('soort', (id) => id),
    laatste: laatste && { maand: laatste.maand, dag: laatste.dag, soorten: [...new Set(inPeriode.filter((v) => v.maand === laatste.maand && v.dag === laatste.dag).map((v) => v.soort))] },
    vaakst,
  };
}
export type WerkCijfers = ReturnType<typeof rekenWerk>;
