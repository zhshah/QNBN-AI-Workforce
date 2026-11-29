/**
 * Opening Live Operations on something ("segment:LUS-WB-02", "site:CO-WB", "network"), from a map in an answer: the
 * target is kept for the page if it is about to open, and told to it if it is open already (it then clears the key).
 */
export const LIVEOPS_FOCUS = "liveops.focus";
export const LIVEOPS_EVENT = "liveops:focus";

export function focusLiveOps(target, navigate) {
  sessionStorage.setItem(LIVEOPS_FOCUS, target);
  navigate?.("network");
  window.dispatchEvent(new CustomEvent(LIVEOPS_EVENT, { detail: target }));
}
