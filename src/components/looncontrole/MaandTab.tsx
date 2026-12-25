import { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Coins, Download, FileSpreadsheet } from 'lucide-react';
import { DAG_STATUS, dagOpenStatus } from '../../../shared/status';
import { cn, downloadBlob, notify } from '../../lib/ui';
import { apiFetch } from '../../lib/api';
import { useZelfLadend } from '../../lib/zelfLadend';
import { MaandNavigatie } from '../MaandNavigatie';
import { aantal, formatShortDay, MONTH_NAMES, WEEKDAY_SHORT_MON } from '../../lib/format';
import { bewaarInstellingen, dagenInMaand, laadExportControle, laadInstellingen, laadMaand, LoonFout, schuifMaand, vandaagIso, type DagTelling, type ExportControle, type LoonInstellingen } from '../../lib/loon';
import { Foutkaart } from '../ui';
import { Formulier } from '../Formulier';
import { useVeldfouten } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { OpsStat } from '../ops';
import { Card, CardHeader } from '../Card';
import { Field, Input } from '../Field';
import { Badge, Button, TOON_NAAR_BADGE } from '../primitives';
import { useVersheidOmhoog, type OnVersheid } from './versheid';

/** De maand: de stand van de dagen, de controle en de Easypay-export. */
export function MaandTab({ maand, zetMaand, isAdmin, onNavigate, onVersheid }: { maand: string; zetMaand: (m: string) => void; isAdmin: boolean; onNavigate?: (view: 'dagafsluiting', params?: string[]) => void; onVersheid: OnVersheid }) {
  const [dagen, setDagen] = useState<DagTelling[]>([]);
  const [planningDagen, setPlanningDagen] = useState<string[]>([]);
  const [controle, setControle] = useState<ExportControle | null>(null);
  const [instellingen, setInstellingen] = useState<LoonInstellingen | null>(null);
  const [bezig, setBezig] = useState(false);
  const [lidnrDraft, setLidnrDraft] = useState('');
  const lidnrFouten = useVeldfouten();

  const zl = useZelfLadend(async () => {
    const [m, c, i] = await Promise.all([laadMaand(maand), laadExportControle(maand), laadInstellingen()]);
    setDagen(m.dagen); setPlanningDagen(m.planningDagen); setControle(c); setInstellingen(i); setLidnrDraft(String(i.easypayLidnr || ''));
  }, { deps: [maand], boodschap: (err) => (err instanceof Error && err.message ? err.message : 'Kon de maand niet laden.') });
  useVersheidOmhoog(zl.versheid, onVersheid);
  const load = () => zl.ververs();

  const perDag = useMemo(() => new Map(dagen.map((d) => [d.datum, d])), [dagen]);
  const alle = dagenInMaand(maand);
  const vandaag = vandaagIso();
  const planningSet = new Set(planningDagen);
  const tellers = {
    afgesloten: dagen.filter((d) => d.status === 'afgesloten').length,
    open: dagen.filter((d) => d.status === 'open').length,
    // De server is de bron: dezelfde telling blokkeert daar de export.
    nietGeopend: controle?.nietGeopendeDagen?.length ?? 0,
    overmin: dagen.reduce((s, d) => s + d.overmin, 0),
  };
  const [j, m] = maand.split('-').map(Number);
  const titel = `${MONTH_NAMES[m - 1]} ${j}`;

  const download = async () => {
    setBezig(true);
    try {
      const res = await apiFetch(`/api/loon/export?maand=${maand}&format=csv${isAdmin && controle?.blokkerend ? '&forceer=1' : ''}`);
      if (!res.ok) { const d = await res.json().catch(() => null); throw Object.assign(new Error(d?.error || ''), { status: res.status }); }
      await downloadBlob(`easypay-${maand}.csv`, await res.blob());
    } catch (err) { meldSchrijffout('Exporteren', err, () => void download()); }
    finally { setBezig(false); }
  };
  const bewaarLidnr = async () => {
    const n = Number(lidnrDraft);
    if (!instellingen || lidnrDraft === String(instellingen.easypayLidnr || '')) return;
    lidnrFouten.wis();
    if (lidnrDraft.trim() === '' || !Number.isInteger(n) || n < 0) { lidnrFouten.zet({ easypayLidnr: 'Vul een geheel getal in.' }); return; }
    try { setInstellingen(await bewaarInstellingen({ easypayLidnr: n })); notify('Lidnummer bewaard.', 'success'); await load(); }
    catch (err) {
      if (err instanceof LoonFout && err.veldfouten) lidnrFouten.zet(err.veldfouten);
      else meldSchrijffout('Bewaren', err, () => void bewaarLidnr());
    }
  };
  const dagTone = (iso: string): 'emerald' | 'amber' | 'slate' | 'red' => {
    const d = perDag.get(iso);
    // Zelfde tinten als DAG_STATUS (afgesloten goed, open waarschuwing); een
    // dag met planning die nooit geopend is, is een rood signaal bovenop de
    // status "Niet geopend" (die op zich neutraal is).
    if (d?.status === 'afgesloten') return 'emerald';
    if (d?.status === 'open') return 'amber';
    if (iso <= vandaag && planningSet.has(iso)) return 'red';
    return 'slate';
  };

  return (
    <div className="space-y-4">
      {/* Dezelfde maandnavigatie als Rooster, Verlof en Maandplanning; hier
          stond een eigen variant als kaart over de volle breedte. */}
      <MaandNavigatie
        label={titel}
        labelClassName="min-w-36"
        onVorige={() => zetMaand(schuifMaand(maand, -1))}
        onVolgende={() => zetMaand(schuifMaand(maand, 1))}
      />

      {zl.fout && <Foutkaart compact={zl.laatstGeladen !== null} boodschap={zl.fout} offline={!zl.online} onOpnieuw={zl.opnieuw} bezig={zl.laden} />}
      {zl.fout && zl.laatstGeladen === null ? null : (<>
      <div className="kpi-raster grid grid-cols-2 gap-3 md:grid-cols-4">
        <OpsStat icon={<CheckCircle2 size={16} />} tone="slate" label="Afgesloten" value={tellers.afgesloten} sub={`van ${alle.filter((d) => d <= vandaag).length} dagen tot vandaag`} />
        <OpsStat icon={<AlertTriangle size={16} />} tone={tellers.open > 0 ? 'amber' : 'slate'} label="Open" value={tellers.open} sub="geopend, nog niet afgesloten" />
        <OpsStat icon={<AlertTriangle size={16} />} tone={tellers.nietGeopend > 0 ? 'red' : 'slate'} label="Niet geopend" value={tellers.nietGeopend} sub="dagen met planning, tot vandaag" />
        <OpsStat icon={<Coins size={16} />} tone="slate" label="Overminuten" value={tellers.overmin} sub="som van de maand" />
      </div>

      {/* Dagenraster */}
      <Card padding="sm">
        {/* Op weekdag uitgelijnd met een kopregel, zoals elke andere kalender
            in het portaal (ronde 3, 19-09): de dagen liepen hier gewoon door
            vanaf kolom één, waardoor 1 augustus onder "maandag" leek te
            staan. */}
        <div className="grid grid-cols-7 gap-1.5">
          {WEEKDAY_SHORT_MON.map((dag) => (
            <span key={dag} className="pb-0.5 text-center text-micro">{dag}</span>
          ))}
          {alle.length > 0 && Array.from({ length: (new Date(`${alle[0]}T12:00:00`).getDay() + 6) % 7 }, (_, i) => (
            <span key={`leeg-${i}`} aria-hidden />
          ))}
          {alle.map((iso) => {
            const d = perDag.get(iso);
            const tone = dagTone(iso);
            const dagNr = Number(iso.slice(8, 10));
            // De status staat ook in de naam: in de tegel zelf is ze alleen
            // kleur (met de legende eronder), dat hoort een schermlezer niet.
            const statusTekst = tone === 'red' ? `${DAG_STATUS.niet_geopend.label.toLowerCase()}, planning aanwezig` : DAG_STATUS[dagOpenStatus(iso, vandaag, !!d, d?.status === 'afgesloten')].label.toLowerCase();
            const omschrijving = `${formatShortDay(iso)}, ${statusTekst}${d ? `, ${aantal(d.rijen, 'rij', 'rijen')}, ${aantal(d.overmin, 'overminuut', 'overminuten')}` : ''}`;
            return (
              // rauw: dagtegel in het maandraster, opent de dagafsluiting
              <button
                key={iso}
                type="button"
                onClick={() => onNavigate?.('dagafsluiting', [iso])}
                title={omschrijving}
                aria-label={omschrijving}
                className={cn(
                  'ios-pressable flex min-h-11 flex-col items-center justify-center rounded-xl text-xs font-semibold ring-1 ring-hairline transition-colors',
                  tone === 'emerald' && 'bg-emerald-50 text-emerald-800',
                  tone === 'amber' && 'bg-amber-50 text-amber-800',
                  tone === 'red' && 'bg-red-50 text-red-800',
                  tone === 'slate' && 'bg-surface-muted text-slate-500',
                )}
              >
                <span className="tabular-nums">{dagNr}</span>
                {/* 2xs: afwijking in minuten in een dichte matrixcel */}
                {d && d.overmin !== 0 && <span className="text-2xs font-medium">{d.overmin > 0 ? '+' : ''}{d.overmin}</span>}
              </button>
            );
          })}
        </div>
        <p className="mt-2 flex flex-wrap gap-3 text-xs text-slate-500">
          <span><Badge tone={TOON_NAAR_BADGE[DAG_STATUS.afgesloten.toon]} dot stil>{DAG_STATUS.afgesloten.label}</Badge></span>
          <span><Badge tone={TOON_NAAR_BADGE[DAG_STATUS.open.toon]} dot stil>{DAG_STATUS.open.label}</Badge></span>
          <span><Badge tone="red" dot stil>{DAG_STATUS.niet_geopend.label} (planning aanwezig)</Badge></span>
          {/* Alleen als de maand dagen na vandaag heeft: dan zijn de grijze tegels (ook) nog niet aan de beurt. */}
          {alle.some((iso) => iso > vandaag) && (
            <span><Badge tone={TOON_NAAR_BADGE[DAG_STATUS.nog_niet_geopend.toon]} dot stil>{DAG_STATUS.nog_niet_geopend.label}</Badge></span>
          )}
        </p>
      </Card>

      {/* Controle + export */}
      <Card className="space-y-3">
        <CardHeader
          icon={<FileSpreadsheet size={16} />}
          title="Easypay-export"
          description={controle ? `${aantal(controle.samenvatting.rijen, 'rij', 'rijen')} voor ${aantal(controle.samenvatting.personen, 'persoon', 'personen')}, ${aantal(controle.samenvatting.overminRijen, 'overminuten-rij', 'overminuten-rijen')}, ${aantal(controle.samenvatting.premies, 'premie', 'premies')}.` : undefined}
          aside={(
            <Button variant={controle?.blokkerend ? 'secondary' : 'primary'} icon={<Download size={16} />} onClick={() => void download()} disabled={bezig || !controle || (controle.blokkerend && !isAdmin)}>
              {controle?.blokkerend ? (isAdmin ? 'Toch downloaden' : 'Nog niet klaar') : 'CSV downloaden'}
            </Button>
          )}
        />
        {controle && (
          <ul className="space-y-1 text-sm">
            <li className={cn('inline-flex items-center gap-1.5', controle.openDagen.length ? 'text-amber-700' : 'text-emerald-700')}>
              {controle.openDagen.length ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
              {controle.openDagen.length ? `${aantal(controle.openDagen.length, 'dag', 'dagen')} nog open: ${controle.openDagen.map((d) => d.slice(8)).join(', ')}` : 'Alle geopende dagen zijn afgesloten'}
            </li>
            {/* Oude server of e2e-mock zonder dit veld: niets tonen i.p.v. crashen. */}
            <li className={cn('inline-flex items-center gap-1.5', (controle.nietGeopendeDagen ?? []).length ? 'text-red-700' : 'text-emerald-700')}>
              {(controle.nietGeopendeDagen ?? []).length ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
              {(controle.nietGeopendeDagen ?? []).length ? `${(controle.nietGeopendeDagen ?? []).length} dagen met planning nooit geopend: ${(controle.nietGeopendeDagen ?? []).map((d) => d.slice(8)).join(', ')}` : 'Alle dagen met planning zijn geopend'}
            </li>
            <li className={cn('inline-flex items-center gap-1.5', controle.dagenGeopend === 0 ? 'text-amber-700' : 'text-slate-700')}>{controle.dagenGeopend === 0 ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}{aantal(controle.dagenGeopend, 'dag', 'dagen')} geopend</li>
            <li className={cn('inline-flex items-center gap-1.5', controle.lidnr ? 'text-slate-700' : 'text-red-700')}>{controle.lidnr ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}Easypay-lidnummer {controle.lidnr || 'ontbreekt'}</li>
            {controle.issues.map((i, n) => (
              <li key={n} className="inline-flex items-center gap-1.5 text-red-700"><AlertTriangle size={14} />
                {i.soort === 'geen_matricule' ? `${i.naam}: geen Easypay-matricule (tab Medewerkers)` : i.soort === 'onbekende_code' ? `${i.naam}, ${i.datum.slice(8)}: onbekende code “${i.code}” (tab Looncodes)` : `${i.naam}, ${i.datum.slice(8)}: geen code`}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && (
          <Formulier onVerstuur={bewaarLidnr} noValidate className="flex flex-wrap items-end gap-2 border-t border-hairline pt-3">
            <Field label="Easypay-lidnummer (alphal2)" className="w-48" error={lidnrFouten.fouten.easypayLidnr}>
              <Input inputMode="numeric" value={lidnrDraft} onChange={(e) => { setLidnrDraft(e.target.value); lidnrFouten.wisVeld('easypayLidnr'); }} />
            </Field>
            <Button type="submit" variant="secondary" size="sm" disabled={!instellingen || lidnrDraft === String(instellingen.easypayLidnr || '')}>Bewaren</Button>
          </Formulier>
        )}
      </Card>
      </>)}
    </div>
  );
}
