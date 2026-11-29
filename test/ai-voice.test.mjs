// Admin › AI control center › Voice: every Voice Live session (calls, agents' calls, the walk-up avatar, the rehearsal
// stand-ins) takes its tuning from the settings when it starts, may be refused before any socket opens (a part switched
// off, AI paused…), and is metered: tokens by kind, their cost at the prices, connected minutes, a figures-only record
// every five minutes and one call at its end. Voice Live is a scripted server on localhost (or a stub socket for Admin's
// test); nothing here reaches Azure. The settings and the meter's files are temporary, in the project (removed on exit).
import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter, once } from "node:events";
import fs from "node:fs";
import path from "node:path";
import { WebSocketServer } from "ws";

const DIR = fs.mkdtempSync(path.join(import.meta.dirname, ".ai-voice-"));
process.on("exit", () => fs.rmSync(DIR, { recursive: true, force: true }));

// The scripted Voice Live confirms every session.update and keeps what each client sent; `refuseNext` refuses the next
// handshake with that HTTP status.
let refuseNext = 0;
const voiceLive = new WebSocketServer({
  host: "127.0.0.1",
  port: 0,
  verifyClient: (_info, done) => {
    const status = refuseNext;
    refuseNext = 0;
    return status ? done(false, status) : done(true);
  },
});
await once(voiceLive, "listening");
const lines = [];
voiceLive.on("connection", (socket) => {
  const line = { socket, received: [] };
  lines.push(line);
  socket.on("message", (raw) => {
    const event = JSON.parse(raw.toString());
    line.received.push(event);
    if (event.type === "session.update") socket.send(JSON.stringify({ type: "session.updated", session: { model: "gpt-realtime-1.5" } }));
  });
});
after(() => {
  for (const client of voiceLive.clients) client.terminate();
  voiceLive.close();
});

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid" })) process.env[key] ??= value;
Object.assign(process.env, { VOICELIVE_ENDPOINT: `http://127.0.0.1:${voiceLive.address().port}`, CHAT_DEPLOYMENT: "", SETTINGS_FILE: path.join(DIR, "settings.json"), AI_USAGE_FILE: path.join(DIR, "ai-usage.json") });

const { credential } = await import("../server/azure.js");
// A token close to its expiry is asked for again every time, so a test can make the sign-in fail or wait.
const goodToken = async () => ({ token: "test", expiresOnTimestamp: Date.now() + 60_000 });
let signIn = goodToken;
credential.getToken = (...args) => signIn(...args);
const { config } = await import("../server/config.js");
const { settings } = await import("../server/settings.js");
const { aiControl, withAi } = await import("../server/ai-control.js");
const { aiUsage } = await import("../server/ai-usage.js");
const { crm } = await import("../server/crm.js");
crm.saveConversation = async () => {};
const { workflows } = await import("../server/workflows.js");
const { StandInSession, VOICE_DEFAULTS, VoiceMeter, VoiceUsage, voiceCost, voiceTuning } = await import("../server/standin.js");
const { VoiceAgentCall } = await import("../server/voice-agent.js");
const { testVoiceLive } = await import("../server/voice-test.js");

const MODEL = config.voiceLive.model;
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
async function until(check, what) {
  for (const giveUp = Date.now() + 3000; !check(); await new Promise((resolve) => setTimeout(resolve, 10))) {
    if (Date.now() > giveUp) throw new Error(`Timed out waiting for ${what}`);
  }
}
const sessionOf = (line) => line.received.find((event) => event.type === "session.update").session;
const play = (line, event) => line.socket.send(JSON.stringify(event));
/** A response.done's usage as Voice Live reports it. */
const usage = (text, cached, out, audioIn, audioOut) => ({ total_tokens: text + audioIn + out + audioOut, input_tokens: text + audioIn, output_tokens: out + audioOut, input_token_details: { cached_tokens: cached, text_tokens: text, audio_tokens: audioIn }, output_token_details: { text_tokens: out, audio_tokens: audioOut } });
/** USD at the default gpt-realtime price (4 in, 0.40 cached, 16 out, 32 audio in, 31 audio out per million). */
const priced = ({ text, cached, out, audioIn, audioOut }) => ((text - cached) * 4 + cached * 0.4 + out * 16 + audioIn * 32 + audioOut * 31) / 1e6;
const usd = (value) => Math.round(value * 1e8);
const mission = { workflow: { guestId: null }, call: { contact: "staff:noor", title: "Ask the duty engineer" }, agent: { key: "operations", name: "Omar", voice: "en-US-AndrewNeural" }, contact: { name: "Noor", role: "Duty engineer" }, instructions: "Call Noor about the outage.", tools: [], conference: null };

