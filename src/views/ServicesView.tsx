import { useEffect, useRef, useState } from 'react';
import { Download, History, Pencil, Plus, Trash2, Upload } from 'lucide-react';
import type { Service, View } from '../types';
import { AanwezigOpScherm } from '../components/AanwezigOpScherm';
import { dienstoverzichtCsv } from '../lib/dienstoverzichtExport';
import { notify, downloadBlob } from '../lib/ui';
import { ConfirmationModal, Foutkaart, PageHeader, PageShell } from '../components/ui';
import { Button } from '../components/primitives';
import { ActieMenu } from '../components/ActieMenu';
import { EntityHistoryModal } from '../components/EntityHistoryModal';
import { RecordOnbekend } from '../components/RecordOnbekend';
import { routeVan } from '../app/routes';
import { useRecordLink } from '../app/useRecordLink';
import { useCollectieStaat } from '../app/collectieStaat';
import { vandaagBrussel } from '../lib/brussel';
import { DienstBeheerZijvak } from '../components/dienstoverzicht/DienstBeheerZijvak';
import { DienstDetailPaneel } from '../components/dienstoverzicht/DienstDetailPaneel';
import { DienstImportBevestiging } from '../components/dienstoverzicht/DienstImportBevestiging';
import { DienstTabel, useDienstLijst } from '../components/dienstoverzicht/DienstTabel';
import { useDienstFormulier } from '../components/dienstoverzicht/useDienstFormulier';
import { useDienstImport } from '../components/dienstoverzicht/useDienstImport';
import { useDienstregelingen } from '../components/dienstoverzicht/useDienstregelingen';
import { useVersieBeheer } from '../components/dienstoverzicht/useVersieBeheer';
import { VersieBalk } from '../components/dienstoverzicht/VersieBalk';
import { VersieVensters } from '../components/dienstoverzicht/VersieVensters';

/** Dienstopbouw staat niet in het menu (`ouder` in routes.tsx): de knop in de kop opent het. */
const { icoon: OpbouwIcoon, label: OPBOUW } = routeVan('dienstopbouw');

type Opslaan = (s: Service[], opts?: { bulkReplace?: boolean; actie?: string; voorVersie?: string; versie?: { id: string; revisie: string | null } }) => Promise<boolean> | boolean | void;

/**
 * Het Dienstoverzicht (3D, 23-09): één scherm voor planner en admin, op
 * /beheer/dienstoverzicht. De lijst (zoeken, sorteren, tabel of kaarten)
 * komt uit de gedeelde kern; een dienst openen zet haar id in de URL
 * (/beheer/dienstoverzicht/<id>, deelbaar, overleeft een refresh) en toont
 * het detailpaneel, op elke breedte een SlideOver zodat de tabel met acht
 * kolommen intact blijft en zoekterm, sortering en scroll blijven staan.
 *
 * Rechten volgen de server, de UI verbergt alleen: bewerken, nieuw en
 * geschiedenis voor planner en admin; Excel importeren en verwijderen alleen
 * admin (`canAdminOverride`; de server weigert een planner allebei, #602).
 * Verwijderen is een expliciete bevestiging die wacht op de server: geen
 * optimistische verwijdering en geen ongedaan maken.
 *
 * Het scherm houdt de versie, de lijst, het verwijderen en de geschiedenis; de rest staat
 * in src/components/dienstoverzicht/: het formulier (useDienstFormulier en
 * DienstDetailPaneel), de Excel-import (useDienstImport en DienstImportBevestiging) en het
 * beheer van de versies (useVersieBeheer en VersieVensters).
 */
