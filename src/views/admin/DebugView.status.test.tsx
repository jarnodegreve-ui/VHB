import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import { DebugView } from './DebugView';

// C3: alleen de statuskaarten lezen via het scherm. Geen echte omgeving,
// service worker of schrijfacties. De foutgroepen hebben hun eigen tests.
const { apiFetch, apiJson, bouw, versie } = vi.hoisted(() => ({
  apiFetch: vi.fn(),
  apiJson: vi.fn(),
  bouw: { version: '4.3.2', sha: 'abc1234', builtAt: '2026-03-29T01:30:00Z' },
  versie: vi.fn(),
}));
vi.mock('../../lib/api', () => ({ apiFetch, apiJson }));
vi.mock('../../lib/appVersion', () => ({ BUILD_INFO: bouw, RELEASE: 'proef', getServiceWorkerVersion: versie }));
vi.mock('../../lib/useOnline', () => ({ useOnline: () => true, isOnlineNu: () => true }));
vi.mock('./OcpiCard', () => ({ OcpiCard: () => null }));

const details = {
  env: 'proefomgeving',
  time: '2026-11-04T23:30:00Z',
  supabase: 'configured',
  smtp: { status: 'configured', from: 'test@voorbeeld.invalid', host: 'post.voorbeeld.invalid' },
  tables: { proeftabel: 'OK', andere_tabel: 'Lezen geweigerd' },
};

