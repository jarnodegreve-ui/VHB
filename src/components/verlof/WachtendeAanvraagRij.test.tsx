import { useState, type ComponentProps } from 'react';
import { expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { LeaveRequest, User } from '../../types';

/**
 * Wat er in de rij te zien is en wat een tik doet, staat in src/views/LeaveManagementViewWachtend.test.tsx, door het
 * echte scherm heen. Hier staat alleen wat dat scherm aan de rij doorgeeft: niet meer dan ze toont, dus geen opmerking
 * en geen reden, en ook niet minder.
 */
const { gekregen, verzoek } = vi.hoisted(() => ({ gekregen: [] as Array<ComponentProps<typeof WachtendeAanvraagRij>>, verzoek: vi.fn(async () => ({})) }));
vi.mock('./WachtendeAanvraagRij', async (echt) => {
  const { WachtendeAanvraagRij: Rij } = await echt<typeof import('./WachtendeAanvraagRij')>();
  return { WachtendeAanvraagRij: (props: ComponentProps<typeof Rij>) => { gekregen.push(props); return <Rij {...props} />; } };
});
vi.mock('../../lib/api', () => ({ apiJson: verzoek, apiFetch: verzoek }));

import { LeaveManagementView } from '../../views/LeaveManagementView';
import { WachtendeAanvraagRij } from './WachtendeAanvraagRij';

const mens = (id: string, name: string, role: User['role']) => ({ id, name, employeeId: id, role, isActive: true }) as User;
const PLANNER = mens('p1', 'Test Planner', 'planner');
const ANNA = mens('c1', 'Anna Voorbeeld', 'chauffeur');

/** Het antwoord van de server komt in een eigen taak, zoals in de browser. */
const taak = () => new Promise((klaar) => setTimeout(klaar));
const tik = (doel: HTMLElement) => act(async () => { fireEvent.click(doel); await taak(); });

it('het scherm geeft de rij alleen wat ze toont, voor en na een beslissing', async () => {
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  function Scherm() {
    const [aanvraag, setAanvraag] = useState<LeaveRequest>({
      id: 'w1', userId: ANNA.id, startDate: '2027-02-01', endDate: '2027-02-05', type: 'betaald_verlof', status: 'pending',
      createdAt: '2026-11-01T08:00:00.000Z', comment: 'GEHEIM opmerking', beslisReden: 'GEHEIM vroegere reden',
    });
    return (
      <LeaveManagementView
        user={PLANNER} users={[PLANNER, ANNA]} leaveRequests={[aanvraag]} onSave={vi.fn()}
        onDecide={async (_id, status) => {
          await taak();
          setAanvraag((nu) => ({ ...nu, status, beslisReden: 'GEHEIM reden', decidedAt: '2026-11-05T09:00:00.000Z' }));
          return true;
        }}
      />
    );
  }
  render(<Scherm />);
  /** Wat het scherm het laatst doorgaf, en wat er dan staat. */
  const nu = () => ({ props: gekregen.at(-1)!, html: document.querySelector('[data-vasthoud-vak]')!.innerHTML });
  const gewoon = nu();
  await tik(screen.getByRole('checkbox', { name: 'Selecteer Anna Voorbeeld' }));
  await tik(screen.getByRole('button', { name: 'Goedkeuren (1)' }));
  await tik(within(screen.getByRole('dialog', { name: 'Aanvragen goedkeuren' })).getByRole('button', { name: 'Goedkeuren' }));
  const beslist = nu();

  expect([gewoon, beslist].map(({ props }) => props.vast)).toEqual([false, true]);
  for (const props of gekregen) {
    expect(Object.keys(props).sort()).toEqual(['aanvrager', 'diensten', 'gekozen', 'onKies', 'onOpen', 'soort', 'status', 'tot', 'van', 'vast']);
    // Ook geen hele aanvraag, gebruiker of lijst: elke waarde is een tekst, een getal, ja of nee, of een van de twee acties.
    expect(Object.values(props).filter((waarde) => typeof waarde === 'object')).toEqual([]);
    expect(JSON.stringify(props)).not.toContain('GEHEIM');
  }

  // Meer heeft ze ook niet nodig: los van het scherm tekent ze met die gegevens hetzelfde, in beide vormen en zonder
  // zelf iets op te vragen.
  for (const { props, html } of [gewoon, beslist]) {
    cleanup();
    verzoek.mockClear();
    expect(render(<WachtendeAanvraagRij {...props} />).container.innerHTML).toBe(html);
    expect(verzoek).not.toHaveBeenCalled();
  }
});
