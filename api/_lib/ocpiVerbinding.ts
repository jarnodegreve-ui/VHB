import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { db } from "./db.js";
import type { OcpiRegistration } from "./storage.js";

// ---- Config (alles via env, nooit hardcoded) ----
const CPO_VERSIONS_URL = (process.env.OCPI_CPO_VERSIONS_URL || "").trim();
const TOKEN_A = (process.env.OCPI_TOKEN_A || "").trim();
const PARTY_ID = (process.env.OCPI_PARTY_ID || "VHB").trim().toUpperCase();
const COUNTRY_CODE = (process.env.OCPI_COUNTRY_CODE || "BE").trim().toUpperCase();
const PUBLIC_BASE = (process.env.OCPI_PUBLIC_BASE_URL || "").trim().replace(/\/+$/, "");
const OUR_OCPI_BASE = `${PUBLIC_BASE}/api/ocpi`;
const OUR_VERSIONS_URL = `${OUR_OCPI_BASE}/versions`;
const OUR_BUSINESS_NAME = (process.env.OCPI_BUSINESS_NAME || "VHB Portaal").trim();

// ---- OCPI helpers ----
// 2.2.1: het token gaat base64-gecodeerd in de Authorization-header als
// "Token <base64>". (2.1.1 gebruikte plain; we tolereren beide bij inkomende
// checks.)
const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/** Timing-veilige stringvergelijking (hasht beide kanten zodat lengte/inhoud
 *  niet via de vergelijkingsduur lekken). */
const safeEqual = (a: string, b: string): boolean => {
  const ha = createHash("sha256").update(String(a)).digest();
  const hb = createHash("sha256").update(String(b)).digest();
  return timingSafeEqual(ha, hb);
};

/** SSRF-guard voor URL's die uit een (extern) OCPI-credentials-object komen:
 *  alleen https naar een publieke host — geen loopback/link-local/private/
 *  metadata-adressen die de server naar zichzelf/interne diensten laten fetchen. */
export const isSafeExternalHttpsUrl = (raw: string): boolean => {
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:") return false;
  // IPv6-brackets ([::1] → ::1) en een trailing dot (localhost. → localhost)
  // strippen — anders zijn de checks hieronder dode code en glipt IPv6-
  // loopback/link-local of een trailing-dot-host er alsnog doorheen.
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "").replace(/\.$/, "");
  if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".internal")) return false;
  if (host === "0.0.0.0" || host === "169.254.169.254" || host === "::1" || host === "::") return false;
  if (host.startsWith("::ffff:")) return false; // IPv4-mapped IPv6 (bv. ::ffff:169.254.169.254)
  if (/^(127\.|10\.|169\.254\.|192\.168\.)/.test(host)) return false;
  if (/^172\.(1[6-9]|2\d|3[01])\./.test(host)) return false;
  if (/^(fe80:|fc00:|fd00:)/i.test(host)) return false;
  return true;
};

/** Exacte host-allowlist. Het IP-blocklistje hierboven is een vangnet, geen
 *  poort: het kent geen DNS, dus een naam als `localtest.me` (→ 127.0.0.1)
 *  glipt er doorheen. De CPO is één bekende partij, dus we vergelijken host
 *  (incl. poort) tegen de geconfigureerde versions-URL. Extra hosts —
 *  bijvoorbeeld een apart CDN voor pagination — kunnen via
 *  OCPI_ALLOWED_HOSTS (komma-gescheiden) mee. */
const allowedOcpiHosts = (): Set<string> => {
  const hosts = new Set<string>();
  try {
    const u = new URL(CPO_VERSIONS_URL);
    if (u.protocol === "https:") hosts.add(u.host.toLowerCase());
  } catch { /* geen/ongeldige config → allowlist blijft leeg */ }
  for (const extra of (process.env.OCPI_ALLOWED_HOSTS || "").split(",")) {
    const t = extra.trim().toLowerCase();
    if (t) hosts.add(t);
  }
  return hosts;
};

/** Poort voor ELKE uitgaande OCPI-URL. Van de zeven uitgaande verzoeken werden
 *  er tot nu toe twee gecontroleerd; version-details, het credentials-endpoint,
 *  de opgeslagen sender-endpoints en de `Link: rel=next`-paginatie kwamen
 *  ongefilterd uit de respons van de tegenpartij — mét Token A/B/C in de
 *  header. Gooit bewust een OcpiError zodat de sync luid faalt in plaats van
 *  stil een andere host te bellen. */
