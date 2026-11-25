"use server";

import { redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { requireRole } from "@/lib/auth";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSettings, todayIn } from "@/lib/data";
import { digitsOnly, normalizePin, zonedTimeToDate } from "@/lib/rules";
import { getCheckSettings } from "@/lib/checkSettings";

const go = (path: string, k: "error" | "message", m: string) => redirect(`${path}${path.includes("?") ? "&" : "?"}${k}=${encodeURIComponent(m)}`);
const isDate = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
const isTime = (s: string) => /^([01]\d|2[0-3]):[0-5]\d$/.test(s);
const MISSING_TABLE = "Run 0012_workers.sql in Supabase first.";
const friendly = (m: string) => (m.includes("workers") && (m.includes("does not exist") || m.includes("schema cache")) ? MISSING_TABLE : m.includes("workers_pin_key") ? "That scanner ID is already used." : m);

function fields(fd: FormData) {
  const g = (k: string) => String(fd.get(k) ?? "").trim();
  return {
    first_name: g("first_name"),
    last_name: g("last_name"),
    phone: g("phone") || null,
    email: g("email").toLowerCase() || null,
    job: g("job") || "Cleaning",
    start_date: g("start_date") || undefined,
    notes: g("notes") || null,
    active: fd.has("has_active") ? fd.get("active") === "on" : true,
  };
}

/** A scanner ID must not belong to a student (PIN or test ID) or another worker. */
async function pinProblem(pin: string, exceptWorker?: string): Promise<string | null> {
  if (!/^[1-9]\d{2,11}$/.test(pin)) return "The scanner ID must be 3 or more digits and can't start with 0.";
  const supabase = await createClient();
  const [{ data: st }, { data: wk }] = await Promise.all([
    supabase.from("students").select("id").or(`pin.eq.${pin},test_pin.eq.${pin}`).limit(1),
    supabase.from("workers").select("id").eq("pin", pin).neq("id", exceptWorker ?? "00000000-0000-0000-0000-000000000000").limit(1),
  ]);
  if (st?.length) return `Scanner ID ${pin} already belongs to a student.`;
  if (wk?.length) return `Scanner ID ${pin} already belongs to another worker.`;
  return null;
}

function parseRate(fd: FormData): number | null {
  const r = Number(String(fd.get("hourly_rate") ?? "").replace(/[$,\s]/g, ""));
  return Number.isFinite(r) && r >= 0 && r < 1000 ? Math.round(r * 100) / 100 : null;
}

export async function createWorker(fd: FormData) {
  const me = await requireRole("admin", "payroll");
  const f = fields(fd);
  const back = "/workers/new";
  if (!f.first_name || !f.last_name) go(back, "error", "First and last name are required.");
  const rate = parseRate(fd);
  if (rate === null) go(back, "error", "Enter the hourly rate, e.g. 20.");
  const { timezone } = await getSettings();
  const today = todayIn(timezone);
  let pin = normalizePin(digitsOnly(String(fd.get("pin") ?? "")));
  if (!pin) {
    // Like students: the last 4 digits of the phone (no leading zero), longer if taken.
    const phone = digitsOnly(f.phone ?? "");
    for (let len = 4; len <= phone.length && !pin; len++) {
      const p = normalizePin(phone.slice(-len));
      if (p.length >= 3 && !(await pinProblem(p))) pin = p;
    }
    if (!pin) go(back, "error", "Enter a scanner ID (or a phone number to make one from).");
  }
  const problem = await pinProblem(pin);
  if (problem) go(back, "error", problem);

  const supabase = await createClient();
  const { data, error } = await supabase.from("workers").insert({ ...f, start_date: f.start_date ?? today, pin }).select("id").single();
  if (error || !data) go(back, "error", friendly(error?.message ?? "Could not save."));
  await supabase.from("worker_rates").insert({ worker_id: data!.id, effective_from: f.start_date ?? today, hourly_rate: rate });
  await supabase.from("audit_log").insert({ user_id: me.id, action: "worker.create", details: { id: data!.id, pin } });
  revalidatePath("/workers");
  go("/workers", "message", `Added ${f.first_name} ${f.last_name}. Scanner ID: ${pin}. Add him in CrossChex with this Employee ID and enroll his finger.`);
}

export async function updateWorker(fd: FormData) {
  const me = await requireRole("admin", "payroll");
  const id = String(fd.get("id"));
  const back = `/workers/${id}`;
  const f = fields(fd);
  if (!f.first_name || !f.last_name) go(back, "error", "First and last name are required.");
  const pin = normalizePin(digitsOnly(String(fd.get("pin") ?? "")));
  const problem = await pinProblem(pin, id);
  if (problem) go(back, "error", problem);
  const supabase = await createClient();
  const { error } = await supabase.from("workers").update({ ...f, pin }).eq("id", id);
  if (error) go(back, "error", friendly(error.message));

  const rate = parseRate(fd);
  const rateFrom = String(fd.get("rate_from") ?? "");
  const oldRate = Number(fd.get("old_rate"));
  if (rate !== null && rate !== oldRate) {
    if (!isDate(rateFrom)) go(back, "error", "Pick the date the new rate starts.");
    const { error: rErr } = await supabase.from("worker_rates").upsert({ worker_id: id, effective_from: rateFrom, hourly_rate: rate });
    if (rErr) go(back, "error", rErr.message);
  }
  await supabase.from("audit_log").insert({ user_id: me.id, action: "worker.update", details: { id, pin, rate } });
  revalidatePath("/workers");
  go(back, "message", "Saved.");
}

