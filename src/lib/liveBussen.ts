import type { Shift } from '../types';
import {
  LAAT_VANAF_MIN, STAND_OUD_MS, STAND_WEG_MS, nummerSleutel, plaatsLeeftijd, stiptheid, type LiveBus, type LiveBussenAntwoord,
} from '../../shared/liveBussen';
import { vandaagBrussel } from './brussel';
import { aantal, formatTijdstip, formatUur, metEenheid, tijdvak } from './format';

/**
 * Wat het scherm Live voertuigen uitrekent: zuiver, zonder React en zonder verzoek.
 * Leeftijden rekenen altijd met het uur van de server: een telefoon die
 * voorloopt zou elke bus als verouderd tonen.
 */

/** De beste van twee standen. Meer dan één server kan antwoorden, elk met een
 *  eigen stand: een oudere zou de bussen even terugzetten. En valt De Lijn
 *  weg, dan blijft de laatste stand staan zolang ze nog iets zegt. */
export function nieuwsteStand(vorig: LiveBussenAntwoord | null, nieuw: LiveBussenAntwoord): LiveBussenAntwoord {
  if (!vorig?.opgehaald || nieuw.staat === 'niet_gekoppeld') return nieuw;
  const houdVorig = nieuw.opgehaald ? nieuw.opgehaald < vorig.opgehaald : Date.parse(nieuw.nu) - Date.parse(vorig.opgehaald) < STAND_WEG_MS;
  return houdVorig ? { ...vorig, nu: nieuw.nu } : nieuw;
}

/** `oud` = er komt niets nieuws binnen, de laatste stand staat er nog. */
export type SchermStaat = 'niet_gekoppeld' | 'geen_antwoord' | 'oud' | 'vers';

export function schermStaat(stand: LiveBussenAntwoord, nuMs: number): SchermStaat {
  if (stand.staat === 'niet_gekoppeld') return 'niet_gekoppeld';
  const leeftijd = stand.opgehaald ? nuMs - Date.parse(stand.opgehaald) : Infinity;
  if (!(leeftijd < STAND_WEG_MS)) return 'geen_antwoord';
  return leeftijd < STAND_OUD_MS ? 'vers' : 'oud';
}

/** De bussen die nog op het scherm horen. Met een te oude plaats verdwijnt een bus helemaal. */
export const bussenInBeeld = (stand: LiveBussenAntwoord, nuMs: number): LiveBus[] =>
  stand.bussen.filter((b) => plaatsLeeftijd(b.gemeten, nuMs) !== 'weg');

/**
 * Staat er geen bus in beeld: van wanneer de jongste plaats is die we van onze
 * bussen hebben, "14:12" of met de dag erbij als dat niet vandaag was. Null als De
 * Lijn er geen enkele doorgaf: dan rijdt er niets. Een bus die pas op dit scherm te
 * oud werd telt ook, tot de server het zelf zegt.
 */
export function laatstePlaats(stand: LiveBussenAntwoord, nuMs: number): string | null {
  const jongste = [stand.laatstGemeten ?? '', ...stand.bussen.map((b) => b.gemeten)].sort().at(-1);
  if (!jongste) return null;
  const nu = new Date(nuMs);
  return vandaagBrussel(new Date(jongste)) === vandaagBrussel(nu) ? formatUur(jongste) : formatTijdstip(jongste, nu);
}

export type Eigen = 'dienst' | 'loop';

/**
 * Is dit de dienst of de loop van wie kijkt? Komt uit het eigen rooster dat al
 * op het toestel staat; de server zegt het niet. De dag is de dienstdag van de
 * rit: na middernacht telt nog het rooster van gisteren. Dezelfde loop bij een
 * andere dienst is "jouw loop": een collega rijdt er nu mee, jij straks of eerder.
 */
export function eigenRit(bus: LiveBus, mijnDiensten: readonly Pick<Shift, 'date' | 'line' | 'loopnr'>[]): Eigen | null {
  const vandaag = mijnDiensten.filter((s) => s.date === bus.dag);
  if (bus.dienst && vandaag.some((s) => nummerSleutel(s.line) === nummerSleutel(bus.dienst))) return 'dienst';
  if (bus.loop && vandaag.some((s) => nummerSleutel(s.loopnr) === nummerSleutel(bus.loop))) return 'loop';
  return null;
}

