import { EventEmitter } from "node:events";
import { crm } from "./crm.js";
import { hotelClock } from "./clock.js";
import { StandInSession } from "./standin.js";
import { workflows } from "./workflows.js";
import { clip, firstName, nowIso } from "./playbooks/common.js";

const BYTES_PER_MS = 48; // PCM16 mono at 24 kHz
const SPEAKER_TAIL_MS = 1200;
const REPLY_FALLBACK_MS = 3500;
const REMOVE_GRACE_MS = 9000;
// A stand-in finished speaking and the agent has neither heard nor answered anything since: its reply was probably
// lost on the line (ACS media is relayed; loss bursts garble speech). Ask to repeat twice, then end politely.
const STALL_MS = 7000;
const REPEAT_REQUESTS = 2;
// Participant states, as ACS names them (the app's call reports them) -> the conference view.
const PARTICIPANT_STATE = { Idle: "ringing", Connecting: "ringing", Ringing: "ringing", EarlyMedia: "ringing", Connected: "connected", Hold: "connected" };

/** Names a person may be addressed by: "Mr. Liam Carter" -> Mr. Carter, Liam, Carter. */
function aliases(name) {
  const parts = name.split(/\s+/);
  const title = /^(Mr|Ms|Mrs|Dr)\.?$/i.test(parts[0]) ? parts.shift().replace(/\.?$/, ".") : null;
  const first = parts[0];
  const last = parts.length > 1 ? parts.at(-1) : null;
  return [...new Set([name, first, last, title && last && `${title} ${last}`, title && last && `${title.slice(0, -1)} ${last}`].filter(Boolean))];
}

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const LEAD = "(?:^|[.!?]\\s+|,\\s*|\\b(?:hello|hi|hey|thanks|thank you|okay|ok|great|perfect|right|so|now|and|well)\\s+)";

/**
 * Who the agent spoke to: the person asked its last question ("Omar, which coach can you send? Priya, thanks for
 * waiting." is for Omar), else the latest name used as a form of address ("Tariq, …", "Thank you, Mr. Carter.").
 */
export function addressee(text, parties) {
  const question = text.lastIndexOf("?");
  return (question >= 0 ? lastAddressed(text.slice(0, question + 1), parties) : null) ?? lastAddressed(text, parties);
}

function lastAddressed(text, parties) {
  let best = null;
  for (const [slot, names] of Object.entries(parties)) {
    for (const name of names) {
      for (const match of text.matchAll(new RegExp(`${LEAD}(${escape(name)})(?=\\s*[,.!?;:]|\\s*$)`, "gi"))) {
        const index = match.index + match[0].length - match[1].length;
        if (!best || index > best.index) best = { slot, index };
      }
    }
  }
  return best?.slot ?? null;
}

/**
 * A live agent call that can become a three-way call: the agent adds a partner (a real phone through ACS add
 * participant, or an AI stand-in mixed in by the app) while the guest stays on the line. AI stand-ins only speak when
 * it is their turn: once the agent has finished speaking, and while three are on the call only when the agent addressed
 * them by name, so two AIs never answer at once and a stand-in never answers half a sentence.
 */
export class Conference extends EventEmitter {
  constructor({ workflowId, callId, guest, partner }) {
    super();
    Object.assign(this, { workflowId, callId });
    this.parties = {
      guest: { ...guest, slot: "guest", aliases: aliases(guest.name), state: "connected", from: 0, until: 0 },
      partner: { ...partner, slot: "partner", aliases: aliases(partner.name), state: "available", from: 0, until: 0 },
    };
    this.agentUntil = 0;
    this.expect = null;
    this.lastSpeaker = "guest";
  }

  get threeWay() {
    return this.parties.partner.state === "connected";
  }

  view() {
    const { key, name, role, organisation, kind, state, addedClock, joinedClock, joinedAt, leftClock, reason } = this.parties.partner;
    return { key, name, role, organisation, kind, via: kind === "pstn" ? "PSTN phone" : "AI stand-in", state, addedClock: addedClock ?? null, joinedClock: joinedClock ?? null, joinedAt: joinedAt ?? null, leftClock: leftClock ?? null, reason: reason ?? null };
  }

