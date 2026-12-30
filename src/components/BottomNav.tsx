import type { ReactNode } from 'react';
import { Menu } from 'lucide-react';
import { routeVan } from '../app/routes';
import { STANDAARD_ONDERBALK_STAF } from '../app/onderbalk';
import { prefetchView } from '../app/viewLoaders';
import type { Role, View } from '../types';
import { cn } from '../lib/ui';
import { CountUp } from './CountUp';

/** Dashboard en Meer in een eigen balk: krimpen niet, minstens een tikmaat breed. */
const VAST = 'shrink-0 min-w-11';
/** Een eigen plek: mag krimpen (de naam kapt af), nooit onder een tikmaat. */
const EIGEN_PLEK = 'min-w-11';

type NavSlot = {
  view: View;
  label: string;
  icon: ReactNode;
  badge?: number;
};

/**
 * Mobile bottom-tab-bar. Vervangt de hamburger op kleine schermen.
 * 5 hoofdacties — sneller dan een menu openen.
 *
 * Rolbewust: chauffeurs krijgen hun rij-tabs, planners/admins hun
 * dagelijkse plannerwerk (Live voertuigen, verlof- en ruilaanvragen, vervaldata);
 * die zaten eerst allemaal achter "Meer". De preview-schakelaar ("bekijk
 * als chauffeur") stuurt hier de effectieve rol in, dus de balk wisselt mee.
 *
 * - Floating glass-card stijl, sticky aan de onderkant
 * - Actief item heeft een direct zichtbare neutrale achtergrond
 * - Badges (bv. openstaande aanvragen) tonen rechtsboven
 * - Alleen rendered op md:hidden (mobile/tablet portrait)
 *
 * Een admin kan de vier plekken tussen Dashboard en Meer zelf kiezen
 * (Instellingen › Onderbalk, 14-12; src/app/onderbalk.ts). Het getal volgt
 * het scherm: staat Verlof of Dienstruil niet in zijn balk, dan telt hun
 * getal mee op Meer, zoals bij een chauffeur.
 */
