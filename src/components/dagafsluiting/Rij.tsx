import { useEffect, useRef, useState } from 'react';
import { Trash2 } from 'lucide-react';
import { QUAL_VLAGGEN, QUAL_VLAG_LABEL, OPMERKING_MAX, loonCodeSleutel, type QualVlag } from '../../../shared/loon';
import { cn } from '../../lib/ui';
import type { bewaarRij, DagPrestatie, LoonCode } from '../../lib/loon';
import { useAutosaveCel } from '../../lib/autosave';
import { AutosaveFout, AutosaveTeken } from '../AutosaveStatus';
import { Avatar } from '../Avatar';
import { Input, Select } from '../Field';
import { Badge, Button, IconButton, Switch } from '../primitives';
import { Td } from '../TabelBasis';
import { AnkerPopover } from '../AnkerPopover';
import { useDropdown } from '../useDropdown';
import { Checkbox } from '../Table';

export type RijBody = Parameters<typeof bewaarRij>[2];

/** Eén minutencel: heel getal of leeg (= 0), anders een fout bij de cel. */
function MinutenCel({ r, veld, afgesloten, bewaar, onBewaard }: {
  r: DagPrestatie; veld: 'overmin' | 'overminNacht' | 'overminExtra'; afgesloten: boolean;
  bewaar: (body: RijBody) => Promise<DagPrestatie>; onBewaard: (p: DagPrestatie) => void;
}) {
  const label = veld === 'overmin' ? 'Overminuten' : veld === 'overminNacht' ? 'Overminuten nacht' : 'Overminuten extra opdracht';
  const cel = useAutosaveCel<string, DagPrestatie>({
    actie: `${label} van ${r.naam ?? 'deze chauffeur'} bewaren`,
    bewaar: (tekst) => bewaar({ [veld]: tekst === '' ? 0 : Number(tekst) }),
    opGelukt: onBewaard,
  });
  const foutId = `${r.id}-${veld}-fout`;
  return (
    <div className="inline-flex flex-col items-end">
      <div className="inline-flex items-center gap-1">
        <AutosaveTeken staat={cel.staat} />
        <Input
          aria-label={label}
          inputMode="numeric"
          defaultValue={r[veld] || ''}
          disabled={afgesloten}
          invalid={cel.staat.status === 'fout'}
          aria-describedby={cel.staat.status === 'fout' ? foutId : undefined}
          className="w-16 px-2 py-1 text-right text-sm"
          onBlur={(e) => {
            const tekst = e.target.value.trim();
            const n = tekst === '' ? 0 : Number(tekst);
            if (!Number.isInteger(n)) { cel.ongeldig(tekst, 'Vul een heel aantal minuten in.'); return; }
            cel.verander(tekst, String(r[veld]), (a, b) => Number(a || 0) === Number(b || 0));
          }}
        />
      </div>
      <AutosaveFout staat={cel.staat} id={foutId} />
    </div>
  );
}

/**
 * De chauffeur blijft links staan terwijl de rest eronderdoor schuift
 * (zelfde opaak vlak als RapportTabel); op de telefoon is het de kop van
 * de kaart.
 */
export const VASTE_KOLOM = 'md:sticky md:left-0 md:z-sticky md:bg-paper';

/**
 * Opmaak van één rij als kaart onder md: de `tr` wordt een raster van zes
 * kolommen, elke cel een blok met een kopje (KaartKop); vanaf md blijft het
 * een gewone tabelrij. Zelfde elementen, zelfde cellen, alleen CSS.
 */
const KAART = {
  rij: 'max-md:grid max-md:grid-cols-6 max-md:gap-x-3 max-md:gap-y-3 max-md:border-b-0 max-md:px-4 max-md:py-4',
  cel: 'max-md:block max-md:px-0 max-md:py-0',
  getal: 'max-md:col-span-2 max-md:text-left',
};

