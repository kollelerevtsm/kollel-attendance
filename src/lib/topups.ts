import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "./rules";
import { fetchAll } from "./fetchAll";
import { approvedWeeks, previewApproved, previewNights } from "./attendance";
import { weekStartOf } from "./engine";
import { SHEET_NOTE } from "./sheetLayout";

export interface TopupItem { student_id: string; night: string; amount: number }
interface NightPay { student_id: string; night: string; amount: number; test_rate_applied: boolean }

/** How far back a late test is still topped up. */
export const TOPUP_LOOKBACK_DAYS = 120;

/**
 * Nights in approved weeks that now earn the test rate but were saved at the regular rate
 * (because the test was ticked afterwards). Each is owed the difference, once.
 */
export function diffTopups(stored: NightPay[], expected: NightPay[], alreadyToppedUp: Set<string>): TopupItem[] {
  const key = (r: { student_id: string; night: string }) => `${r.student_id}|${r.night}`;
  const before = new Map(stored.map((r) => [key(r), r]));
  const out: TopupItem[] = [];
  for (const e of expected) {
    if (!e.test_rate_applied || alreadyToppedUp.has(key(e))) continue;
    const s = before.get(key(e));
    const paid = s ? Number(s.amount) : 0;
    if (s?.test_rate_applied) continue;
    const diff = Math.round((Number(e.amount) - paid) * 100) / 100;
    if (diff > 0) out.push({ student_id: e.student_id, night: e.night, amount: diff });
  }
  return out.sort((a, b) => a.night.localeCompare(b.night));
}

/**
 * Nights ticked on a sheet after their payroll was already paid: the night's pay, once, on a later payroll.
 * (Ticked nights in unpaid payrolls are simply paid in their own week.)
 */
async function sheetTopups(upTo: string, supabase: SupabaseClient, done: Set<string>): Promise<TopupItem[]> {
  const from = addDays(upTo, -TOPUP_LOOKBACK_DAYS);
  const { data: marked } = await supabase.from("attendance_nights").select("student_id,night,amount")
    .eq("manual_note", SHEET_NOTE).gte("night", from).lte("night", upTo).order("night");
  const todo = (marked ?? []).filter((m) => !done.has(`${m.student_id}|${m.night}`));
  if (!todo.length) return [];
  const expected = await previewNights(todo[0].night, todo[todo.length - 1].night, supabase);
  const want = new Map(expected.map((r) => [`${r.student_id}|${r.night}`, Number(r.amount)]));
  const out: TopupItem[] = [];
  for (const m of todo) {
    const diff = Math.round(((want.get(`${m.student_id}|${m.night}`) ?? 0) - Number(m.amount)) * 100) / 100;
    if (diff > 0) out.push({ student_id: m.student_id, night: m.night, amount: diff });
  }
  return out;
}

/** Every top-up not yet paid, for nights up to `upTo`: late tests, and sheet ticks on paid payrolls. */
export async function outstandingTopups(upTo: string, supabase: SupabaseClient): Promise<TopupItem[]> {
  const tests = await testTopups(upTo, supabase);
  const doneAll = await fetchAll((a, b) => supabase.from("test_topups").select("student_id,night").gte("night", addDays(upTo, -TOPUP_LOOKBACK_DAYS)).order("night").order("student_id").range(a, b));
  if (doneAll.error) return tests;
  const seen = new Set([...(doneAll.data ?? []).map((d) => `${d.student_id}|${d.night}`), ...tests.map((t) => `${t.student_id}|${t.night}`)]);
  const sheets = await sheetTopups(upTo, supabase, seen);
  return [...tests, ...sheets].sort((a, b) => a.night.localeCompare(b.night));
}

/** Late tests: nights now at the test rate that were saved at the regular rate. Empty if migration 0017 isn't run yet. */
async function testTopups(upTo: string, supabase: SupabaseClient): Promise<TopupItem[]> {
  const { data: st } = await supabase.from("settings").select("topups_from").eq("id", 1).maybeSingle();
  const startedOn = (st as { topups_from?: string | null } | null)?.topups_from ?? null;
  if (!startedOn) return []; // migration 0017 not run yet
  const lookback = addDays(upTo, -TOPUP_LOOKBACK_DAYS);
  const from = startedOn > lookback ? startedOn : lookback; // nights before the new rule were paid under the old one
  if (from > upTo) return [];
  const done = await fetchAll((a, b) => supabase.from("test_topups").select("student_id,night").gte("night", from).order("night").order("student_id").range(a, b));
  if (done.error) return [];
  // Locked nights: in an approved week, or in a payroll that's already paid (those aren't recalculated).
  const [approved, { data: paid }] = await Promise.all([
    approvedWeeks(supabase),
    supabase.from("pay_periods").select("period_start,period_end").eq("status", "paid").lte("period_start", upTo).gte("period_end", from),
  ]);
  const locked = (n: string) => approved.has(weekStartOf(n)) || (paid ?? []).some((p) => p.period_start <= n && n <= p.period_end);
  const hasPaidUnapproved = (paid ?? []).length > 0;
  const expected = hasPaidUnapproved
    ? (await previewNights(from, upTo, supabase)).filter((r) => locked(r.night))
    : await previewApproved(from, upTo, supabase);
  if (!expected.length) return [];
  const stored = await fetchAll((a, b) => supabase.from("attendance_nights").select("student_id,night,amount,test_rate_applied")
    .gte("night", from).lte("night", upTo).order("night").order("student_id").range(a, b));
  return diffTopups(
    (stored.data as NightPay[]) ?? [],
    expected.map((r) => ({ student_id: r.student_id, night: r.night, amount: Number(r.amount), test_rate_applied: !!r.test_rate_applied })),
    new Set((done.data ?? []).map((d) => `${d.student_id}|${d.night}`)),
  );
}
