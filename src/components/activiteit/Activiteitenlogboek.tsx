import { addDagen } from '../../lib/datum';
import { formatDayLong } from '../../lib/format';
import { EmptyState } from '../ui';
import { Button, Segmented, Switch } from '../primitives';
import { Activiteitsdetail } from './Activiteitsdetail';
import { Activiteitsregel } from './Activiteitsregel';
import { CATEGORY_LABELS, type Categorie } from './activiteit';
import { Uitklap } from '../Uitklap';
import { Paginering, TableToolbar } from '../Table';
import { Card, CardHeader } from '../Card';
import { Select } from '../Field';
import { InfoTip } from '../InfoTip';
import { LegeLijst, NietGevonden } from '../illustraties';
import { PER_PAGINA, LOG_MAX, type ActiviteitenlogboekData } from './useActiviteitenlogboek';
import { dagKop } from './activiteitsdag';

export function Activiteitenlogboek({
  searchTerm, setSearchTerm, filteredEntries, bundels, dateWindow, isLoadingWindow, setDateWindow,
  activeCategory, setActiveCategory, categorieTelling, actor, setActor, actoren, toonRuis, setToonRuis,
  ruisAantal, perDag, logboekVandaag, open, toggleOpen, huidigePagina, setPagina, windowEntries,
  filterActief, wisFilters, sourceEntries,
}: ActiviteitenlogboekData) {
  return (
    <Card as="section" padding="lg">
      <CardHeader
        size="lg"
        eyebrow="Auditspoor"
        title="Wat er gebeurde"
        description="Beheeracties en belangrijke wijzigingen, per dag. Herhaalde acties van dezelfde persoon staan samengevouwen; open een regel voor de details."
      />

      <TableToolbar
        className="mt-5"
        zoek={searchTerm}
        onZoek={setSearchTerm}
        placeholder="Zoek in acties, details of namen…"
        telling={`${filteredEntries.length} ${filteredEntries.length === 1 ? 'actie' : 'acties'}${bundels.length !== filteredEntries.length ? ` · ${bundels.length} regels` : ''}`}
        filters={(
          <>
            <Segmented<typeof dateWindow>
              label="Periode"
              className="h-9 shrink-0 items-center"
              itemClassName="py-1.5"
              waarde={dateWindow}
              opties={([['today', 'Vandaag'], ['7d', '7 dagen'], ['30d', '30 dagen'], ['all', 'Alles']] as Array<[typeof dateWindow, string]>).map(([id, label]) => ({
                waarde: id,
                label: isLoadingWindow && dateWindow === id ? `${label}…` : label,
              }))}
              onChange={setDateWindow}
            />
            <Select
              aria-label="Categorie"
              value={activeCategory}
              onChange={(e) => setActiveCategory(e.target.value as typeof activeCategory)}
              className="!h-9 !w-auto min-w-[11rem] !py-1 sm:!text-xs font-semibold"
            >
              <option value="all">Alle categorieën</option>
              {(Object.keys(CATEGORY_LABELS) as Categorie[]).map((c) => (
                <option key={c} value={c}>{CATEGORY_LABELS[c]}{categorieTelling.get(c) ? ` (${categorieTelling.get(c)})` : ''}</option>
              ))}
            </Select>
            <Select
              aria-label="Wie"
              value={actor}
              onChange={(e) => setActor(e.target.value)}
              className="!h-9 !w-auto min-w-[10rem] !py-1 sm:!text-xs font-semibold"
            >
              <option value="">Iedereen</option>
              {actoren.map(([naam, n]) => <option key={naam} value={naam}>{naam} ({n})</option>)}
            </Select>
          </>
        )}
        acties={(
          <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-600">
            <Switch checked={toonRuis} onChange={setToonRuis} label="Systeemhartslagen tonen" />
            <span className="inline-flex items-center gap-1">
              Hartslagen{ruisAantal > 0 ? <span className="text-slate-500">({ruisAantal})</span> : null}
              <InfoTip label="Uitleg hartslagen"><p>Automatische meldingen van de nachtelijke taken (back-up, synchronisatie van de laadpalen, weekrapport). Ze bewijzen dat de taken draaien, maar zeggen niets over wat iemand deed; daarom staan ze standaard uit.</p></InfoTip>
            </span>
          </label>
        )}
      />

      <div className="mt-5">
        {bundels.length > 0 ? (
          // Een lijst, geen tabel: per dag een kop en een ul met regels die
          // openklappen (rijrecept: px-4 py-3, titel 15 px, meta 13 px). De
          // regels zelf houden hun raster (tijd, categorie, actie, wie).
          <Card padding="none" className="overflow-hidden">
            {perDag.map(({ dag, bundels: rijen }) => (
              <section key={dag} aria-label={dagKop(dag, logboekVandaag)}>
                <div className="flex items-baseline justify-between gap-3 border-b border-hairline-subtle bg-surface-muted/60 px-4 py-1.5">
                  <h3 className="text-subsection-title text-slate-700">{dagKop(dag, logboekVandaag)}{dag === logboekVandaag || dag === addDagen(logboekVandaag, -1) ? <span className="ml-2 font-normal text-slate-500">{formatDayLong(dag)}</span> : null}</h3>
                  <span className="text-xs font-medium text-slate-500">{rijen.reduce((a, b) => a + b.items.length, 0)} {rijen.reduce((a, b) => a + b.items.length, 0) === 1 ? 'actie' : 'acties'}</span>
                </div>
                <ul className="divide-y divide-hairline-subtle">
                  {rijen.map((b) => {
                    const isOpen = open.has(b.key);
                    return (
                      <li key={b.key}>
                        <Activiteitsregel bundel={b} isOpen={isOpen} toggleOpen={toggleOpen} />
                        <Uitklap open={isOpen}>
                          <Activiteitsdetail bundel={b} />
                        </Uitklap>
                      </li>
                    );
                  })}
                </ul>
              </section>
            ))}
            <Paginering className="border-t border-hairline-subtle" totaal={bundels.length} perPagina={PER_PAGINA} pagina={huidigePagina} onPagina={setPagina} />
            {/* De server geeft hoogstens 5000 regels (systeemRoutes, window=all
                of 30d); haalt een venster die grens, dan zegt het scherm dat
                in plaats van stil af te kappen (15-10). */}
            {windowEntries !== null && windowEntries.length >= LOG_MAX && (
              <p className="border-t border-hairline-subtle px-4 py-2.5 text-xs text-slate-500">Je ziet de {LOG_MAX} nieuwste regels van deze periode.</p>
            )}
          </Card>
        ) : filterActief ? (
          <EmptyState
            illustratie={<NietGevonden />}
            title={searchTerm.trim() ? `Geen resultaten voor “${searchTerm.trim()}”` : 'Niets gevonden met deze filters'}
            message="Pas de zoekterm, de categorie, de persoon of de periode aan."
            action={<Button variant="secondary" onClick={wisFilters}>Filters wissen</Button>}
          />
        ) : (
          <EmptyState
            illustratie={sourceEntries.length > 0 ? <NietGevonden /> : <LegeLijst />}
            title={sourceEntries.length > 0 ? 'Geen activiteit in deze periode' : 'Nog geen activiteit gelogd'}
            message={sourceEntries.length > 0 ? (ruisAantal > 0 && !toonRuis ? 'Alleen systeemhartslagen in deze periode. Kies een ruimere periode of zet de hartslagen aan.' : 'Kies een ruimere periode om oudere activiteit te zien.') : 'Zodra beheerders acties uitvoeren, verschijnen ze hier vanzelf.'}
            action={sourceEntries.length > 0 && dateWindow !== 'all' ? <Button variant="secondary" onClick={() => setDateWindow('all')}>Alles tonen</Button> : undefined}
          />
        )}
      </div>
    </Card>
  );
}
