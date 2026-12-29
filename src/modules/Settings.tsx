import { useEffect, useState } from "react";
import { BrandLockup } from "../components/Brand";
import { Copy, Download, KeyRound, RefreshCw, RotateCw, Trash2, X } from "lucide-react";
import { useUpdaterState } from "../lib/useUpdater";
import { DATA_SAFETY_TEXT, formatUpdateStatus, openUpdateModal, RELEASES_URL, runUpdateCheck } from "../lib/updater";
import { Notice, errorMessage } from "../components/ui";
import { useLocalSetting } from "../lib/hooks";
import { databasePath, downloadText, exportBackup, isTauri, secretDelete, secretExists, secretSet } from "../lib/storage";
import type { Provider } from "../lib/types";
import { XPublishSettings } from "./XPublishSettings";
import { subscribeDbChanges } from "../lib/dbReload";

const PROVIDERS: [Provider, string, string][] = [
  ["xai", "xAI / Grok", "grok-3-mini"],
  ["openai", "OpenAI", "gpt-4o-mini"],
  ["anthropic", "Anthropic", "claude-3-5-haiku-latest"],
  ["ollama", "Ollama (local)", "llama3.2"],
];

export function Settings({ onClose }: { onClose: () => void }) {
  const [provider, setProvider] = useLocalSetting<Provider>("provider", "xai");
  const [model, setModel] = useLocalSetting<string>("model", "");
  const [ollamaUrl, setOllamaUrl] = useLocalSetting<string>("ollamaUrl", "http://localhost:11434");
  const [keyInput, setKeyInput] = useState("");
  const [hasKey, setHasKey] = useState<Record<string, boolean>>({});
  const [msg, setMsg] = useState<{ tone: "ok" | "bad"; text: string } | null>(null);
  const [dbPath, setDbPath] = useState("");
  const updater = useUpdaterState();
  const [copiedPath, setCopiedPath] = useState(false);
  const [lastExternalChange, setLastExternalChange] = useState<Date | null>(null);

  useEffect(() => subscribeDbChanges(() => setLastExternalChange(new Date())), []);

  const copyDbPath = async () => {
    try {
      await navigator.clipboard.writeText(dbPath);
      setCopiedPath(true);
      setTimeout(() => setCopiedPath(false), 1500);
    } catch {
      setMsg({ tone: "bad", text: "Could not copy the database path." });
    }
  };

  const refresh = async () => {
    const next: Record<string, boolean> = {};
    for (const [p] of PROVIDERS) {
      try {
        next[p] = await secretExists(p);
      } catch {
        next[p] = false;
      }
    }
    setHasKey(next);
  };

  useEffect(() => {
    void refresh();
    databasePath().then(setDbPath).catch(() => undefined);
  }, []);

  const saveKey = async () => {
    if (!keyInput.trim()) return;
    try {
      await secretSet(provider, keyInput.trim());
      setKeyInput("");
      setMsg({ tone: "ok", text: isTauri() ? "Key saved to the macOS Keychain." : "Key kept in memory for this browser preview only." });
      await refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    }
  };

  const clearKey = async () => {
    try {
      await secretDelete(provider);
      setMsg({ tone: "ok", text: "Key removed." });
      await refresh();
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    }
  };

  const backup = async () => {
    try {
      const data = await exportBackup();
      downloadText("notegami-backup-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify(data, null, 2), "application/json");
    } catch (e) {
      setMsg({ tone: "bad", text: errorMessage(e) });
    }
  };

  const current = PROVIDERS.find(([p]) => p === provider);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="panel max-h-[90vh] w-full max-w-xl overflow-y-auto p-5" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Settings">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-lg font-semibold">Settings</h2>
          <button className="btn" aria-label="Close settings" onClick={onClose}><X size={14} /></button>
        </div>

        <span className="label">AI provider (bring your own key)</span>
        <div className="mb-3 flex flex-wrap gap-2">
          {PROVIDERS.map(([p, label]) => (
            <button key={p} className={"chip " + (provider === p ? "chip-active" : "")} onClick={() => { setProvider(p); setMsg(null); }}>
              {label} {p !== "ollama" && (hasKey[p] ? "· key saved" : "")}
            </button>
          ))}
        </div>

        <label className="mb-3 block">
          <span className="label">Model (optional)</span>
          <input className="input" placeholder={current?.[2]} value={model} onChange={(e) => setModel(e.target.value)} />
        </label>

        {provider === "ollama" ? (
          <label className="mb-3 block">
            <span className="label">Ollama URL</span>
            <input className="input" value={ollamaUrl} onChange={(e) => setOllamaUrl(e.target.value)} />
          </label>
        ) : (
          <div className="mb-3">
            <span className="label">{current?.[1]} API key {hasKey[provider] ? "(saved)" : "(not set)"}</span>
            <div className="flex flex-wrap gap-2">
              <input className="input flex-1 min-w-[200px]" type="password" autoComplete="off" placeholder="Paste key" value={keyInput} onChange={(e) => setKeyInput(e.target.value)} onKeyDown={(e) => e.key === "Enter" && void saveKey()} />
              <button className="btn btn-primary" onClick={() => void saveKey()}><KeyRound size={14} /> Save key</button>
              <button className="btn btn-danger" disabled={!hasKey[provider]} onClick={() => void clearKey()}><Trash2 size={14} /> Clear</button>
            </div>
            <p className="muted mt-1 text-[12px]">Keys are stored in the macOS Keychain and never in the database or browser storage.</p>
          </div>
        )}

        {msg && <div className="mb-3"><Notice tone={msg.tone}>{msg.text}</Notice></div>}

        <XPublishSettings />

        <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--border)" }}>
          <span className="label">App updates</span>
          <div className="brand-about"><BrandLockup height={52} /></div>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-medium">Notegami v{updater.currentVersion}</span>
            <span className="muted">·</span>
            <span className={updater.phase === "available" ? "font-medium" : "muted"} style={updater.phase === "available" ? { color: "var(--accent)" } : undefined}>
              {formatUpdateStatus(updater)}
            </span>
          </div>
          {updater.phase === "downloading" && updater.progress !== null && (
            <div className="mb-2 h-1.5 w-full overflow-hidden rounded-full" style={{ background: "var(--accent-soft)" }} aria-label="Download progress">
              <div className="h-full rounded-full transition-all" style={{ width: updater.progress + "%", background: "var(--accent)" }} />
            </div>
          )}
          {updater.phase === "available" && updater.notes && (
            <p className="muted mb-2 max-h-24 overflow-y-auto whitespace-pre-wrap text-[12px]">{updater.notes}</p>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn" disabled={updater.phase === "checking" || updater.phase === "downloading" || updater.phase === "installing"} onClick={() => void runUpdateCheck({ manual: true })}>
              <RefreshCw size={14} className={updater.phase === "checking" ? "animate-spin" : ""} /> Check for Updates
            </button>
            {(updater.phase === "available" || ((updater.phase === "downloading" || updater.phase === "installing") && updater.availableVersion)) && (
              <button className="btn btn-primary" disabled={updater.phase === "downloading" || updater.phase === "installing"} onClick={() => openUpdateModal()}>
                <RotateCw size={14} /> {updater.phase === "available" ? "Review & Update" : formatUpdateStatus(updater)}
              </button>
            )}
          </div>
          <p className="muted mt-1 text-[12px]">
            Updates are downloaded from signed{" "}
            <a href={RELEASES_URL} target="_blank" rel="noreferrer" style={{ color: "var(--accent)" }}>GitHub Releases</a>{" "}
            and verified before installing. Notegami checks shortly after launch, when you return to the window, and every few hours.{" "}{DATA_SAFETY_TEXT}
          </p>
        </div>

        <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--border)" }}>
          <span className="label">Data</span>
          <p className="muted mb-2 text-[12px] break-all">Database: {dbPath}</p>
          <button className="btn" onClick={() => void backup()}><Download size={14} /> Export JSON backup</button>
          <p className="muted mt-1 text-[12px]">The backup contains your drafts, posts, and metrics. It never contains API keys.</p>
        </div>

        <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--border)" }}>
          <span className="label">Agent Bridge &amp; Live Sync</span>
          <div className="mb-2 flex flex-wrap items-center gap-2 text-[13px]">
            <span className="font-medium" style={{ color: isTauri() ? "var(--ok)" : undefined }}>
              {isTauri() ? "Active: WAL mode" : "Browser preview: no SQLite database"}
            </span>
            {isTauri() && (
              <span className="muted">
                ·{" "}
                {lastExternalChange
                  ? "Last external change at " + lastExternalChange.toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit", second: "2-digit" })
                  : "Views refresh automatically when the local database changes"}
              </span>
            )}
          </div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <code className="muted min-w-0 flex-1 break-all text-[12px]">{dbPath}</code>
            <button className="btn" disabled={!dbPath} onClick={() => void copyDbPath()}><Copy size={14} /> {copiedPath ? "Copied" : "Copy Path"}</button>
          </div>
          <p className="muted mb-1 text-[12px]">
            The <code>notegami-cli</code> command-line tool lets an AI agent or script read and update your plan, milestones, checklist, drafts, and metrics in this same database. Changes show up in the open app within about 2 seconds.
          </p>
          <pre className="overflow-x-auto rounded-lg border p-2 text-[11px] leading-5" style={{ borderColor: "var(--border)" }}>{`/Applications/Notegami.app/Contents/MacOS/notegami-cli status
notegami-cli plan import ./my-plan.json
notegami-cli draft add --text "Draft from my agent" --pillar Build
notegami-cli checklist check week
notegami-cli metrics log --followers 1250 --replies 12`}</pre>
          <p className="muted mt-1 text-[12px]">
            It ships inside the app at <code>/Applications/Notegami.app/Contents/MacOS/notegami-cli</code>, or build it from the repo with <code>cargo build --release --bin notegami-cli</code> (in <code>src-tauri</code>). The older name <code>perch-cli</code> sits beside it and still works, also for an install that updated in place and is still called <code>Perch.app</code>. Add <code>--json</code> for machine-readable output, or <code>--db &lt;path&gt;</code> to use another database. Run <code>notegami-cli help</code> for every command.
          </p>
        </div>
      </div>
    </div>
  );
}
