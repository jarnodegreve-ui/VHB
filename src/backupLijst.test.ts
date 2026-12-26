// @vitest-environment node
/**
 * Elke tabel krijgt een keuze: bewaard, of bewust niet met de reden erbij.
 * De tabellen komen uit de migraties en uit de vastgelegde stand van productie,
 * niet uit een tweede lijst met de hand. Wie een tabel toevoegt en hier niets
 * kiest, ziet deze proef falen in de PR (en in dbtests/backup.test.ts nog eens,
 * tegen de echte database).
 */
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { BACKUP_TABELLEN, INSTELLINGEN, naslagDelen } from '../api/_lib/cron/backupLijst';

const lees = (pad: string) => readFileSync(pad, 'utf8');

/** De tabellen die overblijven als alle migraties in volgorde gedraaid zijn. */
const uitMigraties = (): string[] => {
  const { volgorde } = JSON.parse(lees('supabase/volgorde.json')) as { volgorde: string[] };
  const tabellen = new Set<string>();
  for (const bestand of volgorde) {
    const sql = lees(bestand).replace(/--[^\n]*/g, '').replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of sql.matchAll(/\b(create|drop)\s+table\s+(?:if\s+(?:not\s+)?exists\s+)?(?:public\.)?"?([a-z_0-9]+)"?/gi)) {
      if (m[1].toLowerCase() === 'create') tabellen.add(m[2].toLowerCase());
      else tabellen.delete(m[2].toLowerCase());
    }
  }
  return [...tabellen];
};
const uitProductie = (): string[] =>
  (JSON.parse(lees('supabase/beleid-snapshot.json')) as { tabellen: Array<{ tabel: string }> }).tabellen.map((t) => t.tabel);

describe('de lijst van de back-up', () => {
  it('leest echt tabellen uit de migraties en uit de stand van productie', () => {
    expect(uitMigraties().length).toBeGreaterThanOrEqual(48);
    expect(uitProductie().length).toBeGreaterThanOrEqual(48);
  });

  it('heeft voor elke tabel een keuze, en noemt geen tabel die niet bestaat', () => {
    const echt = [...new Set([...uitMigraties(), ...uitProductie()])].sort();
    expect(Object.keys(BACKUP_TABELLEN).sort()).toEqual(echt);
  });

  it('zegt bij wat bewust niet meegaat waarom', () => {
    for (const [tabel, keuze] of Object.entries(BACKUP_TABELLEN)) {
      if ('niet' in keuze) expect(keuze.niet.length, tabel).toBeGreaterThan(10);
    }
  });

  it('sorteert elk nieuw deel op zijn sleutel', () => {
    expect(naslagDelen().length).toBeGreaterThanOrEqual(20);
    for (const { tabel, sorteer } of naslagDelen()) expect(sorteer.length, tabel).toBeGreaterThan(0);
  });

  it('leest wat het snelst groeit het laatst, zodat de rest er al in staat als de tijd op is', () => {
    expect(naslagDelen().slice(-3).map((d) => d.tabel)).toEqual(['ocpi_dagpieken', 'service_segments', 'ocpi_sessions']);
  });
});

describe('de instellingen in de back-up', () => {
  // Elke sleutel waarmee de server een instelling bewaart. Een nieuwe instelling
  // vraagt dus ook hier een keuze, anders ontbreekt ze stil in het bestand.
  const bewaardeSleutels = (): string[] => {
    const bestanden = ['api', 'shared'].flatMap((map) => (readdirSync(map, { recursive: true }) as string[]).filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts')).map((f) => join(map, f)));
    const bron = bestanden.map(lees).join('\n');
    const namen = new Set([...bron.matchAll(/\bsetAppSetting\(\s*([A-Z][A-Z_]+)\b/g)].map((m) => m[1]));
    return [...namen].map((naam) => {
      const waarde = bron.match(new RegExp(`const ${naam}\\s*=\\s*["']([^"']+)["']`));
      if (!waarde) throw new Error(`Waarde van ${naam} niet gevonden.`);
      return waarde[1];
    });
  };

  it('kent elke instelling die de server onder een vaste naam bewaart', () => {
    const sleutels = bewaardeSleutels();
    expect(sleutels.length).toBeGreaterThanOrEqual(10);
    expect(Object.keys(INSTELLINGEN).sort()).toEqual(sleutels.sort());
  });
});
