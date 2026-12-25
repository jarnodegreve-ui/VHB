import { CalendarOff, LogIn, MailPlus, Pause, Play, Plus, Trash2 } from 'lucide-react';
import type { User } from '../../types';
import { cn } from '../../lib/ui';
import { formatTijdstip } from '../../lib/format';
import { EmptyState } from '../ui';
import { Button, FilterChip, MicroLabel, Segmented } from '../primitives';
import { BulkBar, Checkbox, SortTh, StickyThead, TableToolbar } from '../Table';
import { Tabel, TableShell, Td, Th } from '../TabelBasis';
import { ActieMenu, type ActieMenuItem } from '../ActieMenu';
import { Card, CardHeader } from '../Card';
import { NaamInTabel, NaamOpKaart } from './Gebruikersnaam';
import { AccountBadge, Gebruikerstellers, MeldingenBadge } from './Gebruikersstatus';
import { LegeLijst, NietGevonden } from '../illustraties';
import { LijstAnimatie, LijstRij } from '../LijstRij';
import { UitnodigingRegel, type useUitnodigen, type useUitnodigingen } from '../../views/admin/Uitnodigen';
import { type useGebruikerslijst } from './useGebruikerslijst';
import { type Gebruikersstatus } from './useGebruikersstatus';

/** Rol als metaregel in de lijst; een chauffeur met "Ook technieker" toont beide. */
const rolRegel = (u: User) => (u.role === 'chauffeur' && u.ookTechnieker ? 'chauffeur + technieker' : u.role);

