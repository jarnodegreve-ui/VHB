import { useEffect, useRef, useState } from 'react';
import { DownloadCloud } from 'lucide-react';
import { formatTijdstip } from '../../lib/format';
import { verminderdeBeweging } from '../../lib/motion';
import { Callout } from '../Callout';
import { Button } from '../primitives';
import { backupTitel, downloadBackup, useBackupDownload, type BackupMelding } from './backupDownload';

const uitleg = ({ op, ontbreekt }: BackupMelding): string => {
  const bestand = `het bestand van ${formatTijdstip(op)}`;
  if (!ontbreekt) return `De server zei niet of alles in ${bestand} zit. Vernieuw de pagina en download de back-up opnieuw.`;
  const wat = ontbreekt.length === 1
    ? `ontbreekt een deel dat niet gelezen kon worden: ${ontbreekt[0]}`
    : `ontbreken ${ontbreekt.length} delen die niet gelezen konden worden: ${ontbreekt.slice(0, -1).join(', ')} en ${ontbreekt[ontbreekt.length - 1]}`;
  return `In ${bestand} ${wat}. Download de back-up beter opnieuw en bewaar dan het nieuwe bestand.`;
};

/** De knop om de back-up te downloaden, met erboven wat er over het laatste bestand te zeggen valt. */
export function BackupKnop({ naarScherm }: { naarScherm: () => void }) {
  const { bezig, melding } = useBackupDownload();
  const [bijOpenen] = useState(melding);
  const nieuw = melding !== null && melding !== bijOpenen;
  const vak = useRef<HTMLDivElement>(null);
  // Het lezen kan lang duren: wie intussen verder keek op dit scherm, krijgt de melding toch in beeld.
  useEffect(() => {
    if (nieuw) vak.current?.scrollIntoView?.({ block: 'nearest', behavior: verminderdeBeweging() ? 'auto' : 'smooth' });
  }, [melding, nieuw]);
  return (
    <div ref={vak} className="mt-4 space-y-4 scroll-mb-[calc(var(--dock-h)+1.5rem+env(safe-area-inset-bottom))] scroll-mt-[calc(var(--sticky-top)+0.5rem)] md:scroll-mb-4">
      {melding && (
        <Callout tone={melding.ontbreekt ? 'warning' : 'info'} role={nieuw ? 'status' : undefined} title={backupTitel(melding)}>{uitleg(melding)}</Callout>
      )}
      <Button variant="secondary" onClick={() => void downloadBackup(naarScherm)} disabled={bezig} icon={<DownloadCloud size={16} />}>
        {bezig ? 'Exporteren…' : melding ? 'Opnieuw downloaden' : 'Download back-up'}
      </Button>
    </div>
  );
}
