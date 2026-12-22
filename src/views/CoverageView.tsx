import { useEffect, useMemo, useRef, useState } from 'react';
import { metRetry } from '../lib/lazyRetry';
import { isOnlineNu } from '../lib/useOnline';
import type { InstellenActies, InstellenStaat } from '../components/dekking/InstellenPaneel';
import { useVeldfouten, useVerlaatWaarschuwing, useVuil } from '../lib/formulier';
import { focusEersteFout } from '../components/Formulier';
import { kiesOpNaam, naamVanKeuze, onvolledigeRijen, rijSleutel, volgNieuweLijst, type LijstKeuze } from '../lib/dekkingRijen';
import { meldSchrijffout } from '../lib/fouten';
import { Settings2, AlertTriangle, Check, UserCheck, UserX, ListChecks } from 'lucide-react';
import { useOptioneleAppData } from '../app/AppDataContext';
import { bulkUitvoeren, meldBulkResultaat } from '../lib/bulk';
import { adviesSleutel, haalBatchAdvies, vulVervangersVoor, type BatchAdvies } from '../lib/herverdeel';
import { kandidaatLabel, nietBeschikbaarUitMatrix, rangschikKandidaten, vrijOpDatum, werkdagenUitShifts } from '../lib/vervangers';
import { useBordCellen } from '../lib/bordCellen';
import { BrandSpinner } from '../components/BrandSpinner';
import { cn, notify } from '../lib/ui';
import { isoDate } from '../lib/datum';
import { Skeleton, SkeletonTile } from '../components/Skeleton';
import { ConfirmationModal, EmptyState, Foutkaart, ModalHeader, PageHeader, PageShell, VersheidRegel } from '../components/ui';
import { useZelfLadend } from '../lib/zelfLadend';
import { apiFetch } from '../lib/api';
import { Badge, Button, FilterChip, MicroLabel } from '../components/primitives';
import { Tabel, TableShell, Td, Th } from '../components/TabelBasis';
import { StickyThead } from '../components/Table';
import { MaandNavigatie } from '../components/MaandNavigatie';
import { Card } from '../components/Card';
import { Select } from '../components/Field';
import { Modal } from '../components/Modal';
import { fetchCoverageAdvies, kandidaatMeta, segmentenLabel, type CoverageAdvies } from '../lib/advisor';
import { aantal, formatDateHuman, formatDatumDMJ, formatShortDay, hoofdletter, MONTH_NAMES } from '../lib/format';
import { Zijvak, ZijvakLayout, ZijvakRij } from '../components/Zijvak';
import {
  fetchCoverageConfig,
  fetchCoverageGaps,
  fetchExpectationCheck,
  fetchExpectationVoorstel,
  saveCoverageConfig,
  type CoverageConfig,
  type CoverageDayType,
  type CoverageOverride,
  type DayGap,
} from '../lib/coverage';
import { isUitDienstReden, normalizeCode, type DayTypeBron, type VerwachtingAfwijking, type VerwachtingVoorstel } from '../../shared/coverageGaps';
import { VerwachtingAfwijkingLijst } from '../components/planningSignalen';
import { bouwKalenderUitzonderingen } from '../lib/schoolkalender';
import { useRecordParam, useRouteParam } from '../app/router';

// Het paneel Instellen is een eigen chunk (14-12): zo zit het niet in de
// warmup van de staf. Het scherm haalt het op zodra het zelf openstaat
// (`laadInstellenPaneel` in een effect); is de module er, dan staat het
// paneel er bij de klik zelf, zonder skelet.
let geladenPaneel: typeof import('../components/dekking/InstellenPaneel') | null = null;
/** Staat er zodra het vangnet voor dit paneel herlaadde, en gaat weg als het
 *  paneel binnen is. De vlag van het vangnet zelf volstaat hier niet: elke
 *  geslaagde import wist die, dus ook dit scherm na de herlaad, en dan zou
 *  elke klik op Instellen opnieuw herladen zolang de chunk wegblijft. */
const PANEEL_HERLADEN = 'vhb-dekking-paneel-herladen';
const laadInstellenPaneel = () =>
  import('../components/dekking/InstellenPaneel').then((m) => {
    geladenPaneel = m;
    try { sessionStorage.removeItem(PANEEL_HERLADEN); } catch { /* geen opslag: niets te wissen */ }
    return m;
  });
/** Mag het vangnet herladen? Alleen met bereik (zonder bereik neemt een
 *  herlaad de hele app weg: de shell-cache gaat eerst weg) en hoogstens één
 *  keer zolang het paneel niet binnen is. Zonder werkende opslag nooit, want
 *  dan is er geen rem. */
function magPaneelHerladen(): boolean {
  if (!isOnlineNu()) return false;
  try {
    if (sessionStorage.getItem(PANEEL_HERLADEN) !== null) return false;
    sessionStorage.setItem(PANEEL_HERLADEN, '1');
    return true;
  } catch {
    return false;
  }
}
// Ophalen na een klik, met het vangnet van de luie schermen: één stille
// herkansing, en zit deze shell op een oudere versie waarvan de chunk niet
// meer bestaat, dan de verse shell en herladen. Mag dat niet of hielp het
// niet, dan toont de plaats van het paneel haar eigen foutkaart.
const haalInstellenPaneel = metRetry(laadInstellenPaneel, { magHerladen: magPaneelHerladen });

/** Wat er staat zolang het paneel nog onderweg is. Lager dan het paneel zelf
 *  (de kop met Opslaan ontbreekt): het skelet staat er alleen als iemand op
 *  Instellen tikt vóór de chunk binnen is. */
const instellenSkelet = (
  <Card padding="md" aria-busy="true">
    <div className="space-y-2.5">
      <Skeleton className="h-9 w-full" rounded="2xl" />
      <Skeleton className="h-9 w-4/5" rounded="2xl" />
      <Skeleton className="h-9 w-3/5" rounded="2xl" />
    </div>
  </Card>
);

/**
 * De plaats van het paneel: het paneel zelf zodra de module er is, het skelet
 * zolang ze onderweg is, en een foutkaart als ze niet binnenkomt. Bewust geen
 * React.lazy: die onthoudt een mislukte import voor altijd, terwijl hier
 * "Opnieuw proberen" en elke nieuwe opening een verse poging doen. Chromium
 * vraagt de chunk bij zo'n poging opnieuw op. De WebKit van Playwright doet
 * dat niet meer zodra de modulepreload-link van Vite voor die chunk mislukte,
 * ook niet na een herlaad (gemeten 14-12; echte Safari is niet nagekeken):
 * daar blijft de foutkaart staan. De rest van het scherm blijft staan; een
 * fout in het paneel zelf valt zoals vroeger op de foutgrens van het scherm.
 */
function InstellenPlek({ staat, acties, online }: { staat: InstellenStaat; acties: InstellenActies; online: boolean }) {
  const [fout, setFout] = useState(false);
  const [, herteken] = useState(0);
  const haal = () => haalInstellenPaneel().then(
    () => { setFout(false); herteken((n) => n + 1); },
    () => setFout(true),
  );
  useEffect(() => { if (!geladenPaneel) void haal(); }, []);
  const Paneel = geladenPaneel?.InstellenPaneel;
  if (Paneel) return <Paneel staat={staat} acties={acties} />;
  if (!fout) return instellenSkelet;
  return (
    <Card padding="md">
      <Foutkaart compact titel="Dit kon niet laden" boodschap="De dekkingsinstellingen konden niet laden." offline={!online} onOpnieuw={haal} />
    </Card>
  );
}

/** Lokale rijsleutel voor de bewerkbare lijsten (nooit opgeslagen). */
let sleutelTeller = 0;
const sleutel = () => ++sleutelTeller;

/** Eén keuze van de kalender-voorzet: naam, zetter en de keuze zelf. Ze volgt
 *  haar lijst; is die weg, dan telt de naam waarop ze gekozen was. Zo houden de
 *  feestdagen een lijst die verwijderd en opnieuw gemaakt is, en komen ze niet
 *  vast te hangen aan een lijst die er bij de keuze al stond en even zo heet.
 *  Wat tussen de keuze en het verwijderen gemaakt is, telt wel als nieuw. */
const useLijstKeuze = (lijsten: Parameters<typeof naamVanKeuze>[1]) => {
  const [[rij, naam, _k], setKeuze] = useState<[LijstKeuze, string, number]>(['', '', 0]);
  const keuze = lijsten.some((d) => d._k === rij) ? rij : volgNieuweLijst({ _k, dayType: naam }, lijsten);
  return [naamVanKeuze(keuze, lijsten), (n: string) => setKeuze([kiesOpNaam(n, lijsten), n, sleutel()]), keuze] as const;
};

/** Maand in de URL (`/openstaande-diensten/2026-10`) — spiegel van `viewMonth`;
 *  een ongeldige waarde wordt genegeerd. */
const MAAND_PARAM = /^\d{4}-(0[1-9]|1[0-2])$/;
const maandUitParam = (p: string | null): Date | null =>
  p && MAAND_PARAM.test(p) ? new Date(Number(p.slice(0, 4)), Number(p.slice(5, 7)) - 1, 1) : null;
const maandNaarParam = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
/** Optionele dag na de maand (`/openstaande-diensten/2026-10/2026-10-14`). */
const DAG_PARAM = /^\d{4}-\d{2}-\d{2}$/;


/**
 * Openstaande diensten — planner/admin: welke verwachte diensten zijn op een
 * dag niet ingevuld? De planner beheert zelf de dag-types + hun verwachte
 * diensten, welk dag-type elke weekdag standaard is, en uitzonderingen
 * (datumreeksen die afwijken, bv. schoolvakantie of feestdag).
 */
