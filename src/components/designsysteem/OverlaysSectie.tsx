import { ArrowUpRight, Bell, Info, LogOut, Pencil, Settings, Trash2 } from 'lucide-react';
import { ConfirmationModal, ModalHeader } from '../ui';
import { Badge, Button, IconButton, Kbd } from '../primitives';
import { MenuItem, Popover, PopoverKop, PopoverVoet } from '../Popover';
import { type useDropdown } from '../useDropdown';
import { Sheet } from '../Sheet';
import { Modal } from '../Modal';
import { notify } from '../../lib/ui';
import { Sectie, Rij } from './Bouwstenen';

export function OverlaysSectie({
  menu, dialoog, setSheetOpen, setModalOpen, setBevestigOpen, sheetOpen, modalOpen, bevestigOpen,
}: {
  menu: ReturnType<typeof useDropdown>;
  dialoog: ReturnType<typeof useDropdown>;
  setSheetOpen: (waarde: boolean) => void;
  setModalOpen: (waarde: boolean) => void;
  setBevestigOpen: (waarde: boolean) => void;
  sheetOpen: boolean;
  modalOpen: boolean;
  bevestigOpen: boolean;
}) {
  return (
    <Sectie id="overlays" titel="Overlays" uitleg="Eén vlak per situatie. Popover: klein vlak onder een knop (menu of uitleg). Tooltip: de tip-laag geeft elke icoonknop zonder eigen title zijn naam als uitleg, alleen met een muis of bij Tab. Sheet: keuze of kort formulier onder de duim, veeg omlaag sluit. Modal: beslissing of formulier midden in beeld. ConfirmationModal: één vraag bovenop een modal. Allemaal veer in, ease uit, focus terug naar de knop.">
      <Rij label="Popover · menu">
        <div ref={menu.wortel} className="relative inline-flex">
          <Button variant="secondary" size="sm" aria-haspopup="menu" aria-expanded={menu.open} onClick={() => menu.setOpen((v) => !v)}>Account</Button>
          <Popover open={menu.open} rol="menu" label="Account" align="left" breedte="md">
            <PopoverKop titel="Jarno De Greve" aside={<Badge tone="slate">Admin</Badge>} />
            <MenuItem icon={<Settings size={16} />} onClick={() => menu.setOpen(false)}>Instellingen</MenuItem>
            <MenuItem icon={<Bell size={16} />} sub="3 ongelezen" onClick={() => menu.setOpen(false)}>Meldingen</MenuItem>
            <MenuItem icon={<LogOut size={16} />} gevaarlijk onClick={() => menu.setOpen(false)}>Uitloggen</MenuItem>
            <PopoverVoet><MenuItem icon={<ArrowUpRight size={16} />} onClick={() => menu.setOpen(false)}>Volledig overzicht</MenuItem></PopoverVoet>
          </Popover>
        </div>
        <div ref={dialoog.wortel} className="relative inline-flex">
          <IconButton label="Uitleg" variant="secondary" size="sm" aria-haspopup="dialog" aria-expanded={dialoog.open} onClick={() => dialoog.setOpen((v) => !v)}><Info size={16} /></IconButton>
          <Popover open={dialoog.open} label="Uitleg" align="left" breedte="lg" padding="tekst" className="text-body-sm text-slate-600">
            Een popover met lopende tekst: <Kbd>Esc</Kbd> sluit, buiten klikken ook.
          </Popover>
        </div>
      </Rij>
      <Rij label="Tooltip">
        <IconButton label="Bewerken" variant="secondary" size="sm"><Pencil size={16} /></IconButton>
        <IconButton label="Verwijderen" variant="danger" size="sm"><Trash2 size={16} /></IconButton>
        <span className="text-body-sm text-slate-500">wijs aan met de muis of ga er met Tab naartoe; op touch draagt de knop alleen zijn naam</span>
      </Rij>
      <Rij label="Sheet · Modal">
        <Button variant="secondary" size="sm" onClick={() => setSheetOpen(true)}>Sheet openen</Button>
        <Button variant="secondary" size="sm" onClick={() => setModalOpen(true)}>Modal openen</Button>
        <Button variant="danger" size="sm" onClick={() => setBevestigOpen(true)}>Bevestiging</Button>
      </Rij>
      <Sheet open={sheetOpen} onClose={() => setSheetOpen(false)} title="Dienst 2101" subtitle="di 22 september" footer={<Button variant="primary" full onClick={() => setSheetOpen(false)}>Ritblad openen</Button>}>
        <p className="text-body text-slate-600">Een sheet komt van onder, past onder de duim en sluit met een veeg omlaag, het kruisje, Escape of de terugknop.</p>
      </Sheet>
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} maxWidth="sm" ariaLabel="Voorbeeldmodal">
        <ModalHeader title="Voorbeeldmodal" description="Beslissing of formulier midden in beeld." onClose={() => setModalOpen(false)} />
        <div className="p-6"><Button variant="primary" onClick={() => setModalOpen(false)}>Sluiten</Button></div>
      </Modal>
      <ConfirmationModal open={bevestigOpen} onClose={() => setBevestigOpen(false)} onConfirm={() => notify('Voorbeeld verwijderd.', 'info')} title="Voorbeeld verwijderen?" message="Dit is een voorbeeld, er verdwijnt niets." />
    </Sectie>
  );
}
