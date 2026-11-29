import { EventEmitter } from "node:events";
import { config } from "./config.js";
import { signInExpired } from "./azure.js";
import { aiControl, withAi } from "./ai-control.js";
import { crm, fullName } from "./crm.js";
import { PURPOSES } from "./agent.js";
import { AGENTS } from "./personas.js";
import { VoiceAgentCall } from "./voice-agent.js";
import { GATED_SILENCE_MS, PcmLine, RehearsalFloor, StandInSession } from "./standin.js";
import { Conference } from "./conference.js";
import { resolveContact, systemWorkHeld, waitingGuestPhone, workflows } from "./workflows.js";
import { AcsLeg, rejectIncoming } from "./acs-leg.js";
import { Mixer, mix } from "./mixer.js";
import { StereoRecorder, saveRecording } from "./recorder.js";
import { liveCalls } from "./live-calls.js";
import { callSettings } from "./call-settings.js";
import { peopleWith, toE164 } from "./whatsapp.js";
import { rehearsalPlan } from "./scenarios.js";
import { runSimulatedCall } from "./sim-call.js";
import { agentAccess } from "./agent-access.js";

const BYTES_PER_MS = 48;
// The AI's goodbye is queued in ACS faster than real time: the call stays up until it has played, plus this margin.
const HANGUP_TAIL_MS = 1200;
// On rehearsals the AI stand-in "picks up" after a ring, which also lets the consoles show the call ringing.
const RING_MS = 1800;
const GOODBYE_FALLBACK_MS = 15_000;
// Mission calls this app runs at the same time at most; more wait their turn.
const MAX_MISSION_CALLS = 3;
// Background (autopilot) missions' simulated calls at the same time at most, apart from the voice calls above.
const MAX_SIMULATED_CALLS = 2;
const DIAL_CHECK_MS = 2000;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const silent = (pcm) => {
  for (let i = 0; i < pcm.length; i++) if (pcm[i]) return false;
  return true;
};
const failure = (status, message) => Object.assign(new Error(message), { status });
const agentFields = (agent) => ({ agentKey: agent.key, agentName: agent.name, agentTitle: agent.title, agentTone: agent.tone });
const startError = (error) => (error?.aiBlocked ? `Could not start the call: ${error.message}` : signInExpired(error) ? "Could not start the call: the app's cloud sign-in has expired." : "Could not start the call. See the server log.");

/**
 * One conversation the app runs: the AI agent's voice session and whatever carries the other side (a phone line over
 * ACS, or AI stand-ins mixed in the app). Emits "ui" (console events), "audio" (track, pcm), "audio-clear" (track),
 * "summary" and "ended". Consoles only follow it; closing every browser changes nothing.
 */
class CallSession extends EventEmitter {
  constructor(call, summary) {
    super();
    this.call = call;
    this.id = call.id;
    this.recorder = new StereoRecorder();
    this.summary = { id: call.id, status: "preparing", startedAt: new Date().toISOString(), connectedAt: null, endReason: null, ...summary };
    call.on("ui", (event) => this.emit("ui", event));
    // No one may be watching: errors go to the server log too.
    call.on("ui", (event) => event.type === "error" && console.error(`${this.label} ${event.message}`));
  }

  get label() {
    return `[call ${this.id.slice(0, 8)}]`;
  }

  /** Call states as the consoles name them (the ACS Calling SDK's): Preparing, Connecting, Ringing, Connected, Disconnected. */
  status(status, endReason = null) {
    const names = { Preparing: "preparing", Connecting: "dialing", Ringing: "ringing", Connected: "live", Disconnected: "ended" };
    Object.assign(this.summary, { status: names[status] }, status === "Connected" ? { connectedAt: new Date().toISOString() } : {}, endReason ? { endReason } : {});
    this.emit("ui", { type: "status", status, endReason });
    this.emit("summary");
    if (status === "Connected") this.emit("ui", { type: "recording", status: "recording" });
  }

