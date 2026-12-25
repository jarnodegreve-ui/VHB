import type { Dispatch, SetStateAction } from 'react';
import { Plus } from 'lucide-react';
import type { PlanningCode } from '../../types';
import { ModalHeader } from '../ui';
import { Button } from '../primitives';
import { Modal, SluitKnop } from '../Modal';
import { Formulier } from '../Formulier';
import type { useVeldfouten } from '../../lib/formulier';
import { Field, Input, Select } from '../Field';

/** Zelfde categorieën als Planningscodes (die view is een eigen chunk, dus niet importeren). */
const CATEGORIE_OPTIES: Array<{ value: PlanningCode['category']; label: string }> = [
  { value: 'service', label: 'Dienst' },
  { value: 'absence', label: 'Afwezigheid' },
  { value: 'leave', label: 'Verlof' },
  { value: 'training', label: 'Opleiding' },
  { value: 'unknown', label: 'Onbekend' },
];

export type NieuweCode = { code: string; description: string; category: PlanningCode['category'] };

/** Onbekende code als planningscode vastleggen zonder schermwissel. */
export function tekenNieuweCodeVenster({ nieuweCode, setNieuweCode, codeVuil, codeFouten, codeBezig, bewaarNieuweCode }: {
  nieuweCode: NieuweCode | null;
  setNieuweCode: Dispatch<SetStateAction<NieuweCode | null>>;
  codeVuil: boolean;
  codeFouten: ReturnType<typeof useVeldfouten>;
  codeBezig: boolean;
  bewaarNieuweCode: () => Promise<void>;
}) {
  return (
    <Modal open={!!nieuweCode} onClose={() => setNieuweCode(null)} vuil={codeVuil} maxWidth="sm" className="!p-0" ariaLabel="Planningscode toevoegen">
      {nieuweCode && (
        <Formulier onVerstuur={bewaarNieuweCode}>
          <ModalHeader
            title={`Code ${nieuweCode.code.toUpperCase()} toevoegen`}
            description="Komt in dezelfde lijst als Planningscodes en is meteen herkend in elke geüploade dag."
            onClose={() => setNieuweCode(null)}
          />
          <div className="space-y-4 p-6">
            <Field label="Code" error={codeFouten.fouten.code}>
              {({ id, describedBy, invalid }) => (
                <Input id={id} aria-describedby={describedBy} invalid={invalid} value={nieuweCode.code} readOnly className="font-mono uppercase" />
              )}
            </Field>
            <Field label="Betekenis" hint="Wat de code in de Excel betekent, bv. “bijscholing” of “recup”.">
              {({ id, describedBy }) => (
                <Input id={id} aria-describedby={describedBy} value={nieuweCode.description} autoFocus onChange={(e) => setNieuweCode({ ...nieuweCode, description: e.target.value })} />
              )}
            </Field>
            <Field label="Categorie" hint="Telt als dienst, betaald of vrije dag stel je daarna bij in Planningscodes.">
              {({ id, describedBy }) => (
                <Select id={id} aria-describedby={describedBy} value={nieuweCode.category} onChange={(e) => setNieuweCode({ ...nieuweCode, category: e.target.value as PlanningCode['category'] })}>
                  {CATEGORIE_OPTIES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </Select>
              )}
            </Field>
            <div className="flex justify-end gap-2 pt-1">
              <SluitKnop onClose={() => setNieuweCode(null)} variant="secondary" disabled={codeBezig}>Annuleren</SluitKnop>
              <Button type="submit" variant="primary" bezig={codeBezig} icon={<Plus size={16} />}>Toevoegen</Button>
            </div>
          </div>
        </Formulier>
      )}
    </Modal>
  );
}
