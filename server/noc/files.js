// Where the NOC features keep their state: data/noc-<name>.json next to the app's other data (the Azure Files share in
// production). Tests set NOC_DATA_DIR to a temporary folder so nothing touches the real data.
import path from "node:path";

export const nocDataDir = () => process.env.NOC_DATA_DIR || path.join(import.meta.dirname, "..", "..", "data");

/** The state file of one NOC feature, e.g. nocFile("war-room") → data/noc-war-room.json. */
export const nocFile = (name) => path.join(nocDataDir(), `noc-${name}.json`);
