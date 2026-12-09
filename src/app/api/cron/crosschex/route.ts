import { NextResponse, type NextRequest } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { pullFromCrossChex } from "@/lib/pull";
import { forwardUnmatchedScans } from "@/lib/forward";

// Vercel Cron runs this every night (see vercel.json) as a backup to the webhook.
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get("authorization") !== `Bearer ${secret}`) {
    return NextResponse.json({ error: "Not allowed" }, { status: 401 });
  }
  const supabase = createAdminClient();
  try {
    const pulled = await pullFromCrossChex(supabase, 3);
    const forwarded = await forwardUnmatchedScans(supabase); // retries anything the bookkeeping system missed
    const result = { ...pulled, forwarded: forwarded.sent, ...(forwarded.error ? { forward_error: forwarded.error } : {}) };
    await supabase.from("audit_log").insert({ action: "crosschex.nightly_pull", details: result });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    await supabase.from("audit_log").insert({ action: "crosschex.nightly_pull_error", details: { error: (e as Error).message } });
    return NextResponse.json({ ok: false, error: (e as Error).message }, { status: 500 });
  }
}
