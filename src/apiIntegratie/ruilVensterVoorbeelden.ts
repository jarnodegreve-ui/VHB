import { mem } from './harnas';

/** Een afgehandelde ruil van januari: archief. */
const OUD = { id: 's-oud', shiftId: 'sh-o', requesterId: '3', targetDriverId: '4', status: 'rejected', reason: '', createdAt: '2026-01-10T08:00:00Z', decidedAt: '2026-01-11T08:00:00Z', shiftDate: '2026-01-20', shiftLine: '12' };
/** Nog ouder en van een ander koppel (4 → 2). */
const OUDER = { id: 's-ouder', shiftId: 'sh-p', requesterId: '4', targetDriverId: '2', status: 'cancelled', reason: '', createdAt: '2025-12-01T08:00:00Z', decidedAt: '2025-12-02T08:00:00Z', shiftDate: '2025-12-10', shiftLine: '14' };
/** Oud aangemaakt, maar de dienst moet nog komen: venster (het bord heeft hem nodig). */
const OUD_MAAR_KOMEND = { id: 's-komend', shiftId: 'sh-k', requesterId: '3', targetDriverId: '4', status: 'completed', reason: '', createdAt: '2026-01-05T08:00:00Z', decidedAt: '2026-01-06T08:00:00Z', shiftDate: '2026-07-05', shiftLine: '12' };
/** Oud maar nog goedgekeurd en niet afgehandeld: open, dus venster. */
const OUD_OPEN = { id: 's-open', shiftId: 'sh-q', requesterId: '4', targetDriverId: '3', status: 'approved', reason: '', createdAt: '2026-01-02T08:00:00Z', decidedAt: '2026-01-03T08:00:00Z', shiftDate: '2026-01-15', shiftLine: '14' };

export function voegVensterRuilenToe() {
  mem.swaps = [...mem.swaps, OUD, OUDER, OUD_MAAR_KOMEND, OUD_OPEN];
}
