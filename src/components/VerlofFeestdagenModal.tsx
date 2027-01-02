import { useEffect, useMemo, useRef, useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { Modal, SluitKnop } from './Modal';
import { Formulier, focusDatumFout } from './Formulier';
import { Foutkaart, ModalHeader } from './ui';
import { Button, IconButton, MicroLabel, Badge } from './primitives';
import { Card } from './Card';
import { DateInput, Field, Input } from './Field';
import { useCollectieStaat } from '../app/collectieStaat';
import { apiFetch, apiJson } from '../lib/api';
import { verminderdeBeweging } from '../lib/motion';
import { notify } from '../lib/ui';
import { useVeldfouten, useVuil } from '../lib/formulier';
import { meldSchrijffout } from '../lib/fouten';
import { useOnline } from '../lib/useOnline';
import { formatShortDay } from '../lib/format';
import { feestdagenVanJaar } from '../lib/typedag';
import { sorteerExtraFeestdagen, verlofFeestdagenSchema } from '../../shared/schemas/verlofFeestdagen';
import type { ExtraFeestdag } from '../../shared/feestdagen';

/**
 * Feestdagen (verzoek Jarno 10-09). De wettelijke Belgische feestdagen
 * berekent de app zelf en tellen nooit als verlofdag; daaronder houdt de
 * beheerder extra vrije dagen bij (brugdag, bedrijfssluiting) die dezelfde
 * regel volgen. Alleen voor admins; de verloftelling rekent er meteen mee.
 *
 * Opslaan vervangt de hele lijst op de server. Het venster houdt daarom alleen
 * de eigen wijzigingen bij, leest bij elk openen opnieuw, en zet die
 * wijzigingen bij Opslaan op de lijst zoals ze dán is (01-01): met de lijst van
 * het begin van de sessie wiste het wat een ander intussen toevoegde.
 */
export function VerlofFeestdagenModal({ open, onClose, extra, onSaved }: {
  open: boolean;
  onClose: () => void;
  extra: ExtraFeestdag[];
  onSaved: (extra: ExtraFeestdag[]) => void;
}) {
  const [jaar, setJaar] = useState(new Date().getFullYear());
  const [erbij, setErbij] = useState<ExtraFeestdag[]>([]);
  const [eraf, setEraf] = useState<string[]>([]);
  const [nieuwDatum, setNieuwDatum] = useState('');
  const [nieuwNaam, setNieuwNaam] = useState('');
  const fouten = useVeldfouten();
  const [bezig, setBezig] = useState(false);
  const online = useOnline();
  const laadstaat = useCollectieStaat('feestdagen');
  // De lezing van dit openen. Lukte ze, dan blijft het formulier vrij tot het
  // sluiten: een latere verversing die mislukt, haalt niet weg wat er al staat.
  const [lezing, setLezing] = useState<'loopt' | 'klaar' | 'gelukt'>('loopt');
  if (lezing === 'klaar' && laadstaat.geslaagd && !laadstaat.mislukt) setLezing('gelukt');
  const opSlot = lezing !== 'gelukt' || bezig;

  /** De lijst van de server met de eigen wijzigingen erop. Koos een ander dezelfde dag, dan blijft die staan. */
  const metEigen = (server: ExtraFeestdag[], mijn = erbij) => sorteerExtraFeestdagen([...server.filter((d) => !eraf.includes(d.id)), ...mijn]);
  const lijst = metEigen(extra);

  // Onbewaarde invoer (tranche 3A). De waarden worden pas ná het openen
  // gezet; `geladen` telt dan op zodat de momentopname die waarden neemt.
  const [geladen, setGeladen] = useState(0);
  const { vuil } = useVuil({ erbij, eraf: extra.filter((d) => eraf.includes(d.id)).length, nieuwDatum, nieuwNaam }, open, geladen);

  // Alleen bij het openen, nooit bij een nieuwe `extra`: dat wiste wat er getypt was.
  useEffect(() => {
    if (!open) return;
    setErbij([]); setEraf([]); setNieuwDatum(''); setNieuwNaam(''); fouten.wis();
    setGeladen((n) => n + 1);
    setLezing('loopt');
    let ditOpenen = true;
    void laadstaat.opnieuw().then(() => { if (ditOpenen) setLezing('klaar'); });
    return () => { ditOpenen = false; };
  }, [open]);

  const wettelijk = useMemo(() => Object.entries(feestdagenVanJaar(jaar)).sort(([a], [b]) => a.localeCompare(b)), [jaar]);
  const extraDitJaar = lijst.filter((d) => d.datum.startsWith(`${jaar}-`)).sort((a, b) => a.datum.localeCompare(b.datum));
  const nieuweId = () => (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function' ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`);

  // Toevoegen is geen submit (Enter in Naam voegt toe, Opslaan bewaart de
  // lijst); de fouten staan wel bij het veld waar ze over gaan. Geeft de dag
  // terug, of null als ze niet mag.
  const toevoegRef = useRef<HTMLElement | null>(null);
  const voegToe = (): ExtraFeestdag | null => {
    if (focusDatumFout(toevoegRef.current)) return null;
    const f: Record<string, string> = {};
    if (!nieuwDatum) f.nieuwDatum = 'Kies een datum.';
    if (!nieuwNaam.trim()) f.nieuwNaam = 'Geef de dag een naam.';
    if (nieuwDatum && feestdagenVanJaar(Number(nieuwDatum.slice(0, 4)))[nieuwDatum]) f.nieuwDatum = 'Die dag is al een wettelijke feestdag.';
    else if (nieuwDatum && lijst.some((d) => d.datum === nieuwDatum)) f.nieuwDatum = 'Die dag staat al in de lijst.';
    if (Object.keys(f).length > 0) { fouten.zet(f); return null; }
    const dag = { id: nieuweId(), datum: nieuwDatum, naam: nieuwNaam.trim() };
    setErbij((cur) => [...cur, dag]);
    setNieuwDatum(''); setNieuwNaam(''); fouten.wis();
    return dag;
  };
  const verwijder = (id: string) => { setErbij((cur) => cur.filter((d) => d.id !== id)); setEraf((cur) => [...cur, id]); fouten.wis(); };
  // De lijst zelf heeft geen invoervelden: fouten daarover (van zod of de
  // server, bv. "extra.2.naam") zijn één melding boven de knoppen.
  const overig = Object.entries(fouten.fouten).filter(([k]) => k !== 'nieuwDatum' && k !== 'nieuwNaam').map(([, t]) => t);

  // Wat de laatste opslag meenam. Na Niet bewaren staat "Opnieuw proberen" nog in de melding, en
  // dan blijft alleen dit over. Anders bewaarde (of wiste) die knop ook wat er na de fout nog
  // gewijzigd werd en net weggegooid is (02-01).
  const meegenomen = useRef({ erbij, eraf });
  const nietBewaren = () => {
    const toen = meegenomen.current;
    setErbij((cur) => cur.filter((d) => toen.erbij.includes(d)));
    setEraf(toen.eraf);
    setNieuwDatum(''); setNieuwNaam('');
  };

  // Tijdens het bewaren staan de velden uit en valt de focus naar de pagina. Mislukt het, dan
  // gaat ze terug naar waar ze stond.
  const hadFocus = useRef<HTMLElement | null>(null);
  useEffect(() => {
    if (document.activeElement === document.body) hadFocus.current?.focus({ preventScroll: true });
  }, [bezig]);

  // "Opnieuw proberen" in de melding bewaart wat er dán in dit venster staat.
  // Ging het intussen dicht en weer open, dan doet die knop niets meer: hij zou
  // "opgeslagen" zeggen over een dag die er niet meer in staat. En een opslag
  // van daarvoor sluit dan het nieuwe venster niet.
  const nuRef = useRef({ geladen, opslaan: async () => {} });
  const opnieuw = () => { if (nuRef.current.geladen === geladen) void nuRef.current.opslaan(); };
  const opslaan = async () => {
    if (opSlot) return;
    // Wat er nog in de velden staat, gaat mee alsof er op Toevoegen gedrukt is (02-01): zonder die
    // knop verdween de dag, met "opgeslagen" in beeld. Mag ze niet, dan bewaart er niets.
    if (focusDatumFout(toevoegRef.current)) return;
    const getypt = nieuwDatum || nieuwNaam.trim() ? voegToe() : undefined;
    if (getypt === null) return;
    const mijn = getypt ? [...erbij, getypt] : erbij;
    meegenomen.current = { erbij: mijn, eraf };
    // De focus gaat eerst weg, want zolang ze in Datum staat wordt dat veld niet leeg. Na Enter stond
    // de dag dan in de lijst én in het veld, en elke volgende Opslaan weigerde ze (02-01).
    hadFocus.current = document.activeElement as HTMLElement | null;
    hadFocus.current?.blur();
    setBezig(true);
    try {
      const nu = await apiJson<{ extra?: ExtraFeestdag[] } | null>('/api/verlof/feestdagen');
      if (!Array.isArray(nu?.extra)) throw new Error('De extra vrije dagen konden niet geladen worden.');
      const data = fouten.controleer(verlofFeestdagenSchema, { extra: metEigen(nu.extra, mijn) });
      if (!data) return;
      const res = await apiFetch('/api/verlof/feestdagen', { method: 'PUT', body: JSON.stringify(data) });
      const antwoord: unknown = await res.json().catch(() => null);
      if (!res.ok) {
        if (res.status === 400 && fouten.vanServer(antwoord)) return;
        // Hele instelling in één PUT = idempotent: opnieuw proberen mag.
        meldSchrijffout('Opslaan', { status: res.status, message: (antwoord as { error?: string } | null)?.error }, opnieuw);
        return;
      }
      onSaved((antwoord as { extra: ExtraFeestdag[] }).extra);
      notify('Extra vrije dagen opgeslagen, de verloftelling rekent er meteen mee.', 'success');
      if (nuRef.current.geladen === geladen) onClose();
    } catch (err) {
      meldSchrijffout('Opslaan', err, opnieuw);
    } finally {
      setBezig(false);
    }
  };
  nuRef.current = { geladen, opslaan };

  return (
    <Modal open={open} onClose={onClose} vuil={vuil} onNietBewaren={nietBewaren} maxWidth="lg" className="flex max-h-overlay flex-col !overflow-hidden !p-0">
      <ModalHeader
        title="Feestdagen"
        description="Valt een feestdag in een verlofperiode, dan telt die dag niet als betaald verlof. De wettelijke feestdagen staan er al; voeg hieronder extra vrije dagen toe, zoals een brugdag."
        onClose={onClose}
      />
      {lezing === 'klaar' || (lezing === 'loopt' && !laadstaat.geslaagd) ? (
        <div className="p-8">
          {laadstaat.fout
            ? <Foutkaart boodschap="De extra vrije dagen konden niet laden. Je kan ze pas aanpassen als ze er staan." offline={!online} onOpnieuw={laadstaat.opnieuw} bezig={laadstaat.bezig} />
            : <p role="status" className="text-sm text-slate-500">De extra vrije dagen laden nog.</p>}
        </div>
      ) : <Formulier onVerstuur={opslaan} noValidate className="flex-1 space-y-6 overflow-y-auto p-8">
        <div className="flex items-center justify-between gap-3">
          <MicroLabel>Jaar</MicroLabel>
          <div className="flex items-center gap-1">
            <Button variant="secondary" size="sm" onClick={() => setJaar((j) => j - 1)} aria-label="Vorig jaar">‹</Button>
            <span className="min-w-14 text-center text-sm font-semibold text-slate-800">{jaar}</span>
            <Button variant="secondary" size="sm" onClick={() => setJaar((j) => j + 1)} aria-label="Volgend jaar">›</Button>
          </div>
        </div>

        <div className="space-y-2">
          <MicroLabel className="text-slate-500">Wettelijke feestdagen {jaar}</MicroLabel>
          <Card padding="none" className="divide-y divide-hairline-subtle">
            {wettelijk.map(([datum, naam]) => (
              <div key={datum} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                <span className="font-medium text-slate-700">{naam}</span>
                <span className="text-xs text-slate-500">{formatShortDay(datum)}</span>
              </div>
            ))}
          </Card>
        </div>

        <div className="space-y-3">
          <div className="flex items-center justify-between gap-3">
            <MicroLabel className="text-slate-500">Extra vrije dagen {jaar}</MicroLabel>
            {/* Pas na een seconde, dan is een gewone lezing al klaar en flitst er niets. Bij verminderde beweging wacht die klasse niet: dan staat er niets. */}
            {lezing === 'loopt' && !verminderdeBeweging() && <span className="fade-in-traag text-xs text-slate-500" style={{ animationDelay: '1s' }}>Laden…</span>}
          </div>
          {extraDitJaar.length === 0 ? (
            <Card tone="muted" padding="sm" className="text-sm text-slate-500">Nog geen extra vrije dagen in {jaar}.</Card>
          ) : (
            <Card padding="none" className="divide-y divide-hairline-subtle">
              {extraDitJaar.map((d) => (
                <div key={d.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
                  <span className="flex min-w-0 items-center gap-2">
                    <span className="truncate font-medium text-slate-700">{d.naam}</span>
                    <Badge tone="oker" stil>extra</Badge>
                  </span>
                  <span className="flex items-center gap-2">
                    <span className="text-xs text-slate-500">{formatShortDay(d.datum)}</span>
                    <IconButton label={`${d.naam} verwijderen`} size="sm" variant="danger" disabled={opSlot} onClick={() => verwijder(d.id)}>
                      <Trash2 size={14} />
                    </IconButton>
                  </span>
                </div>
              ))}
            </Card>
          )}
          <Card ref={toevoegRef} padding="sm" className="grid grid-cols-1 gap-3 sm:grid-cols-[10rem_minmax(0,1fr)_auto] sm:items-end">
            {/* De fout gaat al weg bij het typen. Het datumveld geeft pas iets door bij het verlaten, en dat
                is het indrukken van de muis op een knop: de regel verdween dan, de knop schoof weg en de
                klik ging verloren (02-01). */}
            <div onChange={() => fouten.wisVeld('nieuwDatum')}>
              <Field label="Datum" error={fouten.fouten.nieuwDatum}>
                <DateInput value={nieuwDatum} disabled={opSlot} onChange={(v) => { setNieuwDatum(v); fouten.wisVeld('nieuwDatum'); }} />
              </Field>
            </div>
            <Field label="Naam" error={fouten.fouten.nieuwNaam}>
              <Input value={nieuwNaam} placeholder="Brugdag" disabled={opSlot} onChange={(e) => { setNieuwNaam(e.target.value); fouten.wisVeld('nieuwNaam'); }} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); voegToe(); } }} />
            </Field>
            <Button variant="secondary" icon={<Plus size={14} />} disabled={opSlot} onClick={voegToe}>Toevoegen</Button>
          </Card>
        </div>

        {overig.length > 0 && (
          // tabIndex 0: zo vindt focusEersteFout de melding, er is geen veld om naar te springen.
          <div data-fout="" role="alert" className="text-xs font-medium text-red-700">
            <div tabIndex={0} className="rounded-md outline-offset-2">{overig.map((t) => <p key={t}>{t}</p>)}</div>
          </div>
        )}

        <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <SluitKnop onClose={onClose} variant="secondary" size="lg" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" size="lg" bezig={bezig} disabled={opSlot}>Opslaan</Button>
        </div>
      </Formulier>}
    </Modal>
  );
}
