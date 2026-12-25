import { useEffect, useMemo, useRef, useState } from "react";

export interface Command {
  id: string;
  label: string;
  hint?: string;
  run: () => void | Promise<void>;
}

export function CommandPalette({ commands, onClose }: { commands: Command[]; onClose: () => void }) {
  const [q, setQ] = useState("");
  const [idx, setIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const filtered = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return needle ? commands.filter((c) => (c.label + " " + (c.hint ?? "")).toLowerCase().includes(needle)) : commands;
  }, [q, commands]);

  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  useEffect(() => {
    setIdx(0);
  }, [q]);

  const runAt = (i: number) => {
    const c = filtered[i];
    if (!c) return;
    onClose();
    void c.run();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center bg-black/40 pt-24" onClick={onClose}>
      <div className="panel w-full max-w-lg overflow-hidden" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Command palette">
        <input
          ref={inputRef}
          className="input w-full rounded-none border-0 border-b"
          placeholder="Type a command…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "ArrowDown") {
              e.preventDefault();
              setIdx((i) => Math.min(filtered.length - 1, i + 1));
            } else if (e.key === "ArrowUp") {
              e.preventDefault();
              setIdx((i) => Math.max(0, i - 1));
            } else if (e.key === "Enter") {
              e.preventDefault();
              runAt(idx);
            } else if (e.key === "Escape") {
              onClose();
            }
          }}
        />
        <ul className="max-h-80 overflow-y-auto py-1">
          {filtered.length === 0 && <li className="muted px-4 py-3 text-[13px]">No matching commands.</li>}
          {filtered.map((c, i) => (
            <li key={c.id}>
              <button
                className="flex w-full items-center justify-between px-4 py-2 text-left text-[13px]"
                style={{ background: i === idx ? "var(--accent-soft)" : "transparent" }}
                onMouseEnter={() => setIdx(i)}
                onClick={() => runAt(i)}
              >
                <span>{c.label}</span>
                {c.hint && <span className="muted text-[11px]">{c.hint}</span>}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}
