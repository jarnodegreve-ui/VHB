import { useMemo, useState } from 'react';
import { useOptioneleAppData } from '../../app/AppDataContext';
import { AlertTriangle, CalendarDays, Plus, Thermometer } from 'lucide-react';
import type { LeaveRequest, Shift, User } from '../../types';
import { isoDate } from '../../lib/availability';
import { useBordCellen } from '../../lib/bordCellen';
import { serviceNumberOf } from '../../lib/format';
import { ConfirmationModal, EmptyState, PageHeader, PageShell, VersheidRegel } from '../../components/ui';
import { useOnline } from '../../lib/useOnline';
import { Button } from '../../components/primitives';
import { OpsStat } from '../../components/ops';
import { ZiekteInzicht } from '../../components/ZiekteInzicht';
import { ZiekteMeldingen } from '../../components/ZiekteMeldingen';
import { DienstenOpNaam } from '../../components/ziekte/DienstenOpNaam';
import { OntbrekendeRegistraties } from '../../components/ziekte/OntbrekendeRegistraties';
import { ZiekMeldenVenster } from '../../components/ziekte/ZiekMeldenVenster';
import { ZiekteDetailVenster } from '../../components/ziekte/ZiekteDetailVenster';
import { useHerverdelen } from '../../components/ziekte/useHerverdelen';
import { useOntbrekendeRegistraties } from '../../components/ziekte/useOntbrekendeRegistraties';
import { useZiekMelden } from '../../components/ziekte/useZiekMelden';
import { useZiekteDetail } from '../../components/ziekte/useZiekteDetail';
import { openZiekteDiensten } from '../../lib/ziekteInzicht';
import type { VerlofOpdracht } from '../../lib/verlofOpdracht';
import { RecordOnbekend } from '../../components/RecordOnbekend';
import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';

/**
 * Ziekte — eigen blad, bewust gescheiden van het verlofbeheer (keuze Jarno
 * 15-08: "dit moet gescheiden blijven van elkaar"). Verlof is gepland en
 * doorloopt een aanvraag/goedkeuring; ziekte is onvoorzien en al geregistreerd
 * op het moment dat je het hier ziet. Eén scherm voor: wie is er nú ziek, wat
 * staat er nog op hun naam, melding registreren, einddatum bijstellen
 * (hersteld / langer ziek) en een foutieve melding intrekken.
 *
 * De data blijft in de bestaande leave-tabel (type 'ziekte') — alleen de
 * plek in de app is gescheiden, niet de opslag.
 *
 * Dit bestand is de opbouw. De toestand en de schrijfacties staan in vier hooks
 * (`src/components/ziekte/`), die het scherm in deze volgorde aanroept zodat hun
 * effecten in dezelfde volgorde lopen: herverdelen, ziek melden, ontbrekende
 * registraties, detail. De vensters staan in dezelfde map.
 */
