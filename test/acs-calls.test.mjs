// ACS calls: Call Automation signs each call's events (webhooks) and its audio stream (a WebSocket) with the same kind of
// token. As a call connects, both arrive at the same moment; the first call after a restart must not have one of them
// refused while the other downloads the signing keys (that left an answered call silent). The keys are downloaded at
// startup, a failed download is retried within seconds, and a call whose CallConnected event never comes starts on its
// audio stream. Nothing here reaches ACS: its signing keys are served from memory.
import { mock, test } from "node:test";
import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { createSign, generateKeyPairSync } from "node:crypto";

for (const [key, value] of Object.entries({ ACS_ENDPOINT: "https://acs.example.invalid", VOICELIVE_ENDPOINT: "https://ai.example.invalid", EMBEDDING_ENDPOINT: "https://ai.example.invalid", SEARCH_ENDPOINT: "https://search.example.invalid", CHAT_DEPLOYMENT: "" })) process.env[key] ??= value;

const ISSUER = "https://acscallautomation.communication.azure.com";
const KEYS_URL = `${ISSUER}/calling/keys`;
const RESOURCE = "00000000-1111-4222-8333-444444444444";
const KID = "acs-test-key";
const signer = generateKeyPairSync("rsa", { modulusLength: 2048 });
const forger = generateKeyPairSync("rsa", { modulusLength: 2048 });

// ACS's key endpoint, answering after a delay (as over the internet), or failing when told to.
let downloads = 0;
let failNext = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  if (String(url) !== KEYS_URL) return realFetch(url, init);
  downloads += 1;
  await new Promise((resolve) => setTimeout(resolve, 40));
  if (failNext > 0) {
    failNext -= 1;
    return new Response("unavailable", { status: 503 });
  }
  return new Response(JSON.stringify({ keys: [{ ...signer.publicKey.export({ format: "jwk" }), kid: KID, use: "sig" }] }), { status: 200, headers: { "content-type": "application/json" } });
};

const b64 = (value) => Buffer.from(JSON.stringify(value)).toString("base64url");
function acsToken(claims = {}, { kid = KID, key = signer.privateKey } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64({ alg: "RS256", typ: "JWT", kid });
  const body = b64({ iss: ISSUER, aud: RESOURCE, nbf: now - 5, exp: now + 300, ...claims });
  return `Bearer ${head}.${body}.${createSign("RSA-SHA256").update(`${head}.${body}`).sign(key).toString("base64url")}`;
}

test("a call connecting right after a restart: its event and its audio stream are both verified (one key download)", async () => {
  const { verifyAcsToken } = await import("../server/acs-auth.js?race");
  downloads = 0;
  // CallConnected, ParticipantsUpdated and the audio stream's WebSocket, all at once, with no keys yet.
  const verdicts = await Promise.all([verifyAcsToken(acsToken(), RESOURCE), verifyAcsToken(acsToken(), RESOURCE), verifyAcsToken(acsToken(), RESOURCE)]);
  assert.deepEqual(verdicts, [true, true, true]);
  assert.equal(downloads, 1, "the three checks shared one download");
  // Still strict: another resource, an expired token, another key's signature, a key ACS never published, no token.
  assert.equal(await verifyAcsToken(acsToken({ aud: "11111111-1111-4111-8111-111111111111" }), RESOURCE), false);
  assert.equal(await verifyAcsToken(acsToken({ exp: Math.floor(Date.now() / 1000) - 600 }), RESOURCE), false);
  assert.equal(await verifyAcsToken(acsToken({ iss: "https://example.com" }), RESOURCE), false);
  assert.equal(await verifyAcsToken(acsToken({}, { key: forger.privateKey }), RESOURCE), false);
  assert.equal(await verifyAcsToken(acsToken({}, { kid: "forged" }), RESOURCE), false);
  assert.equal(await verifyAcsToken(undefined, RESOURCE), false);
  assert.equal(await verifyAcsToken(acsToken(), ""), false);
  assert.equal(downloads, 1, "an unknown key does not download again within the minute");
});

