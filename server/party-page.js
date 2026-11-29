// The page a customer, partner or supplier opens from the link in a request (email, WhatsApp, SMS) to say where it
// stands, without signing in (GET /api/public/party/:token). Server-rendered and self-contained: nothing is loaded from
// anywhere else, one inline style and one inline script run under the response's nonce, and every value is escaped.
// The form posts JSON { status, eta?, note? } to `postUrl`.

const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const text = (value, max = 300) =>
  (typeof value === "string" || typeof value === "number" ? String(value) : "")
    .replace(/[\u0000-\u001f\u007f]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
// A logo is the app's own file (a same-origin path) or an inline image; anything else shows the organisation's initials.
const LOCAL = /^\/(?![/\\])[^\s"'<>\\]*$/;
const INLINE = /^data:image\/(?:png|jpeg|gif|webp|svg\+xml);base64,[A-Za-z0-9+/]+={0,2}$/;
const logoOf = (value) => (typeof value === "string" && value.length <= 400_000 && (LOCAL.test(value) || INLINE.test(value)) ? value : null);
const STATUS = { requested: "Waiting for your update", acknowledged: "Acknowledged", "in-progress": "In progress", overdue: "Overdue", done: "Done", declined: "Declined", cancelled: "Withdrawn" };

function initials(name) {
  const words = text(name, 120)
    .replace(/\([^)]*\)/g, " ")
    .split(/[\s-]+/)
    .filter((w) => /^[A-Za-z0-9]/.test(w) && !/^(of|and|for|the|&)$/i.test(w));
  return ((words[0]?.[0] ?? "") + (words[1]?.[0] ?? "")).toUpperCase() || "•";
}

function zoneOf(timeZone) {
  try {
    new Intl.DateTimeFormat("en-GB", { timeZone });
    return timeZone;
  } catch {
    return "UTC";
  }
}

/** "Thu 28 Nov, 14:00", in the organisation's time zone; "" for a missing or broken date. */
function when(iso, timeZone) {
  const ms = Date.parse(iso ?? "");
  if (!Number.isFinite(ms)) return "";
  const at = new Date(ms);
  const day = new Intl.DateTimeFormat("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone }).format(at);
  const time = new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone }).format(at);
  return `${day}, ${time}`;
}

/** "in 2 h", "3 h ago": how far a time is from now. */
function relative(iso, now = Date.now()) {
  const min = Math.round((Date.parse(iso) - now) / 60_000);
  const a = Math.abs(min);
  const span = a < 1 ? "a moment" : a < 60 ? `${a} min` : a < 48 * 60 ? `${Math.round(a / 60)} h` : `${Math.round(a / 1440)} days`;
  return min >= 0 ? `in ${span}` : `${span} ago`;
}

const ICON = {
  check: '<path d="M20 6 9 17l-5-5"/>',
  progress: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  blocked: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  lock: '<rect x="4" y="11" width="16" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>',
  done: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
};
const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${ICON[name]}</svg>`;

/**
 * The party's update page as a complete HTML document.
 * `expired`: the link no longer works (no form); `done`: the commitment is already done (a form only on request).
 */
export function partyPage({ nonce, organisation = {}, party = {}, case: kase = {}, commitment = {}, timeZone = "Asia/Qatar", expired = false, done = false, postUrl = "" } = {}) {
  const tz = zoneOf(text(timeZone, 64) || "Asia/Qatar");
  const zone = `${tz.split("/").pop().replace(/_/g, " ")} time`;
  const org = text(organisation.name, 120) || "Our team";
  const logo = logoOf(organisation.logo);
  const who = text(party.name, 120);
  const partyOrg = text(party.org, 120);
  const first = who.replace(/^(Eng\.|Dr\.|Mr\.?|Mrs\.?|Ms\.?)\s+/i, "").split(/\s+/)[0] ?? "";
  const what = text(commitment.what, 500) || "An update on the work";
  const ref = text(commitment.ref, 24);
  const caseId = text(kase.id, 40);
  const caseTitle = text(kase.title, 200);
  const dueAt = commitment.dueAt && Number.isFinite(Date.parse(commitment.dueAt)) ? commitment.dueAt : null;
  const status = text(commitment.status, 24);
  const withdrawn = status === "cancelled" || status === "declined";
  const late = Boolean(dueAt && !done && !withdrawn && !expired && Date.parse(dueAt) < Date.now());
  const state = expired || withdrawn ? "is-expired" : done || status === "done" ? "is-done" : "is-open";
  const statusLabel = expired ? "Link expired" : done ? STATUS.done : (STATUS[status] ?? STATUS.requested);
  const due = dueAt ? when(dueAt, tz) : "";
  const post = LOCAL.test(postUrl ?? "") ? postUrl : "";
  const n = escape(nonce);

  return `<!doctype html>
