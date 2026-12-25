import { useEffect, useState } from "react";
import { Download, KeyRound, Trash2, X } from "lucide-react";
import { Notice, errorMessage } from "../components/ui";
import { useLocalSetting } from "../lib/hooks";
import { databasePath, downloadText, exportBackup, isTauri, secretDelete, secretExists, secretSet } from "../lib/storage";
import type { Provider } from "../lib/types";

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
      downloadText("perch-backup-" + new Date().toISOString().slice(0, 10) + ".json", JSON.stringify(data, null, 2), "application/json");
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

        <div className="mt-4 border-t pt-4" style={{ borderColor: "var(--border)" }}>
          <span className="label">Data</span>
          <p className="muted mb-2 text-[12px] break-all">Database: {dbPath}</p>
          <button className="btn" onClick={() => void backup()}><Download size={14} /> Export JSON backup</button>
          <p className="muted mt-1 text-[12px]">The backup contains your drafts, posts, and metrics. It never contains API keys.</p>
        </div>
      </div>
    </div>
  );
}
