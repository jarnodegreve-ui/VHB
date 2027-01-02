// @vitest-environment node
/** De kop over wat er in de gedownloade back-up ontbreekt: wat de server erin
 *  zet, leest het scherm er ook weer uit, en twijfel is nooit "volledig". */
import { describe, expect, it } from 'vitest';
import { ontbrekendeDelen } from '../api/_lib/cron/backupLijst';
import { leesOntbreekt, schrijfOntbreekt } from '../shared/backupOntbreekt';

describe('de kop', () => {
  it.each([[[]], [['defecten']], [['één, twee', 'het "derde" deel', '100 %', '€ 😀']]])('komt terug zoals hij vertrok: %j', (namen) => {
    const kop = schrijfOntbreekt(namen);
    expect(kop).toMatch(/^[\x21-\x7e]+$/);
    expect(leesOntbreekt(kop)).toEqual(namen);
  });

  it.each([null, '', '%', 'onzin', 'null', '{}', '""', '[1]', '[""]', '["defecten",null]'])('zegt bij %j dat we het niet weten', (kop) => {
    expect(leesOntbreekt(kop)).toBeNull();
  });
});

describe('welke delen ontbreken', () => {
  it('elke reden telt, ook een deel dat niet op tijd gelezen was', () => {
    expect(ontbrekendeDelen({
      users: { rijen: 3 },
      vehicle_work: { ontbreekt: 'kon niet gelezen worden' },
      ocpi_sessions: { ontbreekt: 'niet op tijd gelezen' },
      vehicles: { rijen: 0 },
    })).toEqual(['werkprestaties', 'laadsessies']);
  });

  it('wat bewust wegblijft is geen gat', () => {
    expect(ontbrekendeDelen({ app_settings: { rijen: 8, weggelaten: 2 }, ocpiRegistration: { rijen: 0, weggelaten: 1 } })).toEqual([]);
  });

  it('noemt nooit de naam van een tabel, ook niet van een deel dat hier nog geen naam heeft', () => {
    const weg = { ontbreekt: 'kon niet gelezen worden' };
    expect(ontbrekendeDelen({ nieuwe_tabel: weg, ocpiRegistration: weg, vehicle_defects: weg })).toEqual(['een ander deel', 'defecten']);
  });

  it('noemt een naam die twee keer voorkomt één keer', () => {
    const weg = { ontbreekt: 'kon niet gelezen worden' };
    expect(ontbrekendeDelen({ ritblaadje: weg, ritbladen: weg })).toEqual(['lijst van de ritbladen']);
  });
});