export function CoverageView() {
  const [maandParam, zetMaandParam] = useRouteParam(0);
  // De dag na de maand (ronde 6, punt 17): wie van het Overzicht, het
  // dashboard of Vandaag komt, landt op de rij van die dag. Zelfde plek in
  // het adres als bij de Maandplanning (segment 1, altijd replace).
  const [dagRuw, zetDagParam] = useRecordParam(1, { view: 'dekking' });
  const [viewMonth, setViewMonth] = useState(() => {
    const n = new Date();
    return maandUitParam(maandParam) ?? new Date(n.getFullYear(), n.getMonth(), 1);
  });
  const [config, setConfig] = useState<CoverageConfig | null>(null);
  // Bewerkbare config-state.
  // Elke lokale rij draagt een sleutel `_k` (B5, ronde 5): met `key={i}`
  // nam kaart 3 na het verwijderen van kaart 2 diens DOM (focus, open
  // datumkiezer) over. De sleutel blijft lokaal; handleSave bouwt de
  // payload veld voor veld op en stuurt hem nooit mee.
  const [dayTypes, setDayTypes] = useState<(CoverageDayType & { _k: number })[]>([]);
  // Een weekdag, een periode en een uitzondering onthouden de RIJ van de
  // gekozen lijst (`LijstKeuze`): zo volgt een nieuwe naam overal vanzelf.
  // De rest van het scherm leest `weekdays`, `weekdayPeriods` en `overrides`,
  // met de namen van nu.
  const [weekdagKeuzes, setWeekdagKeuzes] = useState<LijstKeuze[]>(['', '', '', '', '', '', '']);
  const [periodeKeuzes, setPeriodeKeuzes] = useState<{ _k: number; vanaf: string; weekdays: LijstKeuze[] }[]>([]);
  const [uitzonderingKeuzes, setUitzonderingKeuzes] = useState<{ _k: number; from: string; to: string; dayType: LijstKeuze }[]>([]);
  const naamNu = (keuze: LijstKeuze) => naamVanKeuze(keuze, dayTypes);
  const weekdays = useMemo(() => weekdagKeuzes.map(naamNu), [weekdagKeuzes, dayTypes]);
  const weekdayPeriods = useMemo(() => periodeKeuzes.map((p) => ({ ...p, weekdays: p.weekdays.map(naamNu) })), [periodeKeuzes, dayTypes]);
  const overrides = useMemo(() => uitzonderingKeuzes.map((o) => ({ ...o, dayType: naamNu(o.dayType) })), [uitzonderingKeuzes, dayTypes]);
  const [gaps, setGaps] = useState<DayGap[]>([]);
  // Tot wanneer er planning is (24-11), uit hetzelfde antwoord als de gaten:
  // de server geeft geen dagen na die grens. Het hoort bij de periode van dat
  // antwoord, zodat na een maandwissel de regel van de vorige maand niet
  // blijft staan; null = geen grens of nog niet geladen, dan geen regel.
  const [grensVan, setGrensVan] = useState<{ periode: string; tot: string | null } | null>(null);
  // Verwachtingen-vs-praktijk voor de getoonde maand: structurele afwijkingen
  // tussen de dag-type-lijsten en wat er echt gereden wordt (fantoomgaten).
  const [expCheck, setExpCheck] = useState<VerwachtingAfwijking[]>([]);
  const [saving, setSaving] = useState(false);
  // Onvolledige rijen blokkeren Opslaan (tranche 3A): één fout per rij,
  // sleutel = rijSleutel.<soort>(_k), zie src/lib/dekkingRijen.ts.
  const rijFouten = useVeldfouten();
  const instellingenRef = useRef<HTMLElement | null>(null);
  const [focusFout, setFocusFout] = useState(0);
  const [showConfig, setShowConfig] = useState(false);
  // Het paneel alvast ophalen zodra dit scherm openstaat: zo gaat Instellen
  // open zoals vroeger, zonder wachten. Een mislukte poging is stil; de klik
  // zelf probeert het opnieuw, met het vangnet (`haalInstellenPaneel`).
  useEffect(() => { laadInstellenPaneel().catch(() => {}); }, []);
  const [onlyGaps, setOnlyGaps] = useState(true);
  // Klik op een ontbrekende dienst → advies: wie is vrij én bij wie past dit?
  const [pick, setPick] = useState<{ date: string; code: string } | null>(null);
  // Dag-type-badge aangetikt → herkomst-uitleg inline onder de badge. Een
  // title-tooltip alleen bestaat niet op touch, en dit scherm wordt juist op
  // iPhone/iPad gebruikt (controle-ronde 20-08).
  const [bronOpenDate, setBronOpenDate] = useState<string | null>(null);
  const [advies, setAdvies] = useState<CoverageAdvies | null>(null);
  const [adviesError, setAdviesError] = useState('');
  // Toewijzen van het gat aan een vrije chauffeur (POST /api/planning/assign-service).
  const [assignBusy, setAssignBusy] = useState<string | null>(null);
  // redenen ≠ leeg = bewust overrulen van het advies → waarschuwing in de bevestiging.
  const [assignConfirm, setAssignConfirm] = useState<{ id: string; name: string; redenen: string[] } | null>(null);
  const [pickLoading, setPickLoading] = useState(false);

  // --- Alle gaten van één dag in één keer (punt 16) ------------------------
  // Zelfde wizard als "Verdeel alles" in Beheer › Ziekte: het batch-advies
  // vult per gat de beste passende kandidaat voor (dag-bewust, zodat twee
  // gaten niet dezelfde chauffeur krijgen), de planner corrigeert per rij, en
  // één bevestiging voert alles na elkaar door met fouten per rij
  // (src/lib/herverdeel.ts + src/lib/bulk.ts). De chauffeurslijst voor de
  // keuzelijst komt uit de datalaag; zonder context (los gerenderd) valt hij
  // terug op de passende kandidaten uit het advies.
  const appData = useOptioneleAppData();
  const chauffeurs = useMemo(() => (appData?.users ?? []).filter((u) => u.role === 'chauffeur' && u.isActive !== false), [appData?.users]);
  const alleShifts = appData?.shifts ?? [];
  // De matrix laadt ná de poort (useAppData); zonder context (tests) = klaar.
  const planningMatrixGeladen = appData?.planningMatrixGeladen ?? true;
  const werkdagen = useMemo(() => werkdagenUitShifts(alleShifts), [alleShifts]);
  const [batch, setBatch] = useState<{ date: string; codes: string[] } | null>(null);
  // Het bord van de dag in de wizard: dezelfde cellen als de Maandplanning.
  const bordVan = useBordCellen(batch ? [batch.date] : []);
  // Geen kandidaten tot de matrix én het bord van die dag er zijn (of het
  // bord mislukte): anders stond iemand met een schoolrit even als vrij.
  const lijstKlaar = (datum: string) => planningMatrixGeladen && bordVan(datum) !== undefined;
  const [batchAdvies, setBatchAdvies] = useState<Record<string, BatchAdvies>>({});
  const [batchLaden, setBatchLaden] = useState(false);
  const [batchKeuze, setBatchKeuze] = useState<Record<string, string>>({});
  const [batchBezig, setBatchBezig] = useState(false);
  const [batchConfirm, setBatchConfirm] = useState(false);
  const [batchFouten, setBatchFouten] = useState<Record<string, string>>({});
  const [batchKlaar, setBatchKlaar] = useState<Record<string, string>>({});
  const openBatch = async (d: DayGap) => {
    const gaten = d.missing.map((code) => ({ date: d.date, code }));
    setBatch({ date: d.date, codes: d.missing });
    setBatchAdvies({}); setBatchKeuze({}); setBatchFouten({}); setBatchKlaar({});
    setBatchLaden(true);
    try {
      const per = await haalBatchAdvies(gaten);
      setBatchAdvies(per);
      setBatchKeuze((cur) => vulVervangersVoor(gaten, {
        sleutelVan: (g) => adviesSleutel(g.date, g.code),
        dagVan: (g) => g.date,
        adviesVan: (g) => per[adviesSleutel(g.date, g.code)],
        huidig: cur,
      }));
    } catch (e) {
      meldSchrijffout('Kandidaten voorstellen', e, () => void openBatch(d));
    } finally {
      setBatchLaden(false);
    }
  };
  const naamVanChauffeur = (id: string) =>
    chauffeurs.find((u) => String(u.id) === String(id))?.name
    ?? Object.values(batchAdvies).flatMap((a) => a.passend).find((k) => String(k.id) === String(id))?.name
    ?? 'de chauffeur';
  const optiesVoor = (date: string, code: string): Array<{ id: string; label: string }> => {
    if (chauffeurs.length > 0) {
      return rangschikKandidaten(chauffeurs, vrijOpDatum(alleShifts, date, nietBeschikbaarUitMatrix(appData?.planningMatrixRows ?? [], chauffeurs, date), bordVan(date)), werkdagen, date)
        .map((k) => ({ id: String(k.user.id), label: kandidaatLabel(k) }));
    }
    return (batchAdvies[adviesSleutel(date, code)]?.passend ?? []).map((k) => ({ id: String(k.id), label: k.name }));
  };
  const batchTeDoen = batch
    ? batch.codes.filter((code) => !batchKlaar[adviesSleutel(batch.date, code)] && batchKeuze[adviesSleutel(batch.date, code)])
    : [];
  const voerBatchUit = async () => {
    if (!batch || batchBezig || batchTeDoen.length === 0) return;
    const { date } = batch;
    setBatchBezig(true);
    const resultaat = await bulkUitvoeren(batchTeDoen, async (code) => {
      const sleutel = adviesSleutel(date, code);
      const driverId = batchKeuze[sleutel];
      let res: Response;
      try {
        res = await apiFetch('/api/planning/assign-service', {
          method: 'POST',
          body: JSON.stringify({ date, serviceNumber: code, driverId }),
        });
      } catch {
        return { fout: 'Netwerkfout, deze dienst is niet toegewezen.' };
      }
      const body = await res.json().catch(() => ({} as { error?: string }));
      if (!res.ok) return { fout: body.error || 'Toewijzen is mislukt.' };
      setBatchKlaar((cur) => ({ ...cur, [sleutel]: naamVanChauffeur(driverId) }));
    });
    setBatchBezig(false);
    setBatchFouten(Object.fromEntries(resultaat.mislukt.map((m) => [adviesSleutel(date, m.item), m.fout])));
    meldBulkResultaat(notify, resultaat, {
      item: ['dienst', 'diensten'],
      gedaan: 'toegewezen',
      rest: (f) => `, ${f.length} mislukt, zie de rijen`,
    });
    if (resultaat.gelukt.length > 0) await refetchGaps();
    // Alles gelukt: de gaten zijn weg, het venster mag dicht; bij fouten
    // blijft het open met de melding per rij.
    if (resultaat.mislukt.length === 0) setBatch(null);
  };

  const year = viewMonth.getFullYear();
  const monthIndex = viewMonth.getMonth();
  const from = `${year}-${String(monthIndex + 1).padStart(2, '0')}-01`;
  const lastDay = new Date(year, monthIndex + 1, 0).getDate();
  const to = `${year}-${String(monthIndex + 1).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
  // Maand → URL (replace, geen extra history-entry); de state blijft de bron.
  // De huidige maand geeft een schone URL zonder parameter, behalve als er
  // een dag in het adres staat: die kan niet zonder maand ervoor (zelfde
  // regel als de Maandplanning).
  const monthParam = maandNaarParam(viewMonth);
  // De dag telt alleen als hij een bestaande dag van de getoonde maand is.
  const dagParam = dagRuw && DAG_PARAM.test(dagRuw) && dagRuw.slice(0, 7) === monthParam
    && Number(dagRuw.slice(8)) >= 1 && Number(dagRuw.slice(8)) <= lastDay ? dagRuw : null;
  useEffect(() => {
    // Een ongeldige dag of een dag buiten de maand (ook na bladeren) gaat
    // stil uit het adres; de maand volgt in de volgende ronde. Eén schrijver
    // per ronde: de maandzetter vervangt het hele pad vanaf zijn segment.
    if (dagRuw && !dagParam) { zetDagParam(null); return; }
    const gewenst = monthParam === maandNaarParam(new Date()) && !dagParam ? null : monthParam;
    if ((maandParam ?? null) !== gewenst) zetMaandParam(gewenst);
  }, [monthParam, maandParam, zetMaandParam, dagRuw, dagParam, zetDagParam]);

  // Instellingen één keer (de bewerkbare kopie leeft in state); pas als dat
  // lukte hoeft het niet meer, anders probeert de volgende laad het opnieuw.
  const configGeladen = useRef(false);
  const laadConfig = async () => {
    const c = await fetchCoverageConfig();
    // Twee laadbeurten tegelijk (een trage eerste en intussen een andere maand):
    // het eerste antwoord telt, het tweede zou wissen wat er al ingevuld is.
    if (configGeladen.current) return;
    setConfig(c);
    const lijsten = (c.dayTypes || []).map((dt) => ({ _k: sleutel(), name: dt.name, services: [...(dt.services || [])] }));
    const kies = (n: string) => kiesOpNaam(n, lijsten);
    setDayTypes(lijsten);
    const w = Array.isArray(c.weekdays) && c.weekdays.length === 7 ? c.weekdays : ['', '', '', '', '', '', ''];
    setWeekdagKeuzes(w.map(kies));
    setPeriodeKeuzes((c.weekdayPeriods || []).map((p) => ({ _k: sleutel(), vanaf: p.vanaf, weekdays: (p.weekdays || []).map(kies) })));
    setUitzonderingKeuzes((c.overrides || []).map((o) => ({ ...o, _k: sleutel(), dayType: kies(o.dayType) })));
    configGeladen.current = true;
  };

  // Versieteller tegen kruisende responses: zowel de maandwissel als een
  // refetch (na toewijzen/opslaan) bumpen hem, en alleen het recentste
  // antwoord mag de state zetten — anders kon een traag antwoord van de
  // vorige maand over de nieuwe heen schrijven. Een mislukte gatenberekening
  // werpt; de hook eronder maakt daar de Foutkaart van.
  const gapsVersieRef = useRef(0);
  const laadGaps = async (van: string, tot: string) => {
    const versie = ++gapsVersieRef.current;
    const alsActueel = (fn: () => void) => { if (versie === gapsVersieRef.current) fn(); };
    await Promise.all([
      fetchCoverageGaps(van, tot)
        .then((res) => alsActueel(() => {
          setGaps(Array.isArray(res?.days) ? res.days : []);
          const grens = res?.planningTot;
          setGrensVan({ periode: `${van}|${tot}`, tot: typeof grens === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(grens) ? grens : null });
        })),
      // Best-effort naast de gaten: een mislukte check mag het scherm niet raken.
      fetchExpectationCheck(van, tot)
        .then((res) => alsActueel(() => setExpCheck(Array.isArray(res?.afwijkingen) ? res.afwijkingen : [])))
        .catch(() => alsActueel(() => setExpCheck([]))),
    ]);
  };

  // Laad, fout, focus-refresh en versheid via de gedeelde hook (punt 17).
  // Begon er tijdens het wachten op de instellingen een nieuwere laadbeurt, zoals
  // voor een andere maand, dan haalt deze geen open diensten meer op: ook voor
  // de hook telt alleen de nieuwste.
  const laadbeurt = useRef(0);
  const zl = useZelfLadend(async () => {
    const mijn = ++laadbeurt.current;
    if (!configGeladen.current) await laadConfig();
    if (mijn === laadbeurt.current) await laadGaps(from, to);
  }, { deps: [from, to], boodschap: (e) => (e instanceof Error && e.message ? e.message : 'Kon de dekking niet berekenen.') });

  useEffect(() => {
    // Voorstel hoort bij de getoonde maand — bij bladeren resetten, anders
    // belooft de knop september terwijl er augustus-cijfers staan.
    setVoorstellen(null);
    return () => { gapsVersieRef.current += 1; };
  }, [from, to]);

  // Na een eigen schrijfactie: stil (geen skelet over de gatenlijst).
  const refetchGaps = () => zl.ververs();

  // Laatste matrix-import (voor het zijvak) — best-effort, zelfde bron als
  // Beheer planning; zonder antwoord gewoon een streepje.
  const [laatsteImport, setLaatsteImport] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await apiFetch('/api/planning-matrix/changes-since-import');
        if (!res.ok) return;
        const data = await res.json();
        const at = data && typeof data === 'object' ? data.lastImport?.createdAt : null;
        if (!cancelled && typeof at === 'string') setLaatsteImport(at);
      } catch { /* stil: geen import-info is geen fout */ }
    })();
    return () => { cancelled = true; };
  }, []);

  /** Wijs het gekozen gat toe aan een vrije chauffeur — de matrix én de
   *  planning worden server-side bijgewerkt, daarna verdwijnt het gat hier. */
  const wijsToe = async (kandidaat: { id: string; name: string }) => {
    if (!pick || assignBusy) return;
    setAssignBusy(kandidaat.id);
    try {
      const res = await apiFetch('/api/planning/assign-service', {
        method: 'POST',
        body: JSON.stringify({ date: pick.date, serviceNumber: pick.code, driverId: kandidaat.id }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) { meldSchrijffout('Toewijzen', { status: res.status, message: body.error }); return; }
      notify(`Dienst ${pick.code} toegewezen aan ${kandidaat.name}, de chauffeur krijgt een melding.`, 'success');
      setPick(null);
      await refetchGaps();
    } catch (err) {
      meldSchrijffout('Toewijzen', err);
    } finally {
      setAssignBusy(null);
    }
  };

  // Advies ophalen voor het gekozen gat: vrije chauffeurs, beoordeeld op
  // rusttijd (≥ 8u t.o.v. de aansluitende werkdagen) en de 6-dagenregel,
  // gesorteerd op wie dit jaar het minst inviel.
  useEffect(() => {
    if (!pick) { setAdvies(null); setAdviesError(''); return; }
    let cancelled = false;
    setPickLoading(true);
    setAdvies(null);
    setAdviesError('');
    fetchCoverageAdvies(pick.date, pick.code)
      .then((res) => { if (!cancelled) setAdvies(res); })
      .catch((e) => { if (!cancelled) setAdviesError(e?.message || 'Kon het advies niet laden.'); })
      .finally(() => { if (!cancelled) setPickLoading(false); });
    return () => { cancelled = true; };
  }, [pick]);

  // --- Dag-types beheren ---
  const dayTypeNames = useMemo(
    () => Array.from(new Set(dayTypes.map((d) => d.name.trim()).filter(Boolean))),
    [dayTypes],
  );

  // Nieuw dag-type bovenaan toevoegen (anders verdwijnt het onder de lange
  // chips-lijsten en lijkt "toevoegen" niets te doen) + naamveld focussen.
  const firstNameRef = useRef<HTMLInputElement | null>(null);
  const [focusTick, setFocusTick] = useState(0);
  // Uitklap-status per dag-type-kaart (vraag Jarno 20-08: met 60+ dienst-
  // chips per kaart werd het paneel onoverzichtelijk). Standaard dicht; een
  // nieuwe kaart opent meteen, anders valt er niets aan te vinken.
  const [openDayTypes, setOpenDayTypes] = useState<Set<number>>(new Set());
  const toggleDayTypeOpen = (i: number) =>
    setOpenDayTypes((prev) => {
      const next = new Set(prev);
      if (next.has(i)) next.delete(i); else next.add(i);
      return next;
    });

  const addDayType = () => {
    setDayTypes((prev) => [{ _k: sleutel(), name: '', services: [] }, ...prev]);
    // Nieuwe kaart komt vooraan: bestaande open indexen schuiven één op.
    setOpenDayTypes((prev) => new Set([0, ...Array.from(prev, (x) => x + 1)]));
    setFocusTick((t) => t + 1);
  };
  useEffect(() => {
    if (focusTick === 0) return;
    firstNameRef.current?.focus();
    firstNameRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [focusTick]);

  // Hernoemen raakt alleen de rij zelf: weekdagen, periodes en uitzonderingen
  // wijzen naar de rij (`LijstKeuze`). Leegmaken en hertypen, of onderweg de
  // naam van een andere lijst typen, verandert dus niets aan wie welke dag heeft.
  const wisDagtypeFout = (i: number) => { const k = dayTypes[i]?._k; if (k !== undefined) rijFouten.wisVeld(rijSleutel.dagtype(k)); };
  const updateDayTypeName = (i: number, name: string) => {
    wisDagtypeFout(i);
    setDayTypes((prev) => prev.map((dt, idx) => (idx === i ? { ...dt, name } : dt)));
  };

  const toggleService = (i: number, svc: string) => {
    wisDagtypeFout(i);
    setDayTypes((prev) => prev.map((dt, idx) => {
      if (idx !== i) return dt;
      const set = new Set(dt.services);
      if (set.has(svc)) set.delete(svc); else set.add(svc);
      return { ...dt, services: Array.from(set) };
    }));
  };

  const removeDayType = (i: number) => {
    const weg = dayTypes[i]?._k;
    setDayTypes((prev) => prev.filter((_, idx) => idx !== i));
    setOpenDayTypes((prev) => new Set(Array.from(prev).filter((x) => x !== i).map((x) => (x > i ? x - 1 : x))));
    // Haar dagen (weekdagen, periodes) zijn nu vanzelf leeg (`naamVanKeuze`);
    // haar uitzonderingen gaan mee weg.
    setUitzonderingKeuzes((prev) => prev.filter((o) => o.dayType !== weg));
  };

  const setWeekday = (dow: number, name: string) =>
    setWeekdagKeuzes((prev) => prev.map((x, idx) => (idx === dow ? kiesOpNaam(name, dayTypes) : x)));

  // --- Weekdag-periodes (vanaf een datum geldt een andere toewijzing) ---
  const addWeekdayPeriod = () =>
    setPeriodeKeuzes((prev) => [...prev, { _k: sleutel(), vanaf: '', weekdays: ['', '', '', '', '', '', ''] }]);
  const wisPeriodeFout = (i: number) => { const k = weekdayPeriods[i]?._k; if (k !== undefined) rijFouten.wisVeld(rijSleutel.periode(k)); };
  const setPeriodVanaf = (i: number, vanaf: string) => {
    wisPeriodeFout(i);
    setPeriodeKeuzes((prev) => prev.map((p, idx) => (idx === i ? { ...p, vanaf } : p)));
  };
  const setPeriodWeekday = (i: number, dow: number, name: string) => {
    wisPeriodeFout(i);
    setPeriodeKeuzes((prev) => prev.map((p, idx) => (idx === i ? { ...p, weekdays: p.weekdays.map((x, d) => (d === dow ? kiesOpNaam(name, dayTypes) : x)) } : p)));
  };
  const removeWeekdayPeriod = (i: number) =>
    setPeriodeKeuzes((prev) => prev.filter((_, idx) => idx !== i));

  // --- Kalender-voorzet: feestdagen + schoolvakanties 2026-2027 ------------
  // Zonder dit tikte de planner elke vakantie en feestdag handmatig in als
  // uitzondering — één vergeten krokusvakantie = wéér fantoomgaten. De
  // dag-type-koppeling is instelbaar; standaard fuzzy op de bestaande namen.
  const [kalFeest, setKalFeest, feestLijst] = useLijstKeuze(dayTypes);
  const [kalMaDiWo, setKalMaDiWo, maDiWoLijst] = useLijstKeuze(dayTypes);
  const [kalDo, setKalDo, doLijst] = useLijstKeuze(dayTypes);
  const [kalVr, setKalVr, vrLijst] = useLijstKeuze(dayTypes);
  // Standaard dicht, zoals de dag-type-kaarten (#385): het Instellen-paneel
  // moet scanbaar blijven — dit is een af-en-toe-actie, geen dagelijks werk.
  const [kalenderOpen, setKalenderOpen] = useState(false);
  // Validatiefout van de kalender-voorzet, inline bij de keuzes (fase C15)
  // — voorheen een toast die verdween voor je las wat er mis was.
  const [kalFout, setKalFout] = useState('');
  useEffect(() => {
    if (!config) return;
    const namen = (config.dayTypes || []).map((d) => d.name);
    const vind = (test: (n: string) => boolean) => namen.find((n) => test(n.toLowerCase())) ?? '';
    setKalFeest(kalFeest || vind((n) => n.includes('zondag')));
    setKalMaDiWo(kalMaDiWo || vind((n) => n.includes('ma/di/wo')));
    setKalDo(kalDo || vind((n) => n.includes('vakantie') && n.includes('donderdag')));
    setKalVr(kalVr || vind((n) => n.includes('vakantie') && n.includes('vrijdag')));
  }, [config]);
  const voegKalenderToe = () => {
    // Lokale kalenderdag, niet de UTC-dag: tussen 00:00 en 02:00 was
    // "vandaag" nog gisteren en werd een net verlopen feestdag toch voorgezet
    // terwijl de lijst eronder hem al als verlopen toonde (controle-ronde
    // 27-08, bevinding 27). Zelfde bron als overrideVandaag hieronder.
    const vandaag = isoDate(new Date());
    const { uitzonderingen, overgeslagen } = bouwKalenderUitzonderingen<LijstKeuze>({
      feestdagType: feestLijst,
      vakantieTypes: { maDiWo: maDiWoLijst, donderdag: doLijst, vrijdag: vrLijst },
      bestaande: overrides,
      vanafDatum: vandaag,
    });
    if (uitzonderingen.length === 0) {
      setKalFout(overgeslagen > 0 ? 'Alles uit de kalender staat al in de lijst.' : 'Kies eerst bij minstens één groep een dag-type.');
      return;
    }
    setKalFout('');
    setUitzonderingKeuzes((prev) => [...prev, ...uitzonderingen.map((u) => ({ ...u, _k: sleutel() }))]);
    notify(`${uitzonderingen.length} uitzondering${uitzonderingen.length === 1 ? '' : 'en'} voorgezet${overgeslagen > 0 ? ` (${overgeslagen} al gedekt)` : ''}, controleer de lijst en sla op.`, 'success');
  };
  // Voorgezet terwijl die lijst net verwijderd was: de dagen dragen dan alleen
  // haar naam. Komt er daarna een lijst met die naam bij, dan zijn het gewone
  // dagen van die lijst, anders bleven ze bij een nieuwe naam achter. Wie haar
  // naam even in de verkeerde kaart typt, of naast een lijst die zo heet een
  // langere naam begint, verplaatst er geen dag mee (tegenlezingen 22-12).
  useEffect(() => {
    setUitzonderingKeuzes((prev) => {
      const na = prev.map((o) => ({ ...o, dayType: volgNieuweLijst(o, dayTypes) }));
      return na.some((o, i) => o.dayType !== prev[i].dayType) ? na : prev;
    });
  }, [dayTypes]);

  // --- Uitzonderingen ---
  const addOverride = () => setUitzonderingKeuzes((prev) => [...prev, { _k: sleutel(), from: '', to: '', dayType: '' }]);
  const updateOverride = (i: number, field: keyof CoverageOverride, value: string) => {
    const k = overrides[i]?._k;
    if (k !== undefined) rijFouten.wisVeld(rijSleutel.uitzondering(k));
    setUitzonderingKeuzes((prev) => prev.map((o, idx) => (idx === i ? { ...o, [field]: field === 'dayType' ? kiesOpNaam(value, dayTypes) : value } : o)));
  };
  const removeOverride = (i: number) => setUitzonderingKeuzes((prev) => prev.filter((_, idx) => idx !== i));

  // Gesorteerd + verlopen gemarkeerd (nr. 5): de kalender-voorzet kan er
  // tientallen injecteren — chronologisch lezen en oude opruimen moet licht
  // blijven. De originele index reist mee voor de update/verwijder-handlers.
  const overrideVandaag = isoDate(new Date());
  const gesorteerdeOverrides = useMemo(
    () => overrides
      .map((o, i) => ({ o, i, verlopen: Boolean(o.to && o.to < overrideVandaag) }))
      .sort((a, b) => (a.o.from || '9999-99-99').localeCompare(b.o.from || '9999-99-99')),
    [overrides, overrideVandaag],
  );
  const verlopenAantal = gesorteerdeOverrides.filter((x) => x.verlopen).length;
  const ruimVerlopenOp = () => setUitzonderingKeuzes((prev) => prev.filter((o) => !(o.to && o.to < overrideVandaag)));

  // Inklap-status van de instellen-secties (nr. 4): het paneel moet één
  // scanbaar lijstje zijn — zelfde patroon als de kalender-sectie.
  const [weekdagenOpen, setWeekdagenOpen] = useState(false);
  const [uitzonderingenOpen, setUitzonderingenOpen] = useState(false);

  // Lijstenvoorstel uit de praktijk (nr. 2): wat rijdt er deze maand écht,
  // per dag-type — na een dienstregelingswissel is dat de kortste weg naar
  // kloppende lijsten.
  const [voorstelOpen, setVoorstelOpen] = useState(false);
  const [voorstelLaden, setVoorstelLaden] = useState(false);
  const [voorstellen, setVoorstellen] = useState<VerwachtingVoorstel[] | null>(null);
  const haalVoorstelOp = async () => {
    setVoorstelLaden(true);
    try {
      const res = await fetchExpectationVoorstel(from, to);
      setVoorstellen(Array.isArray(res?.voorstellen) ? res.voorstellen : []);
    } catch (e) {
      meldSchrijffout('Voorstel berekenen', e, () => void haalVoorstelOp());
    } finally {
      setVoorstelLaden(false);
    }
  };
  const pasVoorstelToe = (v: VerwachtingVoorstel) => {
    const codes = v.codes.map((c) => c.code);
    // Case-ongevoelig matchen: "Zaterdag" uit de Excel-kolom mag geen
    // duplicaat naast een geconfigureerd "zaterdag" aanmaken — de bestaande
    // naam (waar de weekdag-toewijzing naar wijst) blijft leidend.
    const zelfdeNaam = (naam: string) => naam.trim().toLowerCase() === v.dayType.trim().toLowerCase();
    setDayTypes((prev) => {
      const bestaat = prev.some((dt) => zelfdeNaam(dt.name));
      return bestaat
        ? prev.map((dt) => (zelfdeNaam(dt.name) ? { ...dt, services: codes } : dt))
        : [...prev, { _k: sleutel(), name: v.dayType, services: codes }];
    });
    notify(`Lijst voor “${v.dayType}” klaargezet (${aantal(codes.length, 'dienst', 'diensten')}), controleer en sla op.`, 'success');
  };

  // Onbewaarde instellingen (tranche 3A): vergeleken met wat er geladen of
  // laatst bewaard is, zonder de lokale rijsleutels. De momentopname valt
  // zodra de config binnen is; tabblad sluiten of herladen waarschuwt dan.
  const instellingenWaarden = {
    dayTypes: dayTypes.map(({ name, services }) => ({ name, services })),
    weekdays,
    weekdayPeriods: weekdayPeriods.map(({ vanaf, weekdays: w }) => ({ vanaf, weekdays: w })),
    overrides: overrides.map(({ from: van, to: tot, dayType }) => ({ from: van, to: tot, dayType })),
  };
  const { vuil: instellingenVuil, markeerSchoon: instellingenSchoon } = useVuil(instellingenWaarden, config !== null);
  useVerlaatWaarschuwing(instellingenVuil);

  // Na een geblokkeerde save: focus op het eerste ontbrekende veld (de
  // velden die ontbreken dragen aria-invalid; geen data-fout op de rij, dan
  // zou de uitklapknop vooraan de focus krijgen). De knop staat buiten elk
  // formulier, dus hier zelf; een tik later, zodat een net opengeklapte
  // sectie niet meer inert is.
  useEffect(() => {
    if (focusFout === 0) return;
    const t = window.setTimeout(() => focusEersteFout(instellingenRef.current), 0);
    return () => window.clearTimeout(t);
  }, [focusFout]);

  const handleSave = async () => {
    if (saving) return;
    // Een half ingevulde rij blokkeert (tranche 3A): vroeger viel ze stil
    // weg. Een volledig lege rij valt nog altijd weg, hieronder.
    const onvolledig = onvolledigeRijen({ dayTypes, weekdayPeriods, overrides });
    if (Object.keys(onvolledig).length > 0) {
      rijFouten.zet(onvolledig);
      const sleutels = Object.keys(onvolledig);
      if (sleutels.some((k) => k.startsWith('periode-'))) setWeekdagenOpen(true);
      if (sleutels.some((k) => k.startsWith('uitzondering-'))) setUitzonderingenOpen(true);
      setFocusFout((t) => t + 1);
      return;
    }
    rijFouten.wis();
    setSaving(true);
    try {
      // Dag-types: lege rijen weg (deels ingevuld is hierboven al
      // tegengehouden), dedupe (eerste wint).
      const seen = new Set<string>();
      const cleanDayTypes: CoverageDayType[] = [];
      for (const dt of dayTypes) {
        const name = dt.name.trim();
        if (!name || seen.has(name)) continue;
        seen.add(name);
        cleanDayTypes.push({ name, services: dt.services });
      }
      const validNames = new Set(cleanDayTypes.map((d) => d.name));
      const cleanWeekdays = weekdays.map((w) => (validNames.has(w) ? w : ''));
      const cleanOverrides = overrides
        .filter((o) => o.from && o.to && validNames.has(o.dayType))
        .map((o) => ({ from: o.from, to: o.to, dayType: o.dayType }));
      const cleanPeriods = weekdayPeriods
        .filter((p) => /^\d{4}-\d{2}-\d{2}$/.test(p.vanaf))
        .map((p) => ({ vanaf: p.vanaf, weekdays: p.weekdays.map((w) => (validNames.has(w) ? w : '')) }));
      await saveCoverageConfig({ dayTypes: cleanDayTypes, weekdays: cleanWeekdays, weekdayPeriods: cleanPeriods, overrides: cleanOverrides });
      instellingenSchoon();
      await refetchGaps();
      // Ook de app-brede dekking (dashboard, topbar-badge) volgt de nieuwe
      // verwachtingen, niet alleen dit scherm.
      void appData?.refreshCoverageGaps();
    } catch (e: unknown) {
      // Schrijffout = toast met vervolgstap; de kaart is voor laadfouten.
      // Opnieuw is veilig: de hele config gaat met één PUT.
      meldSchrijffout('Opslaan', e, () => void handleSave());
    } finally {
      setSaving(false);
    }
  };

  const dayLabel = formatShortDay; // gedeelde compacte dag-vorm (datum-consolidatie)

  const totalMissing = useMemo(() => gaps.reduce((sum, d) => sum + d.missing.length, 0), [gaps]);
  // Oorzaak-uitsplitsing voor de teller: een gat mét uitval-info komt door een
  // gemelde afwezigheid (één zieke collega kan de hele teller kleuren); een
  // kaal gat heeft écht nog geen chauffeur. Dat onderscheid vertelt in één
  // regel of het structureel is of niet.
  // Een dienst op naam van een account uit dienst (via een ruil, 05-11) is
  // een derde soort: geen afwezigheid, maar ook geen chauffeur.
  const uitvalSplit = useMemo(() => {
    let doorAfwezigheid = 0;
    let uitDienst = 0;
    const namen = new Set<string>();
    for (const d of gaps) {
      for (const svc of d.missing) {
        const info = d.uitval?.[normalizeCode(svc)];
        if (!info) continue;
        if (isUitDienstReden(info.reason)) { uitDienst += 1; continue; }
        doorAfwezigheid += 1;
        namen.add(info.name);
      }
    }
    return { doorAfwezigheid, uitDienst, zonderChauffeur: totalMissing - doorAfwezigheid - uitDienst, namen: [...namen] };
  }, [gaps, totalMissing]);
  const anyExpectations = useMemo(() => dayTypes.some((dt) => dt.services.length > 0), [dayTypes]);
  const planningTot = grensVan?.periode === `${from}|${to}` ? grensVan.tot : null;
  // Valt (een deel van) de maand na de grens, dan zegt het scherm dat; een
  // maand helemaal erna heeft geen dagen en is dus niet "alles ingevuld".
  const naGrens = !!planningTot && to > planningTot;
  const heleMaandNaGrens = !!planningTot && from > planningTot;
  // Een herkende dag staat altijd in de lijst, ook zonder open dienst: daar
  // koos de dekking zelf een andere lijst en de opmerking is er het enige
  // spoor van (tegenlezing 14-12). De andere opmerkingen ("Ook gepland", een
  // uitzondering) houden hun voorspelde lijst: zonder open dienst blijven die
  // dagen achter de filter, het zijvak telt ze.
  const visibleDays = onlyGaps ? gaps.filter((d) => d.missing.length > 0 || d.opmerking?.soort === 'herkend') : gaps;
  // De dag uit het adres in beeld brengen met de focus erop, één keer per
  // dag en pas als zijn rij er staat (zelfde afspraak als `brengRecordInBeeld`,
  // src/lib/recordLink.ts). Tabel (breed) en lijst (smal) staan allebei in de
  // DOM en een container query toont er één: de zichtbare rij is het doel.
  // Een dag zonder gat (en niet herkend) staat met "Alleen dagen met gaten"
  // niet in de lijst; dan blijft het scherm gewoon op de maand staan.
  const dagInLijst = !!dagParam && !zl.laden && visibleDays.some((d) => d.date === dagParam);
  const gebrachtRef = useRef<string | null>(null);
  useEffect(() => {
    if (!dagParam) { gebrachtRef.current = null; return; }
    if (!dagInLijst || gebrachtRef.current === dagParam) return;
    gebrachtRef.current = dagParam;
    requestAnimationFrame(() => {
      const rij = Array.from(document.querySelectorAll<HTMLElement>(`[data-record="${dagParam}"]`)).find((el) => el.getClientRects().length > 0);
      rij?.scrollIntoView({ block: 'center' });
      rij?.focus({ preventScroll: true });
    });
  }, [dagParam, dagInLijst]);
  /** De rij van de dag uit het adres: neutrale selectie (geen goud) en het doel voor de focus. */
  const dagRij = (datum: string) => (datum === dagParam
    ? { 'data-record': datum, tabIndex: -1, 'aria-current': 'true' as const }
    : { 'data-record': datum });
  const dagenMetGaten = useMemo(() => gaps.filter((d) => d.missing.length > 0).length, [gaps]);
  // Hoeveel dagen een opmerking dragen: niet elk daarvan staat in de lijst
  // zolang "Alleen dagen met gaten" aan staat, het zijvak zegt dat ze er zijn.
  const dagenMetOpmerking = useMemo(() => gaps.filter((d) => d.opmerking).length, [gaps]);

  // Zijvak "Deze maand": de cijfers die je anders uit de lijst moet tellen,
  // plus wat er ingesteld is en wanneer de planning voor het laatst geladen
  // is (afwerkingsronde 04-09).
  const zijvak = (
    // Geen tweede "Instellen" hier: de knop in de kop is de enige (P3).
    <Zijvak titel="Deze maand">
      {/* Zonder ingestelde verwachting zijn er geen gaten te tellen (de lijst
          zegt dan "nog niets ingesteld"); een los cijfer van een afwezige
          sprak dat tegen (O, 24-09). Eén bron: pas tellen als de lijst telt. */}
      <ZijvakRij label="Dagen met gaten" waarde={zl.laden ? '…' : !anyExpectations || heleMaandNaGrens ? '—' : dagenMetGaten} />
      <ZijvakRij label="Open diensten" waarde={zl.laden ? '…' : !anyExpectations || heleMaandNaGrens ? '—' : totalMissing} />
      {!zl.laden && dagenMetOpmerking > 0 && <ZijvakRij label="Dagen met een opmerking" waarde={dagenMetOpmerking} />}
      <ZijvakRij
        label="Dag-types"
        waarde={!config ? '…' : dayTypeNames.length === 0 ? 'nog niet ingesteld' : dayTypeNames.length}
        mono={!!config && dayTypeNames.length > 0}
      />
      <ZijvakRij label="Laatste import" waarde={laatsteImport ? formatDateHuman(laatsteImport) : '—'} />
    </Zijvak>
  );

  /** Uitleg bij het dag-type van een dag: waar komt het vandaan? */
  const bronUitleg = (bron?: DayTypeBron): string | undefined => {
    if (!bron) return undefined;
    // Dekking op De Lijn-codes (11-10): een code in kolom B of de dagtypekalender
    // bevestigt de keuze van de dekkingskalender (`code`), of koos zelf een
    // lijst van dezelfde periode (soort 'dagtype').
    const bevestiging = 'code' in bron && bron.code
      ? ` De Lijn-dagtype ${bron.code} uit de planning geeft dezelfde periode.`
      : 'zonderLijst' in bron && bron.zonderLijst
        ? ` De Lijn-dagtype ${bron.zonderLijst.code} (${bron.zonderLijst.label.toLowerCase()}) uit de planning heeft in de dekking geen lijst, dus geldt de dekkingskalender.`
        : 'anders' in bron && bron.anders
          ? ` De Lijn-dagtype ${bron.anders.code} (${bron.anders.label.toLowerCase()}) uit de planning zegt een andere soort dag, de uitzondering gaat voor.`
          : '';
    switch (bron.soort) {
      case 'excel': return 'Dag-type komt uit de Excel-import (kolom B) en gaat vóór alle instellingen.';
      case 'uitzondering': return `Via de uitzondering ${formatDatumDMJ(bron.from)} t/m ${formatDatumDMJ(bron.to)} (Instellen → Uitzonderingen).${bevestiging}`;
      case 'periode': return `Via de weekdagperiode vanaf ${formatDatumDMJ(bron.vanaf)} (Instellen → Standaard per weekdag).${bevestiging}`;
      case 'basis': return `Via de basis-weekdagtoewijzing (Instellen → Standaard per weekdag).${bevestiging}`;
      case 'dagtype': return `Via De Lijn-dagtype ${bron.code} (${bron.label.toLowerCase()}) uit de planning: de lijst “${bron.naam}” van dezelfde periode, want de dekkingskalender gaf een andere.`;
      default: return undefined;
    }
  };

  // Bouwstenen van één dag, gedeeld door de tabel (desktop) en de lijst
  // (telefoon), zodat beide precies hetzelfde tonen en doen.

  /** Dag-type als badge; met een bekende herkomst klapt een tik de uitleg open.
   *  De opmerking van de herkenning (shared/dekkingHerkenning.ts) staat er
   *  altijd bij, zonder tik: een andere lijst dan voorspeld is nooit stil. Bij
   *  een herkende lijst valt de uitleg weg, want de herkomst beschrijft dan de
   *  voorspelde lijst en niet de lijst op de badge. */
  const dagTypeVan = (d: DayGap) => {
    const uitleg = d.opmerking?.soort === 'herkend' ? undefined : bronUitleg(d.bron);
    const tekst = 'max-w-[15rem] text-xs font-medium leading-snug text-slate-500';
    const badge = <Badge tone="slate" className={cn('capitalize', d.dayType && 'text-slate-800')}>{d.dayType || '—'}</Badge>;
    return (
      <>
        {uitleg ? (
          <>
            {/* Herkomst van het dag-type ("waarom is dit di/vrij?"):
                tik/klik op de badge klapt de uitleg inline uit, een
                title alleen zou op touch onzichtbaar zijn. -m-2/p-2 =
                hit-slop zodat het doel raakbaar blijft zonder de rij
                te laten groeien. */}
            {/* rauw: badge-als-knop met hit-slop (-m-2/p-2), geen knopvorm */}
            <button
              type="button"
              onClick={() => setBronOpenDate((cur) => (cur === d.date ? null : d.date))}
              aria-expanded={bronOpenDate === d.date}
              aria-label={`Waarom is ${dayLabel(d.date)} een ${d.dayType || 'dag zonder type'}?`}
              title={uitleg}
              className="ios-pressable -m-2 rounded-xl p-2 text-left"
            >
              {/* Typedag = informatie, geen status: neutrale chip, geen goud (tranche 3B, 23-09). */}
              {badge}
            </button>
            {bronOpenDate === d.date && <p className={cn('mt-1.5', tekst)}>{uitleg}</p>}
          </>
        ) : badge}
        {d.opmerking && <p className={cn('mt-1.5', tekst)}>{d.opmerking.tekst}</p>}
      </>
    );
  };

  /** Gedekt = stille chip; een gat blijft rood (afwerking 04-09, nr. 6). */
  const dekkingVan = (d: DayGap) => {
    const ok = d.missing.length === 0;
    return <Badge tone={ok ? 'emerald' : 'red'} stil={ok} dot={!ok}>{d.covered}/{d.expected} gedekt</Badge>;
  };

  /** De open diensten als klikbare chips (kandidaten), plus de batchknop bij meer dan één gat. */
  const gatenVan = (d: DayGap) => (d.missing.length === 0 ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500"><Check size={14} className="text-emerald-700" /> volledig gedekt</span>
  ) : (
    <>
      <div className="flex flex-wrap gap-2">
        {d.missing.map((svc) => {
          // Gat door een gemelde afwezigheid: toon wie uitviel en
          // waarom ("4407 · Pascal Dumoulin · ziek"). Een dienst
          // die nooit toegewezen was, blijft een kale chip.
          // Vorm: min-h 36px + gap-2 — de oude 20px-chips met
          // 6px ertussen waren op een telefoon niet raakbaar.
          // De NAAM truncate't, de REDEN nooit (shrink-0): de
          // reden was juist de toevoeging. Redenkleur volgt de
          // statuskleurtaal app-breed: ziek rose, verlof
          // emerald, klein verlet blue (zelfde als dashboard-
          // aftelling) — rood blijft van het gat zelf, niet
          // van de persoon.
          const info = d.uitval?.[normalizeCode(svc)];
          const redenKleur = info?.reason === 'ziek'
            ? 'text-rose-700'
            : info?.reason === 'verlof'
              ? 'text-emerald-700'
              : info?.reason === 'klein verlet'
                ? 'text-blue-700'
                : info && isUitDienstReden(info.reason)
                  ? 'text-amber-700'
                  : 'text-slate-600';
          return (
            // rauw: dienst-chip met samengestelde inhoud (code · naam · reden) in de
            // rode gat-toon — Chip is niet klikbaar en FilterChip kent geen inhoud-slots
            <button
              key={svc}
              type="button"
              onClick={() => setPick({ date: d.date, code: svc })}
              title="Bekijk wie vrij is"
              className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg bg-red-100 text-red-800 px-2 py-1 text-xs font-semibold ring-1 ring-red-200 hover:bg-red-200 hover:ring-red-300 transition-colors cursor-pointer"
            >
              <span className="font-mono">{svc}</span>
              {info && (
                <span className="flex min-w-0 items-baseline gap-1 font-medium">
                  <span className="min-w-0 truncate text-red-700/90">· {info.name}</span>
                  <span className={cn('shrink-0', redenKleur)}>· {info.reason}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {/* Meerdere gaten op één dag: in één keer voorinvullen en toewijzen. */}
      {d.missing.length > 1 && (
        <div className="mt-2">
          <Button variant="secondary" size="sm" icon={<ListChecks size={14} />} onClick={() => void openBatch(d)}>
            Vul alle gaten van deze dag voor
          </Button>
        </div>
      )}
    </>
  ));

  return (
    <PageShell breed>
      <PageHeader
        view="dekking"
        title="Openstaande diensten"
        actions={(
          <>
          <VersheidRegel {...zl.versheid} />
          {/* Gedeelde maandnavigatie (één variant voor elke maandkalender). */}
          <MaandNavigatie
            label={`${MONTH_NAMES[monthIndex]} ${year}`}
            labelClassName="min-w-36"
            onVorige={() => setViewMonth(new Date(year, monthIndex - 1, 1))}
            onVolgende={() => setViewMonth(new Date(year, monthIndex + 1, 1))}
          >
            <Button
              variant="secondary"
              size="sm"
              icon={<Settings2 size={14} />}
              // Aan = neutrale keuzetoestand (zoals het actieve nav-item), geen goud:
              // goud is voor de primaire actie, focus en "nu" (tranche 3B, 23-09).
              className={cn('ml-1', showConfig && 'bg-surface-muted text-slate-900 ring-1 ring-hairline-strong')}
              aria-pressed={showConfig}
              onClick={() => setShowConfig((v) => !v)}
            >
              Instellen
            </Button>
          </MaandNavigatie>
          </>
        )}
      />

      {/* Desktop: instellingen + gatenlijst als hoofdkolom, het zijvak
          ernaast; de maandnavigatie blijft in de kop. */}
      <ZijvakLayout zijvak={zijvak}>
      {zl.fout && <Foutkaart compact={zl.laatstGeladen !== null} boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}

      {/* === Instellingen === */}
      {showConfig && (
        <InstellenPlek
          online={zl.online}
          staat={{
            config, dayTypes, dayTypeNames, weekdays, weekdayPeriods, overrides, gesorteerdeOverrides, verlopenAantal, openDayTypes, weekdagenOpen, uitzonderingenOpen, kalenderOpen, kalFeest, kalMaDiWo, kalDo, kalVr, kalFout, voorstelOpen, voorstelLaden, voorstellen, saving, rijFouten, rijSleutel, year, monthIndex, instellingenRef, firstNameRef,
          }}
          acties={{
            addDayType, updateDayTypeName, toggleService, toggleDayTypeOpen, removeDayType, setWeekday, addWeekdayPeriod, setPeriodVanaf, setPeriodWeekday, removeWeekdayPeriod, addOverride, updateOverride, removeOverride, ruimVerlopenOp, voegKalenderToe, setKalFeest, setKalMaDiWo, setKalDo, setKalVr, setKalFout, setKalenderOpen, setWeekdagenOpen, setUitzonderingenOpen, setVoorstelOpen, haalVoorstelOp, pasVoorstelToe, handleSave,
          }}
        />
      )}

      {/* Verwachtingen-vs-praktijk: structurele afwijkingen tussen de dag-
          type-lijsten en wat er echt gereden wordt. Zonder deze banner lezen
          die als "openstaande diensten" terwijl niemand ontbreekt (20-08). */}
      {expCheck.length > 0 && (
        <Card tone="warning" padding="md">
          <div className="flex items-start gap-3">
            <div className="rounded-2xl bg-amber-100 p-2 text-amber-700"><AlertTriangle size={18} /></div>
            <div className="min-w-0">
              <MicroLabel className="text-amber-700">Verwachtingen wijken af van de planning</MicroLabel>
              <p className="mt-1 text-sm font-medium text-amber-900">
                Sommige dag-type-lijsten sporen niet met wat er deze maand echt gereden wordt, meestal een dienstregelingswissel die nog niet in de dekkingsinstellingen verwerkt is. Pas de lijsten aan via Instellen.
              </p>
              <VerwachtingAfwijkingLijst afwijkingen={expCheck} />
            </div>
          </div>
        </Card>
      )}

      {/* === Gaten-overzicht ===
          Alleen als er verwachte diensten zijn en de maand geladen is: zonder
          instellingen staat hieronder de lege staat met de uitleg, en een
          rode telling erboven sprak die tegen (P3). Tijdens het laden is de
          telling nog onbekend, geen "alles ingevuld". */}
      {anyExpectations && !zl.laden && !(zl.fout && zl.laatstGeladen === null) && !heleMaandNaGrens && (
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <div className="flex items-center gap-2 text-sm">
          {totalMissing > 0 ? (
            <span className="inline-flex flex-wrap items-center gap-1.5 font-semibold text-red-700 tabular-nums">
              <AlertTriangle size={16} /> {totalMissing} niet-ingevulde {totalMissing === 1 ? 'dienst' : 'diensten'} deze maand
              {(uitvalSplit.doorAfwezigheid > 0 || uitvalSplit.uitDienst > 0) && (
                <span className="font-medium text-slate-500">
                 , {[
                   uitvalSplit.zonderChauffeur > 0 ? `${uitvalSplit.zonderChauffeur} zonder chauffeur` : '',
                   uitvalSplit.doorAfwezigheid > 0 ? `${uitvalSplit.doorAfwezigheid} door afwezigheid${uitvalSplit.namen.length === 1 ? ` (${uitvalSplit.namen[0]})` : ` (${uitvalSplit.namen.length} chauffeurs)`}` : '',
                   uitvalSplit.uitDienst > 0 ? `${uitvalSplit.uitDienst} op naam van iemand uit dienst` : '',
                 ].filter(Boolean).join(' · ')}
                </span>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-700"><Check size={16} className="text-emerald-700" /> {naGrens ? `Alle verwachte diensten t/m ${formatDatumDMJ(planningTot!)} zijn ingevuld` : 'Alle verwachte diensten zijn ingevuld'}</span>
          )}
        </div>
        <FilterChip active={onlyGaps} onClick={() => setOnlyGaps((v) => !v)}>
          Alleen dagen met gaten
        </FilterChip>
        {naGrens && <p className="w-full text-body-sm text-slate-500">De planning loopt tot en met {formatDatumDMJ(planningTot!)}.</p>}
      </div>
      )}

      {zl.fout && zl.laatstGeladen === null ? null : zl.laden ? (
        <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-3">
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i}><SkeletonTile /></div>
          ))}
        </div>
      ) : !anyExpectations ? (
        <EmptyState
          title="Nog geen verwachte diensten ingesteld"
          message='Open “Instellen” en kies per dag-type welke diensten horen te draaien, daarna ziet dit scherm elke onbemande dienst.'
        />
      ) : heleMaandNaGrens ? (
        <EmptyState title={`Nog geen planning voor ${MONTH_NAMES[monthIndex].toLowerCase()} ${year}.`} message={`De planning loopt tot en met ${formatDatumDMJ(planningTot!)}.`} />
      ) : visibleDays.length === 0 ? (
        // Loopt de maand voorbij de grens, dan zegt "niets open" alleen iets over de dagen tot die dag.
        <EmptyState variant="klaar" title={`Geen openstaande diensten ${naGrens ? `t/m ${formatDatumDMJ(planningTot!)}` : `in ${MONTH_NAMES[monthIndex].toLowerCase()} ${year}`}.`} message={naGrens ? `Alle verwachte diensten t/m ${formatDatumDMJ(planningTot!)} zijn ingevuld.` : 'Alle verwachte diensten zijn ingevuld.'} />
      ) : (
        // Breed: een echte tabel, Dag · Dekking · Openstaande diensten, met
        // de dag als rijkop. Past in haar kader (de laatste kolom breekt af),
        // dus `past` en een plakkende kop over een maand van dertig rijen.
        // Smal: dezelfde dagen als lijst, zelfde chips en knoppen.
        // Wissel via een container query i.p.v. md: naast zijbalk en zijvak
        // is deze kolom op 1024 px maar ±340 px breed, de tabel vraagt er
        // ±520 (e2e planning-tabellen). Een dag met een gat heeft geen getint
        // vlak meer: de rode dekkingspil en de rode chips zijn het signaal.
        <TableShell past className="@container" label={`Openstaande diensten ${MONTH_NAMES[monthIndex].toLowerCase()} ${year}`}>
          <div className="hidden @[36rem]:block">
            <Tabel>
              <StickyThead>
                <tr>
                  <Th className="w-44">Dag</Th>
                  <Th className="w-32">Dekking</Th>
                  <Th>Openstaande diensten</Th>
                </tr>
              </StickyThead>
              <tbody>
                {visibleDays.map((d) => (
                  <tr key={d.date} {...dagRij(d.date)} className={cn('focus-stil border-b border-hairline-subtle align-top last:border-b-0', d.date === dagParam && 'bg-slate-100/60')}>
                    <Th scope="row" className="whitespace-normal py-3 text-sm font-semibold text-slate-800">
                      <span className="block whitespace-nowrap">{hoofdletter(dayLabel(d.date))}</span>
                      <span className="mt-1 block font-normal">{dagTypeVan(d)}</span>
                    </Th>
                    <Td nowrap>{dekkingVan(d)}</Td>
                    <Td>{gatenVan(d)}</Td>
                  </tr>
                ))}
              </tbody>
            </Tabel>
          </div>
          <ul className="divide-y divide-hairline-subtle @[36rem]:hidden" aria-label={`Openstaande diensten ${MONTH_NAMES[monthIndex].toLowerCase()} ${year}`}>
            {visibleDays.map((d) => (
              <li key={d.date} {...dagRij(d.date)} className={cn('focus-stil space-y-2 px-4 py-3', d.date === dagParam && 'bg-slate-100/60')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="text-md font-semibold text-slate-800">{hoofdletter(dayLabel(d.date))}</p>
                    <div className="mt-1">{dagTypeVan(d)}</div>
                  </div>
                  <div className="shrink-0">{dekkingVan(d)}</div>
                </div>
                {gatenVan(d)}
              </li>
            ))}
          </ul>
        </TableShell>
      )}
      </ZijvakLayout>

      {/* Advies voor het gekozen gat: wie is vrij én bij wie past de dienst? */}
      <Modal open={!!pick} onClose={() => setPick(null)} maxWidth="sm" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
        {pick && (
          <>
          <ModalHeader
            eyebrow={`Kandidaten voor dienst ${pick.code}`}
            title={dayLabel(pick.date).replace(/^./, (c) => c.toUpperCase())}
            description={advies && advies.segmenten.length > 0 ? <span className="tabular-nums">{segmentenLabel(advies.segmenten)}</span> : undefined}
            onClose={() => setPick(null)}
          />
          <div className="flex-1 overflow-y-auto overscroll-contain p-6">

            {pickLoading ? (
              <div className="mt-5 flex items-center gap-3 text-slate-500">
                <BrandSpinner size={16} />
                <span className="text-sm font-bold">Advies berekenen…</span>
              </div>
            ) : adviesError ? (
              <p className="mt-5 text-sm font-semibold text-red-700">{adviesError}</p>
            ) : !advies || advies.kandidaten.length === 0 ? (
              <p className="mt-5 text-sm text-slate-500">Niemand is vrij op deze dag (geen dienst én geen verlof).</p>
            ) : (() => {
              const passend = advies.kandidaten.filter((k) => k.past);
              const nietPassend = advies.kandidaten.filter((k) => !k.past);
              return (
                <div className="mt-4 space-y-4">
                  {/* De collega-zin: zelfde feiten als de lijst, maar dan zoals
                      je ze tegen elkaar zegt — server-side opgebouwd. */}
                  <Card tone="accent" padding="none" className="px-4 py-3">
                    <MicroLabel className="text-oker-700">Advies</MicroLabel>
                    <p className="mt-1 text-sm font-semibold leading-snug text-slate-800">{advies.samenvatting}</p>
                  </Card>

                  {advies.tijdenOnbekend && (
                    <p className="text-xs font-semibold text-amber-800">
                      Dienst {pick.code} heeft geen tijden in het dienstoverzicht, de rustcheck kon niet, alleen de 6-dagenregel is toegepast.
                    </p>
                  )}

                  {passend.length > 0 ? (
                    <div>
                      <MicroLabel className="tabular-nums">Voorstel, {passend.length} passend</MicroLabel>
                      {/* Neutrale rijen met een groen icoon: een passende kandidaat is
                          informatie, het advies-label draagt de nadruk. */}
                      <div className="mt-2 flex flex-col gap-1.5">
                        {passend.map((k, i) => (
                          <div key={k.id} className="flex min-h-11 items-center gap-2 rounded-xl bg-surface-row ring-1 ring-hairline px-3 py-2">

                            <UserCheck size={16} className="text-emerald-700 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-1.5">
                                <span className="min-w-0 truncate text-sm font-bold text-slate-800">{k.name}</span>
                                {i === 0 && <Badge tone="oker" className="shrink-0">Advies</Badge>}
                              </div>
                              <p className="truncate text-xs font-medium text-slate-500 tabular-nums">{kandidaatMeta(k)}</p>
                            </div>
                            <Button
                              variant="secondary"
                              size="sm"
                              className="shrink-0"
                              disabled={!!assignBusy}
                              onClick={() => setAssignConfirm({ id: k.id, name: k.name, redenen: [] })}
                            >
                              {assignBusy === k.id ? 'Bezig…' : 'Wijs toe'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  ) : (
                    <p className="text-sm font-medium text-slate-500">
                      Niemand bij wie deze dienst zonder meer past, hieronder wie wél vrij is, met wat er wringt.
                    </p>
                  )}

                  {/* Ruil in één stap — alleen berekend als niemand direct past.
                      Bewust advies-zonder-knop: de planner voert de ruil zelf
                      uit (Maandplanning) en wijst daarna het gat toe. */}
                  {passend.length === 0 && advies.kettingen.length > 0 && (
                    <div>
                      <MicroLabel className="text-oker-700 tabular-nums">Via een ruil, {advies.kettingen.length} {advies.kettingen.length === 1 ? 'optie' : 'opties'}</MicroLabel>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {advies.kettingen.map((k) => (
                          <div key={`${k.vanId}-${k.naarId}`} className="rounded-xl bg-surface-field ring-1 ring-hairline px-3 py-2.5 text-sm font-medium text-slate-700">
                            <span className="font-bold">{k.naarNaam}</span> neemt dienst <span className="font-bold tabular-nums">{k.viaCode}</span> <span className="text-slate-500 tabular-nums">({k.viaTijden})</span> over van <span className="font-bold">{k.vanNaam}</span>, dan kan {k.vanNaam} dienst <span className="font-bold tabular-nums">{pick.code}</span> rijden. Beide schakels voldoen aan alle regels.
                          </div>
                        ))}
                      </div>
                      <p className="mt-1.5 text-xs font-medium text-slate-500">Uitvoeren: zet de dienst over via de cel in de Maandplanning en wijs daarna dienst {pick.code} hier toe.</p>
                    </div>
                  )}

                  {nietPassend.length > 0 && (
                    <div>
                      <MicroLabel className="text-rose-700 tabular-nums">Vrij, maar past niet, {nietPassend.length}</MicroLabel>
                      <div className="mt-2 flex flex-col gap-1.5">
                        {nietPassend.map((k) => (
                          <div key={k.id} className="flex min-h-11 items-center gap-2 rounded-xl bg-rose-50/60 ring-1 ring-rose-100 px-3 py-2">
                            <UserX size={16} className="text-rose-500 shrink-0" />
                            <div className="min-w-0 flex-1">
                              <span className="block truncate text-sm font-bold text-slate-800">{k.name}</span>
                              <p className="text-xs font-medium text-rose-700">{k.redenen.join(' · ')}</p>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              className="shrink-0"
                              disabled={!!assignBusy}
                              onClick={() => setAssignConfirm({ id: k.id, name: k.name, redenen: k.redenen })}
                            >
                              {assignBusy === k.id ? 'Bezig…' : 'Toch toewijzen'}
                            </Button>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}

                  <p className="text-xs font-medium text-slate-500">
                    Passend = die dag vrij, minstens {advies.minRustUren}u rust t.o.v. de aansluitende werkdagen, maximaal {advies.maxDagenNaElkaar} werkdagen na elkaar en geen schoolvervoerchauffeur. Kortste reeks werkdagen bovenaan, daarna wie dit jaar het minst inviel; toewijzen zet de dienst meteen in de planning en meldt het aan de chauffeur.
                  </p>
                </div>
              );
            })()}
          </div>
          </>
        )}
      </Modal>

      <ConfirmationModal
        open={!!assignConfirm}
        onClose={() => setAssignConfirm(null)}
        onConfirm={() => { const k = assignConfirm; setAssignConfirm(null); if (k) void wijsToe(k); }}
        title="Dienst toewijzen?"
        message={pick && assignConfirm
          ? `Dienst ${pick.code} op ${dayLabel(pick.date)} wordt toegewezen aan ${assignConfirm.name}.${assignConfirm.redenen.length > 0 ? ` Let op, dit wijkt af van het advies: ${assignConfirm.redenen.join(', en ')}.` : ''} De planning wordt meteen bijgewerkt en de chauffeur krijgt een melding.`
          : ''}
        confirmText="Toewijzen"
        cancelText="Annuleren"
        variant="warning"
      />

      {/* Alle gaten van één dag: batch-advies vooringevuld, per rij te corrigeren. */}
      <Modal open={!!batch} onClose={() => setBatch(null)} maxWidth="md" className="flex max-h-overlay flex-col !overflow-hidden !p-0" ariaLabel="Alle gaten van deze dag voorinvullen">
        {batch && (
          <>
            <ModalHeader
              eyebrow={`${batch.codes.length} openstaande diensten`}
              title={dayLabel(batch.date).replace(/^./, (c) => c.toUpperCase())}
              description="Het advies vult per dienst de best passende vrije chauffeur voor; twee diensten op deze dag krijgen nooit dezelfde. Pas aan waar nodig en wijs alles in één keer toe."
              onClose={() => setBatch(null)}
            />
            <div className="flex-1 space-y-2.5 overflow-y-auto overscroll-contain p-6">
              {batchLaden && (
                <div className="flex items-center gap-3 text-slate-500">
                  <BrandSpinner size={16} />
                  <span className="text-sm font-bold">Advies berekenen…</span>
                </div>
              )}
              {batch.codes.map((code) => {
                const sleutel = adviesSleutel(batch.date, code);
                const klaar = batchKlaar[sleutel];
                const advies = batchAdvies[sleutel];
                return (
                  <Card key={code} tone="muted" padding="none" className="space-y-2 px-3.5 py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span className="font-mono text-sm font-semibold text-slate-800 tabular-nums">Dienst {code}</span>
                      {klaar && <Badge tone="emerald" stil>Toegewezen aan {klaar}</Badge>}
                    </div>
                    {advies?.samenvatting && !klaar && (
                      <p className="text-xs font-medium text-slate-500">{advies.samenvatting}</p>
                    )}
                    {batchFouten[sleutel] && (
                      <p role="alert" className="text-xs font-semibold text-red-700">{batchFouten[sleutel]}</p>
                    )}
                    {!klaar && (
                      <Select
                        aria-label={`Chauffeur voor dienst ${code}`}
                        value={batchKeuze[sleutel] ?? ''}
                        disabled={batchBezig || !lijstKlaar(batch.date)}
                        onChange={(e) => setBatchKeuze((cur) => ({ ...cur, [sleutel]: e.target.value }))}
                      >
                        {/* Zonder matrix en bord geen kandidaten: een afwezige
                            stond anders even als vrij in de lijst. */}
                        <option value="">{lijstKlaar(batch.date) ? 'Kies een chauffeur…' : 'Kandidaten laden…'}</option>
                        {lijstKlaar(batch.date) && optiesVoor(batch.date, code).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
                      </Select>
                    )}
                  </Card>
                );
              })}
            </div>
            <div className="flex items-center justify-end gap-2 border-t border-hairline p-4">
              <Button variant="secondary" onClick={() => setBatch(null)}>Sluiten</Button>
              <Button variant="primary" disabled={batchLaden || batchTeDoen.length === 0} bezig={batchBezig} onClick={() => setBatchConfirm(true)}>
                Wijs alles toe ({batchTeDoen.length})
              </Button>
            </div>
          </>
        )}
      </Modal>
      <ConfirmationModal
        open={batchConfirm}
        onClose={() => setBatchConfirm(false)}
        onConfirm={() => { setBatchConfirm(false); void voerBatchUit(); }}
        title="Alle gaten van deze dag toewijzen?"
        message={batch
          ? `${batchTeDoen.length} ${batchTeDoen.length === 1 ? 'dienst' : 'diensten'} op ${dayLabel(batch.date)} ${batchTeDoen.length === 1 ? 'wordt' : 'worden'} in één keer toegewezen aan de gekozen chauffeurs. De planning wordt meteen bijgewerkt en elke chauffeur krijgt een melding; terugdraaien kan per dienst via de cel in de Maandplanning.`
          : ''}
        confirmText="Wijs alles toe"
        cancelText="Annuleren"
        variant="warning"
      />
    </PageShell>
  );
}
