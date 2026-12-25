import type { CoverageOverride } from '../../lib/coverage';
import { formatDatumDMJ } from '../../lib/format';

/**
 * Twee uitzonderingen op dezelfde dag (14-12): de dekking neemt de eerste in
 * de bewaarde volgorde (`resolveDayTypeMetBron`), dus de regel met de laagste
 * index `i`. Dat is NIET de bovenste op het scherm, want de lijst hier staat
 * op datum. De regel die op een dag verliest zegt het zelf: Jarno voegde op
 * 14-12 een tweede uitzondering voor 17/12 toe onder een bestaande en zag
 * niets veranderen. De kalender-voorzet maakt zulke overlap ook met opzet (een
 * feestdag vóór zijn vakantieweek), daarom is het een rustige regel en geen
 * fout: opslaan blijft altijd mogelijk. Verlopen en onvolledige regels doen
 * niet mee.
 *
 * Gerekend per dag, zoals de dekking zelf (tegenlezing 14-12: met twee
 * eerdere regels op één dag noemde de eerste versie de verkeerde): op elke dag
 * van deze regel wint de eerst bewaarde eerdere regel die de dag dekt. Kiest
 * die dezelfde lijst, dan krijgt de dag wat deze regel zegt en valt er niets
 * te melden.
 *
 * Bewust hier en niet in een gedeelde module: het paneel is een eigen chunk
 * en mag niets uit de chunk van het scherm lezen.
 */
const ISO_DAG = /^\d{4}-\d{2}-\d{2}$/;
/** De dag na een ISO-datum; leeg als het geen datum is. */
const dagNa = (iso: string): string => {
  if (!ISO_DAG.test(iso)) return '';
  const d = new Date(`${iso}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return '';
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};
/** Een langere regel wordt niet per dag nagerekend: dan liever geen zin dan een halve. */
const VOORRANG_MAX_DAGEN = 400;

export function voorrangVoor(
  o: CoverageOverride,
  i: number,
  alle: ReadonlyArray<{ o: CoverageOverride; i: number; verlopen: boolean }>,
): string {
  if (!o.from || !o.to || !o.dayType || o.to < o.from) return '';
  // De eerder bewaarde regels die deze raken, in de bewaarde volgorde. Een
  // omgekeerde periode telt zoals de dekking ze leest (`parseOverrides` in
  // shared/coverageGaps.ts draait ze om).
  const eerder = alle
    .filter((x) => x.i < i && !x.verlopen && x.o.from && x.o.to && x.o.dayType)
    .map((x) => ({ i: x.i, van: x.o.from <= x.o.to ? x.o.from : x.o.to, tot: x.o.from <= x.o.to ? x.o.to : x.o.from, dayType: x.o.dayType }))
    .filter((x) => x.van <= o.to && o.from <= x.tot)
    .sort((a, b) => a.i - b.i);
  if (eerder.length === 0) return '';
  const stukken: Array<{ van: string; tot: string; dayType: string }> = [];
  let overal = true;
  let dag = o.from;
  for (let n = 0; dag && dag <= o.to && n < VOORRANG_MAX_DAGEN; n += 1, dag = dagNa(dag)) {
    const wint = eerder.find((x) => x.van <= dag && dag <= x.tot);
    if (!wint || wint.dayType === o.dayType) { overal = false; continue; }
    const vorig = stukken[stukken.length - 1];
    if (vorig && vorig.dayType === wint.dayType && dagNa(vorig.tot) === dag) vorig.tot = dag;
    else stukken.push({ van: dag, tot: dag, dayType: wint.dayType });
  }
  // Niet tot de laatste dag geraakt (geen datum, of te lang): niets zeggen.
  if (!(dag > o.to) || stukken.length === 0) return '';
  const dagen = (b: { van: string; tot: string }) => (b.van === b.tot ? formatDatumDMJ(b.van) : `${formatDatumDMJ(b.van)} t/m ${formatDatumDMJ(b.tot)}`);
  // Wat te doen hangt af van wat de planner wil (de kalender-voorzet zet zo'n
  // regel soms met opzet): beide wegen noemen, geen van beide opleggen.
  const advies = ' Pas de eerdere aan of haal deze weg.';
  if (stukken.length === 1) {
    const zin = `op ${dagen(stukken[0])} gaat de eerder toegevoegde uitzondering naar “${stukken[0].dayType}” voor.`;
    return overal ? `Deze regel doet niets: ${zin}${advies}` : `O${zin.slice(1)}`;
  }
  const delen = stukken.map((b) => `${dagen(b)} (“${b.dayType}”)`);
  const reeks = `${delen.slice(0, -1).join(', ')} en ${delen[delen.length - 1]}`;
  return overal
    ? `Deze regel doet niets: eerder toegevoegde uitzonderingen gaan voor op ${reeks}.${advies}`
    : `Eerder toegevoegde uitzonderingen gaan voor op ${reeks}.`;
}
