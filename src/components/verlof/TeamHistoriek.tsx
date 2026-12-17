import { useMemo, useState } from 'react';
import type { LeaveRequest, User } from '../../types';
import { formatLeaveType, formatPeriodeKort } from '../../lib/format';
import { Avatar } from '../Avatar';
import { Select } from '../Field';
import { MicroLabel, StatusBadge } from '../primitives';
import { LijstKaart, RecordRij } from '../RecordRij';
import { ToonMeer, useToonMeer } from '../ToonMeer';

/** Historiek van iedereen, voor planner en admin (Jarno 15-10: in de
 *  historiek kijken was moeilijk, er was alleen de kalender per dag):
 *  afgewezen, geannuleerd en voorbij goedgekeurd verlof, de jongste periode
 *  eerst, tien tegelijk en te filteren per persoon. Ziekte staat er niet in
 *  (Beheer › Ziekte). Een rij opent dezelfde beoordeling als de kalender. */
export function TeamHistoriek({ aanvragen, users, today, onOpen }: { aanvragen: LeaveRequest[]; users: User[]; today: string; onOpen: (req: LeaveRequest) => void }) {
  const [persoon, setPersoon] = useState('');
  const historiek = useMemo(() => aanvragen
    .filter((r) => r.status === 'rejected' || r.status === 'cancelled' || (r.status === 'approved' && r.endDate < today))
    .sort((a, b) => b.startDate.localeCompare(a.startDate) || b.id.localeCompare(a.id)), [aanvragen, today]);
  const naamVan = (id: string) => users.find((u) => u.id === id)?.name ?? 'Onbekend';
  const personen = useMemo(() => [...new Set(historiek.map((r) => r.userId))]
    .map((id) => ({ id, naam: users.find((u) => u.id === id)?.name ?? 'Onbekend' }))
    .sort((a, b) => a.naam.localeCompare(b.naam, 'nl')), [historiek, users]);
  const gefilterd = useMemo(() => (persoon ? historiek.filter((r) => r.userId === persoon) : historiek), [historiek, persoon]);
  const lijst = useToonMeer(gefilterd, { sleutel: persoon });
  if (historiek.length === 0) return null;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3 px-1">
        <MicroLabel className="text-slate-600">Historiek</MicroLabel>
        <Select aria-label="Historiek van" value={persoon} onChange={(e) => setPersoon(e.target.value)} className="w-auto min-w-0 px-2.5 py-1.5 text-xs">
          <option value="">Iedereen</option>
          {personen.map((p) => <option key={p.id} value={p.id}>{p.naam}</option>)}
        </Select>
      </div>
      <LijstKaart
        aria-label="Historiek"
        voet={<ToonMeer woord="oudere" getoond={lijst.getoond} totaal={lijst.totaal} volgende={lijst.volgende} onMeer={lijst.meer} />}
      >
        {lijst.zichtbaar.map((req) => (
          <RecordRij
            key={req.id}
            leading={<Avatar naam={naamVan(req.userId)} size="md" />}
            titel={naamVan(req.userId)}
            // Korte periode ('11/08 – 13/08/2026'), zoals Mijn historiek: in de
            // smalle kolom kapte de lange vorm het verloftype af.
            meta={`${formatPeriodeKort(req.startDate, req.endDate)} · ${formatLeaveType(req.type)}`}
            // Voorbij goedgekeurd is de rusttoestand van deze lijst (opgenomen
            // verlof): alleen afgewezen en geannuleerd krijgen een pil, zodat
            // het verloftype in de smalle kolom niet wegvalt.
            status={req.status === 'approved' ? undefined : <StatusBadge status={req.status} stil />}
            richting="rechts"
            onClick={() => onOpen(req)}
          />
        ))}
      </LijstKaart>
    </div>
  );
}
