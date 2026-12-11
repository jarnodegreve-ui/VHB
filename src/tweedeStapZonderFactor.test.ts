// @vitest-environment node
/**
 * De pure delen van de melding bij een sessie op aal2 van een account zonder
 * bevestigde factor (api/_lib/tweedeStapZonderFactor.ts, controle-ronde
 * 09-12, nr. 2): de sleutel van een aanmelding, de bewaarde regel per account,
 * de regels "hoogstens één mail per aanmelding per dag" en "hoogstens vijf per
 * account", en de mailtekst. Het verzoek zelf, de lezing en de verzending
 * staan in src/apiIntegratie/tweedeStap.test.ts.
 */
import { describe, expect, it } from 'vitest';
import {
  CLAIM_MS,
  MELD_VENSTER_MS,
  MELDINGEN_PER_ACCOUNT,
  ZONDER_SESSIE,
  leesZonderFactorRegel,
  magMelden,
  metSessie,
  plafondBereikt,
  sessieAlGemeld,
  sessieSleutel,
  snoei,
  zonderFactorSleutel,
  type SessieMelding,
  type ZonderFactorRegel,
} from '../api/_lib/tweedeStapZonderFactor';
import { bouwTweedeStapZonderFactorMail } from '../api/_lib/mailTeksten';
import { voorbeeldMail } from '../api/_lib/mailVoorbeelden';
import { portalUrl } from '../api/_lib/email';

