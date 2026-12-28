/**
 * De schermkeuze: welk scherm hoort bij de huidige view, met welke gegevens.
 * Stond tot 21-09 als blok van 146 regels midden in de render van App.tsx
 * (G1). De JSX is ongewijzigd verplaatst; wat uit de datalaag komt leest deze
 * component zelf uit de context, wat echt van App is (sessie, rol, thema,
 * push, de overlays) komt als prop binnen.
 *
 * Nieuw scherm = één regel in routes.tsx, een loader in viewLoaders.ts, een
 * lazy-declaratie in lazyViews.tsx en een case hieronder.
 */
import { Suspense, type ReactNode } from 'react';
import { isStaf, type User, type View } from '../types';
import { isPushSupported } from '../lib/push';
import { DashboardSkelet } from '../components/ui';
import { skeletVoor } from './skeletten';
import { SchermInloop, Verwissel } from '../components/Verwissel';
import { WatIsNieuwKaart } from '../components/WatIsNieuwKaart';
import { useAppDataContext } from './AppDataContext';
import type { useRoute } from './router';
import type { WerkVoorkeurenBij } from './useSessie';
import { LazyActivityLogView, LazyCapacityView, LazyContactsView, LazyCoverageView, LazyDagafsluitingView, LazyDashboardView, LazyDebugView, LazyDesignsysteemView, LazyDevicesView, LazyDienstopbouwView, LazyDiversionsView, LazyDocumentsView, LazyFilmnummersView, LazyGeleBoekView, LazyInstellingenView, LazyLeaveManagementView, LazyLiveBussenView, LazyLooncontroleView, LazyManageDiversionsView, LazyManageSchedulesView, LazyManageUpdatesView, LazyManageUsersView, LazyMailsView, LazyDagtypeKalenderView, LazyMeldingenView, LazyMijnDagView, LazyOcpiDashboardView, LazyPlannerDashboardWidgets, LazyPlanningCodesView, LazyPlanningMatrixView, LazyRapportenView, LazyRitblaadjesView, LazyScheduleView, LazyServicesView, LazySwapRequestsView, LazyUpdatesView, LazyVandaagView, LazyVerlofKalenderView, LazyVervaldataView, LazyVoertuigWerkenView, LazyVoertuigenView, LazyWerkprestatiesView, LazyWerkvoorraadView, LazyZiekteView } from './lazyViews';

export type SchermInhoudProps = {
  /** De view na de rol-check (magView): nooit een scherm dat de rol niet mag. */
  resolvedCurrentView: View;
  currentUser: User;
  setCurrentView: (view: View) => void;
  navigeer: ReturnType<typeof useRoute>['navigeer'];
  isAdmin: boolean;
  isPlanner: boolean;
  /** Admin bekijkt de app als chauffeur (voorbeeldmodus). */
  previewingChauffeur: boolean;
  /** Ruilen én namen geladen: pas dan kloppen de ruilbadges. */
  ruilDataKlaar: boolean;
  swapPreselectShiftId: string | null;
  setSwapPreselectShiftId: (id: string | null) => void;
  theme: 'light' | 'dark';
  toggleTheme: () => void;
  pushEnabled: boolean;
  pushPublicKey: string | null;
  togglePush: () => void | Promise<void>;
  handleLogout: () => void | Promise<void>;
  setShowProbleemMelder: (open: boolean) => void;
  setShowChangePassword: (open: boolean) => void;
  setShowAgenda: (open: boolean) => void;
  /** Voorkeuren van de aangemelde gebruiker bijwerken (useSessie). */
  werkVoorkeurenBij: WerkVoorkeurenBij;
};

