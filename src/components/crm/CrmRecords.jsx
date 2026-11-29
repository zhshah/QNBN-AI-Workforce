import { Fragment, useState } from "react";
import { Activity, BookOpen, BriefcaseBusiness, CalendarClock, Headset, LifeBuoy, ListTodo, Mail, PhoneCall, Search, TrendingDown, TrendingUp, Trophy } from "lucide-react";
import { api } from "../../api.js";
import { dateTime, timeAgo } from "../../format.js";
import { playable, RecordingButton, RecordingPanel } from "./CallRecording.jsx";
import { Cmd, CommandBar, day, ErrorNote, EventFeed, Loading, NOT_CONNECTED, NotConnected, num, OpenLink, PageHead, qar, qarShort, Refresh, Seg, updated, useCrm } from "./crmKit.jsx";

const PRIORITY_TONE = { High: "bad", Normal: "info", Low: "muted" };
const STATE_TONE = { Active: "info", Resolved: "ok", Cancelled: "muted", Open: "info", Won: "ok", Lost: "muted", Published: "ok", Draft: "warn", Approved: "info", Expired: "muted", Archived: "muted", Completed: "ok", Canceled: "muted", Scheduled: "info" };
const ACTIVITY_ICON = { phonecall: PhoneCall, task: ListTodo, email: Mail, appointment: CalendarClock };
const disconnected = () => Promise.resolve({ connected: false, reason: NOT_CONNECTED });
const again = (fresh) => (fresh ? 1 : undefined);
const tone = (map, value) => `chip chip-${map[value] ?? "muted"}`;

/** Grid states: loading, not connected, an error, or the table. */
function GridArea({ state, connected, reason, loadingText, children }) {
  if (state.error && !state.data) return <ErrorNote error={state.error} onRetry={state.reload} />;
  if (!state.data) return <Loading text={loadingText} />;
  if (!connected) return <NotConnected reason={reason} />;
  return (
    <>
      {state.error && <ErrorNote error={state.error} onRetry={state.reload} />}
      <div className={`crm-grid-wrap${state.loading ? " is-loading" : ""}`}>{children}</div>
    </>
  );
}

