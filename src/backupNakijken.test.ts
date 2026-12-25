// @vitest-environment node
/**
 * De controle op een back-up, elke nacht na het maken en elke maand na het
 * teruglezen. Wat ze meldt, staat woordelijk in de mail aan de beheerders.
 */
import { describe, expect, it, vi } from 'vitest';
import { checkBackupIntegrity } from '../api/_lib/storage.js';

vi.mock('../api/_lib/db.js', () => ({ db: null, supabase: null, supabaseAdmin: null }));

const volledig: Record<string, unknown> = {
  users: [{ id: '1', role: 'admin' }, { id: '3', role: 'chauffeur' }], planning: [], services: [], diversions: [], updates: [], leave: [], swaps: [],
  planningCodes: [], planningMatrixRows: [], activityLog: [], coverageExpectations: {},
};
const nakijken = (anders: Record<string, unknown> = {}) => checkBackupIntegrity({ collections: { ...volledig, ...anders } });

describe('een back-up nakijken', () => {
  it('keurt een back-up goed, ook als er buiten de gebruikers alleen lege lijsten in staan', () => {
    expect(nakijken()).toEqual({ ok: true, issues: [] });
  });

  it.each(Object.keys(volledig))('noemt %s als dat deel ontbreekt of een andere vorm heeft', (naam) => {
    for (const kapot of [undefined, null, 'tekst', naam === 'coverageExpectations' ? [] : {}]) {
      const { ok, issues } = nakijken({ [naam]: kapot });
      expect(ok).toBe(false);
      expect(issues[0]).toContain(`'${naam}'`);
    }
  });

  it('noemt elk deel waar iets aan scheelt, niet alleen het eerste', () => {
    const { ok, issues } = nakijken({ services: undefined, swaps: {}, coverageExpectations: [] });
    expect(ok).toBe(false);
    expect(issues).toEqual(['services', 'swaps', 'coverageExpectations'].map((deel) => expect.stringContaining(`'${deel}'`)));
  });

  it('merkt het als er geen gebruikers of geen beheerder in staan', () => {
    expect(nakijken({ users: [] })).toEqual({ ok: false, issues: ['geen gebruikers in de back-up'] });
    expect(nakijken({ users: [{ id: '2', role: 'planner' }] })).toEqual({ ok: false, issues: [expect.stringContaining('geen admin-account')] });
  });

  it.each([[{}], [{ collections: null }], [{ collections: 'tekst' }]])('keurt een bestand zonder inhoud af: %j', (bestand) => {
    expect(checkBackupIntegrity(bestand as any)).toEqual({ ok: false, issues: ['collections ontbreekt of is geen object'] });
  });

  it('merkt het als de inhoud niet als bestand te bewaren is', () => {
    const rond: Record<string, unknown> = { id: '1', role: 'admin' };
    rond.zelf = rond;
    expect(nakijken({ users: [rond] })).toEqual({ ok: false, issues: ['payload is niet serialiseerbaar/parseerbaar'] });
  });
});
