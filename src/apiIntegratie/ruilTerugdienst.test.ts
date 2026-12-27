// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, invalidateUsersCache, mem } from './harnas';
import { ANNA, BERT, CELIA, DAG, EVI, NAMEN, WEGEN, alles, beslis, opBord, overname, rijdt, rijen, stand, zetExcel, zetKlaar } from './ruilproef';

// Goedkeuren en terugdraaien als de planning intussen iets anders toont: de terugdienst staat
// niet meer waar de ruil hem zoekt, of een eerdere goedkeuring bleef halverwege steken.
// Anna geeft dienst 2101 (twee delen) aan Bert en krijgt er 2102 voor terug.
let harnasChauffeurs: any[] = [];
const metHarnasChauffeurs = () => { mem.users = [...mem.users, ...harnasChauffeurs]; invalidateUsersCache(); };
const spionnen: Array<{ mockRestore: () => void }> = [];
beforeEach(() => {
  harnasChauffeurs = mem.users.filter((u: any) => u.role === 'chauffeur');
  zetKlaar();
  zetExcel('2101', '2102', 'vrij', 'vrij');
});
afterEach(() => { for (const s of spionnen.splice(0)) s.mockRestore(); });

const open = (extra: Record<string, unknown> = {}) => overname('r-1', ANNA, BERT, '08', { status: 'accepted', decidedAt: undefined, swapType: 'ruil', returnDate: DAG, returnCode: '2102', ...extra });
const goedgekeurd = (extra: Record<string, unknown> = {}) => open({ status: 'approved', decidedAt: '2026-06-02T08:00:00Z', ...extra });
const status = () => mem.swaps[0].status;
const logtekst = () => mem.activity.filter((a: any) => a.entityId === 'r-1').map((a: any) => a.message).join('\n');
const vervang = async (stap: string, maak: (gewoon: (...a: any[]) => Promise<any>) => (...a: any[]) => Promise<any>) => {
  const opslag: any = await import('../../api/_lib/storage.js');
  const gewoon = opslag[stap];
  spionnen.push(vi.spyOn(opslag, stap).mockImplementation(maak(gewoon)));
};
/** Net voor een van de twee diensten verhuist, doet iemand anders dit. */
const voorHetBeen = (been: 'aangeboden' | 'terug', wat: () => void) => vervang('applySwapToPlanning', (gewoon) => async (swap, benen) => {
  if (benen?.[been]) wat();
  return gewoon(swap, benen);
});
const voorHetTerugbeen = (wat: () => void) => voorHetBeen('terug', wat);
/** Dienst 2101 volledig bij Evi, naast wie hem ook heeft: de import laat dat toe. */
const ookBijEvi = () => rijen(EVI, '2101').map((r) => ({ ...r, id: `${r.id}-evi` }));

