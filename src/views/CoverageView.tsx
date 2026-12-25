import { useEffect, useMemo, useRef, useState } from 'react';
import { AllesToewijzenVenster } from '../components/dekking/AllesToewijzenVenster';
import { DienstToewijzenVenster } from '../components/dekking/DienstToewijzenVenster';
import { InstellenPlek, laadInstellenPaneel } from '../components/dekking/InstellenPlek';
import { OpenDienstenLijst } from '../components/dekking/OpenDienstenLijst';
import { useAllesToewijzen } from '../components/dekking/useAllesToewijzen';
import { useDekkingsInstellingen } from '../components/dekking/useDekkingsInstellingen';
import { useDienstToewijzen } from '../components/dekking/useDienstToewijzen';
import { useInstellenActies } from '../components/dekking/useInstellenActies';
import { Settings2, AlertTriangle, Check } from 'lucide-react';
import { cn } from '../lib/ui';
import { SkeletonTile } from '../components/Skeleton';
import { EmptyState, Foutkaart, PageHeader, PageShell, VersheidRegel } from '../components/ui';
import { useZelfLadend } from '../lib/zelfLadend';
import { apiFetch } from '../lib/api';
import { Button, FilterChip, MicroLabel } from '../components/primitives';
import { MaandNavigatie } from '../components/MaandNavigatie';
import { Card } from '../components/Card';
import { formatDateHuman, formatDatumDMJ, MONTH_NAMES } from '../lib/format';
import { Zijvak, ZijvakLayout, ZijvakRij } from '../components/Zijvak';
import {
  fetchCoverageGaps,
  fetchExpectationCheck,
  type DayGap,
} from '../lib/coverage';
import { isUitDienstReden, normalizeCode, type VerwachtingAfwijking } from '../../shared/coverageGaps';
import { VerwachtingAfwijkingLijst } from '../components/planningSignalen';
import { useRecordParam, useRouteParam } from '../app/router';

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
  const instellingen = useDekkingsInstellingen();
  const { config, dayTypes, dayTypeNames, configGeladen, laadConfig } = instellingen;
  const [gaps, setGaps] = useState<DayGap[]>([]);
  // Tot wanneer er planning is (24-11), uit hetzelfde antwoord als de gaten:
  // de server geeft geen dagen na die grens. Het hoort bij de periode van dat
  // antwoord, zodat na een maandwissel de regel van de vorige maand niet
  // blijft staan; null = geen grens of nog niet geladen, dan geen regel.
  const [grensVan, setGrensVan] = useState<{ periode: string; tot: string | null } | null>(null);
  // Verwachtingen-vs-praktijk voor de getoonde maand: structurele afwijkingen
  // tussen de dag-type-lijsten en wat er echt gereden wordt (fantoomgaten).
  const [expCheck, setExpCheck] = useState<VerwachtingAfwijking[]>([]);
  const [showConfig, setShowConfig] = useState(false);
  // Het paneel alvast ophalen zodra dit scherm openstaat: zo gaat Instellen
  // open zoals vroeger, zonder wachten. Een mislukte poging is stil; de klik
  // zelf probeert het opnieuw, met het vangnet (`haalInstellenPaneel` in `InstellenPlek.tsx`).
  useEffect(() => { laadInstellenPaneel().catch(() => {}); }, []);
  const [onlyGaps, setOnlyGaps] = useState(true);
  // Dag-type-badge aangetikt → herkomst-uitleg inline onder de badge. Een
  // title-tooltip alleen bestaat niet op touch, en dit scherm wordt juist op
  // iPhone/iPad gebruikt (controle-ronde 20-08).
  const [bronOpenDate, setBronOpenDate] = useState<string | null>(null);

  // `refetchGaps` staat verderop: pas na een toewijzing nodig.
  const allesToewijzen = useAllesToewijzen(() => refetchGaps());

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

  const dienstToewijzen = useDienstToewijzen(refetchGaps);

  const { staat, acties, setVoorstellen } = useInstellenActies(instellingen, { from, to, year, monthIndex, refetchGaps });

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
        <InstellenPlek online={zl.online} staat={staat} acties={acties} />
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
        <OpenDienstenLijst visibleDays={visibleDays} dagParam={dagParam} year={year} monthIndex={monthIndex} bronOpenDate={bronOpenDate} setBronOpenDate={setBronOpenDate} setPick={dienstToewijzen.setPick} openBatch={allesToewijzen.openBatch} />
      )}
      </ZijvakLayout>

      <DienstToewijzenVenster {...dienstToewijzen} />

      <AllesToewijzenVenster {...allesToewijzen} />
    </PageShell>
  );
}
