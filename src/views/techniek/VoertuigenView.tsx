import { useMemo, useRef, useState } from 'react';
import { Bus, Plus, ShieldCheck, Wrench, Zap } from 'lucide-react';
import type { User } from '../../types';
import { isStaf } from '../../types';
import {
  AANDRIJVING_LABEL, VOERTUIG_CATEGORIEEN, VOERTUIG_CATEGORIE_MEERVOUD, VOERTUIG_TYPE_LABEL,
  type VoertuigCategorie,
  VOERTUIG_VERVAL_LABEL, VOERTUIG_VERVAL_SOORTEN, voertuigNaam, type VoertuigVervalSoort,
} from '../../../shared/techniek';
import { cn } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { useRecordLink } from '../../app/useRecordLink';
import { RecordOnbekend } from '../../components/RecordOnbekend';
import {
  dagenTot, laadDefecten, laadVoertuigVervaldata, laadVoertuigen, zetVoertuigVervaldatum, type Defect, type Vehicle, type VehicleExpiry,
} from '../../lib/techniek';
import { EmptyState, Foutkaart, PageHeader, PageShell, VersheidRegel } from '../../components/ui';
import { OpsStat } from '../../components/ops';
import { SkeletonRow } from '../../components/Skeleton';
import { Card } from '../../components/Card';
import { Badge, Button, FilterChip, StatusBadge } from '../../components/primitives';
import { Tabel, TableShell, Td, Th } from '../../components/TabelBasis';
import { VervalPil } from '../../components/VervalPil';
import { VOERTUIG_STATUS } from '../../../shared/status';
import { CelKnop, SortTh, StickyThead, TableToolbar, rijKlik, useSort, useTabelVoorkeur } from '../../components/Table';
import { BewerkModal } from '../../components/voertuigen/BewerkModal';
import { DetailModal } from '../../components/voertuigen/DetailModal';

// De test van het verwijderen haalt het venster hier op.
export { BewerkModal };

type Filter = 'actief' | 'reserve' | 'uit_dienst' | 'alles' | 'verloopt';
type CategorieFilter = 'alle' | VoertuigCategorie;
const KOLOMMEN = [
  { key: 'nummerplaat', label: 'Nummerplaat' },
  { key: 'type', label: 'Type' },
  { key: 'aandrijving', label: 'Aandrijving' },
  ...VOERTUIG_VERVAL_SOORTEN.map((s) => ({ key: s, label: VOERTUIG_VERVAL_LABEL[s] })),
  { key: 'defecten', label: 'Open defecten' },
];

/** Vaste eerste kolom (de bus), zelfde recept als Dagadministratie en RapportTabel. */
const VASTE_KOLOM = 'sticky left-0 z-sticky bg-paper';

/**
 * Voertuigen (fase A Access-migratie, 13-09): het wagenpark met per bus de
 * drie vervaldata (keuring SBAT, brandblussers, tachograaf), het aantal open
 * defecten en, in het detail, de laatste werkprestaties. Staf beheert de
 * fiche; technieker en staf zetten vervaldata. Zelfde opbouw als
 * VervaldataView: tegels, toolbar, tabel op desktop, kaartlijst op mobiel.
 */