/** Cases: the AI's mission cases and the hand-offs to people, with priority, status, owner and queue. */
export function CasesView({ enabled, links }) {
  const [state, setState] = useState("active");
  const cases = useCrm(`cases:${state}`, (fresh) => (enabled ? api.crmCases({ state, top: 100, fresh: again(fresh) }) : disconnected()), { keep: true });
  const data = cases.data;
  const counts = data?.counts;
  const rows = data?.connected && data.state === state ? data.rows : [];
  const multiple = (data?.environments?.length ?? 0) > 1;
  return (
    <>
      <PageHead title="Cases" sub={`AI missions and hand-offs to people in Dynamics 365 Customer Service · newest first${data?.at ? ` · ${updated(Date.parse(data.at))}` : ""}`}>
        <CommandBar label="Case commands">
          <Refresh state={cases} />
          <Cmd icon={LifeBuoy} href={data?.listUrl ?? links?.cases ?? null} title="The Al Thuraya AI mission cases view in Dynamics 365">
            Open in Dynamics 365
          </Cmd>
          <Cmd icon={Headset} href={data?.queueUrl ?? links?.queue ?? null} title="Queue items: the Guest Relations queue in Dynamics 365">
            Queues
          </Cmd>
          <span className="crm-cmd-spacer" />
          <Seg
            label="Case status"
            value={state}
            onChange={setState}
            options={[
              { id: "active", label: "Active", count: counts?.active },
              { id: "resolved", label: "Resolved", count: counts?.resolved },
              { id: "all", label: "All", count: counts ? counts.active + counts.resolved + counts.cancelled : null },
            ]}
          />
        </CommandBar>
      </PageHead>
      <GridArea state={cases} connected={data?.connected} reason={data?.reason} loadingText="Reading cases from Dynamics 365…">
        <table className="crm-grid">
          <thead>
            <tr>
              <th scope="col">Case number</th>
              <th scope="col">Title</th>
              <th scope="col">Customer</th>
              <th scope="col">Kind</th>
              <th scope="col">Priority</th>
              <th scope="col">Status</th>
              <th scope="col">Origin</th>
              <th scope="col">Owner</th>
              <th scope="col">Queue</th>
              <th scope="col">Created on</th>
              <th scope="col">Modified on</th>
              {multiple && <th scope="col">Environment</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((c) => (
              <tr key={c.id}>
                <td className="crm-ref">
                  <OpenLink href={c.url}>{c.ticket ?? "Case"}</OpenLink>
                </td>
                <td className="crm-wrap crm-strong">{c.title}</td>
                <td>{c.customer ?? "–"}</td>
                <td>{c.kind}</td>
                <td>
                  <span className={tone(PRIORITY_TONE, c.priority)}>{c.priority ?? "–"}</span>
                </td>
                <td>
                  <span className={tone(STATE_TONE, c.state)}>{c.status ?? c.state ?? "–"}</span>
                </td>
                <td>{c.origin ?? "–"}</td>
                <td>{c.owner ?? "–"}</td>
                <td>{c.queue ?? "–"}</td>
                <td>{dateTime(c.createdOn)}</td>
                <td title={c.modifiedOn}>{c.modifiedOn ? timeAgo(c.modifiedOn) : "–"}</td>
                {multiple && <td>{c.environment}</td>}
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={multiple ? 12 : 11} className="crm-grid-empty">
                  {cases.loading ? "Loading…" : "No cases here."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </GridArea>
    </>
  );
}

/** Sales pipeline: the AI's won upsells and the corporate deals in Dynamics 365 Sales, values in QAR. */
export function PipelineView({ enabled, links }) {
  const [state, setState] = useState("all");
  const [kind, setKind] = useState("all");
  const pipeline = useCrm(`pipeline:${state}:${kind}`, (fresh) => (enabled ? api.crmPipeline({ state, kind, fresh: again(fresh) }) : disconnected()), { keep: true });
  const data = pipeline.data;
  const totals = data?.connected ? data.totals : null;
  const rows = data?.connected && data.state === state && data.kind === kind ? data.rows : [];
  return (
    <>
      <PageHead title="Sales pipeline" sub={`Opportunities in Dynamics 365 Sales · values in QAR${data?.at ? ` · ${updated(Date.parse(data.at))}` : ""}`}>
        <CommandBar label="Pipeline commands">
          <Refresh state={pipeline} />
          <Cmd icon={TrendingUp} href={data?.listUrl ?? links?.opportunities ?? null} title="Opportunities in Dynamics 365 Sales">
            Open in Dynamics 365
          </Cmd>
          <span className="crm-cmd-spacer" />
          <Seg
            label="Opportunity status"
            value={state}
            onChange={setState}
            options={[
              { id: "all", label: "All" },
              { id: "open", label: "Open" },
              { id: "won", label: "Won" },
              { id: "lost", label: "Lost" },
            ]}
          />
          <Seg
            label="Kind"
            value={kind}
            onChange={setKind}
            options={[
              { id: "all", label: "Everything" },
              { id: "ai", label: "Sold by the AI" },
              { id: "corporate", label: "Corporate deals" },
            ]}
          />
        </CommandBar>
      </PageHead>
      {totals && (
        <div className="crm-kpis is-small">
          <div className="crm-kpi">
            <span className="crm-kpi-icon">
              <TrendingUp size={18} aria-hidden="true" />
            </span>
            <span className="crm-kpi-label">Open pipeline</span>
            <span className="crm-kpi-value">{qarShort(totals.open.valueQar)}</span>
            <span className="crm-kpi-sub">{num(totals.open.count)} open opportunities (estimated value)</span>
          </div>
          <div className="crm-kpi">
            <span className="crm-kpi-icon">
              <BriefcaseBusiness size={18} aria-hidden="true" />
            </span>
            <span className="crm-kpi-label">Won</span>
            <span className="crm-kpi-value">{qarShort(totals.won.valueQar)}</span>
            <span className="crm-kpi-sub">{num(totals.won.count)} won opportunities (actual revenue)</span>
          </div>
          <div className="crm-kpi is-gold">
            <span className="crm-kpi-icon">
              <Trophy size={18} aria-hidden="true" />
            </span>
            <span className="crm-kpi-label">Won by the AI concierge</span>
            <span className="crm-kpi-value">{qarShort(data.ai.valueQar)}</span>
            <span className="crm-kpi-sub">{num(data.ai.won)} upsells the guests accepted</span>
          </div>
          <div className="crm-kpi">
            <span className="crm-kpi-icon">
              <TrendingDown size={18} aria-hidden="true" />
            </span>
            <span className="crm-kpi-label">Lost</span>
            <span className="crm-kpi-value">{num(totals.lost.count)}</span>
            <span className="crm-kpi-sub">{qarShort(totals.lost.valueQar)} estimated</span>
          </div>
        </div>
      )}
      <GridArea state={pipeline} connected={data?.connected} reason={data?.reason} loadingText="Reading opportunities from Dynamics 365…">
        <table className="crm-grid">
          <thead>
            <tr>
              <th scope="col">Topic</th>
              <th scope="col">Customer</th>
              <th scope="col">Kind</th>
              <th scope="col">Status</th>
              <th scope="col" className="num">
                Est. value
              </th>
              <th scope="col" className="num">
                Actual value
              </th>
              <th scope="col" className="num">
                Probability
              </th>
              <th scope="col">Created on</th>
              <th scope="col">Close date</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((o) => (
              <tr key={o.id}>
                <td className="crm-wrap">
                  <OpenLink href={o.url}>{o.name}</OpenLink>
                </td>
                <td>{o.customer ?? "–"}</td>
                <td>{o.kind === "ai" ? <span className="crm-ai-tag">AI concierge</span> : "Corporate deal"}</td>
                <td>
                  <span className={tone(STATE_TONE, o.state)}>{o.status && o.status !== o.state ? `${o.state} · ${o.status}` : (o.state ?? "–")}</span>
                </td>
                <td className="num">{qar(o.estimatedQar)}</td>
                <td className="num">{o.actualQar == null ? "–" : qar(o.actualQar)}</td>
                <td className="num">{o.probability == null ? "–" : `${o.probability}%`}</td>
                <td>{dateTime(o.createdOn)}</td>
                <td>{day(o.closeDate)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={9} className="crm-grid-empty">
                  {pipeline.loading ? "Loading…" : "No opportunities here."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </GridArea>
    </>
  );
}

/** Knowledge: the hotel's articles in Customer Service, the same ones the AI concierge answers guests from. */
export function KnowledgeView({ enabled, links }) {
  const knowledge = useCrm("knowledge", (fresh) => (enabled ? api.crmKnowledge(fresh) : disconnected()), { keep: true });
  const [text, setText] = useState("");
  const data = knowledge.data;
  const needle = text.trim().toLowerCase();
  const rows = (data?.connected ? data.rows : []).filter((a) => !needle || `${a.title} ${a.keywords ?? ""} ${a.number ?? ""}`.toLowerCase().includes(needle));
  return (
    <>
      <PageHead title="Knowledge" sub={`Hotel knowledge articles in ${data?.environment ?? "Dynamics 365 Customer Service"}: the same articles the AI concierge answers from`}>
        <CommandBar label="Knowledge commands">
          <Refresh state={knowledge} />
          <Cmd icon={BookOpen} href={data?.listUrl ?? links?.knowledge ?? null} title="Knowledge articles in Dynamics 365">
            Open in Dynamics 365
          </Cmd>
          <span className="crm-cmd-spacer" />
          <span className="crm-cmd-search">
            <Search size={14} aria-hidden="true" />
            <input type="search" value={text} maxLength={60} placeholder="Filter articles" aria-label="Filter articles" onChange={(e) => setText(e.target.value)} />
          </span>
        </CommandBar>
      </PageHead>
      <GridArea state={knowledge} connected={data?.connected} reason={data?.reason} loadingText="Reading knowledge articles from Dynamics 365…">
        <table className="crm-grid">
          <thead>
            <tr>
              <th scope="col">Title</th>
              <th scope="col">Article number</th>
              <th scope="col">Status</th>
              <th scope="col">Version</th>
              <th scope="col">Keywords</th>
              <th scope="col">Modified on</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((a) => (
              <tr key={a.id}>
                <td className="crm-wrap" title={a.description ?? ""}>
                  <OpenLink href={a.url}>{a.title}</OpenLink>
                </td>
                <td>{a.number ?? "–"}</td>
                <td>
                  <span className={tone(STATE_TONE, a.state)}>{a.state ?? "–"}</span>
                </td>
                <td>{a.version ?? "–"}</td>
                <td className="crm-wrap crm-quiet">{a.keywords ?? "–"}</td>
                <td>{day(a.modifiedOn)}</td>
              </tr>
            ))}
            {!rows.length && (
              <tr>
                <td colSpan={6} className="crm-grid-empty">
                  {knowledge.loading ? "Loading…" : needle ? `No article matches “${text.trim()}”.` : "No hotel knowledge articles yet."}
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </GridArea>
    </>
  );
}

/** Activity: what the agents write to Dynamics 365 as it happens, and the newest activities in Dataverse (phone calls play here). */
export function ActivityView({ enabled, links, events, conversations, onOpenConversation }) {
  const activities = useCrm("activities", (fresh) => (enabled ? api.crmActivities({ top: 50, fresh: again(fresh) }) : disconnected()), { every: 60_000, keep: true });
  const [playing, setPlaying] = useState(null);
  const data = activities.data;
  const rows = data?.connected ? data.rows : [];
  const recorded = rows.filter((a) => a.call?.recording).length;
  return (
    <>
      <PageHead title="Activity" sub={`What the AI agents write to Dynamics 365, live · the newest activities in ${data?.environment ?? "Dynamics 365"} · phone calls play here (left = AI agent, right = the guest or colleague)`}>
        <CommandBar label="Activity commands">
          <Refresh state={activities} />
          <Cmd icon={Activity} href={data?.listUrl ?? links?.activities ?? null} title="Activities in Dynamics 365">
            Open in Dynamics 365
          </Cmd>
        </CommandBar>
      </PageHead>
      <div className="crm-activity">
        <section className="crm-card crm-feed">
          <header className="crm-card-head">
            Live from the AI agents <span>{events.length ? `${events.length} latest` : ""}</span>
          </header>
          <EventFeed events={events} limit={40} conversations={conversations} onOpenConversation={onOpenConversation} />
        </section>
        <section className="crm-card crm-activity-grid">
          <header className="crm-card-head">
            Activities in Dynamics 365{" "}
            <span>
              {recorded ? `${recorded} recorded call${recorded === 1 ? "" : "s"} · ` : ""}
              {data?.at ? updated(Date.parse(data.at)) : ""}
            </span>
          </header>
          {activities.error && !data ? (
            <ErrorNote error={activities.error} onRetry={activities.reload} />
          ) : !data ? (
            <Loading text="Reading activities from Dynamics 365…" />
          ) : !data.connected ? (
            <NotConnected reason={data.reason} compact />
          ) : (
            <div className="crm-grid-wrap is-flat">
              <table className="crm-grid">
                <thead>
                  <tr>
                    <th scope="col">Type</th>
                    <th scope="col">Subject</th>
                    <th scope="col">Recording</th>
                    <th scope="col">Regarding</th>
                    <th scope="col">Status</th>
                    <th scope="col">Created on</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((a) => {
                    const Icon = ACTIVITY_ICON[a.type] ?? Activity;
                    const open = playing === a.id && Boolean(a.call?.recording);
                    return (
                      <Fragment key={a.id}>
                        <tr className={open ? "is-playing" : undefined}>
                          <td>
                            <span className="crm-type">
                              <Icon size={13} aria-hidden="true" /> {a.typeLabel}
                            </span>
                          </td>
                          <td className="crm-wrap" title={a.snippet ?? ""}>
                            <OpenLink href={a.url}>{a.subject}</OpenLink>
                          </td>
                          <td className="crm-rec-cell">{playable(a.call, Boolean(onOpenConversation)) ? <RecordingButton call={a.call} open={open} onToggle={() => setPlaying(open ? null : a.id)} onOpenConversation={onOpenConversation} /> : "–"}</td>
                          <td>{a.regarding ?? "–"}</td>
                          <td>
                            <span className={tone(STATE_TONE, a.state)}>{a.state ?? "–"}</span>
                          </td>
                          <td>{dateTime(a.createdOn)}</td>
                        </tr>
                        {open && (
                          <tr className="crm-rec-row">
                            <td colSpan={6}>
                              <RecordingPanel call={a.call} onOpenConversation={onOpenConversation} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                  {!rows.length && (
                    <tr>
                      <td colSpan={6} className="crm-grid-empty">
                        No activities yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          )}
        </section>
      </div>
    </>
  );
}
