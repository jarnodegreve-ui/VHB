import { useId, useState } from 'react';
import { PageHeader, PageShell } from '../../components/ui';
import { useVeldfouten } from '../../lib/formulier';
import { z } from 'zod';
import { useDropdown } from '../../components/useDropdown';
import { useSort } from '../../components/Table';
import { notify } from '../../lib/ui';
import { INHOUD, RIJEN } from '../../components/designsysteem/Bouwstenen';
import { MerkSectie } from '../../components/designsysteem/MerkSectie';
import { KleurSectie } from '../../components/designsysteem/KleurSectie';
import { TypografieSectie } from '../../components/designsysteem/TypografieSectie';
import { MaatEnBewegingSectie } from '../../components/designsysteem/MaatEnBewegingSectie';
import { KnoppenSectie } from '../../components/designsysteem/KnoppenSectie';
import { BadgesEnChipsSectie } from '../../components/designsysteem/BadgesEnChipsSectie';
import { KaartenSectie } from '../../components/designsysteem/KaartenSectie';
import { ZijvakEnMenuSectie } from '../../components/designsysteem/ZijvakEnMenuSectie';
import { PersonenSectie } from '../../components/designsysteem/PersonenSectie';
import { FormulierSectie } from '../../components/designsysteem/FormulierSectie';
import { RapportfiltersSectie } from '../../components/designsysteem/RapportfiltersSectie';
import { LijstrijSectie } from '../../components/designsysteem/LijstrijSectie';
import { TabelSectie } from '../../components/designsysteem/TabelSectie';
import { FeedbackSectie } from '../../components/designsysteem/FeedbackSectie';
import { OverlaysSectie } from '../../components/designsysteem/OverlaysSectie';
import { TabsEnUitklappenSectie } from '../../components/designsysteem/TabsEnUitklappenSectie';
import { CalloutSectie } from '../../components/designsysteem/CalloutSectie';
import { CijfersSectie } from '../../components/designsysteem/CijfersSectie';
import { LagenSectie } from '../../components/designsysteem/LagenSectie';
import { LegeSchermenSectie } from '../../components/designsysteem/LegeSchermenSectie';

/**
 * Designsysteem — alle bouwstenen, tokens en toestanden op één pagina
 * (admin). Doel: de huisstijl tastbaar maken, nieuwe schermen bouwen op
 * bestaande primitieven i.p.v. tweelingen, en één scherm dat in de visuele
 * regressie (scripts/mobile-audit.mjs) élke primitief in licht én donker
 * vastlegt. Geen eigen stijlen hier: alles wat je ziet is de primitief zelf.
 */

/** Demo-schema voor de formuliersectie: dezelfde bouwstenen als de echte
 *  schema's in shared/schemas, met NL-foutteksten per veld. */
const DEMO_SCHEMA = z.object({
  naam: z.string().trim().min(1, 'Vul een naam in.'),
  email: z.string().trim().min(1, 'Vul een e-mailadres in.').email('Vul een geldig e-mailadres in.'),
});

export function DesignsysteemView() {
  const [aan, setAan] = useState(true);
  const [filter, setFilter] = useState<'alle' | 'open'>('alle');
  const [zoek, setZoek] = useState('');
  const [gekozen, setGekozen] = useState<Set<string>>(new Set());
  const [segment, setSegment] = useState<'vandaag' | 'morgen' | 'week'>('vandaag');
  const [pagina, setPagina] = useState(1);
  const sort = useSort<'naam' | 'dienst'>('naam');
  const [sheetOpen, setSheetOpen] = useState(false);
  const [modalOpen, setModalOpen] = useState(false);
  const [bevestigOpen, setBevestigOpen] = useState(false);
  const [tab, setTab] = useState<'maand' | 'codes' | 'mensen'>('maand');
  const [uitklap, setUitklap] = useState(false);
  const [zoek2, setZoek2] = useState('');
  // Formulier-demo (tranche 3A): zod-schema + useVeldfouten + Formulier.
  const [demoNaam, setDemoNaam] = useState('');
  const [demoEmail, setDemoEmail] = useState('');
  const demoFouten = useVeldfouten();
  const demoVerstuur = () => {
    const data = demoFouten.controleer(DEMO_SCHEMA, { naam: demoNaam, email: demoEmail });
    if (data) notify(`Opgeslagen: ${data.naam}.`, 'success');
  };
  const [vuilOpen, setVuilOpen] = useState(false);
  const [vuilTekst, setVuilTekst] = useState('');
  const tabsId = useId();
  const menu = useDropdown();
  const dialoog = useDropdown();
  const [datum, setDatum] = useState('');
  const [maand, setMaand] = useState('2026-09');
  const [periode, setPeriode] = useState({ van: '2026-09-01', tot: '2026-09-30' });
  const [jaar, setJaar] = useState(2026);
  const [chauffeur, setChauffeur] = useState('');
  const [voertuig, setVoertuig] = useState('');

  const rijen = sort.sorteer([...RIJEN], (r, k) => r[k])
    .filter((r) => (filter === 'open' ? r.status === 'pending' : true))
    .filter((r) => r.naam.toLowerCase().includes(zoek.toLowerCase()))
    

  return (
    <PageShell>
      <PageHeader
        view="designsysteem"
        title="Designsysteem"
      />
      <nav aria-label="Inhoud" className="flex flex-wrap gap-2">
        {INHOUD.map(([id, label]) => (
          <a key={id} href={`#${id}`} className="ios-pressable rounded-full border border-hairline bg-paper px-3 py-1 text-xs font-semibold text-slate-600 transition-colors hover:border-hairline-strong hover:text-slate-900">
            {label}
          </a>
        ))}
      </nav>

      <MerkSectie />
      <KleurSectie />
      <TypografieSectie />
      <MaatEnBewegingSectie />
      <KnoppenSectie {...{ segment, setSegment, filter, setFilter, aan, setAan }} />
      <BadgesEnChipsSectie />
      <KaartenSectie />
      <ZijvakEnMenuSectie />
      <PersonenSectie />
      <FormulierSectie {...{
        demoVerstuur, demoFouten, demoNaam, setDemoNaam, demoEmail, setDemoEmail, datum, setDatum, maand,
        setMaand, aan, setAan, setVuilOpen, vuilOpen, setVuilTekst, vuilTekst,
      }} />
      <RapportfiltersSectie {...{ periode, setPeriode, jaar, setJaar, chauffeur, setChauffeur, voertuig, setVoertuig }} />
      <LijstrijSectie />
      <TabelSectie {...{ zoek, setZoek, rijen, filter, setFilter, gekozen, setGekozen, sort, pagina, setPagina }} />
      <FeedbackSectie />
      <OverlaysSectie {...{
        menu, dialoog, setSheetOpen, setModalOpen, setBevestigOpen, sheetOpen, modalOpen, bevestigOpen,
      }} />
      <TabsEnUitklappenSectie {...{ tabsId, tab, setTab, uitklap, setUitklap, zoek2, setZoek2 }} />
      <CalloutSectie />
      <CijfersSectie />
      <LagenSectie />
      <LegeSchermenSectie />
    </PageShell>
  );
}
