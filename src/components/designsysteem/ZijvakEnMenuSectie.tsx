import { Download, Plus, Trash2 } from 'lucide-react';
import { Card } from '../Card';
import { Button } from '../primitives';
import { ActieMenu } from '../ActieMenu';
import { Zijvak, ZijvakRij, ZijvakTekst } from '../Zijvak';
import { notify } from '../../lib/ui';
import { Sectie } from './Bouwstenen';

export function ZijvakEnMenuSectie() {
  return (
    <Sectie id="zijvak" titel="Zijvak en actiemenu" uitleg="Zijvak: het vaste rechtervak naast een enkelkolomscherm (cijfers, laatste wijziging, hulp), gedempt, sticky. ActieMenu: secundaire acties achter '…', zodat een scherm één gouden knop houdt.">
      <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_20rem]">
        <Card padding="sm" className="flex items-center justify-between gap-3">
          <p className="text-sm text-slate-600">Hoofdinhoud met één primaire actie en de rest in het menu.</p>
          <span className="flex items-center gap-2">
            <Button variant="primary" size="sm"><Plus size={16} />Nieuw</Button>
            <ActieMenu size="sm" items={[
              { label: 'Excel importeren', icon: <Download size={16} />, onClick: () => notify('Excel importeren', 'info') },
              { label: 'CSV downloaden', icon: <Download size={16} />, onClick: () => notify('CSV downloaden', 'info') },
              { label: 'Verwijderen', icon: <Trash2 size={16} />, gevaarlijk: true, scheiding: true, onClick: () => notify('Verwijderd', 'info') },
            ]} />
          </span>
        </Card>
        <Zijvak titel="Deze maand" voet={<ZijvakTekst>Cijfers volgen de geladen planning.</ZijvakTekst>}>
          <ZijvakRij label="Dagen met gaten" waarde="3" />
          <ZijvakRij label="Open diensten" waarde="4" />
          <ZijvakRij label="Laatste import" waarde="zo 30 aug" />
        </Zijvak>
      </div>
    </Sectie>
  );
}
