// @vitest-environment node
import { api, baseUrl, invalidateUsersCache, mem } from './harnas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { leegTechniek, melding, techniek, techniekTabel, voertuig } from './techniekDatabase';
import { EXIF, KLEURPROFIEL, OPMERKING, PHOTOSHOP, alsTekst, foto } from './proefJpeg';
import { vergeetFotoKolom } from '../../api/_lib/defectFotoStorage';

/**
 * De foto bij een defect langs de echte adressen: met de echte aanmelding, de
 * echte rechten en de echte opslag, op tabellen en een bucket in het geheugen.
 * Alles is verzonnen; de "foto's" zijn losse blokken zonder echt beeld.
 *
 * Chauffeur A (id 3) is de melder, Chauffeur B (id 4) is iemand anders.
 */
const A = 'tok-a'; const B = 'tok-b'; const TECHNIEKER = 'tok-tech'; const PLANNER = 'tok-planner'; const ADMIN = 'tok-admin';
const NIET_GEVONDEN = { status: 404, json: { error: 'Melding niet gevonden.' } };
const GEEN_FOTO = { status: 404, json: { error: 'Bij deze melding zit geen foto.' } };
const behandeld = (currentStatus: string) => ({ status: 409, json: { error: 'Deze melding is al behandeld, de foto wijzigen kan niet meer.', currentStatus } });

/** De bucket. `faalt` zegt bij welke aanroep Storage een fout geeft, `wacht` laat een bewaring hangen. */
const bucket = {
  bestanden: new Map<string, Buffer>(), faalt: null as null | ((wat: string, pad: string, inhoud?: Buffer) => boolean),
  wacht: null as null | ((pad: string, inhoud: Buffer) => Promise<void> | undefined), aanroepen: [] as string[],
};
const STUK = { message: 'Storage doet het niet', status: 500 };
const opslag = (naam: string) => ({
  upload: async (pad: string, inhoud: Buffer, keuzes: { contentType: string; upsert: boolean; cacheControl: string }) => {
    bucket.aanroepen.push(`bewaar ${naam}/${pad}`);
    expect(keuzes).toEqual({ contentType: 'image/jpeg', upsert: true, cacheControl: '0' });
    await bucket.wacht?.(pad, inhoud);
    if (bucket.faalt?.('bewaar', pad, inhoud)) return { data: null, error: STUK };
    bucket.bestanden.set(`${naam}/${pad}`, inhoud);
    mem.opslag.add(`${naam}/${pad}`);
    return { data: { path: pad }, error: null };
  },
  download: async (pad: string) => {
    bucket.aanroepen.push(`lees ${naam}/${pad}`);
    if (bucket.faalt?.('lees', pad)) return { data: null, error: STUK };
    const b = mem.opslag.has(`${naam}/${pad}`) ? bucket.bestanden.get(`${naam}/${pad}`) : undefined;
    return b ? { data: new Blob([new Uint8Array(b)]), error: null } : { data: null, error: { message: 'Object not found', status: 400, statusCode: '404' } };
  },
});

let spionnen: Array<{ mockRestore: () => void }> = [];
beforeEach(async () => {
  mem.users.push({ id: '5', name: 'Technieker T', email: 'tech@vhb.be', role: 'technieker', isActive: true });
  mem.devices.push({ userId: '5', deviceToken: 'dev-ok', name: 'Tablet garage', status: 'approved', createdAt: '', lastSeenAt: '', approvedAt: '', approvedBy: 'auto' });
  invalidateUsersCache();
  leegTechniek();
  techniek.fotoKolom = true;
  techniek.rijen.vehicles = [voertuig('v1', { busnr: '990001', kort_nr: 61 })];
  techniek.rijen.vehicle_defects = [
    melding('open', { fotos: [], omschrijving: 'Deur sluit slecht' }), melding('klaar', { fotos: [], status: 'uitgevoerd' }), melding('weg', { fotos: [], status: 'geannuleerd' }),
  ];
  bucket.bestanden = new Map(); bucket.faalt = null; bucket.wacht = null; bucket.aanroepen = [];
  mem.supabaseAdmin = { storage: { from: opslag } };
  vergeetFotoKolom();
  const { db } = await import('../../api/_lib/db.js') as any;
  const gewoon = db.from;
  spionnen.push(vi.spyOn(db, 'from').mockImplementation((tabel: any) => (tabel in techniek.rijen ? techniekTabel(tabel) : gewoon(tabel))));
});
afterEach(() => { spionnen.forEach((s) => s.mockRestore()); spionnen = []; });

