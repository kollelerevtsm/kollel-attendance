import { createClient } from "./supabase/server";
import { displayName } from "@/lib/names";
import { getSettings, todayIn } from "./data";
import { approvedWeeks, sessionNights } from "./attendance";
import { recentPeriods, testPeriods, weekStartOf } from "./engine";
import type { Settings } from "./rules";
import { outstandingTopups, type TopupItem } from "./topups";
import { fetchAll } from "./fetchAll";

export type PeriodStatus = "paid" | "not_finished" | "needs_approval" | "ready";

export const PERIOD_LABEL: Record<PeriodStatus, string> = {
  paid: "Paid",
  not_finished: "Not finished",
  needs_approval: "Waiting for principal",
  ready: "Ready to pay",
};

export interface StudentTotal {
  student_id: string;
  name: string;
  base_nights: number;
  test_nights: number;
  amount: number;            // everything on his check, top-ups included
  check_number: string | null;
  check_date: string | null;
  topup_nights?: number;     // nights from earlier tests ticked late
  topup_amount?: number;
  topup_items?: TopupItem[];
}

export const periodParam = (p: { start: string; end: string }) => `${p.start}_${p.end}`;
export function parsePeriod(param: string): { start: string; end: string } | null {
  const m = /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(param);
  return m && m[1] <= m[2] ? { start: m[1], end: m[2] } : null;
}

export async function periodInfo(start: string, end: string) {
  const supabase = await createClient();
  const { timezone } = await getSettings();
  const today = todayIn(timezone);

  const { data: paid } = await supabase
    .from("pay_periods").select("*").eq("period_start", start).eq("period_end", end).maybeSingle();

  const nights = await sessionNights(start, end);
  const approved = await approvedWeeks();
  const unapproved = [...new Set(nights.map(weekStartOf))].filter((w) => !approved.has(w));

  let status: PeriodStatus;
  if (paid?.status === "paid") status = "paid";
  else if (end >= today) status = "not_finished";
  else if (unapproved.length) status = "needs_approval";
  else status = "ready";

  return { status, paidRow: paid, unapprovedWeeks: unapproved };
}

