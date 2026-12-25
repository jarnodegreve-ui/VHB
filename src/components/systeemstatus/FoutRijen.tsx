import { CheckCircle2, ChevronDown, ChevronRight, EyeOff, RotateCcw } from 'lucide-react';
import { FOUTGROEP_STATUS } from '../../../shared/status';
import { formatDateTimeHuman, formatRelatief } from '../../lib/format';
import { cn } from '../../lib/ui';
import { ActieMenu } from '../ActieMenu';
import { Badge, Chip, IconButton, StatusBadge } from '../primitives';
import { Td } from '../TabelBasis';
import { FoutDetail } from './FoutDetail';
import type { FoutGroep, FoutStatus } from './foutGroep';

const BRON_LABEL: Record<string, string> = {
  'window.onerror': 'crash',
  unhandledrejection: 'rejection',
  'error-toast': 'fout-toast',
  'react-boundary': 'render-crash',
  gebruikersmelding: 'melding',
  csp: 'CSP',
};

/** Status van een foutgroep uit FOUTGROEP_STATUS; een regressie ("Opnieuw")
 *  wint van de opgeslagen status en blijft een gekleurde chip. */
function FoutgroepBadge({ groep }: { groep: FoutGroep }) {
  return <StatusBadge status={groep.regressie ? 'regressie' : groep.status} map={FOUTGROEP_STATUS} stil />;
}

export function FoutRijen({ groep: g, uit, onToggle, bezig, statusBeschikbaar, onStatus }: {
  groep: FoutGroep;
  uit: boolean;
  onToggle: () => void;
  bezig: boolean;
  statusBeschikbaar: boolean;
  onStatus: (status: FoutStatus) => void;
}) {
  const items = [
    ...(g.status !== 'opgelost' ? [{ label: 'Opgelost', icon: <CheckCircle2 size={16} />, onClick: () => onStatus('opgelost') }] : []),
    ...(g.status !== 'genegeerd' ? [{ label: 'Negeren', icon: <EyeOff size={16} />, onClick: () => onStatus('genegeerd') }] : []),
    ...(g.status !== 'open' ? [{ label: 'Heropenen', icon: <RotateCcw size={16} />, onClick: () => onStatus('open') }] : []),
  ].map((it) => ({ ...it, disabled: bezig }));
  return (
    <>
      <tr className={cn('align-top transition-colors hover:bg-surface-row-hover', g.status === 'genegeerd' && 'opacity-60')}>
        <Td className="pr-0">
          <IconButton label={uit ? 'Details verbergen' : 'Details tonen'} variant="ghost" size="sm" aria-expanded={uit} onClick={onToggle}>
            {uit ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
          </IconButton>
        </Td>
        <Td className="min-w-0 max-w-md">
          <p className="break-words text-sm font-medium text-slate-800">{g.message}</p>
          <p className="mt-0.5 flex flex-wrap items-center gap-1.5 font-mono text-xs text-slate-500">
            {g.referentie && <Chip tone="oker" title="Referentie zoals de gebruiker die op het foutscherm ziet">{g.referentie}</Chip>}
            <Chip mono={false}>{BRON_LABEL[g.source] ?? g.source}</Chip>
            {g.topFrame ? <span className="[overflow-wrap:anywhere]">{g.topFrame}</span> : <span>geen bronregel</span>}
          </p>
        </Td>
        <Td className="text-right">
          <Badge tone="slate" stil className="tabular-nums" title={`${g.gebruikers} ${g.gebruikers === 1 ? 'gebruiker' : 'gebruikers'}`}>{g.aantal}×</Badge>
        </Td>
        <Td className="whitespace-nowrap text-slate-600"><span title={formatDateTimeHuman(g.laatste)}>{formatRelatief(g.laatste)}</span></Td>
        <Td>
          <span className="flex flex-wrap gap-1">
            {g.releases.length === 0 ? <span className="text-xs text-slate-500">—</span> : g.releases.slice(0, 3).map((r) => <Chip key={r}>{r}</Chip>)}
            {g.releases.length > 3 && <Chip mono={false}>+{g.releases.length - 3}</Chip>}
          </span>
        </Td>
        <Td><FoutgroepBadge groep={g} /></Td>
        <Td className="text-right">
          {statusBeschikbaar && items.length > 0 && <ActieMenu label="Status wijzigen" size="sm" items={items} />}
        </Td>
      </tr>
      {uit && (
        <tr className="bg-slate-50/60">
          <td colSpan={7} className="px-4 py-4">
            <FoutDetail groep={g} />
          </td>
        </tr>
      )}
    </>
  );
}
