const PHONE_STATUS = {
  Preparing: "preparing",
  None: "dialing",
  Connecting: "dialing",
  Ringing: "ringing",
  EarlyMedia: "ringing",
  Connected: "live",
  LocalHold: "live",
  RemoteHold: "live",
  Disconnecting: "ending",
  Disconnected: "ended",
};

function upsert(list, id, update) {
  const index = list.findIndex((item) => item.id === id);
  if (index === -1) return [...list, update({ id })];
  const next = [...list];
  next[index] = update(next[index]);
  return next;
}

const ended = (state, endReason) => ({
  ...state,
  status: "ended",
  endedAt: state.endedAt ?? Date.now(),
  endReason: endReason ?? state.endReason,
  agentSpeaking: false,
  guestSpeaking: false,
  partnerSpeaking: false,
});

/** State of the one live conversation (phone call or walk-up avatar session) shown in the studio. */
export function liveReducer(state, event) {
  if (event.type === "start") {
    return {
      channel: event.channel,
      guestId: event.guest?.id ?? null,
      guestName: event.guest?.fullName ?? null,
      target: event.target,
      purposeLabel: event.purposeLabel,
      agentName: event.agentName ?? null,
      agentKey: event.agentKey ?? null,
      agentTitle: event.agentTitle ?? null,
      agentTone: event.agentTone ?? null,
      counterpart: event.counterpart ?? null,
      counterpartRole: event.counterpartRole ?? null,
      standIn: Boolean(event.standIn),
      // A call to the hotel (the caller is identified during the call), and the library scenario being played, if any.
      inbound: Boolean(event.inbound),
      scenario: event.scenario ?? null,
      transport: event.transport ?? null,
      // Who the agent can add to this call (three-way call), and how far that got.
      partner: event.conference ?? null,
      workflowId: event.workflowId ?? null,
      callId: event.callId ?? null,
      status: "preparing",
      conversationId: null,
      startedAt: Date.now(),
      connectedAt: null,
      endedAt: null,
      endReason: null,
      transcript: [],
      actions: [],
      notices: [],
      agentSpeaking: false,
      guestSpeaking: false,
      partnerSpeaking: false,
      recording: "idle",
    };
  }
  if (event.type === "clear") return null;
  if (!state) return state;

  switch (event.type) {
    case "status": {
      const status = PHONE_STATUS[event.status] ?? state.status;
      if (status === "ended") return ended(state, event.endReason);
      return { ...state, status, connectedAt: status === "live" ? (state.connectedAt ?? Date.now()) : state.connectedAt };
    }
    case "live":
      return { ...state, status: "live", connectedAt: state.connectedAt ?? Date.now() };
    case "avatar.ready":
      return { ...state, avatarReady: true };
    case "ended":
      return ended(state, event.endReason);
    case "session.ready":
      return { ...state, conversationId: event.callId };
    // The console followed the call again after a lost connection: the app replays everything from the start.
    case "watch.reset":
      return { ...state, transcript: [], actions: [], notices: [] };
    case "guest.identified":
      return { ...state, guestId: event.guestId, guestName: event.name };
    // The avatar opened the passport scanner (its self check-in tool).
    case "checkin.open":
      return { ...state, checkinOpen: Date.now() };
    // Staff's assistant handed work to the AI Orchestrator: the plan to check and confirm (server/live-studio.js).
    case "studio.orchestrator":
      return { ...state, plans: [...(state.plans ?? []).slice(-2), { threadId: event.threadId, request: event.request, at: Date.now() }] };
    case "transcript.start":
      return { ...state, transcript: upsert(state.transcript, event.id, (item) => ({ role: event.role, speaker: event.speaker ?? null, text: "", final: false, at: event.at ?? new Date().toISOString(), ...item })) };
    case "transcript.delta":
      return { ...state, transcript: upsert(state.transcript, event.id, (item) => ({ role: "agent", at: new Date().toISOString(), ...item, text: (item.text ?? "") + event.delta })) };
    case "transcript.done":
      return { ...state, transcript: upsert(state.transcript, event.id, (item) => ({ at: new Date().toISOString(), ...item, role: event.role, speaker: event.speaker ?? item.speaker ?? null, text: event.text, final: true })) };
    case "tool":
      return { ...state, actions: upsert(state.actions, event.id, (item) => ({ ...item, ...event })) };
    case "participant": {
      const { type, ...partner } = event;
      return { ...state, partner: { ...state.partner, ...partner } };
    }
    case "agent.speaking":
      return { ...state, agentSpeaking: event.speaking };
    case "guest.speaking":
      if (event.speaking && event.who === "partner") return { ...state, partnerSpeaking: true, guestSpeaking: false };
      return { ...state, guestSpeaking: event.speaking, partnerSpeaking: false };
    case "recording":
      return { ...state, recording: event.status };
    case "error":
    case "notice":
      return { ...state, notices: [...state.notices.slice(-3), { id: `${event.type}-${Date.now()}`, kind: event.type, text: event.message }] };
    default:
      return state;
  }
}

export const isActive = (live) => Boolean(live && live.status !== "ended");
