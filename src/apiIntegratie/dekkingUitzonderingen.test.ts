// @vitest-environment node
import { api, mem } from './harnas';
import { describe, it, expect, beforeEach } from 'vitest';

// Een uitzondering staat in de opslag als "van..tot|naam van de lijst". De naam
// is vrije tekst en mag zelf een streep bevatten. Het lezen zocht tot 22-12 de
// laatste streep in plaats van de eerste: de uitzonderingen van zo'n lijst telden
// na Opslaan niet meer mee, en waren weg voor wie het scherm daarna opnieuw opende.
describe('de uitzonderingen van een lijst met een streep in haar naam', () => {
  const LIJST = 'zondag | winter';
  const DAG = '2030-09-02'; // een maandag
  const UITZONDERINGEN = [
    { from: DAG, to: DAG, dayType: LIJST },
    { from: '2030-12-25', to: '2030-12-26', dayType: 'zondag|kort' },
    { from: '2030-12-27', to: '2030-12-27', dayType: 'schooldag' },
  ];
  const INSTELLINGEN = {
    dayTypes: [
      { name: 'schooldag', services: ['12'] },
      { name: LIJST, services: ['14'] },
      { name: 'zondag|kort', services: ['22'] },
    ],
    weekdays: ['', 'schooldag', 'schooldag', 'schooldag', 'schooldag', 'schooldag', ''],
    weekdayPeriods: [],
    overrides: UITZONDERINGEN,
  };
  const bewaar = async (body: unknown) => expect((await api('PUT', '/api/coverage-expectations', { token: 'tok-planner', body })).status).toBe(200);
  const laad = async () => {
    const res = await api('GET', '/api/coverage-expectations', { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json;
  };
  /** De lijst en de open diensten van DAG, zoals het scherm ze krijgt. */
  const dekking = async () => {
    const res = await api('GET', `/api/coverage-gaps?from=${DAG}&to=${DAG}`, { token: 'tok-planner' });
    expect(res.status).toBe(200);
    return res.json.days.map((d: { dayType: string; missing: string[] }) => [d.dayType, d.missing]);
  };

  beforeEach(() => {
    mem.coverageExpectations = {};
    mem.planning = [];
    mem.leave = [];
    mem.swaps = [];
    mem.planningMatrix = [{ id: 'm-streep', source_date: DAG, day_type: '', assignments: {}, raw_row: '' }];
  });

  it('komen na Opslaan ongewijzigd terug en gelden in de dekking, ook na nog eens Opslaan', async () => {
    await bewaar(INSTELLINGEN);
    const eerst = await laad();
    expect(eerst.overrides).toEqual(UITZONDERINGEN);
    expect(await dekking()).toEqual([[LIJST, ['14']]]);
    // Het scherm stuurt terug wat het kreeg: vroeger waren ze daarmee ook uit de opslag weg.
    await bewaar(eerst);
    expect((await laad()).overrides).toEqual(UITZONDERINGEN);
  });

  it('wat de vorige versie zo bewaarde is weer leesbaar, zonder iets om te zetten', async () => {
    mem.coverageExpectations = {
      schooldag: ['12'],
      [LIJST]: ['14'],
      __weekdagen__: INSTELLINGEN.weekdays,
      __uitzonderingen__: [`${DAG}..${DAG}|${LIJST}`],
    };
    expect((await laad()).overrides).toEqual([UITZONDERINGEN[0]]);
    expect(await dekking()).toEqual([[LIJST, ['14']]]);
  });
});
