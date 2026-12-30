import { describe, expect, it } from "vitest";
import { choosePin, computeNight, isSessionNight, testRateApplies, type Settings } from "./rules";
import { nightsInfo } from "./hebrew";

const settings: Settings = {
  session_start: "20:30",
  session_end: "21:30",
  clock_in_opens: "19:30",
  clock_out_closes: "22:00",
  required_minutes: 60,
  base_rate: 15,
  test_rate: 20,
  pay_period: "monthly",
  session_weekdays: [0, 1, 2, 3, 4],
  timezone: "America/New_York",
};

// Nov 2026 is EST (UTC-5): 8:30pm local = 01:30Z next day
const at = (iso: string) => new Date(iso);

describe("choosePin", () => {
  it("uses the last 4 digits", () => {
    expect(choosePin("(718) 555-1234", [])).toEqual({ pin: "1234", extended: false });
  });
  it("uses 5 digits when the last 4 are taken", () => {
    expect(choosePin("917-555-1234", ["1234"])).toEqual({ pin: "51234", extended: true });
  });
  it("rejects short phone numbers", () => {
    expect(() => choosePin("12", [])).toThrow();
  });
});

describe("isSessionNight", () => {
  it("Sunday–Thursday are on by default", () => {
    expect(isSessionNight("2026-11-08", [0, 1, 2, 3, 4], null, false)).toBe(true); // Sunday
    expect(isSessionNight("2026-11-13", [0, 1, 2, 3, 4], null, false)).toBe(false); // Friday
  });
  it("holiday suggestion turns a night off, principal's choice wins", () => {
    expect(isSessionNight("2026-11-08", [0, 1, 2, 3, 4], null, true)).toBe(false);
    expect(isSessionNight("2026-11-08", [0, 1, 2, 3, 4], true, true)).toBe(true);
    expect(isSessionNight("2026-11-08", [0, 1, 2, 3, 4], false, false)).toBe(false);
  });
});

describe("testRateApplies", () => {
  const tests = ["2026-11-10", "2026-12-08"];
  it("covers the full weeks before the test's week", () => {
    // tests: Tue Nov 10 and Tue Dec 8 (week of Sun Dec 6)
    const took = new Set(["2026-12-08"]);
    expect(testRateApplies("2026-11-12", tests, took)).toBe(true); // the Nov 10 test's own week goes with the next period, set by Dec 8
    expect(testRateApplies("2026-11-15", tests, took)).toBe(true);
    expect(testRateApplies("2026-12-03", tests, took)).toBe(true); // end of the week before the Dec 8 test
    expect(testRateApplies("2026-12-06", tests, took)).toBe(false); // the test's own week goes with the next period
  });
  it("does not apply to a student who skipped the test", () => {
    expect(testRateApplies("2026-11-20", tests, new Set())).toBe(false);
  });
});

describe("computeNight", () => {
  const base = { night: "2026-11-09", settings, tookTestTonight: false, testRateActive: false };

  it("pays a full hour", () => {
    const r = computeNight({ ...base, scans: [at("2026-11-10T01:28:00Z"), at("2026-11-10T02:31:00Z")] });
    expect(r.status).toBe("paid");
    expect(r.minutes).toBe(60); // 8:28–9:31 counts only 8:30–9:30
    expect(r.amount).toBe(15);
  });

  it("does not count time before the session starts", () => {
    // 7:45pm–9:20pm: 95 minutes on the clock, but only 50 inside 8:30–9:30.
    const r = computeNight({ ...base, scans: [at("2026-11-10T00:45:00Z"), at("2026-11-10T02:20:00Z")] });
    expect([r.status, r.minutes, r.amount]).toEqual(["short", 50, 0]);
  });

  it("pays the test rate when active", () => {
    const r = computeNight({ ...base, testRateActive: true, scans: [at("2026-11-10T01:28:00Z"), at("2026-11-10T02:31:00Z")] });
    expect(r.amount).toBe(20);
  });

  it("pays nothing when short", () => {
    const r = computeNight({ ...base, scans: [at("2026-11-10T01:30:00Z"), at("2026-11-10T02:12:00Z")] });
    expect(r.status).toBe("short");
    expect(r.amount).toBe(0);
    expect(r.reason).toContain("9:12pm");
  });

  it("flags a missing clock-out", () => {
    const r = computeNight({ ...base, scans: [at("2026-11-10T01:30:00Z")] });
    expect(r.status).toBe("missing_out");
  });

  it("ignores scans outside 7:30–10:00pm", () => {
    const r = computeNight({ ...base, scans: [at("2026-11-10T00:10:00Z"), at("2026-11-10T03:30:00Z")] });
    expect(r.status).toBe("absent");
  });

  it("pays test takers on test night without scans", () => {
    const r = computeNight({ ...base, scans: [], tookTestTonight: true });
    expect(r.status).toBe("test");
    expect(r.amount).toBe(20);
  });
});

