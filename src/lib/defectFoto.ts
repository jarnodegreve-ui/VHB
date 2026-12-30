import { apiFetch, foutUitAntwoord } from './api';

/**
 * De foto bij een defect tonen en verwijderen (30-12): het *Gele boek* en de
 * fiche van de bus. Meesturen bij het melden staat apart, in
 * defectFotoSturen.ts: samen in één module zou de bouw er een extra bestand van
 * maken, en elk extra bestand weegt mee in de startbundel van iedereen.
 */
const adres = (id: string) => `/api/defecten/${encodeURIComponent(id)}/foto`;

export const laadDefectFoto = async (id: string, maat: 'klein' | 'groot'): Promise<Blob> => {
  const antwoord = await apiFetch(`${adres(id)}?maat=${maat}`);
  if (!antwoord.ok) throw await foutUitAntwoord(antwoord);
  return antwoord.blob();
};

/** Is ze intussen al weg (404), dan is dat wat de vrager wilde. */
export const wisDefectFoto = async (id: string): Promise<void> => {
  const antwoord = await apiFetch(adres(id), { method: 'DELETE' });
  if (!antwoord.ok && antwoord.status !== 404) throw await foutUitAntwoord(antwoord);
};
