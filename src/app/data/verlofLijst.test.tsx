import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, configure, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { LeaveRequest, User } from '../../types';

/**
 * Verlof en Ziekte: een handeling van planner of admin wijzigt precies die ene
 * aanvraag of ziekmelding (23-12-2026), met de echte schermen en de echte
 * datalaag samen. `POST /api/leave` krijgt van staf de hele lijst en verwijdert
 * wat erin ontbreekt; alleen het versienummer verraadt dat een lijst verouderd
 * is. Vertrok een oude lijst met een jonger nummer, dan verdween een aanvraag of
 * een ziekmelding die er net bij kwam, viel een goedkeuring van een collega
 * terug, en meldde het portaal gewoon dat het gelukt was. Dat kon op drie
 * manieren:
 *  - net na een eigen beslissing: dat antwoord draagt het nummer van de volle
 *    lijst, het scherm werkt alleen die ene aanvraag bij;
 *  - bij twee keer na elkaar vastleggen: het antwoord op de eerste keer telt al
 *    mee wat er intussen bijkwam;
 *  - bij "Ongedaan maken" na het verlaten van het scherm: dat kende alleen nog
 *    de lijst van toen.
 *
 * De server hieronder volgt de regels van de echte; die liggen zelf vast in
 * src/apiIntegratie/verlof.test.ts ("de hele lijst van staf").
 */
type Verzoek = { wat: string; nummer?: string; lijst?: LeaveRequest[] };
const server = vi.hoisted(() => ({
  lijst: [] as LeaveRequest[],
  versie: 1,
  wie: { id: '', role: '' },
  verzoeken: [] as Verzoek[],
  /** De lijst die bij elk nummer hoorde. */
  bijNummer: {} as Record<string, LeaveRequest[]>,
  /** Wat er nog gebeurt vlak voor de server een verzoek behandelt. */
  tussendoor: null as null | ((wat: string) => void | Response | Promise<void | Response>),
  /** Wat er nog gebeurt tussen het schrijven en het antwoord. */
  naSchrijven: null as null | (() => void | Response),
}));

vi.mock('../../lib/api', () => {
  const uit = (body: unknown, status = 200, metNummer = true) => {
    const nummer = `v${server.versie}`;
    if (metNummer) server.bijNummer[nummer] = server.lijst;
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...(metNummer ? { 'x-collection-revision': nummer } : {}) } });
  };
  const bewaar = (lijst: LeaveRequest[]) => {
    // Zoals de echte: een lege toelichting wordt geen toelichting, createdAt is van de server.
    server.lijst = lijst.map(({ comment, ...r }) => ({
      ...r, ...(comment ? { comment } : {}), createdAt: server.lijst.find((p) => p.id === r.id)?.createdAt ?? '2026-11-05T09:00:00.000Z',
    }));
    server.versie += 1;
    const eigen = server.naSchrijven?.();
    return eigen ?? uit({ success: true });
  };
  const apiFetch = async (url: string, init: { method?: string; headers?: Record<string, string>; body?: string } = {}) => {
    if (!url.startsWith('/api/leave') || url.startsWith('/api/leave/bezetting')) return uit({}, 200, false);
    const wat = `${init.method ?? 'GET'} ${url}`;
    const body = init.body ? JSON.parse(init.body) : undefined;
    const nummer = init.headers?.['x-collection-revision'];
    server.verzoeken.push({ wat, ...(nummer === undefined ? {} : { nummer }), ...(wat === 'POST /api/leave' ? { lijst: body } : {}) });
    const eigen = await server.tussendoor?.(wat);
    if (eigen) return eigen;
    const staf = ['planner', 'admin'].includes(server.wie.role);
    if (wat === 'GET /api/leave') return uit(staf ? server.lijst : server.lijst.filter((r) => r.userId === server.wie.id), 200, staf);
    if (wat === 'POST /api/leave') {
      if (staf) {
        if (!nummer) return uit({ error: 'Nummer ontbreekt', conflict: 'revision-missing' }, 428);
        if (nummer !== `v${server.versie}`) return uit({ error: 'Gewijzigd door iemand anders', conflict: 'revision' }, 409);
        return bewaar(body);
      }
      const blijft = server.lijst.filter((r) => r.userId !== server.wie.id || r.status !== 'pending' || body.some((n: LeaveRequest) => n.id === r.id));
      return bewaar([...blijft, ...body.filter((n: LeaveRequest) => !server.lijst.some((r) => r.id === n.id))]);
    }
    const id = url.split('/').pop();
    const rij = server.lijst.find((r) => r.id === id);
    if (rij?.status !== body.ifStatus) return uit({ error: 'Al behandeld door een collega.', currentStatus: rij?.status }, 409);
    server.lijst = server.lijst.map((r) => (r === rij ? { ...r, status: body.status, decidedAt: '2026-11-05T09:00:00.000Z' } : r));
    server.versie += 1;
    return uit({ success: true, leave: server.lijst.find((r) => r.id === id) });
  };
  const apiLijst = async (url: string, init?: object) => {
    const response = await apiFetch(url, init);
    const data = await response.json();
    if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
    return { response, data };
  };
  const apiJson = async (url: string) => (await apiFetch(url)).json();
  return { apiFetch, apiLijst, apiJson };
});
vi.mock('../../lib/tik', () => ({ tik: () => {} }));
vi.mock('../AppDataContext', () => ({ useOptioneleAppData: () => null, useAppDataContext: () => null }));

const { useDataKern, useStabieleActies } = await import('./kern');
const { useVerlofData } = await import('./verlof');
const { LeaveManagementView } = await import('../../views/LeaveManagementView');
const { ZiekteView } = await import('../../views/admin/ZiekteView');

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// Twee volledige schermen per proef: op een trage machine is één seconde wachten te krap.
// De proef zelf krijgt nog meer tijd, anders zegt een rode proef alleen "timed out".
configure({ asyncUtilTimeout: 3000 });
vi.setConfig({ testTimeout: 20_000 });
if (!Element.prototype.scrollIntoView) Element.prototype.scrollIntoView = () => {};

