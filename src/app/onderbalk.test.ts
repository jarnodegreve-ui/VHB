import { describe, expect, it } from 'vitest';
import { ONDERBALK_VRIJ, STANDAARD_ONDERBALK_STAF, eigenOnderbalk, kiesbaarInOnderbalk } from './onderbalk';
import { routeVan, sidebarRoutes, type Sectie } from './routes';

const ADMIN = { role: 'admin' };
const PLANNER = { role: 'planner' };

describe('eigen onderbalk (14-12): opgeslagen keuze → plekken in de balk', () => {
  it('geen of geen bruikbare keuze = de standaardbalk (null)', () => {
    expect(eigenOnderbalk(undefined, ADMIN)).toBeNull();
    expect(eigenOnderbalk(null, ADMIN)).toBeNull();
    expect(eigenOnderbalk('vandaag', ADMIN)).toBeNull();
    expect(eigenOnderbalk([], ADMIN)).toBeNull();
    expect(eigenOnderbalk(['bestaat-niet', 'dashboard', 7], ADMIN)).toBeNull();
  });

  it('houdt de volgorde en hoogstens vier plekken', () => {
    expect(eigenOnderbalk(['bezetting', 'vandaag'], ADMIN)).toEqual(['bezetting', 'vandaag']);
    expect(eigenOnderbalk(['looncontrole', 'bezetting', 'vandaag', 'verlof', 'ruil-verzoeken'], ADMIN))
      .toEqual(['looncontrole', 'bezetting', 'vandaag', 'verlof']);
    expect(ONDERBALK_VRIJ).toBe(4);
  });

  it('laat stil weg wat niet kan: onbekend, dubbel, Dashboard, verborgen, niet in het menu van de rol', () => {
    expect(eigenOnderbalk(['vandaag', 'vandaag', 'dashboard', 'instellingen', 'documenten', 'oud-scherm', 'verlof'], ADMIN))
      .toEqual(['vandaag', 'verlof']);
    // Gebruikers is alleen voor de admin.
    expect(eigenOnderbalk(['gebruikers', 'vandaag'], PLANNER)).toEqual(['vandaag']);
  });

  it('een hernoemde sleutel volgt zijn opvolger', () => {
    expect(eigenOnderbalk(['beheer-dienstoverzicht', 'ritbladen'], ADMIN)).toEqual(['dienstoverzicht', 'ritblaadjes']);
    // En telt dan als dubbel als de opvolger er al stond.
    expect(eigenOnderbalk(['dienstoverzicht', 'beheer-dienstoverzicht'], ADMIN)).toEqual(['dienstoverzicht']);
  });

  it('de standaardbalk van staf blijft Vandaag, Verlof, Dienstruil, Vervaldata', () => {
    expect(STANDAARD_ONDERBALK_STAF).toEqual(['vandaag', 'verlof', 'ruil-verzoeken', 'vervaldata']);
    expect(STANDAARD_ONDERBALK_STAF.every((v) => kiesbaarInOnderbalk(v, PLANNER))).toBe(true);
  });

  it('kiesbaar = alles uit het menu van de admin behalve Dashboard', () => {
    const secties: Sectie[] = ['algemeen', 'planning', 'afwezigheid', 'communicatie', 'techniek', 'systeem', 'account'];
    const menu = secties.flatMap((s) => sidebarRoutes(ADMIN, s)).map((r) => r.view);
    expect(menu.filter((v) => kiesbaarInOnderbalk(v, ADMIN))).toEqual(menu.filter((v) => v !== 'dashboard'));
    expect(kiesbaarInOnderbalk('dashboard', ADMIN)).toBe(false);
    expect(kiesbaarInOnderbalk('instellingen', ADMIN)).toBe(false);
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
    designsysteem: 'Design',
    'beheer-debug': 'Status',
    dekking: 'Open diensten',
    'voertuig-werken': 'Per bus',
    'live-bussen': 'Live',
  };

  it('elk scherm uit de lijst heeft zijn korte naam, en niets anders kreeg er een', () => {
    for (const [view, kort] of Object.entries(KORT)) expect(routeVan(view as never).kort).toBe(kort);
    const secties: Sectie[] = ['algemeen', 'planning', 'afwezigheid', 'communicatie', 'techniek', 'systeem'];
    const metKort = secties.flatMap((s) => sidebarRoutes(ADMIN, s)).filter((r) => r.kort).map((r) => r.view);
    expect(metKort.sort()).toEqual(Object.keys(KORT).sort());
  });

  it('Werkprestaties blijft voluit (staat ook in de balk van de technieker)', () => {
    expect(routeVan('werkprestaties').kort).toBeUndefined();
  });
});