const beelden = (merk = 'eerste') => ({ groot: alsTekst(foto(`${merk}-groot`)), klein: alsTekst(foto(`${merk}-klein`, { breedte: 320, hoogte: 240 })) });
const vraag = async (methode: string, id: string, token: string, body?: unknown, deel = '') => {
  const { status, json } = await api(methode, `/api/defecten/${id}/foto${deel}`, { token, body });
  return { status, json };
};
const stuur = (id = 'open', token = A, merk?: string) => vraag('POST', id, token, beelden(merk));
const wis = (id = 'open', token = A) => vraag('DELETE', id, token);
/** Het beeld zelf: `api()` leest alleen json. */
const beeld = async (id = 'open', token = A, maat = 'groot') => {
  const res = await fetch(`${baseUrl}/api/defecten/${id}/foto?maat=${maat}`, { headers: { Authorization: `Bearer ${token}`, 'X-Device-Token': 'dev-ok' } });
  return { status: res.status, koppen: res.headers, bytes: Buffer.from(await res.arrayBuffer()) };
};
const rij = (id = 'open') => techniek.rijen.vehicle_defects.find((r) => r.id === id)!;
const inBucket = () => [...mem.opslag].filter((k) => k.startsWith('defect-fotos/')).sort();
/** Een foto op een plaats leggen zonder de route, bijvoorbeeld bij een gesloten melding. */
const leg = (id: string, merk = 'er-al') => {
  rij(id).fotos = [{ slot: 1, sizeBytes: 10, uploadedAt: '2026-06-01T08:00:00.000Z' }];
  for (const maat of ['groot', 'klein']) { mem.opslag.add(`defect-fotos/${id}-1-${maat}.jpg`); bucket.bestanden.set(`defect-fotos/${id}-1-${maat}.jpg`, foto(`${merk}-${maat}`)); }
};

describe('een foto bewaren en tonen', () => {
  it('de melder stuurt een foto: twee bestanden op een vaste plaats, en de lijst zegt dat er een is', async () => {
    expect(await stuur()).toEqual({ status: 201, json: { foto: true } });
    expect(inBucket()).toEqual(['defect-fotos/open-1-groot.jpg', 'defect-fotos/open-1-klein.jpg']);
    expect(rij().fotos).toEqual([{ slot: 1, sizeBytes: foto('eerste-groot').length, uploadedAt: expect.stringMatching(/^2026-06-15T10:00:00\.\d{9}Z$/) }]);
    const { json } = await api('GET', '/api/defecten?mijn=1&status=open', { token: A });
    expect(json).toEqual([expect.objectContaining({ id: 'open', foto: true })]);
    // De plaats, de grootte en het uur blijven op de server.
    expect(JSON.stringify(json)).not.toMatch(/fotos|slot|sizeBytes|\.jpg/);
  });

  it('geeft per maat het beeld, nooit uit een cache, en zonder maat het grote', async () => {
    await stuur();
    for (const [maat, merk] of [['groot', 'eerste-groot'], ['klein', 'eerste-klein']]) {
      const { status, koppen, bytes } = await beeld('open', A, maat);
      expect(status).toBe(200);
      expect(bytes.includes(merk), maat).toBe(true);
      expect(['cache-control', 'content-type', 'x-content-type-options', 'content-disposition', 'etag'].map((k) => koppen.get(k))).toEqual(['no-store', 'image/jpeg', 'nosniff', 'inline', null]);
    }
    const zonder = await fetch(`${baseUrl}/api/defecten/open/foto`, { headers: { Authorization: `Bearer ${A}`, 'X-Device-Token': 'dev-ok' } });
    expect(Buffer.from(await zonder.arrayBuffer()).includes('eerste-groot')).toBe(true);
  });

  it('opnieuw sturen vervangt de vorige: één foto, dezelfde plaats', async () => {
    await stuur('open', A, 'eerste');
    expect((await stuur('open', A, 'tweede')).status).toBe(201);
    expect(inBucket()).toHaveLength(2);
    expect(rij().fotos).toHaveLength(1);
    expect((await beeld()).bytes.includes('tweede-groot')).toBe(true);
    expect(techniek.rijen.vehicle_defects).toHaveLength(3);
  });

  it('haalt plaats, toestel, maker en opmerkingen eruit, en laat het kleurprofiel staan', async () => {
    const vol = { groot: alsTekst(foto('g', { extra: [EXIF, KLEURPROFIEL, PHOTOSHOP, OPMERKING] })), klein: alsTekst(foto('k', { breedte: 320, hoogte: 240, extra: [EXIF] })) };
    expect((await vraag('POST', 'open', A, vol)).status).toBe(201);
    for (const b of bucket.bestanden.values()) expect(b.toString('latin1')).not.toMatch(/Exif|GPS|toestel|Photoshop|gemaakt door/);
    expect(bucket.bestanden.get('defect-fotos/open-1-groot.jpg')).toEqual(foto('g', { extra: [KLEURPROFIEL] }));
  });

  it('de server kiest de plaats: wat de client meestuurt telt niet', async () => {
    const res = await vraag('POST', 'open', A, { ...beelden(), pad: '../backups/x.jpg', slot: 3, id: 'klaar', filename: 'x.html' });
    expect(res.status).toBe(201);
    expect(inBucket()).toEqual(['defect-fotos/open-1-groot.jpg', 'defect-fotos/open-1-klein.jpg']);
    expect(rij('klaar').fotos).toEqual([]);
  });

  it('een foto sturen is geen nieuwe melding: geen bericht en geen regel in Activiteit', async () => {
    mem.activity = []; mem.pushesSent = [];
    await stuur();
    expect([mem.activity, mem.pushesSent]).toEqual([[], []]);
  });
});

