import { useEffect, useMemo, useRef, useState } from 'react';
import { Wrench } from 'lucide-react';
import { isStaf, type User } from '../types';
import { isTechnieker } from '../../shared/toegang';
import { WERKTYPES, WERKTYPE_LABEL, DEFECT_OMSCHRIJVING_MAX, VOERTUIG_CATEGORIEEN, VOERTUIG_CATEGORIE_MEERVOUD, voertuigNaam, type Werktype } from '../../shared/techniek';
import { DEFECT_STATUS } from '../../shared/status';
import { defectMeldingBodySchema } from '../../shared/schemas/techniek';
import { useVeldfouten, useVuil } from '../lib/formulier';
import { meldSchrijffout } from '../lib/fouten';
import { notify } from '../lib/ui';
import { formatDateHuman } from '../lib/format';
import { laadVoertuigenKort, meldDefect, TechniekFout, type Defect, type VehicleKort } from '../lib/techniek';
import { bewaarConcept, leesConcept, wisConcept } from '../lib/defectConcept';
import { fotoKanNogMee, laadMijnDefecten, redenFotoBleef, stuurDefectFoto } from '../lib/defectFotoSturen';
import { verkleinFoto, type VerkleindeFoto } from '../lib/fotoVerkleinen';
import { Callout } from './Callout';
import { FotoVeld } from './FotoVeld';
import { Modal, SluitKnop } from './Modal';
import { ModalHeader } from './ui';
import { Field, Select, Textarea } from './Field';
import { Formulier } from './Formulier';
import { Button, FilterChip, StatusBadge } from './primitives';

/**
 * "Defect melden": de chauffeur (of technieker) meldt een probleem aan een
 * bus, dat meteen in de gele boek van de garage verschijnt (fase A Access-
 * migratie, 13-09). Lazy geladen vanuit Mijn dag en het dashboard: pas bij de
 * klik komt deze chunk (mét zod-schema) binnen, de chauffeursschermen zelf
 * blijven licht. Onderaan de laatste eigen meldingen met hun status, zodat
 * niemand tweemaal hetzelfde meldt.
 *
 * Sinds 30-12 mag er een foto bij, als de server ze kan bewaren. De melding
 * vertrekt altijd eerst, precies zoals zonder foto; de foto volgt apart. Lukt
 * die niet, dan zegt het venster dat de melding binnen is en kan alleen de foto
 * opnieuw, zolang dat nog iets kan veranderen: zo gaat er geen melding verloren
 * en komt er geen dubbele.
 */
