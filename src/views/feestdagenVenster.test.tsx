import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { useEffect, useState } from 'react';
import { AppDataProvider } from '../app/AppDataContext';
import { useAppData } from '../app/useAppData';
import { VerlofFeestdagenModal } from '../components/VerlofFeestdagenModal';
import { stelExtraFeestdagenIn, verlofDagen } from '../lib/leaveBalance';
import { _resetOnlineStoreVoorTests } from '../lib/useOnline';
import type { User } from '../types';

/**
 * Het venster Feestdagen stuurt de hele lijst met extra vrije dagen. Stond het
 * al even open, of kwam de lijst nog van het begin van de sessie, dan wiste
 * Opslaan wat een ander intussen toevoegde en zette het terug wat die ander
 * verwijderde. Hier draait het venster op de echte datalaag, met een server die
 * onthoudt wat hij krijgt: geteld wordt wat er na Opslaan op de server staat.
 */

type Dag = { id: string; datum: string; naam: string };
const PAD = '/api/verlof/feestdagen';
const BRUGDAG: Dag = { id: 'a', datum: '2027-05-07', naam: 'Brugdag' };
const SLUITING: Dag = { id: 'b', datum: '2027-07-12', naam: 'Sluiting' };
const VAN_COLLEGA: Dag = { id: 'c', datum: '2027-11-12', naam: 'Van een collega' };

const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'content-type': 'application/json' } });
const storing = async () => json({ error: 'De extra vrije dagen konden niet geladen worden.' }, 500);

let dagen: Dag[];
let gelezen: number;
let bewaard: Dag[][];
/** Zo antwoordt de server op de volgende lezing (GET), of op elke zolang het staat. */
let lees: null | ((gewoon: () => Response) => Promise<Response>);
let schrijf: null | ((gewoon: () => Response) => Promise<Response>);
const meldingen: Array<{ tekst: string; opnieuw?: () => void }> = [];
vi.mock('../lib/ui', async (origineel) => ({
  ...await origineel<typeof import('../lib/ui')>(),
  notify: (tekst: string, _soort?: string, optie?: { action?: { run: () => void } }) => { meldingen.push({ tekst, opnieuw: optie?.action?.run }); },
}));

/** Een antwoord dat blijft hangen tot `los()`. Wat de server zegt ligt vast bij het vertrek. */
const traag = () => {
  let los = () => {};
  const poort = new Promise<void>((klaar) => { los = klaar; });
  return { los: () => act(async () => { los(); await poort; }), antwoord: async (gewoon: () => Response) => { const r = gewoon(); await poort; return r; } };
};

const ADMIN = { id: 'admin-1', name: 'Anna Voorbeeld', role: 'admin' } as User;
/** Wat de andere schermen tellen voor vr 7 mei tot en met ma 10 mei, bij elke tekening van de app. */
let telling: number[];
let data: ReturnType<typeof useAppData>;

function Portaal() {
  data = useAppData({ session: null, currentUser: ADMIN, dataKlaar: true, currentView: 'verlof', showToast: () => {}, meldLaadfout: () => {} });
  const [open, setOpen] = useState(false);
  useEffect(() => { void data.loadAppData(ADMIN, 'token', { wachtOpAlles: true }); }, []);
  telling.push(verlofDagen('2027-05-07', '2027-05-10'));
  return (
    <AppDataProvider value={data}>
      <button type="button" onClick={() => setOpen(true)}>Openen</button>
      <VerlofFeestdagenModal open={open} onClose={() => setOpen(false)} extra={data.feestdagenExtra} onSaved={data.zetFeestdagenExtra} />
    </AppDataProvider>
  );
}

