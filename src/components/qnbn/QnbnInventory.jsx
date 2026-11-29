import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeftRight, Boxes, ClipboardCheck, ExternalLink, PackageCheck, PackagePlus, PackageSearch, ShoppingCart, Truck, Warehouse, X } from "lucide-react";
import { api, useLive } from "../../api.js";
import DemoText from "../DemoText.jsx";
import { DEMO } from "../demoTexts.js";
import { dateTime, num, qar } from "./qnbnKit.jsx";
import "../dashboard/dashboard.css";
import "../edition/edition.css";
import "./qnbn.css";

const STATUS_TONE = { "Out of stock": "is-bad", "Below minimum": "is-bad", "At minimum": "is-warn", "In stock": "is-ok" };
const MOVE_TONE = { Reserved: "is-info", Issued: "is-warn", Transferred: "is-muted", Ordered: "is-ok" };

/**
 * The Inventory tab of QNBN's CRM: spare parts in every store (on-hand, reserved and available by bin, serial numbers),
 * the open reservations, purchase orders and the latest moves, kept live in Dynamics 365 (the QNBN Network Operations
 * app's Spare Parts, Stock Levels, Stock Movements and Parts Stores). A person reserves, issues, transfers or reorders
 * here; the agents do the same inside a runbook or a plan, and the tab follows them live. `q` is the CRM page's search
 * box; `d365` says whether Dynamics 365 is connected (a part then opens there).
 */