describe('alleen een echte, kleine jpg', () => {
  const goed = beelden();
  const met = (maat: 'groot' | 'klein', tekst: string) => ({ ...goed, [maat]: tekst });
  const png = alsTekst(Buffer.from([0x89, 0x50, 0x4e, 0x47]));
  it.each([
    ['geen inhoud', {}, 400, 'Stuur de foto als jpg.'],
    ['alleen het grote beeld', { groot: goed.groot }, 400, 'Stuur de foto als jpg.'],
    ['een lijst in plaats van tekst', { groot: [goed.groot], klein: 5 }, 400, 'Stuur de foto als jpg.'],
    ['een ander soort bestand', met('groot', alsTekst(foto('x'), 'image/png')), 400, 'Stuur de foto als jpg.'],
    ['een png die zich jpg noemt', met('groot', png), 400, 'Dit bestand is geen geldige jpg.'],
    ['een pagina die zich jpg noemt', met('klein', alsTekst(Buffer.from('<html><script>1</script>'))), 400, 'Dit bestand is geen geldige jpg.'],
    ['een halve jpg', met('groot', alsTekst(foto('x').subarray(0, 60))), 400, 'Dit bestand is geen geldige jpg.'],
    ['een groot beeld boven 1,5 MB', met('groot', alsTekst(foto('x', { bytes: 1_572_864 }))), 413, 'De foto is te groot (hoogstens 1,5 MB).'],
    ['een klein beeld boven 150 kB', met('klein', alsTekst(foto('x', { breedte: 320, hoogte: 240, bytes: 153_600 }))), 413, 'De foto is te groot (hoogstens 150 kB).'],
    ['te veel beeldpunten in het grote beeld', met('groot', alsTekst(foto('x', { breedte: 20000, hoogte: 20000 }))), 400, 'De foto heeft te veel beeldpunten (hoogstens 4096 langs de langste zijde).'],
    ['te veel beeldpunten in het kleine beeld', met('klein', alsTekst(foto('x', { breedte: 200, hoogte: 5000 }))), 400, 'De foto heeft te veel beeldpunten (hoogstens 640 langs de langste zijde).'],
  ])('%s: geweigerd, en er verandert niets', async (_wat, body, status, error) => {
    leg('open');
    const voor = structuredClone(rij());
    expect(await vraag('POST', 'open', A, body)).toEqual({ status, json: { error } });
    expect(rij()).toEqual(voor);
    expect(bucket.aanroepen).toEqual([]);
  });

  it('net onder de grens mag', async () => {
    const leeg = foto('x').length;
    const vol = { groot: alsTekst(foto('x', { bytes: 1_572_864 - leeg })), klein: alsTekst(foto('x', { breedte: 320, hoogte: 240, bytes: 153_600 - leeg })) };
    expect((await vraag('POST', 'open', A, vol)).status).toBe(201);
  });

  it('een onbekende maat krijgt geen beeld', async () => {
    leg('open');
    for (const deel of ['?maat=middel', '?maat=', '?maat=groot&maat=klein']) expect(await vraag('GET', 'open', A, undefined, deel), deel).toEqual({ status: 400, json: { error: 'Kies de maat klein of groot.' } });
  });
});