/** Totals per student. For a paid period, the saved payments; otherwise live from attendance. */
export async function periodTotals(start: string, end: string, paidRowId?: string): Promise<StudentTotal[]> {
  const supabase = await createClient();
  const { data: students } = await supabase.from("students").select("id,first_name,last_name");
  const name = new Map((students ?? []).map((s) => [s.id as string, displayName(s.first_name, s.last_name)]));

  if (paidRowId) {
    const { data } = await supabase.from("payments").select("*").eq("pay_period_id", paidRowId);
    return (data ?? [])
      .map((p) => ({
        student_id: p.student_id, name: name.get(p.student_id) ?? "?", base_nights: p.base_nights,
        test_nights: p.test_nights, amount: Number(p.amount), check_number: p.check_number, check_date: p.check_date,
        topup_nights: Number(p.topup_nights ?? 0), topup_amount: Number(p.topup_amount ?? 0),
      }))
      .sort((a, b) => a.name.localeCompare(b.name));
  }

  const { data: rows } = await fetchAll((a, b) => supabase
    .from("attendance_nights").select("student_id,night,amount,test_rate_applied").gte("night", start).lte("night", end).gt("amount", 0)
    .order("night").order("student_id").range(a, b));
  const alreadyPaid = await paidNightsCheck(start, end);
  const totals = new Map<string, StudentTotal>();
  for (const r of rows ?? []) {
    if (alreadyPaid(r.student_id, r.night)) continue; // paid in another period (e.g. before the pay period was changed)
    const t = totals.get(r.student_id) ?? {
      student_id: r.student_id, name: name.get(r.student_id) ?? "?", base_nights: 0, test_nights: 0, amount: 0, check_number: null, check_date: null,
    };
    if (r.test_rate_applied) t.test_nights++;
    else t.base_nights++;
    t.amount += Number(r.amount);
    totals.set(r.student_id, t);
  }

  // Test bonus: goes on the payroll of the period the test is in (or the first unpaid one after it),
  // so it's counted on one payroll only.
  const settings = await getSettings(supabase);
  const open = await unpaidPeriods(settings, todayIn(settings.timezone));
  const firstOpenFor = (day: string) => open.filter((o) => o.end >= day).sort((a, b) => a.end.localeCompare(b.end))[0];
  for (const item of await outstandingTopups(end, supabase)) {
    const home = firstOpenFor(item.test_date);
    if (home && (home.start !== start || home.end !== end)) continue;
    const t = totals.get(item.student_id) ?? {
      student_id: item.student_id, name: name.get(item.student_id) ?? "?", base_nights: 0, test_nights: 0, amount: 0, check_number: null, check_date: null,
    };
    t.topup_nights = (t.topup_nights ?? 0) + 1;
    t.topup_amount = Math.round(((t.topup_amount ?? 0) + item.amount) * 100) / 100;
    t.topup_items = [...(t.topup_items ?? []), item];
    t.amount = Math.round((t.amount + item.amount) * 100) / 100;
    totals.set(item.student_id, t);
  }
  return [...totals.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** After a period is paid: record its top-ups so they're never paid again. */
export async function recordTopups(periodId: string, totals: StudentTotal[]) {
  const items = totals.flatMap((t) => (t.topup_items ?? []).map((i) => ({ student_id: i.student_id, night: i.night, amount: i.amount, pay_period_id: periodId })));
  if (!items.length) return null;
  const supabase = await createClient();
  const { error } = await supabase.from("test_topups").upsert(items, { onConflict: "student_id,night", ignoreDuplicates: true });
  return error?.message ?? null;
}

/**
 * A test for "was this student already paid for this night?", from every paid period
 * overlapping [start, end] in which the student got a check.
 */
export async function paidNightsCheck(start: string, end: string): Promise<(studentId: string, night: string) => boolean> {
  const supabase = await createClient();
  const { data: periods } = await supabase
    .from("pay_periods").select("id,period_start,period_end").eq("status", "paid").lte("period_start", end).gte("period_end", start);
  if (!periods?.length) return () => false;
  const { data: pays } = await supabase.from("payments").select("pay_period_id,student_id").in("pay_period_id", periods.map((p) => p.id));
  const ranges = new Map<string, { start: string; end: string }[]>();
  const byId = new Map(periods.map((p) => [p.id as string, p]));
  for (const pay of pays ?? []) {
    const p = byId.get(pay.pay_period_id)!;
    ranges.set(pay.student_id, [...(ranges.get(pay.student_id) ?? []), { start: p.period_start, end: p.period_end }]);
  }
  return (studentId, night) => (ranges.get(studentId) ?? []).some((r) => r.start <= night && night <= r.end);
}

/** The most recent pay periods, newest first: calendar periods, or test to test. */
export async function listPeriods(settings: Settings, today: string, count: number) {
  if (settings.pay_period !== "test") return recentPeriods(today, settings.pay_period, count);
  const supabase = await createClient();
  const [{ data: tests }, { data: first }] = await Promise.all([
    supabase.from("calendar_days").select("day").eq("is_test_date", true),
    supabase.from("attendance_nights").select("night").order("night").limit(1),
  ]);
  return testPeriods((tests ?? []).map((t) => t.day as string), today, (first?.[0]?.night as string) ?? null, count);
}

/** What each student is owed right now: every paid night up to today not yet covered by a check. */
export async function owedNow(today: string): Promise<{ student_id: string; name: string; nights: number; amount: number; since: string }[]> {
  const supabase = await createClient();
  const [{ data: students }, { data: rows }, topups] = await Promise.all([
    supabase.from("students").select("id,first_name,last_name"),
    fetchAll((a, b) => supabase.from("attendance_nights").select("student_id,night,amount").lte("night", today).gt("amount", 0).order("night").order("student_id").range(a, b)),
    outstandingTopups(today, supabase),
  ]);
  const name = new Map((students ?? []).map((s) => [s.id as string, displayName(s.first_name, s.last_name)]));
  const nights = (rows ?? []).map((r) => r.night as string).sort();
  if (!nights.length) return [];
  const alreadyPaid = await paidNightsCheck(nights[0], today);
  const owed = new Map<string, { student_id: string; name: string; nights: number; amount: number; since: string }>();
  for (const r of rows ?? []) {
    if (alreadyPaid(r.student_id, r.night)) continue;
    const o = owed.get(r.student_id) ?? { student_id: r.student_id, name: name.get(r.student_id) ?? "?", nights: 0, amount: 0, since: r.night };
    o.nights++;
    o.amount += Number(r.amount);
    if (r.night < o.since) o.since = r.night;
    owed.set(r.student_id, o);
  }
  for (const t of topups) {
    const o = owed.get(t.student_id) ?? { student_id: t.student_id, name: name.get(t.student_id) ?? "?", nights: 0, amount: 0, since: t.night };
    o.amount = Math.round((o.amount + t.amount) * 100) / 100;
    if (t.night < o.since) o.since = t.night;
    owed.set(t.student_id, o);
  }
  return [...owed.values()].sort((a, b) => a.name.localeCompare(b.name));
}

/** Pay periods (most recent 24) that haven't been marked as paid, oldest first. */
export async function unpaidPeriods(settings: Settings, today: string) {
  const supabase = await createClient();
  const [periods, { data: paid }, { data: first }] = await Promise.all([
    listPeriods(settings, today, 24),
    supabase.from("pay_periods").select("period_start,period_end").eq("status", "paid"),
    supabase.from("attendance_nights").select("night").order("night").limit(1),
  ]);
  const done = new Set((paid ?? []).map((p) => `${p.period_start}_${p.period_end}`));
  const firstNight = (first?.[0]?.night as string | undefined) ?? today;
  return periods
    .filter((p) => !done.has(`${p.start}_${p.end}`) && p.end >= firstNight) // nothing to pay before the first night
    .sort((a, b) => a.start.localeCompare(b.start));
}

/**
 * What is owed to each student across every unpaid pay period, period by period, with a total.
 * Only periods that owe anything are included.
 */
export async function owedByPeriod(settings: Settings, today: string) {
  const all = await unpaidPeriods(settings, today);
  // Only periods that have ended are owed; the one still running isn't due yet.
  const periods = all.filter((p) => p.end < today);
  const running = all.find((p) => p.end >= today) ?? null;
  const per = await Promise.all(periods.map(async (p) => ({ ...p, totals: await periodTotals(p.start, p.end) })));
  const used = per.filter((p) => p.totals.some((t) => t.amount > 0));
  const runningTotal = running ? (await periodTotals(running.start, running.end)).reduce((sum, t) => sum + t.amount, 0) : 0;
  const students = new Map<string, { student_id: string; name: string; byPeriod: Record<string, number>; total: number }>();
  for (const p of used) {
    const key = `${p.start}_${p.end}`;
    for (const t of p.totals) {
      if (!(t.amount > 0)) continue;
      const row = students.get(t.student_id) ?? { student_id: t.student_id, name: t.name, byPeriod: {}, total: 0 };
      row.byPeriod[key] = Math.round(((row.byPeriod[key] ?? 0) + t.amount) * 100) / 100;
      row.total = Math.round((row.total + t.amount) * 100) / 100;
      students.set(t.student_id, row);
    }
  }
  return {
    periods: used.map((p) => ({ start: p.start, end: p.end, key: `${p.start}_${p.end}` })),
    rows: [...students.values()].sort((a, b) => a.name.localeCompare(b.name)),
    running: running ? { ...running, total: Math.round(runningTotal * 100) / 100 } : null,
  };
}
