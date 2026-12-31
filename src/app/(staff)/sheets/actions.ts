"use server";

import { revalidatePath } from "next/cache";
import { requireRole, MANAGERS } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings } from "@/lib/data";
import { recalculate } from "@/lib/attendance";
import { isPaidNight } from "@/lib/locks";
import { addDays, zonedTimeToDate } from "@/lib/rules";
import { weekStartOf } from "@/lib/engine";
import { displayName } from "@/lib/names";
import { rulesFor, type DayType, type SpecialPeriod } from "@/lib/specialDays";
import { parsePeriod } from "@/lib/payroll";
import { SHEET_NOTE } from "@/lib/sheetLayout";


export interface SheetInfo {
  ok: true;
  student: string;
  studentId: string;
  period: string;
  periodLabel: string;
  page: number;
  scannedAt: string | null;
  /** Rows that have a box: row number on the sheet, the night, and how it reads. */
  boxes: { row: number; night: string; label: string }[];
}

export async function lookupSheet(id: string): Promise<SheetInfo | { ok: false; error: string }> {
  await requireRole(...MANAGERS);
  const supabase = await createClient();
  const { data: sheet } = await supabase.from("tick_sheets").select("*").eq("id", id).maybeSingle();
  if (!sheet) return { ok: false, error: "This sheet isn't in the system. Was it printed from this website?" };
  const { data: s } = await supabase.from("students").select("first_name,last_name").eq("id", sheet.student_id).maybeSingle();
  const p = parsePeriod(sheet.period);
  const rows = (sheet.rows ?? []) as { night: string; box: boolean }[];
  return {
    ok: true,
    student: s ? displayName(s.first_name, s.last_name) : "?",
    studentId: sheet.student_id,
    period: sheet.period,
    periodLabel: p ? `${formatDate(p.start)} – ${formatDate(p.end)}` : sheet.period,
    page: sheet.page,
    scannedAt: sheet.scanned_at,
    boxes: rows.flatMap((r, row) => (r.box ? [{ row, night: r.night, label: formatDate(r.night) }] : [])),
  };
}

/** paid: paid in its own week. topup: its payroll was already paid, so it's added to the next payroll. already: was paid anyway. */
export interface NightResult { night: string; label: string; result: "paid" | "topup" | "already" }

