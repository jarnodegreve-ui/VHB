# Mail-DNS van vhbportaal.com: SPF, DKIM en DMARC

Het portaal mailt als `noreply@vhbportaal.com` via Resend (zie CLAUDE.md › Mails en `docs/regels/mails.md`).
Een ontvangende mailserver stelt drie vragen: mag deze server voor dit domein
versturen (SPF), is de mail onderweg ongewijzigd en echt van dit domein (DKIM),
en wat moet ik doen als dat niet klopt (DMARC). Zonder DMARC kan iedereen een
mail sturen die van `noreply@vhbportaal.com` lijkt te komen, en wegen Gmail en
Outlook het domein lager (sneller in de spam).

## Stand op 07-12-2026 (gemeten met `dig`)

| Record | Stand |
|---|---|
| `resend._domainkey.vhbportaal.com` TXT (DKIM) | aanwezig, in orde |
| `send.vhbportaal.com` TXT (SPF van het verzendsubdomein van Resend) | `v=spf1 include:amazonses.com ~all`, in orde (MX `feedback-smtp.eu-west-1.amazonses.com` voor de bounces) |
| `noreply.vhbportaal.com` CNAME (tweede verzendweg van Resend, Forge) | `send.forge.rmta.net`, aangemaakt op 30-11; SPF en MX van dit subdomein komen via de CNAME van Resend |
| `vhbportaal.com` TXT (SPF hoofddomein) | `v=spf1 include:amazonses.com -all`, gezet op 15-10 |
| `_dmarc.vhbportaal.com` TXT (DMARC) | `v=DMARC1; p=quarantine; pct=100; rua=mailto:re+wn4qkxgl4wg@dmarc.postmarkapp.com; sp=none; aspf=r;`, sinds 07-12 (van 15-10 tot dan `p=none`; wekelijkse samenvatting via Postmark) |
| `vhbportaal.com` MX | geen: het domein ontvangt geen mail, een antwoord op noreply@ botst |

DMARC slaagt via DKIM (de handtekening draagt `d=vhbportaal.com`) en via SPF in
de "relaxed" stand (envelop `send.vhbportaal.com` is een subdomein van het
From-domein). SPF op het hoofddomein en DMARC voegen beleid toe, geen
verzendrechten: Resend gebruikt `send.vhbportaal.com` als envelop, dus het
`-all` op het hoofddomein vangt alleen vervalsingen.

**Forge.** Resend heeft sinds 30-11 een tweede verzendweg klaarstaan (Forge, hun
eigen mailservers), met `noreply.vhbportaal.com` als envelop. Dat is ook een
subdomein van het From-domein, dus SPF blijft in de relaxed stand meetellen; de
DKIM-handtekening hoort dezelfde te blijven. In de rapporten tot en met 06-12
kwam alleen Amazon SES voor: of en wanneer Resend langs Forge verstuurt, is in
de rapporten te zien aan een nieuwe bron. Staat die er, kijk dan na dat SPF en
DKIM er ook in orde zijn. In een testmail zegt de kop `Return-Path` welke weg
het was: `send.` is Amazon SES, `noreply.` is Forge.

## Wat wanneer gedaan is

- 14-10: eerste meting; SPF op het hoofddomein en DMARC ontbraken, dit document
  beschreef de toe te voegen records.
- 15-10 (Jarno): beide records gezet bij de domeinbeheerder (SPF met `-all`,
  DMARC met `p=none` en `rua` naar de gratis DMARC-digest van Postmark,
  https://dmarc.postmarkapp.com). Dezelfde dag Custom SMTP in Supabase
  (Authentication › SMTP Settings) op Resend gezet en getest: werkt.
- 05-11: opnieuw gemeten. De aanscherping naar `p=quarantine` die rond 29-10
  gepland stond, was toen nog niet gebeurd.
- 30-11: het record `noreply` (CNAME naar `send.forge.rmta.net`) aangemaakt bij
  de domeinbeheerder; Resend toont het als geverifieerd.
- 07-12 (keuze Jarno): de rapporten van 22-11 tot 29-11 en van 29-11 tot 06-12
  waren volledig in orde (17 en 28 mails, alleen Amazon SES, SPF en DKIM
  allebei goed). DMARC op `p=quarantine` gezet, alleen `p` gewijzigd, en
  nagemeten op de twee naamservers van het domein en op twee publieke.

## Volgende stap: `p=reject` (actie Jarno)

Mail die zich voordoet als `@vhbportaal.com` en niet klopt, gaat sinds 07-12
naar de spam. De laatste stap is `p=reject`: dan weigert de ontvanger zo'n mail.
Voorwaarde: enkele weken rapporten zonder één eigen mail die faalt, en als er
intussen een bron van Forge in voorkomt, ook die volledig in orde. Dan bij de
domeinbeheerder het TXT-record op `_dmarc.vhbportaal.com` vervangen door
hetzelfde record met alleen `p=quarantine` gewijzigd in `p=reject`; `pct`,
`rua`, `sp` en `aspf` blijven zoals ze staan.

Terugdraaien is `p` terug op de vorige waarde zetten; het record heeft een
levensduur van 60 seconden, dus dat werkt binnen een minuut.

## Controleren

```bash
dig +short TXT vhbportaal.com
dig +short TXT _dmarc.vhbportaal.com
dig +short TXT resend._domainkey.vhbportaal.com
```

Daarna een testmail sturen vanuit Beheer › Systeemstatus (Stuur testmail naar
mezelf) en in Gmail "Origineel weergeven" openen: de kop `Authentication-Results`
hoort `spf=pass`, `dkim=pass` en `dmarc=pass` te tonen.

## Hoe het portaal en Supabase versturen

- **Portaalmails** gaan via nodemailer over SMTP naar Resend (api/email.ts):
  `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS` en `SMTP_SECURE` (alleen
  `true` voor poort 465; op andere poorten wordt STARTTLS afgedwongen). Er is
  geen aparte Resend-variabele: Resend zit achter de gewone SMTP-instellingen.
  De afzender komt uit `MAIL_FROM_NAME` en `MAIL_FROM` (valt terug op het oudere
  `SMTP_FROM`, daarna op `SMTP_USER`); `MAIL_REPLY_TO` is optioneel. Zonder
  `SMTP_USER` en `SMTP_PASS` wordt een mail alleen gelogd, niet verstuurd.
- **Supabase Auth-mails** ("Wachtwoord vergeten" op het inlogscherm; de
  welkomst- en uitnodigingsmails stuurt het portaal zelf) gaan sinds 15-10 via
  Custom SMTP op Resend. Daarmee vallen ook die mails onder de records
  hierboven, zolang het afzenderadres in Authentication › SMTP Settings op
  `vhbportaal.com` staat.
