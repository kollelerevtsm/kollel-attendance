import Link from "next/link";
import { topicOf } from "@/lib/calendarDay";
import { AlertTriangle, CalendarDays, CheckCircle2, ClipboardCheck, Fingerprint, GraduationCap, Wallet } from "lucide-react";
import { requireRole, STAFF } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings, todayIn } from "@/lib/data";
import { nightsInfo, parshaOfWeek } from "@/lib/hebrew";
import { addDays, minutesToLabel, timeToMinutes } from "@/lib/rules";
import { approvedWeeks, sessionNights } from "@/lib/attendance";
import { weekStartOf } from "@/lib/engine";
import { loadCalendar } from "@/lib/calendarData";
import { fetchAll } from "@/lib/fetchAll";
import { owedByPeriod } from "@/lib/payroll";

export default async function Dashboard() {
  await requireRole(...STAFF);
  const supabase = await createClient();
  const settings = await getSettings();
  const today = todayIn(settings.timezone);
  const info = nightsInfo(today, today, settings.off_holidays).get(today)!;
  const week = weekStartOf(today);

  const [{ data: day }, { count: activeCount }, { count: noPrint }, { data: nextTest }, { count: missing }, approved, recentNights] = await Promise.all([
    supabase.from("calendar_days").select("*").eq("day", today).maybeSingle(),
    supabase.from("students").select("id", { count: "exact", head: true }).eq("active", true),
    supabase.from("students").select("id", { count: "exact", head: true }).eq("active", true).eq("fingerprint_enrolled", false),
    supabase.from("calendar_days").select("day,learning_topic,sync_topic").eq("is_test_date", true).gte("day", today).order("day").limit(1).maybeSingle(),
    supabase.from("attendance_nights").select("student_id", { count: "exact", head: true }).gte("night", week).lte("night", today).in("status", ["missing_in", "missing_out"]),
    approvedWeeks(supabase),
    sessionNights(addDays(week, -28), addDays(week, -1), supabase),
  ]);
  const waiting = [...new Set(recentNights.map(weekStartOf))].filter((w) => !approved.has(w));

  // Money and learning, all students together.
  const [{ data: pays }, learned, owed] = await Promise.all([
    supabase.from("payments").select("amount"),
    fetchAll((a, b) => supabase.from("attendance_nights").select("night,minutes").gt("minutes", 0).order("night").order("student_id").range(a, b)),
    owedByPeriod(settings, today),
  ]);
  const paidSoFar = (pays ?? []).reduce((sum, p) => sum + Number(p.amount), 0);
  const owedNow = owed.rows.reduce((sum, r) => sum + r.total, 0);
  const minutesAll = (learned.data ?? []).reduce((sum, r) => sum + Number(r.minutes), 0);
  const minutesWeek = (learned.data ?? []).filter((r) => r.night >= week).reduce((sum, r) => sum + Number(r.minutes), 0);
  const hours = (m: number) => (m / 60).toLocaleString("en-US", { maximumFractionDigits: 0 });
  const money = (n: number) => `$${n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  const cal = await loadCalendar(today, today);
  const session = cal.isOn(today);
  const topic = cal.topic(today);
  const time = (t: string) => minutesToLabel(timeToMinutes(t));

  const todo: { href: string; icon: typeof AlertTriangle; text: string; tone: "warn" | "info" }[] = [];
  if ((missing ?? 0) > 0) todo.push({ href: `/attendance?week=${week}`, icon: AlertTriangle, tone: "warn", text: `${missing} missing clock-in or clock-out this week. Fix them on Attendance.` });
  if (waiting.length) todo.push({ href: `/attendance?week=${waiting[0]}`, icon: ClipboardCheck, tone: "info", text: `${waiting.length === 1 ? "1 week is" : `${waiting.length} weeks are`} waiting for the principal's approval` });
  if ((noPrint ?? 0) > 0) todo.push({ href: "/students", icon: Fingerprint, tone: "info", text: `${noPrint} active ${noPrint === 1 ? "student hasn't" : "students haven't"} scanned a fingerprint yet` });
  if (!nextTest) todo.push({ href: "/calendar", icon: GraduationCap, tone: "info", text: "No next test date is set. Add it on the Calendar." });

  return (
    <>
      <section className="relative mb-6 overflow-hidden rounded-2xl bg-leather-900 px-6 py-7 text-white sm:px-8">
        <div className="pointer-events-none absolute -right-16 -top-24 h-72 w-72 rounded-full bg-gold-400/20 blur-3xl" aria-hidden />
        <div className="relative flex flex-wrap items-end justify-between gap-6">
          <div>
            <p className="text-[15px] text-white/70">Tonight · {formatDate(today)}</p>
            <p className="mt-1 text-[40px] font-bold leading-tight text-gold-300" dir="rtl">ליל {info.hebrewDate}</p>
            <p className="mt-1 text-lg text-white/85" dir="rtl">{parshaOfWeek(today)}{info.holidays.length ? ` · ${info.holidays.join(" · ")}` : ""}</p>
          </div>
          <div className="text-right">
            {session ? (
              <>
                <p className="text-[15px] text-white/70">Session</p>
                <p className="text-3xl font-bold">{time(settings.session_start)} – {time(settings.session_end)}</p>
                <p className="text-[15px] text-white/70">Clock in from {time(settings.clock_in_opens)}</p>
              </>
            ) : (
              <p className="text-2xl font-bold text-white/85">No session tonight</p>
            )}
            {day?.is_test_date && <p className="mt-2 inline-block rounded-full bg-gold-400 px-3 py-1 text-sm font-bold text-leather-900">Test night</p>}
          </div>
        </div>
        {session && (
          <div className="relative mt-6 flex flex-wrap items-center gap-3 border-t border-white/15 pt-5">
            <p className="mr-auto text-[15px] text-white/85">
              Learning tonight: <span className="font-bold text-white" dir="auto">{topic || "not set"}</span>
            </p>
            <Link className="inline-flex min-h-10 items-center rounded-lg bg-gold-400 px-4 py-2 font-bold text-leather-900 hover:bg-gold-300" href={`/attendance/night/${today}`}>
              Open tonight&apos;s attendance
            </Link>
          </div>
        )}
      </section>

      <div className="mb-6 grid gap-4 sm:grid-cols-3">
        <Link href="/payroll" className="card block hover:border-brand-100 hover:bg-brand-50/40">
          <p className="text-sm text-gray-600">Paid so far</p>
          <p className="text-3xl font-bold text-leather-900">{money(paidSoFar)}</p>
          <p className="text-sm text-gray-500">All checks recorded</p>
        </Link>
        <Link href="/payroll" className="card block hover:border-brand-100 hover:bg-brand-50/40">
          <p className="text-sm text-gray-600">Owed now</p>
          <p className="text-3xl font-bold text-brand-700">{money(owedNow)}</p>
          <p className="text-sm text-gray-500">
            {owed.running ? `Plus ${money(owed.running.total)} so far in the period still running` : "Pay periods that have ended"}
          </p>
        </Link>
        <div className="card">
          <p className="text-sm text-gray-600" dir="rtl">שעות תורה</p>
          <p className="text-3xl font-bold text-leather-900">{hours(minutesAll)} <span className="text-lg font-normal text-gray-600">hours learned</span></p>
          <p className="text-sm text-gray-500">{hours(minutesWeek)} hours this week · all students, time in session</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card lg:col-span-2">
          <h2 className="mb-3 text-lg font-bold">Needs your attention</h2>
          {todo.length ? (
            <ul className="divide-y divide-line">
              {todo.map((t) => (
                <li key={t.text}>
                  <Link href={t.href} className="flex items-center gap-3 rounded-lg px-2 py-3 hover:bg-brand-50">
                    <t.icon size={20} className={t.tone === "warn" ? "shrink-0 text-red-700" : "shrink-0 text-brand-700"} aria-hidden />
                    <span className="text-[15px]">{t.text}</span>
                  </Link>
                </li>
              ))}
            </ul>
          ) : (
            <p className="flex items-center gap-2 text-[15px] text-brand-800"><CheckCircle2 size={20} aria-hidden /> All caught up. Nothing needs fixing right now.</p>
          )}
        </section>

        <section className="card space-y-4">
          <div>
            <p className="text-sm text-gray-600">Active students</p>
            <p className="text-3xl font-bold">{activeCount ?? 0}</p>
          </div>
          <div>
            <p className="text-sm text-gray-600">Next test</p>
            <p className="text-lg font-bold" dir="rtl">{nextTest ? formatDate(nextTest.day) : "Not set"}</p>
            {topicOf(nextTest ?? undefined) && <p className="text-sm text-gray-700" dir="rtl">{topicOf(nextTest ?? undefined)}</p>}
          </div>
        </section>
      </div>

      <h2 className="mb-3 mt-8 text-lg font-bold">Go to</h2>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          { href: "/attendance", icon: ClipboardCheck, title: "Attendance", text: "This week, night by night" },
          { href: "/tests", icon: GraduationCap, title: "Test sheet", text: "Who took each test" },
          { href: "/payroll", icon: Wallet, title: "Payroll", text: "What's owed and checks" },
          { href: "/calendar", icon: CalendarDays, title: "Calendar", text: "Nights on, off and tests" },
        ].map((g) => (
          <Link key={g.href} href={g.href} className="group flex items-start gap-3 rounded-xl border border-line bg-white p-4 hover:border-brand-100 hover:bg-brand-50">
            <g.icon size={22} className="mt-0.5 shrink-0 text-brand-700" aria-hidden />
            <span>
              <span className="block font-bold text-leather-900">{g.title}</span>
              <span className="block text-sm text-gray-600">{g.text}</span>
            </span>
          </Link>
        ))}
      </div>
    </>
  );
}
