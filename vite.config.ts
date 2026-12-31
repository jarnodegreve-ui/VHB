import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import fs from 'fs';
import path from 'path';
import {defineConfig, loadEnv} from 'vite';
import { beperkKaart, kaartSleutels } from './scripts/chunk-kaart-kern.mjs';

// Build-info voor de versie-indicator in Systeem-status. Vercel injecteert de
// commit-SHA; lokaal blijft die leeg. builtAt = tijdstip van de build.
const pkg = JSON.parse(fs.readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8'));
const BUILD_INFO = {
  version: String(pkg.version ?? '0.0.0'),
  sha: (process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7),
  builtAt: new Date().toISOString(),
};

// Lazy chunks die de service worker bij installatie mee moet precachen:
// pdfjs-viewer (pdf-*.js) + worker (pdf.worker.min-*.js — de `?worker`-
// wrapper-chunk én het echte worker-script, dat als asset geëmitteerd wordt).
// Zelfde patroon als scripts/check-bundle-size.mjs, maar op de build-output
// i.p.v. de map, en zonder de .map-bestanden. xlsx blijft bewust buiten de
// precache (zie public/sw.js).
const PRECACHE_EXTRA_PATROON = /^assets\/pdf(\.worker)?[.-][^/]*\.js$/;
// De viewer voor bijlagen van omleidingen en updates (29-09) laadt lui en zit
// in geen enkele warmup. Zonder precache stond hij na een deploy pas in de
// cache na één opening met bereik, terwijl de bijlage zelf al op het toestel
// stond (cache 'vhb-bijlagen-v1'): zonder bereik opende ze dan niet. De chunk
// gaat daarom mee, met alles wat hij statisch importeert; wat de shell al
// laadt filtert de service worker er zelf uit (precacheShell).
// Filmnummers (01-10) om dezelfde reden: het scherm is er juist voor onderweg
// en zit in geen warmup. Zonder precache opende het zonder bereik alleen als
// het in deze versie al eens mét bereik geopend was, en de mislukte import
// eindigde in de herlaad van lazyRetry, die zonder bereik de hele app wegnam.
// Het importvenster van de admin (eigen chunk) gaat niet mee.
// Wat bij het openen vanzelf in beeld komt, voor elke rol (12-2026): het
// startscherm, Mijn dag, het rooster, en de luie stukken van de bovenbalk en
// het dashboard. Bij een nieuwe versie gaat de vorige weg zodra het portaal
// opnieuw opent, en tot de warmup liep stond er zonder bereik dan niets. Een
// stuk van de bovenbalk dat ontbreekt, neemt zelfs het hele portaal mee. Het
// paneel van de bel gaat om die reden ook mee.
// Het aanmeldscherm (31-12): wie aangemeld is, haalt het nooit op, maar moet
// zich ook zonder bereik kunnen afmelden.
// scripts/check-bundle-size.mjs (bewaker 7) faalt als er een uit de precache
// verdwijnt.
const PRECACHE_EXTRA_MODULE = /\/src\/(components\/(BijlageViewer|AanwezigheidStack|DashboardAanpassen|GeleBoekTegel|MeldingenPaneel|WerkvoorraadMenu)|views\/(FilmnummersView|DashboardView|LoginView|MijnDagView|PlannerDashboardWidgets|ScheduleView))\.tsx$/;

// Stempelt bij elke build twee placeholders in public/sw.js:
//  - __VHB_BUILD_ID__ → commit-SHA (Vercel) of buildtijd (lokaal), als
//    cache-naam. Zo wijzigt sw.js bij élke deploy en pikt een standalone PWA
//    de nieuwe versie vanzelf op — de handmatige CACHE_NAME-bump werd
//    structureel vergeten (14 releases lang).
//  - __VHB_PRECACHE_EXTRA__ → komma-gescheiden paden van de lazy pdf-chunks,
//    zodat "Ritblad van vandaag" ook offline werkt zonder eerst één keer
//    online geopend te zijn (bevinding 15, controle-ronde 05-09), plus de
//    viewer voor bijlagen en het scherm Filmnummers met hun statische imports
//    (PRECACHE_EXTRA_MODULE).
const stampServiceWorker = () => {
  let precacheExtra: string[] = [];
  return {
    name: 'vhb-stamp-sw',
    generateBundle(_opties: unknown, bundle: Record<string, unknown>) {
      const chunks = bundle as Record<string, { type?: string; moduleIds?: string[]; imports?: string[] }>;
      const extra = new Set(Object.keys(bundle).filter((naam) => PRECACHE_EXTRA_PATROON.test(naam)));
      const metImports = (naam: string) => {
        if (extra.has(naam)) return;
        extra.add(naam);
        for (const dep of chunks[naam]?.imports ?? []) metImports(dep);
      };
      // Op de modules in de chunk, niet op `facadeModuleId`: die is null zodra
      // een andere chunk iets uit deze chunk importeert (het importvenster van
      // de filmnummers leest uit de chunk van het scherm), en dan viel het
      // scherm stil uit de precache.
      for (const [naam, chunk] of Object.entries(chunks)) {
        if (chunk.type === 'chunk' && (chunk.moduleIds ?? []).some((id) => PRECACHE_EXTRA_MODULE.test(id.replace(/\\/g, '/')))) metImports(naam);
      }
      precacheExtra = [...extra].sort().map((naam) => `/${naam}`);
    },
    closeBundle() {
      const swPath = path.resolve(__dirname, 'dist/sw.js');
      if (!fs.existsSync(swPath)) return;
      const id = BUILD_INFO.sha || BUILD_INFO.builtAt.replace(/[-:TZ.]/g, '').slice(0, 12);
      fs.writeFileSync(
        swPath,
        fs.readFileSync(swPath, 'utf-8')
          .replaceAll('__VHB_BUILD_ID__', id)
          .replaceAll('__VHB_PRECACHE_EXTRA__', precacheExtra.join(',')),
      );
    },
  };
};

// Preconnect naar Supabase (prestatiebudget 09-2026): de eerste call na het
// laden (sessie ophalen / inloggen) hoeft dan geen DNS + TLS-handshake meer af
// te wachten. De URL is at build time bekend (VITE_SUPABASE_URL), dus de tag
// wordt hier ingebakken i.p.v. in index.html gehardcodeerd — een ander
// project (staging) krijgt vanzelf zijn eigen origin. Alleen voor https:
// de dummy-localhost-URL van e2e/Lighthouse krijgt niets. `crossorigin`
// omdat supabase-js met fetch (CORS, zonder cookies) praat: alleen een
// anonieme preconnect wordt daarvoor hergebruikt.
const preconnectSupabase = (supabaseUrl: string) => ({
  name: 'vhb-preconnect-supabase',
  transformIndexHtml() {
    let origin = '';
    try { origin = new URL(supabaseUrl).origin; } catch { return []; }
    if (!origin.startsWith('https://')) return [];
    return [{ tag: 'link', attrs: { rel: 'preconnect', href: origin, crossorigin: '' }, injectTo: 'head' as const }];
  },
});

// Het aanmeldscherm is een eigen stuk (31-12-2026). Pas ontdekt in de bundel
// kwam het op een trage verbinding een halve seconde later in beeld. Deze
// plugin zet daarom de bestandsnamen in een meta-tag, en het bootscript in
// index.html vraagt ze op voor wie geen sessie heeft. Niet als gewone preload:
// dan haalt ook wie al aangemeld is het op. Niet in het script zelf: zijn hash
// staat vast in de CSP (vercel.json, src/csp.test.ts). Bovenaan de head, want
// het script leest de tag meteen.
const aanmeldschermVooraf = () => ({
  name: 'vhb-aanmeldscherm-vooraf',
  transformIndexHtml: {
    order: 'post' as const,
    handler(_html: string, ctx: { bundle?: Record<string, unknown> }) {
      const chunks = (ctx.bundle ?? {}) as Record<string, { isEntry?: boolean; moduleIds?: string[]; imports?: string[] }>;
      const metImports = (naam: string | undefined, doel: Set<string>) => {
        if (!naam || doel.has(naam)) return doel;
        doel.add(naam);
        for (const dep of chunks[naam]?.imports ?? []) metImports(dep, doel);
        return doel;
      };
      const namen = Object.keys(chunks);
      const schil = metImports(namen.find((n) => chunks[n].isEntry), new Set());
      const login = metImports(namen.find((n) => chunks[n].moduleIds?.some((id) => /\/src\/views\/LoginView\.tsx$/.test(id.replace(/\\/g, '/')))), new Set());
      const paden = [...login].filter((n) => !schil.has(n)).map((n) => `/${n}`);
      if (paden.length === 0) return [];
      return [{ tag: 'meta', attrs: { name: 'vhb-aanmeldscherm', content: paden.join(' ') }, injectTo: 'head-prepend' as const }];
    },
  },
});

// Chunk-kaart voor de stille warmup (punt 18, 14-09). De warmup in App.tsx
// haalde zes views met `import()` op en dat evalueert ze meteen: 75 kB
// brotli / >250 kB JS aan werk op de hoofdthread binnen het meetvenster van
// Lighthouse (TBT 575-1037 ms op /mijn-dag sinds 12-09; zonder warmup
// 0,85 / LCP 3,9 s, met 0,81 / 4,5 s). Alleen downloaden (`<link
// rel="prefetch">`) kost geen hoofdthread, maar daarvoor moet de app de URL
// van een view-chunk kennen en die geeft Vite niet prijs. Deze plugin
// schrijft na het bundelen één regel achteraan index-*.js:
//   globalThis.__VHB_VIEW_CHUNKS__ = { 'views/MijnDagView': ['/assets/…'], … }
// per view (sleutel = bronbestand t.o.v. src/, zonder extensie) de chunk
// zelf plus alles wat hij statisch importeert en wat de schil nog niet
// geladen heeft. viewLoaders.ts leest de kaart; ontbreekt hij (dev), dan
// valt de warmup terug op `import()`. Alleen de views die de warmup leest
// (WARMUP_VIEWS) en de zod-vrije startschermen staan erin (20-11-2026,
// scripts/chunk-kaart-kern.mjs): met elke view erbij woog de kaart ±1,7 kB
// gzip in de startbundel, en elke nieuwe gedeelde chunk maakte haar zwaarder.
// Is de lijst niet te lezen, dan de volledige kaart (de warmup valt nooit op
// evalueren terug) en faalt check-bundle-size. Achteraan toevoegen, vóór een eventuele
// sourceMappingURL-regel, houdt de sourcemap kloppend: er schuift geen
// bestaande regel op. Zelfde moment als Vite's eigen preload-kaart
// (generateBundle), dus de hashes zijn dan al definitief en de kaart beweegt
// mee met de chunks die hij benoemt.
const viewChunkKaart = () => {
  let base = '/';
  return {
    name: 'vhb-view-chunks',
    enforce: 'post' as const,
    configResolved(config: { base: string }) {
      base = config.base || '/';
    },
    generateBundle(_opties: unknown, bundle: Record<string, any>) {
      const chunks = Object.values(bundle).filter((c) => c && c.type === 'chunk');
      const entry = chunks.find((c) => c.isEntry);
      if (!entry) return;
      const perNaam = new Map<string, any>(chunks.map((c) => [c.fileName, c]));
      // Alles wat de schil zelf al (statisch, transitief) binnenhaalt.
      const alGeladen = new Set<string>();
      const loopStatisch = (naam: string, doel: Set<string>) => {
        if (doel.has(naam)) return;
        doel.add(naam);
        for (const dep of perNaam.get(naam)?.imports ?? []) loopStatisch(dep, doel);
      };
      loopStatisch(entry.fileName, alGeladen);
      const srcDir = path.resolve(__dirname, 'src');
      const kaart: Record<string, string[]> = {};
      for (const naam of entry.dynamicImports as string[]) {
        const chunk = perNaam.get(naam);
        if (!chunk?.facadeModuleId) continue;
        const sleutel = path.relative(srcDir, chunk.facadeModuleId).replace(/\\/g, '/').replace(/\.[cm]?[jt]sx?$/, '');
        if (!sleutel.startsWith('views/')) continue;
        const nodig = new Set<string>();
        loopStatisch(naam, nodig);
        kaart[sleutel] = [...nodig].filter((f) => !alGeladen.has(f)).map((f) => `${base}${f}`);
      }
      let sleutels: Set<string> | null = null;
      try {
        sleutels = kaartSleutels(fs.readFileSync(path.resolve(srcDir, 'app/viewLoaders.ts'), 'utf8'));
      } catch {
        sleutels = null;
      }
      const regel = `globalThis.__VHB_VIEW_CHUNKS__=${JSON.stringify(beperkKaart(kaart, sleutels))};`;
      const code: string = entry.code;
      const staart = code.match(/\n\/\/# sourceMappingURL=[^\n]*\n?$/);
      entry.code = staart && staart.index !== undefined
        ? `${code.slice(0, staart.index)}\n${regel}${code.slice(staart.index)}`
        : `${code}\n${regel}\n`;
    },
  };
};

export default defineConfig(({ mode }) => {
  // .env-bestanden én process.env (Vercel/CI zetten de variabele direct).
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const supabaseUrl = process.env.VITE_SUPABASE_URL ?? env.VITE_SUPABASE_URL ?? '';
  return {
    plugins: [react(), tailwindcss(), stampServiceWorker(), preconnectSupabase(supabaseUrl), aanmeldschermVooraf(), viewChunkKaart()],
    define: {
      __BUILD_INFO__: JSON.stringify(BUILD_INFO),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    // De pdfjs-worker (`?worker`) is een aparte Rollup-build die
    // build.rollupOptions niet erft — zonder dit droeg zijn map (2,5 MB) als
    // enige nog de volledige brontekst mee.
    worker: {
      rollupOptions: { output: { sourcemapExcludeSources: true } },
    },
    build: {
      // Sourcemaps mee-deployen: de foutendigest vertaalt geminifieerde
      // stack-posities terug naar src/-bestanden (api/_lib/symbolicate.ts). Die
      // heeft alleen de mappings + bronpaden nodig, niet de brontekst — dus
      // zonder `sourcesContent` (sourcemapExcludeSources hieronder): de maps
      // worden een fractie zo groot en er gaat geen kopie van de volledige
      // broncode publiek mee met elke deploy (controle 05-09, nr. 32; de
      // repo is publiek, maar env-afhankelijke build-paden en toekomstige
      // private code horen niet via dist/ te lekken). .map-bestanden tellen
      // niet mee in scripts/check-bundle-size.mjs (die telt alleen .js).
      // Lever de .map-bestanden nog steeds naast de JS voor symbolicate.ts.
      // Zonder de automatische verwijzing per bestand is de bundel kleiner.
      // In DevTools kan je de kaart nog handmatig koppelen via de .js.map-URL.
      sourcemap: 'hidden',
      // Enige chunk boven de standaard-500kB is xlsx (~500 kB min.) — die is
      // al lazy (alleen geladen bij een Excel-import in Beheer) en zit vast
      // op de SheetJS-CDN-versie. De échte bewaker is de CI-gzip-budgetcheck
      // (scripts/check-bundle-size.mjs, 600 kB); deze limiet dempt alleen de
      // vaste build-warning zonder nieuwe uitschieters te verstoppen.
      chunkSizeWarningLimit: 520,
      rollupOptions: {
        // zod uit de startbundel (punt 18, 14-09). De schil bereikt zod
        // statisch via app/data/kern.ts → lib/valideer.ts, dat `valideer` uit
        // shared/schemas/basis.ts her-exporteert. De schil gebruikt die export
        // niet en Rollup schudt hem weg, maar shared/schemas/zod.ts heeft een
        // top-level neveneffect (`z.config({ jitless: true })`), en dát hield
        // Rollup vast in index-*.js, samen met de zod-kern die ervoor nodig is.
        // Hier zeggen we: basis.ts (zelf alleen declaraties) telt pas mee als
        // iets een export ervan gebruikt. In de schil is dat niet zo, dus
        // Rollup volgt zijn imports daar niet en zod.ts valt weg; in de lazy
        // beheerchunks wél, en dan markeert Rollup basis als uitgevoerd en
        // neemt hij zod.ts mét `z.config` mee (default side effects). Bewust
        // niet de vlag op zod.ts zelf: dan schudt Rollup de `z.config`-aanroep
        // overal weg (gezien 14-09) en komen de CSP-eval-meldingen terug.
        // scripts/check-bundle-size.mjs bewaakt via de sourcemap dat
        // node_modules/zod niet terugkeert in de startbundel, en dat de
        // `z.config`-aanroep in een lazy chunk blijft staan.
        treeshake: {
          moduleSideEffects: (id) => !/\/shared\/schemas\/basis\.ts$/.test(id),
        },
        output: {
          // Maps zonder brontekst — zie het commentaar bij `sourcemap`.
          sourcemapExcludeSources: true,
          manualChunks(id) {
            if (!id.includes('node_modules')) return;
            // zod in een eigen chunk (punt 18, 14-09): één bestand dat alle
            // beheerschermen delen en dat de schil niet laadt (zie treeshake
            // hierboven). Bewust NIET ook shared/schemas/* in een manual
            // chunk: Rollup trekt alle statische afhankelijkheden van een
            // manual chunk mee, dus constanten.ts (zod-vrij, gebruikt door de
            // login en de schil) belandde erin en de schil importeerde de
            // chunk mét zod-vendor weer statisch (gezien 14-09). Rollup
            // plaatst de schema's zelf prima: elk bij zijn scherm, basis.ts +
            // zod.ts in een gedeelde chunk.
            if (/node_modules\/zod\//.test(id)) {
              return 'zod-vendor';
            }
            // Volgorde is betekenisvol: 'lucide-react' bevat de substring
            // 'react', dus de brede react-check hieronder zou hem anders
            // eerst afvangen.
            //
            // De map-vendor-regel is weg samen met de kaart-stack zelf
            // (controle-ronde #7): mapCoordinates bestond live niet, werd
            // nergens geschreven en had geen invoerveld, dus DiversionMap
            // rendeerde nooit — de chunk werd nooit geladen.
            // ui-vendor levert BEWUST geen uitstel-winst: lucide en motion
            // worden rechtstreeks geïmporteerd door App.tsx en BottomNav, dus
            // ze zitten hoe dan ook in het kritieke pad. Het afsplitsen is er
            // voor caching (deze bundel wijzigt zelden, de app-code elke
            // deploy) en parallelle download — niet voor minder bytes op de
            // eerste render. Wie hier ooit denkt "waarom zit lucide nog in de
            // startbundel?": dat is dit. Echt uitstellen vraagt per-icoon lazy
            // imports door de hele app; bewust niet gedaan.
            if (id.includes('lucide-react') || id.includes('motion') || id.includes('clsx') || id.includes('tailwind-merge')) {
              return 'ui-vendor';
            }
            if (id.includes('react') || id.includes('scheduler')) {
              return 'react-vendor';
            }
            if (id.includes('@supabase')) {
              return 'supabase-vendor';
            }
          },
        },
      },
    },
  };
});
