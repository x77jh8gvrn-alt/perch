/**
 * Deterministic Canvas 2D renderer for the Visuals studio.
 * Draws in a 2x coordinate space of a 1200-wide logical canvas, so exported PNGs are exactly
 * 2400×1350, 1800×2250 or 2000×2000. Only local system fonts are used (no external font loads,
 * nothing that can taint the canvas).
 */
import {
  aspectSize,
  formatValue,
  getFontPair,
  getPreset,
  initialsFor,
  orderedBars,
  splitTitleHighlight,
  type Aspect,
  type ContrastColumn,
  type ThemePreset,
  type VisualDoc,
} from "./visualsModel";

type Ctx = CanvasRenderingContext2D;

interface Theme extends ThemePreset {
  accentSoft: string;
}

interface Fonts {
  sans: string;
  mono: string;
  display: string;
}

interface Env {
  ctx: Ctx;
  W: number;
  H: number;
  aspect: Aspect;
  t: Theme;
  f: Fonts;
  doc: VisualDoc;
  portrait: boolean;
}

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace("#", "").trim();
  if (h.length === 3) h = h.split("").map((c) => c + c).join("");
  const n = parseInt(h.slice(0, 6), 16);
  if (Number.isNaN(n)) return [139, 140, 255];
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

export function withAlpha(color: string, a: number): string {
  if (color.startsWith("rgba") || color.startsWith("rgb(")) return color;
  const [r, g, b] = hexToRgb(color);
  return `rgba(${r},${g},${b},${a})`;
}

function rr(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  const rad = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rad, y);
  ctx.arcTo(x + w, y, x + w, y + h, rad);
  ctx.arcTo(x + w, y + h, x, y + h, rad);
  ctx.arcTo(x, y + h, x, y, rad);
  ctx.arcTo(x, y, x + w, y, rad);
  ctx.closePath();
}

function wrap(ctx: Ctx, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) {
      out.push("");
      continue;
    }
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

function font(weight: number | string, size: number, family: string) {
  return `${weight} ${size}px ${family}`;
}

// ---------- Background ----------

function drawBackground(e: Env) {
  const { ctx, W, H, t, doc } = e;
  const g = ctx.createLinearGradient(0, 0, W * 0.6, H);
  g.addColorStop(0, t.bg2);
  g.addColorStop(0.55, t.bg);
  g.addColorStop(1, t.bg);
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, W, H);

  if (doc.texture === "glow" || doc.texture === "dots" || doc.texture === "grid") {
    const glow = ctx.createRadialGradient(W * 0.82, H * 0.05, 0, W * 0.82, H * 0.05, Math.max(W, H) * 0.75);
    glow.addColorStop(0, withAlpha(t.accent, t.dark ? (doc.texture === "glow" ? 0.22 : 0.12) : doc.texture === "glow" ? 0.16 : 0.08));
    glow.addColorStop(1, withAlpha(t.accent, 0));
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);
    const glow2 = ctx.createRadialGradient(W * 0.05, H * 1.0, 0, W * 0.05, H * 1.0, Math.max(W, H) * 0.6);
    glow2.addColorStop(0, withAlpha(t.accent, t.dark ? 0.08 : 0.05));
    glow2.addColorStop(1, withAlpha(t.accent, 0));
    ctx.fillStyle = glow2;
    ctx.fillRect(0, 0, W, H);
  }

  if (doc.texture === "dots") {
    ctx.fillStyle = withAlpha(t.fg, t.dark ? 0.09 : 0.1);
    const step = 28;
    for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) {
      ctx.beginPath();
      ctx.arc(x, y, 1.6, 0, Math.PI * 2);
      ctx.fill();
    }
  } else if (doc.texture === "grid") {
    ctx.strokeStyle = withAlpha(t.fg, t.dark ? 0.06 : 0.07);
    ctx.lineWidth = 1;
    const step = 48;
    ctx.beginPath();
    for (let x = 0; x <= W; x += step) {
      ctx.moveTo(x + 0.5, 0);
      ctx.lineTo(x + 0.5, H);
    }
    for (let y = 0; y <= H; y += step) {
      ctx.moveTo(0, y + 0.5);
      ctx.lineTo(W, y + 0.5);
    }
    ctx.stroke();
  }

  // Hairline frame
  ctx.strokeStyle = withAlpha(t.fg, t.dark ? 0.07 : 0.08);
  ctx.lineWidth = 2;
  rr(ctx, 1, 1, W - 2, H - 2, 0);
  ctx.stroke();
}

