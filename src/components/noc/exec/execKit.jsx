import { useCallback, useEffect, useRef, useState } from "react";

/** Small pieces the CEO's pages share: formats, a score ring, RAG marks, the segment chart and reading aloud. */
export const qarFull = (n) => (n == null || !Number.isFinite(Number(n)) ? "–" : `QAR ${Math.round(Number(n)).toLocaleString("en-US")}`);
export const qarShort = (n) => {
  if (n == null || !Number.isFinite(Number(n))) return "–";
  const v = Math.round(Number(n));
  const a = Math.abs(v);
  if (a >= 1e6) return `QAR ${(v / 1e6).toFixed(a >= 1e8 ? 0 : a >= 1e7 ? 1 : 2)}M`;
  if (a >= 1e5) return `QAR ${Math.round(v / 1000)}k`;
  return `QAR ${v.toLocaleString("en-US")}`;
};
export const pctText = (ratio, digits = 1) => (ratio == null || !Number.isFinite(Number(ratio)) ? "–" : `${(Number(ratio) * 100).toFixed(digits)}%`);
export const signedPct = (v, digits = 1) => (v == null || !Number.isFinite(Number(v)) ? "–" : `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(Number(v)).toFixed(digits)}%`);
export const dayText = (iso) => (iso ? new Date(iso).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "Asia/Qatar" }) : "–");
export const timeText = (iso) => (iso ? new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Qatar" }) : "–");
export const dohaToday = (lang = "en") => new Date().toLocaleDateString(lang === "ar" ? "ar-QA-u-nu-latn" : "en-GB", { weekday: "long", day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Qatar" });

export const TIER_TONE = { healthy: "is-ok", watch: "is-warn", at_risk: "is-bad" };
export const RAG_TONE = { green: "is-ok", amber: "is-warn", red: "is-bad" };
export const RISK_TONE = { high: "is-bad", medium: "is-warn", low: "is-ok" };

/** A client's health score on a ring, coloured by its tier. */
export function ScoreRing({ score, tier, size = 46, label = null }) {
  const r = 18;
  const c = 2 * Math.PI * r;
  const v = Math.max(0, Math.min(100, Number(score) || 0));
  return (
    <svg className={`ex-ring ${TIER_TONE[tier] ?? ""}`} width={size} height={size} viewBox="0 0 44 44" role="img" aria-label={label ?? `Health score ${v} of 100`}>
      <circle cx="22" cy="22" r={r} className="ex-ring-track" />
      <circle cx="22" cy="22" r={r} className="ex-ring-value" strokeDasharray={`${(v / 100) * c} ${c}`} transform="rotate(-90 22 22)" />
      <text x="22" y="26.5" textAnchor="middle" className="ex-ring-text">
        {v}
      </text>
    </svg>
  );
}

/** A RAG status as a dot and its words. */
export function Rag({ rag, label }) {
  return (
    <span className={`ex-rag ${RAG_TONE[rag] ?? ""}`}>
      <i aria-hidden="true" />
      {label ?? rag}
    </span>
  );
}

const SEG_ORDER = ["ugn", "operators", "private", "enterprise", "colocation", "international"];
export const SEG_VAR = { ugn: "var(--ex-seg-ugn)", operators: "var(--ex-seg-operators)", private: "var(--ex-seg-private)", enterprise: "var(--ex-seg-enterprise)", colocation: "var(--ex-seg-colocation)", international: "var(--ex-seg-international)" };
const axisQar = (v) => (v >= 1e6 ? `${Math.round(v / 1e6)}M` : v >= 1e3 ? `${Math.round(v / 1e3)}k` : String(Math.round(v)));
const niceMax = (v) => {
  if (!(v > 0)) return 1;
  const p = 10 ** Math.floor(Math.log10(v));
  const n = v / p;
  return (n <= 1 ? 1 : n <= 2 ? 2 : n <= 2.5 ? 2.5 : n <= 5 ? 5 : 10) * p;
};

/**
 * Revenue month by month this year: columns of what was billed, stacked by segment (or one segment's), against the plan
 * (the line), with the months still to come as the plan alone.
 */
export function SegmentChart({ months, focus = null, segments = [] }) {
  const W = 720;
  const HGT = 250;
  const pad = { l: 46, r: 12, t: 14, b: 30 };
  const ids = focus ? [focus] : SEG_ORDER;
  const actualOf = (m) => (m.actual ? ids.reduce((s, id) => s + (m.actual[id] ?? 0), 0) : null);
  const planOf = (m) => ids.reduce((s, id) => s + (m.plan[id] ?? 0), 0);
  const top = niceMax(Math.max(1, ...months.map((m) => Math.max(actualOf(m) ?? 0, planOf(m)))) * 1.04);
  const iw = W - pad.l - pad.r;
  const ih = HGT - pad.t - pad.b;
  const step = iw / Math.max(1, months.length);
  const bw = Math.min(34, step * 0.62);
  const y = (v) => pad.t + ih - (v / top) * ih;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((k) => k * top);
  const labelOf = (id) => segments.find((s) => s.id === id)?.label ?? id;
  const planPoints = months.map((m, i) => `${pad.l + step * i + step / 2},${y(planOf(m))}`).join(" ");
  return (
    <svg className="ex-chart" viewBox={`0 0 ${W} ${HGT}`} role="img" aria-label={`Revenue by month against the plan${focus ? ` for ${labelOf(focus)}` : ", by segment"}`}>
      {ticks.map((t) => (
        <g key={t}>
          <line x1={pad.l} x2={W - pad.r} y1={y(t)} y2={y(t)} className="ex-chart-grid" />
          <text x={pad.l - 8} y={y(t) + 4} textAnchor="end" className="ex-chart-axis">
            {axisQar(t)}
          </text>
        </g>
      ))}
      {months.map((m, i) => {
        const x = pad.l + step * i + (step - bw) / 2;
        if (!m.actual)
          return (
            <rect key={m.month} x={x} y={y(planOf(m))} width={bw} height={Math.max(1, y(0) - y(planOf(m)))} rx="3" className="ex-chart-future">
              <title>{`${m.label}: plan ${qarShort(planOf(m))}`}</title>
            </rect>
          );
        let acc = 0;
        return (
          <g key={m.month} className={m.current ? "ex-chart-current" : undefined}>
            {ids.map((id) => {
              const v = Math.max(0, m.actual[id] ?? 0);
              const yTop = y(acc + v);
              const h = Math.max(0, y(acc) - yTop);
              acc += v;
              return (
                <rect key={id} x={x} y={yTop} width={bw} height={h} fill={SEG_VAR[id]}>
                  <title>{`${m.label} · ${labelOf(id)}: ${qarShort(v)} (plan ${qarShort(m.plan[id])})`}</title>
                </rect>
              );
            })}
          </g>
        );
      })}
      <polyline points={planPoints} className="ex-chart-plan" />
      {months.map((m, i) => (
        <circle key={m.month} cx={pad.l + step * i + step / 2} cy={y(planOf(m))} r="3" className="ex-chart-plan-dot">
          <title>{`${m.label} plan: ${qarShort(planOf(m))}${m.actual ? ` · billed ${qarShort(actualOf(m))}` : ""}`}</title>
        </circle>
      ))}
      {months.map((m, i) => (
        <text key={m.month} x={pad.l + step * i + step / 2} y={HGT - 10} textAnchor="middle" className={`ex-chart-axis${m.current ? " is-current" : ""}`}>
          {m.label}
        </text>
      ))}
    </svg>
  );
}

/**
 * Reading aloud with the browser's own speech: an Arabic voice for Arabic, an English one otherwise. Never fails: with
 * no voice for the language the browser reads with its default one, and with no speech at all the button says so.
 */
export function useSpeech() {
  const supported = typeof window !== "undefined" && "speechSynthesis" in window && typeof window.SpeechSynthesisUtterance === "function";
  const [voices, setVoices] = useState([]);
  const [speaking, setSpeaking] = useState(false);
  const current = useRef(null);
  useEffect(() => {
    if (!supported) return undefined;
    const synth = window.speechSynthesis;
    const read = () => {
      try {
        setVoices(synth.getVoices() ?? []);
      } catch {
        setVoices([]);
      }
    };
    read();
    synth.addEventListener?.("voiceschanged", read);
    return () => {
      synth.removeEventListener?.("voiceschanged", read);
      try {
        synth.cancel();
      } catch {
        /* nothing to stop */
      }
    };
  }, [supported]);
  const voiceFor = useCallback(
    (lang) => {
      const wanted = lang === "ar" ? /^ar/i : /^en/i;
      const local = lang === "ar" ? /^ar[-_](QA|SA|AE|KW|BH|OM)/i : /^en[-_]GB/i;
      return voices.find((v) => local.test(v.lang)) ?? voices.find((v) => wanted.test(v.lang)) ?? null;
    },
    [voices],
  );
  const stop = useCallback(() => {
    try {
      window.speechSynthesis?.cancel();
    } catch {
      /* nothing to stop */
    }
    current.current = null;
    setSpeaking(false);
  }, []);
  const speak = useCallback(
    (text, lang) => {
      if (!supported || !text) return false;
      try {
        const synth = window.speechSynthesis;
        synth.cancel();
        const u = new window.SpeechSynthesisUtterance(text);
        const voice = voiceFor(lang);
        if (voice) u.voice = voice;
        u.lang = voice?.lang ?? (lang === "ar" ? "ar-QA" : "en-GB");
        u.rate = lang === "ar" ? 0.95 : 1;
        const done = () => {
          if (current.current === u) {
            current.current = null;
            setSpeaking(false);
          }
        };
        u.onend = done;
        u.onerror = done;
        current.current = u;
        setSpeaking(true);
        synth.speak(u);
        return true;
      } catch {
        setSpeaking(false);
        return false;
      }
    },
    [supported, voiceFor],
  );
  return { supported, speaking, speak, stop, hasVoice: (lang) => Boolean(voiceFor(lang)) };
}

/** Calls `fn` at most once per `ms` while events arrive (live updates come in bursts). */
export function useThrottled(fn, ms = 1500) {
  const last = useRef(0);
  const timer = useRef(null);
  useEffect(() => () => clearTimeout(timer.current), []);
  return useCallback(() => {
    const wait = last.current + ms - Date.now();
    clearTimeout(timer.current);
    if (wait <= 0) {
      last.current = Date.now();
      fn();
    } else
      timer.current = setTimeout(() => {
        last.current = Date.now();
        fn();
      }, wait);
  }, [fn, ms]);
}
