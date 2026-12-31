import { describe, expect, it } from 'vitest';
import { ONDERBALK_VRIJ, STANDAARD_ONDERBALK_STAF, eigenOnderbalk, kiesbaarInOnderbalk } from './onderbalk';
import { ROUTES, routeVan, sidebarRoutes, type Sectie } from './routes';

const ADMIN = { role: 'admin' };
const PLANNER = { role: 'planner' };

describe('eigen onderbalk (14-12): opgeslagen keuze → plekken in de balk', () => {
  it('geen of geen bruikbare keuze = de standaardbalk (null)', () => {
    expect(eigenOnderbalk(undefined, ADMIN)).toBeNull();
    expect(eigenOnderbalk(null, ADMIN)).toBeNull();
    expect(eigenOnderbalk('verlof', ADMIN)).toBeNull();
    expect(eigenOnderbalk([], ADMIN)).toBeNull();
    expect(eigenOnderbalk(['bestaat-niet', 'dashboard', 7], ADMIN)).toBeNull();
  });

  it('houdt de volgorde en hoogstens vier plekken', () => {
    expect(eigenOnderbalk(['bezetting', 'dekking'], ADMIN)).toEqual(['bezetting', 'dekking']);
    expect(eigenOnderbalk(['looncontrole', 'bezetting', 'dekking', 'verlof', 'ruil-verzoeken'], ADMIN))
      .toEqual(['looncontrole', 'bezetting', 'dekking', 'verlof']);
    expect(ONDERBALK_VRIJ).toBe(4);
  });

  it('laat stil weg wat niet kan: onbekend, dubbel, Dashboard, verborgen, niet in het menu van de rol', () => {
    expect(eigenOnderbalk(['dekking', 'dekking', 'dashboard', 'instellingen', 'documenten', 'oud-scherm', 'verlof'], ADMIN))
      .toEqual(['dekking', 'verlof']);
    // Gebruikers is alleen voor de admin.
    expect(eigenOnderbalk(['gebruikers', 'dekking'], PLANNER)).toEqual(['dekking']);
  });

  it('een hernoemde sleutel volgt zijn opvolger', () => {
    expect(eigenOnderbalk(['beheer-dienstoverzicht', 'ritbladen'], ADMIN)).toEqual(['dienstoverzicht', 'ritblaadjes']);
    // En telt dan als dubbel als de opvolger er al stond.
    expect(eigenOnderbalk(['dienstoverzicht', 'beheer-dienstoverzicht'], ADMIN)).toEqual(['dienstoverzicht']);
  });

  it('een bewaarde plek van het verdwenen scherm Vandaag wordt Live voertuigen, op dezelfde plek (30-12)', () => {
    expect(eigenOnderbalk(['bezetting', 'vandaag', 'verlof'], ADMIN)).toEqual(['bezetting', 'live-bussen', 'verlof']);
    // De enige keuze: de balk blijft een eigen balk, geen lege of standaardbalk.
    expect(eigenOnderbalk(['vandaag'], ADMIN)).toEqual(['live-bussen']);
    // Staat Live voertuigen er al, ervoor of erna, dan houdt het zijn eigen plek en valt die van Vandaag weg.
    expect(eigenOnderbalk(['live-bussen', 'vandaag', 'verlof'], ADMIN)).toEqual(['live-bussen', 'verlof']);
    expect(eigenOnderbalk(['vandaag', 'verlof', 'live-bussen'], ADMIN)).toEqual(['verlof', 'live-bussen']);
    // Wie Live voertuigen niet mag zien, krijgt er niets voor in de plaats.
    for (const wie of [{ role: 'chauffeur' }, { role: 'technieker' }, { role: 'chauffeur', ookTechnieker: true }]) {
      expect(eigenOnderbalk(['vandaag', 'verlof'], wie)).toEqual(['verlof']);
      expect(eigenOnderbalk(['vandaag'], wie)).toBeNull();
    }
  });

  it('de standaardbalk van staf is Live voertuigen, Verlof, Dienstruil, Vervaldata', () => {
    expect(STANDAARD_ONDERBALK_STAF).toEqual(['live-bussen', 'verlof', 'ruil-verzoeken', 'vervaldata']);
    expect(STANDAARD_ONDERBALK_STAF.every((v) => kiesbaarInOnderbalk(v, PLANNER))).toBe(true);
  });

  it('kiesbaar = alles uit het menu van de admin behalve Dashboard', () => {
    const secties: Sectie[] = ['algemeen', 'planning', 'afwezigheid', 'communicatie', 'techniek', 'systeem', 'account'];
    const menu = secties.flatMap((s) => sidebarRoutes(ADMIN, s)).map((r) => r.view);
    expect(menu.filter((v) => kiesbaarInOnderbalk(v, ADMIN))).toEqual(menu.filter((v) => v !== 'dashboard'));
    expect(kiesbaarInOnderbalk('dashboard', ADMIN)).toBe(false);
    expect(kiesbaarInOnderbalk('instellingen', ADMIN)).toBe(false);
    // Sinds 30-12 niet meer in het menu, dus ook hier niet; een bewaarde plek valt weg.
    expect(kiesbaarInOnderbalk('designsysteem', ADMIN)).toBe(false);
    expect(eigenOnderbalk(['designsysteem', 'verlof'], ADMIN)).toEqual(['verlof']);
  });

  it('een bewaarde plek van de vier schermen achter een knop valt weg; de balk blijft heel (30-12)', () => {
    const vier = ['planning-matrix', 'planning-codes', 'dagtypekalender', 'dienstopbouw'] as const;
    for (const view of vier) {
      expect(kiesbaarInOnderbalk(view, ADMIN)).toBe(false);
      // De enige keuze: geen lege balk, wel de standaardbalk.
      expect(eigenOnderbalk([view], ADMIN)).toBeNull();
      // Naast andere: die blijven staan, in dezelfde volgorde.
      expect(eigenOnderbalk(['bezetting', view, 'verlof'], ADMIN)).toEqual(['bezetting', 'verlof']);
    }
    expect(eigenOnderbalk([...vier], ADMIN)).toBeNull();
    // Ze nemen geen plek in van wat erna komt.
    expect(eigenOnderbalk([...vier, 'verlof', 'dekking'], ADMIN)).toEqual(['verlof', 'dekking']);
  });
});

