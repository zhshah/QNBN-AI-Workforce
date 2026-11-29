// Damage claims against the contractors that cut QNBN's cables: QNBN's own records (server/qnbn.js) and the claims the
// war room raised after a cut (server/noc/war-room.js), as one list in QNBN's claims format, newest war room claims first.
import { qnbn } from "../qnbn.js";
import { warRoom } from "./war-room.js";

export function allClaims({ status = "" } = {}) {
  const own = qnbn.claims({ status });
  let live = { items: [], byStatus: {}, claimedQar: 0, recoveredQar: 0, openQar: 0 };
  try {
    live = warRoom.claims({ status }) ?? live;
  } catch {
    // The war room has not loaded yet: QNBN's own claims alone.
  }
  const byStatus = { ...own.byStatus };
  for (const [k, n] of Object.entries(live.byStatus ?? {})) byStatus[k] = (byStatus[k] ?? 0) + n;
  const items = [...(live.items ?? []), ...own.items];
  const sum = (key) => Math.round(((own[key] ?? 0) + (live[key] ?? 0)) * 100) / 100;
  return { ...own, total: items.length, claimedQar: sum("claimedQar"), recoveredQar: sum("recoveredQar"), openQar: sum("openQar"), byStatus, items };
}