const mens = (id: string, name: string, role: User['role']) => ({ id, name, employeeId: id, role, isActive: true, verlofbudget: 24 }) as User;
const PLANNER = mens('p1', 'Pieter Planner', 'planner');
const ALEX = mens('c1', 'Alex Chauffeur', 'chauffeur');
const BO = mens('c2', 'Bo Chauffeur', 'chauffeur');
const CAS = mens('c3', 'Cas Chauffeur', 'chauffeur');
const MENSEN = [PLANNER, ALEX, BO, CAS];
const rij = (id: string, wie: User, startDate: string, endDate: string, extra: Partial<LeaveRequest> = {}): LeaveRequest => ({
  id, userId: wie.id, startDate, endDate, type: 'betaald_verlof', status: 'pending', createdAt: '2026-11-02T08:00:00.000Z', ...extra,
});

const GEWIJZIGD = 'De verlofaanvragen zijn intussen door iemand anders gewijzigd, ik ververs ze, probeer je wijziging opnieuw.';

type Melding = { message: string; action?: { label: string; run: () => void } };
let meldingen: Melding[];
let wie: User;
let scherm: 'verlof' | 'ziekte' | 'elders';
let data: ReturnType<typeof useVerlofData>;
let ctx: ReturnType<typeof useDataKern>;
let herteken: () => void;

/** De datalaag en de twee schermen zoals de app ze samenzet (useAppData.ts, SchermInhoud.tsx). */
function Portaal() {
  ctx = useDataKern({
    session: null, currentUser: wie, showToast: (message: string, _tone: unknown, action: Melding['action']) => { meldingen.push({ message, action }); },
    meldLaadfout: (bron: string) => { meldingen.push({ message: `laadfout: ${bron}` }); }, fetchActivityLog: async () => {},
  } as unknown as Parameters<typeof useDataKern>[0]);
  const verlof = useVerlofData({ ...ctx, refreshCoverageGaps: async () => {} });
  const acties = useStabieleActies({ saveLeave: verlof.saveLeave, decideLeave: verlof.decideLeave });
  data = { ...verlof, ...acties };
  if (scherm === 'verlof') {
    return <LeaveManagementView user={wie} users={MENSEN} leaveRequests={data.leaveRequests} onSave={data.saveLeave} onDecide={wie.role === 'planner' ? data.decideLeave : undefined} />;
  }
  if (scherm === 'ziekte') {
    return <ZiekteView user={wie} users={MENSEN} leaveRequests={data.leaveRequests} shifts={[]} onSickReport={data.reportSick} onSave={data.saveLeave} />;
  }
  return null;
}

const klik = async (knop: HTMLElement) => { await act(async () => { fireEvent.click(knop); }); };
/** Een knop op haar label of tekst. Geen `getByRole`: die rekent op dit scherm bij elke zoekopdracht elke stijl na. */
const knop = (naam: string | RegExp, binnen: ParentNode = document) => waitFor(() => {
  const naamVan = (b: Element) => b.getAttribute('aria-label') ?? b.textContent?.trim() ?? '';
  const raak = [...binnen.querySelectorAll<HTMLElement>('button')].filter((b) => (typeof naam === 'string' ? naamVan(b) === naam : naam.test(naamVan(b))));
  expect(raak, `knop ${naam}`).toHaveLength(1);
  return raak[0];
});
const vul = async (veld: HTMLElement, value: string) => {
  await act(async () => { fireEvent.focus(veld); fireEvent.change(veld, { target: { value } }); fireEvent.blur(veld); });
};
const naar = async (ander: typeof scherm) => { scherm = ander; await act(async () => { herteken(); }); };
const ververs = () => act(async () => { await data.fetchLeave(); });
/** Wat het portaal meldde. Van een mislukking alleen wat er mislukte; de vervolgstap ligt vast in src/lib/fouten.test.ts. */
const teksten = () => meldingen.map((m) => m.message.replace(/( is mislukt\.).*$/, '$1'));
const meldt = (...verwacht: string[]) => waitFor(() => expect(teksten()).toEqual(verwacht));

/** De stand op de server. Een nieuw id van het scherm zelf is willekeurig: dan de persoon en de startdag. */
let bekend: string[];
const stand = () => server.lijst.map((r) => `${bekend.includes(r.id) ? r.id : `${r.userId} ${r.startDate}`}: ${r.status} t/m ${r.endDate}`);
const BEGIN = ['alex: pending t/m 2026-12-08', 'bo: pending t/m 2026-12-11', 'eigen: pending t/m 2026-12-22', 'ziek-cas: approved t/m 2026-11-06'];

/** Iemand anders wijzigt iets op de server. */
const elders = (wijzig: (lijst: LeaveRequest[]) => LeaveRequest[]) => { server.lijst = wijzig(server.lijst); server.versie += 1; };
const NIEUW = rij('nieuw', BO, '2027-02-01', '2027-02-02');
const ZIEK_BO = rij('ziek-bo', BO, '2026-11-05', '2026-11-07', { type: 'ziekte', status: 'approved' });
const komtBinnen = () => elders((l) => [...l, NIEUW]);
const collegaMeldtZiek = () => elders((l) => [...l, ZIEK_BO]);
const collegaKeurtGoed = (id = 'bo') => elders((l) => l.map((r) => (r.id === id ? { ...r, status: 'approved' } : r)));
const collegaVerzet = (id: string, endDate: string) => elders((l) => l.map((r) => (r.id === id ? { ...r, endDate } : r)));
const collegaVerwijdert = (id: string) => elders((l) => l.filter((r) => r.id !== id));
/** Een eigen beslissing over een andere aanvraag: daarna is het nummer in de app jonger dan de lijst op het scherm. */
const beslisZelf = async () => {
  await act(async () => { await data.decideLeave('alex', 'approved', 'pending'); });
  expect(data.leaveRequests.map((r) => r.id), 'het scherm weet nog van niets').toEqual(['alex', 'bo', 'eigen', 'ziek-cas']);
};

