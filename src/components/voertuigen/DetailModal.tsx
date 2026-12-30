import { Suspense, useEffect, useRef, useState, type FocusEvent } from 'react';
import { Pencil, Wrench } from 'lucide-react';
import {
  AANDRIJVING_LABEL, VOERTUIG_CATEGORIE_LABEL, VOERTUIG_STATUS_LABEL, VOERTUIG_TYPE_LABEL,
  VOERTUIG_VERVAL_LABEL, VOERTUIG_VERVAL_SOORTEN, WERKTYPE_LABEL, voertuigNaam, type VoertuigVervalSoort,
} from '../../../shared/techniek';
import type { User } from '../../types';
import { bulkUitvoeren, meldBulkResultaat } from '../../lib/bulk';
import { formatDateHuman, formatRelatief } from '../../lib/format';
import { useVeldfouten } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { lazyWithRetry } from '../../lib/lazyRetry';
import { DefectFotoKnop } from '../DefectFoto';
import { laadVoertuigWerken, TechniekFout, urenMetEenheid, type Defect, type Vehicle, type VehicleExpiry, type Werkprestatie } from '../../lib/techniek';
import { notify } from '../../lib/ui';
import { useZelfLadend } from '../../lib/zelfLadend';
import { CardHeader } from '../Card';
import { DateInput, Field, Input } from '../Field';
import { Formulier } from '../Formulier';
import { Modal, SluitKnop } from '../Modal';
import { Button } from '../primitives';
import { SkeletonRow } from '../Skeleton';
import { EmptyState, Foutkaart, ViewLoader } from '../ui';

const LazyDefectMeldenModal = lazyWithRetry(() => import('../DefectMeldenModal').then((m) => ({ default: m.DefectMeldenModal })));

/** Alleen wat de gebruiker zelf wijzigde, per soort en per veld. */
type Eigen = Partial<Record<VoertuigVervalSoort, { datum?: string; opmerking?: string }>>;
const VERVAL_VELDEN = ['datum', 'opmerking'] as const;

/**
 * De datum van een soort, die de server volgt zolang niemand ermee bezig is. Met de focus in het veld of in zijn
 * kalender blijft staan wat er stond of gekozen is: `DateInput` neemt een nieuwe waarde dan niet over, en zou bij het
 * verlaten de oude doorgeven alsof iemand ze typte. Dit gaat alleen over wat er in beeld staat; wat er bewaard wordt
 * beslist `eigen`.
 */
function VervalDatum({ label, fout, waarde, onWijzig }: { label: string; fout?: string; waarde: string; onWijzig: (datum: string) => void }) {
  const [vast, setVast] = useState<string | null>(null);
  // De kalender kan dichtgaan zonder dat de focus terugkomt (de terugknop): dan is er ook niemand meer bezig.
  useEffect(() => { if (document.activeElement === document.body) setVast(null); }, [waarde]);
  const laatLos = (e: FocusEvent<HTMLDivElement>) => {
    const naar = e.relatedTarget;
    // Het venster zelf verloor de focus: het veld blijft het actieve element, dus vasthouden.
    if (e.currentTarget.contains(document.activeElement)) return;
    // De kalender hangt in een portaal, dus buiten deze div; de knop wijst hem aan.
    const kalender = document.getElementById(e.currentTarget.querySelector('[aria-controls]')?.getAttribute('aria-controls') ?? '');
    if (!e.currentTarget.contains(naar) && !kalender?.contains(naar)) setVast(null);
  };
  return (
    <div onFocus={() => setVast((v) => v ?? waarde)} onBlur={laatLos}>
      <Field label={label} error={fout}><DateInput value={vast ?? waarde} onChange={(datum) => { setVast(datum); onWijzig(datum); }} /></Field>
    </div>
  );
}

/** De fiche van een voertuig: de gegevens, de drie vervaldata, de open defecten en
 *  de laatste werkprestaties. De vervaldata en de defecten houdt het scherm
 *  (VoertuigenView), de werkprestaties haalt de fiche zelf op. */