// ---------- Header & footer ----------

function drawEyebrow(e: Env, x: number, y: number): number {
  const { ctx, t, f, doc } = e;
  const text = doc.eyebrow.trim();
  if (!text) return y;
  ctx.fillStyle = t.accent;
  rr(ctx, x, y - 5, 26, 4, 2);
  ctx.fill();
  ctx.font = font(600, 17, f.mono);
  ctx.fillStyle = t.muted;
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  // letter spacing
  const label = text.toUpperCase();
  let cx = x + 40;
  for (const ch of label) {
    ctx.fillText(ch, cx, y - 3);
    cx += ctx.measureText(ch).width + 2.2;
  }
  ctx.textBaseline = "alphabetic";
  return y + 34;
}

interface TitleLayout {
  lines: { text: string; accent: boolean }[];
  size: number;
  lh: number;
}

function layoutTitle(e: Env, maxWidth: number, maxLines: number, baseSize: number): TitleLayout {
  const { ctx, f, doc } = e;
  const { lead, tail } = splitTitleHighlight(doc.title, doc.highlightSecond);
  let size = baseSize;
  for (;;) {
    ctx.font = font(750, size, f.display);
    const leadLines = lead ? wrap(ctx, lead, maxWidth) : [];
    ctx.font = font(750, size, f.display);
    const tailLines = tail ? wrap(ctx, tail, maxWidth) : [];
    const lines = [...leadLines.map((text) => ({ text, accent: false })), ...tailLines.map((text) => ({ text, accent: true }))];
    if (lines.length <= maxLines || size <= baseSize * 0.62) return { lines, size, lh: size * 1.12 };
    size -= 2;
  }
}

function drawTitle(e: Env, layout: TitleLayout, x: number, y: number): number {
  const { ctx, t, f } = e;
  ctx.textAlign = "left";
  ctx.font = font(750, layout.size, f.display);
  layout.lines.forEach((l, i) => {
    ctx.fillStyle = l.accent ? t.accent : t.fg;
    ctx.fillText(l.text, x, y + layout.size * 0.82 + i * layout.lh);
  });
  return y + layout.lines.length * layout.lh;
}

