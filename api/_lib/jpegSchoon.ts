/**
 * Een jpg nakijken op haar inhoud en alles eruit halen wat niet het beeld is.
 *
 * Voor de foto's bij een defect. De telefoon tekent een foto al opnieuw voor ze
 * vertrekt, maar de server mag daar niet op rekenen: een oude app of een eigen
 * script kan het originele bestand sturen, met de plaats en het toestel erin.
 *
 * Een jpg is een rij blokken (FF, soort, lengte, inhoud) met daartussen de
 * beeldpunten zelf. We lopen die rij af en schrijven alleen over wat een browser
 * nodig heeft om het beeld te tonen:
 *  - tabellen, afmetingen en beeldpunten: altijd;
 *  - APP0 "JFIF": ja, zonder het kleine voorbeeld dat erin kan zitten;
 *  - APP2 "ICC_PROFILE" (het kleurprofiel): ja;
 *  - APP14 "Adobe": ja, het zegt hoe de kleuren bewaard zijn. Zonder dat blok
 *    toont een browser sommige foto's in verkeerde kleuren;
 *  - al de rest weg: Exif en XMP (APP1), Photoshop (APP13), opmerkingen (COM),
 *    andere APP-blokken, en alles wat na het einde van het beeld komt (een
 *    telefoon hangt daar soms een tweede beeld of een filmpje aan).
 *
 * Zonder bibliotheek: een beeldpakket zou elke koude start van de functie
 * zwaarder maken. Klopt er iets niet in de rij, dan is het antwoord null.
 */
export type SchoneJpeg = { buffer: Buffer; breedte: number; hoogte: number };

const SOI = 0xd8;
const EOI = 0xd9;
const SOS = 0xda;
const APP0 = 0xe0;
const APP2 = 0xe2;
const APP14 = 0xee;
const COM = 0xfe;
/** Gewoon, uitgebreid en progressief: de drie soorten die elke browser toont. */
const BEELDSOORTEN = new Set([0xc0, 0xc1, 0xc2]);
/** Huffmantabellen, kwantisatietabellen en de herstartafstand. */
const TABELLEN = new Set([0xc4, 0xdb, 0xdd]);

const begintMet = (inhoud: Buffer, naam: string) => inhoud.subarray(0, naam.length).toString("latin1") === naam;

const blok = (soort: number, inhoud: Buffer): Buffer => {
  const kop = Buffer.from([0xff, soort, 0, 0]);
  kop.writeUInt16BE(inhoud.length + 2, 2);
  return Buffer.concat([kop, inhoud]);
};

/** Wat er van een APP-blok overblijft; null = het gaat weg. */
const appBlok = (soort: number, inhoud: Buffer): Buffer | null => {
  if (soort === APP0 && begintMet(inhoud, "JFIF\0") && inhoud.length >= 14) {
    const kop = Buffer.from(inhoud.subarray(0, 14));
    kop[12] = 0;
    kop[13] = 0;
    return blok(soort, kop);
  }
  if (soort === APP2 && begintMet(inhoud, "ICC_PROFILE\0")) return blok(soort, inhoud);
  if (soort === APP14 && begintMet(inhoud, "Adobe") && inhoud.length >= 12) return blok(soort, inhoud.subarray(0, 12));
  return null;
};

/** Het einde van de beeldpunten die op `van` beginnen: de plaats van het
 *  volgende blok. FF 00 en de herstarttekens horen bij het beeld. */
const eindeBeeldpunten = (bron: Buffer, van: number): number => {
  let i = van;
  for (;;) {
    i = bron.indexOf(0xff, i);
    if (i < 0 || i + 1 >= bron.length) return -1;
    const soort = bron[i + 1];
    if (soort === 0x00 || (soort >= 0xd0 && soort <= 0xd7)) i += 2;
    else if (soort === 0xff) i += 1;
    else return i;
  }
};

export const schoneJpeg = (bron: Buffer): SchoneJpeg | null => {
  if (bron.length < 4 || bron[0] !== 0xff || bron[1] !== SOI) return null;
  const delen: Buffer[] = [bron.subarray(0, 2)];
  let maat: { breedte: number; hoogte: number } | null = null;
  let beeldGezien = false;
  let i = 2;
  while (i + 1 < bron.length) {
    if (bron[i] !== 0xff) return null;
    const soort = bron[i + 1];
    if (soort === 0xff) { i += 1; continue; } // opvulling
    if (soort === EOI) {
      if (!maat || !beeldGezien) return null;
      delen.push(Buffer.from([0xff, EOI]));
      return { buffer: Buffer.concat(delen), ...maat };
    }
    if (i + 4 > bron.length) return null;
    const einde = i + 2 + bron.readUInt16BE(i + 2);
    if (einde < i + 4 || einde > bron.length) return null;
    const inhoud = bron.subarray(i + 4, einde);

    if (BEELDSOORTEN.has(soort)) {
      if (maat || inhoud.length < 6) return null;
      maat = { hoogte: inhoud.readUInt16BE(1), breedte: inhoud.readUInt16BE(3) };
      if (maat.hoogte === 0 || maat.breedte === 0) return null;
      delen.push(blok(soort, inhoud));
    } else if (TABELLEN.has(soort)) {
      delen.push(blok(soort, inhoud));
    } else if (soort === SOS) {
      if (!maat) return null;
      const na = eindeBeeldpunten(bron, einde);
      if (na < 0) return null;
      delen.push(bron.subarray(i, na));
      beeldGezien = true;
      i = na;
      continue;
    } else if (soort >= APP0 && soort <= 0xef) {
      const over = appBlok(soort, inhoud);
      if (over) delen.push(over);
    } else if (soort !== COM) {
      return null;
    }
    i = einde;
  }
  return null;
};
