import { useMemo, useState } from 'react';
import { useOptioneleAppData } from '../../app/AppDataContext';
import { useBordCellen } from '../../lib/bordCellen';
import { bulkUitvoeren, meldBulkResultaat } from '../../lib/bulk';
import type { DayGap } from '../../lib/coverage';
import { meldSchrijffout } from '../../lib/fouten';
import { adviesSleutel, haalBatchAdvies, vulVervangersVoor, type BatchAdvies } from '../../lib/herverdeel';
import { notify } from '../../lib/ui';
import { normalizeCode } from '../../../shared/coverageGaps';
import { geefDienst, waaromNiet } from './geefDienst';
import { kandidaatLabel, nietBeschikbaarUitMatrix, rangschikKandidaten, vrijOpDatum, werkdagenUitShifts } from '../../lib/vervangers';

/**
 * Alle openstaande diensten van één dag samen toewijzen (Openstaande
 * diensten). Het scherm roept deze hook aan en houdt zo de toestand; het
 * venster is `AllesToewijzenVenster`. `refetchGaps` ververst daarna de open
 * diensten.
 */
export function useAllesToewijzen(refetchGaps: () => Promise<void>, isAdmin: boolean) {
  // --- Alle gaten van één dag in één keer (punt 16) ------------------------
  // Zelfde wizard als "Verdeel alles" in Beheer › Ziekte: het batch-advies
  // vult per gat de beste passende kandidaat voor (dag-bewust, zodat twee
  // gaten niet dezelfde chauffeur krijgen), de planner corrigeert per rij, en
  // één bevestiging voert alles na elkaar door met fouten per rij
  // (src/lib/herverdeel.ts + src/lib/bulk.ts). De chauffeurslijst voor de
  // keuzelijst komt uit de datalaag; zonder context (los gerenderd) valt hij
  // terug op de passende kandidaten uit het advies.
  const appData = useOptioneleAppData();
  const chauffeurs = useMemo(() => (appData?.users ?? []).filter((u) => u.role === 'chauffeur' && u.isActive !== false), [appData?.users]);
  const alleShifts = appData?.shifts ?? [];
  // De matrix laadt ná de poort (useAppData); zonder context (tests) = klaar.
  const planningMatrixGeladen = appData?.planningMatrixGeladen ?? true;
  const werkdagen = useMemo(() => werkdagenUitShifts(alleShifts), [alleShifts]);
  const [batch, setBatch] = useState<{ date: string; codes: string[]; uitval: DayGap['uitval'] } | null>(null);
  // Het bord van de dag in de wizard: dezelfde cellen als de Maandplanning.
  const bordVan = useBordCellen(batch ? [batch.date] : []);
  // Geen kandidaten tot de matrix én het bord van die dag er zijn (of het
  // bord mislukte): anders stond iemand met een schoolrit even als vrij.
  const lijstKlaar = (datum: string) => planningMatrixGeladen && bordVan(datum) !== undefined;
  const [batchAdvies, setBatchAdvies] = useState<Record<string, BatchAdvies>>({});
  const [batchLaden, setBatchLaden] = useState(false);
  const [batchKeuze, setBatchKeuze] = useState<Record<string, string>>({});
  const [batchBezig, setBatchBezig] = useState(false);
  const [batchConfirm, setBatchConfirm] = useState(false);
  const [batchFouten, setBatchFouten] = useState<Record<string, string>>({});
  const [batchKlaar, setBatchKlaar] = useState<Record<string, string>>({});
  const openBatch = async (d: DayGap) => {
    // Wat hier niet kan, vraagt geen advies: anders houdt die dienst de best passende chauffeur bezet.
    const gaten = d.missing.filter((code) => !waaromNiet(d.uitval?.[normalizeCode(code)], isAdmin)).map((code) => ({ date: d.date, code }));
    setBatch({ date: d.date, codes: d.missing, uitval: d.uitval });
    setBatchAdvies({}); setBatchKeuze({}); setBatchFouten({}); setBatchKlaar({});
    if (gaten.length === 0) return;
    setBatchLaden(true);
    try {
      const per = await haalBatchAdvies(gaten);
      // Erbij en niet in de plaats: tikt iemand intussen een andere dag open, dan blijft diens advies staan.
      setBatchAdvies((cur) => ({ ...cur, ...per }));
      setBatchKeuze((cur) => vulVervangersVoor(gaten, {
        sleutelVan: (g) => adviesSleutel(g.date, g.code),
        dagVan: (g) => g.date,
        adviesVan: (g) => per[adviesSleutel(g.date, g.code)],
        huidig: cur,
      }));
    } catch (e) {
      meldSchrijffout('Kandidaten voorstellen', e, () => void openBatch(d));
    } finally {
      setBatchLaden(false);
    }
  };
  const naamVanChauffeur = (id: string) =>
    chauffeurs.find((u) => String(u.id) === String(id))?.name
    ?? Object.values(batchAdvies).flatMap((a) => a.passend).find((k) => String(k.id) === String(id))?.name
    ?? 'de chauffeur';
  const optiesVoor = (date: string, code: string): Array<{ id: string; label: string }> => {
    if (chauffeurs.length > 0) {
      return rangschikKandidaten(chauffeurs, vrijOpDatum(alleShifts, date, nietBeschikbaarUitMatrix(appData?.planningMatrixRows ?? [], chauffeurs, date), bordVan(date)), werkdagen, date)
        .map((k) => ({ id: String(k.user.id), label: kandidaatLabel(k) }));
    }
    return (batchAdvies[adviesSleutel(date, code)]?.passend ?? []).map((k) => ({ id: String(k.id), label: k.name }));
  };
  const uitvalVan = (code: string) => batch?.uitval?.[normalizeCode(code)];
  /** Van wie de dienst overgezet wordt, zoals het stond toen het venster openging. Leeg: gewoon toewijzen. */
  const vanWie = (code: string) => (uitvalVan(code)?.id ? uitvalVan(code) : undefined);
  const batchTeDoen = batch
    ? batch.codes.filter((code) => !batchKlaar[adviesSleutel(batch.date, code)] && batchKeuze[adviesSleutel(batch.date, code)])
    : [];
  const voerBatchUit = async () => {
    if (!batch || batchBezig || batchTeDoen.length === 0) return;
    const { date } = batch;
    setBatchBezig(true);
    const resultaat = await bulkUitvoeren(batchTeDoen, async (code) => {
      const sleutel = adviesSleutel(date, code);
      const driverId = batchKeuze[sleutel];
      let res: Response;
      try {
        res = await geefDienst(date, code, driverId, vanWie(code));
      } catch {
        return { fout: 'Netwerkfout, deze dienst is niet toegewezen.' };
      }
      const body = await res.json().catch(() => ({} as { error?: string }));
      if (!res.ok) return { fout: body.error || 'Toewijzen is mislukt.' };
      setBatchKlaar((cur) => ({ ...cur, [sleutel]: naamVanChauffeur(driverId) }));
    });
    setBatchBezig(false);
    setBatchFouten(Object.fromEntries(resultaat.mislukt.map((m) => [adviesSleutel(date, m.item), m.fout])));
    meldBulkResultaat(notify, resultaat, {
      item: ['dienst', 'diensten'],
      gedaan: 'toegewezen',
      rest: (f) => `, ${f.length} mislukt, zie de rijen`,
    });
    if (resultaat.gelukt.length > 0) await refetchGaps();
    // Alles gelukt: de gaten zijn weg, het venster mag dicht; bij fouten
    // blijft het open met de melding per rij.
    if (resultaat.mislukt.length === 0) setBatch(null);
  };

  return {
    openBatch, batch, setBatch, batchAdvies, batchLaden, batchKeuze, setBatchKeuze, batchBezig, batchConfirm, setBatchConfirm, batchFouten, batchKlaar, batchTeDoen, lijstKlaar, optiesVoor, voerBatchUit, vanWie, naamVanChauffeur, waarom: (code: string) => waaromNiet(uitvalVan(code), isAdmin),
  };
}
