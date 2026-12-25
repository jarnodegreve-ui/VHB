import { CalendarOff } from 'lucide-react';
import { formatDatumDMJ } from '../../lib/format';
import { cn } from '../../lib/ui';
import { Avatar } from '../Avatar';
import { Badge } from '../primitives';

type NaamGegevens = {
  naam: string;
  rol: string;
  staf: boolean;
  nietInPlanning: boolean;
};

export function NaamInTabel({ naam, rol, staf, nietInPlanning, laatste }: NaamGegevens & { laatste: string | undefined }) {
  return (
    <div className="flex items-start gap-2.5">
      <Avatar naam={naam} size="md" className="mt-px" />
      <div className="min-w-0">
        <div className="font-semibold text-slate-800">{naam}</div>
        {/* Rol als gewone metaregel: een pil per rij voor iets dat
            bij 40 van de 45 rijen "chauffeur" is, maakt de echte
            signalen (Niet in planning) onzichtbaar. Staf krijgt
            wat meer gewicht, geen kleur. */}
        <div className="mt-0.5 flex flex-wrap items-center gap-1.5">
          <span className={cn('text-xs capitalize', staf ? 'font-semibold text-slate-700' : 'font-medium text-slate-500')}>{rol}</span>
          {nietInPlanning && (
            <Badge
              tone="amber"
              icon={<CalendarOff size={12} />}
              title={laatste
                ? `Laatste dag in de planning: ${formatDatumDMJ(laatste)}, daarna komt dit account niet meer voor (weggevallen Excel-kolom of vertrokken).`
                : 'Dit account komt in geen enkele dag van de geïmporteerde planning voor, nieuwe collega, vertrokken, of een weggevallen kolom in de Excel.'}
            >
              Niet in planning
            </Badge>
          )}
        </div>
      </div>
    </div>
  );
}

export function NaamOpKaart({ naam, rol, staf, nietInPlanning }: NaamGegevens) {
  return (
    <>
      <Avatar naam={naam} size="md" />
      <div>
        <div className="font-semibold text-slate-800 leading-tight">{naam}</div>
        {/* Rol zoals op desktop: een stille metaregel, geen pil. */}
        <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
          <span className={cn('text-xs capitalize', staf ? 'font-semibold text-slate-700' : 'font-medium text-slate-500')}>{rol}</span>
          {nietInPlanning && (
            <Badge tone="amber" icon={<CalendarOff size={12} />}>Niet in planning</Badge>
          )}
        </div>
      </div>
    </>
  );
}
