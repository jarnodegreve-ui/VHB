import type { Dispatch, SetStateAction } from 'react';
import { Download, Plus, UserSearch } from 'lucide-react';
import type { User } from '../../types';
import { Badge, Button, FilterChip, IconButton, MicroLabel } from '../primitives';
import { Card, CardHeader } from '../Card';
import { InfoTip } from '../InfoTip';
import { navigeer } from '../../app/router';
import { suggestClosestName } from '../../lib/planning';
import type { MatrixActies, MatrixControle } from './matrixControle';

// Gebruikers met de zoekterm al ingevuld (?zoek= bestaat daar): de planner
// staat meteen op de juiste rij om de naam te vergelijken of aan te passen.
const openGebruiker = (naam: string) => {
  navigeer('gebruikers');
  const url = new URL(window.location.href);
  url.searchParams.set('zoek', naam);
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
  window.dispatchEvent(new CustomEvent('vhb-route'));
};

/** Tekent de kaart Controlepunten: de codes die niemand kent en de namen zonder gebruiker, over alle ingelezen dagen. */
export function tekenControlepunten({
  derived, users, showOnlyIssues, setShowOnlyIssues, highlightedCode, setHighlightedCode, exportProblemReport,
  savePlanningCodes, openNieuweCode, canOpenUserManagement, onOpenPlanningCodes, onOpenServiceOverview, onOpenUserManagement,
}: MatrixActies & {
  derived: MatrixControle;
  users: User[];
  showOnlyIssues: boolean;
  setShowOnlyIssues: Dispatch<SetStateAction<boolean>>;
  highlightedCode: string | null;
  setHighlightedCode: Dispatch<SetStateAction<string | null>>;
  exportProblemReport: () => void;
}) {
  return (
    <Card as="section">
      <CardHeader
        title="Controlepunten"
        description="Kies een onbekende code om enkel die toewijzingen te bekijken."
        aside={(
          <>
            <FilterChip active={showOnlyIssues} onClick={() => setShowOnlyIssues((current) => !current)}>
              {showOnlyIssues ? 'Alleen probleemdagen' : 'Alle dagen'}
            </FilterChip>
            {highlightedCode ? (
              <Button size="sm" variant="ghost" onClick={() => setHighlightedCode(null)}>
                Codefilter wissen
              </Button>
            ) : null}
            <Button
              size="sm"
              variant="secondary"
              icon={<Download size={14} />}
              onClick={exportProblemReport}
              disabled={derived.globalUnknownCodes.length === 0 && derived.globalUnmatchedDrivers.length === 0}
            >
              Exporteer problemen
            </Button>
          </>
        )}
      />

      {/* Neutrale vlakken; de teller-badge is het enige accent (rood =
          onbekende code, amber = niet-gematchte chauffeur). */}
      <div className="mt-5 grid gap-4 lg:grid-cols-2">
        <Card tone="muted" padding="sm">
          <div className="flex items-center justify-between gap-3">
            <MicroLabel>Onbekende codes</MicroLabel>
            <Badge tone={derived.globalUnknownCodes.length > 0 ? 'red' : 'slate'} className="tabular-nums">{derived.globalUnknownCodes.length}</Badge>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {derived.globalUnknownCodes.length > 0 ? derived.globalUnknownCodes.map((code) => (
              <span key={`list-${code}`} className="inline-flex items-center gap-0.5">
                <FilterChip tone="red" active={highlightedCode === code} onClick={() => setHighlightedCode(code)}>
                  {code}
                </FilterChip>
                {savePlanningCodes && (
                  <IconButton label={`Voeg ${code} toe als planningscode`} variant="ghost" size="sm" onClick={() => openNieuweCode(code)}>
                    <Plus size={14} />
                  </IconButton>
                )}
              </span>
            )) : (
              <span className="text-sm text-slate-500">Geen onbekende codes gevonden.</span>
            )}
          </div>
          {derived.globalUnknownCodes.length > 0 ? (
            <div className="mt-4 flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={onOpenPlanningCodes}>
                Open planningscodes
              </Button>
              <Button size="sm" variant="ghost" onClick={onOpenServiceOverview}>
                Open dienstoverzicht
              </Button>
            </div>
          ) : null}
        </Card>

        <Card tone="muted" padding="sm">
          <div className="flex items-center justify-between gap-3">
            <span className="inline-flex items-center gap-1.5">
              <MicroLabel>Niet-gematchte chauffeurs</MicroLabel>
              <InfoTip label="Hoe koppelt het portaal een naam?">
                Het portaal koppelt de naam uit de Excel aan een gebruiker op naam; volgorde (voor- of achternaam eerst), hoofdletters en accenten tellen niet mee. Staat de naam anders gespeld, pas hem dan aan bij de gebruiker (Open gebruiker) of in de Excel. Een aparte alias per gebruiker bestaat nog niet.
              </InfoTip>
            </span>
            <Badge tone={derived.globalUnmatchedDrivers.length > 0 ? 'amber' : 'slate'} className="tabular-nums">{derived.globalUnmatchedDrivers.length}</Badge>
          </div>
          <div className="mt-3 flex flex-wrap gap-2">
            {derived.globalUnmatchedDrivers.length > 0 ? derived.globalUnmatchedDrivers.map((driver) => {
              // Fuzzy-suggestie: "Dumoelin Pascal" (typo) → "≈ Dumoulin Pascal?"
              const suggestion = suggestClosestName(driver, users.map((u) => ({ id: String(u.id), name: u.name })));
              return (
                <span key={driver} className="inline-flex items-center gap-1">
                  <Badge tone="amber">
                    {driver}
                    {suggestion && <span className="font-normal text-amber-700/90">≈ {suggestion.name}?</span>}
                  </Badge>
                  {canOpenUserManagement && (
                    <Button size="sm" variant="ghost" icon={<UserSearch size={14} />} onClick={() => openGebruiker(suggestion?.name ?? driver)}>
                      Open gebruiker
                    </Button>
                  )}
                </span>
              );
            }) : (
              <span className="text-sm text-slate-500">Alle chauffeurs zijn gekoppeld.</span>
            )}
          </div>
          {derived.globalUnmatchedDrivers.length > 0 ? (
            <div className="mt-4">
              {canOpenUserManagement ? (
                <Button size="sm" variant="secondary" onClick={onOpenUserManagement}>
                  Open gebruikers
                </Button>
              ) : (
                <Badge tone="slate">Gebruikers: alleen admin</Badge>
              )}
            </div>
          ) : null}
        </Card>
      </div>
    </Card>
  );
}
