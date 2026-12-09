import { describe, it, expect, vi, afterEach } from "vitest";
import { createHmac } from "node:crypto";
import { forwardUnmatchedScans } from "./forward";

function fakeDb(rows: object[]) {
  const updated: string[][] = [];
  const q = {
    select: () => q, is: () => q, neq: () => q, gte: () => q, order: () => q,
    limit: async () => ({ data: rows, error: null }),
    update: () => ({ in: async (_c: string, ids: string[]) => { updated.push(ids); return { error: null }; } }),
  };
  return { db: { from: () => q } as never, updated };
}

afterEach(() => { vi.unstubAllEnvs(); vi.unstubAllGlobals(); });

describe("forwarding scans to bookkeeping", () => {
  it("does nothing until it's set up", async () => {
    vi.stubEnv("FORWARD_SCANS_URL", "");
    expect(await forwardUnmatchedScans(fakeDb([]).db)).toEqual({ sent: 0 });
  });

  it("sends signed scans and marks them sent", async () => {
    vi.stubEnv("FORWARD_SCANS_URL", "https://books.example/api/scans");
    vi.stubEnv("FORWARD_SCANS_SECRET", "s3cret");
    const calls: { body: string; sig: string }[] = [];
    vi.stubGlobal("fetch", async (_u: string, init: { body: string; headers: Record<string, string> }) => {
      calls.push({ body: init.body, sig: init.headers["X-Kollel-Signature"] });
      return { ok: true, status: 200 };
    });
    const { db, updated } = fakeDb([{ id: "r1", external_id: "uuid-1", user_pin: "770001", scanned_at: "2026-12-08T14:00:00.000Z", device_serial: "W1", raw: { employee: { first_name: "A" } } }]);
    expect(await forwardUnmatchedScans(db)).toEqual({ sent: 1 });
    const body = JSON.parse(calls[0].body);
    expect(body.scans[0]).toMatchObject({ id: "uuid-1", employee_id: "770001", first_name: "A", scanned_at: "2026-12-08T14:00:00.000Z" });
    expect(calls[0].sig).toBe(`sha256=${createHmac("sha256", "s3cret").update(calls[0].body).digest("hex")}`);
    expect(updated).toEqual([["r1"]]);
  });

  it("keeps scans for next time if the bookkeeping system says no", async () => {
    vi.stubEnv("FORWARD_SCANS_URL", "https://books.example/api/scans");
    vi.stubEnv("FORWARD_SCANS_SECRET", "s3cret");
    vi.stubGlobal("fetch", async () => ({ ok: false, status: 500 }));
    const { db, updated } = fakeDb([{ id: "r1", external_id: "u", user_pin: "770001", scanned_at: "2026-12-08T14:00:00Z", device_serial: null, raw: {} }]);
    expect(await forwardUnmatchedScans(db)).toEqual({ sent: 0, error: "bookkeeping answered 500" });
    expect(updated).toEqual([]);
  });
});
