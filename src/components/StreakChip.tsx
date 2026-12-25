import { Flame } from "lucide-react";
import { STREAK_STATES, streakHint, type PostingStreak } from "../lib/rhythmView";

/** Streak length and state. Shared by 04 Rhythm & Queue and 00 Plan, so both always show the same streak. */
export function StreakChip({ streak }: { streak: PostingStreak }) {
  const s = STREAK_STATES[streak.state];
  return (
    <span className="rh-streak-chip" title={streakHint(streak)}>
      <Flame size={14} className={"sc-tone-text plan-tone-" + (streak.days ? s.tone : "slate")} aria-hidden />
      <strong>{streak.days}-day streak</strong>
      <span className={"plan-pill plan-pill-" + s.tone}>{s.label}</span>
    </span>
  );
}

const DOT_TEXT = { hit: "target met", missed: "target missed", paused: "paused", today: "in progress", upcoming: "upcoming", off: "before the plan" };

/** This week, Monday to Sunday. */
export function StreakDots({ streak }: { streak: PostingStreak }) {
  return (
    <ol className="rh-dots" aria-label="This week">
      {streak.dots.map((d) => {
        const text = d.label + ": " + DOT_TEXT[d.status] + ", " + d.originals + " of " + streak.target + " originals";
        return (
          <li key={d.day} title={text}>
            <span className={"rh-dot rh-dot-" + d.status} role="img" aria-label={text} />
            <span aria-hidden>{d.label[0]}</span>
          </li>
        );
      })}
    </ol>
  );
}
