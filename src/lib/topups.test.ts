import { describe, it, expect } from "vitest";
import { diffTopups } from "./topups";

const n = (student_id: string, night: string, amount: number, test_rate_applied: boolean) => ({ student_id, night, amount, test_rate_applied });

describe("test top-ups", () => {
  it("owes the difference for nights paid at the regular rate before the test was ticked", () => {
    const stored = [n("a", "2026-12-01", 15, false), n("a", "2026-12-02", 0, false), n("b", "2026-12-01", 15, false)];
    const expected = [n("a", "2026-12-01", 20, true), n("a", "2026-12-02", 20, true), n("b", "2026-12-01", 15, false)];
    expect(diffTopups(stored, expected, new Set())).toEqual([
      { student_id: "a", night: "2026-12-01", amount: 5 },
      { student_id: "a", night: "2026-12-02", amount: 20 }, // test night paid without clocking in
    ]);
  });
  it("pays each top-up only once", () => {
    const stored = [n("a", "2026-12-01", 15, false)];
    const expected = [n("a", "2026-12-01", 20, true)];
    expect(diffTopups(stored, expected, new Set(["a|2026-12-01"]))).toEqual([]);
  });
  it("owes nothing when the night already had the test rate", () => {
    expect(diffTopups([n("a", "2026-12-01", 20, true)], [n("a", "2026-12-01", 20, true)], new Set())).toEqual([]);
  });
});