describe('wie mag wat, per status van de melding', () => {
  const TECHNIEK = [['technieker', TECHNIEKER], ['planner', PLANNER], ['admin', ADMIN]] as const;

  it.each(TECHNIEK)('%s: zien, toevoegen en verwijderen kan bij elke melding', async (_rol, token) => {
    for (const id of ['open', 'klaar', 'weg']) {
      expect((await stuur(id, token)).status, id).toBe(201);
      expect((await beeld(id, token)).status, id).toBe(200);
      expect(await wis(id, token), id).toEqual({ status: 200, json: { foto: false } });
      expect(rij(id).fotos, id).toEqual([]);
    }
    expect(inBucket()).toEqual([]);
  });

  it('een chauffeur met "Ook technieker" mag wat een technieker mag', async () => {
    leg('klaar');
    expect(await wis('klaar', B)).toEqual(NIET_GEVONDEN);
    mem.users.find((u) => u.id === '4').ookTechnieker = true;
    invalidateUsersCache();
    expect((await beeld('klaar', B)).status).toBe(200);
    expect((await wis('klaar', B)).status).toBe(200);
  });

  it('de melder: de eigen foto altijd zien, wijzigen alleen zolang de melding open is', async () => {
    for (const [id, status] of [['klaar', 'uitgevoerd'], ['weg', 'geannuleerd']]) {
      leg(id);
      expect((await beeld(id)).status, id).toBe(200);
      expect(await stuur(id), id).toEqual(behandeld(status));
      expect(await wis(id), id).toEqual(behandeld(status));
      expect((await beeld(id)).bytes.includes('er-al-groot'), id).toBe(true);
    }
    leg('open');
    expect((await stuur()).status).toBe(201);
    expect((await wis()).status).toBe(200);
  });

  it('een andere chauffeur kan niet afleiden of er een foto is, en zelfs niet of de melding bestaat', async () => {
    techniek.rijen.vehicle_defects.push(melding('met', { fotos: [] }), melding('klaar-met', { fotos: [], status: 'uitgevoerd' }));
    leg('met'); leg('klaar-met');
    const verzoeken: Array<[string, unknown?, string?]> = [['GET'], ['GET', undefined, '?maat=klein'], ['GET', undefined, '?maat=onzin'], ['POST', beelden()], ['POST', { groot: 'onzin' }], ['POST', {}], ['DELETE']];
    for (const [methode, body, deel] of verzoeken) {
      for (const id of ['met', 'open', 'klaar-met', 'klaar', 'bestaat-niet']) {
        expect(await vraag(methode, id, B, body, deel), `${methode}${deel ?? ''} ${id}`).toEqual(NIET_GEVONDEN);
      }
    }
    // Er is ook niets gebeurd, en Storage is er nooit om gevraagd.
    expect(bucket.aanroepen).toEqual([]);
    expect(rij('met').fotos).toHaveLength(1);
    expect(inBucket()).toHaveLength(4);
    expect((await api('GET', '/api/defecten?status=alles', { token: B })).json).toEqual([]);
  });

  it('ook de rem verraadt niets: wie de melding niet mag zien verbruikt ze niet en krijgt nooit 429', async () => {
    for (let i = 0; i < 35; i += 1) expect(await stuur('open', B)).toEqual(NIET_GEVONDEN);
  });

  it('een id dat de databank niet kent als id is gewoon een melding die niet bestaat', async () => {
    techniek.faalt = () => ({ code: '22P02', message: 'invalid input syntax for type uuid' });
    for (const [methode, body] of [['GET'], ['POST', beelden()], ['DELETE']] as const) expect(await vraag(methode, '..%2Fx', ADMIN, body)).toEqual(NIET_GEVONDEN);
  });

  it('zonder aanmelding niets', async () => {
    for (const methode of ['GET', 'POST', 'DELETE']) expect((await api(methode, '/api/defecten/open/foto', { body: methode === 'POST' ? beelden() : undefined })).status, methode).toBe(401);
  });
});

