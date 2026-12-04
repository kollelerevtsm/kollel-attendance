import { yiddishDate } from "./hebrew";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createClient } from "./supabase/server";
import type { Settings } from "./rules";

export async function getSettings(client?: SupabaseClient): Promise<Settings> {
  const supabase = client ?? (await createClient());
  const { data, error } = await supabase.from("settings").select("*").eq("id", 1).single();
  if (error || !data) throw new Error("Could not load settings: " + error?.message);
  return {
    ...data,
    base_rate: Number(data.base_rate),
    test_rate: Number(data.test_rate),
  } as Settings;
}

export function todayIn(timeZone: string): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone }).format(new Date());
}

/**
 * How dates are shown across the app: in Yiddish, e.g. "ב׳ נח, ז׳ חשון".
 * The Hebrew year is added when `opts.year` is set.
 */
export function formatDate(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  return yiddishDate(iso, { year: Boolean(opts.year) });
}

/** The same date in English ("Mon, Nov 3"), for places that need it (checks, exports). */
export function formatDateEn(iso: string, opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric" }) {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}
