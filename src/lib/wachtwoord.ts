/** Wachtwoordminimum — één bron voor client én server: shared/schemas
 *  (constanten.ts, zod-vrij zodat het loginscherm zod niet meelaadt; het
 *  gebruikersschema in user.ts hanteert hetzelfde getal). 10 i.p.v. 6: het
 *  wachtwoord alleen geeft toegang tot Supabase Auth (controle-ronde 27-08,
 *  bevinding 32). */
export { WACHTWOORD_MIN } from '../../shared/schemas/constanten';
/** Deze drie wonen in format.ts: dat zit al in de startbundel. Als eigen
 *  bestand hing het aanmeldscherm ervan af, en viel net dat even weg, dan
 *  kreeg Safari het scherm niet meer geladen zonder herlaad (31-12, bewaker 8
 *  in scripts/check-bundle-size.mjs). */
export { WACHTWOORD_HINT, WACHTWOORD_REGEL, wachtwoordVoortgang } from './format';
