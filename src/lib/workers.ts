import { createClient } from "./supabase/server";
import { addDays } from "./rules";
import { pairPunches, summarize, type Rate, type Shift } from "./workerHours";

export interface Worker {
  id: string;
  first_name: string;
  last_name: string;
  phone: string | null;
  email: string | null;
  job: string;
  pin: string;
  active: boolean;
  start_date: string;
  notes: string | null;
}
export interface WorkerPayment {
  id: string;
  worker_id: string;
  paid_on: string;
  amount: number;
  method: "check" | "cash";
  check_number: string | null;
  period_start: string | null;
  period_end: string | null;
  hours: number | null;
  note: string | null;
}

export const WORKER_PAYERS = ["admin", "payroll"];

/** Shifts by clock-in date, for every worker given, between `start` and `end` (inclusive). */
export async function workerShifts(workerIds: string[], start: string, end: string, timezone: string): Promise<Map<string, Shift[]>> {
  const out = new Map<string, Shift[]>(workerIds.map((id) => [id, []]));
  if (!workerIds.length) return out;
  const supabase = await createClient();
  const [{ data: scans }, { data: rates }] = await Promise.all([
    supabase.from("scans").select("id,worker_id,scanned_at,source")
      .in("worker_id", workerIds)
      .gte("scanned_at", `${addDays(start, -1)}T00:00:00Z`).lte("scanned_at", `${addDays(end, 2)}T00:00:00Z`)
      .order("scanned_at"),
    supabase.from("worker_rates").select("worker_id,effective_from,hourly_rate").in("worker_id", workerIds),
  ]);
  const ratesBy = new Map<string, Rate[]>();
  for (const r of rates ?? []) ratesBy.set(r.worker_id, [...(ratesBy.get(r.worker_id) ?? []), { effective_from: r.effective_from, hourly_rate: Number(r.hourly_rate) }]);
  for (const id of workerIds) {
    const punches = (scans ?? []).filter((s) => s.worker_id === id).map((s) => ({ id: s.id as string, at: s.scanned_at as string, source: s.source as string }));
    out.set(id, pairPunches(punches, ratesBy.get(id) ?? [], timezone).filter((s) => s.date >= start && s.date <= end));
  }
  return out;
}

/** Everything earned up to `today`, everything paid, and the difference. */
export async function workerBalances(workers: Pick<Worker, "id" | "start_date">[], today: string, timezone: string) {
  const supabase = await createClient();
  const from = workers.map((w) => w.start_date).sort()[0] ?? today;
  const [shifts, { data: pays }] = await Promise.all([
    workerShifts(workers.map((w) => w.id), addDays(from, -1), today, timezone),
    supabase.from("worker_payments").select("worker_id,amount").in("worker_id", workers.map((w) => w.id)),
  ]);
  const out = new Map<string, { earned: number; paid: number; owed: number; missingOut: number }>();
  for (const w of workers) {
    const s = summarize(shifts.get(w.id) ?? []);
    const paid = (pays ?? []).filter((p) => p.worker_id === w.id).reduce((sum, p) => sum + Number(p.amount), 0);
    out.set(w.id, { earned: s.pay, paid: Math.round(paid * 100) / 100, owed: Math.round((s.pay - paid) * 100) / 100, missingOut: s.missingOut });
  }
  return out;
}

export async function currentRates(workerIds: string[], today: string): Promise<Map<string, number>> {
  const supabase = await createClient();
  const { data } = await supabase.from("worker_rates").select("worker_id,effective_from,hourly_rate").in("worker_id", workerIds).lte("effective_from", today).order("effective_from");
  const out = new Map<string, number>();
  for (const r of data ?? []) out.set(r.worker_id, Number(r.hourly_rate)); // ordered, so the latest wins
  return out;
}
