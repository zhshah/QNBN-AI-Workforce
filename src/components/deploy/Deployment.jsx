import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import { Activity, ArrowRight, BookOpen, Building2, CircleCheckBig, ClipboardList, Cloud, ExternalLink, FileCode2, Fingerprint, FolderGit2, Globe, History, KeyRound, Laptop, ListChecks, LockKeyhole, Network, Rocket, ScrollText, ServerCog, ShieldCheck, ShieldUser, SlidersHorizontal, Sparkles, Terminal, Trash2, TriangleAlert, Undo2, UserCheck, Users, WandSparkles, Workflow, Wrench } from "lucide-react";
import { api } from "../../api.js";
import { useBranding } from "../../branding.jsx";
import { can, useAccess } from "../access/accessStore.js";
import { EDITION_ICONS } from "../industry/IndustrySwitch.jsx";
import { industryChangesOn, useConsoleSettings } from "../shell/consoleSettings.js";
import { useSettingsState } from "../shell/settingsStore.js";
import CodeBlock, { CopyButton } from "./CodeBlock.jsx";
import GitHubMark from "./GitHubMark.jsx";
import Topology from "./Topology.jsx";
import { ADMIN_SETTINGS, BY, CONFIGURE, DEPLOYMENT_SETTINGS, DNS_ZONES, ENDPOINTS, FACTS, OPERATE, OUTBOUND, OUTBOUND_ALSO, PATHS, PREREQUISITES, PUBLISHED, RESOURCES, ROLES, SECTIONS, SECURITY, STEPS } from "./deployContent.js";
import "./deployment.css";

/**
 * Deployment: how the platform is deployed in an organisation's own Azure tenant, privately, and then set up in Admin:
 * the topology, what to prepare, every step with its commands, what runs in Azure, which settings stay in the deployment,
 * the order to configure it in, how it is secured, upgraded and rolled back. The repository holds the scripts and the
 * templates the steps run.
 */

const DEFAULT_REPOSITORY = "https://github.com/zhshah/QNBN-AI-Workforce";

const REPO_LINKS = [
  { icon: BookOpen, title: "Deployment guide", sub: "README · Deploy it", path: "#deploy-it" },
  { icon: FileCode2, title: "Infrastructure as code", sub: "infra/ · Bicep, Azure Verified Modules", path: "/tree/main/infra" },
  { icon: Terminal, title: "Enterprise script", sub: "scripts/deploy-enterprise.ps1", path: "/blob/main/scripts/deploy-enterprise.ps1" },
  { icon: Workflow, title: "Pipelines", sub: ".github/workflows", path: "/tree/main/.github/workflows" },
];

const FACT_ICONS = { tenant: Building2, private: LockKeyhole, published: Globe, admin: SlidersHorizontal };
const SECURITY_ICONS = { identity: Fingerprint, secrets: KeyRound, "sign-in": ShieldCheck, rbac: ShieldUser, network: Network, audit: ScrollText, residency: Globe };
const OPERATE_ICONS = { upgrade: Rocket, rollback: Undo2, infrastructure: Wrench, watch: Activity, remove: Trash2 };
const PATH_ICONS = { azd: Cloud, cicd: Workflow, local: Laptop };

// The built-in editions, until the server's own list (the Industry studio's) has loaded.
const EDITIONS = [
  { id: "hospitality", icon: "hotel", name: "Hospitality" },
  { id: "telecom", icon: "radio-tower", name: "Telecommunications" },
  { id: "banking", icon: "landmark", name: "Banking" },
  { id: "oilgas", icon: "flame", name: "Oil & Gas" },
  { id: "energy", icon: "zap", name: "Energy & Power" },
  { id: "aviation", icon: "plane", name: "Aviation" },
  { id: "manufacturing", icon: "factory", name: "Manufacturing & Petrochemicals" },
  { id: "construction", icon: "hard-hat", name: "Construction & Infrastructure" },
  { id: "media", icon: "clapperboard", name: "Media" },
  { id: "retail", icon: "shopping-bag", name: "Retail" },
  { id: "healthcare", icon: "stethoscope", name: "Healthcare" },
];

