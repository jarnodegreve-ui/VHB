import { useEffect, useMemo, useState } from 'react';
import { BarChart3, Clock, ClipboardList, Pencil, Plus, Trash2 } from 'lucide-react';
import type { User } from '../../types';
import { notify } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { Callout } from '../Callout';
import { ToonMeer, useToonMeer } from '../ToonMeer';
import { formatShortDay } from '../../lib/format';
import { metOngedaan } from '../../lib/ongedaan';
import { laadVoertuigen, laadWerkRapport, laadWerkprestaties, maakWerkprestatie, urenMetEenheid, urenTekst, vandaagIso, verwijderWerkprestatie, type Vehicle, type WerkRapport, type Werkprestatie } from '../../lib/techniek';
import { EmptyState, Foutkaart, PageHeader, PageShell, VersheidRegel } from '../ui';
import { LegeLijst } from '../illustraties';
import { meldSchrijffout } from '../../lib/fouten';
import { OpsStat } from '../ops';
import { SkeletonRow } from '../Skeleton';
import { Card } from '../Card';
import { Select } from '../Field';
import { Button, FilterChip, IconButton, Segmented } from '../primitives';
import { schuifDag, opTijd, prestatieBody } from './prestatie';
import { PrestatieRegel } from './PrestatieRegel';
import { RapportTab } from './RapportTab';
import { PrestatieModal } from './PrestatieModal';

type Tab = 'lijst' | 'rapport';
type Periode = 'week' | 'maand' | 'kwartaal';
/** Zoveel prestaties vraagt het staf-overzicht hoogstens op (de grens van de server). */
const MAX_PRESTATIES = 5000;

