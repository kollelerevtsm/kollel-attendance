import { describe, it, expect } from "vitest";
import { testBonuses } from "./topups";

const n = (student_id: string, night: string, amount: number, test_rate_applied = false) => ({ student_id, night, amount, test_rate_applied });
const tests = ["2026-12-20", "2027-01-17"];
const diff = () => 8; // test rate $16 − regular $8

describe("test bonus", () => {
  it("pays the difference for each paid night the test covers, on the test's payroll", () => {
    const stored = [n("a", "2026-12-21", 8), n("a", "2026-12-22", 0), n("a", "2027-01-16", 8), n("b", "2026-12-21", 8)];
    const takers = [{ test_date: "2027-01-17", student_id: "a" }];
    expect(testBonuses(stored, tests, takers, diff, new Set(), "2026-12-30")).toEqual([
      { student_id: "a", night: "2026-12-21", amount: 8, test_date: "2027-01-17" },
      { student_id: "a", night: "2027-01-16", amount: 8, test_date: "2027-01-17" },
    ]);
  });
  it("pays each night once, and nothing for tests before the new rule started", () => {
    const takers = [{ test_date: "2027-01-17", student_id: "a" }, { test_date: "2026-12-20", student_id: "a" }];
    const stored = [n("a", "2026-12-21", 8), n("a", "2026-12-10", 8)];
    expect(testBonuses(stored, tests, takers, diff, new Set(["a|2026-12-21"]), "2026-12-30")).toEqual([]);
  });
  it("skips nights already paid at the test rate and the test night itself", () => {
    const takers = [{ test_date: "2027-01-17", student_id: "a" }];
    expect(testBonuses([n("a", "2027-01-10", 16, true), n("a", "2027-01-17", 16, true)], tests, takers, diff, new Set(), "2026-12-30")).toEqual([]);
  });
});
