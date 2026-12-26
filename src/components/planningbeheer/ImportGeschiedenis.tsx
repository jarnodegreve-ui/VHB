import { useState } from 'react';
import { useLaadfouten } from '../../app/collectieStaat';
import type { PlanningMatrixImportHistory } from '../../types';
import { apiFetch } from '../../lib/api';
import { formatTijdstip } from '../../lib/format';
import { meldSchrijffout } from '../../lib/fouten';
import { notify } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { ImportGeschiedenisRij } from '../ImportGeschiedenisRij';
import { Badge } from '../primitives';
import { ConfirmationModal, EmptyState } from '../ui';

/** De laatste imports in Beheer planning, en voor een admin het terugzetten naar de stand van voor zo'n import. */
export function ImportGeschiedenis({ history, canAdminOverride, onMatrixImported }: {
  history: PlanningMatrixImportHistory[];
  canAdminOverride: boolean;
  onMatrixImported: () => Promise<void>;
}) {
  // Terugzetten naar het herstelpunt van een import (admin-only): knop in de
  // historiek + expliciete bevestigmodal — dit vervangt de volledige planning.
  const [restoreEntry, setRestoreEntry] = useState<PlanningMatrixImportHistory | null>(null);
  const [isRestoring, setIsRestoring] = useState(false);
  const { kaart } = useLaadfouten('importHistoriek');

  const restoreImportSnapshot = async () => {
    if (!restoreEntry) return;
    try {
      setIsRestoring(true);
      const response = await apiFetch('/api/planning-matrix/restore', {
        method: 'POST',
        body: JSON.stringify({ historyId: restoreEntry.id }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw Object.assign(new Error(data.error || ''), { status: response.status });
      notify(`Planning teruggezet naar de stand van vóór de import van ${formatTijdstip(restoreEntry.createdAt)}.`, 'success');
      setRestoreEntry(null);
      await onMatrixImported();
    } catch (error) {
      meldSchrijffout('Terugzetten', error);
    } finally {
      setIsRestoring(false);
    }
  };

  return (
    <>
      <Card padding="lg">
        <CardHeader
          title="Recente matriximports"
          description="Laatste importmomenten met hun controlecijfers."
          aside={history.length > 0 ? <Badge tone="slate" className="tabular-nums">{history.length} imports</Badge> : undefined}
        />

        <div className="mt-5 space-y-3">
          {history.length > 0 ? history.slice(0, 8).map((entry) => (
            <ImportGeschiedenisRij
              key={entry.id}
              gegevens={entry}
              knopUit={isRestoring}
              onVraagTerugzetten={canAdminOverride && entry.snapshotPath ? () => setRestoreEntry(entry) : undefined}
            />
          )) : kaart ?? (
            <EmptyState
              kaal
              title="Nog geen importhistoriek"
              message="Na je eerste bevestigde matrix-import verschijnt hier automatisch een historiek."
            />
          )}
        </div>
      </Card>

      <ConfirmationModal
        open={restoreEntry !== null}
        onClose={() => { if (!isRestoring) setRestoreEntry(null); }}
        onConfirm={() => { if (!isRestoring) void restoreImportSnapshot(); }}
        title="Planning terugzetten?"
        message={restoreEntry ? `De volledige planning en matrix gaan terug naar de stand van vóór de import van ${formatTijdstip(restoreEntry.createdAt)}${restoreEntry.filename ? ` (${restoreEntry.filename})` : ''}. Alles wat je ná die import wijzigde (latere imports, toewijzingen, geregistreerde ziektes) verdwijnt uit de planning.` : undefined}
        confirmText={isRestoring ? 'Bezig…' : 'Zet terug'}
        variant="warning"
      />
    </>
  );
}
