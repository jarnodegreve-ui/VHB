import { ChevronDown } from 'lucide-react';
import { cn } from '../../lib/ui';
import { addDagen } from '../../lib/datum';
import { formatDayLong } from '../../lib/format';
import { EmptyState } from '../ui';
import { Button, FilterChip } from '../primitives';
import { Uitklap, uitklapChevron } from '../Uitklap';
import { Avatar } from '../Avatar';
import { InfoTip } from '../InfoTip';
import { duurKort, periodeRegels, rijStaatOpen, type DagBalk } from '../../lib/aanwezigheid';
import { blokOpAs } from '../../lib/tijdAs';
import type { Aanwezigheid } from './useAanwezigheid';
import { dagKop } from './activiteitsdag';

/**
 * De rasterrij van een tijdbalk: naam, balk, duur, chevron. Eén definitie,
 * zodat de uuras boven de balken exact op dezelfde kolommen valt als de rijen
 * eronder.
 *
 * Twee vormen. Op een telefoon is er geen breedte voor een naamkolom naast een
 * balk van 24 uur: elke naam werd dan "Jarno ..." en juist de naam is hier de
 * hoofdzaak. Daar staan naam, duur en chevron dus op de eerste regel en loopt
 * de balk eronder over de volle breedte. Vanaf sm past het wel naast elkaar.
 */
const TIJDBALK_RIJ = 'grid grid-cols-[minmax(0,1fr)_auto_1rem] items-center gap-x-3 gap-y-1.5 sm:grid-cols-[10.5rem_minmax(0,1fr)_4.25rem_1rem]';
const TIJDBALK_NAAM = 'col-start-1 row-start-1 flex min-w-0 items-center gap-2';
const TIJDBALK_BALK = 'col-span-3 col-start-1 row-start-2 sm:col-span-1 sm:col-start-2 sm:row-start-1';
const TIJDBALK_DUUR = 'col-start-2 row-start-1 inline-flex items-center justify-end gap-1.5 sm:col-start-3';
const TIJDBALK_CHEVRON = 'col-start-3 row-start-1 justify-self-end text-slate-400 sm:col-start-4';
/** Het uitgeklapte paneel lijnt vanaf sm uit op de kolom van de balk (naamkolom + gap). */
const TIJDBALK_PANEEL = 'sm:pl-[calc(10.5rem+0.75rem)]';

/** Minuten sinds middernacht als klok: 375 wordt "06:15", 1440 wordt "24:00". */
const uurMin = (min: number): string => {
  const m = Math.max(0, Math.min(24 * 60, Math.round(min)));
  return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;
};