export function BottomNav({
  currentView,
  onSelect,
  role = 'chauffeur',
  unseenLeaveCount = 0,
  pendingLeaveCount = 0,
  pendingSwapsCount = 0,
  onMore,
  moreBadge = 0,
  eigenPlekken = null,
  hidden = false,
}: {
  currentView: View;
  onSelect: (view: View) => void;
  /** Effectieve rol (dus mét preview-modus verrekend). */
  role?: Role;
  unseenLeaveCount?: number;
  /** Openstaande verlofaanvragen (badge op de planner-tab Verlof). */
  pendingLeaveCount?: number;
  /** Openstaande dienstruilen (badge op de planner-tab Ruil). */
  pendingSwapsCount?: number;
  /** Opent het "Meer"-menu (de volledige sidebar-sheet) op de telefoon,
   *  zodat de bottom-nav het enige nav-systeem is (geen aparte hamburger). */
  onMore?: () => void;
  /** Getal op de "Meer"-tab: hoeveel er wacht in een scherm achter het menu
   *  (voor een chauffeur de ruilen die op zijn antwoord wachten). Was tot
   *  03-10 een stip; het getal zegt ook hoevéél, zoals op de andere tabs. */
  moreBadge?: number;
  /** Eigen plekken van een admin tussen Dashboard en Meer, al nagekeken
   *  (eigenOnderbalk). Alleen voor de echte admin buiten "Bekijk als
   *  chauffeur"; null = de standaardbalk van de rol. */
  eigenPlekken?: readonly View[] | null;
  /** Verberg de balk wanneer er bv. een sidebar/sheet open is, zodat
   *  hij niet onder de overlay door piept. */
  hidden?: boolean;
}) {
  const isPlanner = role === 'planner' || role === 'admin';
  // Tabs per rol; naam en icoon komen uit de routetabel zodat een scherm
  // hier niet anders heet dan in de zijbalk (was "Dekking" vs
  // "Openstaande diensten").
  const tab = (view: View, badge?: number): NavSlot => {
    const r = routeVan(view);
    const Icoon = r.icoon;
    return { view, label: r.kort ?? r.label, icon: <Icoon size={18} />, badge };
  };
  // Staf: Dashboard plus vier plekken, de standaard (src/app/onderbalk.ts) of
  // de eigen keuze van een admin. De getallen horen bij hun scherm.
  const eigen = role === 'admin' && eigenPlekken && eigenPlekken.length > 0 ? eigenPlekken : null;
  const stafPlekken = eigen ?? STANDAARD_ONDERBALK_STAF;
  const stafGetal = (view: View): number | undefined =>
    view === 'verlof' ? pendingLeaveCount : view === 'ruil-verzoeken' ? pendingSwapsCount : undefined;
  // Wat niet in de eigen balk staat, telt mee op Meer.
  const opMeer = eigen
    ? (eigen.includes('verlof') ? 0 : pendingLeaveCount) + (eigen.includes('ruil-verzoeken') ? 0 : pendingSwapsCount)
    : 0;
  const meerGetal = moreBadge + opMeer;
  const slots: NavSlot[] = isPlanner
    ? [tab('dashboard'), ...stafPlekken.map((view) => tab(view, stafGetal(view)))]
    : role === 'technieker'
      // Technieker heeft geen diensten: geen Mijn dag, Rooster of Omleidingen,
      // die schermen staan ook niet in zijn menu (Jarno 09-09).
      // Gele boek en Prestaties zijn zijn dagelijkse werk (13-09); Documenten
      // en Updates blijven via "Meer".
      ? [tab('dashboard'), tab('defecten'), tab('werkprestaties'), tab('verlof', unseenLeaveCount), tab('meldingen')]
      // Verlof i.p.v. Updates: de badge telt verlofbeslissingen (unseenLeaveCount).
      // Mijn dag (03-09) neemt de plek van Ritbladen in: het ritblad van vandaag
      // zit als knop ín Mijn dag, de Ritbladen-pagina blijft via "Meer".
      : [tab('dashboard'), tab('mijn-dag'), tab('rooster'), tab('omleidingen'), tab('verlof', unseenLeaveCount)];

  return (
    <nav
      className={cn(
        // left/right respecteren de safe-area (landscape/notch) — iOS negeert
        // de portrait-lock uit het manifest, dus landscape kán voorkomen.
        'md:hidden fixed left-[max(0.5rem,env(safe-area-inset-left))] right-[max(0.5rem,env(safe-area-inset-right))] z-zwevend rounded-2xl px-1.5 py-2 transition-[opacity,transform] duration-slow',
        // Opaak oppervlak + schaduw in index.css (.bottom-dock): blur jankt op
        // een fixed balk, en doorschijnend-zonder-blur liet de content er
        // rommelig doorheen schemeren.
        'bottom-dock',
        hidden && 'pointer-events-none opacity-0 translate-y-4',
      )}
      aria-hidden={hidden || undefined}
      // Safe-area als zwevende offset ÓNDER de kaart, niet als padding erin:
      // als binnenruimte gaf de home-indicator-zone (34px op een notch-
      // iPhone) een lege band ín het dock, bovenop de zweefmarge.
      style={{
        bottom: 'max(0.75rem, env(safe-area-inset-bottom))',
        // De hele balk moet boven de inhoudssnapshot blijven. Alleen de
        // actieve pil benoemen trok die los van het dock, terwijl de nieuwe
        // pagina over de achtergrond en labels van de balk heen tekende.
        viewTransitionName: 'dock',
      }}
      aria-label="Hoofdnavigatie"
    >
      {/* flex-auto + min-w-0 (niet flex-1): tabs krijgen ruimte naar de
          breedte van hun label, maar mógen krimpen. Met flex-1 zonder
          min-w-0 duwde "Vervaldata"/"Omleidingen" op smalle toestellen
          (Galaxy Fold 280, oude iPhones 320, Androids 360) de "Meer"-tab
          deels of volledig buiten de kaart. Nu leveren de breedste labels
          het eerst in (ellipsis) en blijft elke tab zichtbaar en tikbaar. */}
      {/* Eigen balk van de admin (14-12): elke tab is minstens 44 px breed en
          Dashboard en Meer krimpen niet. De tabs krijgen ruimte naar de
          breedte van hun naam, dus leverde met vier lange namen (Beheer
          omleidingen, Werkprestaties, …) op 375 px elke tab in, ook "M…", en
          kromp een korte naam tussen lange (Loon) tot ±22 px (gemeten in
          e2e/onderbalk.spec.ts). Nu kappen alleen lange eigen namen af. De
          andere balken krijgen deze klassen niet. */}
      <ul className="flex items-center justify-around">
        {slots.map((slot) => {
          const isActive = currentView === slot.view;
          return (
            <li key={slot.view} className={cn('flex-auto', !eigen ? 'min-w-0' : slot.view === 'dashboard' ? VAST : EIGEN_PLEK)}>
              <button
                onClick={() => onSelect(slot.view)}
                // Voorladen bij aanraken/hover: de chunk is binnen vóór de tik landt.
                onPointerEnter={() => prefetchView(slot.view)}
                onTouchStart={() => prefetchView(slot.view)}
                aria-current={isActive ? 'page' : undefined}
                aria-label={slot.label}
                className={cn(
                  // Hover alleen op een echte muis (pointer-fine): op touch
                  // blijft :hover na een tik plakken, waardoor een inactieve
                  // tab er permanent "half actief" uitzag.
                  'tikbaar relative flex flex-col items-center justify-center gap-0.5 w-full py-1 min-h-11 rounded-lg',
                  // Actieve tab = neutrale pil in carbon (goud rantsoeneren, punt 4):
                  // navigatie is geen actie; de badge blijft goud (live-signaal).
                  isActive ? 'text-slate-900' : 'text-slate-500 pointer-fine:hover:text-slate-700',
                )}
              >
                {isActive && (
                  <span
                    // Meteen tekenen: een layoutId-animatie kan de selectie
                    // pas na de browser-snapshot plaatsen, ook met duur 0.
                    className="absolute inset-0 rounded-lg bg-surface-muted ring-1 ring-hairline"
                  />
                )}
                {/* Badge aan het icoon verankerd, niet aan de tab-rand: op een
                    smalle tab zweefde hij anders óp het icoon of erbuiten. */}
                <span className="relative z-10">
                  {slot.icon}
                  {slot.badge !== undefined && slot.badge > 0 && (
                    <span className="absolute -top-1.5 -right-3 inline-flex items-center justify-center min-w-[16px] h-4 px-1 text-2xs font-bold bg-oker-500 text-slate-950 rounded-full">
                      <CountUp value={slot.badge} badge format={(n) => (n > 9 ? '9+' : n)} />
                    </span>
                  )}
                </span>
                <span className="relative z-10 max-[339px]:sr-only text-2xs font-semibold leading-tight truncate max-w-full px-0.5">
                  {slot.label}
                </span>
              </button>
            </li>
          );
        })}
        {onMore && (
          <li className={cn('flex-auto', eigen ? VAST : 'min-w-0')}>
            <button
              onClick={onMore}
              aria-label="Meer"
              // Het getal als beschrijving, niet in de naam: de naam blijft
              // "Meer" (specs en schermlezers zoeken erop), de beschrijving
              // zegt wat er wacht.
              aria-describedby={meerGetal > 0 ? 'dock-meer-wacht' : undefined}
              className="tikbaar relative flex flex-col items-center justify-center gap-0.5 w-full py-1 min-h-11 rounded-lg text-slate-500 pointer-fine:hover:text-slate-700"
            >
              <span className="relative z-10">
                <Menu size={18} />
                {meerGetal > 0 && (
                  <>
                    <span aria-hidden="true" className="absolute -top-1.5 -right-3 inline-flex items-center justify-center min-w-[16px] h-4 px-1 text-2xs font-bold bg-oker-500 text-slate-950 rounded-full">
                      <CountUp value={meerGetal} badge format={(n) => (n > 9 ? '9+' : n)} />
                    </span>
                    <span id="dock-meer-wacht" className="sr-only">
                      {eigen
                        ? `${meerGetal} ${meerGetal === 1 ? 'aanvraag wacht' : 'aanvragen wachten'} op een beslissing`
                        : `${meerGetal} ${meerGetal === 1 ? 'ruil wacht' : 'ruilen wachten'} op jouw antwoord`}
                    </span>
                  </>
                )}
              </span>
              <span className="relative z-10 max-[339px]:sr-only text-2xs font-semibold leading-tight truncate max-w-full px-0.5">Meer</span>
            </button>
          </li>
        )}
      </ul>
    </nav>
  );
}
