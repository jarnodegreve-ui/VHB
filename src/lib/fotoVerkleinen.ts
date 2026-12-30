/**
 * Een gekozen foto verkleinen vóór ze vertrekt (30-12). De browser tekent ze
 * opnieuw op een canvas en schrijft een verse jpg: alles wat naast het beeld in
 * het bestand zat (plaats, toestel, tijdstip) gaat zo niet mee, en een staande
 * foto staat meteen recht. De server kijkt dat daarna nog eens na.
 *
 * Er is met opzet geen terugval op het originele bestand: lukt het tekenen niet
 * (een HEIC in Chrome, een bestand dat geen beeld is), dan gaat de melding
 * zonder foto.
 */
export const FOTO_ZIJDE = 1600;
export const FOTO_ZIJDE_KLEIN = 320;
const KWALITEIT = 0.8;
const KWALITEIT_KLEIN = 0.7;

export type VerkleindeFoto = { groot: Blob; klein: Blob };

const teken = async (beeld: HTMLImageElement, zijde: number, kwaliteit: number): Promise<Blob> => {
  const schaal = Math.min(1, zijde / Math.max(beeld.naturalWidth, beeld.naturalHeight));
  const doek = document.createElement('canvas');
  doek.width = Math.max(1, Math.round(beeld.naturalWidth * schaal));
  doek.height = Math.max(1, Math.round(beeld.naturalHeight * schaal));
  const pen = doek.getContext('2d');
  if (!pen) throw new Error('Geen tekenvlak.');
  pen.imageSmoothingQuality = 'high';
  pen.drawImage(beeld, 0, 0, doek.width, doek.height);
  const blob = await new Promise<Blob | null>((klaar) => doek.toBlob(klaar, 'image/jpeg', kwaliteit));
  // Safari houdt het geheugen van een canvas vast tot het leeg is.
  doek.width = doek.height = 0;
  if (!blob || blob.type !== 'image/jpeg') throw new Error('Geen jpg.');
  return blob;
};

export async function verkleinFoto(bestand: File): Promise<VerkleindeFoto> {
  const adres = URL.createObjectURL(bestand);
  try {
    const beeld = new Image();
    beeld.src = adres;
    await beeld.decode();
    return { groot: await teken(beeld, FOTO_ZIJDE, KWALITEIT), klein: await teken(beeld, FOTO_ZIJDE_KLEIN, KWALITEIT_KLEIN) };
  } finally {
    URL.revokeObjectURL(adres);
  }
}
