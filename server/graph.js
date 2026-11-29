import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { ClientCertificateCredential } from "@azure/identity";
import { config } from "./config.js";
import { getToken } from "./azure.js";

/**
 * Microsoft Graph for the hotel mailbox (Exchange Online, app-only with the app's identity). GRAPH_BASE_URL may point a
 * test copy at a local stand-in (loopback addresses only, and never on a real public host): the stand-in then gets a
 * placeholder instead of a real token.
 */
const STAND_IN = /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/;
const override = (process.env.GRAPH_BASE_URL ?? "").trim().replace(/\/+$/, "");
const standIn = STAND_IN.test(override) && (!config.hosted || config.publicHost.endsWith(".invalid"));

export const GRAPH = standIn ? `${override}/v1.0` : "https://graph.microsoft.com/v1.0";
const SCOPE = "https://graph.microsoft.com/.default";

// A copy that is not hosted has no managed identity: it sends as the mailbox with its own app registration
// (GRAPH_CLIENT_ID), which Exchange allows Application Mail.Send on that one mailbox. The certificate's private key stays
// outside the repository: GRAPH_CERTIFICATE_PATH, by default ~/.ai-workforce/graph-mail.pem.
const clientId = process.env.GRAPH_CLIENT_ID?.trim();
const certificatePath = process.env.GRAPH_CERTIFICATE_PATH?.trim() || path.join(os.homedir(), ".ai-workforce", "graph-mail.pem");
const appIdentity = !config.hosted && !standIn && clientId && existsSync(certificatePath) ? new ClientCertificateCredential(config.tenantId, clientId, { certificatePath }) : null;
if (!config.hosted && clientId && !appIdentity && !standIn) console.warn(`[graph] GRAPH_CLIENT_ID is set but its certificate is not at ${certificatePath}: this copy cannot send from the mailbox`);

export const graphToken = () => (standIn ? Promise.resolve("stand-in") : appIdentity ? appIdentity.getToken(SCOPE).then((t) => t.token) : getToken(SCOPE));

/** The hotel mailbox's URL in Graph, with a path such as "/sendMail". */
export const mailboxUrl = (pathname) => `${GRAPH}/users/${encodeURIComponent(config.email.mailbox)}${pathname}`;

if (override && !standIn) console.warn("[graph] GRAPH_BASE_URL is ignored: only a local stand-in on a test copy may replace Microsoft Graph");