describe('goedkeuren kijkt eerst of de terugdienst er nog staat', () => {
  const einde = 'Er is niets gewijzigd. Zet dat eerst recht met een import, of wijs deze ruil af.';
  const gevallen: Array<[string, any[][], string]> = [
    ['de terugdienst staat bij iemand anders', [rijen(ANNA, '2101'), rijen(CELIA, '2102')], `Dienst 2102 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Bert Voorbeeld. ${einde}`],
    ['de terugdienst staat nergens', [rijen(ANNA, '2101')], `Dienst 2102 op 15/07/2026 staat niet meer in de planning bij Bert Voorbeeld. ${einde}`],
    ['een deel van de aangeboden dienst staat bij iemand anders', [[rijen(ANNA, '2101')[0], rijen(CELIA, '2101')[1]], rijen(BERT, '2102')], `Een deel van dienst 2101 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Anna Voorbeeld. ${einde}`],
  ];
  for (const weg of WEGEN) {
    for (const [wie, token, naar] of [['de planner', 'tok-planner', 'approved'], ['een admin die meteen afhandelt', 'tok-admin', 'completed']] as const) {
      it.each(gevallen)(`${weg}, ${wie}: %s, dus geweigerd zonder dat er iets verandert`, async (_wat, planning, melding) => {
        stand([open()], ...planning);
        const voor = alles();
        const res = await beslis(weg, 'r-1', naar, token);
        expect([res.status, res.json.error]).toEqual([409, melding]);
        expect(alles()).toBe(voor);
      });
    }

    it(`${weg}: Direct goedkeuren van een aanvraag zonder antwoord doet dezelfde controle`, async () => {
      stand([open({ status: 'pending' })], rijen(ANNA, '2101'), rijen(CELIA, '2102'));
      const res = await beslis(weg, 'r-1', 'approved', 'tok-admin');
      expect([res.status, res.json.error]).toEqual([409, gevallen[0][2]]);
    });

    it(`${weg}: een deel van de terugdienst staat bij iemand anders`, async () => {
      zetExcel('2102', '2101', 'vrij', 'vrij');
      stand([open({ shiftId: `${DAG}-2102-1`, shiftLine: '2102', returnCode: '2101' })], rijen(ANNA, '2102'), [rijen(BERT, '2101')[0], rijen(CELIA, '2101')[1]]);
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, `Een deel van dienst 2101 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Bert Voorbeeld. ${einde}`]);
      expect(alles()).toBe(voor);
    });

    it(`${weg}: lijkt de ruil al verwerkt maar staat een deel bij iemand anders, dan ook geweigerd`, async () => {
      stand([open()], [rijen(BERT, '2101')[0], rijen(CELIA, '2101')[1]], rijen(ANNA, '2102'));
      const voor = alles();
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, `Een deel van dienst 2101 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Bert Voorbeeld. ${einde}`]);
      expect(alles()).toBe(voor);
    });

    it(`${weg}: staat de terugdienst al bij Anna, dan gaat de goedkeuring gewoon door`, async () => {
      zetExcel('2102', 'vrij', 'vrij', 'vrij');
      stand([open()], rijen(ANNA, '2101'), rijen(ANNA, '2102'));
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['approved', [BERT, BERT], [ANNA]]);
      expect(logtekst()).toContain('terugruil 2102 op 15/07/2026: stond al bij de aanvrager');
      expect(logtekst()).not.toContain('LET OP');
    });

    it(`${weg}: een schoolrit als terugdienst telt zoals het bord hem toont`, async () => {
      const ruil = open({ returnCode: 'EEK6' });
      zetExcel('2101', 'EEK6', 'vrij', 'vrij');
      stand([ruil], rijen(ANNA, '2101'));
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([rijdt('2101'), (await opBord(ANNA)).code]).toEqual([[BERT, BERT], 'EEK6']);

      zetExcel('2101', 'vrij', 'EEK6', 'vrij');
      stand([ruil], rijen(ANNA, '2101'));
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, `Dienst EEK6 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Bert Voorbeeld. ${einde}`]);
      expect(rijdt('2101')).toEqual([ANNA, ANNA]);
    });

    it(`${weg}: verdwijnt de terugdienst tijdens het goedkeuren, dan is de ruil niet goedgekeurd en zegt de melding wat er al verhuisde`, async () => {
      stand([open()], rijen(ANNA, '2101'), rijen(BERT, '2102'));
      await voorHetTerugbeen(() => { mem.planning = mem.planning.map((r: any) => (r.line === '2102' ? { ...r, driverId: CELIA } : r)); });
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, 'Dienst 2101 staat al bij Bert Voorbeeld, maar dienst 2102 op 15/07/2026 werd net verplaatst. De ruil is niet goedgekeurd. Wijs de ruil af, of keur opnieuw goed als die dienst terug is.']);
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['accepted', [BERT, BERT], [CELIA]]);
      expect([mem.activity, mem.pushesSent, mem.emailsSent]).toEqual([[], [], []]);
      for (const s of spionnen.splice(0)) s.mockRestore();

      // Afwijzen zet de eerste dienst terug, en laat de terugdienst waar die nu staat.
      const kopie = JSON.stringify([mem.planning, mem.swaps]);
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, ANNA], [CELIA]]);

      // Of eerst de terugdienst rechtzetten en opnieuw goedkeuren.
      [mem.planning, mem.swaps] = JSON.parse(kopie);
      mem.planning = mem.planning.map((r: any) => (r.line === '2102' ? { ...r, driverId: BERT } : r));
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [ANNA]]);
    });

    it(`${weg}: verdwijnt dan een deel van de aangeboden dienst, dan zet afwijzen terug wat al verhuisde`, async () => {
      stand([open()], rijen(ANNA, '2101'), rijen(BERT, '2102'));
      await voorHetBeen('aangeboden', () => { mem.planning = mem.planning.map((r: any) => (r.id.endsWith('2101-2') ? { ...r, driverId: CELIA } : r)); });
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, 'Een deel van dienst 2101 staat al bij Bert Voorbeeld, maar de rest werd net verplaatst. De ruil is niet goedgekeurd. Wijs de ruil af, dan gaat dat deel terug.']);
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['accepted', [BERT, CELIA], [BERT]]);
      for (const s of spionnen.splice(0)) s.mockRestore();
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, CELIA], [BERT]]);
    });

    it(`${weg}: komt de rest daarna terug bij Anna, dan zet afwijzen dat deel nog altijd terug`, async () => {
      zetExcel('2101', 'vrij', 'vrij', 'vrij');
      stand([overname('r-1', ANNA, BERT, '08', { status: 'accepted', decidedAt: undefined })], rijen(ANNA, '2101'));
      const verleg = (naar: string) => { mem.planning = mem.planning.map((r: any) => (r.id.endsWith('2101-2') ? { ...r, driverId: naar } : r)); };
      await voorHetBeen('aangeboden', () => verleg(CELIA));
      expect((await beslis(weg, 'r-1', 'approved')).json.error).toContain('Wijs de ruil af, dan gaat dat deel terug.');
      for (const s of spionnen.splice(0)) s.mockRestore();
      verleg(ANNA);
      expect(rijdt('2101')).toEqual([BERT, ANNA]);
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect([status(), rijdt('2101')]).toEqual(['rejected', [ANNA, ANNA]]);
      expect(logtekst()).toContain('Planning teruggedraaid na een halve goedkeuring: dienst 2101 op 15/07/2026: 1 rij(en) teruggedraaid.');
    });

    it.each<[string, () => void]>([
      ['de Excel noemt 2101 bij allebei', () => zetExcel('2101', '2101', 'vrij', 'vrij')],
      ['de Maandplanning toont die dag niet', () => { mem.planningMatrix = []; }],
    ])(`${weg}: staat een deel bij Bert omdat %s, dan laat afwijzen het staan`, async (_wat, maak) => {
      stand([overname('r-1', ANNA, BERT, '08', { status: 'accepted', decidedAt: undefined })], [rijen(BERT, '2101')[0], rijen(ANNA, '2101')[1]]);
      maak();
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect(rijdt('2101')).toEqual([BERT, ANNA]);
    });

    it(`${weg}: een 1-op-1 waarvan een deel van de aangeboden dienst bij Bert staat, dan zet afwijzen alleen dat deel terug`, async () => {
      zetExcel('2101', '2102', 'vrij', 'vrij');
      stand([overname('r-1', ANNA, BERT, '08', { status: 'accepted', decidedAt: undefined, swapType: 'ruil', returnDate: DAG, returnCode: '2102' })], [rijen(BERT, '2101')[0], rijen(ANNA, '2101')[1]], rijen(BERT, '2102'));
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, ANNA], [BERT]]);
    });

    it(`${weg}: toont de Maandplanning de dag niet, dan belooft de melding geen terugzetting`, async () => {
      mem.planningMatrix = [];
      stand([open()], rijen(ANNA, '2101'), rijen(BERT, '2102'));
      await voorHetTerugbeen(() => { mem.planning = mem.planning.map((r: any) => (r.line === '2102' ? { ...r, driverId: CELIA } : r)); });
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, 'Dienst 2101 staat al bij Bert Voorbeeld, maar dienst 2102 op 15/07/2026 werd net verplaatst. De ruil is niet goedgekeurd. Wijs de ruil af en kijk die dag daarna zelf na.']);
    });

    it(`${weg}: gaf een andere ruil de terugdienst weg, dan zegt de melding dat die eerst weg moet, en dat werkt`, async () => {
      stand([open(), overname('r-2', BERT, CELIA, '09', { shiftId: 'x', shiftLine: '2102' })], rijen(ANNA, '2101'), rijen(CELIA, '2102'));
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, 'Dienst 2102 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Bert Voorbeeld. Er is niets gewijzigd. Annuleer eerst de ruil die hem daar bracht, of wijs deze af.']);
      const kopie = JSON.stringify(mem.swaps);
      expect((await beslis(weg, 'r-2', 'cancelled')).status).toBe(200);
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT], [ANNA]]);

      // Een afgehandelde ruil gaat niet meer weg: dan blijft alleen afwijzen over.
      stand(JSON.parse(kopie).map((s: any) => (s.id === 'r-2' ? { ...s, status: 'completed' } : s)), rijen(ANNA, '2101'), rijen(CELIA, '2102'));
      expect((await beslis(weg, 'r-1', 'approved')).json.error).toBe('Dienst 2102 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Bert Voorbeeld. Er is niets gewijzigd. Wijs deze ruil af.');
    });

    it(`${weg}: heeft nog iemand die dag hetzelfde dienstnummer, dan telt alleen of Anna hem volledig heeft`, async () => {
      zetExcel('2101', '2102', 'vrij', '2101');
      stand([open()], rijen(ANNA, '2101'), rijen(BERT, '2102'), ookBijEvi());
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([rijdt('2101'), rijdt('2102')]).toEqual([[BERT, BERT, EVI, EVI], [ANNA]]);

      // Mist Anna een deel, dan maakt de volledige dienst van Evi dat niet goed.
      stand([open()], [rijen(ANNA, '2101')[0], rijen(CELIA, '2101')[1]], rijen(BERT, '2102'), ookBijEvi());
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, `Een deel van dienst 2101 op 15/07/2026 staat bij Celia Voorbeeld, niet bij Anna Voorbeeld. ${einde}`]);
    });
  }

  it('elke melding past in de app, ook met lange namen en een lange dienstcode', async () => {
    const langeNaam = (naam: string) => `${naam[0].repeat(20)} ${naam[0].repeat(39)}`;
    mem.users = mem.users.map((u: any) => (NAMEN[u.id] ? { ...u, name: langeNaam(u.name) } : u));
    invalidateUsersCache();
    const lang = '2102-VROEG-EN-LAAT-MET-EEN-LANGE-NAAM-EN-NOG-WAT';
    stand([open({ returnCode: lang })], rijen(ANNA, '2101'), rijen(CELIA, lang));
    const weigering = await beslis('PATCH', 'r-1', 'approved');
    stand([open({ returnCode: lang })], rijen(ANNA, '2101'), rijen(BERT, lang));
    await voorHetTerugbeen(() => { mem.planning = rijen(BERT, '2101'); });
    const wedloop = await beslis('PATCH', 'r-1', 'approved');
    for (const s of spionnen.splice(0)) s.mockRestore();
    mem.services.push({ id: 'z', serviceNumber: lang, startTime: '07:00', endTime: '13:00' });
    zetExcel('2101', lang, 'vrij', 'vrij');
    const [excel] = mem.planningMatrix;
    excel.assignments = Object.fromEntries(Object.entries(excel.assignments).map(([naam, code]) => [langeNaam(naam), code]));
    stand([open({ returnCode: lang }), overname('r-2', BERT, CELIA, '09', { shiftId: 'x', shiftLine: lang })], rijen(ANNA, '2101'), rijen(CELIA, lang));
    const doorRuil = await beslis('PATCH', 'r-1', 'approved');
    expect(doorRuil.json.error).toContain('Annuleer eerst de ruil');
    for (const res of [weigering, wedloop, doorRuil]) {
      expect(res.status).toBe(409);
      expect(res.json.error.length).toBeLessThanOrEqual(240);
    }
  });
});

