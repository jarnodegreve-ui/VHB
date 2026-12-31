/**
 * Bundelgrootte-bewaking (verbetervoorstel 12, 30/07): waarschuwt in CI
 * wanneer de JavaScript-bundel merkbaar zwaarder wordt, laadtijd op 4G in
 * de bus is de maat. Bewust een harde fout, anders leest niemand de
 * waarschuwing.
 *
 * Vier bewakers (sinds 14-09, punt 18 van het next-level-plan, naast het
 * oude totaalbudget):
 *  1. totaal: alle JS in dist/assets samen zonder de lazy pdf/xlsx-chunks;
 *  2. deelbudgetten op de startbundel (index-*.js) en op elke vendor-chunk,
 *     zodat een regressie in de schil niet verdwijnt in de marge van het totaal;
 *  3. de warmup-set: alles wat warmViews (src/app/viewLoaders.ts) na de LCP
 *     voor een chauffeur resp. staf ophaalt, gemeten via de chunk-kaart die
 *     de build achteraan index-*.js schrijft (vite.config.ts, vhb-view-chunks);
 *  4. zod-vangrails op de sourcemap: node_modules/zod mag niet in index-*.js
 *     zitten, ook niet in een chunk die index statisch importeert, en de
 *     `z.config({ jitless: true })`-aanroep (shared/schemas/zod.ts) moet in
 *     een lazy chunk blijven bestaan (Rollup schudde hem op 14-09 een keer
 *     weg bij een verkeerde treeshake-vlag; dan komen de CSP-eval-meldingen
 *     terug). Vroeger keek dit script naar de strings `safeParse|ZodError`
 *     in de code; de sourcemap-bronnen zijn eenduidig.
 *
 *  5. zod-vrije startschermen (ronde 3, 19-09): de chunk-set van Mijn dag,
 *     het chauffeursdashboard, de plannercockpit en het rooster (de schermen
 *     waar de app op opent: `STARTSCHERMEN` plus de cockpit) mag
 *     node_modules/zod niet bevatten, ook niet via een gedeelde chunk. Ze
 *     lezen constanten en de voorkeuren-parser uit de zod-vrije modules
 *     shared/dashboardVoorkeuren.ts en shared/meldingSoorten.ts; een import
 *     uit shared/schemas/* (behalve constanten.ts of `import type`) zet
 *     zod-vendor (85 kB) terug in het eerste scherm.
 *
 *  6. modules die buiten de startbundel blijven (`BUITEN_STARTBUNDEL`, 29-09);
 *  7. wat zonder bereik moet openen staat in de precache van de service
 *     worker (`IN_PRECACHE`, 01-10);
 *  8. de pagina vraagt het aanmeldscherm zelf al op, en dat is één bestand
 *     (31-12).
 *
 * Budget verhogen? Mag, maar doe het expliciet hier, met een reden erbij.
 */
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { ZOD_VRIJE_VIEWS, kaartSleutels, leesViewLoaders } from './chunk-kaart-kern.mjs';

