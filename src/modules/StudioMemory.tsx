import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { ArrowRight, Brain, ShieldAlert, ShieldCheck } from "lucide-react";
import { MAX_PROMPT_RULES, type MemoryAlert } from "../lib/learningMemory";
import type { Pillar } from "../lib/plans";
import type { LearningRule, PublishedPost } from "../lib/types";
import { ConfidenceBadge, EvidenceLink, PolarityBadge, ScopePill } from "./MemoryParts";

/** How many rules guide this draft. Opens the list of them. */
export function MemoryPill({ rules, pillar, pillars, onManage }: { rules: LearningRule[]; pillar: string; pillars: Pillar[]; onManage: () => void }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const used = rules.slice(0, MAX_PROMPT_RULES);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const outside = (e: Event) => {
      const t = e.target as Node;
      if (!pop.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      close();
      button.current?.focus();
    };
    window.addEventListener("mousedown", outside);
    window.addEventListener("scroll", outside, true);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    return () => {
      window.removeEventListener("mousedown", outside);
      window.removeEventListener("scroll", outside, true);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
    };
  }, [at]);

  useLayoutEffect(() => {
    const el = pop.current;
    if (!el || !at) return;
    const below = at.bottom + 6 + el.offsetHeight <= window.innerHeight - 8;
    el.style.top = Math.max(8, below ? at.bottom + 6 : at.top - 6 - el.offsetHeight) + "px";
    el.style.left = Math.max(8, Math.min(at.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8)) + "px";
    el.focus({ preventScroll: true });
  }, [at, rules]);

  return (
    <>
      <button ref={button} className={"mem-pill " + (rules.length ? "mem-pill-on" : "")} aria-haspopup="dialog" aria-expanded={at !== null} onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())} title="Rules from your past posts that guide this draft">
        <Brain size={12} /> Memory ({rules.length} active)
      </button>
      {at &&
        createPortal(
          <div ref={pop} className="mem-pop" role="dialog" aria-label="Rules guiding this draft" tabIndex={-1}>
            <header>
              <strong>Rules guiding this draft</strong>
              <span className="muted">{pillar ? "Global rules and those for " + pillar : "Global rules. Pick a pillar to add its own"}</span>
            </header>
            {used.length === 0 ? (
              <p className="muted mem-pop-empty">Nothing learned yet. Diagnose a flop or a winner in Measure, and its rules guide every hook, body, rewrite and closer here.</p>
            ) : (
              <ul>
                {used.map((r) => (
                  <li key={r.id}>
                    <span className="mem-rule-top"><PolarityBadge polarity={r.polarity} /><ScopePill scope={r.scope} pillars={pillars} /><ConfidenceBadge confidence={r.confidence} /></span>
                    <span>{r.rule}</span>
                  </li>
                ))}
              </ul>
            )}
            <footer>
              {rules.length > used.length && <span className="muted">The top {used.length} of {rules.length} go to the AI</span>}
              <button className="rh-link" onClick={() => { setAt(null); onManage(); }}>Manage in 05 Measure <ArrowRight size={12} /></button>
            </footer>
          </div>,
          document.body,
        )}
    </>
  );
}

/** What the draft repeats from past flops. Part of Maxim Pre-Flight. */
export function MemoryGuard({ alerts, guards, hasText, posts }: { alerts: MemoryAlert[]; guards: number; hasText: boolean; posts: PublishedPost[] }) {
  if (guards === 0) return null;
  return (
    <div className="mem-guard" role="status" aria-label="Memory Guard">
      <span className="mem-guard-head">
        {alerts.length ? <ShieldAlert size={13} /> : <ShieldCheck size={13} />} Memory Guard
        <span className="muted">{alerts.length ? alerts.length + (alerts.length === 1 ? " past lesson" : " past lessons") + " triggered" : hasText ? "No past mistake repeated" : guards + (guards === 1 ? " check" : " checks") + " ready"}</span>
      </span>
      {alerts.map((a) => (
        <div key={a.rule.id} className={"mem-alert mem-alert-" + a.tone}>
          <strong>{a.rule.rule}</strong>
          <span>{a.detail}</span>
          {a.evidence && <span className="mem-alert-link"><span className="muted">Learned from</span> <EvidenceLink evidence={a.evidence} posts={posts} /></span>}
        </div>
      ))}
    </div>
  );
}
