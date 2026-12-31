import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Camera, ImageOff, Trash2, X, ZoomIn, ZoomOut } from 'lucide-react';
import { WERKTYPE_LABEL, voertuigNaam } from '../../shared/techniek';
import { laadDefectFoto, wisDefectFoto } from '../lib/defectFoto';
import { meldSchrijffout } from '../lib/fouten';
import { formatDateHuman } from '../lib/format';
import { cn, notify } from '../lib/ui';
import type { Defect } from '../lib/techniek';
import { Modal } from './Modal';
import { Button, IconButton, Pressable } from './primitives';
import { ConfirmationModal } from './ui';

/**
 * De foto bij een melding (30-12): klein in het *Gele boek* en in de fiche van
 * de bus, groot na een tik. Het beeld komt altijd via de API en leeft alleen in
 * het geheugen van de pagina; de service worker en de browser bewaren niets.
 */
type Stand = { url: string } | 'fout' | null;

function useFoto(id: string, maat: 'klein' | 'groot', aan: boolean): Stand {
  const [stand, setStand] = useState<Stand>(null);
  useEffect(() => {
    if (!aan) return;
    let weg = false;
    let url: string | undefined;
    setStand(null);
    laadDefectFoto(id, maat).then(
      (blob) => { if (weg) return; url = URL.createObjectURL(blob); setStand({ url }); },
      () => { if (!weg) setStand('fout'); },
    );
    return () => { weg = true; if (url) URL.revokeObjectURL(url); };
  }, [id, maat, aan]);
  return stand;
}

/**
 * Is dit element al eens echt in beeld geweest? De tabel voor de pc en de lijst
 * voor de telefoon staan allebei in de pagina, met één ervan op `display: none`:
 * die komt nooit in beeld en vraagt dus ook niets aan de server. Een browser
 * zonder IntersectionObserver laadt meteen.
 */
function useGezien() {
  const ref = useRef<HTMLSpanElement>(null);
  const [gezien, setGezien] = useState(false);
  useEffect(() => {
    if (gezien || !ref.current) return;
    if (typeof IntersectionObserver !== 'function') return setGezien(true);
    const waarnemer = new IntersectionObserver((rijen) => { if (rijen.some((r) => r.isIntersecting)) setGezien(true); });
    waarnemer.observe(ref.current);
    return () => waarnemer.disconnect();
  }, [gezien]);
  return { ref, gezien };
}

/** Het kleine beeld in een rij. `onGewist`: de foto is verwijderd, haal `foto` van de melding. */
export function DefectFotoKnop({ defect, onGewist, className }: { defect: Defect; onGewist: () => void; className?: string }) {
  const [open, setOpen] = useState(false);
  const { ref, gezien } = useGezien();
  const klein = useFoto(defect.id, 'klein', gezien);
  // Met de foto verdwijnt ook deze knop, en dus de plek waar de focus naar
  // terugkeert. Ze gaat dan naar de rij zelf (Meer acties), of anders naar het
  // venster eromheen.
  const naWissen = () => {
    const rij = ref.current?.closest('li, tr');
    onGewist();
    window.setTimeout(() => (rij?.querySelector<HTMLElement>('button') ?? rij?.closest<HTMLElement>('[role="dialog"]'))?.focus({ preventScroll: true }));
  };
  return (
    <>
      <Pressable
        onClick={() => setOpen(true)}
        aria-label={`Foto bij ${voertuigNaam(defect)} openen`}
        className={cn('tikbaar h-14 w-14 shrink-0 overflow-hidden rounded-xl bg-surface-muted ring-1 ring-hairline', className)}
      >
        <span ref={ref} aria-hidden="true" className="flex h-full w-full items-center justify-center text-slate-500">
          {klein === 'fout' ? <ImageOff size={16} /> : klein ? <img src={klein.url} alt="" className="h-full w-full object-cover" /> : <Camera size={16} />}
        </span>
      </Pressable>
      <DefectFotoLaag defect={defect} open={open} onClose={() => setOpen(false)} onGewist={naWissen} />
    </>
  );
}

