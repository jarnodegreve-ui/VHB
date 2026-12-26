import { apiFetch } from '../../lib/api';
import { matrixVerzoek, teGrootFout, type IngepaktBestand } from '../../lib/bestandInpakken';

// Eén weg naar voorbeeld en import: dezelfde ingepakte body, eerst langs de
// controle op de platformgrens (matrixVerzoek). Een 413 zonder JSON komt
// van het platform zelf en krijgt dezelfde uitleg met de grens, niet alleen
// "Maak het bestand kleiner".
export const verstuurMatrix = async (pad: string, bestand: IngepaktBestand, extra?: Record<string, unknown>) => {
  const response = await apiFetch(pad, { method: 'POST', body: matrixVerzoek(bestand, extra) });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) {
    if (response.status === 413 && !data.error) throw teGrootFout(bestand);
    throw Object.assign(new Error(data.details || data.error || ''), {
      status: response.status, dienstConflicten: data.blocked ? data.dienstConflicten : undefined,
      gedeeldeCodediensten: data.gedeeldeCodediensten,
    });
  }
  return data;
};

export const fetchMatrixPreview = (bestand: IngepaktBestand, periode?: { van: string; tot: string }) =>
  verstuurMatrix('/api/planning-matrix/preview', bestand, periode ? { periode } : undefined);
