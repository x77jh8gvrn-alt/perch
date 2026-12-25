import type { ReactNode } from "react";
import { pillarTone } from "../lib/studioView";
import type { Pillar } from "../lib/plans";

/** Pillar-colored toggle chips. Clicking the active chip clears it. */
export function PillarChips({ pillars, value, onChange, all, counts }: { pillars: Pillar[]; value: string; onChange: (name: string) => void; all?: ReactNode; counts?: Record<string, number> }) {
  return (
    <div className="sc-chips" role="group" aria-label="Pillar">
      {all && (
        <button type="button" className={"sc-chip plan-tone-slate " + (value === "" ? "sc-chip-on" : "")} aria-pressed={value === ""} onClick={() => onChange("")}>
          {all}
        </button>
      )}
      {pillars.map((p) => (
        <button
          type="button"
          key={p.name}
          title={p.description || p.name}
          className={"sc-chip plan-tone-" + pillarTone(p.name, pillars) + (value === p.name ? " sc-chip-on" : "")}
          aria-pressed={value === p.name}
          onClick={() => onChange(value === p.name ? "" : p.name)}
        >
          <span className="sc-dot" /> <span className="truncate">{p.name}</span>
          {counts && <span className="sc-chip-count">{counts[p.name] ?? 0}</span>}
        </button>
      ))}
    </div>
  );
}

export function PillarTag({ name, pillars }: { name: string; pillars: Pillar[] }) {
  return (
    <span className={"sc-tag plan-tone-" + (pillars.some((p) => p.name === name) ? pillarTone(name, pillars) : "slate")} title={name}>
      <span className="sc-dot" /> <span className="truncate">{name}</span>
    </span>
  );
}
