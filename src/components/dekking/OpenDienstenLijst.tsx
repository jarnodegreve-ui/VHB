import type { Dispatch, SetStateAction } from 'react';
import { Check, ListChecks } from 'lucide-react';
import type { DayGap } from '../../lib/coverage';
import { formatShortDay as dayLabel, hoofdletter, MONTH_NAMES } from '../../lib/format'; // dayLabel: gedeelde compacte dag-vorm (datum-consolidatie)
import { cn } from '../../lib/ui';
import { isUitDienstReden, normalizeCode } from '../../../shared/coverageGaps';
import { Badge, Button } from '../primitives';
import { StickyThead } from '../Table';
import { Tabel, TableShell, Td, Th } from '../TabelBasis';
import { DagType } from './DagType';
import type { useAllesToewijzen } from './useAllesToewijzen';
import type { useDienstToewijzen } from './useDienstToewijzen';

type Props = {
  /** De dagen die het scherm toont, in volgorde. */
  visibleDays: DayGap[];
  /** De dag uit het adres, als die in de getoonde maand ligt. */
  dagParam: string | null;
  year: number;
  monthIndex: number;
  /** Van welke dag staat de uitleg bij het dag-type open? Het scherm onthoudt dat, ook terwijl het laadt. */
  bronOpenDate: string | null;
  setBronOpenDate: Dispatch<SetStateAction<string | null>>;
  setPick: ReturnType<typeof useDienstToewijzen>['setPick'];
  openBatch: ReturnType<typeof useAllesToewijzen>['openBatch'];
};

/**
 * De dagen van Openstaande diensten: als tabel waar er plaats is, als lijst
 * op een smalle kolom. Alleen wat er staat en waar een tik heen gaat; welke
 * dagen het zijn en wat er na die tik gebeurt, beslist het scherm.
 */