/** Pay the ticked nights as full nights, straight away. */
export async function applySheet(id: string, nights: string[]): Promise<{ ok: true; results: NightResult[] } | { ok: false; error: string }> {
  const me = await requireRole(...MANAGERS);
  const supabase = await createClient();
  const { data: sheet } = await supabase.from("tick_sheets").select("*").eq("id", id).maybeSingle();
  if (!sheet) return { ok: false, error: "This sheet isn't in the system." };
  const allowed = new Set(((sheet.rows ?? []) as { night: string; box: boolean }[]).filter((r) => r.box).map((r) => r.night));
  const wanted = [...new Set(nights)].filter((n) => allowed.has(n)).sort();
  const settings = await getSettings();
  const tz = settings.timezone;
  const [{ data: types }, { data: specials }, { data: current }] = await Promise.all([
    supabase.from("day_types").select("*"),
    supabase.from("special_periods").select("*"),
    wanted.length
      ? supabase.from("attendance_nights").select("night,status,manual_note").eq("student_id", sheet.student_id).in("night", wanted)
      : Promise.resolve({ data: [] as { night: string; status: string; manual_note: string | null }[] }),
  ]);
  const now = new Map((current ?? []).map((c) => [c.night, c]));
  const results: NightResult[] = [];
  const weeks = new Set<string>();
  for (const night of wanted) {
    const label = formatDate(night);
    const cur = now.get(night);
    if (cur && (cur.status === "paid" || cur.status === "test")) { results.push({ night, label, result: "already" }); continue; }
    const lockedPaid = await isPaidNight(night);
    const { rules } = rulesFor(night, settings, (types ?? []) as DayType[], (specials ?? []) as SpecialPeriod[]);
    const start = zonedTimeToDate(night, rules.session_start, tz);
    let end = zonedTimeToDate(night, rules.session_end, tz);
    if (end <= start) end = zonedTimeToDate(addDays(night, 1), rules.session_end, tz);
    const fix = {
      manual_clock_in: start.toISOString(), manual_clock_out: end.toISOString(),
      manual_note: SHEET_NOTE, edited_by: me.id, edited_at: new Date().toISOString(),
    };
    const { error } = cur
      ? await supabase.from("attendance_nights").update(fix).eq("student_id", sheet.student_id).eq("night", night)
      : await supabase.from("attendance_nights").insert({ student_id: sheet.student_id, night, status: "absent", ...fix });
    if (error) return { ok: false, error: error.message };
    // A night in a payroll that's already paid isn't changed there; its pay goes on the next payroll as a top-up.
    if (lockedPaid) { results.push({ night, label, result: "topup" }); continue; }
    weeks.add(weekStartOf(night));
    results.push({ night, label, result: "paid" });
  }
  // A changed week has to be approved again, same as a fix by hand.
  for (const week of weeks) {
    const { data } = await supabase.from("week_approvals").select("week_start").eq("week_start", week).maybeSingle();
    if (data) {
      await supabase.from("week_approvals").delete().eq("week_start", week);
      await supabase.from("audit_log").insert({ user_id: me.id, action: "week.unapprove", details: { week, reason: "tick sheet" } });
    }
  }
  const paid = results.filter((r) => r.result === "paid").map((r) => r.night);
  if (paid.length) await recalculate(paid[0], paid[paid.length - 1]);
  const topped = results.filter((r) => r.result === "topup").map((r) => r.night);
  const ticked = [...new Set([...(sheet.ticked ?? []), ...paid, ...topped])].sort();
  await supabase.from("tick_sheets").update({ scanned_at: new Date().toISOString(), scanned_by: me.id, ticked }).eq("id", id);
  await supabase.from("audit_log").insert({ user_id: me.id, action: "sheet.scan", details: { sheet: id, student: sheet.student_id, paid, topup: topped, skipped: results.filter((r) => r.result === "already").map((r) => r.night) } });
  if (topped.length) revalidatePath("/payroll");
  revalidatePath("/attendance");
  return { ok: true, results };
}

/** Take back nights that were paid from a sheet (if the photo was read wrong). */
export async function undoSheet(id: string, nights: string[]): Promise<{ ok: boolean; error?: string }> {
  const me = await requireRole(...MANAGERS);
  const supabase = await createClient();
  const { data: sheet } = await supabase.from("tick_sheets").select("*").eq("id", id).maybeSingle();
  if (!sheet) return { ok: false, error: "This sheet isn't in the system." };
  const list = [...new Set(nights)].filter((n) => (sheet.ticked ?? []).includes(n)).sort();
  if (!list.length) return { ok: true };
  // A top-up that was already paid out can't be taken back here.
  const { data: paidOut } = await supabase.from("test_topups").select("night").eq("student_id", sheet.student_id).in("night", list);
  if (paidOut?.length) return { ok: false, error: "Some of these nights were already paid out as a top-up in Payroll." };
  const inPaid = new Set<string>();
  for (const night of list) if (await isPaidNight(night)) inPaid.add(night);
  await supabase.from("attendance_nights")
    .update({ manual_clock_in: null, manual_clock_out: null, manual_note: null, edited_by: null, edited_at: null })
    .eq("student_id", sheet.student_id).eq("manual_note", SHEET_NOTE).in("night", list);
  const open = list.filter((n) => !inPaid.has(n));
  if (open.length) await recalculate(open[0], open[open.length - 1]);
  revalidatePath("/payroll");
  await supabase.from("tick_sheets").update({ ticked: (sheet.ticked ?? []).filter((n: string) => !list.includes(n)) }).eq("id", id);
  await supabase.from("audit_log").insert({ user_id: me.id, action: "sheet.undo", details: { sheet: id, nights: list } });
  revalidatePath("/attendance");
  return { ok: true };
}
