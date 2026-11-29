import { createPublicKey, verify } from "node:crypto";

// Every activity Microsoft Teams sends through Azure Bot Service carries an RS256 JWT from the Bot Connector.
const OPENID = "https://login.botframework.com/v1/.well-known/openidconfiguration";
const ISSUER = "https://api.botframework.com";
const CLOCK_SKEW_S = 300;
// An unknown key ID triggers at most one key download a minute, so forged tokens cannot make the app hammer the endpoint.
const REFRESH_MS = 60_000;
const MAX_AGE_MS = 24 * 3_600_000;

let keys = new Map();
let fetchedAt = 0;

async function json(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`${new URL(url).host}: HTTP ${response.status}`);
  return response.json();
}

async function signingKey(kid) {
  const due = !keys.has(kid) || Date.now() - fetchedAt > MAX_AGE_MS;
  if (due && Date.now() - fetchedAt > REFRESH_MS) {
    fetchedAt = Date.now();
    const meta = await json(OPENID);
    // The key list must come from the Bot Framework itself, whatever the metadata says.
    if (new URL(meta.jwks_uri).host !== "login.botframework.com") throw new Error("Unexpected Bot Framework key location");
    const { keys: list = [] } = await json(meta.jwks_uri);
    keys = new Map(list.filter((k) => k.kid && k.kty === "RSA" && k.n && k.e).map((k) => [k.kid, { key: createPublicKey({ key: { kty: "RSA", n: k.n, e: k.e }, format: "jwk" }), endorsements: Array.isArray(k.endorsements) ? k.endorsements : null }]));
  }
  return keys.get(kid) ?? null;
}

const part = (text) => JSON.parse(Buffer.from(text, "base64url").toString("utf8"));
const trimSlash = (url) => String(url ?? "").replace(/\/+$/, "");

/**
 * Whether a request from the Bot Connector is genuine for this bot: an RS256 token signed with a Bot Framework key that
 * is endorsed for the activity's channel, issued by the Bot Framework for this bot (audience) and still valid, whose
 * serviceurl claim is the address the activity asks the bot to answer on. Returns { ok, reason }.
 */
export async function verifyBotToken(authorization, activity, botId) {
  const token = /^Bearer\s+(\S+)$/i.exec(authorization ?? "")?.[1];
  const pieces = token?.split(".") ?? [];
  const fail = (reason) => ({ ok: false, reason });
  if (!botId) return fail("no bot configured");
  if (pieces.length !== 3) return fail("no bearer token");
  try {
    const [header, claims] = [part(pieces[0]), part(pieces[1])];
    if (header.alg !== "RS256") return fail("unexpected algorithm");
    const entry = await signingKey(header.kid);
    if (!entry) return fail("unknown signing key");
    if (!verify("RSA-SHA256", Buffer.from(`${pieces[0]}.${pieces[1]}`), entry.key, Buffer.from(pieces[2], "base64url"))) return fail("bad signature");
    if (claims.iss !== ISSUER) return fail("wrong issuer");
    const audiences = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
    if (!audiences.map((a) => String(a).toLowerCase()).includes(botId)) return fail("wrong audience");
    const now = Date.now() / 1000;
    if (!(Number(claims.exp) > now - CLOCK_SKEW_S)) return fail("expired");
    if (claims.nbf !== undefined && Number(claims.nbf) > now + CLOCK_SKEW_S) return fail("not valid yet");
    if (entry.endorsements && !entry.endorsements.includes(activity?.channelId)) return fail("key not endorsed for the channel");
    if (!claims.serviceurl || trimSlash(claims.serviceurl) !== trimSlash(activity?.serviceUrl)) return fail("service URL does not match");
    return { ok: true, reason: null };
  } catch (error) {
    return fail(`unreadable token (${String(error.message).slice(0, 80)})`);
  }
}
