import { describe, expect, it } from "vitest";
import { buildRows, periodOf, recentPeriods, rowKey, weekStartOf, weeksIn } from "./engine";
import { testPeriods } from "./engine";
import type { Settings } from "./rules";

const settings: Settings = {
  session_start: "20:30", session_end: "21:30", clock_in_opens: "19:30", clock_out_closes: "22:00",
  required_minutes: 60, base_rate: 15, test_rate: 20, pay_period: "monthly",
  session_weekdays: [0, 1, 2, 3, 4], timezone: "America/New_York",
};
const students = [
  { id: "a", pin: "1234", active: true, start_date: "2026-01-01" },
  { id: "b", pin: "5678", active: true, start_date: "2026-01-01" },
  { id: "c", pin: "9999", active: true, start_date: "2026-12-01" }, // starts later
];

describe("buildRows", () => {
  const scans = [
    { student_id: null, user_pin: "1234", scanned_at: "2026-11-10T01:25:00Z" },
    { student_id: null, user_pin: "1234", scanned_at: "2026-11-10T02:30:00Z" },
    { student_id: null, user_pin: "5678", scanned_at: "2026-11-10T01:40:00Z" },
    { student_id: null, user_pin: "0000", scanned_at: "2026-11-10T01:40:00Z" }, // unknown PIN
  ];

  it("makes one row per active student per night", () => {
    const rows = buildRows({ nights: ["2026-11-09"], students, scans, testDates: [], takers: [], manual: new Map(), settings });
    expect(rows.map((r) => [r.student_id, r.status, r.amount])).toEqual([
      ["a", "paid", 15],
      ["b", "missing_out", 0],
    ]);
  });

  it("applies a manual clock-out", () => {
    const manual = new Map([[rowKey("b", "2026-11-09"), {
      manual_clock_in: "2026-11-10T01:30:00Z", manual_clock_out: "2026-11-10T02:45:00Z", manual_note: "forgot to scan", edited_by: "p", edited_at: "x",
    }]]);
    const rows = buildRows({ nights: ["2026-11-09"], students, scans, testDates: [], takers: [], manual, settings });
    const b = rows.find((r) => r.student_id === "b")!;
    expect(b.status).toBe("paid");
    expect(b.minutes).toBe(60); // only 8:30–9:30 counts
    expect(b.reason).toContain("forgot to scan");
  });

  it("the test night pays without clocking in; nights before it stay regular (bonus comes separately)", () => {
    const takers = [{ test_date: "2026-11-10", student_id: "b" }];
    const rows = buildRows({
      nights: ["2026-11-09", "2026-11-10", "2026-11-11"], students,
      scans: [...scans, // both attend Nov 9
        { student_id: null, user_pin: "5678", scanned_at: "2026-11-10T01:28:00Z" }, // b on time
        { student_id: null, user_pin: "5678", scanned_at: "2026-11-10T02:45:00Z" }, // b clocks out
        { student_id: null, user_pin: "1234", scanned_at: "2026-11-11T01:25:00Z" }, // a attends the test night
        { student_id: null, user_pin: "1234", scanned_at: "2026-11-11T02:30:00Z" },
        { student_id: null, user_pin: "5678", scanned_at: "2026-11-12T01:25:00Z" }, // b attends after the test
        { student_id: null, user_pin: "5678", scanned_at: "2026-11-12T02:30:00Z" }],
      testDates: ["2026-11-10"], takers, manual: new Map(), settings,
    });
    const get = (id: string, n: string) => rows.find((r) => r.student_id === id && r.night === n)!;
    expect([get("b", "2026-11-09").amount, get("b", "2026-11-09").test_rate_applied]).toEqual([15, false]); // before the test: regular here, the difference comes as a test bonus
    expect([get("b", "2026-11-10").status, get("b", "2026-11-10").amount]).toEqual(["test", 20]); // test night, no clock-in
    expect([get("b", "2026-11-11").amount, get("b", "2026-11-11").test_rate_applied]).toEqual([15, false]); // waits for the next test
    expect([get("a", "2026-11-09").amount, get("a", "2026-11-10").amount]).toEqual([15, 15]); // no test: regular, must clock in
  });
});

describe("periods", () => {
  it("weeks start on Sunday", () => {
    expect(weekStartOf("2026-11-12")).toBe("2026-11-08");
    expect(weeksIn("2026-11-01", "2026-11-30")).toEqual(["2026-11-01", "2026-11-08", "2026-11-15", "2026-11-22", "2026-11-29"]);
  });
  it("monthly, weekly and biweekly", () => {
    expect(periodOf("2026-11-17", "monthly")).toEqual({ start: "2026-11-01", end: "2026-11-30" });
    expect(periodOf("2026-11-17", "weekly")).toEqual({ start: "2026-11-15", end: "2026-11-21" });
    const bw = periodOf("2026-11-17", "biweekly");
    expect(bw.end).toBe(new Date(Date.parse(bw.start) + 13 * 86400000).toISOString().slice(0, 10));
    expect(recentPeriods("2026-11-17", "monthly", 3).map((p) => p.start)).toEqual(["2026-11-01", "2026-10-01", "2026-09-01"]);
  });
});