function drawFooter(e: Env) {
  const { ctx, W, H, t, f, doc } = e;
  if (!doc.showHandle) return;
  const y = H - 58;
  const x = 72;
  const handle = doc.handle.trim();
  // avatar
  const r = 17;
  const ag = ctx.createLinearGradient(x, y - r, x + r * 2, y + r);
  ag.addColorStop(0, t.accent2);
  ag.addColorStop(1, t.accent);
  ctx.fillStyle = ag;
  ctx.beginPath();
  ctx.arc(x + r, y, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = t.dark ? "#0b0c17" : "#ffffff";
  ctx.font = font(700, 14, f.sans);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(initialsFor(handle), x + r, y + 1);
  ctx.textBaseline = "alphabetic";
  ctx.textAlign = "left";
  ctx.fillStyle = t.fg;
  ctx.font = font(650, 21, f.sans);
  ctx.fillText(handle, x + r * 2 + 12, y + 7);
  const hw = ctx.measureText(handle).width;
  if (doc.tagline.trim()) {
    ctx.fillStyle = t.faint;
    ctx.font = font(450, 19, f.sans);
    ctx.fillText("·  " + doc.tagline.trim(), x + r * 2 + 24 + hw, y + 7);
  }
  if (doc.footerNote.trim()) {
    ctx.font = font(500, 17, f.mono);
    const noteW = ctx.measureText("▢  " + doc.footerNote.trim()).width;
    ctx.font = font(450, 19, f.sans);
    const leftEnd = x + r * 2 + 24 + ctx.measureText(handle).width + (doc.tagline.trim() ? ctx.measureText("·  " + doc.tagline.trim()).width + 12 : 0);
    if (W - 72 - noteW < leftEnd + 24) return;
    ctx.textAlign = "right";
    ctx.fillStyle = t.faint;
    ctx.font = font(500, 17, f.mono);
    ctx.fillText("▢  " + doc.footerNote.trim(), W - 72, y + 6);
    ctx.textAlign = "left";
  }
}

// ---------- Cards helpers ----------

function card(e: Env, x: number, y: number, w: number, h: number, highlight: boolean, radius = 26) {
  const { ctx, t } = e;
  ctx.save();
  if (highlight) {
    ctx.shadowColor = withAlpha(t.accent, t.dark ? 0.35 : 0.18);
    ctx.shadowBlur = 40;
    ctx.shadowOffsetY = 10;
  } else {
    ctx.shadowColor = "rgba(0,0,0," + (t.dark ? 0.35 : 0.06) + ")";
    ctx.shadowBlur = 24;
    ctx.shadowOffsetY = 8;
  }
  rr(ctx, x, y, w, h, radius);
  const g = ctx.createLinearGradient(x, y, x, y + h);
  if (highlight) {
    g.addColorStop(0, withAlpha(t.accent, t.dark ? 0.16 : 0.08));
    g.addColorStop(1, t.highlightCard);
  } else {
    g.addColorStop(0, t.card);
    g.addColorStop(1, t.card);
  }
  ctx.fillStyle = g;
  ctx.fill();
  ctx.restore();
  rr(ctx, x + 0.75, y + 0.75, w - 1.5, h - 1.5, radius);
  ctx.strokeStyle = highlight ? t.highlightBorder : t.cardBorder;
  ctx.lineWidth = highlight ? 2 : 1.5;
  ctx.stroke();
  // top inner sheen
  ctx.save();
  rr(ctx, x, y, w, h, radius);
  ctx.clip();
  const sheen = ctx.createLinearGradient(x, y, x, y + 80);
  sheen.addColorStop(0, withAlpha("#ffffff", t.dark ? 0.035 : 0.5));
  sheen.addColorStop(1, withAlpha("#ffffff", 0));
  ctx.fillStyle = sheen;
  ctx.fillRect(x, y, w, 80);
  ctx.restore();
}

function pill(e: Env, text: string, x: number, y: number, highlight: boolean): number {
  const { ctx, t, f } = e;
  if (!text.trim()) return 0;
  ctx.font = font(700, 14, f.mono);
  const label = text.toUpperCase();
  let w = 20;
  for (const ch of label) w += ctx.measureText(ch).width + 1.6;
  const h = 28;
  rr(ctx, x, y, w, h, 8);
  ctx.fillStyle = highlight ? t.accent : withAlpha(t.fg, t.dark ? 0.08 : 0.07);
  ctx.fill();
  ctx.fillStyle = highlight ? (t.dark ? "#0b0c17" : "#ffffff") : t.muted;
  ctx.textBaseline = "middle";
  let cx = x + 10;
  for (const ch of label) {
    ctx.fillText(ch, cx, y + h / 2 + 1);
    cx += ctx.measureText(ch).width + 1.6;
  }
  ctx.textBaseline = "alphabetic";
  return w;
}

function badgeIcon(e: Env, cx: number, cy: number, kind: "check" | "x", highlight: boolean) {
  const { ctx, t } = e;
  const r = 11;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  if (highlight) {
    ctx.fillStyle = withAlpha(t.accent, 0.22);
    ctx.fill();
    ctx.strokeStyle = t.accent;
  } else {
    ctx.fillStyle = withAlpha(t.fg, t.dark ? 0.06 : 0.06);
    ctx.fill();
    ctx.strokeStyle = withAlpha(t.muted, 0.7);
  }
  ctx.lineWidth = 1.8;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (kind === "check") {
    ctx.moveTo(cx - 5, cy);
    ctx.lineTo(cx - 1.5, cy + 3.8);
    ctx.lineTo(cx + 5.2, cy - 3.6);
  } else {
    ctx.moveTo(cx - 4, cy - 4);
    ctx.lineTo(cx + 4, cy + 4);
    ctx.moveTo(cx + 4, cy - 4);
    ctx.lineTo(cx - 4, cy + 4);
  }
  ctx.stroke();
}

// ---------- Templates ----------

function drawHeader(e: Env, maxWidth: number, baseSize: number, maxLines = 3): number {
  const top = e.portrait ? 96 : 78;
  let y = drawEyebrow(e, 72, top);
  if (e.doc.eyebrow.trim()) y += 14;
  const layout = layoutTitle(e, maxWidth, maxLines, baseSize);
  y = drawTitle(e, layout, 72, y);
  return y + (e.portrait ? 44 : 34);
}

function drawContrastColumn(e: Env, col: ContrastColumn, x: number, y: number, w: number, h: number, highlight: boolean) {
  const { ctx, t, f } = e;
  card(e, x, y, w, h, highlight);
  const pad = 34;
  const compact = h < 300;
  const tagY = y + (compact ? 22 : 30);
  pill(e, col.tag, x + pad, tagY, highlight);
  if (col.badge.trim()) {
    ctx.textAlign = "right";
    ctx.fillStyle = t.faint;
    ctx.font = font(500, 16, f.mono);
    ctx.fillText(col.badge, x + w - pad, tagY + 20);
    ctx.textAlign = "left";
  }
  const headY = y + (compact ? 84 : 108);
  ctx.fillStyle = highlight ? t.fg : t.muted;
  let hs = compact ? 30 : 32;
  ctx.font = font(700, hs, f.display);
  while (ctx.measureText(col.heading).width > w - pad * 2 && hs > 20) {
    hs -= 1;
    ctx.font = font(700, hs, f.display);
  }
  ctx.fillText(col.heading, x + pad, headY);

  const hasMetric = Boolean(col.metric.trim());
  const metricBlock = hasMetric ? (compact ? 70 : 104) : 24;
  const pts = col.points.filter((p) => p.trim());
  const listTop = headY + (compact ? 30 : 38);
  const listBottom = y + h - metricBlock;
  const avail = Math.max(20, listBottom - listTop);
  const step = Math.min(compact ? 36 : 50, avail / Math.max(1, pts.length));
  const fs = Math.max(15, Math.min(23, step * 0.62));
  let py = listTop + fs;
  for (const p of pts) {
    if (py > listBottom + fs) break;
    badgeIcon(e, x + pad + 11, py - fs * 0.32, highlight ? "check" : "x", highlight);
    ctx.fillStyle = highlight ? t.fg : t.muted;
    ctx.font = font(450, fs, f.sans);
    const lines = wrap(ctx, p, w - pad * 2 - 40).slice(0, 2);
    lines.forEach((l, i) => ctx.fillText(l, x + pad + 38, py + i * (fs + 5)));
    py += Math.max(step, lines.length * (fs + 5) + 8);
  }

  if (hasMetric) {
    const lineY = y + h - (compact ? 62 : 92);
    ctx.strokeStyle = withAlpha(t.fg, t.dark ? 0.08 : 0.1);
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x + pad, lineY);
    ctx.lineTo(x + w - pad, lineY);
    ctx.stroke();
    const metricSize = compact ? 40 : 46;
    ctx.fillStyle = highlight ? t.accent : t.muted;
    ctx.font = font(750, metricSize, f.display);
    const baseY = y + h - (compact ? 22 : 36);
    ctx.fillText(col.metric, x + pad, baseY);
    const mw = ctx.measureText(col.metric).width;
    ctx.fillStyle = t.faint;
    ctx.font = font(450, 17, f.sans);
    const label = wrap(ctx, col.metricLabel, w - pad * 2 - mw - 16)[0] ?? "";
    ctx.fillText(label, x + pad + mw + 12, baseY - 2);
  }
}

