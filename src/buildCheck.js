// Which UI build this tab runs, and whether the server now serves a newer one. A console left open while a new version is
// deployed (a booth kiosk, a presenter's tab) would otherwise go on drawing the old pages with the new data: the next page
// change or edition switch loads the new build instead, on the page that was asked for. In development (no hashed
// entry script) nothing is checked.
const OWN = document.querySelector('script[type="module"][src*="/assets/index-"]')?.getAttribute("src") ?? null;
const EVERY_MS = 120_000;
let stale = false;

async function check() {
  if (!OWN || stale) return;
  try {
    const r = await fetch("/api/build", { cache: "no-store", headers: { Accept: "application/json" } });
    const body = r.ok ? await r.json() : null;
    if (body?.build && body.build !== OWN) stale = true;
  } catch {
    // Offline or restarting: asked again later.
  }
}

/** Starts watching (every two minutes and when the tab comes back into focus); returns the stop function. */
export function watchBuild() {
  if (!OWN) return () => {};
  check();
  const timer = setInterval(check, EVERY_MS);
  window.addEventListener("focus", check);
  return () => {
    clearInterval(timer);
    window.removeEventListener("focus", check);
  };
}

/** Asks again now (after the live connection came back: a deploy restarts the server). */
export const checkBuild = check;

/** Whether a newer build is being served. */
export const staleBuild = () => stale;

/** Loads the new build on the page asked for (the app opens ?view=…&section=… once it has loaded). */
export function reloadInto(view = null, section = null) {
  const params = new URLSearchParams();
  if (view) params.set("view", view);
  if (view && section) params.set("section", section);
  const query = params.toString();
  window.location.assign(`${window.location.pathname}${query ? `?${query}` : ""}`);
}

// A page of an older build that is no longer on the server (the app was updated while this tab was open): load the new
// build, at most once a minute so a real fault shows instead of a reload loop.
window.addEventListener("vite:preloadError", (event) => {
  const last = Number(sessionStorage.getItem("app-build-reload") ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("app-build-reload", String(Date.now()));
  event.preventDefault();
  window.location.reload();
});
