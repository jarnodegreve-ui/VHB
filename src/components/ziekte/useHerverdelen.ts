import { useState } from 'react';
import type { LeaveRequest, Shift } from '../../types';
import { apiFetch } from '../../lib/api';
import { bulkUitvoeren, meldBulkResultaat } from '../../lib/bulk';
import { serviceNumberOf } from '../../lib/format';
import { meldSchrijffout } from '../../lib/fouten';
import { adviesSleutel, haalBatchAdvies, vulVervangersVoor, type BatchAdvies } from '../../lib/herverdeel';
import { notify } from '../../lib/ui';

/**
 * De diensten van een zieke overzetten vanuit het detail van een ziekmelding
 * (scherm Ziekte, alleen een admin): één dienst, een voorstel met kandidaten, of
 * alles in één keer. Het scherm roept deze hook aan en houdt zo de keuzes vast,
 * ook met het detail dicht; de lijst zelf is `DienstenOpNaam`.
 */
export function useHerverdelen({ openDienstenLijst, naamVan, onShiftSwapped }: {
  openDienstenLijst: (r: LeaveRequest) => Shift[];
  naamVan: (id: string) => string;
  /** Ververst planning + ruilen na een dienstwissel vanuit dit blad. */
  onShiftSwapped?: () => Promise<void> | void;
}) {
  // --- Herverdelen vanuit het detail (admin): zelfde wissel als overal -------
  const [vervangerPerDienst, setVervangerPerDienst] = useState<Record<string, string>>({});
  const [wisselBezig, setWisselBezig] = useState<string | null>(null);
  const zetOver = async (r: LeaveRequest, dienst: Shift) => {
    const naarId = vervangerPerDienst[dienst.id];
    if (!naarId || wisselBezig) return;
    setWisselBezig(dienst.id);
    try {
      const res = await apiFetch('/api/admin/shift-swap', {
        method: 'POST',
        body: JSON.stringify({
          date: dienst.date,
          line: serviceNumberOf(dienst),
          fromDriverId: String(dienst.driverId),
          toDriverId: naarId,
          reason: 'Ziekte',
        }),
      });
      const body = await res.json().catch(() => ({} as any));
      if (!res.ok) { meldSchrijffout('Overzetten', { status: res.status, message: body.error }); return; }
      // Bevestiging als toast: de refetch hieronder haalt de dienst uit de
      // open lijst, dus een rij-status zou nooit zichtbaar zijn (controle 16-09, nr. 19).
      notify(`Dienst ${serviceNumberOf(dienst)} overgezet naar ${naamVan(naarId)}.`, 'success');
      await onShiftSwapped?.();
    } catch (err) {
      meldSchrijffout('Overzetten', err);
    } finally {
      setWisselBezig(null);
    }
  };

  // --- Herverdeel-wizard (verbeterronde 22-08, nr. 1) -----------------------
  // Alle open diensten van deze afwezige in één keer: het batch-advies vult
  // per gat de beste pássende kandidaat voor (zelfde regels als het advies op
  // Openstaande diensten), de planner corrigeert waar nodig, en één knop
  // voert alles door. Sequentieel, niet parallel: elke wissel hercheckt
  // dubbele inplanning tegen de stand mét de vorige wissels.
  const [batchAdvies, setBatchAdvies] = useState<Record<string, BatchAdvies>>({});
  const [batchLaden, setBatchLaden] = useState(false);
  const [verdeelBezig, setVerdeelBezig] = useState(false);
  const [verdeelConfirm, setVerdeelConfirm] = useState(false);
  const [verdeelFouten, setVerdeelFouten] = useState<Record<string, string>>({});
  // Batch-advies en dag-bewust voorinvullen zijn gedeeld met Openstaande
  // diensten (src/lib/herverdeel.ts); de bulk-lus met src/lib/bulk.ts.
  const adviesSleutelVan = (d: Shift) => adviesSleutel(d.date, serviceNumberOf(d));
  const haalKandidatenVoorstel = async (r: LeaveRequest) => {
    const diensten = openDienstenLijst(r);
    if (diensten.length === 0 || batchLaden) return;
    setBatchLaden(true);
    try {
      const per = await haalBatchAdvies(diensten.map((d) => ({ date: d.date, code: serviceNumberOf(d) })));
      setBatchAdvies(per);
      // Alleen vooraf invullen waar nog geen keuze staat, de planner blijft
      // de baas over elke rij.
      setVervangerPerDienst((cur) => vulVervangersVoor(diensten, {
        sleutelVan: (d) => d.id,
        dagVan: (d) => d.date,
        adviesVan: (d) => per[adviesSleutelVan(d)],
        huidig: cur,
      }));
    } catch (e) {
      meldSchrijffout('Kandidaten voorstellen', e, () => void haalKandidatenVoorstel(r));
    } finally {
      setBatchLaden(false);
    }
  };
  const verdeelAlles = async (r: LeaveRequest) => {
    if (verdeelBezig) return;
    const diensten = openDienstenLijst(r).filter((d) => vervangerPerDienst[d.id]);
    if (diensten.length === 0) return;
    setVerdeelBezig(true);
    const resultaat = await bulkUitvoeren(diensten, async (dienst) => {
      const naarId = vervangerPerDienst[dienst.id];
      let res: Response;
      try {
        res = await apiFetch('/api/admin/shift-swap', {
          method: 'POST',
          body: JSON.stringify({
            date: dienst.date,
            line: serviceNumberOf(dienst),
            fromDriverId: String(dienst.driverId),
            toDriverId: naarId,
            reason: 'Ziekte',
          }),
        });
      } catch {
        return { fout: 'Netwerkfout, deze dienst is niet overgezet.' };
      }
      const body = await res.json().catch(() => ({} as { error?: string }));
      if (!res.ok) return { fout: body.error || 'Overzetten is mislukt.' };
      // Geen rij-status: de refetch na de bulk haalt de overgezette diensten
      // uit de open lijst; meldBulkResultaat bevestigt (controle 16-09, nr. 19).
    });
    setVerdeelBezig(false);
    setVerdeelFouten(Object.fromEntries(resultaat.mislukt.map((m) => [m.item.id, m.fout])));
    meldBulkResultaat(notify, resultaat, {
      item: ['dienst', 'diensten'],
      gedaan: 'herverdeeld',
      allesGelukt: `${resultaat.gelukt.length} van ${resultaat.totaal} diensten herverdeeld.`,
      rest: (f) => `, ${f.length} mislukt, zie de rijen`,
    });
    if (resultaat.gelukt.length > 0) await onShiftSwapped?.();
  };

  return { vervangerPerDienst, setVervangerPerDienst, wisselBezig, zetOver, batchAdvies, setBatchAdvies, batchLaden, verdeelBezig, verdeelConfirm, setVerdeelConfirm, verdeelFouten, setVerdeelFouten, adviesSleutelVan, haalKandidatenVoorstel, verdeelAlles };
}