function drawContrast(e: Env) {
  const { W, H, doc } = e;
  const top = drawHeader(e, W - 144, e.portrait ? 60 : 52, e.portrait ? 4 : 2);
  const bottom = H - (doc.showHandle ? 104 : 64);
  const { left, right } = doc.contrast;
  if (e.aspect === "16:9") {
    const gap = 64;
    const colW = (W - 144 - gap) / 2;
    drawContrastColumn(e, left, 72, top, colW, bottom - top, false);
    drawContrastColumn(e, right, 72 + colW + gap, top, colW, bottom - top, true);
    arrowBubble(e, W / 2, top + (bottom - top) / 2);
  } else {
    const gap = 56;
    const h = (bottom - top - gap) / 2;
    drawContrastColumn(e, left, 72, top, W - 144, h, false);
    drawContrastColumn(e, right, 72, top + h + gap, W - 144, h, true);
    arrowBubble(e, W / 2, top + h + gap / 2, true);
  }
}

function arrowBubble(e: Env, cx: number, cy: number, down = false) {
  const { ctx, t } = e;
  ctx.save();
  ctx.shadowColor = withAlpha(t.accent, 0.45);
  ctx.shadowBlur = 22;
  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.fillStyle = t.dark ? "#15172e" : "#ffffff";
  ctx.fill();
  ctx.restore();
  ctx.beginPath();
  ctx.arc(cx, cy, 24, 0, Math.PI * 2);
  ctx.strokeStyle = t.highlightBorder;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.strokeStyle = t.accent;
  ctx.lineWidth = 2.6;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.beginPath();
  if (down) {
    ctx.moveTo(cx, cy - 9);
    ctx.lineTo(cx, cy + 9);
    ctx.moveTo(cx - 7, cy + 2);
    ctx.lineTo(cx, cy + 9);
    ctx.lineTo(cx + 7, cy + 2);
  } else {
    ctx.moveTo(cx - 9, cy);
    ctx.lineTo(cx + 9, cy);
    ctx.moveTo(cx + 2, cy - 7);
    ctx.lineTo(cx + 9, cy);
    ctx.lineTo(cx + 2, cy + 7);
  }
  ctx.stroke();
}