// gzip, alle JS in dist/assets samen zonder de lazy pdf/xlsx-chunks.
// 20-09: 600 → 615. Gemeten: main 585,9 kB (14-09 was dat ±528), met de
// pagina Rapporten 602,0 kB (+16,1: scherm, printblad, gedeelde
// filterbouwstenen, voorbeeld in het designsysteem, alles lui geladen). Dat
// is 2 kB over het oude budget; 615 = de gemeten stand plus ±2 % marge, niet
// meer. Dit totaal groeit met elk nieuw lui geladen scherm; wat de start
// bewaakt zijn de deelbudgetten hieronder (index, vendors, warmup, zod-vrij),
// en die zijn niet verschoven.
// 21-09: 615 → 630. Gemeten: main 614 kB (na rapportstap 2 en 3), met stap 4
// (ruilen en planning: zes definities, de maandkiezer en de tabel die in haar
// kader blijft schuiven) 617 kB (+3, alles in de lui geladen rapportchunks).
// 630 = de eerste meting van stap 4 (617,1) plus ±2 % (629,4), afgerond. De
// entry staat op 73,45 kB (budget 74, ongewijzigd) en de warmup-sets op 63 en
// 121 kB (66 en 124): de rapportcode zit niet in de entry en niet in de warmup.
// 22-09 (ronde 5, F2): 630 → 645. Gemeten in CI 634 kB: de nieuwe primitieven
// (Popover, Tooltip, Tabs, Sheet, Callout, Stat) en vijf nieuwe secties in
// het designsysteem-scherm, dat lui laadt. De entry staat op 75,75 kB (budget
// 76) en de warmup-sets op 65 en 127 (66 en 128): het kritieke pad groeide
// ±1,3 kB door Popover in het accountmenu, Callout in de offline-balk en
// SearchField in de toolbar. 645 = 634 plus ±2 %, afgerond; de deelbudgetten
// blijven de echte bewaker van de start.
// 23-09 (tranche 3A): 645 → 655. De gedeelde formulierlaag (Formulier,
// veldfouten, sluitpoort met "Wijzigingen niet bewaren?", foutcopy met
// vervolgstap, statuswoordenschat) en haar uitrol over ±45 formulieren: gemeten
// 646 kB in CI na #611, met #610/#612/#613 nog te gaan. De entry blijft onder
// 74 (73,2 kB), zod blijft uit de schermen zonder schema (valideerKern).
// 23-09 (tranche 3B.2): 655 → 660. De ankermodus van het vlaggenmenu
// (portal + fixed) zat eerst in Popover en zette de entry op 74,58 kB; ze
// staat nu in AnkerPopover, alleen in de lui geladen Dagafsluiting-chunk
// (entry terug op 73,72). Los gecomprimeerd kost dat ±0,6 kB meer in het
// totaal: gemeten 655,97 tegen 655,38 op de tak ervoor, die al tegen de
// grens van 655 stond. 660 = de meting plus de marge voor de rest van 3B;
// de deelbudgetten (entry 74) blijven de echte bewaker van de start.
// 23-09 (datumtranche PR 1): 660 → 665. Het typbare datumveld (parser,
// foutregel, kalenderknop) en 3C (record-links, terugkeer na login, eigen
// chunks voor terugNaLogin en ToestelGeblokkeerd) brachten het totaal op
// 661 kB in CI; de rest van de datumtranche (MaandInput, verlofkalender) komt
// er nog bij. De entry (74) en de warmup-sets blijven de echte bewakers.
// 23-09 (datumtranche PR 5): 665 → 670. De verlofkalender kreeg typbare
// Van/Tot en een eigen toegankelijk bereikraster (VerlofBereikRaster), en
// MaandInput (PR 4) kwam erbij: CI mat 666 kB. Entry (74) en warmup-sets
// (chauffeur 74, staf 138) blijven ongewijzigd en de echte bewakers.
// 25-09 (mailtranche PR 1): 670 → 672. Omleidingen dragen tot vijf PDF's; de
// gedeelde bijlagen-bouwstenen (PdfBijlagen, ±1,2 kB) zijn een eigen lazy
// chunk voor Beheer updates en Beheer omleidingen, en het beheerpaneel kreeg
// een wachtrij voor een nieuwe omleiding. Netto +1,0 kB gemeten (CI +0,3 kB
// zwaarder dan lokaal), niets in de start- of warmup-sets; de deelbudgetten
// bleven gelijk.
// 25-09 (mailtranche PR 3): 672 → 678. Nieuw adminscherm Beheer › Mails
// (MailsView, lazy chunk ±5 kB: mailsoorten met schakelaars, verzendlijsten
// met modal, verzendlog-tabel) plus het gedeelde mail-schema. Niets in de
// start- of warmup-sets; de deelbudgetten bleven gelijk.
// 25-09 (mailtranche PR 5): 678 → 680. "Mail versturen" (EigenMail.tsx,
// SlideOver + bevestigingsmodal, ±2 kB in de lazy Mails-chunk). Niets in de
// start- of warmup-sets; de deelbudgetten bleven gelijk.
// 25-09 (mailtranche PR 4): 680 → 682. Mailknop op een omleiding
// (OmleidingMail.tsx, ±2 kB in de lazy Beheer-omleidingen-chunk). Niets in
// de start- of warmup-sets; de deelbudgetten bleven gelijk.
// 29-09 (controle-ronde): 682 → 686, akkoord Jarno. Zes branches samen
// kwamen lokaal op 683 kB, elk apart bleef net onder de grens (tot 681,99).
// Geen nieuwe dependency: de groei is schermlogica die fouten dichtmaakt
// (verzending in stappen met "alleen de rest versturen", verzendlog als lijst
// op de telefoon, één bevestigingsmodal, herstel van bijlagen na Ongedaan
// maken, het bord in de vervangerlijsten). 686 = de gemeten 683 plus de
// ±0,3 kB die de CI-runner zwaarder meet en ruimte voor de nummers die nog
// volgen. De index (75) en de chauffeur-warmup (75) blijven ongewijzigd en
// zijn de echte bewakers van de start.
// 29-09 (controle-ronde, akkoord Jarno): 686 → 692. Alle tien de branches van
// de ronde samen kwamen lokaal op 688 kB; elke branch apart bleef onder 686.
// Geen nieuwe dependency: de groei is de PDF-viewer voor bijlagen, de
// rollabels, de mailschermen en de regel tegen dubbele inplanning. Bewust
// geen bijkomende lazy-loadingrefactor in deze ronde.
// 30-09 (uitnodigen voor het portaal): 692 → 696. Geen nieuwe dependency:
// de landing van een uitnodiging (UitnodigingScherm, lui, ±2 kB), uitnodigen
// in Gebruikers (±1 kB) en MailBevestiging als eigen gedeelde chunk. Gemeten
// 694 lokaal. De index groeit ±0,3 kB (74,73 → 75,05) voor de hash-controle
// en de luie grens in App.tsx; index (75,5) en warmup blijven de bewakers.
// 01-10 (filmnummers): 696 → 704. Geen nieuwe dependency: het scherm
// Filmnummers (lui, 2,4 kB), de lijst op het toestel (eigen chunk, 1,3 kB,
// ook geladen door de stille ophaling na de start) en het importvenster van
// de admin met de lezer voor CSV en Excel (eigen chunk, 4,7 kB, laadt pas als
// een admin een bestand kiest). Gemeten 702,7 lokaal tegen 693,7 op main; de
// CI-runner meet het totaal ±0,5 kB zwaarder. De warmup-sets groeien ±0,1 kB
// (de knop op Mijn dag en de snelle actie op het dashboard) en blijven binnen
// hun budget.
// 02-10 (beveiligingsscan, akkoord Jarno): 704 → 708. Geen nieuwe dependency.
// De vijf PR's van de scan samen (#686 tot #690) meten lokaal 704: de grens
// van de Maandplanning voor chauffeurs (+0,2 kB), de verlofgrens in het
// formulier en de kalender (+0,2 kB) en het afmelden op een gedeeld toestel
// (+0,3 kB). De CI-runner meet het totaal ±0,5 kB zwaarder en kwam dus over
// 704. 708 = die meting plus ±0,5 % marge; de deelbudgetten blijven de
// bewakers van de start.
// 08-10 (dienstregelingversies, fase 1 van het plan van 08-10, akkoord Jarno):
// 708 → 715. Geen nieuwe dependency: de versiebalk, het versieformulier en de
// vergelijking in het luie Dienstoverzicht-chunk (+3 kB gzip), buiten de
// startbundel en buiten beide warmups. Lokaal 711; 715 = die meting plus de
// ±0,5 kB van de CI-runner en ±0,5 % marge.
// 09-10 (droge run vóór "Planning opnieuw opbouwen", verbeterronde punt 10,
// keuze Jarno): 715 → 719. Geen nieuwe dependency: HeropbouwPlanModal en de
// plan-lezer in het luie Beheer-planning-chunk (+1 kB gzip), buiten de
// startbundel en buiten beide warmups. Lokaal 716. Dezelfde dag mat de
// CI-runner ook 716 op takken die de bundel niet raken (#724, #726: main
// stond daar op de afronding van 715), dus de grens van 715 lag op de trede;
// 719 = 716 plus de ±0,5 kB van de runner en ±0,3 % marge.
// 10-10 (dagtypes en afwijkende tijden per dagtype, deel 1, keuze Jarno):
// 719 → 722. Geen nieuwe dependency: shared/dagtype.ts (de lijst, de
// afleiding en tijdenOpDag) komt via shared/dienstregeling.ts in het luie
// ServicesView-chunk (11,9 kB gzip), buiten de startbundel en buiten beide
// warmups (index 77,67, chauffeur 77, staf 145: ongewijzigd). Lokaal 719,04,
// precies op de trede: de CI-runner meet ±0,5 kB zwaarder en rondde naar 720.
// 722 = 719,04 plus de ±0,5 kB van de runner en ±0,3 % marge.
// 10-10 (dagtypes deel 2, het scherm, keuze Jarno): 722 → 725. Geen nieuwe
// dependency: het blok "Afwijkingen per dagtype" met de keuzelijst in het
// luie ServicesView-chunk (11,9 → 14,3 kB gzip) en het dagtype in het
// celdetail (CapacityView +0,1 kB), buiten de startbundel en buiten beide
// warmups (index 77,67, chauffeur 77, staf 145: ongewijzigd). Lokaal 721,48;
// 725 = die meting plus de ±0,5 kB van de runner en ±0,3 % marge.
// 11-10 (dagtypekalender, verbeterronde punt 1, keuze Jarno): 725 → 734. Geen
// nieuwe dependency: het nieuwe scherm Beheer › Dagtypekalender (eigen luie
// chunk ±5 kB gzip), de gedeelde lezer shared/dagtypeKalender.ts, en
// shared/dagtype.ts en de CSV-lezer van de filmnummers worden nu gedeelde
// chunks (ServicesView en het nieuwe scherm lenen ze allebei). Lokaal 729,6;
// 734 = die meting plus de ±0,5 kB van de runner en ±0,5 % marge.
// 15-10 (snelheid, punt 3: de poort zonder omleidingen): 734 → 735. Drie
// Geladen-vlaggen en hun laadpaden in de datalaag, de laadstand op het
// dashboard, de cockpit en Vandaag, en de Foutkaart in drie lijstschermen;
// geen nieuwe dependency. Lokaal 733 → 734 (de index +0,41 kB, zie onder),
// de CI meet ±0,5 kB zwaarder, dus 734 viel daar om. De CI mat daarna
// precies 735: 736 = die meting plus ±0,5 kB (afronding op de grens).
// 15-10 (toon meer, Jarno: "eindeloos in een lijst scrollen is niet
// gebruiksvriendelijk"): 736 → 738. Eén gedeelde module (src/components/
// ToonMeer.tsx: de hook useToonMeer en de voet onder de lijst, samen ±0,9 kB
// gzip; als twee modules waren het twee chunks en 0,2 kB meer), de lijsten in
// Dienstruil, Verlof, Omleidingen, Updates en Ritbladen, en
// src/lib/updateVolgorde.ts (de datum van een update als dag sorteren, bewust
// niet in format.ts want dat zit in de startbundel). Geen nieuwe dependency.
// Lokaal 733,98 → 736,41; budget = die meting plus de ±0,5 kB van de runner
// en ±1 kB marge.
// 15-10 (dienstruilen: venster en archief): 738 → 740. src/lib/archief.ts
// (useArchief en useToonMeerMetArchief: de oudere ruilen per pagina van
// GET /api/swaps/archief, ±0,6 kB gzip) en in Dienstruil de filter per
// persoon bij Afgehandeld en het opzoeken van een oude ruil via een link
// (±0,4 kB). Geen nieuwe dependency. Lokaal 736,41 → 737,82; budget = die
// meting plus de ±0,5 kB van de runner en ±1,5 kB marge.
// 15-10 (tegenlezing van het archief): 740 → 741. useArchief kreeg een
// generatieteller, een herstart als het archief onder de lijst verschuift en
// een `leeg`-toestand (laden, fout, leeg); Dienstruil en de historiek in
// Gebruikers tonen bij een laadfout "Opnieuw proberen" in plaats van "leeg",
// en een link naar een ruil die niet laadt een Foutkaart. Geen nieuwe
// dependency. Lokaal 737,82 → 738,87 (met ronde 2: herstart per 50 en
// opnieuw proberen van een mislukte herstart); budget = die meting plus de
// ±0,5 kB van de runner en ±1,5 kB marge voor de rest van deze reeks.
// 25-10 (npm audit + ritblad op Safari 26): 741 → 744. Geen nieuwe
// dependency. `npm audit fix` voor drie adviezen op productie-afhankelijkheden
// (body-parser 1.20.9, nodemailer 10.2.1, zod 4.6.7); de zod-patch tegen
// geheugenuitputting maakt zod-vendor 23,19 → 24,79 kB. Daarnaast de
// aanvulling van de ReadableStream-iterator voor Safari ≤ 26
// (src/lib/streamIteratie.ts, ±0,3 kB in de ritblad-chunk). Lokaal 740 → 742;
// budget = die meting plus de ±0,5 kB van de runner en ±1,5 kB marge.
// 02-11 (Dependabot minor-en-patch november, zonder React 19.3): 744 → 746.
// Geen nieuwe dependency; tailwind-merge 3.6 → 3.7 en supabase-js 2.112 →
// 2.118 verschuiven ±1 kB tussen de vendor-chunks. Lokaal 742 → 744-745
// (main meet 743 op de runner); budget = die meting plus de ±0,5 kB van de
// runner en ±1,5 kB marge. React 19.3.1 is bewust NIET meegenomen: die maakt
// react-vendor 60,1 → 68,6 kB gzip (+14 %, in de startbundel) en het totaal
// 752; zie .github/dependabot.yml.
// 05-11: totaal 747 → 749 en index 79,6 → 80,5. De zes PR's van de
// controle-ronde 04-11 samen (index 79,27 lokaal) plus deze deps-ronde (vite
// 6.4.5, framer-motion-patch) meten op de runner index 79,68 en totaal 747,
// precies op de grens. Geen nieuwe dependency. Budget = de meting plus ±1 kB.
// 11-11 (ronde 6, eerste vijf PR's samen: #798 bezige knop en donker, #799
// meldingsteksten, #800 kortere wegen, #801 rust in de ruilrij, #802 verlof
// beslissen): 749 → 752. Elke PR bleef apart binnen het budget (747,8 tot
// 749,15), de combinatie niet: lokaal samengevoegd gemeten 750,43 (main
// 747,53). Geen nieuwe dependency; de groei zit in SwapRequestsView (de
// grendels van de desktoprij), VerlofBeoordeling en LeaveManagementView
// (doorschakelen, namen in de dekking) en het dashboard (komende diensten per
// dag). Budget = de meting plus de ±0,5 kB van de runner en ±1 kB marge.
// 11-11 (ronde 6, de volgende drie PR's samen: juiste record, verlofdag,
// klein gemak voor de staf): 752 → 755. Bovenop de vijf van hierboven meten
// de acht samen lokaal 752,94 (record +1,3: het recordadres van Ziekte, het
// doorschakelen en het voorstel in stap 2; verlofdag +0,6; gemak +0,5). Geen
// nieuwe dependency. Budget = de meting plus de ±0,5 kB van de runner en
// ±1,5 kB marge.
// 13-11 (ronde 6, punt 12, uren en zoekveld in Dienstruil): 755 → 756.
// Samengevoegd met main 60083e5c (na #807 en #808; het importvoorbeeld
// woog +0,8 in zijn luie chunk) meet het totaal lokaal 754,58, en de runner
// weegt het totaal ±0,7 kB zwaarder: ±755,3 in CI, op de afrondingsrand.
// Geen nieuwe dependency; de groei (+0,87) zit in de chunk van Dienstruil.
// Budget = de meting plus de meerweging van de runner en ±0,5 kB marge.
// 14-11 (ronde 6, punt 1, de besliste verlofaanvraag blijft even staan):
// 756 → 757. Op main 7b117800 meet het totaal lokaal 754,60, met deze PR
// 756,11 (+1,51): de vasthoudstand zit in de luie chunk van LijstRij (+1,35)
// en in LeaveManagementView (+0,23); index (+0,03) en de warmups (-0,02 en
// -0,04) blijven gelijk. Geen nieuwe dependency. De runner weegt het totaal
// ±0,7 kB zwaarder (±756,8, afgerond 757). Budget = de meting plus die
// meerweging (keuze 14-11: een grens gaat per PR omhoog, met de meting).
// 15-11 (ronde 6, plafond voor de rest van de ronde): 757 → 763, samen met
// index 80,5 → 82, warmup chauffeur 86,5 → 88 en warmup staf 158,5 → 161.
// Keuze Jarno 15-11 op de vraag "hoe groot mag de app worden": één plafond
// voor de hele ronde in plaats van bij bijna elke PR een regel. Op main
// 00a83a3f meet de runner totaal 757 (lokaal 756,6), index 80,11, chauffeur
// 85,87 en staf 157,98: het totaal stond op de afrondingsrand, en er komen nog
// ±25 PR's. De schatting voor het einde van de ronde (r6/plan-rest.md, sectie
// 5, zoals de runner meet) is totaal ±762,6, index ±82,1 met "één ronde
// minder" en ±81,7 zonder, chauffeur ±87,6, staf ±160,7.
// Wat erbij hoort, en dat is de eigenlijke bewaker:
//  - binnen het plafond krijgt een PR geen eigen budgetregel meer; ze blijft
//    wel binnen de schatting van haar opdracht en meldt de vier cijfers
//    tegenover haar basis;
//  - haalt een bewaker in CI het plafond, dan stopt de bouw en kiest Jarno:
//    schrappen, besparen of verhogen. Niet zelf verhogen;
//  - de score van het inlogscherm in Lighthouse (hard, ≥ 0,87) blijft de
//    echte grens van de startbundel: zakt ze op een PR, dan eerst meten
//    (CLAUDE.md › Prestaties), geen drempelwerk.
// 23-11 (keuze Jarno, "alleen het totaal dan"): 763 → 775. Na #844 (tooltip,
// een luie chunk van 1,9 kB) mat de runner totaal 761, index 80,76, chauffeur
// 86,54 en staf 158,94: het totaal liet nog ±2 kB voor ±16 stukken. Het totaal
// telt elk lui scherm samen, ook wat een chauffeur nooit opent, en zegt dus
// weinig over de start. Index en warmups (wat bij het openen en vooraf laadt)
// blijven op 82, 88 en 161, en de Lighthouse-score van het inlogscherm blijft
// de harde grens. Dezelfde regel als hierboven: haalt een bewaker het nieuwe
// plafond, dan kiest Jarno opnieuw.
// 25-12 (keuze Jarno, "Ja naar 785"): 775 → 785. De opsplitsing verdeelt de
// laatste grote schermen in hooks en vensters. Niemand ziet daar iets van,
// maar het weegt wel: een naam die van een hook naar een venster gaat, wordt
// bij het bouwen niet ingekort, ±15 bytes per naam. Main ab63c776 mat 774,07
// en met Gebruikers en het eerste stuk van Openstaande diensten 775,19. De
// andere grote schermen samen wegen naar schatting nog ±6 kB. Alleen het
// totaal gaat omhoog: index (83), chauffeur (88) en staf (161), wat bij het
// openen en vooraf laadt, blijven gelijk, net als de Lighthouse-score van het
// inlogscherm. Zelfde regel als hierboven: haalt een bewaker het nieuwe
// plafond, dan kiest Jarno opnieuw.
// 27-12 (keuze Jarno, "Ja dat is ok"): 785 → 788. Het uur van de bouw zit in
// de bundel, en daarmee verandert de naam van elk bestand: dezelfde code meet
// daardoor tot 0,3 kB anders. Main bfdcecc0 met de twee wijzigingen die toen
// openstonden mat in twaalf bouwsels 785,41 tot 785,64, op de afrondingsrand:
// negen keer rood en drie keer groen, zonder dat er code veranderde. Meet met
// Node 24, zoals CI: Node 22 weegt dezelfde bouw ±0,5 kB lichter. Alleen het
// totaal gaat omhoog: index (83), chauffeur (88) en staf (161) blijven gelijk.
// Zelfde regel als hierboven: haalt een bewaker het nieuwe plafond, dan kiest
// Jarno opnieuw.
// 28-12 (keuze Jarno, "Ja, naar 840"): 788 → 840. Het nieuwe scherm Live
// voertuigen heeft een kaart nodig, en die kaart (Leaflet) weegt ±43 kB. Ze zit
// in een eigen stuk van 45 kB dat alleen dat scherm laadt, pas als de kaart in
// beeld komt. Main a10595a8 mat 787 en met het scherm 837, zonder Leaflet ±794.
// Alleen het totaal gaat omhoog: index (83), chauffeur (88) en staf (161), wat
// bij het openen en vooraf laadt, blijven gelijk, net als de Lighthouse-score
// van het inlogscherm. BUITEN_STARTBUNDEL bewaakt dat de kaart er niet in komt.
// Zelfde regel als hierboven: haalt een bewaker het nieuwe plafond, dan kiest
// Jarno opnieuw.
// 28-12 (keuze Jarno, "Ja zodra groen", op de beelden van de nieuwe kaart en de
// vraag naar 880): 840 → 880. De kaart van Live voertuigen krijgt kleur, en
// tekent haar ondergrond daarvoor zelf (protomaps-leaflet, ±35 kB, plus onze
// eigen stijl). Met Node 24 gemeten: 837 zonder en 875 met. Alles zit in
// hetzelfde aparte stuk van de kaart. Alleen het totaal gaat omhoog: index
// (83), chauffeur (88) en staf (161) blijven gelijk. Zelfde regel als hierboven.
// 30-12 (keuze Jarno, "Ja, naar 900", op de vraag of de totaalgrens van 880 naar
// 900 mag): 880 → 900. De statistiek van de garage-uren in Werkprestaties
// (maandgrafiek, vakjes per bus, filters en de telling erachter) weegt ±4,4 kB,
// en main had nog een halve kB over: 341f548a mat 879,4 zonder en 883,8 met, met
// Node 24. In deze ronde komt er nog een ruimere kaart met defecten bij. Alleen
// het totaal gaat omhoog: index (83), chauffeur (88) en staf (161), wat bij het
// openen en vooraf laadt, blijven gelijk. Zelfde regel als hierboven: haalt een
// bewaker het nieuwe plafond, dan kiest Jarno opnieuw.
const BUDGET_KB = 900;

