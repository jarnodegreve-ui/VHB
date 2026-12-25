import { expect, it } from 'vitest';
import { kiesRitblad } from '../api/_lib/ritbladKeuze';
import { berekenWerkvoorraad } from './lib/werkvoorraad';

it('een document verschijnt precies dertig kalenderdagen voor de vervaldag in de werkvoorraad', () => {
  const document = { userId: 'proef', soort: 'code95', validUntil: '2027-01-30' };
  const taken = (dag: string) => berekenWerkvoorraad({
    now: new Date(dag + 'T12:00:00'),
    users: [{ id: 'proef', name: 'Proef', employeeId: 'proef', role: 'chauffeur', isActive: true }],
    shifts: [], leaveRequests: [], swaps: [], matrixHistory: [], coverageDays: null, pendingDevices: [],
    vervaldata: [document],
  }).vervalTaken;
  expect(taken('2026-12-30')).toEqual([]);
  expect(taken('2026-12-31')).toEqual([{ ...document, dagen: 30 }]);
  expect(taken('2027-01-01')).toEqual([{ ...document, dagen: 29 }]);
});

it('zonder huidig ritblad kiest de server de jongste eerdere bundel, ook na een lege versie', () => {
  const eerste = { id: 'a', geldigVanaf: '2026-09-01' };
  const laatsteMetBlad = { id: 'b', geldigVanaf: '2026-10-01' };
  const zonderBlad = { id: 'c', geldigVanaf: '2026-12-01' };
  const huidig = { id: 'd', geldigVanaf: '2027-01-01' };
  const toekomst = { id: 'e', geldigVanaf: '2027-02-01' };
  const vorige = { dienstregelingId: 'b' };
  const bundels = [{ dienstregelingId: 'e' }, { dienstregelingId: 'a' }, vorige];
  const versies = [zonderBlad, eerste, toekomst, huidig, laatsteMetBlad];
  expect(kiesRitblad(versies, bundels, huidig.geldigVanaf)).toEqual({
    versie: huidig, bundel: null, vorige: { versie: laatsteMetBlad, bundel: vorige },
  });
});
