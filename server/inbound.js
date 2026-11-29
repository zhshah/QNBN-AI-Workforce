import { EventEmitter } from "node:events";
import { config, onCommunications } from "./config.js";
import { eventQueues } from "./event-queues.js";
import { telemetry } from "./telemetry.js";
import { decodeEvents, peopleWith, toE164 } from "./whatsapp.js";
import { answerIncoming } from "./call-sessions.js";
import { crm } from "./crm.js";
import * as serviceDesk from "./service-desk.js";

const POLL_MS = 1000;
// A phone call rings for about 30 seconds: an older event can no longer be answered.
const STALE_MS = 25_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * The hotel's phone line. Event Grid puts every IncomingCall for the resource's phone numbers on a storage queue that
 * only the hosted app reads; it answers each call itself and the AI concierge talks to the caller over ACS media
 * streaming. Consoles only follow the call. The queue is the one Admin › Communications › Incoming events sets: another
 * one is read from the moment it is saved.
 */
class InboundLine extends EventEmitter {
  #seen = new Set();
  #queue = null;
  #url = null;
  #started = false;
  status = { enabled: Boolean(config.inbound.eventsQueue), listening: false, error: null };

  async start() {
    this.#started = true;
    this.reconfigure();
  }

  /** Reads the queue set now: a new one from now on (the loop on the old one ends), none: nobody answers. */
  reconfigure() {
    const url = config.inbound.eventsQueue;
    if (!this.#started || url === this.#url) return;
    this.#url = url;
    Object.assign(this.status, { enabled: Boolean(url), listening: false, error: null });
    if (!url) {
      this.#queue = null;
      if (!config.hosted) console.log("[inbound] calls to the hotel's number are answered by the hosted app, not by this copy");
      return;
    }
    const queue = eventQueues.client(url);
    this.#queue = queue;
    this.#poll(queue);
  }

  async #poll(queue) {
    let backoff = 0;
    while (this.#queue === queue) {
      try {
        const { receivedMessageItems } = await telemetry.time("queues", "incoming calls", () => queue.receiveMessages({ numberOfMessages: 16, visibilityTimeout: 30 }));
        telemetry.count("eventgrid", receivedMessageItems.length);
        for (const item of receivedMessageItems) {
          // A call is answered at once or not at all: the event is removed first, so it is never handled twice.
          await queue.deleteMessage(item.messageId, item.popReceipt).catch((error) => console.error("[inbound] could not remove an event:", error.message));
          let events = [];
          try {
            events = decodeEvents(item.messageText);
          } catch (error) {
            console.error("[inbound] could not read an event:", error.message);
          }
          for (const event of events) await this.#handle(event).catch((error) => console.error("[inbound] incoming call failed:", error.message));
        }
        if (this.#queue === queue && !this.status.listening) {
          Object.assign(this.status, { listening: true, error: null });
          console.log(`[inbound] the AI concierge answers calls to ${config.acs.callerId || "the resource's numbers"}`);
        }
        backoff = 0;
      } catch (error) {
        backoff = Math.min((backoff || 2000) * 2, 30_000);
        const reason = error.statusCode === 403 ? "no permission to read the incoming-calls queue (Storage Queue Data role)" : String(error.message).slice(0, 160);
        if (this.#queue === queue) {
          if (this.status.error !== reason) console.error(`[inbound] incoming-calls queue unavailable: ${reason}`);
          Object.assign(this.status, { listening: false, error: reason });
        }
      }
      await sleep(backoff || POLL_MS);
    }
  }

  async #handle(event) {
    if (event?.eventType !== "Microsoft.Communication.IncomingCall" || this.#seen.has(event.id)) return;
    this.#seen.add(event.id);
    if (this.#seen.size > 500) this.#seen.delete(this.#seen.values().next().value);
    const data = event.data ?? {};
    if (!data.incomingCallContext) return;
    const from = toE164(data.from?.phoneNumber?.value);
    const who = from ?? "a withheld number";
    const age = Date.now() - Date.parse(event.eventTime ?? "");
    if (age > STALE_MS) return void console.log(`[inbound] a call from ${who} reached this app after ${Math.round(age / 1000)} s: too late to answer here`);
    const { guests } = from ? peopleWith(from) : { guests: [] };
    // QNBN's service desk: a number only one client representative has is them; anyone else says who they are.
    const desk = serviceDesk.active();
    const guest = desk ? (from ? crm.get(serviceDesk.byPhone(from).key ?? "") : null) : guests.length === 1 ? guests[0] : null;
    try {
      const call = await answerIncoming({ incomingCallContext: data.incomingCallContext, from, guestId: guest?.id ?? null });
      console.log(`[inbound] call from ${who}${guest ? ` (${guest.fullName})` : ""} answered by the AI concierge · ${call.id.slice(0, 8)}`);
    } catch (error) {
      // The caller hung up while it rang, or ACS no longer offers the call.
      console.log(`[inbound] call from ${who} not answered: ${error.message}`);
    }
  }
}

export const inbound = new InboundLine();
onCommunications(({ channel }) => channel === "events" && inbound.reconfigure());
