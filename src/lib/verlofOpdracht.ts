import type { LeaveRequest } from '../types';

/**
 * Eén aanvraag of ziekmelding wijzigen en de rest laten staan (23-12-2026).
 * `saveLeave` geeft de opdracht de lijst zoals de server ze nu heeft en bewaart
 * wat eruit komt. `null` betekent dat er iets anders staat dan op het scherm en dat
 * de planning dat eerst hoort te zien: dan wordt er niets bewaard.
 *
 * Voor planner en admin: voor hen verwijdert de server wat in de lijst
 * ontbreekt. Een chauffeur bewaart nog altijd de lijst van het scherm.
 */
export type VerlofOpdracht = (vers: LeaveRequest[]) => LeaveRequest[] | null;

/** Wat iemand aan een aanvraag kan wijzigen. Beslismoment en reden horen bij de
 *  status, en het moment van aanmaken zet de server zelf. */
const VELDEN = ['status', 'startDate', 'endDate', 'type', 'comment'] as const;

/** Nog dezelfde versie? Een lege toelichting komt van de server terug als geen toelichting. */
const zelfde = (a: LeaveRequest, b: LeaveRequest) =>
  a.id === b.id && VELDEN.every((veld) => (a[veld] ?? '') === (b[veld] ?? ''));

/** Staat er voor deze persoon op deze dagen nog iets dat het scherm niet zo toonde?
 *  Een collega legde net hetzelfde vast, keurde het goed of verzette het, of het
 *  antwoord op een eerste klik ging verloren. Wat al zo op het scherm stond, telt
 *  niet: dat zag de planning al. Bij "Ongedaan maken" is dat het scherm van vóór het
 *  verwijderen: voerde een collega hetzelfde intussen opnieuw in, dan komt het er
 *  niet dubbel te staan. */
const nietGezien = (aanvraag: LeaveRequest, vers: LeaveRequest[], opHetScherm: LeaveRequest[]) =>
  vers.some((r) => r.userId === aanvraag.userId && r.startDate <= aanvraag.endDate && aanvraag.startDate <= r.endDate
    && !opHetScherm.some((s) => zelfde(s, r)));

/** `gezien` is de aanvraag zoals ze op het scherm stond. */
export const haalWeg = (gezien: LeaveRequest): VerlofOpdracht => (vers) =>
  vers.some((r) => zelfde(r, gezien)) ? vers.filter((r) => r.id !== gezien.id) : null;

/** Een andere einddatum. Korter maken zet nooit iets dubbel: dan telt alleen de melding zelf. */
export const zetEinde = (gezien: LeaveRequest, endDate: string, opHetScherm: LeaveRequest[]): VerlofOpdracht => (vers) =>
  vers.some((r) => zelfde(r, gezien)) && !(endDate > gezien.endDate && nietGezien({ ...gezien, endDate }, vers, opHetScherm))
    ? vers.map((r) => (r.id === gezien.id ? { ...r, endDate } : r))
    : null;

/** Vastleggen, of een verwijderde aanvraag terugzetten. Staat ze er al, dan geen tweede keer. */
export const voegToe = (aanvraag: LeaveRequest, opHetScherm: LeaveRequest[]): VerlofOpdracht => (vers) =>
  vers.some((r) => r.id === aanvraag.id) || nietGezien(aanvraag, vers, opHetScherm) ? null : [...vers, aanvraag];
