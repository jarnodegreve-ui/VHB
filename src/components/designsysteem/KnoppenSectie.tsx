import { Bell, Check, Download, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { Button, FilterChip, IconButton, Meter, MeterVulling, Segmented, Switch } from '../primitives';
import { Sectie, Rij, BUTTON_VARIANTS } from './Bouwstenen';

export function KnoppenSectie({ segment, setSegment, filter, setFilter, aan, setAan }: {
  segment: 'vandaag' | 'morgen' | 'week';
  setSegment: (waarde: 'vandaag' | 'morgen' | 'week') => void;
  filter: 'alle' | 'open';
  setFilter: (waarde: 'alle' | 'open') => void;
  aan: boolean;
  setAan: (waarde: boolean) => void;
}) {
  return (
    <Sectie id="knoppen" titel="Knoppen" uitleg="Button in acht varianten en drie maten; IconButton voor icoon-alleen (label verplicht); FilterChip als aan/uit-filter; Switch voor instellingen.">
      {(['sm', 'md', 'lg'] as const).map((maat) => (
        <Rij key={maat} label={`Button ${maat}`}>
          {BUTTON_VARIANTS.map((v) => (
            <Button key={v} variant={v} size={maat}>{v}</Button>
          ))}
        </Rij>
      ))}
      <Rij label="Met icoon">
        <Button variant="primary" size="sm"><Plus size={16} />Nieuw</Button>
        <Button variant="secondary" size="sm"><Download size={16} />Exporteren</Button>
        <Button variant="secondary" size="sm" disabled>Uitgeschakeld</Button>
      </Rij>
      <Rij label="Bezig">
        <Button variant="primary" size="sm" icon={<Plus size={16} />} bezig>Opslaan</Button>
        <Button variant="secondary" size="sm" iconRechts={<Download size={16} />} bezig>Exporteren</Button>
        <Button variant="secondary" size="sm" bezig>Zonder icoon</Button>
      </Rij>
      <Rij label="Segmented">
        <Segmented<'vandaag' | 'morgen' | 'week'> waarde={segment} opties={[{ waarde: 'vandaag', label: 'Vandaag' }, { waarde: 'morgen', label: 'Morgen' }, { waarde: 'week', label: 'Week' }]} onChange={setSegment} label="Periode kiezen" />
      </Rij>
      <Rij label="Meter">
        <Meter className="h-1.5 w-40"><MeterVulling pct={35} className="bg-emerald-500" /></Meter>
        <Meter className="h-1.5 w-40"><MeterVulling pct={80} className="bg-oker-500" /></Meter>
      </Rij>
      <Rij label="IconButton">
        <IconButton label="Bewerken" variant="ghost"><Pencil size={18} /></IconButton>
        <IconButton label="Zoeken" variant="secondary"><Search size={18} /></IconButton>
        <IconButton label="Bevestigen" variant="success"><Check size={18} /></IconButton>
        <IconButton label="Verwijderen" variant="danger"><Trash2 size={18} /></IconButton>
        <IconButton label="Toevoegen" variant="primary"><Plus size={18} /></IconButton>
        <IconButton label="Sluiten" variant="ghost" size="sm"><X size={16} /></IconButton>
      </Rij>
      <Rij label="FilterChip">
        <FilterChip active={filter === 'alle'} onClick={() => setFilter('alle')}>Alle</FilterChip>
        <FilterChip active={filter === 'open'} onClick={() => setFilter('open')}>Open</FilterChip>
        <FilterChip active tone="red" icon={<Bell size={14} />}>Dringend</FilterChip>
        <FilterChip active={false} tone="amber">Buiten België: 1</FilterChip>
      </Rij>
      <Rij label="Switch">
        <Switch checked={aan} onChange={setAan} label="Meldingen" />
        <Switch checked={false} onChange={() => {}} label="Uitgeschakeld" disabled />
      </Rij>
    </Sectie>
  );
}
