// Monitoring alarms. In an edition that runs alarm runbooks (an industry pack with `alarms`, such as Telecommunications),
// a network management or monitoring system that writes to the app (SMS, WhatsApp, an email to the mailbox, or the
// console standing in for it) starts the designed process whose signal words the alarm matches, at once: no chat and no
// waiting for a person. The sender gets an acknowledgement (its words in Admin › Messages), a second alarm for a runbook
// that is already running joins that mission, and every alarm is a decision in the autonomy log (and in Microsoft Fabric).
import { EventEmitter } from "node:events";
import { randomBytes } from "node:crypto";
import { config } from "./config.js";
import { crm } from "./crm.js";
import { hotelClock } from "./clock.js";
import { designer } from "./designer.js";
import { industry } from "./industry.js";
import { BUILT_IN_PACKS } from "./industry-packs.js";
import { workflows } from "./workflows.js";
import { autonomy } from "./autonomy.js";
import { AGENTS, CONTACTS } from "./personas.js";
import { defineMessages, line, templates } from "./message-wording.js";

const MAX_ALARMS = 50;
// A runbook started by an alarm in the last half hour and still running takes later alarms for the same fault.
const JOIN_MS = 30 * 60_000;
const FINAL = new Set(["completed", "rejected", "cancelled"]);
// An alarm opens with its severity or the word alarm/alert, optionally after the sending system's name: "CRITICAL ALARM
// · …", "[NMS] MAJOR: …", "ALERT - …". A person asking ("is there an outage in Lusail?") stays a conversation.
const ALARM = /^\W{0,3}(?:\[?(?:nms|oss|rfts|otdr|noc|soc|siem|monitoring)\]?\s*[:·|–-]?\s*)?(?:critical|major|minor|warning|alarm|alert|p[1-4]|sev(?:erity)?[ -]?[1-4])\b/i;
const SEVERITIES = [
  ["critical", "Critical", /\b(?:critical|p1|sev(?:erity)?[ -]?1)\b/i],
  ["major", "Major", /\b(?:major|p2|sev(?:erity)?[ -]?2)\b/i],
  ["minor", "Minor", /\b(?:minor|p3|sev(?:erity)?[ -]?3)\b/i],
  ["warning", "Warning", /\b(?:warning|p4|sev(?:erity)?[ -]?4)\b/i],
];
const CHANNELS = { sms: "SMS", whatsapp: "WhatsApp", email: "email", console: "the console", twin: "Live Operations", tmf: "the TMF642 alarm API", signal: "a webhook", a2a: "a partner's AI agent (A2A)" };

const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const newId = () => `ALM-${randomBytes(3).toString("hex").toUpperCase()}`;
const failure = (message, status) => Object.assign(new Error(message), { status });
const words = (list) => list.map((w) => `“${w}”`).join(", ");

// ---------- what the alarm's sender is told (Admin › Messages), in every edition whose pack runs alarm runbooks ----------
const ALARM_VARS = {
  org: ["The organisation, as the app is branded", "QNBN"],
  id: ["The alarm's reference", "ALM-3F9A2C"],
  clock: ["When it was received", "14:05"],
  severity: ["Its severity", "Critical"],
  runbook: ["The runbook it matched", "Fibre cut on a trunk cable"],
  agent: ["The agent who leads the runbook", "Yousef"],
  agentTitle: ["The agent's title", "NOC Incident Agent"],
};
const STARTED_VARS = { ...ALARM_VARS, mission: ["The mission the runbook started", "WF-3A1B2C"] };
export const alarmMessages = defineMessages({
  id: "messages.alarms",
  title: "Monitoring alarms: the acknowledgement",
  description: "The one-line reply the sender of a monitoring alarm gets (by SMS or WhatsApp, or in the acknowledgement email) when the alarm starts its runbook, joins the mission already running for it, or is left for a person.",
  editions: Object.values(BUILT_IN_PACKS).filter((p) => p.alarms).map((p) => p.id),
  fields: [
    ...templates(STARTED_VARS, [{ key: "started", label: "Runbook started", required: true, default: "{{org}} NOC · {{id}} received at {{clock}}. {{agent}}, our {{agentTitle}}, started the runbook “{{runbook}}” (mission {{mission}}). Updates follow." }]),
    ...templates({ ...STARTED_VARS, caller: ["The agent who makes the runbook's first call", "Karim"], callee: ["Who it calls", "Eng. Rajesh Menon"] }, [
      { key: "startedCalling", label: "Runbook started, with a call", help: "When the runbook calls a person: its first call goes out at once", required: true, default: "{{org}} NOC · {{id}} received at {{clock}}. {{agent}}, our {{agentTitle}}, started the runbook “{{runbook}}” (mission {{mission}}); {{caller}} is calling {{callee}} now. Updates follow." },
    ]),
    ...templates({ ...ALARM_VARS, mission: ["The mission already running", "WF-7D4E21"], since: ["When that mission started", "13:52"] }, [
      { key: "joined", label: "Joined the running mission", help: "When an alarm of the last half hour already runs the same runbook", required: true, default: "{{org}} NOC · {{id}}: already in hand. {{agent}} is running “{{runbook}}” (mission {{mission}}, started at {{since}})." },
    ]),
    ...templates(ALARM_VARS, [{ key: "held", label: "Left for a person", help: "When the runbook could not start", required: true, default: "{{org}} NOC · {{id}} received at {{clock}}: a person is picking it up now." }]),
  ],
});