  /** Who is on the right channel of the recording. */
  channels() {
    const partner = this.conference?.parties.partner;
    const other = this.summary.inbound ? "caller" : (this.summary.counterpart ?? this.summary.guestName ?? "guest");
    const who = partner?.joinedClock ? `${other} and ${partner.name} (three-way call)` : other;
    return `stereo: left = AI agent, right = ${who}${this.summary.standIn ? " · AI stand-ins (rehearsal)" : ""} · recorded by the app`;
  }

  async finishCall(reason) {
    if (!this.opened) return void this.call.abort();
    await this.call.finish({ endReason: reason });
    if (!this.call.connectedAt) return;
    this.emit("ui", { type: "recording", status: "saving" });
    try {
      const saved = await saveRecording(this.id, this.recorder, this.channels());
      this.emit("ui", { type: "recording", status: saved ? "saved" : "failed" });
    } catch (error) {
      console.error(`${this.label} the recording could not be saved: ${error.message}`);
      this.emit("ui", { type: "recording", status: "failed" });
    }
  }

  async end(reason) {
    if (this.ended) return;
    this.ended = true;
    reason = this.endReason ?? reason;
    this.stop();
    this.status("Disconnected", reason);
    console.log(`${this.label} call ended: ${reason}`);
    await this.finishCall(reason);
    this.emit("ended");
  }

  hangUp(reason) {
    this.endReason ??= reason;
    return this.end(reason);
  }
}

/**
 * The AI agent on a real phone call over ACS: a call to the hotel it answered, or a call it placed (a guest, a colleague,
 * a partner). On a three-way call a real phone is added through ACS; an AI partner joins through the app's mixer and is
 * heard on the line through the agent's own connection.
 */
