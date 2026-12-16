import type { ReactNode } from 'react';
import { Activity, Bell, CalendarClock, CalendarDays, KeyRound, MapPin, Settings, Users } from 'lucide-react';
import type { ActivityLogEntry } from '../../types';
import { relTime } from '../ops';
import { RuilIcoon } from '../RuilIcoon';

const FEED_ICONS: Partial<Record<ActivityLogEntry['category'], ReactNode>> = {
  users: <Users size={14} />,
  planning: <CalendarClock size={14} />,
  planning_codes: <Settings size={14} />,
  services: <CalendarClock size={14} />,
  diversions: <MapPin size={14} />,
  updates: <Bell size={14} />,
  auth: <KeyRound size={14} />,
  leave: <CalendarDays size={14} />,
  swaps: <RuilIcoon size={14} />,
};

/** Activiteit-feedregel: wie deed wat, hoelang geleden. */
export function FeedRow({ entry }: { entry: ActivityLogEntry }) {
  return (
    <div className="flex items-start gap-2.5 rounded-lg px-1.5 py-2">
      <span className="mt-0.5 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md bg-slate-500/12 text-slate-500">
        {FEED_ICONS[entry.category] ?? <Activity size={14} />}
      </span>
      <div className="min-w-0 flex-1">
        {/* Twee regels i.p.v. truncate: de details zijn juist het interessante
            deel en die viel er structureel af ("Chris Versluys — ziekte (2…",
            "Systeem (cron) · 16 fouten gemeld aan 1 on…"). Nog steeds begrensd,
            zodat één lange regel de zes feed-items niet uit elkaar duwt; wie
            het volledige verhaal wil, klikt door naar de log. */}
        <p className="line-clamp-2 text-sm font-medium leading-snug text-slate-700">
          <span className="font-semibold text-slate-900">{entry.actorName}</span> · {entry.details || entry.action}
        </p>
        <p className="text-xs font-normal text-slate-500">{relTime(entry.createdAt)}</p>
      </div>
    </div>
  );
}
