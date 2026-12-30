// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { schoneJpeg } from '../api/_lib/jpegSchoon';
import {
  ADOBE, EINDE, EXIF, HUFFMAN, JFIF, KLEURPROFIEL, OPMERKING, PHOTOSHOP, TABEL, TWEEDE_BEELD, XMP, beeld, jpeg, maat,
} from './apiIntegratie/proefJpeg';

/** De jpg van een foto bij een defect: nakijken op de inhoud en alles eruit wat niet het beeld is. */
const GEWOON = [TABEL, maat(1600, 1200), HUFFMAN, beeld(), EINDE];

describe('wat er uit een jpg gaat en wat blijft', () => {
  it('een foto zonder iets extra blijft byte voor byte gelijk', () => {
    const bron = jpeg(JFIF, ...GEWOON);
    expect(schoneJpeg(bron)).toEqual({ buffer: bron, breedte: 1600, hoogte: 1200 });
  });

  it.each([
    ['Exif, met plaats en toestel', EXIF], ['XMP, met de plaats', XMP], ['Photoshop', PHOTOSHOP], ['een opmerking', OPMERKING], ['de lijst van extra beelden', TWEEDE_BEELD],
  ])('%s gaat eruit, het beeld blijft', (_wat, blok) => {
    expect(schoneJpeg(jpeg(JFIF, blok, ...GEWOON))!.buffer).toEqual(jpeg(JFIF, ...GEWOON));
    // Ook tussen de tabellen en het beeld in.
    expect(schoneJpeg(jpeg(JFIF, TABEL, blok, maat(1600, 1200), HUFFMAN, blok, beeld(), blok, EINDE))!.buffer).toEqual(jpeg(JFIF, ...GEWOON));
  });

  it('JFIF, het kleurprofiel en het kleurblok van Adobe blijven', () => {
    const bron = jpeg(JFIF, KLEURPROFIEL, ADOBE, ...GEWOON);
    expect(schoneJpeg(bron)!.buffer).toEqual(bron);
  });

  it('het kleine voorbeeld in het JFIF-blok gaat eruit', () => {
    const kop = Buffer.concat([Buffer.from('JFIF\0', 'latin1'), Buffer.from([1, 1, 0, 0, 72, 0, 72, 2, 1]), Buffer.from('GEHEIM', 'latin1')]);
    const metVoorbeeld = Buffer.concat([Buffer.from([0xff, 0xe0, 0, kop.length + 2]), kop]);
    expect(schoneJpeg(jpeg(metVoorbeeld, ...GEWOON))!.buffer).toEqual(jpeg(JFIF, ...GEWOON));
  });

  it('alles na het einde van het beeld gaat weg: een tweede beeld of een filmpje', () => {
    const uit = schoneJpeg(Buffer.concat([jpeg(JFIF, ...GEWOON), jpeg(EXIF, ...GEWOON), Buffer.from('filmpje')]))!;
    expect(uit.buffer).toEqual(jpeg(JFIF, ...GEWOON));
  });

  it('een progressieve foto heeft meerdere stukken beeld: ze blijven allemaal, een blok ertussen niet', () => {
    const [een, twee] = [beeld(Buffer.from([1, 2, 3])), beeld(Buffer.from([4, 0xff, 0, 5]))];
    const uit = schoneJpeg(jpeg(TABEL, maat(300, 400, 0xc2), HUFFMAN, een, OPMERKING, HUFFMAN, twee, EINDE))!;
    expect(uit).toEqual({ buffer: jpeg(TABEL, maat(300, 400, 0xc2), HUFFMAN, een, HUFFMAN, twee, EINDE), breedte: 300, hoogte: 400 });
  });

  it('opvulling tussen de blokken mag', () => {
    expect(schoneJpeg(jpeg(Buffer.from([0xff, 0xff]), JFIF, ...GEWOON))!.buffer).toEqual(jpeg(JFIF, ...GEWOON));
  });
});

describe('wat geen jpg is', () => {
  const heel = jpeg(JFIF, ...GEWOON);
  it.each([
    ['niets', Buffer.alloc(0)],
    ['een png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])],
    ['een pagina met de kop van een jpg', Buffer.concat([Buffer.from([0xff, 0xd8]), Buffer.from('<html><script>alert(1)</script></html>')])],
    ['alleen kop en einde', jpeg(EINDE)],
    ['geen beeld', jpeg(JFIF, TABEL, maat(10, 10), HUFFMAN, EINDE)],
    ['beeld zonder afmetingen', jpeg(JFIF, TABEL, beeld(), EINDE)],
    ['afmeting nul', jpeg(TABEL, maat(0, 10), beeld(), EINDE)],
    ['twee keer afmetingen', jpeg(maat(10, 10), maat(20, 20), beeld(), EINDE)],
    ['een soort die geen browser toont', jpeg(maat(10, 10, 0xc3), beeld(), EINDE)],
    ['een blok dat langer is dan het bestand', jpeg(Buffer.from([0xff, 0xe1, 0xff, 0xff, 1, 2]))],
    ['een blok met lengte nul', jpeg(Buffer.from([0xff, 0xdb, 0, 0, 0, 0]))],
    ['een bestand dat halverwege stopt', heel.subarray(0, heel.length - 4)],
    ['alles behalve het einde', heel.subarray(0, heel.length - 2)],
  ])('%s: null', (_wat, bron) => { expect(schoneJpeg(bron)).toBeNull(); });

  it('elk afgekapt stuk van een goede foto is null, en geen enkel stuk laat de server vastlopen', () => {
    for (let n = 0; n < heel.length; n += 1) expect(schoneJpeg(heel.subarray(0, n)), `${n} bytes`).toBeNull();
  });
});
