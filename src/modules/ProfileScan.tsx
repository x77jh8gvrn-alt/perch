import { useEffect, useState } from "react";
import { Loader2, Radar, Undo2 } from "lucide-react";
import { Notice } from "../components/ui";
import { useJobs } from "../lib/hooks";
import { clearJob, isRunning, setJobMessage, startJob } from "../lib/jobs";
import { runProfileScan, undoProfileScan, type ScanResult } from "../lib/profileScanRunner";
import { SCAN_CHANGED_EVENT, getProfileScanState, listProfileScans } from "../lib/storage";
import { EvidenceLink } from "./MemoryParts";
import type { PublishedPost } from "../lib/types";

const KIND_LABEL = { new: "New", strengthened: "Strengthened", updated: "Updated", retired: "Retired" } as const;

function when(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

/** One button that reads the posts published since the last scan and updates the playbook rules. */
export function ProfileScan({ posts }: { posts: PublishedPost[] }) {
  const jobs = useJobs();
  const job = jobs.jobs["profile-scan"];
  const running = Boolean(job?.running);
  const result = (job?.result as ScanResult | null) ?? null;
  const [lastScanAt, setLastScanAt] = useState<string>("");
  const [undoable, setUndoable] = useState<string | null>(null);
  const [undoMsg, setUndoMsg] = useState<string | null>(null);
  const [undoing, setUndoing] = useState(false);

  useEffect(() => {
    let live = true;
    const reload = () => {
      void Promise.all([getProfileScanState(), listProfileScans(1)]).then(([state, scans]) => {
        if (!live) return;
        setLastScanAt(state.last_scan_at);
        const latest = scans[0];
        setUndoable(latest && latest.status !== "undone" && latest.id === state.last_scan_id ? latest.id : null);
      }).catch(() => {});
    };
    reload();
    window.addEventListener(SCAN_CHANGED_EVENT, reload);
    return () => {
      live = false;
      window.removeEventListener(SCAN_CHANGED_EVENT, reload);
    };
  }, [job?.finishedAt]);

  const scanningSync = Boolean(jobs.jobs["measure-sync"]?.running);
  const scan = () => {
    setUndoMsg(null);
    if (isRunning("profile-scan")) return;
    const started = startJob<ScanResult>("profile-scan", async ({ progress }) => {
      const res = await runProfileScan((label) => progress({ label, done: 0, total: 0 }));
      return { result: res };
    }, { label: "Starting the profile scan…", blockedBy: ["measure-sync"] });
    if (!started) setJobMessage("profile-scan", { error: "Wait for Sync with Grok to finish, then scan your profile." });
  };

  const undo = async () => {
    if (!undoable || isRunning("profile-scan")) return;
    setUndoMsg(null);
    setUndoing(true);
    // Use the same app-level job so switching tabs cannot start a scan while Undo is writing.
    const started = startJob("profile-scan", async () => {
      try {
        return { notice: await undoProfileScan(undoable) };
      } finally {
        setUndoing(false);
      }
    }, { label: "Undoing the last scan…" });
    if (!started) setUndoing(false);
  };

  return (
    <div className="mem-scan" aria-label="Scan my profile">
      <div className="mem-scan-head">
        <button className="btn btn-primary" onClick={scan} disabled={running || scanningSync || undoing}>
          {running ? <Loader2 size={14} className="animate-spin" /> : <Radar size={14} />}
          {running ? "Scanning…" : "Scan my profile"}
        </button>
        <span className="muted text-[12px]">
          {running ? job?.progress?.label ?? "Scanning…" : lastScanAt ? "Last scan " + when(lastScanAt) : "Never scanned. The first scan looks at the last 30 days."}
        </span>
        {undoable && !running && (
          <button className="studio-mini-btn ml-auto" onClick={() => void undo()} disabled={undoing} title="Revert every rule change from the last scan">
            <Undo2 size={12} /> {undoing ? "Undoing…" : "Undo last scan"}
          </button>
        )}
      </div>
      {job?.error && !running && (
        <Notice tone="bad">
          {job.error} <button className="rh-link" onClick={() => clearJob("profile-scan", "error")}>Dismiss</button>
        </Notice>
      )}
      {result && !running && (
        <div className="mem-scan-result" role="status">
          <p className="mem-scan-summary">{result.summary}</p>
          {result.analysis && <p className="muted text-[12px]">{result.analysis}</p>}
          {result.changes.length > 0 && (
            <ul className="mem-scan-changes">
              {result.changes.map((c, i) => (
                <li key={i}>
                  <span className={"mem-scan-kind mem-scan-" + c.kind}>{KIND_LABEL[c.kind]}</span>
                  <span className="min-w-0 flex-1">
                    {c.text}
                    {c.reason && <span className="muted"> · {c.reason}</span>}
                    {c.evidence.length > 0 && (
                      <span className="mem-scan-evidence">
                        {c.evidence.map((e) => <EvidenceLink key={e} evidence={e} posts={posts} />)}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          )}
          {result.notes.map((n) => <p key={n} className="muted text-[12px]">{n}</p>)}
        </div>
      )}
      {undoMsg && <p className="muted text-[12px]" role="status">{undoMsg}</p>}
      {job?.notice && !running && <p className="muted text-[12px]" role="status">{job.notice}</p>}
    </div>
  );
}