/** Staf: alle techniekers, periodes, cijfers en de Access-kruistabellen. */
export function StafOverzicht({ currentUser, techniekers }: { currentUser: User; techniekers: User[] }) {
  const [tab, setTab] = useState<Tab>('lijst');
  const [periode, setPeriode] = useState<Periode>('maand');
  const [rijen, setRijen] = useState<Werkprestatie[]>([]);
  const [voertuigen, setVoertuigen] = useState<Vehicle[]>([]);
  const [mecanicienFilter, setMecanicienFilter] = useState('');
  const [bewerk, setBewerk] = useState<{ prestatie: Werkprestatie | null } | null>(null);
  const [rapport, setRapport] = useState<WerkRapport | null>(null);
  const [rapportJaar, setRapportJaar] = useState(new Date().getFullYear());
  const [rapportLaden, setRapportLaden] = useState(false);

  const vandaag = vandaagIso();
  const van = schuifDag(vandaag, periode === 'week' ? -7 : periode === 'maand' ? -31 : -92);

  const zl = useZelfLadend(async () => {
    // De grens van de server (5000). Haalt een periode die grens, dan rekenen
    // de cijfers hierboven alleen op de nieuwste en zegt het scherm dat.
    const [w, v] = await Promise.all([laadWerkprestaties({ van, mecanicienId: mecanicienFilter || undefined, limit: MAX_PRESTATIES }), laadVoertuigen()]);
    setRijen(w); setVoertuigen(v);
  }, { deps: [van, mecanicienFilter], boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon de werkprestaties niet laden.') });
  useEffect(() => {
    if (tab !== 'rapport') return;
    setRapportLaden(true);
    void laadWerkRapport(rapportJaar).then(setRapport).catch((err) => meldSchrijffout('Rapport laden', err)).finally(() => setRapportLaden(false));
  }, [tab, rapportJaar]);

  const totaalUren = rijen.reduce((s, w) => s + w.werkuren, 0);
  const perDag = useMemo(() => {
    const m = new Map<string, Werkprestatie[]>();
    for (const w of rijen) { const l = m.get(w.datum) ?? []; l.push(w); m.set(w.datum, l); }
    return [...m.entries()].map(([datum, l]) => [datum, [...l].sort(opTijd)] as const).sort((a, b) => b[0].localeCompare(a[0]));
  }, [rijen]);
  const dagenMetWerk = perDag.length;
  // Tien dagen tegelijk (Jarno 15-10): een kwartaal is anders negentig
  // dagkaarten onder elkaar. Andere periode of technieker = weer de eerste tien.
  const dagen = useToonMeer(perDag, { sleutel: `${periode}|${mecanicienFilter}` });
  const afgekapt = rijen.length >= MAX_PRESTATIES;

  const naOpslaan = (w: Werkprestatie) => setRijen((lijst) => (lijst.some((x) => x.id === w.id) ? lijst.map((x) => (x.id === w.id ? w : x)) : [w, ...lijst]).sort((a, b) => b.datum.localeCompare(a.datum)));

  const verwijderen = (w: Werkprestatie) => {
    const body = prestatieBody(w);
    void metOngedaan({
      boodschap: 'Werkprestatie verwijderd.',
      uitvoeren: async () => { await verwijderWerkprestatie(w.id); setRijen((lijst) => lijst.filter((x) => x.id !== w.id)); },
      herstellen: async () => { const terug = await maakWerkprestatie(body); naOpslaan(terug); },
      toast: (message, tone, action, opties) => notify(message, tone, { action, opties }),
    });
  };

  // De lege staat draagt dezelfde actie als de kopknop; dan hoort er maar
  // één gouden knop in beeld te staan (punt 13, 16-09).
  const legeStaat = rijen.length === 0 && !zl.laden && !zl.fout;

  return (
    <PageShell>
      <PageHeader
        view="werkprestaties"
        title="Werkprestaties"
        actions={(
          <>
            <VersheidRegel {...zl.versheid} />
            {!legeStaat && <Button variant="primary" icon={<Plus size={16} />} onClick={() => setBewerk({ prestatie: null })}>Prestatie registreren</Button>}
          </>
        )}
      />
      {zl.fout && rijen.length > 0 && <Foutkaart compact boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}

      <div className="flex flex-wrap items-center gap-2">
        <Segmented<Tab>
          label="Weergave"
          telefoon="vol"
          className="shrink-0"
          itemClassName="min-h-11 sm:pointer-fine:min-h-8"
          waarde={tab}
          opties={[
            { waarde: 'lijst', label: <><ClipboardList size={14} />Lijst</> },
            { waarde: 'rapport', label: <><BarChart3 size={14} />Rapport</> },
          ]}
          onChange={setTab}
        />
      </div>

      {tab === 'lijst' ? (
        <>
          <div className="kpi-raster grid grid-cols-2 gap-3 md:grid-cols-3">
            <OpsStat icon={<Clock size={16} />} tone="slate" label="Uren" text={urenTekst(totaalUren)} sub={periode === 'week' ? 'laatste 7 dagen' : periode === 'maand' ? 'laatste 31 dagen' : 'laatste kwartaal'} />
            <OpsStat icon={<ClipboardList size={16} />} tone="slate" label="Prestaties" value={rijen.length} sub={`op ${dagenMetWerk} ${dagenMetWerk === 1 ? 'dag' : 'dagen'}`} />
            <OpsStat icon={<Clock size={16} />} tone="slate" label="Per dag" text={dagenMetWerk ? urenTekst(totaalUren / dagenMetWerk) : '0'} sub="uren gemiddeld" className="col-span-2 md:col-span-1" />
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <FilterChip active={periode === 'week'} onClick={() => setPeriode('week')}>Week</FilterChip>
            <FilterChip active={periode === 'maand'} onClick={() => setPeriode('maand')}>Maand</FilterChip>
            <FilterChip active={periode === 'kwartaal'} onClick={() => setPeriode('kwartaal')}>Kwartaal</FilterChip>
            <Select aria-label="Technieker" value={mecanicienFilter} onChange={(e) => setMecanicienFilter(e.target.value)} className="ml-auto min-w-0 px-2.5 py-1.5 text-xs">
              <option value="">Alle techniekers</option>
              {techniekers.map((u) => <option key={u.id} value={String(u.id)}>{u.name}</option>)}
            </Select>
          </div>

          {zl.fout && rijen.length === 0 ? (
            <Foutkaart boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />
          ) : zl.laden && rijen.length === 0 ? (
            <Card padding="none" className="divide-y divide-hairline-subtle overflow-hidden" role="status" aria-busy="true" aria-label="Werkprestaties wordt geladen"><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /></Card>
          ) : rijen.length === 0 ? (
            <EmptyState illustratie={<LegeLijst />} title="Nog geen werkprestaties in deze periode" message="Registreer wat de garage vandaag aan welke bus deed." action={<Button variant="primary" icon={<Plus size={16} />} onClick={() => setBewerk({ prestatie: null })}>Prestatie registreren</Button>} />
          ) : (
            <div className="space-y-4">
              {afgekapt && (
                <Callout tone="warning" title={`Meer dan ${MAX_PRESTATIES} prestaties in deze periode`}>
                  De cijfers tellen alleen de nieuwste. Kies een kortere periode of één technieker.
                </Callout>
              )}
              {dagen.zichtbaar.map(([datum, lijst]) => (
                <Card key={datum} padding="none" className="overflow-clip">
                  <div className="flex items-baseline justify-between border-b border-hairline px-5 py-3">
                    <h2 className="text-card-title">{datum === vandaag ? 'Vandaag' : formatShortDay(datum)}</h2>
                    <span className="text-xs font-medium text-slate-500">{urenMetEenheid(lijst.reduce((s, w) => s + w.werkuren, 0))}</span>
                  </div>
                  <ul className="divide-y divide-hairline-subtle">
                    {lijst.map((w) => (
                      <PrestatieRegel
                        key={w.id}
                        w={w}
                        mecanicien
                        acties={(
                          <>
                            <IconButton label="Bewerken" size="sm" onClick={() => setBewerk({ prestatie: w })}><Pencil size={16} /></IconButton>
                            <IconButton label="Verwijderen" size="sm" onClick={() => verwijderen(w)}><Trash2 size={16} /></IconButton>
                          </>
                        )}
                      />
                    ))}
                  </ul>
                </Card>
              ))}
              <ToonMeer los woord="oudere" getoond={dagen.getoond} totaal={dagen.totaal} volgende={dagen.volgende} onMeer={dagen.meer} />
            </div>
          )}
        </>
      ) : (
        <RapportTab rapport={rapport} laden={rapportLaden} jaar={rapportJaar} onJaar={setRapportJaar} />
      )}

      {bewerk && (
        <PrestatieModal
          prestatie={bewerk.prestatie}
          standaardDatum={vandaag}
          voertuigen={voertuigen}
          techniekers={techniekers}
          currentUser={currentUser}
          staf
          onClose={() => setBewerk(null)}
          onKlaar={(w) => { naOpslaan(w); setBewerk(null); }}
        />
      )}
    </PageShell>
  );
}
