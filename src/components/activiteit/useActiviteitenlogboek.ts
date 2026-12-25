import { useEffect, useMemo, useState } from 'react';
import type { ActivityLogEntry } from '../../types';
import { downloadBlob } from '../../lib/ui';
import { csvTekst } from '../../lib/csv';
import { vandaagBrussel } from '../../lib/brussel';
import { tijdstipBrussel } from '../../../shared/uurwissel';
import { apiFetch } from '../../lib/api';
import { CATEGORY_LABELS, type Bundel, type Categorie } from './activiteit';
import { useQueryParam } from '../../app/router';

const PER_PAGINA = 50;
/** Zoveel regels geeft GET /api/activity hoogstens per venster. */
const LOG_MAX = 5000;
/** Herhaalde acties van dezelfde persoon binnen dit venster vouwen samen. */
const BUNDEL_VENSTER_MS = 10 * 60 * 1000;

/** Automatische hartslagen (crons) zijn geen menselijke actie: standaard verborgen. */
const isRuis = (e: ActivityLogEntry) => e.category === 'system' && /^Cron /i.test(e.action);

/** Gesorteerd (nieuwste eerst) → bundels: zelfde actor, categorie en actie,
 *  opeenvolgend en binnen BUNDEL_VENSTER_MS van de vorige in de bundel. */
const bundel = (entries: ActivityLogEntry[]): Bundel[] => {
  const uit: Bundel[] = [];
  for (const e of entries) {
    const dag = vandaagBrussel(new Date(e.createdAt));
    const laatste = uit[uit.length - 1];
    const vorige = laatste?.items[laatste.items.length - 1];
    if (
      laatste && vorige && laatste.dag === dag
      && vorige.actorName === e.actorName && vorige.category === e.category && vorige.action === e.action
      && new Date(vorige.createdAt).getTime() - new Date(e.createdAt).getTime() <= BUNDEL_VENSTER_MS
    ) {
      laatste.items.push(e);
    } else {
      uit.push({ key: e.id, eerste: e, items: [e], dag });
    }
  }
  return uit;
};

