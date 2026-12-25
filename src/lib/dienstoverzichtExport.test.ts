import { describe, expect, it } from 'vitest';
import { dienstoverzichtCsv } from './dienstoverzichtExport';

describe('dienstoverzichtCsv', () => {
  it('zet de afwijkingen per dagtype leesbaar in de laatste kolom, leeg zonder afwijkingen', () => {
    const csv = dienstoverzichtCsv([
      { id: 'a', serviceNumber: 'EEK6', startTime: '06:30', endTime: '08:30', startTime2: '15:00', endTime2: '17:00', varianten: [{ dagtypes: ['23'], startTime: '06:30', endTime: '08:30', startTime2: '12:00', endTime2: '14:00' }] },
      { id: 'b', serviceNumber: '2101', startTime: '04:36', endTime: '07:52', loopnr: '4500' },
    ]);
    const regels = csv.split(/\r?\n/).filter(Boolean);
    expect(regels[0]).toContain('Afwijkingen per dagtype');
    expect(regels[1]).toContain('Woensdag schooldag: 06:30–08:30, 12:00–14:00');
    expect(regels[2]).toMatch(/2101.*4500/);
    expect(regels[2].endsWith(';') || regels[2].endsWith(',') || regels[2].endsWith('""')).toBe(true);
  });

  // Een leeg deel in het midden houdt zijn drie lege vakken, anders schuift alles erna op.
  it('houdt elk uur in zijn eigen kolom, welk deel of loopnummer er ook ontbreekt', () => {
    const dienst = { id: 'x', serviceNumber: '2101', startTime: '05:00', endTime: '09:00' };
    const regels = dienstoverzichtCsv([
      { ...dienst, loopnr: 'L1', startTime2: '10:00', endTime2: '12:00', loopnr2: 'L2', startTime3: '14:00', endTime3: '18:00', loopnr3: 'L3' },
      { ...dienst, startTime3: '14:00', endTime3: '18:00', loopnr3: 'L3' },
      { ...dienst, startTime2: '10:00', endTime2: '12:00' },
      { ...dienst, loopnr2: 'L2' },
      dienst,
    ]).split('\r\n').map((regel) => regel.split(','));
    const leeg = '""';
    expect(regels).toEqual([
      ['"Dienstnummer"', '"Start 1"', '"Eind 1"', '"Loop 1"', '"Start 2"', '"Eind 2"', '"Loop 2"', '"Start 3"', '"Eind 3"', '"Loop 3"', '"Afwijkingen per dagtype"'],
      ['"2101"', '"05:00"', '"09:00"', '"L1"', '"10:00"', '"12:00"', '"L2"', '"14:00"', '"18:00"', '"L3"', leeg],
      ['"2101"', '"05:00"', '"09:00"', leeg, leeg, leeg, leeg, '"14:00"', '"18:00"', '"L3"', leeg],
      ['"2101"', '"05:00"', '"09:00"', leeg, '"10:00"', '"12:00"', leeg, leeg, leeg, leeg, leeg],
      ['"2101"', '"05:00"', '"09:00"', leeg, leeg, leeg, '"L2"', leeg, leeg, leeg, leeg],
      ['"2101"', '"05:00"', '"09:00"', leeg, leeg, leeg, leeg, leeg, leeg, leeg, leeg],
    ]);
  });
});