const venster = () => within(screen.getByRole('dialog'));
const knop = (naam: string) => venster().queryByRole('button', { name: naam }) as HTMLButtonElement | null;
const veld = (naam: string) => venster().getByLabelText(naam) as HTMLInputElement;
/** Kan iemand hier iets wijzigen of bewaren? */
const teBewerken = () => {
  const dingen = [knop('Opslaan'), knop('Toevoegen'), ...venster().queryAllByLabelText(/^(Datum|Naam)$/), ...venster().queryAllByRole('button', { name: / verwijderen$/ })];
  return dingen.some((el) => el && !(el as HTMLButtonElement).disabled);
};
const rijen = () => venster().queryAllByRole('button', { name: / verwijderen$/ }).map((el) => el.getAttribute('aria-label')!.replace(' verwijderen', ''));
const opServer = () => dagen.map((d) => `${d.datum} ${d.naam}`);

const start = async () => {
  render(<Portaal />);
  await waitFor(() => expect(data.collectieStaat.feestdagen?.geslaagd).toBe(true));
  await waitFor(() => expect(data.isInitialLoad).toBe(false));
};
const open = () => act(async () => { fireEvent.click(screen.getByText('Openen')); });
const openKlaar = async () => { await open(); await waitFor(() => expect(teBewerken()).toBe(true)); };
const typ = (el: HTMLElement, tekst: string) => { fireEvent.focus(el); fireEvent.change(el, { target: { value: tekst } }); fireEvent.blur(el); };
const voegToe = (datum: string, naam: string) => { typ(veld('Datum'), datum); typ(veld('Naam'), naam); fireEvent.click(knop('Toevoegen')!); };
const klikOpslaan = () => act(async () => { fireEvent.click(knop('Opslaan')!); });
const bewaar = async (keer = 1) => { await klikOpslaan(); await waitFor(() => expect(bewaard).toHaveLength(keer)); };
/** Wat er bij het veld zelf staat, zoals een schermlezer het erbij leest. */
const uitleg = (naam: string) => (veld(naam).getAttribute('aria-describedby') ?? '').split(' ').filter(Boolean).map((id) => document.getElementById(id)?.textContent ?? '').join(' | ');
/** De focus verspringt een tik na het versturen. */
const tik = () => act(async () => { await new Promise((klaar) => { setTimeout(klaar, 5); }); });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2027-01-11T10:00:00Z') });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  dagen = [BRUGDAG, SLUITING];
  gelezen = 0;
  bewaard = [];
  lees = null;
  schrijf = null;
  telling = [];
  meldingen.length = 0;
  vi.stubGlobal('matchMedia', (query: string) => ({ matches: query.includes('reduce'), media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    if (String(url) !== PAD) return json([]);
    if (init?.method === 'PUT') {
      const gewoon = () => {
        dagen = (JSON.parse(String(init.body)) as { extra: Dag[] }).extra;
        bewaard.push(dagen);
        return json({ extra: dagen });
      };
      return schrijf ? schrijf(gewoon) : gewoon();
    }
    gelezen += 1;
    const gewoon = () => json({ extra: dagen });
    return lees ? lees(gewoon) : gewoon();
  }));
});
afterEach(() => { cleanup(); _resetOnlineStoreVoorTests(); stelExtraFeestdagenIn([]); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('wat een collega intussen deed, blijft staan', () => {
  it('sinds het begin van de sessie: het venster toont de lijst van nu, en Opslaan houdt de dag van de collega', async () => {
    await start();
    dagen = [BRUGDAG, SLUITING, VAN_COLLEGA];
    await openKlaar();
    expect(rijen()).toEqual(['Brugdag', 'Sluiting', 'Van een collega']);
    voegToe('24/12/2027', 'Kerstavond');
    await bewaar();
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-11-12 Van een collega', '2027-12-24 Kerstavond']);
  });

  it('terwijl dit venster al openstaat: een dag erbij blijft, een verwijderde dag komt niet terug', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    dagen = [SLUITING, VAN_COLLEGA];
    await bewaar();
    expect(opServer()).toEqual(['2027-07-12 Sluiting', '2027-11-12 Van een collega', '2027-12-24 Kerstavond']);
    expect(data.feestdagenExtra).toEqual(dagen);
  });

  it('wie zelf een dag verwijdert, haalt alleen die dag weg', async () => {
    await start();
    await openKlaar();
    fireEvent.click(knop('Brugdag verwijderen')!);
    dagen = [...dagen, VAN_COLLEGA];
    await bewaar();
    expect(opServer()).toEqual(['2027-07-12 Sluiting', '2027-11-12 Van een collega']);
  });

  it('kozen ze allebei dezelfde dag, dan blijft die van de collega en staat de dag er één keer', async () => {
    await start();
    await openKlaar();
    voegToe('12/11/2027', 'Van mij');
    dagen = [...dagen, VAN_COLLEGA];
    await bewaar();
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-11-12 Van een collega']);
  });
});

describe('wijzigen kan pas als de lezing van dit openen binnen is', () => {
  it('een trage lezing: tot dan staat alles vast', async () => {
    await start();
    const t = traag();
    lees = t.antwoord;
    await open();
    expect(teBewerken()).toBe(false);
    await t.los();
    await waitFor(() => expect(teBewerken()).toBe(true));
    expect(knop('Opslaan')!.disabled).toBe(false);
  });

  it('duurt ze lang, dan staat dat er na een seconde bij; niet voor wie minder beweging vroeg, want daar wacht de tekst niet', async () => {
    await start();
    const t = traag();
    lees = t.antwoord;
    await open();
    expect(venster().queryByText('Laden…')).toBeNull();
    vi.stubGlobal('matchMedia', (query: string) => ({ matches: false, media: query, addEventListener: () => undefined, removeEventListener: () => undefined }));
    fireEvent.click(knop('Volgend jaar')!);
    expect(venster().getByText('Laden…').style.animationDelay).toBe('1s');
    await t.los();
    await waitFor(() => expect(teBewerken()).toBe(true));
    expect(venster().queryByText('Laden…')).toBeNull();
  });

  it('mislukt ze, dan de Foutkaart en geen Opslaan, ook met een lijst van eerder; opnieuw proberen maakt ze vrij', async () => {
    await start();
    lees = storing;
    await open();
    await waitFor(() => expect(venster().getByRole('alert').textContent).toContain('De extra vrije dagen konden niet laden.'), { timeout: 3000 });
    expect(teBewerken()).toBe(false);
    expect(knop('Opslaan')).toBeNull();
    lees = null;
    dagen = [BRUGDAG, VAN_COLLEGA];
    fireEvent.click(knop('Opnieuw proberen')!);
    await waitFor(() => expect(knop('Opslaan')?.disabled).toBe(false));
    expect(rijen()).toEqual(['Brugdag', 'Van een collega']);
  });

  it('zonder bereik zegt de kaart dat je offline bent, en weer online niet meer', async () => {
    await start();
    lees = async () => { throw new TypeError('Failed to fetch'); };
    await open();
    await waitFor(() => expect(venster().getByRole('alert').textContent).toContain('De extra vrije dagen konden niet laden.'), { timeout: 3000 });
    expect(venster().getByRole('alert').textContent).not.toContain('offline');
    act(() => { window.dispatchEvent(new Event('offline')); });
    expect(venster().getByRole('alert').textContent).toContain('Je bent offline; probeer opnieuw zodra er bereik is.');
    await act(async () => { window.dispatchEvent(new Event('online')); });
    await waitFor(() => expect(venster().getByRole('alert').textContent).not.toContain('offline'));
  });

  it('elk openen leest opnieuw, ook als het vorige goed ging', async () => {
    await start();
    await openKlaar();
    await act(async () => { fireEvent.click(knop('Annuleren')!); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const t = traag();
    lees = t.antwoord;
    const voor = gelezen;
    await open();
    expect(gelezen).toBe(voor + 1);
    expect(teBewerken()).toBe(false);
    await t.los();
    await waitFor(() => expect(teBewerken()).toBe(true));
  });
});

describe('wat iemand al typte of koos, verdwijnt niet', () => {
  it.each(['gelukt', 'mislukt'])('een lezing die later nog binnenkomt (%s) laat de velden, de eigen dag en Opslaan staan', async (hoe) => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    typ(veld('Datum'), '31/12/2027');
    typ(veld('Naam'), 'Oudejaar');
    dagen = [...dagen, VAN_COLLEGA];
    if (hoe === 'mislukt') lees = storing;
    await act(async () => { await data.herlaadCollectie('feestdagen'); });
    expect(data.collectieStaat.feestdagen.mislukt).toBe(hoe === 'mislukt');
    expect(veld('Datum').value).toBe('31/12/2027');
    expect(veld('Naam').value).toBe('Oudejaar');
    expect(rijen()).toEqual(hoe === 'mislukt' ? ['Brugdag', 'Sluiting', 'Kerstavond'] : ['Brugdag', 'Sluiting', 'Van een collega', 'Kerstavond']);
    expect(knop('Opslaan')!.disabled).toBe(false);
  });

  it.each([
    { geval: 'een storing', antwoord: storing },
    { geval: 'een antwoord zonder lijst', antwoord: async () => json({}) },
  ])('bij $geval net vóór het bewaren vertrekt er niets; opnieuw proberen bewaart ook wat er intussen bijkwam', async ({ antwoord }) => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    lees = antwoord;
    await klikOpslaan();
    await waitFor(() => expect(meldingen).toHaveLength(1), { timeout: 3000 });
    expect(meldingen[0].tekst).toMatch(/^Opslaan is mislukt\./);
    expect(bewaard).toEqual([]);
    expect(rijen()).toEqual(['Brugdag', 'Sluiting', 'Kerstavond']);
    lees = null;
    voegToe('31/12/2027', 'Oudejaar');
    await act(async () => { meldingen[0].opnieuw!(); });
    await waitFor(() => expect(bewaard).toHaveLength(1));
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-12-24 Kerstavond', '2027-12-31 Oudejaar']);
  });

  it('tijdens het bewaren staat alles vast: wat je dan nog typt, zou met het venster verdwijnen', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    const t = traag();
    schrijf = t.antwoord;
    await klikOpslaan();
    await waitFor(() => expect(bewaard).toHaveLength(1));
    expect(teBewerken()).toBe(false);
    await t.los();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('"Opnieuw proberen" terwijl er al bewaard wordt, bewaart niet nog eens', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    lees = async () => json({ error: 'Te veel verzoeken.' }, 429);
    await klikOpslaan();
    await waitFor(() => expect(meldingen).toHaveLength(1));
    lees = null;
    const t = traag();
    schrijf = t.antwoord;
    await bewaar();
    const voor = gelezen;
    await act(async () => { meldingen[0].opnieuw!(); });
    expect(gelezen).toBe(voor);
    await t.los();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bewaard).toHaveLength(1);
  });

  it('venster gesloten en opnieuw geopend: "Opnieuw proberen" van daarvoor wist niets en zegt niet "opgeslagen"', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    lees = storing;
    await klikOpslaan();
    await waitFor(() => expect(meldingen).toHaveLength(1), { timeout: 3000 });
    lees = null;
    await act(async () => { fireEvent.click(knop('Annuleren')!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Niet bewaren' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    dagen = [...dagen, VAN_COLLEGA];
    await openKlaar();
    typ(veld('Naam'), 'Oudejaar');
    await act(async () => { meldingen[0].opnieuw!(); });
    await act(async () => { await new Promise((klaar) => { setTimeout(klaar, 50); }); });
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-11-12 Van een collega']);
    expect(meldingen).toHaveLength(1);
    expect(veld('Naam').value).toBe('Oudejaar');
  });

  it('een dag die bewaard raakte zonder antwoord, is daarna nog te verwijderen', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    schrijf = async (gewoon) => { gewoon(); throw new TypeError('Failed to fetch'); };
    await bewaar();
    await waitFor(() => expect(meldingen).toHaveLength(1));
    schrijf = null;
    fireEvent.click(knop('Kerstavond verwijderen')!);
    await bewaar(2);
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting']);
  });
});

describe('een ingetikte dag waarvoor niemand op Toevoegen drukte', () => {
  it.each(['Opslaan', 'Enter in Datum'])('volledig en juist: ze gaat mee met %s', async (hoe) => {
    await start();
    await openKlaar();
    typ(veld('Naam'), ' Kerstavond ');
    if (hoe === 'Opslaan') {
      typ(veld('Datum'), '24/12/2027');
      await klikOpslaan();
    } else {
      const datum = veld('Datum');
      fireEvent.focus(datum);
      fireEvent.change(datum, { target: { value: '24/12/2027' } });
      fireEvent.keyDown(datum, { key: 'Enter' });
      await act(async () => { fireEvent.submit(datum.form!); });
    }
    await waitFor(() => expect(bewaard).toHaveLength(1));
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-12-24 Kerstavond']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it.each([
    { geval: 'alleen een datum', datum: '24/12/2027', naam: '', bij: 'Naam', reden: 'Geef de dag een naam.' },
    { geval: 'een naam van alleen spaties', datum: '24/12/2027', naam: '  ', bij: 'Naam', reden: 'Geef de dag een naam.' },
    { geval: 'alleen een naam', datum: '', naam: 'Kerstavond', bij: 'Datum', reden: 'Kies een datum.' },
    { geval: 'een dag die niet bestaat', datum: '31/06/2027', naam: 'Kerstavond', bij: 'Datum', reden: 'Die dag bestaat niet.' },
    { geval: 'een wettelijke feestdag', datum: '21/07/2027', naam: 'Kerstavond', bij: 'Datum', reden: 'Die dag is al een wettelijke feestdag.' },
    { geval: 'een dag uit de lijst', datum: '07/05/2027', naam: 'Kerstavond', bij: 'Datum', reden: 'Die dag staat al in de lijst.' },
  ])('$geval: er bewaart niets, en bij het veld staat waarom; verbeterd gaat ze mee', async ({ datum, naam, bij, reden }) => {
    await start();
    await openKlaar();
    fireEvent.click(knop('Sluiting verwijderen')!);
    if (datum) typ(veld('Datum'), datum);
    if (naam) typ(veld('Naam'), naam);
    const voor = gelezen;
    await klikOpslaan();
    await tik();
    expect(bewaard).toEqual([]);
    expect(gelezen).toBe(voor);
    expect(meldingen).toEqual([]);
    expect(uitleg(bij)).toBe(reden);
    expect(venster().getAllByRole('alert')).toHaveLength(1);
    expect(document.activeElement).toBe(veld(bij));
    expect([veld('Datum').value, veld('Naam').value]).toEqual([datum, naam]);
    expect(knop('Opslaan')!.disabled).toBe(false);

    typ(veld('Datum'), '24/12/2027');
    typ(veld('Naam'), 'Kerstavond');
    await bewaar();
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-12-24 Kerstavond']);
  });

  it.each(['het lezen', 'het schrijven'])('mislukt daarna %s: de dag staat in de lijst en gaat mee bij "Opnieuw proberen"', async (wat) => {
    await start();
    await openKlaar();
    typ(veld('Datum'), '24/12/2027');
    typ(veld('Naam'), 'Kerstavond');
    if (wat === 'het lezen') lees = storing; else schrijf = storing;
    await klikOpslaan();
    await waitFor(() => expect(meldingen).toHaveLength(1), { timeout: 3000 });
    expect(bewaard).toEqual([]);
    expect(rijen()).toEqual(['Brugdag', 'Sluiting', 'Kerstavond']);
    expect([veld('Datum').value, veld('Naam').value]).toEqual(['', '']);
    lees = null;
    schrijf = null;
    await act(async () => { meldingen[0].opnieuw!(); });
    await waitFor(() => expect(bewaard).toHaveLength(1));
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-12-24 Kerstavond']);
  });

  it('"Opnieuw proberen" in de melding gaat langs dezelfde controle', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    schrijf = storing;
    await klikOpslaan();
    await waitFor(() => expect(meldingen).toHaveLength(1), { timeout: 3000 });
    schrijf = null;
    typ(veld('Datum'), '31/06/2027');
    await act(async () => { meldingen[0].opnieuw!(); });
    await tik();
    expect(bewaard).toEqual([]);
    expect(uitleg('Datum')).toBe('Die dag bestaat niet.');
    expect(document.activeElement).toBe(veld('Datum'));
    expect(veld('Datum').value).toBe('31/06/2027');
  });
});

