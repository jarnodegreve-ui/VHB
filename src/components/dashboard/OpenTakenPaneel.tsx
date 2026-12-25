import { Fragment } from 'react';
import { AlertTriangle, CalendarClock, CalendarDays, CheckCircle2, IdCard, Inbox, Smartphone, UserX } from 'lucide-react';
import { useAppDataContext } from '../../app/AppDataContext';
import { EXPIRY_SOORT_LABELS, formatDatumDMJ, formatPeriodeDMJ, serviceNumberOf } from '../../lib/format';
import type { Werkvoorraad } from '../../lib/werkvoorraad';
import type { View } from '../../types';
import { Card } from '../Card';
import { OpsPanel, OpsRow, relTime } from '../ops';
import { RuilIcoon } from '../RuilIcoon';

/**
 * Het paneel "Open taken" van het dashboard van de staf: per soort de eerste
 * rijen, met een tik naar het scherm waar je beslist. Stond tot ronde 29E in
 * src/views/PlannerDashboardWidgets.tsx.
 */
export function OpenTakenPaneel({ werkvoorraad, userNameById, formatDay, onNavigate }: {
  werkvoorraad: Werkvoorraad;
  userNameById: (id: string) => string;
  formatDay: (iso: string) => string;
  onNavigate: (view: View, params?: readonly string[]) => void;
}) {
  const { pendingDevices } = useAppDataContext();
  // Werkvoorraad — gedeelde berekening met de topbar-knop (lib/werkvoorraad):
  // één bron van waarheid voor de teller, de rijen in 'Open taken' en de
  // empty-state. Alles wat als rij verschijnt telt mee — niets anders.
  // (Omleidingen tellen bewust niet mee: informatief, geen openstaande taak.)
  const {
    planningStale, daysSinceImport, lastImport, importIssueCount,
    planningHorizon, horizonDagenOver, horizonKrap,
    gapDays, vervalTaken, herverdeelPerChauffeur,
    pendingLeave, pendingSwaps, attentionCount,
  } = werkvoorraad;

  // Het paneel toont per soort een top-N (3 dekkingsdagen, 4 verlof, 4 ruil,
  // 3 toestellen); dit is wat daarbuiten valt, zodat de teller in de kop
  // eerlijk blijft.
  const hiddenAttentionCount =
    // Rijen zijn per chauffeur; wat niet getoond wordt is het werk van de
    // chauffeurs buiten de top-3 (niet de diensten binnen een getoonde rij —
    // die staan er met hun totaal bij).
    herverdeelPerChauffeur.slice(3).reduce((n, g) => n + g.diensten.length, 0) +
    Math.max(0, vervalTaken.length - 3) +
    Math.max(0, gapDays.length - 3) +
    Math.max(0, pendingLeave.length - 4) +
    Math.max(0, pendingSwaps.length - 4) +
    Math.max(0, pendingDevices.length - 3);

  return (
    <OpsPanel
      icon={<Inbox size={16} />}
      title="Open taken"
      aside={attentionCount > 0 ? `${attentionCount} ${attentionCount === 1 ? 'item' : 'items'}` : undefined}
      // Het paneel blijft een top-N per soort; de volledige lijst (sorteren,
      // filteren, zoeken) staat op /werkvoorraad (15-09). Verving de regel
      // "+N niet getoond, open Verlof, Dienstruil, …".
      onSeeAll={attentionCount > 0 ? () => onNavigate('werkvoorraad') : undefined}
      seeAllLabel={hiddenAttentionCount > 0 ? `Alle ${attentionCount} bekijken` : 'Volledig overzicht'}
    >
      <div className="space-y-1.5">
        {planningStale && (
          <OpsRow
            tone="amber"
            icon={<CalendarClock size={16} />}
            primary={`Planning al ${daysSinceImport} dagen niet bijgewerkt`}
            secondary="Upload je laatste Excel zodat de planning actueel blijft."
            onClick={() => onNavigate('beheer-roosters')}
          />
        )}
        {horizonKrap && (
          <OpsRow
            tone={horizonDagenOver! <= 0 ? 'red' : 'amber'}
            icon={<CalendarClock size={16} />}
            primary={horizonDagenOver! <= 0
              ? 'De geladen planning is op'
              : `Planning geladen t/m ${formatDay(planningHorizon)}, nog ${horizonDagenOver} ${horizonDagenOver === 1 ? 'dag' : 'dagen'}`}
            secondary="Importeer de volgende periode zodat chauffeurs vooruit kunnen kijken."
            onClick={() => onNavigate('beheer-roosters')}
          />
        )}
        {importIssueCount > 0 && lastImport && (
          <OpsRow
            tone="red"
            icon={<AlertTriangle size={16} />}
            primary="Laatste import heeft aandachtspunten"
            secondary={[
              lastImport.unknownCodes.length > 0 ? `${lastImport.unknownCodes.length} onbekende codes` : null,
              lastImport.unmatchedDrivers.length > 0 ? `${lastImport.unmatchedDrivers.length} niet-gematchte chauffeurs` : null,
            ].filter(Boolean).join(' · ')}
            onClick={() => onNavigate('beheer-roosters')}
          />
        )}
        {vervalTaken.slice(0, 3).map((e) => (
          <Fragment key={`${e.userId}:${e.soort}`}>
          <OpsRow
            tone={e.dagen < 0 ? 'red' : 'amber'}
            icon={<IdCard size={16} />}
            primary={`${EXPIRY_SOORT_LABELS[e.soort] ?? e.soort} · ${userNameById(e.userId)}`}
            secondary={e.dagen < 0
              ? `Verlopen sinds ${formatDatumDMJ(e.validUntil)}`
              : e.dagen === 0
                ? `Verloopt vandaag (${formatDatumDMJ(e.validUntil)})`
                : `Verloopt over ${e.dagen} ${e.dagen === 1 ? 'dag' : 'dagen'} (${formatDatumDMJ(e.validUntil)})`}
            // Met de persoon in het adres: zijn datums staan meteen open.
            onClick={() => onNavigate('vervaldata', [String(e.userId)])}
          />
          </Fragment>
        ))}
        {herverdeelPerChauffeur.slice(0, 3).map((g) => (
          <Fragment key={`herverdeel:${g.driverId}`}>
          <OpsRow
            tone="red"
            icon={<UserX size={16} />}
            primary={`${g.diensten.length} ${g.diensten.length === 1 ? 'dienst' : 'diensten'} nog niet herverdeeld, ${userNameById(g.driverId)}`}
            secondary={`${g.reden} · ${g.diensten.slice(0, 4).map((s) => `${formatDay(s.date)} (${serviceNumberOf(s)})`).join(', ')}${g.diensten.length > 4 ? `, +${g.diensten.length - 4}` : ''}`}
            // Een zieke: het detail van zijn ziekmelding, dáár staan de
            // herverdeelknoppen. Verlof of klein verlet: de Maandplanning op
            // die dag (`herverdeelDoel` in src/lib/werkvoorraad.ts).
            onClick={() => onNavigate(g.doel, g.doelParams)}
          />
          </Fragment>
        ))}
        {gapDays.slice(0, 3).map((d) => (
          <Fragment key={d.date}>
          <OpsRow
            tone="red"
            icon={<AlertTriangle size={16} />}
            primary={`${d.missing.length} open ${d.missing.length === 1 ? 'dienst' : 'diensten'}, ${formatDay(d.date)}`}
            secondary={`Dienst ${d.missing.slice(0, 6).join(', ')}${d.missing.length > 6 ? '…' : ''}`}
            // Maand én dag: Openstaande diensten brengt die dag in beeld.
            onClick={() => onNavigate('dekking', [d.date.slice(0, 7), d.date])}
          />
          </Fragment>
        ))}
        {pendingDevices.slice(0, 3).map((d) => (
          <Fragment key={`${d.userId}:${d.name}:${d.createdAt}`}>
          <OpsRow
            tone="amber"
            icon={<Smartphone size={16} />}
            primary={`Toestel wacht op goedkeuring · ${userNameById(d.userId)}`}
            secondary={d.name}
            meta={relTime(d.createdAt)}
            onClick={() => onNavigate('toestellen')}
          />
          </Fragment>
        ))}
        {pendingLeave.slice(0, 4).map((req) => (
          <Fragment key={req.id}>
          <OpsRow
            tone="amber"
            icon={<CalendarDays size={16} />}
            primary={`Verlofaanvraag · ${userNameById(req.userId)}`}
            secondary={`${formatPeriodeDMJ(req.startDate, req.endDate)} · ${req.type === 'betaald_verlof' ? 'betaald verlof' : 'klein verlet'}`}
            meta={relTime(req.createdAt)}
            onClick={() => onNavigate('verlof', [req.id])}
          />
          </Fragment>
        ))}
        {pendingSwaps.slice(0, 4).map((swap) => (
          <Fragment key={swap.id}>
          <OpsRow
            tone="blue"
            icon={<RuilIcoon overname={swap.swapType === 'overname'} />}
            primary={`${swap.swapType === 'overname' ? 'Overname' : 'Dienstruil'} · ${swap.targetDriverId
              ? `${userNameById(swap.requesterId)} → ${userNameById(swap.targetDriverId)}`
              : userNameById(swap.requesterId)}`}
            secondary={swap.status === 'accepted' ? 'Collega akkoord, wacht op validatie' : swap.reason || 'Wacht op een collega'}
            meta={relTime(swap.createdAt)}
            onClick={() => onNavigate('ruil-verzoeken', [swap.id])}
          />
          </Fragment>
        ))}
        {attentionCount === 0 && (
          /* Neutrale kaart met alleen een groen vinkje: "alles ok" is
             rusttoestand, geen melding (afwerking 04-09, nr. 6). */
          <Card tone="muted" padding="none" className="flex items-center gap-3 px-4 py-3.5">
            <span className="inline-flex h-8 w-8 items-center justify-center rounded-lg bg-paper text-emerald-700 ring-1 ring-hairline">
              <CheckCircle2 size={16} />

            </span>
            <div>
              <p className="text-md font-semibold text-slate-800">Alles ok</p>
              <p className="text-xs font-normal text-slate-500">Geen open taken of openstaande diensten.</p>
            </div>
          </Card>
        )}
      </div>
    </OpsPanel>
  );
}