/** Admin's section for a settings area (Admin.jsx: "area:" and the area's name in lower case, dashes between words). */
const areaId = (area) => `area:${area.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "")}`;

/** "owner / repo" (and the host) of a repository's web address. */
function repositoryOf(url) {
  try {
    const { hostname, pathname } = new URL(url);
    return { host: hostname.replace(/^www\./, ""), path: pathname.replace(/^\/+|\/+$/g, "").replace(/\.git$/, "").split("/").join(" / "), github: /(^|\.)github\.com$/.test(hostname) };
  } catch {
    return { host: "", path: url, github: false };
  }
}

/** Text with `code` runs (names, commands and switches) and **bold** words; a long code run (an address, a path) may wrap. */
function Rich({ text }) {
  return String(text)
    .split(/`([^`]+)`/)
    .map((part, i) =>
      i % 2 ? (
        <code key={i} className={part.length > 30 ? "is-long" : undefined}>{part}</code>
      ) : (
        <Fragment key={i}>{part.split(/\*\*([^*]+)\*\*/).map((run, j) => (j % 2 ? <strong key={j}>{run}</strong> : run))}</Fragment>
      ),
    );
}

function External({ href, className, children, label }) {
  return (
    <a className={className} href={href} target="_blank" rel="noreferrer" aria-label={label}>
      {children}
    </a>
  );
}

function Section({ id, icon: Icon, title, intro, children, className = "" }) {
  return (
    <section id={`dep-${id}`} className={`dep-section ${className}`.trim()} aria-labelledby={`dep-${id}-title`}>
      <header className="dep-section-head">
        <span className="dep-section-icon">
          <Icon size={18} strokeWidth={1.75} aria-hidden="true" />
        </span>
        <div>
          <h2 id={`dep-${id}-title`} tabIndex={-1}>
            {title}
          </h2>
          {intro && (
            <p>
              <Rich text={intro} />
            </p>
          )}
        </div>
      </header>
      {children}
    </section>
  );
}

/** A link into another page of the console, for those who may open it; nothing for the others. */
function Go({ to, label = null, children }) {
  if (!to) return null;
  return (
    <button type="button" className="link-button dep-go" onClick={to} aria-label={label ?? undefined}>
      {children} <ArrowRight size={14} aria-hidden="true" />
    </button>
  );
}

function Tag({ tone = "neutral", children }) {
  return <span className={`dep-tag is-${tone}`}>{children}</span>;
}

function Callout({ tone = "info", title, text }) {
  return (
    <div className={`dep-callout is-${tone}`} role="note">
      <TriangleAlert size={16} aria-hidden="true" />
      <p>
        <b>{title}.</b> <Rich text={text} />
      </p>
    </div>
  );
}

function Step({ step, n, links }) {
  return (
    <li className="dep-step" aria-labelledby={`dep-step-${step.id}`}>
      <span className="dep-step-no" aria-hidden="true">
        {n}
      </span>
      <div className="dep-step-body">
        <header className="dep-step-head">
          <h3 id={`dep-step-${step.id}`}>
            <span className="dep-sr">Step {n}: </span>
            {step.title}
          </h3>
          <Tag>
            <Users size={12} aria-hidden="true" /> {step.who}
          </Tag>
        </header>
        <p className="dep-step-text">
          <Rich text={step.text} />
        </p>
        {step.list && (
          <ul className="dep-bullets">
            {step.list.map((item) => (
              <li key={item}>
                <Rich text={item} />
              </li>
            ))}
          </ul>
        )}
        {step.blocks?.map((block) => (
          <CodeBlock key={block.title ?? block.code.slice(0, 40)} code={block.code} lang={block.lang} title={block.title ?? null} collapsed={block.collapsed} />
        ))}
        {step.params && (
          <dl className="dep-params">
            {step.params.map(([name, text]) => (
              <div key={name}>
                <dt>
                  <code>{name}</code>
                </dt>
                <dd>
                  <Rich text={text} />
                </dd>
              </div>
            ))}
          </dl>
        )}
        {step.callout && <Callout {...step.callout} />}
        {step.notes?.map((note) => (
          <p key={note} className="dep-note">
            <Rich text={note} />
          </p>
        ))}
        {step.checks && (
          <ul className="dep-checks">
            {step.checks.map((check) => (
              <li key={check.text}>
                <CircleCheckBig size={15} aria-hidden="true" />
                <span>
                  <Rich text={check.text} />
                </span>
                <Go to={links.check(check)} label={`Open: ${check.text.split(":")[0]}`}>
                  Open
                </Go>
              </li>
            ))}
          </ul>
        )}
      </div>
    </li>
  );
}

export default function Deployment({ config, onNavigate, canOpen = () => true }) {
  const { edition } = useBranding();
  const settings = useConsoleSettings();
  useAccess();
  const { list: settingsList } = useSettingsState();
  const repo = config?.repository || DEFAULT_REPOSITORY;
  const { host, path, github } = repositoryOf(repo);
  const rootRef = useRef(null);

  // Links into the console: Admin's settings areas are the Global Administrator's, and only those the server defines.
  const areaIds = useMemo(() => new Set((settingsList ?? []).map((g) => areaId(g.area ?? ""))), [settingsList]);
  const toAdmin = (section, perm = "*") => (canOpen("admin") && can(perm) && (!section.startsWith("area:") || areaIds.has(section)) ? () => onNavigate?.("admin", section) : null);
  const toView = (view, section = null) => (canOpen(view) ? () => onNavigate?.(view, section) : null);
  const links = {
    check: (c) => (!c.view ? null : c.view === "admin" ? toAdmin(c.section, c.perm ?? "*") : toView(c.view, c.section)),
    item: (item) => (item.view ? toView(item.view, item.section) : item.area ? toAdmin(areaId(item.area)) : item.section ? toAdmin(item.section, item.perm ?? "*") : null),
  };

  // The section the page is on, for the bar under the hero.
  const [active, setActive] = useState(SECTIONS[0].id);
  useEffect(() => {
    const root = rootRef.current;
    if (!root || typeof IntersectionObserver === "undefined") return undefined;
    const seen = new Map();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) seen.set(entry.target.id, entry.isIntersecting);
        const first = SECTIONS.find((s) => seen.get(`dep-${s.id}`));
        if (first) setActive(first.id);
      },
      { root, rootMargin: "-72px 0px -55% 0px" },
    );
    for (const s of SECTIONS) {
      const el = root.querySelector(`#dep-${s.id}`);
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, []);
  const jump = (id) => {
    const root = rootRef.current;
    const el = root?.querySelector(`#dep-${id}`);
    if (!root || !el) return;
    // Only this page scrolls (scrollIntoView would move the console's own frame too), to just under the bar.
    const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    const bar = root.querySelector(".dep-toc")?.offsetHeight ?? 0;
    const top = el.getBoundingClientRect().top - root.getBoundingClientRect().top + root.scrollTop - bar - 12;
    root.scrollTo({ top: Math.max(0, top), behavior: still ? "auto" : "smooth" });
    el.querySelector("h2")?.focus({ preventScroll: true });
    setActive(id);
  };

  const [packs, setPacks] = useState(null);
  useEffect(() => {
    let live = true;
    api.industry().then(
      (view) => live && setPacks(view?.packs ?? null),
      () => {},
    );
    return () => {
      live = false;
    };
  }, []);
  const builtIn = packs?.filter((p) => p.builtIn);
  const editions = builtIn?.length ? builtIn : EDITIONS;
  const knownEdition = editions.some((e) => e.id === edition.id);
  const zonesText = DNS_ZONES.map((z) => z.zone).join("\n");
  const outboundText = OUTBOUND.flatMap((g) => g.hosts).join("\n");

  return (
    <div className="dep" ref={rootRef}>
      <header className="dep-hero">
        <div className="dep-hero-text">
          <span className="dep-kicker">
            <Rocket size={13} aria-hidden="true" /> Deployment
          </span>
          <h1>Private, in your own Azure tenant, configured in the app</h1>
          <p>
            The platform runs as one container app on your own virtual network, in your Azure subscription. People use the console only from your network, its data and AI services are reached through private
            endpoints, and only the addresses Azure Communication Services, Microsoft Teams, monitoring tools and outside parties call are published, through Azure Front Door. After deployment, Global
            Administrators set it up in Admin.
          </p>
          <div className="dep-hero-actions">
            <button type="button" className="btn-primary" onClick={() => jump("steps")}>
              <ListChecks size={15} aria-hidden="true" /> Deployment steps
            </button>
            <button type="button" className="btn-secondary" onClick={() => jump("configure")}>
              <SlidersHorizontal size={15} aria-hidden="true" /> Configure in the app
            </button>
          </div>
        </div>
        <dl className="dep-facts">
          {FACTS.map(({ id, label, value, text }) => {
            const Icon = FACT_ICONS[id] ?? CircleCheckBig;
            return (
              <div key={id} className="dep-fact">
                <dt>
                  <Icon size={14} aria-hidden="true" /> {label}
                </dt>
                <dd>
                  <b>{value}</b>
                  <span>{text}</span>
                </dd>
              </div>
            );
          })}
        </dl>
      </header>

      <nav className="dep-toc" aria-label="On this page">
        <ul>
          {SECTIONS.map(({ id, label }) => (
            <li key={id}>
              <button type="button" className={active === id ? "is-active" : undefined} aria-current={active === id ? "true" : undefined} onClick={() => jump(id)}>
                {label}
              </button>
            </li>
          ))}
        </ul>
      </nav>

      <Section id="topology" icon={Network} title="How it fits together" intro="One container app in subnet A of your VNet in West Europe. People use the console from your network; the services that call back reach only the published paths, through Front Door over Private Link. The AI, search, database, storage, registry and key services sit behind private endpoints in subnet B; Azure Maps is reached through your firewall.">
        <figure className="dep-card dep-topo">
          <Topology />
          <figcaption className="dep-topo-cap">
            Front Door publishes path patterns on its own name, never the console. People open the console at its private address; services outside call back through Front Door, which sends the app's own name as the Host header.
          </figcaption>
        </figure>
        <div className="dep-topo-grid">
          <div className="dep-card">
            <h3 className="dep-card-title">
              <Globe size={16} aria-hidden="true" /> Published through Front Door
            </h3>
            <div className="dep-table-wrap">
              <table className="dep-table">
                <thead>
                  <tr>
                    <th scope="col">Path</th>
                    <th scope="col">Called by</th>
                    <th scope="col">Carries</th>
                    <th scope="col">Needed for</th>
                  </tr>
                </thead>
                <tbody>
                  {PUBLISHED.map((row) => (
                    <tr key={row.path}>
                      <td>
                        <span className="dep-paths">
                          {row.path.split(", ").map((p) => (
                            <code key={p}>{p}</code>
                          ))}
                        </span>
                      </td>
                      <td>{row.who}</td>
                      <td>{row.what}</td>
                      <td>{row.when}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="dep-note">Monitoring tools inside your network post to the private address directly; only tools in the cloud (Azure Monitor action groups, Datadog, ServiceNow, Grafana Cloud) need Front Door.</p>
          </div>
          <div className="dep-card">
            <h3 className="dep-card-title">
              <LockKeyhole size={16} aria-hidden="true" /> Private endpoints in subnet B
            </h3>
            <ul className="dep-endpoints">
              {ENDPOINTS.map((e) => (
                <li key={e.name}>
                  <b>{e.name}</b>
                  <code>{e.group}</code>
                  <small>{e.by}</small>
                </li>
              ))}
            </ul>
            <h3 className="dep-card-title">
              <Cloud size={16} aria-hidden="true" /> Global services
            </h3>
            <p className="dep-card-text">
              Communication Services, its email service and Event Grid are global, with data at rest in Europe. Event Grid puts incoming calls, texts, WhatsApp messages and email reports on the storage
              queues as a trusted Microsoft service; the app reads them through the queue's private endpoint.
            </p>
          </div>
        </div>
      </Section>

      <Section id="prerequisites" icon={ClipboardList} title="Before you start" intro="What to have ready on the deployment day, and who arranges it.">
        <div className="dep-prereq">
          {PREREQUISITES.map((group) => (
            <div key={group.id} className="dep-card dep-pq">
              <h3 className="dep-card-title">{group.title}</h3>
              <ul className="dep-pq-list">
                {group.items.map((item) => (
                  <li key={item.text}>
                    <CircleCheckBig size={15} aria-hidden="true" />
                    <span>
                      <Rich text={item.text} />
                    </span>
                    <small className="dep-who">{item.who}</small>
                  </li>
                ))}
              </ul>
              {group.code && <CodeBlock code={group.code.text} lang={group.code.lang} />}
            </div>
          ))}
        </div>
        <div className="dep-pair">
          <div className="dep-card">
            <div className="dep-card-row">
              <h3 className="dep-card-title">Private DNS zones</h3>
              <CopyButton text={zonesText} what="the private DNS zones" />
            </div>
            <ul className="dep-chips is-mono">
              {DNS_ZONES.map(({ zone, script }) => (
                <li key={zone} className={script ? "is-script" : undefined}>
                  {zone}
                </li>
              ))}
            </ul>
            <p className="dep-note">
              Highlighted: the kit reuses them in your hub (or creates them there) and links them to your DNS resolver's VNet. With internal ingress it also creates a zone for the environment's own
              domain, with a wildcard record to its static IP, linked the same way: the console's private address.
            </p>
          </div>
          <div className="dep-card">
            <div className="dep-card-row">
              <h3 className="dep-card-title">Outbound from subnet A</h3>
              <CopyButton text={outboundText} what="the outbound addresses" />
            </div>
            <dl className="dep-outbound">
              {OUTBOUND.map(({ group, hosts }) => (
                <div key={group}>
                  <dt>{group}</dt>
                  <dd>
                    <ul className="dep-chips is-mono">
                      {hosts.map((h) => (
                        <li key={h}>{h}</li>
                      ))}
                    </ul>
                  </dd>
                </div>
              ))}
            </dl>
            <h4 className="dep-subhead">Also called by the app</h4>
            <ul className="dep-also">
              {OUTBOUND_ALSO.map(({ host: name, why }) => (
                <li key={name}>
                  <span className="dep-paths">
                    {name.split(", ").map((h) => (
                      <code key={h}>{h}</code>
                    ))}
                  </span>
                  <span>{why}</span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Section>

      <Section id="steps" icon={ListChecks} title="Deploy it, step by step" intro="The private deployment with the kit in `Deployment/`, run by GitHub Copilot from the jump host: each step is a tested script that ends with its result and the next command.">
        <div className="dep-repo">
          <span className="dep-repo-mark">{github ? <GitHubMark size={24} /> : <FolderGit2 size={22} aria-hidden="true" />}</span>
          <div className="dep-repo-text">
            <h3>The source code, templates and scripts</h3>
            <External className="dep-repo-url" href={repo}>
              {host} / {path}
            </External>
          </div>
          {github && (
            <ul className="dep-repo-links">
              {REPO_LINKS.map(({ icon: Icon, title, sub, path: at }) => (
                <li key={title}>
                  <External href={`${repo}${at}`} label={`${title} (${sub}), on GitHub`}>
                    <Icon size={16} aria-hidden="true" />
                    <span>
                      <b>{title}</b>
                      <small>{sub}</small>
                    </span>
                    <ExternalLink size={13} aria-hidden="true" />
                  </External>
                </li>
              ))}
            </ul>
          )}
        </div>
        <ol className="dep-steps">
          {STEPS.map((step, i) => (
            <Step key={step.id} step={step} n={i + 1} links={links} />
          ))}
        </ol>
      </Section>

      <Section id="resources" icon={ServerCog} title="What runs in Azure" intro="Every resource, its size as the template deploys it, and who creates it. Sizes can be changed in `infra/app.bicep` before deploying.">
        <div className="dep-card dep-flush">
          <div className="dep-table-wrap">
            <table className="dep-table is-resources">
              <thead>
                <tr>
                  <th scope="col">Resource</th>
                  <th scope="col">What it does</th>
                  <th scope="col">Size</th>
                  <th scope="col">Created by</th>
                </tr>
              </thead>
              <tbody>
                {RESOURCES.map((r) => (
                  <tr key={r.name}>
                    <th scope="row">{r.name}</th>
                    <td>
                      <Rich text={r.what} />
                    </td>
                    <td className="dep-size">{r.size}</td>
                    <td>
                      <Tag tone={BY[r.by].tone}>{BY[r.by].label}</Tag>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="dep-note dep-pad">{ROLES}</p>
        </div>
      </Section>

      <Section id="settings" icon={SlidersHorizontal} title="Settings: in the deployment, or in Admin" intro="Only who the app is, who reaches it and where it is reached stay in the deployment. The rest are starting values that Global Administrators replace in Admin; what they save wins and is kept on the data share, and the keys they set are kept in your Key Vault.">
        <div className="dep-pair">
          <div className="dep-card">
            <h3 className="dep-card-title">
              <LockKeyhole size={16} aria-hidden="true" /> Stay in the deployment
            </h3>
            <dl className="dep-settings">
              {DEPLOYMENT_SETTINGS.map((s) => (
                <div key={s.name}>
                  <dt>
                    {s.name.includes("_") ? <code>{s.name}</code> : <b>{s.name}</b>}
                    <small>{s.from}</small>
                  </dt>
                  <dd>
                    <Rich text={s.what} />
                  </dd>
                </div>
              ))}
            </dl>
          </div>
          <div className="dep-card">
            <h3 className="dep-card-title">
              <SlidersHorizontal size={16} aria-hidden="true" /> Starting values, set in Admin
            </h3>
            <dl className="dep-settings">
              {ADMIN_SETTINGS.map((s) => (
                <div key={s.area}>
                  <dt>
                    <span className="dep-settings-area">Admin › {s.area}</span>
                    <Go to={toAdmin(s.section, s.perm ?? "*")} label={`Open Admin › ${s.area}`}>
                      Open
                    </Go>
                  </dt>
                  <dd className="dep-settings-names">
                    {s.names.split(", ").map((n) => (
                      <code key={n}>{n}</code>
                    ))}
                  </dd>
                </div>
              ))}
            </dl>
          </div>
        </div>
      </Section>

      <Section id="configure" icon={UserCheck} title="Configure in the app" intro="Sign in as one of the first administrators and work through Admin in this order. Every setting is the Global Administrator's alone, and each area has a check or a test.">
        <ol className="dep-config">
          {CONFIGURE.map((phase) => (
            <li key={phase.phase} className="dep-config-phase">
              <h3>{phase.phase}</h3>
              <ol>
                {phase.items.map((item) => {
                  const extra = item.areas?.filter((a) => areaIds.has(areaId(a))) ?? [];
                  return (
                    <li key={item.title} className="dep-config-item">
                      <div>
                        <b>{item.title}</b>
                        <p>
                          <Rich text={item.text} />
                        </p>
                      </div>
                      <div className="dep-config-links">
                        <Go to={links.item(item)} label={`Open ${item.title}`}>
                          Open
                        </Go>
                        {extra.map((a) => (
                          <Go key={a} to={toAdmin(areaId(a))}>
                            {a}
                          </Go>
                        ))}
                        {item.sections?.map(([id, label]) => (
                          <Go key={id} to={toAdmin(id)}>
                            {label}
                          </Go>
                        ))}
                      </div>
                    </li>
                  );
                })}
              </ol>
            </li>
          ))}
        </ol>
      </Section>

      <Section id="security" icon={ShieldCheck} title="Security and compliance" intro="How the deployment is secured, as built.">
        <ul className="dep-trust">
          {SECURITY.map((s) => {
            const Icon = SECURITY_ICONS[s.id] ?? ShieldCheck;
            return (
              <li key={s.id} className="dep-card">
                <span className="dep-trust-icon">
                  <Icon size={17} aria-hidden="true" />
                </span>
                <b>{s.title}</b>
                <p>
                  <Rich text={s.text} />
                </p>
              </li>
            );
          })}
        </ul>
        <div className="dep-section-links">
          <Go to={toView("access", "overview")}>Access management</Go>
          <Go to={toView("audit")}>Audit & logs</Go>
          <Go to={toAdmin(areaId("Audit & logging"))}>Admin › Audit & logging</Go>
        </div>
      </Section>

      <Section id="operate" icon={History} title="Operate, upgrade and roll back" intro="The app's state lives on the Azure Files share at `/app/data` and in Azure SQL, never in the image: a new version is a new revision of the same container app.">
        <div className="dep-ops">
          {OPERATE.map((op) => {
            const Icon = OPERATE_ICONS[op.id] ?? Wrench;
            return (
              <article key={op.id} className="dep-card dep-op" aria-labelledby={`dep-op-${op.id}`}>
                <h3 id={`dep-op-${op.id}`} className="dep-card-title">
                  <Icon size={16} aria-hidden="true" /> {op.title}
                </h3>
                <p className="dep-card-text">
                  <Rich text={op.text} />
                </p>
                {op.blocks.map((b) => (
                  <CodeBlock key={b.code.slice(0, 40)} code={b.code} lang={b.lang} />
                ))}
              </article>
            );
          })}
        </div>
      </Section>

      <Section id="paths" icon={Rocket} title="Other ways to run it" intro="For evaluation, delivery and development. The private deployment above is the way to production.">
        <div className="dep-options">
          {PATHS.map((p) => {
            const Icon = PATH_ICONS[p.id] ?? Terminal;
            return (
              <article key={p.id} className="dep-card dep-option" aria-labelledby={`dep-path-${p.id}`}>
                <header>
                  <span className="dep-option-icon">
                    <Icon size={18} aria-hidden="true" />
                  </span>
                  <h3 id={`dep-path-${p.id}`}>{p.title}</h3>
                  <Tag>{p.badge}</Tag>
                </header>
                <p className="dep-card-text">
                  <Rich text={p.text} />
                </p>
                <CodeBlock code={p.code} lang={p.id === "local" ? "Node.js 24" : "Azure Developer CLI"} />
              </article>
            );
          })}
        </div>
      </Section>

      <section id="dep-industry" className="dep-adopt" aria-labelledby="dep-industry-title">
        <div className="dep-adopt-text">
          <h2 id="dep-industry-title" tabIndex={-1}>
            Deploy once, adopt in any industry
          </h2>
          <p>
            The same deployment runs every industry edition: its agents, knowledge, processes, names, terms and suggested theme. Industry changes are locked for a deployment: a Global Administrator
            unlocks them in Admin › Industry with a typed confirmation, allows one for a while, then confirms the edition by its name.
          </p>
        </div>
        {/* Each edition's own name and icon ([data-raw]: not re-worded into the running edition's terms). */}
        <ul className="dep-editions" data-raw>
          {editions.map(({ id, icon, name }) => {
            const Icon = EDITION_ICONS[icon] ?? Sparkles;
            return (
              <li key={id} className={edition.id === id ? "is-active" : undefined}>
                <Icon size={16} aria-hidden="true" />
                {name}
                {edition.id === id && <small>running now</small>}
              </li>
            );
          })}
          <li className={knownEdition ? "is-any" : "is-any is-active"}>
            <WandSparkles size={16} aria-hidden="true" />
            Any other industry, drafted by AI
            {!knownEdition && <small>running now</small>}
          </li>
        </ul>
        <div className="dep-adopt-actions">
          <Go to={toAdmin("industry")}>Admin › Industry</Go>
          {industryChangesOn(settings) && <Go to={toView("platform", "industry")}>Industry studio</Go>}
          <Go to={toView("docs", "deploy")}>Deployment in the manual</Go>
        </div>
      </section>
    </div>
  );
}
