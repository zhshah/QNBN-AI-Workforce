import { crm } from "../server/crm.js";
import { hotelClock } from "../server/clock.js";
import { rebuildIndex } from "../server/knowledge.js";
import { mailer } from "../server/mailer.js";
import { workflows } from "../server/workflows.js";

await crm.reset();
await workflows.reset();
await mailer.reset();
await hotelClock.reset();
await rebuildIndex(crm.list());
console.log(`Seeded ${crm.list().length} guests, cleared workflows and the email outbox, set the hotel clock to ${hotelClock.hhmm()} and rebuilt the Azure AI Search index.`);
