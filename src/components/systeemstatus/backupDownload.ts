import { useSyncExternalStore } from 'react';
import { BACKUP_ONTBREEKT_KOP, leesOntbreekt } from '../../../shared/backupOntbreekt';
import { WIS_PRIVE_GEBEURTENIS } from '../../lib/afmelden';
import { apiFetch } from '../../lib/api';
import { vandaagBrussel } from '../../lib/brussel';
import { meldSchrijffout } from '../../lib/fouten';
import { downloadBlob, notify } from '../../lib/ui';

/**
 * De back-up die de beheerder zelf downloadt. Duurt het lezen lang, dan staat
 * intussen misschien een ander scherm open, en net dan ontbreekt er vaker een
 * deel. Daarom leeft dit buiten het scherm: wat er over het bestand te zeggen
 * valt, blijft staan tot er een volledig bestand bewaard is.
 */
export type BackupMelding = {
  /** Wanneer het bestand binnenkwam, zodat duidelijk is over welk het gaat. */
  op: string;
  /** De delen die ontbreken, of null: de server zei niet of alles erin zit. */
  ontbreekt: string[] | null;
};

export const backupTitel = ({ ontbreekt }: BackupMelding): string => (ontbreekt ? 'Back-up onvolledig' : 'Niet zeker of de back-up volledig is');

type Stand = { bezig: boolean; melding: BackupMelding | null };
const BEGIN: Stand = { bezig: false, melding: null };
let stand = BEGIN;
/** Loopt op bij een afmelding: een download van ervoor hoort bij wie weg is. */
let gebruiker = 0;

const luisteraars = new Set<() => void>();
const zet = (nieuw: Partial<Stand>) => {
  stand = { ...stand, ...nieuw };
  luisteraars.forEach((l) => l());
};
const abonneer = (l: () => void) => {
  luisteraars.add(l);
  return () => { luisteraars.delete(l); };
};
const lees = () => stand;
export const useBackupDownload = (): Stand => useSyncExternalStore(abonneer, lees, lees);

if (typeof window !== 'undefined') {
  window.addEventListener(WIS_PRIVE_GEBEURTENIS, () => { gebruiker += 1; zet(BEGIN); });
}

/** `naarScherm` brengt wie intussen weg is terug naar Systeemstatus. */
export async function downloadBackup(naarScherm: () => void): Promise<void> {
  if (stand.bezig) return;
  const van = gebruiker;
  const afgemeld = () => van !== gebruiker;
  const mislukt = (err: unknown) => { if (!afgemeld()) meldSchrijffout('Back-up downloaden', err, () => void downloadBackup(naarScherm)); };
  zet({ bezig: true });
  try {
    const response = await apiFetch('/api/backup');
    if (!response.ok) {
      const err = await response.json().catch(() => ({} as any));
      mislukt({ status: response.status, message: err.details || err.error });
      return;
    }
    const ontbreekt = leesOntbreekt(response.headers.get(BACKUP_ONTBREEKT_KOP));
    const bestand = await response.blob();
    if (afgemeld()) return;
    const op = new Date().toISOString();
    const melding = ontbreekt?.length === 0 ? null : { op, ontbreekt };
    const vorige = stand.melding;
    // Een gat meldt zich altijd. Een volledig bestand haalt alleen weg wat er al stond toen het binnenkwam.
    const bewaard = () => { if (!afgemeld() && (melding || stand.melding === vorige)) zet({ melding }); };
    // downloadBlob i.p.v. een handmatige <a download>: dezelfde iOS-share-
    // route, revokeObjectURL en bevestigings-toast als de andere exports.
    const uitkomst = await downloadBlob(`vhb-backup-${vandaagBrussel()}.json`, bestand, bewaard);
    // Zonder nieuw bestand blijft gelden wat er over het vorige stond.
    if (afgemeld() || uitkomst === 'geannuleerd') return;
    // Wacht een volledig bestand nog op een tik op Bewaren, dan is het niet bewaard en blijft de waarschuwing staan.
    if (melding || uitkomst !== 'wacht-op-tik') bewaard();
    if (melding && luisteraars.size === 0) {
      notify(`${backupTitel(melding)}. Kijk bij Systeemstatus, onder Back-up.`, 'info', { action: { label: 'Bekijken', run: naarScherm }, opties: { duurMs: 20_000 } });
    }
  } catch (err) {
    mislukt(err);
  } finally {
    if (!afgemeld()) zet({ bezig: false });
  }
}