function drawBars(e: Env) {
  const { ctx, W, H, t, f, doc } = e;
  const top0 = e.portrait ? 96 : 78;
  let y = drawEyebrow(e, 72, top0);
  if (doc.eyebrow.trim()) y += 14;
  const heroW = doc.bars.hero.trim() ? 300 : 0;
  const layout = layoutTitle(e, W - 144 - heroW - 30, e.portrait ? 4 : 3, e.portrait ? 62 : 56);
  const titleBottom = drawTitle(e, layout, 72, y);
  if (heroW) {
    ctx.textAlign = "right";
    ctx.fillStyle = t.accent;
    ctx.font = font(750, e.portrait ? 92 : 84, f.display);
    ctx.fillText(doc.bars.hero, W - 72, y + 70);
    ctx.fillStyle = t.muted;
    ctx.font = font(450, 17, f.sans);
    const cap = wrap(ctx, doc.bars.heroCaption, 280).slice(0, 2);
    cap.forEach((l, i) => ctx.fillText(l, W - 72, y + 100 + i * 22));
    ctx.textAlign = "left";
  }
  const top = Math.max(titleBottom, heroW ? y + 100 + 30 : 0) + (e.portrait ? 50 : 30);
  const bottom = H - (doc.showHandle ? 104 : 64);
  const rows = orderedBars(doc.bars);
  const n = Math.max(1, rows.length);
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 0.0001);
  const leaderIdx = doc.bars.highlightLeader ? rows.reduce((best, r, i) => (r.value > rows[best].value ? i : best), 0) : -1;

  const labelW = e.portrait ? 300 : 330;
  const valueW = 110;
  const barX = 72 + labelW;
  const barMax = W - 72 - valueW - barX;
  const rowH = (bottom - top) / n;
  const barH = Math.min(e.portrait ? 30 : 22, rowH * 0.34);

  rows.forEach((r, i) => {
    const cy = top + rowH * i + rowH / 2;
    const leader = i === leaderIdx;
    // label
    ctx.textAlign = "right";
    ctx.font = font(leader ? 700 : 550, e.portrait ? 26 : 23, f.sans);
    const lw = ctx.measureText(r.label).width;
    if (leader) {
      const pw = lw + 44;
      rr(ctx, barX - 22 - pw, cy - 21, pw, 42, 12);
      ctx.fillStyle = withAlpha(t.accent, t.dark ? 0.18 : 0.12);
      ctx.fill();
      ctx.strokeStyle = withAlpha(t.accent, 0.35);
      ctx.lineWidth = 1;
      ctx.stroke();
      ctx.fillStyle = t.accent;
      ctx.beginPath();
      ctx.arc(barX - 22 - pw + 18, cy, 4, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = leader ? t.fg : t.muted;
    ctx.fillText(r.label, barX - 22 - (leader ? 14 : 0), cy + (r.caption ? -2 : 8));
    if (r.caption) {
      ctx.fillStyle = t.faint;
      ctx.font = font(450, 15, f.sans);
      ctx.fillText(r.caption, barX - 22 - (leader ? 14 : 0), cy + 20);
    }
    ctx.textAlign = "left";

    // track + bar
    rr(ctx, barX, cy - barH / 2, barMax, barH, barH / 2);
    ctx.fillStyle = t.track;
    ctx.fill();
    const bw = Math.max(barH, (Math.abs(r.value) / max) * barMax);
    ctx.save();
    if (leader) {
      ctx.shadowColor = withAlpha(t.accent, 0.55);
      ctx.shadowBlur = 26;
    }
    const g = ctx.createLinearGradient(barX, 0, barX + bw, 0);
    if (leader) {
      g.addColorStop(0, withAlpha(t.accent, 0.75));
      g.addColorStop(1, t.accent2);
    } else {
      g.addColorStop(0, withAlpha(t.accent, t.dark ? 0.38 : 0.4));
      g.addColorStop(1, withAlpha(t.accent, t.dark ? 0.62 : 0.62));
    }
    rr(ctx, barX, cy - barH / 2, bw, barH, barH / 2);
    ctx.fillStyle = g;
    ctx.fill();
    ctx.restore();

    ctx.fillStyle = leader ? t.accent : t.muted;
    ctx.font = font(leader ? 750 : 600, e.portrait ? 28 : 25, f.sans);
    ctx.textAlign = "right";
    ctx.fillText(formatValue(r.value) + r.suffix, W - 72, cy + 9);
    ctx.textAlign = "left";
  });
}

function drawTimeline(e: Env) {
  const { ctx, W, H, t, f, doc } = e;
  const top = drawHeader(e, W - 144, e.portrait ? 64 : 58);
  const bottom = H - (doc.showHandle ? 104 : 64);
  const rows = doc.timeline.rows;
  const n = Math.max(1, rows.length);
  const x = 150;
  const rowH = (bottom - top) / n;
  ctx.strokeStyle = withAlpha(t.accent, 0.35);
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(x, top + rowH * 0.3);
  ctx.lineTo(x, top + rowH * (n - 1) + rowH * 0.3);
  ctx.stroke();
  rows.forEach((r, i) => {
    const cy = top + rowH * i + rowH * 0.3;
    ctx.save();
    ctx.shadowColor = withAlpha(t.accent, 0.5);
    ctx.shadowBlur = 18;
    ctx.beginPath();
    ctx.arc(x, cy, 13, 0, Math.PI * 2);
    ctx.fillStyle = t.accent;
    ctx.fill();
    ctx.restore();
    ctx.beginPath();
    ctx.arc(x, cy, 6, 0, Math.PI * 2);
    ctx.fillStyle = t.bg;
    ctx.fill();

    ctx.textAlign = "right";
    ctx.fillStyle = t.accent;
    ctx.font = font(600, 18, f.mono);
    ctx.fillText(r.when.toUpperCase(), x - 34, cy + 6);
    ctx.textAlign = "left";

    const cardX = x + 40;
    const cardW = W - 72 - cardX;
    const cardH = Math.max(56, Math.min(rowH - 14, e.portrait ? 150 : 104));
    const cardY = cy - cardH / 2;
    card(e, cardX, cardY, cardW, cardH, i === rows.length - 1, 18);
    const titleSize = Math.min(e.portrait ? 32 : 28, cardH * 0.36);
    const detailSize = Math.min(e.portrait ? 23 : 20, cardH * 0.26);
    ctx.fillStyle = t.fg;
    ctx.font = font(700, titleSize, f.display);
    if (r.detail && cardH >= 50) {
      ctx.fillText(wrap(ctx, r.title, cardW - 56)[0] ?? "", cardX + 28, cardY + cardH * 0.44);
      ctx.fillStyle = t.muted;
      ctx.font = font(450, detailSize, f.sans);
      const dl = wrap(ctx, r.detail, cardW - 56).slice(0, cardH > 120 ? 2 : 1);
      dl.forEach((l, k) => ctx.fillText(l, cardX + 28, cardY + cardH * 0.74 + k * (detailSize + 4)));
    } else {
      ctx.textBaseline = "middle";
      ctx.fillText(wrap(ctx, r.title, cardW - 56)[0] ?? "", cardX + 28, cardY + cardH / 2 + 1);
      ctx.textBaseline = "alphabetic";
    }
  });
}

function drawStat(e: Env) {
  const { ctx, W, H, t, f, doc } = e;
  const top0 = e.portrait ? 110 : 84;
  let y = drawEyebrow(e, 72, top0);
  if (doc.eyebrow.trim()) y += e.portrait ? 60 : 36;
  const hero = doc.stat.hero || "0";
  let hs = e.portrait ? 280 : 150;
  ctx.font = font(800, hs, f.display);
  while (ctx.measureText(hero).width > W - 160 && hs > 80) {
    hs -= 8;
    ctx.font = font(800, hs, f.display);
  }
  ctx.save();
  ctx.shadowColor = withAlpha(t.accent, t.dark ? 0.45 : 0.2);
  ctx.shadowBlur = 50;
  const g = ctx.createLinearGradient(72, y, 72 + ctx.measureText(hero).width, y + hs);
  g.addColorStop(0, t.accent2);
  g.addColorStop(1, t.accent);
  ctx.fillStyle = g;
  ctx.fillText(hero, 72, y + hs * 0.82);
  ctx.restore();
  y += hs * 0.82 + 20;
  if (doc.stat.heroCaption) {
    ctx.fillStyle = t.muted;
    ctx.font = font(500, 26, f.sans);
    ctx.fillText(doc.stat.heroCaption, 74, y + 26);
    y += 56;
  }
  const layout = layoutTitle(e, W - 144, 3, e.portrait ? 58 : 42);
  y += e.portrait ? 16 : 8;
  y = drawTitle(e, layout, 72, y);
  y += e.portrait ? 30 : 18;
  const pts = doc.stat.points.filter((p) => p.trim());
  const limit = H - (doc.showHandle ? 100 : 56);
  const step = Math.min(44, Math.max(28, (limit - y) / Math.max(1, pts.length)));
  const fs = Math.min(24, step * 0.62);
  for (const p of pts) {
    if (y + step > limit + 8) break;
    badgeIcon(e, 86, y + step * 0.42, "check", true);
    ctx.fillStyle = t.fg;
    ctx.font = font(450, fs, f.sans);
    ctx.fillText(wrap(ctx, p, W - 200)[0] ?? "", 112, y + step * 0.42 + fs * 0.36);
    y += step;
  }
  void H;
}

function drawQuote(e: Env) {
  const { ctx, W, H, t, f, doc } = e;
  const top0 = e.portrait ? 110 : 84;
  let y = drawEyebrow(e, 72, top0);
  // big quote mark
  ctx.fillStyle = withAlpha(t.accent, 0.85);
  ctx.font = font(800, 180, f.display);
  ctx.fillText("“", 64, y + 170);
  y += e.portrait ? 230 : 170;
  const q = doc.quote.quote;
  let size = e.portrait ? 72 : 64;
  let lines: string[] = [];
  for (;;) {
    ctx.font = font(700, size, f.display);
    lines = wrap(ctx, q, W - 160);
    if (lines.length <= (e.portrait ? 8 : 5) || size < 34) break;
    size -= 2;
  }
  ctx.fillStyle = t.fg;
  lines.forEach((l, i) => ctx.fillText(l, 76, y + size * 0.8 + i * size * 1.16));
  y += lines.length * size * 1.16 + 40;
  if (doc.quote.author.trim()) {
    ctx.fillStyle = t.accent;
    rr(ctx, 78, y + 8, 36, 4, 2);
    ctx.fill();
    ctx.fillStyle = t.fg;
    ctx.font = font(650, 26, f.sans);
    ctx.fillText(doc.quote.author, 128, y + 18);
    if (doc.quote.tag.trim()) {
      const aw = ctx.measureText(doc.quote.author).width;
      ctx.fillStyle = t.faint;
      ctx.font = font(450, 22, f.sans);
      ctx.fillText("·  " + doc.quote.tag, 140 + aw, y + 18);
    }
  }
  void H;
}

function drawRanked(e: Env) {
  const { ctx, W, H, t, f, doc } = e;
  const top = drawHeader(e, W - 144, e.portrait ? 64 : 56);
  const bottom = H - (doc.showHandle ? 104 : 64);
  const rows = doc.ranked.rows;
  const n = Math.max(1, rows.length);
  const gap = 14;
  const rowH = Math.min(e.portrait ? 150 : 96, (bottom - top - gap * (n - 1)) / n);
  rows.forEach((r, i) => {
    const y = top + i * (rowH + gap);
    card(e, 72, y, W - 144, rowH, i === 0, 18);
    const num = String(i + 1).padStart(2, "0");
    ctx.fillStyle = i === 0 ? t.accent : withAlpha(t.accent, 0.7);
    ctx.font = font(700, Math.min(40, rowH * 0.46), f.mono);
    ctx.textBaseline = "middle";
    ctx.fillText(num, 104, y + rowH / 2 + 1);
    ctx.textBaseline = "alphabetic";
    const tx = 190;
    ctx.fillStyle = t.fg;
    ctx.font = font(700, Math.min(30, rowH * 0.34), f.display);
    if (r.subtitle) {
      ctx.fillText(r.title, tx, y + rowH * 0.44);
      ctx.fillStyle = t.muted;
      ctx.font = font(450, Math.min(21, rowH * 0.24), f.sans);
      ctx.fillText(wrap(ctx, r.subtitle, W - 144 - tx + 72 - 110)[0] ?? "", tx, y + rowH * 0.74);
    } else {
      ctx.textBaseline = "middle";
      ctx.fillText(r.title, tx, y + rowH / 2 + 1);
      ctx.textBaseline = "alphabetic";
    }
  });
}

/** Render the graphic at export resolution onto the given canvas. */
export function renderVisual(canvas: HTMLCanvasElement, doc: VisualDoc) {
  const { w, h } = aspectSize(doc.aspect);
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const preset = getPreset(doc.preset);
  const accent = doc.accentOverride && /^#[0-9a-f]{6}$/i.test(doc.accentOverride) ? doc.accentOverride : preset.accent;
  const t: Theme = {
    ...preset,
    accent,
    accent2: doc.accentOverride ? accent : preset.accent2,
    accentSoft: withAlpha(accent, 0.16),
    highlightBorder: doc.accentOverride ? withAlpha(accent, 0.55) : preset.highlightBorder,
  };
  const fp = getFontPair(doc.fontPair);
  const e: Env = {
    ctx,
    W: w / 2,
    H: h / 2,
    aspect: doc.aspect,
    t,
    f: { sans: fp.sans, mono: fp.mono, display: fp.display },
    doc,
    portrait: doc.aspect !== "16:9",
  };
  ctx.setTransform(2, 0, 0, 2, 0, 0);
  ctx.textBaseline = "alphabetic";
  drawBackground(e);
  switch (doc.template) {
    case "contrast":
      drawContrast(e);
      break;
    case "bars":
      drawBars(e);
      break;
    case "timeline":
      drawTimeline(e);
      break;
    case "stat":
      drawStat(e);
      break;
    case "quote":
      drawQuote(e);
      break;
    case "ranked":
      drawRanked(e);
      break;
  }
  drawFooter(e);
}

export function canvasToBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error("Could not render PNG"))), "image/png");
  });
}
