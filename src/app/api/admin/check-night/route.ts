import { NextResponse, type NextRequest } from "next/server";
import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { getSettings, todayIn } from "@/lib/data";
import { approvedWeeks, rulesLoader, sessionNights } from "@/lib/attendance";
import { buildRows, weekStartOf } from "@/lib/engine";
import { addDays } from "@/lib/rules";
import { fetchAll } from "@/lib/fetchAll";

/** Admin check: what the pay calculation sees for one night (scans, rules, results). Read-only. */
export async function GET(req: NextRequest) {
  const me = await getProfile();
  if (!me || me.role !== "admin") return new NextResponse("Not allowed", { status: 403 });
  const night = req.nextUrl.searchParams.get("date") ?? "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(night)) return new NextResponse("?date=YYYY-MM-DD", { status: 400 });
  const supabase = await createClient();
  const settings = await getSettings(supabase);
  const [approved, nights, students, scans, tests, takers, stored] = await Promise.all([
    approvedWeeks(supabase),
    sessionNights(night, night, supabase),
    fetchAll((a, b) => supabase.from("students").select("id,pin,test_pin,active,start_date").order("id").range(a, b)),
    fetchAll((a, b) => supabase.from("scans").select("id,student_id,user_pin,scanned_at")
      .gte("scanned_at", `${addDays(night, -1)}T00:00:00Z`).lte("scanned_at", `${addDays(night, 2)}T00:00:00Z`).order("id").range(a, b)),
    supabase.from("calendar_days").select("day").eq("is_test_date", true),
    supabase.from("test_takers").select("test_date,student_id"),
    supabase.from("attendance_nights").select("student_id,status,reason,amount").eq("night", night),
  ]);
  const rules = await rulesLoader(night, night, supabase);
  let computed: ReturnType<typeof buildRows> = [];
  let error: string | null = null;
  try {
    computed = buildRows({
      nights: [night], students: students.data ?? [], scans: scans.data ?? [],
      testDates: (tests.data ?? []).map((t) => t.day as string), takers: takers.data ?? [], manual: new Map(), settings, rulesFor: rules,
    });
  } catch (e) { error = (e as Error).message; }
  const r = rules(night);
  return NextResponse.json({
    night, today: todayIn(settings.timezone), isSessionNight: nights.includes(night), weekApproved: approved.has(weekStartOf(night)),
    rules: { session: `${r.session_start}-${r.session_end}`, clockIn: r.clock_in_opens, clockOut: r.clock_out_closes, required: r.required_minutes, base: r.base_rate, test: r.test_rate, tz: r.timezone },
    errors: { students: students.error?.message, scans: scans.error?.message, stored: stored.error?.message, compute: error },
    scansFound: (scans.data ?? []).length,
    scansWithStudent: (scans.data ?? []).filter((s) => s.student_id).length,
    computedStatuses: computed.reduce<Record<string, number>>((m, x) => ({ ...m, [x.status]: (m[x.status] ?? 0) + 1 }), {}),
    storedStatuses: (stored.data ?? []).reduce<Record<string, number>>((m, x) => ({ ...m, [x.status as string]: (m[x.status as string] ?? 0) + 1 }), {}),
    sample: computed.filter((x) => x.status !== "absent").slice(0, 3).map((x) => ({ status: x.status, reason: x.reason })),
  });
}
