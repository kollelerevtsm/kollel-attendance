import Link from "next/link";
import { requireRole, STAFF } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings, todayIn } from "@/lib/data";
import { periodOf } from "@/lib/engine";
import { displayName } from "@/lib/names";
import { hoursLabel, summarize } from "@/lib/workerHours";
import { currentRates, workerBalances, workerShifts, WORKER_PAYERS, type Worker } from "@/lib/workers";
import { Notice, PageTitle } from "@/components/Notice";

export default async function WorkersPage({ searchParams }: PageProps<"/workers">) {
  const me = await requireRole(...STAFF);
  const sp = await searchParams;
  const settings = await getSettings();
  const today = todayIn(settings.timezone);
  const kind = settings.worker_pay_period ?? "weekly";
  const period = periodOf(today, kind);
  const supabase = await createClient();
  const { data, error } = await supabase.from("workers").select("*").order("active", { ascending: false }).order("last_name");
  const workers = (data ?? []) as Worker[];
  const ids = workers.map((w) => w.id);
  const [shifts, balances, rates] = await Promise.all([
    workerShifts(ids, period.start, period.end, settings.timezone),
    workerBalances(workers, today, settings.timezone),
    currentRates(ids, today),
  ]);
  const canEdit = WORKER_PAYERS.includes(me.role);
  const PERIOD_NAME = { weekly: "weekly", biweekly: "every two weeks", monthly: "monthly" };

  return (
    <>
      <PageTitle title="Workers" description="Hourly workers like cleaning, paid separately from the students.">
        {canEdit && <Link className="btn" href="/workers/new">Add worker</Link>}
      </PageTitle>
      <Notice error={error ? ((error.message.includes("does not exist") || error.message.includes("schema cache")) ? "The Workers page needs a one-time database update: run 0012_workers.sql in Supabase (SQL Editor)." : error.message) : typeof sp.error === "string" ? sp.error : undefined}
        message={typeof sp.message === "string" ? sp.message : undefined} />
      <p className="mb-4 text-sm text-gray-600">
        Workers clock in and out on the fingerprint scanner with their own ID. They are paid by the hour, separately from the students.
        Pay period: <strong>{PERIOD_NAME[kind]}</strong> (change in Settings). This period: {formatDate(period.start, { month: "short", day: "numeric" })} – {formatDate(period.end, { month: "short", day: "numeric" })}.
      </p>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-gray-50 text-left text-gray-600">
            <tr>
              <th className="px-4 py-2">Worker</th>
              <th className="px-4 py-2">Job</th>
              <th className="px-4 py-2">Scanner ID</th>
              <th className="px-4 py-2 text-right">Per hour</th>
              <th className="px-4 py-2 text-right">Hours this period</th>
              <th className="px-4 py-2 text-right">Earned this period</th>
              <th className="px-4 py-2 text-right">Owed now</th>
            </tr>
          </thead>
          <tbody>
            {workers.map((w) => {
              const s = summarize(shifts.get(w.id) ?? []);
              const b = balances.get(w.id);
              const onClock = (shifts.get(w.id) ?? []).some((x) => x.open);
              return (
                <tr key={w.id} className="border-b last:border-0 hover:bg-gray-50">
                  <td className="whitespace-nowrap px-4 py-2">
                    <Link className="text-brand-700 hover:underline" href={`/workers/${w.id}`} dir="auto">{displayName(w.first_name, w.last_name)}</Link>
                    {!w.active && <span className="ml-2 text-xs text-gray-400">inactive</span>}
                    {onClock && <span className="ml-2 rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">on the clock</span>}
                    {(b?.missingOut ?? 0) > 0 && <span className="ml-2 rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">missing clock-out</span>}
                  </td>
                  <td className="px-4 py-2">{w.job}</td>
                  <td className="px-4 py-2 font-mono">{w.pin}</td>
                  <td className="px-4 py-2 text-right">${(rates.get(w.id) ?? 0).toFixed(2)}</td>
                  <td className="px-4 py-2 text-right">{hoursLabel(s.minutes)}</td>
                  <td className="px-4 py-2 text-right">${s.pay.toFixed(2)}</td>
                  <td className={`px-4 py-2 text-right font-semibold ${(b?.owed ?? 0) > 0 ? "text-brand-700" : ""}`}>${(b?.owed ?? 0).toFixed(2)}</td>
                </tr>
              );
            })}
            {workers.length === 0 && <tr><td colSpan={7} className="px-4 py-8 text-center text-gray-500">No workers yet.</td></tr>}
          </tbody>
        </table>
      </div>
      <p className="mt-3 text-xs text-gray-500">Hours are shown as hours:minutes. Owed now = everything earned up to today minus everything paid.</p>
    </>
  );
}