export function DetailModal({ voertuig, staf, currentUser, vervaldata, defecten, onClose, onBewerk, onVervaldatum, onDefectGemeld, onDefectGewijzigd }: {
  voertuig: Vehicle;
  staf: boolean;
  currentUser: User;
  vervaldata: Partial<Record<VoertuigVervalSoort, VehicleExpiry>>;
  defecten: Defect[];
  onClose: () => void;
  onBewerk: () => void;
  onVervaldatum: (soort: VoertuigVervalSoort, validUntil: string, opmerking: string) => Promise<void>;
  onDefectGemeld: (d: Defect) => void;
  onDefectGewijzigd: (d: Defect) => void;
}) {
  // Een veld toont wat de server nu heeft, tenzij de gebruiker het zelf wijzigde (30-12). Een kopie van alles bij
  // het openen zette de wijziging van een collega terug: het oude getal telde dan als "gewijzigd".
  const [eigen, setEigen] = useState<Eigen>({});
  const vanServer = (s: VoertuigVervalSoort) => ({ datum: vervaldata[s]?.validUntil ?? '', opmerking: vervaldata[s]?.opmerking ?? '' });
  const inBeeld = (s: VoertuigVervalSoort) => ({ datum: eigen[s]?.datum ?? vanServer(s).datum, opmerking: eigen[s]?.opmerking ?? vanServer(s).opmerking });
  const [bezig, setBezig] = useState(false);
  const [prestaties, setPrestaties] = useState<Werkprestatie[] | null>(null);
  const [melden, setMelden] = useState(false);
  // Alle werken aan deze bus, niet alleen die van de kijker: /api/werkprestaties
  // beperkt een technieker tot zijn eigen rijen en toonde hem dus een halve fiche.
  const werken = useZelfLadend(async () => { setPrestaties(await laadVoertuigWerken(voertuig.id, { limit: 8 })); }, { deps: [voertuig.id], boodschap: 'De werkprestaties konden niet laden.', focusRefresh: false });

  const vervalFouten = useVeldfouten();
  // Gelijk aan de server is geen eigen wijziging meer (bewaard, of zelf teruggezet): vanaf dan volgt het veld weer.
  // Wat mislukte blijft staan. Zonder deps: goedkoop, en zo mist hij geen wissel.
  useEffect(() => {
    for (const s of VOERTUIG_VERVAL_SOORTEN) for (const v of VERVAL_VELDEN) {
      if (eigen[s]?.[v] === vanServer(s)[v]) setEigen((e) => ({ ...e, [s]: { ...e[s], [v]: undefined } }));
    }
  });
  const wijzig = (s: VoertuigVervalSoort, veld: Eigen[VoertuigVervalSoort]) => { setEigen((e) => ({ ...e, [s]: { ...e[s], ...veld } })); vervalFouten.wisVeld(s); };
  const gewijzigd = VOERTUIG_VERVAL_SOORTEN.filter((s) => VERVAL_VELDEN.some((v) => inBeeld(s)[v] !== vanServer(s)[v]));
  const vuil = gewijzigd.length > 0;

  const opslaan = async () => {
    if (bezig) return;
    vervalFouten.wis();
    setBezig(true);
    // Fouten per soort (src/lib/bulk.ts); een veldfout van de server staat bij
    // die soort en komt niet nog eens in de toast.
    const veldfouten: Record<string, string> = {};
    const errs = new Map<VoertuigVervalSoort, unknown>();
    const resultaat = await bulkUitvoeren(gewijzigd, async (s) => {
      try {
        await onVervaldatum(s, inBeeld(s).datum, inBeeld(s).opmerking);
      } catch (err) {
        if (err instanceof TechniekFout && err.veldfouten) veldfouten[s] = Object.values(err.veldfouten)[0] ?? err.message;
        errs.set(s, err);
        throw err;
      }
    });
    setBezig(false);
    if (Object.keys(veldfouten).length > 0) vervalFouten.zet(veldfouten);
    const overig = resultaat.mislukt.filter((f) => !(f.item in veldfouten));
    if (resultaat.gelukt.length === 0 && overig.length > 0) {
      // Niets bewaard: één fout met vervolgstap. Opnieuw is veilig (PUT per soort).
      meldSchrijffout('Vervaldata opslaan', errs.get(overig[0].item), () => void opslaanNu.current());
      return;
    }
    meldBulkResultaat(notify, { gelukt: resultaat.gelukt, mislukt: overig, totaal: resultaat.gelukt.length + overig.length }, {
      item: ['vervaldatum', 'vervaldata'],
      gedaan: 'opgeslagen',
      allesGelukt: Object.keys(veldfouten).length === 0 ? 'Vervaldata opgeslagen.' : undefined,
      rest: (f) => `, niet gelukt: ${f.map((x) => VOERTUIG_VERVAL_LABEL[x.item]).join(', ')}`,
    });
  };
  // "Opnieuw proberen" in de melding stuurt wat er dan staat, niet wat er stond toen het mislukte.
  const opslaanNu = useRef(opslaan);
  opslaanNu.current = opslaan;
  const veld = (label: string, waarde: string | number | null | undefined) => (
    <div className="min-w-0"><dt className="text-micro">{label}</dt><dd className="truncate text-sm font-medium text-slate-800">{waarde ?? '—'}</dd></div>
  );

  return (
    <Modal open onClose={onClose} vuil={vuil} maxWidth="2xl" ariaLabel={`Voertuig ${voertuigNaam(voertuig)}`}>
      <div className="space-y-5 p-6">
        <CardHeader
          size="lg"
          title={voertuigNaam(voertuig)}
          description={`${voertuig.busnr}${voertuig.merk ? ` · ${voertuig.merk}` : ''} · ${VOERTUIG_CATEGORIE_LABEL[voertuig.categorie ?? 'bus']}, ${VOERTUIG_TYPE_LABEL[voertuig.type].toLowerCase()}${voertuig.aandrijving ? `, ${AANDRIJVING_LABEL[voertuig.aandrijving].toLowerCase()}` : ''}`}
          aside={(
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" icon={<Wrench size={14} />} onClick={() => setMelden(true)}>Defect melden</Button>
              {staf && <Button variant="secondary" size="sm" icon={<Pencil size={14} />} onClick={onBewerk}>Fiche bewerken</Button>}
            </div>
          )}
        />
        <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-4">
          {veld('Nummerplaat', voertuig.nummerplaat)}
          {veld('Chassisnummer', voertuig.chassisnr)}
          {veld('Status', VOERTUIG_STATUS_LABEL[voertuig.status])}
          {veld('Zitplaatsen', voertuig.zitplaatsen)}
          {veld('In dienst sinds', voertuig.inDienst ? formatDateHuman(voertuig.inDienst) : null)}
          {veld('Uit dienst', voertuig.uitDienst ? formatDateHuman(voertuig.uitDienst) : null)}
          {voertuig.opmerking && <div className="col-span-2 min-w-0"><dt className="text-micro">Opmerking</dt><dd className="text-sm text-slate-700">{voertuig.opmerking}</dd></div>}
        </dl>

        <Formulier onVerstuur={opslaan} noValidate className="space-y-3">
          <CardHeader title="Vervaldata" description="Leeg laten = niet bewaken." />
          <div className="grid gap-3 sm:grid-cols-3">
            {VOERTUIG_VERVAL_SOORTEN.map((s) => (
              <div key={s} className="space-y-2 rounded-2xl bg-surface-muted p-3">
                <VervalDatum label={VOERTUIG_VERVAL_LABEL[s]} fout={vervalFouten.fouten[s]} waarde={inBeeld(s).datum} onWijzig={(datum) => wijzig(s, { datum })} />
                <Input aria-label={`Opmerking ${VOERTUIG_VERVAL_LABEL[s]}`} value={inBeeld(s).opmerking} maxLength={120} placeholder="Opmerking (bv. 2 stuks)" onChange={(e) => wijzig(s, { opmerking: e.target.value })} />
              </div>
            ))}
          </div>
          <div className="flex justify-end"><Button type="submit" variant="primary" size="sm" bezig={bezig}>Vervaldata opslaan</Button></div>
        </Formulier>

        <section className="space-y-2">
          <CardHeader title="Open defecten" aside={<span className="text-xs font-medium text-slate-500">{defecten.length}</span>} />
          {defecten.length === 0 ? (
            <EmptyState compact variant="klaar" title="Niets open" message="Geen openstaande meldingen voor deze bus." />
          ) : (
            <ul className="divide-y divide-hairline-subtle rounded-2xl border border-hairline">
              {defecten.map((d) => (
                <li key={d.id} className="flex items-start gap-3 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-800"><span className="font-semibold">{WERKTYPE_LABEL[d.werktype]}</span> · {d.omschrijving}</p>
                    <p className="text-xs text-slate-500">{d.gemeldDoorNaam ?? 'onbekend'} · {formatRelatief(d.gemeldOp)}</p>
                  </div>
                  {d.foto && <DefectFotoKnop defect={d} onGewist={() => onDefectGewijzigd({ ...d, foto: false })} />}
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="space-y-2">
          <CardHeader title="Laatste werkprestaties" />
          {prestaties === null && werken.fout ? (
            <Foutkaart compact titel="Dit kon niet laden" boodschap={werken.fout} offline={!werken.online} onOpnieuw={werken.opnieuw} bezig={werken.laden} />
          ) : prestaties === null ? <SkeletonRow className="px-2 py-2" /> : prestaties.length === 0 ? (
            <EmptyState compact title="Nog geen werkprestaties" message="Wat de garage aan deze bus doet, verschijnt hier." />
          ) : (
            <ul className="divide-y divide-hairline-subtle rounded-2xl border border-hairline">
              {prestaties.map((w) => (
                <li key={w.id} className="flex items-start gap-3 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="text-sm text-slate-800"><span className="font-semibold">{w.werkcode}</span> · {w.omschrijving}</p>
                    <p className="text-xs text-slate-500">{formatDateHuman(w.datum)}{w.mecanicienNaam ? ` · ${w.mecanicienNaam}` : ''}</p>
                  </div>
                  <span className="shrink-0 text-sm font-semibold text-slate-700">{urenMetEenheid(w.werkuren)}</span>
                </li>
              ))}
            </ul>
          )}
        </section>
        <div className="flex justify-end"><SluitKnop onClose={onClose} variant="ghost">Sluiten</SluitKnop></div>
      </div>
      {melden && (
        <Suspense fallback={<ViewLoader />}>
          <LazyDefectMeldenModal open onClose={() => setMelden(false)} currentUser={currentUser} vasteBusId={voertuig.id} onGemeld={onDefectGemeld} />
        </Suspense>
      )}
    </Modal>
  );
}