describe('een goedkeuring die halverwege bleef steken', () => {
  for (const weg of WEGEN) {
    const strand = async () => {
      stand([open()], rijen(ANNA, '2101'), rijen(BERT, '2102'));
      await voorHetTerugbeen(() => { throw new Error('planning: connection failure'); });
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(500);
      for (const s of spionnen.splice(0)) s.mockRestore();
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['accepted', [BERT, BERT], [BERT]]);
    };

    it(`${weg}: opnieuw goedkeuren verplaatst alleen wat nog ontbrak`, async () => {
      await strand();
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['approved', [BERT, BERT], [ANNA]]);
      expect(logtekst()).toContain('dienst 2101 op 15/07/2026: stond al bij de collega (een eerdere goedkeuring bleef halverwege steken); terugruil 2102 op 15/07/2026: 1 rij(en) doorgevoerd');
      expect(mem.pushesSent.map((p: any) => p.payload?.body ?? p.body).join(' ')).toContain('rijdt dienst 2102');
    });

    it(`${weg}: afwijzen zet terug wat al verhuisd was`, async () => {
      await strand();
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['rejected', [ANNA, ANNA], [BERT]]);
      expect(logtekst()).toContain('Planning teruggedraaid na een halve goedkeuring: dienst 2101 op 15/07/2026: 2 rij(en) teruggedraaid.');
      expect(logtekst()).not.toContain('LET OP');
    });

    it(`${weg}: met een schoolrit als terugdienst (geen rijen) werkt het ook`, async () => {
      zetExcel('2101', 'EEK6', 'vrij', 'vrij');
      stand([open({ returnCode: 'EEK6' })], rijen(BERT, '2101'));
      const kopie = JSON.stringify([mem.planning, mem.swaps]);
      expect((await beslis(weg, 'r-1', 'approved')).status).toBe(200);
      expect([rijdt('2101'), (await opBord(ANNA)).code, (await opBord(BERT)).code]).toEqual([[BERT, BERT], 'EEK6', '2101']);
      [mem.planning, mem.swaps] = JSON.parse(kopie);
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect([rijdt('2101'), (await opBord(ANNA)).code, (await opBord(BERT)).code]).toEqual([[ANNA, ANNA], '2101', 'EEK6']);
    });

    // Wat erop lijkt maar het niet is: Bert heeft dienst 2101 gewoon, of door een andere ruil.
    it.each<[string, () => void]>([
      ['de Excel geeft 2101 al aan Bert', () => zetExcel('vrij', '2101', 'vrij', 'vrij')],
      ['een andere ruil gaf 2101 aan Bert', () => { zetExcel('vrij', '2102', '2101', 'vrij'); mem.swaps.push(overname('r-2', CELIA, BERT, '07')); }],
      ['de Maandplanning toont die dag niet', () => { mem.planningMatrix = []; }],
    ])(`${weg}: %s, dan is het geen halve goedkeuring`, async (_wat, maak) => {
      stand([open()], rijen(BERT, '2101'), rijen(BERT, '2102'));
      maak();
      const planning = JSON.stringify(mem.planning);
      const res = await beslis(weg, 'r-1', 'approved');
      expect([res.status, res.json.error]).toEqual([409, 'Deze dienst staat niet meer op naam van de aanvrager, de planning is intussen gewijzigd. Vernieuw de pagina en beoordeel opnieuw.']);
      expect((await beslis(weg, 'r-1', 'rejected')).status).toBe(200);
      expect(JSON.stringify(mem.planning)).toBe(planning);
    });
  }

  it('weigert de collega zelf, dan leest en raakt dat de planning niet', async () => {
    metHarnasChauffeurs();
    stand([open({ status: 'pending', targetDriverId: '4' })], rijen('4', '2101'), rijen('4', '2102'));
    expect((await beslis('PATCH', 'r-1', 'rejected', 'tok-b')).status).toBe(200);
    expect([rijdt('2101'), mem.planningToestandLezingen, mem.servicesLezingen]).toEqual([['4', '4'], 0, 0]);
  });
});

