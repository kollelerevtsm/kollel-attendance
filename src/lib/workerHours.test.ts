import { describe, it, expect } from "vitest";
import { pairPunches, rateOn, summarize } from "./workerHours";

const tz = "America/New_York";
const p = (id: string, at: string) => ({ id, at });
const rates = [{ effective_from: "2026-01-01", hourly_rate: 20 }, { effective_from: "2026-11-20", hourly_rate: 22 }];
const now = new Date("2026-12-01T00:00:00Z");

describe("worker hours", () => {
  it("picks the rate in effect on the day", () => {
    expect(rateOn(rates, "2026-11-19")).toBe(20);
    expect(rateOn(rates, "2026-11-20")).toBe(22);
    expect(rateOn(rates, "2025-12-31")).toBe(0);
  });

  it("pairs in and out and pays by the minute", () => {
    // 9:00am–12:30pm EST on Nov 18 = 3.5 h × $20
    const s = pairPunches([p("a", "2026-11-18T14:00:00Z"), p("b", "2026-11-18T17:30:00Z")], rates, tz, now);
    expect(s).toHaveLength(1);
    expect([s[0].date, s[0].minutes, s[0].pay]).toEqual(["2026-11-18", 210, 70]);
  });

  it("ignores a double tap", () => {
    const s = pairPunches([p("a", "2026-11-18T14:00:00Z"), p("a2", "2026-11-18T14:00:40Z"), p("b", "2026-11-18T16:00:00Z")], rates, tz, now);
    expect(s.map((x) => x.minutes)).toEqual([120]);
  });

  it("flags a missed clock-out and starts a new shift the next day", () => {
    const s = pairPunches([p("a", "2026-11-18T14:00:00Z"), p("b", "2026-11-20T14:00:00Z"), p("c", "2026-11-20T18:00:00Z")], rates, tz, now);
    expect(s.map((x) => [x.date, x.outAt ? x.minutes : "missing"])).toEqual([["2026-11-18", "missing"], ["2026-11-20", 240]]);
    expect(s[1].pay).toBe(88); // new rate from Nov 20
    expect(summarize(s)).toEqual({ minutes: 240, hours: 4, pay: 88, missingOut: 1 });
  });

  it("shows someone still on the clock as open, not missing", () => {
    const s = pairPunches([p("a", "2026-11-30T20:00:00Z")], rates, tz, now);
    expect([s[0].open, summarize(s).missingOut]).toEqual([true, 0]);
  });
});
