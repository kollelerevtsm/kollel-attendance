import Link from "next/link";
import { notFound } from "next/navigation";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate } from "@/lib/data";
import { displayName } from "@/lib/names";
import { getCheckSettings } from "@/lib/checkSettings";
import { CheckSheet } from "@/components/CheckSheet";
import { PrintButton } from "@/components/PrintButton";
import "../../checks/[period]/checks.css";

export const metadata = { title: "Check" };

export default async function WorkerCheckPage({ params }: PageProps<"/print/worker-check/[payment]">) {
  await requireRole("admin", "payroll");
  const { payment } = await params;
  const supabase = await createClient();
  const { data: p } = await supabase.from("worker_payments").select("*, workers(first_name,last_name,job)").eq("id", payment).maybeSingle();
  if (!p || p.method !== "check") notFound();
  const cs = await getCheckSettings();
  const w = p.workers as { first_name: string; last_name: string; job: string };
  const periodLabel = p.period_start && p.period_end
    ? `${formatDate(p.period_start, { month: "short", day: "numeric" })} – ${formatDate(p.period_end, { month: "short", day: "numeric", year: "numeric" })}`
    : formatDate(p.paid_on, { month: "short", day: "numeric", year: "numeric" });
  const lines: [string, string][] = [];
  if (p.hours) lines.push(["Hours worked", Number(p.hours).toFixed(2)]);
  if (p.note) lines.push(["Note", p.note]);
  const missingBank = cs.stock === "blank" && (!cs.routing_number || !cs.account_number);

  return (
    <div className="checks-root min-h-screen py-4">
      <div className="no-print mx-auto mb-4 max-w-[8.5in] space-y-3 rounded-lg bg-white p-4 text-sm shadow">
        <div className="flex flex-wrap items-center gap-2">
          <Link className="btn-secondary" href={`/workers/${p.worker_id}`}>Back</Link>
          <PrintButton />
          <span className="text-gray-600">Check #{p.check_number} · ${Number(p.amount).toFixed(2)}</span>
        </div>
        {missingBank && <p className="rounded bg-red-50 p-2 text-red-700">The bank details aren&apos;t set up yet. <Link className="underline" href="/payroll/check-setup">Check setup</Link></p>}
        <p className="text-gray-600">The payment is already saved. Print on letter-size check paper at <strong>Actual size / 100%</strong>.</p>
      </div>
      <CheckSheet
        c={{ number: p.check_number, date: p.paid_on, payee: displayName(w.first_name, w.last_name), amount: Number(p.amount), lines }}
        cs={cs}
        periodLabel={periodLabel}
        memo={`${w.job} ${periodLabel}`}
      />
    </div>
  );
}
