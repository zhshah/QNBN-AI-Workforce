// Runaway replies (server/runaway.js): a voice model can get stuck saying one word over and over (an agent said
// "poverty." again and again on a rehearsal call until it was hung up, 5 Nov 2026). A reply's words stream in well ahead
// of its audio, so a reply caught looping is cancelled before much of it is heard, what it said before the loop is kept,
// the loop leaves the model's memory and the reply is asked for again. The agent's and the AI stand-ins' sessions run
// against a scripted Voice Live on localhost: nothing here reaches Azure or a model, and no conversation is saved.
import { test, after } from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { WebSocketServer } from "ws";

// The settings (Voice Live tuning) and the AI meter on temporary files, not the app's data folder.
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "runaway-"));
Object.assign(process.env, { SETTINGS_FILE: path.join(scratch, "settings.json"), AI_USAGE_FILE: path.join(scratch, "ai-usage.json") });
process.on("exit", () => fs.rmSync(scratch, { recursive: true, force: true }));

// The scripted Voice Live confirms sessions, records what each client sends and plays server events back to the latest.
const voiceLive = new WebSocketServer({ host: "127.0.0.1", port: 0 });
await once(voiceLive, "listening");
const line = { socket: null, received: [] };
voiceLive.on("connection", (socket) => {
  const received = [];
  Object.assign(line, { socket, received });
  socket.on("message", (raw) => {
    const event = JSON.parse(raw.toString());
    received.push(event);
    if (event.type === "session.update") socket.send(JSON.stringify({ type: "session.updated" }));
  });
});
after(() => {
  for (const client of voiceLive.clients) client.terminate();
  voiceLive.close();
});

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;
process.env.VOICELIVE_ENDPOINT = `http://127.0.0.1:${voiceLive.address().port}`;

const { runaway, untangle } = await import("../server/runaway.js");
const { credential } = await import("../server/azure.js");
credential.getToken = async () => ({ token: "test", expiresOnTimestamp: Date.now() + 3_600_000 });
const { crm } = await import("../server/crm.js");
crm.saveConversation = async () => {};
const { StandInSession, PcmLine } = await import("../server/standin.js");
const { VoiceAgentCall } = await import("../server/voice-agent.js");
const { Conference } = await import("../server/conference.js");

const SAID = "Understood. The spare amplifier is on its way to West Bay, and ";
const KEPT = "Understood. The spare amplifier is on its way to West Bay, and…";
const AUDIO = Buffer.alloc(9600).toString("base64");

/** One reply as Voice Live streams it: each piece of its words, then the audio of it (none when `audio` is false). */
function reply(itemId, words, { status = "completed", audio = true } = {}) {
  return [
    { type: "response.created", response: { id: `response-${itemId}` } },
    { type: "response.output_item.added", item: { id: itemId, type: "message" } },
    ...words.flatMap((delta) => [
      { type: "response.audio_transcript.delta", item_id: itemId, delta },
      ...(audio ? [{ type: "response.audio.delta", item_id: itemId, delta: AUDIO }] : []),
    ]),
    { type: "response.audio_transcript.done", item_id: itemId, transcript: words.join("") },
    { type: "response.done", response: { status, output: [{ id: itemId, type: "message", status: status === "completed" ? "completed" : "incomplete" }] } },
  ];
}
// A reply that gets stuck. The scripted model keeps going after the cancel: what follows it must be dropped. Without
// audio, its words gave the loop away before any of it could be heard.
const looping = (itemId, { audio = true } = {}) => reply(itemId, [SAID, ...Array(9).fill("poverty. ")], { status: "cancelled", audio });
// Audio heard before the 6th "poverty." gives the loop away: that of the first words and of five "poverty.".
const AUDIO_BEFORE_CUT = 6;

const play = (events) => events.forEach((event) => line.socket.send(JSON.stringify(event)));
/** What the scripted Voice Live has received from its latest client (since forget()). */
const sent = () => line.received.map((event) => event.type);
const forget = () => (line.received.length = 0);
// Long enough for anything else the client would send to have arrived.
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));
async function until(check, what) {
  for (const giveUp = Date.now() + 3000; !check(); await new Promise((resolve) => setTimeout(resolve, 10))) {
    if (Date.now() > giveUp) throw new Error(`Timed out waiting for ${what}`);
  }
}

test("the same word, or the same few words, said over and over is a loop; what came before it is kept", () => {
  assert.deepEqual(runaway(`${SAID}${"poverty. ".repeat(6)}`), { unit: "poverty", times: 6, kept: KEPT });
  assert.equal(runaway(`${SAID}${"poverty. ".repeat(5)}`), null, "five times is not a loop yet");
  assert.equal(runaway(`${"poverty ".repeat(5)}poverty`), null, "the last word may still be arriving");
  assert.deepEqual(runaway("poverty ".repeat(6)), { unit: "poverty", times: 6, kept: "" });
  assert.equal(runaway(`In the meantime, ${"poverty ".repeat(6)}`)?.kept, "In the meantime…");
  assert.deepEqual(runaway(`Noted. ${"the line, ".repeat(5)}`), { unit: "the line", times: 5, kept: "Noted." });
  assert.deepEqual(runaway(`Noted. ${"check the line, ".repeat(4)}`), { unit: "check the line", times: 4, kept: "Noted." });
});

