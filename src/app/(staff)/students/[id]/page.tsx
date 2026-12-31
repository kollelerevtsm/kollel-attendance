import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole, STAFF, MANAGERS } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings, todayIn } from "@/lib/data";
import { recalculate } from "@/lib/attendance";
import { listPeriods } from "@/lib/payroll";
import { displayName } from "@/lib/names";
import { localParts, minutesToLabel, type NightStatus } from "@/lib/rules";
import { Notice, PageTitle } from "@/components/Notice";
import { nightsInfo } from "@/lib/hebrew";
import { rulesFor, type DayType, type SpecialPeriod } from "@/lib/specialDays";
import { AutoSelect } from "@/components/AutoSelect";
import { StatusChip } from "@/components/StatusChip";
import { StudentForm, type StudentRow } from "../StudentForm";
import { deleteStudent, updateStudent } from "../actions";
import { clearFix, saveFix } from "../../attendance/actions";

export default async function StudentPage({ params, searchParams }: PageProps<"/students/[id]">) {
  const me = await requireRole(...STAFF);
  const canEdit = MANAGERS.includes(me.role);
  const { id } = await params;
  const sp = await searchParams;
  const settings = await getSettings();
  const tz = settings.timezone;
  const today = todayIn(tz);
  const supabase = await createClient();
  const { data } = await supabase.from("students").select("*").eq("id", id).maybeSingle();
  if (!data) notFound();
  const s = data as StudentRow;

  const periods = await listPeriods(settings, today, 12);
  const m = typeof sp.period === "string" ? /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(sp.period) : null;
  const period = m ? { start: m[1], end: m[2] } : periods[0] ?? { start: today, end: today };
  const periodParam = `${period.start}_${period.end}`;
  const here = `/students/${id}?period=${periodParam}`;

  if (canEdit) await recalculate(period.start, period.end); // approved weeks are left as they are

  const [{ data: rows }, { data: tests }] = await Promise.all([
    supabase.from("attendance_nights").select("*").eq("student_id", id).gte("night", period.start).lte("night", period.end).order("night"),
    supabase.from("test_takers").select("test_date").eq("student_id", id).order("test_date", { ascending: false }).limit(5),
  ]);
  const nights = rows ?? [];
  // Special days get their name next to the date, e.g. "/ חנוכה".
  const [{ data: types }, { data: specials }] = await Promise.all([
    supabase.from("day_types").select("*"),
    supabase.from("special_periods").select("*").lte("start_date", period.end).gte("end_date", period.start),
  ]);
  const info = nightsInfo(period.start, period.end, settings.off_holidays);
  const special = (night: string): string | null => {
    const t = rulesFor(night, settings, (types ?? []) as DayType[], (specials ?? []) as SpecialPeriod[]).type;
    if (t?.name) return t.name;
    return info.get(night)?.categories.includes("chanukah") ? "חנוכה" : null;
  };
  const paid = nights.filter((r) => Number(r.amount) > 0);
  const total = paid.reduce((sum, r) => sum + Number(r.amount), 0);

  const time = (iso: string | null) => (iso ? minutesToLabel(localParts(new Date(iso), tz).minutes) : "—");
  const hhmm = (iso: string | null) => {
    if (!iso) return "";
    const mins = localParts(new Date(iso), tz).minutes;
    return `${String(Math.floor(mins / 60)).padStart(2, "0")}:${String(mins % 60).padStart(2, "0")}`;
  };
  const periodLabel = (p: { start: string; end: string }) =>
    `${formatDate(p.start, { month: "short", day: "numeric" })} – ${formatDate(p.end, { month: "short", day: "numeric", year: "numeric" })}`;

  return (
    <>
      <PageTitle title={displayName(s.first_name, s.last_name)}>
        <Link className="btn-secondary" href={`/print/attendance/${periodParam}?student=${id}`}>Print report</Link>
        <Link className="btn-secondary" href="/students">Back</Link>
      </PageTitle>
      <Notice error={typeof sp.error === "string" ? sp.error : undefined} message={typeof sp.message === "string" ? sp.message : undefined} />

      <div className="mb-4 grid gap-3 sm:grid-cols-4">
        <div className="card"><div className="text-xs text-gray-500">PIN / Test ID</div><div className="font-mono text-xl font-semibold">{s.pin} <span className="text-gray-400">/ {s.test_pin ?? "—"}</span></div></div>
        <div className="card"><div className="text-xs text-gray-500">Paid nights</div><div className="text-xl font-semibold">{paid.length} of {nights.length}</div></div>
        <div className="card"><div className="text-xs text-gray-500">Earned this period</div><div className="text-xl font-semibold">${total.toFixed(2)}</div></div>
        <div className="card"><div className="text-xs text-gray-500">Last tests</div><div className="text-sm font-medium">{(tests ?? []).map((t) => formatDate(t.test_date, { month: "short", day: "numeric" })).join(", ") || "—"}</div></div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">Attendance: {periodLabel(period)}</h2>
        <form className="flex items-center gap-2" action={`/students/${id}`}>
          <AutoSelect name="period" defaultValue={periodParam} options={[
            ...periods.map((p) => ({ value: `${p.start}_${p.end}`, label: periodLabel(p) })),
            ...(!periods.some((p) => p.start === period.start) ? [{ value: periodParam, label: periodLabel(period) }] : []),
          ]} />
        </form>
      </div>
      <div className="card mb-8 overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-gray-50 text-left text-gray-600">
            <tr>
              <th className="px-3 py-2">Night</th>
              <th className="px-3 py-2">In</th>
              <th className="px-3 py-2">Out</th>
              <th className="px-3 py-2">Minutes</th>
              <th className="px-3 py-2">Status</th>
              <th className="px-3 py-2">Reason</th>
              {canEdit && <th className="px-3 py-2">Fix clock-in / out</th>}
            </tr>
          </thead>
          <tbody>
            {nights.map((r) => (
              <tr key={r.night} className="border-b align-top last:border-0">
                <td className="whitespace-nowrap px-3 py-2">
                  <Link className="text-brand-700 hover:underline" href={`/attendance/night/${r.night}`} dir="rtl">{formatDate(r.night, { weekday: "short", month: "short", day: "numeric" })}</Link>
                  {special(r.night) && <span className="font-bold text-gold-400" dir="rtl"> / {special(r.night)}</span>}
                </td>
                <td className="px-3 py-2">{time(r.clock_in)}</td>
                <td className="px-3 py-2">{time(r.clock_out)}</td>
                <td className="px-3 py-2">{r.minutes ?? "—"}</td>
                <td className="px-3 py-2"><StatusChip status={r.status as NightStatus} amount={Number(r.amount)} /></td>
                <td className="px-3 py-2 text-gray-600">{r.reason}{r.manual_note && <div className="text-xs text-amber-700">Fixed: {r.manual_note}</div>}</td>
                {canEdit && (
                  <td className="px-3 py-2">
                    <form action={saveFix} className="flex flex-wrap items-center gap-1">
                      <input type="hidden" name="night" value={r.night} />
                      <input type="hidden" name="student_id" value={id} />
                      <input type="hidden" name="back" value={here} />
                      <input className="input w-28 py-1" type="time" name="clock_in" defaultValue={hhmm(r.manual_clock_in)} aria-label="Clock in" />
                      <input className="input w-28 py-1" type="time" name="clock_out" defaultValue={hhmm(r.manual_clock_out)} aria-label="Clock out" />
                      <input className="input w-36 py-1" name="note" defaultValue={r.manual_note ?? ""} placeholder="Reason" dir="auto" />
                      <button className="btn-secondary px-2 py-1 text-xs" type="submit">Save</button>
                    </form>
                    {r.manual_note && (
                      <form action={clearFix}>
                        <input type="hidden" name="night" value={r.night} />
                        <input type="hidden" name="student_id" value={id} />
                        <input type="hidden" name="back" value={here} />
                        <button className="mt-1 text-xs text-gray-500 underline" type="submit">Remove fix</button>
                      </form>
                    )}
                  </td>
                )}
              </tr>
            ))}
            {nights.length === 0 && <tr><td colSpan={canEdit ? 7 : 6} className="px-3 py-6 text-center text-gray-500">No session nights for him in this period yet.</td></tr>}
          </tbody>
          {nights.length > 0 && (
            <tfoot className="border-t bg-gray-50 font-semibold">
              <tr><td className="px-3 py-2" colSpan={4}>Total</td><td className="px-3 py-2" colSpan={canEdit ? 3 : 2}>${total.toFixed(2)} · {paid.length} paid nights</td></tr>
            </tfoot>
          )}
        </table>
      </div>
      {canEdit && <p className="-mt-6 mb-8 text-xs text-gray-500">Fill in only the time that&apos;s wrong or missing (e.g. 20:30) and a reason. Weeks the principal already approved can&apos;t be changed until the approval is undone.</p>}

      <h2 className="mb-3 text-lg font-semibold">Details</h2>
      <StudentForm student={s} action={updateStudent} canEdit={canEdit} />

      {canEdit && (
        <details className="mt-10 rounded-lg border border-red-200 bg-white p-4">
          <summary className="cursor-pointer font-bold text-red-700">Delete this student</summary>
          <p className="mt-2 text-sm text-gray-700">
            This removes him and all his attendance for good. If he was ever paid, it isn&apos;t allowed; untick &quot;Active student&quot; above instead.
          </p>
          <form action={deleteStudent} className="mt-3">
            <input type="hidden" name="id" value={id} />
            <button className="btn-danger" type="submit">Yes, delete {displayName(s.first_name, s.last_name)}</button>
          </form>
        </details>
      )}
    </>
  );
}
