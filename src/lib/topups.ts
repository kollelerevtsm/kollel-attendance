import type { SupabaseClient } from "@supabase/supabase-js";
import { addDays } from "./rules";
import { fetchAll } from "./fetchAll";
import { rulesLoader } from "./attendance";
import { coveringTest } from "./rules";

export interface TopupItem { student_id: string; night: string; amount: number; test_date: string }
interface NightPay { student_id: string; night: string; amount: number; test_rate_applied: boolean; status?: string }

/** How far back a test bonus is still paid. */
export const TOPUP_LOOKBACK_DAYS = 120;

/**
 * Test bonus: a student who took a test earns the test rate for the nights it covers (from the night after
 * the previous test up to the night before the test). Those nights are saved at the regular rate, so each
 * paid one is owed the difference, once. It is paid on the payroll of the period the test is in.
 */
export function testBonuses(
  stored: NightPay[],
  testDates: string[],
  takers: { test_date: string; student_id: string }[],
  diffOn: (night: string) => number,
  alreadyPaid: Set<string>,
  testsFrom: string,
): TopupItem[] {
  const took = new Map<string, Set<string>>();
  for (const t of takers) took.set(t.student_id, (took.get(t.student_id) ?? new Set()).add(t.test_date));
  const out: TopupItem[] = [];
  for (const r of stored) {
    if (!(Number(r.amount) > 0) || r.test_rate_applied || alreadyPaid.has(`${r.student_id}|${r.night}`)) continue;
    const test = coveringTest(r.night, testDates);
    if (!test || test === r.night || test < testsFrom || !took.get(r.student_id)?.has(test)) continue;
    const diff = Math.round(diffOn(r.night) * 100) / 100;
    if (diff > 0) out.push({ student_id: r.student_id, night: r.night, amount: diff, test_date: test });
  }
  return out.sort((a, b) => a.night.localeCompare(b.night));
}

/** Every test bonus not yet paid, for tests up to `upTo`. Empty if migration 0017 isn't run yet. */
export async function outstandingTopups(upTo: string, supabase: SupabaseClient): Promise<TopupItem[]> {
  const { data: st } = await supabase.from("settings").select("topups_from").eq("id", 1).maybeSingle();
  const testsFrom = (st as { topups_from?: string | null } | null)?.topups_from ?? null;
  if (!testsFrom) return []; // migration 0017 not run yet
  const from = addDays(upTo, -TOPUP_LOOKBACK_DAYS);
  const [done, stored, tests, takers, rules] = await Promise.all([
    fetchAll((a, b) => supabase.from("test_topups").select("student_id,night").gte("night", from).order("night").order("student_id").range(a, b)),
    fetchAll((a, b) => supabase.from("attendance_nights").select("student_id,night,amount,test_rate_applied,status")
      .gte("night", from).lte("night", upTo).order("night").order("student_id").range(a, b)),
    supabase.from("calendar_days").select("day").eq("is_test_date", true).lte("day", upTo).order("day"),
    supabase.from("test_takers").select("test_date,student_id").gte("test_date", from).lte("test_date", upTo),
    rulesLoader(from, upTo, supabase),
  ]);
  if (done.error) return [];
  return testBonuses(
    (stored.data as NightPay[]) ?? [],
    (tests.data ?? []).map((t) => t.day as string),
    takers.data ?? [],
    (night) => { const r = rules(night); return Number(r.test_rate) - Number(r.base_rate); },
    new Set((done.data ?? []).map((d) => `${d.student_id}|${d.night}`)),
    testsFrom,
  );
}
