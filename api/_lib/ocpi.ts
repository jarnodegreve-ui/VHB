import type express from "express";
import { authenticate, requireRole, isCronAuthorized } from "./middleware.js";
import { getOcpiRegistration, logCronHeartbeat } from "./storage.js";
import type { AuthenticatedRequest } from "./types.js";
import {
  TOKEN_A, safeEqual, b64, ocpiError, ocpiEnvelope, OUR_OCPI_BASE, ocpiFetch, assertSafeOcpiUrl,
  randomToken, saveOcpiRegistration, nowIso, OUR_VERSIONS_URL, PARTY_ID, COUNTRY_CODE, OUR_BUSINESS_NAME,
  registerWithCpo, CPO_VERSIONS_URL, PUBLIC_BASE,
} from "./ocpiVerbinding.js";
import { runOcpiSync } from "./ocpiSync.js";
import { mountOcpiRapporten } from "./ocpiRapporten.js";
import { mountOcpiDashboard } from "./ocpiDashboard.js";

/**
 * OCPI 2.2.1 — eMSP/receiver-kant, read-only monitoring van ChargEye (CPO).
 *
 * Stap 1 (dit bestand): de credentials-handshake (Token A → Token C) plus de
 * OCPI-endpoints die wij zelf moeten hosten zodat de CPO ons kan ontdekken.
 * De data-sync (locations/sessions) komt in een latere stap; die leest
 * de hier opgeslagen Token C + endpoint-URL's uit ocpi_registration.
 *
 * Veldnamen volgen exact de OCPI 2.2.1-spec (Versions, Credentials modules).
 */

export { isSafeExternalHttpsUrl, assertSafeOcpiUrl } from "./ocpiVerbinding.js";
export {
  parseNextLink, type OcpiGeoLocation, type OcpiPrice, type OcpiConnector, type OcpiEvse, type OcpiLocation,
  type OcpiSession,
} from "./ocpiClient.js";
export { verbruikPerLaadpunt, type VerbruikRij } from "./ocpiVerbruik.js";

// ---- Auth voor ÓNZE gehoste OCPI-endpoints ----
// Geldig is: Token A (alleen zolang de registratie nog niet rond is) of onze
// Token B (daarna). De CPO stuurt 'Token <base64>'; we vergelijken zowel
// base64 als plain (2.1.1).
const presentedToken = (req: express.Request): string | null => {
  const m = /^Token\s+(.+)$/i.exec(String(req.headers.authorization || "").trim());
  return m ? m[1].trim() : null;
};
/** Token A is het registratie-token en vervalt na de handshake (OCPI 2.2.1,
 *  credentials-module). Voorheen bleef hij voor altijd geldig: wie hem ooit
 *  zag kon de credentials-endpoint opnieuw aanroepen en Token C/endpoints
 *  overschrijven (controle-ronde 27-08, bevinding 31). Herregistreren vanuit
 *  het portaal (uitgaand, met Token A náár de CPO) raakt dit niet: de CPO
 *  belt ons terug met Token B. Zuiver, geëxporteerd voor de tests. */
export const ocpiTokenGeldig = (
  presented: string,
  reg: { cpo_token_c?: string | null; our_token_b?: string | null } | null,
): boolean => {
  const geregistreerd = Boolean(reg?.cpo_token_c);
  const valid = [geregistreerd ? null : TOKEN_A, reg?.our_token_b].filter(Boolean) as string[];
  return valid.some((t) => safeEqual(presented, b64(t)) || safeEqual(presented, t));
};
const ocpiAuth = async (req: express.Request, res: express.Response, next: express.NextFunction) => {
  const presented = presentedToken(req);
  if (!presented) return res.status(401).json(ocpiError(2001, "Ontbrekende of ongeldige Authorization-header."));
  const reg = await getOcpiRegistration();
  if (!ocpiTokenGeldig(presented, reg)) return res.status(401).json(ocpiError(2001, "Ongeldig OCPI-token."));
  next();
};

