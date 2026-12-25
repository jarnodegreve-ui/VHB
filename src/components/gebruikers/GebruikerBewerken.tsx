import React from 'react';
import { Trash2 } from 'lucide-react';
import { ROLLEN, ROL_LABELS } from '../../../shared/schemas/constanten';
import type { User } from '../../types';
import { EXPIRY_SOORT_LABELS, formatTijdstip } from '../../lib/format';
import { vindNaamBotsingen } from '../../lib/planning';
import { ModalHeader } from '../ui';
import { Button, IconButton, MicroLabel, Switch } from '../primitives';
import { Card } from '../Card';
import { DateInput, Field, Input, Select } from '../Field';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import type { useVeldfouten, Veldfouten } from '../../lib/formulier';
import { type UserDraft } from './gebruikersTypes';
import { type Gebruikersstatus } from './useGebruikersstatus';

/** De jaren met een veld in het formulier: dit jaar, volgend jaar en elk jaar dat al een afwijkend budget heeft. */
const budgetJaren = (budgetten?: Record<string, number>): string[] => {
  const dit = new Date().getFullYear();
  return [...new Set([String(dit), String(dit + 1), ...Object.keys(budgetten ?? {})])].sort();
};

export function GebruikerBewerken({
  editingUser, setEditingUser, bewerkVuil, handleUpdateUser, bewerkFouten, users, bewerkF, vervalDraft,
  vervaldataGeladen, setVervalDraft, toestellenTelling, isProtectedAdmin, setConfirmDeleteId,
  isSubmittingUser,
}: {
  editingUser: UserDraft | null;
  setEditingUser: (user: UserDraft | null) => void;
  bewerkVuil: boolean;
  handleUpdateUser: () => Promise<void>;
  bewerkFouten: Veldfouten;
  users: User[];
  bewerkF: ReturnType<typeof useVeldfouten>;
  vervalDraft: Gebruikersstatus['vervalDraft'];
  vervaldataGeladen: boolean;
  setVervalDraft: Gebruikersstatus['setVervalDraft'];
  toestellenTelling: (u: User) => React.ReactNode;
  isProtectedAdmin: (user: User) => boolean;
  setConfirmDeleteId: (id: string) => void;
  isSubmittingUser: boolean;
}) {
  return (
    <Modal open={!!editingUser} onClose={() => setEditingUser(null)} vuil={bewerkVuil} maxWidth="lg" className="flex flex-col !p-0">
      {editingUser && (
        <>
          <ModalHeader title="Gebruiker bewerken" description={`Pas de gegevens van ${editingUser.name} aan.`} />
          <Formulier onVerstuur={handleUpdateUser} className="p-6 md:p-7 space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field
                label="Volledige naam"
                htmlFor="bewerk-naam"
                className="sm:col-span-2"
                error={bewerkFouten.name}
                hint={vindNaamBotsingen(editingUser.name, users, editingUser.id).length > 0 ? <span className="font-medium text-amber-700">Er bestaat al een ander account met deze naam, de naam is dan niet aan de planning te koppelen.</span> : undefined}
              >
                <Input id="bewerk-naam" type="text" autoComplete="name" required value={editingUser.name} onChange={(e) => { setEditingUser({ ...editingUser, name: e.target.value }); bewerkF.wisVeld('name'); }} />
              </Field>
              <Field label="Rol" htmlFor="bewerk-rol" error={bewerkFouten.role}><Select id="bewerk-rol" value={editingUser.role} onChange={(e) => { setEditingUser({ ...editingUser, role: e.target.value as any }); bewerkF.wisVeld('role'); }}>{ROLLEN.map((r) => <option key={r} value={r}>{ROL_LABELS[r]}</option>)}</Select></Field>
              <Field label="Personeelsnummer" htmlFor="bewerk-personeelsnr" error={bewerkFouten.employeeId}><Input id="bewerk-personeelsnr" invalid={!!bewerkFouten.employeeId} type="text" autoComplete="off" value={editingUser.employeeId} onChange={(e) => { setEditingUser({ ...editingUser, employeeId: e.target.value }); bewerkF.wisVeld('employeeId'); }} /></Field>
              <Field label="E-mailadres" htmlFor="bewerk-email" className="sm:col-span-2" error={bewerkFouten.email}><Input id="bewerk-email" invalid={!!bewerkFouten.email} type="email" autoComplete="email" inputMode="email" value={editingUser.email || ''} onChange={(e) => { setEditingUser({ ...editingUser, email: e.target.value }); bewerkF.wisVeld('email'); }} placeholder="bv. jan@voorbeeld.be" /></Field>
              <Field label="Nieuw wachtwoord" htmlFor="bewerk-wachtwoord" error={bewerkFouten.password}><Input id="bewerk-wachtwoord" invalid={!!bewerkFouten.password} type="password" autoComplete="new-password" value={editingUser.password || ''} onChange={(e) => { setEditingUser({ ...editingUser, password: e.target.value }); bewerkF.wisVeld('password'); }} placeholder="Optioneel" /></Field>
              <Field label="GSM-nummer" htmlFor="bewerk-gsm" error={bewerkFouten.phone}><Input id="bewerk-gsm" invalid={!!bewerkFouten.phone} type="tel" autoComplete="tel" inputMode="tel" value={editingUser.phone || ''} onChange={(e) => { setEditingUser({ ...editingUser, phone: e.target.value }); bewerkF.wisVeld('phone'); }} placeholder="Optioneel" /></Field>
              {editingUser.role === 'chauffeur' && (
                <Field label="Sectie (maandplanning)" htmlFor="bewerk-sectie" error={bewerkFouten.section}><Select id="bewerk-sectie" value={editingUser.section || ''} onChange={(e) => { setEditingUser({ ...editingUser, section: e.target.value || undefined }); bewerkF.wisVeld('section'); }}><option value="">Geen sectie</option><option value="Reguliere">Reguliere</option><option value="Nacht">Nacht</option><option value="Flexi">Flexi</option><option value="Schoolvervoer">Schoolvervoer</option></Select></Field>
              )}
              <Field label="In dienst sinds" htmlFor="bewerk-startdatum" error={bewerkFouten.startDate} hint="Bepaalt de anciënniteit-volgorde binnen een sectie in de Maandplanning."><DateInput id="bewerk-startdatum" invalid={Boolean(bewerkFouten.startDate)} value={editingUser.startDate || ''} onChange={(v) => { setEditingUser({ ...editingUser, startDate: v || undefined }); bewerkF.wisVeld('startDate'); }} /></Field>
              <Field label="Verlofbudget (dagen)" htmlFor="bewerk-verlofbudget" className="sm:col-span-2" error={bewerkFouten.verlofBudget} hint="Vul in om af te wijken van de standaard 24 dagen (bv. anciënniteits-toeslag, deeltijds).">
                <Input
                  id="bewerk-verlofbudget"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  value={editingUser.verlofBudget ?? ''}
                  onChange={(e) => {
                    const v = e.target.value;
                    setEditingUser({ ...editingUser, verlofBudget: v === '' ? undefined : Math.max(0, parseInt(v, 10) || 0) });
                    bewerkF.wisVeld('verlofBudget');
                  }}
                  placeholder="Leeg = standaard (24 dagen)"
                />
              </Field>
              {/* Afwijkend budget per jaar (09-10): het veld hierboven blijft
                  het standaardbudget; wie in januari een ander recht krijgt,
                  houdt zo het saldo van het vorige jaar. */}
              <fieldset className="space-y-1.5 sm:col-span-2">
                <legend className="text-label mb-1.5">Afwijkend budget per jaar</legend>
                <p className="text-body-sm text-slate-500">Leeg = het verlofbudget hierboven. Alleen de jaren die afwijken invullen.</p>
                <div className="grid gap-3 sm:grid-cols-3">
                  {budgetJaren(editingUser.verlofBudgetten).map((jaar) => (
                    <Field key={jaar} label={jaar} htmlFor={`bewerk-verlofbudget-${jaar}`}>
                      <Input
                        id={`bewerk-verlofbudget-${jaar}`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        value={editingUser.verlofBudgetten?.[jaar] ?? ''}
                        onChange={(e) => {
                          const v = e.target.value;
                          const volgende = { ...(editingUser.verlofBudgetten ?? {}) };
                          if (v === '') delete volgende[jaar];
                          else volgende[jaar] = Math.max(0, parseInt(v, 10) || 0);
                          setEditingUser({ ...editingUser, verlofBudgetten: Object.keys(volgende).length > 0 ? volgende : undefined });
                          bewerkF.wisVeld('verlofBudgetten');
                        }}
                        placeholder="Standaard"
                      />
                    </Field>
                  ))}
                </div>
              </fieldset>
              {editingUser.role === 'chauffeur' && (
                <fieldset className="space-y-1.5 sm:col-span-2">
                  <legend className="text-label mb-1.5">Documenten geldig tot</legend>
                  <div className="grid gap-3 sm:grid-cols-3">
                    {Object.entries(EXPIRY_SOORT_LABELS).map(([soort, label]) => (
                      <Field key={soort} label={label} htmlFor={`bewerk-verval-${soort}`}>
                        <DateInput
                          id={`bewerk-verval-${soort}`}
                          value={vervalDraft[soort] ?? ''}
                          disabled={!vervaldataGeladen}
                          onChange={(v) => setVervalDraft((d) => ({ ...d, [soort]: v }))}
                        />
                      </Field>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500">{vervaldataGeladen ? 'Het portaal verwittigt de chauffeur en de planning automatisch op 90, 30 en 7 dagen voor de vervaldatum. Leeg = niet bewaken.' : 'De vervaldata zijn nog niet geladen; de velden komen vrij zodra ze er zijn.'}</p>
                </fieldset>
              )}
            </div>
            {/* data-fout: focusEersteFout vindt de schakelaar bij de
                laatste-admin-fout (tranche 3A). */}
            <div className="space-y-1.5" data-fout={bewerkFouten.isActive ? '' : undefined}>
              <Card tone="muted" padding="sm" className="flex items-center justify-between">
                <div><p className="text-sm font-semibold text-slate-700">Account actief</p><p className="text-xs text-slate-500">Inactieve gebruikers kunnen niet inloggen.</p></div>
                <Switch checked={editingUser.isActive !== false} onChange={(aan) => { setEditingUser({ ...editingUser, isActive: aan }); bewerkF.wisVeld('isActive'); }} label="Account actief" />
              </Card>
              {bewerkFouten.isActive ? <p role="alert" className="text-xs font-medium text-red-700">{bewerkFouten.isActive}</p> : null}
            </div>
            <Card tone="muted" padding="sm" className="flex items-center justify-between">
              <div><p className="text-sm font-semibold text-slate-700">Tonen in contactlijst</p><p className="text-xs text-slate-500">Uit = deze persoon staat niet in de contactlijst voor collega's.</p></div>
              <Switch checked={editingUser.showInContacts !== false} onChange={(aan) => setEditingUser({ ...editingUser, showInContacts: aan })} label="Tonen in contactlijst" />
            </Card>
            {/* Chauffeur die ook in de garage werkt (28-09): krijgt Techniek
                erbij en blijft voor al de rest chauffeur. Bij een andere rol
                valt de schakelaar weg (ook op de server). */}
            {editingUser.role === 'chauffeur' && (
              <Card tone="muted" padding="sm" className="flex items-center justify-between">
                <div><p className="text-sm font-semibold text-slate-700">Ook technieker</p><p className="text-xs text-slate-500">Krijgt er het techniekgedeelte bij: gele boek, werkprestaties, werken per bus en voertuigen, en de meldingen van de garage. Rooster en planning blijven die van een chauffeur.</p></div>
                <Switch checked={editingUser.ookTechnieker === true} onChange={(aan) => setEditingUser({ ...editingUser, ookTechnieker: aan })} label="Ook technieker" />
              </Card>
            )}
            {editingUser.role === 'admin' && (
              <Card tone="muted" padding="sm" className="flex items-center justify-between">
                <div><p className="text-sm font-semibold text-slate-700">Systeemmails</p><p className="text-xs text-slate-500">Foutendigest en back-up-mails van het portaal. Uit = deze admin ontvangt ze niet.</p></div>
                <Switch checked={editingUser.wantsSystemMail !== false} onChange={(aan) => setEditingUser({ ...editingUser, wantsSystemMail: aan })} label="Systeemmails" />
              </Card>
            )}
            <div className="grid grid-cols-2 gap-4"><Card tone="muted" padding="sm"><MicroLabel>Laatst actief</MicroLabel><p className="text-sm font-semibold text-slate-700 tabular-nums mt-1">{editingUser.lastLogin ? formatTijdstip(editingUser.lastLogin) : 'Nooit'}</p></Card><Card tone="muted" padding="sm"><MicroLabel>Toestellen</MicroLabel><p className="text-sm font-semibold text-slate-700 tabular-nums mt-1">{toestellenTelling(editingUser)}</p></Card></div>
            {/* Verwijderknop stond in de kop; de gedeelde ModalHeader heeft
                daar geen slot voor, dus links in de knoppenrij (zelfde
                gedrag, zelfde bescherming; controle-ronde 27-08). */}
            <div className="flex gap-3 pt-2"><IconButton label={isProtectedAdmin(editingUser) ? 'Laatste actieve admin kan niet verwijderd worden' : 'Gebruiker verwijderen'} variant="danger" onClick={() => !isProtectedAdmin(editingUser) && setConfirmDeleteId(editingUser.id)} disabled={isProtectedAdmin(editingUser)}><Trash2 size={16} /></IconButton><SluitKnop onClose={() => setEditingUser(null)} variant="ghost" className="flex-1" disabled={isSubmittingUser}>Annuleren</SluitKnop><Button type="submit" variant="primary" className="flex-1" bezig={isSubmittingUser}>Opslaan</Button></div>
          </Formulier>
        </>
      )}
    </Modal>
  );
}