function schema(probes: string[] = [], ontbrekend: string[] = [], registerFout: string | null = null) {
  return { ok: !probes.length && !ontbrekend.length && !registerFout, probes, migraties: { ontbrekend, registerFout } };
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-11-05T13:00:00Z'));
  vi.stubGlobal('fetch', vi.fn(() => { throw new Error('Geen netwerk in deze proef'); }));
  bouw.sha = 'abc1234';
  versie.mockResolvedValue('proefcache-7');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

async function toon(antwoord: unknown = schema(), gegevens: object = details) {
  apiFetch.mockImplementation(async (pad: string) => {
    if (pad === '/api/health/details') return Response.json(gegevens);
    if (pad === '/api/health/schema') {
      if (antwoord instanceof Error) throw antwoord;
      return antwoord instanceof Response ? antwoord : Response.json(antwoord);
    }
    if (pad === '/api/client-errors?groepeer=1') return Response.json({ groepen: [], statusBeschikbaar: true });
    throw new Error('Onverwacht verzoek');
  });
  apiJson.mockImplementation(async (pad: string) => {
    if (pad === '/api/client-errors') return [];
    throw new Error('Onverwacht verzoek');
  });
  const bewaar = vi.fn();
  render(<DebugView currentUser={{ id: 'test', name: 'Testbeheer', employeeId: 'test', role: 'admin' }}
    shifts={[]} services={[]} onSaveShifts={bewaar} onNavigate={vi.fn()} />);
  await screen.findByText('Schema-controle');
  expect(apiFetch).toHaveBeenCalledWith('/api/health/schema');
  expect(apiFetch).toHaveBeenCalledWith('/api/health/details');
  expect(bewaar).not.toHaveBeenCalled();
  expect(fetch).not.toHaveBeenCalled();
}

// Dezelfde waarde kan op verschillende kaarten staan. Controleer ze
// bij haar eigen label en in de volgorde waarin de beheerder ze ziet.
function waarde(label: string, tekst: string) {
  const naam = screen.getByText(label);
  const rij = naam.parentElement!;
  expect(rij.firstElementChild).toBe(naam);
  expect(rij.children).toHaveLength(2);
  const inhoud = rij.children[1];
  expect(inhoud.textContent).toBe(tekst);
  return inhoud;
}

function badge(label: string, tekst: string, toon: 'emerald' | 'amber' | 'red') {
  const pil = waarde(label, tekst);
  expect(pil.classList.contains(toon === 'emerald' ? 'bg-surface-soft' : 'bg-' + toon + '-50')).toBe(true);
  expect(pil.firstElementChild?.classList.contains('bg-' + toon + '-500')).toBe(true);
}

describe('Systeemstatus · schema en migraties', () => {
  it.each([
    ['HTTP 503', new Response(null, { status: 503 })],
    ['onverwacht antwoord', { ok: true, probes: [] }],
    ['geen antwoord', new Error('Verbinding onderbroken')],
  ] as const)('toont bij %s waarom het schema niet is gelezen en behoudt de overige kaarten', async (reden, antwoord) => {
    await toon(antwoord);
    badge('Schema-controle', 'Mislukt', 'red');
    expect(screen.getByText('/api/health/schema: ' + reden).classList.contains('text-red-700')).toBe(true);
    expect(screen.queryByText('Migraties')).toBeNull();
    waarde('App-versie', 'v4.3.2');
    waarde('Omgeving', 'proefomgeving');
    waarde('SMTP', 'geconfigureerd');
    waarde('proeftabel', 'OK');
    expect(screen.getByText('Ruwe health-data')).toBeTruthy();
  });

  it('geeft twee stille groene meldingen als er niets ontbreekt', async () => {
    await toon();
    badge('Schema-controle', 'In orde', 'emerald');
    badge('Migraties', 'Alles gedraaid', 'emerald');
    expect(screen.queryByText(/^schema_migraties:/)).toBeNull();
    expect(screen.getByText('Migraties').parentElement!.nextElementSibling).toBeNull();
  });

  it('leest een antwoord met migraties ook als de lijst met afwijkingen ontbreekt', async () => {
    await toon({ ok: true, migraties: schema().migraties });
    badge('Schema-controle', 'In orde', 'emerald');
    badge('Migraties', 'Alles gedraaid', 'emerald');
  });

  it.each([
    ['1 afwijking', ['Kolom ontbreekt']],
    ['2 afwijkingen', ['Kolom ontbreekt', 'Functie ontbreekt']],
  ] as const)('toont %s in het rood met elke reden onder de juiste regel', async (tekst, probes) => {
    await toon(schema([...probes]));
    badge('Schema-controle', tekst, 'red');
    const blok = screen.getByText('Schema-controle').parentElement!.parentElement!;
    expect(Array.from(blok.querySelectorAll('p'), p => p.textContent)).toEqual(probes);
    badge('Migraties', 'Alles gedraaid', 'emerald');
  });

  it.each([
    ['1 nog te draaien', ['eerste.sql']],
    ['2 nog te draaien', ['eerste.sql', 'tweede.sql']],
  ] as const)('toont %s in amber en geeft elke bestandsnaam met de map ervoor', async (tekst, bestanden) => {
    await toon(schema([], [...bestanden]));
    badge('Schema-controle', 'In orde', 'emerald');
    badge('Migraties', tekst, 'amber');
    const blok = screen.getByText('Migraties').parentElement!.parentElement!;
    const regels = within(blok).getAllByRole('listitem');
    expect(regels.map(r => r.textContent)).toEqual(bestanden.map(naam => 'supabase/' + naam));
    expect(regels.every(r => r.firstElementChild?.classList.contains('text-amber-700'))).toBe(true);
  });

  it.each([[], ['eerste.sql']].map(ontbrekend => ({ ontbrekend })))(
    'geeft een onleesbaar register voorrang bij $ontbrekend en behoudt de bestandsnamen', async ({ ontbrekend }) => {
      await toon(schema([], ontbrekend, 'Geen toegang'));
      badge('Migraties', 'Register onleesbaar', 'red');
      expect(screen.getByText('schema_migraties: Geen toegang').classList.contains('text-red-700')).toBe(true);
      expect(screen.queryByText(/nog te draaien/)).toBeNull();
      const blok = screen.getByText('Migraties').parentElement!.parentElement!;
      expect(within(blok).queryAllByRole('listitem').map(r => r.textContent)).toEqual(ontbrekend.map(naam => 'supabase/' + naam));
    });
});

describe('Systeemstatus · versie en diensten', () => {
  it('koppelt de bouw aan de juiste commit en toont het Brusselse tijdstip en de actieve service worker', async () => {
    await toon();
    waarde('App-versie', 'v4.3.2');
    const link = waarde('Build (commit)', 'abc1234');
    expect(link.getAttribute('href')).toBe('https://github.com/jarnodegreve-ui/VHB/commit/abc1234');
    expect(link.getAttribute('target')).toBe('_blank');
    expect(link.getAttribute('rel')).toBe('noreferrer');
    waarde('Gebouwd op', 'zo 29 mrt, 03:30');
    badge('Service worker', 'proefcache-7', 'emerald');
  });

  it('toont lokaal zonder link en niet actief zonder service worker', async () => {
    bouw.sha = '';
    versie.mockResolvedValue(null);
    await toon();
    expect(waarde('Build (commit)', 'lokaal').closest('a')).toBeNull();
    expect(versie).toHaveBeenCalledTimes(1);
    waarde('Service worker', 'niet actief');
  });

  it('toont omgeving, servertijd, afzender en server bij de juiste labels', async () => {
    await toon();
    badge('Configuratie', 'geconfigureerd', 'emerald');
    waarde('Omgeving', 'proefomgeving');
    waarde('Servertijd', 'do 5 nov, 00:30');
    badge('SMTP', 'geconfigureerd', 'emerald');
    waarde('Afzender', 'test@voorbeeld.invalid');
    waarde('Server', 'post.voorbeeld.invalid');
  });

  it('beoordeelt Supabase en de e-mailinstellingen afzonderlijk', async () => {
    await toon(schema(), { ...details, supabase: 'missing' });
    badge('Configuratie', 'niet geconfigureerd', 'red');
    badge('SMTP', 'geconfigureerd', 'emerald');
    waarde('Afzender', details.smtp.from);
  });

  it.each([undefined, { ...details.smtp, status: 'missing' }])(
    'laat afzender en server weg zonder werkende e-mailinstellingen (%j)', async smtp => {
      await toon(schema(), { ...details, smtp });
      badge('Configuratie', 'geconfigureerd', 'emerald');
      badge('SMTP', 'niet geconfigureerd', 'red');
      expect(screen.queryByText('Afzender')).toBeNull();
      expect(screen.queryByText('Server')).toBeNull();
      expect(screen.queryByText(details.smtp.from)).toBeNull();
      expect(screen.queryByText(details.smtp.host)).toBeNull();
    });

  it('toont elke tabel met haar eigen status en de reden alleen bij de fout', async () => {
    await toon();
    badge('proeftabel', 'OK', 'emerald');
    badge('andere_tabel', 'Fout', 'red');
    expect(screen.getByText('proeftabel').parentElement!.nextElementSibling).toBeNull();
    const reden = screen.getByText('andere_tabel').parentElement!.nextElementSibling;
    expect(reden?.textContent).toBe('Lezen geweigerd');
    expect(reden?.classList.contains('text-red-700')).toBe(true);
  });

  it('behoudt de schema- en migratieregels als de tabellen ontbreken', async () => {
    await toon(schema(), { ...details, tables: undefined });
    expect(screen.getByText('Tabellen en migraties')).toBeTruthy();
    expect(screen.queryByText('proeftabel')).toBeNull();
    badge('Schema-controle', 'In orde', 'emerald');
    badge('Migraties', 'Alles gedraaid', 'emerald');
  });

  it('toont het volledige antwoord met inspringing en regeleinden in Ruwe health-data', async () => {
    const data = { ...details, extra: { telling: 7, regels: ['eerste', 'tweede'] } };
    await toon(schema(['Afwijking buiten het antwoord']), data);
    const kaart = screen.getByText('Ruwe health-data').closest('.surface-card')!;
    expect(kaart.querySelector('pre')?.textContent).toBe(JSON.stringify(data, null, 2));
  });
});

describe('Systeemstatus · de rij Designsysteem onderaan (30-12)', () => {
  // Het scherm staat niet in het menu: deze rij is de weg erheen.
  it.each([
    ['met de status', () => Response.json(details)],
    ['ook als het ophalen van de status mislukt', () => new Response(null, { status: 503 })],
  ] as const)('staat er %s en gaat naar het Designsysteem', async (_, status) => {
    apiFetch.mockImplementation(async (pad: string) => {
      if (pad === '/api/health/details') return status();
      if (pad === '/api/health/schema') return Response.json(schema());
      if (pad === '/api/client-errors?groepeer=1') return Response.json({ groepen: [], statusBeschikbaar: true });
      throw new Error('Onverwacht verzoek');
    });
    apiJson.mockResolvedValue([]);
    const ga = vi.fn();
    render(<DebugView currentUser={{ id: 'test', name: 'Testbeheer', employeeId: 'test', role: 'admin' }}
      shifts={[]} services={[]} onSaveShifts={vi.fn()} onNavigate={ga} />);
    if (status().ok) await screen.findByText('Schema-controle');
    else {
      await screen.findByRole('button', { name: 'Opnieuw proberen' });
      expect(screen.queryByText('Schema-controle')).toBeNull();
    }
    const kaart = screen.getByText('Designsysteem').closest<HTMLElement>('.surface-card')!;
    expect(within(kaart).getByText('Alle bouwstenen, tokens en toestanden op één pagina.')).toBeTruthy();
    // De laatste kaart van het scherm.
    expect(Array.from(document.querySelectorAll('.surface-card')).at(-1)).toBe(kaart);
    fireEvent.click(within(kaart).getByRole('button', { name: 'Bekijken' }));
    expect(ga.mock.calls).toEqual([['designsysteem']]);
  });
});