beforeEach(async () => {
  signIn = goodToken;
  aiUsage.resetForTests();
  for (const id of ["ai.workloads", "ai.controls", "ai.voice", "ai.prices", "ai.budget"]) await settings.reset(id);
});
after(() => aiUsage.flush());

test("the tuning's defaults are the values the sessions were measured with", () => {
  assert.deepEqual(voiceTuning(), { maxReplyTokens: 600, temperature: 0.8, turnDetection: "azure_semantic_vad", removeFillerWords: true, speechMs: 240, agentSilenceMs: 1100, noiseSuppression: true, echoCancellation: true, agentCallSeconds: 300, conferenceSeconds: 480, avatarIdleSeconds: 120 });
  assert.deepEqual(voiceTuning(), { ...VOICE_DEFAULTS });
  assert.deepEqual(voiceTuning({ temperature: "hot", turnDetection: "shouting", noiseSuppression: "yes" }), { ...VOICE_DEFAULTS }, "a value of the wrong kind is its default");
});

test("a call's session is tuned from Admin › AI control center › Voice; a saved change applies to the next call, not the one in progress", async () => {
  const first = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
  await first.open();
  const firstLine = lines.at(-1);
  const old = sessionOf(firstLine);
  assert.equal(old.max_response_output_tokens, 600);
  assert.equal(old.temperature, 0.8);
  // A person on the line: semantic turns without filler words, a quarter of a second of speech interrupts, and the
  // opening reply cannot be interrupted.
  assert.deepEqual(old.turn_detection, { type: "azure_semantic_vad", remove_filler_words: true, speech_duration_ms: 240, interrupt_response: false });
  assert.deepEqual(old.input_audio_noise_reduction, { type: "azure_deep_noise_suppression" });
  assert.deepEqual(old.input_audio_echo_cancellation, { type: "server_echo_cancellation" });

  await settings.save("ai.voice", { maxReplyTokens: 900, temperature: 1.1, turnDetection: "server_vad", speechMs: 400, noiseSuppression: false, echoCancellation: false });
  const second = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
  await second.open();
  const tuned = sessionOf(lines.at(-1));
  assert.equal(tuned.max_response_output_tokens, 900);
  assert.equal(tuned.temperature, 1.1);
  assert.deepEqual(tuned.turn_detection, { type: "server_vad", speech_duration_ms: 400, interrupt_response: false }, "silence only: no filler-word filtering");
  assert.equal(tuned.input_audio_noise_reduction, null, "null turns noise suppression off");
  assert.ok(!("input_audio_echo_cancellation" in tuned), "echo cancellation off: not asked for");

  await settings.save("ai.voice", { turnDetection: "azure_semantic_vad_multilingual", removeFillerWords: false });
  const third = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
  await third.open();
  assert.deepEqual(sessionOf(lines.at(-1)).turn_detection, { type: "azure_semantic_vad_multilingual", remove_filler_words: false, speech_duration_ms: 400, interrupt_response: false });

  // The first call's opening has been heard: barge-in comes back with the tuning that call started with.
  firstLine.received.length = 0;
  play(firstLine, { type: "response.done", response: { status: "completed", output: [{ id: "item-1", type: "message", status: "completed" }] } });
  await until(() => firstLine.received.some((event) => event.type === "session.update"), "the opening guard to be lifted");
  assert.deepEqual(firstLine.received.find((event) => event.type === "session.update").session.turn_detection, { type: "azure_semantic_vad", remove_filler_words: true, speech_duration_ms: 240 });
  for (const call of [first, second, third]) await call.finish({ endReason: "test" });
});