/**
 * The acknowledgement for an alarm, by its status: `mission` the one it started or joined ({ id, clock }), `calling` the
 * runbook's first call when it goes out at once ({ agent, callee }); neither when it is left for a person.
 */
export function alarmReply(alarm, { scenario, lead, mission = null, calling = null }) {
  const t = alarmMessages.get();
  const vars = { org: config.hotel.brand || config.hotel.name, id: alarm.id, clock: alarm.clock, severity: alarm.severityLabel, runbook: scenario.name, agent: lead.name, agentTitle: lead.title, mission: mission?.id, since: mission?.clock, caller: calling?.agent, callee: calling?.callee };
  return line(alarm.status === "joined" ? t.joined : alarm.status === "held" ? t.held : calling ? t.startedCalling : t.started, vars);
}

/** Of `runbooks` (processes started by a signal), the one whose signal words `text` holds most of, then the longest words; null when none. */
export function bestRunbook(text, runbooks) {
  const lower = String(text ?? "").toLowerCase();
  let found = null;
  for (const scenario of runbooks) {
    const hits = scenario.trigger.signal.match.toLowerCase().split(/\s*,\s*/).filter((m) => m && lower.includes(m));
    if (!hits.length) continue;
    const score = [hits.length, hits.join("").length];
    if (!found || score[0] > found.score[0] || (score[0] === found.score[0] && score[1] > found.score[1])) found = { scenario, hits, score };
  }
  return found;
}

class NetworkAlarms extends EventEmitter {
  #list = [];

  /** Whether the active edition takes monitoring alarms (its industry pack has `alarms`). */
  get enabled() {
    return Boolean(industry.active().alarms);
  }