describe('de foto kruist een afhandeling', () => {
  /** Tussen de lezing en het schrijven handelt de garage de melding af. */
  const garageEerst = () => {
    techniek.faalt = (soort) => { if (soort === 'wijzig') { rij().status = 'uitgevoerd'; techniek.faalt = null; } return null; };
  };

  it('bewaren: de melding wint, het bestand van een vorige foto blijft wat het was', async () => {
    leg('open');
    garageEerst();
    expect(await stuur()).toEqual(behandeld('uitgevoerd'));
    expect(rij().fotos).toEqual([{ slot: 1, sizeBytes: 10, uploadedAt: '2026-06-01T08:00:00.000Z' }]);
    expect((await beeld('open', TECHNIEKER)).bytes.includes('er-al-groot')).toBe(true);
  });

  it('verwijderen: de foto van een afgehandelde melding blijft staan', async () => {
    leg('open');
    garageEerst();
    expect(await wis()).toEqual(behandeld('uitgevoerd'));
    expect(rij().fotos).toHaveLength(1);
    expect(inBucket()).toHaveLength(2);
  });
});

describe('verwijderen', () => {
  it('haalt de rij en de bestanden weg, en komt in Activiteit zonder de foto', async () => {
    leg('open');
    mem.activity = [];
    expect(await wis('open', PLANNER)).toEqual({ status: 200, json: { foto: false } });
    expect([rij().fotos, inBucket()]).toEqual([[], []]);
    expect(mem.activity.map((a) => [a.domain, a.action, a.message, a.actorName])).toEqual([['system', 'Foto bij defect verwijderd', 'Bus 61: Deur sluit slecht', 'Pieter Planner']]);
    expect(await vraag('GET', 'open', A)).toEqual(GEEN_FOTO);
    // De melding zelf is niet aangeraakt.
    expect(rij()).toMatchObject({ status: 'open', omschrijving: 'Deur sluit slecht' });
  });

  it('zonder foto valt er niets te verwijderen, en er komt geen regel', async () => {
    mem.activity = [];
    expect(await wis()).toEqual(GEEN_FOTO);
    expect(mem.activity).toEqual([]);
  });

  it('lukt het wissen van het bestand niet, dan is de foto voor iedereen toch weg', async () => {
    leg('open');
    const weg = mem.opslag.delete.bind(mem.opslag);
    const stil = vi.spyOn(console, 'warn').mockImplementation(() => {});
    (mem.opslag as any).delete = () => { throw new Error('Storage doet het niet'); };
    try {
      expect(await wis()).toEqual({ status: 200, json: { foto: false } });
    } finally { (mem.opslag as any).delete = weg; }
    expect(stil).toHaveBeenCalled();
    stil.mockRestore();
    expect(rij().fotos).toEqual([]);
    expect(inBucket()).toHaveLength(2);
    expect(await vraag('GET', 'open', A)).toEqual(GEEN_FOTO);
  });
});