test("agents' calls: the silence that ends a turn and the longest call come from the tuning; rehearsals keep their own turn-taking", async (t) => {
  t.mock.method(workflows, "callSession", () => mission);
  for (const name of ["callStarted", "callFinished", "callNotStarted", "releaseHandoffs"]) t.mock.method(workflows, name, async () => {});
  await settings.save("ai.voice", { agentSilenceMs: 1500, agentCallSeconds: 120, turnDetection: "server_vad" });
  const call = new VoiceAgentCall({ channel: "agent", purpose: "agent_call", workflowId: "WF-7", taskId: "call-1", counterpart: "phone" });
  await call.open();
  assert.deepEqual(sessionOf(lines.at(-1)).turn_detection, { type: "server_vad", speech_duration_ms: 240, interrupt_response: false, silence_duration_ms: 1500, create_response: true });
  let hungUp = 0;
  call.on("hangup", () => hungUp++);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    call.begin();
    t.mock.timers.tick(119_000);
    assert.equal(hungUp, 0);
    t.mock.timers.tick(1_000);
    assert.equal(hungUp, 1, "the longest agent call: 120 s");
  } finally {
    t.mock.timers.reset();
  }
  await call.finish({ endReason: "test" });

  // Two AIs rehearsing on a bridged line: no barge-in and the floor's short pause, whatever the tuning says.
  const rehearsal = new VoiceAgentCall({ channel: "agent", purpose: "agent_call", workflowId: "WF-7", taskId: "call-2", counterpart: "ai" });
  rehearsal.floorManaged = true;
  await rehearsal.open();
  assert.deepEqual(sessionOf(lines.at(-1)).turn_detection, { type: "azure_semantic_vad", interrupt_response: false, silence_duration_ms: 800, create_response: false });
  await rehearsal.finish({ endReason: "test" });
});

test("the walk-up avatar closes after the silence the tuning sets", async (t) => {
  await settings.save("ai.voice", { avatarIdleSeconds: 30 });
  const avatar = new VoiceAgentCall({ purpose: "concierge", channel: "concierge" });
  await avatar.open();
  assert.ok(sessionOf(lines.at(-1)).avatar, "an avatar session");
  let hungUp = 0;
  avatar.on("hangup", () => hungUp++);
  t.mock.timers.enable({ apis: ["setTimeout"] });
  try {
    avatar.begin();
    t.mock.timers.tick(29_000);
    assert.equal(hungUp, 0);
    t.mock.timers.tick(1_000);
    assert.equal(hungUp, 1);
  } finally {
    t.mock.timers.reset();
  }
  await avatar.finish({ endReason: "test" });
  const [session] = aiUsage.recent({ workload: "voice-avatar" });
  assert.deepEqual([session.status, session.agent, session.via], ["ok", "concierge", "concierge"]);
});

test("a part switched off opens no session: open() is refused with the reason (503), recorded once and announced", async () => {
  const told = [];
  const listener = (event) => told.push(event);
  aiControl.events.on("limit", listener);
  try {
    await settings.save("ai.workloads", { workloads: [{ workload: "voice-avatar", enabled: false }] });
    const sockets = lines.length;
    const avatar = new VoiceAgentCall({ purpose: "concierge", channel: "concierge" });
    await assert.rejects(avatar.open(), (error) => error.status === 503 && error.aiBlocked === true && /switched off for “Walk-up avatar”/.test(error.message));
    avatar.abort();
    await settle();
    assert.equal(lines.length, sockets, "no socket was opened");
    const calls = aiUsage.recent({ workload: "voice-avatar" });
    assert.equal(calls.length, 1, "the refusal is the only record");
    assert.deepEqual([calls[0].status, calls[0].kind, calls[0].reason, calls[0].agent, calls[0].via], ["blocked", "voice", "off", "concierge", "concierge"]);
    assert.deepEqual(told.map((event) => event.workload), ["voice-avatar"]);

    // AI paused: the stand-ins wait (they aren't essential); calls with people carry on (they are).
    await settings.save("ai.workloads", { workloads: [] });
    await settings.save("ai.controls", { pauseAll: true, pauseNote: "Quarter-end review" });
    const standIn = new StandInSession({ instructions: "You are Noor, the duty engineer.", voice: "en-US-AvaNeural", manual: true, agent: "operations", missionId: "WF-7" });
    await assert.rejects(standIn.open(), (error) => error.status === 503 && /Quarter-end review/.test(error.message));
    standIn.close();
    assert.equal(lines.length, sockets);
    const [blocked] = aiUsage.recent({ workload: "voice-standins" });
    assert.deepEqual([blocked.status, blocked.reason, blocked.agent, blocked.missionId, blocked.via], ["blocked", "paused", "operations", "WF-7", "stand-in"]);
    const phone = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
    await phone.open();
    assert.equal(lines.length, sockets + 1, "the essential part opened its session");
    await phone.finish({ endReason: "test" });
  } finally {
    aiControl.events.off("limit", listener);
  }
});