class PhoneSession extends CallSession {
  constructor({ call, summary, conference = null }) {
    super(call, summary);
    this.conference = conference;
    this.leg = new AcsLeg(this.label);
    this.playEnd = 0;
    this.leg.on("audio", (pcm, quiet) => this.#heard(pcm, quiet));
    this.leg.on("connected", () => this.#ready());
    this.leg.on("media", () => this.#ready());
    this.leg.on("disconnected", (reason) => this.end(this.call.connectedAt ? "the other side hung up" : `not answered${reason ? ` (${reason})` : ""}`));
    this.leg.on("media-closed", () => this.end(this.call.connectedAt ? "the other side hung up" : "the call ended"));
    this.leg.on("failed", (reason) => this.hangUp(reason));
    call.on("audio", (pcm) => this.#play(pcm));
    call.on("clear-audio", () => this.#stopPlayback());
    call.on("hangup", () => this.#hangUpAfterGoodbye());
    if (conference) this.#joinConference();
  }

  /** A call to the hotel that ACS has just let this app answer. */
  async answered() {
    this.status("Preparing");
    await this.#open();
  }

  async dial(phone) {
    this.status("Preparing");
    await this.#open();
    if (this.ended) return;
    this.status("Connecting");
    await this.leg.dial(phone);
  }

  async hangUp(reason) {
    this.endReason ??= reason;
    await this.leg.hangUp();
    await this.end(reason);
  }

  stop() {
    this.mixer?.stop();
    this.conference?.close();
    this.leg.close();
  }

  async #open() {
    const partner = this.conference?.parties.partner;
    const [, standIn] = await Promise.all([this.call.open(), partner?.kind === "ai" ? this.conference.openStandIn("partner") : null]);
    this.opened = true;
    standIn?.on("audio", (pcm) => this.partnerOn && this.#partnerSpoke(pcm));
    standIn?.on("clear", () => this.#partnerCut());
    this.#ready();
  }

  // The agent starts once its session is open, the call is connected and its audio is flowing.
  #ready() {
    if (this.began || this.ended || !this.opened || !this.leg.connected || !this.leg.socket) return;
    this.began = true;
    this.call.begin();
    this.mixer?.start();
    this.status("Connected");
  }

  #play(pcm) {
    const at = Math.max(this.playEnd, Date.now());
    this.playEnd = at + pcm.length / BYTES_PER_MS;
    this.leg.send(pcm);
    if (this.mixer) return void this.mixer.push("agent", pcm);
    this.recorder.agent(pcm, at);
    this.emit("audio", "agent", pcm);
  }

  #heard(pcm, quiet) {
    if (this.mixer) return void this.mixer.push("line", pcm);
    this.recorder.other(pcm, Date.now());
    this.call.sendAudio(pcm);
    if (!quiet) this.emit("audio", "other", pcm);
  }

  #stopPlayback() {
    const now = Date.now();
    this.playEnd = now;
    this.leg.stopAudio();
    if (this.mixer) this.mixer.clear("agent");
    else this.recorder.cutAgent(now);
    this.emit("audio-clear", "agent");
  }

  #hangUpAfterGoodbye() {
    if (this.hangingUp) return;
    this.hangingUp = true;
    const reason = this.summary.inbound ? "the hotel ended the call" : "agent ended the call";
    setTimeout(() => this.hangUp(reason), Math.max(0, this.playEnd - Date.now()) + HANGUP_TAIL_MS);
  }

  // ---- three-way calls ----
  #joinConference() {
    const conference = this.conference;
    const partner = conference.parties.partner;
    const partnerDigits = String(partner.phone ?? "").replace(/[^\d]/g, "");
    conference.attachAgent(this.call);
    conference.on("request", (request) => this.#participantRequest(request).catch((error) => console.error(`${this.label} participant request failed: ${error.message}`)));
    this.leg.on("participant", ({ phone, state, reason }) => partnerDigits && phone === partnerDigits && conference.participantState("partner", state, reason));
    this.leg.on("participants", (phones) => partnerDigits && partner.state === "connected" && !phones.includes(partnerDigits) && conference.participantState("partner", "Disconnected"));
    if (partner.kind !== "ai") return;
    // The AI partner hears the line and the agent; the agent hears the line and the AI partner.
    this.mixer = new Mixer((frames) => this.#mixed(frames));
    this.mixer.add("agent", { sink: (pcm) => this.call.sendAudio(pcm) });
    this.mixer.add("line", { live: true });
  }

  async #participantRequest({ type }) {
    const conference = this.conference;
    const partner = conference.parties.partner;
    if (type === "participant.add") {
      conference.participantState("partner", "Ringing");
      if (partner.kind === "pstn") {
        await this.leg.addParticipant(partner.phone).catch((error) => conference.participantState("partner", "Disconnected", String(error.message).slice(0, 100)));
        return;
      }
      await sleep(RING_MS);
      if (this.ended || !partner.session) return void conference.participantState("partner", "Disconnected", "the AI stand-in is not available");
      this.mixer.add("partner", { sink: (pcm) => partner.session.sendAudio(pcm) });
      this.partnerOn = true;
      partner.session.answer();
      conference.participantState("partner", "Connected");
      return;
    }
    if (type !== "participant.remove") return;
    if (partner.kind === "pstn") {
      await this.leg.removeParticipant(partner.phone).catch((error) => console.warn(`${this.label} remove participant: ${error.message}`));
      return;
    }
    this.partnerOn = false;
    this.mixer.remove("partner");
    conference.participantState("partner", "Disconnected");
  }

  // The AI partner's reply was cut off for looping: what it still had queued on the line is dropped.
  #partnerCut() {
    this.mixer?.clear("partner");
    this.playEnd = Date.now();
    this.leg.stopAudio();
    this.emit("audio-clear", "other");
  }

  // The AI partner is heard on the phone line through the agent's connection, after anything already queued there.
  #partnerSpoke(pcm) {
    this.mixer.push("partner", pcm);
    this.playEnd = Math.max(this.playEnd, Date.now()) + pcm.length / BYTES_PER_MS;
    this.leg.send(pcm);
  }

