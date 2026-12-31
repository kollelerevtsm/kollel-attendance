import { NextResponse, type NextRequest } from "next/server";
import { getProfile } from "@/lib/auth";
import { createAdminClient } from "@/lib/supabase/admin";
import { fetchRecords } from "@/lib/crosschex";
import { ingestScans } from "@/lib/ingest";
import { fetchAll } from "@/lib/fetchAll";
import { localParts, normalizePin } from "@/lib/rules";
import { getSettings } from "@/lib/data";

/**
 * Admin: compare what CrossChex has with what the system received, for ?from=YYYY-MM-DD&to=YYYY-MM-DD.
 * Read-only unless &save=1, which saves the missing scans (repeats are skipped).
 */
export async function GET(req: NextRequest) {
  const me = await getProfile();
  if (!me || me.role !== "admin") return new NextResponse("Not allowed", { status: 403 });
  const from = req.nextUrl.searchParams.get("from") ?? "";
  const to = req.nextUrl.searchParams.get("to") ?? "";
  if (![from, to].every((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))) return new NextResponse("?from=YYYY-MM-DD&to=YYYY-MM-DD", { status: 400 });
  const admin = createAdminClient();
  const { timezone } = await getSettings(admin);
  const begin = new Date(`${from}T12:00:00Z`);
  const end = new Date(new Date(`${to}T12:00:00Z`).getTime() + 86_400_000);
  if (req.nextUrl.searchParams.get("raw") === "1") {
    const { fetchRecordsPage } = await import("@/lib/crosschex");
    const page = Number(req.nextUrl.searchParams.get("page") ?? 1);
    try { return NextResponse.json(await fetchRecordsPage(begin, end, page)); } catch (e) { return NextResponse.json({ error: (e as Error).message }); }
  }
  const pinQ = req.nextUrl.searchParams.get("pin");
  if (pinQ) {
    const { data } = await admin.from("scans").select("scanned_at,source,student_id").eq("user_pin", normalizePin(pinQ))
      .gte("scanned_at", begin.toISOString()).lte("scanned_at", end.toISOString()).order("scanned_at");
    return NextResponse.json((data ?? []).map((s) => { const l = localParts(new Date(s.scanned_at), timezone); return `${l.date} ${Math.floor(l.minutes / 60)}:${String(l.minutes % 60).padStart(2, "0")} ${s.source}`; }));
  }
  let records;
  try { records = await fetchRecords(begin, end); } catch (e) { return NextResponse.json({ error: `CrossChex: ${(e as Error).message}` }); }
  const have = await fetchAll((a, b) => admin.from("scans").select("external_id")
    .gte("scanned_at", begin.toISOString()).lte("scanned_at", end.toISOString()).order("external_id").range(a, b));
  const known = new Set((have.data ?? []).map((s) => s.external_id as string));
  const missing = records.filter((r) => !known.has(r.external_id));
  const byPinNight: Record<string, number> = {};
  for (const r of missing) {
    const night = localParts(new Date(r.scanned_at), timezone).date;
    const key = `${normalizePin(r.user_pin)} ${night}`;
    byPinNight[key] = (byPinNight[key] ?? 0) + 1;
  }
  let saved = null;
  if (req.nextUrl.searchParams.get("save") === "1" && missing.length) saved = await ingestScans(missing, admin, "api_sync");
  return NextResponse.json({ from, to, inCrossChex: records.length, inSystem: known.size, missing: missing.length, missingByIdAndDate: byPinNight, saved });
}
