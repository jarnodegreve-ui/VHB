import { ArrowUpRight, Bell, Calendar, CheckCheck, FolderOpen, Info, MapPin, Plane, Trash2, Wrench, X } from 'lucide-react';
import { RuilIcoon } from './RuilIcoon';
import { useAppDataContext } from '../app/AppDataContext';
import { openDoel } from '../app/openDoel';
import { datumsLeesbaar, tijdVan } from '../lib/meldingen';
import { verwijderMeldingMetOngedaan } from '../lib/meldingVerwijderen';
import { cn } from '../lib/ui';
import type { Melding, MeldingSoort, View } from '../types';
import { IconButton } from './primitives';
import { MenuItem, Popover, PopoverKop, PopoverVoet } from './Popover';
// Mee in deze chunk: de bel laadt de vraag bij "Alles wissen" via dezelfde
// import, dus ze staat er al wanneer het paneel open is.
export { MeldingenWissenVraag } from './MeldingenWissen';

/**
 * Het uitklappaneel onder de bel (puntje Jarno 21-09): de laatste meldingen,
 * elk met een kruisje om ze weg te doen, "Alles gelezen" en "Alles wissen"
 * (29-11, met een vraag vooraf, zie MeldingenWissen) in de kop en de weg naar
 * het volledige scherm onderaan. Zelfde vorm en gedrag als het paneel
 * Open taken ernaast.
 *
 * Los bestand omdat het lazy geladen wordt: de bel zelf staat in de topbar en
 * dus in de hoofdbundel, dit paneel (motion, acht iconen, de router-helper)
 * hoort daar niet bij. Zelfde afspraak als WerkvoorraadMenu.
 */

const ICOON_PER_SOORT: Record<MeldingSoort, ReturnType<typeof Bell>> = {
  planning: <Calendar size={16} />,
  verlof: <Plane size={16} />,
  ruil: <RuilIcoon />,
  update: <Bell size={16} />,
  omleiding: <MapPin size={16} />,
  document: <FolderOpen size={16} />,
  techniek: <Wrench size={16} />,
  systeem: <Info size={16} />,
};

/** Hoeveel meldingen het paneel toont; de rest staat op het scherm. */
const IN_PANEEL = 6;

/** Een kopactie: zelfde maat en tint als de titel ernaast. */
const KOPACTIE = 'inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg px-1.5 py-1 text-xs font-semibold text-slate-500 transition-colors duration-fast hover:bg-surface-soft-hover hover:text-slate-800';

