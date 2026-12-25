// Actueel vermogen + SoC uit de laatste charging_period van een sessie.
// POWER is volgens OCPI in kW; mocht een CPO toch watt sturen, normaliseren we
// terug. De grens ligt op 700: geen enkel laadpunt op het depot komt boven
// ~600 kW, dus alles daarboven is watt — de oude grens van 2000 liet
// watt-waarden tussen 700 en 2000 (bv. 1.500 W) als "1500 kW" doorglippen.
// Gedeeld door het dashboard (per-sessie-weergave) en de sync (snapshot).
const dimensiesUitRaw = (raw: any): { powerKw: number | null; soc: number | null } => {
  const periods = Array.isArray(raw?.charging_periods) ? raw.charging_periods : [];
  if (periods.length === 0) return { powerKw: null, soc: null };
  const laatste = [...periods].sort((a, b) => String(a?.start_date_time ?? "").localeCompare(String(b?.start_date_time ?? ""))).at(-1);
  const dims = Array.isArray(laatste?.dimensions) ? laatste.dimensions : [];
  const dim = (type: string): number | null => {
    const d = dims.find((x: any) => x?.type === type);
    const v = d ? Number(d.volume) : NaN;
    return Number.isFinite(v) ? v : null;
  };
  let power = dim("POWER");
  if (power !== null && power > 700) power = power / 1000; // watt → kW
  const soc = dim("STATE_OF_CHARGE");
  return {
    powerKw: power === null ? null : Math.round(power * 10) / 10,
    soc: soc === null ? null : Math.round(soc),
  };
};

// PostgREST kapt élke select stil af op 1.000 rijen. Reeksen die daar
// overheen kunnen (31 dagen snapshots ≈ 1.500 rijen, sessies per maand) halen
// we per pagina op via .range() — anders verliest een grafiek stil zijn staart
// zonder ook maar één foutmelding. De builder MOET een .order() bevatten,
// anders is de paginering niet stabiel.
// `verwerk` (optioneel) slaat elke pagina meteen plat naar afgeleide rijen,
// zodat zware kolommen (charging_periods) nooit allemaal tegelijk in het
// geheugen staan.
const selectAlles = async (bouw: (van: number, tot: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>, verwerk?: (rijen: any[]) => any[]): Promise<any[]> => {
  const uit: any[] = [];
  const stap = 1000;
  for (let van = 0; van < 100_000; van += stap) {
    const { data, error } = await bouw(van, van + stap - 1);
    if (error) throw new Error(error.message);
    const rijen = (data ?? []) as any[];
    uit.push(...(verwerk ? verwerk(rijen) : rijen));
    if (rijen.length < stap) break;
  }
  return uit;
};

// Eén sessie per laadpunt: bij twee ACTIVE-sessies op dezelfde EVSE (stale
// sync-data) is de jóngste de werkelijkheid — de oudste is een spooksessie
// die anders het totaalvermogen dubbel telde en in de UI de verkeerde
// SoC/vermogen toonde. Sessies zonder evse_uid blijven allemaal staan.
const perEvseNieuwste = <T extends { evse_uid?: unknown; start_date_time?: unknown }>(sessies: T[]): T[] => {
  const nieuwste = new Map<string, T>();
  const zonderEvse: T[] = [];
  for (const s of sessies) {
    const uid = String(s.evse_uid ?? "");
    if (!uid) { zonderEvse.push(s); continue; }
    const huidige = nieuwste.get(uid);
    if (!huidige || String(s.start_date_time ?? "") > String(huidige.start_date_time ?? "")) nieuwste.set(uid, s);
  }
  return [...nieuwste.values(), ...zonderEvse];
};

export { dimensiesUitRaw, selectAlles, perEvseNieuwste };