  #mixed(frames) {
    const now = Date.now();
    const agent = frames.get("agent");
    const others = mix(frames, "agent");
    if (agent) {
      this.recorder.agent(agent, now);
      this.emit("audio", "agent", agent);
    }
    if (!silent(others)) {
      this.recorder.other(others, now);
      this.emit("audio", "other", others);
    }
  }
}

/** A rehearsal of a two-party call: the agent and an AI stand-in, bridged in the app with a turn-taking floor. */
class BridgeSession extends CallSession {
  constructor({ call, person, first = "person", summary }) {
    super(call, summary);
    Object.assign(this, { person, first });
    this.toPerson = new PcmLine((frame) => {
      person.sendAudio(frame);
      if (!silent(frame)) this.recorder.agent(frame, Date.now());
    });
    this.toAgent = new PcmLine((frame) => {
      call.sendAudio(frame);
      if (!silent(frame)) this.recorder.other(frame, Date.now());
    });
    call.floorManaged = true;
    // The transcript shows what the stand-in said, word for word, not the agent's transcription of it.
    call.standInWords = true;
    let personFrom = 0;
    person.on("audio", () => (personFrom ||= Date.now()));
    person.on("said", (text) => {
      if (text) call.standInSaid("guest", text, personFrom || Date.now());
      personFrom = 0;
    });
    this.floor = new RehearsalFloor({ agent: call, person, toAgent: this.toAgent, toPerson: this.toPerson, first });
    call.on("audio", (pcm) => {
      this.toPerson.push(pcm);
      this.emit("audio", "agent", pcm);
    });
    person.on("audio", (pcm) => {
      this.toAgent.push(pcm);
      this.emit("audio", "other", pcm);
    });
    // A reply cut off for looping: drop what it still had queued on the line.
    person.on("clear", () => {
      this.toAgent.clear();
      this.emit("audio-clear", "other");
    });
    call.on("clear-audio", () => {
      this.toPerson.clear();
      this.emit("audio-clear", "agent");
    });
    // The agent said goodbye: hang up once its last words have played out on the line.
    call.on("hangup", () => {
      const giveUp = Date.now() + GOODBYE_FALLBACK_MS;
      this.drain ??= setInterval(() => {
        if (!this.toPerson.idle && Date.now() < giveUp) return;
        clearInterval(this.drain);
        setTimeout(() => this.end("agent ended the call"), 600);
      }, 100);
    });
  }

  async start() {
    this.status("Preparing");
    await Promise.all([this.call.open(), this.person.open()]);
    this.opened = true;
    if (this.ended) return;
    this.status("Ringing");
    this.pickup = setTimeout(() => {
      if (this.ended) return;
      this.call.begin();
      this.status("Connected");
      if (this.first === "person") this.person.answer();
      else {
        this.person.listen();
        this.call.takeTurn();
      }
      this.toAgent.start();
      this.toPerson.start();
      this.floor.start();
    }, RING_MS);
  }

  stop() {
    clearTimeout(this.pickup);
    clearInterval(this.drain);
    this.floor.stop();
    this.toAgent.stop();
    this.toPerson.stop();
    this.person.close();
  }
}

/**
 * A rehearsal of a call that can become a three-way call: the agent, an AI guest and the AI partner the agent adds,
 * mixed in the app. The conference decides whose turn it is, as on a real three-way call.
 */
