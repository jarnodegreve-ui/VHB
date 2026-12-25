import React, { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/ui';
import { Badge, MicroLabel } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';

/** Inklapbare preview-sectie: de import-preview groeide naar acht blokken —
 *  met een kop + teller per blok blijft het scanbaar en klap je alleen open
 *  wat je wilt nalezen. Blokken met een actiepunt staan standaard open. */
export function InklapSectie({ title, aantal, tone, defaultOpen, children }: {
  title: string;
  aantal?: number;
  tone: 'amber' | 'slate' | 'red';
  defaultOpen?: boolean;
  children: React.ReactNode;
}) {
  const [open, setOpen] = useState(Boolean(defaultOpen));
  const kader = tone === 'amber'
    ? 'border-amber-200/70 bg-amber-50/70'
    : tone === 'red'
      ? 'border-red-200/70 bg-red-50/80'
      : 'border-hairline bg-surface-field';
  const label = tone === 'amber' ? 'text-amber-700' : tone === 'red' ? 'text-red-700' : 'text-slate-600';
  return (
    <div className={cn('rounded-3xl border', kader)}>
      {/* rauw: hele sectiekop (eyebrow + teller + chevron) is de uitklapknop */}
      <button type="button" onClick={() => setOpen((v) => !v)} aria-expanded={open} className="flex min-h-11 w-full items-center justify-between gap-3 px-5 py-4 text-left">
        <span className="flex items-center gap-2">
          <MicroLabel className={label}>{title}</MicroLabel>
          {typeof aantal === 'number' && <Badge tone={tone === 'red' ? 'red' : tone === 'amber' ? 'amber' : 'slate'} className="tabular-nums">{aantal}</Badge>}
        </span>
        <ChevronDown size={16} className={uitklapChevron(open, 180, cn('shrink-0', label))} />
      </button>
      <Uitklap open={open}>
        <div className="px-5 pb-5">{children}</div>
      </Uitklap>
    </div>
  );
}
