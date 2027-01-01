import { useRef, useState } from 'react';
import type { User } from '../../types';
import { openPdfInNewTab } from '../../lib/ui';
import { Card, CardHeader } from '../Card';
import { Field, Select } from '../Field';
import { focusDatumFout } from '../Formulier';
import { InfoTip } from '../InfoTip';
import { MaandInput } from '../MaandInput';
import { Button } from '../primitives';

/** Het maandrooster van een chauffeur, of van iedereen, openen om af te drukken. */
export function PrintMaandrooster({ users }: { users: User[] }) {
  const [printDriverId, setPrintDriverId] = useState<string>('');
  const [printMonth, setPrintMonth] = useState<string>(() => {
    const now = new Date();
    return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  });
  const keuzesRef = useRef<HTMLDivElement | null>(null);

  return (
    <Card padding="lg">
      <CardHeader
        title="Print maandrooster"
        description="Maandoverzicht per chauffeur, printklaar of als PDF."
        aside={(
          <InfoTip label="Uitleg bij printen" align="right">
            Opent in een nieuw tabblad met een printvriendelijke layout. De printdialoog van je browser opent automatisch, kies daar "Opslaan als PDF" of druk direct af.
          </InfoTip>
        )}
      />
      <div ref={keuzesRef} className="mt-5 grid gap-4 md:grid-cols-[1fr_auto_auto] items-end">
        <Field label="Chauffeur" htmlFor="print-chauffeur">
          <Select
            id="print-chauffeur"
            value={printDriverId}
            onChange={(e) => setPrintDriverId(e.target.value)}
          >
            <option value="">Kies een chauffeur…</option>
            <option value="alle">Alle chauffeurs (blad per chauffeur)</option>
            {users
              .filter((u) => u.isActive !== false && u.name.toLowerCase() !== 'beheerder')
              .sort((a, b) => a.name.localeCompare(b.name))
              .map((u) => (
                <option key={u.id} value={u.id}>{u.name}</option>
              ))}
          </Select>
        </Field>
        <Field label="Maand" htmlFor="print-maand">
          <MaandInput id="print-maand" value={printMonth} onChange={setPrintMonth} />
        </Field>
        <Button
          variant="secondary"
          disabled={!printDriverId || !printMonth}
          onClick={() => {
            if (focusDatumFout(keuzesRef.current)) return;
            const url = `${window.location.origin}${window.location.pathname}?print-driver=${encodeURIComponent(printDriverId)}&print-month=${encodeURIComponent(printMonth)}`;
            // openPdfInNewTab i.p.v. rauwe window.open: in iOS-standalone geeft
            // window.open geregeld null → dan navigeren we in hetzelfde venster.
            openPdfInNewTab(url);
          }}
        >
          Open print-weergave
        </Button>
      </div>
    </Card>
  );
}
