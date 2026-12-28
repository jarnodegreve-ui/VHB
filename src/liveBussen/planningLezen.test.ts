// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { matrixDagZonderNamen } from '../../api/_lib/helpers/planningsmatrix';

// De echte leesfunctie, met een nagemaakte database eronder: uit de bezetting
// van een dag komen alleen dienstnummers, nooit een naam. Alle namen, codes en
// nummers hier zijn verzonnen.
const { gevraagd, antwoord } = vi.hoisted(() => ({ gevraagd: [] as string[], antwoord: vi.fn() }));
vi.mock('../../api/_lib/db.js', () => ({
  db: { from: (tabel: string) => ({ select: (kolommen: string) => ({ in: (kolom: string, dagen: string[]) => { gevraagd.push(`${tabel} ${kolommen} ${kolom} ${dagen.join()}`); return antwoord(); } }) }) },
}));

const NAMEN = { 'Chauffeur Zilver': '901', 'Goud Chauffeur': ' 902 ', 'Chauffeur Brons': 'ziek', 'Chauffeur Koper': 'vervangt Chauffeur Tin', 'Chauffeur Tin': '901', 'Chauffeur Lood': '901 Chauffeur Zilver', 'Chauffeur Zink': '0470123456', 'Chauffeur Nikkel': 'EEK1' };
beforeEach(() => { gevraagd.length = 0; antwoord.mockReset(); });

describe('wat er uit een rij van de planning komt', () => {
  it('alleen de datum, het dagtype en de dienstnummers, elk nummer één keer', () => {
    expect(matrixDagZonderNamen({ source_date: '2026-06-16T00:00:00', day_type: ' 22 ', assignments: NAMEN })).toEqual({ datum: '2026-06-16', dagtype: '22', diensten: ['901', '902'] });
  });
  it.each([[null], [undefined], ['901'], [['901']], [{}], [{ x: null, y: 901, z: { a: '902' } }]])('een vreemde bezetting (%j) geeft hoogstens nummers', (assignments) => {
    const { diensten } = matrixDagZonderNamen({ source_date: '2026-06-16', day_type: '22', assignments });
    for (const nummer of diensten) expect(nummer).toMatch(/^\d{3,4}$/);
  });
});

describe('getMatrixDagen', () => {
  it('vraagt alleen de gevraagde dagen, en geeft geen naam terug', async () => {
    const { getMatrixDagen } = await import('../../api/_lib/storage');
    antwoord.mockResolvedValue({ data: [{ source_date: '2026-06-16', day_type: '22', assignments: NAMEN }], error: null });
    const uit = await getMatrixDagen(['2026-06-16', 'gisteren']);
    expect(gevraagd).toEqual(['planning_matrix_rows source_date,day_type,assignments source_date 2026-06-16']);
    expect(uit).toEqual([{ datum: '2026-06-16', dagtype: '22', diensten: ['901', '902'] }]);
    expect(JSON.stringify(uit)).not.toMatch(/Chauffeur|ziek|0470/);
  });
  it('een leesfout komt door als fout, nooit als een lege dag', async () => {
    const { getMatrixDagen } = await import('../../api/_lib/storage');
    const fout = { message: 'connection failure' };
    antwoord.mockResolvedValue({ data: null, error: fout });
    await expect(getMatrixDagen(['2026-06-16'])).rejects.toBe(fout);
  });
});
