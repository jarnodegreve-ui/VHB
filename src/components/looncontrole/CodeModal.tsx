import { useState } from 'react';
import { DIENST_TYPES, DIENST_TYPE_LABEL, loonCodeSleutel } from '../../../shared/loon';
import { notify } from '../../lib/ui';
import { bewaarLoonCode, LoonFout, type LoonCode, type LoonCodeBody } from '../../lib/loon';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import { useVeldfouten, useVuil } from '../../lib/formulier';
import { meldSchrijffout } from '../../lib/fouten';
import { CardHeader } from '../Card';
import { Field, Input, Select } from '../Field';
import { Button, Switch } from '../primitives';

/** Een looncode toevoegen of bewerken. */
export function CodeModal({ init, onClose, onKlaar }: { init: LoonCodeBody & { code: string; nieuw?: boolean }; onClose: () => void; onKlaar: (c: LoonCode) => void }) {
  const [form, setForm] = useState(init);
  const fouten = useVeldfouten();
  const [bezig, setBezig] = useState(false);
  const { vuil } = useVuil(form);
  const zet = <K extends keyof typeof form>(k: K, v: (typeof form)[K]) => { setForm((f) => ({ ...f, [k]: v })); fouten.wisVeld(k); };
  const getal = (s: string): number | null => (s.trim() === '' ? null : Number(s));
  const opslaan = async () => {
    if (bezig) return;
    fouten.wis();
    const code = loonCodeSleutel(form.code);
    if (!code) { fouten.zet({ code: 'Vul een code in.' }); return; }
    const { code: _c, nieuw: _n, ...body } = form;
    setBezig(true);
    try { onKlaar(await bewaarLoonCode(code, { ...body, codeWeergave: body.codeWeergave.trim() || form.code.trim() })); notify('Looncode bewaard.', 'success'); }
    catch (err) {
      // Veldfouten bij het veld; de rest één toast met vervolgstap. Opnieuw
      // alleen bij een bestaande code (PUT op code), niet bij toevoegen.
      if (err instanceof LoonFout && err.veldfouten) fouten.zet(err.veldfouten);
      else meldSchrijffout('Opslaan', err, init.nieuw ? undefined : () => void opslaan());
    }
    finally { setBezig(false); }
  };
  const tijd = (k: 'tik1' | 'tik2' | 'tik3' | 'tik4' | 'tik5' | 'tik6', label: string) => (
    <Field label={label} error={fouten.fouten[k]}><Input placeholder="uu:mm" value={form[k] ?? ''} onChange={(e) => zet(k, e.target.value)} /></Field>
  );
  const minuten = (k: 'lbRijtijd' | 'lbStat100At' | 'lbStat100Nat' | 'lbStat50Nat' | 'lbOnd' | 'lbAndWrk' | 'lbNacht', label: string) => (
    <Field label={label} error={fouten.fouten[k]}><Input inputMode="numeric" value={form[k] ?? ''} onChange={(e) => zet(k, getal(e.target.value))} /></Field>
  );
  return (
    <Modal open onClose={onClose} vuil={vuil} maxWidth="lg" ariaLabel={init.nieuw ? 'Looncode toevoegen' : `Looncode ${init.codeWeergave} bewerken`}>
      <Formulier onVerstuur={opslaan} noValidate className="p-6">
        <CardHeader title={init.nieuw ? 'Looncode toevoegen' : `Looncode ${init.codeWeergave}`} description="Dienstnummer of afwezigheidscode zoals in de planning, met de Easypay-parameters." />
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <Field label="Code" required hint="Zoals in de planning: 2102, bv, ziek" error={fouten.fouten.code}><Input value={form.code} disabled={!init.nieuw} onChange={(e) => zet('code', e.target.value)} /></Field>
          <Field label="Weergave" error={fouten.fouten.codeWeergave}><Input value={form.codeWeergave} onChange={(e) => zet('codeWeergave', e.target.value)} /></Field>
          <Field label="Omschrijving" className="sm:col-span-2" error={fouten.fouten.omschrijving}><Input value={form.omschrijving ?? ''} onChange={(e) => zet('omschrijving', e.target.value)} /></Field>
          <Field label="Type" error={fouten.fouten.dienstType}><Select value={form.dienstType} onChange={(e) => zet('dienstType', e.target.value as LoonCodeBody['dienstType'])}>{DIENST_TYPES.map((t) => <option key={t} value={t}>{DIENST_TYPE_LABEL[t]}</option>)}</Select></Field>
          <div className="flex items-end justify-between gap-3 rounded-2xl bg-surface-muted px-3.5 py-2.5"><span className="text-sm font-medium text-slate-700">In de Easypay-export</span><Switch checked={form.inExport} onChange={(v) => zet('inExport', v)} label="In de Easypay-export" /></div>
          <Field label="Easypay-activiteit" required error={fouten.fouten.easypayActiviteit}><Input value={form.easypayActiviteit} onChange={(e) => zet('easypayActiviteit', e.target.value)} /></Field>
          <Field label="Easypay-typeprestatie" required error={fouten.fouten.easypayTypePrest}><Input inputMode="numeric" value={form.easypayTypePrest} onChange={(e) => zet('easypayTypePrest', Number(e.target.value || 0))} /></Field>
          <div className="sm:col-span-2 grid grid-cols-3 gap-3">{tijd('tik1', 'Tiktijd 1 (begin)')}{tijd('tik2', 'Tiktijd 2')}{tijd('tik3', 'Tiktijd 3')}{tijd('tik4', 'Tiktijd 4')}{tijd('tik5', 'Tiktijd 5')}{tijd('tik6', 'Tiktijd 6 (einde)')}</div>
          <div className="sm:col-span-2 grid grid-cols-2 gap-3 md:grid-cols-4">{minuten('lbRijtijd', 'Rijtijd (min)')}{minuten('lbStat100At', 'Stat. 100% AT')}{minuten('lbStat100Nat', 'Stat. 100% NAT')}{minuten('lbStat50Nat', 'Stat. 50% NAT')}{minuten('lbOnd', 'Onderbrekingen')}{minuten('lbAndWrk', 'Ander werk')}{minuten('lbNacht', 'Nacht (min)')}</div>
        </div>
        <div className="mt-5 flex gap-3">
          <SluitKnop onClose={onClose} variant="ghost" className="flex-1" disabled={bezig}>Annuleren</SluitKnop>
          <Button type="submit" variant="primary" className="flex-1" bezig={bezig}>Opslaan</Button>
        </div>
      </Formulier>
    </Modal>
  );
}