class RoomSession extends CallSession {
  constructor({ call, conference, summary }) {
    super(call, summary);
    this.conference = conference;
    this.mixer = new Mixer((frames) => this.#mixed(frames));
    conference.attachAgent(call);
    conference.on("request", (request) => this.#participantRequest(request).catch((error) => console.error(`${this.label} participant request failed: ${error.message}`)));
    call.on("audio", (pcm) => this.mixer.push("agent", pcm));
    call.on("clear-audio", () => {
      this.mixer.clear("agent");
      this.emit("audio-clear", "agent");
    });
    call.on("hangup", () => {
      const giveUp = Date.now() + GOODBYE_FALLBACK_MS;
      this.drain ??= setInterval(() => {
        if (!this.mixer.idle("agent") && Date.now() < giveUp) return;
        clearInterval(this.drain);
        setTimeout(() => this.end("agent ended the call"), 600);
      }, 100);
    });
  }

  async start() {
    this.status("Preparing");
    const [, guest, partner] = await Promise.all([this.call.open(), this.conference.openStandIn("guest"), this.conference.openStandIn("partner")]);
    this.opened = true;
    if (this.ended) return;
    this.mixer.add("agent", { sink: (pcm) => this.call.sendAudio(pcm) });
    this.mixer.add("guest", { sink: (pcm) => guest.sendAudio(pcm) });
    guest.on("audio", (pcm) => this.mixer.push("guest", pcm));
    partner.on("audio", (pcm) => this.partnerOn && this.mixer.push("partner", pcm));
    for (const [name, standIn] of [["guest", guest], ["partner", partner]]) {
      standIn.on("clear", () => {
        this.mixer.clear(name);
        this.emit("audio-clear", "other");
      });
    }
    this.mixer.start();
    this.status("Ringing");
    this.pickup = setTimeout(() => {
      if (this.ended) return;
      this.call.begin();
      this.status("Connected");
      guest.answer();
    }, RING_MS);
  }

  async #participantRequest({ type }) {
    const conference = this.conference;
    const partner = conference.parties.partner;
    if (type === "participant.add") {
      conference.participantState("partner", "Ringing");
      await sleep(RING_MS);
      if (this.ended) return;
      this.mixer.add("partner", { sink: (pcm) => partner.session.sendAudio(pcm) });
      this.partnerOn = true;
      partner.session.answer();
      conference.participantState("partner", "Connected");
    } else if (type === "participant.remove") {
      this.partnerOn = false;
      this.mixer.remove("partner");
      conference.participantState("partner", "Disconnected");
    }
  }

  #mixed(frames) {
    const now = Date.now();
    const agent = frames.get("agent");
    if (agent) {
      this.recorder.agent(agent, now);
      this.emit("audio", "agent", agent);
    }
    if (frames.get("guest") || frames.get("partner")) {
      const others = mix(frames, "agent");
      this.recorder.other(others, now);
      this.emit("audio", "other", others);
    }
  }

  stop() {
    clearTimeout(this.pickup);
    clearInterval(this.drain);
    this.mixer.stop();
    this.conference.close();
  }
}

function launch(session, start) {
  liveCalls.add(session);
  start().catch(async (error) => {
    console.error(`${session.label} could not start: ${error.message}`);
    session.emit("ui", { type: "error", message: startError(error) });
    await session.hangUp(`could not start (${String(error.message).slice(0, 80)})`).catch(() => {});
  });
  return session.summary;
}

function requireHosted() {
    if (!config.hosted) throw failure(409, "Real phone calls need the app's public address and Communication Services (Admin › Communications).");
}

/** Answers a call to the hotel's number: the AI concierge talks to the caller. Throws when ACS no longer offers the call. */
export async function answerIncoming({ incomingCallContext, from, guestId }) {
  // Phone calls' AI switched off or paused (Admin › AI control center): the call is declined, not answered and dropped.
  const refused = withAi({ agent: AGENTS.concierge.key, via: "inbound" }, () => aiControl.checkVoice("voice-calls"));
  if (refused) {
    await rejectIncoming(incomingCallContext).catch((error) => console.warn("[calls] could not decline the call:", error.message));
    throw refused;
  }
  const guest = guestId ? crm.get(guestId) : null;
  const call = new VoiceAgentCall({ guestId, purpose: "inbound", channel: "inbound", caller: from });
  const session = new PhoneSession({
    call,
    summary: { channel: "phone", inbound: true, transport: "pstn", standIn: false, guestId: guest ? guestId : null, guestName: guest ? fullName(guest) : null, target: `Incoming · ${from ?? "withheld number"}`, callerPhone: from, purposeLabel: PURPOSES.inbound.label, ...agentFields(AGENTS.concierge) },
  });
  try {
    await session.leg.answer(incomingCallContext);
  } catch (error) {
    session.leg.close();
    throw error;
  }
  return launch(session, () => session.answered());
}

