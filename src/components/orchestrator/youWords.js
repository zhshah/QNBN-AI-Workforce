// The AI Orchestrator's "Acting as" card in plain words: the signed-in person's roles (one that comes through a group says
// so) and what plans may do on their behalf, from GET /api/access/me. Pure, so the tests read it without a browser.

const qar = (n) => `QAR ${Math.round(n).toLocaleString("en-US")}`;
const listWords = (items) => (items.length < 2 ? (items[0] ?? "") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`);
const until = (iso, timeZone) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", ...(timeZone ? { timeZone } : {}) });

/**
 * Each role once, in words: "Global Administrator: every permission", "Auditor / Viewer, through the All Company group",
 * "Front Office Manager, until 27 Nov, 18:00" (just in time). A role held directly and through groups says both.
 */
export function roleLines(roles = [], { timeZone } = {}) {
  const byRole = new Map();
  for (const r of roles) {
    const entry = byRole.get(r.id) ?? { id: r.id, name: r.name, colour: r.colour, direct: false, groups: [], fallback: false, ends: [] };
    const group = /^Group · (.+)$/.exec(r.via ?? "")?.[1];
    if (group) entry.groups.push(group);
    else if (r.via === "Default for other organisations") entry.fallback = true;
    else entry.direct = true;
    entry.ends.push(r.expiresAt ?? null);
    byRole.set(r.id, entry);
  }
  return [...byRole.values()].map((e) => {
    const how = e.groups.length ? `${e.direct ? ", directly and" : ","} through the ${listWords(e.groups)} group${e.groups.length > 1 ? "s" : ""}` : e.fallback ? ", the default for people of other organisations" : "";
    const ends = e.ends.includes(null) ? null : e.ends.reduce((a, b) => (Date.parse(b) > Date.parse(a) ? b : a));
    return { id: e.id, colour: e.colour, text: `${e.name}${how}${ends ? `, until ${until(ends, timeZone)}` : ""}${e.id === "global-admin" ? ": every permission" : ""}` };
  });
}

/** What a plan may do on the person's behalf: each permission the AI Orchestrator's steps need, on or off. */
export function planPowers(me) {
  const has = (p) => Boolean(me?.all || me?.permissions?.includes(p));
  const approve = has("missions.approve");
  return [
    { key: "missions.start", label: "Start work", on: has("missions.start") },
    { key: "calls.place", label: "Place calls", on: has("calls.place") },
    { key: "messages.send", label: "Send messages", on: has("messages.send") },
    { key: "missions.approve", label: !approve ? "Approve" : me.approvalLimit == null ? "Approve without a limit" : `Approve up to ${qar(me.approvalLimit)}`, on: approve },
    { key: "designer.agents", label: "Create agents", on: has("designer.agents") },
    { key: "designer.processes", label: "Save processes", on: has("designer.processes") },
  ];
}