/** Add a clock-in or clock-out by hand (forgot to scan, scanner down). */
export async function addPunch(fd: FormData) {
  const me = await requireRole("admin", "payroll");
  const id = String(fd.get("id"));
  const date = String(fd.get("date") ?? "");
  const time = String(fd.get("time") ?? "");
  const back = `/workers/${id}?period=${String(fd.get("period") ?? "")}`;
  if (!isDate(date) || !isTime(time)) go(back, "error", "Enter a date and a time.");
  const { timezone } = await getSettings();
  const supabase = await createClient();
  const { data: w } = await supabase.from("workers").select("pin").eq("id", id).single();
  if (!w) go(back, "error", "Worker not found.");
  const admin = createAdminClient();
  const { error } = await admin.from("scans").insert({
    user_pin: w!.pin, worker_id: id, scanned_at: zonedTimeToDate(date, time, timezone).toISOString(), source: "manual",
  });
  if (error) go(back, "error", error.message);
  await supabase.from("audit_log").insert({ user_id: me.id, action: "worker.punch.add", details: { id, date, time } });
  go(back, "message", "Added.");
}

/** Remove a scan from a worker's time sheet (a wrong scan, or one added by hand by mistake). */
export async function removePunch(fd: FormData) {
  const me = await requireRole("admin", "payroll");
  const id = String(fd.get("id"));
  const scanId = String(fd.get("scan_id"));
  const back = `/workers/${id}?period=${String(fd.get("period") ?? "")}`;
  const admin = createAdminClient();
  const { data: scan } = await admin.from("scans").select("id,source,scanned_at,worker_id").eq("id", scanId).single();
  if (!scan || scan.worker_id !== id) go(back, "error", "Scan not found.");
  // Hand-added punches are deleted; real scanner punches are only unlinked from the worker, so the record stays.
  const { error } = scan!.source === "manual"
    ? await admin.from("scans").delete().eq("id", scanId)
    : await admin.from("scans").update({ worker_id: null, verify_method: "removed from worker time sheet" }).eq("id", scanId);
  if (error) go(back, "error", error.message);
  await createClient().then((s) => s.from("audit_log").insert({ user_id: me.id, action: "worker.punch.remove", details: { id, scan: scanId, at: scan!.scanned_at } }));
  go(back, "message", "Removed.");
}

/** Record a payment by check or cash. Checks go to the print page next. */
export async function recordPayment(fd: FormData) {
  const me = await requireRole("admin", "payroll");
  const id = String(fd.get("id"));
  const period = String(fd.get("period") ?? "");
  const back = `/workers/${id}?period=${period}`;
  const amount = Math.round(Number(String(fd.get("amount") ?? "").replace(/[$,\s]/g, "")) * 100) / 100;
  const method = fd.get("method") === "cash" ? "cash" : "check";
  const paidOn = String(fd.get("paid_on") ?? "");
  const checkNumber = String(fd.get("check_number") ?? "").trim();
  const [pStart, pEnd] = period.split("_");
  if (!(amount > 0)) go(back, "error", "Enter the amount paid.");
  if (!isDate(paidOn)) go(back, "error", "Enter the date paid.");
  if (method === "check" && !/^\d{1,10}$/.test(checkNumber)) go(back, "error", "Enter the check number.");

  const supabase = await createClient();
  const { data, error } = await supabase.from("worker_payments").insert({
    worker_id: id, paid_on: paidOn, amount, method,
    check_number: method === "check" ? checkNumber : null,
    period_start: isDate(pStart ?? "") ? pStart : null,
    period_end: isDate(pEnd ?? "") ? pEnd : null,
    hours: Number(fd.get("hours")) || null,
    note: String(fd.get("note") ?? "").trim() || null,
    created_by: me.id,
  }).select("id").single();
  if (error || !data) go(back, "error", friendly(error?.message ?? "Could not save."));

  if (method === "check") {
    const cs = await getCheckSettings();
    if (Number(checkNumber) >= cs.next_check_number) await supabase.from("check_settings").update({ next_check_number: Number(checkNumber) + 1 }).eq("id", 1);
  }
  await supabase.from("audit_log").insert({ user_id: me.id, action: "worker.paid", details: { id, amount, method, check: checkNumber || null } });
  revalidatePath("/workers");
  if (method === "check") redirect(`/print/worker-check/${data!.id}`);
  go(back, "message", `Recorded $${amount.toFixed(2)} cash.`);
}

/** Undo a payment entered by mistake (admin only). */
export async function deletePayment(fd: FormData) {
  const me = await requireRole("admin");
  const id = String(fd.get("id"));
  const paymentId = String(fd.get("payment_id"));
  const back = `/workers/${id}?period=${String(fd.get("period") ?? "")}`;
  const supabase = await createClient();
  const { error } = await supabase.from("worker_payments").delete().eq("id", paymentId).eq("worker_id", id);
  if (error) go(back, "error", error.message);
  await supabase.from("audit_log").insert({ user_id: me.id, action: "worker.payment.delete", details: { id, payment: paymentId } });
  revalidatePath("/workers");
  go(back, "message", "Payment removed.");
}
