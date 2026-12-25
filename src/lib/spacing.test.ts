import { describe, expect, it } from "vitest";
import {
  auditionStatus,
  collidesWithSpacing,
  formatDuration,
  isExpired,
  isMovingTrain,
  latestPublishedAt,
  replyCapStatus,
  spacingStatus,
  viewsPerHour,
} from "./spacing";

const NOW = Date.parse("2026-12-25T18:00:00Z");
const ago = (h: number) => new Date(NOW - h * 3600_000).toISOString();

describe("4-hour Spacing Guard", () => {
  it("is safe with no published posts", () => {
    expect(spacingStatus([], NOW).safe).toBe(true);
  });

  it("blocks within 4 hours and reports the remaining time", () => {
    const s = spacingStatus([ago(1.5), ago(9)], NOW);
    expect(s.safe).toBe(false);
    expect(s.remainingMs).toBe(2.5 * 3600_000);
    expect(s.nextSafeAt).toBe(NOW + 2.5 * 3600_000);
  });

  it("is safe exactly 4 hours after the last post", () => {
    expect(spacingStatus([ago(4)], NOW).safe).toBe(true);
  });

  it("ignores future timestamps when checking the guard", () => {
    expect(spacingStatus([ago(-2)], NOW).safe).toBe(true);
    expect(latestPublishedAt([ago(-2), ago(3)])).toBe(NOW + 2 * 3600_000);
  });

  it("detects collisions around a candidate slot", () => {
    expect(collidesWithSpacing(NOW, [ago(3)])).toBe(true);
    expect(collidesWithSpacing(NOW, [ago(5)])).toBe(false);
  });
});

describe("2-hour Audition Window", () => {
  it("is active during the first 2 hours", () => {
    const a = auditionStatus(ago(0.5), NOW);
    expect(a.active).toBe(true);
    expect(a.remainingMs).toBe(1.5 * 3600_000);
    expect(a.progress).toBeCloseTo(0.25);
  });

  it("ends after 2 hours", () => {
    const a = auditionStatus(ago(2), NOW);
    expect(a.active).toBe(false);
    expect(a.remainingMs).toBe(0);
  });
});

describe("Moving train, expiry, reply cap", () => {
  it("treats posts under 2 hours old as moving trains", () => {
    expect(isMovingTrain(ago(1.9), NOW)).toBe(true);
    expect(isMovingTrain(ago(2), NOW)).toBe(false);
  });

  it("expires posts after 48 hours", () => {
    expect(isExpired(ago(47), NOW)).toBe(false);
    expect(isExpired(ago(48), NOW)).toBe(true);
  });

  it("computes views per hour", () => {
    expect(viewsPerHour(1000, ago(2), NOW)).toBeCloseTo(500);
    expect(viewsPerHour(null, ago(2), NOW)).toBeNull();
  });

  it("tracks the reply cap", () => {
    expect(replyCapStatus(10)).toMatchObject({ remaining: 70, overCap: false, nearCap: false });
    expect(replyCapStatus(65).nearCap).toBe(true);
    expect(replyCapStatus(80)).toMatchObject({ remaining: 0, overCap: true });
  });

  it("formats durations", () => {
    expect(formatDuration(90_000)).toBe("01:30");
    expect(formatDuration(3 * 3600_000 + 61_000)).toBe("3:01:01");
  });
});