test("the meter's arithmetic: a reply's tokens by kind, and their cost at the Voice Live price", () => {
  const used = new VoiceUsage();
  used.response(usage(1000, 200, 300, 5000, 6000));
  used.response(undefined);
  const { replies } = used.take();
  assert.deepEqual(replies, { input: 1000, cached: 200, cachedAudio: 0, output: 300, audioIn: 5000, audioOut: 6000, responses: 2 }, "a reply without usage still counts as a reply");
  const { cost, priced: hasPrice } = voiceCost("gpt-realtime-1.5", replies);
  assert.equal(hasPrice, true, "gpt-realtime prices gpt-realtime-1.5");
  assert.equal(usd(cost), usd((800 * 4 + 200 * 0.4 + 300 * 16 + 5000 * 32 + 6000 * 31) / 1e6));
  assert.deepEqual(used.take().replies, { input: 0, cached: 0, cachedAudio: 0, output: 0, audioIn: 0, audioOut: 0, responses: 0 }, "taken once");

  // Cached tokens beyond the text are the conversation's audio so far: the cached input price, not the audio one.
  const long = new VoiceUsage();
  long.response(usage(1000, 3000, 0, 5000, 0));
  const later = long.take().replies;
  assert.deepEqual([later.cached, later.cachedAudio, later.audioIn], [1000, 2000, 5000]);
  assert.equal(usd(voiceCost("gpt-realtime", later).cost), usd((1000 * 0.4 + 2000 * 0.4 + 3000 * 32) / 1e6));
  assert.equal(voiceCost("a-voice-model-without-a-price", later).priced, false);

  const heard = new VoiceUsage();
  heard.transcription({ type: "tokens", total_tokens: 140, input_tokens: 120, input_token_details: { text_tokens: 20, audio_tokens: 100 }, output_tokens: 20 });
  heard.transcription(undefined);
  assert.deepEqual(heard.take().transcription, { input: 20, audioIn: 100, output: 20, seconds: 0, items: 1 });
});

