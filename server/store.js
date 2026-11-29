import { randomBytes } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { telemetry } from "./telemetry.js";

let temps = 0;
// Two revisions share the data volume while a deploy rolls over, each its container's process 1: the temporary files
// carry this process's own random part too, so one revision never renames the other's.
const INSTANCE = randomBytes(4).toString("hex");

/** Reads a JSON data file: null when it does not exist; a damaged file is set aside (and logged) so the app still starts. */
export async function readJson(file) {
  let text;
  try {
    text = await fs.readFile(file, "utf8");
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
  try {
    return JSON.parse(text);
  } catch (error) {
    const aside = `${file}.damaged-${Date.now()}`;
    await fs.rename(file, aside).catch(() => {});
    console.error(`[data] ${path.basename(file)} could not be read (${error.message}): kept as ${path.basename(aside)}, starting without it.`);
    return null;
  }
}

/** Writes a data file through a temp file and a rename, so a crash mid-write never leaves half a file behind. */
export function writeJson(file, text) {
  return telemetry.time("files", "write", () => writeFileSafely(file, text));
}

async function writeFileSafely(file, text) {
  await fs.mkdir(path.dirname(file), { recursive: true });
  const temp = `${file}.${process.pid}-${INSTANCE}-${++temps}.tmp`;
  await fs.writeFile(temp, text);
  // Windows can briefly lock the target (antivirus, indexer): retry the swap a few times.
  for (let attempt = 1; ; attempt++) {
    try {
      return await fs.rename(temp, file);
    } catch (error) {
      if (attempt >= 5 || !["EPERM", "EBUSY", "EACCES"].includes(error.code)) {
        await fs.rm(temp, { force: true }).catch(() => {});
        throw error;
      }
      await new Promise((resolve) => setTimeout(resolve, 50 * attempt));
    }
  }
}

// Writes still in progress, from every file's queue: a restart waits for them (settle).
const pending = new Set();

/** Resolves once every queued data write has finished (before the app restarts itself to apply new settings). */
export async function settle() {
  while (pending.size) await Promise.allSettled([...pending]);
}

/**
 * Serialises writes to one file; a failed write is logged and never blocks the ones after it. Every caller saves the
 * whole file, so a write still waiting its turn takes the newest text instead of queueing another (busy files stay cheap).
 */
export function writeQueue(file, label) {
  let chain = Promise.resolve();
  let waiting = null;
  return (text) => {
    if (waiting) {
      waiting.text = text;
      return waiting.done;
    }
    const job = (waiting = { text });
    job.done = chain = chain
      .then(() => {
        waiting = null;
        return writeJson(file, job.text);
      })
      .catch((error) => console.error(`[${label}] could not save ${path.basename(file)}:`, error.message));
    pending.add(job.done);
    job.done.finally(() => pending.delete(job.done));
    return job.done;
  };
}
