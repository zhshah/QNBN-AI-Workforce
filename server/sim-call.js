import { EventEmitter } from "node:events";
import { randomUUID } from "node:crypto";
import { config } from "./config.js";
import { chatText, chatWithTools, contentFiltered, signInExpired } from "./azure.js";
import { crm, fullName } from "./crm.js";
import { toolHandlers } from "./agent.js";
import { addressee, Conference } from "./conference.js";
import { liveCalls } from "./live-calls.js";
import { firstName } from "./playbooks/common.js";
import { workflows } from "./workflows.js";
import { writeConversationNotes } from "./voice-agent.js";
import { toolDoing } from "./tool-phrases.js";

// The person called "picks up" after a ring, as on the app's rehearsal calls.
const RING_MS = 1800;
// A line stays on the consoles about as long as it takes to say, within these bounds, so a simulated call is visibly live
// for a minute or so.
const LINE_MIN_MS = 1500;
const LINE_MAX_MS = 4000;
const MS_PER_WORD = 250;
const MAX_AGENT_TURNS = 12;
const MAX_TOOL_ROUNDS = 4;
// Reasoning models spend part of these on thinking.
const AGENT_TOKENS = 3000;
const STAND_IN_TOKENS = 1500;
const STYLE =
  "This phone call runs as a text simulation: every message you write is spoken on the call. Write only the words you say, one to three short sentences per turn, in plain English: no names, labels, stage directions, lists or markdown.";
const RING = "(Your phone is ringing. Answer it in one short line.)";
const GOODBYE = "They are still on the line. Say one short, warm goodbye sentence. Do not mention ending the call.";
const ROLES = { agent: "agent", guest: "guest", partner: "participant" };
// Azure OpenAI's content filter now and then refuses a long, harmless call about cable cuts, trenches and crews: that turn
// is asked once more with the instructions and the recent lines only, and a refusal after that ends the call politely
// with what was already agreed (MIN_LINES_KEPT lines or more) instead of failing it.
const RECENT_MESSAGES = 8;
const MIN_LINES_KEPT = 4;
const PLAIN = "Keep to plain, professional operational language: what is agreed, the next step and when.";

const failure = (status, message) => Object.assign(new Error(message), { status });
const agentFields = (agent) => ({ agentKey: agent.key, agentName: agent.name, agentTitle: agent.title, agentTone: agent.tone });
const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// One line for the conversation record: an HTTP error's JSON body stays in the server log.
const reasonOf = (error) => (signInExpired(error) ? "the app's Azure sign-in has expired" : String(error?.message ?? error).replace(/\{[\s\S]*$/, "").replace(/\s+/g, " ").trim().replace(/:$/, "").slice(0, 160));

/** Only the words said: no "Name:" label in front (the dialogue shows the others' lines that way) and no quotes around them. */
function spoken(text, names) {
  const own = names.filter(Boolean).flatMap((name) => [name, firstName(name)]);
  const label = new RegExp(`^\\W*(?:${own.map(escape).join("|")})\\W*:\\s*`, "i");
  return String(text ?? "").replace(/\uFFFD/g, "").trim().replace(label, "").replace(/^"([^"]*)"$/, "$1").trim();
}

/** A second try's messages: the leading instructions and the recent ones (never a tool result without its call), then PLAIN. */
export function recentOnly(messages, keep = RECENT_MESSAGES) {
  let head = 0;
  while (head < messages.length && messages[head].role === "system") head++;
  let start = Math.max(head, messages.length - keep);
  while (start < messages.length && messages[start].role === "tool") start++;
  return [...messages.slice(0, head), ...messages.slice(start), { role: "system", content: PLAIN }];
}

/** A model call; refused by the content filter, asked once more with recentOnly(messages). */
async function askTwice(label, ask, messages) {
  try {
    return await ask(messages);
  } catch (error) {
    if (!contentFiltered(error)) throw error;
    console.warn(`${label}: ${error.message}; asking again with the recent lines only`);
    return ask(recentOnly(messages));
  }
}

/**
 * A background (autopilot) mission's call, simulated in text: the agent (the chat model with the call's real tools) and
 * the AI stand-in, plus a partner the agent adds on a three-way call, take turns. No phone line, no Voice Live session,
 * no recording. It is saved and finished like the voice call it stands for, and consoles follow it through the live-calls
 * hub (transcript and actions, no audio).
 */
