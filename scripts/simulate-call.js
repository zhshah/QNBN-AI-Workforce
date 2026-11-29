// Rehearse a conversation without a phone or microphone: a synthetic guest voice (Azure Speech) talks to the real agent.
// Usage: npm run simulate -- [guestId] [scenario]    e.g. G1001 pre_arrival, G1001 transfer (airport pickup hand-off),
// G1003 maintenance (air conditioning -> Operations), G1002 wifi (Wi-Fi -> IT) or G1002 concierge (walk-up avatar)
import { config } from "../server/config.js";
import { getToken } from "../server/azure.js";
import { crm } from "../server/crm.js";
import { mailer } from "../server/mailer.js";
import { workflows } from "../server/workflows.js";
import { VoiceAgentCall } from "../server/voice-agent.js";

const SCRIPTS = {
  transfer: [
    "Yes, speaking.",
    "We land at ten past two in the afternoon on flight QR 008, so we should be at the hotel around three thirty.",
    "Yes please, a car from the airport would be wonderful. We are five people with five suitcases.",
    "Yes, this mobile number is fine for the driver. That's everything, thank you.",
    "Goodbye.",
  ],
  maintenance: [
    "Yes, this is Kenji.",
    "The room is lovely, but the air conditioning is not cooling at all. It is still twenty eight degrees in here.",
    "Yes, I am in the room now. Please send someone as soon as possible.",
    "No, that's everything. Thank you, goodbye.",
  ],
  wifi: [
    "Yes, speaking.",
    "The room is great, but the Wi-Fi keeps dropping, and I have an important video call in an hour.",
    "Yes please, that would be a big help.",
    "No, that's all. Thank you, goodbye.",
  ],
  concierge: [
    "Hi Layla, I'm Sarah Mitchell.",
    "What does my bill look like so far?",
    "Could you book a table for two at The Pearl Grill tonight at eight thirty?",
    "Yes please, go ahead and book it.",
    "That's all, thank you. Goodbye.",
  ],
  pre_arrival: [
    "Yes, speaking.",
    "We should reach the hotel at around three thirty in the afternoon. Is breakfast included in my booking, and what time does it start?",
    "Lovely. On our last day, could we also get a late check-out, around two in the afternoon?",
    "No, that's everything. Thank you very much, goodbye.",
  ],
  checkin_followup: [
    "Yes, this is me.",
    "Yes, we checked in fine, the room is great. Could you book a table for two at The Pearl Grill tonight at eight?",
    "Perfect, that's all for now. Thanks, bye.",
  ],
  checkout: [
    "Yes, hello.",
    "My flight is late tonight. Could I keep the room until four in the afternoon? And I need a car to the airport at ten tonight.",
    "Great, thank you. Goodbye.",
  ],
  feedback: [
    "Yes, speaking.",
    "It was a good stay, I'd give it four out of five. The pool was lovely, but the Wi-Fi was slow in my room.",
    "No, that's all. Bye.",
  ],
};

const [guestId = "G1001", scenario = "pre_arrival"] = process.argv.slice(2);
const lines = SCRIPTS[scenario];
if (!lines) throw new Error(`Unknown scenario ${scenario}. Use one of: ${Object.keys(SCRIPTS).join(", ")}`);
const purpose = { transfer: "pre_arrival", maintenance: "checkin_followup", wifi: "checkin_followup" }[scenario] ?? scenario;
if (!config.voiceLive.resourceId) throw new Error("Set VOICELIVE_RESOURCE_ID in .env (used for Speech synthesis of the guest voice).");

const serverRunning = await fetch(`http://127.0.0.1:${config.port}/api/config`).then(() => true, () => false);
if (serverRunning) {
  console.error("Stop the app server first: the simulator and the server both write data/crm.json.");
  process.exit(1);
}

async function synthesize(text) {
  const ssml = `<speak version="1.0" xml:lang="en-GB"><voice name="${["Ms.", "Mrs."].includes(before.title) ? "en-GB-SoniaNeural" : "en-GB-RyanNeural"}">${text.replace(/[<&]/g, "")}</voice></speak>`;
  const response = await fetch(`${config.voiceLive.endpoint}/tts/cognitiveservices/v1`, {
    method: "POST",
    headers: {
      Authorization: `Bearer aad#${config.voiceLive.resourceId}#${await getToken()}`,
      "Content-Type": "application/ssml+xml",
      "X-Microsoft-OutputFormat": "raw-24khz-16bit-mono-pcm",
      "User-Agent": "hotel-concierge-simulator",
    },
    body: ssml,
  });
  if (!response.ok) throw new Error(`Speech synthesis returned HTTP ${response.status}`);
  return Buffer.from(await response.arrayBuffer());
}

await crm.load();
await mailer.load();
await workflows.load();
const before = structuredClone(crm.get(guestId));
if (!before) throw new Error(`Unknown guest ${guestId}`);

