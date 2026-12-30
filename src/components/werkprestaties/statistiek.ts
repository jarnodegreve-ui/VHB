import type { WerkKeuze, WerkTelling } from '../../../shared/werkTelling';
import { MONTH_NAMES, formatDagMaand } from '../../lib/format';
import { urenMetEenheid, type WerkRapport } from '../../lib/techniek';

/** Wat het tabblad Statistiek onthoudt zolang het scherm open staat. */
export type StatistiekStand = {
  jaar: number;
  keuze: WerkKeuze;
  rapport: WerkRapport | null;
  /** Wanneer de vraag van dit rapport vertrok: een ouder antwoord dat later aankomt, telt niet meer. */
  om: number;
};

/** Uren in een grafiek of lijst: heel vanaf 10, daaronder één cijfer na de komma. De tabel geeft ze op twee. */
export const kortUren = (n: number) => urenMetEenheid(n >= 10 ? Math.round(n) : Math.round(n * 10) / 10);
/** Aandeel in hele procenten; klein maar niet niets is "<1 %". */
export const aandeel = (deel: number, geheel: number) => (deel > 0 && deel / geheel < 0.01 ? '<1 %' : `${Math.round((deel / (geheel || 1)) * 100)} %`);
/** Lengte van een balk; een klein beetje blijft zichtbaar. */
export const balkMaat = (uren: number, top: number) => (uren > 0 ? `max(2px, ${(uren / top) * 100}%)` : '0');
export const maandNaam = (m: number) => MONTH_NAMES[m].toLowerCase();
/** De maand die nu loopt; 12 = het jaar is voorbij, dus geen enkele maand moet nog komen. */
export const lopendeMaand = (t: WerkTelling) => (t.totMet ? Number(t.totMet.slice(0, 2)) - 1 : 12);

/** Wat er achter de naam van een maand komt. Vorig jaar staat er per hele maand, dus bij de lopende maand zegt de tekst dat. */
export const maandRegel = (t: WerkTelling, m: number, uren: number, toen: number) => {
  const nu = lopendeMaand(t);
  return (m > nu ? ' moet nog komen' : `${m === nu ? ' tot en met vandaag' : ''}: ${kortUren(uren)}`)
    + (t.vorig.length ? `, vorig jaar ${m === nu ? 'in de hele maand ' : ''}${kortUren(toen)}` : '');
};

/** "2025", "2025 t/m 30 dec", "mei 2025" of "1 t/m 30 dec 2025": waarmee het gekozen cijfer vergeleken wordt. */
export const vergelijkPeriode = (t: WerkTelling, jaar: number, maand?: number) => {
  const grens = t.totMet && formatDagMaand(`${jaar}-${t.totMet}`);
  if (maand === undefined) return grens ? `${jaar} t/m ${grens}` : String(jaar);
  return grens && maand === lopendeMaand(t) ? `1 t/m ${grens} ${jaar}` : `${maandNaam(maand)} ${jaar}`;
};

/** Het verschil met vorig jaar, of waarom er geen percentage is. */
export const verschilTekst = (t: WerkTelling, jaar: number, nu: number, toen: number, maand?: number) => {
  if (maand !== undefined && maand > lopendeMaand(t)) return `${maandNaam(maand)} moet nog komen`;
  const periode = vergelijkPeriode(t, jaar - 1, maand);
  if (toen <= 0) return `geen uren in ${periode}`;
  const pct = Math.round(((nu - toen) / toen) * 100);
  return `${pct > 0 ? '+' : pct < 0 ? '−' : '±'}${Math.abs(pct)} % tegenover ${periode}`;
};
