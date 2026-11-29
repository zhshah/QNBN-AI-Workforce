// The first thing the server does (server/index.js imports it before any store): the saved data takes the
// Telecommunications edition's name the code uses (server/rebrand.js), once each time that name changes.
import path from "node:path";
import { migrateDataDir } from "./rebrand.js";

try {
  migrateDataDir(path.join(import.meta.dirname, "..", "data"));
} catch (error) {
  console.error("[rebrand] the saved data could not be renamed:", error.message);
}
