import { describe, it, expect } from "vitest";
import { ratesOn } from "./rates";

const settings = { base_rate: 15, test_rate: 20 };
const history = [
  { effective_from: "2027-01-01", base_rate: 18, test_rate: 25 },
  { effective_from: "2027-02-01", base_rate: 20, test_rate: 30 },
];

describe("rates by date", () => {
  it("uses Settings before the first change", () => expect(ratesOn("2026-12-31", settings, history)).toEqual({ base_rate: 15, test_rate: 20 }));
  it("uses the change from its date on", () => expect(ratesOn("2027-01-01", settings, history)).toEqual({ base_rate: 18, test_rate: 25 }));
  it("uses the latest change", () => expect(ratesOn("2027-03-05", settings, history)).toEqual({ base_rate: 20, test_rate: 30 }));
});