const NU = Date.parse('2026-12-09T08:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();
const melding = (o: Partial<SessieMelding> = {}): SessieMelding => ({ gemeldOp: null, bezigSinds: null, ...o });
const regel = (sessies: Record<string, SessieMelding> = {}): ZonderFactorRegel => ({ versie: 1, sessies });
const allemaal = (sessies: string[], m: SessieMelding) => Object.fromEntries(sessies.map((s) => [s, m]));
// Zo ziet de claim `session_id` van Supabase eruit.
const SESSIE = '5b0c6a3e-2f1d-4c8e-9a7b-1d2e3f4a5b6c';

describe('zonderFactorSleutel', () => {
  it('één sleutel per portaalaccount, los van de stand van de bewaking', () => {
    expect(zonderFactorSleutel('2')).toBe('tweede_stap_zonder_factor:2');
    expect(zonderFactorSleutel('2')).not.toBe(zonderFactorSleutel('20'));
  });
});

describe('sessieSleutel', () => {
  it('een sessie zoals Supabase ze uitgeeft, is haar eigen sleutel', () => {
    expect(sessieSleutel(SESSIE)).toBe(SESSIE);
    expect(sessieSleutel('s-1')).toBe('s-1');
  });

  it('al de rest wordt één vaste sleutel', () => {
    for (const ruw of [null, undefined, '', 42, {}, '__proto__', 'a_b', 'a.b', 'a b', 'x'.repeat(101)]) {
      expect(sessieSleutel(ruw)).toBe(ZONDER_SESSIE);
    }
  });
});

describe('leesZonderFactorRegel', () => {
  it('geeft null voor niets, een andere versie of geen object', () => {
    expect(leesZonderFactorRegel(null)).toBeNull();
    expect(leesZonderFactorRegel(undefined)).toBeNull();
    expect(leesZonderFactorRegel('tekst')).toBeNull();
    expect(leesZonderFactorRegel({ versie: 2, sessies: {} })).toBeNull();
    expect(leesZonderFactorRegel({ sessies: {} })).toBeNull();
  });

  it('leest de aanmeldingen terug en laat een onleesbaar moment weg', () => {
    expect(leesZonderFactorRegel({ versie: 1, sessies: { 's-1': { gemeldOp: iso(NU), bezigSinds: null } } }))
      .toEqual(regel({ 's-1': melding({ gemeldOp: iso(NU) }) }));
    expect(leesZonderFactorRegel({ versie: 1, sessies: { 's-1': { gemeldOp: 'gisteren', bezigSinds: 42 } } }))
      .toEqual(regel({ 's-1': melding() }));
    expect(leesZonderFactorRegel({ versie: 1, sessies: { 's-1': null, 's-2': { bezigSinds: iso(NU) } } }))
      .toEqual(regel({ 's-1': melding(), 's-2': melding({ bezigSinds: iso(NU) }) }));
  });

  it('laat een aanmelding met een onbruikbare sleutel vallen', () => {
    // JSON.parse maakt van "__proto__" een gewone eigen sleutel, zoals een
    // jsonb-kolom die teruggeeft.
    const ruw = JSON.parse(`{"versie":1,"sessies":{"__proto__":{"gemeldOp":"${iso(NU)}"},"a_b":{"gemeldOp":"${iso(NU)}"},"s-1":{"gemeldOp":"${iso(NU)}"}}}`);
    expect(leesZonderFactorRegel(ruw)).toEqual(regel({ 's-1': melding({ gemeldOp: iso(NU) }) }));
  });

  it('sessies die geen object zijn, of een lijst, geven een lege regel', () => {
    expect(leesZonderFactorRegel({ versie: 1 })).toEqual(regel());
    expect(leesZonderFactorRegel({ versie: 1, sessies: 'tekst' })).toEqual(regel());
    expect(leesZonderFactorRegel({ versie: 1, sessies: [{ gemeldOp: iso(NU) }] })).toEqual(regel());
  });
});

describe('sessieAlGemeld en magMelden', () => {
  it('zonder melding voor deze aanmelding mag de mail uit', () => {
    expect(magMelden(null, 's-1', NU)).toBe(true);
    expect(magMelden(regel(), 's-1', NU)).toBe(true);
    // Een melding voor een andere aanmelding houdt deze niet tegen.
    expect(magMelden(regel({ 's-2': melding({ gemeldOp: iso(NU) }) }), 's-1', NU)).toBe(true);
    // Een sleutel die elk object van huis uit kent, is geen melding.
    expect(sessieAlGemeld(regel(), 'constructor', NU)).toBe(false);
    expect(magMelden(regel(), 'constructor', NU)).toBe(true);
  });

  it('hoogstens één mail per aanmelding per 24 uur', () => {
    const gemeld = (ms: number) => regel({ 's-1': melding({ gemeldOp: iso(ms) }) });
    expect(sessieAlGemeld(gemeld(NU - 60 * 60 * 1000), 's-1', NU)).toBe(true);
    expect(magMelden(gemeld(NU - 60 * 60 * 1000), 's-1', NU)).toBe(false);
    expect(magMelden(gemeld(NU - MELD_VENSTER_MS + 1), 's-1', NU)).toBe(false);
    expect(magMelden(gemeld(NU - MELD_VENSTER_MS), 's-1', NU)).toBe(true);
  });

  it('een claim van een andere verzending houdt de mail 5 minuten tegen', () => {
    const bezig = (ms: number) => regel({ 's-1': melding({ bezigSinds: iso(ms) }) });
    expect(magMelden(bezig(NU - 60 * 1000), 's-1', NU)).toBe(false);
    expect(magMelden(bezig(NU - CLAIM_MS + 1), 's-1', NU)).toBe(false);
    // Daarna mag een volgende poging, ook als de vorige nooit afrondde.
    expect(magMelden(bezig(NU - CLAIM_MS), 's-1', NU)).toBe(true);
    // Een oude mail en een verlopen claim houden niets tegen.
    expect(magMelden(regel({ 's-1': melding({ gemeldOp: iso(NU - 2 * MELD_VENSTER_MS), bezigSinds: iso(NU - 2 * CLAIM_MS) }) }), 's-1', NU)).toBe(true);
  });

  it('een paar seconden klokverschil telt, een moment ver in de toekomst niet', () => {
    expect(magMelden(regel({ 's-1': melding({ gemeldOp: iso(NU + 5000) }) }), 's-1', NU)).toBe(false);
    expect(magMelden(regel({ 's-1': melding({ bezigSinds: iso(NU + 5000) }) }), 's-1', NU)).toBe(false);
    expect(magMelden(regel({ 's-1': melding({ gemeldOp: iso(NU + 2 * MELD_VENSTER_MS) }) }), 's-1', NU)).toBe(true);
  });
});

describe('plafondBereikt', () => {
  const vijf = ['s-1', 's-2', 's-3', 's-4', 's-5'];

  it('na vijf meldingen binnen 24 uur krijgt een volgende aanmelding geen mail', () => {
    expect(MELDINGEN_PER_ACCOUNT).toBe(5);
    const vol = regel(allemaal(vijf, melding({ gemeldOp: iso(NU - 1000) })));
    expect(plafondBereikt(vol, NU)).toBe(true);
    expect(magMelden(vol, 's-6', NU)).toBe(false);
    const vier = regel(allemaal(vijf.slice(0, 4), melding({ gemeldOp: iso(NU - 1000) })));
    expect(plafondBereikt(vier, NU)).toBe(false);
    expect(magMelden(vier, 's-5', NU)).toBe(true);
  });

  it('een lopende claim telt mee, een mail van meer dan 24 uur geleden niet', () => {
    const vierEnClaim = regel({ ...allemaal(vijf.slice(0, 4), melding({ gemeldOp: iso(NU) })), 's-5': melding({ bezigSinds: iso(NU - 1000) }) });
    expect(plafondBereikt(vierEnClaim, NU)).toBe(true);
    expect(plafondBereikt(regel(allemaal(vijf, melding({ gemeldOp: iso(NU - MELD_VENSTER_MS) }))), NU)).toBe(false);
    expect(plafondBereikt(null, NU)).toBe(false);
  });
});

describe('snoei en metSessie', () => {
  const oud = melding({ gemeldOp: iso(NU - MELD_VENSTER_MS) });
  const vers = melding({ gemeldOp: iso(NU - 1000) });
  const verlopenClaim = melding({ bezigSinds: iso(NU - CLAIM_MS) });

  it('snoei houdt alleen de aanmeldingen die nog tellen', () => {
    expect(snoei(regel({ 's-1': oud, 's-2': vers, 's-3': verlopenClaim }), NU)).toEqual({ 's-2': vers });
    expect(snoei(null, NU)).toEqual({});
  });

  it('metSessie zet de melding van deze aanmelding en laat weg wat niet meer telt', () => {
    const claim = melding({ bezigSinds: iso(NU) });
    expect(metSessie(regel({ 's-2': vers, 's-3': oud }), 's-1', claim, NU)).toEqual(regel({ 's-2': vers, 's-1': claim }));
    // Een melding van dezelfde aanmelding wordt vervangen.
    const verstuurd = melding({ gemeldOp: iso(NU) });
    expect(metSessie(regel({ 's-1': claim }), 's-1', verstuurd, NU)).toEqual(regel({ 's-1': verstuurd }));
    expect(metSessie(null, 's-1', claim, NU)).toEqual(regel({ 's-1': claim }));
  });
});

describe('bouwTweedeStapZonderFactorMail', () => {
  const mail = bouwTweedeStapZonderFactorMail({ naam: 'Pieter Planner', rol: 'planner', moment: '2026-12-09T08:14:00.000Z' });

  it('noemt account, rol en moment in Belgische tijd', () => {
    expect(mail.onderwerp).toBe('Twee-stapsverificatie ontbreekt, Pieter Planner');
    expect(mail.text).toContain('Pieter Planner (planner)');
    expect(mail.text).toContain('09/12/2026 om 09:14');
  });

  it('zegt dat het ook vlak na een reset door een admin gebeurt', () => {
    expect(mail.text).toContain('Dit gebeurt ook vlak nadat een admin de twee-stapsverificatie van dit account resette');
  });

  it('zegt wat de admin anders doet, met de knoppen van het portaal', () => {
    // Uitloggen op de toestellen en het wachtwoord laten wijzigen.
    expect(mail.text).toContain('log het account dan uit op al zijn toestellen en laat het wachtwoord wijzigen');
    expect(mail.text).toContain('pauzeer het account in Gebruikers (dat blokkeert al zijn toestellen en beëindigt hun sessies)');
    expect(mail.text).toContain('nieuw tijdelijk wachtwoord');
    expect(mail.text).toContain('blokkeer dat dan in Toestellen');
    expect(mail.text).toContain('hoogstens één mail per aanmelding per dag, en hoogstens vijf per account per dag');
    expect(mail.html).toContain(`href="${portalUrl()}/beheer/gebruikers?zoek=Pieter%20Planner"`);
  });

  it('heeft geen em dash als zinsscheiding', () => {
    expect(`${mail.onderwerp}\n${mail.text}`).not.toContain(' — ');
  });

  it('het voorbeeld is dezelfde bouwer met vaste gegevens', () => {
    expect(voorbeeldMail('tweede-stap-zonder-factor')).toEqual(
      bouwTweedeStapZonderFactorMail({ naam: 'Els Goossens', rol: 'planner', moment: '2026-12-09T08:14:00.000Z' }),
    );
  });
});
