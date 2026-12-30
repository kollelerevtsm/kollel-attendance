import type { SupabaseClient } from "@supabase/supabase-js";
import type { ScanRecord } from "./crosschex";
import { getSettings, todayIn } from "./data";
import { recalculate } from "./attendance";
import { addDays, localParts, normalizePin, testClaimEnd, testCoversFrom, testOpenOn } from "./rules";

/**
 * Save scans (skipping ones already saved), record test takers who entered their PIN on a test night,
 * and recalculate attendance for the nights affected.
 */
export async function ingestScans(scans: ScanRecord[], supabase: SupabaseClient, source: "webhook" | "api_sync" = "webhook"): Promise<{ saved: number; testTakers: number }> {
  if (scans.length === 0) return { saved: 0, testTakers: 0 };
  const settings = await getSettings(supabase);
  const [{ data: students }, { data: workers }] = await Promise.all([
    supabase.from("students").select("id,pin,test_pin"),
    supabase.from("workers").select("id,pin"), // missing table (migration not run yet) just means no workers
  ]);
  const workerByPin = new Map((workers ?? []).map((w) => [normalizePin(w.pin as string), w.id as string]));
  const byPin = new Map<string, string>();
  const testPins = new Set<string>();
  for (const s of students ?? []) {
    byPin.set(normalizePin(s.pin as string), s.id as string);
    if (s.test_pin) {
      byPin.set(s.test_pin as string, s.id as string);
      testPins.add(s.test_pin as string);
    }
  }
  // Scans with a student's test ID are marked as such.
  for (const s of scans) if (testPins.has(s.user_pin)) s.verify_method = "test ID";

  const rows = scans.map((s) => ({
    external_id: s.external_id,
    user_pin: s.user_pin,
    student_id: byPin.get(normalizePin(s.user_pin)) ?? null,
    ...(workerByPin.size ? { worker_id: workerByPin.get(normalizePin(s.user_pin)) ?? null } : {}),
    scanned_at: s.scanned_at,
    verify_method: s.verify_method,
    device_serial: s.device_serial,
    source,
    raw: s.raw,
  }));
  const { data: inserted, error } = await supabase
    .from("scans")
    .upsert(rows, { onConflict: "external_id", ignoreDuplicates: true })
    .select("external_id");
  if (error) throw new Error(error.message);

  // A student who verifies with their PIN on a test night — or within the claim window after it — took the test.
  const nights = scans.map((s) => localParts(new Date(s.scanned_at), settings.timezone).date);
  const sortedNights = [...new Set(nights)].sort();
  const claimDays = settings.test_claim_days ?? 0;
  const { data: tests } = await supabase
    .from("calendar_days").select("day").eq("is_test_date", true)
    .gte("day", addDays(sortedNights[0], -claimDays)).lte("day", sortedNights[sortedNights.length - 1]);
  const testDates = (tests ?? []).map((t) => t.day as string);
  const takers = scans
    .map((s, i) => ({ s, test: testOpenOn(nights[i], testDates, claimDays) }))
    .filter(({ s, test }) => (s.verify_method === "test ID" || s.verify_method === "pin") && test && byPin.has(s.user_pin))
    .map(({ s, test }) => ({ test_date: test!, student_id: byPin.get(normalizePin(s.user_pin))!, source: "scanner" }));
  if (takers.length) await supabase.from("test_takers").upsert(takers, { onConflict: "test_date,student_id", ignoreDuplicates: true });

  // A claimed test changes the rate of the nights it covers, so recalculate from the earliest of those.
  const allTests = takers.length ? await testDatesAll(supabase) : [];
  const from = [sortedNights[0], ...takers.map((t) => testCoversFrom(t.test_date, allTests, addDays(t.test_date, -60)))].sort()[0];
  await recalculate(from, sortedNights[sortedNights.length - 1], supabase);
  return { saved: inserted?.length ?? 0, testTakers: takers.length };
}

/**
 * A test date was added (or removed) after the fact: find every test-finger scan from that test
 * through the end of its claim window and mark those students as having taken it, then recalculate.
 * Removing a test date removes the test takers that came from the scanner (not ones ticked by hand).
 */
export async function claimTestScansFor(testDate: string, isTest: boolean, supabase: SupabaseClient) {
  const settings = await getSettings(supabase);
  const today = todayIn(settings.timezone);
  if (!isTest) {
    await supabase.from("test_takers").delete().eq("test_date", testDate).eq("source", "scanner");
    await recalculate(testCoversFrom(testDate, await testDatesAll(supabase), addDays(testDate, -60)), today, supabase);
    return { testTakers: 0 };
  }
  const claimDays = settings.test_claim_days ?? 0;
  const { data: later } = await supabase.from("calendar_days").select("day").eq("is_test_date", true).gt("day", testDate).order("day").limit(1);
  let end = testClaimEnd(testDate, claimDays);
  if (later?.[0] && later[0].day <= end) end = addDays(later[0].day as string, -1); // the next test takes over
  const { data: students } = await supabase.from("students").select("id,test_pin").not("test_pin", "is", null);
  const byTestPin = new Map((students ?? []).map((s) => [normalizePin(s.test_pin as string), s.id as string]));
  const { data: scans } = await supabase
    .from("scans").select("user_pin,scanned_at,verify_method")
    .gte("scanned_at", `${addDays(testDate, -1)}T00:00:00Z`).lte("scanned_at", `${addDays(end, 2)}T00:00:00Z`);
  const ids = new Set<string>();
  for (const s of scans ?? []) {
    const night = localParts(new Date(s.scanned_at), settings.timezone).date;
    if (night < testDate || night > end) continue;
    const id = byTestPin.get(normalizePin(s.user_pin as string));
    if (id) ids.add(id);
  }
  const takers = [...ids].map((student_id) => ({ test_date: testDate, student_id, source: "scanner" }));
  if (takers.length) {
    const { error } = await supabase.from("test_takers").upsert(takers, { onConflict: "test_date,student_id", ignoreDuplicates: true });
    if (error) throw new Error(error.message);
  }
  await recalculate(testCoversFrom(testDate, await testDatesAll(supabase), addDays(testDate, -60)), today, supabase);
  return { testTakers: takers.length };
}

/** Every test date in the calendar. */
export async function testDatesAll(supabase: SupabaseClient): Promise<string[]> {
  const { data } = await supabase.from("calendar_days").select("day").eq("is_test_date", true).order("day");
  return (data ?? []).map((d) => d.day as string);
}
