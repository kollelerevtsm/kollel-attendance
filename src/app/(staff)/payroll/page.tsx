import Link from "next/link";
import { requireRole, STAFF } from "@/lib/auth";
import { formatDate, getSettings, todayIn } from "@/lib/data";
import { listPeriods, owedByPeriod, PERIOD_LABEL, periodInfo, periodParam, periodTotals, type PeriodStatus } from "@/lib/payroll";
import { PageTitle } from "@/components/Notice";

const STYLE: Record<PeriodStatus, string> = {
  paid: "bg-green-100 text-green-800",
  ready: "bg-brand-100 text-brand-800",
  needs_approval: "bg-yellow-100 text-yellow-800",
  not_finished: "bg-gray-100 text-gray-700",
};

export default async function PayrollPage() {
  const me = await requireRole(...STAFF);
  const settings = await getSettings();
  const today = todayIn(settings.timezone);
  const periods = await listPeriods(settings, today, 8);
  const owed = await owedByPeriod(settings, today);
  const owedTotal = owed.rows.reduce((sum, r) => sum + r.total, 0);
  const range = (p: { start: string; end: string }) => `${formatDate(p.start, { month: "short", day: "numeric" })} – ${formatDate(p.end, { month: "short", day: "numeric" })}`;
  const PERIOD_NAME = { weekly: "weekly", biweekly: "every two weeks", monthly: "monthly", test: "from בחינה to בחינה" };
  const rows = await Promise.all(
    periods.map(async (p) => {
      const info = await periodInfo(p.start, p.end);
      const totals = await periodTotals(p.start, p.end, info.status === "paid" ? info.paidRow?.id : undefined);
      return { ...p, info, total: totals.reduce((s, t) => s + t.amount, 0), students: totals.length };
    }),
  );

  return (
    <>
      <PageTitle title="Payroll" description="Pick a pay period to see what each student gets and print the checks.">
        {["admin", "payroll"].includes(me.role) && <Link className="btn-secondary" href="/payroll/check-setup">Check setup</Link>}
      </PageTitle>
      <p className="mb-4 text-sm text-gray-600">
        Pay period: <strong>{PERIOD_NAME[settings.pay_period]}</strong> (change in Settings).
        A period is ready to pay once it has ended and the principal has approved every week in it.
      </p>
      <section className="card mb-8 p-0">
        <div className="flex flex-wrap items-end justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 className="text-lg font-bold">What you owe now</h2>
            <p className="text-sm text-gray-600">Every student, across the pay periods that have ended and aren&apos;t paid yet{owed.periods.length > 1 ? ` (${owed.periods.length} periods)` : ""}. Test bonuses are included.</p>
            {owed.running && (
              <p className="mt-1 text-sm text-gray-600">
                Not included: the period still running (<span dir="rtl">{range(owed.running)}</span>), ${owed.running.total.toFixed(2)} so far. It&apos;s owed once it ends.
              </p>
            )}
          </div>
          <p className="text-right"><span className="block text-sm text-gray-600">Total</span><span className="text-3xl font-bold text-leather-900">${owedTotal.toFixed(2)}</span></p>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="border-b text-left">
              <tr>
                <th className="px-4 py-2.5">Student</th>
                {owed.periods.map((p) => (
                  <th key={p.key} className="whitespace-nowrap px-4 py-2.5 text-right"><Link className="hover:underline" href={`/payroll/${p.key}`} dir="rtl">{range(p)}</Link></th>
                ))}
                <th className="px-4 py-2.5 text-right">Total owed</th>
              </tr>
            </thead>
            <tbody>
              {owed.rows.map((r) => (
                <tr key={r.student_id} className="border-b last:border-0">
                  <td className="whitespace-nowrap px-4 py-2.5" dir="auto"><Link className="text-brand-700 hover:underline" href={`/students/${r.student_id}`}>{r.name}</Link></td>
                  {owed.periods.map((p) => (
                    <td key={p.key} className="px-4 py-2.5 text-right">{r.byPeriod[p.key] ? (
                      <Link className="text-brand-700 hover:underline" href={`/students/${r.student_id}?period=${p.key}`} title="Open his attendance for this period">${r.byPeriod[p.key].toFixed(2)}</Link>
                    ) : <span className="text-gray-300">—</span>}</td>
                  ))}
                  <td className="px-4 py-2.5 text-right font-bold">${r.total.toFixed(2)}</td>
                </tr>
              ))}
              {owed.rows.length === 0 && <tr><td colSpan={owed.periods.length + 2} className="px-4 py-8 text-center text-gray-500">Everyone is paid up.</td></tr>}
            </tbody>
            {owed.rows.length > 0 && (
              <tfoot className="border-t bg-brand-50/70 font-bold">
                <tr>
                  <td className="px-4 py-2.5">Total ({owed.rows.length} students)</td>
                  {owed.periods.map((p) => (
                    <td key={p.key} className="px-4 py-2.5 text-right">${owed.rows.reduce((sum, r) => sum + (r.byPeriod[p.key] ?? 0), 0).toFixed(2)}</td>
                  ))}
                  <td className="px-4 py-2.5 text-right">${owedTotal.toFixed(2)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>

      <h2 className="mb-3 text-lg font-bold">Pay periods</h2>
      <div className="card overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-gray-50 text-left text-gray-600">
            <tr><th className="px-4 py-2">Period</th><th className="px-4 py-2">Status</th><th className="px-4 py-2 text-right">Students</th><th className="px-4 py-2 text-right">Total</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.start} className="border-b last:border-0 hover:bg-gray-50">
                <td className="whitespace-nowrap px-4 py-2">
                  <Link className="text-brand-700 hover:underline" href={`/payroll/${periodParam(r)}`}>
                    {formatDate(r.start, { month: "short", day: "numeric" })} – {formatDate(r.end, { month: "short", day: "numeric", year: "numeric" })}
                  </Link>
                </td>
                <td className="px-4 py-2"><span className={`rounded px-2 py-0.5 text-xs ${STYLE[r.info.status]}`}>{PERIOD_LABEL[r.info.status]}</span></td>
                <td className="px-4 py-2 text-right">{r.students}</td>
                <td className="px-4 py-2 text-right font-medium">${r.total.toFixed(2)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

    </>
  );
}
