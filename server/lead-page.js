// The page a booth visitor's phone opens from the QR code (/lead): a short form, no sign-in, nothing loaded from anywhere
// else (one inline style and one inline script, allowed by the page's own nonce). It posts to /api/public/leads.
const escape = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

const LOGO = `<svg width="22" height="22" viewBox="0 0 23 23" aria-hidden="true"><path fill="#f25022" d="M1 1h10v10H1z"/><path fill="#7fba00" d="M12 1h10v10H12z"/><path fill="#00a4ef" d="M1 12h10v10H1z"/><path fill="#ffb900" d="M12 12h10v10H12z"/></svg>`;

/** The page, with the nonce its script and style run under and the interests a visitor may tick. */
export function leadPage({ nonce, interests }) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover">
<meta name="robots" content="noindex">
<meta name="theme-color" content="#071a36">
<link rel="icon" href="data:,">
<title>See the AI Workforce for your business · Microsoft</title>
<style nonce="${nonce}">
*{box-sizing:border-box}
html,body{margin:0;background:#071a36;color:#e9f1ff;font-family:"Segoe UI",system-ui,-apple-system,Roboto,Arial,sans-serif;-webkit-text-size-adjust:100%}
.hero{padding:max(22px,env(safe-area-inset-top)) 22px 26px;background:radial-gradient(120% 90% at 85% 0%,#1d5fd1 0%,#0b2a5c 45%,#071a36 80%)}
.brand{display:flex;align-items:center;gap:9px;font-size:15px;font-weight:600;color:#fff}
.brand small{margin-left:auto;padding:3px 9px;border:1px solid rgba(127,211,255,.45);border-radius:999px;color:#9fdcff;font-size:11px;font-weight:600;letter-spacing:.06em;text-transform:uppercase}
h1{margin:22px 0 8px;font-size:27px;line-height:1.18;font-weight:700;letter-spacing:-.01em}
h1 span{background:linear-gradient(90deg,#7fd3ff,#b7a6ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.lead{margin:0;color:#c3d6f5;font-size:15px;line-height:1.5}
main{padding:20px 20px max(28px,env(safe-area-inset-bottom));max-width:560px;margin:0 auto}
label{display:block;margin:0 0 14px}
label>span{display:block;margin:0 0 6px;color:#a9c0e4;font-size:13px;font-weight:600}
label>span em{color:#6f88ad;font-style:normal;font-weight:400}
input[type=text],input[type=email],input[type=tel],textarea{width:100%;padding:13px 14px;border:1px solid #2a4a7a;border-radius:12px;background:#0d2447;color:#fff;font:inherit;font-size:16px;outline:none}
input:focus,textarea:focus{border-color:#52b6ff;box-shadow:0 0 0 3px rgba(82,182,255,.22)}
textarea{min-height:76px;resize:vertical}
.invalid input,.invalid textarea{border-color:#ff6b81}
fieldset{margin:6px 0 16px;padding:0;border:0}
legend{margin:0 0 8px;color:#a9c0e4;font-size:13px;font-weight:600}
.opt{color:#6f88ad;font-style:normal;font-weight:400}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{position:relative;margin:0}
.chip input{position:absolute;opacity:0;pointer-events:none}
.chip span{display:inline-block;padding:9px 13px;border:1px solid #2a4a7a;border-radius:999px;background:#0d2447;color:#cfe0fb;font-size:14px;line-height:1.2}
.chip input:checked+span{border-color:#52b6ff;background:#123f78;color:#fff}
.chip input:focus-visible+span{box-shadow:0 0 0 3px rgba(82,182,255,.35)}
.consent{display:flex;gap:10px;align-items:flex-start;margin:4px 0 18px;color:#c3d6f5;font-size:13.5px;line-height:1.45}
.consent input{flex:none;width:22px;height:22px;margin:1px 0 0;accent-color:#2f8cff}
.consent a{color:#7fd3ff}
.trap{position:absolute;left:-10000px;width:1px;height:1px;overflow:hidden}
button{width:100%;padding:15px;border:0;border-radius:14px;background:linear-gradient(90deg,#1f7bff,#7a5cff);color:#fff;font:inherit;font-size:17px;font-weight:700;cursor:pointer}
button:disabled{opacity:.6}
.error{min-height:20px;margin:0 0 12px;color:#ff8fa0;font-size:14px}
.done{display:none;padding:34px 22px;text-align:center}
.done .tick{display:grid;place-items:center;width:64px;height:64px;margin:0 auto 18px;border-radius:50%;background:rgba(61,255,154,.14);color:#3dff9a;font-size:34px}
.done h2{margin:0 0 10px;font-size:24px}
.done p{margin:0 auto 10px;max-width:420px;color:#c3d6f5;font-size:15px;line-height:1.5}
.sent .form{display:none}.sent .done{display:block}
.foot{margin-top:18px;color:#6f88ad;font-size:12px;line-height:1.5;text-align:center}
</style>
</head>
<body>
<header class="hero">
<div class="brand">${LOGO} Microsoft <small>MWC Doha</small></div>
<h1>An AI workforce <span>for your business</span></h1>
<p class="lead">You just saw AI agents and people deliver real work end to end. Leave your details and we will set up a demo built around your organisation.</p>
</header>
<main id="page">
<form class="form" id="form" novalidate>
<label data-field="name"><span>Full name</span><input type="text" name="name" autocomplete="name" maxlength="80" required></label>
<label data-field="title"><span>Job title</span><input type="text" name="title" autocomplete="organization-title" maxlength="80" required></label>
<label data-field="company"><span>Company</span><input type="text" name="company" autocomplete="organization" maxlength="100" required></label>
<label data-field="email"><span>Work email</span><input type="email" name="email" autocomplete="email" inputmode="email" maxlength="120" required></label>
<label data-field="mobile"><span>Mobile <em>(optional, with country code)</em></span><input type="tel" name="mobile" autocomplete="tel" inputmode="tel" maxlength="24" placeholder="+974"></label>
<fieldset><legend>What would you like to see? <em class="opt">(optional)</em></legend><div class="chips">
${interests.map(([key, label]) => `<label class="chip"><input type="checkbox" name="interests" value="${escape(key)}"><span>${escape(label)}</span></label>`).join("\n")}
</div></fieldset>
<label data-field="note"><span>Anything we should know? <em>(optional)</em></span><textarea name="note" maxlength="500"></textarea></label>
<div class="trap" aria-hidden="true"><label>Website<input type="text" name="website" tabindex="-1" autocomplete="off"></label></div>
<label class="consent" data-field="consent"><input type="checkbox" name="consent"><span>Microsoft may contact me about a demo and follow up on this conversation. See the <a href="https://go.microsoft.com/fwlink/?LinkId=521839" target="_blank" rel="noopener noreferrer">Microsoft Privacy Statement</a>.</span></label>
<p class="error" id="error" role="alert"></p>
<button type="submit" id="send">Send my details</button>
<p class="foot">Your details go only to the Microsoft team at this stand, to arrange your demo.</p>
</form>
<section class="done" aria-live="polite"><div class="tick" aria-hidden="true">&#10003;</div><h2 id="thanks">Thank you!</h2><p>We have your details and will be in touch to set up your demo.</p><p>Enjoy the rest of MWC Doha.</p></section>
</main>
<script nonce="${nonce}">
(function () {
  var form = document.getElementById("form");
  var error = document.getElementById("error");
  var send = document.getElementById("send");
  var source = /[?&]src=qr\\b/.test(location.search) ? "qr" : "link";
  form.addEventListener("submit", function (e) {
    e.preventDefault();
    error.textContent = "";
    Array.prototype.forEach.call(form.querySelectorAll(".invalid"), function (el) { el.classList.remove("invalid"); });
    var data = new FormData(form);
    var body = { name: data.get("name"), title: data.get("title"), company: data.get("company"), email: data.get("email"), mobile: data.get("mobile"), note: data.get("note"), interests: data.getAll("interests"), consent: form.consent.checked, website: data.get("website"), source: source };
    send.disabled = true;
    send.textContent = "Sending…";
    fetch("/api/public/leads", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), credentials: "same-origin" })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { ok: r.ok, body: j }; }); })
      .then(function (res) {
        if (res.ok) {
          document.getElementById("thanks").textContent = "Thank you, " + (res.body.first || "") + "!";
          document.getElementById("page").classList.add("sent");
          window.scrollTo(0, 0);
          return;
        }
        error.textContent = res.body.error || "That did not work: please try again.";
        var field = res.body.field && form.querySelector('[data-field="' + res.body.field + '"]');
        if (field) { field.classList.add("invalid"); var input = field.querySelector("input,textarea"); if (input) input.focus(); }
      })
      .catch(function () { error.textContent = "No connection right now: please try again."; })
      .then(function () { send.disabled = false; send.textContent = "Send my details"; });
  });
})();
</script>
</body>
</html>`;
}
