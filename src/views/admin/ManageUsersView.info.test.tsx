import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, within } from '@testing-library/react';
import type { User } from '../../types';
import { ManageUsersView } from './ManageUsersView';

// De tabel en de telefoonkaarten staan tegelijk in de pagina. Controleer
// telkens de gegevens van dezelfde medewerker binnen zijn eigen rij of kaart.
const { apiFetch, apiJson, gegevens } = vi.hoisted(() => ({
  apiFetch: vi.fn<(url: string, init?: RequestInit) => Promise<Response>>(),
  apiJson: vi.fn(),
  gegevens: { users: [] as User[], fetchUsers: vi.fn(), shifts: [], leaveRequests: [], swaps: [] },
}));
vi.mock('../../lib/api', () => ({ apiFetch, apiJson }));
vi.mock('../../app/AppDataContext', () => ({ useAppDataContext: () => gegevens }));
vi.mock('../../components/AanwezigOpScherm', () => ({ AanwezigOpScherm: () => null }));

function persoon(id: string, name: string, role: User['role'], extra: Partial<User> = {}): User {
  return { id, name, role, employeeId: 'proef-' + id, isActive: true, ...extra };
}

const login = '2026-07-10T22:05:11.000Z';
const admin = persoon('a', 'Alfa Proefbeheer', 'admin', { lastLogin: login });
const planner = persoon('p', 'Bravo Proefplanning', 'planner', { ookTechnieker: true });
const dubbel = persoon('d', 'Delta van de Proefrit', 'chauffeur', { ookTechnieker: true, lastLogin: login });
const nooit = persoon('n', 'Nova Proefrit', 'chauffeur', { isActive: undefined });
const einde = persoon('e', 'Echo Proefrit', 'chauffeur', { lastLogin: login });
const pauze = persoon('g', 'Gamma Proefrit', 'chauffeur', { isActive: false });
const beheerder = persoon('b', 'Beheerder', 'admin');
const iedereen = [admin, planner, dubbel, nooit, einde, pauze, beheerder];
const planning = {
  van: '2026-07-01', tot: '2026-07-31',
  perUser: [{ userId: dubbel.id, laatste: '2026-07-30' }, { userId: einde.id, laatste: '2026-07-31' }],
};
const toestellen = [
  { userId: dubbel.id, status: 'approved' }, { userId: dubbel.id, status: 'approved' },
  { userId: planner.id, status: 'approved' }, { userId: planner.id, status: 'revoked' },
  { userId: nooit.id, status: 'pending' },
];

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-07-11T12:00:00Z'));
  vi.stubGlobal('matchMedia', (media: string) => ({
    media, matches: false,
    addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn(),
  }));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  const netwerk = globalThis.fetch;
  vi.unstubAllGlobals();
  expect(netwerk).not.toHaveBeenCalled();
  expect(apiJson).not.toHaveBeenCalled();
  for (const [, init] of apiFetch.mock.calls) expect(init?.method ?? 'GET').toBe('GET');
  vi.clearAllMocks();
});

async function toon({
  users = iedereen, meldingen = [dubbel.id, planner.id, pauze.id, beheerder.id], laden = false,
} = {}) {
  gegevens.users = users;
  apiFetch.mockImplementation(async url => {
    if (laden && (url === '/api/planning-presence' || url === '/api/push/subscribers')) {
      return new Promise<Response>(() => {});
    }
    if (url === '/api/planning-presence') return Response.json(planning);
    if (url === '/api/push/subscribers') return Response.json({ userIds: meldingen });
    if (url === '/api/devices') return Response.json(toestellen);
    return Response.json([]);
  });
  await act(async () => { render(<ManageUsersView currentUser={admin} />); });
}

type Vorm = 'tabel' | 'kaart';

function blok(user: User, vorm: Vorm) {
  const selector = vorm === 'tabel' ? 'tr' : '.p-5';
  const namen = screen.getAllByText(user.name);
  const el = namen.find(naam => Boolean(naam.closest('tr')) === (vorm === 'tabel'))?.closest<HTMLElement>(selector);
  if (!el) throw new Error('Geen ' + vorm + ' voor ' + user.name);
  return within(el);
}

function klassen(el: Element, ...namen: string[]) {
  expect([...el.classList]).toEqual(expect.arrayContaining(namen));
}

function stip(badge: HTMLElement, kleur: string, vorm: Vorm) {
  klassen(badge.firstElementChild!, 'rounded-full', kleur);
  if (vorm === 'tabel') {
    klassen(badge, 'text-xs', 'text-slate-600');
    expect(badge.classList.contains('border')).toBe(false);
  } else {
    klassen(badge, 'border', 'rounded-full', 'bg-surface-soft', 'text-slate-600');
  }
}