describe("nightsInfo", () => {
  it("suggests the night before Yom Kippur off and gives the Hebrew date", () => {
    const info = nightsInfo("2026-09-20", "2026-09-22");
    expect(info.get("2026-09-20")!.suggestedOff).toBe(true); // Kol Nidrei night
    expect(info.get("2026-09-21")!.suggestedOff).toBe(false);
    expect(info.get("2026-09-20")!.hebrewDate).toContain("תשרי");
  });
});

import { zonedTimeToDate } from "./rules";
describe("zonedTimeToDate", () => {
  it("converts New York evening times", () => {
    expect(zonedTimeToDate("2026-11-09", "21:35", "America/New_York").toISOString()).toBe("2026-11-10T02:35:00.000Z");
    expect(zonedTimeToDate("2026-07-09", "21:35", "America/New_York").toISOString()).toBe("2026-07-10T01:35:00.000Z");
  });
});

import { parshaOfWeek } from "./hebrew";
describe("parshaOfWeek", () => {
  it("gives the parsha for the Shabbat ending the week", () => {
    expect(parshaOfWeek("2026-11-03")).toBe("פרשת חיי שרה");
    expect(parshaOfWeek("2026-11-08")).toBe("פרשת תולדות");
    expect(parshaOfWeek("2026-09-28")).toBe("שמיני עצרת");
  });
});

import { hebrewDayOfNight, hebrewMonthRange } from "./hebrew";
describe("hebrewMonthRange", () => {
  it("runs from the night of the 1st to the night of the last day", () => {
    const r = hebrewMonthRange(undefined, "2026-11-03");
    expect(r.title).toBe("חשון תשפ״ז");
    expect(r.start).toBe("2026-10-11"); // evening that begins 1 Cheshvan
    expect(r.end).toBe("2026-11-09"); // evening that begins 30 Cheshvan (Nov 10)
    expect(hebrewDayOfNight("2026-10-11")).toBe("א׳");
    expect(hebrewMonthRange(r.next, "2026-11-03").title).toBe("כסלו תשפ״ז");
    expect(hebrewMonthRange(r.prev, "2026-11-03").title).toBe("תשרי תשפ״ז");
  });
});

describe("holiday categories", () => {
  it("finds Chanukah, Purim and Chol Hamoed nights and turns off only the chosen ones", () => {
    const info = nightsInfo("2026-12-03", "2026-12-06", ["yomtov", "chanukah"]);
    expect(info.get("2026-12-04")!.categories).toContain("chanukah");
    expect(info.get("2026-12-04")!.suggestedOff).toBe(true);
    expect(info.get("2026-12-03")!.suggestedOff).toBe(false);
    const purim = nightsInfo("2027-03-22", "2027-03-22", ["yomtov"]).get("2027-03-22")!;
    expect(purim.categories).toContain("purim");
    expect(purim.suggestedOff).toBe(false);
    expect(nightsInfo("2027-04-25", "2027-04-25").get("2027-04-25")!.categories).toContain("cholhamoed");
    expect(nightsInfo("2027-04-29", "2027-04-29").get("2027-04-29")!.categories).toContain("motzei_yomtov");
  });
});

import { testClaimEnd, testOpenOn } from "./rules";
describe("test claim window", () => {
  const tests = ["2026-11-08", "2026-12-06"];
  it("counts claims within the window for the latest test", () => {
    expect(testOpenOn("2026-11-08", tests, 0)).toBe("2026-11-08");
    expect(testOpenOn("2026-11-12", tests, 0)).toBe("2026-11-08"); // later the same week still counts
    expect(testOpenOn("2026-11-15", tests, 0)).toBeNull(); // next week doesn't
    expect(testOpenOn("2026-11-15", tests, 7)).toBe("2026-11-08");
    expect(testOpenOn("2026-11-16", tests, 7)).toBeNull();
    expect(testClaimEnd("2026-11-11", 0)).toBe("2026-11-14"); // a Wednesday test: through Saturday
    expect(testOpenOn("2026-11-07", tests, 7)).toBeNull();
  });
});

import { displayName } from "./names";
describe("displayName", () => {
  it("Hebrew names: first name first (on the right); English: Last, First", () => {
    expect(displayName("וואלווי", "ווייסבערג")).toBe("וואלווי ווייסבערג");
    expect(displayName("Moshe", "Cohen")).toBe("Cohen, Moshe");
  });
});

describe("PINs without a leading zero", () => {
  it("drops the leading zero like CrossChex does", () => {
    expect(choosePin("718-555-0243", []).pin).toBe("243");
  });
  it("keeps four digits when there is no leading zero", () => {
    expect(choosePin("718-555-3869", []).pin).toBe("3869");
  });
  it("uses a longer number when the short one is taken", () => {
    expect(choosePin("718-555-0243", ["243"]).pin).toBe("50243");
  });
});
