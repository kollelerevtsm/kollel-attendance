import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole, STAFF } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings } from "@/lib/data";
import { fetchAll } from "@/lib/fetchAll";
import { parsePeriod } from "@/lib/payroll";
import { displayName } from "@/lib/names";
import { localParts, type NightStatus } from "@/lib/rules";
import { paidNightsCheck } from "@/lib/payroll";
import { PrintButton } from "@/components/PrintButton";
import { nightsInfo } from "@/lib/hebrew";
import { rulesFor, type DayType, type SpecialPeriod } from "@/lib/specialDays";
import "./report.css";

export const metadata = { title: "Attendance report" };

/** A mark for each status that reads without color, and its name in Yiddish. */
const MARK: Record<NightStatus, string> = { paid: "✓", test: "★", short: "½", absent: "✗", missing_in: "!", missing_out: "!" };
const NAME: Record<NightStatus, string> = {
  paid: "באצאלט", test: "בחינה", short: "צו קורץ", absent: "נישט געווען", missing_in: "פעלט אריינקומען", missing_out: "פעלט ארויסגיין",
};
/** Minutes as hours:minutes, e.g. 1:05. */
const hm = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`;
/** 12-hour clock time, e.g. 8:24 PM. */
const clock = (iso: string, tz: string) => {
  const m = localParts(new Date(iso), tz).minutes;
  const h = Math.floor(m / 60);
  return `${h % 12 || 12}:${String(m % 60).padStart(2, "0")} ${h < 12 ? "AM" : "PM"}`;
};

interface Night {
  student_id: string; night: string; status: NightStatus; amount: number;
  clock_in: string | null; clock_out: string | null; minutes: number | null; reason: string | null; manual_note: string | null;
}

export default async function AttendanceReport({ params, searchParams }: PageProps<"/print/attendance/[period]">) {
  await requireRole(...STAFF);
  const { period } = await params;
  const p = parsePeriod(period);
  if (!p) notFound();
  const sp = await searchParams;
  const only = typeof sp.student === "string" ? sp.student : null;
  const settings = await getSettings();
  const tz = settings.timezone;
  const supabase = await createClient();

  const [{ data: students }, nights, { data: tests }] = await Promise.all([
    supabase.from("students").select("id,first_name,last_name,pin,active").order("last_name").order("first_name"),
    fetchAll((a, b) => supabase.from("attendance_nights")
      .select("student_id,night,status,amount,clock_in,clock_out,minutes,reason,manual_note")
      .gte("night", p.start).lte("night", p.end).order("night").order("student_id").range(a, b)),
    supabase.from("test_takers").select("student_id,test_date").gte("test_date", p.start).lte("test_date", p.end),
  ]);
  // Special days get their name next to the date, e.g. "ב׳ מקץ, כ״ח כסלו / חנוכה".
  const [{ data: types }, { data: specials }] = await Promise.all([
    supabase.from("day_types").select("*"),
    supabase.from("special_periods").select("*").lte("start_date", p.end).gte("end_date", p.start),
  ]);
  const info = nightsInfo(p.start, p.end, settings.off_holidays);
  const special = (night: string): string | null => {
    const t = rulesFor(night, settings, (types ?? []) as DayType[], (specials ?? []) as SpecialPeriod[]).type;
    if (t?.name) return t.name;
    return info.get(night)?.categories.includes("chanukah") ? "חנוכה" : null;
  };
  const byStudent = new Map<string, Night[]>();
  for (const n of (nights.data ?? []) as Night[]) byStudent.set(n.student_id, [...(byStudent.get(n.student_id) ?? []), n]);
  const list = (students ?? []).filter((s) => (only ? s.id === only : byStudent.has(s.id)));
  const time = (iso: string | null) => (iso ? clock(iso, tz) : "—");
  const onClock = (r: Night) => (r.clock_in && r.clock_out ? Math.max(0, Math.round((new Date(r.clock_out).getTime() - new Date(r.clock_in).getTime()) / 60000)) : 0);
  const alreadyPaid = await paidNightsCheck(p.start, p.end);
  const range = `${formatDate(p.start, { year: "numeric" })} – ${formatDate(p.end, { year: "numeric" })}`;

  return (
    <div className="rep-root min-h-screen py-4">
      <div className="no-print mx-auto mb-4 flex max-w-[7.5in] flex-wrap items-center gap-2 rounded-lg bg-white p-4 text-sm shadow">
        <Link className="btn-secondary" href={only ? `/students/${only}?period=${period}` : `/payroll/${period}`}>Back</Link>
        <PrintButton />
        <span className="text-gray-600">{list.length} {list.length === 1 ? "student" : "students"}, one page each. Made to print in black and white.</span>
      </div>

      {list.map((s) => {
        const rows = byStudent.get(s.id) ?? [];
        const count = (st: NightStatus[]) => rows.filter((r) => st.includes(r.status)).length;
        const total = rows.reduce((sum, r) => sum + Number(r.amount), 0);
        const minutes = rows.reduce((sum, r) => sum + onClock(r), 0);
        const took = (tests ?? []).filter((t) => t.student_id === s.id).map((t) => formatDate(t.test_date));
        return (
          <section key={s.id} className="rep-sheet" dir="rtl">
            <div className="rep-inner">
              <header className="mb-4 border-b-2 border-black pb-3 text-center">
                <p className="text-[26pt] font-bold leading-tight">שעות תורה</p>
                <p className="text-[11pt]">כולל ערב תורתך שעשועי</p>
              </header>
              <div className="mb-4 flex items-end justify-between gap-4">
                <div>
                  <h1 className="text-[20pt] font-bold leading-tight">{displayName(s.first_name, s.last_name)}</h1>
                  <p className="text-[11pt]">נומער (PIN): <span dir="ltr">{s.pin}</span></p>
                </div>
                <div className="text-left text-[11pt]">
                  <p className="font-bold">צייט</p>
                  <p>{range}</p>
                </div>
              </div>

              <div className="mb-4 grid grid-cols-5 gap-2 text-center">
                {[
                  ["סך הכל", `$${total.toFixed(2)}`],
                  ["נעכט באצאלט", count(["paid", "test"])],
                  ["צו קורץ", count(["short"])],
                  ["פעלט א סקען", count(["missing_in", "missing_out"])],
                  ["נישט געווען", count(["absent"])],
                ].map(([k, v]) => (
                  <div key={k as string} className="rep-box">
                    <p className="text-[9.5pt]">{k}</p>
                    <p className="text-[15pt] font-bold" dir="ltr">{v}</p>
                  </div>
                ))}
              </div>
              {took.length > 0 && <p className="mb-3 text-[11pt]"><b>האט גענומען די בחינה:</b> {took.join("; ")}</p>}

              <table>
                <thead>
                  <tr><th style={{ textAlign: "right" }}>נאכט</th><th>אריין</th><th>ארויס</th><th>שעות</th><th style={{ textAlign: "right" }}>סטאטוס</th><th>באצאלט</th><th style={{ textAlign: "right" }}>הערה</th></tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.night} className={r.status === "missing_in" || r.status === "missing_out" ? "rep-row-miss" : ""}>
                      <td className="whitespace-nowrap" style={{ textAlign: "right" }}>{formatDate(r.night)}{special(r.night) ? <b> / {special(r.night)}</b> : null}</td>
                      <td className="whitespace-nowrap text-center" dir="ltr">{time(r.clock_in)}</td>
                      <td className="whitespace-nowrap text-center" dir="ltr">{time(r.clock_out)}</td>
                      <td className="text-center" dir="ltr">{onClock(r) ? hm(onClock(r)) : "—"}</td>
                      <td className="whitespace-nowrap" style={{ textAlign: "right" }}><span className="rep-mark">{MARK[r.status]}</span>{NAME[r.status]}</td>
                      <td className="whitespace-nowrap text-center" dir="ltr">{Number(r.amount) > 0 ? `$${Number(r.amount).toFixed(2)}` : "—"}{alreadyPaid(s.id, r.night) && Number(r.amount) > 0 ? " ✓" : ""}</td>
                      <td className="text-[9.5pt]" style={{ textAlign: "right" }} dir="auto">{r.manual_note ? `פאררעכט: ${r.manual_note}` : ""}</td>
                    </tr>
                  ))}
                  {rows.length === 0 && <tr><td colSpan={7} style={{ textAlign: "center" }}>קיין נעכט אין די צייט.</td></tr>}
                </tbody>
                {rows.length > 0 && (
                  <tfoot>
                    <tr>
                      <td style={{ textAlign: "right", fontWeight: 700 }} colSpan={3}>סך הכל</td>
                      <td className="text-center font-bold" dir="ltr">{hm(minutes)}</td>
                      <td />
                      <td className="text-center font-bold" dir="ltr">${total.toFixed(2)}</td>
                      <td />
                    </tr>
                  </tfoot>
                )}
              </table>
              <p className="mt-3 text-[9pt]">✓ באצאלט · ★ בחינה (בחינה־פרייז) · ½ צו קורץ, נישט גענוג צייט · ! פעלט אריינקומען אדער ארויסגיין · ✗ נישט געווען · א סכום מיט ✓ איז שוין באצאלט</p>
            </div>
          </section>
        );
      })}
      {list.length === 0 && <p className="mx-auto max-w-[7.5in] rounded-lg bg-white p-6 text-center" dir="rtl">קיין אנוועזנהייט אין די צייט.</p>}
    </div>
  );
}