export const assertSafeOcpiUrl = (raw: string, wat: string): string => {
  if (!isSafeExternalHttpsUrl(raw)) {
    throw new OcpiError(`OCPI: ${wat} geweigerd, geen veilige publieke https-URL.`);
  }
  const allowed = allowedOcpiHosts();
  const host = new URL(raw).host.toLowerCase();
  if (allowed.size === 0) {
    throw new OcpiError(`OCPI: ${wat} geweigerd, geen toegestane hosts geconfigureerd (OCPI_CPO_VERSIONS_URL ontbreekt).`);
  }
  if (!allowed.has(host)) {
    throw new OcpiError(`OCPI: ${wat} wijst naar een niet-toegestane host (${host}).`);
  }
  return raw;
};

const authHeader = (token: string) => `Token ${b64(token)}`;

const nowIso = () => new Date().toISOString();
const ocpiEnvelope = (data: unknown, status_code = 1000, status_message = "Success") => ({
  data,
  status_code,
  status_message,
  timestamp: nowIso(),
});
const ocpiError = (status_code: number, status_message: string) => ({
  status_code,
  status_message,
  timestamp: nowIso(),
});

const randomToken = () => randomBytes(32).toString("base64url");

// ---- Opslag (service-role; ocpi_registration heeft RLS dicht) ----
const saveOcpiRegistration = async (reg: Partial<OcpiRegistration>) => {
  if (!db) throw new Error("Database niet geconfigureerd.");
  const { error } = await db.from("ocpi_registration").upsert({ id: "default", ...reg, updated_at: nowIso() });
  if (error) throw new Error(`OCPI-registratie opslaan mislukt: ${error.message}`);
};

// ---- OCPI-client (fetch wrapper) ----
class OcpiError extends Error {}

const ocpiFetch = async (url: string, token: string, init?: { method?: string; body?: unknown }) => {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 20_000);
  try {
    const res = await fetch(url, {
      method: init?.method ?? "GET",
      headers: {
        Authorization: authHeader(token),
        Accept: "application/json",
        ...(init?.body !== undefined ? { "Content-Type": "application/json" } : {}),
      },
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
      // Geen redirects volgen: een 302 naar een andere host zou het token
      // buiten de allowlist brengen. Een 3xx komt zo als gewone (niet-ok)
      // respons terug en faalt hieronder.
      redirect: "manual",
      signal: controller.signal,
    });
    const text = await res.text();
    let json: any = null;
    try { json = text ? JSON.parse(text) : null; } catch { /* niet-JSON */ }
    if (!res.ok) {
      // De respons-body NIET teruggeven aan de aanroeper: bij een SSRF-poging
      // zou dat de eerste 200 bytes van een intern antwoord uitlekken via
      // summary.errors. Server-side loggen volstaat.
      console.error(`[ocpi] HTTP ${res.status} bij ${url}: ${text.slice(0, 200)}`);
      throw new OcpiError(`OCPI HTTP ${res.status} bij ${new URL(url).host}.`);
    }
    if (json && typeof json.status_code === "number" && json.status_code !== 1000) {
      throw new OcpiError(`OCPI status ${json.status_code} (${json.status_message ?? "?"}) bij ${url}`);
    }
    return json;
  } finally {
    clearTimeout(timer);
  }
};

/**
 * Voer de uitgaande credentials-handshake uit tegen ChargEye met Token A en
 * sla het resultaat (Token C + endpoints) op. Idempotent: opnieuw draaien
 * registreert opnieuw en overschrijft de opgeslagen rij.
 */
