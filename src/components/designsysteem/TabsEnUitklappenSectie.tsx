import { ChevronDown } from 'lucide-react';
import { Card } from '../Card';
import { Kbd, Pressable } from '../primitives';
import { SearchField } from '../Field';
import { Tabs, TabPaneel } from '../Tabs';
import { Uitklap, uitklapChevron } from '../Uitklap';
import { Sectie, Rij } from './Bouwstenen';

export function TabsEnUitklappenSectie({ tabsId, tab, setTab, uitklap, setUitklap, zoek2, setZoek2 }: {
  tabsId: string;
  tab: 'maand' | 'codes' | 'mensen';
  setTab: (waarde: 'maand' | 'codes' | 'mensen') => void;
  uitklap: boolean;
  setUitklap: React.Dispatch<React.SetStateAction<boolean>>;
  zoek2: string;
  setZoek2: (waarde: string) => void;
}) {
  return (
    <Sectie id="tabs" titel="Tabs en uitklappen" uitleg="Tabs wisselen de inhoud eronder (tablist/tab/tabpanel, pijltjes, neutrale onderstreep); Segmented kiest één waarde in een filter of formulier. Uitklap opent inhoud onder een rij zonder sprong.">
      <div className="w-full max-w-lg space-y-3">
        <Tabs id={tabsId} waarde={tab} opties={[{ waarde: 'maand', label: 'Maand' }, { waarde: 'codes', label: 'Looncodes', teller: 4 }, { waarde: 'mensen', label: 'Medewerkers' }]} onChange={setTab} label="Onderdeel" />
        <TabPaneel tabsId={tabsId} waarde="maand" actief={tab === 'maand'}><p className="text-body-sm text-slate-600">Inhoud van het tabblad Maand.</p></TabPaneel>
        <TabPaneel tabsId={tabsId} waarde="codes" actief={tab === 'codes'}><p className="text-body-sm text-slate-600">Vier looncodes.</p></TabPaneel>
        <TabPaneel tabsId={tabsId} waarde="mensen" actief={tab === 'mensen'}><p className="text-body-sm text-slate-600">Medewerkers.</p></TabPaneel>
      </div>
      <div className="w-full max-w-lg">
        <Card padding="none">
          <Pressable className="flex w-full items-center justify-between px-4 py-3" aria-expanded={uitklap} onClick={() => setUitklap((v) => !v)}>
            <span className="text-row-title">Uitklapbare rij (Pressable)</span>
            <ChevronDown size={16} className={uitklapChevron(uitklap, 180, 'text-slate-500')} />
          </Pressable>
          <Uitklap open={uitklap} innerClassName="px-4 pb-4 text-body-sm text-slate-600">Pressable is de basis voor elke rij of tegel die zelf zijn opmaak draagt: pressed-staat en focusring zonder knop-look.</Uitklap>
        </Card>
      </div>
      <Rij label="SearchField">
        <SearchField value={zoek2} onChange={setZoek2} placeholder="Zoek chauffeur…" className="w-72" />
        <SearchField value="2101" onChange={() => {}} placeholder="Met waarde" size="sm" className="w-56" />
      </Rij>
      <Rij label="Kbd"><Kbd>Esc</Kbd><Kbd>↑</Kbd><Kbd>Enter</Kbd></Rij>
    </Sectie>
  );
}