export function DefectMeldenModal({
  open,
  onClose: sluitVenster,
  currentUser,
  onGemeld,
  vasteBusId,
}: {
  open: boolean;
  onClose: () => void;
  currentUser: User;
  /** Na een geslaagde melding (bv. lijst verversen in de gele boek), en nog eens
   *  met dezelfde melding zodra de foto erbij hangt. */
  onGemeld?: (defect: Defect) => void;
  /** Bus al gekozen (vanuit het voertuigdetail). */
  vasteBusId?: string;
}) {
  const [bussen, setBussen] = useState<VehicleKort[]>([]);
  const [eigen, setEigen] = useState<Defect[]>([]);
  const [laden, setLaden] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [vehicleId, setVehicleId] = useState(vasteBusId ?? '');
  const [werktype, setWerktype] = useState<Werktype>('T');
  const [omschrijving, setOmschrijving] = useState('');
  const [fotoKan, setFotoKan] = useState(false);
  const [foto, setFoto] = useState<(VerkleindeFoto & { url: string }) | null>(null);
  const [fotoBezig, setFotoBezig] = useState(false);
  const [fotoFout, setFotoFout] = useState<string>();
  /** De melding is binnen, met waarom de foto nog niet mee is (undefined = onderweg)
   *  en of opnieuw sturen nog kan helpen. */
  const [gemeld, setGemeld] = useState<{ defect: Defect; reden?: string; kanNog?: boolean } | null>(null);
  const [teruggezet, setTeruggezet] = useState(false);
  const fouten = useVeldfouten();
  const { vuil } = useVuil({ vehicleId, werktype, omschrijving, foto: foto?.url ?? '' }, open && !gemeld);

  // Vanaf de eerste keer dat de camera opent houdt het toestel de tekst bij,
  // ook wat er daarna nog bijgetypt wordt (src/lib/defectConcept.ts).
  const houdBij = useRef(false);
  const bewaarTekst = () => { houdBij.current = true; bewaarConcept(currentUser.id, { vehicleId, werktype, omschrijving }); };
  useEffect(() => { if (houdBij.current) bewaarConcept(currentUser.id, { vehicleId, werktype, omschrijving }); }, [currentUser.id, vehicleId, werktype, omschrijving]);
  const vergeetTekst = () => { houdBij.current = false; wisConcept(); };
  const onClose = () => { vergeetTekst(); sluitVenster(); };

  // Staat het venster nog open als de foto aankomt of mislukt? Wie het intussen
  // sloot, krijgt het nieuws in een melding onderaan.
  const dicht = useRef(false);
  const fotoUrl = useRef<string | undefined>(undefined);
  useEffect(() => {
    dicht.current = false;
    return () => { dicht.current = true; if (fotoUrl.current) URL.revokeObjectURL(fotoUrl.current); };
  }, []);
  const zetFoto = (nieuw: VerkleindeFoto | null) => {
    if (fotoUrl.current) URL.revokeObjectURL(fotoUrl.current);
    fotoUrl.current = nieuw ? URL.createObjectURL(nieuw.klein) : undefined;
    setFoto(nieuw && fotoUrl.current ? { ...nieuw, url: fotoUrl.current } : null);
  };

  const kiesFoto = async (bestand: File) => {
    setFotoFout(undefined);
    setFotoBezig(true);
    try {
      const klaar = await verkleinFoto(bestand);
      if (!dicht.current) zetFoto(klaar);
    } catch {
      setFotoFout('Deze foto lukt niet. Kies een andere, of meld zonder foto.');
    } finally {
      setFotoBezig(false);
    }
  };

  /** De foto naar een melding die al binnen is. Geeft terug of ze erbij hangt. */
  const stuurFoto = async (defect: Defect, beelden: VerkleindeFoto): Promise<boolean> => {
    try {
      await stuurDefectFoto(defect.id, beelden);
      onGemeld?.({ ...defect, foto: true });
      return true;
    } catch (err) {
      const reden = redenFotoBleef(err);
      const kanNog = fotoKanNogMee(err);
      if (!dicht.current) setGemeld({ defect, reden, kanNog });
      else if (kanNog) meldSchrijffout('De foto sturen', err, () => void stuurFoto(defect, beelden).then((ok) => { if (ok) notify('De foto staat bij je melding.', 'success'); }));
      // Niet via meldSchrijffout: die zet achter een 400 of 413 "probeer het opnieuw".
      else notify(`Je melding is binnen, maar de foto kon niet mee. ${reden}`, 'error');
      return false;
    }
  };

  const fotoOpnieuw = async () => {
    if (!gemeld || !foto || bezig) return;
    setBezig(true);
    const gelukt = await stuurFoto(gemeld.defect, foto);
    setBezig(false);
    if (!gelukt) return;
    notify('De foto staat bij je melding.', 'success');
    if (!dicht.current) onClose();
  };

  useEffect(() => {
    if (!open) return;
    fouten.wis();
    // De app herlaadde terwijl de camera open was: zet de tekst terug. Niet als
    // het venster nu voor een andere bus opengaat.
    const vorige = leesConcept(currentUser.id);
    if (vorige && (!vasteBusId || vorige.vehicleId === vasteBusId)) {
      setVehicleId(vorige.vehicleId);
      setWerktype(WERKTYPES.find((t) => t === vorige.werktype) ?? 'T');
      setOmschrijving(vorige.omschrijving);
      setTeruggezet(true);
      houdBij.current = true;
    }
    setLaden(true);
    void Promise.all([laadVoertuigenKort(), laadMijnDefecten()])
      .then(([v, d]) => { setBussen(v); setEigen(d.lijst); setFotoKan(d.foto); })
      .catch((err) => meldSchrijffout('Bussen laden', err))
      .finally(() => setLaden(false));
  }, [open]);

  useEffect(() => { if (vasteBusId) setVehicleId(vasteBusId); }, [vasteBusId]);

  // Per categorie (bussen eerst, die meldt een chauffeur het vaakst), binnen een
  // categorie lijnbussen vóór schoolbussen en dan op kort nummer. De keuzelijst
  // toont alleen het busnummer zoals het op de bus staat (Jarno 13-09): geen
  // nummerplaat of andere gegevens voor chauffeurs.
  // Privéwagens zijn er alleen voor de garage (technieker/staf, ook een
  // chauffeur met "Ook technieker"): een chauffeur krijgt ze niet te zien
  // (Jarno 14-09; de server filtert ze ook al uit /api/vehicles en weigert de melding).
  const magPrivewagen = isTechnieker(currentUser) || isStaf(currentUser.role);
  const groepen = useMemo(() => {
    const rang = (v: VehicleKort) => (v.type === 'lijnbus' ? 0 : v.type === 'schoolbus' ? 1 : 2);
    const gesorteerd = [...bussen]
      .filter((v) => magPrivewagen || v.categorie !== 'privewagen')
      .sort((a, b) => rang(a) - rang(b) || (a.kortNr ?? 99999) - (b.kortNr ?? 99999) || a.busnr.localeCompare(b.busnr, 'nl'));
    return VOERTUIG_CATEGORIEEN.map((c) => ({ categorie: c, label: VOERTUIG_CATEGORIE_MEERVOUD[c], items: gesorteerd.filter((v) => (v.categorie ?? 'bus') === c) })).filter((g) => g.items.length > 0);
  }, [bussen, magPrivewagen]);

  const verstuur = async () => {
    if (bezig || fotoBezig) return;
    const data = fouten.controleer(defectMeldingBodySchema, { vehicleId, werktype, omschrijving });
    if (!data) return;
    setBezig(true);
    try {
      const d = await meldDefect(data);
      // Vanaf hier staat de melding er: nooit meer opnieuw melden, en de
      // bewaarde tekst mag niet terugkomen.
      vergeetTekst();
      if (foto) setGemeld({ defect: d });
      onGemeld?.(d);
      if (foto && !(await stuurFoto(d, foto))) return;
      notify('Gemeld, de garage ziet het in de gele boek.', 'success');
      setOmschrijving('');
      fouten.wis();
      if (!dicht.current) onClose();
    } catch (err) {
      // Veldfouten horen bij het veld; alles daarbuiten is één toast met een
      // vervolgstap. Geen "Opnieuw proberen"-knop: een melding aanmaken is
      // niet idempotent, de knop Melden staat er nog.
      if (err instanceof TechniekFout && err.veldfouten) fouten.zet(err.veldfouten);
      else meldSchrijffout('Melden', err);
    } finally {
      setBezig(false);
    }
  };

  return (
    <Modal open={open} onClose={onClose} vuil={vuil} maxWidth="md" ariaLabel="Defect melden" className="!p-0 flex flex-col">
      <ModalHeader
        title="Defect melden"
        description="Wat is er mis met de bus? De garage ziet je melding meteen."
        leading={<span className="inline-flex h-9 w-9 items-center justify-center rounded-xl bg-surface-muted text-slate-700"><Wrench size={18} /></span>}
        onClose={onClose}
      />
      {gemeld?.reden ? (
        <div className="space-y-4 p-6 md:p-7">
          <Callout tone="success" role="status" title="Je melding is binnen">De garage ziet ze al in de gele boek, je hoeft niets opnieuw te melden.</Callout>
          <div className="flex items-center gap-3 rounded-2xl border border-hairline p-2.5">
            {foto && <img src={foto.url} alt="De gekozen foto" className="h-20 w-20 shrink-0 rounded-xl object-cover ring-1 ring-hairline" />}
            <div role="status" className="min-w-0 flex-1">
              <p className="text-body-sm font-semibold text-slate-800">De foto kon niet mee</p>
              <p className="mt-0.5 text-xs text-slate-500">{gemeld.reden}</p>
            </div>
          </div>
          <div className="flex gap-3 pt-1">
            {gemeld.kanNog ? (
              <>
                <Button variant="ghost" className="flex-1" onClick={onClose}>Sluiten</Button>
                <Button variant="primary" className="flex-1" bezig={bezig} onClick={() => void fotoOpnieuw()}>Opnieuw sturen</Button>
              </>
            ) : (
              // Een eigen key, dus een nieuwe knop: zo neemt ze de focus over van Opnieuw sturen, dat verdwijnt.
              <Button key="alleen" autoFocus className="flex-1" onClick={onClose}>Sluiten</Button>
            )}
          </div>
        </div>
      ) : (
      <Formulier onVerstuur={verstuur} noValidate className="space-y-4 p-6 md:p-7">
        {teruggezet && <Callout compact role="status">Je tekst van daarnet staat er nog. Een foto kies je opnieuw.</Callout>}
        <Field label="Bus" required error={fouten.fouten.vehicleId}>
          <Select value={vehicleId} disabled={laden || Boolean(vasteBusId)} onChange={(e) => { setVehicleId(e.target.value); fouten.wisVeld('vehicleId'); }}>
            <option value="">{laden ? 'Bussen laden…' : 'Kies een bus'}</option>
            {groepen.length === 1
              ? groepen[0].items.map((v) => <option key={v.id} value={v.id}>{v.busnr}</option>)
              : groepen.map((g) => (
                <optgroup key={g.categorie} label={g.label}>
                  {g.items.map((v) => <option key={v.id} value={v.id}>{v.busnr}</option>)}
                </optgroup>
              ))}
          </Select>
        </Field>
        <Field label="Soort" error={fouten.fouten.werktype}>
          <div className="flex flex-wrap gap-2" role="group" aria-label="Soort">
            {WERKTYPES.map((t) => (
              <FilterChip key={t} active={werktype === t} onClick={() => setWerktype(t)}>{WERKTYPE_LABEL[t]}</FilterChip>
            ))}
          </div>
        </Field>
        <Field label="Wat is er mis?" required error={fouten.fouten.omschrijving} hint={`${omschrijving.length} / ${DEFECT_OMSCHRIJVING_MAX}`}>
          <Textarea
            value={omschrijving}
            rows={4}
            maxLength={DEFECT_OMSCHRIJVING_MAX}
            placeholder="Bijvoorbeeld: bel doet het niet, deur 2 sluit traag, schade rechts achter…"
            onChange={(e) => { setOmschrijving(e.target.value); fouten.wisVeld('omschrijving'); }}
          />
        </Field>
        {fotoKan && <FotoVeld url={foto?.url ?? null} bezig={fotoBezig} fout={fotoFout} onOpen={bewaarTekst} onKies={(f) => void kiesFoto(f)} onWeg={() => { setFotoFout(undefined); zetFoto(null); }} />}
        {eigen.length > 0 && (
          <div>
            <p className="text-micro mb-2">Jouw laatste meldingen</p>
            <ul className="divide-y divide-hairline-subtle rounded-2xl border border-hairline">
              {eigen.map((d) => (
                <li key={d.id} className="flex items-start gap-3 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-semibold text-slate-800">{voertuigNaam(d)} <span className="font-medium text-slate-500">· {WERKTYPE_LABEL[d.werktype]}</span></p>
                    <p className="truncate text-xs text-slate-500">{d.omschrijving}</p>
                    <p className="text-xs text-slate-500">{formatDateHuman(d.gemeldOp)}</p>
                  </div>
                  <StatusBadge status={d.status} map={DEFECT_STATUS} stil={d.status !== 'open'} className="shrink-0" />
                </li>
              ))}
            </ul>
          </div>
        )}
        <div className="flex gap-3 pt-1">
          <SluitKnop onClose={onClose} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" bezig={bezig} disabled={laden || fotoBezig}>Melden</Button>
        </div>
      </Formulier>
      )}
    </Modal>
  );
}
