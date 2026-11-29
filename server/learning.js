import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { chatJson } from "./azure.js";
import { hotelClock } from "./clock.js";
import { config } from "./config.js";
import { industry } from "./industry.js";
import { AGENTS } from "./personas.js";
import { readJson, writeQueue } from "./store.js";
import { workflows } from "./workflows.js";

/**
 * Learning: the workforce gets better from its own work, under people's control. When a mission ends, the AI writes a
 * short retrospective (what worked, what slowed it, how long it took) and proposes lessons ("when X, do Y"). A lesson
 * changes nothing until a person approves it; approved lessons are given to the AI Orchestrator and the Decision Room
 * when they fit the work at hand, and every use is counted. People can teach a lesson directly, edit or retire one.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "learning.json");
const FINAL = new Set(["completed", "rejected", "cancelled", "needs_attention"]);
const MAX_LESSONS = 200;
const MAX_RETROS = 120;
const MAX_PER_HOUR = 20;
const STOP = new Set("a an the and or of to in on for with at by from is are be it its this that when then do does did not no yes than as into after before over under about their there they them we our you your".split(" "));
const newId = (prefix) => `${prefix}-${randomBytes(3).toString("hex").toUpperCase()}`;
const clip = (text, max) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const nowIso = () => new Date().toISOString();
const fail = (message, status) => Object.assign(new Error(message), { status });
const words = (text) => new Set(String(text ?? "").toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, " ").split(/\s+/).filter((w) => w.length > 2 && !STOP.has(w)));
const similar = (a, b) => {
  const x = words(a);
  const y = words(b);
  const common = [...x].filter((w) => y.has(w)).length;
  return common / Math.max(1, Math.min(x.size, y.size));
};

const L = (text, topics, agents = [], evidence = null) => ({ text, topics, agents, evidence });
const SEED = {
  telecom: [
    L("When a cable is cut where an Ashghal dig permit is active, ask Ashghal's permits agent for the permit holder first: it names the contractor at fault and starts cost recovery in the same hour.", ["permit", "excavation", "cut", "ashghal", "recovery", "contractor"], ["operations"], "6 major incidents in 90 days: QAR 412,000 recovered where the holder was named on day one"),
    L("For Critical-SLA clients (UGN, health, security), splice their fibres first through a temporary closure: it protects their 6-hour deadline while the full repair continues.", ["critical", "splice", "sla", "government", "health", "moi", "hmc"], ["operations"], "Credits on Critical services fell to zero in the incidents handled this way"),
    L("Notify the CRA's compliance agent within the hour of a major incident and update it every 4 hours: late notification was the last audit's main finding.", ["cra", "regulator", "incident", "notify", "compliance"], ["finance", "operations"]),
    L("After 20:00, for cuts south of Doha, Gulf FiberWorks' night crew C (Al Wakrah) arrives about 40 minutes sooner than crew A: ask for crew C by name.", ["crew", "night", "south", "wakrah", "gulf", "fiberworks"], ["operations"], "Field jobs: median travel 31 min (crew C) vs 72 min (crew A) to the south"),
    L("Orders that wait on excavation permits slip most: request the permit at the Quoted stage, not after approval; it saves about 4 working days of supply time.", ["order", "permit", "supply", "r5", "quoted"], ["frontoffice"]),
    L("Water-ingress alarms on a closure after rain become a break within 48 hours about one time in three: book the reseal for the next working day instead of waiting.", ["water", "closure", "rain", "predictive", "humidity"], ["operations"]),
  ],
  hospitality: [
    L("For VIPs on late flights, book the limousine 45 minutes before landing, not at landing: guests waited 18 minutes less.", ["vip", "flight", "airport", "limousine", "transfer", "karwa"], ["transport"]),
    L("When a chiller degrades during an event, move the load to the standby chiller first and repair after midnight: no guest complaints in the last three cases.", ["chiller", "event", "cooling", "standby", "repair"], ["operations"]),
    L("Guests unhappy with their room's temperature accept a room move more readily when it comes with a complimentary late check-out.", ["room", "temperature", "complaint", "move", "ac"], ["concierge"]),
    L("Send the engineer's ETA to the guest on WhatsApp as soon as the engineer confirms it: it halved follow-up calls to the front desk.", ["engineer", "eta", "whatsapp", "guest", "repair"], ["concierge", "operations"]),
  ],
};

class Learning extends EventEmitter {
  #lessons = [];
  #retros = [];
  #seen = new Set();
  #queue = Promise.resolve();
  #recent = [];
  #write = writeQueue(FILE, "learning");

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      this.#lessons = data.lessons ?? [];
      this.#retros = data.retros ?? [];
    }
    for (const r of this.#retros) this.#seen.add(r.missionId);
    // Missions that ended before the app started are not looked back on.
    for (const w of workflows.list()) if (FINAL.has(w.status)) this.#seen.add(w.id);
    this.#seed();
    industry.on?.("change", () => this.#seed());
    workflows.on("workflow", (w) => this.#onMission(w));
  }

  #save() {
    return this.#write(JSON.stringify({ version: 1, lessons: this.#lessons.slice(0, MAX_LESSONS), retros: this.#retros.slice(0, MAX_RETROS) }, null, 1));
  }

  #seed() {
    const edition = industry.active().id;
    if (this.#lessons.some((l) => l.edition === edition && l.source === "seed")) return;
    for (const s of SEED[edition] ?? []) this.#lessons.push({ id: newId("LS"), ...s, edition, status: "active", source: "seed", confidence: 0.8, createdAt: nowIso(), approvedBy: "Built in", approvedAt: nowIso(), uses: 0, lastUsedAt: null, seen: 1 });
    this.#save();
  }

  #here(status = null) {
    const edition = industry.active().id;
    return this.#lessons.filter((l) => l.edition === edition && (!status || l.status === status));
  }

  /** The approved lessons that fit some work (by its words), best first; `use` counts them as used. */
  relevant(text, n = 5, { use = false } = {}) {
    const asked = words(text);
    const scored = this.#here("active")
      .map((l) => ({ l, score: [...new Set([...l.topics, ...words(l.text)])].filter((w) => asked.has(w)).length + (l.topics.some((t) => asked.has(t)) ? 1 : 0) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || b.l.uses - a.l.uses)
      .slice(0, n)
      .map((x) => x.l);
    if (use && scored.length) {
      for (const l of scored) Object.assign(l, { uses: (l.uses ?? 0) + 1, lastUsedAt: nowIso() });
      this.#save();
    }
    return scored;
  }

  /** Counts lessons as used (a plan was proposed with them in front of the AI). */
  markUsed(ids) {
    const used = this.#lessons.filter((l) => ids.includes(l.id));
    for (const l of used) Object.assign(l, { uses: (l.uses ?? 0) + 1, lastUsedAt: nowIso() });
    if (used.length) {
      this.#save();
      this.emit("change");
    }
  }

  #onMission(w) {
    if (!FINAL.has(w.status) || this.#seen.has(w.id) || w.data?.autopilot) return;
    if (w.status === "needs_attention" && workflows.canRetry(w)) return;
    this.#seen.add(w.id);
    if ((w.steps?.length ?? 0) < 2 || !config.chat.endpoint) return;
    this.#recent = this.#recent.filter((t) => Date.now() - t < 3_600_000);
    if (this.#recent.length >= MAX_PER_HOUR) return;
    this.#recent.push(Date.now());
    this.#queue = this.#queue.then(() => this.#retro(w.id)).catch((error) => console.warn("[learning] retrospective:", error.message));
  }

  /** The AI looks back on a finished mission and proposes lessons for a person to review. */
  async #retro(id) {
    const w = workflows.get(id);
    if (!w) return;
    const minutes = Math.max(1, Math.round((Date.parse(w.updatedAt) - Date.parse(w.createdAt)) / 60_000));
    const record = {
      title: w.title,
      kind: w.label,
      lead: AGENTS[w.lead]?.name ?? w.lead,
      trigger: w.trigger,
      outcome: w.status,
      result: w.statusText,
      minutes,
      steps: (w.steps ?? []).slice(0, 25).map((s) => ({ who: AGENTS[s.actor]?.name ?? s.actor ?? null, step: clip(s.title, 120), status: s.status, detail: clip(s.detail, 200) })),
      blocked: (w.access?.blocked ?? []).map((b) => clip(b.text, 160)),
    };
    const known = this.#here("active").map((l) => l.text).slice(0, 12);
    const reply = await chatJson(
      [
        { role: "system", content: `You review a finished mission of ${config.hotel.name}'s AI workforce (agents and people working together) and write a short retrospective. Then propose at most 2 lessons that would make the next similar mission faster, cheaper or better for the customer: each a rule of the form "When …, do …", specific, grounded in this mission's facts (who answered, what was slow, what was blocked, which partner helped). No lesson if nothing generalises. Do not repeat these existing lessons: ${JSON.stringify(known)}. Agents: ${Object.values(AGENTS).map((a) => `${a.key} (${a.name})`).join(", ")}. Return JSON only: {"summary": "one sentence", "wentWell": ["..."], "slowedDown": ["..."], "lessons": [{"text": "When …, do …", "topics": ["5-8 lowercase keywords"], "agents": ["agent keys it applies to"], "confidence": 0.0-1.0}]}` },
        { role: "user", content: JSON.stringify(record).slice(0, 7000) },
      ],
      { maxTokens: 1800, timeoutMs: 45_000 },
    );
    const retro = { id: newId("RT"), edition: industry.active().id, missionId: w.id, title: clip(w.title, 120), lead: w.lead, outcome: w.status, minutes, summary: clip(reply?.summary, 300), wentWell: (reply?.wentWell ?? []).slice(0, 4).map((x) => clip(x, 200)), slowedDown: (reply?.slowedDown ?? []).slice(0, 4).map((x) => clip(x, 200)), lessonIds: [], at: nowIso(), clock: hotelClock.hhmm() };
    for (const x of (reply?.lessons ?? []).slice(0, 2)) {
      const text = clip(x.text, 300);
      if (text.length < 20) continue;
      const same = this.#here().find((l) => similar(l.text, text) >= 0.6);
      if (same) {
        same.seen = (same.seen ?? 1) + 1;
        same.evidence = clip(`${same.evidence ? `${same.evidence}; ` : ""}also seen in ${w.id}`, 400);
        retro.lessonIds.push(same.id);
        continue;
      }
      const lesson = { id: newId("LS"), text, topics: (x.topics ?? []).slice(0, 8).map((t) => clip(String(t).toLowerCase(), 30)).filter(Boolean), agents: (x.agents ?? []).filter((k) => AGENTS[k]).slice(0, 4), edition: industry.active().id, status: "proposed", source: "mission", confidence: Math.min(1, Math.max(0, Number(x.confidence) || 0.6)), evidence: `${w.id}: ${clip(w.title, 100)} (${w.status}, ${minutes} min)`, missionId: w.id, createdAt: nowIso(), approvedBy: null, approvedAt: null, uses: 0, lastUsedAt: null, seen: 1 };
      this.#lessons.unshift(lesson);
      retro.lessonIds.push(lesson.id);
    }
    this.#retros.unshift(retro);
    this.#retros.length = Math.min(this.#retros.length, MAX_RETROS);
    this.#save();
    this.emit("change");
    console.log(`[learning] ${w.id}: retrospective with ${retro.lessonIds.length} lesson(s)`);
  }

  // ---------- people decide ----------

  review(id, { decision, text = null }, identity) {
    const l = this.#lessons.find((x) => x.id === id);
    if (!l) throw fail("No such lesson", 404);
    if (decision === "approve") Object.assign(l, { status: "active", approvedBy: identity.name, approvedAt: nowIso(), ...(text ? { text: clip(text, 300) } : {}) });
    else if (decision === "retire") Object.assign(l, { status: "retired", retiredBy: identity.name, retiredAt: nowIso() });
    else if (decision === "reject") Object.assign(l, { status: "rejected", rejectedBy: identity.name, rejectedAt: nowIso() });
    else if (decision === "edit" && text) l.text = clip(text, 300);
    else throw fail("Approve, edit, retire or reject", 400);
    this.#save();
    this.emit("change");
    return l;
  }

  teach({ text, topics = [] }, identity) {
    const t = clip(text, 300);
    if (t.length < 20) throw fail("Write the lesson as a rule: “When …, do …”", 400);
    const lesson = { id: newId("LS"), text: t, topics: (Array.isArray(topics) && topics.length ? topics : [...words(t)].slice(0, 8)).map((x) => clip(String(x).toLowerCase(), 30)), agents: [], edition: industry.active().id, status: "active", source: "person", confidence: 0.9, evidence: `Taught by ${identity.name}`, createdAt: nowIso(), approvedBy: identity.name, approvedAt: nowIso(), uses: 0, lastUsedAt: null, seen: 1 };
    this.#lessons.unshift(lesson);
    this.#save();
    this.emit("change");
    return lesson;
  }

  view() {
    const here = this.#here();
    const ids = new Set(here.map((l) => l.id));
    return {
      edition: industry.active().id,
      lessons: here.filter((l) => l.status !== "rejected"),
      retros: this.#retros.filter((r) => !r.edition || r.edition === industry.active().id).slice(0, 30),
      stats: { active: here.filter((l) => l.status === "active").length, proposed: here.filter((l) => l.status === "proposed").length, uses: here.reduce((s, l) => s + (l.uses ?? 0), 0), retros: this.#retros.filter((r) => !r.edition || r.edition === industry.active().id).length, learnedFromMissions: here.filter((l) => l.source === "mission" && l.status === "active").length },
    };
  }
}

export const learning = new Learning();
