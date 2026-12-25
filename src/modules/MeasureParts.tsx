import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ChevronDown, Image as ImageIcon, Lightbulb, PenLine, Split, Wand2 } from "lucide-react";
import { v2Label, type V2Link } from "../lib/measureView";
import { fmtNum } from "../components/ui";
import type { PublishedPost } from "../lib/types";

export type RepurposeAction = "v2" | "rewrite" | "visual" | "split" | "idea";

const ACTIONS: { id: RepurposeAction; label: string; hint: string; icon: typeof Wand2 }[] = [
  { id: "v2", label: "Draft V2", hint: "Same post in Studio, linked to this one", icon: Wand2 },
  { id: "rewrite", label: "Rewrite with new hook", hint: "Keep the point, replace the first line", icon: PenLine },
  { id: "visual", label: "Turn into Visual", hint: "Card with the headline and numbers filled in", icon: ImageIcon },
  { id: "split", label: "Split into 5 posts", hint: "Five angles in 1 Idea = 5 Posts", icon: Split },
  { id: "idea", label: "Save as idea", hint: "Keep it in the Idea Bank for later", icon: Lightbulb },
];

export function RepurposeMenu({ onPick, label = "Repurpose", skip }: { onPick: (a: RepurposeAction) => void; label?: string; skip?: RepurposeAction }) {
  const [at, setAt] = useState<DOMRect | null>(null);
  const button = useRef<HTMLButtonElement>(null);
  const menu = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at) return;
    const close = () => setAt(null);
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node;
      if (!menu.current?.contains(t) && !button.current?.contains(t)) close();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        close();
        button.current?.focus();
      }
      if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
      e.preventDefault();
      const items = [...(menu.current?.querySelectorAll("button") ?? [])];
      const i = items.indexOf(document.activeElement as HTMLButtonElement);
      items[(i + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length]?.focus();
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [at]);

  // Placed on the page body, so the scrolling log does not cut it off. Opens upward near the bottom edge.
  useLayoutEffect(() => {
    const el = menu.current;
    if (!el || !at) return;
    const below = at.bottom + 6 + el.offsetHeight <= window.innerHeight - 8;
    el.style.top = Math.max(8, below ? at.bottom + 6 : at.top - 6 - el.offsetHeight) + "px";
    el.style.left = Math.max(8, Math.min(at.right - el.offsetWidth, window.innerWidth - el.offsetWidth - 8)) + "px";
    el.querySelector("button")?.focus({ preventScroll: true });
  }, [at]);

  return (
    <>
      <button ref={button} className="studio-mini-btn" aria-haspopup="menu" aria-expanded={at !== null} onClick={(e) => setAt(at ? null : e.currentTarget.getBoundingClientRect())}>
        {label} <ChevronDown size={12} />
      </button>
      {at &&
        createPortal(
          <div ref={menu} className="ms-menu" role="menu" aria-label="Repurpose this post">
            {ACTIONS.filter((a) => a.id !== skip).map(({ id, label: name, hint, icon: Icon }) => (
              <button key={id} role="menuitem" onClick={() => { setAt(null); onPick(id); }}>
                <Icon size={14} />
                <span><strong>{name}</strong><span className="muted">{hint}</span></span>
              </button>
            ))}
          </div>,
          document.body,
        )}
    </>
  );
}

/** Whether the V2 beat its original. Shown on both posts. */
export function V2Badge({ link }: { link: V2Link<PublishedPost> | undefined }) {
  if (!link) return null;
  const tone = link.ratio === null ? "slate" : link.beat ? "emerald" : link.settling ? "slate" : "amber";
  return (
    <span className={"sc-badge plan-tone-" + tone} title={"Original: " + fmtNum(link.original.views) + " views. V2: " + fmtNum(link.v2.views) + " views." + (link.settling ? " The V2 is less than a day old, so its views are still climbing." : "")}>
      {v2Label(link)}
    </span>
  );
}

export function SectionHead({ icon, title, note, children }: { icon: ReactNode; title: string; note?: ReactNode; children?: ReactNode }) {
  return (
    <header className="ms-head">
      <h2 className="sc-title">{icon} {title}</h2>
      {note && <span className="muted ms-head-note">{note}</span>}
      {children && <div className="ms-head-actions">{children}</div>}
    </header>
  );
}