describe('als Storage of de databank het niet doet', () => {
  let stil: any;
  beforeEach(() => { stil = vi.spyOn(console, 'error').mockImplementation(() => {}); });
  afterEach(() => { stil.mockRestore(); });
  const MISLUKT = { status: 500, json: { error: 'Kon de foto niet bewaren.' } };

  it.each([['het kleine beeld', 'klein'], ['het grote beeld', 'groot']])('%s lukt niet: de melding belooft geen foto en er blijft niets half staan', async (_wat, maat) => {
    bucket.faalt = (wat, pad) => wat === 'bewaar' && pad.includes(maat);
    expect(await stuur()).toEqual(MISLUKT);
    expect([rij().fotos, inBucket()]).toEqual([[], []]);
    // Opnieuw sturen lukt gewoon.
    bucket.faalt = null;
    expect((await stuur()).status).toBe(201);
  });

  it('was er al een foto, dan blijft de melding zeggen dat ze er is', async () => {
    leg('open');
    bucket.faalt = (wat) => wat === 'bewaar';
    expect(await stuur()).toEqual(MISLUKT);
    expect(rij().fotos).toHaveLength(1);
    expect((await beeld()).bytes.includes('er-al-groot')).toBe(true);
  });

  describe('twee pogingen tegelijk: de verbinding viel weg en de melder stuurde opnieuw', () => {
    /** Poging 1 blijft hangen bij `maat`, poging 2 lukt, en pas dan mislukt poging 1. De klok staat stil: beide vallen in dezelfde milliseconde. */
    const kruis = async (maat: string, tweede: string) => {
      let laatLos = () => {};
      let hangt = () => {};
      const erIn = new Promise<void>((klaar) => { hangt = klaar; });
      let eerste = true;
      let mislukt: Buffer | undefined;
      bucket.wacht = (pad, inhoud) => {
        if (!eerste || !pad.includes(maat)) return undefined;
        eerste = false;
        mislukt = inhoud;
        return new Promise<void>((klaar) => { laatLos = klaar; hangt(); });
      };
      bucket.faalt = (_wat, _pad, inhoud) => inhoud !== undefined && inhoud === mislukt;
      const poging1 = stuur('open', A, 'eerste');
      await erIn;
      expect(await stuur('open', A, tweede)).toEqual({ status: 201, json: { foto: true } });
      const naTwee = structuredClone(rij().fotos);
      laatLos();
      expect(await poging1).toEqual(MISLUKT);
      return naTwee;
    };

    it.each([['klein', 'tweede'], ['groot', 'tweede'], ['klein', 'eerste'], ['groot', 'eerste']])('mislukt de eerste daarna bij %s, dan blijft de tweede (%s) heel', async (maat, tweede) => {
      const naTwee = await kruis(maat, tweede);
      expect(naTwee).toHaveLength(1);
      expect(rij().fotos).toEqual(naTwee);
      expect(inBucket()).toHaveLength(2);
      expect((await beeld('open', A, 'groot')).bytes.includes(`${tweede}-groot`)).toBe(true);
      expect((await beeld('open', A, 'klein')).bytes.includes(`${tweede}-klein`)).toBe(true);
    });

    it('ook als er al een foto was: de rij gaat niet terug naar de oude', async () => {
      leg('open');
      const naTwee = await kruis('klein', 'tweede');
      expect(rij().fotos).toEqual(naTwee);
      expect(rij().fotos[0].uploadedAt).not.toBe('2026-06-01T08:00:00.000Z');
      expect((await beeld()).bytes.includes('tweede-groot')).toBe(true);
    });

    /** De wekker van twintig seconden loopt hier na enkele milliseconden af, alle andere niet. */
    const snelleWekker = () => {
      const gewoon = globalThis.setTimeout;
      return vi.spyOn(globalThis, 'setTimeout').mockImplementation(((doe: () => void, ms?: number, ...rest: unknown[]) =>
        gewoon(doe, ms !== undefined && ms > 19_000 && ms <= 20_000 ? 5 : ms, ...(rest as []))) as typeof setTimeout);
    };

    it.each(['klein', 'groot'])('Storage antwoordt niet bij %s: na de limiet belooft de rij niets meer, en wat later toch aankomt raakt de volgende poging niet', async (maat) => {
      const waarschuwing = vi.spyOn(console, 'warn').mockImplementation(() => {});
      const wekker = snelleWekker();
      try {
        let laatLos = () => {};
        bucket.wacht = (pad) => { if (!pad.includes(maat)) return undefined; bucket.wacht = null; return new Promise<void>((klaar) => { laatLos = klaar; }); };
        expect(await stuur('open', A, 'zelfde')).toEqual(MISLUKT);
        expect([rij().fotos, inBucket()]).toEqual([[], []]);
        expect(waarschuwing).not.toHaveBeenCalled();
        // De app stuurt dezelfde foto opnieuw; pas daarna komt de eerste alsnog aan.
        expect((await stuur('open', A, 'zelfde')).status).toBe(201);
        const naTwee = structuredClone(rij().fotos);
        laatLos();
        await vi.waitFor(() => expect(waarschuwing).toHaveBeenCalledWith(`[defect-foto] open-1-${maat}.jpg kwam na de tijdslimiet toch nog aan`));
        expect(rij().fotos).toEqual(naTwee);
        expect(inBucket()).toHaveLength(2);
        for (const m of ['groot', 'klein']) expect((await beeld('open', A, m)).bytes.includes(`zelfde-${m}`)).toBe(true);
      } finally { wekker.mockRestore(); waarschuwing.mockRestore(); }
    }, 5000);

    it('lukt het terugzetten van de rij niet, dan blijven ook de bestanden: de opruiming beslist', async () => {
      bucket.faalt = (wat, pad) => wat === 'bewaar' && pad.includes('groot');
      let schrijf = 0;
      techniek.faalt = (soort) => (soort === 'wijzig' && ++schrijf === 2 ? { code: '57014', message: 'statement timeout' } : null);
      expect(await stuur()).toEqual(MISLUKT);
      expect(inBucket()).toEqual(['defect-fotos/open-1-klein.jpg']);
    });
  });

  it('een foto die weg is uit Storage: 404 met gewone uitleg; een storing: 500', async () => {
    leg('open');
    mem.opslag.clear();
    expect(await vraag('GET', 'open', A)).toEqual({ status: 404, json: { error: 'De foto is niet meer te vinden.' } });
    bucket.faalt = () => true;
    expect(await vraag('GET', 'open', A)).toEqual({ status: 500, json: { error: 'Kon de foto niet lezen.' } });
  });

  it('een databank die niet antwoordt: 500 in gewone woorden, zonder de technische fout', async () => {
    techniek.faalt = () => ({ code: '57014', message: 'canceling statement due to statement timeout' });
    expect(await vraag('GET', 'open', A)).toEqual({ status: 500, json: { error: 'Kon de foto niet lezen.' } });
    expect(await stuur()).toEqual(MISLUKT);
    expect(await wis()).toEqual({ status: 500, json: { error: 'Kon de foto niet verwijderen.' } });
  });
});