export function ZiekteView({
  user,
  users,
  leaveRequests,
  shifts,
  onSickReport,
  onSave,
  onShiftSwapped,
}: {
  user: User;
  users: User[];
  leaveRequests: LeaveRequest[];
  shifts: Shift[];
  onSickReport: (payload: { userId: string; startDate?: string; endDate?: string; comment?: string }) => Promise<boolean>;
  onSave: (opdracht: VerlofOpdracht) => Promise<boolean> | boolean;
  /** Ververst planning + ruilen na een dienstwissel vanuit dit blad. */
  onShiftSwapped?: () => Promise<void> | void;
}) {
  // Matrixrijen voor de vervangerlijst: wie in de Excel op ZIEK/OPL/... staat
  // telt niet als vrij (props blijven zoals ze waren, dit is extra context).
  const planningMatrixRows = useOptioneleAppData()?.planningMatrixRows ?? [];
  // De matrix laadt ná de poort (useAppData); zonder context (tests) = klaar.
  const planningMatrixGeladen = useOptioneleAppData()?.planningMatrixGeladen ?? true;
  // Versheid: één recept (VersheidRegel in de kop), hier op de laatste
  // synchronisatie van de app-data waaruit dit scherm rekent.
  const lastSyncedAt = useOptioneleAppData()?.lastSyncedAt ?? null;
  const online = useOnline();
  const today = isoDate(new Date());
  const naamVan = (id: string) => users.find((u) => String(u.id) === String(id))?.name ?? 'Onbekend';
  const isAdmin = user.role === 'admin';

  const ziektes = useMemo(
    () => leaveRequests.filter((r) => r.type === 'ziekte'),
    [leaveRequests],
  );
  const nuZiek = ziektes
    .filter((r) => r.status === 'approved' && r.startDate <= today && r.endDate >= today)
    .sort((a, b) => a.endDate.localeCompare(b.endDate));
  const historiek = ziektes
    .filter((r) => r.status === 'approved' && r.endDate < today)
    .sort((a, b) => b.startDate.localeCompare(a.startDate));

  const actueleMeldingen = ziektes.filter((r) => r.status === 'approved' && r.endDate >= today);
  const openDienstenLijst = (r: LeaveRequest) => openZiekteDiensten(r, shifts, today);
  const openDienstenVan = (r: LeaveRequest) => openDienstenLijst(r).length;
  // Een gesplitste dienst of overlappende ziekteperiode telt maar één keer.
  const dienstenOpNaam = new Set(actueleMeldingen.flatMap((r) => openDienstenLijst(r)
    .map((d) => `${d.driverId}|${d.date}|${serviceNumberOf(d).trim().toLowerCase()}`))).size;
  const personenNuZiek = new Set(nuZiek.map((r) => String(r.userId))).size;
  const looptVandaagAf = nuZiek.filter((r) => r.endDate === today).length;

  const herverdelen = useHerverdelen({ openDienstenLijst, naamVan, onShiftSwapped });
  const { vervangerPerDienst, verdeelConfirm, setVerdeelConfirm, verdeelAlles } = herverdelen;
  const melden = useZiekMelden({ leaveRequests, today, onSickReport });
  const ontbrekend = useOntbrekendeRegistraties(onSickReport);
  const ziekte = useZiekteDetail(melden, herverdelen, { ziektes, leaveRequests, naamVan, onSave });
  const { link, detail, openDetail, sluitDetail } = ziekte;

  // Het bord van de dagen met een open dienst in het geopende detail: wie via
  // een wissel een schoolrit kreeg is die dag niet vrij, ook al toont de
  // matrix 'vrij'. Alleen de admin zet over, dus alleen dan geladen.
  const bordVan = useBordCellen(isAdmin && detail ? openDienstenLijst(detail).map((d) => d.date) : []);
  // Geen kandidaten tot de matrix én het bord van die dag er zijn (of het
  // bord mislukte): anders stond iemand met een schoolrit even als vrij.
  const lijstKlaar = (datum: string) => planningMatrixGeladen && bordVan(datum) !== undefined;

  const [toonExcel, setToonExcel] = useState(false);

  return (
    <PageShell>
      <PageHeader
        view="ziekte"
        title="Ziekte"
        description="Actuele meldingen, opvolging en inzicht in geregistreerde ziektedagen."
        actions={(
          <>
            <AanwezigOpScherm />
            <VersheidRegel laatstGeladen={lastSyncedAt} verversen={false} online={online} />
            <Button variant="primary" size="md" icon={<Plus size={16} />} onClick={melden.openMelden}>
              Ziek melden
            </Button>
          </>
        )}
      />
      {/* Een adres naar een melding die er niet (meer) is: de nette melding
          boven de lijst. Niet terwijl het detail nog met de laatst geziene
          versie open staat (net verwijderd). */}
      {link.staat === 'onbekend' && !detail && <RecordOnbekend soort="ziekmelding" onSluit={sluitDetail} />}

      <section aria-label="Ziekte vandaag" className="space-y-3">
        {/* kpi-raster (B4, ronde 5): op de telefoon één kaart met rijen zoals
            Vervaldata en Overzicht; drie losse tegels lieten een gat in het
            2-koloms raster. Vanaf sm drie tegels naast elkaar. */}
        <div className="kpi-raster grid grid-cols-2 gap-3 sm:grid-cols-3">
          <OpsStat icon={<Thermometer size={16} />} tone="slate" label="Nu ziek" value={personenNuZiek} sub="unieke chauffeurs vandaag" />
          <OpsStat icon={<CalendarDays size={16} />} tone={dienstenOpNaam > 0 ? 'oker' : 'slate'} label="Diensten op naam" value={dienstenOpNaam} sub="binnen geregistreerde ziekteperiodes" />
          <OpsStat icon={<AlertTriangle size={16} />} tone={looptVandaagAf > 0 ? 'oker' : 'slate'} label="Loopt vandaag af" value={looptVandaagAf} sub="meldingen waarvan de einddatum vandaag is" />
        </div>
      </section>

      {ontbrekend.excelZiekte.length > 0 && (
        <OntbrekendeRegistraties {...ontbrekend} toonExcel={toonExcel} setToonExcel={setToonExcel} />
      )}

      {ziektes.length === 0 ? (
        <EmptyState title="Nog geen ziekmeldingen" message="Registreer een ziekmelding met de knop rechtsboven. De periode verschijnt dan in de planning en in dit overzicht." />
      ) : (
        <>
          <ZiekteMeldingen meldingen={actueleMeldingen} users={users} vandaag={today} dienstenVan={openDienstenVan} onOpen={openDetail} />
          <ZiekteInzicht leaveRequests={leaveRequests} users={users} vandaag={today} />
          <ZiekteMeldingen meldingen={historiek} users={users} vandaag={today} dienstenVan={openDienstenVan} onOpen={openDetail} historiek />
        </>
      )}

      {/* Ziek melden — zelfde velden en flow als het dashboard. */}
      <ZiekMeldenVenster {...melden} users={users} />

      {/* Detail: hersteld melden, einddatum bijstellen of intrekken. */}
      <ZiekteDetailVenster {...ziekte} naamVan={naamVan} today={today}>
        {/* Diensten die in deze periode nog op naam staan: meteen
            herverdelen (admin), zonder omweg via de Maandplanning. */}
        {detail && openDienstenLijst(detail).length > 0 && (
          <DienstenOpNaam {...herverdelen} detail={detail} users={users} shifts={shifts} planningMatrixRows={planningMatrixRows} isAdmin={isAdmin}
            naamVan={naamVan} openDienstenLijst={openDienstenLijst} bordVan={bordVan} lijstKlaar={lijstKlaar} netOpen={ziekte.netOpen} />
        )}
      </ZiekteDetailVenster>
      <ConfirmationModal
        open={verdeelConfirm}
        onClose={() => setVerdeelConfirm(false)}
        onConfirm={() => {
          setVerdeelConfirm(false);
          if (detail) void verdeelAlles(detail);
        }}
        title="Alle diensten herverdelen?"
        message={detail
          ? `${openDienstenLijst(detail).filter((d) => vervangerPerDienst[d.id]).length} diensten van ${naamVan(detail.userId)} worden in één keer overgezet naar de gekozen vervangers. Elke chauffeur krijgt een melding; terugdraaien kan per dienst via de cel in de Maandplanning.`
          : ''}
        confirmText="Verdeel alles"
        cancelText="Annuleren"
        variant="warning"
      />

    </PageShell>
  );
}