const call = new VoiceAgentCall(purpose === "concierge" ? { purpose, channel: "concierge", simulated: true } : { guestId, purpose, simulated: true });
let agentTurns = 0;
let lastAgentActivity = Date.now();
let toolsRunning = 0;
let hungUp = false;
let avatarSpeaking = false;
let videoBytes = 0;

call.on("video", (chunk) => (videoBytes += chunk.length));
call.on("ui", (event) => {
  if (event.type.startsWith("transcript") || event.type === "tool") lastAgentActivity = Date.now();
  if (event.type === "agent.speaking") avatarSpeaking = event.speaking;
  if (event.type === "guest.identified") console.log(`  bind  | session bound to ${event.name} (${event.guestId})`);
  if (event.type === "transcript.done") {
    if (event.role === "agent") agentTurns += 1;
    console.log(`${event.role === "agent" ? config.hotel.agentName.padEnd(6) : "Guest "}| ${event.text}`);
  }
  if (event.type === "tool") {
    toolsRunning += event.status === "running" ? 1 : -1;
    if (event.status !== "running") console.log(`  tool  | ${event.label}${event.detail ? ` -> ${event.detail}` : ""}`);
  }
  if (event.type === "error") console.log(`  ERROR | ${event.message}`);
});
call.on("hangup", () => (hungUp = true));

// Real-time "phone line": 40 ms frames of queued guest speech, otherwise silence.
const FRAME_BYTES = 24000 * 2 * 0.04;
let queue = Buffer.alloc(0);
const line = setInterval(() => {
  const frame = Buffer.alloc(FRAME_BYTES);
  queue.copy(frame, 0, 0, Math.min(FRAME_BYTES, queue.length));
  queue = queue.subarray(Math.min(FRAME_BYTES, queue.length));
  call.sendAudio(frame);
}, 40);

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitForAgent(turnsBefore, timeoutMs = 45_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (hungUp) return;
    if (agentTurns > turnsBefore && toolsRunning === 0 && !avatarSpeaking && Date.now() - lastAgentActivity > 2500) return;
    await sleep(100);
  }
  throw new Error("The agent did not finish its turn in time");
}

const started = Date.now();
try {
  await call.open();
  console.log(`Simulating "${purpose}" ${call.channel} conversation as ${before.fullName} (${config.voiceLive.model})\n`);
  call.begin();
  await waitForAgent(0);
  for (const text of lines) {
    if (hungUp) break;
    const turns = agentTurns;
    queue = Buffer.concat([queue, await synthesize(text)]);
    await sleep((queue.length / 48000) * 1000);
    await waitForAgent(turns);
  }
  for (let i = 0; i < 200 && !hungUp; i++) await sleep(100);
} finally {
  clearInterval(line);
  await call.finish({ endReason: hungUp ? "agent ended the conversation" : "simulation ended" });
}

console.log(`\nAgent ${hungUp ? "ended the conversation itself" : "did NOT end the conversation"} after ${Math.round((Date.now() - started) / 1000)} s.`);
if (call.channel === "concierge") console.log(`Avatar video received: ${(videoBytes / 1024 / 1024).toFixed(1)} MB`);
if (config.chat.deployment) {
  for (let i = 0; i < 60 && !crm.getConversation(call.id)?.aiNotes; i++) await sleep(500);
}
const after = crm.get(guestId);
const conversation = crm.getConversation(call.id);
console.log("\nBooking-system changes:");
console.log("  arrival      ", JSON.stringify(before.booking.arrival), "->", JSON.stringify(after.booking.arrival));
console.log("  lateCheckout ", JSON.stringify(after.booking.lateCheckout));
console.log("  checkOutPlan ", JSON.stringify(after.booking.checkOutPlan ?? null));
console.log("  requests     ", after.requests.length - before.requests.length, "new:", after.requests.slice(before.requests.length).map((r) => `${r.category}: ${r.details}`));
console.log("  reservations ", after.reservations.length - before.reservations.length, "new:", after.reservations.slice(before.reservations.length).map((r) => `${r.service} ${r.venue} ${r.date} ${r.time}`));
console.log("  tasks        ", after.tasks.length - before.tasks.length, "new");
console.log("\nConversation record:");
console.log("  ", JSON.stringify({ id: conversation.id, channel: conversation.channel, status: conversation.status, guest: conversation.guestName, outcome: conversation.outcome, durationSec: conversation.durationSec, transcriptEntries: conversation.transcript.length, actions: conversation.actions.map((a) => a.label) }));
console.log("  AI summary   ", JSON.stringify(conversation.aiNotes));
const handoffs = () => workflows.list().filter((w) => w.sourceConversationId === call.id);
// Hand-offs start when the conversation ends; give the agents a moment to reach their first call.
for (let i = 0; i < 100 && handoffs().some((w) => ["waiting_handoff", "working"].includes(w.status)); i++) await sleep(200);
for (const w of handoffs()) console.log("  hand-off     ", JSON.stringify({ id: w.id, type: w.type, status: w.status, statusText: w.statusText, calls: w.calls.map((c) => `${c.title} [${c.status}]`) }));
process.exit(0);