export default function QnbnInventory({ q = "", can = () => true, d365 = null }) {
  const [view, setView] = useState(null);
  const [error, setError] = useState(null);
  const [store, setStore] = useState("");
  const [low, setLow] = useState(false);
  const [open, setOpen] = useState(null);
  const [note, setNote] = useState(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      setView(await api.qnbnInventory({ q, warehouse: store, status: low ? "low" : "" }));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [q, store, low]);
  useEffect(() => {
    const t = setTimeout(load, 200);
    return () => clearTimeout(t);
  }, [load]);
  const openItem = useCallback(async (sku) => setOpen(await api.qnbnInventoryItem(sku).catch(() => null)), []);
  const refresh = useCallback(async () => {
    await load();
    if (open) openItem(open.sku);
  }, [load, open, openItem]);
  useLive("qnbn.updated", refresh);

  const act = async (action, body, done) => {
    setBusy(true);
    setNote(null);
    try {
      const r = await api.qnbnInventoryAct(action, body);
      setNote({ ok: true, text: done ? done(r) : r.summary });
      await refresh();
    } catch (e) {
      setNote({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  if (error && !view) return <div className="aur-empty">The inventory could not be read: {error}</div>;
  if (!view) return <div className="aur-empty aur-scan">Reading the spare parts…</div>;
  const s = view.summary;
  return (
    <div className="qn-inv" data-raw>
      <div className="qn-inv-strip" aria-label="Inventory at a glance">
        <span>
          <Boxes size={15} aria-hidden="true" />
          <b>{num(s.parts)}</b> parts · <b>{num(s.units)}</b> units on hand
        </span>
        <span>
          <PackageCheck size={15} aria-hidden="true" />
          <b>{qar(s.valueQar, true)}</b> in stock
        </span>
        <span className={s.belowMinimum ? "is-bad" : ""}>
          <PackageSearch size={15} aria-hidden="true" />
          <b>{num(s.belowMinimum)}</b> below minimum
        </span>
        <span>
          <ClipboardCheck size={15} aria-hidden="true" />
          <b>{num(s.openReservations)}</b> reserved for open work
        </span>
        <span>
          <ShoppingCart size={15} aria-hidden="true" />
          <b>{num(s.openOrders)}</b> purchase orders open
        </span>
        <span className="qn-inv-d365">
          <img src="/ms-icons/d365.svg" alt="" width="14" height="14" /> {view.d365.app} · {view.d365.tables[1]}
        </span>
      </div>

      <div className="qn-inv-stores" role="group" aria-label="Stores">
        <button type="button" className={`qn-inv-store${store ? "" : " is-on"}`} onClick={() => setStore("")}>
          <Warehouse size={14} aria-hidden="true" /> Every store
        </button>
        {view.warehouses.map((w) => (
          <button key={w.id} type="button" className={`qn-inv-store${store === w.id ? " is-on" : ""}`} onClick={() => setStore(store === w.id ? "" : w.id)} title={`${w.kind} · ${w.hours}${w.site ? ` · at ${w.site}` : ""}`}>
            {w.kind === "Van stock" ? <Truck size={14} aria-hidden="true" /> : <Warehouse size={14} aria-hidden="true" />} {w.name}
            <small>
              {w.parts} part{w.parts === 1 ? "" : "s"} · {qar(w.valueQar, true)}
            </small>
          </button>
        ))}
      </div>

      <div className="qn-inv-tools">
        <label className="qn-inv-low">
          <input type="checkbox" checked={low} onChange={(e) => setLow(e.target.checked)} /> Below minimum only
        </label>
        {q && (
          <span className="ed-muted">
            {view.items.length} of {s.parts} parts match “{q}”
          </span>
        )}
        {note && <span className={`aur-badge ${note.ok ? "is-ok" : "is-bad"} qn-inv-note`}>{note.text}</span>}
      </div>

      <div className={`qn-crm-body${open ? "" : " is-full"}`}>
        <section className="aur-card">
          <div className="aur-scroll qn-crm-list">
            <table className="ed-table is-records">
              <thead>
                <tr>
                  <th scope="col">Part</th>
                  <th scope="col">SKU</th>
                  <th scope="col">Available</th>
                  <th scope="col">Reserved</th>
                  <th scope="col">Minimum</th>
                  <th scope="col">Status</th>
                  {!open && <th scope="col">Where</th>}
                  <th scope="col">Unit cost</th>
                </tr>
              </thead>
              <tbody>
                {view.items.map((x) => (
                  <tr key={x.sku} className={open?.sku === x.sku ? "is-selected" : undefined} onClick={() => openItem(x.sku)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && openItem(x.sku)}>
                    <td>
                      {x.name}
                      <small className="qn-inv-sub">{x.category}</small>
                    </td>
                    <td className="ed-num">{x.sku}</td>
                    <td className="ed-num">
                      <b>{num(x.available)}</b> / {num(x.onHand)}
                    </td>
                    <td className="ed-num">{num(x.reserved)}</td>
                    <td className="ed-num">{num(x.minimum)}</td>
                    <td>
                      <span className={`aur-badge ${STATUS_TONE[x.status] ?? "is-muted"}`}>{x.status}</span>
                      {x.ordered > 0 && <small className="qn-inv-sub">{x.ordered} on order</small>}
                    </td>
                    {!open && (
                      <td>
                        {x.stores
                          .filter((st) => st.available > 0)
                          .slice(0, 2)
                          .map((st) => `${st.warehouseName} ${st.available}`)
                          .join(" · ") || "–"}
                      </td>
                    )}
                    <td className="ed-num">{qar(x.unitCost)}</td>
                  </tr>
                ))}
                {!view.items.length && (
                  <tr>
                    <td colSpan={open ? 7 : 8} className="ed-muted">
                      Nothing matches.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </section>
        {open && <PartDrawer key={open.sku} item={open} warehouses={view.warehouses} reservations={view.reservations} busy={busy} can={can} d365={d365} onClose={() => setOpen(null)} onAct={act} />}
      </div>

      <div className="qn-inv-feeds">
        <section className="aur-card qn-inv-feed" aria-label="Reserved for open work">
          <header className="xo-card-head">
            <ClipboardCheck size={15} aria-hidden="true" className="xo-head-icon" />
            <h3>Reserved for open work</h3>
            <span className="xo-card-meta">{view.reservations.length} reservations</span>
          </header>
          <ol className="xo-rows">
            {view.reservations.slice(0, 8).map((r) => (
              <li key={r.id} className="xo-row">
                <span className="aur-badge is-info">{r.id}</span>
                <span className="xo-row-main">
                  <strong>
                    {r.qty} × {r.name}
                  </strong>
                  <small>
                    {r.warehouseName} · bin {r.bin} · {r.for}
                  </small>
                </span>
                <span className="xo-row-time">{dateTime(r.at)}</span>
              </li>
            ))}
            {!view.reservations.length && <li className="xo-empty">No open reservations.</li>}
          </ol>
        </section>
        <section className="aur-card qn-inv-feed" aria-label="Latest moves">
          <header className="xo-card-head">
            <ArrowLeftRight size={15} aria-hidden="true" className="xo-head-icon" />
            <h3>Latest moves</h3>
            <span className="xo-card-meta">reserved, issued, moved and ordered, by people and agents</span>
          </header>
          <ol className="xo-rows">
            {view.transactions.slice(0, 8).map((t, i) => (
              <li key={`${t.ref}-${i}`} className="xo-row">
                <span className={`aur-badge ${MOVE_TONE[t.type] ?? "is-muted"}`}>{t.type}</span>
                <span className="xo-row-main">
                  <strong>
                    {t.qty} × {t.sku}
                    {t.to ? ` → ${t.to}` : ""}
                  </strong>
                  <small>
                    {t.ref}
                    {t.warehouse ? ` · ${t.warehouse}` : ""}
                    {t.for ? ` · ${t.for}` : ""}
                    {t.by ? ` · ${t.by}` : ""}
                  </small>
                </span>
                <span className="xo-row-time">{dateTime(t.at)}</span>
              </li>
            ))}
            {!view.transactions.length && <li className="xo-empty">No moves yet today: run the “Faulty OLT line card” runbook or reserve a part.</li>}
          </ol>
        </section>
      </div>
    </div>
  );
}

/** One part: its stock by store and bin, serial numbers, and what a person can do with it. */
function PartDrawer({ item, warehouses, reservations, busy, can, d365, onClose, onAct }) {
  // The drawer is keyed by the part, so the form starts afresh for each part and survives the live refreshes.
  const [form, setForm] = useState(() => ({ warehouse: item.stores.find((st) => st.available > 0)?.warehouse ?? "", qty: 1, purpose: "", engineer: "Khalid Al-Marri", reservation: "", to: "WH-LS" }));
  const mine = useMemo(() => reservations.filter((r) => r.sku === item.sku), [reservations, item.sku]);
  const set = (key) => (e) => setForm((f) => ({ ...f, [key]: e.target.value }));
  const targets = warehouses.filter((w) => w.id !== form.warehouse);
  const to = targets.some((w) => w.id === form.to) ? form.to : (targets[0]?.id ?? "");
  return (
    <aside className="aur-card qn-drawer ed-drawer" aria-label={item.name}>
      <div className="qn-d365-record">
        <img src="/ms-icons/d365-customer-service.svg" alt="" width="22" height="22" />
        <span>
          <b>{d365?.readable ? `${item.sku} in Dynamics 365` : `${item.sku} · kept by the app`}</b>
          <small>{!d365?.readable ? "Dynamics 365 is not connected: the app keeps this stock itself, current as the agents and people move it" : d365.health?.state === "reconnecting" ? "Reconnecting · the stock here is current, and syncs when Dynamics 365 answers" : `${d365.links?.appName ?? "QNBN Network Operations"} · Spare parts, kept in sync by the agents`}</small>
        </span>
        {d365?.readable && d365.health?.state !== "reconnecting" && (
          <a className="aur-btn" href={api.qnbnD365Open("part", item.sku)} target="_blank" rel="noreferrer" title={`Open ${item.sku} in Dynamics 365`}>
            Open <ExternalLink size={13} aria-hidden="true" />
          </a>
        )}
        <button type="button" className="aur-btn is-ghost" onClick={onClose} aria-label="Close">
          <X size={14} aria-hidden="true" />
        </button>
      </div>
      <div className="aur-card-body">
        <h2 className="ed-drawer-title">{item.name}</h2>
        <dl className="ed-fields">
          <div>
            <dt>Available</dt>
            <dd>
              {item.available} of {item.onHand} · minimum {item.minimum}
            </dd>
          </div>
          <div>
            <dt>Status</dt>
            <dd>
              <span className={`aur-badge ${STATUS_TONE[item.status] ?? "is-muted"}`}>{item.status}</span>
            </dd>
          </div>
          <div>
            <dt>Vendor</dt>
            <dd>
              {item.vendor} · {item.leadTimeDays} days
            </dd>
          </div>
          <div>
            <dt>Unit cost</dt>
            <dd>{qar(item.unitCost)}</dd>
          </div>
          <div>
            <dt>Fits</dt>
            <dd>{item.fits}</dd>
          </div>
          <div>
            <dt>Criticality</dt>
            <dd>{item.criticality}</dd>
          </div>
        </dl>
        <h4 className="ed-related-head">Stock by store</h4>
        <table className="ed-table">
          <thead>
            <tr>
              <th scope="col">Store</th>
              <th scope="col">Bin</th>
              <th scope="col">Free</th>
              <th scope="col">Reserved</th>
            </tr>
          </thead>
          <tbody>
            {item.stores.map((st) => (
              <tr key={st.warehouse}>
                <td>
                  {st.warehouseName}
                  {st.serials?.length ? <small className="qn-inv-sub">serials {st.serials.slice(0, 3).join(", ")}</small> : null}
                </td>
                <td className="ed-num">{st.bin}</td>
                <td className="ed-num">{st.available}</td>
                <td className="ed-num">{st.reserved}</td>
              </tr>
            ))}
          </tbody>
        </table>

        <h4 className="ed-related-head">Reserve for a job</h4>
        <div className="qn-inv-form">
          <select value={form.warehouse} onChange={set("warehouse")} aria-label="Store">
            {item.stores.map((st) => (
              <option key={st.warehouse} value={st.warehouse} disabled={st.available < 1}>
                {st.warehouseName} ({st.available} free)
              </option>
            ))}
          </select>
          <input type="number" min={1} max={50} value={form.qty} onChange={set("qty")} aria-label="Quantity" />
          <input value={form.purpose} onChange={set("purpose")} maxLength={120} placeholder="For: ticket or work order" aria-label="What it is for" />
          <DemoText inline texts={DEMO.partFor} onFill={(text) => setForm((f) => ({ ...f, purpose: text }))} />
          <button type="button" className="aur-btn" disabled={busy || !can("missions.start") || !form.warehouse} onClick={() => onAct("reserve", { sku: item.sku, warehouse: form.warehouse, qty: Number(form.qty) || 1, for: form.purpose })} data-perm="missions.start">
            <PackagePlus size={14} aria-hidden="true" /> Reserve
          </button>
        </div>
        {mine.length > 0 && (
          <>
            <h4 className="ed-related-head">Issue a reservation to an engineer</h4>
            <div className="qn-inv-form">
              <select value={form.reservation} onChange={set("reservation")} aria-label="Reservation">
                <option value="">Choose a reservation…</option>
                {mine.map((r) => (
                  <option key={r.id} value={r.id}>
                    {r.id} · {r.qty} at {r.warehouseName}
                  </option>
                ))}
              </select>
              <input value={form.engineer} onChange={set("engineer")} maxLength={80} placeholder="Engineer" aria-label="Engineer" />
              <button type="button" className="aur-btn" disabled={busy || !can("missions.start") || !form.reservation} onClick={() => onAct("issue", { id: form.reservation, engineer: form.engineer })} data-perm="missions.start">
                <PackageCheck size={14} aria-hidden="true" /> Issue
              </button>
            </div>
          </>
        )}
        <h4 className="ed-related-head">Move or reorder</h4>
        <div className="qn-inv-form">
          <select value={to} onChange={set("to")} aria-label="Move to">
            {targets.map((w) => (
              <option key={w.id} value={w.id}>
                To {w.name}
              </option>
            ))}
          </select>
          <button type="button" className="aur-btn is-ghost" disabled={busy || !can("missions.manage") || !form.warehouse || !to} onClick={() => onAct("transfer", { sku: item.sku, from: form.warehouse, to, qty: Number(form.qty) || 1 })} data-perm="missions.manage">
            <ArrowLeftRight size={14} aria-hidden="true" /> Move {form.qty}
          </button>
          <button type="button" className="aur-btn is-ghost" disabled={busy || !can("missions.manage")} onClick={() => onAct("reorder", { sku: item.sku })} data-perm="missions.manage">
            <ShoppingCart size={14} aria-hidden="true" /> Reorder from {item.vendor.split(" ")[0]}
          </button>
        </div>
        {item.transactions?.length > 0 && (
          <>
            <h4 className="ed-related-head">This part's moves</h4>
            <ul className="ed-related">
              {item.transactions.slice(0, 6).map((t, i) => (
                <li key={`${t.ref}-${i}`} className="qn-inv-move">
                  <span className={`aur-badge ${MOVE_TONE[t.type] ?? "is-muted"}`}>{t.type}</span> {t.qty} · {t.ref} · {t.warehouse}
                  {t.to ? ` → ${t.to}` : ""} · {dateTime(t.at)}
                </li>
              ))}
            </ul>
          </>
        )}
      </div>
    </aside>
  );
}
