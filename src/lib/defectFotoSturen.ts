import { apiFetch, apiLijst, foutUitAntwoord } from './api';
import { leesAlsDataUrl } from './dataUrl';
import type { Defect } from './techniek';

/**
 * Een foto meesturen bij *Defect melden* (30-12). Ze gaat apart, na de melding,
 * en komt op een vaste plaats bij die melding: opnieuw sturen vervangt ze en
 * maakt nooit een tweede. Een eigen module, want src/lib/techniek.ts zit ook in
 * de tegel op het dashboard van de chauffeur.
 */

/** Zo lang mag een foto onderweg zijn. Daarna kan de melder opnieuw sturen, in
 *  plaats van te wachten op een verbinding die er niet meer is. */
export const FOTO_MAX_WACHT_MS = 60_000;

/** De eigen laatste meldingen voor het meldvenster. De server zegt er in een kop
 *  bij of hij foto's kan bewaren; zegt hij niets, dan is er geen fotoveld. */
export const laadMijnDefecten = async (): Promise<{ lijst: Defect[]; foto: boolean }> => {
  const { response, data } = await apiLijst<Defect[]>('/api/defecten?status=alles&mijn=1&limit=5');
  return { lijst: data, foto: response.headers.get('X-Defect-Foto') === '1' };
};

export const stuurDefectFoto = async (id: string, foto: { groot: Blob; klein: Blob }): Promise<void> => {
  const [groot, klein] = await Promise.all([foto.groot, foto.klein].map((b) => leesAlsDataUrl(b as File)));
  const stop = new AbortController();
  const klok = window.setTimeout(() => stop.abort(), FOTO_MAX_WACHT_MS);
  try {
    const antwoord = await apiFetch(`/api/defecten/${encodeURIComponent(id)}/foto`, { method: 'POST', body: JSON.stringify({ groot, klein }), signal: stop.signal });
    if (!antwoord.ok) throw await foutUitAntwoord(antwoord);
  } finally {
    window.clearTimeout(klok);
  }
};

/** Waarom ging de foto niet mee, in gewone woorden. Een weigering van de server
 *  zegt het zelf; zonder antwoord is het bijna altijd het bereik. */
export const redenFotoBleef = (err: unknown): string => {
  const { status, message } = (err ?? {}) as { status?: number; message?: string };
  if (status && status < 500 && message) return message;
  return status ? 'Er ging iets mis. Stuur ze over enkele ogenblikken opnieuw.' : 'Waarschijnlijk geen bereik. Stuur ze opnieuw zodra je weer net hebt.';
};

/** Kan dezelfde foto straks nog mee? Niet als de melding al behandeld (409) of
 *  weg (404) is, en niet als de server de foto zelf weigert (400, 413): dan komt
 *  er bij elke poging hetzelfde antwoord. */
export const fotoKanNogMee = (err: unknown): boolean => ![400, 404, 409, 413].includes((err as { status?: number } | null)?.status ?? 0);