function DefectFotoLaag({ defect, open, onClose, onGewist }: { defect: Defect; open: boolean; onClose: () => void; onGewist: () => void }) {
  const groot = useFoto(defect.id, 'groot', open);
  const [ruim, setRuim] = useState(false);
  const [zeker, setZeker] = useState(false);
  useEffect(() => { if (!open) setRuim(false); }, [open]);
  // Vergroot begint in het midden van de foto, niet in de hoek.
  const vak = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const v = vak.current;
    if (ruim && v) v.scrollTo((v.scrollWidth - v.clientWidth) / 2, (v.scrollHeight - v.clientHeight) / 2);
  }, [ruim]);

  const wis = async () => {
    try {
      await wisDefectFoto(defect.id);
      notify('De foto is verwijderd.', 'success');
      onClose();
      onGewist();
    } catch (err) {
      meldSchrijffout('De foto verwijderen', err);
    }
  };

  return (
    <Modal open={open} onClose={onClose} maxWidth="2xl" ariaLabel={`Foto, ${voertuigNaam(defect)}`} className="flex flex-col overflow-hidden">
      <header className="flex shrink-0 items-start gap-3 border-b border-hairline px-4 pb-3 pt-4">
        <div className="min-w-0 flex-1">
          <h2 className="truncate text-card-title">{defect.busnr} <span className="font-medium text-slate-500">· {WERKTYPE_LABEL[defect.werktype]}</span></h2>
          <p className={cn('mt-0.5 text-body-sm text-slate-700 [overflow-wrap:anywhere]', groot !== 'fout' && 'line-clamp-4')}>{defect.omschrijving}</p>
          <p className="mt-0.5 text-xs text-slate-500">{defect.gemeldDoorNaam ? `${defect.gemeldDoorNaam} · ` : ''}{formatDateHuman(defect.gemeldOp.slice(0, 10))}</p>
        </div>
        <IconButton label="Sluiten" onClick={onClose} className="-mr-2 -mt-1.5"><X size={18} /></IconButton>
      </header>
      <div
        ref={vak}
        className={cn('min-h-0 flex-1 bg-surface-muted', ruim ? 'overflow-auto' : 'overflow-hidden')}
        {...(ruim ? { tabIndex: 0, role: 'group', 'aria-label': 'Vergrote foto, schuif om alles te zien' } : {})}
      >
        {groot === 'fout' ? (
          <p role="status" className="px-4 py-16 text-center text-body text-slate-500">De foto kon niet laden.</p>
        ) : groot ? (
          <img src={groot.url} alt={`Foto bij de melding: ${defect.omschrijving}`} className={ruim ? 'block w-[250%] max-w-none' : 'mx-auto block max-h-[68dvh] w-auto max-w-full object-contain'} />
        ) : (
          <div className="flex h-64 items-center justify-center text-slate-500"><Camera size={20} aria-hidden="true" /><span className="sr-only">Foto laden…</span></div>
        )}
      </div>
      <footer className="flex shrink-0 flex-wrap items-center justify-between gap-3 border-t border-hairline px-4 py-3">
        <Button variant="ghost" size="sm" icon={<Trash2 size={14} />} onClick={() => setZeker(true)}>Foto verwijderen</Button>
        {groot && groot !== 'fout' && (
          <Button variant="secondary" size="sm" icon={ruim ? <ZoomOut size={14} /> : <ZoomIn size={14} />} onClick={() => setRuim(!ruim)}>{ruim ? 'Passend' : 'Vergroten'}</Button>
        )}
      </footer>
      <ConfirmationModal
        open={zeker}
        onClose={() => setZeker(false)}
        onConfirm={wis}
        title="Foto verwijderen?"
        message="De melding zelf blijft staan. De foto komt niet terug."
      />
    </Modal>
  );
}
