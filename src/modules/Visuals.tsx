import { useEffect, useRef, useState } from "react";
import { Download } from "lucide-react";
import { Card, Notice } from "../components/ui";
import { useRows } from "../lib/hooks";
import type { Profile } from "../lib/types";

type Template = "contrast" | "timeline" | "bars" | "stat" | "beforeafter";
export type Aspect = "16:9" | "4:5";

const TEMPLATES: [Template, string][] = [
  ["contrast", "2-Column Contrast Card"],
  ["timeline", "Timeline / Journey Card"],
  ["bars", "Bar Comparison Chart"],
  ["stat", "Punchy Stat / Quote Card"],
  ["beforeafter", "Before / After Contrast Card"],
];

const SIZES: Record<Aspect, { w: number; h: number }> = {
  "16:9": { w: 1200, h: 675 },
  "4:5": { w: 900, h: 1125 },
};
const SCALE = 2;

interface Theme {
  bg: string;
  fg: string;
  accent: string;
}

function wrap(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      const test = line ? line + " " + w : w;
      if (ctx.measureText(test).width > maxWidth && line) {
        out.push(line);
        line = w;
      } else line = test;
    }
    out.push(line);
  }
  return out;
}

function drawLines(ctx: CanvasRenderingContext2D, lines: string[], x: number, y: number, lh: number, align: CanvasTextAlign = "left") {
  ctx.textAlign = align;
  lines.forEach((l, i) => ctx.fillText(l, x, y + i * lh));
}

const FONT = '-apple-system, BlinkMacSystemFont, "SF Pro Display", "Helvetica Neue", sans-serif';