// --- De handelingen, met de knoppen van het scherm ---
const periode = async (van: string, tot: string) => {
  await vul(screen.getByLabelText('Startdatum'), van);
  await vul(screen.getByLabelText('Einddatum'), tot);
};
const openRegistratie = async (voor: User) => {
  await klik(await knop('Verlof registreren'));
  const wieKiezen = await waitFor(() => { const veld = document.querySelector('[role="dialog"] select'); expect(veld).toBeTruthy(); return veld!; });
  await act(async () => { fireEvent.change(wieKiezen, { target: { value: voor.id } }); });
};
const legVast = async (van: string, tot: string) => { await periode(van, tot); await klik(await knop('Vastleggen')); };
const vraagZelfAan = async () => {
  if (wie.role === 'planner') await klik(await knop('Meer acties'));
  await klik(await knop('Verlof aanvragen'));
  await screen.findByLabelText('Startdatum');
  await periode('18/01/2027', '19/01/2027');
  await klik(await knop('Aanvraag indienen'));
};
const trekIn = async (id = 'eigen') => {
  const rijVan = document.querySelector(`[data-record="${id}"]`)!.closest('li')!;
  await klik(rijVan.querySelector<HTMLElement>('button[aria-expanded="false"]')!);
  await klik(await knop('Aanvraag intrekken', rijVan));
};
const openZiekte = async () => { await klik(await knop(/^Bekijk ziekmelding van Cas Chauffeur/)); await screen.findByLabelText('Ziek tot en met'); };
const verzetEinde = async (tot = '10/11/2026') => { await vul(screen.getByLabelText('Ziek tot en met'), tot); await klik(await knop('Opslaan')); };
const verwijderMelding = async () => klik(await knop(/^Melding verwijderen/));
const maakOngedaan = async () => {
  const actie = meldingen.filter((m) => m.action).at(-1)!.action!;
  expect(actie.label).toBe('Ongedaan maken');
  await act(async () => { actie.run(); });
};

/** Elke handeling uit het herstel: op welk scherm, wat ze wijzigt en wat het portaal dan meldt. */
const HANDELINGEN = [
  {
    naam: 'verlof vastleggen', op: 'verlof', doe: async () => { await openRegistratie(CAS); await legVast('11/01/2027', '12/01/2027'); },
    na: (l: string[]) => [...l, 'c3 2027-01-11: approved t/m 2027-01-12'],
    zegt: ['Aanvraag ingediend, de planner beoordeelt ze.', 'Cas Chauffeur: betaald verlof ma 11 jan tot di 12 jan vastgelegd.'],
  },
  {
    naam: 'zelf verlof aanvragen', op: 'verlof', doe: vraagZelfAan,
    na: (l: string[]) => [...l, 'p1 2027-01-18: pending t/m 2027-01-19'],
    zegt: ['Aanvraag ingediend, de planner beoordeelt ze.'],
  },
  {
    naam: 'een eigen aanvraag intrekken', op: 'verlof', doe: () => trekIn(),
    na: (l: string[]) => l.filter((r) => !r.startsWith('eigen')),
    zegt: ['Verlofaanvraag bijgewerkt.', 'Aanvraag ingetrokken.'],
  },
  {
    naam: 'de einddatum van een ziekmelding aanpassen', op: 'ziekte', doe: async () => { await openZiekte(); await verzetEinde(); },
    na: (l: string[]) => l.map((r) => (r.startsWith('ziek-cas') ? 'ziek-cas: approved t/m 2026-11-10' : r)),
    zegt: ['Ziekmelding bijgewerkt.'],
  },
  {
    naam: 'een ziekmelding verwijderen', op: 'ziekte', doe: async () => { await openZiekte(); await verwijderMelding(); },
    na: (l: string[]) => l.filter((r) => !r.startsWith('ziek-cas')),
    zegt: ['Verlofaanvraag bijgewerkt.', 'Ziekmelding van Cas Chauffeur verwijderd.'],
  },
] as const;

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.useFakeTimers({ now: new Date('2026-11-05T10:00:00+01:00'), toFake: ['Date'] });
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: vi.fn(), removeEventListener: vi.fn(), addListener: vi.fn(), removeListener: vi.fn() }));
  meldingen = [];
  server.lijst = [
    rij('alex', ALEX, '2026-12-07', '2026-12-08'), rij('bo', BO, '2026-12-10', '2026-12-11'), rij('eigen', PLANNER, '2026-12-21', '2026-12-22'),
    rij('ziek-cas', CAS, '2026-11-02', '2026-11-06', { type: 'ziekte', status: 'approved' }),
  ];
  bekend = [...server.lijst.map((r) => r.id), 'nieuw', 'ziek-bo', 'van-collega'];
  server.versie = 1;
  server.bijNummer = {};
  server.tussendoor = null;
  server.naSchrijven = null;
});
const opToast = (e: Event) => { meldingen.push((e as CustomEvent<Melding>).detail); };
beforeEach(() => window.addEventListener('vhb-toast', opToast));
afterEach(() => {
  cleanup();
  window.removeEventListener('vhb-toast', opToast);
  vi.unstubAllGlobals(); vi.useRealTimers(); vi.restoreAllMocks();
  // Wat staf ook doet: nooit twee keer dezelfde aanvraag in één lijst, en de lijst
  // en het nummer die vertrekken horen bij elkaar. Ze verschilt van de lijst die de
  // server bij dat nummer gaf dus in hoogstens één aanvraag.
  if (wie.role !== 'planner') return;
  for (const { lijst, nummer } of server.verzoeken) {
    if (!lijst) continue;
    expect(new Set(lijst.map((r) => r.id)).size, 'dubbel in de lijst').toBe(lijst.length);
    const af = (r: LeaveRequest) => [r.id, r.status, r.startDate, r.endDate, r.type, r.comment || ''].join('|');
    const [toen, nu] = [(server.bijNummer[nummer ?? ''] ?? lijst).map(af), lijst.map(af)];
    const anders = new Set([...toen.filter((r) => !nu.includes(r)), ...nu.filter((r) => !toen.includes(r))].map((r) => r.split('|')[0]));
    expect(anders.size, `verschil met de lijst van ${nummer}`).toBeLessThanOrEqual(1);
  }
});
const posts = () => server.verzoeken.filter((v) => v.lijst);
/** Eén keer iets laten gebeuren vlak voor de server dit verzoek behandelt. */
const netVoor = (verzoek: string, doe: () => void | Response) => {
  server.tussendoor = (wat) => { if (wat !== verzoek) return undefined; server.tussendoor = null; return doe(); };
};
/** Eén keer iets laten gebeuren na het schrijven, voor het antwoord vertrekt. */
const netNaSchrijven = (doe: () => void | Response) => { server.naSchrijven = () => { server.naSchrijven = null; return doe(); }; };
/** Het antwoord dat de server nu zou geven op een vraag naar de lijst. */
const antwoordVanNu = (koppen: Record<string, string> = { 'x-collection-revision': `v${server.versie}` }) => (
  new Response(JSON.stringify(server.lijst), { headers: { 'content-type': 'application/json', ...koppen } })
);
/** Meld aan, open het scherm en haal de lijst op. */
const open = async (op: typeof scherm, als = PLANNER) => {
  wie = als; scherm = op; server.wie = als;
  const beeld = render(<Portaal />);
  herteken = () => beeld.rerender(<Portaal />);
  await ververs();
  server.verzoeken = [];
};

