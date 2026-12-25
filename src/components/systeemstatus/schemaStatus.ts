// Schema-controle (GET /api/health/schema): kolommen en RPC's waar de code op
// rekent, plus de migraties uit api/_lib/migratieLijst.ts die het register
// public.schema_migraties van deze omgeving nog niet kent. Een mislukte
// aanroep is een eigen toestand: de rest van de status blijft dan gewoon staan.
export type SchemaStatus =
  | { ok: boolean; probes: string[]; migraties: { ontbrekend: string[]; registerFout: string | null } }
  | { fout: string };
