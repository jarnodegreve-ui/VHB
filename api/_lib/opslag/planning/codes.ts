import type { PlanningCodeRecord } from "../../types.js";
import { toDatabasePlanningCode, toPublicPlanningCode } from "../../helpers.js";
import { verwijderInStukken } from "../activiteit.js";
import { requireDb } from "../basis.js";
import { dienstCodeTokens } from "../../planningGrens.js";

// De planningscodes van de categorie dienst, voor de grens van de planning.
// Kort onthouden per instantie: de grens wordt bij elke opstart van elke
// gebruiker gevraagd en de lijst wijzigt zelden. Een save van de
// planningscodes wist ze (op deze instantie; een andere volgt binnen de TTL).
const DIENSTCODES_TTL_MS = 60_000;
let dienstCodesOnthouden: { tokens: ReadonlySet<string>; tot: number } | null = null;
const vergeetDienstCodes = () => { dienstCodesOnthouden = null; };

const leesDienstCodes = async (): Promise<ReadonlySet<string>> => {
  if (dienstCodesOnthouden && Date.now() < dienstCodesOnthouden.tot) return dienstCodesOnthouden.tokens;
  const client = requireDb();
  const { data, error } = await client.from('planning_codes').select('code,category').eq('category', 'service');
  if (error) throw error;
  const tokens = dienstCodeTokens((data ?? []) as Array<{ code?: unknown; category?: unknown }>);
  dienstCodesOnthouden = { tokens, tot: Date.now() + DIENSTCODES_TTL_MS };
  return tokens;
};

// --- Planning codes ---

export const getPlanningCodesData = async (): Promise<PlanningCodeRecord[]> => {
  const client = requireDb();
  const { data, error } = await client
    .from('planning_codes')
    .select('*')
    .order('code', { ascending: true });
  if (error) throw error;
  return (data ?? []).map(toPublicPlanningCode);
};

export const savePlanningCodesData = async (codes: PlanningCodeRecord[]) => {
  const client = requireDb();
  // Ook bij een save die halverwege strandt: liever één lezing te veel.
  vergeetDienstCodes();
  const normalizedCodes = codes
    .map(toPublicPlanningCode)
    .filter((code) => code.code.length > 0);

  const uniqueCodes = Array.from(
    new Map(normalizedCodes.map((code) => [code.code, code])).values(),
  );

  const currentCodes = await getPlanningCodesData();
  const currentCodeSet = new Set(currentCodes.map((code) => code.code));
  const nextCodeSet = new Set(uniqueCodes.map((code) => code.code));
  const removedCodes = Array.from(currentCodeSet).filter((code) => !nextCodeSet.has(code));

  await verwijderInStukken(client, 'planning_codes', 'code', removedCodes);

  if (uniqueCodes.length > 0) {
    const { error } = await client.from('planning_codes').upsert(uniqueCodes.map(toDatabasePlanningCode));
    if (error) throw error;
  }
};

export { leesDienstCodes };