export function MeldingenPaneel({ onNavigate, onSluit, onWisAlles }: {
  onNavigate: (view: View) => void;
  onSluit: () => void;
  /** Sluit het paneel en opent de vraag "Alle meldingen wissen?" bij de bel. */
  onWisAlles: () => void;
}) {
  const { meldingen, ongelezenMeldingen, markeerMeldingenGelezen, verwijderMelding, herstelMelding } = useAppDataContext();
  const zichtbaar = meldingen.slice(0, IN_PANEEL);

  const ga = (view: View) => { onSluit(); onNavigate(view); };

  const openMelding = (m: Melding) => {
    if (!m.gelezenOp) void markeerMeldingenGelezen([m.id]);
    onSluit();
    // Mét het record-segment (`verlof/l1`), zie openDoel.
    openDoel(m.doel);
  };

  return (
    // Alleen gemount terwijl het paneel open is (lazy vanuit MeldingenBel),
    // dus `open` staat vast; mobielVol = losgekoppeld van de bel op de telefoon.
    // Vanaf sm 24rem i.p.v. 20rem (29-11): titel plus "Alles gelezen" en
    // "Alles wissen" passen dan op één regel. Op een smal toestel schuift het
    // knoppenpaar als geheel naar een tweede regel, een label loopt nooit om.
    <Popover open rol="menu" label="Meldingen" laag="menu" breedte="xl" mobielVol className="meldingen-menu sm:w-96">
        <PopoverKop
          className="flex-wrap gap-y-1"
          titel="Meldingen"
          aside={(ongelezenMeldingen > 0 || meldingen.length > 0) && (
            <div className="ml-auto flex items-center gap-1">
              {ongelezenMeldingen > 0 && (
                /* rauw: kopactie in een popover, moet dezelfde maat en tint houden
                   als de titel ernaast, een Button vult de kop. */
                <button type="button" onClick={() => void markeerMeldingenGelezen()} className={KOPACTIE}>
                  <CheckCheck size={14} aria-hidden="true" />
                  Alles gelezen
                </button>
              )}
              {meldingen.length > 0 && (
                /* rauw: zelfde kopactie als hiernaast. */
                <button type="button" onClick={onWisAlles} className={KOPACTIE}>
                  <Trash2 size={14} aria-hidden="true" />
                  Alles wissen
                </button>
              )}
            </div>
          )}
        />

        <div className="meldingen-lijst">
          {zichtbaar.length === 0 ? (
            <div className="px-3 py-3">
              <p className="text-sm font-semibold text-slate-800">Geen meldingen</p>
              <p className="text-xs font-normal text-slate-500">Zodra er iets voor jou is, staat het hier.</p>
            </div>
          ) : (
            zichtbaar.map((m) => {
              const ongelezen = !m.gelezenOp;
              return (
                /* rauw: menurij met een eigen kruisje ernaast — een Button kan
                   geen tweede knop in zijn raakvlak dragen. */
                <div key={m.id} className="group/rij flex items-start gap-1 rounded-xl transition-colors duration-fast hover:bg-surface-soft-hover">
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => openMelding(m)}
                    className={cn(
                      'flex min-w-0 flex-1 items-start gap-3 rounded-xl px-3 py-2.5 text-left',
                      !m.doel && 'cursor-default',
                    )}
                  >
                    <span
                      aria-hidden="true"
                      className={cn(
                        'mt-0.5 inline-flex h-7 w-7 shrink-0 items-center justify-center rounded-lg',
                        ongelezen ? 'bg-oker-500/15 text-oker-700' : 'bg-slate-500/12 text-slate-500',
                      )}
                    >
                      {ICOON_PER_SOORT[m.soort] ?? ICOON_PER_SOORT.systeem}
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block truncate text-sm', ongelezen ? 'font-semibold text-slate-900' : 'font-medium text-slate-700')}>
                        {datumsLeesbaar(m.titel)}
                      </span>
                      {m.tekst && (
                        <span className="mt-0.5 block truncate text-xs font-normal text-slate-500">{datumsLeesbaar(m.tekst)}</span>
                      )}
                    </span>
                    <span className="shrink-0 pt-0.5 text-xs font-medium text-slate-500">{tijdVan(m.createdAt)}</span>
                  </button>
                  {/* Het kruisje verschijnt bij hover of focus; op een
                      aanraakscherm (geen hover) staat het er altijd. */}
                  <IconButton
                    label="Melding verwijderen"
                    variant="ghost"
                    size="sm"
                    className="mt-1 mr-1 shrink-0 text-slate-500 opacity-100 hover:text-slate-800 pointer-fine:opacity-0 pointer-fine:group-hover/rij:opacity-100 pointer-fine:focus-visible:opacity-100"
                    onClick={() => verwijderMeldingMetOngedaan(m.id, verwijderMelding, herstelMelding)}
                  >
                    <X size={14} />
                  </IconButton>
                </div>
              );
            })
          )}
        </div>

        <PopoverVoet>
          <MenuItem icon={<Bell size={16} />} iconClassName="text-slate-500" trailing={<ArrowUpRight size={14} />} onClick={() => ga('meldingen')}>
            Alle meldingen
          </MenuItem>
        </PopoverVoet>
    </Popover>
  );
}