export function Gebruikerslijst({
  users, currentUser, status, userSearch, setUserSearch, voorkeur, roleFilter, setRoleFilter, alleenNooitIn,
  setAlleenNooitIn, alleenNietInPlanning, setAlleenNietInPlanning, selectedIds, setSelectedIds,
  clearSelection, sort, isBulkProtected, toestellenTelling, uitnodigen, uitnodigbaarGeselecteerd, nodigUit,
  bulkBezig, bulkSetActive, setConfirmBulkDelete, uitnodigingen, setEditingUser, rijMenu, setShowAddModal,
}: ReturnType<typeof useGebruikerslijst> & {
  users: User[];
  currentUser: User;
  status: Gebruikersstatus;
  uitnodigen: ReturnType<typeof useUitnodigen>;
  uitnodigbaarGeselecteerd: number;
  nodigUit: (ids: string[], vanBulk: boolean) => void;
  bulkBezig: 'pauzeren' | 'activeren' | null;
  bulkSetActive: (active: boolean) => Promise<void>;
  setConfirmBulkDelete: (open: boolean) => void;
  uitnodigingen: ReturnType<typeof useUitnodigingen>;
  setEditingUser: (user: User) => void;
  rijMenu: (u: User) => ActieMenuItem[];
  setShowAddModal: (open: boolean) => void;
}) {
  const { pushUserIds, pushStaat, toestellenStaat, toestellenPerUser, planningPresence } = status;
  // Uitrol-teller: alleen actieve medewerkers tellen mee — een gepauzeerd
  // account zonder meldingen is geen openstaand punt.
  const actieveUsers = users.filter((u) => u.isActive !== false && u.name.trim().toLowerCase() !== 'beheerder');
  const pushTotaal = actieveUsers.length;
  const pushMetAan = actieveUsers.filter((u) => pushUserIds.has(String(u.id))).length;
  const meldingenBadge = (u: User, kaart: boolean) => (
    <MeldingenBadge pushStaat={pushStaat} aan={pushUserIds.has(String(u.id))} kaart={kaart} />
  );
  // Adoptie-zicht voor de uitrol (idee 47): hoeveel actieve chauffeurs hebben
  // ooit ingelogd? Wie nooit inlogde bereik je met niets wat het portaal stuurt
  // — dat is precies wie je nog persoonlijk moet meekrijgen.
  const actieveChauffeurs = actieveUsers.filter((u) => u.role === 'chauffeur');
  const chauffeursOoitIn = actieveChauffeurs.filter((u) => Boolean(u.lastLogin)).length;
  const nooitIngelogd = actieveChauffeurs.length - chauffeursOoitIn;
  // Chauffeur-accounts zonder cel aan het einde van de bekende planning:
  // nooit aanwezig, óf laatste cel vóór het matrix-einde (kolom weggevallen).
  const laatsteInPlanning = (u: User) => planningPresence.laatstePerId.get(String(u.id));
  const nietInPlanning = (u: User) => {
    if (!planningPresence.geladen || u.role !== 'chauffeur' || u.isActive === false) return false;
    const laatste = laatsteInPlanning(u);
    return !laatste || laatste < planningPresence.tot;
  };
  const aantalNietInPlanning = actieveChauffeurs.filter(nietInPlanning).length;

  // Het technische 'beheerder'-account blijft verborgen tenzij je het zelf bent.
  const zichtbareUsers = users.filter((u) => {
    const isBeheerder = u.name.toLowerCase() === 'beheerder';
    const isMe = u.id === currentUser.id;
    return !isBeheerder || isMe;
  });
  const filteredUsers = zichtbareUsers
    .filter((u) => roleFilter === 'all' || u.role === roleFilter)
    .filter((u) => !alleenNooitIn || (u.role === 'chauffeur' && u.isActive !== false && !u.lastLogin))
    .filter((u) => !alleenNietInPlanning || nietInPlanning(u))
    .filter((u) => {
      const q = userSearch.trim().toLowerCase();
      if (!q) return true;
      return [u.name, u.employeeId, u.email ?? ''].join(' ').toLowerCase().includes(q);
    })
    .sort((a, b) => a.name.localeCompare(b.name, 'nl'));
  // Sorteerbare kolommen; standaard op naam (zoals voorheen). De naam-
  // volgorde hierboven blijft de secundaire orde (stabiele sort).
  const sortedUsers = sort.sorteer(filteredUsers, (u, k) => {
    switch (k) {
      case 'naam': return u.name;
      case 'status': return u.isActive !== false ? 0 : 1;
      case 'meldingen': return pushUserIds.has(String(u.id)) ? 0 : 1;
      case 'laatst': return u.lastLogin || null;
      case 'sessies': return toestellenPerUser.get(String(u.id)) ?? 0;
    }
  });
  const filterActief = roleFilter !== 'all' || alleenNooitIn || alleenNietInPlanning || userSearch.trim() !== '';
  const wisFilters = () => { setRoleFilter('all'); setAlleenNooitIn(false); setAlleenNietInPlanning(false); setUserSearch(''); };

  const toggleSelect = (id: string) => setSelectedIds((prev) => { const n = new Set(prev); if (n.has(id)) n.delete(id); else n.add(id); return n; });
  const selectableIds = filteredUsers.filter((u) => !isBulkProtected(u)).map((u) => u.id);
  const allSelected = selectableIds.length > 0 && selectableIds.every((id) => selectedIds.has(id));
  const toggleSelectAll = () => setSelectedIds(allSelected ? new Set() : new Set(selectableIds));

  return (
    <TableShell
      label="Gebruikers"
      past
      kop={(
        <div className="space-y-4">
          <CardHeader
            size="lg"
            title="Gebruikerslijst"
            description="Status, meldingen en sessies per medewerker."
            aside={(
              <Gebruikerstellers
                pushStaat={pushStaat}
                pushMetAan={pushMetAan}
                pushTotaal={pushTotaal}
                nooitIngelogd={nooitIngelogd}
                chauffeursOoitIn={chauffeursOoitIn}
                aantalChauffeurs={actieveChauffeurs.length}
                aantalNietInPlanning={aantalNietInPlanning}
              />
            )}
          />
          <TableToolbar
            zoek={userSearch}
            onZoek={setUserSearch}
            placeholder="Zoek naam of nummer…"
            telling={`${sortedUsers.length} van ${zichtbareUsers.length}`}
            dichtheid={voorkeur.dichtheid}
            kolommen={voorkeur.kolommen}
            filters={(
              // Eén blok dat mag omlopen: op de telefoon staat de rolkeuze
              // over de volle breedte en de snelfilters eronder. Als losse
              // stukken in de schuivende filterrij viel de chip "Nog nooit
              // ingelogd" half buiten het kader (alleen zijn icoon zichtbaar).
              <div className="flex w-full flex-wrap items-center gap-1.5">
                <Segmented<typeof roleFilter>
                  label="Rol"
                  telefoon="vol"
                  itemClassName="capitalize"
                  waarde={roleFilter}
                  opties={(['all', 'chauffeur', 'planner', 'admin'] as const).map((role) => ({ waarde: role, label: role === 'all' ? 'Alles' : role }))}
                  onChange={setRoleFilter}
                />
                {/* Snelfilters voor de uitrol. Blijven renderen zolang het
                    filter aanstaat — anders kon een actieve filter zijn eigen
                    knop laten verdwijnen en bleef een lege tabel zonder uitweg
                    achter (controle-ronde 20-08). */}
                {(nooitIngelogd > 0 || alleenNooitIn) && (
                  <FilterChip active={alleenNooitIn} onClick={() => setAlleenNooitIn((v) => !v)} icon={<LogIn size={14} />}>
                    Nog nooit ingelogd ({nooitIngelogd})
                  </FilterChip>
                )}
                {(aantalNietInPlanning > 0 || alleenNietInPlanning) && (
                  <FilterChip active={alleenNietInPlanning} onClick={() => setAlleenNietInPlanning((v) => !v)} icon={<CalendarOff size={14} />}>
                    Niet in de planning ({aantalNietInPlanning})
                  </FilterChip>
                )}
              </div>
            )}
          />
          <BulkBar aantal={selectedIds.size} onWis={clearSelection}>
            <Button
              variant="secondary"
              size="sm"
              icon={<MailPlus size={14} />}
              bezig={uitnodigen.bezig}
              disabled={uitnodigbaarGeselecteerd === 0}
              title={uitnodigbaarGeselecteerd === 0 ? 'Niemand in deze selectie kan uitgenodigd worden: al eens ingelogd, gepauzeerd of geen e-mailadres.' : undefined}
              onClick={() => nodigUit([...selectedIds], true)}
            >
              Uitnodigen
            </Button>
            <Button variant="secondary" size="sm" icon={<Pause size={14} />} bezig={bulkBezig === 'pauzeren'} disabled={bulkBezig === 'activeren'} onClick={() => bulkSetActive(false)}>Pauzeren</Button>
            <Button variant="secondary" size="sm" icon={<Play size={14} />} bezig={bulkBezig === 'activeren'} disabled={bulkBezig === 'pauzeren'} onClick={() => bulkSetActive(true)}>Activeren</Button>
            <Button variant="danger" size="sm" icon={<Trash2 size={14} />} onClick={() => setConfirmBulkDelete(true)}>Verwijderen</Button>
          </BulkBar>
        </div>
      )}
    >
      {sortedUsers.length > 0 && (
        <div className="hidden md:block">
          <Tabel className={voorkeur.tabelClass}>
            <StickyThead>
              <tr>
                <Th className="w-12 !py-1">
                  <Checkbox
                    checked={allSelected}
                    indeterminate={selectedIds.size > 0 && !allSelected}
                    onChange={toggleSelectAll}
                    label="Alles selecteren"
                  />
                </Th>
                <SortTh kolom="naam" sort={sort}>Medewerker</SortTh>
                {voorkeur.zichtbaar('status') && <SortTh kolom="status" sort={sort}>Status</SortTh>}
                {voorkeur.zichtbaar('meldingen') && <SortTh kolom="meldingen" sort={sort} title="Heeft deze medewerker meldingen aan staan op minstens één toestel?">Meldingen</SortTh>}
                {voorkeur.zichtbaar('laatst') && <SortTh kolom="laatst" sort={sort}>Laatst actief</SortTh>}
                {voorkeur.zichtbaar('sessies') && <SortTh kolom="sessies" sort={sort} align="right" className="w-32" title="Aantal goedgekeurde toestellen van deze medewerker.">Toestellen</SortTh>}
                <Th className="text-right">Acties</Th>
              </tr>
            </StickyThead>
            <tbody>
              {/* Tabelrijen: alleen opacity + 8 px (geen hoogte/layout, zie LijstRij). */}
              <LijstAnimatie aantal={sortedUsers.length}>
              {sortedUsers.map((u) => (
                <LijstRij as="tr" key={u.id} className={cn('group border-b border-hairline-subtle last:border-b-0 transition-colors hover:bg-surface-soft-hover', selectedIds.has(u.id) && 'bg-slate-100/60')}>
                  <Td className="w-12 !py-1">
                    <Checkbox
                      checked={selectedIds.has(u.id)}
                      disabled={isBulkProtected(u)}
                      onChange={() => toggleSelect(u.id)}
                      label={`Selecteer ${u.name}`}
                      className={cn(isBulkProtected(u) && 'opacity-30 cursor-not-allowed')}
                    />
                  </Td>
                  <Td>
                    <NaamInTabel
                      naam={u.name}
                      rol={rolRegel(u)}
                      staf={u.role === 'admin' || u.role === 'planner'}
                      nietInPlanning={nietInPlanning(u)}
                      laatste={laatsteInPlanning(u)}
                    />
                  </Td>
                  {voorkeur.zichtbaar('status') && <Td><AccountBadge actief={u.isActive !== false} kaal /></Td>}
                  {/* Zonder abonnement komt géén enkele melding aan. */}
                  {voorkeur.zichtbaar('meldingen') && (
                    <Td>{meldingenBadge(u, false)}</Td>
                  )}
                  {voorkeur.zichtbaar('laatst') && <Td nowrap>{u.lastLogin ? formatTijdstip(u.lastLogin) : <><span className="text-slate-500">Nooit</span><UitnodigingRegel uitnodiging={uitnodigingen.perUser.get(String(u.id))} /></>}</Td>}
                  {voorkeur.zichtbaar('sessies') && <Td num className={toestellenStaat === 'geladen' && (toestellenPerUser.get(String(u.id)) ?? 0) > 0 ? 'text-slate-800' : 'text-slate-500'}>{toestellenTelling(u)}</Td>}
                  <Td className="text-right">
                    <div className="relative flex items-center justify-end gap-1.5">
                      <Button variant="secondary" size="sm" onClick={() => setEditingUser(u)}>Bewerken</Button>
                      <ActieMenu label={`Meer acties voor ${u.name}`} size="sm" items={rijMenu(u)} />
                    </div>
                  </Td>
                </LijstRij>
              ))}
              </LijstAnimatie>
            </tbody>
          </Tabel>
        </div>
      )}
      <div className="md:hidden divide-y divide-hairline-subtle">
        <LijstAnimatie aantal={sortedUsers.length}>
        {sortedUsers.map((u) => (
          <LijstRij as="div" key={u.id} className={cn('p-5 space-y-4 active:bg-slate-50 transition-colors', selectedIds.has(u.id) && 'bg-slate-100/60')}>
            <div className="flex justify-between items-start gap-3">
              <div className="flex items-start gap-2">
                <Checkbox
                  checked={selectedIds.has(u.id)}
                  disabled={isBulkProtected(u)}
                  onChange={() => toggleSelect(u.id)}
                  label={`Selecteer ${u.name}`}
                  className={cn('-ml-3 -mt-3', isBulkProtected(u) && 'opacity-30')}
                />
                <NaamOpKaart
                  naam={u.name}
                  rol={rolRegel(u)}
                  staf={u.role === 'admin' || u.role === 'planner'}
                  nietInPlanning={nietInPlanning(u)}
                />
              </div>
              <div className="flex shrink-0 flex-col items-end gap-1.5">
                <AccountBadge actief={u.isActive !== false} />
                {meldingenBadge(u, true)}
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3 pt-1">
              <Card tone="muted" padding="sm"><MicroLabel>Laatst actief</MicroLabel><p className="mt-1 whitespace-nowrap text-sm font-semibold text-slate-700">{u.lastLogin ? formatTijdstip(u.lastLogin) : <>Nooit<UitnodigingRegel uitnodiging={uitnodigingen.perUser.get(String(u.id))} /></>}</p></Card>
              <Card tone="muted" padding="sm"><MicroLabel>Toestellen</MicroLabel><p className="mt-1 text-sm font-semibold text-slate-700">{toestellenTelling(u)}</p></Card>
            </div>
            {/* Zelfde acties als de tabelrij: Bewerken + het rijmenu. De
                losse iconknoppen misten pauzeren/activeren en de 2FA-reset. */}
            <div className="flex gap-2 pt-1">
              <Button variant="secondary" className="flex-1" onClick={() => setEditingUser(u)}>Bewerken</Button>
              <ActieMenu label={`Meer acties voor ${u.name}`} items={rijMenu(u)} />
            </div>
          </LijstRij>
        ))}
        </LijstAnimatie>
      </div>
      {sortedUsers.length === 0 && (
        <div className="p-6">
          {filterActief ? (
            <EmptyState
              illustratie={<NietGevonden />}
              title={userSearch.trim() ? `Geen resultaten voor “${userSearch.trim()}”` : 'Geen gebruikers voor deze filter'}
              message="Pas de zoekterm of de filters aan."
              action={<Button variant="secondary" onClick={wisFilters}>Zoekterm en filters wissen</Button>}
            />
          ) : (
            <EmptyState
              illustratie={<LegeLijst />}
              title="Nog geen gebruikers"
              message="Voeg een medewerker toe of importeer een Excel-bestand."
              action={<Button variant="secondary" icon={<Plus size={16} />} onClick={() => setShowAddModal(true)}>Gebruiker toevoegen</Button>}
            />
          )}
        </div>
      )}
    </TableShell>
  );
}