describe('Verlof en Ziekte: een handeling neemt niets anders mee', () => {
  describe.each(HANDELINGEN)('$naam', ({ op, doe, na, zegt }) => {
    beforeEach(() => open(op));

    it('wijzigt alleen dat, en dit zijn de meldingen', async () => {
      await doe();
      await meldt(...zegt);
      expect(stand()).toEqual(na(BEGIN));
    });

    it('het scherm is gewoon verouderd: het lukt meteen, en wat intussen veranderde blijft', async () => {
      komtBinnen(); collegaMeldtZiek(); collegaKeurtGoed();
      const vooraf = stand();
      await doe();
      await meldt(...zegt);
      expect(stand()).toEqual(na(vooraf));
    });

    it('net na een eigen beslissing: een aanvraag die net binnenkwam, blijft staan', async () => {
      komtBinnen();
      await beslisZelf();
      await doe();
      await meldt(...zegt);
      expect(stand()).toContain('nieuw: pending t/m 2027-02-02');
    });

    it('net na een eigen beslissing: een ziekmelding die een collega net invoerde, blijft staan', async () => {
      collegaMeldtZiek();
      await beslisZelf();
      await doe();
      await meldt(...zegt);
      expect(stand()).toContain('ziek-bo: approved t/m 2026-11-07');
    });

    it('net na een eigen beslissing: een goedkeuring van een collega blijft een goedkeuring', async () => {
      collegaKeurtGoed();
      await beslisZelf();
      await doe();
      await meldt(...zegt);
      expect(stand()).toContain('bo: approved t/m 2026-12-11');
    });

    it('net na een eigen beslissing: meldt het portaal dat het gelukt is, dan is er ook alleen dat gebeurd, en het scherm toont wat de server heeft', async () => {
      komtBinnen(); collegaMeldtZiek(); collegaKeurtGoed();
      await beslisZelf();
      const vooraf = stand();
      await doe();
      await meldt(...zegt);
      const verwacht = na(vooraf);
      expect(stand().sort()).toEqual([...verwacht].sort());
      expect(data.leaveRequests.map((r) => `${r.id}:${r.status}:${r.endDate}`)).toEqual(server.lijst.map((r) => `${r.id}:${r.status}:${r.endDate}`));
    });
  });
});

describe('Verlof en Ziekte: twee keer na elkaar opslaan', () => {
  it('twee periodes vastleggen: wat net na de eerste binnenkwam, blijft staan', async () => {
    await open('verlof');
    await openRegistratie(CAS);
    netNaSchrijven(() => { komtBinnen(); collegaMeldtZiek(); collegaKeurtGoed(); });
    await legVast('11/01/2027', '12/01/2027');
    await meldt(...HANDELINGEN[0].zegt);
    expect(data.leaveRequests.some((r) => r.id === 'nieuw'), 'het scherm weet nog van niets').toBe(false);
    const vooraf = stand();
    await legVast('25/01/2027', '26/01/2027');
    await meldt(...HANDELINGEN[0].zegt, HANDELINGEN[0].zegt[0], 'Cas Chauffeur: betaald verlof ma 25 jan tot di 26 jan vastgelegd.');
    expect(stand()).toEqual([...vooraf, 'c3 2027-01-25: approved t/m 2027-01-26']);
  });

  it('een ziekmelding aanpassen en daarna verwijderen: hetzelfde', async () => {
    await open('ziekte');
    await openZiekte();
    netNaSchrijven(() => { komtBinnen(); collegaMeldtZiek(); collegaKeurtGoed(); });
    await verzetEinde();
    await meldt(...HANDELINGEN[3].zegt);
    const vooraf = stand();
    await openZiekte();
    await verwijderMelding();
    await meldt(...HANDELINGEN[3].zegt, ...HANDELINGEN[4].zegt);
    expect(stand()).toEqual(HANDELINGEN[4].na(vooraf));
  });

  it('zelf verlof aanvragen en meteen weer intrekken, zonder verversing ertussen', async () => {
    await open('verlof');
    await vraagZelfAan();
    await meldt(...HANDELINGEN[1].zegt);
    await trekIn(data.leaveRequests.at(-1)!.id);
    await meldt(...HANDELINGEN[1].zegt, ...HANDELINGEN[2].zegt);
    expect(stand()).toEqual(BEGIN);
  });
});

