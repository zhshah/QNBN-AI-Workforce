import { access, addRules } from "../access.js";
import { agentMesh } from "../agent-mesh.js";
import { brands } from "../brands.js";
import { industry } from "../industry.js";
import { CLIENTS } from "../qnbn-data.js";
import { qnbnDynamics } from "../qnbn-dynamics.js";
import { vendorDirectory } from "../vendor-directory.js";

/**
 * Admin › Organisation logos: add any organisation (one of the client records the app knows, or by name) and remove the
 * ones administrators added; the organisations that come with the app are corrected, never removed. The client records
 * are QNBN's clients and, when Dynamics 365 is connected, its active accounts (read only, with their website); the
 * suggestions are every organisation that appears in the app without a logo: those clients, the partner agents'
 * organisations and the vendors.
 */

addRules({
  changing: [
    ["POST", /^\/api\/brands$/, "admin.branding", "Organisation logos: add an organisation"],
    ["DELETE", /^\/api\/brands\/[a-z0-9-]{2,40}$/, "admin.branding", "Organisation logos: remove an organisation an administrator added"],
  ],
  reads: [[/^\/api\/brands\/candidates$/, "admin.branding", "Organisation logos: the client records and organisations without a logo"]],
});

const ACCOUNTS_TTL_MS = 60_000;
const MAX_ACCOUNTS = 500;
const clip = (s, max) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const norm = (s) => String(s ?? "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
let accountsRead = null;

/** Dynamics 365's active accounts (QNBN's client accounts where its columns are there), read only and kept a minute. */
async function dynamicsAccounts({ fresh = false } = {}) {
  if (!qnbnDynamics.readable) return { connected: false, read: false, accounts: [], note: null };
  if (!fresh && accountsRead && Date.now() - accountsRead.at < ACCOUNTS_TTL_MS) return accountsRead.value;
  const read = (select, filter) => qnbnDynamics.read(`accounts?$select=${select}&$filter=${encodeURIComponent(filter)}&$orderby=name&$top=${MAX_ACCOUNTS}`, { timeoutMs: 10_000 });
  let value;
  try {
    let page;
    try {
      page = await read("accountid,name,accountnumber,websiteurl,qnbn_clientid", "statecode eq 0 and qnbn_clientid ne null and qnbn_clientid ne 'ACC-QNBN'");
    } catch (error) {
      // An environment without QNBN's columns: its active accounts.
      if (!/qnbn_clientid/i.test(String(error?.message))) throw error;
      page = await read("accountid,name,accountnumber,websiteurl", "statecode eq 0");
    }
    const accounts = (page?.value ?? [])
      .filter((a) => clip(a.name, 80))
      .map((a) => ({ name: clip(a.name, 80), aliases: [...new Set([a.qnbn_clientid, a.accountnumber].map((x) => clip(x, 80)).filter(Boolean))], site: clip(a.websiteurl, 300) || null, kind: "client", source: "Dynamics 365 account", detail: clip(a.qnbn_clientid || a.accountnumber, 40) || null }));
    value = { connected: true, read: true, accounts, note: null };
  } catch (error) {
    value = { connected: true, read: false, accounts: [], note: `Dynamics 365 could not be read just now (${clip(error?.message, 140)}): the app's own client records are listed` };
  }
  accountsRead = { at: Date.now(), value };
  return value;
}

/** QNBN's clients, in the Telecommunications edition. */
const qnbnClients = () => (industry.active().id === "telecom" ? CLIENTS.map((c) => ({ name: c.name, aliases: [c.id, c.short].filter((x) => x && x !== c.name), site: null, kind: "client", source: "QNBN client", detail: `${c.id} · ${c.sector}` })) : []);

/** Dynamics 365's accounts with QNBN's clients: one record each (the account has the website; the client its short name). */
function clientRecords(accounts, clients) {
  const out = accounts.map((a) => ({ ...a, aliases: [...a.aliases] }));
  for (const c of clients) {
    const names = new Set([c.name, ...c.aliases].map(norm).filter(Boolean));
    const twin = out.find((a) => [a.name, ...a.aliases].some((n) => names.has(norm(n))));
    if (twin) twin.aliases = [...new Set([...twin.aliases, ...[c.name, ...c.aliases].filter((x) => norm(x) !== norm(twin.name))])];
    else out.push(c);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

/** The other organisations the app shows: the partner agents' organisations and the vendors. */
function otherOrganisations() {
  const partners = agentMesh.partners().map((p) => ({ name: clip(p.organisation, 80), aliases: [], site: null, kind: "partner", source: "Partner agent", detail: clip(p.name, 60) || null }));
  const vendors = vendorDirectory.listNow().map((v) => ({ name: clip(v.name, 80), aliases: [], site: null, kind: "vendor", source: "Vendor", detail: clip(v.category, 60) || null }));
  return [...partners, ...vendors].filter((o) => o.name);
}

/** The organisations the app knows that have no logo entry yet: the client records first, then the partners and vendors. */
export async function candidates({ fresh = false } = {}) {
  const dynamics = await dynamicsAccounts({ fresh });
  return {
    candidates: brands.unlisted([...clientRecords(dynamics.accounts, qnbnClients()), ...otherOrganisations()]),
    dynamics: { connected: dynamics.connected, read: dynamics.read, accounts: dynamics.accounts.length, note: dynamics.note },
  };
}

export default function register(app, { adminRoute }) {
  app.get("/api/brands/candidates", async (_req, res) => {
    try {
      res.set("Cache-Control", "no-store").json(await candidates());
    } catch (error) {
      res.status(500).json({ error: clip(error?.message, 200) || "The organisations could not be listed" });
    }
  });
  app.post(
    "/api/brands",
    adminRoute(async (req, identity) => {
      const added = await brands.add(req.body ?? {}, identity);
      const how = added.uploaded ? "logo uploaded" : `logo ${added.logo ? "read" : "to be read"} from ${new URL(added.site).host}`;
      access.audit(identity, { category: "settings", action: "Added an organisation's logo", target: added.name, detail: [how, added.aliases.length ? `also known as ${added.aliases.join(", ")}` : null, added.added?.from ? `from ${added.added.from}` : null].filter(Boolean).join(" · ") });
      return added;
    }),
  );
  app.delete(
    "/api/brands/:brandId",
    adminRoute(async (req, identity) => {
      const removed = await brands.remove(req.params.brandId);
      access.audit(identity, { category: "settings", action: "Removed an organisation's logo", target: removed.name });
      return removed;
    }),
  );
}
