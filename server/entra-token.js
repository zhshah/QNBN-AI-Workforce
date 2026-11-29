import { createPublicKey, verify } from "node:crypto";

// Microsoft Entra ID access tokens for the app's own API: the person behind a call from Microsoft 365 Copilot (Entra
// SSO), Copilot Studio (OAuth 2.0) or any client that signs people in. RS256, v1 and v2, from the organisations the app
// allows: its own tenant and others where Microsoft 365 Copilot is licensed (COPILOT_ENTRA_ALLOWED_TENANTS).
const CLOCK_SKEW_S = 300;
// An unknown key ID triggers at most one key download a minute, so forged tokens cannot make the app hammer Entra.
const REFRESH_MS = 60_000;
const MAX_AGE_MS = 24 * 3_600_000;
const KEY_HOST = "login.microsoftonline.com";
// Microsoft Entra signs every organisation's tokens with the same keys: the common (multitenant) key sets, v2.0 and v1.
const KEY_SETS = [`https://${KEY_HOST}/common/discovery/v2.0/keys`, `https://${KEY_HOST}/common/discovery/keys`];
const GUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const cache = { keys: new Map(), fetchedAt: 0, loading: null };
const lower = (value) => String(value ?? "").trim().toLowerCase();
const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
// A claim as a log line may show it: short and printable (the token itself is never shown).
const shown = (value) => String(Array.isArray(value) ? value.join(" ") : (value ?? "none")).replace(/[^\w.:/@ -]/g, "?").slice(0, 120);
const at = (seconds) => new Date(Number(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${new URL(url).host}: HTTP ${response.status}`);
  return response.json();
}

async function download() {
  const sets = await Promise.allSettled(KEY_SETS.map((url) => json(url)));
  const keys = new Map();
  for (const set of sets.filter((s) => s.status === "fulfilled")) {
    for (const k of set.value?.keys ?? []) {
      if (!k.kid || k.kty !== "RSA" || !k.n || !k.e || keys.has(k.kid)) continue;
      try {
        keys.set(k.kid, createPublicKey({ key: { kty: "RSA", n: k.n, e: k.e }, format: "jwk" }));
      } catch {
        // A key that cannot be read verifies nothing.
      }
    }
  }
  if (!keys.size) throw new Error(sets.find((s) => s.status === "rejected")?.reason?.message ?? "Microsoft Entra published no signing keys");
  return keys;
}

async function signingKey(kid) {
  const due = !cache.keys.has(kid) || Date.now() - cache.fetchedAt > MAX_AGE_MS;
  if (due && (cache.loading || Date.now() - cache.fetchedAt > REFRESH_MS)) {
    if (!cache.loading) {
      cache.fetchedAt = Date.now();
      cache.loading = download()
        .then((keys) => {
          cache.keys = keys;
        })
        .finally(() => {
          cache.loading = null;
        });
    }
    await cache.loading;
  }
  return cache.keys.get(kid) ?? null;
}

/** A compact JWT (three base64url parts): worth checking as an Entra token, unlike a connector key. */
export const looksLikeJwt = (token) => /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(String(token ?? ""));

/**
 * Whether `token` is a person's Microsoft Entra ID access token for this app: from one of the allowed organisations
 * (`tenants`), issued by that organisation's own v1 or v2 issuer, for one of `audiences`, still valid, signed with
 * Microsoft Entra's keys, and delegated (a person signed in, with scopes), not an application's own token. `scope` and
 * `clients` (the apps allowed to ask for it) narrow it further when set.
 * Returns { ok, claims: { oid, tid, upn, name, scp, client } }, or { ok: false, reason, detail }: what was wrong, and
 * what the token said about it (never the token).
 */
export async function verifyEntraToken(token, { tenants = [], audiences = [], scope = null, clients = [] }) {
  const fail = (reason, detail = null) => ({ ok: false, reason, detail });
  const pieces = String(token ?? "").split(".");
  if (pieces.length !== 3) return fail("not a token");
  const allowed = new Set(tenants.map(lower).filter(Boolean));
  if (!allowed.size || !audiences.length) return fail("Microsoft Entra ID sign-in is not set up");
  try {
    const [header, claims] = [part(pieces[0]), part(pieces[1])];
    if (header.alg !== "RS256") return fail("unexpected algorithm", `alg ${shown(header.alg)}`);
    const tid = lower(claims.tid);
    if (!GUID.test(tid)) return fail("no organisation in the token", `tid ${shown(claims.tid)}`);
    if (!allowed.has(tid)) return fail("another organisation", `tenant ${tid} is not allowed in Admin › Copilot & MCP sign-in`);
    // Issued by that organisation itself (v2.0 or v1 issuer), never by another one for it.
    if (![`https://${KEY_HOST}/${tid}/v2.0`, `https://sts.windows.net/${tid}/`].includes(claims.iss)) return fail("wrong issuer", `iss ${shown(claims.iss)} for tenant ${tid}`);
    const accepted = new Set(audiences.map(lower));
    const aud = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!aud.some((a) => accepted.has(lower(a)))) return fail("wrong audience", `aud ${shown(aud)}; accepted ${[...accepted].join(", ")}`);
    const now = Date.now() / 1000;
    if (!Number.isFinite(Number(claims.exp))) return fail("expired", "no expiry in the token");
    if (!(Number(claims.exp) > now - CLOCK_SKEW_S)) return fail("expired", `exp ${at(claims.exp)}, ${Math.round((now - Number(claims.exp)) / 60)} min ago`);
    if (claims.nbf !== undefined && Number(claims.nbf) > now + CLOCK_SKEW_S) return fail("not valid yet", `nbf ${at(claims.nbf)}`);
    let key = null;
    try {
      key = header.kid ? await signingKey(String(header.kid)) : null;
    } catch (error) {
      return fail("Microsoft Entra's signing keys could not be read", shown(error.message));
    }
    if (!key) return fail("unknown signing key", `kid ${shown(header.kid)}`);
    if (!verify("RSA-SHA256", Buffer.from(`${pieces[0]}.${pieces[1]}`), key, Buffer.from(pieces[2], "base64url"))) return fail("bad signature");
    if (typeof claims.scp !== "string" || !claims.oid) return fail("not a person's token (an application's own token)");
    if (scope && !claims.scp.split(" ").includes(scope)) return fail(`missing the ${scope} scope`, `scp ${shown(claims.scp)}`);
    const client = lower(claims.azp ?? claims.appid);
    if (clients.length && !clients.map(lower).includes(client)) return fail("the app that asked for the token is not allowed", `client ${shown(client)}`);
    return { ok: true, claims: { oid: lower(claims.oid), tid, upn: claims.upn ?? claims.preferred_username ?? claims.unique_name ?? null, name: claims.name ?? null, scp: claims.scp, client } };
  } catch (error) {
    return fail("unreadable token", shown(String(error.message).slice(0, 80)));
  }
}
