import { QueueClient } from "@azure/storage-queue";
import { credential } from "./azure.js";

/**
 * The Storage queues Event Grid puts Communication Services' events on (incoming calls, texts, WhatsApp messages and
 * email delivery reports), read with the app's own identity. Each reader follows the queue Admin › Communications sets:
 * a new one is read from then on and the loop on the old one ends. The tests replace `client`.
 */
export const eventQueues = {
  client: (url) => new QueueClient(url, credential),
};

/** The Event Grid events in a queue message: JSON, or JSON in base64 (Event Grid writes the latter). */
export function decodeEvents(text) {
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    parsed = JSON.parse(Buffer.from(text, "base64").toString("utf8"));
  }
  return Array.isArray(parsed) ? parsed : [parsed];
}
