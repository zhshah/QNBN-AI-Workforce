import { createContext, Fragment, useContext, useState } from "react";

// A small Adaptive Card renderer for the in-app preview: the elements this app's Teams cards use (TextBlock, ColumnSet,
// Image, FactSet, Container, Input.Text, actions), drawn the way Teams' light theme draws them. With `onAction` (the
// approval simulator) the card is live: its inputs take text and its Action.Execute buttons call back, as in Teams.
const SPACE = { None: 0, Small: 4, Default: 8, Medium: 14, Large: 18, ExtraLarge: 26, Padding: 16 };
const ALIGN = { Center: "center", Bottom: "flex-end" };
const safeUrl = (url) => (/^https?:\/\//i.test(url ?? "") ? url : null);
const plain = (s) => s.replace(/\\([\\*_[\]()#+\-.!>`])/g, "$1");
const Live = createContext(null);

/** The markdown Teams shows on cards that these cards use: **bold** and [links](https://…). */
function Md({ text = "" }) {
  const parts = [];
  const pattern = /\*\*(.+?)\*\*|\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let last = 0;
  let match;
  while ((match = pattern.exec(text))) {
    if (match.index > last) parts.push(plain(text.slice(last, match.index)));
    if (match[1] !== undefined) parts.push(<strong key={match.index}>{plain(match[1])}</strong>);
    else
      parts.push(
        <a key={match.index} href={match[3]} target="_blank" rel="noreferrer">
          {plain(match[2])}
        </a>,
      );
    last = pattern.lastIndex;
  }
  if (last < text.length) parts.push(plain(text.slice(last)));
  return parts;
}

function Items({ items }) {
  return (items ?? []).map((el, i) => <Element key={i} el={el} first={i === 0} />);
}

function Actions({ actions, style }) {
  const live = useContext(Live);
  if (!actions?.length) return null;
  return (
    <div className="ac-actions" style={style}>
      {actions.map((a, i) => {
        const href = a.type === "Action.OpenUrl" ? safeUrl(a.url) : null;
        const active = Boolean(live) && a.type === "Action.Execute";
        return href ? (
          <a key={i} className="ac-btn" href={href} target="_blank" rel="noreferrer">
            {a.title}
          </a>
        ) : (
          <button key={i} type="button" className={`ac-btn${a.style ? ` is-${a.style}` : ""}`} disabled={!active || live.busy} title={active ? undefined : "Works in Microsoft Teams"} onClick={active ? () => live.press(a) : undefined}>
            {a.title}
          </button>
        );
      })}
    </div>
  );
}

function Element({ el, first }) {
  const live = useContext(Live);
  const style = first ? undefined : { marginTop: SPACE[el.spacing ?? "Default"] ?? 8 };
  switch (el.type) {
    case "TextBlock": {
      const cls = ["ac-text", el.size && `is-${el.size.toLowerCase()}`, el.weight === "Bolder" && "is-bold", el.isSubtle && "is-subtle", el.color && el.color !== "Default" && `is-${el.color.toLowerCase()}`].filter(Boolean).join(" ");
      return (
        <div className={cls} style={{ ...style, textAlign: el.horizontalAlignment?.toLowerCase() }}>
          <Md text={el.text} />
        </div>
      );
    }
    case "ColumnSet":
      return (
        <div className="ac-cols" style={style}>
          {(el.columns ?? []).map((c, i) => (
            <div key={i} className={`ac-col${c.width === "auto" ? " is-auto" : ""}`} style={{ alignSelf: ALIGN[c.verticalContentAlignment] ?? "flex-start" }}>
              <Items items={c.items} />
            </div>
          ))}
        </div>
      );
    case "Image": {
      const src = safeUrl(el.url);
      return src ? <img className={`ac-img is-${(el.size ?? "Medium").toLowerCase()}${el.style === "Person" ? " is-person" : ""}`} style={style} src={src} alt={el.altText ?? ""} loading="lazy" /> : null;
    }
    case "FactSet":
      return (
        <dl className="ac-facts" style={style}>
          {(el.facts ?? []).map((f, i) => (
            <Fragment key={i}>
              <dt>{f.title}</dt>
              <dd>
                <Md text={f.value} />
              </dd>
            </Fragment>
          ))}
        </dl>
      );
    case "Container":
      return (
        <div className={`ac-box${el.style ? ` is-${el.style}` : ""}`} style={style}>
          <Items items={el.items} />
        </div>
      );
    case "Input.Text":
      return live && el.id ? (
        <textarea className="ac-input" style={style} placeholder={el.placeholder} rows={el.isMultiline ? 2 : 1} maxLength={el.maxLength} value={live.values[el.id] ?? ""} onChange={(e) => live.set(el.id, e.target.value)} disabled={live.busy} aria-label={el.placeholder ?? "Input"} />
      ) : (
        <textarea className="ac-input" style={style} placeholder={el.placeholder} rows={el.isMultiline ? 2 : 1} disabled aria-label={el.placeholder ?? "Input"} />
      );
    case "ActionSet":
      return <Actions actions={el.actions} style={style} />;
    default:
      return null;
  }
}

/**
 * One Adaptive Card as Teams shows it. Without `onAction`, buttons that only work in Teams are shown, not active; with it,
 * an Action.Execute button calls `onAction({ verb, title, data })`, its data merged with what was typed in the inputs.
 */
export default function AdaptiveCard({ card, onAction = null, busy = false }) {
  const [values, setValues] = useState({});
  if (!card?.body) return null;
  const live = onAction ? { busy, values, set: (id, value) => setValues((v) => ({ ...v, [id]: value })), press: (a) => onAction({ verb: a.verb, title: a.title, data: { ...(a.data ?? {}), ...values } }) } : null;
  return (
    <Live.Provider value={live}>
      <div className="ac-card">
        <Items items={card.body} />
        <Actions actions={card.actions} style={{ marginTop: 16 }} />
      </div>
    </Live.Provider>
  );
}
