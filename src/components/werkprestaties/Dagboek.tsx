import { useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Pencil, Plus, Trash2 } from 'lucide-react';
import type { User } from '../../types';
import { notify } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { formatDayLong } from '../../lib/format';
import { metOngedaan } from '../../lib/ongedaan';
import { laadVoertuigen, laadWerkprestaties, maakWerkprestatie, urenMetEenheid, vandaagIso, verwijderWerkprestatie, type Vehicle, type Werkprestatie } from '../../lib/techniek';
import { EmptyState, Foutkaart, PageHeader, PageShell, VersheidRegel } from '../ui';
import { LegeLijst } from '../illustraties';
import { SkeletonRow } from '../Skeleton';
import { Card } from '../Card';
import { DateInput } from '../Field';
import { Button, IconButton } from '../primitives';
import { opTijd, prestatieBody, schuifDag, beginNaLaatsteTaak } from './prestatie';
import { PrestatieRegel } from './PrestatieRegel';
import { PrestatieModal } from './PrestatieModal';

/** Het dagboek van één technieker: per dag ingeven, terugbladeren, rechtzetten. */
export function Dagboek({ currentUser }: { currentUser: User }) {
  const vandaag = vandaagIso();
  const [datum, setDatum] = useState(vandaag);
  const [rijen, setRijen] = useState<Werkprestatie[]>([]);
  const [voertuigen, setVoertuigen] = useState<Vehicle[]>([]);
  const [bewerk, setBewerk] = useState<{ prestatie: Werkprestatie | null } | null>(null);

  const zl = useZelfLadend(async () => {
    const [w, v] = await Promise.all([laadWerkprestaties({ van: datum, tot: datum, limit: 200 }), laadVoertuigen()]);
    setRijen([...w].sort(opTijd));
    setVoertuigen(v);
  }, { deps: [datum], boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon je werkprestaties niet laden.') });

  const totaalUren = rijen.reduce((s, w) => s + w.werkuren, 0);
  const isVandaag = datum === vandaag;
  const legeStaat = rijen.length === 0 && !zl.laden && !zl.fout;
  const toevoegen = <Button variant="primary" icon={<Plus size={16} />} onClick={() => setBewerk({ prestatie: null })}>Taak toevoegen</Button>;

  /** Een gewijzigde taak die naar een andere dag verhuist, verlaat deze dag. */
  const naOpslaan = (w: Werkprestatie) => {
    if (w.datum !== datum) { setDatum(w.datum); return; }
    setRijen((lijst) => (lijst.some((x) => x.id === w.id) ? lijst.map((x) => (x.id === w.id ? w : x)) : [...lijst, w]).sort(opTijd));
  };

  const verwijderen = (w: Werkprestatie) => {
    void metOngedaan({
      boodschap: 'Taak verwijderd.',
      uitvoeren: async () => { await verwijderWerkprestatie(w.id); setRijen((lijst) => lijst.filter((x) => x.id !== w.id)); },
      herstellen: async () => { const terug = await maakWerkprestatie(prestatieBody(w)); naOpslaan(terug); },
      toast: (message, tone, action, opties) => notify(message, tone, { action, opties }),
    });
  };

  return (
    <PageShell>
      <PageHeader
        view="werkprestaties"
        title="Werkprestaties"
        actions={(
          <>
            <VersheidRegel {...zl.versheid} />
            {!legeStaat && toevoegen}
          </>
        )}
      />
      {zl.fout && rijen.length > 0 && <Foutkaart compact boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}

      {/* Datumnavigatie: vooruit stopt bij vandaag, een dagboek loopt niet voor. */}
      <Card padding="sm" className="flex flex-wrap items-center gap-2">
        <IconButton label="Vorige dag" onClick={() => setDatum(schuifDag(datum, -1))}><ChevronLeft size={18} /></IconButton>
        <div className="min-w-0 flex-1 sm:w-44 sm:flex-none"><DateInput value={datum} max={vandaag} wisbaar={false} onChange={setDatum} aria-label="Dag" /></div>
        <IconButton label="Volgende dag" disabled={isVandaag} onClick={() => setDatum(schuifDag(datum, 1))}><ChevronRight size={18} /></IconButton>
        {/* De dagnaam staat al in het datumveld; op een telefoon zou hij alleen
            afkappen, daar dragen de knop en het veld het. */}
        <p className="hidden min-w-0 flex-1 truncate text-sm font-semibold text-slate-800 sm:block">{isVandaag ? 'Vandaag' : formatDayLong(datum)}</p>
        {!isVandaag && <Button variant="ghost" size="sm" icon={<CalendarDays size={14} />} onClick={() => setDatum(vandaag)}>Vandaag</Button>}
      </Card>

      {zl.fout && rijen.length === 0 ? (
        <Foutkaart boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />
      ) : zl.laden && rijen.length === 0 ? (
        <Card padding="none" className="divide-y divide-hairline-subtle overflow-hidden" role="status" aria-busy="true" aria-label="Werkprestaties wordt geladen"><SkeletonRow className="px-5 py-4" /><SkeletonRow className="px-5 py-4" /></Card>
      ) : rijen.length === 0 ? (
        <EmptyState
          illustratie={<LegeLijst />}
          title={isVandaag ? 'Nog niets geregistreerd vandaag' : 'Deze dag staat leeg'}
          message="Noteer per taak aan welke bus je werkte, welk soort werk het was en hoelang het duurde."
          action={toevoegen}
        />
      ) : (
        <Card padding="none" className="overflow-clip">
          <div className="flex items-baseline justify-between border-b border-hairline px-5 py-3">
            <h2 className="text-card-title">{rijen.length} {rijen.length === 1 ? 'taak' : 'taken'}</h2>
            <span className="text-xs font-medium text-slate-500">{urenMetEenheid(totaalUren)} samen</span>
          </div>
          <ul className="divide-y divide-hairline-subtle">
            {rijen.map((w) => (
              <PrestatieRegel
                key={w.id}
                w={w}
                acties={(
                  <>
                    <IconButton label="Aanpassen" size="sm" onClick={() => setBewerk({ prestatie: w })}><Pencil size={16} /></IconButton>
                    <IconButton label="Verwijderen" size="sm" onClick={() => verwijderen(w)}><Trash2 size={16} /></IconButton>
                  </>
                )}
              />
            ))}
          </ul>
        </Card>
      )}

      {bewerk && (
        <PrestatieModal
          prestatie={bewerk.prestatie}
          standaardDatum={datum}
          standaardBegin={beginNaLaatsteTaak(rijen, datum, String(currentUser.id))}
          voertuigen={voertuigen}
          currentUser={currentUser}
          staf={false}
          onClose={() => setBewerk(null)}
          onKlaar={(w) => { naOpslaan(w); setBewerk(null); }}
        />
      )}
    </PageShell>
  );
}
