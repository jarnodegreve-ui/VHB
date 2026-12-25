import { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, Calendar, CheckCircle2, ChevronLeft, ChevronRight, Lock, Plus, Unlock } from 'lucide-react';
import type { User } from '../../types';
import { loonCodeSleutel } from '../../../shared/loon';
import { DAG_STATUS, dagOpenStatus, statusVan } from '../../../shared/status';
import { notify } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { aantal, formatDatumDMJ, formatDayLong, formatTijdstip } from '../../lib/format';
import { useRouteParam } from '../../app/router';
import { vandaagBrussel } from '../../lib/brussel';
import {
  bewaarRij, laadDag, laadLoonCodes, neemPlanningOver, openDag, schuifDag, sluitDag, verwijderRij,
  type DagDetail, type DagPrestatie, type DagVoorstel, type LoonCode,
} from '../../lib/loon';
import { EmptyState, Foutkaart, PageHeader, PageShell, VersheidRegel } from '../../components/ui';
import { Modal } from '../../components/Modal';
import { meldSchrijffout } from '../../lib/fouten';
import { autosaveOnrustig } from '../../lib/autosave';
import { SkeletonRow } from '../../components/Skeleton';
import { Card, CardHeader } from '../../components/Card';
import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import { ActieMenu } from '../../components/ActieMenu';
import { DateInput } from '../../components/Field';
import { Badge, Button, FilterChip, IconButton, TOON_NAAR_BADGE } from '../../components/primitives';
import { Tabel, TableShell, Th } from '../../components/TabelBasis';
import { StickyThead } from '../../components/Table';
import { HeropenModal } from '../../components/dagafsluiting/HeropenModal';
import { Rij, VASTE_KOLOM, type RijBody } from '../../components/dagafsluiting/Rij';
import { RijToevoegenModal } from '../../components/dagafsluiting/RijToevoegenModal';

/**
 * Dagafsluiting (fase B Access-migratie, 13-09): de planner bevestigt per
 * dag wat er werkelijk gereden is. Bij het openen wordt de planning van die
 * dag (matrix + goedgekeurde ruilen + verlof) gekopieerd; per chauffeur past
 * de planner de gereden code aan, vult overminuten (gewoon, nacht, extra
 * opdracht), de onvoorziene-dienst-premie, de kwaliteitsvlaggen en een
 * opmerking in, en sluit de dag af. Een afgesloten dag verandert alleen nog
 * via heropenen met reden. Vervangt het dagelijks intikken in Access.
 */
/** Dezelfde regel als de server (api/_lib/loonRoutes.ts). */
const TOEKOMST_MELDING = 'Dagadministratie kan enkel tot en met vandaag worden aangepast.';