<html lang="en" dir="ltr">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex, nofollow">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="light">
<meta name="theme-color" content="#f2f4fb">
<link rel="icon" href="data:,">
<title>${escape(ref ? `Ref ${ref} · ` : "")}Update for ${escape(org)}</title>
<style nonce="${n}">
*{box-sizing:border-box}
html{-webkit-text-size-adjust:100%}
body{margin:0;min-height:100vh;background:radial-gradient(640px 420px at -10% -6%,rgb(47 123 255/.13),transparent 62%),radial-gradient(700px 460px at 110% -8%,rgb(138 77 242/.15),transparent 62%),radial-gradient(900px 520px at 50% 112%,rgb(31 200 232/.11),transparent 64%),#f2f4fb;color:#0e1330;font:15px/1.5 "Segoe UI Variable Text","Segoe UI",system-ui,-apple-system,"Helvetica Neue",Roboto,Arial,sans-serif}
.page{width:100%;max-width:560px;margin:0 auto;padding:max(20px,env(safe-area-inset-top)) 16px max(28px,env(safe-area-inset-bottom))}
.brand{display:flex;align-items:center;gap:12px;margin:4px 2px 18px}
.logo{display:grid;flex:none;place-items:center;width:42px;height:42px;overflow:hidden;border-radius:12px;background:#fff;box-shadow:inset 0 0 0 1px #e3e7f4,0 1px 2px rgb(14 19 48/.06)}
.logo img{width:80%;height:80%;object-fit:contain}
.logo span{color:#3d2fd6;font-weight:750;font-size:15px;letter-spacing:.02em}
.brand b{display:block;font-size:16px;font-weight:650;letter-spacing:-.01em}
.brand small{display:flex;align-items:center;gap:5px;color:#636b8c;font-size:12.5px}
.card{margin:0 0 14px;padding:20px 18px;border:1px solid #e3e7f4;border-radius:18px;background:#fff;box-shadow:0 1px 2px rgb(14 19 48/.05),0 10px 28px -18px rgb(61 47 214/.3)}
.eyebrow{margin:0 0 8px;color:#3d2fd6;font-size:11px;font-weight:700;letter-spacing:.12em;text-transform:uppercase}
h1{margin:0;font-size:22px;line-height:1.25;font-weight:700;letter-spacing:-.02em;text-wrap:balance}
.for{margin:10px 0 0;color:#39405e;font-size:14px}
.facts{display:grid;gap:10px;margin:16px 0 0;padding:14px 0 0;border-top:1px solid #eef1f9}
.facts div{display:grid;grid-template-columns:92px 1fr;gap:12px;align-items:baseline}
dt{color:#636b8c;font-size:13px}
dd{margin:0;font-size:14.5px;font-weight:600}
dd small{display:block;color:#636b8c;font-size:12.5px;font-weight:500}
.late dd{color:#be123c}
.mono{font-family:ui-monospace,"Cascadia Mono",Consolas,monospace;letter-spacing:.06em}
.pill{display:inline-block;padding:1px 10px;border:1px solid #bfdbfe;border-radius:999px;background:#eff6ff;color:#1d4ed8;font-size:12.5px;font-weight:650}
.pill.is-late{border-color:#fecdd3;background:#fff1f2;color:#be123c}
.pill.is-done{border-color:#a7f3d0;background:#ecfdf5;color:#047857}
.pill.is-muted{border-color:#e3e7f4;background:#f7f8fe;color:#636b8c}
h2{margin:0 0 12px;font-size:17px;font-weight:650;letter-spacing:-.01em}
fieldset{margin:0 0 16px;padding:0;border:0}
legend{margin:0 0 10px;padding:0;font-size:17px;font-weight:650;letter-spacing:-.01em}
.choices{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.choice{position:relative;display:block;margin:0}
.choice input{position:absolute;opacity:0;pointer-events:none}
.choice span{display:flex;flex-direction:column;align-items:center;gap:6px;padding:14px 6px 12px;border:1.5px solid #e3e7f4;border-radius:14px;background:#fff;color:#39405e;font-size:14px;font-weight:650;text-align:center;cursor:pointer;transition:border-color .16s,background-color .16s,color .16s}
.choice svg{color:#8a91b0}
.choice input:checked+span{border-color:#4b3bef;background:#ecebfe;color:#3d2fd6}
.choice input:checked+span svg{color:#4b3bef}
.choice.ok input:checked+span{border-color:#10b981;background:#ecfdf5;color:#047857}
.choice.ok input:checked+span svg{color:#047857}
.choice.bad input:checked+span{border-color:#e11d48;background:#fff1f2;color:#be123c}
.choice.bad input:checked+span svg{color:#be123c}
.choice input:focus-visible+span{box-shadow:0 0 0 3px rgb(75 59 239/.26)}
.field{display:block;margin:0 0 14px}
.field>span{display:block;margin:0 0 6px;color:#39405e;font-size:13.5px;font-weight:650}
.field em{color:#636b8c;font-style:normal;font-weight:400}
.field small{display:block;margin-top:5px;color:#636b8c;font-size:12px}
input[type=datetime-local],textarea{width:100%;min-height:46px;padding:11px 13px;border:1px solid #cdd3e6;border-radius:12px;background:#fff;color:#0e1330;font:inherit;font-size:16px;outline:none;transition:border-color .16s,box-shadow .16s}
textarea{min-height:92px;resize:vertical;line-height:1.45}
input:focus,textarea:focus{border-color:#4b3bef;box-shadow:0 0 0 3px rgb(75 59 239/.22)}
[hidden]{display:none!important}
.error{min-height:20px;margin:0 0 10px;color:#be123c;font-size:14px}
button{display:flex;align-items:center;justify-content:center;gap:8px;width:100%;min-height:50px;padding:13px 16px;border:0;border-radius:14px;background:linear-gradient(135deg,#4b3bef 0%,#6a40f0 58%,#8a4df2 100%);box-shadow:inset 0 1px 0 rgb(255 255 255/.28),0 10px 24px -12px rgb(75 59 239/.65);color:#fff;font:inherit;font-size:16.5px;font-weight:650;cursor:pointer}
button:disabled{opacity:.6;cursor:default}
button:focus-visible{outline:none;box-shadow:0 0 0 3px rgb(75 59 239/.35)}
button.quiet{min-height:44px;margin-top:14px;border:1px solid #e3e7f4;background:#fff;box-shadow:none;color:#3d2fd6;font-size:15px}
.note{display:flex;gap:10px;margin:14px 0 0;color:#636b8c;font-size:12.5px;line-height:1.45}
.note svg{flex:none;margin-top:1px}
.state{display:none;text-align:center}
.state .mark{display:grid;place-items:center;width:58px;height:58px;margin:4px auto 14px;border-radius:50%}
.state.sent .mark,.state.done .mark{background:#ecfdf5;color:#047857}
.state.expired .mark{background:#fffbeb;color:#b45309}
.state h2{font-size:20px}
.state p{margin:0 auto 8px;max-width:400px;color:#39405e;font-size:14.5px}
.state .summary{color:#0e1330;font-weight:600}
.is-sent .form,.is-sent .state.done,.is-done .form,.is-expired .form{display:none}
.is-sent .state.sent,.is-done .state.done,.is-expired .state.expired{display:block}
.is-done.editing .form{display:block}
.is-done.editing .state.done{display:none}
.foot{margin:18px 4px 0;color:#8a91b0;font-size:12px;text-align:center}
@media (min-width:600px){.page{padding-top:48px}.card{padding:24px 24px}h1{font-size:24px}}
@media (prefers-reduced-motion:reduce){*{transition:none!important}}
</style>
</head>
<body>
<main class="page ${state}" id="page">
<header class="brand">
<span class="logo">${logo ? `<img src="${escape(logo)}" alt="">` : `<span>${escape(initials(org))}</span>`}</span>
<span><b>${escape(org)}</b><small>${icon("lock", 13)} A secure page for this request only</small></span>
</header>
<section class="card" aria-labelledby="ask">
<p class="eyebrow">${expired ? "Update link" : done || status === "done" ? "Update received" : "Update requested"}</p>
<h1 id="ask">${escape(what)}</h1>
${who || caseTitle ? `<p class="for">${who ? `For ${escape(who)}${partyOrg ? `, ${escape(partyOrg)}` : ""}` : ""}${who && caseTitle ? " · " : ""}${caseTitle ? `${escape(caseTitle)}` : ""}</p>` : ""}
<dl class="facts">
${due ? `<div${late ? ' class="late"' : ""}><dt>${late || (expired && Date.parse(dueAt) < Date.now()) ? "Was due" : "Needed by"}</dt><dd>${escape(due)}<small>${escape(zone)} · ${escape(relative(dueAt))}</small></dd></div>` : ""}
${ref ? `<div><dt>Reference</dt><dd><span class="mono">${escape(ref)}</span>${caseId ? `<small>Case ${escape(caseId)}</small>` : ""}</dd></div>` : ""}
<div><dt>Status</dt><dd><span class="pill${expired || withdrawn ? " is-muted" : done || status === "done" ? " is-done" : late ? " is-late" : ""}">${escape(late && status !== "done" ? "Overdue" : statusLabel)}</span></dd></div>
</dl>
</section>
<form class="card form" id="form" data-post="${escape(post)}" novalidate>
<fieldset>
<legend>Where does it stand?</legend>
<div class="choices">
<label class="choice ok"><input type="radio" name="status" value="done"><span>${icon("check", 20)}Done</span></label>
<label class="choice"><input type="radio" name="status" value="in-progress"><span>${icon("progress", 20)}In progress</span></label>
<label class="choice bad"><input type="radio" name="status" value="blocked"><span>${icon("blocked", 20)}Held up</span></label>
</div>
</fieldset>
<label class="field" id="eta-field" hidden><span>When will it be done? <em>(optional)</em></span><input type="datetime-local" name="eta" id="eta"><small>In your phone's local time.</small></label>
<label class="field"><span id="note-label">Anything we should know? <em>(optional)</em></span><textarea name="note" id="note" maxlength="1000" placeholder="Crew B arrives at 18:30."></textarea></label>
<p class="error" id="error" role="alert"></p>
<button type="submit" id="send">Send the update</button>
<p class="note">${icon("lock", 14)}<span>Your update goes straight to the ${escape(org)} team on this request${ref ? ` (Ref ${escape(ref)})` : ""}. No sign-in or app needed.</span></p>
</form>
<section class="card state sent" aria-live="polite">
<span class="mark">${icon("done", 30)}</span>
<h2 id="thanks">${escape(first ? `Thank you, ${first}` : "Thank you")}</h2>
<p class="summary" id="sent-summary"></p>
<p>The ${escape(org)} team has your update on this request. If anything changes, open this link again.</p>
</section>
<section class="card state done">
<span class="mark">${icon("done", 30)}</span>
<h2>This is done, thank you</h2>
<p>The ${escape(org)} team has it marked as done. If something changed since, send another update.</p>
<button type="button" class="quiet" id="again">Send another update</button>
</section>
<section class="card state expired">
<span class="mark">${icon("clock", 30)}</span>
<h2>${withdrawn && !expired ? "This request was withdrawn" : "This link has expired"}</h2>
<p>${withdrawn && !expired ? `The ${escape(org)} team no longer needs an update on it.` : `To give an update, reply to the message you received${ref ? ` and quote Ref ${escape(ref)}` : ""}, or ask the ${escape(org)} team for a new link.`}</p>
</section>
<p class="foot">${escape(org)}${ref ? ` · Ref ${escape(ref)}` : ""}</p>
</main>
<script nonce="${n}">
(function () {
  var page = document.getElementById("page");
  var form = document.getElementById("form");
  var error = document.getElementById("error");
  var send = document.getElementById("send");
  var eta = document.getElementById("eta");
  var etaField = document.getElementById("eta-field");
  var noteLabel = document.getElementById("note-label");
  var url = form.getAttribute("data-post");
  var LABEL = { done: "Done", "in-progress": "In progress", blocked: "Held up" };
  function picked() { var s = form.querySelector("input[name=status]:checked"); return s ? s.value : ""; }
  function sync() {
    var v = picked();
    etaField.hidden = !v || v === "done";
    noteLabel.innerHTML = v === "blocked" ? "What is holding it up? <em>(optional)</em>" : "Anything we should know? <em>(optional)</em>";
  }
  form.addEventListener("change", sync);
  sync();
  var again = document.getElementById("again");
  if (again) again.addEventListener("click", function () { page.classList.add("editing"); var first = form.querySelector("input[name=status]"); if (first) first.focus(); });
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    error.textContent = "";
    var v = picked();
    if (!v) { error.textContent = "Choose where it stands: done, in progress or held up."; return; }
    if (!url) { error.textContent = "This page cannot send updates. Reply to the message you received instead."; return; }
    var body = { status: v };
    if (v !== "done" && eta.value) { var d = new Date(eta.value); if (!isNaN(d.getTime())) body.eta = d.toISOString(); }
    var note = form.note.value.replace(/\\s+/g, " ").trim();
    if (note) body.note = note.slice(0, 1000);
    send.disabled = true;
    send.textContent = "Sending…";
    fetch(url, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, status: r.status, body: j }; }); })
      .then(function (res) {
        if (res.ok) {
          var line = LABEL[v] || v;
          if (body.eta) line += " · expected " + new Date(body.eta).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
          document.getElementById("sent-summary").textContent = line;
          page.className = "page is-sent";
          window.scrollTo(0, 0);
          return;
        }
        if (res.status === 410 || res.status === 404 || (res.body && res.body.expired)) { page.className = "page is-expired"; window.scrollTo(0, 0); return; }
        error.textContent = (res.body && res.body.error) || (res.status === 429 ? "Too many updates in a short time: please wait a minute and try again." : "That did not go through: please try again.");
      })
      .catch(function () { error.textContent = "No connection right now: please try again."; })
      .then(function () { send.disabled = false; send.textContent = "Send the update"; });
  });
})();
</script>
</body>
</html>`;
}
