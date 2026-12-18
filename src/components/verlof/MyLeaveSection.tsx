import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { LeaveRequest } from '../../types';
import { brengRecordInBeeld } from '../../lib/recordLink';
import { groepeerPerJaar } from '../../lib/verlofGroepen';
import { Card } from '../Card';
import { MicroLabel } from '../primitives';
import { ToonMeer, useToonMeer } from '../ToonMeer';
import { Uitklap, uitklapChevron } from '../Uitklap';
import { MyLeaveRow } from './MyLeaveRow';

/** De aanvragen van één jaar in de historiek, tien tegelijk (Jarno 15-10).
 *  Een eigen component omdat elk jaar zijn eigen "Toon meer" heeft. */
function JaarLijst({ items, rij, doelId }: { items: LeaveRequest[]; rij: (req: LeaveRequest) => React.ReactNode; doelId: string | null }) {
  const lijst = useToonMeer(items, { doel: doelId ? (r) => r.id === doelId : undefined });
  return (
    <Card padding="none" className="overflow-hidden">
      <ul className="divide-y divide-hairline-subtle">{lijst.zichtbaar.map(rij)}</ul>
      <ToonMeer woord="oudere" getoond={lijst.getoond} totaal={lijst.totaal} volgende={lijst.volgende} onMeer={lijst.meer} />
    </Card>
  );
}

export function MyLeaveSection({ title, count, emptyText, requests, isNew, onCancel, onWithdraw, perJaar = false, doelId = null }: { title: string; count: number; emptyText: string; requests: LeaveRequest[]; isNew?: (r: LeaveRequest) => boolean; onCancel?: (id: string) => void; onWithdraw?: (id: string) => void; /** Historiek: groepeer per jaar (alleen het jongste open) en toon de status, die daar wisselt. */ perJaar?: boolean; /** Aanvraag uit de URL (`/verlof/<id>`): openklappen en in beeld brengen als ze in deze sectie staat. */ doelId?: string | null }) {
  // Eén lijstkaart met hairlines in plaats van een stapel losse kaarten in een
  // scrollvak: die kaarten kostten veel hoogte en de periode had geen jaar,
  // dus een oude aanvraag was niet te plaatsen (wens Jarno 21-09). De
  // historiek groeit bovendien onbegrensd, vandaar de jaargroepen.
  const [openIds, setOpenIds] = useState<string[]>([]);
  const toggle = (id: string) => setOpenIds((cur) => (
    cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]
  ));
  const groepen = useMemo(() => (perJaar ? groepeerPerJaar(requests) : []), [perJaar, requests]);
  // Standaard staat het jongste jaar open en zijn oudere jaren dicht; deze
  // lijst houdt bij welke jaren de gebruiker zelf omklapte.
  const [omgeklapt, setOmgeklapt] = useState<string[]>([]);
  const jaarOpen = (jaar: string, index: number) => (index === 0) !== omgeklapt.includes(jaar);
  const klapJaar = (jaar: string) => setOmgeklapt((cur) => (cur.includes(jaar) ? cur.filter((j) => j !== jaar) : [...cur, jaar]));
  // Open de aanvraag en haar jaar één keer per link. Daarna klapt de gebruiker zelf.
  const doel = doelId && requests.some((r) => r.id === doelId) ? doelId : null;
  const doelIndex = doel && perJaar ? groepen.findIndex((g) => g.items.some((r) => r.id === doel)) : -1;
  const doelJaar = groepen[doelIndex]?.jaar;
  const [geopendId, setGeopendId] = useState<string | null>(null);
  useEffect(() => {
    if (doel === geopendId) return;
    setGeopendId(doel);
    if (!doel) return;
    setOpenIds((cur) => (cur.includes(doel) ? cur : [...cur, doel]));
    if (doelJaar) {
      // Het jongste jaar is standaard open, de andere zijn standaard dicht.
      setOmgeklapt((cur) => {
        if (doelIndex === 0) return cur.filter((jaar) => jaar !== doelJaar);
        return cur.includes(doelJaar) ? cur : [...cur, doelJaar];
      });
    }
  }, [doel, geopendId, doelIndex, doelJaar]);

  // Uitklap monteert een ouder jaar pas bij het openen. Scroll na die render
  // en na de hoogteovergang, anders schuift de rij opnieuw buiten beeld.
  const doelJaarRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!doel || geopendId !== doel) return;
    let vervallen = false;
    const frame = requestAnimationFrame(async () => {
      const jaar = doelJaarRef.current;
      if (perJaar && !jaar) return;
      const overgangen = jaar?.getAnimations({ subtree: true }).filter(
        (a) => 'transitionProperty' in a && a.transitionProperty === 'grid-template-rows',
      );
      if (overgangen?.length) await Promise.allSettled(overgangen.map((a) => a.finished));
      if (vervallen || jaar !== doelJaarRef.current) return;
      brengRecordInBeeld(doel);
    });
    return () => { vervallen = true; cancelAnimationFrame(frame); };
  }, [doel, geopendId, perJaar]);

  const rij = (req: LeaveRequest) => (
    <MyLeaveRow
      key={req.id}
      req={req}
      fresh={isNew?.(req) ?? false}
      open={openIds.includes(req.id)}
      toonStatus={perJaar}
      onToggle={() => toggle(req.id)}
      onCancel={onCancel}
      onWithdraw={onWithdraw}
    />
  );

  return (
    <div className={requests.length > 0 ? 'space-y-2' : 'space-y-1.5'}>
      <div className="flex items-center justify-between px-1">
        <MicroLabel className="text-slate-600">{title}</MicroLabel>
        <MicroLabel>{count}</MicroLabel>
      </div>
      {requests.length === 0 ? (
        // Eén stille regel i.p.v. een lege kaart: drie lege secties onder
        // elkaar gaven drie grote dozen met elk één zin (ronde 3, 19-09).
        <p className="px-1 text-body-sm text-slate-500">{emptyText}</p>
      ) : perJaar ? (
        <div className="space-y-2">
          {groepen.map((groep, i) => {
            const open = jaarOpen(groep.jaar, i);
            return (
              <div key={groep.jaar} ref={i === doelIndex && open ? doelJaarRef : null} className="space-y-1.5">
                {/* rauw: jaarkop als schakelaar (jaartal + aantal + chevron),
                    hele regel klikbaar; Button maakt er een knopvlak van */}
                <button
                  type="button"
                  aria-expanded={open}
                  onClick={() => klapJaar(groep.jaar)}
                  className="flex w-full items-center gap-2 rounded-lg px-1 py-1 text-left transition-colors duration-fast hover:bg-surface-soft-hover"
                >
                  <span className="text-label text-slate-700">{groep.jaar}</span>
                  <span className="text-xs font-medium text-slate-500">{groep.items.length}</span>
                  <ChevronDown size={14} className={uitklapChevron(open, 180, 'ml-auto text-slate-400')} />
                </button>
                <Uitklap open={open}>
                  <JaarLijst items={groep.items} rij={rij} doelId={doelId} />
                </Uitklap>
              </div>
            );
          })}
        </div>
      ) : (
        <Card padding="none" className="overflow-hidden">
          <ul className="divide-y divide-hairline-subtle">{requests.map(rij)}</ul>
        </Card>
      )}
    </div>
  );
}
