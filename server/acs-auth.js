import { createPublicKey, verify } from "node:crypto";

// Call Automation signs every webhook callback and every media WebSocket connection with an RS256 JWT for the ACS resource.
const ISSUER = "https://acscallautomation.communication.azure.com";
const KEYS_URL = `${ISSUER}/calling/keys`;
const CLOCK_SKEW_S = 60;
// An unknown key ID triggers at most one key download a minute, so forged tokens cannot make the app hammer the endpoint.
const REFRESH_MS = 60_000;

let keys = new Map();
let fetchedAt = 0;
let loading = null;

async function download() {
  const response = await fetch(KEYS_URL, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`ACS signing keys: HTTP ${response.status}`);
  const { keys: list = [] } = await response.json();
  const next = new Map();
  for (const k of list.filter((x) => x.kid && x.kty === "RSA")) {
    try {
      next.set(k.kid, createPublicKey({ key: k, format: "jwk" }));
    } catch {
      // A key that cannot be read verifies nothing.
    }
  }
  if (!next.size) throw new Error("ACS published no signing keys");
  return next;
}

// Every check waiting for the keys shares one download: as a call connects, ACS sends its CallConnected event and opens
// the call's audio stream at the same moment, and neither may be refused because the other is still downloading them.
async function signingKey(kid) {
  if (!keys.has(kid) && (loading || Date.now() - fetchedAt > REFRESH_MS)) {
    if (!loading) {
      fetchedAt = Date.now();
      loading = download()
        .then((next) => {
          keys = next;
        })
        .catch((error) => {
          // ACS was not reachable: the next call tries again a few seconds later, not a minute.
          fetchedAt = Date.now() - REFRESH_MS + 5_000;
          throw error;
        })
        .finally(() => {
          loading = null;
        });
    }
    await loading;
  }
  return keys.get(kid) ?? null;
}

/** Downloads Call Automation's signing keys ahead of the first call (at startup): no call waits for them. Returns how many. */
export async function warmAcsKeys() {
  await signingKey("(startup)");
  return keys.size;
}

const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));

/** Whether an Authorization header carries a valid Call Automation token for this ACS resource (its immutable ID). */
export async function verifyAcsToken(authorization, audience) {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  const pieces = token?.split(".") ?? [];
  if (!audience || pieces.length !== 3) return false;
  try {
    const [header, claims] = [part(pieces[0]), part(pieces[1])];
    if (header.alg !== "RS256") return false;
    const key = await signingKey(header.kid);
    if (!key || !verify("RSA-SHA256", Buffer.from(`${pieces[0]}.${pieces[1]}`), key, Buffer.from(pieces[2], "base64url"))) return false;
    const now = Date.now() / 1000;
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    return claims.iss === ISSUER && audiences.includes(audience) && Number(claims.exp) > now - CLOCK_SKEW_S && (claims.nbf === undefined || Number(claims.nbf) <= now + CLOCK_SKEW_S);
  } catch {
    return false;
  }
}