/** The concierge calls a guest's phone (the studio's "Call" button). */
export function callGuest({ guestId, purpose }) {
  requireHosted();
  if (agentAccess.decide("concierge", "call.outbound").mode === "deny") {
    agentAccess.log({ agent: "concierge", op: "call.outbound", outcome: "blocked", what: `call ${fullName(crm.get(guestId) ?? {}) || "a guest"}` });
    throw failure(409, `${AGENTS.concierge.name} is not permitted to place outbound calls (Access management › AI agents)`);
  }
  const guest = crm.get(guestId);
  const phone = toE164(guest?.phone);
  if (!guest || !phone) throw failure(400, "This guest has no phone number");
  if (liveCalls.busy(phone)) throw failure(409, `${fullName(guest)} is already on a call with the hotel`);
  const call = new VoiceAgentCall({ guestId, purpose, channel: "phone" });
  const session = new PhoneSession({
    call,
    summary: { channel: "phone", inbound: false, transport: "pstn", standIn: false, guestId, guestName: fullName(guest), target: phone, targetPhone: phone, purposeLabel: PURPOSES[purpose].label, ...agentFields(AGENTS.concierge) },
  });
  return launch(session, () => session.dial(phone));
}

function conferenceFor(workflowId, callId, plan, mode, phone) {
  const party = plan.conference;
  if (!party) return null;
  // On a real call the partner's own phone rings; one that shares the callee's number (demo phones), or whose contact is
  // set to "Always AI stand-in", is an AI partner.
  const partnerPhone = mode === "phone" && party.contact.answer !== "ai" ? toE164(party.contact.phone) : null;
  const pstn = Boolean(partnerPhone && partnerPhone !== phone);
  return new Conference({
    workflowId,
    callId,
    guest: { name: plan.contact.name, kind: mode === "phone" ? "person" : "ai", standIn: plan.standIn },
    partner: { key: party.contact.key, name: party.contact.name, role: party.contact.role, organisation: party.contact.organisation, kind: pstn ? "pstn" : "ai", phone: pstn ? partnerPhone : null, userId: null, standIn: party.standIn },
  });
}

/**
 * Places a mission's queued call: the contact's real phone over ACS, or an AI stand-in rehearsal, as the settings say.
 * A background (autopilot) mission's call is always a text simulation: never a phone, never a Voice Live session.
 */
