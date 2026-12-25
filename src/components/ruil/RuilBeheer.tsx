import type { ComponentProps, Dispatch, SetStateAction } from 'react';
import { Printer } from 'lucide-react';
import type { SwapRequest } from '../../types';
import { formatPeriodeDMJ } from '../../lib/format';
import type { RuilPeriode } from '../../lib/ruilOverzicht';
import { sorteerRuilen } from '../../lib/ruilVolgorde';
import { DateInput } from '../Field';
import { AllesGedaan } from '../illustraties';
import { Button, MicroLabel } from '../primitives';
import { TableShell } from '../TabelBasis';
import { EmptyState } from '../ui';
import { RuilBeheerLijst } from './RuilBeheerLijst';
import { RuilBeheerTabel } from './RuilBeheerTabel';

/** Wat de tabel en de lijst vragen, komt van het scherm en gaat hier door. */
type Rijen = Omit<ComponentProps<typeof RuilBeheerTabel> & ComponentProps<typeof RuilBeheerLijst>, 'actionableSwaps'>;

type Props = Rijen & {
  swaps: SwapRequest[];
  dienstDatumVan: (swap: SwapRequest) => string;
  printPeriode: RuilPeriode;
  setPrintPeriode: Dispatch<SetStateAction<RuilPeriode>>;
  printPeriodeFout: string | null;
  zetPrintVan: (van: string) => void;
  drukRuiloverzichtAf: () => void;
};

/** Beheer dienstruilen, alleen voor de planning: het ruiloverzicht om af te
 *  drukken en elke ruil die nog openstaat of goedgekeurd is, als tabel en op de
 *  telefoon als lijst. Hier staat geen toestand: die blijft in het scherm. */
export function RuilBeheer({
  swaps, dienstDatumVan, printPeriode, setPrintPeriode, printPeriodeFout, zetPrintVan, drukRuiloverzichtAf, ...rijen
}: Props) {
  const { user, users } = rijen;
  const beheerKop = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <MicroLabel className="ml-1">Beheer dienstruilen</MicroLabel>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-body-sm text-slate-500">Vanaf</span>
        <DateInput size="sm" value={printPeriode.van} onChange={zetPrintVan} wisbaar={false} aria-label="Ruiloverzicht, diensten vanaf" />
        <span className="text-body-sm text-slate-500">tot</span>
        <DateInput size="sm" value={printPeriode.tot} min={printPeriode.van} onChange={(tot) => setPrintPeriode((p) => ({ ...p, tot }))} wisbaar={false} aria-label="Ruiloverzicht, diensten tot en met" />
        <Button
          variant="secondary"
          size="sm"
          icon={<Printer size={14} />}
          onClick={drukRuiloverzichtAf}
          disabled={!!printPeriodeFout}
          title={printPeriodeFout ?? `Doorgevoerde wissels van de diensten van ${formatPeriodeDMJ(printPeriode.van, printPeriode.tot)}`}
        >
          Ruiloverzicht
        </Button>
        {/* De knop staat dan uit; de reden staat erbij, een title ziet niemand op de iPhone. */}
        {printPeriodeFout && <span className="basis-full text-right text-body-sm text-red-700" role="status">{printPeriodeFout}</span>}
      </div>
    </div>
  );
  // Wat op een beslissing wacht bovenaan (Jarno 28-09): collega akkoord,
  // dan wacht op collega, dan goedgekeurd; zonder kijker, want hier telt
  // alleen de stand van de ruil (lib/ruilVolgorde).
  const actionableSwaps = sorteerRuilen(swaps.filter(s => {
    if (s.status !== 'pending' && s.status !== 'accepted' && s.status !== 'approved') return false;
    const requester = users.find(u => u.id === s.requesterId);
    const isBeheerder = requester?.name.toLowerCase() === 'beheerder';
    const isMe = s.requesterId === user.id;
    if (isBeheerder && !isMe) return false;
    return true;
  }), { dienstDatum: dienstDatumVan });

  // Eén gedeelde lege staat i.p.v. drie verschillende leegtes op één
  // pagina: de desktoptabel liet enkel een kaal kopje achter en de
  // mobiele kaart een cursief grijs zinnetje, terwijl de twee lijsten
  // hierboven wél het EmptyState-patroon gebruiken.
  if (actionableSwaps.length === 0) {
    return (
      <div className="space-y-4 pt-8">
        {beheerKop}
        <EmptyState
          variant="klaar"
          illustratie={<AllesGedaan />}
          title="Geen dienstruilen om te beoordelen"
          message="Zodra een chauffeur een ruil aanvraagt en de collega akkoord gaat, verschijnt die hier. Afgehandelde wissels staan onderaan."
        />
      </div>
    );
  }

  return (
    <div className="space-y-4 pt-8">
      {beheerKop}
      <TableShell>
        {/* Desktop table */}
        <div className="hidden md:block">
          <RuilBeheerTabel actionableSwaps={actionableSwaps} {...rijen} />
        </div>
        <RuilBeheerLijst actionableSwaps={actionableSwaps} {...rijen} />
      </TableShell>
    </div>
  );
}
