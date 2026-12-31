import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "./supabase/server";
import { getSettings, todayIn } from "./data";
import { nightsInfo } from "./hebrew";
import { addDays, isSessionNight } from "./rules";
import { sessionOverride, type CalendarRow } from "./calendarDay";
import { rulesFor, type DayType, type SpecialPeriod } from "./specialDays";
import { buildRows, rowKey, weekStartOf, type ManualFix } from "./engine";
import { fetchAll } from "./fetchAll";
import { loadRateHistory, ratesOn } from "./rates";

/** Session nights between start and end (inclusive), using the calendar and holidays. */
export async function sessionNights(start: string, end: string, client?: SupabaseClient): Promise<string[]> {
  const supabase = client ?? (await createClient());
  const settings = await getSettings(supabase);
  const { data } = await supabase.from("calendar_days").select("day,is_session,learning_topic,is_test_date,sync_type").gte("day", start).lte("day", end);
  const overrides = new Map((data ?? []).map((d) => [d.day as string, sessionOverride(d as CalendarRow)]));
  const info = nightsInfo(start, end, settings.off_holidays);
  const out: string[] = [];
  for (let d = start; d <= end; d = addDays(d, 1)) {
    if (isSessionNight(d, settings.session_weekdays, overrides.get(d), info.get(d)!.suggestedOff)) out.push(d);
  }
  return out;
}

export async function approvedWeeks(client?: SupabaseClient): Promise<Set<string>> {
  const supabase = client ?? (await createClient());
  const { data } = await supabase.from("week_approvals").select("week_start");
  return new Set((data ?? []).map((w) => w.week_start as string));
}

/**
 * Recalculate attendance rows for [start, end] from scans, test sheets and manual fixes.
 * Nights in approved weeks or in paid payrolls are never changed. Future nights are skipped.
 */
export async function recalculate(start: string, end: string, client?: SupabaseClient): Promise<{ nights: number; rows: number }> {
  const r = await computeAttendance(start, end, client, "save");
  return { nights: r.nights, rows: r.rows.length };
}

/** The pay rules for each night: Settings, rates by date, then any special day's own rules on top. */
export async function rulesLoader(start: string, end: string, client?: SupabaseClient) {
  const supabase = client ?? (await createClient());
  const settings = await getSettings(supabase);
  const [types, periods, rateHistory] = await Promise.all([
    supabase.from("day_types").select("*"),
    supabase.from("special_periods").select("*").lte("start_date", end).gte("end_date", start),
    loadRateHistory(supabase),
  ]);
  return (night: string) => rulesFor(night, { ...settings, ...ratesOn(night, settings, rateHistory) }, (types.data ?? []) as DayType[], (periods.data ?? []) as SpecialPeriod[]).rules;
}

/**
 * What the nights in APPROVED weeks would pay if worked out again now, without saving anything.
 * Used to find test top-ups: a test ticked after its nights were approved or paid.
 */
export async function previewApproved(start: string, end: string, client?: SupabaseClient) {
  return (await computeAttendance(start, end, client, "preview-approved")).rows;
}

/** What every night in the range would come to now, approved or not, without saving. */
export async function previewNights(start: string, end: string, client?: SupabaseClient) {
  return (await computeAttendance(start, end, client, "preview-all")).rows;
}

async function computeAttendance(start: string, end: string, client: SupabaseClient | undefined, mode: "save" | "preview-approved" | "preview-all") {
  const supabase = client ?? (await createClient());
  const settings = await getSettings(supabase);
  const today = todayIn(settings.timezone);
  const last = end < today ? end : today;
  if (start > last) return { nights: 0, rows: [] as ReturnType<typeof buildRows> };

  const approved = await approvedWeeks(supabase);
  const allNights = await sessionNights(start, last, supabase);
  // Paid payrolls stay exactly as they were paid (a later change there becomes a top-up instead).
  const { data: paidPeriods } = mode === "save"
    ? await supabase.from("pay_periods").select("period_start,period_end").eq("status", "paid").lte("period_start", last).gte("period_end", start)
    : { data: [] as { period_start: string; period_end: string }[] };
  const inPaid = (n: string) => (paidPeriods ?? []).some((p) => p.period_start <= n && n <= p.period_end);
  const nights = mode === "preview-all" ? allNights
    : allNights.filter((n) => (mode === "save" ? !approved.has(weekStartOf(n)) && !inPaid(n) : approved.has(weekStartOf(n))));

  // Each list can be over Supabase's 1000-row limit (a month of scans), so fetch every page.
  const [students, scans, tests, takers, existing, types, periods, rateHistory] = await Promise.all([
    fetchAll((a, b) => supabase.from("students").select("id,pin,test_pin,active,start_date").order("id").range(a, b)),
    fetchAll((a, b) => supabase
      .from("scans")
      .select("id,student_id,user_pin,scanned_at")
      .gte("scanned_at", `${addDays(start, -1)}T00:00:00Z`)
      .lte("scanned_at", `${addDays(last, 2)}T00:00:00Z`)
      .order("id").range(a, b)),
    fetchAll((a, b) => supabase.from("calendar_days").select("day").eq("is_test_date", true).order("day").range(a, b)),
    fetchAll((a, b) => supabase.from("test_takers").select("test_date,student_id").order("test_date").order("student_id").range(a, b)),
    fetchAll((a, b) => supabase
      .from("attendance_nights")
      .select("student_id,night,manual_clock_in,manual_clock_out,manual_note,edited_by,edited_at")
      .gte("night", start)
      .lte("night", last)
      .order("night").order("student_id").range(a, b)),
    supabase.from("day_types").select("*"),
    supabase.from("special_periods").select("*").lte("start_date", last).gte("end_date", start),
    loadRateHistory(supabase),
  ]);
  for (const r of [students, scans, tests, takers, existing, types, periods]) {
    if (r.error) throw new Error(r.error.message);
  }

  const manual = new Map<string, ManualFix>();
  for (const e of existing.data ?? []) {
    if (e.manual_clock_in || e.manual_clock_out) manual.set(rowKey(e.student_id, e.night), e as ManualFix);
  }

  const rows = buildRows({
    nights,
    students: students.data ?? [],
    scans: scans.data ?? [],
    testDates: (tests.data ?? []).map((t) => t.day as string),
    takers: takers.data ?? [],
    manual,
    settings,
    // Rates by date first, then any special day's own rates on top.
    rulesFor: (night) => rulesFor(night, { ...settings, ...ratesOn(night, settings, rateHistory) }, (types.data ?? []) as DayType[], (periods.data ?? []) as SpecialPeriod[]).rules,
  });

  if (mode !== "save") return { nights: nights.length, rows };

  if (rows.length) {
    const { error } = await supabase.from("attendance_nights").upsert(rows);
    if (error) throw new Error(error.message);
  }

  // Remove rows for nights that are no longer session nights (only in unapproved weeks).
  const keep = new Set(allNights);
  const stale = [...new Set((existing.data ?? []).map((e) => e.night as string))].filter(
    (n) => !keep.has(n) && !approved.has(weekStartOf(n)) && !inPaid(n),
  );
  if (stale.length) await supabase.from("attendance_nights").delete().in("night", stale);

  return { nights: nights.length, rows };
}
