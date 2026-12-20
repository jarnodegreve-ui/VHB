/**
 * Controleer de nieuwe planning pas na de laatste ruil. Bij A → B → C
 * kan B onderweg twee diensten hebben. Alleen de eindverdeling telt.
 * Geen opslag, geen wijziging van de regels en geen beslissing over import.
 */
import { dienstOpBord, type BordCel } from '../../shared/bordBezetting.js';
import { dienstenOpDag, type VersieMetDiensten } from '../../shared/dienstregeling.js';
import type { DubbelTijdvak } from '../../shared/importDienstconflict.js';
import { normaliseerTijd } from '../../shared/tijdNotatie.js';
import { isTakeoverCode, nameIdIndex, sortedNameToken, toLookupToken } from './helpers.js';
import type { applySwapsToPlanningRows } from './storage.js';
import type { AppUser, CodeOpdracht, PlanningCodeRecord, PlanningMatrixRow, ShiftRecord } from './types.js';

type Dienst = { serviceNumber: string };
type Dag = { date: string; driverId: string };
type Kolom = { naam: string; code: string };
type Deel = Pick<ShiftRecord, 'id' | 'line' | 'startTime' | 'endTime' | 'loopnr'> & {
  bronChauffeur: string | null;
  kolommen: Kolom[];
};
type Controlepunt =
  | { soort: 'kolommen'; kolommen: Kolom[] }
  | { soort: 'dubbel-deel' | 'bron-ontbreekt'; delen: Deel[] }
  | { soort: 'schrijfwijze'; delen: Deel[]; ruilcodes: string[] }
  | { soort: 'codedienst' | 'zonder-uren' | 'onbekende-code' | 'onbekende-chauffeur'; kolom: Kolom };

export type ControleEindplanning = {
  conflicten: (Dag & { diensten: string[]; delen: Deel[]; codes?: CodeOpdracht[]; dubbeleTijdvakken?: DubbelTijdvak[] })[];
  teControleren: (Controlepunt & { date: string; driverId: string | null })[];
  bordverschillen: (Dag & { rooster: string[]; bord: string | null })[];
};

type Invoer = {
  /** Twee standen van dezelfde geselecteerde matrix. Bewaar vóór de ruilen
   * een kopie: applySwapsToPlanningRows wijzigt driverId ter plaatse. */
  voorRuilen: readonly Readonly<Pick<ShiftRecord, 'id' | 'driverId' | 'date' | 'line'>>[];
  naRuilen: readonly Readonly<ShiftRecord>[];
  /** Bestaande waarschuwingen uit dezelfde doorvoer. Een ruil kan een afwijkende code gebruiken. */
  nietToepasbaar: Readonly<ReturnType<typeof applySwapsToPlanningRows>['nietToepasbaar']>;
  rows: readonly Pick<PlanningMatrixRow, 'source_date' | 'assignments'>[];
  users: readonly Pick<AppUser, 'id' | 'name'>[];
  services: readonly Dienst[];
  versies?: readonly VersieMetDiensten<Dienst>[];
  planningCodes: readonly Pick<PlanningCodeRecord, 'code' | 'category'>[];
  /** De afzonderlijk berekende bordcellen van dezelfde selectie, per chauffeur en datum. */
  bord: Readonly<Record<string, Readonly<Record<string, BordCel>>>>;
};

const dagSleutel = (date: string, driverId: string) => `${date}:${driverId}`;

/** Het bord heeft maar één cel per chauffeur en kan dus een tweede
 * toewijzing verbergen. Bewaar alle ingevulde bronkolommen afzonderlijk. */