describe('annuleren zegt wat er echt gebeurde', () => {
  const annuleer = (token = 'tok-planner') => api('PATCH', '/api/swaps/r-1', { token, body: { status: 'cancelled', ifStatus: 'approved' } });
  const gewoon = () => stand([goedgekeurd()], rijen(BERT, '2101'), rijen(ANNA, '2102'));
  const TERUG = 'Dienst 2101 op 15/07/2026 staat weer bij Anna Voorbeeld.';
  const TERUG2 = 'Dienst 2102 op 15/07/2026 staat weer bij Bert Voorbeeld.';

  it('klopt de Maandplanning, dan een korte melding zonder waarschuwing', async () => {
    gewoon();
    const res = await annuleer();
    expect([res.status, res.json.melding, res.json.duurMs]).toEqual([200, `Dienstruil geannuleerd. ${TERUG} ${TERUG2}`, undefined]);
    expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, ANNA], [BERT]]);
    expect(logtekst()).toMatch(/2 rij\(en\) teruggedraaid; terugruil 2102 op 15\/07\/2026: 1 rij\(en\) teruggedraaid\.$/);
  });

  it('heeft nog iemand die dag hetzelfde nummer, dan is dat geen tegenspraak', async () => {
    zetExcel('2101', '2102', 'vrij', '2101');
    stand([goedgekeurd()], rijen(BERT, '2101'), rijen(ANNA, '2102'), ookBijEvi());
    const res = await annuleer();
    expect([res.json.melding, res.json.duurMs]).toEqual([`Dienstruil geannuleerd. ${TERUG} ${TERUG2}`, undefined]);
    expect(rijdt('2101')).toEqual([ANNA, ANNA, EVI, EVI]);

    // Garage rijden er gewoon meer dan een op dezelfde dag.
    mem.planningCodes.push({ code: 'GAR', category: 'service', description: 'Garage', countsAsShift: true });
    zetExcel('GAR', 'vrij', 'vrij', 'GAR');
    stand([overname('r-1', ANNA, BERT, '08', { shiftLine: 'GAR', reason: 'Handmatige wissel door Admin, ziekte' })]);
    const garage = await annuleer('tok-admin');
    expect([garage.json.melding, garage.json.duurMs]).toEqual(['Wissel teruggedraaid. Dienst GAR op 15/07/2026 staat weer bij Anna Voorbeeld.', undefined]);
  });

  it('toont de Excel hem bij Bert en ook bij iemand anders, dan gaat de melding over Bert', async () => {
    zetExcel('vrij', '2101', 'vrij', '2101');
    stand([goedgekeurd({ swapType: 'overname', returnDate: undefined, returnCode: undefined })], rijen(BERT, '2101'), ookBijEvi());
    expect((await annuleer()).json.melding).toContain('De Excel toont dienst 2101 op 15/07/2026 nog bij Bert Voorbeeld.');
  });

  it('afwijzen en een wissel van de planning zelf krijgen hun eigen kop', async () => {
    gewoon();
    expect((await api('PATCH', '/api/swaps/r-1', { token: 'tok-planner', body: { status: 'rejected', ifStatus: 'approved' } })).json.melding).toMatch(/^Dienstruil afgewezen\. Dienst 2101/);
    stand([goedgekeurd({ reason: 'Handmatige wissel door Admin, ziekte' })], rijen(BERT, '2101'), rijen(ANNA, '2102'));
    expect((await annuleer('tok-admin')).json.melding).toMatch(/^Wissel teruggedraaid\. Dienst 2101/);
  });

  it('toont de Excel de dienst bij Bert, dan gaat het annuleren door met een waarschuwing die 20 seconden blijft', async () => {
    gewoon();
    zetExcel('vrij', '2101', 'vrij', 'vrij');
    const res = await annuleer();
    const excel = 'De Excel toont dienst 2101 op 15/07/2026 nog bij Bert Voorbeeld. Pas dat aan voor je volgende import, anders gaat de dienst terug naar Bert Voorbeeld.';
    expect([res.status, res.json.duurMs]).toEqual([200, 20000]);
    expect(res.json.melding).toBe(`Dienstruil geannuleerd. ${TERUG} ${excel} ${TERUG2} De Maandplanning toont dienst 2102 op 15/07/2026 bij niemand. Kijk die dag na.`);
    expect([rijdt('2101'), rijdt('2102')]).toEqual([[ANNA, ANNA], [BERT]]);
    expect(logtekst()).toContain(excel);
    expect(mem.activity.filter((a: any) => a.entityId === 'r-1').map((a: any) => a.action)).toEqual(['Dienstruil geannuleerd']);
  });

  it('staat de dienst bij iemand anders, dan valt er niets terug te zetten en zegt de melding bij wie', async () => {
    zetExcel('vrij', '2102', '2101', 'vrij');
    stand([goedgekeurd({ swapType: 'overname', returnDate: undefined, returnCode: undefined })], rijen(CELIA, '2101'), rijen(BERT, '2102'));
    const res = await annuleer();
    expect([res.status, res.json.melding, res.json.duurMs]).toEqual([200, 'Dienstruil geannuleerd. Dienst 2101 op 15/07/2026 staat bij Celia Voorbeeld, er is niets teruggezet.', 20000]);
    expect([status(), rijdt('2101')]).toEqual(['cancelled', [CELIA, CELIA]]);
    expect(logtekst()).toContain('staat bij Celia Voorbeeld');
  });

  it('staat de dienst nergens, dan zegt de melding dat', async () => {
    stand([goedgekeurd({ swapType: 'overname', returnDate: undefined, returnCode: undefined })], rijen(BERT, '2102'));
    const res = await annuleer();
    expect([res.status, res.json.duurMs]).toEqual([200, 20000]);
    expect(res.json.melding).toBe('Dienstruil geannuleerd. Dienst 2101 op 15/07/2026 staat niet in het rooster, er is niets teruggezet. De Maandplanning toont die bij Anna Voorbeeld. Kijk die dag na.');
  });

  for (const weg of WEGEN) {
    it(`${weg}: heeft Bert de dienst ook door een andere ruil, dan blijft hij bij Bert en noemt de melding die ruil`, async () => {
      // De Excel zette 2101 intussen bij Celia, en Celia gaf hem ook aan Bert.
      zetExcel('vrij', 'vrij', '2101', 'vrij');
      stand([goedgekeurd({ swapType: 'overname', returnDate: undefined, returnCode: undefined }), overname('r-2', CELIA, BERT, '07')], rijen(BERT, '2101'));
      const res = await beslis(weg, 'r-1', 'cancelled');
      const blijft = 'Dienst 2101 op 15/07/2026 blijft bij Bert Voorbeeld, door een andere ruil met Celia Voorbeeld.';
      expect(res.status).toBe(200);
      if (weg === 'PATCH') expect([res.json.melding, res.json.duurMs]).toEqual([`Dienstruil geannuleerd. ${blijft}`, 20000]);
      expect([status(), rijdt('2101'), (await opBord(BERT)).code]).toEqual(['cancelled', [BERT, BERT], '2101']);
      expect(logtekst()).toContain(blijft);
    });

    it(`${weg}: mislukt het vergelijken, dan gaat het annuleren door en zegt de melding dat het niet nagekeken is`, async () => {
      gewoon();
      await vervang('getPlanningMatrixRows', () => async () => { throw new Error('matrix: connection failure'); });
      const res = await beslis(weg, 'r-1', 'cancelled');
      expect(res.status).toBe(200);
      if (weg === 'PATCH') expect([res.json.melding, res.json.duurMs]).toEqual(['Dienstruil geannuleerd. Het rooster is teruggezet. Vergelijken met de Maandplanning lukte niet, kijk 15/07/2026 zelf na.', 20000]);
      expect([status(), rijdt('2101'), rijdt('2102')]).toEqual(['cancelled', [ANNA, ANNA], [BERT]]);
      expect(logtekst()).toContain('Vergelijken met de Maandplanning lukte niet');
    });
  }

  it('annuleert de lijst twee ruilen die dezelfde dienst aan Bert gaven, dan eindigt hij waar de Excel hem toont', async () => {
    for (const volgorde of [['r-1', 'r-2'], ['r-2', 'r-1']]) {
      zetExcel('vrij', 'vrij', '2101', 'vrij');
      const ruilen: any = { 'r-1': goedgekeurd({ swapType: 'overname', returnDate: undefined, returnCode: undefined }), 'r-2': overname('r-2', CELIA, BERT, '07') };
      stand(volgorde.map((id) => ruilen[id]), rijen(BERT, '2101'));
      const res = await api('POST', '/api/swaps', { token: 'tok-planner', body: mem.swaps.map((s: any) => ({ ...s, status: 'cancelled' })) });
      expect(res.status).toBe(200);
      expect([rijdt('2101'), (await opBord(CELIA)).code]).toEqual([[CELIA, CELIA], '2101']);
    }
  });

  it('een schoolrit volgt het bord: weer bij Anna, of bij Bert zolang de Excel hem daar toont', async () => {
    const schoolrit = () => stand([overname('r-1', ANNA, BERT, '08', { shiftLine: 'EEK6' })]);
    zetExcel('EEK6', 'vrij', 'vrij', 'vrij');
    schoolrit();
    const terug = await annuleer();
    expect([terug.json.melding, terug.json.duurMs, (await opBord(ANNA)).code]).toEqual(['Dienstruil geannuleerd. Dienst EEK6 op 15/07/2026 staat weer bij Anna Voorbeeld.', undefined, 'EEK6']);
    zetExcel('vrij', 'EEK6', 'vrij', 'vrij');
    schoolrit();
    const blijft = await annuleer();
    expect([blijft.json.melding, blijft.json.duurMs]).toEqual(['Dienstruil geannuleerd. De Excel toont dienst EEK6 op 15/07/2026 bij Bert Voorbeeld, dus die blijft daar tot je de Excel aanpast.', 20000]);
    expect(logtekst()).not.toContain('LET OP');
  });

  it('toont de Maandplanning de dag niet, dan zegt de melding dat vergelijken niet kon', async () => {
    gewoon();
    mem.planningMatrix = [];
    const res = await annuleer();
    expect(res.json.melding).toBe(`Dienstruil geannuleerd. ${TERUG} ${TERUG2} De Maandplanning toont 15/07/2026 niet, dus vergelijken kon niet.`);
    expect(res.json.duurMs).toBe(20000);
  });

  it('een tweede poging na een halve terugdraaiing maakt ze af en zegt waar alles staat', async () => {
    // De eerste poging zette 2101 terug en viel om vóór 2102.
    stand([goedgekeurd()], rijen(ANNA, '2101'), rijen(ANNA, '2102'));
    const res = await annuleer();
    expect([res.json.melding, rijdt('2101'), rijdt('2102')]).toEqual([`Dienstruil geannuleerd. ${TERUG} ${TERUG2}`, [ANNA, ANNA], [BERT]]);
    expect(logtekst()).not.toContain('LET OP');
  });

  it('een oude ruil zonder dienst-info: de melding zegt dat de planning niet aangepast is', async () => {
    stand([goedgekeurd({ shiftDate: undefined, shiftLine: undefined })], rijen(BERT, '2101'));
    const res = await annuleer();
    expect([res.json.melding, res.json.duurMs]).toEqual(['Dienstruil geannuleerd. De planning is niet aangepast, want deze oude ruil noemt geen dienst. Pas ze zelf aan.', 20000]);
    expect(rijdt('2101')).toEqual([BERT, BERT]);
  });

  it('een chauffeur krijgt nooit zo een melding met namen', async () => {
    metHarnasChauffeurs();
    stand([open({ status: 'pending', requesterId: '3' })], rijen('3', '2101'));
    const res = await beslis('PATCH', 'r-1', 'cancelled', 'tok-a');
    expect([res.status, res.json.melding, res.json.duurMs]).toEqual([200, undefined, undefined]);
  });
});
