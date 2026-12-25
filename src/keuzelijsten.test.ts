// @vitest-environment node
import { readFileSync } from 'node:fs';
import { expect, expectTypeOf, it } from 'vitest';
import { FOUT_STATUSSEN } from '../api/_lib/foutgroepen';
import { EXPIRY_SOORT_LABEL } from '../api/_lib/helpers';
import type { SwapType as OpgeslagenRuil } from '../api/_lib/types';
import { SEGMENT_TYPES } from '../shared/dienst';
import { DAG_STATUSSEN, DIENST_TYPES, LOON_CODE_BRONNEN } from '../shared/loon';
import { RUIL_SOORTEN } from '../shared/rapporten/definities/ruilen';
import { ROLLEN } from '../shared/schemas/constanten';
import { PORTAAL_DAGTYPES } from '../shared/schemas/dienst';
import { TOESTEL_STATUS } from '../shared/status';
import {
  AANDRIJVINGEN, DEFECT_STATUSSEN, VOERTUIG_CATEGORIEEN, VOERTUIG_STATUSSEN,
  VOERTUIG_TYPES, VOERTUIG_VERVAL_SOORTEN, WERKCODES, WERKTYPES,
} from '../shared/techniek';
import { CATEGORY_LABELS } from './components/activiteit/activiteit';
import { KIND_LABEL } from './lib/planningKind';
import type { SwapType } from './types';

// Een handmatige wissel komt in het rapport, maar heeft geen aanvraag in swaps.
const aanvragen = RUIL_SOORTEN.filter(soort => soort !== 'handmatig');
const lijsten: Record<string, readonly string[]> = {
  'users.role': ROLLEN,
  'planning_codes.category': Object.keys(KIND_LABEL),
  'activity_log.actor_role': ROLLEN,
  'activity_log.category': Object.keys(CATEGORY_LABELS),
  'swaps.swap_type': aanvragen,
  'user_devices.status': Object.keys(TOESTEL_STATUS),
  // Oude rijen blijven leesbaar in de opslag. Het portaal biedt rijbewijs niet meer aan.
  'user_expiries.soort': [...Object.keys(EXPIRY_SOORT_LABEL), 'rijbewijs'],
  'client_error_status.status': FOUT_STATUSSEN,
  'vehicles.type': VOERTUIG_TYPES,
  'vehicles.aandrijving': AANDRIJVINGEN,
  'vehicles.status': VOERTUIG_STATUSSEN,
  'vehicles.categorie': VOERTUIG_CATEGORIEEN,
  'vehicle_defects.werktype': WERKTYPES,
  'vehicle_defects.status': DEFECT_STATUSSEN,
  'vehicle_work.werkcode': WERKCODES,
  'vehicle_expiries.soort': VOERTUIG_VERVAL_SOORTEN,
  'loon_codes.dienst_type': DIENST_TYPES,
  'loon_codes.bron': LOON_CODE_BRONNEN,
  'dag_afsluitingen.status': DAG_STATUSSEN,
  'service_segments.type': SEGMENT_TYPES,
  'dagtype_codes.portaal_dagtype': PORTAAL_DAGTYPES,
};

// Lees uitsluitend de gebruikte SQL-vormen voor vaste tekstkeuzes. Een CHECK kan
// bij de kolom staan of later via ALTER TABLE over meerdere regels zijn vervangen.
function leesControles() {
  const { volgorde } = JSON.parse(readFileSync('supabase/volgorde.json', 'utf8')) as { volgorde: string[] };
  const laatste = new Map<string, { naam: string; waarden: string[]; bestand: string }>();
  const tabel = /\b(?:create|alter)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?"?(\w+)"?([^;]*);/gi;
  const controle = /(?:constraint\s+"?(\w+)"?\s+)?check\s*\(\s*(?:"?\w+"?\s+is\s+null\s+or\s+)?"?(\w+)"?\s+in\s*\(([^)]*)\)\s*\)/gi;

  for (const bestand of volgorde) {
    const sql = readFileSync(bestand, 'utf8').replace(/\/\*[\s\S]*?\*\/|--[^\n]*/g, ' ');
    for (const [, naam, tekst] of sql.matchAll(tabel)) {
      for (const [, weg] of tekst.matchAll(/drop\s+constraint\s+(?:if\s+exists\s+)?"?(\w+)"?/gi)) {
        for (const [veld, check] of laatste) {
          if (veld.startsWith(naam + '.') && check.naam === weg) laatste.delete(veld);
        }
      }
      for (const [, constraint, kolom, inhoud] of tekst.matchAll(controle)) {
        const veld = naam + '.' + kolom;
        if (!(veld in lijsten)) continue;
        const waarden = inhoud.split(',').map(deel => {
          const waarde = /^'([^']*)'$/.exec(deel.trim());
          if (!waarde) throw new Error('Controleer de vorm van de keuzelijst voor ' + veld + ' in ' + bestand);
          return waarde[1];
        });
        laatste.set(veld, { naam: constraint ?? naam + '_' + kolom + '_check', waarden, bestand });
      }
    }
  }
  return laatste;
}

it('de vaste keuzes in het portaal passen bij de laatste controle in de migraties', () => {
  expectTypeOf<(typeof aanvragen)[number]>().toEqualTypeOf<SwapType>();
  expectTypeOf<(typeof aanvragen)[number]>().toEqualTypeOf<OpgeslagenRuil>();
  const controles = leesControles();
  for (const [veld, keuzes] of Object.entries(lijsten)) {
    const check = controles.get(veld);
    const uitleg = [
      veld, check?.bestand ?? 'Geen CHECK gevonden.',
      'Nieuwe keuze? Werk de lijst in de code bij, voeg een migratie met de nieuwe CHECK toe',
      'en zet die achteraan in supabase/volgorde.json.',
    ].join(' ');
    expect.soft(check?.waarden.slice().sort(), uitleg).toEqual([...keuzes].sort());
  }
});
