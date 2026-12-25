import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import { Calendar, ChevronRight, FileText, MapPin, Plus } from 'lucide-react';
import { LijnTegel } from '../../components/LijnTegel';
import { lijnLabel } from '../../../shared/lijnen';
import { cn } from '../../lib/ui';
import { EmptyState, PageHeader, PageShell } from '../../components/ui';
import { OmleidingMailPaneel } from './OmleidingMail';
import { Badge, Button } from '../../components/primitives';
import { Card } from '../../components/Card';
import { ToonMeer } from '../../components/ToonMeer';
import { EntityHistoryModal } from '../../components/EntityHistoryModal';
import { MasterDetail } from '../../components/DetailPaneel';
import { LijstAnimatie, LijstRij } from '../../components/LijstRij';
import { OmleidingBewerkPaneel } from '../../components/omleidingen/OmleidingBewerkPaneel';
import { useOmleidingenBeheer, type OmleidingenBeheerProps } from '../../components/omleidingen/useOmleidingenBeheer';

/** Verlopen = einddatum vóór vandaag; zonder einddatum blijft een omleiding
 *  actief tot hij verwijderd wordt. */
import { isExpiredDiversion as isExpired, omleidingsPeriode, pdfLabel } from '../../lib/diversions';

export function ManageDiversionsView(props: OmleidingenBeheerProps) {
  const beheer = useOmleidingenBeheer(props);
  const {
    sortedDiversions, actueleDiversions, verlopenLijst, getoondeDiversions, paneelOpen, editingId, handleOpenAdd, kiesOmleiding,
    historyDiversion, setHistoryDiversion, mailDiversion, setMailDiversion,
  } = beheer;

  const lijst = sortedDiversions.length > 0 ? (
    <div className="space-y-2">
    <ul className="space-y-2" aria-label="Omleidingen">
      {/* Verwijderen is optimistisch met undo-toast: de rij klapt dicht en komt
          na "Ongedaan maken" op zijn eigen plek terug (LijstRij, key = id). */}
      <LijstAnimatie aantal={getoondeDiversions.length}>
      {getoondeDiversions.map(div => {
        const expired = isExpired(div);
        const isCurrent = paneelOpen && editingId === div.id;
        return (
          <LijstRij key={div.id}>
          <Card
            padding="none"
            interactive
            aria-current={isCurrent ? 'true' : undefined}
            className={cn('overflow-hidden', isCurrent && 'bg-surface-muted ring-1 ring-hairline-strong')}
          >
            {/* rauw: lijstrij van het master-detail (kaart als knop: icoontegel + titel + badges + periode + chevron) — opent het bewerkpaneel */}
            <button
              type="button"
              onClick={() => kiesOmleiding(div)}
              className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors hover:bg-surface-soft-hover md:px-4"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="min-w-0 space-y-2">
                  <LijnTegel line={div.line} size="sm" layout="rij" tone={expired ? 'muted' : 'accent'} />
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                    {/* data-vt-record: DetailPaneel leest er de richting van een wissel uit. */}
                    <h3 className="text-row-title" data-vt-record={div.id}>{div.location && <span className="text-oker-800">{div.location} · </span>}{div.title}</h3>
                    {expired && <Badge tone="slate">Verlopen</Badge>}
                    {(div.bijlagen?.length ?? 0) > 0 && <Badge tone="slate" icon={<FileText size={12} />}>{pdfLabel(div.bijlagen!.length)}</Badge>}
                  </div>
                  <div className="mt-0.5 flex items-center gap-2 text-xs font-medium text-slate-500 tabular-nums">
                    <Calendar size={12} className="text-slate-400" />
                    {omleidingsPeriode(div)}{!div.endDate && ', geen einddatum'}
                  </div>
                </div>
              </div>
              <ChevronRight size={20} className={cn('shrink-0', isCurrent ? 'text-slate-700' : 'text-slate-300')} />
            </button>
          </Card>
          </LijstRij>
        );
      })}
      </LijstAnimatie>
    </ul>
    {/* De teller telt de hele lijst, zoals ze er staat: actueel plus de verlopen in beeld. */}
    <ToonMeer los woord="oudere" getoond={actueleDiversions.length + verlopenLijst.getoond} totaal={sortedDiversions.length} volgende={verlopenLijst.volgende} onMeer={verlopenLijst.meer} />
    </div>
  ) : (
    <EmptyState
      icon={<MapPin size={24} />}
      title="Nog geen omleidingen"
      message="Chauffeurs zien een omleiding meteen op hun dashboard en onder Omleidingen."
      action={<Button variant="secondary" icon={<Plus size={16} />} onClick={handleOpenAdd}>Nieuwe omleiding</Button>}
    />
  );

  const paneel = <OmleidingBewerkPaneel {...beheer} onHerlaad={props.onHerlaad} />;

  return (
    <PageShell>
      {/* De enige primaire actie staat in de paginakop; ze opent hetzelfde
          paneel als een rij, maar leeg. */}
      <PageHeader
        view="beheer-omleidingen"
        title="Beheer omleidingen"
        actions={(
          <>
            <AanwezigOpScherm />
            <Button variant="primary" icon={<Plus size={16} />} onClick={handleOpenAdd}>
              Nieuwe omleiding
            </Button>
          </>
        )}
      />

      {/* Zonder omleidingen (en zonder open "nieuw"-formulier) vult de lege
          staat van de lijst de volle breedte — geen leeg paneel ernaast. */}
      <MasterDetail lijst={lijst} paneel={sortedDiversions.length === 0 && !paneelOpen ? undefined : paneel} />

      <OmleidingMailPaneel diversion={mailDiversion} onClose={() => setMailDiversion(null)} />

      <EntityHistoryModal
        open={!!historyDiversion}
        onClose={() => setHistoryDiversion(null)}
        entityType="diversion"
        entityId={historyDiversion?.id ?? ''}
        title={historyDiversion ? `${historyDiversion.title}, ${lijnLabel(historyDiversion.line).toLowerCase()}` : undefined}
      />

    </PageShell>
  );
}