describe('korte namen voor de balk (14-12)', () => {
  // De namen die Jarno goedkeurde; menu en topbar houden het volle label.
  const KORT: Record<string, string> = {
    bezetting: 'Maandplan',
    'beheer-roosters': 'Planning',
    'planning-matrix': 'Matrix',
    'planning-codes': 'Codes',
    dagtypekalender: 'Dagtypes',
    dienstoverzicht: 'Diensten',
    dienstopbouw: 'Opbouw',
    dagafsluiting: 'Dagadmin',
    looncontrole: 'Loon',
    'verlof-kalender': 'Kalender',
    'beheer-debug': 'Status',
    dekking: 'Open diensten',
    'voertuig-werken': 'Per bus',
    'live-bussen': 'Live',
  };

  it('elk scherm uit de lijst heeft zijn korte naam, en niets anders kreeg er een', () => {
    for (const [view, kort] of Object.entries(KORT)) expect(routeVan(view as never).kort).toBe(kort);
    // Alle schermen, ook wie niet in het menu staat.
    const metKort = ROUTES.filter((r) => r.kort).map((r) => r.view);
    expect(metKort.sort()).toEqual(Object.keys(KORT).sort());
  });

  it('Werkprestaties blijft voluit (staat ook in de balk van de technieker)', () => {
    expect(routeVan('werkprestaties').kort).toBeUndefined();
  });
});