  /** The active edition's runbooks: designed processes that start on a signal, the edition pack's own first. */
  #runbooks() {
    const pack = industry.active().id;
    const all = designer.editionScenarios().filter((s) => s.trigger?.type === "signal" && s.trigger.signal?.match);
    return [...all.filter((s) => s.industry === pack), ...all.filter((s) => s.industry !== pack)];
  }

  /**
   * The runbook for an alarm: the one whose signal words it holds most of (then the longest words), or null. The edition
   * pack's runbooks are matched first; a process designed in the console (no pack) only when none of them matches.
   */
  match(text) {
    const pack = industry.active().id;
    const runbooks = this.#runbooks();
    return bestRunbook(text, runbooks.filter((s) => s.industry === pack)) ?? bestRunbook(text, runbooks.filter((s) => s.industry !== pack));
  }

  /**
   * A monitoring system's message: it opens like an alarm (`head`, the text or an email's subject) and a runbook of the
   * active edition matches it (`head` and `body`). Null for anything else, which stays a conversation.
   */
  detect(head, body = "") {
    if (!this.enabled || typeof head !== "string" || !ALARM.test(head.trim())) return null;
    return this.match(`${head}\n${body}`);
  }

  /** The sample alarm an industry pack gives its runbook (the console's "send the alarm", and {alarm} when run by hand). */
  sampleFor(scenario) {
    const pack = industry.active();
    if (!scenario || scenario.industry !== pack.id) return null;
    return pack.processes?.find((p) => p.name === scenario.name)?.alarm ?? null;
  }

  /**
   * Raises an alarm: starts its runbook, or joins the mission already running for it. `found` is a match the caller made
   * (detect), `scenarioId` a runbook chosen in the console. Returns the alarm with what happened and the reply to send.
   */
  async raise({ text, channel = "console", from = null, scenarioId = null, found = null, severity: declared = null, meta = null }) {
    const body = clip(text, 600);
    if (!body) throw failure("Write the alarm, as the monitoring system would send it", 400);
    const pack = industry.active();
    if (!pack.alarms) throw failure(`The ${pack.name} edition has no alarm runbooks: switch to an edition that has them (Platform → Industry)`, 409);
    if (scenarioId) {
      const scenario = this.#runbooks().find((s) => s.id === scenarioId);
      if (!scenario) throw failure("That runbook is not installed in this edition", 404);
      found = { scenario, hits: [] };
    }
    found ??= this.match(body);
    // A system that declares the severity (TMF642) is taken at its word; otherwise it is read from the alarm's text.
    const [severity, severityLabel] = SEVERITIES.find(([key]) => key === declared) ?? SEVERITIES.find(([, , re]) => re.test(body)) ?? ["major", "Major"];
    const alarm = {
      id: newId(),
      at: new Date().toISOString(),
      clock: hotelClock.hhmm(),
      edition: pack.id,
      channel,
      channelLabel: CHANNELS[channel] ?? channel,
      from: clip(from, 160) || null,
      text: body,
      severity,
      severityLabel,
      scenarioId: found?.scenario.id ?? null,
      scenarioName: found?.scenario.name ?? null,
      matched: found?.hits ?? [],
      agent: found?.scenario.leadAgent ?? "operations",
      missionId: null,
      status: "no_runbook",
      statusText: "No runbook matches this alarm: the duty manager should look at it",
      reply: null,
      decisionId: null,
      // What the sending system declared about it (TMF642: its own alarm ID, type, cause, object and times).
      ...(meta && typeof meta === "object" ? { meta } : {}),
    };
    if (!found) return this.#keep(alarm);

    const scenario = found.scenario;
    const lead = AGENTS[scenario.leadAgent] ?? AGENTS.operations;
    const running = workflows.list().find((w) => w.type === "custom" && w.data?.scenarioId === scenario.id && w.data?.alarm && !FINAL.has(w.status) && Date.now() - Date.parse(w.createdAt) < JOIN_MS);
    if (running) {
      await workflows.update(running.id, (x) => void (x.data.alarms = [...(x.data.alarms ?? []), { id: alarm.id, text: body, channel, from: alarm.from, clock: alarm.clock }].slice(-10)));
      Object.assign(alarm, { status: "joined", missionId: running.id, statusText: `Joined mission ${running.id}: “${scenario.name}” is already running` });
      alarm.reply = alarmReply(alarm, { scenario, lead, mission: running });
    } else {
      const guest = scenario.subject?.type === "guest" && scenario.subject.guestId ? crm.get(scenario.subject.guestId) : null;
      try {
        if (scenario.subject?.type === "guest" && !guest) throw failure("the runbook needs a customer and none is set on it", 409);
        const w = await workflows.start("custom", { scenario, guest, trigger: "alarm", alarm: { id: alarm.id, text: body, channel, from: alarm.from } });
        const call = scenario.steps.find((s) => s.type === "call");
        const callee = call ? (call.contact === "guest" ? guest?.fullName : CONTACTS[call.contact]?.name) : null;
        Object.assign(alarm, { status: "started", missionId: w.id, statusText: `${lead.name} started “${scenario.name}” (mission ${w.id})` });
        alarm.reply = alarmReply(alarm, { scenario, lead, mission: w, calling: callee ? { agent: AGENTS[call.agent]?.name ?? lead.name, callee } : null });
      } catch (error) {
        if (!error.status) throw error;
        Object.assign(alarm, { status: "held", statusText: `${lead.name} did not start “${scenario.name}”: ${error.message}` });
        alarm.reply = alarmReply(alarm, { scenario, lead });
      }
    }
    const decision = await autonomy
      .logSignal({
        signalId: alarm.id,
        kind: "alarm",
        source: `${pack.alarms.source ?? "Monitoring"} · ${alarm.channelLabel}`,
        clock: alarm.clock,
        category: "Monitoring alarm",
        title: `${severityLabel} alarm · ${clip(body, 90)}`,
        detail: alarm.statusText,
        agent: scenario.leadAgent,
        confidence: 1,
        valueQar: 0,
        // A joining alarm names the mission in its text: the decision that started it follows its progress.
        missionId: alarm.status === "joined" ? null : alarm.missionId,
        mode: alarm.status === "held" ? "notify" : "auto",
        status: alarm.status === "held" ? "needs_person" : alarm.status === "joined" ? "done" : "acting",
        statusText: alarm.statusText,
        reason: `An alarm by ${alarm.channelLabel}${alarm.from ? ` from ${alarm.from}` : ""} ${found.hits.length ? `matched ${words(found.hits)} of` : "was sent for"} the runbook “${scenario.name}”. ${alarm.statusText}.`,
      })
      .catch((error) => console.error("[alarms] decision log:", error.message));
    alarm.decisionId = decision?.id ?? null;
    console.log(`[alarms] ${alarm.id} ${severity} by ${channel}${alarm.from ? ` from ${alarm.from}` : ""} -> ${alarm.status}${alarm.missionId ? ` ${alarm.missionId}` : ""} (${scenario.name})`);
    return this.#keep(alarm);
  }

  #keep(alarm) {
    this.#list = [alarm, ...this.#list].slice(0, MAX_ALARMS);
    this.emit("alarm", alarm);
    return alarm;
  }

  /** The edition's alarms raised in this server, newest first (what the 3D twin shows on its assets). */
  recent(edition = industry.active().id) {
    return this.#list.filter((a) => a.edition === edition);
  }

  /** The console's view: whether alarms are taken, the runbooks with their sample alarms and the recent alarms. */
  view() {
    const pack = industry.active();
    return {
      enabled: this.enabled,
      edition: { id: pack.id, name: pack.name },
      source: pack.alarms?.source ?? null,
      example: pack.alarms?.example ?? null,
      runbooks: this.#runbooks().map((s) => ({ id: s.id, name: s.name, leadAgent: s.leadAgent, match: s.trigger.signal.match, sample: this.sampleFor(s), group: s.industry === pack.id ? (pack.processes?.find((p) => p.name === s.name)?.group ?? null) : "Designed in the console" })),
      recent: this.#list.filter((a) => a.edition === pack.id).slice(0, 20),
    };
  }
}

export const networkAlarms = new NetworkAlarms();