// Deelbudgetten in kB gzip: stand van 14-09 + ±10 % marge.
const DEELBUDGET_KB = {
  // 18-09: main (3646295) faalt zelf op de 70-kB-grens in CI. Dezelfde bron
  // meet lokaal 69,92 kB; de badgebranch heeft evenveel ongecomprimeerde
  // bytes (232.726). 2 kB marge voorkomt dat gzip-/hashvariatie blokkeert.
  // 19-09 (ronde 3): 72 → 74. De startbundel groeit 70,0 → 71,7 kB door de
  // laadlogica zelf (poort per rol met uitgestelde collecties, gelijkheids-
  // check in de datalaag, refetch-regime, rustige polls); dat hoort in de
  // schil. Daartegenover staat 24 kB zod-vendor minder op elk startscherm en
  // 3 tot 5 calls minder in de poort. Zelfde ±2 kB marge als hierboven.
  // 21-09: 74 → 76. De bel in de topbar is een uitklapmenu geworden en houdt
  // dus open/dicht-gedrag (useDropdown) en een lazy-grens in de schil; het
  // paneel zelf (motion, acht iconen) is een eigen chunk, zoals bij
  // WerkvoorraadMenu. Lokaal 73,97 kB, wat op 74 geen marge meer is maar een
  // struikeldraad: de CI-runner mat dezelfde bron eerder ±0,3 kB hoger.
  // 22-09 (fase 2, startbundel-trim): 77 → 74 (na de skeletten-stap 76 → 77). De entry zakte 75,55 → 71,69 kB
  // doordat de werkvoorraad-berekening, de agenda-export (roosterIcs +
  // shared/ics) en de avatar-stapel lui laden (zie App.tsx); budget mee omlaag
  // zodat die winst niet stil wegsijpelt, met dezelfde ±2 kB marge.
  // 24-09 (release-safety): 74 → 75. De datalaag houdt nu per collectie een
  // reactieve laadstaat bij (kern `collectieStaat`, `apiLijst` in de zeven
  // uitgestelde fetchers) zodat een laadfout nooit als lege staat verschijnt;
  // dat kost ±0,35 kB in de entry (73,68 → 74,04 lokaal). Onderzocht en
  // getrimd (foutteksten naar de view-hook, geen aparte retry-wrapper); wat
  // rest is het mechanisme zelf, geen polish. Marge blijft ±1 kB.
  // 29-09 (controle-ronde, akkoord Jarno): 75 → 75,5. De tien branches samen
  // zetten de startbundel lokaal op 74,76 kB en de CI-runner meet ±0,35 kB
  // zwaarder, dus ±75,1. Groei over de hele ronde ±0,24 kB: het profielmenu
  // met de rollabels, de lader van het herstel na Ongedaan maken, de mail en
  // het verversen van de live-verbinding na de 2FA-code. Het herstel zelf
  // laadt al lui; een bredere lazy-loadingrefactor is bewust uitgesteld.
  // 01-10 (filmnummers): 75,5 → 76. Main stond op de CI-runner al op 75,38,
  // dus op 0,12 kB van de grens: elk nieuw scherm viel erover. Een scherm
  // kost in de startbundel alleen zijn registratie (routetabel, lader, lazy
  // declaratie, schermkeuze, chunk-kaart) en hier één regel in de warmup die
  // de lijst na de start op het toestel zet: +0,22 kB voor Filmnummers, lokaal
  // 75,04 → 75,26 en dus ±75,6 in CI. Het scherm zelf en de import laden lui.
  // 76 = die meting plus een marge van ±0,4 kB.
  // 02-10 (afmelden op een gedeeld toestel, akkoord Jarno): 76 → 76,5. De
  // afmeldroutine en de controle "wie is dit?" bij de start (src/lib/afmelden.ts
  // en de aanroepen in App.tsx) kosten ±0,37 kB: lokaal 75,26 → 75,63, op de
  // CI-runner 76,04. Dat kan niet lui laden: afmelden en starten zonder bereik
  // mogen niet afhangen van een chunk die er dan misschien niet is. Onderzocht:
  // `downloadBlob` uit de startbundel halen geeft 0,24 kB terug, maar zet de
  // chauffeur-warmup over zijn eigen budget. 76,5 = de CI-meting plus ±0,45 kB.
  // 06-10 (ziekte is geen verlof, #711): 76,5 → 77. Geen nieuwe dependency.
  // Het onderscheid ziekte/verlof in de startbundel (verlofbadge zonder
  // ziekte in App.tsx, de toast in de datalaag, het type uit het
  // realtime-event voor het live-signaal, de vroege markering van een eigen
  // schrijfactie in apiFetch) kost ±0,2 kB: lokaal 76,32, op de CI-runner
  // 76,61 (die meet de index ±0,3 kB zwaarder). Dat kan niet lui laden: het
  // zijn de startschermen zelf. 77 = de CI-meting plus ±0,4 kB.
  // 07-10 (splitsing van App.tsx, #713, #714 en stap 5-6): 77 → 77,5. Geen
  // nieuwe dependency. Elke stap zet een stuk van App in een eigen module
  // (hooks met een eigen export, niet langer in één sluiting), en dat kost
  // per stap ±0,1 tot 0,2 kB gzip: lokaal 76,40 → 76,60 → 76,90, op de
  // CI-runner 76,71 → 76,87 → ±77,2. Dezelfde code, anders verdeeld; de
  // trede van Lighthouse ligt al achter ons. 77,5 = de CI-meting plus ±0,3.
  // 07-10 (wachtwoordregel onder het veld): 77,5 → 78,3. Geen nieuwe
  // dependency. Genodigden zagen bij het kiezen van een wachtwoord alleen de
  // placeholder "Minstens 10 tekens", die verdwijnt zodra je typt, en zochten
  // hoofdletters en cijfers die niet gevraagd worden. De regel staat nu als
  // zin onder het veld en telt mee tijdens het typen (`wachtwoordVoortgang`,
  // `hint` op FieldInput); het loginscherm zit in de startbundel, dus dat
  // kost ±0,3 kB: lokaal 77,42 → 77,69. De vertaling van de Supabase-reden
  // (`wachtwoordFout.ts`) laadt alleen in de luie schermen. 78,3 = de
  // verwachte CI-meting (±78,0) plus ±0,3.
  // 11-10 (dagtypekalender): 78,3 → 78,8. Eén menu-item erbij in routes.tsx
  // (view, pad, omschrijving, het icoon CalendarRange) en één regel in de
  // chunk-kaart: lokaal 77,66 → 78,03, de CI-runner meet de index ±0,3 kB
  // zwaarder. 78,8 = die meting plus ±0,45 kB.
  // 15-10 (snelheid, punt 3): 78,8 → 79,2. De poort laadt omleidingen (en
  // voor chauffeurs updates en meldingen) ná het eerste scherm: drie
  // Geladen-vlaggen, drie laadpaden en de skelet-gate in SchermInhoud zitten
  // in de startbundel. Lokaal 78,25 → 78,66; de CI meet de index ±0,4 kB
  // zwaarder (78,8 viel daar om). 79,2 = die meting plus ±0,5 kB.
  // 15-10 (toon meer, venster en archief): 79,2 → 79,6. Geen code in de
  // startbundel; de chunk-kaart van de warmup (__VHB_VIEW_CHUNKS__, in de
  // index) noemt de nieuwe gedeelde chunks (ToonMeer, archief). Lokaal
  // 78,63 → 78,77; de CI-runner meet de index ±0,4 kB zwaarder, dat kwam
  // op de grens. Budget = de meting plus ±0,8 kB.
  // 15-11 (ronde 6, plafond voor de rest van de ronde, zie BUDGET_KB): 80,5 → 82.
  // 14-12 (keuze Jarno, eigen onderbalk voor de admin): 82 → 82,5. De balk
  // staat op elk scherm, dus wat haar indeling bepaalt zit in de startbundel:
  // de korte namen in routes.tsx, de lezer van de eigen balk
  // (src/app/onderbalk.ts), de getallen die naar Meer schuiven (BottomNav) en
  // de setter van de voorkeuren in useSessie. Het venster om te kiezen laadt
  // lui met Instellingen. Gemeten zoals de runner: 81,82 → 82,30.
  // 15-12 (keuze Jarno, #876: een melding als het push-abonnement van dit
  // toestel wegviel): 82,5 → 83. Die melding komt bij de start, dus haar
  // controle zit in usePush in de startbundel. Gemeten zoals de runner:
  // 82,31 → 82,53. Eerst besparen geprobeerd: het aanmaken van het abonnement
  // pas na de tik laden gaf 82,46, maar 0,04 kB onder 82,5 valt binnen wat
  // twee bouwsels van dezelfde code verschillen, en die variant voegt een
  // foutweg toe (toestemming gegeven, stuk code laadt niet). Niet gedaan.
  index: 83,
  'react-vendor': 68, // 61 kB
  'ui-vendor': 68, // 62 kB (lucide + motion; zit bewust in het kritieke pad, zie vite.config.ts)
  'supabase-vendor': 64, // 57 kB
  'zod-vendor': 26, // 24 kB (lazy, maar elk beheerscherm en het dashboard laden hem)
};

