import { LogOut, RefreshCw, ShieldAlert, UserRoundX } from "lucide-react";
import { accessStore } from "./accessStore.js";
import "./noAccess.css";

/**
 * Signed in with Microsoft Entra ID, but no role here yet (neither theirs nor a group's): the console says so and how to
 * get one, instead of opening pages whose data the server would refuse. An administrator previewing such a colleague
 * (View as) can go back to their own view from here.
 */
export default function NoAccess({ me, productName = "the console", organisationName = "" }) {
  const name = me?.identity?.name ?? "You";
  const account = me?.identity?.upn ?? me?.identity?.signedInAs ?? null;
  const anonymous = me?.identity?.kind === "anonymous";
  return (
    <main className="noaccess" id="main">
      <section className="noaccess-card" aria-labelledby="noaccess-title">
        <span className="noaccess-mark" aria-hidden="true">
          {anonymous ? <ShieldAlert size={26} /> : <UserRoundX size={26} />}
        </span>
        <h1 id="noaccess-title">{anonymous ? "Sign in to continue" : me?.viewAs ? `${name} has no role here yet` : "You don't have access yet"}</h1>
        {anonymous ? (
          <p>{productName} needs your Microsoft Entra ID account.</p>
        ) : (
          <p>
            {me?.viewAs ? `${name}` : "You're"} signed in{account ? ` as ${account}` : ""}, but no role in {productName}
            {organisationName ? ` for ${organisationName}` : ""} is assigned to {me?.viewAs ? "them" : "you"} or to a group {me?.viewAs ? "they belong" : "you belong"} to. An administrator assigns roles in Access management; once one is assigned, this page opens the console by itself.
          </p>
        )}
        <div className="noaccess-actions">
          {me?.viewAs ? (
            <button type="button" className="btn-primary" onClick={() => accessStore.viewAs(null)}>
              Stop viewing as {name}
            </button>
          ) : (
            <button type="button" className="btn-primary" onClick={() => accessStore.refresh()}>
              <RefreshCw size={15} aria-hidden="true" /> Check again
            </button>
          )}
          {me?.signOutUrl && (
            <a className="btn-secondary" href={me.signOutUrl}>
              <LogOut size={15} aria-hidden="true" /> Sign out
            </a>
          )}
          {me?.signInUrl && (
            <a className="btn-primary" href={me.signInUrl}>
              Sign in
            </a>
          )}
        </div>
      </section>
    </main>
  );
}