const registerWithCpo = async (): Promise<{ version: string; cpoPartyId: string | null; endpoints: number }> => {
  if (!CPO_VERSIONS_URL) throw new Error("OCPI_CPO_VERSIONS_URL ontbreekt in de omgeving.");
  if (!TOKEN_A) throw new Error("OCPI_TOKEN_A ontbreekt in de omgeving.");
  if (!PUBLIC_BASE) throw new Error("OCPI_PUBLIC_BASE_URL ontbreekt (nodig zodat de CPO ons kan bereiken).");

  // 1) Versions ophalen met Token A → kies 2.2.1 (val terug op 2.2.x).
  const versions = await ocpiFetch(CPO_VERSIONS_URL, TOKEN_A);
  const versionList: Array<{ version: string; url: string }> = versions?.data ?? [];
  const chosen = versionList.find((v) => v.version === "2.2.1")
    ?? versionList.find((v) => String(v.version).startsWith("2.2"));
  if (!chosen) throw new Error(`ChargEye biedt geen OCPI 2.2.x aan (gevonden: ${versionList.map((v) => v.version).join(", ") || "geen"}).`);

  // 2) Version-details ophalen → credentials-endpoint zoeken. De URL komt uit
  //    de versions-respons van de CPO, dus langs de allowlist.
  const detailsA = await ocpiFetch(assertSafeOcpiUrl(chosen.url, "version-details-URL"), TOKEN_A);
  const endpointsA: Array<{ identifier: string; role?: string; url: string }> = detailsA?.data?.endpoints ?? [];
  const credEndpoint = endpointsA.find((e) => e.identifier === "credentials");
  if (!credEndpoint) throw new Error("Geen 'credentials'-endpoint in ChargEye's version-details.");

  // 3) Onze credentials POST'en met Token A. Wij genereren Token B (waarmee de
  //    CPO óns mag bellen). 2.2.1 credentials-object: token, url, roles[].
  const ourTokenB = randomToken();
  // BELANGRIJK: Token B eerst opslaan. Tijdens de POST hieronder haalt de CPO
  // synchroon ónze versions/version-details op, geauthenticeerd met deze Token B.
  // Staat hij nog niet in de DB, dan geeft ocpiAuth 401 en meldt de CPO
  // "unable to reach versions endpoint" (OCPI-status 3001).
  await saveOcpiRegistration({ our_token_b: ourTokenB, ocpi_version: chosen.version });
  const ourCredentials = {
    token: ourTokenB,
    url: OUR_VERSIONS_URL,
    roles: [
      {
        role: "EMSP",
        party_id: PARTY_ID,
        country_code: COUNTRY_CODE,
        business_details: { name: OUR_BUSINESS_NAME },
      },
    ],
  };
  // Deze POST draagt zowel Token A (header) als ons verse Token B (body) — de
  // gevoeligste uitgaande call van de hele handshake.
  const credResp = await ocpiFetch(
    assertSafeOcpiUrl(credEndpoint.url, "credentials-endpoint"),
    TOKEN_A,
    { method: "POST", body: ourCredentials },
  );
  const cpoCreds = credResp?.data;
  const tokenC: string | undefined = cpoCreds?.token;
  if (!tokenC) throw new Error("ChargEye gaf geen Token C terug in de credentials-respons.");
  const cpoRole = Array.isArray(cpoCreds?.roles) ? cpoCreds.roles[0] : undefined;

  // 4) Met Token C de definitieve endpoints ophalen (Sender: locations/sessions).
  const detailsC = await ocpiFetch(assertSafeOcpiUrl(chosen.url, "version-details-URL"), tokenC);
  const alleEndpoints: Array<{ identifier: string; role?: string; url: string }> = detailsC?.data?.endpoints ?? [];
  // Al bij het opslaan filteren: anders blijven onveilige URL's in
  // ocpi_registration staan en worden ze bij élke latere sync opnieuw gebeld.
  const cpoEndpoints = alleEndpoints.filter((e) => {
    try {
      assertSafeOcpiUrl(e.url, `sender-endpoint '${e.identifier}'`);
      return true;
    } catch (err) {
      console.error(`[ocpi] endpoint '${e.identifier}' geweigerd:`, (err as Error).message);
      return false;
    }
  });

  // 5) Opslaan.
  await saveOcpiRegistration({
    our_token_b: ourTokenB,
    cpo_token_c: tokenC,
    cpo_party_id: cpoRole?.party_id ?? null,
    cpo_country_code: cpoRole?.country_code ?? null,
    cpo_endpoints: cpoEndpoints,
    ocpi_version: chosen.version,
    registered_at: nowIso(),
  });

  return { version: chosen.version, cpoPartyId: cpoRole?.party_id ?? null, endpoints: cpoEndpoints.length };
};

export {
  authHeader, OcpiError, nowIso, TOKEN_A, safeEqual, b64, ocpiError, ocpiEnvelope, OUR_OCPI_BASE, ocpiFetch,
  randomToken, saveOcpiRegistration, OUR_VERSIONS_URL, PARTY_ID, COUNTRY_CODE, OUR_BUSINESS_NAME,
  registerWithCpo, CPO_VERSIONS_URL, PUBLIC_BASE,
};
