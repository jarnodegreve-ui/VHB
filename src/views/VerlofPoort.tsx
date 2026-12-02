import { useEffect, useState, type ComponentProps } from 'react';
import { isStaf } from '../types';
import { Callout } from '../components/Callout';
import { Button } from '../components/primitives';
import { ConfirmationModal, EmptyState, PageHeader, PageShell } from '../components/ui';
import { apiJson } from '../lib/api';
import { meldSchrijffout } from '../lib/fouten';
import { notify } from '../lib/ui';
import { useVerlofDicht, zetVerlofDichtLokaal } from '../lib/verlofToegang';
import { VERLOF_DICHT_TITEL, VERLOF_DICHT_UITLEG, parseVerlofToegang, profielZegtVerlofDicht } from '../../shared/verlofToegang';
import { LeaveManagementView } from './LeaveManagementView';

type Props = ComponentProps<typeof LeaveManagementView>;

/**
 * De ingang van het scherm Verlof (02-12, vraag Jarno): zolang de beheerder
 * nog aan het verlof werkt, kan hij het dichtzetten voor chauffeurs en
 * techniekers. Zij krijgen dan alleen een melding; het verlofscherm zelf
 * wordt voor hen niet opgebouwd, dus er vertrekt ook geen verzoek naar de
 * bezetting of de limieten. Planner en admin houden het gewone scherm, met
 * erboven de stand en, voor de admin, de knop om ze om te zetten.
 *
 * Bewust een wikkel en geen voorwaarden ín LeaveManagementView: dat scherm
 * blijft zoals het is, voor elke rol. De rol is de echte rol van het account
 * ("Bekijk als chauffeur" van een admin toont hier nog altijd het stafscherm).
 * De server is de poort: POST /api/leave, de bezetting en de limieten
 * weigeren zelf (api/_lib/verlofRoutes.ts); dit scherm toont alleen waarom.
 */
export function VerlofPoort(props: Props) {
  const { user } = props;
  const staf = isStaf(user.role);
  const dicht = useVerlofDicht(profielZegtVerlofDicht(user), !staf);
  if (!staf) {
    return dicht ? <VerlofDicht {...props} /> : <LeaveManagementView {...props} />;
  }
  return (
    <>
      <ToegangStrook dicht={dicht} admin={user.role === 'admin'} />
      <LeaveManagementView {...props} />
    </>
  );
}

/** Wat een chauffeur of technieker ziet zolang het verlof dicht staat. */
function VerlofDicht({ user, leaveRequests, lastSeenDecisionAt, onMarkDecisionsSeen }: Props) {
  // De badge op de tab telt beslissingen die de chauffeur nog niet zag, en
  // alleen het verlofscherm wist ze. Dat scherm is er nu niet: zonder dit
  // bleef het cijfer staan tot het verlof weer opengaat. Zelfde telling als
  // useBadges (ziekte telt niet mee).
  const ongezien = leaveRequests.some((r) =>
    r.userId === user.id
    && r.type !== 'ziekte'
    && !!r.decidedAt
    && r.status !== 'pending'
    && (!lastSeenDecisionAt || r.decidedAt > lastSeenDecisionAt));
  useEffect(() => {
    if (ongezien) onMarkDecisionsSeen?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ongezien]);

  return (
    <PageShell className="pb-20">
      <PageHeader title="Verlof" />
      <EmptyState title={VERLOF_DICHT_TITEL} message={VERLOF_DICHT_UITLEG} />
    </PageShell>
  );
}

/**
 * De stand boven het verlofscherm van staf. Dicht = een vlak dat het zegt,
 * voor planner en admin; open = één stille regel, alleen voor de admin (een
 * planner kan niets omzetten en hoeft de gewone toestand niet te lezen).
 * Omzetten vraagt altijd eerst een bevestiging: de knop staat op een scherm
 * dat elke dag open is, en een vergissing zet het verlof open voor iedereen.
 * Na een eigen wijziging wisselt de strook pas van vorm nadat de server
 * geantwoord heeft en het venster sluit, nooit onder de klik op de knop. Zet
 * iemand anders om, dan volgt de strook bij het eerstvolgende bezoek aan dit
 * scherm, kort na het eerste beeld (de stille navraag).
 */
function ToegangStrook({ dicht, admin }: { dicht: boolean; admin: boolean }) {
  const [vraag, setVraag] = useState(false);
  // Wat de bevestiging gaat doen ligt vast bij het openen: komt er intussen
  // een verse stand binnen, dan verandert de vraag niet onder de knop.
  const [doel, setDoel] = useState(true);

  const zet = async (volgende: boolean) => {
    try {
      const bewaard = parseVerlofToegang(await apiJson<unknown>('/api/verlof/toegang', { method: 'PUT', body: JSON.stringify({ dicht: volgende }) }));
      zetVerlofDichtLokaal(bewaard.dicht);
      notify(bewaard.dicht ? 'Verlof staat dicht voor chauffeurs en techniekers.' : 'Verlof staat weer open voor chauffeurs en techniekers.', 'success');
    } catch (err) {
      // PUT op één instelling is herhaalbaar: opnieuw proberen mag.
      meldSchrijffout(volgende ? 'Verlof dichtzetten' : 'Verlof openzetten', err, () => void zet(volgende));
    }
  };
  const open = (volgende: boolean) => { setDoel(volgende); setVraag(true); };

  if (!dicht && !admin) return null;
  return (
    <div className="mx-auto mb-5 max-w-[var(--content-max)]" data-verlof-toegang={dicht ? 'dicht' : 'open'}>
      {dicht ? (
        <Callout
          tone="warning"
          title="Verlof staat dicht voor chauffeurs en techniekers"
          action={admin ? <Button variant="secondary" size="sm" onClick={() => open(false)}>Openzetten</Button> : undefined}
        >
          Zij zien alleen een melding en kunnen niets aanvragen, intrekken of inkijken. Voor de planning verandert er niets.
        </Callout>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <p className="min-w-0 text-body-sm text-slate-500">Chauffeurs en techniekers kunnen verlof aanvragen.</p>
          <Button variant="secondary" size="sm" onClick={() => open(true)}>Dichtzetten</Button>
        </div>
      )}
      {admin && (
        <ConfirmationModal
          open={vraag}
          onClose={() => setVraag(false)}
          onConfirm={() => zet(doel)}
          variant="warning"
          title={doel ? 'Verlof dichtzetten voor chauffeurs en techniekers?' : 'Verlof openzetten voor chauffeurs en techniekers?'}
          message={doel
            ? 'Zij zien dan alleen de melding dat verlof aanvragen via het portaal tijdelijk niet beschikbaar is, en kunnen niets aanvragen, intrekken of inkijken. Goedgekeurd verlof blijft op hun rooster staan. Voor de planning verandert er niets.'
            : 'Zij kunnen dan weer verlof aanvragen en zien hun aanvragen, hun saldo en de bezetting.'}
          confirmText={doel ? 'Dichtzetten' : 'Openzetten'}
        />
      )}
    </div>
  );
}