export function DagafsluitingView({ currentUser, users }: { currentUser: User; users: User[] }) {
  const [datumParam, zetDatumParam] = useRouteParam(0);
  // Bovengrens = vandaag in Brussel (Jarno 23-09): het verleden blijft
  // bewerkbaar voor correcties, de toekomst niet. De server weigert het ook.
  const vandaag = vandaagBrussel();
  const gevraagd = datumParam && /^\d{4}-\d{2}-\d{2}$/.test(datumParam) ? datumParam : schuifDag(vandaag, -1);
  const datum = gevraagd > vandaag ? vandaag : gevraagd;
  const zetDatum = (d: string) => zetDatumParam(d > vandaag ? vandaag : d);
  // Een volgende dag bestaat tot en met vandaag, dezelfde grens als de pijl.
  const kanVolgende = datum < vandaag;
  // Voor "Afsluiten en volgende dag": het antwoord van de server kan komen
  // nadat de bevestiging gesloten is (Escape, terugknop) en de planner al
  // elders staat. Dan wisselt het scherm niet meer achter zijn rug.
  const datumNu = useRef(datum);
  datumNu.current = datum;
  const gemonteerd = useRef(false);
  useEffect(() => {
    gemonteerd.current = true;
    return () => { gemonteerd.current = false; };
  }, []);
  // Een link naar een dag in de toekomst: melden en naar vandaag.
  useEffect(() => {
    if (gevraagd <= vandaag) return;
    notify(TOEKOMST_MELDING, 'info');
    zetDatumParam(vandaag);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gevraagd, vandaag]);
  const [detail, setDetail] = useState<DagDetail | null>(null);
  const [voorstel, setVoorstel] = useState<DagVoorstel | null>(null);
  const [codes, setCodes] = useState<LoonCode[]>([]);
  const [bezig, setBezig] = useState(false);
  const [bevestigSluiten, setBevestigSluiten] = useState(false);
  // Welke van de twee afsluitknoppen loopt: die toont de bezig-stand.
  const [sluitDoor, setSluitDoor] = useState(false);
  const [heropenOpen, setHeropenOpen] = useState(false);
  const [rijToevoegen, setRijToevoegen] = useState(false);
  const [alleenAfwijkend, setAlleenAfwijkend] = useState(false);
  const isAdmin = currentUser.role === 'admin';
  void isAdmin;

  const zl = useZelfLadend(async () => {
    const [r, c] = await Promise.all([laadDag(datum), codes.length ? Promise.resolve(codes) : laadLoonCodes()]);
    setCodes(c);
    // Een antwoord dat pas aankomt nadat de planner al naar een andere dag
    // ging, hoort niet onder die andere datum te staan (rijen en status van
    // de verkeerde dag); de laadbeurt van de dag in beeld vult het scherm.
    if (datumNu.current !== datum) return;
    if ('detail' in r) { setDetail(r.detail); setVoorstel(null); } else { setDetail(null); setVoorstel(r.voorstel); }
  }, { deps: [datum], boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon de dag niet laden.') });
  // Stil herladen na een schrijfactie die de hele dag raakt (overnemen,
  // mislukte rij-patch): geen skelet over een gevulde tabel.
  const load = () => zl.ververs();

  const codeMap = useMemo(() => new Map(codes.map((c) => [c.code, c])), [codes]);
  const dienstCodes = useMemo(() => codes.filter((c) => c.dienstType === 'lijn').sort((a, b) => a.code.localeCompare(b.code, 'nl', { numeric: true })), [codes]);
  const variaCodes = useMemo(() => codes.filter((c) => c.dienstType !== 'lijn').sort((a, b) => a.code.localeCompare(b.code, 'nl')), [codes]);
  const afgesloten = detail?.dag.status === 'afgesloten';
  const rijen = detail?.rijen ?? [];
  const afwijkend = (r: DagPrestatie) => loonCodeSleutel(r.planningCode) !== loonCodeSleutel(r.geredenCode);
  const tellers = useMemo(() => ({
    rijen: rijen.length,
    afwijkend: rijen.filter(afwijkend).length,
    overmin: rijen.reduce((s, r) => s + r.overmin + r.overminNacht + r.overminExtra, 0),
    premies: rijen.filter((r) => r.onvPremie).length,
    zonderCode: rijen.filter((r) => !loonCodeSleutel(r.geredenCode)).length,
    onbekend: rijen.filter((r) => loonCodeSleutel(r.geredenCode) && !codeMap.has(loonCodeSleutel(r.geredenCode))).length,
  }), [rijen, codeMap]);

  const vervang = (p: DagPrestatie) => setDetail((d) => (d ? { ...d, rijen: d.rijen.map((r) => (r.id === p.id ? p : r)) } : d));

  // Autosave per cel (tranche 3A): elke cel bewaart zelf en toont zijn
  // stand (src/lib/autosave.ts). Een mislukte cel houdt de getypte waarde
  // met de reden en "Opnieuw"; er wordt niets stil teruggezet of herladen.
  // `datum` zit in de closure: een save die loopt terwijl je naar een
  // andere dag gaat, schrijft nog altijd naar zijn eigen dag.
  const bewaarVoor = (r: DagPrestatie) => (body: RijBody) => bewaarRij(datum, r.id, body);

  const doeOpen = async () => {
    setBezig(true);
    try { setDetail(await openDag(datum)); setVoorstel(null); notify('Dag geopend met de planning van vandaag.', 'success'); }
    catch (err) { meldSchrijffout('Dag openen', err); }
    finally { setBezig(false); }
  };
  // `door` = "Afsluiten en volgende dag": pas na een geslaagde afsluiting naar
  // de volgende dag, langs dezelfde weg als de dagnavigatie (zetDatum, dus
  // nooit voorbij vandaag). Loopt er op dat moment nog een autosave of is er
  // een cel mislukt (autosaveOnrustig), dan wisselt het scherm niet: komt die
  // save na de afsluiting aan, dan weigert de server hem, en die weigering
  // hoort bij de cel op deze dag te staan, niet tien seconden in een toast op
  // de volgende. De planner gaat dan zelf verder met "Volgende dag" in de kop.
  // Mislukt het afsluiten, dan blijft de bevestiging open met de melding en
  // wisselt er niets.
  const doeSluiten = async (door = false) => {
    setBezig(true);
    setSluitDoor(door);
    try {
      const dag = await sluitDag(datum);
      // Alleen op het detail van de dag die afgesloten is, nooit op dat van
      // een andere dag die intussen in beeld staat.
      setDetail((d) => (d && d.dag.datum === datum ? { ...d, dag } : d));
      setBevestigSluiten(false);
      notify(`${formatDayLong(datum)} afgesloten.`, 'success');
      if (door && gemonteerd.current && datumNu.current === datum) {
        if (autosaveOnrustig()) notify('Een cel was nog niet bewaard. Je blijft op deze dag, kijk de rijen na.', 'info');
        else zetDatum(schuifDag(datum, 1));
      }
    }
    catch (err) { meldSchrijffout('Afsluiten', err); }
    finally { setBezig(false); }
  };
  const doeOvernemen = async (rijId?: string) => {
    setBezig(true);
    try { const r = await neemPlanningOver(datum, rijId); notify(`${aantal(r.aangepast, 'rij', 'rijen')} aangepast, ${r.toegevoegd} toegevoegd.`, 'success'); await load(); }
    catch (err) { meldSchrijffout('Overnemen', err); }
    finally { setBezig(false); }
  };
  const doeVerwijderen = async (r: DagPrestatie) => {
    try { await verwijderRij(datum, r.id); setDetail((d) => (d ? { ...d, rijen: d.rijen.filter((x) => x.id !== r.id) } : d)); notify('Rij verwijderd.', 'success'); }
    catch (err) { meldSchrijffout('Verwijderen', err, () => void doeVerwijderen(r)); }
  };

  const codeLabel = (code: string | null | undefined) => {
    const s = loonCodeSleutel(code);
    if (!s) return '—';
    return codeMap.get(s)?.codeWeergave ?? String(code);
  };
  const zichtbareRijen = alleenAfwijkend ? rijen.filter((r) => afwijkend(r) || r.overmin + r.overminNacht + r.overminExtra !== 0 || r.onvPremie) : rijen;

  // Label en toon uit DAG_STATUS; een open dag blijft een gekleurde chip. Een
  // dag na vandaag zonder detail is "Nog niet geopend", anders "Niet geopend".
  const dagStatus = statusVan(DAG_STATUS, dagOpenStatus(datum, vandaag, !!detail, afgesloten));
  const statusBadge = (
    <Badge tone={TOON_NAAR_BADGE[dagStatus.toon]} dot stil={!detail || afgesloten} className="whitespace-nowrap">{dagStatus.label}</Badge>
  );

  return (
    <PageShell>
      <PageHeader
        view="dagafsluiting"
        title="Dagadministratie"
        actions={(
          <>
            <AanwezigOpScherm />
            <VersheidRegel {...zl.versheid} />
            {detail && !afgesloten && <Button variant="primary" icon={<Lock size={16} />} onClick={() => setBevestigSluiten(true)} disabled={bezig}>Dag afsluiten</Button>}
            {/* Afgesloten: door naar de volgende dag zonder de pijl te zoeken.
                Alleen als het detail van déze dag is: na een dagwissel staat
                de vorige dag nog even in beeld tot de nieuwe geladen is, en
                dan zou een tweede klik een dag overslaan. */}
            {detail && afgesloten && kanVolgende && detail.dag.datum === datum && (
              <Button variant="secondary" iconRechts={<ChevronRight size={16} />} onClick={() => zetDatum(schuifDag(datum, 1))}>Volgende dag</Button>
            )}
            {detail && afgesloten && (
              <ActieMenu size="sm" items={[{ label: 'Dag heropenen', icon: <Unlock size={16} />, onClick: () => setHeropenOpen(true) }]} />
            )}
          </>
        )}
      />

      {/* Datumnavigatie */}
      <Card padding="sm" className="flex flex-wrap items-center gap-2">
        {/* Telefoon: pijlen + datumveld zijn samen één volle rij, status en
            Gisteren schuiven naar een tweede rij. Stonden ze in dezelfde
            wrap-rij, dan kreeg het datumveld (flex-1, basis 0) alleen de
            restruimte en bleef op 375/390 px enkel het kalendericoon over.
            De lange dagnaam staat al in het veld, dus die komt pas vanaf md. */}
        <div className="flex w-full min-w-0 items-center gap-2 md:w-auto">
          <IconButton label="Vorige dag" onClick={() => zetDatum(schuifDag(datum, -1))}><ChevronLeft size={18} /></IconButton>
          <div className="min-w-0 flex-1 md:flex-none md:w-44"><DateInput value={datum} max={vandaag} maxMelding={TOEKOMST_MELDING} wisbaar={false} onChange={zetDatum} aria-label="Dag" /></div>
          <IconButton label="Volgende dag" disabled={datum >= vandaag} title={datum >= vandaag ? TOEKOMST_MELDING : undefined} onClick={() => zetDatum(schuifDag(datum, 1))}><ChevronRight size={18} /></IconButton>
        </div>
        <p className="hidden md:block min-w-0 flex-1 truncate text-sm font-semibold text-slate-800">{formatDayLong(datum)}</p>
        {statusBadge}
        <Button variant="ghost" size="sm" className="ml-auto md:ml-0" icon={<Calendar size={14} />} onClick={() => zetDatum(schuifDag(vandaag, -1))}>Gisteren</Button>
      </Card>

      {zl.fout && (detail || voorstel) && <Foutkaart compact boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}

      {zl.fout && !detail && !voorstel ? (
        <Foutkaart boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />
      ) : zl.laden && !detail && !voorstel ? (
        <Card padding="none" className="divide-y divide-hairline-subtle overflow-hidden" role="status" aria-busy="true" aria-label="Dag wordt geladen"><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /></Card>
      ) : voorstel ? (
        <Card className="space-y-4">
          <CardHeader title="Dag openen" description={voorstel.inPlanning ? `De planning kent ${voorstel.voorstel.filter((v) => v.planningCode).length} van de ${voorstel.voorstel.length} chauffeurs een code toe. Bij het openen wordt die gekopieerd als startpunt; daarna pas je aan wat anders liep.` : 'Deze dag staat niet in de geïmporteerde planning. Je kunt hem toch openen en alles handmatig invullen.'} />
          {!voorstel.inPlanning && <Card tone="warning" padding="sm" className="text-xs text-amber-800">Geen planning voor deze dag: importeer eerst de periode in Beheer planning, of open de dag leeg.</Card>}
          <div className="flex flex-wrap gap-1.5">
            {voorstel.voorstel.slice(0, 60).map((v) => (
              <Badge key={v.userId} tone={v.planningCode ? 'slate' : 'amber'} stil className="whitespace-nowrap">{v.naam}: {v.planningCode ?? 'geen'}</Badge>
            ))}
          </div>
          <div className="flex justify-end"><Button variant="primary" icon={<Unlock size={16} />} onClick={() => void doeOpen()} disabled={bezig}>{bezig ? 'Bezig…' : 'Dag openen'}</Button></div>
        </Card>
      ) : detail ? (
        <>
          {detail.planningAfwijkingen.length > 0 && (
            <Card tone={afgesloten ? 'muted' : 'warning'} padding="sm" className="space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-800"><AlertTriangle size={16} /> Planning is intussen gewijzigd voor {detail.planningAfwijkingen.length} {detail.planningAfwijkingen.length === 1 ? 'chauffeur' : 'chauffeurs'}</p>
                {!afgesloten && <Button variant="secondary" size="sm" onClick={() => void doeOvernemen()} disabled={bezig}>Planning overnemen (onaangeraakte rijen)</Button>}
              </div>
              <ul className="flex flex-wrap gap-1.5 text-xs">
                {detail.planningAfwijkingen.map((a) => (
                  <li key={a.userId} className="inline-flex items-center gap-1 rounded-md bg-paper px-2 py-1 ring-1 ring-hairline">
                    <span className="font-semibold">{a.naam}</span>: {codeLabel(a.huidigeCode)} → {codeLabel(a.planningCode)}{a.bewerkt ? ' (bewerkt)' : ''}
                    {!afgesloten && a.rijId && <Button variant="ghost" size="sm" className="!px-1.5 !py-0.5 text-xs" onClick={() => void doeOvernemen(a.rijId!)}>overnemen</Button>}
                  </li>
                ))}
              </ul>
            </Card>
          )}
          {detail.ontbrekendeCodes.length > 0 && (
            <Card tone="danger" padding="sm" className="text-xs text-red-800">Onbekende looncodes op deze dag: {detail.ontbrekendeCodes.join(', ')}. Voeg ze toe in Looncontrole › Looncodes, anders vallen die rijen uit de export.</Card>
          )}

          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
            {/* Elk stuk blijft heel op één regel, het puntje hoort bij zijn stuk. */}
            <span className="whitespace-nowrap font-semibold text-slate-800">{aantal(tellers.rijen, 'rij', 'rijen')}</span>
            <span className="whitespace-nowrap">· {tellers.afwijkend} afwijkend van de planning</span>
            <span className="whitespace-nowrap">· {aantal(tellers.overmin, 'overminuut', 'overminuten')}</span>
            <span className="whitespace-nowrap">· {aantal(tellers.premies, 'premie', 'premies')}</span>
            {tellers.zonderCode > 0 && <span className="whitespace-nowrap text-amber-700">· {tellers.zonderCode} zonder code</span>}
            <span className="ml-auto" />
            <FilterChip active={alleenAfwijkend} onClick={() => setAlleenAfwijkend((v) => !v)}>Alleen afwijkingen</FilterChip>
            {!afgesloten && <Button variant="secondary" size="sm" icon={<Plus size={14} />} onClick={() => setRijToevoegen(true)}>Rij toevoegen</Button>}
          </div>

          {zichtbareRijen.length === 0 ? (
            <EmptyState variant="klaar" title={alleenAfwijkend ? 'Geen afwijkingen' : 'Geen chauffeurs'} message={alleenAfwijkend ? 'Iedereen reed zoals gepland, zonder overminuten of premie.' : 'Er staan geen chauffeurs op deze dag.'} />
          ) : (
            // Eén set cellen, twee opmaken (tranche 3B.2). Vanaf md een tabel
            // die in haar kader schuift, met de chauffeur als vaste kolom
            // (TableShell standaard: met de keuzelijsten en het opmerkingveld
            // is ze ±1280 px breed, gemeten, dus ook op 1440 px breder dan de
            // kaart; `sticky` zou haar vanaf xl afknippen). Onder md
            // wordt elke rij met CSS een kaart per chauffeur (grid op de `tr`,
            // kopje per cel). Bewust CSS en geen tweede lijst: de cellen zijn
            // autosave-velden (defaultValue, eigen stand per cel); een aparte
            // kaartlijst zou elke cel twee keer mounten en bij het draaien van
            // de telefoon over het breekpunt een getypte, nog niet bewaarde
            // waarde weggooien.
            <TableShell label={`Dagadministratie ${formatDatumDMJ(datum)}`}>
                <Tabel className="md:min-w-[56rem] max-md:block">
                  <StickyThead className="max-md:hidden">
                    <tr>
                      <Th className={VASTE_KOLOM}>Chauffeur</Th>
                      <Th>Planning</Th>
                      <Th>Gereden</Th>
                      <Th num title="Overminuten gewoon">Over</Th>
                      <Th num title="Overminuten nacht">Nacht</Th>
                      <Th num title="Overminuten extra opdracht">Extra</Th>
                      <Th title="Onvoorziene-dienst-premie">Premie</Th>
                      <Th>Kwaliteit</Th>
                      <Th>Opmerking</Th>
                      {!afgesloten && <Th className="text-right">Acties</Th>}
                    </tr>
                  </StickyThead>
                  <tbody className="max-md:block max-md:divide-y max-md:divide-hairline-subtle">
                    {zichtbareRijen.map((r) => (
                      <Rij key={r.id} r={r} afgesloten={Boolean(afgesloten)} afwijkend={afwijkend(r)} dienstCodes={dienstCodes} variaCodes={variaCodes} codeMap={codeMap} bewaar={bewaarVoor(r)} onBewaard={vervang} onVerwijder={() => void doeVerwijderen(r)} />
                    ))}
                  </tbody>
                </Tabel>
            </TableShell>
          )}
          {detail.dag.status === 'afgesloten' && (
            <p className="text-xs text-slate-500">Afgesloten op {detail.dag.afgeslotenOp ? formatTijdstip(detail.dag.afgeslotenOp) : '?'}{detail.dag.heropendReden ? ` · eerder heropend: ${detail.dag.heropendReden}` : ''}</p>
          )}
        </>
      ) : null}

      {/* vast: zolang de afsluiting op de server wacht, sluiten Escape, de
          terugknop, de achtergrond en Annuleren het venster niet. */}
      <Modal open={bevestigSluiten} onClose={() => setBevestigSluiten(false)} vast={bezig} maxWidth="sm" ariaLabel="Dag afsluiten">
        <div className="p-6">
          <CardHeader title={`${formatDayLong(datum)} afsluiten?`} description="Daarna kan de dag alleen nog via heropenen (met reden) veranderen." />
          <ul className="mt-3 space-y-1 text-sm text-slate-700">
            <li>{aantal(tellers.rijen, 'chauffeur', 'chauffeurs')}, {tellers.afwijkend} afwijkend van de planning</li>
            <li>{aantal(tellers.overmin, 'overminuut', 'overminuten')} in totaal, {aantal(tellers.premies, 'premie', 'premies')}</li>
            {tellers.zonderCode > 0 && <li className="font-semibold text-amber-700">{tellers.zonderCode} zonder code (die vallen uit de export)</li>}
            {tellers.onbekend > 0 && <li className="font-semibold text-red-700">{tellers.onbekend} met een onbekende looncode</li>}
          </ul>
          {/* Eén gouden knop (Afsluiten, zoals het was); de tweede staat op een
              eigen regel, want drie naast elkaar passen niet in dit venster.
              Op vandaag bestaat ze niet: er is geen volgende dag. */}
          <div className="mt-5 flex flex-wrap gap-3">
            <Button variant="ghost" className="flex-1" onClick={() => setBevestigSluiten(false)} disabled={bezig}>Annuleren</Button>
            <Button variant="primary" className="flex-1" icon={<CheckCircle2 size={16} />} onClick={() => void doeSluiten()} disabled={bezig}>{bezig && !sluitDoor ? 'Bezig…' : 'Afsluiten'}</Button>
            {kanVolgende && (
              <Button variant="secondary" full iconRechts={<ChevronRight size={16} />} onClick={() => void doeSluiten(true)} bezig={bezig && sluitDoor} disabled={bezig}>Afsluiten en volgende dag</Button>
            )}
          </div>
        </div>
      </Modal>

      {heropenOpen && <HeropenModal datum={datum} onClose={() => setHeropenOpen(false)} onKlaar={(dag) => { setDetail((d) => (d ? { ...d, dag } : d)); setHeropenOpen(false); }} />}
      {rijToevoegen && detail && (
        <RijToevoegenModal
          datum={datum}
          users={users.filter((u) => u.role === 'chauffeur' && u.isActive !== false)}
          onClose={() => setRijToevoegen(false)}
          onKlaar={(p) => { setDetail((d) => (d ? { ...d, rijen: [...d.rijen, p] } : d)); setRijToevoegen(false); }}
        />
      )}
    </PageShell>
  );
}