// Warmup-set in kB gzip (stand 14-09: chauffeur 75 kB / 29 bestanden, staf
// 100 kB / 36 bestanden). Tot 19-09 trok het dashboard via
// parseDashboardVoorkeuren zod-vendor (24 kB) mee in beide sets; sinds de
// zod-vrije startschermen (bewaker 5) zit zod alleen nog in de staf-set, via
// de beheerschermen dekking en verlofkalender.
// Golf 4 (15-09): staf 100 → 112 kB door VerlofBeoordeling, verlofkalender-paneel en
// planningsoverzicht-acties; budget mee omhoog met dezelfde ±10 % marge.
// 17-09: chauffeur 83 → 86. De set mat op main 82,81 kB lokaal en nét boven 83
// op de CI-runner, dus het budget was geen marge meer maar een struikeldraad:
// 0,12 kB feature-code (knop Afhandelen in Dienstruil) liet hem omvallen
// terwijl er lokaal nog ruimte leek. Nieuwe waarde = de gemeten 82,9 + ±3 kB,
// gelijk in geest aan de ±10 % marge van de andere deelbudgetten.
// 19-09: chauffeur 86 → 66. Zonder zod-vendor meet de set 59 kB; het oude
// budget zou zod ongemerkt laten terugkomen. Zelfde ±10 % marge.
// 22-09: Vandaag (dagbriefing, dock-tab van de planner) in de staf-warmup: +2 kB → 128.
// 22-09 (fase 2, startbundel-trim): chauffeur 66 → 70, staf 128 → 132. Geen
// nieuwe code: roosterIcs (1,25 kB, via het rooster), Avatar (0,64) en
// availability (0,52) zaten in index-*.js en tellen nu als eigen chunks mee
// in de warmup-set (gemeten 64,99 → 67,43 en 126,63 → 129,14). De entry
// zakte tegelijk 3,86 kB, dus per saldo laadt een ingelogde gebruiker
// minder, en het loginscherm laadt dit helemaal niet meer. Zelfde ±3 kB marge
// als op 17-09.
// 23-09 (tranche 3A): chauffeur 70 → 72, staf 132 → 135. Modal/DetailPaneel
// dragen nu de sluitpoort en de ruilwizard/verlof het Formulier; gemeten 70 en
// 132 kB. De warmup start pas na LCP + 2 s, de eerste weergave raakt dit niet.
// 23-09 (tranche 3B): chauffeur 72 → 74, staf 135 → 137. De tabel-basis
// (TableShell, Tabel, Th, Td) verhuisde uit primitives.tsx (startbundel) naar
// TabelBasis.tsx: index daalde 74,24 → 73,6 kB, de warmup-sets droegen ±1 kB
// meer (rooster, dienstruil en de stafschermen gebruiken het kader). Dat is
// de bedoeling: na LCP + 2 s i.p.v. vóór de eerste weergave.
// 23-09 (datumtranche PR 1): staf 137 → 138. Het datumveld werd typbaar
// (dd/mm/jjjj-parser, foutregel, kalenderknop): de Field-chunk groeide van
// 4,76 naar 5,36 kB gzip, en die zit in de staf-warmup (dekking, dienstruil).
// De staf-set stond op main al op 136,x; chauffeur blijft 74 (nu 73).
// 24-09 (polish P4): staf 138 → 139. Openstaande diensten en de
// verlofkalender (allebei in de staf-warmup) gebruiken nu de gedeelde
// MaandNavigatie, en TableShell kreeg de vervaging aan de rechterrand van een
// schuivende tabel; samen met P1b/P3 ging de set net over 138 (CI). De
// warmup start pas na LCP + 2 s en raakt het eerste beeld niet; de index
// (het kritieke pad) zakte in dezelfde ronde juist, 73,53 → ±73,5 kB na P5.
// 25-09 (J, productbeslissing): chauffeur 74 → 75. ScheduleView (in de
// chauffeur-warmup) deelt nu de regel "gereden na het laatste deel" met de
// server (shared/dienstGereden.ts, ±0,3 kB); de CI-runner mat de set op 74,0x
// waar lokaal 73,9 stond. Onderzocht: parseHHMM is één implementatie geworden
// (shiftTime re-exporteert de shared versie), de rest is de regel zelf.
// 28-09: staf 139 → 140. De set stond al op de grens: lokaal 138,78 kB en op
// de CI-runner een fractie zwaarder, zodat een build toevallig net onder of
// net boven 139 viel. #655 voegde in src/lib/fouten.ts (in de staf-warmup) de
// melding bij een ontbrekende migratie toe, +0,12 kB (lokaal 138,90), en main
// werd rood terwijl dezelfde code op de PR groen was. Geen nieuwe import; de
// warmup start pas na LCP + 2 s en raakt het eerste beeld niet.
// 29-09 (controle-ronde): staf 140 → 141, akkoord Jarno. De fix voor de
// dubbele inplanning bij code-diensten laat de vervangerlijsten (Ziekte,
// dashboard, Openstaande diensten, alle drie in de staf-warmup) het bord
// lezen in plaats van de rauwe matrix: lokaal 139,23 → 139,75 kB, en de
// CI-runner meet een fractie zwaarder. Geen nieuwe import; de warmup start
// pas na LCP + 2 s en raakt het eerste beeld niet.
const WARMUP_BUDGET_KB = { chauffeur: 75, staf: 141 };