test("speech that repeats itself on purpose is no loop, and numbers read out digit by digit stay whole", () => {
  for (const text of [
    "No, no, no. That's the wrong cabinet. ",
    "Thank you, thank you so much! ",
    "Count with me: one, two, three, four, five, six. ",
    "Your callback number is four four zero zero zero zero zero zero. ",
    "That's 4 4 0 0 0 0 0 0 0, and the ticket is 1000 1000 1000. ",
  ]) {
    assert.equal(runaway(text), null, text);
  }
  assert.equal(runaway("zero ".repeat(16))?.times, 16, "a number that never ends is still a loop");
  assert.equal(untangle("Call four four zero zero zero zero zero zero now."), "Call four four zero zero zero zero zero zero now.");
  assert.equal(untangle("No, no, no. That is wrong."), "No, no, no. That is wrong.");
});

test("a line that still repeats itself is cut down to one", () => {
  assert.equal(untangle("Thanks. poverty. poverty. poverty. poverty. We will be there at ten."), "Thanks. poverty. We will be there at ten.");
  assert.equal(untangle("the line, the line, the line, the line is down"), "the line is down");
});

test("the agent's looping reply is cut off, forgotten and asked for again; after two retries its turn ends", async () => {
  const call = new VoiceAgentCall({ purpose: "inbound", channel: "inbound", counterpart: "ai" });
  const heard = { audio: 0, clears: 0, turns: 0, ui: [] };
  call.on("audio", () => heard.audio++);
  call.on("clear-audio", () => heard.clears++);
  call.on("turn.done", () => heard.turns++);
  call.on("ui", (event) => heard.ui.push(event));
  await call.open();
  const conference = {
    cuts: 0,
    turns: [],
    agentCut() {
      this.cuts++;
    },
    onAgentTurn(text, options) {
      this.turns.push({ text, cut: Boolean(options?.cut) });
    },
    agentAudio() {},
  };
  call.conference = conference;
  try {
    assert.equal(line.received[0].session.max_response_output_tokens, 600, "a reply has a length cap");

    // The 6th "poverty." gives the loop away: the reply is cancelled, the line drops its queued audio and shows what
    // came before; once the reply has ended the loop is deleted and the agent is asked to answer again.
    play(looping("item-1"));
    await until(() => sent().includes("response.create"), "the reply to be asked for again");
    await settle();
    assert.deepEqual(sent().slice(1), ["response.cancel", "conversation.item.create", "conversation.item.delete", "response.create"]);
    assert.match(line.received[2].item.content[0].text, /did not come through/);
    assert.equal(line.received[3].item_id, "item-1", "the loop leaves the model's memory");
    assert.equal(heard.audio, AUDIO_BEFORE_CUT, "no audio after the cut");
    assert.equal(heard.clears, 1, "what was queued on the line is dropped");
    assert.equal(conference.cuts, 1, "the conference knows the agent stopped speaking");
    assert.equal(heard.ui.filter((e) => e.type === "transcript.delta" && e.id === "item-1").length, 6, "the 6th poverty is never shown");
    assert.deepEqual(heard.ui.filter((e) => e.type === "transcript.done" && e.id === "item-1").map((e) => e.text), [KEPT]);
    assert.equal(call.transcript.get("item-1").text, KEPT);
    assert.equal(heard.turns, 0, "the agent's turn goes on");
    assert.deepEqual(conference.turns, []);

    // The answer it gives again is an ordinary reply.
    forget();
    play(reply("item-2", ["Sorry: ", "the spare amplifier is on its way."]));
    await until(() => heard.turns === 1, "the reply given again to end");
    await settle();
    assert.deepEqual(sent(), [], "an ordinary reply is left alone");
    assert.deepEqual(conference.turns, [{ text: "Sorry: the spare amplifier is on its way.", cut: false }]);

    // A second loop is asked for again too; after a third the turn ends with what was said before it.
    play(looping("item-3"));
    await until(() => sent().includes("response.create"), "the second retry");
    await settle();
    forget();
    play(looping("item-4"));
    await until(() => heard.turns === 2 && sent().includes("conversation.item.delete"), "the third loop's turn to end");
    await settle();
    assert.deepEqual(sent(), ["response.cancel", "conversation.item.delete"], "no more retries");
    assert.deepEqual(conference.turns.at(-1), { text: KEPT, cut: true });
    assert.equal(heard.clears, 3);
  } finally {
    call.finished = true;
    call.ws.close();
  }
});

