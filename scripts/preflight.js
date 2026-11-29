import WebSocket from "ws";
import fs from "node:fs/promises";
import sql from "mssql";
import { QueueClient } from "@azure/storage-queue";
import { SearchIndexClient } from "@azure/search-documents";
import { CommunicationIdentityClient } from "@azure/communication-identity";
import { EmailClient } from "@azure/communication-email";
import { config } from "../server/config.js";
import { credential, getToken, embed, chatJson } from "../server/azure.js";
import { AGENTS, CONTACTS } from "../server/personas.js";
import { buildSeedGuests, buildWaitlist } from "../server/seed-data.js";
import { VOICES } from "../server/designer.js";

const checks = {
  async "ACS identities (voip, and voip.join for AI stand-ins on three-way calls)"() {
    const client = new CommunicationIdentityClient(config.acs.endpoint, credential);
    const { token } = await client.createUserAndToken(["voip"]);
    const joiner = await client.createUserAndToken(["voip.join"], { tokenExpiresInMinutes: 60 });
    return `tokens issued (${token.length} and ${joiner.token.length} chars)`;
  },
  async "Embeddings"() {
    const [vector] = await embed(["Is breakfast included in my stay?"]);
    return `${config.embeddings.deployment}: ${vector.length} dimensions`;
  },
  async "Chat (post-call notes)"() {
    if (!config.chat.deployment) return "skipped (CHAT_DEPLOYMENT not set)";
    const result = await chatJson([
      { role: "system", content: 'Reply with JSON {"ok": true}.' },
      { role: "user", content: "ping" },
    ]);
    return `${config.chat.deployment}: ${JSON.stringify(result)}`;
  },
  async "Azure AI Search"() {
    const client = new SearchIndexClient(config.search.endpoint, credential);
    const names = [];
    for await (const name of client.listIndexesNames()) names.push(name);
    return `reachable, indexes: [${names.join(", ")}]`;
  },
  async "Voice Live session"() {
    const { endpoint, apiVersion, model, voiceEnglish, voiceArabic } = config.voiceLive;
    const url = `${endpoint.replace(/^https/, "wss")}/voice-live/realtime?api-version=${apiVersion}&model=${model}`;
    const results = [];
    for (const voice of [voiceEnglish, voiceArabic]) results.push(await voiceLiveSession(url, voice));
    return `${model} with voices ${results.join(", ")}; filler-proof turn taking; transcripts by ${config.voiceLive.transcribeModel}`;
  },
  async "Voice Live agent team and rehearsal stand-in voices"() {
    const { endpoint, apiVersion, model } = config.voiceLive;
    const url = `${endpoint.replace(/^https/, "wss")}/voice-live/realtime?api-version=${apiVersion}&model=${model}`;
    const rehearsal = [...buildSeedGuests({ today: "2026-01-01" }), ...buildWaitlist({ today: "2026-01-01" })].map((g) => g.rehearsal?.voice);
    const voices = [...new Set([...Object.values(AGENTS).map((a) => a.voice), ...Object.values(CONTACTS).map((c) => c.standIn?.voice), ...rehearsal, ...VOICES.map((v) => v.id), "en-GB-SoniaNeural", "en-GB-RyanNeural"].filter(Boolean))];
    const results = [];
    for (let i = 0; i < voices.length; i += 4) results.push(...(await Promise.all(voices.slice(i, i + 4).map((voice) => voiceLiveSession(url, voice)))));
    return `${results.length} voices speak: ${Object.values(AGENTS).map((a) => `${a.name} (${a.key})`).join(", ")} + stand-ins`;
  },
  async "Azure SQL (scenario designer, Entra ID sign-in)"() {
    const { sqlServer, sqlDatabase } = config.designer;
    if (!sqlServer || !sqlDatabase) return "skipped (SQL_SERVER / SQL_DATABASE not set; the designer uses the built-in defaults)";
    const pool = await new sql.ConnectionPool({ server: sqlServer, database: sqlDatabase, options: { encrypt: true }, authentication: { type: "token-credential", options: { credential } }, connectionTimeout: 20_000 }).connect();
    try {
      const { recordset } = await pool.request().query("SELECT (SELECT COUNT(*) FROM sys.tables WHERE name LIKE 'Designer%') AS tables, SUSER_SNAME() AS login");
      return `${sqlDatabase} on ${sqlServer} as ${recordset[0].login} (${recordset[0].tables} designer tables)`;
    } finally {
      await pool.close();
    }
  },
  // Read-only: peeks at the Event Grid queue and lists the channel's templates; nothing is sent.
  async "WhatsApp (ACS Advanced Messaging, keyless)"() {
    const { eventsQueue, number } = config.whatsapp;
    if (!eventsQueue) return "skipped (WHATSAPP_EVENTS_QUEUE not set)";
    const queue = new QueueClient(eventsQueue, credential);
    const { approximateMessagesCount } = await queue.getProperties();
    const saved = JSON.parse(await fs.readFile(new URL("../data/whatsapp.json", import.meta.url), "utf8").catch(() => "{}"));
    const channelId = config.whatsapp.channelId || saved.settings?.channelId;
    if (!channelId) return `events queue readable (${approximateMessagesCount} waiting); channel not connected yet: send a WhatsApp message to ${number || "the business number"}`;
    const token = await getToken("https://communication.azure.com/.default");
    const response = await fetch(`${config.acs.endpoint.replace(/\/+$/, "")}/messages/channels/${channelId}/templates?api-version=2024-08-30`, { headers: { Authorization: `Bearer ${token}` } });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(`channel ${channelId}: ${body.error?.message ?? `HTTP ${response.status}`}`);
    const templates = (body.value ?? []).map((t) => `${t.name} (${t.status})`);
    return `events queue readable (${approximateMessagesCount} waiting); channel ${channelId.slice(0, 8)}… ok, templates: ${templates.join(", ") || "none"}`;
  },
  // Sends to a deliberately invalid address: a validation error proves auth and the linked domain without emailing anyone.
  async "ACS Email (keyless, nothing is sent)"() {
    if (!config.email.sender) return "skipped (EMAIL_SENDER not set; agent emails are previews)";
    const client = new EmailClient(config.acs.endpoint, credential);
    try {
      await client.beginSend({ senderAddress: config.email.sender, content: { subject: "preflight", plainText: "preflight" }, recipients: { to: [{ address: "preflight-invalid" }] } });
    } catch (error) {
      if (error.statusCode === 400) return `authorized for ${config.email.sender}; agent emails go to ${config.email.demoInbox || "contacts' own addresses only (DEMO_INBOX not set)"}`;
      throw error;
    }
    throw new Error("The invalid probe address was unexpectedly accepted");
  },
  async "Voice Live avatar (websocket video)"() {
    const { endpoint, apiVersion, model, voiceEnglish, avatarCharacter, avatarStyle } = config.voiceLive;
    const url = `${endpoint.replace(/^https/, "wss")}/voice-live/realtime?api-version=${apiVersion}&model=${model}`;
    const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${await getToken()}` } });
    const seen = { video: 0, audio: 0 };
    try {
      return await new Promise((resolve, reject) => {
        const timer = setTimeout(() => reject(new Error(`no avatar video within 30s (${JSON.stringify(seen)})`)), 30_000);
        ws.on("open", () =>
          ws.send(JSON.stringify({
            type: "session.update",
            session: {
              instructions: "You are a test. Say one short sentence.",
              voice: { name: voiceEnglish, type: "azure-standard" },
              avatar: { character: avatarCharacter, style: avatarStyle, customized: false, output_protocol: "websocket", video: { codec: "h264", resolution: { width: 1280, height: 720 } } },
            },
          })),
        );
        ws.on("message", (raw) => {
          const event = JSON.parse(raw.toString());
          if (event.type === "session.updated") ws.send(JSON.stringify({ type: "response.create" }));
          if (event.type === "response.video.delta") seen.video += event.delta.length;
          if (event.type === "response.audio.delta") seen.audio += event.delta.length;
          if (event.type === "error") {
            clearTimeout(timer);
            reject(new Error(event.error?.message ?? JSON.stringify(event)));
          }
          if (event.type === "response.done" && seen.video) {
            clearTimeout(timer);
            resolve(`${avatarCharacter}/${avatarStyle}: ${Math.round((seen.video * 3) / 4 / 1024)} KB fMP4 video, audio.delta ${seen.audio ? "also sent" : "not sent (audio is inside the video)"}`);
          }
        });
        ws.on("unexpected-response", (_req, res) => reject(new Error(`handshake HTTP ${res.statusCode}`)));
        ws.on("error", reject);
      });
    } finally {
      ws.close();
    }
  },
};

async function voiceLiveSession(url, voice) {
  const ws = new WebSocket(url, { headers: { Authorization: `Bearer ${await getToken()}` } });
  try {
    return await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("no session.updated within 15s")), 15_000);
      ws.on("open", () =>
        ws.send(JSON.stringify({
          type: "session.update",
          session: {
            instructions: "You are a test.",
            voice: { name: voice, type: "azure-standard" },
            // The turn taking and transcription the app's calls use (server/voice-agent.js).
            turn_detection: { type: "azure_semantic_vad", remove_filler_words: true, speech_duration_ms: 240 },
            input_audio_transcription: { model: config.voiceLive.transcribeModel },
          },
        })),
      );
      ws.on("message", (raw) => {
        const event = JSON.parse(raw.toString());
        // A voice name is only validated when speech is synthesized, so ask for one short reply.
        if (event.type === "session.updated") ws.send(JSON.stringify({ type: "response.create", response: { instructions: "Say: OK." } }));
        else if (event.type === "response.audio.delta") {
          clearTimeout(timer);
          resolve(`${voice} (speaks)`);
        } else if (event.type === "error") {
          clearTimeout(timer);
          reject(new Error(`${voice}: ${event.error?.message ?? JSON.stringify(event)}`));
        } else if (event.type === "response.done" && event.response?.status !== "completed") {
          clearTimeout(timer);
          reject(new Error(`${voice}: response ${event.response?.status} ${JSON.stringify(event.response?.status_details ?? {})}`));
        }
      });
      ws.on("unexpected-response", (_req, res) => reject(new Error(`handshake HTTP ${res.statusCode}`)));
      ws.on("error", reject);
    });
  } finally {
    ws.close();
  }
}

let failed = 0;
for (const [name, check] of Object.entries(checks)) {
  try {
    console.log(`PASS  ${name}: ${await check()}`);
  } catch (error) {
    failed += 1;
    console.log(`FAIL  ${name}: ${error.message}`);
  }
}
process.exit(failed ? 1 : 0);
