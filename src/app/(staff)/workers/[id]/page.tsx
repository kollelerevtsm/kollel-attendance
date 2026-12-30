import Link from "next/link";
import { DateField } from "@/components/DateField";
import { notFound } from "next/navigation";
import { requireRole, STAFF } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { formatDate, getSettings, todayIn } from "@/lib/data";
import { periodOf } from "@/lib/engine";
import { displayName } from "@/lib/names";
import { addDays, localParts, minutesToLabel } from "@/lib/rules";
import { hoursLabel, summarize } from "@/lib/workerHours";
import { currentRates, workerBalances, workerShifts, WORKER_PAYERS, type Worker, type WorkerPayment } from "@/lib/workers";
import { getCheckSettings } from "@/lib/checkSettings";
import { Notice, PageTitle } from "@/components/Notice";
import { WorkerForm } from "../WorkerForm";
import { addPunch, deletePayment, recordPayment, removePunch, updateWorker } from "../actions";

export default async function WorkerPage({ params, searchParams }: PageProps<"/workers/[id]">) {
  const me = await requireRole(...STAFF);
  const { id } = await params;
  const sp = await searchParams;
  const settings = await getSettings();
  const tz = settings.timezone;
  const today = todayIn(tz);
  const kind = settings.worker_pay_period ?? "weekly";

  const supabase = await createClient();
  const { data: w } = await supabase.from("workers").select("*").eq("id", id).maybeSingle();
  if (!w) notFound();
  const worker = w as Worker;

  const m = typeof sp.period === "string" ? /^(\d{4}-\d{2}-\d{2})_(\d{4}-\d{2}-\d{2})$/.exec(sp.period) : null;
  const period = m ? { start: m[1], end: m[2] } : periodOf(today, kind);
  const periodParam = `${period.start}_${period.end}`;
  const prev = periodOf(addDays(period.start, -1), kind);
  const next = periodOf(addDays(period.end, 1), kind);

  const canEdit = WORKER_PAYERS.includes(me.role);
  const [shiftMap, balances, rates, { data: pays }, cs] = await Promise.all([
    workerShifts([id], period.start, period.end, tz),
    workerBalances([worker], today, tz),
    currentRates([id], today),
    supabase.from("worker_payments").select("*").eq("worker_id", id).order("paid_on", { ascending: false }).order("created_at", { ascending: false }),
    canEdit ? getCheckSettings() : Promise.resolve(null),
  ]);
  const shifts = shiftMap.get(id) ?? [];
  const sum = summarize(shifts);
  const bal = balances.get(id)!;
  const payments = (pays ?? []) as WorkerPayment[];
  const paidThisPeriod = payments.filter((p) => p.period_start === period.start && p.period_end === period.end).reduce((s, p) => s + Number(p.amount), 0);

  const time = (iso: string) => minutesToLabel(localParts(new Date(iso), tz).minutes);
  const dayOf = (iso: string) => localParts(new Date(iso), tz).date;
  const short = (d: string) => formatDate(d, { weekday: "short", month: "short", day: "numeric" });
  const money = (n: number) => `$${n.toFixed(2)}`;
  const removeBtn = (scanId: string) => canEdit && (
    <form action={removePunch} className="inline">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="scan_id" value={scanId} />
      <input type="hidden" name="period" value={periodParam} />
      <button className="ml-1 text-xs text-gray-400 hover:text-red-700" title="Remove this scan" type="submit">✕</button>
    </form>
  );

  return (
    <>
      <PageTitle title={displayName(worker.first_name, worker.last_name)}>
        <Link className="btn-secondary" href="/workers">All workers</Link>
      </PageTitle>
      <Notice error={typeof sp.error === "string" ? sp.error : undefined} message={typeof sp.message === "string" ? sp.message : undefined} />

      <div className="mb-6 grid gap-3 sm:grid-cols-4">
        <div className="card"><div className="text-xs text-gray-500">Owed now</div><div className={`text-2xl font-semibold ${bal.owed > 0 ? "text-brand-700" : ""}`}>{money(bal.owed)}</div></div>
        <div className="card"><div className="text-xs text-gray-500">Per hour</div><div className="text-2xl font-semibold">{money(rates.get(id) ?? 0)}</div></div>
        <div className="card"><div className="text-xs text-gray-500">Hours this period</div><div className="text-2xl font-semibold">{hoursLabel(sum.minutes)}</div></div>
        <div className="card"><div className="text-xs text-gray-500">Earned this period</div><div className="text-2xl font-semibold">{money(sum.pay)}</div>
          {paidThisPeriod > 0 && <div className="text-xs text-green-700">Paid for this period: {money(paidThisPeriod)}</div>}</div>
      </div>

      <div className="mb-3 flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-lg font-semibold">Time sheet: {short(period.start)} – {short(period.end)}</h2>
        <Link className="btn-secondary" href={`/workers/${id}?period=${prev.start}_${prev.end}`}>← Previous</Link>
        <Link className="btn-secondary" href={`/workers/${id}`}>This period</Link>
        <Link className="btn-secondary" href={`/workers/${id}?period=${next.start}_${next.end}`}>Next →</Link>
      </div>
      <div className="card mb-3 overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-gray-50 text-left text-gray-600">
            <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">Clock in</th><th className="px-4 py-2">Clock out</th><th className="px-4 py-2 text-right">Hours</th><th className="px-4 py-2 text-right">Rate</th><th className="px-4 py-2 text-right">Pay</th></tr>
          </thead>
          <tbody>
            {shifts.map((s) => (
              <tr key={s.inId} className="border-b last:border-0">
                <td className="whitespace-nowrap px-4 py-2">{short(s.date)}</td>
                <td className="whitespace-nowrap px-4 py-2">{time(s.inAt)}{removeBtn(s.inId)}</td>
                <td className="whitespace-nowrap px-4 py-2">
                  {s.outAt ? <>{time(s.outAt)}{dayOf(s.outAt) !== s.date && <span className="text-xs text-gray-500"> ({short(dayOf(s.outAt))})</span>}{removeBtn(s.outId!)}</>
                    : s.open ? <span className="rounded bg-green-100 px-1.5 py-0.5 text-xs text-green-800">on the clock</span>
                    : <span className="rounded bg-amber-100 px-1.5 py-0.5 text-xs text-amber-800">missing clock-out</span>}
                </td>
                <td className="px-4 py-2 text-right">{s.outAt ? hoursLabel(s.minutes) : "—"}</td>
                <td className="px-4 py-2 text-right">{money(s.rate)}</td>
                <td className="px-4 py-2 text-right">{s.outAt ? money(s.pay) : "—"}</td>
              </tr>
            ))}
            {shifts.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">No hours in this period.</td></tr>}
          </tbody>
          {shifts.length > 0 && (
            <tfoot className="border-t bg-gray-50 font-semibold">
              <tr><td className="px-4 py-2" colSpan={3}>Total</td><td className="px-4 py-2 text-right">{hoursLabel(sum.minutes)}</td><td /><td className="px-4 py-2 text-right">{money(sum.pay)}</td></tr>
            </tfoot>
          )}
        </table>
      </div>
      {canEdit && (
        <form action={addPunch} className="mb-8 flex flex-wrap items-end gap-3 text-sm">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="period" value={periodParam} />
          <label className="block"><span className="label">Date</span><DateField className="w-64" name="date" defaultValue={today} required /></label>
          <label className="block"><span className="label">Time</span><input className="input w-32 py-1" type="time" name="time" required /></label>
          <button className="btn-secondary" type="submit">Add a clock-in/out by hand</button>
          <p className="w-full text-xs text-gray-500">For a forgotten scan. Scans pair up in order: in, out, in, out. ✕ removes a wrong scan.</p>
        </form>
      )}

      <h2 className="mb-3 text-lg font-semibold">Payments</h2>
      {canEdit && (
        <form action={recordPayment} className="card mb-4 space-y-3">
          <input type="hidden" name="id" value={id} />
          <input type="hidden" name="period" value={periodParam} />
          <input type="hidden" name="hours" value={sum.hours} />
          <div className="grid gap-3 sm:grid-cols-4">
            <label className="block"><span className="label">Amount ($)</span>
              <input className="input" type="number" step="0.01" min="0.01" name="amount" defaultValue={bal.owed > 0 ? bal.owed.toFixed(2) : ""} required /></label>
            <label className="block"><span className="label">Date paid</span>
              <DateField name="paid_on" defaultValue={today} required /></label>
            <label className="block"><span className="label">Check number</span>
              <input className="input" name="check_number" inputMode="numeric" defaultValue={cs?.next_check_number ?? ""} /></label>
            <label className="block"><span className="label">Note (optional)</span>
              <input className="input" name="note" dir="auto" /></label>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-sm">
            <label className="flex items-center gap-2"><input type="radio" name="method" value="check" defaultChecked /> Check (print it next)</label>
            <label className="flex items-center gap-2"><input type="radio" name="method" value="cash" /> Cash</label>
            <button className="btn ml-auto" type="submit">Record payment</button>
          </div>
          <p className="text-xs text-gray-500">The amount starts at what he&apos;s owed now ({money(bal.owed)}); change it if you pay a different amount. It&apos;s saved against the period shown above.</p>
        </form>
      )}
      <div className="card mb-8 overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-gray-50 text-left text-gray-600">
            <tr><th className="px-4 py-2">Date</th><th className="px-4 py-2">How</th><th className="px-4 py-2">For period</th><th className="px-4 py-2">Note</th><th className="px-4 py-2 text-right">Amount</th><th /></tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className="border-b last:border-0">
                <td className="whitespace-nowrap px-4 py-2">{formatDate(p.paid_on, { month: "short", day: "numeric", year: "numeric" })}</td>
                <td className="whitespace-nowrap px-4 py-2">{p.method === "check" ? `Check #${p.check_number}` : "Cash"}</td>
                <td className="whitespace-nowrap px-4 py-2">{p.period_start && p.period_end ? `${short(p.period_start)} – ${short(p.period_end)}` : ""}</td>
                <td className="px-4 py-2" dir="auto">{p.note}</td>
                <td className="px-4 py-2 text-right font-medium">{money(Number(p.amount))}</td>
                <td className="whitespace-nowrap px-4 py-2 text-right">
                  {p.method === "check" && canEdit && <Link className="text-xs text-brand-700 underline" href={`/print/worker-check/${p.id}`}>print</Link>}
                  {me.role === "admin" && (
                    <form action={deletePayment} className="ml-2 inline">
                      <input type="hidden" name="id" value={id} />
                      <input type="hidden" name="payment_id" value={p.id} />
                      <input type="hidden" name="period" value={periodParam} />
                      <button className="text-xs text-gray-400 hover:text-red-700" type="submit" title="Remove this payment">remove</button>
                    </form>
                  )}
                </td>
              </tr>
            ))}
            {payments.length === 0 && <tr><td colSpan={6} className="px-4 py-6 text-center text-gray-500">No payments yet.</td></tr>}
          </tbody>
          <tfoot className="border-t bg-gray-50 text-sm">
            <tr><td className="px-4 py-2" colSpan={4}>Earned to date {money(bal.earned)} − paid {money(bal.paid)}</td><td className="px-4 py-2 text-right font-semibold">Owed {money(bal.owed)}</td><td /></tr>
          </tfoot>
        </table>
      </div>

      <h2 className="mb-3 text-lg font-semibold">Details</h2>
      <WorkerForm action={updateWorker} worker={worker} rate={rates.get(id)} today={today} canEdit={canEdit} />
    </>
  );
}