export function VoertuigenView({ currentUser }: { currentUser: User }) {
  const staf = isStaf(currentUser.role);
  const [voertuigen, setVoertuigen] = useState<Vehicle[]>([]);
  const [expiries, setExpiries] = useState<VehicleExpiry[]>([]);
  const [openDefecten, setOpenDefecten] = useState<Defect[]>([]);
  const [filter, setFilter] = useState<Filter>('actief');
  const [categorie, setCategorie] = useState<CategorieFilter>('alle');
  const [zoek, setZoek] = useState('');
  const [bewerk, setBewerk] = useState<{ voertuig: Vehicle | null } | null>(null);
  const sort = useSort<string>('kort');
  const voorkeur = useTabelVoorkeur('voertuigen', KOLOMMEN);

  // Een lijst die vertrok voor een vervaldatum bewaard was en daarna aankomt, kent die nog niet: dan vraagt het
  // scherm ze opnieuw. De fiche volgt de lijst, dus anders stond de oude datum daar weer (30-12).
  const bewaard = useRef(0);
  const zl = useZelfLadend(async () => {
    let bijVertrek = bewaard.current;
    const [v, eerste, d] = await Promise.all([laadVoertuigen(), laadVoertuigVervaldata(), laadDefecten({ status: 'open', limit: 2000 })]);
    let e = eerste;
    while (bijVertrek !== bewaard.current) { bijVertrek = bewaard.current; e = await laadVoertuigVervaldata(); }
    setVoertuigen(v); setExpiries(e); setOpenDefecten(d);
  }, { boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon de voertuigen niet laden.') });

  // Recordlink /techniek/voertuigen/<id>, zelfde patroon als Verlof,
  // Dienstruil en Dienstoverzicht (3C/P2): de fiche volgt de URL, dus een
  // refresh, een gedeelde link en Terug/Vooruit werken; een id dat niet (meer)
  // in de lijst staat geeft de nette melding in plaats van stil de lijst.
  const link = useRecordLink('voertuigen', voertuigen, zl.laatstGeladen !== null);
  const detail = link.staat === 'gevonden' ? link.record : null;

  const perVoertuig = useMemo(() => {
    const m = new Map<string, Partial<Record<VoertuigVervalSoort, VehicleExpiry>>>();
    for (const e of expiries) { const per = m.get(e.vehicleId) ?? {}; per[e.soort] = e; m.set(e.vehicleId, per); }
    return m;
  }, [expiries]);
  const defectenPer = useMemo(() => {
    const m = new Map<string, number>();
    for (const d of openDefecten) m.set(d.vehicleId, (m.get(d.vehicleId) ?? 0) + 1);
    return m;
  }, [openDefecten]);

  type Rij = { v: Vehicle; dagen: Partial<Record<VoertuigVervalSoort, number>>; eerste: number | null; defecten: number };
  const rijen = useMemo<Rij[]>(() => voertuigen.map((v) => {
    const per = perVoertuig.get(v.id) ?? {};
    const dagen: Partial<Record<VoertuigVervalSoort, number>> = {};
    for (const s of VOERTUIG_VERVAL_SOORTEN) { const e = per[s]; if (e) dagen[s] = dagenTot(e.validUntil); }
    const alle = Object.values(dagen).filter((n): n is number => Number.isFinite(n));
    return { v, dagen, eerste: alle.length ? Math.min(...alle) : null, defecten: defectenPer.get(v.id) ?? 0 };
  }), [voertuigen, perVoertuig, defectenPer]);

  const tellers = useMemo(() => ({
    actief: rijen.filter((r) => r.v.status === 'actief').length,
    elektrisch: rijen.filter((r) => r.v.status !== 'uit_dienst' && r.v.aandrijving === 'elektrisch').length,
    verloopt: rijen.filter((r) => r.v.status !== 'uit_dienst' && r.eerste !== null && r.eerste <= 30).length,
    metDefect: rijen.filter((r) => r.defecten > 0).length,
  }), [rijen]);

  const zoekTerm = zoek.trim().toLowerCase();
  const gefilterd = rijen
    .filter((r) => categorie === 'alle' || (r.v.categorie ?? 'bus') === categorie)
    .filter((r) => filter === 'alles' ? true : filter === 'verloopt' ? (r.v.status !== 'uit_dienst' && r.eerste !== null && r.eerste <= 30) : r.v.status === filter)
    .filter((r) => !zoekTerm || `${voertuigNaam(r.v)} ${r.v.busnr} ${r.v.nummerplaat ?? ''} ${r.v.merk ?? ''} ${r.v.chassisnr ?? ''}`.toLowerCase().includes(zoekTerm));
  const gesorteerd = sort.sorteer(gefilterd, (r, k) => {
    if (k === 'kort') return r.v.kortNr ?? 99999;
    if (k === 'nummerplaat') return r.v.nummerplaat ?? '';
    if (k === 'type') return r.v.type;
    if (k === 'aandrijving') return r.v.aandrijving ?? '';
    if (k === 'defecten') return r.defecten;
    if (k === 'eerste') return r.eerste;
    return r.dagen[k as VoertuigVervalSoort] ?? null;
  });

  /** Vervaldatum per soort (VervalPil); `metLabel` voor de kaart op de telefoon (daar is geen kolomkop). */
  const datumPil = (r: Rij, soort: VoertuigVervalSoort, metLabel: boolean) => {
    const e = perVoertuig.get(r.v.id)?.[soort];
    return <VervalPil key={soort} datum={e?.validUntil} dagen={e ? r.dagen[soort] : undefined} label={metLabel ? VOERTUIG_VERVAL_LABEL[soort] : undefined} />;
  };
  const statusBadge = (v: Vehicle) => <StatusBadge status={v.status} map={VOERTUIG_STATUS} stil className="whitespace-nowrap" />;

  const naOpslaan = (v: Vehicle) => {
    setVoertuigen((lijst) => (lijst.some((x) => x.id === v.id) ? lijst.map((x) => (x.id === v.id ? v : x)) : [...lijst, v]));
  };

  // De lege staat draagt dezelfde actie als de kopknop; dan hoort er maar
  // één gouden knop in beeld te staan (punt 13, 16-09).
  const legeStaat = voertuigen.length === 0 && !zl.laden && !zl.fout;

  return (
    <PageShell>
      <PageHeader
        view="voertuigen"
        title="Voertuigen"
        actions={(
          <>
            <VersheidRegel {...zl.versheid} />
            {staf && !legeStaat && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setBewerk({ voertuig: null })}>Voertuig toevoegen</Button>}
          </>
        )}
      />
      {link.staat === 'onbekend' && <RecordOnbekend soort="voertuig" onzijdig onSluit={link.sluit} />}
      {zl.fout && voertuigen.length > 0 && <Foutkaart compact boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}

      <div className="kpi-raster grid grid-cols-2 gap-3 md:grid-cols-4">
        <OpsStat icon={<Bus size={16} />} tone="slate" label="Actief" value={tellers.actief} sub="in dienst" onClick={() => setFilter('actief')} actief={filter === 'actief'} />
        <OpsStat icon={<Zap size={16} />} tone="slate" label="Elektrisch" value={tellers.elektrisch} sub="e-bussen" />
        <OpsStat icon={<ShieldCheck size={16} />} tone={tellers.verloopt > 0 ? 'amber' : 'slate'} label="Binnen 30 dagen" value={tellers.verloopt} sub={tellers.verloopt > 0 ? 'keuring of controle plannen' : 'alles in orde'} onClick={() => setFilter('verloopt')} actief={filter === 'verloopt'} />
        <OpsStat icon={<Wrench size={16} />} tone={tellers.metDefect > 0 ? 'amber' : 'slate'} label="Met open defect" value={tellers.metDefect} sub="in de gele boek" />
      </div>

      {zl.fout && voertuigen.length === 0 ? (
        <Foutkaart boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />
      ) : zl.laden && voertuigen.length === 0 ? (
        <Card padding="none" className="divide-y divide-hairline-subtle overflow-hidden" role="status" aria-busy="true" aria-label="Voertuigen worden geladen">
          <SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" />
        </Card>
      ) : voertuigen.length === 0 ? (
        <EmptyState title="Nog geen voertuigen" message={staf ? 'Voeg het eerste voertuig toe of draai de migratie met de seed.' : 'De planning voegt de voertuigen toe.'} action={staf ? <Button variant="primary" onClick={() => setBewerk({ voertuig: null })}>Voertuig toevoegen</Button> : undefined} />
      ) : (
        // TableShell standaard (schuiven in het kader): met alle vervalkolommen
        // aan is de tabel breder dan de kaart, ook op 1280 px naast de
        // zijbalk (B2, ronde 5) en op 1440 px. De kolomkop plakt dan niet
        // (zie StickyThead); de bus blijft als vaste eerste kolom staan
        // terwijl de vervalkolommen eronderdoor schuiven, zodat je altijd
        // ziet over welke bus een rij gaat.
        // Onder md een kaartlijst met dezelfde rijen.
        <TableShell
          label="Voertuigen"
          kop={(
            <TableToolbar
              zoek={zoek}
              onZoek={setZoek}
              placeholder="Zoek bus, nummerplaat, merk…"
              telling={`${gesorteerd.length} van ${rijen.length}`}
              dichtheid={voorkeur.dichtheid}
              kolommen={voorkeur.kolommen}
              filters={(
                <>
                  <FilterChip active={filter === 'actief'} onClick={() => setFilter('actief')}>Actief</FilterChip>
                  <FilterChip active={filter === 'reserve'} onClick={() => setFilter('reserve')}>Reserve</FilterChip>
                  <FilterChip active={filter === 'uit_dienst'} onClick={() => setFilter('uit_dienst')}>Uit dienst</FilterChip>
                  <FilterChip active={filter === 'verloopt'} onClick={() => setFilter('verloopt')}>Binnen 30 dagen</FilterChip>
                  <FilterChip active={filter === 'alles'} onClick={() => setFilter('alles')}>Alles</FilterChip>
                  <span className="mx-1 hidden h-5 w-px bg-slate-200 sm:inline-block" aria-hidden="true" />
                  <FilterChip active={categorie === 'alle'} onClick={() => setCategorie('alle')}>Alle categorieën</FilterChip>
                  {VOERTUIG_CATEGORIEEN.map((c) => <FilterChip key={c} active={categorie === c} onClick={() => setCategorie(c)}>{VOERTUIG_CATEGORIE_MEERVOUD[c]}</FilterChip>)}
                </>
              )}
            />
          )}
        >
          {gesorteerd.length === 0 ? (
            <div className="p-6"><EmptyState title={zoekTerm ? `Geen voertuigen voor “${zoek.trim()}”` : 'Geen voertuigen voor dit filter'} message="Pas de zoekterm of het filter aan." action={<Button variant="secondary" onClick={() => { setZoek(''); setFilter('alles'); }}>Zoekterm en filter wissen</Button>} /></div>
          ) : (
            <>
              <div className="hidden md:block">
                <Tabel className={voorkeur.tabelClass}>
                  <StickyThead>
                    <tr>
                      <SortTh kolom="kort" sort={sort} className={VASTE_KOLOM}>Bus</SortTh>
                      {voorkeur.zichtbaar('nummerplaat') && <SortTh kolom="nummerplaat" sort={sort}>Nummerplaat</SortTh>}
                      {voorkeur.zichtbaar('type') && <SortTh kolom="type" sort={sort}>Type</SortTh>}
                      {voorkeur.zichtbaar('aandrijving') && <SortTh kolom="aandrijving" sort={sort}>Aandrijving</SortTh>}
                      <Th>Status</Th>
                      {VOERTUIG_VERVAL_SOORTEN.filter((s) => voorkeur.zichtbaar(s)).map((s) => <SortTh key={s} kolom={s} sort={sort}>{VOERTUIG_VERVAL_LABEL[s]}</SortTh>)}
                      {voorkeur.zichtbaar('defecten') && <SortTh kolom="defecten" sort={sort} align="right">Open defecten</SortTh>}
                    </tr>
                  </StickyThead>
                  <tbody>
                    {gesorteerd.map((r) => (
                      // De bus is de knop (Tab + Enter opent de fiche); een klik
                      // ergens in de rij doet hetzelfde voor de muis.
                      <tr key={r.v.id} onClick={rijKlik(() => link.open(r.v.id))} className="group cursor-pointer border-b border-hairline-subtle last:border-b-0 transition-colors hover:bg-surface-soft-hover">
                        <Td nowrap className={cn(VASTE_KOLOM, 'transition-colors group-hover:bg-surface-soft-hover')}>
                          <CelKnop onClick={() => link.open(r.v.id)} label={`${voertuigNaam(r.v)} openen`}>
                            <span className="block font-semibold text-slate-800">{voertuigNaam(r.v)}</span>
                            <span className="block text-xs font-medium text-slate-500">{r.v.busnr}{r.v.merk ? ` · ${r.v.merk}` : ''}</span>
                          </CelKnop>
                        </Td>
                        {voorkeur.zichtbaar('nummerplaat') && <Td nowrap className="font-mono text-xs">{r.v.nummerplaat ?? '—'}</Td>}
                        {voorkeur.zichtbaar('type') && <Td nowrap>{VOERTUIG_TYPE_LABEL[r.v.type]}</Td>}
                        {voorkeur.zichtbaar('aandrijving') && <Td nowrap>{r.v.aandrijving ? AANDRIJVING_LABEL[r.v.aandrijving] : '—'}</Td>}
                        <Td nowrap>{statusBadge(r.v)}</Td>
                        {VOERTUIG_VERVAL_SOORTEN.filter((s) => voorkeur.zichtbaar(s)).map((s) => <Td key={s} nowrap>{datumPil(r, s, false)}</Td>)}
                        {voorkeur.zichtbaar('defecten') && <Td num className={r.defecten > 0 ? 'font-semibold text-amber-700' : 'text-slate-500'}>{r.defecten || '—'}</Td>}
                      </tr>
                    ))}
                  </tbody>
                </Tabel>
              </div>
              <div className="md:hidden divide-y divide-hairline-subtle">
                {gesorteerd.map((r) => (
                  // rauw: hele kaartrij (naam + pillen) is de knop die het detail opent
                  <button key={r.v.id} type="button" onClick={() => link.open(r.v.id)} className="ios-pressable flex min-h-11 w-full flex-col gap-2 px-5 py-3.5 text-left transition-colors hover:bg-surface-soft-hover">
                    <div className="flex items-baseline justify-between gap-3">
                      <p className="min-w-0 truncate text-sm font-semibold text-slate-800">{voertuigNaam(r.v)} <span className="font-medium text-slate-500">· {r.v.nummerplaat ?? r.v.busnr}</span></p>
                      {statusBadge(r.v)}
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {VOERTUIG_VERVAL_SOORTEN.map((s) => datumPil(r, s, true))}
                      {r.defecten > 0 && <Badge tone="amber" dot className="whitespace-nowrap">{r.defecten} open</Badge>}
                    </div>
                  </button>
                ))}
              </div>
            </>
          )}
        </TableShell>
      )}

      {detail && (
        <DetailModal
          key={detail.id}
          voertuig={detail}
          staf={staf}
          currentUser={currentUser}
          vervaldata={perVoertuig.get(detail.id) ?? {}}
          defecten={openDefecten.filter((d) => d.vehicleId === detail.id)}
          onClose={link.sluit}
          onBewerk={() => setBewerk({ voertuig: detail })}
          onVervaldatum={async (soort, validUntil, opmerking) => {
            await zetVoertuigVervaldatum(detail.id, { soort, validUntil: validUntil || null, opmerking: opmerking || null });
            bewaard.current += 1;
            setExpiries((lijst) => {
              const zonder = lijst.filter((e) => !(e.vehicleId === detail.id && e.soort === soort));
              return validUntil ? [...zonder, { vehicleId: detail.id, soort, validUntil, opmerking: opmerking || null }] : zonder;
            });
          }}
          onDefectGemeld={(d) => setOpenDefecten((lijst) => [d, ...lijst.filter((x) => x.id !== d.id)])}
          onDefectGewijzigd={(d) => setOpenDefecten((lijst) => lijst.map((x) => (x.id === d.id ? d : x)))}
        />
      )}
      {bewerk && (
        <BewerkModal
          voertuig={bewerk.voertuig}
          onClose={() => setBewerk(null)}
          onKlaar={(v) => { naOpslaan(v); setBewerk(null); }}
          onVerwijderd={(id) => { link.sluit(); setBewerk(null); setVoertuigen((lijst) => lijst.filter((x) => x.id !== id)); }}
        />
      )}
    </PageShell>
  );
}