function leesKolommen(invoer: Invoer, punten: ControleEindplanning['teControleren']) {
  const namen = nameIdIndex([...invoer.users]);
  const diensten = dienstenOpDag(invoer.versies, invoer.services, d => toLookupToken(d.serviceNumber));
  const codes = new Map(invoer.planningCodes.map(c => [toLookupToken(c.code), c.category]));
  const kolommen = new Map<string, Kolom[]>();
  const zonderTijdregels = new Set<string>();
  const metRegels = new Set(invoer.voorRuilen.map(r => dagSleutel(r.date, r.driverId) + ':' + toLookupToken(r.line)));

  for (const { source_date: date, assignments } of invoer.rows) {
    const opDag = diensten.index(date);
    for (const [naam, code] of Object.entries(assignments)) {
      if (!code.trim()) continue;
      const kolom = { naam, code };
      // Bij een botsing op de gesorteerde naam weigert de opbouw ook een exacte match.
      const driverId = namen.get(sortedNameToken(naam));
      if (!driverId) {
        punten.push({ soort: 'onbekende-chauffeur', date, driverId: null, kolom });
        continue;
      }
      const sleutel = dagSleutel(date, driverId);
      const lijst = kolommen.get(sleutel) ?? [];
      lijst.push(kolom);
      kolommen.set(sleutel, lijst);
      if (lijst.length === 2) punten.push({ soort: 'kolommen', date, driverId, kolommen: lijst });

      const nummer = toLookupToken(code);
      const opdracht = sleutel + ':' + nummer;
      if (metRegels.has(opdracht)) continue;
      if (opDag.has(nummer)) {
        zonderTijdregels.add(opdracht);
        punten.push({ soort: 'zonder-uren', date, driverId, kolom });
      } else if (codes.get(nummer) === 'service') {
        // De kolom geeft alleen de herkomst. Bij overname van een codedienst
        // is de uiteindelijke ontvanger niet uit de tijdregels af te leiden.
        zonderTijdregels.add(opdracht);
        punten.push({ soort: 'codedienst', date, driverId, kolom });
      } else if (!isTakeoverCode(code) && (!codes.has(nummer) || codes.get(nummer) === 'unknown')) {
        punten.push({ soort: 'onbekende-code', date, driverId, kolom });
      }
    }
  }
  return { kolommen, zonderTijdregels };
}

// De doorvoer vergelijkt codes letterlijk. Een afwijkende spelling in een
// mislukte ruil is nuttig voor de planner, maar bewijst geen overdracht.
function leesRuilcodes(afwijkingen: Invoer['nietToepasbaar']) {
  const codes = new Map<string, Set<string>>();
  for (const { ruil, been } of afwijkingen) {
    const date = been === 'terug' ? ruil.returnDate : ruil.shiftDate;
    const code = been === 'terug' ? ruil.returnCode : ruil.shiftLine;
    if (!date || !code) continue;
    const sleutel = date + ':' + toLookupToken(code);
    const lijst = codes.get(sleutel) ?? new Set<string>();
    lijst.add(code);
    codes.set(sleutel, lijst);
  }
  return codes;
}

type Rooster = Pick<Invoer, 'voorRuilen' | 'naRuilen'> & { codeOpdrachten?: readonly CodeOpdracht[] };

/** Per dienstnummer van één chauffeur op één dag. Loopnummer en bronkolom
 * mogen verschillen. Een gesplitste dienst heeft verschillende tijdvakken. */
function dubbeleTijdvakkenVan(delen: Deel[]): DubbelTijdvak[] {
  const gezien = new Set<string>();
  const dubbel = new Map<string, DubbelTijdvak>();
  for (const deel of delen) {
    const startTime = normaliseerTijd(deel.startTime);
    const endTime = normaliseerTijd(deel.endTime);
    if (!startTime || !endTime) continue;
    const sleutel = startTime + '-' + endTime;
    if (gezien.has(sleutel)) dubbel.set(sleutel, { dienst: delen[0].line, startTime, endTime });
    gezien.add(sleutel);
  }
  return [...dubbel.values()];
}

/** Tel per chauffeur en dienstdag de nummers na de laatste overdracht.
 * Codediensten hebben geen uren en blijven buiten de lijst met delen. */