class SimulatedCall extends EventEmitter {
  constructor(plan) {
    super();
    const { workflow, call, agent, contact } = plan;
    this.id = randomUUID();
    this.plan = plan;
    this.workflowId = workflow.id;
    this.callId = call.id;
    this.startedAt = new Date();
    this.transcript = [];
    this.lines = [];
    this.actions = new Map();
    this.ending = null;
    this.tools = plan.tools.map(({ name, description, parameters }) => ({ type: "function", function: { name, description, parameters } }));
    this.messages = [{ role: "system", content: `${plan.instructions}\n\n# This call\n${STYLE}` }];
    this.parties = { guest: { name: contact.name, aliases: [contact.name, contact.standIn?.name], instructions: plan.standIn.instructions, from: 0 } };
    if (plan.conference) {
      const partner = plan.conference.contact;
      this.parties.partner = { name: partner.name, aliases: [partner.name, partner.standIn?.name], instructions: plan.conference.standIn.instructions, from: 0 };
      this.conference = this.#conference(plan);
    }
    this.summary = {
      id: this.id,
      status: "preparing",
      startedAt: this.startedAt.toISOString(),
      connectedAt: null,
      endReason: null,
      channel: "agent",
      ...agentFields(agent),
      counterpart: contact.name,
      counterpartRole: contact.role,
      standIn: true,
      transport: "simulated",
      conference: this.conference?.view() ?? null,
      workflowId: workflow.id,
      callId: call.id,
      guestId: workflow.guestId,
      guestName: workflow.guestName,
      target: `${contact.name} · practice call: an AI plays them`,
      targetPhone: null,
      purposeLabel: call.title,
    };
  }

  get label() {
    return `[sim ${this.id.slice(0, 8)}]`;
  }

  async run() {
    const { agent, contact, call } = this.plan;
    console.log(`${this.label} ${agent.name} calls ${contact.name} (AI stand-in, simulated in text): ${call.title}`);
    let failed = null;
    try {
      this.#status("Preparing");
      await crm.saveConversation(this.#record());
      await workflows.callStarted(this.workflowId, this.callId, this.id);
      this.conference?.attachAgent(this);
      this.#status("Ringing");
      await this.#pause(RING_MS);
      if (!this.stopped) {
        this.connectedAt = new Date();
        await crm.updateConversation(this.id, (c) => (c.connectedAt = this.connectedAt.toISOString()));
        this.#status("Connected");
        await this.#converse();
      }
    } catch (error) {
      if (contentFiltered(error) && this.transcript.length >= MIN_LINES_KEPT) {
        // Refused twice: the call ends here, what was said and agreed stands (its notes are written from the transcript).
        console.warn(`${this.label} ${error.message} again: the call ends after ${this.transcript.length} lines with what was agreed`);
        this.endReason = "ended early: Azure OpenAI's content filter refused to continue the conversation";
        this.ending ??= { outcome: "completed", summary: `The call ended after ${this.transcript.length} lines, when Azure OpenAI's content filter refused to continue it; what was agreed before that stands (see the transcript).` };
      } else {
        failed = reasonOf(error);
        console.error(`${this.label} the simulated call failed: ${error.message}`);
      }
    }
    await this.#finish(failed);
  }

  /** An operator ended the call: it stops after the line in progress. */
  hangUp(reason) {
    if (!this.ended) {
      this.endReason ??= reason;
      this.stopped = true;
      clearTimeout(this.timer);
      this.wake?.();
    }
    return this.done;
  }

  /** A call-system note for the agent (someone joined or left the call). */
  note(text) {
    this.messages.push({ role: "system", content: text });
  }

  // The conference asks for this when a partner is added; text needs no transcription settings.
  useThreeWayTranscription() {}

  async #converse() {
    await this.#standInTurn("guest");
    for (let turn = 1; !this.stopped; turn++) {
      if (turn > MAX_AGENT_TURNS) return void (this.endReason = "the simulation reached its turn limit");
      const said = await this.#agentTurn();
      if (this.stopped || this.ending) return;
      if (["adding", "ringing"].includes(this.conference?.parties.partner.state)) {
        await this.#partnerJoins();
        continue;
      }
      if (!said) {
        this.note("[Call system] It is your turn to speak: reply to what was just said.");
        continue;
      }
      await this.#standInTurn(this.#nextSpeaker(said));
    }
  }

