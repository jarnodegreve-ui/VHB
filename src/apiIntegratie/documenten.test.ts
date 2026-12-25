// @vitest-environment node
import { api, mem } from './harnas';
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import { magView } from '../app/routes';
import { routeUitUrl } from '../app/router';
import { pdfTitel } from '../../api/_lib/pdfTitel';

/**
 * Ritbladbundels (documentRoutes): sinds 09-10 krijgen de actieve chauffeurs
 * één melding zodra een admin een nieuwe bundel oplaadt (keuze Jarno), en
 * sinds 13-10 hangt elke bundel aan een dienstregelingversie (fase 2 van het
 * plan van 08-10). Tabel en bucket komen uit het harnas (mem.ritbladen,
 * mem.ritbladBestanden); de PDF is bewust geen echte (de titel-stap valt dan
 * stil terug op het origineel).
 */
describe('ritbladen per dienstregelingversie (13-10)', () => {
  // Seed: één versie dr-sep (vanaf 01/01/2026) die op de testklok (15/06/2026)
  // geldt; chauffeurs 3 en 4, waarvan 4 in de eerste test uitstaat.
  const body = { filename: 'ritblad.pdf', dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 proef').toString('base64')}` };
  const maakVersie = async (geldigVanaf: string) => (await api('POST', '/api/dienstregelingen', { token: 'tok-planner', body: { geldigVanaf, melden: false } })).json;
  const upload = (extra: Record<string, unknown> = {}, versie?: string) =>
    api('POST', versie ? `/api/ritblaadje?versie=${versie}` : '/api/ritblaadje', { token: 'tok-admin', body: { ...body, ...extra } });

  it('upload is voor admins, hangt de bundel aan de versie van vandaag en pusht "Nieuwe ritbladen" naar de actieve chauffeurs', async () => {
    mem.users = mem.users.map((u: any) => (u.id === '4' ? { ...u, isActive: false } : u));
    mem.pushesSent = [];
    expect((await api('POST', '/api/ritblaadje', { token: 'tok-planner', body })).status).toBe(403);
    const res = await upload();
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ filename: 'ritblad.pdf', dienstregelingId: 'dr-sep', url: expect.stringContaining('https://storage.test/dr-sep-'), versie: { id: 'dr-sep', status: 'huidig' } });
    expect(mem.ritbladBestanden).toHaveLength(1);
    expect(mem.ritbladen).toHaveLength(1);
    const push = mem.pushesSent.find((p) => p.payload.title === 'Nieuwe ritbladen');
    expect(push?.userIds).toEqual(['3']);
    expect(push?.payload).toMatchObject({ soort: 'planning', url: '/?view=ritblaadjes', body: 'De ritbladbundel is vervangen. Open Ritbladen voor het blad van je dienst.' });
    expect(magView('chauffeur', routeUitUrl(push!.payload.url)!.view)).toBe(true);
    expect(mem.activity.some((a: any) => a.action === 'Ritblaadje toegevoegd')).toBe(true);
    // Nog eens voor dezelfde versie: vervangt, het oude bestand gaat weg, één rij.
    expect((await upload({ filename: 'ritblad2.pdf' })).status).toBe(200);
    expect(mem.ritbladBestanden).toHaveLength(1);
    expect(mem.ritbladen.map((r: any) => r.filename)).toEqual(['ritblad2.pdf']);
    expect(mem.activity.some((a: any) => a.action === 'Ritblaadje vervangen')).toBe(true);
  });

  it('een bundel voor een toekomstige versie is vooraf te zien, meldt haar datum (tenzij melden uitstaat) en geldt per dag', async () => {
    const juli = await maakVersie('2026-07-05');
    await upload({ filename: 'juni.pdf' });
    mem.pushesSent = [];
    const res = await upload({ filename: 'juli.pdf', melden: false }, juli.id);
    expect(res.status).toBe(200);
    expect(res.json.versie).toMatchObject({ id: juli.id, status: 'toekomstig', geldigVanaf: '2026-07-05' });
    expect(mem.pushesSent).toHaveLength(0);
    await upload({ filename: 'juli2.pdf' }, juli.id);
    const push = mem.pushesSent.find((p) => p.payload.title === 'Nieuwe ritbladen vanaf 05/07/2026');
    expect(push?.payload.body).toBe('Vanaf 05/07/2026 gelden nieuwe ritbladen. Je kan ze nu al bekijken via Ritbladen.');
    // De oude route kiest op datum (standaard vandaag).
    expect((await api('GET', '/api/ritblaadje', { token: 'tok-a' })).json).toMatchObject({ filename: 'juni.pdf', terugval: false, versie: { id: 'dr-sep', status: 'huidig', geldigTot: '2026-07-04' } });
    expect((await api('GET', '/api/ritblaadje?datum=2026-07-05', { token: 'tok-a' })).json).toMatchObject({ filename: 'juli2.pdf', versie: { id: juli.id } });
    // De lijst voor het scherm.
    const lijst = (await api('GET', '/api/ritbladen?datum=2026-07-10', { token: 'tok-a' })).json;
    expect(lijst.datum).toBe('2026-07-10');
    expect(lijst.bundels.map((b: any) => [b.versie?.id, b.versie?.status, b.bundel?.filename])).toEqual([['dr-sep', 'huidig', 'juni.pdf'], [juli.id, 'toekomstig', 'juli2.pdf']]);
    expect(lijst.bundel.filename).toBe('juli2.pdf');
    expect(lijst.vorige).toBeNull();
    expect((await upload({}, 'nope')).status).toBe(404);
  });

  it('een versie zonder eigen bundel: de lijst wijst naar de vorige, de oude route valt er stil op terug', async () => {
    const juli = await maakVersie('2026-07-05');
    await upload({ filename: 'juni.pdf' });
    const lijst = (await api('GET', '/api/ritbladen?datum=2026-07-10', { token: 'tok-a' })).json;
    expect(lijst.versie.id).toBe(juli.id);
    expect(lijst.bundel).toBeNull();
    expect(lijst.vorige).toMatchObject({ versie: { id: 'dr-sep' }, bundel: { filename: 'juni.pdf' } });
    expect((await api('GET', '/api/ritblaadje?datum=2026-07-10', { token: 'tok-a' })).json).toMatchObject({ filename: 'juni.pdf', terugval: true, versie: { id: 'dr-sep' }, voorVersie: { id: juli.id, status: 'toekomstig' } });
    // Geen enkele bundel meer: null, zoals vroeger.
    expect((await api('DELETE', '/api/ritblaadje', { token: 'tok-admin' })).status).toBe(200);
    expect((await api('GET', '/api/ritblaadje', { token: 'tok-a' })).json).toBeNull();
    expect((await api('GET', '/api/ritbladen', { token: 'tok-a' })).json.bundels.map((b: any) => b.bundel)).toEqual([null, null]);
    expect(mem.ritbladBestanden).toHaveLength(0);
  });

  it('verwijderen per versie is admin-only, en een verwijderde versie neemt haar bundel mee', async () => {
    const juli = await maakVersie('2026-07-05');
    await upload({ filename: 'juni.pdf' });
    await upload({ filename: 'juli.pdf', melden: false }, juli.id);
    expect((await api('DELETE', `/api/ritblaadje?versie=${juli.id}`, { token: 'tok-planner' })).status).toBe(403);
    expect((await api('DELETE', `/api/ritblaadje?versie=${juli.id}`, { token: 'tok-admin' })).status).toBe(200);
    expect(mem.ritbladen.map((r: any) => r.filename)).toEqual(['juni.pdf']);
    expect((await api('DELETE', '/api/ritblaadje?versie=nope', { token: 'tok-admin' })).status).toBe(404);
    await upload({ filename: 'juli.pdf', melden: false }, juli.id);
    expect(mem.ritbladBestanden).toHaveLength(2);
    expect((await api('DELETE', `/api/dienstregelingen/${juli.id}`, { token: 'tok-admin' })).status).toBe(200);
    expect(mem.ritbladen.map((r: any) => r.filename)).toEqual(['juni.pdf']);
    expect(mem.ritbladBestanden).toHaveLength(1);
    expect(mem.activity.find((a: any) => a.action === 'Dienstregelingversie verwijderd')?.message).toMatch(/diensten en ritbladen zijn mee verwijderd/);
  });
});

