import { AanwezigOpScherm } from '../../components/AanwezigOpScherm';
import type { PlanningMatrixImportHistory, Shift, User, View } from '../../types';
import { PageHeader, PageShell } from '../../components/ui';
import { ActievePlanning } from '../../components/planningbeheer/ActievePlanning';
import { BijDePlanning } from '../../components/planningbeheer/BijDePlanning';
import { ExcelImportKaart } from '../../components/planningbeheer/ExcelImportKaart';
import { HuidigePlanning } from '../../components/planningbeheer/HuidigePlanning';
import { ImportGeschiedenis } from '../../components/planningbeheer/ImportGeschiedenis';
import { ImportVoorbeeldVenster } from '../../components/planningbeheer/ImportVoorbeeldVenster';
import { PrintMaandrooster } from '../../components/planningbeheer/PrintMaandrooster';
import { useMatrixImport } from '../../components/planningbeheer/useMatrixImport';

export function ManageSchedulesView({ shifts, onSave, users, history, canAdminOverride, onMatrixImported, onNavigate }: { shifts: Shift[], onSave: (s: Shift[]) => void | boolean | Promise<void | boolean>, users: User[], history: PlanningMatrixImportHistory[], canAdminOverride: boolean, onMatrixImported: () => Promise<void>, onNavigate: (view: View) => void }) {
  const { changesSinceImport, isMatrixImporting, pendingMatrixFilename, handleMatrixFileUpload, voorbeeld } = useMatrixImport({ shifts, onMatrixImported });

  return (
    <PageShell>
      <PageHeader
        view="beheer-roosters"
        title="Beheer planning"
        actions={<AanwezigOpScherm />}
      />
      <div className="grid gap-4 xl:grid-cols-[1.4fr_minmax(0,0.9fr)]">
        <ExcelImportKaart
          changesSinceImport={changesSinceImport}
          isMatrixImporting={isMatrixImporting}
          pendingMatrixFilename={pendingMatrixFilename}
          handleMatrixFileUpload={handleMatrixFileUpload}
        />
        <ActievePlanning canAdminOverride={canAdminOverride} onSave={onSave} onMatrixImported={onMatrixImported} />
      </div>

      <BijDePlanning onNavigate={onNavigate} />

      <ImportGeschiedenis history={history} canAdminOverride={canAdminOverride} onMatrixImported={onMatrixImported} />

      <PrintMaandrooster users={users} />

      <HuidigePlanning shifts={shifts} users={users} />

      <ImportVoorbeeldVenster {...voorbeeld} />
    </PageShell>
  );
}
