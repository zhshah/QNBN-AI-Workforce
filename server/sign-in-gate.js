import { config } from "./config.js";
import { signedInUser } from "./governance.js";

/**
 * The console's own sign-in page in front of everything. Container Apps authentication lets every request through
 * (AllowAnonymous): it still signs people in on /.auth/login/aad, keeps their session and strips principal headers a
 * client sends, but the app decides what someone who is not signed in may reach. With AUTH_SIGN_IN=required that is only
 * the public paths below: the sign-in page (GET /) and what it shows, and the routes other services call, each of which
 * proves itself (ACS signs its callbacks, the Bot Framework its activities, connector keys and webhook tokens the rest).
 * A page asked for without signing in leads to the sign-in page; anything else is refused with 401.
 */

// infra/modules/app-auth.bicep's excludedPaths, kept the same (test/sign-in-gate.test.mjs compares them): "/x/*" is
// everything under /x/, anything else the path exactly.
export const SERVICE_PATHS = [
  "/api/acs/callbacks",
  "/ws/acs-media",
  "/api/whatsapp/infobip",
  "/api/sms/infobip",
  "/api/teams/messages",
  "/api/teams/assets/*",
  "/brand-assets/*",
  "/mcp",
  "/a2a",
  "/.well-known/*",
  "/api/signals/*",
  "/tmf-api",
  "/tmf-api/*",
  "/lead",
  "/api/public/*",
  "/signed-out",
];
// The sign-in page and the pictures, fonts and icons it shows (server/sign-in-page.js loads nothing else).
export const PAGE_PATHS = ["/", "/index.html", "/robots.txt", "/brand/*", "/agents/*", "/ms-icons/*", "/fonts/*"];
export const PUBLIC_PATHS = [...SERVICE_PATHS, ...PAGE_PATHS];

const matches = (pattern, path) => (pattern.endsWith("/*") ? path.startsWith(pattern.slice(0, -1)) && path.length > pattern.length - 1 : path === pattern);
// A path that tries to step out of a public folder (/brand/../private/x) is never public.
export const isPublic = (path) => !/(^|\/)\.\.?(\/|$)|\\|%2e|%2f|%5c/i.test(path) && PUBLIC_PATHS.some((p) => matches(p, path));

/** Whether the gate stands: the hosted app with sign-in required (AUTH_SIGN_IN=required). */
export const gateOn = () => Boolean(config.publicHost && config.access.signIn === "required");

/** Whether a request comes from someone signed in (Container Apps authentication's principal headers). */
export const signedIn = (req) => signedInUser(req).signedIn === true;

/** Where to go after signing in: a path of this app only (never another site), the console's home by default. */
export function nextPath(value) {
  const path = String(value ?? "");
  return /^\/(?![/\\])[^\s\\]{0,500}$/.test(path) && !path.startsWith("/.auth") ? path : "/";
}

/**
 * The sign-in link for a page someone asked for: Microsoft Entra ID, then back through /signed-in (which records the
 * sign-in in the audit log) to that page.
 */
export const signInUrl = (next = "/") => `/.auth/login/aad?post_login_redirect_uri=${encodeURIComponent(`/signed-in?next=${encodeURIComponent(nextPath(next))}`)}`;

/**
 * Express middleware: lets a signed-in person and public paths through; a page asked for without signing in goes to the
 * sign-in page (with where to come back to), and anything else is answered 401 { signedOut: true } (the console then
 * reloads into the sign-in page).
 */
export function signInGate(req, res, next) {
  if (!gateOn() || signedIn(req) || isPublic(req.path)) return next();
  const page = (req.method === "GET" || req.method === "HEAD") && !/^\/api\//i.test(req.path) && /text\/html/i.test(req.get("accept") ?? "");
  if (page) return res.redirect(303, `/?next=${encodeURIComponent(nextPath(req.originalUrl))}`);
  (res.locals ??= {}).auditDenied = { reason: "signin", action: `${req.method} ${req.path}` };
  res.status(401).set("Cache-Control", "no-store").json({ error: "Sign in first: this app requires Microsoft Entra ID sign-in.", signedOut: true });
}
