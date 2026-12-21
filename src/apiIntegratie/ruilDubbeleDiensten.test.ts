// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { api, mem } from './harnas';

const HEEN = '2027-01-13';
const TERUG = '2027-01-14';
const rij = (id: string, driverId: string, date = HEEN, line = '2101', startTime = '06:00', endTime = '09:00') =>
  ({ id, driverId, date, line, startTime, endTime });
const heenA = () => rij('heen-a', '3');
const heenB = () => rij('heen-b', '4');
const terugA = () => rij('terug-a', '3', TERUG, '2102');
const terugB = () => rij('terug-b', '4', TERUG, '2102');
const aanvraag = (returnDate?: string) => ({
  id: 'ab', shiftId: 'heen-a', requesterId: '3', targetDriverId: '4', status: 'accepted',
  createdAt: '2026-12-01T08:00:00Z', reason: '', shiftDate: HEEN, shiftLine: '2101',
  ...(returnDate ? { swapType: 'ruil', returnDate, returnCode: '2102' } : { swapType: 'overname' }),
});

const stand = () => structuredClone({
  planning: mem.planning, bord: mem.planningMatrix, ruilen: mem.swaps, log: mem.activity,
  meldingen: mem.meldingen, push: mem.pushesSent, mail: mem.emailsSent,
});

async function verwachtWeigering(beslis: () => ReturnType<typeof api>, dienst: string, dag: string) {
  const voor = stand();
  for (let poging = 0; poging < 2; poging++) {
    const res = await beslis();
    expect(res.status).toBe(409);
    expect(res.json.error).toContain(`Dienst ${dienst} staat op ${dag} bij beide chauffeurs`);
    expect(res.json.error).toMatch(/probeer/i);
    expect(res.json.error.length).toBeLessThanOrEqual(240);
    expect(stand()).toEqual(voor);
  }
}

for (const weg of ['PATCH', 'POST'] as const) {
  for (const [status, token] of [['approved', 'tok-planner'], ['completed', 'tok-admin']] as const) {
    describe(`${weg}, ${status} bij een dienst met twee houders`, () => {
      const beslis = () => weg === 'PATCH'
        ? api('PATCH', '/api/swaps/ab', { token, body: { status, ifStatus: 'accepted' } })
        : api('POST', '/api/swaps', { token, body: mem.swaps.map(s => ({ ...s, status })) });

      it('houdt een dubbele heendienst tegen, ook met identieke uren', async () => {
        mem.swaps = [aanvraag()];
        mem.planning = [heenA(), heenB()];
        await verwachtWeigering(beslis, '2101', '13/01/2027');
      });

      it('voegt twee verschillende delen van dezelfde dienst niet samen', async () => {
        mem.swaps = [aanvraag()];
        mem.planning = [heenA(), rij('laat', '4', HEEN, '2101', '16:00', '19:00')];
        await verwachtWeigering(beslis, '2101', '13/01/2027');
      });

      for (const verwerkt of [false, true]) {
        it(`weigert de hele ruil bij een dubbele terugdienst als de heendienst bij ${verwerkt ? 'B' : 'A'} staat`, async () => {
          mem.swaps = [aanvraag(TERUG)];
          mem.planning = [verwerkt ? heenB() : heenA(), terugA(), terugB()];
          await verwachtWeigering(beslis, '2102', '14/01/2027');
        });
      }

      it('verplaatst een gesplitste dienst in zijn geheel en laat een al verwerkte terugdienst staan', async () => {
        mem.swaps = [aanvraag(TERUG)];
        const laat = rij('laat', '3', HEEN, '2101', '16:00', '19:00');
        const andereDag = rij('ander', '4', '2027-01-15');
        mem.planning = [heenA(), laat, terugA(), andereDag];
        expect((await beslis()).status).toBe(200);
        expect(mem.planning).toEqual([{ ...heenA(), driverId: '4' }, { ...laat, driverId: '4' }, terugA(), andereDag]);
        expect(mem.swaps[0].status).toBe(status);
      });

      it('laat een volledig verwerkte ruil ongemoeid', async () => {
        mem.swaps = [aanvraag(TERUG)];
        mem.planning = [heenB(), terugA()];
        expect((await beslis()).status).toBe(200);
        expect(mem.planning).toEqual([heenB(), terugA()]);
        expect(mem.swaps[0].status).toBe(status);
      });
    });
  }
}

describe('de beheerder wijzigt een open aanvraag terwijl hij de lijst opslaat', () => {
  for (const status of ['approved', 'completed']) {
    it(`controleert bij ${status} ook de nieuwe ontvanger`, async () => {
      mem.users.push({ id: '5', name: 'Chauffeur C', role: 'chauffeur', isActive: true });
      mem.swaps = [{ ...aanvraag(), status: 'pending' }];
      mem.planning = [heenA(), rij('heen-c', '5')];
      await verwachtWeigering(() => api('POST', '/api/swaps', {
        token: 'tok-admin', body: [{ ...mem.swaps[0], targetDriverId: '5', status }],
      }), '2101', '13/01/2027');
    });
  }

  it('controleert ook een gewijzigde terugdienst als de oorspronkelijke ruil al verwerkt leek', async () => {
    mem.swaps = [{ ...aanvraag(TERUG), status: 'pending' }];
    mem.planning = [heenB(), terugA(), rij('a', '3', HEEN, '2102'), rij('b', '4', HEEN, '2102')];
    await verwachtWeigering(() => api('POST', '/api/swaps', {
      token: 'tok-admin', body: [{ ...mem.swaps[0], returnDate: HEEN, status: 'approved' }],
    }), '2102', '13/01/2027');
  });
});

it('controleert de hele lijst vóór de eerste goedkeuring, ook bij een dubbele terugdienst op dezelfde dag', async () => {
  const eerder = { ...aanvraag(), id: 'eerder', shiftId: 'ander', shiftDate: '2027-01-12' };
  mem.swaps = [eerder, aanvraag(HEEN)];
  mem.planning = [rij('ander', '3', '2027-01-12'), heenA(), rij('a', '3', HEEN, '2102'), rij('b', '4', HEEN, '2102')];
  await verwachtWeigering(() => api('POST', '/api/swaps', {
    token: 'tok-planner', body: mem.swaps.map(s => ({ ...s, status: 'approved' })),
  }), '2102', '13/01/2027');
});

describe('handmatige wissel op één dag', () => {
  const wissel = (returnLine?: string) => api('POST', '/api/admin/shift-swap', {
    token: 'tok-admin', body: { date: HEEN, fromDriverId: '3', toDriverId: '4', line: '2101', returnLine, reason: 'Wissel' },
  });

  it('weigert ook wanneer de rij bij B geen uren heeft', async () => {
    mem.planning = [heenA(), { id: 'leeg', driverId: '4', date: HEEN, line: '2101' }];
    await verwachtWeigering(() => wissel(), '2101', '13/01/2027');
  });

  it('weigert een dubbele terugdienst vóór de eerste verplaatsing', async () => {
    mem.planning = [heenA(), rij('b', '4', HEEN, '2102'), rij('a', '3', HEEN, '2102')];
    await verwachtWeigering(() => wissel('2102'), '2102', '13/01/2027');
  });

  it('laat de gewone wissel van twee verschillende diensten toe', async () => {
    mem.planning = [heenA(), rij('b', '4', HEEN, '2102')];
    expect((await wissel('2102')).status).toBe(200);
    expect(mem.planning).toEqual([{ ...heenA(), driverId: '4' }, rij('b', '3', HEEN, '2102')]);
  });
});