/**
 * De volgorde van de lijst: `voorop` (een bus die op de telefoon op de kaart
 * aangetikt is), de eigen dienst, de eigen loop, wat te laat is, en dan op
 * loop. Een bus zonder loop staat achteraan.
 */
export function sorteerBussen(bussen: readonly LiveBus[], eigen: (bus: LiveBus) => Eigen | null, voorop: string | null = null): LiveBus[] {
  const rang = (b: LiveBus) => {
    if (b.bus === voorop) return 0;
    const van = eigen(b);
    if (van) return van === 'dienst' ? 1 : 2;
    if (stiptheid(b.vertraging) === 'laat') return 3;
    return b.loop ? 4 : 5;
  };
  const nummer = (a: string | null, b: string | null) => (a ?? '').localeCompare(b ?? '', 'nl', { numeric: true });
  return bussen.map((b) => ({ b, r: rang(b) })).sort((x, y) => x.r - y.r || nummer(x.b.loop, y.b.loop) || nummer(x.b.bus, y.b.bus)).map(({ b }) => b);
}

/** "5 onderweg". Een bus zonder rit telt niet mee. Hoeveel er te laat zijn staat er niet bij (Jarno 30-12). */
export const tellingTekst = (bussen: readonly LiveBus[]): string => `${bussen.filter((b) => b.dag !== null).length} onderweg`;

/** "+6 min", "−2 min" of "op tijd"; null als De Lijn het niet zegt. */
export const vertragingTekst = (minuten: number | null): string | null =>
  minuten === null ? null : minuten === 0 ? 'op tijd' : metEenheid(`${minuten > 0 ? '+' : '−'}${Math.abs(minuten)}`, 'min');

/** Hoe lang geleden de bus haar plaats doorgaf, in hele minuten. */
export const minutenGeleden = (gemeten: string, nuMs: number): number => Math.max(0, Math.floor((nuMs - Date.parse(gemeten)) / 60_000));

/** Wat er bij een aangeklikte bus staat, als [naam, waarde]. Wat we niet weten
 *  staat er niet; een vorige server geeft de nieuwe velden nog niet mee. */
export const busGegevens = (b: LiveBus): [string, string][] =>
  ([
    ['Ritnummer', b.rit],
    ['Lijn', b.lijn],
    ['Deze rit', b.vertrek && b.aankomst && tijdvak(b.vertrek, b.aankomst)],
    ['Dienst rijdt', b.dienstUren?.map((u) => tijdvak(u.van, u.tot)).join(' en ')],
    ['Voertuig', b.voertuig],
    // De seconden zijn in elke tijdzone dezelfde.
    ['Plaats van', `${formatUur(b.gemeten)}:${b.gemeten.slice(17, 19)}`],
  ] as [string, string | null | undefined][]).filter((r): r is [string, string] => Boolean(r[1]));

const stiptheidUitgesproken = (b: LiveBus): string | null => {
  if (b.vertrektOm) return `vertrekt om ${b.vertrektOm}`;
  if (b.vertraging === null) return null;
  if (b.vertraging === 0) return 'op tijd';
  return `${aantal(Math.abs(b.vertraging), 'minuut', 'minuten')} te ${b.vertraging > 0 ? 'laat' : 'vroeg'}`;
};

/** De volledige naam van een bus op de kaart, voor wie een schermlezer gebruikt. */
export const busNaam = (b: LiveBus, nuMs: number): string =>
  [
    `Bus ${b.bus}`,
    b.van && b.naar ? `${b.van} naar ${b.naar}` : b.loop ? `loop ${b.loop}` : null,
    stiptheidUitgesproken(b),
    plaatsLeeftijd(b.gemeten, nuMs) === 'oud' ? `plaats van ${aantal(minutenGeleden(b.gemeten, nuMs), 'minuut', 'minuten')} geleden` : null,
  ].filter(Boolean).join(', ');

/** De vertraging bij het nummer op de kaart, alleen als ze telt. */
export const kaartVertraging = (minuten: number | null): string | null => (minuten !== null && minuten >= LAAT_VANAF_MIN ? `+${minuten}` : null);
