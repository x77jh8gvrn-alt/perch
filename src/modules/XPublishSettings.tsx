import { useEffect, useState } from "react";
import { KeyRound, Trash2 } from "lucide-react";
import { Notice, errorMessage } from "../components/ui";
import { useXPublish } from "../lib/hooks";
import { X_PUBLISH_CHANGED_EVENT, isTauri, secretDelete, secretSet, setXPublishEnabled, type XSecret } from "../lib/storage";

type Method = "oauth1" | "bearer";

const FIELDS: Record<Method, [XSecret, string][]> = {
  oauth1: [
    ["x_api_key", "API Key"],
    ["x_api_secret", "API Secret"],
    ["x_access_token", "Access Token"],
    ["x_access_secret", "Access Token Secret"],
  ],
  bearer: [["x_bearer", "OAuth 2.0 user access token"]],
};

const changed = () => window.dispatchEvent(new Event(X_PUBLISH_CHANGED_EVENT));

/** Opt-in switch and credentials for posting through the user's own X API app. */
export function XPublishSettings() {
  const x = useXPublish();
  const [method, setMethod] = useState<Method>("oauth1");
  const [values, setValues] = useState<Partial<Record<XSecret, string>>>({});
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const fields = FIELDS[method];
  const typed = fields.filter(([n]) => values[n]?.trim());

  useEffect(() => {
    if (x.auth === "bearer") setMethod("bearer");
  }, [x.auth]);

  const run = async (work: () => Promise<string>) => {
    setBusy(true);
    setMsg(null);
    try {
      setMsg({ tone: "ok", text: await work() });
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    } finally {
      setBusy(false);
      changed();
    }
  };

  const save = () =>
    run(async () => {
      for (const [n] of typed) await secretSet(n, (values[n] as string).trim());
      setValues({});
      return isTauri() ? "Saved to the macOS Keychain." : "Kept in memory for this browser preview only.";
    });

  const clear = () =>
    run(async () => {
      for (const n of x.saved) await secretDelete(n);
      setValues({});
      return "X credentials removed.";
    });

  return (
    <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--border)" }} id="x-publishing">
      <div className="flex items-center justify-between gap-3">
        <span className="label mb-0">Direct X Publishing (Optional)</span>
        <button
          type="button"
          role="switch"
          aria-checked={x.enabled}
          aria-label="Direct X Publishing"
          className="switch"
          disabled={busy}
          onClick={() => void setXPublishEnabled(!x.enabled).then(() => setMsg(null), (e: unknown) => setMsg({ tone: "bad", text: errorMessage(e) }))}
        />
      </div>
      <p className="muted mt-1 text-[12px]">
        Off by default. Notegami never posts unless you turn this on, click <strong>Publish directly to X</strong> on a draft, and confirm. Nothing is posted on a schedule. Copy &amp; Open X Composer works without it.
      </p>
      {x.enabled && (
        <div className="mt-3">
          <p className="mb-2 text-[12.5px]" style={{ color: x.ready ? "var(--ok)" : "var(--warn)" }}>
            {x.ready ? "Ready. Uses your " + (x.auth === "oauth1" ? "OAuth 1.0a keys." : "OAuth 2.0 user token.") : "Add your credentials to show the publish button."}
          </p>
          <div className="mb-2 flex flex-wrap gap-2">
            <button className={"chip " + (method === "oauth1" ? "chip-active" : "")} onClick={() => setMethod("oauth1")}>OAuth 1.0a keys</button>
            <button className={"chip " + (method === "bearer" ? "chip-active" : "")} onClick={() => setMethod("bearer")}>OAuth 2.0 user token</button>
          </div>
          <form className="px-fields" onSubmit={(e) => { e.preventDefault(); if (typed.length) void save(); }}>
            {fields.map(([n, label]) => (
              <label key={n}>
                <span className="label">{label} {x.saved.includes(n) ? "(saved)" : "(not set)"}</span>
                <input className="input" type="password" autoComplete="off" placeholder={x.saved.includes(n) ? "Paste to replace" : "Paste"} value={values[n] ?? ""} onChange={(e) => setValues({ ...values, [n]: e.target.value })} />
              </label>
            ))}
            <div className="flex flex-wrap gap-2">
              <button className="btn btn-primary" disabled={busy || typed.length === 0}><KeyRound size={14} /> Save</button>
              <button type="button" className="btn btn-danger" disabled={busy || x.saved.length === 0} onClick={() => void clear()}><Trash2 size={14} /> Remove all</button>
            </div>
          </form>
          <p className="muted mt-2 text-[12px]">
            {method === "oauth1"
              ? "From your own app in the X Developer Portal. Set the app to Read and Write first, then create the access token. "
              : "Needs the tweet.write scope, and usually expires after about 2 hours. An app-only bearer token cannot post. "}
            X may charge your developer account for each post. Credentials are stored in the macOS Keychain and never in the database, backups, or browser storage.
          </p>
        </div>
      )}
      {msg && <div className="mt-2"><Notice tone={msg.tone}>{msg.text}</Notice></div>}
    </div>
  );
}
