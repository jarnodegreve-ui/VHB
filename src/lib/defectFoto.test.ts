import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { apiFetch, apiLijst } = vi.hoisted(() => ({ apiFetch: vi.fn(), apiLijst: vi.fn() }));
vi.mock('./api', () => ({
  apiFetch, apiLijst,
  foutUitAntwoord: async (r: Response) => Object.assign(new Error(((await r.json()) as { error: string }).error), { status: r.status }),
}));

import { laadDefectFoto, wisDefectFoto } from './defectFoto';
import { FOTO_MAX_WACHT_MS, laadMijnDefecten, redenFotoBleef, stuurDefectFoto } from './defectFotoSturen';
import { verkleinFoto } from './fotoVerkleinen';

const antwoord = (status: number, body: unknown = {}) => new Response(JSON.stringify(body), { status });
const jpg = (tekst: string) => new Blob([tekst], { type: 'image/jpeg' });

beforeEach(() => { apiFetch.mockReset(); apiLijst.mockReset(); });
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('mag er een foto bij?', () => {
  it.each([['1', true], [null, false], ['0', false]])('kop X-Defect-Foto %s: %s', async (kop, kan) => {
    apiLijst.mockResolvedValue({ response: new Response('[]', { headers: kop === null ? {} : { 'X-Defect-Foto': kop } }), data: [{ id: 'd1' }] });
    expect(await laadMijnDefecten()).toEqual({ lijst: [{ id: 'd1' }], foto: kan });
    // Dezelfde vraag als vóór de foto: alleen de eigen laatste vijf.
    expect(apiLijst.mock.calls).toEqual([['/api/defecten?status=alles&mijn=1&limit=5']]);
  });
});

describe('sturen', () => {
  it('groot en klein samen, naar de plek van die ene melding', async () => {
    apiFetch.mockResolvedValue(antwoord(201));
    await stuurDefectFoto('a/b', { groot: jpg('groot'), klein: jpg('klein') });
    const [pad, opties] = apiFetch.mock.calls[0];
    expect(pad).toBe('/api/defecten/a%2Fb/foto');
    expect(opties.method).toBe('POST');
    expect(JSON.parse(opties.body)).toEqual({ groot: `data:image/jpeg;base64,${btoa('groot')}`, klein: `data:image/jpeg;base64,${btoa('klein')}` });
  });
  it('blijft het te lang stil, dan stopt ze zelf', async () => {
    let signaal: AbortSignal | undefined;
    apiFetch.mockImplementation((_pad: string, o: { signal: AbortSignal }) => new Promise((_ok, mis) => { signaal = o.signal; o.signal.addEventListener('abort', () => mis(o.signal.reason)); }));
    const klok = vi.spyOn(window, 'setTimeout');
    const poging = stuurDefectFoto('d1', { groot: jpg('g'), klein: jpg('k') });
    await vi.waitFor(() => expect(signaal).toBeDefined());
    const afspraak = klok.mock.calls.find(([, ms]) => ms === FOTO_MAX_WACHT_MS);
    (afspraak![0] as () => void)();
    await expect(poging.catch((e) => redenFotoBleef(e))).resolves.toBe('Waarschijnlijk geen bereik. Stuur ze opnieuw zodra je weer net hebt.');
  });
  it.each([
    ['geen bereik', new TypeError('Failed to fetch'), 'Waarschijnlijk geen bereik. Stuur ze opnieuw zodra je weer net hebt.'],
    ['de server weigert met uitleg', Object.assign(new Error('Te veel foto’s na elkaar.'), { status: 429 }), 'Te veel foto’s na elkaar.'],
    ['de server struikelt', Object.assign(new Error('relation "x" does not exist'), { status: 500 }), 'Er ging iets mis. Stuur ze over enkele ogenblikken opnieuw.'],
    ['iets onbekends', undefined, 'Waarschijnlijk geen bereik. Stuur ze opnieuw zodra je weer net hebt.'],
  ])('de reden in gewone woorden: %s', (_wat, err, tekst) => { expect(redenFotoBleef(err)).toBe(tekst); });
});

describe('tonen en verwijderen', () => {
  it('vraagt de maat die nodig is', async () => {
    apiFetch.mockResolvedValue(new Response('beeld'));
    expect(await (await laadDefectFoto('d1', 'klein')).text()).toBe('beeld');
    expect(apiFetch).toHaveBeenCalledWith('/api/defecten/d1/foto?maat=klein');
  });
  it('een foto die niet laadt is een fout, geen leeg beeld', async () => {
    apiFetch.mockResolvedValue(antwoord(404, { error: 'Geen foto.' }));
    await expect(laadDefectFoto('d1', 'groot')).rejects.toMatchObject({ status: 404 });
  });
  it('verwijderen: al weg is ook goed, een weigering niet', async () => {
    apiFetch.mockResolvedValueOnce(antwoord(200)).mockResolvedValueOnce(antwoord(404)).mockResolvedValueOnce(antwoord(403, { error: 'Dit kan niet meer.' }));
    await wisDefectFoto('d1');
    await wisDefectFoto('d1');
    await expect(wisDefectFoto('d1')).rejects.toThrow('Dit kan niet meer.');
    expect(apiFetch).toHaveBeenLastCalledWith('/api/defecten/d1/foto', { method: 'DELETE' });
  });
});

describe('verkleinen', () => {
  const zet = (breed: number, hoog: number, lukt = true) => {
    const maten: string[] = [];
    vi.stubGlobal('Image', class { src = ''; naturalWidth = breed; naturalHeight = hoog; decode = async () => { if (!lukt) throw new Error('geen beeld'); }; });
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:x');
    const weg = vi.spyOn(URL, 'revokeObjectURL').mockReturnValue();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: () => {} } as unknown as null);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(function (this: HTMLCanvasElement, klaar, type, kwaliteit) { maten.push(`${this.width}x${this.height} ${kwaliteit}`); klaar(new Blob(['x'], { type })); });
    return { maten, weg };
  };
  it.each([
    ['liggend', 4032, 3024, ['1600x1200 0.8', '320x240 0.7']],
    ['staand', 3024, 4032, ['1200x1600 0.8', '240x320 0.7']],
    ['al klein genoeg: nooit groter', 300, 200, ['300x200 0.8', '300x200 0.7']],
    ['een lange reep', 4000, 4, ['1600x2 0.8', '320x1 0.7']],
  ])('%s', async (_wat, breed, hoog, verwacht) => {
    const { maten, weg } = zet(breed, hoog);
    const f = await verkleinFoto(new File(['x'], 'x.heic'));
    expect([f.groot.type, f.klein.type]).toEqual(['image/jpeg', 'image/jpeg']);
    expect(maten).toEqual(verwacht);
    expect(weg).toHaveBeenCalledWith('blob:x');
  });
  it('lukt het niet, dan is er geen terugval op het originele bestand', async () => {
    const { maten, weg } = zet(10, 10, false);
    await expect(verkleinFoto(new File(['x'], 'x.heic'))).rejects.toThrow();
    expect(maten).toEqual([]);
    expect(weg).toHaveBeenCalled();
  });
});
