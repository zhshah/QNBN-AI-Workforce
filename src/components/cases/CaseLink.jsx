import { useCallback, useEffect, useRef, useState } from "react";
import { BriefcaseBusiness } from "lucide-react";
import { useLive } from "../../api.js";
import { can } from "../access/accessStore.js";
import { casesApi } from "./casesApi.js";
import "./caseLink.css";

// One lookup per conversation or mission for half a minute: the pages that show the link re-render often.
const TTL = 30_000;
const found = new Map();
function caseOf(kind, id) {
  const key = `${kind}:${id}`;
  const hit = found.get(key);
  if (hit && Date.now() - hit.at < TTL) return hit.promise;
  const promise = casesApi.list({ q: id, limit: 25 }).then(
    (r) => (r.cases ?? []).find((c) => (kind === "thread" ? c.links?.threads : c.links?.missions)?.includes(id)) ?? null,
    () => null,
  );
  found.set(key, { at: Date.now(), promise });
  return promise;
}

/**
 * "Open the case": shown for an AI Orchestrator conversation (`thread`) or a mission (`mission`) that belongs to a case;
 * nothing otherwise, or for someone who may not see the cases.
 */
export default function CaseLink({ thread = null, mission = null, onNavigate, className = "" }) {
  const kind = thread ? "thread" : "mission";
  const id = thread ?? mission;
  const [kase, setKase] = useState(null);
  const [tick, setTick] = useState(0);
  const timer = useRef(null);
  const onCases = useCallback(() => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      found.delete(`${kind}:${id}`);
      setTick((n) => n + 1);
    }, 800);
  }, [kind, id]);
  useLive("cases.updated", onCases);
  useEffect(() => () => clearTimeout(timer.current), []);
  useEffect(() => {
    if (!id || !can("view.operations")) {
      setKase(null);
      return undefined;
    }
    let current = true;
    caseOf(kind, id).then((c) => current && setKase(c));
    return () => {
      current = false;
    };
  }, [kind, id, tick]);
  if (!kase) return null;
  return (
    <button type="button" className={`cas-open-link ${className}`.trim()} onClick={() => onNavigate?.("cases", `case:${kase.id}`)} title={`${kase.id}: ${kase.title}`}>
      <BriefcaseBusiness size={14} aria-hidden="true" /> Open the case <span className="cas-open-link-id">{kase.id}</span>
    </button>
  );
}