export function drawCard(
  canvas: HTMLCanvasElement,
  template: Template,
  title: string,
  itemsText: string,
  footer: string,
  theme: Theme,
  aspect: Aspect = "16:9",
) {
  const { w: W, h: H } = SIZES[aspect] ?? SIZES["16:9"];
  canvas.width = W * SCALE;
  canvas.height = H * SCALE;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  ctx.setTransform(SCALE, 0, 0, SCALE, 0, 0);
  ctx.fillStyle = theme.bg;
  ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = theme.accent;
  ctx.fillRect(0, 0, W, 10);

  ctx.fillStyle = theme.fg;
  ctx.font = "700 52px " + FONT;
  const titleLines = wrap(ctx, title, W - 140).slice(0, 2);
  drawLines(ctx, titleLines, 70, 110, 62);
  const top = 110 + titleLines.length * 62 + 10;

  const items = itemsText.split("\n").map((s) => s.trim()).filter(Boolean);

  if (template === "contrast") {
    const cols: [string, string[]][] = [[], []].map(() => ["", []]) as [string, string[]][];
    let side = 0;
    for (const it of items) {
      if (it.startsWith("##")) {
        side = cols[0][0] ? 1 : 0;
        cols[side][0] = it.replace(/^##\s*/, "");
      } else cols[side][1].push(it.replace(/^[-•]\s*/, ""));
    }
    const colW = (W - 140 - 30) / 2;
    cols.forEach(([head, lines], i) => {
      const x = 70 + i * (colW + 30);
      ctx.globalAlpha = i === 0 ? 0.08 : 0.16;
      ctx.fillStyle = theme.accent;
      roundRect(ctx, x, top, colW, H - top - 90, 20);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = theme.accent;
      ctx.font = "700 34px " + FONT;
      ctx.textAlign = "left";
      ctx.fillText(head, x + 30, top + 56);
      ctx.fillStyle = theme.fg;
      ctx.font = "400 28px " + FONT;
      let y = top + 110;
      for (const l of lines) {
        const wrapped = wrap(ctx, l, colW - 90);
        ctx.fillText("•", x + 30, y);
        drawLines(ctx, wrapped, x + 56, y, 36);
        y += wrapped.length * 36 + 14;
      }
    });
  } else if (template === "timeline") {
    const x = 110;
    ctx.strokeStyle = theme.accent;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, top + 10);
    ctx.lineTo(x, H - 100);
    ctx.stroke();
    const step = Math.min(90, (H - 110 - top) / Math.max(1, items.length));
    items.forEach((it, i) => {
      const y = top + 30 + i * step;
      const [when, what] = it.includes("|") ? it.split("|").map((s) => s.trim()) : ["", it];
      ctx.fillStyle = theme.bg;
      ctx.beginPath();
      ctx.arc(x, y - 10, 14, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = theme.accent;
      ctx.lineWidth = 5;
      ctx.stroke();
      ctx.textAlign = "left";
      if (when) {
        ctx.fillStyle = theme.accent;
        ctx.font = "700 28px " + FONT;
        ctx.fillText(when, x + 40, y);
      }
      ctx.fillStyle = theme.fg;
      ctx.font = "400 30px " + FONT;
      ctx.fillText(wrap(ctx, what, W - x - 140)[0] ?? "", x + (when ? 230 : 40), y);
    });
  } else if (template === "bars") {
    const rows = items.map((it) => {
      const [label, value] = it.includes("|") ? it.split("|").map((s) => s.trim()) : [it, "0"];
      return { label, value: Number(value.replace(/[^\d.-]/g, "")) || 0, raw: value };
    });
    const max = Math.max(1, ...rows.map((r) => r.value));
    const labelW = 260;
    const step = Math.min(80, (H - 110 - top) / Math.max(1, rows.length));
    rows.forEach((r, i) => {
      const y = top + 10 + i * step;
      ctx.fillStyle = theme.fg;
      ctx.font = "500 26px " + FONT;
      ctx.textAlign = "right";
      ctx.fillText(r.label, 70 + labelW - 20, y + step * 0.55);
      ctx.textAlign = "left";
      const barMax = W - 140 - labelW - 140;
      ctx.fillStyle = theme.accent;
      ctx.globalAlpha = i === 0 ? 1 : 0.55;
      roundRect(ctx, 70 + labelW, y + step * 0.15, Math.max(4, (r.value / max) * barMax), step * 0.6, 8);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.fillStyle = theme.fg;
      ctx.font = "600 26px " + FONT;
      ctx.fillText(r.raw, 70 + labelW + Math.max(4, (r.value / max) * barMax) + 16, y + step * 0.55);
    });
  } else if (template === "beforeafter") {
    // Stacked layout on 4:5, side-by-side on 16:9. Format: "## Before" / lines / "## After" / lines.
    const sides: { head: string; lines: string[] }[] = [
      { head: "Before", lines: [] },
      { head: "After", lines: [] },
    ];
    let side = 0;
    let seen = 0;
    for (const it of items) {
      if (it.startsWith("##")) {
        side = seen === 0 ? 0 : 1;
        seen++;
        sides[side].head = it.replace(/^##\s*/, "");
      } else sides[side].lines.push(it.replace(/^[-•]\s*/, ""));
    }
    const stacked = H > W;
    const gap = 28;
    const availH = H - top - 90;
    sides.forEach((sd, i) => {
      const boxW = stacked ? W - 140 : (W - 140 - gap) / 2;
      const boxH = stacked ? (availH - gap) / 2 : availH;
      const x = stacked ? 70 : 70 + i * (boxW + gap);
      const y = stacked ? top + i * (boxH + gap) : top;
      ctx.globalAlpha = i === 0 ? 0.07 : 0.18;
      ctx.fillStyle = i === 0 ? theme.fg : theme.accent;
      roundRect(ctx, x, y, boxW, boxH, 22);
      ctx.fill();
      ctx.globalAlpha = 1;
      ctx.textAlign = "left";
      ctx.fillStyle = i === 0 ? theme.fg : theme.accent;
      ctx.font = "800 36px " + FONT;
      ctx.fillText((i === 0 ? "◀ " : "▶ ") + sd.head, x + 32, y + 58);
      ctx.fillStyle = theme.fg;
      ctx.font = "400 28px " + FONT;
      let ly = y + 112;
      for (const l of sd.lines) {
        if (ly > y + boxH - 20) break;
        const wrapped = wrap(ctx, l, boxW - 96);
        ctx.fillText("•", x + 32, ly);
        drawLines(ctx, wrapped, x + 60, ly, 36);
        ly += wrapped.length * 36 + 14;
      }
    });
    if (!stacked) {
      ctx.fillStyle = theme.accent;
      ctx.font = "800 44px " + FONT;
      ctx.textAlign = "center";
      ctx.fillText("→", W / 2, top + availH / 2 + 14);
    }
  } else {
    const stat = items[0] ?? "";
    const caption = items.slice(1).join("\n");
    ctx.textAlign = "center";
    ctx.fillStyle = theme.accent;
    ctx.font = "800 " + (stat.length > 40 ? 56 : stat.length > 18 ? 80 : 150) + "px " + FONT;
    const statLines = wrap(ctx, stat, W - 160).slice(0, 3);
    const startY = top + (statLines.length > 1 ? 70 : 150);
    drawLines(ctx, statLines, W / 2, startY, stat.length > 18 ? 70 : 150, "center");
    ctx.fillStyle = theme.fg;
    ctx.font = "400 32px " + FONT;
    const capLines = wrap(ctx, caption, W - 220).slice(0, 3);
    drawLines(ctx, capLines, W / 2, startY + statLines.length * (stat.length > 18 ? 70 : 150) + 10, 44, "center");
  }

  ctx.fillStyle = theme.fg;
  ctx.globalAlpha = 0.6;
  ctx.font = "500 24px " + FONT;
  ctx.textAlign = "left";
  ctx.fillText(footer, 70, H - 40);
  ctx.globalAlpha = 1;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

const DEFAULT_ITEMS: Record<Template, string> = {
  contrast: "## Before\n- First point\n- Second point\n## After\n- First point\n- Second point",
  timeline: "Year 1 | First stop\nYear 2 | Second stop\nYear 3 | Third stop",
  bars: "Option A | 120\nOption B | 80\nOption C | 45",
  stat: "10x\nA short caption that explains the number",
  beforeafter: "## Before: Day 1\n- 3,300 followers\n- 89% quote-tweets\n- Median 84 views\n## After: Day 30\n- Standalone originals\n- Evening posting window\n- Pinned intro live",
};

const HINTS: Record<Template, string> = {
  contrast: "Start each column with ## Heading, then one item per line starting with -.",
  timeline: "One entry per line: label | description.",
  bars: "One bar per line: label | value.",
  stat: "First line is the big stat or quote, the rest is the caption.",
  beforeafter: "Start each half with ## Heading (e.g. ## Before: Day 1), then one point per line starting with -.",
};

export function Visuals() {
  const profiles = useRows<Profile>("profiles");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [template, setTemplate] = useState<Template>("contrast");
  const [title, setTitle] = useState("Your title here");
  const [items, setItems] = useState(DEFAULT_ITEMS.contrast);
  const [footer, setFooter] = useState("");
  const [theme, setTheme] = useState<Theme>({ bg: "#0b0f14", fg: "#f5f5f7", accent: "#4da3ff" });
  const [saved, setSaved] = useState<string | null>(null);
  const [aspect, setAspect] = useState<Aspect>("16:9");

  const handle = profiles.rows[0]?.handle;
  const footerText = footer || (handle ? (handle.startsWith("@") ? handle : "@" + handle) : "");

  useEffect(() => {
    if (canvasRef.current) drawCard(canvasRef.current, template, title, items, footerText, theme, aspect);
  }, [template, title, items, footerText, theme, aspect]);

  const exportPng = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    drawCard(canvas, template, title, items, footerText, theme, aspect);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "perch-" + template + "-" + Date.now() + ".png";
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      setSaved("Exported " + canvas.width + "×" + canvas.height + " PNG.");
    }, "image/png");
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[360px_minmax(0,1fr)]">
      <Card title="Card & Chart Studio">
        <span className="label">Template</span>
        <div className="mb-3 flex flex-wrap gap-2">
          {TEMPLATES.map(([id, label]) => (
            <button
              key={id}
              className={"chip " + (template === id ? "chip-active" : "")}
              onClick={() => {
                setTemplate(id);
                setItems(DEFAULT_ITEMS[id]);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <label className="mb-3 block">
          <span className="label">Title</span>
          <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} />
        </label>
        <label className="mb-3 block">
          <span className="label">Items</span>
          <textarea className="input" rows={8} value={items} onChange={(e) => setItems(e.target.value)} />
          <span className="muted text-[12px]">{HINTS[template]}</span>
        </label>
        <label className="mb-3 block">
          <span className="label">Footer handle</span>
          <input className="input" placeholder={handle || "@yourhandle"} value={footer} onChange={(e) => setFooter(e.target.value)} />
        </label>
        <div className="mb-3 grid grid-cols-3 gap-2">
          {(
            [
              ["bg", "Background"],
              ["fg", "Text"],
              ["accent", "Accent"],
            ] as [keyof Theme, string][]
          ).map(([k, label]) => (
            <label key={k} className="text-center">
              <span className="label">{label}</span>
              <input type="color" className="h-9 w-full cursor-pointer rounded-md border" style={{ borderColor: "var(--border)" }} value={theme[k]} onChange={(e) => setTheme({ ...theme, [k]: e.target.value })} />
            </label>
          ))}
        </div>
        <div className="mb-3 flex flex-wrap gap-2">
          <button className="btn" onClick={() => setTheme({ bg: "#0b0f14", fg: "#f5f5f7", accent: "#4da3ff" })}>Dark</button>
          <button className="btn" onClick={() => setTheme({ bg: "#faf9f6", fg: "#1d1d1f", accent: "#c2410c" })}>Light</button>
        </div>
        <div className="mb-3">
          <span className="label">Aspect ratio</span>
          <div className="flex gap-2">
            <button className={"chip " + (aspect === "16:9" ? "chip-active" : "")} onClick={() => setAspect("16:9")}>16:9 · 2400×1350</button>
            <button className={"chip " + (aspect === "4:5" ? "chip-active" : "")} onClick={() => setAspect("4:5")}>4:5 · 1800×2250 (mobile)</button>
          </div>
        </div>
        <button className="btn btn-primary" onClick={exportPng}>
          <Download size={14} /> Export 2x PNG ({aspect === "16:9" ? "2400×1350" : "1800×2250"})
        </button>
        {saved && <div className="mt-3"><Notice tone="ok">{saved}</Notice></div>}
      </Card>
      <Card title="Preview">
        <canvas ref={canvasRef} className="w-full rounded-lg border" style={{ borderColor: "var(--border)", aspectRatio: aspect === "16:9" ? "16 / 9" : "4 / 5", maxWidth: aspect === "4:5" ? 520 : undefined, margin: "0 auto" }} />
        <p className="muted mt-2 text-[12px]">{aspect === "16:9" ? "Exports at 2400×1350 (2x of 1200×675)" : "Exports at 1800×2250 (2x of 900×1125), optimized for the mobile timeline"}, rendered locally.</p>
      </Card>
    </div>
  );
}
