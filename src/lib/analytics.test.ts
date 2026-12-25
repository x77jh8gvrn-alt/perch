import { describe, expect, it } from "vitest";
import { detectV2Candidates, followerChange, followerSeries, median, medianViews, parseAnalyticsCsv, splitCsvLine, weekStart } from "./analytics";

describe("median views", () => {
  it("handles odd and even counts", () => {
    expect(median([5, 1, 3])).toBe(3);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(median([])).toBe(0);
  });

  it("ignores posts without views", () => {
    expect(medianViews([{ id: 1, views: 100 }, { id: 2, views: null }, { id: 3, views: 300 }])).toBe(200);
  });
});

describe("5x-Median V2 Rule", () => {
  const posts = [
    { id: 1, views: 80 },
    { id: 2, views: 100 },
    { id: 3, views: 120 },
    { id: 4, views: 500 },
    { id: 5, views: 900 },
  ];

  it("flags posts at or above 5x the median", () => {
    // median = 120, threshold = 600
    const found = detectV2Candidates(posts);
    expect(found.map((c) => c.post.id)).toEqual([5]);
    expect(found[0].multiple).toBeCloseTo(7.5);
  });

  it("includes a post exactly at 5x", () => {
    // median of 100, 100, 120, 600 is 110; 600 is above 5 x 110 = 550
    const found = detectV2Candidates([{ id: 1, views: 100 }, { id: 2, views: 100 }, { id: 3, views: 120 }, { id: 6, views: 550 }]);
    expect(found.map((c) => c.post.id)).toEqual([6]);
  });

  it("returns nothing when there is no median", () => {
    expect(detectV2Candidates([{ id: 1, views: null }])).toEqual([]);
  });
});

describe("CSV parser", () => {
  it("splits quoted fields", () => {
    expect(splitCsvLine('1,"Hello, ""world""",3')).toEqual(["1", 'Hello, "world"', "3"]);
  });

  it("parses an X analytics export", () => {
    const csv = [
      "Post id,Date,Post text,Post Link,Impressions,Likes,Engagements,Bookmarks,Shares,New follows,Replies,Reposts",
      '111,"Tue, Dec 22, 2026","Line one,\nline two",https://x.com/user/status/111,"2,698",49,80,9,3,4,10,1',
      "222,2026-12-23,Second post,https://x.com/user/status/222,311,4,9,0,0,0,1,0",
    ].join("\n");
    const { posts, skipped } = parseAnalyticsCsv(csv);
    expect(skipped).toBe(0);
    expect(posts).toHaveLength(2);
    expect(posts[0]).toMatchObject({ x_post_id: "111", views: 2698, likes: 49, replies: 10, reposts: 1, bookmarks: 9 });
    expect(posts[0].body).toBe("Line one,\nline two");
    expect(posts[1].views).toBe(311);
  });

  it("skips rows without a parseable date and handles a BOM", () => {
    const { posts, skipped } = parseAnalyticsCsv("\uFEFFDate,Text,Views\nnot a date,a,1\n2026-12-24,b,7");
    expect(posts).toHaveLength(1);
    expect(skipped).toBe(1);
  });
});

describe("followers and weeks", () => {
  it("builds a sorted follower series", () => {
    const s = followerSeries([
      { day: "2026-12-24", followers: 1200 },
      { day: "2026-12-22", followers: 1150 },
      { day: "2026-12-23", followers: null },
    ]);
    expect(s.map((p) => p.day)).toEqual(["2026-12-22", "2026-12-24"]);
    expect(followerChange(s)).toBe(50);
  });

  it("finds the Monday of the week", () => {
    expect(weekStart(new Date(2026, 11, 25))).toBe("2026-12-21");
    expect(weekStart(new Date(2026, 11, 27))).toBe("2026-12-21");
  });
});