describe('de rem: dertig per uur per persoon', () => {
  it('geldt voor iedereen, telt opnieuw proberen mee en staat los van de rem op meldingen', async () => {
    for (const [token, eerst] of [[A, beelden()], [ADMIN, { groot: 'onzin' }]] as const) {
      const eersteStatus = (await vraag('POST', 'open', token, eerst)).status;
      expect(eersteStatus).toBe(token === A ? 201 : 400);
      for (let i = 1; i < 30; i += 1) expect((await stuur('open', token)).status, `${token} ${i}`).toBe(201);
      const teveel = await api('POST', '/api/defecten/open/foto', { token, body: beelden() });
      expect(teveel.status).toBe(429);
      expect(Number(teveel.headers.get('retry-after'))).toBeGreaterThan(0);
    }
    // Zien, verwijderen en een nieuwe melding maken blijven gewoon kunnen.
    expect((await beeld()).status).toBe(200);
    expect((await wis()).status).toBe(200);
    expect((await api('POST', '/api/defecten', { token: A, body: { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' } })).status).toBe(201);
  });

  it('een geweigerd verzoek op een gesloten melding kost niets', async () => {
    for (let i = 0; i < 31; i += 1) expect((await stuur('klaar')).status).toBe(409);
    expect((await stuur()).status).toBe(201);
  });
});

describe('weet de app of de server foto\'s kan bewaren?', () => {
  const kop = async (deel: string, token = A) => (await api('GET', `/api/defecten${deel}`, { token })).headers.get('x-defect-foto');

  it('ja, op de lijst die het meldvenster toch al haalt, ook als die leeg is', async () => {
    expect(await kop('?status=alles&mijn=1&limit=5')).toBe('1');
    expect(await kop('?status=alles&mijn=1&limit=5', PLANNER)).toBe('1');
    expect(await kop('?status=open', PLANNER)).toBeNull();
  });

  it('nee zolang de migratie niet gedraaid is, en vanzelf ja binnen de minuut erna', async () => {
    techniek.fotoKolom = false;
    expect(await kop('?mijn=1')).toBeNull();
    techniek.fotoKolom = true;
    vi.setSystemTime(new Date(Date.now() + 30_000));
    expect(await kop('?mijn=1')).toBeNull();
    vi.setSystemTime(new Date(Date.now() + 31_000));
    expect(await kop('?mijn=1')).toBe('1');
    // Daarna wordt het niet meer gevraagd.
    techniek.vragen = [];
    await kop('?mijn=1');
    expect(techniek.vragen).toHaveLength(1);
  });

  it('nee als het nakijken mislukt; de lijst zelf komt gewoon', async () => {
    const stil = vi.spyOn(console, 'warn').mockImplementation(() => {});
    let eerste = true;
    techniek.faalt = () => { const nu = eerste; eerste = false; return nu ? null : { code: '57014', message: 'statement timeout' }; };
    const res = await api('GET', '/api/defecten?mijn=1', { token: A });
    stil.mockRestore();
    expect([res.status, res.headers.get('x-defect-foto')]).toEqual([200, null]);
  });
});

describe('zolang de migratie niet gedraaid is, werkt alles van vandaag', () => {
  beforeEach(() => {
    techniek.fotoKolom = false;
    for (const r of techniek.rijen.vehicle_defects) delete r.fotos;
    mem.activity = []; mem.pushesSent = [];
  });

  it('melden, de lijst, de fiche en afhandelen, zonder een woord over een foto', async () => {
    const nieuw = await api('POST', '/api/defecten', { token: A, body: { vehicleId: 'v1', werktype: 'T', omschrijving: 'Lamp stuk' } });
    expect(nieuw.status).toBe(201);
    expect(mem.pushesSent).toHaveLength(1);
    const lijst = await api('GET', '/api/defecten?status=alles&vehicleId=v1', { token: PLANNER });
    expect(lijst.json).toHaveLength(4);
    const klaar = await api('PATCH', '/api/defecten/open', { token: TECHNIEKER, body: { status: 'uitgevoerd' } });
    expect(klaar.status).toBe(200);
    const annuleer = await api('PATCH', `/api/defecten/${nieuw.json.id}`, { token: A, body: { status: 'geannuleerd' } });
    expect(annuleer.status).toBe(200);
    for (const d of [nieuw.json, ...lijst.json, klaar.json, annuleer.json]) expect(d).not.toHaveProperty('foto');
    expect(techniek.geschreven.some((g) => 'fotos' in g)).toBe(false);
  });

  it('de fotoroutes zeggen dat het nog niet kan, met de naam van de migratie, en verraden ook dan niets aan een ander', async () => {
    expect(await stuur()).toEqual({ status: 503, json: { error: 'Foto\'s bij een melding kunnen nog niet: draai supabase/2026-12-30_defect_fotos.sql in de SQL Editor.' } });
    expect(await vraag('GET', 'open', A)).toEqual(GEEN_FOTO);
    expect(await wis()).toEqual(GEEN_FOTO);
    for (const [methode, body] of [['GET'], ['POST', beelden()], ['DELETE']] as const) expect(await vraag(methode, 'open', B, body)).toEqual(NIET_GEVONDEN);
    expect(bucket.aanroepen).toEqual([]);
  });

  it('de nachtelijke back-up slaagt en zegt niets over foto\'s', async () => {
    const res = await api('GET', '/api/cron/backup', { headers: { Authorization: 'Bearer test-cron-secret' } });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ success: true, defectFotos: { verlopen: 0, resten: 0, overgeslagen: [] } });
    expect(mem.cronVolgorde).not.toContain('opruiming: defect-fotos');
    expect(mem.cronVolgorde).not.toContain('heartbeat: defectfotos-opruim');
  });
});

describe('de nachtelijke opruiming in de back-upcron', () => {
  const CRON = { headers: { Authorization: 'Bearer test-cron-secret' } };
  const regels = () => mem.activity.filter((a) => a.action === 'Cron geslaagd: defectfotos-opruim').map((a) => a.message);

  it('loopt als laatste, na de hartslag van de back-up, en meldt wat ze deed', async () => {
    leg('open'); leg('klaar');
    rij('klaar').updated_at = '2026-03-01T08:00:00.000Z';
    const res = await api('GET', '/api/cron/backup', CRON);
    expect(res.json).toMatchObject({ success: true, defectFotos: { verlopen: 1, resten: 0, overgeslagen: [] } });
    expect(mem.cronVolgorde.indexOf('heartbeat: backup')).toBe(0);
    expect(mem.cronVolgorde.slice(-2)).toEqual(['opruiming: defect-fotos', 'heartbeat: defectfotos-opruim']);
    expect(regels()).toEqual(['Foto\'s bij defecten: 1 na 90 dagen gewist, 0 losse bestanden opgeruimd.']);
    expect(rij('klaar').fotos).toEqual([]);
    expect(inBucket()).toEqual(['defect-fotos/open-1-groot.jpg', 'defect-fotos/open-1-klein.jpg']);
  });

  it('een databank die dan niet antwoordt laat de back-up gewoon slagen', async () => {
    leg('klaar');
    const stil = vi.spyOn(console, 'warn').mockImplementation(() => {});
    techniek.faalt = () => ({ code: '57014', message: 'statement timeout' });
    const res = await api('GET', '/api/cron/backup', CRON);
    stil.mockRestore();
    expect([res.status, res.json.success, res.json.defectFotos.overgeslagen]).toEqual([200, true, ['lezen mislukt']]);
    expect(mem.storedBackups).toHaveLength(1);
    expect(inBucket()).toHaveLength(2);
    expect(regels()).toEqual(['Foto\'s bij defecten: 0 na 90 dagen gewist, 0 losse bestanden opgeruimd, niet gelukt: lezen mislukt.']);
  });
});