/**
 * Rechtstreeks opladen (10-12, controle-ronde 09-12 nr. 20): een Vercel-functie
 * neemt hoogstens 4,5 MB aan, dus de browser zet de bundel zelf in de bucket
 * met een uploadlink en bewaart ze daarna met het pad. Het harnas speelt de
 * opslag (mem.ritbladInhoud); `oplaad` doet wat de PUT van de browser doet.
 * De oude weg (data-URL) blijft bewezen door de vier proeven hierboven.
 */
describe('rechtstreeks opladen naar de opslag (10-12)', () => {
  const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
  const MAX = 20 * 1024 * 1024;
  const maakPdf = async () => {
    const doc = await PDFDocument.create();
    doc.addPage([200, 100]);
    doc.setTitle('ritbladje');
    return Buffer.from(await doc.save());
  };
  const maakVersie = async (geldigVanaf: string) => (await api('POST', '/api/dienstregelingen', { token: 'tok-planner', body: { geldigVanaf, melden: false } })).json;
  const link = (body: Record<string, unknown> = {}, versie?: string, token = 'tok-admin') =>
    api('POST', versie ? `/api/ritblaadje/upload-url?versie=${versie}` : '/api/ritblaadje/upload-url', { token, body: { filename: 'januari.pdf', sizeBytes: 2048, ...body } });
  const bewaar = (storagePath: unknown, extra: Record<string, unknown> = {}, versie?: string) =>
    api('POST', versie ? `/api/ritblaadje?versie=${versie}` : '/api/ritblaadje', { token: 'tok-admin', body: { filename: 'januari.pdf', storagePath, ...extra } });
  /** Uploadlink vragen en het bestand op dat pad zetten, zoals de browser; geeft het pad. */
  const oplaad = async (inhoud: Buffer, versie?: string): Promise<string> => {
    const { json } = await link({}, versie);
    mem.ritbladBestanden.push(json.storagePath);
    mem.ritbladInhoud[json.storagePath] = inhoud;
    return json.storagePath;
  };

  it('een uploadlink is er alleen voor een admin, voor een PDF tot 20 MB en voor een versie die bestaat', async () => {
    expect((await link({}, undefined, 'tok-planner')).status).toBe(403);
    expect((await link({ filename: 'januari.docx' })).status).toBe(400);
    expect((await link({ sizeBytes: undefined })).json.error).toBe('Geef de grootte van het bestand mee.');
    expect((await link({ sizeBytes: '2048' })).status).toBe(400);
    expect((await link({ sizeBytes: 0 })).json.error).toBe('Bestand is leeg.');
    expect((await link({ sizeBytes: MAX })).status).toBe(200);
    const teGroot = await link({ sizeBytes: MAX + 1 });
    expect(teGroot.status).toBe(413);
    expect(teGroot.json.error).toBe('Het bestand is groter dan 20 MB.');
    expect((await link({}, 'nope')).status).toBe(404);
    const vandaag = await link();
    expect(vandaag.status).toBe(200);
    expect(vandaag.json.storagePath).toMatch(new RegExp(`^dr-sep-${UUID}\\.pdf$`));
    expect(vandaag.json.uploadUrl).toBe(`https://opslag.test/storage/v1/object/upload/sign/ritblaadjes/${vandaag.json.storagePath}?token=t`);
    // Elke link een nieuw pad, en de link zelf zet niets in de opslag of de tabel.
    expect((await link()).json.storagePath).not.toBe(vandaag.json.storagePath);
    expect(mem.ritbladBestanden).toEqual([]);
    expect(mem.ritbladen).toEqual([]);
    const juli = await maakVersie('2026-07-05');
    expect((await link({}, juli.id)).json.storagePath).toMatch(new RegExp(`^${juli.id}-${UUID}\\.pdf$`));
  });

  it('bewaren: nagekeken, met de titel Ritblad, als bundel van de versie, en het bestand van de oude weg gaat weg', async () => {
    // Eerst een bundel langs de data-URL, zoals een tabblad met de oude code.
    const oud = { filename: 'oud.pdf', dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 proef').toString('base64')}`, melden: false };
    expect((await api('POST', '/api/ritblaadje', { token: 'tok-admin', body: oud })).status).toBe(200);
    mem.pushesSent = [];
    const pad = await oplaad(await maakPdf());
    const res = await bewaar(pad);
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ filename: 'januari.pdf', storagePath: pad, dienstregelingId: 'dr-sep', url: `https://storage.test/${pad}`, versie: { id: 'dr-sep', status: 'huidig' } });
    expect(mem.ritbladen).toEqual([expect.objectContaining({ id: 'dr-sep', filename: 'januari.pdf', storagePath: pad, sizeBytes: mem.ritbladInhoud[pad].length, dienstregelingId: 'dr-sep' })]);
    expect(await pdfTitel(mem.ritbladInhoud[pad])).toBe('Ritblad');
    expect(mem.ritbladBestanden).toEqual([pad]);
    expect(mem.activity.find((a: any) => a.action === 'Ritblaadje vervangen')?.message).toMatch(/^januari\.pdf \(\d+ KB\) geüpload voor /);
    expect(mem.pushesSent.map((p) => p.payload.title)).toEqual(['Nieuwe ritbladen']);
    // Een PDF-kop na wat witruimte telt ook, zoals een lezer hem vindt.
    const metWit = await oplaad(Buffer.concat([Buffer.alloc(100, 0x20), await maakPdf()]));
    expect((await bewaar(metWit, { melden: false })).status).toBe(200);
    expect(mem.ritbladBestanden).toEqual([metWit]);
  });

  it('een pad dat niet van een uploadlink voor deze versie is, raakt de opslag niet', async () => {
    const juli = await maakVersie('2026-07-05');
    const vanJuli = await oplaad(await maakPdf(), juli.id);
    const uuid = '0f0e0d0c-0b0a-4908-8706-050403020100';
    const vreemd = [`map/dr-sep-${uuid}.pdf`, `dr-sep-${uuid}.pdf/..`, `dr-sep-..${uuid}.pdf`, `dr-sep-${uuid}\\x.pdf`, `dr-sep-${uuid}.PDF`, 'dr-sep-abc.pdf', `current-${uuid}.pdf`];
    for (const pad of vreemd) {
      mem.ritbladBestanden.push(pad);
      mem.ritbladInhoud[pad] = await maakPdf();
    }
    const voor = [...mem.ritbladBestanden];
    for (const pad of [vanJuli, ...vreemd, 42, null, '']) {
      const res = await bewaar(pad);
      expect(res.status, String(pad)).toBe(400);
    }
    expect(mem.ritbladBestanden).toEqual(voor);
    expect(mem.ritbladen).toEqual([]);
    // Voor juli zelf is hetzelfde pad wel goed, en zonder melding.
    mem.pushesSent = [];
    expect((await bewaar(vanJuli, { melden: false }, juli.id)).status).toBe(200);
    expect(mem.ritbladen.map((r: any) => [r.dienstregelingId, r.storagePath])).toEqual([[juli.id, vanJuli]]);
    expect(mem.pushesSent).toHaveLength(0);
  });

  it('een pad waar al een bundel naar wijst: 409, en dat bestand blijft staan', async () => {
    const pad = await oplaad(await maakPdf());
    expect((await bewaar(pad)).status).toBe(200);
    const bewaard = mem.ritbladInhoud[pad];
    const nogEens = await bewaar(pad, { filename: 'anders.pdf' });
    expect(nogEens.status).toBe(409);
    expect(nogEens.json.error).toBe('Deze ritbladen zijn al bewaard. Vernieuw de pagina.');
    expect(mem.ritbladBestanden).toEqual([pad]);
    expect(mem.ritbladInhoud[pad]).toBe(bewaard);
    expect(mem.ritbladen.map((r: any) => r.filename)).toEqual(['januari.pdf']);
  });

  it('geen PDF, leeg, groter dan 20 MB of geen .pdf-naam: geweigerd, en het opgeladen bestand is weer weg', async () => {
    const gevallen: Array<[Buffer, Record<string, unknown>, number, string]> = [
      [Buffer.from('dit is geen pdf'), {}, 400, 'Dit bestand is geen PDF. Kies een PDF en probeer het opnieuw.'],
      [Buffer.alloc(0), {}, 400, 'Bestand is leeg.'],
      // De uploadlink kreeg 2048 bytes opgegeven: de grens geldt voor wat er echt staat.
      [Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(MAX - 8)]), {}, 413, 'Het bestand is groter dan 20 MB.'],
      [await maakPdf(), { filename: 'januari.docx' }, 400, 'Geef een PDF-bestand met een .pdf extensie.'],
    ];
    for (const [inhoud, extra, status, fout] of gevallen) {
      const pad = await oplaad(inhoud);
      const res = await bewaar(pad, extra);
      expect(res.status, fout).toBe(status);
      expect(res.json.error).toBe(fout);
      expect(mem.ritbladBestanden).not.toContain(pad);
    }
    expect(mem.ritbladen).toEqual([]);
    expect(mem.ritbladInhoud).toEqual({});
    // Niets opgeladen met de link: geen rij en niets om op te ruimen.
    const { json } = await link();
    const nietAangekomen = await bewaar(json.storagePath);
    expect(nietAangekomen.status).toBe(400);
    expect(nietAangekomen.json.error).toBe('Het bestand is niet aangekomen. Probeer het opnieuw.');
    expect(mem.ritbladen).toEqual([]);
  });

  it('een fout vóór de rij ruimt het opgeladen bestand op, een fout erna laat het staan', async () => {
    const pad = await oplaad(await maakPdf());
    mem.ritbladRijFaalt = true;
    expect((await bewaar(pad)).status).toBe(500);
    mem.ritbladRijFaalt = false;
    expect(mem.ritbladBestanden).not.toContain(pad);
    expect(mem.ritbladen).toEqual([]);
    // De rij wijst al naar het bestand als de logregel faalt: niets opruimen, de bundel geldt.
    const tweede = await oplaad(await maakPdf());
    mem.logSchrijvenFaalt = true;
    expect((await bewaar(tweede)).status).toBe(500);
    mem.logSchrijvenFaalt = false;
    expect(mem.ritbladen.map((r: any) => r.storagePath)).toEqual([tweede]);
    expect(mem.ritbladBestanden).toContain(tweede);
    expect((await api('GET', '/api/ritblaadje', { token: 'tok-a' })).json).toMatchObject({ storagePath: tweede, url: `https://storage.test/${tweede}` });
  });

  it('faalt het bewaren nadat de rij er al stond, dan blijft het bestand: de bundel wijst ernaar', async () => {
    const pad = await oplaad(await maakPdf());
    mem.ritbladRijFaaltNaSchrijven = true;
    expect((await bewaar(pad)).status).toBe(500);
    mem.ritbladRijFaaltNaSchrijven = false;
    expect(mem.ritbladen.map((r: any) => r.storagePath)).toEqual([pad]);
    expect(mem.ritbladBestanden).toContain(pad);
    expect(await pdfTitel(mem.ritbladInhoud[pad])).toBe('Ritblad');
    expect((await api('GET', '/api/ritblaadje', { token: 'tok-a' })).json).toMatchObject({ storagePath: pad, url: `https://storage.test/${pad}` });
  });

  it('langs de oude weg net zo: staat de rij er toch, dan blijft haar bestand', async () => {
    const oud = { filename: 'oud.pdf', dataUrl: `data:application/pdf;base64,${Buffer.from('%PDF-1.4 proef').toString('base64')}`, melden: false };
    mem.ritbladRijFaaltNaSchrijven = true;
    expect((await api('POST', '/api/ritblaadje', { token: 'tok-admin', body: oud })).status).toBe(500);
    mem.ritbladRijFaaltNaSchrijven = false;
    const [rij] = mem.ritbladen;
    expect(rij).toMatchObject({ filename: 'oud.pdf', dienstregelingId: 'dr-sep' });
    expect(mem.ritbladBestanden).toEqual([rij.storagePath]);
    // Faalt het bewaren echt (geen rij), dan gaat het nieuwe bestand weg, zoals vroeger.
    mem.ritbladRijFaalt = true;
    expect((await api('POST', '/api/ritblaadje', { token: 'tok-admin', body: { ...oud, filename: 'nieuw.pdf' } })).status).toBe(500);
    mem.ritbladRijFaalt = false;
    expect(mem.ritbladBestanden).toEqual([rij.storagePath]);
    expect(mem.ritbladen.map((r: any) => r.filename)).toEqual(['oud.pdf']);
  });

  it('zijn de bundels bij het opruimen niet te lezen, dan blijft het bestand en verandert het antwoord niet', async () => {
    // Een weigering: dezelfde 400, en het bestand blijft liever staan dan dat het een bundel breekt.
    const geenPdf = await oplaad(Buffer.from('dit is geen pdf'));
    mem.ritbladLezingen = 0;
    mem.ritbladLezingFaaltVanaf = 2;
    const geweigerd = await bewaar(geenPdf);
    expect(geweigerd.status).toBe(400);
    expect(geweigerd.json.error).toBe('Dit bestand is geen PDF. Kies een PDF en probeer het opnieuw.');
    expect(mem.ritbladBestanden).toContain(geenPdf);
    // Een fout bij het bewaren: dezelfde 500, het bestand blijft.
    const pad = await oplaad(await maakPdf());
    mem.ritbladLezingen = 0;
    mem.ritbladRijFaalt = true;
    expect((await bewaar(pad)).status).toBe(500);
    mem.ritbladRijFaalt = false;
    mem.ritbladLezingFaaltVanaf = null;
    expect(mem.ritbladBestanden).toContain(pad);
    expect(mem.ritbladen).toEqual([]);
  });
});
