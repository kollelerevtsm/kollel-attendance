import { createHmac } from "node:crypto";
import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * Forward scans that aren't a student's or a kollel worker's to the bookkeeping system.
 * Set FORWARD_SCANS_URL and FORWARD_SCANS_SECRET in Vercel to turn this on.
 * Body: { "source": "kollel-attendance", "scans": [...] }, signed with HMAC-SHA256 in the
 * "X-Kollel-Signature" header ("sha256=<hex>"). The receiver answers 2xx once saved; anything
 * not accepted is sent again on the next scan or the nightly sync (it should ignore repeats by "id").
 */
export async function forwardUnmatchedScans(supabase: SupabaseClient): Promise<{ sent: number; error?: string }> {
  const url = process.env.FORWARD_SCANS_URL;
  const secret = process.env.FORWARD_SCANS_SECRET;
  if (!url || !secret) return { sent: 0 };

  const since = new Date(Date.now() - 45 * 86_400_000).toISOString();
  const { data: scans, error } = await supabase
    .from("scans")
    .select("id,external_id,user_pin,scanned_at,device_serial,verify_method,raw")
    .is("student_id", null).is("worker_id", null).is("forwarded_at", null)
    .neq("source", "manual")
    .gte("scanned_at", since)
    .order("scanned_at")
    .limit(500);
  if (error) return { sent: 0, error: error.message }; // e.g. migration 0014 not run yet
  if (!scans?.length) return { sent: 0 };

  const body = JSON.stringify({
    source: "kollel-attendance",
    sent_at: new Date().toISOString(),
    scans: scans.map((s) => {
      const raw = (s.raw ?? {}) as Record<string, unknown>;
      const emp = (raw.employee ?? {}) as Record<string, unknown>;
      return {
        id: s.external_id,               // CrossChex record uuid: unique, use it to skip repeats
        employee_id: s.user_pin,          // CrossChex "Work NO." (no leading zeros)
        first_name: emp.first_name ?? null,
        last_name: emp.last_name ?? null,
        scanned_at: s.scanned_at,         // ISO time, UTC
        device_serial: s.device_serial,
        raw,                              // the record exactly as CrossChex sent it
      };
    }),
  });
  const signature = `sha256=${createHmac("sha256", secret).update(body).digest("hex")}`;
  try {
    const res = await fetch(url, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Kollel-Signature": signature },
      body,
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return { sent: 0, error: `bookkeeping answered ${res.status}` };
  } catch (e) {
    return { sent: 0, error: (e as Error).message };
  }
  await supabase.from("scans").update({ forwarded_at: new Date().toISOString() }).in("id", scans.map((s) => s.id));
  return { sent: scans.length };
}