// Schermen waar de app op opent: hun chunk-set blijft zod-vrij (bewaker 5).
// ZOD_VRIJE_VIEWS staat in scripts/chunk-kaart-kern.mjs: de plugin die de
// chunk-kaart schrijft, leest dezelfde lijst.

// Modules die niet in de startbundel horen (bewaker 6, 29-09): ze zijn pas
// nodig na een bewuste klik of in een lui geladen scherm. De datalaag zit in
// index-*.js en één statische import volstaat om ze mee te slepen; op de CI
// stond de index daardoor op 75,09 kB (budget 75).
//  - herstel + herstelMelding: "Ongedaan maken" van een omleiding of update,
//    geladen bij het verwijderen (src/app/data/communicatie.ts);
//  - documentLink: alleen het scherm Documenten;
//  - dataUrl: alleen de uploadschermen;
//  - kaart: Leaflet en de tekenaar van de ondergrond (±83 kB), alleen Live
//    voertuigen, na het openen van dat scherm;
//  - LoginView: alleen voor wie zich aanmeldt (src/app/AanmeldScherm.tsx).
const BUITEN_STARTBUNDEL = ['src/views/LoginView.tsx', 'src/lib/herstel.ts', 'src/lib/herstelMelding.ts', 'src/lib/documentLink.ts', 'src/lib/dataUrl.ts', 'src/components/livebussen/kaart.ts'];

const dir = 'dist/assets';
if (!fs.existsSync(dir)) {
  console.error('dist/assets ontbreekt, draai eerst de build.');
  process.exit(1);
}
const bestanden = fs.readdirSync(dir);
const lees = (f) => fs.readFileSync(path.join(dir, f));
const gzipKb = (f) => zlib.gzipSync(lees(f)).length / 1024;
const bronnen = (jsNaam) => {
  const mapNaam = `${jsNaam}.map`;
  if (!bestanden.includes(mapNaam)) return null;
  return JSON.parse(lees(mapNaam).toString('utf8')).sources ?? [];
};
const fouten = [];

// --- 1. totaal ---------------------------------------------------------------
let total = 0;
const perFile = [];
for (const f of bestanden) {
  if (!f.endsWith('.js')) continue;
  // pdfjs (viewer + worker, ±510 kB gz) laadt alleen bij het openen van een
  // ritblad: lazy chunk, telt niet mee in het startbudget.
  if (/^pdf(\.worker)?[.-]/.test(f)) continue;
  // xlsx (±160 kB gz) laadt alleen bij Excel-import/-export in de
  // beheerschermen, ook lazy, telt sinds 04-09 niet meer mee.
  if (/^xlsx[.-]/.test(f)) continue;
  const size = gzipKb(f);
  total += size;
  perFile.push([f, size]);
}
const totalKb = Math.round(total);
console.log(`Bundelgrootte (gzip, JS): ${totalKb} kB, budget ${BUDGET_KB} kB`);
if (totalKb > BUDGET_KB) {
  perFile.sort((a, b) => b[1] - a[1]);
  fouten.push(`BOVEN TOTAALBUDGET (${totalKb} > ${BUDGET_KB} kB). Grootste bestanden:\n${perFile.slice(0, 8).map(([f, s]) => `  ${Math.round(s).toString().padStart(4)} kB  ${f}`).join('\n')}`);
}

// --- 2. deelbudgetten --------------------------------------------------------
const indexJs = bestanden.find((f) => /^index-[^.]+\.js$/.test(f));
if (!indexJs) {
  console.error('Geen index-*.js in dist/assets.');
  process.exit(1);
}
for (const [naam, budget] of Object.entries(DEELBUDGET_KB)) {
  const f = bestanden.find((b) => new RegExp(`^${naam}-[^.]+\\.js$`).test(b));
  if (!f) {
    fouten.push(`Chunk ${naam}-*.js ontbreekt; is de manualChunks-regel in vite.config.ts veranderd? Pas dan ook DEELBUDGET_KB aan.`);
    continue;
  }
  const kb = gzipKb(f);
  console.log(`  ${naam.padEnd(16)} ${kb.toFixed(2).padStart(6)} kB  (budget ${budget})`);
  if (kb > budget) fouten.push(`${f} is ${kb.toFixed(2)} kB gzip, budget ${budget} kB.`);
}