import { rulesFor, periodFor } from "./specialDays";
describe("special days", () => {
  const types = [{ id: "ch", name: "Chol Hamoed", clock_in_opens: "09:00", clock_out_closes: "13:30", session_start: "09:30", session_end: "12:30", required_minutes: 180, base_rate: "40", test_rate: null, color: "amber" }];
  const periods = [
    { id: "p1", day_type_id: "ch", start_date: "2027-04-24", end_date: "2027-04-27", note: null },
    { id: "p2", day_type_id: "ch", start_date: "2027-04-20", end_date: "2027-04-30", note: null },
  ];
  it("picks the most specific range and merges rates", () => {
    expect(periodFor("2027-04-25", periods)?.id).toBe("p1");
    expect(periodFor("2027-05-01", periods)).toBeNull();
    const r = rulesFor("2027-04-25", settings, types, periods).rules;
    expect([r.clock_in_opens, r.required_minutes, r.base_rate, r.test_rate]).toEqual(["09:00", 180, 40, 20]);
  });
  it("pays a daytime Chol Hamoed session by its own rules", () => {
    const rows = buildRows({
      nights: ["2027-04-25"], students: [students[0]],
      scans: [
        { student_id: "a", user_pin: "1234", scanned_at: "2027-04-25T13:25:00Z" }, // 9:25am EDT
        { student_id: "a", user_pin: "1234", scanned_at: "2027-04-25T16:35:00Z" }, // 12:35pm
      ],
      testDates: [], takers: [], manual: new Map(), settings,
      rulesFor: (n) => rulesFor(n, settings, types, periods).rules,
    });
    expect([rows[0].status, rows[0].minutes, rows[0].amount]).toEqual(["paid", 180, 40]); // session 9:30–12:30
  });
});

describe("test ID", () => {
  const student = { id: "a", pin: "1234", test_pin: "91234", active: true, start_date: "2026-01-01" };
  const scan = (pin: string, at: string) => ({ student_id: "a", user_pin: pin, scanned_at: at });

  it("a test-finger scan is not a clock-in or clock-out", () => {
    const rows = buildRows({
      nights: ["2026-11-09"], students: [student],
      scans: [scan("91234", "2026-11-10T01:25:00Z"), scan("1234", "2026-11-10T02:30:00Z")],
      testDates: [], takers: [], manual: new Map(), settings,
    });
    expect(rows[0].status).toBe("missing_in");
    expect(rows[0].amount).toBe(0);
  });

  it("In, Test, Out on test night pays the test rate", () => {
    const rows = buildRows({
      nights: ["2026-11-09"], students: [student],
      scans: [scan("1234", "2026-11-10T01:25:00Z"), scan("91234", "2026-11-10T02:00:00Z"), scan("1234", "2026-11-10T02:35:00Z")],
      testDates: ["2026-11-09"], takers: [{ test_date: "2026-11-09", student_id: "a" }], manual: new Map(),
      settings: { ...settings, test_night_attendance: true },
    });
    expect([rows[0].status, rows[0].amount]).toEqual(["paid", settings.test_rate]);
  });

  it("with the setting on, the test scan alone pays nothing that night", () => {
    const rows = buildRows({
      nights: ["2026-11-09"], students: [student],
      scans: [scan("91234", "2026-11-10T02:00:00Z")],
      testDates: ["2026-11-09"], takers: [{ test_date: "2026-11-09", student_id: "a" }], manual: new Map(),
      settings: { ...settings, test_night_attendance: true },
    });
    expect(rows[0].amount).toBe(0);
  });
});

describe("test-to-test pay periods", () => {
  it("ends each period on its test night (a test pays for the nights before it)", () => {
    expect(testPeriods(["2026-11-15", "2026-12-13", "2027-01-10"], "2026-12-20", "2026-11-02", 5)).toEqual([
      { start: "2026-12-14", end: "2027-01-10" },
      { start: "2026-11-16", end: "2026-12-13" },
      { start: "2026-11-02", end: "2026-11-15" },
    ]);
  });
  it("runs the current period to today when no next test is set", () => {
    expect(testPeriods(["2026-11-15"], "2026-11-20", null, 5)).toEqual([
      { start: "2026-11-16", end: "2026-11-20" },
      { start: "2026-11-15", end: "2026-11-15" },
    ]);
  });
});

describe("start date", () => {
  it("counts a student who scanned on the night before his start date", () => {
    const rows = buildRows({
      nights: ["2026-12-01"],
      students: [{ id: "n", pin: "555", active: true, start_date: "2026-12-02" }],
      scans: [
        { student_id: null, user_pin: "555", scanned_at: "2026-12-02T01:25:00Z" },
        { student_id: null, user_pin: "555", scanned_at: "2026-12-02T02:35:00Z" },
      ],
      testDates: [], takers: [], manual: new Map(), settings,
    });
    expect(rows.map((r) => r.status)).toEqual(["paid"]);
  });
  it("still skips nights before the start date with no scans", () => {
    const rows = buildRows({
      nights: ["2026-12-01"], students: [{ id: "n", pin: "555", active: true, start_date: "2026-12-02" }],
      scans: [], testDates: [], takers: [], manual: new Map(), settings,
    });
    expect(rows).toHaveLength(0);
  });
});
