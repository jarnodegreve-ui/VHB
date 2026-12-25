import { useState } from 'react';
import { RotateCcw, Trash2 } from 'lucide-react';
import type { Shift } from '../../types';
import { apiFetch } from '../../lib/api';
import { meldSchrijffout } from '../../lib/fouten';
import { notify } from '../../lib/ui';
import { Callout } from '../Callout';
import { Card, CardHeader } from '../Card';
import { HeropbouwPlanModal, type HeropbouwPlanStand } from '../HeropbouwPlanModal';
import { InfoTip } from '../InfoTip';
import { Button } from '../primitives';
import { ConfirmationModal } from '../ui';

const geblokkeerdPlan = (data: { error?: unknown; unknownCodes?: unknown; unmatchedDrivers?: unknown }): HeropbouwPlanStand => ({
  status: 'geblokkeerd',
  melding: String(data.error ?? ''),
  unknownCodes: Array.isArray(data.unknownCodes) ? data.unknownCodes : [],
  unmatchedDrivers: Array.isArray(data.unmatchedDrivers) ? data.unmatchedDrivers : [],
});

/**
 * De kaart Actieve planning in Beheer planning, alleen voor een admin: opnieuw opbouwen uit de laatste matrix (eerst de droge
 * run, dan de bevestiging) of alles wissen. Ze hangt altijd in het scherm, ook voor wie geen admin is, en houdt zelf bij wat
 * er openstaat en loopt.
 */