  /** The agent speaks and runs its tools until it hands the turn over; returns the last thing it said. */
  async #agentTurn() {
    let said = null;
    for (let round = 0; round < MAX_TOOL_ROUNDS && !this.stopped; round++) {
      let sent = this.messages;
      const reply = await askTwice(`${this.label} ${this.plan.agent.name}`, (messages) => chatWithTools((sent = messages), this.tools, { maxTokens: AGENT_TOKENS }), this.messages);
      // Once the filter has refused the whole call, the agent goes on with the shorter one.
      if (sent !== this.messages) this.messages = sent;
      if (this.stopped) break;
      const calls = reply.tool_calls ?? [];
      const text = spoken(reply.content, [this.plan.agent.name]);
      this.messages.push({ role: "assistant", content: reply.content ?? null, ...(calls.length ? { tool_calls: calls } : {}) });
      if (text) await this.#say("agent", (said = text));
      if (!calls.length) break;
      for (const call of calls) {
        const output = await this.#runTool(call.id, call.function?.name, call.function?.arguments);
        this.messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify(output) });
      }
      // As on a voice call: end_call without a goodbye in the same reply gets one more short line.
      if (this.ending) return text ? said : ((await this.#goodbye()) ?? said);
    }
    return said;
  }

  async #goodbye() {
    // A goodbye the content filter refuses is left unsaid: the call has already ended its business.
    const reply = await chatWithTools([...this.messages, { role: "system", content: GOODBYE }], this.tools, { maxTokens: AGENT_TOKENS, toolChoice: "none" }).catch((error) => {
      if (contentFiltered(error)) return null;
      throw error;
    });
    const text = spoken(reply?.content, [this.plan.agent.name]);
    if (!text || this.stopped) return null;
    this.messages.push({ role: "assistant", content: text });
    await this.#say("agent", text);
    return text;
  }

  async #standInTurn(slot) {
    const party = this.parties[slot];
    const messages = [{ role: "system", content: `${party.instructions}\n\n${STYLE}` }, ...this.#heardBy(slot)];
    let text = "";
    for (let attempt = 1; attempt <= 2 && !text && !this.stopped; attempt++) text = spoken(await askTwice(`${this.label} ${party.name} (AI stand-in)`, (list) => chatText(list, { maxTokens: STAND_IN_TOKENS * attempt }), messages), party.aliases);
    if (this.stopped) return;
    if (!text) throw new Error(`${party.name} (AI stand-in) did not answer`);
    this.lastSpeaker = slot;
    await this.#say(slot, text);
  }

  /** The call as one stand-in heard it, from when they joined: their own lines as the assistant, everyone else's as the user. */
  #heardBy(slot) {
    const messages = [{ role: "user", content: RING }];
    for (const line of this.lines.slice(this.parties[slot].from)) {
      if (line.slot === slot) messages.push({ role: "assistant", content: line.text });
      else messages.push({ role: "user", content: this.#threeWay ? `${line.name}: ${line.text}` : line.text });
    }
    return messages;
  }

  /** Who answers the agent: on a three-way call the person it named last (else the last to speak), otherwise the person called. */
  #nextSpeaker(text) {
    const { guest, partner } = this.conference?.parties ?? {};
    if (partner?.state !== "connected") return "guest";
    // The period of "Mr." ends no sentence: "...waiting for Mr. Carter?" is not said to Mr. Carter.
    const plain = text.replace(/\b(Mr|Ms|Mrs|Dr)\./g, "$1");
    return addressee(plain, { guest: guest.aliases, partner: partner.aliases }) ?? this.lastSpeaker ?? "guest";
  }

  /** The partner's phone rings, they join (the agent gets the call-system note) and answer. */
  async #partnerJoins() {
    await this.#pause(RING_MS);
    if (this.stopped) return;
    this.parties.partner.from = this.lines.length;
    this.conference.participantState("partner", "Connected");
    await this.#standInTurn("partner");
  }

  // Three people have been on the line: everyone's lines say who spoke.
  get #threeWay() {
    return Boolean(this.conference?.parties.partner.joinedClock);
  }

  /** One line of the call: shown on the consoles and saved on the conversation, then it "plays" for a moment. */
  async #say(slot, text) {
    const name = slot === "agent" ? this.plan.agent.name : this.parties[slot].name;
    const entry = { id: `sim-${this.transcript.length + 1}`, role: ROLES[slot], text, at: new Date().toISOString(), ...(slot === "partner" ? { speaker: name } : {}) };
    this.transcript.push(entry);
    this.lines.push({ slot, name, text });
    if (slot !== "agent") this.messages.push({ role: "user", content: this.#threeWay ? `${name}: ${text}` : text });
    const speaking = slot === "agent" ? { type: "agent.speaking" } : { type: "guest.speaking", who: slot };
    this.emit("ui", { type: "transcript.start", id: entry.id, role: entry.role, at: entry.at, speaker: entry.speaker ?? null });
    this.emit("ui", { type: "transcript.done", id: entry.id, role: entry.role, text, speaker: entry.speaker ?? null });
    this.emit("ui", { ...speaking, speaking: true });
    await crm.updateConversation(this.id, (c) => Object.assign(c, { transcript: [...this.transcript], actions: [...this.actions.values()] }));
    await this.#pause(Math.min(LINE_MAX_MS, Math.max(LINE_MIN_MS, text.split(/\s+/).length * MS_PER_WORD)));
    this.emit("ui", { ...speaking, speaking: false });
  }

  /** Runs a tool the agent called, as the voice agent does on a mission call; returns its output for the model. */
  async #runTool(toolCallId, name, rawArguments) {
    const id = `tool-${toolCallId}`;
    const action = { id, name, status: "running", label: toolDoing(name, rawArguments), at: new Date().toISOString() };
    this.actions.set(id, action);
    this.emit("ui", { type: "tool", ...action });
    const result = await this.#tool(name, rawArguments).catch((error) => {
      console.error(`${this.label} tool ${name} failed: ${error.message}`);
      return { output: { error: "The system could not complete this. Apologise and offer help from the front desk." }, label: `${name} failed`, failed: true };
    });
    Object.assign(action, { status: result.failed ? "error" : "done", label: result.label, detail: result.detail ?? null, crm: Boolean(result.crm), handoff: Boolean(result.handoff) });
    this.emit("ui", { type: "tool", ...action });
    if (result.end) this.ending = result.end;
    return result.output;
  }

  // The mission's own tools; end_call is shared by every conversation; adding or removing a partner is call control.
  async #tool(name, rawArguments) {
    let args;
    try {
      args = rawArguments ? JSON.parse(rawArguments) : {};
    } catch {
      return { output: { error: "The arguments were not valid JSON: call the tool again with the complete details." }, label: `${name} was cut off; retrying`, failed: true };
    }
    if (["add_to_call", "remove_from_call"].includes(name)) {
      const refused = name === "add_to_call" ? await workflows.conferenceGate(this.workflowId, this.callId) : null;
      if (refused) return refused;
      return this.conference ? this.conference.tool(name, args) : { output: { error: "No one can be added to this call." }, label: `${name} is not available on this call`, failed: true };
    }
    if (name !== "end_call") return workflows.runTool(this.workflowId, this.callId, name, args);
    return toolHandlers.end_call({ guestId: this.plan.workflow.guestId, callId: this.id, channel: "agent", workflowId: this.workflowId }, args);
  }

  #conference(plan) {
    const party = plan.conference;
    const conference = new Conference({
      workflowId: plan.workflow.id,
      callId: plan.call.id,
      guest: { name: plan.contact.name, kind: "ai", standIn: plan.standIn },
      partner: { key: party.contact.key, name: party.contact.name, role: party.contact.role, organisation: party.contact.organisation, kind: "ai", phone: null, userId: null, standIn: party.standIn },
    });
    // Added: their phone rings and they join on the next turn (#partnerJoins). Removed: they leave at once.
    conference.on("request", ({ type }) => conference.participantState("partner", type === "participant.add" ? "Ringing" : "Disconnected"));
    return conference;
  }

  #status(status, endReason = null) {
    const names = { Preparing: "preparing", Ringing: "ringing", Connected: "live", Disconnected: "ended" };
    Object.assign(this.summary, { status: names[status] }, status === "Connected" ? { connectedAt: new Date().toISOString() } : {}, endReason ? { endReason } : {});
    this.emit("ui", { type: "status", status, endReason });
    this.emit("summary");
  }

  #pause(ms) {
    return new Promise((resolve) => {
      this.wake = resolve;
      this.timer = setTimeout(resolve, this.stopped ? 0 : ms);
    });
  }

  /** The conversation record, as the voice agent saves an agent call. */
  #record() {
    const { workflow, call, agent, contact } = this.plan;
    const guest = workflow.guestId ? crm.get(workflow.guestId) : null;
    return {
      id: this.id,
      channel: "agent",
      status: "live",
      guestId: workflow.guestId,
      guestName: guest ? fullName(guest) : null,
      purpose: "agent_call",
      purposeLabel: call.title,
      simulated: true,
      transport: "simulated",
      standIn: true,
      aiGuest: false,
      agentName: agent.name,
      agentKey: agent.key,
      counterpart: `${contact.name} (AI stand-in)`,
      counterpartRole: contact.role,
      caller: null,
      workflowId: workflow.id,
      models: { voice: null, notes: config.chat.deployment || null, avatar: null },
      startedAt: this.startedAt.toISOString(),
      connectedAt: null,
      endedAt: null,
      durationSec: 0,
      outcome: null,
      summary: "",
      endReason: null,
      transcript: [],
      actions: [],
      recording: null,
      conference: null,
      aiNotes: null,
    };
  }

  /** Saves the call and moves the mission on, as the voice agent's finish() does; never leaves the mission waiting. */
  async #finish(failed) {
    if (this.ended) return;
    this.ended = true;
    clearTimeout(this.timer);
    this.conference?.close();
    const reason = failed ? `the simulation failed (${failed})` : (this.endReason ?? "agent ended the call");
    this.#status("Disconnected", reason);
    const endedAt = new Date();
    const transcript = this.transcript.filter((entry) => entry.text);
    const guest = this.plan.workflow.guestId ? crm.get(this.plan.workflow.guestId) : null;
    const final = {
      status: "completed",
      guestId: this.plan.workflow.guestId,
      guestName: guest ? fullName(guest) : null,
      endedAt: endedAt.toISOString(),
      durationSec: this.connectedAt ? Math.round((endedAt - this.connectedAt) / 1000) : 0,
      outcome: failed ? "failed" : (this.ending?.outcome ?? (this.connectedAt ? "ended_by_guest" : "not_connected")),
      summary: failed ? `The simulated call could not continue: ${failed}.` : (this.ending?.summary ?? (this.connectedAt ? "" : `Did not connect (${reason}).`)),
      endReason: reason,
      transcript,
      actions: [...this.actions.values()],
    };
    let record = null;
    try {
      record = await crm.updateConversation(this.id, (c) => Object.assign(c, final));
    } catch (error) {
      console.error(`${this.label} could not save the conversation: ${error.message}`);
    }
    console.log(`${this.label} ended: ${reason} · ${transcript.length} lines · outcome ${final.outcome}`);
    workflows
      .callFinished(this.workflowId, this.callId, record)
      .then(() => workflows.releaseHandoffs(this.id))
      .catch((error) => console.error("[workflow] hand-off failed:", error.message));
    if (record && config.chat.deployment && transcript.length > 1) writeConversationNotes(record).catch((error) => console.error(`${this.label} AI summary failed:`, error.message));
    this.emit("ended");
  }
}

/**
 * Places a background (autopilot) mission's queued call as a text simulation and returns its live summary; the call goes
 * on by itself and moves the mission on when it ends.
 */
export async function runSimulatedCall(workflowId, callId) {
  if (!(await workflows.claimCall(workflowId, callId, "ai"))) throw failure(409, "This call is not waiting to be placed.");
  let call;
  try {
    const plan = workflows.callSession(workflowId, callId);
    if (!plan?.standIn || !plan.contact) throw new Error(`no AI stand-in is defined for ${plan?.call.title ?? callId}`);
    call = new SimulatedCall(plan);
  } catch (error) {
    // Not unclaimed: the dialer would try it again every few seconds. Retry places it again.
    await workflows.callNotStarted(workflowId, callId).catch(() => {});
    throw error;
  }
  liveCalls.add(call);
  call.done = call.run();
  return call.summary;
}
