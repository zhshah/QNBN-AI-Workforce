import { EventEmitter } from "node:events";
import path from "node:path";
import { randomBytes } from "node:crypto";
import { chatJson } from "./azure.js";
import { config } from "./config.js";
import { crm } from "./crm.js";
import { AGENTS } from "./personas.js";
import { readJson, writeQueue } from "./store.js";

/**
 * The agents' long-term memory. After a conversation the AI keeps what is worth remembering about the guest (durable
 * preferences, needs, sensitivities; nothing transient), and after a mission what each contact agreed to. The next time
 * an agent talks to that guest or contact, the most relevant memories are in its instructions. Every memory can be
 * read, pinned, edited or forgotten in the Agent Studio.
 */

const FILE = path.join(import.meta.dirname, "..", "data", "agent-memory.json");
const MAX_PER_AGENT = 150;
const PHONE = /\+?\d[\d\s().-]{7,}\d/g;
const EMAIL = /[^\s@<>"]+@[^\s@<>"]+\.[a-z]{2,}/gi;
const clean = (text, max = 220) =>
  String(text ?? "")
    .replace(PHONE, "[number]")
    .replace(EMAIL, "[email]")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);

const SYSTEM = `You keep the long-term memory of a hotel's AI agent. From the summary of a conversation with a guest, extract at most 3 durable facts that will help the hotel serve this guest better in future conversations and stays: preferences, needs, sensitivities, celebrations, how they like to be contacted. Skip anything transient (today's request, times, a booking action already done) and anything not clearly stated. Write each fact in English, third person, max 140 characters, without phone numbers or card details. Return JSON {"memories": [{"text": "..."}]}; an empty list when nothing is worth remembering.`;

/** The memory section of an agent's instructions, exactly as the agent reads it (empty when there is nothing). */
export function briefText(items) {
  if (!items.length) return "";
  return `# What you remember (your memory from earlier conversations and missions; use it naturally, never read it out)\n${items.map((m) => `- ${m.subject?.name ? `${m.subject.name}: ` : ""}${m.text}`).join("\n")}`;
}

class AgentMemory extends EventEmitter {
  #items = [];
  #learned = new Set();
  #write = writeQueue(FILE, "agent memory");
  #queue = Promise.resolve();

  async load() {
    const data = await readJson(FILE);
    if (data?.version === 1) {
      this.#items = data.items ?? [];
      this.#learned = new Set(data.learned ?? []);
    }
  }