describe.each([
  { wat: 'een ingetrokken aanvraag', op: 'verlof', id: 'eigen', haalWeg: HANDELINGEN[2], terug: 'Aanvraag ingediend, de planner beoordeelt ze.' },
  { wat: 'een verwijderde ziekmelding', op: 'ziekte', id: 'ziek-cas', haalWeg: HANDELINGEN[4], terug: 'Ziekmelding bijgewerkt.' },
] as const)('"Ongedaan maken" van $wat', ({ op, id, haalWeg, terug }) => {
  const MISLUKT = 'Ongedaan maken is mislukt.';
  beforeEach(async () => {
    await open(op);
    await haalWeg.doe();
    await meldt(...haalWeg.zegt);
    expect(stand()).toEqual(haalWeg.na(BEGIN));
  });
  const terugErbij = (l: string[]) => [...l, BEGIN.find((r) => r.startsWith(id))!];

  it('zet precies die terug, en dit is de melding', async () => {
    await maakOngedaan();
    await meldt(...haalWeg.zegt, terug);
    expect(stand()).toEqual(terugErbij(haalWeg.na(BEGIN)));
  });

  it('na het verlaten van het scherm: wat intussen bijkwam en wat een collega besliste, blijft staan', async () => {
    await naar('elders');
    komtBinnen(); collegaMeldtZiek(); collegaKeurtGoed();
    await ververs();
    const vooraf = stand();
    await maakOngedaan();
    await meldt(...haalWeg.zegt, terug);
    expect(stand()).toEqual(terugErbij(vooraf));
  });

  it('net na een eigen beslissing: ook dan', async () => {
    komtBinnen(); collegaMeldtZiek(); collegaKeurtGoed();
    await act(async () => { await data.decideLeave('alex', 'approved', 'pending'); });
    const vooraf = stand();
    await maakOngedaan();
    await meldt(...haalWeg.zegt, terug);
    expect(stand()).toEqual(terugErbij(vooraf));
  });

  it('staat ze er al terug, dan nooit dubbel, en wat een collega er intussen mee deed blijft', async () => {
    await maakOngedaan();
    await meldt(...haalWeg.zegt, terug);
    elders((l) => l.map((r) => (r.id === id ? { ...r, status: 'approved', endDate: '2026-12-24' } : r)));
    await ververs();
    const vooraf = stand();
    await maakOngedaan();
    await meldt(...haalWeg.zegt, terug, GEWIJZIGD, MISLUKT);
    expect(stand()).toEqual(vooraf);
  });

  it('voerde een collega intussen hetzelfde opnieuw in, dan staat het er niet twee keer', async () => {
    const weg = rij(id, op === 'ziekte' ? CAS : PLANNER, op === 'ziekte' ? '2026-11-02' : '2026-12-21', op === 'ziekte' ? '2026-11-06' : '2026-12-22');
    elders((l) => [...l, { ...weg, id: 'van-collega', type: op === 'ziekte' ? 'ziekte' : 'betaald_verlof', status: 'approved' }]);
    await ververs();
    const vooraf = stand();
    await maakOngedaan();
    await meldt(...haalWeg.zegt, GEWIJZIGD, MISLUKT);
    expect(stand()).toEqual(vooraf);
  });
});

it.each([
  { wat: 'een ingetrokken aanvraag', op: 'verlof', ernaast: rij('van-collega', PLANNER, '2026-12-22', '2026-12-23'), haalWeg: HANDELINGEN[2], terug: ['Aanvraag ingediend, de planner beoordeelt ze.', BEGIN[2]] },
  { wat: 'een verwijderde ziekmelding', op: 'ziekte', ernaast: rij('van-collega', CAS, '2026-11-05', '2026-11-10', { status: 'approved' }), haalWeg: HANDELINGEN[4], terug: ['Ziekmelding bijgewerkt.', BEGIN[3]] },
] as const)('"Ongedaan maken" van $wat: wat er bij het verwijderen al naast stond, houdt niet tegen', async ({ op, ernaast, haalWeg, terug: [melding, rijTerug] }) => {
  server.lijst = [...server.lijst, ernaast];
  await open(op);
  await haalWeg.doe();
  await meldt(...haalWeg.zegt);
  const vooraf = stand();
  await maakOngedaan();
  await meldt(...haalWeg.zegt, melding);
  expect(stand()).toEqual([...vooraf, rijTerug]);
});

describe('Verlof en Ziekte: iemand anders was net met precies deze aanvraag bezig', () => {
  it.each([
    { wat: 'een eigen aanvraag intrekken die een collega net goedkeurde', op: 'verlof', collega: () => collegaKeurtGoed('eigen'), doe: HANDELINGEN[2].doe },
    { wat: 'een einddatum aanpassen die een collega net verzette', op: 'ziekte', collega: () => collegaVerzet('ziek-cas', '2026-11-08'), doe: HANDELINGEN[3].doe },
    { wat: 'een einddatum aanpassen van een melding die een collega net verwijderde', op: 'ziekte', collega: () => collegaVerwijdert('ziek-cas'), doe: HANDELINGEN[3].doe },
    { wat: 'een ziekmelding verwijderen die een collega net verlengde', op: 'ziekte', collega: () => collegaVerzet('ziek-cas', '2026-11-20'), doe: HANDELINGEN[4].doe },
    { wat: 'een ziekmelding verwijderen die een collega net zelf verwijderde', op: 'ziekte', collega: () => collegaVerwijdert('ziek-cas'), doe: HANDELINGEN[4].doe },
  ] as const)('$wat: de bekende melding, een verse lijst, en er wordt niets bewaard', async ({ op, collega, doe }) => {
    await open(op);
    collega();
    await beslisZelf();
    const vooraf = stand();
    await doe();
    await meldt(GEWIJZIGD);
    expect(stand()).toEqual(vooraf);
    expect(posts()).toEqual([]);
    expect(data.leaveRequests).toEqual(server.lijst);
  });

  it('wie het daarna opnieuw probeert, doet het met de versie van de collega voor zich', async () => {
    await open('ziekte');
    collegaVerzet('ziek-cas', '2026-11-08');
    await beslisZelf();
    await openZiekte();
    await verzetEinde();
    await meldt(GEWIJZIGD);
    await verzetEinde();
    await meldt(GEWIJZIGD, 'Ziekmelding bijgewerkt.');
    expect(stand()).toContain('ziek-cas: approved t/m 2026-11-10');
  });
});

