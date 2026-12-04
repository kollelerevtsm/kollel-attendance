import { describe, it, expect } from "vitest";
describe("Yiddish dates", () => {
  it("says the weekday, the parsha and the Hebrew date", async () => {
    const { yiddishDate } = await import("./hebrew");
    // Sunday Oct 25, 2026 = א׳ נח (Shabbos Oct 31 is Vayera), 14 Cheshvan 5787
    expect(yiddishDate("2026-10-25")).toBe("א׳ וירא, י״ד חשון");
    expect(yiddishDate("2026-10-26")).toBe("ב׳ וירא, ט״ו חשון");
    expect(yiddishDate("2026-10-31")).toBe("ש״ק וירא, כ׳ חשון");
    expect(yiddishDate("2026-10-25", { year: true })).toBe("א׳ וירא, י״ד חשון תשפ״ז");
  });
});
