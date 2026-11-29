import WebSocket from "ws";
import { config } from "./config.js";
import { getToken, signInExpired } from "./azure.js";
import { voiceSession, voiceTuning, voiceTurns } from "./standin.js";

const short = (text, max = 200) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const seconds = (ms) => `${Math.round(ms / 100) / 10} s`;

/** What a refused handshake means, in plain words (`said`: Voice Live's own words, when it gave any). */
function refusal(status, host, said) {
  if (status === 401 || status === 403) return `Voice Live refused the app's identity (HTTP ${status}): ${said || "the identity needs the Cognitive Services User role on the AI resource"}`;
  if (status === 404) return `Voice Live was not found at ${host} (HTTP 404)${said ? `: ${said}` : ""}. Check the endpoint, the model and the API version`;
  if (status === 429) return `Voice Live is busy (HTTP 429)${said ? `: ${said}` : ""}. Try again in a minute`;
  if (status === 400) return `Voice Live refused the request (HTTP 400)${said ? `: ${said}` : ""}. Check the model and the API version`;
  return `Voice Live answered HTTP ${status ?? "with an error"}${said ? `: ${said}` : ""}`;
}

/** The message of a refused handshake's body ({ error: { message } }, { message } or text), read for a second at most. */
function readMessage(response, waitMs = 1000) {
  return new Promise((resolve) => {
    let text = "";
    const done = () => {
      clearTimeout(timer);
      let message = text;
      try {
        const body = JSON.parse(text);
        message = body?.error?.message ?? body?.message ?? text;
      } catch {
        // not JSON: the text as it is
      }
      resolve(short(message));
    };
    const timer = setTimeout(done, waitMs);
    if (typeof response?.on !== "function") return done();
    response.setEncoding?.("utf8");
    response.on("data", (chunk) => {
      if (text.length < 4000) text += chunk;
    });
    response.on("end", done);
    response.on("error", done);
  });
}

/**
 * Admin › AI control center › Voice: “Test Voice Live”. Opens a Voice Live session as the calls do (the endpoint, API
 * version and model of Admin › Communications › Voice; the app's own identity), sends the current tuning without tools,
 * waits for Voice Live to confirm it and closes. Nothing is said, so no tokens are used and nothing is metered.
 * Never throws: { ok, ms, model, detail }, with what happened in plain words. `WebSocket`: another socket class (tests).
 */
export async function testVoiceLive({ timeoutMs = 15_000, WebSocket: Socket = WebSocket } = {}) {
  const started = performance.now();
  const { endpoint = "", apiVersion = "", model = "", transcribeModel = "" } = config.voiceLive ?? {};
  const outcome = (ok, detail, answered = model) => {
    const ms = Math.round(performance.now() - started);
    return { ok, ms, model: answered || null, detail: typeof detail === "function" ? detail(ms) : detail };
  };
  let host;
  try {
    host = new URL(endpoint).host;
  } catch {
    return outcome(false, "Voice Live is not set up: it has no endpoint (Admin › Communications › Voice)");
  }
  let token;
  try {
    let waiting;
    const late = new Promise((_, reject) => (waiting = setTimeout(() => reject(Object.assign(new Error(`it did not come within ${seconds(timeoutMs)}`), { name: "TimeoutError" })), timeoutMs)));
    token = await Promise.race([getToken(), late]).finally(() => clearTimeout(waiting));
  } catch (error) {
    return outcome(false, signInExpired(error) ? "The app's Azure sign-in has expired (on a laptop, run az login)" : `The app could not get its sign-in token for Voice Live: ${short(error?.message)}`);
  }
  let tuning;
  try {
    tuning = voiceTuning();
  } catch (error) {
    return outcome(false, `The Voice Live tuning could not be read: ${short(error?.message)}`);
  }
  const url = `${endpoint.replace(/^https/, "wss")}/voice-live/realtime?api-version=${apiVersion}&model=${model}`;
  const session = {
    instructions: "A connection test from Admin › AI control center: say nothing.",
    ...voiceSession(tuning),
    // No audio is sent, and no reply would be made of any.
    turn_detection: { ...voiceTurns(tuning), create_response: false },
    ...(transcribeModel ? { input_audio_transcription: { model: transcribeModel } } : {}),
  };

  return new Promise((resolve) => {
    let socket = null;
    let answered = model;
    let settled = false;
    const settle = (ok, detail) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      try {
        if (typeof socket?.terminate === "function") socket.terminate();
        else socket?.close?.();
      } catch {
        // already closed
      }
      resolve(outcome(ok, detail, answered));
    };
    const left = Math.max(1, timeoutMs - (performance.now() - started));
    const timer = setTimeout(() => settle(false, `Voice Live did not answer within ${seconds(timeoutMs)}`), left);
    try {
      socket = new Socket(url, { headers: { Authorization: `Bearer ${token}` } });
      socket.on("open", () => {
        try {
          socket.send(JSON.stringify({ type: "session.update", session }));
        } catch (error) {
          settle(false, `The settings could not be sent to Voice Live: ${short(error?.message)}`);
        }
      });
      socket.on("message", (raw) => {
        let event;
        try {
          event = JSON.parse(raw.toString());
        } catch {
          return;
        }
        if (event?.session?.model) answered = event.session.model;
        if (event?.type === "session.updated") settle(true, (ms) => `Voice Live answered with ${answered} in ${ms} ms`);
        else if (event?.type === "error") settle(false, `Voice Live refused the session: ${short(event.error?.message) || "it gave no reason"}`);
      });
      socket.on("unexpected-response", (_request, response) => readMessage(response).then((said) => settle(false, refusal(response?.statusCode, host, said))));
      socket.on("error", (error) => settle(false, `Voice Live could not be reached at ${host}: ${short(error?.message)}`));
      socket.on("close", (code, reason) => settle(false, `Voice Live closed the connection before it confirmed the session (code ${code}${reason?.length ? `: ${short(reason)}` : ""})`));
    } catch (error) {
      settle(false, `Voice Live could not be reached at ${host}: ${short(error?.message)}`);
    }
  });
}
