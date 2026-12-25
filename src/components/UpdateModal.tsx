import { useEffect, useState } from "react";
import { ArrowDownCircle, CheckCircle2, ChevronDown, RotateCw, ShieldCheck, X } from "lucide-react";
import { useUpdaterState } from "../lib/useUpdater";
import {
  DATA_SAFETY_TEXT,
  dismissUpdateModal,
  normalizeVersion,
  runUpdateInstall,
} from "../lib/updater";

/**
 * Small update prompt shown when a newer Perch release is found (launch, focus,
 * periodic checks, the notification click, or a manual "Check for Updates").
 */
export function UpdateModal() {
  const updater = useUpdaterState();
  const [notesOpen, setNotesOpen] = useState(false);
  const busy = updater.phase === "downloading" || updater.phase === "installing";
  const failed = updater.phase === "error" && Boolean(updater.availableVersion);

  useEffect(() => {
    if (!updater.modalOpen || busy) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") dismissUpdateModal();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [updater.modalOpen, busy]);

  if (!updater.modalOpen || !updater.availableVersion) return null;

  const next = normalizeVersion(updater.availableVersion);
  const current = normalizeVersion(updater.currentVersion);
  const notes = updater.notes?.trim();
  const percent = updater.progress;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-start justify-center px-4 pt-[14vh]"
      style={{ background: "color-mix(in srgb, var(--bg) 55%, transparent)", backdropFilter: "blur(6px)" }}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !busy) dismissUpdateModal();
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="perch-update-title"
        className="w-full max-w-[400px] overflow-hidden rounded-2xl border"
        style={{
          background: "var(--elevated)",
          borderColor: "var(--border-strong)",
          boxShadow: "0 24px 60px -20px rgba(0, 0, 0, 0.55), 0 0 0 1px var(--hairline), 0 0 40px -18px var(--accent-glow)",
        }}
      >
        <div className="flex items-start gap-3 px-5 pb-3 pt-5">
          <div
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border"
            style={{ background: "var(--accent-soft)", borderColor: "var(--accent-border)", color: "var(--accent)" }}
          >
            {updater.phase === "installing" ? <RotateCw size={19} className="animate-spin" /> : <ArrowDownCircle size={20} />}
          </div>
          <div className="min-w-0 flex-1">
            <div className="micro mb-1">Perch update</div>
            <h2 id="perch-update-title" className="text-[16px] font-semibold leading-tight">
              {updater.phase === "installing" ? "Installing update" : busy ? "Updating Perch" : "Update available"}
            </h2>
            <div className="mt-2 flex items-center gap-1.5 text-[12px]">
              <span
                className="rounded-full border px-2 py-0.5 font-medium tabular-nums"
                style={{ borderColor: "var(--border)", background: "var(--panel-2)", color: "var(--muted)" }}
              >
                v{current}
              </span>
              <span className="muted">→</span>
              <span
                className="rounded-full border px-2 py-0.5 font-semibold tabular-nums"
                style={{ borderColor: "var(--accent-border)", background: "var(--accent-soft)", color: "var(--accent)" }}
              >
                v{next}
              </span>
            </div>
          </div>
          {!busy && (
            <button
              className="muted -mr-1 -mt-1 rounded-md p-1 hover:opacity-80"
              aria-label="Close"
              onClick={() => dismissUpdateModal()}
            >
              <X size={16} />
            </button>
          )}
        </div>

        <div className="px-5">
          {notes && !busy && (
            <div className="mb-3 rounded-xl border" style={{ borderColor: "var(--border)", background: "var(--panel)" }}>
              <button
                className="flex w-full items-center justify-between px-3 py-2 text-left text-[12px] font-medium"
                onClick={() => setNotesOpen((v) => !v)}
                aria-expanded={notesOpen}
              >
                What's new
                <ChevronDown size={14} className={notesOpen ? "rotate-180 transition-transform" : "transition-transform"} />
              </button>
              <p
                className={
                  "muted whitespace-pre-wrap px-3 pb-2.5 text-[12px] leading-relaxed " +
                  (notesOpen ? "max-h-40 overflow-y-auto" : "line-clamp-2")
                }
              >
                {notes}
              </p>
            </div>
          )}

          {busy && (
            <div className="mb-3">
              <div className="mb-1.5 flex items-center justify-between text-[12px]">
                <span className="muted">{updater.phase === "installing" ? "Restarting Perch…" : "Downloading…"}</span>
                <span className="font-medium tabular-nums">{percent === null ? "" : percent + "%"}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--panel-2)" }}>
                <div
                  className={"h-full rounded-full transition-all " + (percent === null && updater.phase !== "installing" ? "animate-pulse" : "")}
                  style={{
                    width: updater.phase === "installing" ? "100%" : percent === null ? "35%" : percent + "%",
                    background: "linear-gradient(90deg, var(--accent), var(--accent-2))",
                  }}
                />
              </div>
            </div>
          )}

          {failed && (
            <p
              className="mb-3 rounded-xl border px-3 py-2 text-[12px]"
              style={{ borderColor: "color-mix(in srgb, var(--bad) 40%, transparent)", color: "var(--bad)" }}
            >
              The update couldn't be installed{updater.message ? ": " + updater.message : "."} Your data was not changed. You can try again.
            </p>
          )}

          <div
            className="mb-4 flex items-start gap-2 rounded-xl border px-3 py-2 text-[12px] leading-relaxed"
            style={{ borderColor: "var(--border)", background: "var(--panel)", color: "var(--muted)" }}
          >
            <ShieldCheck size={15} className="mt-0.5 shrink-0" style={{ color: "var(--ok)" }} />
            <span>{DATA_SAFETY_TEXT}</span>
          </div>
        </div>

        <div className="flex items-center justify-end gap-2 border-t px-5 py-3.5" style={{ borderColor: "var(--border)", background: "var(--panel)" }}>
          {updater.phase === "installing" ? (
            <span className="muted flex items-center gap-1.5 text-[12px]">
              <CheckCircle2 size={14} style={{ color: "var(--ok)" }} /> Installed, restarting…
            </span>
          ) : (
            <>
              <button className="btn" disabled={busy} onClick={() => dismissUpdateModal()}>
                Not now
              </button>
              <button className="btn btn-primary" disabled={busy} onClick={() => void runUpdateInstall()} autoFocus>
                <RotateCw size={14} className={busy ? "animate-spin" : ""} />
                {busy ? (percent === null ? "Downloading…" : "Downloading " + percent + "%") : failed ? "Try again" : "Update now"}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