test("a long session is recorded every five minutes (figures only) and once at its end with its totals: nothing is counted twice", () => {
  const meter = new VoiceMeter({ workload: "voice-agent-calls", channel: "agent", agent: "operations", missionId: "WF-9", user: "Aisha" });
  meter.opening();
  meter.opened();
  const start = Date.now();
  meter.connect(start);
  const parts = [
    { text: 1000, cached: 200, out: 300, audioIn: 5000, audioOut: 6000 },
    { text: 500, cached: 0, out: 100, audioIn: 2000, audioOut: 3000 },
    { text: 200, cached: 100, out: 50, audioIn: 800, audioOut: 900 },
  ];
  const reply = (p) => meter.response(usage(p.text, p.cached, p.out, p.audioIn, p.audioOut));
  const bucket = () => ({ ...aiUsage.month().model[MODEL] });

  reply(parts[0]);
  meter.transcription({ type: "tokens", input_tokens: 100, input_token_details: { text_tokens: 0, audio_tokens: 100 }, output_tokens: 20 });
  meter.tick(start + 5 * 60_000);
  assert.equal(aiUsage.recent({ workload: "voice-agent-calls" }).length, 0, "figures only: no call in the log yet");
  let b = bucket();
  assert.deepEqual([b.calls, b.input, b.cached, b.output, b.audioIn, b.audioOut, b.minutes], [0, 1000, 200, 300, 5000, 6000, 5]);
  assert.equal(usd(b.cost), usd(priced(parts[0])), "the budget sees the spend while the call goes on");

  reply(parts[1]);
  meter.tick(start + 10 * 60_000);
  meter.tick(start + 10 * 60_000);
  reply(parts[2]);
  meter.end(start + 12 * 60_000);
  meter.end(start + 13 * 60_000);
  meter.tick(start + 15 * 60_000);

  const all = { text: 1700, cached: 300, out: 450, audioIn: 7800, audioOut: 9900 };
  b = bucket();
  assert.deepEqual([b.calls, b.ok, b.input, b.cached, b.output, b.audioIn, b.audioOut, b.minutes], [1, 1, all.text, all.cached, all.out, all.audioIn, all.audioOut, 12], "every token once, one call");
  assert.equal(usd(b.cost), usd(priced(all)));
  const calls = aiUsage.recent({ workload: "voice-agent-calls" });
  assert.equal(calls.length, 1);
  const [call] = calls;
  assert.deepEqual([call.kind, call.status, call.model, call.deployment, call.modelRef, call.agent, call.missionId, call.user, call.via], ["voice", "ok", MODEL, MODEL, "voice", "operations", "WF-9", "Aisha", "agent"]);
  assert.equal(call.endpoint, new URL(config.voiceLive.endpoint).host);
  assert.deepEqual([call.input, call.audioOut, call.minutes], [200, 900, 2], "the call itself carries the rest");
  assert.ok(Number.isFinite(call.ms));
  assert.deepEqual({ ...call.detail.totals, cost: usd(call.detail.totals.cost) }, { input: 1700, cached: 300, cachedAudio: 0, output: 450, audioIn: 7800, audioOut: 9900, minutes: 12, cost: usd(priced(all)) });
  assert.deepEqual([call.detail.responses, call.detail.channel], [3, "agent"]);
  assert.deepEqual({ ...call.detail.transcription, cost: undefined }, { model: config.voiceLive.transcribeModel, input: 0, audioIn: 100, output: 20, seconds: 0, cost: undefined });

  // The live transcripts are the transcription model's figures: no call of their own.
  const heard = aiUsage.month().model[config.voiceLive.transcribeModel];
  assert.deepEqual([heard.calls, heard.audioIn, heard.output], [0, 100, 20]);
  assert.equal(usd(heard.cost), usd((100 * 6 + 20 * 10) / 1e6));
});

test("a call is metered from Voice Live's own events; a session that could not open, or that Voice Live dropped, is a failed call", async () => {
  const call = new VoiceAgentCall({ purpose: "inbound", channel: "inbound", caller: "+97455550123" });
  await withAi({ user: "Hamad", userId: "u-1" }, () => call.open());
  const line = lines.at(-1);
  call.begin();
  play(line, { type: "response.done", response: { status: "completed", output: [], usage: usage(1000, 200, 300, 5000, 6000) } });
  play(line, { type: "conversation.item.input_audio_transcription.completed", item_id: "item-9", content_index: 0, transcript: "Hello?", usage: { type: "tokens", total_tokens: 60, input_tokens: 50, input_token_details: { text_tokens: 0, audio_tokens: 50 }, output_tokens: 10 } });
  await until(() => call.meter.usage.totals().replies.responses === 1 && call.meter.usage.totals().transcription.items === 1, "the usage to arrive");
  await call.finish({ endReason: "test" });
  const [session] = aiUsage.recent({ workload: "voice-calls" });
  assert.deepEqual([session.status, session.agent, session.via, session.user, session.userId, session.missionId], ["ok", "concierge", "inbound", "Hamad", "u-1", null]);
  assert.deepEqual([session.input, session.cached, session.output, session.audioIn, session.audioOut], [1000, 200, 300, 5000, 6000]);
  assert.equal(usd(session.cost), usd(priced({ text: 1000, cached: 200, out: 300, audioIn: 5000, audioOut: 6000 })));
  assert.deepEqual([session.detail.transcription.audioIn, session.detail.transcription.output], [50, 10]);

  // Refused at the handshake: one failed call with its time, nothing more when the caller aborts it.
  refuseNext = 401;
  const refused = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
  await assert.rejects(refused.open(), /handshake HTTP 401/);
  refused.abort();
  await settle();
  const failed = aiUsage.recent({ workload: "voice-calls", status: "error" });
  assert.equal(failed.length, 1);
  assert.deepEqual([failed[0].http, failed[0].kind, typeof failed[0].ms], [401, "voice", "number"]);

  // No sign-in token: the same.
  signIn = async () => {
    throw new Error("AADSTS70043: The refresh token has expired");
  };
  const unsigned = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
  await assert.rejects(unsigned.open(), /AADSTS70043/);
  unsigned.abort();
  signIn = goodToken;
  assert.equal(aiUsage.recent({ workload: "voice-calls", status: "error" }).length, 2);

  // Voice Live closed the session itself: the call ends as failed, once.
  const dropped = new VoiceAgentCall({ purpose: "inbound", channel: "inbound" });
  await dropped.open();
  let hungUp = 0;
  dropped.on("hangup", () => hungUp++);
  lines.at(-1).socket.close(1011, "internal error");
  await until(() => hungUp === 1, "the dropped session to hang up");
  await dropped.finish({ endReason: "dropped" });
  const [lost] = aiUsage.recent({ workload: "voice-calls" });
  assert.deepEqual([lost.status, lost.error], ["error", "Voice Live closed the session unexpectedly (code 1011)"]);
  assert.equal(aiUsage.day(undefined, "voice-calls").calls, 4, "one call per session: no double count");
});

