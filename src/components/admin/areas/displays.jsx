import { FlaskConical, Hand, Layers, MonitorCog, RotateCcw } from "lucide-react";
import "./displays.css";

/** Admin › Displays, above the cards: what the controls do, and a way to each display of this edition. */
export default function DisplaysGuide({ groups = [] }) {
  const here = groups.filter((g) => g.applies !== false);
  const changed = here.filter((g) => g.changed?.length > 0).length;
  const jump = (id) => document.getElementById(`set-${id}`)?.scrollIntoView({ behavior: "smooth", block: "start" });
  return (
    <section className="dsp-guide" aria-labelledby="dsp-guide-title">
      <header>
        <MonitorCog size={18} aria-hidden="true" />
        <span>
          <b id="dsp-guide-title">What Live Operations and the 3D Digital Twin show</b>
          <small>{here.length ? `${here.length} display${here.length === 1 ? "" : "s"} in this edition · ${changed ? `${changed} changed from the defaults` : "all on the defaults"}` : "This edition has no display of its own"}</small>
        </span>
      </header>
      <ul>
        <li>
          <Layers size={15} aria-hidden="true" />
          <span>
            <b>Shown or not.</b> Whatever is left out is not drawn at all, for everyone: no layer, figure, panel or button. What people may do is still their roles'.
          </span>
        </li>
        <li>
          <Hand size={15} aria-hidden="true" />
          <span>
            <b>Where it starts.</b> The layers on, the lens, the view and the rendering are where a display opens. While their switches are shown people still change them, and their browser remembers the choice until you change the start here.
          </span>
        </li>
        <li>
          <FlaskConical size={15} aria-hidden="true" />
          <span>
            <b>Simulations.</b> Simulated faults and real alarms are demo tools as well: while the demo tools are off (Admin › Platform) they are refused, whatever is offered here. A what-if plays in a sandbox and changes nothing until someone allowed to start missions runs it live.
          </span>
        </li>
        <li>
          <RotateCcw size={15} aria-hidden="true" />
          <span>
            <b>At once, and back.</b> A save reaches every screen showing the display straight away; each card's reset puts the defaults back.
          </span>
        </li>
      </ul>
      {here.length > 0 && (
        <nav aria-label="The displays in this edition">
          {here.map((g) => (
            <button key={g.id} type="button" className="btn-small" onClick={() => jump(g.id)}>
              {g.title}
              {g.changed?.length > 0 && <em>{g.changed.length} changed</em>}
            </button>
          ))}
        </nav>
      )}
    </section>
  );
}