describe('Verlof annuleren: zoals goedkeuren en afwijzen', () => {
  const vraagAnnuleren = async (id: string) => {
    const rijVan = document.querySelector(`[data-record="${id}"]`)!.closest('li')!;
    await klik(rijVan.querySelector<HTMLElement>('button[aria-expanded="false"]')!);
    await klik(await knop('Verlof annuleren', rijVan));
  };
  /** In de vraag heten twee knoppen Annuleren. De eerste sluit, de tweede doet het. */
  const bevestig = async () => {
    const knoppen = [...document.querySelectorAll<HTMLElement>('[role="dialog"] button')].filter((b) => b.textContent?.trim() === 'Annuleren');
    expect(knoppen).toHaveLength(2);
    await klik(knoppen[1]);
  };
  const GEANNULEERD = 'eigen: cancelled t/m 2026-12-22';
  const beslissingen = () => server.verzoeken.filter((v) => v.wat.startsWith('PATCH'));

  it('gelukt: het verlof is geannuleerd, en de melding zegt van wie en wanneer', async () => {
    collegaKeurtGoed('eigen');
    await open('verlof');
    await vraagAnnuleren('eigen');
    expect(beslissingen()).toEqual([]);
    await bevestig();
    await meldt('Verlof geannuleerd: Pieter Planner, 21/12/2026 t/m 22/12/2026.');
    expect(stand()).toContain(GEANNULEERD);
    expect(beslissingen()).toHaveLength(1);
  });

  it('annuleerde een collega het net terwijl de vraag openstond: dat hoor je, en het gebeurt geen tweede keer', async () => {
    collegaKeurtGoed('eigen');
    await open('verlof');
    await vraagAnnuleren('eigen');
    // De collega annuleert, en de lijst op dit scherm is al ververst voor er bevestigd wordt.
    elders((l) => l.map((r) => (r.id === 'eigen' ? { ...r, status: 'cancelled', decidedAt: '2026-11-05T08:59:00.000Z' } : r)));
    await ververs();
    const vooraf = structuredClone(server.lijst);
    await bevestig();
    await meldt('Al behandeld door een collega.');
    expect(server.lijst).toEqual(vooraf);
  });

  it('lukt het niet, dan is er alleen de foutmelding, en het verlof blijft staan', async () => {
    collegaKeurtGoed('eigen');
    await open('verlof');
    await vraagAnnuleren('eigen');
    netVoor('PATCH /api/leave/eigen', () => new Response('{}', { status: 500 }));
    await bevestig();
    await meldt('Beslissing opslaan is mislukt.');
    expect(stand()).toContain('eigen: approved t/m 2026-12-22');
  });
});

describe('Ziekte: een collega verwijderde de melding die openstaat', () => {
  it.each([
    ['Opslaan', verzetEinde],
    ['Melding verwijderen', verwijderMelding],
  ])('%s: de bekende melding, en wie nog eens klikt krijgt geen vals succes maar de nette uitleg', async (_knop, doe) => {
    await open('ziekte');
    await openZiekte();
    collegaVerwijdert('ziek-cas');
    await doe();
    await meldt(GEWIJZIGD);
    server.verzoeken = [];
    await doe();
    await screen.findByText('Deze ziekmelding is niet beschikbaar');
    await waitFor(() => expect(screen.queryByLabelText('Ziek tot en met')).toBeNull());
    expect(server.verzoeken).toEqual([]);
    expect(teksten()).toEqual([GEWIJZIGD]);
    expect(stand()).toEqual(BEGIN.slice(0, 3));
  });
});

describe('Verlof vastleggen: niet dubbel zonder het te weten', () => {
  const EEN = [...BEGIN, 'c3 2027-01-11: approved t/m 2027-01-12'];

  it('het antwoord ging verloren en er wordt nog eens geklikt: eerst de lijst, en het staat er één keer', async () => {
    await open('verlof');
    await openRegistratie(CAS);
    netNaSchrijven(() => new Response('{}', { status: 502 }));
    await legVast('11/01/2027', '12/01/2027');
    await meldt('Opslaan van verlofaanvragen is mislukt.');
    expect(stand()).toEqual(EEN);
    await klik(await knop('Vastleggen'));
    await meldt('Opslaan van verlofaanvragen is mislukt.', GEWIJZIGD);
    expect(stand()).toEqual(EEN);
  });

  it.each([
    ['', async () => {}],
    [' net na een eigen beslissing', beslisZelf],
  ])('een collega legde net verlof vast voor dezelfde persoon en dagen%s: eerst dat tonen, wie dan nog klikt krijgt beide', async (_wanneer, ervoor) => {
    await open('verlof');
    elders((l) => [...l, rij('van-collega', CAS, '2027-01-12', '2027-01-13', { status: 'approved' })]);
    await ervoor();
    const vooraf = stand();
    await openRegistratie(CAS);
    await legVast('11/01/2027', '12/01/2027');
    await meldt(GEWIJZIGD);
    expect(stand()).toEqual(vooraf);
    await klik(await knop('Vastleggen'));
    await meldt(GEWIJZIGD, ...HANDELINGEN[0].zegt);
    expect(stand()).toEqual([...vooraf, 'c3 2027-01-11: approved t/m 2027-01-12']);
  });
});