  #save() {
    this.emit("change");
    return this.#write(JSON.stringify({ version: 1, items: this.#items, learned: [...this.#learned].slice(-2000) }, null, 2));
  }

  list(agent) {
    return this.#items.filter((m) => m.agent === agent).sort((a, b) => b.pinned - a.pinned || b.at.localeCompare(a.at));
  }

  counts() {
    const out = {};
    for (const m of this.#items) out[m.agent] = (out[m.agent] ?? 0) + 1;
    return out;
  }

  async add(agent, { text, subject = null, source = { kind: "manual" }, pinned = false }) {
    const value = clean(text);
    if (value.length < 4) throw Object.assign(new Error("Write what the agent should remember"), { status: 400 });
    const same = this.#items.find((m) => m.agent === agent && m.subject?.id === subject?.id && m.text.toLowerCase() === value.toLowerCase());
    if (same) return same;
    const memory = { id: `MEM-${randomBytes(3).toString("hex").toUpperCase()}`, agent, subject, text: value, source, pinned: Boolean(pinned), at: new Date().toISOString(), used: 0 };
    this.#items.unshift(memory);
    const mine = this.#items.filter((m) => m.agent === agent && !m.pinned);
    if (mine.length > MAX_PER_AGENT) {
      const drop = new Set(mine.slice(MAX_PER_AGENT).map((m) => m.id));
      this.#items = this.#items.filter((m) => !drop.has(m.id));
    }
    await this.#save();
    return memory;
  }

  async update(id, { pinned, text }) {
    const m = this.#items.find((x) => x.id === id);
    if (!m) throw Object.assign(new Error("Memory not found"), { status: 404 });
    if (typeof pinned === "boolean") m.pinned = pinned;
    if (typeof text === "string" && clean(text).length >= 4) m.text = clean(text);
    await this.#save();
    return m;
  }

  async remove(id) {
    const before = this.#items.length;
    this.#items = this.#items.filter((x) => x.id !== id);
    if (this.#items.length === before) throw Object.assign(new Error("Memory not found"), { status: 404 });
    await this.#save();
  }

  /** Every memory of an agent goes (e.g. an agent deleted in the studio). */
  async forgetAgent(agent) {
    this.#items = this.#items.filter((x) => x.agent !== agent);
    await this.#save();
  }

  /** The memories most relevant to a conversation: pinned ones, then about this guest or contact, then the latest. */
  recall(agent, subjects = {}) {
    const unique = this.preview(agent, subjects);
    for (const m of unique) m.used = (m.used ?? 0) + 1;
    return unique;
  }

  /** What recall() would pick for the agent's next conversation, without counting it as used. */
  preview(agent, { guestId = null, contact = null, limit = 8 } = {}) {
    const learns = AGENTS[agent]?.memory !== false;
    const mine = this.list(agent).filter((m) => learns || m.pinned);
    const about = (m) => (guestId && m.subject?.type === "guest" && m.subject.id === guestId) || (contact && m.subject?.type === "contact" && m.subject.id === contact);
    const picked = [...mine.filter((m) => m.pinned && (!m.subject || about(m))), ...mine.filter((m) => about(m) && !m.pinned), ...mine.filter((m) => !m.subject && !m.pinned)];
    return [...new Map(picked.map((m) => [m.id, m])).values()].slice(0, limit);
  }

  /** A section for an agent's instructions (empty when there is nothing to remember). */
  brief(agent, subjects = {}) {
    return briefText(this.recall(agent, subjects));
  }

  /** After a conversation with a guest: keep what is worth remembering (once per conversation). */
  learnFromConversation(c) {
    if (!c?.aiNotes || !c.guestId || c.status !== "completed" || this.#learned.has(c.id) || !config.chat.deployment) return;
    const agent = AGENTS[c.agentKey] ? c.agentKey : "concierge";
    if (AGENTS[agent]?.memory === false) return;
    this.#learned.add(c.id);
    this.#queue = this.#queue
      .then(async () => {
        const guest = crm.get(c.guestId);
        if (!guest) return;
        const n = c.aiNotes;
        const result = await chatJson(
          [
            { role: "system", content: SYSTEM },
            { role: "user", content: JSON.stringify({ guest: guest.fullName, channel: c.channel, summary: n.summary, keyPoints: n.keyPoints, commitments: n.commitments, topics: n.topics, sentiment: n.sentiment }) },
          ],
          { maxTokens: 1200 },
        );
        for (const m of (Array.isArray(result?.memories) ? result.memories : []).slice(0, 3)) {
          if (typeof m?.text === "string" && m.text.trim()) await this.add(agent, { text: m.text, subject: { type: "guest", id: guest.id, name: guest.fullName }, source: { kind: "conversation", id: c.id, channel: c.channel } });
        }
      })
      .catch((error) => console.error("[memory] could not learn from a conversation:", error.message));
  }

  /** After a mission: what each contact agreed to, for the agent who called them. */
  learnFromMission(w) {
    if (w?.status !== "completed" || this.#learned.has(w.id)) return;
    this.#learned.add(w.id);
    const facts = [];
    const d = w.data ?? {};
    if (d.schedule?.accepted && d.schedule.engineer) facts.push({ agent: w.lead, contact: d.insight?.contact, name: d.schedule.engineer, text: `Accepted ${d.insight?.action?.trade ?? "a"} job for "${d.insight?.title}" in the window ${d.schedule.window}${d.schedule.notes ? ` (${d.schedule.notes})` : ""}` });
    for (const e of d.log ?? []) if (e.type === "call" && e.outcome && e.contactName) facts.push({ agent: d.scenario?.steps?.find((s) => s.id === e.stepId)?.agent ?? w.lead, contact: d.scenario?.steps?.find((s) => s.id === e.stepId)?.contact, name: e.contactName, text: `${e.label}${Object.keys(e.answers ?? {}).length ? ` · ${Object.entries(e.answers).map(([k, v]) => `${k}: ${v}`).join("; ")}` : ""} ("${d.scenario?.name ?? w.label}")` });
    for (const f of facts.slice(0, 4)) {
      if (!f.agent || !f.contact || f.contact === "guest" || AGENTS[f.agent]?.memory === false) continue;
      this.add(f.agent, { text: f.text, subject: { type: "contact", id: f.contact, name: f.name }, source: { kind: "mission", id: w.id } }).catch(() => {});
    }
    this.#save().catch(() => {});
  }
}

export const agentMemory = new AgentMemory();
