import { useState } from "react";
import { ChevronDown, ExternalLink, Sparkles } from "lucide-react";
import { errorMessage } from "../components/ui";
import { useDefaultRules } from "../lib/hooks";
import { openExternal, setDefaultRuleEnabled, setDefaultRulesEnabled } from "../lib/storage";
import { DEFAULT_RULES, DEFAULT_RULES_SOURCE, PRE_PUBLISH_CHECK, activeDefaultRules, isDefaultRuleOn, prePublishCheck } from "../lib/defaultRules";

const GROUP_LABEL = { rule: "", rotation: "Rotation", cut: "Cut list" } as const;

/** The built-in default rule set in Account Playbook Memory: a set switch, a switch per rule, and the source credit. */
export function DefaultRulesPanel() {
  const state = useDefaultRules();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const on = activeDefaultRules(state).length;
  const run = (work: Promise<unknown>) => {
    setError(null);
    work.catch((e: unknown) => setError(errorMessage(e)));
  };
  return (
    <div className={"mem-defaults" + (state.enabled ? "" : " mem-defaults-off")} aria-label="Default rules">
      <div className="mem-defaults-head">
        <span className="studio-icon-badge studio-icon-indigo"><Sparkles size={13} /></span>
        <div className="mem-defaults-title">
          <strong>Default rules</strong>
          <span className="muted">
            {state.enabled ? on + " of " + DEFAULT_RULES.length + " on · guide every draft, rewrite and Today post" : "Off · your drafts use only your own playbook rules"}
          </span>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={state.enabled}
          aria-label="Use default rules"
          title={state.enabled ? "Turn the default rules off" : "Turn the default rules on"}
          className="switch"
          onClick={() => run(setDefaultRulesEnabled(!state.enabled))}
        />
      </div>
      <p className="mem-defaults-credit">
        <button type="button" className="rh-link" onClick={() => void openExternal(DEFAULT_RULES_SOURCE.url)}>
          {DEFAULT_RULES_SOURCE.label} <ExternalLink size={11} />
        </button>
        <button type="button" className="rh-link mem-defaults-toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? "Hide rules" : "Show rules"} <ChevronDown size={12} className={open ? "spot-flip" : ""} />
        </button>
      </p>
      {error && <p className="ms-error" role="alert">{error}</p>}
      {open && (
        <>
          <ul className="mem-defaults-list">
            {DEFAULT_RULES.map((r, i) => {
              const ruleOn = isDefaultRuleOn(state, r.id);
              return (
                <li key={r.id} className={"mem-defaults-item" + (state.enabled && ruleOn ? "" : " mem-defaults-item-off")}>
                  <span className="mem-defaults-num tabular-nums">{r.group === "rule" ? i + 1 : GROUP_LABEL[r.group]}</span>
                  <span className="mem-defaults-text"><strong>{r.title}.</strong> {r.text}</span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={ruleOn}
                    aria-label={"Use rule: " + r.title}
                    className="switch switch-sm"
                    disabled={!state.enabled}
                    onClick={() => run(setDefaultRuleEnabled(r.id, !ruleOn))}
                  />
                </li>
              );
            })}
          </ul>
          <p className="mem-defaults-check"><strong>Pre-publish check:</strong> {PRE_PUBLISH_CHECK.join(" ")}</p>
          <p className="mem-defaults-note muted">Built in, so a profile scan never changes these. Switch off any rule you don't want.</p>
        </>
      )}
    </div>
  );
}

const MARK = { pass: "✓", warn: "•", fail: "✕" } as const;

/** The 4-point pre-publish check, shown on drafts while the default rules are on. */
export function PrePublishCheck({ text }: { text: string }) {
  const state = useDefaultRules();
  if (!state.enabled || !text.trim()) return null;
  const items = prePublishCheck(text);
  const passed = items.filter((i) => i.status === "pass").length;
  return (
    <div className="prepub" aria-label="Pre-publish check">
      <div className="prepub-head">
        <strong>Pre-publish check</strong>
        <span className="muted tabular-nums">{passed}/4</span>
        <span className="muted prepub-src">Default rules</span>
      </div>
      <ul className="prepub-list">
        {items.map((i) => (
          <li key={i.id} className={"prepub-item prepub-" + i.status} title={i.detail}>
            <span className="prepub-mark" aria-hidden>{MARK[i.status]}</span>
            <span className="prepub-q">{i.question}</span>
            {i.status !== "pass" && <span className="prepub-detail">{i.detail}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}
