import { useEffect, useState } from 'react';
import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import { nieuweUserFormulierSchema, userFormulierSchema } from '../../../shared/schemas/user';
import { FolderOpen, History, Info, MailPlus, Pause, Play, Plus, RotateCcw, Send, ShieldOff, Trash2, Upload, UserX } from 'lucide-react';
import type { User } from '../../types';
import { useAppDataContext } from '../../app/AppDataContext';
import { notify } from '../../lib/ui';
import { EXPIRY_SOORT_LABELS } from '../../lib/format';
import { sortedNameToken, vindNaamBotsingen } from '../../lib/planning';
import { ConfirmationModal, PageHeader, PageShell } from '../../components/ui';
import { CredentialsModal } from '../../components/CredentialsModal';
import { apiFetch } from '../../lib/api';
import { Button } from '../../components/primitives';
import { ActieMenu, type ActieMenuItem } from '../../components/ActieMenu';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { Persoonskaart } from '../../components/Persoonskaart';
import { UserDocumentsModal } from './UserDocumentsModal';
import { BroadcastDocumentModal } from './BroadcastDocumentModal';
import { EntityHistoryModal } from '../../components/EntityHistoryModal';
import { useUitnodigen, useUitnodigingen } from './Uitnodigen';
import { uitnodigingBeletsel } from '../../../shared/uitnodiging';
import { vandaagBrussel } from '../../lib/brussel';
import { toekomstOpNaam, uitDienstWaarschuwing } from '../../lib/uitDienstWaarschuwing';
import { type UserDraft, type Inloggegevens } from '../../components/gebruikers/gebruikersTypes';
import { useGebruikersstatus } from '../../components/gebruikers/useGebruikersstatus';
import { useGebruikersimport } from '../../components/gebruikers/useGebruikersimport';
import { useNieuwWachtwoord } from '../../components/gebruikers/useNieuwWachtwoord';
import { useUitDienst } from '../../components/gebruikers/useUitDienst';
import { NieuwWachtwoord } from '../../components/gebruikers/NieuwWachtwoord';
import { UitDienst } from '../../components/gebruikers/UitDienst';
import { useGebruikerslijst } from '../../components/gebruikers/useGebruikerslijst';
import { Gebruikerslijst } from '../../components/gebruikers/Gebruikerslijst';
import { GebruikerToevoegen } from '../../components/gebruikers/GebruikerToevoegen';
import { GebruikerBewerken } from '../../components/gebruikers/GebruikerBewerken';