function verdeelDiensten(invoer: Rooster, analyse?: {
  kolommen: Map<string, Kolom[]>;
  punten: ControleEindplanning['teControleren'];
}) {
  const bron = new Map(invoer.voorRuilen.map(r => [r.id, r]));
  const dagen = new Map<string, Dag & { diensten: Map<string, Deel[]>; codes: CodeOpdracht[] }>();
  const dagVan = (date: string, driverId: string) => {
    const sleutel = dagSleutel(date, driverId);
    let dag = dagen.get(sleutel);
    if (!dag) {
      dag = { date, driverId, diensten: new Map(), codes: [] };
      dagen.set(sleutel, dag);
    }
    return dag;
  };

  for (const { id, date, driverId, line, startTime, endTime, loopnr } of invoer.naRuilen) {
    const nummer = toLookupToken(line);
    // De id blijft na een ruil behouden. Leid er nooit de huidige houder uit af.
    const origineel = bron.get(id);
    const bronChauffeur = origineel?.date === date && toLookupToken(origineel.line) === nummer
      ? origineel.driverId : null;
    const herkomst = bronChauffeur === null ? [] : analyse?.kolommen.get(dagSleutel(date, bronChauffeur)) ?? [];
    const deel = {
      id, line, startTime, endTime, loopnr, bronChauffeur,
      kolommen: herkomst.filter(k => toLookupToken(k.code) === nummer),
    };
    if (!nummer || !deel.kolommen.length) {
      analyse?.punten.push({ soort: 'bron-ontbreekt', date, driverId, delen: [deel] });
    }
    if (!nummer) continue;
    const { diensten } = dagVan(date, driverId);
    const delen = diensten.get(nummer) ?? [];
    delen.push(deel);
    diensten.set(nummer, delen);
  }

  for (const code of invoer.codeOpdrachten ?? []) dagVan(code.date, code.driverId).codes.push(code);

  const conflicten: ControleEindplanning['conflicten'] = [];
  for (const { date, driverId, diensten, codes } of dagen.values()) {
    const dubbeleTijdvakken: DubbelTijdvak[] = [];
    for (const delen of diensten.values()) {
      if (delen.length < 2) continue;
      const dubbel = dubbeleTijdvakkenVan(delen);
      dubbeleTijdvakken.push(...dubbel);
      if (analyse && (dubbel.length || new Set(delen.map(d => d.id)).size < delen.length)) {
        analyse.punten.push({ soort: 'dubbel-deel', date, driverId, delen });
      }
    }
    if (diensten.size + codes.length < 2 && !dubbeleTijdvakken.length) continue;
    const nummers = new Map(Array.from(diensten, ([token, delen]) => [token, delen[0].line]));
    for (const { line } of codes) {
      const token = toLookupToken(line);
      if (token && !nummers.has(token)) nummers.set(token, line);
    }
    if (nummers.size > 1 || dubbeleTijdvakken.length) conflicten.push({
      date, driverId, diensten: [...nummers.values()], delen: [...diensten.values()].flat(),
      ...(dubbeleTijdvakken.length ? { dubbeleTijdvakken } : {}),
      ...(codes.length ? { codes } : {}),
    });
  }
  return { dagen, dagVan, conflicten };
}

export function dienstconflictenNaRuilen(invoer: Rooster) {
  return verdeelDiensten(invoer).conflicten;
}

export function controleerEindplanning(invoer: Invoer): ControleEindplanning {
  const teControleren: ControleEindplanning['teControleren'] = [];
  const { kolommen, zonderTijdregels } = leesKolommen(invoer, teControleren);
  const { dagen, dagVan, conflicten } = verdeelDiensten(invoer, { kolommen, punten: teControleren });
  const uit: ControleEindplanning = { conflicten, teControleren, bordverschillen: [] };
  const ruilcodes = leesRuilcodes(invoer.nietToepasbaar);

  // Ook iemand met alleen een dienst op het bord kan afwijken van het rooster.
  const datums = new Set(invoer.rows.map(r => r.source_date));
  for (const [driverId, cellen] of Object.entries(invoer.bord)) {
    for (const [date, cel] of Object.entries(cellen)) {
      if (datums.has(date) && dienstOpBord(cel)) dagVan(date, driverId);
    }
  }

  for (const { date, driverId, diensten } of dagen.values()) {
    const nummers = Array.from(diensten.values(), delen => delen[0].line);
    for (const [nummer, delen] of diensten) {
      const lijn = delen[0].line;
      const anders = Array.from(ruilcodes.get(date + ':' + nummer) ?? []).filter(code => code !== lijn);
      if (anders.length || delen.some(d => d.line !== lijn || d.kolommen.some(k => k.code !== lijn))) {
        uit.teControleren.push({ soort: 'schrijfwijze', date, driverId, delen, ruilcodes: anders });
      }
    }
    const bord = dienstOpBord(invoer.bord[driverId]?.[date]);
    // Alleen overslaan als deze opdracht al vóór de ruilen geen tijdregels had.
    if (!diensten.size && bord && zonderTijdregels.has(dagSleutel(date, driverId) + ':' + toLookupToken(bord))) continue;
    if (diensten.size !== (bord ? 1 : 0) || (bord && !diensten.has(toLookupToken(bord)))) {
      uit.bordverschillen.push({ date, driverId, rooster: nummers, bord });
    }
  }
  return uit;
}