/** Kopje boven een cel in de kaart op de telefoon; vanaf md staat de kolomkop er al boven. */
function KaartKop({ children }: { children: string }) {
  return <span className="mb-1 block text-label text-slate-500 md:hidden">{children}</span>;
}

/**
 * Eén rij van de Dagadministratie: wat een chauffeur die dag werkelijk reed. Elke cel bewaart
 * zichzelf (src/lib/autosave.ts); het scherm geeft het schrijven naar de juiste dag mee als `bewaar`.
 */
export function Rij({ r, afgesloten, afwijkend, dienstCodes, variaCodes, codeMap, bewaar, onBewaard, onVerwijder }: {
  r: DagPrestatie; afgesloten: boolean; afwijkend: boolean; dienstCodes: LoonCode[]; variaCodes: LoonCode[]; codeMap: Map<string, LoonCode>;
  bewaar: (body: RijBody) => Promise<DagPrestatie>; onBewaard: (p: DagPrestatie) => void; onVerwijder: () => void;
}) {
  const [opmerking, setOpmerking] = useState(r.opmerking ?? '');
  const { open: vlaggenOpen, setOpen: setVlaggenOpen, wortel: vlaggenWortel, vlak: vlaggenVlak } = useDropdown();
  const vlaggenKnop = useRef<HTMLButtonElement>(null);
  const vlaggenId = `${r.id}-vlaggen`;
  useEffect(() => { setOpmerking(r.opmerking ?? ''); }, [r.opmerking]);
  const naam = r.naam ?? 'deze chauffeur';
  const codeCel = useAutosaveCel<string, DagPrestatie>({ actie: `Gereden code van ${naam} bewaren`, bewaar: (v) => bewaar({ geredenCode: v || null }), opGelukt: onBewaard });
  const premieCel = useAutosaveCel<boolean, DagPrestatie>({ actie: `Premie van ${naam} bewaren`, bewaar: (v) => bewaar({ onvPremie: v }), opGelukt: onBewaard });
  // De vlaggen als één set: twee snelle vinkjes na elkaar sturen elk de
  // volledige set zoals je ze ziet, zodat de tweede de eerste niet wist.
  const vlagCel = useAutosaveCel<Record<QualVlag, boolean>, DagPrestatie>({ actie: `Kwaliteitsvlaggen van ${naam} bewaren`, bewaar: (v) => bewaar(v), opGelukt: onBewaard });
  const opmerkingCel = useAutosaveCel<string | null, DagPrestatie>({ actie: `Opmerking van ${naam} bewaren`, bewaar: (v) => bewaar({ opmerking: v }), opGelukt: onBewaard });
  const sleutel = loonCodeSleutel(r.geredenCode);
  // Tijdens het bewaren en na een mislukte save toont de cel wat je koos.
  const gekozenCode = codeCel.toon(sleutel);
  const onbekend = Boolean(sleutel) && !codeMap.has(sleutel);
  const serverVlaggen = Object.fromEntries(QUAL_VLAGGEN.map((k) => [k, r[k]])) as Record<QualVlag, boolean>;
  const vlaggen = vlagCel.toon(serverVlaggen);
  const zelfdeVlaggen = (a: Record<QualVlag, boolean>, b: Record<QualVlag, boolean>) => QUAL_VLAGGEN.every((k) => a[k] === b[k]);
  const actieveVlaggen = QUAL_VLAGGEN.filter((k) => vlaggen[k]);
  const cellen = { geredenCode: `${r.id}-code-fout`, premie: `${r.id}-premie-fout`, vlaggen: `${r.id}-vlaggen-fout`, opmerking: `${r.id}-opmerking-fout` };
  const celProps = { r, afgesloten, bewaar, onBewaard };
  return (
    // align-middle: invoervelden, schakelaar en knop staan op één lijn met de
    // naam (align-top zette ze telkens een paar pixels anders).
    <tr className={cn('border-b border-hairline-subtle last:border-b-0 align-middle', KAART.rij)}>
      {/* Naam op één regel: de kolom was zo smal dat "Dimitri Van Hecke" over drie regels brak. */}
      <Td className={cn(VASTE_KOLOM, KAART.cel, 'md:whitespace-nowrap', 'max-md:col-span-5 max-md:-order-2')}>
        <span className="inline-flex items-center gap-2 text-sm font-semibold text-slate-800"><Avatar naam={r.naam ?? '?'} size="sm" />{r.naam}{r.volgnr > 1 && <Badge tone="slate" stil className="whitespace-nowrap">rij {r.volgnr}</Badge>}</span>
      </Td>
      <Td nowrap className={cn('text-slate-500', KAART.cel, 'max-md:col-span-2')}><KaartKop>Planning</KaartKop>{r.planningCode ? (codeMap.get(loonCodeSleutel(r.planningCode))?.codeWeergave ?? r.planningCode) : '—'}</Td>
      <Td className={cn(KAART.cel, 'md:whitespace-nowrap', 'max-md:col-span-4')}>
        <KaartKop>Gereden</KaartKop>
        <div className="flex items-center gap-1.5">
          <Select
            aria-label={`Gereden code van ${r.naam}`}
            value={gekozenCode}
            disabled={afgesloten}
            invalid={onbekend || codeCel.staat.status === 'fout'}
            aria-describedby={codeCel.staat.status === 'fout' ? cellen.geredenCode : undefined}
            // Vaste breedte vanaf md: met min-w-0 kromp de keuzelijst naast
            // het afwijkt-label tot een lege strook.
            className={cn('min-w-0 px-2 py-1 text-sm max-md:flex-1 md:w-40 md:shrink-0', afwijkend && 'font-semibold')}
            onChange={(e) => codeCel.verander(e.target.value, sleutel)}
          >
            <option value="">— geen —</option>
            {onbekend && <option value={sleutel}>{r.geredenCode} (onbekend)</option>}
            <optgroup label="Diensten">{dienstCodes.map((c) => <option key={c.code} value={c.code}>{c.codeWeergave}</option>)}</optgroup>
            <optgroup label="Afwezig / ander">{variaCodes.map((c) => <option key={c.code} value={c.code}>{c.codeWeergave}{c.omschrijving ? ` · ${c.omschrijving}` : ''}</option>)}</optgroup>
          </Select>
          <AutosaveTeken staat={codeCel.staat} />
        </div>
        {/* Afwijken van de planning is informatie, geen fout: info-toon, geen goud (tranche 3B.2).
            Onder de keuzelijst i.p.v. ernaast: naast elkaar maakten ze de
            kolom voor elke rij ±90 px breder. */}
        {afwijkend && <Badge tone="blue" stil dot className="mt-1 whitespace-nowrap">afwijkt</Badge>}
        <AutosaveFout staat={codeCel.staat} id={cellen.geredenCode} />
      </Td>
      <Td num className={cn(KAART.cel, KAART.getal)}><KaartKop>Over</KaartKop><MinutenCel veld="overmin" {...celProps} /></Td>
      <Td num className={cn(KAART.cel, KAART.getal)}><KaartKop>Nacht</KaartKop><MinutenCel veld="overminNacht" {...celProps} /></Td>
      <Td num className={cn(KAART.cel, KAART.getal)}><KaartKop>Extra</KaartKop><MinutenCel veld="overminExtra" {...celProps} /></Td>
      <Td className={cn(KAART.cel, 'max-md:col-span-2')}>
        <KaartKop>Premie</KaartKop>
        <div className="inline-flex items-center gap-1">
          <Switch checked={premieCel.toon(r.onvPremie)} disabled={afgesloten} label={`Premie voor ${r.naam}`} onChange={(v) => premieCel.verander(v, r.onvPremie)} />
          <AutosaveTeken staat={premieCel.staat} />
        </div>
        <AutosaveFout staat={premieCel.staat} id={cellen.premie} />
      </Td>
      <Td className={cn(KAART.cel, 'max-md:col-span-4')}>
        <KaartKop>Kwaliteit</KaartKop>
        <div className="relative inline-flex items-center gap-1" ref={vlaggenWortel}>
          <Button ref={vlaggenKnop} variant={actieveVlaggen.length ? 'warning' : 'ghost'} size="sm" onClick={() => setVlaggenOpen((v) => !v)} aria-haspopup="dialog" aria-expanded={vlaggenOpen} aria-controls={vlaggenOpen ? vlaggenId : undefined} aria-label={`Kwaliteitsvlaggen van ${naam}: ${actieveVlaggen.length ? `${actieveVlaggen.length} vlag${actieveVlaggen.length === 1 ? '' : 'gen'}` : 'geen'}`} aria-describedby={vlagCel.staat.status === 'fout' ? cellen.vlaggen : undefined} disabled={afgesloten && actieveVlaggen.length === 0}>
            {actieveVlaggen.length ? `${actieveVlaggen.length} vlag${actieveVlaggen.length === 1 ? '' : 'gen'}` : 'Geen'}
          </Button>
          <AutosaveTeken staat={vlagCel.staat} />
          {/* Geankerd (portal + fixed): de tabel schuift in haar kader, een
              absoluut vlak werd op de onderste rijen afgeknipt. */}
          <AnkerPopover open={vlaggenOpen} id={vlaggenId} label={`Kwaliteitsvlaggen van ${naam}`} align="left" breedte="md" anker={vlaggenKnop} vlakRef={vlaggenVlak} onSluit={() => setVlaggenOpen(false)}>
              {QUAL_VLAGGEN.map((k: QualVlag) => (
                <div key={k} className="flex min-h-9 items-center gap-1 rounded-lg pr-2 text-sm hover:bg-surface-soft-hover">
                  <Checkbox
                    id={`${r.id}-vlag-${k}`}
                    label={QUAL_VLAG_LABEL[k]}
                    checked={vlaggen[k]}
                    disabled={afgesloten}
                    onChange={(aan) => vlagCel.verander({ ...vlaggen, [k]: aan }, serverVlaggen, zelfdeVlaggen)}
                  />
                  <label htmlFor={`${r.id}-vlag-${k}`} className={cn('flex-1 py-1', afgesloten ? 'cursor-default' : 'cursor-pointer')}>{QUAL_VLAG_LABEL[k]}</label>
                </div>
              ))}
            <div className="mt-1 flex justify-end"><Button variant="ghost" size="sm" onClick={() => setVlaggenOpen(false)}>Sluiten</Button></div>
          </AnkerPopover>
        </div>
        <AutosaveFout staat={vlagCel.staat} id={cellen.vlaggen} />
      </Td>
      <Td className={cn(KAART.cel, 'max-md:col-span-6')}>
        <KaartKop>Opmerking</KaartKop>
        <div className="inline-flex items-center gap-1 max-md:flex">
          <Input
            aria-label={`Opmerking voor ${r.naam}`}
            value={opmerking}
            disabled={afgesloten}
            maxLength={OPMERKING_MAX}
            invalid={opmerkingCel.staat.status === 'fout'}
            aria-describedby={opmerkingCel.staat.status === 'fout' ? cellen.opmerking : undefined}
            className="w-44 px-2 py-1 text-sm max-md:w-full max-md:flex-1"
            onChange={(e) => setOpmerking(e.target.value)}
            onBlur={() => {
              opmerkingCel.verander(opmerking.trim() || null, r.opmerking ?? null);
            }}
          />
          <AutosaveTeken staat={opmerkingCel.staat} />
        </div>
        <AutosaveFout staat={opmerkingCel.staat} id={cellen.opmerking} />
      </Td>
      {!afgesloten && (
        <Td className={cn('text-right', KAART.cel, 'max-md:col-span-1 max-md:-order-1 max-md:empty:hidden')}>
          {r.volgnr > 1 && <IconButton label="Rij verwijderen" size="sm" onClick={onVerwijder}><Trash2 size={16} /></IconButton>}
        </Td>
      )}
    </tr>
  );
}
