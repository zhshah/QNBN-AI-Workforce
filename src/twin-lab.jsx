import { Component, Suspense, useEffect, useMemo, useState } from "react";
import { createRoot } from "react-dom/client";
import TwinCanvas from "./components/twins/TwinCanvas.jsx";
import Hotspots from "./components/twins/Hotspots.jsx";
import "./components/twins/twins.css";

// The twin lab (twin-lab.html, development only): one industry twin's scene in the shared canvas, with mock live data from
// its spec (server/twins/<id>.js), so a scene can be built and screenshotted without the app or Azure.
//   ?twin=oilgas|healthcare|banking  &view=<view id>  &lens=<lens id>  &alarm=<asset id>[,<asset id>]  &select=<asset id>
//   &quality=high|low  &spots=all|alerts|none  &subject=<record id> (banking: which ATM)
const SCENES = {
  oilgas: () => import("./components/twins/oilgas/Scene.jsx"),
  healthcare: () => import("./components/twins/healthcare/Scene.jsx"),
  banking: () => import("./components/twins/banking/Scene.jsx"),
};
const SPECS = {
  oilgas: () => import("../server/twins/oilgas.js"),
  healthcare: () => import("../server/twins/healthcare.js"),
  banking: () => import("../server/twins/banking.js"),
};

/** Mock live state from a spec: every sensor near its base, gently moving; the assets in `alarmed` in alarm. */
function mockAssets(spec, alarmed, t) {
  const out = {};
  for (const a of spec?.assets ?? []) {
    const hot = alarmed.includes(a.id);
    const values = {};
    for (const s of a.sensors ?? []) {
      const wave = Math.sin(t / 9000 + s.key.length + a.id.length) * (s.noise ?? 0);
      values[s.key] = hot && s.alarmValue != null ? s.alarmValue : Math.round(((s.base ?? 0) + wave) * 100) / 100;
    }
    out[a.id] = hot ? { status: "alarm", severity: "major", values, alarm: { id: "ALM-LAB001", title: `Mock alarm on ${a.name}`, stateLabel: "In progress", agentName: "Agent" } } : { status: "ok", values };
  }
  return out;
}

class Boundary extends Component {
  state = { error: null };
  static getDerivedStateFromError(error) {
    return { error };
  }
  render() {
    return this.state.error ? <div className="tw-lab-error">Scene error: {String(this.state.error?.message ?? this.state.error)}</div> : this.props.children;
  }
}

function Lab() {
  const q = useMemo(() => new URLSearchParams(location.search), []);
  const id = q.get("twin") ?? "oilgas";
  const [mod, setMod] = useState(null);
  const [spec, setSpec] = useState(null);
  const [error, setError] = useState(null);
  const [viewId, setViewId] = useState(q.get("view"));
  const [lens, setLens] = useState(q.get("lens"));
  const [alarmed, setAlarmed] = useState(() => (q.get("alarm") ?? "").split(",").filter(Boolean));
  const [selected, setSelected] = useState(q.get("select"));
  const [quality, setQuality] = useState(q.get("quality") ?? "high");
  const [spots, setSpots] = useState(q.get("spots") ?? "all");
  const [t, setT] = useState(() => Date.now());
  useEffect(() => {
    if (!SCENES[id]) return setError(`No twin "${id}"`);
    Promise.all([SCENES[id](), SPECS[id]()]).then(
      ([m, s]) => {
        setMod(m);
        setSpec(s.default);
      },
      (e) => setError(e.message),
    );
  }, [id]);
  useEffect(() => {
    const timer = setInterval(() => setT(Date.now()), 2000);
    return () => clearInterval(timer);
  }, []);
  const assets = useMemo(() => mockAssets(spec, alarmed, t), [spec, alarmed, t]);
  const kpis = useMemo(() => Object.fromEntries((spec?.kpis ?? []).map((k) => [k.key, k.base ?? 0])), [spec]);
  if (error) return <div className="tw-lab-error">{error}</div>;
  if (!mod || !spec) return <div className="tw-lab-error">Loading {id}…</div>;
  const views = mod.VIEWS ?? [];
  const lenses = mod.LENSES ?? [];
  const view = views.find((v) => v.id === viewId) ?? views[0];
  const lensId = lens ?? lenses[0]?.id ?? "operations";
  window.__twinLab = { views: views.map((v) => v.id), lenses: lenses.map((l) => l.id), assets: spec.assets.map((a) => a.id), anchors: Object.keys(mod.ANCHORS ?? {}) };
  const Scene = mod.default;
  const subject = q.get("subject") ?? null;
  // The app passes the subject's record (an ATM: id, name, location, model, cash, status, lastService); the lab a stand-in.
  const subjectInfo = spec.subjects ? { id: subject ?? "ATM-MOQ-01", name: q.get("subjectName") ?? "ATM 1, Mall of Qatar", location: "Mall of Qatar, Al Rayyan", model: "Nexa CX-80", cash: "62%", status: "In service" } : null;
  return (
    <div className="tw-lab">
      <Boundary>
        <TwinCanvas view={view} quality={quality} limits={mod.LIMITS} camera={mod.CAMERA} finish={mod.FINISH} onDrawn={() => (window.__twinDrawn = true)} idleSpinMs={0}>
          <Suspense fallback={null}>
            <Scene assets={assets} selected={selected} onSelect={setSelected} lens={lensId} quality={quality} subject={subject ?? subjectInfo?.id ?? null} subjectInfo={subjectInfo} kpis={kpis} />
          </Suspense>
          {spots !== "none" && <Hotspots anchors={mod.ANCHORS} assets={assets} spec={spec} selected={selected} onSelect={setSelected} show={spots} />}
        </TwinCanvas>
      </Boundary>
      <div className="tw-lab-bar">
        <b>{spec.title}</b>
        {views.map((v) => (
          <button key={v.id} type="button" aria-pressed={v === view} onClick={() => setViewId(v.id)}>
            {v.label}
          </button>
        ))}
        <span style={{ width: 12 }} />
        {lenses.map((l) => (
          <button key={l.id} type="button" aria-pressed={l.id === lensId} onClick={() => setLens(l.id)}>
            {l.label}
          </button>
        ))}
        <select value={alarmed[0] ?? ""} onChange={(e) => setAlarmed(e.target.value ? [e.target.value] : [])} aria-label="Alarm on">
          <option value="">No alarm</option>
          {spec.assets.map((a) => (
            <option key={a.id} value={a.id}>
              Alarm: {a.short ?? a.name}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => setQuality((x) => (x === "high" ? "low" : "high"))}>
          Quality: {quality}
        </button>
        <button type="button" onClick={() => setSpots((x) => (x === "all" ? "alerts" : x === "alerts" ? "none" : "all"))}>
          Hotspots: {spots}
        </button>
      </div>
      {selected && (
        <div className="tw-lab-info">
          <b>{spec.assets.find((a) => a.id === selected)?.name ?? selected}</b>
          <div>{JSON.stringify(assets[selected]?.values ?? {})}</div>
        </div>
      )}
    </div>
  );
}

createRoot(document.getElementById("root")).render(<Lab />);