// --- 4. zod-vangrails (vóór 3: de kaart staat in dezelfde index) -------------
const indexBronnen = bronnen(indexJs) ?? [];
const zodIn = (lijst) => lijst.some((s) => /node_modules\/zod\//.test(s));
if (zodIn(indexBronnen)) {
  fouten.push(`zod zit in de startbundel (${indexJs}.map noemt node_modules/zod). Importeer in App/LoginView/schil alleen shared/schemas/constanten.ts (of \`import type\`), niet de schemas zelf; zie ook de treeshake-regel in vite.config.ts.`);
}
const indexCode = lees(indexJs).toString('utf8');
const statischeImports = [...indexCode.matchAll(/from"\.\/([^"]+\.js)"/g)].map((m) => m[1]);
for (const dep of new Set(statischeImports)) {
  if (zodIn(bronnen(dep) ?? [])) fouten.push(`${indexJs} importeert ${dep} statisch en die chunk bevat zod: dat laadt bij het opstarten mee.`);
}
const heeftZodConfig = bestanden.some((f) => f.endsWith('.js') && f !== indexJs && lees(f).toString('utf8').includes('jitless:!0'));
if (!heeftZodConfig) {
  fouten.push('De aanroep z.config({ jitless: true }) (shared/schemas/zod.ts) ontbreekt in alle chunks; Rollup heeft hem weggeschud. Controleer treeshake.moduleSideEffects in vite.config.ts.');
}

// --- 6. modules die buiten de startbundel blijven -----------------------------
const heeftBron = (lijst, module) => lijst.some((s) => s.replace(/\\/g, '/').endsWith(`/${module}`));
const startChunks = [indexJs, ...new Set(statischeImports)];
const alleJs = bestanden.filter((f) => f.endsWith('.js'));
for (const module of BUITEN_STARTBUNDEL) {
  const inStart = startChunks.filter((f) => heeftBron(bronnen(f) ?? [], module));
  if (inStart.length > 0) {
    fouten.push(`${module} zit in de startbundel (${inStart.join(', ')}). Die module hoort pas te laden wanneer ze nodig is: importeer ze in de datalaag, App of de schil alleen met een dynamische import(), zie BUITEN_STARTBUNDEL.`);
  } else if (!alleJs.some((f) => heeftBron(bronnen(f) ?? [], module))) {
    fouten.push(`${module} zit in geen enkele chunk; is de module hernoemd of verwijderd? Pas dan BUITEN_STARTBUNDEL aan.`);
  }
}
console.log(`  buiten start     ${BUITEN_STARTBUNDEL.map((m) => m.replace(/^src\/lib\//, '').replace(/\.tsx?$/, '')).join(', ')}`);

// --- 3. warmup-set -----------------------------------------------------------
const kaartMatch = indexCode.match(/globalThis\.__VHB_VIEW_CHUNKS__=(\{.*?\});\n/);
if (!kaartMatch) {
  fouten.push('Geen chunk-kaart (globalThis.__VHB_VIEW_CHUNKS__) achteraan index-*.js; de plugin vhb-view-chunks in vite.config.ts werkt niet meer en de warmup valt terug op import().');
} else {
  const kaart = JSON.parse(kaartMatch[1]);
  // 29-09 (controle-ronde): chauffeur-warmup 75 → 75,5, akkoord Jarno. Elke PR
  // van de ronde past apart, maar samen staat de set lokaal op ±74,8 kB en de
  // CI-runner meet ±0,35 kB zwaarder, dus main zou na de laatste merge rood
  // gaan. Groei zit in ScheduleView (de regel "gereden" met de starttijd,
  // nummer 28) en het rooster; geen nieuwe import. Zelfde stap als de
  // startbundel (75 → 75,5). Bewust hier en niet in WARMUP_BUDGET_KB zelf:
  // zes open PR's wijzigden die regel al (staf 140 → 141) en zouden anders
  // elk op main botsen. Bij de volgende budgetwijziging daar samenvoegen.
  WARMUP_BUDGET_KB.chauffeur = 75.5;
  // 03-10 (verbeterronde, punt 1 en 3): chauffeur 75,5 → 76,5 en staf
  // 141 → 142,5. Het paneel "Wacht op jouw antwoord" op het chauffeursdashboard
  // (DashboardView + ruilWachtRegels, in beide warmup-sets) weegt ±0,5 kB
  // gzip en de weekstrook op Vandaag (zeven dagen met per dag het aantal
  // punten, de dag in de URL) maakt VandaagView ±0,55 kB zwaarder; de
  // CI-runner meet ±0,5 kB zwaarder dan lokaal. Geen nieuwe import. Zelfde
  // stap en zelfde plek als de chauffeur-warmup hierboven.
  WARMUP_BUDGET_KB.chauffeur = 76.5;
  WARMUP_BUDGET_KB.staf = 142.5;
  // 08-10 (mededeling voor de chauffeurs, akkoord Jarno): chauffeur 76,5 → 77,5
  // en staf 142,5 → 143,5. De strook (MededelingStrook op Card, zonder Callout
  // en zijn vijf iconen) en de lezer (src/lib/mededeling.ts) staan op Mijn dag
  // en het dashboard, dus in beide warmup-sets: ±0,9 kB gzip samen, lokaal
  // 76,96 en 142,98. Geen nieuwe dependency; het beheerblok met het schema
  // laadt lui op Ritbladen. Budget = de meting plus ±0,5 kB voor de CI-runner.
  WARMUP_BUDGET_KB.chauffeur = 77.5;
  WARMUP_BUDGET_KB.staf = 143.5;
  // 09-10 (splitsing CapacityView stap 1, verbeterpunt 14): staf 143,5 → 144,5.
  // Het raster, de legende, het celdetail en het maandoverzicht van de
  // Maandplanning staan nu als componenten in src/components/maandplanning/
  // en krijgen hun toestand als props (zoals AppSchil bij App.tsx). Zelfde
  // chunk, geen nieuwe import, maar propnamen zijn objectsleutels die de
  // minifier niet inkort: het CapacityView-chunk groeide 10,88 → 11,60 kB gzip
  // en de staf-warmup lokaal 143,35 → 144,00. De warmup start pas na LCP + 2 s
  // en raakt het eerste beeld niet. Budget = de meting plus ±0,5 kB voor de
  // CI-runner, zelfde stap als hierboven.
  WARMUP_BUDGET_KB.staf = 144.5;
  // 09-10 (splitsing CapacityView stap 2): staf 144,5 → 145. De mobiele
  // dagweergave (datumstrip + daglijst) staat nu in DagWeergave.tsx en krijgt
  // haar gegevens en handlers als twee objecten; de sleutels daarvan kosten
  // het CapacityView-chunk 11,30 → 11,55 kB gzip en de staf-warmup lokaal
  // 144,04 → 144,32 (vlakke props gemeten: 144,28, geen verschil van belang).
  // Geen nieuwe import, zelfde chunk. De warmup start pas na LCP + 2 s en
  // raakt het eerste beeld niet. Budget = de meting plus ±0,5 kB voor de
  // CI-runner, zelfde stap als hierboven.
  WARMUP_BUDGET_KB.staf = 145;
  // 09-10 (splitsing CapacityView stap 3): staf 145 → 145,5. De toestand van
  // het celdetail, de dienstwissel en het tweewekenvenster staat nu in hooks
  // (useCelDetail, useDienstwissel, useTweewekenVenster) en CelDetailModal
  // krijgt twee objecten in plaats van 33 props. Zelfde chunk, geen nieuwe
  // import; de hooks geven objecten terug en krijgen objecten als argument,
  // en die sleutels kort de minifier niet in: het CapacityView-chunk groeide
  // 11,55 → 11,98 kB gzip en de staf-warmup lokaal 144,31 → 144,74. Lichtere
  // vorm gemeten (positionele argumenten voor de vijf hooks): 144,56, dus
  // 0,18 kB minder, maar met de ±0,5 kB van de CI-runner nog altijd boven
  // 145, en acht positionele argumenten lezen slechter; de objectvorm blijft.
  // De warmup start pas na LCP + 2 s en raakt het eerste beeld niet. Budget
  // = de meting plus ±0,5 kB voor de CI-runner, zelfde stap als hierboven.
  WARMUP_BUDGET_KB.staf = 145.5;
  // 11-10 (dagtypekalender, verbeterronde punt 1): chauffeur 77,5 → 78 en
  // staf 145,5 → 146. Geen nieuwe code in de warmup-views: shared/tijdNotatie.ts
  // (de tijdnotatie "0630" → "06:30", 0,24 kB gzip) werd een eigen gedeelde
  // chunk omdat naast de startbundel nu ook de luie dagtype-chunk ze leent
  // (ServicesView en het nieuwe scherm Dagtypekalender). Die bytes verlieten
  // de index en tellen nu in beide warmup-sets mee; VerlofBeoordeling groeide
  // 0,06 kB door de limiet per dag. Lokaal chauffeur 76,99 → 77,26 en staf
  // 144,80 → 145,27; de CI-runner meet ±0,4 kB zwaarder. Budget = de meting
  // plus ±0,7 kB, zodat de volgende kleine stap niet meteen struikelt.
  WARMUP_BUDGET_KB.chauffeur = 78;
  WARMUP_BUDGET_KB.staf = 146;
  // 11-10 (dagtypekalender deel 2, "bouw maar"): chauffeur 78 → 78,5 en staf
  // 146 → 147. Mijn dag toont het dagtype onder de dagkop (useDagtypes in
  // src/lib/dagtypes.ts, één kleine lezing, ±0,5 kB in de chauffeur-set, lokaal
  // 77,5) en het bord in de dagkop: een prop `dagtypes` op het raster en de
  // dagweergave, de markering in de legende en `dagtypeMarkering` in
  // src/lib/maandplanning.ts, ±0,4 kB in het CapacityView-chunk (staf lokaal
  // 146,0, precies op het budget). De CI-runner meet ±0,3 kB zwaarder. Geen
  // nieuwe import. Budget = de meting plus ±0,5 tot 1 kB, zelfde stap als hierboven.
  WARMUP_BUDGET_KB.chauffeur = 78.5;
  WARMUP_BUDGET_KB.staf = 147;
  // 13-10 (ritbladviewer: gedeelde worker en zelfherstel): chauffeur 78,5 → 79,
  // staf 147 → 148. De viewer wacht vóór elke lading op de opruiming van het
  // vorige document (laatDocumentLos/wachtOpOpruiming), herstart de worker
  // als de tekstlaag van elke pagina onleesbaar is en noemt het aantal
  // onleesbare pagina's in de foutgroep; dezelfde dag kwamen de bundel per
  // dag en de melding "nog geen ritbladen" erbij (#740). De viewerchunk zit
  // in beide warmups: lokaal 78 en 147, dus exact op de staf-grens, en de
  // CI-runner meet ±0,5 kB zwaarder (zo viel #740 op de bundelcheck). Geen
  // nieuwe dependency; de warmup start pas na LCP + 2 s. Budget = de meting
  // plus ±1 kB, zodat de volgende viewer-regel niet meteen weer botst.
  WARMUP_BUDGET_KB.chauffeur = 79;
  WARMUP_BUDGET_KB.staf = 148;
  // 14-10 (verbeterronde, punten 6 en 7): 79 → 79,5. Het telefoonnummer in
  // één opmaak en het citaat met typografische aanhalingstekens staan in
  // shared/tekst.ts, dat Contacten, Dienstruil en de plannerwidgets delen:
  // één chunk van 0,41 kB in beide warmups (chauffeur lokaal 78,34 → 78,78,
  // staf 146,88 → 147,31; de CI-runner meet ±0,3-0,5 kB zwaarder en zou de
  // chauffeur-grens van 79 nipt passeren). Geen nieuwe dependency; de warmup
  // start pas na LCP + 2 s. Staf blijft op 148.
  WARMUP_BUDGET_KB.chauffeur = 79.5;
  // 15-10 (snelheid, punt 3: de poort zonder omleidingen): chauffeur
  // 79,5 → 80,5 en staf 148 → 148,5. De index droeg +0,41 kB (drie
  // Geladen-vlaggen, hun laadpaden, de skelet-gate), het dashboard een
  // skeletrij en de laadstand van de omleidingentegel, Omleidingen de
  // Foutkaart met useCollectieStaat. Lokaal chauffeur 79 → 79,4 en staf
  // 147 → 147,6 (afgerond 79 en 148); de CI mat 80 en 148, op of over de
  // grens. Beide budgetten = de CI-meting plus ±0,5 kB.
  WARMUP_BUDGET_KB.chauffeur = 80.5;
  WARMUP_BUDGET_KB.staf = 148.5;
  // 15-10 (toon meer, zie BUDGET_KB): chauffeur 80,5 → 81,5 en staf
  // 148,5 → 149,5. Dienstruil (beide sets) en Omleidingen (chauffeur) tonen
  // hun historiek tien tegelijk en lenen daarvoor src/components/ToonMeer.tsx,
  // één nieuwe gedeelde chunk. Lokaal chauffeur 79,43 → 80,52 en staf
  // 147,40 → 148,36; de CI-runner meet ±0,5 kB zwaarder. Geen nieuwe
  // dependency; de warmup start pas na LCP + 2 s. Budget = de meting plus
  // ±1 kB, zelfde stap als hierboven.
  WARMUP_BUDGET_KB.chauffeur = 81.5;
  WARMUP_BUDGET_KB.staf = 149.5;
  // 15-10 (dienstruilen: venster en archief, zie BUDGET_KB): chauffeur
  // 81,5 → 82,5 en staf 149,5 → 150,5. Dienstruil zit in beide sets en haalt
  // bij het openen de eerste oudere pagina (src/lib/archief.ts, deelt een
  // chunk met RuilStatusBadge en het ruilverloop, die er al zaten). Lokaal
  // chauffeur 80,52 → 81,68 en staf 148,36 → 149,53; de CI-runner meet
  // ±0,5 kB zwaarder. Geen nieuwe dependency; de warmup start pas na
  // LCP + 2 s. Budget = de meting plus ±1 kB.
  WARMUP_BUDGET_KB.chauffeur = 82.5;
  WARMUP_BUDGET_KB.staf = 150.5;
  // 15-10 (tegenlezing van het archief, zie BUDGET_KB): chauffeur 82,5 →
  // 83,5 en staf 150,5 → 151,5. src/lib/archief.ts en Dienstruil zitten in
  // beide sets. Lokaal chauffeur 81,68 → 82,56 en staf 149,53 → 150,42; de
  // CI-runner meet ±0,5 kB zwaarder. Geen nieuwe dependency; de warmup start
  // pas na LCP + 2 s. Budget = de meting plus ±1 kB.
  WARMUP_BUDGET_KB.chauffeur = 83.5;
  WARMUP_BUDGET_KB.staf = 151.5;
  // 15-10 (toon meer, tweede ronde: gele boek, werkprestaties, documenten,
  // rooster, historiek): chauffeur 83,5 → 84 en staf 151,5 → 152. Het rooster
  // (in de warmup) leent nu ook ToonMeer voor zijn verleden. Lokaal chauffeur
  // 82,56 → 82,73 en staf 150,42 → 150,58; met de ±0,5 kB van de runner zou
  // de marge onder 0,3 kB zakken. Budget = de meting plus ±1,3 kB.
  WARMUP_BUDGET_KB.chauffeur = 84;
  WARMUP_BUDGET_KB.staf = 152;
  // 25-10 (npm audit): staf 152 → 154. De zod-patch 4.6.7 (geheugenuitputting,
  // GHSA-mrhx-c7xc-m3w5) maakt zod-vendor 1,6 kB zwaarder, en zod zit via de
  // verlof-kalender in de staf-set: lokaal staf 151 → 153. De chauffeur-set
  // blijft 83 → 84 (budget 84, ongewijzigd). Budget = de meting plus ±1 kB.
  WARMUP_BUDGET_KB.staf = 154;
  // 05-11 (controle-ronde 04-11, zes PR's samen): chauffeur 84 → 85 en staf
  // 154 → 155,5. Elke PR bleef apart binnen het budget, de combinatie niet:
  // lokaal chauffeur 83,87 en staf 154,01 (de nieuwe src/lib/verlofBezetting.ts
  // en planningTelefoon.ts in verlof-kalender en ruil-verzoeken, de
  // uurwissel-helper in de ruilregel, de Foutkaart in Dienstruil). Geen nieuwe
  // dependency; de warmup start pas na LCP + 2 s. Budget = de meting plus
  // ±1 kB; de runner meet tot ±0,5 kB zwaarder. De regel hieronder drukt sinds
  // vandaag twee decimalen, zodat "84 (budget 84)" niet meer kan misleiden.
  WARMUP_BUDGET_KB.chauffeur = 85;
  WARMUP_BUDGET_KB.staf = 155.5;
  // 11-11 (ronde 6, eerste vijf PR's samen, zie BUDGET_KB): chauffeur 85 → 86
  // en staf 155,5 → 157,5. Elke PR bleef apart binnen het budget, de combinatie
  // niet: lokaal samengevoegd chauffeur 85,04 en staf 156,38 (main 83,8 en
  // 154,28). Dienstruil zit in beide sets (de rustwaarschuwing en de grendels
  // van de desktoprij, ±0,8 kB, die een chauffeur nooit gebruikt), het
  // dashboard en het rooster in die van de chauffeur (±0,4), de
  // verlofbeoordeling in die van de staf (±1,0). De warmup start pas na
  // LCP + 2 s. Budget = de meting plus ±1 kB; de index bleef 79,50 (80,5).
  WARMUP_BUDGET_KB.chauffeur = 86;
  WARMUP_BUDGET_KB.staf = 157.5;
  // 11-11 (ronde 6, de volgende drie PR's samen, zie BUDGET_KB): staf 157,5 →
  // 158,5. De acht samen meten lokaal staf 157,10 (werkvoorraad met het doel
  // per rij, Openstaande diensten met de dag in het adres, "Kijkt ook mee" op
  // de Maandplanning); de chauffeur-set blijft 85,07 (budget 86, ongewijzigd).
  // Budget = de meting plus ±1 kB; de runner meet tot ±0,5 kB zwaarder.
  WARMUP_BUDGET_KB.staf = 158.5;
  // 13-11 (ronde 6, punt 12, zie BUDGET_KB): chauffeur 86 → 86,5. Samengevoegd
  // met main 60083e5c meet de chauffeur-set lokaal 85,89 (main 85,06): de uren
  // in de voorstelkaart en in stap 3, het zoekveld en de volgorde op de
  // telefoon, alles in de chunk van Dienstruil (geen nieuw bestand, 54). De
  // runner weegt deze set +0,04 tot +0,12 kB zwaarder (CI op 10531fce en
  // 60083e5c), dus ±86,0 in CI, zonder marge. Budget = de meting plus
  // ±0,5 kB. Staf 157,93 blijft binnen 158,5.
  WARMUP_BUDGET_KB.chauffeur = 86.5;
  // 15-11 (ronde 6, plafond voor de rest van de ronde, zie BUDGET_KB):
  // chauffeur 86,5 → 88 en staf 158,5 → 161. De runner meet op main 00a83a3f
  // 85,87 en 157,98. De warmup start pas na LCP + 2 s.
  WARMUP_BUDGET_KB.chauffeur = 88;
  WARMUP_BUDGET_KB.staf = 161;

  // --- 5. zod-vrije startschermen --------------------------------------------
  for (const view of ZOD_VRIJE_VIEWS) {
    const files = kaart[view];
    if (!files) {
      fouten.push(`Startscherm '${view}' staat niet in de chunk-kaart; is de view hernoemd? Pas dan ZOD_VRIJE_VIEWS aan.`);
      continue;
    }
    const metZod = files.map((f) => f.replace(/^.*\/assets\//, '')).filter((f) => zodIn(bronnen(f) ?? []));
    if (metZod.length > 0) {
      fouten.push(`Startscherm '${view}' sleept zod mee via ${metZod.join(', ')}. Importeer in deze view en in wat ze statisch gebruikt alleen de zod-vrije modules (shared/dashboardVoorkeuren.ts, shared/meldingSoorten.ts, shared/schemas/constanten.ts) of 'import type'.`);
    }
  }
  console.log(`  zod-vrij         ${ZOD_VRIJE_VIEWS.map((v) => v.replace('views/', '')).join(', ')}`);

  const loaders = fs.readFileSync('src/app/viewLoaders.ts', 'utf8');
  // View → pad, drift tussen het pad en de import ernaast, en WARMUP_VIEWS
  // per rol: dezelfde lezing als de plugin (scripts/chunk-kaart-kern.mjs).
  const { padPerView, drift, warmup } = leesViewLoaders(loaders);
  for (const d of drift) fouten.push(`viewLoaders.ts: view '${d.view}' noemt pad '${d.pad}' maar importeert '../${d.importPad}'.`);
  if (padPerView.size === 0) fouten.push('viewLoaders.ts: geen view(...)-regels herkend; is de notatie veranderd? Pas dan de regex in scripts/chunk-kaart-kern.mjs aan.');
  const lijst = (rol) => warmup[rol];
  // De kaart draagt precies de views die de warmup leest plus de zod-vrije
  // startschermen (20-11-2026). Meer = de plugin kon de lijst niet lezen en
  // schreef de volledige kaart (±1,7 kB gzip terug in de startbundel).
  const verwacht = kaartSleutels(loaders);
  if (!verwacht) {
    fouten.push('viewLoaders.ts: WARMUP_VIEWS of het pad van een warmup-view is niet te lezen; de plugin vhb-view-chunks schrijft dan de volledige chunk-kaart in de startbundel.');
  } else {
    const teVeel = Object.keys(kaart).filter((k) => !verwacht.has(k));
    if (teVeel.length > 0) fouten.push(`De chunk-kaart draagt ${teVeel.length} view(s) die de warmup niet leest (${teVeel.slice(0, 4).join(', ')}${teVeel.length > 4 ? ', …' : ''}); alleen WARMUP_VIEWS en de zod-vrije startschermen horen erin (scripts/chunk-kaart-kern.mjs).`);
    console.log(`  chunk-kaart      ${Object.keys(kaart).length} views (${(Buffer.byteLength(kaartMatch[1]) / 1024).toFixed(1)} kB ruw)`);
  }
  for (const rol of ['chauffeur', 'staf']) {
    const views = lijst(rol);
    if (views.length === 0) {
      fouten.push(`viewLoaders.ts: WARMUP_VIEWS.${rol} niet gevonden.`);
      continue;
    }
    const set = new Set();
    for (const v of views) {
      const pad = padPerView.get(v);
      const files = pad ? kaart[pad] : undefined;
      if (!files) {
        fouten.push(`Warmup-view '${v}' (pad ${pad ?? '?'}) staat niet in de chunk-kaart; de warmup zou hem via import() evalueren.`);
        continue;
      }
      files.forEach((f) => set.add(f.replace(/^.*\/assets\//, '')));
    }
    const kb = [...set].reduce((s, f) => s + (bestanden.includes(f) ? gzipKb(f) : 0), 0);
    console.log(`  warmup ${rol.padEnd(9)} ${kb.toFixed(2).padStart(7)} kB  (${set.size} bestanden, budget ${WARMUP_BUDGET_KB[rol]})`);
    if (kb > WARMUP_BUDGET_KB[rol]) fouten.push(`Warmup-set ${rol} is ${kb.toFixed(2)} kB gzip, budget ${WARMUP_BUDGET_KB[rol]} kB. Nieuwe zware import in een van de warmup-views (${views.join(', ')})?`);
  }
}

// --- 7. wat zonder bereik moet openen staat in de precache --------------------
// De service worker zet deze lui geladen onderdelen bij zijn installatie klaar
// (PRECACHE_EXTRA_MODULE in vite.config.ts). Valt er één uit de lijst, dan
// opent het zonder bereik pas na één opening mét bereik in dezelfde versie, en
// de mislukte import eindigt in de herlaad van lazyRetry. De e2e zonder
// service worker merkt dat niet; op 01-10 stond het scherm Filmnummers zo
// buiten de precache.
const IN_PRECACHE = [
  'src/components/BijlageViewer.tsx', 'src/views/FilmnummersView.tsx',
  // Wat bij het openen vanzelf in beeld komt (12-2026), per rol.
  'src/views/DashboardView.tsx', 'src/views/PlannerDashboardWidgets.tsx', 'src/views/MijnDagView.tsx', 'src/views/ScheduleView.tsx',
  'src/components/AanwezigheidStack.tsx', 'src/components/WerkvoorraadMenu.tsx', 'src/components/GeleBoekTegel.tsx', 'src/components/MeldingenPaneel.tsx',
  // Het venster van beide dashboards, dat pas na een klik laadt (26-12).
  'src/components/DashboardAanpassen.tsx',
  // Afmelden kan ook zonder bereik (31-12).
  'src/views/LoginView.tsx',
];
if (!fs.existsSync('dist/sw.js')) {
  fouten.push('dist/sw.js ontbreekt; de precache van de service worker is niet te controleren.');
} else {
  const lijst = fs.readFileSync('dist/sw.js', 'utf8').match(/const PRECACHE_EXTRA_RAW = '([^']*)'/)?.[1] ?? '';
  const precache = lijst.split(',').filter(Boolean).map((p) => p.replace(/^\/assets\//, ''));
  for (const module of IN_PRECACHE) {
    if (!precache.some((f) => heeftBron(bronnen(f) ?? [], module))) {
      fouten.push(`${module} staat niet in de precache van de service worker (dist/sw.js): zonder bereik opent het dan niet. Zie PRECACHE_EXTRA_MODULE in vite.config.ts.`);
    }
  }
  console.log(`  precache         ${IN_PRECACHE.map((m) => m.replace(/^.*\//, '').replace(/\.tsx?$/, '')).join(', ')} (${precache.length} bestanden)`);
}

// Bewaker 8 (31-12): de pagina zelf vraagt het aanmeldscherm op voor wie geen
// sessie heeft. Valt de meta-tag weg, dan werkt alles nog, maar komt het
// scherm op een trage verbinding een halve seconde later (vite.config.ts,
// aanmeldschermVooraf).
const vooraf = fs.readFileSync('dist/index.html', 'utf8').match(/<meta name="vhb-aanmeldscherm" content="([^"]*)"/)?.[1].split(' ') ?? [];
if (!vooraf.some((p) => heeftBron(bronnen(p.replace(/^\/assets\//, '')) ?? [], 'src/views/LoginView.tsx'))) {
  fouten.push('dist/index.html noemt het aanmeldscherm niet in de meta-tag vhb-aanmeldscherm: het komt dan later in beeld. Zie aanmeldschermVooraf in vite.config.ts.');
} else if (vooraf.length > 1) {
  // Valt zo'n hulpbestand even weg, dan laadt Safari het scherm nooit meer
  // zonder herlaad, en bij een herstellink mag er niet herladen worden.
  fouten.push(`Het aanmeldscherm hangt van meer dan één eigen bestand af (${vooraf.join(', ')}). Zet wat het deelt met andere luie schermen in een module van de startbundel, zoals src/lib/wachtwoord.ts doet via format.ts.`);
}

if (fouten.length > 0) {
  console.error(`\n${fouten.join('\n\n')}`);
  console.error('\nNieuwe dependency erbij? Check of een lichtere variant kan, of verhoog het budget hier bewust mét reden.');
  process.exit(1);
}
console.log('✓ bundelbudget: binnen alle drempels.');
