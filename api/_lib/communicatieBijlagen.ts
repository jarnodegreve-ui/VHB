/** Ruim onder de 5 MB die express.json aankan, na base64-opslag (+33 %). */
const MAX_PDF_BIJLAGE_BYTES = 4 * 1024 * 1024;

/** Body van een PDF-upload lezen en controleren (updates en omleidingen):
 *  slot binnen bereik, bestandsnaam op .pdf, base64 data-URL, niet leeg en
 *  niet te groot. Geeft de fout met status terug, of de buffer. */
const leesPdfUpload = (
  body: any,
  maxSlot: number,
): { fout: { status: number; error: string } } | { slot: number; filename: string; buffer: Buffer } => {
  const slot = Number(body?.slot);
  if (!Number.isInteger(slot) || slot < 1 || slot > maxSlot) {
    return { fout: { status: 400, error: maxSlot === 2 ? "Kies plaats 1 of 2." : `Kies een plaats van 1 tot ${maxSlot}.` } };
  }
  const filename = String(body?.filename || "").trim();
  if (!filename || !filename.toLowerCase().endsWith(".pdf")) {
    return { fout: { status: 400, error: "Geef een PDF-bestand met een .pdf extensie." } };
  }
  const base64Match = String(body?.dataUrl || "").match(/^data:application\/pdf;base64,(.+)$/);
  if (!base64Match) return { fout: { status: 400, error: "Bestand is geen geldige PDF (base64 data URL verwacht)." } };
  const buffer = Buffer.from(base64Match[1], "base64");
  if (buffer.length === 0) return { fout: { status: 400, error: "Bestand is leeg." } };
  if (buffer.length > MAX_PDF_BIJLAGE_BYTES) {
    return { fout: { status: 413, error: `Bestand is te groot (max ${Math.round(MAX_PDF_BIJLAGE_BYTES / (1024 * 1024))} MB).` } };
  }
  return { slot, filename, buffer };
};

// Strak formaat op een record-id dat rechtstreeks de storage-sleutel wordt:
// zonder deze check kon '../iets' naar een andere plek in de bucket schrijven.
const STORAGE_ID = /^[a-zA-Z0-9_-]+$/;

export { leesPdfUpload, STORAGE_ID };