/** Mount alle OCPI-routes op de bestaande Express-app. */
export const mountOcpiRoutes = (app: express.Express) => {
  // --- Door ons gehoste endpoints (de CPO bevraagt deze tijdens de handshake) ---

  // Versions: lijst van door ons ondersteunde OCPI-versies.
  app.get("/api/ocpi/versions", ocpiAuth, (_req, res) => {
    res.json(ocpiEnvelope([{ version: "2.2.1", url: `${OUR_OCPI_BASE}/2.2.1` }]));
  });

  // Version-details: welke modules wij hosten. Als pull-only eMSP volstaat
  // 'credentials' (we pollen zelf locations/sessions bij de CPO).
  app.get("/api/ocpi/2.2.1", ocpiAuth, (_req, res) => {
    res.json(ocpiEnvelope({
      version: "2.2.1",
      endpoints: [
        { identifier: "credentials", role: "RECEIVER", url: `${OUR_OCPI_BASE}/2.2.1/credentials` },
      ],
    }));
  });

  // Credentials-endpoint: stelt de CPO in staat óns te registreren / zijn
  // credentials naar ons te sturen. We bewaren zijn token (Token C) + endpoints
  // en antwoorden met ons eigen credentials-object (onze Token B).
  app.post("/api/ocpi/2.2.1/credentials", ocpiAuth, async (req, res) => {
    try {
      const incoming = req.body ?? {};
      const cpoToken: string | undefined = incoming?.token;
      const cpoVersionsUrl: string | undefined = incoming?.url;
      const cpoRole = Array.isArray(incoming?.roles) ? incoming.roles[0] : undefined;

      let cpoEndpoints: Array<{ identifier: string; role?: string; url: string }> = [];
      // SSRF-guard: alles wat we hier ophalen komt uit een extern
      // credentials-object, dus elke URL langs de host-allowlist — óók de
      // endpoints uit de version-details, die anders ongefilterd in
      // ocpi_registration belandden en bij elke sync opnieuw gebeld werden.
      // Faalt de guard, dan slaan we het token toch op maar halen we niets op.
      if (cpoToken && cpoVersionsUrl) {
        try {
          const versions = await ocpiFetch(assertSafeOcpiUrl(cpoVersionsUrl, "versions-URL"), cpoToken);
          const v = (versions?.data ?? []).find((x: any) => String(x.version).startsWith("2.2"));
          if (v && typeof v.url === "string") {
            const details = await ocpiFetch(assertSafeOcpiUrl(v.url, "version-details-URL"), cpoToken);
            const alle: Array<{ identifier: string; role?: string; url: string }> = details?.data?.endpoints ?? [];
            cpoEndpoints = alle.filter((e) => {
              try {
                assertSafeOcpiUrl(e.url, `sender-endpoint '${e.identifier}'`);
                return true;
              } catch (err) {
                console.error(`[ocpi] inkomend endpoint '${e.identifier}' geweigerd:`, (err as Error).message);
                return false;
              }
            });
          }
        } catch (err) {
          console.error("[ocpi] credentials-handshake: endpoints niet opgehaald:", (err as Error).message);
        }
      }

      const existing = await getOcpiRegistration();
      const ourTokenB = existing?.our_token_b ?? randomToken();
      await saveOcpiRegistration({
        our_token_b: ourTokenB,
        cpo_token_c: cpoToken ?? existing?.cpo_token_c ?? null,
        cpo_party_id: cpoRole?.party_id ?? existing?.cpo_party_id ?? null,
        cpo_country_code: cpoRole?.country_code ?? existing?.cpo_country_code ?? null,
        cpo_endpoints: cpoEndpoints.length ? cpoEndpoints : existing?.cpo_endpoints ?? null,
        ocpi_version: "2.2.1",
        registered_at: nowIso(),
      });

      res.json(ocpiEnvelope({
        token: ourTokenB,
        url: OUR_VERSIONS_URL,
        roles: [{ role: "EMSP", party_id: PARTY_ID, country_code: COUNTRY_CODE, business_details: { name: OUR_BUSINESS_NAME } }],
      }));
    } catch (err: any) {
      // Details alleen server-side: err.message kan interne paden/hosts
      // bevatten en dit endpoint is voor de tegenpartij bereikbaar.
      console.error("[ocpi] credentials verwerken mislukt:", err?.message ?? err);
      res.status(500).json(ocpiError(3000, "Credentials verwerken mislukt."));
    }
  });

  // --- Beheer: de uitgaande handshake starten (admin) ---
  app.post("/api/ocpi/register", authenticate, requireRole("admin"), async (_req: AuthenticatedRequest, res) => {
    try {
      const result = await registerWithCpo();
      res.json({ success: true, ...result });
    } catch (err: any) {
      console.error("[ocpi] registratie mislukt:", err?.message ?? err);
      res.status(502).json({ error: "OCPI-registratie is mislukt. Kijk de serverlog na." });
    }
  });

  // Beheer: huidige registratiestatus (zonder de geheime tokens prijs te geven).
  app.get("/api/ocpi/status", authenticate, requireRole("admin"), async (_req: AuthenticatedRequest, res) => {
    const reg = await getOcpiRegistration();
    res.json({
      registered: Boolean(reg?.cpo_token_c),
      ocpiVersion: reg?.ocpi_version ?? null,
      cpoPartyId: reg?.cpo_party_id ?? null,
      cpoCountryCode: reg?.cpo_country_code ?? null,
      endpoints: (reg?.cpo_endpoints ?? []).map((e) => ({ identifier: e.identifier, role: e.role ?? null })),
      registeredAt: reg?.registered_at ?? null,
      configured: Boolean(CPO_VERSIONS_URL && TOKEN_A && PUBLIC_BASE),
    });
  });

  // Beheer: handmatig synchroniseren (knop in de OCPI-kaart). Standaard alles
  // (locations + sessions); een body met één van beide op true beperkt de sync.
  app.post("/api/ocpi/sync", authenticate, requireRole("admin"), async (req: AuthenticatedRequest, res) => {
    try {
      const body = (req.body ?? {}) as { locations?: boolean; sessions?: boolean };
      const parts = (body.locations || body.sessions)
        ? { locations: Boolean(body.locations), sessions: Boolean(body.sessions) }
        : { locations: true, sessions: true };
      const summary = await runOcpiSync(parts);
      res.json({ success: summary.errors.length === 0, ...summary });
    } catch (err: any) {
      console.error("[ocpi] sync mislukt:", err?.message ?? err);
      res.status(500).json({ error: "OCPI-sync is mislukt. Kijk de serverlog na." });
    }
  });

  // Cron-route (Vercel stuurt Authorization: Bearer ${CRON_SECRET} mee).
  // ?parts=locations|sessions|all bepaalt wat er gesynct wordt, zodat
  // verschillende schema's verschillende frequenties kunnen hebben.
  app.get("/api/cron/ocpi-sync", async (req, res) => {
    if (!isCronAuthorized(req)) {
      return res.status(401).json({ error: "Niet toegestaan." });
    }
    const which = String(req.query.parts ?? "all");
    const parts = which === "all"
      ? { locations: true, sessions: true }
      : { locations: which === "locations", sessions: which === "sessions" };
    try {
      const summary = await runOcpiSync(parts);
      if (summary.errors.length) console.warn(`[cron-ocpi:${which}] ${summary.errors.length} fout(en):`, summary.errors.join(" | "));
      else {
        console.log(`[cron-ocpi:${which}] ok`, summary);
        // Heartbeat gethrotteld (max 1/uur): deze cron draait elke 2-5 min
        // en zou anders het activiteitenlog vol schrijven.
        await logCronHeartbeat("ocpi-sync", `Sync ok (${which}).`, 60);
      }
      res.json({ success: summary.errors.length === 0, ...summary });
    } catch (err: any) {
      console.error(`[cron-ocpi:${which}] mislukt:`, err?.message ?? err);
      res.status(500).json({ error: "OCPI-sync is mislukt. Kijk de serverlog na." });
    }
  });

  mountOcpiRapporten(app);
  mountOcpiDashboard(app);
};
