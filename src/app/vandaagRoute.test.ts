import { describe, expect, it } from 'vitest';
import { ALLE_VIEWS, bekendeView, magView, routeVanPad } from './routes';
import { routeUitPad, routeUitUrl } from './router';

/**
 * 30-12: het scherm Vandaag is weg (keuze Jarno). Een oude link in een mail,
 * een pushbericht, een melding of een bladwijzer opent het Overzicht. Een
 * bewaarde plek in de onderbalk krijgt iets anders: src/app/onderbalk.test.ts.
 */
describe('het verdwenen scherm Vandaag', () => {
  it('bestaat niet meer als scherm', () => {
    expect((ALLE_VIEWS as readonly string[]).includes('vandaag')).toBe(false);
  });

  it('het oude pad opent het Overzicht, ook met een datum erachter', () => {
    expect(routeVanPad('vandaag')?.view).toBe('werkvoorraad');
    expect(routeUitPad('/vandaag')?.view).toBe('werkvoorraad');
    expect(routeUitPad('/vandaag/2027-01-04')?.view).toBe('werkvoorraad');
  });

  it('de oude sleutel (?view= van een pushbericht, het onthouden laatste scherm) ook', () => {
    expect(bekendeView('vandaag')).toBe('werkvoorraad');
    expect(routeUitUrl('/?view=vandaag')).toEqual({ view: 'werkvoorraad', params: [] });
  });

  it('dezelfde rollen als voorheen: alleen planner en admin', () => {
    expect((['chauffeur', 'technieker', 'planner', 'admin'] as const).filter((rol) => magView(rol, 'werkvoorraad'))).toEqual(['planner', 'admin']);
  });
});
