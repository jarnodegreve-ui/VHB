/**
 * Een jpg uit losse blokken, alleen voor de tests. Geen echt beeld: genoeg om na
 * te gaan welke blokken de server laat staan en welke hij weghaalt.
 */
const blok = (soort: number, inhoud: Buffer | string): Buffer => {
  const b = Buffer.isBuffer(inhoud) ? inhoud : Buffer.from(inhoud, 'latin1');
  return Buffer.concat([Buffer.from([0xff, soort, (b.length + 2) >> 8, (b.length + 2) & 0xff]), b]);
};

export const JFIF = blok(0xe0, Buffer.concat([Buffer.from('JFIF\0', 'latin1'), Buffer.from([1, 1, 0, 0, 72, 0, 72, 0, 0])]));
export const EXIF = blok(0xe1, 'Exif\0\0GPS 51.0000 N, 3.0000 E, toestel Proeftelefoon');
export const XMP = blok(0xe1, 'http://ns.adobe.com/xap/1.0/\0<x:xmpmeta>GPS plaats</x:xmpmeta>');
export const KLEURPROFIEL = blok(0xe2, 'ICC_PROFILE\0\x01\x01profiel');
export const TWEEDE_BEELD = blok(0xe2, 'MPF\0meer beelden');
export const PHOTOSHOP = blok(0xed, 'Photoshop 3.0\0maker en plaats');
export const ADOBE = blok(0xee, Buffer.concat([Buffer.from('Adobe', 'latin1'), Buffer.from([0, 100, 0, 0, 0, 0, 1])]));
export const OPMERKING = blok(0xfe, 'gemaakt door iemand');
export const TABEL = blok(0xdb, Buffer.alloc(65, 1));
export const HUFFMAN = blok(0xc4, Buffer.alloc(20, 2));
export const EINDE = Buffer.from([0xff, 0xd9]);

export const maat = (breedte: number, hoogte: number, soort = 0xc0) =>
  blok(soort, Buffer.from([8, hoogte >> 8, hoogte & 0xff, breedte >> 8, breedte & 0xff, 1, 1, 0x11, 0]));
/** Beeldpunten, met een FF 00 en een herstartteken erin: die horen bij het beeld. */
export const beeld = (vulling = Buffer.from([0x12, 0xff, 0x00, 0x34, 0xff, 0xd0, 0x56])) =>
  Buffer.concat([blok(0xda, Buffer.from([1, 1, 0, 0, 63, 0])), vulling]);

export const jpeg = (...blokken: Buffer[]) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...blokken]);

/** Een gewone foto van de telefoon, met het merk erin zodat een test ze herkent. */
export const foto = (merk: string, { breedte = 1600, hoogte = 1200, extra = [] as Buffer[], bytes = 0 } = {}) =>
  jpeg(JFIF, ...extra, TABEL, maat(breedte, hoogte), HUFFMAN, beeld(Buffer.concat([Buffer.from(merk, 'latin1'), Buffer.alloc(bytes, 0x11)])), EINDE);

export const alsTekst = (b: Buffer, soort = 'image/jpeg') => `data:${soort};base64,${b.toString('base64')}`;