test("a rehearsal stand-in: half the agents' longest reply and their liveliness, its own turn-taking; metered for the agent rehearsed", async () => {
  const plain = new StandInSession({ instructions: "You are Noor, the duty engineer.", voice: "en-US-AvaNeural", manual: true });
  await plain.open();
  const defaults = sessionOf(lines.at(-1));
  assert.deepEqual([defaults.max_response_output_tokens, defaults.temperature], [300, 0.8], "unchanged by default");
  plain.close();

  await settings.save("ai.voice", { maxReplyTokens: 800, temperature: 0.7, turnDetection: "server_vad", noiseSuppression: false });
  const standIn = new StandInSession({ instructions: "You are Noor, the duty engineer.", voice: "en-US-AvaNeural", manual: true, agent: "operations", missionId: "WF-7" });
  await standIn.open();
  const line = lines.at(-1);
  const session = sessionOf(line);
  assert.deepEqual([session.max_response_output_tokens, session.temperature], [400, 0.7]);
  assert.deepEqual(session.turn_detection, { type: "azure_semantic_vad", silence_duration_ms: 1100, interrupt_response: false, create_response: false }, "the stand-in's turn-taking is its own");
  assert.ok(!("input_audio_noise_reduction" in session));
  standIn.listen();
  play(line, { type: "response.done", response: { status: "completed", output: [], usage: usage(400, 0, 60, 1200, 1500) } });
  await until(() => standIn.meter.usage.totals().replies.responses === 1, "the reply's usage");
  standIn.close();
  standIn.close();
  const calls = aiUsage.recent({ workload: "voice-standins" });
  assert.equal(calls.length, 2, "one call per stand-in session");
  assert.deepEqual([calls[0].status, calls[0].agent, calls[0].missionId, calls[0].via, calls[0].input, calls[0].audioOut], ["ok", "operations", "WF-7", "stand-in", 400, 1500]);
});

test("a stand-in closed while its sign-in token was coming opens no session", async () => {
  let release;
  signIn = () => new Promise((resolve) => (release = () => resolve({ token: "test", expiresOnTimestamp: Date.now() + 60_000 })));
  const sockets = lines.length;
  const standIn = new StandInSession({ instructions: "You are Noor.", voice: "en-US-AvaNeural", manual: true });
  const opening = standIn.open();
  await until(() => release, "the token to be asked for");
  standIn.close();
  release();
  await opening;
  await settle();
  assert.equal(lines.length, sockets, "no socket");
  assert.equal(aiUsage.recent({ workload: "voice-standins" }).length, 0, "nothing opened, nothing metered");
});

// ---- Admin's test of Voice Live ----

/** A stub socket that plays one scripted answer: "ok", "error", "401", "silent" or "throws". */
class ScriptedSocket extends EventEmitter {
  static script = "ok";
  static last = null;
  constructor(url, options) {
    super();
    if (ScriptedSocket.script === "throws") throw new Error("getaddrinfo ENOTFOUND voice.example.invalid");
    Object.assign(this, { url, options, sent: [], terminated: false });
    ScriptedSocket.last = this;
    setImmediate(() => {
      if (ScriptedSocket.script === "silent") return;
      if (ScriptedSocket.script !== "401") return void this.emit("open");
      const response = Object.assign(new EventEmitter(), { statusCode: 401 });
      this.emit("unexpected-response", {}, response);
      setImmediate(() => {
        response.emit("data", JSON.stringify({ error: { code: "PermissionDenied", message: "The principal lacks the required data action" } }));
        response.emit("end");
      });
    });
  }

