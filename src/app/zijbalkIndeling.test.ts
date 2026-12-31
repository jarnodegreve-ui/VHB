import { describe, expect, it } from 'vitest';
import { magView, padVan, routeVanPad, sectieLabel, sidebarRoutes } from './routes';
import { routeUitPad } from './router';

/**
 * Indeling van de zijbalk (Jarno 30-09): Vervaldata onder Planning, Mails
 * onder Communicatie, Rapporten onder Systeem in plaats van een eigen sectie,
 * Personeel heet Afwezigheid en Laadpalen heet Laadplein. Wie wat mag zien
 * blijft gelijk.
 */
const views = (...args: Parameters<typeof sidebarRoutes>) => sidebarRoutes(...args).map((r) => r.view);

describe('Zijbalk: indeling per sectie', () => {
  it('Vervaldata staat onder Planning, Afwezigheid houdt Verlofkalender en Ziekte', () => {
    expect(views('planner', 'planning').at(-1)).toBe('vervaldata');
    expect(views('planner', 'afwezigheid')).toEqual(['verlof-kalender', 'ziekte']);
    expect(sectieLabel('vervaldata')).toBe('Beheer · Planning');
    expect(sectieLabel('ziekte')).toBe('Beheer · Afwezigheid');
  });

  it('Mails staat onder Communicatie en blijft alleen voor de admin', () => {
    expect(views('admin', 'communicatie')).toEqual(['beheer-updates', 'beheer-omleidingen', 'beheer-mails']);
    expect(views('planner', 'communicatie')).toEqual(['beheer-updates', 'beheer-omleidingen']);
    expect(sectieLabel('beheer-mails')).toBe('Beheer · Communicatie');
  });

  it('Rapporten staat bovenaan Systeem; de planner ziet daar alleen Rapporten', () => {
    expect(views('admin', 'systeem')).toEqual(['rapporten', 'gebruikers', 'toestellen', 'activiteit', 'ocpi-monitoring', 'beheer-debug']);
    expect(views('planner', 'systeem')).toEqual(['rapporten']);
    expect(views('chauffeur', 'systeem')).toEqual([]);
    expect(views('technieker', 'systeem')).toEqual([]);
    expect(sectieLabel('rapporten')).toBe('Systeem');
  });
});

describe('Planning: zeven regels, vier schermen achter een knop (30-12)', () => {
  const ACHTER_EEN_KNOP = [
    ['planning-matrix', '/beheer/planningsoverzicht', 'Planningsoverzicht'],
    ['planning-codes', '/beheer/planningscodes', 'Planningscodes'],
    ['dagtypekalender', '/beheer/dagtypekalender', 'Dagtypekalender'],
    ['dienstopbouw', '/beheer/dienstopbouw', 'Dienstopbouw'],
  ] as const;

  it('planner en admin zien dezelfde zeven regels, chauffeur en technieker geen', () => {
    for (const rol of ['planner', 'admin'] as const) {
      expect(sidebarRoutes(rol, 'planning').map((r) => r.label)).toEqual([
        'Overzicht', 'Beheer planning', 'Dienstoverzicht', 'Dagadministratie', 'Looncontrole', 'Openstaande diensten', 'Vervaldata',
      ]);
    }
    expect(views('chauffeur', 'planning')).toEqual([]);
    expect(views('technieker', 'planning')).toEqual([]);
  });

  it.each(ACHTER_EEN_KNOP)('%s: adres, naam, plaats en rollen blijven', (view, pad, label) => {
    expect(routeUitPad(pad)).toEqual({ view, params: [] });
    expect(padVan(view)).toBe(pad);
    expect(routeVanPad(pad.slice(1))?.label).toBe(label);
    expect(sectieLabel(view)).toBe('Beheer · Planning');
    expect((['chauffeur', 'technieker', 'planner', 'admin'] as const).filter((rol) => magView(rol, view))).toEqual(['planner', 'admin']);
  });
});

describe('Designsysteem: niet in het menu, wel te openen (30-12)', () => {
  it('staat voor niemand in het menu; adres, naam en rol blijven', () => {
    for (const rol of ['admin', 'planner', 'chauffeur', 'technieker'] as const) expect(views(rol, 'systeem')).not.toContain('designsysteem');
    expect(routeUitPad('/beheer/designsysteem')).toEqual({ view: 'designsysteem', params: [] });
    expect(routeVanPad('beheer/designsysteem')?.label).toBe('Designsysteem');
    expect(sectieLabel('designsysteem')).toBe('Systeem');
    expect((['chauffeur', 'technieker', 'planner', 'admin'] as const).filter((rol) => magView(rol, 'designsysteem'))).toEqual(['admin']);
  });
});

describe('Laadplein: naam en pad', () => {
  it('heet Laadplein op /beheer/laadplein', () => {
    expect(routeVanPad('beheer/laadplein')?.label).toBe('Laadplein');
    expect(padVan('ocpi-monitoring', ['maand', '2026-08'])).toBe('/beheer/laadplein/maand/2026-08');
  });

  it('het oude pad /beheer/laadpalen (ook met tabblad) wijst naar hetzelfde scherm', () => {
    expect(routeUitPad('/beheer/laadpalen')).toEqual({ view: 'ocpi-monitoring', params: [] });
    expect(routeUitPad('/beheer/laadpalen/maand/2026-08')).toEqual({ view: 'ocpi-monitoring', params: ['maand', '2026-08'] });
  });
});