test("the keys are downloaded at startup, so the first call waits for nothing", async () => {
  const { verifyAcsToken, warmAcsKeys } = await import("../server/acs-auth.js?warm");
  downloads = 0;
  assert.equal(await warmAcsKeys(), 1);
  assert.equal(downloads, 1);
  assert.equal(await verifyAcsToken(acsToken(), RESOURCE), true);
  assert.equal(downloads, 1, "the call used the keys downloaded at startup");
});

test("ACS's key endpoint failing: the calls at that moment are refused, and the next tries again seconds later", async () => {
  const { verifyAcsToken } = await import("../server/acs-auth.js?retry");
  downloads = 0;
  failNext = 1;
  assert.deepEqual(await Promise.all([verifyAcsToken(acsToken(), RESOURCE), verifyAcsToken(acsToken(), RESOURCE)]), [false, false]);
  assert.equal(downloads, 1);
  mock.timers.enable({ apis: ["Date"], now: Date.now() });
  try {
    assert.equal(await verifyAcsToken(acsToken(), RESOURCE), false, "not again at once");
    assert.equal(downloads, 1);
    mock.timers.tick(6_000);
    assert.equal(await verifyAcsToken(acsToken(), RESOURCE), true, "a few seconds later the keys download");
    assert.equal(downloads, 2);
  } finally {
    mock.timers.reset();
  }
});

/** A media WebSocket as ACS opens it, for a leg of this app. */
function mediaSocket() {
  const socket = new EventEmitter();
  socket.readyState = 1;
  socket.closed = null;
  socket.close = (code) => (socket.closed = code ?? 1000);
  socket.send = () => {};
  return socket;
}

test("a call whose CallConnected event never comes starts on its audio stream; with the event, it starts once", async () => {
  const { AcsLeg, connectLegMedia, legEvents } = await import("../server/acs-leg.js");
  const warn = console.warn;
  console.warn = () => {};
  mock.timers.enable({ apis: ["setTimeout"] });
  try {
    // The event lost on the way: the audio stream is up, so after a short grace the call counts as connected.
    const lost = new AcsLeg("[call lost-event]");
    let connected = 0;
    lost.on("connected", () => (connected += 1));
    connectLegMedia(mediaSocket(), new URL(`wss://app.example/ws/acs-media?leg=${lost.id}`));
    assert.ok(lost.socket);
    mock.timers.tick(2_900);
    assert.equal(connected, 0, "not before the grace period");
    mock.timers.tick(200);
    assert.equal(connected, 1);
    assert.equal(lost.connected, true);
    lost.close();
    // The usual order: the stream, then CallConnected a moment later: connected once, no second start.
    const usual = new AcsLeg("[call usual]");
    let starts = 0;
    usual.on("connected", () => (starts += 1));
    connectLegMedia(mediaSocket(), new URL(`wss://app.example/ws/acs-media?leg=${usual.id}`));
    legEvents(usual.id, [{ type: "Microsoft.Communication.CallConnected", data: {} }]);
    mock.timers.tick(5_000);
    assert.equal(starts, 1);
    usual.close();
    // A call that ended meanwhile never starts.
    const gone = new AcsLeg("[call gone]");
    let late = 0;
    gone.on("connected", () => (late += 1));
    connectLegMedia(mediaSocket(), new URL(`wss://app.example/ws/acs-media?leg=${gone.id}`));
    gone.close();
    mock.timers.tick(5_000);
    assert.equal(late, 0);
    // A stream for a call this app does not have is closed.
    const stray = mediaSocket();
    connectLegMedia(stray, new URL("wss://app.example/ws/acs-media?leg=not-a-call"));
    assert.equal(stray.closed, 1008);
  } finally {
    mock.timers.reset();
    console.warn = warn;
  }
});