  send(data) {
    this.sent.push(JSON.parse(data));
    const answer = ScriptedSocket.script === "error" ? { type: "error", error: { message: "Invalid value for 'temperature'" } } : { type: "session.updated", session: { model: "gpt-realtime-1.5" } };
    setImmediate(() => this.emit("message", Buffer.from(JSON.stringify(answer))));
  }

  terminate() {
    this.terminated = true;
  }
}

test("Admin's test of Voice Live opens a session with the current settings, waits for Voice Live to confirm it, closes it and meters nothing", async () => {
  await settings.save("ai.voice", { temperature: 1, noiseSuppression: false });
  ScriptedSocket.script = "ok";
  const result = await testVoiceLive({ WebSocket: ScriptedSocket });
  assert.equal(result.ok, true);
  assert.equal(result.model, "gpt-realtime-1.5");
  assert.match(result.detail, /^Voice Live answered with gpt-realtime-1\.5 in \d+ ms$/);
  assert.ok(Number.isInteger(result.ms));
  const socket = ScriptedSocket.last;
  assert.equal(socket.url, `${config.voiceLive.endpoint}/voice-live/realtime?api-version=${config.voiceLive.apiVersion}&model=${MODEL}`);
  assert.equal(socket.options.headers.Authorization, "Bearer test");
  const [update] = socket.sent;
  assert.equal(update.type, "session.update");
  assert.ok(!("tools" in update.session), "no tools");
  assert.deepEqual([update.session.max_response_output_tokens, update.session.temperature, update.session.input_audio_noise_reduction], [600, 1, null]);
  assert.equal(update.session.turn_detection.create_response, false, "nothing would be answered");
  assert.equal(socket.terminated, true, "closed");
  assert.equal(aiUsage.recent().length, 0, "metered as nothing");

  // Against the scripted Voice Live itself, over a real socket.
  const real = await testVoiceLive();
  assert.equal(real.ok, true, real.detail);
});

test("Admin's test of Voice Live says what went wrong in plain words and never throws", async () => {
  ScriptedSocket.script = "401";
  assert.deepEqual(pick(await testVoiceLive({ WebSocket: ScriptedSocket })), { ok: false, detail: "Voice Live refused the app's identity (HTTP 401): The principal lacks the required data action" });
  ScriptedSocket.script = "error";
  assert.deepEqual(pick(await testVoiceLive({ WebSocket: ScriptedSocket })), { ok: false, detail: "Voice Live refused the session: Invalid value for 'temperature'" });
  ScriptedSocket.script = "silent";
  assert.deepEqual(pick(await testVoiceLive({ WebSocket: ScriptedSocket, timeoutMs: 200 })), { ok: false, detail: "Voice Live did not answer within 0.2 s" });
  assert.equal(ScriptedSocket.last.terminated, true, "the socket that never answered is closed");
  ScriptedSocket.script = "throws";
  assert.deepEqual(pick(await testVoiceLive({ WebSocket: ScriptedSocket })), { ok: false, detail: `Voice Live could not be reached at ${new URL(config.voiceLive.endpoint).host}: getaddrinfo ENOTFOUND voice.example.invalid` });
  signIn = async () => {
    throw new Error("AADSTS700082: The refresh token has expired due to inactivity");
  };
  assert.deepEqual(pick(await testVoiceLive({ WebSocket: ScriptedSocket })), { ok: false, detail: "The app's Azure sign-in has expired (on a laptop, run az login)" });
  signIn = goodToken;

  // Over a real socket: the scripted Voice Live refuses the handshake.
  refuseNext = 403;
  const real = await testVoiceLive();
  assert.equal(real.ok, false);
  assert.match(real.detail, /^Voice Live refused the app's identity \(HTTP 403\)/);
  assert.equal(aiUsage.recent().length, 0, "metered as nothing");
});

function pick({ ok, detail }) {
  return { ok, detail };
}