describe('Verlof en Ziekte: iets anders van dezelfde persoon op die dagen wijzigde net', () => {
  describe.each([['het scherm is gewoon verouderd', async () => {}], ['net na een eigen beslissing', beslisZelf]])('%s', (_wanneer, ervoor) => {
    it.each([
      { wat: 'een collega verlengde de ziekmelding die er stond', collega: () => collegaVerzet('ziek-cas', '2026-11-20'), voor: CAS, van: '16/11/2026', tot: '17/11/2026', erbij: 'c3 2026-11-16: approved t/m 2026-11-17', dagen: 'ma 16 nov tot di 17 nov' },
      { wat: 'een collega keurde de aanvraag die er stond goed', collega: () => collegaKeurtGoed('bo'), voor: BO, van: '10/12/2026', tot: '11/12/2026', erbij: 'c2 2026-12-10: approved t/m 2026-12-11', dagen: 'do 10 dec tot vr 11 dec' },
    ])('verlof vastleggen, $wat: eerst dat tonen, wie dan nog klikt krijgt beide', async ({ collega, voor, van, tot, erbij, dagen }) => {
      await open('verlof');
      collega();
      await ervoor();
      const vooraf = stand();
      await openRegistratie(voor);
      await legVast(van, tot);
      await meldt(GEWIJZIGD);
      expect(stand()).toEqual(vooraf);
      expect(data.leaveRequests).toEqual(server.lijst);
      await klik(await knop('Vastleggen'));
      await meldt(GEWIJZIGD, HANDELINGEN[0].zegt[0], `${voor.name}: betaald verlof ${dagen} vastgelegd.`);
      expect(stand()).toEqual([...vooraf, erbij]);
    });

    it.each([
      ['legde er net verlof bij', 'betaald_verlof'],
      ['meldde net opnieuw ziek', 'ziekte'],
    ] as const)('een ziekmelding verlengen, een collega %s: eerst dat tonen, wie dan nog klikt verlengt', async (_wat, type) => {
      await open('ziekte');
      elders((l) => [...l, rij('van-collega', CAS, '2026-11-10', '2026-11-12', { status: 'approved', type })]);
      await ervoor();
      const vooraf = stand();
      await openZiekte();
      await verzetEinde('20/11/2026');
      await meldt(GEWIJZIGD);
      expect(stand()).toEqual(vooraf);
      expect(data.leaveRequests).toEqual(server.lijst);
      await verzetEinde('20/11/2026');
      await meldt(GEWIJZIGD, 'Ziekmelding bijgewerkt.');
      expect(stand()).toEqual(vooraf.map((r) => (r.startsWith('ziek-cas') ? 'ziek-cas: approved t/m 2026-11-20' : r)));
    });

    it('een ziekmelding inkorten gaat meteen door: dat zet niets dubbel, en wat erbij kwam blijft', async () => {
      await open('ziekte');
      elders((l) => [...l, rij('van-collega', CAS, '2026-11-03', '2026-11-03', { status: 'approved' })]);
      await ervoor();
      const vooraf = stand();
      await openZiekte();
      await verzetEinde('04/11/2026');
      await meldt('Ziekmelding bijgewerkt.');
      expect(stand()).toEqual(vooraf.map((r) => (r.startsWith('ziek-cas') ? 'ziek-cas: approved t/m 2026-11-04' : r)));
    });
  });
});

describe('Verlof en Ziekte: geen bereik, en het toestel geeft zijn lijst van daarstraks', () => {
  /** Zoals public/sw.js: lukt het verzoek niet, dan komt de laatst bewaarde lijst terug, met het kenmerk van de cache. */
  const geenBereik = () => {
    const bewaard = { lijst: server.lijst, nummer: `v${server.versie}` };
    return () => {
      server.tussendoor = (wat) => {
        if (wat !== 'GET /api/leave') return Promise.reject(new TypeError('Failed to fetch'));
        return new Response(JSON.stringify(bewaard.lijst), { headers: { 'content-type': 'application/json', 'x-collection-revision': bewaard.nummer, 'x-vhb-bron': 'cache' } });
      };
    };
  };
  const MISLUKT = 'Opslaan van verlofaanvragen is mislukt.';

  it('een einddatum aanpassen na een eigen opslag: gewoon mislukt, het scherm en de invoer blijven', async () => {
    await open('ziekte');
    const bereikWeg = geenBereik();
    await openZiekte();
    await verzetEinde('10/11/2026');
    await meldt('Ziekmelding bijgewerkt.');
    await openZiekte();
    bereikWeg();
    const scherm = data.leaveRequests;
    await verzetEinde('12/11/2026');
    await meldt('Ziekmelding bijgewerkt.', MISLUKT);
    expect(data.leaveRequests).toBe(scherm);
    expect((screen.getByLabelText('Ziek tot en met') as HTMLInputElement).value).toBe('12/11/2026');
    server.tussendoor = null;
    await klik(await knop('Opslaan'));
    await meldt('Ziekmelding bijgewerkt.', MISLUKT, 'Ziekmelding bijgewerkt.');
    expect(stand()).toEqual([...BEGIN.slice(0, 3), 'ziek-cas: approved t/m 2026-11-12']);
  });

  it('"Ongedaan maken" na het verwijderen: ook gewoon mislukt, en ze blijft weg uit het scherm', async () => {
    await open('ziekte');
    const bereikWeg = geenBereik();
    await openZiekte();
    await verwijderMelding();
    await meldt(...HANDELINGEN[4].zegt);
    bereikWeg();
    const scherm = data.leaveRequests;
    await maakOngedaan();
    await meldt(...HANDELINGEN[4].zegt, MISLUKT, 'Ongedaan maken is mislukt.');
    expect(data.leaveRequests).toBe(scherm);
  });

  it('verlof vastleggen na een eigen beslissing over dezelfde persoon: die beslissing blijft op het scherm staan', async () => {
    await open('verlof');
    const bereikWeg = geenBereik();
    await act(async () => { await data.decideLeave('bo', 'approved', 'pending'); });
    await openRegistratie(BO);
    bereikWeg();
    const scherm = data.leaveRequests;
    await legVast('11/12/2026', '14/12/2026');
    await meldt(MISLUKT);
    expect(data.leaveRequests).toBe(scherm);
  });
});