describe('een opslag die mislukt, en wat er daarna nog gebeurt', () => {
  /** Brugdag verwijderd en Kerstavond ingetikt, en die opslag mislukt. Daarna werkt de server weer. */
  const mislukt = async () => {
    await start();
    await openKlaar();
    fireEvent.click(knop('Brugdag verwijderen')!);
    typ(veld('Datum'), '24/12/2027');
    typ(veld('Naam'), 'Kerstavond');
    schrijf = storing;
    await klikOpslaan();
    await waitFor(() => expect(meldingen).toHaveLength(1), { timeout: 3000 });
    schrijf = null;
  };
  const nietBewaren = async () => {
    await act(async () => { fireEvent.click(knop('Annuleren')!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Niet bewaren' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  };
  const opnieuw = () => act(async () => { meldingen[0].opnieuw!(); });

  it.each(['Opslaan', '"Opnieuw proberen"'])('na Enter in Datum staat de dag alleen nog in de lijst, de focus blijft in Datum, en %s bewaart ze', async (hoe) => {
    await start();
    await openKlaar();
    typ(veld('Naam'), 'Kerstavond');
    const datum = veld('Datum');
    act(() => datum.focus());
    fireEvent.change(datum, { target: { value: '24/12/2027' } });
    fireEvent.keyDown(datum, { key: 'Enter' });
    schrijf = storing;
    await act(async () => { fireEvent.submit(datum.form!); });
    await waitFor(() => expect(meldingen).toHaveLength(1), { timeout: 3000 });
    schrijf = null;
    expect(rijen()).toEqual(['Brugdag', 'Sluiting', 'Kerstavond']);
    expect([veld('Datum').value, veld('Naam').value]).toEqual(['', '']);
    await waitFor(() => expect(document.activeElement).toBe(veld('Datum')));

    act(() => veld('Datum').blur());
    if (hoe === 'Opslaan') await klikOpslaan(); else await opnieuw();
    await waitFor(() => expect(bewaard).toHaveLength(1));
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-12-24 Kerstavond']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('wie tijdens het bewaren al ergens anders staat, blijft daar staan', async () => {
    await start();
    await openKlaar();
    typ(veld('Datum'), '24/12/2027');
    typ(veld('Naam'), 'Kerstavond');
    const t = traag();
    schrijf = () => t.antwoord(() => json({ error: 'Te veel verzoeken.' }, 429));
    act(() => knop('Opslaan')!.focus());
    await klikOpslaan();
    act(() => knop('Volgend jaar')!.focus());
    await t.los();
    await waitFor(() => expect(meldingen).toHaveLength(1));
    await waitFor(() => expect(teBewerken()).toBe(true));
    expect(document.activeElement).toBe(knop('Volgend jaar'));
  });

  it.each([
    { daarna: 'een hele dag getypt', doe: () => { typ(veld('Datum'), '31/12/2027'); typ(veld('Naam'), 'Oudejaar'); } },
    { daarna: 'een halve dag getypt', doe: () => { typ(veld('Naam'), 'Oudejaar'); } },
    { daarna: 'een dag toegevoegd', doe: () => { voegToe('31/12/2027', 'Oudejaar'); } },
    { daarna: 'een dag verwijderd', doe: () => { fireEvent.click(knop('Sluiting verwijderen')!); } },
  ])('$daarna en dan Niet bewaren: "Opnieuw proberen" neemt alleen mee wat toen niet bewaard raakte', async ({ doe }) => {
    await mislukt();
    doe();
    await nietBewaren();
    await opnieuw();
    await waitFor(() => expect(meldingen).toHaveLength(2));
    expect(opServer()).toEqual(['2027-07-12 Sluiting', '2027-12-24 Kerstavond']);
    expect(bewaard).toHaveLength(1);
  });

  it('de dag zelf weer uit de lijst gehaald en dan Niet bewaren: "Opnieuw proberen" bewaart ze niet alsnog', async () => {
    await mislukt();
    fireEvent.click(knop('Kerstavond verwijderen')!);
    await nietBewaren();
    await opnieuw();
    await waitFor(() => expect(meldingen).toHaveLength(2));
    expect(opServer()).toEqual(['2027-07-12 Sluiting']);
  });
});

describe('de uitleg bij Datum', () => {
  const AL_IN_DE_LIJST = 'Die dag staat al in de lijst.';
  const druk = (naam: string) => act(async () => { fireEvent.click(knop(naam)!); });

  it.each(['Opslaan', 'Toevoegen'])('gaat weg zodra iemand daar typt, niet pas bij het verlaten; staat er weer dezelfde dag, dan komt ze terug bij %s', async (naam) => {
    await start();
    await openKlaar();
    typ(veld('Datum'), '07/05/2027');
    typ(veld('Naam'), 'Kerstavond');
    await druk(naam);
    await tik();
    const datum = veld('Datum');
    expect(uitleg('Datum')).toBe(AL_IN_DE_LIJST);

    fireEvent.focus(datum);
    fireEvent.change(datum, { target: { value: '07/05/202' } });
    expect(uitleg('Datum')).toBe('');
    expect(venster().queryByRole('alert')).toBeNull();
    expect(datum.getAttribute('aria-invalid')).toBeNull();
    fireEvent.change(datum, { target: { value: '07/05/2027' } });
    fireEvent.blur(datum);
    expect(uitleg('Datum')).toBe('');

    await druk(naam);
    await tik();
    expect(uitleg('Datum')).toBe(AL_IN_DE_LIJST);
    expect(bewaard).toEqual([]);
    expect(rijen()).toEqual(['Brugdag', 'Sluiting']);
  });

  it('blijft staan als iemand in Naam typt, en gaat weg bij een keuze in de kalender', async () => {
    await start();
    await openKlaar();
    typ(veld('Datum'), '07/05/2027');
    typ(veld('Naam'), 'Kerstavond');
    await druk('Toevoegen');
    typ(veld('Naam'), 'Kerst');
    expect(uitleg('Datum')).toBe(AL_IN_DE_LIJST);

    await druk('Kalender openen');
    await act(async () => { fireEvent.click(screen.getByRole('gridcell', { name: /\b14 mei 2027/ })); });
    await waitFor(() => expect(screen.getAllByRole('dialog')).toHaveLength(1));
    expect(uitleg('Datum')).toBe('');
    expect(veld('Datum').value).toBe('14/05/2027');
    await bewaar();
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-05-14 Kerst', '2027-07-12 Sluiting']);
  });
});

describe('een opslag die pas later klaar is', () => {
  it('sluit het venster niet dat intussen opnieuw openging; wie erin staat, werkt gewoon verder', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    const t = traag();
    schrijf = t.antwoord;
    await bewaar();
    await act(async () => { fireEvent.click(knop('Sluiten')!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Niet bewaren' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await open();
    await t.los();
    await waitFor(() => expect(meldingen.map((m) => m.tekst)).toEqual(['Extra vrije dagen opgeslagen, de verloftelling rekent er meteen mee.']));
    await waitFor(() => expect(teBewerken()).toBe(true));
    expect(rijen()).toEqual(['Brugdag', 'Sluiting', 'Kerstavond']);
    schrijf = null;
    voegToe('31/12/2027', 'Oudejaar');
    await bewaar(2);
    expect(opServer()).toEqual(['2027-05-07 Brugdag', '2027-07-12 Sluiting', '2027-12-24 Kerstavond', '2027-12-31 Oudejaar']);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });
});

describe('de andere schermen tellen met de lijst van nu', () => {
  it.each(['de oude lijst', 'een fout'])('de lezing van het begin van de sessie geeft pas na een opslag antwoord, met %s: ze telt niet meer', async (wat) => {
    const t = traag();
    // 429: die herhaalt de API-laag niet vanzelf, een 500 wel.
    lees = async (gewoon) => { const oud = await t.antwoord(gewoon); return wat === 'een fout' ? json({ error: 'Te veel verzoeken.' }, 429) : oud; };
    render(<Portaal />);
    await waitFor(() => expect(gelezen).toBe(1));
    await waitFor(() => expect(data.isInitialLoad).toBe(false));
    lees = null;
    await openKlaar();
    fireEvent.click(knop('Brugdag verwijderen')!);
    await bewaar();
    await waitFor(() => expect(telling.at(-1)).toBe(3));
    await t.los();
    await act(async () => { await data.fetchUpdates(); });
    expect(data.feestdagenExtra).toEqual([SLUITING]);
    expect(telling.at(-1)).toBe(3);
    expect(data.collectieStaat.feestdagen).toEqual({ geslaagd: true, mislukt: false });
  });

  it('een lezing die nog liep toen iemand op Opslaan drukte: ze zet de oude lijst niet terug', async () => {
    await start();
    await openKlaar();
    fireEvent.click(knop('Brugdag verwijderen')!);
    const t = traag();
    lees = t.antwoord;
    await act(async () => { void data.herlaadCollectie('feestdagen'); });
    lees = null;
    await bewaar();
    await waitFor(() => expect(telling.at(-1)).toBe(3));
    await t.los();
    await act(async () => { await data.fetchUpdates(); });
    expect(data.feestdagenExtra).toEqual([SLUITING]);
    expect(telling.at(-1)).toBe(3);
  });
});

describe('vangrails, ook vóór deze wijziging groen', () => {
  it('de telling op de andere schermen blijft gelijk terwijl het venster leest, en volgt pas bij een andere lijst', async () => {
    await start();
    const t = traag();
    telling = [];
    dagen = [SLUITING];
    lees = t.antwoord;
    await act(async () => { void data.herlaadCollectie('feestdagen'); });
    await act(async () => { await data.fetchUpdates(); });
    expect(new Set(telling)).toEqual(new Set([2]));
    await t.los();
    await waitFor(() => expect(telling.at(-1)).toBe(3));
    expect(new Set(telling)).toEqual(new Set([2, 3]));
  });

  it('sluiten vraagt niets als er niets te bewaren is, ook niet na een eigen dag die weer wegging', async () => {
    await start();
    await openKlaar();
    voegToe('24/12/2027', 'Kerstavond');
    fireEvent.click(knop('Kerstavond verwijderen')!);
    await act(async () => { fireEvent.click(knop('Annuleren')!); });
    expect(screen.queryByText('Wijzigingen niet bewaren?')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(bewaard).toEqual([]);
  });

  it.each(['een dag erbij', 'een dag weg'])('%s en niet bewaard: sluiten vraagt het eerst, en heropend staat er wat de server heeft', async (wat) => {
    await start();
    await openKlaar();
    if (wat === 'een dag erbij') voegToe('24/12/2027', 'Kerstavond'); else fireEvent.click(knop('Sluiting verwijderen')!);
    await act(async () => { fireEvent.click(knop('Annuleren')!); });
    await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Niet bewaren' })); });
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await openKlaar();
    expect(rijen()).toEqual(['Brugdag', 'Sluiting']);
    expect(bewaard).toEqual([]);
  });
});
