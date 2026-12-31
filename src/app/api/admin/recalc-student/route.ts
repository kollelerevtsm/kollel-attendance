import { NextResponse, type NextRequest } from "next/server";
import { getProfile } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { previewApproved } from "@/lib/attendance";
import { isPaidNight } from "@/lib/locks";

/**
 * Admin: work out one student's nights again inside approved weeks, without touching anyone else.
 * For a student whose start date was fixed after the weeks were approved.
 * Shows what would change; add &save=1 to store it. Nights in paid pay periods are left alone.
 */
export async function GET(req: NextRequest) {
  const me = await getProfile();
  if (!me || me.role !== "admin") return new NextResponse("Not allowed", { status: 403 });
  const sp = req.nextUrl.searchParams;
  const id = sp.get("id") ?? "", from = sp.get("from") ?? "", to = sp.get("to") ?? "";
  if (!id || !/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return new NextResponse("?id=&from=YYYY-MM-DD&to=YYYY-MM-DD", { status: 400 });
  const supabase = await createClient();
  const rows = (await previewApproved(from, to, supabase)).filter((r) => r.student_id === id);
  const { data: stored } = await supabase.from("attendance_nights").select("night,status,amount,manual_note").eq("student_id", id).gte("night", from).lte("night", to);
  const have = new Map((stored ?? []).map((s) => [s.night, s]));
  const out: { night: string; before: string; after: string; change: boolean; paidPeriod: boolean; manual: boolean }[] = [];
  for (const r of rows) {
    const cur = have.get(r.night);
    const same = cur && cur.status === r.status && Number(cur.amount) === Number(r.amount);
    const paidPeriod = await isPaidNight(r.night);
    out.push({ night: r.night, before: cur ? `${cur.status} $${cur.amount}` : "—", after: `${r.status} $${r.amount}`, change: !same, paidPeriod, manual: !!cur?.manual_note });
  }
  const toSave = rows.filter((r, i) => out[i].change && !out[i].paidPeriod && !out[i].manual);
  let saved = 0;
  if (sp.get("save") === "1" && toSave.length) {
    const { error } = await supabase.from("attendance_nights").upsert(toSave);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    saved = toSave.length;
    await supabase.from("audit_log").insert({ user_id: me.id, action: "attendance.recalc_student", details: { id, from, to, nights: toSave.map((r) => r.night) } });
  }
  return NextResponse.json({ nights: out.length, wouldChange: toSave.length, saved, skippedPaid: out.filter((o) => o.change && o.paidPeriod).map((o) => o.night), rows: out });
}