describe('Verlof en Ziekte: als de server of het net niet meewil, blijft alles staan', () => {
  beforeEach(async () => { await open('ziekte'); await openZiekte(); });

  it.each([
    ['er komt iets binnen tussen het lezen en het bewaren', () => netVoor('POST /api/leave', komtBinnen)],
    ['het antwoord is ouder dan de lijst op de server', () => { const oud = antwoordVanNu(); komtBinnen(); netVoor('GET /api/leave', () => oud); }],
    ['het antwoord draagt geen nummer', () => { netVoor('GET /api/leave', () => antwoordVanNu({})); komtBinnen(); }],
  ])('%s: de server weigert, de bekende melding, daarna lukt het', async (_geval, gebeurt) => {
    gebeurt();
    await verzetEinde();
    await meldt(GEWIJZIGD);
    expect(stand()).toEqual([...BEGIN, 'nieuw: pending t/m 2027-02-02']);
    await klik(await knop('Opslaan'));
    await meldt(GEWIJZIGD, 'Ziekmelding bijgewerkt.');
    expect(stand()).toEqual([...HANDELINGEN[3].na(BEGIN), 'nieuw: pending t/m 2027-02-02']);
  });

  it('de verse lijst komt niet: er vertrekt niets, en de invoer blijft staan', async () => {
    netVoor('GET /api/leave', () => new Response(JSON.stringify({ error: 'Even niet.' }), { status: 500 }));
    await verzetEinde();
    await meldt('Opslaan van verlofaanvragen is mislukt.');
    expect(posts()).toEqual([]);
    expect(stand()).toEqual(BEGIN);
    expect((screen.getByLabelText('Ziek tot en met') as HTMLInputElement).value).toBe('10/11/2026');
  });

  it('een ander account terwijl de verse lijst onderweg is: er vertrekt niets en er komt geen melding', async () => {
    let los = () => {};
    const onderweg = new Promise<void>((klaar) => { los = klaar; });
    server.tussendoor = async (wat) => { if (wat === 'GET /api/leave') await onderweg; };
    await verzetEinde();
    await act(async () => { ctx.clearLoadedCollections(); data.resetVerlof(); });
    await act(async () => { los(); });
    expect(posts()).toEqual([]);
    expect(teksten()).toEqual([]);
  });

  it('een lijst die een eigen beslissing kruiste, houdt een handeling niet meer tegen', async () => {
    let los = () => {};
    const onderweg = new Promise<void>((klaar) => { los = klaar; });
    const vanVoorDeBeslissing = antwoordVanNu();
    server.tussendoor = async (wat) => { if (wat !== 'GET /api/leave') return undefined; await onderweg; return vanVoorDeBeslissing; };
    let lezing!: Promise<void>;
    act(() => { lezing = data.fetchLeave(); });
    await beslisZelf();
    await act(async () => { los(); await lezing; });
    server.tussendoor = null;
    await verzetEinde();
    await meldt('Ziekmelding bijgewerkt.');
    expect(stand()).toEqual(['alex: approved t/m 2026-12-08', ...HANDELINGEN[3].na(BEGIN).slice(1)]);
  });
});

describe('Verlof: wat niet verandert', () => {
  it('een chauffeur: dezelfde verzoeken als vroeger, met de lijst van het scherm, en geen verzoek erbij', async () => {
    await open('verlof', ALEX);
    expect(data.leaveRequests.map((r) => r.id)).toEqual(['alex']);
    const [alex] = data.leaveRequests;
    komtBinnen(); collegaMeldtZiek();
    await vraagZelfAan();
    await meldt('Aanvraag ingediend, de planner beoordeelt ze.');
    const eigen = data.leaveRequests.at(-1)!;
    expect(eigen).toMatchObject({ userId: 'c1', startDate: '2027-01-18', endDate: '2027-01-19', status: 'pending' });
    await trekIn('alex');
    await meldt('Aanvraag ingediend, de planner beoordeelt ze.', ...HANDELINGEN[2].zegt);
    await maakOngedaan();
    await meldt('Aanvraag ingediend, de planner beoordeelt ze.', ...HANDELINGEN[2].zegt, 'Aanvraag ingediend, de planner beoordeelt ze.');
    expect(server.verzoeken).toEqual([
      { wat: 'POST /api/leave', lijst: [alex, eigen] },
      { wat: 'POST /api/leave', nummer: 'v4', lijst: [eigen] },
      { wat: 'POST /api/leave', nummer: 'v5', lijst: [eigen, alex] },
    ]);
    expect(stand()).toEqual([...BEGIN.slice(1), 'nieuw: pending t/m 2027-02-02', 'ziek-bo: approved t/m 2026-11-07', 'c1 2027-01-18: pending t/m 2027-01-19', BEGIN[0]]);
  });

  it('drie beslissingen na elkaar: drie verzoeken, geen extra', async () => {
    await open('verlof');
    for (const id of ['alex', 'bo', 'eigen']) await act(async () => { await data.decideLeave(id, 'approved', 'pending'); });
    expect(server.verzoeken.map((v) => v.wat)).toEqual(['PATCH /api/leave/alex', 'PATCH /api/leave/bo', 'PATCH /api/leave/eigen']);
  });
});