export function ServicesView({ services: huidigeServices, onSave, canAdminOverride, onNavigate }: { services: Service[]; onSave: Opslaan; canAdminOverride: boolean; onNavigate: (view: View) => void }) {
  // Dienstregelingversies (fase 1, 08-10): de versie van vandaag is de
  // collectie van de app; een andere versie laadt de hook apart, mét haar
  // revisie. Alles hieronder werkt op `services` en `opslaan` van de
  // gekozen versie, zodat bewerken, importeren en verwijderen per versie gaan.
  const versies = useDienstregelingen();
  const gekozenVersie = versies.gekozen;
  const andereVersie = !versies.isHuidig && gekozenVersie ? gekozenVersie : null;
  const services: Service[] = andereVersie ? (versies.versieDiensten?.services ?? []) : huidigeServices;
  const alleenLezen = gekozenVersie?.status === 'verlopen';
  const opslaan = async (lijstNieuw: Service[], opts?: Parameters<Opslaan>[1]): Promise<boolean | void> => {
    if (alleenLezen) { notify('Deze versie is verlopen en alleen te lezen.', 'error'); return false; }
    // De versie die in beeld staat, ook als er sinds het openen een nieuwe begon: dan weigert de server.
    if (!andereVersie) return onSave(lijstNieuw, { ...opts, voorVersie: gekozenVersie?.id });
    const ok = await onSave(lijstNieuw, { ...opts, versie: { id: andereVersie.id, revisie: versies.versieDiensten?.revisie ?? null } });
    // Hoe het ook afliep: de versie vers ophalen (na een conflict staat er iets anders).
    await Promise.all([versies.herlaadDiensten(), versies.laadVersies()]);
    return ok;
  };
  // Kiezen en verwijderen sluiten ook het detailpaneel hieronder; dat gebeurt pas bij de klik.
  const versieBeheer = useVersieBeheer(versies, () => sluitPaneel());
  const { setVersieFormulier, setVergelijkOpen, setVersieWeg, kiesVersie } = versieBeheer;

  const lijst = useDienstLijst(services);
  const link = useRecordLink('dienstoverzicht', services);
  // Laadstaat van de collectie (release-safety, 24-09): een mislukte eerste
  // laad is een Foutkaart met retry, nooit "Nog geen diensten" met een knop
  // Nieuwe dienst; dat lokte dubbele diensten uit.
  const laad = useCollectieStaat('services');
  // Gaat er een andere dienstregeling in terwijl het scherm openstaat (een nieuwe versie met de datum van vandaag), dan hoort daar ook
  // een andere lijst bij. Zonder die weigert de server de eerste bewaring.
  const { opnieuw } = laad, huidigId = versies.huidig?.id, lijstVan = useRef(huidigId);
  useEffect(() => {
    if (!huidigId) return;
    if (lijstVan.current && lijstVan.current !== huidigId) void opnieuw();
    lijstVan.current = huidigId;
  }, [huidigId, opnieuw]);
  const formulier = useDienstFormulier({ services, link, opslaan });
  const { bewerkte, openDienst, openNieuw, sluitPaneel } = formulier;

  const [historyService, setHistoryService] = useState<Service | null>(null);
  const [teVerwijderen, setTeVerwijderen] = useState<Service | null>(null);
  const importeren = useDienstImport({ services, canAdminOverride, opslaan });
  const { isImporting, importRef, handleFileUpload } = importeren;

  const handleDelete = (s: Service) => {
    if (!canAdminOverride) {
      notify('Diensten verwijderen is alleen beschikbaar voor admins.', 'error');
      return;
    }
    setTeVerwijderen(s);
  };

  // Rij-acties in één "…"-menu: drie losse iconknoppen maakten de kolom te
  // breed om naast het zijvak te passen op 1440 px.
  const rijActies = (s: Service) => (
    <ActieMenu
      size="sm"
      label={`Acties voor dienst ${s.serviceNumber}`}
      items={[
        { label: alleenLezen ? 'Bekijken' : 'Bewerken', icon: <Pencil size={16} />, onClick: () => openDienst(s) },
        { label: 'Wijzigingsgeschiedenis', icon: <History size={16} />, onClick: () => setHistoryService(s) },
        ...(canAdminOverride && !alleenLezen ? [{ label: 'Verwijderen', icon: <Trash2 size={16} />, gevaarlijk: true, scheiding: true, onClick: () => handleDelete(s) }] : []),
      ]}
    />
  );

  const downloadCSV = () => {
    const blob = new Blob([dienstoverzichtCsv(services)], { type: 'text/csv;charset=utf-8;' });
    // downloadBlob i.p.v. een handmatige <a download>: dezelfde iOS-share-
    // route en revokeObjectURL als de andere exports.
    void downloadBlob(andereVersie ? `dienstoverzicht_vanaf_${andereVersie.geldigVanaf}.csv` : `dienstoverzicht_${vandaagBrussel()}.csv`, blob);
  };

  // Server-confirmed: de ConfirmationModal toont `bezig` en sluit pas ná het
  // antwoord. De rij blijft tot de server bevestigt (saveServices zet de lijst
  // pas na een 2xx); mislukt het, dan blijft ze staan en zegt de foutmelding
  // welke dienst niet verwijderd is en waarom.
  const handleConfirmDelete = async () => {
    const doel = teVerwijderen;
    if (!doel) return;
    const ok = await opslaan(services.filter((s) => s.id !== doel.id), { actie: `Verwijderen van dienst ${doel.serviceNumber}` });
    if (ok !== false && bewerkte?.id === doel.id) sluitPaneel();
  };

  return (
    <PageShell>
      <PageHeader
        view="dienstoverzicht"
        title="Dienstoverzicht"
        actions={(
          <>
            <AanwezigOpScherm />
            {/* Eén gouden knop; import en export in het "…"-menu ernaast. */}
            <input ref={importRef} type="file" accept=".xlsx, .xls" className="hidden" onChange={handleFileUpload} disabled={isImporting} />
            <ActieMenu
              label="Meer acties"
              align="left"
              items={[
                ...(canAdminOverride && !alleenLezen ? [{ label: isImporting ? 'Bezig met importeren…' : 'Excel importeren', icon: <Upload size={16} />, disabled: isImporting || laad.foutZonderData, onClick: () => importRef.current?.click() }] : []),
                { label: 'CSV downloaden', icon: <Download size={16} />, disabled: services.length === 0, onClick: downloadCSV },
              ]}
            />
            {/* Ook bij een laadfout en een verlopen versie: het is een ander scherm. */}
            <Button variant="secondary" icon={<OpbouwIcoon size={16} />} onClick={() => onNavigate('dienstopbouw')}>{OPBOUW}</Button>
            {!laad.foutZonderData && !alleenLezen && <Button variant="primary" icon={<Plus size={16} />} onClick={openNieuw}>Nieuwe dienst</Button>}
          </>
        )}
      />

      {versies.versies && versies.versies.length > 0 && gekozenVersie && (
        <VersieBalk
          versies={versies.versies}
          gekozen={gekozenVersie}
          onKies={kiesVersie}
          onNieuw={() => setVersieFormulier({ open: true, bewerk: null })}
          onBewerk={() => setVersieFormulier({ open: true, bewerk: gekozenVersie })}
          onVergelijk={() => setVergelijkOpen(true)}
          onVerwijder={() => setVersieWeg(gekozenVersie)}
          magVerwijderen={canAdminOverride}
          magVergelijken={!!versies.vorige}
        />
      )}
      {laad.foutZonderData ? (
        <Foutkaart boodschap={laad.fout ?? 'Het dienstoverzicht kon niet laden.'} onOpnieuw={laad.opnieuw} bezig={laad.bezig} />
      ) : andereVersie && versies.fout ? (
        <Foutkaart boodschap={versies.fout} onOpnieuw={() => void versies.herlaadDiensten()} bezig={versies.laden} />
      ) : (<>
      {laad.fout && <Foutkaart compact boodschap={laad.fout} onOpnieuw={laad.opnieuw} bezig={laad.bezig} />}
      <DienstTabel
        services={services}
        lijst={lijst}
        rijActies={rijActies}
        onKies={openDienst}
        gekozenId={bewerkte?.id ?? null}
        boven={link.staat === 'onbekend' ? <RecordOnbekend soort="dienst" onSluit={link.sluit} /> : undefined}
        leegTekst={andereVersie && versies.laden ? 'De versie wordt geladen…' : 'Voeg handmatig een dienst toe of importeer een Excel-bestand.'}
        leegActie={alleenLezen || (andereVersie && versies.laden) ? undefined : <Button variant="secondary" icon={<Plus size={16} />} onClick={openNieuw}>Nieuwe dienst</Button>}
        zijvak={<DienstBeheerZijvak services={services} canAdminOverride={canAdminOverride} />}
      />
      </>)}

      {/* Het detailpaneel: op elke breedte een SlideOver (terugknop en Escape
          sluiten, useHistoryDismiss). Sluiten haalt het id uit de URL; de
          lijst eronder is nooit weg geweest. */}
      <DienstDetailPaneel
        {...formulier} gekozenVersie={gekozenVersie} andereVersie={andereVersie} alleenLezen={alleenLezen}
        canAdminOverride={canAdminOverride} setHistoryService={setHistoryService} handleDelete={handleDelete}
      />

      <DienstImportBevestiging {...importeren} andereVersie={andereVersie} />

      <ConfirmationModal
        open={!!teVerwijderen}
        onClose={() => setTeVerwijderen(null)}
        onConfirm={handleConfirmDelete}
        title={teVerwijderen ? `Dienst ${teVerwijderen.serviceNumber} verwijderen` : 'Dienst verwijderen'}
        message="De dienst verdwijnt uit het dienstoverzicht en de planning wordt bijgewerkt. Dit kan niet ongedaan worden gemaakt."
      />

      <VersieVensters {...versieBeheer} versies={versies} services={services} />

      <EntityHistoryModal
        open={!!historyService}
        onClose={() => setHistoryService(null)}
        entityType="service"
        entityId={historyService?.id ?? ''}
        title={historyService ? `Dienst ${historyService.serviceNumber}` : undefined}
      />
    </PageShell>
  );
}
