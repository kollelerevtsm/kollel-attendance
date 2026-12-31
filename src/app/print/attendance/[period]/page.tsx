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
import QRCode from "qrcode";
import { createHash } from "node:crypto";
import { SHEET, NO_BOX, boxRect, qrText } from "@/lib/sheetLayout";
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
  // Split each student's nights into pages and give each page a sheet id for its QR code.
  const pagesOf = (rows: Night[]) => {
    const out: Night[][] = [];
    for (let i = 0; i < rows.length; i += SHEET.maxRows) out.push(rows.slice(i, i + SHEET.maxRows));
    return out.length ? out : [[]];
  };
  const layout = list.map((s) => ({ s, pages: pagesOf(byStudent.get(s.id) ?? []) }));
  const sheetRows = layout.flatMap(({ s, pages }) => pages.map((rows, i) => {
    const r = rows.map((n) => ({ night: n.night, box: !NO_BOX.has(n.status) }));
    return { student_id: s.id, period, page: i + 1, rows: r, rows_key: createHash("sha1").update(JSON.stringify(r)).digest("hex").slice(0, 16) };
  }));
  const ids = new Map<string, string>();
  for (let i = 0; i < sheetRows.length; i += 200) {
    const { data } = await supabase.from("tick_sheets")
      .upsert(sheetRows.slice(i, i + 200), { onConflict: "student_id,period,page,rows_key" })
      .select("id,student_id,page");
    for (const d of data ?? []) ids.set(`${d.student_id}:${d.page}`, d.id);
  }
  const qrSvg = async (id: string | undefined) =>
    id ? await QRCode.toString(qrText(id), { type: "svg", margin: 0, errorCorrectionLevel: "M", color: { dark: "#000", light: "#fff" } }) : "";
  const qrs = new Map<string, string>();
  await Promise.all([...ids.entries()].map(async ([k, id]) => qrs.set(k, await qrSvg(id))));

  const range = `${formatDate(p.start, { year: "numeric" })} – ${formatDate(p.end, { year: "numeric" })}`;

  /** Columns from the right edge, in inches: night, in, out, hours, status, pay; the tick column is left of them. */
  const COLS: [string, number][] = [["נאכט", 1.85], ["אריין", 0.8], ["ארויס", 0.8], ["שעות", 0.5], ["סטאטוס", 1.15], ["באצאלט", 0.75]];
  const colX = (() => { let x = SHEET.right; return COLS.map(([, w]) => { x -= w; return { left: x, width: w }; }); })();
  const inch = (n: number) => `${n}in`;
  const cell = (i: number, extra?: React.CSSProperties): React.CSSProperties => ({ position: "absolute", left: inch(colX[i].left), width: inch(colX[i].width), top: 0, bottom: 0, ...extra });
  const tickCell: React.CSSProperties = { position: "absolute", left: inch(SHEET.left), width: inch(SHEET.tickW), top: 0, bottom: 0 };

  return (
    <div className="rep-root min-h-screen py-4">
      <div className="no-print mx-auto mb-4 flex max-w-[7.5in] flex-wrap items-center gap-2 rounded-lg bg-white p-4 text-sm shadow">
        <Link className="btn-secondary" href={only ? `/students/${only}?period=${period}` : `/payroll/${period}`}>Back</Link>
        <PrintButton />
        <Link className="btn-secondary" href="/sheets/scan">Scan filled-in sheets</Link>
        <span className="text-gray-600">{list.length} {list.length === 1 ? "student" : "students"}. Black and white is fine. Make sure the whole page prints, with all 4 corner squares.</span>
      </div>

      {layout.flatMap(({ s, pages }) => {
        const all = byStudent.get(s.id) ?? [];
        const count = (st: NightStatus[]) => all.filter((r) => st.includes(r.status)).length;
        const total = all.reduce((sum, r) => sum + Number(r.amount), 0);
        const minutes = all.reduce((sum, r) => sum + onClock(r), 0);
        const took = (tests ?? []).filter((t) => t.student_id === s.id).map((t) => formatDate(t.test_date));
        return pages.map((rows, pi) => {
          const last = pi === pages.length - 1;
          const footY = SHEET.rowsY + rows.length * SHEET.rowH;
          return (
            <section key={`${s.id}-${pi}`} className="rep-sheet tick-sheet" dir="rtl">
              {(["tl", "tr", "bl", "br"] as const).map((c) => <i key={c} className={`tick-marker tick-${c}`} />)}
              <div className="tick-qr" dangerouslySetInnerHTML={{ __html: qrs.get(`${s.id}:${pi + 1}`) ?? "" }} />

              <div className="tick-head">
                <p className="text-[22pt] font-bold leading-none">שעות תורה</p>
                <p className="text-[10pt]">כולל ערב תורתך שעשועי</p>
                <h1 className="mt-1 text-[17pt] font-bold leading-tight">{displayName(s.first_name, s.last_name)}</h1>
                <p className="text-[10pt]">נומער (PIN): <span dir="ltr">{s.pin}</span> &nbsp;|&nbsp; {range}{pages.length > 1 ? ` | בלאט ${pi + 1} פון ${pages.length}` : ""}</p>
                {took.length > 0 && <p className="text-[9.5pt]"><b>בחינה:</b> {took.join("; ")}</p>}
              </div>
              <div className="tick-summary">
                {[
                  ["סך הכל", `$${total.toFixed(2)}`],
                  ["נעכט באצאלט", count(["paid", "test"])],
                  ["צו קורץ", count(["short"])],
                  ["פעלט א סקען", count(["missing_in", "missing_out"])],
                  ["נישט געווען", count(["absent"])],
                ].map(([k, v]) => (
                  <div key={k as string} className="rep-box">
                    <p className="text-[8.5pt]">{k}</p>
                    <p className="text-[13pt] font-bold" dir="ltr">{v}</p>
                  </div>
                ))}
              </div>

              <div className="tick-row tick-headrow" style={{ top: inch(SHEET.headY) }}>
                {COLS.map(([name], i) => <div key={name} style={cell(i)}>{name}</div>)}
                <div style={tickCell} className="text-[8.5pt] leading-tight">געווען ✓</div>
              </div>
              {rows.map((r, i) => (
                <div key={r.night} className={`tick-row ${r.status === "missing_in" || r.status === "missing_out" ? "font-bold" : ""}`} style={{ top: inch(SHEET.rowsY + i * SHEET.rowH) }}>
                  <div style={cell(0, { textAlign: "right" })}>{formatDate(r.night)}{special(r.night) ? <b> / {special(r.night)}</b> : null}</div>
                  <div style={cell(1)} dir="ltr">{time(r.clock_in)}</div>
                  <div style={cell(2)} dir="ltr">{time(r.clock_out)}</div>
                  <div style={cell(3)} dir="ltr">{onClock(r) ? hm(onClock(r)) : "—"}</div>
                  <div style={cell(4, { textAlign: "right" })}><span className="rep-mark">{MARK[r.status]}</span>{NAME[r.status]}{r.manual_note ? " ✎" : ""}</div>
                  <div style={cell(5)} dir="ltr">{Number(r.amount) > 0 ? `$${Number(r.amount).toFixed(2)}` : "—"}{alreadyPaid(s.id, r.night) && Number(r.amount) > 0 ? " ✓" : ""}</div>
                  <div style={tickCell} />
                </div>
              ))}
              {rows.map((r, i) => !NO_BOX.has(r.status) && (() => {
                const b = boxRect(i);
                return <i key={`b${r.night}`} className="tick-box" style={{ left: inch(b.x), top: inch(b.y), width: inch(b.size), height: inch(b.size) }} />;
              })())}
              {rows.length === 0 && <p className="tick-row" style={{ top: inch(SHEET.rowsY), textAlign: "center" }}>קיין נעכט אין די צייט.</p>}
              {last && rows.length > 0 && (
                <div className="tick-row tick-foot" style={{ top: inch(footY) }}>
                  <div style={cell(0, { textAlign: "right" })}>סך הכל</div>
                  <div style={cell(3)} dir="ltr">{hm(minutes)}</div>
                  <div style={cell(5)} dir="ltr">${total.toFixed(2)}</div>
                </div>
              )}
              <div className="tick-note" style={{ top: inch(footY + (last && rows.length ? SHEET.rowH : 0) + 0.12) }}>
                <p><b>ביסט געווען א נאכט און נישט געסקענט?</b> מאך א ✓ אינעם קעסטל ביי יענע נאכט, און גיב צוריק דעם בלאט.</p>
                <p className="mt-1 text-[8.5pt]">✓ באצאלט · ★ בחינה · ½ צו קורץ · ! פעלט אריינקומען אדער ארויסגיין · ✗ נישט געווען · ✎ פאררעכט · א סכום מיט ✓ איז שוין באצאלט</p>
              </div>
            </section>
          );
        });
      })}
      {list.length === 0 && <p className="mx-auto max-w-[7.5in] rounded-lg bg-white p-6 text-center" dir="rtl">קיין אנוועזנהייט אין די צייט.</p>}
    </div>
  );
}
