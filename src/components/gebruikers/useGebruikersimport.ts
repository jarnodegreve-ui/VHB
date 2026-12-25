import React, { useRef, useState } from 'react';
import type { User } from '../../types';
import { notify } from '../../lib/ui';
import { sortedNameToken } from '../../lib/planning';
import type { AppData } from '../../app/useAppData';
import { type UserDraft } from './gebruikersTypes';

export function useGebruikersimport(users: User[], onSave: AppData['saveUsers']) {
  const [isImporting, setIsImporting] = useState(false);
  // Verborgen file-input voor de Excel-import; het "…"-menu in de kop klikt hem aan.
  const importRef = useRef<HTMLInputElement>(null);
  const [pendingImportUsers, setPendingImportUsers] = useState<UserDraft[] | null>(null);
  const [pendingImportMessage, setPendingImportMessage] = useState('');

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const XLSX = await import('xlsx');
        const data = new Uint8Array(event.target?.result as ArrayBuffer);
        const workbook = XLSX.read(data, { type: 'array' });
        const worksheet = workbook.Sheets[workbook.SheetNames[0]];
        // raw:false: anders worden gsm-nummers numeriek gelezen en valt de leidende 0 weg
        const jsonData = XLSX.utils.sheet_to_json(worksheet, { defval: '', raw: false });
        if (!Array.isArray(jsonData) || jsonData.length === 0) return notify('Het Excel-bestand lijkt leeg te zijn of heeft geen herkenbare gegevens.', 'error');

        const keys = Object.keys(jsonData[0] as any);
        const importedUsers: UserDraft[] = jsonData
          .map((row: any, index) => {
            const rowKeys = Object.keys(row);
            // Elke kolom mag maar één veld voeden (used-set), en specifieke
            // velden claimen hun kolom vóór de generieke. Anders kaapte een
            // greedy patroon ('nummer'/'id') de kolom 'Telefoonnummer' voor
            // employeeId, of stopte de naam-match al op een 'Voornaam'-kolom.
            const used = new Set<string>();
            const findValue = (patterns: string[]) => {
              const foundKey = rowKeys.find((k) => !used.has(k) && patterns.some((p) => k.toString().trim().toLowerCase().includes(p)));
              if (foundKey) used.add(foundKey);
              return foundKey ? row[foundKey] : undefined;
            };

            // 1) Specifieke velden eerst (claimen hun kolom).
            const email = (() => { const v = findValue(['email', 'mail', 'e-mail'])?.toString().trim(); return v && v.includes('@') ? v : undefined; })();
            const phone = findValue(['gsm', 'telefoon', 'phone', 'mobiel', 'tel'])?.toString().trim() || undefined;
            const password = findValue(['wachtwoord', 'password', 'pass', 'wacht', 'pw'])?.toString() || '';
            const rawRole = (findValue(['rol', 'role', 'functie']) || 'chauffeur').toString().toLowerCase();
            let role: 'admin' | 'planner' | 'chauffeur' = 'chauffeur';
            if (rawRole.includes('admin') || rawRole.includes('beheer')) role = 'admin';
            else if (rawRole.includes('plan') || rawRole.includes('dispo')) role = 'planner';

            // Sectie (Maandplanning): kolom 'Sectie'/'Afdeling'/'Ploeg' —
            // genormaliseerd naar de vier vaste secties; een onbekende waarde
            // wordt genegeerd zodat een typfout nooit een rare sectie aanmaakt.
            const rawSection = findValue(['sectie', 'section', 'afdeling', 'ploeg'])?.toString().trim().toLowerCase();
            let section: string | undefined;
            if (rawSection) {
              if (rawSection.includes('regul')) section = 'Reguliere';
              else if (rawSection.includes('nacht')) section = 'Nacht';
              else if (rawSection.includes('flex')) section = 'Flexi';
              else if (rawSection.includes('school')) section = 'Schoolvervoer';
            }

            // 2) Naam: aparte voornaam/achternaam-kolommen worden samengevoegd;
            //    een gecombineerde 'Naam'-kolom heeft voorrang.
            const voornaam = findValue(['voornaam', 'firstname', 'first name'])?.toString().trim();
            const achternaam = findValue(['achternaam', 'familienaam', 'lastname', 'last name', 'surname'])?.toString().trim();
            const volleNaam = findValue(['naam', 'name', 'medewerker', 'chauffeur', 'gebruiker', 'user'])?.toString().trim();
            const name = volleNaam || [voornaam, achternaam].filter(Boolean).join(' ');

            const generatedId = (Date.now() + index).toString();
            // 3) employeeId als laatste — pakt enkel een nog niet-geclaimde
            //    kolom (geen losse 'id'/'code' meer die van alles kaapt).
            const employeeId = findValue(['personeelsnummer', 'personeelsnr', 'personeel', 'stamnummer', 'badge', 'matricule', 'employee', 'nummer', 'nr'])?.toString().trim() || `VHB-${generatedId.slice(-4)}`;
            return {
              id: generatedId,
              name,
              role,
              employeeId,
              password,
              phone,
              email,
              section,
              isActive: true,
            };
          })
          .filter((u) => u.name && u.name.length > 1);

        if (importedUsers.length === 0) {
          return notify(`Geen geldige gebruikers gevonden. Gebruik de kolommen Naam, E-mail en Rol (optioneel Wachtwoord). Gevonden kolommen: ${keys.join(', ')}`, 'error');
        }

        const newUsersList: UserDraft[] = [...users];
        let updatedCount = 0;
        let addedCount = 0;
        importedUsers.forEach((impUser) => {
          const existingIdx = newUsersList.findIndex((u) => u.name.toLowerCase() === impUser.name.toLowerCase());
          if (existingIdx !== -1) {
            // BEWUST géén password op bestaande gebruikers: een her-import van
            // het personeels-Excel (met de oude tijdelijke wachtwoorden in een
            // kolom) zou anders ieders wachtwoord resetten en wie z'n eigen
            // wachtwoord instelde buitensluiten. Wachtwoord wijzigen loopt via
            // de reset-knop, niet via de import.
            newUsersList[existingIdx] = { ...newUsersList[existingIdx], phone: impUser.phone || newUsersList[existingIdx].phone, email: impUser.email || newUsersList[existingIdx].email, role: impUser.role || newUsersList[existingIdx].role, employeeId: impUser.employeeId || newUsersList[existingIdx].employeeId, section: impUser.section || newUsersList[existingIdx].section };
            updatedCount++;
          } else {
            newUsersList.push(impUser);
            addedCount++;
          }
        });

        if (addedCount === 0 && updatedCount === 0) {
          notify('Geen nieuwe gegevens of wijzigingen gevonden in het bestand.', 'info');
        } else {
          // De merge hierboven matcht op exacte naam; een omgekeerde volgorde
          // in het Excel ("Van Houtte Ivan") glipt daar langs en wordt een
          // tweede account. Dubbele naam-sleutels in het eindresultaat zijn
          // onkoppelbaar in de planning — benoem ze in de bevestigvraag.
          const perToken = new Map<string, string[]>();
          for (const u of newUsersList) {
            const token = sortedNameToken(u.name);
            if (!token) continue;
            perToken.set(token, [...(perToken.get(token) ?? []), u.name]);
          }
          const dubbeleNamen = [...perToken.values()].filter((namen) => namen.length > 1).map((namen) => namen[0]);
          // De uitleg over bestaande accounts stond vroeger in een (i) naast
          // de importknop; nu de import in het "…"-menu zit, hoort ze hier.
          const basis = updatedCount > 0 ? `Er zijn ${addedCount} nieuwe gebruikers gevonden en ${updatedCount} bestaande gebruikers die op naam worden bijgewerkt (hun wachtwoord blijft ongemoeid). Wil je doorgaan?` : `Er zijn ${addedCount} nieuwe gebruikers gevonden. Wil je deze toevoegen?`;
          setPendingImportUsers(newUsersList);
          setPendingImportMessage(dubbeleNamen.length > 0 ? `${basis} Let op: na deze import bestaan er meerdere accounts met dezelfde naam (${dubbeleNamen.join(', ')}), die namen zijn dan niet aan de planning te koppelen.` : basis);
        }
      } catch (error) {
        console.error('Error parsing Excel:', error);
        notify('Fout bij het verwerken van het Excel-bestand. Controleer of het een geldig Excel-bestand is.', 'error');
      } finally {
        setIsImporting(false);
        if (e.target) e.target.value = '';
      }
    };
    reader.onerror = () => {
      notify('Het bestand kon niet gelezen worden. Kies het opnieuw, of sla het eerst op je toestel op.', 'error');
      setIsImporting(false);
    };
    reader.readAsArrayBuffer(file);
  };

  const handleConfirmImport = async () => {
    if (!pendingImportUsers) return;
    const success = await onSave(pendingImportUsers);
    if (success) notify('Import succesvol verwerkt.', 'success');
    // De dialoog ruimt pendingImportUsers zelf op via onClose (fase 2).
  };

  return {
    isImporting, importRef, handleFileUpload, pendingImportUsers, setPendingImportUsers,
    setPendingImportMessage, handleConfirmImport, pendingImportMessage,
  };
}
