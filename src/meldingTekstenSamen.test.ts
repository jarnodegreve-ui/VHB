// @vitest-environment node
import { expect, it } from 'vitest';
import {
  dienstToegewezenTekst, meldingenPerTekst, naamVoorMelding, ruilAanvraagMelding,
  ruilBeslisMelding, ruilValidatieMelding, type RuilBeslissing,
} from '../api/_lib/meldingTeksten';

const users = [{ id: 'a', name: 'Team A' }, { id: 'b', name: 'Team B' }];
const ruil = {
  requesterId: 'a', targetDriverId: 'b', shiftDate: '2027-01-05', shiftLine: '101',
  returnDate: '2027-01-06', returnCode: '202', swapType: 'ruil',
};
const namen = {
  aanvrager: naamVoorMelding(users, ruil.requesterId),
  collega: naamVoorMelding(users, ruil.targetDriverId),
};

it('houdt de vraag aan de collega en de controle voor de planning uit elkaar', () => {
  expect(ruilAanvraagMelding(ruil, namen)).toEqual({
    titel: 'Nieuwe dienstruil-aanvraag',
    body: 'Team A vraagt een ruil: jij krijgt dienst 101 op di 05/01, in ruil voor jouw dienst 202 op wo 06/01.',
  });
  expect(ruilValidatieMelding(ruil, namen)).toEqual({
    titel: 'Dienstruil wacht op validatie',
    body: 'Team B accepteerde de ruil van Team A: dienst 101 op di 05/01 tegen dienst 202 op wo 06/01. Rij- en rusttijden checken.',
  });
});

it('houdt ook bij dezelfde titel de persoonlijke teksten in de oorspronkelijke volgorde', () => {
  const beslissing: RuilBeslissing = {
    ruil, namen, van: 'accepted', naar: 'approved', doorStaf: true,
    planning: { richting: 'doorgevoerd', benen: { aangeboden: true, terug: true } },
  };
  const groepen = meldingenPerTekst(['b', 'a', '', 'b'], id => ruilBeslisMelding(beslissing, id));
  expect(groepen).toEqual([
    {
      titel: 'Dienstruil goedgekeurd', userIds: ['b'],
      body: 'Goedgekeurd: je rijdt dienst 101 op di 05/01, Team A rijdt dienst 202 op wo 06/01.',
    },
    {
      titel: 'Dienstruil goedgekeurd', userIds: ['a'],
      body: 'Goedgekeurd: je rijdt dienst 202 op wo 06/01, Team B rijdt dienst 101 op di 05/01.',
    },
  ]);
});

it('groepeert identieke toewijzingen en houdt onvolledige uren apart', () => {
  const eerste = { startTime: '07:00', endTime: '09:20' };
  const laatste = { startTime: '14:15', endTime: '17:30' };
  expect(meldingenPerTekst(['a', 'b', 'c'], id => ({
    titel: 'Dienst toegewezen',
    body: dienstToegewezenTekst({
      dienst: ruil.shiftLine, datum: ruil.shiftDate,
      delen: [eerste, id === 'b' ? { startTime: '14:15' } : laatste],
    }),
  }))).toEqual([
    { titel: 'Dienst toegewezen', body: 'Je rijdt dienst 101 op di 05/01: 07:00–09:20 en 14:15–17:30.', userIds: ['a', 'c'] },
    { titel: 'Dienst toegewezen', body: 'Je rijdt dienst 101 op di 05/01. Bekijk je rooster.', userIds: ['b'] },
  ]);
});