export function OpenDienstenLijst({ visibleDays, dagParam, year, monthIndex, bronOpenDate, setBronOpenDate, setPick, openBatch }: Props) {
  /** De rij van de dag uit het adres: neutrale selectie (geen goud) en het doel voor de focus. */
  const dagRij = (datum: string) => (datum === dagParam
    ? { 'data-record': datum, tabIndex: -1, 'aria-current': 'true' as const }
    : { 'data-record': datum });

  // Bouwstenen van één dag, gedeeld door de tabel (desktop) en de lijst
  // (telefoon), zodat beide precies hetzelfde tonen en doen.

  /** Het dag-type met zijn uitleg: één dag tegelijk staat open. */
  const dagTypeVan = (d: DayGap) => (
    <DagType
      dag={d}
      open={bronOpenDate === d.date}
      onToggle={() => setBronOpenDate((cur) => (cur === d.date ? null : d.date))}
    />
  );

  /** Gedekt = stille chip; een gat blijft rood (afwerking 04-09, nr. 6). */
  const dekkingVan = (d: DayGap) => {
    const ok = d.missing.length === 0;
    return <Badge tone={ok ? 'emerald' : 'red'} stil={ok} dot={!ok}>{d.covered}/{d.expected} gedekt</Badge>;
  };

  /** De open diensten als klikbare chips (kandidaten), plus de batchknop bij meer dan één gat. */
  const gatenVan = (d: DayGap) => (d.missing.length === 0 ? (
    <span className="inline-flex items-center gap-1 text-xs font-medium text-slate-500"><Check size={14} className="text-emerald-700" /> volledig gedekt</span>
  ) : (
    <>
      <div className="flex flex-wrap gap-2">
        {d.missing.map((svc) => {
          // Gat door een gemelde afwezigheid: toon wie uitviel en
          // waarom ("4407 · Pascal Dumoulin · ziek"). Een dienst
          // die nooit toegewezen was, blijft een kale chip.
          // Vorm: min-h 36px + gap-2 — de oude 20px-chips met
          // 6px ertussen waren op een telefoon niet raakbaar.
          // De NAAM truncate't, de REDEN nooit (shrink-0): de
          // reden was juist de toevoeging. Redenkleur volgt de
          // statuskleurtaal app-breed: ziek rose, verlof
          // emerald, klein verlet blue (zelfde als dashboard-
          // aftelling) — rood blijft van het gat zelf, niet
          // van de persoon.
          const info = d.uitval?.[normalizeCode(svc)];
          const redenKleur = info?.reason === 'ziek'
            ? 'text-rose-700'
            : info?.reason === 'verlof'
              ? 'text-emerald-700'
              : info?.reason === 'klein verlet'
                ? 'text-blue-700'
                : info && isUitDienstReden(info.reason)
                  ? 'text-amber-700'
                  : 'text-slate-600';
          return (
            // rauw: dienst-chip met samengestelde inhoud (code · naam · reden) in de
            // rode gat-toon — Chip is niet klikbaar en FilterChip kent geen inhoud-slots
            <button
              key={svc}
              type="button"
              onClick={() => setPick({ date: d.date, code: svc, van: info })}
              title="Bekijk wie vrij is"
              className="inline-flex min-h-9 max-w-full items-center gap-1.5 rounded-lg bg-red-100 text-red-800 px-2 py-1 text-xs font-semibold ring-1 ring-red-200 hover:bg-red-200 hover:ring-red-300 transition-colors cursor-pointer"
            >
              <span className="font-mono">{svc}</span>
              {info && (
                <span className="flex min-w-0 items-baseline gap-1 font-medium">
                  <span className="min-w-0 truncate text-red-700/90">· {info.name}</span>
                  <span className={cn('shrink-0', redenKleur)}>· {info.reason}</span>
                </span>
              )}
            </button>
          );
        })}
      </div>
      {/* Meerdere gaten op één dag: in één keer voorinvullen en toewijzen. */}
      {d.missing.length > 1 && (
        <div className="mt-2">
          <Button variant="secondary" size="sm" icon={<ListChecks size={14} />} onClick={() => void openBatch(d)}>
            Vul alle gaten van deze dag voor
          </Button>
        </div>
      )}
    </>
  ));

  // Breed: een echte tabel, Dag · Dekking · Openstaande diensten, met
  // de dag als rijkop. Past in haar kader (de laatste kolom breekt af),
  // dus `past` en een plakkende kop over een maand van dertig rijen.
  // Smal: dezelfde dagen als lijst, zelfde chips en knoppen.
  // Wissel via een container query i.p.v. md: naast zijbalk en zijvak
  // is deze kolom op 1024 px maar ±340 px breed, de tabel vraagt er
  // ±520 (e2e planning-tabellen). Een dag met een gat heeft geen getint
  // vlak meer: de rode dekkingspil en de rode chips zijn het signaal.
  return (
    <TableShell past className="@container" label={`Openstaande diensten ${MONTH_NAMES[monthIndex].toLowerCase()} ${year}`}>
      <div className="hidden @[36rem]:block">
        <Tabel>
          <StickyThead>
            <tr>
              <Th className="w-44">Dag</Th>
              <Th className="w-32">Dekking</Th>
              <Th>Openstaande diensten</Th>
            </tr>
          </StickyThead>
          <tbody>
            {visibleDays.map((d) => (
              <tr key={d.date} {...dagRij(d.date)} className={cn('focus-stil border-b border-hairline-subtle align-top last:border-b-0', d.date === dagParam && 'bg-slate-100/60')}>
                <Th scope="row" className="whitespace-normal py-3 text-sm font-semibold text-slate-800">
                  <span className="block whitespace-nowrap">{hoofdletter(dayLabel(d.date))}</span>
                  <span className="mt-1 block font-normal">{dagTypeVan(d)}</span>
                </Th>
                <Td nowrap>{dekkingVan(d)}</Td>
                <Td>{gatenVan(d)}</Td>
              </tr>
            ))}
          </tbody>
        </Tabel>
      </div>
      <ul className="divide-y divide-hairline-subtle @[36rem]:hidden" aria-label={`Openstaande diensten ${MONTH_NAMES[monthIndex].toLowerCase()} ${year}`}>
        {visibleDays.map((d) => (
          <li key={d.date} {...dagRij(d.date)} className={cn('focus-stil space-y-2 px-4 py-3', d.date === dagParam && 'bg-slate-100/60')}>
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-md font-semibold text-slate-800">{hoofdletter(dayLabel(d.date))}</p>
                <div className="mt-1">{dagTypeVan(d)}</div>
              </div>
              <div className="shrink-0">{dekkingVan(d)}</div>
            </div>
            {gatenVan(d)}
          </li>
        ))}
      </ul>
    </TableShell>
  );
}
