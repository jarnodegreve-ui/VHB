import { describe, expect, it } from 'vitest';
import { LEAVE_TYPE_LABEL, redenVoorChauffeur } from '../api/_lib/helpers';
import { kaleReden } from './lib/ruilBadge';

describe('redenVoorChauffeur', () => {
  it.each([
    'Mondelinge dienstruil', 'Mondelinge dienstruil, vervanging voor 2 dagen', 'Ruil op papier ondertekend', 'Rijdt liever de vroege dienst', 'Afwezig',
  ])('vervangt de naam van de uitvoerder door "de planner" en laat de reden staan: %s', (reden) => {
    expect(redenVoorChauffeur(`Handmatige wissel door Annelies Admin, ${reden}`)).toBe(`Handmatige wissel door de planner, ${reden}`);
  });

  // Elk label dat de schermen kunnen sturen: komt er een verloftype bij, dan telt het hier mee.
  it.each([
    ...Object.values(LEAVE_TYPE_LABEL), ...Object.values(LEAVE_TYPE_LABEL).map((label) => `${label}, een woordje uitleg`),
    'ziek', 'IS ZIEK', 'moest naar het ziekenhuis', 'Mondelinge dienstruil, want ziek', 'neemt klein verlet',
  ])('gaat de reden over een afwezigheid, dan staat er alleen dat iemand afwezig is: %s', (reden) => {
    expect(redenVoorChauffeur(`Handmatige wissel door Annelies Admin, ${reden}`)).toBe('Handmatige wissel door de planner, Afwezig');
  });

  // Tot 06-09-2026 stond er een streep tussen de naam, de reden en de toelichting.
  it.each([
    ['Ziekte', ', Afwezig'],
    ['Ziekte \u2014 griep, sinds maandag', ', Afwezig'],
    ['Mondelinge dienstruil', ''],
    ['Mondelinge dienstruil \u2014 gebeld, allebei akkoord', ', allebei akkoord'],
  ])('een wissel uit de tijd van de streep: %s', (reden, leest) => {
    expect(redenVoorChauffeur(`Handmatige wissel door Annelies Admin \u2014 ${reden}`)).toBe(`Handmatige wissel door de planner${leest}`);
  });

  it('kijkt naar de reden, niet naar de naam van wie de wissel deed', () => {
    expect(redenVoorChauffeur('Handmatige wissel door Ziekelore Voorbeeld, Mondelinge dienstruil')).toBe('Handmatige wissel door de planner, Mondelinge dienstruil');
    expect(redenVoorChauffeur('Handmatige wissel door Ziekelore Voorbeeld')).toBe('Handmatige wissel door de planner');
  });

  it('zonder komma blijft alleen het voorvoegsel met "de planner" over', () => {
    expect(redenVoorChauffeur('Handmatige wissel door Annelies Admin')).toBe('Handmatige wissel door de planner');
  });

  it('laat een gewone ruilreden en lege waarden ongemoeid', () => {
    expect(redenVoorChauffeur('Ik heb een afspraak, door omstandigheden')).toBe('Ik heb een afspraak, door omstandigheden');
    expect(redenVoorChauffeur('Mijn kind is ziek, wil je ruilen?')).toBe('Mijn kind is ziek, wil je ruilen?');
    expect(redenVoorChauffeur('')).toBe('');
    expect(redenVoorChauffeur(undefined)).toBeUndefined();
    expect(redenVoorChauffeur(null)).toBeUndefined();
  });

  it('is idempotent en de client haalt er nog steeds de kale reden uit', () => {
    for (const [reden, leest] of [['Ziekte, griep', 'Afwezig'], ['Mondelinge dienstruil', 'Mondelinge dienstruil']]) {
      const een = redenVoorChauffeur(`Handmatige wissel door Annelies Admin, ${reden}`)!;
      expect(redenVoorChauffeur(een)).toBe(een);
      expect(kaleReden(een)).toBe(leest);
    }
  });
});