describe.each(['tabel', 'kaart'] as const)('Gebruikersbeheer · %s', vorm => {
  it('onderscheidt een actief en gepauzeerd account en telt een ontbrekende status als actief', async () => {
    await toon();
    for (const user of [dubbel, nooit]) {
      stip(blok(user, vorm).getByText('Actief'), 'bg-emerald-500', vorm);
    }
    stip(blok(pauze, vorm).getByText('Gepauzeerd'), 'bg-slate-400', vorm);
  });

  it('toont eigen initialen en rol, met extra gewicht voor staf en de dubbele rol alleen bij een chauffeur', async () => {
    await toon();
    for (const [user, initialen, rol, staf] of [
      [admin, 'AP', 'admin', true], [planner, 'BP', 'planner', true],
      [dubbel, 'DP', 'chauffeur + technieker', false], [nooit, 'NP', 'chauffeur', false],
    ] as const) {
      const inhoud = blok(user, vorm);
      const avatar = inhoud.getByText(initialen);
      expect(avatar.getAttribute('aria-hidden')).toBe('true');
      klassen(avatar, 'h-8', 'w-8');
      klassen(inhoud.getByText(rol), 'capitalize', staf ? 'font-semibold' : 'font-medium',
        staf ? 'text-slate-700' : 'text-slate-500');
    }
  });

  it('markeert alleen actieve chauffeurs die eerder wegvielen of nooit ingepland waren', async () => {
    await toon();
    for (const user of [admin, planner, pauze, einde]) {
      expect(blok(user, vorm).queryByText('Niet in planning')).toBeNull();
    }
    const vroeger = blok(dubbel, vorm).getByText('Niet in planning');
    const afwezig = blok(nooit, vorm).getByText('Niet in planning');
    for (const badge of [vroeger, afwezig]) klassen(badge, 'bg-amber-50', 'text-amber-700');
    expect(vroeger.getAttribute('title')).toBe(vorm === 'tabel'
      ? 'Laatste dag in de planning: 30/07/2026, daarna komt dit account niet meer voor (weggevallen Excel-kolom of vertrokken).'
      : null);
    expect(afwezig.getAttribute('title')).toBe(vorm === 'tabel'
      ? 'Dit account komt in geen enkele dag van de geïmporteerde planning voor, nieuwe collega, vertrokken, of een weggevallen kolom in de Excel.'
      : null);
  });

  it('wacht tot de planning is geladen voordat een chauffeur een waarschuwing krijgt', async () => {
    await toon({ laden: true });
    for (const user of [dubbel, nooit, einde]) {
      expect(blok(user, vorm).queryByText('Niet in planning')).toBeNull();
    }
  });

  it('toont meldingen per persoon met de juiste tekst, vorm en kleur', async () => {
    await toon();
    stip(blok(dubbel, vorm).getByText(vorm === 'tabel' ? 'Aan' : 'Meldingen aan'), 'bg-emerald-500', vorm);
    stip(blok(nooit, vorm).getByText(vorm === 'tabel' ? 'Uit' : 'Meldingen uit'), 'bg-slate-400', vorm);
  });

  it('toont bij Laatst actief de Brusselse datum en tijd of Nooit', async () => {
    await toon();
    expect(blok(dubbel, vorm).getByText('za 11 jul, 00:05')).toBeTruthy();
    expect(blok(nooit, vorm).getByText('Nooit')).toBeTruthy();
  });

  it('telt alleen goedgekeurde toestellen en benadrukt in de tabel ook precies één toestel', async () => {
    await toon();
    for (const [user, aantal] of [[nooit, 0], [planner, 1], [dubbel, 2]] as const) {
      const inhoud = blok(user, vorm);
      if (vorm === 'tabel') {
        klassen(inhoud.getByRole('cell', { name: String(aantal) }), aantal ? 'text-slate-800' : 'text-slate-500');
      } else {
        expect(inhoud.getByText('Toestellen').nextElementSibling?.textContent).toBe(String(aantal));
      }
    }
  });
});

describe('Gebruikersbeheer · tellers boven de lijst', () => {
  it('telt voor meldingen geen gepauzeerde gebruiker of beheerder en voor de andere tellers alleen actieve chauffeurs', async () => {
    await toon();
    stip(screen.getByText('2 van 5 met meldingen'), 'bg-emerald-500', 'kaart');
    klassen(screen.getByText('2 van 3 chauffeurs ooit ingelogd'), 'bg-red-50', 'text-red-700');
    const ontbrekend = screen.getByText('2 niet in de planning');
    klassen(ontbrekend, 'bg-amber-50', 'text-amber-700');
    klassen(ontbrekend.querySelector('svg')!, 'lucide-calendar-off');
  });

  it('toont een grijze stip bij nul meldingen, een groene bij volledige deelname en geen waarschuwing bij nul ontbrekende chauffeurs', async () => {
    await toon({ users: [admin, einde, planner, pauze, beheerder], meldingen: [] });
    stip(screen.getByText('0 van 3 met meldingen'), 'bg-slate-400', 'kaart');
    stip(screen.getByText('1 van 1 chauffeurs ooit ingelogd'), 'bg-emerald-500', 'kaart');
    expect(screen.queryByText(/niet in de planning$/)).toBeNull();
  });

  it('houdt de groene stip voor alle ingelogde chauffeurs als er één ontbreekt in de planning', async () => {
    const zonderPlanning = persoon('z', 'Zulu Proefrit', 'chauffeur', { lastLogin: login });
    await toon({ users: [admin, einde, zonderPlanning] });

    const ingelogd = screen.getByText('2 van 2 chauffeurs ooit ingelogd');
    stip(ingelogd, 'bg-emerald-500', 'kaart');
    const ontbrekend = screen.getByText('1 niet in de planning');
    expect(ingelogd.nextElementSibling).toBe(ontbrekend);
    klassen(ontbrekend, 'bg-amber-50', 'text-amber-700');
  });

  it('toont tijdens het laden een plaatshouder voor meldingen en nog geen planningteller', async () => {
    await toon({ laden: true });
    const kop = screen.getByText('2 van 3 chauffeurs ooit ingelogd').parentElement!;
    const plaatshouder = kop.querySelector('.skeleton')!;
    klassen(plaatshouder, 'rounded-full', 'h-6', 'w-44');
    expect(plaatshouder.getAttribute('aria-hidden')).toBe('true');
    expect(kop.textContent).toBe('2 van 3 chauffeurs ooit ingelogd');
  });
});