  attachAgent(call) {
    this.call = call;
    call.conference = this;
    this.watchdog = setInterval(() => this.#checkStall(), 1000);
  }

  async openStandIn(role) {
    const party = this.parties[role];
    const session = new StandInSession({ ...party.standIn, manual: true, agent: this.call?.session?.agent?.key ?? null, missionId: this.workflowId ?? null });
    await session.open();
    if (this.closed) {
      session.close();
      throw new Error("The call has already ended");
    }
    party.session = session;
    session.on("audio", (pcm) => this.#spoke(party, pcm.length));
    if (this.rehearsal) session.on("said", (text) => text && this.call?.standInSaid(role, text, party.from || Date.now()));
    session.on("committed", () => this.#heard(role));
    // A reply cut off for looping: the party stopped speaking now, not when its queued audio would have ended.
    session.on("clear", () => (party.until = Math.min(party.until, Date.now())));
    session.on("done", () => this.#turnEnded(party));
    return session;
  }

  // ---- the agent's call-control tools ----
  tool(name, args) {
    return name === "add_to_call" ? this.#add(args) : this.#remove();
  }

  #add(args) {
    const p = this.parties.partner;
    if (["adding", "ringing", "connected"].includes(p.state)) {
      return { output: { ok: false, error: `${p.name} is already ${p.state === "connected" ? "on the call" : "being added"}.` }, label: `${p.name} is already ${p.state === "connected" ? "on the call" : "ringing"}` };
    }
    this.removing = false;
    // The guest holds while it rings, even if "please stay on the line" was spoken before this tool ran.
    this.expect = null;
    clearTimeout(this.fallback);
    this.call?.useThreeWayTranscription();
    this.#state("adding", { reason: clip(args.reason, 160) });
    this.emit("request", { type: "participant.add", key: "partner", kind: p.kind, phone: p.phone ?? null, userId: p.userId ?? null });
    const guest = firstName(this.parties.guest.name);
    return {
      output: {
        ok: true,
        status: "ringing",
        next: `${p.name} is being added to this call now. In one short sentence tell ${guest} you are bringing ${firstName(p.name)} in and to stay on the line, then wait: a call-system note tells you when ${firstName(p.name)} joins.`,
      },
      label: `Adding ${p.name} (${p.organisation}) to the call`,
      detail: `${p.kind === "pstn" ? "Calling their phone" : "AI stand-in"} · ${clip(args.reason, 160) ?? "three-way call"}`,
    };
  }

  async #remove() {
    const p = this.parties.partner;
    if (p.state !== "connected") return { output: { ok: false, error: `${p.name} is not on the call.` }, label: `${p.name} is not on the call` };
    this.removing = true;
    // The tool runs as soon as the reply is generated: let the agent finish saying it, and the partner say goodbye.
    await this.#until(() => Date.now() > this.agentUntil, 30_000);
    await this.#until(() => this.expect?.slot !== "partner" && !p.replying && Date.now() > p.until + 300, REMOVE_GRACE_MS);
    this.emit("request", { type: "participant.remove", key: "partner" });
    await this.#until(() => p.state !== "connected", 6000);
    if (p.state === "connected") this.#state("left");
    return {
      output: { ok: true, next: `${firstName(p.name)} has left the call; you are back on a two-way call with ${this.parties.guest.name}.` },
      label: `${p.name} left the three-way call`,
    };
  }

  // ---- reports from the app's call: participant states (ACS events, or the in-app mixer) and speaking flags ----
  participantState(key, state, reason) {
    const p = this.parties.partner;
    if (key !== "partner" || ["available", "left", "failed"].includes(p.state)) return;
    const next = state === "Disconnected" ? (p.joinedClock ? "left" : "failed") : PARTICIPANT_STATE[state];
    if (next && next !== p.state) this.#state(next, { reason });
  }

  speaking(key, speaking) {
    if (this.parties[key]) this.parties[key].speakingFlag = speaking;
  }

  // ---- floor control ----
  agentAudio(bytes) {
    this.agentUntil = Math.max(Date.now(), this.agentUntil) + bytes / BYTES_PER_MS;
  }

  /** The agent's reply was cut off for looping: its audio still queued was dropped, so it has stopped speaking. */
  agentCut() {
    this.agentUntil = Math.min(this.agentUntil, Date.now());
  }

  /** The agent finished its turn: `text` is what it said ("" when `cut` off for looping before it said anything). */
  onAgentTurn(text, { cut = false } = {}) {
    // While the partner's phone rings the guest holds: nobody answers "please stay on the line".
    if ((!text && !cut) || ["adding", "ringing"].includes(this.parties.partner.state)) return;
    const names = Object.fromEntries(Object.values(this.parties).map((p) => [p.slot, p.aliases]));
    this.expect = { slot: this.threeWay ? (addressee(text, names) ?? this.lastSpeaker) : "guest", at: Date.now() };
    clearTimeout(this.fallback);
    // In case the addressee's turn detection never closes the agent's turn.
    this.fallback = setTimeout(() => this.#give(), Math.max(0, this.agentUntil - Date.now()) + REPLY_FALLBACK_MS);
  }

  /** Who the agent is hearing right now (for the transcript): an AI stand-in playing audio, else a person on a phone. */
  speakerAt(time) {
    const playing = Object.values(this.parties).filter((p) => p.session && time >= p.from && time <= p.until + SPEAKER_TAIL_MS);
    let role = playing.sort((a, b) => b.from - a.from)[0]?.slot;
    if (!role) {
      const flagged = Object.values(this.parties).filter((p) => !p.session && p.speakingFlag);
      role = flagged.length === 1 ? flagged[0].slot : this.threeWay && !this.parties.partner.session && this.parties.guest.session ? "partner" : "guest";
    }
    if (role === "partner" && this.parties.partner.state !== "connected") role = "guest";
    this.lastSpeaker = role;
    return role;
  }

  nameOf(role) {
    return this.parties[role]?.name ?? null;
  }

  /** Rehearsal: every voice the agent hears is an AI stand-in. */
  get rehearsal() {
    return this.parties.guest.kind === "ai";
  }

  close() {
    this.closed = true;
    clearTimeout(this.fallback);
    clearInterval(this.watchdog);
    for (const party of Object.values(this.parties)) party.session?.close();
    this.removeAllListeners();
  }

  #spoke(party, bytes) {
    const now = Date.now();
    if (now > party.until + 400) party.from = now;
    party.until = Math.max(now, party.until) + bytes / BYTES_PER_MS;
    party.spoke = true;
  }

  // A stand-in finished its turn. One that ended without a word (its reply kept looping and was cut off before any of it
  // was heard, or it failed) leaves everyone waiting for it: nobody else speaks until it is their turn. The agent goes on.
  #turnEnded(party) {
    party.replying = false;
    const silent = !party.spoke;
    party.spoke = false;
    const call = this.call;
    // Before the agent has spoken, its greeting comes anyway; while it is speaking or hearing someone, or has already
    // passed the turn on, the call goes on by itself.
    if (!silent || this.closed || !this.agentUntil || !call?.connectedAt || call.ending || call.finished || call.busy || call.hearing || this.expect) return;
    if (party.slot !== "guest" && !this.threeWay) return;
    console.log(`[conference ${this.callId}] ${party.name}'s turn ended without a word`);
    call.note(`[Call system] ${party.name}'s reply did not come through: you heard nothing. Briefly ask ${firstName(party.name)} to say it again.`, { respond: true });
  }

  #heard(slot) {
    if (this.expect?.slot === slot && !this.#agentSpeaking()) this.#give();
  }

  #give() {
    clearTimeout(this.fallback);
    const expect = this.expect;
    const party = expect && this.parties[expect.slot];
    // Nothing to do for people on phones.
    if (!party?.session) {
      this.expect = null;
      return;
    }
    // The agent is still talking: hand over the turn once it has finished.
    if (this.#agentSpeaking()) {
      this.fallback = setTimeout(() => this.#give(), 1000);
      return;
    }
    this.expect = null;
    // A stand-in that has already started answering keeps going.
    if (party.from > expect.at) return;
    if (!this.threeWay && party.slot !== "guest") return;
    party.replying = true;
    party.session.respond();
  }

  #agentSpeaking() {
    return Date.now() < this.agentUntil || Boolean(this.call?.responding);
  }

