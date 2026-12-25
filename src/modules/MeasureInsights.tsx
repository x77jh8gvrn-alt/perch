import { useMemo, useState } from "react";
import { BarChart3, CalendarPlus, Check, Clock } from "lucide-react";
import { Empty, errorMessage, fmtNum } from "../components/ui";
import { usePostingSlots } from "../lib/hooks";
import { upsertPostingSlot } from "../lib/storage";
import { WEEKDAYS } from "../lib/rhythmView";
import { bestTimes, byFormat, byHour, byPillar, byWeekday, sampleNote, slotState, type BreakdownRow, type TimeSuggestion } from "../lib/measureView";
import type { Pillar } from "../lib/plans";
import type { PublishedPost } from "../lib/types";
import { SectionHead } from "./MeasureParts";

function Bars({ rows, empty }: { rows: BreakdownRow[]; empty: string }) {
  const max = Math.max(1, ...rows.map((r) => r.median ?? 0));
  if (!rows.some((r) => r.count)) return <p className="muted ms-none">{empty}</p>;
  return (
    <ul className="ms-bars">
      {rows.map((r) => (
        <li key={r.key || "none"} className={"plan-tone-" + r.tone + (r.count ? "" : " ms-bar-none")}>
          <span className="ms-bar-label" title={r.label}>{r.label}</span>
          <span className="ms-bar-value">
            {r.best && <span className="sc-badge">Best</span>}
            <strong>{r.count ? fmtNum(r.median === null ? null : Math.round(r.median)) : ""}</strong>
            <span className="muted">{r.count === 0 ? "No posts" : r.count + (r.count === 1 ? " post" : " posts")}</span>
          </span>
          <span className="ms-bar-track" aria-hidden><span style={{ width: ((r.median ?? 0) / max) * 100 + "%" }} /></span>
        </li>
      ))}
    </ul>
  );
}

export function Breakdowns({ posts, pillars, rangeLabel }: { posts: PublishedPost[]; pillars: Pillar[]; rangeLabel: string }) {
  const [when, setWhen] = useState<"weekday" | "hour">("weekday");
  const unset = posts.filter((p) => !p.format).length;
  return (
    <section className="panel ms-section" aria-label="Breakdowns">
      <SectionHead icon={<BarChart3 size={14} />} title="What works" note={"Median views per post, " + rangeLabel} />
      <div className="ms-breakdowns">
        <div>
          <h3>By pillar</h3>
          <Bars rows={byPillar(posts, pillars)} empty="No posts in this range." />
        </div>
        <div>
          <h3>By format</h3>
          <Bars rows={byFormat(posts)} empty="No posts in this range." />
          {unset > 0 && <p className="muted sc-note">{unset === 1 ? "1 post has" : unset + " posts have"} no format yet. Set it in the post log below.</p>}
        </div>
        <div>
          <h3>
            When
            <span className="seg ms-seg-sm" role="group" aria-label="When">
              {(["weekday", "hour"] as const).map((w) => (
                <button key={w} aria-pressed={when === w} className={"seg-btn " + (when === w ? "seg-btn-active" : "")} onClick={() => setWhen(w)}>{w === "weekday" ? "Weekday" : "Hour"}</button>
              ))}
            </span>
          </h3>
          <Bars rows={when === "weekday" ? byWeekday(posts) : byHour(posts)} empty="No posts in this range." />
        </div>
      </div>
    </section>
  );
}

export function BestTimes({ posts }: { posts: PublishedPost[] }) {
  const slots = usePostingSlots();
  const [error, setError] = useState<string | null>(null);
  const times = useMemo(() => bestTimes(posts), [posts]);

  const add = async (s: TimeSuggestion, weekdays: number[]) => {
    setError(null);
    try {
      for (const weekday of weekdays) await upsertPostingSlot({ weekday, time_hhmm: s.time_hhmm, label: "Best time" });
    } catch (e) {
      setError(errorMessage(e));
    }
  };

  return (
    <section className="panel ms-section" aria-label="Best time to post">
      <SectionHead icon={<Clock size={14} />} title="Best time to post" note="From every post you have logged, in your Mac's local time" />
      {error && <p className="ms-error" role="alert">{error}</p>}
      {times.length === 0 ? (
        <Empty>Needs at least two posts with views at a similar time of day.</Empty>
      ) : (
        <div className="ms-times">
          {times.map((s) => {
            const state = slotState(s, slots.rows);
            const missing = WEEKDAYS.map((_, d) => d).filter((d) => slotState({ weekday: d, time_hhmm: s.time_hhmm }, slots.rows).kind === "free");
            const day = WEEKDAYS[s.weekday];
            return (
              <article key={s.time_hhmm} className="ms-time">
                <h3>{day} {s.time_hhmm} <span className="muted">{fmtNum(Math.round(s.median))} median views</span></h3>
                <p>{s.lift.toFixed(1)}× your overall median around this time. {s.onDay} of the {s.sample} {s.onDay === 1 ? "was" : "were"} on {day}.</p>
                <p className="ms-sample">{sampleNote(s.sample)}</p>
                {state.kind === "near" && <p className="ms-near">Under 4 hours from your {day} {state.time} slot.</p>}
                <div className="ms-time-foot">
                  {state.kind === "exists" ? (
                    <span className="sc-badge plan-tone-emerald"><Check size={11} /> In Rhythm</span>
                  ) : (
                    <button className="btn" onClick={() => void add(s, [s.weekday])}><CalendarPlus size={14} /> Add slot to Rhythm</button>
                  )}
                  {missing.length > 1 && <button className="rh-link" onClick={() => void add(s, missing)} title={"Adds " + s.time_hhmm + " on " + missing.map((d) => WEEKDAYS[d]).join(", ")}>Add on all {missing.length} clear days</button>}
                </div>
              </article>
            );
          })}
        </div>
      )}
    </section>
  );
}