export function useActiviteitenlogboek(entries: ActivityLogEntry[], vandaag: string, logboekVandaag: string) {
  // ---- Activiteit: venster, filters, bundeling ----
  const [activeCategory, setActiveCategory] = useState<'all' | Categorie>('all');
  const [actor, setActor] = useState('');
  const [dateWindow, setDateWindow] = useState<'all' | 'today' | '7d' | '30d'>('7d');
  const [toonRuis, setToonRuis] = useState(false);
  const [searchTerm, setSearchTerm] = useQueryParam('zoek');
  const [pagina, setPagina] = useState(1);
  const [open, setOpen] = useState<Set<string>>(new Set());

  // De centrale fetch levert 7 dagen; 30 dagen/alles komen server-side.
  const [windowEntries, setWindowEntries] = useState<ActivityLogEntry[] | null>(null);
  const [isLoadingWindow, setIsLoadingWindow] = useState(false);
  useEffect(() => {
    const serverWindow = dateWindow === '30d' ? '30d' : dateWindow === 'all' ? 'all' : null;
    if (!serverWindow) { setWindowEntries(null); return; }
    let cancelled = false;
    (async () => {
      setIsLoadingWindow(true);
      try {
        const res = await apiFetch(`/api/activity?window=${serverWindow}`);
        const data = await res.json();
        if (!cancelled && Array.isArray(data)) setWindowEntries(data);
      } catch {
        // props-venster blijft staan
      } finally {
        if (!cancelled) setIsLoadingWindow(false);
      }
    })();
    return () => { cancelled = true; };
  }, [dateWindow]);
  const sourceEntries = windowEntries ?? entries;

  // Wat het venster dekt (vóór categorie/actor/zoek), voor de tellers in de keuzelijsten.
  const inVenster = useMemo(() => {
    const vanaf = dateWindow === 'today'
      ? tijdstipBrussel(logboekVandaag, 0)
      : Date.now() - (dateWindow === '7d' ? 7 : 30) * 864e5;
    return sourceEntries.filter((entry) => {
      const t = new Date(entry.createdAt).getTime();
      const dateMatch = dateWindow === 'all' || (vanaf !== null && t >= vanaf);
      return dateMatch && (toonRuis || !isRuis(entry));
    });
  }, [sourceEntries, dateWindow, toonRuis, logboekVandaag]);
  const ruisAantal = useMemo(() => sourceEntries.filter(isRuis).length, [sourceEntries]);
  const categorieTelling = useMemo(() => {
    const m = new Map<Categorie, number>();
    for (const e of inVenster) m.set(e.category, (m.get(e.category) ?? 0) + 1);
    return m;
  }, [inVenster]);
  const actoren = useMemo(() => {
    const m = new Map<string, number>();
    for (const e of inVenster) m.set(e.actorName, (m.get(e.actorName) ?? 0) + 1);
    return [...m.entries()].sort((a, b) => b[1] - a[1]);
  }, [inVenster]);

  const filteredEntries = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return inVenster
      .filter((entry) => {
        if (activeCategory !== 'all' && entry.category !== activeCategory) return false;
        if (actor && entry.actorName !== actor) return false;
        if (!q) return true;
        return [entry.action, entry.details, entry.actorName, CATEGORY_LABELS[entry.category]].join(' ').toLowerCase().includes(q);
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }, [inVenster, activeCategory, actor, searchTerm]);
  const bundels = useMemo(() => bundel(filteredEntries), [filteredEntries]);

  useEffect(() => { setPagina(1); setOpen(new Set()); }, [activeCategory, actor, dateWindow, searchTerm, sourceEntries, toonRuis]);
  const paginas = Math.max(1, Math.ceil(bundels.length / PER_PAGINA));
  const huidigePagina = Math.min(pagina, paginas);
  const paginaBundels = bundels.slice((huidigePagina - 1) * PER_PAGINA, huidigePagina * PER_PAGINA);
  // Per dag groeperen voor de dagkoppen in de feed.
  const perDag = useMemo(() => {
    const uit: Array<{ dag: string; bundels: Bundel[] }> = [];
    for (const b of paginaBundels) {
      const laatste = uit[uit.length - 1];
      if (laatste && laatste.dag === b.dag) laatste.bundels.push(b); else uit.push({ dag: b.dag, bundels: [b] });
    }
    return uit;
  }, [paginaBundels]);

  const filterActief = activeCategory !== 'all' || actor !== '' || searchTerm.trim() !== '';
  const wisFilters = () => { setActiveCategory('all'); setActor(''); setSearchTerm(''); };
  const toggleOpen = (key: string) => setOpen((s) => { const n = new Set(s); if (n.has(key)) n.delete(key); else n.add(key); return n; });

  const exportFilteredActivity = () => {
    const csv = csvTekst([
      ['tijdstip', 'categorie', 'actie', 'wie', 'rol', 'details'],
      ...filteredEntries.map((e) => [e.createdAt, CATEGORY_LABELS[e.category], e.action, e.actorName, e.actorRole, e.details]),
    ]);
    void downloadBlob(`vhb-activiteit-${dateWindow}-${vandaag}.csv`, new Blob([csv], { type: 'text/csv;charset=utf-8;' }));
  };

  return {
    searchTerm, setSearchTerm, filteredEntries, bundels, dateWindow, isLoadingWindow, setDateWindow,
    activeCategory, setActiveCategory, categorieTelling, actor, setActor, actoren, toonRuis, setToonRuis,
    ruisAantal, perDag, logboekVandaag, open, toggleOpen, huidigePagina, setPagina, windowEntries,
    filterActief, wisFilters, sourceEntries, exportFilteredActivity,
  };
}

export { PER_PAGINA, LOG_MAX };
export type ActiviteitenlogboekData = ReturnType<typeof useActiviteitenlogboek>;