export function ManageUsersView({ title = 'Gebruikers', currentUser }: {
  title?: string;
  currentUser: User;
}) {
  // Gebruikers, savers en de collecties voor de historiek-modal komen uit de
  // datalaag (AppDataContext). Twee opslagpaden, bewust:
  // - `saveUsers` (hele lijst) blijft het pad voor de Excel-import en de
  //   bulkacties op een selectie: één atomaire save mét revisie- en
  //   massa-verwijder-vangrail (per record in een lus zou N× de volledige
  //   Auth-sync draaien en halverwege kunnen stranden).
  // - `saveUser`/`createUser`/`deleteUser` (PUT/POST one/DELETE) voor
  //   bewerken, toevoegen, verwijderen en de snelle pauzeer/activeer-knop.
  const { users, saveUsers: onSave, saveUser: onSaveUser, createUser: onCreateUser, deleteUser: onDeleteUser, fetchUsers, shifts, leaveRequests, swaps } = useAppDataContext();
  const {
    isImporting, importRef, handleFileUpload, pendingImportUsers, setPendingImportUsers,
    setPendingImportMessage, handleConfirmImport, pendingImportMessage,
  } = useGebruikersimport(users, onSave);
  const [showAddModal, setShowAddModal] = useState(false);
  const [editingUser, setEditingUser] = useState<UserDraft | null>(null);
  const status = useGebruikersstatus(fetchUsers, editingUser);
  const { userExpiries, setUserExpiries, vervalDraft, setVervalDraft, vervaldataGeladen, setPushUserIds } = status;
  const [viewingHistoryUser, setViewingHistoryUser] = useState<User | null>(null);
  const [viewingChangeLogUser, setViewingChangeLogUser] = useState<User | null>(null);
  const [documentsUser, setDocumentsUser] = useState<User | null>(null);
  const [showBroadcast, setShowBroadcast] = useState(false);
  const [newUser, setNewUser] = useState({ name: '', role: 'chauffeur', employeeId: '', password: '', phone: '', email: '' });
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [credentialsModal, setCredentialsModal] = useState<Inloggegevens | null>(null);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);
  // ⋯-overflowmenu per rij: zes losse knoppen naast elkaar was te druk
  // (design-review); Bewerken blijft direct, de rest zit in het menu.
  // Pauzeren met toekomstige diensten op naam vraagt eerst een bevestiging (nr. 48).
  const [pauzeerUser, setPauzeerUser] = useState<User | null>(null);

  const activeAdmins = users.filter((u) => u.role === 'admin' && u.isActive !== false);
  // Nr. 48 (05-11): wie uit dienst gaat of gepauzeerd wordt, houdt zijn
  // toekomstige diensten op naam (het bord en de dekking tonen die dan als
  // weggeruild naar iemand uit dienst, resp. als gat). Alleen een
  // waarschuwing, geteld uit de rijen en ruilen die de staf al heeft.
  const toekomstWaarschuwing = (u: User) => uitDienstWaarschuwing(toekomstOpNaam(shifts, swaps, u.id, vandaagBrussel()));
  const isProtectedAdmin = (user: User) => user.role === 'admin' && user.isActive !== false && activeAdmins.length === 1;
  const lijst = useGebruikerslijst(currentUser, isProtectedAdmin, status);
  const { clearSelection, selectedIds, isBulkProtected, toestellenTelling } = lijst;

  const [isSubmittingUser, setIsSubmittingUser] = useState(false);
  // Veldfouten per formulier: het gedeelde schema vóór submit én de
  // server-veldfouten van een 400 — bij het veld (Field error), niet als toast.
  const nieuwF = useVeldfouten();
  const bewerkF = useVeldfouten();
  const nieuwFouten = nieuwF.fouten;
  const bewerkFouten = bewerkF.fouten;
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { if (showAddModal) nieuwF.wis(); }, [showAddModal]);
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { bewerkF.wis(); }, [editingUser?.id]);
  // Onbewaarde invoer (tranche 3A): Annuleren, kruisje, Escape en backdrop
  // vragen eerst "Wijzigingen niet bewaren?". Bij bewerken telt de
  // vervaldata-draft mee; die vergelijken we met de bewaarde vervaldata
  // i.p.v. met een momentopname, want de draft wordt pas ná het openen gevuld.
  const { vuil: nieuwVuil } = useVuil(newUser, showAddModal);
  const { vuil: bewerkUserVuil } = useVuil(editingUser, !!editingUser, editingUser?.id);
  const vervalBestaand = editingUser ? userExpiries[editingUser.id] ?? {} : {};
  const vervalVuil = !!editingUser && vervaldataGeladen && Object.keys(EXPIRY_SOORT_LABELS).some((soort) => (vervalDraft[soort] ?? '').trim() !== (vervalBestaand[soort] ?? ''));
  const bewerkVuil = bewerkUserVuil || vervalVuil;
  // Naam-botsing-poort: de planning koppelt matrixcellen aan accounts op naam
  // (accent-/volgorde-ongevoelig), en bij twee accounts op dezelfde sleutel
  // weigert de server te kiezen — de chauffeur valt dan uit maandplanning,
  // dekking en dagweergave (geval van 23-08). Opslaan mag wél
  // (twee échte collega's kunnen dezelfde naam hebben), maar alleen na een
  // expliciete bevestiging.
  const [confirmNaamBotsing, setConfirmNaamBotsing] = useState<{ melding: string; doorgaan: () => void } | null>(null);
  const naamBotsingMelding = (botsingen: User[]) => {
    const wie = botsingen.map((b) => `${b.name}${b.employeeId ? ` (${b.employeeId})` : ''}`).join(', ');
    return `Er bestaat al een account met deze naam: ${wie}. Twee accounts met dezelfde naam kunnen niet aan de planning gekoppeld worden, de diensten op die naam verdwijnen dan uit de maandplanning en de dekking. Toch opslaan?`;
  };

  const handleAddUser = async () => {
    if (isSubmittingUser) return;

    const userToAdd: UserDraft = {
      id: typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
      name: newUser.name,
      role: newUser.role as any,
      employeeId: newUser.employeeId || `VHB-${Math.floor(1000 + Math.random() * 9000)}`,
      password: newUser.password,
      phone: newUser.phone,
      email: newUser.email,
      isActive: true,
    };

    // Gedeeld contract (shared/schemas/user.ts): naam, e-mail (verplicht om
    // te kunnen inloggen), tijdelijk wachtwoord, GSM — fouten bij het veld.
    if (!nieuwF.controleer(nieuweUserFormulierSchema, userToAdd)) return;

    const botsingen = vindNaamBotsingen(userToAdd.name, users);
    if (botsingen.length > 0) {
      setConfirmNaamBotsing({ melding: naamBotsingMelding(botsingen), doorgaan: () => void voerToevoegenUit(userToAdd) });
      return;
    }
    await voerToevoegenUit(userToAdd);
  };

  const voerToevoegenUit = async (userToAdd: UserDraft) => {
    setIsSubmittingUser(true);
    const success = await onCreateUser(userToAdd, nieuwF.zet).finally(() => setIsSubmittingUser(false));
    if (!success) return;
    setShowAddModal(false);
    setNewUser({ name: '', role: 'chauffeur', employeeId: '', password: '', phone: '', email: '' });
    setCredentialsModal({
      title: 'Nieuwe gebruiker aangemaakt',
      email: userToAdd.email || '',
      password: userToAdd.password || '',
    });
  };

  const handleUpdateUser = async () => {
    if (isSubmittingUser) return;
    if (!editingUser) return;
    // Gedeeld contract (shared/schemas/user.ts): fouten bij het veld.
    if (!bewerkF.controleer(userFormulierSchema, editingUser)) return;

    const originalUser = users.find((u) => u.id === editingUser.id);
    const isOnlyActiveAdmin = originalUser?.role === 'admin' && originalUser.isActive !== false && activeAdmins.length === 1;
    const adminWouldBeRemoved = editingUser.role !== 'admin' || editingUser.isActive === false;
    if (isOnlyActiveAdmin && adminWouldBeRemoved) {
      // Bij het veld dat het veroorzaakt (rol of Account actief), zodat de
      // focus erheen gaat; de tekst is dezelfde als de vroegere toast.
      bewerkF.zet({ [editingUser.role !== 'admin' ? 'role' : 'isActive']: 'Je kunt de laatste actieve admin niet degraderen of deactiveren.' });
      return;
    }

    // Alleen poorten als déze save de botsing introduceert (naam-sleutel
    // gewijzigd): een al bestaande dubbel mag het bewerken van andere velden
    // niet blijven tegenhouden — daarvoor staat de hint onder het naamveld.
    const botsingen = vindNaamBotsingen(editingUser.name, users, editingUser.id);
    const naamGewijzigd = sortedNameToken(editingUser.name) !== sortedNameToken(originalUser?.name ?? '');
    if (botsingen.length > 0 && naamGewijzigd) {
      setConfirmNaamBotsing({ melding: naamBotsingMelding(botsingen), doorgaan: () => void voerBijwerkenUit() });
      return;
    }
    await voerBijwerkenUit();
  };

  const voerBijwerkenUit = async () => {
    if (!editingUser) return;
    setIsSubmittingUser(true);
    const success = await onSaveUser(editingUser, bewerkF.zet).finally(() => setIsSubmittingUser(false));
    if (!success) return;
    // Vervaldata pas ná een geslaagde user-save: alleen de gewijzigde soorten,
    // en alleen als ze geladen zijn (anders is een lege draft geen wijziging
    // maar onbekend, en zou elke soort op null gezet worden).
    const bestaand = userExpiries[editingUser.id] ?? {};
    for (const soort of vervaldataGeladen ? Object.keys(EXPIRY_SOORT_LABELS) : []) {
      const nieuw = (vervalDraft[soort] ?? '').trim();
      const oud = bestaand[soort] ?? '';
      if (nieuw === oud) continue;
      try {
        const res = await apiFetch('/api/user-expiries', {
          method: 'PUT',
          body: JSON.stringify({ userId: editingUser.id, soort, validUntil: nieuw || null }),
        });
        if (!res.ok) throw Object.assign(new Error(''), { status: res.status });
        setUserExpiries((prev) => {
          const per = { ...(prev[editingUser.id] ?? {}) };
          if (nieuw) per[soort] = nieuw; else delete per[soort];
          return { ...prev, [editingUser.id]: per };
        });
      } catch (err) {
        meldSchrijffout(`${EXPIRY_SOORT_LABELS[soort]} opslaan`, err);
      }
    }
    setEditingUser(null);
  };

  const handleDeleteUser = async () => {
    if (!confirmDeleteId) return;
    const userToDelete = users.find((u) => u.id === confirmDeleteId);
    const isOnlyActiveAdmin = userToDelete?.role === 'admin' && userToDelete.isActive !== false && activeAdmins.length === 1;
    if (isOnlyActiveAdmin) {
      notify('Je kunt de laatste actieve admin niet verwijderen.', 'error');
      setConfirmDeleteId(null);
      return;
    }
    const success = await onDeleteUser(confirmDeleteId);
    if (!success) return;
    if (editingUser?.id === confirmDeleteId) setEditingUser(null);
    setConfirmDeleteId(null);
  };


  // Uitnodigen voor het portaal (30-09): één persoon vanuit het rijmenu of de
  // selectie vanuit de bulkbalk; zie Uitnodigen.tsx en api/_lib/uitnodiging.ts.
  // Wie nog nooit inlogde en een adres heeft, kan; de rest slaat de server over.
  const uitnodigingen = useUitnodigingen();
  const [uitnodigingVanBulk, setUitnodigingVanBulk] = useState(false);
  const uitnodigen = useUitnodigen({
    onVerstuurd: () => {
      void uitnodigingen.laad();
      if (uitnodigingVanBulk) clearSelection();
    },
  });
  const nodigUit = (ids: string[], vanBulk: boolean) => {
    setUitnodigingVanBulk(vanBulk);
    void uitnodigen.start(ids);
  };
  const uitnodigbaarGeselecteerd = users.filter((u) => selectedIds.has(u.id) && uitnodigingBeletsel(u) === null).length;

  const [bulkBezig, setBulkBezig] = useState<'pauzeren' | 'activeren' | null>(null);
  const bulkSetActive = async (active: boolean) => {
    setBulkBezig(active ? 'activeren' : 'pauzeren');
    try { await bulkSetActiveInner(active); } finally { setBulkBezig(null); }
  };
  const bulkSetActiveInner = async (active: boolean) => {
    const targetIds = new Set([...selectedIds].filter((id) => { const u = users.find((x) => x.id === id); return !!u && (active || !isBulkProtected(u)); }));
    if (targetIds.size === 0) return notify('Geen gebruikers om te wijzigen.', 'error');
    const success = await onSave(users.map((u) => (targetIds.has(u.id) ? { ...u, isActive: active } : u)));
    if (success) { notify(`${targetIds.size} gebruiker(s) ${active ? 'geactiveerd' : 'gepauzeerd'}.`, 'success'); clearSelection(); }
  };
  const quickToggleActive = async (u: User) => {
    if (u.isActive !== false && isProtectedAdmin(u)) return notify('Je kunt de laatste actieve admin niet pauzeren.', 'error');
    // Staan er nog diensten op naam, dan eerst de bevestiging (zie pauzeerUser).
    if (u.isActive !== false && toekomstWaarschuwing(u)) { setPauzeerUser(u); return; }
    const gewijzigd = { ...u, isActive: u.isActive === false };
    await onSaveUser(gewijzigd);
  };
  // De ConfirmationModal wacht op deze Promise (knop `bezig`) en sluit daarna
  // zelf via onClose (fase 2).
  const handleBulkDelete = async () => {
    const targetIds = new Set([...selectedIds].filter((id) => { const u = users.find((x) => x.id === id); return !!u && !isBulkProtected(u); }));
    if (targetIds.size === 0) return notify('Geen gebruikers om te verwijderen (beschermde accounts overgeslagen).', 'error');
    const success = await onSave(users.filter((u) => !targetIds.has(u.id)));
    if (success) { notify(`${targetIds.size} gebruiker(s) verwijderd.`, 'success'); clearSelection(); }
  };

  // Twee-stapsverificatie resetten (verbeterronde 07-09, nr. 8): voor een
  // planner/admin die zijn authenticator kwijt is. Verwijdert de factoren in
  // Supabase Auth; bij de volgende aanmelding schrijft de collega zich
  // opnieuw in (of meteen, als MFA_STAF=aan).
  const [mfaResetUser, setMfaResetUser] = useState<User | null>(null);
  const handleMfaReset = async () => {
    if (!mfaResetUser) return;
    const doel = mfaResetUser;
    setMfaResetUser(null);
    try {
      const response = await apiFetch(`/api/admin/users/${doel.id}/mfa-reset`, { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) return meldSchrijffout('Twee-stapsverificatie resetten', { status: response.status, message: data.error });
      notify(data.verwijderd > 0
        ? `Twee-stapsverificatie van ${doel.name} is gereset. Bij de volgende aanmelding stelt ${doel.name} hem opnieuw in.`
        : `${doel.name} had geen twee-stapsverificatie ingesteld.`, 'success');
    } catch (error) {
      meldSchrijffout('Twee-stapsverificatie resetten', error);
    }
  };

  const reset = useNieuwWachtwoord(setCredentialsModal);
  const { setConfirmResetUser } = reset;
  const vertrek = useUitDienst(toekomstWaarschuwing, setPushUserIds, fetchUsers);
  const { openUitDienst } = vertrek;

  // Rijmenu van één medewerker: dezelfde lijst op desktop (tabelrij) en op
  // de telefoon (kaart), zodat daar geen actie ontbreekt.
  const rijMenu = (u: User): ActieMenuItem[] => [
    { label: 'Verlof- en dienstruilhistoriek', icon: <Info size={16} />, onClick: () => setViewingHistoryUser(u) },
    { label: 'Documenten beheren', icon: <FolderOpen size={16} />, onClick: () => setDocumentsUser(u) },
    { label: 'Wijzigingsgeschiedenis', icon: <History size={16} />, onClick: () => setViewingChangeLogUser(u) },
    ...(uitnodigingBeletsel(u) === null
      ? [{
          label: uitnodigingen.perUser.has(String(u.id)) ? 'Uitnodiging opnieuw sturen' : 'Uitnodigen voor het portaal',
          icon: <MailPlus size={16} />,
          onClick: () => nodigUit([u.id], false),
        }]
      : []),
    { label: 'Nieuw tijdelijk wachtwoord', icon: <RotateCcw size={16} />, onClick: () => setConfirmResetUser(u) },
    ...(u.role === 'planner' || u.role === 'admin'
      ? [{ label: 'Twee-stapsverificatie resetten', icon: <ShieldOff size={16} />, onClick: () => setMfaResetUser(u) }]
      : []),
    {
      label: u.isActive !== false ? 'Gebruiker pauzeren' : 'Gebruiker activeren',
      icon: u.isActive !== false ? <Pause size={16} /> : <Play size={16} />,
      disabled: u.isActive !== false && isProtectedAdmin(u),
      onClick: () => { void quickToggleActive(u); },
    },
    ...(u.isActive !== false
      ? [{ label: 'Uit dienst', icon: <UserX size={16} />, disabled: u.id === currentUser.id || isProtectedAdmin(u), onClick: () => openUitDienst(u) }]
      : []),
    { label: 'Gebruiker verwijderen', icon: <Trash2 size={16} />, gevaarlijk: true, scheiding: true, disabled: isProtectedAdmin(u), onClick: () => setConfirmDeleteId(u.id) },
  ];

  const acties = {
    users, currentUser, status, uitnodigen, uitnodigbaarGeselecteerd, nodigUit, bulkBezig, bulkSetActive,
    setConfirmBulkDelete, uitnodigingen, setEditingUser, rijMenu, setShowAddModal,
  };
  const nieuw = {
    showAddModal, setShowAddModal, nieuwVuil, handleAddUser, nieuwFouten, newUser, users, setNewUser, nieuwF,
    isSubmittingUser,
  };
  const bewerken = {
    editingUser, setEditingUser, bewerkVuil, handleUpdateUser, bewerkFouten, users, bewerkF, vervalDraft,
    vervaldataGeladen, setVervalDraft, toestellenTelling, isProtectedAdmin, setConfirmDeleteId,
    isSubmittingUser,
  };

  return (
    <PageShell>
      <PageHeader
        view="gebruikers"
        title={title}
        actions={(
          <>
            <AanwezigOpScherm />
            {/* Eén gouden knop in de kop; Excel-import en het document-
                rondsturen zitten in het "…"-menu ernaast — zo stapelen er op
                mobiel geen drie knoppen (afwerking 04-09, nr. 5 en 7). */}
            <input ref={importRef} type="file" accept=".xlsx, .xls" className="hidden" onChange={handleFileUpload} disabled={isImporting} />
            <ActieMenu
              label="Meer acties"
              align="left"
              items={[
                { label: isImporting ? 'Bezig met importeren…' : 'Excel importeren', icon: <Upload size={16} />, disabled: isImporting, onClick: () => importRef.current?.click() },
                { label: 'Document naar iedereen', icon: <Send size={16} />, onClick: () => setShowBroadcast(true) },
              ]}
            />
            <Button variant="primary" icon={<Plus size={16} />} onClick={() => setShowAddModal(true)}>
              Gebruiker toevoegen
            </Button>
          </>
        )}
      />

      {/* Eén tabelkaart (TableShell): kop met uitrol-tellers, toolbar
          (zoeken/filters/telling) en bulkbalk, daaronder de tabel. `past`:
          de tabel staat alleen vanaf md en past daar in haar kader, dus geen
          scrollcontainer en de kolomkop plakt onder de topbar. */}
      <Gebruikerslijst {...lijst} {...acties} />

      {uitnodigen.venster}
      <ConfirmationModal open={!!pauzeerUser} onClose={() => setPauzeerUser(null)} onConfirm={async () => { if (pauzeerUser) await onSaveUser({ ...pauzeerUser, isActive: false }); }} title="Gebruiker pauzeren" message={pauzeerUser ? `${pauzeerUser.name} ${toekomstWaarschuwing(pauzeerUser) ?? ''}` : ''} confirmText="Toch pauzeren" variant="warning" />
      <ConfirmationModal open={!!confirmDeleteId} onClose={() => setConfirmDeleteId(null)} onConfirm={handleDeleteUser} title="Gebruiker verwijderen" message="Weet je zeker dat je deze gebruiker wilt verwijderen? Deze actie kan niet ongedaan worden gemaakt." />
      <ConfirmationModal open={confirmBulkDelete} onClose={() => setConfirmBulkDelete(false)} onConfirm={handleBulkDelete} title="Gebruikers verwijderen" message={`Weet je zeker dat je ${selectedIds.size} geselecteerde gebruiker(s) wilt verwijderen? Beschermde accounts (jezelf, de laatste actieve admin) worden overgeslagen. Dit kan niet ongedaan worden gemaakt.`} confirmText="Verwijderen" variant="warning" />
      <ConfirmationModal open={!!pendingImportUsers} onClose={() => { setPendingImportUsers(null); setPendingImportMessage(''); }} onConfirm={handleConfirmImport} title="Gebruikers importeren" message={pendingImportMessage || 'Wil je deze import toepassen?'} confirmText="Importeren" variant="warning" />
      <ConfirmationModal open={!!confirmNaamBotsing} onClose={() => setConfirmNaamBotsing(null)} onConfirm={() => { const poort = confirmNaamBotsing; setConfirmNaamBotsing(null); poort?.doorgaan(); }} title="Naam bestaat al" message={confirmNaamBotsing?.melding ?? ''} confirmText="Toch opslaan" variant="warning" />

      <GebruikerToevoegen {...nieuw} />
      <GebruikerBewerken {...bewerken} />
      <NieuwWachtwoord {...reset} />

      <ConfirmationModal
        open={!!mfaResetUser}
        onClose={() => setMfaResetUser(null)}
        onConfirm={() => { void handleMfaReset(); }}
        title="Twee-stapsverificatie resetten?"
        variant="warning"
        confirmText="Ja, resetten"
        message={`De authenticator-koppeling van ${mfaResetUser?.name ?? ''} wordt verwijderd. Bij de volgende aanmelding stelt ${mfaResetUser?.name ?? 'de collega'} twee-stapsverificatie opnieuw in. Doe dit alleen op vraag van de collega zelf.`}
      />

      <UitDienst {...vertrek} />

      <CredentialsModal
        open={!!credentialsModal}
        onClose={() => setCredentialsModal(null)}
        title={credentialsModal?.title || 'Toegangsgegevens'}
        email={credentialsModal?.email || ''}
        password={credentialsModal?.password || ''}
      />

      <Persoonskaart
        user={viewingHistoryUser}
        shifts={shifts}
        leaveRequests={leaveRequests}
        swaps={swaps}
        users={users}
        onClose={() => setViewingHistoryUser(null)}
      />

      {documentsUser && <UserDocumentsModal user={documentsUser} onClose={() => setDocumentsUser(null)} />}
      {showBroadcast && <BroadcastDocumentModal onClose={() => setShowBroadcast(false)} />}

      <EntityHistoryModal
        open={!!viewingChangeLogUser}
        onClose={() => setViewingChangeLogUser(null)}
        entityType="user"
        entityId={viewingChangeLogUser?.id ?? ''}
        title={viewingChangeLogUser ? `${viewingChangeLogUser.name} (${viewingChangeLogUser.role})` : undefined}
      />
    </PageShell>
  );
}

/** Menu-item voor het ⋯-overflowmenu per gebruikersrij. */