export async function startMissionCall(workflowId, callId, { byPerson = null } = {}) {
  const task = workflows.get(workflowId)?.calls.find((c) => c.id === callId);
  if (task?.status !== "queued") throw failure(409, "This call is not waiting to be placed.");
  // The calling agent's access policy: denied drops the call; "ask a person" waits for a go-ahead (a person placing it gives it).
  const gate = await workflows.callGate(workflowId, callId, { byPerson });
  if (gate === "deny") throw failure(409, `${AGENTS[task.agent]?.name ?? "The agent"} is not permitted to place calls (Access management › AI agents)`);
  if (gate === "ask") throw failure(409, `${AGENTS[task.agent]?.name ?? "The agent"} waits for a person's go-ahead to place this call`);
  if (workflows.get(workflowId).data?.autopilot) return runSimulatedCall(workflowId, callId);
  const contact = resolveContact(task.contact);
  const waiting = toE164(waitingGuestPhone(workflows.get(workflowId), task.contact));
  const phone = waiting ?? toE164(contact?.phone);
  // Human in the loop's escalation call (server/human-loop.js) rings the person's own phone, never an AI stand-in: an AI
  // saying "I'll take it" is nobody taking it. One that cannot ring a phone ends unanswered, and the ladder moves on.
  const escalation = Boolean(workflows.get(workflowId).data?.humanLoop);
  if (escalation && (!phone || !config.hosted)) {
    await workflows.claimCall(workflowId, callId, "phone");
    await workflows.callFinished(workflowId, callId, { connectedAt: null, outcome: "not_placed" });
    throw failure(409, `${contact?.name ?? task.contact} cannot be called: ${phone ? "calls need the app's public address and Communication Services (Admin › Communications)" : "no phone number"}`);
  }
  // A contact set to "Always real phone" (or "Always AI stand-in") overrides the setting for their calls; a guest who
  // reached the hotel themselves is always called back on their real phone.
  let mode = waiting || escalation ? "phone" : ["phone", "ai"].includes(contact?.answer) ? contact.answer : callSettings.view().mode;
  if (mode === "phone" && (!phone || !config.hosted)) {
    console.log(`[calls] ${workflowId}/${callId}: ${phone ? "real calls need the app's public address and Communication Services" : `no phone number for ${contact?.name ?? task.contact}`}: an AI stand-in answers instead`);
    mode = "ai";
  }
  // The person's number is the very line the mission came from (an emergency raised from the duty manager's own phone):
  // ringing it would wait for that call to end, so an AI stand-in takes this call.
  if (mode === "phone" && task.data?.standInOnly) {
    console.log(`[calls] ${workflowId}/${callId}: ${contact?.name ?? task.contact}'s number is the caller's own line: an AI stand-in answers instead`);
    mode = "ai";
  }
  // A showcase day: work the system started itself never rings a real phone (a person pressing Call now still can).
  if (mode === "phone" && !waiting && !byPerson && !escalation && systemWorkHeld(workflows.get(workflowId))) {
    console.log(`[calls] ${workflowId}/${callId}: showcase day: the system started this work, so an AI stand-in answers instead of ${contact?.name ?? task.contact}'s phone`);
    mode = "ai";
  }
  if (mode === "phone" && liveCalls.busy(phone)) throw failure(409, `${contact.name} is already on a call with the hotel`);
  const workflow = await workflows.claimCall(workflowId, callId, mode);
  if (!workflow) throw failure(409, "This call is not waiting to be placed.");
  try {
    const plan = workflows.callSession(workflowId, callId);
    if (mode === "ai" && !plan.standIn) throw new Error(`no AI stand-in is defined for ${task.title}`);
    const conference = conferenceFor(workflowId, callId, plan, mode, phone);
    const call = new VoiceAgentCall({ channel: "agent", purpose: "agent_call", workflowId, taskId: callId, counterpart: mode });
    const summary = {
      channel: "agent",
      ...agentFields(plan.agent),
      counterpart: contact.name,
      counterpartRole: contact.role,
      standIn: mode === "ai",
      transport: mode === "phone" ? "pstn" : "rehearsal",
      conference: conference?.view() ?? null,
      workflowId,
      callId,
      guestId: workflow.guestId,
      guestName: workflow.guestName,
      target: mode === "phone" ? phone : `${contact.name} · AI stand-in (rehearsal)`,
      targetPhone: mode === "phone" ? phone : null,
      purposeLabel: task.title,
    };
    if (mode === "phone") {
      const session = new PhoneSession({ call, summary, conference });
      return launch(session, () => session.dial(phone));
    }
    if (conference) {
      const session = new RoomSession({ call, conference, summary });
      return launch(session, () => session.start());
    }
    const person = new StandInSession({ ...plan.standIn, manual: true, silenceMs: GATED_SILENCE_MS, agent: plan.agent.key, missionId: workflowId });
    const session = new BridgeSession({ call, person, summary });
    return launch(session, () => session.start());
  } catch (error) {
    await workflows.unclaimCall(workflowId, callId).catch(() => {});
    throw error;
  }
}

