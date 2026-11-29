import { HardHat, Radar } from "lucide-react";
import Avatar, { agentLook, crestLook, personLook } from "../../Avatar.jsx";

/** Small pieces the war room's panels share: Doha times on the incident's clock, durations, and who did what. */
const TZ = "Asia/Qatar";
const ms = (v) => (v == null || v === "" ? null : typeof v === "number" ? v : Date.parse(v));

export const clock = (v) => (ms(v) == null ? "–" : new Date(ms(v)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: TZ }));
export const clockSec = (v) => (ms(v) == null ? "–" : new Date(ms(v)).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: TZ }));
export const day = (v) => (ms(v) == null ? "–" : new Date(ms(v)).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: TZ }));
export const when = (v) => (ms(v) == null ? "–" : `${day(v)}, ${clock(v)}`);
export const toMs = ms;

/** 75 → "1 h 15 min"; 0.4 → "0 min". */
export function dur(minutes) {
  if (minutes == null || !Number.isFinite(Number(minutes))) return "–";
  const m = Math.max(0, Math.round(Number(minutes)));
  if (m < 60) return `${m} min`;
  const h = Math.floor(m / 60);
  return h >= 48 ? `${Math.round(h / 24)} days` : `${h} h${m % 60 ? ` ${m % 60} min` : ""}`;
}

/** A running timer: 4,354,000 ms → "1:12:34". */
export function timer(milliseconds) {
  const s = Math.max(0, Math.floor((milliseconds ?? 0) / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n) => String(n).padStart(2, "0");
  return `${h}:${pad(m)}:${pad(s % 60)}`;
}

/**
 * The time an incident's clock stands for at `now`: the server's reading when it was fetched, run on at the clock's
 * speed (the agents' accelerated clock while they run the restoration, real time otherwise).
 */
export function repAt(clockState, fetchedAt, now = Date.now()) {
  if (!clockState) return now;
  const base = clockState.repNow ?? clockState.repAt ?? now;
  return base + (now - (fetchedAt ?? now)) * (clockState.speed ?? 1);
}

export const STATE_LABEL = { down: "Down", rerouted: "Diverse route", spliced: "Spliced", restored: "Back in service", reverted: "Primary route", "at-risk": "At risk", protected: "Protected", up: "Up" };
export const STATE_TONE = { down: "bad", rerouted: "warn", spliced: "info", restored: "ok", reverted: "ok", "at-risk": "bad", protected: "info", up: "ok" };
export const GROUP_TONE = { "life-safety": "bad", backhaul: "info", enterprise: "warn", other: "muted" };
export const TONE_BADGE = { bad: "is-bad", warn: "is-warn", ok: "is-ok", info: "is-info", ai: "is-ai", muted: "is-muted" };

/** Who did (or owns) something: an AI agent's portrait, a person's initials, or the icon of a system or a partner. */
export function Who({ who, size = 28, showName = false, sub = null }) {
  if (!who) return null;
  const name = typeof who === "string" ? who : who.name;
  const kind = typeof who === "string" ? null : who.kind;
  const box = { width: size, height: size };
  const face =
    kind === "system" ? (
      <span className="wr-av is-icon is-system" style={box} aria-hidden="true">
        <Radar size={Math.round(size * 0.55)} />
      </span>
    ) : kind === "partner" ? (
      <span className="wr-av is-icon is-partner" style={box} aria-hidden="true">
        <HardHat size={Math.round(size * 0.55)} />
      </span>
    ) : (
      <span className="wr-av" style={box}>
        <Avatar look={kind === "agent" ? agentLook({ key: who.key, name, title: who.title, portrait: who.portrait }) : name ? personLook(name) : crestLook({ name: "?" })} />
      </span>
    );
  if (!showName) return face;
  const detail = sub ?? (typeof who === "string" ? null : who.title);
  return (
    <span className="wr-who">
      {face}
      <span className="wr-who-text">
        <strong>{name}</strong>
        {detail && <small>{detail}</small>}
      </span>
    </span>
  );
}
