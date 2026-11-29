import express from "express";
import { randomBytes } from "node:crypto";
import { config } from "../config.js";
import { branding } from "../branding.js";
import { cases } from "../cases.js";
import { partyPage } from "../party-page.js";
import { TOKEN } from "../party-links.js";

/**
 * A party's update link (server/cases.js): a customer, partner or supplier opens the page from a request's message and
 * says where it stands, without signing in. The link's token proves them (one party of one case, stored hashed, until it
 * expires or is revoked). The page is server-rendered under its own nonce (server/party-page.js) and posts back to the
 * same address from the same origin, at most a few times a minute per link and per address; nothing about other parties
 * or cases ever comes back. Mounted before the console's origin guard and sign-in: it checks its own.
 */

const WINDOW_MS = 10 * 60_000;
const LIMITS = { page: 60, ip: 30, token: 10 };
const hits = new Map();

/** Whether `key` may go again within its limit (counted in a ten-minute window). */
function allowed(key, max) {
  const now = Date.now();
  const recent = (hits.get(key) ?? []).filter((at) => now - at < WINDOW_MS);
  if (recent.length >= max) {
    hits.set(key, recent);
    return false;
  }
  recent.push(now);
  hits.set(key, recent);
  if (hits.size > 5_000) for (const [k, list] of hits) if (!list.some((at) => now - at < WINDOW_MS)) hits.delete(k);
  return true;
}

const PAGE_HEADERS = (nonce) => ({
  "Cache-Control": "no-store",
  "Content-Security-Policy": `default-src 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}'; connect-src 'self'; img-src 'self' data:; form-action 'self'; base-uri 'none'; frame-ancestors 'none'`,
  "X-Content-Type-Options": "nosniff",
  "Referrer-Policy": "no-referrer",
  "X-Robots-Tag": "noindex, nofollow",
});
const notFound = (res) => res.status(404).set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" }).type("text").send("Not found");

/** The organisation as the page shows it: its name and its logo (the app's own image, never another site's). */
function organisation() {
  let logo = null;
  try {
    const logos = branding.view().logos ?? {};
    logo = [logos.emblem, logos.wordmark].find((url) => typeof url === "string" && /^\/(?![/\\])/.test(url)) ?? null;
  } catch {
    // The page works without the logo.
  }
  return { name: config.hotel.name, logo };
}

export default function register(app, { visitorIp, allowedOrigins }) {
  app.get("/api/public/party/:token", (req, res) => {
    const token = String(req.params.token ?? "");
    if (!allowed(`page:${visitorIp(req)}`, LIMITS.page)) return res.status(429).set({ "Retry-After": "60", "Cache-Control": "no-store" }).type("text").send("Too many requests: try again in a few minutes");
    const page = TOKEN.test(token) ? cases.partyPage(token) : null;
    if (!page) return notFound(res);
    const nonce = randomBytes(16).toString("base64");
    res
      .status(200)
      .set(PAGE_HEADERS(nonce))
      .type("html")
      .send(partyPage({ nonce, organisation: organisation(), ...page.model, postUrl: `/api/public/party/${token}` }));
  });

  app.post(
    "/api/public/party/:token",
    (req, res, next) => (allowedOrigins.has(req.headers.origin) ? next() : res.status(403).set("Cache-Control", "no-store").json({ error: "Forbidden origin" })),
    (req, res, next) => {
      const token = String(req.params.token ?? "");
      if (!TOKEN.test(token)) return res.status(404).json({ error: "Not found" });
      if (!allowed(`ip:${visitorIp(req)}`, LIMITS.ip) || !allowed(`token:${token}`, LIMITS.token)) return res.status(429).set({ "Retry-After": "60", "Cache-Control": "no-store" }).json({ error: "Too many updates in a short time: please wait a minute and try again" });
      next();
    },
    express.json({ limit: "8kb" }),
    (error, _req, res, next) => (error.type === "entity.parse.failed" || error.type === "entity.too.large" ? res.status(400).json({ error: "The update could not be read: please try again" }) : next(error)),
    async (req, res) => {
      res.set({ "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff", "Referrer-Policy": "no-referrer" });
      try {
        res.json(await cases.partyAnswer(req.params.token, req.body ?? {}));
      } catch (error) {
        if (!error.status) console.error("[cases] a party's update could not be recorded:", error.message);
        res.status(error.status ?? 500).json({ error: error.status ? error.message : "Your update could not be recorded: please try again", ...(error.expired ? { expired: true } : {}), ...(error.errors ? { errors: error.errors } : {}) });
      }
    },
  );
}