export function ActievePlanning({ canAdminOverride, onSave, onMatrixImported }: {
  canAdminOverride: boolean;
  onSave: (s: Shift[]) => void | boolean | Promise<void | boolean>;
  onMatrixImported: () => Promise<void>;
}) {
  // De bevestiging van "Planning opnieuw opbouwen" toont eerst de droge run
  // (09-10); null = dicht.
  const [planStand, setPlanStand] = useState<HeropbouwPlanStand | null>(null);
  const [confirmClearOpen, setConfirmClearOpen] = useState(false);
  const [isSyncing, setIsSyncing] = useState(false);
  const [isClearingPlanning, setIsClearingPlanning] = useState(false);

  // Droge run vóór de bevestiging: dezelfde route met ?droog=1 schrijft niets
  // en geeft per chauffeur de dagen die zouden veranderen.
  const openPlan = async () => {
    if (!canAdminOverride) {
      notify('Deze synchronisatie is alleen beschikbaar voor admins.', 'error');
      return;
    }
    setPlanStand({ status: 'laden' });
    try {
      const response = await apiFetch('/api/planning/sync-from-matrix?droog=1', { method: 'POST' });
      const data = await response.json().catch(() => null);
      if (response.ok && data?.plan) {
        setPlanStand({ status: 'klaar', plan: data.plan });
      } else if (response.status === 400 && data?.blocked) {
        setPlanStand(geblokkeerdPlan(data));
      } else {
        setPlanStand({ status: 'fout', melding: String(data?.error ?? `De server antwoordde met ${response.status}.`) });
      }
    } catch (error) {
      setPlanStand({ status: 'fout', melding: error instanceof Error && error.message ? error.message : 'Geen verbinding met de server.' });
    }
  };

  const handleSync = async () => {
    if (!canAdminOverride) {
      notify('Deze synchronisatie is alleen beschikbaar voor admins.', 'error');
      return;
    }
    try {
      setIsSyncing(true);
      const response = await apiFetch('/api/planning/sync-from-matrix', {
        method: 'POST',
      });
      const text = await response.text();

      if (!response.ok && !text.startsWith('{')) {
        console.error('Sync: geen JSON-antwoord. Status:', response.status, text.slice(0, 200));
        throw Object.assign(new Error(''), { status: response.status });
      }

      let data;
      try {
        data = JSON.parse(text);
      } catch (e) {
        console.error('Failed to parse JSON. Response text:', text);
        throw Object.assign(new Error(''), { status: response.status });
      }

      // Een ruil kan na het voorbeeld zijn goedgekeurd. Trek het oude plan
      // dan in en houd de reden zichtbaar tot de gebruiker zelf sluit.
      if (response.status === 400 && data?.blocked) return geblokkeerdPlan(data);
      if (data.success) {
        const syncNotes: string[] = [];
        if (Array.isArray(data.unknownCodes) && data.unknownCodes.length > 0) {
          syncNotes.push(`${data.unknownCodes.length} onbekende code${data.unknownCodes.length === 1 ? '' : 's'}`);
        }
        if (Array.isArray(data.unmatchedDrivers) && data.unmatchedDrivers.length > 0) {
          syncNotes.push(`${data.unmatchedDrivers.length} niet-gematchte chauffeur${data.unmatchedDrivers.length === 1 ? '' : 's'}`);
        }
        notify(`Planning opnieuw opgebouwd: ${data.generatedShifts || 0} roosterregels${syncNotes.length ? `, ${syncNotes.join(', ')}` : ''}.`, data.controleMelding ? 'info' : 'success');
        if (data.controleMelding) notify(data.controleMelding, 'info');
        await onMatrixImported();
      } else {
        meldSchrijffout('Synchronisatie', { status: response.status, message: data.error });
      }
    } catch (error) {
      console.error('Sync error:', error);
      meldSchrijffout('Synchronisatie', error);
    } finally {
      setIsSyncing(false);
    }
  };

  const handleClearPlanning = async () => {
    if (!canAdminOverride) {
      notify('Planning wissen is alleen beschikbaar voor admins.', 'error');
      return;
    }
    try {
      setIsClearingPlanning(true);
      // App toast zelf succes/fout — geen valse 'gewist'-melding meer
      // wanneer de server de wipe weigert.
      const ok = await Promise.resolve(onSave([]));
      if (ok !== false) setConfirmClearOpen(false);
    } catch (error) {
      meldSchrijffout('Planning wissen', error);
    } finally {
      setIsClearingPlanning(false);
    }
  };

  return (
    <>
      {canAdminOverride ? (
      <Card padding="lg">
        <CardHeader
          title="Actieve planning"
          description="Opnieuw opbouwen uit de laatst geïmporteerde matrix, of volledig wissen."
          aside={(
            <InfoTip label="Uitleg bij opnieuw opbouwen" align="right">
              <p>Opnieuw opbouwen gebruikt de matrix die al in het portaal staat, je Excel hoef je niet opnieuw te uploaden.</p>
              <p className="mt-2">Na een wijziging van tijden of loopnummers in het Dienstoverzicht werkt het portaal de planning zelf bij, je hoeft daarvoor niet meer hierheen. Deze knop blijft nodig wanneer het dienstoverzicht meldt dat dat niet lukte (onbekende codes, niet-gematchte chauffeurs, of een heropbouw die ook zou wijzigen wie welke dienst rijdt), en na een aanpassing van planningscodes of gebruikersnamen.</p>
              <p className="mt-2">Handmatige wijzigingen in de planning gaan bij opnieuw opbouwen verloren.</p>
            </InfoTip>
          )}
        />
        <div className="mt-5 space-y-4">
          {/* Secundair: de gouden knop van dit scherm is "Excel-matrix
              uploaden" (afwerking 04-09, nr. 5). */}
          <Button
            variant="secondary"
            className="w-full sm:w-auto"
            onClick={() => void openPlan()}
            disabled={isSyncing || planStand !== null}
            icon={<RotateCcw size={16} className={isSyncing ? 'animate-spin' : ''} />}
          >
            {isSyncing ? 'Opnieuw opbouwen…' : 'Planning opnieuw opbouwen'}
          </Button>

          {/* Gevarenzone: compact, één regel + knop. */}
          <Callout
            tone="danger"
            compact
            action={(
              <Button variant="danger" size="sm" onClick={() => setConfirmClearOpen(true)} disabled={isClearingPlanning} icon={<Trash2 size={14} />}>
                {isClearingPlanning ? 'Wissen…' : 'Planning wissen'}
              </Button>
            )}
          >
            Wis alle actieve roosterregels uit het portaal.
          </Callout>
        </div>
      </Card>
      ) : null}

      {canAdminOverride ? (
        <HeropbouwPlanModal
          open={planStand !== null}
          stand={planStand}
          bezig={isSyncing}
          onClose={() => { if (!isSyncing) setPlanStand(null); }}
          onOpnieuw={() => void openPlan()}
          onBevestig={async () => { setPlanStand((await handleSync()) ?? null); }}
        />
      ) : null}

      {canAdminOverride ? (
        <ConfirmationModal
          open={confirmClearOpen}
          onClose={() => setConfirmClearOpen(false)}
          onConfirm={handleClearPlanning}
          title="Planning wissen"
          message="Deze actie verwijdert alle actieve roosterregels uit het portaal. Gebruik dit alleen als je bewust met een lege planning wilt starten."
          confirmText={isClearingPlanning ? "Wissen…" : "Planning wissen"}
          variant="danger"
        />
      ) : null}
    </>
  );
}