export function Tijdbalken({
  filterAan, omgezet, metPlaats, klapOm, markeringen, venster, isLopend, gekozenDag, vandaag,
  buitenlandVandaagGekozen, setAlleenBuitenland, setAlleBalken, setOmgezet, getoondeBalken, balken,
  locatieMigratie, zichtbareBalken, restBalken, alleBalken,
}: Aanwezigheid['tijdbalken']) {
  /**
   * Eén persoon. Dicht: naam, balk en totale tijd. De hele rij is de knop; de
   * periodes en de plaats klappen eronder open. Losse functie omdat hij zowel
   * boven als achter "Toon alle N" staat.
   */
  const tijdbalkRij = (b: DagBalk) => {
    const isOpen = rijStaatOpen(b, filterAan, omgezet);
    const paneelId = `tijdbalk-periodes-${b.userId}`;
    const buitenland = metPlaats && b.buitenland;
    const aantal = `${b.periodes.length} ${b.periodes.length === 1 ? 'periode' : 'periodes'}`;
    return (
      <div key={b.userId}>
        {/* rauw: hele rij is de knop die de periodes open- en dichtklapt (eigen rasterlayout, gedeeld met de uuras) */}
        <button
          type="button"
          onClick={() => klapOm(b.userId)}
          aria-expanded={isOpen}
          aria-controls={paneelId}
          aria-label={`${b.naam}, ${duurKort(b.totaalMin)} actief in ${aantal}${buitenland ? ', aanmelding van buiten België' : ''}`}
          className={cn(TIJDBALK_RIJ, 'ios-pressable -mx-2 min-h-11 w-[calc(100%+1rem)] cursor-pointer rounded-lg px-2 py-2.5 text-left transition-colors hover:bg-surface-soft-hover')}
        >
          <span className={TIJDBALK_NAAM}>
            <Avatar naam={b.naam} size="sm" />
            <span className="min-w-0 truncate text-sm font-semibold text-slate-800" title={b.naam}>{b.naam}</span>
          </span>
          <span className={cn(TIJDBALK_BALK, 'relative block h-5 overflow-hidden rounded-md bg-surface-muted ring-1 ring-hairline-subtle')}>
            {/* Uurraster: een fijne lijn per uur, iets sterker waar de as een label
                draagt. Onder de blokken, zodat het raster de balk nooit doorsnijdt. */}
            {markeringen.filter((m) => m.lijn === 'midden').map((m) => (
              <span key={m.uur} data-uurlijn={m.label ? 'sterk' : 'fijn'} className={cn('absolute inset-y-0 w-px', m.label ? 'bg-hairline-strong' : 'bg-hairline-strong/45')} style={{ left: `${m.pct}%` }} aria-hidden="true" />
            ))}
            {b.periodes.map((per) => {
              const { links, breedte } = blokOpAs(per, venster);
              const plaats = metPlaats && per.plaatsen?.length ? per.plaatsen.join(' en ') : '';
              return (
                <span
                  key={per.vanIso}
                  className={cn('absolute inset-y-0.5 rounded', isLopend(b.userId, per.totMin) ? 'bg-oker-500' : 'bg-slate-500')}
                  style={{ left: `${links}%`, width: `${breedte}%` }}
                  title={`${uurMin(per.vanMin)} tot ${uurMin(per.totMin)}${plaats ? ` · ${plaats}` : ''}`}
                  aria-label={`${b.naam} actief van ${uurMin(per.vanMin)} tot ${uurMin(per.totMin)}${plaats ? `, ${plaats}` : ''}`}
                />
              );
            })}
          </span>
          <span className={TIJDBALK_DUUR}>
            {/* Het veiligheidssignaal blijft in de dichte rij staan: dezelfde amber
                stip als in de dagstrip en op de filterknop, zodat je weet wie je
                moet openklappen. Amber is hier waarschuwing, nooit goud. */}
            {buitenland && <span data-buitenland role="img" aria-label="Aanmelding van buiten België" title="Aanmelding van buiten België" className="size-2 shrink-0 rounded-full bg-amber-600" />}
            <span className="text-xs font-medium whitespace-nowrap text-slate-600" title={aantal}>{duurKort(b.totaalMin)}</span>
          </span>
          <ChevronDown size={16} className={uitklapChevron(isOpen, 180, TIJDBALK_CHEVRON)} aria-hidden="true" />
        </button>
        <Uitklap open={isOpen} id={paneelId}>
          {/* Eén regel per periode: tijd, duur, plaats. De ul is het raster en
              de li's zijn `contents`, zodat de kolommen over alle regels gelijk
              lopen zonder vaste breedtes (op 320 px telt elke pixel). */}
          <ul className={cn(TIJDBALK_PANEEL, 'grid grid-cols-[auto_auto_minmax(0,1fr)] items-baseline gap-x-3 gap-y-1 pt-0.5 pb-3 text-sm sm:gap-x-4')} aria-label={`Periodes van ${b.naam}`}>
            {periodeRegels(b).map((regel) => {
              const lopend = isLopend(b.userId, regel.totMin);
              return (
                <li key={regel.sleutel} className="contents">
                  {/* Goud alleen voor de periode die nu nog loopt. */}
                  <span className={cn('whitespace-nowrap', lopend ? 'font-medium text-oker-700' : 'text-slate-700')}>
                    {uurMin(regel.vanMin)}–{uurMin(regel.totMin)}
                    {lopend && <span className="sr-only">, loopt nog</span>}
                  </span>
                  <span className="whitespace-nowrap text-slate-500">{duurKort(regel.duurMin)}</span>
                  {/* Buiten België: dezelfde amber stip als in de dichte rij, en het
                      land voluit. Geen pil: die paste op een telefoon niet naast de
                      plaats en viel dan los op een eigen regel. */}
                  <span className="flex min-w-0 items-baseline justify-end gap-x-1.5 text-right sm:justify-start sm:text-left">
                    {metPlaats && regel.buitenland && <span className="size-2 shrink-0 self-center rounded-full bg-amber-600" aria-hidden="true" />}
                    {metPlaats && (regel.plaats
                      ? (
                        <span className={cn('min-w-0 break-words', regel.buitenland ? 'font-medium text-amber-700' : 'text-slate-600')} title={regel.buitenland ? 'Aanmelding van buiten België' : undefined}>
                          {regel.plaats}
                          {regel.buitenland && <span className="sr-only">, buiten België</span>}
                        </span>
                      )
                      : <span className="text-slate-500">Plaats onbekend</span>)}
                  </span>
                </li>
              );
            })}
          </ul>
        </Uitklap>
      </div>
    );
  };

  return (
    <div className="mt-8 border-t border-hairline pt-6">
      <div className="mb-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
        <h3 className="text-card-title">
          {dagKop(gekozenDag, vandaag)}
          {/* Alleen bij "Vandaag" en "Gisteren": voor oudere dagen ís de kop al de volle datum. */}
          {(gekozenDag === vandaag || gekozenDag === addDagen(vandaag, -1)) && (
            <span className="ml-2 text-sm font-normal text-slate-500">{formatDayLong(gekozenDag)}</span>
          )}
        </h3>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {metPlaats && (
            <span className="inline-flex items-center gap-0.5">
              {buitenlandVandaagGekozen > 0 ? (
                <FilterChip tone="amber" active={filterAan} onClick={() => { setAlleenBuitenland((v) => !v); setAlleBalken(false); setOmgezet(new Set()); }}>
                  Buiten België: {buitenlandVandaagGekozen}
                </FilterChip>
              ) : (
                <span className="text-xs font-medium text-slate-500">Buiten België: 0</span>
              )}
              <InfoTip label="Uitleg plaats van aanmelden" align="right">
                <p>De plaats wordt afgeleid van het IP-adres waarmee iemand verbinding maakt. Op mobiel internet is dat vaak de stad van de provider (Brussel, Antwerpen) en niet de plek waar iemand staat: lees het als een streek, niet als een adres. Het land klopt vrijwel altijd.</p>
                <p className="mt-2">Een VPN kan een ander land tonen, dus “Buiten België” is een reden om het na te vragen, geen bewijs. Het IP-adres zelf wordt niet bewaard, en de plaats verdwijnt na 90 dagen samen met de sessie.</p>
              </InfoTip>
            </span>
          )}
          <span className="text-xs font-medium text-slate-500">
            {filterAan ? `${getoondeBalken.length} van ${balken.length}` : balken.length} {balken.length === 1 ? 'persoon' : 'personen'}
          </span>
        </div>
      </div>
      {locatieMigratie && (
        <p className="mb-4 text-xs text-slate-500">De plaats van aanmelden staat nog uit: draai {locatieMigratie} in de SQL Editor.</p>
      )}
      {balken.length === 0 ? (
        <EmptyState
          title="Niemand actief op deze dag"
          message="Kies een andere dag in de grafiek hierboven."
        />
      ) : (
        <div className="min-w-0">
          {/* Uuras boven de balken. Dezelfde markeringen als het raster in
              de balken, dus een label staat exact boven zijn lijn. */}
          <div className={cn(TIJDBALK_RIJ, 'mb-1')} aria-hidden="true">
            <div className={cn(TIJDBALK_BALK, 'relative h-4')} data-uuras>
              {markeringen.filter((m) => m.label).map((m) => (
                /* 2xs: uurlabel op de tijdas van de aanwezigheidsbalken */
                <span
                  key={m.uur}
                  className={cn('absolute top-0 text-2xs font-medium text-slate-500', m.lijn === 'midden' && '-translate-x-1/2')}
                  style={m.lijn === 'eind' ? { right: 0 } : { left: `${m.pct}%` }}
                >
                  {m.label}
                </span>
              ))}
            </div>
          </div>
          <div className="divide-y divide-hairline-subtle">
            {zichtbareBalken.map(tijdbalkRij)}
          </div>
          {restBalken.length > 0 && (
            <>
              <Uitklap open={alleBalken}>
                <div className="divide-y divide-hairline-subtle border-t border-hairline-subtle">
                  {restBalken.map(tijdbalkRij)}
                </div>
              </Uitklap>
              <div className="mt-1 border-t border-hairline-subtle pt-2">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setAlleBalken((v) => !v)}
                  icon={<ChevronDown size={16} className={uitklapChevron(alleBalken, 180)} />}
                >
                  {alleBalken ? 'Toon minder' : `Toon alle ${getoondeBalken.length}`}
                </Button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}