  #checkStall() {
    const call = this.call;
    if (!call?.connectedAt || call.responding || call.toolsRunning || call.hearing || call.ending) return;
    if (["adding", "ringing"].includes(this.parties.partner.state)) return;
    const last = Object.values(this.parties)
      .filter((p) => p.session && p.until)
      .sort((a, b) => b.until - a.until)[0];
    if (!last || last.until <= this.agentUntil || last.until === this.stalledOn) return;
    if (Date.now() - Math.max(last.until, call.heardAt ?? 0) < STALL_MS) return;
    this.stalledOn = last.until;
    const wait = Math.round((Date.now() - last.until) / 1000);
    if ((call.heardAt ?? 0) >= last.from) {
      console.log(`[conference ${this.callId}] the agent heard ${last.name} but has not answered for ${wait} s`);
      call.note("[Call system] It is your turn to speak: reply to what was just said.", { respond: true });
      return;
    }
    // Count only failures in a row: anything the agent understood since the last request starts the count again.
    this.repeatRequests = (call.heardAt ?? 0) > (this.repeatAskedAt ?? 0) ? 1 : (this.repeatRequests ?? 0) + 1;
    this.repeatAskedAt = Date.now();
    console.log(`[conference ${this.callId}] ${last.name}'s reply did not reach the agent (${wait} s, request ${this.repeatRequests})`);
    if (this.repeatRequests <= REPEAT_REQUESTS) {
      call.note(`[Call system] The line broke up: you did not hear what ${last.name} just said. Apologise briefly and ask them to repeat it.`, { respond: true });
    } else {
      call.note("[Call system] The line is still too poor to understand anyone. Apologise, say the hotel will follow up by email, say goodbye and end the call.", { respond: true });
    }
  }

  #until(predicate, ms) {
    return new Promise((resolve) => {
      const started = Date.now();
      const timer = setInterval(() => {
        if (!predicate() && Date.now() - started < ms && !this.closed) return;
        clearInterval(timer);
        resolve();
      }, 150);
    });
  }

  #state(state, { reason = null } = {}) {
    const p = this.parties.partner;
    const g = this.parties.guest;
    p.state = state;
    if (reason) p.reason = reason;
    const clock = hotelClock.hhmm();
    if (state === "adding") Object.assign(p, { addedClock: clock, addedAt: nowIso(), joinedClock: null, joinedAt: null, leftClock: null });
    if (state === "connected") {
      Object.assign(p, { joinedClock: clock, joinedAt: nowIso() });
      this.expect = null;
      this.call?.note(`[Call system] ${p.name} (${p.role}, ${p.organisation}) has joined the call. ${g.name}, ${p.name} and you can all hear each other.`);
    }
    if (state === "left" || state === "failed") {
      p.leftClock = clock;
      // A turn the agent addressed to the guest is still owed; one addressed to the partner is not.
      if (this.expect?.slot === "partner") {
        this.expect = null;
        clearTimeout(this.fallback);
      }
      if (state === "failed") this.call?.note(`[Call system] ${p.name} did not join the call${reason ? ` (${reason})` : ""}. You are still on a two-way call with ${g.name}.`, { respond: true });
      else if (!this.removing) this.call?.note(`[Call system] ${p.name} has left the call. You are back on a two-way call with ${g.name}.`, { respond: true });
    }
    this.#publish();
  }

  #publish() {
    const view = this.view();
    this.call?.emit("ui", { type: "participant", ...view });
    if (this.call) crm.updateConversation(this.call.id, (c) => (c.conference = { partner: view })).catch(() => {});
    workflows
      .update(this.workflowId, (w) => {
        const call = w.calls.find((c) => c.id === this.callId);
        if (!call) return false;
        call.conference = view;
      })
      .catch(() => {});
  }
}