export function SchermInhoud(props: SchermInhoudProps) {
  const {
    resolvedCurrentView, currentUser, setCurrentView, navigeer, isAdmin, isPlanner, previewingChauffeur, ruilDataKlaar, swapPreselectShiftId, setSwapPreselectShiftId, theme, toggleTheme, pushEnabled, pushPublicKey, togglePush, handleLogout, setShowProbleemMelder, setShowChangePassword, setShowAgenda, werkVoorkeurenBij,
  } = props;
  const {
    aanwezigheid, aanwezigheidLocatieMigratie, aanwezigheidMigratie, activityLog, activityLogGeladen, confirmSwapSeen, collectieStaat, createDiversion, createUpdate, decideLeave, decideSwap, deleteDiversion, deleteUpdate, diversions, diversionsGeladen, feestdagenExtra, fetchActivityLog, fetchDiversions, fetchPlanning, fetchPlanningMatrix, fetchPlanningMatrixHistory, fetchSwaps, fetchUpdates, isInitialLoad, lastSeenLeaveDecisionAt, lastSyncedAt, leaveRequests, loginActivity, markDocumentsSeen, markLeaveDecisionsSeen, meldingenGeladen, myNotes, planningCodes, planningCodesGeladen, planningMatrixGeladen, planningMatrixHistory, planningMatrixRows, planningTot, refreshCoverageGaps, reportSick, saveDiversion, saveDiversions, saveLeave, savePlanning, savePlanningCodes, saveServices, saveSwaps, saveUpdate, saveUpdates, sendUrgentEmail, services, servicesGeladen, shifts, swaps, updates, updatesGeladen, users, usersGeladen, zetFeestdagenExtra,
  } = useAppDataContext();
  // Een uitgestelde collectie (poort.ts): skelet tot ze binnen is, behalve
  // wanneer haar eerste laad mislukte, dan toont de view zelf een Foutkaart
  // (useCollectieStaat) in plaats van eeuwig skelet.
  const wachtOp = (geladen: boolean, sleutel: 'diversions' | 'updates' | 'meldingen') => isInitialLoad || (!geladen && !collectieStaat[sleutel]?.mislukt);
  // Eén skelet per scherm, met de echte kop (src/app/skeletten.tsx).
  const skelet = skeletVoor(resolvedCurrentView);
  // Het omhulsel dat elk scherm met een skelet deelt: `lui` wacht op de chunk
  // van de view, `naLaden` op de gegevens (en dan op de chunk).
  const lui = (view: ReactNode) => <Suspense fallback={skelet}>{view}</Suspense>;
  const naLaden = (laden: boolean, view: ReactNode) => <Verwissel laden={laden} skelet={skelet}>{view}</Verwissel>;
  return (
    <>
  <SchermInloop key={resolvedCurrentView}>
    {resolvedCurrentView === 'dashboard' && (
      isPlanner ? (
        /* Planner/admin: Operations Center — één operationele cockpit
           i.p.v. een dubbel dashboard. */
        <Suspense fallback={<DashboardSkelet />}>
        <WatIsNieuwKaart rol={currentUser!.role} onNavigate={setCurrentView} className="mb-5" />
        {/* Data (collecties, ziekmelding, verversen) leest de
            cockpit zelf uit de AppDataContext. */}
        <LazyPlannerDashboardWidgets
          currentUser={currentUser!}
          onNavigate={(view, params) => navigeer(view, { params })}
        />
        </Suspense>
      ) : (
        <LazyDashboardView user={previewingChauffeur ? { ...currentUser!, role: 'chauffeur' } : currentUser!} notes={myNotes} shifts={shifts} diversions={diversions} diversionsGeladen={diversionsGeladen} leaveRequests={leaveRequests} swaps={swaps} users={users} ruilDataKlaar={ruilDataKlaar} isInitialLoad={isInitialLoad} onNavigate={setCurrentView} />
      )
    )}
    {resolvedCurrentView === 'mijn-dag' && <LazyMijnDagView voorbeeld={previewingChauffeur} user={previewingChauffeur ? { ...currentUser!, role: 'chauffeur' } : currentUser!} notes={myNotes} shifts={shifts} diversions={diversions} isInitialLoad={isInitialLoad} onNavigate={setCurrentView} />}
    {resolvedCurrentView === 'omleidingen' && naLaden(wachtOp(diversionsGeladen, 'diversions'), <LazyDiversionsView diversions={diversions} lastSyncedAt={lastSyncedAt} />)}
    {resolvedCurrentView === 'rooster' && <LazyScheduleView user={currentUser!} notes={myNotes} shifts={shifts} users={users} leaveRequests={leaveRequests} swaps={swaps} isInitialLoad={isInitialLoad || !ruilDataKlaar} lastSyncedAt={lastSyncedAt} planningTot={planningTot} onRequestSwap={(shiftId) => { setSwapPreselectShiftId(shiftId); setCurrentView('ruil-verzoeken'); }} />}
    {resolvedCurrentView === 'dienstoverzicht' && naLaden(isInitialLoad || !servicesGeladen, lui(<LazyServicesView services={services} onSave={saveServices} canAdminOverride={isAdmin} />))}
    {resolvedCurrentView === 'live-bussen' && <LazyLiveBussenView currentUser={currentUser!} shifts={shifts} />}
    {resolvedCurrentView === 'ritblaadjes' && <LazyRitblaadjesView currentUser={currentUser!} />}
    {resolvedCurrentView === 'filmnummers' && <LazyFilmnummersView magBeheren={isAdmin && !previewingChauffeur} />}
    {resolvedCurrentView === 'documenten' && <LazyDocumentsView currentUser={currentUser!} onSeen={markDocumentsSeen} />}
    {resolvedCurrentView === 'updates' && naLaden(wachtOp(updatesGeladen, 'updates'), <LazyUpdatesView updates={updates} />)}
    {resolvedCurrentView === 'meldingen' && naLaden(wachtOp(meldingenGeladen, 'meldingen'), <LazyMeldingenView onNavigate={setCurrentView} />)}
    {resolvedCurrentView === 'contacten' && naLaden(isInitialLoad || !usersGeladen, <LazyContactsView users={users} currentUser={currentUser!} />)}
    {resolvedCurrentView === 'beheer-roosters' && naLaden(isInitialLoad, lui(
      <LazyManageSchedulesView shifts={shifts} onSave={savePlanning} users={users} history={planningMatrixHistory} canAdminOverride={isAdmin} onMatrixImported={async () => {
        // Logboek stil op de achtergrond: de import wacht er niet op.
        if (currentUser?.role === 'admin') void fetchActivityLog();
        await Promise.all([
          fetchPlanningMatrix(),
          fetchPlanning(),
          fetchPlanningMatrixHistory(),
          refreshCoverageGaps(),
        ]);
      }} />,
    ))}
    {resolvedCurrentView === 'planning-matrix' && naLaden(isInitialLoad || !servicesGeladen || !planningCodesGeladen || !planningMatrixGeladen, lui(
      <LazyPlanningMatrixView
        rows={planningMatrixRows}
        services={services}
        planningCodes={planningCodes}
        users={users}
        canOpenUserManagement={isAdmin}
        onOpenPlanningCodes={() => setCurrentView('planning-codes')}
        onOpenServiceOverview={() => setCurrentView('dienstoverzicht')}
        onOpenUserManagement={() => setCurrentView('gebruikers')}
      />,
    ))}
    {resolvedCurrentView === 'planning-codes' && naLaden(isInitialLoad || !planningCodesGeladen, lui(<LazyPlanningCodesView codes={planningCodes} onSave={savePlanningCodes} canAdminDelete={isAdmin} />))}
    {resolvedCurrentView === 'beheer-updates' && naLaden(isInitialLoad, lui(<LazyManageUpdatesView updates={updates} onSave={saveUpdates} onSaveUpdate={saveUpdate} onCreateUpdate={createUpdate} onDeleteUpdate={deleteUpdate} onSendUrgentEmail={sendUrgentEmail} canSendUrgentEmail={isAdmin} onHerlaad={() => void fetchUpdates()} />))}
    {resolvedCurrentView === 'gebruikers' && naLaden(isInitialLoad, lui(<LazyManageUsersView currentUser={currentUser!} />))}
    {resolvedCurrentView === 'toestellen' && lui(<LazyDevicesView users={users} currentUserId={currentUser!.id} />)}
    {resolvedCurrentView === 'activiteit' && naLaden(isInitialLoad || !activityLogGeladen, lui(<LazyActivityLogView entries={activityLog} logins={loginActivity} aanwezigheid={aanwezigheid} aanwezigheidMigratie={aanwezigheidMigratie} locatieMigratie={aanwezigheidLocatieMigratie} currentUser={currentUser!} werkVoorkeurenBij={werkVoorkeurenBij} />))}
    {resolvedCurrentView === 'ocpi-monitoring' && lui(<LazyOcpiDashboardView />)}
    {resolvedCurrentView === 'vervaldata' && lui(<LazyVervaldataView users={users} />)}
    {resolvedCurrentView === 'vandaag' && naLaden(isInitialLoad, lui(<LazyVandaagView onNavigate={(view, params) => navigeer(view, { params })} />))}
    {resolvedCurrentView === 'werkvoorraad' && naLaden(isInitialLoad, lui(<LazyWerkvoorraadView currentUser={currentUser!} onNavigate={(view, params) => navigeer(view, { params })} />))}
    {resolvedCurrentView === 'defecten' && lui(<LazyGeleBoekView currentUser={currentUser!} />)}
    {resolvedCurrentView === 'werkprestaties' && naLaden(!usersGeladen, lui(<LazyWerkprestatiesView currentUser={currentUser!} users={users} />))}
    {resolvedCurrentView === 'voertuig-werken' && lui(<LazyVoertuigWerkenView />)}
    {resolvedCurrentView === 'voertuigen' && lui(<LazyVoertuigenView currentUser={currentUser!} />)}
    {resolvedCurrentView === 'dienstopbouw' && lui(<LazyDienstopbouwView currentUser={currentUser!} />)}
    {resolvedCurrentView === 'dagafsluiting' && lui(<LazyDagafsluitingView currentUser={currentUser!} users={users} />)}
    {resolvedCurrentView === 'rapporten' && naLaden(isInitialLoad, lui(<LazyRapportenView currentUser={currentUser!} />))}
    {resolvedCurrentView === 'looncontrole' && lui(<LazyLooncontroleView currentUser={currentUser!} onNavigate={(view, params) => navigeer(view, { params })} />)}
    {resolvedCurrentView === 'beheer-omleidingen' && naLaden(wachtOp(diversionsGeladen, 'diversions'), lui(<LazyManageDiversionsView diversions={diversions} onSave={saveDiversions} onSaveDiversion={saveDiversion} onCreateDiversion={createDiversion} onDeleteDiversion={deleteDiversion} onHerlaad={() => void fetchDiversions(undefined, { silent: true })} />))}
    {resolvedCurrentView === 'ruil-verzoeken' && naLaden(isInitialLoad || !ruilDataKlaar, <LazySwapRequestsView user={currentUser} swaps={swaps} shifts={shifts} users={users} leaveRequests={leaveRequests} onSave={saveSwaps} onDecide={decideSwap} onConfirmSeen={confirmSwapSeen} preselectShiftId={swapPreselectShiftId} onPreselectConsumed={() => setSwapPreselectShiftId(null)} />)}
    {resolvedCurrentView === 'bezetting' && <LazyCapacityView currentUser={currentUser!} volgDagInRaster={isPlanner} />}
    {resolvedCurrentView === 'dekking' && lui(<LazyCoverageView isAdmin={isAdmin} />)}
    {resolvedCurrentView === 'verlof-kalender' && naLaden(isInitialLoad, lui(<LazyVerlofKalenderView users={users} leaveRequests={leaveRequests} shifts={shifts} onDecide={isStaf(currentUser.role) ? decideLeave : undefined} />))}
    {resolvedCurrentView === 'verlof' && naLaden(isInitialLoad || !usersGeladen, lui(
      <LazyLeaveManagementView
        user={currentUser}
        leaveRequests={leaveRequests}
        users={users}
        onSave={saveLeave}
        onDecide={isStaf(currentUser.role) ? decideLeave : undefined}
        feestdagenExtra={feestdagenExtra}
        onFeestdagenSaved={zetFeestdagenExtra}
        lastSeenDecisionAt={lastSeenLeaveDecisionAt}
        onMarkDecisionsSeen={markLeaveDecisionsSeen}
        shifts={shifts}
      />,
    ))}
    {resolvedCurrentView === 'ziekte' && naLaden(isInitialLoad, lui(
      <LazyZiekteView
        user={currentUser}
        users={users}
        leaveRequests={leaveRequests}
        shifts={shifts}
        onSickReport={reportSick}
        onSave={saveLeave}
        onShiftSwapped={async () => {
          await Promise.all([
            fetchPlanning(undefined, undefined, { silent: true }),
            fetchSwaps(),
            refreshCoverageGaps(),
          ]);
        }}
      />,
    ))}
    {resolvedCurrentView === 'designsysteem' && <LazyDesignsysteemView />}
    {resolvedCurrentView === 'beheer-mails' && lui(<LazyMailsView users={users} />)}
    {resolvedCurrentView === 'dagtypekalender' && lui(<LazyDagtypeKalenderView magBeheren={isAdmin && !previewingChauffeur} />)}
    {resolvedCurrentView === 'instellingen' && (
      <LazyInstellingenView
        user={currentUser}
        theme={theme}
        onToggleTheme={toggleTheme}
        pushBeschikbaar={!!pushPublicKey && isPushSupported()}
        pushEnabled={pushEnabled}
        onTogglePush={togglePush}
        onChangePassword={() => setShowChangePassword(true)}
        onAgenda={() => setShowAgenda(true)}
        onProbleem={() => setShowProbleemMelder(true)}
        onLogout={handleLogout}
        onNavigate={setCurrentView}
        onVoorkeuren={werkVoorkeurenBij}
      />
    )}
    {resolvedCurrentView === 'beheer-debug' && naLaden(isInitialLoad || !servicesGeladen, lui(<LazyDebugView currentUser={currentUser!} shifts={shifts} services={services} onSaveShifts={savePlanning} />))}
  </SchermInloop>
    </>
  );
}