test("a stand-in's looping reply is cut off: its queued audio is dropped, what it said is kept, the loop forgotten and the reply asked for again", async () => {
  const standIn = new StandInSession({ instructions: "You are Eng. Saad Al-Naimi, QNBN's DAS engineer.", voice: "en-US-AndrewNeural", manual: true });
  const heard = { audio: 0, said: [], clears: 0, done: 0 };
  standIn.on("audio", () => heard.audio++);
  standIn.on("said", (text) => heard.said.push(text));
  standIn.on("clear", () => heard.clears++);
  standIn.on("done", () => heard.done++);
  await standIn.open();
  standIn.listen();
  try {
    assert.equal(line.received[0].session.max_response_output_tokens, 300, "a reply has a length cap");

    play(looping("item-1"));
    await until(() => sent().includes("response.create"), "the reply to be asked for again");
    await settle();
    assert.deepEqual(sent().slice(1), ["response.cancel", "conversation.item.delete", "conversation.item.create", "response.create"]);
    assert.equal(line.received[2].item_id, "item-1", "the loop leaves the stand-in's memory");
    assert.match(line.received[3].item.content[0].text, /did not come through/);
    assert.equal(heard.audio, AUDIO_BEFORE_CUT, "no audio after the cut");
    assert.equal(heard.clears, 1, "what was queued on the line is dropped");
    assert.deepEqual(heard.said, [KEPT]);
    assert.equal(heard.done, 0, "its turn goes on");

    forget();
    play(reply("item-2", ["I'm on site now. ", "The amplifier is in the van."]));
    await until(() => heard.done === 1, "the reply given again");
    await settle();
    assert.deepEqual(sent(), [], "an ordinary reply is left alone");
    assert.equal(heard.said.at(-1), "I'm on site now. The amplifier is in the van.");

    // A second loop is asked for again too; after a third the turn ends.
    play(looping("item-3"));
    await until(() => sent().includes("response.create"), "the second retry");
    await settle();
    forget();
    play(looping("item-4", { audio: false }));
    await until(() => heard.done === 2 && sent().includes("conversation.item.delete"), "the third loop's turn to end");
    await settle();
    assert.deepEqual(sent(), ["response.cancel", "conversation.item.delete"], "no more retries");
  } finally {
    standIn.close();
  }
});

test("on a three-way call a stand-in whose turn ends without a word hands the turn back to the agent", async () => {
  const notes = [];
  const call = { connectedAt: new Date(), busy: false, hearing: false, ending: null, finished: false, emit() {}, standInSaid() {}, note: (text, options) => notes.push({ text, respond: Boolean(options?.respond) }) };
  const conference = new Conference({
    workflowId: "WF-TEST",
    callId: "call-test",
    guest: { name: "Imran Qureshi", kind: "ai", standIn: { instructions: "You are Imran Qureshi, a QNBN client.", voice: "en-US-AndrewNeural" } },
    partner: { name: "Eng. Saad Al-Naimi", role: "DAS engineer", organisation: "QNBN", kind: "ai" },
  });
  conference.attachAgent(call);
  try {
    const guest = await conference.openStandIn("guest");
    guest.listen();
    let done = 0;
    guest.on("done", () => done++);
    conference.agentAudio(48 * 500);

    // A turn that was heard: the agent answers what it heard, as always.
    play(reply("g-1", ["Hello, ", "Imran here."]));
    await until(() => done === 1, "the guest's first turn");
    assert.deepEqual(notes, []);

    // Three loops cut off before a word was heard: two are asked for again, the third ends the turn in silence.
    for (const [i, id] of ["g-2", "g-3"].entries()) {
      play(looping(id, { audio: false }));
      await until(() => sent().filter((type) => type === "response.create").length === i + 1, `retry ${i + 1}`);
    }
    play(looping("g-4", { audio: false }));
    await until(() => done === 2, "the silent turn to end");
    assert.equal(notes.length, 1, "the agent is told");
    assert.equal(notes[0].respond, true);
    assert.match(notes[0].text, /Imran Qureshi's reply did not come through/);

    // While the agent is busy (speaking, or about to) the call goes on by itself.
    call.busy = true;
    play(looping("g-5", { audio: false }));
    await until(() => done === 3, "another silent turn");
    await settle();
    assert.equal(notes.length, 1);
  } finally {
    conference.close();
  }
});

test("a rehearsal line drops what a cut-off reply still had queued", () => {
  const pcmLine = new PcmLine(() => {});
  pcmLine.push(Buffer.alloc(PcmLine.FRAME_BYTES * 25));
  assert.equal(pcmLine.idle, false);
  pcmLine.clear();
  assert.equal(pcmLine.idle, true);
});

test("on a three-way call a cut-off agent stops speaking at once, and its turn ends even when it said nothing", () => {
  const conference = new Conference({
    workflowId: "WF-TEST",
    callId: "call-test",
    guest: { name: "Imran Qureshi", kind: "ai" },
    partner: { name: "Eng. Saad Al-Naimi", role: "DAS engineer", organisation: "QNBN", kind: "ai" },
  });
  try {
    conference.agentAudio(48 * 8000);
    assert.ok(conference.agentUntil > Date.now() + 7000, "8 s of the reply were queued");
    conference.agentCut();
    assert.ok(conference.agentUntil <= Date.now(), "the dropped audio is not waited for");
    conference.onAgentTurn("");
    assert.equal(conference.expect, null, "a reply without words is no turn");
    conference.onAgentTurn("", { cut: true });
    assert.equal(conference.expect?.slot, "guest", "after a cut-off reply the guest has the floor");
  } finally {
    conference.close();
  }
});