/** A conversation scenario played with an AI guest: the concierge (with its real tools) and the AI guest, bridged in the app. */
export function rehearseScenario(id) {
  const plan = rehearsalPlan(id);
  if (!plan) throw failure(409, "This scenario cannot run now");
  const { guest, entry } = plan;
  const inbound = entry === "inbound";
  const phone = toE164(guest.phone);
  // A call in is identified the way a real one is: by the caller's number when it belongs to one booking only.
  const matches = phone ? peopleWith(phone).guests : [];
  const call = inbound
    ? new VoiceAgentCall({ guestId: matches.length === 1 ? matches[0].id : null, purpose: "inbound", channel: "inbound", caller: phone, counterpart: "ai" })
    : new VoiceAgentCall({ guestId: guest.id, purpose: plan.purpose, channel: "phone", counterpart: "ai" });
  const person = new StandInSession({ instructions: plan.instructions, voice: plan.voice, manual: true, silenceMs: GATED_SILENCE_MS, agent: AGENTS.concierge.key });
  const session = new BridgeSession({
    call,
    person,
    first: inbound ? "agent" : "person",
    summary: {
      channel: "phone",
      inbound,
      standIn: true,
      transport: "rehearsal",
      guestId: inbound ? null : guest.id,
      guestName: inbound ? null : fullName(guest),
      target: inbound ? "Incoming · AI guest (rehearsal)" : `${fullName(guest)} · AI guest (rehearsal)`,
      purposeLabel: PURPOSES[inbound ? "inbound" : plan.purpose].label,
      scenarioId: id,
      ...agentFields(AGENTS.concierge),
    },
  });
  return launch(session, () => session.start());
}

let dialing = false;
let scheduled = null;
let held = 0;

/** Holds the dialer while `fn` runs (an industry switch: no call starts in one edition and talks in another). */
export async function withDialerHeld(fn) {
  held += 1;
  try {
    return await fn();
  } finally {
    held -= 1;
    if (!held) dialDue().catch((error) => console.error("[calls] dialer:", error.message));
  }
}

async function dialDue() {
  if (dialing || held) return;
  dialing = true;
  try {
    const { auto, delaySec } = callSettings.view();
    for (const w of workflows.list()) {
      // Background (autopilot) missions place their simulated calls by themselves, and so do Human in the loop's
      // escalation calls (someone waits on them); the others only with auto hand-off on.
      const simulated = Boolean(w.data?.autopilot);
      const escalation = Boolean(w.data?.humanLoop);
      if (!simulated && !escalation && !auto) continue;
      // A mission places one call at a time.
      if (w.calls.some((c) => ["claimed", "live"].includes(c.status))) continue;
      const next = w.calls.find((c) => c.status === "queued");
      if (!next || next.access === "pending" || (!escalation && Date.now() < Date.parse(next.queuedAt ?? next.createdAt) + delaySec * 1000)) continue;
      if (simulated ? liveCalls.simulatedCalls() >= MAX_SIMULATED_CALLS : liveCalls.missionCalls() >= MAX_MISSION_CALLS) continue;
      try {
        const summary = await startMissionCall(w.id, next.id);
        console.log(`[calls] ${w.id}: ${summary.agentName} calls ${summary.counterpart} (${{ pstn: "real phone", simulated: "simulated, AI stand-in" }[summary.transport] ?? "AI stand-in"})`);
      } catch (error) {
        if (error.status !== 409) console.error(`[calls] ${w.id}/${next.id} could not be placed: ${error.message}`);
      }
    }
  } finally {
    dialing = false;
  }
}

/** Places the missions' queued calls by itself (when the settings say so): no console needs to be open. */
export function startDialer() {
  const check = () => dialDue().catch((error) => console.error("[calls] dialer:", error.message));
  workflows.on("workflow", () => {
    clearTimeout(scheduled);
    scheduled = setTimeout(check, 300);
  });
  callSettings.on("change", check);
  setInterval(check, DIAL_CHECK_MS).unref();
  check();
}
